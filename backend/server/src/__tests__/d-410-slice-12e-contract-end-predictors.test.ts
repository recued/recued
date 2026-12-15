/** D-410 slice 12e, its fourth part (the owner: "do (a)") — the gate's two predictors agree with it about Rental Book's
 *  contract update (spec §15.2), whose end is Accept or sign only for a call that ends the tenancy: what a recipe will
 *  ask reads each step's own arguments (`termsAStepMayCall`), and so does what a trigger's page may offer ahead, for
 *  every step of the op, since a pre-approval names the op. */
import { describe, expect, it } from 'vitest';
import type { ExecutionSource, IngredientManifest, RecipeDefinition } from '@recued/contracts';
import type { PackOpResolution } from '@recued/recipes';

import { classifyRecipeAsks, type RecipeAskLookups } from '../recipe-asks-owner.js';
import { recipeStepWrites } from '../trigger-preapproval-ops.js';

const OWNER = { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 't' } as ExecutionSource;
const SCHEDULE = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'r' } as ExecutionSource;

const KEY = 'rental_contract.update';
const OP_ID = `recued-core/rental-book-records.${KEY}`;
/** Rental Book's contract update as installed: Recued's Records store, so the gate reads Recued's own declaration. */
const RENTAL_BOOK = {
  slug: 'rental-book-records', risk_tier: 'write',
  operations: { [KEY]: { operation_id: OP_ID, risk_tier: 'write', approval: 'never' } },
  surfaces: { records: { executes: { [KEY]: { kind: 'core.records', action: 'update', entity: 'rental_contract',
    owner: { publisher: 'recued-core', pack_slug: 'rental-book' } } } } },
} as unknown as IngredientManifest;
const lookups: RecipeAskLookups = {
  getManifest: (slug) => (slug === 'rental-book-records' ? RENTAL_BOOK : undefined),
  packOps: () => new Map([['recued-core.rental-book', {
    catalog_slug: 'rental-book-records', operations: new Set([KEY]),
  }]]) as unknown as PackOpResolution,
};

// The two recipes' own steps (`community/recipes/end-tenancy.json`, `set-contract-rent.json`).
const ENDS = { id: '{{step.id_in}}', expected_version: 7, expected_revision: '{{step.contract.record._record.revision}}',
  set: { status: 'ended', end_date: '{{step.end_date}}', note: '{{step.note}}' } };
const RENT = { id: '{{step.id_in}}', expected_version: 7, expected_revision: '{{step.contract.record._record.revision}}',
  set: { rent: '{{step.rent}}' } };

const recipe = (steps: readonly { id: string; args: unknown }[], form: 'op' | 'ingredient' = 'op'): RecipeDefinition => ({
  recipe_id: 'r', version: 1, ttl: 300,
  metadata: { name: 'R', description: '', author: 'test', supported_platforms: [], tags: [] },
  variables: {},
  steps: steps.map(({ id, args }) => form === 'op'
    ? { id, op: `recued-core.rental-book.${KEY}`, args }
    : { id, ingredient: 'rental-book-records', input: { operation: KEY, args } }),
}) as unknown as RecipeDefinition;

describe('D-410 slice 12e, its fourth part — what a recipe will ask, by each step\'s own arguments', () => {
  it('ending a tenancy asks every time, the owner\'s own run included; changing its rent is read as before', () => {
    for (const source of [OWNER, SCHEDULE]) {
      // As a step names the pack's op, and as one names the store's ingredient.
      for (const form of ['op', 'ingredient'] as const) {
        const [ends] = classifyRecipeAsks(recipe([{ id: 'updated', args: ENDS }], form), source, lookups);
        expect(ends, `${source.channel} ${form}`).toMatchObject({ step_id: 'updated', verdict: 'still', reason: 'reviewed' });
        const [rent] = classifyRecipeAsks(recipe([{ id: 'updated', args: RENT }], form), source, lookups);
        expect(rent?.verdict, `${source.channel} ${form}`).not.toBe('still');
      }
    }
  });

  it('a step whose changes are a template may end it, so it is read as asking: never less than the gate', () => {
    const [step] = classifyRecipeAsks(recipe([{ id: 'updated', args: { id: 'c_1', set: '{{step.changes}}' } }]), OWNER, lookups);
    expect(step).toMatchObject({ verdict: 'still', reason: 'reviewed' });
  });
});

describe('D-410 slice 12e, its fourth part — what a trigger may offer ahead, over every step of the op', () => {
  const manifestOf = (slug: string) => (slug === 'rental-book-records' ? RENTAL_BOOK : null);
  const said = (steps: readonly { id: string; args: unknown }[]) => recipeStepWrites(recipe(steps, 'ingredient'), { manifestOf })
    .map(({ op, offerable, reason }) => [op, offerable, reason ?? '']);

  it('a rent change is offered; a step that ends the tenancy is not, and takes the op\'s offer back wherever it stands', () => {
    expect(said([{ id: 'rent', args: RENT }])).toEqual([[OP_ID, true, '']]);
    expect(said([{ id: 'end', args: ENDS }])).toEqual([[OP_ID, false, 'Each one needs your review.']]);
    // Listed once, at its first step, which changes only the rent: the second, which ends it, still decides.
    expect(said([{ id: 'rent', args: RENT }, { id: 'end', args: ENDS }])).toEqual([[OP_ID, false, 'Each one needs your review.']]);
  });
});
