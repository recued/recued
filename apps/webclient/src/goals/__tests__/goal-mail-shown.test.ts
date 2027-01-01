/** D-444 §4.2 — the emails of one kind on a goal's form and page: what is chosen and what comes of it. What the page does
 *  with it is `e2e/goals.spec.ts`; the numbers are the server's. */
import { describe, expect, it } from 'vitest';

import { parseGoalDraft, type Goal, type GoalChoices, type GoalMailNumber, type GoalPage, type GoalWork, type MailFactTypeSpec } from '@recued/contracts';

import { goalDraftOf, goalFormState, goalMailWrong, renderGoalForm, type GoalFormState } from '../goal-form.js';
import { goalMailCount, goalMailPick, goalMailPicked } from '../goal-mail-form.js';
import { renderGoalNumber, renderGoalTrail, renderGoalWork } from '../goal-page-parts.js';

const at = (day: string, time = '09:00'): number => new Date(`${day}T${time}:00`).getTime();
const NOW = at('2027-01-05');
const QUOTES: MailFactTypeSpec = {
  id: 'custom_quotes', name: 'Quote answers', description: 'What clients say of our quotes.', states: [], notices: [], identity: [['quote_no']],
  variables: [{ name: 'quote_no', kind: 'id', required: true, description: '' }, { name: 'answer', kind: 'enum', values: ['yes', 'not_now'], required: true, description: '' },
    { name: 'total', kind: 'money', required: false, description: '' }, { name: 'seats', kind: 'number', required: false, description: '' }, { name: 'due_on', kind: 'date', required: false, description: '' }],
};
const reads = (active: boolean) => [{ template_id: 'mtpl_1', name: 'Answers', type: 'custom_quotes' as const, active }];
const choices: GoalChoices = { numbers: [], automations: [], packs: [], mail: { types: [QUOTES], templates: reads(true) } };
/** A server from before it knew of any. */
const { mail: _mail, ...before } = choices;
const YES: GoalMailNumber = { kind: 'mail', type: 'custom_quotes', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: '2027-01-01' };
const WORK: GoalWork = { uses: { kinds: ['mail'], packs: [] }, quota: { turns: 10, past: 'ask' } };
const goal = (over: Partial<Goal> = {}): Goal => ({
  goal_id: 'goal_00001', words: 'Ten clients say yes', state: 'running', revision: 2, created_at: at('2027-01-01'), updated_at: at('2027-01-01'),
  number: YES, target: { value: 10, way: 'up' }, target_on: '2027-01-31', automations: [], ...over,
});
const text = (html: string): string => html.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim();
const counts = (pick: Partial<GoalFormState['mail']>, over: Partial<GoalFormState> = {}): GoalFormState => ({
  ...goalFormState(undefined), by: 'mail', words: 'Ten clients say yes', target: '10', target_on: '2027-01-31', mail: { ...goalMailCount(), type: 'custom_quotes', since: '2027-01-01', ...pick }, ...over });
const made = (state: GoalFormState, was?: Goal, from = choices) => parseGoalDraft(goalDraftOf(state, from, was));
/** Each field by its name, with what is chosen or typed in it. */
const fields = (html: string): Record<string, string> => Object.fromEntries([
  ...[...html.matchAll(/<select name="((?:mail|wake):[^"]+)"[^>]*>(.*?)<\/select>/gsu)].map((one) => [one[1]!, /<option value="([^"]*)" selected/u.exec(one[2]!)?.[1] ?? '?']),
  ...[...html.matchAll(/<input name="((?:mail|wake):[^"]+)"[^>]*? value="([^"]*)"/gu)].map((one) => [one[1]!, one[2]!]),
]);

