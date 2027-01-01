/** Grant-foundation slice 3 (D-187 AMENDMENT `693b7d03`) — the pure grant-resolution
 *  rule + the read-gate composition.
 *
 *  The unified `(contract × grant)` matrix answers every admission/read decision with
 *  ONE three-state rule: an explicit stored grant/revoke wins; absence falls back to
 *  the per-entry AUTHOR DEFAULT. This module is the single source of truth for that
 *  rule and for the amendment's `verb-op ∧ entry` read gate — both pure, both taking
 *  the resolved booleans as inputs so they stay decoupled from the store + the
 *  registry (the caller reads `store.get` + computes the author default, exactly as
 *  the obsoleted D-187 S2 `resolveEnrichmentVisibility(toggle, registryDefault)` took
 *  its `registryDefault` as an input).
 *
 *  Author default per entry kind (computed by the caller, NOT here):
 *    - `op`         — the pack's `composition.default_grants` (read / `approval:ask`
 *                     ops the author pre-grants); kernel `core.*` = the standard
 *                     toolset (default-available).
 *    - `enrichment.<topic>` — the registry `mcp_exposed` hint (`'public'` ⇒ default
 *                     granted, `'private'` ⇒ default not), demoted to an authoring
 *                     default by the amendment.
 *    - `data.<collection>`  — the door/pack's authored read scope.
 *
 *  The OWNER contract is seeded COMPLETE by the boot reconcile, so its reads always
 *  hit an explicit row — the author-default branch is reached only for DOORS' sparse,
 *  un-toggled entries.
 *
 *  Spec: D-187 AMENDMENT block §3; handover
 *  `handover_grant_foundation_slice3_amended.md`. */

import { GENERATED_PACK_PUBLISHER } from './ingredient.js';
import { OWNER_CONTRACT_ID } from './contract-definition.js';
import { isPackOp } from './op-model.js';
import { COLLECTION_GRANT_PREFIX, isOpGrantEntry, isRecipeGrantEntry } from './grant-entry.js';

/** The three-state grant rule. `explicit` is the contract's stored value for the
 *  entry — `true` (grant) / `false` (explicit revoke) / `undefined` (no row). A
 *  present row (grant OR revoke) is authoritative; only `undefined` falls back to
 *  `authorDefault`. So an owner revoke (`false`) beats a permissive author default,
 *  and a door's un-toggled entry inherits the author's intent. Pure; total. */
export const resolveGrantEntry = (
  explicit: boolean | undefined,
  authorDefault: boolean,
): boolean => explicit ?? authorDefault;

/** The amendment §3 read gate — a read is admissible iff the contract holds the
 *  VERB-OP grant (`may this contract use this read tool at all`) AND the per-entry
 *  grant resolves true (`may it see THIS topic/collection`). The cross-topic verbs
 *  (`timeline` / `vector_search` / `enrichment.read` / `registry.describe`) are gated
 *  by their verb-op; the per-entry grants filter what they return — a topic/collection
 *  grant does NOT imply the verb. Consumers call THIS rather than AND-ing by hand, so
 *  the gate rule has one definition. Pure. */
export const isGrantedReadAdmissible = (
  verbOpGranted: boolean,
  entryGranted: boolean,
): boolean => verbOpGranted && entryGranted;

// ────────────────────────────────────────────────────────────────
// D-187 slice 3b — OWNER-default-only sensitive read surfaces
// ────────────────────────────────────────────────────────────────

