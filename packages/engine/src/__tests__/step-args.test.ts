/** An optional setting left blank is no argument of the action it is passed to. */
import type { IngredientManifest, NamespaceStores, PrefetchStep, RecipeDefinition, RecipeStep } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { runPrefetch } from '../prefetch.js';
import { leaveOutBlankSettings, resolveStepArgs } from '../step-args.js';
import { runStep } from '../step-runner.js';
import type { ExecutionContext } from '../types.js';

const variables = {
  owner: { label: 'Owner', type: 'string', optional: true },
  limit: { label: 'Rows', type: 'number', optional: true },
  team: { label: 'Team', type: 'string' },
} as unknown as RecipeDefinition['variables'];
const steps = [
  { id: 'trimmed', transform: 'trim', input: '{{config.owner}}' },
  { id: 'lowered', transform: 'lowercase', input: '{{config.owner}}' },
  { id: 'team', transform: 'trim', input: '{{config.team}}' },
] as unknown as RecipeDefinition['steps'];
const argsFor = (args: unknown, config: Record<string, unknown>, step: Record<string, unknown> = {}) =>
  resolveStepArgs(args, { config, step } as unknown as NamespaceStores, { variables, steps });

describe('resolveStepArgs', () => {
  it.each([[undefined], [null], ['']])('leaves out an optional setting that is %j', (owner) => {
    expect(argsFor({ 'query.owner': '{{config.owner}}', id: '7' }, { owner })).toEqual({ id: '7' });
  });

  it('passes on what an optional setting holds, zero and false included', () => {
    expect(argsFor({ a: '{{config.owner}}', b: '{{ config.limit }}' }, { owner: 'ana', limit: 0 })).toEqual({ a: 'ana', b: 0 });
  });

  it('leaves out one that a step only trimmed', () => {
    expect(argsFor({ 'query.owner': '{{step.trimmed}}', id: '7' }, {}, { trimmed: '' })).toEqual({ id: '7' });
  });

  it('leaves it out of a larger value, and that value too when it was all there was in it', () => {
    const body = { name: 'Oak', due_on: '{{config.owner}}', Owner: { id: '{{step.trimmed}}' }, tags: {} };
    expect(argsFor({ body }, { owner: '' }, { trimmed: '' })).toEqual({ body: { name: 'Oak', tags: {} } });
  });

  it('⛔ keeps the place of a blank in a list: a row of a spreadsheet', () => {
    expect(argsFor({ values: [['Oak', '{{config.owner}}', 3]] }, { owner: '' })).toEqual({ values: [['Oak', '', 3]] });
  });

  it.each([
    ['a setting that has to be filled in', '{{config.team}}', undefined],
    ['the same one trimmed', '{{step.team}}', ''],
    ['what a step made of an optional setting', '{{step.lowered}}', ''],
    ['a value that a step failed to give', '{{step.found.id}}', undefined],
    ['a blank text around an optional setting', '{{config.owner}} ', ' '],
    ['a blank that the recipe wrote itself', '', ''],
  ])('keeps %s, for the action to refuse or take', (_what, written, value) => {
    const args = argsFor({ 'query.owner': written }, { owner: '' }, { found: {}, team: '', lowered: '' }) as object;
    expect(args).toHaveProperty(['query.owner']);
    expect(Object.values(args)).toEqual([value]);
  });

  it('gives back arguments that are not a list of names as they are', () => {
    expect(argsFor('{{step.found}}', {}, { found: { id: null } })).toEqual({ id: null });
  });
});

