/** Lever-2 (2026-07-02) — `wrapRegistryWithToolsSearch` ratchets.
 *
 * The chat-only, index-mode-only injection of the `tools.search`
 * catalog-recall meta-tool. Pins: full inertness when disabled, correct
 * injection + dispatch when enabled, the search corpus's membership (no kind
 * gate — the per-kind scope is retired, D-137 W2.2), and the anti-loop
 * result shapes.
 */

import { describe, expect, it } from 'vitest';
import type {
  ChatDispatchContext,
  ChatDispatchResult,
  InternalToolRegistry,
  ToolEntry,
} from '@recued/contracts';
import {
  TOOLS_SEARCH_TOOL_ENTRY,
  TOOLS_SEARCH_TOOL_NAME,
  wrapChatRegistryForCatalogMode,
  wrapChatRegistryForCatalogModes,
  wrapRegistryWithToolsSearch,
  type ToolsSearchTurnedOffEntry,
} from '../chat-tools-search.js';
import type { ChatCatalogDeliveryMode } from '../chat-orchestrator.js';

const mkEntry = (
  name: string,
  tier: 1 | 2 | 3,
  overrides: Partial<ToolEntry> = {},
): ToolEntry => ({
  name,
  tier,
  description: `desc for ${name}`,
  arg_schema: { type: 'object' },
  topic_tags: [name.split('/').pop() ?? name],
  classification: tier === 1 ? 'read' : 'unknown',
  concurrency_safe: tier === 1,
  ...overrides,
});

const CTX: ChatDispatchContext = { channel: 'internal_function_call' };

const mkInner = (
  catalog: ReadonlyArray<ToolEntry>,
  dispatchImpl?: (
    name: string,
    args: unknown,
    ctx: ChatDispatchContext,
  ) => Promise<ChatDispatchResult>,
): InternalToolRegistry => ({
  list: () => catalog,
  listByTier: (tier) => catalog.filter((e) => e.tier === tier),
  getByName: (name) => catalog.find((e) => e.name === name) ?? null,
  dispatch:
    dispatchImpl ??
    (async (name) => ({ ok: false, reason: 'unknown_tool', detail: name })),
  subscribeRefresh: () => () => undefined,
});

const CATALOG: ReadonlyArray<ToolEntry> = [
  mkEntry('contact.search', 1),
  mkEntry('recipe.run', 1),
  mkEntry('recued-core/draft-followup-email', 2, {
    topic_tags: ['email', 'draft'],
    description: 'Draft a follow-up email',
  }),
  mkEntry('recued-core/summarize-pdf', 2, {
    topic_tags: ['pdf', 'summary'],
    description: 'Summarize a PDF',
  }),
  mkEntry('peer.tool', 3),
];


describe('TOOLS_SEARCH_TOOL_ENTRY description is mode-agnostic (index AND lean-core)', () => {
  // The one entry is injected in BOTH thinning modes, so its self-describing
  // copy must be true in both: index leaves recipes listed-without-schema,
  // lean-core drops the listing entirely. A description asserting only the
  // index premise ("the catalog lists each recipe") would contradict the
  // lean-core system-prompt guidance and under-prime discovery (codex MEDIUM).
  const d = TOOLS_SEARCH_TOOL_ENTRY.description ?? '';

  it('names both the leaned-listing and the dropped-listing cases', () => {
    expect(d).toContain('index mode');
    expect(d).toContain('lean-core mode');
    expect(d).toContain('not listed at all');
  });

  it('does not assert the index-only "catalog lists each recipe" premise', () => {
    expect(d).not.toContain('the catalog lists each recipe');
  });

  it('names work read among the already-defined core tools (kept in sync with Tier-1)', () => {
    expect(d).toContain('work search + read');
    expect(d).toContain('never search for those');
  });

  it('keeps the anti-loop no-match stop', () => {
    expect(d).toContain('no match');
    expect(d).toContain('do NOT retry');
  });
});

describe('wrapChatRegistryForCatalogMode — the wire seam maps mode → injection', () => {
  // This is the gate the composition wire actually uses (it passes the catalog
  // mode, not a raw boolean). Locking it here kills the codex HIGH mutation:
  // a regression to `mode === 'index'` would drop tools.search in lean-core
  // while the system prompt still tells the model to call it.
  const catalog: ReadonlyArray<ToolEntry> = [mkEntry('mail.search', 1), mkEntry('recued/recipe.a', 2)];

  it('injects tools.search for BOTH thinning modes (index AND lean-core)', () => {
    for (const mode of ['index', 'lean-core'] as ReadonlyArray<ChatCatalogDeliveryMode>) {
      const reg = wrapChatRegistryForCatalogMode(mkInner(catalog), mode);
      expect(reg.getByName(TOOLS_SEARCH_TOOL_NAME)).not.toBeNull();
      expect(reg.list().some((e) => e.name === TOOLS_SEARCH_TOOL_NAME)).toBe(true);
      expect(reg.listByTier(1).some((e) => e.name === TOOLS_SEARCH_TOOL_NAME)).toBe(true);
    }
  });

  it('leaves full mode fully inert (tools.search absent, unknown_tool on dispatch)', async () => {
    const reg = wrapChatRegistryForCatalogMode(mkInner(catalog), 'full');
    expect(reg.getByName(TOOLS_SEARCH_TOOL_NAME)).toBeNull();
    expect(reg.list().some((e) => e.name === TOOLS_SEARCH_TOOL_NAME)).toBe(false);
    expect(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'x' }, CTX)).toMatchObject({
      ok: false,
      reason: 'unknown_tool',
    });
  });
});

