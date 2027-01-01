/** D-419 §5.10 — a goal in words, as a picture and as the parts of its page and of the Overview's list. What the page
 *  does with them is `e2e/goals.spec.ts`; the numbers in them are the server's. */
import { describe, expect, it } from 'vitest';

import {
  parseGoalDraft, type Goal, type GoalAutomationDraft, type GoalAutomationStanding, type GoalChoices, type GoalOpens, type GoalPage, type GoalReading, type GoalWork, type GoalWorkStanding,
} from '@recued/contracts';

import { renderGoalChart } from '../goal-chart.js';
import { goalDraftOf, goalFormState, renderGoalForm } from '../goal-form.js';
import { renderGoalAsk, renderGoalAutomations, renderGoalHead, renderGoalNumber, renderGoalTell, renderGoalTrail, renderGoalWork } from '../goal-page-parts.js';
import { goalOwnWorkWords, goalPathWords, goalResultCopied, goalTurnsWords, goalUnreadWords, goalWaitWords, goalWhere, goalWorkWords } from '../goal-words.js';
import { goalExamples, renderGoalsOverview } from '../goals-overview.js';

const at = (day: string, time = '09:00'): number => new Date(`${day}T${time}:00`).getTime();
const NOW = at('2027-01-05');
const goal = (over: Partial<Goal> = {}): Goal => ({
  goal_id: 'goal_00001', words: 'Everything owed is paid', state: 'running', revision: 2, created_at: at('2027-01-01'), updated_at: at('2027-01-01'),
  number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: {} }, target: { value: 0, way: 'down' }, target_on: '2027-01-31',
  automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, since: at('2027-01-01') }], ...over,
});
const read = (day: string, value: number): GoalReading => ({ at: at(day), state: 'read', value, unit: 'EUR', by: 'recipe' });
const page = (over: Partial<GoalPage> = {}): GoalPage => ({
  goal: goal(), standing: { kind: 'behind', now: { value: 2_950, unit: 'EUR', at: at('2027-01-05') }, from: { value: 3_000, at: at('2027-01-01') }, expected: 2_700, days_left: 27 },
  waiting: { count: 0 }, automations: [], waits: [], readings: [read('2027-01-01', 3_000), read('2027-01-05', 2_950)], trail: [], moments: 0, ...over,
});
const OWN = { kind: 'owner', question: 'How many have signed?', answer: 'number', ask_on: [1] } as const;
const YES_NO = { ...OWN, question: 'Has a publisher said yes?', answer: 'yes_no' } as const;
const WORK: GoalWork = { uses: { kinds: ['mail'], packs: ['recued-core.invoice-book'] }, quota: { turns: 10, past: 'ask' } };
const working = (over: Partial<GoalWorkStanding> = {}): GoalWorkStanding => ({ state: 'waiting', turns_today: 3, turns_allowed: 10, results: [], acts: [], ...over });
const text = (html: string): string => html.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim();

