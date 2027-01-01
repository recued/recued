import { createHash, createHmac, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { isPromptModelIssue, isPromptScheduleModel, type ChatModelHint, type ChatModelRoutingLayer, type ChatModelSourceId, type PromptScheduleModel } from '@recued/contracts';
import { RpcError, readReminderEventReference, type CalendarFollowUpPromptAnchor, type CalendarFollowUpPromptIssue,
  type PromptSchedule, type PromptScheduleInput,
  type PromptScheduleTarget, type PromptScheduleUpdate, type ScheduledPromptOrigin,
  type ChatTurnAcceptance, type ChatQueuedTurnStatus } from '@recued/contracts';
import { nextCronMatch } from '@recued/scheduler';
import { encodeChatContentForStorage, decodeChatContentFromStorage,
  type ChatKeyProvider, type ChatStore } from './storage/chat-store.js';
import type { ChatTurnQueue } from './chat-turn-queue.js';
import type { ChatOrchestrator, ChatBroadcastEmitter, BroadcastChatEvent, ChatTurnInput } from './chat-orchestrator.js';
import { readPromptRunOutcome, readPromptScheduleOutcome, promptScheduleWorkStamp, scheduleTurnSql } from './prompt-schedule-outcome.js';
import { ensureHeldResultSchema } from './storage/chat-held-result-store.js';
import { resolvePromptScheduleTiming, previewPromptScheduleTiming } from './prompt-schedule-timing.js';
import { createPromptScheduleHealthStore, currentPromptQueueIssue, type PromptScheduleQueueFailure, type PromptScheduleFailureNotice, type PromptScheduleFailureSignal } from './prompt-schedule-health.js';
import { readPromptScheduleFailedAction } from './prompt-schedule-failed-action.js';
import { ensurePromptScheduleDoneTables, promptScheduleTellsRun } from './prompt-schedule-done.js';
import { createPromptScheduleSkipClock } from './prompt-schedule-skip.js';
import { createPromptScheduleBulk, type PromptScheduleMutationHooks } from './prompt-schedule-bulk.js';
import { createPromptSchedulePause } from './prompt-schedule-pause.js';
import { createPromptScheduleRuns } from './prompt-schedule-runs.js';
import type { CalendarReminderReader } from './reminders/calendar-event-reminders.js';

/** D-338 slice 3 — what the feature that owns a schedule may do that the screens and tools may not:
 *  see it in a list, and change it. */
export interface PromptScheduleOwnerAccess {
  readonly managed?: boolean;
}
/** 2026-12-01 — how many occurrences a missed recurring clock moves past in one tick (`currentOccurrence`): a daily one
 *  missed four years, or an hourly one two months. */
const CATCH_UP_STEPS = 1500;
// 2026-12-05 (the owner: "lets continue on the still to do items") — where it is changed now: the streams took the Agenda
//   over when the server started (D-340 §3.6), and Settings' Agenda card only points to Today. And the notes (§12).
const MANAGED_REFUSAL = 'This schedule belongs to your daily or weekly stream. Its AI suggestions are changed in the stream\'s settings on Today, where you can also add your own notes for them.';

/** D-338 — what a feature that owns schedules says of one run before it starts: run it, or skip it
 *  because there is nothing to do (the Agenda's suggestions on a day with nothing on). A gate that
 *  throws runs it, as before there were gates. */
export type PromptScheduleRunGate = (schedule: PromptSchedule, due_at: number) => Promise<'run' | 'skip'> | 'run' | 'skip';

type Row = { schedule_id: string; session_id: string; revision: number; enabled: number;
  next_run_at: number | null; payload: string; creation_hash: string };
type Occurrence = { occurrence_id: string; schedule_id: string; session_id: string;
  revision: number; due_at: number; turn_id: string | null; payload: string };
type CalendarRunState = CalendarFollowUpPromptIssue | 'started';
const eventRunTime = (endAt: number | undefined, minutes: number): number | undefined => {
  if (endAt === undefined) return undefined;
  const at = endAt + minutes * 60_000;
  return Number.isSafeInteger(at) && Number.isFinite(new Date(at).getTime()) ? at : undefined;
};
const calendarIssue = (issue: CalendarFollowUpPromptIssue): string =>
  issue === 'event_cancelled' ? 'This event was cancelled.'
    : issue === 'event_changed' ? 'This event no longer has a supported end time.'
    : 'Recued could not verify this event. Check its calendar and try again.';
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad('Expected an object.');
  return value as Record<string, unknown>;
};
const text = (value: unknown, name: string, max: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) return bad(`${name} must contain 1–${max} characters.`);
  return value.trim();
};
const hash = (value: string): string => createHash('sha256').update(value).digest('hex');

/** D-344 — a slot's current speed, read as a turn starts. The saved choice owns the pin. */
export type ModelPrefFor = (source_id: ChatModelSourceId) => { current: ChatModelRoutingLayer; model_hint?: ChatModelHint };
/** The model a scheduled prompt or a goal (D-419) was given, as Chat's picker sends one; none is Chat's own default. A slot
 *  stays pinned after it is removed: the default resolver can drop a stale pin, which could spend from another account. */
export const chosenModelPref = (chosen: PromptScheduleModel | undefined, prefFor: ModelPrefFor | undefined): ChatTurnInput['model_pref'] =>
  (chosen === undefined ? undefined
    : chosen === 'account_pool' ? { current: 'byok', model_hint: 'fast' }
      : { ...(prefFor?.(chosen) ?? { current: chosen === 'free_pool' ? 'free_pool' as const : 'byok' as const }), source_id: chosen });