describe('wrapChatRegistryForCatalogModes — per-slot enable-if-any-source-thins', () => {
  // The per-slot wire seam: the wrapper is construction-time (can't be per-turn),
  // and per-source modes are LIVE, so it enables tools.search whenever ANY source
  // could thin (a superset dispatch; presentation drops it on full turns).
  const catalog: ReadonlyArray<ToolEntry> = [mkEntry('mail.search', 1), mkEntry('recued/recipe.a', 2)];

  it('injects tools.search if ANY of the possible per-source modes thins', () => {
    // free_pool → index while BYOK slots stay full: some source thins → enabled.
    const reg = wrapChatRegistryForCatalogModes(mkInner(catalog), ['full', 'index']);
    expect(reg.getByName(TOOLS_SEARCH_TOOL_NAME)).not.toBeNull();
    expect(reg.list().some((e) => e.name === TOOLS_SEARCH_TOOL_NAME)).toBe(true);
  });

  it('stays inert when EVERY possible mode is full (no source thins)', () => {
    const reg = wrapChatRegistryForCatalogModes(mkInner(catalog), ['full', 'full']);
    expect(reg.getByName(TOOLS_SEARCH_TOOL_NAME)).toBeNull();
    expect(reg.list().some((e) => e.name === TOOLS_SEARCH_TOOL_NAME)).toBe(false);
  });
});

describe('wrapRegistryWithToolsSearch — disabled (full mode) is fully inert', () => {
  it('returns the inner registry untouched', async () => {
    const inner = mkInner(CATALOG);
    const wrapped = wrapRegistryWithToolsSearch(inner, {
      enabled: false,
    });
    expect(wrapped).toBe(inner);
    expect(wrapped.list().map((e) => e.name)).not.toContain(TOOLS_SEARCH_TOOL_NAME);
    expect(wrapped.getByName(TOOLS_SEARCH_TOOL_NAME)).toBeNull();
    // Dispatch resolves unknown_tool exactly as before the slice.
    await expect(wrapped.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'x' }, CTX)).resolves.toEqual({
      ok: false,
      reason: 'unknown_tool',
      detail: TOOLS_SEARCH_TOOL_NAME,
    });
  });
});

describe('wrapRegistryWithToolsSearch — enabled (index mode) injection', () => {
  const wrapped = (
    catalog: ReadonlyArray<ToolEntry> = CATALOG,
  ): InternalToolRegistry =>
    wrapRegistryWithToolsSearch(mkInner(catalog), { enabled: true });

  it('injects tools.search immediately after the last Tier-1 entry', () => {
    const names = wrapped().list().map((e) => e.name);
    expect(names).toContain(TOOLS_SEARCH_TOOL_NAME);
    // After recipe.run (last Tier-1), before the first Tier-2 entry.
    expect(names).toEqual([
      'contact.search',
      'recipe.run',
      TOOLS_SEARCH_TOOL_NAME,
      'recued-core/draft-followup-email',
      'recued-core/summarize-pdf',
      'peer.tool',
    ]);
  });

  it('surfaces tools.search in listByTier(1) and getByName', () => {
    const reg = wrapped();
    expect(reg.listByTier(1).map((e) => e.name)).toContain(TOOLS_SEARCH_TOOL_NAME);
    expect(reg.listByTier(2).map((e) => e.name)).not.toContain(TOOLS_SEARCH_TOOL_NAME);
    const entry = reg.getByName(TOOLS_SEARCH_TOOL_NAME);
    expect(entry?.tier).toBe(1);
    expect(entry?.classification).toBe('read');
    expect(entry?.concurrency_safe).toBe(true);
  });

  it('delegates non-tools.search dispatch to the inner registry with args + ctx intact', async () => {
    const seen: Array<{ name: string; args: unknown; ctx: ChatDispatchContext }> = [];
    const inner = mkInner(CATALOG, async (name, args, ctx) => {
      seen.push({ name, args, ctx });
      return { ok: true, result: { ran: name } };
    });
    const reg = wrapRegistryWithToolsSearch(inner, { enabled: true });
    const args = { q: 'x', limit: 3 };
    await expect(reg.dispatch('contact.search', args, CTX)).resolves.toEqual({
      ok: true,
      result: { ran: 'contact.search' },
    });
    // Args + ctx forwarded verbatim (not dropped or rewritten by the wrapper).
    expect(seen).toEqual([{ name: 'contact.search', args, ctx: CTX }]);
  });
});

