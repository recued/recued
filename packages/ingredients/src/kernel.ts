/** Kernel ingredient adapter (D-103 Phase A + D-106 Phase D +
 *  D-115 Phase 6 + D-117 Phase 6).
 *
 *  Routes manifests with `author === KERNEL_AUTHOR` (the reserved
 *  `recued` publisher namespace) to caller-supplied dispatchers:
 *    - Phase A: seven `shared-*` ingredients (durable + cache tier).
 *    - Phase D: read-only warehouse ingredients — `file-list`,
 *      `file-get`, `email-list`, `email-search`, `email-get`
 *      (`webhook-list` / `webhook-get` went 2026-10-10 with the webhook
 *      collection they read). A single `collectionList` /
 *      `collectionGet` / `collectionSearch` dispatcher slot handles
 *      both platforms; the slug determines the platform passed
 *      to the dispatcher.
 *    - Accepted FormResponse read: `form-response-get` uses a dedicated
 *      dispatcher because its canonical free-form record shape is not a
 *      Phase-D collection mirror row.
 *    - Phase 6 (D-115): watcher ingredients — `time-watcher`,
 *      `time-relative-watcher`, `http-watcher` (the mail, file,
 *      calendar, webhook and recipe watchers were retired 2026-10-05
 *      for event triggers, D-201 webhook triggers and `run.*` events).
 *      One unified `watcher` dispatcher slot fans out on the slug so
 *      runtime wiring can mount a single handler for all reactive
 *      gates. Handlers return `TriggerOutput = { should_run, ... }`
 *      — the executor's trigger phase inspects `should_run` to
 *      decide whether the tick proceeds.
 *  Every slot is optional — runtimes that don't wire a particular op
 *  return `SERVER_NOT_REACHABLE` at call time so the recipe surface
 *  renders a legible error instead of a silent hang.
 *
 *  Two call patterns:
 *    - Server runtime: dispatchers invoke the handler functions in-
 *      process (no wire traffic).
 *    - Ext runtime: dispatchers rpc to the paired server via
 *      `shared.*` / `collection.*` methods. Absent paired server
 *      → `server_not_reachable`. */

import { mailSendFailure } from './mail-send-failure.js';
import { IngredientError, type ResolvedCall } from './types.js';
import type { Adapter } from './dispatch.js';
import type { StepMeta } from '@recued/contracts';
import type { QuoteSignoffReleaseInput, QuoteSignoffReleaseResult } from '@recued/contracts';
import type {
  ReminderCreateInput, ReminderCreateResult, ReminderOrigin, ReminderUpdateInput, ReminderUpdateResult, ReminderView,
} from '@recued/contracts';
import { checkWorkWriteFields } from './work-entity-input.js';
import type { AssetCreateInput, AssetUpdateInput, AssetObservationInput } from '@recued/contracts';
import {
  parseCsvInspectInput, parseCsvFileTransformInput,
  type CsvInspectInput, type CsvInspectResult, type CsvFileTransformInput, type CsvTransformResult,
  parsePreparePreapproval,
  parseMailDraftCreate, parseMailDraftGet, parseMailDraftUpdate, parseMailDraftDelete,
  type MailDraft, type MailDraftUpdateRequest,
  normalizeMailSend,
  githubDiscussionProject,
  growthRejections,
  isDelegatedMcpToken,
  isReservedOwnerContractId,
  isReservedPublicContractId,
  type PreparePreapproval,
  type PreapprovalResult,
  canonicalizeEmail,
  MAIL_SENT_RECONCILIATION_MAX_WINDOW_MS,
  isEnrichmentScope,
  isMailReconciliationId,
  isMailFactTypeId,
  MAIL_FACT_LIST_MAX_LIMIT,
  MAIL_FACT_LIST_OF,
  type MailFact,
  type MailFactGetResult,
  MAIL_FORWARD_NOTE_MAX,
  DOCUMENT_REMINDER_NEW_LINK,
  type DocumentReminderResult,
  type DocumentReminderStatus,
  type MailFileComposeResult,
  type MailForwardComposeResult,
  type StoredFileDescription,
  type MailAttachmentsReadResult,
  type MailFactListInput,
  type MailFactListOf,
  type MailFactThing,
  type MailFactTypeId,
  isSellerCustomerCloseReason,
  isSellerLifecycleSource,
  SELLER_LIFECYCLE_SOURCES,
  isSellerOfferKind,
  isSellerOrderOriginKind,
  isSellerOrderPhase,
  isSellerOrderTransitionOpTarget,
  isWorkEntityKind,
  SYNC_STATE_SET,
  SELLER_ORDER_ORIGIN_KINDS,
  SELLER_OFFER_KINDS,
  SELLER_OFFER_PRICING_KINDS,
  sellerOfferPricingRequiresAmount,
  isSellerOfferPricingKind,
  isSellerOfferState,
  isTempFileRef,
  stampCanonicalFields,
  stripCorePrefix,
  type Actor,
  type Annotation,
  type AnnotationFilter,
  type AnnotationSearchMatch,
  type ExecutionSource,
  type AnnotationSearchQuery,
  type CanonicalCollectionName,
  type CanonicalRecord,
  type Booking,
  type BookingLifecycleState,
  type Commitment,
  type CommitmentDirection,
  type CommitmentDerivation,
  type CommitmentEvidenceEntry,
  type CommitmentExpiryPolicy,
  type ContactAliasPlatform,
  type ContactBusinessContextResult,
  type ContactRecord,
  type EnrichmentScope,
  type FormResponse,
  type FormResponseLifecycleState,
  type FormResponseListCursor,
  type FormResponseListQuery,
  FORM_RESPONSE_LIFECYCLE_STATES,
  FORM_RESPONSE_LIFECYCLE_STATE_SET,
  type Link,
  type LinkFilter,
  type MailSentReconciliationQuery,
  type MailSentReconciliationResult,
  type MonetaryValue,
  type Note,
  type Project,
  type ProjectState,
  type SellerCustomer,
  type SellerCustomerClaim,
  type SellerCustomerClaimEmailDelivery,
  type SellerCustomerCloseReason,
  type SellerLifecycleSource,
  type SellerOffer,
  type SellerTierPublic,
  type SellerOfferEnsureResult,
  type SellerOfferFulfillmentAttachResult,
  type SellerOfferKind,
  type SellerOrderOriginKind,
  type SellerOrderPhase,
  type WorkEntityKind,
  type WorkEntity,
  type SyncState,
  type SellerOfferPricingKind,
  type SellerOfferState,
  type SourceTopTierKind,
  type Task,
  type TaskPriority,
  type TempFileRef,
  type TimelineEntry,
  NOTIFICATION_DELIVERY_CHANNELS,
  type NotificationDeliveryChannel,
  // D-312 — a channel setting given as text reads as the list it spells.
  listFromTypedText,
  // `slack email` reads as two channels: the channel names are a list that can
  // tell an item from two.
  LIST_VOCABULARIES,
  splitSpacedItems,
  // D-314 — the one reading of a channel name, shared with the settings form.
  notificationChannelName,
  // D-207 slice 3d — the artifact pin is VERIFIED against `data.file` source
  // truth, never taken on the caller's word.
  verifySellerOrderArtifactPin,
  type PinnedCasFileRef,
  // D-236 — the source-freshness verdict that rides out with a collection read.
  type CollectionSourceFreshness,
  // D-306 audit — what a link or annotation delete may be given.
  ANNOTATION_FILTER_FIELDS,
  LINK_FILTER_FIELDS,
  deleteFilterProblem,
} from '@recued/contracts';

/** D-119 Phase 12 — stamp `_id` + `_collection` onto every record
 *  returned through the kernel adapter so recipes consume canonical
 *  refs uniformly. Idempotent — adapters that already stamp are
 *  passed through unchanged (existing values win). The single
 *  chokepoint here means per-runtime dispatchers don't each need to
 *  remember the stamping rule.
 *
 *  Generic over `T extends object` rather than `Record<string,unknown>`
 *  because the kernel-side record interfaces (`KernelCollectionRecord`
 *  etc.) declare named fields without an open index signature; the
 *  cast inside is a one-line widening that the contracts helper
 *  accepts. */
const stampOne = <T extends object>(
  record: T,
  collection: CanonicalCollectionName,
  id: string,
): T & CanonicalRecord =>
  stampCanonicalFields(
    record as unknown as Record<string, unknown>,
    collection,
    id,
  ) as T & CanonicalRecord;

const stampMany = <T extends object>(
  records: readonly T[],
  collection: CanonicalCollectionName,
  idOf: (r: T) => string,
): (T & CanonicalRecord)[] => records.map((r) => stampOne(r, collection, idOf(r)));

/** D-192 seam 10 — the channels a notification may name: the full delivery
 *  vocabulary (every declared chat transport + email + in_app), so a new chat
 *  transport is nameable with no edit here. */
const DELIVERY_CHANNEL_SET: ReadonlySet<string> = new Set(NOTIFICATION_DELIVERY_CHANNELS);

/** D-312 — a channel name as an owner writes it: any case, with `in-app` for
 *  `in_app`. D-314: the settings form reads saved names with the same rule, so
 *  a ticked box and a typed name are the same channel. */
const channelName = notificationChannelName;

const withCreateOrigin = <T extends {
  origin_actor?: Actor;
  origin_trigger_source?: string;
  origin_execution_source?: ExecutionSource;
  work_entity_write_preadmitted?: boolean;
}>(
  input: T,
  stepMeta:
    | {
        actor?: Actor;
        trigger_source?: string;
        execution_source?: ExecutionSource;
        work_entity_write_preadmitted?: boolean;
      }
    | undefined,
): T => {
  const out = { ...input };
  // The origin channel is ADAPTER-OWNED: recipe-authored origin fields
  // in the step input are dropped, never honored — a recipe must not
  // be able to masquerade its create's origin (it can still target a
  // source explicitly via `source_id`, which is the honest, gated
  // path).
  delete out.origin_actor;
  delete out.origin_trigger_source;
  // D-192 baseline-admission (S2) — the run's execution source rides the SAME
  // adapter-owned channel: strip any recipe-supplied value then forward it from
  // StepMeta ONLY, so the server dispatcher's actor-aware contract-grant admission
  // (`admitVendorWrite`) evaluates the REAL dispatch identity, never a recipe-forged
  // one. A recipe that names a privileged actor here is silently overwritten.
  delete out.origin_execution_source;
  // D-192 6c.2c — the create-plan / container-pick re-run admission is the
  // SAME adapter-owned, engine-set channel: strip any recipe-supplied value
  // then forward the run-level flag from StepMeta ONLY. A recipe / chat / MCP
  // caller can never set it (the two re-run wirings are the only producers),
  // so it can never self-admit a vendor create past the `'ask'` gate.
  delete out.work_entity_write_preadmitted;
  if (stepMeta?.actor) out.origin_actor = stepMeta.actor;
  if (typeof stepMeta?.trigger_source === 'string' && stepMeta.trigger_source.length > 0) {
    out.origin_trigger_source = stepMeta.trigger_source;
  }
  if (stepMeta?.execution_source !== undefined) {
    out.origin_execution_source = stepMeta.execution_source;
  }
  if (stepMeta?.work_entity_write_preadmitted === true) {
    out.work_entity_write_preadmitted = true;
  }
  return out;
};

/** 2026-12-25 — an update's handler learns who asks, from the run alone: the owner's own hand is told apart from an automation's
 *  (`onOwnerDue`). A value the recipe wrote is dropped, as in `withCreateOrigin`. */
const withUpdateOrigin = <T extends { id: string; origin_execution_source?: ExecutionSource }>(
  input: T, stepMeta: { execution_source?: ExecutionSource } | undefined,
): T => {
  const out = { ...input };
  delete out.origin_execution_source;
  if (stepMeta?.execution_source !== undefined) out.origin_execution_source = stepMeta.execution_source;
  return out;
};

const collectionForKernelPlatform = (
  platform: KernelCollectionPlatform,
): CanonicalCollectionName => platform;

/** Phase D collection record shape — kept inline here instead of
 *  importing from `@recued/contracts` so `@recued/ingredients` stays
 *  declaration-dep-free. Callers that want the richer type can
 *  import `CollectionRecord` from contracts and cast. */
export interface KernelCollectionRecord {
  record_id: string;
  received_at: number;
  modified_at: number;
  hot_fields: Record<string, unknown>;
  size_bytes: number;
  source_id: string;
  body_inline?: string;
  blob_hash?: string;
}

/** D-200 Rev 26 — exact Sent-link reconciliation needs indexed envelope
 * metadata, never the message body or its CAS locator. Keep this projection at
 * the kernel boundary so `metadata_only: true` prevents both carriers from
 * entering recipe step state while preserving the legacy full-row list shape
 * for existing callers that do not opt in. */
const collectionRecordMetadataOnly = (
  record: KernelCollectionRecord,
): KernelCollectionRecord => {
  const projected = { ...record };
  delete projected.body_inline;
  delete projected.blob_hash;
  return projected;
};

/** ⛔ `snippet` RETIRED 2026-08-28 — it was an FTS5 window centred on the query
 *  terms, read by consumers as the record. `body` is the record's own text,
 *  hydrated from the base table by id and bounded; `body_truncated` marks a row
 *  whose body was cut or withheld, so a fragment is never read as the whole
 *  thing. See `CollectionSearchMatch` in `@recued/contracts`. */
export interface KernelCollectionSearchMatch {
  record_id: string;
  hot_fields: Record<string, unknown>;
  rank: number;
  received_at?: number;
  body?: string;
  body_truncated?: boolean;
}

export type KernelCollectionPlatform = 'mail' | 'file';

/** D-117 — calendar dispatcher inputs / outputs. Kept inline here to
 *  preserve `@recued/ingredients`'s declaration-dep-free posture; the
 *  server-side calendar dispatcher narrows back to the contracts'
 *  `CanonicalEvent` / `CalendarRecordHotFields` types. */
export interface KernelCalendarHotFields {
  calendar_id: string;
  summary: string;
  start_at: number;
  end_at: number;
  status: 'confirmed' | 'cancelled' | 'tentative';
  organizer?: string;
  ical_uid: string;
  location?: string;
  is_all_day: boolean;
  is_recurring: boolean;
}

export interface KernelCalendarRecordStat {
  exists: boolean;
  start_at?: number;
  end_at?: number;
  status?: 'confirmed' | 'cancelled' | 'tentative';
  attendee_count?: number;
  last_modified_at?: number;
}

/** Subset of `CanonicalEvent` the kernel surface treats as opaque —
 *  the server casts back to the rich type at the dispatcher boundary. */
export type KernelCanonicalEvent = Record<string, unknown>;

export type KernelCalendarMutationScope =
  | 'this_instance'
  | 'this_and_future'
  | 'series';

/** Known watcher slugs routed through the unified `watcher`
 *  dispatcher slot. ⛔ `mail-watcher`, `file-watcher`, `calendar-watcher`,
 *  `webhook-watcher` and `recipe-watcher` were RETIRED 2026-10-05 (see
 *  `kernel-op-registry.ts` § watch for what replaced each). */
export type KernelWatcherSlug =
  | 'time-watcher'
  | 'http-watcher'
  | 'time-relative-watcher';

/** ⛔⛔ THE WATCHERS THAT KEY PER-RECIPE STATE, and therefore require an
 *  ENGINE-OWNED recipe identity rather than an authored one.
 *
 *    time-relative-watcher — its durable firing ledger.
 *    http-watcher          — the page it remembers with `once_per_change`,
 *                            held per recipe and address until the run that
 *                            reported it settles, so it takes the RUN id from
 *                            the step's metadata as well.
 *
 *  Two consumers, and they must never drift apart:
 *    1. The kernel adapter (below) OVERWRITES `args.recipe_id` from
 *       `stepMeta.recipe_id` for exactly these slugs, so a recipe can only ever
 *       touch its own state.
 *    2. `runtime.testTrigger` (backend `trigger-test-rpc-handler.ts`) REFUSES
 *       exactly these slugs, because that transport has no engine context — it
 *       cannot supply the identity, so it must not pretend to. (`runtime.
 *       runWatcher`, the other such door, was retired 2026-10-05 with the
 *       watchers the extension had forwarded through it.)
 *
 *  ⚠ `time-watcher` takes explicit args and mutates nothing. This is not
 *  "watchers are dangerous"; it is "state keyed by an identity the caller
 *  supplies is only as trustworthy as the caller". (The webhook watcher's
 *  queue, which a caller-named id could read and EMPTY, was the case that
 *  found this, D-228 2026-07-31; it was retired 2026-10-05.) */
/** D-120 provenance stamping — the engine is the authority for WHO wrote an
 *  annotation / link / enrichment and under WHICH recipe shape, so the kernel
 *  write adapters take those two from `StepMeta` and fall back to the caller's
 *  value only when there is no engine above them (direct rpc, Settings, MCP
 *  agent, tests — `StepMeta.recipe_id` is optional for exactly that reason).
 *
 *  ⛔ THE ENGINE VALUE WINS when present. `authored_by_recipe_id` is an
 *  IDENTITY, and a caller asserting its own identity is the pattern D-177
 *  exists to prevent — the same reason `origin_actor` / `origin_contract_id` /
 *  `execution_source` are already stamped here and never read from recipe JSON.
 *  Verified non-breaking against the shipped corpus: all 43 authored values
 *  were already exactly the recipe's own `recipe_id`, so the override changes
 *  no existing behaviour — it only closes the forgery seam and stops the field
 *  being a required input authors can forget (7 of 12 `enrichment-upsert`
 *  steps had). */
const stampedRecipeId = <T>(
  call: { stepMeta?: StepMeta },
  authored: T,
): string | T => call.stepMeta?.recipe_id ?? authored;


export const RECIPE_KEYED_WATCHER_SLUGS: ReadonlySet<KernelWatcherSlug> = new Set([
  'time-relative-watcher',
  // `once_per_change` (2026-10-05): the page it last reported, per recipe and
  // address. A step without the flag keeps no state, and the id is unused.
  'http-watcher',
]);

/** Minimum envelope watcher handlers return. `should_run` is the AND-
 *  gate field the trigger phase inspects; every other field is surfaced
 *  on `{{trigger.<step_id>.<field>}}` for downstream phases. Runtime
 *  layers narrow this with adapter-specific shapes (e.g. mail returns
 *  `items` + `last_seen_at`). */
export interface KernelTriggerOutput {
  should_run: boolean;
  [field: string]: unknown;
}

/** D-173 P1-dispatch — the LOCAL-ONLY base URL the reception core-pack
 *  catalog ops (reception-intake / reception-approval) carry as their api
 *  surface `default_base_url`. It is a sentinel, NOT a reachable endpoint:
 *  a reception `materialize` op is a catalog-form `approval_required`
 *  operation whose REST binding points here so the D-157 Gateway HOLDS the
 *  call pending in the inbox. On approve-resume the ingredient executor
 *  recognises a surface-dispatch against this sentinel and routes it to the
 *  `reception-materialize` kernel ingredient (→ `runReceptionProjection`)
 *  instead of attempting an HTTP call to a dead host. The gate-hold leg
 *  (the catalog gateway's `ask` → `PreflightRequiredSignal`) is untouched —
 *  this only redirects the post-approval DISPATCH leg.
 *
 *  Kept in lock-step with the `surfaces_seed.default_base_url` literal in
 *  `community/packs/recued-core/reception-{intake,approval}.json`. */
export const RECEPTION_LOCAL_BASE_URL = 'https://reception.local';

/** D-173 P1-dispatch — the kernel slug the executor re-routes a
 *  reception-local surface dispatch to. */
export const RECEPTION_MATERIALIZE_SLUG = 'reception-materialize';

/** D-173 P1-dispatch — the projection input the `reception-materialize`
 *  kernel dispatcher consumes. STRUCTURALLY mirrors the backend
 *  `ReceptionProjectionInput` (the public-boundary rule forbids importing
 *  the backend type into `packages/ingredients`); the boot wiring binds the
 *  dispatcher to `runReceptionProjection`, whose input type this matches. */
export type ReceptionMaterializeKind = SourceTopTierKind | 'form_response';

export interface ReceptionMaterializeInput {
  top_tier_kind: ReceptionMaterializeKind;
  id: string;
  title: string;
  body?: string;
  metadata?: Record<string, unknown>;
  source_id?: string;
  contact_email?: string;
  contact_name?: string;
  /** A dated commitment's due time. Scheduling uses `start_at` instead. */
  promised_for_at?: number;
  /** D-173 P4 / I-7 — when set (scheduling), the projection refuses to
   *  materialize a slot already in the past. Re-checks at this approve-resume
   *  leg so a booking that sat in the inbox until its slot passed never books.
   *  Guards the booking branch's `start_at`. */
  reject_if_slot_past?: boolean;
  /** Booking or intake-calendar slot start. Editable at the gate. Epoch ms. */
  start_at?: number;
  /** Booking or intake-calendar slot duration. */
  duration_minutes?: number;
  /** Booking or intake-calendar IANA timezone. */
  timezone?: string;
  /** Scheduling reservation id. Presence selects the sealed booking mint. */
  booking_request_id?: string;
  /** HMAC binding the exact reservation id to the deterministic booking id. */
  booking_binding?: string;
  /** Per-approval owner choice to send a booking confirmation. */
  notify_visitor?: boolean;
  /** Intake-calendar day-scoped event flag. */
  is_all_day?: boolean;
  /** D-173 P5 — a `data.file.received` record id (a drop's ingested file).
   *  When present on a work-entity projection (drop → a task), the file is
   *  attached to the materialized entity via `data.link role:'attachment'`.
   *  Work-entity branch only. */
  file_id?: string;
}

/** D-173 P1-dispatch — the projection result. Mirrors the backend
 *  `ReceptionProjectionResult`; `form_response` is the mutable working
 *  destination paired with an immutable sealed Reception submission. */
export interface ReceptionMaterializeResult {
  top_tier_kind: ReceptionMaterializeKind;
  target_id: string;
}

export interface KernelSellerOfferEnsureInput {
  offer_id: string;
  kind: SellerOfferKind;
  display_name: string;
  description?: string;
  pricing_kind: SellerOfferPricingKind;
  amount_minor?: number | null;
  currency?: string | null;
  fulfillment_recipe_id?: string | null;
  /** D-196 1d — non-secret generic fulfillment pointers (`{entitlement_key, …}`).
   *  Recipe-settable; a secret is NOT accepted here (it lives in the vault and is
   *  referenced at point of use). */
  fulfillment_config?: Readonly<Record<string, unknown>> | null;
  /** Stamped from engine step metadata; never accepted from recipe input. */
  created_by_recipe_id: string;
}

export interface KernelSellerOfferFulfillmentAttachInput {
  offer_id: string;
  /** Stamped from engine step metadata and used as both creator proof and the
   * immutable local navigation target. */
  recipe_id: string;
}

export interface KernelSellerOfferListInput {
  kind?: SellerOfferKind;
  state?: SellerOfferState;
}

/** D-207 §4.3 — `core.seller.order`. ⛔ Note what is NOT here: no amount, no
 *  currency, no product. `open` names WHICH offer; the server reads WHAT it costs
 *  from the offer row. The absence of a price parameter is the fence. */
export interface KernelSellerOrderOpenInput {
  offer_id: string;
  origin_kind: SellerOrderOriginKind;
  origin_ref: string;
  customer_id?: string | null;
  /** D-196 §4.5 — the tier this order sells, snapshotted onto the row at open.
   *  The entitlement KEY, never a tier row id. Names WHICH access, not what it
   *  costs — the price fence above is untouched. */
  entitlement_key?: string | null;
}

export interface KernelSellerOrderGetInput {
  order_key?: string;
  order_handle?: string;
}

export interface KernelSellerOrderListInput {
  offer_id?: string;
  phase?: SellerOrderPhase;
  origin_kind?: SellerOrderOriginKind;
  origin_ref?: string;
  limit?: number;
}

export interface KernelSellerOrderQuoteInput {
  order_key: string;
  expected_revision: number;
  amount_minor: number;
  currency: string;
}

export interface KernelSellerOrderAttachPaymentInput {
  order_key: string;
  expected_revision: number;
  provider: string;
  provider_session_id: string;
  checkout_url?: string | null;
  expires_at?: number | null;
}

export interface KernelSellerOrderConfirmPaymentInput {
  order_key: string;
  expected_revision: number;
  evidence: Record<string, unknown>;
}

/** D-196 renewal — same posture as confirm-payment: the evidence shape is
 *  validated at the STORAGE boundary, where the invoice-keyed correlation and
 *  the acquisition-order anchor it must match are re-derived from stored rows. */
export interface KernelSellerOrderConfirmRenewalPaymentInput {
  order_key: string;
  expected_revision: number;
  evidence: Record<string, unknown>;
}

export interface KernelSellerOrderConfirmRefundInput {
  order_key: string;
  expected_revision: number;
  evidence: Record<string, unknown>;
}

/** What the reconcile op reports back. `settled` is the honest discriminator: a
 *  `not_found` is a real answer that changed NOTHING, and reporting it as a
 *  successful reconciliation would invite exactly the resend this substrate forbids. */
export interface KernelMailSentReconcileResult {
  status: string;
  settled: boolean;
  provider_message_id: string | null;
  sent_at: number | null;
  ambiguity_reason: string | null;
  scanned_candidates: number;
}

export interface KernelSellerOrderAttachArtifactInput {
  order_key: string;
  expected_revision: number;
  /** ⛔ The VERIFIED pin, not the recipe's two loose strings. The kernel case
   *  re-reads the bytes through `dataFileRead` and refuses a hash that does not
   *  match source truth BEFORE anything reaches the store — so what crosses this
   *  boundary is a proven `(ref, hash)`, never an asserted one. */
  artifact: PinnedCasFileRef;
}

export interface KernelSellerOrderTransitionInput {
  /** Which order: one of the two. */
  order_key?: string;
  order_handle?: string;
  expected_revision: number;
  next_phase: SellerOrderPhase;
  error_code?: string | null;
}

export interface KernelSellerOrderLinkWorkEntityInput {
  order_key: string;
  expected_revision: number;
  work_entity_kind: WorkEntityKind;
  work_entity_id: string;
}

/** D-207 §4.5 — the order → seller-customer link. `order.open` accepts
 *  `customer_id`, but an ACQUISITION order is opened at checkout, BEFORE the
 *  customer exists: the customer row is created by
 *  `core.seller.customer-access.issue` only once the payment is evidence-backed.
 *  Without a post-open link the acquisition order could never carry its customer
 *  and the money↔access edge would be one-way. */
export interface KernelSellerOrderLinkCustomerInput {
  order_key: string;
  expected_revision: number;
  customer_id: string;
}

export interface KernelSellerOrderMutationResult {
  result: 'updated' | 'unchanged';
  order: unknown;
}

/** D-196 §4.5 — `core.seller.tier`, the vendor-neutral tier read. Addressed by
 *  the same `(lifecycle_source, door_id, entitlement_key)` triple
 *  `customer-access-issue` consumes, so a flow reads exactly the tier it is
 *  about to open an order for or issue against. No row id anywhere in this
 *  family: the KEY is the recipe-facing identity (it survives a re-sync). */
export interface KernelSellerTierGetInput {
  lifecycle_source: SellerLifecycleSource;
  door_id: string;
  entitlement_key: string;
}

export interface KernelSellerTierListInput {
  door_id?: string;
  lifecycle_source?: SellerLifecycleSource;
  active?: boolean;
}

export interface KernelCustomerAccessTargetInput {
  customer_id?: string;
  lifecycle_source?: SellerLifecycleSource;
  door_id?: string;
  source_customer_id?: string;
  /** D-443 — which of the buyer's accesses: each subscription has its own. */
  external_subscription_id?: string | null;
}

export interface KernelCustomerAccessIssueInput {
  lifecycle_source: SellerLifecycleSource;
  door_id: string;
  source_customer_id: string;
  entitlement_key: string;
  email?: string | null;
  current_period_end?: number | null;
  source_status?: string | null;
  external_subscription_id?: string | null;
  /** D-443 — a one-time pass: the paid order this access is for, given once. */
  order_key?: string;
}

export interface KernelCustomerAccessIssueResult {
  result: 'created' | 'extended';
  customer: SellerCustomer;
  /** Short-lived, single-use delivery capability. Present on create, and for a paid
   * order whose buyer never opened the link they had; the long-lived bearer never
   * crosses the kernel/recipe boundary. */
  claim: SellerCustomerClaim | null;
  /** Automatic post-commit mail outcome for newly created non-manual
   * customers. Replays and manual-source kernel issues leave this null. */
  claim_email_delivery: SellerCustomerClaimEmailDelivery | null;
}

export interface KernelCustomerAccessExtendInput extends KernelCustomerAccessTargetInput {
  current_period_end?: number | null;
  source_status?: string | null;
  email?: string | null;
}

export interface KernelCustomerAccessSwapTierInput extends KernelCustomerAccessTargetInput {
  entitlement_key: string;
  current_period_end?: number | null;
  source_status?: string | null;
}

export interface KernelCustomerAccessCloseInput extends KernelCustomerAccessTargetInput {
  reason: SellerCustomerCloseReason;
  source_status?: string | null;
  /** Instead of the customer fields: the order of a one-time pass whose money went back. */
  order_key?: string;
}

