/** D-182 §8 step 7 — raw catalog-op door exposure suite.
 *
 *  A door MAY expose installed Tier-P pack ops (`recued_op_<publisher>.<pack>.
 *  <operation>`) to an external LLM without a recipe. The grant catalog offers
 *  grantable raw READ + WRITE ops, `tools/list` advertises the granted ones, and
 *  the default grants turn raw reads ON / raw writes OFF. The §8 KIND fence
 *  (cli/service never raw) + the recipe-preferred WRITE suppression (Inc
 *  B-writes — a write a recipe covers is dropped) apply on both surfaces.
 *
 *  Runs the REAL `buildPackOpResolution` + the REAL grant-catalog / tools-list
 *  projections over a registered catalog + a scripted installed-pack inventory. */

import { describe, expect, it } from 'vitest';

import { createManifestRegistry } from '../manifest-loader.js';
import {
  _testing,
  buildMcpGrantCatalogLegacyEntries,
  buildRecipeOpCoverage,
} from '../mcp-server.js';
import { buildPackOpResolution } from '../pack-inventory.js';
import { appToolName, buildRawOpToolDescriptors, RAW_OP_TOOL_TITLE_MAX, rawOpLookupInputSchema, rawOpToolEntriesFrom, rawOpToolTitle, toolNamesByDeclaredOp, visibleRawOps }
  from '../raw-op-tool-catalog.js';
import {
  createChatPackActionLookup,
  createChatRawOpDispatch,
  createChatRawOpSource,
  createChatRawOpTurnedOffSource,
  projectRawOpOutcome,
} from '../chat-tool-handlers.js';
import { notAskedYetMessage } from '../chat-carries-on.js';
import {
  buildDefaultMcpInboundTokenGrants,
  type ExecutionSource,
  type IngredientManifest,
  type ProviderSurfaces,
  type ScanFn,
  type ToolEntry,
} from '@recued/contracts';
import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';
import { withModernMcpRequestMeta } from '@recued/ingredients/mcp-protocol.js';

// ── fixtures ─────────────────────────────────────────────────────────

/** What a contract's switches for `deal.search` and `deal.create` are kept under. */
const SEARCH_SWITCH = 'recued-core/crm-catalog.deal.search';
const CREATE_SWITCH = 'recued-core/crm-catalog.deal.create';

/** A normal connection-kind catalog (externally exposable) with a READ op +
 *  a WRITE op. The per-op `risk_tier` (Invariant 1) drives raw-op classification. */
const crmCatalog: IngredientManifest = {
  slug: 'crm-catalog',
  name: 'CRM',
  description: 'A CRM catalog.',
  author: 'recued-core',
  kind: 'connection',
  version: 1,
  category: 'data',
  risk_tier: 'read',
  tags: [],
  input: {},
  output: {},
  // A marketplace pack's own ids: a slash, and here not even the name of the pack in the tool's.
  operations: {
    'deal.search': { operation_id: SEARCH_SWITCH, risk_tier: 'read', description: 'Search deals.' },
    'deal.create': { operation_id: CREATE_SWITCH, risk_tier: 'write', description: 'Create a deal.' },
  },
};

/** A cli catalog (cli_invocation connector runtime) WITH a read op — §8-fenced
 *  from raw exposure despite declaring operations. */
const whisperCli: IngredientManifest = {
  slug: 'whisper-catalog',
  name: 'Whisper',
  description: 'Transcribe audio with a local binary.',
  author: 'recued-core',
  kind: 'connection',
  version: 1,
  category: 'action',
  risk_tier: 'read',
  tags: [],
  input: {},
  output: {},
  operations: {
    'audio.transcribe': { operation_id: 'audio.transcribe', risk_tier: 'read', description: 'Transcribe.' },
  },
  surfaces: {
    connector: {
      runtime: {
        transport: 'stdio',
        wire_protocol: 'cli_invocation',
        package_ref: 'system_binary:whisper',
        entry_point: 'whisper',
        expected_protocol_version: 1,
      },
    },
  } as unknown as ProviderSurfaces,
};

const registry = () => {
  const m = createManifestRegistry('/nonexistent');
  m.register(crmCatalog);
  m.register(whisperCli);
  return m;
};

/** Installed-pack inventory: `recued-core.crm-pack` → crm-catalog,
 *  `recued-core.whisper-pack` → whisper-catalog (cli, §8-fenced). */
const PACK_ROWS = [
  { segments: ['crm-pack'], value: { publisher: 'recued-core', ingredient_ids: ['crm-catalog'] } },
  { segments: ['whisper-pack'], value: { publisher: 'recued-core', ingredient_ids: ['whisper-catalog'] } },
];
const scan = ((scope: string) => (scope === 'installed_pack' ? PACK_ROWS : [])) as ScanFn;
const scanInstalledPacks = () => scan('installed_pack', []);

const READ_OP = 'recued_op_recued-core.crm-pack.deal.search';
const WRITE_OP = 'recued_op_recued-core.crm-pack.deal.create';
const CLI_OP = 'recued_op_recued-core.whisper-pack.audio.transcribe';
/** Their names in an AI app's list (D-418, R8). */
const READ_TOOL = 'recued_op_recued-core_crm-pack_deal_search';
const WRITE_TOOL = 'recued_op_recued-core_crm-pack_deal_create';

const depsFor = (gate?: (name: string) => boolean) =>
  ({
    executorConfig: { manifests: registry() },
    contractScan: scan,
    baseVault: {},
    // D-228 slice 6 — "no gate" in this suite means THE OWNER, which is now
    // stated positively: an absent checklist denies. When a `gate` IS supplied
    // the caller is a door, so the owner claim is dropped and the checklist
    // governs — otherwise every `gate`-passing test here would admit regardless
    // of what the gate said, and the filter assertions would prove nothing.
    ...(gate ? { inboundTokenAuthorize: gate } : { ownerAdmitAll: true }),
  }) as unknown as Parameters<typeof _testing.handleToolsList>[0];

// ════════════════════════════════════════════════════════════════════

