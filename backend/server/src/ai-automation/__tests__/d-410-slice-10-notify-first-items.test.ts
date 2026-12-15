/** D-410 slice 10, part 2, step 2b-1 — Notify first's items (§4.1, §15.3, §15.5; ruling 15): a call held for its time is
 *  kept as an item, told in a notice of its own that the owner answers Stop or Stop all, and when its time comes it
 *  goes, asks instead, or is withdrawn, as its automation and its case are then.
 *
 *  Over the real store. The owner's asks and the server's holds are doubles that keep what was done to each, so every
 *  outcome is read from what happened to the hold (let go, made to ask, stopped, withdrawn) and to its notice, never
 *  from the item's own state alone. Each go is paired with the same item stopped, asking or withdrawn, so nothing
 *  passes by letting everything go or nothing. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_BOOK_TOOL, AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, aiAutomationTurnSource,
  type Checkpoint, type DishAiAutomation, type ExecutionSource, type GridDecision,
} from '@recued/contracts';
import type { AskHandlerFn, NotificationMessage } from '@recued/notification';
import type { RoundMember } from '../../chat-gather.js';
import { createAiAutomationStore } from '../ai-automation-store.js';
import {
  createAiAutomationNotifyFirst, NOTIFY_FIRST_APP_ONLY, NOTIFY_FIRST_CLOSED_NOTES, NOTIFY_FIRST_HANDED_OVER,
  NOTIFY_FIRST_AFTER_MESSAGE_MS, NOTIFY_FIRST_DEADLINE, NOTIFY_FIRST_MESSAGE_WAIT_MAX_MS, NOTIFY_FIRST_MESSAGE_WHY,
  notifyFirstWaitWords,
  type AiAutomationMessageItem, type AiAutomationNotifyHolds, type AiAutomationNotifyRecheck,
} from '../notify-first.js';
import { notifyFirstDeadlineOf } from '../notify-first-deadline.js';
import { ensureChatSchema } from '../../storage/chat-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-07T12:00:00Z');
const WAIT = 10 * MINUTE;
const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

interface Asked {
  readonly ask_id: string;
  readonly message: NotificationMessage;
  readonly options: readonly { readonly id: string }[];
  readonly handler: { readonly kind: string; readonly payload: unknown };
  readonly extras: unknown;
  status: 'open' | 'answered' | 'cancelled';
  note?: string;
}

type Done = { readonly what: 'go' | 'ask' | 'stop'; readonly checkpoint_id: string };

const sourceOf = (dish_id: string, case_id: string): ExecutionSource => aiAutomationTurnSource({
  dish_id, recipe_id: 'front-desk', case_id, incident_rank: 'routine',
  settings: { switched_over: true, grid: { preset: 'hands_off' } } as DishAiAutomation,
});

const setup = (o: {
  channels?: readonly string[] | 'unreadable'; quiet?: (at: number) => boolean;
  /** Part 3, step 3d — the app's own address of a case's Chat, as the composition gives it. */
  caseLink?: (chat_session_id: string) => string;
} = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  let clock = NOW;
  /** The cases whose view the store announced changed (step 2c-2: an item's move is one). */
  const changes: string[] = [];
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => clock,
    { onCaseChanged: (change) => { changes.push(change.case_id); } });
  const asks: Asked[] = [];
  let handler: AskHandlerFn | undefined;
  /** What happens while the next ask is on its way out, before the block returns its id. */
  let whileSending: (() => Promise<void>) | undefined;
  const block = {
    ask: async (message: NotificationMessage, options: readonly { id: string }[], handled: { kind: string; payload: unknown },
      _channels?: unknown, extras?: unknown) => {
      const ask_id = `ask-${String(asks.length + 1)}`;
      asks.push({ ask_id, message, options, handler: handled, extras, status: 'open' });
      const meanwhile = whileSending;
      whileSending = undefined;
      await meanwhile?.();
      return { ask_id };
    },
    // As the block's: one of an answer and a cancel wins; the loser finds it closed.
    cancelAsk: async (ask_id: string, opts?: { note?: string }) => {
      const asked = asks.find((one) => one.ask_id === ask_id);
      if (asked === undefined || asked.status !== 'open') return 'not_open' as const;
      asked.status = 'cancelled';
      if (opts?.note !== undefined) asked.note = opts.note;
      return 'cancelled' as const;
    },
    registerAskHandler: (kind: string, fn: AskHandlerFn) => {
      expect(kind).toBe(AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND);
      handler = fn;
    },
  };
  /** The owner's answer reaching the block: taken once, while the notice is open, then its handler runs. */
  const answer = async (ask_id: string, option: string): Promise<'answered' | 'closed'> => {
    const asked = asks.find((one) => one.ask_id === ask_id)!;
    if (asked.status !== 'open') return 'closed';
    asked.status = 'answered';
    await handler!(asked.handler.payload as Record<string, unknown>, { option } as Parameters<AskHandlerFn>[1]);
    return 'answered';
  };
  const checkpoints = new Map<string, Checkpoint>();
  const done: Done[] = [];
  /** How many times each next step throws before it works. */
  const fail = { go: 0, ask: 0, stop: 0 };
  /** Step 2d — the calls whose hold, words or notice cannot be read, and those whose words are blank. */
  const unreadable = { holds: new Set<string>(), words: new Set<string>(), notices: new Set<string>(), blank: new Set<string>() };
  const holds: AiAutomationNotifyHolds = {
    checkpoint: async (checkpoint_id) => {
      if (unreadable.holds.has(checkpoint_id)) throw new Error('the hold could not be read');
      return checkpoints.get(checkpoint_id) ?? null;
    },
    go: async (checkpoint) => {
      if (fail.go > 0) { fail.go -= 1; throw new Error('the go failed'); }
      done.push({ what: 'go', checkpoint_id: checkpoint.checkpoint_id });
      checkpoints.delete(checkpoint.checkpoint_id);
      return 'completed';
    },
    askInstead: async (checkpoint) => {
      if (fail.ask > 0) { fail.ask -= 1; throw new Error('the ask failed'); }
      done.push({ what: 'ask', checkpoint_id: checkpoint.checkpoint_id });
      return 'asked';
    },
    stop: async (checkpoint) => {
      if (fail.stop > 0) { fail.stop -= 1; throw new Error('the stop failed'); }
      done.push({ what: 'stop', checkpoint_id: checkpoint.checkpoint_id });
      checkpoints.delete(checkpoint.checkpoint_id);
    },
    notice: (checkpoint, wait_ms) => {
      if (unreadable.notices.has(checkpoint.checkpoint_id)) throw new Error('the notice could not be read');
      return { title: `Goes ${notifyFirstWaitWords(wait_ms)}: Create event`, text: checkpoint.checkpoint_id };
    },
    what: (checkpoint) => {
      if (unreadable.words.has(checkpoint.checkpoint_id)) throw new Error('the words could not be read');
      return unreadable.blank.has(checkpoint.checkpoint_id) ? ' \n ' : 'Create event';
    },
  };
  let recheck: (item: { readonly hold_run_id: string }) => AiAutomationNotifyRecheck = () => ({ kind: 'go' });
  const withdrawn: Array<{ hold_run_id: string; reason: string }> = [];
  /** Whether the case's withdrawal of a hold works. */
  const withdrawal = { works: true };
  /** Step 2d — whether the message an item waits for reaches the owner beyond the app: "Your day"'s, unless set. */
  let messageOn: (timing: string) => Promise<boolean> = async (timing) => timing === 'your_day';
  /** Step 2d-7 — when the message of a timing next goes: unknown, unless set. */
  let messageAt: (timing: string) => number | null = () => null;
  const make = () => createAiAutomationNotifyFirst({
    store, block, holds,
    askChannels: async () => {
      if (o.channels === 'unreadable') throw new Error('settings unreadable');
      return o.channels ?? ['ui', 'telegram'];
    },
    ...(o.quiet !== undefined ? { isQuiet: o.quiet } : {}),
    ...(o.caseLink !== undefined ? { caseLink: o.caseLink } : {}),
    recheck: (item) => recheck(item),
    messageOn: (timing) => messageOn(timing),
    messageAt: (timing) => messageAt(timing),
    withdrawHold: async (item, reason) => {
      if (!withdrawal.works) return false;
      withdrawn.push({ hold_run_id: item.hold_run_id, reason });
      return true;
    },
    now: () => clock,
    log: () => undefined,
  });
  let notify = make();
  notify.register();
  let n = 0;
  /** A call its automation holds for its time in a case of `dish_id`'s: its checkpoint marked, and the round's member. */
  const held = async (dish_id = 'dsh_desk', thread = 'th-1', mark: 'notify_first' | 'unmarked' = 'notify_first') => {
    const claimed = (await store.claim({ thread_key: `${dish_id}:${thread}`, dish_id, sender: 'ana@shop.example', slug: 'work', thread_id: thread })).case;
    n += 1;
    const checkpoint = {
      checkpoint_id: `cp-${String(n)}`, run_id: `run-${String(n)}`,
      raw_op: {
        op_id: 'calendar.create', operation: 'calendar.create', connection_name: '', risk_tier: 'write',
        execution_source: sourceOf(dish_id, claimed.case_id), ...(mark === 'notify_first' ? { waiting_for: mark } : {}),
      },
    } as unknown as Checkpoint;
    checkpoints.set(checkpoint.checkpoint_id, checkpoint);
    return { case_id: claimed.case_id, checkpoint, run_id: checkpoint.run_id, member: { run_id: checkpoint.run_id, checkpoint } as unknown as RoundMember };
  };
  return {
    store, db, asks, answer, done, fail, unreadable, checkpoints, held, withdrawn, withdrawal, changes,
    setMessageOn: (fn: typeof messageOn) => { messageOn = fn; },
    setMessageAt: (fn: typeof messageAt) => { messageAt = fn; },
    /** Step 2d — the message's delivery makes the notices it carries: each an open ask, answered and closed as any. */
    bundle: (items: readonly AiAutomationMessageItem[]) => {
      for (const item of items) {
        asks.push({
          ask_id: item.ask.ask_id, message: item.ask.message, options: item.ask.options, handler: item.ask.handler,
          extras: undefined, status: 'open',
        });
      }
    },
    get notify() { return notify; },
    /** A restart: the same store, a new automation, its answer wired again at boot. */
    restart: () => { handler = undefined; notify = make(); notify.register(); },
    setRecheck: (fn: typeof recheck) => { recheck = fn; },
    whileSending: (fn: () => Promise<void>) => { whileSending = fn; },
    tick: (ms: number) => { clock += ms; },
    now: () => clock,
    item: (run_id: string) => store.notifyItem(run_id),
  };
};

