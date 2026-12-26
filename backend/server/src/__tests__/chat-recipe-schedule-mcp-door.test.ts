/** The owner, 2026-12-05, retiring 2026-10-05's "cli: allows": no MCP caller is offered `recipe.schedule`, nor, the
 *  same day, the scheduled prompts' six tools, which had the same route for the owner's local client.
 *
 *  That ruling let the owner's own local MCP client schedule a recipe. Its route was the MCP source with no token (the
 *  stdio sentinel), and since D-411 slice 5 no door makes one: every caller past the bearer check carries a token and
 *  is an AI app, and an AI app cannot schedule recipes (the "Schedule recipes" switch says so). The door still listed
 *  the tool to every caller and refused every call. Now the wire leaves it out (`MCP_WIRE_HIDDEN_REGISTRY_TOOLS`): not
 *  listed, refused by name before its handler, and not offered for a grant. The owner schedules from their own chat.
 *
 *  Driven through the REAL `composeMcpHttpTransport`, with the real `recipe.schedule` handler and its check, the real
 *  admission gate over real contract stores, and real recipe and schedule stores; for the scheduled prompts, their
 *  real handler over the real prompt-schedule service. The owner's chat schedules both through the same registry, so a
 *  refusal below is the wire's, not a fixture that cannot schedule. */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MCP_INBOUND_TOKEN_PREFIX, TIER1_TOOL_NAMES, opGrantEntry, primitiveGrantEntry, type ExecutionSource,
  type InternalToolRegistry, type McpInboundTokenRecord, type RecipeDefinition,
} from '@recued/contracts';
import { createInternalToolRegistry } from '@recued/middleware/internal-tool-registry/index.js';
import { composeMcpHttpTransport } from '../composition/bin/wire-mcp-http-transport.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { buildChatToolRegistryInputs, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { withQueuedChatTurns } from '../chat-turn-queue.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { GOAL_TOOLS, PROMPT_SCHEDULE_TOOLS, isMcpWireRegistryTool } from '../mcp-server.js';
import { createPromptSchedules } from '../prompt-schedules.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createRecipeStore } from '../recipe-store.js';
import { createScheduleStore } from '../schedule-store.js';
import { createInstalledRecipeScheduler } from '../schedule-installed-recipe.js';
import type { ScheduleHandlerDeps } from '../schedule-handler.js';
import { createContractStore } from '../storage/contract-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';

const NOW = Date.now();
const OP = 'core.schedule.recipe';
const REFUSAL = 'Tool \'recipe.schedule\' is not offered on the MCP wire: an AI app cannot schedule recipes. The owner '
  + 'schedules them in Recued, from their own chat or Automation.';

const PROMPT_REFUSAL = (name: string): string => `Tool '${name}' is not offered on the MCP wire: an AI app cannot use `
  + 'scheduled prompts. The owner schedules them in Recued, from their own chat or Automation.';
/** A tool the wire lists to an AI app granted it: the list below is the caller's own, not one that came back empty. */
const SIBLING = 'contact.search';

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The real prompt-schedule service, over a real chat store and turn queue (`prompt-schedules.test.ts`'s fixture). */
const promptSchedules = () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  ensureChatSchema(db);
  const store = createChatStore(db);
  const registry: InternalToolRegistry = { list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const signature = { server_kind: 'recued' as const, version: 'test', instance_id: 'mcp-door' };
  const raw = createChatOrchestrator({ chatStore: store, registry, selfSignature: signature });
  const orchestrator = withQueuedChatTurns(raw, { db, store, pollMs: 10 });
  const queue = orchestrator.turnQueue!;
  const service = createPromptSchedules({ db, store, instanceId: signature.instance_id, queue, runTurn: raw.runTurn,
    now: () => NOW, readPlans: async () => [] });
  closers.push(() => { if (db.open) db.close(); }, () => queue.close());
  return service;
};

/** The owner's canonical CLI bearer, as the door resolves it. */
const CLI_TOKEN_ID = 'A'.repeat(16);
const CLI_BEARER = `${CLI_TOKEN_ID}.${'B'.repeat(44)}`;
const CLI_RECORD = {
  token_id: CLI_TOKEN_ID, client_kind: 'cli', client_label: 'CLI', issued_at: 1_000, last_used_at: null,
  revoked_at: null, revocation_reason: null, metadata: null,
};
const KEY_BEARER = `${MCP_INBOUND_TOKEN_PREFIX}appKeyBearer123`;
const OWNER_CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 's1', user_id: 'owner' };

