/** Schedule rpc handlers — dispatched from the WS registry.
 *
 *  Schedule methods:
 *    schedules.list               list all (optional recipe_id filter)
 *    schedules.create             { recipe_id, publisher_id?, cron_expression, enabled?, dish_id? }
 *    schedules.update             { cron_expression?, enabled?, dish_id? }
 *    schedules.timing.preview     a repeating schedule's next runs at other times
 *    schedules.reschedule         move a pending one-off run with its saved revision
 *    schedules.skip.preview/change  preview, skip or restore a recurring occurrence
 *    schedules.pause.preview/change preview, set or end a timed pause
 *    schedules.delete             by schedule_id
 *
 *  D-319 — a schedule belongs to a dish and fires as it, with its settings;
 *  it has none of its own.
 *
 *  Synchronous (`store` is in-process SQLite). Handlers return the
 *  bare response shape and throw `RpcError(code, message, status)` on
 *  validation failure; the WS dispatcher wraps that into the wire
 *  envelope. Schedules live ONLY on this instance — no push to cloud
 *  or other servers.
 */

import { readWorkingDayClosedDates, zoneOffsetMsAt } from '@recued/contracts';
import type { Schedule, MissedSchedulePolicy } from '@recued/scheduler';
import {
  validateCronInterval, scheduleCronZone, MIN_CRON_INTERVAL_MS,
  isMissedSchedulePolicy, MISSED_SCHEDULE_POLICIES, buildMissedRunReport,
  countMissedCycles, nextScheduleMatch,
} from '@recued/scheduler';
import type { UnattendedSettingsGate } from './unattended-settings-gate.js';
import {
  RpcError,
  type Dish,
  type DishWebhookDoorChange,
  type HandlerSlice,
  type PromptSchedulePreview,
  type RunExitReason,
  type ServerRpcRegistry,
  type ServerSchedule,
  type ScheduleSkipChange,
  type ScheduleSkipPreview,
  type SchedulePausePreview,
  type SchedulePausePreviewRequest,
  type SchedulePauseChange,
  type ScheduleWorkingDayPreview,
  type ScheduleWorkingDayPreviewRequest,
  type ServerMissedRunReport,
} from '@recued/contracts';
import { estimateSize, type StorageGate } from '@recued/storage-gate';
import type { AuditLogStore } from '@recued/storage';
import type { ScheduleStore } from './schedule-store.js';
import { nextScheduledOccurrence } from './schedule-occurrence-skip.js';
import { applyNewTiming, hasNewTiming, isWorkingDayCron, nextRecurringRun, resolveWorkingDayCalendar,
  reviewWorkingDayCalendar, saveWorkingDayCalendar } from './schedule-closure-calendars.js';
import { readScheduleMailboxSyncRequirement, type ScheduleMailboxSyncReader } from './schedule-mailbox-sync.js';
import type { DishStore } from './dish-store.js';
import { retireSchedule } from './schedule-retire.js';
import type { RecipeStore } from './recipe-store.js';
import type { WsClient } from './ws-server.js';
import type { EventBus } from './events/bus.js';
import { emitSchedule } from './events/emit-sites.js';

export interface ScheduleHandlerDeps {
  failedRunTests?: Pick<import('./storage/schedule-failure-tests.js').ScheduleFailureTests, 'status'>;
  localAutomation?: import('./scheduled-local-authority.js').ScheduledLocalAuthority;
  localAutomationOwner?: (client: WsClient) => string;
  reviewBookingClosures?: (calendar_id: string, newlyClosed: readonly string[], now: number) =>
    import('@recued/contracts').WorkingDayCalendarBookingImpact;
  store: ScheduleStore;
  mailboxSync?: ScheduleMailboxSyncReader;
  /** D-269 — the server's declared IANA zone, for schedules that carry none.
   *  ⚠ A thunk, read per call: under `follows_host` it is the host clock.
   *  Absent ⇒ host-local, the pre-D-269 behaviour. */
  serverTimeZone?: () => string | undefined;
  preapprovalStatus?: (scheduleId: string) => Pick<ServerSchedule, 'enabled' | 'lifecycle_revision' | 'preapproval'> | null;
  releaseSkipReview?: (futureRef: string) => void;
  /** Why a run that was held ended; undefined while it waits. Absent ⇒ a held run stays `skipped`, as before. */
  runExitOf?: (run_id: string) => RunExitReason | undefined;
  /** When provided, schedule creation validates that targets already
   *  exist in the local recipe store. The legacy UI path leaves this
   *  absent for backward compatibility; the recipe-callable
   *  schedule_recipe path wires it and therefore rejects inline/new
   *  recipe creation attempts. */
  recipeStore?: Pick<RecipeStore, 'get'>;
  /** The packs a recipe DECLARES but that are not installed — the create-time
   *  refusal. A schedule whose recipe cannot lower would accept a cron happily
   *  and then fail every single firing, forever; the fire-time gate skips those
   *  loudly, but never arming one beats explaining it later.
   *
   *  ⚠ SEPARATE FROM `recipeStore` ON PURPOSE. Wiring that store here would
   *  switch on the existence check above as a side effect, and its dormancy on
   *  the UI path is documented as deliberate ("legacy UI path leaves this absent
   *  for backward compatibility"). Turning a dormant refusal on is a decision to
   *  take on its own evidence, not a by-product of adding a different one.
   *
   *  Absent ⇒ no pack refusal, matching every other surface's posture: a server
   *  that cannot enumerate installed packs must not read "cannot tell" as
   *  "nothing works". */
  missingPackDepsForRecipe?: (recipe_id: string) => readonly string[];
  /** D-319 amendment (owner, 2026-10-11) — a schedule is not armed for a dish
   *  whose settings leave empty one its recipe needs, since its runs have nobody
   *  to ask (`unattended-settings-gate.ts`). Absent ⇒ no refusal; the run still
   *  refuses (`execute-handler.ts`). */
  unattendedSettings?: Pick<UnattendedSettingsGate, 'assertStart'>;
  /** D-179 P2 / D-319 — dish lookup for create/update-time binding
   *  validation (existence + recipe match). Optional; absent ⇒ binding is
   *  type-checked only and the fire-time gate owns the rest. */
  dishStore?: Pick<DishStore, 'get'>;
  /** D-319 — the dish a schedule made for a recipe WITHOUT naming one
   *  belongs to: the recipe's main dish, made (on, with the settings given)
   *  when it has none (`mainDishFor`). Late-bound by the composition.
   *  Absent ⇒ such a schedule is dishless and settings are refused (a
   *  harness without dishes). */
  mainDish?: (input: {
    recipe_id: string;
    publisher_id: string;
    config_overlay: Record<string, unknown> | null;
  }) => { dish: Dish; webhook_doors?: DishWebhookDoorChange[] };
  instanceId: string;
  now?: () => number;
  /** Override for the cron interval floor. Self-hosters can lower this
   *  below the hosted 5-minute default. */
  cronFloorMs?: number;
  /** Phase B gate for admission-checking create + update. Schedules
   *  are user-class (never reserve); rejections surface as
   *  `storage_pressure` so clients can back off. Absent → no gate
   *  enforcement (legacy / test path). */
  gate?: StorageGate;
  /** Audit log — when wired, admission rejections emit a
   *  `quota_exceeded` activity keyed to `schedules`. */
  auditLog?: AuditLogStore;
  /** D-121 Phase 6 — realtime broadcast bus. When provided each
   *  successful create / update / delete emits a `kind: 'schedule',
   *  op: 'updated'` event for subscribed clients. The scheduler's
   *  fired tick emits `op: 'fired'` separately. Bus emits are
   *  best-effort. */
  eventBus?: EventBus;
}

