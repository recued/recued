/** D-174 delta 3 — the SMALL single-contract grant view (Ops + Entities).
 *
 *  The contracts route's detail page renders ONE contract at a time, so this is
 *  the per-contract slice of the former global grant-matrix panel (retired in
 *  delta 4): the same entry universe + `effective()` derivation + risk-badge +
 *  write-then-
 *  reconcile toggle, but for a SINGLE contract and with NO by-entry pivot, NO
 *  all-contracts loop, NO expand/collapse, NO door-type axis (the header owns
 *  the L1 door control). The global panel's bulk was the bundled multi-surface
 *  chrome, not the row loop — so a few hundred lines suffice (R-decision 1).
 *
 *  ── Two kept-alive roots, one load ───────────────────────────────────────
 *  The route mounts Actions and Records as SEPARATE tabs, but both read the SAME
 *  loaded state. So this mount owns TWO root elements — {@link opsRoot}
 *  (op-kind entries) + {@link entitiesRoot} (collection + topic entries) — and
 *  renders into both on every state change. The route attaches whichever tab is
 *  active (mirroring the Connect tab's `ensureConnectHost` keep-alive), so a
 *  switch never reloads and a just-toggled cell stays correct across tabs.
 *
 *  ── The salvaged derivation (DO NOT drift from the gate) ──────────────────
 *  Reads return EXPLICIT stored rows only; an entry with no row resolves to its
 *  AUTHOR DEFAULT at the gate. So the effective on/off is a JOIN: enumerate
 *  every entry from the registry universe, then overlay the explicit rows, and
 *  resolve the per-(entry × contract) default through `ownerOnlyAdjustedAuthor
 *  Default` (the slice-3b owner-only sensitive surfaces read ON for the owner /
 *  `user_self` and OFF for a door). Self is JUST ANOTHER CONTRACT: it loads
 *  through the same `contract.grant.read` (its `user_self` rows are reconcile-
 *  seeded `granted:true` — D-187 `owner-grant-reconcile.ts`), no special chrome.
 *
 *  ── Type home ─────────────────────────────────────────────────────────────
 *  This module OWNS the grant-rpc caller type family (the route + bootstrap
 *  import them from here). Delta 4 retired the former global grant-matrix panel
 *  (which had held structurally-identical copies) and repointed the imports here.
 *
 *  Spec: D-187 AMENDMENT §6; handover
 *  `handover_contracts_list_detail_NEXT.md` (delta 3). */

import {
  BROWSER_JOB_TOOLS,
  keyChecklistFromAgreementGrants,
  KERNEL_OP_REGISTRY,
  isGrantableKernelOp,
  isRegisteredKernelOp,
  OWNER_CONTRACT_ID,
  PEER_ASK_LABEL_MAX,
  OP_ENTITY_COLLECTION,
  OP_ENTITY_LABEL,
  WORK_ENTITY_KINDS,
  type OpEntity,
  READABLE_COLLECTIONS,
  SITUATION_HISTORY_COLLECTIONS,
  situationHistoryGrantEntry,
  TIER1_TOOL_DESCRIPTORS,
  TIER1_TOOL_GUIDE,
  TIER1_TOOL_NAMES,
  ENRICHMENT_REGISTRY,
  collectionGrantEntry,
  grantSwitchText,
  toolsNeedingSwitch,
  recipeGrantEntry,
  opGrantEntry,
  parseGrantEntry,
  peerLabelGrantEntry,
  primitiveGrantEntry,
  topicGrantEntry,
  type CatalogIngredientView,
  type CliReachabilityListResponse,
  type CliReachabilitySetRequest,
  type CliReachabilitySetResponse,
  type ContractDefinitionView,
  type EnrichmentTopic,
  type GrantEntryKind,
  type GrantSwitchText,
  type RegistryDescribeRpcOutput,
  type Tier1ToolGuide,
  type Tier1ToolNeed,
  type SetContractDoorTypesRequest,
} from '@recued/contracts';

// R3 — the cell derivation + the catalog-op universe slice are SHARED with
// the by-PACK access view (`settings/pack-access-controls.ts`) via
// `grant-op-universe.ts`, so the two axes of the one grant matrix resolve a
// cell identically. This panel keeps the kernel / collection / topic universe
// slices (the by-PACK view doesn't range over them).
import {
  catalogOpUniverseEntries,
  cliRowKey,
  cliRowsForPrincipal,
  effectiveGrantState,
  hasExplicitGrant,
  OUTSIDE_PACK_ACCESS_NOTE,
  OUTSIDE_PACK_ACCESS_TAG,
  outsidePackAccess,
  type GrantUniverseEntry,
} from './grant-op-universe.js';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export type { GrantUniverseEntry } from './grant-op-universe.js';

// ════════════════════════════════════════════════════════════════
// Caller seams — the frozen grant rpc + the two registry universes
// ════════════════════════════════════════════════════════════════

/** One explicit grant row in a contract's set (`contract.grant.read`). */
export interface GrantEntryRow {
  entry_key: string;
  granted: boolean;
  set_at: number;
}

/** One explicit grant row in an entry's column (`contract.grant.read_by_entry`).
 *  Unused by this single-contract view; declared here as the family's home so
 *  the route's options interface keeps a stable import after delta 4. */
export interface GrantContractRow {
  contract_id: string;
  granted: boolean;
  set_at: number;
}

/** `contract.grant.read` — a contract's explicit grant rows. */
export type GrantReadCaller = (args: {
  contract_id: string;
}) => Promise<{ grants: ReadonlyArray<GrantEntryRow> }>;

/** `contract.grant.read_by_entry` — the transpose column. Unused here (kept on
 *  the route's options interface; the by-entry pivot retired with the global
 *  panel). */
export type GrantReadByEntryCaller = (args: {
  entry_key: string;
}) => Promise<{ contracts: ReadonlyArray<GrantContractRow> }>;

/** `contract.grant.write` — grant (`true`) / revoke (`false`) / clear (`null`)
 *  one entry for one contract. */
export type GrantWriteCaller = (args: {
  contract_id: string;
  entry_key: string;
  granted: boolean | null;
}) => Promise<{ ok: true; granted: boolean | null }>;

/** `collection.contract.listContracts` — the contract rows. Unused here (single
 *  contract); kept on the route's options interface. */
export type GrantContractsCaller = () => Promise<{
  contracts: ReadonlyArray<ContractDefinitionView>;
}>;

/** `collection.contract.listCatalogOperations` — the pack-op universe. */
export type GrantCatalogOperationsCaller = () => Promise<{
  ingredients: ReadonlyArray<CatalogIngredientView>;
}>;

/** D-247 D8/D11 — `recipe.list`, the recipe half of the grant UNIVERSE.
 *
 *  ⛔⛔ WITHOUT THIS THE `recipe` KIND IS A PERMISSION WITH NO WAY TO REACH IT.
 *  The seed writes a `recipe.*` row per installed recipe and the gate reads it,
 *  but nothing put those keys on the page — so the owner could not see, let alone
 *  toggle, the axis D-247 exists to give them. `buildUniverse`'s own doc states
 *  the rule this violated: *"A registry seeded there but missing here is a
 *  permission that exists in the store with no way to reach it. Add to both, or
 *  to neither."* */
export type GrantRecipeListCaller = () => Promise<{
  recipes: ReadonlyArray<{
    recipe_id: string;
    publisher_id: string;
    source: 'bundled' | 'pair-sync' | 'inline';
    recipe: { metadata?: { name?: string; description?: string } | undefined };
  }>;
}>;

/** D-247 D11 — `contract.recipeOpUsage`. BOTH halves of the op row in one round
 *  trip: the STATIC "which recipes could reach this op" and the ACTUAL "which runs
 *  did, and under whose coverage".
 *
 *  ⛔ ONE call, not two. The row puts them side by side, so two fetches could
 *  describe two different moments and the row would contradict itself on screen.
 *
 *  ⛔ `window_days` COMES BACK AND THE COPY MUST USE IT. `data.audit` is quota'd
 *  and evicts oldest-first, so `count: 0` means NOT IN THE RETAINED WINDOW, never
 *  "never used". `underivable` names recipes whose closure could not be derived,
 *  so their absence from `could` is UNKNOWN rather than "does not use it". */
export type GrantRecipeOpUsageCaller = (args: {
  window_days?: number;
  /** D-327 — count only the runs made under this agreement. */
  contract_id?: string;
}) => Promise<{
  operations: ReadonlyArray<{
    operation_id: string;
    could: readonly string[];
    count: number;
    recipes: readonly string[];
  }>;
  window_days: number;
  oldest_scanned_at: number | null;
  underivable: readonly string[];
  /** What else a recipe needs before an app's contract can run it: the switches of the owner's data its steps touch,
   *  by grant entry. Absent from an older server, whose rows then say nothing. */
  needs?: ReadonlyArray<{ recipe_id: string; switches: ReadonlyArray<GrantRecipeNeed> }>;
}>;

/** One of them. `always`: every run is refused without it; else only one that reaches the step. */
interface GrantRecipeNeed { entry: string; always: boolean; when?: string }

/** `housekeeping.registry.describe` — the topic universe (+ `mcp_exposed`). */
export type GrantRegistryDescribeCaller = () => Promise<RegistryDescribeRpcOutput>;

/** `collection.contract.setDoorTypes` — REPLACE a door's level-1 `door_types`
 *  in place. Returns the updated contract row. Consumed by the route HEADER (the
 *  L1 door control), not this panel; declared here as the family's home. */
export type GrantSetDoorTypesCaller = (
  args: SetContractDoorTypesRequest,
) => Promise<ContractDefinitionView>;

/** `cli.reachability.list` — every cli reachability row across all principals;
 *  the panel filters to its own contract. CLI ops' admission is the SEPARATE
 *  `cli_reachability` allowlist (fail-closed), NOT the `contract_grant` op axis
 *  (D-182 §7.2) — so a cli op reads its effective state here, never from
 *  `contract.grant.read`. Optional: absent ⇒ cli ops render off + inert. */
export type GrantCliReachabilityListCaller = () => Promise<CliReachabilityListResponse>;
/** `cli.reachability.set` — grant/revoke ONE (principal × cli-ingredient × op)
 *  reachability row. The panel writes `principal = contractId` (the self
 *  contract's id IS `user_self` = the owner cli principal, so no mapping). */
export type GrantCliReachabilitySetCaller = (
  args: CliReachabilitySetRequest,
) => Promise<CliReachabilitySetResponse>;

// ════════════════════════════════════════════════════════════════
// The entry universe
// ════════════════════════════════════════════════════════════════

/** The title + hover text Recued wrote for a switch, as universe fields. */
const switchTextFields = (
  text: GrantSwitchText | undefined,
): Pick<GrantUniverseEntry, 'title' | 'description'> =>
  text === undefined ? {} : { title: text.title, description: text.summary };

/** Build the entry universe for the two tabs. Ops span the compiled-in kernel
 *  registry (`core.*`), the Tier-1 chat primitives (`primitive.*` — D-228 slice
 *  5), and the installed pack catalog; entities span the static readable
 *  collections + the topic registry. Each dynamic source is optional — a
 *  missing/failed one drops its slice; kernel ops, primitives and collections are
 *  compiled in and always present. (Salvaged from the former global grant-matrix
 *  panel's `buildUniverse`.)
 *
 *  ⚠ THE UNIVERSE IS THE UI HALF OF "DB = UI". `owner-grant-reconcile.ts` seeds
 *  one `granted:true` row per compiled-in id, and this function decides what a
 *  human can see and toggle. A registry seeded there but missing here is a
 *  permission that exists in the store with no way to reach it — which is what
 *  the primitives were until this slice. Add to both, or to neither. */
