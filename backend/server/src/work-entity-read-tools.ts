/** D-192 read-resolution consumers — the work-entity read tool pair
 *  (`work.search` / `work.read`) behind the chat Tier-1 registry, which
 *  the mcp_wire adapter also serves to external agents.
 *
 *  FIRST consumer of the pure decision core
 *  (`work-entity-read-resolution.ts`) and of the P4b targeted-read
 *  executor:
 *
 *  - `work.search` — local rich meta is the DISCOVERY layer (spec
 *    § Read resolution policy). Results ride `source_freshness`
 *    verdicts + `long_text.fidelity` markers verbatim (a bounded
 *    preview is never presented as complete content). The `current` /
 *    `detail` flags run the wild-query planner
 *    (`planWorkEntityWildQueryReads`): bounded targeted vendor reads
 *    where declared, `narrow` (ask-to-narrow) over the caps — never
 *    unbounded remote fanout.
 *  - `work.read` — one record through `resolveWorkEntityReadPlan`:
 *    deterministic local for `rich_meta`, targeted remote for
 *    `remote_detail` (per the declared `remote_when`) and
 *    `current_remote` (always escalates — a warm mirror can be a full
 *    poll cycle stale). A failed escalation DEGRADES to the local row
 *    with an honest `escalation_error` — never a silent fallback, and
 *    never a loop-bait bare failure.
 *
 *  Escalated reads run through the SAME gated + audited invoke spine
 *  the sync runner and write executor use
 *  (`runWorkEntitySourceTargetedRead` → `runGatedCatalogOperation`),
 *  under a dedicated synthetic READ recipe identity — an AI-planned
 *  remote read is audited as a connection read, never hidden behind
 *  the local resolver (spec § Read resolution policy rule 6) — AND
 *  under the dispatching caller's `ExecutionSource` (threaded verbatim:
 *  the audit carries the real `(channel × actor × contract_id)` origin,
 *  and the catalog gateway's per-actor `contract.override` tightening
 *  applies exactly as it would to a recipe's gateway call under that
 *  source). A gateway `ask` verdict surfaces as a `policy` escalation
 *  error (fail-closed; this spine has no approval queue — the write
 *  executor's posture).
 *
 *  Escalated reads are SERVE-ONLY in v1: the vendor-current record is
 *  returned to the caller but never folded into the mirror. The sync
 *  cycle owns mirror state — a read-path writer would have to
 *  replicate the pending-write dirty guard (`listPendingWriteStates`)
 *  to avoid clobbering staged local edits, and a stale-until-next-poll
 *  mirror row is exactly what `source_freshness` already discloses.
 *
 *  Read authority (D-187 Sources half — ONE model, both channels):
 *  - `core.work-entity.read`, the VERB — an `OWNER_DEFAULT_ONLY_GRANT_ENTRIES`
 *    member, so owner-on / door-off (including a WILDCARD door) unless the
 *    owner grants it. Enforced by `isVerbOpGranted` below.
 *  - `data.<kind>`, the COLLECTION — admit-all author-default, narrowed by an
 *    explicit revoke. Enforced by `isCollectionReadGranted` below.
 *  They compose AND: a collection grant does not imply the verb.
 *
 *  ⛔ The per-Source `mcp_exposed` flag that used to filter rows here is GONE
 *  (with its `hidden_sources` disclosure and the Settings → Work Entities
 *  toggle). It was a GLOBAL switch standing in for the verb grant before that
 *  verb existed; keeping it alongside the contract meant two gates over one
 *  read, only one of them per-door. Owner chat and `mcp_wire` now resolve the
 *  same two grants. Settings → Work Entities keeps the Source registry,
 *  enable/disable, and the per-kind default — data-plane wiring, not a door.
 *
 *  ⚠ `enabled` is a SEPARATE axis and survives: it is enforced in the store's
 *  read WHERE (for the owner too), plus a channel-scoped re-check on
 *  `work.read`'s by-id path, which bypasses that WHERE.
 *
 *  The vendor escalation itself is gated by the connection gateway on EVERY
 *  channel, independent of all of the above. */

import { valuesOnRequestNote, withheldValuesOf, withoutPrivateSettings } from './situations/values-on-request.js';
import type {
  Asset,
  AssetAnchor,
  ChatDispatchContext,
  ChatDispatchResult,
  IngredientManifest,
  RecipeDefinition,
  SourceRegistration,
  WorkEntity,
  WorkEntityEdge,
  WorkEntityKind,
  WorkEntitySourceFreshness,
} from '@recued/contracts';
import { mergeSpellingChecks, type FtsSpellingCorrection } from '@recued/fts';
import {
  assetDateAt,
  PURSUIT_CLASS_ID,
  pursuitChatHowOften,
  formatMinorAmount,
  isOwnersOwnCall,
  isWorkEntitySourceDeclarableKind,
  WORK_ENTITY_LIST_HYDRATION_MAX_ROWS_PER_CYCLE,
  parseQualifiedWorkEntityId,
  qualifyWorkEntityId,
  QualifiedWorkEntityIdError,
  WORK_ENTITY_KIND_SET,
  WORK_ENTITY_KINDS,
} from '@recued/contracts';

import { assetForModel } from './pursuit-model.js';
import { sourceCitation, sourceCitationHint, sourceReadVersion } from './chat-source-citations.js';
import { PEOPLE_HINT } from './chat-people-hint.js';
import { assetSearchableText, workEntitySearchableText } from './work-entity-searchable-text.js';
import { getByDotPath } from './source-mirror/fetch.js';
import { runGatedCatalogOperation } from './source-mirror/fetch.js';
import { resolveConfigArgBindings } from './work-entity-config-args.js';
import { resolvePersistDependencyListArgs } from './source-dependency-resolver.js';
import {
  classifyWorkEntitySourceFreshness,
  planWorkEntityWildQueryReads,
  resolveWorkEntityReadPlan,
  workEntityLongText,
  type WorkEntityLongText,
  type WorkEntityReadFidelity,
  type WorkEntityReadPlan,
  type WildQuerySourceInput,
} from './work-entity-read-resolution.js';
import {
  prepareWorkEntitySourceTargetedRead,
  runWorkEntitySourceTargetedRead,
  type WorkEntityTargetedReadDeps,
  type WorkEntityTargetedReadPrepared,
} from './work-entity-write-executor.js';
import {
  admitSourceCatalogEscalation,
  escalationOrigin,
  type EscalationOrigin,
} from './escalation-admission.js';
import {
  collectionReadFencedHint,
  ownerSwitchFix,
  workEntityReadVerbOpFencedHint,
} from './read-grant-checker.js';
import type { OpAdmissionGate } from './op-admission-gate.js';
import type { ContractOverlayResolver } from './policy-contract-overlay.js';
import type { WorkEntityEdgeStore } from './storage/work-entity-edge-store.js';
import { situationSourceReadOp } from './situations/event-visibility.js';
import { eventWhenOnTurnClock } from './chat-clock.js';
import {
  projectWorkEntitySourceRow,
  type ProjectedWorkEntityUpsert,
} from './work-entity-source-projector.js';
import type { KernelWorkEntitySourceDeclaration } from './work-entity-source-boot.js';
import { SERVER_PAUSED_DETAIL } from './pause-approval.js';
import {
  WorkEntityResolverError,
  type WorkEntityResolver,
} from './work-entity-resolver.js';

// ────────────────────────────────────────────────────────────────
// Deps + synthetic audit identity
// ────────────────────────────────────────────────────────────────

export interface WorkEntityReadToolsDeps {
  /** D-339 slice 12a — for the owner's chats, their switch for a Body's numbers, which a held Body's
   *  note tells them (`bodyNumbersFor`). Absent, or another caller ⇒ the note says the read asks. */
  bodyNumbersFor?: (ctx: ChatDispatchContext) => import('@recued/contracts').BodyNumbersMode | undefined;
  getReadScope?: (ctx: ChatDispatchContext) => ReturnType<typeof import('./situations/read-scope.js').createReadScope> | undefined;
  /** D-205 #3 — the `data.<collection>` READ FENCE for the work-entity kind being read
   *  (`task` / `note` / `commitment` / `project` are all `READABLE_COLLECTIONS`, and the
   *  tool's own `kind` arg IS the collection — so the fence is exactly `kind`).
   *
   *  ⚠ **REQUIRED on purpose, not optional.** These tools read the owner's work graph and
   *  had NO collection fence at all: a door whose owner had revoked `note` in the grants
   *  panel still read every note. A fence that can be silently left unwired is precisely
   *  how this family produced six "built and wired to nothing" clusters — so a work-entity
   *  read tool cannot be CONSTRUCTED without deciding its read fence. (Same discipline as
   *  D-205 #1's `syncState`: a sync task cannot exist without somewhere to report health.)
   *
   *  Injected by `chat-tool-handlers.ts` (`isCollectionReadGrantedForDispatch`) — the
   *  predicate, not the resolver, so the gate logic stays in ONE place and this module
   *  does not grow a grant-store dependency. */
  isCollectionReadGranted: (
    collection: WorkEntityKind,
    ctx: ChatDispatchContext,
  ) => boolean;
  /** The `core.work-entity.read` VERB-OP fence — "may this caller use these
   *  tools at all", the axis ORTHOGONAL to the per-kind collection fence above.
   *  Composed AND with it (`isGrantedReadAdmissible`'s rule: a collection grant
   *  does NOT imply the verb).
   *
   *  Until this existed the read half of `work-entity` had NO grant handle while
   *  all 15 of its writes had one — so the tools were default-ON for any door
   *  (Tier-1 + `classification: 'read'` → `buildDefaultMcpInboundTokenGrants` =
   *  true), and the only thing between a door and the whole work graph was the
   *  per-Source `mcp_exposed` flag, which is GLOBAL rather than per-door.
   *
   *  🔑 That flag is now DELETED (D-187 Sources half), so this fence is not
   *  merely the better of two gates — it is the ONLY thing standing between a
   *  door and the owner's work graph. Its owner-default-only posture is
   *  load-bearing, and `d-174-p3-contract-grants.test.ts` pins it end-to-end
   *  through the panel the owner actually uses.
   *
   *  ⚠ **REQUIRED on purpose, not optional** — the same discipline as
   *  `isCollectionReadGranted` above: a fence that can be silently left unwired
   *  is how this family produced its "built and wired to nothing" clusters, and
   *  an OPTIONAL verb fence would have exactly the shape of the bug that made
   *  this op necessary. A work-entity read tool cannot be CONSTRUCTED without
   *  deciding it.
   *
   *  Injected by `chat-tool-handlers.ts` (`admitWorkEntityRead`) — the
   *  predicate, not the gate, so the admission logic stays in ONE place beside
   *  its `memory.*` peers and this module grows no grant-store dependency. */
  isVerbOpGranted: (ctx: ChatDispatchContext) => boolean;
  /** Late-bound like every chat-tool store getter — resolves at
   *  dispatch time; undefined surfaces `execution_error` (dbless
   *  harness parity). */
  getResolver: () => WorkEntityResolver | undefined;
  /** The targeted-read spine (gateway fetch deps + the declaration
   *  resolver the sync/write wires share). Undefined until the
   *  post-listener runtime populates it — escalation then degrades to
   *  the honest local answer. */
  getTargetedReadDeps: () => WorkEntityTargetedReadDeps | undefined;
  /** D-188 + the admission seam — the op-admission gate
   *  (`isFrozenByPause` + `isOpGranted`, late-bound off execute deps).
   *  The gated invoke spine never traverses the op-admission gate, so a
   *  caller-triggered escalation must consult BOTH halves here: the
   *  master pause (a paused server halts contracted + AI operations)
   *  and the unified grant store's op axis (an explicit revoke on the
   *  governing contract — owner or door — blocks the vendor read).
   *  Absent (dbless / unit) ⇒ pause + op grants unenforced for OWNER
   *  chat (the admission gate's own degradation posture) and external
   *  escalation REFUSED outright (a door's admission cannot run
   *  without the gate — fail closed, matching the pre-seam posture). */
  getOpAdmissionGate?: () =>
    | Pick<OpAdmissionGate, 'isFrozenByPause' | 'isOpGranted'>
    | undefined;
  /** D-320 audit — the governing contract's connection axis: a contract that lists
   *  connections bounds the connection an escalated read signs in through (the
   *  Source's `connection_name`). Absent (dbless / unit) ⇒ not fenced, as at raw-op
   *  dispatch. */
  getContractOverlay?: () => Pick<ContractOverlayResolver, 'admitsConnection'> | undefined;
  /** D-192 P5 edges, surfaced on demand by `work.read`'s `include_related`.
   *
   *  ⚠ **NOT a second grant axis, and must never become one.** Edges are rows of
   *  the SAME `work-entity` collection as their owner (`work_entity_edge` is
   *  keyed `(source_id, source_record_id, local_field, target_scoped_key)` on the
   *  owning Source row), so a caller who passed the two fences above is already
   *  entitled to everything this returns. That is the whole reason the flag is a
   *  PARAMETER rather than a verb: contrast annotations, which look adjacent but
   *  are stamped `'memory'` in `kernel-op-registry.ts` and are therefore a
   *  cross-topic read verb — `core.memory.annotation.list`, reachable through
   *  `data.timeline()` or the `annotation-list` ingredient, never through here.
   *  ⛔ If a future edge target starts carrying data from another collection,
   *  this stops being a flag; re-read `read-grant-checker.ts`'s verb-op rule
   *  before widening it.
   *
   *  Late-bound like every store getter here; undefined DISCLOSES rather than
   *  returning `[]` (see `relatedFor`). */
  getEdgeStore?: () => Pick<WorkEntityEdgeStore, 'listByOwner'> | undefined;
  /** A contact's name by its id (`situationPersonName`), for an asset's holder. */
  personName?: (id: string) => string | undefined;
  now?: () => number;
}

/** One related row as `work.read` presents it. A projection, not the stored
 *  edge: `source_id` / `source_record_id` / `target_scoped_key` / timestamps are
 *  sync-machinery identity the model has no use for and would try to pass back. */
export interface WorkEntityRelatedItem {
  /** The declared relationship's `local_field` — what this link MEANS. */
  field: string;
  target_kind: WorkEntityEdge['target_kind'];
  /** Resolved local identity — the `id` a follow-up read takes. Absent while
   *  the edge is still unresolved. */
  target_id?: string;
  /** ⚠ False = the reference is real but its target has not synced yet (D-192's
   *  admissible UNRESOLVED edge, which self-heals on the next re-resolution
   *  pass). Unresolved edges are RETURNED, not filtered: dropping them would
   *  under-report the record's relationships and read as "it has none", and the
   *  model would tell the user exactly that. */
  resolved: boolean;
  /** The vendor-side reference, present when the edge came from a `remote_id`
   *  pairing. Kept because it is often the only human-meaningful handle on an
   *  unresolved edge. */
  target_remote_entity?: string;
  target_remote_id?: string;
}

