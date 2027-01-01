/** Lever-2 (2026-07-02) — `tools.search`, the index-mode catalog-recall
 *  meta-tool, injected as a CHAT-ONLY synthetic Tier-1 tool.
 *
 *  Index mode (slice 1) ships the Tier-2 recipe catalog as slug + one-line
 *  summary only — the arg schemas are withheld to shrink the cacheable
 *  prefix. `tools.search` lets the model recover the full, invocable
 *  definitions on demand: query → top-K exposed Tier-2 entries WITH their
 *  `args_schema`.
 *
 *  Why a chat-registry wrapper rather than a closed-list `Tier1ToolName`
 *  (the same shape as `wrapRegistryWithEnrichmentTopicTools`): a closed-list
 *  tool is dispatchable on EVERY registry surface (the MCP wire, the door
 *  grant catalog, full-mode chat), and merely hiding it from a `list()`
 *  projection does not stop dispatch-by-name. Injecting it into ONLY the
 *  chat registry view, ONLY when index mode is enabled, makes it:
 *    - absent from the raw registry the MCP wire + door grant catalog read
 *      (never MCP-callable, never grantable — no per-token-grant bypass);
 *    - completely inert in full mode / when the knob is off — the wrapper
 *      returns `inner` untouched, so a stray call resolves `unknown_tool`
 *      exactly as before this slice;
 *    - grant honest — the dispatch closure narrows the search corpus to the
 *      Tier-2 set the turn's grant admits (D-247), the same set the main
 *      catalog shows, so search can never surface a recipe the catalog would
 *      not. (The per-kind scope it also applied is retired — D-137 W2.2.)
 *
 *  It stays read-only (classification `'read'`, no risk tier, no vault, no
 *  writes) so dispatch bypasses the plan-approval gate like the other
 *  `*.search` primitives. */

import {
  goalWakeOf,
  type ChatDispatchContext,
  type ChatDispatchResult,
  type ExecutionSource,
  type InstallOffer,
  type InternalToolRegistry,
  type ScoredSearchable,
  type ToolEntry,
  type ToolTier,
} from '@recued/contracts';
import { searchToolCatalogScored } from '@recued/recipes';
import {
  anyCatalogModeUsesToolsSearch,
  catalogModeUsesToolsSearch,
  type ChatCatalogDeliveryMode,
} from './chat-orchestrator.js';
import {
  DOC_MATCHES_GUIDANCE,
  searchDocIndex,
} from './chat-doc-search.js';
import { TOOLS_SEARCH_TOOL_NAME } from './chat-tools-search-name.js';
import type { InstalledMatchText } from './install-offers/match.js';
import { rawOpEntryForGoal, rawOpLookupInputSchema, type RawOpToolEntry } from './raw-op-tool-catalog.js';
import { forwardedRegistryHooks } from './registry-forwarding.js';

/** D-323 — the marketplace offers for one search: its query, and what it found
 *  installed. The source decides whether something installed already does it. */
export type ToolsSearchInstallOffers = (
  query: string,
  installed: ReadonlyArray<InstalledMatchText>,
  /** D-405 slice 8 — the search's call: an offer its conversation already carried is not made again. */
  ctx?: ChatDispatchContext,
) => Promise<ReadonlyArray<InstallOffer>>;

// Re-exported so existing importers (`chat-tool-handlers.ts`, tests) resolve it
// unchanged; the canonical declaration is the leaf `chat-tools-search-name.ts`
// (imported by `chat-orchestrator.ts`'s per-turn presentation drop, cycle-free).
export { TOOLS_SEARCH_TOOL_NAME };

/** No imposed result cap (owner decision, 2026-08-20). A cap turned the
 *  equal-score name tie-break in `searchToolCatalog` into an EXCLUSION
 *  channel: with `limit` slots, a publisher who names a recipe `aaa-…` can
 *  push an equal-scoring rival out of the result set entirely (round-13
 *  audit, T4 § 6.4). Uncapped, ties still order the list but nothing is
 *  hidden. The model may still bound the count itself via `limit`. */

/** 2026-12-19 (D-347 §13; the owner: "yes to both") — a keyword search lists every match, best first, and gives the
 *  `args_schema` only to one scoring at least this share of the top match's score; one past it is listed by name and
 *  description, and an exact search of its name gives the schema. A switched-off match past the band of its own list
 *  is named alone. By score, never by place: ties share the band, so no name pushes a rival out of it (the ruling
 *  above), and nothing is hidden. Measured on 48 searches of a 400-tool install: the result's median 28,074 characters
 *  to 11,881 (p90 56,128 to 25,885), the recipe wanted in the band in 44 of the 47 that found it; a model run 96 times
 *  an arm on them called it in 32 runs and 37 (2 after a lookup), median 68,081 prompt tokens a run to 58,787. Live, in
 *  Recued's own chat turn (48 requests, each on an install of 124 callable and 276 switched off): the recipe wanted
 *  called in 29 of 48, as in both runs before; as many main calls; prompt tokens 12 to 17% fewer. */