const generateScheduleId = (): string => {
  // Short unique id: timestamp (base36) + 6 random chars.
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `sch_${ts}${rnd}`;
};

/** Validate an optional `config_overlay` arg — D-319: only a schedule that
 *  makes its recipe's main dish carries settings. `undefined` ⇒ null (none);
 *  a non-object ⇒ reject; an object ⇒ the overlay. */
const optionalOverlay = (v: unknown): Record<string, unknown> | null => {
  if (v === undefined) return null;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new RpcError('bad_request', 'config_overlay must be an object', 400);
  }
  return v as Record<string, unknown>;
};

/** D-266 — validate an optional `missed_policy`. `undefined` ⇒ null
 *  (leave it absent, which reads as `'auto'` everywhere); anything
 *  outside the closed list ⇒ reject.
 *
 *  ⛔ REJECT, rather than fall back to the default. A policy is the
 *  owner saying "do not decide this for me"; silently substituting
 *  `'auto'` for a value we failed to understand would answer the one
 *  question they asked us not to answer, and it would do it quietly. */
const optionalMissedPolicy = (v: unknown): MissedSchedulePolicy | null => {
  if (v === undefined) return null;
  if (!isMissedSchedulePolicy(v)) {
    throw new RpcError(
      'bad_request',
      `missed_policy must be one of ${MISSED_SCHEDULE_POLICIES.join(', ')}`,
      400,
    );
  }
  return v;
};

/** D-269 — a schedule's effective zone, or `undefined` when neither the row nor
 *  the server declares one (⇒ host-local, the pre-D-269 behaviour). */
/** D-319 — the named dish exists and is a dish of this recipe. */
const requireDishBindsRecipe = (
  deps: Pick<ScheduleHandlerDeps, 'dishStore'>,
  dish_id: string,
  recipe_id: string,
): void => {
  if (!deps.dishStore) return;
  const dish = deps.dishStore.get(dish_id);
  if (!dish) {
    throw new RpcError('not_found', `Dish '${dish_id}' not found`, 404);
  }
  if (dish.recipe_id !== recipe_id) {
    throw new RpcError(
      'bad_request',
      `Dish '${dish_id}' instantiates recipe '${dish.recipe_id}', not '${recipe_id}'`,
      400,
    );
  }
};

const resolveScheduleZone = (
  schedule: { time_zone?: string } | undefined,
  deps: Pick<ScheduleHandlerDeps, 'serverTimeZone'>,
): string | undefined => {
  const declared = deps.serverTimeZone?.();
  if (schedule !== undefined) {
    const own = schedule.time_zone;
    if (typeof own === 'string' && own.length > 0) return own;
  }
  return declared !== undefined && declared.length > 0 ? declared : undefined;
};

export const readScheduleWorkingDayClosures = (input: unknown, cron: string): string[] | undefined => {
  if (input === undefined) return undefined;
  if (!isWorkingDayCron(cron)) throw new RpcError('bad_request', 'Closed dates require a working-day schedule.', 400);
  try {
    const dates = readWorkingDayClosedDates(input);
    return dates.length > 0 ? dates : undefined;
  } catch (err) {
    throw new RpcError('bad_request', err instanceof Error ? err.message : 'Choose valid closed dates.', 400);
  }
};

/** The closed dates a schedule has at these times: only a working-day one keeps any. */
const closuresAt = (deps: ScheduleHandlerDeps, cron: string, existing: Schedule | undefined,
  input: { working_day_closed_dates?: unknown; working_day_calendar?: unknown }) => {
  const kept = isWorkingDayCron(cron) ? existing : undefined;
  return {
    working_day_closed_dates: input.working_day_closed_dates === undefined ? kept?.working_day_closed_dates
      : readScheduleWorkingDayClosures(input.working_day_closed_dates, cron),
    working_day_calendar: input.working_day_calendar === undefined ? kept?.working_day_calendar
      : resolveWorkingDayCalendar(deps.store, input.working_day_calendar, cron),
  };
};

/** The next three runs at these times, worked out as saving them would: pauses, skips and approved runs count. */
const nextRunsAt = (deps: ScheduleHandlerDeps, input: ScheduleWorkingDayPreviewRequest, now: number): ScheduleWorkingDayPreview => {
  const validation = validateCronInterval(input.cron_expression, deps.cronFloorMs ?? MIN_CRON_INTERVAL_MS);
  if (!validation.valid) throw new RpcError('invalid_cron', validation.error ?? 'Choose a valid time.', 400);
  const existing = input.schedule_id === undefined ? undefined : deps.store.get(input.schedule_id) ?? undefined;
  if (input.schedule_id !== undefined && (!existing || existing.mode === 'one_shot'))
    throw new RpcError('not_found', 'Choose an existing recurring schedule.', 404);
  const time_zone = scheduleCronZone(existing ?? {}, deps.serverTimeZone?.()) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const candidate = { cron_expression: input.cron_expression, time_zone, ...closuresAt(deps, input.cron_expression, existing, input) };
  const timing = existing && hasNewTiming(existing, candidate)
    ? applyNewTiming(deps.store, existing, { ...existing, ...candidate }, now, time_zone)
    : { ...existing, ...candidate, last_run_at: existing?.last_run_at ?? null };
  const consumed = (at: number) => existing !== undefined && deps.store.wasPreapprovalOccurrenceConsumed?.(existing.schedule_id, `due:${at}`) === true;
  const next_runs: number[] = [];
  let cursor = now;
  for (let index = 0; index < 3; index++) {
    const at = nextScheduledOccurrence(timing, cursor, consumed, time_zone);
    if (at === null) break;
    next_runs.push(at);
    cursor = at;
  }
  return { time_zone, next_runs };
};

export const previewWorkingDaySchedule = (
  deps: ScheduleHandlerDeps,
  input: ScheduleWorkingDayPreviewRequest,
): ScheduleWorkingDayPreview => {
  if (typeof input?.cron_expression !== 'string' || !isWorkingDayCron(input.cron_expression))
    throw new RpcError('invalid_cron', 'Choose the first or last working day and a time.', 400);
  return nextRunsAt(deps, input, (deps.now ?? Date.now)());
};

export const previewScheduleTiming = (
  deps: ScheduleHandlerDeps,
  input: { schedule_id?: unknown; cron_expression?: unknown },
): PromptSchedulePreview => {
  if (typeof input?.schedule_id !== 'string' || typeof input.cron_expression !== 'string')
    throw new RpcError('bad_request', 'schedule_id and cron_expression are required.', 400);
  const calculated_at = (deps.now ?? Date.now)();
  return { mode: 'recurring', calculated_at,
    ...nextRunsAt(deps, { schedule_id: input.schedule_id, cron_expression: input.cron_expression }, calculated_at) };
};