/** Why `include_related` could not be answered. Never conflated with "no
 *  relationships": an empty `related` is a FACT about the record, and these are
 *  facts about the read. */
export interface WorkEntityRelatedUnavailable {
  reason: string;
}

const projectRelated = (edge: WorkEntityEdge): WorkEntityRelatedItem => ({
  field: edge.local_field,
  target_kind: edge.target_kind,
  ...(edge.target_local_id !== undefined ? { target_id: edge.target_local_id } : {}),
  resolved: edge.target_local_id !== undefined,
  ...(edge.target_remote_entity !== undefined
    ? { target_remote_entity: edge.target_remote_entity }
    : {}),
  ...(edge.target_remote_id !== undefined ? { target_remote_id: edge.target_remote_id } : {}),
});

/** Resolve the `related` half of a `work.read`, or say why it is absent.
 *
 *  Three ways it legitimately cannot be produced, each disclosed rather than
 *  flattened to `[]` — the module's standing rule that a degraded answer names
 *  its degradation (see `escalation_error`):
 *    1. the edge store is not wired (dbless / unit harness);
 *    2. the kind has no relationship model at all — `work_entity_edge.owner_kind`
 *       is a `WorkEntitySourceDeclarableKind` (task / note / project), so
 *       `commitment` and `booking` can never own one;
 *    3. the row has no local id to own edges by (a `read_through` row). */
const relatedFor = (
  deps: WorkEntityReadToolsDeps,
  kind: WorkEntityKind,
  localId: string | undefined,
):
  | { related: WorkEntityRelatedItem[] }
  | { related_unavailable: WorkEntityRelatedUnavailable } => {
  if (kind === 'booking') {
    return {
      related_unavailable: {
        reason:
          `'${kind}' has no relationship model. `
          + 'This is not "no relationships found"; do not report it as one.',
      },
    };
  }
  if (localId === undefined || localId.length === 0) {
    return {
      related_unavailable: {
        reason:
          'this record has no local row to hold relationships (a read_through Source is fetched '
          + 'live and never materialized), so related links cannot be read for it.',
      },
    };
  }
  const store = deps.getEdgeStore?.();
  if (store === undefined) {
    return {
      related_unavailable: { reason: 'the relationship store is not wired on this server' },
    };
  }
  try {
    return { related: store.listByOwner(kind, localId).map(projectRelated) };
  } catch (e) {
    return { related_unavailable: { reason: errMessage(e) } };
  }
};

/** Synthetic recipe identity for the scoped gateway ctx — targeted
 *  reads the READ TOOLS trigger audit under `work-entity-source-read`
 *  (step `targeted_read`), distinct from the write path's
 *  `work-entity-source-write` preflight/verify reads. Never installed,
 *  never executed as a recipe. */
export const SOURCE_READ_RECIPE: RecipeDefinition = {
  recipe_id: 'work-entity-source-read',
  version: 1,
  ttl: 0,
  metadata: {
    name: 'Work-entity Source read',
    description:
      'Synthetic identity for D-192 read-resolution targeted vendor reads '
      + '(chat/MCP work-entity read tools). Not an installable recipe.',
    author: 'recued',
    supported_platforms: [],
  },
  variables: {},
  prefetch_steps: [],
  steps: [],
  output: { render: [] },
};

const TARGETED_READ_STEP_ID = 'targeted_read';

/** The `ExecutionSource` producers populate the dispatch ctx on both
 *  channels (owner chat via `buildChatExecutionSource`, the wire via
 *  mcp-server), and the targeted-read spine threads it VERBATIM into
 *  the gated invoke (honest audit attribution + the catalog gateway's
 *  per-actor `contract.override` tightening; a gateway `ask` stays a
 *  fail-closed `policy` outcome — no approval queue on this spine).
 *
 *  THE ADMISSION SEAM (lifts the former unconditional external
 *  refusal): every escalation now runs the SAME per-dispatch admission
 *  a door's own raw-op `task.read` runs —
 *  `admitCatalogOpForSource` = `evaluatePreflightAdmission` (the
 *  snapshot's `allowed_tools` + `scope_restrictions` + the op-risk
 *  probe) + the D-188 pause freeze + `opAdmissionGate.isOpGranted` on
 *  the declared `operation_id`. One shared core (raw-op-dispatch.ts) +
 *  one shared channel posture (`escalation-admission.ts`, since the
 *  CRM S3 leg joined), no drift. Deliberate difference from the raw-op
 *  caller: NO catalog-slug aliasing into `allowed_tools` — a
 *  `work.search`/`work.read` wire grant is a MIRROR-read grant, not a
 *  reach-the-vendor grant, so a door escalates only when its contract
 *  already allows the backing catalog tool. Owner chat runs the same
 *  core snapshot-less (contract-free source → reads admit under the
 *  owner ceiling; pause + an explicit owner-contract op revoke still
 *  gate — closing the carried owner-chat `isOpGranted` gap).
 *
 *  Fail-closed residue: an external dispatch with no threaded
 *  source/snapshot (producer gap) or no admission gate (dbless) stays
 *  refused outright — admission that cannot run never admits. */
const EXTERNAL_ESCALATION_UNEVALUABLE =
  'vendor escalation from an external MCP channel could not be evaluated '
  + "under the door's contract (no dispatch identity/contract snapshot/"
  + 'admission gate on this path) — refused fail-closed (server policy, not '
  + 'a transient failure; do not retry). The local mirror row is served; '
  + 'see source_freshness.';

/** The internal-channel sibling of the refusal above: a dispatch
 *  identity carrying a contract_id arrived WITHOUT its paired contract
 *  snapshot (a producer gap — `evaluatePreflightAdmission` throws on
 *  it by design; refuse honestly instead). */
const CONTRACTED_ESCALATION_UNEVALUABLE =
  'the dispatch identity carries a contract but no contract snapshot rode '
  + 'the dispatch, so the vendor read could not be evaluated under it — '
  + 'refused fail-closed (a server-side producer gap, not a transient '
  + 'failure; do not retry). The local mirror row is served; see '
  + 'source_freshness.';

/** Approval-class verdicts cannot HOLD on this serve-only read spine
 *  (no recipe/run to checkpoint) — surface the honest non-retryable
 *  refusal instead of a silent fail or a dangling ask.
 *
 *  ⛔ THE VERDICT'S `detail` IS NOT QUOTED HERE. It is the owner's sentence for an
 *  approval's Reason line ("… can only read without asking you"), and in a tool
 *  result "you" is the model. It also named no remedy that works: this said "ask
 *  the owner to raise this door's trust or grant the operation", but no setting
 *  raises a door's ceiling (`resolveTrustCeiling`, the D-209 #1 amendment), and an
 *  operation that reaches this refusal is already granted: an ungranted one is
 *  refused as `op_not_granted` rather than held (`admitCatalogOpForSource`). */
const ESCALATION_REQUIRES_APPROVAL =
  'the vendor read needs the owner\'s approval, and this read path cannot hold for '
  + 'approval — the local mirror row is served (see source_freshness). Server '
  + 'policy, not a transient failure; do not retry.';

/** A structural admission deny — name the code + detail + the owner
 *  control so the model relays a fixable fact instead of retrying. */
const escalationDenied = (code: string | undefined, detail: string | undefined): string =>
  `the vendor read is denied by the active contract policy `
  + `(${code ?? 'denied'}: ${detail ?? 'no detail'}) — the local mirror row is `
  + 'served (see source_freshness). Server policy, not a transient failure; '
  + 'ask the owner to grant the backing catalog tool / operation on this '
  + 'door; do not retry.';

/** D-320 audit — the door's contract lists connections, and the read would sign in
 *  through one it does not list. Its own copy: the generic denial's remedy (grant the
 *  catalog tool / operation) would not open it. Names no connection (ruling 12). */
const ESCALATION_CONNECTION_NOT_IN_SCOPE =
  'the vendor read is denied by the active contract policy (connection_not_in_scope: '
  + 'the read would sign in through a connection this door\'s contract does not cover) '
  + '— the local mirror row is served (see source_freshness). Server policy, not a '
  + 'transient failure; ask the owner to add that connection to this door\'s '
  + 'contract; do not retry.';

/** D-188 — the pause refusal, aligned with the canonical `server_paused`
 *  admission detail so the model reads pause as pause (never a grant or
 *  network problem). Leads with the transient truth + the resume cue. */
const SERVER_PAUSED_ESCALATION =
  `${SERVER_PAUSED_DETAIL}, so the vendor read was not attempted (not a grant problem; do `
  + 'not retry until resumed). The local mirror row is served; see '
  + 'source_freshness.';

type EscalationAdmission =
  | { admitted: true }
  | { admitted: false; reason: string };

/** THE ADMISSION SEAM — run the shared per-dispatch catalog-op
 *  admission (`admitSourceCatalogEscalation` → `admitCatalogOpForSource`:
 *  preflight probe + pause + op-grant, see the module note above) for
 *  one prepared escalation. The channel posture (mcp_wire fail-closed
 *  without source/snapshot/gate; owner chat snapshot-less; the
 *  contracted-without-snapshot honest refusal) lives in the shared
 *  `escalation-admission.ts` module — one home with the CRM S3 leg —
 *  and this mapper only renders each typed refusal as THIS family's
 *  model-facing copy. Verdict mapping: `admit` proceeds;
 *  `server_paused` keeps the canonical D-188 wording (pause must never
 *  read as a grant problem); any other deny/ask is a named,
 *  non-retryable policy refusal. */
const admitEscalation = (
  deps: WorkEntityReadToolsDeps,
  ctx: ChatDispatchContext,
  prepared: {
    catalogSlug: string;
    manifest: IngredientManifest;
    operation: string;
    /** The connection the read signs in through, which the contract's
     *  connection axis bounds. */
    connectionName: string;
  },
): EscalationAdmission => {
  const overlay = deps.getContractOverlay?.();
  const admission = admitSourceCatalogEscalation(deps.getOpAdmissionGate?.(), ctx, {
    catalogSlug: prepared.catalogSlug,
    manifest: prepared.manifest,
    operation: prepared.operation,
    connectionName: prepared.connectionName,
  }, overlay === undefined ? undefined : (source, name) => overlay.admitsConnection(source, name));
  if (admission.admitted) return { admitted: true };
  const refusal = admission.refusal;
  switch (refusal.kind) {
    case 'external_unevaluable':
      return { admitted: false, reason: EXTERNAL_ESCALATION_UNEVALUABLE };
    case 'contracted_unevaluable':
      return { admitted: false, reason: CONTRACTED_ESCALATION_UNEVALUABLE };
    case 'server_paused':
      return { admitted: false, reason: SERVER_PAUSED_ESCALATION };
    case 'requires_approval':
      return { admitted: false, reason: ESCALATION_REQUIRES_APPROVAL };
    case 'denied':
      return {
        admitted: false,
        reason: refusal.code === 'connection_not_in_scope'
          ? ESCALATION_CONNECTION_NOT_IN_SCOPE
          : escalationDenied(refusal.code, refusal.detail),
      };
  }
};

// ────────────────────────────────────────────────────────────────
// Result shapes (model-facing)
// ────────────────────────────────────────────────────────────────

/** One work item as the agent sees it — the lean rich-meta projection.
 *  `long_text.fidelity` rides VERBATIM from the fidelity-honoring
 *  accessor: 'preview' text is a bounded excerpt, never the complete
 *  body. */
export interface WorkEntityToolItem extends Partial<Pick<Asset, 'name' | 'class_id' | 'status' | 'holder_contact' | 'belongs_to'
  | 'document_number' | 'serial_number' | 'exact_address' | 'audience' | 'sphere' | 'sphere_override'
  | 'dates' | 'readings' | 'observations' | 'values' | 'attributes' | 'settings' | 'rules' | 'retirement' | 'field_sources'>> {
  /** `commitment`, `task`, `note` or `project` only on a row that names a person (`peopleFor`), whose tags the
   *  privacy egress reads. */
  __entity?: 'asset' | 'commitment' | 'task' | 'note' | 'project';
  /** D-339 slice 6 (§5.3) — an asset whose values a model reads only when the owner allows it (a
   *  Body): the names of its readings and states, in place of `readings` and `observations`. */
  values_on_request?: { readings: string[]; states: string[]; how: string };
  /** Each anchor carries its own privacy marker, so its tags hold at any index. */
  anchors?: Array<AssetAnchor & { __entity?: 'asset_anchor' }>;
  /** Versioned Source-qualified id. Pass it unchanged to `work.read` or the
   *  matching provider operation. A generic `data.<kind>` mutation can also
   *  consume it when a local mirrored row exists; read-through rows have no
   *  local mutation target. */
  id: string;
  kind: WorkEntityKind;
  source_id: string;
  updated_at: number;
  title?: string;
  // task
  done?: boolean;
  state?: string;
  progress?: number;
  due_at?: number;
  priority?: string;
  completed_at?: number;
  /** The contact a task is assigned to, its id (a contact id, or the email the Tasks screen saves) and its name,
   *  by the rule a holder's is (`assigneeFor`), and aliased as the same name is everywhere. */
  assigned_contact_id?: string;
  assigned_contact_name?: string;
  // task, note and commitment
  /** The projects it stands under (`projectsFor`). */
  projects?: Array<{ id: string; title: string }>;
  // note and project
  /** A note's or a project's related contacts, each by the rule a holder is named by (`relatedContactsFor`). A
   *  search row names the first few; `related_contacts_more` counts the rest, which `work.read` names. */
  related_contacts?: Array<{ contact_id: string; name?: string }>;
  related_contacts_more?: number;
  // project
  target_completion_at?: number;
  // commitment
  direction?: string;
  lifecycle_state?: string;
  due_status?: string;
  promised_at?: number;
  promised_for_at?: number;
  // booking — `lifecycle_state` is shared with commitment above. The
  // booking's WHEN is its OWN (D-210 A.2): booking and calendar are
  // disjoint, so the model is handed the slot itself rather than a
  // pointer to an event holding it. Emitted as a pair or not at all.
  slot_start_at?: number;
  slot_end_at?: number;
  /** The slot on the turn's clock (`withSlotWhen`). */
  slot_when?: string;
  monetary_amount?: string;
  monetary_currency?: string;
  counterparty_contact_id?: string;
  /** A commitment's counterparty's name beside `counterparty_contact_id`, by the rule a holder's is
   *  (`counterpartyFor`), and aliased as the same name is everywhere. */
  counterparty_name?: string;
  /** The holder's name beside `holder_contact`, aliased as the same name is
   *  everywhere (`holderNameFor`). */
  holder_name?: string;
  /** An asset out on loan (`onLoanOf`): the borrower by the rule a holder is named by, the day it left and the day
   *  it is due back, `null` when none was agreed. */
  on_loan?: {
    borrower_contact?: string; borrower_name?: string;
    lent_at: number; lent_on?: string; due_back_on: string | null; overdue?: true;
    /** The kit it went out with, when it was not lent by itself. */
    with_kit?: string;
  };
  /** An asset's recorded services (`servicesOf`): the newest few, and over all of them what they cost. */
  services?: {
    recorded: number; cost_in_all: string[]; no_cost_recorded?: number;
    latest: Array<{ on: string; work: string; cost?: string }>;
  };
  long_text?: WorkEntityLongText & {
    truncated?: boolean;
    /** How many characters the LIST clamp removed. Present only with
     *  `truncated`. */
    omitted_chars?: number;
  };
  /** Present when this row's canonical fields were refreshed by a live
   *  vendor read within THIS call (wild-query escalation). */
  live?: true;
}

