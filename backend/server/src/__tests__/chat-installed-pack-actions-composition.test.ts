/** D-225 § 9.5.1 — installed pack actions reach the owner's chat, through the REAL wire.
 *
 *  Split from `d-137-chat-orchestrator-composition.test.ts` (2026-10-06). These cases read the
 *  Home Assistant pack from the community catalog, which the public repository does not carry,
 *  and the public export drops a test file that reaches the catalog WHOLE: living there, they took
 *  that file's other 27 cases out of the 26.10.6 public suite. The harness below is that file's
 *  `buildDeps` / `importComposerWithOrchestratorSpy`, copied as written; keep the two in step. */
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERATED_PACK_PUBLISHER, type WebChatTab } from '@recued/contracts';
import { decomposeComposition, generateMcpPackComposition, mcpToolOpSegment } from '@recued/ingredient-authoring';
import { TOOLS_SEARCH_TOOL_NAME } from '../chat-tools-search-name.js';
import type { ChatOrchestrator, ChatOrchestratorDeps } from '../chat-orchestrator.js';
import type { ComposeChatOrchestratorDeps } from '../composition/bin/wire-chat-orchestrator.js';
import type { EventBus } from '../events/bus.js';
import { createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { createContractStore } from '../storage/contract-store.js';

type TestEventBus = EventBus & { emit: ReturnType<typeof vi.fn> };
type LateGetters = Pick<
  ComposeChatOrchestratorDeps,
  | 'getContactStore'
  | 'getCollectionRegistry'
  | 'getEnrichmentStore'
  | 'getConnectionStore'
  | 'getExecutorConfig'
  | 'getExecuteDeps'
  | 'getScheduleDeps'
>;

const cleanups: Array<() => void> = [];

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock('../chat-orchestrator.js');
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const makeDb = (): Database.Database => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  return db;
};

const eventBus = (): TestEventBus => {
  const emit = vi.fn((event: unknown) => ({
    ...(event as Record<string, unknown>),
    cursor: 1,
  }));
  return {
    cursor: vi.fn(() => 0),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    emit,
    replay: vi.fn(() => []),
    subscriberCount: vi.fn(() => 0),
  } as unknown as TestEventBus;
};

const emptyRecipeStore = () =>
  ({
    ids: vi.fn(() => []),
    get: vi.fn(() => null),
    getStored: vi.fn(() => null),
    listStored: vi.fn(() => []),
  }) as never;

const inertLateGetters = (): LateGetters => ({
  getContactStore: vi.fn(() => undefined),
  getCollectionRegistry: vi.fn(() => undefined),
  getEnrichmentStore: vi.fn(() => undefined),
  getConnectionStore: vi.fn(() => undefined),
  getExecutorConfig: vi.fn(() => undefined),
  getExecuteDeps: vi.fn(() => undefined),
  getScheduleDeps: vi.fn(() => undefined),
});

const buildDeps = (
  overrides: Partial<ComposeChatOrchestratorDeps> = {},
  lateGetters: LateGetters = inertLateGetters(),
): ComposeChatOrchestratorDeps => ({
  db: overrides.db ?? makeDb(),
  keys: undefined,
  eventBus: overrides.eventBus ?? eventBus(),
  auditLog: undefined,
  serverInstanceId: 'server-test',
  recipeStore: emptyRecipeStore(),
  llmConfig: undefined,
  getLlmConfig: () => undefined,
  llmQuota: {} as never,
  llmAdapterRegistry: {} as never,
  emptyTabProbe: vi.fn(async () => new Set<WebChatTab>()),
  pairedInstances: undefined,
  ...lateGetters,
  ...overrides,
});

const importComposerWithOrchestratorSpy = async () => {
  vi.resetModules();
  const stubOrchestrator: ChatOrchestrator = {
    runTurn: vi.fn(async () => ({ turn_id: 'stub-turn' })),
    runMessengerTurn: vi.fn(async () => ({ turn_id: 'stub-messenger-turn' })),
    sessionStore: { append: () => {}, history: () => [] },
    dispatch: { dispatchTool: vi.fn(async () => ({ ok: true as const, result: {} })) },
  };
  const createChatOrchestratorMock = vi.fn((
    _deps: ChatOrchestratorDeps,
  ): ChatOrchestrator => stubOrchestrator);
  vi.doMock('../chat-orchestrator.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../chat-orchestrator.js')>();
    return {
      ...actual,
      createChatOrchestrator: createChatOrchestratorMock,
    };
  });
  const mod = await import('../composition/bin/wire-chat-orchestrator.js');
  return { compose: mod.composeChatOrchestrator, createChatOrchestratorMock };
};