describe('the emails its number counts, on the form', () => {
  it('gives back the goal it was opened with', () => {
    for (const was of [goal(), goal({ number: { ...YES, where: { complete: true }, measure: 'Quote answers (every required value read)' } }), goal({ number: { kind: 'mail', type: 'purchase', measure: 'Purchase, total', add_up: { variable: 'total', currency: 'EUR' }, since: '2027-01-01' } }),
      goal({ work: { ...WORK, wakes_on: [{ type: 'custom_quotes', where: { seats: 3 } }, { type: 'purchase' }] } })]) {
      const { words, number, target, target_on, automations, work } = was;
      const state = goalFormState(was);
      expect(made(state, was)).toEqual({ value: { words, number, target, target_on, automations, ...(work !== undefined ? { work } : {}) } });
      expect(goalMailWrong(state, choices, was)).toBeUndefined();
      // The same is made of what the fields say, not only kept.
      expect(made(state, undefined)).toEqual(made(state, was));
    }
  });
  it('⛔ chooses nothing for its owner: which kind, and which of them', () => {
    const none = renderGoalForm({ ...goalFormState(undefined), by: 'mail' }, { choices });
    expect(fields(none)).toEqual({ 'mail:type': '' }); expect(none).not.toContain('data-goal-form-do="try"');
    const kind = renderGoalForm(counts({}), { choices });
    expect(fields(kind)).toEqual({ 'mail:type': 'custom_quotes', 'mail:variable': '', 'mail:add_up': '', 'mail:since': '2027-01-01' });
    expect(goalMailWrong(counts({}), choices, undefined)).toBe('Choose which of these emails you mean.');
    expect(goalMailWrong(counts({ type: '' }), choices, undefined)).toBe('Choose a kind of email.');
    expect(text(kind)).toContain('Choose when Always: any such email Quote no Answer Seats Due on Every required value was read');
  });
  it('says what the kind is, and that nothing would be counted while no template reads it', () => {
    expect(text(renderGoalForm(counts({}), { choices }))).toContain('What clients say of our quotes.');
    const off = { ...choices, mail: { types: [QUOTES], templates: reads(false) } };
    expect(text(renderGoalForm(counts({}), { choices: off }))).toContain('No template reads this kind now, so nothing would be counted. Add or switch on a template first.');
    expect(text(renderGoalForm(counts({ type: 'purchase' }), { choices: off }))).not.toContain('No template reads');
  });
  it('counts how many there are, any such email or those that say it, as the emails are read', () => {
    expect(made(counts({ variable: '*' }))).toMatchObject({ value: { number: { kind: 'mail', type: 'custom_quotes', measure: 'Quote answers', since: '2027-01-01' } } });
    expect((made(counts({ variable: '*' })) as { value: Goal }).value.number).not.toHaveProperty('where');
    expect(made(counts({ variable: 'answer', value: 'not_now' }))).toMatchObject({ value: { number: { where: { answer: 'not_now' }, measure: 'Quote answers (answer: not now)' } } });
    expect(made(counts({ variable: 'complete', value: 'false' }))).toMatchObject({ value: { number: { where: { complete: false } } } });
    // What is typed is kept as it is read from an email: a number as one, an id without its mark.
    expect(made(counts({ variable: 'seats', value: ' 12 ' }))).toMatchObject({ value: { number: { where: { seats: 12 } } } });
    expect(made(counts({ variable: 'quote_no', value: '#Q-7' }))).toMatchObject({ value: { number: { where: { quote_no: 'Q-7' } } } });
    expect(goalMailWrong(counts({ variable: 'seats', value: 'twelve' }), choices, undefined)).toBe('Seats must be a number.');
  });
  it('adds one value of theirs up, money in one currency', () => {
    const html = renderGoalForm(counts({ variable: '*', add_up: 'total', currency: 'eur' }), { choices });
    expect(fields(html)).toMatchObject({ 'mail:add_up': 'total', 'mail:currency': 'eur' }); expect(text(html)).toContain('How many there are Total, added up Seats, added up');
    expect(made(counts({ variable: '*', add_up: 'total', currency: ' eur ' }))).toMatchObject({ value: { number: { add_up: { variable: 'total', currency: 'EUR' }, measure: 'Quote answers, total' } } });
    expect(goalMailWrong(counts({ variable: '*', add_up: 'total' }), choices, undefined)).toBe('Say which currency to add up, such as EUR.');
    // Seats are no money, whatever was typed before.
    expect(fields(renderGoalForm(counts({ variable: '*', add_up: 'seats' }), { choices }))).not.toHaveProperty('mail:currency');
    expect((made(counts({ variable: '*', add_up: 'seats', currency: 'EUR' })) as { value: { number: GoalMailNumber } }).value.number.add_up).toEqual({ variable: 'seats' });
  });
  it('another kind, or another value, begins anew: nothing chosen before is kept out of sight', () => {
    const full = counts({ variable: 'answer', value: 'yes', add_up: 'total', currency: 'EUR' }).mail;
    expect(goalMailPicked(full, 'type', 'purchase')).toEqual({ type: 'purchase', variable: '', value: '', add_up: '', currency: '', since: '2027-01-01' });
    expect(goalMailPicked(full, 'variable', 'seats')).toEqual({ ...full, variable: 'seats', value: '' });
    expect(goalMailPicked(full, 'value', 'not_now')).toEqual({ ...full, value: 'not_now' });
  });
  it('⛔ keeps a kind that is gone until another is chosen, and says so', () => {
    const gone = { ...choices, mail: { types: [], templates: [] } }; const was = goal({ work: { ...WORK, wakes_on: [{ type: 'custom_quotes' }] } });
    const state = goalFormState(was); const html = renderGoalForm(state, { was, choices: gone });
    expect(text(html)).toContain('A kind that is not here any more'); expect(fields(html)).toEqual({ 'mail:type': 'custom_quotes', 'wake:0:type': 'custom_quotes' });
    expect(made(state, was, gone)).toMatchObject({ value: { number: YES, work: { wakes_on: [{ type: 'custom_quotes' }] } } });
    // So does a value of it, and a server that cannot say which kinds there are.
    const less = { ...choices, mail: { types: [{ ...QUOTES, variables: [] }], templates: [] } };
    expect(text(renderGoalForm(state, { was, choices: less }))).toContain('Answer (not read any more)'); expect(made(state, was, less)).toMatchObject({ value: { number: YES } });
    expect(made(state, was, before)).toMatchObject({ value: { number: YES, work: { wakes_on: [{ type: 'custom_quotes' }] } } });
  });
  it('is not offered by a server that knows no kinds', () => {
    const html = renderGoalForm({ ...goalFormState(undefined), works: true }, { choices: before });
    expect(html).not.toContain('value="mail"> Recued counts'); expect(text(html)).not.toContain('emails'); expect(html).not.toContain('add-wake');
    expect(text(renderGoalForm(goalFormState(undefined), { choices }))).toContain('Recued counts emails'); expect(goalDraftOf({ ...goalFormState(undefined), works: true }, before, undefined)).not.toHaveProperty('work.wakes_on');
  });
});