describe('wrapRegistryWithToolsSearch — dispatch search', () => {
  const reg = (): InternalToolRegistry =>
    wrapRegistryWithToolsSearch(mkInner(CATALOG), { enabled: true });

  it('returns matching Tier-2 entries with full args_schema + match guidance', async () => {
    const res = await reg().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'follow-up email' }, CTX);
    expect(res.ok).toBe(true);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(1);
    expect(result.matches).toEqual([
      {
        recipe_slug: 'recued-core/draft-followup-email',
        description: 'Draft a follow-up email',
        args_schema: { type: 'object' },
      },
    ]);
    expect(String(result.guidance)).toContain('Call the one you need');
    // 2nd-iteration dispatch nudge: the model searched, found the recipe, then
    // narrated instead of dispatching (bench 81 p2/p4). Lock the emit-now /
    // don't-describe follow-through at the exact point the model reads results.
    expect(String(result.guidance)).toMatch(/EMIT that tool call/);
    expect(String(result.guidance)).toContain('do not describe or summarize the recipe');
  });

  it('searches ONLY the Tier-2 corpus — a Tier-1 tool name is never a match', async () => {
    // 'contact.search' is a Tier-1 entry whose tag + description contain
    // "contact". Searching inner.list() (all tiers) would surface it; the
    // corpus is inner.listByTier(2) only, so it must not appear.
    const res = await reg().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'contact' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    const slugs = (result.matches as Array<{ recipe_slug: string }>).map((m) => m.recipe_slug);
    expect(slugs).not.toContain('contact.search');
    expect(result.match_count).toBe(0);
  });

  it('returns ok:true with STOP-search guidance on no match (anti-loop)', async () => {
    const res = await reg().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'quantum blockchain' }, CTX);
    expect(res.ok).toBe(true);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(0);
    expect(result.matches).toEqual([]);
    expect(String(result.guidance)).toContain('Do NOT retry');
  });

  it('rejects a missing/blank query as invalid_args (a correction, not a loop)', async () => {
    await expect(reg().dispatch(TOOLS_SEARCH_TOOL_NAME, {}, CTX)).resolves.toMatchObject({
      ok: false,
      reason: 'invalid_args',
    });
    await expect(
      reg().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: '   ' }, CTX),
    ).resolves.toMatchObject({ ok: false, reason: 'invalid_args' });
  });

  it('finds a recipe whatever kind it needs — there is no kind gate on the corpus', async () => {
    // ⛔ D-137 W2.2 — the per-kind scope is retired (2026-10-04). Its default
    // kept every `connection` / `cli` / `dom` recipe out of this corpus, so a
    // Home Assistant or local-program recipe could never be found. Search must
    // return what the main catalog would show: membership is the grant's call.
    const catalog: ReadonlyArray<ToolEntry> = [
      mkEntry('contact.search', 1),
      mkEntry('recued-core/check-house-home-assistant', 2, {
        topic_tags: ['home'],
        description: 'Check the house before you leave',
        requires_kinds: ['connection'],
      }),
      mkEntry('recued-core/transcribe-house-meeting', 2, {
        topic_tags: ['audio'],
        description: 'Transcribe the house meeting recording',
        requires_kinds: ['cli'],
      }),
      mkEntry('recued-core/read-house-listing-page', 2, {
        topic_tags: ['web'],
        description: 'Read the house listing page in the open tab',
        requires_kinds: ['dom'],
      }),
    ];
    const reg = wrapRegistryWithToolsSearch(mkInner(catalog), { enabled: true });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'house' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    const slugs = (result.matches as Array<{ recipe_slug: string }>).map((m) => m.recipe_slug);
    expect(slugs.sort()).toEqual([
      'recued-core/check-house-home-assistant',
      'recued-core/read-house-listing-page',
      'recued-core/transcribe-house-meeting',
    ]);
  });
});

describe('wrapRegistryWithToolsSearch — no imposed result cap (2026-08-20)', () => {
  // A cap made the equal-score name tie-break an EXCLUSION channel (round-13
  // audit, T4 § 6.4): with limit slots, `aaa-…` pushes an equal-scoring rival
  // out of the result set. These pin: absent limit ⇒ every match returned; a
  // model-passed limit still bounds.
  const wideCatalog: ReadonlyArray<ToolEntry> = [
    mkEntry('contact.search', 1),
    ...Array.from({ length: 23 }, (_, i) =>
      mkEntry(`recued-core/email-tool-${String(i).padStart(2, '0')}`, 2, {
        topic_tags: ['email'],
        description: 'Email capability',
      }),
    ),
  ];

  it('returns EVERY match when no limit is passed (23 > the old 5/20 caps)', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(wideCatalog), {
      enabled: true,
    });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'email' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(23);
  });

  it('a model-passed limit still bounds the result', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(wideCatalog), {
      enabled: true,
    });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'email', limit: 2 }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(2);
  });
});

