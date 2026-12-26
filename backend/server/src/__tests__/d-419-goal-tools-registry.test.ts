/** D-419 slice 3 (§5.8) — the tools only a goal's turn has, in the tool registry and on the MCP wire: answered by name, so
 *  an email its owner approved still goes, and listed nowhere. Each negative is paired with the tool beside it that is
 *  listed, so none passes by everything being hidden. Who may run one is in `../goals/__tests__/goal-work.test.ts`. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { D165_CONTRACT_SCHEMA, GOAL_ONLY_TOOL_ENTRIES, TIER1_TOOL_DESCRIPTORS, type InternalToolRegistry, type ToolEntry } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { wrapRegistryWithGoalTools, type GoalTools } from '../goals/goal-tools.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createMcpHttpDispatch, isMcpWireRegistryTool } from '../mcp-server.js';
import { createContractOverlayResolver } from '../policy-contract-overlay.js';
import { createRecipeStore } from '../recipe-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractStore } from '../storage/contract-store.js';

const WORK: ToolEntry = { ...TIER1_TOOL_DESCRIPTORS['work.create'], tier: 1 };
const GOAL_TOOLS = GOAL_ONLY_TOOL_ENTRIES.map((entry) => entry.name);

const registry = (tools?: Pick<GoalTools, 'run'>) => {
  const inner: InternalToolRegistry = {
    list: () => [WORK], listByTier: (tier) => (tier === 1 ? [WORK] : []), getByName: (name) => (name === WORK.name ? WORK : null), subscribeRefresh: () => () => {},
    dispatch: async (name) => (name === WORK.name ? { ok: true, result: { id: 'work_1' } } : { ok: false, reason: 'unknown_tool' }),
  };
  return wrapRegistryWithGoalTools(inner, () => tools as GoalTools | undefined);
};

describe('a goal\'s own tools in the tool registry', () => {
  it('are answered by name and listed nowhere', () => {
    const wrapped = registry();
    expect(GOAL_TOOLS).toHaveLength(10);
    for (const entry of GOAL_ONLY_TOOL_ENTRIES) expect(wrapped.getByName(entry.name)).toBe(entry);
    expect(wrapped.list().map((entry) => entry.name)).toEqual(['work.create']); expect(wrapped.listByTier(1).map((entry) => entry.name)).toEqual(['work.create']);
  });
  it('run by the goals\' own hand, and are refused while there are no goals yet; every other tool goes on beneath', async () => {
    const run = vi.fn(async () => ({ ok: true as const, result: { kept: true } })); const ctx = { channel: 'internal_function_call' } as const;
    expect(await registry({ run }).dispatch('goal.keep_result', { title: 'x' }, ctx)).toEqual({ ok: true, result: { kept: true } });
    expect(run).toHaveBeenCalledWith('goal.keep_result', { title: 'x' }, ctx);
    expect(await registry().dispatch('goal.keep_result', {}, ctx)).toMatchObject({ ok: false, reason: 'unknown_tool' });
    expect(await registry({ run }).dispatch('work.create', { title: 'x' }, ctx)).toEqual({ ok: true, result: { id: 'work_1' } }); expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('⛔ a goal\'s own tools on the MCP wire', () => {
  const run = vi.fn(async () => ({ ok: true as const, result: {} }));
  const send = async (body: Record<string, unknown>) => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-d419-goal-mcp-'));
    const store = createContractStore(new Database(':memory:')); store.seedSchema(D165_CONTRACT_SCHEMA);
    const definitions = createContractDefinitionStore(store);
    const contract = definitions.mint({ minted_by: 'owner', display_name: 'Claude Desktop', scope: { channels: ['mcp'] }, door_types: ['mcp'], expiry_at: Date.now() + 365 * 86_400_000, max_uses: 5 });
    const overlay = createContractOverlayResolver({ definitionStore: definitions });
    const dispatch = createMcpHttpDispatch({
      recipeStore: createRecipeStore(join(dir, 'recipes')), executorConfig: { manifests: createManifestRegistry(join(dir, 'manifests')) }, baseVault: {}, mcpTokenId: 'http_claude',
      agentId: 'claude-desktop', boundContractId: contract.contract_id, boundContractActive: overlay.isContractLive(contract.contract_id), contractOverlay: overlay,
      mcpPrincipalActive: () => true, inboundTokenAuthorize: () => true, internalRegistry: registry({ run }),
    } as never);
    return (await dispatch({ jsonrpc: '2.0', id: 1, ...body }) as { result: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] } }).result;
  };
  it('no AI app is listed one, or offered one for its grant; the tool beside them is', async () => {
    const listed = (await send({ method: 'tools/list' })).tools!.map((tool) => tool.name);
    expect(listed).toContain('work_create'); expect(listed.filter((name) => name.startsWith('goal'))).toEqual([]);
    expect(isMcpWireRegistryTool({ name: 'work.create', tier: 1 })).toBe(true);
    for (const name of GOAL_TOOLS) expect(isMcpWireRegistryTool({ name, tier: 1 }), name).toBe(false);
  });
  it.each(GOAL_TOOLS)('a call to %s reads as a tool the wire does not have, and nothing runs', async (name) => {
    expect(await send({ method: 'tools/call', params: { name, arguments: {} } })).toMatchObject({ isError: true, content: [{ text: `Unknown tool: ${name}` }] });
    expect(run).not.toHaveBeenCalled();
  });
});