describe('a call held for its time is kept as an item, and told at once (§4.1)', () => {
  it('kept once, its notice goes out at once, answered Stop or Stop all, its time counted from the notice', async () => {
    const t = setup();
    const call = await t.held();
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(true);
    // Kept twice by a replayed round: one item.
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(false);
    expect(t.notify.nextAt()).toBe(t.now());
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.asks).toHaveLength(1);
    expect(t.asks[0]).toMatchObject({
      status: 'open', options: [{ id: 'stop' }, { id: 'stop_all' }],
      handler: { kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, payload: { hold_run_id: call.run_id } },
      // It may be delivered inside quiet hours only as far as it goes then.
      extras: { expires_at: NOW + MINUTE + WAIT },
      message: { title: 'Goes in 10 minutes: Create event' },
    });
    expect(t.item(call.run_id)).toMatchObject({ state: 'waiting', ask_id: 'ask-1', due_at: NOW + MINUTE + WAIT, next_at: NOW + MINUTE + WAIT });
    expect(t.notify.nextAt()).toBe(NOW + MINUTE + WAIT);
    // Nothing is done to the hold until its time.
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.asks).toHaveLength(1);
  });

  it('is never kept for a call not held for its time, one in no case, or one with no wait: those ask at once', async () => {
    const t = setup();
    const plain = await t.held('dsh_desk', 'th-1', 'unmarked');
    expect(t.notify.keep('dsh_desk', plain.member, WAIT)).toBe(false);
    const call = await t.held('dsh_desk', 'th-2');
    expect(t.notify.keep('dsh_desk', call.member, 0)).toBe(false);
    const outside = { ...call.checkpoint, raw_op: { ...call.checkpoint.raw_op!, execution_source: { channel: 'cli', actor: 'owner' } } };
    expect(t.notify.keep('dsh_desk', { run_id: 'run-x', checkpoint: outside } as unknown as RoundMember, WAIT)).toBe(false);
    expect(t.notify.nextAt()).toBeUndefined();
    // The same call with a wait is kept: what refused it was each of those.
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(true);
  });

  it('a notice that would reach only the app starts no clock: it asks instead at once, and never goes on its own', async () => {
    for (const channels of [['ui'], 'unreadable'] as const) {
      const t = setup({ channels });
      const call = await t.held();
      t.notify.keep('dsh_desk', call.member, WAIT);
      await t.notify.pass();
      expect(t.asks).toEqual([]);
      expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
      expect(t.item(call.run_id)).toMatchObject({ state: 'asked', next_at: null });
      t.tick(2 * WAIT);
      await t.notify.pass();
      expect(t.done).toHaveLength(1);
    }
    expect(NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_APP_ONLY)).toMatch(/^It did not go: Recued tells you only in the app/u);
  });

  it('quiet hours hold its notice, and so its time, while "Your day" does not reach the owner: it is told when they end, '
    + 'and goes its wait after that; while "Your day" reaches them, it moves there instead (step 2d-6)', async () => {
    const t = setup({ quiet: (at) => at < NOW + 30 * MINUTE });
    t.setMessageOn(async () => false);
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    await t.notify.pass();
    expect(t.asks).toEqual([]);
    expect(t.notify.nextAt()).toBe(NOW + 5 * MINUTE);
    t.tick(15 * MINUTE);
    await t.notify.pass();
    expect(t.asks).toEqual([]);
    t.tick(15 * MINUTE);
    await t.notify.pass();
    expect(t.asks).toHaveLength(1);
    expect(t.item(call.run_id)).toMatchObject({ due_at: NOW + 30 * MINUTE + WAIT });
    t.tick(WAIT - 1);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    t.tick(1);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'go', checkpoint_id: call.checkpoint.checkpoint_id }]);
    // "Your day" reaching the owner: no notice of its own at night, and it goes an hour after that message.
    const night = setup({ quiet: () => true });
    const moved = await night.held();
    night.notify.keep('dsh_desk', moved.member, WAIT);
    await night.notify.pass();
    expect(night.asks).toEqual([]);
    expect(night.item(moved.run_id)).toMatchObject({
      state: 'waiting', timing: 'your_day', wait_ms: NOTIFY_FIRST_AFTER_MESSAGE_MS, ask_id: null, due_at: null,
    });
  });
});

