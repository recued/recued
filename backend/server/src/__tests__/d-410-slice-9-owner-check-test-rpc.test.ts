/** D-410 ruling 16, part 3 — testing a check of the owner's own (§3.8; §3.4, 10): `collection.operation.testOwnerCheck`
 *  reads the evidence for the owner's example as the gate would (a pack's read as the owner's own call, or the mail),
 *  tries the check on it and on every wrong call, and keeps the outcome for the check's definition; the list says
 *  whether each check's test stands; a payout that reads back different withdraws its op's checks' tests. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, RpcError, getMailFactBuiltinType,
  type IngredientManifest, type OpTermDeclaration, type OwnerCheckInput, type OwnerCheckSourceReader,
} from '@recued/contracts';

import { makeOwnerCheckRpcHandlers } from '../owner-check-rpc.js';
import { createContractStore } from '../storage/contract-store.js';
import { createOwnerCheckTestStore, withdrawOwnerCheckTestsOnDiffers } from '../storage/owner-check-test-store.js';
import type { WsClient } from '../ws-server.js';

const SLUG = 'acme/payouts';
const OP_ID = `${SLUG}.pay`;
const ERP = 'acme/erp';
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: { record: 'order', from: { arg: 'bill_id' } },
};
const payouts = {
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {}, operations: { pay: { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', terms: [PAY_OUT] } },
} as unknown as IngredientManifest;
const erp = {
  slug: ERP, name: 'ERP', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {}, operations: { 'approval.get': { operation_id: `${ERP}.approval.get`, risk_tier: 'read', approval: 'never' } },
} as unknown as IngredientManifest;
const FINANCE: OwnerCheckInput = {
  check_id: 'finance', name: 'Finance\'s approval',
  source: { kind: 'op', ingredient_id: ERP, operation: 'approval.get', args: { reference: 'bill_id' }, connection: 'erp',
    record_at: 'result' },
  matches: [
    { kind: 'same', call: 'payee', source: 'payee' },
    { kind: 'at_most', call: 'amount', source: 'approved', call_unit: 'minor', source_unit: 'major', currency: { code: 'USD' } },
  ],
  evidence_id: 'id',
};
const EXAMPLE = { args: { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 }, approved: { approved: '125.00' } };
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = (opts: { readonly reader?: OwnerCheckSourceReader } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const store = createContractStore(db, { now: () => 5 });
  store.seedSchema(D165_CONTRACT_SCHEMA);
  const tests = createOwnerCheckTestStore(db, { now: () => 9 });
  const reads: unknown[] = [];
  const logged: Array<{ action: string; detail: Record<string, unknown> }> = [];
  const slice = makeOwnerCheckRpcHandlers({
    store, tests, now: () => Date.UTC(2026, 11, 4, 12),
    getManifest: (slug) => (slug === SLUG ? payouts : slug === ERP ? erp : null),
    mailFactType: (type) => getMailFactBuiltinType(type),
    readRecord: async (input) => {
      reads.push(input);
      const reference = (input.args as { reference?: string }).reference;
      if (reference === 'boom') throw new Error('the ERP timed out');
      return reference === 'b1' ? { status: 200, headers: {}, result: { id: 'ap_1', payee: 'acct_ana', approved: '125.00' } } : undefined;
    },
    ...(opts.reader !== undefined ? { readOwnerCheckSource: opts.reader } : {}),
    auditLog: { logActivity: async (entry: { action: string; detail?: string }) => {
      logged.push({ action: entry.action, detail: JSON.parse(entry.detail ?? '{}') as Record<string, unknown> });
    } } as never,
  })!;
  const call = (method: string, args: Record<string, unknown>) =>
    (slice.handlers as Record<string, (a: unknown, c: WsClient) => Promise<unknown>>)[method]!(args, owner);
  const write = (check: unknown) => call('collection.operation.upsertOwnerCheck', { ingredient_id: SLUG, operation_id: OP_ID, check });
  const test = (check_id: string, example: unknown = EXAMPLE) =>
    call('collection.operation.testOwnerCheck', { ingredient_id: SLUG, operation_id: OP_ID, check_id, example }) as Promise<{ test: Record<string, unknown> }>;
  const list = () => call('collection.operation.listOwnerChecks', { ingredient_id: SLUG }) as Promise<{ checks: Array<Record<string, unknown>> }>;
  return { tests, reads, logged, call, write, test, list };
};

const refusal = async (promise: Promise<unknown>): Promise<RpcError> => {
  try { await promise; } catch (error) { if (error instanceof RpcError) return error; throw error; }
  throw new Error('expected a refusal');
};

describe('D-410 ruling 16, part 3 — testing a check of the owner\'s own', () => {
  it('reads the example\'s evidence as the owner\'s own call, proves the check, and keeps it for its definition', async () => {
    const { write, test, list, reads, logged } = harness();
    await write(FINANCE);
    const { test: kept } = await test('finance');
    expect(kept).toMatchObject({ check_id: 'finance', proven: true, evidence_id: 'ap_1', at: Date.UTC(2026, 11, 4, 12),
      result: { proven: true, cannot: [] } });
    expect(reads).toEqual([{ ingredient_id: ERP, operation_key: 'approval.get', connection: 'erp', args: { reference: 'b1' },
      source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'inst_1' } }]);
    expect((await list()).checks).toEqual([expect.objectContaining({ check_id: 'finance', tested: true })]);
    expect(logged.at(-1)).toEqual({ action: 'owner_check_tested', detail: { ingredient_id: SLUG, operation_id: OP_ID,
      check_id: 'finance', proven: true, evidence_id: 'ap_1' } });
    // Written again differently, its test no longer stands.
    await write({ ...FINANCE, matches: FINANCE.matches!.slice(0, 1) });
    expect((await list()).checks).toEqual([expect.not.objectContaining({ tested: true })]);
  });

  it('evidence it cannot read, or none for the example, proves nothing, in words', async () => {
    const { write, test } = harness();
    await write(FINANCE);
    expect((await test('finance', { ...EXAMPLE, args: { ...EXAMPLE.args, bill_id: 'b404' } })).test)
      .toMatchObject({ proven: false, result: { cannot: ['its source holds nothing for the example'] } });
    expect((await test('finance', { ...EXAMPLE, args: { ...EXAMPLE.args, bill_id: 'boom' } })).test)
      .toMatchObject({ proven: false, result: { cannot: ['its source could not be read: the ERP timed out'] } });
  });

  it('a mail fact is tested on the newest email about the example that can vouch', async () => {
    const pieces = [
      { evidence_id: 'f_forged', record: {}, cannot: 'its email\'s sender did not pass authentication' },
      { evidence_id: 'f_1', record: { issuer: 'Acme Supplies', invoice_number: 'b1', amount_due: { amount: '125.00', currency: 'USD' } } },
    ];
    const { write, test } = harness({ reader: async () => ({ pieces }) });
    await write({ check_id: 'emailed', name: 'Finance\'s emailed approval',
      source: { kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example'],
        identity: { issuer: { value: 'Acme Supplies' }, invoice_number: 'bill_id' } },
      matches: [{ kind: 'at_most', call: 'amount', source: 'amount_due.amount', call_unit: 'minor', source_unit: 'major',
        currency: { source: 'amount_due.currency' } }] });
    expect((await test('emailed', { args: EXAMPLE.args, approved: { 'amount_due.amount': '125.00' } })).test)
      .toMatchObject({ proven: true, evidence_id: 'f_1' });
  });

  it('refuses a check with nothing to test, one that is not there, and a bad example', async () => {
    const { write, test, call } = harness();
    // Recued's one-payout-per-order check turned off, past its warning: it compares nothing, so there is nothing to test.
    await call('collection.operation.upsertOwnerCheck', { ingredient_id: SLUG, operation_id: OP_ID, confirm: true,
      check: { check_id: 'off', name: 'Pay any order again', replaces: ['twice'] } });
    expect((await refusal(test('off'))).code).toBe('owner_check_untestable');
    expect((await refusal(test('nope'))).code).toBe('not_found');
    expect((await refusal(test('finance', { args: 'all' }))).code).toBe('not_found');
    await write(FINANCE);
    expect((await refusal(test('finance', { args: 'all' }))).code).toBe('bad_request');
    expect((await refusal(test('finance', { ...EXAMPLE, approved: { approved: 'lots' } }))).code).toBe('bad_request');
  });

  it('5c-3: a colleague\'s yes is tested by a test ask, so a server that cannot email one refuses, saying why', async () => {
    const { write, call, logged } = harness();
    await write({ check_id: 'boss', name: 'The boss\'s yes', source: { kind: 'person', from: ['boss@acme.test'] } });
    const refused = await refusal(call('collection.operation.testOwnerCheck', { ingredient_id: SLUG, operation_id: OP_ID,
      check_id: 'boss' }));
    expect(refused.code).toBe('owner_check_untestable');
    expect(refused.message).toContain('waits for a colleague\'s yes, which is tested by a test ask to them, and this server '
      + 'cannot email one');
    expect(logged.filter((entry) => entry.action === 'owner_check_tested')).toEqual([]);
  });

  it('a check removed takes its test with it', async () => {
    const { write, test, call, tests } = harness();
    await write(FINANCE);
    await test('finance');
    await call('collection.operation.deleteOwnerCheck', { ingredient_id: SLUG, operation_id: OP_ID, check_id: 'finance' });
    expect(tests.get(SLUG, OP_ID, 'finance')).toBeUndefined();
  });
});

describe('D-410 ruling 16, part 3 — the tests kept, and withdrawn', () => {
  it('a payout of the op that reads back different withdraws its checks\' tests, saying why; a new test clears it', () => {
    const db = new Database(':memory:');
    dbs.push(db);
    const clock = { now: 1_000 };
    const tests = createOwnerCheckTestStore(db, { now: () => clock.now });
    const base = { ingredient_id: SLUG, operation_id: OP_ID, definition_hash: 'h', at: 1, result: { proven: true, tried: [], cannot: [] } };
    tests.keep({ ...base, check_id: 'finance', proven: true });
    tests.keep({ ...base, check_id: 'emailed', proven: false });
    tests.keep({ ...base, operation_id: `${SLUG}.other`, check_id: 'finance', proven: true });
    const listener = withdrawOwnerCheckTestsOnDiffers(tests);
    listener({ status: 'paid', catalog_slug: SLUG, operation_id: OP_ID, term: 'pay_out' });
    expect(tests.get(SLUG, OP_ID, 'finance')).not.toHaveProperty('withdrawn_at');
    clock.now = 5_000;
    listener({ status: 'differs', catalog_slug: SLUG, operation_id: OP_ID, term: 'pay_out' });
    expect(tests.get(SLUG, OP_ID, 'finance')).toMatchObject({ withdrawn_at: 5_000,
      withdrawn_because: 'a payout read back different from what was checked' });
    // Not one that proved nothing, nor another op's.
    expect(tests.get(SLUG, OP_ID, 'emailed')).not.toHaveProperty('withdrawn_at');
    expect(tests.get(SLUG, `${SLUG}.other`, 'finance')).not.toHaveProperty('withdrawn_at');
    expect(tests.keep({ ...base, check_id: 'finance', proven: true, at: 7 })).not.toHaveProperty('withdrawn_at');
    expect(tests.forIngredient(SLUG)).toHaveLength(3);
  });
});
