/** D-419 slice 3 (§5.8, G3, G4) — a pack's action called by a goal's own turn, at the gateway: what sends or changes something
 *  asks its owner every time, whatever the action's setting or theirs lets go, and a read goes as any read does. Each ask is
 *  paired with the same call from the owner's own run, which the setting does let go, so none passes by everything asking. */
import { describe, expect, it } from 'vitest';
import { goalTurnSource, isPreflightRequiredSignal, reviewedEachTime, resolveQualityGateDecision, standingClosureAdmits,
  type ExecutionSource, type IngredientManifest, type OperationSpec, type PreflightRequiredSignal } from '@recued/contracts';

import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext } from '../types.js';

const GOAL = goalTurnSource({ goal_id: 'goal_00001', wake_id: 'w', uses: { kinds: [], packs: ['pub.cat'] } }, { chat_session_id: 'goal_goal_00001', turn_id: 't' });
/** The owner's own run, started by hand. */
const OWNER: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'tok' };
const CONTRACT: ExecutionSource = { channel: 'chat', actor: 'contracted_user', chat_session_id: 's', user_id: 'u1', contract_id: 'k1' };
/** What the owner set for that action themselves. */
const ruled = (value: Record<string, unknown>): Partial<ExecutionContext> => ({
  contractScan: ((scope: string) => (scope === 'owner_operation' ? [{ segments: ['pub/cat', 'pub/cat.x'], value }] : [])) as never });

/** What a call came to: it went, or it was held, with what its approval would say of it. */
const call = async (source: ExecutionSource, op: Partial<OperationSpec>, over: Partial<ExecutionContext> = {}, admitted = false) => {
  const operation = { operation_id: 'pub/cat.x', risk_tier: 'write', groups: ['g'], ...op } as OperationSpec;
  const manifest = { slug: 'pub/cat', name: 'Catalog', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
    operations: { x: operation }, surfaces: { api: { executes: { x: { kind: 'rest', method: 'POST', path_template: '/x' } } } } } as unknown as IngredientManifest;
  let went = 0;
  const ctx = { recipe: { recipe_id: 'r1' }, stores: {}, execution_source: source, connectionProfileResolver: () => ({ allowed_operations: ['x'] }), cliReachabilityResolver: () => true,
    ingredientExecutor: async () => { went += 1; return { ok: true }; }, onGatewayCall: () => {}, ...over } as unknown as ExecutionContext;
  let held: PreflightRequiredSignal | undefined; let refused: string | undefined;
  try {
    await runCatalogOperation(ctx, manifest, 'pub/cat', { operation: 'x', connection: 'c' }, 'primary', undefined, undefined, (admitted
      ? { preflight_admitted: true, preflight_approved_target: { ingredient_slug: 'pub/cat', operation_id: 'pub/cat.x', connection_name: 'primary' } } : undefined) as never);
  } catch (error) { if (isPreflightRequiredSignal(error)) held = error as PreflightRequiredSignal; else refused = (error as Error).message; }
  return { went, held, refused };
};

describe('D-419 — what a goal\'s turn asks at the gateway', () => {
  it.each<[string, Partial<OperationSpec>]>([
    ['an action whose own setting never asks', { risk_tier: 'write', approval: 'never' }],
    ['an ordinary change', { risk_tier: 'write' }],
  ])('⛔ %s: a goal\'s is held, the owner\'s own goes', async (_name, op) => {
    const goal = await call(GOAL, op);
    expect(goal.went).toBe(0); expect(goal.held).toMatchObject({ tool_slug: 'pub/cat.x', risk_tier: 'write' });
    expect(goal.held!.authorization_provenance).toMatchObject({ lift_reason: 'review_goal' });
    expect(await call(OWNER, op)).toMatchObject({ went: 1, held: undefined });
  });

  it('⛔ its approval never offers "never ask again", which would promise what it cannot do', async () => {
    const op = { risk_tier: 'write', approval: 'always' } as const;
    expect((await call(CONTRACT, op)).held!.owner_override_offer).toMatchObject({ kind: 'relax_to_ask' });
    expect((await call(GOAL, op)).held!.owner_override_offer).toBeUndefined();
  });

  it('a read goes by itself, and one marked to ask every time asks', async () => {
    expect(await call(GOAL, { risk_tier: 'read' })).toMatchObject({ went: 1, held: undefined });
    expect(await call(GOAL, { risk_tier: 'read', approval: 'always' })).toMatchObject({ went: 0, held: expect.anything() });
    // So does one its owner counts as a change.
    expect(await call(GOAL, { risk_tier: 'read' }, ruled({ risk: 'write' }))).toMatchObject({ went: 0, held: expect.anything() });
  });

  it('their yes runs it once', async () => { expect(await call(GOAL, { risk_tier: 'write' }, {}, true)).toMatchObject({ went: 1, held: undefined }); });

  it('⛔ what is refused to it stays refused: a goal asks for nothing its owner turned off', async () => {
    expect(await call(GOAL, { risk_tier: 'write' }, { connectionProfileResolver: () => ({ allowed_operations: [] }) as never })).toMatchObject({ went: 0, held: undefined, refused: expect.any(String) });
  });
});

describe('⛔ D-419 — nothing stands in for the owner\'s yes to a goal', () => {
  it('no permission given for a chat, no standing one of a contract, no quality rule', () => {
    expect(reviewedEachTime('review_goal')).toBe(true); expect(reviewedEachTime(undefined)).toBe(false);
    const snapshot = { contract_id: 'k1', standing_closure_operation_ids: ['pub/cat.x'] } as never; const source = { ...OWNER, contract_id: 'k1' } as ExecutionSource;
    expect(standingClosureAdmits(snapshot, source, 'pub/cat.x', 'write', undefined)).toBe(true); expect(standingClosureAdmits(snapshot, source, 'pub/cat.x', 'write', 'review_goal')).toBe(false);
    const gate = (lift_reason?: 'review_goal') => resolveQualityGateDecision({ authorization_provenance: { pre_lift_approval: 'never', ...(lift_reason !== undefined ? { lift_reason } : {}) },
      qualityDelegationMatches: true, switches: { switch_a: true, switch_b: true } } as never);
    expect(gate('review_goal')).not.toEqual(gate());
  });
});
