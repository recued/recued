/** D-410 ruling 16, part 5c — a call held for a colleague's yes ends the run as a peer's question does: `awaiting_peer`,
 *  carrying the hold the host records, and never `awaiting_approval`, whose every consumer raises the owner's ask. The
 *  gate raises it as the preflight signal it already raises, so the catches between it and the engine's step loop pass
 *  it on unchanged (a foreach's too, with its progress); the step loop is the one place that tells the two apart. */
import { describe, expect, it } from 'vitest';
import { executeRecipe, type ExecutionContext, type IngredientExecutor } from '@recued/engine';
import {
  PreflightRequiredSignal,
  type NamespaceStores,
  type OwnerCheckPersonHold,
  type RecipeDefinition,
  type RecipeStep,
} from '@recued/contracts';

const HOLD: OwnerCheckPersonHold = {
  ingredient_id: 'acme/payouts', operation_id: 'acme/payouts.pay', connection_name: 'acct', check_id: 'boss',
  name: 'The boss\'s yes', from: ['boss@acme.test'], within_hours: 24, action: 'run_1|pay|acme/payouts|pay|h',
  counterparty: ['ana@payee.test'], details: [{ label: 'What', value: 'Pay out: acme/payouts.pay, in Payouts' }],
};
const METADATA = { name: 'Pays a bill', description: 'fixture', author: 'test', supported_platforms: ['test'] };
const stores = (): NamespaceStores => ({ vault: {}, config: {}, context: {}, meta: {}, step: {} });
const recipe = (steps: Array<Record<string, unknown>>): RecipeDefinition => ({
  recipe_id: 'pays-a-bill', version: 1, ttl: 300, metadata: METADATA, variables: {}, prefetch_steps: [],
  steps: steps as unknown as RecipeStep[], output: { sidebar: [{ type: 'summary', source: 'step.read' }] },
});
const run = (steps: Array<Record<string, unknown>>, executor: IngredientExecutor) =>
  executeRecipe({ recipe: recipe(steps), stores: stores(), ingredientExecutor: executor } as ExecutionContext);

describe('D-410 ruling 16, part 5c — the run waits for the colleague as for a peer', () => {
  it('ends awaiting_peer with the hold, the steps before it kept, and never awaiting_approval', async () => {
    const result = await run([
      { id: 'read', ingredient: 'bills' },
      { id: 'pay', ingredient: 'payouts', input: { bill_id: '{{step.read.id}}' } },
    ], async (slug) => {
      if (slug === 'bills') return { id: 'b1' };
      throw new PreflightRequiredSignal('waits for the boss', { person_approval: HOLD });
    });
    expect(result.success).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.awaiting_approval).toBeUndefined();
    expect(result.awaiting_peer).toMatchObject({ gated_step_id: 'pay', person: HOLD });
    expect(result.awaiting_peer?.exchange_ref).toBeUndefined();
    expect(result.awaiting_peer?.step_state).toMatchObject({ read: { id: 'b1' } });
  });

  it('inside a foreach, its progress rides the hold, so the colleague\'s answer continues from that item', async () => {
    let calls = 0;
    const result = await run([
      { id: 'read', ingredient: 'bills' },
      { id: 'pay', ingredient: 'payouts', foreach: '{{step.read.bills}}', input: { bill_id: '{{item.id}}' } },
    ], async (slug) => {
      if (slug === 'bills') return { bills: [{ id: 'b1' }, { id: 'b2' }] };
      calls += 1;
      if (calls === 1) return { paid: 'b1' };
      throw new PreflightRequiredSignal('waits for the boss', { person_approval: HOLD });
    });
    expect(result.awaiting_approval).toBeUndefined();
    expect(result.awaiting_peer?.person).toEqual(HOLD);
    expect(result.awaiting_peer?.foreach_progress).toMatchObject({ step_id: 'pay', next_index: 1 });
  });

  it('a preflight signal with no colleague in it still ends awaiting_approval, as before', async () => {
    const result = await run([{ id: 'pay', ingredient: 'payouts' }], async () => {
      throw new PreflightRequiredSignal('approve it', { tool_slug: 'acme/payouts.pay', risk_tier: 'write' });
    });
    expect(result.awaiting_peer).toBeUndefined();
    expect(result.awaiting_approval).toMatchObject({ gated_step_id: 'pay', tool_slug: 'acme/payouts.pay' });
  });
});