export const TOOLS_SEARCH_SCHEMA_BAND = 0.5;

/** The synthetic Tier-1 catalog entry. Hand-built (not a closed-list
 *  `Tier1ToolName`) because this tool is chat-index-mode-only. */
export const TOOLS_SEARCH_TOOL_ENTRY: ToolEntry = {
  name: TOOLS_SEARCH_TOOL_NAME,
  tier: 1,
  description:
    "Find installed recipe tools and pack actions. For a known tool, use its exact recipe_slug or native MCP tool name alone as query. Use connection to scope the search to an enrolled MCP connection. Recipe tools and actions that \"available_tools\" does not fully show — listed with only a one-line summary and no argument schema (index mode), or not listed at all (lean-core mode) — are also found by a short `query` of KEYWORDS describing the capability — the nouns and verbs that name it, not the user's sentence (\"follow-up email draft\", \"summarize PDF\", \"overdue invoices\", \"buildings properties\"). Call the matching tool directly by `recipe_slug` using its `args_schema` (pass `limit` to bound keyword matches). The always-listed core tools (contact / mail / calendar / memory / enrichment / deal / account / work search + read, recipe.run) are ALREADY fully defined — never search for those. Keyword search without a connection ALSO searches the documentation for THIS server and returns any matching sections as `doc_matches` — use it for \"how does X work\" / \"where do I set X up\" questions, which nothing in your own knowledge can answer about this product — but still search it by KEYWORDS (\"connection enrol\", \"pack version pin\"), not by typing the question in. If a search returns no match at all, do NOT retry with reworded queries: satisfy the request with the core tools, or tell the user that no matching recipe or action is installed and the documentation does not cover it.",
  arg_schema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description:
          'Exact recipe_slug or native MCP tool name, or short keywords describing the capability you need.',
      },
      connection: {
        type: 'string',
        description: 'Optional enrolled MCP connection name to scope an exact or keyword search.',
      },
      limit: {
        type: 'number',
        description: 'Optional bound on keyword matches. Default: all matches.',
      },
    },
    required: ['query'],
  },
  topic_tags: ['tool', 'recipe', 'catalog', 'capability', 'find', 'lookup'],
  classification: 'read',
  concurrency_safe: true,
};

// The matches-guidance rides on every non-empty tools.search result — the copy
// the model reads at the exact moment it decides to dispatch or narrate. The
// discovery bench (2026-07-03, second iteration) caught the model searching,
// finding the recipe, then ANSWERING IN PROSE instead of dispatching it (81
// p2/p4). So this nails the follow-through: emit the call NOW, do not describe
// the found recipe to the user instead.
const TOOLS_SEARCH_MATCHES_GUIDANCE =
  'These are invocable tool definitions. Call the one you need NOW by its `recipe_slug` with args matching its `args_schema` — EMIT that tool call; do not describe or summarize the recipe to the user instead of running it. You already have everything required; do not search again for it.';
/** D-347 §13 — told when a match is listed without its schema (`TOOLS_SEARCH_SCHEMA_BAND`). The banded result's
 *  guidance as measured, whose matches guidance's "do not search again" would contradict the lookup, and the last
 *  sentence the live check showed it needs: without a stop, live turns searched again with other words, 2.92 times a
 *  run against 2.34, in 6.35 main calls against 5.74, and sent more prompt in all than before the band; with it, 2.04
 *  and 5.77. */
const TOOLS_SEARCH_BAND_LOOKUP =
  ' One listed without an `args_schema` matched less well: if it is the one you need, search its exact `recipe_slug` '
  + 'alone to get its `args_schema`, then call it.';
const TOOLS_SEARCH_BANDED_MATCHES_GUIDANCE =
  'These are invocable tools, best match first. Call the one you need NOW by its `recipe_slug` with args matching its '
  + '`args_schema` — EMIT that tool call; do not describe or summarize the recipe to the user instead of running it.'
  + TOOLS_SEARCH_BAND_LOOKUP + ' Every installed match is listed: do NOT retry tools.search with reworded queries.';
/** D-347 §13 — told when a switched-off match past its band is named alone. */
const TOOLS_SEARCH_TURNED_OFF_LOOKUP =
  ' One named by its `recipe_slug` alone matched less well: if it could be the one that fits, search that '
  + '`recipe_slug` alone to see what it does and where to turn it on.';
const TOOLS_SEARCH_EXACT_GUIDANCE =
  'Call this tool by its recipe_slug with args matching args_schema. You have its definition.';
const TOOLS_SEARCH_EXACT_AMBIGUOUS_GUIDANCE =
  'Several actions share this exact tool name. Identify the intended connection and action before calling. Use the intended recipe_slug or ask if the target is unclear.';