/** The closed set of grant ENTRY KEYS that default-grant to the OWNER contract ONLY
 *  — sensitive read surfaces a door must be EXPLICITLY granted (no wildcard-door /
 *  scope-fence "default on" applies). Owner → default ON; EVERY other contract (door,
 *  incl. a WILDCARD door) → default OFF.
 *
 *  Why these surface families (owner-directed): they expose raw,
 *  high-sensitivity data
 *  with no per-record sensitivity hint of their own (unlike enrichment topics, which
 *  carry an `mcp_exposed` author default):
 *    - `core.contact.engagements.read` — a contact's full engagement history (the
 *      `recued_contactEngagementsList` native tool).
 *    - `core.audit.read` — run history / the audit log (the `recued_getAudit`
 *      native tool), revealing the owner's automation activity.
 *    - `core.memory.read` / `core.memory.write` — the D-198 collective memory pool.
 *    - `core.work-entity.read` — the whole work graph (task / note / commitment /
 *      project) behind the Tier-1 `work.search` / `work.read` tools.
 *    - the `data.webhook` collection and `core.webhook.event.get`, whose
 *      additional active-run authority gate scopes one accepted decoded event
 *      (the raw-payload reads `core.data.webhook.get/list` were removed
 *      2026-10-10 with the collection they read).
 *    - `core.data.form-response.list/get` + `data.form_response` — arbitrary accepted
 *      visitor form contents. Unlike a typed entity, the free-form payload has no
 *      per-field sensitivity contract.
 *
 *  Entry-key form (the value the grant store + the gates key on): an op grant entry is
 *  the bare `operation_id`; a collection grant entry is `data.<collection>`. */
/** D-325 P17 — the owner's episodes and occasions. They are read only through the
 *  situation query, so they are no warehouse collection (not in
 *  `READABLE_COLLECTIONS`), yet each has a grant a contract can be given. */
export const SITUATION_HISTORY_COLLECTIONS = ['episode', 'occasion'] as const;
export const situationHistoryGrantEntry = (collection: typeof SITUATION_HISTORY_COLLECTIONS[number]): string =>
  `${COLLECTION_GRANT_PREFIX}${collection}`;

