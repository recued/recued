import type Database from 'better-sqlite3';
import { isPromptModelIssue, type ChatPlanRecord, type ChatQueuedTurnStatus, type ChatToolCallRecord, type PromptSchedule,
  type PromptScheduleRunOutcome } from '@recued/contracts';
import { chatToolCallFromMetadata } from './storage/chat-tool-call-store.js';

type ScheduleRef = Pick<PromptSchedule, 'schedule_id' | 'session_id'>;

/** 2026-12-19 (the Pursuits demo: deepseek-flash, the Spanish story's check-in 5 and case 1's check-in 10) — a run that
 *  ended on its own: `finished`, or `needs_attention` for a call in the turn that failed (`tool_failed`), a refused lookup
 *  it went on from included. Read as finished: "Your day" said "Waiting on your approval in Today." over a whole answer,
 *  with no approval anywhere, and a goal said that its automation had started to fail (2026-12-24, D-419 §5.13). A held call
 *  or an expired approval still waits on the owner, and an approved step that failed (`failed`) is a failure. */
export const promptRanToItsEnd = (outcome: PromptSchedule['last_outcome'] | undefined): boolean =>
  outcome?.status === 'finished' || (outcome?.status === 'needs_attention' && outcome.reason === 'tool_failed');

/** 2026-12-24 — a run that went on and gave its answer though something it only looked up had failed: `finished`, with why.
 *  It read `needs_attention`, so its owner, who had asked to be told when it was done, got the failure notice in place of the
 *  answer. An action that failed, or a call Recued cannot prove only reads, still reads `needs_attention`. */
export const promptLookupFailed = (outcome: PromptSchedule['last_outcome'] | undefined): boolean =>
  outcome?.status === 'finished' && outcome.reason === 'tool_failed';

/** A scheduled prompt as the AI in its owner's Chat reads it (`schedule.list` and the tools that change one). 2026-12-24: read
 *  as it is kept, a run that gave its answer after one lookup had failed was "needs attention, a tool failed" to it. In 9 of
 *  10 answers it told the owner so or offered to run it again, and once it told a goal "it left no new idea today" over the
 *  idea the run had found. It reads `finished` now, and a note of the call: a failure is never kept from it.
 *  The owner's page and the notices go by the row. There, a run whose lookup failed is `finished` too, but beside
 *  `tool_failed` (`promptLookupFailed`), which this never hands on: only the note was measured.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
export const promptScheduleForChat = <T extends Pick<PromptSchedule, 'last_outcome'>>(row: T):
  Omit<T, 'last_outcome'> & { last_outcome?: (PromptScheduleRunOutcome & { note?: string }) | null } => {
  const { last_outcome: outcome } = row;
  if (outcome?.reason !== 'tool_failed' || !promptRanToItsEnd(outcome)) return row;
  return { ...row, last_outcome: { status: 'finished', note: 'One of its calls failed on the way; it went on and gave its answer.',
    ...(outcome.message_id === undefined ? {} : { message_id: outcome.message_id }) } };
};

/** D-337 slice Y — whether turn `turn` of conversation `session` is one of the schedule's own
 *  (`@schedule_id`): an occurrence's turn, or a turn that carried its conversation on after an
 *  approval (slice F). A carry-on turn keeps the first turn of its chain
 *  (`chat_held_result_turns.origin_turn_id`) and the turn it was folded into, so one join finds it
 *  however long the chain. ⛔ Before, only an occurrence's own turn counted: a write held in its
 *  carry-on turn showed nothing waiting on the schedule and left Run now open, so a second run
 *  could make the write again. A turn the owner typed in the same conversation is the owner's, not
 *  the schedule's. Each lookup goes by the turn (`chat_prompt_occurrences_turn`). */
export const scheduleTurnSql = (session: string, turn: string): string => `(EXISTS (SELECT 1 FROM chat_prompt_occurrences o INDEXED BY chat_prompt_occurrences_turn
      WHERE o.schedule_id=@schedule_id AND o.session_id=${session} AND o.turn_id=${turn})
    OR EXISTS (SELECT 1 FROM chat_held_result_turns h JOIN chat_prompt_occurrences o INDEXED BY chat_prompt_occurrences_turn ON o.turn_id=h.origin_turn_id
      WHERE o.schedule_id=@schedule_id AND h.session_id=${session} AND ${turn} IN (h.turn_id, h.into_turn_id)))`;