/** No recipe does it, but the manual explains it. Deliberately does NOT repeat
 *  the "answer from your own knowledge" clause: the model has no prior
 *  knowledge of this product, so improvising here is how a plausible, wrong set
 *  of menu steps gets stated with confidence. */
const TOOLS_SEARCH_DOCS_ONLY_GUIDANCE =
  'No installed recipe tool or action matches this request, but the documentation below '
  + 'covers it. Answer from those sections and cite the `url`. Do NOT retry '
  + 'tools.search with reworded queries, and do NOT describe menus, settings or '
  + 'steps that the sections do not actually mention.';

// Exported for the qualification bench, which answers a search with it.
export const TOOLS_SEARCH_NO_MATCH_GUIDANCE =
  'No installed recipe tool or action matches this request. Do NOT retry tools.search with reworded queries. Handle it with the core tools already listed, answer the user from your own knowledge, or tell the user that no matching recipe or action is installed.';

/** D-419 slice 3 — told a goal's own turn when nothing it may use matches: nobody is there to install or to turn on what
 *  would. ⚠ Model-facing: internal design notes. */
export const TOOLS_SEARCH_GOAL_NO_MATCH_GUIDANCE =
  'Nothing this goal may use does that. Do NOT search again with other words: go on without it, or leave it to the user as a task.';

/** D-323 — nothing installed matches, and the marketplace has something that
 *  would. ⛔ THE MODEL CANNOT INSTALL AND MUST NOT SAY IT DID. The offers are
 *  shown to the owner as links under the answer (ruling P3), and installing is
 *  the owner's, through the consent dialog; the model's part is to say which
 *  one fits and what it would do. A model that "helpfully" claims it set
 *  something up is the failure this copy exists to prevent.
 *
 *  The owner's ruling (2026-11-08), until a chat can resume after an install (D-323 P6,
 *  not built): the model asks the owner to let it know when it is installed and switched
 *  on, so the owner knows to come back and say so. */
const TOOLS_SEARCH_INSTALLABLE_ADDENDUM =
  'The "installable" list names packs and recipes from the Recued marketplace that would do it. '
  + 'They are NOT installed: you cannot call them and you cannot install them. The owner sees each '
  + 'one as a link under your answer and installs it from there. In one or two sentences, name the '
  + 'one that fits the request and say what it would do, then ask the owner to let you know when '
  + 'they have it installed and switched on, so you can carry on. Never say you installed or ran '
  + 'it. If none fits, say that nothing installed does this.';
/** D-346 follow-up (2026-11-08) — something installed does it, but it is switched off for
 *  the owner (Self (you) → Recipes or Ops on the Contracts page). The owner asked that their
 *  own turns know everything: before, an installed recipe they had switched off was simply
 *  absent from the search, and the model told them nothing installed could do it. */
const turnedOffGuidance = (lookUp: boolean): string =>
  'No recipe or action you can call matches this request, but the installed ones in "turned_off" '
  + 'do. They are switched off for the owner, so you cannot call them. Name the one that fits, say '
  + 'what it would do, and tell the owner to turn it on where its "turn_on_under" says and to let you '
  + 'know once it is on, so you can carry on.' + (lookUp ? TOOLS_SEARCH_TURNED_OFF_LOOKUP : '')
  + ' Do NOT retry tools.search with reworded queries.';
/** An automation runs by itself, and the owner's Chat is not given it to call. Named as switched off, every answer about one
 *  told its owner that it was off and where to turn it on, while it ran. ⚠ Model-facing:
 *  internal design notes. */
const TOOLS_SEARCH_RUN_BY_THEMSELVES =
  ' The ones in "run_by_themselves" are automations of the owner\'s. Each is switched on and starts by itself, without '
  + 'you, as its description says: if the request is about what one of them does, say that it is on and does it. You '
  + 'cannot call them. Only if the owner wants you to run one yourself, tell them to allow that where its '
  + '"to_let_you_run_it" says.';
const runByThemselvesGuidance = (lookUp: boolean): string =>
  'No recipe or action you can call matches this request.' + TOOLS_SEARCH_RUN_BY_THEMSELVES
  + (lookUp ? TOOLS_SEARCH_TURNED_OFF_LOOKUP : '') + ' Do NOT retry tools.search with reworded queries.';
const TOOLS_SEARCH_TURNED_OFF_ADDENDUM =
  ' The installed ones in "turned_off" match too, but are switched off for the owner: if one fits '
  + 'better, name it and tell the owner to turn it on where its "turn_on_under" says and to let you '
  + 'know once it is on.';
const TOOLS_SEARCH_INSTALLABLE_GUIDANCE =
  'No installed recipe tool or action matches this request. ' + TOOLS_SEARCH_INSTALLABLE_ADDENDUM
  + ' Do NOT retry tools.search with reworded queries.';
