/** D-410 slice 2 — at the catalog gateway (`runCatalogOperation`), an op a tripwire flags that declares no Measure asks
 *  every time in a run nobody watches, and no standing permission stands in for it (§3.4, 6; §11 Q11). The same call
 *  where the owner watches, or once the op declares what it moves, is decided as before: a session grant still stands in.
 *  Each refusal of a stand-in is paired with the call it still lets through. */
import { describe, expect, it, vi } from 'vitest';
import { PreflightRequiredSignal, TRIPWIRE_LIFT_REASON, isPreflightRequiredSignal } from '@recued/contracts';
import type { ExecutionSource, IngredientManifest, OpTermDeclaration } from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { CatalogSessionGrantHooks, ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/pay';

const RECORD_PAYMENT: OpTermDeclaration = {
  term: 'record_payment', record: { from: [{ arg: 'invoice_id' }] },
  measure: { kind: 'money_in', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'invoice', from: { arg: 'invoice_id' } },
};

/** `payment.create`: flagged by its name and its amount beside a currency, at `ask`, as Mollie's checkout is.
 *  `payment.list`: a read of the same, which no flag touches. */
const manifest = (terms?: readonly OpTermDeclaration[]): IngredientManifest => ({
  slug: SLUG, name: 'Pay', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: {
    'payment.create': {
      operation_id: `${SLUG}.payment.create`, risk_tier: 'write', approval: 'ask', groups: ['pay'],
      request_schema: { type: 'object', properties: { amount: { type: 'integer' }, currency: { type: 'string' }, invoice_id: { type: 'string' } } },
      ...(terms !== undefined ? { terms } : {}),
    },
    'payment.list': { operation_id: `${SLUG}.payment.list`, risk_tier: 'read', approval: 'ask', groups: ['pay'] },
  },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' }, executes: {
    'payment.create': { kind: 'rest', method: 'POST', path_template: '/payments' },
    'payment.list': { kind: 'rest', method: 'GET', path_template: '/payments' },
  } } },
} as unknown as IngredientManifest);

const schedule = { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'recued-core/take-payments' } as ExecutionSource;
const trigger = { channel: 'reactive', actor: 'system', event_kind: 'records.created', source_recipe: 'recued-core/take-payments' } as ExecutionSource;
const ownerByHand: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 'tok_1' };

const call = (source: ExecutionSource, terms?: readonly OpTermDeclaration[],
  options: { readonly operation?: string; readonly standIns?: 'grant' | 'preapproval_and_rule' } = {}) => {
  const executor = vi.fn<IngredientExecutor>(async () => ({ id: 'pay_1' }));
  // What stands in for an ask today: a session grant that matches every call, or (no grant matching) the run's trigger
  // pre-approval and a learned rule.
  const byGrant = (options.standIns ?? 'grant') === 'grant';
  const grants = { match: vi.fn<CatalogSessionGrantHooks['match']>(() => (byGrant ? 'grant-1' : null)), consume: vi.fn(() => true),
    mint: vi.fn(() => undefined) };
  const triggerPreapprovals = { admit: vi.fn(() => 'pre-1') };
  const chainRules = { admit: vi.fn(() => (byGrant ? null : 'rule-1')) };
  const operation = options.operation ?? 'payment.create';
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'take-payments' } as never, stores: {} as never, ingredientExecutor: executor,
    execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: ['payment.create', 'payment.list'] }),
    catalogSessionGrants: grants,
    chainRules,
    ...(byGrant ? {} : { triggerPreapprovals }),
  } as ExecutionContext;
  const promise = runCatalogOperation(ctx, manifest(terms), SLUG,
    { operation, args: { invoice_id: 'inv_1', amount: 12_500, currency: 'USD' }, connection: 'pay' },
    'pay', undefined, undefined, { step_id: 'pay' } as never);
  return { promise, executor, grants, triggerPreapprovals, chainRules };
};

const outcome = async (promise: Promise<unknown>): Promise<{ kind: 'ran' | 'asked' | 'refused'; error?: unknown }> => {
  try { await promise; return { kind: 'ran' }; } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked', error };
    return { kind: 'refused', error };
  }
};

describe('D-410 slice 2 — a flagged op without a Measure, at the catalog gateway', () => {
  it('in a schedule\'s run it asks, carrying the flag\'s reason, and the session grant does not stand in', async () => {
    const { promise, executor } = call(schedule);
    const asked = await outcome(promise);
    expect(asked.kind).toBe('asked');
    expect((asked.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe(TRIPWIRE_LIFT_REASON);
    expect(executor).not.toHaveBeenCalled();
    // A rule's or an auto-run's run too.
    expect((await outcome(call(trigger).promise)).kind).toBe('asked');
  });

  it('where the owner watches, the same grant stands in as before', async () => {
    const { promise, executor } = call(ownerByHand);
    expect((await outcome(promise)).kind).toBe('ran');
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it('nor does the trigger\'s pre-approval or a learned rule, which stand in for the declared op', async () => {
    const flagged = call(trigger, undefined, { standIns: 'preapproval_and_rule' });
    expect((await outcome(flagged.promise)).kind).toBe('asked');
    expect(flagged.triggerPreapprovals.admit).not.toHaveBeenCalled();
    expect(flagged.chainRules.admit).not.toHaveBeenCalled();
    const declared = call(trigger, [RECORD_PAYMENT], { standIns: 'preapproval_and_rule' });
    expect((await outcome(declared.promise)).kind).toBe('ran');
    expect(declared.triggerPreapprovals.admit).toHaveBeenCalled();
  });

  it('a read of the same payments is never flagged: in a schedule\'s run it runs on the grant as before', async () => {
    const { promise, executor } = call(schedule, undefined, { operation: 'payment.list' });
    expect((await outcome(promise)).kind).toBe('ran');
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it('once the op declares what it moves, the schedule\'s run is decided as before: the grant stands in', async () => {
    const { promise, executor } = call(schedule, [RECORD_PAYMENT]);
    expect((await outcome(promise)).kind).toBe('ran');
    expect(executor).toHaveBeenCalledTimes(1);
  });
});
