/** D-410 slice 1c — the catalog gateway refuses a call that contradicts the record it settles (`runCatalogOperation`).
 *
 *  The record is read fresh through the pack's own read, before any cell, ask or standing permission, whoever makes
 *  the call; the refusal is audited with its record, resets the learning it was part of, and reaches the step with its
 *  cause and fix. Each refusal is paired with the same call against a record it agrees with, which goes through. */
import { describe, expect, it, vi } from 'vitest';
import { PreflightRequiredSignal, isPreflightRequiredSignal } from '@recued/contracts';
import type {
  ExecutionSource, GatewayCallAudit, IngredientManifest, OpTermDeclaration, OperationApproval,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { CatalogSessionGrantHooks, ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/pay';

/** A charge settling a bill (Take a payment): it does not ask every time, so a call its record allows goes through. */
const PAY_OUT: OpTermDeclaration = {
  term: 'take_payment',
  counterparty: { kind: 'account', from: [{ arg: 'payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: {
      op: 'bill.get', args: { id: 'bill_id' },
      fields: { counterparty: 'payee', due: 'due', state: 'status' }, due_unit: 'minor', currency_code: 'USD', done: ['paid'],
    },
  },
};

const manifest = (approval: OperationApproval = 'ask', granted: readonly string[] = ['pay', 'bill.get']): { manifest: IngredientManifest; granted: readonly string[] } => ({
  granted,
  manifest: {
    slug: SLUG, name: 'Pay', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read',
    input: {}, output: {},
    operations: {
      pay: { operation_id: `${SLUG}.pay`, risk_tier: 'write', approval, groups: ['pay'], terms: [PAY_OUT] },
      'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
    },
    surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
      pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
      'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
    } } },
  } as unknown as IngredientManifest,
});

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 'tok_1' };
const ownerChat: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' } as ExecutionSource;

const harness = (source: ExecutionSource, bill: () => unknown, setup = manifest(), extra: Partial<ExecutionContext> = {}) => {
  const audits: GatewayCallAudit[] = [];
  const reads: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input, _output, options) => {
    if (JSON.stringify(input).includes('/bills/')) {
      reads.push(options?.cache ?? 'default');
      const value = bill();
      if (value instanceof Error) throw value;
      return value;
    }
    return { ok: true, paid: true };
  });
  const refused = vi.fn();
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'r1' } as never, stores: {} as never, ingredientExecutor: executor,
    execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: [...setup.granted] }),
    catalogSessionGrants: { match: vi.fn<CatalogSessionGrantHooks['match']>(() => 'grant-1'), consume: vi.fn(() => true), mint: vi.fn(() => undefined) },
    chainRules: { admit: vi.fn(() => null), refused },
    onGatewayCall: (event) => { audits.push(event); },
    ...extra,
  };
  const pay = (args: Record<string, unknown>) => runCatalogOperation(ctx, setup.manifest, SLUG,
    { operation: 'pay', args, connection: 'pay' }, 'pay', undefined, undefined, { step_id: 'pay' } as never);
  return { pay, audits, executor, reads, refused };
};

const GOOD = { bill_id: 'bill_1', payee: 'acct_ana', amount: 12_500 };
const BILL = { id: 'bill_1', payee: 'acct_ana', due: 12_500, status: 'open' };

const outcome = async (promise: Promise<unknown>): Promise<{ kind: 'ran' | 'asked' | 'refused'; error?: unknown }> => {
  try { await promise; return { kind: 'ran' }; } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked', error };
    return { kind: 'refused', error };
  }
};