/** D-323 — installed tools matched some of the request's words, but none is
 *  about what it asks, and the marketplace has something that is. ⛔ NOT the
 *  matches guidance: that one says to call a match NOW, and on a new server
 *  the match for "rent collection" was Open commitments. The model still may,
 *  when one of them does the job. */
const partialMatchesGuidance = (lookUp: boolean): string =>
  'These installed tools share words with the request, but none is about what it asks. If one of '
  + 'them does what the user asked, call it now by its `recipe_slug`.' + (lookUp ? TOOLS_SEARCH_BAND_LOOKUP : '')
  + ' If none does, do not call them. ' + TOOLS_SEARCH_INSTALLABLE_ADDENDUM
  + ' Do NOT retry tools.search with reworded queries.';

const resolveToolsSearchLimit = (raw: unknown): number => {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return Number.POSITIVE_INFINITY;
  const n = Math.floor(raw);
  return n <= 0 ? Number.POSITIVE_INFINITY : n;
};

const asObject = (raw: unknown): Record<string, unknown> | null => {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
};

export interface ToolsSearchWrapOptions {
  /** True in index mode. False → the wrapper returns `inner` untouched, so
   *  tools.search is absent everywhere and resolves `unknown_tool`. */
  enabled: boolean;
  /** D-247 D9 — Tier-2 reachability for the turn's source. */
  tier2GrantFilter?: (source?: ExecutionSource) => (toolName: string) => boolean;
  /** D-247 D9 — see `createChatOwnerCatalogGuard`. Refuses rather than filters:
   *  `tools.search` reads the owner's registry, and a door reaching it is a
   *  routing error. */
  ownerCatalogGuard?: (source?: ExecutionSource) => void;
  /** D-247 D8 — the owner's unfiltered-then-granted Tier-2 set. */
  tier2OwnerCatalog?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry> | null;
  /** The turn's granted raw pack actions (`recued_op_*`) — the SAME source the
   *  main catalog presents and the dispatch resolves by name. See
   *  `dispatchToolsSearch` for why search must read it. */
  rawOpSource?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry>;
  /** D-323 — the marketplace offers for a search, asked on every search with
   *  what it found installed. Absent ⇒ no offers, and every result reads as
   *  before. */
  installOffers?: ToolsSearchInstallOffers;
  /** D-346 follow-up — see `ToolsSearchTurnedOffSource`. */
  ownerTurnedOff?: ToolsSearchTurnedOffSource;
  /** Live catalogs served by the named, in-scope MCP connection. */
  mcpCatalogsForConnection?: ToolsSearchMcpCatalogs;
}

/** D-346 follow-up — what is installed but switched off for the OWNER, with the tab of their
 *  row on the Contracts page that holds its switch. Empty for any other source. */
export interface ToolsSearchTurnedOffEntry {
  entry: ToolEntry;
  tab: 'Ops' | 'Recipes';
  /** Where the owner turns it on when that is not its row on the Contracts page alone: a Body's numbers'
   *  recipe is the switch on every Body page (D-339 slice 12a). Absent ⇒ its row on the Contracts page. */
  turn_on_under?: string;
  /** It is an automation of the owner's, and whether it is on. What is off is only that their Chat may call it. */
  automation?: 'on' | 'off';
}
export type ToolsSearchTurnedOffSource = (source?: ExecutionSource) => ReadonlyArray<ToolsSearchTurnedOffEntry>;
export type ToolsSearchMcpCatalogs = (connection: string, source?: ExecutionSource) => ReadonlySet<string>;

type SearchableToolEntry = ToolEntry & Pick<RawOpToolEntry, 'mcpBinding'>;

/** Dispatch the search over the registry's OWN exposed Tier-2 set (so the
 *  corpus is identical to the main-turn projection — same exposure filter,
 *  same grant). Returns full entries (with `args_schema`).
 *
 *  Anti-loop (substrate-support): a no-match still returns `ok: true` — an
 *  `ok: false` reads to a weak model as a failure it retries. Only a
 *  structurally malformed call (missing `query`) is `invalid_args`; that is
 *  a correction signal, not a retry-loop trigger. */
