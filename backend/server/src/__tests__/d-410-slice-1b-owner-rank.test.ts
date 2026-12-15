/** D-410 slice 1b — the owner's own action rank for an op, a field of its own on D-211's row (§3.4, 9).
 *
 *  Raising needs no confirmation; going below Recued's proposal needs one, after the owner is told in plain words what
 *  it unlocks. The proposal is the op's declaration's, not the owner's previous row. The row keeps the rank, D-211's
 *  update review asks about it again, and the log keeps what the owner was told. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, OWNER_OPERATION_SCOPE, RpcError, readOwnerOperationOverride,
  type IngredientManifest, type OpTermDeclaration,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';

import { makeContractHandlers } from '../contract-handler.js';
import { createContractScanFn, createContractStore, type ContractStore } from '../storage/contract-store.js';

const SLUG = 'acme/pay';
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};
const manifest: IngredientManifest = {
  slug: SLUG, name: 'Acme Pay', description: 'D-410 slice 1b fixture', author: 'acme', kind: 'connection', category: 'action',
  risk_tier: 'read', input: {}, output: {},
  operations: {
    transfer: { operation_id: `${SLUG}.transfer`, risk_tier: 'write', terms: [PAY_OUT] },
    note: { operation_id: `${SLUG}.note`, risk_tier: 'write' },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' },
    executes: { transfer: { kind: 'rest', method: 'POST', path_template: '/t' }, note: { kind: 'rest', method: 'POST', path_template: '/n' } } } },
} as unknown as IngredientManifest;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const store: ContractStore = createContractStore(db, { now: () => 1_764_000_000_000 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const logged: { action: string; target: string; detail: Record<string, unknown> }[] = [];
  const auditLog = {
    logActivity: async (activity: { action: string; target: string; detail?: string }) => {
      logged.push({ action: activity.action, target: activity.target,
        detail: activity.detail ? JSON.parse(activity.detail) as Record<string, unknown> : {} });
    },
  } as unknown as AuditLogStore;
  const slice = makeContractHandlers({
    store, getManifest: (slug) => (slug === SLUG ? manifest : null), listManifests: () => [manifest], auditLog,
  });
  if (!slice) throw new Error('contract handlers not created');
  const upsert = (operation_id: string, policy: Record<string, unknown>) =>
    slice.handlers['collection.operation.upsertOwnerOverride']({ ingredient_id: SLUG, operation_id, policy } as never, undefined as never);
  return { store, upsert, logged };
};

const refusal = async (promise: Promise<unknown>): Promise<RpcError> => {
  try { await promise; } catch (error) { if (error instanceof RpcError) return error; throw error; }
  throw new Error('expected a refusal');
};

describe('D-410 slice 1b — the owner\'s rank for an op', () => {
  it('below Recued\'s proposal is refused until confirmed, naming what it unlocks and what still asks; nothing is stored', async () => {
    const { store, upsert } = harness();
    const error = await refusal(upsert(`${SLUG}.transfer`, { rank: 3 }));
    expect(error.code).toBe('owner_operation_rank_below_proposal_confirm');
    expect(error.details).toMatchObject({ proposal: 5, proposal_because: 'Pay out', rank: 3 });
    expect(String((error.details as { unlocks: string }).unlocks))
      .toContain('It still asks every time: Pay out asks until you lift it, whatever its rank.');
    expect(store.get(OWNER_OPERATION_SCOPE, [SLUG, `${SLUG}.transfer`])).toBeNull();
  });

  it('confirmed, the row keeps the rank, never the confirmation, and the log keeps what the owner was told', async () => {
    const { store, upsert, logged } = harness();
    const view = await upsert(`${SLUG}.transfer`, { rank: 3, confirm_rank_below_proposal: true });
    expect(view).toMatchObject({ rank: 3, policy: { rank: 3 } });
    const row = store.get(OWNER_OPERATION_SCOPE, [SLUG, `${SLUG}.transfer`]);
    expect(row?.value).toMatchObject({ rank: 3 });
    expect(row?.value).not.toHaveProperty('confirm_rank_below_proposal');
    expect(readOwnerOperationOverride({ scan: createContractScanFn(store), ingredient_id: SLUG, operation_id: `${SLUG}.transfer` }))
      .toEqual({ rank: 3 });
    expect(logged.at(-1)).toMatchObject({ action: 'owner_operation_override_written', detail: { rank_proposal: 5 } });
    expect(String(logged.at(-1)?.detail.told)).toContain('Recued ranks this op 5, pay or delete (Pay out).');
  });

  it('at or above the proposal needs no confirmation, and tells nothing', async () => {
    const { upsert, logged } = harness();
    await expect(upsert(`${SLUG}.note`, { rank: 5 })).resolves.toMatchObject({ rank: 5 });
    await expect(upsert(`${SLUG}.note`, { rank: 4 })).resolves.toMatchObject({ rank: 4 });
    expect(logged.at(-1)?.detail).not.toHaveProperty('told');
    // The proposal, not the owner's last row: 4 is the op's own, so moving back to it from 5 asks nothing.
  });

  it('a rank that is not one is refused', async () => {
    const { upsert } = harness();
    for (const rank of [0, 6, 2.5, '3']) {
      expect((await refusal(upsert(`${SLUG}.note`, { rank }))).code).toBe('bad_request');
    }
  });

  it('a rank alone is a policy, beside a risk or an approval', async () => {
    const { upsert } = harness();
    await expect(upsert(`${SLUG}.note`, {})).rejects.toMatchObject({ code: 'bad_request' });
    await expect(upsert(`${SLUG}.note`, { rank: 4, approval: 'always' })).resolves.toMatchObject({ rank: 4, approval: 'always' });
  });
});