describe('grant catalog raw-op projection', () => {
  it('offers raw READ + WRITE ops, not cli/service ops', () => {
    const names = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks).map((e) => e.name);
    expect(names).toContain(READ_OP);
    expect(names).toContain(WRITE_OP); // Inc B-writes — writes emitted (default OFF)
    expect(names).not.toContain(CLI_OP); // §8 KIND fence
  });

  it('classifies the raw write op as write', () => {
    const entry = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks).find(
      (e) => e.name === WRITE_OP,
    );
    expect(entry?.classification).toBe('write');
  });

  it('suppresses a raw WRITE op a recipe already covers (recipe-preferred)', () => {
    // A recipe with an `op:` step on `deal.create` covers that write → the raw
    // primitive is suppressed (the AI is steered to the guardrailed recipe).
    const coverage = buildRecipeOpCoverage({
      ids: () => ['cover-deal-create'],
      get: () =>
        ({ steps: [{ id: 's', op: 'recued-core.crm-pack.deal.create' }] }) as never,
    });
    const names = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks, coverage).map(
      (e) => e.name,
    );
    expect(names).not.toContain(WRITE_OP); // suppressed — a recipe covers it
    expect(names).toContain(READ_OP); // reads are unaffected
  });

  it('a recipe the owner made or changed takes no action away; a pack\'s own still does (D-428 §5.3)', () => {
    // The first office job kept as a recipe took "change a document" away from every other job in Chat.
    const covering = (source: 'inline' | 'pair-sync' | 'bundled') => buildRecipeOpCoverage({
      ids: () => ['cover-deal-create'],
      get: () => ({ steps: [{ id: 's', op: 'recued-core.crm-pack.deal.create' }] }) as never,
      getStored: () => ({ source }) as never,
    });
    const offered = (source: 'inline' | 'pair-sync' | 'bundled') =>
      buildRawOpToolDescriptors(scanInstalledPacks, (slug) => registry().get(slug), covering(source)).map((d) => d.wireName);
    expect(offered('inline')).toEqual([READ_OP, WRITE_OP]);
    expect(offered('pair-sync')).toEqual([READ_OP]);
    expect(offered('bundled')).toEqual([READ_OP]);
  });

  it('one action is found by the name Chat calls it, with what it does to the app (D-428 §5.3)', () => {
    const packActionOf = createChatPackActionLookup({
      scanInstalledPacks,
      getExecutorConfig: () => ({ manifests: registry() }) as never,
      getCanonicalOpTools: () => [{ wireName: 'recued_canonical_deal.update', opId: 'deal.update', description: 'Change a deal.', title: 'Change a deal',
        inputSchema: {}, classification: 'write', alias: 'deal', verb: 'update', connections: ['crm'] }],
    });
    const found = (name: string) => { const one = packActionOf(name); return one && [one.name, one.tier, one.classification, one.risk_tier]; };
    expect(found(READ_OP)).toEqual([READ_OP, 2, 'read', 'read']);
    expect(found(WRITE_OP)).toEqual([WRITE_OP, 2, 'write', 'write']);
    // A local program's action is not offered in Chat, yet a job that ran one did run it.
    expect(found(CLI_OP)).toEqual([CLI_OP, 2, 'read', 'read']);
    expect(found('recued_canonical_deal.update')).toEqual(['recued_canonical_deal.update', 2, 'write', undefined]);
    // For the owner's Learning page: the title an app is shown.
    expect([READ_OP, 'recued_canonical_deal.update'].map((name) => packActionOf(name)!.title)).toEqual([
      buildRawOpToolDescriptors(scanInstalledPacks, (slug) => registry().get(slug)).find((d) => d.wireName === READ_OP)!.title, 'Change a deal']);
    for (const gone of ['recued_op_recued-core.crm-pack.deal.nope', 'recued_op_recued-core.other-pack.deal.search',
      'recued_canonical_deal.delete', 'recued_op_', 'mail.search', 'recued-core.crm-pack.deal.search']) expect(found(gone)).toBeNull();
  });

  it('maps a lowered ingredient-step write to its op id + suppresses it (with the pack resolution)', () => {
    // A recipe authored / persisted as an `ingredient:` step — catalog slug
    // `crm-catalog` + `input.operation: 'deal.create'` — covers the SAME write as
    // the `op:` form. The pack resolution maps the (catalog, operation) pair back
    // to the op id, so the raw write is suppressed too (the safe-direction gap
    // this closes).
    const reg = registry();
    const resolution = buildPackOpResolution(scanInstalledPacks, (s) => reg.get(s));
    const coverage = buildRecipeOpCoverage(
      {
        ids: () => ['cover-via-ingredient'],
        get: () =>
          ({
            steps: [
              { id: 's', ingredient: 'crm-catalog', input: { operation: 'deal.create' } },
            ],
          }) as never,
      },
      resolution,
    );
    expect(coverage.has('recued-core.crm-pack.deal.create')).toBe(true);
    const names = buildMcpGrantCatalogLegacyEntries(reg, scanInstalledPacks, coverage).map(
      (e) => e.name,
    );
    expect(names).not.toContain(WRITE_OP); // suppressed via the ingredient-step
    expect(names).toContain(READ_OP); // reads unaffected
  });

  it('does NOT cover an ingredient-step write without the resolution (op-step-only; the safe direction)', () => {
    // Omitting the resolution keeps the legacy op-step-only walk: an
    // ingredient-covered write is NOT mapped to an op id, so the raw write stays
    // VISIBLE (over-exposure, never hiding — the owner can still narrow it).
    const coverage = buildRecipeOpCoverage({
      ids: () => ['cover-via-ingredient'],
      get: () =>
        ({
          steps: [{ id: 's', ingredient: 'crm-catalog', input: { operation: 'deal.create' } }],
        }) as never,
    });
    expect(coverage.has('recued-core.crm-pack.deal.create')).toBe(false);
    const names = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks, coverage).map(
      (e) => e.name,
    );
    expect(names).toContain(WRITE_OP); // stays visible — op-step-only coverage
  });

  it('ignores ingredient-steps whose catalog / operation is not in the resolution (no false suppression)', () => {
    // Unknown catalog slug, an operation the catalog doesn't declare, and a step
    // with no `input.operation` all contribute nothing — guards the reverse-index
    // lookup so a near-miss never suppresses an unrelated op.
    const reg = registry();
    const resolution = buildPackOpResolution(scanInstalledPacks, (s) => reg.get(s));
    const coverage = buildRecipeOpCoverage(
      {
        ids: () => ['noise'],
        get: () =>
          ({
            steps: [
              { id: 'a', ingredient: 'unknown-catalog', input: { operation: 'deal.create' } },
              { id: 'b', ingredient: 'crm-catalog', input: { operation: 'no.such.op' } },
              { id: 'c', ingredient: 'crm-catalog' },
            ],
          }) as never,
      },
      resolution,
    );
    expect(coverage.size).toBe(0);
  });

  it('classifies the raw read op as read', () => {
    const entry = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks).find(
      (e) => e.name === READ_OP,
    );
    expect(entry?.classification).toBe('read');
    expect(entry?.arg_schema).toMatchObject({ properties: { connection: { type: 'string' } } });
  });

  it('advertises a closed operation request schema beside the required connection selector', () => {
    const closedCatalog = {
      ...crmCatalog,
      operations: {
        ...crmCatalog.operations,
        'deal.search': {
          ...crmCatalog.operations?.['deal.search'],
          request_schema: {
            type: 'object',
            additionalProperties: false,
            required: ['query'],
            properties: {
              query: { type: 'string', minLength: 1 },
              limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
          },
        },
      },
    } as IngredientManifest;
    const descriptor = buildRawOpToolDescriptors(
      scanInstalledPacks,
      (slug) => slug === closedCatalog.slug ? closedCatalog : registry().get(slug),
    ).find((entry) => entry.wireName === READ_OP);

    expect(descriptor?.inputSchema).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['connection', 'query'],
      properties: {
        connection: expect.objectContaining({ type: 'string' }),
        query: { type: 'string', minLength: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    });
  });

  /** ⛔⛔ A DESCRIPTIVE SCHEMA IS STILL THE BEST AVAILABLE AI CONTRACT.
   *
   *  This door used to require `isClosedRequestSchema` and fall back to
   *  `{ connection, additionalProperties: true }` otherwise, so 3,539 operations
   *  whose parameters are fully documented in their pack advertised NONE of them
   *  and the model had to guess argument names that were sitting in the manifest.
   *
   *  🔑 The flag it keyed on answers a different question. `additionalProperties:
   *  false` means "the gateway REFUSES an undeclared argument", and earning it
   *  needs every value bounded — bounds vendor specs mostly do not state, and
   *  which 1,746 operations can never have because the vendor accepts arbitrary
   *  keys. None of that bears on whether the argument NAMES are worth publishing.
   *
   *  ⚠ AND THE DESCRIPTIVE PATH MUST NOT LOOK LIKE A GATE. `additionalProperties`
   *  stays TRUE — the accurate statement of a dispatcher that admits anything.
   *  The assertions below pin the DIFFERENCE between the two paths, because a
   *  descriptive schema that advertised `false` would be this repo's own
   *  "assurance-shaped non-assurance": a promise no runtime keeps. */
  it('advertises a DESCRIPTIVE schema too, without claiming it is enforced', () => {
    const descriptiveCatalog = {
      ...crmCatalog,
      operations: {
        ...crmCatalog.operations,
        'deal.search': {
          ...crmCatalog.operations?.['deal.search'],
          request_schema: {
            type: 'object',
            // No `maxLength`, a free-form nested object, an unbounded array:
            // this schema can NEVER opt in, which is precisely the case that
            // used to be advertised as nothing at all.
            required: ['query'],
            properties: {
              query: { type: 'string' },
              filters: { type: 'object' },
              tags: { type: 'array', items: { type: 'string', nullable: true } },
            },
          },
        },
      },
    } as IngredientManifest;
    const descriptor = buildRawOpToolDescriptors(
      scanInstalledPacks,
      (slug) => slug === descriptiveCatalog.slug ? descriptiveCatalog : registry().get(slug),
    ).find((entry) => entry.wireName === READ_OP);

    expect(descriptor?.inputSchema).toEqual({
      type: 'object',
      // ⛔ TRUE, and that is the whole contract of this path.
      additionalProperties: true,
      required: ['connection', 'query'],
      properties: {
        connection: expect.objectContaining({ type: 'string' }),
        query: { type: 'string' },
        filters: { type: 'object' },
        // `nullable` is OpenAPI, not JSON Schema — a strict validator rejects an
        // unknown keyword rather than ignoring it, and a rejected `inputSchema`
        // costs the model the whole tool.
        tags: { type: 'array', items: { type: 'string' } },
      },
    });
  });

  it('⛔ still falls back to the permissive descriptor when there is nothing to say', () => {
    // THE CONTROL. Without it, a change that advertised the permissive schema
    // for EVERY op would pass the assertion above while proving nothing — and a
    // change that projected something for an op with no schema would invent a
    // contract out of an absence.
    const bareCatalog = {
      ...crmCatalog,
      operations: {
        ...crmCatalog.operations,
        'deal.search': { ...crmCatalog.operations?.['deal.search'], request_schema: undefined },
      },
    } as IngredientManifest;
    const descriptor = buildRawOpToolDescriptors(
      scanInstalledPacks,
      (slug) => slug === bareCatalog.slug ? bareCatalog : registry().get(slug),
    ).find((entry) => entry.wireName === READ_OP);
    expect(descriptor?.inputSchema).toEqual({
      type: 'object',
      properties: { connection: expect.objectContaining({ type: 'string' }) },
      additionalProperties: true,
    });
  });

  it('emits NO raw ops without the installed-pack scan (back-compatible)', () => {
    const names = buildMcpGrantCatalogLegacyEntries(registry()).map((e) => e.name);
    expect(names.some((n) => n.startsWith('recued_op_'))).toBe(false);
  });
});