describe('step 2d-7 — one that must go by a booking\'s time (§4.1; the owner, 2026-12-08: booking times only)', () => {
  const HOUR_MS = 60 * MINUTE;
  const START = NOW + 3 * HOUR_MS;
  const iso = (at: number): string => new Date(at).toISOString();
  const booking = { app: 'calcom' as const, id: 'uid-1', start: START };
  const book = (action: string, start?: string) =>
    ({ tier1_tool: AI_AUTOMATION_BOOK_TOOL, op_args: { action, ...(start !== undefined ? { start } : {}) } }) as unknown as Checkpoint['raw_op'];

  it('its deadline: a booking made or moved, its own start; any call of a booking case, the booking it keeps; the '
    + 'earliest still ahead; none past, none in another case, none from a time without its zone', () => {
    const of = (raw_op: Checkpoint['raw_op'], kept?: typeof booking) => notifyFirstDeadlineOf({ raw_op, booking: kept, now: NOW });
    const reply = { op_id: 'case.reply' } as unknown as Checkpoint['raw_op'];
    expect(of(reply, booking)).toBe(START);
    expect(of(reply)).toBeUndefined();
    expect(of(undefined, booking)).toBe(START);
    expect(of(book('book', iso(NOW + HOUR_MS)))).toBe(NOW + HOUR_MS);
    // A move goes by its new time or the booking it moves, whichever comes first.
    expect(of(book('move', iso(NOW + HOUR_MS)), booking)).toBe(NOW + HOUR_MS);
    expect(of(book('move', iso(NOW + 5 * HOUR_MS)), booking)).toBe(START);
    // A cancel names no time of its own: the booking it cancels.
    expect(of(book('cancel', iso(NOW + HOUR_MS)), booking)).toBe(START);
    // Past: no deadline.
    expect(of(reply, { ...booking, start: NOW - 1 })).toBeUndefined();
    expect(of(book('book', iso(NOW - 60_000)))).toBeUndefined();
    expect(of(book('move', iso(NOW + HOUR_MS)), { ...booking, start: NOW - 1 })).toBe(NOW + HOUR_MS);
    // A time it cannot read as an instant sets nothing; the booking kept still does.
    expect(of(book('book', '2026-12-08T15:00:00'))).toBeUndefined();
    expect(of(book('move', 'soon'), booking)).toBe(START);
  });

  it('kept with it; at each look before its notice goes, once its wait would end past it, it asks instead, whatever it '
    + 'waited for', async () => {
    const t = setup({ quiet: (at) => at < NOW + 3 * HOUR_MS });
    t.setMessageOn(async () => false);
    const call = await t.held();
    expect(t.notify.keep('dsh_desk', call.member, WAIT, undefined, NOW + 30 * MINUTE)).toBe(true);
    expect(t.item(call.run_id)).toMatchObject({ state: 'waiting', deadline_at: NOW + 30 * MINUTE });
    // Quiet hours hold its notice; waiting is still in time.
    await t.notify.pass();
    expect(t.done).toEqual([]);
    t.tick(15 * MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    // Twenty minutes on, waiting its ten more would reach the booking: it asks, though quiet hours still hold.
    t.tick(5 * MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'asked', next_at: null });
    expect(t.asks).toEqual([]);
    // One with none is kept with none, and waits as before.
    const other = await t.held('dsh_desk', 'th-2');
    expect(t.notify.keep('dsh_desk', other.member, WAIT)).toBe(true);
    expect(t.item(other.run_id)).toMatchObject({ deadline_at: null });
    expect(NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_DEADLINE)).toBe(
      'It did not go: the booking it concerns comes first, so it asks you instead.');
  });

  it('one waiting for a message asks at the next look once that message would let it go at or past its time: moved '
    + 'later by the owner, or its time no longer told', async () => {
    const t = setup();
    let day = NOW + HOUR_MS;
    t.setMessageAt((timing) => (timing === 'your_day' ? day : null));
    const call = await t.held();
    const other = await t.held('dsh_desk', 'th-2');
    expect(t.notify.keep('dsh_desk', call.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 2 * HOUR_MS + MINUTE)).toBe(true);
    expect(t.notify.keep('dsh_desk', other.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 5 * HOUR_MS)).toBe(true);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'waiting', timing: 'your_day', ask_id: null, next_at: NOW + 15 * MINUTE });
    // The owner moves "Your day" a minute later: it would go as its booking starts, so it asks at the next look.
    day = NOW + HOUR_MS + MINUTE;
    t.tick(15 * MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'asked' });
    // The other still makes it; once the message's time cannot be told, it asks too.
    expect(t.item(other.run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    t.setMessageAt(() => null);
    t.tick(15 * MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([
      { what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id },
      { what: 'ask', checkpoint_id: other.checkpoint.checkpoint_id },
    ]);
  });

  it('decided in quiet hours, it moves to "Your day" only when that message lets it go before its time: an hour after '
    + 'the message\'s next send, read; otherwise it waits for quiet hours to end, and asks if that is too late', async () => {
    const t = setup({ quiet: () => true });
    t.setMessageAt((timing) => (timing === 'your_day' ? NOW + 2 * HOUR_MS : null));
    const later = await t.held('dsh_desk', 'th-1');
    const sooner = await t.held('dsh_desk', 'th-2');
    const none = await t.held('dsh_desk', 'th-3');
    t.notify.keep('dsh_desk', later.member, WAIT, undefined, NOW + 4 * HOUR_MS);
    t.notify.keep('dsh_desk', sooner.member, WAIT, undefined, START);
    t.notify.keep('dsh_desk', none.member, WAIT);
    await t.notify.pass();
    expect(t.item(later.run_id)).toMatchObject({ timing: 'your_day', wait_ms: NOTIFY_FIRST_AFTER_MESSAGE_MS });
    // "Your day" in two hours lets it go at three, when its booking starts: it stays the short wait's.
    expect(t.item(sooner.run_id)).toMatchObject({ timing: 'short_wait', wait_ms: WAIT, ask_id: null });
    expect(t.item(none.run_id)).toMatchObject({ timing: 'your_day' });
    // The message's time unknown: it stays too.
    t.setMessageAt(() => null);
    const unknown = await t.held('dsh_desk', 'th-4');
    t.notify.keep('dsh_desk', unknown.member, WAIT, undefined, NOW + 10 * HOUR_MS);
    await t.notify.pass();
    // Waiting for quiet hours to end, as one with "Your day" off: looked at again five minutes on.
    expect(t.item(unknown.run_id)).toMatchObject({ timing: 'short_wait', next_at: NOW + 5 * MINUTE });
    // Failing to tell is unknown, not a throw out of the pass.
    t.setMessageAt(() => { throw new Error('the schedule could not be read'); });
    const failing = await t.held('dsh_desk', 'th-5');
    t.notify.keep('dsh_desk', failing.member, WAIT, undefined, NOW + 10 * HOUR_MS);
    await t.notify.pass();
    expect(t.item(failing.run_id)).toMatchObject({ timing: 'short_wait', next_at: NOW + 5 * MINUTE });
    expect(t.done).toEqual([]);
  });

  it('a message leaves out one it would let go at or past its time, and carries the rest', async () => {
    const t = setup();
    const near = await t.held('dsh_desk', 'th-1');
    const far = await t.held('dsh_desk', 'th-2');
    t.notify.keep('dsh_desk', near.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 30 * MINUTE + HOUR_MS);
    t.notify.keep('dsh_desk', far.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 5 * HOUR_MS);
    const read = await t.notify.forMessage('your_day', 10, NOW + 30 * MINUTE);
    expect(read.items.map((item) => item.hold_run_id)).toEqual([far.run_id]);
    const earlier = await t.notify.forMessage('your_day', 10, NOW);
    expect(earlier.items.map((item) => item.hold_run_id)).toEqual([near.run_id, far.run_id]);
  });

  it('a message that reaches the owner so late that one it carries would go at or past its time: that one asks '
    + 'instead, its notice in the message closed saying why; the rest go their wait after it', async () => {
    const t = setup();
    const near = await t.held('dsh_desk', 'th-1');
    const far = await t.held('dsh_desk', 'th-2');
    t.notify.keep('dsh_desk', near.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 90 * MINUTE);
    t.notify.keep('dsh_desk', far.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day', NOW + 5 * HOUR_MS);
    const read = await t.notify.forMessage('your_day', 10, NOW);
    expect(read.items.map((item) => item.hold_run_id)).toEqual([near.run_id, far.run_id]);
    expect(t.notify.carry(read.items)).toBe(true);
    t.bundle(read.items);
    // It reached the owner half an hour late: the first would go as its booking starts.
    t.tick(30 * MINUTE);
    await t.notify.carried(read.items, { kind: 'reached', at: t.now() });
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: near.checkpoint.checkpoint_id }]);
    const noticeOf = (run_id: string) =>
      t.asks.find((asked) => asked.ask_id === read.items.find((item) => item.hold_run_id === run_id)?.ask.ask_id);
    expect(noticeOf(near.run_id)).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_DEADLINE) });
    expect(t.item(near.run_id)).toMatchObject({ state: 'asked' });
    expect(t.item(far.run_id)).toMatchObject({ state: 'waiting', due_at: NOW + 90 * MINUTE });
    expect(noticeOf(far.run_id)).toMatchObject({ status: 'open' });
  });
});

describe('when its time comes it goes, asks instead, or is withdrawn (§4.1, §15.3; ruling 15)', () => {
  const told = async (t: ReturnType<typeof setup>, dish_id = 'dsh_desk', thread = 'th-1') => {
    const call = await t.held(dish_id, thread);
    t.notify.keep(dish_id, call.member, WAIT);
    await t.notify.pass();
    return call;
  };

  it('goes once, as nobody stopped it, its notice closed saying so; not a moment before its time', async () => {
    const t = setup();
    const call = await told(t);
    t.tick(WAIT - 1);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.asks[0]!.status).toBe('open');
    t.tick(1);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'go', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.went });
    expect(t.item(call.run_id)).toMatchObject({ state: 'went', next_at: null });
    await t.notify.pass();
    expect(t.done).toHaveLength(1);
    // Its Stop after it went is too late: the notice is closed.
    expect(await t.answer('ask-1', 'stop')).toBe('closed');
  });

  it('asks instead when its time finds it should, saying why, and never goes', async () => {
    const t = setup();
    const call = await told(t);
    t.setRecheck(() => ({ kind: 'ask', why: 'Recued was paused when its time came' }));
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.asks[0]).toMatchObject({
      status: 'cancelled', note: 'It did not go: Recued was paused when its time came, so it asks you instead.',
    });
    expect(t.item(call.run_id)).toMatchObject({ state: 'asked', next_at: null });
  });

  it('a case taken over withdraws it: its notice closed saying so, its hold withdrawn, nothing run', async () => {
    const t = setup();
    const call = await told(t);
    t.setRecheck(() => ({ kind: 'withdraw', reason: 'taken_over' }));
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.withdrawn).toEqual([{ hold_run_id: call.run_id, reason: 'taken_over' }]);
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.taken_over });
    expect(t.item(call.run_id)).toMatchObject({ state: 'withdrawn', next_at: null });
  });

  it('a hold its withdrawal could not withdraw asks instead: never left with nothing to tell the owner', async () => {
    const t = setup();
    const call = await told(t);
    t.withdrawal.works = false;
    t.setRecheck(() => ({ kind: 'withdraw', reason: 'taken_over' }));
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.withdrawn).toEqual([]);
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'asked', next_at: null });
  });

  it('a hold already gone has nothing to let go: its notice says it no longer waits', async () => {
    const t = setup();
    const call = await told(t);
    t.checkpoints.delete(call.checkpoint.checkpoint_id);
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.gone });
    expect(t.item(call.run_id)).toMatchObject({ state: 'ended', next_at: null });
  });

  it('a step that fails is tried again a minute on, where it was, and done once', async () => {
    const t = setup();
    const call = await told(t);
    t.fail.go = 1;
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'going', next_at: t.now() + MINUTE });
    // Not at once: a pass now leaves it.
    await t.notify.pass();
    expect(t.done).toEqual([]);
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'go', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'went' });
    // Its notice was closed once, before the go: nothing reopened it.
    expect(t.asks.map((asked) => asked.status)).toEqual(['cancelled']);
  });
});

