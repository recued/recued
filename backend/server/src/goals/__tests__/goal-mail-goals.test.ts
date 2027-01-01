/** D-444 §4.2 — goals that count emails of one kind, and goals that such an email wakes: the real goals over the real
 *  store of what is read from mail. */
import { describe, expect, it } from 'vitest';

import { goalMailName, type GoalDraft, type GoalMailNumber } from '@recued/contracts';

import type { GoalServiceDeps } from '../goal-service.js';
import { ANY, eur, inbox, QUOTES, TOTAL, YES } from './goal-inbox.js';
import { at, world, WORKS } from './goal-world.js';

const COUNTS: GoalDraft = { words: 'Ten clients say yes', number: YES, target: { value: 10, way: 'up' }, target_on: '2027-01-31', automations: [] };
const WAKES_ON = [{ type: 'custom_quotes' as const, where: { answer: 'yes' } }];
const WOKEN: GoalDraft = { ...WORKS, automations: [], work: { ...WORKS.work!, wakes_on: WAKES_ON } };

/** Goals with the owner's mail beside them, on one clock. */
const both = (over: Partial<GoalServiceDeps> = {}) => {
  const clock = { now: at('2027-01-04', '08:00') }; const mail = inbox([QUOTES], clock);
  const w = world({ mail: mail.numbers, now: () => clock.now, ...over });
  // The world's own clock moves this one.
  Object.defineProperty(w.state, 'now', { get: () => clock.now, set: (now: number) => { clock.now = now; } });
  const HOUR = 3_600_000;
  const later = (hours: number): Promise<string[]> => w.look(clock.now + hours * HOUR);
  /** Something was read, corrected or deleted: the goals that count it look within the minute. */
  const soon = async (): Promise<string[]> => {
    const before = w.trail().length; clock.now += 61_000;
    w.service.mailRead();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    return w.trail().slice(before);
  };
  return { ...w, mail, clock, later, soon };
};