export interface KernelDispatchers {
  /** Host-only item-scope admission before a raw collection reader runs. */
  assertReadScope?: (slug: string, source: ExecutionSource | undefined) => void;
  customerRefundCorrect?: (input: import('@recued/contracts').CustomerRefundCorrectionApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerRefundCorrectionApplyResult>;
  customerRefundApply?: (input: import('@recued/contracts').CustomerRefundApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerRefundApplyResult>;
  approvalWorkflowContinue?: (input: import('@recued/contracts').ApprovalWorkflowContinueInput) => Promise<import('@recued/contracts').ApprovalWorkflowContinueResult>;
  customerInvoiceCredit?: (input: import('@recued/contracts').CustomerInvoiceCreditApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerInvoiceCreditApplyResult>;
  customerCreditCorrect?: (input: import('@recued/contracts').CustomerCreditCorrectionApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerCreditCorrectionApplyResult>;
  customerAccountPaymentCorrect?: (input: import('@recued/contracts').CustomerAccountPaymentCorrectionApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerAccountPaymentCorrectionApplyResult>;
  customerAccountPaymentApply?: (input: import('@recued/contracts').CustomerAccountPaymentApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerAccountPaymentApplyResult>;
  customerPaymentCorrect?: (input: import('@recued/contracts').CustomerPaymentCorrectionApplyInput,meta?: StepMeta) => Promise<import('@recued/contracts').CustomerPaymentCorrectionApplyResult>;
  quoteCompletionReview?: (input: import('@recued/contracts').QuoteCompletionReviewInput) => Promise<import('@recued/contracts').QuoteCompletionReviewResult>;
  quoteSignoffRelease?: (input: QuoteSignoffReleaseInput) => Promise<QuoteSignoffReleaseResult>;
  /** D-234 § 234.4 — the asking half. Returns the recorded `PeerAnswer` when the
   *  conversation has one, and otherwise THROWS `PeerAnswerRequiredSignal`, which
   *  the step-runner re-throws and the step loop turns into `awaiting_peer`.
   *
   *  ⚠ Throwing to pause is not a hack — it is the same control-flow shape
   *  `PreflightRequiredSignal` has used since D-157, and the reason both are
   *  re-thrown by `step-runner` rather than captured as step errors. */
  peerAsk?: (
    input: Record<string, unknown>,
    stepMeta?: { run_id?: string; step_id?: string },
  ) => Promise<unknown>;
  write?: (input: {
    key: string;
    value: unknown;
    ttl?: number;
  }) => Promise<{ ok: true; key: string; bytes_written: number }>;
  compareAndSet?: (input: {
    key: string;
    expected_revision: number | null;
    value: unknown;
  }) => Promise<{
    ok: true;
    key: string;
    revision: number;
    created: boolean;
    bytes_written: number;
  }>;
  /** Change named top-level fields of one existing `data.shared.*` record and
   *  leave the rest as it is — read, `match` check and write in one transaction,
   *  so two writers of different fields both keep their change. No record, or a
   *  `match` that no longer holds, answers `found` / `applied` false. */
  patch?: (input: {
    key: string;
    set?: Record<string, unknown>;
    unset?: string[];
    match?: Record<string, unknown>;
  }) => Promise<{
    ok: true;
    key: string;
    found: boolean;
    applied: boolean;
    bytes_written: number;
  }>;
  /** D-232 § 23 — what happened to an exchange. Server-side because the answer
   *  lives in the AUDIT TRAIL, which no client holds.
   *
   *  ⛔ Read-only and ref-scoped by construction: the caller names a ref and gets
   *  a delivery state back. It confers no authority — an exchange ref is a handle
   *  the caller already minted or was handed, and the query is a read. */
  exchangeStatus?: (input: { exchange_ref: string; callback_op?: string }) => Promise<{
    ref: string;
    status: string;
    kind?: string;
    reason?: string;
    runs: number;
  }>;
  read?: (input: { key: string }) => Promise<{
    found: boolean;
    key: string;
    value?: unknown;
    cas_revision?: number | null;
  }>;
  list?: (input: { prefix: string }) => Promise<{
    entries: { key: string; value: unknown }[];
  }>;
  search?: (input: { scope: string; query: string }) => Promise<{
    matches: { key: string; value: unknown; rank: number }[];
  }>;
  delete?: (input: { key: string }) => Promise<{ ok: true; key: string }>;
  deletePrefix?: (input: { prefix: string }) => Promise<{
    ok: true;
    prefix: string;
    deleted: number;
  }>;

  // Phase 7 (D-110) — file-adapter mutation slots. Recipes invoke
  // these via file-write / file-delete / file-move / file-read. All
  // four take the same slug → instance resolution; the server-side
  // dispatcher enforces caps + auth_state before the call reaches
  // the adapter.
  /** Write bytes to a record on the named file instance. Body is
   *  base64-encoded so the rpc envelope stays JSON-clean. */
  fileWrite?: (input: {
    slug: string;
    path: string;
    body_b64: string;
    mime?: string;
  }) => Promise<{ ok: true; bytes_written: number }>;
  /** Delete a record from the named file instance. */
  fileDelete?: (input: {
    slug: string;
    path: string;
  }) => Promise<{ ok: true }>;
  /** Read bytes from a record. Returns base64-encoded body +
   *  detected mime. */
  fileRead?: (input: {
    slug: string;
    path: string;
  }) => Promise<{ body_b64: string; mime?: string }>;
  /** Move a record from one (slug, path) pair to another (slug,
   *  path) pair. Destination slug may equal source slug — the
   *  server handles cross-adapter moves by staging the body
   *  through a bounded buffer. */
  fileMove?: (input: {
    from_slug: string;
    from_path: string;
    to_slug: string;
    to_path: string;
  }) => Promise<{ ok: true }>;
  /** Stat a record — cheap metadata read. Returns
   *  { exists, size_bytes?, modified_at_ms?, mime? }. Absent records
   *  surface as { exists: false } (not an error); other adapter
   *  failures (permission, IO) propagate as typed errors. */
  fileStat?: (input: {
    slug: string;
    path: string;
  }) => Promise<{
    exists: boolean;
    size_bytes?: number;
    modified_at_ms?: number;
    mime?: string;
  }>;
  /** Backs `data-file-read`. Reads content bytes from the inbound
   *  `data.file.received` warehouse collection by record_id. */
  dataFileRead?: (input: {
    record_id: string;
  }) => Promise<{
    record_id: string;
    bytes_b64: string;
    mime_type: string;
    filename: string;
    size_bytes: number;
    blob_hash: string;
  }>;
  /** D-185 Slice 4 — backs `file-persist`. Reads a run-scoped `temp` file_ref's
   *  bytes (CONFINED to the producing run's scratch root via `run_id`) and
   *  ingests them into the `data.file.received` CAS warehouse, returning the
   *  durable `cas_ref` record_id — the explicit `temp → cas` keep step (§2). */
  filePersist?: (input: {
    ref: TempFileRef;
    run_id: string;
    step_id?: string;
  }) => Promise<{
    cas_ref: string;
    record_id: string;
    mime_type: string;
    filename: string;
    size_bytes: number;
  }>;
  /** D-345 — back `http-get`, `http-read` and `http-download`: the server's own fetch of a public web
   *  address (the HTTP Toolkit, `http-toolkit/http-actions.ts`). Each validates its input and answers
   *  what the op's manifest lists; a download keeps the file among the owner's files, named after the
   *  run and step that fetched it, and answers its ref, never its bytes. */
  httpGet?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  httpRead?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  httpDownload?: (input: Record<string, unknown>, step: { run_id?: string; step_id?: string }) => Promise<Record<string, unknown>>;
  /** D-274 — backs `file-read-temp`. Returns a run-scoped temp file_ref's bytes
   *  to the recipe (CONFINED by `run_id`), for drawing a file the owner keeps on
   *  disk without copying it. `filePersist` is the copying sibling. */
  fileReadTemp?: (input: {
    ref: TempFileRef;
    run_id: string;
  }) => Promise<{
    bytes_b64: string;
    mime_type: string;
    filename: string;
    size_bytes: number;
  }>;
  /** D-244 — backs `csv-filter`. Reads one stored CSV, keeps the rows whose
   *  named column matches, and ingests the RESULT as a new record. The source
   *  bytes never enter recipe step state — which is the point: the old route
   *  (`data-file-read → decode_base64 → csv_parse → filter`) retains the base64,
   *  the decoded text AND the parsed rows for the rest of the run.
   *
   *  ⛔ `column_found` is separate from `matched` on purpose. Zero rows because
   *  the column is missing and zero rows because nothing matched are the same
   *  count and completely different facts — over a customer list, conflating
   *  them answers "no such customer" about a spelling mistake. */
  csvInspect?: (input: CsvInspectInput) => Promise<CsvInspectResult>;
  csvTransform?: (input: CsvFileTransformInput, scope: { run_id?: string; step_id?: string }) => Promise<CsvTransformResult>;
  csvFilter?: (input: {
    record_id?: string;
    slug?: string;
    path?: string;
    column: string;
    match: string;
    mode?: 'contains' | 'equal';
    ignore_case?: boolean;
    delimiter?: string;
    /** Provenance scoping for the ingested result, exactly as `file-persist`
     *  keys its record — distinct runs/steps keep distinct provenance while an
     *  identical re-filter stays idempotent on the content hash. */
    run_id?: string;
    step_id?: string;
  }) => Promise<{
    file_ref?: string;
    matched: number;
    scanned: number;
    column_found: boolean;
    columns: readonly string[];
  }>;
  /** Backs `csv-rows`, the READING twin of `csv-filter`: the same matches,
   *  returned as rows keyed by header and capped at `limit`, with nothing saved.
   *  `csv-filter` stores its result as a new file record, so it is a write; this
   *  one stores nothing, so a view that runs unasked may use it. The handler owns
   *  `limit`'s default and ceiling. */
  csvRows?: (input: {
    record_id?: string;
    slug?: string;
    path?: string;
    column: string;
    match: string;
    mode?: 'contains' | 'equal';
    ignore_case?: boolean;
    delimiter?: string;
    limit?: number;
  }) => Promise<{
    rows: readonly Record<string, string>[];
    matched: number;
    scanned: number;
    truncated: boolean;
    column_found: boolean;
    columns: readonly string[];
  }>;
  /** D-315 slice 7 — backs `ics-read`: one stored iCalendar file read into its
   *  method and events, the owner placed in each. The event shape is
   *  `IcsEvent` in `@recued/transforms`, which this package does not import;
   *  `found: false` is a file that is no calendar. */
  icsRead?: (input: { record_id: string; addresses?: readonly string[] | string }) => Promise<{
    found: boolean;
    record_id: string;
    filename: string | null;
    method: string;
    event: object | null;
    events: readonly object[];
    event_count: number;
    truncated: boolean;
    problems: readonly string[];
  }>;
  /** D-245 — backs `file-put-ref`: writes a REF's bytes into a record the RECIPE
   *  named, server-side. The bytes never enter an op-step value, which is what
   *  separates "a file I own at a name I chose" from a base64 round trip. */
  filePutRef?: (input: {
    slug: string;
    path: string;
    ref: string | { path: string; filename?: string; mime_type?: string };
    run_id?: string;
    mime?: string;
  }) => Promise<{ ok: true; bytes_written: number; slug: string; path: string }>;
  /** D-318 follow-up 11 — backs `file-folders`: the owner's connected folders,
   *  each with whether a file can be saved into it now and the folders inside
   *  it that hold files. */
  fileFolders?: () => Promise<{ folders: readonly unknown[] }>;
  /** D-318 follow-up 11 — backs `file-save-to-folder`: one stored file (an
   *  emailed attachment, by its record id) saved into the folder the owner
   *  named, never over another file. */
  fileSaveToFolder?: (input: { file_id: string; folder: string; name?: string }) => Promise<{
    ok: true; folder: string; path: string; name: string; renamed: boolean; bytes_written: number; message: string;
  }>;
  /** D-417 slice 2 — backs `file-describe`: one stored file's details by its id
   *  alone, wherever it is kept. `found: false` when no such file is here. */
  fileDescribe?: (input: { file_id: string }) => Promise<StoredFileDescription>;
  /** D-417 — backs `file-scan`: resolves when every one of these stored files is
   *  clean, scanned now by the scan installed on this server if none has checked
   *  it. Else it rejects: `FILE_UNAVAILABLE` for a file that is not clean, and
   *  `NOT_CONFIGURED` when no scan is installed. */
  fileScan?: (input: { file_ids: readonly string[] }) => Promise<{ clean: true; files: number }>;
  /** D-244 — backs `csv-stats`: per-column summary of one stored CSV, as a
   *  VALUE. Deliberately not the `csvstat` CLI on the stdout-capture arm — that
   *  would hand back a FILE, costing three steps to read a small result — and it
   *  needs no Python install. */
  csvStats?: (input: {
    record_id?: string;
    slug?: string;
    path?: string;
    delimiter?: string;
  }) => Promise<{ rows: number; columns: readonly unknown[] }>;
  /** D-244 — backs `csv-columns`: the header row, so a caller can name the
   *  columns that DO exist when the one asked for does not. */
  csvColumns?: (input: {
    record_id?: string;
    slug?: string;
    path?: string;
    delimiter?: string;
  }) => Promise<{ columns: readonly string[] }>;
  /** D-200 Slice 3 — backs `file-render-markdown-template`. Reads one durable
   *  Markdown file ref, performs strict bounded scalar substitution, and emits
   *  one temp file_ref under the current run's scratch root. */
  markdownTemplateRender?: (input: {
    template_file_ref: string;
    values: Record<string, unknown>;
    strict: true;
    run_id: string;
  }) => Promise<{
    file_ref: TempFileRef;
    template_sha256: string;
    content_sha256: string;
    used_keys: string[];
    missing_keys: string[];
  }>;
  /** D-173 P5 (scan-gate part B) — backs `file-set-scan-status`. Patches a
   *  `data.file.received` record's `scan_status` hot field to a scanner verdict
   *  (`clean` / `flagged`) and emits `updated` so the reception inbox + reactive
   *  subscribers see it; idempotent (no event when unchanged). The reactive
   *  ClamAV pack recipe calls it after the local scan. MCP-reserved (the backing
   *  ingredient is `author: 'recued'` and is NOT in
   *  `MCP_EXPOSED_KERNEL_INGREDIENTS`), so an external agent can never forge a
   *  `clean` verdict on a malicious upload. `step.recipe_id` is whose word it
   *  is: a file one scan flagged stays flagged whatever another says of it. */
  fileSetScanStatus?: (input: {
    record_id: string;
    status: 'pending' | 'clean' | 'flagged' | 'unscanned';
  }, step: { recipe_id?: string }) => Promise<{
    record_id: string;
    scan_status: 'pending' | 'clean' | 'flagged' | 'unscanned';
  }>;
  /** D-173 P1-dispatch — backs `reception-materialize`, the LOCAL dispatch
   *  target the ingredient executor routes a reception catalog op's
   *  `materialize` to on approve-resume (instead of the placeholder
   *  `https://reception.local` HTTP binding). The boot wiring binds it to
   *  `runReceptionProjection` over the per-pair destination stores. Entity
   *  targets materialise through their Source; `form_response` verifies the
   *  canonical accepted row and creates nothing else. Absent slot →
   *  `SERVER_NOT_REACHABLE` (a dbless / reception-disabled harness surfaces a
   *  legible error, never a silent drop of the approved submission). */
  receptionMaterialize?: (
    input: ReceptionMaterializeInput,
  ) => Promise<ReceptionMaterializeResult>;

  // D-115 Phase 6 — unified watcher dispatcher. One slot handles all
  // eight watcher slugs: the kernel adapter routes by the `slug` field,
  // and the handler returns a `KernelTriggerOutput`. Slot-specific
  // logic (warehouse read, audit scan, HTTP poll, DOM selector match,
  // in-memory webhook queue, time predicate) lives in the handler;
  // this contract keeps the dispatch surface typed + uniform. Absent
  // slot → SERVER_NOT_REACHABLE, same pattern as the other kernel
  // dispatchers.
  watcher?: (input: {
    slug: KernelWatcherSlug;
    args: Record<string, unknown>;
  }) => Promise<KernelTriggerOutput>;

  /** Backs `form-response-get`. Accepted responses are already canonical
   *  records, so this dedicated slot returns the store shape unchanged. Access
   *  is enforced before dispatch by the owner-only operation grant and the
   *  `data.form_response` scope fence. */
  formResponseGet?: (input: {
    submission_id: string;
  }) => Promise<{ record: FormResponse | null }>;

  /** Bounded recipe-side collection read. Full values remain content-tainted
   * and admission is fenced to data.form_response before dispatch. */
  formResponseList?: (input: FormResponseListQuery) => Promise<{
    records: readonly FormResponse[];
    next_cursor?: FormResponseListCursor;
  }>;

  /** D-210 A.8 slice 2 — backs `form-response-set-state`. Advances the
   *  OWNER-authored lifecycle only; the visitor's answers are not writable
   *  through this slot by construction (there is no field for them). Access is
   *  enforced before dispatch by the owner-only operation grant and the
   *  `data.form_response` scope fence, same as the read. */
  formResponseSetState?: (input: {
    submission_id: string;
    lifecycle_state: FormResponseLifecycleState;
  }) => Promise<{ record: FormResponse | null }>;

  /** D-201 Slice 4 — backs `webhook-event-get`. `recipe_id` and `run_id`
   * come only from engine-supplied StepMeta; the authored call can provide only
   * the opaque locator. The server dispatcher rechecks the binding/run/pin. */
  webhookEventGet?: (
    input: { event_ref: string },
    authority: { recipe_id: string; run_id: string },
  ) => Promise<unknown>;

  /** D-434. Only the server reads the bound event. The recipe gets a receipt. */
  webhookConversationTrack?: (
    input: { event_ref: string; project: string },
    authority: { recipe_id: string; run_id: string },
  ) => Promise<{ accepted: boolean }>;

  /** D-438. The server checks the live grants and projects the shared review. */
  campaignReview?: (
    input: { campaign: string },
    authority: { contract_id: string; recipe_id: string },
  ) => Promise<unknown>;
  campaignDecide?: (
    input: { campaign: string; revision: number; id: string; decision: string },
    authority: { contract_id: string; recipe_id: string },
  ) => Promise<{ accepted: boolean; revision: number }>;

  // Phase D (D-106) — warehouse reader slots. Dispatched by platform
  // extracted from the kernel slug (`file-list` → platform='file').

  /** Backs `file-list`, `email-list`.
   *
   *  D-236 — `source_freshness` is how current the collection instance was at
   *  read time, returned WITH the records it qualifies so a recipe cannot hold
   *  the records without also holding the verdict. Optional on the dispatcher so
   *  a harness that stands up a bare list dispatcher keeps working; absent →
   *  the kernel omits the field and a recipe reading it resolves undefined
   *  (null-safe, same as any other missing step field). */
  collectionList?: (input: {
    platform: KernelCollectionPlatform;
    slug: string;
    filters?: Record<string, unknown>;
    since?: number;
    until?: number;
    limit?: number;
  }) => Promise<{
    records: KernelCollectionRecord[];
    source_freshness?: CollectionSourceFreshness;
  }>;
  /** Backs `file-get`, `email-get`. D-236 — `source_freshness`
   *  optional, same contract as `collectionList`. */
  collectionGet?: (input: {
    platform: KernelCollectionPlatform;
    slug: string;
    record_id: string;
  }) => Promise<{
    record: KernelCollectionRecord | null;
    source_freshness?: CollectionSourceFreshness;
  }>;
  /** Backs `email-search`. Mail is the only platform that exposes a
   *  search kernel in Phase D (file + webhook defer FTS to a later
   *  commit — see spec §kernel-ingredients). */
  collectionSearch?: (input: {
    platform: KernelCollectionPlatform;
    slug: string;
    query: string;
    limit?: number;
  }) => Promise<{
    matches: KernelCollectionSearchMatch[];
    source_freshness?: CollectionSourceFreshness;
  }>;

  // D-117 Phase 6 — eight calendar dispatcher slots. Reads
  // (list/get/search/stat) hit the server-side warehouse only;
  // writes (create/update/delete/rsvp) are verified-then-reflected
  // — the server's calendar dispatcher only writes to the warehouse
  // after the provider returns a verified canonical event. Absent
  // slot → SERVER_NOT_REACHABLE per the same pattern as file-*.

  /** Backs `calendar-list`. Returns hot-field rows ordered by
   *  `start_at` ascending. */
  calendarList?: (input: {
    /** Empty or absent: every calendar, each row naming its own
     *  (`collection_slug`). */
    slug?: string;
    calendar_id?: string;
    /** D-315 slice 7 — every row of one iCalendar UID. */
    ical_uid?: string;
    since?: number;
    until?: number;
    status?: 'confirmed' | 'cancelled' | 'tentative';
    limit?: number;
  }) => Promise<{
    /** Each row's `source_id` is the id the calendar write ops take. */
    records: Array<KernelCalendarHotFields & { collection_slug?: string; source_id?: string }>;
    source_freshness?: CollectionSourceFreshness;
  }>;

  /** Backs `calendar-get`. Returns the full canonical event JSON or
   *  null when the source_id is unknown. */
  calendarGet?: (input: {
    slug: string;
    source_id: string;
  }) => Promise<{
    record: KernelCanonicalEvent | null;
    source_freshness?: CollectionSourceFreshness;
  }>;

  /** Backs `calendar-search`. FTS5 over summary + description +
   *  location. */
  calendarSearch?: (input: {
    slug: string;
    query: string;
    limit?: number;
  }) => Promise<{
    matches: Array<KernelCalendarHotFields & { body?: string; body_truncated?: boolean }>;
    source_freshness?: CollectionSourceFreshness;
  }>;

  /** Backs `calendar-stat`. `event_not_found` collapses to
   *  `{ exists: false }` — file-stat precedent. */
  calendarStat?: (input: {
    slug: string;
    source_id: string;
  }) => Promise<KernelCalendarRecordStat>;

  /** Backs `calendar-create`. Not idempotent — re-fire creates
   *  duplicates. */
  calendarCreate?: (input: {
    slug: string;
    calendar_id: string;
    event: KernelCanonicalEvent;
  }) => Promise<{ source_id: string; ical_uid: string }>;

  /** Backs `calendar-update`. `scope` controls series semantics on
   *  recurring events. `'this_and_future'` on caldav rejects with
   *  `CALENDAR_RRULE_UNSUPPORTED`. */
  calendarUpdate?: (input: {
    slug: string;
    source_id: string;
    patch: KernelCanonicalEvent;
    scope?: KernelCalendarMutationScope;
  }) => Promise<{ source_id: string }>;

  /** Backs `calendar-delete`. Idempotent at provider level. D-210 step 3
   *  — echoes `source_id` (the removed event) so the engine's D-120 write
   *  link can name `calendar:<source_id>` after the warehouse row is gone. */
  calendarDelete?: (input: {
    slug: string;
    source_id: string;
    scope?: KernelCalendarMutationScope;
  }) => Promise<{ deleted: true; source_id: string }>;

  /** Backs `calendar-rsvp`. Throws `CALENDAR_ATTENDEE_NOT_SELF`
   *  when the signed-in user isn't an attendee. */
  calendarRsvp?: (input: {
    slug: string;
    source_id: string;
    response: 'accepted' | 'declined' | 'tentative';
    comment?: string;
  }) => Promise<{ source_id: string; response_status: string }>;

  // D-119 Phase 13 — annotation + link dispatcher slots. Recipe-side
  // ingredient slugs (`annotation-list`, `annotation-search`,
  // `annotation-delete`, `link-list`, `link-delete`) route through these;
  // the writes are `annotation-create` / `link-create`. (`data-annotate` /
  // `data-link` were RETIRED 2026-09-23: never wired on the server, unused,
  // and duplicates of those two.) The handler
  // resolves canonical refs, stamps staleness fields, and rpcs to the
  // server's `annotation.*` / `link.*` methods. Absent slot →
  // SERVER_NOT_REACHABLE per the same pattern as other warehouse
  // surfaces; the warehouse fundamentally lives on the server.

  /** Backs `annotation-list`. Filters AND together; absent fields
   *  don't restrict. */
  annotationList?: (input: AnnotationFilter) => Promise<{
    annotations: Annotation[];
  }>;

  /** Backs `annotation-search`. FTS5 over inline-stored values. */
  annotationSearch?: (input: AnnotationSearchQuery) => Promise<{
    matches: AnnotationSearchMatch[];
  }>;

  /** Backs `annotation-delete`. Refuses an empty filter — guards
   *  against accidental table-wipe. */
  annotationDelete?: (input: AnnotationFilter) => Promise<{
    ok: true;
    deleted: number;
  }>;

  /** Backs `link-list`. Filters AND together. */
  linkList?: (input: LinkFilter) => Promise<{ links: Link[] }>;

  /** Backs `link-delete`. Refuses an empty filter. */
  linkDelete?: (input: LinkFilter) => Promise<{
    ok: true;
    deleted: number;
  }>;

  // D-122 Phase 2 — graph-builder kernel ingredients. Five new slots
  // backing the foundational extraction recipe authoring surface.
  // `contactUpsert` shims the existing `contact.upsert` rpc;
  // `mailThreadRead` is a new server-side handler that bundles every
  // `data.mail` row sharing `thread_id`; `linkCreate` + `annotationCreate`
  // wrap the annotation/link write paths with upsert semantics plus
  // probabilistic metadata (confidence / evidence on links; confidence
  // folded into value on annotations); `timelineRead` re-exposes the MCP
  // `data.timeline()`
  // primitive on the recipe channel per the channel-isolation invariant.
  // All five live on the server (warehouse-resident); ext callers reach
  // them via the paired-WS rpc transport. `linkCreate` is a semantic
  // upsert in the production SQLite store; lightweight adapters may retain
  // the compatibility delete-then-insert path at the server handler.

  /** Backs `contact-upsert`. Idempotent — first-seen-wins on
   *  `first_seen`, latest-wins on `last_interaction`. The underlying
   *  store canonicalizes the email before lookup. */
  contactUpsert?: (input: {
    email: string;
    display_name?: string;
    last_interaction?: number;
    first_seen?: number;
    /** D-161 P2 — origin provenance facet, forwarded from
     *  `call.stepMeta?.actor` so a recipe-driven `contact-upsert` stamps
     *  the run's actor (an MCP recipe → `contracted_user`), not the direct
     *  rpc's `'user_self'`. Absent on direct callers → store default
     *  `'system'`. The paired-server dispatcher lifts it off the trusted
     *  input into the handler deps (never spoofable, I-6 / A.5). */
    origin_actor?: Actor;
    /** D-161 P2 — contract in force on the writing execution. */
    origin_contract_id?: string;
  }) => Promise<{ contact: ContactRecord }>;

  /** Backs `contact-resolve` (D-145 PA8 follow-on). Resolves a single
   *  identifier — email / phone / alias / platform_id — to a local
   *  `contact_id`. Read-only; the handler owns the exactly-one-identifier
   *  rule and walks the D-138 merged_into chain on the email path so a
   *  stale post-merge address surfaces the surviving contact.
   *  `contact_id` is null on a miss; `alternatives` carries candidate
   *  ids for an ambiguous phone / alias lookup; `contact` is the full
   *  record on a confident hit. */
  contactResolve?: (input: {
    email?: string;
    phone?: string;
    alias?: string;
    platform_id?: { platform: ContactAliasPlatform; id: string };
  }) => Promise<{
    contact_id: string | null;
    confidence: number;
    alternatives: string[];
    contact?: ContactRecord;
  }>;

  /** Backs `contact-business-context`. Recomputes a metadata-only, zero-AI
   * relationship projection from existing contact, CRM, work-entity, and
   * calendar stores. The mutually-exclusive `level` lets recipes consume the
   * correlated family as one capped signal. */
  contactBusinessContext?: (input: {
    email: string;
    as_of: number;
    known_before_at: number;
  }) => Promise<ContactBusinessContextResult>;

  /** Backs `mail-thread-reader`. Queries `data.mail` records matching
   *  `thread_id`, sorts ascending by `received_at`, returns up to
   *  `max_messages` messages plus first/last timestamps + count. */
  mailThreadRead?: (input: {
    slug: string;
    thread_id: string;
    max_messages?: number;
  }) => Promise<{
    messages: KernelCollectionRecord[];
    message_count: number;
    first_at: number;
    last_at: number;
  }>;

  /** Backs `link-create`. The kernel adapter pre-splits source/target
   *  on the first colon and resolves `kind` → `role`; the dispatcher
   *  receives normalized canonical fields plus confidence + evidence.
   *  Idempotent on (from, to, role): the dispatcher deletes any prior
   *  row at that key before insert (caller need not check). */
  linkCreate?: (input: {
    from_collection: string;
    from_id: string;
    to_collection: string;
    to_id: string;
    role: string;
    authored_by_recipe_id: string;
    confidence?: number;
    evidence?: string;
    event_at?: number;
    /** D-161 P2 — origin provenance facet. The kernel adapter forwards
     *  `call.stepMeta?.actor` (= the run's `ExecutionSource.actor`) so the
     *  paired-server dispatcher stamps `origin_actor` on the written link
     *  row, propagated from the run (I-6). Absent on direct callers
     *  without recipe context → store defaults to `'system'`. */
    origin_actor?: Actor;
    /** D-161 P2 — contract in force on the writing execution, forwarded
     *  from `call.stepMeta?.contract_id`. Present iff contracted. */
    origin_contract_id?: string;
  }) => Promise<{ link: Link }>;

  /** Backs `annotation-create`. The kernel adapter pre-splits target
   *  on the first colon and folds optional confidence into value as
   *  `{ value, confidence }` before the dispatcher sees it. Idempotent
   *  on (target_collection, target_id, key): the dispatcher deletes
   *  any prior row at that triple before insert. */
  annotationCreate?: (input: {
    target_collection: string;
    target_id: string;
    key: string;
    value: unknown;
    authored_by_recipe_id: string;
    source_record_hash: string;
    model_used?: string;
    event_at?: number;
    /** D-161 P2 — origin provenance facet, forwarded from
     *  `call.stepMeta?.actor` (mirrors `linkCreate` / `enrichmentUpsert`).
     *  Absent on direct callers → store defaults to `'system'`. */
    origin_actor?: Actor;
    /** D-161 P2 — contract in force on the writing execution. */
    origin_contract_id?: string;
  }) => Promise<{ annotation_id: string; annotation: Annotation }>;

  /** Backs `timeline-read`. The kernel adapter passes the combined
   *  entity string straight through (`<collection>:<id>` is the same
   *  format the MCP primitive expects). Returns the same response
   *  shape as `data.timeline()`. P7.G — `trigger_source` mirrors the
   *  enclosing recipe execution's origin so the recipe-channel
   *  dispatcher can apply `mcp_exposed: 'private'` gating when set to
   *  `'mcp'` (paired-client triggers stay user-permissive). */
  timelineRead?: (input: {
    entity: string;
    axis?: 'event' | 'ingestion';
    since?: number;
    until?: number;
    limit?: number;
    cursor?: string;
    trigger_source?: string;
    /** D-187 — contract in force on the reading execution, forwarded from
     *  `call.stepMeta?.contract_id`. The dispatcher resolves the enclosing
     *  recipe's per-(bound contract, topic) enrichment read-visibility against it
     *  when `trigger_source === 'mcp'`. Present iff contracted. */
    origin_contract_id?: string;
    /** Read authority comes only from the gateway's StepMeta. */
    origin_execution_source?: ExecutionSource;
    contract_dispatch_reservation?: object;
  }) => Promise<{ entries: TimelineEntry[]; next_cursor?: string }>;

  // D-122 Phase 4.5 — enrichment substrate ingredients. Five new
  // slots covering generic write/read into `data.enrichment.*` plus
  // mail-get + notification-send. All five live on the server
  // (warehouse-resident); ext callers reach them via the paired-WS
  // rpc transport.

  /** Backs `enrichment-upsert`. The kernel adapter normalizes the
   *  shape A vs B input (callers pass `id` either way; the dispatcher
   *  routes per registry shape). Engine pre-stamps recipe_hash +
   *  source_record_hash; recipes don't compute these directly. */
  enrichmentUpsert?: (input: {
    topic: string;
    scope?: EnrichmentScope;
    id: string;
    value: unknown;
    authored_by_recipe_id: string;
    source_record_hash?: string;
    recipe_hash?: string;
    /** D-136 P2 — replaces legacy `model_used`. */
    ingredient_slug?: string;
    /** D-136 P2 — resolved provider model id (P3 retrofit). */
    model_id?: string;
    event_at?: number;
    /** D-161 P1 — origin provenance facet. The kernel adapter forwards
     *  `call.stepMeta?.actor` (= the run's `ExecutionSource.actor`) so the
     *  paired-server dispatcher stamps `origin_actor` on the written
     *  `data_enrichment` row, propagated from the run (I-6). Absent on
     *  direct callers without a recipe context → store defaults to
     *  `'system'`. */
    origin_actor?: Actor;
    /** D-161 P1 — contract in force on the writing execution, forwarded
     *  from `call.stepMeta?.contract_id`. Present iff contracted. */
    origin_contract_id?: string;
  }) => Promise<{ _id: string; wrote: true }>;

  /** Backs `enrichment-list`. */
  enrichmentList?: (input: {
    topic: string;
    scope?: EnrichmentScope;
    target_id?: string;
    authored_by_recipe_id?: string;
    fresh_only?: boolean;
    limit?: number;
    offset?: number;
    /** D-136 P7.E — origin of the enclosing recipe execution. The
     *  kernel adapter forwards `call.stepMeta?.trigger_source` so the
     *  paired-server dispatcher can apply policy gates such as
     *  `mcp_exposed: 'private'` rejection on the MCP-triggered path.
     *  Optional — direct callers without a recipe context leave it
     *  absent and the dispatcher applies its default policy. */
    trigger_source?: string;
    /** D-187 — contract in force on the reading execution, forwarded from
     *  `call.stepMeta?.contract_id`. The dispatcher resolves the topic's
     *  per-(bound contract, topic) read-visibility against it (the recipe-channel
     *  analog of the native MCP tool's door contract). Present iff contracted. */
    origin_contract_id?: string;
    /** Read authority comes only from the gateway's StepMeta. */
    origin_execution_source?: ExecutionSource;
    contract_dispatch_reservation?: object;
  }) => Promise<{ entries: unknown[]; next_cursor: string | null }>;

  /** Backs `mail-get`. Single-record warehouse read; symmetric with
   *  `calendarGet`. Returns null when the record_id is unknown. */
  mailGet?: (input: { slug: string; record_id: string }) =>
    Promise<{ record: unknown | null }>;

  /** D-315 — backs `mail-fact-get`: a thing with its facts, or one fact with
   *  its thing, by either id. Both `null` / empty when the id is unknown. */
  mailFactGet?: (input: { id: string }) => Promise<MailFactGetResult>;

  /** D-315 — backs `mail-fact-list`: things (default) or the facts they fold,
   *  newest first, filtered as `MailFactListInput` says. */
  mailFactList?: (input: MailFactListInput) =>
    Promise<{ records: readonly (MailFactThing | MailFact)[] }>;

  /** Backs `mail-body-read`. Materializes a mail record's full body —
   *  `body_inline` directly (≤64 KB) or hydrated from content-addressed
   *  storage via `blob_hash` (>64 KB) — closing the gap where `mail-get`
   *  hands back the inline-or-hash pointer and >64 KB bodies read as
   *  nothing. `body` is null when the record is missing, has no body, or
   *  the CAS blob is unresolvable; `found` is true iff the record exists.
   *  `max_chars`, when set, caps the returned body and flags `truncated`. */
  mailBodyRead?: (input: { slug: string; record_id: string; max_chars?: number }) =>
    Promise<{ body: string | null; found: boolean; size_bytes: number; truncated: boolean }>;

  /** D-348 slice 1 — backs `mail-forward-compose`: a forward of one email, whole,
   *  its subject and text as the app's Forward writes them and every file it came
   *  with, the original checked at its mailbox first. A read: nothing is sent. An
   *  email it cannot carry whole is refused (`MAIL_FORWARD_UNAVAILABLE`); a mailbox
   *  that cannot send keeps its own code. */
  mailForwardCompose?: (input: { slug: string; record_id: string; note?: string; recipient?: string }) =>
    Promise<MailForwardComposeResult>;

  /** D-348 slice 1 — backs `mail-attachments-read`: the files saved from one
   *  email, each checked against that email's own mailbox, as the app lists them.
   *  `found: false` for an email the mailbox does not hold. */
  mailAttachmentsRead?: (input: { slug: string; record_id: string }) =>
    Promise<MailAttachmentsReadResult>;

  /** D-417 slice 2 — backs `mail-file-compose`: an email that carries one stored
   *  file, and whether it already went to `recipient`. A read: nothing is sent. A
   *  file the email could not carry is refused (`FILE_UNAVAILABLE`). */
  mailFileCompose?: (input: { file_id: string; subject?: string; message?: string; recipient?: string }) =>
    Promise<MailFileComposeResult>;

  // ── D-239 mail write-back ────────────────────────────────────────
  //
  // The first `data.mail` ops that change a message that already exists.
  // Each is verified-then-reflected at the server: the provider confirms
  // before the warehouse moves, and an ambiguous outcome (`MAIL_IO_ERROR`)
  // leaves the warehouse alone for the next sync to reconcile.
  //
  // Every one returns the message's `record_id` because a MOVE can re-key
  // the row — a recipe chaining two steps on one message must read the id
  // back rather than reuse the one it passed in.

  /** D-410 slice 3 — backs `mail-hand-to-ai-automation`: hands one message to the AI automation the run's dish is. The host
   *  reads the dish from the trigger that fired the run (`origin_execution_source.trigger_id`), never from the recipe:
   *  the adapter forwards the run's own source, recipe and trigger source from StepMeta only. */
  aiAutomationHand?: (input: {
    slug: string;
    record_id: string;
    origin_execution_source?: ExecutionSource;
    recipe_id?: string;
    trigger_source?: string;
    run_id?: string;
  }) => Promise<{ handed: boolean; outcome: string; case_id: string | null; reason: string | null; words: string }>;

  /** Backs `mail-mark`. Sets or clears the read/seen state. */
  mailMark?: (input: { slug: string; record_id: string; read: boolean }) =>
    Promise<{ record_id: string; is_read: boolean; is_flagged: boolean; folder: string }>;

  /** Backs `mail-flag`. Sets or clears the flagged/starred state. */
  mailFlag?: (input: { slug: string; record_id: string; flagged: boolean }) =>
    Promise<{ record_id: string; is_read: boolean; is_flagged: boolean; folder: string }>;

  /** Backs `mail-move`. `folder` targets IMAP / Microsoft; `add_labels` /
   *  `remove_labels` target Gmail. The dispatcher REFUSES the form the
   *  provider does not model rather than translating between them —
   *  a guessed "closest folder" is how mail lands somewhere nobody named.
   *  `rekeyed` is true when the message's local id changed. */
  mailMove?: (input: {
    slug: string;
    record_id: string;
    folder?: string;
    add_labels?: string[];
    remove_labels?: string[];
  }) => Promise<{
    record_id: string;
    is_read: boolean;
    is_flagged: boolean;
    folder: string;
    rekeyed: boolean;
  }>;

  /** Backs `mail-delete`. The provider's own reversible delete gesture
   *  (Gmail trash / Graph Deleted Items / IMAP \Deleted+EXPUNGE), never a
   *  hard purge. */
  mailDelete?: (input: { slug: string; record_id: string }) =>
    Promise<{ deleted: true; record_id: string }>;

  /** Backs `notification-send`. Routes per channel; result shape
   *  reports per-channel delivery outcome. `link_url` is the deep
   *  link target surfaced alongside the body — renamed from `url`
   *  to dodge collision with the engine-locked HTTP routing key.
   *  Omitted channels fan out to every channel the owner has set up (D-312):
   *  the adapter passes none rather than naming all of them. */
  notificationSend?: (input: {
    channels?: ReadonlyArray<NotificationDeliveryChannel>;
    text: string;
    title?: string;
    link_url?: string;
    /** Which recipe asked — stamped by the adapter from `stepMeta.recipe_id`,
     *  never from the step's own args (see the adapter's `notification-send`
     *  branch). The server renders it as a trailing attribution line. */
    source_recipe_id?: string;
  }) => Promise<{
    delivered_to: Array<NotificationDeliveryChannel>;
    failed: Array<NotificationDeliveryChannel>;
  }>;

  /** D-324 — backs `core.reminder.create`: one reminder, rung once by the
   *  server at `at`. `origin` is stamped by the adapter from `stepMeta`, never
   *  from the step's own args. */
  reminderCreate?: (input: ReminderCreateInput & { origin?: ReminderOrigin }) => Promise<ReminderCreateResult>;
  /** D-324 — backs `core.reminder.list`: the waiting ones, soonest first. */
  reminderList?: (input: { include_delivered?: boolean; limit?: number }) => Promise<{
    reminders: ReminderView[];
    count: number;
    delivered?: ReminderView[];
  }>;
  /** D-324 — backs `core.reminder.update`: a waiting reminder's words or time. */
  reminderUpdate?: (input: ReminderUpdateInput) => Promise<ReminderUpdateResult>;
  /** D-324 — backs `core.reminder.cancel`: withdraws a waiting reminder. */
  reminderCancel?: (input: { reminder_id: string }) => Promise<{
    cancelled: boolean;
    reason?: 'not_found' | 'not_pending';
    reminder?: ReminderView;
    message: string;
  }>;

  /** Backs `core.notification.recipe-callback`. Queues a bounded pointer for
   * active MCP tokens bound to the selected contract and explicitly granted the
   * named query recipe. The callback is only a hint; its arguments are replayed
   * through the ordinary MCP tool gate when the client follows it. */
  notificationRecipeCallback?: (input: {
    destination_contract_id: string;
    topic: string;
    query_tool: string;
    arguments: Record<string, unknown>;
    ttl_seconds?: number;
    /** Trusted engine provenance; never accepted from authored input. */
    source_recipe_id: string;
  }) => Promise<{
    queued_to: number;
    failed_to: number;
    coalesced: true;
    skipped_reason: string | null;
  }>;

  /** D-261: the source comes from trusted engine metadata, never the payload.
   * This slot creates an owner proposal, not an approval or activation. */
  preapprovalRequest?: (input: PreparePreapproval, meta: StepMeta | undefined) => Promise<PreapprovalResult>;
  mailDraft?: (method: 'create' | 'get' | 'update' | 'delete', input: unknown,
    meta: StepMeta | undefined) => Promise<MailDraft | { deleted: true }>;
  /** Complete an engine-authored draft change under the caller's update permission. */
  draftForChange?: (input: Record<string, unknown>, meta: StepMeta) => MailDraftUpdateRequest;
  kitchenDraftImport?: (input: unknown, meta: StepMeta | undefined) => Promise<import('@recued/contracts').KitchenDraftImportReceipt>;
  /** D-402 slice A5 — an AI app's job, kept for its draft, made into a recipe draft that is Recued's. */
  kitchenDraftFromJob?: (input: unknown, meta: StepMeta | undefined) => Promise<import('@recued/contracts').KitchenDraftFromJobReceipt>;
  kitchenDraft?: (method: 'list' | 'get' | 'update', input: unknown, meta: StepMeta | undefined) =>
    Promise<import('@recued/contracts').KitchenDraftListResult | import('@recued/contracts').KitchenImportDraft | import('@recued/contracts').KitchenDraftUpdateReceipt>;

  /** Core Seller registry. The server owns its DB/schema/menu/UI; recipes can
   *  compose only through these fixed dispatch slots. */
  sellerOfferEnsure?: (
    input: KernelSellerOfferEnsureInput,
  ) => Promise<SellerOfferEnsureResult>;
  sellerOfferFulfillmentAttach?: (
    input: KernelSellerOfferFulfillmentAttachInput,
  ) => Promise<SellerOfferFulfillmentAttachResult>;
  sellerOfferGet?: (input: { offer_id: string }) => Promise<{
    offer: SellerOffer | null;
  }>;
  sellerOfferList?: (input: KernelSellerOfferListInput) => Promise<{
    offers: SellerOffer[];
  }>;

  /** D-196 §4.5 — vendor-neutral tier reads. ⛔ Typed on `SellerTierPublic`,
   *  never the full `SellerTier` row: the wiring projects through
   *  `toPublicSellerTier`, so `template_contract_id` (the private authority
   *  pointer) and tier row ids cannot cross into recipe step state. */
  sellerTierGet?: (input: KernelSellerTierGetInput) => Promise<{
    tier: SellerTierPublic | null;
  }>;
  sellerTierList?: (input: KernelSellerTierListInput) => Promise<{
    tiers: SellerTierPublic[];
  }>;

  /** D-207 §4.3 — the order (money) leg. Absent slots surface
   *  SERVER_NOT_REACHABLE for dbless / seller-disabled harnesses, exactly like
   *  the offer slots above. */
  sellerOrderOpen?: (input: KernelSellerOrderOpenInput) => Promise<{
    result: 'created' | 'existing';
    order: unknown;
    correlation: unknown;
  }>;
  sellerOrderGet?: (input: KernelSellerOrderGetInput) => Promise<{
    order: unknown;
  }>;
  sellerOrderList?: (input: KernelSellerOrderListInput) => Promise<{
    orders: unknown[];
  }>;
  sellerOrderQuote?: (
    input: KernelSellerOrderQuoteInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderAttachPayment?: (
    input: KernelSellerOrderAttachPaymentInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderConfirmPayment?: (
    input: KernelSellerOrderConfirmPaymentInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderConfirmRenewalPayment?: (
    input: KernelSellerOrderConfirmRenewalPaymentInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderConfirmRefund?: (
    input: KernelSellerOrderConfirmRefundInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  /** D-207 slice 3d — the general no-resend fence. Takes ONLY the reconciliation id:
   *  the server reads the claim `mail-send` wrote before dispatch, derives the whole
   *  provider query from it, asks provider source truth, and settles the claim on the
   *  provider's VERDICT. A caller who could author the recipient, subject or window
   *  could forge a match — and a forged match marks a document delivered that was
   *  never sent. */
  mailSentReconcile?: (input: {
    reconciliation_id: string;
  }) => Promise<KernelMailSentReconcileResult>;
  sellerOrderAttachArtifact?: (
    input: KernelSellerOrderAttachArtifactInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderTransition?: (
    input: KernelSellerOrderTransitionInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderLinkWorkEntity?: (
    input: KernelSellerOrderLinkWorkEntityInput,
  ) => Promise<KernelSellerOrderMutationResult>;
  sellerOrderLinkCustomer?: (
    input: KernelSellerOrderLinkCustomerInput,
  ) => Promise<KernelSellerOrderMutationResult>;

  /** D-196 — seller-customer access lifecycle ops. These mutate the local
   *  seller customer row, customer-instance contract, and bound inbound MCP
   *  token through the server lifecycle service. Absent slots surface
   *  SERVER_NOT_REACHABLE for dbless / seller-disabled harnesses. */
  customerAccessIssue?: (
    input: KernelCustomerAccessIssueInput,
  ) => Promise<KernelCustomerAccessIssueResult>;
  customerAccessExtend?: (
    input: KernelCustomerAccessExtendInput,
  ) => Promise<{ customer: SellerCustomer }>;
  customerAccessSwapTier?: (
    input: KernelCustomerAccessSwapTierInput,
  ) => Promise<{ customer: SellerCustomer }>;
  customerAccessClose?: (
    input: KernelCustomerAccessCloseInput,
  ) => Promise<{ customer: SellerCustomer }>;

  // D-127 P2.1 — kernel `mail-send` dispatcher. Routes to
  // `collection.mail.send` server-side (or rpcs into the paired server
  // ext-side). Sender ≠ to / capability gate / audit emission all live
  // in the underlying `MailCollection.send` (P1.6 + P1.7) — the
  // dispatcher just resolves the instance and forwards.
  //
  // D-127 follow-on — `recipe_id` / `step_id` flow from the engine via
  // `ResolvedCall.stepMeta` so the rpc-layer `mail_send` audit row can
  // attribute back to the originating recipe + step. Optional because
  // direct callers (Settings → Connections probe, MCP agent, tests)
  // reach the dispatcher without an engine context — the audit row
  // simply omits both fields in that case.
  /** D-264 — push a SAVED draft into the mailbox's own Drafts folder.
   *
   *  ⛔ Takes a `draft_id`, never a message. The draft already lives in
   *  `mail_drafts`; handing the content in again would let a caller export
   *  something the owner never saved, under the authority of a draft they did.
   *  The server reads the row, so the exported message and the reviewed message
   *  are the same bytes by construction rather than by agreement. */
  mailDraftSaveToMailbox?: (
    input: { draft_id: string },
    stepMeta?: StepMeta,
  ) => Promise<{
    draft_id: string;
    source_id: string;
    saved_at: number;
    replaced: boolean;
    warnings?: Array<{ code: string; message: string }>;
  }>;

  mailSend?: (input: {
    instance: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    body_text: string;
    body_html?: string;
    in_reply_to?: string;
    references?: string[];
    reply_to?: string;
    /** Optional compact identity committed before a non-idempotent send.
     * Providers carry it in X-Recued-Reconciliation-ID so source-truth
     * ingestion can find an otherwise response-less accepted message. */
    reconciliation_id?: string;
    /** D-172 P2 — the attachments to send. Resolved to bytes at the backend
     *  `MailCollection.send` layer (the kernel forwards refs only).
     *
     *  A `data.file` record-id string names something the owner KEEPS: read,
     *  sent, never touched. A `TempFileRef` names bytes the caller produced in
     *  THIS RUN in order to send them — read, sent, and reclaimed with the run
     *  scratch, so nothing durable is created and there is nothing to delete.
     *  ⛔ The lifecycle rides the TYPE, never a caller-set flag; see the note on
     *  `NormalizedMailSend.attachments` for why a `cleanup_after` boolean would
     *  be authority on the wire. */
    attachments?: (string | TempFileRef)[];
    /** Required only when `attachments` carries a `TempFileRef` — the
     *  scratch-root confinement for reading it back. */
    run_id?: string;
    recipe_id?: string;
    step_id?: string;
  }) => Promise<{
    source_id: string;
    message_id: string;
    sent_at: number;
    thread_id?: string;
    warnings?: Array<{ code: string; message: string }>;
    _id: string | null;
    _collection: 'data.mail';
  }>;

  /** D-210 §7 — notify a booking's visitor server-side. The recipe supplies the
   *  BOOKING, the owner's sender account, and the message; the dispatcher reads
   *  the booking's own `reception_record_id` back to the sealed
   *  `reception_booking_request`, opens ONLY the `visitor_email` at send-time,
   *  and delegates the actual send to `mailSend`.
   *  ⛔ The visitor address is NEVER an input and NEVER returned — the recipe can
   *  address a booking's visitor without ever holding their PII (owner ruling:
   *  resolved server-side at send-time). Returns `notified` + a coarse `reason`
   *  when there is nothing to send (`not_a_reception_booking` /
   *  `booking_not_found` / `no_visitor_email`), never the address.
   *  ⚠ Took `event_source_id` (a calendar event) until D-210 A.2 — a booking is
   *  never in the calendar, so there is no event to name. */
  notifyBookingVisitor?: (input: {
    booking_id: string;
    sender_mail_instance: string;
    subject: string;
    body: string;
    body_format?: 'text' | 'html';
    recipe_id?: string;
    step_id?: string;
  }) => Promise<{ notified: boolean; reason?: string }>;

  /** 2026-12-24 — backs `mail-document-reminder-send`: an email about the documents a client still owes, with an upload
   *  link the server makes for it and puts where the body says `DOCUMENT_REMINDER_LINK_MARK`. `link` is the owner's own,
   *  for an email that carries that one and no new one.
   *  ⛔ A link the server makes is never an input and never returned: a recipe, a stored run and an AI see the mark in its
   *  place. */
  mailDocumentReminderSend?: (input: {
    request: string;
    documents: string[];
    link?: string;
    to: string;
    sender_mail_instance: string;
    subject: string;
    body: string;
    recipe_id?: string;
    step_id?: string;
    run_id?: string;
  }) => Promise<DocumentReminderResult>;
  /** Backs `mail-document-reminder-status`: whether such a reminder is due. A read. */
  mailDocumentReminderStatus?: (input: { request: string; documents: string[]; link?: string }) => Promise<DocumentReminderStatus>;

  // ── Work-entity recipe reads + D-145 PA3 CRUD dispatcher slots ───
  /** Recipe-callable polymorphic read. `parent_project_id` is exact and is
   *  admitted only for task/project, keeping federation reads scoped before
   *  any row enters recipe state. */
  workEntityList?: (input: {
    kind: WorkEntityKind;
    source_id?: string;
    sync_states?: readonly SyncState[];
    include_deleted?: boolean;
    include_disabled?: boolean;
    parent_project_id?: string;
    limit?: number;
    offset?: number;
    origin_execution_source?: ExecutionSource;
    contract_dispatch_reservation?: object;
  }) => Promise<{ entities: WorkEntity[]; total: number }>;
  /** Recipe-callable by-id native read. */
  workEntityGet?: (input: {
    kind: WorkEntityKind;
    id: string;
    origin_execution_source?: ExecutionSource;
    contract_dispatch_reservation?: object;
  }) => Promise<{ entity: WorkEntity | null; found: boolean }>;

  // ── D-145 PA3 — work-entity CRUD dispatcher slots ───────────────
  // 14 slots covering task / note / commitment / project CRUD. Every
  // slot resolves the Source the same way (input.source_id wins; per-
  // kind default-Source memory next; Recued built-in for the kind as
  // the final fallback) and validates write-capability + commitment
  // lifecycle moves at the dispatch layer. Connection-Source writes
  // route through the first-dispatch capability probe (PA2 registers
  // `write_capable: false` until proof; PA3 dispatch flips it via
  // `registerSource` UPSERT after successful vendor write — vendor
  // task adapters land in PA4+). Absent slot → SERVER_NOT_REACHABLE
  // per the kernel adapter precedent.
  taskCreate?: (input: {
    title: string;
    idempotency_key?: string;
    body?: string;
    due_at?: number;
    priority?: TaskPriority;
    state?: string;
    progress?: number;
    done?: boolean;
    completed_at?: number;
    assigned_contact_id?: string;
    parent_calendar_event_id?: string;
    linked_mail_thread_id?: string;
    parent_project_id?: string;
    blocks_task_ids?: readonly string[];
    source_extension_blob?: Record<string, unknown>;
    source_id?: string;
    /** D-192 P4 — run-origin fields the adapter forwards from
     *  `call.stepMeta` (actor + trigger_source) so the dispatcher's
     *  actor-aware Source resolution can tell an LLM-origin create
     *  (chat / mcp / contracted_user → default LOCAL, skip the sticky
     *  per-kind default) from a human / recipe one. Mirrors the
     *  `contactUpsert` origin forwarding. */
    origin_actor?: Actor;
    origin_trigger_source?: string;
    /** D-192 6c.2c — caller-named vendor containers by dependency ref
     *  (`{ project: 'Roadmap' }`), forwarded verbatim to the create-assist
     *  resolver (label-exact pick, else a granted create-plan). */
    container_names?: Record<string, string>;
    /** D-192 6c.2c — engine-set create-plan / container-pick re-run flag,
     *  forwarded from `StepMeta` by `withCreateOrigin` (recipe-supplied values
     *  stripped). Admits the vendor create past its `'ask'` gate on the re-run. */
    work_entity_write_preadmitted?: boolean;
  }) => Promise<{ task: Task }>;
  taskUpdate?: (input: {
    id: string;
    title?: string;
    body?: string;
    due_at?: number;
    priority?: TaskPriority;
    state?: string;
    progress?: number;
    assigned_contact_id?: string;
    parent_calendar_event_id?: string;
    linked_mail_thread_id?: string;
    parent_project_id?: string;
    blocks_task_ids?: readonly string[];
    source_extension_blob?: Record<string, unknown>;
    /** Who asks, from the run (`withUpdateOrigin`). */
    origin_execution_source?: ExecutionSource;
  }) => Promise<{ task: Task }>;
  taskDelete?: (input: {
    id: string;
    tombstone?: boolean;
  }) => Promise<{ ok: true; id: string; tombstoned: boolean }>;
  taskMarkDone?: (input: {
    id: string;
    done?: boolean;
    completed_at?: number;
  }) => Promise<{ task: Task }>;
  /** D-315 slice 7 — a Recued reminder was delivered (`task-mark-reminder-fired`). */
  taskMarkReminderFired?: (input: {
    id: string;
  }) => Promise<{
    marked: boolean;
    /** Why it was not marked: no longer due, or a vendor's task. */
    reason: 'marked' | 'not_due' | 'vendor_task';
    task: Task;
  }>;

  noteCreate?: (input: {
    body: string;
    title?: string;
    idempotency_key?: string;
    related_contact_ids?: readonly string[];
    related_calendar_event_ids?: readonly string[];
    related_mail_thread_ids?: readonly string[];
    related_project_ids?: readonly string[];
    source_id?: string;
    /** D-192 P4 — see `taskCreate`. */
    origin_actor?: Actor;
    origin_trigger_source?: string;
    /** D-192 6c.2c — see `taskCreate`. */
    container_names?: Record<string, string>;
    work_entity_write_preadmitted?: boolean;
  }) => Promise<{ note: Note }>;
  noteUpdate?: (input: {
    id: string;
    body?: string;
    title?: string;
    related_contact_ids?: readonly string[];
    related_calendar_event_ids?: readonly string[];
    related_mail_thread_ids?: readonly string[];
    related_project_ids?: readonly string[];
  }) => Promise<{ note: Note }>;
  noteDelete?: (input: {
    id: string;
    tombstone?: boolean;
  }) => Promise<{ ok: true; id: string; tombstoned: boolean }>;

  commitmentCreate?: (input: {
    direction: CommitmentDirection;
    statement: string;
    idempotency_key?: string;
    derivation: CommitmentDerivation;
    promised_at?: number;
    promised_for_at?: number;
    expiry_policy?: CommitmentExpiryPolicy;
    derivation_confidence?: number;
    monetary_value?: MonetaryValue;
    counterparty_contact_id?: string;
    derived_from_mail_thread_id?: string;
    derived_from_meeting_id?: string;
    blocks_task_ids?: readonly string[];
    blocks_project_ids?: readonly string[];
    source_id?: string;
    /** D-192 F1 — immutable evidence snapshots; paired with
     *  `derivation: 'evidence_captured'` (the ingredient enforces the
     *  pairing both ways). */
    evidence_blob?: readonly CommitmentEvidenceEntry[];
    /** D-192 P4 — see `taskCreate`. */
    origin_actor?: Actor;
    origin_trigger_source?: string;
  }) => Promise<{ commitment: Commitment }>;
  commitmentUpdate?: (input: {
    id: string;
    statement?: string;
    promised_for_at?: number;
    expiry_policy?: CommitmentExpiryPolicy;
    monetary_value?: MonetaryValue;
    counterparty_contact_id?: string;
    derivation_confidence?: number;
    blocks_task_ids?: readonly string[];
    blocks_project_ids?: readonly string[];
    /** Who asks, from the run (`withUpdateOrigin`). */
    origin_execution_source?: ExecutionSource;
  }) => Promise<{ commitment: Commitment }>;
  commitmentFulfill?: (input: {
    id: string;
    fulfilled_at?: number;
  }) => Promise<{ commitment: Commitment }>;
  commitmentCancel?: (input: {
    id: string;
    cancelled_at?: number;
  }) => Promise<{ commitment: Commitment }>;

  projectCreate?: (input: {
    title: string;
    idempotency_key?: string;
    description?: string;
    state?: ProjectState;
    target_completion_at?: number;
    related_contact_ids?: readonly string[];
    parent_project_id?: string;
    source_id?: string;
    /** D-192 P4 — see `taskCreate`. */
    origin_actor?: Actor;
    origin_trigger_source?: string;
    /** D-192 6c.2c — see `taskCreate`. */
    container_names?: Record<string, string>;
    work_entity_write_preadmitted?: boolean;
  }) => Promise<{ project: Project }>;
  projectUpdate?: (input: {
    id: string;
    title?: string;
    description?: string;
    state?: ProjectState;
    target_completion_at?: number;
    related_contact_ids?: readonly string[];
    parent_project_id?: string;
  }) => Promise<{ project: Project }>;
  projectArchive?: (input: {
    id: string;
  }) => Promise<{ project: Project }>;

  /** D-210 — booking. The booking owns its OWN time (A.2): booking and
   *  calendar are disjoint, so `slot_start_at` / `slot_end_at` are this
   *  row's fact. Both or neither; duration is derived, never sent. */
  bookingCreate?: (input: {
    title: string;
    /** Create-or-reuse one Recued-local booking under this key (`taskCreate`'s contract). */
    idempotency_key?: string;
    lifecycle_state?: BookingLifecycleState;
    slot_start_at?: number;
    slot_end_at?: number;
    monetary_value?: MonetaryValue;
    counterparty_contact_id?: string;
    // ⛔ NO `reception_record_id` — see the `booking-create` arm. Provenance is
    // server-written through the store, never authored by a kernel caller.
    source_id?: string;
    /** D-192 P4 — see `taskCreate`. */
    origin_actor?: Actor;
    origin_trigger_source?: string;
    work_entity_write_preadmitted?: boolean;
  }) => Promise<{ booking: Booking }>;
  bookingUpdate?: (input: {
    id: string;
    title?: string;
    lifecycle_state?: BookingLifecycleState;
    /** Reschedule. BOTH or NEITHER — a half-supplied pair is refused,
     *  not half-applied. */
    slot_start_at?: number;
    slot_end_at?: number;
    monetary_value?: MonetaryValue;
    counterparty_contact_id?: string;
  }) => Promise<{ booking: Booking }>;
  bookingDelete?: (input: {
    id: string;
    tombstone?: boolean;
  }) => Promise<{ ok: true; id: string; tombstoned: boolean }>;
  situationQuery?: (input: unknown, source: ExecutionSource | undefined, reservation?: object) => Promise<import('@recued/contracts').SituationResult>;
  assetCreate?: (input: AssetCreateInput & { origin_execution_source?: ExecutionSource }) => Promise<{ asset: { id: string } }>;
  assetUpdate?: (input: AssetUpdateInput & { origin_execution_source?: ExecutionSource }) => Promise<{ asset: { id: string } }>;
  assetDelete?: (input: { id: string; tombstone?: boolean }) => Promise<{ ok: true; id: string; tombstoned: boolean }>;
  assetObserve?: (input: AssetObservationInput, actorRef: string, recipeHash?: string, runId?: string) => Promise<{ asset_id: string; changed_fields: string[] }>;
}

/** D-315 — `mail-fact-list`'s input, checked before dispatch. Every filter is
 *  optional; one that is present and malformed is REFUSED, never dropped — a
 *  dropped filter would widen the list without a word. */
const parseMailFactListInput = (raw: unknown, slug: string): MailFactListInput => {
  const input = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const refuse = (message: string): never => {
    throw new IngredientError('BAD_INPUT', `mail-fact-list: ${message}`, { slug });
  };
  const present = (key: string): boolean => input[key] !== undefined && input[key] !== null;
  const of = present('of') ? input.of : 'things';
  if (!(MAIL_FACT_LIST_OF as readonly unknown[]).includes(of)) {
    refuse(`of must be one of ${MAIL_FACT_LIST_OF.join(', ')}`);
  }
  const out: {
    of: MailFactListOf;
    type?: MailFactTypeId;
    state?: string;
    identity?: Record<string, string>;
    since?: number;
    limit?: number;
  } = { of: of as MailFactListOf };
  if (present('type')) {
    if (!isMailFactTypeId(input.type)) refuse('type must be a mail fact type (purchase, shipment, bill, …)');
    out.type = input.type as MailFactTypeId;
  }
  if (present('state')) {
    if (typeof input.state !== 'string' || input.state.length === 0) refuse('state must be a non-empty string');
    if (out.of === 'facts') refuse('state filters things — a fact carries its state among its variables');
    out.state = input.state as string;
  }
  if (present('identity')) {
    const identity = input.identity;
    if (
      identity === null
      || typeof identity !== 'object'
      || Array.isArray(identity)
      || Object.values(identity).some((value) => typeof value !== 'string' || value.length === 0)
    ) {
      refuse('identity must be an object of variable → non-empty string');
    }
    if (out.type === undefined) refuse('identity needs a type — an identity belongs to one type');
    if (out.of === 'facts') refuse('identity names a thing — read its facts with mail-fact-get');
    out.identity = identity as Record<string, string>;
  }
  if (present('since')) {
    if (typeof input.since !== 'number' || !Number.isFinite(input.since) || input.since < 0) {
      refuse('since must be a time in milliseconds');
    }
    out.since = input.since as number;
  }
  if (present('limit')) {
    if (
      typeof input.limit !== 'number'
      || !Number.isInteger(input.limit)
      || input.limit < 1
      || input.limit > MAIL_FACT_LIST_MAX_LIMIT
    ) {
      refuse(`limit must be a whole number from 1 to ${MAIL_FACT_LIST_MAX_LIMIT}`);
    }
    out.limit = input.limit as number;
  }
  return out;
};

/** The event reference locates a delivery. Only the engine identifies its run. */
const webhookRun = ({ slug, stepMeta }: ResolvedCall): { recipe_id: string; run_id: string } => {
  const recipe_id = stepMeta?.recipe_id;
  const run_id = stepMeta?.run_id;
  if (typeof recipe_id !== 'string' || !recipe_id.trim() || typeof run_id !== 'string' || !run_id.trim()) {
    throw new IngredientError('WEBHOOK_EVENT_NOT_AUTHORIZED', 'webhook event is unavailable to this recipe run', { slug });
  }
  return { recipe_id, run_id };
};

// An unbound MCP caller has a synthetic contract equal to its token ID.
// Neither that caller nor the owner's local MCP client represents a shared campaign key.
const campaignAuthority = ({ slug, stepMeta }: ResolvedCall, recipe: string) => {
  const source = stepMeta?.execution_source;
  const contract_id = stepMeta?.contract_id;
  if (source?.channel !== 'mcp' || source.actor !== 'contracted_user'
    || (stepMeta?.actor !== undefined && stepMeta.actor !== source.actor)
    || typeof contract_id !== 'string' || !contract_id.trim() || contract_id !== source.contract_id
    || isReservedOwnerContractId(contract_id) || isReservedPublicContractId(contract_id)
    || typeof source.mcp_token_id !== 'string' || !source.mcp_token_id.trim()
    || !isDelegatedMcpToken(source.mcp_token_id) || source.mcp_token_id === contract_id
    || stepMeta?.recipe_id !== recipe) {
    throw new IngredientError('NOT_AUTHORIZED', 'Use the Marketing Desk recipe with a key for a shared campaign.', { slug });
  }
  return { contract_id, recipe_id: stepMeta.recipe_id };
};

const campaignUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);

/** Produce an Adapter that dispatches the shared-* kernel slugs
 *  to the provided callbacks. Useful from both the server runtime (in-
 *  process) and the ext runtime (rpc). */
export const createKernelAdapter = (dispatchers: KernelDispatchers): Adapter => {
  return async (call: ResolvedCall): Promise<unknown> => {
    const slug = call.slug;
    dispatchers.assertReadScope?.(slug, call.stepMeta?.execution_source);
    // §5 — a `core-<bare>` kernel alias (e.g. `core-notification-send`) dispatches
    // to the same case as its bare slug; `slug` stays the raw value for error context.
    const operation = stripCorePrefix(slug);
    switch (operation) {
      case 'campaign-review':
      case 'campaign-decide': {
        const review = operation === 'campaign-review';
        // The engine supplies the recipe identity. The caller cannot change
        // the projection by adding fields to a public-find request.
        const companyRecipe = review ? 'read-audience-companies' : 'decide-audience-company';
        const company = call.stepMeta?.recipe_id === companyRecipe;
        const authority = campaignAuthority(call, company ? companyRecipe : review ? 'read-audience-review' : 'decide-audience-find');
        assertOnlyKernelInputFields(call.input, review ? ['campaign'] : ['campaign', 'revision', 'id', 'decision'], slug);
        const { campaign, id, decision } = call.input;
        if (campaign !== 'default' && !(review && campaign === 'list') && !campaignUuid(campaign)) {
          throw new IngredientError('BAD_INPUT', 'Choose a shared campaign.', { slug });
        }
        if (review) {
          if (!dispatchers.campaignReview) throw new IngredientError('SERVER_NOT_REACHABLE', 'Campaign review is unavailable.', { slug });
          return dispatchers.campaignReview({ campaign }, authority);
        }
        const revision = requireKernelNumber(call.input.revision, 'revision', slug);
        if (revision < 1 || !campaignUuid(id) || typeof decision !== 'string'
          || (decision !== 'keep' && (company ? decision !== 'dismiss' : !Object.hasOwn(growthRejections, decision)))) {
          throw new IngredientError('BAD_INPUT', 'Choose a find, its campaign revision and a decision.', { slug });
        }
        if (!dispatchers.campaignDecide) throw new IngredientError('SERVER_NOT_REACHABLE', 'Campaign decisions are unavailable.', { slug });
        const result = await dispatchers.campaignDecide({ campaign, revision, id, decision }, authority);
        return { accepted: result.accepted, revision: result.revision };
      }
      case 'approval-workflow-continue': {
        if (!dispatchers.approvalWorkflowContinue) throw new IngredientError('SERVER_NOT_REACHABLE', 'Workflow approvals are unavailable.', { slug });
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['endpoint_id', 'intent_id', 'expected_plan_hash', 'summary'], slug);
        const endpoint_id = requireKernelString(input.endpoint_id, 'endpoint_id', slug);
        const intent_id = requireKernelString(input.intent_id, 'intent_id', slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash, 'expected_plan_hash', slug);
        const summary = requireKernelString(input.summary, 'summary', slug);
        if (endpoint_id.length > 200 || intent_id.length > 200 || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT', 'Workflow approval input is invalid.', { slug });
        }
        return dispatchers.approvalWorkflowContinue({ endpoint_id, intent_id, expected_plan_hash, summary });
      }
      case 'customer-invoice-credit': {
        if (!dispatchers.customerInvoiceCredit) throw new IngredientError('SERVER_NOT_REACHABLE','Customer invoice credit is unavailable.',{ slug });
        const input = call.input as Record<string,unknown>;
        assertOnlyKernelInputFields(input,['credit_id','expected_plan_hash','summary'],slug);
        const credit_id = requireKernelString(input.credit_id,'credit_id',slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);
        const summary = requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(credit_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT','Customer invoice credit input is invalid.',{ slug });
        }
        return dispatchers.customerInvoiceCredit({ credit_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-refund-correct': {
        if (!dispatchers.customerRefundCorrect) throw new IngredientError('SERVER_NOT_REACHABLE','Customer refund corrections are unavailable.',{ slug });
        const input=call.input as Record<string,unknown>;assertOnlyKernelInputFields(input,['correction_id','expected_plan_hash','summary'],slug);
        const correction_id=requireKernelString(input.correction_id,'correction_id',slug);const expected_plan_hash=requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);const summary=requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(correction_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length>10_000) throw new IngredientError('BAD_INPUT','Customer refund correction review input is invalid.',{ slug });
        return dispatchers.customerRefundCorrect({ correction_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-refund-apply': {
        if (!dispatchers.customerRefundApply) throw new IngredientError('SERVER_NOT_REACHABLE','Customer refunds are unavailable.',{ slug });
        const input=call.input as Record<string,unknown>;assertOnlyKernelInputFields(input,['action_id','expected_plan_hash','summary'],slug);
        const action_id=requireKernelString(input.action_id,'action_id',slug);const expected_plan_hash=requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);const summary=requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(action_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length>10_000) throw new IngredientError('BAD_INPUT','Customer refund review input is invalid.',{ slug });
        return dispatchers.customerRefundApply({ action_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-invoice-credit-correct': {
        if (!dispatchers.customerCreditCorrect) throw new IngredientError('SERVER_NOT_REACHABLE','Customer credit correction is unavailable.',{ slug });
        const input = call.input as Record<string,unknown>;
        assertOnlyKernelInputFields(input,['correction_id','expected_plan_hash','summary'],slug);
        const correction_id = requireKernelString(input.correction_id,'correction_id',slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);
        const summary = requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(correction_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT','Customer credit correction input is invalid.',{ slug });
        }
        return dispatchers.customerCreditCorrect({ correction_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-account-payment-correct': {
        if (!dispatchers.customerAccountPaymentCorrect) throw new IngredientError('SERVER_NOT_REACHABLE','Customer account payments are unavailable.',{ slug });
        const input = call.input as Record<string,unknown>;
        assertOnlyKernelInputFields(input,['correction_id','expected_plan_hash','summary'],slug);
        const correction_id = requireKernelString(input.correction_id,'correction_id',slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);
        const summary = requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(correction_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 60_000) {
          throw new IngredientError('BAD_INPUT','Customer account payment correction input is invalid.',{ slug });
        }
        return dispatchers.customerAccountPaymentCorrect({ correction_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-account-payment-apply': {
        if (!dispatchers.customerAccountPaymentApply) throw new IngredientError('SERVER_NOT_REACHABLE','Customer account payments are unavailable.',{ slug });
        const input = call.input as Record<string,unknown>;
        assertOnlyKernelInputFields(input,['account_payment_id','expected_plan_hash','summary'],slug);
        const account_payment_id = requireKernelString(input.account_payment_id,'account_payment_id',slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);
        const summary = requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(account_payment_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 60_000) {
          throw new IngredientError('BAD_INPUT','Customer account payment input is invalid.',{ slug });
        }
        return dispatchers.customerAccountPaymentApply({ account_payment_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'customer-payment-correct': {
        if (!dispatchers.customerPaymentCorrect) throw new IngredientError('SERVER_NOT_REACHABLE','Customer payment correction is unavailable.',{ slug });
        const input = call.input as Record<string,unknown>;
        assertOnlyKernelInputFields(input,['correction_id','expected_plan_hash','summary'],slug);
        const correction_id = requireKernelString(input.correction_id,'correction_id',slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash,'expected_plan_hash',slug);
        const summary = requireKernelString(input.summary,'summary',slug);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(correction_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT','Customer payment correction input is invalid.',{ slug });
        }
        return dispatchers.customerPaymentCorrect({ correction_id,expected_plan_hash,summary },call.stepMeta);
      }
      case 'quote-completion-review': {
        if (!dispatchers.quoteCompletionReview) throw new IngredientError('SERVER_NOT_REACHABLE', 'Customer completion review is unavailable.', { slug });
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['completion_id','expected_plan_hash','summary'], slug);
        const completion_id = requireKernelString(input.completion_id, 'completion_id', slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash, 'expected_plan_hash', slug);
        const summary = requireKernelString(input.summary, 'summary', slug);
        if (!/^[a-f0-9-]{36}$/.test(completion_id) || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT', 'Customer completion review input is invalid.', { slug });
        }
        return dispatchers.quoteCompletionReview({ completion_id, expected_plan_hash, summary });
      }
      case 'quote-signoff-release': {
        if (!dispatchers.quoteSignoffRelease) throw new IngredientError('SERVER_NOT_REACHABLE', 'Customer sign-off release is unavailable.', { slug });
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['signoff_id', 'expected_plan_hash', 'summary'], slug);
        const signoff_id = requireKernelString(input.signoff_id, 'signoff_id', slug);
        const expected_plan_hash = requireKernelString(input.expected_plan_hash, 'expected_plan_hash', slug);
        const summary = requireKernelString(input.summary, 'summary', slug);
        if (signoff_id.length > 100 || !/^[a-f0-9]{64}$/.test(expected_plan_hash) || summary.length > 10_000) {
          throw new IngredientError('BAD_INPUT', 'Customer sign-off release input is invalid.', { slug });
        }
        return dispatchers.quoteSignoffRelease({ signoff_id, expected_plan_hash, summary });
      }
      case 'kitchen-draft-import':
        if (!dispatchers.kitchenDraftImport) throw new IngredientError('SERVER_NOT_REACHABLE', 'Kitchen draft imports are unavailable.', { slug });
        return dispatchers.kitchenDraftImport(call.input, call.stepMeta);
      case 'kitchen-draft-from-job':
        if (!dispatchers.kitchenDraftFromJob) throw new IngredientError('SERVER_NOT_REACHABLE', 'Making a recipe from a job is unavailable.', { slug });
        return dispatchers.kitchenDraftFromJob(call.input, call.stepMeta);
      case 'kitchen-draft-list':
      case 'kitchen-draft-get':
      case 'kitchen-draft-update': {
        if (!dispatchers.kitchenDraft) throw new IngredientError('SERVER_NOT_REACHABLE', 'Kitchen draft access is unavailable.', { slug });
        const method = slug === 'kitchen-draft-list' ? 'list' : slug === 'kitchen-draft-get' ? 'get' : 'update';
        return dispatchers.kitchenDraft(method, call.input, call.stepMeta);
      }
      case 'mail-draft-create':
      case 'mail-draft-read':
      case 'mail-draft-update':
      case 'mail-draft-delete': {
        if (!dispatchers.mailDraft) throw new IngredientError('SERVER_NOT_REACHABLE', 'Saved drafts are unavailable.', { slug });
        const action = stripCorePrefix(slug).slice('mail-draft-'.length);
        const method = action === 'read' ? 'get' : action as 'create' | 'update' | 'delete';
        if (method === 'update' && call.stepMeta?.keep_draft_fields) {
          const fields = call.stepMeta.keep_draft_fields;
          const { keep, content } = call.input;
          if (!content || typeof content !== 'object' || !Array.isArray(keep)
            || keep.length !== fields.length || fields.some((key, index) => keep[index] !== key)) {
            throw new IngredientError('BAD_INPUT', 'The draft fields changed after review.', { slug });
          }
          if (!dispatchers.draftForChange) throw new IngredientError('SERVER_NOT_REACHABLE', 'Saved drafts are unavailable.', { slug });
          const request = dispatchers.draftForChange(call.input, call.stepMeta);
          const saved = await dispatchers.mailDraft('update', request, call.stepMeta);
          if (!('content' in saved)) return saved;
          // Changing a draft does not grant permission to read it. Echo only fields the recipe supplied.
          const supplied = Object.entries(saved.content).filter(([key]) => Object.hasOwn(content, key));
          return { ...saved, content: Object.fromEntries(supplied), kept: keep };
        }
        const parse = { create: parseMailDraftCreate, get: parseMailDraftGet, update: parseMailDraftUpdate, delete: parseMailDraftDelete }[method];
        return dispatchers.mailDraft(method, parse(call.input), call.stepMeta);
      }
      case 'mail-draft-save-to-mailbox': {
        if (!dispatchers.mailDraftSaveToMailbox) {
          throw new IngredientError('SERVER_NOT_REACHABLE',
            'Exporting a saved draft to the mailbox is unavailable.', { slug });
        }
        const input = call.input as { draft_id?: unknown } | null;
        if (!input || typeof input.draft_id !== 'string' || input.draft_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-draft-save-to-mailbox: draft_id is required', { slug });
        }
        return dispatchers.mailDraftSaveToMailbox({ draft_id: input.draft_id }, call.stepMeta);
      }
      case 'preapproval-request': {
        if (!dispatchers.preapprovalRequest) {
          throw new IngredientError('SERVER_NOT_REACHABLE',
            'Pre-approval is unavailable on this server.', { slug });
        }
        const request = parsePreparePreapproval(call.input);
        return dispatchers.preapprovalRequest(request, call.stepMeta);
      }
      case 'peer-ask': {
        // D-234 § 234.4 — ⛔⛔ THIS OP IS IDEMPOTENT-WITH-MEMORY, AND THAT IS THE
        // WHOLE RESUME DESIGN. `execute.ts` documents that the gated step RE-RUNS
        // on resume. So: an answer already recorded ⇒ return it as this step's
        // result; no answer ⇒ raise the pause signal. The engine needs no
        // answer-injection path and the checkpoint carries no answer slot —
        // exactly how § 234.1's ceiling re-runs and finds its recorded decision.
        if (!dispatchers.peerAsk) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `peer-ask unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        // ⚠ `stepMeta` CARRIES THE RUN IDENTITY the conversation ref is derived
        // from. It is present only on the engine's path
        // (`createIngredientExecutor`); a hand-built `ResolvedCall` has none, and
        // the dispatcher must refuse rather than mint a ref it cannot reproduce.
        return dispatchers.peerAsk(
          call.input as Record<string, unknown>,
          call.stepMeta,
        );
      }
      case 'shared-write': {
        if (!dispatchers.write) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-write unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { key, value, ttl } = call.input as { key: string; value: unknown; ttl?: number };
        return dispatchers.write({ key, value, ttl });
      }
      case 'shared-compare-and-set': {
        if (!dispatchers.compareAndSet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-compare-and-set unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { key, expected_revision: givenRevision, value } = call.input as {
          key: unknown;
          expected_revision?: number | null;
          value: unknown;
        };
        // `null` means create-if-absent, the manifest's documented default. Dispatch
        // drops the manifest's placeholder null, so an omitted revision gets it here.
        const expected_revision = givenRevision === undefined ? null : givenRevision;
        if (typeof key !== 'string' || key.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `shared-compare-and-set: key is required`,
            { slug },
          );
        }
        if (
          expected_revision !== null
          && (!Number.isSafeInteger(expected_revision) || expected_revision < 0)
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            `shared-compare-and-set: expected_revision must be null or a non-negative safe integer`,
            { slug, expected_revision },
          );
        }
        return dispatchers.compareAndSet({
          key,
          expected_revision,
          value,
        });
      }
      case 'shared-patch': {
        if (!dispatchers.patch) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-patch unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { key, set, unset, match } = call.input as {
          key: unknown;
          set?: Record<string, unknown> | null;
          unset?: string[] | null;
          match?: Record<string, unknown> | null;
        };
        if (typeof key !== 'string' || key.length === 0) {
          throw new IngredientError('BAD_INPUT', `shared-patch: key is required`, { slug });
        }
        // A null part is an absent one, as with every optional kernel input.
        return dispatchers.patch({
          key,
          ...(set != null ? { set } : {}),
          ...(unset != null ? { unset } : {}),
          ...(match != null ? { match } : {}),
        });
      }
      case 'exchange-status': {
        // D-232 § 23 — `output.exchange` hands the caller a ref; this is what
        // makes that ref answerable from RECIPE-LAND. `listByExchangeRef` was
        // wired only to the AI door, so a model could ask and the recipe that
        // started the exchange could not.
        if (!dispatchers.exchangeStatus) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `exchange-status unavailable — the answer lives in the server's audit trail`,
            { slug },
          );
        }
        const { exchange_ref, callback_op } = call.input as {
          exchange_ref: unknown; callback_op: unknown;
        };
        if (typeof exchange_ref !== 'string' || exchange_ref.length === 0) {
          throw new IngredientError('BAD_INPUT', `exchange-status: exchange_ref is required`, { slug });
        }
        return await dispatchers.exchangeStatus({
          exchange_ref,
          ...(typeof callback_op === 'string' && callback_op.length > 0
            ? { callback_op }
            : {}),
        });
      }
      case 'shared-read': {
        if (!dispatchers.read) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-read unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { key } = call.input as { key: unknown };
        if (typeof key !== 'string' || key.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `shared-read: key is required`,
            { slug },
          );
        }
        const out = await dispatchers.read({ key });
        return out;
      }
      case 'shared-list': {
        if (!dispatchers.list) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-list unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { prefix } = call.input as { prefix: string };
        const out = await dispatchers.list({ prefix });
        // D-119 Phase 12 — shared entries carry their `key` as `_id`.
        return {
          entries: stampMany(out.entries, 'shared', (e) => e.key),
        };
      }
      case 'shared-search': {
        if (!dispatchers.search) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-search unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { scope, query } = call.input as { scope: string; query: string };
        const out = await dispatchers.search({ scope, query });
        return {
          matches: stampMany(out.matches, 'shared', (m) => m.key),
        };
      }
      case 'shared-delete': {
        if (!dispatchers.delete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-delete unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { key } = call.input as { key: string };
        return dispatchers.delete({ key });
      }
      case 'shared-delete-prefix': {
        if (!dispatchers.deletePrefix) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `shared-delete-prefix unavailable — no paired server or kernel dispatcher`,
            { slug },
          );
        }
        const { prefix } = call.input as { prefix: string };
        return dispatchers.deletePrefix({ prefix });
      }

      case 'form-response-list': {
        if (!dispatchers.formResponseList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'form-response-list unavailable — no paired server or form-response dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['endpoint_id', 'form_definition_id', 'lifecycle_states', 'before', 'limit'],
          slug,
        );
        const badListInput = (message: string): never => {
          throw new IngredientError('BAD_INPUT', `form-response-list: ${message}`, { slug });
        };
        // Ingredient dispatch merges manifest defaults first. Optional fields
        // therefore arrive as null, not undefined; normalize those defaults to
        // absence before validating explicit values.
        const limit = input.limit == null ? 100 : input.limit;
        if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 499) {
          badListInput('limit must be an integer between 1 and 499');
        }
        for (const key of ['endpoint_id', 'form_definition_id'] as const) {
          const value = input[key];
          if (
            value !== undefined
            && value !== null
            && (typeof value !== 'string' || value.trim().length === 0)
          ) {
            badListInput(`${key} must be a non-empty string when supplied`);
          }
        }
        if (input.lifecycle_states !== undefined && input.lifecycle_states !== null) {
          if (
            !Array.isArray(input.lifecycle_states)
            || input.lifecycle_states.length === 0
            || input.lifecycle_states.some(
              (state) => !FORM_RESPONSE_LIFECYCLE_STATE_SET.has(
                state as FormResponseLifecycleState,
              ),
            )
          ) {
            badListInput(
              `lifecycle_states must be a non-empty array of: ${FORM_RESPONSE_LIFECYCLE_STATES.join(', ')}`,
            );
          }
        }
        if (input.before !== undefined && input.before !== null) {
          const before = input.before as Record<string, unknown> | null;
          if (
            before === null
            || typeof before !== 'object'
            || Array.isArray(before)
            || !Number.isSafeInteger(before.accepted_at)
            || (before.accepted_at as number) < 0
            || typeof before.submission_id !== 'string'
            || before.submission_id.trim().length === 0
          ) {
            badListInput('before must contain a non-negative accepted_at and submission_id');
          }
        }
        return dispatchers.formResponseList({
          limit: limit as number,
          ...(typeof input.endpoint_id === 'string' ? { endpoint_id: input.endpoint_id } : {}),
          ...(typeof input.form_definition_id === 'string'
            ? { form_definition_id: input.form_definition_id }
            : {}),
          ...(Array.isArray(input.lifecycle_states)
            ? { lifecycle_states: input.lifecycle_states as FormResponseListQuery['lifecycle_states'] }
            : {}),
          ...(input.before !== undefined && input.before !== null
            ? { before: input.before as FormResponseListCursor }
            : {}),
        });
      }

      case 'form-response-get': {
        if (!dispatchers.formResponseGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `form-response-get unavailable — no paired server or form-response dispatcher`,
            { slug },
          );
        }
        const input = call.input as { submission_id?: unknown };
        if (
          typeof input.submission_id !== 'string'
          || input.submission_id.trim().length === 0
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'form-response-get: submission_id is required',
            { slug },
          );
        }
        return dispatchers.formResponseGet({ submission_id: input.submission_id });
      }

      case 'form-response-set-state': {
        if (!dispatchers.formResponseSetState) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `form-response-set-state unavailable — no paired server or form-response dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          submission_id?: unknown;
          lifecycle_state?: unknown;
        };
        if (
          typeof input.submission_id !== 'string'
          || input.submission_id.trim().length === 0
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'form-response-set-state: submission_id is required',
            { slug },
          );
        }
        // Build the message from the contract const, never a copied literal —
        // an agent that supplies a bad value reads back the ACTUAL accepted
        // set, and the message cannot drift from the vocabulary it guards.
        if (
          typeof input.lifecycle_state !== 'string'
          || !FORM_RESPONSE_LIFECYCLE_STATE_SET.has(
            input.lifecycle_state as FormResponseLifecycleState,
          )
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'form-response-set-state: lifecycle_state must be one of: '
              + FORM_RESPONSE_LIFECYCLE_STATES.join(', '),
            { slug },
          );
        }
        return dispatchers.formResponseSetState({
          submission_id: input.submission_id,
          lifecycle_state: input.lifecycle_state as FormResponseLifecycleState,
        });
      }

      case 'webhook-event-get': {
        if (!dispatchers.webhookEventGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'webhook-event-get unavailable — no paired server or scoped event dispatcher',
            { slug },
          );
        }
        const input = call.input as { event_ref?: unknown };
        if (typeof input.event_ref !== 'string' || input.event_ref.trim().length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'webhook-event-get: event_ref is required',
            { slug },
          );
        }
        return dispatchers.webhookEventGet({ event_ref: input.event_ref }, webhookRun(call));
      }

      case 'webhook-conversation-track': {
        if (!dispatchers.webhookConversationTrack) {
          throw new IngredientError('SERVER_NOT_REACHABLE', 'GitHub conversation tracking is unavailable.', { slug });
        }
        const authority = webhookRun(call);
        const source = call.stepMeta?.execution_source;
        if (source?.channel !== 'webhook' || source.actor !== 'anonymous'
          || typeof source.contract_id !== 'string' || !source.contract_id.trim()) {
          throw new IngredientError('WEBHOOK_EVENT_NOT_AUTHORIZED', 'Only a bound webhook can track a conversation.', { slug });
        }
        assertOnlyKernelInputFields(call.input, ['event_ref', 'project'], slug);
        const event_ref = requireKernelString(call.input.event_ref, 'event_ref', slug);
        const project = requireKernelString(call.input.project, 'project', slug);
        if (githubDiscussionProject(project) !== project.toLowerCase()) {
          throw new IngredientError('BAD_INPUT', 'Enter the GitHub repository as owner/name.', { slug });
        }
        const result = await dispatchers.webhookConversationTrack({ event_ref, project }, authority);
        // A step can choose its own output mapping. Never give it the event or the review.
        return { accepted: result.accepted === true };
      }

      // Phase D — warehouse readers. Platform is derived from the
      // slug prefix so the dispatcher sees a uniform surface.
      case 'file-list':
      case 'email-list': {
        if (!dispatchers.collectionList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${slug} unavailable — no paired server or collection dispatcher`,
            { slug },
          );
        }
        const platform = platformForSlug(slug);
        const input = call.input as {
          slug: string;
          filters?: Record<string, unknown>;
          since?: number;
          until?: number;
          limit?: number;
          metadata_only?: boolean;
        };
        if (input.metadata_only !== undefined && typeof input.metadata_only !== 'boolean') {
          throw new IngredientError(
            'BAD_INPUT',
            `${slug}: metadata_only must be a boolean when provided`,
            { slug },
          );
        }
        const { metadata_only: metadataOnly, ...listInput } = input;
        const out = await dispatchers.collectionList({ platform, ...listInput });
        const records = slug === 'email-list' && metadataOnly === true
          ? out.records.map(collectionRecordMetadataOnly)
          : out.records;
        // D-119 Phase 12 — stamp `_id` (= record_id) + `_collection` on
        // every returned record so recipes can `foreach` and reference
        // `{{item._id}}` / `{{item._collection}}` uniformly.
        //
        // D-236 — carry `source_freshness` out alongside the records, so
        // `{{step.<id>.source_freshness.age_ms}}` is reachable from the SAME
        // step that read the data. Spread-when-present: a dispatcher that
        // doesn't supply it leaves the key absent rather than null, so a
        // recipe's `is_null` check reads "no verdict available" identically
        // either way.
        return {
          records: stampMany(
            records,
            collectionForKernelPlatform(platform),
            (r) => r.record_id,
          ),
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }
      case 'file-get':
      case 'email-get': {
        if (!dispatchers.collectionGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${slug} unavailable — no paired server or collection dispatcher`,
            { slug },
          );
        }
        const platform = platformForSlug(slug);
        const input = call.input as { slug: string; record_id: string };
        const out = await dispatchers.collectionGet({ platform, ...input });
        // D-236 — a `null` record is an absence too, and carries the same
        // ambiguity as an empty list: unknown id, or not yet synced.
        return {
          record: out.record
            ? stampOne(
                out.record,
                collectionForKernelPlatform(platform),
                out.record.record_id,
              )
            : null,
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }
      case 'email-search': {
        if (!dispatchers.collectionSearch) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `email-search unavailable — no paired server or collection dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          slug: string;
          query: string;
          limit?: number;
        };
        const out = await dispatchers.collectionSearch({ platform: 'mail', ...input });
        // D-236 — zero matches is an absence; same ambiguity.
        return {
          matches: stampMany(out.matches, 'mail', (m) => m.record_id),
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }

      // Phase 7 (D-110) — file mutation ingredients.
      case 'file-read': {
        if (!dispatchers.fileRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-read unavailable — no paired server or file dispatcher`,
            { slug },
          );
        }
        const input = call.input as { slug: string; path: string };
        return dispatchers.fileRead(input);
      }
      case 'data-file-read': {
        if (!dispatchers.dataFileRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `data-file-read unavailable — no paired server or file content dispatcher`,
            { slug },
          );
        }
        const input = call.input as { record_id?: unknown; metadata_only?: unknown };
        if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'data-file-read: record_id is required', { slug });
        }
        // The installed manifest supplies null for this optional selector.
        if (input.metadata_only !== undefined && input.metadata_only !== null && typeof input.metadata_only !== 'boolean') {
          throw new IngredientError(
            'BAD_INPUT',
            'data-file-read: metadata_only must be boolean when present',
            { slug },
          );
        }
        const result = await dispatchers.dataFileRead({ record_id: input.record_id });
        if (input.metadata_only !== true) return result;
        return {
          record_id: result.record_id,
          mime_type: result.mime_type,
          filename: result.filename,
          size_bytes: result.size_bytes,
          blob_hash: result.blob_hash,
        };
      }
      case 'file-persist': {
        // D-185 Slice 4 — the explicit temp→cas keep step. Accepts ONLY a `temp`
        // file_ref (a cas ref is already durable). `run_id` confines the read to
        // the producing run's scratch root (the only authorization on a temp ref
        // — the producing op was already gated, §3.2), so it is REQUIRED.
        if (!dispatchers.filePersist) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-persist unavailable — no paired server or file ingest dispatcher`,
            { slug },
          );
        }
        const input = call.input as { ref?: unknown };
        if (!isTempFileRef(input.ref)) {
          throw new IngredientError(
            'BAD_INPUT',
            "file-persist: 'ref' must be a temp file_ref (a cas ref is already durable)",
            { slug },
          );
        }
        const run_id = call.stepMeta?.run_id;
        if (typeof run_id !== 'string' || run_id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-persist: requires a run scope (no run_id on the step)',
            { slug },
          );
        }
        return dispatchers.filePersist({
          ref: input.ref,
          run_id,
          ...(call.stepMeta?.step_id ? { step_id: call.stepMeta.step_id } : {}),
        });
      }
      case 'file-read-temp': {
        // D-274 — the read sibling of `file-persist`, with the same two guards
        // for the same reason: a temp ref only, and a run scope, because the
        // run scope IS the authorization on a temp backing.
        if (!dispatchers.fileReadTemp) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-read-temp unavailable — no paired server or file dispatcher',
            { slug },
          );
        }
        const input = call.input as { ref?: unknown };
        if (!isTempFileRef(input.ref)) {
          throw new IngredientError(
            'BAD_INPUT',
            "file-read-temp: 'ref' must be a temp file_ref (read a durable record with data-file-read)",
            { slug },
          );
        }
        const run_id = call.stepMeta?.run_id;
        if (typeof run_id !== 'string' || run_id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-read-temp: requires a run scope (no run_id on the step)',
            { slug },
          );
        }
        return dispatchers.fileReadTemp({ ref: input.ref, run_id });
      }
      case 'http-get':
      case 'http-read':
      case 'http-download': {
        // D-345 — the server's own fetch; its handlers check the address and say what is wrong with it.
        const input = call.input !== null && typeof call.input === 'object' && !Array.isArray(call.input)
          ? call.input as Record<string, unknown> : {};
        if (slug === 'http-download') {
          if (!dispatchers.httpDownload) throw new IngredientError('SERVER_NOT_REACHABLE', 'Downloading a web address requires a paired server', { slug });
          return dispatchers.httpDownload(input, {
            ...(call.stepMeta?.run_id ? { run_id: call.stepMeta.run_id } : {}),
            ...(call.stepMeta?.step_id ? { step_id: call.stepMeta.step_id } : {}),
          });
        }
        const fetchOne = slug === 'http-get' ? dispatchers.httpGet : dispatchers.httpRead;
        if (!fetchOne) throw new IngredientError('SERVER_NOT_REACHABLE', 'Fetching a web address requires a paired server', { slug });
        return fetchOne(input);
      }
      case 'csv-inspect': {
        if (!dispatchers.csvInspect) throw new IngredientError('SERVER_NOT_REACHABLE', 'CSV inspection requires a paired server', { slug });
        let input: CsvInspectInput;
        try { input = parseCsvInspectInput(call.input); }
        catch (error) { throw new IngredientError('BAD_INPUT', (error as Error).message, { slug }); }
        return dispatchers.csvInspect(input);
      }
      case 'csv-transform': {
        if (!dispatchers.csvTransform) throw new IngredientError('SERVER_NOT_REACHABLE', 'CSV operations require a paired server', { slug });
        let input: CsvFileTransformInput;
        try { input = parseCsvFileTransformInput(call.input); }
        catch (error) { throw new IngredientError('BAD_INPUT', (error as Error).message, { slug }); }
        return dispatchers.csvTransform(input, {
          ...(call.stepMeta?.run_id ? { run_id: call.stepMeta.run_id } : {}),
          ...(call.stepMeta?.step_id ? { step_id: call.stepMeta.step_id } : {}),
        });
      }
      case 'csv-filter': {
        if (!dispatchers.csvFilter) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'csv-filter unavailable — no paired server or csv dispatcher',
            { slug },
          );
        }
        const input = call.input as {
          record_id?: unknown; column?: unknown; match?: unknown;
          mode?: unknown; ignore_case?: unknown; delimiter?: unknown;
        };
        // ⛔ EITHER address. The handler was widened to take `{slug, path}` and
        // this gate was not, so every named-file search failed BAD_INPUT before
        // reaching it — the recipe and the handler each read as correct, and
        // only the join was wrong.
        const csvAddressed = (typeof input.record_id === 'string' && input.record_id.length > 0)
          || (typeof (input as { slug?: unknown }).slug === 'string'
            && typeof (input as { path?: unknown }).path === 'string');
        if (!csvAddressed) {
          throw new IngredientError(
            'BAD_INPUT', "csv-filter: 'record_id', or 'slug' + 'path', is required", { slug },
          );
        }
        if (typeof input.column !== 'string' || input.column.length === 0) {
          throw new IngredientError('BAD_INPUT', "csv-filter: 'column' is required", { slug });
        }
        return dispatchers.csvFilter({
          ...(typeof input.record_id === 'string' ? { record_id: input.record_id } : {}),
          ...(typeof (input as { slug?: unknown }).slug === 'string'
            ? { slug: (input as { slug: string }).slug } : {}),
          ...(typeof (input as { path?: unknown }).path === 'string'
            ? { path: (input as { path: string }).path } : {}),
          column: input.column,
          match: typeof input.match === 'string' ? input.match : '',
          ...(input.mode === 'equal' || input.mode === 'contains' ? { mode: input.mode } : {}),
          ...(typeof input.ignore_case === 'boolean' ? { ignore_case: input.ignore_case } : {}),
          ...(typeof input.delimiter === 'string' ? { delimiter: input.delimiter } : {}),
          ...(call.stepMeta?.run_id ? { run_id: call.stepMeta.run_id } : {}),
          ...(call.stepMeta?.step_id ? { step_id: call.stepMeta.step_id } : {}),
        });
      }
      case 'csv-rows': {
        if (!dispatchers.csvRows) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'csv-rows unavailable — no paired server or csv dispatcher',
            { slug },
          );
        }
        const input = call.input as {
          record_id?: unknown; column?: unknown; match?: unknown; mode?: unknown;
          ignore_case?: unknown; delimiter?: unknown; limit?: unknown;
        };
        const csvAddressed = (typeof input.record_id === 'string' && input.record_id.length > 0)
          || (typeof (input as { slug?: unknown }).slug === 'string'
            && typeof (input as { path?: unknown }).path === 'string');
        if (!csvAddressed) {
          throw new IngredientError(
            'BAD_INPUT', "csv-rows: 'record_id', or 'slug' + 'path', is required", { slug },
          );
        }
        if (typeof input.column !== 'string' || input.column.length === 0) {
          throw new IngredientError('BAD_INPUT', "csv-rows: 'column' is required", { slug });
        }
        if (input.limit !== undefined && input.limit !== null && typeof input.limit !== 'number') {
          throw new IngredientError('BAD_INPUT', "csv-rows: 'limit' must be a number", { slug });
        }
        return dispatchers.csvRows({
          ...(typeof input.record_id === 'string' ? { record_id: input.record_id } : {}),
          ...(typeof (input as { slug?: unknown }).slug === 'string'
            ? { slug: (input as { slug: string }).slug } : {}),
          ...(typeof (input as { path?: unknown }).path === 'string'
            ? { path: (input as { path: string }).path } : {}),
          column: input.column,
          match: typeof input.match === 'string' ? input.match : '',
          ...(input.mode === 'equal' || input.mode === 'contains' ? { mode: input.mode } : {}),
          ...(typeof input.ignore_case === 'boolean' ? { ignore_case: input.ignore_case } : {}),
          ...(typeof input.delimiter === 'string' ? { delimiter: input.delimiter } : {}),
          ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
        });
      }
      case 'ics-read': {
        if (!dispatchers.icsRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'ics-read unavailable — no paired server or file reader',
            { slug },
          );
        }
        const input = call.input as { record_id?: unknown; addresses?: unknown };
        if (typeof input.record_id !== 'string' || input.record_id.trim().length === 0) {
          throw new IngredientError('BAD_INPUT', "ics-read: 'record_id' is required", { slug });
        }
        const addresses = Array.isArray(input.addresses)
          ? input.addresses.filter((a): a is string => typeof a === 'string')
          : typeof input.addresses === 'string' ? input.addresses : undefined;
        return dispatchers.icsRead({
          record_id: input.record_id,
          ...(addresses !== undefined ? { addresses } : {}),
        });
      }
      case 'file-put-ref': {
        if (!dispatchers.filePutRef) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-put-ref unavailable — no paired server or file writer',
            { slug },
          );
        }
        const input = call.input as {
          slug?: unknown; path?: unknown; ref?: unknown; mime?: unknown;
        };
        for (const key of ['slug', 'path'] as const) {
          const v = input[key];
          if (typeof v !== 'string' || v.length === 0) {
            throw new IngredientError('BAD_INPUT', `file-put-ref: '${key}' is required`, { slug });
          }
        }
        // ⛔ EITHER a CAS record-id string OR a temp ref OBJECT. A CLI op's
        // `shape: 'ref'` output defaults to `storage: 'temp'`, so demanding a
        // string here rejected the `to_csv → put-ref` path outright — the
        // handler was widened for two addresses while this gate stayed at one.
        const isTemp = isTempFileRef(input.ref);
        if (!isTemp && (typeof input.ref !== 'string' || input.ref.length === 0)) {
          throw new IngredientError('BAD_INPUT', "file-put-ref: 'ref' is required", { slug });
        }
        return dispatchers.filePutRef({
          slug: input.slug as string,
          path: input.path as string,
          ref: input.ref as never,
          ...(typeof input.mime === 'string' ? { mime: input.mime } : {}),
          ...(call.stepMeta?.run_id ? { run_id: call.stepMeta.run_id } : {}),
        });
      }
      case 'file-folders': {
        if (!dispatchers.fileFolders) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-folders unavailable — no paired server or file stack',
            { slug },
          );
        }
        return dispatchers.fileFolders();
      }
      case 'file-save-to-folder': {
        if (!dispatchers.fileSaveToFolder) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-save-to-folder unavailable — no paired server or file stack',
            { slug },
          );
        }
        const input = call.input as { file_id?: unknown; folder?: unknown; name?: unknown };
        for (const key of ['file_id', 'folder'] as const) {
          const v = input[key];
          if (typeof v !== 'string' || v.trim().length === 0) {
            throw new IngredientError('BAD_INPUT', `file-save-to-folder: '${key}' is required`, { slug });
          }
        }
        return dispatchers.fileSaveToFolder({
          file_id: input.file_id as string,
          folder: input.folder as string,
          ...(typeof input.name === 'string' && input.name.trim().length > 0 ? { name: input.name } : {}),
        });
      }
      case 'csv-stats': {
        if (!dispatchers.csvStats) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'csv-stats unavailable — no paired server or csv dispatcher',
            { slug },
          );
        }
        const input = call.input as { record_id?: unknown; delimiter?: unknown };
        if (!((typeof input.record_id === 'string' && input.record_id.length > 0)
          || (typeof (input as { slug?: unknown }).slug === 'string'
            && typeof (input as { path?: unknown }).path === 'string'))) {
          throw new IngredientError(
            'BAD_INPUT', "csv-stats: 'record_id', or 'slug' + 'path', is required", { slug },
          );
        }
        return dispatchers.csvStats({
          ...(typeof input.record_id === 'string' ? { record_id: input.record_id } : {}),
          ...(typeof (input as { slug?: unknown }).slug === 'string'
            ? { slug: (input as { slug: string }).slug } : {}),
          ...(typeof (input as { path?: unknown }).path === 'string'
            ? { path: (input as { path: string }).path } : {}),
          ...(typeof input.delimiter === 'string' ? { delimiter: input.delimiter } : {}),
        });
      }
      case 'csv-columns': {
        if (!dispatchers.csvColumns) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'csv-columns unavailable — no paired server or csv dispatcher',
            { slug },
          );
        }
        const input = call.input as { record_id?: unknown; delimiter?: unknown };
        if (!((typeof input.record_id === 'string' && input.record_id.length > 0)
          || (typeof (input as { slug?: unknown }).slug === 'string'
            && typeof (input as { path?: unknown }).path === 'string'))) {
          throw new IngredientError(
            'BAD_INPUT', "csv-columns: 'record_id', or 'slug' + 'path', is required", { slug },
          );
        }
        return dispatchers.csvColumns({
          ...(typeof input.record_id === 'string' ? { record_id: input.record_id } : {}),
          ...(typeof (input as { slug?: unknown }).slug === 'string'
            ? { slug: (input as { slug: string }).slug } : {}),
          ...(typeof (input as { path?: unknown }).path === 'string'
            ? { path: (input as { path: string }).path } : {}),
          ...(typeof input.delimiter === 'string' ? { delimiter: input.delimiter } : {}),
        });
      }
      case 'file-render-markdown-template': {
        if (!dispatchers.markdownTemplateRender) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-render-markdown-template unavailable — no paired server renderer`,
            { slug },
          );
        }
        const input = call.input as {
          template_file_ref?: unknown;
          values?: unknown;
          strict?: unknown;
        };
        const unknownInputKey = Object.keys(call.input).find(
          (key) => !['template_file_ref', 'values', 'strict'].includes(key),
        );
        if (unknownInputKey !== undefined) {
          const unknownInputKeyPreview = JSON.stringify(unknownInputKey.slice(0, 128));
          throw new IngredientError(
            'BAD_INPUT',
            `file-render-markdown-template: unknown input ${unknownInputKeyPreview}`,
            { slug },
          );
        }
        if (
          typeof input.template_file_ref !== 'string'
          || input.template_file_ref.length === 0
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-render-markdown-template: template_file_ref is required',
            { slug },
          );
        }
        if (
          typeof input.values !== 'object'
          || input.values === null
          || Array.isArray(input.values)
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-render-markdown-template: values must be an object',
            { slug },
          );
        }
        if (input.strict !== true) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-render-markdown-template: strict must be true',
            { slug },
          );
        }
        const run_id = call.stepMeta?.run_id;
        if (typeof run_id !== 'string' || run_id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'file-render-markdown-template: requires a run scope (no run_id on the step)',
            { slug },
          );
        }
        return dispatchers.markdownTemplateRender({
          template_file_ref: input.template_file_ref,
          values: input.values as Record<string, unknown>,
          strict: true,
          run_id,
        });
      }
      // D-417 — the virus check a recipe asks for before it uses a file.
      case 'file-scan': {
        if (!dispatchers.fileScan) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-scan unavailable — no paired server or file-scan dispatcher',
            { slug },
          );
        }
        const { file_ids } = call.input as { file_ids?: unknown };
        // ⛔ A list that is not one is refused, never read as "no files": that would pass a check nothing was put to.
        if (!Array.isArray(file_ids) || file_ids.some((id) => typeof id !== 'string' || id.trim().length === 0)) {
          throw new IngredientError('BAD_INPUT', 'file-scan: file_ids must be a list of file ids', { slug });
        }
        return dispatchers.fileScan({ file_ids: (file_ids as string[]).map((id) => id.trim()) });
      }
      case 'file-set-scan-status': {
        // D-173 P5 (scan-gate part B) — the post-scan write-back. Patches a
        // data.file.received record's scan_status to the scanner verdict. The
        // reactive ClamAV pack recipe calls it after the local clamdscan;
        // MCP-reserved (author 'recued', not in MCP_EXPOSED_KERNEL_INGREDIENTS),
        // so an agent can never forge a `clean` verdict on a malicious upload.
        if (!dispatchers.fileSetScanStatus) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-set-scan-status unavailable — no paired server or file scan-status dispatcher`,
            { slug },
          );
        }
        const input = call.input as { record_id?: unknown; status?: unknown };
        if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'file-set-scan-status: record_id is required', { slug });
        }
        if (
          input.status !== 'pending'
          && input.status !== 'clean'
          && input.status !== 'flagged'
          && input.status !== 'unscanned'
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            "file-set-scan-status: status must be one of 'pending' | 'clean' | 'flagged' | 'unscanned'",
            { slug },
          );
        }
        return dispatchers.fileSetScanStatus(
          { record_id: input.record_id, status: input.status },
          call.stepMeta?.recipe_id !== undefined ? { recipe_id: call.stepMeta.recipe_id } : {},
        );
      }
      case RECEPTION_MATERIALIZE_SLUG: {
        // D-173 P1-dispatch — the LOCAL materialize of a reviewed reception
        // submission. The ingredient executor (`dispatch.ts`) re-routes a
        // reception catalog op's surface dispatch here on approve-resume; the
        // boot wiring binds the dispatcher to `runReceptionProjection`. This
        // path is NEVER reached for a fresh (un-approved) op — the catalog
        // gateway holds it at the gate first.
        if (!dispatchers.receptionMaterialize) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${RECEPTION_MATERIALIZE_SLUG} unavailable — no reception projection dispatcher wired`,
            { slug },
          );
        }
        const input = call.input as Partial<ReceptionMaterializeInput>;
        if (typeof input.top_tier_kind !== 'string' || input.top_tier_kind.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `${RECEPTION_MATERIALIZE_SLUG}: top_tier_kind is required`,
            { slug },
          );
        }
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `${RECEPTION_MATERIALIZE_SLUG}: id is required`,
            { slug },
          );
        }
        if (typeof input.title !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `${RECEPTION_MATERIALIZE_SLUG}: title is required`,
            { slug },
          );
        }
        return dispatchers.receptionMaterialize({
          top_tier_kind: input.top_tier_kind,
          id: input.id,
          title: input.title,
          ...(input.body !== undefined ? { body: input.body } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
          ...(input.source_id !== undefined ? { source_id: input.source_id } : {}),
          ...(input.contact_email !== undefined ? { contact_email: input.contact_email } : {}),
          ...(input.contact_name !== undefined ? { contact_name: input.contact_name } : {}),
          // The dispatcher reconstructs a clean projection object, so every
          // booking, notification and intake-calendar control must be relayed
          // explicitly here or the real catalog dispatch would drop it.
          ...(input.promised_for_at !== undefined
            ? { promised_for_at: input.promised_for_at }
            : {}),
          ...(input.reject_if_slot_past !== undefined
            ? { reject_if_slot_past: input.reject_if_slot_past }
            : {}),
          ...(input.start_at !== undefined ? { start_at: input.start_at } : {}),
          ...(input.notify_visitor !== undefined
            ? { notify_visitor: input.notify_visitor }
            : {}),
          ...(input.duration_minutes !== undefined
            ? { duration_minutes: input.duration_minutes }
            : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.booking_request_id !== undefined
            ? { booking_request_id: input.booking_request_id }
            : {}),
          ...(input.booking_binding !== undefined
            ? { booking_binding: input.booking_binding }
            : {}),
          ...(input.is_all_day !== undefined ? { is_all_day: input.is_all_day } : {}),
          ...(input.file_id !== undefined ? { file_id: input.file_id } : {}),
        });
      }
      case 'file-write': {
        if (!dispatchers.fileWrite) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-write unavailable — no paired server or file dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          slug: string;
          path: string;
          body_b64: string;
          mime?: string;
        };
        return dispatchers.fileWrite(input);
      }
      case 'file-delete': {
        if (!dispatchers.fileDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-delete unavailable — no paired server or file dispatcher`,
            { slug },
          );
        }
        const input = call.input as { slug: string; path: string };
        return dispatchers.fileDelete(input);
      }
      case 'file-move': {
        if (!dispatchers.fileMove) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-move unavailable — no paired server or file dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          from_slug: string;
          from_path: string;
          to_slug: string;
          to_path: string;
        };
        return dispatchers.fileMove(input);
      }
      case 'file-stat': {
        if (!dispatchers.fileStat) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `file-stat unavailable — no paired server or file dispatcher`,
            { slug },
          );
        }
        const input = call.input as { slug: string; path: string };
        return dispatchers.fileStat(input);
      }
      case 'file-describe': {
        if (!dispatchers.fileDescribe) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'file-describe unavailable — no paired server or file-describe dispatcher',
            { slug },
          );
        }
        const input = call.input as { file_id?: unknown; missing?: unknown };
        if (typeof input.file_id !== 'string' || input.file_id.trim().length === 0) {
          throw new IngredientError('BAD_INPUT', 'file-describe: file_id is required', { slug });
        }
        const refuseGone = refusesMissing(input.missing, slug);
        const file = await dispatchers.fileDescribe({ file_id: input.file_id.trim() });
        if (refuseGone && !file.found) throw goneFile(slug);
        return file;
      }

      // D-117 Phase 6 — calendar dispatcher slots. Reads hit the
      // server warehouse; writes go through the provider first and
      // only land in the warehouse on verified success.
      case 'calendar-list': {
        if (!dispatchers.calendarList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-list unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarList']>>[0];
        const out = await dispatchers.calendarList(input);
        // D-119 Phase 12 — `ical_uid` is the cross-provider stable id
        // for events (gcal source_id, microsoft graph eventId, caldav
        // UID all collapse to the iCalendar UID). Use it as `_id`.
        // D-236 — calendar rides its OWN dispatcher, so the verdict is carried
        // here explicitly rather than inherited from the collectionList path.
        return {
          records: stampMany(out.records, 'calendar', (r) => r.ical_uid),
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }
      case 'calendar-get': {
        if (!dispatchers.calendarGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-get unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarGet']>>[0];
        const out = await dispatchers.calendarGet(input);
        // The full canonical event carries both `source_id` (storage
        // key) and `ical_uid` (cross-provider id). Prefer `ical_uid`
        // for `_id` so refs stay portable across re-syncs from a
        // different provider; fall back to `source_id` if missing.
        const record = out.record;
        if (!record) {
          // ⛔ The null branch carries the verdict too. An unknown source_id and
          // a not-yet-synced event are the same observation here, and dropping
          // the verdict on exactly the absent case would remove it from the one
          // outcome that needs it most.
          return {
            record: null,
            ...(out.source_freshness !== undefined
              ? { source_freshness: out.source_freshness }
              : {}),
          };
        }
        const id =
          (typeof record.ical_uid === 'string' && record.ical_uid)
          || (typeof record.source_id === 'string' && record.source_id)
          || input.source_id;
        return {
          record: stampOne(record, 'calendar', id),
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }
      case 'calendar-search': {
        if (!dispatchers.calendarSearch) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-search unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarSearch']>>[0];
        const out = await dispatchers.calendarSearch(input);
        // D-236 — zero matches is an absence; same ambiguity.
        return {
          matches: stampMany(out.matches, 'calendar', (m) => m.ical_uid),
          ...(out.source_freshness !== undefined
            ? { source_freshness: out.source_freshness }
            : {}),
        };
      }
      case 'calendar-stat': {
        if (!dispatchers.calendarStat) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-stat unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarStat']>>[0];
        return dispatchers.calendarStat(input);
      }
      case 'calendar-create': {
        if (!dispatchers.calendarCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-create unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarCreate']>>[0];
        return dispatchers.calendarCreate(input);
      }
      case 'calendar-update': {
        if (!dispatchers.calendarUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-update unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarUpdate']>>[0];
        return dispatchers.calendarUpdate(input);
      }
      case 'calendar-delete': {
        if (!dispatchers.calendarDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-delete unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarDelete']>>[0];
        return dispatchers.calendarDelete(input);
      }
      case 'calendar-rsvp': {
        if (!dispatchers.calendarRsvp) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `calendar-rsvp unavailable — no paired server or calendar dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['calendarRsvp']>>[0];
        return dispatchers.calendarRsvp(input);
      }

      // D-115 Phase 6 — watcher ingredients. One kernel slot handles
      // every watcher slug; the handler inspects `input.slug` + `input.args`
      // to pick the concrete gate logic (time / time-relative / HTTP).
      // Absent handler surfaces as SERVER_NOT_REACHABLE so reactive recipes
      // fail cleanly in runtimes that haven't wired watcher dispatch yet.
      case 'time-watcher':
      case 'http-watcher':
      case 'time-relative-watcher': {
        if (!dispatchers.watcher) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${slug} unavailable — no watcher dispatcher wired`,
            { slug },
          );
        }
        const args = { ...(call.input as Record<string, unknown>) };
        // These watchers key PER-RECIPE state by recipe id. That identity is
        // engine-owned (and deliberately absent from the public manifests), so
        // inject the trusted step metadata here. Keep an explicit input value
        // only for direct-RPC callers that have no engine context; when
        // metadata is present it must win over authored input.
        //
        //   time-relative-watcher — its durable firing ledger.
        //   http-watcher          — the page it remembers (`once_per_change`).
        //
        // Added 2026-07-31 after a Codex review found the webhook watcher's
        // queue (retired 2026-10-05) could be named, read and EMPTIED by any
        // recipe that wrote another recipe's id.
        // ⚠ DERIVED from `RECIPE_KEYED_WATCHER_SLUGS`, never re-listed here — the
        // test-trigger rpc refuses the same set, and a hand-copied list is how
        // the two halves of one rule drift apart.
        if (
          RECIPE_KEYED_WATCHER_SLUGS.has(slug as KernelWatcherSlug)
          && typeof call.stepMeta?.recipe_id === 'string'
          && call.stepMeta.recipe_id.length > 0
        ) {
          args.recipe_id = call.stepMeta.recipe_id;
        }
        // The page watcher holds the page a fire reported until the run that
        // reported it settles (`once_per_change`), so the run is engine-owned
        // too: from the step's metadata, never from the recipe's own args.
        if (slug === 'http-watcher') {
          if (typeof call.stepMeta?.run_id === 'string' && call.stepMeta.run_id.length > 0) {
            args.run_id = call.stepMeta.run_id;
          } else {
            delete args.run_id;
          }
        }
        // `once_a_day` asks what ran that day for the dish whose timer is checking,
        // and two dishes of one recipe each have their own day: the scheduler names
        // it on the run's source, never the recipe in its args.
        if (slug === 'time-watcher') {
          const source = call.stepMeta?.execution_source;
          delete args.dish_id;
          if (source?.channel === 'reactive' && source.dish_id !== undefined) args.dish_id = source.dish_id;
        }
        return dispatchers.watcher({
          slug: slug as KernelWatcherSlug,
          args,
        });
      }

      // D-119 Phase 13 — annotation + link dispatcher slots. Each
      // slug maps to its own dispatcher slot; absent slot surfaces as
      // SERVER_NOT_REACHABLE because annotations + links live on the
      // server warehouse. Recipe-side input shapes accept canonical
      // refs (`{ ref: <canonical> }`) or explicit collection/id pairs;
      // we normalize before calling the dispatcher.
      case 'annotation-list': {
        if (!dispatchers.annotationList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `annotation-list unavailable — no paired server or annotation dispatcher`,
            { slug },
          );
        }
        return dispatchers.annotationList(call.input as AnnotationFilter);
      }
      case 'annotation-search': {
        if (!dispatchers.annotationSearch) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `annotation-search unavailable — no paired server or annotation dispatcher`,
            { slug },
          );
        }
        return dispatchers.annotationSearch(call.input as unknown as AnnotationSearchQuery);
      }
      case 'annotation-delete': {
        if (!dispatchers.annotationDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `annotation-delete unavailable — no paired server or annotation dispatcher`,
            { slug },
          );
        }
        // ⛔ A RECIPE DELETES ONLY THE ANNOTATIONS IT WROTE (owner decision,
        // 2026-09-23). Annotations are not one pool: housekeeping re-derives some
        // every cycle (`frequent_touch`, `runtime_risk`) and the server keeps
        // system state in others (saga and in-doubt markers), so deleting those
        // would be undone next cycle or break what wrote them. The author is
        // pinned to the ENGINE's identity for this run — the one every recipe
        // write is stamped with (`stampedRecipeId`) — over any
        // `authored_by_recipe_id` the step names. With no engine above there is
        // no identity to scope to, so nothing is deleted.
        const deleter = call.stepMeta?.recipe_id;
        if (typeof deleter !== 'string' || deleter.length === 0) {
          throw new IngredientError(
            'ANNOTATION_DELETE_NEEDS_RECIPE',
            'annotation-delete: only a recipe run may delete annotations, and only the ones it wrote',
            { slug },
          );
        }
        const filter = (call.input ?? {}) as AnnotationFilter;
        // The store refuses an empty filter so a slip cannot wipe the table.
        // Pinning the author would turn `{}` into "every annotation I wrote", so
        // the step's own filter is held to the same rule before the pin is added,
        // and so is a key the filter does not know or a field with no value.
        // The pin would otherwise make the store's own check pass on both. The
        // step's own `authored_by_recipe_id` is replaced by the pin, so it
        // narrows nothing.
        const problem = deleteFilterProblem(filter, ANNOTATION_FILTER_FIELDS, ['authored_by_recipe_id']);
        if (problem !== null) {
          throw new IngredientError('BAD_INPUT', `annotation-delete: ${problem}`, { slug });
        }
        return dispatchers.annotationDelete({ ...filter, authored_by_recipe_id: deleter });
      }
      case 'link-list': {
        if (!dispatchers.linkList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `link-list unavailable — no paired server or link dispatcher`,
            { slug },
          );
        }
        return dispatchers.linkList(call.input as LinkFilter);
      }
      case 'link-delete': {
        if (!dispatchers.linkDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `link-delete unavailable — no paired server or link dispatcher`,
            { slug },
          );
        }
        // Links are NOT scoped to their author, on purpose (owner decision,
        // 2026-09-23) — the opposite of `annotation-delete` above, for the
        // reason that rule is conditioned on. Only recipes and the owner write
        // typed links and nothing regenerates them (`link-discovery` reads the
        // separate provenance table and writes ANNOTATIONS), so there is no
        // derived row a recipe could wrongly remove. The store refuses a filter
        // that would widen too, and so does this, with the step's slug in the
        // message.
        {
          const problem = deleteFilterProblem((call.input ?? {}) as LinkFilter, LINK_FILTER_FIELDS);
          if (problem !== null) {
            throw new IngredientError('BAD_INPUT', `link-delete: ${problem}`, { slug });
          }
        }
        return dispatchers.linkDelete(call.input as LinkFilter);
      }

      // D-122 Phase 2 — graph-builder ingredients. The five new slugs
      // share an input-normalization concern: combined-string refs
      // (`<collection>:<id>`) and confidence/evidence pass-through.
      // The adapter shoulders the parsing so server-side dispatchers
      // see clean canonical-field shapes; recipes get a friendlier
      // surface (`source: "data.mail:msg-abc"` reads better than
      // `source_collection: "data.mail", source_id: "msg-abc"` when
      // every recipe interpolates the same `{{item._id}}` shape).

      case 'contact-upsert': {
        if (!dispatchers.contactUpsert) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `contact-upsert unavailable — no paired server or contact dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          email: unknown;
          display_name?: unknown;
          last_interaction?: unknown;
          first_seen?: unknown;
        };
        if (typeof input.email !== 'string' || input.email.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `contact-upsert: email is required`,
            { slug },
          );
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['contactUpsert']>>[0] = {
          email: input.email,
        };
        if (typeof input.display_name === 'string') dispatchInput.display_name = input.display_name;
        if (typeof input.last_interaction === 'number') dispatchInput.last_interaction = input.last_interaction;
        if (typeof input.first_seen === 'number') dispatchInput.first_seen = input.first_seen;
        // D-161 P2 — forward the engine-supplied run actor + contract_id so
        // the dispatcher stamps the contact row's origin from the run's
        // ExecutionSource (an MCP recipe → contracted_user), not the direct
        // rpc's user_self (I-6 / A.5). Mirrors enrichment-upsert.
        if (call.stepMeta?.actor) {
          dispatchInput.origin_actor = call.stepMeta.actor;
        }
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        const out = await dispatchers.contactUpsert(dispatchInput);
        // ContactRecord already carries `_id` (= canonical email) +
        // `_collection` from the server-side store, but stamp here too
        // so a dispatcher returning the raw-row shape still surfaces
        // canonically. `stampOne` is idempotent so this is a no-op for
        // already-stamped records.
        return {
          contact: stampOne(
            out.contact as unknown as Record<string, unknown>,
            'contact',
            (out.contact as { email?: string }).email
              ?? (out.contact as { _id?: string })._id
              ?? input.email,
          ),
        };
      }

      case 'contact-resolve': {
        if (!dispatchers.contactResolve) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `contact-resolve unavailable — no paired server or contact dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          email?: unknown;
          phone?: unknown;
          alias?: unknown;
          platform_id?: unknown;
        };
        // The handler owns the exactly-one-identifier rule (zero or >1
        // provided → bad_request) and the per-kind inner validation
        // (platform support, non-empty id). The adapter only forwards a
        // string identifier when it is non-empty after trimming — the
        // manifest defaults each optional field to "" (so the validator
        // treats them as optional, not required), and a whitespace-only
        // value is not a real identifier. Dropping empties here keeps the
        // dispatch clean; it does NOT substitute for the recipe's own
        // skip-on-empty guard (a step that forwards zero identifiers
        // still hits the handler's bad_request — callers must guard).
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['contactResolve']>>[0] = {};
        if (typeof input.email === 'string' && input.email.trim().length > 0) {
          dispatchInput.email = input.email;
        }
        if (typeof input.phone === 'string' && input.phone.trim().length > 0) {
          dispatchInput.phone = input.phone;
        }
        if (typeof input.alias === 'string' && input.alias.trim().length > 0) {
          dispatchInput.alias = input.alias;
        }
        if (input.platform_id != null && typeof input.platform_id === 'object') {
          dispatchInput.platform_id = input.platform_id as {
            platform: ContactAliasPlatform;
            id: string;
          };
        }
        // Verbatim pass-through — resolve returns a result object (ids +
        // confidence), not a warehouse record, so no `stampOne`. The
        // nested `contact` (when present) is already canonically stamped
        // by the server-side ContactStore.
        return dispatchers.contactResolve(dispatchInput);
      }

      case 'contact-business-context': {
        if (!dispatchers.contactBusinessContext) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `contact-business-context unavailable — no paired server or contact dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          email?: unknown;
          as_of?: unknown;
          known_before_at?: unknown;
        };
        const email = typeof input.email === 'string'
          ? canonicalizeEmail(input.email)
          : '';
        if (email.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'contact-business-context: email must be a valid email address',
            { slug },
          );
        }
        if (typeof input.as_of !== 'number'
            || !Number.isFinite(input.as_of)
            || input.as_of < 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'contact-business-context: as_of must be a non-negative finite number',
            { slug },
          );
        }
        if (typeof input.known_before_at !== 'number'
            || !Number.isFinite(input.known_before_at)
            || input.known_before_at < 0
            || input.known_before_at > input.as_of) {
          throw new IngredientError(
            'BAD_INPUT',
            'contact-business-context: known_before_at must be a non-negative finite number no later than as_of',
            { slug },
          );
        }
        return dispatchers.contactBusinessContext({
          email,
          as_of: input.as_of,
          known_before_at: input.known_before_at,
        });
      }

      case 'mail-thread-reader': {
        if (!dispatchers.mailThreadRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-thread-reader unavailable — no paired server or mail thread dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          slug?: unknown;
          thread_id?: unknown;
          max_messages?: unknown;
        };
        if (typeof input.slug !== 'string' || input.slug.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `mail-thread-reader: slug is required`,
            { slug },
          );
        }
        if (typeof input.thread_id !== 'string' || input.thread_id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `mail-thread-reader: thread_id is required`,
            { slug },
          );
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['mailThreadRead']>>[0] = {
          slug: input.slug,
          thread_id: input.thread_id,
        };
        if (typeof input.max_messages === 'number' && input.max_messages > 0) {
          dispatchInput.max_messages = input.max_messages;
        }
        const out = await dispatchers.mailThreadRead(dispatchInput);
        // Stamp messages canonically — same path as `email-list` so
        // recipes can `foreach` over `step.thread.messages` and reach
        // `{{item._id}}` consistently.
        return {
          messages: stampMany(out.messages, 'mail', (m) => m.record_id),
          message_count: out.message_count,
          first_at: out.first_at,
          last_at: out.last_at,
        };
      }

      case 'link-create': {
        if (!dispatchers.linkCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `link-create unavailable — no paired server or link-create dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          source?: unknown;
          target?: unknown;
          kind?: unknown;
          confidence?: unknown;
          evidence?: unknown;
          authored_by_recipe_id?: unknown;
          event_at?: unknown;
        };
        const from = parseEntityRef(input.source, 'source', 'link-create');
        const to = parseEntityRef(input.target, 'target', 'link-create');
        if (typeof input.kind !== 'string' || input.kind.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `link-create: kind is required`,
            { slug },
          );
        }
        // Guards the EFFECTIVE value: engine-stamped when a recipe is above us,
        // caller-supplied for a direct-rpc caller. Checking `input` here after
        // stamping below would reject exactly the runs the stamp exists to serve.
        const linkAuthor = stampedRecipeId(call, input.authored_by_recipe_id);
        if (typeof linkAuthor !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `link-create: authored_by_recipe_id is required`,
            { slug },
          );
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['linkCreate']>>[0] = {
          from_collection: from.collection,
          from_id: from.id,
          to_collection: to.collection,
          to_id: to.id,
          role: input.kind,
          authored_by_recipe_id: linkAuthor,
        };
        if (typeof input.confidence === 'number' && Number.isFinite(input.confidence)) {
          dispatchInput.confidence = input.confidence;
        }
        if (typeof input.evidence === 'string' && input.evidence.length > 0) {
          dispatchInput.evidence = input.evidence;
        }
        if (typeof input.event_at === 'number') {
          dispatchInput.event_at = input.event_at;
        }
        // D-161 P2 — forward the engine-supplied run actor + contract_id
        // so the dispatcher stamps `origin_actor` on the written link row,
        // propagated from the run's `ExecutionSource` (I-6). Mirrors the
        // `enrichment-upsert` forward. Direct callers (no engine context)
        // leave `call.stepMeta` undefined and the store defaults to
        // `'system'`.
        if (call.stepMeta?.actor) {
          dispatchInput.origin_actor = call.stepMeta.actor;
        }
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        return dispatchers.linkCreate(dispatchInput);
      }

      case 'annotation-create': {
        if (!dispatchers.annotationCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `annotation-create unavailable — no paired server or annotation-create dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          target?: unknown;
          key?: unknown;
          value?: unknown;
          confidence?: unknown;
          authored_by_recipe_id?: unknown;
          source_record_hash?: unknown;
          model_used?: unknown;
          event_at?: unknown;
        };
        const target = parseEntityRef(input.target, 'target', 'annotation-create');
        if (typeof input.key !== 'string' || input.key.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `annotation-create: key is required`,
            { slug },
          );
        }
        // Guards the EFFECTIVE value: engine-stamped when a recipe is above us,
        // caller-supplied for a direct-rpc caller. Checking `input` here after
        // stamping below would reject exactly the runs the stamp exists to serve.
        const annotationAuthor = stampedRecipeId(call, input.authored_by_recipe_id);
        if (typeof annotationAuthor !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `annotation-create: authored_by_recipe_id is required`,
            { slug },
          );
        }
        // `source_record_hash` is the author's: only the recipe knows which
        // record's content the annotation was derived from. `recipe_hash` was
        // RETIRED (D-120) — see the annotation-store migration for why.
        if (typeof input.source_record_hash !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `annotation-create: source_record_hash is required`,
            { slug },
          );
        }
        // Fold confidence into value when supplied so the per-record
        // ref read (`{{data.<col>.<id>.annotations.<key>}}`) returns the
        // grade alongside the data. Recipes that don't pass confidence
        // get the raw `value` through unchanged.
        const value =
          typeof input.confidence === 'number' && Number.isFinite(input.confidence)
            ? { value: input.value, confidence: input.confidence }
            : input.value;
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['annotationCreate']>>[0] = {
          target_collection: target.collection,
          target_id: target.id,
          key: input.key,
          value,
          authored_by_recipe_id: annotationAuthor,
          source_record_hash: input.source_record_hash,
        };
        if (typeof input.model_used === 'string') {
          dispatchInput.model_used = input.model_used;
        }
        if (typeof input.event_at === 'number') {
          dispatchInput.event_at = input.event_at;
        }
        // D-161 P2 — forward the engine-supplied run actor + contract_id
        // (mirrors `link-create` / `enrichment-upsert`). An MCP-run
        // recipe's annotation thus carries `contracted_user`, not the
        // store's `'system'` default (I-6 / A.5).
        if (call.stepMeta?.actor) {
          dispatchInput.origin_actor = call.stepMeta.actor;
        }
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        return dispatchers.annotationCreate(dispatchInput);
      }

      case 'enrichment-upsert': {
        if (!dispatchers.enrichmentUpsert) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `enrichment-upsert unavailable — no paired server or enrichment dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          topic?: unknown;
          scope?: unknown;
          id?: unknown;
          value?: unknown;
          authored_by_recipe_id?: unknown;
          source_record_hash?: unknown;
          recipe_hash?: unknown;
          /** D-136 P2 — replaces legacy `model_used`. */
          ingredient_slug?: unknown;
          /** D-136 P2 — resolved provider model id (P3 retrofit). */
          model_id?: unknown;
          event_at?: unknown;
        };
        if (typeof input.topic !== 'string' || input.topic.length === 0) {
          throw new IngredientError('BAD_INPUT', 'enrichment-upsert: topic is required', { slug });
        }
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'enrichment-upsert: id is required', { slug });
        }
        // Guards the EFFECTIVE value — see the note on the `link-create` guard.
        const enrichmentAuthor = stampedRecipeId(call, input.authored_by_recipe_id);
        if (typeof enrichmentAuthor !== 'string' || enrichmentAuthor.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'enrichment-upsert: authored_by_recipe_id is required',
            { slug },
          );
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['enrichmentUpsert']>>[0] = {
          topic: input.topic,
          id: input.id,
          value: input.value,
          authored_by_recipe_id: enrichmentAuthor,
        };
        if (typeof input.scope === 'string' && isEnrichmentScope(input.scope)) {
          dispatchInput.scope = input.scope;
        }
        if (typeof input.source_record_hash === 'string') {
          dispatchInput.source_record_hash = input.source_record_hash;
        }
        if (typeof input.recipe_hash === 'string') {
          dispatchInput.recipe_hash = input.recipe_hash;
        }
        if (typeof input.ingredient_slug === 'string') {
          dispatchInput.ingredient_slug = input.ingredient_slug;
        }
        if (typeof input.model_id === 'string') {
          dispatchInput.model_id = input.model_id;
        }
        if (typeof input.event_at === 'number') {
          dispatchInput.event_at = input.event_at;
        }
        // D-161 P1 — forward the engine-supplied run actor + contract_id
        // so the dispatcher stamps the `origin_actor` provenance facet on
        // the written `data_enrichment` row, propagated from the run's
        // `ExecutionSource` (I-6). Mirrors the `enrichment-list`
        // trigger_source forward. Recipe-side direct callers (no engine
        // context) leave `call.stepMeta` undefined and the store defaults
        // origin to `'system'`.
        if (call.stepMeta?.actor) {
          dispatchInput.origin_actor = call.stepMeta.actor;
        }
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        return dispatchers.enrichmentUpsert(dispatchInput);
      }

      case 'enrichment-list': {
        if (!dispatchers.enrichmentList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `enrichment-list unavailable — no paired server or enrichment dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          topic?: unknown;
          scope?: unknown;
          target_id?: unknown;
          authored_by_recipe_id?: unknown;
          fresh_only?: unknown;
          limit?: unknown;
          offset?: unknown;
        };
        if (typeof input.topic !== 'string' || input.topic.length === 0) {
          throw new IngredientError('BAD_INPUT', 'enrichment-list: topic is required', { slug });
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['enrichmentList']>>[0] = {
          topic: input.topic,
        };
        if (typeof input.scope === 'string' && isEnrichmentScope(input.scope)) {
          dispatchInput.scope = input.scope;
        }
        if (typeof input.target_id === 'string') dispatchInput.target_id = input.target_id;
        if (typeof input.authored_by_recipe_id === 'string') {
          dispatchInput.authored_by_recipe_id = input.authored_by_recipe_id;
        }
        if (typeof input.fresh_only === 'boolean') dispatchInput.fresh_only = input.fresh_only;
        if (typeof input.limit === 'number') dispatchInput.limit = input.limit;
        if (typeof input.offset === 'number') dispatchInput.offset = input.offset;
        // D-136 P7.E — thread the engine-supplied trigger_source so the
        // server dispatcher can apply MCP-private gates without widening
        // every caller's contract. Recipe-side direct adapter callers
        // (manual tests, MCP agent paths that build a `ResolvedCall`
        // without engine context) leave `call.stepMeta` undefined, and
        // the dispatcher falls back to its default policy.
        if (typeof call.stepMeta?.trigger_source === 'string'
            && call.stepMeta.trigger_source.length > 0) {
          dispatchInput.trigger_source = call.stepMeta.trigger_source;
        }
        // D-187 — forward the run's contract_id so the dispatcher resolves the
        // topic's per-(bound contract, topic) read-visibility (mirrors the
        // enrichment-upsert origin_contract_id threading).
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        if (call.stepMeta?.execution_source !== undefined) dispatchInput.origin_execution_source = call.stepMeta.execution_source;
        if (call.stepMeta?.contract_dispatch_reservation !== undefined) {
          dispatchInput.contract_dispatch_reservation = call.stepMeta.contract_dispatch_reservation;
        }
        return dispatchers.enrichmentList(dispatchInput);
      }

      case 'mail-get': {
        if (!dispatchers.mailGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-get unavailable — no paired server or mail-get dispatcher`,
            { slug },
          );
        }
        const input = call.input as { slug?: unknown; record_id?: unknown; missing?: unknown };
        if (typeof input.slug !== 'string' || input.slug.length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-get: slug is required', { slug });
        }
        if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-get: record_id is required', { slug });
        }
        const refuseGone = refusesMissing(input.missing, slug);
        const message = await dispatchers.mailGet({ slug: input.slug, record_id: input.record_id });
        if (refuseGone && (message?.record ?? null) === null) throw goneMail(slug);
        return message;
      }

      case 'mail-fact-get': {
        if (!dispatchers.mailFactGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-fact-get unavailable — no paired server or mail-fact dispatcher`,
            { slug },
          );
        }
        const input = call.input as { id?: unknown };
        if (typeof input.id !== 'string' || input.id.trim().length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-fact-get: id is required', { slug });
        }
        return dispatchers.mailFactGet({ id: input.id.trim() });
      }

      case 'mail-fact-list': {
        if (!dispatchers.mailFactList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-fact-list unavailable — no paired server or mail-fact dispatcher`,
            { slug },
          );
        }
        return dispatchers.mailFactList(parseMailFactListInput(call.input, slug));
      }

      case 'mail-body-read': {
        if (!dispatchers.mailBodyRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-body-read unavailable — no paired server or mail-body-read dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          slug?: unknown;
          record_id?: unknown;
          max_chars?: unknown;
        };
        if (typeof input.slug !== 'string' || input.slug.length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-body-read: slug is required', { slug });
        }
        if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-body-read: record_id is required', { slug });
        }
        // `max_chars` is optional (manifest default null → caller may
        // omit). When present it must be a positive integer; reject
        // anything else with a recipe-facing error rather than silently
        // ignoring a malformed cap.
        if (input.max_chars != null
            && (typeof input.max_chars !== 'number'
                || !Number.isInteger(input.max_chars)
                || input.max_chars <= 0)) {
          throw new IngredientError(
            'BAD_INPUT',
            'mail-body-read: max_chars must be a positive integer',
            { slug },
          );
        }
        return dispatchers.mailBodyRead({
          slug: input.slug,
          record_id: input.record_id,
          ...(input.max_chars != null ? { max_chars: input.max_chars as number } : {}),
        });
      }

      // D-417 slice 2 — an email that carries one stored file.
      case 'mail-file-compose': {
        if (!dispatchers.mailFileCompose) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'mail-file-compose unavailable — no paired server or mail-file-compose dispatcher',
            { slug },
          );
        }
        const input = call.input as { file_id?: unknown; subject?: unknown; message?: unknown; recipient?: unknown };
        if (typeof input.file_id !== 'string' || input.file_id.trim().length === 0) {
          throw new IngredientError('BAD_INPUT', 'mail-file-compose: file_id is required', { slug });
        }
        // Words left out are none; words that are there must be text, never dropped without a word.
        const words = (field: 'subject' | 'message'): string => {
          const value = input[field];
          if (value === undefined || value === null) return '';
          if (typeof value !== 'string') {
            throw new IngredientError('BAD_INPUT', `mail-file-compose: ${field} must be text`, { slug });
          }
          return value.trim();
        };
        const subject = words('subject');
        const message = words('message');
        // The one address it goes to, for its reconciliation id; absent when it goes to several, or by hand.
        if (input.recipient != null && (typeof input.recipient !== 'string' || input.recipient.trim().length === 0)) {
          throw new IngredientError('BAD_INPUT', 'mail-file-compose: recipient must be one address', { slug });
        }
        return dispatchers.mailFileCompose({
          file_id: input.file_id.trim(),
          ...(subject ? { subject } : {}),
          ...(message ? { message } : {}),
          ...(typeof input.recipient === 'string' ? { recipient: input.recipient.trim() } : {}),
        });
      }

      // D-348 slice 1 — one email as a recipe forwards it or saves its files.
      case 'mail-forward-compose':
      case 'mail-attachments-read': {
        const forward = slug === 'mail-forward-compose';
        const dispatch = forward ? dispatchers.mailForwardCompose : dispatchers.mailAttachmentsRead;
        if (!dispatch) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${slug} unavailable — no paired server or ${slug} dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          slug?: unknown; record_id?: unknown; note?: unknown; recipient?: unknown; missing?: unknown;
        };
        if (typeof input.slug !== 'string' || input.slug.length === 0) {
          throw new IngredientError('BAD_INPUT', `${slug}: slug (the email's mailbox) is required`, { slug });
        }
        if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
          throw new IngredientError('BAD_INPUT', `${slug}: record_id (the email) is required`, { slug });
        }
        if (!forward) {
          const refuseGone = refusesMissing(input.missing, slug);
          const files = await dispatchers.mailAttachmentsRead!({ slug: input.slug, record_id: input.record_id });
          if (refuseGone && !files.found) throw goneMail(slug);
          return files;
        }
        // An empty or absent note is none; one that is there must be text the
        // forward can carry, never dropped without a word.
        if (input.note != null && typeof input.note !== 'string') {
          throw new IngredientError('BAD_INPUT', 'mail-forward-compose: note must be text', { slug });
        }
        const note = typeof input.note === 'string' ? input.note.trim() : '';
        if (note.length > MAIL_FORWARD_NOTE_MAX) {
          throw new IngredientError(
            'BAD_INPUT',
            `mail-forward-compose: the note is longer than ${MAIL_FORWARD_NOTE_MAX} characters`,
            { slug },
          );
        }
        // The one address the forward goes to, for its reconciliation id; absent or
        // null when it goes to several, or when the recipe proves nothing.
        if (input.recipient != null && (typeof input.recipient !== 'string' || input.recipient.trim().length === 0)) {
          throw new IngredientError('BAD_INPUT', 'mail-forward-compose: recipient must be one address', { slug });
        }
        const recipient = typeof input.recipient === 'string' ? input.recipient.trim() : undefined;
        return dispatchers.mailForwardCompose!({
          slug: input.slug,
          record_id: input.record_id,
          ...(note ? { note } : {}),
          ...(recipient !== undefined ? { recipient } : {}),
        });
      }

      // ── D-239 mail write-back ──────────────────────────────────
      //
      // All four validate `(slug, record_id)` identically, so that check
      // is factored out. The per-verb argument is validated inline
      // because each one differs, and a shared "validate the rest"
      // helper would have to know every shape anyway.

      // D-410 slice 3 — an AI automation's step. The message is named by the recipe; WHICH automation is the run's
      // own, read by the host from the trigger that fired it, so the identity fields come from StepMeta only.
      case 'mail-hand-to-ai-automation': {
        if (!dispatchers.aiAutomationHand) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-hand-to-ai-automation unavailable — no paired server or AI automation dispatcher`,
            { slug },
          );
        }
        const target = requireMailTarget(call.input, 'mail-hand-to-ai-automation', slug);
        return dispatchers.aiAutomationHand({
          ...target,
          ...(call.stepMeta?.execution_source !== undefined ? { origin_execution_source: call.stepMeta.execution_source } : {}),
          ...(typeof call.stepMeta?.recipe_id === 'string' ? { recipe_id: call.stepMeta.recipe_id } : {}),
          ...(typeof call.stepMeta?.trigger_source === 'string' ? { trigger_source: call.stepMeta.trigger_source } : {}),
          ...(typeof call.stepMeta?.run_id === 'string' ? { run_id: call.stepMeta.run_id } : {}),
        });
      }

      case 'mail-mark': {
        if (!dispatchers.mailMark) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-mark unavailable — no paired server or mail-mark dispatcher`,
            { slug },
          );
        }
        const target = requireMailTarget(call.input, 'mail-mark', slug);
        const read = (call.input as { read?: unknown }).read;
        // ⛔ STRICT BOOLEAN, no truthiness coercion. `read: 'false'` is a
        // plausible authoring slip (a template resolves to a STRING), and
        // coercing it would mark the message READ — the exact opposite of
        // what the recipe says. Refusing is the only safe reading.
        if (typeof read !== 'boolean') {
          throw new IngredientError(
            'BAD_INPUT',
            'mail-mark: read must be true or false',
            { slug },
          );
        }
        return dispatchers.mailMark({ ...target, read });
      }

      case 'mail-flag': {
        if (!dispatchers.mailFlag) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-flag unavailable — no paired server or mail-flag dispatcher`,
            { slug },
          );
        }
        const target = requireMailTarget(call.input, 'mail-flag', slug);
        const flagged = (call.input as { flagged?: unknown }).flagged;
        if (typeof flagged !== 'boolean') {
          throw new IngredientError(
            'BAD_INPUT',
            'mail-flag: flagged must be true or false',
            { slug },
          );
        }
        return dispatchers.mailFlag({ ...target, flagged });
      }

      case 'mail-move': {
        if (!dispatchers.mailMove) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-move unavailable — no paired server or mail-move dispatcher`,
            { slug },
          );
        }
        const target = requireMailTarget(call.input, 'mail-move', slug);
        const input = call.input as {
          folder?: unknown;
          add_labels?: unknown;
          remove_labels?: unknown;
        };
        const folder = typeof input.folder === 'string' && input.folder.length > 0
          ? input.folder
          : undefined;
        const addLabels = input.add_labels != null
          ? coerceStringArray(input.add_labels, 'mail-move: add_labels')
          : undefined;
        const removeLabels = input.remove_labels != null
          ? coerceStringArray(input.remove_labels, 'mail-move: remove_labels')
          : undefined;
        // ⛔ A move with NO destination is refused here rather than passed
        // down. An empty destination reaches the provider as "modify
        // nothing", which succeeds — so the run would report a successful
        // move that moved nothing, and the recipe would carry on believing
        // the message had been filed.
        if (
          folder === undefined
          && (addLabels === undefined || addLabels.length === 0)
          && (removeLabels === undefined || removeLabels.length === 0)
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'mail-move: name a destination — folder (imap / microsoft) '
              + 'or add_labels / remove_labels (gmail)',
            { slug },
          );
        }
        return dispatchers.mailMove({
          ...target,
          ...(folder !== undefined ? { folder } : {}),
          ...(addLabels !== undefined ? { add_labels: addLabels } : {}),
          ...(removeLabels !== undefined ? { remove_labels: removeLabels } : {}),
        });
      }

      case 'mail-delete': {
        if (!dispatchers.mailDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-delete unavailable — no paired server or mail-delete dispatcher`,
            { slug },
          );
        }
        return dispatchers.mailDelete(requireMailTarget(call.input, 'mail-delete', slug));
      }

      case 'notification-send': {
        if (!dispatchers.notificationSend) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `notification-send unavailable — no paired server or notification dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          channels?: unknown;
          text?: unknown;
          title?: unknown;
          link_url?: unknown;
        };
        // ⛔ D-312 — NO CHANNELS IS NO PREFERENCE, AND IT MUST REACH THE SERVER AS
        // THAT. This filled in the full channel list, so the server could not tell
        // "every channel you set up" from "these four, by name", and reported each
        // channel the owner never set up as a failure. Omitted, or a `null` the
        // recipe wrote (a computed "no choice"), now dispatches with none named.
        // An empty list is still refused: it names no channel, which is not "any".
        //
        // ⚠ A NAME IS THE OWNER'S, SO IT IS READ AS THEY WROTE IT. Their setting
        // reaches here as a list (the server reads the settings box's text), and
        // text still reads as the list it spells ("slack, email"; "" is no
        // choice). A name that is no channel is refused by name: sending to the
        // rest would leave the owner sure it went there too.
        // ⚠ AND NAMES TYPED WITH SPACES FOR COMMAS, `slack email`, READ AS THE CHANNELS
        // THEY SPELL, in text and in a list a box saved before the checkboxes
        // (`["slack email"]`). Only where every part is a channel: `slack emial` is
        // still refused by name.
        const channelChoices = LIST_VOCABULARIES.notification_channels;
        const requested = typeof input.channels === 'string'
          ? listFromTypedText(input.channels, { choices: channelChoices })
          : Array.isArray(input.channels)
            ? splitSpacedItems(input.channels, { choices: channelChoices })
            : input.channels;
        const noPreference = requested === undefined || requested === null;
        if (!noPreference && (!Array.isArray(requested) || requested.length === 0)) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-send: channels[] is required',
            { slug },
          );
        }
        let channels: NotificationDeliveryChannel[] | undefined;
        if (!noPreference) {
          const names = (requested as unknown[])
            .map((c) => (typeof c === 'string' ? channelName(c) : c));
          const unknownNames = names.filter((c) => typeof c !== 'string' || !DELIVERY_CHANNEL_SET.has(c));
          if (unknownNames.length > 0) {
            throw new IngredientError(
              'BAD_INPUT',
              `notification-send: ${unknownNames.map((name) => `"${String(name)}"`).join(', ')} `
                + `${unknownNames.length === 1 ? 'is not a channel' : 'are not channels'}. Use `
                + `${NOTIFICATION_DELIVERY_CHANNELS.map((c) => c.replace(/_/gu, '-')).join(', ')}, `
                // D-314: "out", not "empty": a caller reads "empty" as [], which is refused above.
                + 'or leave it out for every channel you have set up',
              { slug },
            );
          }
          channels = [...new Set(names as NotificationDeliveryChannel[])];
        }
        if (typeof input.text !== 'string' || input.text.length === 0) {
          throw new IngredientError('BAD_INPUT', 'notification-send: text is required', { slug });
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['notificationSend']>>[0] = {
          ...(channels !== undefined ? { channels } : {}),
          text: input.text,
        };
        if (typeof input.title === 'string') dispatchInput.title = input.title;
        if (typeof input.link_url === 'string') dispatchInput.link_url = input.link_url;
        // ⛔ FROM `stepMeta`, NOT FROM `input`. The engine stamps
        // `stepMeta.recipe_id`; a recipe cannot write it. Reading an
        // attribution out of the step's own args would let any recipe claim to
        // be any other — and a forgeable "sent by" line is worse than none,
        // because it invites exactly the trust it cannot earn. Same reason the
        // adapter OVERWRITES `args.recipe_id` for `RECIPE_KEYED_WATCHER_SLUGS`.
        //
        // ⚠ This is the only thing naming the sender now. Before
        // `core.notification.send` was retiered to `read` (2026-08-20) every
        // recipe notification was preceded by an approval ask that said
        // "Recipe X wants to run core-notification-send"; the gate was the
        // wrong place to carry that fact — it charged the owner a decision to
        // learn a name — but the name was worth keeping.
        if (
          typeof call.stepMeta?.recipe_id === 'string'
          && call.stepMeta.recipe_id.length > 0
        ) {
          dispatchInput.source_recipe_id = call.stepMeta.recipe_id;
        }
        return dispatchers.notificationSend(dispatchInput);
      }

      case 'reminder-create': {
        if (!dispatchers.reminderCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'reminder-create unavailable — no paired server or reminder dispatcher',
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as { text?: unknown; at?: unknown };
        if (typeof input.text !== 'string' || input.text.trim().length === 0) {
          throw new IngredientError('BAD_INPUT', 'reminder-create: text is required', { slug });
        }
        // ⛔ FROM `stepMeta`, NOT FROM `input`, for `notification-send`'s reason:
        // where a reminder was set is engine-stamped, so a recipe cannot claim to
        // have set it somewhere it did not.
        const source = call.stepMeta?.execution_source;
        const origin: ReminderOrigin = {};
        if (source !== undefined) origin.channel = source.channel;
        if (source !== undefined && 'vendor' in source && typeof source.vendor === 'string') origin.vendor = source.vendor;
        if (typeof call.stepMeta?.recipe_id === 'string' && call.stepMeta.recipe_id.length > 0) {
          origin.recipe_id = call.stepMeta.recipe_id;
        }
        return dispatchers.reminderCreate({ text: input.text, at: readReminderAt(input.at, slug, 'at'), origin });
      }

      case 'reminder-list': {
        if (!dispatchers.reminderList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'reminder-list unavailable — no paired server or reminder dispatcher',
            { slug },
          );
        }
        const input = call.input as { include_delivered?: unknown; limit?: unknown };
        const args: Parameters<NonNullable<KernelDispatchers['reminderList']>>[0] = {};
        if (input.include_delivered === true || input.include_delivered === 'true') args.include_delivered = true;
        if (typeof input.limit === 'number' && Number.isFinite(input.limit)) args.limit = input.limit;
        return dispatchers.reminderList(args);
      }

      case 'reminder-update': {
        if (!dispatchers.reminderUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'reminder-update unavailable — no paired server or reminder dispatcher',
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as { reminder_id?: unknown; text?: unknown; at?: unknown };
        if (typeof input.reminder_id !== 'string' || input.reminder_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'reminder-update: reminder_id is required', { slug });
        }
        const args: ReminderUpdateInput = { reminder_id: input.reminder_id };
        // An empty value is no change: a form leaves the field it did not use blank.
        if (typeof input.text === 'string' && input.text.trim().length > 0) args.text = input.text;
        if (input.at !== undefined && input.at !== null && input.at !== '') args.at = readReminderAt(input.at, slug, 'at');
        if (args.text === undefined && args.at === undefined) {
          throw new IngredientError('BAD_INPUT', 'reminder-update: give a new text, a new time, or both', { slug });
        }
        return dispatchers.reminderUpdate(args);
      }

      case 'reminder-cancel': {
        if (!dispatchers.reminderCancel) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'reminder-cancel unavailable — no paired server or reminder dispatcher',
            { slug },
          );
        }
        const input = call.input as { reminder_id?: unknown };
        if (typeof input.reminder_id !== 'string' || input.reminder_id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'reminder-cancel: reminder_id is required', { slug });
        }
        return dispatchers.reminderCancel({ reminder_id: input.reminder_id });
      }

      case 'notification-recipe-callback': {
        if (!dispatchers.notificationRecipeCallback) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'notification-recipe-callback unavailable — no MCP callback dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['destination_contract_id', 'topic', 'query_tool', 'arguments', 'ttl_seconds'],
          slug,
        );
        const destinationContractId = input.destination_contract_id;
        const topic = input.topic;
        const queryTool = input.query_tool;
        const callbackArguments = input.arguments;
        const ttlSeconds = input.ttl_seconds;
        const sourceRecipeId = call.stepMeta?.recipe_id;
        if (typeof destinationContractId !== 'string' || destinationContractId.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: destination_contract_id is required',
            { slug },
          );
        }
        if (typeof topic !== 'string' || topic.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: topic is required',
            { slug },
          );
        }
        if (typeof queryTool !== 'string' || queryTool.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: query_tool is required',
            { slug },
          );
        }
        if (
          callbackArguments === null
          || typeof callbackArguments !== 'object'
          || Array.isArray(callbackArguments)
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: arguments must be an object',
            { slug },
          );
        }
        if (
          ttlSeconds !== undefined
          && (
            typeof ttlSeconds !== 'number'
            || !Number.isSafeInteger(ttlSeconds)
            || ttlSeconds <= 0
          )
        ) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: ttl_seconds must be a positive integer',
            { slug },
          );
        }
        if (typeof sourceRecipeId !== 'string' || sourceRecipeId.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'notification-recipe-callback: a recipe execution context is required',
            { slug },
          );
        }
        return dispatchers.notificationRecipeCallback({
          destination_contract_id: destinationContractId,
          topic,
          query_tool: queryTool,
          arguments: callbackArguments as Record<string, unknown>,
          ...(ttlSeconds !== undefined ? { ttl_seconds: ttlSeconds } : {}),
          source_recipe_id: sourceRecipeId,
        });
      }

      case 'seller-offer-ensure': {
        if (!dispatchers.sellerOfferEnsure) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-offer-ensure unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, [
          'offer_id',
          'kind',
          'display_name',
          'description',
          'pricing_kind',
          'amount_minor',
          'currency',
          'fulfillment_recipe_id',
          'fulfillment_config',
        ], slug);
        const recipe_id = call.stepMeta?.recipe_id;
        if (typeof recipe_id !== 'string' || recipe_id.trim().length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-offer-ensure: recipe execution context is required',
            { slug },
          );
        }
        if (!isSellerOfferKind(input.kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            `seller-offer-ensure: kind must be one of: ${SELLER_OFFER_KINDS.join(', ')}`,
            { slug },
          );
        }
        if (!isSellerOfferPricingKind(input.pricing_kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            `seller-offer-ensure: pricing_kind must be one of: ${SELLER_OFFER_PRICING_KINDS.join(', ')}`,
            { slug },
          );
        }
        const description = optionalKernelString(input.description, 'description', slug);
        const fulfillment_recipe_id = optionalKernelString(
          input.fulfillment_recipe_id,
          'fulfillment_recipe_id',
          slug,
        );
        // D-196 1d — a non-secret pointer map. Shape-checked here (plain object);
        // the store re-validates + size-bounds it. A secret is never accepted.
        let fulfillment_config: Readonly<Record<string, unknown>> | undefined;
        if (input.fulfillment_config !== undefined && input.fulfillment_config !== null) {
          if (
            typeof input.fulfillment_config !== 'object'
            || Array.isArray(input.fulfillment_config)
          ) {
            throw new IngredientError(
              'BAD_INPUT',
              'seller-offer-ensure: fulfillment_config must be a JSON object',
              { slug },
            );
          }
          fulfillment_config = input.fulfillment_config as Readonly<Record<string, unknown>>;
        }
        const dispatchInput: KernelSellerOfferEnsureInput = {
          offer_id: requireKernelString(input.offer_id, 'offer_id', slug),
          kind: input.kind,
          display_name: requireKernelString(input.display_name, 'display_name', slug),
          pricing_kind: input.pricing_kind,
          created_by_recipe_id: recipe_id.trim(),
        };
        if (description !== undefined) dispatchInput.description = description;
        if (fulfillment_recipe_id !== undefined) {
          dispatchInput.fulfillment_recipe_id = fulfillment_recipe_id;
        }
        if (fulfillment_config !== undefined) {
          dispatchInput.fulfillment_config = fulfillment_config;
        }
        if (sellerOfferPricingRequiresAmount(input.pricing_kind)) {
          if (
            typeof input.amount_minor !== 'number'
            || !Number.isSafeInteger(input.amount_minor)
            || input.amount_minor <= 0
          ) {
            throw new IngredientError(
              'BAD_INPUT',
              `seller-offer-ensure: amount_minor must be a positive safe integer for ${input.pricing_kind} pricing`,
              { slug },
            );
          }
          dispatchInput.amount_minor = input.amount_minor;
          dispatchInput.currency = requireKernelString(input.currency, 'currency', slug);
        } else {
          if (input.amount_minor !== undefined && input.amount_minor !== null) {
            throw new IngredientError(
              'BAD_INPUT',
              `seller-offer-ensure: amount_minor must be absent for ${input.pricing_kind} pricing`,
              { slug },
            );
          }
          if (
            input.currency !== undefined
            && input.currency !== null
            && input.currency !== ''
          ) {
            throw new IngredientError(
              'BAD_INPUT',
              `seller-offer-ensure: currency must be absent for ${input.pricing_kind} pricing`,
              { slug },
            );
          }
        }
        return dispatchers.sellerOfferEnsure(dispatchInput);
      }

      case 'seller-offer-attach-fulfillment': {
        if (!dispatchers.sellerOfferFulfillmentAttach) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-offer-attach-fulfillment unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['offer_id'], slug);
        const recipe_id = call.stepMeta?.recipe_id;
        if (typeof recipe_id !== 'string' || recipe_id.trim().length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-offer-attach-fulfillment: recipe execution context is required',
            { slug },
          );
        }
        return dispatchers.sellerOfferFulfillmentAttach({
          offer_id: requireKernelString(input.offer_id, 'offer_id', slug),
          recipe_id: recipe_id.trim(),
        });
      }

      case 'seller-offer-get': {
        if (!dispatchers.sellerOfferGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-offer-get unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['offer_id'], slug);
        return dispatchers.sellerOfferGet({
          offer_id: requireKernelString(input.offer_id, 'offer_id', slug),
        });
      }

      case 'seller-offer-list': {
        if (!dispatchers.sellerOfferList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-offer-list unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['kind', 'state'], slug);
        const dispatchInput: KernelSellerOfferListInput = {};
        if (input.kind !== undefined && input.kind !== null && input.kind !== '') {
          if (!isSellerOfferKind(input.kind)) {
            throw new IngredientError(
              'BAD_INPUT',
              `seller-offer-list: kind must be one of: ${SELLER_OFFER_KINDS.join(', ')}`,
              { slug },
            );
          }
          dispatchInput.kind = input.kind;
        }
        if (input.state !== undefined && input.state !== null && input.state !== '') {
          if (!isSellerOfferState(input.state)) {
            throw new IngredientError(
              'BAD_INPUT',
              'seller-offer-list: state must be draft, active, paused, or archived',
              { slug },
            );
          }
          dispatchInput.state = input.state;
        }
        return dispatchers.sellerOfferList(dispatchInput);
      }

      // ── D-207 §4.3 — core.seller.order ─────────────────────────────────────
      case 'seller-order-open': {
        if (!dispatchers.sellerOrderOpen) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-open unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        // ⛔ The closed key set IS the fence. There is no `amount_minor`, no
        // `currency`, no `product_name` — so a recipe cannot supply a price, and
        // therefore neither can a visitor whose value it might be carrying. The
        // server reads the commerce terms from the offer row.
        assertOnlyKernelInputFields(
          input,
          ['offer_id', 'origin_kind', 'origin_ref', 'customer_id', 'entitlement_key'],
          slug,
        );
        if (!isSellerOrderOriginKind(input.origin_kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            `seller-order-open: origin_kind must be one of ${SELLER_ORDER_ORIGIN_KINDS.join(', ')}`,
            { slug },
          );
        }
        return dispatchers.sellerOrderOpen({
          offer_id: requireKernelString(input.offer_id, 'offer_id', slug),
          origin_kind: input.origin_kind,
          origin_ref: requireKernelString(input.origin_ref, 'origin_ref', slug),
          customer_id: optionalKernelString(input.customer_id, 'customer_id', slug) ?? null,
          // D-196 §4.5 — names WHICH access the order sells, not what it costs.
          // Snapshotted server-side; fulfilment reads the ORDER's copy.
          entitlement_key:
            optionalKernelString(input.entitlement_key, 'entitlement_key', slug) ?? null,
        });
      }

      case 'seller-order-get': {
        if (!dispatchers.sellerOrderGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-get unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['order_key', 'order_handle'], slug);
        const order_key = optionalKernelString(input.order_key, 'order_key', slug);
        const order_handle = optionalKernelString(input.order_handle, 'order_handle', slug);
        if ((order_key === undefined) === (order_handle === undefined)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-get: supply exactly one of order_key or order_handle',
            { slug },
          );
        }
        return dispatchers.sellerOrderGet({ order_key, order_handle });
      }

      case 'seller-order-list': {
        if (!dispatchers.sellerOrderList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-list unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['offer_id', 'phase', 'origin_kind', 'origin_ref', 'limit'],
          slug,
        );
        const listInput: KernelSellerOrderListInput = {};
        const offer_id = optionalKernelString(input.offer_id, 'offer_id', slug);
        if (offer_id !== undefined) listInput.offer_id = offer_id;
        const origin_ref = optionalKernelString(input.origin_ref, 'origin_ref', slug);
        if (origin_ref !== undefined) listInput.origin_ref = origin_ref;
        if (input.phase !== undefined && input.phase !== null && input.phase !== '') {
          if (!isSellerOrderPhase(input.phase)) {
            throw new IngredientError(
              'BAD_INPUT',
              'seller-order-list: phase is not an order phase',
              { slug },
            );
          }
          listInput.phase = input.phase;
        }
        if (
          input.origin_kind !== undefined
          && input.origin_kind !== null
          && input.origin_kind !== ''
        ) {
          if (!isSellerOrderOriginKind(input.origin_kind)) {
            throw new IngredientError(
              'BAD_INPUT',
              'seller-order-list: origin_kind is not a known origin',
              { slug },
            );
          }
          listInput.origin_kind = input.origin_kind;
        }
        if (input.limit !== undefined && input.limit !== null) {
          listInput.limit = requireKernelNumber(input.limit, 'limit', slug);
        }
        return dispatchers.sellerOrderList(listInput);
      }

      case 'seller-order-quote': {
        if (!dispatchers.sellerOrderQuote) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-quote unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'amount_minor', 'currency'],
          slug,
        );
        return dispatchers.sellerOrderQuote({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          amount_minor: requireKernelNumber(input.amount_minor, 'amount_minor', slug),
          currency: requireKernelString(input.currency, 'currency', slug),
        });
      }

      case 'seller-order-attach-payment': {
        if (!dispatchers.sellerOrderAttachPayment) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-attach-payment unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          [
            'order_key',
            'expected_revision',
            'provider',
            'provider_session_id',
            'checkout_url',
            'expires_at',
          ],
          slug,
        );
        return dispatchers.sellerOrderAttachPayment({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          provider: requireKernelString(input.provider, 'provider', slug),
          provider_session_id: requireKernelString(
            input.provider_session_id,
            'provider_session_id',
            slug,
          ),
          checkout_url: optionalKernelString(input.checkout_url, 'checkout_url', slug) ?? null,
          expires_at:
            input.expires_at === undefined
            || input.expires_at === null
            || input.expires_at === 0
              ? null
              : requireKernelNumber(input.expires_at, 'expires_at', slug),
        });
      }

      case 'seller-order-confirm-payment': {
        if (!dispatchers.sellerOrderConfirmPayment) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-confirm-payment unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'evidence'],
          slug,
        );
        // The evidence shape is validated at the STORAGE boundary, not here: the
        // correlation it must match is re-derived from the stored order, which
        // this layer cannot see. Forwarding it unmodified keeps ONE place able to
        // decide whether money moved.
        if (!isPlainKernelRecord(input.evidence)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-confirm-payment: evidence must be an object',
            { slug },
          );
        }
        return dispatchers.sellerOrderConfirmPayment({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          evidence: input.evidence,
        });
      }

      case 'seller-order-confirm-renewal-payment': {
        if (!dispatchers.sellerOrderConfirmRenewalPayment) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-confirm-renewal-payment unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'evidence'],
          slug,
        );
        // Same posture as seller-order-confirm-payment: the evidence shape is
        // validated at the STORAGE boundary, where the invoice-keyed correlation
        // and the acquisition-order anchor it must match are re-derived from
        // stored rows this layer cannot see.
        if (!isPlainKernelRecord(input.evidence)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-confirm-renewal-payment: evidence must be an object',
            { slug },
          );
        }
        return dispatchers.sellerOrderConfirmRenewalPayment({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          evidence: input.evidence,
        });
      }

      case 'seller-order-confirm-refund': {
        if (!dispatchers.sellerOrderConfirmRefund) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-confirm-refund unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'evidence'],
          slug,
        );
        if (!isPlainKernelRecord(input.evidence)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-confirm-refund: evidence must be an object',
            { slug },
          );
        }
        return dispatchers.sellerOrderConfirmRefund({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          evidence: input.evidence,
        });
      }

      case 'mail-sent-reconcile': {
        if (!dispatchers.mailSentReconcile) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'mail-sent-reconcile unavailable — no paired server or mail dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        // ⛔ THE FENCE IS THE CLOSED KEY SET. There is no recipient, no subject, no
        // window, no sender, no provider evidence and no outcome here — a caller who
        // could name any of them could forge a match, and a forged match marks a
        // document DELIVERED that was never sent. The server derives every one of
        // them from the claim it wrote before dispatch.
        assertOnlyKernelInputFields(input, ['reconciliation_id'], slug);
        return dispatchers.mailSentReconcile({
          reconciliation_id: requireKernelString(
            input.reconciliation_id,
            'reconciliation_id',
            slug,
          ),
        });
      }

      case 'seller-order-attach-artifact': {
        if (!dispatchers.sellerOrderAttachArtifact) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-attach-artifact unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        // ⛔ NOT optional. The artifact is what the customer paid for, and a
        // `data.file` record id does not determine its bytes. Without the reader
        // there is no way to prove the hash, so there is no way to pin honestly —
        // and pinning dishonestly is worse than refusing.
        if (!dispatchers.dataFileRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-attach-artifact unavailable — no data.file reader to verify the artifact against',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'artifact_ref', 'artifact_hash'],
          slug,
        );
        const verified = await verifySellerOrderArtifactPin(
          {
            artifact_ref: input.artifact_ref,
            artifact_hash: input.artifact_hash,
          },
          dispatchers.dataFileRead,
        );
        if (!verified.ok) {
          // The recipe still NAMES the bytes it means (that assertion is the
          // owner's consent anchor — deriving the hash from whatever the file
          // currently holds would pin bytes nobody approved). It just no longer
          // gets to be BELIEVED.
          throw new IngredientError(
            'BAD_INPUT',
            `seller-order-attach-artifact: ${verified.detail}`,
            { slug, reason: verified.reason },
          );
        }
        return dispatchers.sellerOrderAttachArtifact({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          artifact: verified.pin,
        });
      }

      case 'seller-order-transition': {
        if (!dispatchers.sellerOrderTransition) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-transition unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'order_handle', 'expected_revision', 'next_phase', 'error_code'],
          slug,
        );
        const order_key = optionalKernelString(input.order_key, 'order_key', slug);
        const order_handle = optionalKernelString(input.order_handle, 'order_handle', slug);
        if ((order_key === undefined) === (order_handle === undefined)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-transition: supply exactly one of order_key or order_handle',
            { slug },
          );
        }
        // ⛔ F5 — a first, cheap refusal. The REAL fence is at the storage
        // boundary (`transitionOrder`), and it must stay there: this layer can be
        // bypassed by any other caller of the store, and a check that lives only
        // in front of one door is not a fence. Both refuse the same set, DERIVED
        // from one const, so they cannot disagree.
        if (!isSellerOrderTransitionOpTarget(input.next_phase)) {
          throw new IngredientError(
            'BAD_INPUT',
            `seller-order-transition: '${String(input.next_phase)}' asserts that money `
              + 'moved — use seller-order-confirm-payment or seller-order-confirm-refund, '
              + 'which verify provider evidence',
            { slug },
          );
        }
        return dispatchers.sellerOrderTransition({
          ...(order_key !== undefined ? { order_key } : { order_handle }),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          next_phase: input.next_phase,
          error_code: optionalKernelString(input.error_code, 'error_code', slug) ?? null,
        });
      }

      case 'seller-order-link-work-entity': {
        if (!dispatchers.sellerOrderLinkWorkEntity) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-link-work-entity unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'work_entity_kind', 'work_entity_id'],
          slug,
        );
        if (!isWorkEntityKind(input.work_entity_kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            'seller-order-link-work-entity: work_entity_kind is not a work-entity kind',
            { slug },
          );
        }
        return dispatchers.sellerOrderLinkWorkEntity({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          work_entity_kind: input.work_entity_kind,
          work_entity_id: requireKernelString(input.work_entity_id, 'work_entity_id', slug),
        });
      }

      case 'seller-order-link-customer': {
        if (!dispatchers.sellerOrderLinkCustomer) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-order-link-customer unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['order_key', 'expected_revision', 'customer_id'],
          slug,
        );
        return dispatchers.sellerOrderLinkCustomer({
          order_key: requireKernelString(input.order_key, 'order_key', slug),
          expected_revision: requireKernelNumber(
            input.expected_revision,
            'expected_revision',
            slug,
          ),
          customer_id: requireKernelString(input.customer_id, 'customer_id', slug),
        });
      }

      // ── D-196 §4.5 — core.seller.tier: the vendor-neutral tier read ────────
      case 'seller-tier-get': {
        if (!dispatchers.sellerTierGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-tier-get unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        // ⛔ The closed key set deliberately admits NO row id: the entitlement
        // KEY is the recipe-facing tier identity (it survives a re-sync; row
        // ids do not), addressed by the same triple `customer-access-issue`
        // consumes.
        assertOnlyKernelInputFields(
          input,
          ['lifecycle_source', 'door_id', 'entitlement_key'],
          slug,
        );
        return dispatchers.sellerTierGet({
          lifecycle_source: requireSellerLifecycleSource(input.lifecycle_source, slug),
          door_id: requireKernelString(input.door_id, 'door_id', slug),
          entitlement_key: requireKernelString(
            input.entitlement_key,
            'entitlement_key',
            slug,
          ),
        });
      }

      case 'seller-tier-list': {
        if (!dispatchers.sellerTierList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'seller-tier-list unavailable — no paired server or Seller dispatcher',
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(
          input,
          ['door_id', 'lifecycle_source', 'active'],
          slug,
        );
        const listInput: KernelSellerTierListInput = {};
        const door_id = optionalKernelString(input.door_id, 'door_id', slug);
        if (door_id !== undefined) listInput.door_id = door_id;
        if (
          input.lifecycle_source !== undefined
          && input.lifecycle_source !== null
          && input.lifecycle_source !== ''
        ) {
          listInput.lifecycle_source = requireSellerLifecycleSource(
            input.lifecycle_source,
            slug,
          );
        }
        if (input.active !== undefined && input.active !== null && input.active !== '') {
          if (typeof input.active !== 'boolean') {
            throw new IngredientError(
              'BAD_INPUT',
              'seller-tier-list: active must be a boolean when provided',
              { slug },
            );
          }
          listInput.active = input.active;
        }
        return dispatchers.sellerTierList(listInput);
      }

      case 'customer-access-issue': {
        if (!dispatchers.customerAccessIssue) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `customer-access-issue unavailable — no paired server or customer-access dispatcher`,
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(input, 'customer_id')) {
          throw new IngredientError(
            'BAD_INPUT',
            `customer-access-issue: customer_id is server-generated and must not be supplied`,
            { slug },
          );
        }
        const callerTokenField = [
          'token_grants',
          'token_label',
          'token_expires_at',
          'token_concurrency_tier',
          'token_chat_mode',
        ].find((field) => Object.prototype.hasOwnProperty.call(input, field));
        if (callerTokenField !== undefined) {
          throw new IngredientError(
            'BAD_INPUT',
            `customer-access-issue: ${callerTokenField} is server-derived and must not be supplied`,
            { slug },
          );
        }
        const dispatchInput: KernelCustomerAccessIssueInput = {
          lifecycle_source: requireSellerLifecycleSource(input.lifecycle_source, slug),
          door_id: requireKernelString(input.door_id, 'door_id', slug),
          source_customer_id: requireKernelString(input.source_customer_id, 'source_customer_id', slug),
          entitlement_key: requireKernelString(input.entitlement_key, 'entitlement_key', slug),
        };
        const email = optionalNullableKernelString(input.email, 'email', slug);
        if (email !== undefined) dispatchInput.email = email;
        const current_period_end = optionalCustomerAccessPeriodEnd(input, slug);
        if (current_period_end !== undefined) dispatchInput.current_period_end = current_period_end;
        const source_status = optionalNullableKernelString(input.source_status, 'source_status', slug);
        if (source_status !== undefined) dispatchInput.source_status = source_status;
        const external_subscription_id = optionalNullableKernelString(
          input.external_subscription_id,
          'external_subscription_id',
          slug,
        );
        if (external_subscription_id !== undefined) {
          dispatchInput.external_subscription_id = external_subscription_id;
        }
        const order_key = optionalKernelString(input.order_key, 'order_key', slug);
        if (order_key !== undefined) dispatchInput.order_key = order_key;
        return dispatchers.customerAccessIssue(dispatchInput);
      }

      case 'customer-access-extend': {
        if (!dispatchers.customerAccessExtend) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `customer-access-extend unavailable — no paired server or customer-access dispatcher`,
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        const dispatchInput: KernelCustomerAccessExtendInput = parseCustomerAccessTarget(input, slug);
        const current_period_end = optionalCustomerAccessPeriodEnd(input, slug);
        if (current_period_end !== undefined) dispatchInput.current_period_end = current_period_end;
        const source_status = optionalNullableKernelString(input.source_status, 'source_status', slug);
        if (source_status !== undefined) dispatchInput.source_status = source_status;
        const email = optionalNullableKernelString(input.email, 'email', slug);
        if (email !== undefined) dispatchInput.email = email;
        return dispatchers.customerAccessExtend(dispatchInput);
      }

      case 'customer-access-swap-tier': {
        if (!dispatchers.customerAccessSwapTier) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `customer-access-swap-tier unavailable — no paired server or customer-access dispatcher`,
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        const dispatchInput: KernelCustomerAccessSwapTierInput = {
          ...parseCustomerAccessTarget(input, slug),
          entitlement_key: requireKernelString(input.entitlement_key, 'entitlement_key', slug),
        };
        const current_period_end = optionalCustomerAccessPeriodEnd(input, slug);
        if (current_period_end !== undefined) dispatchInput.current_period_end = current_period_end;
        const source_status = optionalNullableKernelString(input.source_status, 'source_status', slug);
        if (source_status !== undefined) dispatchInput.source_status = source_status;
        return dispatchers.customerAccessSwapTier(dispatchInput);
      }

      case 'customer-access-close': {
        if (!dispatchers.customerAccessClose) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `customer-access-close unavailable — no paired server or customer-access dispatcher`,
            { slug },
          );
        }
        const input = call.input as Record<string, unknown>;
        const reason = requireKernelString(input.reason, 'reason', slug);
        if (!isSellerCustomerCloseReason(reason)) {
          throw new IngredientError(
            'BAD_INPUT',
            `customer-access-close: reason must be a supported seller close reason`,
            { slug },
          );
        }
        const order_key = optionalKernelString(input.order_key, 'order_key', slug);
        if (order_key !== undefined && CUSTOMER_TARGET_FIELDS.some((field) => (input[field] ?? '') !== '')) {
          throw new IngredientError(
            'BAD_INPUT',
            `customer-access-close: order_key says whose access it is, so leave out ${CUSTOMER_TARGET_FIELDS.join(', ')}`,
            { slug },
          );
        }
        const dispatchInput: KernelCustomerAccessCloseInput = {
          ...(order_key === undefined ? parseCustomerAccessTarget(input, slug) : { order_key }),
          reason,
        };
        const source_status = optionalNullableKernelString(input.source_status, 'source_status', slug);
        if (source_status !== undefined) dispatchInput.source_status = source_status;
        return dispatchers.customerAccessClose(dispatchInput);
      }

      // D-127 P2.1 — kernel mail-send. Body / threading / cc-bcc all
      // pass through to the dispatcher; per-input validation runs here
      // so the dispatcher (server: MailCollection.send; ext: rpc) sees
      // a clean shape. Sender-loop guard + audit emission + capability
      // check live in MailCollection.send so this slot is the thin
      // input-validation layer over the unified rpc.
      case 'mail-send': {
        if (!dispatchers.mailSend) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `mail-send unavailable — no paired server or mail-send dispatcher`,
            { slug },
          );
        }
        let dispatchInput: Parameters<NonNullable<KernelDispatchers['mailSend']>>[0];
        try { dispatchInput = normalizeMailSend(call.input); }
        catch (error) {
          throw new IngredientError('BAD_INPUT', error instanceof Error ? error.message : 'mail-send: invalid compose payload', { slug });
        }
        // D-127 follow-on — thread engine-supplied step identity to the
        // dispatcher so the rpc-layer `mail_send` audit row carries
        // `recipe_id` + `step_id`. `call.stepMeta` is populated by
        // `createIngredientExecutor` only — direct adapter callers
        // (tests building a `ResolvedCall` manually, MCP agent paths)
        // leave it absent and the audit row omits both fields.
        if (call.stepMeta?.recipe_id) {
          dispatchInput.recipe_id = call.stepMeta.recipe_id;
        }
        if (call.stepMeta?.step_id) {
          dispatchInput.step_id = call.stepMeta.step_id;
        }
        // Host identity also joins an opted-in compose request to its native
        // send receipt. Never read a run id from recipe-authored input.
        if (call.stepMeta?.run_id) dispatchInput.run_id = call.stepMeta.run_id;
        // ⛔ A TEMP ATTACHMENT NEEDS ITS RUN SCOPE, and is refused without one.
        // `readConfinedTempFile` confines the read to the producing run's
        // scratch root — that confinement IS the authorization on a temp ref
        // (the op that produced it was already gated), so sending one with no
        // run scope would be reading an unconfined path off the caller's word.
        // Required only when a temp ref is actually present: a send of durable
        // record ids is unchanged and still works off a run, from a draft, or
        // from any caller with no step identity at all.
        if (dispatchInput.attachments?.some(isTempFileRef) === true) {
          const run_id = call.stepMeta?.run_id;
          if (typeof run_id !== 'string' || run_id.length === 0) {
            throw new IngredientError(
              'BAD_INPUT',
              'mail-send: a temp file_ref attachment requires a run scope (no run_id on the step)',
              { slug },
            );
          }
          dispatchInput.run_id = run_id;
        }
        try {
          return await dispatchers.mailSend(dispatchInput);
        } catch (err) {
          throw mailSendFailure(err, slug, dispatchInput.instance);
        }
      }

      // 2026-12-24 — a reminder about the documents a client still owes. The
      // server makes an upload link for it and puts it where the body holds
      // `DOCUMENT_REMINDER_LINK_MARK`; no output carries that link.
      case 'mail-document-reminder-send':
      case 'mail-document-reminder-status': {
        const input = call.input as Record<string, unknown>;
        const text = (field: string): string => requireKernelString(input[field], field, slug);
        const documents = input.documents;
        if (!Array.isArray(documents) || !documents.length || !documents.every((id) => typeof id === 'string' && id.length > 0)) {
          throw new IngredientError('BAD_INPUT', `${slug}: documents must name at least one document`, { slug });
        }
        const upload_link = optionalKernelString(input.upload_link, 'upload_link', slug);
        const look = { request: text('request'), documents: documents as string[],
          ...(upload_link !== undefined && upload_link !== DOCUMENT_REMINDER_NEW_LINK ? { link: upload_link } : {}) };
        const { mailDocumentReminderSend, mailDocumentReminderStatus } = dispatchers;
        if (slug === 'mail-document-reminder-status') {
          if (mailDocumentReminderStatus) return mailDocumentReminderStatus(look);
        } else if (mailDocumentReminderSend) {
          const sender_mail_instance = text('sender_mail_instance');
          try {
            return await mailDocumentReminderSend({
              ...look, sender_mail_instance, to: text('to'), subject: text('subject'), body: text('body'),
              ...(call.stepMeta?.recipe_id ? { recipe_id: call.stepMeta.recipe_id } : {}),
              ...(call.stepMeta?.step_id ? { step_id: call.stepMeta.step_id } : {}),
              ...(call.stepMeta?.run_id ? { run_id: call.stepMeta.run_id } : {}),
            });
          } catch (err) {
            throw mailSendFailure(err, slug, sender_mail_instance);
          }
        }
        throw new IngredientError('SERVER_NOT_REACHABLE', `${slug} unavailable`, { slug });
      }

      // D-210 §7 — notify a booking's visitor of a change (e.g. a reschedule).
      // Thin input validation over the injected dispatcher, which resolves the
      // SEALED visitor address server-side (booking → `reception_record_id` →
      // open only `visitor_email`) and delegates the send to `mailSend`. The
      // recipe supplies the BOOKING, the owner's sender, and the message — never
      // the recipient, which never reaches step state. A `write`, so it asks by its
      // approval where the caller's ceiling holds writes (D-177 §N.15.6).
      case 'notify-booking-visitor': {
        if (!dispatchers.notifyBookingVisitor) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `notify-booking-visitor unavailable — no paired server or dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          booking_id?: unknown;
          sender_mail_instance?: unknown;
          subject?: unknown;
          body?: unknown;
          body_format?: unknown;
        };
        if (typeof input.booking_id !== 'string' || input.booking_id.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `notify-booking-visitor: booking_id is required`,
            { slug },
          );
        }
        if (typeof input.sender_mail_instance !== 'string'
          || input.sender_mail_instance.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `notify-booking-visitor: sender_mail_instance is required`,
            { slug },
          );
        }
        if (typeof input.subject !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `notify-booking-visitor: subject is required`,
            { slug },
          );
        }
        if (typeof input.body !== 'string') {
          throw new IngredientError(
            'BAD_INPUT',
            `notify-booking-visitor: body is required`,
            { slug },
          );
        }
        const dispatchInput: Parameters<
          NonNullable<KernelDispatchers['notifyBookingVisitor']>
        >[0] = {
          booking_id: input.booking_id,
          sender_mail_instance: input.sender_mail_instance,
          subject: input.subject,
          body: input.body,
        };
        if (input.body_format === 'html') dispatchInput.body_format = 'html';
        if (call.stepMeta?.recipe_id) dispatchInput.recipe_id = call.stepMeta.recipe_id;
        if (call.stepMeta?.step_id) dispatchInput.step_id = call.stepMeta.step_id;
        return dispatchers.notifyBookingVisitor(dispatchInput);
      }

      case 'timeline-read': {
        if (!dispatchers.timelineRead) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `timeline-read unavailable — no paired server or timeline dispatcher`,
            { slug },
          );
        }
        const input = call.input as {
          entity?: unknown;
          axis?: unknown;
          since?: unknown;
          until?: unknown;
          limit?: unknown;
          cursor?: unknown;
        };
        if (typeof input.entity !== 'string' || input.entity.length === 0) {
          throw new IngredientError(
            'BAD_INPUT',
            `timeline-read: entity is required (format <collection>:<id>)`,
            { slug },
          );
        }
        // Validate the colon-separated shape early so the dispatcher
        // can assume `parseTimelineEntityId` will succeed downstream.
        // The MCP primitive itself re-validates and would throw a
        // typed RpcError; we surface a kernel-error instead so the
        // recipe layer sees a consistent BAD_INPUT shape.
        if (!input.entity.includes(':')) {
          throw new IngredientError(
            'BAD_INPUT',
            `timeline-read: entity must be '<collection>:<id>' (got: ${input.entity})`,
            { slug },
          );
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['timelineRead']>>[0] = {
          entity: input.entity,
        };
        if (input.axis === 'event' || input.axis === 'ingestion') {
          dispatchInput.axis = input.axis;
        }
        if (typeof input.since === 'number') dispatchInput.since = input.since;
        if (typeof input.until === 'number') dispatchInput.until = input.until;
        if (typeof input.limit === 'number') dispatchInput.limit = input.limit;
        if (typeof input.cursor === 'string') dispatchInput.cursor = input.cursor;
        // P7.G — forward the engine-stamped trigger_source so the
        // recipe-channel dispatcher can gate on `mcp_exposed: 'private'`
        // when the enclosing recipe was MCP-triggered. Mirrors the
        // `enrichment-list` adapter's threading per P7.E.
        if (typeof call.stepMeta?.trigger_source === 'string') {
          dispatchInput.trigger_source = call.stepMeta.trigger_source;
        }
        // D-187 — forward the run's contract_id so the recipe-channel timeline
        // dispatcher resolves the per-(bound contract, topic) read-visibility map
        // (mirrors the enrichment-list threading above).
        if (typeof call.stepMeta?.contract_id === 'string'
            && call.stepMeta.contract_id.length > 0) {
          dispatchInput.origin_contract_id = call.stepMeta.contract_id;
        }
        if (call.stepMeta?.execution_source !== undefined) dispatchInput.origin_execution_source = call.stepMeta.execution_source;
        if (call.stepMeta?.contract_dispatch_reservation !== undefined) {
          dispatchInput.contract_dispatch_reservation = call.stepMeta.contract_dispatch_reservation;
        }
        return dispatchers.timelineRead(dispatchInput);
      }

      // ── Recipe-callable work-entity reads ───────────────────────
      case 'work-entity-list': {
        if (!dispatchers.workEntityList) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `work-entity-list unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const raw = call.input as Record<string, unknown>;
        if (typeof raw.kind !== 'string' || !isWorkEntityKind(raw.kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: kind must be task, note, commitment, project, booking, or asset',
            { slug },
          );
        }
        if (raw.parent_project_id !== undefined
          && raw.kind !== 'task' && raw.kind !== 'project') {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: parent_project_id is admitted only for task or project',
            { slug },
          );
        }
        if (raw.source_id !== undefined
          && (typeof raw.source_id !== 'string' || raw.source_id.length === 0)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: source_id must be a non-empty string when supplied',
            { slug },
          );
        }
        if (raw.parent_project_id !== undefined
          && (typeof raw.parent_project_id !== 'string'
            || raw.parent_project_id.length === 0)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: parent_project_id must be a non-empty string when supplied',
            { slug },
          );
        }
        if (raw.sync_states !== undefined
          && (!Array.isArray(raw.sync_states)
            || !raw.sync_states.every((state) =>
              typeof state === 'string' && SYNC_STATE_SET.has(state as SyncState)))) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: sync_states contains an unknown state',
            { slug },
          );
        }
        for (const flag of ['include_deleted', 'include_disabled'] as const) {
          if (raw[flag] !== undefined && typeof raw[flag] !== 'boolean') {
            throw new IngredientError(
              'BAD_INPUT',
              `work-entity-list: ${flag} must be boolean when supplied`,
              { slug },
            );
          }
        }
        if (raw.limit !== undefined
          && (typeof raw.limit !== 'number' || !Number.isInteger(raw.limit) || raw.limit < 1)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: limit must be a positive integer when supplied',
            { slug },
          );
        }
        if (raw.offset !== undefined
          && (typeof raw.offset !== 'number' || !Number.isInteger(raw.offset) || raw.offset < 0)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-list: offset must be a non-negative integer when supplied',
            { slug },
          );
        }
        const input: Parameters<NonNullable<KernelDispatchers['workEntityList']>>[0] = {
          kind: raw.kind,
        };
        if (typeof raw.source_id === 'string') input.source_id = raw.source_id;
        if (Array.isArray(raw.sync_states)) input.sync_states = raw.sync_states as SyncState[];
        if (typeof raw.include_deleted === 'boolean') input.include_deleted = raw.include_deleted;
        if (typeof raw.include_disabled === 'boolean') input.include_disabled = raw.include_disabled;
        if (typeof raw.parent_project_id === 'string') input.parent_project_id = raw.parent_project_id;
        if (typeof raw.limit === 'number') input.limit = raw.limit;
        if (typeof raw.offset === 'number') input.offset = raw.offset;
        const dispatchInput = withCreateOrigin(input, call.stepMeta);
        if (call.stepMeta?.contract_dispatch_reservation !== undefined) {
          dispatchInput.contract_dispatch_reservation = call.stepMeta.contract_dispatch_reservation;
        }
        return dispatchers.workEntityList(dispatchInput);
      }
      case 'work-entity-get': {
        if (!dispatchers.workEntityGet) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `work-entity-get unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const raw = call.input as Record<string, unknown>;
        if (typeof raw.kind !== 'string' || !isWorkEntityKind(raw.kind)) {
          throw new IngredientError(
            'BAD_INPUT',
            'work-entity-get: kind must be task, note, commitment, project, booking, or asset',
            { slug },
          );
        }
        if (typeof raw.id !== 'string' || raw.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'work-entity-get: id is required', { slug });
        }
        const dispatchInput: Parameters<NonNullable<KernelDispatchers['workEntityGet']>>[0] =
          withCreateOrigin({ kind: raw.kind, id: raw.id, origin_execution_source: undefined as ExecutionSource | undefined }, call.stepMeta);
        if (call.stepMeta?.contract_dispatch_reservation !== undefined) {
          dispatchInput.contract_dispatch_reservation = call.stepMeta.contract_dispatch_reservation;
        }
        return dispatchers.workEntityGet(dispatchInput);
      }

      // ── D-145 PA3 — work-entity CRUD kernel ingredients ────────
      // Each slug routes to its own dispatcher slot. Source resolution
      // + write-capability validation + commitment lifecycle moves all
      // happen at the dispatcher (server-side); the kernel adapter
      // does input shape validation only. Stamps `_id` + `_collection`
      // on the returned canonical record so recipes can read
      // `{{step.task._id}}` / `{{step.task._collection}}` uniformly.
      case 'task-create': {
        if (!dispatchers.taskCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `task-create unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['taskCreate']>>[0];
        if (typeof input.title !== 'string' || input.title.length === 0) {
          throw new IngredientError('BAD_INPUT', 'task-create: title is required', { slug });
        }
        const out = await dispatchers.taskCreate(withCreateOrigin(input, call.stepMeta));
        return { task: stampOne(out.task as unknown as Record<string, unknown>, 'task', out.task.id) };
      }
      case 'task-update': {
        if (!dispatchers.taskUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `task-update unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['taskUpdate']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'task-update: id is required', { slug });
        }
        const out = await dispatchers.taskUpdate(withUpdateOrigin(input, call.stepMeta));
        return { task: stampOne(out.task as unknown as Record<string, unknown>, 'task', out.task.id) };
      }
      case 'task-delete': {
        if (!dispatchers.taskDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `task-delete unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['taskDelete']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'task-delete: id is required', { slug });
        }
        return dispatchers.taskDelete(input);
      }
      case 'task-mark-done': {
        if (!dispatchers.taskMarkDone) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `task-mark-done unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['taskMarkDone']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'task-mark-done: id is required', { slug });
        }
        const out = await dispatchers.taskMarkDone(input);
        return { task: stampOne(out.task as unknown as Record<string, unknown>, 'task', out.task.id) };
      }

      case 'task-mark-reminder-fired': {
        if (!dispatchers.taskMarkReminderFired) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `task-mark-reminder-fired unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['taskMarkReminderFired']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'task-mark-reminder-fired: id is required', { slug });
        }
        const out = await dispatchers.taskMarkReminderFired({ id: input.id });
        return {
          marked: out.marked,
          reason: out.reason,
          task: stampOne(out.task as unknown as Record<string, unknown>, 'task', out.task.id),
        };
      }

      case 'note-create': {
        if (!dispatchers.noteCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `note-create unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['noteCreate']>>[0];
        if (typeof input.body !== 'string' || input.body.length === 0) {
          throw new IngredientError('BAD_INPUT', 'note-create: body is required', { slug });
        }
        const out = await dispatchers.noteCreate(withCreateOrigin(input, call.stepMeta));
        return { note: stampOne(out.note as unknown as Record<string, unknown>, 'note', out.note.id) };
      }
      case 'note-update': {
        if (!dispatchers.noteUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `note-update unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['noteUpdate']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'note-update: id is required', { slug });
        }
        const out = await dispatchers.noteUpdate(input);
        return { note: stampOne(out.note as unknown as Record<string, unknown>, 'note', out.note.id) };
      }
      case 'note-delete': {
        if (!dispatchers.noteDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `note-delete unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['noteDelete']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'note-delete: id is required', { slug });
        }
        return dispatchers.noteDelete(input);
      }

      // D-192 F1 — `commitment-propose` is the review-then-approve PROPOSAL
      // surface: the SAME create dispatcher (the gate, not the effect, is the
      // difference — the proposal slug rides the all-actor approval lift, so
      // a dispatch reaching THIS code has already been owner-approved or was
      // resumed past the D-157 hold).
      case 'commitment-create':
      case 'commitment-propose': {
        if (!dispatchers.commitmentCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `${slug} unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields('commitment-create', call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['commitmentCreate']>>[0];
        if (typeof input.direction !== 'string') {
          throw new IngredientError('BAD_INPUT', `${slug}: direction is required`, { slug });
        }
        if (typeof input.statement !== 'string' || input.statement.length === 0) {
          throw new IngredientError('BAD_INPUT', `${slug}: statement is required`, { slug });
        }
        if (typeof input.derivation !== 'string') {
          throw new IngredientError('BAD_INPUT', `${slug}: derivation is required`, { slug });
        }
        const out = await dispatchers.commitmentCreate(withCreateOrigin(input, call.stepMeta));
        return { commitment: stampOne(out.commitment as unknown as Record<string, unknown>, 'commitment', out.commitment.id) };
      }
      case 'commitment-update': {
        if (!dispatchers.commitmentUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `commitment-update unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['commitmentUpdate']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'commitment-update: id is required', { slug });
        }
        const out = await dispatchers.commitmentUpdate(withUpdateOrigin(input, call.stepMeta));
        return { commitment: stampOne(out.commitment as unknown as Record<string, unknown>, 'commitment', out.commitment.id) };
      }
      case 'commitment-fulfill': {
        if (!dispatchers.commitmentFulfill) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `commitment-fulfill unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['commitmentFulfill']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'commitment-fulfill: id is required', { slug });
        }
        const out = await dispatchers.commitmentFulfill(input);
        return { commitment: stampOne(out.commitment as unknown as Record<string, unknown>, 'commitment', out.commitment.id) };
      }
      case 'commitment-cancel': {
        if (!dispatchers.commitmentCancel) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `commitment-cancel unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['commitmentCancel']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'commitment-cancel: id is required', { slug });
        }
        const out = await dispatchers.commitmentCancel(input);
        return { commitment: stampOne(out.commitment as unknown as Record<string, unknown>, 'commitment', out.commitment.id) };
      }

      case 'project-create': {
        if (!dispatchers.projectCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `project-create unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['projectCreate']>>[0];
        if (typeof input.title !== 'string' || input.title.length === 0) {
          throw new IngredientError('BAD_INPUT', 'project-create: title is required', { slug });
        }
        const out = await dispatchers.projectCreate(withCreateOrigin(input, call.stepMeta));
        return { project: stampOne(out.project as unknown as Record<string, unknown>, 'project', out.project.id) };
      }
      case 'project-update': {
        if (!dispatchers.projectUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `project-update unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['projectUpdate']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'project-update: id is required', { slug });
        }
        const out = await dispatchers.projectUpdate(input);
        return { project: stampOne(out.project as unknown as Record<string, unknown>, 'project', out.project.id) };
      }
      case 'project-archive': {
        if (!dispatchers.projectArchive) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `project-archive unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['projectArchive']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'project-archive: id is required', { slug });
        }
        const out = await dispatchers.projectArchive(input);
        return { project: stampOne(out.project as unknown as Record<string, unknown>, 'project', out.project.id) };
      }

      // D-210 — booking. THREE verbs: a lifecycle move rides `booking-update`
      // rather than dedicated cancel / complete slugs, because a booking has no
      // state MACHINE to guard (a real reservation genuinely goes
      // confirmed -> cancelled -> confirmed again). The dispatcher, not this
      // arm, decides whether the move re-stamps `state_changed_at`.
      case 'booking-create': {
        if (!dispatchers.bookingCreate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `booking-create unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['bookingCreate']>>[0];
        if (typeof input.title !== 'string' || input.title.length === 0) {
          throw new IngredientError('BAD_INPUT', 'booking-create: title is required', { slug });
        }
        // ⛔ STRIP caller-supplied provenance. `reception_record_id` says "this
        // booking came from that visitor's request" — an authority claim, and
        // nothing here can verify it: there is no existence check and no
        // reception-origin check, so any holder of
        // `core.work-entity.booking.create` (a recipe, a chat turn, an MCP
        // door) could mint a booking that CLAIMS to be a real reservation.
        // Fabricated provenance is worse than none, because every downstream
        // reader treats it as evidence.
        //
        // The reception mint path (D-210 slice 3) writes it SERVER-SIDE
        // through the store, never through this op — the same shape as the
        // sealed visitor email: the caller names the work, the server supplies
        // the identity. Stripped HERE rather than only omitted from the
        // manifest because the engine does not filter `call.input` by the
        // manifest's declared keys, so an undeclared field still arrives.
        const { reception_record_id: _ignoredProvenance, ...safeInput } = input as
          typeof input & { reception_record_id?: string };
        const out = await dispatchers.bookingCreate(withCreateOrigin(safeInput, call.stepMeta));
        return { booking: stampOne(out.booking as unknown as Record<string, unknown>, 'booking', out.booking.id) };
      }
      case 'booking-update': {
        if (!dispatchers.bookingUpdate) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `booking-update unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        checkWorkWriteFields(operation, call);
        const input = call.input as Parameters<NonNullable<KernelDispatchers['bookingUpdate']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'booking-update: id is required', { slug });
        }
        const out = await dispatchers.bookingUpdate(input);
        return { booking: stampOne(out.booking as unknown as Record<string, unknown>, 'booking', out.booking.id) };
      }
      case 'booking-delete': {
        if (!dispatchers.bookingDelete) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            `booking-delete unavailable — no paired server or work-entity dispatcher`,
            { slug },
          );
        }
        const input = call.input as Parameters<NonNullable<KernelDispatchers['bookingDelete']>>[0];
        if (typeof input.id !== 'string' || input.id.length === 0) {
          throw new IngredientError('BAD_INPUT', 'booking-delete: id is required', { slug });
        }
        return dispatchers.bookingDelete(input);
      }

      case 'situation-query': {
        if (!dispatchers.situationQuery) throw new IngredientError('SERVER_NOT_REACHABLE', 'Situation query unavailable', { slug });
        return dispatchers.situationQuery(call.input, call.stepMeta?.execution_source, call.stepMeta?.contract_dispatch_reservation);
      }
      case 'asset-create':
      case 'asset-update': {
        const input = call.input as AssetCreateInput | AssetUpdateInput;
        const isCreate = operation === 'asset-create';
        if (isCreate ? !dispatchers.assetCreate : !dispatchers.assetUpdate) {
          throw new IngredientError('SERVER_NOT_REACHABLE', `${slug} unavailable`, { slug });
        }
        checkWorkWriteFields(operation, call);
        if (!input.source || input.source.kind !== 'extracted') {
          throw new IngredientError('BAD_INPUT', `${slug}: recipe facts require an explicit extracted source; owner confirmation is a direct owner action`, { slug });
        }
        const out = isCreate
          ? await dispatchers.assetCreate!(withCreateOrigin(input as AssetCreateInput & { origin_execution_source?: ExecutionSource }, call.stepMeta))
          : await dispatchers.assetUpdate!(withCreateOrigin(input as AssetUpdateInput & { origin_execution_source?: ExecutionSource }, call.stepMeta));
        // Write permission grants no read of the rest of an existing asset.
        return { asset_id: out.asset.id };
      }
      case 'asset-delete': {
        if (!dispatchers.assetDelete) throw new IngredientError('SERVER_NOT_REACHABLE', `${slug} unavailable`, { slug });
        const input = call.input as { id: string; tombstone?: boolean };
        if (typeof input.id !== 'string' || !input.id.trim()) throw new IngredientError('BAD_INPUT', `${slug}: id is required`, { slug });
        return dispatchers.assetDelete({ id: input.id, ...(input.tombstone !== undefined ? { tombstone: input.tombstone } : {}) });
      }
      case 'asset-observe': {
        if (!dispatchers.assetObserve) throw new IngredientError('SERVER_NOT_REACHABLE', `${slug} unavailable`, { slug });
        const input = call.input as Record<string, unknown>;
        assertOnlyKernelInputFields(input, ['binding_id', 'readings', 'observations'], slug);
        if (typeof input.binding_id !== 'string' || !input.binding_id.trim() || !call.stepMeta?.recipe_id) {
          throw new IngredientError('BAD_INPUT', `${slug}: an installed recipe and binding_id are required`, { slug });
        }
        return dispatchers.assetObserve(input as unknown as AssetObservationInput, `recipe:${call.stepMeta.recipe_id}`, call.stepMeta.recipe_definition_sha256, call.stepMeta.run_id);
      }

      default:
        throw new IngredientError(
          'INGREDIENT_NOT_FOUND',
          `unknown kernel ingredient '${slug}'`,
          { slug },
        );
    }
  };
};

