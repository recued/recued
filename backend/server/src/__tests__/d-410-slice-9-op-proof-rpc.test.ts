/** D-410 slice 9, part 2 — `collection.operation.proveTerms` and `listProofs` (§3.4, 10): the owner names a record and
 *  says what they see for it at the vendor; Recued reads it through the pack's own read, as the owner's call, and keeps
 *  the test's outcome, proven or not, replacing the op's earlier one. The owner's alone, from a paired webclient. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcError, type IngredientManifest, type OpTermDeclaration } from '@recued/contracts';

import { makeOpProofRpcHandlers, type OpProofRpcDeps } from '../op-proof-rpc.js';
import { createOpProofStore } from '../storage/op-proof-store.js';
import type { WsClient } from '../ws-server.js';

const SLUG = 'acme-payouts';
const OP_ID = `${SLUG}.payout.create`;
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'body.bill_id' },
    read: { op: 'bill.get', args: { bill_id: 'body.bill_id' }, record_at: 'result',
      fields: { counterparty: 'payee', due: 'amount_due', currency: 'currency', state: 'status' }, due_unit: 'minor',
      done: ['paid'], under_way: ['processing'] },
  },
};
const manifest = {
  slug: SLUG, name: 'Acme payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    'payout.create': { operation_id: OP_ID, risk_tier: 'write', approval: 'ask', terms: [PAY_OUT] },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never' },
  },
} as unknown as IngredientManifest;
const BILL = { status: 200, headers: {}, result: { id: 'b1', payee: 'acct_ana', amount_due: 12_500, currency: 'USD', status: 'open' } };
const SEEN = { id: 'b1', payee: 'acct_ana', due: '125.00', currency: 'usd' };
const owner = { instance_id: 'inst_1', client_kind: 'webclient' } as unknown as WsClient;

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const harness = (over: Partial<OpProofRpcDeps> = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const proofs = createOpProofStore(db);
  const reads: unknown[] = [];
  const logged: Array<{ action: string; target: string; detail: Record<string, unknown> }> = [];
  const slice = makeOpProofRpcHandlers({
    proofs, getManifest: (slug) => (slug === SLUG ? manifest : null), now: () => 42,
    readRecord: async (input) => {
      reads.push(input);
      const id = (input.args as { bill_id?: string }).bill_id;
      if (id === 'bboom') throw new Error('the vendor timed out');
      return id === 'b1' ? BILL : undefined;
    },
    auditLog: { logActivity: async (entry: { action: string; target: string; detail?: string }) => {
      logged.push({ action: entry.action, target: entry.target, detail: JSON.parse(entry.detail ?? '{}') as Record<string, unknown> });
    } } as never,
    ...over,
  });
  if (slice === undefined) throw new Error('no slice');
  const prove = (record: Record<string, unknown>, client: WsClient = owner, operation_id = OP_ID) =>
    slice.handlers['collection.operation.proveTerms']({ ingredient_id: SLUG, operation_id, connection: 'acme-sandbox', record } as never, client);
  const list = (client: WsClient = owner) => slice.handlers['collection.operation.listProofs']({ ingredient_id: SLUG } as never, client);
  return { proofs, reads, logged, prove, list };
};

const refusal = async (promise: Promise<unknown>): Promise<RpcError> => {
  try { await promise; } catch (error) { if (error instanceof RpcError) return error; throw error; }
  throw new Error('expected a refusal');
};

describe('D-410 slice 9, part 2 — testing an op against a record', () => {
  it('reads the record through the pack\'s own read, as the owner\'s call, and keeps it proven', async () => {
    const { prove, reads, logged, proofs } = harness();
    const { proof } = await prove(SEEN);
    expect(proof).toMatchObject({ ingredient_id: SLUG, operation_id: OP_ID, proven: true, at: 42, connection: 'acme-sandbox',
      record_id: 'b1', results: [{ term: 'pay_out', over_due: 'refused', proof: { proven: true } }] });
    expect(reads).toEqual([{ ingredient_id: SLUG, operation_key: 'bill.get', connection: 'acme-sandbox', args: { bill_id: 'b1' },
      source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'inst_1' } }]);
    expect(proofs.get(SLUG, OP_ID)?.proven).toBe(true);
    expect(logged).toEqual([{ action: 'op_proof_tested', target: OP_ID,
      detail: { ingredient_id: SLUG, operation_id: OP_ID, proven: true, connection: 'acme-sandbox', record_id: 'b1' } }]);
    // What the owner said they saw is not kept.
    expect(JSON.stringify(proofs.get(SLUG, OP_ID))).not.toContain('125.00');
  });

  it('a record the declaration reads differently from the owner is not proven, and says why; it replaces the last test', async () => {
    const { prove, proofs } = harness();
    await prove(SEEN);
    const { proof } = await prove({ ...SEEN, payee: 'acct_bob' });
    expect(proof.proven).toBe(false);
    expect(proof.results[0]!.proof!.goodCallRefused).toMatchObject({ cause: 'not_its_counterparty' });
    expect(proofs.get(SLUG, OP_ID)?.proven).toBe(false);
  });

  it('a record that is not there, or cannot be read, proves nothing, in words', async () => {
    const { prove } = harness();
    expect((await prove({ ...SEEN, id: 'b404' })).proof)
      .toMatchObject({ proven: false, results: [{ term: 'pay_out', cannot: 'there is no bill b404 at the vendor' }] });
    expect((await prove({ ...SEEN, id: 'bboom' })).proof)
      .toMatchObject({ proven: false, results: [{ cannot: 'the bill could not be read: the vendor timed out' }] });
  });

  it('refuses an op that reads nothing, a malformed statement, another client, and answers when not wired', async () => {
    const { prove } = harness();
    expect((await refusal(prove(SEEN, owner, `${SLUG}.bill.get`))).message).toContain('there is nothing to prove');
    expect((await refusal(prove({ ...SEEN, due: 'all of it' }))).code).toBe('bad_request');
    expect((await refusal(prove(SEEN, { instance_id: 'b1', client_kind: 'bridge' } as unknown as WsClient))).code).toBe('unauthorized');
    expect(makeOpProofRpcHandlers(undefined)).toBeUndefined();
    const unwired = harness({ readRecord: undefined });
    expect((await refusal(unwired.prove(SEEN))).code).toBe('not_configured');
  });

  it('lists each tested op of the ingredient', async () => {
    const { prove, list } = harness();
    expect(await list()).toEqual({ proofs: [] });
    await prove(SEEN);
    expect((await list()).proofs).toEqual([expect.objectContaining({ operation_id: OP_ID, proven: true })]);
  });
});