describe('tools/list raw-op advertisement', () => {
  it('the owner (no gate) sees raw read + write ops, not cli ops', async () => {
    const res = (await _testing.handleToolsList(depsFor())) as { tools: Array<{ name: string }> };
    // Inc B-writes — the write is emitted (no recipe covers it here); no cli op is.
    expect(res.tools.map((t) => t.name).filter((name) => name.startsWith('recued_op_')).sort()).toEqual([WRITE_TOOL, READ_TOOL]);
  });

  it("suppresses a recipe-covered raw WRITE in the owner's own tools/list", async () => {
    const recipeStore = {
      ids: () => ['cover'],
      get: () => ({ steps: [{ id: 's', op: 'recued-core.crm-pack.deal.create' }] }) as never,
    };
    const res = (await _testing.handleToolsList({
      ...depsFor(),
      recipeStore,
    } as unknown as Parameters<typeof _testing.handleToolsList>[0])) as {
      tools: Array<{ name: string }>;
    };
    const names = res.tools.map((t) => t.name);
    expect(names).not.toContain(WRITE_TOOL); // recipe covers it → suppressed
    expect(names).toContain(READ_TOOL);
  });

  it('suppresses an ingredient-step-covered raw WRITE in tools/list (call-site wiring)', async () => {
    // The handleToolsList call site builds the pack resolution from deps + passes
    // it to buildRecipeOpCoverage, so a recipe that writes via a lowered
    // `ingredient:` step (catalog `crm-catalog` + operation `deal.create`)
    // suppresses the raw write end-to-end — proves the resolution is wired in,
    // not just unit-tested on buildRecipeOpCoverage.
    const recipeStore = {
      ids: () => ['cover-via-ingredient'],
      get: () =>
        ({
          steps: [{ id: 's', ingredient: 'crm-catalog', input: { operation: 'deal.create' } }],
        }) as never,
    };
    const res = (await _testing.handleToolsList({
      ...depsFor(),
      recipeStore,
    } as unknown as Parameters<typeof _testing.handleToolsList>[0])) as {
      tools: Array<{ name: string }>;
    };
    const names = res.tools.map((t) => t.name);
    expect(names).not.toContain(WRITE_TOOL); // ingredient-step covers it → suppressed
    expect(names).toContain(READ_TOOL);
  });

  // § 8 calls the preference "a default, not a lock". Left out of an app's list too, 471 shipped actions stood as on in its
  // contract while the app was never told of them (until 2026-12-23).
  it.each([
    ['an app', {}, true], ['a customer', { customerContractGrants: true }, true], ['another Recued server', {}, false],
  ])('⛔ shows %s the change its contract has on, though a recipe makes it too', async (_who, more, forApp) => {
    const recipeStore = { ids: () => ['cover'], get: () => ({ steps: [{ id: 's', op: 'recued-core.crm-pack.deal.create' }] }) };
    const listedWith = async (on: string): Promise<string[]> => {
      const { tools } = await _testing.handleToolsList({
        ...depsFor(() => false), ...more, recipeStore, boundContractId: 'ct_app', boundContractActive: true,
        opAdmissionGate: { isFrozenByPause: () => false, isOpGranted: (_source: ExecutionSource, id: string | undefined) => id === on },
      } as unknown as Parameters<typeof _testing.handleToolsList>[0], forApp) as { tools: Array<{ name: string }> };
      return tools.map(({ name }) => name).filter((name) => name.startsWith('recued_op_'));
    };
    expect(await listedWith(CREATE_SWITCH)).toEqual([forApp ? WRITE_TOOL : WRITE_OP]);
    expect(await listedWith(SEARCH_SWITCH)).toEqual([forApp ? READ_TOOL : READ_OP]);
    expect(await listedWith('nothing')).toEqual([]);
  });

  it('a door sees ONLY its granted raw ops (per-token gate)', async () => {
    const res = (await _testing.handleToolsList(depsFor((n) => n === READ_OP))) as {
      tools: Array<{ name: string }>;
    };
    const names = res.tools.map((t) => t.name);
    expect(names).toContain(READ_TOOL);
    // ai-classify is not granted by this gate → filtered out alongside everything else.
    expect(names).not.toContain('recued_ingredient_crm-catalog');
  });

  it('an un-granted raw op is not advertised to a door', async () => {
    const res = (await _testing.handleToolsList(depsFor(() => false))) as {
      tools: Array<{ name: string }>;
    };
    expect(res.tools.map((t) => t.name)).not.toContain(READ_TOOL);
  });

  it('an admitted seller customer sees raw ops from its contract, not its token checklist', async () => {
    const tokenGate = (_name: string): boolean => false;
    const res = (await _testing.handleToolsList({
      ...depsFor(tokenGate),
      boundContractId: 'customer-contract',
      boundContractActive: true,
      customerContractGrants: true,
      opAdmissionGate: {
        isFrozenByPause: () => false,
        isOpGranted: (_source: ExecutionSource, opId: string | undefined) =>
          opId === SEARCH_SWITCH,
      },
    } as unknown as Parameters<typeof _testing.handleToolsList>[0])) as {
      tools: Array<{ name: string }>;
    };
    const names = res.tools.map((tool) => tool.name);
    expect(names).toContain(READ_TOOL);
    expect(names).not.toContain(WRITE_TOOL);
    // Non-raw tools keep the ordinary per-token checklist and remain hidden.
    expect(names).not.toContain('recued_listRecipes');
  });
});