export interface WorkEntityEscalationError {
  source_id: string;
  kind: 'config' | 'policy' | 'error' | 'unavailable' | 'projection';
  reason: string;
}

/** In LIST results the long text is clamped to keep the tool result
 *  bounded; `truncated: true` + the row's own fidelity marker tell the
 *  agent to `work.read` for the full text.
 *
 *  ⛔⛔ THE CLAMP IS PER-ENTITY BUT THE COST IS PER-RESULT, so a single
 *  constant has to be sized for the worst case and is then needlessly punishing
 *  in the common one. Measured 2026-09-05, one `work.search` result:
 *
 *      clamp | 1 hit | 20 hits | 100 hits      (est-tokens)
 *        280 |   275 |   5,510 |   27,550
 *      5,000 | 2,635 |  52,710 |  263,550
 *
 *  A ONE-HIT search — which is most of them; every per-ring lookup in the
 *  2026-09-05 drives returned exactly one row — was cut to 280 characters to
 *  protect a 100-hit case it was never going to be. 280 chars of a 2,584-char
 *  note is 11% of it, so essentially every record needed a second round-trip
 *  through `work.read` before anything could be done with it.
 *
 *  🔑 SO THE BUDGET IS PER RESULT AND THE CLAMP IS DERIVED FROM IT. The floor
 *  keeps this NEVER WORSE than the old constant: at ~43 hits and above the
 *  division lands under 280 and the floor takes over, so every result that used
 *  to be large is byte-identical. Below that the text grows as the result
 *  shrinks, which is exactly backwards from a fixed clamp and exactly right. */
const LIST_LONG_TEXT_RESULT_BUDGET = 12_000;
/** Per-entity ceiling. One hit must not licence dumping an arbitrarily large
 *  body into a LIST result — `work.read` is the full-text door, and this is a
 *  preview generous enough to answer from, not a replacement for it. */
const LIST_LONG_TEXT_MAX = 4_000;
/** The old fixed constant, kept as the FLOOR. A result big enough to divide
 *  below it gets exactly what it got before this change. */
const LIST_LONG_TEXT_MIN = 280;

/** ⛔ AND EVERY TRUNCATION SAYS HOW MUCH IT TOOK (`omitted_chars`).
 *  `truncated: true` alone tells the model something is missing but not whether
 *  it MATTERS, so 100 missing characters and 8,979 look identical and every
 *  truncation reads as equally worth a `work.read`. Measured 2026-09-05, that
 *  round-trip is not free: under a context trim the `work.read` result — the
 *  biggest thing in the packet — is the FIRST thing the elision rung takes, so
 *  a read made unnecessarily can cost the model the data it already had.
 *  A size lets it decide instead of guess.
 *
 *  Characters of long text each row of an `n`-row result may carry. */
export const listLongTextClamp = (rows: number): number => {
  if (rows <= 0) return LIST_LONG_TEXT_MIN;
  const share = Math.floor(LIST_LONG_TEXT_RESULT_BUDGET / rows);
  return Math.min(LIST_LONG_TEXT_MAX, Math.max(LIST_LONG_TEXT_MIN, share));
};

/** Apply a clamp to an ALREADY-PROJECTED item.
 *
 *  ⚠ Post-hoc on purpose. The clamp depends on how many rows the result
 *  carries, and read-through items are projected one at a time while the fetch
 *  is still running — the count does not exist yet. Projecting them unclamped
 *  and clamping once, where the page is assembled, is what lets local and live
 *  rows share ONE rule instead of two that drift. */
const clampItemLongText = (
  item: WorkEntityToolItem,
  clamp: number,
): WorkEntityToolItem => {
  const long = item.long_text;
  if (long === undefined || long.text.length <= clamp) return item;
  return {
    ...item,
    long_text: {
      field: long.field,
      text: long.text.slice(0, clamp),
      fidelity: long.fidelity,
      truncated: true,
      omitted_chars: long.text.length - clamp,
    },
  };
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
/** The store's own list ceiling — the in-handler filter scans at most
 *  this many rows per call (matches `MAX_LIST_LIMIT`). */
const DISCOVERY_SCAN_CAP = 1000;

// ────────────────────────────────────────────────────────────────
// Small helpers (mirror chat-tool-handlers' local conventions)
// ────────────────────────────────────────────────────────────────

const asObject = (raw: unknown): Record<string, unknown> | null => {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
};

const invalidArgs = (detail: string): ChatDispatchResult => ({
  ok: false,
  reason: 'invalid_args',
  detail,
});

const executionError = (detail: string): ChatDispatchResult => ({
  ok: false,
  reason: 'execution_error',
  detail,
});

const errMessage = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

const isWorkEntityKind = (v: unknown): v is WorkEntityKind =>
  typeof v === 'string' && WORK_ENTITY_KIND_SET.has(v as WorkEntityKind);

const clampLimit = (v: unknown): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : DEFAULT_LIMIT;
  return Math.min(Math.max(n, 1), MAX_LIMIT);
};

// ────────────────────────────────────────────────────────────────
// Lean projection
// ────────────────────────────────────────────────────────────────

const projectItem = (
  entity: WorkEntity,
  opts: { clampLongText: number | false; assetDetail?: boolean; chats?: import('@recued/contracts').BodyNumbersMode },
): WorkEntityToolItem => {
  const item: WorkEntityToolItem = {
    id: entity.id,
    kind: entity._kind,
    source_id: entity.source_id,
    updated_at: entity.updated_at,
  };
  switch (entity._kind) {
    case 'asset': {
      item.__entity = 'asset'; item.name = entity.name; item.title = entity.name;
      item.status = entity.status;
      if (entity.class_id) item.class_id = entity.class_id;
      if (!opts.assetDetail && entity.class_id === PURSUIT_CLASS_ID) {
        item.settings = { how_often: pursuitChatHowOften(entity.settings) };
      }
      if (opts.assetDetail) {
        const detail = assetForModel(entity);
        const fields = ['holder_contact', 'belongs_to', 'document_number', 'serial_number', 'exact_address', 'audience', 'sphere', 'sphere_override',
          'dates', 'readings', 'observations', 'values', 'anchors', 'attributes', 'settings', 'rules', 'retirement', 'field_sources'] as const;
        Object.assign(item, Object.fromEntries(fields.filter(key => detail[key] !== undefined).map(key => [key, detail[key]])));
        if (item.anchors) item.anchors = item.anchors.map(anchor => ({ ...anchor, __entity: 'asset_anchor' as const }));
        // D-339 slice 6 — a Body set to "AI reads the numbers only when you allow it": names, never values.
        const withheld = withheldValuesOf(entity);
        if (withheld) {
          // Slice 13: its dates and details too (a birth date, a gender), and never its conversation.
          delete item.readings; delete item.observations; delete item.dates; delete item.attributes;
          if (item.settings) item.settings = withoutPrivateSettings(item.settings);
          // Slice 15: and a body goal's numbers, kept in its settings.
          if (item.field_sources) item.field_sources = Object.fromEntries(Object.entries(item.field_sources)
            .filter(([key]) => !['readings.', 'observations.', 'dates.', 'attributes.'].some(group => key.startsWith(group))
              && key !== 'settings.goal' && key !== 'settings.ranges'));
          item.values_on_request = valuesOnRequestNote(opts.chats !== undefined ? { ...withheld, chats: opts.chats } : withheld);
        }
      }
      break;
    }
    case 'task':
      item.title = entity.title;
      item.done = entity.done;
      if (entity.state !== undefined) item.state = entity.state;
      if (entity.progress !== undefined) item.progress = entity.progress;
      if (entity.due_at !== undefined) item.due_at = entity.due_at;
      if (entity.priority !== undefined) item.priority = entity.priority;
      if (entity.completed_at !== undefined) item.completed_at = entity.completed_at;
      break;
    case 'project':
      item.title = entity.title;
      item.state = entity.state;
      if (entity.target_completion_at !== undefined) {
        item.target_completion_at = entity.target_completion_at;
      }
      break;
    case 'note':
      if (entity.title !== undefined) item.title = entity.title;
      break;
    case 'commitment':
      item.direction = entity.direction;
      item.lifecycle_state = entity.lifecycle_state;
      item.due_status = entity.due_status;
      item.promised_at = entity.promised_at;
      if (entity.promised_for_at !== undefined) {
        item.promised_for_at = entity.promised_for_at;
      }
      // Its amount, as a booking's below. Without it, asked "How much is this for?" about a commitment saved with
      // 900.00 EUR, the model answered that it "does not specify an amount", 4 of 4 (2026-11-27).
      if (entity.monetary_value !== undefined) {
        item.monetary_amount = entity.monetary_value.amount;
        item.monetary_currency = entity.monetary_value.currency;
      }
      break;
    case 'booking':
      item.title = entity.title;
      item.lifecycle_state = entity.lifecycle_state;
      if (entity.monetary_value !== undefined) {
        item.monetary_amount = entity.monetary_value.amount;
        item.monetary_currency = entity.monetary_value.currency;
      }
      if (entity.counterparty_contact_id !== undefined) {
        item.counterparty_contact_id = entity.counterparty_contact_id;
      }
      // The TIME ITSELF (D-210 A.2), as a pair. An absent pair means "no
      // time agreed yet", never "lookup failed" — an un-timed booking is a
      // real state, so the model must not read absence as an error.
      if (entity.slot_start_at !== undefined && entity.slot_end_at !== undefined) {
        item.slot_start_at = entity.slot_start_at;
        item.slot_end_at = entity.slot_end_at;
      }
      break;
  }
  const long = workEntityLongText(entity);
  if (long !== null) {
    item.long_text = long;
    if (opts.clampLongText !== false) {
      item.long_text = clampItemLongText(item, opts.clampLongText).long_text ?? long;
    }
  }
  return item;
};

type WorkEntityReadScope = ReturnType<NonNullable<WorkEntityReadToolsDeps['getReadScope']>>;

/** Whether this caller may be told who holds an asset at all: both contact grants.
 *  Each holder must still be within the contract's reach (`holderNameFor`). */
const mayNameHolders = (deps: WorkEntityReadToolsDeps, scope: WorkEntityReadScope): boolean => {
  const verb = situationSourceReadOp('contact');
  if (!scope || verb === undefined || !deps.personName) return false;
  const { grants } = scope.context;
  return grants.isVerbOpGranted(verb) && grants.isCollectionReadGranted('contact');
};

/** An asset's holder as a model can join them to the person it was asked about.
 *  `holder_contact` is a contact id: a model told about `pii.Person2` cannot tell
 *  that the id beside "Ana’s passport" is her. The name rides beside it under a
 *  `name` tag, and only by the rule `situation.query` names an item's people by:
 *  both contact grants, and the contact's sphere within the contract's reach. */
const holderNameFor = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  id: string,
): string | undefined => contactInReach(deps, scope, id) ? deps.personName?.(id) : undefined;

/** Whether this caller may be told of this contact: both contact grants, and the contact within the contract's
 *  reach, the rule `situation.query` names an item's people by. */
const contactInReach = (deps: WorkEntityReadToolsDeps, scope: WorkEntityReadScope, id: string): boolean =>
  !!scope && mayNameHolders(deps, scope) && !(scope.limited && !scope.allows({ collection: 'contact', id }));

/** A commitment's counterparty, the person it is owed to or by, so a model can say who and look them up
 *  (`contact.read` by this id): the id and the name, by the rule a holder is named by (`contactInReach`), or
 *  neither. The row is stamped `commitment` for the privacy egress, which aliases both
 *  (`CANONICAL_PII_ENTITY_PRIVACY_TAGS`); an unstamped name would leave the server as it is, since a value no
 *  earlier part of the session aliased rides through untagged. A booking's counterparty, usually a business, stays
 *  a bare id. */
const counterpartyFor = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  row: WorkEntity,
): Pick<WorkEntityToolItem, '__entity' | 'counterparty_contact_id' | 'counterparty_name'> => {
  if (row._kind !== 'commitment' || row.counterparty_contact_id === undefined) return {};
  const id = row.counterparty_contact_id;
  if (!contactInReach(deps, scope, id)) return {};
  const name = deps.personName?.(id);
  return { __entity: 'commitment', counterparty_contact_id: id, ...(name !== undefined ? { counterparty_name: name } : {}) };
};

/** A task's assignee, so a model asked "Who is this assigned to?" can say who and look them up (`contact.read` by
 *  this id, a contact id or the email the Tasks screen's "assign" saves): the id and the name, by the rule a holder
 *  is named by (`contactInReach`), or neither. Stamped `task` for the privacy egress, as a commitment is. */
const assigneeFor = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  row: WorkEntity,
): Pick<WorkEntityToolItem, '__entity' | 'assigned_contact_id' | 'assigned_contact_name'> => {
  if (row._kind !== 'task' || row.assigned_contact_id === undefined) return {};
  const id = row.assigned_contact_id;
  if (!contactInReach(deps, scope, id)) return {};
  const name = deps.personName?.(id);
  return { __entity: 'task', assigned_contact_id: id, ...(name !== undefined ? { assigned_contact_name: name } : {}) };
};