/** A single occurrence and the continuation turns that carry it on. */
export const promptOccurrenceTurnSql = (session: string, turn: string): string => `(${session}=@session_id AND
  (${turn}=@origin_turn_id OR EXISTS (SELECT 1 FROM chat_held_result_turns h WHERE h.session_id=@session_id
    AND h.origin_turn_id=@origin_turn_id AND ${turn} IN (h.turn_id,h.into_turn_id))))`;
const member = (session: string, turn: string, origin?: string) => origin === undefined ? scheduleTurnSql(session, turn) : promptOccurrenceTurnSql(session, turn);
const bindings = (schedule: ScheduleRef, origin?: string) => ({ session_id: schedule.session_id, schedule_id: schedule.schedule_id, origin_turn_id: origin ?? null });

const workRows = (db: Database.Database, schedule: ScheduleRef, origin?: string) => ({
  plans: db.prepare(`SELECT p.plan_id, p.turn_id, p.consumed_at, p.execution_status, p.execution_turn_id, p.execution_updated_at
    FROM chat_plans p WHERE p.session_id=@session_id AND p.status='approved'
      AND (p.consumed_at IS NULL OR p.execution_status IN ('running','held'))
      AND ${member('p.session_id', 'p.turn_id', origin)}
    ORDER BY p.created_at, p.plan_id`).all(bindings(schedule, origin)) as Array<{
      plan_id: string; turn_id: string; consumed_at: number | null; execution_status: string | null;
      execution_turn_id: string | null; execution_updated_at: number | null }>,
  calls: db.prepare(`SELECT m.message_id, m.turn_id, m.metadata_blob FROM chat_messages m
    WHERE m.session_id=@session_id AND m.role='tool' AND json_valid(m.metadata_blob)
      AND json_extract(m.metadata_blob,'$.tool_call.state') IN ('running','held')
      AND ${member('m.session_id', 'm.turn_id', origin)}
    ORDER BY m.message_id`).all(bindings(schedule, origin)) as Array<{
      message_id: string; turn_id: string; metadata_blob: string | null }>,
});

/** Compared inside queue admission after asynchronous decryption/encryption. Never persisted or sent to clients. */
export const promptScheduleWorkStamp = (db: Database.Database, schedule: ScheduleRef): string => JSON.stringify(workRows(db, schedule));