describe('the emails that wake it, on the form', () => {
  const wakes = (over: Partial<GoalFormState> = {}): GoalFormState => counts({ variable: '*' }, { works: true, wakes: [{ ...goalMailPick(), type: 'custom_quotes', variable: 'answer', value: 'yes' }], ...over });
  it('are for a goal that Recued works on and that may read the owner\'s mail', () => {
    // A goal that counts emails reads them, until its owner says otherwise.
    expect(made(wakes())).toMatchObject({ value: { work: { uses: { kinds: ['mail'] }, wakes_on: [{ type: 'custom_quotes', where: { answer: 'yes' } }] } } });
    const may_not = wakes({ uses: { kinds: ['calendar'], packs: [] } }); const html = renderGoalForm(may_not, { choices });
    expect(made(may_not)).toMatchObject({ value: { work: { uses: { kinds: ['calendar'] } } } }); expect(goalDraftOf(may_not, choices, undefined)).not.toHaveProperty('work.wakes_on');
    expect(fields(html)).not.toHaveProperty('wake:0:type'); expect(text(html)).toContain('Let it read your mail, and an email can start its work too. Until then, those you chose do not.');
    expect(renderGoalForm(wakes({ works: false }), { choices })).not.toMatch(/wake:|add-wake/u); expect(goalDraftOf(wakes({ works: false }), choices, undefined)).not.toHaveProperty('work');
  });
  it('⛔ one that is not finished is said, never left out', () => {
    expect(goalMailWrong(wakes({ wakes: [{ type: 'custom_quotes', variable: '', value: '' }] }), choices, undefined)).toBe('Choose which of these emails you mean.');
    expect(goalMailWrong(wakes({ wakes: [goalMailPick()] }), choices, undefined)).toBe('Choose a kind of email.');
    // What the goal does not do needs no choice.
    expect(goalMailWrong(wakes({ wakes: [goalMailPick()], works: false }), choices, undefined)).toBeUndefined();
    expect(goalMailWrong(wakes({ wakes: [goalMailPick()], by: 'owner', uses: { kinds: [], packs: [] } }), choices, undefined)).toBeUndefined();
  });
  it('are up to five, each taken out by its name', () => {
    const html = renderGoalForm(wakes(), { choices });
    expect(html).toContain('aria-label="Take out Quote answers"'); expect(text(html)).toContain('Add another kind'); expect(text(html)).toContain('Each start is one of its AI turns.');
    expect(text(renderGoalForm(wakes({ wakes: [] }), { choices }))).toContain('Choose a kind of email');
    const five = Array.from({ length: 5 }, () => goalMailPick()); expect(renderGoalForm(wakes({ wakes: five }), { choices })).not.toContain('add-wake');
  });
});