const buildUniverse = (
  catalog: { ingredients: ReadonlyArray<CatalogIngredientView> } | undefined,
  registry: RegistryDescribeRpcOutput | undefined,
  /** D-247 — installed recipes. Absent/failed ⇒ the recipe slice is empty, like
   *  every other dynamic source here. */
  recipes: Awaited<ReturnType<GrantRecipeListCaller>> | undefined,
): GrantUniverseEntry[] => {
  const entries: GrantUniverseEntry[] = [];

  // ⛔⛔ THE AI TOOLS HEAD THEIR OWN GROUP, AND EACH ONE NAMES WHAT ELSE IT NEEDS
  // (D-327 follow-on, owner ruling 2026-10-24).
  //
  // They were filed under their entity beside the kernel ops (`file.search` under
  // "Files" with `core.storage.file.read`), because the split before that —
  // `Kernel · storage` versus `Assistant · always-on tools` — let an owner revoke one
  // file control while another kept admitting, and made "always-on" read as a policy.
  // The cure for that was never the grouping: it was saying how the controls JOIN.
  // So each AI tool now carries its `needs` (`TIER1_TOOL_GUIDE`, pinned against the
  // handlers by `d-327-tool-needs.test.ts`), shown and switchable under the tool, and
  // a needed switch says which tools need it in its hover text.
  //
  // 🔑 WHY A GROUP OF THEIR OWN. On an AI app's agreement these are the controls that
  // matter first: they are what the app sees as tools, and a recipe the agreement
  // allows runs its steps without their own switches (D-247). Mixed in by entity,
  // `work.create` sat among a dozen `core.work-entity.*` steps and the owner could not
  // tell which of the two a working app needed ("for the work/work-entity requirement
  // it is unclear").
  //
  // ⛔ THE SORT IS LOAD-BEARING, NOT COSMETIC. `renderKindGroup` groups by RUN-LENGTH
  // (`if (entry.group !== currentGroup)` opens a new sub-section), so same-group
  // entries must be ADJACENT, and the kernel ops and the AI tools come from different
  // loops. Without the sort a heading renders twice and neither copy looks wrong.
  const opEntries: GrantUniverseEntry[] = [];
  for (const k of KERNEL_OP_REGISTRY) {
    let entry_key: string;
    try {
      entry_key = opGrantEntry(k.op);
    } catch {
      continue;
    }
    opEntries.push({
      entry_key,
      kind: 'op',
      label: k.op,
      group: OP_ENTITY_LABEL[k.entity],
      risk_tier: k.risk,
      authorDefault: k.risk === 'read',
      ...switchTextFields(grantSwitchText(entry_key)),
    });
  }
  // ⚠ `authorDefault` comes from `TIER1_TOOL_DESCRIPTORS`, never from the name.
  // `memory.write` and `recipe.run` are classified `unknown` (not `write`)
  // deliberately — see the descriptor doc — so the read-vs-not test is the
  // honest one here, and reading a classification is not the same as guessing
  // from a `.write` suffix.
  for (const name of TIER1_TOOL_NAMES) {
    const descriptor = TIER1_TOOL_DESCRIPTORS[name];
    opEntries.push({
      entry_key: primitiveGrantEntry(name),
      kind: 'op',
      label: name,
      group: CONTRACT_GRANTS_AI_TOOLS_GROUP,
      risk_tier: descriptor.classification === 'read' ? 'read' : 'write',
      authorDefault: descriptor.classification === 'read',
      ...switchTextFields(TIER1_TOOL_GUIDE[name]),
    });
  }
  const aiToolsFirst = (e: GrantUniverseEntry): number =>
    e.group === CONTRACT_GRANTS_AI_TOOLS_GROUP ? 0 : 1;
  opEntries.sort((a, b) =>
    aiToolsFirst(a) - aiToolsFirst(b)
    || a.group.localeCompare(b.group)
    || a.label.localeCompare(b.label));
  entries.push(...opEntries);

  // The installed-pack-catalog op slice — shared with the by-PACK view.
  entries.push(...catalogOpUniverseEntries(catalog?.ingredients ?? []));

  // ── D-247 — THE RECIPE SLICE ────────────────────────────────────────────
  //
  // ⛔ `authorDefault: false` FOR EVERY RECIPE, and that is the one inverted
  // default in the whole grant model (D7). Every other kind here is
  // owner-permissive; `recipe` is not, because what it gates is CATALOG
  // MEMBERSHIP and the corpus is thousands of recipes at ~160 tok/entry. The
  // seed writes an explicit row per recipe at install, so in practice a cell
  // reads its stored value — this default governs only a recipe that reached the
  // store without one, and closed is the honest answer there.
  //
  // ⚠ KERNEL recipes are excluded: `metadata.author === 'recued'` is
  // runtime-bundled implementation detail, invisible in the marketplace and
  // filtered out of the Tier-2 catalog, so a switch for one would toggle
  // something the owner can never see the effect of.
  for (const r of recipes?.recipes ?? []) {
    if (r.publisher_id === 'recued') continue;
    entries.push({
      entry_key: recipeGrantEntry(r.publisher_id, r.recipe_id),
      kind: 'recipe',
      label: r.recipe.metadata?.name?.trim() || r.recipe_id,
      group: r.publisher_id,
      authorDefault: false,
      ...(r.recipe.metadata?.description
        ? { description: r.recipe.metadata.description }
        : {}),
    });
  }

  for (const collection of READABLE_COLLECTIONS) {
    entries.push({
      entry_key: collectionGrantEntry(collection),
      kind: 'collection',
      label: collection,
      group: collectionGroupLabel(collection),
      // D-187 slice 5 (codex HIGH) — match the BACKEND collection read-fence default:
      // `read-grant-checker.ts isCollectionReadGranted` resolves a no-row collection to
      // `isCollectionReadAdmissible(c, ALL)` = TRUE (the documented D-177 admit-all-then-
      // narrow posture, fail-closed-backstopped by the per-tool read-tool grant; the
      // per-collection revoke is the opt-in narrowing). `effective()` runs the SAME
      // `ownerOnlyAdjustedAuthorDefault` the gate does, so raw webhook and free-form
      // response collections still show OFF for a non-owner door
      // (owner-default-only). A hardcoded `false` here made the UI
      // report mail/calendar/etc as un-granted while the gate admitted them.
      authorDefault: true,
      ...switchTextFields(grantSwitchText(collectionGrantEntry(collection))),
    });
  }
  // D-325 P17 — read only through the situation query, but a contract can be
  // given them here. The owner-only default leaves every door off until then.
  for (const collection of SITUATION_HISTORY_COLLECTIONS) {
    entries.push({ entry_key: situationHistoryGrantEntry(collection), kind: 'collection', label: collection,
      group: 'Episodes & occasions', authorDefault: true,
      ...switchTextFields(grantSwitchText(situationHistoryGrantEntry(collection))) });
  }

  for (const t of registry?.topics ?? []) {
    // The name Housekeeping gives it, as an action has one. A server newer than this page may know one this page does not.
    const name: string | undefined = ENRICHMENT_REGISTRY[t.topic as EnrichmentTopic]?.name;
    entries.push({
      entry_key: topicGrantEntry(t.topic as EnrichmentTopic),
      kind: 'topic',
      label: t.topic,
      ...(name === undefined ? {} : { title: name }),
      group: '',
      description: t.description,
      authorDefault: t.mcp_exposed === 'public',
    });
  }

  return entries;
};

// ════════════════════════════════════════════════════════════════
// Attribute constants — stable hooks for tests + the route
// ════════════════════════════════════════════════════════════════

/** Each kept-alive root. Carries `data-grant-view` (`ops` / `entities`). */
export const CONTRACT_GRANTS_HOST_ATTR = 'data-recued-contract-grants';
export const CONTRACT_GRANTS_LOADING_ATTR = 'data-recued-contract-grants-loading';
export const CONTRACT_GRANTS_EMPTY_ATTR = 'data-recued-contract-grants-empty';
export const CONTRACT_GRANTS_ERROR_ATTR = 'data-recued-contract-grants-error';
/** The "N of M granted" summary for a tab. It opens and closes the names below it. */
export const CONTRACT_GRANTS_SUMMARY_ATTR = 'data-recued-contract-grants-summary';
/** What is switched on in a tab, by its plain names, one line per section. */
export const CONTRACT_GRANTS_ON_LINE_ATTR = 'data-recued-contract-grants-on-line';
/** No more than this many are named without being asked: about a third of a phone's screen. */
export const CONTRACT_GRANTS_NAMED_AT_ONCE = 24;
/** Until 2026-12-24 a new owner found out what an AI may do by scrolling through every switch. */
export const CONTRACT_GRANTS_NOTHING_ON = 'Nothing is switched on here.';
/** Debounced type-along filter for the operation universe. */
export const CONTRACT_GRANTS_OP_FILTER_ATTR = 'data-recued-contract-grants-op-filter';
/** Visible match count / debounce status beside the operation filter. */
export const CONTRACT_GRANTS_OP_FILTER_STATUS_ATTR =
  'data-recued-contract-grants-op-filter-status';
const CONTRACT_GRANTS_RECIPE_FILTER_ATTR = 'data-recued-contract-grants-recipe-filter';
const CONTRACT_GRANTS_RECIPE_FILTER_STATUS_ATTR = 'data-recued-contract-grants-recipe-filter-status';
export const CONTRACT_GRANTS_PEER_LABEL_INPUT_ATTR =
  'data-recued-contract-grants-peer-label-input';
export const CONTRACT_GRANTS_PEER_LABEL_ADD_ATTR =
  'data-recued-contract-grants-peer-label-add';
export const CONTRACT_GRANTS_PEER_LABEL_ERROR_ATTR =
  'data-recued-contract-grants-peer-label-error';
/** One kind sub-group (Operations / Collections / Topics). Carries `data-kind`. */
export const CONTRACT_GRANTS_KIND_GROUP_ATTR = 'data-recued-contract-grants-kind';
/** One toggle-able grant cell. Carries `data-entry` / `data-kind` /
 *  `data-effective` (`on`/`off`) / `data-source` (`explicit`/`default`). */
export const CONTRACT_GRANTS_CELL_ATTR = 'data-recued-contract-grants-cell';
/** The cell's checkbox. Carries the same `data-*` as its cell row. */
export const CONTRACT_GRANTS_CELL_TOGGLE_ATTR = 'data-recued-contract-grants-cell-toggle';
/** Retired compatibility hook. Contract rows render Access only. */
export const CONTRACT_GRANTS_RISK_ATTR = 'data-recued-contract-grants-risk';
/** Retired compatibility hook. Contract rows render Access only. */
export const CONTRACT_GRANTS_ASKS_ATTR = 'data-recued-contract-grants-asks';
/** The "also looks at: <container>" transitive-admission disclosure on an op that
 *  binds a `source_dependency` (D-192 Slice 7). Carries `data-reads` = the
 *  comma-joined container refs. */
/** Access note above the OPS list (never the entities list). */
export const CONTRACT_GRANTS_AXIS_NOTE_ATTR = 'data-recued-contract-grants-axis-note';

/** ⛔ Say REACH, never "visibility". An ungranted op is a HARD DENY, not a hidden
 *  one — calling the toggle "visibility" would undersell it in the opposite
 *  direction from the error it exists to correct. */
export const CONTRACT_GRANTS_AXIS_NOTE =
  'What it may reach decides which actions this contract can use. How risky they are, and when you get asked, '
  + 'come from the Pack and are the same for every contract.';

export const CONTRACT_GRANTS_ALSO_READS_ATTR = 'data-recued-contract-grants-also-reads';
/** The explicit-vs-default source marker on a cell. Carries `data-source`. */
export const CONTRACT_GRANTS_SOURCE_ATTR = 'data-recued-contract-grants-source';
/** D-247 D11 — the "Still runs inside a recipe allowed here: … · Ran N times" line
 *  on an op row whose grant is off. Carries `data-could` (the ids of the recipes
 *  allowed here that could reach it) and `data-ran` (this agreement's run count),
 *  so a test can assert BOTH halves rather than a rendered string. */
export const CONTRACT_GRANTS_STILL_USED_ATTR = 'data-recued-contract-grants-still-used';
/** D-310 §6.5 — on a row its pack's Access level holds off here, whatever this contract's own switch says. */
export const CONTRACT_GRANTS_OUTSIDE_ATTR = 'data-recued-contract-grants-outside';
/** Said once over a pack's rows while any of them is held off that way. */
export const CONTRACT_GRANTS_OUTSIDE_NOTE_ATTR = 'data-recued-contract-grants-outside-note';
/** D-327 follow-on — a switch's plain title ("Create a task"), which leads its row; the id stands under it. */
export const CONTRACT_GRANTS_TITLE_ATTR = 'data-recued-contract-grants-title';
/** D-327 follow-on — the "Also needs" line under an AI tool. Carries `data-entry`
 *  (the tool's entry key). */
export const CONTRACT_GRANTS_NEEDS_ATTR = 'data-recued-contract-grants-needs';
/** D-327 follow-on — one switch in that line: a button that turns the switch on or
 *  off in place, the same switch as its own row. Carries `data-entry` (the needed
 *  switch), `data-tool` and `data-effective`. */
export const CONTRACT_GRANTS_NEED_ATTR = 'data-recued-contract-grants-need';
/** The owner, 2026-11-21 ("make that binding better visibly … and set if necessary") — what a switched-on AI tool
 *  can do with the switches it needs: `data-state` `blocked` (every call is refused until one is on) or `works` (the
 *  kinds it works for). Shown only while the tool is on. */