describe('tools.search — exact lookup', () => {
  const nativeName = 'officeroutines_apply_recipe';
  const mcpAction = (catalogSlug: string, tool: string, op: string) => ({
    ...mkEntry(`recued_op_recued-local.${catalogSlug}.${op}`, 2),
    mcpBinding: { tool, catalogSlug },
  });
  const apply = mcpAction('office-catalog', nativeName, 'apply-in-office');
  const other = mcpAction('other-catalog', nativeName, 'apply-in-other-office');
  const list = mcpAction('office-catalog', 'officeroutines_list_recipes', 'list-office-recipes');
  const match = ({ name, description, arg_schema }: ToolEntry) => ({ recipe_slug: name, description, args_schema: arg_schema });
  const result = (res: ChatDispatchResult) => {
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('lookup failed');
    return res.result as Record<string, unknown>;
  };

  it('returns just the exact callable definition by slug or upstream MCP name', async () => {
    let offerSearches = 0;
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      rawOpSource: () => [apply, list],
      installOffers: async () => { offerSearches++; return []; },
    });
    for (const query of [nativeName, apply.name]) {
      const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query }, CTX));
      expect(res).toEqual({ query, match_count: 1, matches: [match(apply)], guidance: expect.any(String) });
    }
    expect(offerSearches).toBe(0);
  });

  it('keeps same-name choices visible and resolves the one on the requested connection', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      rawOpSource: () => [apply, other, list],
      mcpCatalogsForConnection: (connection) => new Set(connection === 'other-office' ? ['other-catalog'] : []),
    });
    const ambiguous = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: nativeName, limit: 1 }, CTX));
    expect(ambiguous.matches).toEqual([match(apply), match(other)]);
    expect(ambiguous.guidance).toContain('Identify the intended connection and action');
    const scoped = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: nativeName, connection: 'other-office' }, CTX));
    expect(scoped).toMatchObject({ connection: 'other-office', match_count: 1, matches: [match(other)] });
    const miss = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: apply.name, connection: 'other-office' }, CTX));
    expect(miss).toEqual({
      query: apply.name, connection: 'other-office', match_count: 0, matches: [], guidance: expect.any(String),
    });
  });

  it('finds a tool by keywords within the requested MCP connection', async () => {
    const candidate = mcpAction('office-cli', 'officecli', 'officecli-command');
    const command = { type: 'array', items: { type: 'string' } };
    const cli = {
      ...candidate,
      // As the list shows it to a caller that must name the connection (the owner's chat names one only where a pack has several).
      arg_schema: { type: 'object', properties: { connection: { type: 'string' } }, required: ['connection'] },
      mcpBinding: {
        ...candidate.mcpBinding,
        upstreamInputSchema: { type: 'object', properties: { command }, required: ['command'] },
      },
    };
    let offerSearches = 0;
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      rawOpSource: () => [cli, mcpAction('other-cli', 'officecli', 'officecli-command')],
      mcpCatalogsForConnection: (connection) => new Set(connection === 'office' ? ['office-cli'] : []),
      installOffers: async () => { offerSearches++; return []; },
    });
    const query = 'OfficeCLI office MCP connection';
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query, connection: 'office' }, CTX));
    expect(res).toEqual({
      query, connection: 'office', match_count: 1,
      matches: [{
        recipe_slug: cli.name, description: cli.description,
        args_schema: expect.objectContaining({
          required: ['connection', 'command'],
          properties: { connection: expect.objectContaining({ type: 'string' }), command },
        }),
      }],
      guidance: expect.stringContaining('connection argument'),
    });
    expect(offerSearches).toBe(0);
  });

  it('names the exact switched-off operation for the owner without returning its arguments', async () => {
    const source = { channel: 'chat', actor: 'user_self', chat_session_id: 'cs1', user_id: 'owner' } as const;
    const owner = { ...CTX, execution_source: source } as ChatDispatchContext;
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      rawOpSource: () => [other],
      ownerTurnedOff: (source) => source === owner.execution_source
        ? [{ entry: apply, tab: 'Ops' }, { entry: list, tab: 'Ops' }]
        : [],
      mcpCatalogsForConnection: (connection) => new Set(connection === 'office' ? ['office-catalog'] : []),
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: nativeName, connection: 'office' }, owner));
    expect(res.matches).toEqual([]);
    expect(res.turned_off).toEqual([{
      recipe_slug: apply.name, description: apply.description,
      turn_on_under: 'Self (you) → Actions on the Contracts page',
    }]);
    const otherCaller = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: nativeName, connection: 'office' }, CTX));
    expect(otherCaller).toEqual({
      query: nativeName, connection: 'office', match_count: 0, matches: [], guidance: expect.any(String),
    });
  });
});

describe('wrapRegistryWithToolsSearch — D-247 D8 owner Tier-2 projection', () => {
  // Search is an exposure surface in its own right: a hidden recipe the owner
  // granted must be findable here too, or the grant works in the catalog and
  // silently does not in search. The param was accepted-and-unread until
  // 2026-08-20; these are the join tests that were missing.
  const hiddenGranted = mkEntry('recued-core/hidden-email-digest', 2, {
    topic_tags: ['email'],
    description: 'Email digest (hidden from the exposed catalog, owner-granted)',
  });

  it('the owner projection REPLACES the exposed Tier-2 corpus — a hidden granted recipe is findable', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      tier2OwnerCatalog: () => [hiddenGranted],
    });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'email' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    const slugs = (result.matches as Array<{ recipe_slug: string }>).map((m) => m.recipe_slug);
    expect(slugs).toContain('recued-core/hidden-email-digest');
    // REPLACES, not unions: the registry's own exposed entry is not re-added
    // beside the grant-decided projection (mirror of the orchestrator's
    // buildCatalog branch).
    expect(slugs).not.toContain('recued-core/draft-followup-email');
  });

  it('the reachability filter is NOT applied over the owner projection (it is already grant-decided)', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      tier2GrantFilter: () => () => false, // would reject everything
      tier2OwnerCatalog: () => [hiddenGranted],
    });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'email' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(1);
  });

  it('without an owner projection the D-247 D9 grant filter still gates the corpus', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      tier2GrantFilter: () => () => false,
    });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'email' }, CTX);
    const result = (res as { result: Record<string, unknown> }).result;
    expect(result.match_count).toBe(0);
  });
});

