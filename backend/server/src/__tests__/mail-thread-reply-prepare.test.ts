/** D-408 slice 8 — an answer prepared for each new reply in a thread's Chat, once the owner turns it on there.
 *  Bounded as the owner's cost worry asked: one turn per burst once the thread is quiet, a daily cap per Chat, only
 *  while the owner who turned it on is paired and the server is not paused; each burst claimed before its turn is sent
 *  and never retried. Over the real store, with a scripted mailbox and turn. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReminderMailReference } from '@recued/contracts';

import {
  createMailThreadReplyPrepareRuntime, createMailThreadReplyPrepareStore, MAIL_THREAD_REPLY_PREPARE_DAILY_MAX,
  MAIL_THREAD_REPLY_PREPARE_MESSAGE, MAIL_THREAD_REPLY_PREPARE_QUIET_MS,
} from '../mail-thread-reply-prepare.js';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const reply = (record_id: string, received_at: number): ReminderMailReference =>
  ({ slug: 'gmail', record_id, source_id: `src-${record_id}`, received_at, incarnation: 'enrolled:gmail' });

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

const fixture = () => {
  let clock = 10 * DAY;
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  const store = createMailThreadReplyPrepareStore(db, () => clock);
  const inbox: ReminderMailReference[] = [];
  const sends: Array<{ session_id: string; title: string; message: string; reply: ReminderMailReference }> = [];
  const answered = new Set<string>();
  const notify = vi.fn(async (..._args: unknown[]) => {});
  const state = { quiet: false, paused: false, sendFails: false, revoked: false, held: false };
  const heldAsked: string[] = [];
  const owner = () => { if (state.revoked) throw new Error('This paired webclient was revoked.'); };
  const runtime = createMailThreadReplyPrepareRuntime({
    store,
    newReplies: async (_session, after) => inbox.filter(item => item.received_at > after)
      .sort((a, b) => b.received_at - a.received_at),
    validateOwner: () => { owner(); return owner; },
    title: () => 'Lease renewal',
    send: async (args) => {
      if (state.sendFails) throw new Error('The turn did not start.');
      sends.push(args);
      return { turn_id: `turn-${String(sends.length)}` };
    },
    answered: async (_session, turnId) => answered.has(turnId),
    threadHeld: (newest) => { heldAsked.push(newest.record_id); return state.held; },
    auditLog: { logActivity: async () => undefined },
    notifier: { notify: notify as never },
    canRun: () => !state.paused, isQuiet: () => state.quiet, now: () => clock,
    getPublicBaseUrl: () => 'https://home.example',
  });
  cleanups.push(() => { void runtime.stop(); });
  const arrive = (id: string) => { inbox.push(reply(id, clock)); };
  const advance = (ms: number) => { clock += ms; };
  /** The last turn answered, and its alert sent. */
  const answer = async () => { answered.add(`turn-${String(sends.length)}`); await runtime.tick(); };
  return { store, sends, notify, runtime, state, arrive, advance, answer, heldAsked };
};

