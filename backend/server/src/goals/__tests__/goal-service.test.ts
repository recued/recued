/** D-419 slice 1 — a goal from the day it is set to the day it ends, over its real store: its number, its look, what
 *  waits for the owner, its question and its end. What its automations are at is told here; `goal-facts.test.ts` and
 *  `../../__tests__/d-419-goals-composed.test.ts` read it from where the server keeps it. */
import { describe, expect, it } from 'vitest';

import { goalOwnKey, type GoalWaitNow } from '../goal-facts.js';
import { DRAFT, OWN, YES_NO, at, refusal, wait, world } from './goal-world.js';

describe('D-419 — a number that leaves something out', () => {
  const LEFT = 'Invoices in other currencies are not counted: 1.';
  it('⛔ says so wherever it is told: 0 with something left out is never a bare 0', async () => {
    const { set, state, service, look, trail } = world();
    state.read = { state: 'read', value: 0, unit: 'EUR', not_counted: LEFT, by: 'recipe' };
    const { revision } = await set();
    expect(await refusal(service.start('goal_00001', revision))).toBe(`bad_request: It is there already: 0 EUR. ${LEFT} Set another target.`);
    expect(await refusal(service.check({ ...DRAFT }))).toContain(LEFT);
    state.read = { state: 'read', value: 3_000, unit: 'EUR', not_counted: LEFT, by: 'recipe' };
    await service.start('goal_00001', revision);
    expect(trail().at(-1)).toBe(`You started it. 3,000 EUR on 1 January, to 0 EUR by 31 January. ${LEFT}`);
    expect((await service.page('goal_00001')).standing.now).toMatchObject({ value: 3_000, not_counted: LEFT });
    state.read = { state: 'read', value: 0, unit: 'EUR', not_counted: LEFT, by: 'recipe' };
    expect((await look(at('2027-01-05'))).at(-1)).toBe(`Reached. Still owed: 0 EUR, and the goal was 0 EUR. ${LEFT}`);
    expect(state.told.at(-1)).toContain(LEFT);
  });
});

describe('D-419 — setting and starting a goal', () => {
  it('starts from its number as it is now, and says from what to what', async () => {
    const { started, state, trail, service } = world();
    const goal = await started();
    expect(goal).toMatchObject({ state: 'running', started_at: state.now, paced_from: state.now, revision: 2 });
    expect(state.reads).toEqual(['2027-01-31 {"currency":"EUR"}']);
    expect(trail()).toEqual(['You set this goal.', 'You started it. 3,000 EUR on 1 January, to 0 EUR by 31 January.']);
    const page = await service.page('goal_00001');
    expect(page).toMatchObject({ standing: { kind: 'early', now: { value: 3_000, unit: 'EUR' }, days_left: 31 }, waiting: { count: 0 }, moments: 1,
      automations: [{ key: 'dish:dsh_remind', name: 'Remind clients', on: true }] });
  });

  it('⛔ does not start on a number it could not read, in part or at all, nor on one that is there already', async () => {
    const { set, service, state, goal } = world();
    await set();
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    expect(await refusal(service.start('goal_00001', 1))).toBe('bad_request: Its number cannot be read yet, so the goal cannot start. Its recipe did not finish.');
    state.read = { state: 'incomplete', why: 'Not everything it counts could be read.', by: 'recipe' };
    expect(await refusal(service.start('goal_00001', 1))).toContain('Not everything it counts could be read.');
    state.read = { state: 'read', value: 0, unit: 'EUR', by: 'recipe' };
    expect(await refusal(service.start('goal_00001', 1))).toBe('bad_request: It is there already: 0 EUR. Set another target.');
    state.runs = false;
    expect(await refusal(service.start('goal_00001', 1))).toContain('Recued is paused');
    expect(goal()).toMatchObject({ state: 'draft', revision: 1 });
  });

  it('a save sent twice makes one goal, and an old page cannot change it', async () => {
    const { set, service, store } = world();
    const first = await set();
    expect(await service.save({ goal_id: 'goal_00001', revision: null, draft: DRAFT })).toEqual(first);
    expect(store.states()).toHaveLength(1);
    expect(await refusal(service.save({ goal_id: 'goal_00001', revision: null, draft: { ...DRAFT, words: 'Another' } }))).toContain('conflict');
    await service.start('goal_00001', 1);
    expect(await refusal(service.start('goal_00001', 1))).toContain('conflict');
    expect(await refusal(service.save({ goal_id: 'goal_00001', revision: 1, draft: DRAFT }))).toContain('conflict');
    expect(await refusal(service.save({ goal_id: 'goal_gone1', revision: 3, draft: DRAFT }))).toContain('not_found');
  });

  it('refuses a recipe that may not give a number, an automation that is gone, and a day that has passed', async () => {
    const { set, service, state } = world();
    state.problem = 'It asks an AI: a goal\'s number is read by rule, every time.';
    expect(await refusal(set())).toContain('It asks an AI');
    state.problem = undefined;
    expect(await refusal(set({ ...DRAFT, automations: [{ ref: { kind: 'dish', dish_id: 'dsh_gone' }, counts: { kind: 'all' } }] }))).toContain('is not here any more');
    await set();
    state.now = at('2027-02-01');
    expect(await refusal(service.start('goal_00001', 1))).toContain('That day has passed');
  });

  it('a number only the owner can give starts from what it is today; a yes or no starts with none', async () => {
    const own = world();
    await own.set(OWN);
    expect(await refusal(own.service.start('goal_00001', 1))).toContain('Say what the number is today');
    await own.service.start('goal_00001', 1, { value: 4 });
    expect((await own.service.page('goal_00001')).standing).toMatchObject({ now: { value: 4 }, kind: 'early' });
    expect(own.state.reads).toEqual([]);
    const yes = world();
    await yes.started(YES_NO);
    expect((await yes.service.page('goal_00001')).standing).toEqual({ kind: 'unread', days_left: 31 });
  });

  it('⛔ a goal that started says so, whatever its first look or its question ran into', async () => {
    const failing = world({ question: { ask: async () => { throw new Error('no channel'); }, close: async () => { throw new Error('no channel'); } } });
    expect((await failing.started()).state).toBe('running');
    expect(failing.state.log).toEqual(['a goal\'s question could not be asked']);
  });
});