describe('installed pack actions reach the chat (D-225 § 9.5.1)', () => {
  // ⛔ THE RAW-OP SOURCE SHIPPED WITHOUT ITS PACK SCAN. `createChatRawOpSource`
  // takes the scan as optional ("absent ⇒ no raw ops") and the wire never
  // passed it, so from 2026-07-30 no installed pack action reached the owner's
  // chat in any catalog mode. Live: "take a snapshot of the camera" searched
  // three times and was told nothing could. These go through the REAL wire.
  const PACK_JSON = JSON.parse(readFileSync(
    new URL('../../../../community/packs/home-assistant.json', import.meta.url), 'utf8',
  )) as { contents: Array<{ composition?: { schema_version?: number } }> };
  const composition = PACK_JSON.contents.find((c) => c.composition !== undefined)!.composition!;
  const catalog = decomposeComposition[composition.schema_version ?? 1]!(composition as never).catalog!;
  const SNAPSHOT = 'recued_op_recued-core.home-assistant.camera.snapshot';
  const OWNER_SOURCE = { channel: 'chat', actor: 'user_self', chat_session_id: 'cs1', user_id: 'owner' } as const;
  const withHomeAssistant = (): ComposeChatOrchestratorDeps => buildDeps({}, {
    ...inertLateGetters(),
    getExecuteDeps: vi.fn(() => ({
      contractScan: (kind: string) => (kind === 'installed_pack'
        ? [{ segments: ['home-assistant'], value: { publisher: 'recued-core', ingredient_ids: [catalog.slug] } }]
        : []),
    })) as never,
    getExecutorConfig: vi.fn(() => ({ manifests: new Map([[catalog.slug, catalog]]) })) as never,
  });

  it('gives the raw-op source the installed-pack inventory', async () => {
    const { compose, createChatOrchestratorMock } = await importComposerWithOrchestratorSpy();
    compose(withHomeAssistant());
    const deps = createChatOrchestratorMock.mock.calls.at(-1)![0] as unknown as {
      rawOpSource: (source?: unknown) => ReadonlyArray<{ name: string }>;
    };
    expect(deps.rawOpSource(OWNER_SOURCE).map((entry) => entry.name)).toContain(SNAPSHOT);
  });

  it('lets tools.search find a pack action through the composed registry', async () => {
    const { compose, createChatOrchestratorMock } = await importComposerWithOrchestratorSpy();
    compose(withHomeAssistant());
    const deps = createChatOrchestratorMock.mock.calls.at(-1)![0] as unknown as {
      registry: { dispatch: (name: string, args: unknown, ctx: unknown) => Promise<unknown> };
    };
    const res = await deps.registry.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'camera snapshot' },
      { channel: 'internal_function_call', execution_source: OWNER_SOURCE });
    const matches = (res as { result: { matches: Array<{ recipe_slug: string }> } }).result.matches;
    expect(matches.map((m) => m.recipe_slug)).toContain(SNAPSHOT);
  });

  it('tells the learner what a pack\'s action does, so a job done with one is asked about (D-428 §5.3)', async () => {
    const { compose } = await importComposerWithOrchestratorSpy();
    const cases = await import('../composition/bin/wire-execution-cases.js');
    const composeCases = vi.spyOn(cases, 'composeExecutionCases');
    compose(withHomeAssistant());
    const { registry, packActionOf } = composeCases.mock.calls.at(-1)![0];
    // ⛔ The chat's own registry goes on not knowing it: its dispatch goes by that.
    expect(registry.getByName(SNAPSHOT)).toBeNull();
    const [changes] = Object.entries(catalog.operations!).find(([, spec]) => spec.risk_tier === 'write')!;
    expect([SNAPSHOT, `recued_op_recued-core.home-assistant.${changes}`].map((name) => packActionOf!(name))).toMatchObject([
      { name: SNAPSHOT, tier: 2, classification: 'read', risk_tier: 'read' }, { tier: 2, classification: 'write', risk_tier: 'write' }]);
    expect(packActionOf!('recued_op_recued-core.home-assistant.camera.nope')).toBeNull();
  });

  it('names the pack\'s action on the Learning page as the owner knows it (D-428 §5.3)', async () => {
    const { compose } = await importComposerWithOrchestratorSpy();
    const precedent = await import('../execution-case-precedent.js');
    vi.spyOn(precedent, 'executionCaseLearnedEntry').mockImplementation((_row, _authored, titleOf) =>
      ({ last_seen_at: 1, named: [SNAPSHOT, 'mail.search'].map((tool) => titleOf?.(tool)) }) as never);
    const cases = await import('../composition/bin/wire-execution-cases.js');
    const composeCases = vi.spyOn(cases, 'composeExecutionCases');
    const { chatDeps } = compose(withHomeAssistant());
    vi.spyOn(composeCases.mock.results.at(-1)!.value.caseStore, 'listAll').mockResolvedValue([{ case_key: 'k' }] as never);
    expect(await chatDeps.executionCaseLearned!()).toMatchObject([
      { named: [expect.stringMatching(/^Home Assistant: Take the current picture/u), undefined] }]);
  });

  it('lets a drafted recipe use the pack\'s actions, and refuses one no installed pack has (D-428 §5.3)', async () => {
    const { compose } = await importComposerWithOrchestratorSpy();
    const drafts = await import('../execution-case-recipe-draft.js');
    const draft = vi.spyOn(drafts, 'draftRecipeForCase').mockResolvedValue({ ok: false, reason: 'invalid_recipe', issues: [] } as never);
    await compose(withHomeAssistant()).chatDeps.executionCaseDraftRecipe!({ case_id: 'case_1', prompt: 'x' } as never);
    const { packActions, parse } = draft.mock.calls.at(-1)![0];
    const op = 'recued-core.home-assistant.camera.snapshot';
    expect(packActions!({ tools: [SNAPSHOT], ran: [], instruction: '' })).toContain(`- ${op} (read)`);
    expect(packActions!({ tools: ['mail.search'], ran: [], instruction: '' })).toBe('');
    const parsed = (step: string, args = {}) => parse({ recipe_id: 'draft-one', version: 1, ttl: 300,
      metadata: { name: 'One', description: 'One.', author: 'owner', supported_platforms: [], tags: [], step_labels: { one: 'One' } },
      depends_on: ['recued-core.home-assistant'], variables: {}, steps: [{ id: 'one', op: step, args }], output: { render: [] } });
    expect(parsed(op)).toMatchObject({ ok: true });
    const refused = parsed(`${op}s`);
    expect([refused.ok, refused.issues[0]]).toEqual([
      false, { message: `step op "${op}s" is not an action of an installed pack`, severity: 'error' }]);
    // Checked as a run checks it: a save only warns of the second.
    expect([['total'], { total: 'the total' }].map((fields) =>
      parsed('core.ai.extract', { 'llm.data': 'x', 'llm.fields': fields }).ok)).toEqual([true, false]);
  });

  it('hands its AI the owner\'s request, with a name that only a tool\'s answer knew masked (D-428 §5.3)', async () => {
    const { compose } = await importComposerWithOrchestratorSpy();
    const drafts = await import('../execution-case-recipe-draft.js');
    const draft = vi.spyOn(drafts, 'draftRecipeForCase').mockResolvedValue({ ok: false, reason: 'invalid_recipe', issues: [] } as never);
    const { chatDeps, chatStore } = compose(withHomeAssistant());
    chatStore.createSession({ id: 'cs1', now: 1 });
    await chatStore.appendMessage({ id: 'found', session_id: 'cs1', role: 'tool', content: 'contact.search: Delphine Rowntree',
      target_server: 'self', picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 'draft' } },
      model_used: { provider: 'test', model_id: 'test/model' }, execution_source: { ...OWNER_SOURCE },
      retained_alias_candidates: [{ value: 'Delphine Rowntree', kind: 'name' }] });
    await chatDeps.executionCaseDraftRecipe!({ case_id: 'case_1', prompt: 'x' } as never);
    expect(await draft.mock.calls.at(-1)![0].aliasRequest({ session_id: 'cs1', prompt: 'Email Delphine Rowntree the report' }))
      .toEqual({ prompt: 'Email pii.Person1 the report', aliased: true });
  });

  it('runs an action that names no connection on the one its pack has (D-428 §5.3)', async () => {
    const { compose, createChatOrchestratorMock } = await importComposerWithOrchestratorSpy();
    const db = makeDb();
    const contracts = createContractStore(db);
    createConnectionCatalogBindingStore(contracts).bind('our-house', catalog.slug, 'home-assistant');
    const profile = { allowed_operations: Object.keys(catalog.operations!), catalog_slug: catalog.slug };
    const ran: unknown[] = [];
    const manifests = { get: (slug: string) => (slug === catalog.slug ? catalog : null), slugs: () => [catalog.slug] };
    compose(buildDeps({ db, getContractStore: () => contracts }, {
      ...inertLateGetters(),
      getExecuteDeps: () => ({
        contractScan: (kind: string, prefix: readonly string[]) => (kind === 'installed_pack'
          ? [{ segments: ['home-assistant'], value: { publisher: 'recued-core', ingredient_ids: [catalog.slug] } }]
          : contracts.scan(kind as never, prefix)),
        connectionOperationProfiles: { list: () => [['our-house', profile]], get: (name: string) => (name === 'our-house' ? profile : null) },
        executorConfig: { manifests },
        buildExecutor: () => async (_slug: string, input: { connection?: unknown }) => { ran.push(input.connection); return { result: {} }; },
      }) as never,
      getExecutorConfig: () => ({ manifests }) as never,
    }));
    const { rawOpDispatch, rawOpSource } = createChatOrchestratorMock.mock.calls.at(-1)![0];
    const STATE = 'recued_op_recued-core.home-assistant.state.read';
    const listed = rawOpSource!(OWNER_SOURCE).find(({ name }) => name === STATE)!;
    expect(JSON.stringify([listed.description, listed.arg_schema])).not.toContain('"connection');
    const ctx = { channel: 'internal_function_call', execution_source: OWNER_SOURCE } as never;
    expect(await rawOpDispatch!(STATE, { entity_id: 'light.hall' }, ctx)).toMatchObject({ ok: true });
    expect(await rawOpDispatch!(STATE, { entity_id: 'light.hall', connection: 'home-assistant' }, ctx)).toMatchObject({
      ok: false, reason: 'invalid_args', detail: 'This pack has no connection called "home-assistant", so nothing was done. Leave "connection" out to use our-house.' });
    expect(ran).toEqual(['our-house']);
  });

  it('resolves one generated MCP tool on the live, admitted connection', async () => {
    const { compose, createChatOrchestratorMock } = await importComposerWithOrchestratorSpy();
    const action = {
      name: 'officeroutines_apply_recipe',
      description: 'Apply a known recipe.',
      input_schema: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' } }, required: ['name'] },
    };
    const pack = await generateMcpPackComposition({
      connection: { kind: 'mcp', name: 'office' },
      descriptors: [action, { name: 'officeroutines_read_recipe' }],
    });
    const catalog = decomposeComposition[pack.schema_version ?? 1]!(pack).catalog!;
    const db = makeDb();
    const contracts = createContractStore(db);
    const bindings = createConnectionCatalogBindingStore(contracts);
    bindings.bind('office', catalog.slug, pack.slug);
    bindings.bind('other-office', catalog.slug, pack.slug);
    const profile = { allowed_operations: Object.keys(catalog.operations!), catalog_slug: catalog.slug };
    compose(buildDeps({ db, getContractStore: () => contracts }, {
      ...inertLateGetters(),
      getExecuteDeps: () => ({
        contractScan: (kind: string, prefix: readonly string[]) => kind === 'installed_pack'
          ? [{ segments: [pack.slug], value: { publisher: GENERATED_PACK_PUBLISHER, ingredient_ids: [catalog.slug] } }]
          : contracts.scan(kind as never, prefix),
        connectionOperationProfiles: { list: () => ['office', 'other-office'].map((name) => [name, profile]) },
        connectionStore: { list: () => [], get: (kind: string, name: string) => kind === 'mcp' ? { display_name: name === 'office' ? 'Our office' : 'The other one' } : null },
        contractOverlay: { admitsConnection: (_source: unknown, connection: string) => connection === 'office' },
      }) as never,
      getExecutorConfig: () => ({
        manifests: new Map([[catalog.slug, catalog]]),
        connectionStore: { get: (kind: string, name: string) => kind === 'mcp' ? { kind, name } : null },
      }) as never,
    }));
    const deps = createChatOrchestratorMock.mock.calls.at(-1)![0];
    const ctx = { channel: 'internal_function_call', execution_source: OWNER_SOURCE } as const;
    const lookup = (connection: string) =>
      deps.registry.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: action.name, connection }, ctx);
    const slug = `recued_op_${GENERATED_PACK_PUBLISHER}.${pack.slug}.${await mcpToolOpSegment(action)}`;
    await expect(lookup('office')).resolves.toEqual({
      ok: true,
      result: {
        query: action.name, connection: 'office', match_count: 1,
        matches: [{
          recipe_slug: slug,
          description: expect.stringContaining(action.description),
          args_schema: expect.objectContaining({
            additionalProperties: true,
            // D-428 §5.3 — two connections have it, so the owner's AI is told which, and need not name one.
            required: ['name'],
            properties: {
              connection: { type: 'string', enum: ['office', 'other-office'],
                description: expect.stringContaining('office: Our office; other-office: The other one') },
              name: { type: 'string' },
            },
          }),
        }],
        guidance: expect.any(String),
      },
    });
    await expect(lookup('other-office')).resolves.toMatchObject({
      ok: true, result: { match_count: 0, matches: [] },
    });
    bindings.unbind('office', catalog.slug);
    await expect(lookup('office')).resolves.toMatchObject({
      ok: true, result: { match_count: 0, matches: [] },
    });
  });
});