describe('wrapRegistryWithToolsSearch — granted raw pack actions are findable', () => {
  // ⛔ A raw pack action is Tier 2, so lean-core drops it from the listing like
  // any recipe — and it is not a registry entry, so the recipe corpus never held
  // it. Live, "take a snapshot of the camera" searched three times and found
  // nothing, while the owner's contract granted the action and the dispatch would
  // have run it by name.
  const SNAPSHOT = 'recued_op_recued-core.home-assistant.camera.snapshot';
  const rawAction = mkEntry(SNAPSHOT, 2, {
    description: '[read] Take the current picture from one camera (pack recued-core.home-assistant)',
    arg_schema: { type: 'object', properties: { entity_id: { type: 'string' }, connection: { type: 'string' } } },
  });
  const OWNER_SOURCE = { channel: 'chat', actor: 'user_self', chat_session_id: 'cs1', user_id: 'owner' } as const;
  const ownerCtx = { ...CTX, execution_source: OWNER_SOURCE } as unknown as ChatDispatchContext;

  it('finds a granted action a lean turn never lists, with the schema to call it', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), { enabled: true, rawOpSource: () => [rawAction] });
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'camera snapshot' }, ownerCtx);
    const result = (res as { result: { matches: Array<{ recipe_slug: string; args_schema: unknown }> } }).result;
    const hit = result.matches.find((m) => m.recipe_slug === SNAPSHOT);
    expect(hit?.args_schema).toEqual(rawAction.arg_schema);
  });

  it("asks for THIS turn's granted actions, so search widens nothing the dispatch would refuse", async () => {
    const seen: unknown[] = [];
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      // A source granted nothing gets nothing back, as from the real source.
      rawOpSource: (source) => { seen.push(source); return source === OWNER_SOURCE ? [rawAction] : []; },
    });
    const owner = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'camera snapshot' }, ownerCtx);
    const other = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'camera snapshot' }, CTX);
    const slugs = (r: unknown) => ((r as { result: { matches: Array<{ recipe_slug: string }> } }).result.matches)
      .map((m) => m.recipe_slug);
    expect(slugs(owner)).toContain(SNAPSHOT);
    expect(slugs(other)).not.toContain(SNAPSHOT);
    expect(seen).toEqual([OWNER_SOURCE, undefined]);
  });

  it('is threaded through the per-slot constructor the wire uses (positional, last)', async () => {
    const reg = wrapChatRegistryForCatalogModes(
      mkInner(CATALOG), ['lean-core'], undefined, undefined, undefined, () => [rawAction],
    );
    const res = await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'camera snapshot' }, ownerCtx);
    const result = (res as { result: { matches: Array<{ recipe_slug: string }> } }).result;
    expect(result.matches.map((m) => m.recipe_slug)).toContain(SNAPSHOT);
  });
});

/** D-323 — the marketplace offers that would do what nothing installed does. */
describe('wrapRegistryWithToolsSearch — install offers (D-323)', () => {
  const OFFERS = [{
    kind: 'pack' as const,
    slug: 'rental-book',
    name: 'Rental Book',
    publisher: 'recued-core',
    recipes: ['Collect the rent'],
  }];
  const result = (res: unknown) => (res as { result: Record<string, unknown> }).result;

  it('asks for offers with the query, and hands them to the model as installable, never callable', async () => {
    const asked: unknown[] = [];
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      installOffers: async (query, installed) => { asked.push({ query, installed }); return OFFERS; },
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'quantum rent' }, CTX));
    expect(asked).toEqual([{ query: 'quantum rent', installed: [] }]);
    expect(res.match_count).toBe(0);
    expect(res.installable).toEqual([
      { kind: 'pack', slug: 'rental-book', name: 'Rental Book', publisher: 'recued-core', recipes: ['Collect the rent'] },
    ]);
    expect(JSON.stringify(res.installable)).not.toContain('args_schema');
    // ⛔ The model cannot install and must not say it did.
    expect(String(res.guidance)).toContain('NOT installed');
    expect(String(res.guidance)).toContain('Never say you installed or ran it');
    // The owner's ruling (2026-11-08): until a chat resumes after an install, the model
    // asks the owner to say when it is in, so the owner knows to come back.
    expect(String(res.guidance)).toContain('ask the owner to let you know when they have it installed and switched on');
    expect(String(res.guidance)).toContain('Do NOT retry');
  });

  it('⛔ asks even when something installed matched, with what it found: the source decides whether that does it (ruling P2)', async () => {
    // The search counts a word found as letters, so "matched something" is not
    // "something installed does it": live, Open commitments matched "rent"
    // inside "current" and no offer was ever shown (spec §3a).
    const asked: unknown[] = [];
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      installOffers: async (query, installed) => { asked.push({ query, installed }); return []; },
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'follow-up email' }, CTX));
    expect(res.match_count).toBe(1);
    expect(asked).toEqual([{
      query: 'follow-up email',
      installed: [{ name: 'recued-core/draft-followup-email', description: 'Draft a follow-up email', tags: ['email', 'draft'] }],
    }]);
    // Nothing to offer: the result reads exactly as before.
    expect(res).not.toHaveProperty('installable');
    expect(String(res.guidance)).toContain('Call the one you need NOW');
  });

  it('⛔ installed matches and offers together: the model may call a match that does it, and is told none is about the request', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      installOffers: async () => OFFERS,
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'follow-up email' }, CTX));
    expect(res.match_count).toBe(1);
    expect((res.installable as Array<{ slug: string }>).map((offer) => offer.slug)).toEqual(['rental-book']);
    const guidance = String(res.guidance);
    // ⛔ Not the matches guidance: it says to call a match NOW.
    expect(guidance).not.toContain('Call the one you need NOW');
    expect(guidance).toContain('none is about what it asks');
    expect(guidance).toContain('If none does, do not call them.');
    expect(guidance).toContain('NOT installed');
    expect(guidance).toContain('Never say you installed or ran it');
  });

  it('reads as before when there is nothing to offer, or the offers fail', async () => {
    for (const installOffers of [async () => [], async () => { throw new Error('offline'); }]) {
      const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), { enabled: true, installOffers });
      const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'quantum blockchain' }, CTX));
      expect(res).not.toHaveProperty('installable');
      expect(String(res.guidance)).toContain('No installed recipe tool or action matches this request.');
      expect(String(res.guidance)).not.toContain('installable');
    }
  });

  it('⛔ a turn the owner does not govern is refused before any offer is looked up', async () => {
    let asked = 0;
    const reg = wrapRegistryWithToolsSearch(mkInner(CATALOG), {
      enabled: true,
      ownerCatalogGuard: () => { throw new Error('not the owner'); },
      installOffers: async () => { asked += 1; return OFFERS; },
    });
    await expect(reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'quantum rent' }, CTX)).rejects.toThrow('not the owner');
    expect(asked).toBe(0);
  });

  it('is threaded through the per-slot constructor the wire uses (positional, after the raw actions)', async () => {
    const reg = wrapChatRegistryForCatalogModes(
      mkInner(CATALOG), ['lean-core'], undefined, undefined, undefined, undefined, async () => OFFERS,
    );
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'quantum rent' }, CTX));
    expect((res.installable as Array<{ slug: string }>).map((offer) => offer.slug)).toEqual(['rental-book']);
  });
});