// 2026-12-25, the owner, of an event that lost its place to a box left empty: "keep the place".
// And, asked whether tasks and projects should do the same: "yes follow same rule"; and notes, promises, bookings and
// things the owner owns: "yes follow the same rule".
describe('leaveOutBlankSettings, for a change to one of the owner\'s records', () => {
  const written = (input: Record<string, unknown>, config: Record<string, unknown>, action = 'calendar-update', step: Record<string, unknown> = {}) =>
    leaveOutBlankSettings(action, input, { config, step } as unknown as NamespaceStores, { variables, steps });

  it.each([[undefined], [null], ['']])('leaves out an optional setting that is %j, and the rest as it is written', (owner) => {
    const input = { source_id: '{{step.found.id}}', patch: { summary: '{{config.team}}', location: '{{config.owner}}' } };
    const left = { source_id: '{{step.found.id}}', patch: { summary: '{{config.team}}' } };
    expect(written(input, { owner })).toEqual(left);
    expect(written(input, { owner }, 'core-calendar-update')).toEqual(left);
    expect(input.patch).toHaveProperty('location');
  });

  it('leaves out one that a step only trimmed, and one that is filled in stays', () => {
    const patch = { location: '{{step.trimmed}}', description: '{{config.limit}}' };
    expect(written({ patch }, { limit: 0 }, undefined, { trimmed: '' })).toEqual({ patch: { description: '{{config.limit}}' } });
  });

  it('⛔ keeps a change that has nothing left in it: without its `patch` it is no call', () => {
    expect(written({ source_id: '7', patch: { location: '{{config.owner}}' } }, {})).toEqual({ source_id: '7', patch: {} });
    expect(written({ patch: { attendees: [{ email: '{{config.owner}}' }] } }, {})).toEqual({ patch: {} });
  });

  // An empty list says "nobody": sent on, it took every link of a project and every guest of an event away.
  it.each([[undefined], [null], ['']])('leaves out a list or a group that held nothing but settings that are %j', (owner) => {
    const input = { id: '7', related_contact_ids: ['{{config.owner}}'], monetary_value: { amount: '{{config.owner}}', currency: '{{config.owner}}' },
      readings: { length: { value: '{{config.owner}}' } }, anchors: [{ name: '{{config.owner}}' }, { name: '{{step.trimmed}}' }] };
    expect(written(input, { owner }, 'asset-update', { trimmed: owner })).toEqual({ id: '7' });
  });

  it('keeps what a list or a group holds besides, and one that the recipe wrote empty', () => {
    const input = { blocks_task_ids: ['1', '{{config.owner}}', '{{step.found.id}}'], monetary_value: { amount: '{{config.owner}}', currency: 'EUR' },
      related_contact_ids: [], source_extension_blob: {}, anchors: [{ kind: 'place', name: '{{config.owner}}' }] };
    expect(written(input, { owner: '' }, 'task-update')).toEqual({ blocks_task_ids: ['1'], monetary_value: { currency: 'EUR' },
      related_contact_ids: [], source_extension_blob: {}, anchors: [{ kind: 'place' }] });
    expect(written(input, { owner: 'jo' }, 'task-update', { found: { id: '2' } })).toEqual(input);
  });

  it('only skips whole blank references in a list, also inside a guest', () => {
    const missing = '{{step.found.id}}', email = '{{step.found.email}}';
    const attendees = [{ email, name: missing }, { email: '{{context.event.guest}}' }, { email: '{{config.team}}' }];
    const kept = ['{{step.no}}', '{{step.zero}}', 'tag-' + missing, missing + missing, '', null];
    const patch = { attendees, categories: [missing, ...kept] };
    expect(written({ patch }, { team: '' }, 'calendar-update', { found: { email: 'jo@example.org' }, no: false, zero: 0 })).toEqual({
      patch: { attendees: [{ email }], categories: kept },
    });
  });

  it('leaves out a whole list of blanks but sends an empty list, a mixed list or a group as given', () => {
    const field = { related_contact_ids: '{{step.ids}}' };
    expect(written(field, {}, 'note-update', { ids: [undefined, null, ''] })).toEqual({});
    for (const ids of [[], ['a', null], [{ id: null }], [['']], ['{{step.other}}']]) {
      expect(written(field, {}, 'note-update', { ids })).toEqual(field);
    }
  });

  it.each([
    ['a blank that the recipe wrote itself', null],
    ['a setting that has to be filled in', '{{config.team}}'],
    ['the blank that a step came to', '{{step.lowered}}'],
  ])('keeps %s: the place is then taken away', (_what, location) => {
    expect(written({ patch: { location } }, { team: '' }, undefined, { lowered: '' })).toEqual({ patch: { location } });
  });

  it('⛔ hands every other action of Recued\'s own its blanks', () => {
    const input = { id: '7', body: '{{config.owner}}' };
    for (const kind of ['calendar', 'task', 'project', 'note', 'commitment', 'booking', 'asset', 'reminder']) {
      for (const action of [`${kind}-create`, `${kind}-update`]) expect(written(input, { owner: '' }, action)).toEqual({ id: '7' });
    }
    for (const action of ['commitment-propose', 'contact-upsert']) expect(written(input, { owner: '' }, action)).toEqual({ id: '7' });
    for (const action of ['shared-write', 'shared-patch', 'file-save-to-folder', 'notification-send']) expect(written(input, { owner: '' }, action)).toBe(input);
  });

  it('reaches the action that way', async () => {
    const sent: unknown[] = [];
    const ctx = { recipe: { recipe_id: 'move', variables, steps }, stores: { config: { owner: '' }, step: {} },
      ingredientExecutor: async (_slug: string, input: unknown) => { sent.push(input); return {}; } } as unknown as ExecutionContext;
    const step = { id: 'move', ingredient: 'calendar-update', input: { source_id: '7', patch: { summary: 'Choir', location: '{{config.owner}}' } } };
    expect((await runStep(step as unknown as RecipeStep, ctx)).error).toBeNull();
    expect(sent).toEqual([{ source_id: '7', patch: { summary: 'Choir' } }]);
  });
});