describe('Inc D — default grants for raw ops', () => {
  const entry = (name: string, classification: 'read' | 'write'): ToolEntry => ({
    name,
    tier: 2,
    description: name,
    arg_schema: {},
    topic_tags: [],
    classification,
    concurrency_safe: false,
  });

  it('raw READ defaults ON; raw WRITE defaults OFF (recipe-preferred)', () => {
    const grants = buildDefaultMcpInboundTokenGrants([
      entry(READ_OP, 'read'),
      entry(WRITE_OP, 'write'),
    ]);
    expect(grants[READ_OP]).toBe(true);
    expect(grants[WRITE_OP]).toBe(false);
  });

  it('a tier-2 legacy ingredient read still defaults OFF (raw-op rule does not leak)', () => {
    const grants = buildDefaultMcpInboundTokenGrants([entry('recued_ingredient_crm-catalog', 'read')]);
    expect(grants['recued_ingredient_crm-catalog']).toBe(false);
  });

  it('end-to-end: a server-built catalog defaults its raw read op ON (prefix in sync)', () => {
    // Catches drift between mcp-server `OP_TOOL_PREFIX` + the contracts-side
    // `RAW_OP_TOOL_PREFIX`: the catalog is built by the server, the default by
    // contracts — they must agree on `recued_op_` for the read to default ON.
    const catalog = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks);
    const grants = buildDefaultMcpInboundTokenGrants(catalog);
    expect(grants[READ_OP]).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// D-192 Slice 7 — a raw write op discloses the container reads it admits
// ════════════════════════════════════════════════════════════════════

describe('grant catalog raw-op also_reads (D-192 Slice 7)', () => {
  // A Linear-shaped work-entity catalog: `issue.create` (write) binds a `team`
  // dependency whose `list_op` is the READ `team.search`.
  const linearCatalog: IngredientManifest = {
    slug: 'linear-catalog', name: 'Linear', description: 'Linear.',
    author: 'recued-core', kind: 'connection', version: 1, category: 'data',
    risk_tier: 'read', tags: [], input: {}, output: {},
    operations: {
      'issue.search': { operation_id: 'issue.search', risk_tier: 'read', description: 'Search issues.' },
      'issue.create': { operation_id: 'issue.create', risk_tier: 'write', description: 'Create an issue.' },
      'team.search': { operation_id: 'team.search', risk_tier: 'read', description: 'Search teams.' },
    },
    work_entity_sources: [
      {
        kind: 'task',
        ops: { list: 'issue.search', create: 'issue.create' },
        source_dependencies: [
          {
            ref: 'team', list_op: 'team.search', id_field: 'id', label_field: 'name',
            binds: [{ op: 'create', arg: 'teamId' }], resolve: 'prompt',
          },
        ],
      },
    ],
  } as unknown as IngredientManifest;

  const reg = () => {
    const m = createManifestRegistry('/nonexistent');
    m.register(linearCatalog);
    return m;
  };
  const linearScan = (() => [
    { segments: ['linear-pack'], value: { publisher: 'recued-core', ingredient_ids: ['linear-catalog'] } },
  ]) as unknown as typeof scanInstalledPacks;

  const CREATE = 'recued_op_recued-core.linear-pack.issue.create';
  const SEARCH = 'recued_op_recued-core.linear-pack.issue.search';
  const TEAM = 'recued_op_recued-core.linear-pack.team.search';

  it('attaches also_reads to the raw write op that binds a container dependency', () => {
    const entry = buildMcpGrantCatalogLegacyEntries(reg(), linearScan).find((e) => e.name === CREATE);
    expect(entry?.also_reads).toEqual([{ ref: 'team', list_op: 'team.search' }]);
  });

  it('does NOT attach also_reads to ops binding no dependency (issue.search / team.search)', () => {
    const catalog = buildMcpGrantCatalogLegacyEntries(reg(), linearScan);
    for (const name of [SEARCH, TEAM]) {
      expect(catalog.find((e) => e.name === name)?.also_reads).toBeUndefined();
    }
  });
});

describe('D-225 § 9.5.1 — the CHAT catalog gets the same raw-op source', () => {
  /** ⛔ The gap this closes: the raw-op projection scans installed packs and
   *  derives each tool's classification from the pack's AUTHORED `risk_tier` —
   *  no annotation store anywhere. It was bound to the inbound door alone, and
   *  that was the entire reason declared pack ops had no chat presence. Nothing
   *  about it was door-specific; chat has its own catalog and never received
   *  the source. */
  const chatDeps = (scan?: typeof scanInstalledPacks) => ({
    getExecutorConfig: () => ({ manifests: registry() }),
    ...(scan ? { scanInstalledPacks: scan } : {}),
  }) as unknown as Parameters<typeof createChatRawOpSource>[0];

  it('🔑 emits BYTE-IDENTICAL rows to the door', () => {
    // One op must not describe itself differently to chat than to the door —
    // the owner's single grant covers both, so two descriptions would be one op
    // wearing two faces.
    const chat = createChatRawOpSource(chatDeps(scanInstalledPacks))();
    const door = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks)
      .filter((e) => e.name.startsWith('recued_op_'));

    expect(chat.length).toBeGreaterThan(0);
    expect(JSON.stringify(chat)).toBe(JSON.stringify(door));
  });

  it('carries the classification from the pack’s AUTHORED risk_tier', () => {
    const chat = createChatRawOpSource(chatDeps(scanInstalledPacks))();
    for (const entry of chat) {
      expect(['read', 'write', 'unknown']).toContain(entry.classification);
      expect(entry.tier).toBe(2);
      expect(entry.name.startsWith('recued_op_')).toBe(true);
    }
  });

  it('honours the §8 KIND fence — a cli catalog contributes nothing', () => {
    // `whisper-catalog` is cli and must never reach either catalog. Inherited
    // from the shared builder rather than re-implemented, which is the point of
    // sharing it.
    const names = createChatRawOpSource(chatDeps(scanInstalledPacks))().map((e) => e.name);
    expect(names.some((n) => n.includes('whisper'))).toBe(false);
  });

  it('⚠ emits NOTHING when no pack scan is wired — today’s behaviour, unchanged', () => {
    // The dep is optional so every dbless / partial harness keeps working. That
    // absence is also exactly what the gap WAS, so it must stay explicit rather
    // than become an accident again.
    expect(createChatRawOpSource(chatDeps())()).toEqual([]);
  });

  // D-346 follow-up (2026-11-08) — what the owner switched off, for `tools.search` to name.
  // Only the owner learns it: a contract's app reads nothing about what is installed.
  it('names the actions switched off for the owner, and nothing for any other caller', () => {
    const all = createChatRawOpSource(chatDeps(scanInstalledPacks))();
    expect(all.length).toBeGreaterThan(1);
    const off = READ_OP;
    const withGate = (ownerGoverned: boolean) => ({
      ...chatDeps(scanInstalledPacks),
      getOpAdmissionGate: () => ({
        isOwnerGoverned: () => ownerGoverned,
        isOpGranted: (_source: unknown, opId: string) => opId !== SEARCH_SWITCH,
        isFrozenByPause: () => false,
        isOwnerRecipeGranted: () => true,
      }),
    }) as unknown as Parameters<typeof createChatRawOpTurnedOffSource>[0];
    const owner = { channel: 'chat', actor: 'user_self' } as never;
    expect(createChatRawOpTurnedOffSource(withGate(true))(owner).map((entry) => entry.name)).toEqual([off]);
    expect(createChatRawOpTurnedOffSource(withGate(false))(
      { channel: 'mcp', actor: 'contracted_user', contract_id: 'ct_app_1' } as never,
    )).toEqual([]);
    expect(createChatRawOpTurnedOffSource(withGate(true))(undefined)).toEqual([]);
  });

  // ── D-247 open item 2 — §8 suppression, on the CHAT source ────────────
  //
  // ⛔⛔ THE GAP: `createChatRawOpSource` called the descriptor builder with TWO
  // args while the door passed THREE, so a raw WRITE an installed recipe covers
  // stayed visible to chat — while `wire-chat-orchestrator`, which has always
  // passed coverage, had already suppressed it in the GRANT CATALOG next to it.
  // The owner's checklist and the model's tool list disagreed about the same op.

  /** Deps carrying a recipe store whose recipe covers the write op. */
  const chatDepsWithRecipe = (
    steps: ReadonlyArray<unknown>,
  ): Parameters<typeof createChatRawOpSource>[0] => ({
    getExecutorConfig: () => ({ manifests: registry() }),
    scanInstalledPacks,
    getRecipeStore: () => ({
      ids: () => ['cover-deal-create'],
      get: () => ({ steps }) as never,
    }),
  }) as unknown as Parameters<typeof createChatRawOpSource>[0];

  it('⛔ suppresses a raw WRITE an installed recipe covers (op-step form)', () => {
    const names = createChatRawOpSource(
      chatDepsWithRecipe([{ id: 's', op: 'recued-core.crm-pack.deal.create' }]),
    )().map((e) => e.name);
    expect(names).not.toContain(WRITE_OP); // the recipe is the guardrailed path
    expect(names).toContain(READ_OP); // reads are AI-open, unaffected
  });

  it('⛔ and via a lowered INGREDIENT step — which needs the same pack resolution', () => {
    // The half that silently fails if the resolution is omitted: an
    // `ingredient:`-authored write maps to no op id, so nothing suppresses.
    const names = createChatRawOpSource(
      chatDepsWithRecipe([
        { id: 's', ingredient: 'crm-catalog', input: { operation: 'deal.create' } },
      ]),
    )().map((e) => e.name);
    expect(names).not.toContain(WRITE_OP);
    expect(names).toContain(READ_OP);
  });

  it("🔑 chat and the owner's picker suppress the SAME op — one doctrine, one answer", () => {
    const steps = [{ id: 's', op: 'recued-core.crm-pack.deal.create' }];
    const chat = createChatRawOpSource(chatDepsWithRecipe(steps))();
    const reg = registry();
    const coverage = buildRecipeOpCoverage(
      { ids: () => ['cover-deal-create'], get: () => ({ steps }) as never },
      buildPackOpResolution(scanInstalledPacks, (slug) => reg.get(slug)),
    );
    const door = buildMcpGrantCatalogLegacyEntries(reg, scanInstalledPacks, coverage)
      .filter((e) => e.name.startsWith('recued_op_'));
    expect(chat.length).toBeGreaterThan(0);
    expect(JSON.stringify(chat)).toBe(JSON.stringify(door));
  });

  it('⚠ no recipe store ⇒ no suppression, and the write stays VISIBLE', () => {
    // `wire-reception-substrate` supplies `getRecipeStore` through a conditional
    // spread, so absence is reachable in production despite the required type.
    // Over-exposure is the module's documented safe direction — the op is still
    // gated by its own grant — but it must be a decision someone reads.
    const names = createChatRawOpSource(chatDeps(scanInstalledPacks))().map((e) => e.name);
    expect(names).toContain(WRITE_OP);
  });
});

describe('D-225 § 9.5.1 step 2b — the chat raw-op DISPATCH', () => {
  const ctx = { execution_source: { channel: 'chat', actor: 'user_self' } } as never;
  const dispatchDeps = {} as never;

  it('refuses a non-raw-op tool name', async () => {
    const d = createChatRawOpDispatch({ getRawOpDispatchDeps: () => dispatchDeps } as never);
    const r = await d('work.search', {}, ctx);
    expect(r).toMatchObject({ ok: false, reason: 'invalid_args' });
    if (r.ok) throw new Error('unreachable');
    expect(r.detail).toMatch(/not a raw catalog op/);
  });

  it('⚠ reports unavailable rather than throwing when no dispatch deps are wired', async () => {
    // A host that offered the tools without the dispatch would advertise calls
    // it cannot make. Degrading honestly beats a stack trace at call time.
    const d = createChatRawOpDispatch({} as never);
    const r = await d('recued_op_pub.pack.op', {}, ctx);
    expect(r).toMatchObject({ ok: false, reason: 'execution_error' });
    if (r.ok) throw new Error('unreachable');
    expect(r.detail).toMatch(/unavailable/);
  });

  // ── the projection — the one-ask property ──────────────────────────────
  //
  // 🔑 Reached by extracting `projectRawOpOutcome` as a PURE function rather
  // than injecting a fake dispatcher. The behaviour worth pinning is what the
  // agent is TOLD about a held run, not that a stub was called — a test-only
  // dependency seam would have put a hole in production shape to observe
  // something that was never about the dependency.

  it('🔑 HELD projects to awaiting_approval — the ONE ASK, not a second one', () => {
    const r = projectRawOpOutcome({ kind: 'held', op_id: 'pub.pack.op', run_id: 'r1' });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r).toMatchObject({
      run_held: { kind: 'approval' },
      run_id: 'r1',
      result: {
        status: 'awaiting_approval',
        awaiting_approval: true,
        op: 'pub.pack.op',
      },
    });
  });

  it('D-337 slice K — an op not asked tells the agent it was not, and nothing waits on it', () => {
    expect(projectRawOpOutcome({ kind: 'not_asked', op_id: 'pub.pack.op', waiting: 'recipe.run' }))
      .toEqual({ ok: false, reason: 'not_asked_yet', detail: notAskedYetMessage('recipe.run') });
  });

  it('D-329 — a HELD op says where else the owner answers it, as a held run does', () => {
    const told = projectRawOpOutcome({ kind: 'held', op_id: 'pub.pack.op', run_id: 'r1', approval_channels: ['ui', 'telegram'] });
    expect(told.ok && (told.result as Record<string, unknown>).approval_elsewhere)
      .toBe('This approval request also goes to the user on Telegram; they can answer it there too.');
    const appOnly = projectRawOpOutcome({ kind: 'held', op_id: 'pub.pack.op', run_id: 'r1', approval_channels: ['ui'] });
    expect(appOnly.ok && appOnly.result).not.toHaveProperty('approval_elsewhere');
  });

  it('a HELD op asked from a Telegram chat says to answer it there in Telegram', () => {
    // Live, 2026-11-01: told "also goes to the user on Telegram", a Telegram chat still sent the
    // owner to the app's bell.
    const told = projectRawOpOutcome(
      { kind: 'held', op_id: 'pub.pack.op', run_id: 'r1', approval_channels: ['ui', 'telegram'] },
      { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' },
    );
    expect(told.ok && (told.result as Record<string, unknown>).approval_elsewhere).toBe(
      'This approval request also goes to the user on Telegram, where this conversation is: tell them they can '
      + 'answer it there in Telegram, with the buttons on the approval message.',
    );
  });

  it('⛔ a HELD run is a SUCCESS, never an error envelope', () => {
    // An error tells a weak model to retry, which is the loop the door's own
    // handler avoids. The message must also say do-not-resend and tell-the-user,
    // or the model has no instruction other than to try again.
    const r = projectRawOpOutcome({ kind: 'held', op_id: 'pub.pack.op', run_id: 'r1' });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    const message = String((r.result as { message: string }).message);
    expect(message).toMatch(/do not resend/i);
    expect(message).toMatch(/tell the user/i);
  });

  it('an ASK (hold substrate unwired) is also a success, and self-describing', () => {
    const r = projectRawOpOutcome({ kind: 'ask', op_id: 'pub.pack.op', message: 'needs approval' });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.result).toMatchObject({ status: 'requires_approval', op: 'pub.pack.op' });
  });

  it('⛔ REFUSED is the one that IS an error — the paired direction', () => {
    // Without this the "held is not an error" tests would pass on a projection
    // that never errors at all.
    const r = projectRawOpOutcome({ kind: 'refused', message: 'not granted' });
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('unreachable');
    expect(r).toMatchObject({ reason: 'execution_error', detail: 'not granted' });
  });

  it('a plain result passes through untouched', () => {
    const payload = { rows: [1, 2, 3] };
    expect(projectRawOpOutcome({ kind: 'result', result: payload }))
      .toEqual({ ok: true, result: payload });
  });
});

describe('D-225 § 9.8 — visibleRawOps: the caller-facing catalog comes from the contract', () => {
  const universe = () => buildRawOpToolDescriptors(scanInstalledPacks, (s) => registry().get(s));

  it('a caller sees only what its contract grants', () => {
    const all = universe();
    expect(all.length).toBeGreaterThan(1);
    const visible = visibleRawOps(all, (grantId) => grantId === SEARCH_SWITCH);
    expect(visible.map((d) => d.wireName)).toEqual([READ_OP]);
  });

  it('a PERMISSIVE caller (owner / wildcard door) sees the whole universe', () => {
    // ⚠ The reason the signature takes a UNIVERSE. For these callers the granted
    // set is not enumerable from grant rows — it is everything minus exclusions
    // — so a `visibleOps(contract)` with no universe input could not answer.
    const all = universe();
    expect(visibleRawOps(all, () => true)).toEqual(all);
  });

  it('an explicit-only contract with no rows sees NOTHING', () => {
    // Customer / reception / PUBLIC fail closed. The paired direction of the
    // permissive case — without it, "sees everything" would pass on a filter
    // that never filters.
    expect(visibleRawOps(universe(), () => false)).toEqual([]);
  });

  it('⛔ does NOT filter the owner’s GRANT CHOOSER — that would be chicken-and-egg', () => {
    // `buildMcpGrantCatalogLegacyEntries` feeds the per-tool grant checklist. If
    // it showed only granted ops the owner could never grant a new one, because
    // an ungranted op would not be listed. Derived-from-contract is for
    // CALLER-facing catalogs; what the owner may grant is a different question.
    const chooser = buildMcpGrantCatalogLegacyEntries(registry(), scanInstalledPacks)
      .filter((e) => e.name.startsWith('recued_op_'));
    expect(chooser.length).toBe(universe().length);
    expect(chooser.length).toBeGreaterThan(0);
  });

  it('two packs that share a catalog share its switches, and each keeps its own tool', () => {
    const packs = () => [...PACK_ROWS, { segments: ['crm-lite'], value: { publisher: 'recued-core', ingredient_ids: ['crm-catalog'] } }] as unknown as ReturnType<typeof scanInstalledPacks>;
    expect(toolNamesByDeclaredOp(packs, (slug) => registry().get(slug)).get(SEARCH_SWITCH))
      .toEqual([READ_OP, 'recued_op_recued-core.crm-lite.deal.search']);
  });

  it('is a pure filter — it re-decides nothing about admission', () => {
    // The resolution stays `isOpGranted` / `opAuthorDefault` /
    // `ownerOnlyAdjustedAuthorDefault`, already correct and already tested. This
    // composes them with the universe; a second copy of the policy here is
    // exactly the drift the shared function exists to prevent.
    const all = universe();
    const seen: string[] = [];
    visibleRawOps(all, (grantId) => { seen.push(grantId); return true; });
    expect(seen).toEqual(all.map((d) => d.grantId));
  });
});

describe('D-225 § 9.8.1 — chat’s catalog FILTERS by the turn’s contract', () => {
  /** ⛔ THE DENY CASE, WRITTEN FIRST.
   *
   *  A grant filter that receives an undefined source and treats it as
   *  permissive admits EVERYTHING, and is indistinguishable from a working one
   *  in any test that only checks the admit path. So the first assertion is the
   *  one where a caller is granted nothing and must therefore see nothing. */
  const sourceful = { channel: 'chat', actor: 'user_self' } as ExecutionSource;

  const chatSource = (opts: {
    gate?: { isOpGranted: (s: ExecutionSource, o: string | undefined) => boolean };
    source?: ExecutionSource;
  }) =>
    createChatRawOpSource({
      getExecutorConfig: () => ({ manifests: registry() }),
      scanInstalledPacks,
      ...(opts.gate ? { getOpAdmissionGate: () => ({ isOwnerGoverned: () => true, ...opts.gate }) } : {}),
    } as never)(opts.source);

  it('⛔ a caller granted NOTHING sees NO raw ops', () => {
    const entries = chatSource({ gate: { isOpGranted: () => false }, source: sourceful });
    expect(entries).toEqual([]);
  });

  it('⛔ an ABSENT source denies — it must never read as permissive', () => {
    // `TurnContext.source` is optional ("only for bare test harnesses"), so an
    // absent one is reachable. Treating it as permissive is precisely the
    // silent fail-open this whole ordering exists to prevent.
    const entries = chatSource({ gate: { isOpGranted: () => true } });
    expect(entries).toEqual([]);
  });

  it('a granted caller sees exactly what it was granted', () => {
    // The permitting half — without it, the two denials above would pass on a
    // source that returns nothing at all.
    const entries = chatSource({
      gate: { isOpGranted: (_s, opId) => opId === SEARCH_SWITCH },
      source: sourceful,
    });
    expect(entries.map((e) => e.name)).toEqual([READ_OP]);
  });

  it('⚠ with NO gate wired the catalog is unfiltered — today’s behaviour, explicit', () => {
    // A host with no admission gate keeps working. That is deliberate and is
    // why it is pinned: it must be a decision someone reads, not a hole.
    const entries = chatSource({ source: sourceful });
    expect(entries.length).toBeGreaterThan(0);
  });
});

describe("D-418 — what an AI app reads of a pack's actions", async () => {
  /** An MCP server's connection, and the pack an install makes of its tools. */
  const SERVER = { kind: 'mcp', name: 'my-notes', display_name: 'My notes' };
  const packOf = ({ kind, name }: { kind: string; name: string }) => mcpGeneratedPackSlug({ kind, name });
  const PACK = await packOf(SERVER);
  const TITLE = { type: 'object', properties: { title: { type: 'string', description: 'Its title.' } }, required: ['title'] };
  /** Two tools of one MCP server, as an install names them (`mcpToolOpSegment`). */
  const made = {
    ...crmCatalog, slug: PACK, name: 'Mcp Aaaa Catalog', author: 'recued-local',
    operations: Object.fromEntries([['read_note_60dca651', 'Read one note.'], ['delete_note_fc042932', 'Delete one note.']]
      .map(([op, description]) => [op, { operation_id: `recued-local.${PACK}.${op}`, risk_tier: 'write', description }])),
    surfaces: { api: { transport: 'mcp', executes: Object.fromEntries(['read_note_60dca651', 'delete_note_fc042932']
      .map((op) => [op, { kind: 'mcp', tool: op.slice(0, -9), arguments_schema: TITLE }])) } },
  } as unknown as IngredientManifest;
  const closed = {
    ...crmCatalog,
    operations: { 'deal.search': { ...crmCatalog.operations!['deal.search'], request_schema: TITLE } },
  } as unknown as IngredientManifest;
  type Deps = Parameters<typeof _testing.dispatch>[1];
  const door = (catalog: IngredientManifest, slug: string, more: object = {}) => ({
    ...depsFor(),
    connectionStore: { list: (only?: { kind: string }) => (only?.kind === 'mcp' ? [SERVER] : []) },
    executorConfig: { manifests: { get: (name: string) => (name === catalog.slug ? catalog : null), slugs: () => [catalog.slug] } },
    contractScan: (scope: string) => (scope === 'installed_pack'
      ? [{ segments: [slug], value: { publisher: catalog.author, ingredient_ids: [catalog.slug] } }] : []),
    ...more,
  }) as unknown as Deps;
  interface Tool { name: string; description: string; inputSchema: { properties: Record<string, unknown>; required?: string[] }; annotations: { title: string } }
  /** What a client gets for the pack's actions: an AI app, or the one that names itself `client`. */
  const listed = async (catalog: IngredientManifest, slug: string, client = 'claude-code'): Promise<Tool[]> => {
    const answer = await _testing.dispatch(
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: withModernMcpRequestMeta({}, { name: client, version: '1' }) }, door(catalog, slug));
    return (answer!.result as { tools: Tool[] }).tools.filter(({ name }) => name.startsWith('recued_op_'));
  };

  it("an MCP server's tool keeps its own arguments, and need not name a connection", async () => {
    const [tool] = await listed(made, PACK);
    expect(tool!.inputSchema.properties).toMatchObject({ title: TITLE.properties.title, connection: { type: 'string' } });
    expect(tool!.inputSchema.required).toEqual(['title']);
    expect(tool!.description).not.toContain('pass "connection"');
  });

  it("is told which server the tool is from, as another server can have one that reads the same (R5)", async () => {
    const [tool] = await listed(made, PACK);
    expect(tool!.annotations.title).toBe('My notes: Read one note');
    expect(tool!.description).toBe('[write] Read one note. (from the MCP server "My notes")');
    const twice = [SERVER, { ...SERVER, name: 'team-notes' }].map(({ name }) => appToolName(`recued_op_${READ_NOTE}`, name).slice(0, -9));
    expect(twice).toEqual(['recued_op_my-notes_read_note', 'recued_op_team-notes_read_note']);
  });

  it("nor need any other pack's action, whose words stay its own", async () => {
    const [tool] = await listed(closed, 'crm-pack');
    expect(tool!.inputSchema.required).toEqual(['title']);
    expect(tool!.name).toBe(READ_TOOL);
    expect(tool!.annotations.title).toBe('CRM: Search deals');
  });

  it("one server's tools keep names of their own in an app that cuts them, as VS Code does at 64", async () => {
    const names = (await listed(made, PACK)).map(({ name }) => name);
    expect(names).toEqual([
      expect.stringMatching(/^recued_op_my-notes_read_note_[a-f0-9]{8}$/), expect.stringMatching(/^recued_op_my-notes_delete_note_[a-f0-9]{8}$/)]);
    const long = ['a', 'b'].map((server) => appToolName(`recued_op_recued-local.mcp-${server.repeat(32)}.${'x'.repeat(48)}_60dca651`, 'the-notes-of-the-whole-team'));
    expect(long.map((name) => name.length)).toEqual([50, 50]);
    expect(long[0]).not.toBe(long[1]);
    // A server's long name leaves room for what its tool does.
    expect(appToolName(`recued_op_recued-local.${PACK}.search_all_pages_60dca651`, 'the-notes-of-the-whole-team'))
      .toMatch(/^recued_op_the-notes-of-th_search_pages_[a-f0-9]{8}$/);
  });

  it.each([
    ['github-rest-collaboration-1.projects.get_user_item', 'github_projects_get_user_item'],
    // A verb is at one of its ends, so the words that go are in the middle.
    ['deel-contractors.invoice_adjustments.create_invoice_adjustment_review', 'deel_create_invoice_review'],
    ['clickhouse-cloud-organizations-access.organization.organization_byoc_infrastructure_update', 'clickhouse_organization_update'],
    // One word says little: where it sits comes with it, then more of the pack's name.
    ['microsoft-intune.compliance_policy.search', 'microsoft_intune_policy_search'],
    [`acme-crm-records.${'x'.repeat(60)}`, `acme_${'x'.repeat(26)}`],
  ])("a shipped pack's action whose name is too long for VS Code gets the words that fit (R6): %s", (action, words) => {
    const wire = `recued_op_recued-core.${action}`;
    expect(appToolName(wire)).toMatch(new RegExp(`^recued_op_${words}_[a-f0-9]{8}$`));
    expect(appToolName(wire).length).toBeLessThanOrEqual(50);
    // Its pack's next action can have the same words, so the end is its own.
    expect(appToolName(`${wire}s`)).not.toBe(appToolName(wire));
  });

  it('one that fits keeps every word of its name, in the signs every AI service takes (R8)', () => {
    expect(appToolName(READ_OP)).toBe(READ_TOOL);
    const fits = `recued_op_recued-core.crm.${'x'.repeat(24)}`;
    expect([fits.length, appToolName(fits)]).toEqual([50, `recued_op_recued-core_crm_${'x'.repeat(24)}`]);
    expect(appToolName(`${fits}x`)).toMatch(/^recued_op_crm_x{25}_[a-f0-9]{8}$/);
  });

  /** The actions whose permission was looked up when an app called `names`, giving the server's own argument alone. */
  const reached = async (names: string[], more: object = {}, [catalog, slug]: [IngredientManifest, string] = [made, PACK], granted?: string) => {
    const asked: Array<string | undefined> = [];
    const opAdmissionGate = {
      isOpGranted: (_source: unknown, opId?: string) => { asked.push(opId); return opId === granted; },
      isFrozenByPause: () => false, isOwnerRecipeGranted: () => false, isOwnerGoverned: () => false,
    };
    for (const name of names) {
      await _testing.dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { title: 'a' } } },
        door(catalog, slug, { opAdmissionGate, ...more }));
    }
    return asked;
  };
  const READ_NOTE = `recued-local.${PACK}.read_note_60dca651`;

  it('⛔ a call by a name two of a pack\'s actions would have reaches neither', async () => {
    const search = crmCatalog.operations!['deal.search']!;
    const twins = { ...crmCatalog, operations: { 'deal.list_all': search, 'deal_list.all': search, 'deal.read': search } } as unknown as IngredientManifest;
    expect(await reached(['recued_op_recued-core_crm-pack_deal_read'], {}, [twins, 'crm-pack'])).toEqual([SEARCH_SWITCH]);
    expect(await reached(['recued_op_recued-core_crm-pack_deal_list_all'], {}, [twins, 'crm-pack'])).toEqual([]);
  });

  it("an ingredient's tool, whose name can be too long as well, is called by the name it was given (R8)", async () => {
    const slug = 'cockroachdb-cloud-networking-observability';
    const catalog = { ...crmCatalog, slug } as IngredientManifest;
    const asked: string[] = [];
    const deps = door(catalog, 'crm-pack', { ownerAdmitAll: undefined, inboundTokenAuthorize: (name: string) => { asked.push(name); return name.startsWith('recued_ingredient_'); } });
    const { tools } = await _testing.handleToolsList(deps) as { tools: Array<{ name: string }> };
    expect(tools.map(({ name }) => name)).toEqual([expect.stringMatching(/^recued_ingredient_cockroachdb_cloud_[a-f0-9]{8}$/)]);
    asked.length = 0;
    await _testing.dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tools[0]!.name, arguments: {} } }, deps);
    expect(asked).toContain(`recued_ingredient_${slug}`);
  });

  it('a call reaches the action by that name, and by its full name', async () => {
    const [short] = await listed(made, PACK);
    expect(await reached([short!.name, `recued_op_${READ_NOTE}`, 'recued_op_my-notes_read_note_00000000'])).toEqual([READ_NOTE, READ_NOTE]);
  });

  const customerUsage = {
    reserveOnce: () => ({ admitted: true }), hasReservationKey: () => false, denialMessage: () => undefined, release: () => {}, commit: () => {},
  };

  it("so does a call to a shipped pack's action, whose switch is looked up under the id its pack declares", async () => {
    const op = 'deal.list_stage_changes_of_one_pipeline';
    const id = `${crmCatalog.author}.crm-pack.${op}`;
    const switchId = `recued-core/crm-catalog.${op}`;
    const long = { ...crmCatalog, operations: { [op]: { ...crmCatalog.operations!['deal.search']!, operation_id: switchId } } } as unknown as IngredientManifest;
    const [tool] = await listed(long, 'crm-pack');
    expect(tool!.name).toMatch(/^recued_op_crm_list_.*_pipeline_[a-f0-9]{8}$/);
    expect(await reached([tool!.name, `recued_op_${id}`], {}, [long, 'crm-pack'])).toEqual([switchId, switchId]);
    expect((await listed(long, 'crm-pack', 'recued-connection-probe'))[0]!.name).toBe(`recued_op_${id}`);

    // An app's contract is asked before that, and a customer's before anything is charged.
    const app = { ownerAdmitAll: undefined, boundContractId: 'ct_app', boundContractActive: true };
    const customer = { ...app, customerContractGrants: true, customerUsage };
    for (const who of [app, customer]) {
      expect(await reached([tool!.name, `recued_op_${id}`], who, [long, 'crm-pack'])).toEqual([switchId, switchId]);
      const asked = await reached([tool!.name], who, [long, 'crm-pack'], switchId);
      expect(asked.length).toBeGreaterThan(1);
      expect(new Set(asked)).toEqual(new Set([switchId]));
    }
    // A recipe that makes the same change takes neither the action nor its switch away.
    const recipeStore = { ids: () => ['cover'], get: () => ({ steps: [{ id: 's', op: 'recued-core.crm-pack.deal.create' }] }) };
    for (const who of [app, customer]) {
      const asked = await reached([WRITE_OP], { ...who, recipeStore }, [crmCatalog, 'crm-pack'], CREATE_SWITCH);
      expect(asked.length).toBeGreaterThan(1);
    }
    // One that no installed pack offers is asked about by the name it was called.
    expect(await reached([`recued_op_${crmCatalog.author}.crm-pack.deal.gone`], app, [long, 'crm-pack'])).toEqual([`${crmCatalog.author}.crm-pack.deal.gone`]);
  });

  it('so does a call through a door that charges for it, which checks its arguments against the list first', async () => {
    const [short] = await listed(made, PACK);
    expect(await reached([short!.name], { customerUsage })).toEqual([READ_NOTE]);
  });

  it('another Recued server is given them as before: it refuses a tool whose name or inputs changed until its owner reviews it', async () => {
    const [tool] = await listed(made, PACK, 'recued-connection-probe');
    expect(tool!.name).toBe(`recued_op_recued-local.${PACK}.read_note_60dca651`);
    expect(tool!.inputSchema).toEqual({
      type: 'object',
      properties: { connection: { type: 'string', description: 'Name of the enrolled connection to run this operation against (omit for ops that need none).' } },
      additionalProperties: true,
    });
    expect((await listed(closed, 'crm-pack', 'recued-connection-probe'))[0]!.inputSchema.required).toEqual(['connection', 'title']);
  });

  describe("D-428 § 5.3 (7) — and what the owner's own chat reads: a connection only where they have a choice", () => {
    const OWNER = { channel: 'chat', actor: 'user_self' } as ExecutionSource;
    const ALIASES: Record<string, string> = { 'mcp:front': 'Front desk', 'mcp:harbour': 'Harbour House', 'api:front': 'Our sales', 'api:harbour': 'Our partner' };
    /** The first action of a pack as Chat lists it, and as it looks it up by its name; `setUp`: the connections that serve it. */
    const reads = (catalog: IngredientManifest, slug: string, setUp: string[], { theDefault, source = OWNER, ownerGoverned = true, noGate = false, off = false }: {
      theDefault?: string; source?: ExecutionSource; ownerGoverned?: boolean; noGate?: boolean; off?: boolean } = {}) => {
      const pack = { segments: [slug], value: { publisher: catalog.author, ingredient_ids: [catalog.slug] } };
      const profile = { allowed_operations: Object.keys(catalog.operations!), catalog_slug: catalog.slug };
      const deps = {
        getExecutorConfig: () => ({ manifests: { get: () => catalog } }), scanInstalledPacks: () => [pack],
        getOpAdmissionGate: () => (noGate ? undefined : { isOwnerGoverned: () => ownerGoverned, isOpGranted: () => !off }),
        getRawOpDispatchDeps: () => ({
          contractScan: (scope: string) => (scope === 'installed_pack' ? [pack]
            : scope === 'connection_catalog_binding' ? setUp.map((name) => ({ segments: [name, catalog.slug], value: { catalog_slug: catalog.slug, installed_pack_id: slug } }))
              : scope === 'pack_connection_default' && theDefault !== undefined ? [{ segments: [slug, 'its-slot'], value: { connection_name: theDefault } }] : []),
          connectionOperationProfiles: { list: () => [...setUp.map((name) => [name, profile]), ['slack', { allowed_operations: [], catalog_slug: 'slack-catalog' }]] },
          connectionStore: { get: (kind: string, name: string) => (ALIASES[`${kind}:${name}`] === undefined ? null : { display_name: ALIASES[`${kind}:${name}`] }) },
        }),
      } as unknown as Parameters<typeof createChatRawOpSource>[0];
      const [entry] = (off ? createChatRawOpTurnedOffSource : createChatRawOpSource)(deps)(source);
      return { entry: entry!, words: entry!.description, list: entry!.arg_schema as Schema, lookup: rawOpLookupInputSchema(entry!) as Schema };
    };
    interface Schema { properties: Record<string, unknown>; required?: string[] }
    const ONE = /(?:enrolled )?connection/u;

    it('one connection, or none: it is asked for none, on the list, by its name and where it is switched off', () => {
      for (const setUp of [['front'], []]) {
        for (const off of [false, true]) {
          const mcp = reads(made, PACK, setUp, { off });
          expect(mcp.words).not.toMatch(ONE);
          expect(mcp.list).toEqual({ type: 'object', properties: {}, additionalProperties: true });
          expect(mcp.lookup).toMatchObject({ properties: { title: TITLE.properties.title }, required: ['title'] });
          expect(mcp.lookup.properties).not.toHaveProperty('connection');
          const own = reads(closed, 'crm-pack', setUp, { off });
          expect(own.words).toBe('[read] Search deals. (pack recued-core.crm-pack) — raw catalog operation.');
          expect(Object.keys(own.list.properties)).toEqual(['title']);
          expect(own.list.required).toEqual(['title']);
          expect(own.lookup).toEqual(own.list);
        }
      }
    });

    it('several: it may name one of them, as the user calls them, or leave it out for the default', () => {
      const start = "Which of the user's connections this call uses. ";
      const leave = 'Leave it out to use the default; set it when the user names another connection (they may call it an account). ';
      const mcp = reads(made, PACK, ['harbour', 'front'], { theDefault: 'front' });
      const connection = { type: 'string', enum: ['front', 'harbour'], description: `${start}${leave}front: Front desk (default); harbour: Harbour House` };
      expect(mcp.list.properties).toEqual({ connection });
      expect(mcp.lookup.properties).toEqual({ connection, title: TITLE.properties.title });
      expect(mcp.lookup.required).toEqual(['title']);
      expect(mcp.words).not.toMatch(ONE);
      // Another app's connection can have the same name, with an alias of its own.
      const own = reads(closed, 'crm-pack', ['harbour', 'front'], { theDefault: 'harbour' });
      expect(own.list.properties.connection).toEqual({ ...connection, description: `${start}${leave}front: Our sales; harbour: Our partner (default)` });
      expect(own.list.required).toEqual(['title']);
    });

    it('several and no default: it is to ask the user which, unless they named it', () => {
      expect(reads(made, PACK, ['front', 'harbour']).lookup.properties.connection).toMatchObject({ enum: ['front', 'harbour'],
        description: "Which of the user's connections this call uses. None of them is the default: ask the user which one, unless they named it. "
          + 'front: Front desk; harbour: Harbour House' });
    });

    it("⛔ a goal's own turn and an AI automation's are shown no name, and read what they always read", () => {
      const goal = { channel: 'reactive', actor: 'system', goal: { goal_id: 'g', wake_id: 'w', uses: { kinds: [], packs: ['recued-core.crm-pack', `recued-local.${PACK}`] } } } as unknown as ExecutionSource;
      const automation = { channel: 'reactive', actor: 'system' } as ExecutionSource;
      for (const [catalog, slug] of [[made, PACK], [closed, 'crm-pack']] as const) {
        const [asBefore] = rawOpToolEntriesFrom(buildRawOpToolDescriptors(() => [
          { segments: [slug], value: { publisher: catalog.author, ingredient_ids: [catalog.slug] } }], () => catalog), { includeMcpBinding: true });
        // A goal is the owner's own work: that alone must not show it the names. Nor does a server that asks no gate.
        for (const turn of [{ source: goal }, { source: automation, ownerGoverned: false }, { source: automation, noGate: true },
          { source: { ...OWNER, channel: 'mcp' } as ExecutionSource, noGate: true }]) {
          const { entry, lookup } = reads(catalog, slug, ['front', 'harbour'], { theDefault: 'front', ...turn });
          expect(JSON.stringify(entry)).toBe(JSON.stringify(asBefore));
          expect(entry.description).toContain('pass "connection" to bind an enrolled connection');
          expect(lookup.required).toEqual(['connection', 'title']);
          expect(lookup.properties.connection).toEqual({ type: 'string', description: 'Name of the enrolled connection to run this operation against (omit for ops that need none).' });
        }
      }
    });
  });
});