export const CONTRACT_GRANTS_NEEDS_STATUS_ATTR = 'data-recued-contract-grants-needs-status';
/** D-327 follow-on — the group the AI tools head, above every entity group. */
export const CONTRACT_GRANTS_AI_TOOLS_GROUP = 'AI tools';
export const CONTRACT_GRANTS_AI_TOOLS_NOTE_ATTR = 'data-recued-contract-grants-ai-tools-note';
/** ⛔ Says that the tools need OTHER switches, because that is what an owner could
 *  not tell: switching `work.create` on alone adds nothing to an agreement that grants
 *  nothing by default. */
export const CONTRACT_GRANTS_AI_TOOLS_NOTE =
  'An AI app, or your own chat, calls these by name. Recipes never do. '
  + 'Under each tool are the other switches it needs. You can switch them on right there.';
/** Said under the AI tools and among what is on, where this page's switches are not what the key holds. */
const KEY_KEEPS_ITS_TOOLS = 'This key keeps its original AI tools.';
export const CONTRACT_GRANTS_OLDER_KEY_NOTE_ATTR = 'data-recued-contract-grants-older-key-note';
/** ⛔ Shown only where it is true ({@link MountContractGrantsPanelOptions.keyKeepsItsTools}).
 *  Until 2026-10-25 nothing here said it, and an owner who switched notes tools on for
 *  an older contract's app saw the app still not have them. */
export const CONTRACT_GRANTS_OLDER_KEY_NOTE =
  'This contract was made before a contract could hold its own key. Its key keeps the '
  + 'AI tools it was made with, so switching one on here does not give it to the key. '
  + 'To give an app another AI tool, make a new contract.';
/** D-402 (2026-11-23) — what an agreement's key gets with its browser tools: starting and ending a job, which have no
 *  switch of their own (the owner: "recued_startJob/recued_endJob should be just another tool in contracts required to be
 *  enabled if any browser tool is enabled"; then: show them). Shown in the Ops and Recipes tabs, where the browser tools
 *  are, only for an agreement that is its key's authority ({@link MountContractGrantsPanelOptions.keyAgreement}) and only
 *  while one is on: decided by the server's own rule over the same rows (`keyChecklistFromAgreementGrants`). */
export const CONTRACT_GRANTS_JOB_TOOLS_NOTE_ATTR = 'data-recued-contract-grants-job-tools-note';
export const CONTRACT_GRANTS_JOB_TOOLS_NOTE =
  'With a browser tool switched on, the app can also start and end a job around its work in your browser, and '
  + 'Make a recipe from a job can turn that job into a recipe. Starting and ending a job have no switch of their own: '
  + 'they come with the browser tools.';

// ════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════

const KIND_TITLE: Record<GrantEntryKind, string> = {
  op: 'Actions',
  collection: 'Collections',
  topic: 'Topics',
  // D-234 § 234.4h — what this peer may ASK the owner about. Titled for the
  // person reading it, not for the key: "questions they may ask you" is the
  // fact, `peer.label.<label>` is the storage.
  peer_label: 'Questions they may ask you',
  // D-247 — what the AI may REACH. Titled for the act, not the key: a grant
  // here makes the recipe findable and callable, and says nothing about
  // approval (every write inside it still asks). `recipe.<publisher>/<id>` is
  // the storage; "Recipes the AI can run" is the fact the owner is deciding.
  recipe: 'Recipes the AI can run',
};

/** Render order WITHIN each tab. Actions tab shows `op` and the peer labels — both
 *  are things this contract may DO, as opposed to data it may read; Records tab
 *  shows the two read kinds (collections then topics).
 *
 *  ⚠ THE COMPILER PUT THIS LINE HERE. `KIND_TITLE` is a `Record` over the kind
 *  union, so adding `peer_label` failed the build until it was titled AND
 *  placed — which is the whole reason the union is closed. A kind that compiled
 *  without being grouped would render nowhere, and § 234.4's "a findable surface,
 *  or standing means forgotten" would be unmet in the one place it is now met. */
/** ⛔ TEST SEAM — `buildUniverse` is the only place the entity grouping is decided,
 *  and its one hard invariant (op-kind entries SORTED so equal groups are ADJACENT)
 *  is invisible in the rendered DOM: a duplicated heading looks like two legitimate
 *  sections. Exposing the builder lets that be asserted on the data instead of
 *  inferred from markup. Not part of the mount API. */
export const _testing = { buildUniverse };

/** ⛔ A COLLECTION ROW HEADS UNDER THE SAME ENTITY AS THE OPS OVER THAT DATA. `data.file`
 *  and `core.storage.file.read` and `file.search` are three controls over one thing; the
 *  owner should meet them together. The reverse map is derived from
 *  `OP_ENTITY_COLLECTION` rather than hand-listed, so a new entity/collection pairing
 *  cannot drift into a heading of its own.
 *
 *  ⚠ WORK-ENTITY KINDS FAN IN. `task` / `note` / `commitment` / `project` / `booking`
 *  are each their own `READABLE_COLLECTIONS` member but share the `work` entity, so they
 *  all land under one heading — which is the point, not a rounding error.
 *
 *  ⚠ A collection with no entity behind it keeps an empty heading rather than inventing
 *  one; that is the pre-existing render and is strictly better than a wrong group. */
const COLLECTION_ENTITY: ReadonlyMap<string, OpEntity> = new Map([
  ...Object.entries(OP_ENTITY_COLLECTION)
    .map(([entity, collection]) => [collection as string, entity as OpEntity] as const),
  ...WORK_ENTITY_KINDS.map((k) => [k as string, 'work' as OpEntity] as const),
]);
const collectionGroupLabel = (collection: string): string => {
  const entity = COLLECTION_ENTITY.get(collection);
  return entity === undefined ? '' : OP_ENTITY_LABEL[entity];
};

/** ⛔ `collection` MOVED OUT OF `ENTITIES_KINDS` INTO THE OPS ROOT — one root now
 *  answers "what may reach my data", instead of an owner having to know that a path
 *  fence lives in a different tab from the tools it fences. `topic` stays: an enrichment
 *  topic is a derived FACT, not a reach. */
const OPS_KINDS: readonly GrantEntryKind[] = ['op', 'collection', 'peer_label'];
const ENTITIES_KINDS: readonly GrantEntryKind[] = ['topic'];
/** D-247 — the recipe axis gets its OWN root, not a corner of Entities. It is a
 *  different question ("what may the AI reach") from a different vocabulary,
 *  and burying it under Entities is how it stays unfound. */
const RECIPE_KINDS: readonly GrantEntryKind[] = ['recipe'];

const errMessage = (err: unknown): string =>
  humanizeRpcError(err);

// ════════════════════════════════════════════════════════════════
// Options + the mount handle
// ════════════════════════════════════════════════════════════════

export type ContractGrantsPanelState = 'loading' | 'ready' | 'error';

export interface MountContractGrantsPanelOptions {
  /** DOM document seam. Defaults to `globalThis.document`. */
  document?: Document;
  /** The contract whose grants this view edits (`user_self` for the owner). */
  contractId: string;
  /** `contract.grant.read`. */
  runGrantRead: GrantReadCaller;
  /** `contract.grant.write`. */
  runGrantWrite: GrantWriteCaller;
  /** D-196 R3 — customer templates stamp only their explicit contract_grant
   * rows into an instance. When true, absent rows render OFF (no ordinary-door
   * author defaults), and CLI entries are omitted because their separate
   * cli_reachability rows are not part of that stamped grant list. */
  explicitGrantRowsOnly?: boolean;
  /** D-327 — an agreement that is its key's whole authority. Absent rows render
   *  OFF, as on a customer template (the agreement grants nothing by default,
   *  `usesExplicitOnlyGrantDefaults`), but local-tool rows stay: their own
   *  allowlist is already off by default and is how this agreement's recipes
   *  reach a local tool. Kernel ops that are kept off every door
   *  (`isGrantableKernelOp` false: `core.ai.*` and the push-side ops) are not
   *  listed — the grant write refuses them for this agreement, so a switch would
   *  only ever fail. */
  keyAgreement?: boolean;
  /** D-327 — an ordinary contract of the older kind, made before a contract could hold
   *  its own key. Its key keeps the AI tools it was issued with, so an AI tool's own
   *  switch here cannot give that key a tool; the AI tools group says so. (Its pack ops
   *  and the switches a tool needs still count: the contract decides those.) */
  keyKeepsItsTools?: boolean;
  /** D-247 D11 — recipe→op usage for the op row. Absent ⇒ the row renders without
   *  the "still used by / ran N×" line, which is the honest degradation: no line
   *  at all rather than a line claiming zero. */
  runRecipeOpUsage?: GrantRecipeOpUsageCaller;
  /** D-247 — `recipe.list`, the recipe half of the grant universe. Absent ⇒ the
   *  Recipes tab is empty, which is honest: no source, no switches. */
  runRecipeList?: GrantRecipeListCaller;
  /** `collection.contract.listCatalogOperations` — the pack-op universe.
   *  Optional: absent ⇒ kernel ops only. */
  runCatalogOperations?: GrantCatalogOperationsCaller;
  /** `housekeeping.registry.describe` — the topic universe. Optional: absent ⇒
   *  no topics (collections still render). */
  runRegistryDescribe?: GrantRegistryDescribeCaller;
  /** `cli.reachability.list` — the effective state for CLI ops (whose admission is
   *  the cli_reachability allowlist, not contract_grant). Optional: absent ⇒ cli
   *  ops render off + their toggle is inert (they still SHOW, just uneditable). */
  runCliReachabilityList?: GrantCliReachabilityListCaller;
  /** `cli.reachability.set` — writes a CLI op's toggle (`principal = contractId`).
   *  Optional: absent ⇒ cli op toggles are inert. */
  runCliReachabilitySet?: GrantCliReachabilitySetCaller;
  /** D-121 broadcast subscribe seam — re-loads on
   *  `contract.contract_definition_changed`. */
  subscribe?: BroadcastSubscriber['on'];
  /** D-420 §10 — told of each switch once it is written, so the page can read what the change means elsewhere: a recipe
   *  turned on that will ask the owner before its first run. */
  onGrantWritten?: (entry_key: string) => void;
  /** Trailing debounce for the grant filters. Defaults to 250 ms;
   *  tests may pass 0 for deterministic immediate filtering. */
  operationFilterDebounceMs?: number;
  /** The detail route's desktop layout breakpoint. */
  recipeFilterMedia?: MediaQueryList;
}

export interface ContractGrantsPanelMount {
  /** The Actions tab content (op-kind entries). Kept alive across tab switches. */
  readonly opsRoot: HTMLElement;
  /** Hosts the filter and contract actions available while reviewing Ops. */
  readonly opsToolbar: HTMLElement;
  /** The Records tab content (collection + topic entries). */
  readonly entitiesRoot: HTMLElement;
  /** D-247 — the Recipes tab content: `recipe.*` entries, one per installed
   *  non-kernel recipe. ⛔ The host shows it for the owner's own contract, and for one that
   *  is its key's whole authority (D-327): any other key keeps a list of its own, so a
   *  switch here would write a row nothing reads. */
  readonly recipesRoot: HTMLElement;
  /** Current load phase. */
  getState(): ContractGrantsPanelState;
  /** What the last load, or the last change, failed with. Null when it went through. */
  getError(): string | null;
  /** The entry universe in display order. */
  getEntries(): ReadonlyArray<GrantUniverseEntry>;
  /** Effective state of one entry — `'on'` / `'off'`. */
  getEffective(entryKey: string): 'on' | 'off';
  /** True iff the contract carries an EXPLICIT row for the entry. */
  isExplicit(entryKey: string): boolean;
  /** The normalized operation query currently applied to the rendered list. */
  getOperationFilter(): string;
  /** Toggle one entry (grant when off, revoke when on). One `contract.grant.write`
   *  + a reconciling re-read. No-op while that entry's write is in flight. */
  toggleEntry(entryKey: string): Promise<void>;
  /** Create and grant one default-closed per-peer question label. */
  addPeerLabel(label: string): Promise<void>;
  /** Host-driven refresh — re-loads the universe + the contract's grants. */
  refresh(): Promise<void>;
  /** Resolves after the most recent load settles. */
  whenLoaded(): Promise<void>;
  /** True while a grant cell write or its authoritative reconcile is pending. */
  hasInFlightWork(): boolean;
  /** Tear down both roots. Idempotent. */
  dispose(): void;
}

// ════════════════════════════════════════════════════════════════
// Internal state
// ════════════════════════════════════════════════════════════════

