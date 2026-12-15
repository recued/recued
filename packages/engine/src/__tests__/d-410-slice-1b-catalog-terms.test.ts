/** D-410 slice 1b — the catalog gateway reads a pack op's terms (`runCatalogOperation`).
 *
 *  Outside every AI automation one thing changes, and only for an op that declares it: a term that asks every time
 *  asks everywhere, at the owner's own ceiling too, with nothing standing in (§11 Q16). Inside one, the terms rank the
 *  action, the owner's own rank moves which cell decides, and the pack's own `always` keeps asking. Each case is paired
 *  with the same call that must not change. */
import { describe, expect, it, vi } from 'vitest';
import { PreflightRequiredSignal, isPreflightRequiredSignal } from '@recued/contracts';
import type {
  ExecutionSource, GridCells, IngredientManifest, OperationApproval, OperationRiskTier, OpTermDeclaration,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { CatalogSessionGrantHooks, ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/pay';
// A name no tripwire reads as money (D-410 slice 2): these tests are about the terms, not the flag.
const SHORT_OP = 'entry.update';
const OPERATION_ID = 'pub/pay.entry.update';

const PAY_OUT: OpTermDeclaration = {
  term: 'pay_out',
  counterparty: { kind: 'account', from: [{ arg: 'destination' }] },
  measure: { kind: 'money_out', amount: { arg: 'amount' }, currency: { arg: 'currency' }, unit: 'minor' },
  settles: { record: 'bill', from: { arg: 'bill_id' } },
};
const CHANGE: OpTermDeclaration = { term: 'change_record', record: { from: [{ arg: 'record' }] } };

const manifestFor = (spec: { risk_tier: OperationRiskTier; approval?: OperationApproval; terms?: OpTermDeclaration[] }): IngredientManifest => ({
  slug: SLUG, name: 'Pay', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: { [SHORT_OP]: { operation_id: OPERATION_ID, groups: ['pay'], ...spec } },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' },
    executes: { [SHORT_OP]: { kind: 'rest', method: 'POST', path_template: '/entry' } } } },
} as unknown as IngredientManifest);

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'u1', client_token_id: 'tok_1' };
const AUTO = 'auto' as const;
const ALL_AUTO: GridCells = {
  routine: [AUTO, AUTO, AUTO, AUTO, AUTO], normal: [AUTO, AUTO, AUTO, AUTO, AUTO],
  important: [AUTO, AUTO, AUTO, AUTO, AUTO], critical: [AUTO, AUTO, AUTO, AUTO, AUTO],
};
const automation = (incident: 'routine' | 'normal', grid: { preset: 'balanced' } | { preset: 'custom'; cells: GridCells }): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
  // D-410 slice 4a — with Auto on: in rehearsal every action ranked 2 or more asks, and these tests are about the cells.
  ai_automation: { automation_id: 'dsh_desk', incident_rank: incident, grid, auto_on: true },
});

const harness = (source: ExecutionSource, extra: Partial<ExecutionContext> = {}) => {
  const executor = vi.fn<IngredientExecutor>().mockResolvedValue({ ok: true });
  const match = vi.fn<CatalogSessionGrantHooks['match']>(() => 'grant-1');
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'r1' } as never, stores: {} as never, ingredientExecutor: executor,
    execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: [SHORT_OP] }),
    catalogSessionGrants: { match, consume: vi.fn(() => true), mint: vi.fn(() => undefined) },
    ...extra,
  };
  const call = (manifest: IngredientManifest, extra: Record<string, unknown> = {}) => runCatalogOperation(ctx, manifest, SLUG,
    { operation: SHORT_OP, args: { record: 'deal_1', destination: 'acct_1', amount: 500, currency: 'usd', bill_id: 'b1', ...extra }, connection: 'pay' },
    'pay', undefined, undefined, { step_id: 'pay' } as never);
  return { call, executor, match };
};

const outcome = async (promise: Promise<unknown>): Promise<{ kind: 'ran' | 'asked' | 'refused'; error?: unknown }> => {
  try { await promise; return { kind: 'ran' }; } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked', error };
    return { kind: 'refused', error };
  }
};

