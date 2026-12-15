/** 2026-12-02 (D-342 §27 item 4, the year time-lapse; the owner: "go ahead with all those still open items") — a close's
 *  request records hold its own days' requests. The year's "Your day" conversation carried each earlier close's completed
 *  record into every later evening, about 1.6k characters a check-in, until the 32-turn window held about 13k characters
 *  of days long recorded. Through the real orchestrator and chat store, the model a stub. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExecutionSource, ToolEntry } from '@recued/contracts';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { createNoticeConversationOpener } from '../chat-notices.js';
import { closingRecordsSince, createOpenClosings } from '../chat-closing-day.js';
import { requestEvidenceSince, type RequestExecutionEvidence, type RequestRecord } from '../chat-request-evidence.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const signature = { server_kind: 'recued' as const, version: '1', instance_id: 'd-343-records' };
/** A Saturday evening in Dublin. */
const NOW = Date.parse('2026-11-07T20:00:00Z');
const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const record: ToolEntry = { name: 'episode.record', tier: 1, description: 'Record a day.', classification: 'write',
  arg_schema: { type: 'object' }, topic_tags: [], concurrency_safe: false };

const fixture = () => {
  const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
  const key = new Uint8Array(32).fill(11);
  const store = createChatStore(db, () => key);
  const packets: Array<Record<string, any>> = [];
  let id = 0;
  const orchestrator = createChatOrchestrator({ chatStore: store, selfSignature: signature, mintId: () => `id-${String(++id)}`,
    registry: { list: () => [], listByTier: () => [], getByName: (name: string) => (name === record.name ? record : null),
      dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} },
    executeAiCall: async (_tool: unknown, input: Record<string, unknown>) => {
      packets.push(JSON.parse(String(input['llm.prompt'])) as Record<string, any>);
      return { body: { response: 'Noted.', events: [], tool_calls: [] } };
    },
    now: () => NOW, serverTimeZone: () => 'Europe/Dublin' } as never);
  const opener = createNoticeConversationOpener({ chatStore: store, signature, now: () => NOW - 3_600_000 });
  /** A day's record as an earlier close left it: the owner's request, its call, the call's settled result, the answer. */
  const recorded = async (session_id: string, turn: string, at: number, said: string, messenger?: ExecutionSource) => {
    const source = messenger ?? { channel: 'chat', actor: 'user_self', chat_session_id: session_id, turn_id: turn, user_id: 'local-owner' } as ExecutionSource;
    const base = { session_id, turn_id: turn, target_server: 'self', execution_source: source, source_lifecycle: 'finalized' as const,
      picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'test', model_id: 'test' } };
    // A messenger turn's own message is read when it was the connection's enrolled owner's (D-412).
    await store.appendMessage({ ...base, id: `${turn}-q`, role: 'user', content: said, ts: at, ...(messenger ? { sender_verified: true as const } : {}) });
    const call = await store.toolCalls!.start({ session_id, target_server: 'self', picker_at_send: base.picker_at_send, model_used: base.model_used,
      id: `${turn}-call`, turn_id: turn, role: 'tool', tool_name: record.name, content: `episode.record(${JSON.stringify({ title: said })})`,
      execution_source: source, ts: at + 1 });
    store.toolCalls!.hold(call);
    await store.appendMessage({ ...base, id: `${call}:result`, role: 'tool',
      content: `episode.record: ${JSON.stringify({ ok: true, result: { episode_id: `ep-${turn}` } })}`, ts: at + 2,
      tool_call_settlements: [{ message_id: call, state: 'succeeded' }] });
    await store.appendMessage({ ...base, id: `${turn}-a`, role: 'assistant', content: 'Recorded.', ts: at + 3 });
  };
  const records = (n: number): string => JSON.stringify(packets[n]?.request_execution_context ?? null);
  return { store, orchestrator, packets, opener, recorded, records };
};