describe('D-419 §5.5 — the look', () => {
  it('reads the number once a day, and at the next look after a run that counts has ended', async () => {
    const { started, state, look, service } = world();
    await started();
    expect(state.reads).toHaveLength(1);
    await look(at('2027-01-01', '12:00'));
    expect(state.reads).toHaveLength(1);
    service.runEnded('dish:dsh_remind', false, at('2027-01-01', '12:30'));
    state.read = { state: 'read', value: 2_400, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-01', '13:00'))).toEqual(['Still owed: from 3,000 EUR to 2,400 EUR.']);
    await look(at('2027-01-02', '01:00'));
    expect(state.reads).toHaveLength(3);
    expect((await service.page('goal_00001')).automations[0]!.runs).toEqual({ ended: 1, failed: 0, last_at: at('2027-01-01', '12:30') });
  });

  it('⛔ a read that failed is said, is not a zero and ends nothing', async () => {
    const { started, state, look, service, goal } = world();
    await started();
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    expect(await look(at('2027-01-02'))).toEqual(['Its number could not be read: Its recipe did not finish.']);
    state.read = { state: 'incomplete', why: 'Not everything it counts could be read.', by: 'recipe' };
    expect(await look(at('2027-01-02', '10:00'))).toEqual(['Its number could not be read in full, so it does not count: Not everything it counts could be read.']);
    expect(await service.page('goal_00001')).toMatchObject({ standing: { now: { value: 3_000 } }, unread: { state: 'incomplete' } });
    expect(goal().state).toBe('running');
    state.read = { state: 'read', value: 2_900, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-02', '11:00'))).toEqual(['Still owed: from 3,000 EUR to 2,900 EUR.']);
    expect((await service.page('goal_00001')).unread).toBeUndefined();
  });

  it('looks each hour, whatever calls it more often, and at once after a restart', async () => {
    const { started, state, service, look } = world();
    await started();
    const seen = state.changed;
    for (const time of ['08:01', '08:30', '08:59']) await look(at('2027-01-01', time));
    expect(state.changed).toBe(seen);
    await look(at('2027-01-01', '09:00'));
    expect(state.changed).toBe(seen + 1);
    await service.dispose();
    await look(at('2027-01-01', '11:00'));
    expect(state.changed).toBe(seen + 1);
  });

  it('⛔ looks at nothing while Recued is locked, and within the minute once it is unlocked', async () => {
    const { started, state, look } = world();
    await started();
    state.unlocked = false;
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: false, stuck: [], waiting: [] };
    expect(await look(at('2027-01-01', '12:00'))).toEqual([]);
    state.unlocked = true;
    expect(await look(at('2027-01-01', '12:01'))).toEqual(['“Remind clients” was switched off.']);
  });

  it('goes on looking while the owner\'s pause holds every run, without its number', async () => {
    const { started, state, look } = world();
    await started();
    state.runs = false;
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: true, stuck: [{ id: 'w1', text: 'INV-12: Nobody answered in time' }], waiting: [] };
    expect(await look(at('2027-01-02'))).toEqual(['“Remind clients” got stuck: INV-12: Nobody answered in time.']);
    expect(state.reads).toHaveLength(1);
    state.runs = true;
    await look(at('2027-01-02', '10:00'));
    expect(state.reads).toHaveLength(2);
  });

  const BOOK = 'recued-core.invoice-book';
  const PAID = { state: 'read', value: 2_400, unit: 'EUR', by: 'recipe' } as const;

  it('⛔ reads the number again at its next look after its records changed, whoever changed them, and once for each change', async () => {
    const { started, state, look } = world();
    state.records = { [BOOK]: 7 };
    await started();
    // The reading it started from is that of its first look.
    await look(at('2027-01-01', '09:30'));
    expect(state.reads).toHaveLength(1);
    // A payment its owner wrote down: no run of an automation.
    state.records = { [BOOK]: 8 }; state.read = PAID;
    expect(await look(at('2027-01-01', '11:00'))).toEqual(['Still owed: from 3,000 EUR to 2,400 EUR.']);
    await look(at('2027-01-01', '12:00'));
    expect(state.reads).toHaveLength(2);
    // One written down while the number is read is for the next look.
    state.records = { [BOOK]: 9 }; state.onRead = () => { state.onRead = undefined; state.records = { [BOOK]: 10 }; };
    await look(at('2027-01-01', '13:00')); await look(at('2027-01-01', '14:00')); await look(at('2027-01-01', '15:00'));
    expect(state.reads).toHaveLength(4);
  });

  it('tries a number it cannot read once for each change, besides three times a day', async () => {
    const { started, state, look } = world();
    state.records = { [BOOK]: 7 };
    await started();
    state.records = { [BOOK]: 8 }; state.read = { state: 'incomplete', why: 'Not everything it counts could be read.', by: 'recipe' };
    for (const time of ['09:00', '10:00', '11:00', '12:00', '13:00']) await look(at('2027-01-01', time));
    expect(state.reads).toHaveLength(4);
    state.records = { [BOOK]: 9 }; state.read = PAID;
    expect(await look(at('2027-01-01', '14:00'))).toEqual(['Still owed: from 3,000 EUR to 2,400 EUR.']);
  });

  it('⛔ a change of its records while no server ran, or while the owner\'s pause held every run, is read once one may', async () => {
    const { started, state, service, file } = world();
    state.records = { [BOOK]: 7 };
    await started(); await service.dispose();
    const again = world({}, file); again.state.records = { [BOOK]: 8 }; again.state.read = PAID; again.state.runs = false;
    expect(await again.look(at('2027-01-01', '08:05'))).toEqual([]);
    again.state.runs = true;
    expect(await again.look(at('2027-01-01', '09:05'))).toEqual(['Still owed: from 3,000 EUR to 2,400 EUR.']);
  });

  it('looks soon after its records change, at most once a minute, and after no other pack\'s', async () => {
    const { started, state, service, trail } = world();
    state.records = { [BOOK]: 7 };
    await started();
    const looked = state.changed; const settle = () => new Promise((done) => { setTimeout(done, 20); });
    state.records = { [BOOK]: 8 }; state.read = PAID;
    // It looked just now: an import changes them for minutes.
    service.recordsChanged(BOOK); await settle();
    expect(state.changed).toBe(looked);
    state.now += 60_000;
    service.recordsChanged('recued-core.price-book'); await settle();
    expect(state.changed).toBe(looked);
    for (const _ of [1, 2, 3]) service.recordsChanged(BOOK);
    await expect.poll(() => state.changed).toBe(looked + 1);
    expect(trail().at(-1)).toBe('Still owed: from 3,000 EUR to 2,400 EUR.');
    await service.end('goal_00001', 2); const ended = state.changed;
    state.now += 60_000; service.recordsChanged(BOOK); await settle();
    expect(state.changed).toBe(ended);
  });

  it('looks soon after a failure, once for all that fail together, and not after a run that ended well', async () => {
    const { started, state, service, trail } = world();
    await started();
    const looked = state.changed;
    service.runEnded('dish:dsh_remind', false, state.now);
    await new Promise((done) => { setTimeout(done, 20); });
    expect(state.changed).toBe(looked);
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: true, failing: 'The mailbox refused the login', stuck: [], waiting: [] };
    for (const _ of [1, 2, 3]) service.runEnded('dish:dsh_remind', true, state.now);
    service.runEnded('dish:dsh_other', true, state.now);
    await expect.poll(() => state.changed).toBe(looked + 1);
    expect(trail().at(-1)).toBe('“Remind clients” failed: The mailbox refused the login.');
  });

  it('⛔ keeps nothing of a look at a goal the owner ended while its number was read', async () => {
    const { started, state, look, service, goal, store } = world();
    const { revision } = await started();
    state.onRead = async () => { state.onRead = undefined; await service.end('goal_00001', revision); };
    state.read = { state: 'read', value: 1, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-02'))).toEqual(['You ended it. Still owed: 3,000 EUR, and the goal was 0 EUR.']);
    expect([goal().ended_why, store.readings('goal_00001').length, state.told]).toEqual(['owner', 1, []]);
  });

  it('keeps one number for each day that is over, so a long goal stays small', async () => {
    const { started, state, service, look, store } = world();
    await started();
    for (let hour = 9; hour < 15; hour += 1) {
      service.runEnded('dish:dsh_remind', false, at('2027-01-01', `${String(hour).padStart(2, '0')}:10`));
      state.read = { state: 'read', value: 3_000 - hour, unit: 'EUR', by: 'recipe' };
      await look(at('2027-01-01', `${String(hour).padStart(2, '0')}:30`));
    }
    expect(store.readings('goal_00001')).toHaveLength(7);
    await look(at('2027-01-02'));
    expect(store.readings('goal_00001').map((reading) => (reading.state === 'read' ? reading.value : 0))).toEqual([3_000, 2_986, 2_986]);
  });
});