describe('D-410 slice 1c — a call that contradicts its record is refused before anything is asked', () => {
  it('a payout to the bill\'s own payee goes through; to anyone else it is refused with its cause, record and fix', async () => {
    const good = harness(owner, () => BILL);
    expect((await outcome(good.pay(GOOD))).kind).toBe('ran');

    const bad = harness(owner, () => BILL);
    const refused = await outcome(bad.pay({ ...GOOD, payee: 'acct_mallory' }));
    expect(refused.kind).toBe('refused');
    const error = refused.error as { code?: string; message?: string; op_term_refusal?: unknown };
    expect(error.code).toBe('REFUSED_BY_RECORD');
    expect(error.message).toBe('The customer is not the bill\'s. Correct the bill\'s customer, or approve a new bill that names them, then try again.');
    expect(error.op_term_refusal).toMatchObject({ cause: 'not_its_counterparty', record: { kind: 'bill', id: 'bill_1', read_op: 'bill.get' } });
    // The payout itself never went out: only the bill was read.
    expect(bad.executor).toHaveBeenCalledTimes(1);
  });

  it('is audited with its record and run, and resets the learning the call was part of', async () => {
    const bad = harness(owner, () => ({ ...BILL, status: 'paid' }), manifest(), { run_id: 'run-7' });
    await outcome(bad.pay(GOOD));
    expect(bad.audits.find((row) => row.outcome === 'failed')).toMatchObject({
      failure_mode: 'term_refused', operation_id: `${SLUG}.pay`, refusal: { cause: 'already_done', record: { id: 'bill_1' } },
      run_id: 'run-7', execution_source: owner,
    });
    expect(bad.refused).toHaveBeenCalledWith({ slug: SLUG, operation_id: 'pay', connection_name: 'pay' });
    // The good call resets nothing.
    const good = harness(owner, () => BILL);
    await outcome(good.pay(GOOD));
    expect(good.refused).not.toHaveBeenCalled();
  });

  it('refuses before the ask, in the owner\'s chat too: the owner is never asked to approve a contradiction', async () => {
    // No session grant stands in here, so a call its bill allows reaches the owner's ask.
    const noGrant = { catalogSessionGrants: { match: vi.fn(() => null), consume: vi.fn(() => true), mint: vi.fn(() => undefined) } };
    const asks = harness(ownerChat, () => BILL, manifest('always'), noGrant);
    expect((await outcome(asks.pay(GOOD))).kind).toBe('asked');
    const refused = harness(ownerChat, () => BILL, manifest('always'), noGrant);
    expect((await outcome(refused.pay({ ...GOOD, amount: 12_501 })))).toMatchObject({ kind: 'refused', error: { code: 'REFUSED_BY_RECORD' } });
  });

  it('reads the record fresh on every call, so the same call goes through once the record is fixed', async () => {
    let bill: Record<string, unknown> = { ...BILL, payee: 'acct_old' };
    const h = harness(owner, () => bill);
    expect((await outcome(h.pay(GOOD))).kind).toBe('refused');
    bill = { ...bill, payee: 'acct_ana' };
    expect((await outcome(h.pay(GOOD))).kind).toBe('ran');
    expect(h.reads).toEqual(['fresh', 'fresh']);
  });

  it('a bill not there is refused as missing; one Recued may not read is refused as unreadable', async () => {
    const missing = harness(owner, () => Object.assign(new Error('not found'), { code: 'NOT_FOUND' }));
    expect(((await outcome(missing.pay(GOOD))).error as { op_term_refusal?: unknown }).op_term_refusal)
      .toMatchObject({ cause: 'record_missing' });
    const ungranted = harness(owner, () => BILL, manifest('ask', ['pay']));
    const refusal = ((await outcome(ungranted.pay(GOOD))).error as { op_term_refusal?: { cause?: string } }).op_term_refusal;
    expect(refusal?.cause).toBe('record_unreadable');
    expect(ungranted.executor).not.toHaveBeenCalled();
  });

  it('a payout its bill allows still asks every time (Pay out), and one its bill contradicts is refused, never asked', async () => {
    const payout = manifest('ask');
    const ops = payout.manifest.operations as Record<string, { terms?: OpTermDeclaration[] }>;
    ops.pay.terms = [{ ...PAY_OUT, term: 'pay_out' }];
    const allowed = await outcome(harness(owner, () => BILL, payout).pay(GOOD));
    expect(allowed.kind).toBe('asked');
    expect((allowed.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('term_pay_out');
    expect((await outcome(harness(owner, () => BILL, payout).pay({ ...GOOD, payee: 'acct_mallory' }))))
      .toMatchObject({ kind: 'refused', error: { code: 'REFUSED_BY_RECORD' } });
  });

  it('an op whose terms declare no Settles read is not read for at all', async () => {
    const plain = harness(owner, () => BILL);
    const noRead = manifest();
    (noRead.manifest.operations as Record<string, { terms?: unknown }>).pay.terms = [{ term: 'change_record', record: { from: [{ arg: 'bill_id' }] } }];
    const h = harness(owner, () => BILL, noRead);
    expect((await outcome(h.pay(GOOD))).kind).toBe('ran');
    expect(h.reads).toEqual([]);
    expect(plain.reads).toEqual([]);
  });
});