describe('2026-12-02 (D-342 §27 item 4) — a close reads its own days\' request records', () => {
  it('leaves out an earlier day\'s completed record, and keeps the close\'s own day\'s', async () => {
    const f = fixture();
    const opened = await f.opener({ title: 'Close the day · Sat 7 Nov', text: '07:00 Run 5 km\n\nReply to this with what you did.' });
    await f.recorded(opened.session_id, 'thu', Date.parse('2026-11-05T20:05:00Z'), 'Ran 5 km on Thursday.');
    await f.recorded(opened.session_id, 'sat', Date.parse('2026-11-07T09:00:00Z'), 'Did my Spanish this morning.');
    await f.orchestrator.runTurn({ session_id: opened.session_id, message: 'Ran 5 km.', picker_state: { current: 'self' },
      reply_to_message_id: opened.message_id } as never);
    expect(String(f.packets[0]!.user_message)).toContain('Close the day · Sat 7 Nov');
    expect(f.records(0)).toContain('Did my Spanish this morning.');
    expect(f.records(0)).toContain('ep-sat');
    expect(f.records(0)).not.toContain('Thursday');
    expect(f.records(0)).not.toContain('ep-thu');
  });
  // The year's evenings came over Telegram: a reply to the notice there is a messenger turn (`runMessengerTurn`).
  it('on the messenger too: a reply to the evening notice there reads its own day\'s records', async () => {
    const f = fixture();
    const sid = 'messenger:telegram:42';
    f.store.createSession({ id: sid });
    const telegram = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as ExecutionSource;
    await f.recorded(sid, 'thu', Date.parse('2026-11-05T20:05:00Z'), 'Ran 5 km on Thursday.', telegram);
    await f.recorded(sid, 'sat', Date.parse('2026-11-07T09:00:00Z'), 'Did my Spanish this morning.', telegram);
    await f.orchestrator.runMessengerTurn({
      channel: { surface: 'messenger-telegram', onInbound: () => undefined, deliver: async () => undefined },
      sessionStore: f.orchestrator.sessionStore, owner_verified: true, native_reply_to: '801',
      native_reply_context: { message_id: 'n1', role: 'notice', text: 'Close the day · Sat 7 Nov\n07:00 Run 5 km\n\nReply to this with what you did.' },
      inbound: { session_id: sid, surface: 'messenger-telegram', text: 'Ran 5 km.', from: '42', source: telegram, dispatch_depth: 0, ts: NOW },
    } as never);
    expect(String(f.packets[0]!.user_message)).toContain('Close the day · Sat 7 Nov');
    expect(f.records(0)).toContain('ep-sat');
    expect(f.records(0)).not.toContain('ep-thu');
  });
  it('leaves a turn that closes nothing its records as they were', async () => {
    const f = fixture();
    const opened = await f.opener({ title: 'Close the day · Sat 7 Nov', text: '07:00 Run 5 km\n\nReply to this with what you did.' });
    await f.recorded(opened.session_id, 'thu', Date.parse('2026-11-05T20:05:00Z'), 'Ran 5 km on Thursday.');
    await f.orchestrator.runTurn({ session_id: opened.session_id, message: 'What did I record on Thursday?', picker_state: { current: 'self' } } as never);
    expect(f.records(0)).toContain('ep-thu');
  });
  it('starts at the close\'s first day in the owner\'s zone: a reply a day late keeps that day; a plan for today, none', () => {
    const quote = { title: 'Close the day · Fri 6 Nov', from: '2026-11-06', to: '2026-11-06' };
    expect(closingRecordsSince({ closing: { quote } }, 'Europe/Dublin')).toBe(Date.parse('2026-11-06T00:00:00Z'));
    expect(closingRecordsSince({ closing: { quote: { ...quote, from: '2026-07-06', to: '2026-07-06' } } }, 'Europe/Dublin'))
      .toBe(Date.parse('2026-07-05T23:00:00Z'));
    expect(closingRecordsSince({ closing: { quote: { ...quote, from: '2026-11-02' } } }, 'America/New_York')).toBe(Date.parse('2026-11-02T05:00:00Z'));
    // The turn after the record's yes, which carries no note (`records_from`).
    expect(closingRecordsSince({ records_from: quote }, 'Europe/Dublin')).toBe(Date.parse('2026-11-06T00:00:00Z'));
    // A reply to the morning's "Your day" that closed nothing yet, and a turn that is no close.
    expect(closingRecordsSince({ closing: { quote, tentative: true } }, 'Europe/Dublin')).toBeUndefined();
    expect(closingRecordsSince({}, 'Europe/Dublin')).toBeUndefined();
  });
  // The year run's fourth check-in: every close turn carried no earlier day's record but the one after the record's yes,
  // which carried 6.4k characters of them. It has no note (its close is over), and its records are the close's.
  it('gives the turn after a close\'s record was approved its close to read records by, and no note', async () => {
    const open = createOpenClosings(() => NOW, async () => false);
    const quote = 'Close the day · Sat 7 Nov\n07:00 Run 5 km\n\nReply to this with what you did.';
    const begun = await open.begin('s', JSON.stringify({ reply_to: { message_id: 'n1', role: 'notice', text: quote }, message: 'Ran 5 km.' }), '2026-11-07');
    expect(begun.closing?.quote.from).toBe('2026-11-07');
    open.end('s', begun.closing, ['episode.record']);
    const after = await open.begin('s', '[The owner answered the approval this conversation was waiting on.]', '2026-11-07', undefined, true);
    expect(after).toEqual({ line: '', records_from: begun.closing!.quote });
    // A conversation with no close open: nothing.
    expect(await open.begin('other', '[The owner answered the approval.]', '2026-11-07', undefined, true)).toEqual({ line: '' });
  });
});