describe('D-419 §5.11 — what waits for the owner in it', () => {
  const waiting = (...waits: GoalWaitNow[]) => ({ 'dish:dsh_remind': { name: 'Remind clients', on: true, stuck: [], waiting: waits } });

  it('lists each step that waits, the oldest first, and says in the trail what the owner answered', async () => {
    const { started, state, look, service } = world();
    const other = { name: 'Call clients', on: true, stuck: [], waiting: [] as GoalWaitNow[] };
    state.automations['dish:dsh_call'] = other;
    await started({ ...DRAFT, automations: [...DRAFT.automations, { ref: { kind: 'dish', dish_id: 'dsh_call' }, counts: { kind: 'all' } }] });
    const bolt = wait({ id: 'run_2', ask_id: 'ask_2', text: 'Send a reminder to Bolt', since: at('2027-01-03', '10:00') });
    const older = wait({ id: 'run_0', ask_id: 'ask_0', text: 'Call Acme', since: at('2027-01-02'), automation: 'dish:dsh_call' });
    state.automations = { ...waiting(wait(), bolt), 'dish:dsh_call': { ...other, waiting: [older] } };
    expect(await look(at('2027-01-03', '11:00'))).toEqual(['“Remind clients” waits for your yes on 2 steps.', '“Call clients” waits for your yes: Call Acme.']);
    expect(await service.page('goal_00001')).toMatchObject({ waiting: { count: 3, since: at('2027-01-02') }, waits: [
      { ask_id: 'ask_0', automation: 'dish:dsh_call', text: 'Call Acme' }, { ask_id: 'ask_1', automation: 'dish:dsh_remind', text: 'Send a reminder to Acme' },
      { ask_id: 'ask_2', text: 'Send a reminder to Bolt' }] });
    state.automations = { ...waiting(), 'dish:dsh_call': { ...other, waiting: [older] } }; state.outcomes = { run_1: { outcome: 'yes' }, run_2: { outcome: 'no', note: 'I will call them' } };
    expect(await look(at('2027-01-03', '12:00'))).toEqual(['You said yes: Send a reminder to Acme.', 'You said no: Send a reminder to Bolt. Your note: I will call them.']);
    state.automations = { ...waiting(wait({ id: 'run_3' })), 'dish:dsh_call': { ...other, waiting: [older] } }; await look(at('2027-01-04'));
    state.automations = { ...waiting(), 'dish:dsh_call': { ...other, waiting: [older] } }; state.outcomes = { run_3: { outcome: 'expired' } };
    expect(await look(at('2027-01-05'))).toEqual(['Nobody answered in time, so it was not done: Send a reminder to Acme.']);
  });

  it('looks soon after an answer it saw waiting, and after no other', async () => {
    const { started, state, look, service, trail } = world();
    await started();
    state.automations = waiting(wait()); await look(at('2027-01-03', '11:00'));
    const looked = state.changed;
    service.askClosed('ask_other');
    await new Promise((done) => { setTimeout(done, 20); });
    expect(state.changed).toBe(looked);
    state.automations = waiting(); state.outcomes = { run_1: { outcome: 'yes' } };
    service.askClosed('ask_1');
    await expect.poll(() => trail().at(-1)).toBe('You said yes: Send a reminder to Acme.');
  });

  it('⛔ an answer that comes before any look saw the step wait brings a look and is in the trail; nothing else of it is', async () => {
    const { started, state, look, service, trail } = world();
    state.automations['dish:dsh_mail'] = { name: 'Mail', on: true, stuck: [], waiting: [] };
    await started({ ...DRAFT, automations: [...DRAFT.automations, { ref: { kind: 'dish', dish_id: 'dsh_mail' }, counts: { kind: 'cases', playbook: 'getting_paid' } }] });
    const before = trail(); const settle = () => new Promise((done) => { setTimeout(done, 20); });

    service.askRaised(wait()); state.outcomes = { run_1: { outcome: 'no', note: 'They paid by hand' } };
    service.askClosed('ask_1');
    await expect.poll(() => trail().slice(before.length)).toEqual(['You said no: Send a reminder to Acme. Your note: They paid by hand.']);
    // Said once, whatever looks come after it.
    expect(await look(at('2027-01-01', '09:30'))).toEqual([]);

    // One a newer step took the place of, and one of a kind of case this goal does not count.
    const quiet = trail().length;
    service.askRaised(wait({ id: 'run_2', ask_id: 'ask_2' })); state.outcomes = { run_2: { outcome: 'replaced' } }; service.askClosed('ask_2');
    const support = wait({ id: 'run_3', ask_id: 'ask_3', automation: 'dish:dsh_mail', playbook: 'support' });
    service.askRaised(support); state.outcomes.run_3 = { outcome: 'yes' }; service.askClosed('ask_3');
    await settle();
    expect(await look(at('2027-01-01', '11:00'))).toEqual([]);
    expect(trail()).toHaveLength(quiet);
  });

  it('a step still waiting at the next look is said to wait, and its answer once, by its latest approval', async () => {
    const { started, state, look, service } = world();
    await started();
    service.askRaised(wait()); state.automations = waiting(wait());
    expect(await look(at('2027-01-03', '11:00'))).toEqual(['“Remind clients” waits for your yes: Send a reminder to Acme.']);
    // Raised again for the same run, after a restart say, and answered there.
    service.askRaised(wait({ ask_id: 'ask_9' })); state.automations = waiting();
    state.outcomes = { run_1: { outcome: 'yes' } }; state.asked = [];
    expect(await look(at('2027-01-03', '12:00'))).toEqual(['You said yes: Send a reminder to Acme.']);
    expect(state.asked).toEqual([{ id: 'run_1', ask_id: 'ask_9' }]);
    expect(await look(at('2027-01-03', '13:00'))).toEqual([]);
  });

  it('reminds once a day after a step has waited a day, and never in quiet hours', async () => {
    const { started, state, look } = world();
    await started();
    state.automations = waiting(wait());
    await look(at('2027-01-03', '10:00'));
    expect(state.told).toEqual([]);
    state.quiet = true; await look(at('2027-01-05', '03:00'));
    expect(state.told).toEqual([]);
    state.quiet = false; await look(at('2027-01-05', '09:00')); await look(at('2027-01-05', '10:00'));
    expect(state.told).toEqual([`${DRAFT.words} — 1 step waits for your yes, since 3 January.`]);
    await look(at('2027-01-06', '09:00'));
    expect(state.told).toHaveLength(2);
  });

  it('says which running goals an approval serves, and counts a kind of case only for that kind', async () => {
    const { started, service, state } = world();
    state.automations['dish:dsh_mail'] = { name: 'Mail', on: true, stuck: [], waiting: [] };
    const goal = await started({ ...DRAFT, automations: [...DRAFT.automations, { ref: { kind: 'dish', dish_id: 'dsh_mail' }, counts: { kind: 'cases', playbook: 'getting_paid' } }] });
    const serves = [{ goal_id: 'goal_00001', words: DRAFT.words }];
    expect(service.servedBy('dish:dsh_remind', undefined)).toEqual(serves);
    expect(service.servedBy('dish:dsh_mail', 'getting_paid')).toEqual(serves);
    expect(service.servedBy('dish:dsh_mail', 'support')).toEqual([]);
    await service.end('goal_00001', goal.revision);
    expect(service.servedBy('dish:dsh_remind', undefined)).toEqual([]);
  });

  it('⛔ an approval names no goal that counts all of an automation that reads what comes in: nothing says which question is the goal\'s', async () => {
    const { started, service, state } = world(); const mail = { ref: { kind: 'dish', dish_id: 'dsh_mail' } } as const;
    state.automations['dish:dsh_mail'] = { name: 'Mail', on: true, stuck: [], waiting: [] };
    const goal = await started({ ...DRAFT, automations: [...DRAFT.automations, { ...mail, counts: { kind: 'all' } }] });
    const serves = [{ goal_id: 'goal_00001', words: DRAFT.words }];
    // Its page still lists the question, and its answer still counts.
    expect([service.servedBy('dish:dsh_mail', 'support'), service.namedOn('dish:dsh_mail', 'support')]).toEqual([serves, []]);
    // A plain automation's step, and one the goal asked itself.
    expect([service.namedOn('dish:dsh_remind', undefined), service.namedOn(goalOwnKey('goal_00001'), undefined)]).toEqual([serves, serves]);
    // Of one kind of case that the goal counts, that kind is the goal's.
    await service.save({ goal_id: 'goal_00001', revision: goal.revision, draft: { ...DRAFT, automations: [{ ...mail, counts: { kind: 'cases', playbook: 'getting_paid' } }] } });
    expect([service.namedOn('dish:dsh_mail', 'getting_paid'), service.namedOn('dish:dsh_mail', 'support')]).toEqual([serves, []]);
  });
});