const door = () => {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-schedule-mcp-door-'));
  dirs.push(dir);
  const recipes = createRecipeStore(dir, new Database(':memory:'));
  recipes.save({
    recipe_id: 'daily-digest', version: 1,
    metadata: { name: 'Daily digest', description: 'fixture', author: 'recued-core', tags: [] }, steps: [],
  } as unknown as RecipeDefinition, 'recued-core', 'bundled');
  const schedules = createScheduleStore(new Database(':memory:'));
  const contracts = createContractStore(new Database(':memory:'), { now: () => NOW });
  const grants = createContractGrantEntryStore(contracts);
  const defs = createContractDefinitionStore(contracts, { now: () => NOW });
  const gate = createOpAdmissionGate({ grantEntryStore: grants, definitionStore: defs, now: () => NOW });
  const prompts = promptSchedules();
  // An app whose contract grants everything scheduling takes, recipes and prompts, and a sibling tool the wire still
  // lists.
  const tools = ['recipe.schedule', ...PROMPT_SCHEDULE_TOOLS, ...GOAL_TOOLS, SIBLING];
  const entries = [opGrantEntry(OP), opGrantEntry('core.schedule.prompt'), ...tools.map(primitiveGrantEntry)];
  const app = defs.mint({
    minted_by: 'owner', display_name: 'App',
    scope: { channels: ['mcp'], actors: ['contracted_user'], operation_ids: entries },
  });
  for (const entry of entries) grants.set(app.contract_id, entry, true, NOW);
  const key: McpInboundTokenRecord = {
    token_id: 'app-key-1', bearer_hash: 'hash', label: 'App', created_at: 1_000, revoked_at: null,
    grants: Object.fromEntries(tools.map((name) => [name, true])), concurrency_tier: 3, chat_mode: null,
    contract_id: app.contract_id, updated_at: 1_000,
  };
  const deps: ChatToolHandlerDeps = {
    getContactStore: () => undefined,
    getCollectionRegistry: () => undefined,
    getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined,
    getRecipeStore: () => recipes,
    getExecutorConfig: () => ({ manifests: { get: () => null } }) as never,
    getExecuteRecipe: () => undefined,
    getOpAdmissionGate: () => gate,
    getInstalledRecipeScheduler: () => createInstalledRecipeScheduler({
      scheduleDeps: { store: schedules, instanceId: 'i-1' } as ScheduleHandlerDeps,
      recipeStore: recipes,
      packs: { scanInstalledPacks: () => [], getManifest: () => null },
    }),
    getPromptSchedules: () => prompts,
  };
  const inputs = buildChatToolRegistryInputs(deps);
  const registry = createInternalToolRegistry({ tier1Handlers: inputs.tier1Handlers, tier1Checks: inputs.tier1Checks });
  const executeDeps = {
    recipeStore: recipes,
    executorConfig: { manifests: createManifestRegistry('/nonexistent') },
    baseVault: {},
    opAdmissionGate: gate,
    contractOverlay: {
      isContractLive: () => true, permitsDoorType: () => true, shouldMeterUse: () => false, recordUse: () => {},
    },
  } as unknown as ExecuteHandlerDeps;
  const bundle = composeMcpHttpTransport({
    executeDeps,
    vaultStore: undefined,
    housekeepingStateStore: undefined,
    internalRegistry: registry,
    clientTokens: { verify: async () => ({ ok: true, record: CLI_RECORD }), touch: () => {} } as never,
    inboundTokenStore: {
      verifyBearer: ({ bearer }: { bearer: string }) => (bearer === KEY_BEARER ? key : null),
      getTokenById: (token_id: string) => (token_id === key.token_id ? key : null),
    } as never,
  })!;
  return { bundle, registry, schedules, prompts, key };
};

type Door = ReturnType<typeof door>;
type Dispatch = (envelope: unknown, token?: string) => Promise<unknown>;
const ARGS = () => ({
  recipe_id: 'recued-core/daily-digest', mode: 'one_shot',
  run_at: new Date(Date.now() + 86_400_000).toISOString().replace('Z', '+00:00'),
});