/** Uses the existing chat queue and cron clock. No second agent or execution store. */
export const createPromptSchedules = (deps: {
  db: Database.Database; store: ChatStore; queue: ChatTurnQueue;
  instanceId: string;
  runTurn: ChatOrchestrator['runTurn']; getKey?: ChatKeyProvider | undefined;
  broadcast?: ChatBroadcastEmitter | undefined; now?: () => number;
  recordChange?: (action: string, id: string, revision: number) => void;
  readPlans: (session: string, turn: string) => Promise<ReadonlyArray<import('@recued/contracts').ChatPlanRecord>>;
  hasAccountPool?: () => boolean;
  modelPrefFor?: ModelPrefFor;
  /** An installed recipe's name (`recipeToolTitle`), for the notice of an action that failed. */
  recipeTitle?: (recipe_ref: string) => string | undefined;
}) => {
  const { db, store, queue } = deps;
  const now = deps.now ?? Date.now;
  // The turns a run carried its conversation on in (D-337 slice F), which a schedule's waiting
  // approvals and work count as its own (`scheduleTurnSql`).
  ensureHeldResultSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_prompt_schedules (
      schedule_id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, enabled INTEGER NOT NULL, next_run_at INTEGER, payload TEXT NOT NULL, creation_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_prompt_schedules_due ON chat_prompt_schedules(enabled, next_run_at);
    CREATE TABLE IF NOT EXISTS chat_prompt_calendar_follow_up (
      schedule_id TEXT PRIMARY KEY REFERENCES chat_prompt_schedules(schedule_id) ON DELETE CASCADE,
      event_key TEXT NOT NULL,
      state TEXT CHECK(state IN ('unconfirmed', 'event_cancelled', 'event_changed', 'started'))
    );
    CREATE INDEX IF NOT EXISTS chat_prompt_calendar_follow_up_event ON chat_prompt_calendar_follow_up(event_key);
    CREATE TABLE IF NOT EXISTS chat_prompt_occurrences (
      occurrence_id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL,
      session_id TEXT NOT NULL REFERENCES chat_sessions(session_id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, due_at INTEGER NOT NULL, turn_id TEXT, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_prompt_occurrences_schedule ON chat_prompt_occurrences(schedule_id, due_at);
    -- Whether a turn is one of a schedule's runs, or carries one on (scheduleTurnSql), is looked up by
    -- the turn: a schedule keeps all its runs, and scanning a year of a recurring one's took over a second.
    CREATE INDEX IF NOT EXISTS chat_prompt_occurrences_turn ON chat_prompt_occurrences(turn_id);
    CREATE TABLE IF NOT EXISTS chat_prompt_schedule_tombstones (schedule_id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS chat_prompt_delete BEFORE DELETE ON chat_prompt_schedules BEGIN
      INSERT OR IGNORE INTO chat_prompt_schedule_tombstones VALUES (OLD.schedule_id);
      UPDATE chat_queue_revisions SET revision=revision+1 WHERE session_id=OLD.session_id AND EXISTS
        (SELECT 1 FROM chat_prompt_occurrences o JOIN chat_turn_queue q ON q.turn_id=o.turn_id
          WHERE o.schedule_id=OLD.schedule_id AND q.status='queued');
      UPDATE chat_turn_queue SET status='cancelled' WHERE status='queued' AND turn_id IN
        (SELECT turn_id FROM chat_prompt_occurrences WHERE schedule_id=OLD.schedule_id);
    END;
  `);
  let calendar: CalendarReminderReader | undefined;
  const calendarState = db.prepare('SELECT state FROM chat_prompt_calendar_follow_up WHERE schedule_id=?');
  const setCalendarState = db.prepare('UPDATE chat_prompt_calendar_follow_up SET state=? WHERE schedule_id=?');
  const calendarStateOf = (id: string): CalendarRunState | null => {
    const stored = calendarState.get(id) as { state: CalendarRunState | null } | undefined;
    return stored?.state ?? null;
  };
  const calendarRun = async (anchor: CalendarFollowUpPromptAnchor, active?: () => boolean):
  Promise<{ at: number; startAt: number; title?: string } | { issue: CalendarFollowUpPromptIssue }> => {
    const timing = await calendar?.verify(anchor.event, active).catch(() => null);
    if (!timing) return { issue: 'unconfirmed' };
    if ('issue' in timing) return timing;
    const at = eventRunTime(timing.endAt, anchor.minutes_after_end);
    return at === undefined ? { issue: 'event_changed' } : { at, startAt: timing.startAt, title: timing.title };
  };
  const health = createPromptScheduleHealthStore(db);
  const skipClock = createPromptScheduleSkipClock(db, now);
  ensurePromptScheduleDoneTables(db);
  // Set by each owner once it is composed; the clock asks before it queues an owned run.
  const runGates = new Map<string, PromptScheduleRunGate>();
  // D-338 slice 2 — notify only for runs due once notifying was turned on, so turning it on never
  // sends an answer from before.
  const watchDone = (id: string, on: boolean, since: number): void => {
    if (on) db.prepare('INSERT OR IGNORE INTO chat_prompt_done_watch (schedule_id, since) VALUES (?, ?)').run(id, since);
    else db.prepare('DELETE FROM chat_prompt_done_watch WHERE schedule_id=?').run(id);
  };
  const recordChange = (action: string, id: string, revision: number): void => {
    try { deps.recordChange?.(action, id, revision); } catch { /* Audit delivery is best effort, like chat metadata changes. */ }
  };
  const row = (id: string): Row | undefined => db.prepare('SELECT * FROM chat_prompt_schedules WHERE schedule_id=?').get(id) as Row | undefined;
  const decode = async <T>(payload: string, session: string, id: string): Promise<T> =>
    JSON.parse(await decodeChatContentFromStorage(payload, { session_id: session, message_id: id }, deps.getKey)) as T;
  const encode = (value: unknown, session: string, id: string): Promise<string> =>
    encodeChatContentForStorage(JSON.stringify(value), { session_id: session, message_id: id }, deps.getKey);
  /** D-341 slice B3 — what a scheduled prompt's standing pre-approval pins its prompt by: an HMAC of
   *  the text under the chat key (a plain digest where the chat has none), so the run's source, which
   *  commits and audit rows keep, carries no checkable fingerprint of what the owner wrote. */
  const promptVersionOf = async (prompt: string): Promise<string> => {
    const input = `d-341 prompt version\0${prompt}`;
    if (!deps.getKey) return hash(input);
    const key = await deps.getKey();
    if (!key) throw new Error('Chat vault is locked.');
    return createHmac('sha256', key).update(input).digest('hex');
  };
  const announce = (session: string): void => {
    try { deps.broadcast?.emit({ kind: 'chat.session_changed', session_id: session, field: 'queue', value: true }); }
    catch { /* A reload reads the authoritative row. */ }
  };
  const hasPending = (id: string, revision: number, except = ''): boolean => !!db.prepare(`SELECT 1
    FROM chat_prompt_occurrences o LEFT JOIN chat_turn_queue q ON q.turn_id=o.turn_id
    WHERE o.schedule_id=? AND o.occurrence_id<>? AND
      (q.status IN ('queued','running','cancelling') OR o.turn_id IS NULL AND o.revision=?) LIMIT 1`)
    .get(id, except, revision);
  const hasApprovals = (id: string): boolean => !!db.prepare(`SELECT 1 FROM chat_plans p
    WHERE p.status='proposed' AND ${scheduleTurnSql('p.session_id', 'p.turn_id')} LIMIT 1`).get({ schedule_id: id });
  const get = async (id: string): Promise<PromptSchedule> => {
    const found = db.prepare(`SELECT s.*, n.queue_revision, n.queue_due_at, n.queue_since_at, admitted.turn_id AS admitted_turn_id
      FROM chat_prompt_schedules s LEFT JOIN chat_prompt_schedule_notices n ON n.schedule_id=s.schedule_id
      LEFT JOIN chat_prompt_occurrences admitted ON admitted.occurrence_id=(s.schedule_id || ':' || s.revision || ':' || s.next_run_at)
      WHERE s.schedule_id=?`).get(id) as (Row & PromptScheduleQueueFailure) | undefined;
    if (!found) throw new RpcError('not_found', 'Scheduled prompt no longer exists.', 404);
    const saved = await decode<PromptSchedule>(found.payload, found.session_id, id);
    const latest = db.prepare(`SELECT o.occurrence_id, o.turn_id, o.due_at, o.revision, q.status FROM chat_prompt_occurrences o
      LEFT JOIN chat_turn_queue q ON q.turn_id=o.turn_id WHERE o.schedule_id=?
      ORDER BY ${saved.calendar_follow_up ? 'o.rowid DESC' : 'o.due_at DESC, o.rowid DESC'} LIMIT 1`)
      .get(id) as { occurrence_id: string; turn_id: string | null; due_at: number; revision: number; status: PromptSchedule['last_status'] } | undefined;
    const schedule: PromptSchedule = { ...saved, notify_on_done: saved.notify_on_done === true,
      model_source_id: saved.model_source_id ?? null,
      enabled: found.enabled === 1, revision: found.revision, next_run_at: found.next_run_at,
      ...(latest ? { last_run_at: latest.due_at, last_turn_id: latest.turn_id,
        last_status: latest.status ?? (latest.revision === found.revision ? 'queued' : 'cancelled') } : {}) };
    const outcome = await readPromptScheduleOutcome(db, schedule, deps.readPlans);
    const blocked = ['queued', 'running', 'cancelling', 'needs_approval'].includes(outcome.last_outcome?.status ?? '')
      || ['awaiting_execution', 'action_held'].includes(outcome.last_outcome?.reason ?? '');
    const admitted = found.admitted_turn_id ?? (latest?.occurrence_id === `${id}:${found.revision}:${found.next_run_at}` ? latest.turn_id : null);
    const calendarState = saved.calendar_follow_up ? calendarStateOf(id) : null;
    const calendarResume = saved.calendar_follow_up && !schedule.enabled && calendarState !== 'started'
      && calendarState !== 'event_cancelled' && !hasPending(id, found.revision);
    return { ...schedule, ...outcome, run_history_available: saved.managed_by === undefined ? true : undefined,
      bulk_control_available: saved.managed_by === undefined && !saved.calendar_follow_up ? true : undefined,
      timed_pause: pauseClock.view(schedule), skip_state: skipClock.view(schedule), scheduling_issue: currentPromptQueueIssue({ ...found, admitted_turn_id: admitted }), run_request_scope: deps.instanceId,
      run_now_available: saved.calendar_follow_up ? undefined : !blocked && !outcome.pending_approvals && !outcome.pending_work && !hasPending(id, found.revision),
      ...(saved.calendar_follow_up ? { calendar_resume_available: Boolean(calendarResume),
        calendar_issue: calendarState && calendarState !== 'started' ? calendarState : undefined } : {}) };
  };
  const runs = createPromptScheduleRuns({ db, get, decode, readPlans: deps.readPlans });
  type StoredRoute = { model_routing_layer: string | null; model_routing_source_id: string | null };
  const conversationChoice = (row: StoredRoute): PromptSchedule['chat_model_override'] =>
    row.model_routing_layer === null ? undefined : row.model_routing_layer === 'free_pool' ? 'free_pool'
      : row.model_routing_source_id === 'slot_1' || row.model_routing_source_id === 'slot_2' ? row.model_routing_source_id : 'automatic';
  const routingJoin = `FROM chat_prompt_schedules s
    LEFT JOIN chat_sessions c ON c.session_id=s.session_id AND c.model_routing_overridden=1`;
  /** Owner-only change preview, including managed prompts. Read the saved
   * title and choice without loading turn history, plans or tool results. */
  const modelRoutes = async () => {
    const rows = db.prepare(`SELECT s.schedule_id, s.session_id, s.payload, s.enabled,
      c.model_routing_layer, c.model_routing_source_id ${routingJoin} ORDER BY s.rowid DESC`)
      .all() as Array<StoredRoute & Pick<Row, 'schedule_id' | 'session_id' | 'payload' | 'enabled'>>;
    return Promise.all(rows.map(async row => {
      const { title, model_source_id } = await decode<PromptSchedule>(row.payload, row.session_id, row.schedule_id);
      return { title, enabled: row.enabled === 1, model_source_id, chat_model_override: conversationChoice(row) };
    }));
  };
  // A managed schedule is its owner's to show: every list but the owner's leaves it out.
  const list = async (session?: string, access: PromptScheduleOwnerAccess = {}): Promise<PromptSchedule[]> => {
    const ids = db.prepare(`SELECT s.schedule_id, c.model_routing_layer, c.model_routing_source_id
      ${routingJoin} ${session ? 'WHERE s.session_id=?' : ''} ORDER BY s.rowid DESC`)
      .all(...(session ? [session] : [])) as Array<StoredRoute & { schedule_id: string }>;
    const schedules = await Promise.all(ids.map(async r => {
      const schedule = await get(r.schedule_id);
      // Only the editor needs this read-time override. Never persist it in an occurrence.
      const override = conversationChoice(r);
      if (override) schedule.chat_model_override = override;
      return schedule;
    }));
    return access.managed ? schedules : schedules.filter(schedule => schedule.managed_by === undefined);
  };
  const validate = (raw: unknown, allowPast = false): PromptScheduleInput => {
    const args = object(raw);
    if (Object.keys(args).some(key => !['title', 'prompt', 'mode', 'time_zone', 'run_at', 'cron_expression', 'creation_id', 'notify_on_done', 'model_source_id'].includes(key))) return bad('Unknown scheduled prompt field.');
    const title = text(args.title, 'Title', 160), prompt = text(args.prompt, 'Prompt', 32000);
    const { title: _title, prompt: _prompt, creation_id: _creation, notify_on_done: notify, model_source_id: model, ...timing } = args;
    if (notify !== undefined && typeof notify !== 'boolean') return bad('Notify when done must be true or false.');
    // D-344 slice D — the model its runs use: a slot, the free pool, or `null` for the chat's default.
    if (model !== undefined && model !== null && !isPromptScheduleModel(model)) return bad('Model must be slot_1, slot_2, free_pool, account_pool or null.');
    return { title, prompt, ...resolvePromptScheduleTiming(timing, now(), allowPast).timing,
      ...(notify !== undefined ? { notify_on_done: notify } : {}),
      ...(isPromptScheduleModel(model) ? { model_source_id: model } : {}) };
  };
  const next = (input: PromptScheduleInput): number | null => input.mode === 'one_shot'
    ? Date.parse(input.run_at!) : nextCronMatch(input.cron_expression!.split(' '), Math.floor(now() / 60000) * 60000 + 60000, undefined, input.time_zone);
  const creationRemoved = db.prepare('SELECT 1 FROM chat_prompt_schedule_tombstones WHERE schedule_id=?');
  const creationKey = (creationId: string) => {
    text(creationId, 'Creation ID', 300);
    const id = `ps_${hash(creationId).slice(0, 32)}`;
    if (creationRemoved.get(id)) {
      throw new RpcError('conflict', 'This creation request was removed. Use a new creation ID for a new schedule.', 409);
    }
    return id;
  };
  type NewPrompt = Pick<PromptSchedule, 'title' | 'prompt' | 'mode' | 'time_zone' | 'run_at' | 'cron_expression'
    | 'notify_on_done' | 'model_source_id' | 'managed_by' | 'calendar_follow_up' | 'next_run_at'>;
  const persistNew = async (id: string, identity: string, check: boolean,
    resolve: () => NewPrompt | Promise<NewPrompt>): Promise<PromptSchedule | null> => {
    const found = row(id);
    const key = deps.getKey ? await deps.getKey() : undefined;
    if (deps.getKey && !key) throw new Error('Chat vault is locked.');
    const fingerprint = key ? createHmac('sha256', key).update(identity).digest('hex') : hash(identity);
    if (found) {
      if (found.creation_hash !== fingerprint) throw new RpcError('conflict', 'This creation ID already names another scheduled prompt.', 409);
      return get(id);
    }
    if ((db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedules').get() as { n: number }).n >= 200) return bad('At most 200 scheduled prompts can be saved.');
    if (check) return null;
    const session_id = `scheduled-${randomUUID()}`;
    const settings = await resolve();
    const made: PromptSchedule = { ...settings, schedule_id: id, session_id, revision: 1, enabled: true, created_at: now(),
      last_run_at: null, last_turn_id: null, last_status: null };
    const payload = await encode(made, session_id, id);
    const inserted = db.transaction(() => {
      if (creationRemoved.get(id)) throw new RpcError('conflict', 'This creation request was removed.', 409);
      if (row(id)) return false;
      if ((db.prepare('SELECT COUNT(*) AS n FROM chat_prompt_schedules').get() as { n: number }).n >= 200) return bad('At most 200 scheduled prompts can be saved.');
      store.createSession({ id: session_id, title: made.title });
      db.prepare('INSERT INTO chat_prompt_schedules VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, session_id, 1, 1, made.next_run_at, payload, fingerprint);
      if (made.calendar_follow_up) {
        db.prepare('INSERT INTO chat_prompt_calendar_follow_up(schedule_id,event_key) VALUES(?,?)')
          .run(id, hash(JSON.stringify(made.calendar_follow_up.event)));
      }
      watchDone(id, made.notify_on_done === true, made.created_at);
      return true;
    }).immediate();
    const committed = row(id)!;
    if (committed.creation_hash !== fingerprint) throw new RpcError('conflict', 'This creation ID already names another scheduled prompt.', 409);
    if (inserted) { recordChange('created', id, 1); announce(committed.session_id); }
    return get(id);
  };
  const create = async (raw: unknown, creationId: string, check = false,
    owner: { readonly managed_by?: 'agenda' } = {}): Promise<PromptSchedule | null> => {
    const id = creationKey(creationId);
    const input = validate(raw, !!row(id));
    const identity = JSON.stringify(owner.managed_by ? { ...input, managed_by: owner.managed_by } : input);
    return persistNew(id, identity, check, () => {
      const { run_at, ...settings } = input;
      return { ...settings, ...owner, ...(run_at ? { run_at: Date.parse(run_at) } : {}),
        notify_on_done: input.notify_on_done === true, next_run_at: next(input) };
    });
  };
  const forEvent = async (raw: unknown): Promise<PromptSchedule[] | PromptSchedule> => {
    const args = object(raw);
    const event = readReminderEventReference(args.event);
    if (!event) return bad('Choose the saved calendar event again.');
    if (args.action === 'list') {
      const ids = db.prepare(`SELECT s.schedule_id FROM chat_prompt_schedules s
        JOIN chat_prompt_calendar_follow_up c ON c.schedule_id=s.schedule_id WHERE c.event_key=? ORDER BY s.rowid DESC`)
        .all(hash(JSON.stringify(event))) as Array<{ schedule_id: string }>;
      return Promise.all(ids.map(({ schedule_id }) => get(schedule_id)));
    }
    if (args.action !== 'create') return bad('Choose whether to view or schedule follow-up prompts.');
    const minutes = args.minutes_after_end;
    if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 10_080) {
      return bad('Choose a delay between 1 minute and 7 days.');
    }
    if (args.notify_on_done !== undefined && typeof args.notify_on_done !== 'boolean') return bad('Notify when done must be true or false.');
    const time_zone = text(args.time_zone, 'Timezone', 100);
    try { new Intl.DateTimeFormat('en', { timeZone: time_zone }).format(0); } catch { return bad('Choose a valid IANA timezone.'); }
    const calendar_follow_up = { event, minutes_after_end: minutes };
    const settings = { title: text(args.title, 'Title', 160), prompt: text(args.prompt, 'Prompt', 32000),
      time_zone, mode: 'one_shot' as const, notify_on_done: args.notify_on_done === true, calendar_follow_up };
    const id = creationKey(text(args.creation_id, 'Creation ID', 300));
    const saved = await persistNew(id, JSON.stringify(settings), false, async () => {
      const confirmed = await calendarRun(calendar_follow_up);
      if ('issue' in confirmed) throw new RpcError('resource_changed', calendarIssue(confirmed.issue), 409);
      if (confirmed.at <= now()) return bad('Choose a delay that gives a future run time.');
      return { ...settings, run_at: confirmed.at, next_run_at: confirmed.at };
    });
    return saved!;
  };
  const target = (raw: unknown): Row => {
    const args = object(raw), id = text(args.schedule_id, 'Schedule ID', 100);
    const found = row(id);
    if (!found) throw new RpcError('not_found', 'Scheduled prompt no longer exists.', 404);
    if (args.expected_revision !== undefined && args.expected_revision !== found.revision) throw new RpcError('conflict', 'The schedule changed. Reload it before editing.', 409);
    return found;
  };
  const cancelQueued = (id: string): void => {
    // Queue snapshots use this revision to reject a stale in-flight refresh.
    db.prepare(`UPDATE chat_queue_revisions SET revision=revision+1 WHERE session_id IN
      (SELECT o.session_id FROM chat_prompt_occurrences o JOIN chat_turn_queue q ON q.turn_id=o.turn_id
        WHERE o.schedule_id=? AND q.status='queued')`).run(id);
    db.prepare(`UPDATE chat_turn_queue SET status='cancelled' WHERE status='queued' AND turn_id IN
      (SELECT turn_id FROM chat_prompt_occurrences WHERE schedule_id=?)`).run(id);
  };
  const pauseClock = createPromptSchedulePause({ db, now, get, cancelQueued, invalidateSkip: id => skipClock.invalidate(id),
    changed: (action,id,revision,session) => { recordChange(action,id,revision); announce(session); } });
  const update = async (raw: PromptScheduleUpdate | unknown, check = false,
    access: PromptScheduleOwnerAccess = {}): Promise<PromptSchedule | null> => {
    const args = object(raw);
    if (Object.keys(args).some(key => !['schedule_id', 'expected_revision', 'title', 'prompt', 'time_zone', 'run_at', 'cron_expression', 'notify_on_done', 'model_source_id'].includes(key))) return bad('Unknown schedule edit field. Mode cannot be changed.');
    if (!Number.isSafeInteger(args.expected_revision) || Number(args.expected_revision) < 1) return bad('An expected_revision is required to edit a schedule.');
    const before = target(args), old = await get(before.schedule_id);
    if (old.managed_by !== undefined && !access.managed) throw new RpcError('forbidden', MANAGED_REFUSAL, 403);
    const sameInstant = args.run_at === undefined || typeof args.run_at === 'string' && Date.parse(args.run_at) === old.run_at;
    if (old.calendar_follow_up && !sameInstant) return bad('This prompt runs after its calendar event.');
    const keepPastTime = old.mode === 'one_shot' && (!old.enabled || Boolean(old.calendar_follow_up)) && sameInstant;
    const input = validate({ title: old.title, prompt: old.prompt, mode: old.mode, time_zone: old.time_zone,
      ...(old.run_at !== undefined ? { run_at: new Date(old.run_at).toISOString() } : {}),
      ...(old.cron_expression ? { cron_expression: old.cron_expression } : {}),
      notify_on_done: old.notify_on_done === true, model_source_id: old.model_source_id ?? null,
      ...Object.fromEntries(Object.entries(args).filter(([key]) => ['title', 'prompt', 'time_zone', 'run_at', 'cron_expression', 'notify_on_done', 'model_source_id'].includes(key))) }, keepPastTime);
    if (check) return null;
    const { last_outcome: _outcome, pending_approvals: _approvals, pending_work: _work,
      run_now_available: _available, run_request_scope: _scope, skip_state: _skip, run_history_available: _history, timed_pause: _pause, bulk_control_available: _bulk,
      calendar_issue: _calendarIssue, calendar_resume_available: _calendarResume, ...definition } = old;
    const changed: PromptSchedule = { ...definition, title: input.title, prompt: input.prompt, time_zone: input.time_zone,
      notify_on_done: input.notify_on_done === true, model_source_id: input.model_source_id ?? null,
      ...(input.run_at ? { run_at: Date.parse(input.run_at) } : {}), ...(input.cron_expression ? { cron_expression: input.cron_expression } : {}),
      revision: before.revision + 1, next_run_at: old.enabled ? next(input) : null };
    const payload = await encode(changed, old.session_id, old.schedule_id);
    db.transaction(() => {
      const current = target({ schedule_id: old.schedule_id, expected_revision: before.revision });
      if (current.enabled !== before.enabled) throw new RpcError('conflict', 'This prompt resumed while its edit was being prepared. Refresh and review it.', 409);
      const sameTiming = old.time_zone === input.time_zone && old.cron_expression === input.cron_expression;
      const keepClock = old.calendar_follow_up || sameTiming && skipClock.keepsNext(old.schedule_id, current.next_run_at);
      const nextAt = keepClock ? current.next_run_at : changed.next_run_at;
      if (!sameTiming) skipClock.invalidate(old.schedule_id);
      cancelQueued(old.schedule_id);
      db.prepare('UPDATE chat_prompt_schedules SET revision=?, next_run_at=CASE WHEN enabled=1 THEN ? ELSE NULL END, payload=? WHERE schedule_id=?')
        .run(changed.revision, nextAt, payload, old.schedule_id);
      pauseClock.edited(changed);
      watchDone(old.schedule_id, changed.notify_on_done === true, now());
    }).immediate();
    recordChange('updated', old.schedule_id, changed.revision);
    announce(old.session_id); return get(old.schedule_id);
  };
  const control = async (action: 'pause' | 'resume' | 'remove', raw: PromptScheduleTarget | unknown, check = false,
    access: PromptScheduleOwnerAccess = {}, hooks?: PromptScheduleMutationHooks): Promise<PromptSchedule | null> => {
    const before = target(raw), saved = await get(before.schedule_id);
    if (saved.managed_by !== undefined && !access.managed) throw new RpcError('forbidden', MANAGED_REFUSAL, 403);
    if (action === 'resume' && before.enabled === 1) return check ? null : saved;
    let nextAt = before.next_run_at;
    if (action === 'resume' && saved.calendar_follow_up) {
      if (!saved.calendar_resume_available) throw new RpcError('conflict', 'This event follow-up cannot be resumed.', 409);
      const confirmed = await calendarRun(saved.calendar_follow_up);
      if ('issue' in confirmed) throw new RpcError('resource_changed', calendarIssue(confirmed.issue), 409);
      nextAt = confirmed.at;
    } else if (action === 'resume') {
      if (saved.mode === 'one_shot' && (saved.run_at ?? 0) <= now()) return bad('Choose a new future time before resuming this one-off request.');
      nextAt = saved.mode === 'one_shot' ? saved.run_at! : nextCronMatch(saved.cron_expression!.split(' '), now() + 60000, undefined, saved.time_zone);
    }
    if (check) return null;
    db.transaction(() => {
      const current = target({ schedule_id: before.schedule_id, expected_revision: before.revision });
      if (current.enabled !== before.enabled || action === 'resume' && saved.calendar_follow_up
        && (calendarStateOf(saved.schedule_id) === 'started' || hasPending(saved.schedule_id, current.revision))) {
        throw new RpcError('conflict', 'This prompt changed while its change was being prepared. Refresh and review it.', 409);
      }
      hooks?.check();
      if (action === 'remove') db.prepare('DELETE FROM chat_prompt_schedules WHERE schedule_id=?').run(before.schedule_id);
      else if (action === 'pause' || before.enabled !== 1) {
        pauseClock.clear(before.schedule_id);
        skipClock.invalidate(before.schedule_id);
        cancelQueued(before.schedule_id);
        db.prepare('UPDATE chat_prompt_schedules SET enabled=?, revision=revision+1, next_run_at=? WHERE schedule_id=?')
          .run(action === 'resume' ? 1 : 0, action === 'resume' ? nextAt : null, before.schedule_id);
        if (action === 'resume' && saved.calendar_follow_up) setCalendarState.run(null, saved.schedule_id);
        hooks?.committed();
      }
    }).immediate();
    recordChange(action, before.schedule_id, before.revision + 1);
    announce(before.session_id); return action === 'remove' ? null : get(before.schedule_id);
  };

  const previewSkip = async (raw: unknown): Promise<import('@recued/contracts').PromptScheduleSkipPreview> => {
    const request = skipClock.parse('skip_next', raw) as import('@recued/contracts').PromptScheduleSkipRequest;
    const saved = await get(request.schedule_id);
    if (saved.managed_by !== undefined) throw new RpcError('forbidden', MANAGED_REFUSAL, 403);
    return skipClock.preview(request, saved);
  };
  const changeSkip = async (action: 'skip_next' | 'undo_skip', raw: unknown): Promise<import('@recued/contracts').PromptScheduleSkipResult> => {
    const request = skipClock.parse(action, raw), saved = await get(request.schedule_id);
    if (saved.managed_by !== undefined) throw new RpcError('forbidden', MANAGED_REFUSAL, 403);
    const changed = skipClock.change(action, request, saved);
    if (!changed.replayed) { recordChange(action, saved.schedule_id, saved.revision); announce(saved.session_id); }
    return { schedule: await get(saved.schedule_id), action, expected_skip_revision: request.expected_skip_revision,
      skip_revision: changed.revision, disposition: changed.replayed ? 'replayed' : 'applied' };
  };

  const runNow = async (raw: unknown): Promise<ChatTurnAcceptance> => {
    const args = object(raw);
    if (Object.keys(args).some(key => !['schedule_id', 'expected_revision', 'submission_id'].includes(key))) return bad('Unknown Run now field.');
    const scheduleId = text(args.schedule_id, 'Schedule ID', 100), submission = text(args.submission_id, 'Submission ID', 128);
    if (!Number.isSafeInteger(args.expected_revision) || Number(args.expected_revision) < 1) return bad('An expected_revision is required to run a schedule.');
    const id = `${scheduleId}:manual:${hash(submission).slice(0, 32)}`;
    const replay = (): ChatTurnAcceptance | undefined => {
      const existing = db.prepare('SELECT * FROM chat_prompt_occurrences WHERE occurrence_id=?').get(id) as Occurrence | undefined;
      if (!existing) return undefined;
      if (existing.revision !== args.expected_revision) throw new RpcError('conflict', 'This run request already names another schedule revision.', 409);
      const receipt = db.prepare('SELECT turn_id, status FROM chat_turn_queue WHERE turn_id=? AND session_id=?')
        .get(existing.turn_id, existing.session_id) as { turn_id: string; status: ChatQueuedTurnStatus } | undefined;
      if (!receipt) throw new RpcError('conflict', 'This run is no longer available. It will not be repeated.', 409);
      return { ...receipt, disposition: 'replayed' };
    };
    const previous = replay(); if (previous) return previous;
    const before = target(args), workStamp = promptScheduleWorkStamp(db, before);
    const saved = await get(before.schedule_id);
    const admittedDuringRead = replay(); if (admittedDuringRead) return admittedDuringRead;
    if (saved.calendar_follow_up) throw new RpcError('conflict', 'This prompt runs after its calendar event.', 409);
    if (!saved.run_now_available) throw new RpcError('conflict', 'This schedule has a run or action waiting. Review it before starting another run.', 409);
    const at = now(), payload = await encode(saved, saved.session_id, `occurrence:${id}`);
    const receipt = await queue.submit({ family: 'scheduled_prompt', session_id: saved.session_id,
      message: saved.prompt, input: { occurrence_id: id, time_zone: saved.time_zone } }, id, true, turn => {
      target({ schedule_id: scheduleId, expected_revision: before.revision });
      if (promptScheduleWorkStamp(db, before) !== workStamp) {
        throw new RpcError('conflict', 'This schedule changed while the run was being queued. Review it and try again.', 409);
      }
      if (hasPending(scheduleId, before.revision) || hasApprovals(scheduleId)) {
        throw new RpcError('conflict', 'This schedule already has a run or approval waiting.', 409);
      }
      // Admission rolls this insert back if the queue cannot accept the turn.
      db.prepare('INSERT INTO chat_prompt_occurrences VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, scheduleId, saved.session_id, before.revision, at, turn, payload);
    });
    announce(saved.session_id); return receipt;
  };

  queue.register('scheduled_prompt', async (command, turn, assertActive, complete) => {
    const key = text(command.input.occurrence_id, 'Occurrence ID', 180);
    const occurrence = db.prepare('SELECT * FROM chat_prompt_occurrences WHERE occurrence_id=?').get(key) as Occurrence | undefined;
    if (!occurrence || occurrence.session_id !== command.session_id) throw new Error('Scheduled occurrence no longer exists.');
    const manual = key.startsWith(`${occurrence.schedule_id}:manual:`);
    // A generic Chat retry must not reuse a manual occurrence as a new execution.
    if (manual && occurrence.turn_id !== turn) { await queue.cancel(command.session_id, turn); return { turn_id: turn }; }
    const current = row(occurrence.schedule_id);
    // A pause, edit, remove, or deleted conversation wins before execution starts.
    if (!current || current.revision !== occurrence.revision) {
      await queue.cancel(command.session_id, turn); return { turn_id: turn };
    }
    const saved = await decode<PromptSchedule>(occurrence.payload, occurrence.session_id, `occurrence:${key}`);
    if (!saved.calendar_follow_up) db.prepare('UPDATE chat_prompt_occurrences SET turn_id=? WHERE occurrence_id=?').run(turn, key);
    assertActive();
    // D-341 slice B3 — the version of the text this occurrence runs, from its own snapshot: a
    // pre-approval for an edited prompt never covers a run of the old one, nor the other way round.
    const origin: ScheduledPromptOrigin = {
      ...(saved.model_source_id === 'account_pool' ? { account_pool: true as const } : {}),
      schedule_id: saved.schedule_id, occurrence_id: key,
      revision: occurrence.revision, due_at: occurrence.due_at, cron: saved.cron_expression ?? 'one_shot',
      ...(manual ? { trigger: 'manual' as const } : {}), prompt_sha256: await promptVersionOf(saved.prompt) };
    // D-344 slice D — the schedule's model, as the chat's picker sends one; else the chat's default.
    const model_pref = chosenModelPref(saved.model_source_id || undefined, deps.modelPrefFor);
    let calendarRefs: import('@recued/contracts').ChatCalendarRef[] | undefined;
    if (saved.calendar_follow_up) {
      const anchor = saved.calendar_follow_up;
      const active = () => {
        try { assertActive(); } catch { return false; }
        return occurrence.turn_id === turn && row(saved.schedule_id)?.revision === occurrence.revision
          && calendarStateOf(saved.schedule_id) === null;
      };
      if (!active()) { await queue.cancel(command.session_id, turn); return { turn_id: turn }; }
      const verified = await calendarRun(anchor, active);
      if (!active()) { await queue.cancel(command.session_id, turn); return { turn_id: turn }; }
      // The queue may have waited while the event moved. Only this admitted
      // turn can consume the clock. An unsafe or premature run stops here.
      const movedLater = 'at' in verified && verified.at > now();
      const started = !('issue' in verified) && !movedLater;
      db.transaction(() => {
        if (movedLater) {
          db.prepare('UPDATE chat_prompt_schedules SET revision=revision+1, enabled=1, next_run_at=? WHERE schedule_id=?')
            .run(verified.at, saved.schedule_id);
        } else {
          setCalendarState.run('issue' in verified ? verified.issue : 'started', saved.schedule_id);
        }
      }).immediate();
      if (!started || 'issue' in verified) {
        await queue.cancel(command.session_id, turn);
        announce(saved.session_id);
        return { turn_id: turn };
      }
      calendarRefs = [{ slug: anchor.event.slug, record_id: anchor.event.record_id,
        start_at: verified.startAt, ...(verified.title ? { title: verified.title } : {}) }];
    }
    return deps.runTurn({ session_id: saved.session_id, message: saved.prompt, picker_state: { current: 'self' },
      ...(calendarRefs ? { calendar_refs: calendarRefs } : {}),
      model_routing_snapshot: queue.routing(saved.session_id), time_zone: saved.time_zone,
      ...(model_pref !== undefined ? { model_pref } : {}),
      scheduled_prompt: origin, queue_turn_id: turn, assert_active: assertActive, complete_turn: complete });
  });
  type DueRow = Row & { scan_rowid: number };
  let dueCursor: { through: number; at: number; rowid: number } | undefined;
  const dueFromStart = db.prepare(`SELECT rowid AS scan_rowid, * FROM chat_prompt_schedules
    WHERE enabled=1 AND next_run_at<=? ORDER BY next_run_at, rowid LIMIT 100`);
  const dueAfterCursor = db.prepare(`SELECT rowid AS scan_rowid, * FROM chat_prompt_schedules
    WHERE enabled=1 AND next_run_at<=? AND (next_run_at, rowid)>(?, ?)
    ORDER BY next_run_at, rowid LIMIT 100`);
  const readDue = (through: number): DueRow[] => (dueCursor === undefined
    ? dueFromStart.all(through)
    : dueAfterCursor.all(through, dueCursor.at, dueCursor.rowid)) as DueRow[];
  /** 2026-12-01 — the occurrence a gated recurring clock stands for at `at`: its due one, or, when later occurrences have
   *  passed too (the server was off, or a drive's clock jumped), the latest of them. Found by the year time-lapse: a
   *  morning's suggestions due six days before were gated as that day's and skipped, and the next run, worked out from a
   *  minute on, was tomorrow's: today's passed unrun and the stream went without them. The missed ones are not run; the
   *  latest stands for them, as a pause's end keeps the current minute (`prompt-schedule-pause.ts`). Only a gated clock:
   *  its owner decides by the occurrence's day, while an owner's own prompt runs once after downtime either way, its run
   *  dated by the first one missed. At most `CATCH_UP_STEPS` occurrences a tick: one long missed goes on from there. */
  const currentOccurrence = (schedule: PromptSchedule, due: number, at: number): number => {
    const fields = schedule.cron_expression!.split(' ');
    let current = due;
    for (let step = 0; step < CATCH_UP_STEPS; step += 1) {
      const later = nextCronMatch(fields, current + 60000, undefined, schedule.time_zone);
      if (later === null || later > at) return current;
      current = later;
    }
    return current;
  };
  const readCalendarClocks = db.prepare(`SELECT s.* FROM chat_prompt_schedules s
    JOIN chat_prompt_calendar_follow_up c ON c.schedule_id=s.schedule_id
    WHERE s.enabled=1 AND c.state IS NULL`);
  const moveCalendarClock = db.prepare(`UPDATE chat_prompt_schedules SET next_run_at=?
    WHERE schedule_id=? AND revision=? AND enabled=1 AND next_run_at=?`);
  const refreshCalendarClocks = async (closed: () => boolean): Promise<void> => {
    const reader = calendar;
    if (!reader) return;
    for (const before of readCalendarClocks.all() as Row[]) {
      if (closed()) return;
      try {
        const anchor = (await decode<PromptSchedule>(before.payload, before.session_id, before.schedule_id)).calendar_follow_up;
        if (closed() || !anchor) continue;
        const timing = reader.saved(anchor.event);
        if ('issue' in timing) continue;
        const at = eventRunTime(timing.endAt, anchor.minutes_after_end);
        if (at !== undefined && at !== before.next_run_at
          && moveCalendarClock.run(at, before.schedule_id, before.revision, before.next_run_at).changes) announce(before.session_id);
      } catch { /* A missing or unreadable mirror is checked at admission to Chat. */ }
    }
  };
  let ticking: Promise<void> | undefined;
  const tick = (closed: () => boolean = () => false): Promise<void> => {
    if (ticking) return ticking;
    ticking = (async () => {
      await pauseClock.wake(closed);
      await refreshCalendarClocks(closed);
      const tickAt = now();
      // Finish the current pass before following newer recurrences. A moving
      // cutoff could otherwise keep earlier schedules behind the cursor forever.
      let through = dueCursor === undefined ? tickAt : Math.min(tickAt, dueCursor.through);
      let due = readDue(through);
      if (due.length === 0 && dueCursor !== undefined) {
        dueCursor = undefined;
        through = tickAt;
        due = readDue(through);
      }
      for (let position = 0; position < due.length; position += 1) {
        const before = due[position]!;
        if (closed()) break;
        // Advance even past busy or unavailable rows. Rowid breaks equal-time
        // ties in the existing due index; each tick still checks at most 100.
        dueCursor = { through, at: before.next_run_at!, rowid: before.scan_rowid };
        // Coalesce overdue recurring ticks while the previous occurrence is pending.
        // The clock stays due, so it runs once after that occurrence settles.
        // A retry of the SAME admission must still advance the clock after a crash.
        const currentId = `${before.schedule_id}:${before.revision}:${before.next_run_at}`;
        const pending = hasPending(before.schedule_id, before.revision, currentId);
        const admitted = db.prepare('SELECT 1 FROM chat_prompt_occurrences WHERE occurrence_id=?').get(currentId);
        if (pending && !admitted) continue;
        try {
        const saved = await get(before.schedule_id);
        // D-338 — an owned run with nothing to do is not queued: no model call, nothing written in
        // its conversation. The clock moves on as if it had run. A run already admitted is kept.
        const gate = !admitted && saved.managed_by !== undefined && saved.mode === 'recurring' ? runGates.get(saved.managed_by) : undefined;
        // 2026-12-16 (the pursuits demo's fifth year: "Your day" said its suggestions did not start) — a gated clock moves on
        //   from the occurrence it took or skipped, never from the time this pass got there: the gate's reads can outlast a
        //   later occurrence (a server woken just before its stream's time), which `now()` would step over, and the message
        //   waiting for it waits for nothing. One it then lags is gated as the latest of them on the next pass (below).
        const gated = saved.managed_by !== undefined && saved.mode === 'recurring' && runGates.has(saved.managed_by);
        // 2026-12-01 — a gated clock later occurrences have passed too is gated as the latest of them
        // (`currentOccurrence`), whose day its owner decides by: moved there, it is taken again in this pass.
        if (gate) {
          const current = currentOccurrence(saved, before.next_run_at!, tickAt);
          if (current !== before.next_run_at) {
            const moved = db.transaction(() => {
              const row_ = row(before.schedule_id);
              if (closed() || !row_ || row_.revision !== before.revision || row_.enabled !== 1 || row_.next_run_at !== before.next_run_at) return false;
              db.prepare('UPDATE chat_prompt_schedules SET next_run_at=? WHERE schedule_id=?').run(current, before.schedule_id);
              return true;
            }).immediate();
            if (moved) due.splice(position + 1, 0, { ...before, next_run_at: current });
            continue;
          }
        }
        if (gate) {
          let verdict: 'run' | 'skip' = 'run';
          try { verdict = await gate(saved, before.next_run_at!); } catch { verdict = 'run'; }
          if (verdict === 'skip') {
            db.transaction(() => {
              const current = row(before.schedule_id);
              if (closed() || !current || current.revision !== before.revision || current.enabled !== 1 || current.next_run_at !== before.next_run_at) return;
              db.prepare('UPDATE chat_prompt_schedules SET next_run_at=? WHERE schedule_id=?')
                .run(nextCronMatch(saved.cron_expression!.split(' '), before.next_run_at! + 60000, undefined, saved.time_zone), before.schedule_id);
            }).immediate();
            continue;
          }
        }
        const at = before.next_run_at!;
        const id = `${before.schedule_id}:${before.revision}:${at}`;
        const payload = await encode(saved, saved.session_id, `occurrence:${id}`);
        if (saved.calendar_follow_up) {
          // Store the occurrence and consume the clock in the turn's own
          // admission transaction. A crash or lost receipt cannot queue it twice.
          await queue.submit({ family: 'scheduled_prompt', session_id: saved.session_id,
            message: saved.prompt, input: { occurrence_id: id, time_zone: saved.time_zone } }, id, true, turn => {
            const current = row(saved.schedule_id);
            if (closed() || !current || current.revision !== before.revision || current.enabled !== 1
              || current.next_run_at !== at || hasPending(saved.schedule_id, current.revision)) {
              throw new RpcError('conflict', 'The event follow-up changed while it was being queued.', 409);
            }
            db.prepare('INSERT INTO chat_prompt_occurrences VALUES (?, ?, ?, ?, ?, ?, ?)')
              .run(id, saved.schedule_id, saved.session_id, saved.revision, at, turn, payload);
            db.prepare('UPDATE chat_prompt_schedules SET enabled=0, next_run_at=NULL WHERE schedule_id=?').run(saved.schedule_id);
            return undefined;
          });
          announce(saved.session_id);
          continue;
        }
        const claimed = db.transaction(() => {
          const current = row(before.schedule_id);
          if (closed() || !current || current.revision !== before.revision || current.enabled !== 1 || current.next_run_at !== at) return false;
          if (hasPending(before.schedule_id, before.revision, id)
            && !db.prepare('SELECT 1 FROM chat_prompt_occurrences WHERE occurrence_id=?').get(id)) return false;
          db.prepare('INSERT OR IGNORE INTO chat_prompt_occurrences VALUES (?, ?, ?, ?, ?, NULL, ?)')
            .run(id, before.schedule_id, before.session_id, before.revision, at, payload);
          return true;
        }).immediate();
        if (!claimed) continue;
        // Stable submission identity closes a crash between admission and clock advance.
        const receipt = await queue.submit({ family: 'scheduled_prompt', session_id: saved.session_id,
          message: saved.prompt, input: { occurrence_id: id, time_zone: saved.time_zone } }, id, true);
        db.transaction(() => {
          db.prepare('UPDATE chat_prompt_occurrences SET turn_id=? WHERE occurrence_id=?').run(receipt.turn_id, id);
          const current = row(before.schedule_id);
          if (!current || current.revision !== before.revision || current.enabled !== 1) {
            cancelQueued(before.schedule_id); return;
          }
          const nextAt = saved.mode === 'one_shot' ? null : nextCronMatch(saved.cron_expression!.split(' '), (gated ? at : now()) + 60000, undefined, saved.time_zone);
          db.prepare('UPDATE chat_prompt_schedules SET enabled=?, next_run_at=? WHERE schedule_id=?')
            .run(saved.mode === 'one_shot' ? 0 : 1, nextAt, before.schedule_id);
        }).immediate();
        announce(saved.session_id);
        } catch {
          // Persist only the current revision/due point, never provider errors or the request.
          try { if (health.recordQueueFailure(before.schedule_id, before.revision, before.next_run_at!, now())) announce(before.session_id); }
          catch { /* A full/busy database must not stop the rest of the clock. */ }
          // One unavailable/corrupt request must not starve other schedules or recipe ticks.
          console.warn('[scheduled prompts] occurrence could not be queued', before.schedule_id);
        }
      }
    })().finally(() => { ticking = undefined; });
    return ticking;
  };
  const bulk = createPromptScheduleBulk({ db, now, get, getKey: deps.getKey,
    control: (kind,id,revision,hooks) => control(kind,{ schedule_id:id, expected_revision:revision },false,{},hooks),
    pauseUntil: (id,revision,until,hooks) => pauseClock.change({ schedule_id:id,expected_revision:revision,until_at:until },hooks) });
  const beforeDeleteSession = async (session: string): Promise<void> => {
    // Deleting the conversation takes its schedule with it, a managed one too.
    for (const schedule of await list(session, { managed: true })) await control('remove', { schedule_id: schedule.schedule_id }, false, { managed: true });
    for (const turn of (await queue.snapshot(session)).turns) {
      if (['queued', 'running', 'cancelling'].includes(turn.status)) await queue.cancel(session, turn.turn_id);
    }
  };
  // Raw recovery metadata is only a hint: a verified local receipt can prove
  // that an action completed even while its stored execution status is unknown.
  const isFailureCurrent = async (signal: PromptScheduleFailureSignal): Promise<boolean> => {
    // A lookup that failed in a run whose answer is sent: the answer tells it.
    if (signal.source_kind === 'tool' && store.toolCalls?.get(signal.source_id)?.only_read) return !promptScheduleTellsRun(db, signal.schedule_id, signal.turn_id);
    if (signal.source_kind !== 'plan') return true;
    const record = (await deps.readPlans(signal.session_id, signal.turn_id)).find(value => value.plan.plan_id === signal.source_id);
    return record?.execution?.status === 'failed' || record?.execution?.status === 'unknown';
  };
  /** 2026-12-25 — the action a failure notice is about, and why it failed (`prompt-schedule-failed-action.ts`). */
  const failedAction = (notice: PromptScheduleFailureNotice) => readPromptScheduleFailedAction(notice,
    notice.failure_key === null ? undefined : health.signal(notice.failure_key), { store, readPlans: deps.readPlans, recipeTitle: deps.recipeTitle });
  const recordFailure = (event: BroadcastChatEvent): void => {
    if (event.kind === 'chat.transparency' && event.event && typeof event.event === 'object'
      && 'kind' in event.event && event.event.kind === 'engine.decoder_unavailable'
      && health.recordTurnFailure(event.session_id, event.turn_id,
        'scheduled_model_issue' in event.event && isPromptModelIssue(event.event.scheduled_model_issue)
          ? event.event.scheduled_model_issue : null)) announce(event.session_id);
  };
  /** D-341 slice B3 — a scheduled prompt as its pre-approvals name it: its title, and the version
   *  of its text now (`promptVersionOf`). Null once removed. */
  const promptVersion = async (id: string): Promise<{ title: string; prompt_sha256: string } | null> => {
    const found = row(id);
    if (!found) return null;
    const saved = await decode<PromptSchedule>(found.payload, found.session_id, id);
    return { title: saved.title, prompt_sha256: await promptVersionOf(saved.prompt) };
  };
  return { list, get, create, update, control, bulk, runNow, previewSkip, changeSkip, runs, previewPause: pauseClock.preview, pauseUntil: pauseClock.change, tick, beforeDeleteSession, isFailureCurrent, failedAction, recordFailure,
    promptVersion, forEvent, modelRoutes,
    /** How a run came out, with the turns that carried its conversation on (`readPromptRunOutcome`). */
    runOutcome: (schedule: Pick<PromptSchedule, 'schedule_id' | 'session_id'>, run_turn_id: string) =>
      readPromptRunOutcome(db, schedule, run_turn_id, deps.readPlans),
    setCalendarReader: (reader: CalendarReminderReader | undefined): void => { calendar = reader; },
    setRunGate: (owner: 'agenda', gate: PromptScheduleRunGate | undefined): void => {
      if (gate) runGates.set(owner, gate); else runGates.delete(owner);
    },
    heldNoticeIds: health.heldNoticeIds,
    preview: (raw: unknown) => ({ ...previewPromptScheduleTiming(raw, now()), notify_on_done_available: true as const,
      model_choice_available: true as const, ...(deps.hasAccountPool?.() ? { account_pool_available: true as const } : {}) }) };
};
export type PromptSchedules = ReturnType<typeof createPromptSchedules>;