/** ⛔⛔ THIS MUST MOVE IN LOCKSTEP WITH THE MATCHER. A one-shot schedule's
 *  `run_at` is an absolute instant, but it is ALSO stored as a cron expression
 *  derived from that instant's wall clock. Derive it host-local while the
 *  matcher reads a declared zone and the two disagree — the schedule fires at
 *  the wrong hour despite `run_at` being exactly right. */
const oneShotCronExpression = (runAt: number, timeZone?: string): string => {
  if (timeZone === undefined) {
    const d = new Date(runAt);
    return `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`;
  }
  const d = new Date(runAt + zoneOffsetMsAt(runAt, timeZone));
  return `${d.getUTCMinutes()} ${d.getUTCHours()} ${d.getUTCDate()} ${d.getUTCMonth() + 1} *`;
};

/** What became of the run a schedule's last fire was held for: nothing yet, it went on and finished, or why it ended
 *  without. */
const heldRunStatus = (ended: RunExitReason | undefined): Pick<ServerSchedule, 'last_held'> | Pick<ServerSchedule, 'last_status'> =>
  ended === 'done' ? { last_status: 'success' } : ended === 'failed' ? { last_status: 'error' } : { last_held: ended ?? 'asked' };

/** Attach the settings of the schedule's dish, shown with the row. Derived
 *  at read time — the dish is the source of truth; nothing extra is
 *  persisted, and a schedule has no settings of its own (D-319).
 *
 *  D-266 also attaches the missed-cycle count, but ONLY for a schedule
 *  that is actually behind.
 *
 *  ⛔ THE GATE IS NOT AN OPTIMISATION, IT IS WHAT KEEPS A SCAN OFF A HOT
 *  READ. `countMissedCycles` walks the window a minute at a time, so a
 *  daily schedule down a year costs ~36 ms even capped — times every
 *  schedule, on every `schedules.list`. `next_run_at` in the past is the
 *  free way to ask "is this one behind at all", and answers it exactly:
 *  the server sets that field to the next cron match at every fire. */
const scheduleWithConfig = (
  deps: ScheduleHandlerDeps,
  s: Schedule,
  now: number,
): ServerSchedule => {
  const overlay = s.dish_id !== undefined ? deps.dishStore?.get(s.dish_id)?.config_overlay : undefined;
  const timingContext = scheduleClockContext(deps);
  const pause = deps.store.timedPauses?.view(s, now, timingContext);
  const behind = s.enabled && !pause?.pending
    && typeof s.next_run_at === 'number'
    && s.next_run_at < now;
  const status = deps.preapprovalStatus?.(s.schedule_id);
  const reschedule = s.mode === 'one_shot' && deps.store.rescheduleOneShot
    ? deps.store.oneShotRescheduleState?.(s, now) : null;
  const occurrenceSkip = deps.store.occurrenceSkips?.view(s, now, timingContext);
  const { skipped_occurrences: _skipped, occurrence_skip_revision: _skipReceipt,
    pause_until_at: _pauseUntil, pause_revision: _pauseReceipt, held_run_id: heldRun, ...schedule } = s;
  return {
    ...schedule,
    ...(heldRun !== undefined && deps.runExitOf !== undefined ? heldRunStatus(deps.runExitOf(heldRun)) : {}),
    ...status,
    ...(occurrenceSkip ? { occurrence_skip: occurrenceSkip } : {}),
    ...(pause ? { timed_pause: pause } : {}),
    ...(pause?.pending ? { enabled: false, next_run_at: pause.pending.first_run_at } : {}),
    ...(deps.failedRunTests ? { failed_run_test: deps.failedRunTests.status(s.schedule_id) } : {}),
    ...(reschedule ? { reschedule_identity: reschedule.identity,
      ...(reschedule.revision ? { reschedule_revision: reschedule.revision } : {}) } : {}),
    ...(overlay !== undefined ? { config_overlay: overlay } : {}),
    ...(behind ? { missed_cycles: countMissedCycles(s, now, deps.serverTimeZone?.()) } : {}),
  };
};

/** Why a schedule's change cannot be saved now, as its page shows it. */
const notSaved = (reason: string | undefined): string => (reason === 'halted'
  ? 'The server has stopped saving changes, so the schedule stays as it was.'
  : 'There is no room to save the schedule change. Free up space on the server, then try again.');

const scheduleClockContext = (deps: ScheduleHandlerDeps) => ({
  now: deps.now ?? Date.now,
  serverTimeZone: deps.serverTimeZone,
  releaseReview: deps.releaseSkipReview,
  checkGrowth(bytes: number) {
    if (bytes <= 0 || !deps.gate) return;
    const check = deps.gate.canWrite(bytes);
    if (!check.ok) throw new RpcError(check.reason ?? 'storage_pressure', notSaved(check.reason), 507);
  },
});

const scheduleSkipClock = (deps: ScheduleHandlerDeps) => {
  if (!deps.store.occurrenceSkips) throw new RpcError('unavailable', 'This server cannot skip scheduled occurrences.', 503);
  return deps.store.occurrenceSkips;
};

export const previewScheduleSkip = (deps: ScheduleHandlerDeps, input: { schedule_id?: unknown }): ScheduleSkipPreview => {
  if (typeof input?.schedule_id !== 'string' || !input.schedule_id.trim()) throw new RpcError('bad_request', 'schedule_id is required.', 400);
  return scheduleSkipClock(deps).preview(input.schedule_id, scheduleClockContext(deps));
};

export const changeScheduleSkip = (deps: ScheduleHandlerDeps, input: ScheduleSkipChange): { schedule: ServerSchedule } => {
  if (!input || typeof input.schedule_id !== 'string' || !input.schedule_id.trim()
    || (input.action !== 'skip' && input.action !== 'undo') || !Number.isSafeInteger(input.run_at)
    || typeof input.expected_revision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(input.expected_revision)) {
    throw new RpcError('bad_request', 'The schedule, occurrence, and reviewed revision are required.', 400);
  }
  const context = scheduleClockContext(deps);
  const { schedule, changed } = scheduleSkipClock(deps).change({
    schedule_id: input.schedule_id, action: input.action, run_at: input.run_at, expected_revision: input.expected_revision,
  }, context);
  if (changed) emitSchedule(deps.eventBus, 'updated');
  return { schedule: scheduleWithConfig(deps, schedule, context.now()) };
};

const pauseClock = (deps: ScheduleHandlerDeps) => {
  if (!deps.store.timedPauses) throw new RpcError('unavailable', 'Timed recipe pauses are unavailable on this server.', 503);
  return deps.store.timedPauses;
};

const validPauseTime = (at: unknown): at is number => typeof at === 'number'
  && Number.isSafeInteger(at) && at > 0 && at % 60_000 === 0
  && Number.isFinite(new Date(at + 366 * 86_400_000).getTime());