export const OWNER_DEFAULT_ONLY_GRANT_ENTRIES: ReadonlySet<string> = new Set([
  // Kitchen drafts: every op is off for a door until the owner switches it on.
  // ⛔ All four, not only import: list/get/update were left to the author
  // default, which a WILDCARD door reads as permissive, so such a door could
  // list, read and overwrite the drafts its key had imported — owner edits
  // included — with no grant row at all (D-332).
  'core.kitchen.draft.import',
  'core.kitchen.draft.list',
  'core.kitchen.draft.get',
  'core.kitchen.draft.update',
  // D-402 slice A5 — and an AI app's draft request, off for every door until switched on.
  'core.kitchen.draft.from_job',
  // The cross-pack adapter defaults to the owner and still holds every release
  // for its own decision. Customer response links confer no execution grant.
  'core.work-entity.quote-signoff.release',
  'core.work-entity.approval-workflow.continue',
  'core.contact.engagements.read',
  'core.audit.read',
  'core.data.form-response.list',
  // D-198 Slice 4 — collective memory is OWNER-on / door-off by default; the
  // seller grants a customer tier in per §3 (fail-closed, opt-in write + read).
  'core.memory.write',
  'core.memory.read',
  // D-336 slice F — the Tier-1 `contact.write`: an AI adding or changing a contact, whose
  // values then stand at the owner's rank. Owner-on / door-off, as the memory write is.
  'core.contact.write',
  // D-343 slice 2 — the Tier-1 `episode.record`: the owner's record of their day, kept as
  // episodes, which are owner-only by default (P17, `data.episode` below). Owner-on / door-off.
  'core.situation.record',
  // D-343 (§355) — the Tier-1 change of an occasion made in Yours. Owner-on / door-off, as the
  // day's records beside it: an AI app may change one once the owner grants it.
  'core.situation.occasion-update',
  // D-407 slice 1 — the Tier-1 new occasion. Owner-on / door-off, as its change.
  'core.situation.occasion-create',
  // The Tier-1 `work.create` writes — OWNER-on / door-off, the same posture as
  // `core.memory.write` beside it and `core.work-entity.read` below.
  //
  // ⚠ MEMBERSHIP HERE IS NOT REDUNDANT WITH THE TOOL'S CLASSIFICATION, even
  // though both currently fail closed. `buildDefaultMcpInboundTokenGrants` keys
  // on the TOOL (`classification === 'read'`, so `'unknown'` is already false);
  // this set keys on the OP, which is what the handler actually checks via
  // `isOpGranted`. They are two axes over two vocabularies, and a later
  // re-classification of the tool must not silently open the op.
  'core.work-entity.task.create',
  'core.work-entity.note.create',
  // Slice 2 — the Tier-1 calendar writes. Owner-on / door-off like the rest.
  // ⚠ These ALSO carry plan-approval (`classification: 'write'`), so a door
  // that somehow held the grant would still have to satisfy a card. The grant
  // runs first regardless: an ungranted door never gets to propose.
  'core.data.calendar.create',
  'core.data.calendar.update',
  // Slice 3 — the Tier-1 `work.update` writes, per kind, plus the separate
  // completion op. `mark-done` is its own entry because it is its own op:
  // `done` is the completion bit and does not travel with a field edit.
  'core.work-entity.commitment.update',
  'core.work-entity.note.update',
  'core.work-entity.project.update',
  'core.work-entity.task.mark-done',
  'core.work-entity.task.update',
  'core.work-entity.commitment.create',
  'core.work-entity.project.create',
  // The work graph (task / note / commitment / project) via the Tier-1
  // `work.search` / `work.read` tools — OWNER-on / door-off by default, the
  // same posture as `core.memory.read` and `core.contact.engagements.read`.
  // Before this op existed the reads had NO grant handle, so they were
  // default-ON for any door (Tier-1 + `classification: 'read'` →
  // `buildDefaultMcpInboundTokenGrants` = true) and the only thing standing
  // between a door and the owner's whole work graph was the per-Source
  // `mcp_exposed` flag — which is GLOBAL, not per-door.
  //
  // 🔑 That flag is now DELETED (D-187 Sources half, D-187 § 11),
  // so this membership is no longer the BETTER of two gates — it is the ONLY
  // one. Removing `core.work-entity.read` from this set opens the owner's whole
  // work graph to every door, including a wildcard one. Pinned end-to-end
  // through the owner's real grants panel by
  // `apps/webclient/src/__tests__/d-174-p3-contract-grants.test.ts`.
  //
  // ⚠ This does NOT contradict the 2026-07-12 raw-collection ruling ("raw
  // collections stay author-default ADMIT … do not harden it by adding
  // `data.contact` to OWNER_DEFAULT_ONLY"). That ruling governs the DATA axis,
  // and `data.task` / `data.note` / … keep their admit-all default untouched.
  // This is the CAPABILITY axis, where every sensitive peer already sits
  // owner-default-only. The two compose AND, so the spine stays open and the
  // door still needs the verb.
  'core.work-entity.read',
  // D-438. Sharing a campaign does not itself give the app either operation.
  'core.work-entity.campaign.review',
  'core.work-entity.campaign.decide',
  'core.situation.read',
  'core.situation.prefetch',
  'primitive.situation.query',
  'core.work-entity.asset.create',
  'core.work-entity.asset.update',
  'core.work-entity.asset.delete',
  'core.webhook.event.get',
  // D-434. The webhook door must grant the write itself. Tracking never grants event.get.
  'core.webhook.conversation.track',
  'core.data.form-response.get',
  // D-210 A.8 slice 2 — the lifecycle WRITE. A read of visitor answers is
  // owner-default-only; a write that moves a visitor's state must be at least
  // as closed, or a door could mark an applicant declined.
  'core.data.form-response.set-state',
  'data.webhook',
  'data.form_response',
  // D-325 P17 — episodes, occasions and the history traces behind them are the
  // owner's only by default. Their situation source is gated by the tool grant
  // itself, so without these a door granted the tool read them all.
  ...SITUATION_HISTORY_COLLECTIONS.map(situationHistoryGrantEntry),
]);

/** True iff `entryKey` is an OWNER-default-only sensitive surface
 *  ({@link OWNER_DEFAULT_ONLY_GRANT_ENTRIES}). */
export const isOwnerDefaultOnlyEntry = (entryKey: string): boolean =>
  OWNER_DEFAULT_ONLY_GRANT_ENTRIES.has(entryKey)
  || isThirdPartyPackOpEntry(entryKey);

