import { assertKernelReadScope } from '../../situations/read-scope.js';
import { dispatchMailWithReplyWatch } from '../../mail-follow-up-send-service.js';
import { draftForChange } from '../../mail-draft-service.js';
import { createResourceReviewHooks } from '../../resource-review.js';
import { calendarEventOfRecordId } from '../../held-calendar-labels.js';
import { isCustomerAccountPaymentReminderReference, type ExecutionSource } from '@recued/contracts';
/** Round 5 / executorConfig surgical extraction — boot composer for
 *  the `ServerExecutorConfig` object literal.
 *
 *  The pre-extraction site was a single 362-LOC object literal in
 *  `bin.ts` with two async IIFEs (for the `connection.api` /
 *  `connection.mcp` sub-deps) and a 250-line `kernelDispatchers`
 *  sub-literal whose 12+ closures fire at recipe-execute time. The
 *  helper preserves the literal verbatim — every closure, every
 *  conditional spread, every dynamic `await import(...)` — and folds
 *  the IO-only knobs (manifests, vault, llmConfig, etc.) into a
 *  typed deps shape.
 *
 *  Late-bound semantics. Every late-or-conditional ref (`housekeepingState`,
 *  `engagementRateControlStore`, `auditLog`, `connectionStore`, …)
 *  is assigned BEFORE this helper runs at boot, so direct-value
 *  capture preserves the original semantics (the closures dereference
 *  the captured value per-call, same as today).
 *
 *  Failure-graceful posture preserved field-by-field — every closure's
 *  pre-extraction graceful-degradation comment moves with the closure.
 */

import type Database from 'better-sqlite3';
import type { AuditLogStore } from '@recued/storage';
import { IngredientError } from '@recued/ingredients';
// D-207 slice 3d — the general no-resend fence.
import {
  CSV_TOOLKIT_LIMITS,
  contractPermitsDoorType,
  isContractActive,
  isMailSendClaimSettled,
  mailSentReconciliationQueryFor,
  recipeGrantEntry,
  toPublicSellerTier,
  type ConnectionHealth,
  deriveExchangeStatus,
} from '@recued/contracts';
import { createMailSendClaimStore } from '../../storage/mail-send-claim-store.js';
import { RpcError,resolveServerTimeZone,SIGNOFF_REMINDER_REFERENCE_PREFIX,PAYMENT_REMINDER_REFERENCE_PREFIX,isBookingWaitlistOfferMailReference,isCustomerAccountPaymentReference,isCustomerAccountStatementReference,isCustomerJobPaymentStatementReference,isCustomerPaymentReceiptReference,isCustomerRefundReceiptReference,isGuardedCustomerMailReference,isIntakeReplyMailReference,isPurchaseOrderMailReference } from '@recued/contracts';
import { raiseMailSendOutcomeAsk } from '../../mail-send-outcome-ask.js';
import type { MailSentReconciliationResult } from '../../collections/mail/provider.js';
import { createConnectionAccessObserver } from '../../connection-access-observer.js';
import type {
  ConnectionApiHandlerDeps,
  ConnectionMcpHandlerDeps,
  ConnectionNotificationHandlerDeps,
  KernelDispatchers,
} from '@recued/ingredients';
import type { CacheStore } from '@recued/cache';
import type { PiiKnownValueSource } from '@recued/transforms';
import type {
  LLMConfig,
  QuotaTracker,
} from '@recued/llm';
import type { LLMConfigManager } from '../../llm-config.js';
import type { KeyManager } from '../../key-manager.js';
import type { ServerExecutorConfig } from '../../server-executor.js';
import { createRunTokenUsageSink, type RunTokenUsageSink } from '../../run-token-usage.js';
import { currentRunAbortContext } from '../../execution/run-abort-context.js';
import { ownerDay } from '../../owner-day.js';
import { createRunKnownValues } from '../../run-known-values.js';
import { createServerTimeZoneStore } from '../../storage/server-timezone-store.js';
import type { ConnectionStoreSqlite } from '../../storage/connection-store.js';
import { persistNativeOAuthRenewal, decodeCurrentNativeOAuth, withCurrentConnectionRenewal } from '../../native-oauth-renewal.js';
import { vendorWaits } from '../../vendor-waits.js';
import type { SharedStore } from '../../storage/shared-store.js';
import type { BlobStore } from '../../storage/blob-store.js';
import type { EnrichmentStore } from '../../storage/enrichment-store.js';
import type { CascadeEngine } from '../../storage/enrichment-cascade.js';
import type { AnnotationStore } from '../../storage/annotation-store.js';
import type { ContactStore } from '../../storage/contact-store.js';
import type { CrmRecordMirrorStore } from '../../storage/crm-record-mirror-store.js';
import type {
  ContactBusinessContextCalendarReader,
  ContactBusinessContextCrmSource,
} from '../../contact-business-context.js';
import type { GatedReadGrantResolver } from '../../read-grant-checker.js';
import { assetKernelReadGates } from '../../asset-kernel-read-gates.js';
import type { CollectionRegistry } from '../../collections/registry.js';
import type { MailCollection } from '../../collections/mail/mail-collection.js';
import type { FileStack } from '../../collections/file/compose.js';
import type { RemoteFileReadDeps } from '../../collections/file/remote-file-byte-resolver.js';
import type { CalendarStack } from '../../collections/calendar/compose.js';
import type { AnnotationRpcDeps } from '../../annotation-handler.js';
import type {
  NotificationChannel,
  NotificationChannelDispatcher,
} from '../../notification-handler.js';
import type { HousekeepingStateStore } from '../../housekeeping/index.js';
import type { EngagementRateControlStore } from '../../storage/engagement-rate-control-store.js';
import type { ConnectionLookup } from '../../housekeeping/reconciliation/vendor-reconciler.js';
import type { createWorkEntityDispatchers } from '../../work-entity-ingredients.js';
import type { ReminderDispatchers } from '../../reminders/reminder-service.js';
import type { createWatcherDispatcher } from '../../watchers/index.js';
import type { ManifestRegistry } from '../../manifest-loader.js';
import type { BridgeDispatcher } from '../../bridges/dispatcher.js';
import type { ContactRpcDeps } from '../../contact-handler.js';
import type { ReceptionProjectionWorkEntityStore } from '../../ports/reception/projection/reception-projection.js';

import type { WorkEntityStore } from '../../storage/work-entity-store.js';
import type { PublicEndpointRegistryStore } from '../../storage/public-endpoint-registry-store.js';
import type { ReceptionSealedVisitorEmailResolver } from '../../ports/reception/projection/reception-sealed-visitor-email.js';
import type { ChatInboundTokenStore } from '../../storage/chat-inbound-token-store.js';
import type { ContractStore } from '../../storage/contract-store.js';
import { createContractDefinitionStore } from '../../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../../storage/contract-grant-entry-store.js';
import type { SellerClaimStore } from '../../storage/seller-claim-store.js';
import { type SellerStore } from '../../storage/seller-store.js';
import type { SellerOrderStore } from '../../storage/seller-order-store.js';
import type { FormResponseStore } from '../../storage/form-response-store.js';
import type { MailFactStore } from '../../storage/mail-fact-store.js';
import type { FormSubmissionStore } from '../../storage/reception-form-store.js';
import type { ScopedWebhookEventReader } from '../../webhook-recipe-consumer.js';
import { makeConnectionRuntimeBaseIssueSink } from '../../connection-runtime-base-issue.js';
import { makeConnectionCredentialPersistFailureSink } from '../../connection-credential-persist-failure.js';
import { importedUploadFolder } from '../../folder-file-attachments.js';
import { createBrowserFiles, type BrowserFilesCollection } from '../../bridges/browser-files.js';

/** Inline type alias matching the pre-extraction
 *  `ReturnType<typeof createWorkEntityDispatchers>` shape that bin.ts
 *  already uses at the call site. The dispatcher module exports the
 *  factory but not the shape directly, so the helper mirrors bin.ts's
 *  derived-type idiom. */
type WorkEntityDispatchers = ReturnType<typeof createWorkEntityDispatchers>;


/** Inputs to compose the executor config. Every field's shape matches
 *  the corresponding `let` / `const` binding in `bin.ts` at the
 *  pre-extraction call site (line 2049). The helper writes each one
 *  into the same key on `ServerExecutorConfig` (or into a
 *  `kernelDispatchers` closure for the lazy-resolution paths).
 *
 *  Required vs `T | undefined` follows the pre-extraction posture:
 *  fields used UNCONDITIONALLY in the literal (`manifests`, `vault`,
 *  `llmQuota`, `cacheStore`, `serverInstanceId`, `watcherDispatcher`,
 *  `collectionRegistry`) are required; everything that participates in
 *  a conditional spread or whose closure reads it through a truthy
 *  guard is optional. */
export interface ComposeExecutorConfigDeps {
  manifests: ManifestRegistry;
  baseVault: Record<string, unknown>;
  llmQuota: QuotaTracker;
  /** Optional cache store. Pre-extraction `bin.ts` declared this
   *  `CacheStore | undefined` and passed it through to the literal's
   *  `cacheStore` field (which is itself optional on
   *  `ServerExecutorConfig`). The helper preserves that shape so a
   *  dbless / no-cache harness still composes a valid config. */
  cacheStore: CacheStore | undefined;
  /** L1-cache content-addressed blob store — the same handle the mail
   *  collection spills >64 KB bodies to. Threaded so the kernel
   *  `mail-body-read` dispatcher can hydrate CAS-spilled bodies.
   *  Undefined in dbless / no-cache harnesses (gated on `db` at the
   *  serve composition); the dispatcher then stays unwired and the
   *  ingredient surfaces `SERVER_NOT_REACHABLE`. */
  cacheBlobs: BlobStore | undefined;
  /** D-216 — read CAS bytes for a `file_ref` so a `connection.api` op that
   *  declares `bind.upload` can send the FILE rather than a reference. The
   *  SAME reader the cli `input_materialize` path uses (`wire-execute-deps`
   *  builds it from the inbound file collection); threaded here because the
   *  api handler is composed on this side.
   *
   *  Undefined ⇒ an upload op fails CLOSED with `SERVER_NOT_REACHABLE` — the
   *  standalone MCP boot composes no file-source stores, and silently
   *  sending an empty body would be worse than refusing. */
  readFileBytes?: ((record_id: string) => Promise<{
    bytes: Uint8Array;
    mime_type: string;
    filename: string;
  }>) | undefined;
  /** D-217 slice 2b-ii — read ONE chunk of a staged plaintext for a chunked
   *  upload's APPEND. Deliberately NOT `readFileBytes`: that returns the whole
   *  file, and calling it per chunk would decrypt a 512 MB blob once per
   *  request. The api handler stages once (`uploadStaging`, below) and reads
   *  each range by the token that returns, against the SAME registry.
   *
   *  Undefined ⇒ a chunked upload fails CLOSED with `SERVER_NOT_REACHABLE`,
   *  matching the `readFileBytes` posture — a boot with no file-source stores
   *  must refuse rather than send an empty body. */
  readUploadChunk?: ((token: string, offset: number, length: number) => Promise<{
    bytes: Uint8Array;
    mime_type: string;
  }>) | undefined;
  /** D-217 slice 2b-ii-β2 — stage a warehouse file's plaintext for a chunked
   *  upload's walk and dispose it after, both in the api handler, below the
   *  commit boundary (`ConnectionApiHandlerDeps.uploadStaging`).
   *
   *  ⛔ The serve composition spread this into these deps from 2026-07-26, and
   *  nothing declared or forwarded it: a spread is exempt from the
   *  excess-property check, and the adapter's own tests hand-build their deps.
   *  So every chunked upload on a real server failed closed behind green
   *  tests, until check:spread-placement read the syntax tree (2026-10-10).
   *
   *  Undefined ⇒ a chunked upload fails CLOSED with `SERVER_NOT_REACHABLE`. */
  uploadStaging?: ConnectionApiHandlerDeps['uploadStaging'] | undefined;
  /** D-192 remote byte-fetch — the shared `remote` bundle so a `file:remote:*`
   *  id passed to the recipe `data-file-read` ingredient (and, through it, an
   *  `ai-*` multimodal `llm.data` file-ref, which reads via the SAME dispatcher)
   *  lazily fetches the mirrored vendor's bytes instead of `file_remote_unsupported`.
   *  Read lazily; undefined ⇒ a remote id 501s (the pre-byte-fetch posture — e.g.
   *  the standalone MCP boot, which composes no file-source stores). */
  getRemoteFileReadDeps?: (() => RemoteFileReadDeps | undefined) | undefined;
  serverInstanceId: string;
  watcherDispatcher: ReturnType<typeof createWatcherDispatcher>;
  collectionRegistry: CollectionRegistry;
  /** Core Seller substrate. The Seller offer registry needs this store alone;
   *  the D-196 customer-access lifecycle group additionally requires the
   *  contract and inbound-token stores below. Missing dependencies leave only
   *  their corresponding adapter slots unavailable. */
  sellerStore: SellerStore | undefined;
  /** D-207 §4.3 — the order (money) leg. */
  sellerOrderStore: SellerOrderStore | undefined;
  contractStore: ContractStore | undefined;
  inboundTokenStore: ChatInboundTokenStore | undefined;
  /** Revokes outstanding one-time claims when provider/kernel lifecycle closes
   *  a customer and seals the bearer on first issue. */
  sellerClaimStore?: SellerClaimStore | undefined;
  /** Authoritative public Reception origin for kernel-issued customer claims.
   *  Read lazily so non-issuing lifecycle operations remain available on a
   *  local-only deployment. */
  getSellerPublicBaseUrl?: (() => string) | undefined;