export const previewSchedulePause = (deps: ScheduleHandlerDeps, input: SchedulePausePreviewRequest): SchedulePausePreview => {
  if (typeof input?.schedule_id !== 'string' || !input.schedule_id.trim() || !validPauseTime(input.until_at)) {
    throw new RpcError('bad_request', 'Choose a schedule and a valid resume time.', 400);
  }
  return pauseClock(deps).preview(input.schedule_id, input.until_at, scheduleClockContext(deps));
};

export const changeSchedulePause = (deps: ScheduleHandlerDeps, input: SchedulePauseChange): { schedule: ServerSchedule } => {
  if (typeof input?.schedule_id !== 'string' || !input.schedule_id.trim() || (input.until_at !== null && !validPauseTime(input.until_at))
    || typeof input.expected_revision !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(input.expected_revision)) {
    throw new RpcError('bad_request', 'The schedule, resume time, and reviewed revision are required.', 400);
  }
  const context = scheduleClockContext(deps);
  const { schedule, changed } = pauseClock(deps).change({
    schedule_id: input.schedule_id, until_at: input.until_at, expected_revision: input.expected_revision,
  }, context);
  if (changed) emitSchedule(deps.eventBus, 'updated');
  return { schedule: scheduleWithConfig(deps, schedule, context.now()) };
};

export const listSchedules = (
  deps: ScheduleHandlerDeps,
  query: { recipe_id?: string },
): { schedules: ServerSchedule[]; mailbox_sync_available?: true; working_day_schedules_available?: true } => {
  const now = deps.now?.() ?? Date.now();
  const schedules = query.recipe_id
    ? deps.store.listByRecipe(query.recipe_id)
    : deps.store.list();
  return {
    schedules: schedules.map(s => scheduleWithConfig(deps, s, now)),
    ...(deps.mailboxSync ? { mailbox_sync_available: true } : {}),
    ...(deps.localAutomationOwner ? { working_day_schedules_available: true } : {}),
  };
};

/** A separate command makes old servers refuse, rather than ignore, a move. */
export const rescheduleOneShot = (
  deps: ScheduleHandlerDeps,
  body: { schedule_id?: unknown; run_at?: unknown; expected_revision?: unknown },
): { schedule: ServerSchedule } => {
  if (typeof body.schedule_id !== 'string' || !body.schedule_id
    || typeof body.expected_revision !== 'string' || !body.expected_revision) {
    throw new RpcError('bad_request', 'schedule_id and expected_revision are required.', 400);
  }
  const now = deps.now?.() ?? Date.now();
  if (typeof body.run_at !== 'number' || !Number.isSafeInteger(body.run_at)
    || !Number.isFinite(new Date(body.run_at).getTime()) || body.run_at <= now) {
    throw new RpcError('bad_request', 'Choose a valid future date and time.', 400);
  }
  if (!deps.store.rescheduleOneShot) throw new RpcError('unavailable', 'This server cannot reschedule one-off runs.', 503);
  const current = deps.store.get(body.schedule_id);
  if (!current) throw new RpcError('not_found', 'Schedule no longer exists.', 404);
  const cron = oneShotCronExpression(body.run_at, resolveScheduleZone(current, deps));
  const growth = estimateSize({ ...current, run_at: body.run_at, next_run_at: body.run_at, cron_expression: cron }) - estimateSize(current);
  if (growth > 0 && deps.gate) {
    const check = deps.gate.canWrite(growth);
    if (!check.ok) throw new RpcError(check.reason ?? 'storage_pressure', notSaved(check.reason), 507);
  }
  const updated = deps.store.rescheduleOneShot(body.schedule_id, {
    run_at: body.run_at, cron_expression: cron, expected_revision: body.expected_revision, now: deps.now ?? Date.now,
  });
  if (updated.run_at !== current.run_at) emitSchedule(deps.eventBus, 'updated');
  return { schedule: scheduleWithConfig(deps, updated, now) };
};