describe('D-419 §5.2 — a number only the owner can give', () => {
  it('asks on the days they chose, once, waits out quiet hours, and is answered from its page or the question', async () => {
    const { started, state, look, service } = world();
    await started(OWN, 4);
    // 4 January 2027 is a Monday.
    state.quiet = true; await look(at('2027-01-04', '03:00'));
    expect(state.questions).toEqual([]);
    state.quiet = false; await look(at('2027-01-04', '09:00')); await look(at('2027-01-04', '11:00'));
    expect(state.questions).toEqual(['goal_00001']);
    expect((await service.page('goal_00001')).answer_due).toBe('2027-01-04');
    await service.answer('goal_00001', 6);
    expect(state.questions).toEqual([]);
    expect(await service.page('goal_00001')).toMatchObject({ standing: { now: { value: 6 }, from: { value: 4 } } });
    expect((await service.page('goal_00001')).answer_due).toBeUndefined();
  });

  it('takes yes or no for a yes or no, and ends when the answer is yes', async () => {
    const { started, state, look, service, goal } = world();
    await started(YES_NO);
    await look(at('2027-01-04'));
    expect(await refusal(service.answer('goal_00001', 7))).toContain('Answer yes or no.');
    await service.answer('goal_00001', 0);
    expect(goal().state).toBe('running');
    await service.answer('goal_00001', 1);
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'reached' });
    expect(state.told).toEqual(['A publisher says yes — Reached. Has a publisher said yes? Yes.']);
    expect(await refusal(service.answer('goal_00001', 1))).toContain('not waiting for a number of yours');
  });
});