/** How many related contacts a search row names. A meeting's minutes link every attendee to their note
 *  (`record-meeting-minutes`), so a page of such notes would otherwise carry hundreds. */
const SEARCH_ROW_RELATED_CONTACTS = 5;

/** A note's or a project's related contacts, each as its id and name by the rule a holder is named by
 *  (`contactInReach`). A contact outside it is left out and not counted, so the count never tells of one. Given a
 *  `cap` (a search row), the first that many, with `related_contacts_more` counting the rest. Stamped with the
 *  row's kind for the privacy egress. */
const relatedContactsFor = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  row: WorkEntity,
  cap: number | undefined,
): Pick<WorkEntityToolItem, '__entity' | 'related_contacts' | 'related_contacts_more'> => {
  if (row._kind !== 'note' && row._kind !== 'project') return {};
  const ids = [...new Set(row.related_contact_ids)].filter((id) => contactInReach(deps, scope, id));
  if (ids.length === 0) return {};
  const shown = cap === undefined ? ids : ids.slice(0, cap);
  return {
    __entity: row._kind,
    related_contacts: shown.map((id) => {
      const name = deps.personName?.(id);
      return { contact_id: id, ...(name !== undefined ? { name } : {}) };
    }),
    ...(shown.length < ids.length ? { related_contacts_more: ids.length - shown.length } : {}),
  };
};

/** The people a work record names, so a model can say who it is with and read them: a commitment's counterparty, a
 *  task's assignee, a note's or a project's related contacts. A booking's counterparty, usually a business, stays a
 *  bare id (`projectItem`). `cap` limits a search row's related contacts. */
const peopleFor = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  row: WorkEntity,
  cap?: number,
): Pick<WorkEntityToolItem, '__entity' | 'counterparty_contact_id' | 'counterparty_name' | 'assigned_contact_id'
  | 'assigned_contact_name' | 'related_contacts' | 'related_contacts_more'> => ({
  ...counterpartyFor(deps, scope, row),
  ...assigneeFor(deps, scope, row),
  ...relatedContactsFor(deps, scope, row, cap),
});

/** Whether a row names a person by `peopleFor`'s rule, and so carries `PEOPLE_HINT` (`chat-people-hint.ts`). A
 *  booking's counterparty is a bare id with no name beside it (`projectItem`), so a booking never does. */
const namesPeople = (item: WorkEntityToolItem): boolean => item.kind !== 'booking'
  && (item.counterparty_contact_id !== undefined || item.assigned_contact_id !== undefined
    || (item.related_contacts?.length ?? 0) > 0);

/** A booking's slot on the turn's clock, beside the epoch-ms pair it is read
 *  from: `2026-11-14 08:00 – 2026-11-21 18:00 (UTC+00:00)`, as `calendar.search`
 *  writes an event's `when`. Absent without the pair, or when the dispatch carries
 *  no zone (an MCP caller keeps its own clock).
 *
 *  ⛔ Left to convert the pair itself, the model named the wrong month: in the
 *  family-trip run (2026-10-25) a booking of November 14–21 was "September 14–21"
 *  in one answer and "December 14–21, 2026" in another, of the 6 that read it. */
const withSlotWhen = (item: WorkEntityToolItem, zone: string | undefined): WorkEntityToolItem => {
  if (item.slot_start_at === undefined || item.slot_end_at === undefined) return item;
  const when = eventWhenOnTurnClock({ start_at: item.slot_start_at, end_at: item.slot_end_at }, zone);
  return when === undefined ? item : { ...item, slot_when: when };
};

/** A search result names an asset's holder as `work.read` does, so two records
 *  both named "Passport" say whose each is without a read of each. */
const withHolderName = (
  deps: WorkEntityReadToolsDeps,
  scope: WorkEntityReadScope,
  row: WorkEntity,
  item: WorkEntityToolItem,
): WorkEntityToolItem => {
  const holder = row._kind === 'asset' ? row.holder_contact : undefined;
  const name = holder === undefined ? undefined : holderNameFor(deps, scope, holder);
  return name === undefined ? item : { ...item, holder_name: name };
};

/** Who has an asset that is out on loan, since when and until when. Its page says "Lent to Sam Carter"; a model that
 *  read only its `status` answered that "the record doesn't say who has it" (2026-12-24). The borrower is a contact,
 *  so named by the rule a holder is (`contactInReach`); a day needs the turn's zone, and `lent_at` rides without one. */
const onLoanOf = (
  deps: WorkEntityReadToolsDeps,
  resolver: WorkEntityResolver,
  scope: WorkEntityReadScope,
  row: WorkEntity,
  zone: string | undefined,
): Pick<WorkEntityToolItem, 'on_loan'> => {
  const loan = row._kind === 'asset' ? resolver.assetLoan?.(row) : undefined;
  if (loan === undefined) return {};
  const { borrower_id, lent_at, due_on, kit_id } = loan;
  const name = holderNameFor(deps, scope, borrower_id);
  const kit = kit_id !== undefined && !(scope?.limited && !scope.allows({ collection: 'asset', id: kit_id }))
    ? resolver.readEntity('asset', kit_id) : null;
  return { on_loan: {
    ...(contactInReach(deps, scope, borrower_id) ? { borrower_contact: borrower_id } : {}),
    ...(name !== undefined ? { borrower_name: name } : {}),
    lent_at, ...(zone !== undefined ? { lent_on: assetDateAt(lent_at, zone) } : {}),
    due_back_on: due_on,
    ...(zone !== undefined && due_on !== null && due_on < assetDateAt((deps.now ?? Date.now)(), zone) ? { overdue: true as const } : {}),
    ...(kit?._kind === 'asset' ? { with_kit: kit.name } : {}),
  } };
};

/** How many of its services a read of an asset lists, and how much of each one's words. The totals count every one. */
const SERVICES_LISTED = 10;
const SERVICE_WORK_MAX = 300;

/** What was done to an asset and what it cost. Asked what the boiler had cost so far, with 320.00 GBP on its page,
 *  a model that was handed none of it answered that no record carries a cost (2026-12-24). */
const servicesOf = (resolver: WorkEntityResolver, row: WorkEntity): Pick<WorkEntityToolItem, 'services'> => {
  const services = row._kind === 'asset' ? resolver.assetServices?.(row.id, SERVICES_LISTED) : undefined;
  if (services === undefined) return {};
  const amount = (cost: { amount_minor: string; currency: string } | undefined): string | undefined =>
    cost && formatMinorAmount(cost.amount_minor, cost.currency);
  return { services: {
    recorded: services.recorded,
    cost_in_all: services.totals.flatMap((total) => amount(total) ?? []),
    ...(services.missing_count > 0 ? { no_cost_recorded: services.missing_count } : {}),
    latest: services.visits.map((visit) => {
      const cost = amount(visit.cost);
      const work = visit.work_performed;
      return { on: visit.serviced_on, work: work.length > SERVICE_WORK_MAX ? `${work.slice(0, SERVICE_WORK_MAX)}…` : work,
        ...(cost !== undefined ? { cost } : {}) };
    }),
  } };
};

const qualifiedIdForEntity = (entity: WorkEntity): string =>
  qualifyWorkEntityId({
    kind: entity._kind,
    source_id: entity.source_id,
    ...(entity.source_record_id !== undefined
      ? { source_record_id: entity.source_record_id }
      : {}),
    local_id: entity.id,
  });

/** The projects a task, a note, a commitment or a project stands under, as each project's page lists it: the id `work.search` gives the
 *  project, and its title. One this caller may not read is left out. */
const projectsFor = (
  deps: WorkEntityReadToolsDeps, resolver: WorkEntityResolver, scope: WorkEntityReadScope, ctx: ChatDispatchContext, row: WorkEntity,
): Pick<WorkEntityToolItem, 'projects'> => {
  const ids = row._kind === 'task' || row._kind === 'project' ? [row.parent_project_id] : row._kind === 'note' ? row.related_project_ids
    : row._kind === 'commitment' ? row.blocks_project_ids : [];
  if (ids.length === 0 || !deps.isCollectionReadGranted('project', ctx)) return {};
  const projects = [...new Set(ids)].flatMap((id) => {
    if (id === undefined || (scope?.limited && !scope.allows({ collection: 'project', id }))) return [];
    const project = resolver.readEntity('project', id);
    return project?._kind === 'project' ? [{ id: qualifiedIdForEntity(project), title: project.title }] : [];
  });
  return projects.length > 0 ? { projects } : {};
};

const qualifyItem = (
  entity: WorkEntity,
  item: WorkEntityToolItem,
): WorkEntityToolItem => ({
  ...item,
  id: qualifiedIdForEntity(entity),
});

/** Overlay the vendor-current projection onto a lean item. Only the
 *  kind's DECLARED-projectable canonical fields overlay (defined
 *  values win); canonical long-body columns are never overlaid — the
 *  projector's local-only posture (`body: ''` sentinel on note) holds
 *  here too, and the live long text arrives separately from the raw
 *  record's preview paths at FULL fidelity. */
const overlayLive = (
  item: WorkEntityToolItem,
  projected: ProjectedWorkEntityUpsert,
  liveLong: WorkEntityLongText | null,
): WorkEntityToolItem => {
  const out: WorkEntityToolItem = { ...item, live: true };
  switch (projected.kind) {
    case 'task': {
      const w = projected.write;
      if (w.title !== undefined) out.title = w.title;
      if (w.done !== undefined) out.done = w.done;
      if (w.state !== undefined) out.state = w.state;
      if (w.priority !== undefined) out.priority = w.priority;
      if (w.due_at !== undefined) out.due_at = w.due_at;
      if (w.progress !== undefined) out.progress = w.progress;
      if (w.completed_at !== undefined) out.completed_at = w.completed_at;
      break;
    }
    case 'project': {
      const w = projected.write;
      if (w.title !== undefined) out.title = w.title;
      if (w.state !== undefined) out.state = w.state;
      if (w.target_completion_at !== undefined) {
        out.target_completion_at = w.target_completion_at;
      }
      break;
    }
    case 'note': {
      const w = projected.write;
      if (w.title !== undefined) out.title = w.title;
      break;
    }
    default: {
      // Adding a declarable Source kind must also implement its live-read
      // overlay. Never silently inherit note/project semantics.
      const exhaustive: never = projected;
      return exhaustive;
    }
  }
  if (liveLong !== null) out.long_text = liveLong;
  return out;
};

/** Ceiling on live-read long text. A tool result feeds the next model
 *  turn whole (`chat-turn-executor` carries the full payload), so a
 *  multi-MB vendor body must clamp — with `truncated: true`, never
 *  silently (codex MEDIUM). Generous enough for real task/note bodies. */
const LIVE_LONG_TEXT_CAP = 16_000;

/** Extract the record's long text from the declaration's preview
 *  paths — a targeted read serves the raw field the projection would
 *  clamp, which is the point of the `remote_detail` escalation. First
 *  declared preview field with a non-empty string wins (declaration
 *  order, matching the local accessor's preview-lane precedence).
 *
 *  Fidelity is DECLARATION-DRIVEN (codex MEDIUM): 'complete' only when
 *  the author declared `complete_body_required` in `remote_when` —
 *  that is the Source's claim that the remote read serves complete
 *  bodies. Without it the mapped vendor field may itself be an excerpt
 *  (`body_preview`-shaped), so the marker stays the honest 'preview'
 *  floor. */
const extractLiveLongText = (
  declaration: KernelWorkEntitySourceDeclaration,
  raw: Record<string, unknown>,
): (WorkEntityLongText & { truncated?: boolean }) | null => {
  const preview = declaration.projection.preview;
  if (preview === undefined) return null;
  const declaresCompleteBody =
    declaration.read_resolution?.remote_when?.includes('complete_body_required') ?? false;
  for (const [field, spec] of Object.entries(preview)) {
    const value = getByDotPath(raw, spec.field);
    if (typeof value === 'string' && value.length > 0) {
      const fidelity = declaresCompleteBody ? 'complete' as const : 'preview' as const;
      if (value.length > LIVE_LONG_TEXT_CAP) {
        return { field, text: value.slice(0, LIVE_LONG_TEXT_CAP), fidelity, truncated: true };
      }
      return { field, text: value, fidelity };
    }
  }
  return null;
};

// ────────────────────────────────────────────────────────────────
// Shared per-source description (policy + read-op presence)
// ────────────────────────────────────────────────────────────────

const describeSource = (
  targeted: WorkEntityTargetedReadDeps | undefined,
  source_id: string,
): {
  declaration: KernelWorkEntitySourceDeclaration | null;
  policy: KernelWorkEntitySourceDeclaration['read_resolution'] | null;
  has_read_op: boolean;
} => {
  const resolved = targeted?.resolveDeclaration(source_id) ?? null;
  if (resolved === null) return { declaration: null, policy: null, has_read_op: false };
  const { declaration } = resolved;
  const readOp = declaration.ops.read;
  return {
    declaration,
    policy: declaration.read_resolution ?? null,
    has_read_op: typeof readOp === 'string' && readOp.length > 0,
  };
};

/** Run one targeted read + projection for a mirror row. */
const readLive = async (
  targeted: WorkEntityTargetedReadDeps,
  prepared: WorkEntityTargetedReadPrepared,
  source_record_id: string,
  origin: EscalationOrigin,
): Promise<
  | { ok: true; projected: ProjectedWorkEntityUpsert | null; long: WorkEntityLongText | null }
  | { ok: false; kind: WorkEntityEscalationError['kind']; reason: string }
> => {
  const outcome = await runWorkEntitySourceTargetedRead(targeted, {
    prepared,
    source_record_id,
    stepId: TARGETED_READ_STEP_ID,
    auditRecipe: SOURCE_READ_RECIPE,
    ...origin,
  });
  if (!outcome.ok) return outcome;
  // The record must BE the targeted record before anything projects
  // from it (codex HIGH — the write path's read-before-write guard,
  // mirrored): catalog/vendor drift returning a different record would
  // otherwise overlay another record's fields onto this row and serve
  // them as `live: true`.
  const readId = getByDotPath(outcome.record, prepared.declaration.remote.id);
  const readKey =
    typeof readId === 'string' ? readId : typeof readId === 'number' ? String(readId) : '';
  if (readKey !== source_record_id) {
    return {
      ok: false,
      kind: 'error',
      reason:
        `targeted read returned record '${readKey.length > 0 ? readKey : '<no id>'}'`
        + ` — expected '${source_record_id}' (catalog '${prepared.readOp.opKey}' drift?)`,
    };
  }
  const long = extractLiveLongText(prepared.declaration, outcome.record);
  const projected = projectWorkEntitySourceRow({
    declaration: prepared.declaration,
    source_id: prepared.source_id,
    connection_name: prepared.connection_name,
    source_record_id,
    raw: outcome.record,
  });
  if (!projected.ok) {
    // The record arrived but does not project (vendor shape drift /
    // over-cap canonical). The complete long text — the usual reason
    // for escalating — may still have extracted; serve what is honest.
    return long !== null
      ? { ok: true, projected: null, long }
      : { ok: false, kind: 'projection', reason: projected.reason };
  }
  return { ok: true, projected: projected.upsert, long };
};

