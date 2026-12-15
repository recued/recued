/** D-410 ruling 16, part 5c — the colleague's asks and their answers, as the server keeps them (§3.8), and the run each
 *  continues. One ask per action the gate held; the first answer decides, from one of the people named, never one the
 *  action is for, while the ask is open; past its time it reads expired. Its continuation runs once: the ask is the
 *  journal `resumePeerHold` claims, and a continuation that could not start is taken up by the sweep. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { OwnerCheckPersonHold } from '@recued/contracts';

import { createOwnerCheckPersonAnswers } from '../owner-check-person-answers.js';
import { createOwnerCheckPersonAskStore, personWaitOf, type OwnerCheckPersonAsk } from '../storage/owner-check-person-store.js';

const HOUR = 3_600_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const HOLD: OwnerCheckPersonHold = {
  ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', connection_name: 'acct', check_id: 'boss',
  name: 'The boss\'s yes', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 24,
  action: 'run_1|pay|acme/payouts|pay|h1', counterparty: ['ana@payee.test'],
  details: [{ label: 'What', value: 'Pay out: acme/payouts.pay, in Payouts' }, { label: 'Amount', value: '125.00 USD' }],
};
const KEY = { ingredient_id: HOLD.ingredient_id, operation_id: HOLD.operation_id, connection_name: HOLD.connection_name,
  check_id: HOLD.check_id, action: HOLD.action };
const at = (checkpoint_id = 'cp_1') => ({ ...HOLD, run_id: 'run_1', gated_step_id: 'pay', checkpoint_id });

const fresh = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  return { db, clock, store: createOwnerCheckPersonAskStore(db, { now: () => clock.now }) };
};

describe('D-410 ruling 16, part 5c — the colleague\'s asks', () => {
  it('a hold records one open ask for its action, and a hold again points it at the newest checkpoint', () => {
    const { store, clock } = fresh();
    expect(store.answerFor(KEY)).toEqual({ state: 'none' });
    const ask = store.hold(at());
    expect(ask).toMatchObject({ state: 'pending', run_id: 'run_1', checkpoint_id: 'cp_1', from: HOLD.from,
      counterparty: HOLD.counterparty, asked_at: clock.now, expires_at: clock.now + 24 * HOUR });
    expect(store.answerFor(KEY)).toEqual({ state: 'pending', ask_id: ask.ask_id });
    // The same action held again (its run came back to the step): the same ask, at its new hold.
    const again = store.hold(at('cp_2'));
    expect(again.ask_id).toBe(ask.ask_id);
    expect(again.checkpoint_id).toBe('cp_2');
    // Another action, or the same on another connection, is another ask.
    expect(store.hold({ ...at(), action: 'run_2|pay|acme/payouts|pay|h1' }).ask_id).not.toBe(ask.ask_id);
    expect(store.answerFor({ ...KEY, connection_name: 'other' })).toEqual({ state: 'none' });
  });

  it('the first answer decides, only from the people named and never from the one the action is for', () => {
    const { store } = fresh();
    const ask = store.hold(at());
    expect(store.answer({ ask_id: 'nope', by: 'boss@acme.test', answer: 'yes' })).toEqual({ kind: 'unknown' });
    expect(store.answer({ ask_id: ask.ask_id, by: 'someone@else.test', answer: 'yes' }).kind).toBe('not_theirs');
    // Named and the payee both: still not theirs to approve.
    const self = store.hold({ ...at(), action: 'run_9|x', from: ['boss@acme.test', 'ana@payee.test'] });
    expect(store.answer({ ask_id: self.ask_id, by: 'ANA@payee.test', answer: 'yes' }).kind).toBe('not_theirs');
    expect(store.answerFor(KEY)).toEqual({ state: 'pending', ask_id: ask.ask_id });
    const yes = store.answer({ ask_id: ask.ask_id, by: ' CFO@Acme.test ', answer: 'yes' });
    expect(yes).toMatchObject({ kind: 'answered', ask: { state: 'yes', answered_by: 'cfo@acme.test' } });
    expect(store.answerFor(KEY)).toEqual({ state: 'yes', ask_id: ask.ask_id, by: 'cfo@acme.test' });
    expect(store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'no' })).toMatchObject({ kind: 'closed', ask: { state: 'yes' } });
    expect(store.answerFor(KEY)).toMatchObject({ state: 'yes' });
  });

  it('past its time it reads expired, takes no answer, and the sweep closes it once', () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    clock.now += 24 * HOUR;
    expect(store.answerFor(KEY)).toEqual({ state: 'expired', ask_id: ask.ask_id });
    expect(store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' })).toMatchObject({ kind: 'closed', ask: { state: 'expired' } });
    const other = store.hold({ ...at('cp_9'), action: 'run_2|x' });
    clock.now += 24 * HOUR;
    expect(store.expireDue().map((row) => row.ask_id)).toEqual([other.ask_id]);
    expect(store.expireDue()).toEqual([]);
  });

  it('a hold that never became durable is cancelled, and reads as never asked', () => {
    const { store } = fresh();
    const ask = store.hold(at());
    store.cancelForCheckpoint('cp_1');
    expect(store.get(ask.ask_id)?.state).toBe('cancelled');
    expect(store.answerFor(KEY)).toEqual({ state: 'none' });
    expect(store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' }).kind).toBe('closed');
    // Held again, it is asked again.
    expect(store.hold(at('cp_2')).ask_id).not.toBe(ask.ask_id);
  });

  it('its continuation is claimed once, only once answered, and only for the hold it names', () => {
    const { store } = fresh();
    const ask = store.hold(at());
    expect(store.getDelivery(ask.ask_id)).toEqual({ run_id: 'run_1', gated_step_id: 'pay', checkpoint_id: 'cp_1' });
    expect(store.getDelivery('nope')).toBeNull();
    // Still open: nothing to continue.
    expect(store.claimContinuation(ask.ask_id, 'cp_1')).toBe('not_open');
    store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'no' });
    expect(store.claimContinuation(ask.ask_id, 'cp_other')).toBe('not_open');
    expect(store.claimContinuation(ask.ask_id, 'cp_1')).toBe('claimed');
    expect(store.claimContinuation(ask.ask_id, 'cp_1')).toBe('already_claimed');
  });
});

describe('D-410 ruling 16, part 5c-2 — the ask as it is emailed', () => {
  it('its id carries the ask tag\'s shape, kept apart from the owner\'s asks, and it keeps the action in words', () => {
    const { store } = fresh();
    const ask = store.hold(at());
    expect(ask.ask_id).toMatch(/^ask-person-[0-9a-f-]{36}$/);
    expect(store.get(ask.ask_id)?.details).toEqual(HOLD.details);
    expect(ask.delivered).toEqual([]);
  });

  it('keeps the latest reply that named no answer while the ask is open, bounded; an answered ask takes none (2026-12-05)', () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    expect(store.get(ask.ask_id)?.unread_reply).toBeUndefined();
    expect(store.noteUnreadReply(ask.ask_id, { by: 'boss@acme.test', at: clock.now, text: 'approve ____' })).toBe(true);
    expect(store.get(ask.ask_id)?.unread_reply).toEqual({ by: 'boss@acme.test', at: clock.now, text: 'approve ____' });
    expect(store.noteUnreadReply(ask.ask_id, { by: 'cfo@acme.test', at: clock.now + 1, text: 'x'.repeat(900) })).toBe(true);
    const kept = store.get(ask.ask_id)!.unread_reply!;
    expect(kept).toMatchObject({ by: 'cfo@acme.test', at: clock.now + 1 });
    expect(kept.text).toHaveLength(500);
    expect(personWaitOf(store.get(ask.ask_id)!).unread_reply).toEqual(kept);
    // Answered: a reply that comes after changes nothing.
    store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' });
    expect(store.noteUnreadReply(ask.ask_id, { by: 'boss@acme.test', at: clock.now + 2, text: 'oops' })).toBe(false);
    expect(store.get(ask.ask_id)?.unread_reply).toEqual(kept);
  });

  it('a table made before the reply was kept gains its column', () => {
    const { db, clock } = fresh();
    db.exec('ALTER TABLE owner_check_person_asks DROP COLUMN unread_reply_json');
    const store = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
    const ask = store.hold(at());
    expect(store.noteUnreadReply(ask.ask_id, { by: 'boss@acme.test', at: clock.now, text: 'ok' })).toBe(true);
    expect(store.get(ask.ask_id)?.unread_reply?.text).toBe('ok');
  });

  it('is emailed to each colleague once; what failed is kept, and only an ask a minute old is tried again', () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    // Not yet: its hold may still be becoming durable.
    expect(store.toDeliver(clock.now - 60_000)).toEqual([]);
    clock.now += 60_000;
    expect(store.toDeliver(clock.now - 60_000).map((row) => row.ask_id)).toEqual([ask.ask_id]);
    store.markDeliveryFailed(ask.ask_id, 'the mailbox could not send');
    expect(store.get(ask.ask_id)?.delivery_error).toBe('the mailbox could not send');
    store.markDelivered(ask.ask_id, ' BOSS@acme.test ');
    store.markDelivered(ask.ask_id, 'boss@acme.test');
    expect(store.get(ask.ask_id)).toMatchObject({ delivered: ['boss@acme.test'] });
    expect(store.get(ask.ask_id)?.delivery_error).toBeUndefined();
    // The CFO still waits for it.
    expect(store.toDeliver(clock.now).map((row) => row.ask_id)).toEqual([ask.ask_id]);
    store.markDelivered(ask.ask_id, 'cfo@acme.test');
    expect(store.toDeliver(clock.now)).toEqual([]);
  });

  it('an ask that is answered, past its time or cancelled is not emailed again', () => {
    const { store, clock } = fresh();
    const answered = store.hold(at());
    store.answer({ ask_id: answered.ask_id, by: 'boss@acme.test', answer: 'yes' });
    store.hold({ ...at('cp_2'), action: 'run_2|x' });
    store.cancelForCheckpoint('cp_2');
    const lapsing = store.hold({ ...at('cp_3'), action: 'run_3|x' });
    clock.now += 24 * HOUR;
    expect(store.toDeliver(clock.now)).toEqual([]);
    expect(store.get(lapsing.ask_id)?.state).toBe('pending');
  });

  it('opens a table part 5c-1 made, adding what part 5c-2 keeps', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    db.exec(`CREATE TABLE owner_check_person_asks (ask_id TEXT PRIMARY KEY, ingredient_id TEXT NOT NULL, operation_id TEXT NOT NULL,
      connection_name TEXT NOT NULL, check_id TEXT NOT NULL, action TEXT NOT NULL, name TEXT NOT NULL, from_json TEXT NOT NULL,
      counterparty_json TEXT NOT NULL, run_id TEXT NOT NULL, gated_step_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL,
      asked_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL, answered_by TEXT, answered_at INTEGER,
      closed_at INTEGER, continuation_claimed INTEGER NOT NULL DEFAULT 0)`);
    db.prepare(`INSERT INTO owner_check_person_asks VALUES ('person-ask-old', 'a', 'a.pay', 'acct', 'boss', 'run_0|x', 'Old',
      '["boss@acme.test"]', '[]', 'run_0', 'pay', 'cp_0', 1, ${String(2_000 * HOUR)}, 'pending', NULL, NULL, NULL, 0)`).run();
    const store = createOwnerCheckPersonAskStore(db, { now: () => 1_000 * HOUR });
    expect(store.get('person-ask-old')).toMatchObject({ state: 'pending', details: [], delivered: [] });
    expect(store.hold(at()).details).toEqual(HOLD.details);
  });
});

describe('D-410 ruling 23, step 23f — a hold a newer version replaced', () => {
  it('closes its open ask naming what replaced it, once; an ask that is not open, or not a hold\'s, is left', () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    const answered = store.hold({ ...at('cp_2'), action: 'run_2|x' });
    store.answer({ ask_id: answered.ask_id, by: 'boss@acme.test', answer: 'yes' });
    clock.now += 1;
    expect(store.replaceForCheckpoint('cp_1', 'run_new').map((row) => row.ask_id)).toEqual([ask.ask_id]);
    expect(store.get(ask.ask_id)).toMatchObject({ state: 'cancelled', replaced_by: 'run_new' });
    // As a cancelled one reads: never asked, so the newer version's hold asks again.
    expect(store.answerFor(KEY)).toEqual({ state: 'none' });
    // It continues nothing (its run was withdrawn); the answered one still continues its own.
    expect(store.toContinue(clock.now).map((row) => row.ask_id)).toEqual([answered.ask_id]);
    expect(store.replaceForCheckpoint('cp_1', 'run_newer')).toEqual([]);
    expect(store.get(ask.ask_id)?.replaced_by).toBe('run_new');
    expect(store.replaceForCheckpoint('cp_2', 'run_new')).toEqual([]);
    expect(store.get(answered.ask_id)).toMatchObject({ state: 'yes' });
    expect(store.get(answered.ask_id)?.replaced_by).toBeUndefined();
    // A hold that never became durable is cancelled, not replaced: nobody is told of it.
    store.hold({ ...at('cp_3'), action: 'run_3|x' });
    store.cancelForCheckpoint('cp_3');
    expect(store.waiting()).toEqual([]);
  });

  it('a reply after it is noted once for each colleague, and only on one replaced', () => {
    const { store } = fresh();
    const ask = store.hold(at());
    expect(store.noteReplacedReply(ask.ask_id, 'boss@acme.test')).toBe(false);
    store.replaceForCheckpoint('cp_1', 'run_new');
    expect(store.noteReplacedReply(ask.ask_id, ' BOSS@acme.test ')).toBe(true);
    expect(store.noteReplacedReply(ask.ask_id, 'boss@acme.test')).toBe(false);
    expect(store.noteReplacedReply(ask.ask_id, 'cfo@acme.test')).toBe(true);
    expect(store.get(ask.ask_id)?.replaced_replied).toEqual(['boss@acme.test', 'cfo@acme.test']);
    expect(store.noteReplacedReply('person-ask-none', 'boss@acme.test')).toBe(false);
  });

  it('keeps each address\'s Message-ID, and what a newer version\'s request replaces; a table made before gains them', () => {
    const { db, clock } = fresh();
    for (const column of ['sent_ids_json', 'replaced_by', 'replaces_at', 'replaced_replied_json']) {
      db.exec(`ALTER TABLE owner_check_person_asks DROP COLUMN ${column}`);
    }
    const store = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
    const ask = store.hold({ ...at(), replaces_at: 42 });
    expect(ask.replaces_at).toBe(42);
    expect(store.hold({ ...at('cp_2'), action: 'run_2|x' }).replaces_at).toBeUndefined();
    store.markDelivered(ask.ask_id, ' BOSS@acme.test ', '<sent-1@recued-owner.example>');
    store.markDelivered(ask.ask_id, 'cfo@acme.test');
    expect(store.get(ask.ask_id)).toMatchObject({ delivered: ['boss@acme.test', 'cfo@acme.test'],
      sent_ids: { 'boss@acme.test': '<sent-1@recued-owner.example>' } });
    // Delivered already: a second id is not kept over the first.
    store.markDelivered(ask.ask_id, 'boss@acme.test', '<sent-9@recued-owner.example>');
    expect(store.get(ask.ask_id)?.sent_ids).toEqual({ 'boss@acme.test': '<sent-1@recued-owner.example>' });
  });
});

describe('D-410 ruling 16, part 5c — an answer continues its run, once', () => {
  const answering = (store: ReturnType<typeof fresh>['store'], clock: { now: number }, fails = { times: 0 }) => {
    const continued: OwnerCheckPersonAsk[] = [];
    const answers = createOwnerCheckPersonAnswers({
      store, now: () => clock.now, retryAfterMs: 60_000,
      continueHold: async (ask) => {
        if (fails.times > 0) { fails.times -= 1; throw new Error('the server is still starting'); }
        continued.push(ask);
        return { kind: 'resumed' };
      },
    });
    return { answers, continued };
  };

  it('an answer continues the run it holds; one that changed nothing continues nothing', async () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    const { answers, continued } = answering(store, clock);
    expect(await answers.answer({ ask_id: ask.ask_id, by: 'someone@else.test', answer: 'yes' }))
      .toMatchObject({ outcome: { kind: 'not_theirs' } });
    expect(continued).toEqual([]);
    expect(await answers.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' }))
      .toMatchObject({ outcome: { kind: 'answered' }, continued: { kind: 'resumed' } });
    expect(continued.map((row) => row.ask_id)).toEqual([ask.ask_id]);
    // Done with: the sweep does not continue it again.
    clock.now += HOUR;
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
    expect(continued).toHaveLength(1);
  });

  it('a continuation that could not start is left for the sweep, which takes it up after a while', async () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    const fails = { times: 1 };
    const { answers, continued } = answering(store, clock, fails);
    expect(await answers.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'yes' }))
      .toMatchObject({ outcome: { kind: 'answered' }, deferred: 'the server is still starting' });
    // Not at once: the answer's own continuation may still be under way.
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
    clock.now += 60_000;
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 1, emailed: 0 });
    expect(continued.map((row) => row.ask_id)).toEqual([ask.ask_id]);
  });

  it('the sweep emails again an ask that could not be emailed, once it is a minute old, counting what went', async () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    const tried: string[] = [];
    const answers = createOwnerCheckPersonAnswers({
      store, now: () => clock.now, retryAfterMs: 60_000, continueHold: async () => ({ kind: 'resumed' }),
      deliver: async (ask_id) => { tried.push(ask_id); store.markDelivered(ask_id, 'boss@acme.test'); return { sent: 1 }; },
    });
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
    expect(tried).toEqual([]);
    clock.now += 60_000;
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 1 });
    expect(tried).toEqual([ask.ask_id]);
    // The CFO has not had it yet, so it is tried again, and stops once both have.
    store.markDelivered(ask.ask_id, 'cfo@acme.test');
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
    expect(tried).toEqual([ask.ask_id]);
  });

  it('the sweep expires what nobody answered in time and continues its run, so the gate refuses it', async () => {
    const { store, clock } = fresh();
    const ask = store.hold(at());
    const { answers, continued } = answering(store, clock);
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
    clock.now += 24 * HOUR;
    expect(await answers.sweep()).toEqual({ expired: 1, continued: 1, emailed: 0 });
    expect(continued).toEqual([expect.objectContaining({ ask_id: ask.ask_id, state: 'expired' })]);
    expect(await answers.sweep()).toEqual({ expired: 0, continued: 0, emailed: 0 });
  });
});