/** § 234.4p.16e — EVERY Tier-P pack op is owner-default-only, not just a
 *  runtime-generated one.
 *
 *  ⛔⛔ THE GENERALISATION OF D-225 § 9.6, AND FOR ITS OWN REASON. That rule
 *  closed the wildcard hole for GENERATED packs because a third party can add a
 *  tool at any time. The same sentence is true of an ORDINARY installed pack:
 *  its ops are a third party's declaration, a pack update can add one, a new op
 *  has no grant row, and `opAuthorDefault` reads a wildcard door as permissive —
 *  so the new op is admitted and the owner never acted. The only thing that made
 *  generated packs special was that they were noticed first.
 *
 *  🔑 IT IS WHAT MAKES "WIDEN THE CONTRACT PATH" SAFE. Raw pack ops are now
 *  reachable at any bound door through `isOpGranted` (`mcp-server.ts`), instead
 *  of being structurally ungrantable via the per-token checklist. Without this
 *  tighten that widening would hand a WILDCARD door every installed pack's ops
 *  with no grant row anywhere — the loosening the door change must not smuggle
 *  in. Owner ruling 2026-08-13: an op reaches a door by an EXPLICIT ROW, never
 *  by an author default.
 *
 *  ⛔ KERNEL ops are deliberately NOT covered (the packs' own shapes, not `isOpGrantEntry`).
 *  `core.*` is Recued's own surface, not a third party's, and sweeping it in
 *  would silently revoke every wildcard door's primitives — a much larger
 *  behaviour change wearing the same commit. TIGHTEN ONLY WHAT THE REASON
 *  COVERS.
 *
 *  ⚠ A TIGHTEN, so it can only turn a permissive default into a deny for a door,
 *  never the reverse — an explicit grant row still wins, and the OWNER is
 *  unaffected. */
export const isThirdPartyPackOpEntry = (entryKey: string): boolean =>
  isGeneratedPackOpEntry(entryKey) || isPackOp(entryKey) || isMarketplacePackOpEntry(entryKey);

/** The entry of a pack action whose catalog `decomposeComposition` made: `recued-core/clickup.task.update`, a slash after
 *  the publisher (`opGrantEntry`'s second shape). Every marketplace pack that calls an app declares its actions so, and
 *  `isPackOp` reads only the dotted shape. Until 2026-12-23 the rule above therefore missed all 25,949 of them: the
 *  Contracts and Packs pages showed an app's reads as on when no one had switched them on.
 *
 *  Nothing else of the `op` kind has a slash: not one of Recued's own actions or tools. */
export const isMarketplacePackOpEntry = (entryKey: string): boolean =>
  isOpGrantEntry(entryKey) && entryKey.includes('/');

/** D-225 § 9.6 — every op of a RUNTIME-GENERATED pack is owner-default-only.
 *
 *  ⛔ **The hole this closes.** `opAuthorDefault` is PERMISSIVE for a wildcard
 *  door (empty / absent `scope.operation_ids`), and `isOpGranted` resolves
 *  `explicit grant row ?? author-default` — so on a wildcard door an op with NO
 *  grant row is ADMITTED. A generated pack's ops are minted from a THIRD
 *  PARTY's `tools/list`, and that party can add a tool at any time: a re-mint
 *  gives it a new op id, a new op id has no grant row, and on a wildcard door
 *  no grant row means admitted. The owner never acted.
 *
 *  The three MCP terms meet exactly here: enrolling an **outbound**
 *  mcp-connection mints ops, those ops are visible at the **inbound** mcp-door,
 *  and a wildcard door waives the grant axis that was supposed to stand between
 *  them.
 *
 *  ⇒ Generated-pack ops are never covered by a blanket waiver. They must be
 *  NAMED. This is a TIGHTEN and only a tighten (`ownerOnlyAdjustedAuthorDefault`
 *  can turn a permissive default into a deny for a door, never the reverse), the
 *  OWNER keeps them by default so owner chat is unaffected, and an explicit
 *  stored grant row still wins — a door the owner deliberately granted is
 *  unchanged.
 *
 *  ⚠ A CLASS, not an enumeration, because a generated op id is per-user derived
 *  (`recued-local.mcp-<hash>.<op>_<hash8>`) and can never appear in a hardcoded
 *  list. Prefix-matching the publisher is exact here: an op grant entry is the
 *  BARE operation id `<publisher>.<pack>.<op>`, a collection entry is
 *  `data.<collection>`, and `recued-local` is in `RESERVED_HANDLES` — so no
 *  third party can mint an entry that answers to this. */