// ────────────────────────────────────────────────────────────────
// work.search
// ────────────────────────────────────────────────────────────────

const projectedPreviewLongText = (
  projected: ProjectedWorkEntityUpsert,
): WorkEntityLongText | null => {
  const blob = projected.write.source_extension_blob;
  if (blob === undefined || blob === null || typeof blob !== 'object' || Array.isArray(blob)) {
    return null;
  }
  const preview = blob.preview;
  if (preview === undefined || preview === null || typeof preview !== 'object' || Array.isArray(preview)) {
    return null;
  }
  for (const [field, value] of Object.entries(preview as Record<string, unknown>)) {
    if (typeof value === 'string' && value.length > 0) {
      return { field, text: value, fidelity: 'preview' };
    }
  }
  return null;
};

const clampListLongText = (
  value: WorkEntityLongText | null,
  clamp: number | false,
): (WorkEntityLongText & { truncated?: boolean; omitted_chars?: number }) | null => {
  if (value === null || clamp === false || value.text.length <= clamp) return value;
  return {
    ...value,
    text: value.text.slice(0, clamp),
    truncated: true,
    omitted_chars: value.text.length - clamp,
  };
};

/** Project a vendor response directly to the public tool shape. No store write,
 *  local id, sync state, or warehouse event exists on this path. */
const projectReadThroughItem = (
  projected: ProjectedWorkEntityUpsert,
  now: number,
  opts: { clampLongText: number | false; longOverride?: WorkEntityLongText | null },
): WorkEntityToolItem => {
  const write = projected.write;
  const item: WorkEntityToolItem = {
    id: qualifyWorkEntityId({
      kind: projected.kind,
      source_id: write.source_id,
      source_record_id: write.source_record_id,
      local_id: write.source_record_id,
    }),
    kind: projected.kind,
    source_id: write.source_id,
    updated_at: write.source_updated_at ?? now,
    live: true,
  };
  switch (projected.kind) {
    case 'task': {
      const task = projected.write;
      item.title = task.title;
      item.done = task.done ?? false;
      if (task.state !== undefined) item.state = task.state;
      if (task.progress !== undefined) item.progress = task.progress;
      if (task.due_at !== undefined) item.due_at = task.due_at;
      if (task.priority !== undefined) item.priority = task.priority;
      if (task.completed_at !== undefined) item.completed_at = task.completed_at;
      break;
    }
    case 'project': {
      const project = projected.write;
      item.title = project.title;
      item.state = project.state ?? 'active';
      if (project.target_completion_at !== undefined) {
        item.target_completion_at = project.target_completion_at;
      }
      break;
    }
    case 'note':
      if (projected.write.title !== undefined) item.title = projected.write.title;
      break;
    default: {
      // Read-through is a first-class landing posture. A new kind is not
      // complete until its public transient projection is explicit here.
      const exhaustive: never = projected;
      return exhaustive;
    }
  }
  const long = opts.longOverride === undefined
    ? projectedPreviewLongText(projected)
    : opts.longOverride ?? projectedPreviewLongText(projected);
  const bounded = clampListLongText(long, opts.clampLongText);
  if (bounded !== null) item.long_text = bounded;
  return item;
};

interface ReadThroughListPrepared {
  source_id: string;
  connection_name: string;
  declaration: KernelWorkEntitySourceDeclaration;
  manifest: IngredientManifest;
  catalogSlug: string;
  operation: string;
  resultPath: string;
  args: Record<string, unknown>;
}

const prepareReadThroughList = (
  targeted: WorkEntityTargetedReadDeps,
  source_id: string,
):
  | { ok: true; prepared: ReadThroughListPrepared }
  | { ok: false; kind: 'config'; reason: string } => {
  const fail = (reason: string) => ({ ok: false as const, kind: 'config' as const, reason });
  const resolved = targeted.resolveDeclaration(source_id);
  if (resolved === null) return fail(`source '${source_id}' has no work-entity Source declaration`);
  const { declaration, connection_name, connection_config } = resolved;
  if (declaration.sync.posture !== 'read_through') {
    return fail(`source '${source_id}' is not declared read_through`);
  }
  const profile = targeted.fetchDeps.profiles.get(connection_name);
  if (profile === null) {
    return fail(`connection '${connection_name}' has no operation profile (not enrolled?)`);
  }
  const catalogSlug = profile.catalog_slug;
  if (catalogSlug === undefined || catalogSlug.length === 0) {
    return fail(`connection '${connection_name}' carries no catalog binding`);
  }
  const manifest = targeted.fetchDeps.executorConfig.manifests.get(catalogSlug) ?? null;
  if (manifest === null) return fail(`catalog manifest '${catalogSlug}' is not installed`);
  const operation = declaration.ops.list;
  if (operation === undefined || operation === null || operation.length === 0) {
    return fail(`source '${source_id}' declares no list operation`);
  }
  const opRow = manifest.operations?.[operation];
  if (opRow === undefined) return fail(`catalog '${catalogSlug}' declares no '${operation}' operation`);
  if (opRow.risk_tier !== 'read') {
    return fail(`declaration list op '${operation}' is '${opRow.risk_tier}', not read-tier`);
  }
  const resultPath = opRow.result_path ?? manifest.surfaces?.api?.result_path;
  if (resultPath === undefined || resultPath.length === 0) {
    return fail(`catalog '${catalogSlug}' declares no result_path for '${operation}'`);
  }
  const configArgs = resolveConfigArgBindings(
    declaration.op_arg_bindings?.list,
    connection_config,
  );
  if (!configArgs.ok) {
    return fail(
      `list operation needs arg '${configArgs.arg}' from connection config `
      + `'${configArgs.config_key}', which is unset`,
    );
  }
  const hasPersistListDependency = (declaration.source_dependencies ?? []).some(
    (dependency) =>
      dependency.resolve === 'persist'
      && dependency.binds.some((binding) => binding.op === 'list'),
  );
  let dependencyArgs: Record<string, unknown> = {};
  if (hasPersistListDependency) {
    if (targeted.dependencyStore === undefined) {
      return fail('a persist list dependency is declared but no dependency selection store is wired');
    }
    const resolvedDependencies = resolvePersistDependencyListArgs(
      targeted.dependencyStore,
      source_id,
      declaration,
    );
    if (!resolvedDependencies.ok) return fail(resolvedDependencies.reason);
    dependencyArgs = resolvedDependencies.listArgs;
  }
  return {
    ok: true,
    prepared: {
      source_id,
      connection_name,
      declaration,
      manifest,
      catalogSlug,
      operation,
      resultPath,
      args: { ...configArgs.args, ...dependencyArgs },
    },
  };
};

type ReadThroughListOutcome =
  | { ok: true; items: WorkEntityToolItem[]; truncated: boolean; row_error?: string }
  | { ok: false; kind: WorkEntityEscalationError['kind']; reason: string };

const runReadThroughList = async (
  deps: WorkEntityReadToolsDeps,
  targeted: WorkEntityTargetedReadDeps,
  source: SourceRegistration,
  ctx: ChatDispatchContext,
  now: number,
): Promise<ReadThroughListOutcome> => {
  const prepared = prepareReadThroughList(targeted, source.id);
  if (!prepared.ok) return prepared;
  const p = prepared.prepared;
  const admission = admitEscalation(deps, ctx, {
    catalogSlug: p.catalogSlug,
    manifest: p.manifest,
    operation: p.operation,
    connectionName: p.connection_name,
  });
  if (!admission.admitted) return { ok: false, kind: 'policy', reason: admission.reason };
  const origin = escalationOrigin(ctx);
  const run = targeted.runOperation ?? runGatedCatalogOperation;
  const invoked = await run(targeted.fetchDeps, {
    connection_name: p.connection_name,
    manifest: p.manifest,
    catalogSlug: p.catalogSlug,
    operationKey: p.operation,
    args: p.args,
    auditRecipe: SOURCE_READ_RECIPE,
    stepId: 'source_list',
    askReason: 'an on-demand Source read has no approval queue; grant the read operation first',
    ...origin,
  });
  if (!invoked.ok) return invoked;
  const rawRows = getByDotPath(invoked.raw, `result.${p.resultPath}`);
  if (!Array.isArray(rawRows)) {
    return {
      ok: false,
      kind: 'error',
      reason: `'${p.operation}' returned no record array at 'result.${p.resultPath}'`,
    };
  }
  const declaredCap = p.declaration.read_resolution.wild_query.max_remote_records;
  const cap = p.declaration.sync.list_rows === 'reference'
    ? Math.min(declaredCap, WORK_ENTITY_LIST_HYDRATION_MAX_ROWS_PER_CYCLE)
    : declaredCap;
  const rows = rawRows.slice(0, cap);
  const truncated = rawRows.length > cap || invoked.audit?.truncated === true;

  let hydration: WorkEntityTargetedReadPrepared | null = null;
  if (p.declaration.sync.list_rows === 'reference') {
    const readPrepared = prepareWorkEntitySourceTargetedRead(targeted, { source_id: source.id });
    if (!readPrepared.ok) return readPrepared;
    const readAdmission = admitEscalation(deps, ctx, {
      catalogSlug: readPrepared.prepared.catalogSlug,
      manifest: readPrepared.prepared.manifest,
      operation: readPrepared.prepared.readOp.opKey,
      connectionName: readPrepared.prepared.connection_name,
    });
    if (!readAdmission.admitted) {
      return { ok: false, kind: 'policy', reason: readAdmission.reason };
    }
    hydration = readPrepared.prepared;
  }

  const items: WorkEntityToolItem[] = [];
  let rowError: string | undefined;
  for (const listed of rows) {
    if (listed === null || typeof listed !== 'object' || Array.isArray(listed)) {
      rowError ??= 'list response contains a non-record row';
      continue;
    }
    const listedRecord = listed as Record<string, unknown>;
    const rawId = getByDotPath(listedRecord, p.declaration.remote.id);
    const source_record_id = typeof rawId === 'string'
      ? rawId
      : typeof rawId === 'number' ? String(rawId) : '';
    if (source_record_id.length === 0) {
      rowError ??= `a list row carries no id at '${p.declaration.remote.id}'`;
      continue;
    }
    let record = listedRecord;
    if (hydration !== null) {
      const hydrated = await runWorkEntitySourceTargetedRead(targeted, {
        prepared: hydration,
        source_record_id,
        stepId: TARGETED_READ_STEP_ID,
        auditRecipe: SOURCE_READ_RECIPE,
        ...origin,
      });
      if (!hydrated.ok) {
        rowError ??= hydrated.reason;
        continue;
      }
      const hydratedId = getByDotPath(hydrated.record, p.declaration.remote.id);
      const hydratedKey = typeof hydratedId === 'string'
        ? hydratedId
        : typeof hydratedId === 'number' ? String(hydratedId) : '';
      if (hydratedKey !== source_record_id) {
        rowError ??= `targeted hydration returned '${hydratedKey || '<no id>'}', expected '${source_record_id}'`;
        continue;
      }
      record = hydrated.record;
    }
    const projected = projectWorkEntitySourceRow({
      declaration: p.declaration,
      source_id: source.id,
      connection_name: p.connection_name,
      source_record_id,
      raw: record,
    });
    if (!projected.ok) {
      rowError ??= projected.reason;
      continue;
    }
    // ⚠ UNCLAMPED HERE ON PURPOSE — the clamp depends on the result's row
    // count, which does not exist until the page is assembled. Clamping twice,
    // or clamping this half on a different rule, is how one tool ends up with
    // two behaviours nobody can see side by side.
    items.push(projectReadThroughItem(projected.upsert, now, { clampLongText: false }));
  }
  return {
    ok: true,
    items,
    truncated,
    ...(rowError !== undefined ? { row_error: rowError } : {}),
  };
};

/** `work.search` matched nothing, but the collection is NOT empty — the `query`
 *  is what excluded everything.
 *
 *  The GUIDED EMPTY of the fenced paths above, applied to the far more common
 *  cause of a bare zero. `{ entities: [], total: 0 }` reads as "you have no
 *  notes" whatever produced it, and the model states that to the user as a fact
 *  about the world; measured 2026-09-05, a live model met this zero, concluded
 *  the data lived outside its toolset, and abandoned `work.search` — the tool
 *  that had answered the same question twice earlier in the session.
 *
 *  ⚠ The remedy here INVERTS the fenced hints' "do not retry". A grant refusal
 *  cannot be fixed by trying again; a substring miss is fixed by exactly that,
 *  so the hint must license a retry while barring the SAME query — an
 *  unqualified "try again" is the anti-loop invariant's failure mode.
 *
 *  `scanned` is the candidate count the query rejected, so it is a floor when
 *  the scan hit `DISCOVERY_SCAN_CAP` (the D-190 `truncated` honesty precedent);
 *  the caller passes `truncated` and the wording softens to "at least". */
const workEntitySearchQueryMissHint = (
  kind: string,
  query: string,
  scanned: number,
  truncated: boolean,
): string =>
  `no ${kind} matched query "${query}". This is NOT an empty ${kind} collection and NOT `
  + `"the user has none" — ${truncated ? 'at least ' : ''}${scanned} ${kind}(s) exist and the `
  + `query matched none of them. \`query\` requires ALL your words to be present (any order, `
  + `plurals and endings are stemmed), and it matches WHOLE WORDS: a fragment of a word finds `
  + `nothing. Retry with FEWER words, or one distinctive word, or a prefix like \`Kestr*\`; `
  + `or omit \`query\` to list the ${kind}s and pick from them. Do NOT re-send this query `
  + `unchanged, and do not report to the user that they have no ${kind}s.`;

