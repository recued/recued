/** D-410 slice 8 — inside an AI automation, the reads Recued makes itself to check a call are not the AI's (§3.4, 10;
 *  §6). Found by the mock payout pack: slice 6's reach refused the bill read every record check makes, so inside an
 *  automation each checked call was refused as "could not read the bill", and each payout read back as unread.
 *
 *  A check read is marked by the gate alone, so a read the turn makes itself, with the same options, is still held by
 *  its reach. And a paused automation's payout is refused as paused, for what it is, not as a bill it could not read. */
import { describe, expect, it, vi } from 'vitest';
import type { ExecutionSource, IngredientManifest, OpTermDeclaration } from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'acme/payouts';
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
const MANIFEST = {
  slug: SLUG, name: 'Payouts', description: '', author: 'acme', kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
  operations: {
    pay: { operation_id: `${SLUG}.pay`, risk_tier: 'write', approval: 'never', groups: ['pay'], terms: [PAY_OUT] },
    'bill.get': { operation_id: `${SLUG}.bill.get`, risk_tier: 'read', approval: 'never', groups: ['bills'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    pay: { kind: 'rest', method: 'POST', path_template: '/payouts' },
    'bill.get': { kind: 'rest', method: 'GET', path_template: '/bills/{{id}}' },
  } } },
} as unknown as IngredientManifest;

const turn = (ai: Record<string, unknown> = {}): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn', source_recipe: 'acme/desk',
  ai_automation: { automation_id: 'dsh_desk', case_id: 'case_1', incident_rank: 'routine', grid: { preset: 'balanced' }, ...ai },
} as ExecutionSource);

const run = async (source: ExecutionSource, operation: string, args: Record<string, unknown>, extra: Partial<ExecutionContext> = {},
  stepOptions?: { cache: 'fresh' }) => {
  const sent: string[] = [];
  const executor = vi.fn<IngredientExecutor>(async (_slug, input) => {
    const text = JSON.stringify(input);
    sent.push(text.includes('/bills/') ? 'read the bill' : 'paid');
    return text.includes('/bills/') ? { payee: 'acct_ana', due: 12_500, status: 'open' } : { ok: true };
  });
  const ctx = {
    recipe: { recipe_id: 'r1' }, stores: {}, ingredientExecutor: executor, execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: ['pay', 'bill.get'] }), ...extra,
  } as unknown as ExecutionContext;
  try {
    await runCatalogOperation(ctx, MANIFEST, SLUG, { operation, args, connection: 'acct' }, 'acct', undefined, stepOptions as never,
      { step_id: 's' } as never);
    return { outcome: 'ran', sent };
  } catch (error) {
    return { outcome: (error as { code?: string; name?: string }).code ?? (error as { name?: string }).name ?? 'error',
      message: (error as Error).message, sent };
  }
};
const GOOD = { bill_id: 'b1', payee: 'acct_ana', amount: 12_500 };

describe('D-410 slice 8 — a check read inside an AI automation', () => {
  it('reads the bill though the automation\'s reach allows no read, and checks the call against it', async () => {
    const wrong = await run(turn(), 'pay', { ...GOOD, payee: 'acct_mallory' });
    expect(wrong).toMatchObject({ outcome: 'REFUSED_BY_RECORD', message: expect.stringContaining('The payee is not the bill\'s.') });
    expect(wrong.sent).toEqual(['read the bill']);
    // The call its bill allows is not refused: in rehearsal a payout asks.
    expect((await run(turn(), 'pay', GOOD)).message).not.toMatch(/could not read the bill/);
  });

  it('a read the turn makes itself, with the very same options, is still held by its reach', async () => {
    const read = await run(turn(), 'bill.get', { id: 'b1' }, {}, { cache: 'fresh' });
    expect(read).toMatchObject({ outcome: 'OUTSIDE_AUTOMATION_REACH' });
    expect(read.sent).toEqual([]);
  });

  it('a paused automation\'s payout is refused as paused, not as a bill it could not read', async () => {
    const paused = await run(turn(), 'pay', GOOD, { aiAutomationPaused: () => 'its own pause is on' } as Partial<ExecutionContext>);
    expect(paused.message).toMatch(/pause/i);
    expect(paused.message).not.toMatch(/could not read/);
  });
});