  llmConfig: LLMConfig | undefined;
  /** D-174 R28 — per-use LIVE config resolver from the LLM substrate. Threaded
   *  onto `ServerExecutorConfig.resolveLlmConfig` so the AI adapter reads config
   *  at call time (chat + embeddings apply without a restart). */
  resolveLlmConfig: (() => LLMConfig | undefined) | undefined;
  llmManager: LLMConfigManager | undefined;
  /** D-250 § D — run-scoped provider-usage accumulator behind
   *  `AuditEntry.total_usage`. OPTIONAL, for tests that need to inspect what
   *  the adapter recorded; production leaves it unset and takes the default
   *  built below.
   *
   *  ⛔ THE DEFAULT IS BUILT ONCE PER CONFIG ON PURPOSE. The AI adapter records
   *  into the sink hanging off this config and the execute handler claims from
   *  `deps.executorConfig.runTokenUsage` — the same object — so one config
   *  cannot hold a writer and a reader that disagree. Passing the sink in from
   *  two call sites instead would make that a convention two callers have to
   *  keep, and getting it wrong yields a field permanently absent with nothing
   *  failing anywhere. */
  runTokenUsage?: RunTokenUsageSink | undefined;
  /** D-316 amendment — the chat's whole-warehouse known-value matcher for a
   *  recipe's `content` PII tags. Forwarded onto `ServerExecutorConfig`, where
   *  the AI adapter, the preapproval review and the execute handler all read the
   *  SAME one. Absent ⇒ `content` tags hide only what identifier tags seeded. */
  piiKnownValues?: (() => PiiKnownValueSource | undefined) | undefined;
  connectionStore: ConnectionStoreSqlite | undefined;
  /** D-322 — injected broker transport shared with enrollment. */
  managedOAuthFetch?: ConnectionApiHandlerDeps['managedOAuthFetch'];
  /** D-234 § 234.4 — LATE BINDING for the inbound peer door. The notification
   *  block lands on `executeDeps.preflightNotifier`, which is composed AFTER
   *  this config, so a kernel dispatcher cannot capture it at construction. Same
   *  seam the container-pick and saga wirings use for the same reason. Absent ⇒
   *  the door refuses rather than raising nothing silently. */
  getExecuteDeps?: () => { preflightNotifier?: unknown; auditLog?: unknown; mailFollowUpSend?: import('../../mail-follow-up-send-service.js').MailFollowUpSendService;
    automationRequests?: import('../../ai-automation/automation-requests.js').AutomationRequests;
    mailDraftSends?: import('../../mail-draft-sends.js').MailDraftSends;
    getQuoteSignoffReminderService?: () => import('../../quote-signoff-reminder-service.js').QuoteSignoffReminderService;
    getPurchaseRequests?: () => import('../../purchase-requests.js').PurchaseRequests;
    getDocumentReminders?: () => import('../../document-reminders.js').DocumentReminders;
    inFlightRegistry?: import('../../execute-handler.js').ExecuteHandlerDeps['inFlightRegistry'];
    listSendCapableMailboxes?: import('../../execute-handler.js').ExecuteHandlerDeps['listSendCapableMailboxes'];
    getIntakeReplyDeadlines?: () => import('../../intake-reply-deadlines.js').IntakeReplyDeadlines;
    getCustomerJobPaymentStatementService?: () => import('../../customer-job-payment-statement-service.js').CustomerJobPaymentStatementService;
    getCustomerAccountStatementService?: () => import('../../customer-account-statement-service.js').CustomerAccountStatementService;
    getCustomerAccountPaymentService?: () => import('../../customer-account-payment-service.js').CustomerAccountPaymentService;
    getCustomerAccountPaymentCorrectionService?: () => import('../../customer-account-payment-correction-service.js').CustomerAccountPaymentCorrectionService;
    getCustomerRefundService?: () => import('../../customer-refund-service.js').CustomerRefundService;
    getCustomerInvoiceCreditService?: () => import('../../customer-invoice-credit-service.js').CustomerInvoiceCreditService;
    getCustomerPaymentCorrectionService?: () => import('../../customer-payment-correction-service.js').CustomerPaymentCorrectionService;
    getCustomerPaymentReceiptService?: () => import('../../customer-payment-receipt-service.js').CustomerPaymentReceiptService;
    getQuotePaymentReminderService?: () => import('../../quote-payment-reminder-service.js').QuotePaymentReminderService;
    getCustomerAccountPaymentReminderService?: () => import('../../customer-account-payment-reminder-service.js').CustomerAccountPaymentReminderService;
    getQuoteCompletionReminderService?: () => import('../../quote-completion-reminder-service.js').QuoteCompletionReminderService;
    getBookingWaitlist?: () => import('../../reception-booking-waitlist.js').ReceptionBookingWaitlist;
    mailDraft?: import('../../execute-handler.js').ExecuteHandlerDeps['mailDraft'];
    mailDraftForApproval?: import('../../execute-handler.js').ExecuteHandlerDeps['mailDraftForApproval'];
    kitchenDraftImport?: import('../../execute-handler.js').ExecuteHandlerDeps['kitchenDraftImport'];
    kitchenDraftFromJob?: import('../../execute-handler.js').ExecuteHandlerDeps['kitchenDraftFromJob'];
    kitchenDraft?: import('../../execute-handler.js').ExecuteHandlerDeps['kitchenDraft'];
    mailDraftSaveToMailbox?: import('../../execute-handler.js').ExecuteHandlerDeps['mailDraftSaveToMailbox'];
    preapprovalRequest?: import('../../execute-handler.js').ExecuteHandlerDeps['preapprovalRequest'] } | undefined;
  auditLog: AuditLogStore | undefined;
  keys: KeyManager | undefined;
  connectionNotificationDeps: ConnectionNotificationHandlerDeps | undefined;
  fileStack: FileStack | undefined;
  calendarStack: CalendarStack | undefined;
  sharedStore: SharedStore | undefined;
  /** Intake responses are reachable by recipes only through the owner-only
   *  `form-response-list/get` reads and `form-response-set-state` lifecycle write
   *  kernel operations. Undefined in runtimes without the canonical
   *  FormResponse store, leaving all of those dispatchers absent so the adapter fails
   *  closed with SERVER_NOT_REACHABLE. */
  formResponseStore:
    | Pick<FormResponseStore, 'findById' | 'list' | 'setLifecycleState'>
    | undefined;
  /** D-315 — mail facts, read by recipes through `mail-fact-get` /
   *  `mail-fact-list` (dispatch scope `data.mail`). Undefined in runtimes
   *  without the store, leaving both dispatchers absent so the adapter fails
   *  closed with SERVER_NOT_REACHABLE. */
  mailFactStore: MailFactStore | undefined;
  /** D-348 slice 1 — the app's Forward and its list of an email's files, which
   *  `mail-forward-compose` / `mail-attachments-read` reuse whole. Built where the
   *  mail stack is (`compose-execution-context.ts`); absent leaves both
   *  dispatchers absent, so the adapter answers SERVER_NOT_REACHABLE. */
  mailMessageReads?: {
    readonly message: import('../../collections/mail/message-read.js').MailMessageReadDeps;
    readonly attachments: import('../../collections/mail/message-attachments.js').MailMessageAttachmentDeps;
  };
  /** D-417 slice 2 — the server's one view of any stored file, which `file-describe` / `mail-file-compose` read. A
   *  function: the file stores are assigned after the executor is composed. Absent leaves both dispatchers absent. */
  storedFiles?: () => import('../../file-recipe-reads.js').StoredFileDeps;
  /** D-417 — the virus check `file-scan` runs, over the server's own runs: late, as `getExecuteDeps` is. Undefined
   *  while the server is still starting; absent leaves the dispatcher absent. */
  virusScan?: () => import('../../file-virus-scan.js').VirusScanDeps | undefined;
  /** D-210 Phase C (§4b) — the intake submission store, for the
   *  RESOLVED-POINTER WRITE-BACK on the approve-resume leg.
   *
   *  ⛔ FIXES A LIVE BUG. `reception_form_submission` carries
   *  `resolved_target_kind` / `resolved_target_id`, and
   *  `reception.record.list` reads them to compute a record's `resolved`
   *  pointer — the middle link of the display chain
   *  `record → resolved pointer → destination → data.timeline(id)`. Only
   *  the AUTO-ACCEPT branch ever wrote them. The review path deliberately
   *  leaves them null ("nothing is materialized until the user approves")
   *  and NOTHING wrote them back when the approval actually materialized
   *  the destination — so every reviewed intake read as UNRESOLVED
   *  forever, even with its task / note / calendar event sitting right
   *  there. Retiring auto-accept would make the column permanently dead,
   *  because it would remove the last writer.
   *
   *  Absent ⇒ no write-back (the materialize still succeeds). */
  intakeFormSubmissionStore?: Pick<FormSubmissionStore, 'markProcessed'>;
  /** D-201 Slice 4 — active-run/binding-scoped decoded event reader. Optional
   * because dbless/CLI harnesses do not compose the ingress substrate. */
  webhookEventReader?: ScopedWebhookEventReader | undefined;
  contactStore: ContactStore | undefined;
  /** Optional existing-store readers for the zero-AI contact relationship
   * projection. The dispatcher is present whenever the ordinary ContactStore
   * or this narrower contact reader is present; missing family stores surface
   * as explicit unavailable coverage. */
  businessContextWorkEntityStore?: Pick<
    WorkEntityStore,
    'summarizeContactRelationships' | 'listSources'
  > | undefined;
  businessContextContactStore?: Pick<
    ContactStore,
    'resolveCanonicalEmail' | 'get' | 'addressSet' | 'countCompanyPeers'
  > | undefined;
  businessContextCrmMirrorStore?: Pick<CrmRecordMirrorStore, 'listByRef' | 'list'> | undefined;
  /** Optional table-only calendar reader for runtimes (notably stdio MCP) that
   * intentionally do not compose a provider-owning CalendarStack. */
  businessContextCalendars?: ContactBusinessContextCalendarReader | undefined;
  getBoundCrmSources?: (() => readonly ContactBusinessContextCrmSource[]) | undefined;
  annotationDeps: AnnotationRpcDeps | undefined;
  db: Database.Database | undefined;
  recordsStore?: import('../../records/store.js').RecordsStore;
  annotationStore: AnnotationStore | undefined;
  enrichmentStore: EnrichmentStore | undefined;
  /** D-239 — the enrichment cascade engine, for the mail write-back's
   *  delete path. Distinct from `enrichmentStore` above: the store holds
   *  the rows, the cascade decides what a source delete does to the rows
   *  that DEPEND on them (`dependent` policies delete, `aggregate` ones
   *  mark for recompute). Optional in the same way `annotationStore` is —
   *  a dbless / MCP-only boot composes neither, and a mail delete there
   *  removes the row with nothing downstream to clean up. */
  enrichmentCascade:
    | Pick<CascadeEngine, 'cascadeForSourceDelete'>
    | undefined;
  /** D-187 AMENDMENT — the per-(bound contract) read-grant resolver, for the
   *  recipe-channel enrichment-list + timeline-read dispatchers' read-grant resolution.
   *  Constructed once at the serve/cli composition site over the real contract store;
   *  `undefined` ⇒ the author-default checker (registry defaults). */
  readGrantResolver: GatedReadGrantResolver | undefined;
  notificationChannelDispatchers:
    | Record<NotificationChannel, NotificationChannelDispatcher>
    | undefined;
  /** An installed recipe's name, which signs the notices it sends (`NotificationDeps.recipeNameOf`). */
  notificationRecipeName?: (recipe_id: string) => string | undefined;
  ownerSurfaceLink?: (recipe_id: string) => string | undefined;
  housekeepingState: HousekeepingStateStore | undefined;
  engagementRateControlStore: EngagementRateControlStore | undefined;
  situationQuery?: NonNullable<KernelDispatchers['situationQuery']>;
  situationAccess?: import('../../situations/access.js').SituationAccess;
  workEntityDispatchers: WorkEntityDispatchers | undefined;
  /** D-324 — the `core.reminder.*` dispatchers, over the reminders store.
   *  Absent (dbless harness) ⇒ the ops answer SERVER_NOT_REACHABLE. */
  reminderDispatchers?: ReminderDispatchers | undefined;
  getApprovalWorkflowExecuteDeps?: (() => import('../../execute-handler.js').ExecuteHandlerDeps | undefined) | undefined;
  /** D-173 P1-dispatch — the per-pair work-entity store the reception
   *  projection materialises task / note / commitment / project through (the
   *  destination Source by `top_tier_kind`). Together with the canonical
   *  FormResponse store, it backs the `receptionMaterialize`
   *  kernel dispatcher (the LOCAL dispatch target the catalog gateway routes a
   *  reception op's `materialize` to on approve-resume — D-173 I-2). Absent
   *  (dbless harness) → the dispatcher stays unwired and the kernel adapter
   *  surfaces `SERVER_NOT_REACHABLE` for `reception-materialize`. This is the
   *  SAME store `composeReceptionInboxDeps` (R2 INT-3) binds its
   *  `projectReception` effect over, so the gate-held op and the inbox-side
   *  effect materialise identically. */
  receptionProjectionWorkEntityStore: ReceptionProjectionWorkEntityStore | undefined;
  /** D-173 P1-dispatch — the `contact.upsert` path the reception projection's
   *  `contact`-kind branch writes through (NOT a Source). Present only when a
   *  contact-kind reception can run; a contact projection without it
   *  fail-closes inside `runReceptionProjection`. */
  receptionProjectionContactDeps: ContactRpcDeps | undefined;
  /** D-210 — the merged sealed scheduling-submission store. The booking mint
   *  opens it server-side for the original slot and visitor provenance, then
   *  verifies the caller-bound request/booking pair before writing. */
  receptionProjectionBookingStore: FormSubmissionStore | undefined;
  /** D-210 WS3 — the `contact` branch's sealed-visitor-email resolver. An
   *  INTAKE targeting a contact carries no email in its held payload; the
   *  projection resolves it server-side from the submission id in provenance.
   *  Absent ⇒ an intake→contact projection fail-closes inside
   *  `runReceptionProjection` (never an unkeyed identity write). */
  resolveSealedVisitorEmail: ReceptionSealedVisitorEmailResolver | undefined;
  /** D-210 A.2 / slice 3b — the booking-entity store the SCHEDULING projection
   *  branch writes through. `readBooking` is the I-4 anchor read (the row the
   *  mint would write), `writeBooking` the materialization itself.
   *
   *  ⚠ The reasoning here INVERTED in 3b and the old note read the other way:
   *  it said this must not fold into `receptionProjectionWorkEntityStore`
   *  because "the projection does not project bookings — a booking is a
   *  COMPANION to the calendar event, not an alternative destination". A.2 made
   *  a booking exactly that: the destination, with no event beside it. It stays
   *  separate now for a different and narrower reason — the scheduling branch
   *  needs the sealed-row opens that the generic work-entity arm must not have.
   *
   *  Absent ⇒ a reservation projection fail-closes (never a silent drop). */
  receptionBookingMintStore?: Pick<WorkEntityStore, 'writeBooking' | 'readBooking'> | undefined;
  /** D-210 slice 3 — the endpoint registry, read by the mint for the endpoint's
   *  owner-authored `display_name` (the booking's title). Absent ⇒ the generic
   *  fallback title; never the drain's visitor-name-carrying statement. */
  receptionEndpointRegistryStore?:
    | Pick<PublicEndpointRegistryStore, 'findById'>
    | undefined;

  /** D-210 §7 — derive the booking-PII AEAD key from the reception sub-DEK,
   *  for the `notify-booking-visitor` dispatcher's server-side open of the
   *  sealed `visitor_email`. THROWS when the FileVault is locked (mirrors
   *  `wire-reception-substrate.ts`'s `getSchedulingBookingPiiKey`). Optional
   *  (unlike the booking store above) because the dispatcher self-guards on
   *  all three deps — absent ⇒ `notify-booking-visitor` stays unwired. */
  // ⚠ RENAMED with the table: the booking blob seals under the FORM key now
  // (`booking-blob.ts`). Keeping the old name would have left a seam whose
  // name no longer describes what it hands back.
  getFormSubmissionPiiKey?: (() => Uint8Array) | undefined;

  /** D-169 P0 follow-on — late-bound bridge dispatcher accessor.
   *  Threads onto `ServerExecutorConfig.bridgeDispatcherRef` so the
   *  executor's DOM adapter materialises when the boot site publishes
   *  the live dispatcher (after `createWebSocketUpgrade` returns).
   *  Optional — when omitted the dom adapter slot falls through to the
   *  registry's `unsupported('dom', ...)` placeholder. */
  getBridgeDispatcher?: () => BridgeDispatcher | undefined;
  /** D-410 slice 3 — the AI automation service behind `core.mail.hand-to-ai-automation`, late-bound: it is composed with the
   *  chat and the mail work, after this config. Absent, or unpublished ⇒ the step refuses. */
  getAiAutomation?: () => import('../../ai-automation/ai-automation-service.js').AiAutomationService | undefined;
}

/** Build the OAuth2-refresh write-back callback shared by the `connection.api`
 *  + `connection.mcp` handler deps. Both feed the SAME `createEnsureFreshAuth`
 *  gate, so a rotated token must persist identically regardless of kind. Re-encodes
 *  via the `connection` sub-DEK used at enrollment and upserts the row,
 *  PRESERVING `subresource_path` — a 401-triggered refresh must never reset the
 *  sub-resource scope to NULL (a silent permission-boundary widening; D-165
 *  P3.path-picker). Single source so that invariant can't drift between kinds. */
type EncodeAuthForStorage = (typeof import('../../connection-handler.js'))['encodeAuthForStorage'];

