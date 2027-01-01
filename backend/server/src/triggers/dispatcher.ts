/** Phase G (D-109) — warehouse-event → recipe dispatcher.
 *
 *  Subscribes to the warehouse bus on boot, then dispatches each
 *  matching event to `executeRecipe` with the event payload on
 *  `context.event`. Two-way lifecycle:
 *    1. `rebuild()` — called on boot + after every `triggers.*`
 *       mutation. Tears down existing subscriptions, reads the
 *       current enabled trigger set, subscribes each pattern.
 *    2. `dispose()` — called on drain (and by a pause or a maintenance
 *       window). Unsubscribes all and starts no queued event: what never
 *       started is handed back by the queue, and an event told once
 *       (`isToldOnce`) is parked in the store so `replayParked()`
 *       delivers it on the next start (or on the `rebuild()` that ends a
 *       pause). `drained()` then waits for running dispatches at most
 *       `STOP_GRACE_MS`; a run slower than that is the drain's to kill.
 *
 *  Failure semantics:
 *    - Missing recipe → auto-disable via the error-cap (the
 *      trigger's `last_error` captures why; the Recipes UI shows
 *      "Auto-disabled — click to resume").
 *    - Recipe execution error → log `last_error` + increment the
 *      per-trigger 24h error counter. Counter cap is config-
 *      driven (`triggers.auto_disable_after_errors_24h`, default 10).
 *
 *  Callers invoke `dispose()` from the drain pipeline (the `pause_scheduler`
 *  step, through the background-services registry). Before that, from the
 *  moment the drain begins, `isDraining` stops queued events from starting
 *  runs, and a run the server refuses (`draining`) is booked as not run —
 *  never as the trigger failing. */

import type {
  WarehouseEvent,
  WarehouseEventBus,
} from '@recued/warehouse-events';
import { createWarehouseEventBus, matchesPattern, eventPath } from '@recued/warehouse-events';
import type { AuditLogStore } from '@recued/storage';
import type { EventTrigger, RunNeed } from '@recued/contracts';
import { MAIL_FACT_EVENT_PLATFORM, matchesTriggerDispatchFilter, PAID_ORDER_EVENT_PLATFORM } from '@recued/contracts';
import type { EventBus } from '../events/bus.js';
import { emitAutomationRule } from '../events/emit-sites.js';
import { settleWithin, STOP_GRACE_MS } from '../lifecycle/settle-within.js';
import type { EventTriggersStore, ParkTriggerEventInput } from './store.js';
import { triggerSourceReady, type BackfillStateLookup } from './backfill-state.js';
import {
  createTriggerDispatchQueue,
  isToldOnce,
  TRIGGER_QUEUE_PRODUCER_DEPTH,
  TRIGGER_QUEUE_PRODUCER_KEYS,
  type TriggerQueueEntry,
} from './queue.js';
import type { NotificationMessage } from '@recued/notification';
import { presentAutomationFailure } from '../automation-failure.js';
import {
  decideAutomationFailure,
  describeFilesNotTakenNotice,
  describeFilesUnsavedNotice,
  doubtOf,
  failedOverItsFile,
  failureOfRun,
  filesUnsavedOf,
  runWasStopped,
  type AlreadyOff,
  type AutomationUnitRef,
  type FileNotTaken,
  type TellOwnerOfAutomation,
} from '../automation-failure-reporter.js';
import { executeResponseAuditRunId, type ExecuteRequest, type ExecuteResponse } from '../types.js';
import { selectTriggerEvent, triggerEventRejection, isTriggerRunOutcomeLoop } from '../automation-start-decisions.js';
import { reportTrace, traceSkip, type AutomationTrace, type TraceProgress } from './trace.js';
import { triggerEventContext } from './event-context.js';
import type { PreapprovalDriver } from '../preapproval-driver.js';
import type { ReadGrantChecker } from '../read-grant-checker.js';
import { projectProactiveEvent } from '../situations/event-visibility.js';
import type { SituationReadContext } from '../situations/query.js';
import { situationRevisionEvent, type SituationStore } from '../storage/situation-store.js';
import { isRunRefusedForNow } from '../pause-approval.js';

/** Callback the dispatcher invokes when a trigger matches. Wired to
 *  `serverExecutor.executeRecipe` by the composition root; tests
 *  pass a spy. Returning (success or error) is captured into the
 *  trigger's `last_fired_at` + `last_error`; synchronous throws are
 *  treated identically to rejected promises. */
export interface TriggerDispatchRuntime {
  runRecipe: (input: {
    recipe_id: string;
    publisher_id: string;
    context: Record<string, unknown>;
    /** D-179 P2 — standing dish the trigger dispatches as (the dish
     *  overlay resolves inside handleExecute; fire-time enabled gate
     *  lives in the runtime's runRecipe). Null = dishless. */
    dish_id: string | null;
    trigger_id: string;
    /** Private queue metadata, never part of recipe context or public RPC. */
    candidate?: object;
    /** Host receipt at the execution boundary, never recipe context. */
    beforeRunStart?: (run_id: string) => void;
    subscriber_contract_id?: string | null;
    /** D-315 §6.3 — the event came from a backfill of past mail: the run is
     *  started with `trigger_source: 'backfill'`. */
    origin?: 'backfill';
    /** The dispatcher has stopped since: a run that waits for something is to
     *  be refused, as a draining server refuses one, and its event is kept. */
    stopping?: () => boolean;
  }) => Promise<void | TriggerRunOutcome>;
}

/** What became of one fire. `skipped` started no run. Every other outcome may
 *  name its run (`run_id`), and a thrown failure carries it the same way, so
 *  `trigger_fired` can link a fire to its run for every outcome (D-315 §6.4). */
export type TriggerRunOutcome =
  | { skipped: true; skip_reason?: 'dish_off' | 'rule_off' | 'not_admitted' }
  | { total_refusal: true; run_id?: string; filename?: unknown }
  | { mail_paused: true; run_id?: string }
  | {
      run_id?: string;
      /** Paused for the owner's approval or a peer's answer. */
      held?: true;
      /** The recipe's own trigger gate declined to act. */
      declined?: true;
      /** D-348 §8.7 — completed, with this many files it was to save left unsaved (`filesUnsavedOf`). */
      files_unsaved?: number;
    };

/** How a started fire ended here — the `trigger_fired` entry's `detail`. */
export type TriggerFiredOutcome = 'completed' | 'held' | 'declined' | 'total_refusal' | 'failed';

/** One fire that started a run (or failed trying), as `onFired` sees it. */
export interface TriggerFire {
  readonly trigger: EventTrigger;
  readonly event: WarehouseEvent;
  readonly run_id?: string;
  readonly outcome: TriggerFiredOutcome;
  readonly at: number;
}

/** How often a wait for a sealed vault looks again. */
export const DISPATCHER_VAULT_POLL_MS = 1_000;
/** D-427 §3.5 — how long the files not taken in after one the owner was told of wait for one notice. */
export const FILES_TOLD_TOGETHER_MS = 600_000;

/** Every mail fact's event: what a stopped dispatcher keeps rather than drops. */
const MAIL_FACT_EVENTS = `data.${MAIL_FACT_EVENT_PLATFORM}.**`;
/** And every paid order's (D-196 §4.7). */
const PAID_ORDERS = `data.${PAID_ORDER_EVENT_PLATFORM}.**`;
/** And every arrival of a file, for the starts that fill it in (D-427 §3.5). */
const FILE_ARRIVALS = 'data.file.*.file.created';

/** A fire the server refused to start because it is restarting. */
const NOT_RUN: unique symbol = Symbol('not_run');

