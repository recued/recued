/** D-419 §5.12 — an automation's settings and times as its goal is told of them and as its owner reads them before a yes. */
import type { RecipeDefinition } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { cronWords, goalRunsText, goalSettingsNow, readGoalSettings, type GoalSettingsFrom } from '../goal-automation-words.js';

const TZ = 'Europe/Madrid';
const recipe = (variables: Record<string, unknown>, over: Record<string, unknown> = {}): RecipeDefinition => ({ recipe_id: 'r', version: 1, metadata: { name: 'R' }, variables, steps: [], ...over }) as unknown as RecipeDefinition;
const from: GoalSettingsFrom = { choicesOf: ({ collection }) => (collection === 'mail' ? [{ value: 'work', label: 'me@studio.example' }, { value: 'home', label: 'me@home.example' }] : []), timeZone: TZ };
/** A step makes a setting a mailbox: it sends from the one the setting names. */
const SENDS = { steps: [{ id: 'send', op: 'core.mail.send', args: { sender_mail_instance: '{{config.mailbox}}', instance: '{{config.mailbox}}', slug: '{{config.mailbox}}' } }] };
/** What one setting takes, and what it becomes from what a model gave. */
const set = (spec: unknown, raw: unknown, held: Record<string, unknown> = {}, key = 'it') => {
  const made = recipe({ [key]: spec }, SENDS); const out = readGoalSettings(made, goalSettingsNow(made, held, from), { [key]: raw }, from);
  return 'problem' in out ? out.problem : out.settings[key];
};
const now = (spec: unknown, held: Record<string, unknown> = {}, key = 'it') => goalSettingsNow(recipe({ [key]: spec }, SENDS), held, from)[0]!;

describe('when an automation runs, in words', () => {
  it.each([
    ['0 9 * * 1-5', 'on weekdays at 9:00 AM'], ['30 14 * * *', 'every day at 2:30 PM'], ['0 0 * * *', 'every day at 12:00 AM'], ['5 12 * * 1', 'on Mondays at 12:05 PM'],
    ['0 9 * * 1,3,5', 'on Mondays, Wednesdays and Fridays at 9:00 AM'], ['0 9 * * 0,6', 'on Saturdays and Sundays at 9:00 AM'], ['0 9 * * 7', 'on Sundays at 9:00 AM'], ['0 9 * * 0-6', 'every day at 9:00 AM'],
    ['0 9 1 * *', 'on the 1st of each month at 9:00 AM'], ['0 9 1,15,22 * *', 'on the 1st, 15th and 22nd of each month at 9:00 AM'], ['0 9 11,13 * *', 'on the 11th and 13th of each month at 9:00 AM'],
    ['0 9,17 * * *', 'every day at 9:00 AM and 5:00 PM'], ['0 * * * *', 'every hour'], ['*/15 * * * *', 'every 15 minutes'], ['0 */6 * * *', 'every 6 hours'],
    ['0 9-17 * * 1-5', 'every hour from 9:00 AM to 5:00 PM on weekdays'], ['*/30 * * * 6', 'every 30 minutes on Saturdays'],
  ])('%s: %s', (cron, words) => { expect(cronWords(cron)).toBe(words); });
  it('⛔ times nobody would read as they are have no words, so nobody is asked about them', () => {
    for (const odd of ['0 9 13 * 5', '0 9 * 6 *', '*/7 * * * *', '0 */5 * * *', '5-20 9 * * *', '0 9 L * *', '0 9 * * MON', '0 9 * *', 'every day', '0 25 * * *', '0 9 32 * *', '0 9 5-1 * *', '10,40 9 * * *']) expect(cronWords(odd), odd).toBeUndefined();
  });
  it('says what starts it by itself, with its settings, and its own times', () => {
    const paid = recipe({}, { event_triggers: [{ on: 'mail_fact.invoice' }] });
    expect(goalRunsText(null, {}, [], TZ)).toBe('Only when you run it.');
    expect(goalRunsText(null, {}, [{ cron: '0 9 * * 1' }, { cron: '0 9 * * 1' }, { at: Date.parse('2027-01-05T16:30:00Z') }], TZ)).toBe('Runs on Mondays at 9:00 AM and once, on 5 January 2027 at 5:30 PM.');
    expect(goalRunsText(recipe({}, { auto_run: { interval_ms: 3_600_000 } }), {}, [], TZ)).toMatch(/^Runs .*hour.*\.$/u);
    expect(goalRunsText(paid, {}, [{ cron: '0 9 * * 1' }], TZ)).toMatch(/^Starts when .+, and on Mondays at 9:00 AM\.$/u);
  });
});