describe('D-419 §5.3 — how it ends, and starts again', () => {
  it('ends the moment its number is there, tells the owner once, and shows no waits any more', async () => {
    const { started, state, look, service, goal } = world();
    await started();
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: true, stuck: [], waiting: [wait()] };
    state.read = { state: 'read', value: 0, unit: 'EUR', by: 'recipe' };
    expect(await look(at('2027-01-20'))).toEqual(['“Remind clients” waits for your yes: Send a reminder to Acme.', 'Still owed: from 3,000 EUR to 0 EUR.',
      'Reached. Still owed: 0 EUR, and the goal was 0 EUR.']);
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'reached', ended_at: at('2027-01-20') });
    expect(state.told).toEqual([`${DRAFT.words} — Reached. Still owed: 0 EUR, and the goal was 0 EUR.`]);
    expect(await service.page('goal_00001')).toMatchObject({ waits: [], waiting: { count: 0 } });
    expect(await look(at('2027-01-21'))).toEqual([]);
  });

  it('ends when its date passes, on a number read the day after, or a day later on what it has', async () => {
    const { started, state, look, goal } = world();
    await started();
    state.read = { state: 'failed', why: 'x', by: 'recipe' };
    await look(at('2027-01-31', '23:00'));
    expect(goal().state).toBe('running');
    await look(at('2027-02-01', '00:30'));
    expect(goal().state).toBe('running');
    state.read = { state: 'read', value: 400.5, unit: 'EUR', by: 'recipe' };
    expect((await look(at('2027-02-01', '01:30'))).at(-1)).toBe('Its date has passed. Still owed: 400.50 EUR, and the goal was 0 EUR.');
    expect(goal()).toMatchObject({ state: 'ended', ended_why: 'date' });
    const never = world();
    await never.started();
    never.state.read = { state: 'failed', why: 'x', by: 'recipe' };
    for (const time of ['01:00', '05:00', '12:00', '23:00']) await never.look(at('2027-02-01', time));
    expect(never.goal().state).toBe('running');
    await never.look(at('2027-02-02', '01:00'));
    expect(never.goal()).toMatchObject({ state: 'ended', ended_why: 'date' });
    expect(never.state.told).toEqual([`${DRAFT.words} — Its date has passed. Still owed: 3,000 EUR, and the goal was 0 EUR.`]);
  });

  it('starts again from its number as it is then, with a new date, and forgets what its old looks saw', async () => {
    const { started, state, service, look, goal, trail } = world();
    const first = await started();
    const ended = await service.end('goal_00001', first.revision);
    state.now = at('2027-02-10');
    expect(await refusal(service.start('goal_00001', ended.revision))).toContain('That day has passed');
    const moved = await service.save({ goal_id: 'goal_00001', revision: ended.revision, draft: { ...DRAFT, target_on: '2027-03-31' } });
    expect(moved.state).toBe('ended');
    state.read = { state: 'read', value: 1_200, unit: 'EUR', by: 'recipe' };
    state.automations['dish:dsh_remind'] = { name: 'Remind clients', on: false, stuck: [], waiting: [] };
    await service.start('goal_00001', moved.revision);
    expect(goal()).toMatchObject({ state: 'running', started_at: state.now });
    expect(goal()).not.toHaveProperty('ended_at');
    expect((await service.page('goal_00001')).standing).toMatchObject({ from: { value: 1_200 }, kind: 'early' });
    expect(trail().slice(-2)).toEqual(['You moved its date from 31 January to 31 March.', 'You started it. 1,200 EUR on 10 February, to 0 EUR by 31 March.']);
    // Off when it started: not news to it.
    expect(await look(at('2027-02-10', '11:00'))).toEqual([]);
  });

  it('deletes one with everything it kept', async () => {
    const { started, service, store } = world();
    await started();
    expect(await service.remove('goal_00001')).toBe(true);
    expect(await service.remove('goal_00001')).toBe(false);
    expect(store.states()).toEqual([]);
    expect(await refusal(service.page('goal_00001'))).toContain('not_found');
  });
});