describe('recipe.schedule is not on the MCP wire (the owner, 2026-12-05: "cli: allows" retired)', () => {
  it('the owner\'s chat schedules through the same registry (the fixture can schedule)', async () => {
    const d = door();
    const res = await d.registry.dispatch('recipe.schedule', ARGS(),
      { channel: 'internal_function_call', session_id: 's1', turn_id: 't1', execution_source: OWNER_CHAT });
    expect(res).toMatchObject({ ok: true, result: { status: 'scheduled', recipe_id: 'recued-core/daily-digest' } });
    expect(d.schedules.list()).toHaveLength(1);
  });

  type Pick = (d: Door) => [Dispatch, string];
  it.each<[string, Pick]>([
    ['the owner\'s CLI bearer, on the network door', (d) => [d.bundle.mcpHttpDeps.dispatch, CLI_BEARER]],
    ['the owner\'s CLI bearer, on the local door', (d) => [d.bundle.localMcpDeps.dispatch, CLI_BEARER]],
    ['an app\'s contract key whose contract grants it', (d) => [d.bundle.mcpHttpDeps.dispatch, KEY_BEARER]],
    ['the key saved for an app, on the local door', (d) =>
      [d.bundle.localMcpDeps.dispatch, d.bundle.localMcpDeps.principalForSavedKey(d.key.token_id)]],
  ])('%s: not listed, and a call is refused by name before it schedules', async (_caller, pick) => {
    const d = door();
    const [dispatch, bearer] = pick(d);
    const list = await dispatch({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} }, bearer) as {
      result?: { tools: Array<{ name: string }> }; error?: unknown;
    };
    const names = (list.result?.tools ?? []).map((tool) => tool.name);
    // The sibling it still lists shows the list is the caller's own, not one that came back empty.
    expect({
      error: list.error, sibling: names.includes('contact_search'),
      recipe_schedule: names.includes('recipe_schedule'),
    }).toEqual({ error: undefined, sibling: true, recipe_schedule: false });
    const call = await dispatch({ jsonrpc: '2.0', id: 'c', method: 'tools/call',
      params: { name: 'recipe.schedule', arguments: ARGS() } }, bearer) as {
      result?: { content: Array<{ text: string }>; isError?: boolean }; error?: { message: string };
    };
    expect({
      error: call.error, refused: call.result?.isError === true, answer: call.result?.content[0]?.text,
      scheduled: d.schedules.list().length,
    }).toEqual({ error: undefined, refused: true, answer: REFUSAL, scheduled: 0 });
    // Before its arguments are read: a caller is told the tool is not offered, never to fix what it sent.
    const bare = await dispatch({ jsonrpc: '2.0', id: 'b', method: 'tools/call',
      params: { name: 'recipe.schedule', arguments: {} } }, bearer) as {
      result?: { content: Array<{ text: string }> };
    };
    expect(bare.result?.content[0]?.text).toBe(REFUSAL);
  });

  it('a door\'s contract is not offered it as a grant; its sibling still is', () => {
    expect(isMcpWireRegistryTool({ name: 'recipe.schedule', tier: 1 })).toBe(false);
    expect(isMcpWireRegistryTool({ name: SIBLING, tier: 1 })).toBe(true);
  });
});

const ONCE = () => ({
  title: 'Mail summary', prompt: 'Summarize the unread mail in my work mailbox.', mode: 'one_shot',
  time_zone: 'UTC', run_at: new Date(NOW + 86_400_000).toISOString(),
});