const dispatchToolsSearch = (
  inner: InternalToolRegistry,
  /** D-247 D9 — Tier-2 reachability for this turn's source. ⛔ `tools.search`
   *  RETURNS Tier-2 matches straight to the model, so it is an EXPOSURE surface
   *  in its own right: filtering only the main catalog would leave a revoked
   *  recipe one search away. Absent ⇒ unfiltered (partial harnesses). */
  tier2GrantFilter?: (source?: ExecutionSource) => (toolName: string) => boolean,
  /** D-247 D8 — the owner's Tier-2 set projected WITHOUT the `chat_exposed`
   *  filter. Search is an exposure surface in its own right, so a hidden recipe
   *  the owner granted has to be findable here too — otherwise the grant works in
   *  the catalog and silently does not in search. */
  tier2OwnerCatalog?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry> | null,
  /** D-247 D9 — refuse a non-owner-governed source outright. `tools.search`
   *  reads the OWNER's registry, and `tier2GrantFilter` returns `() => true`
   *  for a door by design, so the filter below cannot narrow one. */
  ownerCatalogGuard?: (source?: ExecutionSource) => void,
  /** ⛔ A raw pack action is Tier 2, so lean-core drops it from the listing
   *  like any recipe — but it is not a REGISTRY entry, so the recipe corpus
   *  above never held it either. Granted, dispatchable by name, and findable
   *  nowhere: live, "take a snapshot of the camera" searched three times and
   *  concluded no installed tool could. The contract granted it; lean-core is a
   *  presentation choice and must not withdraw the grant. Already grant-filtered
   *  per source, so search widens nothing the dispatch would refuse. */
  rawOpSource?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry>,
  /** D-323 — see `ToolsSearchWrapOptions.installOffers`. */
  installOffers?: ToolsSearchInstallOffers,
  /** D-346 follow-up — see `ToolsSearchTurnedOffSource`. */
  ownerTurnedOff?: ToolsSearchTurnedOffSource,
  mcpCatalogsForConnection?: ToolsSearchMcpCatalogs,
): ((raw: unknown, ctx: ChatDispatchContext) => Promise<ChatDispatchResult>) =>
  async (raw, ctx) => {
    // ⛔ FIRST, before the query is even parsed — a door must not learn what a
    // malformed query looks like on a surface it may not read at all.
    ownerCatalogGuard?.(ctx?.execution_source);
    const args = asObject(raw);
    if (!args) {
      return { ok: false, reason: 'invalid_args', detail: 'args must be an object' };
    }
    if (typeof args.query !== 'string' || args.query.trim().length === 0) {
      return {
        ok: false,
        reason: 'invalid_args',
        detail: 'query is required — a short description of the capability you need',
      };
    }
    const rawQuery = args.query;
    if (args.connection !== undefined && (typeof args.connection !== 'string' || args.connection.trim() === '')) {
      return { ok: false, reason: 'invalid_args', detail: 'connection must be an enrolled MCP connection name' };
    }
    const connection = typeof args.connection === 'string' ? args.connection.trim() : undefined;
    const limit = resolveToolsSearchLimit(args.limit);
    // D-247 D8 — for an OWNER-governed turn the Tier-2 corpus is REPLACED by
    // the grant-decided projection (which sees hidden recipes, so a grant can
    // widen past `chat_exposed`), mirroring the main-catalog `buildCatalog` in
    // chat-orchestrator.ts. That projection is already grant-decided, so the
    // reachability filter applies only to the registry's own exposed entries.
    // ⚠ The param was accepted and threaded but UNREAD before 2026-08-20 —
    // exactly the failure its own contract names: the grant worked in the
    // catalog and silently did not in search.
    const ownerTier2 = tier2OwnerCatalog?.(ctx?.execution_source) ?? null;
    const tier2 = ownerTier2 ?? inner.listByTier(2);
    // ⚠ `ctx?.` — a handler invoked by a bare harness may pass none, and a
    // throw here would turn a missing fixture into a failed search.
    const reachable = ownerTier2 !== null ? undefined : tier2GrantFilter?.(ctx?.execution_source);
    const visible = reachable === undefined ? tier2 : tier2.filter((entry) => reachable(entry.name));
    const rawOps = rawOpSource?.(ctx?.execution_source) ?? [];
    const catalog = [...visible, ...rawOps];
    // D-346 follow-up — for the owner, what is installed but switched off for them, so the
    // answer is "turn it on", not "nothing installed does it". The source answers nothing for
    // any other caller, and a door never reaches here (`ownerCatalogGuard`).
    const turnedOff = ownerTurnedOff?.(ctx?.execution_source) ?? [];
    const offCatalog = turnedOff.map(({ entry }) => entry);
    const query = rawQuery.trim();
    const hasSlug = catalog.some((entry) => entry.name === query) || offCatalog.some((entry) => entry.name === query);
    const boundCatalogs = connection === undefined ? undefined : mcpCatalogsForConnection?.(connection, ctx?.execution_source);
    // Exact lookup uses the granted and owner-only switched-off projections.
    // A canonical slug takes precedence over native aliases, including on a scoped miss.
    const matchesExact = (entry: SearchableToolEntry): boolean =>
      hasSlug ? entry.name === query : entry.mcpBinding?.tool === query;
    const exact = catalog.some(matchesExact) || offCatalog.some(matchesExact);
    const search = (entries: readonly SearchableToolEntry[]): ReadonlyArray<ScoredSearchable<SearchableToolEntry>> => {
      const scoped = connection === undefined ? entries : entries.filter((entry) =>
        entry.mcpBinding !== undefined && boundCatalogs?.has(entry.mcpBinding.catalogSlug) === true);
      // An exact lookup ranks nothing: what it names is the answer.
      return exact
        ? scoped.filter(matchesExact).map((item) => ({ item, score: 0 }))
        : searchToolCatalogScored(scoped, rawQuery, limit);
    };
    const ranked = search(catalog);
    const rankedOff = search(offCatalog);
    const matches = ranked.map(({ item }) => item);
    const offMatches = rankedOff.map(({ item }) => item);
    const discover = !exact && connection === undefined;
    // D-347 §13 — the band of a list, drawn from its own top score: on a keyword search only. An exact or a
    //   connection's search shows each in full, as before.
    const inBand = (list: ReadonlyArray<ScoredSearchable<SearchableToolEntry>>) => {
      const floor = TOOLS_SEARCH_SCHEMA_BAND * (list[0]?.score ?? 0);
      return ({ score }: ScoredSearchable<SearchableToolEntry>): boolean => !discover || score >= floor;
    };
    const matchInBand = inBand(ranked);
    const offInBand = inBand(rankedOff);
    const automationOf = new Map(turnedOff.map(({ entry, automation }) => [entry.name, automation] as const));
    const running = rankedOff.filter(({ item }) => automationOf.get(item.name) === 'on');
    const off = rankedOff.filter(({ item }) => automationOf.get(item.name) !== 'on');
    const lookUpMatch = !ranked.every(matchInBand);
    const lookUpOff = !rankedOff.every(offInBand);
    const connectionGuidance = connection === undefined ? '' : ' Pass the returned connection as the tool’s connection argument.';
    const tabOf = new Map(turnedOff.map(({ entry, tab }) => [entry.name, tab] as const));
    const switchOf = (name: string): string => `Self (you) → ${tabOf.get(name) === 'Ops' ? 'Actions' : 'Recipes'} on the Contracts page`;
    const placeOf = new Map(turnedOff.flatMap(({ entry, turn_on_under }) => turn_on_under !== undefined ? [[entry.name, turn_on_under] as const] : []));
    // Unscoped keyword searches also include the manual. The docs answer "how does this work"
    // where the catalog answers "what can I run", and a question often wants
    // both — but a tool is a thing the model can DO, so it leads. Doc hits are
    // capped hard (`DOC_MATCH_LIMIT`) so they can never crowd the matches that
    // let the turn actually accomplish something.
    // D-419 slice 3 — never for a goal's own turn: it finds what its owner let it use, and nobody is there to follow a
    // guide's steps or to install a pack.
    const forGoal = goalWakeOf(ctx?.execution_source) !== undefined;
    const docs = discover && !forGoal ? searchDocIndex(rawQuery) : [];
    // D-323 — asked on unscoped keyword searches, with what it found installed: the source
    // offers nothing when something installed does it (ruling P2), and decides
    // that by the request's subject. ⛔ NOT by `matches.length`: the search
    // above counts any word found as letters ("rent" in "current"), and gated
    // on it, four of six requests only the marketplace serves were offered
    // nothing (spec §3a). A failing source offers nothing.
    const offers = discover && !forGoal && installOffers !== undefined
      // Something installed and switched off does it too: the owner turns it on, and is not
      // offered a pack for what they already have.
      ? await installOffers(rawQuery, [...matches, ...offMatches].map((entry) => ({
        name: entry.name,
        ...(entry.description !== undefined ? { description: entry.description } : {}),
        tags: entry.topic_tags,
      })), ctx).catch(() => [])
      : [];
    return {
      ok: true,
      result: {
        query: rawQuery,
        ...(connection !== undefined ? { connection } : {}),
        match_count: matches.length,
        matches: ranked.map((scored) => {
          const item = forGoal ? rawOpEntryForGoal(scored.item) : scored.item;
          return {
            recipe_slug: item.name,
            description: item.description,
            ...(matchInBand(scored) ? { args_schema: discover || forGoal ? item.arg_schema : rawOpLookupInputSchema(item) } : {}),
          };
        }),
        // ⚠ Omitted entirely when empty rather than sent as `[]`. An empty key
        // still costs packet budget on every no-doc search, and an absent one
        // cannot be misread as "the docs say nothing about this".
        ...(docs.length > 0
          ? { doc_matches: docs, doc_guidance: DOC_MATCHES_GUIDANCE }
          : {}),
        // D-323 — what the owner is offered under the answer, said to the model
        // too so it can name the one that fits. Never an `args_schema`: none of
        // them can be called. The turn's answer carries these to the owner.
        ...(running.length > 0
          ? {
              run_by_themselves: running.map((scored) => offInBand(scored)
                ? { recipe_slug: scored.item.name, description: scored.item.description, to_let_you_run_it: switchOf(scored.item.name) }
                : { recipe_slug: scored.item.name }),
            }
          : {}),
        ...(off.length > 0
          ? {
              turned_off: off.map((scored) => offInBand(scored)
                ? {
                  recipe_slug: scored.item.name,
                  description: scored.item.description,
                  turn_on_under: placeOf.get(scored.item.name)
                    ?? (automationOf.get(scored.item.name) === undefined ? switchOf(scored.item.name)
                      : `Automation, so that it runs by itself; or ${switchOf(scored.item.name)}, so that you can run it here`),
                }
                : { recipe_slug: scored.item.name }),
            }
          : {}),
        ...(offers.length > 0
          ? {
              installable: offers.map((offer) => ({
                kind: offer.kind,
                slug: offer.slug,
                name: offer.name,
                publisher: offer.publisher,
                ...(offer.recipes.length > 0 ? { recipes: offer.recipes } : {}),
              })),
            }
          : {}),
        guidance:
          exact && matches.length > 0
            ? (matches.length + offMatches.length > 1 ? TOOLS_SEARCH_EXACT_AMBIGUOUS_GUIDANCE : TOOLS_SEARCH_EXACT_GUIDANCE)
              + connectionGuidance
              + (off.length > 0 ? TOOLS_SEARCH_TURNED_OFF_ADDENDUM : '')
              + (running.length > 0 ? TOOLS_SEARCH_RUN_BY_THEMSELVES : '')
          : matches.length > 0
            ? (offers.length > 0 ? partialMatchesGuidance(lookUpMatch)
              : lookUpMatch ? TOOLS_SEARCH_BANDED_MATCHES_GUIDANCE : TOOLS_SEARCH_MATCHES_GUIDANCE)
              + connectionGuidance
              + (off.length > 0 ? TOOLS_SEARCH_TURNED_OFF_ADDENDUM : '')
              + (running.length > 0 ? TOOLS_SEARCH_RUN_BY_THEMSELVES : '')
              + (lookUpOff ? TOOLS_SEARCH_TURNED_OFF_LOOKUP : '')
            : off.length > 0
              ? turnedOffGuidance(lookUpOff) + (running.length > 0 ? TOOLS_SEARCH_RUN_BY_THEMSELVES : '')
            : running.length > 0
              ? runByThemselvesGuidance(lookUpOff)
            : connection !== undefined
              ? 'No callable tool matching this query was found on the requested connection.'
            : docs.length > 0
              // ⛔ NOT the no-match copy. That copy tells the model to fall back
              // on "your own knowledge", which for a private product is the
              // confidently-wrong answer this whole feature exists to prevent —
              // and here it would be saying so while holding the documentation
              // that answers the question.
              ? (offers.length > 0
                ? `${TOOLS_SEARCH_DOCS_ONLY_GUIDANCE} ${TOOLS_SEARCH_INSTALLABLE_ADDENDUM}`
                : TOOLS_SEARCH_DOCS_ONLY_GUIDANCE)
              : offers.length > 0
                ? TOOLS_SEARCH_INSTALLABLE_GUIDANCE
                : forGoal ? TOOLS_SEARCH_GOAL_NO_MATCH_GUIDANCE : TOOLS_SEARCH_NO_MATCH_GUIDANCE,
      },
    };
  };

