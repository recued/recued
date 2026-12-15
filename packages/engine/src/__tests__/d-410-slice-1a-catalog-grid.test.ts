/** D-410 slice 1a — the catalog gateway's cell decision for a pack op inside an AI automation (`runCatalogOperation`).
 *  Every "inside" case is paired with the same call outside every AI automation, and every tightening with a case
 *  where it must not apply. */
import { describe, expect, it, vi } from 'vitest';
import { PreflightRequiredSignal, isPreflightRequiredSignal } from '@recued/contracts';
import type {
  ExecutionSource, GatewayCallAudit, GridPresetName, IncidentRank, IngredientManifest, OperationRiskTier,
} from '@recued/contracts';
import { runCatalogOperation } from '../catalog-gateway.js';
import type { CatalogSessionGrantHooks, ExecutionContext, IngredientExecutor } from '../types.js';

const SLUG = 'pub/cat';
const SHORT_OP = 'act';
const OPERATION_ID = 'pub/cat.act';

const manifestFor = (risk_tier: OperationRiskTier): IngredientManifest => ({
  slug: SLUG, name: 'Catalog', description: '', author: 'pub', kind: 'connection', category: 'action', risk_tier: 'read',
  input: {}, output: {},
  operations: { [SHORT_OP]: { operation_id: OPERATION_ID, risk_tier, groups: ['crm'] } },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://api.example.test', auth: { kind: 'none' },
    executes: { [SHORT_OP]: { kind: 'rest', method: 'POST', path_template: '/act' } } } },
} as unknown as IngredientManifest);

const reactive = (grid?: { preset: GridPresetName; incident: IncidentRank }): ExecutionSource => ({
  channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: 'recued-core/desk',
  ...(grid !== undefined
    // D-410 slice 6 — and the op is one it may read, as data the owner granted by name: a read outside an automation's
    // reach is refused at the gate before any cell (§6).
    ? { ai_automation: { automation_id: 'dsh_desk', incident_rank: grid.incident, grid: { preset: grid.preset }, reach: { data: [OPERATION_ID] } } }
    : {}),
});

const harness = (source: ExecutionSource, extra: Partial<ExecutionContext> = {}) => {
  const audits: GatewayCallAudit[] = [];
  const executor = vi.fn<IngredientExecutor>().mockResolvedValue({ ok: true });
  const match = vi.fn<CatalogSessionGrantHooks['match']>(() => 'grant-1');
  const ctx: ExecutionContext = {
    recipe: { recipe_id: 'r1' } as never, stores: {} as never, ingredientExecutor: executor,
    execution_source: source, actor: source.actor,
    connectionProfileResolver: () => ({ allowed_operations: [SHORT_OP] }),
    catalogSessionGrants: { match, consume: vi.fn(() => true), mint: vi.fn(() => undefined) },
    onGatewayCall: (event) => { audits.push(event); },
    ...extra,
  };
  const call = (risk: OperationRiskTier) => runCatalogOperation(ctx, manifestFor(risk), SLUG,
    { operation: SHORT_OP, args: { record: 'deal_1' }, connection: 'crm' }, 'crm', undefined, undefined,
    { step_id: 'act' } as never);
  return { call, audits, executor, match };
};

const outcome = async (promise: Promise<unknown>): Promise<{ kind: 'ran' | 'asked' | 'refused'; error?: unknown }> => {
  try { await promise; return { kind: 'ran' }; } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) return { kind: 'asked', error };
    return { kind: 'refused', error };
  }
};

