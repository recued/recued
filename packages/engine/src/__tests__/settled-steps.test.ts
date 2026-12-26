/** D-402 ruling 19 — the steps a run's settings alone decide, worked out before the run. The question before a run shows
 *  their values as what goes out, so each must be exactly what the run then has, or be left to the run. */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RecipeDefinition } from '@recued/contracts';

import { settleSteps, stepsLeftOut } from '../settled-steps.js';
import { calls, CONFIG, recipeOf, run, stores, type Step } from './helpers/settled-steps-run.js';

const settle = (steps: readonly Step[], context?: Record<string, unknown>) => settleSteps(recipeOf(steps), stores(CONFIG, context));

/** One step per transform on the list, on settings that make it do something. */
const EACH: ReadonlyArray<readonly [Step, unknown]> = [
  [{ id: 'trim', transform: 'trim', input: '{{config.title}}' }, 'Water bill, March'],
  [{ id: 'lowercase', transform: 'lowercase', input: '{{step.trim}}' }, 'water bill, march'],
  [{ id: 'uppercase', transform: 'uppercase', input: '{{step.trim}}' }, 'WATER BILL, MARCH'],
  [{ id: 'split', transform: 'split', input: '{{step.trim}}', delimiter: ', ' }, ['Water bill', 'March']],
  [{ id: 'join', transform: 'join', array: '{{config.to}}', separator: '; ' }, 'dana@example.com; kim@example.com'],
  [{ id: 'concat', transform: 'concat', values: ['{{step.trim}}', '!'] }, 'Water bill, March!'],
  [{ id: 'replace', transform: 'replace', input: '{{step.trim}}', pattern: 'March', replacement: 'April' }, 'Water bill, April'],
  [{ id: 'template', transform: 'template', template: 'Re: {{step.trim}} ({{config.count}})' }, 'Re: Water bill, March (2)'],
  [{ id: 'truncate', transform: 'truncate', input: '{{step.trim}}', max_length: 5, suffix: '' }, 'Water'],
  [{ id: 'string_length', transform: 'string_length', input: '{{step.trim}}' }, 17],
  [{ id: 'sha256', transform: 'sha256', input: '{{config.file}}' }, createHash('sha256').update('file:1').digest('hex')],
  [{ id: 'default', transform: 'default', value: '{{config.blank}}', fallback: 'No title' }, 'No title'],
  [{ id: 'defaults', transform: 'defaults', fields: { subject: { value: '{{config.blank}}', fallback: 'None' }, kept: { value: '{{config.count}}', fallback: 9 } } }, { subject: 'None', kept: 2 }],
  [{ id: 'coalesce', transform: 'coalesce', values: ['{{config.missing}}', '{{config.title}}'] }, '  Water bill, March '],
  [{ id: 'compare', transform: 'compare', left: '{{config.count}}', operator: 'greater', right: 1 }, true],
  [{ id: 'ternary', transform: 'ternary', if: '{{step.compare}}', then: '{{config.file}}', else: 'none' }, 'file:1'],
  [{ id: 'switch', transform: 'switch', input: '{{config.count}}', cases: { 2: 'two' }, default: 'many' }, 'two'],
  [{ id: 'not', transform: 'not', input: '{{config.off}}' }, true],
  [{ id: 'all', transform: 'all', conditions: ['{{config.count}} equal 2', '{{step.subject}} equal None'] }, true],
  [{ id: 'any', transform: 'any', conditions: ['{{config.off}} equal true', '{{config.blank}} is_not_empty'] }, false],
  [{ id: 'count', transform: 'count', input: '{{config.to}}' }, 2],
  [{ id: 'pluralize', transform: 'pluralize', count: '{{step.count}}', one: 'one person', many: '{{step.count}} people' }, '2 people'],
  [{ id: 'to_number', transform: 'to_number', input: '{{config.count}}' }, 2],
  [{ id: 'math', transform: 'math', expression: '{{config.count}} * 3 + 1' }, 7],
  [{ id: 'pick', transform: 'pick', source: '{{step.defaults}}', fields: ['kept'] }, { kept: 2 }],
  [{ id: 'omit', transform: 'omit', source: '{{step.defaults}}', fields: ['kept'] }, { subject: 'None' }],
  [{ id: 'merge', transform: 'merge', sources: ['{{step.defaults}}', { more: '{{step.trim}}' }] }, { subject: 'None', kept: 2, more: 'Water bill, March' }],
  [{ id: 'set', transform: 'set', source: '{{step.defaults}}', field: 'kept', value: '{{step.trim}}' }, { subject: 'None', kept: 'Water bill, March' }],
  // Skipped: what reads it has nothing, as in the run.
  [{ id: 'skipped', transform: 'trim', input: '{{config.title}}', skip_when: '{{config.blank}} is_empty' }, null],
  [{ id: 'after_skipped', transform: 'template', template: 'Hi{{step.skipped}}' }, 'Hi'],
  // A run nothing started has no arriving file, so the one chosen is it.
  [{ id: 'arrived', transform: 'compare', left: '{{context.event.payload.platform}}', operator: 'equal', right: 'file' }, false],
  [{ id: 'chosen', transform: 'ternary', if: '{{step.arrived}}', then: '{{context.event.payload.record_id}}', else: '{{config.file}}' }, 'file:1'],
];

