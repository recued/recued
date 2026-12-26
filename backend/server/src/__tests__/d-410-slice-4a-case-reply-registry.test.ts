/** D-410 slice 4a, part 1's fourth step — the case's reply (`case.reply`) in the tool registry and on the MCP wire.
 *
 *  It is an AI automation's own tool (§5: an outside actor never borrows the grid). The registry answers it by name,
 *  so a held reply resumes once the owner approves it, and lists it nowhere: not to the owner's chat, nor `tools.search`,
 *  nor the MCP wire, nor a door's grant picker. Only an automation's own turn runs it. Each negative here is paired with
 *  the positive beside it (the Tier-1 tool the wire does list; the automation's own call that does run), so none
 *  passes by everything being refused. The composed path is `d-410-slice-3-automation-composed.test.ts`. */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  AI_AUTOMATION_REPLY_TOOL, AI_AUTOMATION_REPLY_TOOL_ENTRY, D165_CONTRACT_SCHEMA, TIER1_TOOL_DESCRIPTORS, aiAutomationOf, switchedOverAiAutomation,
  aiAutomationTurnSource, type ChatDispatchContext, type InternalToolRegistry, type ToolEntry,
} from '@recued/contracts';

import { wrapRegistryWithAiAutomationTools } from '../ai-automation/case-reply.js';
import { AI_AUTOMATION_ONLY_TOOL_REFUSED } from '../ai-automation/turn-text.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createMcpHttpDispatch, isMcpWireRegistryTool } from '../mcp-server.js';
import { createContractOverlayResolver } from '../policy-contract-overlay.js';
import { createRecipeStore } from '../recipe-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractStore } from '../storage/contract-store.js';

const WORK: ToolEntry = { ...TIER1_TOOL_DESCRIPTORS['work.create'], tier: 1 };

const registry = () => {
  const inner: InternalToolRegistry = {
    list: () => [WORK], listByTier: (tier) => (tier === 1 ? [WORK] : []),
    getByName: (name) => (name === WORK.name ? WORK : null), subscribeRefresh: () => () => {},
    dispatch: async (name) => (name === WORK.name ? { ok: true, result: { id: 'work_1' } } : { ok: false, reason: 'unknown_tool' }),
  };
  const reply = vi.fn(async (_args: unknown, ctx: ChatDispatchContext) =>
    ({ ok: true as const, result: { sent: true, case_id: aiAutomationOf(ctx.execution_source!)?.case_id } }));
  return { wrapped: wrapRegistryWithAiAutomationTools(inner, { [AI_AUTOMATION_REPLY_TOOL]: reply }), reply, inner };
};

const SOURCE = aiAutomationTurnSource({
  dish_id: 'dsh_desk', recipe_id: 'front-desk', case_id: 'case_1', incident_rank: 'normal',
  settings: switchedOverAiAutomation({ ai_automation: {
    switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'free_pool',
  } })!,
});