const customerAccessPrefix = (slug: string): string => stripCorePrefix(slug);

const assertOnlyKernelInputFields = (
  input: Record<string, unknown>,
  allowed: readonly string[],
  slug: string,
): void => {
  const allowedFields = new Set(allowed);
  const unknown = Object.keys(input).find((field) => !allowedFields.has(field));
  if (unknown !== undefined) {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${unknown} is not a supported input field`,
      { slug },
    );
  }
};

const requireKernelString = (value: unknown, field: string, slug: string): string => {
  if (typeof value !== 'string') {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${field} is required`,
      { slug },
    );
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${field} must be a non-empty string`,
      { slug },
    );
  }
  return trimmed;
};

const optionalKernelString = (
  value: unknown,
  field: string,
  slug: string,
): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${field} must be a string when provided`,
      { slug },
    );
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
};

/** D-207 §4.3 — a whole, safe integer. Used for `expected_revision` (the CAS
 *  token) and `amount_minor`, where a float or a non-finite value must be a loud
 *  refusal rather than something SQLite quietly coerces. */
const requireKernelNumber = (value: unknown, field: string, slug: string): number => {
  if (!Number.isSafeInteger(value)) {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${field} must be a whole number`,
      { slug },
    );
  }
  return value as number;
};

const isPlainKernelRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const optionalNullableKernelString = (
  value: unknown,
  field: string,
  slug: string,
): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return optionalKernelString(value, field, slug);
};

const optionalNonNegativeInteger = (
  value: unknown,
  field: string,
  slug: string,
): number | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: ${field} must be a non-negative integer`,
      { slug },
    );
  }
  return value;
};

