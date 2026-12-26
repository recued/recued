/** 2026-12-23 — a pack's plain list of fields is added to a copy of its call. The pack editor shows a mistake where its author
 *  made it only while it knows the two for one, and reads a list that is still being written. */
import { describe, expect, it } from 'vitest';

import { decomposeComposition } from '../decomposer.js';
import { isLoweredFrom } from '../lowered-call.js';
import { validateComposition } from '../validators.js';

const REST = { kind: 'rest', method: 'POST', path_template: '/items/{{id}}' };
const GRAPH = { kind: 'graphql', operation_type: 'query', endpoint_path: '/graphql', query: 'query ($id: ID!) { item(id: $id) { id } }' };
const pack = (bind: Record<string, unknown>, args: unknown = ['id']): any => ({
  schema_version: 1, slug: 'field-api', catalog_kind: 'official',
  ingredients: [{ slug: 'field-api', kind: 'http', http: { base: 'https://api.example.com' } }],
  operations: [{ op: 'item.read', ingredient: 'field-api', args, bind, ...(bind.kind === 'rest' ? { risk: 'write', approval: 'always' } : { risk: 'read', approval: 'never' }) }],
});
const errorsOf = (source: unknown) => validateComposition(source).issues.filter((issue) => issue.severity === 'error');

describe('a call whose pack lists its fields', () => {
  it('is a sound one, so that each mistake below is the only one', () => {
    for (const bind of [REST, GRAPH]) expect(errorsOf(pack(bind))).toEqual([]);
  });

  it.each([
    ['a setting of the request', { ...REST, static_query: { fields: 'id' }, merge_query: ['feilds'] }, 'operations[0].bind.merge_query[0]'],
    ['its place in the API\'s own document', { ...REST, openapi_path: 'items' }, 'operations[0].bind.openapi_path'],
    ['a GraphQL call', { ...GRAPH, endpoint_path: '' }, 'operations[0].bind.endpoint_path'],
  ])('⛔ a mistake in %s is shown where its author made it', (_which, bind, path) => {
    expect(errorsOf(pack(bind)).map((issue) => issue.path)).toEqual([path]);
  });

  it.each([['a word', 'id'], ['an object', {}], ['nothing', null], ['an empty entry', [null]]])('⛔ a list half-written as %s is one mistake, and not also a pack that cannot be read', (_which, args) => {
    const errors = errorsOf(pack(REST, args));
    expect(errors.map((issue) => issue.path)).toEqual([expect.stringMatching(/^operations\[0\]\.args/u)]);
  });

  it('is known for its author\'s own, and no copy of either is', () => {
    const source = pack(REST); const own = source.operations[0].bind;
    const lowered = decomposeComposition[1]!(source).catalog!.surfaces!.api!.executes!['item.read'];
    expect(lowered).not.toBe(own);
    expect([isLoweredFrom(lowered, own), isLoweredFrom(structuredClone(lowered), own), isLoweredFrom(lowered, structuredClone(own))]).toEqual([true, false, false]);
  });
});
