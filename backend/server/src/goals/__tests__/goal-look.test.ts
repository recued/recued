/** D-419 §5.4, §5.5, §5.11 — what a look sees, what it writes for the owner, and which moments would have started a turn. */
import { describe, expect, it } from 'vitest';
import { defaultQuietHoursPolicy, type Goal, type GoalReading, type GoalTurnReason } from '@recued/contracts';
import { GOAL_CHECK_EVERY_MS, goalAnswerDueSince, goalAwaitsLast, goalEndText, goalMorningAfter, goalOverBy, goalQuiet, goalReadingDue, goalRemindText, lookAtGoal, supersededReadings,
  type GoalAutomationFacts, type GoalLookInput, type GoalLookResult, type GoalWaitOutcome, type GoalWatch } from '../goal-look.js';
import { withAtBest } from '../goal-reach.js';
import { goalStanding } from '../goal-standing.js';

const TZ = 'Europe/Madrid';
const at = (day: string, time = '09:00'): number => Date.parse(`${day}T${time}:00+01:00`);
const goal: Goal = {
  goal_id: 'goal_1', words: 'Get everything clients owe us paid by 31 January', state: 'running',
  number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: {} },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31', automations: [], created_at: at('2027-01-01', '07:00'),
  updated_at: at('2027-01-01', '07:00'), started_at: at('2027-01-01', '08:00'), revision: 1,
};
const read = (day: string, value: number, time = '09:00'): GoalReading => ({ at: at(day, time), state: 'read', value, unit: 'EUR', by: 'recipe' });
const mail = (over: Partial<GoalAutomationFacts> = {}): GoalAutomationFacts =>
  ({ key: 'dish:mail', name: 'Remind clients', on: true, stuck: [], waiting: [], ...over });
const ask = (id: string, text: string, day: string) => ({ id, ask_id: `ask_${id}`, text, since: at(day) });

/** One look after another, each starting from what the last one kept, as a restart would find it. */
const looks = (first: Partial<GoalLookInput> = {}, over: Partial<Goal> = {}) => {
  const own = { ...goal, ...over };
  let watch: GoalWatch | undefined; const readings: GoalReading[] = [];
  const look = (now: number, input: Partial<GoalLookInput> = {}): GoalLookResult => {
    if (input.reading) readings.push(input.reading);
    const result = lookAtGoal({ goal: own, ...(watch ? { watch } : {}), now, time_zone: TZ, automations: [mail()], outcomes: {}, readings,
      standing: goalStanding(own, readings, now, TZ), ...input });
    watch = JSON.parse(JSON.stringify(result.watch)) as GoalWatch;
    return result;
  };
  look(at('2027-01-01', '08:00'), { reading: read('2027-01-01', 3_000, '08:00'), ...first });
  return { look, watch: () => watch! };
};
const texts = (result: GoalLookResult): string[] => result.lines.map((line) => line.text);

describe('D-419 §5.5 — its number moved', () => {
  const own = { lines: [], reasons: [], waiting: [ask('mine', 'Email to Berg Studio', '2027-01-01')] };

  it('⛔ starts a turn while something it asked still waits: a yes could set off what no longer holds', () => {
    const { look } = looks();
    expect(look(at('2027-01-02'), { own, reading: read('2027-01-02', 2_900) })).toMatchObject({ turn: ['moved'], lines: [{ kind: 'number', would_start: 'moved' }] });
    // Read again, and still the same.
    expect(look(at('2027-01-03'), { own, reading: read('2027-01-03', 2_900) }).turn).not.toContain('moved');
  });

  it('starts none by itself, nor for a step of its automations, whose own rules hold there', () => {
    const { look } = looks();
    const moved = look(at('2027-01-02'), { reading: read('2027-01-02', 2_900) });
    expect(texts(moved)).toEqual(['Still owed: from 3,000 EUR to 2,900 EUR.']); expect(moved.turn).toEqual([]);
    expect(look(at('2027-01-02', '10:00'), { reading: read('2027-01-02', 2_800, '10:00'), automations: [mail({ waiting: [ask('w', 'Reminder to Acme', '2027-01-02')] })] }).turn).toEqual([]);
  });

  it('says once that its owner answered, also when their answer moved it', () => {
    const { look } = looks();
    expect(look(at('2027-01-02'), { own, reading: { ...read('2027-01-02', 2_900), by: 'owner' } as GoalReading }).turn).toEqual(['answered']);
  });
});