/** Insert `entry` immediately after the last Tier-1 entry so a synthetic
 *  chat-only tool sits with the core tools rather than trailing the Tier-2/3
 *  lists. Deterministic (no reordering of existing entries). Exported because
 *  `chat-recall-search-tool.ts` wraps the same registry the same way — it held a
 *  verbatim copy, which is one edit away from two orderings. */
export const insertToolEntryAfterTier1 = (
  base: ReadonlyArray<ToolEntry>,
  entry: ToolEntry,
): ToolEntry[] => {
  let lastTier1 = -1;
  for (let i = 0; i < base.length; i += 1) {
    if (base[i]!.tier === 1) lastTier1 = i;
  }
  return [...base.slice(0, lastTier1 + 1), entry, ...base.slice(lastTier1 + 1)];
};

/** Wrap a chat registry view so `tools.search` surfaces + dispatches ONLY
 *  in index mode. Compose it OUTSIDE the enrichment-topic wrapper (over the
 *  chat registry the orchestrator consumes); the raw registry the MCP wire
 *  + door catalog read is left untouched. */
/** Wire seam — apply the tools.search wrapper for a catalog delivery MODE
 *  rather than a raw boolean, so the mode→`enabled` mapping lives in ONE tested
 *  place instead of an inline `mode === …` expression in the composition wire.
 *  The wrapper's own API stays the mode-agnostic `enabled` boolean; this helper
 *  is the single point that maps a mode through `catalogModeUsesToolsSearch`
 *  (index / lean-core → injected; full → `inner` untouched). Codex test-review
 *  HIGH: an inline gate in the wire was un-unit-testable and could silently
 *  regress to `=== 'index'`, dropping tools.search in lean-core while the system
 *  prompt still told the model to call it. The wire now passes the mode; a
 *  regression has to happen INSIDE this tested helper. */