/** Returns status and retained links only; approval and execution remain in Chat. */
export const readPromptScheduleOutcome = async (
  db: Database.Database,
  schedule: ScheduleRef & Pick<PromptSchedule, 'last_turn_id' | 'last_status'>,
  readPlans: (session: string, turn: string) => Promise<ReadonlyArray<ChatPlanRecord>>,
  origin?: string,
): Promise<Pick<PromptSchedule, 'last_outcome' | 'pending_approvals' | 'pending_work'>> => {
  const pending = db.prepare(`SELECT p.plan_id, p.message_id, COUNT(*) OVER () AS count
    FROM chat_plans p WHERE p.status='proposed' AND ${member('p.session_id', 'p.turn_id', origin)}
    ORDER BY p.created_at, p.plan_id LIMIT 1`)
    .get(bindings(schedule, origin)) as { plan_id: string; message_id: string | null; count: number } | undefined;
  const pending_approvals = pending ? { count: pending.count, plan_id: pending.plan_id,
    ...(pending.message_id ? { message_id: pending.message_id } : {}) } : null;
  const active = workRows(db, schedule, origin);
  const recordCache = new Map<string, Promise<ReadonlyArray<ChatPlanRecord>>>();
  const recordsFor = (turn: string) => {
    let records = recordCache.get(turn);
    if (!records) { records = readPlans(schedule.session_id, turn); recordCache.set(turn, records); }
    return records;
  };
  const messageRows = (turn: string) => db.prepare(`SELECT message_id, role, metadata_blob FROM chat_messages
    WHERE session_id=? AND turn_id=? ORDER BY ts DESC, message_id DESC`).all(schedule.session_id, turn) as
    Array<{ message_id: string; role: string; metadata_blob: string | null }>;
  const reference = (record: ChatPlanRecord) => ({ plan_id: record.plan.plan_id,
    ...(record.message_id ? { message_id: record.message_id } : {}) });
  const unfinished = (record: ChatPlanRecord): PromptScheduleRunOutcome | null => {
    if (record.execution?.status === 'running') return { status: 'running', ...reference(record) };
    if (record.execution?.status === 'held') return { status: 'needs_attention', reason: 'action_held', ...reference(record) };
    if (!record.execution && record.plan.status === 'approved' && record.plan.consumed_at === undefined) {
      return { status: 'needs_attention', reason: 'awaiting_execution', ...reference(record) };
    }
    return null;
  };
  const callCompleted = (call: ChatToolCallRecord, records: ReadonlyArray<ChatPlanRecord>) => records.some(record =>
    record.execution?.status === 'completed' && (record.execution.result_ref === `${call.message_id}:result`
      || call.run_id !== undefined && record.execution.run_id === call.run_id));
  let pending_work: PromptScheduleRunOutcome | null = null;
  for (const candidate of active.plans) {
    const record = (await recordsFor(candidate.turn_id)).find(record => record.plan.plan_id === candidate.plan_id);
    if (record && (pending_work = unfinished(record))) break;
  }
  if (!pending_work) for (const candidate of active.calls) {
    const call = chatToolCallFromMetadata(candidate.metadata_blob);
    if (!call || !['running', 'held'].includes(call.state) || callCompleted(call, await recordsFor(candidate.turn_id))) continue;
    const messages = messageRows(candidate.turn_id);
    const answer = messages.find(message => message.role === 'assistant') ?? messages.find(message => message.role === 'user');
    pending_work = { status: call.state === 'running' ? 'running' : 'needs_attention',
      ...(call.state === 'held' ? { reason: 'action_held' as const } : {}), ...(answer ? { message_id: answer.message_id } : {}) };
    break;
  }
  const turn = schedule.last_turn_id;
  if (!turn) return { last_outcome: schedule.last_status
    ? { status: schedule.last_status === 'completed' ? 'finished' : schedule.last_status } : null, pending_approvals, pending_work };
  const turns = origin === undefined ? [turn] : [turn, ...db.prepare(`SELECT DISTINCT p.turn_id FROM chat_plans p
    WHERE ${promptOccurrenceTurnSql('p.session_id', 'p.turn_id')}`).all(bindings(schedule, origin)) as Array<{ turn_id: string }>]
      .map(value => typeof value === 'string' ? value : value.turn_id);
  const records = (await Promise.all([...new Set(turns)].map(recordsFor))).flat(), messages = messageRows(turn);
  const toolMessages = origin === undefined ? messages : db.prepare(`SELECT m.message_id,m.role,m.metadata_blob FROM chat_messages m
    WHERE m.role='tool' AND ${promptOccurrenceTurnSql('m.session_id', 'm.turn_id')} ORDER BY m.ts DESC,m.message_id DESC`)
    .all(bindings(schedule, origin)) as ReturnType<typeof messageRows>;
  const calls = toolMessages.filter(message => message.role === 'tool')
    .flatMap(message => { const call = chatToolCallFromMetadata(message.metadata_blob); return call ? [call] : []; });
  const answer = messages.find(message => message.role === 'assistant') ?? messages.find(message => message.role === 'user');
  const outcome = (status: PromptScheduleRunOutcome['status'], reason?: PromptScheduleRunOutcome['reason'], record?: ChatPlanRecord) => {
    const message_id = record?.message_id ?? answer?.message_id;
    return { last_outcome: { status, ...(reason ? { reason } : {}), ...(record ? reference(record) : {}),
      ...(message_id ? { message_id } : {}) }, pending_approvals, pending_work };
  };
  const broke = calls.filter(call => call.state === 'failed' && !call.denied && !call.expired);
  const approval = records.find(record => record.plan.status === 'proposed');
  if (approval) return outcome('needs_approval', undefined, approval);
  const turnOutcome = () => {
    const signal = db.prepare(`SELECT model_issue FROM chat_prompt_failure_signals
      WHERE failure_key=? AND schedule_id=? AND session_id=? AND source_kind='turn'`)
      .get(`turn:${turn}`, schedule.schedule_id, schedule.session_id) as { model_issue?: unknown } | undefined;
    if (!signal && schedule.last_status !== 'failed') {
      return outcome('finished', broke.length > 0 ? 'tool_failed' : calls.some(call => call.denied) ? 'approval_declined' : undefined);
    }
    const result = outcome('failed', 'turn_failed');
    return isPromptModelIssue(signal?.model_issue)
      ? { ...result, last_outcome: { ...result.last_outcome, model_issue: signal.model_issue } } : result;
  };
  if (schedule.last_status === 'failed') return turnOutcome();
  if (schedule.last_status === 'interrupted') return outcome('interrupted', 'outcome_unknown');
  if (schedule.last_status && schedule.last_status !== 'completed') return outcome(schedule.last_status);
  const waiting = records.find(record => unfinished(record));
  if (waiting) { const work = unfinished(waiting)!; return outcome(work.status, work.reason, waiting); }
  const activeCall = calls.find(call => ['running', 'held'].includes(call.state) && !callCompleted(call, records));
  if (activeCall) return outcome(activeCall.state === 'running' ? 'running' : 'needs_attention', activeCall.state === 'held' ? 'action_held' : undefined);
  const failed = records.find(record => record.execution?.status === 'failed');
  if (failed) return outcome('failed', 'tool_failed', failed);
  // Lookups alone, in a run that gave its answer, are no reason to stop it here (`promptLookupFailed`).
  if (broke.length > 0 && !(broke.every(call => call.only_read) && messages.some(message => message.role === 'assistant'))) {
    return outcome('needs_attention', 'tool_failed');
  }
  const unknown = records.find(record => record.execution?.status === 'unknown');
  if (unknown || calls.some(call => call.state === 'interrupted')) return outcome('interrupted', 'outcome_unknown', unknown);
  const expired = records.find(record => record.plan.hold?.lapsed_at !== undefined);
  // D-337 slice R — a held recipe run's approval that expired reads as a held write's does.
  if (expired || calls.some(call => call.expired === true)) return outcome('needs_attention', 'approval_expired', expired);
  return turnOutcome();
};