describe('a goal that counts emails', () => {
  it('starts from what is there, and moves as they come in', async () => {
    const { mail, started, soon, service, state } = both();
    mail.came('a', '2027-01-04T07:00', { quote_no: '1', answer: 'yes' });
    await started(COUNTS);
    expect((await service.page('goal_00001')).standing).toMatchObject({ now: { value: 1 }, from: { value: 1 } });
    mail.came('b', '2027-01-04T07:30', { quote_no: '2', answer: 'yes' });
    expect(await soon()).toEqual(['Quote answers (answer: yes): from 1 to 2.']);
    // Nothing of it changed, so nothing is read, and nothing said.
    expect(await soon()).toEqual([]);
    // No recipe ran for it, and no AI.
    expect(state.reads).toEqual([]); expect(state.turns).toEqual([]);
  });
  it('is read while Recued is paused, which starts nothing', async () => {
    const { mail, started, soon, state } = both();
    await started(COUNTS); state.runs = false;
    mail.came('a', '2027-01-04T07:00', { answer: 'yes' });
    expect(await soon()).toEqual(['Quote answers (answer: yes): from 0 to 1.']);
  });
  it('notices within the hour what no event told it of', async () => {
    const { mail, started, later } = both();
    await started(COUNTS); mail.came('a', '2027-01-04T07:00', { answer: 'yes' });
    expect(await later(1)).toEqual(['Quote answers (answer: yes): from 0 to 1.']);
    mail.corrected('a', { answer: 'no' });
    expect(await later(1)).toEqual(['Quote answers (answer: yes): from 1 to 0.']);
  });
  it('keeps what a deleted email counted', async () => {
    const { mail, started, soon, service, store } = both();
    mail.came('a', '2027-01-04T07:00', { quote_no: '1', answer: 'yes', total: eur('250') }); mail.came('b', '2027-01-03', { quote_no: '2', answer: 'yes', total: eur('90') });
    mail.came('c', '2027-01-04T07:10', { quote_no: '2', answer: 'yes' }, { thing: 'thing_b' });
    await started({ ...COUNTS, number: { ...TOTAL, measure: goalMailName(QUOTES, TOTAL) }, target: { value: 5_000, way: 'up' } });
    expect((await service.page('goal_00001')).counted).toEqual({ total: 1, latest: [{ at: at('2027-01-04', '07:00'), amount: 250, thing_id: 'thing_a' }] });
    // What it knows of and does not count stays out of sight, and is known.
    expect(store.counted('goal_00001')).toMatchObject([{ thing_id: 'thing_a' }, { thing_id: 'thing_b', out: true }]);
    mail.deleted('a');
    expect(await soon()).toEqual([]);
    const { standing, counted } = await service.page('goal_00001'); expect(standing.now).toMatchObject({ value: 250, unit: 'EUR' });
    // Nothing leads to it any more.
    expect(counted).toEqual({ total: 1, latest: [{ at: at('2027-01-04', '07:00'), amount: 250 }] });
  });
  it('does not start, and does not move, while a mailbox is behind', async () => {
    const { mail, set, service, started, later } = both();
    mail.health.work = { last_indexed_at: 1 }; const goal = await set(COUNTS);
    await expect(service.start('goal_00001', goal.revision)).rejects.toThrow('Its number cannot be read yet, so the goal cannot start. The mail of me@studio.example is not up to date here, so something may be missing.');
    mail.health.work = undefined; await service.remove('goal_00001'); await started(COUNTS);
    mail.came('a', '2027-01-04T07:00', { answer: 'yes' }); mail.health.work = { last_indexed_at: 1 };
    expect(await later(1)).toEqual(['Its number could not be read in full, so it does not count: The mail of me@studio.example is not up to date here, so something may be missing.']);
    expect((await service.page('goal_00001'))).toMatchObject({ standing: { now: { value: 0 } }, unread: { state: 'incomplete' } });
    // Back again, it is read at once at the next look.
    mail.health.work = undefined;
    expect(await later(1)).toEqual(['Quote answers (answer: yes): from 0 to 1.']);
  });
  it('is over when it is there', async () => {
    const { mail, started, soon, state, goal } = both();
    await started({ ...COUNTS, target: { value: 2, way: 'up' } });
    mail.came('a', '2027-01-04T07:00', { answer: 'yes' }); mail.came('b', '2027-01-04T07:00', { answer: 'yes' });
    await soon();
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'reached' });
    expect(state.told).toEqual(['Ten clients say yes — Reached. Quote answers (answer: yes): 2, and the goal was 2.']);
  });
  it('counts its last day to the end, and is read the morning after', async () => {
    const { mail, started, look, goal } = both();
    await started({ ...COUNTS, target_on: '2027-01-05' });
    mail.came('a', '2027-01-05T23:50', { answer: 'yes' }); mail.came('b', '2027-01-06T00:10', { answer: 'yes' });
    expect(await look(at('2027-01-06', '08:30'))).toEqual(['Quote answers (answer: yes): from 0 to 1.', 'Its date has passed. Quote answers (answer: yes): 1, and the goal was 10.']);
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'date' });
  });
  it('begins with nothing of the emails it counted before, once it counts others', async () => {
    const { mail, started, service, store } = both();
    mail.came('a', '2027-01-04T07:00', { answer: 'yes' }); const goal = await started(COUNTS);
    mail.deleted('a');
    // Another day, or another target: still the same emails.
    const longer = await service.save({ goal_id: 'goal_00001', revision: goal.revision, draft: { ...COUNTS, target_on: '2027-02-28' } });
    expect((await service.page('goal_00001')).standing.now?.value).toBe(1);
    const other = await service.save({ goal_id: 'goal_00001', revision: longer.revision, draft: { ...COUNTS, number: { ...ANY, where: { answer: 'no' }, measure: 'Quote answers (answer: no)' } } });
    expect((await service.page('goal_00001')).standing.now?.value).toBe(0); expect(store.counted('goal_00001')).toEqual([]);
    expect(other.revision).toBe(longer.revision + 1);
    // Another kind of number leaves none either.
    mail.came('b', '2027-01-04T07:00', { answer: 'no' }); await service.save({ goal_id: 'goal_00001', revision: other.revision, draft: { ...COUNTS, number: { ...ANY, where: { answer: 'no' }, measure: 'x' } } });
    expect(store.counted('goal_00001')).toHaveLength(1);
    await service.save({ goal_id: 'goal_00001', revision: other.revision + 1, draft: { ...COUNTS, number: { kind: 'owner', question: 'How many?', answer: 'number', ask_on: [1] } }, value: 3 });
    expect(store.counted('goal_00001')).toEqual([]);
  });
  it('can go on from its first day, or count anew', async () => {
    const { mail, started, look, service, goal } = both();
    mail.came('a', '2027-01-04T07:00', { answer: 'yes' }); await started({ ...COUNTS, target_on: '2027-01-05' });
    await look(at('2027-01-06', '08:30')); mail.came('b', '2027-01-06T08:40', { answer: 'yes' });
    expect((await service.page('goal_00001')).again).toEqual({ anew_from: '2027-01-06', go_on_from: '2027-01-04' });
    const moved = await service.save({ goal_id: 'goal_00001', revision: goal().revision, draft: { ...COUNTS, target_on: '2027-01-31' } });
    await service.start('goal_00001', moved.revision, { count_from: '2027-01-06' });
    expect(goal().number).toEqual({ ...YES, since: '2027-01-06' }); expect((await service.page('goal_00001')).standing.now?.value).toBe(1);
  });
  it('is read once for its form, and refused where its kind is not here', async () => {
    const { mail, service, set } = both(); mail.came('a', '2027-01-04T07:00', { answer: 'yes' });
    expect(await service.tryNumber({ number: YES, target_on: '2027-01-31' })).toMatchObject({ state: 'read', value: 1, by: 'mail' });
    await expect(set({ ...COUNTS, number: { ...YES, type: 'custom_gone' } })).rejects.toThrow('That kind of email is not here any more. Choose again.');
    mail.template(); mail.template('purchase', false);
    expect((await service.choices()).mail).toEqual({ types: [QUOTES], templates: [expect.objectContaining({ type: 'custom_quotes', name: 'What clients answer', active: true })] });
  });
  it('stays as it is when its kind goes, and says so', async () => {
    const { mail, started, service, later } = both(); const goal = await started(COUNTS);
    mail.db.prepare('DELETE FROM mail_fact_type').run(); mail.came('a', '2027-01-04T07:00', { answer: 'yes' });
    expect(await later(1)).toEqual(['Its number could not be read: That kind of email is not here any more. Choose again.']);
    // Its words can still be changed.
    expect((await service.save({ goal_id: 'goal_00001', revision: goal.revision, draft: { ...COUNTS, words: 'Ten yeses' } })).words).toBe('Ten yeses');
  });
});

