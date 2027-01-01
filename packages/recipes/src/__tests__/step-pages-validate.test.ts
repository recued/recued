/** `pages: "all"` — read a Records search page by page (`StepPages` in contracts).
 *
 *  ⛔ AN IGNORED `pages` IS WORSE THAN NONE. Only the sequential runner carries
 *  it to the gateway, so on a prefetch or trigger step, or a step that runs no
 *  operation, it would read one page while the recipe believed it read all:
 *  the month-end closer's silent 200-row cut again, with a flag on it that says
 *  otherwise. So the validator refuses it wherever it would do nothing.
 */
import { describe, expect, it } from 'vitest';

import { validateRecipe } from '../validate.js';

const SEARCH = 'recued-core.statement-import.line.search';

const base = () => ({
  recipe_id: 'pages-test',
  version: 1,
  ttl: 60,
  metadata: {
    name: 'Pages Test',
    description: 'Reads every page of a Records search.',
    author: 'recued',
    supported_platforms: ['test'],
    tags: ['test'],
  },
  variables: {},
  prefetch_steps: [] as Array<Record<string, unknown>>,
  steps: [] as Array<Record<string, unknown>>,
  output: { sidebar: [] },
});

const pagesIssues = (recipe: ReturnType<typeof base>): string[] =>
  validateRecipe(recipe).issues.filter((i) => i.code.startsWith('step_pages_')).map((i) => i.code);

describe('validateStepPages', () => {
  it('accepts "all" on the step that runs the search, as an op step or a lowered one', () => {
    const recipe = base();
    recipe.steps.push({ id: 'lines', op: SEARCH, args: { limit: 200 }, pages: 'all' });
    recipe.steps.push({ id: 'lowered', ingredient: 'statement-import', input: { operation: 'line.search' }, pages: 'all' });
    expect(pagesIssues(recipe)).toEqual([]);
  });

  it('refuses any other value', () => {
    for (const pages of ['every', true, 5, null]) {
      const recipe = base();
      recipe.steps.push({ id: 'lines', op: SEARCH, args: { limit: 200 }, pages });
      expect(pagesIssues(recipe), JSON.stringify(pages)).toEqual(['step_pages_invalid']);
    }
  });

  it('⛔ refuses it on a step that runs no operation, where it would read nothing', () => {
    const recipe = base();
    recipe.steps.push({ id: 'shape', transform: 'default', value: '{{config.x}}', fallback: null, pages: 'all' });
    recipe.steps.push({ id: 'check', guard: '{{step.shape}} is_null', pages: 'all' });
    expect(pagesIssues(recipe)).toEqual(['step_pages_without_operation', 'step_pages_without_operation']);
  });

  it('⛔ refuses it on a prefetch or trigger step, where it would read one page', () => {
    const prefetching = base();
    prefetching.prefetch_steps.push({ id: 'lines', op: SEARCH, args: { limit: 200 }, pages: 'all' });
    expect(pagesIssues(prefetching)).toEqual(['step_pages_not_sequential']);

    const reactive = { ...base(), trigger_steps: [{ id: 'watch', op: 'core.watch.time', args: {}, pages: 'all' }] };
    expect(pagesIssues(reactive)).toEqual(['step_pages_not_sequential']);
  });
});

/** D-437 §4.1 — `from`: one part of a vendor's list, from a place an earlier part gave.
 *
 *  ⛔ AN IGNORED `from` NEVER ENDS. A step that cannot read in parts would read the beginning of its list each time, so the
 *  validator refuses it wherever nothing would carry it to the gateway. */
describe('validateStepPages: a list read in parts', () => {
  const LIST = 'acme.shop.customer.list';
  const POSITION = '{{context.import.position}}';
  const issues = (step: Record<string, unknown>, key: 'steps' | 'prefetch_steps' | 'trigger_steps' = 'steps'): string[] =>
    validateRecipe({ ...base(), [key]: [{ id: 'list', ...step }] }).issues
      .filter(({ code }) => code.startsWith('step_from_') || code.startsWith('step_pages_')).map(({ code }) => code);

  it.each([
    ["a pack's own list", { op: LIST, args: {}, from: POSITION, pages: 5 }],
    ['one that says no number of pages', { op: LIST, args: {}, from: POSITION }],
    ['a search of any CRM', { op: 'core.crm.contact.search', args: {}, from: POSITION, pages: 25 }],
    ['a lowered step', { ingredient: 'shop', input: { operation: 'customer.list' }, from: '{{config.place}}' }],
    ['the beginning of the list', { op: LIST, args: {}, from: '' }],
  ])('accepts %s', (_name, step) => {
    expect(issues(step)).toEqual([]);
  });

  it.each([
    ['a place written by hand', '/customers?page=7'],
    ['a place put together', 'x{{config.place}}'],
    ['a number', 7],
    ['nothing at all', null],
  ])('refuses %s', (_name, from) => {
    expect(issues({ op: LIST, args: {}, from })).toEqual(['step_from_invalid']);
  });

  it.each([0, 26, 1.5, '5', 'all'])('refuses %j pages', (pages) => {
    expect(issues({ op: LIST, args: {}, from: POSITION, pages })).toEqual(['step_pages_invalid']);
  });

  it('refuses a number of pages without a place, which reads as "all of these pages"', () => {
    expect(issues({ op: LIST, args: {}, pages: 5 })).toEqual(['step_pages_invalid']);
  });

  it.each([
    ['a step of Recued itself', { op: 'core.mail.search', args: {} }],
    ['one record of any CRM', { op: 'core.crm.contact.read', args: {} }],
    ['a step that runs once for each item', { op: LIST, args: {}, foreach: '{{config.shops}}' }],
  ])('refuses %s', (_name, step) => {
    expect(issues({ ...step, from: POSITION })).toEqual(['step_from_unsupported']);
  });

  it.each(['prefetch_steps', 'trigger_steps'] as const)('refuses it in %s', (key) => {
    expect(issues({ op: LIST, args: {}, from: POSITION }, key)).toEqual(['step_from_unsupported']);
  });

  it("leaves a transform's own `from` alone", () => {
    expect(issues({ transform: 'date_diff', from: '2026-01-01', to: '2026-02-01', unit: 'days' })).toEqual([]);
  });
});