const optionalNonNegativeIntegerOrNull = (
  value: unknown,
  field: string,
  slug: string,
): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return optionalNonNegativeInteger(value, field, slug);
};

const optionalCustomerAccessPeriodEnd = (
  input: Record<string, unknown>,
  slug: string,
): number | null | undefined => {
  const publicPeriodEnd = optionalNonNegativeIntegerOrNull(
    input.period_end,
    'period_end',
    slug,
  );
  const storagePeriodEnd = optionalNonNegativeIntegerOrNull(
    input.current_period_end,
    'current_period_end',
    slug,
  );
  if (
    publicPeriodEnd !== undefined
    && storagePeriodEnd !== undefined
    && publicPeriodEnd !== storagePeriodEnd
  ) {
    throw new IngredientError(
      'BAD_INPUT',
      `${customerAccessPrefix(slug)}: period_end and current_period_end must not conflict`,
      { slug },
    );
  }
  return publicPeriodEnd !== undefined ? publicPeriodEnd : storagePeriodEnd;
};

const requireSellerLifecycleSource = (
  value: unknown,
  slug: string,
): SellerLifecycleSource => {
  if (!isSellerLifecycleSource(value)) {
    throw new IngredientError(
      'BAD_INPUT',
      // Derived from the vocabulary so the message cannot go stale when a
      // provider joins the list (it named three members while five existed).
      `${customerAccessPrefix(slug)}: lifecycle_source must be one of ${SELLER_LIFECYCLE_SOURCES.join(', ')}`,
      { slug },
    );
  }
  return value;
};