export const wrapChatRegistryForCatalogMode = (
  inner: InternalToolRegistry,
  mode: ChatCatalogDeliveryMode,
): InternalToolRegistry =>
  wrapRegistryWithToolsSearch(inner, {
    enabled: catalogModeUsesToolsSearch(mode),
  });

/** Per-slot wire seam — enable `tools.search` if ANY of the possible per-source
 *  modes thins. The wrapper is applied ONCE at construction and can't be
 *  per-turn, and per-source modes are read LIVE (a user can flip a source
 *  full→index mid-session), so a boot snapshot of the modes would go stale and
 *  strand a leaned turn with an un-dispatchable tool. Enabling whenever any
 *  source could thin makes `tools.search` DISPATCHABLE on the chat path (a
 *  read-only, chat-only superset); `buildChatMainTurnTools` then drops it from
 *  PRESENTATION on `full` turns so a full turn stays byte-identical. Callers
 *  pass a mode set that includes a thinning mode whenever the feature can thin
 *  any source (see the wire). */
export const wrapChatRegistryForCatalogModes = (
  inner: InternalToolRegistry,
  modes: Iterable<ChatCatalogDeliveryMode>,
  /** D-247 D9 — threaded through to the `tools.search` handler, which is the
   *  second of three Tier-2 exposure surfaces. */
  tier2GrantFilter?: (source?: ExecutionSource) => (toolName: string) => boolean,
  tier2OwnerCatalog?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry> | null,
  /** ⛔ POSITIONAL, AND IT HAS TO BE THREADED HERE. This is the ONLY
   *  constructor of the `tools.search` surface — declaring the option on
   *  `ToolsSearchWrapOptions` and wiring it at the orchestrator reaches
   *  `buildCatalog` only, leaving search unguarded. That is the exact shape
   *  this file already records once: `tier2GrantFilter` was "accepted and
   *  threaded but UNREAD before 2026-08-20 — the grant worked in the catalog
   *  and silently did not in search". */
  ownerCatalogGuard?: (source?: ExecutionSource) => void,
  /** The turn's granted raw pack actions — POSITIONAL for the same reason as
   *  the guard above: this is the only constructor of the search surface. */
  rawOpSource?: (source?: ExecutionSource) => ReadonlyArray<ToolEntry>,
  /** D-323 — the marketplace offers for a search. POSITIONAL, like the two
   *  above: declared on the options alone, it would reach no search at all. */
  installOffers?: ToolsSearchInstallOffers,
  /** D-346 follow-up — what is switched off for the owner. POSITIONAL, for the same reason. */
  ownerTurnedOff?: ToolsSearchTurnedOffSource,
  mcpCatalogsForConnection?: ToolsSearchMcpCatalogs,
): InternalToolRegistry =>
  wrapRegistryWithToolsSearch(inner, {
    ...(ownerTurnedOff ? { ownerTurnedOff } : {}),
    enabled: anyCatalogModeUsesToolsSearch(modes),
    ...(tier2GrantFilter ? { tier2GrantFilter } : {}),
    ...(tier2OwnerCatalog ? { tier2OwnerCatalog } : {}),
    ...(ownerCatalogGuard ? { ownerCatalogGuard } : {}),
    ...(rawOpSource ? { rawOpSource } : {}),
    ...(installOffers ? { installOffers } : {}),
    ...(mcpCatalogsForConnection ? { mcpCatalogsForConnection } : {}),
  });