describe('the owner\'s Stop and Stop all (§4.1, §15.5)', () => {
  const told = async (t: ReturnType<typeof setup>, dish_id = 'dsh_desk', thread = 'th-1') => {
    const call = await t.held(dish_id, thread);
    t.notify.keep(dish_id, call.member, WAIT);
    await t.notify.pass();
    return call;
  };

  it('Stop is the owner\'s no to it before its time, and when its time comes nothing goes', async () => {
    const t = setup();
    const call = await told(t);
    expect(await t.answer('ask-1', 'stop')).toBe('answered');
    expect(t.done).toEqual([{ what: 'stop', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'stopped', next_at: null });
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toHaveLength(1);
  });

  it('Stop all stops every call its automation has waiting, its notice told or not yet, and no other automation\'s', async () => {
    const t = setup();
    const first = await told(t, 'dsh_desk', 'th-1');
    const second = await told(t, 'dsh_desk', 'th-2');
    const other = await told(t, 'dsh_other', 'th-3');
    // Kept, its notice not out yet.
    const fresh = await t.held('dsh_desk', 'th-4');
    t.notify.keep('dsh_desk', fresh.member, WAIT);
    expect(await t.answer('ask-1', 'stop_all')).toBe('answered');
    expect(t.done.map((one) => one.checkpoint_id).sort())
      .toEqual([first, second, fresh].map((call) => call.checkpoint.checkpoint_id).sort());
    expect(t.done.every((one) => one.what === 'stop')).toBe(true);
    expect(t.asks[1]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.stopped_with_all });
    expect(t.asks[2]!.status).toBe('open');
    // No notice goes for the one stopped before it was told, and the other automation's goes at its time.
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.asks).toHaveLength(3);
    expect(t.done.filter((one) => one.what === 'go')).toEqual([{ what: 'go', checkpoint_id: other.checkpoint.checkpoint_id }]);
  });

  it('a Stop that got in first wins: its time lets nothing go and looks again a minute on, never at once', async () => {
    const t = setup();
    const call = await told(t);
    // Taken by the block, its handler not run yet.
    t.asks[0]!.status = 'answered';
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'waiting', next_at: t.now() + MINUTE });
    await t.notify.pass();
    expect(t.done).toEqual([]);
  });

  it('a Stop whose stop failed is marked first, so nothing goes, and the pass finishes it a minute on', async () => {
    const t = setup();
    const call = await told(t);
    t.fail.stop = 1;
    await expect(t.answer('ask-1', 'stop')).rejects.toThrow('the stop failed');
    expect(t.item(call.run_id)).toMatchObject({ state: 'stopping' });
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'stop', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'stopped' });
  });

  it('after a restart a notice sent before it is still answered, and a step under way is finished', async () => {
    const t = setup();
    const answered = await told(t, 'dsh_desk', 'th-1');
    const going = await told(t, 'dsh_other', 'th-2');
    t.fail.go = 1;
    t.tick(WAIT - MINUTE);
    // Due before the other: its go fails, and the server stops.
    t.setRecheck((item) => (item.hold_run_id === going.run_id ? { kind: 'go' } : { kind: 'ask', why: 'never' }));
    t.store.deferNotifyItem(answered.run_id, t.now() + 2 * WAIT);
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.item(going.run_id)).toMatchObject({ state: 'going' });
    t.restart();
    expect(await t.answer('ask-1', 'stop')).toBe('answered');
    expect(t.done).toEqual([{ what: 'stop', checkpoint_id: answered.checkpoint.checkpoint_id }]);
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.done).toContainEqual({ what: 'go', checkpoint_id: going.checkpoint.checkpoint_id });
    expect(t.item(going.run_id)).toMatchObject({ state: 'went' });
  });
});

describe('withdrawn with its case, or answered on its card (ruling 15)', () => {
  it('release closes a waiting item\'s notice and leaves its hold to the withdrawal: withdrawn, or asking when it was not', async () => {
    const t = setup();
    const told = await t.held('dsh_desk', 'th-1');
    t.notify.keep('dsh_desk', told.member, WAIT);
    const untold = await t.held('dsh_desk', 'th-2');
    await t.notify.pass();
    t.notify.keep('dsh_desk', untold.member, WAIT);
    expect(await t.notify.release(told.run_id, 'owner_answered')).toBe('released');
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.owner_answered });
    expect(t.item(told.run_id)).toMatchObject({ state: 'withdrawing', next_at: t.now() + MINUTE });
    // Being withdrawn already: a second withdrawal finds it taken.
    expect(await t.notify.release(told.run_id, 'taken_over')).toBe('raced');
    await t.notify.settleRelease(told.run_id, true);
    expect(t.item(told.run_id)).toMatchObject({ state: 'withdrawn', next_at: null });
    expect(await t.notify.release(untold.run_id, 'taken_over')).toBe('released');
    await t.notify.settleRelease(untold.run_id, false);
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: untold.checkpoint.checkpoint_id }]);
    expect(t.item(untold.run_id)).toMatchObject({ state: 'asked' });
    // Neither is told again, nor goes.
    t.tick(2 * WAIT);
    await t.notify.pass();
    expect(t.asks).toHaveLength(1);
    expect(t.done).toHaveLength(1);
    // Once settled, or never kept: nothing of the item's stands in the way.
    expect(await t.notify.release(told.run_id, 'owner_answered')).toBe('none');
    expect(await t.notify.release('run-unknown', 'owner_answered')).toBe('none');
  });

  it('a withdrawal a restart cut short is finished a minute on: withdrawn once its hold is gone, else its hold asks', async () => {
    const t = setup();
    const gone = await t.held('dsh_desk', 'th-1');
    t.notify.keep('dsh_desk', gone.member, WAIT);
    const kept = await t.held('dsh_desk', 'th-2');
    t.notify.keep('dsh_desk', kept.member, WAIT);
    await t.notify.pass();
    expect(await t.notify.release(gone.run_id, 'taken_over')).toBe('released');
    expect(await t.notify.release(kept.run_id, 'taken_over')).toBe('released');
    // The first's withdrawal took its checkpoint before the server stopped; the second's never ran.
    t.checkpoints.delete(gone.checkpoint.checkpoint_id);
    t.restart();
    await t.notify.pass();
    expect(t.done).toEqual([]);
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.item(gone.run_id)).toMatchObject({ state: 'withdrawn' });
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: kept.checkpoint.checkpoint_id }]);
    expect(t.item(kept.run_id)).toMatchObject({ state: 'asked' });
  });

  it('a withdrawal that finds the owner\'s Stop in first, or a go under way, is raced and leaves the hold to that', async () => {
    const t = setup();
    const stopped = await t.held('dsh_desk', 'th-1');
    t.notify.keep('dsh_desk', stopped.member, WAIT);
    const going = await t.held('dsh_desk', 'th-2');
    t.notify.keep('dsh_desk', going.member, WAIT);
    await t.notify.pass();
    t.asks[0]!.status = 'answered';
    expect(await t.notify.release(stopped.run_id, 'taken_over')).toBe('raced');
    expect(t.item(stopped.run_id)).toMatchObject({ state: 'waiting' });
    t.fail.go = 1;
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.item(going.run_id)).toMatchObject({ state: 'going' });
    expect(await t.notify.release(going.run_id, 'taken_over')).toBe('raced');
  });

  it('step 2c-3b — its case handed over by a no: each of its calls still waiting asks at once, saying why; another case\'s '
    + 'is left, and so is one whose Stop got in first', async () => {
    const t = setup();
    const first = await t.held('dsh_desk', 'th-1');
    const second = await t.held('dsh_desk', 'th-1');
    const stopped = await t.held('dsh_desk', 'th-1');
    const elsewhere = await t.held('dsh_desk', 'th-2');
    expect([second.case_id, stopped.case_id]).toEqual([first.case_id, first.case_id]);
    expect(elsewhere.case_id).not.toBe(first.case_id);
    for (const call of [first, second, stopped, elsewhere]) t.notify.keep('dsh_desk', call.member, WAIT);
    await t.notify.pass();
    expect(t.asks).toHaveLength(4);
    // The owner's Stop on the third reached its notice first; its handler has not run yet.
    t.asks[2]!.status = 'answered';
    expect(await t.notify.handedOver(first.case_id)).toBe(2);
    for (const asked of [t.asks[0], t.asks[1]]) {
      expect(asked).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_HANDED_OVER) });
    }
    expect(NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_HANDED_OVER)).toBe('It did not go: the case is yours now, so it asks you instead.');
    expect(t.done).toEqual([
      { what: 'ask', checkpoint_id: first.checkpoint.checkpoint_id },
      { what: 'ask', checkpoint_id: second.checkpoint.checkpoint_id },
    ]);
    expect(t.item(first.run_id)).toMatchObject({ state: 'asked' });
    expect(t.item(second.run_id)).toMatchObject({ state: 'asked' });
    expect(t.item(stopped.run_id)).toMatchObject({ state: 'waiting' });
    expect(t.item(elsewhere.run_id)).toMatchObject({ state: 'waiting' });
    expect(t.asks[3]).toMatchObject({ status: 'open' });
    // Asked already: handed over again, nothing is left waiting; and nothing goes at its time.
    expect(await t.notify.handedOver(first.case_id)).toBe(0);
    t.setRecheck(() => ({ kind: 'go' }));
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done.filter((one) => one.what === 'go').map((one) => one.checkpoint_id)).toEqual([elsewhere.checkpoint.checkpoint_id]);
  });

  it('step 2c-3b — a call whose ask fails as its case is handed over is finished by the pass a minute on; the others ask',
    async () => {
      const t = setup();
      const failing = await t.held('dsh_desk', 'th-1');
      const other = await t.held('dsh_desk', 'th-1');
      t.notify.keep('dsh_desk', failing.member, WAIT);
      t.notify.keep('dsh_desk', other.member, WAIT);
      await t.notify.pass();
      t.fail.ask = 1;
      expect(await t.notify.handedOver(failing.case_id)).toBe(1);
      expect(t.item(failing.run_id)).toMatchObject({ state: 'asking', next_at: t.now() + MINUTE });
      expect(t.done).toEqual([{ what: 'ask', checkpoint_id: other.checkpoint.checkpoint_id }]);
      t.tick(MINUTE);
      await t.notify.pass();
      expect(t.done).toEqual([
        { what: 'ask', checkpoint_id: other.checkpoint.checkpoint_id },
        { what: 'ask', checkpoint_id: failing.checkpoint.checkpoint_id },
      ]);
      expect(t.item(failing.run_id)).toMatchObject({ state: 'asked' });
    });

  it('its card answered in the chat while it waits: it asks at once, its notice closed, and only that answer lets it go', async () => {
    const t = setup();
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    await t.notify.pass();
    expect(await t.notify.askNow(call.run_id)).toBe(true);
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.answered_in_chat });
    expect(await t.notify.askNow(call.run_id)).toBe(false);
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toHaveLength(1);
    // A hold that is not an item is not this one's to raise.
    expect(await t.notify.askNow('run-unknown')).toBe(false);
  });
});