const optionalSellerLifecycleSource = (
  value: unknown,
  slug: string,
): SellerLifecycleSource | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim().length === 0) return undefined;
  return requireSellerLifecycleSource(value, slug);
};

const CUSTOMER_TARGET_FIELDS = [
  'customer_id', 'lifecycle_source', 'door_id', 'source_customer_id', 'external_subscription_id',
] as const satisfies readonly (keyof KernelCustomerAccessTargetInput)[];

const parseCustomerAccessTarget = (
  input: Record<string, unknown>,
  slug: string,
): KernelCustomerAccessTargetInput => {
  const customer_id = optionalKernelString(input.customer_id, 'customer_id', slug);
  const lifecycle_source = optionalSellerLifecycleSource(input.lifecycle_source, slug);
  const door_id = optionalKernelString(input.door_id, 'door_id', slug);
  const source_customer_id = optionalKernelString(
    input.source_customer_id,
    'source_customer_id',
    slug,
  );
  const external_subscription_id = optionalNullableKernelString(
    input.external_subscription_id,
    'external_subscription_id',
    slug,
  );
  const which = external_subscription_id !== undefined ? { external_subscription_id } : {};
  if (customer_id === undefined) {
    if (
      lifecycle_source === undefined
      || door_id === undefined
      || source_customer_id === undefined
    ) {
      throw new IngredientError(
        'BAD_INPUT',
        `${customerAccessPrefix(slug)}: target requires customer_id or lifecycle_source/source_customer_id/door_id`,
        { slug },
      );
    }
    return { lifecycle_source, door_id, source_customer_id, ...which };
  }

  const target: KernelCustomerAccessTargetInput = { customer_id, ...which };
  if (lifecycle_source !== undefined) target.lifecycle_source = lifecycle_source;
  if (door_id !== undefined) target.door_id = door_id;
  if (source_customer_id !== undefined) target.source_customer_id = source_customer_id;
  return target;
};