describe('a run that skips an optional setting', () => {
  const manifest = {
    slug: 'deals', name: 'Deals', description: '', author: 'recued-core', kind: 'connection', category: 'data', risk_tier: 'read',
    input: { operation: null, args: null }, output: { result: 'result' },
    operations: {
      'deal.search': {
        operation_id: 'recued-core/deals.deal.search', risk_tier: 'read', groups: ['recued-core/deals.read'],
        request_schema: { type: 'object', additionalProperties: false, properties: { 'query.owner': { type: 'string', maxLength: 64 } } },
      },
    },
    surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' }, executes: { 'deal.search': { kind: 'rest', method: 'GET', path_template: '/deals' } } } },
  } as unknown as IngredientManifest;
  const search = (owner: string) => ({ id: 'found', ingredient: 'deals', connection: 'mine', input: { operation: 'deal.search', args: { 'query.owner': owner } } });
  const world = (steps: { prefetch_steps?: PrefetchStep[] } = {}) => {
    const sent: Array<Record<string, unknown>> = [];
    const ctx = {
      recipe: { recipe_id: 'deals-of-an-owner', variables, steps: [], ...steps }, stores: { config: {}, step: {} }, manifestGetter: () => manifest,
      connectionProfileResolver: () => ({ allowed_operations: ['deal.search'] }),
      ingredientExecutor: async (_slug: string, input: Record<string, unknown>) => { sent.push(input); return { result: [] }; },
    } as unknown as ExecutionContext;
    return { ctx, sent };
  };

  it('reaches an action with a closed argument list, from a step and from a prefetch step', async () => {
    const step = world(), prefetch = world({ prefetch_steps: [search('{{config.owner}}') as unknown as PrefetchStep] });
    expect((await runStep(search('{{config.owner}}') as unknown as RecipeStep, step.ctx)).error).toBeNull();
    expect((await runPrefetch(prefetch.ctx)).map(({ error }) => error)).toEqual([null]);
    for (const { sent } of [step, prefetch]) {
      expect(sent).toHaveLength(1);
      expect(sent[0]).not.toHaveProperty(['query.owner']);
    }
  });

  it('is still refused a filter that a step failed to give', async () => {
    const { ctx, sent } = world();
    expect((await runStep(search('{{step.person.id}}') as unknown as RecipeStep, ctx)).error?.message).toContain("argument 'query.owner' must be string");
    expect(sent).toEqual([]);
  });
});