describe('D-419 §5.1 — changing a goal that runs', () => {
  it('takes new words as they are, and starts its pace again when what it is measured by changes', async () => {
    const { started, state, service, goal, trail } = world();
    const { revision } = await started();
    state.now = at('2027-01-05'); state.read = { state: 'read', value: 2_000, unit: 'EUR', by: 'recipe' };
    const renamed = await service.save({ goal_id: 'goal_00001', revision, draft: { ...DRAFT, words: 'Paid by the end of January' } });
    expect(renamed.paced_from).toBe(at('2027-01-01', '08:00'));
    expect(trail()).toContain(`You changed its words. They were “${DRAFT.words}”.`);
    const moved = await service.save({ goal_id: 'goal_00001', revision: renamed.revision, draft: { ...DRAFT, target: { value: 500, way: 'down' }, target_on: '2027-02-28' } });
    expect(goal().paced_from).toBe(at('2027-01-05'));
    expect((await service.page('goal_00001')).standing).toMatchObject({ from: { value: 2_000 }, now: { value: 2_000 } });
    expect(trail()).toEqual(expect.arrayContaining(['You changed its target from 0 EUR to 500 EUR.', 'You moved its date from 31 January to 28 February.']));
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    expect(await refusal(service.save({ goal_id: 'goal_00001', revision: moved.revision, draft: DRAFT }))).toContain('Its number cannot be read yet');
    expect(goal().target_on).toBe('2027-02-28');
  });

  it('says which automations came and went, keeps what each did, and reads the owner\'s number when it is changed to one', async () => {
    const { started, state, service, trail } = world();
    const { revision } = await started();
    state.automations['dish:dsh_two'] = { name: 'Call clients', on: true, stuck: [], waiting: [] };
    service.runEnded('dish:dsh_remind', false, state.now);
    const two = { ref: { kind: 'dish', dish_id: 'dsh_two' }, counts: { kind: 'all' } } as const;
    const added = await service.save({ goal_id: 'goal_00001', revision, draft: { ...DRAFT, automations: [...DRAFT.automations, two] } });
    expect((await service.page('goal_00001')).automations.map((one) => [one.name, one.runs?.ended])).toEqual([['Remind clients', 1], ['Call clients', 0]]);
    const taken = await service.save({ goal_id: 'goal_00001', revision: added.revision, draft: { ...DRAFT, automations: [two] } });
    expect(trail().slice(-2)).toEqual(['You added “Call clients”.', 'You took out “Remind clients”.']);
    expect(await refusal(service.save({ goal_id: 'goal_00001', revision: taken.revision, draft: { ...OWN } }))).toContain('Say what the number is today');
    await service.save({ goal_id: 'goal_00001', revision: taken.revision, draft: { ...OWN }, value: 3 });
    expect((await service.page('goal_00001')).standing).toMatchObject({ now: { value: 3 } });
  });
});

describe('D-419 — the list', () => {
  it('has the goals that are not over first, and one that cannot be read costs only itself', async () => {
    const { file, set, service, state, started } = world();
    await started(); await service.end('goal_00001', 2);
    state.now += 1_000; await set({ ...DRAFT, words: 'Second' }, 'goal_00002');
    state.now += 1_000; await set({ ...DRAFT, words: 'Third' }, 'goal_00003');
    expect((await service.list()).map((one) => one.goal.words)).toEqual(['Third', 'Second', DRAFT.words]);
    file.prepare("UPDATE goals SET ciphertext='{}' WHERE goal_id='goal_00003'").run();
    expect((await service.list()).map((one) => one.goal.words)).toEqual(['Second', DRAFT.words]);
    expect(state.log).toEqual(['a goal could not be read']);
  });
});