/** D-122 Phase 2 — split the combined `<collection>:<id>` entity ref
 *  used by `link-create` / `annotation-create` / `timeline-read`. The
 *  shape mirrors what the MCP `data.timeline()` primitive accepts so
 *  recipes can pass `{{item._id ? data.* :}}` style refs uniformly. We
 *  split on the FIRST colon — collection names don't contain colons,
 *  but record ids occasionally do (`vendor:order:42`), and giving the
 *  rest to the id side preserves them.
 *
 *  Throws `BAD_INPUT` for missing-side or empty-side ref so the recipe
 *  surface sees a typed error before the dispatcher round-trips. */
/** D-348 §8.7, ruled 2026-12-20 — `missing: 'refuse'` on `mail-get` / `mail-attachments-read`: an email its
 *  mailbox no longer holds is `MAIL_MESSAGE_GONE`, which an automation reports to the owner and keeps running past
 *  (`automation-failure-policy.ts`), as an armed forward's `MAIL_FORWARD_UNAVAILABLE` is. A recipe's `fail_on` over
 *  the empty answer stops as `not_a_failure`, so an armed save or task whose email had gone was never heard of. Left
 *  out, the read answers as it always has: `{ record: null }`, `found: false`. */
const refusesMissing = (missing: unknown, slug: string): boolean => {
  if (missing === undefined || missing === null) return false;
  if (missing === 'refuse') return true;
  throw new IngredientError('BAD_INPUT', `${slug}: missing is 'refuse', or left out`, { slug });
};