describe('the emails on its page', () => {
  const page = (over: Partial<GoalPage> = {}): GoalPage => ({
    goal: goal(), standing: { kind: 'on_track', now: { value: 2, at: NOW }, from: { value: 0, at: at('2027-01-01') }, expected: 1, days_left: 27 },
    waiting: { count: 0 }, automations: [], waits: [], readings: [], trail: [], moments: 0, ...over,
  });
  const shown = (over: Partial<GoalPage> = {}): string => renderGoalNumber(page(over), () => undefined, NOW);
  it('says where its number is from, and leads to what was read from each', () => {
    const html = shown(); expect(text(html)).toContain('Counted from the emails others sent you, from 1 January, and again as each is read. Data → Mail facts shows how each was read.');
    expect(html).toContain('href="#data/mail_fact"'); expect(html).not.toContain('What it counts'); expect(text(html)).not.toContain('recipes');
    expect(text(shown({ goal: goal({ state: 'draft' }) }))).toContain('from 1 January. Data');
  });
  it('lists what it counts, and what still counts though its emails were deleted', () => {
    const counted = { total: 120, latest: [{ at: at('2027-01-04', '10:30'), amount: 250, thing_id: 'mthg_"1' }, { at: at('2027-01-02', '08:00'), amount: 90.5 }] };
    const html = shown({ counted, standing: { ...page().standing, now: { value: 340.5, unit: 'EUR', at: NOW } } });
    expect(text(html)).toContain('What it counts (120) 4 January, 10:30 250 EUR See what was read 2 January, 08:00 90.50 EUR Its emails were deleted. It still counts. The newest 2 are listed.');
    expect(html).toMatch(/href="#data\/mail_fact\/thing\/mthg_%221"/u); expect(html).toContain('aria-label="See what was read, 250 EUR, 4 January, 10:30"');
    // With no amount, the day says which.
    expect(shown({ counted: { total: 1, latest: [{ at: at('2027-01-04', '10:30'), thing_id: 'mthg_1' }] } })).toContain('aria-label="See what was read, 4 January, 10:30"');
  });
  it('says which emails start its work, and in what happened leads to the one that came', () => {
    const work = goal({ work: { ...WORK, wakes_on: [{ type: 'custom_quotes' }] } });
    expect(text(renderGoalWork(page({ goal: work, reads: ['Your mail'], wakes: ['Quote answers (answer: yes)', 'Purchase'] }), { busy: false }, NOW))).toContain('It reads by itself: Your mail. An email can start its work: Quote answers (answer: yes); Purchase.');
    expect(text(renderGoalWork(page({ goal: goal({ work: WORK }), reads: ['Your mail'] }), { busy: false }, NOW))).not.toContain('can start its work');
    const line = { entry_id: 'e1', at: at('2027-01-04', '10:30'), kind: 'email' as const, text: 'An email came in: “Quote <answers>”.' };
    const html = renderGoalTrail([{ ...line, email: { slug: 'work', record_id: 'a', thing_id: 'mthg_1' } }, { ...line, entry_id: 'e2' }], false, false, NOW);
    expect(html.match(/#data\/mail_fact\/thing\/mthg_1/gu)).toHaveLength(1); expect(html).toContain('“Quote &lt;answers&gt;”'); expect(html).toContain('aria-label="See what was read, 4 January, 10:30"');
  });
});