/** Assets the query finds through the name of their holder, or of the person who has
 *  them on loan: every word must be in the asset's own text or that name, so "Maya Chen
 *  passport" finds the asset named "Passport" that Maya Chen holds, "Maya" each asset
 *  she holds, and "Sam" the drill lent to Sam. The index cannot, since it never holds a
 *  name (`assetSearchableText`).
 *
 *  ⛔ A HOLDER COUNTS ONLY WHERE `holderNameFor` WOULD NAME THEM to this caller.
 *  Otherwise the search would answer who holds what for a door that may not read
 *  contacts, or for a contact outside the contract's spheres: a match is as
 *  telling as the name itself.
 *
 *  Judged by the index's own rule (`matchTextsByQuery`), over the newest
 *  `DISCOVERY_SCAN_CAP` held assets; `truncated` says that list filled it. */
const assetsFoundByHolder = (
  deps: WorkEntityReadToolsDeps,
  resolver: WorkEntityResolver,
  scope: WorkEntityReadScope,
  query: string,
): { rows: WorkEntity[]; truncated: boolean } => {
  if (!mayNameHolders(deps, scope)) return { rows: [], truncated: false };
  const held = resolver.listAssetsWithHolder(DISCOVERY_SCAN_CAP);
  const names = new Map<string, string | undefined>();
  const typeTerms = new Map<string, readonly string[]>();
  const nameOf = (id: string | undefined): string[] => {
    if (id === undefined) return [];
    if (!names.has(id)) names.set(id, holderNameFor(deps, scope, id));
    const name = names.get(id);
    return name === undefined ? [] : [name];
  };
  const named = held.flatMap((row): Array<{ row: WorkEntity; name: string }> => {
    if (row._kind !== 'asset') return [];
    const people = [...nameOf(row.holder_contact), ...nameOf(resolver.assetLoan?.(row)?.borrower_id)];
    return people.length === 0 ? [] : [{ row, name: people.join('\n') }];
  });
  const rows = resolver
    .matchTextsByQuery(named.map(({ row, name }) => {
      const classId = row._kind === 'asset' ? row.class_id : undefined;
      if (classId && !typeTerms.has(classId)) typeTerms.set(classId, resolver.assetTypeSearchTerms?.(classId) ?? []);
      return assetSearchableText(row, name, typeTerms.get(classId ?? '') ?? []);
    }), query)
    .map((i) => named[i]?.row)
    .filter((row): row is WorkEntity => row !== undefined);
  return { rows, truncated: held.length >= DISCOVERY_SCAN_CAP };
};

/** Two answers to one search as one list, each record once, newest-updated
 *  first as `searchByText` orders its own. */
const unionNewestFirst = (first: readonly WorkEntity[], second: readonly WorkEntity[]): WorkEntity[] => {
  const seen = new Set(first.map((row) => row.id));
  return [...first, ...second.filter((row) => !seen.has(row.id))]
    .sort((a, b) => b.updated_at - a.updated_at);
};

/** The same words match records of OTHER kinds, so the search picked the wrong
 *  one. A bare zero there reads as "not on file": measured 2026-10-21 (D-325
 *  qualification bench, qwen3.7-plus, lookup off), "When does my passport
 *  expire?" was searched as a note, found nothing, and was answered "I don't
 *  have your passport expiration date recorded anywhere". It was on file as an
 *  asset.
 *
 *  Counts only, and only what this caller could have listed itself: kinds it may
 *  read, from the local index, never a live (read-through) Source, and an asset
 *  by its holder's name as that kind's own search finds it. The caller skips this
 *  for a sphere-limited reader, which is told no counts at all. */
const CROSS_KIND_PROBE_CAP = 50;
const otherKindMatches = (
  deps: WorkEntityReadToolsDeps,
  resolver: WorkEntityResolver,
  kind: WorkEntityKind,
  query: string,
  ctx: ChatDispatchContext,
  scope: WorkEntityReadScope,
): Array<{ kind: WorkEntityKind; count: number; capped: boolean }> => {
  const matches: Array<{ kind: WorkEntityKind; count: number; capped: boolean }> = [];
  for (const other of WORK_ENTITY_KINDS) {
    if (other === kind || !deps.isCollectionReadGranted(other, ctx)) continue;
    const liveOnly = new Set(resolver.listSources(other)
      .filter((source) => source.sync_posture === 'read_through').map((source) => source.id));
    let rows: WorkEntity[];
    let heldCapped = false;
    try {
      rows = resolver.searchByText(other, query, CROSS_KIND_PROBE_CAP);
      if (other === 'asset') {
        const byHolder = assetsFoundByHolder(deps, resolver, scope, query);
        rows = unionNewestFirst(rows, byHolder.rows); heldCapped = byHolder.truncated;
      }
    } catch { continue; }
    const count = rows.filter((row) => !liveOnly.has(row.source_id)).length;
    if (count > 0) matches.push({ kind: other, count, capped: rows.length >= CROSS_KIND_PROBE_CAP || heldCapped });
  }
  return matches;
};
const otherKindsHint = (matches: ReadonlyArray<{ kind: string; count: number; capped: boolean }>): string => {
  const list = (items: string[], last: string) => items.length < 2 ? items.join('')
    : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
  return `The same words match ${list(matches.map((m) => `${m.capped ? 'at least ' : ''}${m.count} `
    + `${m.kind}${m.count === 1 ? '' : 's'}`), 'and')}: search with kind `
    + `${list(matches.map((m) => `"${m.kind}"`), 'or')}. Do not tell the user it is not on file.`;
};

/** A word the search held that no record does, and the indexed word closest to
 *  it, with the readable kinds that hold that word. */
type WorkSpellingSuggestion = FtsSpellingCorrection & {
  kinds: Array<{ kind: WorkEntityKind; count: number; capped: boolean }>;
};

/** "Did you mean" for a search that matched nothing, from the index's own words
 *  — and only words this caller could have found itself.
 *
 *  🔑 A MODEL CANNOT CORRECT A PRIVATE NAME. It fixes "invoce" alone; it cannot
 *  know the owner's landlord is "Castellanos", not "Castelanos", and the zero
 *  reads to it as "not on file". The index is the one party holding both
 *  spellings.
 *
 *  ⛔ CONFIRMED AGAINST WHAT THIS CALLER MAY READ. The index spans every kind
 *  and Source, so a suggestion stands only when records of a kind this caller
 *  may read hold it, counted from the local index and never a live Source — the
 *  reach `otherKindMatches` has. Without that, a narrow grant would learn word
 *  by word what lies outside it. The caller skips this for a sphere-limited
 *  reader, which is told no counts at all. */
const spellingSuggestions = (
  deps: WorkEntityReadToolsDeps,
  resolver: WorkEntityResolver,
  rawQuery: string,
  ctx: ChatDispatchContext,
): WorkSpellingSuggestion[] => {
  const suggestions: WorkSpellingSuggestion[] = [];
  for (const correction of mergeSpellingChecks([resolver.checkSpelling(rawQuery)])) {
    const kinds: WorkSpellingSuggestion['kinds'] = [];
    for (const kind of WORK_ENTITY_KINDS) {
      if (!deps.isCollectionReadGranted(kind, ctx)) continue;
      const liveOnly = new Set(resolver.listSources(kind)
        .filter((source) => source.sync_posture === 'read_through').map((source) => source.id));
      let rows: WorkEntity[];
      try { rows = resolver.searchByText(kind, correction.word, CROSS_KIND_PROBE_CAP); }
      catch { continue; }
      const count = rows.filter((row) => !liveOnly.has(row.source_id)).length;
      if (count > 0) kinds.push({ kind, count, capped: rows.length >= CROSS_KIND_PROBE_CAP });
    }
    if (kinds.length > 0) suggestions.push({ ...correction, kinds });
  }
  return suggestions;
};

/** ⚠ IT NAMES THE KIND, because the record may not be where the model looked:
 *  "Castellanos" can be an asset while the zero came from a note search. And it
 *  asks the model to SAY the reading — a silent substitution would answer about
 *  a record the owner may not have meant, with nothing on screen to catch it. */
const spellingHint = (suggestions: ReadonlyArray<WorkSpellingSuggestion>): string => {
  const join = (items: string[], last: string) => items.length < 2 ? items.join('')
    : `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}`;
  const facts = suggestions.map((s) => `No record holds "${s.typed}", but "${s.word}" is in `
    + `${join(s.kinds.map((k) => `${k.capped ? 'at least ' : ''}${k.count} ${k.kind}`
      + `${k.count === 1 ? '' : 's'}`), 'and')}.`);
  const [only] = suggestions;
  const retry = suggestions.length === 1 && only !== undefined
    ? `If that is who or what the owner meant, search again for "${only.word}" with kind `
      + `${join(only.kinds.map((k) => `"${k.kind}"`), 'or')}, and begin your answer by telling `
      + `the owner you read "${only.typed}" as "${only.word}": it may be a different name.`
    : 'If those are who or what the owner meant, search again with them, and begin your answer '
      + 'by telling the owner how you read their words: they may be different names.';
  return `${facts.join(' ')} ${retry}`;
};

/** Match live read-through items against `query` USING THE SAME MATCHER the
 *  local half uses — the store's `matchTextsByQuery`, which runs them through a
 *  temp FTS table on its own connection with the same tokenizer and the same
 *  `toFtsMatch`.
 *
 *  ⛔ WHY NOT JUST FILTER THEM IN JS. Because then one tool would carry two
 *  matching grammars: the local half stems and tokenizes, this half would do
 *  something hand-written that approximates it. The same record would be
 *  findable from one Source and not another, for no reason a user could see,
 *  and the two would drift apart on the first change to either. Every rule in
 *  this codebase that grew hand-written exceptions ended up with the exceptions
 *  AS the bug report. So this CALLS the rule rather than re-implementing it.
 *
 *  ⛔ AND IT DOES NOT OPEN ITS OWN DATABASE. The first cut built a throwaway
 *  `new Database(':memory:')` here, which reddened the D-212 chokepoint ratchet
 *  (`openDatabase` is the SOLE production SQLite constructor, so an encrypted
 *  realm has exactly one door). Routing through the store's existing connection
 *  is both the compliant and the simpler answer — no second driver handle, and
 *  the scratch table is `temp.`, so nothing lands in the user's database. */
const matchReadThroughByText = (
  items: WorkEntityToolItem[],
  kind: WorkEntityKind,
  query: string,
  resolver: WorkEntityResolver,
): WorkEntityToolItem[] => {
  if (items.length === 0) return items;
  const texts = items.map((item) =>
    workEntitySearchableText(kind, {
      title: item.title ?? null,
      ...(item.long_text !== undefined && item.long_text !== null
        ? { [item.long_text.field]: item.long_text.text }
        : {}),
    }),
  );
  return resolver
    .matchTextsByQuery(texts, query)
    .map((i) => items[i])
    .filter((item): item is WorkEntityToolItem => item !== undefined);
};