export const createSchedule = (
  deps: ScheduleHandlerDeps,
  body: {
    recipe_id?: unknown;
    publisher_id?: unknown;
    mode?: unknown;
    cron_expression?: unknown;
    working_day_closed_dates?: unknown;
    working_day_calendar?: unknown;
    run_at?: unknown;
    enabled?: unknown;
    dish_id?: unknown;
    config_overlay?: unknown;
    missed_policy?: unknown;
    mailbox_sync?: unknown;
  },
  /** D-329 — `check`: make every check, then stop before a dish is made or the schedule
   *  stored. A chat's `recipe.schedule` asks it before the owner is asked. */
  options: { readonly check?: boolean } = {},
): { schedule: Schedule; webhook_doors?: DishWebhookDoorChange[] } => {
  const recipe_id = typeof body.recipe_id === 'string' ? body.recipe_id : null;
  const publisher_id = typeof body.publisher_id === 'string' ? body.publisher_id : 'local';
  const explicitMode = body.mode !== undefined;
  const mode =
    body.mode === undefined || body.mode === 'recurring'
      ? 'recurring'
      : body.mode === 'one_shot'
        ? 'one_shot'
        : null;
  const cron_expression = typeof body.cron_expression === 'string' ? body.cron_expression : null;
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : true;

  if (!recipe_id) {
    throw new RpcError('bad_request', 'recipe_id is required', 400);
  }
  if (mode === null) {
    throw new RpcError('bad_request', "mode must be 'recurring' or 'one_shot'", 400);
  }
  const mailboxSync = body.mailbox_sync === undefined ? null
    : readScheduleMailboxSyncRequirement(body.mailbox_sync, mode, deps.mailboxSync);
  if (deps.recipeStore && deps.recipeStore.get(recipe_id) === null) {
    throw new RpcError('not_found', `Recipe '${recipe_id}' not found`, 404);
  }
  // Refuse rather than warn. A warning on a cron nobody looks at again is the
  // same as nothing, and this is unambiguous: a recipe that cannot lower cannot
  // ever run, and no input makes it work. The SAME code + `missing_packs` shape
  // the run path throws, so a surface can offer the identical install links here
  // without a second error contract.
  const missingPacks = deps.missingPackDepsForRecipe?.(recipe_id) ?? [];
  if (missingPacks.length > 0) {
    throw new RpcError(
      'pack_not_installed',
      `Recipe '${recipe_id}' needs ${missingPacks.length === 1 ? 'a pack' : 'packs'} that ${missingPacks.length === 1 ? 'is' : 'are'} not installed: ${missingPacks.join(', ')}. Install ${missingPacks.length === 1 ? 'it' : 'them'} before scheduling this recipe.`,
      400,
      undefined,
      { missing_packs: [...missingPacks] },
    );
  }
  // D-319 — the dish the schedule belongs to, validated for existence +
  // recipe match; the fire-time gate in the scheduler owns switched-off /
  // vanished handling. A schedule naming no dish joins the recipe's main
  // dish — resolved below, after the admission gate, because it can make one.
  if (body.dish_id !== undefined
    && (typeof body.dish_id !== 'string' || body.dish_id.length === 0)) {
    throw new RpcError('bad_request', 'dish_id must be a non-empty string', 400);
  }
  const named_dish_id = body.dish_id as string | undefined;
  if (named_dish_id !== undefined) requireDishBindsRecipe(deps, named_dish_id, recipe_id);
  const overlay = optionalOverlay(body.config_overlay);
  const hasSettings = overlay !== null && Object.keys(overlay).length > 0;
  if (named_dish_id !== undefined && hasSettings) {
    throw new RpcError('bad_request', 'Settings belong to the dish — change them on the dish, not the schedule', 400);
  }
  if (named_dish_id === undefined && deps.mainDish === undefined && hasSettings) {
    throw new RpcError('not_configured', 'Settings need a dish, and this server keeps none', 501);
  }
  // Before the main dish can be made below: a refused schedule makes no dish.
  if (enabled) deps.unattendedSettings?.assertStart({ recipe_id, dish_id: named_dish_id ?? null, config_overlay: overlay });
  const missed_policy = optionalMissedPolicy(body.missed_policy);
  let finalCronExpression = cron_expression;
  let run_at: number | undefined;
  if (mode === 'one_shot') {
    if (body.working_day_closed_dates !== undefined || body.working_day_calendar !== undefined
      || (finalCronExpression && isWorkingDayCron(finalCronExpression)))
      throw new RpcError('bad_request', 'Closed dates and working days require a recurring schedule.', 400);
    if (typeof body.run_at !== 'number' || !Number.isFinite(body.run_at) || body.run_at <= 0) {
      throw new RpcError('bad_request', 'run_at must be a positive Unix-ms timestamp for one_shot schedules', 400);
    }
    run_at = Math.trunc(body.run_at);
    finalCronExpression = finalCronExpression && finalCronExpression.trim().length > 0
      ? finalCronExpression
      : oneShotCronExpression(run_at, deps.serverTimeZone?.());
  } else {
    if (!finalCronExpression) {
      throw new RpcError('bad_request', 'cron_expression is required', 400);
    }
    const floor = deps.cronFloorMs ?? MIN_CRON_INTERVAL_MS;
    const validation = validateCronInterval(finalCronExpression, floor);
    if (!validation.valid) {
      throw new RpcError('invalid_cron', validation.error ?? 'Invalid cron', 400);
    }
  }

  const dates = readScheduleWorkingDayClosures(body.working_day_closed_dates, finalCronExpression);
  const calendar = resolveWorkingDayCalendar(deps.store, body.working_day_calendar, finalCronExpression);
  const now = deps.now?.() ?? Date.now();
  const timeZone = deps.serverTimeZone?.();
  const schedule: Schedule = {
    schedule_id: generateScheduleId(),
    recipe_id,
    publisher_id,
    ...(explicitMode || mode === 'one_shot' ? { mode } : {}),
    cron_expression: finalCronExpression,
    ...(run_at !== undefined ? { run_at } : {}),
    enabled,
    created_at: now,
    last_run_at: null,
    // D-269 — a NEW schedule records the zone it was authored against, so a
    // later change to the server's declared zone does not silently move an
    // existing schedule the owner already reasoned about. Absent-zone rows
    // (everything written before D-269) keep tracking the declared value.
    ...(timeZone !== undefined ? { time_zone: timeZone } : {}),
    ...(dates ? { working_day_closed_dates: dates } : {}),
    ...(calendar ? { working_day_calendar: calendar } : {}),
    ...(isWorkingDayCron(finalCronExpression) ? { recurrence_effective_at: Math.floor(now / 60_000) * 60_000 } : {}),
    next_run_at: mode === 'one_shot' ? run_at!
      : nextScheduleMatch({ cron_expression: finalCronExpression, working_day_closed_dates: dates,
        working_day_calendar: calendar }, now + 60_000, timeZone),
    last_status: null,
    last_error: null,
    instance_id: deps.instanceId,
    ...(mailboxSync ? { mailbox_sync: mailboxSync } : {}),
    ...(missed_policy !== null ? { missed_policy } : {}),
    ...(named_dish_id !== undefined ? { dish_id: named_dish_id } : {}),
  };

  // Phase B admission check. Schedules are user-class — a gate at
  // `writes_blocked` rejects new schedules so the quota doesn't
  // overflow (no cascade can reclaim here; user deletes old ones).
  if (deps.gate) {
    const check = deps.gate.canWrite(estimateSize(schedule));
    if (!check.ok) {
      if (deps.auditLog) {
        void deps.auditLog.logActivity({
          activity_id: '',
          timestamp: now,
          action: 'quota_exceeded',
          target: 'schedules',
          detail: check.reason ?? 'storage_pressure',
        }).catch(() => { /* best-effort */ });
      }
      throw new RpcError(
        check.reason === 'writes_blocked' ? 'storage_pressure' : check.reason ?? 'storage_pressure',
        `schedule creation rejected: ${check.reason}`,
        507,
      );
    }
  }

  if (options.check) return { schedule };
  // Post-admission, so a GATE rejection never makes a dish.
  let webhook_doors: DishWebhookDoorChange[] | undefined;
  if (named_dish_id === undefined && deps.mainDish !== undefined) {
    const main = deps.mainDish({ recipe_id, publisher_id, config_overlay: overlay });
    schedule.dish_id = main.dish.dish_id;
    // D-209 — a main dish made here can move the recipe's webhook door.
    webhook_doors = main.webhook_doors;
  }

  deps.store.set(schedule);
  emitSchedule(deps.eventBus, 'updated');
  return { schedule, ...(webhook_doors !== undefined ? { webhook_doors } : {}) };
};

// Preview and write use the stored exclusions, working-day calendar and
// server zone. Listed schedules hide the underlying pause and skip state.
const nextAfterSwitch = (deps: ScheduleHandlerDeps, timing: Schedule, now: number, zone?: string) =>
  timing.mode === 'one_shot' ? timing.run_at ?? timing.next_run_at : nextRecurringRun(deps.store, timing, now, zone);

export const previewScheduleResume = (deps: ScheduleHandlerDeps, id: string): number | null => {
  const current = deps.store.get(id);
  if (!current) throw new RpcError('conflict', 'The schedule changed. Review the dish again.', 409);
  const now = deps.now?.() ?? Date.now();
  const timing = current.pause_until_at !== undefined && current.pause_until_at > now
    ? { ...current, pause_until_at: now } : current;
  return nextAfterSwitch(deps, timing, now, scheduleCronZone(current, deps.serverTimeZone?.()));
};

