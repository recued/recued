/** D-115 Phase 4 — Server-side auto-run scheduler.
 *
 *  The headless server's equivalent of the extension SW scheduler:
 *  per-timer `setTimeout` timers (sub-second cadence supported down
 *  to `AUTO_RUN_SERVER_FLOOR_MS`), SQLite-persisted circuit-breaker
 *  state so a restart doesn't forget which timers are auto-disabled,
 *  and direct `handleExecute` dispatch instead of the extension's
 *  `runtime.runRecipe`.
 *
 *  D-319 — ONE TIMER PER DISH. A dish is an auto-run recipe switched on
 *  with its own settings; each dish of it runs on its own timer, as the
 *  dish, with its own breaker. A recipe with no dish runs nothing.
 *
 *  Lifecycle:
 *    1. `start()` → `refreshRoster()` builds the roster from the
 *       recipe store, hydrates counters from SQLite, and arms a
 *       setTimeout per entry.
 *    2. Each timer fires → `fireEntry(recipe_id)` → `tick()`: scheduler.tick →
 *       handleExecute for EVERY entry it fired → markFinished → persistCircuit
 *       → scheduleNext. A timer waits at most `AUTO_RUN_TIMER_RECHECK_MS`
 *       before it looks again. Scheduler-owned promises are tracked and reported so a
 *       single store/runtime failure cannot reach the process-wide fatal
 *       rejection handler.
 *    3. `stop()` clears all timers and closes admission: a tick in flight
 *       finishes the entry it is running and fires no other. It waits for
 *       scheduler-owned work at most `STOP_GRACE_MS` — a restart drain kills
 *       the runs themselves, and `inFlight()` keeps reporting one that is
 *       slower than that.
 *
 *  Spec: D-115 §3.1 (Server implementation).
 */