const goneMail = (slug: string): IngredientError =>
  new IngredientError(
    'MAIL_MESSAGE_GONE',
    'That mailbox holds no such email now: it may have been deleted or moved.',
    { slug },
  );

/** D-417 slice 2 — the same for a file (`file-describe`): `FILE_UNAVAILABLE`, told to the owner, the automation
 *  kept running. */
const goneFile = (slug: string): IngredientError =>
  new IngredientError(
    'FILE_UNAVAILABLE',
    'No such file is on this server now: it may have been deleted, moved or renamed.',
    { slug },
  );

const parseEntityRef = (
  raw: unknown,
  field: string,
  source: string,
): { collection: string; id: string } => {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new IngredientError(
      'BAD_INPUT',
      `${source}: ${field} is required (format <collection>:<id>)`,
      {},
    );
  }
  const idx = raw.indexOf(':');
  if (idx <= 0 || idx === raw.length - 1) {
    throw new IngredientError(
      'BAD_INPUT',
      `${source}: ${field} must be '<collection>:<id>' (got: ${raw})`,
      {},
    );
  }
  return {
    collection: raw.slice(0, idx),
    id: raw.slice(idx + 1),
  };
};

/** Map the kernel slug prefix to the contract's platform enum.
 *  `email-*` → 'mail' (contract uses the shorter term; the kernel
 *  slug keeps `email-*` because users write that into recipes). */