describe('the scheduled prompts are not on the MCP wire either (the same day, the same dead route)', () => {
  it('the owner\'s chat schedules a prompt, and lists it, through the same registry (the fixture can schedule)', async () => {
    const d = door();
    const ctx = { channel: 'internal_function_call' as const, session_id: 's1', turn_id: 't1', execution_source: OWNER_CHAT };
    expect(await d.registry.dispatch('schedule.run_prompt', ONCE(), ctx)).toMatchObject({ ok: true });
    expect(await d.prompts.list()).toHaveLength(1);
    expect(await d.registry.dispatch('schedule.list', { all: true }, { ...ctx, turn_id: 't2' }))
      .toMatchObject({ ok: true, result: [{ title: 'Mail summary' }] });
  });

  type Pick = (d: Door) => [Dispatch, string];
  it.each<[string, Pick]>([
    ['the owner\'s CLI bearer, on the network door', (d) => [d.bundle.mcpHttpDeps.dispatch, CLI_BEARER]],
    ['the owner\'s CLI bearer, on the local door', (d) => [d.bundle.localMcpDeps.dispatch, CLI_BEARER]],
    ['an app\'s contract key whose contract grants them', (d) => [d.bundle.mcpHttpDeps.dispatch, KEY_BEARER]],
    ['the key saved for an app, on the local door', (d) =>
      [d.bundle.localMcpDeps.dispatch, d.bundle.localMcpDeps.principalForSavedKey(d.key.token_id)]],
  ])('%s: none listed, and each call is refused by name before it schedules', async (_caller, pick) => {
    const d = door();
    const [dispatch, bearer] = pick(d);
    const list = await dispatch({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} }, bearer) as {
      result?: { tools: Array<{ name: string }> }; error?: unknown;
    };
    const names = (list.result?.tools ?? []).map((tool) => tool.name);
    expect({ error: list.error, sibling: names.includes('contact_search'), listed: names.filter((name) => name.startsWith('schedule')) })
      .toEqual({ error: undefined, sibling: true, listed: [] });
    // Each with what it would take, and each bare: told the tool is not offered, never to fix what it sent.
    const sent: Record<string, Record<string, unknown>> = {
      'schedule.run_prompt': ONCE(), 'schedule.list': { all: true },
      'schedule.update': { schedule_id: 'ps_1', expected_revision: 1, title: 'Other' },
      'schedule.pause': { schedule_id: 'ps_1', expected_revision: 1 },
      'schedule.resume': { schedule_id: 'ps_1', expected_revision: 1 },
      'schedule.remove': { schedule_id: 'ps_1', expected_revision: 1 },
    };
    const answers: Record<string, unknown> = {};
    for (const name of PROMPT_SCHEDULE_TOOLS) {
      for (const args of [sent[name], {}]) {
        const call = await dispatch({ jsonrpc: '2.0', id: `c-${name}`, method: 'tools/call',
          params: { name, arguments: args } }, bearer) as {
          result?: { content: Array<{ text: string }>; isError?: boolean }; error?: { message: string };
        };
        answers[`${name} ${Object.keys(args ?? {}).length === 0 ? 'bare' : 'sent'}`] = {
          error: call.error, refused: call.result?.isError === true, answer: call.result?.content[0]?.text,
        };
      }
    }
    expect(answers).toEqual(Object.fromEntries(PROMPT_SCHEDULE_TOOLS.flatMap((name) => ['sent', 'bare'].map((how) =>
      [`${name} ${how}`, { error: undefined, refused: true, answer: PROMPT_REFUSAL(name) }]))));
    expect(await d.prompts.list()).toEqual([]);
  });

  it('none is offered to a door\'s contract as a grant, and the list is every scheduled-prompt tool chat has', () => {
    for (const name of PROMPT_SCHEDULE_TOOLS) expect(isMcpWireRegistryTool({ name, tier: 1 })).toBe(false);
    expect([...PROMPT_SCHEDULE_TOOLS].sort()).toEqual(TIER1_TOOL_NAMES.filter((name) => name.startsWith('schedule.')).sort());
  });
});

describe('goals are not on the MCP wire either (D-419 §5.10: the owner\'s own chat and page)', () => {
  it('an AI app whose contract grants them sees neither, and each call is refused by name', async () => {
    const d = door();
    const list = await d.bundle.mcpHttpDeps.dispatch({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} }, KEY_BEARER) as {
      result?: { tools: Array<{ name: string }> } };
    const names = (list.result?.tools ?? []).map((tool) => tool.name);
    expect({ sibling: names.includes('contact_search'), listed: names.filter((name) => name.startsWith('goal')) }).toEqual({ sibling: true, listed: [] });
    for (const name of GOAL_TOOLS) {
      const call = await d.bundle.mcpHttpDeps.dispatch({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: {} } }, KEY_BEARER) as {
        result?: { content: Array<{ text: string }>; isError?: boolean } };
      expect(call.result).toMatchObject({ isError: true, content: [{ text: `Tool '${name}' is not offered on the MCP wire: an AI app cannot use goals. `
        + 'The owner sets them in Recued, from their own chat or Automation.' }] });
      expect(isMcpWireRegistryTool({ name, tier: 1 })).toBe(false);
    }
    expect([...GOAL_TOOLS].sort()).toEqual(TIER1_TOOL_NAMES.filter((name) => name.startsWith('goal.')).sort());
  });
});
