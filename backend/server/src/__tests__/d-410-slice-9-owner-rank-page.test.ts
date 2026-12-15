/** D-410 slice 9 — the owner's rank on the pack's page (§3.4, 9; §17.1): the server's side.
 *
 *  The page shows Recued's proposal beside the owner's rank, and what a rank below it unlocks, as the owner was told.
 *  A write replaces the owner's row, so every write carries the rank the row holds: the page's when the owner changes
 *  a Risk, an Approval or a lift, and an ask's standing answer ("never ask"). A rank asks only when it unlocks more
 *  than the owner was told: carried as it is, or raised, it asks nothing; lowered, or once what it unlocks reads
 *  differently (a pack update), it asks again. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, OWNER_OPERATION_SCOPE, RpcError, operationSpecHash,
  type IngredientManifest, type OpTermDeclaration, type OwnerOperationIngredientView, type OwnerOperationView,
  type PreflightOverrideOffer,
} from '@recued/contracts';
import { createAuditLogStore, type ActivityEntry, type AuditEntry, type AuditLogStore } from '@recued/storage';

import { makeContractHandlers } from '../contract-handler.js';
import { createPreflightOwnerOverride } from '../preflight-owner-override.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { ensureSourceDependencyEntitySchema } from '../storage/source-dependency-entity-store.js';
import { createSQLiteCollection } from '../sqlite-collection.js';

const SLUG = 'acme/pay';
const TRANSFER = `${SLUG}.transfer`;
const NOTE = `${SLUG}.note`;
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};
const manifestWith = (payOut: OpTermDeclaration): IngredientManifest => ({
  slug: SLUG, name: 'Acme Pay', description: 'D-410 slice 9 fixture', author: 'acme', kind: 'connection', category: 'action',
  risk_tier: 'read', input: {}, output: {},
  operations: {
    transfer: { operation_id: TRANSFER, risk_tier: 'write', terms: [payOut] },
    note: { operation_id: NOTE, risk_tier: 'write' },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.com', auth: { kind: 'none' },
    executes: { transfer: { kind: 'rest', method: 'POST', path_template: '/t' }, note: { kind: 'rest', method: 'POST', path_template: '/n' } } } },
} as unknown as IngredientManifest);

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureSourceDependencyEntitySchema(db);
  const store: ContractStore = createContractStore(db, { now: () => 1_764_000_000_000 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const audit = createAuditLogStore(createSQLiteCollection<AuditEntry>(db, 'audit_log'),
    createSQLiteCollection<ActivityEntry>(db, 'activities'));
  const logged: { action: string; detail: Record<string, unknown> }[] = [];
  const auditLog = {
    ...audit,
    get: audit.get.bind(audit),
    logActivity: async (activity: { action: string; target: string; detail?: string }) => {
      logged.push({ action: activity.action, detail: activity.detail ? JSON.parse(activity.detail) as Record<string, unknown> : {} });
    },
  } as unknown as AuditLogStore;
  const world = { manifest: manifestWith(PAY_OUT) };
  const deps = { store, getManifest: (slug: string) => (slug === SLUG ? world.manifest : null), listManifests: () => [world.manifest], auditLog };
  const slice = makeContractHandlers(deps);
  if (!slice) throw new Error('contract handlers not created');
  const upsert = (operation_id: string, policy: Record<string, unknown>) =>
    slice.handlers['collection.operation.upsertOwnerOverride']({ ingredient_id: SLUG, operation_id, policy } as never, undefined as never) as Promise<OwnerOperationView>;
  const listed = async (): Promise<OwnerOperationView[]> =>
    ((await slice.handlers['collection.operation.listOwnerOverrides']({ ingredient_id: SLUG } as never, undefined as never)) as { overrides: OwnerOperationView[] }).overrides;
  const operations = async (): Promise<OwnerOperationIngredientView[]> =>
    ((await slice.handlers['collection.operation.listOperations']({} as never, undefined as never)) as { ingredients: OwnerOperationIngredientView[] }).ingredients;
  const row = (operation_id: string) => store.get(OWNER_OPERATION_SCOPE, [SLUG, operation_id])?.value as Record<string, unknown> | undefined;
  return { db, store, audit, deps, world, upsert, listed, operations, row, logged };
};

const refusal = async (promise: Promise<unknown>): Promise<RpcError> => {
  try { await promise; } catch (error) { if (error instanceof RpcError) return error; throw error; }
  throw new Error('expected a refusal');
};

describe('D-410 slice 9 — the owner\'s rank on the pack\'s page, at the server', () => {
  it('lists Recued\'s proposal for every op, with why', async () => {
    const { operations } = harness();
    const [acme] = await operations();
    expect(acme?.operations).toEqual([
      expect.objectContaining({ operation_id: NOTE, rank_proposal: { rank: 4, because: 'a write that declares no term, so it may reach anyone' } }),
      expect.objectContaining({ operation_id: TRANSFER, rank_proposal: { rank: 5, because: 'Pay out' } }),
    ]);
  });

  it('lists, for an op that declares a term and writes, Recued\'s checks it makes, which the owner\'s may stand in for', async () => {
    const { operations, world } = harness();
    // A payout that reads no record of its own: one payout per bill, against Recued's own ledger, is the one it makes.
    let [acme] = await operations();
    expect(acme?.operations.find((operation) => operation.operation_id === TRANSFER)?.recued_checks).toEqual(['twice']);
    // One that declares no term takes none yet: a check of the owner's on it is refused (part 1).
    expect(acme?.operations.find((operation) => operation.operation_id === NOTE)).not.toHaveProperty('recued_checks');
    // One that reads its bill makes each check that read allows.
    world.manifest = manifestWith({ ...PAY_OUT, settles: { record: 'bill', from: { arg: 'bill_id' },
      read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
        done: ['paid'] } } } as OpTermDeclaration);
    [acme] = await operations();
    expect(acme?.operations.find((operation) => operation.operation_id === TRANSFER)?.recued_checks).toEqual(['payee', 'amount', 'twice']);
    // A read moves nothing, and takes none, whatever it declares.
    const base = manifestWith(PAY_OUT) as unknown as { operations: Record<string, unknown>; surfaces: { api: { executes: Record<string, unknown> } } };
    world.manifest = { ...base, operations: { ...base.operations,
      lookup: { operation_id: `${SLUG}.lookup`, risk_tier: 'read', terms: [PAY_OUT] } },
      surfaces: { api: { ...base.surfaces.api, executes: { ...base.surfaces.api.executes,
        lookup: { kind: 'rest', method: 'GET', path_template: '/l' } } } } } as unknown as IngredientManifest;
    [acme] = await operations();
    const lookup = acme?.operations.find((operation) => operation.operation_id === `${SLUG}.lookup`);
    expect(lookup).toBeDefined();
    expect(lookup).not.toHaveProperty('recued_checks');
  });

  it('a rank below the proposal keeps what the owner was told, on the row and in its view', async () => {
    const { upsert, listed, row } = harness();
    const error = await refusal(upsert(TRANSFER, { rank: 3 }));
    const unlocks = (error.details as { unlocks: string }).unlocks;
    const view = await upsert(TRANSFER, { rank: 3, confirm_rank_below_proposal: true });
    expect(view.rank_words).toBe(unlocks);
    expect(row(TRANSFER)).toMatchObject({ rank: 3, rank_words: unlocks });
    expect((await listed())[0]).toMatchObject({ operation_id: TRANSFER, rank: 3, rank_words: unlocks });
    // At or above it, nothing is kept: there is nothing it unlocks.
    await upsert(NOTE, { rank: 5 });
    expect(row(NOTE)).not.toHaveProperty('rank_words');
  });

  it('a rank carried beside a change of approval, risk or lift asks nothing, and the log says nothing was told', async () => {
    const { upsert, row, logged } = harness();
    await upsert(TRANSFER, { rank: 3, confirm_rank_below_proposal: true });
    expect(logged.at(-1)?.detail).toHaveProperty('told');
    await expect(upsert(TRANSFER, { rank: 3, approval: 'always' })).resolves.toMatchObject({ rank: 3, approval: 'always' });
    expect(logged.at(-1)?.detail).not.toHaveProperty('told');
    await expect(upsert(TRANSFER, { rank: 3, approval: 'always', lift: 'known', lift_on: 'owner_word', confirm_lift: true }))
      .resolves.toMatchObject({ rank: 3, lift: 'known' });
    expect(row(TRANSFER)).toMatchObject({ rank: 3, approval: 'always', lift: 'known' });
    // A page never sends the words: one sent is dropped, and the server's own are kept.
    await upsert(TRANSFER, { rank: 3, rank_words: 'nothing at all' });
    expect(String(row(TRANSFER)?.rank_words)).toContain('Recued ranks this op 5');
  });

  it('a lower rank asks again; a raise that stays below asks nothing and keeps what it unlocks now', async () => {
    const { upsert, row } = harness();
    await upsert(TRANSFER, { rank: 3, confirm_rank_below_proposal: true });
    expect((await refusal(upsert(TRANSFER, { rank: 2 }))).code).toBe('owner_operation_rank_below_proposal_confirm');
    await upsert(TRANSFER, { rank: 2, confirm_rank_below_proposal: true });
    await expect(upsert(TRANSFER, { rank: 4 })).resolves.toMatchObject({ rank: 4 });
    expect(String(row(TRANSFER)?.rank_words)).toContain('At 4,');
  });

  it('once what it unlocks reads differently, the same rank asks again', async () => {
    const { upsert, world } = harness();
    await upsert(TRANSFER, { rank: 3, confirm_rank_below_proposal: true });
    // A pack update leaves out the payout's amount: it still ranks 5, and now also asks while its declaration is short.
    const { measure: _measure, ...withoutMeasure } = PAY_OUT;
    world.manifest = manifestWith(withoutMeasure as OpTermDeclaration);
    const error = await refusal(upsert(TRANSFER, { rank: 3, approval: 'always' }));
    expect(error.code).toBe('owner_operation_rank_below_proposal_confirm');
    expect(String((error.details as { unlocks: string }).unlocks)).toContain('leaves out a piece its term needs');
  });

  it('an ask\'s standing answer ("never ask") keeps a rank the owner set below Recued\'s, rather than failing', async () => {
    const { upsert, row, deps, audit } = harness();
    // A write whose risk the owner lowered to read, so it may never ask, and ranked below Recued's 4.
    await upsert(NOTE, { risk: 'read', confirm_risk_downgrade: true, rank: 2, confirm_rank_below_proposal: true });
    await audit.append({ run_id: 'run-1', recipe_id: 'fixture-recipe', recipe_hash: 'a'.repeat(64), started_at: 1, finished_at: 1,
      duration_ms: 0, commit_status: 'awaiting_approval', checkpoint_id: 'held-1', config_snapshot: {}, errors: [], trigger_url: null,
      trigger_source: 'user', instance_id: null } as unknown as AuditEntry);
    const standing = createPreflightOwnerOverride(deps);
    const offer: PreflightOverrideOffer = { kind: 'never_ask', ingredient_id: SLUG, operation_id: NOTE,
      op_hash: operationSpecHash(deps.getManifest(SLUG)!.operations!.note!), approval: 'never' };
    await standing.apply(offer, { decision_id: 'decision-1', answered_at: 2, holds: [{ run_id: 'run-1', checkpoint_id: 'held-1' }],
      policy_revision: standing.capturePolicy(offer)! });
    expect(row(NOTE)).toMatchObject({ risk: 'read', rank: 2, approval: 'never' });
  });
});