describe('D-419 — the look at its automations', () => {
  it('takes everything as it is on the first look: what was already off or failing is not news', () => {
    const result = lookAtGoal({ goal, now: at('2027-01-01', '08:00'), time_zone: TZ, outcomes: {}, readings: [read('2027-01-01', 3_000, '08:00')],
      reading: read('2027-01-01', 3_000, '08:00'), standing: { kind: 'early', days_left: 31 }, automations: [mail({ on: false }), mail({ key: 'dish:b', failing: 'No' })] });
    expect(texts(result)).toEqual(['Still owed: 3,000 EUR.']);
    expect(result.turn).toEqual(['started']);
  });

  it('a hundred runs that ended well are never a reason for a turn', () => {
    const { look, watch } = looks();
    for (let hour = 9; hour < 20; hour += 1) expect(look(at('2027-01-01', `${String(hour).padStart(2, '0')}:00`))).toMatchObject({ lines: [], turn: [] });
    expect(watch().turns).toHaveLength(1);
  });

  it('says once that one started failing, and that it works again', () => {
    const { look } = looks();
    const failing = mail({ failing: 'The mailbox refused the password' });
    expect(look(at('2027-01-02'), { automations: [failing] })).toMatchObject({ turn: ['failing'],
      lines: [{ text: '“Remind clients” failed: The mailbox refused the password.', automation: 'dish:mail', would_start: 'failing' }] });
    expect(look(at('2027-01-02', '10:00'), { automations: [failing] })).toMatchObject({ lines: [], turn: [] });
    const again = look(at('2027-01-02', '11:00'));
    expect(texts(again)).toEqual(['“Remind clients” works again.']);
    expect(again.turn).toEqual([]);
  });

  it('tells one switched off by its failures from one the owner switched off, and from one that was deleted', () => {
    expect(texts(looks().look(at('2027-01-02'), { automations: [mail({ on: false, stopped: 'Its last run failed: No mailbox' })] })))
      .toEqual(['“Remind clients” was switched off. Its last run failed: No mailbox.']);
    const { look } = looks();
    expect(look(at('2027-01-02'), { automations: [mail({ on: false })] })).toMatchObject({ turn: ['switched_off'], lines: [{ text: '“Remind clients” was switched off.' }] });
    expect(texts(look(at('2027-01-03')))).toEqual(['“Remind clients” is on again.']);
    const { name: _name, ...gone } = mail({ on: false });
    expect(look(at('2027-01-04'), { automations: [gone] })).toMatchObject({ turn: ['switched_off'], lines: [{ text: '“Remind clients” was deleted.' }] });
    expect(look(at('2027-01-05'), { automations: [gone] }).lines).toEqual([]);
  });

  it('says what got stuck, and when nothing is', () => {
    const { look } = looks();
    expect(look(at('2027-01-02'), { automations: [mail({ stuck: [{ id: 'w1', text: 'INV-12 has waited for a run since 1 January' }] })] }))
      .toMatchObject({ turn: ['stuck'], lines: [{ text: '“Remind clients” got stuck: INV-12 has waited for a run since 1 January.' }] });
    expect(texts(look(at('2027-01-02', '10:00')))).toEqual(['“Remind clients” is no longer stuck.']);
  });

  it('says a failure once: what it failed at is stuck too, and is said when it works again', () => {
    const { look } = looks();
    const left = [{ id: 'w1', text: 'INV-12: Remind clients failed', failed: true as const }];
    expect(texts(look(at('2027-01-02'), { automations: [mail({ failing: 'No', stuck: left })] }))).toEqual(['“Remind clients” failed: No.']);
    const more = [...left, { id: 'w2', text: 'INV-13: Remind clients failed', failed: true as const }];
    expect(look(at('2027-01-02', '10:00'), { automations: [mail({ failing: 'No', stuck: more })] })).toMatchObject({ lines: [], turn: [] });
    const again = look(at('2027-01-02', '11:00'), { automations: [mail({ stuck: more })] });
    expect(again).toMatchObject({ turn: ['stuck'], lines: [{ text: '“Remind clients” works again. 2 things it failed at are still stuck.' }] });
    expect(texts(look(at('2027-01-02', '12:00')))).toEqual(['“Remind clients” is no longer stuck.']);
    // One run failed and the next was fine: it never counted as failing, so what is stuck is the news.
    expect(texts(look(at('2027-01-03'), { automations: [mail({ stuck: left })] }))).toEqual(['“Remind clients” got stuck: INV-12: Remind clients failed.']);
    const { look: off } = looks();
    expect(texts(off(at('2027-01-02'), { automations: [mail({ on: false, stopped: 'Its last run failed: No', stuck: left })] })))
      .toEqual(['“Remind clients” was switched off. Its last run failed: No.']);
  });

  it('gives one turn a look, however much happened in it', () => {
    const { look, watch } = looks();
    const result = look(at('2027-01-11'), { reading: read('2027-01-11', 3_000), automations: [mail({ failing: 'No', stuck: [{ id: 'w1', text: 'INV-1' }] })] });
    expect(result.turn).toEqual(['failing', 'stuck', 'behind']);
    expect(watch().turns).toHaveLength(2);
  });
});

