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
  return { db, store, purge, conversation, removed, rows, setRemove: (next: typeof remove) => { remove = next; } };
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

  it("is offered only with the chat tables and the owner's delete", () => {
    const w = world();
    expect(w.purge.available()).toBe(true);
    w.setRemove(undefined);
    expect(w.purge.available()).toBe(false);
    expect(createConversationsPurge({ db: new Database(':memory:'), deleteConversation: () => async () => true }).available()).toBe(false);
  });
});