/** How one run came out, with the turns that carried its conversation on after the owner answered a call it held (D-337 slice
 *  F): what still waits on the owner, else the turn that is not over yet, else the last one, whose answer is the run's.
 *  `turn_id` is that turn. */
export const readPromptRunOutcome = async (
  db: Database.Database,
  schedule: ScheduleRef,
  run_turn_id: string,
  readPlans: (session: string, turn: string) => Promise<ReadonlyArray<ChatPlanRecord>>,
): Promise<{ outcome: PromptScheduleRunOutcome; turn_id: string }> => {
  const latest = db.prepare(`SELECT q.turn_id,q.status FROM chat_turn_queue q WHERE q.session_id=@session_id AND
    (q.turn_id=@origin OR q.turn_id IN (SELECT COALESCE(h.into_turn_id,h.turn_id) FROM chat_held_result_turns h
      WHERE h.session_id=@session_id AND h.origin_turn_id=@origin))
    ORDER BY CASE WHEN q.status IN ('queued','running','cancelling') THEN 1 ELSE 0 END DESC,q.position DESC LIMIT 1`)
    .get({ session_id: schedule.session_id, origin: run_turn_id }) as { turn_id: string; status: ChatQueuedTurnStatus } | undefined;
  const turn_id = latest?.turn_id ?? run_turn_id;
  const read = await readPromptScheduleOutcome(db, { session_id: schedule.session_id, schedule_id: schedule.schedule_id,
    last_turn_id: turn_id, last_status: latest?.status ?? 'interrupted' }, readPlans, run_turn_id);
  const outcome: PromptScheduleRunOutcome = read.pending_approvals ? { status: 'needs_approval', plan_id: read.pending_approvals.plan_id,
    ...(read.pending_approvals.message_id ? { message_id: read.pending_approvals.message_id } : {}) }
    : read.pending_work ?? read.last_outcome ?? { status: 'needs_attention', reason: 'outcome_unknown' };
  return { outcome, turn_id };
};

/** Whether the owner answered a call `turn_id` held since `since`, and no turn carries its conversation on yet. One is queued
 *  as soon as the call settles, so the answer that turn gave, which says it waits, is not the run's. */
export const heldCallJustAnswered = (db: Database.Database, session_id: string, turn_id: string, since: number): boolean =>
  db.prepare(`SELECT 1 FROM chat_messages m WHERE m.session_id=@session_id AND m.turn_id=@turn_id AND m.role='tool' AND json_valid(m.metadata_blob)
      AND json_extract(m.metadata_blob,'$.tool_call.held_at') IS NOT NULL AND json_extract(m.metadata_blob,'$.tool_call.updated_at')>@since
      AND NOT EXISTS (SELECT 1 FROM chat_held_result_turns h WHERE h.run_id=json_extract(m.metadata_blob,'$.tool_call.run_id'))
    UNION ALL SELECT 1 FROM chat_plans p WHERE p.session_id=@session_id AND p.turn_id=@turn_id AND p.hold_run_id IS NOT NULL
      AND MAX(COALESCE(p.resolved_at,0),COALESCE(p.execution_updated_at,0))>@since
      AND NOT EXISTS (SELECT 1 FROM chat_held_result_turns h WHERE h.run_id=p.hold_run_id) LIMIT 1`)
    .get({ session_id, turn_id, since }) !== undefined;