/** How many parked events a replay reads from the store at a time. */
const REPLAY_BATCH = 50;

export interface EventTriggerDispatcher {
  /** Idempotent — safe to call repeatedly. Subscribes every enabled
   *  trigger from the store. Unsubscribes prior subs first. After a
   *  `dispose()`, it also replays what that stop parked. */
  rebuild(): void;
  /** Tear down every subscription and start no queued event. Called on
   *  drain, pause and maintenance. What never started is let go, except an
   *  event told once (`isToldOnce`), which is parked for `replayParked()` —
   *  as is every such event that arrives while disposed. */
  dispose(): void;
  /** Current subscription count (tests + observability). */
  activeSubscriptions(): number;
  /** D-124 Phase 2.3 — number of currently active queue keys
   *  (in-flight + queued events grouped by `(trigger_id, record_id)`).
   *  Tests + observability surface. */
  activeQueueKeys(): number;
  /** D-124 Phase 2.3 — resolve once every in-flight dispatch settles.
   *  After `dispose()` it waits at most `STOP_GRACE_MS` — the stop closure a
   *  restart drain awaits — and resolves once what the stop set aside is
   *  parked. */
  drained(): Promise<void>;
  /** Resolves once every dispatch running at `dispose()` has finished,
   *  however long its run takes, and what the stop set aside is parked: what
   *  a pause or a maintenance window waits for after the stop, which kills
   *  nothing (`StoppableService.settled`). */
  settled?(): Promise<void>;
  /** D-315 — hand every parked event back to its trigger, oldest first, each
   *  as the queue has room and the vault is open; a trigger that is gone takes
   *  nothing. Called once the dispatcher is subscribed and the pre-approval
   *  driver it captures through exists — at boot, before the mail facts held
   *  since the mailboxes started go out, so the older events go first. Stops
   *  when the dispatcher is disposed; what it had not reached stays parked. */
  replayParked(): Promise<void>;
  /** D-315 §6.3 — resolves once the queue has room for a producer that can
   *  wait: fewer than half the keys it can hold, no key as deep as
   *  `TRIGGER_QUEUE_PRODUCER_DEPTH`, and the vault open. A backfill that runs
   *  recipes waits here rather than build a backlog behind a slow recipe. */
  room(): Promise<void>;
  /** D-124 — an event that reached the bus before this dispatcher subscribed
   *  (a boot scan's), handed to its triggers exactly as the bus would have. */
  deliver(event: WarehouseEvent): void;
  /** Durable situation feed: false leaves this subscriber's checkpoint. */
  deliverSituation?(trigger_id: string, event: WarehouseEvent): Promise<boolean>;
  catchUpSituations?(): Promise<void>;
  /** D-315 §6.4 — a fire started outside the queue: the pre-approval
   *  recovery clock runs a reviewed trigger's sealed event itself. It is run
   *  here and kept on the same books as a queued fire — `last_fired_at`, the
   *  error count, the `trigger_fired` entry and `onFired` — so its run is
   *  linked like any other. A row that is gone keeps no books. */
  settleFire(
    trigger_id: string,
    event: WarehouseEvent,
    run: (trigger: EventTrigger | null) => Promise<void | TriggerRunOutcome>,
  ): Promise<void>;
  /** D-427 §3.5 — a notice about a trigger's automation that no failure sends. */
  tellOwner(trigger_id: string, notice: (unit: AutomationUnitRef) => NotificationMessage): void;
  /** D-268 amendment 4 — how a run it started ended that had waited for the owner's yes or for a peer: the error count and
   *  the row's `last_error`, as a fire's own end keeps them. The fire itself is on the books since it began to wait.
   *  `request`: the run's, with what it was given to run and its event. */
  waitedRunEnded(trigger_id: string, result: ExecuteResponse, request: ExecuteRequest): Promise<void>;
}

export interface EventTriggerDispatcherDeps {
  bus: WarehouseEventBus;
  store: EventTriggersStore;
  runtime: TriggerDispatchRuntime;
  trace?: Pick<AutomationTrace, 'observe'>;
  isDealPaused?: (triggerId: string, event: WarehouseEvent) => boolean;
  readGrantsForSubscriber?: (trigger: EventTrigger) => ReadGrantChecker | undefined;
  readContextForSubscriber?: (trigger: EventTrigger) => SituationReadContext | undefined;
  /** The bus only wakes this feed consumer; it never dispatches a revision twice. */
  onSituationDoorbell?: (trigger_id: string) => void;
  situations?: SituationStore;
  auditLog?: AuditLogStore;
  /** D-268 — deliver one owner notice about a failed fire: the first failure of
   *  an episode, and the disarm. Absent ⇒ failures are recorded on the trigger
   *  row and reach nobody, which is the pre-D-268 behaviour. */
  onAutomationFailure?: TellOwnerOfAutomation;
  /** D-268 — the trigger's automation as the app names it (`automationNameOf`), for its notices. Absent, or
   *  undefined, ⇒ they name the recipe id. */
  automationName?: (trigger: EventTrigger) => string | undefined;
  /** D-315 §6.4 — told of every fire its `trigger_fired` entry records. The
   *  mail facts list links a run to the EMAIL that caused it through this: the
   *  entry names only the record, which for a fact is the thing, shared by
   *  every email about it. A throw is swallowed; it never touches the fire. */
  onFired?: (fire: TriggerFire) => void;
  /** D-121 broadcast bus — the error-cap auto-disable fans
   *  `automation_rule_changed` so the Automation governance surface
   *  sees the server-side disarm (the one rule mutation with no rpc
   *  in front of it). Optional; emits are best-effort. */
  eventBus?: EventBus;
  /** Error cap — consecutive failures within a 24h window before the
   *  trigger auto-disables. Defaults to 10. */
  autoDisableAfterErrors24h?: number;
  now?: () => number;
  /** How often a wait for a sealed vault looks again. Tests shorten it. */
  vaultPollMs?: number;
  /** D-188 — the master pause. While it holds, `rebuild()` leaves the dispatcher stopped and
   *  keeping what arrives, as the pause's own stop left it, so a trigger or recipe change, a
   *  vault unlock or a boot during a pause does not start triggers again (the emergency stop,
   *  the owner's ruling of 2026-11-08). Resume's rebuild subscribes and hands back what was
   *  kept. Absent → never paused. */
  isPaused?: () => boolean;
  /** D-124 Phase 2.2 — backfill-state lookup. The dispatcher gates
   *  every fan-out on `isComplete(event.platform, event.slug)`. Events
   *  emitted while the source adapter is still draining its initial
   *  backfill window are silently dropped at this seam — `bus.emit`
   *  itself is unchanged, so other warehouse subscribers (FTS index,
   *  heartbeat counts, the realtime broadcast bridge) keep seeing
   *  every event. Optional so legacy tests that don't care about
   *  suppression keep working — when omitted, the gate behaves as if
   *  every adapter is fully drained. */
  backfillState?: BackfillStateLookup;
  /** Vault-unlocked gate. When provided and `false`, an incoming event
   *  is dropped before `runtime.runRecipe` — reactive execution must not
   *  run while the vault is sealed (its recipe can't reach credentials,
   *  and the run would write cache rows the locked store can't encrypt).
   *  The drop is silent (no error bookkeeping, no auto-disable): the
   *  vault state is transient, not a trigger fault. Watch-driven
   *  triggers re-detect on the next poll once unlocked; this is a
   *  best-effort at-most-once surface, so a dropped external event is
   *  not re-delivered. D-315: an event told once (`isToldOnce`) queued before
   *  the vault sealed waits for it to open instead, as nothing else delivers
   *  it — and one that comes while it is sealed, with
   *  the preapproval driver (whose capture needs it open), is held until it
   *  opens, in order. Absent → un-gated (legacy / tests). */
  isVaultUnlocked?: () => boolean;
  /** Late-bound because the realm review service composes after this bus. */
  getPreapprovalDriver?: () => PreapprovalDriver | undefined;
  /** The server has begun its restart drain. A queued event then starts no
   *  run — it would only be refused, and with the pre-approval driver its
   *  claim would be spent on nothing — and is handed back for parking
   *  instead. Wire it to `executeDeps.isDraining`. Absent ⇒ never draining
   *  (the run's own `draining` refusal is still caught). */
  isDraining?: () => boolean;
  /** D-318 step 1 — is this mailbox the email chat door's chat mailbox, used
   *  for chat alone? Its mail is the conversation with Recued, not the owner's
   *  mail, so a mail event from it starts no recipe. One that is the owner's
   *  own too (one mailbox, §8.18) is not: its conversation's emails are known
   *  one by one (`isChatConversationRecord`). Read per event. Absent ⇒ none is. */
  isChatOnlyMailbox?: (slug: string) => boolean;
  /** D-318 step 5 — is this stored message, in one of the owner's other
   *  mailboxes, the conversation with the chat mailbox (an answer, or the Sent
   *  copy of a request)? It starts no recipe either. Absent ⇒ none is. */
  isChatConversationRecord?: (slug: string, record_id: string) => boolean;
  /** D-410 slice 3 — one worker per thread (§7, §15.4): does this rule work this mail event? A thread an AI automation
   *  holds starts only that automation's rules, and one no automation holds yet is claimed before any rule runs on it.
   *  `false`: the rule stands down, and the automation logs it. Read per event, after the rule's own filter. Absent ⇒
   *  every rule. */
  threadWorker?: (trigger_id: string, event: WarehouseEvent) => boolean;
}