describe('where a goal stands, in words', () => {
  it('says the number and the pace, and never a number it has not read', () => {
    expect(goalWhere(page(), NOW)).toEqual({ label: 'Behind', tone: 'late', text: 'It is at 2,950 EUR, and an even pace would be at 2,700 EUR today.' });
    expect(goalWhere(page({ standing: { kind: 'unread', days_left: 27 } }), NOW).text).toBe('Its number has not been read yet.');
    expect(goalWhere(page({ standing: { kind: 'over', days_left: 0 } }), NOW).text).toBe('Its date has passed, and its number was never read.');
  });
  it('a number of an earlier day has the pace of that day', () => {
    const monday = { value: 8, at: at('2027-01-04') };
    expect(goalWhere(page({ standing: { kind: 'on_track', now: monday, from: { value: 0, at: at('2026-12-28') }, expected: 7, days_left: 27 } }), NOW).text)
      .toBe('It was at 8 on 4 January, and an even pace would have been at 7 then.');
  });
  it('⛔ says what the number leaves out, wherever the goal is at: 0 euros owed is not nothing owed', () => {
    const left = 'Invoices in other currencies are not counted: 1.'; const now = { value: 0, unit: 'EUR', not_counted: left, at: NOW };
    for (const kind of ['early', 'on_track', 'behind', 'reached', 'over'] as const) {
      expect([kind, goalWhere(page({ standing: { kind, now, days_left: 3 } }), NOW).text.endsWith(`. ${left}`)]).toEqual([kind, true]);
    }
    expect(goalWhere(page({ goal: goal({ state: 'ended', ended_at: NOW, ended_why: 'reached' }), standing: { kind: 'reached', now, days_left: 3 } }), NOW).text).toContain(`, at 0 EUR. ${left}`);
  });
  it('a yes or no has no number and no pace', () => {
    const yes = goal({ number: YES_NO, target: { value: 1, way: 'up' } });
    expect(goalWhere(page({ goal: yes, standing: { kind: 'open', days_left: 27 } }), NOW)).toEqual({ label: 'Not yet', tone: 'plain', text: '' });
    expect(goalPathWords(page({ goal: yes, standing: { kind: 'open', days_left: 27 } }), NOW)).toBe('A yes by 31 January.');
  });
  it('one that cannot be fully reached says first how near it can come and why, in place of its pace', () => {
    const at_best = { value: 800, why: ['Bolt agreed to pay on 15 February.'] }; const best = 'At best it comes down to 800 EUR by 31 January, not to 0 EUR. Bolt agreed to pay on 15 February.';
    const where = (standing: Partial<GoalPage['standing']>, over: Partial<GoalPage> = {}) => goalWhere(page({ ...over, standing: { ...page().standing, at_best, ...standing } }), NOW);
    for (const kind of ['behind', 'on_track', 'early'] as const) expect(where({ kind })).toEqual({ label: 'Can\'t be fully reached', tone: 'late', text: `${best} It is at 2,950 EUR now.` });
    expect(where({ now: { value: 2_950, unit: 'EUR', not_counted: 'Not counted: 200 USD.', at: at('2027-01-04') } }).text).toBe(`${best} It was at 2,950 EUR on 4 January. Not counted: 200 USD.`);
    expect(goalWhere(page({ standing: { kind: 'unread', days_left: 27, at_best } }), NOW).text).toBe('At best it comes down to 800 by 31 January, not to 0. Bolt agreed to pay on 15 February.');
    const yes = goal({ number: YES_NO, target: { value: 1, way: 'up' } });
    expect(goalWhere(page({ goal: yes, standing: { kind: 'open', days_left: 27, at_best: { why: ['The jury meets in March.'] } } }), NOW))
      .toEqual({ label: 'Can\'t be reached in time', tone: 'late', text: 'It can\'t be a yes by 31 January. The jury meets in March.' });
    // The same at the top of its page and in the list, escaped: the reason is what an AI wrote of somebody's email.
    const odd = page({ standing: { ...page().standing, at_best: { value: 800, why: ['<b>Bolt</b> pays later.'] } } });
    for (const html of [renderGoalHead(odd, { busy: false }, NOW), renderGoalsOverview({ goals: [odd] }, NOW)]) {
      expect(html).toContain('&lt;b&gt;Bolt'); expect(html).not.toContain('<b>Bolt');
      expect(text(html)).toContain('At best it comes down to 800 EUR by 31 January, not to 0 EUR. &lt;b&gt;Bolt&lt;/b&gt; pays later. It is at 2,950 EUR now. 27 days left.');
    }
  });
  it('one that ended says how, and when', () => {
    const ended = (over: Partial<Goal>) => goalWhere(page({ goal: goal({ state: 'ended', ended_at: at('2027-01-05'), ...over }) }), NOW).text;
    expect(ended({ ended_why: 'reached' })).toBe('Reached on 5 January, at 2,950 EUR.');
    expect(ended({ ended_why: 'owner' })).toBe('You ended it on 5 January, at 2,950 EUR. The goal was 0 EUR.');
    expect(ended({ ended_why: 'date' })).toBe('Its date passed on 31 January, at 2,950 EUR. The goal was 0 EUR.');
    expect(ended({ ended_why: 'date', number: YES_NO })).toBe('Its date passed on 31 January, without a yes.');
  });
  it('counts what waits, with the day of the oldest, and names another year', () => {
    expect(goalWaitWords({ count: 0 }, NOW)).toBe('');
    expect(goalWaitWords({ count: 1, since: at('2027-01-03') }, NOW)).toBe('1 step waits for your yes, since 3 January.');
    expect(goalWaitWords({ count: 4, since: at('2026-12-30') }, NOW)).toBe('4 steps wait for your yes, the oldest since 30 December 2026.');
  });
  it('why a reading does not count, and what an automation did', () => {
    expect(goalUnreadWords({ at: at('2027-01-05'), state: 'incomplete', why: 'Not everything it counts could be read', by: 'recipe' }, NOW))
      .toBe('5 January: its number could not be read in full, so it does not count. Not everything it counts could be read.');
    const runs = (one: Partial<GoalAutomationStanding>) => goalWorkWords({ key: 'dish:dsh_remind', ...one }, NOW);
    expect(runs({})).toBe('No runs since it is in this goal.');
    expect(runs({ runs: { ended: 3, failed: 1, last_at: at('2027-01-04') } })).toBe('3 runs since it is in this goal, 1 failed, last 1d ago.');
    expect(runs({ cases: { open: 2 } })).toBe('2 open cases.');
    // Its runs are not counted, so none is claimed.
    expect(runs({ key: 'prompt:ps_1' })).toBe('');
  });
});

describe('Recued’s own work on it, in words', () => {
  const POINTER = { next: 'wait', then: 'See who has paid', waiting_for: 'Acme to answer', until: at('2027-01-08') } as const;
  it.each<[string, Partial<GoalWorkStanding>, string]>([
    ['nothing yet', {}, 'It has not worked on it yet.'],
    ['a turn runs', { state: 'working', pointer: POINTER }, 'It is working on it now.'],
    ['one starts', { state: 'next' }, 'It is about to work on it.'],
    ['one that failed is tried again later', { state: 'next', next_at: at('2027-01-05', '13:30') }, 'It goes on 5 January, 13:30.'],
    ['it waits', { pointer: POINTER }, 'It waits for: Acme to answer. Then: See who has paid. It looks again on 8 January, or sooner when something happens.'],
    ['⛔ its owner answered since, and its last turn\'s words may still ask for it', { pointer: { ...POINTER, waiting_for: 'your yes to the email to Acme' }, takes_up_by: at('2027-01-06', '08:00') },
      'You have answered something since its last turn. It takes that up when it works on this again, on 6 January at the latest.'],
    ['the owner paused it', { held_back: 'paused', pointer: POINTER }, 'You paused its work. Recued still watches its number and its automations.'],
    ['it failed too often', { held_back: 'failures' }, 'It stopped after three turns in a row that failed.'],
    ['its turns are used up', { held_back: 'quota' }, 'It used its 10 AI turns for today. It goes on tomorrow morning, or today if you let it.'],
    ['no AI', { held_back: 'model', model_issue: 'unavailable' }, 'No AI account it can use is set up, in Settings. Until then it cannot work.'],
  ])('%s', (_name, over, said) => { expect(goalOwnWorkWords(working(over), NOW)).toBe(said); });
  it('counts its AI turns, and how far past its quota it is when it keeps going', () => {
    expect(goalTurnsWords(WORK, working())).toBe('AI turns today: 3 of 10.');
    const keeps: GoalWork = { ...WORK, quota: { turns: 10, past: 'keep_going' } };
    expect(goalTurnsWords(keeps, working({ turns_today: 14 }))).toBe('AI turns today: 14, past its 10 a day.');
  });
});

