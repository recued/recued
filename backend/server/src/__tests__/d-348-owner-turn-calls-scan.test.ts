import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatToolCall, ExecutionSource } from '@recued/contracts';

import { ChatVaultLockedError, createChatStore, ensureChatSchema } from '../storage/chat-store.js';

// D-348 §8 slice 0 — the scan the dark measure reads the owner's own turns with.

const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const at = 1_800_000_000_000;
const KEY = new Uint8Array(32).fill(7);
const picker = { display_name: 'Self', signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } } as const;

const owner = (session: string, turn: string): ExecutionSource =>
  ({ channel: 'chat', actor: 'user_self', chat_session_id: session, user_id: 'local-owner', turn_id: turn });
const telegram: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as ExecutionSource;
const scheduled = (session: string, turn: string): ExecutionSource => ({
  // A real scheduled prompt's source: its schedule named twice, as `isExecutionSource` requires, else the row is
  // stored as nobody's and this case would test nothing.
  channel: 'schedule', actor: 'system', schedule_id: 'sch_1', cron: '0 9 * * *', chat_session_id: session, turn_id: turn,
  prompt_schedule: { schedule_id: 'sch_1', occurrence_id: 'occ_1', revision: 1, due_at: at, cron: '0 9 * * *' },
} as ExecutionSource);
const underContract = (session: string, turn: string): ExecutionSource =>
  ({ channel: 'chat', actor: 'user_self', chat_session_id: session, user_id: 'local-owner', turn_id: turn, contract_id: 'ctr_household' });

const call = (tool_name: string, args: unknown, extra: Partial<ChatToolCall> = {}): ChatToolCall =>
  ({ tool_name, tier: tool_name.includes('/') ? 2 : 1, args, status: 'ok', started_at: at, completed_at: at + 1, ...extra });
const forward = (record_id: string): ChatToolCall[] => [
  call('mail.read', { slug: 'work', record_id }),
  call('recued-core/send-composed-mail', { to: 'accountant@example.com', subject: 'Fwd: bill', body: 'Here it is.' }, { run_id: `run_${record_id}` }),
];

const fixture = () => {
  const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
  let key: Uint8Array | null = KEY;
  const chat = createChatStore(db, () => key);
  for (const id of ['app', 'msg', 'sched', 'door']) chat.createSession({ id, now: at });
  let ts = at;
  const turn = async (input: {
    session: string; turn: string | undefined; source: ExecutionSource; calls: ChatToolCall[];
    sender_verified?: boolean; lifecycle?: 'finalized' | 'pending';
  }): Promise<string> => {
    const base = {
      session_id: input.session, target_server: 'self' as const, picker_at_send: picker,
      model_used: { provider: 'test', model_id: 'test' },
      execution_source: input.source, ...(input.turn !== undefined ? { turn_id: input.turn } : {}),
    };
    const id = `${input.session}-${input.turn ?? 'legacy'}-${++ts}`;
    // Only the owner's own message can be pending: the turn is still running.
    await chat.appendMessage({ ...base, id: `${id}-u`, role: 'user', content: 'Forward this to my accountant.', ts,
      source_lifecycle: input.lifecycle ?? 'finalized',
      ...(input.sender_verified !== undefined ? { sender_verified: input.sender_verified } : {}) } as never);
    await chat.appendMessage({ ...base, id: `${id}-a`, role: 'assistant', content: 'Sent.', ts: ++ts, tool_calls: input.calls,
      source_lifecycle: 'finalized' } as never);
    return `${id}-a`;
  };
  return { db, chat, turn, lock: () => { key = null; } };
};

const scanAll = async (chat: ReturnType<typeof fixture>['chat'], limit = 256) => {
  const rows: { session_id: string; turn_id: string; calls: readonly ChatToolCall[] }[] = [];
  let after: { ts: number; message_id: string } | undefined, pages = 0;
  for (;;) {
    const page = await chat.scanOwnerTurnCalls!({ ...(after ? { after } : {}), limit, max_ms: 250 });
    rows.push(...page.rows); pages++;
    if (page.next === undefined) return { rows, pages };
    after = page.next;
  }
};