import type { Database } from 'better-sqlite3';
import {
  autoRunKey,
  createAutoRunScheduler,
  rosterAllAutoRun,
  type AutoRunEntry,
  type AutoRunInstallInput,
  type AutoRunOutcome,
  type AutoRunScheduler,
  type TickReport,
} from '@recued/scheduler';
import {
  AUTO_RUN_SERVER_FLOOR_MS,
  AUTO_RUN_TICK_EVENT_KIND,
  type CircuitBreakerState,
  type RecipeDefinition,
  type RunNeed,
} from '@recued/contracts';
import { recipeTimeWindow } from '@recued/ui-shared/time-window';
import type { RecipeStore } from './recipe-store.js';
import type { DishStore } from './dish-store.js';
import type { ExecuteHandlerDeps } from './execute-handler.js';
import { handleExecute } from './execute-handler.js';
import { executeResponseAuditRunId, type ExecuteRequest, type ExecuteResponse } from './types.js';
import {
  CIRCUIT_BREAKER_THRESHOLD,
  deriveRunYield,
  runYieldIsTotalRefusal,
} from '@recued/contracts';
import { settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import { presentAutomationFailure } from './automation-failure.js';
import {
  automatedMailSkipReason,
  decideAutomationFailure,
  automationNameOf,
  describeFilesUnsavedNotice,
  filesUnsavedOf,
  runWasStopped,
  settleWaitedRun,
  type AutomationUnitRef,
  type TellOwnerOfAutomation,
} from './automation-failure-reporter.js';
import {
  assertPreapprovalLegacyEnable, initializePreapprovalLifecycle, mutatePreapprovalResource,
  notePreapprovalOwnerMutation, preapprovalLogicalEnabled,
} from './storage/preapproval-lifecycle.js';
import { isRunRefusedForNow } from './pause-approval.js';

// ────────────────────────────────────────────────────────────────
// Circuit-breaker persistence (SQLite) — one breaker per dish's timer
// ────────────────────────────────────────────────────────────────

export interface CircuitBreakerStore {
  readonly realmDatabase?: Database;
  list(): CircuitBreakerState[];
  /** The breaker of a dish's timer (D-319). */
  get(dish_id: string): CircuitBreakerState | null;
  set(state: CircuitBreakerState): void;
  clear(dish_id: string): void;
  /** D-304 — every breaker of a recipe's dishes: it was uninstalled.
   *  Optional for test doubles. */
  clearRecipe?(recipe_id: string): number;
}

// ────────────────────────────────────────────────────────────────
// A dish's auto-run timer (SQLite)
// ────────────────────────────────────────────────────────────────

/** D-319 — one auto-run timer per dish of an auto-run recipe. */
export interface AutoRunTimer {
  dish_id: string;
  recipe_id: string;
  enabled: boolean;
}

/** D-319 — each dish's auto-run timer switch. The user-intent axis,
 *  deliberately separate from the circuit breaker's failure axis:
 *  `enabled: false` keeps a timer out of the scheduler roster the same way
 *  a trigger row's `enabled: false` keeps it off the warehouse bus. A dish
 *  with NO row is off — installing a recipe, or making a dish only to hold
 *  a schedule's settings, starts nothing (§ 3.3, § 3.6); the dish's switch
 *  (`dish-automation.ts`) writes the row.
 *
 *  (Until D-319 this was one row per RECIPE, on by default, with a pointer
 *  to a managed config dish. 26.9.30 dropped that table unconverted, so every
 *  timer that ran before stopped; it is now set aside instead
 *  (`PRE_D319_AUTO_RUN_SETTINGS_TABLE`) for the one-shot conversion in
 *  `auto-run-timer-rearm.ts`, which gives each recipe's timer back to the
 *  dish it ran as.) */
export interface AutoRunSettingsStore {
  readonly realmDatabase?: Database;
  /** A dish's timer, when it has one. */
  get(dish_id: string): AutoRunTimer | null;
  list(): AutoRunTimer[];
  /** Whether a dish's timer is on; a dish with no timer is off. */
  isEnabled(dish_id: string): boolean;
  /** As the OWNER set it: a timer a reviewed execution parks (D-261) reads
   *  off in the store but is on for the owner. */
  ownerEnabled(dish_id: string): boolean;
  /** Switch a dish's timer, making its row when it has none. */
  setEnabled(dish_id: string, recipe_id: string, enabled: boolean): void;
  /** The dish is gone. `true` when it had a timer. Optional for test doubles. */
  forget?(dish_id: string): boolean;
  /** D-304 — the recipe was uninstalled: every timer of its dishes goes.
   *  Optional for test doubles. */
  forgetRecipe?(recipe_id: string): number;
}

/** D-319 — where 26.9.29's per-recipe tables wait for the one-shot conversion
 *  (`auto-run-timer-rearm.ts`), which drops them once its ledger row is
 *  written. */
export const PRE_D319_AUTO_RUN_SETTINGS_TABLE = 'auto_run_settings_pre_d319';
export const PRE_D319_AUTO_RUN_CIRCUIT_TABLE = 'auto_run_circuit_pre_d319';

const tableExists = (db: Database, name: string): boolean =>
  db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined;

/** ⛔ SET ASIDE, NEVER DROPPED. A pre-D-319 table holds the only record of
 *  which recipes ran and which the owner had paused; 26.9.30 dropped them and
 *  every timer stopped. Whichever store opens first moves its table aside —
 *  the circuit store opens before the timer store at serve boot, after it in
 *  `recued mcp` — so no process can destroy what the conversion needs. When an
 *  aside copy already exists (a rollback re-made the old table), the first
 *  copy is kept: it is the state the owner left before any update.
 *
 *  ⚠ The check and the move hold the write lock together (IMMEDIATE; a
 *  savepoint when nested): serve and `recued mcp` can open one realm at
 *  once, and a check-then-rename that lost the race would throw "no such
 *  table" at boot, where `DROP TABLE IF EXISTS` never could. */
export const setAsidePreD319Table = (db: Database, table: string, aside: string): void => {
  db.transaction(() => {
    if (!tableExists(db, table)) return;
    db.exec(tableExists(db, aside) ? `DROP TABLE ${table}` : `ALTER TABLE ${table} RENAME TO ${aside}`);
  }).immediate();
};

/** SQLite-backed timer store. Creates its table on first use — the same
 *  shared-db posture as the circuit store below. */
export const createAutoRunSettingsStore = (db: Database): AutoRunSettingsStore => {
  initializePreapprovalLifecycle(db);
  setAsidePreD319Table(db, 'auto_run_settings', PRE_D319_AUTO_RUN_SETTINGS_TABLE);
  db.exec(`
    CREATE TABLE IF NOT EXISTS auto_run_timers (
      dish_id    TEXT PRIMARY KEY,
      recipe_id  TEXT NOT NULL,
      enabled    INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auto_run_timers_recipe_idx ON auto_run_timers (recipe_id);
  `);
  interface Row { dish_id: string; recipe_id: string; enabled: number }
  const toTimer = (row: Row): AutoRunTimer => ({ dish_id: row.dish_id, recipe_id: row.recipe_id, enabled: row.enabled === 1 });
  const read = (dish_id: string): Row | undefined =>
    db.prepare('SELECT dish_id, recipe_id, enabled FROM auto_run_timers WHERE dish_id = ?').get(dish_id) as Row | undefined;
  const material = (dish_id: string) => {
    const row = read(dish_id);
    return row ? { enabled: preapprovalLogicalEnabled(db, 'next_auto_run', dish_id, row.enabled === 1) } : null;
  };

  const store: AutoRunSettingsStore = {
    realmDatabase: db,
    get(dish_id) {
      const row = read(dish_id);
      return row ? toTimer(row) : null;
    },
    list() {
      return (db.prepare('SELECT dish_id, recipe_id, enabled FROM auto_run_timers ORDER BY dish_id').all() as Row[]).map(toTimer);
    },
    isEnabled(dish_id) {
      return read(dish_id)?.enabled === 1;
    },
    ownerEnabled(dish_id) {
      const row = read(dish_id);
      return row !== undefined && preapprovalLogicalEnabled(db, 'next_auto_run', dish_id, row.enabled === 1);
    },
    setEnabled(dish_id, recipe_id, enabled) {
      mutatePreapprovalResource(db, 'next_auto_run', dish_id, () => material(dish_id), () => {
        assertPreapprovalLegacyEnable(db, 'next_auto_run', dish_id, enabled);
        notePreapprovalOwnerMutation(db, 'next_auto_run', dish_id);
        db.prepare(`
          INSERT INTO auto_run_timers (dish_id, recipe_id, enabled, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT (dish_id) DO UPDATE SET
            enabled = excluded.enabled,
            updated_at = excluded.updated_at
        `).run(dish_id, recipe_id, enabled ? 1 : 0, Date.now());
      });
    },
    forget(dish_id) {
      return mutatePreapprovalResource(db, 'next_auto_run', dish_id, () => material(dish_id), () => {
        notePreapprovalOwnerMutation(db, 'next_auto_run', dish_id);
        return db.prepare('DELETE FROM auto_run_timers WHERE dish_id = ?').run(dish_id).changes > 0;
      });
    },
    forgetRecipe(recipe_id) {
      const dishes = (db.prepare('SELECT dish_id FROM auto_run_timers WHERE recipe_id = ?').all(recipe_id) as Array<{ dish_id: string }>);
      let forgotten = 0;
      for (const { dish_id } of dishes) {
        if (store.forget!(dish_id)) forgotten += 1;
      }
      return forgotten;
    },
  };
  return store;
};

/** SQLite-backed circuit-breaker store, one row per dish's timer. Creates
 *  its table on first use — tolerates sharing the recued-server.db with
 *  every other table. (The per-recipe `auto_run_circuit` is set aside with
 *  the per-recipe timers — D-319, `setAsidePreD319Table`.) */
export const createCircuitBreakerStore = (db: Database): CircuitBreakerStore => {
  initializePreapprovalLifecycle(db);
  setAsidePreD319Table(db, 'auto_run_circuit', PRE_D319_AUTO_RUN_CIRCUIT_TABLE);
  db.exec(`
    CREATE TABLE IF NOT EXISTS auto_run_timer_circuit (
      dish_id              TEXT PRIMARY KEY,
      recipe_id            TEXT NOT NULL,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      auto_disabled        INTEGER NOT NULL DEFAULT 0,
      last_failure_at      INTEGER,
      last_failure_reason  TEXT
    );
  `);

  interface Row {
    dish_id: string;
    recipe_id: string;
    consecutive_failures: number;
    auto_disabled: number;
    last_failure_at: number | null;
    last_failure_reason: string | null;
  }

  const rowToState = (row: Row): CircuitBreakerState => ({
    dish_id: row.dish_id,
    recipe_id: row.recipe_id,
    consecutive_failures: row.consecutive_failures,
    auto_disabled: row.auto_disabled === 1,
    ...(row.last_failure_at != null ? { last_failure_at: row.last_failure_at } : {}),
    ...(row.last_failure_reason != null ? { last_failure_reason: row.last_failure_reason } : {}),
  });

  return {
    realmDatabase: db,
    list() {
      return (db.prepare('SELECT * FROM auto_run_timer_circuit').all() as Row[]).map(rowToState);
    },
    get(dish_id) {
      const row = db.prepare('SELECT * FROM auto_run_timer_circuit WHERE dish_id = ?').get(dish_id) as Row | undefined;
      return row ? rowToState(row) : null;
    },
    set(state) {
      db.transaction(() => {
        if (state.auto_disabled) notePreapprovalOwnerMutation(db, 'next_auto_run', state.dish_id);
        db.prepare(`
          INSERT INTO auto_run_timer_circuit (dish_id, recipe_id, consecutive_failures, auto_disabled, last_failure_at, last_failure_reason)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (dish_id) DO UPDATE SET
            consecutive_failures = excluded.consecutive_failures,
            auto_disabled = excluded.auto_disabled,
            last_failure_at = excluded.last_failure_at,
            last_failure_reason = excluded.last_failure_reason
        `).run(
          state.dish_id,
          state.recipe_id,
          state.consecutive_failures,
          state.auto_disabled ? 1 : 0,
          state.last_failure_at ?? null,
          state.last_failure_reason ?? null,
        );
      }).immediate();
    },
    clear(dish_id) {
      db.prepare('DELETE FROM auto_run_timer_circuit WHERE dish_id = ?').run(dish_id);
    },
    clearRecipe(recipe_id) {
      return db.prepare('DELETE FROM auto_run_timer_circuit WHERE recipe_id = ?').run(recipe_id).changes;
    },
  };
};

// ────────────────────────────────────────────────────────────────
// Server scheduler handle
// ────────────────────────────────────────────────────────────────

export interface ServerAutoRunConfig {
  /** Inject a prebuilt scheduler (tests). Omitted → fresh one via
   *  `createAutoRunScheduler`. */
  scheduler?: AutoRunScheduler;
  recipeStore: RecipeStore;
  /** Deps for the default `handleExecute`-backed executor. Ignored
   *  when a custom `execute` function is supplied. */
  executeDeps?: ExecuteHandlerDeps;
  /** Custom executor — overrides the default `handleExecute`
   *  composition. Tests inject a stub that returns a predetermined
   *  result; production wiring omits this and passes `executeDeps`. */
  execute?: (request: ExecuteRequest) => Promise<ExecuteResponse>;
  circuitStore: CircuitBreakerStore;
  /** D-319 — each dish's timer switch. Consulted at roster-build time: a
   *  timer switched off maps to `status: 'disabled_by_user'` so
   *  `rosterAllAutoRun` drops it. Absent (a harness) ⇒ every dish's timer
   *  counts as on, and the dish's own switch decides. */
  settingsStore?: AutoRunSettingsStore;
  /** D-319 — the dishes each auto-run recipe is switched on as: one timer
   *  per dish. Defaults to `executeDeps.dishStore`; with neither, no dish ⇒
   *  nothing runs. */
  dishStore?: Pick<DishStore, 'listByRecipe' | 'get'>;
  /** Reactive-substrate slice 1 — per-fire hook, invoked after each
   *  dispatched execution settles (success, skip, or failure). The
   *  boot wires `emitReactiveFire` so paired clients' Automation /
   *  Runs surfaces refresh live. Throws are swallowed. */
  onFired?: (recipe_id: string) => void;
  /** D-268 — deliver one owner notice about a failed unattended fire: the first
   *  failure of an episode, and the disarm. Absent ⇒ failures stay on the
   *  circuit row and reach nobody, which is the pre-D-268 behaviour.
   *
   *  ⚠ Synchronous and fire-and-forget: an owner channel must never be able to
   *  delay a fire's finalization, which runs inside the shutdown gate. */
  onAutomationFailure?: TellOwnerOfAutomation;
  /** Clock override for tests. */
  now?: () => number;
  mintProcessId?: () => string;
  /** `setTimeout` override for deterministic tests. Defaults to
   *  Node's global `setTimeout`. Receives the computed delay. */
  setTimer?: (handler: () => void, delayMs: number) => unknown;
  /** `clearTimeout` override matching `setTimer`. */
  clearTimer?: (token: unknown) => void;
  /** Reports failures from scheduler-owned background work. Direct `tick()`
   *  and `start()` initialization failures still reject to their callers. The
   *  hook is guarded so diagnostics cannot create an unhandled rejection. */
  onBackgroundError?: (message: string, error: unknown) => void;
  /** Vault-unlocked gate. When provided and `false`, `tick` + `fireEntry`
   *  are no-ops — they skip BEFORE advancing the scheduler clock, so
   *  due entries stay due for catch-up on unlock, and they do NOT re-arm
   *  (the per-entry one-shot timers go dormant rather than busy-loop on a
   *  past `next_run_at`). The coordinator re-arms via `tick()` on unlock.
   *  Absent → un-gated (legacy / tests). */
  isVaultUnlocked?: () => boolean;
}

export interface ServerAutoRunHandle {
  /** Start the scheduler — refreshes roster, hydrates circuit state,
   *  arms per-entry timers. Fires an immediate tick for anything
   *  already due. */
  start(): Promise<void>;
  /** Clear all pending timers and close admission, then wait for
   *  scheduler-owned background work and in-flight executions at most
   *  `STOP_GRACE_MS`. A tick in flight runs no further entry; a `tick()` asked
   *  for afterwards fires nothing until `start()`. */
  stop(): Promise<void>;
  /** Run a single synchronous tick — for tests and for the
   *  server-boot "catch up anything due now" path. */
  tick(): Promise<TickReport>;
  /** Rebuild the roster (install / uninstall / enable / disable) +
   *  reset per-entry timers. */
  refreshRoster(): Promise<void>;
  /** User-initiated rearm after circuit-breaker auto-disable, by roster
   *  key — the dish's id (D-319). */
  resetCircuit(key: string): void;
  /** D-268 amendment 4 — how a run a dish's timer started ended that had waited for the owner's yes or for a peer: on that
   *  timer's breaker as its fire's own end would have been. When it runs next stands. */
  waitedRunEnded?(dish_id: string, result: ExecuteResponse): void;
  /** Read-only roster view, keyed by dish — used by status CLI + tests. */
  readonly roster: ReadonlyMap<string, AutoRunEntry>;
  /** True while scheduler-owned work is running, including a fire executing
   *  or persisting its final state. Used by the drain orchestrator to wait for
   *  a clean shutdown. */
  inFlight(): boolean;
  /** Resolves once every fire and scheduler-owned task in flight has
   *  finished, however long the runs take: what a pause or a maintenance
   *  window waits for after `stop()` (`StoppableService.settled`). */
  settled?(): Promise<void>;
}

/** A tick whose dish was switched off after the roster was built: nothing
 *  ran, nothing failed. */
class SkippedFire extends Error {}

/** The longest a timer waits before it looks at the clock again.
 *
 *  ⛔ A TIMER DOES NOT COUNT TIME ASLEEP. Node's timers run on a clock that
 *  stops while the machine sleeps, so one armed for the whole wait to
 *  `next_run_at` fired late by every hour the lid was shut: a daily auto-run on
 *  a laptop awake nine hours a day next ran about two and a half days later.
 *  Capped, a timer wakes within a minute of the machine and finds the entry due
 *  on the wall clock. The cap also keeps a wait under setTimeout's 2^31-1 ms
 *  limit, past which Node fires at once. */
export const AUTO_RUN_TIMER_RECHECK_MS = 60_000;

/** How long a daily run (`once_a_day`) waits after Recued was off, asleep or locked.
 *
 *  ⛔ THE FIRST CHECK COMES WITHIN A MINUTE, BEFORE THE NETWORK AND THE NIGHT'S MAIL.
 *  Any other timer puts that right at its next check; a daily one has none that day. On
 *  a laptop opened at 7:40 the morning brief would lack the night's mail (fetched every
 *  30 seconds) and calendar changes (every 5 minutes), and a run after the hours that
 *  finds no Wi-Fi yet fails and is not tried again. */
export const AUTO_RUN_SETTLE_MS = 6 * 60_000;

export const createServerAutoRunScheduler = (
  config: ServerAutoRunConfig,
): ServerAutoRunHandle => {
  const now = config.now ?? (() => Date.now());
  const scheduler = config.scheduler
    ?? createAutoRunScheduler({ mintProcessId: config.mintProcessId });
  const setTimer = config.setTimer ?? ((fn, ms) => {
    const t = setTimeout(fn, ms);
    (t as { unref?: () => void }).unref?.();
    return t;
  });
  const clearTimer = config.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
  const dishes = config.dishStore ?? config.executeDeps?.dishStore;
  /** A dish's timer is on: its row, and the dish's own switch. */
  const timerOn = (dish_id: string): boolean =>
    (config.settingsStore ? config.settingsStore.isEnabled(dish_id) : true)
    && dishes?.get(dish_id)?.enabled === true;
  const execute = config.execute ?? ((request: ExecuteRequest) => {
    if (!config.executeDeps) {
      throw new Error('auto-run scheduler: executeDeps required when no custom execute provided');
    }
    const recipe = request.recipe_id ? config.recipeStore.get(request.recipe_id) : null;
    const enabled = !!recipe?.auto_run && request.dish_id !== undefined && timerOn(request.dish_id);
    if (config.executeDeps.preapprovalDriver) return config.executeDeps.preapprovalDriver.executeAutoRun(request, enabled);
    // Recheck when a timer actually fires; a roster built before Disarm must
    // not dispatch a now-disabled timer through the ordinary path.
    return enabled ? handleExecute(config.executeDeps, request) : Promise.resolve(null);
  });

  const timers = new Map<string, unknown>();
  /** When a tick last looked at the clock, and until when daily runs wait. */
  let lookedAt = now();
  let settledAt = lookedAt;
  const runsOnceADay = ({ recipe_id, dish_id }: AutoRunEntry): boolean => {
    const recipe = config.recipeStore.get(recipe_id);
    const gate = recipe && recipeTimeWindow(recipe, dishes?.get(dish_id ?? '')?.config_overlay);
    return gate?.kind === 'window' && gate.window.once_a_day === true;
  };
  let running = false;
  let inflightCount = 0;
  const backgroundTasks = new Set<Promise<void>>();
  /** Every fire in flight, direct `tick()` calls included — what `stop()`
   *  waits on, so it settles only after a fire's circuit write has landed. */
  const inflightFires = new Set<Promise<void>>();
  /** True from `stop()` until the next `start()`: a `tick()` asked for
   *  meanwhile — the vault-unlock kick, a test — fires nothing. */
  let stopped = false;
  /** Bumped by every `stop()`. A tick keeps the value it started under and
   *  runs no further entry once it moves, so a stop waits for at most the
   *  entry already running instead of every entry the tick fired. */
  let stopEpoch = 0;
  /** The server has begun its restart drain (`executeDeps.isDraining`, bound
   *  late where the lifecycle exists). A run started now would only be refused
   *  or killed, so none is attempted. */
  const draining = (): boolean => config.executeDeps?.isDraining?.() === true;

  const reportBackgroundError = (message: string, error: unknown): void => {
    try {
      if (config.onBackgroundError) {
        config.onBackgroundError(message, error);
      } else {
        console.error(`[auto-run] ${message}`, error);
      }
    } catch {
      // A diagnostics hook must never promote a contained scheduler failure
      // back into the process-wide fatal `unhandledRejection` path.
    }
  };

  /** Attach the rejection handler immediately and retain the raw task through
   *  settlement. Using both branches of `then` avoids creating a detached
   *  rejected promise from `finally`, while stop() can still await the task. */
  const launchBackground = (message: string, task: Promise<void>): void => {
    backgroundTasks.add(task);
    void task.then(
      () => {
        backgroundTasks.delete(task);
      },
      (error) => {
        backgroundTasks.delete(task);
        reportBackgroundError(message, error);
      },
    );
  };

  /** D-319 — one install input per dish of each installed auto-run recipe. */
  const listInstallInputs = (): AutoRunInstallInput[] => {
    const stored = config.recipeStore.listStored();
    const out: AutoRunInstallInput[] = [];
    for (const row of stored) {
      let recipe: RecipeDefinition;
      try {
        recipe = JSON.parse(row.recipe_json) as RecipeDefinition;
      } catch {
        continue;
      }
      if (!recipe.auto_run) continue;
      for (const dish of dishes?.listByRecipe(recipe.recipe_id) ?? []) {
        const legacyEnabled = timerOn(dish.dish_id);
        const enabled = config.executeDeps?.preapprovalDriver?.autoRunEligible(dish.dish_id, legacyEnabled) ?? legacyEnabled;
        out.push({
          recipe_id: recipe.recipe_id,
          dish_id: dish.dish_id,
          publisher_id: row.publisher_id,
          // A timer switched off maps to a non-'enabled' status so
          // `rosterAllAutoRun` drops it — same mechanism the extension
          // install registry used for its pause state.
          status: !enabled
            ? 'disabled_by_user'
            : 'enabled',
          auto_run: recipe.auto_run,
        });
      }
    }
    return out;
  };

  const clearAllTimers = () => {
    for (const t of timers.values()) clearTimer(t);
    timers.clear();
  };

  const scheduleNext = (entry: AutoRunEntry) => {
    if (!running) return;
    if (entry.auto_disabled) return;
    const key = autoRunKey(entry);
    const existing = timers.get(key);
    if (existing !== undefined) clearTimer(existing);
    const delay = Math.min(
      AUTO_RUN_TIMER_RECHECK_MS,
      Math.max(AUTO_RUN_SERVER_FLOOR_MS, entry.next_run_at - now()),
    );
    const token = setTimer(() => {
      timers.delete(key);
      launchBackground(
        `timer fire failed for recipe ${entry.recipe_id} (dish ${key})`,
        fireEntry(key),
      );
    }, delay);
    timers.set(key, token);
  };

  const hydrateFromCircuitStore = () => {
    const states = config.circuitStore.list();
    for (const state of states) {
      const entry = scheduler.roster.get(state.dish_id);
      if (!entry) continue;
      entry.consecutive_failures = state.consecutive_failures;
      entry.auto_disabled = state.auto_disabled;
    }
  };

  const persistCircuitState = (key: string, nowMs: number, reason?: string) => {
    const entry = scheduler.roster.get(key);
    if (!entry) return;
    config.circuitStore.set({
      dish_id: key,
      recipe_id: entry.recipe_id,
      consecutive_failures: entry.consecutive_failures,
      auto_disabled: entry.auto_disabled,
      ...(entry.consecutive_failures > 0 ? { last_failure_at: nowMs } : {}),
      ...(reason ? { last_failure_reason: reason } : {}),
    });
  };

  /** D-268 — a timer as its notices name it: as the app names its automation (`automationNameOf`). */
  const unitOf = (key: string, recipe_id: string, dish_id: string | undefined): AutomationUnitRef => {
    const name = automationNameOf(() => ({
      recipe: config.recipeStore.get(recipe_id),
      dish: dish_id !== undefined ? dishes?.get(dish_id) : undefined,
    }));
    return { kind: 'auto_run', id: key, recipe_id, ...(name !== undefined ? { name } : {}) };
  };

  const { onAutomationFailure } = config;
  /** Of a run approved in advance, the approvals' queue then says nothing more (`preapproval-ends.ts`). */
  const tellOwner: TellOwnerOfAutomation | undefined = onAutomationFailure && ((notice, unit, run_id) => {
    onAutomationFailure(notice, unit);
    config.executeDeps?.preapprovalEnds?.told(run_id);
  });

  /** One approved in advance that nobody can tell the end of: the approvals tell the owner, and have switched its timer off, with
   *  the reason (`preapproval-activations.ts`, `retire`). */
  const leftToApprovals = (result: ExecuteResponse): boolean =>
    config.executeDeps?.preapprovalEnds?.unclear(executeResponseAuditRunId(result)) === true;

  const waitedRunEnded = (dish_id: string, result: ExecuteResponse): void => {
    const recipe_id = dishes?.get(dish_id)?.recipe_id;
    if (recipe_id === undefined || runWasStopped(result) || leftToApprovals(result)) return;
    // A timer the owner switched off is not on the roster; one that stopped itself is, disabled.
    const entry = scheduler.roster.get(dish_id);
    const already_off = entry === undefined ? 'otherwise' as const : entry.auto_disabled ? 'over_failures' as const : undefined;
    const ended = settleWaitedRun(result, { unit: unitOf(dish_id, recipe_id, dish_id), already_off, tell: tellOwner,
      prior_consecutive_failures: entry?.consecutive_failures ?? 0, threshold: CIRCUIT_BREAKER_THRESHOLD });
    if (ended === undefined || entry === undefined || already_off !== undefined) return;
    entry.consecutive_failures = ended.consecutive_failures;
    entry.auto_disabled = ended.disarm;
    persistCircuitState(dish_id, now(), ended.error);
    config.onFired?.(recipe_id);
  };

  /** Run one fired entry, kept in `inflightFires` until its finalization has
   *  landed. */
  const executeFired = (
    key: string,
    process_id: string,
    firedAt: number,
  ): Promise<void> => {
    const fire = executeFiredInner(key, process_id, firedAt);
    inflightFires.add(fire);
    const clear = (): void => { inflightFires.delete(fire); };
    void fire.then(clear, clear);
    return fire;
  };

  const executeFiredInner = async (
    key: string,
    process_id: string,
    firedAt: number,
  ): Promise<void> => {
    const fired = scheduler.roster.get(key);
    if (!fired) return;
    const { recipe_id } = fired;
    const dish_id = fired.dish_id;
    const unitOfTimer = (): AutomationUnitRef => unitOf(key, recipe_id, dish_id);
    scheduler.markStarting(key, process_id, firedAt);
    inflightCount++;
    let outcome: AutoRunOutcome = 'failed';
    let nextRunHint: number | undefined;
    let failureReason: string | undefined;
    // D-268 — what KIND of failure it was, which decides whether waiting for the
    // breaker buys anything at all.
    let failureCode: string | undefined;
    let failureNeeds: readonly RunNeed[] | undefined;
    // D-402 slice E4b — the failing run, so a hand-off's notice can carry it on in Chat.
    let failureRunId: string | undefined;
    let totalRefusal = false;
    /** D-268 — the run reported an error the recipe DECIDED to raise. Nothing
     *  about the circuit changed, so nothing about the circuit is written. */
    let notAFailure = false;
    /** The server refused to start the run because it is restarting. Nothing
     *  ran: no circuit write, no fire broadcast, and the timer's next tick (in
     *  the next process) takes it. */
    let notRun = false;
    let runStopped = false;
    const visibleFailure = (failure: unknown): string => {
      const presented = presentAutomationFailure(failure);
      if (presented.redacted) {
        console.error(
          `[auto-run] recipe ${recipe_id} internal failure: ${presented.internalMessage}`,
        );
      }
      return presented.userMessage;
    };
    try {
      try {
        // D-153 P2.C — pass typed `ExecutionSource` so the execute-handler's
        // policy gate evaluates this run against the
        // `(channel: 'reactive', actor: 'system')` matrix cell. Every
        // auto-run fire is a periodic timer tick — the recipe's
        // `trigger_steps` decide whether the sequential phase actually
        // runs. There's no per-fire synthetic event payload at this
        // dispatch site (D-115 trigger source registry is a later
        // phase), so `event_kind` carries the generic `'auto_run_tick'`
        // placeholder. When the trigger-source registry lands (spec
        // line 587), this widens to the registered event kind.
        // D-319 — fire-time dish gate. A dish switched off (or gone) SKIPS
        // the tick silently: its switch also takes its timer off the roster,
        // so this is the backstop for a roster built a moment before.
        if (dish_id !== undefined && dishes !== undefined && dishes.get(dish_id)?.enabled !== true) {
          throw new SkippedFire();
        }
        // D-319 — the timer fires AS its dish, with its settings (resolved
        // inside handleExecute).
        const result = await execute({
          recipe_id,
          trigger_source: 'auto_run',
          execution_source: {
            channel: 'reactive',
            actor: 'system',
            event_kind: AUTO_RUN_TICK_EVENT_KIND,
            source_recipe: recipe_id,
            // D-341 slice B1b — the timer's dish: what its own standing pre-approval names.
            ...(dish_id !== undefined ? { dish_id } : {}),
            // ⛔ D-215 slice 1a — NO `contract_id` here, deliberately. Same
            // finding as `scheduler.ts` (see the long note there): D-209 §1.4's
            // stamp changed neither the ceiling (a contract-free `system`
            // non-housekeeping source already resolves to the same `read` HOLD)
            // nor the grant axis (the owner sentinel is rejected as a bound door
            // id), but made every source contract-bearing — so
            // `gateRecipeAgainstPolicy` threw "requires a ContractSnapshot" and
            // every auto-run tick failed at the gate.
          },
          process_id,
          ...(dish_id !== undefined ? { dish_id } : {}),
        });
        nextRunHint = result?.next_run_at;
        // D-115 outcome classification mirrors the extension controller:
        // trigger_skipped takes precedence (silent-skip), then
        // success/failure. Skipped keeps the failure counter unchanged;
        // a failed run increments toward the circuit breaker.
        // ⛔⛔ A DURABLE PAUSE IS A THIRD STATE, AND CLASSIFYING IT AS `failed`
        // DISABLED THE RECIPE. The engine returns `success: false` with an
        // EMPTY `errors` array when a run pauses on a preflight gate, so
        // deciding on `!success` alone recorded a failure whose reason degraded
        // to the generic "execution failed" — and `CIRCUIT_BREAKER_THRESHOLD`
        // consecutive holds set `auto_disabled`. Any auto-run recipe whose
        // first write is approval-gated therefore switched itself off while its
        // asks sat unanswered: at a 15-minute interval, inside an hour and a
        // half, with nothing on the record mentioning approval.
        //
        // A hold is the system working. The ask IS the surface the owner acts
        // on, the checkpoint is durable, and the next tick should keep firing.
        //
        // ⚠ `awaiting_approval` / `awaiting_peer` are set on the response ONLY
        // when the pause is durable — a downgraded pause with no checkpoint
        // stays a terminal failure, which is right, because nothing will ever
        // come back to finish it. Reading the marker rather than
        // `result.awaiting_*` on the engine result is what keeps that
        // distinction.
        const heldForAnswer = result?.awaiting_approval === true
          || result?.awaiting_peer === true;
        if (result === null || result.trigger_skipped) {
          outcome = 'skipped';
        } else if (heldForAnswer) {
          outcome = 'held';
        } else if (leftToApprovals(result) || automatedMailSkipReason(result) !== undefined) {
          outcome = 'skipped';
          notAFailure = true;
        } else if (result.success) {
          // D-268 — a `foreach` is continue-on-error, so a run whose every item
          // was refused reports `success: true` and writes no error. D-237's
          // predicate is the only thing that can tell the two apart; until now
          // its only consumers were the D-214 case compiler, so nothing
          // notified and nothing stopped.
          // ⛔ The OUTCOME stays `'failed'` for the counter's sake but the run
          // genuinely completed — nothing here may rewrite its anchor status.
          if (runYieldIsTotalRefusal(deriveRunYield(result.steps))) {
            outcome = 'failed';
            totalRefusal = true;
            failureReason = 'This run attempted items and every one was refused.';
            failureRunId = executeResponseAuditRunId(result);
          } else {
            outcome = 'success';
            // D-348 §8.7 (ruled 2026-12-20) — it completed, but some files it was to save were not: the owner hears
            // of it once for this run, and nothing moves toward stopping it.
            const unsaved = filesUnsavedOf(result);
            if (unsaved > 0) {
              const unit = unitOfTimer(), run_id = executeResponseAuditRunId(result);
              try {
                tellOwner?.(describeFilesUnsavedNotice({ unit, unsaved, run_id }), unit, run_id);
              } catch {
                // Telling the owner is best-effort; a broken consumer must not turn a run into a failed fire.
              }
            }
          }
        } else {
          outcome = 'failed';
          const first = result.errors[0] as { message?: string; code?: string } | undefined;
          failureCode = typeof first?.code === 'string' ? first.code : undefined;
          failureReason = visibleFailure(first?.message ?? 'execution failed');
          // D-346 follow-up — what the run needed, so the notice says how to fix it.
          failureNeeds = (result as { run_needs?: readonly RunNeed[] }).run_needs;
          failureRunId = executeResponseAuditRunId(result);
          runStopped = runWasStopped(result);
        }
      } catch (e) {
        if (e instanceof SkippedFire) {
          outcome = 'skipped';
        } else if (isRunRefusedForNow(e)) {
          // ⛔ NOT RUN IS NOT FAILED — see `notRun`. A restart or (D-188) a pause.
          outcome = 'skipped';
          notRun = true;
        } else {
          outcome = 'failed';
          const code = (e as { code?: unknown } | null)?.code;
          failureCode = typeof code === 'string' ? code : undefined;
          runStopped = code === 'run_killed';
          failureReason = visibleFailure(e);
          const run_id = (e as { run_id?: unknown } | null)?.run_id;
          failureRunId = typeof run_id === 'string' ? run_id : undefined;
        }
      }
      if (runStopped) {
        // By the owner or by a restart: not evidence about the recipe, so the
        // breaker and the owner hear nothing of it.
        outcome = 'skipped';
        notAFailure = true;
      }
      if (notRun) notAFailure = true;
      // D-268 amendment 4 — off by now, over a run that had waited: the owner knows, and the row keeps saying why.
      if (scheduler.roster.get(key)?.auto_disabled === true) { outcome = 'skipped'; notAFailure = true; }

      // Finalization is part of the in-flight unit. In particular, keep the
      // shutdown gate raised through the SQLite circuit write; releasing it
      // after `execute` but before this write lets close_db race the store.
      // D-268 — classify BEFORE `markFinished`, because the prior counter is the
      // episode boundary and `markFinished` is what moves it.
      const priorFailures = scheduler.roster.get(key)?.consecutive_failures ?? 0;
      let disarmNow = false;
      if (outcome === 'failed') {
        // D-319 — the failing unit is the dish's timer.
        const unit = unitOfTimer();
        const report = decideAutomationFailure({
          unit,
          code: failureCode,
          total_refusal: totalRefusal,
          reason: failureReason ?? 'execution failed',
          prior_consecutive_failures: priorFailures,
          threshold: CIRCUIT_BREAKER_THRESHOLD,
          needs: failureNeeds,
          run_id: failureRunId,
        });
        // ⚠ A `conditional` code reaching here means the run reported an error
        // the recipe DECIDED to raise — a tripped guard. It is not evidence the
        // recipe is broken, so it must not touch the counter either.
        if (report.not_a_failure) {
          outcome = 'skipped';
          // ⛔ AND THE REASON GOES WITH IT. `persistCircuitState` writes
          // `last_failure_reason` whenever a reason is truthy, and re-stamps
          // `last_failure_at` whenever the counter is non-zero — so a tripped
          // guard arriving after a REAL failure would overwrite that failure's
          // reason and time with a non-failure's, on the row every kill-switch
          // surface reads.
          //
          // ⛔ AND CLEARING THE REASON IS NOT THE FIX — IT ERASES THE PRIOR ONE.
          // `persistCircuitState` writes a WHOLE ROW with the reason omitted
          // when falsy, so blanking it leaves `consecutive_failures: 1` beside
          // no reason at all. "Nothing happened" has to mean the row is not
          // rewritten, which is what `notAFailure` below buys.
          notAFailure = true;
        } else {
          disarmNow = report.disarm && report.consecutive_failures < CIRCUIT_BREAKER_THRESHOLD;
          if (report.notice) {
            try {
              tellOwner?.(report.notice, unit, failureRunId);
            } catch {
              // Telling the owner is best-effort; a broken consumer must not
              // turn a recorded failure into a failed fire.
            }
          }
        }
      }
      scheduler.markFinished(key, outcome, nextRunHint, now(),
        ...(disarmNow ? [{ disarmNow: true }] as const : []));
      // ⚠ A tripped guard skips the persist entirely. Every other outcome still
      // writes, including `skipped` / `held` — unchanged, and out of scope here:
      // a `trigger_skipped` tick has always rewritten this row without a reason.
      if (!notAFailure) persistCircuitState(key, now(), failureReason);
      try {
        if (!notRun) config.onFired?.(recipe_id);
      } catch {
        // A broken listener is a UI bug, not a scheduler bug.
      }
    } finally {
      inflightCount--;
    }
  };

  const fireEntry = async (key: string): Promise<void> => {
    // Stopped: the timer that called this was armed before the stop, and
    // nothing re-arms it.
    if (stopped) return;
    // Vault-locked gate: skip before advancing the scheduler clock so the
    // entry stays due, and do NOT re-arm — the dormant one-shot timer is
    // re-armed by the coordinator's `tick()` kick on unlock.
    if (config.isVaultUnlocked && !config.isVaultUnlocked()) return;
    // Draining: leave the entry due and look again at the floor cadence, so a
    // drain that ends without a restart resumes firing on its own. The stop
    // that follows a drain clears the timer.
    if (draining()) {
      const entry = scheduler.roster.get(key);
      if (entry) scheduleNext(entry);
      return;
    }
    // ⛔ RUN EVERY ENTRY THE TICK FIRES, NOT ONLY THIS TIMER'S. `scheduler.tick`
    // advances the `next_run_at` of every due entry; running just `key` let any
    // other due entry move on a whole interval without running. After a sleep
    // every auto-run that came due is due at once, and the first timer to wake
    // used to run itself alone. `tick()` runs them all and re-arms every timer.
    await tick();
  };

  const refreshRoster = async (): Promise<void> => {
    const installs = listInstallInputs();
    const next = rosterAllAutoRun({
      installs,
      previousRoster: scheduler.roster,
      now: now(),
      mintProcessId: config.mintProcessId,
    });
    // No timer looked at the clock until now: a gap says nothing.
    if (scheduler.roster.size === 0) lookedAt = now();
    scheduler.setRoster(next);
    hydrateFromCircuitStore();
    clearAllTimers();
    if (running) {
      for (const [, entry] of scheduler.roster) scheduleNext(entry);
    }
  };

  const tick = async (): Promise<TickReport> => {
    // Vault-locked gate: skip the whole tick while sealed. No clock
    // advance (due entries stay due), no timer re-arm (the scheduler
    // goes dormant rather than busy-looping on past `next_run_at`s).
    // The coordinator calls `tick()` again on unlock to fire the
    // catch-up + re-arm every roster entry.
    if (config.isVaultUnlocked && !config.isVaultUnlocked()) {
      return { fired: [], skipped_overlap: [], skipped_circuit: [] };
    }
    // Stopped, or the server draining: no clock advance, so what is due stays
    // due for the next process.
    if (stopped || draining()) {
      return { fired: [], skipped_overlap: [], skipped_circuit: [] };
    }
    const epoch = stopEpoch;
    const t = now();
    // Each timer looks once a minute, so a longer gap was a sleep or a locked vault.
    if (t - lookedAt > 3 * AUTO_RUN_TIMER_RECHECK_MS) settledAt = t + AUTO_RUN_SETTLE_MS;
    lookedAt = t;
    if (t < settledAt) {
      for (const entry of scheduler.roster.values()) {
        if (entry.next_run_at <= t && runsOnceADay(entry)) entry.next_run_at = settledAt;
      }
    }
    const report = scheduler.tick(t);
    // Dispatch each fired entry sequentially — a server is a
    // constrained resource and we don't want 200 reactive recipes
    // all hitting the engine at once. A future tuning knob could
    // parallelize with a concurrency cap; Phase 4 keeps it simple.
    for (const fired of report.fired) {
      // A stop (or the drain) that landed while an earlier entry ran ends the
      // tick here: stopping waits for at most the entry already running. The
      // entries left out lose only this cycle — the roster is rebuilt fresh by
      // the next `start()`.
      if (stopEpoch !== epoch || draining()) break;
      await executeFired(fired.key, fired.process_id, t);
    }
    // Rearm timers for every entry that's now got an updated
    // next_run_at (tick advanced them and markFinished may have
    // overridden dynamic entries).
    if (running) {
      for (const [, entry] of scheduler.roster) scheduleNext(entry);
    }
    return report;
  };

  return {
    async start() {
      if (running) return;
      running = true;
      stopped = false;
      settledAt = now() + AUTO_RUN_SETTLE_MS;
      try {
        await refreshRoster();
      } catch (error) {
        // A failed roster hydration must not leave the handle looking started:
        // callers can fix the dependency and retry the same handle.
        running = false;
        clearAllTimers();
        throw error;
      }
      // Immediate catch-up tick for anything due at boot. setTimeout
      // would otherwise wait the full AUTO_RUN_SERVER_FLOOR_MS
      // before firing the first round.
      launchBackground('initial background tick failed', tick().then(() => undefined));
    },
    async stop() {
      running = false;
      stopped = true;
      stopEpoch += 1;
      clearAllTimers();
      // Every fire in flight — a direct `tick()`'s included — settles only
      // after its circuit write, so a stop requested during persistence does
      // not settle before it. Every scheduler-owned task is waited on too:
      // scheduler.tick(), roster lookup, circuit persistence and timer re-arm
      // can fail outside a fire. A recipe run slower than the grace is the
      // drain's to kill; `inFlight()` keeps reporting it meanwhile.
      await settleWithin(
        Promise.allSettled([...inflightFires, ...backgroundTasks]),
        STOP_GRACE_MS,
      );
    },
    tick,
    refreshRoster,
    waitedRunEnded,
    resetCircuit(key) {
      scheduler.resetCircuit(key, now());
      config.circuitStore.clear(key);
      const entry = scheduler.roster.get(key);
      if (entry && running) scheduleNext(entry);
    },
    get roster() {
      return scheduler.roster;
    },
    inFlight() {
      return backgroundTasks.size > 0 || inflightCount > 0;
    },
    async settled() {
      await Promise.allSettled([...inflightFires, ...backgroundTasks]);
    },
  };
};
