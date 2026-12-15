/** D-410 slice 2 — the run's predictor agrees with the gate about a flagged op (spec §15.2: the gates and their
 *  predictors must agree). In a run nobody watches it says the op asks every time, and why; a pre-approval cannot be
 *  offered ahead for it. The same op in the owner's own run, or once it declares what it moves, is predicted as before.
 *  And the question before a run says it in the owner's words. */
import { describe, expect, it } from 'vitest';
import type { ExecutionSource, IngredientManifest, OpTermDeclaration, RecipeDefinition } from '@recued/contracts';
import type { PackOpResolution } from '@recued/recipes';

import { RECIPE_STILL_ASKS_SAID, classifyRecipeAsks, type RecipeAskLookups } from '../recipe-asks-owner.js';
import { recipeStepWrites } from '../trigger-preapproval-ops.js';

const SCHEDULE = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'r' } as ExecutionSource;
const OWNER = { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 't' } as ExecutionSource;

const RECORD_PAYMENT: OpTermDeclaration = {
  term: 'record_payment', record: { from: [{ arg: 'invoice_id' }] },
  measure: { kind: 'money_in', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'invoice', from: { arg: 'invoice_id' } },
};
const SCHEMA = { type: 'object', properties: { amount: { type: 'integer' }, currency: { type: 'string' }, invoice_id: { type: 'string' } } };

const CATALOG = {
  slug: 'pay-catalog', risk_tier: 'write',
  operations: {
    // Flagged (its name, an amount beside a currency) and declared nothing.
    'payment.create': { operation_id: 'pay.payment.create', risk_tier: 'write', approval: 'ask', request_schema: SCHEMA },
    // The same, declaring what it moves.
    'payment.record': { operation_id: 'pay.payment.record', risk_tier: 'write', approval: 'ask', request_schema: SCHEMA, terms: [RECORD_PAYMENT] },
    // Declaring a term that asks every time (slice 1b).
    'refund.issue': { operation_id: 'pay.refund.issue', risk_tier: 'write', approval: 'ask', request_schema: SCHEMA, terms: [{ term: 'refund' }] },
  },
} as unknown as IngredientManifest;
const lookups: RecipeAskLookups = {
  getManifest: (slug) => (slug === 'pay-catalog' ? CATALOG : undefined),
  packOps: () => new Map([['acme.pay-pack', {
    catalog_slug: 'pay-catalog', operations: new Set(Object.keys(CATALOG.operations ?? {})),
  }]]) as unknown as PackOpResolution,
};
const recipe = (op: string): RecipeDefinition => ({
  recipe_id: 'r', version: 1, ttl: 300,
  metadata: { name: 'R', description: '', author: 'test', supported_platforms: [], tags: [] },
  variables: {}, steps: [{ id: 'pay', op, args: { invoice_id: 'inv_1', amount: 100, currency: 'USD' } }],
}) as unknown as RecipeDefinition;

describe('D-410 slice 2 — the predictor, on a flagged op', () => {
  it('in a schedule\'s run: still asks, for the money flag, and nothing can be offered ahead', () => {
    expect(classifyRecipeAsks(recipe('acme.pay-pack.payment.create'), SCHEDULE, lookups))
      .toEqual([expect.objectContaining({ step_id: 'pay', verdict: 'still', reason: 'money_flag' })]);
    expect(RECIPE_STILL_ASKS_SAID.money_flag).toBe('Recued flagged it as one that may move money, so it asks every time when nobody watches.');
  });

  it('declared, or in the owner\'s own run, it is predicted as before', () => {
    const declared = classifyRecipeAsks(recipe('acme.pay-pack.payment.record'), SCHEDULE, lookups);
    expect(declared).toEqual([expect.objectContaining({ step_id: 'pay', verdict: 'ahead' })]);
    const owners = classifyRecipeAsks(recipe('acme.pay-pack.payment.create'), OWNER, lookups);
    expect(owners.map((ask) => ask.reason)).not.toContain('money_flag');
    const answer = (ask: { verdict: string; reason?: string }) => `${ask.verdict} ${ask.reason ?? ''}`;
    expect(owners.map(answer)).toEqual(classifyRecipeAsks(recipe('acme.pay-pack.payment.record'), OWNER, lookups).map(answer));
  });
});

// The other predictor (§15.2): the trigger page's list of what a trigger's run writes, and which of them may be allowed
// ahead. A trigger's run is one nobody watches, so it must say what the gate will do there.
describe('D-410 slice 2 — the trigger page lists a flagged op as asking every time', () => {
  const direct = { ...recipe('acme.pay-pack.payment.create'), steps: ['payment.create', 'payment.record', 'refund.issue'].map((operation) => ({
    id: operation.replace('.', '_'), ingredient: 'pay-catalog', input: { operation, args: {} } })) } as unknown as RecipeDefinition;
  const manifestOf = (slug: string) => (slug === 'pay-catalog' ? CATALOG : null);
  const said = (writes: ReturnType<typeof recipeStepWrites>) => writes.map(({ op, offerable, reason }) => [op, offerable, reason ?? '']);

  it('not offered ahead, and why; a declared op is offered, and one whose term asks every time is not', () => {
    expect(said(recipeStepWrites(direct, { manifestOf }))).toEqual([
      ['pay.payment.create', false, 'Recued flagged it as one that may move money, so it asks every time.'],
      ['pay.payment.record', true, ''],
      ['pay.refund.issue', false, 'Each one needs your review.'],
    ]);
  });

  it('the owner\'s rank below 5 answers the flag, as at the gate', () => {
    const ownerOverrideOf = (_slug: string, op: string) => (op === 'pay.payment.create' ? { rank: 4 as const } : undefined);
    expect(said(recipeStepWrites(direct, { manifestOf, ownerOverrideOf }))[0]).toEqual(['pay.payment.create', true, '']);
  });
});