describe('the store keeps an item across a restart', () => {
  it('moves it only from where it is, never back, and a dish forgotten takes its items', async () => {
    const t = setup();
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    expect(t.store.moveNotifyItem(call.run_id, ['going'], 'went', null)).toBe(false);
    expect(t.store.notifyItemOut(call.run_id, 'ask-9', NOW + WAIT)).toBe(true);
    expect(t.store.notifyItemOut(call.run_id, 'ask-10', NOW + WAIT)).toBe(false);
    expect(t.store.waitingNotifyItems({ case_id: call.case_id }).map((item) => item.hold_run_id)).toEqual([call.run_id]);
    expect(t.store.moveNotifyItem(call.run_id, ['waiting'], 'went', null)).toBe(true);
    expect(t.store.waitingNotifyItems({ dish_id: 'dsh_desk' })).toEqual([]);
    // A settled item is not looked at again: a defer leaves it settled.
    t.store.deferNotifyItem(call.run_id, NOW);
    expect(t.store.nextNotifyAt()).toBeUndefined();
    t.store.forgetDish('dsh_desk');
    expect(t.store.notifyItem(call.run_id)).toBeNull();
  });
});

describe('the words of its notice', () => {
  it('says when it goes as the owner would', () => {
    expect([30_000, MINUTE, WAIT, 60 * MINUTE, 90 * MINUTE, 2 * 24 * 60 * MINUTE].map(notifyFirstWaitWords)).toEqual([
      'in 1 minute', 'in 1 minute', 'in 10 minutes', 'in 1 hour', 'in 1 hour and 30 minutes', 'in 2 days',
    ]);
  });
});

describe('mutation-found: what reaches an item while a step of its is under way', () => {
  it('withdrawn while its notice was on its way out: that notice is closed at once, and its call never goes', async () => {
    const t = setup();
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    t.whileSending(async () => { expect(await t.notify.release(call.run_id, 'taken_over')).toBe('released'); });
    await t.notify.pass();
    expect(t.asks).toHaveLength(1);
    expect(t.asks[0]!.status).toBe('cancelled');
    expect(t.item(call.run_id)).toMatchObject({ state: 'withdrawing', ask_id: null });
    await t.notify.settleRelease(call.run_id, true);
    t.tick(2 * WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.asks).toHaveLength(1);
  });

  it('one asking instead, its ask not yet raised, is not withdrawn from under it: the withdrawal finds it taken', async () => {
    const t = setup({ channels: ['ui'] });
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    t.fail.ask = 1;
    await t.notify.pass();
    expect(t.item(call.run_id)).toMatchObject({ state: 'asking', ask_id: null });
    expect(await t.notify.release(call.run_id, 'taken_over')).toBe('raced');
    expect(t.withdrawn).toEqual([]);
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'ask', checkpoint_id: call.checkpoint.checkpoint_id }]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'asked', next_at: null });
  });

  it('a go a restart cut short once its hold was gone: went when its automation\'s log says it went, else ended', async () => {
    const t = setup();
    const ran = await t.held('dsh_desk', 'th-1');
    const lost = await t.held('dsh_desk', 'th-2');
    for (const call of [ran, lost]) t.notify.keep('dsh_desk', call.member, WAIT);
    await t.notify.pass();
    t.tick(WAIT);
    t.fail.go = 2;
    await t.notify.pass();
    expect([t.item(ran.run_id)?.state, t.item(lost.run_id)?.state]).toEqual(['going', 'going']);
    // The first's call ran before the server stopped, and its automation's log says so; the second's hold is gone with
    // nothing logged.
    const logged = t.store.logAction({
      case_id: ran.case_id, dish_id: 'dsh_desk', session_id: 'chat-1', turn_id: 'turn-1', tool_name: 'calendar.create',
      hold_run_id: ran.run_id, args_hash: 'h',
      grid: { automation_id: 'dsh_desk', incident_rank: 'routine', action_rank: 2, term: null, preset: 'custom',
        cell: 'notify_first', action: 'ask', pieces: [] } as GridDecision,
    });
    expect(t.store.settleAction(logged!.action_id, 'went')).toBe(true);
    t.checkpoints.delete(ran.checkpoint.checkpoint_id);
    t.checkpoints.delete(lost.checkpoint.checkpoint_id);
    t.restart();
    t.tick(MINUTE);
    await t.notify.pass();
    expect(t.done).toEqual([]);
    expect(t.item(ran.run_id)).toMatchObject({ state: 'went', next_at: null });
    expect(t.item(lost.run_id)).toMatchObject({ state: 'ended', next_at: null });
  });

  it('its hold gone before its notice went out: no notice is sent, and it ends', async () => {
    const t = setup();
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    t.checkpoints.delete(call.checkpoint.checkpoint_id);
    await t.notify.pass();
    expect(t.asks).toEqual([]);
    expect(t.done).toEqual([]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'ended', ask_id: null, next_at: null });
  });

  it('its card answered in the chat once its hold is gone: nothing is raised, and it says no ask is out', async () => {
    const t = setup();
    const call = await t.held();
    t.notify.keep('dsh_desk', call.member, WAIT);
    await t.notify.pass();
    t.checkpoints.delete(call.checkpoint.checkpoint_id);
    expect(await t.notify.askNow(call.run_id)).toBe(false);
    expect(t.done).toEqual([]);
    expect(t.item(call.run_id)).toMatchObject({ state: 'ended', next_at: null });
    expect(t.asks[0]).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.answered_in_chat });
  });
});

describe('step 2c-2 — its case shows it while it waits, and hears each move (§4.1, §15.5)', () => {
  it('waiting, then told with its time, then going: its case lists it, and announces each move; once it went, neither', async () => {
    const t = setup();
    const call = await t.held();
    t.changes.length = 0;
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(true);
    expect(t.changes).toEqual([call.case_id]);
    expect(t.store.caseNotifyItems(call.case_id)).toEqual([expect.objectContaining({ hold_run_id: call.run_id, state: 'waiting',
      due_at: null })]);
    // Kept twice by a replayed round: nothing moved, nothing announced.
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(false);
    expect(t.changes).toHaveLength(1);
    await t.notify.pass();
    expect(t.asks).toHaveLength(1);
    expect(t.changes).toEqual([call.case_id, call.case_id]);
    expect(t.store.caseNotifyItems(call.case_id)).toEqual([expect.objectContaining({ state: 'waiting', due_at: t.now() + WAIT })]);
    t.tick(WAIT);
    await t.notify.pass();
    expect(t.done).toEqual([{ what: 'go', checkpoint_id: call.checkpoint.checkpoint_id }]);
    // Going, then gone: two moves, each announced; the case lists nothing that still waits.
    expect(t.changes.length).toBeGreaterThanOrEqual(4);
    expect(new Set(t.changes)).toEqual(new Set([call.case_id]));
    expect(t.store.caseNotifyItems(call.case_id)).toEqual([]);
  });

  it('only its own case\'s, and only what can still be stopped: one stopped leaves it; a move that lost announces nothing', async () => {
    const t = setup();
    const mine = await t.held('dsh_desk', 'th-1');
    const other = await t.held('dsh_desk', 'th-2');
    t.notify.keep('dsh_desk', mine.member, WAIT);
    t.notify.keep('dsh_desk', other.member, WAIT);
    await t.notify.pass();
    expect(t.store.caseNotifyItems(mine.case_id).map((item) => item.hold_run_id)).toEqual([mine.run_id]);
    expect(await t.answer(t.asks.find((ask) => (ask.handler.payload as { hold_run_id?: string }).hold_run_id === mine.run_id)!.ask_id,
      'stop')).toBe('answered');
    expect(t.done).toEqual([{ what: 'stop', checkpoint_id: mine.checkpoint.checkpoint_id }]);
    expect(t.store.caseNotifyItems(mine.case_id)).toEqual([]);
    expect(t.store.caseNotifyItems(other.case_id)).toHaveLength(1);
    t.changes.length = 0;
    expect(t.store.moveNotifyItem(mine.run_id, ['waiting'], 'going', null)).toBe(false);
    expect(t.changes).toEqual([]);
  });
});