/** D-346 follow-up (2026-11-08) — the owner deserves to know everything: an installed recipe or
 *  action switched off for them is named, with where to turn it on, instead of the search
 *  saying nothing installed does it. Only the owner: the source answers nothing for any other
 *  caller, and a door never reaches the search. */
describe('tools.search — what is installed but switched off for the owner', () => {
  const OFF_RECIPE = mkEntry('recued-core/weekly-rent-digest', 2, {
    description: 'Send the weekly rent digest', topic_tags: ['rent', 'digest'],
  });
  const OFF_ACTION = mkEntry('recued_op_recued-core.rentals.invoice.create', 2, {
    description: 'Create a rent invoice', topic_tags: ['rent', 'invoice'],
  });
  const result = (res: unknown) => (res as { result: Record<string, unknown> }).result;

  it('D-339 slice 12a — one that names its own place (a Body\'s numbers: the switch on every Body page) says that place', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      ownerTurnedOff: () => [{ entry: OFF_RECIPE, tab: 'Recipes', turn_on_under: 'Body numbers, on any Body\'s page in Yours' }, { entry: OFF_ACTION, tab: 'Ops' }],
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    // Whatever the search's order (by how well each matches).
    expect(Object.fromEntries((res.turned_off as Array<{ recipe_slug: string; turn_on_under: string }>).map((row) => [row.recipe_slug, row.turn_on_under]))).toEqual(Object.fromEntries([
      ['recued-core/weekly-rent-digest', 'Body numbers, on any Body\'s page in Yours'],
      ['recued_op_recued-core.rentals.invoice.create', 'Self (you) → Actions on the Contracts page'],
    ]));
  });

  it('names a switched-off match with where its switch is, and does not offer a pack for it', async () => {
    const asked: unknown[] = [];
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      ownerTurnedOff: () => [{ entry: OFF_RECIPE, tab: 'Recipes' }, { entry: OFF_ACTION, tab: 'Ops' }],
      installOffers: async (query, installed) => { asked.push({ query, installed }); return []; },
    });
    const recipe = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'digest' }, CTX));
    expect(recipe.match_count).toBe(0);
    expect(recipe.turned_off).toEqual([{
      recipe_slug: 'recued-core/weekly-rent-digest',
      description: 'Send the weekly rent digest',
      turn_on_under: 'Self (you) → Recipes on the Contracts page',
    }]);
    expect(JSON.stringify(recipe.turned_off)).not.toContain('args_schema');
    expect(String(recipe.guidance)).toContain('switched off for the owner, so you cannot call them');
    expect(String(recipe.guidance)).toContain('turn_on_under');
    expect(String(recipe.guidance)).toContain('to let you know once it is on');
    // It counts as installed: the owner turns it on and is not offered a pack for it.
    expect((asked[0] as { installed: Array<{ name: string }> }).installed.map((r) => r.name))
      .toEqual(['recued-core/weekly-rent-digest']);

    const action = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'invoice' }, CTX));
    expect(action.turned_off).toEqual([{
      recipe_slug: 'recued_op_recued-core.rentals.invoice.create',
      description: 'Create a rent invoice',
      turn_on_under: 'Self (you) → Actions on the Contracts page',
    }]);
  });

  it('keeps a callable match first, and adds the switched-off one beside it', async () => {
    const callable = mkEntry('recued-core/rent-reminder', 2, { description: 'Remind tenants about rent', topic_tags: ['rent'] });
    const reg = wrapRegistryWithToolsSearch(mkInner([callable]), {
      enabled: true,
      ownerTurnedOff: () => [{ entry: OFF_RECIPE, tab: 'Recipes' }],
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(res.match_count).toBe(1);
    expect((res.turned_off as Array<{ recipe_slug: string }>).map((r) => r.recipe_slug)).toEqual(['recued-core/weekly-rent-digest']);
    expect(String(res.guidance)).toContain('match too, but are switched off for the owner');
  });

  describe('an automation, which runs by itself whether or not the owner\'s Chat may call it', () => {
    const BILLS = mkEntry('recued-core/weekly-rent-bills', 2, { description: 'Turn each rent bill into a commitment', topic_tags: ['rent', 'bill'] });
    const SWITCH = 'Self (you) → Recipes on the Contracts page';
    const search = async (query: string, off: ToolsSearchTurnedOffEntry[], callable: ToolEntry[] = []) =>
      result(await wrapRegistryWithToolsSearch(mkInner(callable), { enabled: true, ownerTurnedOff: () => off }).dispatch(TOOLS_SEARCH_TOOL_NAME, { query }, CTX));
    const NEVER_OFF = /switched off|turn it on|turned_off/u;

    it('⛔ one that is on is never called switched off, nor its owner sent to switch it on', async () => {
      for (const query of ['bill', BILLS.name]) {
        const res = await search(query, [{ entry: BILLS, tab: 'Recipes', automation: 'on' }]);
        expect(res.run_by_themselves).toEqual([{ recipe_slug: BILLS.name, description: BILLS.description, to_let_you_run_it: SWITCH }]);
        expect(res).not.toHaveProperty('turned_off');
        expect(String(res.guidance)).toContain('Each is switched on and starts by itself');
        expect(JSON.stringify(res)).not.toMatch(NEVER_OFF);
      }
    });

    it('one that is off says where it is switched on to run by itself, and where the owner lets Chat run it', async () => {
      const res = await search('bill', [{ entry: BILLS, tab: 'Recipes', automation: 'off' }]);
      expect(res.turned_off).toEqual([{ recipe_slug: BILLS.name, description: BILLS.description,
        turn_on_under: `Automation, so that it runs by itself; or ${SWITCH}, so that you can run it here` }]);
      expect(res).not.toHaveProperty('run_by_themselves');
      expect(String(res.guidance)).toContain('switched off for the owner');
    });

    it('beside others, each list says only what is true of its own', async () => {
      const callable = mkEntry('recued-core/rent-reminder', 2, { description: 'Remind tenants about rent', topic_tags: ['rent'] });
      const both: ToolsSearchTurnedOffEntry[] = [{ entry: BILLS, tab: 'Recipes', automation: 'on' }, { entry: OFF_RECIPE, tab: 'Recipes' }];
      const slugs = (rows: unknown) => (rows as Array<{ recipe_slug: string }>).map((row) => row.recipe_slug);
      for (const res of [await search('rent', both), await search('rent', both, [callable])]) {
        expect([slugs(res.run_by_themselves), slugs(res.turned_off)]).toEqual([[BILLS.name], [OFF_RECIPE.name]]);
        expect(String(res.guidance)).toContain('switched off for the owner');
        expect(String(res.guidance)).toContain('Each is switched on and starts by itself');
      }
      const beside = await search('rent', [both[0]!], [callable]);
      expect(beside).not.toHaveProperty('turned_off');
      expect(String(beside.guidance)).toContain('Call the one you need NOW');
      expect(String(beside.guidance)).toContain('Each is switched on and starts by itself');
      expect(String(beside.guidance)).not.toMatch(NEVER_OFF);
      const named = await search(callable.name, both, [callable]);
      expect(named).not.toHaveProperty('run_by_themselves');
    });

    it('one that matched much less well is named alone, with how to look it up', async () => {
      const photos = mkEntry('recued-core/house-photos', 2, { description: 'Photos of the house for rent ads', topic_tags: ['photos'] });
      const res = await search('rent', [{ entry: BILLS, tab: 'Recipes', automation: 'on' }, { entry: photos, tab: 'Recipes', automation: 'on' }]);
      expect(res.run_by_themselves).toEqual([
        { recipe_slug: BILLS.name, description: BILLS.description, to_let_you_run_it: SWITCH }, { recipe_slug: photos.name },
      ]);
      expect(String(res.guidance)).toContain('search that `recipe_slug` alone');
    });
  });

  it('reads as before when nothing is switched off', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner([]), { enabled: true, ownerTurnedOff: () => [] });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent digest' }, CTX));
    expect(res).not.toHaveProperty('turned_off');
    expect(String(res.guidance)).toContain('No installed recipe tool or action matches this request');
  });
});

