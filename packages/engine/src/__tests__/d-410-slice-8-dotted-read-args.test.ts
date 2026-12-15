/** D-410 slice 8 — the gate reads the record a call settles with the call's own arguments as callers pass them: a REST
 *  op's dotted keys (`body.bill_id`), which a nested read never found, so the record was read with no id at all. Paired
 *  with the nested form. */
import { describe, expect, it, vi } from 'vitest';
import type { GatewayCallAudit, IngredientManifest, OpTermDeclaration } from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/pay';
const CHARGE: OpTermDeclaration = {
  term: 'take_payment',
  counterparty: { kind: 'account', from: [{ arg: 'body.payee' }] },
  measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { code: 'USD' }, unit: 'minor' },
  settles: {
    record: 'bill', from: { arg: 'body.bill_id' },
    read: { op: 'bill.get', args: { id: 'body.bill_id' }, fields: { counterparty: 'payee', due: 'due', state: 'status' },
      due_unit: 'minor', currency_code: 'USD', done: ['paid'] },
  },
};
const MANIFEST = {
  slug: SLUG, name: 'Pay', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    pay: { operation_id: `${SLUG}.pay`, risk_tier: 'write', approval: 'never', groups: ['pay'], terms: [CHARGE] },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest;

const run = async (args: Record<string, unknown>) => {
  const readWith: unknown[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    if (JSON.stringify(input).includes('/bills/')) {
      readWith.push((input as { id?: unknown }).id);
      return (input as { id?: unknown }).id === 'bill_1' ? { payee: 'acct_ana', due: 12_500, status: 'open' } : null;
    }
    return { ok: true };
  });
  const audits: GatewayCallAudit[] = [];
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor,
    execution_source: { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 'tok_1' }, actor: 'user_self',
    connectionProfileResolver: () => ({ allowed_operations: ['pay', 'bill.get'] }),
    onGatewayCall: (row: GatewayCallAudit) => { audits.push(row); },
  } as unknown as ExecutionContext;
  const outcome = await runCatalogOperation(ctx, MANIFEST, SLUG, { operation: 'pay', args, connection: 'pay' }, 'pay',
    undefined, undefined, { step_id: 'pay' } as never).then(() => 'ran', (error: { code?: string }) => error.code ?? 'error');
  return { outcome, readWith, refusal: (audits.at(-1) as { refusal?: { cause?: string } }).refusal?.cause };
};

describe('D-410 slice 8 — the record is read with the call\'s own id, under a dotted key or nested', () => {
  it('dotted: the bill named is read, and the payout it allows goes through; a payout past its due is refused', async () => {
    const good = await run({ 'body.bill_id': 'bill_1', 'body.payee': 'acct_ana', 'body.amount': 12_500 });
    expect(good).toMatchObject({ outcome: 'ran', readWith: ['bill_1'] });
    const over = await run({ 'body.bill_id': 'bill_1', 'body.payee': 'acct_ana', 'body.amount': 12_501 });
    expect(over).toMatchObject({ outcome: 'REFUSED_BY_RECORD', readWith: ['bill_1'], refusal: 'more_than_due' });
  });

  it('nested, as before', async () => {
    const good = await run({ body: { bill_id: 'bill_1', payee: 'acct_ana', amount: 12_500 } });
    expect(good).toMatchObject({ outcome: 'ran', readWith: ['bill_1'] });
  });
});