describe('2026-12-02 — requestEvidenceSince', () => {
  const request = (id: string, at: number): RequestRecord => ({ request_id: id, message_id: `${id}-q`, text: `Request ${id}.`, received_at: at });
  const old = request('old', 10), today = request('today', 100), now = request('now', 150);
  const plan = (owner: RequestRecord) => ({ plan_id: `p-${owner.request_id}`, owner_request: owner, tool_name: 'episode.record', args: {} });
  const evidence = {
    current_request: now, successful_calls_for_current_request: [],
    earlier_requests: [old, today],
    successful_actions_for_earlier_requests: [old, today].map((r) => ({ invocation_id: `i-${r.request_id}`, completed_for_request_id: r.request_id,
      tool_name: 'episode.record', args: {}, result: {}, started_at: r.received_at, completed_at: r.received_at + 1 })),
    recorded_assistant_replies: [old, today].map((r) => ({ request_id: r.request_id, message_id: `${r.request_id}-a`, text: 'Recorded.', recorded_at: r.received_at + 2 })),
    unsuccessful_action_attempts: [old, today].map((r) => ({ invocation_id: `f-${r.request_id}`, request_id: r.request_id, owner_request: r })),
    resolved_action_outcomes: [old, today].map((r) => ({ invocation_id: `o-${r.request_id}`, request_id: r.request_id, owner_request: r })),
    completed_held_actions: { observation: 'available', observed_at: 150, scope: 'recent_same_session_owner_held_actions', incomplete: false,
      actions: [plan(old), plan(today)] },
    cancelled_approvals: { observation: 'available', observed_at: 150, scope: 'recent_same_session_owner_proposals', incomplete: false,
      plans: [plan(old), plan(today)] },
    unconfirmed_held_actions: { observation: 'available', observed_at: 150, scope: 'recent_same_session_owner_held_actions', incomplete: false,
      actions: [plan(old)] },
    pending_approvals: { observation: 'available', observed_at: 150, scope: 'same_session_registered_tools', incomplete: false, plans: [plan(old)] },
    approved_actions: { observation: 'available', observed_at: 150, scope: 'same_session_approved_not_dispatched', incomplete: false, actions: [plan(old)] },
  } as unknown as RequestExecutionEvidence;
  const ids = (list: ReadonlyArray<{ request_id?: string; completed_for_request_id?: string; owner_request?: RequestRecord }> | undefined) =>
    (list ?? []).map((row) => row.owner_request?.request_id ?? row.request_id ?? row.completed_for_request_id);
  it('keeps what was asked from `since` on, and what still waits, is approved, or ran unconfirmed, whatever its day', () => {
    const kept = requestEvidenceSince(evidence, 50);
    expect(kept.current_request).toBe(now);
    expect(ids(kept.earlier_requests)).toEqual(['today']);
    expect(ids(kept.successful_actions_for_earlier_requests)).toEqual(['today']);
    expect(ids(kept.recorded_assistant_replies)).toEqual(['today']);
    expect(ids(kept.unsuccessful_action_attempts)).toEqual(['today']);
    expect(ids(kept.resolved_action_outcomes)).toEqual(['today']);
    expect(ids(kept.completed_held_actions?.actions)).toEqual(['today']);
    expect(ids(kept.cancelled_approvals?.plans)).toEqual(['today']);
    // Whatever its day.
    expect(ids(kept.unconfirmed_held_actions?.actions)).toEqual(['old']);
    expect(ids(kept.pending_approvals?.plans)).toEqual(['old']);
    expect(ids(kept.approved_actions?.actions)).toEqual(['old']);
    // A state it did not hold stays absent; from the first request on, every record stays.
    expect(requestEvidenceSince({ ...evidence, completed_held_actions: undefined }, 50)).not.toHaveProperty('completed_held_actions.actions');
    expect(requestEvidenceSince(evidence, 10)).toEqual(evidence);
  });
});