describe('the case\'s reply in the tool registry', () => {
  it('is answered by name and listed nowhere', () => {
    const { wrapped } = registry();
    expect(wrapped.getByName('case.reply')).toBe(AI_AUTOMATION_REPLY_TOOL_ENTRY);
    expect(wrapped.getByName('work.create')).toBe(WORK);
    expect(wrapped.list().map((entry) => entry.name)).toEqual(['work.create']);
    expect(wrapped.listByTier(1).map((entry) => entry.name)).toEqual(['work.create']);
  });

  it('runs for an automation\'s own turn, and is refused to every other caller before its handler', async () => {
    const { wrapped, reply } = registry();
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, { channel: 'internal_function_call', execution_source: SOURCE }))
      .toEqual({ ok: true, result: { sent: true, case_id: 'case_1' } });
    const refused = { ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED };
    // The owner's chat (no source given is the owner's), the owner's own chat source, and an AI app's.
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, { channel: 'internal_function_call' })).toEqual(refused);
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, {
      channel: 'internal_function_call',
      execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 's', user_id: 'owner', turn_id: 't' },
    })).toEqual(refused);
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, {
      channel: 'mcp_wire', mcp_token_id: 'tok', execution_source: { channel: 'mcp', actor: 'contracted_user', mcp_token_id: 'tok', contract_id: 'k-1' } as never,
    })).toEqual(refused);
    // An automation's source under a contract is no automation's own turn either.
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, {
      channel: 'internal_function_call', execution_source: { ...SOURCE, contract_id: 'k-1' } as never,
    })).toEqual(refused);
    expect(reply).toHaveBeenCalledTimes(1);
    // Every other tool goes on to the registry beneath it.
    expect(await wrapped.dispatch('work.create', { title: 'x' }, { channel: 'internal_function_call' })).toEqual({ ok: true, result: { id: 'work_1' } });
  });

  it('runs each of the automation\'s tools by its own handler: one with none is refused, even for its own turn', async () => {
    const { inner } = registry();
    const work = vi.fn(async () => ({ ok: true as const, result: { id: 'work_1' } }));
    // A handler under another name, as a second automation tool's would be: never handed this one's call.
    const wrapped = wrapRegistryWithAiAutomationTools(inner, { 'case.other': work });
    expect(await wrapped.dispatch('case.reply', { body: 'Hi' }, { channel: 'internal_function_call', execution_source: SOURCE }))
      .toEqual({ ok: false, reason: 'unknown_tool', detail: AI_AUTOMATION_ONLY_TOOL_REFUSED });
    expect(work).not.toHaveBeenCalled();
  });
});

describe('the case\'s reply on the MCP wire', () => {
  const wire = () => {
    const dir = mkdtempSync(join(tmpdir(), 'recued-d410-reply-mcp-'));
    const store = createContractStore(new Database(':memory:'));
    store.seedSchema(D165_CONTRACT_SCHEMA);
    const definitions = createContractDefinitionStore(store);
    const contract = definitions.mint({ minted_by: 'owner', display_name: 'Claude Desktop', scope: { channels: ['mcp'] },
      door_types: ['mcp'], expiry_at: Date.now() + 365 * 86_400_000, max_uses: 5 });
    const overlay = createContractOverlayResolver({ definitionStore: definitions });
    const { wrapped, reply } = registry();
    const deps = {
      recipeStore: createRecipeStore(join(dir, 'recipes')), executorConfig: { manifests: createManifestRegistry(join(dir, 'manifests')) },
      baseVault: {}, mcpTokenId: 'http_claude', agentId: 'claude-desktop', boundContractId: contract.contract_id,
      boundContractActive: overlay.isContractLive(contract.contract_id), contractOverlay: overlay, mcpPrincipalActive: () => true,
      inboundTokenAuthorize: () => true, internalRegistry: wrapped,
    } as never;
    const send = async (body: Record<string, unknown>) => await createMcpHttpDispatch(deps)({ jsonrpc: '2.0', id: 1, ...body }) as {
      result: { tools?: Array<{ name: string }>; isError?: boolean; content?: Array<{ text: string }> } };
    return { send, reply };
  };

  it('is not listed for any AI app, nor offered for its grant; the Tier-1 tool beside it is', async () => {
    const { send } = wire();
    const listed = (await send({ method: 'tools/list' })).result.tools!.map((tool) => tool.name);
    expect(listed).toContain('work_create');
    expect(listed).not.toContain('case_reply');
    // The door grant picker filters by the same predicate.
    expect(isMcpWireRegistryTool({ name: 'work.create', tier: 1 })).toBe(true);
    expect(isMcpWireRegistryTool({ name: 'case.reply', tier: 1 })).toBe(false);
  });

  it('a call to it reads as a tool the wire does not have, and nothing runs', async () => {
    const { send, reply } = wire();
    const answered = await send({ method: 'tools/call', params: { name: 'case.reply', arguments: { body: 'Hi' } } });
    expect(answered.result.isError).toBe(true);
    expect(answered.result.content![0]!.text).toBe('Unknown tool: case.reply');
    expect(reply).not.toHaveBeenCalled();
  });
});