const makeRefreshPersistAuth = (
  connectionStore: ConnectionStoreSqlite,
  encodeAuthForStorage: EncodeAuthForStorage,
  keyProvider: Parameters<EncodeAuthForStorage>[2],
  decodeAuthFromStorage: (typeof import('../../connection-handler.js'))['decodeAuthFromStorage'],
): ConnectionApiHandlerDeps['persistAuth'] =>
  async (row, newAuth, configPatch) => {
    if (newAuth.type === 'oauth2_refresh' && newAuth.native_credential_id) {
      await persistNativeOAuthRenewal({ store: connectionStore, encode: encodeAuthForStorage, decode: decodeAuthFromStorage,
        key: keyProvider, now: Date.now }, row, newAuth, configPatch);
      return;
    }
    const auth_ciphertext = await encodeAuthForStorage(
      newAuth,
      { kind: row.kind, name: row.name },
      keyProvider,
    );
    if (connectionStore.persistRefreshedAuth) {
      if (!connectionStore.persistRefreshedAuth(row, auth_ciphertext, Date.now(), configPatch)) {
        throw new Error('The connection changed during credential refresh.');
      }
      return;
    }
    let config_json = row.config_json;
    if (configPatch !== undefined) {
      const parsed: unknown = JSON.parse(row.config_json);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`connection '${row.name}' has malformed config_json`);
      }
      config_json = JSON.stringify({
        ...(parsed as Record<string, unknown>),
        base_url: configPatch.base_url,
      });
    }
    connectionStore.upsert({
      kind: row.kind,
      name: row.name,
      ...(row.subtype !== undefined ? { subtype: row.subtype } : {}),
      display_name: row.display_name,
      ...(row.publisher_id !== undefined ? { publisher_id: row.publisher_id } : {}),
      config_json,
      auth_ciphertext,
      enrolled_at: row.enrolled_at,
      updated_at: Date.now(),
      ...(row.last_used_at !== undefined ? { last_used_at: row.last_used_at } : {}),
      ...(row.health_json !== undefined ? { health_json: row.health_json } : {}),
      ...(row.subresource_path !== undefined ? { subresource_path: row.subresource_path } : {}),
      // granted-scopes — preserve the vendor-granted coverage set across a
      // 401-triggered refresh restamp, same invariant as subresource_path:
      // dropping it wipes the set to NULL → pack-readiness false-negative.
      ...(row.granted_scopes_json !== undefined ? { granted_scopes_json: row.granted_scopes_json } : {}),
    });
  };

/** D-318 follow-up 11 — the folders a connected folder's stored files lie in, one of the two ways a save and "My
 *  folders" know the folders inside it (`foldersInside`). */
const foldersOfFiles = async (
  deps: ComposeExecutorConfigDeps,
): Promise<(slug: string, max: number) => readonly string[]> => {
  const { foldersOfStoredFiles } = await import('../../collections/file/watched-folder-collection.js');
  return (slug, max) => (deps.db ? foldersOfStoredFiles(deps.db, slug, max) : []);
};

/** D-417 slice 2 — waits for a connected folder's file that is still being written, before its bytes are taken. */
const folderFileSettler = async (
  deps: ComposeExecutorConfigDeps,
): Promise<(file_id: string) => Promise<import('../../collections/file/folder-file-settle.js').FolderFileSettled>> =>
  (await import('../../collections/file/folder-file-settle.js')).folderFileSettler(deps.fileStack);

/** Compose the executor config. Async because the
 *  `connection.api` / `connection.mcp` IIFEs `await import(...)` the
 *  connection-handler module verbatim (pre-extraction did the same at
 *  the top-level `await`-allowed module scope of `bin.ts`). The
 *  caller in `bin.ts` invokes via `await composeExecutorConfig(...)`. */
/** D-244 — the dep bundle both csv kernel ops take.
 *
 *  🔑 The READ is the same one `markdownTemplateRender` uses, deliberately: a
 *  stored file should have one gated read path, not one per consumer. The INGEST
 *  mirrors `file-persist`'s keying — the discriminator is the CONTENT hash
 *  rather than the filename, so two different filters over one sheet never
 *  collide on a record and an identical re-filter stays idempotent. */
const csvFileDeps = async (
  deps: ComposeExecutorConfigDeps,
  run_id?: string,
  step_id?: string,
  maxBytes?: number,
): Promise<import('../../collections/file/csv-filter-handler.js').CsvFilterDeps> => {
  const { handleFileRead } = await import('../../collections/file/file-read-handler.js');
  const { createHash } = await import('node:crypto');
  const remote = deps.getRemoteFileReadDeps?.();
  const stack = deps.fileStack;
  return {
    reader: {
      readFile: (readInput) => handleFileRead(
        {
          registry: deps.collectionRegistry,
          blobs: deps.cacheBlobs!,
          ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
          ...(remote ? { remote } : {}),
        },
        readInput,
        undefined,
        maxBytes === undefined ? undefined : { maxBytes },
      ),
    },
    // D-245 — the `{slug, path}` address. ⛔ NEVER WIRED UNTIL 2026-09-23: the
    // handler took an optional `instanceReader`, only its tests supplied one, and
    // every named-file CSV op on a real server failed "needs a paired server" —
    // `search-spreadsheet-onedrive` searches its named cache, so its search step
    // could not succeed. The read is `core.storage.file.read`'s own (the file
    // stack's live adapter, under the instance's read capability), wrapped inside
    // the CSV op: the recipe needs no file-read step and no second grant. What it
    // does face is the `data.file` fence, which `deriveDispatchScope` now applies
    // to the CSV ops as it does to `file.read`.
    ...(stack
      ? { instanceReader: { readInstanceFile: (where) => stack.kernelDispatchers.fileRead(where) } }
      : {}),
    ingest: async ({ bytes, filename, mime_type }) => {
      const collection = deps.collectionRegistry.get('file', 'received') as
        | { ingest?: (i: Record<string, unknown>) => Promise<{ record_id: string }> }
        | undefined;
      if (!collection || typeof collection.ingest !== 'function') {
        throw new Error('csv-filter: data.file.received collection is not registered');
      }
      const content_hash = createHash('sha256').update(bytes).digest('hex');
      const record = await collection.ingest({
        bytes,
        filename,
        mime_type,
        content_hash,
        origin: 'tool_output',
        source_id: `${run_id ?? 'csv'}:${step_id ?? 'filter'}:${content_hash}`,
      });
      return { record_id: record.record_id };
    },
  };
};