interface Subscription {
  trigger_id: string;
  unsubscribe: () => void;
}

/** A trigger's name on the durable situation feed, where its checkpoint is kept. */
export const situationSubscriberId = (trigger_id: string): string => `trigger:${trigger_id}`;

interface ErrorWindowEntry {
  ts: number;
}

export const createEventTriggerDispatcher = (
  deps: EventTriggerDispatcherDeps,
): EventTriggerDispatcher => {
  const now = deps.now ?? (() => Date.now());
  const errorCap = deps.autoDisableAfterErrors24h ?? 10;
  const errorWindowMs = 24 * 60 * 60 * 1000;

  const subscriptions: Subscription[] = [];
  // What `deliver` hands over reaches the triggers through the same callbacks
  // as the bus's own events — never through the bus, whose other subscribers
  // heard it when it came.
  const late = createWarehouseEventBus();
  const errorsByTrigger = new Map<string, ErrorWindowEntry[]>();
  /** Those Recued turned off over failures, which the owner was told, until they are on again. */
  const turnedOff = new Set<string>();
  /** So while this run was under way, over one that had waited: the owner knows, and its page keeps saying why. One that began
   *  while it was off was approved in advance, and speaks for itself. */
  const stoppedMeanwhile = ({ enabled, trigger_id }: EventTrigger): boolean => enabled && turnedOff.has(trigger_id);
  /** Telling the owner is best-effort; a broken consumer must not turn a recorded failure into a failed dispatch. */
  const tellOwner = (notice: (unit: AutomationUnitRef) => NotificationMessage, unit: AutomationUnitRef, run_id?: string): void => {
    try {
      deps.onAutomationFailure?.(notice(unit), unit, run_id);
    } catch { /* the run's own record stands */ }
  };
  /** D-427 §3.5 — by trigger, the files not taken in since the owner last heard of one: told together ten minutes after it,
   *  or as the server stops, so that a folder full of them is two notices and not one each. */
  const untold = new Map<string, { readonly files: FileNotTaken[]; readonly tell: () => void; readonly timer: NodeJS.Timeout }>();
  const fileNotTaken = (trigger: EventTrigger, file: FileNotTaken): void => {
    const waiting = untold.get(trigger.trigger_id);
    if (waiting !== undefined) { waiting.files.push(file); return; }
    const say = (files: readonly FileNotTaken[]): void => tellOwner(
      (unit) => describeFilesNotTakenNotice(unit, files, deps.store.get(trigger.trigger_id)?.enabled === true), unitOf(trigger), files[0]?.run_id);
    say([file]);
    if (disposed) return;
    const files: FileNotTaken[] = [];
    const tell = (): void => { untold.delete(trigger.trigger_id); if (files.length > 0) say(files); };
    untold.set(trigger.trigger_id, { files, tell, timer: setTimeout(tell, FILES_TOLD_TOGETHER_MS).unref() });
  };
  const feedPumps = new Map<string, Promise<void>>();
  let disposed = false;
  const draining = (): boolean => deps.isDraining?.() === true;
  /** Each subscription's receiver, by trigger: a replay hands a parked event
   *  to the trigger it was owed to, through the checks a live one passes. */
  const receivers = new Map<string, (event: WarehouseEvent, parked_seq?: number) => void>();
  /** Wakes every wait for a sealed vault: a dispose must not sit out a poll. */
  const vaultWaiters = new Set<() => void>();
  /** The stop a `dispose()` began; `drained()` and the next `rebuild()` wait
   *  on it. Null while subscribed. */
  let stopping: Promise<void> | null = null;
  /** While disposed: the bus subscriptions that keep the events told once
   *  that no trigger hears now. */
  let keepingArrivals: (() => void) | null = null;
  /** Those arrivals, held until the stop has parked everything older; after
   *  that (`parkArrivalsDirectly`) they are parked as they come. */
  const arrivals: ParkTriggerEventInput[] = [];
  let parkArrivalsDirectly = false;
  const pumpSituation = (trigger_id: string): Promise<void> => {
    const pending = feedPumps.get(trigger_id); if (pending) return pending;
    const trigger = deps.store.get(trigger_id);
    if (!deps.situations || !trigger || disposed) return Promise.resolve();
    const promise = deps.situations.catchUp(situationSubscriberId(trigger_id), revision => dispatcher.deliverSituation!(trigger_id, situationRevisionEvent(revision)), {
      isOpen: () => !disposed && !draining() && deps.isVaultUnlocked?.() !== false,
      cause_source: `recipe:${trigger.recipe_id}`,
    }).then(() => {});
    feedPumps.set(trigger_id, promise);
    void promise.finally(() => { if (feedPumps.get(trigger_id) === promise) feedPumps.delete(trigger_id); }).catch(() => {});
    return promise;
  };

  const recordError = (trigger_id: string): number => {
    const nowMs = now();
    const entries = errorsByTrigger.get(trigger_id) ?? [];
    const filtered = entries.filter((e) => nowMs - e.ts < errorWindowMs);
    filtered.push({ ts: nowMs });
    errorsByTrigger.set(trigger_id, filtered);
    return filtered.length;
  };

  const clearErrors = (trigger_id: string): void => {
    errorsByTrigger.delete(trigger_id);
  };

  const unitOf = (trigger: EventTrigger): AutomationUnitRef => {
    let name: string | undefined;
    try {
      name = deps.automationName?.(trigger);
    } catch {
      // A name that could not be read leaves the recipe id, as before; the notice still goes.
      name = undefined;
    }
    return {
      kind: 'trigger',
      id: trigger.trigger_id,
      recipe_id: trigger.recipe_id,
      ...(name !== undefined && name !== '' ? { name } : {}),
    };
  };

  /** D-268 — classify one failed fire, move the 24h counter, and hand the owner
   *  the one notice this episode owes.
   *
   *  ⛔ THE COUNTER IS STILL `recordError`, DELIBERATELY. The trigger path's
   *  24h window already behaves as "failures since the last success" —
   *  `clearErrors` runs on every clean fire — so introducing a second counter
   *  would be a second place the same fact lives, and they would disagree the
   *  first time one of them was reset and the other was not. */
  const handleFailure = (
    trigger: EventTrigger,
    code: string | undefined,
    total_refusal: boolean,
    reason: string,
    // D-346 follow-up — what the run needed, so the notice says how to fix it.
    needs?: readonly RunNeed[],
    // D-402 slice E4b — the failing run, so a hand-off's notice can carry it on in Chat.
    run_id?: string,
    filename?: unknown,
    already_off: AlreadyOff | undefined = stoppedMeanwhile(trigger) ? 'over_failures' : undefined,
  ): 'not_a_failure' | 'continue' | 'stop' => {
    // D-427 §3.5 — before a run began, a file that cannot be used; any other failure there is the start's own.
    const over_file = trigger.fills === undefined || (run_id === undefined && code !== 'FILE_UNAVAILABLE')
      ? undefined : failedOverItsFile(code, total_refusal);
    if (over_file !== undefined) {
      fileNotTaken(trigger, { filename, reason, run_id });
      return over_file;
    }
    const unit = unitOf(trigger);
    // `recordError` both appends and returns the new length, so the count
    // BEFORE this failure is one less — which is the episode boundary the
    // reporter needs (`0 → 1` opens an episode and sends its one notice).
    const count = already_off === undefined ? recordError(trigger.trigger_id) : 1;
    const report = decideAutomationFailure({
      unit,
      code,
      total_refusal,
      reason,
      prior_consecutive_failures: count - 1,
      threshold: errorCap,
      needs,
      run_id,
      already_off,
    });
    if (report.not_a_failure) {
      // Undo the append: a tripped guard is not evidence the trigger is broken,
      // and leaving it counted would disarm a working trigger after `errorCap`
      // successful guard evaluations.
      if (already_off === undefined) errorsByTrigger.get(trigger.trigger_id)?.pop();
      return 'not_a_failure';
    }
    const { notice } = report;
    if (notice) tellOwner(() => notice, unit, run_id);
    return report.disarm ? 'stop' : 'continue';
  };

  const disableTrigger = async (trigger: EventTrigger, why: string): Promise<void> => {
    deps.store.update(trigger.trigger_id, { enabled: false });
    turnedOff.add(trigger.trigger_id);
    clearErrors(trigger.trigger_id);
    await deps.auditLog?.logActivity({
      activity_id: '',
      timestamp: now(),
      action: 'trigger_auto_disabled',
      target: trigger.trigger_id,
      detail: why,
    }).catch(() => { /* best-effort */ });
    // Disposed, there are no subscriptions to refresh, and rebuilding would
    // bring a stopped dispatcher back mid-drain. The next rebuild reads the
    // disabled row.
    if (!disposed) rebuild();
    emitAutomationRule(deps.eventBus, 'event_trigger');
  };

  /** D-315 §6.4 — one entry per run a fire started, whatever became of it,
   *  naming the run: what an event started (the mail-facts list's "triggered
   *  recipes") must show a failed or held run too, not only a clean one. It was
   *  written on a clean success only, and without the run. */
  const logFired = async (
    trigger: EventTrigger,
    event: WarehouseEvent,
    run_id: string | undefined,
    outcome: TriggerFiredOutcome,
  ): Promise<void> => {
    const at = now();
    await deps.auditLog?.logActivity({
      activity_id: '',
      timestamp: at,
      action: 'trigger_fired',
      target: `${trigger.trigger_id}|${event.record_id}`,
      detail: outcome,
      recipe_id: trigger.recipe_id,
      ...(run_id !== undefined ? { run_id } : {}),
    }).catch(() => { /* best-effort */ });
    try {
      deps.onFired?.({ trigger, event, ...(run_id !== undefined ? { run_id } : {}), outcome, at });
    } catch {
      /* an observer never touches the fire */
    }
  };

  /** Resolves once the vault is open — at once when it is, or when nothing
   *  seals it — or once the dispatcher is disposed: a stop never waits for an
   *  unlock (a sealed vault at shutdown would otherwise hold the drain). */
  const vaultOpen = async (): Promise<void> => {
    while (!disposed && deps.isVaultUnlocked !== undefined && !deps.isVaultUnlocked()) {
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          clearTimeout(timer);
          vaultWaiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, deps.vaultPollMs ?? DISPATCHER_VAULT_POLL_MS);
        timer.unref?.();
        vaultWaiters.add(wake);
      });
    }
  };

  /** Keep what cannot be told again (`isToldOnce`) and never started, for the
   *  next start; anything else is let go, as an event a stopped dispatcher
   *  never heard always was (trigger delivery is at-most-once). A store that
   *  cannot park drops them with a warning. */
  const park = (kept: readonly ParkTriggerEventInput[]): void => {
    if (kept.length === 0) return;
    try {
      if (!deps.store.parkTriggerEvents) throw new Error('this trigger store cannot park events');
      deps.store.parkTriggerEvents(kept, now());
    } catch (error) {
      console.warn(
        `[event-triggers] ${kept.length} event(s) could not be kept for the next start`,
        error,
      );
    }
  };
  const parkEntries = (entries: readonly TriggerQueueEntry[]): void => {
    park(entries.filter((entry) => isToldOnce(entry.trigger, entry.event)).map((entry) => ({
      trigger_id: entry.trigger.trigger_id,
      event: entry.event,
      ...(entry.parked_seq !== undefined ? { parked_seq: entry.parked_seq } : {}),
    })));
  };

  const onEvent = async (
    trigger: EventTrigger,
    event: WarehouseEvent,
    candidate?: object,
    trace?: TraceProgress,
  ): Promise<void | 'not_run'> => {
    // D-124 Phase 2.2 — suppress trigger fan-out for events emitted
    // while the source adapter is still in initial-backfill drain.
    // The check is fan-out only — `bus.emit` already fired, so FTS
    // index updates, heartbeat collection counts, and the realtime
    // broadcast bridge see this event. We just don't run the user
    // recipe (and don't audit / count / clear errors) until the
    // adapter has flipped `collection_instances.backfill_complete`.
    if (!triggerSourceReady(event, deps.backfillState)) {
      if (trace) reportTrace(trace, traceSkip('source_syncing'));
      return;
    }
    // Vault-locked gate: drop the fan-out silently while the vault is
    // sealed (same fan-out-only posture as the backfill suppression
    // above — `bus.emit` already fired, so FTS / heartbeat / broadcast
    // subscribers are unaffected; we just don't run the user recipe).
    // No error bookkeeping — a sealed vault is a transient condition,
    // not a trigger fault.
    if (deps.isVaultUnlocked && !deps.isVaultUnlocked()) {
      // D-315 — except one nothing would deliver later (`isToldOnce`). Queued
      // before the vault sealed, it waits for it to open.
      if (!isToldOnce(trigger, event)) {
        if (trace) reportTrace(trace, traceSkip('vault_locked'));
        return;
      }
      await vaultOpen();
    }
    // D-179 P4 — direct self-loop guard: the run-outcome event of a
    // run THIS trigger dispatched never re-fires this trigger (a
    // recipe subscribed to its own outcome would otherwise loop
    // forever with no error to trip the 24h cap).
    // D-319 — widened to the RECIPE: its triggers are made once per dish, so
    // with two dishes the copies would fire on each other's outcomes, forever.
    // A run one of a recipe's triggers started never starts that recipe again
    // through its own outcome. Staged chains are unaffected — a DIFFERENT
    // recipe consuming the outcome fires normally.
    if (isTriggerRunOutcomeLoop(trigger, event, id => deps.store.get(id))) return;
    // Stopped, or the server draining: start nothing. The queue hands the
    // event back, and a mail fact's is parked for the next start.
    if (disposed || draining()) return 'not_run';
    if (deps.isDealPaused?.(trigger.trigger_id, event)) {
      if (trace) reportTrace(trace, traceSkip('deal_paused'));
      return;
    }
    const settled = await settle(trigger, event, () => deps.runtime.runRecipe({
      recipe_id: trigger.recipe_id,
      publisher_id: trigger.publisher_id,
      context: triggerEventContext(trigger.trigger_id, event),
      dish_id: trigger.dish_id ?? null,
      trigger_id: trigger.trigger_id,
      subscriber_contract_id: trigger.read_contract_id ?? null,
      ...(candidate ? { candidate } : {}),
      ...(trace ? { beforeRunStart: (run_id: string) => reportTrace(trace, { state: 'started', run_id }) } : {}),
      ...(event.origin === 'backfill' ? { origin: 'backfill' as const } : {}),
      stopping: () => disposed || draining(),
    }), trace);
    return settled === NOT_RUN ? 'not_run' : undefined;
  };

  /** One fire's books, whoever started it: what its run came to, on the row,
   *  the error count, `trigger_fired` and `onFired`. `NOT_RUN` when the server
   *  refused to start the run because it is restarting: nothing ran, so there
   *  are no books to keep, and the caller keeps the event. */
  const settle = async (
    trigger: EventTrigger,
    event: WarehouseEvent,
    run: () => Promise<void | TriggerRunOutcome>,
    trace?: TraceProgress,
  ): Promise<boolean | typeof NOT_RUN> => {
    try {
      const outcome = await run();
      if (outcome !== undefined && 'skipped' in outcome) {
        if (trace) reportTrace(trace, traceSkip(outcome.skip_reason ?? 'not_admitted'));
        return true;
      }
      const runId = outcome !== undefined && 'run_id' in outcome ? outcome.run_id : undefined;
      if (trace) reportTrace(trace, runId === undefined ? traceSkip('dispatch_unconfirmed') : { state: 'started', run_id: runId });
      if (outcome !== undefined && 'mail_paused' in outcome) {
        deps.store.update(trigger.trigger_id, { last_fired_at: now() });
        await logFired(trigger, event, runId, 'declined');
        return true;
      }
      // D-268 — a run that reported success and refused every item it attempted.
      // It is a failure for the counter's sake and NOT for the row's: the run
      // completed, so `last_error` stays null and the status is untouched. What
      // is false is the inference that it produced anything.
      if (outcome !== undefined && 'total_refusal' in outcome) {
        deps.store.update(trigger.trigger_id, { last_fired_at: now() });
        await logFired(trigger, event, runId, 'total_refusal');
        const verdict = handleFailure(trigger, undefined, true,
          'This run attempted items and every one was refused.', undefined, runId, outcome.filename);
        if (verdict === 'stop') await disableTrigger(trigger, 'total_refusal');
        return false;
      }
      // Waiting is not an end: what it comes to is on the books when it is known (`waitedRunEnded`).
      const held = outcome !== undefined && 'held' in outcome && outcome.held === true;
      deps.store.update(trigger.trigger_id, { last_fired_at: now(), ...(held || stoppedMeanwhile(trigger) ? {} : { last_error: null }) });
      if (!held) clearErrors(trigger.trigger_id);
      await logFired(
        trigger,
        event,
        runId,
        held
          ? 'held'
          : outcome !== undefined && 'declined' in outcome && outcome.declined === true
            ? 'declined'
            : 'completed',
      );
      // D-348 §8.7 (ruled 2026-12-20) — it completed, but some files it was to save were not: the owner hears of it
      // once for this run, and nothing moves toward stopping the trigger.
      const unsaved = outcome !== undefined && 'files_unsaved' in outcome ? outcome.files_unsaved ?? 0 : 0;
      if (unsaved > 0) {
        tellOwner((unit) => describeFilesUnsavedNotice({ unit, unsaved, run_id: runId }), unitOf(trigger), runId);
      }
      return true;
    } catch (err) {
      // ⛔ NOT RUN IS NOT FAILED. No `last_error`, no count toward the cap, no
      // notice, no `trigger_fired` — the run was never started.
      // D-188 — and the same when it is paused.
      if (isRunRefusedForNow(err)) return NOT_RUN;
      const raw = (err as { code?: unknown } | null)?.code;
      const code = typeof raw === 'string' ? raw : undefined;
      if (code === 'automation_deal_paused') {
        if (trace) reportTrace(trace, traceSkip('deal_paused'));
        return true;
      }
      if (trace) reportTrace(trace, traceSkip('start_failed'));
      const failed = err as { run_id?: unknown; filename?: unknown } | null;
      const failedRunId = typeof failed?.run_id === 'string' ? failed.run_id : undefined;
      const filename = failed?.filename ?? event.record?.filename;
      const failure = presentAutomationFailure(err);
      // A run that was stopped: by the owner, or by a restart, whose drain
      // stops what is still running once its grace is up. Neither is the trigger
      // failing, so it counts toward no cap and sends no notice — but the run
      // did start, so it is recorded, linked, and never replayed, and the owner
      // hears of every file that was not taken in (D-427 §3.5).
      if (code === 'run_killed') {
        deps.store.update(trigger.trigger_id, { last_fired_at: now() });
        if (trigger.fills !== undefined) fileNotTaken(trigger, { filename, reason: failure.userMessage, run_id: failedRunId });
        await logFired(trigger, event, failedRunId, 'failed');
        return false;
      }
      if (failure.redacted) {
        console.error(
          `[event-triggers] trigger ${trigger.trigger_id} internal failure: ${failure.internalMessage}`,
        );
      }
      const needs = (err as { run_needs?: unknown } | null)?.run_needs;
      const verdict = handleFailure(trigger, code, false, failure.userMessage,
        Array.isArray(needs) ? needs as readonly RunNeed[] : undefined, failedRunId, filename);
      await logFired(trigger, event, failedRunId, verdict === 'not_a_failure' ? 'declined' : 'failed');
      // ⛔ A `conditional` code is the recipe DECIDING not to act and being right
      // to — a tripped guard, a matched fail-on, an absent prerequisite. It
      // leaves no `last_error` and touches no counter: counting those toward the
      // cap disarms triggers that are working, and it would look exactly like
      // the feature working.
      if (verdict === 'not_a_failure') {
        deps.store.update(trigger.trigger_id, { last_fired_at: now() });
        return true;
      }
      deps.store.update(trigger.trigger_id, {
        last_fired_at: now(),
        ...(stoppedMeanwhile(trigger) ? {} : { last_error: failure.userMessage }),
      });
      if (verdict === 'stop') {
        await disableTrigger(trigger, code !== undefined ? `code=${code}` : 'errors_24h');
      }
      return false;
    }
  };

  const queue = createTriggerDispatchQueue({
    processEvent: onEvent,
    // What will not start — a stop's, or a run the draining server refused.
    onUnstarted: entries => {
      for (const entry of entries) {
        if (entry.trace) reportTrace(entry.trace, traceSkip(deps.isPaused?.() ? 'paused' : 'stopped'));
      }
      parkEntries(entries);
    },
    onCoalesced: (previous, incoming) => {
      // The combined input has its own lineage, independent of either change.
      if (previous.trace) reportTrace(previous.trace, traceSkip('coalesced'));
      if (incoming.trace) reportTrace(incoming.trace, traceSkip('coalesced'));
    },
    onOverflow: ({ dropped_events, retained_keys, max_keys }) => {
      // First drop is immediately actionable; thereafter rate-limit the warning
      // so an event storm cannot turn the safety fence into a log flood.
      if (dropped_events !== 1 && dropped_events % 100 !== 0) return;
      console.warn(
        `[event-triggers] dispatch pressure: refused ${dropped_events} event(s); `
          + `${retained_keys}/${max_keys} distinct record keys retained`,
      );
    },
  });

  /** D-315 — mail facts' events a preapproval capture could not take while the
   *  vault was sealed, each with the subscription it came through, in the
   *  order they came; `releasing` while they wait for it to open. Disposed
   *  meanwhile, they are parked rather than released — after what the queue
   *  held, which came before them. */
  interface HeldSealed {
    readonly receive: (event: WarehouseEvent, parked_seq?: number) => void;
    readonly event: WarehouseEvent;
    readonly trigger_id: string;
    readonly parked_seq?: number;
  }
  const sealed: HeldSealed[] = [];
  let releasing: Promise<void> | null = null;
  const holdSealed = (held: HeldSealed): void => {
    sealed.push(held);
    releasing ??= vaultOpen().then(() => {
      releasing = null;
      // Disposed while it waited: the stop parks what is held.
      if (disposed) return;
      // Each as it came, through the checks it came through: sealed again
      // meanwhile, it and those after it are held again, in order. One that
      // throws stops none of the rest, as on the bus.
      for (const next of sealed.splice(0)) {
        try { next.receive(next.event, next.parked_seq); } catch { /* a receiver never stops the rest */ }
      }
    });
  };

  /** An event told once that came while disposed: owed to every trigger whose
   *  pattern it matches, as the bus would have delivered it. A file a folder's
   *  first read meets is owed to none, as when not disposed. */
  const keepArrival = (event: WarehouseEvent): void => {
    if (event.platform !== MAIL_FACT_EVENT_PLATFORM && !triggerSourceReady(event, deps.backfillState)) return;
    let rows: EventTrigger[];
    try {
      rows = deps.getPreapprovalDriver ? deps.store.list() : deps.store.listEnabled();
    } catch (error) {
      console.warn('[event-triggers] an event that came while stopped could not be kept', error);
      return;
    }
    const path = eventPath(event.platform, event.slug, event.entity_type, event.event_kind);
    const owed = rows
      .filter((row) => isToldOnce(row, event) && matchesPattern(row.pattern, path))
      .map((row) => ({ trigger_id: row.trigger_id, event }));
    if (parkArrivalsDirectly) park(owed);
    else arrivals.push(...owed);
  };

  /** The rest of a stop, once `dispose()` has closed admission: wait for what
   *  is running at most the grace, then park what never started, in the order
   *  it came — the queue's (a running key's after its running event), then
   *  the vault's held ones, then what arrived since. */
  const finishStop = async (): Promise<void> => {
    await settleWithin(
      Promise.allSettled([queue.idle(), ...feedPumps.values()]),
      STOP_GRACE_MS,
    );
    queue.flushUnstarted();
    park(sealed.splice(0).map(({ trigger_id, event, parked_seq }) => ({
      trigger_id, event, ...(parked_seq !== undefined ? { parked_seq } : {}),
    })));
    park(arrivals.splice(0));
    if (disposed) parkArrivalsDirectly = true;
  };

  let replaying: Promise<void> | null = null;
  const replayParked = (): Promise<void> => {
    const list = deps.store.listParkedTriggerEvents?.bind(deps.store);
    const unpark = deps.store.unparkTriggerEvent?.bind(deps.store);
    if (!list || !unpark) return Promise.resolve();
    replaying ??= (async () => {
      let after = 0;
      while (!disposed) {
        const batch = list(after, REPLAY_BATCH);
        if (batch.length === 0) return;
        for (const parked of batch) {
          after = parked.seq;
          // The vault open and room in the queue, as a producer that can
          // wait does — a backlog of parked events must not crowd live ones.
          await dispatcher.room();
          if (disposed) return;
          unpark(parked.seq);
          // A trigger deleted (or, without the driver, switched off) since
          // takes nothing, as a live event would find.
          const receive = receivers.get(parked.trigger_id);
          if (receive === undefined) continue;
          try {
            receive(parked.event, parked.seq);
          } catch (error) {
            console.warn('[event-triggers] a parked event could not be handed back', error);
          }
        }
      }
    })().finally(() => { replaying = null; });
    return replaying;
  };

  const rebuild = (): void => {
    if (deps.isPaused?.() === true) {
      dispose();
      return;
    }
    disposed = false;
    keepingArrivals?.();
    keepingArrivals = null;
    parkArrivalsDirectly = false;
    queue.resume();
    for (const sub of subscriptions) {
      try { sub.unsubscribe(); } catch { /* idempotent */ }
    }
    subscriptions.length = 0;
    receivers.clear();

    // With the owned driver, include paused rows in subscriptions: accepting
    // their next execution can arm them without an asynchronous rebuild gap.
    // Every callback still checks the live row and captures only eligible work.
    for (const subscribed of deps.getPreapprovalDriver ? deps.store.list() : deps.store.listEnabled()) {
      if (subscribed.enabled) turnedOff.delete(subscribed.trigger_id);
      const receive = (incoming: WarehouseEvent, parked_seq?: number, live = false): void => {
        const driver = deps.getPreapprovalDriver?.();
        const trigger = deps.getPreapprovalDriver ? deps.store.get(subscribed.trigger_id) : subscribed;
        if (!trigger) return;
        // A case event belongs only to the exact user rule captured at the milestone.
        // Broad collection and catch-all subscriptions must never receive one.
        if (incoming.platform === 'case' && (trigger.origin !== 'user' || trigger.trigger_id !== incoming.record?.trigger_id
          || trigger.pattern !== eventPath(incoming.platform, incoming.slug, incoming.entity_type, incoming.event_kind))) return;
        // Older installed copies of the document matcher also subscribe to every
        // new file. A targeted upload already has a destination. Keep the event
        // available to scanners and other file consumers.
        if (trigger.recipe_id === 'match-dropped-document'
          && incoming.platform === 'file' && incoming.slug === 'received'
          && incoming.record?.document_request_upload === true) return;
        if (incoming.platform === 'situation' && (deps.situations || deps.onSituationDoorbell)) {
          if (deps.situations) void pumpSituation(trigger.trigger_id).catch(() => {});
          else deps.onSituationDoorbell?.(trigger.trigger_id);
          return;
        }
        const context = deps.readContextForSubscriber?.(trigger);
        const event = projectProactiveEvent(incoming, context?.grants ?? deps.readGrantsForSubscriber?.(trigger), context);
        const trace = live ? deps.trace?.observe(trigger, incoming, event, () => triggerSourceReady(event, deps.backfillState)) : undefined;
        if (deps.getPreapprovalDriver && !driver && !trigger.enabled) {
          if (trace) reportTrace(trace, traceSkip('rule_off'));
          return;
        }
        // Match is already guaranteed by the bus; this extra check
        // is a defense-in-depth for the disable race (a subscription
        // from a prior rebuild firing during the tear-down window).
        if (!matchesPattern(trigger.pattern,
          eventPath(event.platform, event.slug, event.entity_type, event.event_kind))) {
          if (trace) reportTrace(trace, traceSkip('event_pattern'));
          return;
        }
        // D-318 step 1 — a chat-only mailbox's mail is the conversation with
        // Recued; it starts no mail recipe. Before both the run and the
        // pre-approval capture below, so neither sees it.
        if (event.platform === 'mail' && deps.isChatOnlyMailbox?.(event.slug) === true) return;
        // D-318 step 5 — nor its answers and requests in the owner's other mailboxes.
        if (event.platform === 'mail' && deps.isChatConversationRecord?.(event.slug, event.record_id) === true) return;
        // Authoring sugar — per-row dispatch filter (design § 3/§ 5):
        // read-free payload conditions evaluated BEFORE the queue, so a
        // non-matching event never costs a fire (zero skip-noise for
        // the common case). The view mirrors the payload `onEvent`
        // builds; a missing path PASSES (doorbell-shaped sources —
        // messenger / reception / adapter emits — carry no
        // record/changed_fields; over-fire beats silent-dead; the
        // recipe's own gates stay the correctness boundary). Poll- AND
        // reconciler-/webhook-sourced entity events are fat (record +
        // prev + changed_fields), so filters on CRM vendors evaluate
        // for real on both fidelity tiers.
        //
        // DELIBERATE semantics vs the d-124 coalescer (codex MEDIUM,
        // accepted): filtering per-event means a row's recipe sees the
        // MATCHING event's snapshot — a later same-record event that
        // does NOT match this row's filter never reaches the queue, so
        // it can't refresh an already-queued tail's `record`. That is
        // the subscription's own stream ("fire on stage changes" runs
        // with the stage-change snapshot, not a later amount-change
        // one); pushing non-matching events into the queue to chase
        // the latest snapshot would re-introduce the exact per-event
        // queue churn the filter exists to absorb. Recipes needing
        // guaranteed-latest state re-read it.
        // D-315 ruling 44 — a mail fact's event goes through the filter even
        // for a row with none: a change of the time alone wakes only a row
        // that names it in `fields`.
        const rejection = triggerEventRejection(trigger, event);
        if (rejection) {
          if (trace) reportTrace(trace, { state: 'skipped', ...rejection });
          return;
        }
        // The automation trace observes CRM deals only: where a mail rule stood down is the AI automation's log line.
        if (event.platform === 'mail' && deps.threadWorker?.(trigger.trigger_id, incoming) === false) return;
        if (deps.isDealPaused?.(trigger.trigger_id, incoming)) {
          if (trace) reportTrace(trace, traceSkip('deal_paused'));
          return;
        }
        // D-124 Phase 2.3 — replaces fire-and-forget `void onEvent(...)`.
        // Same `(trigger_id, record_id)` serializes; rapid edits to the
        // same record coalesce at depth 2 (in-flight + tail) preserving
        // the original prev anchor across collapses.
        // Capture only after the same suppression/self-loop rules that govern
        // execution. An initial backfill is not a qualifying future event.
        let candidate: object | undefined;
        if (driver) {
          if (!triggerSourceReady(event, deps.backfillState)) {
            if (trace) reportTrace(trace, traceSkip('source_syncing'));
            return;
          }
          if (isTriggerRunOutcomeLoop(trigger, event, id => deps.store.get(id))) return;
          // A sealed vault drops a fire as it arrives — but a mail fact's
          // event is its fact's one announcement (D-315: read again, the fact
          // never fires again), so it is held, in the order it came, and
          // captured once the vault opens. One that comes while others are
          // held waits behind them, the vault open or not.
          if (isToldOnce(trigger, event) && ((deps.isVaultUnlocked && !deps.isVaultUnlocked()) || sealed.length > 0)) {
            holdSealed({
              receive, event, trigger_id: trigger.trigger_id,
              ...(parked_seq !== undefined ? { parked_seq } : {}),
            });
            return;
          }
          if (deps.isVaultUnlocked && !deps.isVaultUnlocked()) {
            if (trace) reportTrace(trace, traceSkip('vault_locked'));
            return;
          }
          try {
            candidate = driver.captureTrigger(trigger, event) ?? undefined;
          } catch (error) {
            // The bus drops what a listener throws, so the event would be gone with nothing said: no run, no error on
            // the automation, no line in its trace (2026-12-24). It is a start that failed, and says so as one.
            void settle(trigger, event, () => Promise.reject(error), trace).catch((unsaid) => {
              console.warn('[event-triggers] a failed start could not be recorded', unsaid);
            });
            return;
          }
          if (!candidate) {
            if (trace) reportTrace(trace, traceSkip('not_admitted'));
            return;
          }
        }
        const accepted = queue.enqueue(trigger, event, candidate, parked_seq, trace);
        // Kept, as the queue takes only so many files at once: handed back as it has room.
        if (!accepted && !disposed && isToldOnce(trigger, event)) {
          void replayParked().catch((error) => { console.warn('[event-triggers] parked events not replayed', error); });
        }
        if (trace) reportTrace(trace, accepted ? { state: 'queued' } : traceSkip('queue_full'));
      };
      const fromBus = deps.bus.subscribe(subscribed.pattern, event => receive(event, undefined, true));
      const fromLate = late.subscribe(subscribed.pattern, receive);
      subscriptions.push({ trigger_id: subscribed.trigger_id, unsubscribe: () => { fromBus(); fromLate(); } });
      receivers.set(subscribed.trigger_id, receive);
    }

    // A rebuild after a dispose — a pause released, a maintenance window over
    // — hands back what that stop parked, once it has finished parking: the
    // pre-approval driver exists by then. The first rebuild at boot has no stop
    // behind it; boot calls `replayParked()` itself once the driver is composed.
    if (stopping !== null) {
      const stopped = stopping;
      stopping = null;
      void stopped.then(() => replayParked()).catch((error) => {
        console.warn('[event-triggers] parked events not replayed', error);
      });
    }
  };

  const dispose = (): void => {
    if (disposed && stopping !== null) return;
    disposed = true;
    for (const sub of subscriptions) {
      try { sub.unsubscribe(); } catch { /* idempotent */ }
    }
    subscriptions.length = 0;
    receivers.clear();
    errorsByTrigger.clear();
    // A wait for the vault ends now: the event it held is parked instead.
    for (const wake of [...vaultWaiters]) wake();
    for (const { timer, tell } of [...untold.values()]) { clearTimeout(timer); tell(); }
    // Start nothing queued; the queue hands back what never started.
    parkArrivalsDirectly = false;
    queue.stop();
    // What comes from now on reaches no trigger: keep what nothing tells again
    // for the next start.
    const keeping = [MAIL_FACT_EVENTS, PAID_ORDERS, FILE_ARRIVALS].map((pattern) => deps.bus.subscribe(pattern, keepArrival));
    keepingArrivals = () => { for (const stop of keeping) stop(); };
    stopping = finishStop();
  };

  const dispatcher: EventTriggerDispatcher = {
    rebuild,
    dispose,
    activeSubscriptions: () => subscriptions.length,
    activeQueueKeys: () => queue.activeKeys(),
    drained: async () => {
      // Disposed: the stop's own bounded wait, which ends once what it set
      // aside is parked — what the restart drain's `pause_scheduler` awaits.
      if (disposed && stopping !== null) return stopping;
      // What the vault holds is not yet queued: drained, it has run too.
      while (releasing !== null) await releasing;
      await queue.drained();
      await Promise.allSettled([...feedPumps.values()]);
    },
    settled: async () => {
      await Promise.allSettled([queue.idle(), ...feedPumps.values()]);
      if (stopping !== null) await stopping;
    },
    replayParked,
    room: async () => {
      // A sealed vault drops a fire as it arrives, and holds a mail fact's
      // until it opens (above): its fact is marked announced, and nothing
      // emits it again. A producer that can wait — an AI answer or a backfill
      // that starts recipes — waits for it to open rather than pile its fires
      // up behind it. Sealed again while it waited for the queue, it waits again.
      // Disposed, it waits for neither: what it then delivers is kept.
      do {
        await vaultOpen();
        await queue.room(TRIGGER_QUEUE_PRODUCER_KEYS, TRIGGER_QUEUE_PRODUCER_DEPTH);
      } while (!disposed && deps.isVaultUnlocked !== undefined && !deps.isVaultUnlocked());
    },
    deliver: (event) => {
      // No trigger hears it while disposed; a mail fact's is kept.
      if (disposed) keepArrival(event);
      else late.emit(event);
    },
    catchUpSituations: async () => {
      if (disposed || draining() || deps.isVaultUnlocked?.() === false) return;
      for (const trigger of deps.store.list()) await pumpSituation(trigger.trigger_id);
    },
    deliverSituation: async (trigger_id, incoming) => {
      if (incoming.platform !== 'situation') throw new Error('Only durable situation revisions use this delivery path');
      if (deps.isVaultUnlocked?.() === false) return false;
      // Stopping: leave the checkpoint where it is, and the next catch-up —
      // after the restart, or once a pause is released — delivers it.
      if (disposed || draining()) return false;
      const trigger = deps.store.get(trigger_id);
      if (!trigger) return true;
      const revision = incoming.prev?.revision;
      const subscriber = situationSubscriberId(trigger.trigger_id);
      const durable = deps.situations && typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0 ? deps.situations : undefined;
      if (durable) {
        const receipt = durable.subscriberRun(subscriber, revision as number);
        if (receipt?.state === 'completed') return true;
        if (receipt) {
          durable.finishSubscriberRun(subscriber, revision as number, 'in_doubt', now());
          // A provider effect could have landed before the process died. Keep
          // this revision visible and blocked for reconciliation; never replay it.
          return false;
        }
      }
      if (!trigger.enabled) return true;
      if (incoming.at < trigger.created_at) return true;
      if (!matchesPattern(trigger.pattern, eventPath(incoming.platform, incoming.slug, incoming.entity_type, incoming.event_kind))) return true;
      const context = deps.readContextForSubscriber?.(trigger);
      const event = projectProactiveEvent(incoming, context?.grants ?? deps.readGrantsForSubscriber?.(trigger), context);
      const cause = event.prev?.cause as { source?: string } | undefined;
      if (cause?.source === `recipe:${trigger.recipe_id}`) return true;
      if (!matchesTriggerDispatchFilter(trigger, { record_id: event.record_id, at: event.at, platform: event.platform,
        slug: event.slug, entity_type: event.entity_type, prev: event.prev, record: event.record, changed_fields: event.changed_fields })) return true;
      const driver = deps.getPreapprovalDriver?.();
      let candidate: object | null | undefined;
      try {
        candidate = driver?.captureTrigger(trigger, event);
      } catch (error) {
        // As for an event off the bus: a start that failed says so, and the revision is delivered again.
        await settle(trigger, event, () => Promise.reject(error));
        return false;
      }
      if (driver && !candidate) return true;
      let entered = false;
      const settled = await settle(trigger, event, async () => {
        const outcome = await deps.runtime.runRecipe({ recipe_id: trigger.recipe_id, publisher_id: trigger.publisher_id,
          context: triggerEventContext(trigger.trigger_id, event), dish_id: trigger.dish_id ?? null, trigger_id: trigger.trigger_id,
          subscriber_contract_id: trigger.read_contract_id ?? null,
          ...(candidate ? { candidate } : {}),
          ...(durable ? { beforeRunStart: (run_id: string) => {
            const current = deps.store.get(trigger.trigger_id);
            if (!current || current.read_contract_id !== trigger.read_contract_id) throw new Error('Subscriber contract changed before execution');
            const latestContext = deps.readContextForSubscriber?.(current);
            const latest = projectProactiveEvent(incoming, latestContext?.grants ?? deps.readGrantsForSubscriber?.(current), latestContext);
            if (JSON.stringify(latest) !== JSON.stringify(event)) throw new Error('Subscriber read permissions changed before execution');
            if (!durable.beginSubscriberRun(subscriber, revision as number, run_id, now())) throw new Error('Situation revision already entered a run; reconcile its existing run');
            entered = true;
          } } : {}) });
        if (entered) durable!.finishSubscriberRun(subscriber, revision as number, 'completed', now());
        return outcome;
      });
      // Not run (the server refused it while restarting) is not handled: the
      // checkpoint stays, and the revision is delivered again after the restart.
      const handled = settled === true;
      if (!handled && entered) durable!.finishSubscriberRun(subscriber, revision as number, 'in_doubt', now());
      return handled;
    },
    tellOwner: (trigger_id, notice) => {
      const trigger = deps.store.get(trigger_id);
      if (trigger) tellOwner(notice, unitOf(trigger));
    },
    waitedRunEnded: async (trigger_id, result, { recipe_id, dish_id, context }) => {
      const row = deps.store.get(trigger_id);
      if (row === null) return;
      // What it ran then: the owner may have given it something else to run since, which is not what this says anything of.
      const trigger: EventTrigger = { ...row, recipe_id: recipe_id ?? row.recipe_id, dish_id };
      const other = trigger.recipe_id !== row.recipe_id || dish_id !== row.dish_id;
      const filename = (context?.event as { payload?: { record?: { filename?: unknown } } } | undefined)?.payload?.record?.filename;
      const failure = failureOfRun(result);
      if (failure !== undefined && runWasStopped(result)) {
        // As after a run that never waited (`settle`), unless this one goes on after the restart.
        const goes_on = (disposed || draining()) && doubtOf(result) === undefined;
        if (trigger.fills !== undefined && !goes_on) fileNotTaken(trigger, { filename, reason: failure.reason, run_id: failure.run_id });
        return;
      }
      const already_off = other ? 'otherwise' : row.enabled ? undefined : turnedOff.has(trigger_id) ? 'over_failures' : 'otherwise';
      if (failure === undefined) {
        const unsaved = filesUnsavedOf(result), run_id = executeResponseAuditRunId(result);
        if (unsaved > 0) {
          tellOwner((unit) => describeFilesUnsavedNotice({ unit, unsaved, run_id, already_off: already_off !== undefined }), unitOf(trigger), run_id);
        }
        // Off by now, its page keeps saying why.
        if (already_off !== undefined) return;
        deps.store.update(trigger_id, { last_error: null });
        clearErrors(trigger_id);
        emitAutomationRule(deps.eventBus, 'event_trigger');
        return;
      }
      const verdict = handleFailure(trigger, failure.code, failure.total_refusal, failure.reason, failure.needs,
        failure.run_id, filename, already_off);
      if (verdict === 'not_a_failure' || already_off !== undefined) return;
      if (!failure.total_refusal) deps.store.update(trigger_id, { last_error: failure.reason });
      if (verdict === 'stop') await disableTrigger(trigger, failure.code !== undefined ? `code=${failure.code}` : 'errors_24h');
      else emitAutomationRule(deps.eventBus, 'event_trigger');
    },
    settleFire: async (trigger_id, event, run) => {
      const trigger = deps.store.get(trigger_id);
      if (trigger === null) {
        await run(null);
        return;
      }
      await settle(trigger, event, () => run(trigger));
    },
  };
  return dispatcher;
};
