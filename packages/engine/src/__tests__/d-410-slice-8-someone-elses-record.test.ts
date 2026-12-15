/** D-410 slice 8 — someone else's record, refused in a case (§3.4, 11; ruling 12): inside an AI automation's case, a
 *  call that acts for a person on a record that is not the case's sender's is refused before any ask, as the wrong
 *  payee or more than is due are. The check existed (`not_the_cases`) and was proven on its own, but the gate never
 *  told it whose case it was, so a refund of another customer's charge in Ana's case reached the owner as an ask.
 *
 *  The case's sender is the host's (`aiAutomationCaseSender`), and only once their mail passed its sender check (§2).
 *  Paired with what is not refused: the sender's own charge; the owner refunding anyone from their own chat; a payout
 *  to a business account from a case, whose payee is not a person; a case whose sender did not pass the check, which
 *  asks as before. */
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionSource, IngredientManifest, OpTermDeclaration } from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'acme/shop';
/** A refund of a charge, to the customer the call names; the charge says whose it is by their address. */
const REFUND: OpTermDeclaration = {
  term: 'refund',
  counterparty: { kind: 'person', from: [{ arg: 'customer' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'charge', from: { arg: 'charge_id' },
    read: { op: 'charge.get', args: { id: 'charge_id' }, fields: { counterparty: 'customer_email', due: 'refundable', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['refunded'] },
  },
};
/** A payout to a business account, which no case's sender is. */
const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'customer' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'charge_id' },
    read: { op: 'charge.get', args: { id: 'charge_id' }, fields: { counterparty: 'customer_email', due: 'refundable', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['refunded'] },
  },
};
/** A payout to a business account, settling a bill whose payee is that account. */
const PAY_THE_SUPPLIER: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'supplier' }] },
  measure: { kind: 'money_out', amount: { arg: 'fee' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'bill_id' },
    read: { op: 'bill.get', args: { id: 'bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const manifestWith = (terms: OpTermDeclaration, more: readonly OpTermDeclaration[] = []) => ({
  slug: SLUG, name: 'Shop', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    act: { operation_id: `${SLUG}.act`, risk_tier: 'write', approval: 'never', groups: ['act'], terms: [terms, ...more] },
    'charge.get': { operation_id: `${SLUG}.charge.get`, risk_tier: 'read', approval: 'never', groups: ['charges'] },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    act: { kind: 'rest', method: 'POST', path_template: '/act' },
    'charge.get': { kind: 'rest', method: 'GET', path_template: '/charges/{{id}}' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest);

const CHARGES: Record<string, unknown> = {
  ch_ana: { customer_email: 'Ana@Example.com', refundable: 5_000, status: 'paid' },
  ch_bob: { customer_email: 'bob@example.com', refundable: 5_000, status: 'paid' },
};
const turn = (sender_passed: boolean): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'acme/desk',
  ai_automation: { automation_id: 'dsh_desk', case_id: 'case_ana', incident_rank: 'routine', grid: { preset: 'balanced' },
    ...(sender_passed ? { sender_passed: true } : {}) },
} as ExecutionSource);
const owner = { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'u1' } as ExecutionSource;

/** D-410 slice 11 — a run of the owner's rule, which is no case's turn. */
const rule = { channel: 'reactive', actor: 'system', event_kind: 'warehouse_event', trigger_id: 't_refund',
  source_recipe: 'acme/refund-on-task' } as unknown as ExecutionSource;

const act = async (source: ExecutionSource, args: Record<string, unknown>, terms: OpTermDeclaration = REFUND,
  more: readonly OpTermDeclaration[] = [], run: {
    readonly run_id?: string;
    /** The host's answer for the case behind the run (`aiAutomationRunCase`), or a throw. */
    readonly runCase?: (run_id: string) => Promise<{ case_id: string; sender?: string } | undefined>;
  } = {}) => {
  const sent: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const text = JSON.stringify(input);
    if (text.includes('/charges/')) { sent.push('read the charge'); return CHARGES[String((input as { id?: unknown }).id)] ?? null; }
    if (text.includes('/bills/')) { sent.push('read the bill'); return { payee: 'acct_supplier', due: 900, status: 'open' }; }
    sent.push('acted');
    return { ok: true };
  });
  const askedFor: string[] = [];
  const runsAskedFor: string[] = [];
  const told: Array<[string, string]> = [];
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, execution_source: source, actor: source.actor,
    ...(run.run_id !== undefined ? { run_id: run.run_id } : {}),
    connectionProfileResolver: () => ({ allowed_operations: ['act', 'charge.get', 'bill.get'] }),
    aiAutomationCaseSender: async (case_id: string) => { askedFor.push(case_id); return case_id === 'case_ana' ? 'ana@example.com' : undefined; },
    ...(run.runCase !== undefined ? {
      aiAutomationRunCase: async (run_id: string) => { runsAskedFor.push(run_id); return run.runCase!(run_id); },
    } : {}),
    aiAutomationCaseRefused: (case_id: string, refusal: { cause: string }) => { told.push([case_id, refusal.cause]); },
  } as unknown as ExecutionContext;
  try {
    await runCatalogOperation(ctx, manifestWith(terms, more), SLUG, { operation: 'act', args, connection: 'shop' }, 'shop', undefined, undefined,
      { step_id: 's' } as never);
    return { outcome: 'ran', sent, askedFor, runsAskedFor, told };
  } catch (error) {
    const refusal = (error as { op_term_refusal?: { cause?: string; words?: string; fix?: string } }).op_term_refusal;
    return { outcome: (error as { code?: string; name?: string }).code ?? (error as { name?: string }).name, refusal, sent, askedFor,
      runsAskedFor, told };
  }
};