describe('the picture', () => {
  const points = (html: string): number[][] => /points="([^"]*)"/u.exec(html)?.[1]!.split(' ').map((point) => point.split(',').map(Number)) ?? [];
  it('goes down to a target below, from the first day to the end of the last', () => {
    const html = renderGoalChart(page({ readings: [read('2027-01-01', 3_000), read('2027-01-16', 1_500), read('2027-01-31', 0)] }), NOW);
    const [first, middle, last] = points(html);
    expect(first![0]).toBe(0); expect(first![1]).toBeLessThan(middle![1]!); expect(middle![1]).toBeLessThan(last![1]!);
    expect(middle![0]).toBeGreaterThan(45); expect(middle![0]).toBeLessThan(55); expect(last![0]).toBeLessThan(100);
    // At the target: on its line.
    expect(html).toContain(`y1="${String(last![1])}" y2="${String(last![1])}"`);
    expect(html).toContain('aria-label="3,000 EUR on 1 January, 0 EUR on 31 January, 2,700 EUR at an even pace, the goal is 0 EUR by 31 January"');
  });
  it('its dotted line is where the server says an even pace is: level on the first day, at the target as the last one ends', () => {
    // 100 a day from the second day on, so 2,100 as the 11th begins (`goalStanding`): a reading of that is on the line.
    const html = renderGoalChart(page({ readings: [read('2027-01-01', 3_000), { ...read('2027-01-11', 2_100), at: at('2027-01-11', '00:00') }] }), NOW);
    const [, from, turn, end, to] = /goal-chart-pace" d="M0 ([\d.]+)H([\d.]+)L([\d.]+) ([\d.]+)"/u.exec(html)!.map(Number);
    const [x, y] = points(html)[1]!;
    expect(from! + (to! - from!) * (x! - turn!) / (end! - turn!)).toBeCloseTo(y!, 1); expect(end).toBe(100);
  });
  it('its dotted line goes to how near it can still come, where that is not all the way', () => {
    const standing = { ...page().standing, expected: 2_780, at_best: { value: 800, why: ['Bolt agreed to pay on 15 February.'] } };
    const html = renderGoalChart(page({ standing, readings: [read('2027-01-01', 3_000), read('2027-01-05', 800)] }), NOW);
    const [, , , , to] = /goal-chart-pace" d="M0 ([\d.]+)H([\d.]+)L([\d.]+) ([\d.]+)"/u.exec(html)!.map(Number);
    expect(to).toBe(points(html)[1]![1]); expect(html).not.toContain(`y1="${String(to)}"`);
    expect(html).toContain('2,780 EUR at an even pace to 800 EUR, the goal is 0 EUR by 31 January"');
  });
  it('a reading that failed is no point of it, and nothing is drawn without a complete one', () => {
    const failed: GoalReading = { at: at('2027-01-03'), state: 'failed', why: 'x', by: 'recipe' };
    expect(points(renderGoalChart(page({ readings: [read('2027-01-01', 3_000), failed, read('2027-01-05', 2_950)] }), NOW))).toHaveLength(2);
    expect(renderGoalChart(page({ readings: [failed] }), NOW)).toBe('');
    expect(renderGoalChart(page({ goal: goal({ number: YES_NO }) }), NOW)).toBe('');
  });
  it('says the latest number to the right of its point, where its line never runs, and never past the edge', () => {
    // The day it started: its line goes straight down. And late, where the label has to stay inside.
    for (const [day, value, room] of [['2027-01-01', 2_500, '10ch'], ['2027-01-30', 40, '7ch']] as const) {
      const html = renderGoalChart(page({ readings: [read('2027-01-01', 3_000), read(day, value)] }), NOW);
      const [, style] = /goal-chart-label--above" style="([^"]*)"/u.exec(html)!;
      expect(style).toMatch(new RegExp(`;inset-inline-start:min\\([\\d.]+% \\+ 10px,100% - ${room}\\)$`, 'u'));
    }
  });
  it('a number that is at its target from the start is drawn, not divided by nothing', () => {
    expect(renderGoalChart(page({ readings: [read('2027-01-01', 0), read('2027-01-05', 0)] }), NOW)).not.toMatch(/NaN|Infinity/u);
  });
});