export const isGeneratedPackOpEntry = (entryKey: string): boolean =>
  entryKey.startsWith(`${GENERATED_PACK_PUBLISHER}.`);

/** The author-default for an entry, honoring the OWNER-default-only override. A
 *  sensitive entry ({@link isOwnerDefaultOnlyEntry}) defaults ON for the owner and OFF
 *  for a LIVE non-owner DOOR — a fail-safe TIGHTEN over `normalDefault` (it can only turn
 *  a permissive `normalDefault` into a deny for a door; it never loosens). A non-sensitive
 *  entry keeps `normalDefault` unchanged. An explicit stored grant/revoke row still wins
 *  over BOTH (the caller passes the result to `resolveGrantEntry`), so an owner can grant a
 *  door a sensitive surface and the door honours it.
 *
 *  "The owner" here is BOTH the owner contract (`OWNER_CONTRACT_ID`, the chat / messenger
 *  AI) AND a CONTRACT-FREE dispatch (`boundContractId === ''` — the owner's own unbound
 *  stdio / canonical-CLI MCP, the human HID, the system channels): a contract-free read is
 *  owner-trust / not-gated and ADMITS, matching `isOpGranted`'s `undefined`-governing
 *  short-circuit (so the op gate and the read gate agree). ONLY a LIVE bound door (a real
 *  non-owner `contract_id`) is denied by default — the "off for others" the owner asked
 *  for, INCLUDING a wildcard door (whose `normalDefault` is otherwise permissive).
 *
 *  Applied UNIFORMLY at every author-default site — the op-admission gate
 *  (`isOpGranted`, which only reaches here with a real governing id) AND the read-grant
 *  checker (`isVerbOpGranted` / `isCollectionReadGranted`, which can pass `''`) — so the
 *  two seams resolve a sensitive surface identically (no drift). Pure. */
export const ownerOnlyAdjustedAuthorDefault = (
  entryKey: string,
  boundContractId: string,
  normalDefault: boolean,
): boolean => {
  // ⛔⛔ D-247 D7 — THE ONE INVERTED KIND, AND THE EXCEPTION IS WRITTEN HERE
  // BECAUSE AN UNEXPLAINED INVARIANT BREAK IS THE DRIFT D-207 SLICE 1c RECORDED.
  //
  // Every other kind is owner-permissive: "the owner is one fully-granted
  // contract, seeded permissive + tightenable", and the tighten above only ever
  // closes a DOOR. `recipe` inverts it and closes for EVERYONE, the owner
  // included, because the thing it gates is CATALOG MEMBERSHIP and the corpus is
  // ~2,264 recipes at ~160 tok/entry — an owner-permissive default puts 362k
  // tokens of prefix in front of every turn on day one, which is the exact budget
  // `chat_exposed` was invented to protect.
  //
  // ⚠ This is a DEFAULT, not a gate: D8's seed writes an explicit row per recipe
  // at the moment it enters the store, so in practice almost nothing resolves
  // here. What it governs is the recipe that reached the store without a seed —
  // and for that one, closed is the honest answer.
  //
  // ⛔ NOT expressible through `isOwnerDefaultOnlyEntry`: that helper's contract
  // is "ON for the owner, OFF for a door", and it is relied on to be a tighten
  // that never touches the owner. Folding an owner-closing kind into it would
  // silently change what every existing caller means.
  if (isRecipeGrantEntry(entryKey)) return false;
  if (!isOwnerDefaultOnlyEntry(entryKey)) return normalDefault;
  return boundContractId === OWNER_CONTRACT_ID || boundContractId === '';
};