describe('D-402 ruling 19 — a step the settings alone decide has the run\'s value before the run', () => {
  it('each transform on the list, a skipped step, and a choice between what arrived and what was chosen', async () => {
    const steps = EACH.map(([step]) => step);
    const { values, ends_at } = settle(steps);
    const real = await run(recipeOf(steps));
    expect(ends_at).toBeUndefined();
    for (const [step, expected] of EACH) {
      expect(Object.hasOwn(values, step.id), step.id).toBe(true);
      expect(values[step.id], step.id).toEqual(real.values[step.id]);
      expect(values[step.id], step.id).toEqual(expected);
    }
  });

  it.each<{ readonly what: string; readonly step: Step; readonly context?: Record<string, unknown> }>([
    { what: 'a day by the clock', step: { id: 'x', transform: 'date_period', period: 'today' } },
    { what: 'a date in a time zone', step: { id: 'x', transform: 'date_format', input: '{{config.count}}', format: 'HH:mm' } },
    { what: 'how long ago, in words', step: { id: 'x', transform: 'template', template: 'Due {{config.count:relative}}' } },
    { what: 'a loop', step: { id: 'x', transform: 'trim', foreach: '{{config.to}}', input: '{{item}}' } },
    { what: 'a stored email', step: { id: 'x', transform: 'trim', input: '{{data.mail.1.subject}}' } },
    { what: 'the run before this one', step: { id: 'x', transform: 'default', value: '{{context.recipe.last}}', fallback: 1 } },
    { what: 'an arriving file, when there is one', step: { id: 'x', transform: 'trim', input: '{{context.event.payload.record_id}}' }, context: { event: { payload: { record_id: 'file:9' } } } },
    { what: 'a setting named by another value', step: { id: 'x', transform: 'trim', input: '{{config.{{config.count}}}}' } },
    { what: 'a step that reads one of these', step: { id: 'x', transform: 'trim', input: '{{step.later}}' } },
    { what: 'a skip that reads one of these', step: { id: 'x', transform: 'trim', input: '{{config.title}}', skip_when: '{{step.later}} is_empty' } },
    { what: 'a step that fails', step: { id: 'x', transform: 'json_parse', input: 'not json' } },
    { what: 'an action', step: { id: 'x', op: 'core.mail.get', args: { slug: '{{config.title}}' } } },
  ])('⛔ leaves to the run: $what', ({ step, context }) => {
    const later: Step = { id: 'later', transform: 'date_period', period: 'today' };
    const { values, ends_at } = settle([later, step, { id: 'reads', transform: 'template', template: '{{step.x}}' }], context);
    expect(Object.keys(values)).toEqual([]);
    expect(ends_at).toBeUndefined();
  });

  /** ⛔ The question shows a settled value as what goes out. A recipe that wrote `to` again, from something only the run
   *  knows, was shown with the first address and sent to the second. */
  it('⛔ leaves to the run a name a later step writes again, by its own id or as a field of its `defaults`', async () => {
    const first: Step = { id: 'to', transform: 'trim', input: '{{config.title}}' };
    const reads: Step = { id: 'reads', transform: 'template', template: '{{step.to}}' };
    const again: Step[] = [
      { id: 'more', transform: 'defaults', fields: { to: { value: '{{meta.recipe_id}}', fallback: 'x' }, own: { value: '{{config.count}}', fallback: 0 } } },
      { id: 'to', transform: 'trim', input: '{{meta.recipe_id}}' },
    ];
    for (const second of again) {
      const steps = [first, second, reads];
      expect((await run(recipeOf(steps))).values.reads).toBe('settled');
      expect(settle(steps).values).toEqual({});
    }
    // Two steps the settings do decide: still the run's to say, since only the order tells which one is read.
    expect(settle([first, { id: 'more', transform: 'defaults', fields: { to: { value: '{{config.count}}', fallback: 0 } } }, reads]).values)
      .toEqual({ more: { to: 2 } });
  });

  it('says where the run is certain to end: its own check on a settled value, never one that needs the run', async () => {
    const chosen: Step = { id: 'chosen', transform: 'trim', input: '{{config.blank}}', fail_on: '{{step.chosen}} is_empty', fail_reason: 'Choose the file.' };
    const after: Step = { id: 'after', transform: 'trim', input: '{{config.title}}' };
    expect(settle([chosen, after])).toEqual({ values: { chosen: '' }, ends_at: 'chosen' });
    expect((await run(recipeOf([chosen, after]))).ran).toEqual(['chosen']);
    const nothing: Step = { id: 'chosen', transform: 'count', input: [], stop_when: '{{step.chosen}} equal 0' };
    expect(settle([nothing, after])).toEqual({ values: { chosen: 0 }, ends_at: 'chosen' });
    expect((await run(recipeOf([nothing, after]))).ran).toEqual(['chosen']);
    // A check that passes, one that reads what only the run knows, and a step that is skipped.
    for (const over of [{ input: 'x' }, { fail_on: '{{step.later}} is_empty' }, { skip_when: '{{config.off}} equal false' }]) {
      expect(settle([{ ...chosen, ...over }, after])).toMatchObject({ values: { after: 'Water bill, March' } });
      expect(settle([{ ...chosen, ...over }, after]).ends_at).toBeUndefined();
    }
  });

  it('⛔ leaves to the run a name read before it is there, and every name once a step may write any', async () => {
    const first: Step = { id: 'filled', transform: 'defaults', fields: { to: { value: '{{config.title}}' } } };
    const sent: Step = { id: 'sent', transform: 'template', template: '{{step.to}}' };
    const names = (recipe: RecipeDefinition) => Object.keys(settleSteps(recipe, stores()).values);
    expect(names(recipeOf([first, sent]))).toEqual(['filled', 'to', 'sent']);
    // The recipe check refuses a call that reads a later step, not one that reads a later `defaults` step's field.
    expect((await run(recipeOf([sent, first]))).values.sent).toBe('');
    expect(names(recipeOf([sent, first]))).toEqual(['filled']);
    expect(names(recipeOf([{ ...first, skip_when: '{{step.to}} is_not_empty' }, sent]))).toEqual([]);
    expect(names(recipeOf([first, sent], { prefetch_steps: [{ id: 'to', ingredient: 'deal-reader' }] } as unknown as Partial<RecipeDefinition>))).toEqual(['filled']);
    // Fields only the run knows could be any name.
    expect(settle([first, { id: 'any', transform: 'defaults', fields: '{{data.shared.names}}' }, sent])).toEqual({ values: {} });
    // A step before the first is the run's, whatever it says it does.
    for (const phase of ['trigger_steps', 'prefetch_steps']) {
      expect(names(recipeOf([sent], { [phase]: [{ id: 'to', transform: 'trim', input: '{{config.title}}' }] }))).toEqual([]);
    }
  });
});