const platformForSlug = (slug: string): KernelCollectionPlatform => {
  if (slug.startsWith('email-')) return 'mail';
  if (slug.startsWith('file-')) return 'file';
  throw new IngredientError(
    'INGREDIENT_NOT_FOUND',
    `unsupported collection slug '${slug}'`,
    { slug },
  );
};

/** D-127 P2.1 — coerce a recipe input value into a string-only array.
 *  Recipes pass either a single literal address (string) or a list
 *  via `to: "{{step.list}}"`. Throws `BAD_INPUT` for anything else
 *  with a hint pointing at the offending field. */
const coerceStringArray = (value: unknown, fieldHint: string): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return value as string[];
  }
  throw new IngredientError(
    'BAD_INPUT',
    `${fieldHint} must be a string or array of strings`,
    {},
  );
};

/** D-239 — validate the `(slug, record_id)` pair every mail write-back op
 *  addresses a message by.
 *
 *  Shared across all four verbs on purpose. These two checks are identical
 *  and load-bearing: an empty `record_id` reaching the dispatcher resolves
 *  to no row and surfaces as `MAIL_RECORD_NOT_FOUND`, which reads like the
 *  message was deleted rather than like the recipe passed nothing — and
 *  that is exactly the confusion an unresolved `{{step.x.record_id}}`
 *  template produces. Catching it here names the real problem. */
const requireMailTarget = (
  raw: unknown,
  op: string,
  slug: string,
): { slug: string; record_id: string } => {
  const input = raw as { slug?: unknown; record_id?: unknown };
  if (typeof input.slug !== 'string' || input.slug.length === 0) {
    throw new IngredientError('BAD_INPUT', `${op}: slug is required`, { slug });
  }
  if (typeof input.record_id !== 'string' || input.record_id.length === 0) {
    throw new IngredientError('BAD_INPUT', `${op}: record_id is required`, { slug });
  }
  return { slug: input.slug, record_id: input.record_id };
};

/** D-324 — a reminder's time: epoch ms, or an ISO 8601 date-time WITH its offset.
 *
 *  ⛔ AN OFFSET-LESS TIME IS REFUSED, as `remind-me-of`'s `remind_at` refuses it
 *  (D-193): "15:00" with no zone is read on the server process's clock, which is
 *  UTC on a VPS, and the reminder rings hours off with nothing saying why. */
const readReminderAt = (raw: unknown, slug: string, field: string): number => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^\d{10,16}$/u.test(text)) return Number(text);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/iu.test(text)) {
      const ms = Date.parse(text);
      if (Number.isFinite(ms)) return ms;
    }
  }
  throw new IngredientError(
    'BAD_INPUT',
    `${slug}: ${field} is a date-time with its offset (2026-10-16T15:00:00-04:00) or epoch milliseconds`,
    { slug },
  );
};