describe('its page', () => {
  it('asks to be started, or for the number only the owner knows, saying since when it waits', () => {
    expect(renderGoalAsk(page(), NOW)).toBe('');
    expect(text(renderGoalAsk(page({ goal: goal({ state: 'draft' }) }), NOW))).toContain('Nothing is read or counted until you start it.');
    expect(renderGoalAsk(page({ goal: goal({ state: 'draft', number: OWN }) }), NOW)).toContain('name="value"');
    const due = renderGoalAsk(page({ goal: goal({ number: OWN }), answer_due: '2027-01-04' }), NOW);
    expect(due).toContain('data-due'); expect(text(due)).toContain('It has waited for your answer since 4 January.');
    expect(renderGoalAsk(page({ goal: goal({ number: YES_NO }) }), NOW)).toContain('name="say" value="1"');
  });
  it('offers no start once its last day has passed: the server starts none, so a later day comes first', () => {
    const over = (state: Goal['state'], days_left: number) => renderGoalAsk(page({ goal: goal({ state }), standing: { ...page().standing, days_left } }), NOW);
    expect(over('ended', 1)).toContain('data-goal-start');
    expect(over('ended', 0)).not.toContain('data-goal-start'); expect(over('ended', 0)).toContain('data-goal-do="edit"');
    expect(text(over('ended', 0))).toBe('Its last day has passed. Set a later one to start it again. Set a later day');
    expect(text(over('draft', 0))).toContain('Set a later one to start it. ');
  });
  it('⛔ one that counts from a first day is started again only once its owner says from when: neither is chosen for them', () => {
    const over = (again?: GoalPage['again'], now: { value: number; unit?: string } | null = { value: 41_000, unit: 'EUR' }) => renderGoalAsk(page({ goal: goal({ state: 'ended' }),
      standing: { kind: 'behind', days_left: 360, ...(now !== null ? { now: { ...now, at: NOW } } : {}) }, ...(again !== undefined ? { again } : {}) }), NOW);
    expect(text(over())).toBe('You can start it again, from its number as it is now. Start it again');
    const asks = over({ go_on_from: '2026-01-01', anew_from: '2027-01-01' });
    expect(text(asks)).toBe('You can start it again. From when should it count? Go on from 1 January 2026. It stays at 41,000 EUR. '
      + 'Count anew from 1 January 2027. What came before no longer counts. Start it again');
    expect(asks.match(/type="radio" name="count_from" value="[^"]*" required>/gu)).toEqual(['type="radio" name="count_from" value="" required>', 'type="radio" name="count_from" value="2027-01-01" required>']);
    // Of one year, without it; and a number that was never read stays at none.
    expect(text(over({ go_on_from: '2027-01-01', anew_from: '2027-01-05' }, null))).toContain('Go on from 1 January. Count anew from 5 January.');
    // At its target, there is nothing to go on for: it says what the start does, and sends that day.
    const anew = over({ anew_from: '2027-01-01' });
    expect(text(anew)).toBe('You can start it again. It is at its target already, so it counts anew, from 1 January. Start it again');
    expect(anew).toContain('<input type="hidden" name="count_from" value="2027-01-01">'); expect(anew).not.toContain('radio');
  });
  it('asks before it ends or deletes one, and offers no end to one that is not running', () => {
    expect(renderGoalHead(page({ goal: goal({ state: 'draft' }) }), { busy: false }, NOW)).not.toContain('"ask-end"');
    const asking = renderGoalHead(page(), { busy: false, asking: 'delete' }, NOW);
    expect(text(asking)).toContain('Its automations stay. This cannot be undone.'); expect(asking).not.toContain('"edit"');
  });
  it('says what is wrong with each automation, and where one that was deleted was', () => {
    const one = (over: Partial<GoalAutomationStanding>) => text(renderGoalAutomations(page({ automations: [{ key: 'dish:dsh_remind', name: 'Remind clients', on: true, stuck: [], ...over }] }), false, NOW));
    expect(one({})).toBe('Its automations Remind clients No runs since it is in this goal.');
    expect(one({ on: false })).toContain('Remind clients Off');
    expect(one({ failing: 'The mail server refused it.' })).toContain('Failing Its last runs failed: The mail server refused it.');
    expect(one({ stuck: ['Invoice 12'] })).toContain('Stuck Stuck: Invoice 12');
    expect(text(renderGoalAutomations(page(), false, NOW))).toContain('An automation that was deleted Deleted');
    expect(one({ also_serves: ['Nobody waits'] })).toContain('It also serves your goal “Nobody waits”.'); expect(one({ also_serves: ['A', 'B', 'C'] })).toContain('It also serves your goals “A”, “B” and “C”.');
  });
  it('⛔ one that the goal’s suggestion switched on is asked about once the goal is over: never before, nor one that is off, deleted or the owner’s own', () => {
    const over = { state: 'ended', ended_why: 'reached', ended_at: NOW } as const; const link = { ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, since: 0 } as const;
    const html = (of: Partial<Goal>, now: Partial<GoalAutomationStanding> = {}, flagged = true): string => renderGoalAutomations(page({ goal: goal({ automations: [{ ...link, ...(flagged ? { switched_on_by_goal: true as const } : {}) }], ...of }),
      automations: [{ key: 'dish:dsh_remind', name: 'Remind clients', on: true, stuck: [], ...now }] }), false, NOW);
    expect(text(html(over))).toContain('It was switched on for this goal, and still runs. Keep it on Switch it off');
    expect(html(over)).toContain('data-goal-do="off-automation" value="dish:dsh_remind"');
    for (const none of [html({}), html(over, { on: false }), html(over, {}, false), renderGoalAutomations(page({ goal: goal({ ...over, automations: [{ ...link, switched_on_by_goal: true }] }), automations: [] }), false, NOW)]) expect(none).not.toContain('-automation"');
  });
  it('names the recipe it reads, never its id, and why its last reading does not count', () => {
    expect(text(renderGoalNumber(page(), () => 'What clients owe', NOW))).toContain('From What clients owe , read every day, and again when something it counts changes in Recued.');
    const unnamed = text(renderGoalNumber(page({ unread: { at: at('2027-01-05'), state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' } }), () => undefined, NOW));
    expect(unnamed).toContain('From one of your recipes'); expect(unnamed).not.toContain('total-owed-by-date');
    expect(unnamed).toContain('its number could not be read. Its recipe did not finish.');
  });
  const RESULT = { result_id: 'res_1', title: 'Call list for 3 clients', text: '- **Acme**: 3 invoices\n- Bolt', at: at('2027-01-04', '14:05') };
  const shown = (over: Partial<GoalPage> = {}, view: Partial<Parameters<typeof renderGoalWork>[1]> = {}): string => renderGoalWork(page(over), { busy: false, ...view }, NOW);
  it('its own work: what it is at, what it reads, what it prepared and what it gave the owner to do', () => {
    const html = shown({ goal: goal({ work: WORK }), reads: ['Your mail', 'Invoice Book'], work: working({ results: [RESULT], chat_session_id: 'goal_goal_00001',
      acts: [{ act_id: 'a1', at: NOW, kind: 'task', text: 'Call Bolt', state: 'waiting', task_id: 'task:1' }, { act_id: 'a2', at: NOW, kind: 'task', text: 'Call Cove', state: 'done', task_id: 'task:2' },
        { act_id: 'a3', at: NOW, kind: 'ask', text: 'Email to Acme', state: 'waiting' }] }) });
    expect(text(html)).toBe('Recued’s own work It has not worked on it yet. AI turns today: 3 of 10. It reads by itself: Your mail, Invoice Book. See its turns in Chat Pause its work'
      + ' For you to do Call Bolt What it prepared Call list for 3 clients 4 January, 14:05 Acme : 3 invoices Bolt Copy Delete');
    expect(html).toContain('<strong>Acme</strong>'); expect(html).toContain('href="#chat/session/goal_goal_00001"'); expect(html).toContain('href="#data/task/task%3A1"');
    const task = (opens: GoalOpens): string => /<small>(.*?)<\/small>/u.exec(shown({ goal: goal({ work: WORK }), work: working({ acts: [{ act_id: 'a1', at: NOW, kind: 'task', text: 'Connect it', state: 'waiting', task_id: 'task:1', opens }] }) }))![1]!;
    expect(task({ kind: 'pack', slug: 'invoice-book', name: 'Invoice Book' })).toBe('<a href="#packs/invoice-book">Open Invoice Book</a>'); expect(task({ kind: 'connections', name: 'Connections' })).toBe('<a href="#connections">Open Connections</a>');
    expect(task({ kind: 'dish', dish_id: 'dsh_a', name: 'Remind clients' })).toContain('href="#automation/dishes/dsh_a"'); expect(task({ kind: 'prompt', schedule_id: 'ps_1', name: 'Who owes' })).toContain('href="#automation/schedules/prompt/ps_1"');
    // Asked first, and only of that one.
    expect(text(shown({ goal: goal({ work: WORK }), work: working({ results: [RESULT, { ...RESULT, result_id: 'res_2', title: 'Notes' }] }) }, { deleting: 'res_2' })))
      .toMatch(/Bolt Copy Delete Notes .* Bolt Delete it\? This cannot be undone\. Delete it Keep it$/u);
  });
  it('⛔ counts the packs it does not name, and says where all of them are named', () => {
    const says = (count: number): string => {
      const names = Array.from({ length: count }, (_, index) => `Pack ${String(index)}`); const uses = { kinds: ['mail', 'files'] as const, packs: names.map((_, index) => `recued-core.p${String(index)}`) };
      return /It reads by itself: .*?(?=<)/su.exec(shown({ goal: goal({ work: { ...WORK, uses } }), reads: ['Your mail', 'Your files', ...names, 'What its automations find'], work: working() }))![0];
    };
    const eight = 'Pack 0, Pack 1, Pack 2, Pack 3, Pack 4, Pack 5, Pack 6, Pack 7';
    expect(says(9)).toBe(`It reads by itself: Your mail, Your files, ${eight}, Pack 8, What its automations find.`);
    expect(says(40)).toBe(`It reads by itself: Your mail, Your files, ${eight}, 32 more packs, What its automations find. Edit names them all.`);
  });
  it('says which automations start its work with what they find', () => {
    const link = (id: string, wakes = true) => ({ ref: { kind: 'dish', dish_id: id }, counts: { kind: 'all' }, since: 0, ...(wakes ? { wakes: true as const } : {}) } as const);
    const standing = (id: string, name: string | undefined, over = {}) => ({ key: `dish:${id}`, on: true, stuck: [], ...(name !== undefined ? { name } : {}), ...over });
    const automations = [standing('a', 'Morning <search>'), standing('b', 'New clients'), standing('c', 'Support', { cases: { open: 1 } }), standing('d', undefined), standing('e', 'Not ticked')];
    const says = (...links: ReturnType<typeof link>[]): string => /It reads by itself: Your mail\.(.*?)<\/p>/su.exec(shown({ goal: goal({ work: WORK, automations: links }), reads: ['Your mail'], work: working(), automations }))![1]!.trim();
    expect(says(link('a'))).toBe('What “Morning &lt;search&gt;” finds starts its work.'); expect(says(link('a'), link('b'), link('c'), link('d'), link('e', false))).toBe('What “Morning &lt;search&gt;” and “New clients” find starts its work.');
    expect(says(link('c'), link('e', false))).toBe('');
  });
  it('⛔ opens the email a result rests on and no other page of the app, and is copied without its address', () => {
    const MAIL = '#data/mail/record/work/mail%3A0123456789abcdef0123456789abcdef';
    const kept = `Paid on Monday, says [her email of 3 January](${MAIL}). [Settings](#settings/ai)`;
    const html = shown({ goal: goal({ work: WORK }), work: working({ results: [{ ...RESULT, text: kept }] }) });
    expect(html).toContain(`<a href="${MAIL}"`); expect(text(html)).toContain('says her email of 3 January . Settings Copy');
    expect(html).not.toContain('#settings');
    expect(goalResultCopied(`${kept} See [prices](https://hall.example/prices).`)).toBe('Paid on Monday, says her email of 3 January. Settings See [prices](https://hall.example/prices).');
  });
  it('what it looked up on the web says so, its question as its name', () => {
    expect(text(shown({ goal: goal({ work: WORK }), work: working({ results: [{ ...RESULT, title: 'What does a hall in Seville cost?', text: '900 EUR (https://hall.example/prices).', web: true }] }) })))
      .toContain('What does a hall in Seville cost? Looked up on the web, 4 January, 14:05 900 EUR');
  });
  it('offers what the owner can do about it now: go on today, let it go on, or pause it', () => {
    const does = (held_back?: GoalWorkStanding['held_back']): string[] =>
      [...shown({ goal: goal({ work: WORK }), work: working(held_back === undefined ? {} : { held_back }) }).matchAll(/data-goal-do="([^"]+)"/gu)].map((one) => one[1]!);
    expect([does(), does('quota'), does('paused'), does('failures'), does('model')]).toEqual([['pause'], ['go-on', 'pause'], ['resume'], ['resume'], ['pause']]);
  });
  it('says what it would do before it starts, that one only watches, and keeps what it prepared once it is over', () => {
    expect(text(shown({ goal: goal({ state: 'draft', work: WORK }), reads: ['Your mail'] }))).toBe('Recued’s own work Once you start it, Recued works on it too: up to 10 AI turns a day, '
      + 'then it asks you whether to go on. It asks you before it sends or changes anything. It reads by itself: Your mail.');
    expect(text(shown())).toContain('None: it only watches this goal. With Edit you can let Recued work on it too.');
    const over = goal({ state: 'ended', ended_why: 'owner', ended_at: NOW });
    expect(shown({ goal: over })).toBe('');
    // Let work once, and only watching since: what it prepared stays.
    expect(text(shown({ goal: over, work: working({ results: [RESULT] }) }))).toMatch(/^Recued’s own work What it prepared Call list for 3 clients/u);
  });
  it('a turn’s line says why it started and what it left the next one', () => {
    expect(text(renderGoalTrail([{ entry_id: 'e1', at: NOW, kind: 'turn', text: 'It worked, and left 1 result.', turn: { why: ['started', 'check'], pointer: { next: 'wait', then: 'See who has paid' } } }], false, false, NOW)))
      .toContain('It worked, and left 1 result. It started because you started it; it was time to look again. Next: See who has paid.');
  });
  it('the owner’s and other people’s words are text, never markup', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const wrote = page({ goal: goal({ work: WORK }), reads: [bad], work: working({ pointer: { next: 'wait', then: bad, waiting_for: bad }, results: [{ ...RESULT, title: bad, text: `${bad}\n\n[pay](javascript:alert(1))` }],
      acts: [{ act_id: 'a1', at: NOW, kind: 'task', text: bad, state: 'waiting', task_id: 'task:1', opens: { kind: 'pack', slug: bad, name: bad } }] }) });
    expect(renderGoalWork(wrote, { busy: false }, NOW)).not.toMatch(/<img|javascript:/u);
    const hostile = page({ goal: goal({ words: bad, number: { ...OWN, question: bad }, automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, why: bad, since: 0 }] }),
      automations: [{ key: 'dish:dsh_remind', name: bad, on: true, stuck: [bad], failing: bad, stopped: bad, also_serves: [bad] }] });
    for (const html of [renderGoalHead(hostile, { busy: false }, NOW), renderGoalAsk(hostile, NOW), renderGoalNumber(page(), () => bad, NOW), renderGoalAutomations(hostile, false, NOW),
      renderGoalTrail([{ entry_id: 'e1', at: NOW, kind: 'number', text: bad }], false, false, NOW), renderGoalsOverview({ goals: [{ ...hostile, answer_due: '2027-01-04' }], error: bad }, NOW),
      renderGoalForm(goalFormState(hostile.goal), { was: hostile.goal, choices: { numbers: [], automations: [{ ref: { kind: 'dish', dish_id: 'dsh_x' }, name: bad, on: true }], packs: [{ pack: 'recued-core.x', name: bad, kind: 'app' }] }, error: bad }),
      renderGoalChart(page({ readings: [{ at: NOW, state: 'read', value: 1, unit: bad, by: 'recipe' }] }), NOW)]) {
      expect(html).not.toContain('<img'); expect(html).toContain('&lt;img');
    }
  });
});

describe('the list at the top of Automation', () => {
  it('has each that is not over with what waits, and folds those that are', () => {
    const html = renderGoalsOverview({ goals: [page({ waiting: { count: 2, since: at('2027-01-03') } }), page({ goal: goal({ goal_id: 'goal_00002', state: 'ended', ended_why: 'owner', ended_at: NOW }) })] }, NOW);
    expect(html.indexOf('goal_00001')).toBeLessThan(html.indexOf('<details')); expect(html.indexOf('goal_00002')).toBeGreaterThan(html.indexOf('<details'));
    expect(html).toContain('href="#automation/goals/goal_00001"');
    expect(text(html)).toContain('Behind It is at 2,950 EUR, and an even pace would be at 2,700 EUR today. 27 days left. 2 steps wait for your yes, the oldest since 3 January.');
    // 50 of its 3,000 are there; an even pace has 300 of them.
    expect(html).toContain('inline-size:1.7%'); expect(html).toContain('inset-inline-start:10%');
  });
  it('a number that went the other way shows none of the way, not less than none', () => {
    const worse = page({ standing: { ...page().standing, now: { value: 3_400, unit: 'EUR', at: NOW } } });
    expect(renderGoalsOverview({ goals: [worse] }, NOW)).toContain('inline-size:0%');
  });
  it('keeps what was read when a later read fails, and says what goals are when there is none', () => {
    const kept = text(renderGoalsOverview({ goals: [page()], error: 'Recued could not be reached.' }, NOW));
    expect(kept).toContain('Your goals could not be read. Recued could not be reached. Try again'); expect(kept).toContain('Everything owed is paid');
    expect(text(renderGoalsOverview({ goals: [] }, NOW))).toBe('Goals Set a goal Say what you want to reach, and by when. Recued follows its number, shows how your automations are getting you there, and can work on it in between.');
  });
  it('offers examples that open Chat until its owner has a goal, and only where Chat can be opened with one', () => {
    const shown = renderGoalsOverview({ goals: [], chat: true }, NOW);
    expect(text(shown)).toMatch(/in between\. Say it in Chat\. Try one of these: Get paid by a date Win new customers Get something finished by a date$/u);
    expect(shown).toContain('data-goal-example="Set a goal: everything customers owe me is paid by the end of February."');
    // Beside a suggestion it is the other way to start.
    const idea = { kind: 'quotes' as const, reason: '3 open quotes', words: 'Win more', number: { kind: 'recipe' as const, recipe_id: 'r', measure: 'm', config: {} }, target: { way: 'up' as const, value: 3 }, target_on: '2027-01-31' };
    expect(text(renderGoalsOverview({ goals: [], ideas: [idea], chat: true }, NOW))).toContain('Or say it in Chat. Try one of these:');
    const over = page({ goal: goal({ state: 'ended', ended_why: 'owner', ended_at: NOW }) });
    for (const none of [{ goals: [] }, { goals: [page()], chat: true }, { goals: [over], chat: true }, { chat: true }, { goals: [], chat: true, error: 'Recued could not be reached.' }]) {
      expect(renderGoalsOverview(none, NOW)).not.toContain('data-goal-example');
    }
  });
  it('an example names a month still to come, also on the last day of one and in the last month of a year', () => {
    const months = (now: number): string[] => goalExamples(now).map(({ words }) => / by the end of (\w+)\./u.exec(words)![1]!);
    expect(months(at('2027-01-31'))).toEqual(['February', 'April', 'March']);
    expect(months(at('2026-12-31'))).toEqual(['January', 'March', 'February']);
  });
});

describe('what only its owner knows', () => {
  it('⛔ is told to a goal Recued works on, and to no other: nothing would read it', () => {
    expect(text(renderGoalTell(page({ goal: goal({ work: WORK }) })))).toBe('Tell it something What only you know, such as an answer it waits for. Its next turn reads it. What it may read, you change with Edit. Tell it');
    // A pause keeps it for the turn after it.
    expect(renderGoalTell(page({ goal: goal({ work: WORK, paused: { at: NOW, by: 'owner' } }) }))).toContain('data-goal-tell');
    for (const none of [goal(), goal({ work: WORK, state: 'draft' }), goal({ work: WORK, state: 'ended', ended_at: NOW, ended_why: 'reached' })]) expect(renderGoalTell(page({ goal: none }))).toBe('');
  });
});

describe('the form', () => {
  const choices: GoalChoices = {
    numbers: [{ recipe_id: 'total-owed-by-date', name: 'What clients owe', measure: 'Still owed', takes_date: true, settings: [{ key: 'days', label: 'Days', type: 'number' }] }],
    automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, name: 'Remind clients', on: true, uses: { kinds: ['mail'], packs: ['recued-core.invoice-book', 'recued-core.hubspot'] } }],
    packs: [{ pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' }, { pack: 'recued-core.airtable', name: 'Airtable', kind: 'app' },
      { pack: 'recued-core.hubspot', name: 'HubSpot', kind: 'app', pick_account: true }],
    models: { default_source: 'automatic', slot_1: { model: 'model-1', provider: 'A provider', status: 'ready' }, free_pool: [], account_pool: [] },
  };
  it('gives back the goal it was opened with', () => {
    for (const was of [goal(), goal({ number: OWN, target: { value: 10, way: 'up' } }), goal({ number: YES_NO, target: { value: 1, way: 'up' } }),
      goal({ number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: { days: 30 } } }),
      goal({ work: WORK }), goal({ automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' }, since: 0, switched_on_by_goal: true }] }), goal({ work: { uses: { kinds: [], packs: ['recued-core.gone'] }, quota: { turns: 3, past: 'keep_going' }, model: 'account_pool' } })]) {
      const draft = parseGoalDraft(goalDraftOf(goalFormState(was), choices, was));
      const { words, number, target, target_on, work } = was;
      expect(draft).toEqual({ value: { words, number, target, target_on, automations: was.automations.map(({ since: _since, switched_on_by_goal: _flag, ...link }) => link), ...(work !== undefined ? { work } : {}) } });
    }
  });
  it('its own work reads what its number and automations work with until the owner ticks, and only what a goal can use', () => {
    const state = { ...goalFormState(undefined), works: true }; const uses = (over: Partial<typeof state>) => (goalDraftOf({ ...state, ...over }, choices, undefined) as { work: GoalWork }).work.uses;
    // An open goal reads everything but the web: nothing of it says where to look.
    expect(uses({})).toEqual({ kinds: ['mail', 'calendar', 'files', 'contacts'], packs: ['recued-core.airtable', 'recued-core.invoice-book'] });
    const helps = { automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' } }] } as const;
    // HubSpot has several accounts and no default: it cannot be used yet, though the automation works with it.
    expect(uses({ automations: [...helps.automations] })).toEqual({ kinds: ['mail'], packs: ['recued-core.invoice-book'] });
    expect(uses({ automations: [...helps.automations], uses: { kinds: ['calendar'], packs: [] } })).toEqual({ kinds: ['calendar'], packs: [] });
    const html = renderGoalForm({ ...state, automations: [...helps.automations] }, { choices });
    const ticked = [...html.matchAll(/name="uses" value="([^"]+)"( checked)?( disabled)?/gu)].map((one) => `${one[1]!}${one[2] ?? ''}${one[3] ?? ''}`);
    expect(ticked).toEqual(['mail checked', 'calendar', 'files', 'contacts', 'recued-core.invoice-book checked', 'recued-core.airtable', 'recued-core.hubspot disabled', 'web disabled']);
    expect(text(html)).toContain('HubSpot Choose its default account first'); expect(html).toContain('<a href="#packs/hubspot">');
  });
  it('⛔ says that it reads what its automations find, which may come from where it may not look itself', () => {
    const remind = { ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' } } as const; const finds = { ...choices, finds: true as const };
    const says = (automations: readonly GoalAutomationDraft[], from: GoalChoices): string => text(renderGoalForm({ ...goalFormState(undefined), works: true, automations: [...automations] }, { choices: from }));
    const BOTH = 'What you leave out, it does not open. But it reads what the automations above find, wherever they find it.'; const ALONE = 'What you leave out, it does not read.';
    expect(says([remind], finds)).toContain(BOTH);
    // None in it, one that Recued's AI works, one that was deleted, and a server from before goals read that.
    const [one] = choices.automations; const ai = { ...finds, automations: [{ ...one!, cases: ['support'] as const }] };
    for (const html of [says([], finds), says([remind], ai), says([{ ...remind, ref: { kind: 'dish', dish_id: 'dsh_gone' } }], finds), says([remind], choices)]) { expect(html).toContain(ALONE); expect(html).not.toContain(BOTH); }
  });
  it('⛔ lets what an automation finds start its work, one by one: only of a goal it works on, and never one that Recued\'s AI works', () => {
    const remind = { ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' } } as const; const search = { ref: { kind: 'prompt', schedule_id: 'ps_1' }, counts: { kind: 'all' }, wakes: true } as const;
    const [one] = choices.automations; const from = (over: Partial<GoalChoices> = {}): GoalChoices => ({ ...choices, finds: true, automations: [one!, { ref: search.ref, name: 'Morning <search>', on: true }], ...over });
    const state = { ...goalFormState(undefined), works: true, automations: [remind, search] as GoalAutomationDraft[] };
    const html = renderGoalForm(state, { choices: from() }); const box = /<fieldset class="goal-choice"><legend>Work on what these find<\/legend>.*?<\/fieldset>/su;
    expect([...box.exec(html)![0].matchAll(/name="finds" value="([^"]+)"( checked)?> ([^<]*)/gu)].map((each) => each.slice(1))).toEqual([['dish:dsh_remind', undefined, 'Remind clients'], ['prompt:ps_1', ' checked', 'Morning &lt;search&gt;']]);
    expect(text(box.exec(html)![0])).toContain('Each start is one AI turn, and it starts once an hour at most. So tick one that runs about once a day. Without a tick, Recued reads what it found the next time it works.');
    const saved = (over: Partial<typeof state>, with_: GoalChoices): unknown => (goalDraftOf({ ...state, ...over }, with_, undefined) as { automations: unknown }).automations;
    expect(saved({}, from())).toEqual([remind, search]);
    // Set to only watch, worked by Recued's AI since, deleted, or a server from before this: nothing is offered, and nothing of it is saved.
    const { wakes: _wakes, ...plain } = search; const ai = from({ automations: [one!, { ref: search.ref, name: 'Support', on: true, cases: ['support'] }] }); const { finds: _finds, ...before } = from();
    for (const [over, with_] of [[{ works: false }, from()], [{}, ai], [{}, from({ automations: [one!] })], [{}, before]] as const) {
      expect(saved(over, with_)).toEqual([remind, plain]); expect(renderGoalForm({ ...state, ...over }, { choices: with_ })).not.toMatch(/name="finds" value="prompt:ps_1"/u);
    }
    expect(renderGoalForm({ ...state, automations: [] }, { choices: from() })).not.toContain('Work on what these find');
  });
  it('the web is ticked only where something can search it, says how it is asked, and can always be unticked', () => {
    const state = { ...goalFormState(undefined), works: true }; const box = (html: string): string => /<label class="goal-tick"><input type="checkbox" name="uses" value="web".*?<\/label>/u.exec(html)![0];
    const none = box(renderGoalForm(state, { choices })); const some = box(renderGoalForm(state, { choices: { ...choices, web: true } }));
    expect(none).toContain(' disabled'); expect(none).toContain('<a href="#packs">Add a web search pack first</a>');
    expect(some).not.toMatch(/disabled|checked/u); expect(text(some)).toBe('The web One question at a time. The AI that looks it up is given only the question.');
    // Its pack is gone since: still ticked, and the owner can take it out.
    const kept = { ...state, uses: { kinds: ['web'], packs: [] } } as const; expect(box(renderGoalForm(kept, { choices }))).toMatch(/ checked>/u);
    expect(goalDraftOf(kept, choices, undefined)).toMatchObject({ work: { uses: { kinds: ['web'], packs: [] } } });
  });
  it('one that only watches says so, saves no work, and offers none of its settings', () => {
    const watches = renderGoalForm({ ...goalFormState(undefined), works: false }, { choices });
    expect(text(watches)).toContain('It reads the number, follows your automations and tells you where it stands, without AI.');
    expect(watches).not.toMatch(/name="(?:uses|turns|past|model)"/u);
    expect(goalDraftOf({ ...goalFormState(undefined), works: false }, choices, undefined)).not.toHaveProperty('work');
    expect(text(watches)).not.toContain('No AI is set up'); expect(text(renderGoalForm(goalFormState(undefined), { choices: { ...choices, models: { default_source: 'automatic', free_pool: [], account_pool: [] } } }))).toContain('No AI is set up yet');
  });
  it('offers the connected accounts only to an owner who has them there, and folds packs away past the first few', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ pack: `recued-core.pack-${String(index)}`, name: `Pack ${String(index)}`, kind: 'app' as const }));
    const works = { ...goalFormState(undefined), works: true };
    const html = renderGoalForm({ ...works, uses: { kinds: [], packs: ['recued-core.pack-8'] } }, { choices: { ...choices, packs: many } });
    expect(html).not.toContain('Connected pool'); expect(text(html)).toContain('Your other packs (3)');
    // Those it uses come first.
    expect(html.indexOf('recued-core.pack-8')).toBeLessThan(html.indexOf('data-goal-packs'));
    // ⛔ An open goal has them all ticked: what is folded away says how many of them are.
    const folded = (packs: readonly string[] | undefined): string | undefined => /<summary>(Your other packs[^<]*)</u.exec(renderGoalForm({ ...works, ...(packs === undefined ? {} : { uses: { kinds: [], packs } }) }, { choices: { ...choices, packs: many } }))?.[1];
    expect([folded(undefined), folded(many.slice(0, 7).map(({ pack }) => pack)), folded(many.slice(0, 6).map(({ pack }) => pack)), folded([])])
      .toEqual(['Your other packs (3, all ticked)', 'Your other packs (3, 1 ticked)', 'Your other packs (3)', 'Your other packs (3)']);
    const pool = { ...choices.models!, account_pool: [{ model: 'm', provider: 'p', status: 'ready' as const }] };
    expect(renderGoalForm(works, { choices: { ...choices, models: pool } })).toContain('Connected pool (uses your plans or credits)');
  });
  it('keeps a number whose recipe is gone, and refuses a form that says no target', () => {
    const was = goal();
    expect(parseGoalDraft(goalDraftOf(goalFormState(was), { numbers: [], automations: [], packs: [] }, was))).toMatchObject({ value: { number: was.number } });
    expect(parseGoalDraft(goalDraftOf({ ...goalFormState(was), target: ' ' }, choices, was))).toHaveProperty('error');
    expect(renderGoalForm(goalFormState(was), { was, choices: { numbers: [], automations: [], packs: [] } })).toContain('Still owed (not in your recipes now)');
  });
  it('asks for today’s number only when a running goal is measured another way', () => {
    const was = goal({ number: OWN, target: { value: 10, way: 'up' } }); const state = goalFormState(was);
    const asks = (over: Partial<typeof state>, of: Goal = was): boolean => !/data-goal-value hidden/u.test(renderGoalForm({ ...state, ...over }, { was: of, choices }));
    expect(asks({})).toBe(false); expect(asks({ words: 'Other words' })).toBe(false);
    expect(asks({ target: '12' })).toBe(true); expect(asks({ target_on: '2027-02-28' })).toBe(true);
    expect(asks({ target: '12' }, { ...was, state: 'draft' })).toBe(false);
  });
});
