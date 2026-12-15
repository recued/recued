/** D-410 slice 1c — a refusal teaches nothing: it resets the learning its call was part of (§3.4, 12; D-348 Q4).
 *
 *  A recipe's key learns from approved runs (D-409 slice 3): three that asked, were approved and ran, and Recued
 *  suggests "Always allow". A call refused at its record in between starts the count again, as a failed check does,
 *  and ends no rule the owner accepted. Driven through the real stores, against the same key taught without one. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chainRecipeKeyHash, type ChainRecipeKey } from '@recued/contracts';

import { createRecipeChainRuleAdmission } from '../chain-evidence.js';
import { chainStepSignature } from '../chain-signature.js';
import { createChainEvidenceStore } from '../storage/chain-evidence-store.js';
import { createChainRuleStore, type ChainRuleStore } from '../storage/chain-rule-store.js';

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const RECIPE: ChainRecipeKey = { recipe_id: 'pay-bills', started: 'by_hand' };
const DAY = 24 * 60 * 60 * 1000;

const stores = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const evidence = createChainEvidenceStore(db);
  const rules = createChainRuleStore(db, evidence);
  return { evidence, rules };
};

/** One run of the recipe that asked, was approved as proposed, and ran: one occasion of its key. */
const approvedRun = async (s: ReturnType<typeof stores>, n: number, at: number) => {
  const run_id = `run-${String(n)}`;
  await s.evidence.openRunRequest({ run_id, recipe: RECIPE, name: 'Pay the bills', at });
  await s.evidence.recordAnswer({
    checkpoint_id: `cp-${String(n)}`, run_id, answer: 'approved', at,
    signature: chainStepSignature({ recipe_id: RECIPE.recipe_id, ingredient: 'pub/pay', operation_id: 'charge', destructive: false, args: { to: 'acct_ana' } }),
  });
  s.evidence.runSettled(run_id, 'ran', at);
  return s.rules.learnForRun(run_id, at);
};

describe('D-410 slice 1c — a refusal resets the learning it was part of', () => {
  it('three approved runs teach the recipe\'s key; a refusal before the third starts the count again', async () => {
    const taught = stores();
    const start = 1_900_000_000_000;
    await approvedRun(taught, 1, start);
    await approvedRun(taught, 2, start + DAY);
    expect((await approvedRun(taught, 3, start + 2 * DAY)).suggested).toBe(true);

    const refused = stores();
    await approvedRun(refused, 1, start);
    await approvedRun(refused, 2, start + DAY);
    // As the gate's hook does: the recipe's key, reset as of the refusal.
    refused.rules.resetForRefusal(chainRecipeKeyHash(RECIPE), start + DAY + 1);
    expect((await approvedRun(refused, 3, start + 2 * DAY)).suggested).toBe(false);
    await approvedRun(refused, 4, start + 3 * DAY);
    expect((await approvedRun(refused, 5, start + 4 * DAY)).suggested).toBe(true);
  });

  it('the run\'s hook resets its own key, once per refusal, and a store that throws changes no refusal', () => {
    const resets: Array<[string, number]> = [];
    const rules = { resetForRefusal: (key: string, at: number) => { resets.push([key, at]); } } as unknown as ChainRuleStore;
    const hooks = createRecipeChainRuleAdmission({ rules, recipe: RECIPE, run_id: 'run-9', recipe_source_hash: 'h', now: () => 42 });
    hooks.refused!({ slug: 'pub/pay', operation_id: 'charge' });
    expect(resets).toEqual([[chainRecipeKeyHash(RECIPE), 42]]);
    const throwing = createRecipeChainRuleAdmission({
      rules: { resetForRefusal: vi.fn(() => { throw new Error('locked'); }) } as unknown as ChainRuleStore,
      recipe: RECIPE, run_id: 'run-9', recipe_source_hash: 'h',
    });
    expect(() => throwing.refused!({ slug: 'pub/pay' })).not.toThrow();
  });
});