export const wrapRegistryWithToolsSearch = (
  inner: InternalToolRegistry,
  opts: ToolsSearchWrapOptions,
): InternalToolRegistry => {
  if (!opts.enabled) return inner;
  const entry = TOOLS_SEARCH_TOOL_ENTRY;
  const dispatchSearch = dispatchToolsSearch(
    inner, opts.tier2GrantFilter, opts.tier2OwnerCatalog, opts.ownerCatalogGuard, opts.rawOpSource,
    opts.installOffers, opts.ownerTurnedOff, opts.mcpCatalogsForConnection,
  );
  return {
    list: () => insertToolEntryAfterTier1(inner.list(), entry),
    listByTier: (tier: ToolTier) =>
      tier === 1 ? [...inner.listByTier(1), entry] : inner.listByTier(tier),
    getByName: (name: string) =>
      name === TOOLS_SEARCH_TOOL_NAME ? entry : inner.getByName(name),
    dispatch: (name: string, args: unknown, ctx: ChatDispatchContext) =>
      name === TOOLS_SEARCH_TOOL_NAME
        ? dispatchSearch(args, ctx)
        : inner.dispatch(name, args, ctx),
    ...forwardedRegistryHooks(inner),
    subscribeRefresh: (callback: () => void) => inner.subscribeRefresh(callback),
  };
};
