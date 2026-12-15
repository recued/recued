/** D-410 ruling 16 — the owner writes their own checks for an op (§3.8): `collection.operation.upsertOwnerCheck`,
 *  `listOwnerChecks` and `deleteOwnerCheck`, the owner's alone from a paired webclient.
 *
 *  A check that only adds is written as it is. One in place of Recued's, or one turning Recued's off, is written only
 *  past its warning in the server's words, which the row and the log keep; written again as it was, it asks nothing.
 *  One that would vouch for any call, reads with an op that is not a read, or names a source that is not installed, is
 *  refused saying why. A pack update sets aside what it replaces, which the list says. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, OWNER_CHECK_SCOPE, RpcError, getMailFactBuiltinType, readOwnerChecks,
  type IngredientManifest, type OpTermDeclaration, type OwnerCheckInput,
} from '@recued/contracts';

import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { createContractScanFn, createContractStore } from '../storage/contract-store.js';
import type { WsClient } from '../ws-server.js';

const SLUG = 'acme/payouts';
const OP_ID = `${SLUG}.pay`;
const ERP = 'acme/erp';
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const payouts = (terms: readonly OpTermDeclaration[]) => ({
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    pay: { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', terms },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never' },
    'bill.void': { operation_id: `${SLUG}.bill.void`, risk_tier: 'write' },
  },
} as unknown as IngredientManifest);
const erp = {
  slug: ERP, name: 'ERP', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    'approval.get': { operation_id: `${ERP}.approval.get`, risk_tier: 'read', approval: 'never' },
    'approval.create': { operation_id: `${ERP}.approval.create`, risk_tier: 'write' },
  },
} as unknown as IngredientManifest;
const FINANCE: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
  ],
  evidence_id: 'id',
};
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = (opts: { readonly mailFacts?: boolean } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const store = createContractStore(db, { now: () => 1_764_000_000_000 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const world = { terms: [PAY_OUT] as readonly OpTermDeclaration[] };
  const logged: Array<{ action: string; target: string; detail: Record<string, unknown> }> = [];
  const slice = makeOwnerCheckRpcHandlers({
    store, getManifest: (slug) => (slug === SLUG ? payouts(world.terms) : slug === ERP ? erp : null), now: () => 7,
    // D-410 ruling 16, part 2 — the mail fact types this server keeps: the built-in ones.
    ...(opts.mailFacts === false ? {} : { mailFactType: (type: string) => getMailFactBuiltinType(type) }),
    auditLog: { logActivity: async (entry: { action: string; target: string; detail?: string }) => {
      logged.push({ action: entry.action, target: entry.target, detail: JSON.parse(entry.detail ?? '{}') as Record<string, unknown> });
    } } as never,
  });
  if (slice === undefined) throw new Error('no slice');
  const upsert = (check: unknown, extra: Record<string, unknown> = {}, client: WsClient = owner, operation_id = OP_ID) =>
    slice.handlers['collection.operation.upsertOwnerCheck']({ ingredient_id: SLUG, operation_id, check, ...extra } as never, client);
  const list = () => slice.handlers['collection.operation.listOwnerChecks']({ ingredient_id: SLUG } as never, owner);
  const remove = (check_id: string) =>
    slice.handlers['collection.operation.deleteOwnerCheck']({ ingredient_id: SLUG, operation_id: OP_ID, check_id } as never, owner);
  const read = () => readOwnerChecks({ scan: createContractScanFn(store), ingredient_id: SLUG, operation_id: OP_ID });
  return { store, world, logged, upsert, list, remove, read };
};

const refusal = async (promise: Promise<unknown>): Promise<RpcError> => {
  try { await promise; } catch (error) { if (error instanceof RpcError) return error; throw error; }
  throw new Error('expected a refusal');
};

describe('D-410 ruling 16 — writing the owner\'s own checks', () => {
  it('a check that only adds is written as it is, stamped with the op\'s terms, and the gate reads it', async () => {
    const { upsert, read, logged } = harness();
    const { check } = await upsert(FINANCE);
    expect(check).toMatchObject({ check_id: 'finance', ingredient_id: SLUG, operation_id: OP_ID, name: 'Finance\'s approval',
      evidence_id: 'id', terms_hash: expect.stringMatching(/^[0-9a-f]{64}$/), written_at: 1_764_000_000_000 });
    expect(check).not.toHaveProperty('words');
    expect(read()).toMatchObject({ checks: [{ check_id: 'finance', source: { ingredient_id: ERP } }], unreadable: [] });
    expect(logged).toEqual([{ action: 'owner_check_written', target: OP_ID, detail: expect.objectContaining({
      check_id: 'finance', replaces: [], source: `${ERP}.approval.get` }) }]);
    expect(logged[0]!.detail).not.toHaveProperty('told');
  });

  it('one in place of Recued\'s is written only past its warning, which the row and the log keep; again, it asks nothing', async () => {
    const { upsert, read, logged } = harness();
    const instead = { ...FINANCE, replaces: ['payee', 'amount'] };
    const asked = await refusal(upsert(instead));
    expect(asked.code).toBe('owner_check_confirm');
    const words = (asked.details as { words: string }).words;
    expect(words).toContain('stands in for Recued\'s check of the payee and the amount.');
    expect(read().checks).toEqual([]);
    const { check } = await upsert(instead, { confirm: true });
    expect(check.words).toBe(words);
    expect(logged.at(-1)?.detail.told).toBe(words);
    // Written again as it was: nothing more is opened, so nothing is asked.
    await expect(upsert(instead)).resolves.toMatchObject({ check: { words } });
    expect(logged.at(-1)?.detail).not.toHaveProperty('told');
    // Turning Recued's payee check off, with nothing in its place, is told in the strongest words.
    const off = await refusal(upsert({ check_id: 'off', name: 'Pay anyone', replaces: ['payee'] }));
    expect((off.details as { words: string }).words).toMatch(/^Recued no longer checks the payee for this op\./);
  });

  it('refuses a check that cannot be written as it is, saying why', async () => {
    const { upsert } = harness();
    const cases: Array<[unknown, string]> = [
      [{ ...FINANCE, matches: [{ kind: 'one_of', source: 'state', values: ['approved'] }] }, 'or it would vouch for any call'],
      [{ ...FINANCE, evidence_id: undefined }, 'so each piece vouches once'],
      [{ ...FINANCE, replaces: ['case'] }, 'no Recued check of its case'],
      [{ ...FINANCE, source: { ...FINANCE.source!, operation: 'approval.create' } }, 'approval.create is not a read'],
      [{ ...FINANCE, source: { ...FINANCE.source!, operation: 'approval.list' } }, 'has no read named approval.list'],
      [{ ...FINANCE, source: { ...FINANCE.source!, ingredient_id: 'acme/gone' } }, 'Its source, acme/gone, is not installed.'],
      [{ ...FINANCE, source: { ...FINANCE.source!, connection: undefined } }, 'names the connection its source reads on'],
    ];
    for (const [check, why] of cases) {
      const error = await refusal(upsert(check));
      expect(error.code).toBe('owner_check_invalid');
      expect(error.message).toContain(why);
    }
    // An op that only reads takes none; and one that declares no term, none yet.
    expect((await refusal(upsert(FINANCE, {}, owner, `${SLUG}.bill.get`))).message).toContain('this op only reads');
    expect((await refusal(upsert(FINANCE, {}, owner, `${SLUG}.bill.void`))).message).toContain('declares no term');
    expect((await refusal(upsert(FINANCE, {}, owner, `${SLUG}.nope`))).code).toBe('not_found');
  });

  it('is the owner\'s alone, from a paired webclient', async () => {
    const { upsert } = harness();
    expect((await refusal(upsert(FINANCE, {}, { instance_id: 'b1', client_kind: 'bridge' } as unknown as WsClient))).code)
      .toBe('unauthorized');
    expect(makeOwnerCheckRpcHandlers(undefined)).toBeUndefined();
  });
});

describe('D-410 ruling 16 — listing and removing them', () => {
  it('lists each check, marked stale once a pack update set aside what it replaces, and names a row it cannot read', async () => {
    const { upsert, list, store, world } = harness();
    await upsert({ ...FINANCE, replaces: ['payee'] }, { confirm: true });
    expect((await list()).checks).toEqual([expect.not.objectContaining({ stale: true })]);
    world.terms = [{ ...PAY_OUT, settles: { ...PAY_OUT.settles!, record: 'invoice' } }];
    expect((await list()).checks).toEqual([expect.objectContaining({ check_id: 'finance', stale: true })]);
    store.put(OWNER_CHECK_SCOPE, [SLUG, OP_ID, 'broken'], { name: 'x', terms_hash: 'h', matches: [{ kind: 'guess' }] });
    expect((await list()).unreadable).toEqual([`${OP_ID}/broken`]);
  });

  it('removes one, and the log keeps what it was', async () => {
    const { upsert, remove, read, logged } = harness();
    await upsert(FINANCE);
    expect(await remove('finance')).toEqual({ deleted: true });
    expect(read().checks).toEqual([]);
    expect(logged.at(-1)).toMatchObject({ action: 'owner_check_deleted', detail: { check_id: 'finance', prior: expect.objectContaining({ name: 'Finance\'s approval' }) } });
    expect(await remove('finance')).toEqual({ deleted: false });
  });
});

describe('D-410 ruling 16, part 2 — writing a check that reads an emailed approval', () => {
  const EMAILED = {
    check_id: 'emailed', name: 'Finance\'s emailed approval',
    source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'],
      identity: { issuer: { value: 'Acme Supplies' }, invoice_number: 'bill_id' } },
    matches: [{ kind: 'at_most', call: 'amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
      currency: { source: 'amount_due.currency' } }],
  };

  it('is written when its type and its thing\'s identity are the type\'s own', async () => {
    const { upsert, read } = harness();
    await expect(upsert(EMAILED)).resolves.toMatchObject({ check: { check_id: 'emailed', source: { kind: 'mail_fact', type: 'bill' } } });
    expect(read().checks).toEqual([expect.objectContaining({ check_id: 'emailed' })]);
  });

  it('refuses a type there is none of, an identity that is not one of its own, and a value it does not have', async () => {
    const { upsert } = harness();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ type: 'approval' }, 'There is no kind of mail fact called approval.'],
      [{ identity: { issuer: { value: 'Acme Supplies' }, order_id: 'bill_id' } }, 'Bill has no order_id.'],
      [{ identity: { invoice_number: 'bill_id' } }, 'It names the thing by all of one of Bill\'s identities: issuer and invoice_number, or issuer and period.'],
    ];
    for (const [patch, why] of cases) {
      const error = await refusal(upsert({ ...EMAILED, source: { ...EMAILED.source, ...patch } }));
      expect(error.code).toBe('owner_check_invalid');
      expect(error.message).toContain(why);
    }
    const stray = await refusal(upsert({ ...EMAILED, matches: [{ kind: 'same', call: 'payee', source: 'payee' }] }));
    expect(stray.message).toContain('Bill has no payee to compare.');
  });

  it('a server that keeps no mail facts cannot read one', async () => {
    const { upsert } = harness({ mailFacts: false });
    expect((await refusal(upsert(EMAILED))).message).toContain('This server keeps no mail facts.');
  });
});