export const updateSchedule = (
  deps: ScheduleHandlerDeps,
  schedule_id: string,
  body: {
    cron_expression?: unknown;
    expected_cron_expression?: unknown;
    working_day_closed_dates?: unknown;
    working_day_calendar?: unknown;
    enabled?: unknown;
    config_overlay?: unknown;
    missed_policy?: unknown;
    mailbox_sync?: unknown;
    dish_id?: unknown;
  },
): { schedule: Schedule } => {
  const existing = deps.store.get(schedule_id);
  if (!existing) {
    throw new RpcError('not_found', `Schedule '${schedule_id}' not found`, 404);
  }
  // D-319 — settings belong to the schedule's dish.
  if (body.config_overlay !== undefined) {
    throw new RpcError('bad_request', 'A schedule has no settings of its own — change its dish’s settings', 400);
  }
  if (body.dish_id !== undefined
    && (typeof body.dish_id !== 'string' || body.dish_id.length === 0)) {
    throw new RpcError('bad_request', 'dish_id must be a non-empty string', 400);
  }
  if (typeof body.dish_id === 'string') requireDishBindsRecipe(deps, body.dish_id, existing.recipe_id);

  const missed_policy = optionalMissedPolicy(body.missed_policy);
  const mailboxSync = body.mailbox_sync === undefined ? existing.mailbox_sync
    : readScheduleMailboxSyncRequirement(body.mailbox_sync, existing.mode, deps.mailboxSync) ?? undefined;
  // Retrying a settings-only save after a lost reply must not invalidate a
  // review of the already-saved configuration.
  if (body.mailbox_sync !== undefined && body.enabled === undefined && body.cron_expression === undefined
    && body.missed_policy === undefined && body.dish_id === undefined && body.working_day_closed_dates === undefined
    && body.working_day_calendar === undefined
    && mailboxSync?.slug === existing.mailbox_sync?.slug
    && mailboxSync?.incarnation === existing.mailbox_sync?.incarnation
    && mailboxSync?.max_age_minutes === existing.mailbox_sync?.max_age_minutes) {
    return { schedule: existing };
  }
  if (body.mailbox_sync !== undefined && deps.preapprovalStatus?.(schedule_id)?.preapproval) {
    throw new RpcError('conflict', 'Remove the next run’s approval before changing its mailbox requirement.', 409);
  }
  const cron_expression = typeof body.cron_expression === 'string' ? body.cron_expression : existing.cron_expression;
  const enabled = typeof body.enabled === 'boolean' ? body.enabled : existing.enabled;
  const now = deps.now?.() ?? Date.now();
  const endsTimedPause = typeof body.enabled === 'boolean'
    && existing.pause_until_at !== undefined && existing.pause_until_at > now;
  // Switched on, or moved to another dish while on: armed for that dish.
  if (enabled && (!existing.enabled || endsTimedPause || typeof body.dish_id === 'string')) {
    deps.unattendedSettings?.assertStart({
      recipe_id: existing.recipe_id,
      dish_id: typeof body.dish_id === 'string' ? body.dish_id : existing.dish_id ?? null,
    });
  }
  if (existing.mode === 'one_shot' && (body.cron_expression !== undefined || body.working_day_closed_dates !== undefined
    || body.working_day_calendar !== undefined)) {
    throw new RpcError('bad_request', 'one_shot schedules cannot update cron_expression or closed dates', 400);
  }
  if (body.expected_cron_expression !== undefined && body.expected_cron_expression !== existing.cron_expression) {
    throw new RpcError('conflict', 'This schedule changed. Reload it before saving new times.', 409);
  }
  const candidate = { ...existing, cron_expression, ...closuresAt(deps, cron_expression, existing, body) };
  const timingChanged = hasNewTiming(existing, candidate);
  // The change would cancel the approval, and the schedule it holds would stay off.
  if (timingChanged && deps.preapprovalStatus?.(schedule_id)?.preapproval) {
    throw new RpcError('conflict', 'Remove the next run’s approval before changing when this schedule runs.', 409);
  }

  if (cron_expression !== existing.cron_expression) {
    const floor = deps.cronFloorMs ?? MIN_CRON_INTERVAL_MS;
    const validation = validateCronInterval(cron_expression, floor);
    if (!validation.valid) {
      throw new RpcError('invalid_cron', validation.error ?? 'Invalid cron', 400);
    }
  }

  // D-215 — a retained terminal one-shot is the owner's retry handle. Turning
  // it back on must make it eligible to fire again; merely flipping `enabled`
  // leaves `last_run_at` populated, and the scheduler immediately disables it
  // again without dispatching. Keep this transition narrow so pausing and
  // resuming a not-yet-fired one-shot does not erase any evidence.
  const rearmingOneShot = existing.mode === 'one_shot'
    && !existing.enabled
    && enabled
    && existing.last_run_at !== null
    && (existing.last_status === 'error' || existing.last_status === 'skipped');
  // D-268 — RE-ARMING RESETS THE FAILURE COUNTER, AND WITHOUT THIS THE FEATURE
  // READS AS BROKEN. A schedule disarmed at five consecutive failures comes back
  // still holding five, so the very next failure — including a single transient
  // blip — disarms it again immediately, and the owner's re-arm looks like it
  // did nothing. Scoped to the OFF → ON transition so an ordinary edit of a
  // still-failing schedule does not silently clear the evidence.
  //
  // 🔑 The sibling already does this: `AutoRunScheduler.resetCircuit` "zeros the
  // failure counter, clears the disabled flag". The cron path simply had no
  // counter to zero until now.
  // ⛔ BOTH DIRECTIONS, AND THAT IS WHAT MAKES THE STATE READABLE. Clearing only
  // on re-arm would leave a manually PAUSED failing schedule holding a non-zero
  // counter, and the surface cannot then tell "the owner paused this" from "the
  // server disarmed this" — which are the two facts D-268 exists to separate.
  // With both directions cleared, `!enabled && consecutive_failures > 0` means
  // exactly one thing: the server stopped it.
  const ownerToggledArm = typeof body.enabled === 'boolean' && (enabled !== existing.enabled || endsTimedPause);
  const pause_until_at = endsTimedPause ? now : existing.pause_until_at;
  const zone = scheduleCronZone(existing, deps.serverTimeZone?.());
  const timing = timingChanged ? applyNewTiming(deps.store, existing, { ...candidate, pause_until_at }, now, zone)
    : { ...candidate, pause_until_at };
  const updated: Schedule = {
    ...timing,
    enabled,
    ...(endsTimedPause ? { pause_until_at, pause_revision: undefined } : {}),
    ...(body.mailbox_sync !== undefined ? { mailbox_sync: mailboxSync } : {}),
    ...(ownerToggledArm ? { consecutive_failures: 0 } : {}),
    ...(missed_policy !== null ? { missed_policy } : {}),
    ...(typeof body.dish_id === 'string' ? { dish_id: body.dish_id } : {}),
    next_run_at: nextAfterSwitch(deps, timing, now, zone),
    ...(rearmingOneShot
      ? { last_run_at: null, last_status: null, last_error: null }
      : {}),
  };

  // Updates are usually ≤ existing size, but explicitly check the net
  // delta so a user expanding a field that bloats the row still gets
  // rejected at writes_blocked.
  if (deps.gate) {
    const prevSize = estimateSize(existing);
    // The minute new times count from is Recued's own note, not something the user made longer.
    const newSize = estimateSize({ ...updated, recurrence_effective_at: existing.recurrence_effective_at });
    const projected = Math.max(0, newSize - prevSize);
    if (projected > 0) {
      const check = deps.gate.canWrite(projected);
      if (!check.ok) {
        if (deps.auditLog) {
          void deps.auditLog.logActivity({
            activity_id: '',
            timestamp: now,
            action: 'quota_exceeded',
            target: 'schedules',
            detail: check.reason ?? 'storage_pressure',
          }).catch(() => { /* best-effort */ });
        }
        throw new RpcError(
          check.reason === 'writes_blocked' ? 'storage_pressure' : check.reason ?? 'storage_pressure',
          notSaved(check.reason),
          507,
        );
      }
    }
  }

  deps.store.set(updated);
  emitSchedule(deps.eventBus, 'updated');
  return { schedule: updated };
};