describe('step 2d — an item kept for "Your day" waits for its message, which carries its notice; its time counts once '
  + 'the message reached the owner (§4.1)', () => {
  const DAY_WAIT = 60 * MINUTE;
  /** A call its automation holds for "Your day". */
  const forTheDay = async (rig: ReturnType<typeof setup>, dish_id = 'dsh_desk', thread = 'th-1') => {
    const call = await rig.held(dish_id, thread);
    expect(rig.notify.keep(dish_id, call.member, DAY_WAIT, 'your_day')).toBe(true);
    return call;
  };
  const ids = (items: readonly AiAutomationMessageItem[]): string[] => items.map((item) => item.hold_run_id);
  /** A notice a message carried, as the block holds it. */
  const noticeOf = (rig: ReturnType<typeof setup>, item: AiAutomationMessageItem | undefined) =>
    rig.asks.find((asked) => asked.ask_id === item?.ask.ask_id);

  it('sends no notice of its own: it waits for its message, looked at again a quarter of an hour on, while a short '
    + 'wait\'s is told at once', async () => {
    const rig = setup();
    const day = await forTheDay(rig);
    const short = await rig.held('dsh_desk', 'th-2');
    expect(rig.notify.keep('dsh_desk', short.member, WAIT)).toBe(true);
    expect(rig.item(day.run_id)).toMatchObject({ timing: 'your_day', state: 'waiting', ask_id: null });
    expect(rig.item(short.run_id)).toMatchObject({ timing: 'short_wait' });
    await rig.notify.pass();
    expect(rig.asks.map((asked) => asked.handler.payload)).toEqual([{ hold_run_id: short.run_id }]);
    expect(rig.item(day.run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null, next_at: NOW + 15 * MINUTE });
    rig.tick(15 * MINUTE);
    await rig.notify.pass();
    // The short wait's went at its time; the day's still waits, told nothing.
    expect(rig.done).toEqual([{ what: 'go', checkpoint_id: short.checkpoint.checkpoint_id }]);
    expect(rig.asks).toHaveLength(1);
    expect(rig.item(day.run_id)).toMatchObject({ state: 'waiting', ask_id: null, next_at: rig.now() + 15 * MINUTE });
  });

  it('its message carries its notice, with Stop and Stop all, and reading it keeps nothing; once the message reached the '
    + 'owner it goes its wait later, and not a moment before', async () => {
    const rig = setup();
    rig.tick(20_000);
    const day = await forTheDay(rig);
    const built = rig.now();
    const read = await rig.notify.forMessage('your_day', 10, built);
    expect(read.more).toBe(0);
    expect(ids(read.items)).toEqual([day.run_id]);
    const item = read.items[0];
    // Said to the minute the message was written in, plus its wait.
    expect(item).toMatchObject({
      dish_id: 'dsh_desk', case_id: day.case_id, what: 'Create event', goes_at: NOW + DAY_WAIT,
      ask: {
        message: { title: 'Goes in 1 hour: Create event', text: day.checkpoint.checkpoint_id },
        options: [{ id: 'stop', label: 'Stop' }, { id: 'stop_all', label: 'Stop all' }],
        handler: { kind: AI_AUTOMATION_NOTIFY_FIRST_ASK_KIND, payload: { hold_run_id: day.run_id } },
      },
    });
    expect(rig.item(day.run_id)).toMatchObject({ ask_id: null, due_at: null, next_at: NOW + 20_000 });
    // About to go, its notice is kept as the message's, looked at again should the message never say it went.
    expect(rig.notify.carry(read.items)).toBe(true);
    expect(rig.item(day.run_id)).toMatchObject({ state: 'waiting', ask_id: item?.ask.ask_id, due_at: null, next_at: built + 10 * MINUTE });
    rig.bundle(read.items);
    // The message reached the owner three seconds on.
    rig.tick(3_000);
    await rig.notify.carried(read.items, { kind: 'reached', at: rig.now() });
    const due = built + 3_000 + DAY_WAIT;
    expect(rig.item(day.run_id)).toMatchObject({ state: 'waiting', due_at: due, next_at: due });
    rig.tick(due - rig.now() - 1);
    await rig.notify.pass();
    expect(rig.done).toEqual([]);
    rig.tick(1);
    await rig.notify.pass();
    expect(rig.done).toEqual([{ what: 'go', checkpoint_id: day.checkpoint.checkpoint_id }]);
    expect(noticeOf(rig, item)).toMatchObject({ status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.went });
  });

  it('a message gives what it lists one time, its longest wait after it, and each notice says that wait: the shorter '
    + 'goes at that time, never before', async () => {
    const rig = setup();
    const shorter = await rig.held('dsh_desk', 'th-1');
    expect(rig.notify.keep('dsh_desk', shorter.member, 30 * MINUTE, 'your_day')).toBe(true);
    const longer = await forTheDay(rig, 'dsh_desk', 'th-2');
    const { items } = await rig.notify.forMessage('your_day', 10, NOW);
    expect(items.map((item) => [item.hold_run_id, item.goes_at, item.ask.message.title])).toEqual([
      [shorter.run_id, NOW + DAY_WAIT, 'Goes in 1 hour: Create event'],
      [longer.run_id, NOW + DAY_WAIT, 'Goes in 1 hour: Create event'],
    ]);
    expect(rig.notify.carry(items)).toBe(true);
    await rig.notify.carried(items, { kind: 'reached', at: NOW + 1_000 });
    expect(rig.item(shorter.run_id)?.due_at).toBe(NOW + DAY_WAIT);
    expect(rig.item(longer.run_id)?.due_at).toBe(NOW + 1_000 + DAY_WAIT);
  });

  it('whatever its message says of when it reached the owner, it goes no sooner than the time the message gave', async () => {
    const rig = setup();
    const day = await forTheDay(rig);
    rig.tick(5 * MINUTE);
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(rig.notify.carry(items)).toBe(true);
    await rig.notify.carried(items, { kind: 'reached', at: NOW });
    expect(rig.item(day.run_id)).toMatchObject({ due_at: NOW + 5 * MINUTE + DAY_WAIT });
  });

  it('Stop on its notice stops it; Stop all stops every call its automation has waiting, carried or not yet, and no '
    + 'other automation\'s', async () => {
    const rig = setup();
    const first = await forTheDay(rig, 'dsh_desk', 'th-1');
    rig.tick(1);
    const second = await forTheDay(rig, 'dsh_desk', 'th-2');
    rig.tick(1);
    const third = await forTheDay(rig, 'dsh_desk', 'th-3');
    const other = await forTheDay(rig, 'dsh_other', 'th-4');
    // The message has room for two: the rest wait, and it says how many.
    const { items, more } = await rig.notify.forMessage('your_day', 2, rig.now());
    expect(ids(items)).toEqual([first.run_id, second.run_id]);
    expect(more).toBe(2);
    expect(rig.notify.carry(items)).toBe(true);
    rig.bundle(items);
    await rig.notify.carried(items, { kind: 'reached', at: rig.now() });
    expect(await rig.answer(items[0]!.ask.ask_id, 'stop')).toBe('answered');
    expect(rig.done).toEqual([{ what: 'stop', checkpoint_id: first.checkpoint.checkpoint_id }]);
    expect(rig.item(second.run_id)).toMatchObject({ state: 'waiting' });
    expect(await rig.answer(items[1]!.ask.ask_id, 'stop_all')).toBe('answered');
    expect(rig.done.map((one) => one.checkpoint_id)).toEqual([first, second, third].map((call) => call.checkpoint.checkpoint_id));
    expect(rig.item(third.run_id)).toMatchObject({ state: 'stopped' });
    expect(rig.item(other.run_id)).toMatchObject({ state: 'waiting' });
  });

  it('a message that reached the owner only in the app starts no clock: each asks instead, its notice closed saying '
    + 'why, and nothing goes', async () => {
    const rig = setup();
    const day = await forTheDay(rig);
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(rig.notify.carry(items)).toBe(true);
    rig.bundle(items);
    await rig.notify.carried(items, { kind: 'not_reached' });
    expect(rig.done).toEqual([{ what: 'ask', checkpoint_id: day.checkpoint.checkpoint_id }]);
    expect(noticeOf(rig, items[0])).toMatchObject({
      status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_MESSAGE_WHY.app_only),
    });
    expect(rig.item(day.run_id)).toMatchObject({ state: 'asked', next_at: null });
    rig.tick(2 * DAY_WAIT);
    await rig.notify.pass();
    expect(rig.done).toHaveLength(1);
  });

  it('one whose ask instead fails leaves the others to theirs, and the pass finishes it a minute on', async () => {
    const rig = setup();
    const first = await forTheDay(rig, 'dsh_desk', 'th-1');
    rig.tick(1);
    const second = await forTheDay(rig, 'dsh_desk', 'th-2');
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(rig.notify.carry(items)).toBe(true);
    rig.bundle(items);
    rig.fail.ask = 1;
    await rig.notify.carried(items, { kind: 'not_reached' });
    expect(rig.done).toEqual([{ what: 'ask', checkpoint_id: second.checkpoint.checkpoint_id }]);
    expect(rig.item(first.run_id)).toMatchObject({ state: 'asking' });
    rig.tick(MINUTE);
    await rig.notify.pass();
    expect(rig.done.at(-1)).toEqual({ what: 'ask', checkpoint_id: first.checkpoint.checkpoint_id });
    expect(rig.item(first.run_id)).toMatchObject({ state: 'asked' });
  });

  it('a message that did not go leaves each waiting for the next, which carries it under a new notice; one its '
    + 'delivery made is closed', async () => {
    const rig = setup();
    const day = await forTheDay(rig);
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(rig.notify.carry(items)).toBe(true);
    rig.bundle(items);
    await rig.notify.carried(items, { kind: 'not_sent' });
    expect(rig.item(day.run_id)).toMatchObject({
      state: 'waiting', ask_id: null, due_at: null, next_at: rig.now() + 15 * MINUTE,
    });
    expect(noticeOf(rig, items[0])).toMatchObject({ status: 'cancelled' });
    expect(rig.done).toEqual([]);
    const next = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(ids(next.items)).toEqual([day.run_id]);
    expect(next.items[0]?.ask.ask_id).not.toBe(items[0]?.ask.ask_id);
  });

  it('a message that never said it went (a restart cut it short): once its carry\'s time is up each asks instead, its '
    + 'notice closed saying why, whether its delivery made it or not', async () => {
    const rig = setup();
    const made = await forTheDay(rig, 'dsh_desk', 'th-1');
    rig.tick(1);
    const never = await forTheDay(rig, 'dsh_desk', 'th-2');
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(ids(items)).toEqual([made.run_id, never.run_id]);
    expect(rig.notify.carry(items)).toBe(true);
    rig.bundle(items.slice(0, 1));
    rig.restart();
    rig.tick(10 * MINUTE - 1);
    await rig.notify.pass();
    expect(rig.done).toEqual([]);
    rig.tick(1);
    await rig.notify.pass();
    expect(rig.done.map((one) => one.what)).toEqual(['ask', 'ask']);
    expect(new Set(rig.done.map((one) => one.checkpoint_id)))
      .toEqual(new Set([made, never].map((call) => call.checkpoint.checkpoint_id)));
    expect(noticeOf(rig, items[0])).toMatchObject({
      status: 'cancelled', note: NOTIFY_FIRST_CLOSED_NOTES.ask(NOTIFY_FIRST_MESSAGE_WHY.unconfirmed),
    });
  });

  it('carries none when one moved since the message read it, so the message is built again', async () => {
    const rig = setup();
    const first = await forTheDay(rig, 'dsh_desk', 'th-1');
    rig.tick(1);
    const second = await forTheDay(rig, 'dsh_desk', 'th-2');
    const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(rig.notify.still(items)).toBe(true);
    // The second's card answered in its chat: it asks at once.
    expect(await rig.notify.askNow(second.run_id)).toBe(true);
    expect(rig.notify.still(items)).toBe(false);
    expect(rig.notify.carry(items)).toBe(false);
    expect(rig.item(first.run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    const again = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(ids(again.items)).toEqual([first.run_id]);
    // Carried by another message since it was read, it does not stand either.
    expect(rig.notify.carry(again.items)).toBe(true);
    expect(rig.notify.still(again.items)).toBe(false);
  });

  it('asks at once when its message does not reach the owner beyond the app, or cannot be read; one no message carried '
    + 'in a day and two hours asks then, not before', async () => {
    const rig = setup();
    const evening = await rig.held('dsh_desk', 'th-1');
    expect(rig.notify.keep('dsh_desk', evening.member, DAY_WAIT, 'close_the_day')).toBe(true);
    await rig.notify.pass();
    // Close the day's message does not reach the owner here: it asks at once.
    expect(rig.done).toEqual([{ what: 'ask', checkpoint_id: evening.checkpoint.checkpoint_id }]);
    rig.setMessageOn(async () => { throw new Error('settings unreadable'); });
    const unread = await forTheDay(rig, 'dsh_desk', 'th-2');
    await rig.notify.pass();
    expect(rig.done.at(-1)).toEqual({ what: 'ask', checkpoint_id: unread.checkpoint.checkpoint_id });
    rig.setMessageOn(async (timing) => timing === 'your_day');
    const late = await forTheDay(rig, 'dsh_desk', 'th-3');
    rig.tick(NOTIFY_FIRST_MESSAGE_WAIT_MAX_MS - 1);
    await rig.notify.pass();
    expect(rig.done).toHaveLength(2);
    expect(rig.item(late.run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    rig.tick(15 * MINUTE);
    await rig.notify.pass();
    expect(rig.done.at(-1)).toEqual({ what: 'ask', checkpoint_id: late.checkpoint.checkpoint_id });
  });

  it('a message lists the oldest first, at most its room, saying how many more; never a short wait\'s, another '
    + 'timing\'s or one already carried; nor one whose hold is gone, which it leaves to the pass', async () => {
    const rig = setup();
    const first = await forTheDay(rig, 'dsh_desk', 'th-1');
    rig.tick(1);
    const gone = await forTheDay(rig, 'dsh_desk', 'th-2');
    rig.tick(1);
    const third = await forTheDay(rig, 'dsh_desk', 'th-3');
    const short = await rig.held('dsh_desk', 'th-4');
    expect(rig.notify.keep('dsh_desk', short.member, WAIT)).toBe(true);
    const evening = await rig.held('dsh_desk', 'th-5');
    expect(rig.notify.keep('dsh_desk', evening.member, DAY_WAIT, 'close_the_day')).toBe(true);
    rig.checkpoints.delete(gone.checkpoint.checkpoint_id);
    const two = await rig.notify.forMessage('your_day', 2, rig.now());
    expect(ids(two.items)).toEqual([first.run_id]);
    expect(two.more).toBe(1);
    expect(rig.item(gone.run_id)).toMatchObject({ state: 'waiting', ask_id: null });
    const all = await rig.notify.forMessage('your_day', 10, rig.now());
    expect(ids(all.items)).toEqual([first.run_id, third.run_id]);
    expect(all.more).toBe(0);
    expect(rig.notify.carry(all.items.slice(0, 1))).toBe(true);
    expect(ids((await rig.notify.forMessage('your_day', 10, rig.now())).items)).toEqual([third.run_id]);
    expect(ids((await rig.notify.forMessage('close_the_day', 10, rig.now())).items)).toEqual([evening.run_id]);
    expect(await rig.notify.forMessage('short_wait', 10, rig.now())).toEqual({ items: [], more: 0 });
    expect(await rig.notify.forMessage('your_day', 0, rig.now())).toEqual({ items: [], more: 0 });
  });

  it('one stopped, or asked in its chat, while its message was on its way is left so by what became of the message; and '
    + 'one whose time counts, by any later word of it', async () => {
      const rig = setup();
      const stopped = await forTheDay(rig, 'dsh_desk', 'th-1');
      rig.tick(1);
      const chat = await forTheDay(rig, 'dsh_desk', 'th-2');
      rig.tick(1);
      const counting = await forTheDay(rig, 'dsh_desk', 'th-3');
      const { items } = await rig.notify.forMessage('your_day', 10, rig.now());
      expect(ids(items)).toEqual([stopped.run_id, chat.run_id, counting.run_id]);
      expect(rig.notify.carry(items)).toBe(true);
      rig.bundle(items);
      expect(await rig.answer(items[0]!.ask.ask_id, 'stop')).toBe('answered');
      expect(await rig.notify.askNow(chat.run_id)).toBe(true);
      await rig.notify.carried(items, { kind: 'reached', at: rig.now() });
      const due = rig.now() + DAY_WAIT;
      expect(rig.item(counting.run_id)).toMatchObject({ state: 'waiting', due_at: due });
      await rig.notify.carried(items, { kind: 'not_reached' });
      expect(rig.item(counting.run_id)).toMatchObject({ state: 'waiting', due_at: due });
      expect(noticeOf(rig, items[2])).toMatchObject({ status: 'open' });
      expect(rig.item(stopped.run_id)).toMatchObject({ state: 'stopped', due_at: null });
      expect(rig.item(chat.run_id)).toMatchObject({ state: 'asked', due_at: null });
      expect(rig.done).toEqual([
        { what: 'stop', checkpoint_id: stopped.checkpoint.checkpoint_id },
        { what: 'ask', checkpoint_id: chat.checkpoint.checkpoint_id },
      ]);
    });

  it('the store keeps each item\'s timing, the short wait\'s unless named, and reads one it does not know as the short '
    + 'wait\'s; a message\'s carry, its undoing and its notice out move an item only from where it is', async () => {
    const rig = setup();
    const short = await rig.held('dsh_desk', 'th-1');
    const day = await rig.held('dsh_desk', 'th-2');
    const kept = (call: typeof short) => ({
      hold_run_id: call.run_id, dish_id: 'dsh_desk', case_id: call.case_id, checkpoint_id: call.checkpoint.checkpoint_id,
      wait_ms: WAIT,
    });
    expect(rig.store.keepNotifyItem(kept(short))).toBe(true);
    expect(rig.store.keepNotifyItem({ ...kept(day), timing: 'your_day' })).toBe(true);
    expect(rig.item(short.run_id)?.timing).toBe('short_wait');
    expect(rig.store.messageNotifyItems('your_day', 10)).toEqual({ items: [rig.item(day.run_id)], waiting: 1 });
    // A short wait's is never carried; a day's once, under one ask.
    expect(rig.store.carryNotifyItem(short.run_id, 'ask-x', NOW)).toBe(false);
    expect(rig.store.carryNotifyItem(day.run_id, 'ask-1', NOW + 5)).toBe(true);
    expect(rig.item(day.run_id)).toMatchObject({ ask_id: 'ask-1', due_at: null, next_at: NOW + 5 });
    expect(rig.store.carryNotifyItem(day.run_id, 'ask-2', NOW)).toBe(false);
    expect(rig.store.messageNotifyItems('your_day', 10)).toEqual({ items: [], waiting: 0 });
    // Undone, or out, only under the ask that carried it.
    expect(rig.store.uncarryNotifyItem(day.run_id, 'ask-2', NOW)).toBe(false);
    expect(rig.store.notifyItemOut(day.run_id, 'ask-2', NOW + WAIT)).toBe(false);
    expect(rig.store.uncarryNotifyItem(day.run_id, 'ask-1', NOW + 7)).toBe(true);
    expect(rig.item(day.run_id)).toMatchObject({ ask_id: null, next_at: NOW + 7 });
    expect(rig.store.carryNotifyItem(day.run_id, 'ask-3', NOW)).toBe(true);
    expect(rig.store.notifyItemOut(day.run_id, 'ask-3', NOW + WAIT)).toBe(true);
    expect(rig.item(day.run_id)).toMatchObject({ ask_id: 'ask-3', due_at: NOW + WAIT, next_at: NOW + WAIT });
    // Out once: neither out again nor undone.
    expect(rig.store.notifyItemOut(day.run_id, 'ask-3', NOW + 2 * WAIT)).toBe(false);
    expect(rig.store.uncarryNotifyItem(day.run_id, 'ask-3', NOW)).toBe(false);
    // A short wait's notice goes out once, as before.
    expect(rig.store.notifyItemOut(short.run_id, 'ask-s', NOW + WAIT)).toBe(true);
    expect(rig.store.notifyItemOut(short.run_id, 'ask-s', NOW + WAIT)).toBe(false);
    // A timing this build does not know is the short wait's.
    rig.db.prepare("UPDATE ai_automation_notify_items SET timing='next_week' WHERE hold_run_id=?").run(day.run_id);
    expect(rig.item(day.run_id)?.timing).toBe('short_wait');
  });

  it('one whose hold, words or notice cannot be read is left for the pass to settle and the rest listed; one with no '
    + 'words is "An action"', async () => {
    const rig = setup();
    const calls = [];
    for (const thread of ['th-1', 'th-2', 'th-3', 'th-4']) calls.push(await forTheDay(rig, 'dsh_desk', thread));
    const [hold, notice, blank, fine] = calls;
    rig.unreadable.holds.add(hold!.checkpoint.checkpoint_id);
    rig.unreadable.notices.add(notice!.checkpoint.checkpoint_id);
    rig.unreadable.blank.add(blank!.checkpoint.checkpoint_id);
    const read = await rig.notify.forMessage('your_day', 10, NOW);
    expect(read.items.map((item) => [item.hold_run_id, item.what])).toEqual([[blank!.run_id, 'An action'], [fine!.run_id, 'Create event']]);
    expect(read.more).toBe(0);
    // It kept nothing: each is as it was.
    for (const call of calls) expect(rig.item(call.run_id)).toMatchObject({ state: 'waiting', ask_id: null, due_at: null });
    // Words that cannot be read leave it out as well.
    rig.unreadable.words.add(fine!.checkpoint.checkpoint_id);
    expect(ids((await rig.notify.forMessage('your_day', 10, NOW)).items)).toEqual([blank!.run_id]);
  });

  it('an items table from before timings were kept is given them: what it held is the short wait\'s', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    ensureChatSchema(db);
    db.exec(`CREATE TABLE ai_automation_notify_items (hold_run_id TEXT PRIMARY KEY, dish_id TEXT NOT NULL,
      case_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL, wait_ms INTEGER NOT NULL, due_at INTEGER, ask_id TEXT,
      state TEXT NOT NULL, next_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.prepare(`INSERT INTO ai_automation_notify_items (hold_run_id, dish_id, case_id, checkpoint_id, wait_ms, state,
      created_at, updated_at) VALUES ('run-old', 'dsh_desk', 'case-old', 'cp-old', ?, 'waiting', ?, ?)`).run(WAIT, NOW, NOW);
    const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);
    expect(store.notifyItem('run-old')).toMatchObject({ timing: 'short_wait', state: 'waiting' });
    expect(store.keepNotifyItem({
      hold_run_id: 'run-new', dish_id: 'dsh_desk', case_id: 'case-old', checkpoint_id: 'cp-new', wait_ms: WAIT, timing: 'your_day',
    })).toBe(true);
    expect(store.notifyItem('run-new')).toMatchObject({ timing: 'your_day' });
  });

  it('step 2d-7 — an items table from before deadlines were kept is given them: what it held has none', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    ensureChatSchema(db);
    db.exec(`CREATE TABLE ai_automation_notify_items (hold_run_id TEXT PRIMARY KEY, dish_id TEXT NOT NULL,
      case_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL, wait_ms INTEGER NOT NULL, timing TEXT NOT NULL DEFAULT 'short_wait',
      due_at INTEGER, ask_id TEXT, state TEXT NOT NULL, next_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    db.prepare(`INSERT INTO ai_automation_notify_items (hold_run_id, dish_id, case_id, checkpoint_id, wait_ms, timing, state,
      created_at, updated_at) VALUES ('run-old', 'dsh_desk', 'case-old', 'cp-old', ?, 'your_day', 'waiting', ?, ?)`).run(WAIT, NOW, NOW);
    const store = createAiAutomationStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(7)), () => NOW);
    expect(store.notifyItem('run-old')).toMatchObject({ timing: 'your_day', state: 'waiting', deadline_at: null });
    expect(store.keepNotifyItem({
      hold_run_id: 'run-new', dish_id: 'dsh_desk', case_id: 'case-old', checkpoint_id: 'cp-new', wait_ms: WAIT, deadline_at: NOW + 6 * WAIT,
    })).toBe(true);
    expect(store.notifyItem('run-new')).toMatchObject({ timing: 'short_wait', deadline_at: NOW + 6 * WAIT });
  });
});

describe('part 3, step 3d — the app\'s notice of a call a message carries opens its case\'s Chat; nothing links beyond '
  + 'the app (§17.1; D-336)', () => {
  /** As the composition gives it: the app's own address of a Chat. */
  const caseLink = (chat: string) => `#chat/session/${chat}`;
  /** The case of a call given its Chat, as its rating gives it. */
  const withChat = async (t: ReturnType<typeof setup>, case_id: string, chat: string) => {
    t.db.prepare('INSERT INTO chat_sessions(session_id, created_at, last_active_at) VALUES (?,?,?)').run(chat, NOW, NOW);
    await t.store.rate(case_id, { rank: 'routine', rated: 'routine', forged: false, variables: {}, chat_session_id: chat });
    expect(t.store.caseById(case_id)?.chat_session_id).toBe(chat);
  };
  /** A call's hold made in the Chat `chat`, as the chat's hold records the Chat it was made in. */
  const heldIn = (t: ReturnType<typeof setup>, call: { checkpoint: Checkpoint }, chat: string) => {
    t.checkpoints.set(call.checkpoint.checkpoint_id,
      { ...call.checkpoint, raw_op: { ...call.checkpoint.raw_op!, tier1_session_id: chat } } as Checkpoint);
  };

  it('its case\'s Chat, else the Chat its call was held in; with neither, or a blank one, none, each carried all the '
    + 'same; no item\'s notice carries a link of its own', async () => {
    const t = setup({ caseLink });
    const inCase = await t.held('dsh_desk', 'th-1');
    await withChat(t, inCase.case_id, 'chat-case');
    heldIn(t, inCase, 'chat-turn');
    const turnOnly = await t.held('dsh_desk', 'th-2');
    heldIn(t, turnOnly, 'chat-2');
    const neither = await t.held('dsh_desk', 'th-3');
    // A Chat with no id is none: nothing opens a Chat that is not there.
    const blank = await t.held('dsh_desk', 'th-4');
    heldIn(t, blank, '');
    for (const call of [inCase, turnOnly, neither, blank]) {
      expect(t.notify.keep('dsh_desk', call.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day')).toBe(true);
    }
    const { items } = await t.notify.forMessage('your_day', 10, NOW);
    // Each by its hold (its notice's text, in these doubles), with where the app's notice of it goes.
    expect(new Map(items.map((item) => [item.ask.message.text, item.ask.ui_link_url]))).toStrictEqual(new Map([
      [inCase.checkpoint.checkpoint_id, '#chat/session/chat-case'],
      [turnOnly.checkpoint.checkpoint_id, '#chat/session/chat-2'],
      [neither.checkpoint.checkpoint_id, undefined],
      [blank.checkpoint.checkpoint_id, undefined],
    ]));
    for (const item of items) {
      expect(item.ask.message).toStrictEqual({ title: 'Goes in 1 hour: Create event', text: item.ask.message.text });
    }
  });

  it('control: with no link given, or one that cannot be read, none, and each is carried all the same', async () => {
    const none = setup();
    const failing = setup({ caseLink: () => { throw new Error('the address could not be read'); } });
    for (const t of [none, failing]) {
      const call = await t.held('dsh_desk', 'th-1');
      await withChat(t, call.case_id, 'chat-case');
      expect(t.notify.keep('dsh_desk', call.member, NOTIFY_FIRST_AFTER_MESSAGE_MS, 'your_day')).toBe(true);
      const { items } = await t.notify.forMessage('your_day', 10, NOW);
      expect(items.map((item) => ['ui_link_url' in item.ask, item.ask.message.text]))
        .toEqual([[false, call.checkpoint.checkpoint_id]]);
    }
  });

  it('the short wait\'s notice is the held call\'s ask, which names its Chat (D-336): it links nothing, the app\'s '
    + 'address included, since its card in the app opens its case', async () => {
    const t = setup({ caseLink });
    const call = await t.held('dsh_desk', 'th-1');
    await withChat(t, call.case_id, 'chat-case');
    expect(t.notify.keep('dsh_desk', call.member, WAIT)).toBe(true);
    await t.notify.pass();
    expect(t.asks.map((ask) => ask.message)).toStrictEqual([
      { title: 'Goes in 10 minutes: Create event', text: call.checkpoint.checkpoint_id }]);
  });
});