describe('D-408 slice 8 — an answer for each new reply', () => {
  it('is off until turned on, and then answers only replies that arrive after it was turned on', async () => {
    const f = fixture();
    f.arrive('before');
    f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    f.store.enable('chat-1', 'token-1');
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    expect(f.store.state('chat-1')).toEqual({ enabled: true, today: 0, limit: MAIL_THREAD_REPLY_PREPARE_DAILY_MAX });
  });

  it('gives a burst of replies one turn, once the thread has been quiet, about the newest', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.advance(MIN); f.arrive('r1');
    f.advance(MIN); f.arrive('r2');
    f.advance(MIN); f.arrive('r3');
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    await f.runtime.tick();
    expect(f.sends).toEqual([{ session_id: 'chat-1', title: 'Lease renewal', message: MAIL_THREAD_REPLY_PREPARE_MESSAGE,
      reply: expect.objectContaining({ record_id: 'r3' }) }]);
    expect(f.store.state('chat-1').today).toBe(1);
  });

  it('alerts once the answer is in, naming the reply by its ids, and waits out quiet hours', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.advance(MIN); f.arrive('r1'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.sends).toHaveLength(1);
    f.state.quiet = true;
    await f.answer();
    expect(f.notify).not.toHaveBeenCalled();
    f.state.quiet = false;
    await f.runtime.tick();
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(f.notify.mock.calls[0]![0]).toEqual({ title: 'Reply ready to review',
      text: 'A new reply arrived in a conversation you follow in Chat. Chat read it and proposed an answer. Nothing was sent.',
      link_url: 'https://home.example/#chat/session/chat-1', mail_ref: { slug: 'gmail', record_id: 'r1' } });
    await f.runtime.tick();
    expect(f.notify).toHaveBeenCalledTimes(1);
  });

  it('stops at the day\'s cap, and counts again a day later', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    for (let i = 1; i <= MAIL_THREAD_REPLY_PREPARE_DAILY_MAX + 1; i += 1) {
      f.advance(MIN); f.arrive(`r${String(i)}`); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
      await f.runtime.tick();
      await f.answer();
    }
    expect(f.sends).toHaveLength(MAIL_THREAD_REPLY_PREPARE_DAILY_MAX);
    expect(f.store.state('chat-1').today).toBe(MAIL_THREAD_REPLY_PREPARE_DAILY_MAX);
    f.advance(DAY);
    await f.runtime.tick();
    expect(f.sends).toHaveLength(MAIL_THREAD_REPLY_PREPARE_DAILY_MAX + 1);
    expect(f.sends.at(-1)!.reply.record_id).toBe(`r${String(MAIL_THREAD_REPLY_PREPARE_DAILY_MAX + 1)}`);
  });

  it('D-410 slice 3 — passes over a burst an AI automation answers: no turn, none later, and the day keeps its count', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.state.held = true;
    f.advance(MIN); f.arrive('r1'); f.advance(MIN); f.arrive('r2'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.heldAsked).toEqual(['r2']);
    expect(f.sends).toEqual([]);
    expect(f.store.state('chat-1').today).toBe(0);
    // The automation's case closes: the burst it answered is not answered again.
    f.state.held = false;
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    // A reply after that is the Chat's again, and the first to count.
    f.advance(MIN); f.arrive('r3'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.sends.map((send) => send.reply.record_id)).toEqual(['r3']);
    expect(f.store.state('chat-1').today).toBe(1);
  });

  it('⛔ never retries a burst whose turn failed to start', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.advance(MIN); f.arrive('r1'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    f.state.sendFails = true;
    await f.runtime.tick();
    // It was claimed (counted against the day), and its turn did not start.
    expect(f.store.state('chat-1').today).toBe(1);
    f.state.sendFails = false;
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    f.advance(MIN); f.arrive('r2'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.sends.map(send => send.reply.record_id)).toEqual(['r2']);
  });

  it('⛔ runs nothing while the server is paused, or once the owner who turned it on is revoked', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.advance(MIN); f.arrive('r1'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    f.state.paused = true;
    await f.runtime.tick();
    f.state.paused = false;
    f.state.revoked = true;
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    expect(f.store.state('chat-1').today).toBe(0);
    // The reply was due all along: with the owner paired again it gets its turn.
    f.state.revoked = false;
    await f.runtime.tick();
    expect(f.sends.map(send => send.reply.record_id)).toEqual(['r1']);
  });

  it('⛔ the store\'s claim holds on its own: once per burst, one turn at a time, and the day\'s cap', () => {
    let clock = 10 * DAY;
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    const store = createMailThreadReplyPrepareStore(db, () => clock);
    const ref = (record_id: string) => ({ slug: 'gmail', record_id });
    expect(store.claim('chat-1', clock + 1, ref('none'))).toBe(false);
    store.enable('chat-1', 'token-1');
    clock += MIN;
    expect(store.claim('chat-1', clock, ref('r1'))).toBe(true);
    // A turn is out: nothing else is claimed until it is done.
    expect(store.claim('chat-1', clock + 1, ref('r2'))).toBe(false);
    store.idle('chat-1');
    // A burst already handled is not claimed again.
    expect(store.claim('chat-1', clock, ref('r1'))).toBe(false);
    for (let i = 2; i <= MAIL_THREAD_REPLY_PREPARE_DAILY_MAX; i += 1) {
      clock += MIN;
      expect(store.claim('chat-1', clock, ref(`r${String(i)}`))).toBe(true);
      store.idle('chat-1');
    }
    clock += MIN;
    expect(store.claim('chat-1', clock, ref('over'))).toBe(false);
    clock += DAY;
    expect(store.claim('chat-1', clock, ref('next-day'))).toBe(true);
    expect(store.state('chat-1').today).toBe(1);
  });

  it('turned off, it is gone; on again, it starts from then', async () => {
    const f = fixture();
    f.store.enable('chat-1', 'token-1');
    f.store.disable('chat-1');
    expect(f.store.state('chat-1')).toEqual({ enabled: false, today: 0, limit: MAIL_THREAD_REPLY_PREPARE_DAILY_MAX });
    f.advance(MIN); f.arrive('r1'); f.advance(MAIL_THREAD_REPLY_PREPARE_QUIET_MS);
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
    f.store.enable('chat-1', 'token-1');
    await f.runtime.tick();
    expect(f.sends).toEqual([]);
  });
});