interface InternalState {
  phase: ContractGrantsPanelState;
  universe: GrantUniverseEntry[];
  /** entry_key → granted — EXPLICIT rows only for this one contract. */
  grants: ReadonlyMap<string, boolean>;
  /** {@link cliRowKey} → allowed — the cli_reachability rows for THIS contract
   *  (principal === contractId). CLI ops resolve their effective state here
   *  (fail-closed: absent ⇒ off), NOT from `grants`. */
  cliRows: ReadonlyMap<string, boolean>;
  error: string | null;
}

// ════════════════════════════════════════════════════════════════
// Mount
// ════════════════════════════════════════════════════════════════

export const mountContractGrantsPanel = (
  opts: MountContractGrantsPanelOptions,
): ContractGrantsPanelMount => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'mountContractGrantsPanel: no document available — pass `opts.document` for non-browser environments',
    );
  }
  const { contractId } = opts;

  let state: InternalState = {
    phase: 'loading',
    universe: [],
    grants: new Map(),
    cliRows: new Map(),
    error: null,
  };
  let disposed = false;
  // Bumped before every load await; a post-await write lands only when its
  // captured generation is still current (the local-tools / grant-matrix idiom).
  let loadGeneration = 0;
  let pendingLoad: Promise<void> = Promise.resolve();
  /** D-247 D11 — op id → the row's two halves. EMPTY means "not computed", which
   *  the renderer must not confuse with "no usage": an absence the owner reads as
   *  proof is the failure mode this substrate names repeatedly. */
  let recipeOpUsage = new Map<string, {
    could: readonly string[];
    count: number;
    recipes: readonly string[];
  }>();
  /** The window the counts describe, or null when nothing was read. */
  let recipeOpUsageWindowDays: number | null = null;
  /** What else each recipe needs, by recipe id. */
  let recipeNeeds = new Map<string, readonly GrantRecipeNeed[]>();
  /** D-327 — the Recipes-tab rows by bare recipe id. `could` names a recipe by its
   *  id and the ledger by `<publisher>/<id>` (or the owner's `recipe.` entry key),
   *  so this is the join from those to a row the page can test and name. */
  let recipesById = new Map<string, GrantUniverseEntry[]>();
  // entry_keys with a write in flight — the cell renders disabled while running.
  const pendingCells = new Set<string>();
  const filterDebounceMs = opts.operationFilterDebounceMs ?? 250;
  const recipesUseSidebar = () => opts.recipeFilterMedia?.matches === true;
  let peerLabelDraft = '';
  let peerLabelError: string | null = null;
  let peerLabelAdding = false;
  const renderedCellToggles = new Map<string, HTMLInputElement>();
  /** `<tool entry>::<needed entry>` → the button in that tool's "Also needs" line,
   *  so a click keeps its focus across the re-render it causes. */
  const renderedNeedButtons = new Map<string, HTMLButtonElement>();
  /** Every universe entry by key, rebuilt each render, for the "Also needs" line. */
  let entryByKey = new Map<string, GrantUniverseEntry>();

  const mountFilter = (
    sidebar: HTMLElement,
    results: HTMLElement,
    options: { label: string; noun: string; inputAttr: string; statusAttr: string },
  ) => {
    const toolbar = doc.createElement('div');
    toolbar.className = 'cg-filter-bar';
    const input = doc.createElement('input');
    input.setAttribute('type', 'search');
    input.setAttribute('placeholder', `${options.label}…`);
    input.setAttribute('aria-label', options.label);
    input.setAttribute(options.inputAttr, '');
    input.className = 'cg-filter-input';
    toolbar.appendChild(input);
    const status = doc.createElement('span');
    status.setAttribute(options.statusAttr, '');
    status.setAttribute('aria-live', 'polite');
    status.className = 'cg-filter-status';
    toolbar.appendChild(status);
    sidebar.appendChild(toolbar);

    let query = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    const normalized = () => input.value.trim().toLowerCase();
    const apply = (): void => {
      timer = null;
      query = normalized();
      // A filter that stays in view while the list scrolls should reveal the new results. What stays is
      // the sidebar or, in a narrow window, where that has no box of its own, the filter's bar.
      const pinned = doc.activeElement === input
        ? [sidebar, toolbar].find((el) => el.getClientRects().length > 0)
        : undefined;
      const showResults = pinned !== undefined
        && results.getBoundingClientRect().top < pinned.getBoundingClientRect().top;
      render();
      if (showResults) results.scrollIntoView({ block: 'start', inline: 'nearest' });
    };
    input.addEventListener('input', () => {
      if (timer !== null) clearTimeout(timer);
      if (filterDebounceMs <= 0) {
        apply();
        return;
      }
      status.textContent = 'Filtering…';
      timer = setTimeout(apply, filterDebounceMs);
    });
    return {
      input,
      get query() { return query; },
      updateStatus(total: number, matching: number): void {
        status.textContent = normalized() !== query
          ? 'Filtering…'
          : query.length > 0
            ? `${matching} of ${total} ${options.noun}`
            : `${total} ${options.noun}`;
      },
      dispose(): void {
        if (timer !== null) clearTimeout(timer);
      },
    };
  };

  const opsRoot = doc.createElement('div');
  opsRoot.setAttribute(CONTRACT_GRANTS_HOST_ATTR, '');
  opsRoot.setAttribute('data-grant-view', 'ops');
  const opsToolbar = doc.createElement('div');
  opsToolbar.className = 'cg-ops-toolbar';
  opsRoot.appendChild(opsToolbar);
  const opsSidebar = doc.createElement('div');
  opsSidebar.className = 'cg-grant-sidebar';
  opsRoot.appendChild(opsSidebar);
  const opsResults = doc.createElement('div');
  opsResults.className = 'cg-filter-results';
  const operationFilter = mountFilter(opsToolbar, opsResults, {
    label: 'Find an action', noun: 'actions',
    inputAttr: CONTRACT_GRANTS_OP_FILTER_ATTR, statusAttr: CONTRACT_GRANTS_OP_FILTER_STATUS_ATTR,
  });
  const opsNavigation = doc.createElement('nav');
  opsNavigation.className = 'cg-ops-navigation';
  opsNavigation.setAttribute('aria-label', 'Jump to grant section');
  const opsTargets = new Map<string, HTMLElement>();
  const opsJumpButtons = new Map<string, HTMLButtonElement>();
  for (const name of [CONTRACT_GRANTS_AI_TOOLS_GROUP, KIND_TITLE.op, KIND_TITLE.collection]) {
    const button = doc.createElement('button');
    button.setAttribute('type', 'button');
    button.textContent = name;
    button.addEventListener('click', () => {
      const target = opsTargets.get(name);
      if (target === undefined) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start', inline: 'nearest' });
    });
    opsJumpButtons.set(name, button);
    opsNavigation.appendChild(button);
  }
  const opsOverview = doc.createElement('div');
  opsOverview.className = 'cg-grant-overview';
  const opsStatus = doc.createElement('div');
  opsStatus.className = 'cg-ops-status';
  opsOverview.appendChild(opsStatus);
  const opsGuide = doc.createElement('details');
  opsGuide.className = 'cg-ops-guide';
  const opsGuideSummary = doc.createElement('summary');
  opsGuideSummary.textContent = 'How grants work';
  opsGuide.appendChild(opsGuideSummary);
  const opsGuideBody = doc.createElement('div');
  opsGuide.appendChild(opsGuideBody);
  opsOverview.appendChild(opsGuide);
  opsSidebar.appendChild(opsOverview);
  opsSidebar.appendChild(opsNavigation);
  opsRoot.appendChild(opsResults);
  const entitiesRoot = doc.createElement('div');
  entitiesRoot.setAttribute(CONTRACT_GRANTS_HOST_ATTR, '');
  entitiesRoot.setAttribute('data-grant-view', 'entities');
  const recipesRoot = doc.createElement('div');
  recipesRoot.setAttribute(CONTRACT_GRANTS_HOST_ATTR, '');
  recipesRoot.setAttribute('data-grant-view', 'recipes');
  const recipesSidebar = doc.createElement('div');
  recipesSidebar.className = 'cg-grant-sidebar';
  recipesRoot.appendChild(recipesSidebar);
  const recipesResults = doc.createElement('div');
  recipesResults.className = 'cg-filter-results';
  const recipeFilter = mountFilter(recipesSidebar, recipesResults, {
    label: 'Find a recipe', noun: 'recipes',
    inputAttr: CONTRACT_GRANTS_RECIPE_FILTER_ATTR, statusAttr: CONTRACT_GRANTS_RECIPE_FILTER_STATUS_ATTR,
  });
  const recipesOverview = doc.createElement('div');
  recipesOverview.className = 'cg-grant-overview';
  recipesSidebar.appendChild(recipesOverview);
  recipesRoot.appendChild(recipesResults);

  const clearChildren = (node: HTMLElement): void => {
    while (node.firstChild) node.removeChild(node.firstChild);
  };
  const appendLine = (
    parent: HTMLElement,
    attr: string,
    className: string,
    text: string,
  ): HTMLElement => {
    const line = doc.createElement('div');
    line.setAttribute(attr, '');
    line.className = className;
    line.textContent = text;
    parent.appendChild(line);
    return line;
  };

  // ── derivation (the ONE resolver — matches the gate; shared with the
  //    by-PACK view via grant-op-universe.ts) ──────────────────────────
  const outside = (entry: GrantUniverseEntry): boolean => outsidePackAccess(entry, contractId);
  const effective = (entry: GrantUniverseEntry): 'on' | 'off' => {
    if (outside(entry)) return 'off';
    if (
      opts.explicitGrantRowsOnly === true
      || (opts.keyAgreement === true && entry.cli === undefined)
    ) {
      return state.grants.get(entry.entry_key) === true ? 'on' : 'off';
    }
    return effectiveGrantState(entry, contractId, state.grants, state.cliRows);
  };
  const hasExplicit = (entryKey: string): boolean => {
    const entry = state.universe.find((e) => e.entry_key === entryKey);
    if (entry === undefined) return state.grants.has(entryKey);
    return hasExplicitGrant(entry, state.grants, state.cliRows);
  };
  /** D-402 — whether this agreement's key starts and ends jobs: the server's rule over this agreement's rows, so the
   *  note says what the key holds. An older contract's key keeps the tools it was issued with, so it never says it. */
  const agreementGivesJobTools = (): boolean => opts.keyAgreement === true
    && keyChecklistFromAgreementGrants([...state.grants].map(([entry_key, granted]) => ({ entry_key, granted })))[BROWSER_JOB_TOOLS[0]] === true;
  /** D-327 — the recipes named in `could` that this agreement allows, by row. */
  const allowedRecipesAmong = (ids: readonly string[]): GrantUniverseEntry[] => {
    const out: GrantUniverseEntry[] = [];
    for (const id of new Set(ids)) {
      for (const entry of recipesById.get(id) ?? []) {
        if (effective(entry) === 'on') out.push(entry);
      }
    }
    return out;
  };
  /** The name the Recipes tab shows for a covering grant (`<publisher>/<id>`, or the
   *  owner's `recipe.<publisher>/<id>` entry key); the id when no row has it. */
  const recipeNameForGrant = (grant: string): string => {
    const wire = grant.startsWith('recipe.') ? parseGrantEntry(grant).value : grant;
    const id = wire.slice(wire.indexOf('/') + 1);
    const entry = (recipesById.get(id) ?? []).find(
      (e) => parseGrantEntry(e.entry_key).value === wire,
    );
    return entry?.label ?? id;
  };
  /** The AI tool behind a `primitive.<tool>` row, or undefined for any other row. */
  const aiToolGuideFor = (entry: GrantUniverseEntry): Tier1ToolGuide | undefined => {
    if (entry.kind !== 'op' || !entry.entry_key.startsWith('primitive.')) return undefined;
    const tool = entry.entry_key.slice('primitive.'.length);
    return Object.prototype.hasOwnProperty.call(TIER1_TOOL_GUIDE, tool)
      ? (TIER1_TOOL_GUIDE as Readonly<Record<string, Tier1ToolGuide>>)[tool]
      : undefined;
  };
  /** A row's hover text: what it does, and how it joins up with the AI tools. */
  const hoverTextFor = (entry: GrantUniverseEntry): string => {
    const lines: string[] = [];
    if (entry.description !== undefined && entry.description.length > 0) lines.push(entry.description);
    const guide = aiToolGuideFor(entry);
    if (guide !== undefined) {
      if (guide.needs.length > 0) {
        lines.push('Also needs:');
        for (const need of guide.needs) {
          const name = grantSwitchText(need.entry)?.title ?? need.entry;
          lines.push(`• ${name} (${need.entry})${need.when !== undefined ? `, ${need.when}` : ''}`);
        }
      }
      if (guide.note !== undefined) lines.push(guide.note);
    } else {
      // Tools that need it for the same reason share one phrase:
      // "work.search, work.read (for tasks)".
      const groups: Array<{ when: string | undefined; tools: string[] }> = [];
      for (const user of toolsNeedingSwitch(entry.entry_key)) {
        const group = groups.find((g) => g.when === user.when);
        if (group === undefined) groups.push({ when: user.when, tools: [user.tool] });
        else group.tools.push(user.tool);
      }
      if (groups.length > 0) {
        lines.push(`AI tools that need this: ${groups
          .map((g) => `${g.tools.join(', ')}${g.when === undefined ? '' : ` (${g.when})`}`)
          .join('; ')}.`);
      }
    }
    return lines.join('\n');
  };
  const entriesOfKind = (kind: GrantEntryKind): GrantUniverseEntry[] =>
    state.universe.filter((e) => e.kind === kind);
  const entriesOfKinds = (kinds: readonly GrantEntryKind[]): GrantUniverseEntry[] =>
    state.universe.filter((e) => kinds.includes(e.kind));
  const operationMatchesFilter = (entry: GrantUniverseEntry): boolean => {
    if (operationFilter.query.length === 0) return true;
    const haystack = [
      entry.label,
      entry.entry_key,
      entry.group,
      entry.title ?? entry.words ?? '',
      entry.description ?? '',
      entry.ingredientId ?? '',
      entry.risk_tier ?? '',
      entry.cli?.ingredientId ?? '',
      entry.cli?.operationKey ?? '',
    ].join('\n').toLowerCase();
    return haystack.includes(operationFilter.query);
  };
  const peerLabelEntry = (entry_key: string): GrantUniverseEntry | undefined => {
    const parsed = parseGrantEntry(entry_key);
    if (parsed.kind !== 'peer_label' || parsed.value === '') return undefined;
    return {
      entry_key,
      kind: 'peer_label',
      label: parsed.value,
      group: '',
      authorDefault: false,
    };
  };

  // ── render: one toggle-able grant cell ──────────────────────────────
  const renderCell = (parent: HTMLElement, entry: GrantUniverseEntry): void => {
    const eff = effective(entry);
    const explicit = hasExplicit(entry.entry_key);
    const inFlight = pendingCells.has(entry.entry_key);
    // A cli op with no cli.reachability.set caller is read-only (its toggle would
    // no-op); render it disabled so the affordance matches the behaviour.
    const cliInert = entry.cli !== undefined && opts.runCliReachabilitySet === undefined;

    const rowLabel = doc.createElement('label');
    rowLabel.setAttribute(CONTRACT_GRANTS_CELL_ATTR, '');
    rowLabel.setAttribute('data-entry', entry.entry_key);
    rowLabel.setAttribute('data-kind', entry.kind);
    rowLabel.setAttribute('data-effective', eff);
    rowLabel.setAttribute('data-source', explicit ? 'explicit' : 'default');
    rowLabel.className = 'cg-cell';
    // D-310 §6.5 — the pack's Access level leaves the action out here, whatever this contract's own switch says.
    const locked = outside(entry);
    if (locked) rowLabel.setAttribute(CONTRACT_GRANTS_OUTSIDE_ATTR, '');

    const box = doc.createElement('input');
    box.setAttribute('type', 'checkbox');
    box.setAttribute(CONTRACT_GRANTS_CELL_TOGGLE_ATTR, '');
    box.setAttribute('data-entry', entry.entry_key);
    box.setAttribute('data-effective', eff);
    box.className = 'cg-cell-box';
    box.checked = eff === 'on';
    if (inFlight) {
      // Keep the owner in the tab order while the write reconciles. A native
      // disabled checkbox drops focus as soon as this render replaces the
      // initiating node; aria-disabled communicates the lock without severing
      // keyboard ownership. Defensive change handling prevents a second Space
      // press from visually drifting away from the authoritative state.
      box.setAttribute('aria-disabled', 'true');
      box.setAttribute('aria-busy', 'true');
      box.addEventListener('change', () => {
        box.checked = eff === 'on';
      });
    } else if (cliInert || locked) box.setAttribute('disabled', '');
    else
      box.addEventListener('change', () => {
        void runToggle(entry.entry_key);
      });
    rowLabel.appendChild(box);

    const name = doc.createElement('span');
    name.className = 'cg-cell-name';
    name.textContent = entry.label;

    // D-327 follow-on — the owner's words, the id under them, and the whole sentence
    // on hover. The words lead (2026-12-24): someone new reads those. The id stays in
    // the row and in the search, because it is what the docs, the MCP tool list and
    // the audit trail call the switch.
    // ⚠ UNDER, NOT BESIDE: side by side the two shared one line, and on a phone the
    // id broke mid-word ("recipe.sche dule") to make room for its own title.
    const words = entry.title ?? entry.words;
    if (words !== undefined) {
      const text = doc.createElement('span');
      text.className = 'cg-cell-text';
      const title = doc.createElement('span');
      title.setAttribute(CONTRACT_GRANTS_TITLE_ATTR, '');
      title.className = 'cg-cell-title';
      title.textContent = words;
      text.appendChild(title);
      text.appendChild(name);
      rowLabel.appendChild(text);
    } else {
      rowLabel.appendChild(name);
    }
    const hover = hoverTextFor(entry);
    if (hover !== '') rowLabel.title = hover;

    // D-192 Slice 7 — disclose the container reads granting this op TRANSITIVELY
    // admits (e.g. Linear "Create issues" also reads `team.search` to resolve the
    // container). The gateway auto-admits these WITHOUT a separate read grant, so
    // without this the grant is silent. `title` names the exact list ops.
    if (entry.kind === 'op' && entry.also_reads !== undefined && entry.also_reads.length > 0) {
      const refs = [...new Set(entry.also_reads.map((r) => r.ref))];
      const alsoReads = doc.createElement('span');
      alsoReads.setAttribute(CONTRACT_GRANTS_ALSO_READS_ATTR, '');
      alsoReads.setAttribute('data-reads', refs.join(','));
      alsoReads.className = 'cg-also-reads';
      alsoReads.textContent = `also looks at: ${refs.join(', ')}`;
      alsoReads.title =
        `Saying yes to this also lets it read ${entry.also_reads.map((r) => r.list_op).join(', ')} ` +
        `so it can find the right thing. You do not have to say yes twice.`;
      rowLabel.appendChild(alsoReads);
    }

    // ── D-247 D11 — THE OP TOGGLE STOPS LYING ────────────────────────────
    //
    // Under D2 an op can be OFF and still run inside a granted recipe. A row
    // rendering a bare "off" is then a FALSE STATEMENT, and the owner deciding
    // whether to revoke is the person it misleads.
    //
    // ⛔ ONLY RECIPES ALLOWED HERE (D-327). Coverage rides the recipe grant of the
    // agreement the run is made under (`grantingRecipeEntry`), so a recipe this
    // agreement does not allow cannot run the op through it. Naming every
    // installed recipe that could reach the op put the line on nearly every row
    // an owner switched off, about recipes that could not run there at all.
    // ⚠ An older agreement keeps its recipes on its key, which this page does not
    // read; its recipe rows read off, so it shows no line rather than a guess.
    //
    // ⛔ BOTH HALVES OR NEITHER. The static list answers "which recipes COULD
    // reach this"; the count answers "which runs DID", and it counts this
    // agreement's runs only. A row with only the first cannot tell a recipe that
    // ran this morning from one that has not run since it was installed.
    //
    // ⛔ RETENTION IS NOT HISTORY. `data.audit` evicts oldest-first, so the copy
    // says "in the last N days" and never "never used". And when the evidence was
    // not read at all, this renders NOTHING rather than a zero.
    // ⛔ Nor for one the pack's Access level leaves out: a recipe allowed here cannot run it either.
    if (entry.kind === 'op' && eff === 'off' && !locked) {
      const usage = recipeOpUsage.get(entry.entry_key);
      const allowed = usage === undefined ? [] : allowedRecipesAmong(usage.could);
      if (usage !== undefined && (allowed.length > 0 || usage.count > 0)) {
        const days = recipeOpUsageWindowDays ?? 30;
        const used = doc.createElement('span');
        used.setAttribute(CONTRACT_GRANTS_STILL_USED_ATTR, '');
        used.setAttribute(
          'data-could',
          allowed.map((e) => parseGrantEntry(e.entry_key).value).join(','),
        );
        used.setAttribute('data-ran', String(usage.count));
        used.className = 'cg-still-used';
        const allowedNames = allowed.map((e) => e.label);
        const ranVia = usage.recipes
          .map(recipeNameForGrant)
          .filter((name) => !allowedNames.includes(name));
        const parts: string[] = [];
        if (allowedNames.length > 0) {
          parts.push(
            allowedNames.length === 1
              ? `Still runs inside a recipe allowed here: ${allowedNames[0]}.`
              : `Still runs inside ${allowedNames.length} recipes allowed here: ${allowedNames.join(', ')}.`,
          );
        }
        parts.push(
          usage.count > 0
            ? `Ran ${usage.count === 1 ? 'once' : `${usage.count} times`} here in the last ${days} days`
              + (ranVia.length > 0 ? `, inside ${ranVia.join(', ')}.` : '.')
            : `Not run here in the last ${days} days.`,
        );
        used.textContent = parts.join(' ');
        used.title =
          'Switching an action off stops the AI using it on its own. A recipe allowed '
          + 'here can still run it as one of its steps, and asks you first like any other '
          + 'step that changes something. To stop that too, switch the recipe off under '
          + `Recipes. Runs older than ${days} days are not kept, so "not run" covers the `
          + `last ${days} days only.`;
        rowLabel.appendChild(used);
      }
    }

    const source = doc.createElement('span');
    source.setAttribute(CONTRACT_GRANTS_SOURCE_ATTR, '');
    source.setAttribute('data-source', explicit && !locked ? 'explicit' : 'default');
    source.className = 'cg-source';
    source.textContent = locked ? OUTSIDE_PACK_ACCESS_TAG : explicit ? 'set' : 'default';
    rowLabel.appendChild(source);

    renderedCellToggles.set(entry.entry_key, box);
    parent.appendChild(rowLabel);

    const guide = aiToolGuideFor(entry);
    if (guide !== undefined && (guide.needs.length > 0 || guide.note !== undefined)) {
      parent.appendChild(renderNeeds(entry, guide, toolNeedsStatus(entry, guide.needs)));
    }
    const needs = recipeNeedsOf(entry);
    if (needs.length > 0) parent.appendChild(renderNeeds(entry, { needs }, recipeNeedsStatus(entry, needs)));
  };

  /** What a recipe needs beside its own switch. ⛔ Only on an app's contract: a data switch limits no run of the
   *  owner's own, and none that comes in by a public form or a webhook. */
  const recipeNeedsOf = (entry: GrantUniverseEntry): readonly GrantRecipeNeed[] => {
    if (entry.kind !== 'recipe' || contractId === OWNER_CONTRACT_ID || opts.explicitGrantRowsOnly === true) return [];
    const wire = parseGrantEntry(entry.entry_key).value;
    return recipeNeeds.get(wire.slice(wire.indexOf('/') + 1)) ?? [];
  };

  const needIsOn = (need: { readonly entry: string }): boolean => {
    const target = entryByKey.get(need.entry);
    return target !== undefined && effective(target) === 'on';
  };
  const needTitle = (need: { readonly entry: string }): string => grantSwitchText(need.entry)?.title ?? need.entry;

  interface NeedsStatus { readonly state: 'blocked' | 'works'; readonly text: string }

  /** The owner, 2026-11-21 — while the tool is on, what it can do. */
  const toolNeedsStatus = (tool: GrantUniverseEntry, needs: readonly Tier1ToolNeed[]): NeedsStatus | undefined => {
    if (effective(tool) !== 'on') return undefined;
    const perKind = needs.filter((need) => need.kind !== undefined);
    const missing = needs.filter((need) => need.kind === undefined && !needIsOn(need)).map(needTitle);
    const working = perKind.filter(needIsOn).map(needTitle);
    const noKind = perKind.length > 0 && working.length === 0;
    if (missing.length > 0 || noKind) {
      const until = [...(missing.length > 0 ? [missing.join(' and ')] : []), ...(noKind ? ['one switch per kind below'] : [])];
      return { state: 'blocked', text: `Every call is refused until ${until.join(', and ')} is on.` };
    }
    return perKind.length > 0 ? { state: 'works', text: `Works for: ${working.join(', ')}.` } : undefined;
  };

  /** While the recipe is on: which of its runs its contract refuses. One use of a step says what for on its own
   *  button ("to attach files"), so it is no warning. */
  const recipeNeedsStatus = (recipe: GrantUniverseEntry, needs: readonly GrantRecipeNeed[]): NeedsStatus | undefined => {
    if (effective(recipe) !== 'on') return undefined;
    const missing = needs.filter((need) => need.when === undefined && !needIsOn(need));
    const always = missing.filter((need) => need.always);
    const named = always.length > 0 ? always : missing;
    if (named.length === 0) return undefined;
    return { state: 'blocked', text: `${always.length > 0 ? 'Every run is' : 'Some runs are'} refused until `
      + `${named.map(needTitle).join(' and ')} ${named.length === 1 ? 'is' : 'are'} on.` };
  };

  // ── render: what else an AI tool or a recipe needs (D-327 follow-on) ──
  //
  // ⛔ OUTSIDE THE ROW'S <label>, NOT INSIDE IT. A button nested in the label of
  // another control is interactive content inside a label, which screen readers
  // announce as one confusing control; as a sibling it is its own button.
  //
  // ⛔ THE SAME SWITCH AS ITS OWN ROW, NOT A COPY. A click runs `runToggle` on the
  // needed entry, so the line and the row below can never disagree.
  const renderNeeds = (
    tool: GrantUniverseEntry, guide: Pick<Tier1ToolGuide, 'needs' | 'note'>, said: NeedsStatus | undefined,
  ): HTMLElement => {
    const line = doc.createElement('div');
    line.setAttribute(CONTRACT_GRANTS_NEEDS_ATTR, '');
    line.setAttribute('data-entry', tool.entry_key);
    line.className = 'cg-needs';
    // The owner, 2026-11-21 — the binding made plain. A switch every call needs is "Also needs"; a switch for one
    // kind of item is one of "One switch per kind", which the tool cannot do without (`work.create` alone adds
    // nothing: live, an app saw it listed and every task refused).
    const plain = guide.needs.filter((need) => need.kind === undefined);
    const perKind = guide.needs.filter((need) => need.kind !== undefined);
    if (said !== undefined) {
      const status = doc.createElement('span');
      status.setAttribute(CONTRACT_GRANTS_NEEDS_STATUS_ATTR, '');
      status.setAttribute('data-state', said.state);
      status.setAttribute('role', 'status');
      status.className = 'cg-needs-status';
      status.textContent = said.text;
      line.appendChild(status);
    }
    const heading = (text: string): void => {
      const label = doc.createElement('span');
      label.className = 'cg-needs-label';
      label.textContent = text;
      line.appendChild(label);
    };
    for (const need of [...plain, ...perKind]) {
      if (need === plain[0]) heading('Also needs:');
      if (need === perKind[0]) heading('One switch per kind:');
      const target = entryByKey.get(need.entry);
      const on = needIsOn(need);
      const name = needTitle(need);
      const button = doc.createElement('button');
      button.setAttribute('type', 'button');
      button.setAttribute(CONTRACT_GRANTS_NEED_ATTR, '');
      button.setAttribute('data-entry', need.entry);
      button.setAttribute('data-tool', tool.entry_key);
      button.setAttribute('data-effective', on ? 'on' : 'off');
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      button.className = 'cg-need';
      // A need for one kind of item is named by its title alone ("Your tasks"); a
      // condition the title does not say is shown with it ("to list attachments").
      const when = need.when !== undefined && need.kind === undefined ? ` (${need.when})` : '';
      button.textContent = `${on ? '✓' : '+'} ${name}${when}`;
      if (target === undefined) {
        button.setAttribute('disabled', '');
        button.title = `${need.entry} is not on this page.`;
      } else {
        button.title = `${need.entry} is ${on ? 'on' : 'off'}. Click to switch it ${on ? 'off' : 'on'}.`;
        if (pendingCells.has(need.entry)) {
          button.setAttribute('aria-disabled', 'true');
          button.setAttribute('aria-busy', 'true');
        } else {
          button.addEventListener('click', () => { void runToggle(need.entry); });
        }
      }
      renderedNeedButtons.set(`${tool.entry_key}::${need.entry}`, button);
      line.appendChild(button);
    }
    if (guide.note !== undefined) {
      const note = doc.createElement('span');
      note.className = 'cg-needs-note';
      note.textContent = guide.note;
      line.appendChild(note);
    }
    return line;
  };

  const registerOpsTarget = (name: string, heading: HTMLElement): void => {
    if (opsTargets.has(name)) return;
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '3');
    heading.setAttribute('tabindex', '-1');
    opsTargets.set(name, heading);
  };

  /** A person's phone holds this contract's key as well as an AI app does. */
  const kindTitle = (kind: GrantEntryKind): string =>
    kind === 'recipe' && opts.keyAgreement === true ? 'Recipes it can run' : KIND_TITLE[kind];

  // ── render: a kind sub-group ────────────────────────────────────────
  const renderKindGroup = (
    parent: HTMLElement,
    kind: GrantEntryKind,
    visibleEntries?: ReadonlyArray<GrantUniverseEntry>,
  ): void => {
    const entries = visibleEntries === undefined
      ? entriesOfKind(kind)
      : visibleEntries.filter((entry) => entry.kind === kind);
    if (entries.length === 0) return;
    const group = doc.createElement('div');
    group.setAttribute(CONTRACT_GRANTS_KIND_GROUP_ATTR, '');
    group.setAttribute('data-kind', kind);
    group.className = 'cg-kind';
    const heading = doc.createElement('div');
    heading.className = 'cg-kind-name';
    heading.textContent = kindTitle(kind);
    group.appendChild(heading);
    if (parent === opsResults && kind === 'collection') registerOpsTarget(KIND_TITLE.collection, heading);

    if (kind === 'op' || kind === 'collection') {
      // Ops AND collection fences nest under their ENTITY group.
      let currentGroup: string | null = null;
      let groupBody: HTMLElement = group;
      for (const entry of entries) {
        if (entry.group !== currentGroup) {
          currentGroup = entry.group;
          const sub = doc.createElement('div');
          sub.className = 'cg-op-ingredient';
          const subName = doc.createElement('div');
          subName.className = 'cg-op-ingredient-name';
          subName.textContent = entry.group;
          sub.appendChild(subName);
          if (parent === opsResults && kind === 'op') {
            const section = entry.group === CONTRACT_GRANTS_AI_TOOLS_GROUP ? CONTRACT_GRANTS_AI_TOOLS_GROUP : KIND_TITLE.op;
            registerOpsTarget(section, subName);
          }
          if (entry.group === CONTRACT_GRANTS_AI_TOOLS_GROUP && opts.keyKeepsItsTools === true) {
            const note = doc.createElement('p');
            note.className = 'cg-ai-tools-note';
            note.textContent = KEY_KEEPS_ITS_TOOLS;
            sub.appendChild(note);
          }
          if (entries.some((e) => e.group === entry.group && outside(e))) {
            const note = doc.createElement('p');
            note.setAttribute(CONTRACT_GRANTS_OUTSIDE_NOTE_ATTR, '');
            note.className = 'cg-ai-tools-note';
            note.textContent = OUTSIDE_PACK_ACCESS_NOTE;
            sub.appendChild(note);
          }
          group.appendChild(sub);
          groupBody = sub;
        }
        renderCell(groupBody, entry);
      }
    } else {
      for (const entry of entries) renderCell(group, entry);
    }
    parent.appendChild(group);
  };

  const renderRecipePublishers = (
    root: HTMLElement,
    entries: readonly GrantUniverseEntry[],
  ): void => {
    const publishers = new Map<string, HTMLElement>();
    for (const entry of entries) {
      let section = publishers.get(entry.group);
      if (section === undefined) {
        section = doc.createElement('section');
        section.className = 'cg-kind cg-recipe-publisher';
        section.setAttribute(CONTRACT_GRANTS_KIND_GROUP_ATTR, '');
        section.setAttribute('data-kind', 'recipe');
        const heading = doc.createElement('h3');
        heading.textContent = entry.group;
        section.appendChild(heading);
        publishers.set(entry.group, section);
        root.appendChild(section);
      }
      renderCell(section, entry);
    }
  };

  // ── render: what is on, by name ─────────────────────────────────────
  /** Section → names, in the order of the list. A pack's operation has no plain name of its own, so a pack's
   *  operations are counted under the pack's name. */
  const namesOfWhatIsOn = (granted: readonly GrantUniverseEntry[]): Map<string, string[]> => {
    const sections = new Map<string, string[]>();
    const say = (section: string, name: string): void => {
      sections.set(section, [...(sections.get(section) ?? []), name]);
    };
    const packs = new Set<string>();
    for (const entry of granted) {
      const aiTool = entry.group === CONTRACT_GRANTS_AI_TOOLS_GROUP;
      if (aiTool && opts.keyKeepsItsTools === true) continue;
      if (entry.kind === 'op' && entry.title === undefined) {
        if (packs.has(entry.group)) continue;
        packs.add(entry.group);
        const count = granted.filter((e) => e.kind === 'op' && e.title === undefined && e.group === entry.group).length;
        say(KIND_TITLE.op, `${entry.group} (${count} ${count === 1 ? 'action' : 'actions'})`);
        continue;
      }
      // On, but refused until a switch it needs is on too: the row says which one.
      const needs = aiToolGuideFor(entry)?.needs;
      const status = needs !== undefined ? toolNeedsStatus(entry, needs) : recipeNeedsStatus(entry, recipeNeedsOf(entry));
      say(aiTool ? CONTRACT_GRANTS_AI_TOOLS_GROUP : kindTitle(entry.kind),
        `${entry.title ?? entry.words ?? entry.label}${status?.state === 'blocked' ? ' (needs another switch)' : ''}`);
    }
    return sections;
  };

  /** One per tab, kept across renders, so it stays open or closed as the reader left it. */
  const onLists = new Map<HTMLElement, { details: HTMLDetailsElement; summary: HTMLElement; names: HTMLElement }>();
  const addOnList = (overview: HTMLElement, open: boolean) => {
    const details = doc.createElement('details');
    details.className = 'cg-on';
    details.open = open;
    const summary = doc.createElement('summary');
    summary.setAttribute(CONTRACT_GRANTS_SUMMARY_ATTR, '');
    summary.className = 'cg-summary';
    details.appendChild(summary);
    const names = doc.createElement('div');
    details.appendChild(names);
    const list = { details, summary, names };
    onLists.set(overview, list);
    return list;
  };
  const renderWhatIsOn = (
    overview: HTMLElement, granted: readonly GrantUniverseEntry[], count: string, aiToolsHere: boolean,
  ): void => {
    const { details, summary, names } = onLists.get(overview)
      ?? addOnList(overview, granted.length <= CONTRACT_GRANTS_NAMED_AT_ONCE);
    summary.textContent = count;
    clearChildren(names);
    const line = (section: string, text: string): void => {
      const row = appendLine(names, CONTRACT_GRANTS_ON_LINE_ATTR, 'cg-on-line', '');
      const heading = doc.createElement('span');
      heading.className = 'cg-on-section';
      heading.textContent = section === '' ? '' : `${section}: `;
      row.appendChild(heading);
      const said = doc.createElement('span');
      said.textContent = text;
      row.appendChild(said);
    };
    if (aiToolsHere && opts.keyKeepsItsTools === true) line('', KEY_KEEPS_ITS_TOOLS);
    const sections = namesOfWhatIsOn(granted);
    for (const [section, said] of sections) line(section, said.join(' · '));
    if (sections.size === 0) line('', CONTRACT_GRANTS_NOTHING_ON);
    overview.appendChild(details);
  };

  // ── render: one tab root ────────────────────────────────────────────
  const renderInto = (
    root: HTMLElement,
    kinds: readonly GrantEntryKind[],
    emptyNote: string,
    /** The two-axis note for Ops and Recipes. */
    axisNote?: string,
  ): void => {
    clearChildren(root);
    const filterOperations = root === opsResults;
    const recipeView = root === recipesResults;
    const overview = filterOperations ? opsStatus : recipeView ? recipesOverview : root;
    if (overview !== root) clearChildren(overview);

    // Until the first list arrives there is no count to give: "0 recipes" would say there are none.
    const waiting = state.phase === 'loading' && state.universe.length === 0;
    const allScoped = entriesOfKinds(kinds);
    let scoped = allScoped;
    if (filterOperations) {
      scoped = allScoped.filter((entry) => entry.kind !== 'op' || operationMatchesFilter(entry));
      if (!waiting) operationFilter.updateStatus(allScoped.length, scoped.length);
      opsGuide.hidden = allScoped.length === 0;
      clearChildren(opsGuideBody);
    }
    if (recipeView) {
      const query = recipeFilter.query;
      if (query !== '') {
        scoped = allScoped.filter((entry) =>
          entry.label.toLowerCase().includes(query) || entry.entry_key.toLowerCase().includes(query));
      }
      if (!waiting) recipeFilter.updateStatus(allScoped.length, scoped.length);
    }

    if (state.error !== null) {
      const error = appendLine(
        overview,
        CONTRACT_GRANTS_ERROR_ATTR,
        'cg-error',
        state.error,
      );
      if (recipeView) error.setAttribute('role', 'alert');
    }

    if (waiting) {
      appendLine(overview, CONTRACT_GRANTS_LOADING_ATTR, 'cg-loading', 'Loading what you have said yes to…');
      return;
    }

    if (allScoped.length === 0) {
      if (state.error === null) {
        appendLine(root, CONTRACT_GRANTS_EMPTY_ATTR, 'cg-empty', emptyNote);
      }
      return;
    }
    const granted = allScoped.filter((entry) => effective(entry) === 'on');
    const count = `${granted.length} of ${allScoped.length} granted`;
    renderWhatIsOn(
      overview, granted,
      filterOperations && operationFilter.query.length > 0 ? `${count} · ${scoped.length} matching` : count,
      allScoped.some((entry) => entry.group === CONTRACT_GRANTS_AI_TOOLS_GROUP),
    );

    if (axisNote !== undefined) {
      appendLine(filterOperations ? opsGuideBody : overview, CONTRACT_GRANTS_AXIS_NOTE_ATTR, 'cg-axis-note', axisNote);
      if (filterOperations && allScoped.some((entry) => entry.kind === 'op' && entry.group === CONTRACT_GRANTS_AI_TOOLS_GROUP)) {
        appendLine(opsGuideBody, CONTRACT_GRANTS_AI_TOOLS_NOTE_ATTR, 'cg-axis-note', CONTRACT_GRANTS_AI_TOOLS_NOTE);
        if (opts.keyKeepsItsTools === true) {
          appendLine(opsGuideBody, CONTRACT_GRANTS_OLDER_KEY_NOTE_ATTR, 'cg-axis-note', CONTRACT_GRANTS_OLDER_KEY_NOTE);
        }
      }
      // D-402 — the Ops and Recipes tabs hold the browser tools, which bring the job tools with them.
      if (agreementGivesJobTools()) {
        appendLine(overview, CONTRACT_GRANTS_JOB_TOOLS_NOTE_ATTR, 'cg-axis-note', CONTRACT_GRANTS_JOB_TOOLS_NOTE);
      }
    }

    if (scoped.length === 0) {
      const filter = recipeView ? recipeFilter : operationFilter;
      appendLine(
        root,
        CONTRACT_GRANTS_EMPTY_ATTR,
        'cg-empty',
        `No ${recipeView ? 'recipes' : 'actions'} match “${filter.input.value.trim()}”.`,
      );
      return;
    }

    if (recipeView && recipesUseSidebar()) renderRecipePublishers(root, scoped);
    else for (const kind of kinds) renderKindGroup(root, kind, scoped);
  };

  const render = (): void => {
    if (disposed) return;
    const activeElement = (
      doc as unknown as { activeElement?: HTMLElement | null }
    ).activeElement ?? null;
    const focusedEntry = activeElement?.hasAttribute?.(
      CONTRACT_GRANTS_CELL_TOGGLE_ATTR,
    ) === true
      ? activeElement.getAttribute('data-entry')
      : null;
    const focusedNeed = activeElement?.hasAttribute?.(CONTRACT_GRANTS_NEED_ATTR) === true
      ? `${activeElement.getAttribute('data-tool') ?? ''}::${activeElement.getAttribute('data-entry') ?? ''}`
      : null;
    const focusedSection = [...opsTargets].find(([, target]) => target === activeElement)?.[0];
    const focusedCount = [...onLists.values()].find(({ summary }) => summary === activeElement)?.summary;
    opsTargets.clear();
    entryByKey = new Map(state.universe.map((e) => [e.entry_key, e]));
    renderedNeedButtons.clear();
    renderedCellToggles.clear();
    renderInto(
      opsResults,
      OPS_KINDS,
      'This server has no actions yet.',
      CONTRACT_GRANTS_AXIS_NOTE,
    );
    opsNavigation.hidden = opsTargets.size === 0;
    for (const [name, button] of opsJumpButtons) {
      button.hidden = !opsTargets.has(name);
      if (button.hidden && button === activeElement) operationFilter.input.focus();
    }
    if (focusedSection !== undefined) {
      (opsTargets.get(focusedSection) ?? operationFilter.input).focus();
    }
    if (contractId !== OWNER_CONTRACT_ID) {
      const labelForm = doc.createElement('div');
      labelForm.className = 'cg-peer-label-form';
      const labelInput = doc.createElement('input');
      labelInput.setAttribute('type', 'text');
      labelInput.setAttribute(CONTRACT_GRANTS_PEER_LABEL_INPUT_ATTR, '');
      labelInput.setAttribute('maxlength', String(PEER_ASK_LABEL_MAX));
      labelInput.setAttribute('placeholder', 'Question label');
      labelInput.setAttribute('aria-label', 'What this peer may call its question');
      labelInput.value = peerLabelDraft;
      labelInput.addEventListener('input', () => {
        peerLabelDraft = labelInput.value;
        peerLabelError = null;
      });
      labelForm.appendChild(labelInput);
      const addLabel = doc.createElement('button');
      addLabel.setAttribute('type', 'button');
      addLabel.setAttribute(CONTRACT_GRANTS_PEER_LABEL_ADD_ATTR, '');
      addLabel.textContent = peerLabelAdding ? 'Adding…' : 'Grant label';
      if (peerLabelAdding) addLabel.setAttribute('disabled', '');
      addLabel.addEventListener('click', () => { void runAddPeerLabel(peerLabelDraft); });
      labelForm.appendChild(addLabel);
      if (peerLabelError !== null) {
        appendLine(
          labelForm,
          CONTRACT_GRANTS_PEER_LABEL_ERROR_ATTR,
          'cg-peer-label-error',
          peerLabelError,
        );
      }
      opsResults.appendChild(labelForm);
    }
    renderInto(
      entitiesRoot,
      ENTITIES_KINDS,
      'This server has no collections or topics yet.',
    );
    renderInto(
      recipesResults,
      RECIPE_KINDS,
      'You have no Recipes yet. Install a Pack, or write one in the Kitchen.',
      // ⚠ The two-axis note, because the row is otherwise read as approval.
      // A recipe grant makes the recipe REACHABLE; one that changes something
      // asks before its first run unless the owner said "Always" (D-402 §7.6),
      // which switching it off ends (D-420 §10). Turning one off does not turn
      // its operations off (D3/D4).
      `Switching a Recipe on lets ${opts.keyAgreement === true ? 'whoever has this contract’s key' : 'the AI'} find it and run it. `
      + 'One that changes something asks you first, unless you said “Always” for it. Switching it off ends that “Always”. '
      + 'You can switch its individual actions off under Actions.',
    );
    focusedCount?.focus({ preventScroll: true });
    if (focusedEntry !== null) {
      const replacement = renderedCellToggles.get(focusedEntry);
      if (replacement !== undefined && !replacement.disabled) {
        try {
          replacement.focus({ preventScroll: true });
        } catch {
          // Reduced/fake DOMs keep focus restoration best-effort.
        }
      }
    }
    if (focusedNeed !== null) {
      const replacement = renderedNeedButtons.get(focusedNeed);
      if (replacement !== undefined && !replacement.disabled) {
        try {
          replacement.focus({ preventScroll: true });
        } catch {
          // Reduced/fake DOMs keep focus restoration best-effort.
        }
      }
    }
  };

  /** The list stays where it is on the screen, so the row just pressed is still under the finger. In a narrow window
   *  the names of what is on stand above it, and a switch makes them a line longer or shorter. And the browser lays
   *  the page out while the list is half gone (a switch among the Collections holds the focus), which loses its place. */
  const renderWithListInPlace = (): void => {
    const listTop = (): number => [opsRoot, entitiesRoot, recipesRoot].reduce((sum, root) =>
      sum + (root.querySelector(`[${CONTRACT_GRANTS_KIND_GROUP_ATTR}]`)?.getBoundingClientRect?.().top ?? 0), 0);
    const before = listTop();
    render();
    const page = [opsRoot, entitiesRoot, recipesRoot]
      .map((root) => root.closest?.('[data-recued-webclient-content]')).find((el) => el != null);
    if (page) page.scrollTop += listTop() - before;
  };

  const onRecipeLayoutChange = (): void => {
    const hadFocus = recipesRoot.contains(doc.activeElement);
    render();
    if (!hadFocus) return;
    if (!recipesRoot.contains(doc.activeElement)) recipeFilter.input.focus({ preventScroll: true });
    doc.activeElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
  };
  opts.recipeFilterMedia?.addEventListener?.('change', onRecipeLayoutChange);

  // ── load ────────────────────────────────────────────────────────────
  const doRefresh = (): Promise<void> => {
    const gen = ++loadGeneration;
    pendingLoad = (async () => {
      const [catalogR, registryR, grantsR, cliR, usageR, recipesR] = await Promise.allSettled([
        opts.runCatalogOperations
          ? opts.runCatalogOperations()
          : Promise.resolve(undefined),
        opts.runRegistryDescribe
          ? opts.runRegistryDescribe()
          : Promise.resolve(undefined),
        opts.runGrantRead({ contract_id: contractId }),
        opts.explicitGrantRowsOnly !== true && opts.runCliReachabilityList
          ? opts.runCliReachabilityList()
          : Promise.resolve(undefined),
        // D-247 D11 — evidence for the op row. ⚠ NOT part of the load's spine: a
        // failure here must not blank the grant matrix, so it is read
        // best-effort and its absence renders as no line rather than a zero.
        opts.runRecipeOpUsage
          ? opts.runRecipeOpUsage({ contract_id: contractId })
          : Promise.resolve(undefined),
        // D-247 — the recipe half of the UNIVERSE. Same optionality as the
        // catalog/registry slices above: a failure drops the slice rather than
        // failing the load, and the Recipes tab then renders its empty note.
        opts.runRecipeList ? opts.runRecipeList() : Promise.resolve(undefined),
      ]);
      if (disposed || gen !== loadGeneration) return;

      // D-247 D11 — index the evidence by op. A rejected read leaves the map
      // EMPTY, which the renderer treats as "not computed" (no line) rather than
      // "no usage" (a zero the owner would read as proof).
      recipeOpUsage = new Map();
      recipeOpUsageWindowDays = null;
      recipeNeeds = new Map();
      if (usageR.status === 'fulfilled' && usageR.value !== undefined) {
        for (const { recipe_id, switches } of usageR.value.needs ?? []) recipeNeeds.set(recipe_id, switches);
        recipeOpUsageWindowDays = usageR.value.window_days;
        for (const row of usageR.value.operations) recipeOpUsage.set(row.operation_id, row);
      }

      const errors: string[] = [];
      const catalog = catalogR.status === 'fulfilled' ? catalogR.value : undefined;
      if (catalogR.status === 'rejected') errors.push(errMessage(catalogR.reason));
      const registry = registryR.status === 'fulfilled' ? registryR.value : undefined;
      if (registryR.status === 'rejected') errors.push(errMessage(registryR.reason));

      const recipeList = recipesR.status === 'fulfilled' ? recipesR.value : undefined;
      if (recipesR.status === 'rejected') errors.push(errMessage(recipesR.reason));
      const universe = buildUniverse(catalog, registry, recipeList).filter(
        (entry) =>
          (opts.explicitGrantRowsOnly !== true || entry.cli === undefined)
          && !(
            opts.keyAgreement === true
            && entry.kind === 'op'
            && isRegisteredKernelOp(entry.label)
            && !isGrantableKernelOp(entry.label)
          ),
      );
      recipesById = new Map();
      for (const entry of universe) {
        if (entry.kind !== 'recipe') continue;
        const wire = parseGrantEntry(entry.entry_key).value;
        const id = wire.slice(wire.indexOf('/') + 1);
        recipesById.set(id, [...(recipesById.get(id) ?? []), entry]);
      }
      if (grantsR.status === 'fulfilled') {
        const known = new Set(universe.map((entry) => entry.entry_key));
        for (const row of grantsR.value.grants) {
          if (known.has(row.entry_key)) continue;
          const entry = peerLabelEntry(row.entry_key);
          if (entry === undefined) continue;
          universe.push(entry);
          known.add(row.entry_key);
        }
      }

      // The contract's own grant rows are the load's spine — a failure here is a
      // top-level error (the cells would be unanchored author-defaults only).
      // BUT a cell write reconciling concurrently is AUTHORITATIVE for this
      // contract: if any write is in flight, carry the live (reconciling) grants
      // forward instead of this possibly-pre-write snapshot, so an interleaved
      // refresh can never clobber a write's result in the microtask tail before
      // the write's finally-bump lands (the global grant-matrix panel's
      // `contractHasPendingCell` carry-forward, single-contract form).
      let grants: ReadonlyMap<string, boolean> = state.grants;
      if (pendingCells.size > 0) {
        grants = state.grants;
      } else if (grantsR.status === 'fulfilled') {
        const m = new Map<string, boolean>();
        for (const g of grantsR.value.grants) m.set(g.entry_key, g.granted);
        grants = m;
      } else {
        errors.push(errMessage(grantsR.reason));
      }

      // CLI ops resolve against cli_reachability (same pending-write carry-forward
      // as `grants`). A failed/absent cli read is SOFT — cli ops fall back to the
      // fail-closed off state; it does not error the whole panel (unlike the grant
      // spine), so a server without the cli caller still renders the op axis.
      let cliRows: ReadonlyMap<string, boolean> = state.cliRows;
      if (pendingCells.size === 0 && cliR.status === 'fulfilled' && cliR.value !== undefined) {
        cliRows = cliRowsForPrincipal(cliR.value.rows, contractId);
      }

      state = {
        ...state,
        phase: errors.length > 0 ? 'error' : 'ready',
        universe,
        grants,
        cliRows,
        error: errors.length > 0 ? `Recued could not load what you have said yes to: ${errors.join('; ')}` : null,
      };
      render();
    })();
    return pendingLoad;
  };

  /** Re-read this contract's explicit grant rows into `state.grants` — the
   *  reconciling read after a write, so a partial/failed write can't leave a
   *  stale on-screen state. */
  const reloadGrants = async (): Promise<void> => {
    const res = await opts.runGrantRead({ contract_id: contractId });
    if (disposed) return;
    const m = new Map<string, boolean>();
    for (const g of res.grants) m.set(g.entry_key, g.granted);
    state = { ...state, grants: m };
  };

  const runAddPeerLabel = async (rawLabel: string): Promise<void> => {
    if (peerLabelAdding) return;
    const label = rawLabel.trim();
    if (label === '' || label.length > PEER_ASK_LABEL_MAX) {
      peerLabelError = `Give it a name between 1 and ${PEER_ASK_LABEL_MAX} letters long.`;
      render();
      return;
    }
    const entryKey = peerLabelGrantEntry(label);
    peerLabelAdding = true;
    peerLabelError = null;
    render();
    try {
      await opts.runGrantWrite({ contract_id: contractId, entry_key: entryKey, granted: true });
      if (disposed) return;
      await reloadGrants();
      if (disposed) return;
      if (!state.universe.some((entry) => entry.entry_key === entryKey)) {
        const entry = peerLabelEntry(entryKey);
        if (entry !== undefined) state = { ...state, universe: [...state.universe, entry] };
      }
      peerLabelDraft = '';
    } catch (err) {
      if (!disposed) peerLabelError = errMessage(err);
    } finally {
      peerLabelAdding = false;
      if (!disposed) render();
    }
  };

  /** Re-read this contract's cli_reachability rows into `state.cliRows` — the
   *  reconciling read after a CLI op toggle (the cli analog of reloadGrants). */
  const reloadCliRows = async (): Promise<void> => {
    if (opts.runCliReachabilityList === undefined) return;
    const res = await opts.runCliReachabilityList();
    if (disposed) return;
    state = { ...state, cliRows: cliRowsForPrincipal(res.rows, contractId) };
  };

  const runToggle = async (entryKey: string): Promise<void> => {
    if (pendingCells.has(entryKey)) return;
    const entry = state.universe.find((e) => e.entry_key === entryKey);
    if (entry === undefined) return;
    const cli = entry.cli;
    // A CLI op routes to cli_reachability; with no set caller its toggle is inert
    // (the cell also renders disabled), so bail before touching pending state.
    if (cli !== undefined && opts.runCliReachabilitySet === undefined) return;
    if (outside(entry)) return;

    // Toggle relative to the current EFFECTIVE state (the same resolver the cell
    // renders), so the write target is correct whether the prior value came from
    // an explicit row or the per-(entry × contract) author default. Always write
    // the explicit boolean (unambiguous + idempotent); the gate reads
    // `explicit ?? default` either way.
    const target = effective(entry) !== 'on';

    pendingCells.add(entryKey);
    // Invalidate any in-flight full load so its snapshot can't clobber the
    // reconciling re-read below.
    loadGeneration += 1;
    if (state.error !== null) state = { ...state, error: null };
    renderWithListInPlace();
    try {
      if (cli !== undefined) {
        // CLI op — write the cli_reachability allowlist (principal = contractId),
        // NOT contract_grant (which the cli gate never reads). `operation_id` is
        // the manifest MAP KEY (cli.operationKey), NOT the qualified entry label,
        // so it matches the rows the gateway + cli-tool-universe key on. The
        // no-caller case returned above.
        await opts.runCliReachabilitySet!({
          principal: contractId,
          ingredient_id: cli.ingredientId,
          operation_id: cli.operationKey,
          allowed: target,
        });
        if (disposed) return;
        await reloadCliRows();
      } else {
        await opts.runGrantWrite({ contract_id: contractId, entry_key: entryKey, granted: target });
        if (disposed) return;
        opts.onGrantWritten?.(entryKey);
        await reloadGrants();
      }
      if (disposed) return;
    } catch (err) {
      if (disposed) return;
      state = { ...state, error: `Recued could not change that: ${errMessage(err)}` };
    } finally {
      pendingCells.delete(entryKey);
      // The "write epoch" backstop: bump again so a refresh that STARTED during
      // this write is invalidated and can't apply a pre-reconcile snapshot.
      loadGeneration += 1;
      if (!disposed) renderWithListInPlace();
    }
  };

  // ── live coherence ──────────────────────────────────────────────────
  const broadcastUnsubscribers: Array<() => void> = [];
  if (opts.subscribe) {
    broadcastUnsubscribers.push(
      opts.subscribe('contract.contract_definition_changed', () => {
        if (disposed) return;
        void doRefresh();
      }),
    );
  }

  // ── initial paint + seed load ───────────────────────────────────────
  render();
  void doRefresh();

  return {
    opsRoot,
    opsToolbar,
    entitiesRoot,
    recipesRoot,
    getState: () => state.phase,
    getError: () => state.error,
    getEntries: () => state.universe,
    getEffective: (entryKey) => {
      const entry = state.universe.find((e) => e.entry_key === entryKey);
      return entry === undefined ? 'off' : effective(entry);
    },
    isExplicit: (entryKey) => hasExplicit(entryKey),
    getOperationFilter: () => operationFilter.query,
    toggleEntry: (entryKey) => runToggle(entryKey),
    addPeerLabel: (label) => runAddPeerLabel(label),
    refresh: () => doRefresh(),
    whenLoaded: () => pendingLoad,
    hasInFlightWork: () => pendingCells.size > 0 || peerLabelAdding,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      operationFilter.dispose();
      recipeFilter.dispose();
      opts.recipeFilterMedia?.removeEventListener?.('change', onRecipeLayoutChange);
      for (const unsub of broadcastUnsubscribers) {
        try {
          unsub();
        } catch {
          /* swallow per-handle teardown failures */
        }
      }
      broadcastUnsubscribers.length = 0;
      for (const root of [opsRoot, entitiesRoot, recipesRoot]) {
        const parent = root.parentNode as { removeChild?: (c: unknown) => void } | null;
        try {
          parent?.removeChild?.(root);
        } catch {
          /* a detached / fake-DOM root may throw — ignore */
        }
      }
    },
  };
};