export const runWorkEntitySearchTool = async (
  deps: WorkEntityReadToolsDeps,
  rawArgs: unknown,
  ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  const args = asObject(rawArgs);
  if (!args) return invalidArgs('args must be an object');
  if (!isWorkEntityKind(args.kind)) {
    return invalidArgs(`kind must be one of: ${WORK_ENTITY_KINDS.join(', ')}`);
  }
  const kind = args.kind;
  const scope = deps.getReadScope?.(ctx);
  // The `core.work-entity.read` VERB-OP fence — FIRST, because it is the coarser
  // axis: it decides whether this caller may use the tool AT ALL, independent of
  // which kind was asked for. Ordering it before the per-kind fence keeps the
  // refusal HONEST — an ungranted caller must be told the verb is missing, not
  // handed a `data.<kind>` hint naming a grant that cannot lift their refusal.
  // Same guided-empty envelope + anti-loop invariant as the fence below.
  if (!deps.isVerbOpGranted(ctx)) {
    return {
      ok: true,
      result: { entities: [], total: 0, hint: workEntityReadVerbOpFencedHint(isOwnersOwnCall(ctx.execution_source)) },
      ...ownerSwitchFix('core.work-entity.read', ctx.execution_source),
    };
  }
  // D-205 #3 — the `data.<kind>` read fence, BEFORE the resolver is touched. The GUIDED
  // EMPTY (`ok: true` + `hint`), never `ok:false` — the Tier-1 anti-loop invariant. A bare
  // `{ entities: [], total: 0 }` would be indistinguishable from "you have no notes", so
  // the hint is what stops the model reporting a policy refusal as a fact about the world.
  if (!deps.isCollectionReadGranted(kind, ctx)) {
    return {
      ok: true,
      result: { entities: [], total: 0, hint: collectionReadFencedHint(kind, isOwnersOwnCall(ctx.execution_source)) },
      ...ownerSwitchFix(`data.${kind}`, ctx.execution_source),
    };
  }
  const query = typeof args.query === 'string' && args.query.length > 0
    ? args.query.toLowerCase()
    : undefined;
  // The query AS SENT, for the miss hint to echo. Echoing the lowercased form
  // would show the model a string it did not write, next to a sentence telling
  // it the match is case-insensitive — an invitation to retry on casing, which
  // is the one edit guaranteed not to help.
  const rawQuery = typeof args.query === 'string' ? args.query : '';
  const source_id = typeof args.source_id === 'string' && args.source_id.length > 0
    ? args.source_id
    : undefined;
  const done = typeof args.done === 'boolean' ? args.done : undefined;
  if (done !== undefined && kind !== 'task') {
    return invalidArgs("the 'done' filter applies to kind 'task' only");
  }
  const needs = { detail: args.detail === true, current: args.current === true };
  const limit = clampLimit(args.limit);

  const resolver = deps.getResolver();
  if (!resolver) return executionError('work-entity resolver unavailable');
  const registrations = resolver.listSources(kind);
  const targeted = deps.getTargetedReadDeps();
  let limitations: Array<{ source_id: string; limitations: string[] }> = [];
  let narrow: { cap: string; detail: string } | undefined;
  const escalationErrors: WorkEntityEscalationError[] = [];
  const escalatedReads: Array<{ source_id: string; record_ids: string[] }> = [];

  // D-187 Sources half — the per-Source `mcp_exposed` filter that used to sit
  // here is GONE, and nothing replaces it at this level. It was a GLOBAL flag
  // standing in for a verb grant that did not exist when it was written; the
  // contract now governs this read per-door, upstream, through
  // `core.work-entity.read` (owner-on / door-off) ∧ the `data.<kind>`
  // collection grant — both already enforced above. Disabled Sources are
  // excluded by the store's own read WHERE, for the owner too, so there is no
  // per-Source narrowing left to apply and no `hidden_sources` disclosure to
  // make: a door either holds the verb and sees the kind, or never reaches
  // here. Both channels now traverse the same two gates for EXPOSURE.
  //
  // ⚠ One `mcp_wire` asymmetry deliberately SURVIVES, and it is about
  // `enabled`, not exposure: `work.read`'s by-id path bypasses the store's
  // polymorphic read WHERE, so it re-checks `enabled` and hides a disabled
  // Source's row from an external door while the owner keeps the CRUD `get`
  // disabled-row visibility. That rule predates this change and is untouched.

  let rows: WorkEntity[];
  let heldScanCapped = false;
  try {
    if (query !== undefined) {
      // 🔑 THE QUERY IS ANSWERED BY THE INDEX, NOT BY FILTERING A WINDOW.
      // The list below reads `ORDER BY updated_at DESC LIMIT DISCOVERY_SCAN_CAP`,
      // so filtering it in JS made `work.search` blind to everything past a
      // user's 1000 most-recently-touched records of a kind — a note from last
      // year was unfindable however exact the query, and the tool returned an
      // honest-looking zero. Matching in the index reaches every row.
      //
      // `source_id` scoping stays a post-filter: the index is keyed by kind, and
      // a Source has no bearing on whether the TEXT matches. Validate it first
      // so a bad `source_id` still errors rather than silently narrowing.
      if (source_id !== undefined) resolver.listByKindScoped(kind, source_id, { limit: 1 });
      rows = resolver.searchByText(kind, query, DISCOVERY_SCAN_CAP);
      // An asset is found by its holder's name as well, which the index never holds.
      if (kind === 'asset') {
        const byHolder = assetsFoundByHolder(deps, resolver, scope, query);
        rows = unionNewestFirst(rows, byHolder.rows); heldScanCapped = byHolder.truncated;
      }
      if (source_id !== undefined) rows = rows.filter((row) => row.source_id === source_id);
    } else {
      rows = source_id !== undefined
        ? resolver.listByKindScoped(kind, source_id, { limit: DISCOVERY_SCAN_CAP })
        : resolver.listByKind(kind, { limit: DISCOVERY_SCAN_CAP });
    }
  } catch (e) {
    if (e instanceof WorkEntityResolverError) return invalidArgs(e.message);
    return executionError(errMessage(e));
  }
  // A read-through declaration is a hard no-materialization boundary. Filter
  // any residue defensively (the boot migration purges it) so an interrupted
  // migration cannot duplicate or serve retained rows.
  const readThroughIds = new Set(
    registrations
      .filter((source) => source.sync_posture === 'read_through')
      .map((source) => source.id),
  );
  const scannedToLimit = rows.length >= DISCOVERY_SCAN_CAP || heldScanCapped;
  if (scope?.limited && scannedToLimit) return { ok: true, result: { refused: true,
    hint: 'This reader could not complete the scoped query. Narrow to a source or use situation.query. No records or counts were released.' } };
  rows = rows.filter((row) => !readThroughIds.has(row.source_id) && (!scope?.limited || scope.allows({ collection: kind, id: row.id })))
    .map(row => scope?.limited ? scope.cleanWork(row) : row);

  // No silent caps: a scan that filled the store ceiling MAY have more
  // rows beyond it — `total` is then a floor, and the result says so
  // (the D-190 `truncated` honesty precedent).
  let scan_truncated = scope?.limited ? false : scannedToLimit;
  if (done !== undefined) {
    rows = rows.filter((r) => r._kind === 'task' && r.done === done);
  }
  // ⚠ NO LOCAL QUERY FILTER HERE ANY MORE — `rows` is already the index's
  // answer when `query` is set. Re-applying the old substring test would
  // re-narrow the result to the substring semantics the index exists to
  // replace, silently dropping every stem and word-order match it just found.
  //
  // The candidate pool for the miss hint therefore comes from a COUNT, not from
  // the length of a list we were about to filter: "how many of this kind exist"
  // is the question the hint answers, and with the filter gone there is no
  // pre-filter list to measure.
  //
  // ⛔ `done` SUPPRESSES THE HINT, because with it set the pool is unknowable
  // cheaply. `done` has no SQL filter (`WorkEntityListQuery` carries none — it
  // is applied in JS), so `countByKind` counts rows the caller's own narrowing
  // may already have removed. The hint would then assert "N exist and the query
  // matched none" when the truth might be "the query matched, and `done`
  // excluded it" — a confident wrong explanation, which is strictly worse than
  // the bare zero this whole mechanism exists to replace.
  let queryCandidatePool = scope?.limited || query === undefined || done !== undefined
    ? 0
    : resolver.countByKind(kind, source_id);

  // Read-through Sources join the same polymorphic result, but their rows are
  // fetched and projected transiently. The declaration cap applies before any
  // invoke fan-out; over-cap asks for a Source scope instead of guessing which
  // high-security system to query.
  const readThroughSources = registrations.filter((source) =>
    source.sync_posture === 'read_through'
    && (source_id === undefined || source.id === source_id)
    && !scope?.limited
  );
  let readThroughItems: WorkEntityToolItem[] = [];
  if (readThroughSources.length > 0) {
    const maxSources = Math.min(
      ...readThroughSources.map((source) =>
        describeSource(targeted, source.id).policy?.wild_query.max_sources ?? 3),
    );
    if (readThroughSources.length > maxSources) {
      narrow = {
        cap: 'max_sources',
        detail:
          `the query would read ${readThroughSources.length} live Sources; the cap is `
          + `${maxSources} — retry with source_id to choose fewer Sources`,
      };
    } else if (targeted === undefined) {
      for (const source of readThroughSources) {
        escalationErrors.push({
          source_id: source.id,
          kind: 'config',
          reason: 'read-through substrate not wired',
        });
      }
    } else {
      const now = (deps.now ?? Date.now)();
      for (const source of readThroughSources) {
        const live = await runReadThroughList(deps, targeted, source, ctx, now);
        if (!live.ok) {
          escalationErrors.push({ source_id: source.id, kind: live.kind, reason: live.reason });
          continue;
        }
        if (live.truncated) scan_truncated = true;
        if (live.row_error !== undefined) {
          escalationErrors.push({
            source_id: source.id,
            kind: 'projection',
            reason: live.row_error,
          });
        }
        readThroughItems.push(...live.items);
      }
    }
  }
  if (done !== undefined) {
    readThroughItems = readThroughItems.filter((item) => item.done === done);
  }
  if (scope?.limited) readThroughItems = readThroughItems.filter(item => scope.allows({ collection: kind, id: item.id }));
  // Read-through items are the other half of `total`, so they are the other half
  // of the pool — counting only local rows would call a live-Source-only miss an
  // empty collection, which is the exact confusion the hint exists to prevent.
  queryCandidatePool += readThroughItems.length;
  if (query !== undefined) {
    readThroughItems = matchReadThroughByText(readThroughItems, kind, query, resolver);
  }

  const candidates: Array<
    | { kind: 'local'; updated_at: number; row: WorkEntity }
    | { kind: 'read_through'; updated_at: number; item: WorkEntityToolItem }
  > = [
    ...rows.map((row) => ({ kind: 'local' as const, updated_at: row.updated_at, row })),
    ...readThroughItems.map((item) => ({
      kind: 'read_through' as const,
      updated_at: item.updated_at,
      item,
    })),
  ];
  candidates.sort((a, b) => b.updated_at - a.updated_at);
  const total = candidates.length;
  const pageCandidates = candidates.slice(0, limit);
  const page = pageCandidates
    .filter((candidate): candidate is Extract<(typeof candidates)[number], { kind: 'local' }> =>
      candidate.kind === 'local')
    .map((candidate) => candidate.row);
  // ONE clamp for the whole result, derived from how many rows it carries, and
  // applied identically to local rows and live read-through items.
  const longTextClamp = listLongTextClamp(pageCandidates.length);
  let items = pageCandidates.map((candidate) => withSlotWhen(
    candidate.kind === 'local'
      ? { ...withHolderName(deps, scope, candidate.row, projectItem(candidate.row, { clampLongText: longTextClamp })),
        ...onLoanOf(deps, resolver, scope, candidate.row, ctx.time_zone),
        ...peopleFor(deps, scope, candidate.row, SEARCH_ROW_RELATED_CONTACTS),
        ...projectsFor(deps, resolver, scope, ctx, candidate.row) }
      : clampItemLongText(candidate.item, longTextClamp),
    ctx.time_zone,
  ));

  // Freshness verdicts for the query's scope — same filter composition
  // as the rows (the CRUD handler precedent). Null = sync substrate
  // unwired; the field is then ABSENT (distinguishable from an empty
  // scope, the D-192 wire convention).
  const freshness = resolver.sourceFreshness(kind, {
    ...(source_id !== undefined ? { source_id } : {}),
  });

  if (!scope?.limited && (needs.detail || needs.current) && freshness !== null && page.length > 0) {
    const verdictBySource = new Map(freshness.map((f) => [f.source_id, f]));
    // One wild-query input per Source the PAGE actually draws from —
    // escalating rows the answer will not include would waste the cap.
    const bySource = new Map<string, WorkEntity[]>();
    for (const row of page) {
      const list = bySource.get(row.source_id) ?? [];
      list.push(row);
      bySource.set(row.source_id, list);
    }
    const inputs: WildQuerySourceInput[] = [];
    for (const [sid, sourceRows] of bySource) {
      const verdict = verdictBySource.get(sid);
      if (verdict === undefined) continue; // outside the freshness scope (e.g. disabled)
      const described = describeSource(targeted, sid);
      inputs.push({
        freshness: verdict,
        policy: described.policy,
        has_read_op: described.has_read_op,
        // Rows without a vendor identity (locally created, not yet
        // pushed) have nothing to fetch — the local row IS the truth.
        candidate_record_ids: sourceRows
          .filter((r) => typeof r.source_record_id === 'string')
          .map((r) => r.id),
      });
    }
    const plan = planWorkEntityWildQueryReads(inputs, needs);
    if (plan.mode === 'local') {
      limitations = plan.limitations.map((l) => ({ ...l, limitations: [...l.limitations] }));
    } else if (plan.mode === 'ask_to_narrow') {
      narrow = { cap: plan.cap, detail: plan.detail };
      limitations = plan.limitations.map((l) => ({ ...l, limitations: [...l.limitations] }));
    } else {
      limitations = plan.limitations.map((l) => ({ ...l, limitations: [...l.limitations] }));
      const byId = new Map(page.map((r) => [r.id, r]));
      const origin = escalationOrigin(ctx);
      for (const read of plan.reads) {
        if (targeted === undefined) {
          escalationErrors.push({
            source_id: read.source_id,
            kind: 'config',
            reason: 'targeted-read substrate not wired',
          });
          continue;
        }
        const prep = prepareWorkEntitySourceTargetedRead(targeted, {
          source_id: read.source_id,
        });
        if (!prep.ok) {
          escalationErrors.push({ source_id: read.source_id, kind: prep.kind, reason: prep.reason });
          continue;
        }
        // THE ADMISSION SEAM — after prepare (admission needs the
        // bound catalog + the declared read op), before any vendor
        // invoke (prepare is pure config resolution, so a refusal
        // keeps the zero-invoke property). Mirrors the door's own
        // dispatch order: resolve the binding, then admit.
        const admission = admitEscalation(deps, ctx, {
          catalogSlug: prep.prepared.catalogSlug,
          manifest: prep.prepared.manifest,
          operation: prep.prepared.readOp.opKey,
          connectionName: prep.prepared.connection_name,
        });
        if (!admission.admitted) {
          escalationErrors.push({
            source_id: read.source_id,
            kind: 'policy',
            reason: admission.reason,
          });
          continue;
        }
        const succeeded: string[] = [];
        for (const record_id of read.record_ids) {
          const row = byId.get(record_id);
          const source_record_id = row?.source_record_id;
          if (row === undefined || typeof source_record_id !== 'string') continue;
          const live = await readLive(targeted, prep.prepared, source_record_id, origin);
          if (!live.ok) {
            escalationErrors.push({ source_id: read.source_id, kind: live.kind, reason: live.reason });
            // A failed Source fails for the rest of its records too
            // (policy refusals + config gaps are per-Source); stop
            // rather than repeat the same denied invoke.
            break;
          }
          succeeded.push(record_id);
          items = items.map((item) =>
            item.id === record_id
              ? live.projected !== null
                ? overlayLive(item, live.projected, live.long)
                : { ...item, live: true, ...(live.long !== null ? { long_text: live.long } : {}) }
              : item,
          );
        }
        if (succeeded.length > 0) {
          escalatedReads.push({ source_id: read.source_id, record_ids: succeeded });
        }
      }
    }
  }

  // The same words in other kinds, only when nothing matched here, and never
  // for a source- or `done`-narrowed search or a sphere-limited reader.
  const elsewhere = total === 0 && query !== undefined && source_id === undefined
    && done === undefined && !scope?.limited
    ? otherKindMatches(deps, resolver, kind, query, ctx, scope)
    : [];
  // A word no record holds, and the closest one a readable record does — under
  // the same conditions, and only when the words matched nowhere else.
  const respelled = total === 0 && query !== undefined && source_id === undefined
    && done === undefined && !scope?.limited && elsewhere.length === 0
    ? spellingSuggestions(deps, resolver, rawQuery, ctx)
    : [];
  const rowByLocalId = new Map(page.map((row) => [row.id, row]));
  const qualifyLocalId = (localId: string): string => {
    const row = rowByLocalId.get(localId);
    return row === undefined ? localId : qualifiedIdForEntity(row);
  };
  return {
    ok: true,
    result: {
      entities: items.map((item) => {
        const row = rowByLocalId.get(item.id);
        return row === undefined ? item : qualifyItem(row, item);
      }),
      total,
      ...(items.some(namesPeople) ? { people_hint: PEOPLE_HINT } : {}),
      // The guided empty for a query miss. Gated on a NON-EMPTY pool: when the
      // pool is 0 the bare zero is already true ("you have no notes"), and a
      // hint there would talk the model out of a correct answer.
      //
      // ⚠ `query !== undefined` is REDUNDANT TODAY and is kept as a local
      // statement of the precondition, not as a live gate — mutation-tested
      // 2026-09-05, it is the one clause here no test can kill. With no query
      // neither filter above runs, so `total === queryCandidatePool` and the
      // pool clause already excludes this branch. What it guards is the
      // NON-LOCAL coupling: that identity is an accident of where the pool is
      // captured (two sites, ~60 lines apart), and a refactor moving either one
      // could let this fire with `rawQuery` empty — rendering `query ""` at the
      // user. Cheap insurance against a break that would otherwise be silent.
      ...(total === 0 && query !== undefined && queryCandidatePool > 0
        ? {
            hint: [workEntitySearchQueryMissHint(
              kind,
              rawQuery,
              queryCandidatePool,
              scan_truncated,
            ), ...(elsewhere.length > 0 ? [otherKindsHint(elsewhere)] : []),
            ...(respelled.length > 0 ? [spellingHint(respelled)] : [])].join(' '),
          }
        : elsewhere.length > 0
          ? { hint: `no ${kind} matched query "${rawQuery}". ${otherKindsHint(elsewhere)}` }
          : respelled.length > 0
            ? { hint: `no ${kind} matched query "${rawQuery}". ${spellingHint(respelled)}` }
            : {}),
      ...(scan_truncated ? { scan_truncated } : {}),
      ...(freshness !== null ? { source_freshness: scope?.limited ? freshness.filter(row => page.some(item => item.source_id === row.source_id)) : freshness } : {}),
      ...(scope?.limited ? { hint: 'Only locally verified records in this contract\'s spheres are included. Live-only sources and related records without a verified sphere are withheld.' } : {}),
      ...(limitations.length > 0 ? { limitations } : {}),
      ...(narrow !== undefined ? { narrow } : {}),
      ...(escalatedReads.length > 0
        ? {
            escalated: escalatedReads.map((entry) => ({
              ...entry,
              record_ids: entry.record_ids.map(qualifyLocalId),
            })),
          }
        : {}),
      ...(escalationErrors.length > 0 ? { escalation_errors: escalationErrors } : {}),
    },
  };
};