describe('D-410 slice 1b — a term that asks every time asks everywhere (§11 Q16)', () => {
  it('the owner\'s own run asks for a payout their ceiling would let through, and no session grant stands in', async () => {
    const plain = harness(owner);
    expect((await outcome(plain.call(manifestFor({ risk_tier: 'write' })))).kind).toBe('ran');
    const payout = harness(owner);
    const asked = await outcome(payout.call(manifestFor({ risk_tier: 'write', terms: [PAY_OUT] })));
    expect(asked.kind).toBe('asked');
    expect((asked.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('term_pay_out');
    expect(payout.match).not.toHaveBeenCalled();
    expect(payout.executor).not.toHaveBeenCalled();
  });

  it('a term that does not ask every time changes nothing outside an automation', async () => {
    expect((await outcome(harness(owner).call(manifestFor({ risk_tier: 'write', terms: [CHANGE] })))).kind).toBe('ran');
  });

  it('an unattended run\'s pre-approval and learned rule stand in for a write, and for no payout (D-341, D-348)', async () => {
    const unattended: ExecutionSource = {
      channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
    };
    // No session grant matches, so the run's pre-approval is what would stand in.
    const hooks = () => ({
      triggerPreapprovals: { admit: vi.fn(() => 'pre-1') }, chainRules: { admit: vi.fn(() => 'rule-1') },
      catalogSessionGrants: { match: vi.fn(() => null), consume: vi.fn(() => true), mint: vi.fn(() => undefined) },
    });
    const plain = hooks();
    expect((await outcome(harness(unattended, plain).call(manifestFor({ risk_tier: 'write' })))).kind).toBe('ran');
    expect(plain.triggerPreapprovals.admit).toHaveBeenCalled();
    const payout = hooks();
    const asked = await outcome(harness(unattended, payout).call(manifestFor({ risk_tier: 'write', terms: [PAY_OUT] })));
    expect(asked.kind).toBe('asked');
    expect(payout.triggerPreapprovals.admit).not.toHaveBeenCalled();
    expect(payout.chainRules.admit).not.toHaveBeenCalled();
  });
});

describe('D-410 slice 1b — inside an AI automation the terms rank the action', () => {
  it('a declared Change a record runs on Balanced\'s Routine Auto cell, where the same op without terms asks', async () => {
    const source = automation('routine', { preset: 'balanced' });
    expect((await outcome(harness(source).call(manifestFor({ risk_tier: 'write' })))).kind).toBe('asked');
    expect((await outcome(harness(source).call(manifestFor({ risk_tier: 'write', terms: [CHANGE] })))).kind).toBe('ran');
  });

  it('the owner\'s own rank, from D-211\'s row, moves which cell decides', async () => {
    const scan = ((scope: string, key: readonly string[]) => scope === 'owner_operation' && key[0] === SLUG && key[1] === OPERATION_ID
      ? [{ segments: [SLUG, OPERATION_ID], value: { rank: 2, op_hash: 'fixture' } }] : []) as never;
    const source = automation('normal', { preset: 'balanced' });
    const manifest = manifestFor({ risk_tier: 'write', terms: [CHANGE] });
    expect((await outcome(harness(source).call(manifest))).kind).toBe('asked');
    expect((await outcome(harness(source, { contractScan: scan }).call(manifest))).kind).toBe('ran');
  });

  it('the pack\'s own `always` asks even in a cell the owner opened; without it the same op runs', async () => {
    const source = automation('routine', { preset: 'custom', cells: ALL_AUTO });
    const always = await outcome(harness(source).call(manifestFor({ risk_tier: 'write', approval: 'always', terms: [CHANGE] })));
    expect(always.kind).toBe('asked');
    expect((await outcome(harness(source).call(manifestFor({ risk_tier: 'write', terms: [CHANGE] })))).kind).toBe('ran');
  });

  it('a payout asks in that cell too, carrying its term\'s lift reason', async () => {
    const source = automation('routine', { preset: 'custom', cells: ALL_AUTO });
    const asked = await outcome(harness(source).call(manifestFor({ risk_tier: 'write', terms: [PAY_OUT] })));
    expect(asked.kind).toBe('asked');
    expect((asked.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('term_pay_out');
  });
});

describe('D-410 slice 10, part 4 — the catalog gateway reads Auto from the automation\'s dish as it decides (§1.1)', () => {
  const change = () => manifestFor({ risk_tier: 'write', terms: [CHANGE] });

  it('off now, a call of a turn that started with it on asks, as in rehearsal; on now, it runs; not read, its source '
    + 'decides', async () => {
    const autoOn = vi.fn((automation_id?: string) => (automation_id === 'dsh_desk' ? false : undefined));
    const off = harness(automation('routine', { preset: 'balanced' }), { aiAutomationAutoOn: autoOn });
    const asked = await outcome(off.call(change()));
    expect(asked.kind).toBe('asked');
    expect((asked.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('ai_automation_cell');
    expect(autoOn).toHaveBeenCalledWith('dsh_desk');
    expect(off.executor).not.toHaveBeenCalled();
    expect((await outcome(harness(automation('routine', { preset: 'balanced' }), { aiAutomationAutoOn: () => true })
      .call(change()))).kind).toBe('ran');
    expect((await outcome(harness(automation('routine', { preset: 'balanced' })).call(change()))).kind).toBe('ran');
  });

  it('on now never opens a turn that started in rehearsal', async () => {
    const source = automation('routine', { preset: 'balanced' });
    const { auto_on: _on, ...rehearsing } = (source as ExecutionSource & { ai_automation: { auto_on?: true } }).ai_automation;
    const asked = await outcome(harness({ ...source, ai_automation: rehearsing } as ExecutionSource, { aiAutomationAutoOn: () => true })
      .call(change()));
    expect(asked.kind).toBe('asked');
  });
});

describe('D-410 slice 12e, its fourth part — inside an AI automation, a term ranks only a call it holds for', () => {
  // Rental Book's contract update is the one op Recued declares so (`when_any`); the same shape here.
  const SIGNED: OpTermDeclaration = { term: 'accept_or_sign', record: { from: [{ arg: 'record' }] }, when_any: [{ arg: 'signature' }] };

  it('a call it does not hold for ranks as a Change a record, on Balanced\'s Routine Auto cell; one it holds for asks', async () => {
    const source = automation('routine', { preset: 'balanced' });
    const manifest = manifestFor({ risk_tier: 'write', terms: [CHANGE, SIGNED] });
    expect((await outcome(harness(source).call(manifest))).kind).toBe('ran');
    const signed = await outcome(harness(source).call(manifest, { signature: 'Ana Ruiz' }));
    expect(signed.kind).toBe('asked');
    expect((signed.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('term_accept_or_sign');
  });
});
