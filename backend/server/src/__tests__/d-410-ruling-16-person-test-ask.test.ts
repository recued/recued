/** D-410 ruling 16, part 5c-3 — a colleague's yes, tested before it vouches (§3.8; §3.4, rule 10): a test ask to each
 *  colleague the check names, in one round. The round is kept as the check's test, for the check as it was written.
 *  Ruling 22, step 2: it is the check's practice, and the first Approve sets the check up; a Do not approve is that
 *  colleague declining, and it fails only when none of them approved (each declined, gave no answer in time, or could
 *  not be emailed). A newer round closes an older one, whose late answer proves nothing. A test ask holds no run: its
 *  answer and its lapse go to the check's test, never to a continuation. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownerCheckDefinitionHash, ownerCheckTestStands, type OwnerCheck } from '@recued/contracts';

import { createOwnerCheckPersonAnswers } from '../owner-check-person-answers.js';
import { ownerCheckPersonEmail } from '../owner-check-person-mail.js';
import { createOwnerCheckPersonTests } from '../owner-check-person-tests.js';
import { createOwnerCheckPersonAskStore } from '../storage/owner-check-person-store.js';
import { createOwnerCheckTestStore } from '../storage/owner-check-test-store.js';

const HOUR = 3_600_000;
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const BOSS: OwnerCheck = {
  ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', check_id: 'boss', name: 'The boss\'s yes',
  terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 48 },
};
const MANIFEST = { slug: 'acme-payouts', name: 'Acme payouts', operations: {
  'payout.create': { operation_id: 'acme-payouts.payout.create', risk_tier: 'write', terms: [{ term: 'pay_out' }] },
} } as never;

const world = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const clock = { now: 1_000 * HOUR };
  const store = createOwnerCheckPersonAskStore(db, { now: () => clock.now });
  const tests = createOwnerCheckTestStore(db);
  const deliver = vi.fn(async (ask_id: string) => { store.markDelivered(ask_id, store.get(ask_id)!.from[0]!); return { sent: 1 }; });
  const personTests = createOwnerCheckPersonTests({ store, tests, deliver, manifestOf: () => MANIFEST, now: () => clock.now });
  const continued: string[] = [];
  // As the server composes it: the sweep emails again what could not be emailed, with the same mailer.
  const answers = createOwnerCheckPersonAnswers({ store, now: () => clock.now, onTestAsk: personTests.record, deliver,
    continueHold: async (ask) => { continued.push(ask.ask_id); return { kind: 'resumed' }; } });
  const stands = () => ownerCheckTestStands(tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id), ownerCheckDefinitionHash(BOSS));
  return { db, clock, store, tests, deliver, personTests, answers, continued, stands };
};

describe('D-410 ruling 16, part 5c-3 — the test ask', () => {
  it('sends one to each colleague, in one round for the check as it was written, and waits for their answers', async () => {
    const w = world();
    const test = await w.personTests.start(BOSS);
    const round = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, test.result.round!);
    expect(round.map((ask) => ({ from: ask.from, kind: ask.kind, state: ask.state }))).toEqual([
      { from: ['boss@acme.test'], kind: 'test', state: 'pending' }, { from: ['cfo@acme.test'], kind: 'test', state: 'pending' },
    ]);
    expect(round.every((ask) => ask.ask_id.startsWith('ask-person-test-') && ask.test_round === round[0]!.test_round
      && ask.definition_hash === ownerCheckDefinitionHash(BOSS) && ask.expires_at === w.clock.now + 48 * HOUR)).toBe(true);
    // The action in words, as a real ask says it, though no call is made.
    expect(round[0]!.details).toEqual([{ label: 'What', value: 'Pay out: acme-payouts.payout.create, in Acme payouts' }]);
    expect(w.deliver.mock.calls.map(([ask_id]) => ask_id)).toEqual(round.map((ask) => ask.ask_id));
    expect(test).toMatchObject({ proven: false, definition_hash: ownerCheckDefinitionHash(BOSS), result: {
      colleagues: [{ address: 'boss@acme.test' }, { address: 'cfo@acme.test' }], waits_until: w.clock.now + 48 * HOUR } });
    expect(w.stands()).toBe(false);
    // A test ask is never a hold's: the gate's question finds none of it, even asked for its very action.
    expect(w.store.answerFor({ ingredient_id: BOSS.ingredient_id, operation_id: BOSS.operation_id, connection_name: '',
      check_id: BOSS.check_id, action: round[0]!.action })).toEqual({ state: 'none' });
  });

  it('ruling 22, step 2: the first Approve sets it up, and the check then vouches; the others still to come are shown', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    const [boss, cfo] = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
    expect((await w.answers.answer({ ask_id: boss!.ask_id, by: 'boss@acme.test', answer: 'yes' })).continued).toBeUndefined();
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: true,
      result: { proven: true, colleagues: [{ address: 'boss@acme.test', answer: 'yes' }, { address: 'cfo@acme.test' }] } });
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.waits_until).toBeUndefined();
    expect(w.stands()).toBe(true);
    // The other's answer, when it comes, is kept beside it: their no declines the role, and the check stays set up.
    await w.answers.answer({ ask_id: cfo!.ask_id, by: 'cfo@acme.test', answer: 'no' });
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: true,
      result: { proven: true, colleagues: [{ answer: 'yes' }, { address: 'cfo@acme.test', answer: 'no' }] } });
    expect(w.stands()).toBe(true);
    expect(w.continued).toEqual([]);
    // Each is done with once recorded: the sweep does not take it up again, ahead of a hold's ask.
    expect(w.store.toContinue(Number.MAX_SAFE_INTEGER)).toEqual([]);
    // Written again, it is another check: its test no longer stands.
    expect(ownerCheckTestStands(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id),
      ownerCheckDefinitionHash({ ...BOSS, source: { kind: 'person', from: ['boss@acme.test'] } }))).toBe(false);
  });

  it('says whose reply could not be read while the round waits; their later Approve still counts (2026-12-05)', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    const [boss] = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
    w.clock.now += 1_000;
    expect(w.answers.unread({ ask_id: boss!.ask_id, by: 'boss@acme.test', text: 'approve ____' })).toBe(true);
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: false,
      result: { colleagues: [{ address: 'boss@acme.test', unread: { at: w.clock.now, text: 'approve ____' } },
        { address: 'cfo@acme.test' }] } });
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.waits_until).toBeDefined();
    await w.answers.answer({ ask_id: boss!.ask_id, by: 'boss@acme.test', answer: 'yes' });
    const after = w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)!.result.colleagues![0]!;
    expect(after).toEqual({ address: 'boss@acme.test', answer: 'yes' });
    expect(w.continued).toEqual([]);
  });

  it('a Do not approve declines; it waits while one may still approve, and fails only when none approved, saying whose', async () => {
    const no = world();
    const noStarted = await no.personTests.start(BOSS);
    const [boss, cfo] = no.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, noStarted.result.round!);
    await no.answers.answer({ ask_id: boss!.ask_id, by: 'boss@acme.test', answer: 'no' });
    // The boss declined; the cfo may still approve: it waits for them.
    expect(no.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: false,
      result: { colleagues: [{ address: 'boss@acme.test', answer: 'no' }, { address: 'cfo@acme.test' }] } });
    expect(no.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.waits_until).toBe(boss!.expires_at);
    await no.answers.answer({ ask_id: cfo!.ask_id, by: 'cfo@acme.test', answer: 'no' });
    expect(no.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: false,
      result: { colleagues: [{ answer: 'no' }, { answer: 'no' }] } });
    expect(no.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.waits_until).toBeUndefined();
    // One approved before the other's time ran out: set up, the other shown as having given no answer.
    const late = world();
    const lateStarted = await late.personTests.start(BOSS);
    const [first] = late.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, lateStarted.result.round!);
    await late.answers.answer({ ask_id: first!.ask_id, by: 'boss@acme.test', answer: 'yes' });
    late.clock.now += 48 * HOUR;
    await late.answers.sweep();
    expect(late.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: true,
      result: { colleagues: [{ address: 'boss@acme.test', answer: 'yes' }, { address: 'cfo@acme.test', lapsed: true }] } });
    // None answered in time: it fails, saying whose.
    const silent = world();
    await silent.personTests.start(BOSS);
    silent.clock.now += 48 * HOUR;
    await silent.answers.sweep();
    expect(silent.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: false,
      result: { colleagues: [{ lapsed: true }, { lapsed: true }] } });
    expect(silent.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.waits_until).toBeUndefined();
    expect(late.continued).toEqual([]);
  });

  it('says whom it could not be emailed to', async () => {
    const w = world();
    w.deliver.mockImplementation(async (ask_id) => {
      w.store.markDeliveryFailed(ask_id, 'the mailbox could not send');
      return { sent: 0, failed: 'the mailbox could not send' };
    });
    expect((await w.personTests.start(BOSS)).result.colleagues).toEqual([
      { address: 'boss@acme.test', undelivered: 'the mailbox could not send' },
      { address: 'cfo@acme.test', undelivered: 'the mailbox could not send' },
    ]);
  });

  it('a new round closes an open one, whose late answer then proves nothing', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    const [old] = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
    w.clock.now += 1;
    await w.personTests.start(BOSS);
    expect(w.store.get(old!.ask_id)?.state).toBe('cancelled');
    expect((await w.answers.answer({ ask_id: old!.ask_id, by: 'boss@acme.test', answer: 'yes' })).outcome.kind).toBe('closed');
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.colleagues?.every((c) => c.answer === undefined))
      .toBe(true);
  });

  it('its email says it is a practice: approving it does nothing, the reply is real, and it asks for Approve', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    const [boss] = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
    const email = ownerCheckPersonEmail(boss!);
    expect(email.subject).toBe(`A practice: will you approve these? Pay out [#${boss!.ask_id}]`);
    expect(email.body_text).toContain('This is a practice: approving it does nothing, but your reply is real');
    expect(email.body_text).toContain('reply to this email with just:\n- Approve');
    expect(email.body_text).toContain('If no answer comes by 1970-02-13 16:00 UTC, the practice lapses.');
  });

  it('a late answer to a round that was withdrawn, or whose check was removed, proves nothing', async () => {
    const withdrawn = world();
    const withdrawnStarted = await withdrawn.personTests.start(BOSS);
    // A payout read back different while it waits: the waiting test is withdrawn with the op's.
    expect(withdrawn.tests.withdrawForOp(BOSS.ingredient_id, BOSS.operation_id, 'a payout read back different')).toBe(1);
    for (const ask of withdrawn.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, withdrawnStarted.result.round!)) {
      await withdrawn.answers.answer({ ask_id: ask.ask_id, by: ask.from[0]!, answer: 'yes' });
    }
    expect(withdrawn.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: false,
      withdrawn_because: 'a payout read back different' });
    expect(withdrawn.stands()).toBe(false);
    const removed = world();
    const removedStarted = await removed.personTests.start(BOSS);
    removed.tests.forget(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id);
    for (const ask of removed.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, removedStarted.result.round!)) {
      await removed.answers.answer({ ask_id: ask.ask_id, by: ask.from[0]!, answer: 'yes' });
    }
    expect(removed.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toBeUndefined();
    // And each is done with, not taken up again by every sweep.
    expect(removed.store.toContinue(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it('once emailed at last by the sweep, it no longer says it could not be', async () => {
    const w = world();
    w.deliver.mockImplementationOnce(async (ask_id) => {
      w.store.markDeliveryFailed(ask_id, 'the mailbox could not send');
      return { sent: 0, failed: 'the mailbox could not send' };
    });
    expect((await w.personTests.start(BOSS)).result.colleagues).toEqual([
      { address: 'boss@acme.test', undelivered: 'the mailbox could not send' }, { address: 'cfo@acme.test' },
    ]);
    w.clock.now += 61_000;
    expect((await w.answers.sweep()).emailed).toBe(1);
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.result.colleagues).toEqual([
      { address: 'boss@acme.test' }, { address: 'cfo@acme.test' },
    ]);
  });

  it('keeps its time when nothing changed, so a passed test says when it passed', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    w.clock.now += 5_000;
    w.personTests.record(w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!)[0]!);
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)?.at).toBe(started.at);
  });

  it('refuses a check that names no colleague, sending nothing', async () => {
    const w = world();
    await expect(w.personTests.start({ ...BOSS, source: { kind: 'person', from: [] } }))
      .rejects.toThrow('This check names no colleague to send a test ask to.');
    expect(w.deliver).not.toHaveBeenCalled();
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toBeUndefined();
  });

  it('an older round\'s answer, recorded late, leaves the newer round\'s test as it is', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    const [boss] = w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
    await w.answers.answer({ ask_id: boss!.ask_id, by: 'boss@acme.test', answer: 'yes' });
    w.clock.now += 1;
    const newer = await w.personTests.start(BOSS);
    // Its recording retried after the newer round went out (a sweep after a failed one): nothing of it is kept.
    w.personTests.record(w.store.get(boss!.ask_id)!);
    expect(w.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toEqual(newer);
    expect(newer.result.colleagues?.every((colleague) => colleague.answer === undefined)).toBe(true);
  });

  it('a hold\'s checkpoint closing never closes a test ask', async () => {
    const w = world();
    const started = await w.personTests.start(BOSS);
    w.store.cancelForCheckpoint('');
    expect(w.store.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!).map((ask) => ask.state))
      .toEqual(['pending', 'pending']);
  });
});

