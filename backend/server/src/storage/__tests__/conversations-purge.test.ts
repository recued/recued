/** D-403 slice 5 — the owner deletes conversations last active before a date (`../conversations-purge.ts`),
 *  over the real chat store with foreign keys on (as the server opens it), the real tables of everything
 *  that can hold a conversation, and the owner's own delete (`deleteChatSession`). */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecuedServerSignature } from '@recued/contracts';

import { deleteChatSession, type ChatSessionDeleteDeps } from '../../chat-handler.js';
import { createChatMessengerBridge } from '../../chat-messenger-bridge.js';
import { ensureMailChatFollowUpSchema } from '../../mail-chat-door/follow-ups.js';
import { createMailThreadReplyPrepareStore } from '../../mail-thread-reply-prepare.js';
import { createPromptSchedules } from '../../prompt-schedules.js';
import { createRecordChatStore } from '../../record-chat-service.js';
import { ensureHeldResultSchema } from '../chat-held-result-store.js';
import { createChatStore, ensureChatSchema } from '../chat-store.js';
import { createChatTurnQueueStore } from '../chat-turn-queue-store.js';
import { createConversationsPurge } from '../conversations-purge.js';
import { createPreapprovalCodec } from '../preapproval-codec.js';
import { createAiAutomationStore } from '../../ai-automation/ai-automation-store.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const signature: RecuedServerSignature = { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' };

const cleanups: Array<() => void> = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });

const world = () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  cleanups.push(() => db.close());
  ensureChatSchema(db);
  const store = createChatStore(db);
  // Every table that can hold a conversation, made by its own module.
  const queue = createChatTurnQueueStore(db);
  ensureHeldResultSchema(db);
  const bridge = createChatMessengerBridge({ db, store, pollMs: 60_000 });
  cleanups.push(() => bridge.close());
  // Its table, as the module makes it; the queue is asked only to take the schedule's turns.
  createPromptSchedules({ db, store, queue: { register: () => {} } as never, instanceId: 'inst-test', runTurn: vi.fn() as never, readPlans: async () => [] });
  void queue;
  createRecordChatStore(db);
  createMailThreadReplyPrepareStore(db, () => NOW);
  ensureMailChatFollowUpSchema(db);
  const automation = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);

  const conversation = async (id: string, daysAgo: number, words = 'hello') => {
    store.createSession({ id, title: id, now: NOW - daysAgo * DAY });
    await store.appendMessage({ id: `${id}-q`, session_id: id, role: 'user', content: words, ts: NOW - daysAgo * DAY,
      target_server: 'self', picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'local', model_id: 'fixture' } });
    await store.appendMessage({ id: `${id}-a`, session_id: id, role: 'assistant', content: `${words} back`, ts: NOW - daysAgo * DAY,
      target_server: 'self', picker_at_send: { display_name: 'Self', signature }, model_used: { provider: 'local', model_id: 'fixture' } });
    // The prompt sent to the model for the answer.
    db.prepare('INSERT INTO chat_egress (message_id, call_index, prompt_encrypted, model_id, ts) VALUES (?, 0, ?, ?, ?)')
      .run(`${id}-a`, Buffer.alloc(4_000, 1), 'fixture', NOW - daysAgo * DAY);
    // Its last activity, as the store keeps it.
    db.prepare('UPDATE chat_sessions SET last_active_at = ? WHERE session_id = ?').run(NOW - daysAgo * DAY, id);
  };
  const deps: ChatSessionDeleteDeps = { store, orchestrator: {} as never, auditLog: { logActivity: vi.fn(async () => {}) } as never };
  const removed: string[] = [];
  let remove: ((id: string) => Promise<boolean>) | undefined = async (id) => { removed.push(id); return deleteChatSession(deps, id, { audit: false }); };
  const purge = createConversationsPurge({ db, deleteConversation: () => remove });
  const rows = (table: string, column = 'session_id') => (db.prepare(`SELECT ${column} AS id FROM ${table} ORDER BY 1`).all() as Array<{ id: string }>).map((r) => r.id);
  return { db, store, purge, conversation, removed, rows, automation, setRemove: (next: typeof remove) => { remove = next; } };
};