// Live, 2026-12-23 to 26: ten turns of thirty started for nothing but a plain yes or no, and eight of those only wrote it on the
// goal's page.
describe('D-419 §5.13 — what one of them found, where its owner lets that start the goal\'s work', () => {
  const finds = (...found: string[]) => ({ automations: [mail({ found })] });
  const START = { kind: 'automation', automation: 'dish:mail', would_start: 'found' };

  it('starts a turn for what is new, and says it once, also when the server starts again in between', () => {
    const { look } = looks(finds('a')); expect(look(at('2027-01-02'), finds('a'))).toMatchObject({ lines: [], turn: [] });
    const first = look(at('2027-01-03'), finds('b', 'a')); expect(first).toMatchObject({ lines: [{ ...START, text: '“Remind clients” found something.' }], turn: ['found'] }); expect(first).not.toHaveProperty('found_waits');
    // A turn has read them by now, or none could: no more news either way, not even when they are there again.
    for (const found of [finds('b', 'a'), finds(), finds('b', 'a')]) expect(look(at('2027-01-04'), found)).toMatchObject({ lines: [], turn: [] });
    expect(look(at('2027-01-05'), finds('d', 'c', 'b'))).toMatchObject({ lines: [{ ...START, text: '“Remind clients” found something in 2 runs.' }], turn: ['found'] });
  });

  it('⛔ nothing that was there before its owner set it, and nothing at all once they took it back', () => {
    const { look, watch } = looks(); expect(watch().automations['dish:mail']).not.toHaveProperty('found');
    expect(look(at('2027-01-02'), finds('b', 'a'))).toMatchObject({ lines: [], turn: [] }); expect(look(at('2027-01-03'), finds('c', 'b', 'a')).turn).toEqual(['found']);
    expect(look(at('2027-01-04'))).toMatchObject({ lines: [], turn: [] }); expect(watch().automations['dish:mail']).not.toHaveProperty('found');
    expect(look(at('2027-01-05'), finds('e', 'd', 'c'))).toMatchObject({ lines: [], turn: [] });
    // One added since is taken as it is, like the rest of it.
    expect(look(at('2027-01-06'), { automations: [mail({ found: ['e'] }), mail({ key: 'prompt:new', name: 'Search', found: ['x'] })] }).turn).toEqual([]);
  });

  it('⛔ starts one turn an hour at most: what came sooner is said together, once it may start one', () => {
    const { look } = looks(finds()); const found: string[] = []; const turns: [string, string[]][] = [];
    for (let minute = 0; minute <= 125; minute += 5) {
      if (minute % 10 === 0) found.unshift(`run ${String(minute)}`);
      const time = `${String(9 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`; const result = look(at('2027-01-02', time), finds(...found));
      if (result.turn.length > 0) turns.push([time, texts(result)]); else expect([time, result.found_waits]).toEqual([time, minute % 60 < 10 ? undefined : true]);
    }
    expect(turns).toEqual([['09:00', ['“Remind clients” found something.']], ['10:00', ['“Remind clients” found something in 6 runs.']], ['11:00', ['“Remind clients” found something in 6 runs.']]]);
  });

  it('⛔ a turn that starts for something else has all of it in its record, so none of it starts another; the hour is not its', () => {
    const { look } = looks(finds()); expect(look(at('2027-01-02'), finds('a')).turn).toEqual(['found']);
    const turn = look(at('2027-01-02', '09:10'), { ...finds('b', 'a'), for_turn: true }); expect(turn).toMatchObject({ turn: ['found'], lines: [START] });
    expect(look(at('2027-01-02', '10:00'), finds('b', 'a'))).toMatchObject({ lines: [], turn: [] }); expect(look(at('2027-01-02', '10:01'), finds('c', 'b', 'a')).turn).toEqual(['found']);
  });

  it('keeps no more of what was said than one can have unread, and a little', () => {
    const { look, watch } = looks(finds()); const many = Array.from({ length: 20 }, (_, index) => `old ${String(index)}`);
    for (let day = 2; day < 8; day += 1) look(at(`2027-01-0${String(day)}`), finds(...many.map((id) => `${id} ${String(day)}`)));
    const said = watch().automations['dish:mail']!.found!; expect(said).toHaveLength(50); expect(said.slice(0, 20)).toEqual(many.map((id) => `${id} 7`));
  });
});