// ────────────────────────────────────────────────────────────────
// work.read
// ────────────────────────────────────────────────────────────────

const READ_FIDELITIES: ReadonlySet<string> = new Set([
  'rich_meta',
  'remote_detail',
  'current_remote',
]);

export const runWorkEntityReadTool = async (
  deps: WorkEntityReadToolsDeps,
  rawArgs: unknown,
  ctx: ChatDispatchContext,
): Promise<ChatDispatchResult> => {
  const args = asObject(rawArgs);
  if (!args) return invalidArgs('args must be an object');
  if (!isWorkEntityKind(args.kind)) {
    return invalidArgs(`kind must be one of: ${WORK_ENTITY_KINDS.join(', ')}`);
  }
  const kind = args.kind;
  const scope = deps.getReadScope?.(ctx);
  // D-205 #3 — the `data.<kind>` read fence, BEFORE the resolver is touched.
  //
  // ⚠ This tool's not-found shape is `{ entity: null, found: false }`, so a refusal that
  // reused it would tell the model **"that task does not exist"** — a policy decision
  // laundered into a fact about the world, and the model states it to the user as one. The
  // `hint` is the ONLY thing separating "you may not read this" from "this is not there";
  // it says so in as many words. Still `ok: true` (the Tier-1 anti-loop invariant).
  // The `core.work-entity.read` VERB-OP fence — FIRST (the coarser axis; see the
  // twin in `runWorkEntitySearchTool`). This tool's not-found shape lies harder
  // than the search tool's: `{ entity: null, found: false }` reads as "that task
  // does not exist", so an unlabelled verb refusal here becomes a policy decision
  // laundered into a fact about a SPECIFIC record the user just named.
  if (!deps.isVerbOpGranted(ctx)) {
    return {
      ok: true,
      result: { entity: null, found: false, hint: workEntityReadVerbOpFencedHint(isOwnersOwnCall(ctx.execution_source)) },
      ...ownerSwitchFix('core.work-entity.read', ctx.execution_source),
    };
  }
  if (!deps.isCollectionReadGranted(kind, ctx)) {
    return {
      ok: true,
      result: { entity: null, found: false, hint: collectionReadFencedHint(kind, isOwnersOwnCall(ctx.execution_source)) },
      ...ownerSwitchFix(`data.${kind}`, ctx.execution_source),
    };
  }
  const id = typeof args.id === 'string' && args.id.length > 0 ? args.id : undefined;
  if (id === undefined) return invalidArgs('id is required');
  let fidelity: WorkEntityReadFidelity = 'rich_meta';
  if (args.fidelity !== undefined) {
    // `write_preflight` is the write executor's internal class — the
    // model never requests it; a write's preflight read rides the
    // write dispatch itself.
    if (typeof args.fidelity !== 'string' || !READ_FIDELITIES.has(args.fidelity)) {
      return invalidArgs('fidelity must be one of: rich_meta, remote_detail, current_remote');
    }
    fidelity = args.fidelity as WorkEntityReadFidelity;
  }
  // Opt-IN, and deliberately so: the relationship fan-out is free of extra
  // grants but not free of tokens, and most reads do not want it.
  if (args.include_related !== undefined && typeof args.include_related !== 'boolean') {
    return invalidArgs('include_related must be a boolean');
  }
  const includeRelated = args.include_related === true;

  const resolver = deps.getResolver();
  if (!resolver) return executionError('work-entity resolver unavailable');

  let entity: WorkEntity | null;
  try {
    const qualified = parseQualifiedWorkEntityId(id);
    if (qualified !== null && qualified.kind !== kind) {
      return invalidArgs(
        `QUALIFIED_ID_KIND_MISMATCH: work.read requested '${kind}', but the id is for `
          + `'${qualified.kind}'. Retry with kind '${qualified.kind}' and the same id.`,
      );
    }
    if (qualified?.identity === 'source') {
      const registration = resolver
        .listSources(kind)
        .find((source) => source.id === qualified.source_id);
      if (registration?.sync_posture === 'read_through') {
        if (scope?.limited) return { ok: true, result: { refused: true, hint: 'This live-only record has no locally verified sphere. Ask the owner to place it before using this contract to read it.' } };
        const now = (deps.now ?? Date.now)();
        const freshness = classifyWorkEntitySourceFreshness(registration, null, now);
        const targeted = deps.getTargetedReadDeps();
        const plan: WorkEntityReadPlan = {
          action: 'remote',
          reasons: ['current_remote_required'],
        };
        if (targeted === undefined) {
          return executionError(
            `read-through source '${registration.id}' could not be read: targeted-read substrate not wired`,
          );
        }
        const prep = prepareWorkEntitySourceTargetedRead(targeted, {
          source_id: registration.id,
        });
        if (!prep.ok) {
          return executionError(
            `read-through source '${registration.id}' could not be read: ${prep.reason}`,
          );
        }
        const admission = admitEscalation(deps, ctx, {
          catalogSlug: prep.prepared.catalogSlug,
          manifest: prep.prepared.manifest,
          operation: prep.prepared.readOp.opKey,
          connectionName: prep.prepared.connection_name,
        });
        if (!admission.admitted) {
          return executionError(
            `read-through source '${registration.id}' could not be read: ${admission.reason}`,
          );
        }
        const live = await readLive(
          targeted,
          prep.prepared,
          qualified.record_id,
          escalationOrigin(ctx),
        );
        if (!live.ok) {
          return executionError(
            `read-through source '${registration.id}' could not be read: ${live.reason}`,
          );
        }
        if (live.projected === null) {
          return executionError(
            `read-through source '${registration.id}' returned a record that failed canonical projection`,
          );
        }
        return {
          ok: true,
          result: {
            entity: withSlotWhen(projectReadThroughItem(live.projected, now, {
              clampLongText: false,
              longOverride: live.long,
            }), ctx.time_zone),
            found: true,
            source_freshness: freshness,
            plan,
            live_read_at: now,
            // A read_through row is never materialized, so it owns no edges.
            // Say that, rather than letting the key be absent — an absent
            // `related` after the caller ASKED for it is indistinguishable from
            // a record that genuinely has none.
            ...(includeRelated ? relatedFor(deps, kind, undefined) : {}),
          },
        };
      }
    } else if (qualified?.identity === 'local') {
      const registration = resolver
        .listSources(kind)
        .find((source) => source.id === qualified.source_id);
      if (registration?.sync_posture === 'read_through') {
        return invalidArgs(
          `QUALIFIED_ID_LOCAL_ONLY: source '${registration.id}' is read_through and has no `
          + 'local row id. Retry with work.search and pass its source-qualified id unchanged.',
        );
      }
    }
    entity = qualified === null
      ? resolver.readEntity(kind, id)
      : qualified.identity === 'source'
        ? resolver.readEntityBySourceIdentity(
            kind,
            qualified.source_id,
            qualified.record_id,
          )
        : resolver.readEntity(kind, qualified.record_id);
    if (
      qualified?.identity === 'local'
      && entity !== null
      && entity.source_id !== qualified.source_id
    ) {
      return invalidArgs(
        `SOURCE_MISMATCH: the id names source '${qualified.source_id}', but the row belongs `
          + `to '${entity.source_id}'. Retry with 'work.search' and pass the returned id unchanged.`,
      );
    }
  } catch (e) {
    if (e instanceof QualifiedWorkEntityIdError) return invalidArgs(e.message);
    if (e instanceof WorkEntityResolverError) return invalidArgs(e.message);
    return executionError(errMessage(e));
  }
  if (entity === null) {
    return { ok: true, result: { entity: null, found: false } };
  }
  if (scope?.limited && !scope.allows({ collection: kind, id: entity.id })) return { ok: true, result: { refused: true, hint: 'This record is outside the contract spheres or is unsorted. This is a permission refusal, not evidence that it does not exist. Do not retry.' } };
  const row = scope?.limited ? scope.cleanWork(entity) : entity;
  // ⛔ THE LAST PER-CHANNEL SPECIAL-CASE IN THIS MODULE IS GONE (D-187 Sources
  // half). This block re-checked `mcp_exposed`, then (after that flag died)
  // `enabled`, on the by-id path because it bypasses the store's polymorphic
  // read WHERE. Both flags are now deleted, so `work.read` resolves the same
  // way for owner chat and for `mcp_wire`: the contract decides
  // (`core.work-entity.read` ∧ `data.<kind>`, enforced above), and reads fan
  // out over every registered Source. Do not reintroduce a channel branch
  // here — a read that differs by channel below the grant layer is exactly the
  // shape this whole thread removed.

  const now = (deps.now ?? Date.now)();
  const targeted = deps.getTargetedReadDeps();
  const verdicts = resolver.sourceFreshness(kind, {
    source_id: row.source_id,
  });
  const freshness: WorkEntitySourceFreshness = verdicts?.[0]
    ?? classifyWorkEntitySourceFreshness(
      resolver.listSources(kind).find((s) => s.id === row.source_id)
        ?? { id: row.source_id, source_kind: 'connection' },
      null,
      now,
    );
  const described = describeSource(targeted, row.source_id);
  const plan: WorkEntityReadPlan = resolveWorkEntityReadPlan({
    fidelity,
    freshness,
    policy: described.policy,
    has_read_op: described.has_read_op,
  });

  const chats = deps.bodyNumbersFor?.(ctx);
  const item = withSlotWhen(qualifyItem(row, projectItem(row, { clampLongText: false, assetDetail: true,
    ...(chats !== undefined ? { chats } : {}) })), ctx.time_zone);
  if (item.holder_contact !== undefined) {
    const name = holderNameFor(deps, scope, item.holder_contact); if (name !== undefined) item.holder_name = name;
  }
  Object.assign(item, onLoanOf(deps, resolver, scope, row, ctx.time_zone), servicesOf(resolver, row), peopleFor(deps, scope, row),
    projectsFor(deps, resolver, scope, ctx, row));
  const base = {
    entity: item,
    found: true as const,
    ...(namesPeople(item) ? { people_hint: PEOPLE_HINT } : {}),
    source_freshness: freshness,
    plan,
    // On `base` so BOTH exits carry it — the local-plan return and every
    // remote-plan return (including each `degrade`, which spreads `base`).
    // Edges are local rows: a vendor escalation failing has no bearing on
    // whether the relationships could be read, so they must not vanish with it.
    ...(includeRelated ? scope?.limited ? { related: [], related_unavailable: { reason: 'Related records need their own verified sphere before this contract can read them.' } } : relatedFor(deps, kind, row.id) : {}),
  };
  if (plan.action === 'local' || scope?.limited) {
    // Only a retained asset has a Yours source to open; live vendor detail
    // must not be attributed to a different local mirror snapshot.
    const citation = kind === 'asset' ? sourceCitation({ kind: 'asset', asset_id: row.id },
      'name' in row && typeof row.name === 'string' ? row.name : 'Saved asset', sourceReadVersion(item), now) : undefined;
    return { ok: true, result: { ...base, ...(citation ? sourceCitationHint(citation, ctx.channel) : {}) },
      ...(citation ? { source_citations: [citation] } : {}) };
  }

  // Remote plan — targeted vendor read, degrading to the honest local
  // row on any failure (the local answer plus a named escalation_error;
  // the agent should answer from it and tell the user, not retry).
  const degrade = (kindOf: WorkEntityEscalationError['kind'], reason: string): ChatDispatchResult => ({
    ok: true,
    result: {
      ...base,
      escalation_error: { source_id: row.source_id, kind: kindOf, reason },
    },
  });
  const readOrigin = escalationOrigin(ctx);
  if (targeted === undefined) {
    return degrade('config', 'targeted-read substrate not wired');
  }
  const source_record_id = row.source_record_id;
  if (typeof source_record_id !== 'string' || source_record_id.length === 0) {
    return degrade(
      'config',
      'the row has no vendor record identity (locally created, not yet pushed) — the local row is authoritative',
    );
  }
  const prep = prepareWorkEntitySourceTargetedRead(targeted, {
    source_id: row.source_id,
  });
  if (!prep.ok) return degrade(prep.kind, prep.reason);
  // THE ADMISSION SEAM — after prepare, before the vendor invoke
  // (the door-dispatch order: resolve the binding, then admit).
  const admission = admitEscalation(deps, ctx, {
    catalogSlug: prep.prepared.catalogSlug,
    manifest: prep.prepared.manifest,
    operation: prep.prepared.readOp.opKey,
    connectionName: prep.prepared.connection_name,
  });
  if (!admission.admitted) return degrade('policy', admission.reason);
  const live = await readLive(targeted, prep.prepared, source_record_id, readOrigin);
  if (!live.ok) return degrade(live.kind, live.reason);
  const refreshed = live.projected !== null
    ? overlayLive(item, live.projected, live.long)
    : { ...item, live: true as const, ...(live.long !== null ? { long_text: live.long } : {}) };
  return {
    ok: true,
    result: {
      ...base,
      entity: refreshed,
      live_read_at: now,
    },
  };
};