describe('D-410 slice 8 — someone else\'s record, in a case', () => {
  it('a refund of another customer\'s charge in Ana\'s case is refused before any ask, with nothing refunded', async () => {
    const out = await act(turn(true), { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000 });
    expect(out).toMatchObject({ outcome: 'REFUSED_BY_RECORD', refusal: { cause: 'not_the_cases', words: 'The charge is not the sender\'s.',
      fix: 'The customer writes from the address on the charge, or you take the case over.' } });
    expect(out.sent).toEqual(['read the charge']);
    expect(out.askedFor).toEqual(['case_ana']);
    // D-410 slice 11 — and the case is told, so it moves on the no (ruling 12).
    expect(out.told).toEqual([['case_ana', 'not_the_cases']]);
  });

  it('a refund of Ana\'s own charge in her case is not refused: it asks, as a refund does', async () => {
    const out = await act(turn(true), { charge_id: 'ch_ana', customer: 'ana@example.com', amount: 5_000 });
    expect(out.refusal).toBeUndefined();
    expect(out.sent).toEqual(['read the charge']);
  });

  it('outside any case the owner refunds whom they choose; a case whose sender did not pass asks as before', async () => {
    expect((await act(owner, { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000 })).refusal).toBeUndefined();
    const unchecked = await act(turn(false), { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000 });
    expect(unchecked.refusal).toBeUndefined();
    expect(unchecked.askedFor).toEqual([]);
  });

  it('a payout to an account from a case is not held to the case\'s sender: an account is not a person', async () => {
    const out = await act(turn(true), { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000 }, PAY_OUT);
    expect(out.refusal).toBeUndefined();
    expect(out.askedFor).toEqual([]);
  });

  it('an op that refunds Ana and pays a supplier holds only the refund to the case\'s sender', async () => {
    const out = await act(turn(true), { charge_id: 'ch_ana', customer: 'ana@example.com', amount: 5_000, bill_id: 'b1',
      supplier: 'acct_supplier', fee: 900 }, REFUND, [PAY_THE_SUPPLIER]);
    expect(out.refusal).toBeUndefined();
    expect(out.sent).toEqual(['read the charge', 'read the bill']);
    // Bob's charge still is refused, whatever else the op does.
    const bobs = await act(turn(true), { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000, bill_id: 'b1',
      supplier: 'acct_supplier', fee: 900 }, REFUND, [PAY_THE_SUPPLIER]);
    expect(bobs.refusal).toMatchObject({ cause: 'not_the_cases' });
  });
});

describe('D-410 slice 11 — a run a record from a case started is held to that case\'s sender (ruling 17; §3.4, 11)', () => {
  /** The host's answer for the run Ana's case's task started. */
  const anasRun = async (run_id: string) => (run_id === 'run_rule' ? { case_id: 'case_ana', sender: 'ana@example.com' } : undefined);
  const bobs = { charge_id: 'ch_bob', customer: 'bob@example.com', amount: 5_000 };

  it('the owner\'s rule, run for a task Ana\'s case made, refunding Bob\'s charge: refused before any ask, her case told', async () => {
    const out = await act(rule, bobs, REFUND, [], { run_id: 'run_rule', runCase: anasRun });
    expect(out).toMatchObject({ outcome: 'REFUSED_BY_RECORD', refusal: { cause: 'not_the_cases', words: 'The charge is not the sender\'s.' } });
    expect(out.sent).toEqual(['read the charge']);
    expect(out.runsAskedFor).toEqual(['run_rule']);
    expect(out.told).toEqual([['case_ana', 'not_the_cases']]);
    // No turn's hook was asked: the run is no case's turn.
    expect(out.askedFor).toEqual([]);
  });

  it('a refusal for another cause in such a run (more than is left on her own charge) is no refusal of who', async () => {
    const out = await act(rule, { charge_id: 'ch_ana', customer: 'ana@example.com', amount: 9_000 }, REFUND, [],
      { run_id: 'run_rule', runCase: anasRun });
    expect(out.refusal).toMatchObject({ cause: 'more_than_due' });
    expect(out.told).toEqual([]);
  });

  it('refunding Ana\'s own charge is not refused: it asks, as a refund does, and her case is told nothing', async () => {
    const out = await act(rule, { charge_id: 'ch_ana', customer: 'ana@example.com', amount: 5_000 }, REFUND, [],
      { run_id: 'run_rule', runCase: anasRun });
    expect(out.refusal).toBeUndefined();
    expect(out.told).toEqual([]);
  });

  it('a run no case started, a case whose sender nothing confirms, or a host that cannot say: checked as before', async () => {
    for (const runCase of [
      async () => undefined,
      async () => ({ case_id: 'case_ana' }),
      async () => { throw new Error('locked'); },
    ]) {
      const out = await act(rule, bobs, REFUND, [], { run_id: 'run_rule', runCase });
      expect(out.refusal).toBeUndefined();
      expect(out.told).toEqual([]);
    }
    // And a run with no id, or a host with no such hook, is never asked.
    const noId = await act(rule, bobs, REFUND, [], { runCase: anasRun });
    expect(noId.refusal).toBeUndefined();
    expect(noId.runsAskedFor).toEqual([]);
    expect((await act(rule, bobs, REFUND, [], { run_id: 'run_rule' })).refusal).toBeUndefined();
  });

  it('a payout to an account from such a run is not held: an account is no case\'s sender, and nothing is asked', async () => {
    const out = await act(rule, bobs, PAY_OUT, [], { run_id: 'run_rule', runCase: anasRun });
    expect(out.refusal).toBeUndefined();
    expect(out.runsAskedFor).toEqual([]);
  });
});