// ════════════════════════════════════════════════════════════════
// Styles — scoped under [data-recued-contract-grants]; the route joins
// this into its one style bundle.
// ════════════════════════════════════════════════════════════════

export const CONTRACT_GRANTS_PANEL_STYLES = `
[${CONTRACT_GRANTS_HOST_ATTR}],
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-filter-results,
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-kind {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-op-ingredient {
  box-sizing: border-box;
  min-width: 0;
  max-width: calc(100% - 6px);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-filter-bar {
  box-sizing: border-box;
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 2px 0 10px;
  background: var(--surface, Canvas);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-filter-input {
  box-sizing: border-box;
  flex: 1 1 150px;
  width: min(100%, 440px);
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--fg);
  padding: 8px 10px;
  font: inherit;
  font-size: 13px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-filter-input:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  border-color: var(--accent);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-filter-status {
  min-width: 0;
  max-width: 100%;
  flex: 0 0 auto;
  margin-left: auto;
  white-space: normal;
  font-size: 11px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-peer-label-form {
  display: flex;
  width: 100%;
  gap: 8px;
  margin-top: 12px;
  flex-wrap: wrap;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-peer-label-form input {
  box-sizing: border-box;
  flex: 1 1 180px;
  min-width: 0;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-peer-label-error {
  flex-basis: 100%;
  color: var(--danger, #b3261e);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-loading,
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-empty {
  font-size: 13px;
  color: var(--muted);
  padding: 6px 2px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-error {
  font-size: 13px;
  color: var(--danger, #b3261e);
  padding: 6px 2px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-on,
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-on-line {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-on-line {
  font-size: 13px;
  line-height: 1.45;
  margin: 0 0 6px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-on-section { color: var(--muted); }
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-axis-note {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.45;
  margin: 0 0 10px;
  max-width: 62ch;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-kind {
  margin: 12px 0;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-kind-name,
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-op-ingredient-name {
  font-size: 12px;
  font-weight: 600;
  font-family: var(--mono, ui-monospace, monospace);
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-bottom: 2px;
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-op-ingredient {
  margin: 6px 0 6px 6px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 0 3px 8px;
  cursor: pointer;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell[${CONTRACT_GRANTS_OUTSIDE_ATTR}] { cursor: default; }
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell[${CONTRACT_GRANTS_OUTSIDE_ATTR}] .cg-cell-name { color: var(--muted); }
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-box {
  flex: 0 0 auto;
  cursor: pointer;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-box[disabled],
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-box[aria-disabled='true'] {
  opacity: 0.6;
  cursor: default;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-name {
  min-width: 0;
  max-width: 100%;
  flex: 1 1 140px;
  font-size: 13px;
  font-family: var(--mono, ui-monospace, monospace);
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-text {
  min-width: 0;
  max-width: 100%;
  flex: 1 1 140px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-text > .cg-cell-name {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--muted);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-cell-title {
  min-width: 0;
  max-width: 100%;
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-ai-tools-note {
  font-size: 11px;
  color: var(--muted);
  line-height: 1.45;
  margin: 0 0 6px;
  max-width: 62ch;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-needs {
  box-sizing: border-box;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  max-width: 100%;
  padding: 0 0 6px 34px;
  font-size: 11px;
  color: var(--muted);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-need {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  min-height: 28px;
  font: inherit;
  font-size: 12px;
  color: var(--fg);
  background: transparent;
  padding: 3px 10px;
  border: 1px solid var(--border, #ddd);
  border-radius: 8px;
  cursor: pointer;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-need[data-effective='on'] {
  border-color: var(--accent, var(--fg));
  background: var(--accent-weak, transparent);
  font-weight: 600;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-needs-status {
  /* A line of its own above the switches: a capped width would let them share it. */
  flex: 0 0 100%;
  font-size: 12px;
  color: var(--fg);
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-needs-status[data-state='blocked'] {
  color: var(--danger, var(--fg));
  font-weight: 600;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-needs-label {
  flex-basis: auto;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-need[disabled],
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-need[aria-disabled='true'] {
  opacity: 0.6;
  cursor: default;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-needs-note {
  flex-basis: 100%;
  max-width: 62ch;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-also-reads {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  flex: 1 1 auto;
  font-size: 10px;
  color: var(--muted);
  padding: 1px 6px;
  border: 1px solid var(--border, #ddd);
  border-radius: 999px;
  white-space: normal;
  overflow-wrap: anywhere;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-source {
  min-width: 0;
  max-width: 100%;
  flex: 0 0 auto;
  font-size: 10px;
  color: var(--muted);
  margin-left: auto;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
[${CONTRACT_GRANTS_HOST_ATTR}] .cg-source[data-source='explicit'] {
  color: var(--accent, var(--fg));
}
`;