export const composeExecutorConfig = async (
  deps: ComposeExecutorConfigDeps,
): Promise<ServerExecutorConfig> => {
  // D-187 AMENDMENT — the per-(bound contract) read-grant resolver for the
  // recipe-channel enrichment-list + timeline-read dispatchers (threaded from the real
  // contract store at the serve/cli composition site). It gates to standing policy
  // contracts (active, non-grant) before honouring grant rows — the SAME gate the
  // overlay applies for the native tools. The dispatchers resolve against the enclosing
  // recipe's bound contract (the per-dispatch `origin_contract_id`); absent / a grant
  // id ⇒ the author-default checker (registry defaults).
  const readGrantResolver = deps.readGrantResolver;
  // The pack's staff recipes are a separate app surface. A general recipe.run
  // permission cannot stand in for either explicit grant. Check again here
  // after a pending decision resumes, immediately before opening a campaign.
  const deskGrants=deps.contractStore && createContractGrantEntryStore(deps.contractStore);
  const sharedCampaign=(authority:{contract_id:string;recipe_id:string},write:boolean)=>{
    const id=authority.contract_id;
    const granted=(recipe:string,op:string)=>deskGrants?.get(id,recipeGrantEntry('recued-core',recipe))===true
      && deskGrants.get(id,op)===true;
    const growth=deps.getExecuteDeps?.()?.automationRequests?.growth;
    const company=authority.recipe_id===(write?'decide-audience-company':'read-audience-companies');
    const read=company?'read-audience-companies':'read-audience-review';
    const decide=company?'decide-audience-company':'decide-audience-find';
    if (!growth || authority.recipe_id!==(write?decide:read)
      || !granted(read,'core.work-entity.campaign.review')
      || (write && !granted(decide,'core.work-entity.campaign.decide')))
      throw new RpcError('forbidden','Check the Marketing Desk recipe and operation permissions.',403);
    return company ? {read:growth.companyRead,decide:growth.companyDecide}
      : {read:growth.deskReview,decide:growth.deskDecide};
  };
  const kernelReadGrants = (input: { origin_contract_id?: string; origin_execution_source?: ExecutionSource;
    contract_dispatch_reservation?: object }) =>
    input.origin_execution_source && readGrantResolver?.resolveForDispatch
      ? readGrantResolver.resolveForDispatch(input.origin_execution_source, input.contract_dispatch_reservation)
      : readGrantResolver?.resolveForContract(input.origin_contract_id);

  const documentReminders = () => {
    const reminders = deps.getExecuteDeps?.()?.getDocumentReminders?.();
    if (!reminders) throw new RpcError('not_configured', 'This server cannot make an upload link for a client yet, so nothing was sent.', 503);
    return reminders;
  };

  /** D-239 — deps for the mail write-back dispatcher.
   *
   *  The interesting member is `deleteLocalRecord`, which delegates to
   *  `handleCollectionDeleteRecord` — the SAME function backing the
   *  `collection.deleteRecord` rpc. That reuse is not tidiness, it is the
   *  fix for a specific hole: `bridgeEnrichmentCascade` filters `deleted`
   *  warehouse events to calendar + platform-reference scopes, so a mail
   *  delete that merely dropped the row and emitted an event would run NO
   *  cascade at all and leave every enrichment + annotation keyed to that
   *  message pointing at nothing. The rpc handler already fires both
   *  cascades; routing through it means the write-back and the rpc can
   *  never drift on what "delete a mail record" cleans up. */
  const mailDispatcherDeps = () => ({
    registry: deps.collectionRegistry,
    deleteLocalRecord: async (slug: string, record_id: string): Promise<void> => {
      const { handleCollectionDeleteRecord } = await import(
        '../../collections/collection-handler.js'
      );
      await handleCollectionDeleteRecord(
        {
          registry: deps.collectionRegistry,
          ...(deps.annotationStore
            ? {
                annotationCascade: (col: string, id: string) =>
                  deps.annotationStore!.cascadeDelete(col, id),
              }
            : {}),
          ...(deps.enrichmentCascade
            ? {
                enrichmentCascadeOnDelete: (scope, id) =>
                  deps.enrichmentCascade!.cascadeForSourceDelete(scope, id),
              }
            : {}),
        },
        { platform: 'mail', slug, record_id },
      );
    },
  });

  const createCustomerAccessLifecycle = async () => {
    if (!deps.sellerStore || !deps.contractStore || !deps.inboundTokenStore) {
      throw new Error('customer-access unavailable — seller lifecycle stores are not wired');
    }
    const [
      { createSellerCustomerAccessLifecycle },
      {
        createSellerCustomerClaimSupport,
        deliverSellerCustomerClaimEmail,
        readSellerCustomerAfterClaimDelivery,
      },
    ] = await Promise.all([
      import('../../seller/customer-access-lifecycle.js'),
      import('../../seller/customer-claim-delivery.js'),
    ]);
    const claimSupport = createSellerCustomerClaimSupport({
      ...(deps.getSellerPublicBaseUrl
        ? { getPublicBaseUrl: deps.getSellerPublicBaseUrl }
        : {}),
      ...(deps.llmManager ? { llmManager: deps.llmManager } : {}),
    });
    const lifecycle = createSellerCustomerAccessLifecycle({
      sellerStore: deps.sellerStore,
      contractStore: deps.contractStore,
      grantEntryStore: createContractGrantEntryStore(deps.contractStore),
      inboundTokenStore: deps.inboundTokenStore,
      ...(deps.sellerClaimStore ? { sellerClaimStore: deps.sellerClaimStore } : {}),
      ...(deps.sellerOrderStore ? { orderStore: deps.sellerOrderStore } : {}),
      buildClaimPayload: claimSupport.buildClaimPayload,
      requireClaimOnTokenIssue: true,
      mintedBy: `kernel:${deps.serverInstanceId}:customer-access`,
      now: () => Date.now(),
      transaction: (fn) => deps.contractStore!.transaction(fn),
    });
    return {
      lifecycle,
      toPublicClaim: claimSupport.toPublicClaim,
      deliverSellerCustomerClaimEmail,
      readSellerCustomerAfterClaimDelivery,
    };
  };
  const mcpCallbackContractDefinitions = deps.contractStore
    ? createContractDefinitionStore(deps.contractStore)
    : undefined;

  /** The owner's zone: their setting, else this computer's. Read each time, so that a change counts at once. */
  const ownerTimeZone = (): string => resolveServerTimeZone(
    deps.db ? createServerTimeZoneStore(deps.db).read() : null, Intl.DateTimeFormat().resolvedOptions().timeZone);

  return {
    manifests: deps.manifests,
    ...(deps.calendarStack ? { prepareLocalCalendarUpdate: (input: Parameters<NonNullable<ServerExecutorConfig['prepareLocalCalendarUpdate']>>[0]) =>
      deps.calendarStack!.prepareLocalUpdate(input as Parameters<typeof deps.calendarStack.prepareLocalUpdate>[0]) } : {}),
    resourceReview: createResourceReviewHooks({
      manifest: slug => deps.manifests.get(slug) ?? undefined,
      ...(deps.calendarStack ? { calendar: deps.calendarStack.reviewMutation,
        calendarEventOf: (id: string) => calendarEventOfRecordId(() => deps.collectionRegistry, id) } : {}),
      ...(deps.recordsStore ? { records: deps.recordsStore } : {}),
    }),
    vault: deps.baseVault,
    llmConfig: deps.llmConfig,
    resolveLlmConfig: deps.resolveLlmConfig,
    ...(deps.llmManager?.aiConnections ? { connectedAi: deps.llmManager.aiConnections.complete } : {}),
    // D-169 P0 follow-on — DOM-runner accessor. Forwarded onto the
    // executor config so server-executor wires the bridge-bound DOM
    // adapter when the boot site has published a live dispatcher.
    ...(deps.getBridgeDispatcher
      ? { bridgeDispatcherRef: deps.getBridgeDispatcher }
      : {}),
    // D-335 slice AP — the owner's files, for a browser step's download (and, slice AQ, upload): the
    // `data.file.received` collection, looked up when a step uses it, as the CSV Toolkit's ingest is.
    browserFiles: createBrowserFiles(
      () => deps.collectionRegistry.get('file', 'received') as BrowserFilesCollection | undefined,
      (id, selected) => deps.db && deps.fileStack ? importedUploadFolder(deps.db, deps.fileStack.instances, id, selected) : undefined,
    ),
    // Shared with housekeeping (`llmQuota` declared near llmConfig setup)
    // so per-source cooldowns + free-pool round-robin survive across
    // both recipe runs and AI-driven housekeeping cycles.
    llmQuota: deps.llmQuota,
    checkTokenBudget: deps.llmManager
      ? (expected) => deps.llmManager!.isOverBudget(expected)
      : undefined,
    onTokenUsage: deps.llmManager
      ? (tokens) => {
          const run = currentRunAbortContext();
          if (run?.run_id) deps.llmManager!.addUsage(tokens, { kind: 'recipe',
            ...(run.budget_schedule ? { schedule: run.budget_schedule } : {}) });
          else deps.llmManager!.addUsage(tokens);
        }
      : undefined,
    // D-250 § D — the run-scoped half of the same provider result.
    // ⛔ NOT GATED ON `llmManager`, unlike the two hooks above it. Those feed
    // the daily budget counter, which lives on the manager and is meaningless
    // without it; this feeds an AUDIT field, which is wanted on every server
    // that runs recipes — including one with no budget configured, which is the
    // default. Gating it on the manager would have shipped the field silently
    // empty on exactly the installs least likely to notice.
    runTokenUsage: deps.runTokenUsage ?? createRunTokenUsageSink(),
    // D-316 amendment — the run cache is built ONCE PER CONFIG, like the token
    // sink above: the AI adapter and the execute handler must share it, or each
    // would build its own matcher for the same run.
    ...(deps.piiKnownValues
      ? {
          piiKnownValues: deps.piiKnownValues,
          piiKnownValuesRuns: createRunKnownValues(deps.piiKnownValues),
        }
      : {}),
    ownerClock: () => { const time_zone = ownerTimeZone(); return { day: ownerDay(Date.now(), time_zone), time_zone }; },
    cacheStore: deps.cacheStore,
    instanceId: deps.serverInstanceId,
    cacheMaxBytes: 1024 * 1024 * 1024, // 1 GB default
    // D-125 P3.1 — connection adapter store reference. The SQLite-
    // backed store from P1.2 doubles as the adapter's lookup surface;
    // server-executor materialises the connection adapter when this is
    // set. Absent in dbless harnesses → the registry slot stays at D-126's
    // kind-named `unsupported('connection')` default, which reports the
    // unwired store rather than claiming the adapter has not shipped.
    ...(deps.connectionStore ? { connectionStore: deps.connectionStore } : {}),
    // D-125 P3.2 — audit sink for connection adapter dispatch. When both
    // the connection store and the audit log are present, server-executor
    // wires the per-dispatch emitter that lands one `connection_<kind>`
    // activity row per call. `auditLog` is undefined in dbless harnesses;
    // the emitter wiring degrades gracefully (no row, no error).
    ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
    // D-125 P4.1 — `connection.api` per-kind handler deps. Closes over
    // the same connection sub-DEK keyProvider used by enrollment so
    // decode + OAuth2-refresh re-encode round-trip through the same
    // AEAD pipeline. `persistAuth` writes via the store directly (we're
    // already in the same process as the rpc handlers). The keyProvider
    // is wired whenever a key manager exists: until the vault is
    // unlocked, decode/encode throw `locked`. ⛔ It used to be gated on
    // the COMPOSE-time state, which kept a new server's whole first
    // session in the base64-JSON fallback even after pairing unlocked
    // the vault (driven live 2026-10-08).
    // Absent connectionStore → handler stays unwired (api dispatch
    // surfaces P3.1's `INGREDIENT_ADAPTER_ALL_FAILED` placeholder).
    ...(deps.connectionStore
      ? {
          connectionApi: await (async (): Promise<ConnectionApiHandlerDeps> => {
            const { decodeAuthFromStorage, encodeAuthForStorage } = await import('../../connection-handler.js');
            const keyProvider = deps.keys ? deps.keys.keyProvider('connection') : undefined;
            return {
              ...(deps.managedOAuthFetch ? { managedOAuthFetch: deps.managedOAuthFetch } : {}),
              decodeAuth: row => decodeCurrentNativeOAuth({ store: deps.connectionStore!, decode: decodeAuthFromStorage, key: keyProvider }, row),
              observeAccess: createConnectionAccessObserver({ store: deps.connectionStore!,
                decode: row => decodeAuthFromStorage(row.auth_ciphertext, row, keyProvider) }),
              ...(deps.db ? { onCallsLeft: vendorWaits(deps.db).noteCalls } : {}),
              withAuthRenewal: (row, run) => withCurrentConnectionRenewal(deps.connectionStore!, row, run),
              // Shared with connection.mcp via `makeRefreshPersistAuth` (the
              // `subresource_path` carry-forward invariant lives there).
              persistAuth: makeRefreshPersistAuth(
                deps.connectionStore!,
                encodeAuthForStorage,
                keyProvider,
                decodeAuthFromStorage,
              ),
              // D-218 — the swallowed-write signal. Absent in a dbless harness,
              // which keeps the old silent behaviour there rather than
              // inventing a sink.
              ...(deps.auditLog
                ? {
                    onPersistFailure: makeConnectionCredentialPersistFailureSink(deps.auditLog),
                    onRuntimeBaseIssue: makeConnectionRuntimeBaseIssueSink(deps.auditLog),
                  }
                : {}),
              // D-216 — the byte reader for `bind.upload` ops.
              ...(deps.readFileBytes ? { readFileBytes: deps.readFileBytes } : {}),
              // D-217 — the ranged reader for a chunked upload's APPEND.
              ...(deps.readUploadChunk ? { readUploadChunk: deps.readUploadChunk } : {}),
              // D-217 — and the staging it reads from: stage before the walk,
              // dispose after it.
              ...(deps.uploadStaging ? { uploadStaging: deps.uploadStaging } : {}),
            };
          })(),
          // D-125 P4.2 — `connection.mcp` per-kind handler deps. Reuses the
          // same connection sub-DEK keyProvider as P4.1. `persistAuth` mirrors
          // the api handler's (shared `makeRefreshPersistAuth`) so the
          // OAuth2-refresh gate persists a rotated token for MCP connections
          // too. Pool eviction uses `MCP_CLIENT_IDLE_TIMEOUT_MS` (5 min).
          connectionMcp: await (async (): Promise<ConnectionMcpHandlerDeps> => {
            const { captureToolProgressReporter } = await import('../../execution/tool-progress.js');
            const { decodeAuthFromStorage, encodeAuthForStorage } = await import('../../connection-handler.js');
            const { createWsConnect } = await import('../../mcp-ws-connector.js');
            const { createStdioSpawn } = await import('../../mcp-stdio-spawner.js');
            const { mcpConnectionFetch } = await import('../../mcp-connection-trust.js');
            const { assertGeneratedMcpToolCurrent } = await import('../../connection-mcp-gate.js');
            const { mcpTrafficHealthJson } = await import('../../mcp-tool-observation.js');
            const keyProvider = deps.keys ? deps.keys.keyProvider('connection') : undefined;
            return {
              fetchForConnection: mcpConnectionFetch,
              assertToolCurrent: (record, call) => {
                if (call.stepMeta?.surface_dispatch !== true) return;
                assertGeneratedMcpToolCurrent(slug => deps.manifests.get(slug), {
                  kind: 'mcp', record: deps.connectionStore?.get('mcp', record.name) ?? record,
                  params: call.input, call,
                });
              },
              decodeAuth: (row) =>
                decodeAuthFromStorage(
                  row.auth_ciphertext,
                  { kind: row.kind, name: row.name },
                  keyProvider,
                ),
              persistAuth: makeRefreshPersistAuth(
                deps.connectionStore!,
                encodeAuthForStorage,
                keyProvider,
                decodeAuthFromStorage,
              ),
              // D-232 § 22 — REAL TRAFFIC WRITES HEALTH. Without this the field is
              // a manual snapshot: a connection that has failed every call for a
              // week still reads `ok` from whenever someone last pressed probe,
              // and anything consulting it (retry, fail-fast, the Connections
              // panel) is consulting nobody's opinion.
              // ⚠ `setHealth` is a single-column UPDATE precisely so this cannot
              // race the `persistAuth` credential rotation directly above — a
              // read-modify-write here would run that race on EVERY dispatch.
              persistHealth: async (name: string, health: ConnectionHealth) => {
                if (deps.connectionStore === undefined) {
                  // ⛔ NEVER SILENT. An optional-chained no-op here is the exact
                  // fake-seam shape this whole feature exists to remove.
                  console.warn('[connection-health] no connectionStore; health not written');
                  return;
                }
                const current = deps.connectionStore.get('mcp', name);
                if (current) deps.connectionStore.setHealth('mcp', name, mcpTrafficHealthJson(current.health_json, health));
              },
              ...(deps.auditLog
                ? { onPersistFailure: makeConnectionCredentialPersistFailureSink(deps.auditLog) }
                : {}),
              // B3a — websocket transport (D-125 §920). The `ws`-backed
              // connector sets the bearer in the upgrade handshake +
              // refuses cross-origin redirects (SSRF). The watch-poll mcp
              // handler inherits this via the same connectionMcp deps.
              wsConnect: createWsConnect(),
              // B3b — stdio transport (D-125 §921). The child_process-backed
              // spawner uses shell:false + a curated minimal env. The command
              // is user-enrolled (Settings → Connections), never pack-injected.
              spawnStdioMcp: createStdioSpawn(),
              captureProgress: captureToolProgressReporter,
            };
          })(),
          // D-177 P2b / D-228 slice 4 — per-tool TIER gate for the kernel
          // connection-mcp-{read,write} dispatch surfaces. No-op for every other
          // slug; absent without a db (dbless harness).
          //
          // ⛔⛔ IT NO LONGER READS THE CHAT PRESENTATION STORE. The tier used to
          // come from `tool_overrides`; it now comes from the pack operation the
          // tool is dispatched through, resolved through the SAME contract rows
          // the door reads. So the gate needs the contract store (for the
          // connection→catalog binding AND the owner's ruling) and the manifest
          // registry — both threaded here rather than re-derived, so the gate
          // cannot disagree with the dispatcher about what is installed.
          //
          // ⚠ Resolution stays LAZY inside the gate: this config composes before
          // the stores are guaranteed populated, and an eager read would crash a
          // fresh-db boot (the D-164 trust-store lesson).
          ...(deps.db
            ? await (async () => {
                const { createConnectionMcpGateFromDb } = await import(
                  '../../connection-mcp-gate.js'
                );
                return {
                  connectionGateDispatch: createConnectionMcpGateFromDb(deps.db!, {
                    ...(deps.contractStore ? { contractStore: deps.contractStore } : {}),
                    getManifest: (slug: string) => deps.manifests.get(slug),
                  }),
                };
              })()
            : {}),
          // D-125 P4.3 — `connection.notification` per-kind handler deps.
          // Hoisted to `connectionNotificationDeps` above so the kernel
          // `notification-send` dispatcher bridge (built next) can share
          // the same handler instance.
          ...(deps.connectionNotificationDeps
            ? { connectionNotification: deps.connectionNotificationDeps }
            : {}),
        }
      : {}),
    // D-103 Phase A + D-106 Phase D: kernel ingredients dispatch to
    // in-process handlers. Ext-side rpc routing for the same slugs
    // lands in `packages/ingredients/src/kernel.ts` (switched on
    // the same slug list; the ext implementation rpcs to the paired
    // server).
    kernelDispatchers: {
      customerRefundCorrect: async (input,meta) => {
        const getService=deps.getExecuteDeps?.()?.getCustomerRefundService;
        if (!getService) throw new RpcError('not_configured','Customer refund corrections are unavailable.',503);
        return getService().applyCorrection(input,meta);
      },
      customerRefundApply: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerRefundService;
        if (!getService) throw new RpcError('not_configured','Customer refunds are unavailable.',503);
        return getService().apply(input,meta);
      },
      customerCreditCorrect: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerInvoiceCreditService;
        if (!getService) throw new RpcError('not_configured','Customer credit corrections are unavailable.',503);
        return getService().applyCorrection(input,meta);
      },
      customerInvoiceCredit: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerInvoiceCreditService;
        if (!getService) throw new RpcError('not_configured','Customer invoice credits are unavailable.',503);
        return getService().apply(input,meta);
      },
      customerAccountPaymentCorrect: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerAccountPaymentCorrectionService;
        if (!getService) throw new RpcError('not_configured','Customer account payment corrections are unavailable.',503);
        return getService().apply(input,meta);
      },
      customerAccountPaymentApply: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerAccountPaymentService;
        if (!getService) throw new RpcError('not_configured','Customer account payments are unavailable.',503);
        return getService().apply(input,meta);
      },
      customerPaymentCorrect: async (input,meta) => {
        const getService = deps.getExecuteDeps?.()?.getCustomerPaymentCorrectionService;
        if (!getService) throw new RpcError('not_configured','Customer payment corrections are unavailable.',503);
        return getService().apply(input,meta);
      },
      ...(deps.db && deps.getApprovalWorkflowExecuteDeps ? {
        approvalWorkflowContinue: async (input) => {
          const { composeApprovalWorkflowContinuation } = await import('../../compose-approval-workflow-service.js');
          return composeApprovalWorkflowContinuation(deps.db!, deps.getApprovalWorkflowExecuteDeps!,
            { resolved: deps.workEntityDispatchers?.approvalWorkResolved })(input);
        },
      } : {}),
      ...(deps.db && deps.recordsStore && deps.receptionProjectionWorkEntityStore?.writeTask ? {
        quoteCompletionReview: async (input) => {
          const { createQuoteSignoffService, quoteSignoffManifestReader } = await import('../../quote-signoff-service.js');
          const { createQuoteCompletionService } = await import('../../quote-completion-service.js');
          const { createWorkEntityStore } = await import('../../storage/work-entity-store.js');
          const manifest = await quoteSignoffManifestReader((slug) => deps.manifests.get(slug));
          const work = { readTask: createWorkEntityStore(deps.db!).readTask,
            writeTask: (task: import('@recued/contracts').Task, now: number) => deps.receptionProjectionWorkEntityStore!.writeTask!(task, now) };
          const signoffs = createQuoteSignoffService({ db: deps.db!, records: deps.recordsStore!, manifest, work, now: Date.now });
          return createQuoteCompletionService({ db: deps.db!, signoffs, work, now: Date.now }).review(input);
        },
        quoteSignoffRelease: async (input) => {
          const { createQuoteSignoffService, quoteSignoffManifestReader } = await import('../../quote-signoff-service.js');
          const { createWorkEntityStore } = await import('../../storage/work-entity-store.js');
          const manifest = await quoteSignoffManifestReader((slug) => deps.manifests.get(slug));
          return createQuoteSignoffService({ db: deps.db!, records: deps.recordsStore!,
            manifest,
            work: { readTask: createWorkEntityStore(deps.db!).readTask,
              writeTask: (task, now) => deps.receptionProjectionWorkEntityStore!.writeTask!(task, now) }, now: Date.now,
          }).release(input);
        },
      } : {}),
      ...(deps.fileStack?.kernelDispatchers ?? {}),
      ...(deps.calendarStack?.kernelDispatchers ?? {}),
      // D-115 Phase 6 — unified watcher dispatcher slot: time,
      // time-relative and http (the mail, file, calendar, webhook and
      // recipe watchers were retired 2026-10-05); `runtime.testTrigger`
      // shares this binding. (DOM watching is not a server-local watcher —
      // it runs through the D-179 watch-poll source via the paired Bridge;
      // see `watch/dom-source.ts`.)
      watcher: deps.watcherDispatcher,
      // D-234 § 234.4 — the peer ASK dispatcher. ⛔ WIRING THIS IS THE WHOLE
      // FEATURE: `createKernelAdapter` refuses an unwired slug with
      // `SERVER_NOT_REACHABLE`, so `core.peer.ask` exists and does nothing until
      // it is threaded here. Absent without a db, matching every other
      // store-backed dispatcher — a dbless harness has nowhere to record an
      // answer, and refusing beats accepting a call and dropping it.
      //
      // ⛔⛔ THE STORE IS BUILT LAZILY, ON FIRST USE, AND THE FIRST CUT WAS NOT.
      // Constructing it here ran `CREATE TABLE` at COMPOSITION time, which (a)
      // pays DDL on every boot for a table most servers never touch, and (b)
      // makes composing the executor fail outright if the handle is not open yet
      // — caught by two unrelated `timelineRead` tests that compose with a closed
      // db and had nothing to do with peers. Every sibling dispatcher in this
      // block already defers its work to call time (`await import(...)` inside
      // the handler); this now matches them.
      ...(deps.db
        ? (() => {
            let answers:
              import('../../storage/peer-answer-store.js').PeerAnswerStore | undefined;
            const openAnswers = async () => {
              if (answers === undefined) {
                const { createPeerAnswerStore } = await import(
                  '../../storage/peer-answer-store.js'
                );
                answers = createPeerAnswerStore(deps.db!);
              }
              return answers;
            };
            return {
              // D-234 § 234.4 — the ASKING op. ⛔ WITHOUT THIS THREADING, a recipe
              // naming `core.peer.ask` gets `SERVER_NOT_REACHABLE` and the whole
              // pause substrate — signal, re-throw, step-loop catch,
              // `awaiting_peer` — is unreachable code that every test still
              // passes, because every test builds its own adapter.
              //
              // ⚠ `run_id` / `step_id` come off `StepMeta`, i.e. the ENGINE, and
              // are refused when absent: the conversation ref is derived from
              // them and a ref that cannot be reproduced on resume strands the
              // run silently.
              peerAsk: async (input, stepMeta) => {
                const { dispatchPeerAsk } = await import('../../peer-ask-dispatch.js');
                return dispatchPeerAsk(input, {
                  answers: await openAnswers(),
                  run_id: stepMeta?.run_id ?? '',
                  step_id: stepMeta?.step_id ?? '',
                });
              },
            };
          })()
        : {}),
      ...(deps.sharedStore
        ? {
            write: async ({ key, value, ttl: _ttl }) => {
              const { handleSharedWrite } = await import('../../shared-handler.js');
              return handleSharedWrite({ store: deps.sharedStore! }, { key, value });
            },
            compareAndSet: async ({ key, expected_revision, value }) => {
              const { handleSharedCompareAndSet } = await import('../../shared-handler.js');
              return handleSharedCompareAndSet(
                { store: deps.sharedStore! },
                { key, expected_revision, value },
              );
            },
            patch: async ({ key, set, unset, match }) => {
              const { handleSharedPatch } = await import('../../shared-handler.js');
              return handleSharedPatch({ store: deps.sharedStore! }, { key, set, unset, match });
            },
            read: async ({ key }) => {
              const { handleSharedRead } = await import('../../shared-handler.js');
              return handleSharedRead({ store: deps.sharedStore! }, { key });
            },
            // D-232 § 23 — DERIVED FROM THE AUDIT TRAIL, WHICH IS WHY IT IS
            // SERVER-SIDE. Nothing new is stored: the runs filed under the ref
            // already say everything, and a state machine that can drift from the
            // runs it describes is worse than a projection that cannot.
            exchangeStatus: async ({ exchange_ref, callback_op }) => {
              const { classifyRunFailure: classifyRunFailureImpl } = await import('@recued/engine');
              const rows = deps.auditLog === undefined
                ? []
                : await deps.auditLog.listByExchangeRef(exchange_ref, 200);
              const report = deriveExchangeStatus(
                exchange_ref,
                rows.map((r) => ({
                  recipe_id: r.recipe_id,
                  status: String(r.commit_status ?? ''),
                  errors: r.errors ?? [],
                  // D-232 § 30 — the peer's verdict, carried into the fold. ⛔
                  // This mapping is a THIRD enumerating copier on the same path
                  // (after `buildAuditEntry` and `ExecuteResponse`): the column
                  // can be written and exported correctly and STILL be invisible
                  // to the status surface if it is not named right here.
                  ...(r.exchange_peer_ack !== undefined
                    ? { peer_ack: r.exchange_peer_ack }
                    : {}),
                })),
                callback_op,
                classifyRunFailureImpl,
              );
              return {
                ref: report.ref,
                status: report.status,
                ...(report.kind !== undefined ? { kind: report.kind } : {}),
                ...(report.reason !== undefined ? { reason: report.reason } : {}),
                runs: report.runs,
              };
            },
            list: async ({ prefix }) => {
              const { handleSharedList } = await import('../../shared-handler.js');
              return handleSharedList({ store: deps.sharedStore! }, { prefix });
            },
            search: async ({ scope, query }) => {
              const { handleSharedSearch } = await import('../../shared-handler.js');
              return handleSharedSearch({ store: deps.sharedStore! }, { scope, query });
            },
            delete: async ({ key }) => {
              const { handleSharedDelete } = await import('../../shared-handler.js');
              return handleSharedDelete({ store: deps.sharedStore! }, { key });
            },
            deletePrefix: async ({ prefix }) => {
              const { handleSharedDeletePrefix } = await import('../../shared-handler.js');
              return handleSharedDeletePrefix({ store: deps.sharedStore! }, { prefix });
            },
          }
        : {}),
      ...(deps.formResponseStore
        ? {
            formResponseList: async (input) => {
              const requested = input.limit ?? 100;
              const fetched = deps.formResponseStore!.list({
                ...input,
                limit: requested + 1,
              });
              const hasMore = fetched.length > requested;
              const records = hasMore ? fetched.slice(0, requested) : fetched;
              const last = records.at(-1);
              return {
                records,
                ...(hasMore && last !== undefined
                  ? {
                      next_cursor: {
                        accepted_at: last.accepted_at,
                        submission_id: last.submission_id,
                      },
                    }
                  : {}),
              };
            },
            formResponseGet: async ({ submission_id }) => ({
              record: deps.formResponseStore!.findById(submission_id),
            }),
            // D-210 A.8 slice 2 — the lifecycle write. `Date.now()` here rather
            // than a caller-supplied instant: `state_changed_at` is the
            // server's record of WHEN a state moved, and a caller that could
            // choose it could backdate a no-show.
            formResponseSetState: async ({ submission_id, lifecycle_state }) => ({
              record: deps.formResponseStore!.setLifecycleState(
                submission_id,
                lifecycle_state,
                Date.now(),
              ),
            }),
          }
        : {}),
      /** D-207 slice 3d — the general no-resend fence.
       *
       *  Everything the provider is asked is DERIVED from the claim `mail-send` wrote
       *  before it dispatched. The recipe hands over an id and nothing else, which is
       *  what makes a forged match impossible rather than merely disallowed.
       *
       *  ⛔ Note what a missing collection produces: `unavailable`, which settles
       *  NOTHING. An absent mail account is not evidence a message failed to send —
       *  treating it as such would authorize a resend from our own misconfiguration. */
      mailSentReconcile: async ({ reconciliation_id }) => {
        // ⛔ No database, no claim, no honest answer. Refusing beats returning a
        // `not_found`-shaped nothing that a caller could read as "safe to resend".
        if (!deps.db) {
          throw new IngredientError(
            'SERVER_NOT_REACHABLE',
            'mail-sent-reconcile unavailable — no durable store to read the send claim from',
            { reconciliation_id },
          );
        }
        const claims = createMailSendClaimStore(deps.db);
        const claim = claims.get(reconciliation_id);
        if (claim === null) {
          throw new IngredientError(
            'BAD_INPUT',
            `mail-sent-reconcile: no send claim '${reconciliation_id}' — a send is only `
              + 'reconcilable against the claim written before it',
            { reconciliation_id },
          );
        }

        // Already settled by provider source truth. Asking again cannot improve on it,
        // and re-stamping it would churn a decision a human may already have acted on.
        if (isMailSendClaimSettled(claim.status)) {
          return {
            status: claim.status,
            settled: true,
            provider_message_id: claim.provider_message_id,
            sent_at: claim.sent_at,
            ambiguity_reason: claim.ambiguity_reason,
            scanned_candidates: 0,
          };
        }

        const query = mailSentReconciliationQueryFor(claim, Date.now());
        if (query === null) {
          throw new IngredientError(
            'BAD_INPUT',
            `mail-sent-reconcile: the claim '${reconciliation_id}' cannot produce an honest `
              + 'query (a byte-proof claim with no pinned bytes would have to be downgraded '
              + 'to an envelope question, which would silently weaken what it proves)',
            { reconciliation_id },
          );
        }

        const collection = deps.collectionRegistry.get('mail', claim.sender_slug);
        const result: MailSentReconciliationResult =
          collection === undefined
            || !('lookupSentByReconciliationId' in collection)
            || typeof collection.lookupSentByReconciliationId !== 'function'
            ? { status: 'unavailable', reason: 'unsupported', scanned_candidates: 0 }
            : await (collection as MailCollection).lookupSentByReconciliationId(query);

        const settledClaim = claims.settle({
          reconciliation_id,
          expected_revision: claim.revision,
          result,
          now: Date.now(),
        });

        return {
          status: settledClaim.status,
          // ⛔ HONEST: a `not_found` is a real ANSWER that changed NOTHING. Reporting it
          // as a successful reconciliation would invite the very resend this forbids.
          settled: isMailSendClaimSettled(settledClaim.status),
          provider_message_id: settledClaim.provider_message_id,
          sent_at: settledClaim.sent_at,
          ambiguity_reason: settledClaim.ambiguity_reason,
          scanned_candidates: result.scanned_candidates,
        };
      },
      campaignReview:async ({campaign},authority)=>
        sharedCampaign(authority,false).read(authority.contract_id,campaign),
      campaignDecide:async (input,authority)=>
        sharedCampaign(authority,true).decide(authority.contract_id,input),
      ...(deps.webhookEventReader
        ? {
            webhookConversationTrack: async ({event_ref,project}, {recipe_id,run_id}) => {
              const tracker=deps.getExecuteDeps?.()?.automationRequests?.github;
              if (!tracker) throw new RpcError('not_configured','GitHub Conversations is unavailable.',503);
              return tracker.track(deps.webhookEventReader!,{event_ref,recipe_id,run_id},project);
            },
            webhookEventGet: async (
              { event_ref },
              { recipe_id, run_id },
            ) => deps.webhookEventReader!.read({ event_ref, recipe_id, run_id }),
          }
        : {}),
      collectionList: async ({ platform, slug, filters, since, until, limit }) => {
        const { handleCollectionList } = await import('../../collections/collection-handler.js');
        const res = await handleCollectionList(
          { registry: deps.collectionRegistry },
          { platform, slug, filters, since, until, limit },
        );
        // D-236 — forward the freshness verdict. ⛔ This closure previously
        // narrowed the handler's result to `{ records }`, which is exactly how
        // a fact that already existed server-side stayed invisible to every
        // recipe: nothing was missing, something was being DROPPED in transit.
        return { records: res.records, source_freshness: res.source_freshness };
      },
      collectionGet: async ({ platform, slug, record_id }) => {
        const { handleCollectionGet } = await import('../../collections/collection-handler.js');
        return handleCollectionGet(
          { registry: deps.collectionRegistry },
          { platform, slug, record_id },
        );
      },
      collectionSearch: async ({ platform, slug, query, limit }) => {
        const { handleCollectionSearch } = await import('../../collections/collection-handler.js');
        const res = await handleCollectionSearch(
          { registry: deps.collectionRegistry },
          { platform, slug, query, limit },
        );
        // D-236 — forward the verdict. ⛔ This closure narrowed to `{ matches }`
        // for the same reason its `collectionList` sibling narrowed to
        // `{ records }`: the extra key looked like noise. It is the SECOND
        // instance of the exact defect D-236 exists to fix, found by sweeping
        // for siblings rather than by fixing only the one that was reported.
        return { matches: res.matches, source_freshness: res.source_freshness };
      },
      // D-122 Phase 2 — graph-builder kernel ingredients. Each dispatcher
      // is gated on its underlying store/deps; absent → kernel adapter
      // returns SERVER_NOT_REACHABLE (test harnesses that don't stand up
      // the full warehouse stack still pass).
      ...(deps.contactStore
        ? {
            contactUpsert: async (input) => {
              const { handleContactUpsert } = await import('../../contact-handler.js');
              return handleContactUpsert(
                // D-161 P2 — lift the engine-supplied origin facet off the
                // TRUSTED kernel dispatch input into the handler deps, so a
                // recipe-driven `contact-upsert` stamps the run's actor
                // (propagated from its ExecutionSource, I-6) and a client
                // payload can never spoof it (A.5). Mirrors the
                // enrichmentUpsert / annotationCreate injections.
                // D-177 N.11 rule 1 — this closure IS the engine path, so
                // the write surface is statically 'engine' (whatever
                // channel drove the run): recipe-written rows never read
                // user-clean at the open-grant gate.
                {
                  store: deps.contactStore!,
                  ...(input.origin_actor !== undefined
                    ? { origin_actor: input.origin_actor }
                    : {}),
                  ...(input.origin_contract_id !== undefined
                    ? { origin_contract_id: input.origin_contract_id }
                    : {}),
                  origin_surface: 'engine',
                },
                {
                  email: input.email,
                  ...(input.display_name !== undefined ? { name: input.display_name } : {}),
                  ...(input.last_interaction !== undefined
                    ? { last_interaction: input.last_interaction }
                    : {}),
                  ...(input.first_seen !== undefined ? { first_seen: input.first_seen } : {}),
                },
              );
            },
            // D-145 PA8 follow-on — contact-resolve reads an identifier
            // back to a local contact_id (e.g. the counterparty email an
            // extractor recipe pulled off a mail). Same ContactStore dep
            // as contactUpsert; the handler validates the exactly-one
            // identifier rule, so the input forwards through unchanged.
            contactResolve: async (input) => {
              const { handleContactResolve } = await import('../../contact-handler.js');
              return handleContactResolve({ store: deps.contactStore! }, input);
            },
          }
        : {}),
      ...((deps.businessContextContactStore ?? deps.contactStore)
        ? {
            contactBusinessContext: async (input) => {
              const { resolveContactBusinessContext } = await import(
                '../../contact-business-context.js'
              );
              return resolveContactBusinessContext(
                {
                  contacts: deps.businessContextContactStore ?? deps.contactStore!,
                  ...(deps.businessContextWorkEntityStore
                    ? { workEntities: deps.businessContextWorkEntityStore }
                    : {}),
                  ...(deps.businessContextCalendars ?? deps.calendarStack
                    ? { calendars: deps.businessContextCalendars ?? deps.calendarStack! }
                    : {}),
                  ...(deps.businessContextCrmMirrorStore
                    ? { crmMirror: deps.businessContextCrmMirrorStore }
                    : {}),
                  ...(deps.getBoundCrmSources
                    ? { getBoundCrmSources: deps.getBoundCrmSources }
                    : {}),
                },
                input,
              );
            },
          }
        : {}),
      mailThreadRead: async (input) => {
        const { handleMailThreadRead } = await import('../../mail-thread-handler.js');
        return handleMailThreadRead(
          { registry: deps.collectionRegistry },
          input,
        );
      },
      ...(deps.annotationDeps
        ? {
            linkCreate: async (input) => {
              const { handleLinkCreate } = await import('../../annotation-handler.js');
              return handleLinkCreate(
                // D-161 P2 — lift the engine-supplied origin facet off the
                // TRUSTED kernel dispatch input into the handler deps
                // (server-side), so the written link row's origin_actor is
                // propagated from the run's ExecutionSource and a client
                // payload can never spoof it (I-6 / A.5). Mirrors the
                // `enrichmentUpsert` injection.
                // D-177 N.11 rule 1 — link rows stamp the 'engine' surface
                // too (codex LOW fold): links stay ungated, but the facet
                // must read truthfully if the gate grammar ever widens.
                {
                  ...deps.annotationDeps!,
                  ...(input.origin_actor !== undefined
                    ? { origin_actor: input.origin_actor }
                    : {}),
                  ...(input.origin_contract_id !== undefined
                    ? { origin_contract_id: input.origin_contract_id }
                    : {}),
                  origin_surface: 'engine',
                },
                input as unknown as Record<string, unknown>,
              );
            },
            annotationCreate: async (input) => {
              const { handleAnnotationCreate } = await import('../../annotation-handler.js');
              return handleAnnotationCreate(
                // D-161 P2 — lift the engine-supplied origin facet off the
                // trusted dispatch input into the handler deps (as above).
                // D-177 N.11 rule 1 — recipe-path annotation writes stamp
                // the 'engine' surface (see contactUpsert above).
                {
                  ...deps.annotationDeps!,
                  ...(input.origin_actor !== undefined
                    ? { origin_actor: input.origin_actor }
                    : {}),
                  ...(input.origin_contract_id !== undefined
                    ? { origin_contract_id: input.origin_contract_id }
                    : {}),
                  origin_surface: 'engine',
                },
                input as unknown as Record<string, unknown>,
              );
            },
            // ⛔ THE THREE READ VERBS WERE NEVER WIRED HERE. The kernel adapter
            // declared them and only a test double supplied them
            // (`kernel-annotation.test.ts`), so on a real server
            // `annotation-list` / `annotation-search` / `link-list` failed
            // "unavailable" on every run while their unit tests passed. The
            // op gate is the usual per-dispatch one; a read stamps nothing, so
            // there is no origin facet to lift.
            annotationList: async (input) => {
              const { handleAnnotationList } = await import('../../annotation-handler.js');
              return handleAnnotationList(deps.annotationDeps!, input);
            },
            annotationSearch: async (input) => {
              const { handleAnnotationSearch } = await import('../../annotation-handler.js');
              return handleAnnotationSearch(deps.annotationDeps!, input);
            },
            linkList: async (input) => {
              const { handleLinkList } = await import('../../annotation-handler.js');
              return handleLinkList(deps.annotationDeps!, input);
            },
            // The two deletes were unwired for the same reason. Their SCOPE is
            // decided in the kernel adapter, where the run's identity is: an
            // annotation delete arrives pinned to the running recipe, a link
            // delete does not (see the two cases in `kernel.ts`).
            annotationDelete: async (input) => {
              const { handleAnnotationDelete } = await import('../../annotation-handler.js');
              return handleAnnotationDelete(deps.annotationDeps!, input);
            },
            linkDelete: async (input) => {
              const { handleLinkDelete } = await import('../../annotation-handler.js');
              return handleLinkDelete(deps.annotationDeps!, input);
            },
          }
        : {}),
      ...(deps.db && deps.annotationStore && deps.auditLog
        ? {
            timelineRead: async (input) => {
              const { handleTimelineReadFromRecipe } = await import('../../timeline-recipe-handler.js');
              // D-187 AMENDMENT — resolve the enclosing recipe's bound-contract
              // read-grant checker (the recipe-channel analog of the native tool's door
              // contract). The handler applies it ONLY when `trigger_source === 'mcp'`
              // (it flips `gateMcpPrivate` per-call); absent ⇒ registry author defaults.
              const readGrantChecker = kernelReadGrants(input);
              return handleTimelineReadFromRecipe(
                {
                  timelineDeps: {
                    db: deps.db!,
                    auditLog: deps.auditLog!,
                    annotationStore: deps.annotationStore!,
                    // D-128 Phase 5 — enrichment store fans
                    // `data_enrichment` rows for the (scope, target_id)
                    // pair into the recipe-channel feed alongside mail /
                    // calendar / annotation entries. Absent store
                    // degrades gracefully (zero enrichment entries).
                    ...(deps.enrichmentStore
                      ? { enrichmentStore: deps.enrichmentStore }
                      : {}),
                    ...(readGrantChecker
                      ? { readGrantChecker }
                      : {}),
                    // loadCollectionRecord stays unset for the recipe
                    // channel — graph-builders rarely need the raw record
                    // snapshot inline (they typically pull it through
                    // `email-get` / `calendar-get` directly).
                  },
                },
                input,
              );
            },
          }
        : {}),
      // D-122 Phase 4.5 — enrichment substrate dispatchers. Absent
      // store ⇒ kernel adapter surfaces SERVER_NOT_REACHABLE so dbless
      // harnesses keep working.
      ...(deps.enrichmentStore
        ? {
            enrichmentUpsert: async (input) => {
              const { handleEnrichmentUpsert } = await import('../../enrichment-handler.js');
              return handleEnrichmentUpsert(
                {
                  store: deps.enrichmentStore!,
                  // D-161 P1 — lift the engine-supplied origin facet off
                  // the TRUSTED kernel dispatch input into the handler
                  // deps (server-side), so the written row's origin_actor
                  // is propagated from the run's ExecutionSource and a
                  // client RPC payload can never spoof it (I-6 / A.5).
                  // Mirrors the `enrichmentList` trigger_source injection.
                  ...(input.origin_actor !== undefined
                    ? { origin_actor: input.origin_actor }
                    : {}),
                  ...(input.origin_contract_id !== undefined
                    ? { origin_contract_id: input.origin_contract_id }
                    : {}),
                },
                input,
              );
            },
            enrichmentList: async (input) => {
              const { handleEnrichmentList } = await import('../../enrichment-handler.js');
              const readGrantChecker = kernelReadGrants(input);
              return handleEnrichmentList(
                {
                  store: deps.enrichmentStore!,
                  // D-136 P7.E — forward the kernel-threaded trigger_source
                  // so the handler can apply `mcp_exposed: 'private'` gating
                  // when the recipe was invoked through `recued_runRecipe`.
                  ...(typeof input.trigger_source === 'string'
                    ? { trigger_source: input.trigger_source }
                    : {}),
                  // D-187 AMENDMENT — forward the run's contract_id + the read-grant
                  // resolver so the mcp-trigger reject resolves the topic's
                  // `enrichment.<topic>` grant per-(bound contract) rather than a global
                  // override table.
                  ...(typeof input.origin_contract_id === 'string'
                    ? { origin_contract_id: input.origin_contract_id }
                    : {}),
                  ...(readGrantResolver ? { readGrantResolver } : {}),
                  ...(readGrantChecker ? { readGrantChecker } : {}),
                },
                input,
              );
            },
          }
        : {}),
      // D-315 — mail facts and the things they fold into.
      ...(deps.mailFactStore
        ? {
            mailFactGet: async ({ id }) => {
              const { readMailFact } = await import('../../mail-facts/mail-fact-reads.js');
              return readMailFact(deps.mailFactStore!, id);
            },
            mailFactList: async (query) => {
              const { listMailFacts } = await import('../../mail-facts/mail-fact-reads.js');
              return { records: listMailFacts(deps.mailFactStore!, query) };
            },
          }
        : {}),
      // mail-get is a thin warehouse read — wired whenever the
      // collection registry is present.
      mailGet: async (input) => {
        const { handleMailGet } = await import('../../mail-get-handler.js');
        return handleMailGet({ registry: deps.collectionRegistry }, input);
      },
      // D-410 slice 3 — an AI automation's step: the message goes to its case, whose turn the service starts. Wired
      // always and resolved per call, as the payment services are: a server running no automation answers
      // not_configured, never SERVER_NOT_REACHABLE for a server that is right here.
      aiAutomationHand: async (input) => {
        const service = deps.getAiAutomation?.();
        if (service === undefined) throw new RpcError('not_configured', 'AI automations are unavailable on this server.', 503);
        return service.hand(input);
      },
      // D-239 — the mail write-back four. Wired unconditionally alongside
      // the reads: the capability question ("may this mailbox be written?")
      // belongs to the ENROLLMENT and is answered by the dispatcher's
      // `mutationCapable` gate with a legible refusal. Gating the wiring
      // itself on some composition-time condition would surface a
      // read-only mailbox as SERVER_NOT_REACHABLE — "your server is
      // unreachable" for a server that is right here and simply was not
      // granted write access.
      mailMark: async (input) => {
        const { handleMailMark } = await import('../../collections/mail/mail-dispatcher.js');
        return handleMailMark(mailDispatcherDeps(), input);
      },
      mailFlag: async (input) => {
        const { handleMailFlag } = await import('../../collections/mail/mail-dispatcher.js');
        return handleMailFlag(mailDispatcherDeps(), input);
      },
      mailMove: async (input) => {
        const { handleMailMove } = await import('../../collections/mail/mail-dispatcher.js');
        return handleMailMove(mailDispatcherDeps(), {
          slug: input.slug,
          record_id: input.record_id,
          destination: {
            ...(input.folder !== undefined ? { folder: input.folder } : {}),
            ...(input.add_labels !== undefined ? { add_labels: input.add_labels } : {}),
            ...(input.remove_labels !== undefined
              ? { remove_labels: input.remove_labels }
              : {}),
          },
        });
      },
      mailDelete: async (input) => {
        const { handleMailDelete } = await import('../../collections/mail/mail-dispatcher.js');
        return handleMailDelete(mailDispatcherDeps(), input);
      },
      // D-172 P1 — content bytes for inbound data.file records leave
      // the warehouse only through this kernel ingredient path. The
      // engine wraps ingredient dispatch with the Commit Gateway, so
      // policy gating + commit audit happen before this handler reads
      // the CAS blob.
      ...(deps.cacheBlobs
        ? {
            dataFileRead: async (input) => {
              const { handleFileRead } = await import('../../collections/file/file-read-handler.js');
              // D-192 — a `file:remote:*` id routes to the vendor byte fetch when
              // the file-source mirror is wired; a CAS id takes the existing path.
              const remote = deps.getRemoteFileReadDeps?.();
              return handleFileRead(
                {
                  registry: deps.collectionRegistry,
                  blobs: deps.cacheBlobs!,
                  ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
                  ...(remote ? { remote } : {}),
                },
                input,
              );
            },
            // D-200 Slice 3 — strict deterministic Markdown substitution. The
            // outer kernel op is the gated data.file write; this handler reuses
            // the audited file reader and emits only a run-scoped temp ref.
            markdownTemplateRender: async (input) => {
              const { handleMarkdownTemplateRender } = await import(
                '../../collections/file/markdown-template-render-handler.js'
              );
              const { handleFileRead } = await import(
                '../../collections/file/file-read-handler.js'
              );
              const remote = deps.getRemoteFileReadDeps?.();
              return handleMarkdownTemplateRender(
                {
                  readFile: (readInput) => handleFileRead(
                    {
                      registry: deps.collectionRegistry,
                      blobs: deps.cacheBlobs!,
                      ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
                      ...(remote ? { remote } : {}),
                    },
                    readInput,
                  ),
                },
                input,
              );
            },
          }
        : {}),
      // D-185 Slice 4 — `file-persist` (the temp→cas keep step). Ingests a
      // run-scoped temp file_ref's bytes into data.file.received and returns the
      // durable cas_ref. The handler resolves the collection off the registry +
      // does the CAS ingest itself (no `cacheBlobs` dep — the collection owns its
      // blob store); fails closed `collection_not_found` when unregistered.
      // D-244 — one dep bundle for both csv ops: the SAME gated read the markdown
      // renderer takes, plus a CAS ingest for the filtered result. Keyed the way
      // `file-persist` keys its record — the discriminator is the CONTENT hash,
      // not the filename, so two different filters of one sheet never collide
      // and an identical re-filter stays idempotent.
      // D-244 — `csv-filter` / `csv-columns`. Reuses the SAME gated file read the
      // markdown renderer takes, so a stored CSV has one read path rather than
      // one per consumer. The parsing itself is `@recued/transforms` code shared
      // with `csv_parse` — the handler owns only the I/O.
      csvInspect: async (input) => {
        const { handleCsvInspect } = await import('../../collections/file/csv-toolkit-handler.js');
        return handleCsvInspect(await csvFileDeps(deps, undefined, undefined, CSV_TOOLKIT_LIMITS.bytes), input);
      },
      csvTransform: async (input, scope) => {
        const { handleCsvTransform } = await import('../../collections/file/csv-toolkit-handler.js');
        return handleCsvTransform(await csvFileDeps(deps, scope.run_id, scope.step_id, CSV_TOOLKIT_LIMITS.bytes), input);
      },
      csvFilter: async (input) => {
        const { handleCsvFilter } = await import('../../collections/file/csv-filter-handler.js');
        return handleCsvFilter(
          await csvFileDeps(deps, input.run_id, input.step_id),
          input,
        );
      },
      // D-245 — ref → a record the recipe named. Reuses the same gated read the
      // csv ops take, and the same `write` capability gate `file-write` enforces:
      // naming a destination does not grant writing to it.
      filePutRef: async (input) => {
        // ⛔ The instance store + live adapters come from the FILE STACK, the one
        // place that owns adapter lifecycle — not re-derived here, or a
        // put_ref could write through an adapter the stack considers stopped.
        const stack = deps.fileStack;
        if (!stack) {
          throw new Error('file.put_ref: no file stack — enrol a writable file instance first');
        }
        const { handleFilePutRef } = await import('../../collections/file/dispatcher.js');
        const csv = await csvFileDeps(deps);
        return handleFilePutRef(
          {
            instances: stack.instances,
            getAdapter: (slug: string) => stack.getLiveAdapter(slug),
            readFile: csv.reader.readFile,
          } as never,
          input,
        );
      },
      // D-318 follow-up 11 — the owner's folders, and a save into one. The same
      // file stack and gated read as `filePutRef` above; the folders inside a
      // connected folder come from its stored files and, on this machine, its disk.
      fileFolders: async () => {
        const stack = deps.fileStack;
        if (!stack) return { folders: [] };
        const { handleFileFolders } = await import('../../collections/file/dispatcher.js');
        return handleFileFolders({
          instances: stack.instances,
          getAdapter: (slug: string) => stack.getLiveAdapter(slug),
          foldersOfFiles: await foldersOfFiles(deps),
        } as never);
      },
      fileSaveToFolder: async (input) => {
        const stack = deps.fileStack;
        if (!stack) {
          throw new Error('file.save_to_folder: no file stack — connect a folder first');
        }
        const { handleFileSaveToFolder } = await import('../../collections/file/dispatcher.js');
        const csv = await csvFileDeps(deps);
        return handleFileSaveToFolder(
          {
            instances: stack.instances,
            getAdapter: (slug: string) => stack.getLiveAdapter(slug),
            foldersOfFiles: await foldersOfFiles(deps),
            settle: await folderFileSettler(deps),
            readFile: csv.reader.readFile,
            fileName: (record_id: string) => {
              for (const collection of deps.collectionRegistry.list()) {
                if (collection.platform !== 'file') continue;
                const record = (collection as { get?: (id: string) => { hot_fields?: Record<string, unknown> } | null })
                  .get?.(record_id);
                const name = record?.hot_fields?.filename;
                if (typeof name === 'string' && name.length > 0) return name;
              }
              return null;
            },
          } as never,
          input,
        );
      },
      csvStats: async (input) => {
        const { handleCsvStats } = await import('../../collections/file/csv-filter-handler.js');
        return handleCsvStats(await csvFileDeps(deps), input);
      },
      // `csv-rows` — `csv-filter`'s READING twin. It gets the read half of the
      // bundle only: the ingestor is dropped here, so the op that saves nothing
      // is never handed the means to.
      csvRows: async (input) => {
        const { handleCsvRows } = await import('../../collections/file/csv-filter-handler.js');
        const { ingest: _ingest, ...read } = await csvFileDeps(deps);
        return handleCsvRows(read, input);
      },
      csvColumns: async (input) => {
        const { handleCsvColumns } = await import('../../collections/file/csv-filter-handler.js');
        return handleCsvColumns(await csvFileDeps(deps), input);
      },
      // D-315 slice 7 — `ics-read`: a stored calendar file read into its method
      // and events. The bytes come through the gated read `data-file-read` and
      // the CSV ops use, capped at the parser's own limit; the owner is every
      // connected mailbox's address, and the owner's zone the server's.
      icsRead: async (input) => {
        const { handleIcsRead } = await import('../../collections/file/ics-read-handler.js');
        const { handleFileRead } = await import('../../collections/file/file-read-handler.js');
        const remote = deps.getRemoteFileReadDeps?.();
        const received = deps.collectionRegistry.get('file', 'received') as
          | { get?: (record_id: string) => { hot_fields?: Record<string, unknown> } | null }
          | undefined;
        return handleIcsRead({
          stat: (record_id) => received?.get?.(record_id)?.hot_fields ?? null,
          readFile: (readInput, maxBytes) => handleFileRead(
            {
              registry: deps.collectionRegistry,
              blobs: deps.cacheBlobs!,
              ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
              ...(remote ? { remote } : {}),
            },
            readInput,
            undefined,
            { maxBytes },
          ),
          ownerAddresses: () => deps.collectionRegistry.list()
            .filter((c) => c.platform === 'mail')
            .map((c) => (c as { accountEmail?: unknown }).accountEmail)
            .filter((a): a is string => typeof a === 'string' && a.length > 0),
          ownerTimeZone,
        }, input);
      },
      fileReadTemp: async (input) => {
        const { handleFileReadTemp } = await import('../../collections/file/file-read-temp-handler.js');
        return handleFileReadTemp(input);
      },
      // D-345 — the HTTP Toolkit: the server's own fetch of a public web address. A download is kept
      // among the owner's files through the same handoff a page's file is (D-335 slice AP).
      httpGet: async (input) => {
        const { httpGet, ingredientErrorOf } = await import('../../http-toolkit/http-kernel.js');
        return ingredientErrorOf('http-get', () => httpGet({}, input));
      },
      httpRead: async (input) => {
        const { httpRead, ingredientErrorOf } = await import('../../http-toolkit/http-kernel.js');
        return ingredientErrorOf('http-read', () => httpRead({}, input));
      },
      httpDownload: async (input, step) => {
        const { httpDownload, ingredientErrorOf } = await import('../../http-toolkit/http-kernel.js');
        const files = createBrowserFiles(() => deps.collectionRegistry.get('file', 'received') as BrowserFilesCollection | undefined);
        return ingredientErrorOf('http-download', () => httpDownload({ files }, input, step));
      },
      filePersist: async (input) => {
        const { handleFilePersist } = await import('../../collections/file/file-persist-handler.js');
        return handleFilePersist({ registry: deps.collectionRegistry }, input);
      },
      // D-173 P5 (scan-gate part B) — `file-set-scan-status` (the post-scan
      // write-back). Patches a data.file.received record's scan_status hot field
      // to the scanner verdict + emits `updated`. The handler resolves the
      // collection off the registry; fails closed `collection_not_found` when
      // unregistered. MCP-reserved (author 'recued', not in
      // MCP_EXPOSED_KERNEL_INGREDIENTS) — never an agent tool.
      fileSetScanStatus: async (input, step) => {
        const { handleFileSetScanStatus } = await import('../../collections/file/file-scan-status-handler.js');
        return handleFileSetScanStatus({ registry: deps.collectionRegistry }, input, step.recipe_id);
      },
      // D-173 P1-dispatch — the LOCAL materialize of a reviewed reception
      // submission. The reception core-pack op (reception-intake /
      // reception-approval) is a catalog-form `approval_required` operation
      // whose REST binding points at the local-only `https://reception.local`
      // sentinel; the D-157 gate HOLDS it pending in the inbox, then the
      // engine re-dispatches the gated op on approve-resume. The ingredient
      // executor recognises the reception-local surface dispatch and routes it
      // to the `reception-materialize` kernel ingredient, which lands HERE.
      // The effect is `runReceptionProjection` over the SAME per-pair
      // destination stores `composeReceptionInboxDeps` binds its
      // `projectReception` effect over — so the gate-held op completes
      // identically. Gated on either projection store; when both
      // are absent (dbless harness), the kernel adapter surfaces
      // SERVER_NOT_REACHABLE.
      ...(deps.receptionProjectionWorkEntityStore || deps.formResponseStore
        ? {
            receptionMaterialize: async (input) => {
              const { runReceptionProjection } = await import(
                '../../ports/reception/projection/reception-projection.js'
              );
              // D-173 P4.3 — the `calendar.event` branch's local create seam.
              //
              // ⚠ Since D-210 A.2 that branch is an INTAKE targeting a calendar,
              // NOT a reservation (a booking is never in the calendar), so this
              // no longer needs the scheduling booking store. Absent → a
              // calendar projection fail-closes. Stateless, so building it per
              // call is cheap.
              const calendarStack = deps.calendarStack;
              const bookingStore = deps.receptionProjectionBookingStore;
              const createCalendarEvent = calendarStack
                ? await (async () => {
                    const { createReceptionCalendarEventSeam } = await import(
                      '../../ports/reception/projection/reception-calendar-event.js'
                    );
                    return createReceptionCalendarEventSeam({
                      calendarCreate: calendarStack.kernelDispatchers.calendarCreate,
                    });
                  })()
                : undefined;
              // D-210 A.2 / slice 3b — the SCHEDULING booking write path: the
              // reservation's whole materialization, replacing the calendar
              // event it used to hang off. Needs BOTH the work-entity store
              // (the row) and the scheduling booking store (the sealed slot +
              // provenance); absent → a reservation projection fail-closes.
              //
              // The counterparty (sealed email → contact id) and the title
              // (endpoint `display_name`) are each independently optional, so a
              // partial substrate costs the booking a FIELD, never the row.
              const mintStore = deps.receptionBookingMintStore;
              const createBooking =
                mintStore !== undefined
                  && bookingStore !== undefined
                  && deps.getFormSubmissionPiiKey !== undefined
                  ? await (async () => {
                      const { createReceptionBookingMintSeam } = await import(
                        '../../ports/reception/projection/reception-booking-mint.js'
                      );
                      return createReceptionBookingMintSeam({
                        writeBooking: (writeInput, now) =>
                          mintStore.writeBooking(writeInput, now),
                        readBooking: (id) => mintStore.readBooking(id),
                        findBooking: (request_id) => bookingStore.findById(request_id),
                        markProcessed: (input) => bookingStore.markProcessed(input),
                        ...(deps.receptionEndpointRegistryStore
                          ? {
                              findEndpoint: (endpoint_id) =>
                                deps.receptionEndpointRegistryStore!.findById(endpoint_id),
                            }
                          : {}),
                        getFormSubmissionPiiKey: deps.getFormSubmissionPiiKey!,
                        // D-210 A.8 slice 3d — the visitor-confirmation send,
                        // built from the SAME pieces the `notifyBookingVisitor`
                        // dispatcher below uses, so the form-option path and the
                        // recipe path open the sealed address identically.
                        //
                        // ⚠ Conditional spread — the shape that silently dropped
                        // `receptionManageMintDeps` from ServerConfig. It is safe
                        // in this direction (the seam DECLARES both keys, so a
                        // typo is a tsc error, not a silent drop), and a genuinely
                        // absent dep fails CLOSED: a ticked notify refuses rather
                        // than minting and swallowing the send.
                        ...(deps.getFormSubmissionPiiKey
                          ? {
                              notifyVisitor: async (notifyInput) => {
                                const { handleNotifyBookingVisitor } = await import(
                                  '../../ports/reception/notify-booking-visitor.js'
                                );
                                const { handleCollectionMailSend } = await import(
                                  '../../collections/collection-handler.js'
                                );
                                return handleNotifyBookingVisitor(
                                  {
                                    readBooking: (id) => mintStore.readBooking(id),
                                    findBooking: (request_id) =>
                                      bookingStore.findById(request_id),
                                    getFormSubmissionPiiKey: deps.getFormSubmissionPiiKey!,
                                    mailSend: (mailInput) =>
                                      handleCollectionMailSend(
                                        { registry: deps.collectionRegistry },
                                        mailInput,
                                      ),
                                  },
                                  notifyInput,
                                );
                              },
                            }
                          : {}),
                        isLiveSendCapableMailInstance: (instanceId) => {
                          const collection = deps.collectionRegistry.get('mail', instanceId);
                          return collection !== undefined
                            && 'sendCapable' in collection
                            && collection.sendCapable === true
                            && 'send' in collection
                            && typeof collection.send === 'function';
                        },
                        ...(deps.receptionProjectionContactDeps
                          ? { contactDeps: deps.receptionProjectionContactDeps }
                          : {}),
                      });
                    })()
                  : undefined;
              // D-173 P5 — the drop branch's file-attach seam (a task with the
              // uploaded file attached, D-172). Built only when the annotation
              // store is up; absent → a work-entity projection carrying a
              // `file_id` fail-closes (never a silent drop of the upload).
              const annotationDeps = deps.annotationDeps;
              const attachFileEffect = annotationDeps
                ? await (async () => {
                    const { createReceptionAttachFileSeam } = await import(
                      '../../ports/reception/projection/reception-attach-file.js'
                    );
                    return createReceptionAttachFileSeam({
                      attachDeps: { annotationDeps, registry: deps.collectionRegistry },
                    });
                  })()
                : undefined;
              const projected = await runReceptionProjection(
                {
                  workEntityStore: deps.receptionProjectionWorkEntityStore ?? {},
                  ...(deps.formResponseStore !== undefined
                    ? { formResponseStore: deps.formResponseStore }
                    : {}),
                  ...(deps.resolveSealedVisitorEmail !== undefined
                    ? { resolveSealedVisitorEmail: deps.resolveSealedVisitorEmail }
                    : {}),
                  ...(deps.receptionProjectionContactDeps !== undefined
                    ? { contactDeps: deps.receptionProjectionContactDeps }
                    : {}),
                  ...(createCalendarEvent !== undefined ? { createCalendarEvent } : {}),
                  ...(createBooking !== undefined ? { createBooking } : {}),
                  ...(attachFileEffect !== undefined ? { attachFile: attachFileEffect } : {}),
                  now: () => Date.now(),
                },
                input,
              );
              // D-210 Phase C (§4b) — stamp the destination back onto the
              // submission row now that the approval has materialized it.
              // Shared with its tests so there is one implementation; see
              // `reception-resolved-pointer.ts` for why it is best-effort.
              const { writeResolvedPointerBack } = await import(
                '../../ports/reception/projection/reception-resolved-pointer.js'
              );
              writeResolvedPointerBack(deps.intakeFormSubmissionStore, input, projected);
              return projected;
            },
          }
        : {}),
      // D-145 PA10 follow-on — mail-body-read materializes a record's
      // full body (inline ≤64 KB or hydrated from CAS via blob_hash), so
      // it needs the blob store on top of the collection registry. Wired
      // only when the blob store is present — dbless / no-cache harnesses
      // have no CAS and therefore no >64 KB bodies to hydrate; the kernel
      // adapter then surfaces SERVER_NOT_REACHABLE for the slug.
      ...(deps.cacheBlobs
        ? {
            mailBodyRead: async (input) => {
              const { handleMailBodyRead } = await import('../../mail-body-read-handler.js');
              return handleMailBodyRead(
                { registry: deps.collectionRegistry, blobs: deps.cacheBlobs! },
                input,
              );
            },
          }
        : {}),
      // D-417 slice 2 — one stored file as a recipe describes it, or writes an email around it.
      ...(deps.storedFiles
        ? {
            fileDescribe: async (input) => {
              const { describeStoredFile } = await import('../../file-recipe-reads.js');
              return describeStoredFile(deps.storedFiles!(), input);
            },
          }
        : {}),
      // D-417 — the virus check an automation may ask for before it sends a file.
      ...(deps.virusScan
        ? {
            fileScan: async (input) => {
              const scan = deps.virusScan!();
              if (scan === undefined) throw new RpcError('unavailable', 'The server is still starting. Try again shortly.', 503);
              const { checkFilesForViruses } = await import('../../file-virus-scan.js');
              return checkFilesForViruses(scan, input);
            },
          }
        : {}),
      ...(deps.storedFiles && deps.db
        ? {
            mailFileCompose: async (input) => {
              const { composeFileMail } = await import('../../file-recipe-reads.js');
              const { createFolderFileAttachments } = await import('../../folder-file-attachments.js');
              const db = deps.db!;
              const { keepCopy } = createFolderFileAttachments(db, () => ({
                registry: deps.collectionRegistry,
                blobs: deps.cacheBlobs!,
                ...(deps.auditLog ? { auditLog: deps.auditLog } : {}),
              }), deps.fileStack?.instances);
              return composeFileMail({
                ...deps.storedFiles!(),
                claims: createMailSendClaimStore(db),
                settle: await folderFileSettler(deps),
                keepCopy,
              }, input);
            },
          }
        : {}),
      // D-348 slice 1 — one email as a recipe forwards it or saves its files.
      ...(deps.mailMessageReads
        ? {
            mailForwardCompose: async (input) => {
              const { composeMailForward } = await import('../../mail-recipe-reads.js');
              return composeMailForward({
                ...deps.mailMessageReads!,
                ...(deps.db ? { claims: createMailSendClaimStore(deps.db) } : {}),
              }, input);
            },
            mailAttachmentsRead: async (input) => {
              const { readMailAttachmentFiles } = await import('../../mail-recipe-reads.js');
              return readMailAttachmentFiles(deps.mailMessageReads!.attachments, input);
            },
          }
        : {}),
      // D-127 P2.1 — kernel mail-send dispatches through the same
      // collection.mail.send rpc handler as the wire-side rpc, so the
      // sender ≠ to guard, capability check, and `mail_send` audit row
      // (P1.6 + P1.7) all fire identically whether the call originated
      // from a kernel `mail-send` step or an external rpc client.
      mailSend: async (input) => {
        const { handleCollectionMailSend } = await import('../../collections/collection-handler.js');
        let before_dispatch: (() => void) | undefined;
        if (isPurchaseOrderMailReference(input.reconciliation_id)) {
          const service = deps.getExecuteDeps?.()?.getPurchaseRequests?.();
          if (!service) throw new RpcError('not_configured', 'Purchase order validation is unavailable.', 503);
          before_dispatch = service.guardSend(input);
        } else if (isIntakeReplyMailReference(input.reconciliation_id)) {
          const service = deps.getExecuteDeps?.()?.getIntakeReplyDeadlines?.();
          if (!service) throw new RpcError('not_configured', 'Intake reply validation is unavailable.', 503);
          before_dispatch = await service.guardSend(input);
        } else if (isGuardedCustomerMailReference(input.reconciliation_id)) {
          const live = deps.getExecuteDeps?.();
          const getReminders = isBookingWaitlistOfferMailReference(input.reconciliation_id) ? live?.getBookingWaitlist
            : isCustomerAccountPaymentReminderReference(input.reconciliation_id) ? live?.getCustomerAccountPaymentReminderService
            : isCustomerRefundReceiptReference(input.reconciliation_id) ? live?.getCustomerRefundService
            : isCustomerAccountPaymentReference(input.reconciliation_id) ? live?.getCustomerAccountPaymentService
            : isCustomerAccountStatementReference(input.reconciliation_id) ? live?.getCustomerAccountStatementService
            : isCustomerJobPaymentStatementReference(input.reconciliation_id) ? live?.getCustomerJobPaymentStatementService
            : isCustomerPaymentReceiptReference(input.reconciliation_id) ? live?.getCustomerPaymentReceiptService
            : input.reconciliation_id.startsWith(SIGNOFF_REMINDER_REFERENCE_PREFIX)
            ? live?.getQuoteSignoffReminderService : input.reconciliation_id.startsWith(PAYMENT_REMINDER_REFERENCE_PREFIX)
              ? live?.getQuotePaymentReminderService : live?.getQuoteCompletionReminderService;
          if (!getReminders) {
            throw new RpcError('not_configured', 'Customer email validation is unavailable.', 503);
          }
          before_dispatch = await getReminders().guardSend(input);
        }
        const { mailFollowUpSend, mailDraftSends } = deps.getExecuteDeps?.() ?? {};
        try {
          return await dispatchMailWithReplyWatch(input, mailFollowUpSend, guard =>
            handleCollectionMailSend({ registry: deps.collectionRegistry }, input, guard ? { before_dispatch: guard } : undefined),
          before_dispatch, mailDraftSends);
        } catch (err) {
          // A fenced send that ended without an outcome — this attempt, or an
          // earlier one a retry just ran into — is the OWNER's to settle: ask them
          // "Did this email go out?" (once per claim; it waits under the bell).
          // Best-effort: the failure below stands either way.
          const reconciliation_id = (input as { reconciliation_id?: unknown }).reconciliation_id;
          if (typeof reconciliation_id === 'string' && deps.db) {
            try {
              await raiseMailSendOutcomeAsk({
                notifier: deps.getExecuteDeps?.()?.preflightNotifier,
                claims: createMailSendClaimStore(deps.db),
                reconciliation_id,
                now: Date.now(),
              });
            } catch {
              /* the refusal still reaches the run; the next retry asks again */
            }
          }
          throw err;
        }
      },
      // 2026-12-24 — a reminder about missing documents, with an upload link made for it. Reception is composed after this
      // config, so the service is read when a step runs. The email goes the way of every other (`mailSend` above); only
      // `document-reminders.ts` ever holds the link.
      mailDocumentReminderStatus: async (input) => documentReminders().status(input),
      mailDocumentReminderSend: async ({ run_id, ...input }) => {
        const { handleCollectionMailSend } = await import('../../collections/collection-handler.js');
        // A run that waited for the owner's yes goes on under its own id, and its entry says when it asked. One that makes
        // up for a missed time of its schedule counts as that one.
        const entry = run_id === undefined ? undefined : await deps.auditLog?.get(run_id);
        const due_at = entry?.backfill?.due_at ?? (run_id === undefined ? undefined : deps.getExecuteDeps?.()?.inFlightRegistry?.dueAt(run_id));
        const asked_at = due_at ?? entry?.started_at;
        return documentReminders().send({ ...input, ...(asked_at !== undefined ? { asked_at } : {}) }, {
          send: (message, internal) => handleCollectionMailSend({ registry: deps.collectionRegistry }, message, internal),
          address: (instance) => deps.getExecuteDeps?.()?.listSendCapableMailboxes?.().find((mailbox) => mailbox.name === instance)?.address ?? '',
          askWhetherItWentOut: async (reconciliation_id) => {
            if (!deps.db) return;
            await raiseMailSendOutcomeAsk({ notifier: deps.getExecuteDeps?.()?.preflightNotifier, claims: createMailSendClaimStore(deps.db),
              reconciliation_id, now: Date.now() }).catch(() => undefined); // the refusal still reaches the run; the next one asks again
          },
        });
      },
      // D-210 §7 — notify a booking's visitor server-side. Wired only when the
      // link store + booking store + booking-PII key are ALL present (the
      // reception stack is up + the FileVault key source exists); absent ⇒ the
      // kernel case surfaces SERVER_NOT_REACHABLE like any unwired dispatcher.
      // The resolved visitor address never returns to the recipe — the seam
      // reports only { notified }. Delegates the actual send to the SAME
      // collection.mail.send path as mailSend above (capability check, sender ≠
      // to guard, mail_send audit), so a booking-visitor notice and a plain
      // recipe send are indistinguishable on the wire.
      // ⚠ Gated on the WORK-ENTITY store since D-210 A.2 (slice 3b), not the
      // annotation store: the seam reads the booking's own
      // `reception_record_id` instead of walking a `scheduled-from` link.
      ...(deps.receptionBookingMintStore
        && deps.receptionProjectionBookingStore
        && deps.getFormSubmissionPiiKey
        ? {
            notifyBookingVisitor: async (input) => {
              const { handleNotifyBookingVisitor } = await import(
                '../../ports/reception/notify-booking-visitor.js'
              );
              const { handleCollectionMailSend } = await import(
                '../../collections/collection-handler.js'
              );
              return handleNotifyBookingVisitor(
                {
                  readBooking: (id) => deps.receptionBookingMintStore!.readBooking(id),
                  findBooking: (request_id) =>
                    deps.receptionProjectionBookingStore!.findById(request_id),
                  getFormSubmissionPiiKey: deps.getFormSubmissionPiiKey!,
                  mailSend: (mailInput) =>
                    handleCollectionMailSend(
                      { registry: deps.collectionRegistry },
                      mailInput,
                      // D-210 audit finding 3b — promote the seam's own declaration
                      // into the TRUSTED third parameter. `notify-booking-visitor`
                      // sets this because its `to` is a sealed visitor address; the
                      // handler deliberately refuses to read the flag out of `args`,
                      // so a wire caller cannot suppress its own audit recipients.
                      {
                        redact_audit_recipients:
                          mailInput.redact_audit_recipients === true,
                      },
                    ),
                },
                input,
              );
            },
          }
        : {}),
      // D-122 follow-on — notification-send dispatcher bridge. Each
      // channel resolves to the user's first enrolled
      // `connection.notification.<name>` record matching the channel's
      // subtype (slack / telegram / email / in-app); dispatch routes
      // through the same connection-notification handler the connection
      // adapter uses, so re-enrollments + auth refreshes pick up
      // immediately. In-app needs no record (D-312). A channel with no
      // record surfaces in `failed[]` when the recipe named it; a send that
      // names none skips it, unless nothing got through at all.
      notificationSend: async (input) => {
        const { handleNotificationSend } = await import('../../notification-handler.js');
        return handleNotificationSend(
          {
            dispatchers: deps.notificationChannelDispatchers ?? {},
            ...(deps.notificationRecipeName !== undefined ? { recipeNameOf: deps.notificationRecipeName } : {}),
            ...(deps.ownerSurfaceLink !== undefined ? { ownerSurfaceLink: deps.ownerSurfaceLink } : {}),
          },
          input as Parameters<typeof handleNotificationSend>[1],
        );
      },
      ...(deps.sharedStore && deps.inboundTokenStore && mcpCallbackContractDefinitions
        ? {
            notificationRecipeCallback: async (input) => {
              const { enqueueMcpRecipeCallback } = await import(
                '../../mcp-recipe-callback.js'
              );
              return enqueueMcpRecipeCallback(
                {
                  store: deps.sharedStore!,
                  inboundTokenStore: deps.inboundTokenStore!,
                  isContractLive: (contract_id) => {
                    const definition = mcpCallbackContractDefinitions.get(contract_id);
                    return definition !== null && isContractActive(definition, Date.now());
                  },
                  permitsMcpDoor: (contract_id) => {
                    const definition = mcpCallbackContractDefinitions.get(contract_id);
                    return definition !== null && contractPermitsDoorType(definition, 'mcp');
                  },
                },
                input,
              );
            },
          }
        : {}),
      kitchenDraftImport: async (input, meta) => {
        const importer = deps.getExecuteDeps?.()?.kitchenDraftImport;
        if (!importer) throw new Error('Kitchen draft imports are unavailable until the owner service is ready.');
        return importer(input, meta);
      },
      // D-402 slice A5 — an AI app's draft request, bound late as the importer is.
      kitchenDraftFromJob: async (input, meta) => {
        const make = deps.getExecuteDeps?.()?.kitchenDraftFromJob;
        if (!make) throw new Error('Making a recipe from a job is unavailable until the owner service is ready.');
        return make(input, meta);
      },
      kitchenDraft: async (method, input, meta) => {
        const access = deps.getExecuteDeps?.()?.kitchenDraft;
        if (!access) throw new Error('Kitchen draft access is unavailable until the owner service is ready.');
        return access(method, input, meta);
      },
      draftForChange: (input, meta) => {
        const read = deps.getExecuteDeps?.()?.mailDraftForApproval;
        if (!read) throw new Error('Saved drafts are unavailable until the owner service is ready.');
        return draftForChange(input, meta, read).request;
      },
      mailDraft: async (method, input, meta) => {
        const draft = deps.getExecuteDeps?.()?.mailDraft;
        if (!draft) throw new Error('Saved drafts are unavailable until the owner service is ready.');
        return draft(method, input, meta);
      },
      // D-264 — same late-bound shape as `mailDraft` above: the owner service
      // composes the export dispatcher after this config is built, so the
      // lookup happens per call rather than at wiring time.
      mailDraftSaveToMailbox: async (input, meta) => {
        const exporter = deps.getExecuteDeps?.()?.mailDraftSaveToMailbox;
        if (!exporter) throw new Error('Exporting a draft to the mailbox is unavailable on this server.');
        return exporter(input, meta);
      },
      preapprovalRequest: async (input, meta) => {
        const request = deps.getExecuteDeps?.()?.preapprovalRequest;
        if (!request) throw new Error('Pre-approval requests are unavailable until the owner review service is ready.');
        return request(input, meta);
      },
      ...(deps.sellerStore
        ? {
            sellerOfferEnsure: async (input) => deps.sellerStore!.ensureOffer({
              ...input,
              now: Date.now(),
            }),
            sellerOfferFulfillmentAttach: async (input) =>
              deps.sellerStore!.attachOfferFulfillmentRecipe({
                ...input,
                now: Date.now(),
              }),
            sellerOfferGet: async (input) => ({
              offer: deps.sellerStore!.getOffer(input.offer_id),
            }),
            sellerOfferList: async (input) => ({
              offers: deps.sellerStore!.listOffers(input),
            }),
            // D-196 §4.5 — the vendor-neutral tier read. ⛔ Rows cross the
            // recipe boundary ONLY through `toPublicSellerTier` (an explicit
            // pick): `template_contract_id` — the private authority pointer —
            // and tier row ids never reach step state. The dispatcher slot is
            // typed on `SellerTierPublic`, so wiring the raw row here would
            // not compile.
            sellerTierGet: async (input) => {
              const tier = deps.sellerStore!.findTier(input);
              return { tier: tier === null ? null : toPublicSellerTier(tier) };
            },
            sellerTierList: async (input) => ({
              tiers: deps.sellerStore!.listTiers(input).map(toPublicSellerTier),
            }),
          }
        : {}),
      // ── D-207 §4.3 — core.seller.order ───────────────────────────────────
      // Thin pass-through by design. Every fence — the F5 evidence-phase refusal,
      // the underpay check, the F6 double-session conflict, the CAS — lives at the
      // STORAGE boundary, because this wiring is only one of the store's possible
      // callers and a check that guards a single door is not a fence.
      ...(deps.sellerOrderStore
        ? {
            sellerOrderOpen: async (input) =>
              deps.sellerOrderStore!.openOrder({ ...input, now: Date.now() }),
            sellerOrderGet: async (input) => ({
              order:
                input.order_handle !== undefined
                  ? deps.sellerOrderStore!.getOrderByHandle(input.order_handle)
                  : deps.sellerOrderStore!.getOrder(input.order_key!),
            }),
            sellerOrderList: async (input) => ({
              orders: deps.sellerOrderStore!.listOrders(input),
            }),
            sellerOrderQuote: async (input) =>
              deps.sellerOrderStore!.quoteOrder({ ...input, now: Date.now() }),
            sellerOrderAttachPayment: async (input) =>
              deps.sellerOrderStore!.attachOrderPayment({ ...input, now: Date.now() }),
            sellerOrderConfirmPayment: async (input) =>
              deps.sellerOrderStore!.confirmOrderPayment({
                order_key: input.order_key,
                expected_revision: input.expected_revision,
                evidence: input.evidence as never,
                now: Date.now(),
              }),
            sellerOrderConfirmRenewalPayment: async (input) =>
              deps.sellerOrderStore!.confirmOrderRenewalPayment({
                order_key: input.order_key,
                expected_revision: input.expected_revision,
                evidence: input.evidence as never,
                now: Date.now(),
              }),
            sellerOrderConfirmRefund: async (input) =>
              deps.sellerOrderStore!.confirmOrderRefund({
                order_key: input.order_key,
                expected_revision: input.expected_revision,
                evidence: input.evidence as never,
                now: Date.now(),
              }),
            // `input.artifact` is already a verified `PinnedCasFileRef` — the kernel
            // case re-read the bytes through `dataFileRead` and refused a mismatch
            // before we were reached. The store re-guards the carrier anyway.
            sellerOrderAttachArtifact: async (input) =>
              deps.sellerOrderStore!.attachOrderArtifact({ ...input, now: Date.now() }),
            sellerOrderTransition: async (input) =>
              deps.sellerOrderStore!.transitionOrder({ ...input, now: Date.now() }),
            sellerOrderLinkWorkEntity: async (input) =>
              deps.sellerOrderStore!.linkOrderWorkEntity({ ...input, now: Date.now() }),
            sellerOrderLinkCustomer: async (input) =>
              deps.sellerOrderStore!.linkOrderCustomer({ ...input, now: Date.now() }),
          }
        : {}),
      ...(deps.sellerStore && deps.contractStore && deps.inboundTokenStore
        ? {
            customerAccessIssue: async (input) => {
              const {
                lifecycle,
                toPublicClaim,
                deliverSellerCustomerClaimEmail,
                readSellerCustomerAfterClaimDelivery,
              } = await createCustomerAccessLifecycle();
              const result = lifecycle.issueCustomer(input);
              const claim = result.issued_claim === null
                ? null
                : toPublicClaim(result.issued_claim);
              const claim_email_delivery =
                result.result === 'created'
                && input.lifecycle_source !== 'manual'
                && result.issued_claim !== null
                && claim !== null
                  ? await deliverSellerCustomerClaimEmail({
                      deps: {
                        sellerStore: deps.sellerStore!,
                        isLiveSendCapableMailInstance: (instanceId) => {
                          const collection = deps.collectionRegistry.get(
                            'mail',
                            instanceId,
                          );
                          return collection !== undefined
                            && 'sendCapable' in collection
                            && collection.sendCapable === true
                            && 'send' in collection
                            && typeof collection.send === 'function';
                        },
                        sendClaimMail: async (mail) => {
                          const { handleCollectionMailSend } = await import(
                            '../../collections/collection-handler.js'
                          );
                          return handleCollectionMailSend(
                            { registry: deps.collectionRegistry },
                            {
                              instance: mail.instance_id,
                              to: [mail.to],
                              subject: mail.subject,
                              body_text: mail.body_text,
                            },
                          );
                        },
                      },
                      customer_id: result.customer.customer_id,
                      email: result.customer.email,
                      issued_claim: result.issued_claim,
                      public_claim: claim,
                    })
                  : null;
              return {
                result: result.result,
                customer: readSellerCustomerAfterClaimDelivery(
                  deps.sellerStore!,
                  result.customer,
                ),
                claim,
                claim_email_delivery,
              };
            },
            customerAccessExtend: async (input) => {
              const { lifecycle } = await createCustomerAccessLifecycle();
              // D-309 — how an end date was set is the server's to record: a
              // step, chat or MCP call naming one is a hand change, whatever it
              // claims. Dropped here, never forwarded.
              const { period_origin: _serverOnly, ...request } = input as typeof input
                & { readonly period_origin?: unknown };
              return { customer: lifecycle.extendCustomer(request) };
            },
            customerAccessSwapTier: async (input) => {
              const { lifecycle } = await createCustomerAccessLifecycle();
              return { customer: lifecycle.swapCustomerTier(input) };
            },
            customerAccessClose: async (input) => {
              const { lifecycle } = await createCustomerAccessLifecycle();
              return { customer: lifecycle.closeCustomer(input) };
            },
          }
        : {}),
      // D-145 PA3 — work-entity CRUD dispatchers. Composed via
      // `createWorkEntityDispatchers` (built above so the spread here
      // stays a plain object) which threads the storage layer + resolver
      // + (optional) per-vendor write hooks. Source resolution + write-
      // capability gate + commitment lifecycle state machine all live in
      // the composer — the bin-side wire is deliberately thin so re-
      // using the composer in test harnesses doesn't fork the production
      // behaviour. PA3 ships no vendor write hooks (HubSpot / Salesforce
      // task adapters land in PA4+); connection-Source writes surface
      // `SOURCE_NOT_WRITE_CAPABLE` until then.
      ...(deps.situationQuery ? { situationQuery: deps.situationQuery } : {}),
      ...(deps.situationAccess ? { assertReadScope: (slug, source) => assertKernelReadScope(deps.situationAccess!, slug, source) } : {}),
      ...(deps.workEntityDispatchers ?? {}),
      ...assetKernelReadGates(deps.workEntityDispatchers ?? {}, readGrantResolver, deps.situationAccess),
      ...(deps.reminderDispatchers ?? {}),
    } satisfies KernelDispatchers,
  };
};