/** D-266 — the one-per-wake missed-run card.
 *
 *  🔑 A RECOMPUTED READ, NOT A STORED ASK. Every call rebuilds the
 *  report from live schedule rows, so there is nothing to expire,
 *  nothing to keep in step with the schedules, and no way for the card
 *  to claim a miss the world has since resolved. The one thing that IS
 *  durable is the owner's ANSWER (`missed_answer`) — because a
 *  decision, unlike a derivation, cannot be recomputed.
 *
 *  `recipe_name` is best-effort: absent when the recipe store is not
 *  wired or the recipe is gone, in which case the card shows the id. */
/** ⛔ NARROWED, NOT `ScheduleHandlerDeps`. The missed-run pair is also
 *  called from the scheduler boot (D-266's ask answer), which holds a
 *  schedule store and an event bus and none of the rpc slice's other
 *  deps. Taking the wide type there forced a cast, and a cast is exactly
 *  where "this function later reads `instanceId`" becomes a runtime
 *  failure with no red. Declaring what is actually read makes that a
 *  compile error at both call sites instead. */
export type MissedRunDeps = Pick<ScheduleHandlerDeps, 'store' | 'now' | 'recipeStore' | 'serverTimeZone'>;
export type AnswerMissedDeps = Pick<ScheduleHandlerDeps, 'store' | 'now' | 'eventBus' | 'serverTimeZone'>;

export const missedRuns = (
  deps: MissedRunDeps,
): ServerMissedRunReport => {
  const now = deps.now?.() ?? Date.now();
  const report = buildMissedRunReport(deps.store.list(), now, deps.serverTimeZone?.());
  return {
    outage_from: report.outage_from,
    outage_to: report.outage_to,
    entries: report.entries.map((entry) => {
      const name = deps.recipeStore?.get(entry.recipe_id)?.metadata?.name;
      return {
        recipe_id: entry.recipe_id,
        ...(entry.dish_id !== undefined ? { dish_id: entry.dish_id } : {}),
        ...(typeof name === 'string' && name.length > 0 ? { recipe_name: name } : {}),
        schedule_ids: entry.schedule_ids,
        missed_cycles: entry.missed_cycles,
        ...(entry.missed_cycles_capped ? { missed_cycles_capped: true } : {}),
        last_run_at: entry.last_run_at,
      };
    }),
  };
};

/** D-266 — answer the card.
 *
 *  ⛔ `run` GRANTS ONE CATCH-UP PER DISH (D-319 — per recipe before), NOT
 *  ONE PER SCHEDULE AND NOT ONE PER MISSED CYCLE. A brief supersedes a
 *  brief: only the most-recently-run schedule of each dish is granted, and
 *  that dish's other waiting schedules are recorded skipped in the same
 *  breath. Two dishes of one recipe run with different settings, so each
 *  catches up. The missed COUNT stays in the card for as long as the card
 *  stands, because it is the record of the outage, not an offer of
 *  that many runs.
 *
 *  ⚠ The grant is not a dispatch. The scheduler fires it on its next
 *  tick (≤ one minute), through exactly the path an automatic
 *  catch-up takes — so the audit row carries `trigger_source:
 *  'backfill'` and the missed-cycle metadata, which a run dispatched
 *  from here would have lost.
 *
 *  `recipe_ids` answers every dish of those recipes, `dish_ids` those dishes;
 *  omitting both answers every entry: that is what the card's
 *  [Run them] / [Skip them] send. Ids naming nothing outstanding are
 *  ignored rather than rejected — the report is recomputed, so a
 *  client answering a card that a regular cycle resolved a second
 *  earlier is racing normally, not sending a bad request. */
export const answerMissed = (
  deps: AnswerMissedDeps,
  body: { answer?: unknown; recipe_ids?: unknown; dish_ids?: unknown },
): { ran: string[]; skipped: string[] } => {
  const answer = body.answer;
  if (answer !== 'run' && answer !== 'skip') {
    throw new RpcError('bad_request', "answer must be 'run' or 'skip'", 400);
  }
  for (const field of ['recipe_ids', 'dish_ids'] as const) {
    const ids = body[field];
    if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))) {
      throw new RpcError('bad_request', `${field} must be an array of strings`, 400);
    }
  }
  const wantedRecipes = body.recipe_ids as string[] | undefined;
  const wantedDishes = body.dish_ids as string[] | undefined;
  const wanted = (entry: { recipe_id: string; dish_id?: string }): boolean =>
    (wantedRecipes === undefined && wantedDishes === undefined)
    || wantedRecipes?.includes(entry.recipe_id) === true
    || (entry.dish_id !== undefined && wantedDishes?.includes(entry.dish_id) === true);
  const now = deps.now?.() ?? Date.now();
  const report = buildMissedRunReport(deps.store.list(), now, deps.serverTimeZone?.());

  // ⛔ FLOOR THE ANSWER TO ITS MINUTE, OR IT OUTLIVES THE FIRE IT
  // AUTHORISES. The scheduler stamps a catch-up's `last_run_at` with
  // the TICK MINUTE, not the wall clock, so an answer taken at 12:00:37
  // would still read `at > last_run_at` (12:00:00) after its own fire —
  // live, and good for another catch-up on the next qualifying tick.
  // Flooring makes "spent" exact: any fire landing in the answer's
  // minute or later consumes it. The two halves each looked right on
  // their own; only the PAIR was wrong.
  const answeredAt = now - (now % 60_000);

  const ran: string[] = [];
  const skipped: string[] = [];
  for (const entry of report.entries) {
    if (!wanted(entry)) continue;
    for (const schedule_id of entry.schedule_ids) {
      const runsThisOne = answer === 'run' && schedule_id === entry.run_schedule_id;
      if (runsThisOne) {
        deps.store.updateRun(schedule_id, {
          missed_answer: { at: answeredAt, answer: 'run' },
        });
        ran.push(schedule_id);
      } else {
        // ⛔ EVERY schedule the answer touched records it, INCLUDING the
        // siblings superseded by a `'run'`. Without the answer on the
        // row, `resolveMissedAction` still reads the miss as
        // outstanding — a skip moves no timestamp on purpose — so the
        // ask the owner just answered is raised again on the next tick,
        // and again, forever. `last_status` alone is a display fact;
        // the decision has to be somewhere the DECISION reads.
        deps.store.updateRun(schedule_id, {
          missed_answer: { at: answeredAt, answer: 'skip' },
          last_status: 'skipped',
          last_error: answer === 'run'
            ? 'Superseded by the newer missed run of this dish.'
            : 'Missed run skipped — you chose not to run it.',
        });
        skipped.push(schedule_id);
      }
    }
  }
  if (ran.length > 0 || skipped.length > 0) emitSchedule(deps.eventBus, 'updated');
  return { ran, skipped };
};

export const deleteSchedule = (
  deps: ScheduleHandlerDeps,
  schedule_id: string,
): { deleted: true } => {
  // D-215 slice 1 — `retireSchedule`, shared with the scheduler's one-shot
  // success path. D-319 — the schedule's dish stays.
  if (!retireSchedule(deps, schedule_id)) {
    throw new RpcError('not_found', `Schedule '${schedule_id}' not found`, 404);
  }
  emitSchedule(deps.eventBus, 'updated');
  return { deleted: true };
};

