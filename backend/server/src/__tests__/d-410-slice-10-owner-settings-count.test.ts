/** D-410 slice 10, the digest's third step, its second part (§8; §3.4, 9; §3.8) — how many of the owner's own settings
 *  stand apart from Recued's proposals, counted from the contract store as the gate reads it: each row written through
 *  the owner's own rpc, as the pack's page writes it.
 *
 *  An action ranked below Recued's proposal counts, one at it does not; a lift counts while it was written for the
 *  action's terms as they are. Recued's checks turned off, or with one of the owner's in their place, count by action and
 *  kind, one with the owner's in its place not as turned off too, and the owner's checks that replace none count as
 *  added; a pack update that changes the terms brings Recued's checks back and sets the lift aside, so the owner's
 *  checks only add. An action its pack no longer declares, a pack not loaded, and a row that cannot be read count
 *  nothing; a pack that cannot be read leaves the count unread, never a smaller one. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, OWNER_CHECK_SCOPE, OWNER_OPERATION_SCOPE, opLiftTermsHash, operationTermsOf,
  type IngredientManifest, type OpTermDeclaration, type OwnerCheckInput, type OwnerSettingsCount,
} from '@recued/contracts';

import { makeContractHandlers } from '../contract-handler.js';
import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { countOwnerSettings } from '../owner-settings-count.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { ensureSourceDependencyEntitySchema } from '../storage/source-dependency-entity-store.js';
import type { WsClient } from '../ws-server.js';

const PAY = 'acme/payouts';
/** A Pay out, which asks every time: Recued proposes 5. */
const TRANSFER = `${PAY}.pay`;
/** A write that declares no term: Recued proposes 4. */
const NOTE = `${PAY}.note`;
const ERP = 'acme/erp';
/** A simple ingredient's one action, by its slug: a write, which Recued proposes at 4. */
const NOTIFY = 'acme/notify';
const payOut = (currency: string): OpTermDeclaration => ({
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: currency }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: currency, done: ['paid'] },
  },
});
const payouts = (terms: readonly OpTermDeclaration[], withPay = true): IngredientManifest => ({
  slug: PAY, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    ...(withPay ? { pay: { operation_id: TRANSFER, risk_tier: 'write', approval: 'ask', terms } } : {}),
    'bill.get': { operation_id: `${PAY}.bill.get`, risk_tier: 'read', approval: 'never' },
    note: { operation_id: NOTE, risk_tier: 'write' },
  },
} as unknown as IngredientManifest);
const erp = {
  slug: ERP, name: 'ERP', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: { 'approval.get': { operation_id: `${ERP}.approval.get`, risk_tier: 'read', approval: 'never' } },
} as unknown as IngredientManifest;
const notify = {
  slug: NOTIFY, name: 'Notify', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'write',
  input: {}, output: {},
} as unknown as IngredientManifest;
/** Finance's approval in the ERP, read for the bill: the payee and at most the amount approved. */
const finance = (check_id: string, replaces?: OwnerCheckInput['replaces']): OwnerCheckInput => ({
  check_id, name: `Finance's approval (${check_id})`,
  ...(replaces !== undefined ? { replaces } : {}),
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
  ],
  evidence_id: 'id',
});
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;
const NONE: OwnerSettingsCount = { ranked_below: 0, lifted: 0, checks_off: 0, checks_in_place: 0, checks_added: 0 };

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureSourceDependencyEntitySchema(db);
  const store: ContractStore = createContractStore(db, { now: () => 1_764_000_000_000 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const world: { payouts: IngredientManifest | null } = { payouts: payouts([payOut('USD')]) };
  const getManifest = (slug: string): IngredientManifest | null =>
    slug === PAY ? world.payouts : slug === ERP ? erp : slug === NOTIFY ? notify : null;
  const ops = makeContractHandlers({ store, getManifest, listManifests: () => [world.payouts, erp, notify].filter((one) => one !== null) } as never);
  const checks = makeOwnerCheckRpcHandlers({ store, getManifest, now: () => 7 });
  if (ops === undefined || ops === null || checks === undefined) throw new Error('no handlers');
  return {
    world,
    count: () => countOwnerSettings({ store, getManifest }),
    rank: (ingredient_id: string, operation_id: string, policy: Record<string, unknown>) =>
      ops.handlers['collection.operation.upsertOwnerOverride']({ ingredient_id, operation_id, policy } as never, undefined as never),
    check: (check: OwnerCheckInput) => checks.handlers['collection.operation.upsertOwnerCheck'](
      { ingredient_id: PAY, operation_id: TRANSFER, check, confirm: true } as never, owner),
  };
};

describe('D-410 slice 10 — how many of the owner\'s own settings stand apart from Recued\'s proposals (§8)', () => {
  it('none set: none of each', () => {
    expect(harness().count()).toEqual(NONE);
  });

  it('an action ranked below Recued\'s proposal counts, a simple ingredient\'s by its slug; one at the proposal does not', async () => {
    const h = harness();
    await h.rank(PAY, TRANSFER, { rank: 3, confirm_rank_below_proposal: true });
    await h.rank(PAY, NOTE, { rank: 4 });
    expect(h.count()).toEqual({ ...NONE, ranked_below: 1 });
    await h.rank(NOTIFY, NOTIFY, { rank: 2, confirm_rank_below_proposal: true });
    expect(h.count()).toEqual({ ...NONE, ranked_below: 2 });
    // Raised to the proposal, it stands with Recued's.
    await h.rank(PAY, TRANSFER, { rank: 5 });
    expect(h.count()).toEqual({ ...NONE, ranked_below: 1 });
  });

  it('a lift counts while it was written for the action\'s terms as they are: a pack update that changes them sets it '
    + 'aside, and the rank below the proposal still counts; an action its pack no longer declares, or a pack not loaded, '
    + 'counts nothing', async () => {
    const h = harness();
    await h.rank(PAY, TRANSFER, { rank: 3, confirm_rank_below_proposal: true, lift: 'known', lift_on: 'owner_word', confirm_lift: true });
    expect(h.count()).toEqual({ ...NONE, ranked_below: 1, lifted: 1 });
    h.world.payouts = payouts([payOut('EUR')]);
    expect(h.count()).toEqual({ ...NONE, ranked_below: 1 });
    h.world.payouts = payouts([payOut('USD')], false);
    expect(h.count()).toEqual(NONE);
    h.world.payouts = null;
    expect(h.count()).toEqual(NONE);
  });

  it('Recued\'s checks turned off, or with the owner\'s in their place, count by action and kind, one with the owner\'s in '
    + 'its place not as turned off too; the owner\'s that replace none count as added; a pack update brings Recued\'s back, '
    + 'so the owner\'s only add', async () => {
    const h = harness();
    await h.check({ check_id: 'payee-off', name: 'No payee check', replaces: ['payee'] });
    expect(h.count()).toEqual({ ...NONE, checks_off: 1 });
    await h.check(finance('amount', ['amount']));
    expect(h.count()).toEqual({ ...NONE, checks_off: 1, checks_in_place: 1 });
    await h.check(finance('adds'));
    expect(h.count()).toEqual({ ...NONE, checks_off: 1, checks_in_place: 1, checks_added: 1 });
    // The payee's check, turned off, now has one of the owner's in its place: counted once, in place.
    await h.check(finance('payee', ['payee']));
    expect(h.count()).toEqual({ ...NONE, checks_in_place: 2, checks_added: 1 });
    // A second of the owner's in place of the amount's is the same check of Recued's.
    await h.check(finance('amount-too', ['amount']));
    expect(h.count()).toEqual({ ...NONE, checks_in_place: 2, checks_added: 1 });
    h.world.payouts = payouts([payOut('EUR')]);
    expect(h.count()).toEqual({ ...NONE, checks_added: 4 });
  });

  it('a row that cannot be read counts nothing: a check (which refuses every call of its action), a check or an action\'s '
    + 'row under a longer key, a rank that is no rank, and a lift without all of its parts', () => {
    const manifest = payouts([payOut('USD')]);
    const terms_hash = opLiftTermsHash(operationTermsOf(manifest, 'pay'));
    const rows: Record<string, Array<{ scope: string; segments: string[]; value: unknown; written_at: number }>> = {
      [OWNER_CHECK_SCOPE]: [
        { scope: OWNER_CHECK_SCOPE, segments: [PAY, TRANSFER, 'broken'], value: { name: 'Broken' }, written_at: 1 },
        { scope: OWNER_CHECK_SCOPE, segments: [PAY, TRANSFER, 'deep', 'er'], value: { name: 'Deeper', terms_hash, replaces: ['payee'] },
          written_at: 1 },
      ],
      [OWNER_OPERATION_SCOPE]: [
        { scope: OWNER_OPERATION_SCOPE, segments: [PAY, TRANSFER, 'extra'], value: { rank: 1 }, written_at: 1 },
        { scope: OWNER_OPERATION_SCOPE, segments: [PAY, NOTE], value: { rank: '1' }, written_at: 1 },
        { scope: OWNER_OPERATION_SCOPE, segments: [PAY, TRANSFER], value: { lift: 'known', lift_terms_hash: terms_hash }, written_at: 1 },
        { scope: OWNER_OPERATION_SCOPE, segments: [PAY, `${PAY}.bill.get`],
          value: { lift: 'everything', lift_on: 'owner_word', lift_terms_hash: opLiftTermsHash(operationTermsOf(manifest, 'bill.get')) },
          written_at: 1 },
      ],
    };
    const count = countOwnerSettings({ store: { scan: (scope) => rows[scope] ?? [] },
      getManifest: (slug) => (slug === PAY ? manifest : null) });
    expect(count).toEqual(NONE);
    // The same lift, whole, counts: what made the others nothing was the part they lacked.
    rows[OWNER_OPERATION_SCOPE]!.push({ scope: OWNER_OPERATION_SCOPE, segments: [PAY, NOTE],
      value: { lift: 'known', lift_on: 'owner_word', lift_terms_hash: opLiftTermsHash(operationTermsOf(manifest, 'note')) }, written_at: 1 });
    expect(countOwnerSettings({ store: { scan: (scope) => rows[scope] ?? [] }, getManifest: (slug) => (slug === PAY ? manifest : null) }))
      .toEqual({ ...NONE, lifted: 1 });
  });

  it('a pack that cannot be read leaves the count unread: never a smaller one', () => {
    const rows = [{ scope: OWNER_OPERATION_SCOPE, segments: [PAY, TRANSFER], value: { rank: 3 }, written_at: 1 }];
    expect(() => countOwnerSettings({ store: { scan: (scope) => (scope === OWNER_OPERATION_SCOPE ? rows : []) },
      getManifest: () => { throw new Error('the catalog is being reloaded'); } })).toThrow('the catalog is being reloaded');
  });
});