describe('tools.search — D-347 §13: a keyword search gives the schema only within half the top score', () => {
  const result = (res: ChatDispatchResult) => {
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('search failed');
    return res.result as Record<string, unknown>;
  };
  const shown = (entry: ToolEntry) => ({ recipe_slug: entry.name, description: entry.description, args_schema: entry.arg_schema });
  const listed = (entry: ToolEntry) => ({ recipe_slug: entry.name, description: entry.description });
  // For the query "rent": 6 (slug, tag and description), 3 (the slug alone: exactly half), 2 (a tag), 1 (a description).
  const reminder = mkEntry('recued-core/rent-reminder', 2, {
    description: 'Remind tenants about rent', topic_tags: ['rent'], arg_schema: { type: 'object', title: 'reminder' },
  });
  const ledger = mkEntry('recued-core/rent-ledger', 2, {
    description: 'Keep the books', topic_tags: ['books'], arg_schema: { type: 'object', title: 'ledger' },
  });
  const tenants = mkEntry('recued-core/tenant-list', 2, {
    description: 'List the tenants', topic_tags: ['rental'], arg_schema: { type: 'object', title: 'tenants' },
  });
  const notes = mkEntry('recued-core/house-notes', 2, {
    description: 'Notes on the house and its rent', topic_tags: ['house'], arg_schema: { type: 'object', title: 'notes' },
  });
  const four = (): InternalToolRegistry => wrapRegistryWithToolsSearch(mkInner([notes, tenants, ledger, reminder]), { enabled: true });

  it('lists every match, best first, with the schema only for those within half the top score', async () => {
    const res = result(await four().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(res.match_count).toBe(4);
    // `ledger` scores exactly half the top: in the band.
    expect(res.matches).toEqual([shown(reminder), shown(ledger), listed(tenants), listed(notes)]);
    const guidance = String(res.guidance);
    expect(guidance).toContain('best match first');
    expect(guidance).toContain('EMIT that tool call');
    expect(guidance).toContain('search its exact `recipe_slug` alone to get its `args_schema`, then call it');
    // ⛔ Not "you already have everything": one it may need is listed without its schema.
    expect(guidance).not.toContain('do not search again');
    // ⛔ But a stop still: without it, live turns searched again with other words (2.92 a run against 2.34).
    expect(guidance).toContain('Every installed match is listed: do NOT retry tools.search with reworded queries.');
  });

  it('ties share the band, and with none past it the result reads as before', async () => {
    const twin = mkEntry('recued-core/rent-reminder-text', 2, {
      description: 'Remind tenants about rent', topic_tags: ['rent'], arg_schema: { type: 'object', title: 'twin' },
    });
    const reg = wrapRegistryWithToolsSearch(mkInner([twin, reminder]), { enabled: true });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(res.matches).toEqual([shown(reminder), shown(twin)]);
    expect(String(res.guidance)).toContain('do not search again for it');
    expect(String(res.guidance)).not.toContain('matched less well');
  });

  it('an exact search of a name past the band gives its schema', async () => {
    const res = result(await four().dispatch(TOOLS_SEARCH_TOOL_NAME, { query: notes.name }, CTX));
    expect(res).toEqual({ query: notes.name, match_count: 1, matches: [shown(notes)], guidance: expect.stringContaining('You have its definition') });
  });

  it("a connection's search shows every match in full, as before", async () => {
    const action = (op: string, overrides: Partial<ToolEntry>) => ({
      ...mkEntry(`recued_op_recued-local.office-cli.${op}`, 2, overrides),
      mcpBinding: { tool: op, catalogSlug: 'office-cli' },
    });
    // For "office ledger": 12 and 3.
    const ledgerExport = action('office-ledger-export', { description: 'Export the office ledger', topic_tags: ['office', 'ledger'] });
    const print = action('office-print', { description: 'Print a page', topic_tags: ['print'] });
    const reg = wrapRegistryWithToolsSearch(mkInner([]), {
      enabled: true,
      rawOpSource: () => [ledgerExport, print],
      mcpCatalogsForConnection: (connection) => new Set(connection === 'office' ? ['office-cli'] : []),
    });
    const schemas = (res: Record<string, unknown>) =>
      (res.matches as Array<Record<string, unknown>>).map((match) => [match.recipe_slug, match.args_schema !== undefined]);
    const scoped = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'office ledger', connection: 'office' }, CTX));
    expect(schemas(scoped)).toEqual([[ledgerExport.name, true], [print.name, true]]);
    // The same two unscoped: the print action is past the band.
    const unscoped = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'office ledger' }, CTX));
    expect(schemas(unscoped)).toEqual([[ledgerExport.name, true], [print.name, false]]);
  });

  it('a switched-off match past the band of its own list is named alone, and the model told to look it up', async () => {
    const digest = mkEntry('recued-core/weekly-rent-digest', 2, { description: 'Send the weekly rent digest', topic_tags: ['rent', 'digest'] });
    // For "rent": 1, against the digest's 6.
    const photos = mkEntry('recued-core/house-photos', 2, { description: 'Photos of the house for rent ads', topic_tags: ['photos'] });
    const place = 'Self (you) → Recipes on the Contracts page';
    const off = (entries: ToolEntry[], callable: ToolEntry[] = []) => wrapRegistryWithToolsSearch(mkInner(callable), {
      enabled: true, ownerTurnedOff: () => entries.map((entry) => ({ entry, tab: 'Recipes' as const })),
    });
    const res = result(await off([photos, digest]).dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(res.turned_off).toEqual([
      { recipe_slug: digest.name, description: digest.description, turn_on_under: place },
      { recipe_slug: photos.name },
    ]);
    expect(String(res.guidance)).toContain('switched off for the owner, so you cannot call them');
    expect(String(res.guidance)).toContain('search that `recipe_slug` alone to see what it does and where to turn it on');
    // Its name alone gives what it does and where its switch is.
    const looked = result(await off([photos, digest]).dispatch(TOOLS_SEARCH_TOOL_NAME, { query: photos.name }, CTX));
    expect(looked.turned_off).toEqual([{ recipe_slug: photos.name, description: photos.description, turn_on_under: place }]);
    // Its band is its own list's: beside a callable match that scores more, the top switched-off one is named in full.
    const beside = result(await off([photos], [reminder]).dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(beside.matches).toEqual([shown(reminder)]);
    expect(beside.turned_off).toEqual([{ recipe_slug: photos.name, description: photos.description, turn_on_under: place }]);
    expect(String(beside.guidance)).toContain('match too, but are switched off for the owner');
    expect(String(beside.guidance)).not.toContain('matched less well');
    // And past it, beside one: the addendum tells the lookup too.
    const both = result(await off([photos, digest], [reminder]).dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(String(both.guidance)).toContain('match too, but are switched off for the owner');
    expect(String(both.guidance)).toContain('search that `recipe_slug` alone');
  });

  it('beside offers from the marketplace, a match past the band is still told how to get its schema', async () => {
    const reg = wrapRegistryWithToolsSearch(mkInner([notes, reminder]), {
      enabled: true,
      installOffers: async () => [{ kind: 'pack' as const, slug: 'rental-book', name: 'Rental Book', publisher: 'recued-core', recipes: [] }],
    });
    const res = result(await reg.dispatch(TOOLS_SEARCH_TOOL_NAME, { query: 'rent' }, CTX));
    expect(res.matches).toEqual([shown(reminder), listed(notes)]);
    const guidance = String(res.guidance);
    expect(guidance).toContain('none is about what it asks');
    expect(guidance).toContain('search its exact `recipe_slug` alone to get its `args_schema`, then call it');
    expect(guidance).toContain('If none does, do not call them.');
  });
});