describe('D-348 §8 slice 0 — scanOwnerTurnCalls reads the owner\'s own turns, and only theirs', () => {
  it('reads the app chat as the owner and a messenger turn from the enrolled owner, with their calls', async () => {
    const { chat, turn } = fixture();
    await turn({ session: 'app', turn: 't1', source: owner('app', 't1'), calls: forward('m1') });
    await turn({ session: 'msg', turn: 'm1', source: telegram, sender_verified: true, calls: forward('m2') });
    const { rows } = await scanAll(chat);
    expect(rows.map(row => [row.session_id, row.turn_id])).toEqual([['app', 't1'], ['msg', 'm1']]);
    expect(rows[0]!.calls.map(c => c.tool_name)).toEqual(['mail.read', 'recued-core/send-composed-mail']);
    expect(rows[0]!.calls[0]!.args).toEqual({ slug: 'work', record_id: 'm1' });
    expect(rows[1]!.calls[1]!.run_id).toBe('run_m2');
  });

  it('leaves out a scheduled prompt, a turn under a contract, a messenger sender who is not the owner, a pending turn and rows from before turns were kept', async () => {
    const { db, chat, turn } = fixture();
    await turn({ session: 'sched', turn: 's1', source: scheduled('sched', 's1'), calls: forward('m1') });
    await turn({ session: 'door', turn: 'c1', source: underContract('door', 'c1'), calls: forward('m2') });
    await turn({ session: 'msg', turn: 'm2', source: telegram, sender_verified: false, calls: forward('m3') });
    await turn({ session: 'app', turn: 'p1', source: owner('app', 'p1'), calls: forward('m4'), lifecycle: 'pending' });
    await turn({ session: 'app', turn: undefined, source: owner('app', 'legacy'), calls: forward('m5') });
    await turn({ session: 'app', turn: 't9', source: owner('app', 't9'), calls: forward('m6') });
    const { rows } = await scanAll(chat);
    expect(rows.map(row => row.turn_id)).toEqual(['t9']);
    // The scheduled prompt's own message is filed with the owner's (recall reads it), as the schedule's.
    expect(db.prepare(`SELECT recall_eligibility, contributor FROM chat_messages WHERE session_id = 'sched' AND role = 'user'`).get())
      .toEqual({ recall_eligibility: 'chat:owner_authenticated', contributor: 'tool_result' });
  });

  it('pages oldest first, at most `limit` rows a page, and says when nothing follows', async () => {
    const { chat, turn } = fixture();
    for (let i = 1; i <= 5; i++) await turn({ session: 'app', turn: `t${i}`, source: owner('app', `t${i}`), calls: forward(`m${i}`) });
    const { rows, pages } = await scanAll(chat, 2);
    expect(rows.map(row => row.turn_id)).toEqual(['t1', 't2', 't3', 't4', 't5']);
    expect(pages).toBe(3);
  });

  it('stops on the clock after at least one row, and never says the history ran out when it did', async () => {
    const { chat, turn } = fixture();
    for (let i = 1; i <= 3; i++) await turn({ session: 'app', turn: `t${i}`, source: owner('app', `t${i}`), calls: forward(`m${i}`) });
    let clock = 0;
    const page = await chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 50, now: () => (clock += 100) });
    expect(page.rows.map(row => row.turn_id)).toEqual(['t1']);
    expect(page.partial).toBe(true);
    expect(page.next).toBeDefined();
    const rest = await chat.scanOwnerTurnCalls!({ after: page.next!, limit: 256, max_ms: 250 });
    expect(rest.rows.map(row => row.turn_id)).toEqual(['t2', 't3']);
    expect(rest.partial).toBe(false);
    expect(rest.next).toBeUndefined();
  });

  it('cannot look while the vault is locked, and says so rather than reading nothing', async () => {
    const { chat, turn, lock } = fixture();
    await turn({ session: 'app', turn: 't1', source: owner('app', 't1'), calls: forward('m1') });
    lock();
    await expect(chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 250 })).rejects.toBeInstanceOf(ChatVaultLockedError);
  });

  it('counts a row whose calls cannot be read back, and skips it', async () => {
    const { db, chat, turn } = fixture();
    const broken = await turn({ session: 'app', turn: 't1', source: owner('app', 't1'), calls: forward('m1') });
    await turn({ session: 'app', turn: 't2', source: owner('app', 't2'), calls: forward('m2') });
    db.prepare(`UPDATE chat_messages SET tool_calls_blob = 'not-a-sealed-blob' WHERE message_id = ?`).run(broken);
    const page = await chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 250 });
    expect(page.rows.map(row => row.turn_id)).toEqual(['t2']);
    expect(page.unreadable).toBe(1);
  });

  it('says how far it read, even when what it read last did not read back, so no row is read twice', async () => {
    const { db, chat, turn } = fixture();
    await turn({ session: 'app', turn: 't1', source: owner('app', 't1'), calls: forward('m1') });
    const broken = await turn({ session: 'app', turn: 't2', source: owner('app', 't2'), calls: forward('m2') });
    db.prepare(`UPDATE chat_messages SET tool_calls_blob = 'not-a-sealed-blob' WHERE message_id = ?`).run(broken);
    const page = await chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 250 });
    expect(page.next).toBeUndefined();
    expect(page.through?.message_id).toBe(broken);
    const after = await chat.scanOwnerTurnCalls!({ after: page.through!, limit: 256, max_ms: 250 });
    expect(after).toMatchObject({ rows: [], unreadable: 0 });
    expect(after.through).toBeUndefined();
  });

  it('under `settled`, reads nothing at or after a turn still running, and passes one abandoned', async () => {
    const { chat, turn } = fixture();
    await turn({ session: 'app', turn: 't1', source: owner('app', 't1'), calls: forward('m1') });
    await turn({ session: 'app', turn: 't2', source: owner('app', 't2'), calls: forward('m2'), lifecycle: 'pending' });
    await turn({ session: 'msg', turn: 't3', source: owner('msg', 't3'), calls: forward('m3') });
    // An hour on, the second turn is still running: the first is read, and the scan holds there.
    const running = await chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 250, now: () => at + 3_600_000,
      settled: { pending_max_age_ms: 86_400_000 } });
    expect(running.rows.map(row => row.turn_id)).toEqual(['t1']);
    expect(running.next).toBeUndefined();
    // Without it, the third would be read now, and the second, once it finished, never: it comes before.
    expect((await chat.scanOwnerTurnCalls!({ limit: 256, max_ms: 250 })).rows.map(row => row.turn_id)).toEqual(['t1', 't3']);
    // Two days on, the second is abandoned: it holds nothing.
    const abandoned = await chat.scanOwnerTurnCalls!({ after: running.through!, limit: 256, max_ms: 250,
      now: () => at + 2 * 86_400_000, settled: { pending_max_age_ms: 86_400_000 } });
    expect(abandoned.rows.map(row => row.turn_id)).toEqual(['t3']);
  });
});