describe('a goal that an email wakes', () => {
  it('starts a turn for it, whose record says what came in and where it is', async () => {
    const { mail, started, tick, settled, state, service, trail } = both();
    await started(WOKEN); await tick(); const before = state.turns.length;
    mail.template(); mail.came('a', '2027-01-04T08:00', { answer: 'yes' });
    let record: Record<string, unknown> | undefined;
    state.turn = async (_turn, call) => { record = (await call('goal.record')).result; };
    service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before + 1);
    expect(state.turns.at(-1)!.message).toContain('You work now because an email came in of a kind that the user let wake you, and the record says where it is');
    expect(record?.lately ?? record?.since_your_last_turn).toEqual(expect.arrayContaining([expect.stringContaining('An email came in: “Quote answers”, answer: yes. Read it with mail.read, slug "work", record_id "a".')]));
    expect(trail()).toContain('An email came in: “Quote answers”, answer: yes.');
  });
  it('is not woken by another, or by the owner\'s own', async () => {
    const { mail, started, tick, settled, state, service } = both();
    await started(WOKEN); await tick(); const before = state.turns.length;
    mail.came('no', '2027-01-04T08:00', { answer: 'no' }); mail.came('own', '2027-01-04T08:00', { answer: 'yes' }, { from: 'me@studio.example', direction: 'outbound' });
    for (const id of ['no', 'own']) service.mailFact(mail.event(id));
    await settled(); expect(state.turns).toHaveLength(before);
  });
  it('has it in its record when it works again, while its owner had paused it', async () => {
    const { mail, started, tick, settled, state, service, goal, trail } = both();
    await started(WOKEN); await tick(); await service.pause('goal_00001', goal().revision, true); const before = state.turns.length;
    mail.came('a', '2027-01-04T08:00', { answer: 'yes' }); service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before); expect(trail()).toContain('An email came in: “Quote answers”, answer: yes.');
    await service.pause('goal_00001', goal().revision, false); await settled();
    expect(state.turns).toHaveLength(before + 1); expect(state.turns.at(-1)!.message).toContain('an email came in of a kind that the user let wake you');
  });
  it('is not one that only watches, and one that is over is not woken', async () => {
    const { mail, started, tick, settled, state, service, goal } = both();
    await started({ ...WOKEN, work: { ...WOKEN.work!, wakes_on: undefined as never } }); await tick(); const before = state.turns.length;
    mail.came('a', '2027-01-04T08:00', { answer: 'yes' }); service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before);
    const woken = await service.save({ goal_id: 'goal_00001', revision: goal().revision, draft: WOKEN });
    expect((await service.page('goal_00001')).trail[0]!.text).toBe('You changed which emails wake it.');
    await service.end('goal_00001', woken.revision); service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before);
  });
  it('⛔ is woken by none once it may not read their mail any more, and its trail says both', async () => {
    const { mail, started, tick, settled, state, service, goal, trail } = both();
    await started({ ...WOKEN, work: { ...WOKEN.work!, uses: { kinds: ['mail', 'files'], packs: [] } } }); await tick();
    await service.tell('goal_00001', 'Do not read my mail.', 'call_1', (has) => ({ ...has, kinds: has.kinds.filter((kind) => kind !== 'mail') })); await settled();
    expect(goal().work).toEqual({ uses: { kinds: ['files'], packs: [] }, quota: WOKEN.work!.quota });
    expect(trail()).toEqual(expect.arrayContaining(['It may not read your mail any more.', 'You changed which emails wake it.']));
    const before = state.turns.length; mail.came('a', '2027-01-04T08:00', { answer: 'yes' }); service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before);
  });
  it('does not start again for one that its turn had read before it ended', async () => {
    const { mail, started, tick, settled, state, service } = both();
    await started(WOKEN); await tick(); mail.came('a', '2027-01-04T08:00', { answer: 'yes' }); mail.came('b', '2027-01-04T08:00', { answer: 'yes' });
    const before = state.turns.length;
    state.turn = async (_turn, call) => {
      if (state.turns.length !== before + 1) return;
      service.mailFact(mail.event('b'));
      state.seen.push({ tool_name: 'mail.read', result: { record_id: 'b' }, args: { slug: 'work', record_id: 'b' } } as never);
      await call('goal.end_turn', { next: 'wait', for: 'answer', note: 'I read it.' });
    };
    service.mailFact(mail.event('a')); await settled();
    expect(state.turns).toHaveLength(before + 1);
  });
  it('shows where the email is while it is here', async () => {
    const { mail, started, tick, settled, service } = both();
    await started(WOKEN); await tick(); mail.came('a', '2027-01-04T08:00', { answer: 'yes' }); service.mailFact(mail.event('a')); await settled();
    const shown = async () => (await service.page('goal_00001')).trail.filter((entry) => entry.kind === 'email').map(({ text, email, would_start }) => ({ text, email, would_start }));
    const text = 'An email came in: “Quote answers”, answer: yes.';
    expect(await shown()).toEqual([{ text, email: { slug: 'work', record_id: 'a', thing_id: 'thing_a' }, would_start: 'email' }]);
    mail.deleted('a');
    expect(await shown()).toEqual([{ text, email: undefined, would_start: 'email' }]);
    expect(service.trail('goal_00001', (await service.page('goal_00001')).trail[0]!.entry_id).every((entry) => entry.email === undefined)).toBe(true);
  });
  it('is let do so for a kind that is here', async () => {
    const { set } = both();
    await expect(set({ ...WOKEN, work: { ...WOKEN.work!, wakes_on: [{ type: 'custom_gone' }] } })).rejects.toThrow('That kind of email is not here any more. Choose again.');
  });
});
