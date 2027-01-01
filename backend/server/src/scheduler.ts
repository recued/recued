/** Server-side scheduler loop.
 *
 *  Ticks once per minute, walks enabled schedules, fires any that are
 *  due via the server's recipe executor. Each instance runs its own
 *  scheduler — no cross-instance coordination. The extension aggregates
 *  schedules from each instance for display but never arbitrates firing.
 *
 *  Dedupe guard: a schedule is only fired once per cron minute (we
 *  compare `last_run_at` to the matched minute's timestamp). If the
 *  server restarts between ticks, a schedule that was about to fire
 *  will fire on the next tick after recovery — "skipped for >1 minute"
 *  is surfaced in last_status for observability.
 */

import {
  CIRCUIT_BREAKER_THRESHOLD,
  deriveRunYield,
  RpcError,
  runYieldIsTotalRefusal,
} from '@recued/contracts';
import type { RunNeed } from '@recued/contracts';
import { settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import type { Schedule } from '@recued/scheduler';
import {
  nextScheduleMatch,
  countMissedCycles,
  buildMissedRunReport,
  buildBackfillMetadata,
  isFixedTimeCron,
  localMinuteAt,
  scheduleCronZone,
  scheduleHandledThrough,
  type BackfillMetadata,
  type MissedRunReport,
} from '@recued/scheduler';
import { selectRecurringScheduleTick } from './automation-start-decisions.js';
import { handleExecute, type ExecuteHandlerDeps } from './execute-handler.js';
import { executeResponseAuditRunId, type ExecuteRequest, type ExecuteResponse } from './types.js';
import { withScheduleFailureTest } from './storage/schedule-failure-tests.js';
import type { ScheduleStore } from './schedule-store.js';
import { skipScheduleForMailboxSync } from './schedule-mailbox-sync.js';
import { retireSchedule } from './schedule-retire.js';
import { emitSchedule } from './events/emit-sites.js';
import { buildPackOpResolution, missingPackDependencies } from './pack-inventory.js';
import { presentAutomationFailure } from './automation-failure.js';
import type { NotificationMessage } from '@recued/notification';
import {
  automatedMailSkipReason,
  decideAutomationFailure,
  automationNameOf,
  describeFilesUnsavedNotice,
  filesUnsavedOf,
  firstErrorOf,
  runWasStopped,
  settleWaitedRun,
  type AutomationUnitRef,
} from './automation-failure-reporter.js';
import { isRunRefusedForNow } from './pause-approval.js';

export interface SchedulerConfig {
  promptScheduleTick?: (closed: () => boolean) => Promise<void>;
  store: ScheduleStore;
  executeDeps: ExecuteHandlerDeps;
  /** D-269 — the server's declared IANA zone, for schedules that carry none.
   *
   *  ⛔ WITHOUT IT A CRON FIRES IN THE HOST'S ZONE. `cronMatchesAt` used to read
   *  `Date#getHours()`, so `0 9 * * *` meant 9am wherever the process ran — a
   *  Hong Kong owner on a Virginia VPS got their 07:00 brief at 19:00.
   *
   *  ⚠ A THUNK, read per tick: under `follows_host` the answer is the host
   *  clock, and the scheduler outlives any single reading of it. Absent ⇒
   *  host-local, which is the pre-D-269 behaviour. */
  serverTimeZone?: () => string | undefined;
  /** Deterministic execution seam for lifecycle tests. Production uses the
   *  real execute handler. */
  execute?: typeof handleExecute;
  /** Override for tests. */
  now?: () => number;
  /** Tick frequency in ms. Default 60s. Set lower for tests. */
  tickIntervalMs?: number;
  /** Reports failures from scheduler-owned background ticks. Manual `tick()`
   *  calls still reject to their caller. The hook is guarded so diagnostics
   *  cannot turn a contained tick failure into an unhandled rejection. */
  onBackgroundError?: (message: string, error: unknown) => void;
  /** D-266 — called once per tick with the freshly recomputed set of
   *  misses waiting on an owner who chose `missed_policy: 'ask'`.
   *
   *  The scheduler stays ignorant of asks: it hands over a REPORT and the
   *  implementation decides whether to raise, leave, or cancel. Absent ⇒
   *  `Ask me` schedules simply wait for the Automation card, which is the
   *  behaviour before this seam existed.
   *
   *  ⚠ CALLED ON EVERY TICK, INCLUDING WITH AN EMPTY REPORT. The empty
   *  call is not a no-op to the consumer — it is how an ask raised for
   *  misses that have since resolved THEMSELVES (the next regular cycle
   *  fired) gets cancelled. Skipping the call when there is nothing to
   *  report would strand exactly those asks. */
  onMissedRuns?: (report: MissedRunReport) => void | Promise<void>;
  /** D-268 — called with a notice whenever a failed fire earns one (the first
   *  failure of an episode, and the disarm). Absent ⇒ failures are recorded on
   *  the row exactly as before and nothing reaches the owner.
   *
   *  🔑 THE SAME POSTURE AS `onMissedRuns` ABOVE, FOR THE SAME REASON: the
   *  scheduler hands over a REPORT and stays ignorant of the notification block.
   *  A slow or dead owner channel must not be able to delay a tick, so the
   *  consumer owns delivery and this returns void.
   *
   *  ⚠ The DISARM is not delegated — the scheduler owns the store, so it writes
   *  `enabled: false` itself. Only the telling is handed out. */
  onAutomationFailure?: (notice: NotificationMessage, unit: AutomationUnitRef) => void;
  /** D-268 — how many consecutive failures disarm a schedule whose failure
   *  class earns the wait. Injectable for tests; production passes
   *  `CIRCUIT_BREAKER_THRESHOLD`. */
  failureThreshold?: number;
  /** Vault-unlocked gate. When provided and `false`, a tick is a no-op
   *  (no schedule fires) — autonomous execution must not run while the
   *  vault is sealed (its recipes can't reach credentials, and the run
   *  would write cache rows the locked store can't encrypt). The
   *  `setInterval` keeps ticking, so firing self-resumes within one
   *  interval once unlocked; the coordinator also kicks an immediate
   *  catch-up tick on unlock. Absent → un-gated (legacy / tests). */
  isVaultUnlocked?: () => boolean;
}

export interface SchedulerHandle {
  start(): void;
  /** Stop the tick interval and close admission: a tick in flight finishes
   *  the schedule it is firing and fires no other, and no new tick fires
   *  anything until `start()`. Waits for in-flight ticks at most
   *  `STOP_GRACE_MS`.
   *
   *  ⛔ IT USED TO WAIT FOR EVERY IN-FLIGHT TICK, and a tick fires each due
   *  schedule one after another — so a restart's `pause_scheduler` step waited
   *  for every remaining due recipe run, ran out of its 5 s, and the aborted
   *  step made an update refuse to swap versions. The drain now kills the runs
   *  themselves; `inFlight()` still reports a tick that outlives the grace, so
   *  `await_inflight` keeps covering it before the database closes. */
  stop(): Promise<void>;
  /** `stop()` without waiting at all: the interval stops and admission closes
   *  the same way. Kept for callers that poll `inFlight()` themselves. */
  pause(): void;
  /** Resolves once every tick in flight has finished, the runs it fired
   *  included, however long they take: what a pause or a maintenance window
   *  waits for after `stop()` (`StoppableService.settled`). */
  settled?(): Promise<void>;
  /** True when a tick is currently in-flight. Phase C drain
   *  orchestrator reads this via `getInFlightCount`. */
  inFlight(): boolean;
  /** Run one tick synchronously. Useful for tests. Fires due schedules
   *  and returns the list of schedule_ids that fired. */
  tick(): Promise<string[]>;
  refreshReviewedWake?(): void;
  /** D-268 amendment 4 — how a run a schedule started ended that had waited for the owner's yes or for a peer: on that
   *  schedule's books as its fire's own end would have been. The fire's times stand. */
  waitedRunEnded?(schedule_id: string, result: ExecuteResponse, request: ExecuteRequest): void;
}

/** Truncate a timestamp to the start of its minute. */
const startOfMinute = (ms: number): number => {
  const d = new Date(ms);
  d.setSeconds(0, 0);
  return d.getTime();
};

export const createScheduler = (config: SchedulerConfig): SchedulerHandle => {
  const now = config.now ?? (() => Date.now());
  const intervalMs = config.tickIntervalMs ?? 60_000;
  let handle: ReturnType<typeof setInterval> | null = null;
  let reviewedWake: ReturnType<typeof setTimeout> | undefined;
  /** Every interval-driven tick remains owned until it settles. Ticks may
   *  overlap so a slow schedule does not starve unrelated schedules; tracking
   *  only the newest promise lets a short later tick hide an older live one
   *  from shutdown. */
  const inFlightTicks = new Set<Promise<void>>();
  /** Schedule IDs currently being fired in any tick. Prevents an
   *  overlapping tick from re-firing the same schedule when its run is
   *  longer than `intervalMs` — without this, a schedule that takes
   *  2 minutes on a 1-minute tick would start firing again before the
   *  first execution finished. */
  const firingNow = new Set<string>();
  /** True from `stop()` / `pause()` until the next `start()`: a tick asked for
   *  meanwhile — the vault-unlock catch-up, a test — fires nothing. */
  let stopped = false;
  /** Bumped by every `stop()` / `pause()`. A tick keeps the value it started
   *  under and fires no further schedule once it moves, so a stop ends the
   *  tick after the one schedule it is firing instead of after every due one. */
  let stopEpoch = 0;
  /** The server has begun its restart drain (`executeDeps.isDraining`, bound
   *  late where the lifecycle exists). A run started now would only be refused
   *  or killed, and a pre-approved occurrence claimed for it would be spent on
   *  nothing, so no schedule is even attempted. */
  const draining = (): boolean => config.executeDeps.isDraining?.() === true;
  /** Per-tick memo of the installed-pack resolution (the fire-time pack gate).
   *  Rebuilt on every tick — an install or uninstall between ticks must be seen,
   *  and a memo that outlived the tick would gate on a stale inventory. */
  let packResolutionMemo: ReturnType<typeof buildPackOpResolution> | null = null;
  const packResolutionForTick = (): ReturnType<typeof buildPackOpResolution> => {
    packResolutionMemo ??= buildPackOpResolution(
      () => config.executeDeps.contractScan!('installed_pack', []),
      (slug) => config.executeDeps.executorConfig.manifests.get(slug),
    );
    return packResolutionMemo;
  };

  const reportBackgroundError = (message: string, error: unknown): void => {
    try {
      if (config.onBackgroundError) {
        config.onBackgroundError(message, error);
      } else {
        console.error(`[scheduler] ${message}`, error);
      }
    } catch {
      // A diagnostics hook must never promote a contained scheduler failure
      // back into the process-wide fatal `unhandledRejection` path.
    }
  };

  const isOneShot = (schedule: Schedule): boolean => schedule.mode === 'one_shot';
  /** D-268 — the schedule as its notices name it: as the app names its automation (`automationNameOf`). */
  const unitOfSchedule = (schedule: Schedule): AutomationUnitRef => {
    const name = automationNameOf(() => ({
      recipe: config.executeDeps.recipeStore.get(schedule.recipe_id),
      dish: schedule.dish_id !== undefined ? config.executeDeps.dishStore?.get(schedule.dish_id) : undefined,
    }));
    return {
      kind: 'schedule',
      id: schedule.schedule_id,
      recipe_id: schedule.recipe_id,
      ...(name !== undefined ? { name } : {}),
    };
  };

  const oneShotRunAt = (schedule: Schedule): number | null => {
    const runAt = schedule.run_at ?? schedule.next_run_at;
    return typeof runAt === 'number' && Number.isFinite(runAt) ? runAt : null;
  };

  /** Off with failures on its count, Recued turned it off: the owner's own switch clears them (`schedule-handler.ts`). */
  const stoppedOverFailures = (schedule: Schedule): boolean =>
    !isOneShot(schedule) && !schedule.enabled && (schedule.consecutive_failures ?? 0) > 0;

  const waitedRunEnded = (schedule_id: string, result: ExecuteResponse, request: ExecuteRequest): void => {
    const schedule = config.store.get(schedule_id);
    if (schedule === null || runWasStopped(result)) return;
    // What it ran then: the owner may have given it something else to run since, which is not what this says anything of.
    const { recipe_id = schedule.recipe_id, dish_id } = request;
    const already_off = isOneShot(schedule) || recipe_id !== schedule.recipe_id || dish_id !== schedule.dish_id ? 'otherwise' as const
      : schedule.enabled ? undefined : stoppedOverFailures(schedule) ? 'over_failures' as const : 'otherwise' as const;
    const ended = settleWaitedRun(result, { unit: unitOfSchedule({ ...schedule, recipe_id, dish_id }), already_off, tell: config.onAutomationFailure,
      prior_consecutive_failures: schedule.consecutive_failures ?? 0, threshold: config.failureThreshold ?? CIRCUIT_BREAKER_THRESHOLD });
    if (ended === undefined) return;
    config.store.updateRun(schedule_id, {
      ...(already_off !== undefined ? {}
        : { consecutive_failures: ended.consecutive_failures, ...(ended.disarm ? { enabled: false } : {}) }),
      // The row says how its last fire went: this run's, until a later one.
      ...(ended.error !== undefined && schedule.held_run_id !== undefined && schedule.held_run_id === executeResponseAuditRunId(result)
        ? { last_status: 'error' as const, last_error: ended.error } : {}),
    });
    emitSchedule(config.executeDeps.eventBus, 'updated');
  };

  const skipForMailboxSync = (schedule: Schedule, at: number): boolean =>
    skipScheduleForMailboxSync(config.store, schedule, at, now(),
      config.executeDeps.scheduleMailboxSync, config.serverTimeZone?.());

  /** Fire a schedule (regular tick or Smart Backfill catch-up).
   *
   *  `backfill` carries the diagnostic metadata when this fire is a
   *  catch-up — `trigger_source: 'backfill'` + missed_cycles. The
   *  handleExecute call path threads it through to the audit row so
   *  the consolidated audit UI can render the count + the prior
   *  last_run_at inline.
   *
   *  Resolves `false` when the mailbox sync check skipped the occurrence
   *  or the server refused the run because it
   *  is restarting (`draining`). The row is then left exactly as it was, as if
   *  the server had been down at this minute — the next boot's tick sees the
   *  miss and the owner's `missed_policy` decides, and a one-shot is still due. */
  const fireSchedule = async (
    schedule: Schedule,
    fireAt: number,
    backfill?: BackfillMetadata,
  ): Promise<boolean> => {
    if (skipForMailboxSync(schedule, fireAt)) {
      emitSchedule(config.executeDeps.eventBus, 'updated');
      return false;
    }
    const oneShot = isOneShot(schedule);
    // The owner can add or undo a skip while this run is executing, and a run that had waited can stop the schedule.
    const rowNow = (): Schedule => config.store.get(schedule.schedule_id) ?? schedule;
    const nextRun = () => oneShot ? null : nextScheduleMatch(rowNow(), fireAt + 60_000, config.serverTimeZone?.());
    const visibleFailure = (failure: unknown): string => {
      const presented = presentAutomationFailure(failure);
      if (presented.redacted) {
        console.error(
          `[scheduler] schedule ${schedule.schedule_id} internal failure: ${presented.internalMessage}`,
        );
      }
      return presented.userMessage;
    };
    // D-268 — the failure patch a failed fire adds to its `updateRun`, plus the
    // one notice it may owe. Both failure sites below (the result path and the
    // catch) go through this, so the episode counter and the disarm cannot
    // disagree about the same run.
    //
    // ⛔ NEVER CALLED FOR A HOLD OR A SKIP. `awaiting_approval` reports
    // `success: false` with an EMPTY `errors` array, and the long note further
    // down records what treating that as an error already cost once: a one-shot
    // was set `enabled: false` while its ask sat unanswered. A `skipped` status
    // is the D-266 missed-run path and the dish gate, neither of which failed.
    const failurePatch = (
      reason: string,
      code: string | undefined,
      total_refusal: boolean,
      // D-346 follow-up — what the run needed, so the notice says how to fix it.
      needs?: readonly RunNeed[],
      // D-402 slice E4b — the failing run, so a hand-off's notice can carry it on in Chat.
      run_id?: string,
    ): { consecutive_failures?: number; enabled?: false } => {
      const unit = unitOfSchedule(schedule);
      const row = rowNow();
      if (stoppedOverFailures(row)) return {};
      const report = decideAutomationFailure({
        unit,
        code,
        total_refusal,
        reason,
        prior_consecutive_failures: row.consecutive_failures ?? 0,
        threshold: config.failureThreshold ?? CIRCUIT_BREAKER_THRESHOLD,
        needs,
        run_id,
      });
      // A `conditional` code is the recipe deciding not to act and being right
      // to. It leaves the counter alone — it is not an episode and never was.
      if (report.not_a_failure) return { consecutive_failures: row.consecutive_failures ?? 0 };
      if (report.notice) {
        try {
          config.onAutomationFailure?.(report.notice, unit);
        } catch (err) {
          // Telling the owner is best-effort by construction; a broken consumer
          // must not turn a recorded failure into a failed tick.
          config.onBackgroundError?.('[scheduler] automation failure notice', err);
        }
      }
      return {
        consecutive_failures: report.consecutive_failures,
        ...(report.disarm ? { enabled: false as const } : {}),
      };
    };
    // D-215 § 5.2 — `terminalPatch` now covers only the outcomes a one-shot
    // SURVIVES: `error` (the owner needs the evidence and the re-fire
    // handle) and `skipped` (it never ran, so retiring would erase an
    // unfulfilled intent silently). Both are retained disabled and cleared
    // BY HAND — user content, same posture the eviction cascade already
    // takes for schedules. A successful one-shot retires instead (below).
    const terminalPatch = oneShot ? { enabled: false } : {};
    // D-121 Phase 6 — broadcast the fire signal once per schedule
    // tick. The execution lifecycle events (start / complete / error)
    // emit separately from execute-handler; viewers see schedule-fired
    // first, then the matching execution chain in cursor order.
    emitSchedule(config.executeDeps.eventBus, 'fired');
    // D-179 P2 / D-319 — fire-time dish gate. A dish switched off (or gone)
    // SKIPS the fire silently: the schedule ticks forward (`last_status:
    // 'skipped'`), no failed-run noise. The dish switch also writes the
    // schedule's own `enabled`, so this is the backstop. Lookup is
    // best-effort — an unwired dish store degrades to a dishless dispatch
    // via handleExecute's own resolution.
    if (schedule.dish_id !== undefined && config.executeDeps.dishStore) {
      const dish = config.executeDeps.dishStore.get(schedule.dish_id);
      if (!dish || !dish.enabled) {
        config.store.updateRun(schedule.schedule_id, {
          last_run_at: fireAt,
          next_run_at: nextRun(),
          last_status: 'skipped',
          last_error: null,
          ...terminalPatch,
        });
        return true;
      }
    }
    // Fire-time PACK gate. A recipe whose declared pack is no longer installed
    // cannot lower: `lowerSequentialStep` throws `CanonicalOpResolutionError`
    // for "a two-tier id that resolves to nothing" BEFORE step 1. Dispatching
    // anyway turns an uninstall into a cron that fails every firing, forever —
    // and nobody is watching a schedule at 03:00, so a loud error there is
    // functionally silent.
    //
    // ⚠ SKIPPED, NOT ERROR, AND STILL ARMED. Nothing was attempted, so this is
    // not a failed run; and runnability is recoverable BY DESIGN — "uninstalling
    // a provider NEVER deletes a recipe, it only MOVES the recipe's
    // runnability". Reinstalling the pack must bring the schedule back on its
    // own, which retiring or disabling it here would prevent.
    //
    // ⚠ But NOT silent either. `last_error` names the missing packs, because the
    // dish gate's silent skip is right for a state the user chose and wrong for
    // one they did not: an uninstall elsewhere is exactly the case where the
    // owner does not know this schedule stopped.
    if (config.executeDeps.contractScan !== undefined) {
      const recipe = config.executeDeps.recipeStore.get(schedule.recipe_id);
      if (recipe !== null) {
        // ⚠ Resolved through a per-TICK memo, not per fire. `buildPackOpResolution`
        // scans the whole installed_pack inventory and resolves a manifest per
        // ingredient id; doing that once per firing schedule would repeat the
        // same scan N times in a minute for N due schedules, to reach the same
        // answer. The inventory cannot change mid-tick, so one scan is enough —
        // the runnability read hoists it for the same reason.
        const missing = missingPackDependencies(recipe, packResolutionForTick());
        if (missing.length > 0) {
          config.store.updateRun(schedule.schedule_id, {
            last_run_at: fireAt,
            next_run_at: nextRun(),
            last_status: 'skipped',
            last_error: `pack not installed: ${missing.join(', ')} — reinstall to resume this schedule`,
            ...terminalPatch,
          });
          return true;
        }
      }
    }
    try {
      config.store.noteQualifyingOccurrence?.(schedule.schedule_id, `due:${fireAt}`);
      // D-153 P2.C — pass typed `ExecutionSource` so the execute-handler's
      // policy gate evaluates this run against the
      // `(channel: 'schedule', actor: 'system')` matrix cell. Backfill
      // catch-ups still carry `trigger_source: 'backfill'` for
      // run-mode + audit attribution, but the policy gate uses
      // `'schedule'` channel uniformly (a catch-up is a delayed
      // scheduled fire, not a separate channel).
      const request: ExecuteRequest = {
        recipe_id: schedule.recipe_id,
        trigger_source: backfill ? 'backfill' : 'schedule',
        execution_source: {
          channel: 'schedule',
          actor: 'system',
          schedule_id: schedule.schedule_id,
          cron: schedule.cron_expression,
          source_recipe: schedule.recipe_id,
          // ⛔ D-215 slice 1a — NO `contract_id` here, deliberately.
          //
          // D-209 §1.4 stamped `contract_id: OWNER_CONTRACT_ID` to reach the
          // `read` ceiling ("writes HOLD for review"). That stamp bought
          // nothing on either authority axis and broke dispatch outright:
          //
          //  - CEILING: identical either way. `resolveTrustCeiling` returns
          //    `CONTRACTED_DEFAULT_TRUST_CEILING` for a contracted source AND
          //    for a contract-free non-housekeeping `system` source — the
          //    `read` HOLD posture is reached by CHANNEL, not by contract.
          //  - GRANTS: identical. `gateGrantGoverningContractId` rejects the
          //    owner sentinel outright (`isReservedOwnerContractId` → the
          //    owner is DERIVED from provenance, never BOUND as a door id),
          //    so the stamp resolved to `undefined` — the same contract-free
          //    result as no stamp.
          //  - SNAPSHOT: the only real difference, and it is pure breakage.
          //    `executionSourceHasContract` is true for ANY `contract_id`, so
          //    `gateRecipeAgainstPolicy` THREW "requires a ContractSnapshot"
          //    on every fire; the catch below recorded `last_status: 'error'`
          //    and no scheduled recipe ran.
          //
          // A synthesized owner snapshot is NOT the fix: `allowed_tools` is a
          // closed allowlist (`admitContractToolAccess` denies anything off
          // it) with no wildcard, and there is no `contract_definition` to
          // resolve one from — the owner contract is derived, never minted.
          // `grant-governing-contract.ts` already documents the intended
          // posture: "(`(user, user_self)` HID, the system channels) →
          // `undefined` (contract-free)".
        },
        ...(backfill ? { backfill } : {}),
        // D-179 P2 / D-319 — the schedule fires as its dish, with its
        // settings (resolved inside handleExecute).
        ...(schedule.dish_id !== undefined ? { dish_id: schedule.dish_id } : {}),
      };
      const execute = config.execute ?? handleExecute;
      const result = await withScheduleFailureTest(config.executeDeps.scheduleFailureTests, schedule, observer => observer
        ? execute(config.executeDeps, request, { regression_capture: observer })
        : execute(config.executeDeps, request));
      // D-215 § 5.2 — a ONE-SHOT that SUCCEEDED has fulfilled its intent:
      // retire the row. The run record lives in audit, so the pending-intent
      // row is noise, and nothing else would ever clean it up (there is no
      // reaper). Its dish stays (D-319: a schedule owns no dish). Errors and
      // skips deliberately do NOT retire (below).
      if (oneShot && result.success) {
        retireSchedule({ store: config.store }, schedule.schedule_id);
        emitSchedule(config.executeDeps.eventBus, 'updated');
        return true;
      }
      // ⛔⛔ A DURABLE PAUSE IS NOT AN ERROR, AND CALLING IT ONE DISABLED THE
      // SCHEDULE. The engine reports a preflight hold as `success: false` with
      // an EMPTY `errors` array, so deciding on `!success` alone recorded
      // `last_status: 'error'` with the generic "execution failed" — and for a
      // ONE-SHOT, `terminalPatch` then set `enabled: false`. The owner would
      // answer the ask, the run would resume and complete, and the schedule
      // would sit permanently marked as a failed run that never happened: the
      // resume path does not come back through here to correct it.
      //
      // ⚠ REUSING `'skipped'` RATHER THAN MINTING A STATUS, DELIBERATELY.
      // `last_status` is a WIRE type (`rpc/server-registry.ts`), read by a
      // webclient that is versioned separately from a self-hosted server, so a
      // new member is a compatibility decision and not one to take in passing.
      // `'skipped'` already means "did not conclude, stays armed, no
      // failed-run noise", which preserves the two properties that matter here.
      // The run's id is kept beside it, so the schedules' list says it was held
      // and then what became of it (`held_run_id`, `ServerSchedule.last_held`).
      const heldForAnswer = result.awaiting_approval === true
        || result.awaiting_peer === true;
      // Runtime execution errors are carried in result.success/result.errors;
      // shape failures (bad_request / recipe_not_found) throw RpcError and
      // land in the catch block below.
      const mailSkip = automatedMailSkipReason(result);
      // By the owner, or by a restart, whose drain kills what is still
      // running once its grace is up. Neither is the recipe failing, so it
      // moves no failure counter and sends the owner no failure notice — an
      // update would otherwise page them about every schedule it interrupted.
      const runStopped = runWasStopped(result);
      const lastError = mailSkip ?? (result.success || heldForAnswer
        ? null
        : visibleFailure(firstErrorOf(result)?.message ?? 'execution failed'));
      // D-268 — a run can report `success: true` and still have produced
      // nothing: a `foreach` is continue-on-error by design, so a step whose
      // every item was refused leaves the run green. `runYieldIsTotalRefusal`
      // is D-237's predicate for exactly that, and until now its only consumers
      // were the D-214 case compiler — nothing notified and nothing stopped.
      // ⛔ It must not rewrite the status: the run DID complete, and D-237's own
      // rule is that what is false is the inference that it produced anything.
      const totalRefusal = mailSkip === undefined && result.success
        && runYieldIsTotalRefusal(deriveRunYield(result.steps));
      const failed = !result.success && !heldForAnswer;
      const firstCode = (result.errors[0] as { code?: string } | undefined)?.code;
      const auditRunId = executeResponseAuditRunId(result);
      const failurePart = heldForAnswer || mailSkip !== undefined || runStopped ? {}
        : failed || totalRefusal
        ? failurePatch(
          lastError ?? 'This run attempted items and every one was refused.',
          failed
            ? firstCode
            : undefined,
          totalRefusal && !failed,
          (result as { run_needs?: readonly RunNeed[] }).run_needs,
          auditRunId,
        )
        : stoppedOverFailures(rowNow()) ? {} : { consecutive_failures: 0 };
      config.store.updateRun(schedule.schedule_id, {
        last_run_at: fireAt,
        next_run_at: nextRun(),
        last_status: heldForAnswer || mailSkip !== undefined ? 'skipped' : result.success ? 'success' : 'error',
        ...(result.awaiting_approval === true && auditRunId !== undefined ? { held_run_id: auditRunId } : {}),
        last_error: lastError,
        ...failurePart,
        // A held one-shot must stay ENABLED: it has not run yet, and disabling
        // it here is what made the approval unanswerable in practice.
        ...(heldForAnswer ? {} : terminalPatch),
      });
      // D-348 §8.7 (ruled 2026-12-20) — it completed, but some files it was to save were not: the owner hears of it
      // once for this run, and nothing moves toward stopping the schedule.
      const unsaved = heldForAnswer ? 0 : filesUnsavedOf(result);
      if (unsaved > 0) {
        const unit = unitOfSchedule(schedule);
        try {
          config.onAutomationFailure?.(describeFilesUnsavedNotice({ unit, unsaved, run_id: auditRunId }), unit);
        } catch (err) {
          config.onBackgroundError?.('[scheduler] unsaved files notice', err);
        }
      }
      return true;
    } catch (e) {
      // ⛔ NOT RUN IS NOT FAILED. The server refused to start the run because it
      // is restarting: nothing ran, so nothing is written — no `last_run_at`
      // that would claim a run, no error, no counter. See the doc above.
      // D-188 — and the same when it is paused: the run was not started.
      if (isRunRefusedForNow(e)) return false;
      const reason = visibleFailure(e);
      // A throw here is a shape failure (`bad_request` / `recipe_not_found`) or
      // an RpcError — it carries a `code` when it is one of ours and nothing
      // when it is a raw Error, which classifies as unclassified and stops at
      // the first failure. That is the fail-closed direction on purpose.
      const code = (e as { code?: unknown } | null)?.code;
      config.store.updateRun(schedule.schedule_id, {
        last_run_at: fireAt,
        next_run_at: nextRun(),
        last_status: 'error',
        last_error: reason,
        ...(code === 'run_killed'
          ? {}
          : failurePatch(reason, typeof code === 'string' ? code : undefined, false, undefined,
            typeof (e as { run_id?: unknown } | null)?.run_id === 'string' ? (e as { run_id: string }).run_id : undefined)),
        ...terminalPatch,
      });
      return true;
    }
  };

  const tick = async (): Promise<string[]> => {
    // A stopped scheduler fires nothing, and neither does a draining server:
    // the row stays due and the next boot's tick takes it.
    if (stopped || draining()) return [];
    // Vault-locked gate: skip the whole tick (no fire, no clock advance)
    // while the vault is sealed. The interval keeps ticking and re-checks;
    // the coordinator kicks a catch-up tick on unlock.
    if (config.isVaultUnlocked && !config.isVaultUnlocked()) return [];
    const epoch = stopEpoch;
    /** Asked before each schedule: a stop (or the drain) that landed while an
     *  earlier one ran ends the tick there, so stopping waits for at most the
     *  schedule already firing. What is left stays due for the next boot. */
    const closed = (): boolean => stopEpoch !== epoch || draining() || (config.isVaultUnlocked?.() === false);
    // Private checks use this scheduler's pause, vault and maintenance lifecycle.
    // A failed local transaction stays due without preventing unrelated schedules.
    try { config.executeDeps.automationRequests?.tick(closed); }
    catch (error) { reportBackgroundError('private task check failed', error); }
    if (config.promptScheduleTick) await config.promptScheduleTick(closed);
    if (closed()) return [];

    // Drop the previous tick's inventory memo — an install or uninstall since
    // then must be visible to this tick's pack gate.
    packResolutionMemo = null;

    const tickMinute = startOfMinute(now());
    const nowMs = now();
    const fired: string[] = [];
    if (config.executeDeps.preapprovalDriver) {
      fired.push(...await config.executeDeps.preapprovalDriver.tickSchedules(nowMs, (id, at) => {
        const schedule = config.store.get(id);
        return schedule !== null && skipForMailboxSync(schedule, at);
      }));
    }

    const schedules = config.store.list();
    for (const listed of schedules) {
      if (closed()) break;
      // An overlapping tick may have completed this schedule since `list()`
      // produced its snapshot. Re-read immediately before the no-await
      // admission section so a stale snapshot cannot fire the same cron minute
      // after the newer tick releases `firingNow`.
      const schedule = config.store.get(listed.schedule_id);
      if (schedule === null) continue;
      if (!schedule.enabled) continue;

      if (isOneShot(schedule)) {
        if (schedule.last_run_at !== null) {
          config.store.updateRun(schedule.schedule_id, {
            enabled: false,
            next_run_at: null,
          });
          continue;
        }
        const runAt = oneShotRunAt(schedule);
        if (runAt === null) {
          config.store.updateRun(schedule.schedule_id, {
            enabled: false,
            next_run_at: null,
            last_status: 'error',
            last_error: 'one_shot schedule missing run_at',
          });
          continue;
        }
        if (runAt > nowMs) continue;
        if (config.store.wasPreapprovalOccurrenceConsumed?.(schedule.schedule_id, `due:${runAt}`)) continue;
        if (firingNow.has(schedule.schedule_id)) continue;
        firingNow.add(schedule.schedule_id);
        try {
          if (await fireSchedule(schedule, runAt)) fired.push(schedule.schedule_id);
        } finally {
          firingNow.delete(schedule.schedule_id);
        }
        continue;
      }

      const parts = schedule.cron_expression.trim().split(/\s+/);
      if (parts.length !== 5) continue; // malformed — skip silently

      // Overlap guard: skip any schedule whose previous execution
      // hasn't finished yet. Applies to both regular + catch-up
      // fires.
      if (firingNow.has(schedule.schedule_id)) continue;

      const selection = selectRecurringScheduleTick(schedule, nowMs, config.serverTimeZone?.());
      const matchesNow = selection === 'regular';

      if (matchesNow) {
        if (config.store.wasPreapprovalOccurrenceConsumed?.(schedule.schedule_id, `due:${tickMinute}`)) continue;
        // Regular cycle path. Dedupe: if we already fired this minute,
        // skip — handles tick() called more than once per minute
        // (manual trigger, overlapping timers on clock drift). When
        // the cron matches, no Smart Backfill is ever needed: the
        // current minute is the catch-up.
        //
        // ⛔ OR A LATER MINUTE, OR THIS SAME LOCAL TIME. `===` let three re-runs
        // through. A clock set back repeats minutes that already ran. An
        // overlapping tick (a slow fire holds one tick while the next catches the
        // schedule up and stamps a later minute) came back and fired this minute
        // again. And a DST fall-back plays a local hour twice, so `30 1 * * *`
        // matched both 01:30s. For a fixed-time cron, a tick whose local time is
        // not after the last run's is that repeat (see `nextCronMatch`).
        const handledThrough = scheduleHandledThrough(schedule);
        if (handledThrough !== null && (
          startOfMinute(handledThrough) >= tickMinute
          || (isFixedTimeCron(parts)
            && localMinuteAt(tickMinute, scheduleCronZone(schedule, config.serverTimeZone?.()))
              <= localMinuteAt(handledThrough, scheduleCronZone(schedule, config.serverTimeZone?.())))
        )) continue;
        firingNow.add(schedule.schedule_id);
        try {
          if (await fireSchedule(schedule, tickMinute)) fired.push(schedule.schedule_id);
        } finally {
          firingNow.delete(schedule.schedule_id);
        }
        continue;
      }

      // Smart Backfill (Phase 5) + D-266: cron does NOT match this
      // minute, but the schedule may have missed cycles while the
      // server was off. `resolveMissedAction` is the ONE place the
      // owner's `missed_policy` meets the two measures that already
      // ship — next-occurrence proximity (`shouldCatchUp`) and
      // staleness (`countMissedCycles`). No recipe lookup: the policy
      // rides the SCHEDULE, because the owner who wrote it is the one
      // who knows whether a late run is worth having.
      const missedAction = selection;
      if (missedAction === 'none') continue;

      // D-266 `Ask me` — decide NOTHING. The row is left exactly as it
      // is so the miss stays outstanding and keeps appearing in
      // `buildMissedRunReport` until the owner answers; that report is
      // recomputed from these rows, never stored, so there is no ask
      // to expire and nothing here to keep in step with it.
      if (missedAction === 'ask') continue;

      // D-266 `Skip it`, and the stale half of `Decide for me`.
      //
      // ⛔ DO NOT WRITE `last_run_at` HERE — IT WOULD CLAIM A RUN THAT
      // NEVER HAPPENED. Every missed-cycle count is measured forward
      // from `last_run_at`, so stamping a skip erases the evidence of
      // the outage in one write: the card shows nothing, the audit row
      // shows a run, and the schedule reads as current. Leaving the
      // timestamps alone costs nothing — the next regular cron match
      // fires normally and advances them honestly.
      //
      // ⚠ The ORIGINAL reason recorded here was narrower and is now
      // obsolete: that the roll into `prev_run_at` would poison an
      // observed-cadence sample. Counting cron occurrences does not
      // sample anything, but the rule survives its own rationale.
      if (missedAction === 'skip') {
        if (schedule.last_status !== 'skipped') {
          const missed = countMissedCycles(schedule, nowMs, config.serverTimeZone?.());
          config.store.updateRun(schedule.schedule_id, {
            last_status: 'skipped',
            last_error: missed === 'unknown'
              ? 'Missed run skipped — waiting for the next regular cycle.'
              : `Missed ${missed + 1} run${missed === 0 ? '' : 's'} — skipped, `
                + 'waiting for the next regular cycle.',
          });
        }
        continue;
      }

      firingNow.add(schedule.schedule_id);
      try {
        const backfill = buildBackfillMetadata(schedule, nowMs, config.serverTimeZone?.());
        if (await fireSchedule(schedule, tickMinute, backfill)) fired.push(schedule.schedule_id);
      } finally {
        firingNow.delete(schedule.schedule_id);
      }
    }

    // A tick cut short by a stop hands over no report: the report is
    // re-derived from the rows on every tick, so the next boot's first tick
    // raises or cancels whatever this one would have — and an ask raised now
    // would go out on a channel that is shutting down.
    if (closed()) return fired;

    // D-266 — hand over what is still waiting on the owner, re-derived
    // from the store AFTER the loop so the report reflects everything
    // this tick just wrote (a catch-up that fired, a stale miss recorded
    // skipped). Best-effort: a notification failure must never fail the
    // tick that fires schedules.
    if (config.onMissedRuns) {
      try {
        await config.onMissedRuns(buildMissedRunReport(config.store.list(), nowMs, config.serverTimeZone?.()));
      } catch (error) {
        reportBackgroundError('missed-run projection failed', error);
      }
    }

    try { await config.executeDeps.automationRequests?.growth?.tick(closed); }
    catch (error) { reportBackgroundError('audience check stopped', error); }
    return fired;
  };

  /** Run a tick and retain its promise so stop() can await all generations. */
  const trackedTick = async (): Promise<void> => {
    const p = (async () => { await tick(); })();
    inFlightTicks.add(p);
    try { await p; } finally {
      inFlightTicks.delete(p);
    }
  };

  /** Launch a scheduler-owned tick with a rejection handler attached in the
   *  same turn. `trackedTick` keeps shutdown ownership; this wrapper keeps a
   *  transient store/runtime failure out of the process-fatal rejection
   *  handler while preserving direct `tick()` rejection semantics. */
  const refreshReviewedWake = (): void => {
    clearTimeout(reviewedWake);
    reviewedWake = undefined;
    if (handle === null || stopped || draining() || config.isVaultUnlocked?.() === false) return;
    const current = now();
    const dueAt = config.executeDeps.preapprovalDriver?.nextOneShotDueAt?.(current);
    if (dueAt != null && dueAt - current < intervalMs) {
      reviewedWake = setTimeout(launchTrackedTick, dueAt - current);
    }
  };
  const launchTrackedTick = (): void => {
    try { refreshReviewedWake(); } catch (error) { reportBackgroundError('reviewed send wake failed', error); }
    void trackedTick().catch((error) => {
      reportBackgroundError('background tick failed', error);
    });
  };

  /** Disarm the interval and close admission. Shared by `stop()` and
   *  `pause()`, which differ only in whether they wait. */
  const closeAdmission = (): void => {
    stopped = true;
    stopEpoch += 1;
    clearTimeout(reviewedWake);
    reviewedWake = undefined;
    if (handle !== null) {
      clearInterval(handle);
      handle = null;
    }
  };

  return {
    refreshReviewedWake,
    waitedRunEnded,
    start() {
      if (handle !== null) return;
      stopped = false;
      // Fire an immediate tick on start so any schedules due at boot
      // time don't wait a full minute.
      handle = setInterval(launchTrackedTick, intervalMs);
      launchTrackedTick();
    },
    async stop() {
      closeAdmission();
      // Snapshot after closing admission: no new scheduler-owned tick can start
      // and an older one fires nothing past its current schedule. Its local
      // writes land within the grace; a recipe run that is slower than that is
      // the drain's to kill, and `inFlight()` keeps reporting it meanwhile.
      await settleWithin(Promise.allSettled([...inFlightTicks]), STOP_GRACE_MS);
    },
    pause() {
      // Intentionally do NOT await in-flight ticks — the caller polls
      // `inFlight()` under its own timeout.
      closeAdmission();
    },
    async settled() {
      await Promise.allSettled([...inFlightTicks]);
    },
    inFlight() {
      return inFlightTicks.size > 0;
    },
    tick,
  };
};