describe('D-410 slice 1a — the catalog gateway inside an AI automation', () => {
  it('a read runs on an Auto cell and its audit row keeps the grid decision; outside, the row keeps none', async () => {
    const inside = harness(reactive({ preset: 'balanced', incident: 'routine' }));
    expect((await outcome(inside.call('read'))).kind).toBe('ran');
    expect(inside.audits.at(-1)?.grid).toMatchObject({ action_rank: 1, cell: 'auto', action: 'run', term: null });
    const outside = harness(reactive());
    await outcome(outside.call('read'));
    expect(outside.audits.every((row) => row.grid === undefined)).toBe(true);
  });

  it('a write asks on its cell, carrying the cell\'s lift reason, and no session grant is even consulted', async () => {
    const inside = harness(reactive({ preset: 'balanced', incident: 'routine' }));
    const asked = await outcome(inside.call('write'));
    expect(asked.kind).toBe('asked');
    expect((asked.error as PreflightRequiredSignal).authorization_provenance?.lift_reason).toBe('ai_automation_cell');
    expect(inside.match).not.toHaveBeenCalled();
    expect(inside.executor).not.toHaveBeenCalled();
  });

  it('a destructive op is refused where its cell is Not allowed, audited with the grid; at Routine it asks', async () => {
    const critical = harness(reactive({ preset: 'balanced', incident: 'critical' }));
    const refused = await outcome(critical.call('destructive'));
    expect(refused.kind).toBe('refused');
    expect(String((refused.error as Error).message)).toContain('cell: Not allowed, from Balanced');
    expect(critical.audits.at(-1)).toMatchObject({ outcome: 'failed', failure_mode: 'ai_automation_not_allowed',
      grid: { action_rank: 5, cell: 'not_allowed' } });
    expect((await outcome(harness(reactive({ preset: 'balanced', incident: 'routine' })).call('destructive'))).kind).toBe('asked');
  });

  it('Pause AI refuses even a read inside one, as a pause; outside one it does nothing', async () => {
    const paused = harness(reactive({ preset: 'balanced', incident: 'routine' }), { aiAutomationPaused: () => 'Pause AI is on' });
    const refused = await outcome(paused.call('read'));
    expect(refused.kind).toBe('refused');
    expect(paused.audits.at(-1)).toMatchObject({ failure_mode: 'ai_automation_paused' });
    const outside = harness(reactive(), { aiAutomationPaused: () => 'Pause AI is on' });
    expect((await outcome(outside.call('read'))).kind).toBe('ran');
  });

  it('the owner\'s "Always ask" for the op asks inside, over an Auto cell', async () => {
    const scan = ((scope: string, key: readonly string[]) => scope === 'owner_operation'
      && key[0] === SLUG && key[1] === OPERATION_ID
      ? [{ segments: [SLUG, OPERATION_ID], value: { approval: 'always', op_hash: 'fixture' } }] : []) as never;
    const ruled = harness(reactive({ preset: 'balanced', incident: 'routine' }), { contractScan: scan });
    const asked = await outcome(ruled.call('read'));
    expect(asked.kind).toBe('asked');
    // Without the ruling, the same read runs on its Auto cell.
    expect((await outcome(harness(reactive({ preset: 'balanced', incident: 'routine' })).call('read'))).kind).toBe('ran');
  });
});

describe('D-410 slice 4a — the catalog gateway in a case the owner holds, and the automation\'s own pause', () => {
  const HELD = 'the owner holds this case until they hand it back';
  /** The same automation's call, inside one of its cases. */
  const inCase = (case_id: string, automation_id = 'dsh_desk'): ExecutionSource => {
    const source = reactive({ preset: 'balanced', incident: 'routine' }) as ExecutionSource & { ai_automation: object };
    return { ...source, ai_automation: { ...source.ai_automation, automation_id, case_id } } as ExecutionSource;
  };

  it('a write in a case the owner holds is refused as held, audited so, with nothing asked; a read in it still runs', async () => {
    const holds = vi.fn((case_id: string) => (case_id === 'case_1' ? HELD : undefined));
    const held = harness(inCase('case_1'), { aiAutomationCaseHeld: holds });
    const refused = await outcome(held.call('write'));
    expect(refused.kind).toBe('refused');
    expect(String((refused.error as Error).message)).toContain(`handed over: ${HELD}`);
    // A pack's write that declares no term reaches outside Recued: 4 (§3.4, 6).
    expect(held.audits.at(-1)).toMatchObject({ outcome: 'failed', failure_mode: 'ai_automation_case_held',
      grid: { action_rank: 4, action: 'refuse', held: true } });
    expect(held.audits.at(-1)!.grid!.paused).toBeUndefined();
    expect(held.executor).not.toHaveBeenCalled();
    expect(holds).toHaveBeenCalledWith('case_1');
    // A look runs as its cell says.
    expect((await outcome(held.call('read'))).kind).toBe('ran');
    // Another case of the same automation, and a call in no case, are not held: the same write asks on its cell.
    expect((await outcome(harness(inCase('case_2'), { aiAutomationCaseHeld: holds }).call('write'))).kind).toBe('asked');
    const noCase = harness(reactive({ preset: 'balanced', incident: 'routine' }), { aiAutomationCaseHeld: holds });
    holds.mockClear();
    expect((await outcome(noCase.call('write'))).kind).toBe('asked');
    expect(holds).not.toHaveBeenCalled();
  });

  it('a pause over a held case refuses even a look, as a pause', async () => {
    const both = harness(inCase('case_1'), { aiAutomationPaused: () => 'Pause AI is on', aiAutomationCaseHeld: () => HELD });
    expect((await outcome(both.call('read'))).kind).toBe('refused');
    expect(both.audits.at(-1)).toMatchObject({ failure_mode: 'ai_automation_paused', grid: { paused: true } });
  });

  it('reads the pause of the automation the call runs inside: its own pause holds it, and not another automation', async () => {
    const paused = vi.fn((automation_id?: string) => (automation_id === 'dsh_desk' ? 'its own pause is on' : undefined));
    const own = harness(inCase('case_1'), { aiAutomationPaused: paused });
    expect((await outcome(own.call('read'))).kind).toBe('refused');
    expect(paused).toHaveBeenCalledWith('dsh_desk');
    expect(own.audits.at(-1)).toMatchObject({ failure_mode: 'ai_automation_paused' });
    expect((await outcome(harness(inCase('case_9', 'dsh_sales'), { aiAutomationPaused: paused }).call('read'))).kind).toBe('ran');
  });
});