// ────────────────────────────────────────────────────────────────
// Handler slice — composeHandlers factory
// ────────────────────────────────────────────────────────────────

export type ScheduleMethods =
  | 'schedules.local_writes.review' | 'schedules.local_writes.authorize' | 'schedules.local_writes.revoke'
  | 'schedules.ai_calls.get' | 'schedules.ai_calls.set_limit'
  | 'schedules.list'
  | 'schedules.create'
  | 'schedules.working_days.preview'
  | 'schedules.timing.preview'
  | 'schedules.closure_calendars.review'
  | 'schedules.closure_calendars.save'
  | 'schedules.update'
  | 'schedules.reschedule'
  | 'schedules.skip.preview' | 'schedules.skip.change'
  | 'schedules.pause.preview' | 'schedules.pause.change'
  | 'schedules.delete'
  | 'schedules.missed'
  | 'schedules.answerMissed';

export const makeScheduleHandlers = (
  deps: ScheduleHandlerDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ScheduleMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const local = (client: WsClient) => {
    const actor = deps.localAutomationOwner?.(client);
    if (!actor || !deps.localAutomation) throw new RpcError('forbidden', 'Review scheduled local writes in your paired owner webclient.', 403);
    return { actor, service: deps.localAutomation };
  };
  const aiCalls = (client: WsClient, id: unknown) => {
    if (!deps.localAutomationOwner?.(client)) {
      throw new RpcError('forbidden', 'Manage scheduled AI call limits in your paired owner webclient.', 403);
    }
    if (!deps.store.aiCalls) throw new RpcError('not_ready', 'Scheduled AI call limits are unavailable.', 503);
    if (typeof id !== 'string' || !id.trim()) throw new RpcError('bad_request', 'schedule_id is required', 400);
    return deps.store.aiCalls;
  };
  const validLimit = (limit: unknown): boolean =>
    limit === null || (typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0);
  const requireMailboxSyncOwner = (client: WsClient): void => {
    if (!deps.localAutomationOwner?.(client)) {
      throw new RpcError('forbidden', 'Set mailbox sync requirements in your paired owner webclient.', 403);
    }
  };
  const requireScheduleTimingOwner = (client: WsClient): void => {
    if (!deps.localAutomationOwner?.(client)) throw new RpcError('forbidden', 'Use your paired owner webclient to change scheduled occurrences.', 403);
  };
  return {
    methods: [
      'schedules.list', 'schedules.create', 'schedules.update', 'schedules.reschedule', 'schedules.delete',
      'schedules.skip.preview', 'schedules.skip.change', 'schedules.working_days.preview', 'schedules.timing.preview',
      'schedules.closure_calendars.review', 'schedules.closure_calendars.save',
      'schedules.pause.preview', 'schedules.pause.change',
      'schedules.missed', 'schedules.answerMissed',
      'schedules.ai_calls.get', 'schedules.ai_calls.set_limit',
      'schedules.local_writes.review', 'schedules.local_writes.authorize', 'schedules.local_writes.revoke',
    ],
    handlers: {
      'schedules.ai_calls.get': async (args, client) => aiCalls(client, args?.schedule_id).get(args.schedule_id),
      'schedules.ai_calls.set_limit': async (args, client) => {
        const budget = aiCalls(client, args?.schedule_id);
        if (!validLimit(args.limit) || !validLimit(args.expected_limit)) {
          throw new RpcError('bad_request', 'Use a positive whole number of calls or leave the limit empty.', 400);
        }
        const result = budget.setLimit(args.schedule_id, args.limit, args.expected_limit);
        emitSchedule(deps.eventBus, 'updated');
        return result;
      },
      'schedules.local_writes.review': async (args, client) => {
        const { actor, service } = local(client); return service.review(args.schedule_id, actor);
      },
      'schedules.local_writes.authorize': async (args, client) => {
        const { actor, service } = local(client); return service.authorize(args.schedule_id, args.review_id, actor);
      },
      'schedules.local_writes.revoke': async (args, client) => {
        const { service } = local(client); service.revoke(args.schedule_id); return { revoked: true as const };
      },
      'schedules.list': async (args, client) => ({
        ...listSchedules(deps, args as { recipe_id?: string }),
        ...(deps.localAutomationOwner?.(client) ? { timing_edit_available: true as const,
          ...(deps.store.workingDayCalendars ? { working_day_calendars: deps.store.workingDayCalendars.list() } : {}) } : {}),
      }),
      'schedules.create': async (args, client) => {
        if (args.mailbox_sync !== undefined) requireMailboxSyncOwner(client);
        if (args.working_day_calendar !== undefined) requireScheduleTimingOwner(client);
        return createSchedule(deps, args);
      },
      'schedules.missed': async () => missedRuns(deps),
      'schedules.answerMissed': async (args) => answerMissed(deps, args),
      'schedules.reschedule': async (args) => rescheduleOneShot(deps, args),
      'schedules.closure_calendars.review': async (args, client) => {
        requireScheduleTimingOwner(client);
        return reviewWorkingDayCalendar(deps, args);
      },
      'schedules.closure_calendars.save': async (args, client) => {
        requireScheduleTimingOwner(client);
        return saveWorkingDayCalendar(deps, args);
      },
      'schedules.working_days.preview': async (args, client) => {
        requireScheduleTimingOwner(client);
        return previewWorkingDaySchedule(deps, args);
      },
      'schedules.timing.preview': async (args, client) => {
        requireScheduleTimingOwner(client);
        return previewScheduleTiming(deps, args);
      },
      'schedules.skip.preview': async (args, client) => {
        requireScheduleTimingOwner(client);
        return previewScheduleSkip(deps, args);
      },
      'schedules.skip.change': async (args, client) => {
        requireScheduleTimingOwner(client);
        return changeScheduleSkip(deps, args);
      },
      'schedules.pause.preview': async (args, client) => {
        requireScheduleTimingOwner(client);
        return previewSchedulePause(deps, args);
      },
      'schedules.pause.change': async (args, client) => {
        requireScheduleTimingOwner(client);
        return changeSchedulePause(deps, args);
      },
      'schedules.update': async (args, client) => {
        if (args.mailbox_sync !== undefined) requireMailboxSyncOwner(client);
        if (args.working_day_calendar !== undefined) requireScheduleTimingOwner(client);
        if (!args.schedule_id || typeof args.schedule_id !== 'string') {
          throw new RpcError('bad_request', 'schedule_id is required', 400);
        }
        // The page puts this row in its list, so it is the list's: its pause, its skip, and what became of a held run.
        return { schedule: scheduleWithConfig(deps, updateSchedule(deps, args.schedule_id, args).schedule, deps.now?.() ?? Date.now()) };
      },
      'schedules.delete': async (args) => {
        if (!args.schedule_id || typeof args.schedule_id !== 'string') {
          throw new RpcError('bad_request', 'schedule_id is required', 400);
        }
        return deleteSchedule(deps, args.schedule_id);
      },
    },
  };
};