describe('a setting of an automation', () => {
  it('is said by its label, with what it holds as its owner reads it, and what a goal may give it', () => {
    expect(now({ type: 'number', label: 'Days  overdue', default: 7 })).toEqual({ key: 'it', label: 'Days overdue', value: 7, shown: '7', takes: 'a number' });
    expect(now({ type: 'number', default: 7 }, { it: 14 })).toMatchObject({ value: 14, shown: '14' }); expect(now('', {}, 'reply_to')).toEqual({ key: 'reply_to', label: 'Reply to', value: '', takes: 'text' });
    expect(now({ type: 'boolean', default: false })).toMatchObject({ shown: 'No', takes: 'true or false' }); expect(now(true)).toMatchObject({ shown: 'Yes' });
    expect(now({ type: 'enum', options: ['Friendly', 'Firm'], default: 'Firm' })).toMatchObject({ shown: 'Firm', takes: 'one of: Friendly, Firm' });
    expect(now({ type: 'datetime' }, { it: '2027-01-05T16:30:00.000Z' })).toMatchObject({ shown: '5 January 2027 at 5:30 PM' });
    expect(now(['a', 'b'])).toMatchObject({ shown: 'a, b', takes: 'a list of texts' }); expect(now([1, 2])).toMatchObject({ takes: 'a list of numbers' });
    // A mailbox is named by its address, never by how it is kept.
    expect(now(null, { mailbox: 'home' }, 'mailbox')).toMatchObject({ shown: 'me@home.example', takes: 'one of: me@studio.example, me@home.example' });
  });

  it('that holds projects takes their ids, whatever its label says', () => {
    // Its owner chooses a project by its title, so the label no longer says that an id is kept.
    const reads = recipe({ project: { type: 'string', label: 'Project' }, projects: { type: 'array', label: 'Projects', default: [] } }, { steps: [
      { id: 'one', op: 'core.work-entity.get', args: { kind: 'project', id: '{{config.project}}' } },
      { id: 'each', foreach: '{{config.projects}}', op: 'core.work-entity.get', args: { kind: 'project', id: '{{item}}' } }] });
    const settings = goalSettingsNow(reads, {}, from);
    expect(settings.map(({ label, takes }) => [label, takes])).toEqual([['Project', 'the id of one of the user\'s projects'], ['Projects', 'a list of ids of the user\'s projects']]);
    expect(readGoalSettings(reads, settings, { project: 'p-1', projects: ['p-1', 'p-2'] }, from)).toEqual({ settings: { project: 'p-1', projects: ['p-1', 'p-2'] } });
    expect(readGoalSettings(reads, settings, { project: ' ' }, from)).toEqual({ problem: expect.stringContaining('“Project” (project) takes the id of one of the user\'s projects.') });
    // Where the projects are known, it is kept by the project's own id and said by its title, and one that is not there is refused.
    const known: GoalSettingsFrom = { ...from, projectOf: (id) => ({ 'long:p-1': { id: 'p-1', title: 'Summer  fair' }, 'p-1': { id: 'p-1', title: 'Summer  fair' }, 'p-2': { id: 'p-2', title: 'Kitchen  refit', from: 'Projects from acme' } })[id] };
    expect(readGoalSettings(reads, settings, { project: ' long:p-1 ', projects: ['long:p-1', 'p-2'] }, known)).toEqual({ settings: { project: 'p-1', projects: ['p-1', 'p-2'] } });
    expect(readGoalSettings(reads, settings, { projects: ['p-1', 'gone'] }, known)).toEqual({ problem: expect.stringContaining('takes a list of ids of the user\'s projects.') });
    const held = goalSettingsNow(reads, { project: 'p-1', projects: ['p-1', 'p-2', 'gone'] }, known); expect(held.map(({ shown }) => shown)).toEqual(['Summer fair', 'Summer fair, Kitchen refit · Projects from acme, gone']);
    // ⛔ Somebody else gave that one its title: the goal's AI and its trail are told where it is from, never its title.
    expect(held.map(({ told }) => told)).toEqual([undefined, 'Summer fair, one of “Projects from acme” (…p-2), gone']);
    expect(readGoalSettings(reads, held, { project: 'long:p-1' }, known)).toEqual({ settings: {} });
  });

  it('is kept as the automation keeps it, whatever a model wrote it as', () => {
    expect([set({ type: 'number', default: 7 }, '14'), set({ type: 'boolean', default: false }, 'yes'), set({ type: 'enum', options: ['Friendly', 'Firm'], default: 'Firm' }, 'friendly')]).toEqual([14, true, 'Friendly']);
    expect([set(null, 'ME@home.example', {}, 'mailbox'), set({ type: 'date' }, '2027-02-01'), set({ type: 'datetime' }, '2027-02-01T09:00')]).toEqual(['home', '2027-02-01', '2027-02-01T08:00:00.000Z']);
    expect([set(['a'], 'b, c'), set([1], ['2', 3]), set({ type: 'url' }, 'https://studio.example/pay')]).toEqual([['b', 'c'], [2, 3], 'https://studio.example/pay']);
    // What it holds already is no change.
    expect(set({ type: 'number', default: 7 }, 7)).toBeUndefined(); expect(set({ type: 'number', default: 7 }, 7, { it: 14 })).toBe(7);
  });

  it('⛔ that does not fit, or that its owner could not read, is told what fits', () => {
    expect(set({ type: 'number', label: 'Days', default: 7 }, 'soon')).toBe('“Days” (it) takes a number. Give a real value, in up to 2000 characters.');
    expect(set({ type: 'enum', options: ['Friendly', 'Firm'] }, 'Rude')).toContain('takes one of: Friendly, Firm.'); expect(set(null, 'boss@studio.example', {}, 'mailbox')).toContain('takes one of: me@studio.example, me@home.example.');
    for (const [spec, raw] of [['', '{{shared.anything}}'], ['', ' '], ['', 'x'.repeat(2_001)], [{ type: 'url' }, 'javascript:alert(1)'], [{ type: 'date' }, '1 February'], [{ type: 'date' }, '2027-02-30'],
      [{ type: 'datetime' }, 'tomorrow'], [['a'], []], [['a'], Array.from({ length: 51 }, () => 'a')], [[1], ['x']], [{ type: 'boolean' }, 'maybe']] as const) expect(set(spec, raw), JSON.stringify([spec, raw]).slice(0, 80)).toContain('Give a real value');
    const made = recipe({ days: 7, note: { type: 'text', label: 'Your note' }, api_key: '' });
    expect(readGoalSettings(made, goalSettingsNow(made, {}, from), { tone: 'x' }, from)).toEqual({ problem: 'It has no setting “tone”. You can set: days, note.' });
    expect(readGoalSettings(made, goalSettingsNow(made, {}, from), { 'your note': 'Hello' }, from)).toEqual({ settings: { note: 'Hello' } });
    expect(readGoalSettings(recipe({}), [], { tone: 'x' }, from)).toEqual({ problem: 'It has no setting “tone”. It has none you can set.' });
  });

  it('⛔ a secret, a file, a record, an account, or a kind nobody here knows, stays with its owner', () => {
    for (const [key, spec] of [['api_key', ''], ['client_secret', { type: 'string' }], ['it', { type: 'file' }], ['it', { type: 'connection', connection_kind: 'api' }], ['it', { type: 'something_new' }],
      ['it', { type: 'enum' }], ['it', { type: 'record' }], ['it', { a: 1 }], ['it', [{ a: 1 }]]] as const) {
      expect(now(spec, { [key]: 'sk-live-1' }, key), `${key} ${JSON.stringify(spec)}`).not.toHaveProperty('takes');
      expect(set(spec, 'mine', {}, key), `${key} ${JSON.stringify(spec)}`).toMatch(/^Only the user sets “/u);
    }
    // With no mailbox here, there is none to choose.
    const none: GoalSettingsFrom = { ...from, choicesOf: () => [] }; expect(goalSettingsNow(recipe({ mailbox: null }, SENDS), {}, none)[0]).toEqual({ key: 'mailbox', label: 'Mailbox', value: null, lacks: 'a mailbox it can send from' });
    // And what it holds is not said either.
    expect(now('', { api_key: 'sk-live-1' }, 'api_key').shown).toBe('as you set it');
  });
});