describe('D-419 §5.5 — an answer with nothing in it to decide', () => {
  const WORKS: Pick<Goal, 'work'> = { work: { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' } } };
  const YES: Partial<GoalLookInput> = { outcomes: { r1: { outcome: 'yes' } } };
  /** A step of its automation that waited, and that its owner answered at this moment. */
  const answered = (day: string, time: string, input: Partial<GoalLookInput> = {}, over: Partial<Goal> = WORKS) => {
    const one = looks({}, over); one.look(at('2027-01-02'), { automations: [mail({ waiting: [ask('r1', 'Send a reminder to Acme', '2027-01-02')] })] });
    return { ...one, first: one.look(at(day, time), { ...YES, ...input }) };
  };

  it('⛔ starts no turn of its own: the next morning one takes them all up, once', () => {
    const { look, watch, first } = answered('2027-01-02', '10:00');
    expect(first).toMatchObject({ turn: [], lines: [{ kind: 'approval', text: 'You said yes: Send a reminder to Acme.', automation: 'dish:mail' }] });
    expect(first.lines[0]).not.toHaveProperty('later');
    expect(watch().answers_by).toBe(at('2027-01-03', '08:00'));
    // One of the goal's own, in the evening, waits for that same morning.
    expect(look(at('2027-01-02', '22:00'), { own: { lines: [{ kind: 'approval', text: 'You said no: Email to Bolt.', later: true }], reasons: [], waiting: [] } }).turn).toEqual([]);
    expect(look(at('2027-01-03', '07:59')).turn).toEqual([]);
    expect(look(at('2027-01-03', '08:00'))).toMatchObject({ lines: [], turn: ['answered'] });
    expect(watch()).not.toHaveProperty('answers_by');
    expect(look(at('2027-01-04', '08:00')).turn).toEqual([]);
  });

  it('one in the night waits for the morning that ends it, and for the end of its owner\'s quiet hours', () => {
    const { look, watch, first } = answered('2027-01-03', '02:00', { quiet: true });
    expect([first.turn, watch().answers_by]).toEqual([[], at('2027-01-03', '08:00')]);
    expect(look(at('2027-01-03', '08:30'), { quiet: true }).turn).toEqual([]);
    expect(look(at('2027-01-03', '09:30')).turn).toEqual(['answered']);
  });

  it.each<[string, Partial<GoalLookInput>, GoalTurnReason[]]>([
    ['one starts for something else', { automations: [mail({ failing: 'No' })] }, ['failing']],
    ['one is beginning, and reads it', { for_turn: true }, []],
  ])('⛔ is taken up by the next turn, whatever that one starts for, and then by no other: %s', (_when, input, turn) => {
    const { look, watch } = answered('2027-01-02', '10:00');
    expect(look(at('2027-01-02', '15:00'), input).turn).toEqual(turn); expect(watch()).not.toHaveProperty('answers_by');
    expect(look(at('2027-01-03', '08:00'), input.automations ? { automations: input.automations } : {}).turn).toEqual([]);
    // And so with the look that sees the answer itself.
    const same = answered('2027-01-02', '10:00', input); expect(same.first.turn).toEqual(turn); expect(same.watch()).not.toHaveProperty('answers_by');
  });

  it('⛔ on its last day starts one at once: no morning of the goal is left', () => {
    const last = { ...WORKS, target_on: '2027-01-03' };
    const { first, watch } = answered('2027-01-03', '10:00', {}, last); expect(first.turn).toEqual(['answered']); expect(watch()).not.toHaveProperty('answers_by');
    // The evening before still has one.
    const before = answered('2027-01-02', '22:00', {}, last); expect([before.first.turn, before.watch().answers_by]).toEqual([[], at('2027-01-03', '08:00')]);
  });

  it('⛔ one in the night after its last day starts none: the goal ends that morning', () => {
    const { first, look } = answered('2027-01-04', '02:00', { quiet: true, awaits_last: true }, { ...WORKS, target_on: '2027-01-03' });
    expect(first.turn).toEqual([]); expect(look(at('2027-01-04', '08:00'))).toMatchObject({ end: 'date', turn: [] });
  });

  it('a goal that only watches keeps none, and one set to only watch forgets it: neither has a turn to take it up in', () => {
    const { look, watch, first } = answered('2027-01-02', '10:00', {}, {});
    expect(first.turn).toEqual([]); expect(watch()).not.toHaveProperty('answers_by'); expect(look(at('2027-01-03', '08:00')).turn).toEqual([]);
    const { look: works, watch: kept } = answered('2027-01-02', '10:00'); expect(kept()).toHaveProperty('answers_by');
    expect(works(at('2027-01-03', '08:00'), { goal }).turn).toEqual([]); expect(kept()).not.toHaveProperty('answers_by');
  });

  it.each([
    ['in the day, the next one', '2027-01-03T10:00:00+01:00', '2027-01-04T08:00:00+01:00'],
    ['at that very moment, the next one', '2027-01-04T08:00:00+01:00', '2027-01-05T08:00:00+01:00'],
    ['in the night, the one that ends it', '2027-01-04T02:00:00+01:00', '2027-01-04T08:00:00+01:00'],
    ['⛔ late in the evening before the clocks go forward', '2027-03-27T23:30:00+01:00', '2027-03-28T08:00:00+02:00'],
    ['late in the evening before they go back', '2027-10-30T23:30:00+02:00', '2027-10-31T08:00:00+01:00'],
  ])('the first morning after a moment: %s', (_when, moment, morning) => { expect(goalMorningAfter(Date.parse(moment), TZ)).toBe(Date.parse(morning)); });
});

describe('D-419 §5.11 — the steps that wait for the owner', () => {
  const two = [ask('r1', 'Send a reminder to Acme', '2027-01-03'), ask('r2', 'Send a reminder to Bolt', '2027-01-04')];

  it('says what waits, which is not a reason for a turn: only the owner can answer it', () => {
    const { look } = looks();
    expect(look(at('2027-01-03'), { automations: [mail({ waiting: two.slice(0, 1) })] })).toMatchObject({ turn: [],
      lines: [{ kind: 'approval', text: '“Remind clients” waits for your yes: Send a reminder to Acme.' }] });
    const { look: other } = looks();
    expect(texts(other(at('2027-01-04'), { automations: [mail({ waiting: two })] }))).toEqual(['“Remind clients” waits for your yes on 2 steps.']);
  });

  it.each<[GoalWaitOutcome, string, string[]]>([
    [{ outcome: 'yes' }, 'You said yes: Send a reminder to Acme.', []],
    [{ outcome: 'yes', note: 'The last one, please' }, 'You said yes: Send a reminder to Acme. Your note: The last one, please.', ['answered']],
    [{ outcome: 'no' }, 'You said no: Send a reminder to Acme.', []],
    [{ outcome: 'no', note: 'I will call them' }, 'You said no: Send a reminder to Acme. Your note: I will call them.', ['answered']],
    [{ outcome: 'answered', answer: 'Keep it' }, 'You answered “Keep it”: Send a reminder to Acme.', []],
    [{ outcome: 'answered', answer: 'Keep it', note: 'Until May' }, 'You answered “Keep it”: Send a reminder to Acme. Your note: Until May.', ['answered']],
    [{ outcome: 'expired' }, 'Nobody answered in time, so it was not done: Send a reminder to Acme.', ['answered']],
    [{ outcome: 'replaced' }, 'A newer one took its place: Send a reminder to Acme.', []],
    [{ outcome: 'unknown' }, 'It waits for you no more: Send a reminder to Acme.', []],
  ])('keeps what became of it: %o', (outcome, text, turn) => {
    const { look, watch } = looks();
    look(at('2027-01-03'), { automations: [mail({ waiting: two.slice(0, 1) })] });
    // The step's words and its approval are kept with it: both are gone from the approvals once it is answered.
    expect(watch().automations['dish:mail']!.waiting).toEqual({ r1: { text: 'Send a reminder to Acme', ask_id: 'ask_r1', since: at('2027-01-03') } });
    const result = look(at('2027-01-03', '10:00'), { outcomes: { r1: outcome } });
    expect(texts(result)).toEqual([text]);
    expect(result.turn).toEqual(turn);
  });

  it('⛔ an approval raised again for the same run is the same step: it neither ended nor started', () => {
    const { look } = looks();
    look(at('2027-01-03'), { automations: [mail({ waiting: two.slice(0, 1) })] });
    expect(look(at('2027-01-03', '10:00'), { automations: [mail({ waiting: [{ ...two[0]!, ask_id: 'ask_again' }] })] })).toMatchObject({ lines: [], turn: [] });
  });

  it('reminds once a step has waited a day, with all that wait in one message, and once a day at most', () => {
    const { look } = looks();
    const waiting = { automations: [mail({ waiting: two })] };
    expect(look(at('2027-01-04', '08:00'), waiting).remind).toBeUndefined();
    const reminded = look(at('2027-01-04', '09:00'), waiting).remind!;
    expect(goalRemindText(reminded, TZ)).toBe('2 steps wait for your yes, the oldest since 3 January.');
    expect(look(at('2027-01-04', '23:00'), waiting).remind).toBeUndefined();
    expect(look(at('2027-01-05', '08:00'), waiting).remind).toBeDefined();
    expect(look(at('2027-01-06', '08:00')).remind).toBeUndefined();
  });

  it('waits out the owner\'s quiet hours, and then reminds: quiet is not the day\'s reminder', () => {
    const { look } = looks();
    const waiting = { automations: [mail({ waiting: two })] };
    expect(look(at('2027-01-05', '03:00'), { ...waiting, quiet: true }).remind).toBeUndefined();
    expect(goalRemindText(look(at('2027-01-05', '09:00'), { automations: [mail({ waiting: two.slice(1) })] }).remind!, TZ))
      .toBe('1 step waits for your yes, since 4 January.');
  });
});

describe('D-419 §5.11 — what the owner allowed without asking', () => {
  const allowed = (...ids: string[]): GoalAutomationFacts =>
    mail({ allowed: ids.map((id) => (id.startsWith('!') ? { id: id.slice(1), changed: true as const } : { id })) });
  const SAID = '“Remind clients” changed, so it asks you again before the steps you had allowed.';

  it('says once that a change ended it, which is no reason for a turn', () => {
    const { look } = looks({ automations: [allowed('p1', 'p2')] });
    expect(look(at('2027-01-02'), { automations: [allowed('!p1', '!p2')] })).toMatchObject({ turn: [], lines: [{ kind: 'approval', automation: 'dish:mail', text: SAID }] });
    expect(look(at('2027-01-02', '10:00'), { automations: [allowed('!p1', '!p2')] }).lines).toEqual([]);
    // Allowed again, and changed again.
    expect(look(at('2027-01-03'), { automations: [allowed('p3')] }).lines).toEqual([]);
    expect(texts(look(at('2027-01-04'), { automations: [allowed('!p3')] }))).toEqual([SAID]);
  });

  it('says nothing of one the owner ended, of one ended before it was in the goal, or of an automation that is gone', () => {
    expect(looks({ automations: [allowed('p1')] }).look(at('2027-01-02'), { automations: [allowed()] }).lines).toEqual([]);
    expect(looks({ automations: [allowed('!p1')] }).look(at('2027-01-02'), { automations: [allowed('!p1')] }).lines).toEqual([]);
    const { name: _name, ...gone } = allowed('!p1');
    expect(texts(looks({ automations: [allowed('p1')] }).look(at('2027-01-02'), { automations: [{ ...gone, on: false }] }))).toEqual(['“Remind clients” was deleted.']);
  });

  it('⛔ keeps what it knew while they cannot be read, so a change in between is still said', () => {
    const { look } = looks({ automations: [allowed('p1')] });
    expect(look(at('2027-01-02'), { automations: [mail()] }).lines).toEqual([]);
    expect(texts(look(at('2027-01-03'), { automations: [allowed('!p1')] }))).toEqual([SAID]);
  });
});

describe('D-419 §5.2 — its number, and where it stands', () => {
  it('writes a change, and nothing when it is the same', () => {
    const { look } = looks();
    expect(texts(look(at('2027-01-02'), { reading: read('2027-01-02', 3_000) }))).toEqual([]);
    expect(texts(look(at('2027-01-03'), { reading: read('2027-01-03', 2_750.5) }))).toEqual(['Still owed: from 3,000 EUR to 2,750.50 EUR.']);
  });

  it('says once that it could not be read, never as a zero, and says when it is read again', () => {
    const { look } = looks();
    const failed = (time: string): GoalReading => ({ at: at('2027-01-02', time), state: 'failed', why: 'Invoice Book could not be read', by: 'recipe' });
    const first = look(at('2027-01-02'), { reading: failed('09:00') });
    expect(texts(first)).toEqual(['Its number could not be read: Invoice Book could not be read.']);
    expect(first.end).toBeUndefined();
    expect(texts(look(at('2027-01-02', '10:00'), { reading: failed('10:00') }))).toEqual([]);
    expect(texts(look(at('2027-01-02', '11:00'), { reading: read('2027-01-02', 3_000, '11:00') }))).toEqual(['Its number is read again: 3,000 EUR.']);
    expect(texts(look(at('2027-01-03'), { reading: { at: at('2027-01-03'), state: 'incomplete', why: 'There are more invoices than it could read', by: 'recipe' } })))
      .toEqual(['Its number could not be read in full, so it does not count: There are more invoices than it could read.']);
  });

  it('falls behind once and catches up once, and each is a reason for a turn', () => {
    const { look } = looks();
    const behind = look(at('2027-01-11'), { reading: read('2027-01-11', 3_000) });
    expect(texts(behind)).toEqual(['Behind: it is at 3,000 EUR, and an even pace would be at 2,100 EUR.']);
    expect(behind.turn).toEqual(['behind']);
    expect(look(at('2027-01-11', '10:00')).turn).toEqual([]);
    const caught = look(at('2027-01-12'), { reading: read('2027-01-12', 1_500) });
    expect(texts(caught)).toEqual(['Still owed: from 3,000 EUR to 1,500 EUR.', 'It caught up: it is at 1,500 EUR, and an even pace would be at 2,000 EUR.']);
    expect(caught.turn).toEqual(['caught_up']);
  });

  it('⛔ held to something else than at its last look, it neither fell behind nor caught up; held to the same, it does', () => {
    const works: Goal = { ...goal, work: { uses: { kinds: [], packs: [] }, quota: { turns: 10, past: 'ask' } } }; const { look } = looks({}, works);
    const readings = [read('2027-01-01', 3_000, '08:00')]; const away = [{ amount: 2_000, why: 'Cove is closed until 8 February.' }];
    const on = (day: string, value: number, said?: typeof away): GoalLookResult => {
      const reading = read(day, value); readings.push(reading);
      return look(at(day), { reading, standing: withAtBest(works, goalStanding(works, readings, at(day), TZ), said, TZ) });
    };
    expect(on('2027-01-11', 2_800).turn).toEqual(['behind']);
    // The turn that looked said what cannot come. By that it is where it can be, and there is nothing to say of it.
    expect(on('2027-01-12', 2_600, away)).toMatchObject({ lines: [{ text: 'Still owed: from 2,800 EUR to 2,600 EUR.' }], turn: [] });
    const late = on('2027-01-16', 2_600, away);
    expect(texts(late)).toEqual(['Behind: it is at 2,600 EUR, and an even pace to 2,000 EUR would be at 2,533.33 EUR.']); expect(late.turn).toEqual(['behind']);
    expect(on('2027-01-17', 2_600, away)).toMatchObject({ lines: [], turn: [] });
    const caught = on('2027-01-18', 2_100, away);
    expect(texts(caught).at(-1)).toBe('It caught up: it is at 2,100 EUR, and an even pace to 2,000 EUR would be at 2,466.67 EUR.'); expect(caught.turn).toEqual(['caught_up']);
    // It may come after all, or less of it: the turn that says so knows, and from there on it counts again.
    expect(on('2027-01-19', 2_100)).toMatchObject({ lines: [], turn: [] }); expect(on('2027-01-20', 2_100).turn).toEqual([]);
    expect(on('2027-01-21', 900).turn).toEqual(['caught_up']); expect(on('2027-01-25', 900).turn).toEqual(['behind']);
  });

  it('ends when it is reached, and when its date has passed, and never on a read that failed', () => {
    expect(looks().look(at('2027-01-20'), { reading: read('2027-01-20', 0) }).end).toBe('reached');
    const { look } = looks();
    expect(look(at('2027-01-31', '23:00')).end).toBeUndefined();
    expect(look(at('2027-02-01', '00:30'), { reading: { at: at('2027-02-01', '00:30'), state: 'failed', why: 'x', by: 'recipe' } }).end).toBe('date');
    expect(looks().look(at('2027-02-01', '00:30'), { reading: read('2027-02-01', 0, '00:30') }).end).toBe('reached');
  });

  it('⛔ ends by its date only on what counts: a reading taken after its last day, waited for one day at most', () => {
    const awaits = (readings: GoalReading[], day: string, time = '09:00') => goalAwaitsLast(goal, readings, at(day, time), TZ);
    const evening = [read('2027-01-31', 400, '20:00')];
    expect(awaits(evening, '2027-01-31', '23:00')).toBe(false);
    expect(awaits(evening, '2027-02-01', '00:30')).toBe(true);
    expect(awaits([...evening, { at: at('2027-02-01', '00:20'), state: 'failed', why: 'x', by: 'recipe' }], '2027-02-01', '00:30')).toBe(true);
    expect(awaits([...evening, read('2027-02-01', 400, '00:30')], '2027-02-01', '00:31')).toBe(false);
    expect(awaits(evening, '2027-02-02', '00:30')).toBe(false);
    expect(looks().look(at('2027-02-01', '00:30'), { awaits_last: true }).end).toBeUndefined();
    // The owner's own answer counts from the last day itself.
    const own: Goal = { ...goal, number: { kind: 'owner', question: 'Signed?', answer: 'yes_no', ask_on: [1] } };
    expect(goalAwaitsLast(own, [{ at: at('2027-01-31', '12:00'), state: 'read', value: 0, by: 'owner' }], at('2027-02-01'), TZ)).toBe(false);
    expect(goalAwaitsLast(own, [{ at: at('2027-01-30', '12:00'), state: 'read', value: 0, by: 'owner' }], at('2027-02-01'), TZ)).toBe(true);
  });

  it('is over the morning after its last day, and where its owner still has to answer then, the next one', () => {
    for (const now of [at('2027-01-01'), at('2027-01-31', '22:12'), at('2027-02-01', '00:30')]) expect(goalOverBy(goal, now, TZ)).toBe(at('2027-02-01', '08:00'));
    expect(goalOverBy(goal, at('2027-02-01', '10:00'), TZ)).toBe(at('2027-02-02', '08:00'));
  });

  it('⛔ has no turn look again once its last day is over, while its last number is still to come', () => {
    const turn = (day: string): readonly GoalTurnReason[] => looks().look(at(day), { awaits_last: true }).turn;
    expect([turn('2027-01-31'), turn('2027-02-01')]).toEqual([['check'], []]);
  });

  it('says how it ended, with the number it ended on', () => {
    const stands = (reading: GoalReading | undefined, own = goal) => goalStanding(own, reading ? [reading] : [], at('2027-02-01'), TZ);
    expect(goalEndText(goal, stands(read('2027-02-01', 0)), 'reached')).toBe('Reached. Still owed: 0 EUR, and the goal was 0 EUR.');
    expect(goalEndText(goal, stands(read('2027-02-01', 400.5)), 'date')).toBe('Its date has passed. Still owed: 400.50 EUR, and the goal was 0 EUR.');
    expect(goalEndText(goal, stands(undefined), 'owner')).toBe('You ended it. Its number was never read.');
    const own: Goal = { ...goal, number: { kind: 'owner', question: 'Has a publisher said yes?', answer: 'yes_no', ask_on: [1] }, target: { value: 1, way: 'up' } };
    expect(goalEndText(own, stands({ at: at('2027-02-01'), state: 'read', value: 1, by: 'owner' }, own), 'reached')).toBe('Reached. Has a publisher said yes? Yes.');
  });

  it('names an owner\'s number as they wrote it: a question keeps its question mark, anything else takes a colon', () => {
    const answers = (question: string, answer: 'yes_no' | 'number', value: number) => {
      const own: Partial<Goal> = { number: { kind: 'owner', question, answer, ask_on: [1] }, target: { value: answer === 'yes_no' ? 1 : 10, way: 'up' } };
      const { look } = looks({ reading: { at: at('2027-01-01', '08:00'), state: 'read', value: answer === 'yes_no' ? 0 : 4, by: 'owner' } }, own);
      return texts(look(at('2027-01-02'), { reading: { at: at('2027-01-02'), state: 'read', value, by: 'owner' } }));
    };
    expect(answers('How many have signed?', 'number', 6)).toEqual(['How many have signed? From 4 to 6.']);
    expect(answers('Clients signed', 'number', 6)).toEqual(['Clients signed: from 4 to 6.']);
    expect(answers('Is the lease signed?', 'yes_no', 0)).toEqual(['Is the lease signed? You answered not yet.']);
    expect(answers('The lease is signed', 'yes_no', 0)).toEqual(['The lease is signed: you answered not yet.']);
  });

  it('checks once a week when nothing else happened, so it is never silent', () => {
    const { look, watch } = looks({}, { target_on: '2027-06-30' });
    expect(watch().check_at).toBe(at('2027-01-01', '08:00') + GOAL_CHECK_EVERY_MS);
    expect(look(at('2027-01-08', '07:00')).turn).toEqual([]);
    expect(look(at('2027-01-08', '08:00')).turn).toEqual(['check']);
    expect(look(at('2027-01-08', '09:00')).turn).toEqual([]);
    // Something that needed deciding moves it on by a week.
    look(at('2027-01-10'), { automations: [mail({ failing: 'No' })] });
    expect(watch().check_at).toBe(at('2027-01-10') + GOAL_CHECK_EVERY_MS);
  });
});

describe('D-419 §5.2 — when its number is due', () => {
  const failed = (time: string): GoalReading => ({ at: at('2027-01-02', time), state: 'failed', why: 'x', by: 'recipe' });
  const night = (now: number): boolean => goalQuiet(defaultQuietHoursPolicy(), now, TZ);
  const due = (readings: GoalReading[], now: number, endedAt?: number, quiet = false) => goalReadingDue(goal, readings, now, TZ, { endedAt, ...(quiet ? { quiet: night } : {}) });

  it('is read once on each of the owner\'s days, and again when a run that counts has ended', () => {
    expect(due([], at('2027-01-01', '08:00'))).toBe(true);
    const today = [read('2027-01-01', 3_000, '08:00')];
    expect(due(today, at('2027-01-01', '23:30'))).toBe(false);
    expect(due(today, at('2027-01-02', '00:30'))).toBe(true);
    expect(due(today, at('2027-01-01', '12:00'), at('2027-01-01', '11:00'))).toBe(true);
    expect(due(today, at('2027-01-01', '12:00'), at('2027-01-01', '07:00'))).toBe(false);
  });

  it('is tried three times on a day it cannot be read, and again the next day', () => {
    expect(due([failed('01:00'), failed('02:00')], at('2027-01-02', '03:00'))).toBe(true);
    expect(due([failed('01:00'), failed('02:00'), failed('03:00')], at('2027-01-02', '04:00'))).toBe(false);
    expect(due([failed('01:00'), failed('02:00'), failed('03:00')], at('2027-01-03', '01:00'))).toBe(true);
    // One read earlier that day is old once a later try failed: something had changed.
    expect(due([read('2027-01-02', 3_000, '00:30'), failed('01:00')], at('2027-01-02', '02:00'))).toBe(true);
    expect(due([failed('00:30'), read('2027-01-02', 3_000, '01:00')], at('2027-01-02', '02:00'))).toBe(false);
  });

  it('⛔ a new day\'s waits while it is quiet, and so does one more try; a run that ended, or having none at all, does not', () => {
    const yesterday = [read('2027-01-01', 3_000, '08:00')];
    expect(due(yesterday, at('2027-01-02', '00:30'), undefined, true)).toBe(false);
    expect(due([...yesterday, failed('00:30')], at('2027-01-02', '02:00'), undefined, true)).toBe(false);
    expect(due(yesterday, at('2027-01-02', '00:30'), at('2027-01-02', '00:10'), true)).toBe(true);
    expect(due([], at('2027-01-02', '00:30'), undefined, true)).toBe(true);
    expect(due([failed('00:30')], at('2027-01-02', '02:00'), undefined, true)).toBe(true);
  });

  it('⛔ one read or tried in the night is of the day before: the morning reads the new day\'s, and tries it as often as any day\'s', () => {
    const yesterday = [read('2027-01-01', 3_000, '08:00')]; const morning = at('2027-01-02', '08:30');
    expect(due([...yesterday, read('2027-01-02', 3_000, '02:42')], at('2027-01-02', '07:30'), undefined, true)).toBe(false);
    expect(due([...yesterday, read('2027-01-02', 3_000, '02:42')], morning, undefined, true)).toBe(true);
    expect(due([...yesterday, read('2027-01-02', 3_000, '02:42'), read('2027-01-02', 3_000, '08:10')], morning, undefined, true)).toBe(false);
    expect(due([failed('01:00'), failed('02:00'), failed('03:00')], at('2027-01-02', '04:00'), undefined, true)).toBe(false);
    expect(due([failed('01:00'), failed('02:00'), failed('03:00')], morning, undefined, true)).toBe(true);
  });

  it('⛔ is read again once what it is read from changed, however often it was read or could not be that day', () => {
    const moved = (readings: GoalReading[], of: Goal = goal) => goalReadingDue(of, readings, at('2027-01-02', '04:00'), TZ, { moved: true, quiet: night });
    expect(moved([read('2027-01-02', 3_000, '03:59')])).toBe(true);
    // What kept it from being read may be what its owner just put right.
    expect(moved([failed('01:00'), failed('02:00'), failed('03:00')])).toBe(true);
    expect(moved([], { ...goal, number: { kind: 'owner', question: 'How many have signed?', answer: 'number', ask_on: [1] } })).toBe(false);
  });

  it('keeps one number for each day that is over, the first and the latest, and every try of today', () => {
    const on = (day: string, times: string[]) => times.map((time, index) => read(day, 3_000 - index, time));
    const bad: GoalReading = { at: at('2027-01-02', '20:00'), state: 'failed', why: 'x', by: 'recipe' };
    const all = [...on('2027-01-01', ['08:00', '09:00', '22:00']), ...on('2027-01-02', ['08:00', '19:00']), bad, ...on('2027-01-03', ['01:00', '02:00'])];
    expect(supersededReadings(all, at('2027-01-03', '03:00'), TZ)).toEqual([at('2027-01-01', '09:00'), at('2027-01-02', '08:00'), at('2027-01-02', '20:00')]);
    // ⛔ The latest stays whatever it is: a number that cannot be read now is what the page says.
    expect(supersededReadings(all.slice(0, 6), at('2027-01-03', '00:30'), TZ)).toEqual([at('2027-01-01', '09:00'), at('2027-01-02', '08:00')]);
    const kept = all.filter((reading) => !supersededReadings(all, at('2027-01-03', '03:00'), TZ).includes(reading.at));
    expect(goalStanding(goal, kept, at('2027-01-03', '03:00'), TZ)).toEqual(goalStanding(goal, all, at('2027-01-03', '03:00'), TZ));
    expect(supersededReadings([], at('2027-01-03'), TZ)).toEqual([]);
  });

  it('is asked of the owner on the days they chose, and stays asked until they answer', () => {
    const own: Goal = { ...goal, number: { kind: 'owner', question: 'Has a publisher said yes?', answer: 'yes_no', ask_on: [1, 4] } };
    const since = (day: string, readings: GoalReading[] = []) => goalAnswerDueSince(own, readings, at(day), TZ);
    // 1 January 2027 is a Friday.
    expect(since('2027-01-03')).toBeUndefined();
    expect(since('2027-01-04')).toBe('2027-01-04');
    expect(since('2027-01-06')).toBe('2027-01-04');
    expect(since('2027-01-06', [{ at: at('2027-01-05'), state: 'read', value: 0, by: 'owner' }])).toBeUndefined();
    expect(since('2027-01-07', [{ at: at('2027-01-05'), state: 'read', value: 0, by: 'owner' }])).toBe('2027-01-07');
    expect(goalReadingDue(own, [], at('2027-01-04'), TZ)).toBe(false);
    // Its last day, a Sunday they did not choose, is asked too: what it ends on is the owner's last word.
    expect(since('2027-01-31', [{ at: at('2027-01-28'), state: 'read', value: 0, by: 'owner' }])).toBe('2027-01-31');
  });
});