/** D-321 C2 (2026-12-24) — the run form names the programs a run with its settings can use, and offers to turn them on. A
 *  step is left out only when the run is certain to pass over it: one named wrongly would hide what stops the run. */
describe('stepsLeftOut — the steps a run with these settings passes over', () => {
  const call = (id: string, over: Record<string, unknown> = {}): Step => ({ id, ingredient: id, input: {}, ...over });
  const leftOut = (steps: readonly Step[], config: Record<string, unknown> = CONFIG) => stepsLeftOut(recipeOf(steps), stores(config));
  const tool = (name: string): Step[] => [
    { id: `${name}_jobs`, transform: 'switch', input: '{{config.tool}}', cases: { [name]: '{{step.jobs.result}}' }, default: [] },
    call(`${name}_work`, { foreach: `{{step.${name}_jobs}}`, skip_when: '{{item.ready}} equal false' }),
    call(`${name}_again`, { foreach: '{{step.jobs.result}}', skip_when: `{{config.tool}} not_equal ${name}` }),
  ];

  it('one of several tools: every step of the others, and none of the chosen one', async () => {
    const steps = [call('jobs'), ...tool('a'), ...tool('b')];
    expect(leftOut(steps, { tool: 'b' })).toEqual(['a_work', 'a_again']);
    expect(leftOut(steps, { tool: 'a' })).toEqual(['b_work', 'b_again']);
    expect(leftOut(steps, { tool: 'neither' })).toEqual(['a_work', 'a_again', 'b_work', 'b_again']);
    expect((await calls(steps, { tool: 'b' })).made).toEqual(['jobs', 'b_work', 'b_again']);
  });

  it('follows an empty list through the steps that only hand it on, as the run does', async () => {
    const steps = [
      call('found'),
      { id: 'messages', transform: 'map', array: '{{step.found.result}}', expression: { title: '{{item.title}}' }, skip_when: '{{config.commit}} equal none' },
      { id: 'list', transform: 'default', value: '{{step.messages}}', fallback: [] },
      { id: 'all', transform: 'flatten', array: ['{{step.list}}', []] },
      { id: 'known', transform: 'enrich_by', array: '{{step.all}}', with: '{{step.found.rows}}', key: 'title', with_key: 'title', fields: { number: 'number' } },
      { id: 'named', transform: 'filter', array: '{{step.known}}', field: 'title', operator: 'is_not_empty' },
      { id: 'first', transform: 'slice', array: '{{step.named}}', start: 0, end: '{{step.found.number}}' },
      { id: 'lines', transform: 'map', array: '{{step.first}}', expression: { line: '{{step.found.name}} {{item.title}}' } },
      call('commit', { foreach: '{{step.lines}}' }),
      call('commit_log', { foreach: '{{step.commit}}' }),
    ];
    expect(leftOut(steps, { commit: 'none' })).toEqual(['messages', 'commit', 'commit_log']);
    expect((await calls(steps, { commit: 'none' })).made).toEqual(['found']);
    expect(leftOut(steps, { commit: 'git' })).toEqual([]);
    expect((await calls(steps, { commit: 'git' })).made).toEqual(['found', 'commit', 'commit_log']);
  });

  it.each<{ readonly what: string; readonly steps: readonly Step[] }>([
    { what: 'a skip on what the run finds', steps: [call('x', { skip_when: '{{step.found.ok}} equal false' })] },
    { what: 'a skip asked per item', steps: [call('x', { foreach: '{{config.to}}', skip_when: '{{item}} equal nobody' })] },
    { what: 'a skip the settings answer no', steps: [call('x', { skip_when: '{{config.off}} equal true' })] },
    { what: 'a loop over what the run finds', steps: [call('x', { foreach: '{{step.found.result}}' })] },
    { what: 'a loop over a setting that has something in it', steps: [call('x', { foreach: '{{config.to}}' })] },
    { what: 'a case only the run can pick', steps: [
      { id: 'jobs', transform: 'switch', input: '{{step.found.name}}', cases: { x: '{{config.to}}' }, default: [] }, call('x', { foreach: '{{step.jobs}}' })] },
    { what: 'lists of which one has something', steps: [
      { id: 'jobs', transform: 'flatten', array: [[], '{{config.to}}'] }, call('x', { foreach: '{{step.jobs}}' })] },
    { what: 'a list with an empty list in it', steps: [
      { id: 'jobs', transform: 'slice', array: [[]], start: 0, end: 5 }, call('x', { foreach: '{{step.jobs}}' })] },
    { what: 'a name written again further on', steps: [
      { id: 'jobs', transform: 'default', value: '{{config.blank}}', fallback: [] },
      { id: 'more', transform: 'defaults', fields: { jobs: { value: '{{step.found.result}}', fallback: [] } } }, call('x', { foreach: '{{step.jobs}}' })] },
  ])('⛔ never one the run may reach: $what', async ({ steps }) => {
    const all = [call('found'), ...steps];
    expect(leftOut(all)).toEqual([]);
    expect((await calls(all)).made).toContain('x');
  });

  it('goes on past a step the settings end the run at: they can still be changed before it starts', () => {
    const empty: Step = { id: 'repo', transform: 'trim', input: '{{config.repo}}', fail_on: '{{step.repo}} is_empty', fail_reason: 'Choose a repository.' };
    expect(leftOut([empty, call('jobs'), ...tool('a'), ...tool('b')], { repo: '', tool: 'b' })).toEqual(['a_work', 'a_again']);
  });
});