/** 2026-12-01 (the owner: "do ... MCP tool labels for the Claude directory") — the
 *  directory's policy 5.E asks every tool for `title`, `readOnlyHint` and
 *  `destructiveHint`. A raw op's title is its app's name and what it does. */
describe('a raw op is titled by its app and what it does', () => {
  it("titles an op with its app's name and the first sentence of its description", () => {
    const titles = new Map(
      buildRawOpToolDescriptors(scanInstalledPacks, (slug) => registry().get(slug)).map((d) => [d.wireName, d.title]),
    );
    expect(titles.get(READ_OP)).toBe('CRM: Search deals');
    expect(titles.get(WRITE_OP)).toBe('CRM: Create a deal');
  });

  it('uses the op key without a description, leaves out a nameless app, and cuts a long title', () => {
    expect(rawOpToolTitle('Qdrant', undefined, 'points.search')).toBe('Qdrant: points.search');
    expect(rawOpToolTitle('Qdrant', 'Search points. Returns the closest first.', 'points.search')).toBe('Qdrant: Search points');
    expect(rawOpToolTitle('Qdrant', 'Search points\nby vector.', 'points.search')).toBe('Qdrant: Search points');
    expect(rawOpToolTitle('  ', 'Search points.', 'points.search')).toBe('Search points');
    const long = rawOpToolTitle('App', 'x'.repeat(200), 'op');
    expect(long).toHaveLength(RAW_OP_TOOL_TITLE_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it("puts the title on the door's tools/list, with the op's read or write hints", async () => {
    type Listed = { tools: Array<{ name: string; annotations?: Record<string, unknown> }> };
    const res = (await _testing.handleToolsList(depsFor())) as Listed;
    const byName = new Map(res.tools.map((t) => [t.name, t.annotations]));
    expect(byName.get(READ_TOOL)).toEqual({ title: 'CRM: Search deals', readOnlyHint: true, destructiveHint: false });
    expect(byName.get(WRITE_TOOL)).toEqual({ title: 'CRM: Create a deal', readOnlyHint: false, destructiveHint: true });
  });
});