describe('D-403 slice 5 — conversations last active before a date', () => {
  it('takes the old ones nothing uses, with their messages and prompts; keeps every one in use, whatever its date', async () => {
    const w = world();
    for (const [id, days] of [['old-a', 200], ['old-b', 150], ['recent', 10], ['scheduled', 300], ['chat-app', 300], ['running', 300],
      ['records-chat', 300], ['follows-thread', 300], ['watched-run', 300], ['held-run', 300]] as const) await w.conversation(id, days);
    const at = NOW - 300 * DAY;
    w.db.prepare("INSERT INTO chat_prompt_schedules (schedule_id, session_id, revision, enabled, next_run_at, payload, creation_hash) VALUES ('sch', 'scheduled', 1, 0, NULL, '{}', 'h')").run();
    w.db.prepare("INSERT INTO chat_messenger_bindings (binding_id, session_id, vendor, recipient, account) VALUES ('b1', 'chat-app', 'telegram', '42', 'bot')").run();
    w.db.prepare("INSERT INTO chat_turn_queue (turn_id, session_id, family, status, fingerprint, payload, created_at) VALUES ('t1', 'running', 'chat', 'running', 'f', '{}', ?)").run(at);
    w.db.prepare("INSERT INTO record_chats (record_key, chat_session_id, created_at) VALUES ('records:task:1', 'records-chat', ?)").run(at);
    w.db.prepare("INSERT INTO mail_thread_reply_prepare (session_id, enabled_by, enabled_at, handled_until, day_start, updated_at) VALUES ('follows-thread', 'owner', ?, ?, ?, ?)").run(at, at, at, at);
    w.db.prepare("INSERT INTO mail_chat_watched_runs (run_id, session_id, turn_id, tool_name, picker_json, watched_at) VALUES ('r1', 'watched-run', 't', 'tool', '{}', ?)").run(at);
    w.db.prepare("INSERT INTO chat_held_run_watches (run_id, session_id, turn_id, tool_name, called_at) VALUES ('r2', 'held-run', 't', 'tool', ?)").run(at);

    const before = NOW - 100 * DAY;
    const counted = w.purge.count(before);
    expect(counted).toMatchObject({ items: 2, kept: 7, oldest_at: NOW - 200 * DAY, newest_at: NOW - 150 * DAY });
    // Two conversations' messages and the two prompts sent for them.
    expect(counted.bytes).toBeGreaterThan(8_000);
    expect(await w.purge.purge(before)).toEqual({ deleted: 2, blocked: 0, bytes_freed: counted.bytes });
    expect(w.removed).toEqual(['old-a', 'old-b']);
    expect(w.rows('chat_sessions')).toEqual(['chat-app', 'follows-thread', 'held-run', 'recent', 'records-chat', 'running', 'scheduled', 'watched-run']);
    // Their messages and the prompts went with them; the rest kept theirs.
    expect(w.rows('chat_messages').filter((id) => id.startsWith('old-'))).toEqual([]);
    expect(w.rows('chat_egress', 'message_id').filter((id) => id.startsWith('old-'))).toEqual([]);
    expect(w.rows('chat_egress', 'message_id')).toHaveLength(8);
    expect(w.purge.count(before)).toMatchObject({ items: 0, kept: 7 });
  });

  it('⛔ a conversation used again while the purge runs stays', async () => {
    const w = world();
    await w.conversation('first', 300); await w.conversation('second', 200);
    const real = (id: string) => deleteChatSession({ store: w.store, orchestrator: {} as never, auditLog: { logActivity: async () => {} } as never }, id, { audit: false });
    // The owner writes in the second while the first is deleted.
    w.setRemove(async (id) => { w.db.prepare('UPDATE chat_sessions SET last_active_at = ? WHERE session_id = ?').run(NOW, 'second'); return real(id); });
    expect(await w.purge.purge(NOW - 100 * DAY)).toMatchObject({ deleted: 1, blocked: 1 });
    expect(w.rows('chat_sessions')).toEqual(['second']);
  });

  it('a run the mail door has followed, a delivery sent and a turn done keep nothing', async () => {
    const w = world();
    await w.conversation('done', 300);
    const at = NOW - 300 * DAY;
    w.db.prepare("INSERT INTO mail_chat_watched_runs (run_id, session_id, turn_id, tool_name, picker_json, watched_at, followed_at) VALUES ('r1', 'done', 't', 'tool', '{}', ?, ?)").run(at, at);
    w.db.prepare("INSERT INTO chat_turn_queue (turn_id, session_id, family, status, fingerprint, payload, created_at) VALUES ('t1', 'done', 'chat', 'completed', 'f', '{}', ?)").run(at);
    expect(w.purge.count(NOW - 100 * DAY)).toMatchObject({ items: 1, kept: 0 });
  });

  it('D-410 slice 3 — an AI automation\'s case goes with its Chat; a Chat whose case has a message waiting for its turn stays', async () => {
    const w = world();
    await w.conversation('case-done', 300); await w.conversation('case-waiting', 300);
    for (const [session, thread] of [['case-done', 'th-1'], ['case-waiting', 'th-2']] as const) {
      const { case: held } = w.automation.claimSync({ thread_key: thread, dish_id: 'dsh_desk', sender: 'ana@shop.example', slug: 'work', thread_id: thread });
      await w.automation.rate(held.case_id, { rank: 'normal', rated: 'normal', forged: false, variables: {}, chat_session_id: session });
      w.automation.enqueue({ dish_id: 'dsh_desk', slug: 'work', record_id: `mail:${thread}`, case_id: held.case_id });
    }
    // The first case's message has had its turn; the second's still waits for one (Pause AI, say).
    w.automation.settle({ dish_id: 'dsh_desk', slug: 'work', record_id: 'mail:th-1' }, 'queued', { turn_id: 't-1' });
    expect(w.purge.count(NOW - 100 * DAY)).toMatchObject({ items: 1, kept: 1 });
    expect(await w.purge.purge(NOW - 100 * DAY)).toMatchObject({ deleted: 1, blocked: 0 });
    expect(w.rows('chat_sessions')).toEqual(['case-waiting']);
    // The case and its message went with their Chat, which frees the thread; the waiting one's are kept.
    expect(w.rows('ai_automation_cases', 'thread_key')).toEqual(['th-2']);
    expect(w.rows('ai_automation_messages', 'record_id')).toEqual(['mail:th-2']);
  });

  it('D-410 slice 4a — a Chat whose case waits on its customer stays until its timer has run; a closed case keeps nothing', async () => {
    const w = world();
    await w.conversation('case-waiting', 300); await w.conversation('case-closed', 300);
    for (const [session, thread] of [['case-waiting', 'th-1'], ['case-closed', 'th-2']] as const) {
      const { case: held } = w.automation.claimSync({ thread_key: thread, dish_id: 'dsh_desk', sender: 'ana@shop.example', slug: 'work', thread_id: thread });
      await w.automation.rate(held.case_id, { rank: 'normal', rated: 'normal', forged: false, variables: {}, chat_session_id: session });
      // A reply went out in each, so each waits on the customer: a reminder after 2 days, a close after 7.
      w.automation.step(held.case_id, { kind: 'reply_sent', at: NOW - 300 * DAY, by: 'automation', offers_fix: false });
    }
    const closed = w.automation.caseByThread('th-2')!;
    w.automation.step(closed.case_id, { kind: 'timer', at: NOW - 290 * DAY });
    expect(w.automation.caseById(closed.case_id)).toMatchObject({ state: 'closed' });
    expect(w.automation.caseById(closed.case_id)!.timer_at).toBeUndefined();
    expect(w.purge.count(NOW - 100 * DAY)).toMatchObject({ items: 1, kept: 1 });
    expect(await w.purge.purge(NOW - 100 * DAY)).toMatchObject({ deleted: 1, blocked: 0 });
    expect(w.rows('chat_sessions')).toEqual(['case-waiting']);
    expect(w.rows('ai_automation_cases', 'thread_key')).toEqual(['th-1']);
  });

  it('D-410 slice 12e, its third part — a Chat whose case has a contractor\'s answer waiting for its pass stays; its thread goes with it', async () => {
    const w = world();
    await w.conversation('answer-read', 300); await w.conversation('answer-waiting', 300);
    for (const [session, thread] of [['answer-read', 'th-1'], ['answer-waiting', 'th-2']] as const) {
      const { case: held } = w.automation.claimSync({ thread_key: thread, dish_id: 'dsh_desk', sender: 'sam@mail.example', slug: 'work', thread_id: thread });
      await w.automation.rate(held.case_id, { rank: 'normal', rated: 'normal', forged: false, variables: {}, chat_session_id: session });
      // Recued's email to the contractor, its thread joined to the case, and their answer in it handed to its pass.
      w.automation.noteContractorThread({ reconciliation_id: `aiar_${thread}`, case_id: held.case_id, repair_at: NOW - 300 * DAY, to: 'joe@plumbing.example' });
      expect(w.automation.contractorThreadLanded(`aiar_${thread}`, `joe-${thread}`)).toBe(held.case_id);
      w.automation.enqueueContractorReply({ dish_id: 'dsh_desk', slug: 'work', record_id: `mail:joe-${thread}`, case_id: held.case_id });
    }
    // The first answer has been read; the second still waits for its pass (Pause AI, say).
    w.automation.settleContractorReply({ dish_id: 'dsh_desk', slug: 'work', record_id: 'mail:joe-th-1' }, 'done');
    expect(w.purge.count(NOW - 100 * DAY)).toMatchObject({ items: 1, kept: 1 });
    expect(await w.purge.purge(NOW - 100 * DAY)).toMatchObject({ deleted: 1, blocked: 0 });
    expect(w.rows('chat_sessions')).toEqual(['answer-waiting']);
    // The read one's case, its contractor's thread and its answer went with their Chat; the waiting one's are kept.
    expect(w.rows('ai_automation_case_threads', 'thread_key')).toEqual(['joe-th-2']);
    expect(w.rows('ai_automation_contractor_replies', 'record_id')).toEqual(['mail:joe-th-2']);
  });

  it('D-410 slice 12g, its third part — a comment case\'s Chat with a comment waiting for its pass stays; one worked goes with its case', async () => {
    const w = world();
    await w.conversation('comments-done', 300); await w.conversation('comments-waiting', 300);
    for (const [session, thread] of [['comments-done', 'Ugx1'], ['comments-waiting', 'Ugx2']] as const) {
      const opened = await w.automation.openCommentCase({ dish_id: 'dsh_channel', connection: 'ana-youtube',
        thread: { thread_id: thread }, author: { name: 'Ana', channel_id: 'UCana0000000000000000000' }, since: NOW - 400 * DAY });
      w.automation.attachChat(opened!.case.case_id, session);
      await w.automation.takeCommentThread(opened!.case.case_id, { thread_id: thread, can_reply: true, comments: [{
        comment_id: thread, author: { name: 'Ana', channel_id: 'UCana0000000000000000000' }, text: 'Hello?', published_at: NOW - 300 * DAY,
      }] }, 'UCowner00000000000000000');
    }
    // The first case's comment has had its pass; the second's still waits for one (no model yet, say).
    w.automation.doneComment(w.automation.commentCaseOf('ana-youtube', 'Ugx1')!.case_id, 'Ugx1');
    expect(w.purge.count(NOW - 100 * DAY)).toMatchObject({ items: 1, kept: 1 });
    expect(await w.purge.purge(NOW - 100 * DAY)).toMatchObject({ deleted: 1, blocked: 0 });
    expect(w.rows('chat_sessions')).toEqual(['comments-waiting']);
    // The worked one's case and its comment went with their Chat; the waiting one's are kept.
    expect(w.rows('ai_automation_cases', 'thread_key')).toEqual(['comment:ana-youtube:Ugx2']);
    expect(w.rows('ai_automation_comments', 'comment_id')).toEqual(['Ugx2']);
  });

  it("is offered only with the chat tables and the owner's delete", () => {
    const w = world();
    expect(w.purge.available()).toBe(true);
    w.setRemove(undefined);
    expect(w.purge.available()).toBe(false);
    expect(createConversationsPurge({ db: new Database(':memory:'), deleteConversation: () => async () => true }).available()).toBe(false);
  });
});
