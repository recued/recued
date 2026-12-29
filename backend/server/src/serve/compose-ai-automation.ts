/** D-410 slice 3 — the AI automation service as `recued serve` composes it, from the listeners: its store, the reads
 *  the host fills a case's turn from, the rating pass, the thread's Chat (D-408) and the chat's own queue.
 *
 *  Its own module so a composed test runs the server's wiring rather than a copy of it. What it reads from the app it
 *  reads when it is used (the model and the chat), never once at composition.
 *
 *  Slice 4a, part 1's sixth step — a reply withdrawn by a take-over, or written while the owner holds the case, is kept
 *  in the case's Chat as a draft (`createAiAutomationDraftKeeper`), and a case whose view changed is announced to the
 *  paired apps (`ai_automation.case_changed`, ids only).
 *
 *  Slice 4b — the readers of an automation's What it does (§17.3), each reading its piece where it is set, as the run
 *  reads it: the mail its triggers take as the claim matches a new email, its notes from the owner's memory, its lookups
 *  as the lookup checks its app, its model as a run finds it, its asks' channels by their fan-out's rule, and the
 *  pauses as the worker obeys them, and (ruling 17) the owner's recipes its records can start: the rules that are on as
 *  a fire finds them, with what the composition root hands in (what a recipe makes, the pre-approvals, the ledger).
 *  The Set up page's line for each AI automation reads the recipes that declare one as the recipe list holds them. */
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  isFreePoolSource,
  AI_AUTOMATION_COMMENT_DRAFT_MODEL, AI_AUTOMATION_DISCORD_DRAFT_MODEL, AI_AUTOMATION_COMMENT_REPLY_TOOL, aiAutomationUsesModel,
  AI_AUTOMATION_VARIABLE_WORDS, aiAutomationAddressOf, aiAutomationLeadLine, chatMailReplyDraftOf, MAIL_DRAFT_SOURCE_MAX, recipeAiAutomationWorks,
  SALES_VARIABLES, SUPPORT_DRAFT_VARIABLES, SUPPORT_VARIABLES, TENANT_REQUEST_VARIABLES, type ChatMailReplyDraft, type ChatPlanWithdrawal, type CollectionRecord, type Dish, type EventTrigger, type IngredientManifest,
  type MailWorkThreadChatRequest, type MailWorkThreadChatResult, type RecuedServerSignature, AI_AUTOMATION_ORDER_ASK_KIND,
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_ERRAND_ASK_KIND, MAIL_FACT_STATE_VARIABLE,
} from '@recued/contracts';
import { eventPath, matchesPattern } from '@recued/warehouse-events';
import { holdsPiiAliasToken } from '@recued/transforms';
import type { NotificationMessage } from '@recued/notification';
import type { NotificationBlock } from '@recued/notification';
import type { AiAutomationNotifyHolds } from '../ai-automation/notify-first.js';
import { unpinnedImapMailboxes } from '../ai-automation/sender-check.js';
import { createAiAutomationNotifyHolds, type AiAutomationNotifyHoldsDeps } from '../ai-automation/notify-first-holds.js';
import { defaultQuietHoursPolicy, resolveServerTimeZone, shouldSuppressForQuietHours } from '@recued/contracts';
import type { NotifyFirstTiming } from '@recued/contracts';
// D-410 slice 10, part 4 — whether an automation's Auto is on, read live from its dish.
import { aiAutomationAutoOn, caseAlertLabel, switchedOverAiAutomation } from '@recued/contracts';
// D-410 slice 12e, its second part — a tenant's repair, told to the owner (ruling 32), and Rental Book as its case reads it.
import { aiAutomationTenantRepairNotice } from '@recued/contracts';
import {
  RENTAL_BOOK_CURRENCY_KEY, RENTAL_BOOK_OWNER, rentalBookTenancies, type AiAutomationRentBook, type AiAutomationTenancies,
} from '../ai-automation/tenant-requests.js';
// D-410 slice 12e, its third part — asking the contractor, and the day told to the tenant (ruling 34).
import { AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, bookingLocalDay } from '@recued/contracts';
// D-410 slice 12e, its fourth part — rent: its reminders asked of the owner, and swept (ruling 34).
import { AI_AUTOMATION_RENT_ASK_KIND } from '@recued/contracts';
import {
  createAiAutomationRentReminders, startAiAutomationRentSweeps, type AiAutomationRentReminders,
} from '../ai-automation/rent-reminders.js';
import { createAiAutomationTenantContractors, type AiAutomationTenantContractors } from '../ai-automation/tenant-contractors.js';
import type { ScheduledSituations } from '../situations/scheduled-situations.js';
import type { QuietHoursStore } from '../storage/quiet-hours-store.js';
import type { ServerTimeZoneStore } from '../storage/server-timezone-store.js';
import type { AuditLogStore, CheckpointStore } from '@recued/storage';
import { PREFLIGHT_HANDLER_KIND } from '@recued/gateway';
import type { PublicAddressService } from '../public-address.js';
import { countOwnerSettings } from '../owner-settings-count.js';
import type { ContractStore } from '../storage/contract-store.js';
import {
  createAiAutomationService, type AiAutomationCaseNotice, type AiAutomationDish, type AiAutomationLeadAsk, type AiAutomationMailTaken, type AiAutomationUnworkedEmail,
  type AiAutomationService, type AiAutomationServiceDeps,
  // D-410 part 5d, step 4d — a paid-documents automation's What it does readers.
  type AiAutomationPaidDocumentsWhatReaders,
} from '../ai-automation/ai-automation-service.js';
// Step 4d — a dish's settings as a run of it merges them.
import { mergeRecipeConfigLayers } from '../recipe-effective-config.js';
import { senderLookupInstalled } from '../ai-automation/case-lookup.js';
import { createAiAutomationLeads, type AiAutomationLeadsDeps } from '../ai-automation/lead.js';
import { aiAutomationNameOf } from '../ai-automation/automation-name.js';
import { recordStartsOf, type RecordStartRule, type RecordStartsDeps } from '../ai-automation/record-starts.js';
import {
  recordStartsPreviewOf, rulesOnIn, type RecordStartsPreviewDeps,
} from '../ai-automation/record-starts-preview.js';
import { approvalChannelsNowOf, ownerTimeZoneOf } from '../composition/bin/wire-execute-deps.js';
import { isServerPausedIn } from '../server-state.js';
import type { ChatRpcDeps } from '../chat-handler.js';
import type { EventBus } from '../events/bus.js';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import {
  createAiAutomationOrderWork, createAiAutomationPaidDocuments, createPaidDocumentPayerRead, createStripeDisputeReads,
  paidDocumentAutomationsOf,
  startAiAutomationOrderSweeps, type AiAutomationOrderWork, type AiAutomationPaidDocuments,
} from '../ai-automation/paid-documents.js';
import {
  createAiAutomationInvoiceReminders, invoiceBookBooks, startAiAutomationInvoiceSweeps, type AiAutomationInvoiceReminders,
  type InvoiceRemindersBooks,
} from '../ai-automation/invoice-reminders.js';
import { followBook, recordChangesOf, type BookChanges } from '../ai-automation/book-changes.js';
import {
  createAiAutomationErrands, startAiAutomationErrandSweeps, workEntityErrandCommitments, type AiAutomationErrands,
  type ErrandCommitments,
} from '../ai-automation/errands.js';
import type { WorkEntityStore } from '../storage/work-entity-store.js';
import type { MailFactStore } from '../storage/mail-fact-store.js';
import { handleWorkEntityCommitmentClose, type WorkEntityCrudRpcDeps } from '../work-entity-crud-handler.js';
import { INVOICE_BOOK_OWNER, type RecordsStore } from '../records/store.js';
import { customerFollowUpOwnsInvoice } from '../customer-payment-reminder-coordination.js';
import { handleExecute } from '../execute-handler.js';
import { createOpProofRecordReader } from '../op-proof-read.js';
// D-410 slice 12d, its second part — a store's orders followed (ruling 31).
import {
  createAiAutomationStoreOrders, createShopifyStoreOrderReads, startAiAutomationStoreOrderSweeps,
  type AiAutomationStoreOrders, type StoreOrderReads,
} from '../ai-automation/store-orders.js';
// D-410 slice 12g, its second part — the comments on the owner's YouTube channel (ruling 35).
import {
  createAiAutomationComments, createYouTubeCommentReads, startAiAutomationCommentSweeps, type AiAutomationComments,
  type YouTubeCommentReads,
} from '../ai-automation/comments.js';
import { createDiscordComments, createDiscordCommentReads, type DiscordCommentInputs } from '../ai-automation/discord-comments.js';
import {
  caseCommentRunSettled, commentReplyTargetOf, commentsLeftOpen, DISCORD_COMMENT_REPLY, YOUTUBE_COMMENT_REPLY, type PendingCommentReply,
} from '../ai-automation/case-comment.js';
import { createAiAutomationCommentWork } from '../ai-automation/comment-work.js';
import { caseLookupConnection } from '../ai-automation/case-lookup.js';
import { bundledPackManifestOf, catalogSlotsFrom } from '../pack-connection-slots.js';
import { bindingsForCatalogs } from '../storage/connection-catalog-binding-store.js';
import { cancelHeldWrite, createHeldWriteWithdrawal } from '../chat-held-writes.js';
import { raiseRoundGather } from '../chat-gather.js';
import { AI_AUTOMATION_RATING_MANIFEST, type AiAutomationKnowledgeNote } from '../ai-automation/rating.js';
import { AI_AUTOMATION_DRAFT_READING_MANIFEST } from '../ai-automation/draft-reading.js';
import { startAiAutomationCommentTurn, startAiAutomationTurn } from '../ai-automation/turn-start.js';
import { HIRING_MANIFEST, createCandidateLookup } from '../ai-automation/hiring.js';
import {
  MAIL_SENDER_CHECK_FIELD, mailSentByOwner, storedReplyTo, storedSenderCheck, type MailCollection, type MailSendInput, type MailSendResult,
} from '../collections/mail/mail-collection.js';
import { mailReplyParentId } from '../collections/mail/provider.js';
import { storedReplyAutomation } from '../collections/mail/reply-automation.js';
import type { CollectionRegistry } from '../collections/registry.js';
// D-410 slice 7, part 4 — a paid document's template, by its saved file, for what its send is learned as.
import type { InboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { EMAIL_AUTOMATION_RECIPE_ID, type AiAutomationInbox, type AiAutomationTemplateAtom } from '@recued/contracts';
import type { RecipeStore } from '../recipe-store.js';
import { aiPausedUntil, isAiPaused } from '../housekeeping/trust-store.js';
import { suggestTemplate, TEMPLATE_MANIFEST } from '../ai-automation/suggest-template.js';
import { mailFactAiCallThrough, readMailFactAiEmail } from '../mail-facts/ai-pass.js';
import { createMailSendClaimStore } from '../storage/mail-send-claim-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
// D-410 slice 10 — an op in the owner's words, for the digest's calls on the owner's word.
import { heldCallOpLabel } from '../trigger-preapproval-ops.js';
import type { AppContext } from './compose-app-context.js';

import type { CollectionContext } from './compose-collection-context.js';

/** Switching on a guided job requires the installed mail recipe and the exact account the owner reviewed. */
export const emailInboxReady = (
  recipes: Pick<RecipeStore, 'get' | 'getStored'>,
  collection: Pick<CollectionContext, 'mailStack' | 'collectionRegistry'>,
  inbox: AiAutomationInbox,
): boolean => {
  const recipe = recipes.get(EMAIL_AUTOMATION_RECIPE_ID);
  const events = recipe?.event_triggers;
  const instances = collection.mailStack?.instances;
  const account = instances?.get('mail', inbox.slug);
  const mailbox = collection.collectionRegistry.get('mail', inbox.slug) as MailCollection | undefined;
  return recipes.getStored(EMAIL_AUTOMATION_RECIPE_ID)?.publisher_id === 'recued-core'
    && recipeAiAutomationWorks(recipe) === 'mail' && events?.length === 1 && events[0]?.event === 'data.mail.**.created'
    && account != null && account.auth_state !== 'expired' && account.auth_state !== 'unauthorized'
    && mailbox?.receiveCapable === true && mailbox.sendCapable
    && instances?.getIncarnation?.('mail', inbox.slug) === inbox.receive_incarnation;
};

export interface ComposeAiAutomationInput {
  readonly protectedTime?: import('../ai-automation/protected-time.js').ProtectedTime;
  readonly db: Database.Database;
  readonly app: Pick<AppContext,
    | 'keys' | 'chatDeps' | 'cacheBlobs' | 'privateAiCall' | 'privateAiCallForSession' | 'contactStoreRef' | 'userMemoryStore' | 'serverState'
    | 'warehouseBus' | 'bindAiAutomation' | 'resolveLlmConfig' | 'onChatRunSettled' | 'goalsRef'>;
  readonly registry: Pick<CollectionRegistry, 'list'>;
  /** D-410 ruling 28 — each IMAP mailbox's pinned checker: one unpinned is named on What it does, and the pin's own email
   *  is the owner's, which no automation answers. Absent ⇒ none is pinned. */
  readonly checkerPins?: Pick<import('../storage/mail-checker-pin-store.js').MailCheckerPinStore, 'checkerOf' | 'isPinEmail'>;
  /** Every dish too (slice 4b): an automation's What it does names the other automations that work its mail. */
  readonly dishes: { get(dish_id: string): Dish | null; list(): readonly Dish[] };
  /** D-410 slice 12a — D-408's reply watches: those the owner gave their mailbox's automation to follow up (ruling 29). */
  readonly mailFollowUps?: Pick<import('../storage/mail-follow-up-store.js').MailFollowUpStore, 'automationIds' | 'get'>;
  /** D-410 slice 12a — the owner's stop list (Purpose, §3.2), which every follow-up is held back by. */
  readonly stopListed?: (email: string) => import('@recued/contracts').ContactStopListEntry | undefined;
  /** D-410 slice 12a — and its writer, for a person who asks not to be written to again. */
  readonly stopListAdd?: import('../ai-automation/ai-automation-service.js').AiAutomationServiceDeps['stopListAdd'];
  /** D-410 slice 4b — the server's recipes: an automation whose dish has no name of its own is shown under its
   *  recipe's (D-319: a recipe's one dish shows under the recipe's name), and the Set up page has a line for each
   *  recipe that declares an AI automation. Required, so no composition shows its cases unnamed by leaving it out. */
  readonly recipes: Pick<RecipeStore, 'get' | 'ids'>;
  /** Every trigger too (slice 4b): an automation's What it does reads which mail its dish's triggers take. Ruling 17 —
   *  and the owner's switch on each, behind a reviewed run's park (`ownerEnabled`): a park ends. */
  readonly triggers: {
    get(trigger_id: string): { readonly dish_id?: string } | null;
    list(): readonly EventTrigger[];
    ownerEnabled(trigger_id: string): boolean;
  };
  /** Slice 4b — an installed catalog, by its slug: whether a lookup's app is installed, and a data op's app's name.
   *  Absent ⇒ What it does says it could not read whether a lookup's app is installed. */
  readonly manifestOf?: (slug: string) => IngredientManifest | undefined;
  /** D-410 slice 10 — what the gate kept of each automation's calls, for its digest: those Recued's checks refused, and
   *  those that ran on the owner's word. Absent: the digest says neither. */
  readonly automationGate?: Pick<import('../storage/automation-gate-ledger-store.js').AutomationGateLedgerStore,
    'counts' | 'forget' | 'onRefusalAlert' | 'recentAlert'>;
  /** D-410 slice 10, the digest's third step, its second part — how many of the owner's own settings stand apart from
   *  Recued's proposals, said under what the automations did (`aiAutomationOwnerSettingsInput`). Absent: not said. */
  readonly ownerSettings?: () => import('@recued/contracts').OwnerSettingsCount;
  /** D-410 part 5c, step 4a — a booking app's reads, run as the owner's own call, for where an automation books
   *  (`createBookingAppRead`). Absent: its page reads nothing, and says so. */
  readonly bookingAppRead?: import('../ai-automation/ai-automation-service.js').AiAutomationServiceDeps['bookingAppRead'];
  readonly candidateLookup?: ReturnType<typeof createCandidateLookup>;
  /** D-410 part 5d — paid documents (§7.6): the order store, whose payments confirmed paid open their cases; the offer
   *  each order sells; the form each was made from; and the payer at Stripe (`createPaidDocumentPayerRead`). Absent:
   *  no order opens a case. */
  readonly paidDocuments?: {
    readonly orders: Pick<import('../storage/seller-order-store.js').SellerOrderStore,
      'onPaid' | 'onChanged' | 'getOrder' | 'listOrders' | 'getOrderByPayment'>;
    /** D-410 part 5d, step 3b — an order's asks, answered by the handler wired here at boot, and the runs its decisions
     *  start, as the server starts any (`handleExecute`). Absent: an order's case opens, and nothing works it. */
    readonly block?: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    readonly runRecipe?: import('../ai-automation/paid-documents.js').OrderWorkDeps['runRecipe'];
    readonly paused?: (automation_id: string) => string | undefined;
    readonly offers: Pick<import('../storage/seller-store.js').SellerStore, 'getOffer'>;
    readonly responses: Pick<import('../storage/form-response-store.js').FormResponseStore, 'findById'>;
    readonly payerEmailOf?: import('../ai-automation/paid-documents.js').PaidDocumentsDeps['payerEmailOf'];
    /** D-410 ruling 33 — Stripe's disputes, read by the paid orders' sweep. Absent: none is read. */
    readonly disputes?: import('../ai-automation/paid-documents.js').StripeDisputeReads;
    /** D-410 part 5d, step 4d — a dish's settings as a run of it reads them: its group's under its own. Absent: its own. */
    readonly settingsOf?: (dish: Dish) => Record<string, unknown>;
    /** D-410 slice 7, part 4 — a saved file by its record id: its content's SHA-256, its name and its size. A template's,
     *  for what a document's send is learned as; a document's, for its ask's Document row. Null when no such file is kept
     *  here. Absent: no send is learned, and an ask names no file. */
    readonly savedFileOf?: (record_id: string) => { readonly sha256: string; readonly name: string; readonly bytes: number } | null;
  };
  /** Slice 4b — the owner's notification settings, for the channels an automation's asks reach. Absent ⇒ What it does
   *  says it could not read them. */
  readonly askSettings?: Pick<NotificationBlock, 'getNotificationSettings'>;
  /** D-410 ruling 17 — what the owner's recipes an automation's records can start are read from (`recordStartsOf`): what
   *  a recipe's own steps make, the Contracts page's pre-approvals and slice 2's ledger. Absent ⇒ What it does says it
   *  could not read them. */
  readonly recordStarts?: Pick<RecordStartsDeps, 'makes' | 'preapprovals' | 'ledger'>;
  /** D-410 ruling 17, part 4c's second step — what the preview of a change reads besides the pieces above, each where
   *  its handler reads it: the installed recipes and the vendors as the reconcile reads them, a group's settings,
   *  whether a recipe declares support, and a rule's `on` compiled as `triggers.create` compiles it; (2b) what a
   *  rehearsal's activation or an ask's answer would apply; (2c) what a recipe written would make, and the draft a
   *  release's activation would write; (2d) the recipe Discover's install would save, read as the install reads it,
   *  the recipes a reviewed dependency update's apply would write, and those a pack's install would, read by its own
   *  walk run as a plan. Absent (or without `recordStarts`) ⇒ the preview says it cannot read what a change would
   *  start. */
  readonly recordStartsPreview?: Pick<
    RecordStartsPreviewDeps, 'stored' | 'vendorEntities' | 'groupOverlay' | 'recipeAiAutomation' | 'shorthand'
    | 'rehearsalReviewed' | 'askAlwaysAllowsRules' | 'recipeMakes' | 'releaseReviewed' | 'recipeInstallBySlug'
    | 'packUpdateApplied' | 'packInstalled'
  >;
  /** D-408's thread Chat (the mail work service's): made when the thread has none. */
  readonly threadChat: (request: MailWorkThreadChatRequest) => Promise<MailWorkThreadChatResult>;
  /** The owner's notices. Absent ⇒ an unrated message is still handled at Critical, with no notice. Slice 4b — with
   *  `extras`, a notice the producer kept first (`auditLog`): the app alone opens `ui_link_url` (the block's
   *  contract). */
  readonly notify?: (message: NotificationMessage, extras?: AiAutomationNoticeExtras) => Promise<void>;
  /** Slice 4b — where each notice is kept before it goes (`notification_fired`, as `notification.recent` reads them),
   *  so the app links its place and shows one the owner missed when they are back. Absent ⇒ a notice links nothing. */
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  /** Slice 4b — the server's public address, or null: a messenger and email get a notice's place through it, never as
   *  the app's bare address, which opens nothing there. Absent or null ⇒ they get no link. */
  readonly publicBaseUrl?: () => string | null;
  /** Slice 4a — what withdraws a held write (`createHeldWriteWithdrawal`): a case's asks are withdrawn when the owner
   *  answers in its thread or takes it over (ruling 15), each closing everywhere with why, nothing run, as D-343's
   *  replaced day record does. Absent ⇒ only the case's waiting messages are withdrawn. */
  readonly heldWrites?: Omit<Parameters<typeof createHeldWriteWithdrawal>[0], 'plans'> & {
    readonly checkpointStore: Pick<CheckpointStore, 'get'>;
  };
  /** Slice 4a, part 1's sixth step — the server's event bus: a case whose view changed (`ai_automation.case_changed`,
   *  ids only), what waits to go (`ai_automation.waiting_changed`, slice 10) and a draft kept in a case's Chat
   *  (`chat.message_complete`) are told to the paired apps. Absent ⇒ none is told; an app reads the case when it opens
   *  it, and Today its list when it loads. (An object with `emit`, so the bus-reachability sweep, which
   *  reads `.emit({ … })` calls, sees these.) */
  readonly bus?: Pick<EventBus, 'emit'>;
  /** Slice 4a — a mailbox's current enrollment (D-408): a kept draft carries it, so the Chat's Save is refused for a
   *  mailbox enrolled again since. Absent, or none ⇒ the draft's text is kept without Save. */
  readonly mailboxIncarnation?: (slug: string) => string | null;
  /** The server's own signature on what Recued writes in a Chat (a kept draft). */
  readonly signature: RecuedServerSignature;
  /** D-410 part 5b — what a lead's ask is made and answered with (§7.3): the owner's asks, and their Recued tasks (a
   *  task made, read, and given a dated update from an email). Absent ⇒ a lead is told in a notice, as before 5b. */
  readonly leads?: Pick<AiAutomationLeadsDeps, 'block' | 'createTask' | 'readTask' | 'addTaskUpdate' | 'crm'>;
  /** D-410 part 5e — the price checkpoint (§3.9): what proves a price recipe and runs it as the owner's own, and the
   *  dish's one write for its price source. Absent ⇒ no price source is tried or kept, and no case has a price. */
  readonly prices?: Pick<AiAutomationServiceDeps, 'prices' | 'keepPriceSource'>;
  /** D-410 slice 12b — getting paid (§7.5): the owner's books, whose open invoices the automation that reminds opens
   *  its cases on (`aiAutomationInvoiceRemindersInputs`), and the owner's asks its reminders ask in. Absent: no invoice
   *  opens a case, and a getting-paid case's timer waits. */
  readonly invoiceReminders?: {
    readonly claims?: import('../ai-automation/invoice-claims.js').InvoiceClaims;
    readonly books: InvoiceRemindersBooks;
    /** Each change of the book: what waits for the owner's yes is held against it at once. Absent: at the next sweep. */
    readonly changes?: BookChanges;
    readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    /** The pause holding an automation, in words: Pause AI or its own. Absent: its own, as its settings say. */
    readonly paused?: (automation_id: string) => string | undefined;
  };
  /** D-410 slice 12c — errands (§7.5, ruling 30): the owner's bills and renewals as the Bills and Subscriptions packs keep
   *  them (`aiAutomationErrandsInputs`), and the owner's asks its cases ask in. Absent: no commitment opens a case, and
   *  an errand case's timer waits. */
  /** D-410 slice 12d, its second part — a store's orders (ruling 31): Shopify's reads through its pack, and the store
   *  connection D-320's rule gives a run that names none (`aiAutomationStoreOrdersInputs`). Absent: no store's orders
   *  are read. What you see, its first step — and the slot a dish names its store by, and whether one named is set up. */
  readonly storeOrders?: {
    readonly reads: () => StoreOrderReads | undefined;
    readonly defaultConnection: () => string | undefined;
    readonly connectionSlot?: () => string;
    readonly isSetUp?: (connection: string) => boolean;
    /** …its third step — a connection's name as Connections shows it, for its What it does. */
    readonly displayName?: (connection: string) => string | undefined;
  };
  /** D-410 slice 12g, its second part — the comments on the owner's YouTube channel (ruling 35): YouTube's reads through its
   *  pack, the connection D-320's rule gives a run that names none, the slot a dish names its channel by, and whether one
   *  named is set up (`aiAutomationCommentsInputs`). Absent: no channel's comments are read. */
  readonly comments?: {
    readonly reads: () => YouTubeCommentReads | undefined;
    readonly discord?: DiscordCommentInputs;
    readonly defaultConnection: () => string | undefined;
    readonly connectionSlot?: () => string;
    readonly isSetUp?: (connection: string) => boolean;
    readonly displayName?: (connection: string) => string | undefined;
  };
  readonly errands?: {
    readonly commitments: ErrandCommitments;
    readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    /** D-410 slice 12c, its third part — the emails a mail fact was read from, newest first. Absent: no errand case
     *  learns its company's email. */
    readonly emailsOf?: (thing_id: string) => ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  };
  /** D-410 slice 12e, its second part — tenants' requests (ruling 32): Rental Book, read from the owner's records
   *  (`aiAutomationTenantRequestsInputs`). Absent: no case takes the tenant's playbook. Its third part — and the owner's
   *  asks its contractor's email and its day told to the tenant ask in (ruling 34), held by the pause that holds a run of
   *  the automation. Without the asks, no contractor is emailed. */
  readonly tenantRequests?: {
    readonly tenancies: AiAutomationTenancies;
    readonly block?: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    readonly paused?: (automation_id: string) => string | undefined;
    /** D-410 slice 12e, its fourth part — Rental Book's live contracts too, whose rent the automation chases (ruling
     *  34), its reminders asked in `block`. Absent, or without the asks: no rent case opens, and one's timer waits. */
    readonly rent?: AiAutomationRentBook;
    /** Each change of Rental Book, as `invoiceReminders` has its own book's. */
    readonly changes?: BookChanges;
  };
  /** D-410 slice 10, part 4 — the dish's one write for its Auto (`setDishAuto`), which Auto's switch and Turn off Auto
   *  make. Absent ⇒ Auto is never switched on. */
  readonly keepAuto?: AiAutomationServiceDeps['keepAuto'];
  /** D-410 slice 10, part 2 — what Notify first's items are told, let go and stopped with (§4.1, §15.5): the owner's
   *  asks, the server's holds (`createAiAutomationNotifyHolds`) and the owner's quiet hours. The channels its notice
   *  reaches are read from `askSettings`. Absent ⇒ no call is kept for its time: each asks at once. */
  readonly notifyFirst?: {
    readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    readonly holds: AiAutomationNotifyHolds;
    readonly isQuiet?: (at: number) => boolean;
    /** Step 2d — the daily stream, whose "Your day" carries the calls that wait for it, and Close the day, which carries
     *  those that wait for it (§4.1): whether each reaches the owner, and what it carries, bound once the service
     *  composes. Absent ⇒ a call waiting for either asks instead. */
    readonly dayMessage?: Pick<ScheduledSituations,
      'bindWaitingToGo' | 'dayMessageReaches' | 'closeDayMessageReaches' | 'messageNextAt' | 'dayMessageState'
      | 'bindAutomationDigest'>;
  };
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface ComposedAiAutomation {
  readonly service: AiAutomationService;
  /** D-410 part 5d — paid documents, when the order store and the offers were given. */
  readonly paidDocuments?: AiAutomationPaidDocuments;
  /** D-410 part 5d, step 3b — an order's case at work, when its asks and runs were given too. */
  readonly orderWork?: AiAutomationOrderWork;
  /** D-410 slice 12a — for D-408's reply watches (ruling 29): the automation that would follow up a watch on a mailbox,
   *  by name, and whether a thread's email is an automation's own reply, by Recued's send claim. */
  readonly watches: {
    readonly followerOf: (mailbox_slug: string) => { readonly name: string } | undefined;
    readonly sentByAutomation: (reconciliation_id: string | undefined) => boolean;
  };
  /** D-410 slice 12b — getting paid at work, when the books and the asks were given. */
  readonly invoiceReminders?: AiAutomationInvoiceReminders;
  /** D-410 slice 12c — errands at work, when the commitments and the asks were given. */
  readonly errands?: AiAutomationErrands;
  /** D-410 slice 12d, its second part — a store's orders followed, when its reads were given. */
  readonly storeOrders?: AiAutomationStoreOrders;
  /** D-410 slice 12g, its second part — a channel's comments read, when its reads were given. */
  readonly comments?: AiAutomationComments;
  /** D-410 slice 12e, its third part — the contractor asked, when Rental Book and the asks were given. */
  readonly tenantContractors?: AiAutomationTenantContractors;
  /** D-410 slice 12e, its fourth part — rent chased, when Rental Book's live contracts and the asks were given. */
  readonly rentReminders?: AiAutomationRentReminders;
  /** Stops the worker, waits for its pass, and stops listening for mail. */
  readonly dispose: () => Promise<void>;
}

/** Slice 4b — a mailbox slug no mailbox has: a trigger that takes its new mail takes every mailbox's. */
const ANY_MAILBOX = 'recued-any-mailbox';

/** The owner's notice that some of an automation's messages went on at Critical because the model could not rate them
 *  (§2). Slice 4b — one per automation, named as its cases name it (its dish's name, else its recipe's), and linked to
 *  its own page (`aiAutomationPageLink`), whose What it does says which model it uses and where that is set: each such
 *  message's case has its own Critical notice already. A name that cannot be read is left out. */
export const aiAutomationUnratedNotice = (count: number, name?: string): NotificationMessage => ({
  title: 'AI automation: messages not rated',
  text: `${count === 1 ? 'One message' : `${count} messages`} could not be rated by the model your AI automation`
    + `${name !== undefined ? ` “${name}”` : ''} uses, so ${count === 1 ? 'it was' : 'they were'} handled as Critical. `
    + `Check the model ${name !== undefined ? 'it' : 'the automation'} is set to use.`,
});

/** 2026-12-25 — the owner's notice that emails their automation took have no reply, since Recued could not start work on
 *  them: which, by their subjects, at most five. */
export const aiAutomationUnworkedNotice = (emails: ReadonlyArray<{ readonly subject?: string }>, name?: string): NotificationMessage => {
  const automation = `Your AI automation${name !== undefined ? ` “${name}”` : ''}`;
  if (emails.length === 1) {
    const { subject } = emails[0]!;
    return { title: 'AI automation: an email has no reply',
      text: `${automation} could not start work on ${subject === undefined ? 'an email' : `“${subject}”`}, so it has no reply. It is yours to answer.` };
  }
  const named = emails.flatMap(({ subject }) => subject === undefined ? [] : [`- “${subject}”`]);
  const shown = named.slice(0, 5);
  const more = emails.length - shown.length;
  return { title: 'AI automation: emails have no reply',
    text: [`${automation} could not start work on ${emails.length} emails, so they have no reply. They are yours to answer${shown.length > 0 ? ':' : '.'}`,
      ...shown, ...(shown.length > 0 && more > 0 ? [`and ${more} more`] : [])].join('\n') };
};

/** D-410 slice 4b — what a notice carries besides its message, as the notification block takes it: the history row the
 *  producer kept, and the place the app opens. */
export interface AiAutomationNoticeExtras {
  readonly persisted_activity_id: string;
  readonly ui_link_url: string;
}

/** D-410 slice 4b — a notice as each place reads it (§15.5, §17): the app opens `place`, its own address (on the app's
 *  notice-link allowlist, each as an exact shape); a messenger and email get it through the server's public address, as
 *  D-408's reply notice does, or no link at all (the Bridge shows a notice without its link). ⛔ Never the app's bare
 *  address in `link_url`: every text channel appends it as a line, where it opens nothing and names the Chat's id, so
 *  one handed in is dropped. The extras name the history row the notice is kept as (`sendAiAutomationNotice` keeps it
 *  first); with no row there are none, and the app shows the notice without its link. */
export const aiAutomationNoticeDelivery = (input: {
  readonly message: NotificationMessage;
  readonly place: string;
  readonly publicBaseUrl?: string | null;
  readonly activity_id?: string;
}): {
  readonly message: NotificationMessage;
  readonly history_link: string;
  readonly extras?: AiAutomationNoticeExtras;
} => {
  const base = input.publicBaseUrl ?? null;
  const link_url = base !== null && base !== '' ? `${base.replace(/\/+$/u, '')}/${input.place}` : undefined;
  const { link_url: _given, ...rest } = input.message;
  return {
    message: { ...rest, ...(link_url !== undefined ? { link_url } : {}) },
    // The history keeps the public link when there is one, as D-408's does; `notification.recent` gives the app's own
    // address back from either (`noticeUiLink`).
    history_link: link_url ?? input.place,
    ...(input.activity_id !== undefined
      ? { extras: { persisted_activity_id: input.activity_id, ui_link_url: input.place } }
      : {}),
  };
};

/** D-410 slice 4a — one of a case's asks withdrawn by its held write's run, through the chat's plan store as it is when
 *  used. False when it was answered first, or is gone. */
const heldWithdrawal = (
  app: Pick<AppContext, 'chatDeps'>,
  parts: Omit<Parameters<typeof createHeldWriteWithdrawal>[0], 'plans'>,
) => async (hold_run_id: string, reason: ChatPlanWithdrawal): Promise<boolean> => {
  const plans = app.chatDeps?.planApprovalStore;
  if (plans === undefined) return false;
  const plan = await plans.findByHoldRun?.(hold_run_id);
  return plan !== undefined && await createHeldWriteWithdrawal({ ...parts, plans })(plan, reason) === 'withdrawn';
};

/** Pack approvals outlive the initial Chat plan. Read the saved call behind each open, single-write ask
 *  so an owner action also finds replies that waited across a restart. Never cancel an unrelated group. */
const pendingPackReplies = (
  parts: NonNullable<ComposeAiAutomationInput['heldWrites']>,
): NonNullable<AiAutomationServiceDeps['pendingPackReplies']> => async (held) => {
  if (held.life.playbook !== 'comment') return [];
  const op = held.life.discord ? DISCORD_COMMENT_REPLY : YOUTUBE_COMMENT_REPLY;
  const pending: PendingCommentReply[] = [];
  for (const ask of await parts.block.listUnresolvedAsks()) {
    if (ask.status !== 'open' || ask.handler_kind !== PREFLIGHT_HANDLER_KIND || ask.handler_payload.raw_op_id !== op.raw_op_id) continue;
    const { checkpoint_id, run_id } = ask.handler_payload;
    if (typeof checkpoint_id !== 'string' || typeof run_id !== 'string') continue;
    const checkpoint = await parts.checkpointStore.get(checkpoint_id);
    if (!checkpoint || checkpoint.run_id !== run_id) continue;
    const raw = checkpoint.raw_op;
    if (!raw || raw.op_id !== op.raw_op_id) continue;
    const target = commentReplyTargetOf(held, raw.execution_source, raw.connection_name, raw.op_args);
    const text = raw.op_args[held.life.discord ? 'body.content' : 'body.snippet.textOriginal'];
    if (!target || typeof text !== 'string' || !text.trim()) continue;
    pending.push({
      ...target, run_id, text,
      withdraw: async (reason) => {
        if (!await cancelHeldWrite(parts, run_id, ask.ask_id, reason)) return false;
        await parts.checkpointStore.delete(checkpoint_id).catch(() => { /* retention collects it */ });
        return true;
      },
    });
  }
  return pending;
};

/** D-410 slice 4a, part 1's sixth step — the reply-draft target a kept draft carries (D-408): the email it answers, as
 *  the Chat's Save reads it again before it makes a mail draft. Undefined when Save could not take it: an email that is
 *  gone or not inbound, a mailbox with no enrollment, or a text Save would refuse (empty, too long, a NUL, or an alias
 *  Recued could not restore). The text is kept either way. */
export const aiAutomationDraftTarget = (
  ref: { readonly slug: string; readonly record_id: string }, row: CollectionRecord | null, incarnation: string | null,
  body: string,
): ChatMailReplyDraft | undefined => {
  if (row === null || incarnation === null || body.trim().length === 0 || body.length > MAIL_DRAFT_SOURCE_MAX
    || body.includes('\0') || holdsPiiAliasToken(body)) return undefined;
  const fields = row.hot_fields;
  if (fields.direction !== 'inbound') return undefined;
  const thread_id = typeof fields.thread_id === 'string' && fields.thread_id.trim().length > 0 ? fields.thread_id : null;
  return chatMailReplyDraftOf({
    slug: ref.slug, record_id: ref.record_id, from: fields.from, subject: fields.subject, received_at: row.received_at,
    original_message_id: fields.rfc_message_id, conversation: { thread_id, incarnation },
  });
};

/** D-410 slice 4a, part 1's sixth step — what keeps a case's reply in its Chat as a draft the owner sends, edits or
 *  drops (ruling 15): one message of Recued's own holding the reply's text, carrying the email it answers as D-408's
 *  reply draft, so the Chat's Save makes a mail draft of it in that email's thread. A reply a take-over withdrew is read
 *  from its held write, as the owner last left it. Its id comes from the draft's key, so a draft kept twice is kept once.
 *
 *  ⚠ Written outside any turn, and told under its own id: told under the turn that wrote it, the app would read the turn
 *  as finished while it still runs. */
export const createAiAutomationDraftKeeper = (deps: {
  readonly chat: () => Pick<ChatRpcDeps, 'store' | 'planApprovalStore'> | undefined;
  readonly mailRow: (ref: { readonly slug: string; readonly record_id: string }) => CollectionRecord | null;
  readonly mailboxIncarnation?: (slug: string) => string | null;
  readonly signature: RecuedServerSignature;
  readonly bus?: Pick<EventBus, 'emit'>;
  readonly now?: () => number;
}): NonNullable<AiAutomationServiceDeps['keepDraft']> => async (input) => {
  const chat = deps.chat();
  if (chat === undefined) return false;
  let draft: { readonly discord?: boolean; readonly session_id: string; readonly body: string; readonly answers?: { slug: string; record_id: string }; readonly key: string };
  if ('hold_run_id' in input) {
    const plan = await Promise.resolve(chat.planApprovalStore?.findByHoldRun?.(input.hold_run_id)).catch(() => undefined);
    const args = plan?.args !== null && typeof plan?.args === 'object' && !Array.isArray(plan.args)
      ? plan.args as Record<string, unknown> : undefined;
    const answers = args?.answers !== null && typeof args?.answers === 'object' ? args.answers as Record<string, unknown> : undefined;
    const key = `hold:${input.hold_run_id}`;
    if (plan?.tool === AI_AUTOMATION_COMMENT_REPLY_TOOL && typeof args?.text === 'string') {
      draft = { session_id: plan.session_id, body: args.text.trim(), discord: !!args.discord_channel, key };
    } else {
      if (plan === undefined || typeof args?.body !== 'string' || typeof answers?.slug !== 'string'
        || typeof answers.record_id !== 'string') return false;
      draft = {
        session_id: plan.session_id, body: args.body.trim(), answers: { slug: answers.slug, record_id: answers.record_id }, key,
      };
    }
  } else if ('comment' in input) {
    draft = { session_id: input.session_id, body: input.body.trim(), discord: !!input.discord, key: `comment:${input.key}` };
  } else {
    draft = { session_id: input.session_id, body: input.body.trim(), answers: { ...input.answers }, key: `reply:${input.key}` };
  }
  if (draft.body.length === 0 || !chat.store.getSession(draft.session_id)) return false;
  const id = `ai-automation-draft:${createHash('sha256').update(draft.key).digest('hex').slice(0, 32)}`;
  const target = draft.answers === undefined ? undefined : aiAutomationDraftTarget(draft.answers, deps.mailRow(draft.answers),
    deps.mailboxIncarnation?.(draft.answers.slug) ?? null, draft.body);
  let written: Awaited<ReturnType<typeof chat.store.appendMessage>>;
  try {
    written = await chat.store.appendMessage({
      id, session_id: draft.session_id, role: 'assistant', content: draft.body, target_server: 'self',
      picker_at_send: { display_name: 'self', signature: deps.signature },
      model_used: { provider: 'recued', model_id: draft.answers ? 'ai-automation-draft'
        : draft.discord ? AI_AUTOMATION_DISCORD_DRAFT_MODEL : AI_AUTOMATION_COMMENT_DRAFT_MODEL },
      ts: (deps.now ?? Date.now)(),
      ...(target !== undefined ? { mail_reply_draft: target } : {}),
    });
  } catch {
    // Kept already: the same draft again.
    return (await chat.store.listMessages(draft.session_id).catch(() => [])).some((message) => message.id === id);
  }
  try {
    deps.bus?.emit({ kind: 'chat.message_complete', session_id: draft.session_id, turn_id: id, final: written });
  } catch { /* the app reads it when it opens the Chat */ }
  return true;
};

/** D-410 slice 4b — what a notice is sent through: the owner's notices, where each is kept first, and the server's
 *  public address. */
export interface AiAutomationNoticeDeps {
  readonly notify: (message: NotificationMessage, extras?: AiAutomationNoticeExtras) => Promise<void>;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly publicBaseUrl?: () => string | null;
}

/** D-410 slice 4b — one notice, kept, then sent with its place as each channel reads it (`aiAutomationNoticeDelivery`).
 *  Kept first, as every notice the app lists is: the history is where the app's toast and its catch-up meet. One that
 *  could not be kept, or with nowhere to keep it, still goes, without the app's link. A public address that cannot be
 *  read is none: the notice still goes, without the link for the other channels. */
export const sendAiAutomationNotice = async (
  deps: AiAutomationNoticeDeps,
  notice: { readonly message: NotificationMessage; readonly place: string; readonly target: string },
): Promise<void> => {
  let publicBaseUrl: string | null = null;
  try { publicBaseUrl = deps.publicBaseUrl?.() ?? null; } catch { publicBaseUrl = null; }
  const auditLog = deps.auditLog;
  const delivery = aiAutomationNoticeDelivery({
    message: notice.message, place: notice.place, publicBaseUrl,
    ...(auditLog !== undefined ? { activity_id: `ai-automation-notice:${randomUUID()}` } : {}),
  });
  if (auditLog === undefined || delivery.extras === undefined) { await deps.notify(delivery.message); return; }
  const kept = await auditLog.logActivity({
    activity_id: delivery.extras.persisted_activity_id, timestamp: Date.now(), action: 'notification_fired',
    target: notice.target, detail: JSON.stringify({ ...delivery.message, link_url: delivery.history_link }),
  }).then(() => true, () => false);
  await (kept ? deps.notify(delivery.message, delivery.extras) : deps.notify(delivery.message));
};

/** D-410 slice 4b — the notices' wiring as `recued serve` composes it: the owner's notification block, where each
 *  notice is kept first, and the server's public address. One function, which the composed test's server takes too, so
 *  that test sends its notices through the server's own wiring rather than a copy of it. No block ⇒ no notices. */
export const aiAutomationNoticeInputs = (input: {
  readonly block: Pick<NotificationBlock, 'notify'> | undefined;
  readonly auditLog: Pick<AuditLogStore, 'logActivity'> | undefined;
  readonly publicAddress: Pick<PublicAddressService, 'baseUrl'>;
}): Pick<ComposeAiAutomationInput, 'notify' | 'auditLog' | 'publicBaseUrl'> => {
  const block = input.block;
  if (block === undefined) return {};
  return {
    notify: (message, extras) => block.notify(message, undefined, extras),
    ...(input.auditLog !== undefined ? { auditLog: input.auditLog } : {}),
    publicBaseUrl: () => input.publicAddress.baseUrl('root'),
  };
};

/** D-410 slice 10, part 2 — Notify first's items as `recued serve` composes them (§4.1, §15.5): told by the owner's
 *  asks, let go by the bare resumer as nobody's approval, stopped through the decorated one as the owner's Deny, and held
 *  by the owner's quiet hours, read at each notice. One function, which the composed test's server takes too, so its
 *  items go through the server's own wiring rather than a copy of it. A piece missing ⇒ none: no call is kept for its
 *  time, and each asks at once. */
/** Step 2d — a call waits for "Your day", or Close the day, while that message reaches the owner beyond the app (§4.1). */
const messageOnOf = (dayMessage: Pick<ScheduledSituations, 'dayMessageReaches' | 'closeDayMessageReaches'>) =>
  async (timing: NotifyFirstTiming): Promise<boolean> => timing === 'your_day' ? await dayMessage.dayMessageReaches()
    : timing === 'close_the_day' && await dayMessage.closeDayMessageReaches();
/** Step 2d — when that message next goes: a call that must go by a booking's time waits for it only when it would go an
 *  hour after it, before that time (§4.1). The short wait has no message. */
const messageAtOf = (dayMessage: Pick<ScheduledSituations, 'messageNextAt'>) =>
  (timing: NotifyFirstTiming): number | null => timing === 'short_wait' ? null : dayMessage.messageNextAt(timing);

/** D-410 slice 12b — getting paid as `recued serve` composes it: Invoice Book's invoices, read from the owner's records,
 *  and the reminders' asks in the owner's asks, held by the pause that holds a run of the automation. Without the
 *  records or the asks, nothing. The composed tests' server takes it too (`mail-facts-live-server.ts`), and slice 12b's
 *  live drive works an invoice through it. */
export const aiAutomationInvoiceRemindersInputs = (input: {
  readonly claims?: import('../ai-automation/invoice-claims.js').InvoiceClaims;
  readonly records: Pick<RecordsStore, 'getNamespaceState' | 'ownerSearch' | 'ownerGet'> | undefined;
  /** Where a change of those records is announced. */
  readonly eventBus: Pick<EventBus, 'subscribe' | 'unsubscribe'> | undefined;
  readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'> | undefined;
  /** The server's execute deps, read when used: the pause they hold. */
  readonly executeDeps: () => Pick<Parameters<typeof handleExecute>[0], 'aiAutomationPaused'>;
}): Pick<ComposeAiAutomationInput, 'invoiceReminders'> => {
  const { records, eventBus, block, executeDeps } = input;
  if (records === undefined || block === undefined) return {};
  return {
    invoiceReminders: {
      books: invoiceBookBooks(records), block, ...(input.claims && {claims:input.claims}),
      ...(eventBus !== undefined ? { changes: recordChangesOf(eventBus, INVOICE_BOOK_OWNER) } : {}),
      paused: (automation_id) => executeDeps().aiAutomationPaused?.(automation_id),
    },
  };
};

/** D-410 slice 12e, its second part — tenants' requests as `recued serve` composes them: Rental Book's tenants and
 *  tenancies, read from the owner's records as getting paid reads Invoice Book's invoices. Without the records, none.
 *  The composed tests' server takes it too (`mail-facts-live-server.ts`). Its third part — and the owner's asks, held
 *  by the pause that holds a run of the automation: without them, no contractor is emailed. Its fourth part — and the
 *  live contracts whose rent is chased, from the same reader: without the asks, none is reminded. 2026-12-24 — and the
 *  currency Rental Book keeps for the whole pack, from the shared store its workflows keep it in. */
export const aiAutomationTenantRequestsInputs = (input: {
  readonly records: Pick<RecordsStore, 'getNamespaceState' | 'ownerSearch' | 'ownerGet'> | undefined;
  /** Where a change of those records is announced. */
  readonly eventBus: Pick<EventBus, 'subscribe' | 'unsubscribe'> | undefined;
  readonly block?: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'> | undefined;
  /** The server's execute deps, read when used: the pause they hold, and the shared store. */
  readonly executeDeps?: () => Pick<Parameters<typeof handleExecute>[0], 'aiAutomationPaused' | 'sharedStore'>;
}): Pick<ComposeAiAutomationInput, 'tenantRequests'> => {
  const { records, eventBus, block, executeDeps } = input;
  if (records === undefined) return {};
  // Its fourth part — the same reader gives rent its live contracts.
  const book = rentalBookTenancies(records, async () =>
    (await executeDeps?.().sharedStore?.read(RENTAL_BOOK_CURRENCY_KEY))?.value);
  return {
    tenantRequests: {
      tenancies: book, rent: book,
      ...(eventBus !== undefined ? { changes: recordChangesOf(eventBus, RENTAL_BOOK_OWNER) } : {}),
      ...(block !== undefined ? { block } : {}),
      ...(executeDeps !== undefined ? { paused: (automation_id: string) => executeDeps().aiAutomationPaused?.(automation_id) } : {}),
    },
  };
};

/** D-410 slice 12f — only the server checks the authenticated address against the owner's tracker. */
export const aiAutomationHiringInputs = (input: {
  readonly executeDeps: () => Parameters<typeof handleExecute>[0];
  readonly manifestOf: Parameters<typeof createCandidateLookup>[0]['manifestOf'];
}): Pick<ComposeAiAutomationInput, 'candidateLookup'> => ({
  candidateLookup: createCandidateLookup({
    manifestOf: input.manifestOf, readRecord: createOpProofRecordReader(input.executeDeps),
    contractScan: () => input.executeDeps().contractScan,
    enrolled: () => {
      const profiles = input.executeDeps().connectionOperationProfiles;
      return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
    },
  }),
});

/** D-410 slice 12d, its second part — a store's orders, as `recued serve` composes them and the composed tests' server
 *  takes them: Shopify's reads through its pack, as the owner's own server reads its own store (`readRecord`, past the
 *  catalog gate and its audit), on the connection the automation names or D-320's rule gives. */
export const aiAutomationStoreOrdersInputs = (input: {
  /** The server's execute deps, read when used: what every run the server starts is handed. */
  readonly executeDeps: () => Parameters<typeof handleExecute>[0];
  readonly manifestOf: Parameters<typeof createShopifyStoreOrderReads>[0]['manifestOf'];
}): Pick<ComposeAiAutomationInput, 'storeOrders'> => {
  const { executeDeps } = input;
  return {
    storeOrders: {
      reads: createShopifyStoreOrderReads({ manifestOf: input.manifestOf, readRecord: createOpProofRecordReader(executeDeps) }),
      defaultConnection: () => caseLookupConnection({
        contractScan: () => executeDeps().contractScan,
        enrolled: () => {
          const profiles = executeDeps().connectionOperationProfiles;
          return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
        },
      }, 'shopify'),
      // What you see, its first step — a dish's own store, as a run of it reads it (D-320): the slot its connection is
      // named by, and whether the one it names is set up.
      connectionSlot: () => {
        const deps = executeDeps();
        const scan = deps.contractScan;
        if (scan === undefined) return 'shopify';
        return catalogSlotsFrom(bindingsForCatalogs(scan, ['shopify']), ['shopify'], deps.packManifestOf ?? bundledPackManifestOf)
          .get('shopify') ?? 'shopify';
      },
      isSetUp: (connection) => executeDeps().connectionOperationProfiles?.list().some(([name]) => name === connection) ?? false,
      // …its third step — the store's name as Connections shows it.
      displayName: (connection) => executeDeps().connectionStore?.get('api', connection)?.display_name,
    },
  };
};

/** D-410 slice 12g, its second part — the comments on the owner's YouTube channel, as `recued serve` composes them and the
 *  composed tests' server takes them: YouTube's reads through its pack, as the owner's own server reads its own channel
 *  (`readRecord`, past the catalog gate and its audit), on the connection the automation's dish names or D-320's rule
 *  gives. */
export const aiAutomationCommentsInputs = (input: {
  /** The server's execute deps, read when used: what every run the server starts is handed. */
  readonly executeDeps: () => Parameters<typeof handleExecute>[0];
  readonly manifestOf: Parameters<typeof createYouTubeCommentReads>[0]['manifestOf'];
}): Pick<ComposeAiAutomationInput, 'comments'> => {
  const { executeDeps } = input;
  const read = { manifestOf: input.manifestOf, readRecord: createOpProofRecordReader(executeDeps) };
  const choices = (catalog: string) => ({
      defaultConnection: () => caseLookupConnection({
        contractScan: () => executeDeps().contractScan,
        enrolled: () => {
          const profiles = executeDeps().connectionOperationProfiles;
          return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
        },
      }, catalog),
      connectionSlot: () => {
        const deps = executeDeps();
        const scan = deps.contractScan;
        if (scan === undefined) return catalog;
        return catalogSlotsFrom(bindingsForCatalogs(scan, [catalog]), [catalog], deps.packManifestOf ?? bundledPackManifestOf)
          .get(catalog) ?? catalog;
      },
  });
  return {
    comments: {
      reads: createYouTubeCommentReads(read), ...choices('youtube'),
      discord: { reads: createDiscordCommentReads(read), ...choices('discord') },
      displayName: (connection) => executeDeps().connectionStore?.get('api', connection)?.display_name,
      isSetUp: (connection) => executeDeps().connectionOperationProfiles?.list().some(([name]) => name === connection) ?? false,
    },
  };
};

/** D-410 slice 12c — errands as `recued serve` composes them: the owner's commitments from the work-entity store, Keep it
 *  and Paid closed as the owner's own close closes one (`handleWorkEntityCommitmentClose`, the owner's), a renewal's
 *  cancellation confirmed only by its mail fact, and the asks in the owner's asks. Without the store, its dispatchers or
 *  the asks, nothing. */
export const aiAutomationErrandsInputs = (input: {
  readonly work: WorkEntityStore | undefined;
  readonly dispatchers: WorkEntityCrudRpcDeps['dispatchers'] | undefined;
  readonly facts: Pick<MailFactStore, 'getThing' | 'factsForThing'> | undefined;
  readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'> | undefined;
}): Pick<ComposeAiAutomationInput, 'errands'> => {
  const { work, dispatchers, facts, block } = input;
  if (work === undefined || dispatchers === undefined || block === undefined) return {};
  return {
    errands: {
      block,
      // D-410 slice 12c, its third part — the emails its mail fact was read from, newest first: the company's.
      ...(facts !== undefined ? {
        emailsOf: (thing_id: string) => {
          try {
            return facts.factsForThing(thing_id).map((fact) => fact.email).reverse();
          } catch {
            return [];
          }
        },
      } : {}),
      commitments: workEntityErrandCommitments({
        work,
        close: async (commitment_id) => {
          await handleWorkEntityCommitmentClose({ store: work, dispatchers }, { id: commitment_id }, 'fulfilled', true);
        },
        ...(facts !== undefined ? {
          thingState: (thing_id: string) => {
            const state = facts.getThing(thing_id)?.variables[MAIL_FACT_STATE_VARIABLE];
            return typeof state === 'string' ? state : undefined;
          },
        } : {}),
      }),
    },
  };
};

/** D-410 part 5d — paid documents as `recued serve` composes them: an order confirmed paid opens its case, the payer read
 *  from Stripe as the owner's own read of the order's session (step 2); its asks in the owner's asks, and the runs its
 *  decisions start, as any run the server starts (step 3b). One function, which the composed test's server takes too, so
 *  that test works an order through the server's own wiring rather than a copy of it. Without the seller's stores or the
 *  form responses, nothing. */
type PaidDocumentsInput = NonNullable<ComposeAiAutomationInput['paidDocuments']>;
export const aiAutomationPaidDocumentsInputs = (input: {
  readonly orders: PaidDocumentsInput['orders'] | undefined;
  readonly offers: PaidDocumentsInput['offers'] | undefined;
  readonly responses: PaidDocumentsInput['responses'] | undefined;
  readonly block: PaidDocumentsInput['block'] | undefined;
  /** The server's execute deps, read when used: what every run the server starts is handed. */
  readonly executeDeps: () => Parameters<typeof handleExecute>[0];
  readonly manifestOf: Parameters<typeof createPaidDocumentPayerRead>[0]['manifestOf'];
  /** D-410 slice 7, part 4 — the server's collections: its saved files, for a template's content. */
  readonly collections: Pick<CollectionRegistry, 'get'> | undefined;
}): Pick<ComposeAiAutomationInput, 'paidDocuments'> => {
  const { orders, offers, responses, block, executeDeps } = input;
  if (orders === undefined || offers === undefined || responses === undefined) return {};
  return {
    paidDocuments: {
      orders, offers, responses,
      ...(block !== undefined ? { block } : {}),
      runRecipe: (request, internal) => handleExecute(executeDeps(), request, internal),
      paused: (automation_id) => executeDeps().aiAutomationPaused?.(automation_id),
      payerEmailOf: createPaidDocumentPayerRead({
        manifestOf: input.manifestOf,
        contractScan: () => executeDeps().contractScan,
        enrolled: () => {
          const profiles = executeDeps().connectionOperationProfiles;
          return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
        },
        readRecord: createOpProofRecordReader(executeDeps),
      }),
      // Ruling 33 — Stripe's disputes, read as the payer is: through its pack, on D-320's connection.
      disputes: createStripeDisputeReads({
        manifestOf: input.manifestOf,
        contractScan: () => executeDeps().contractScan,
        enrolled: () => {
          const profiles = executeDeps().connectionOperationProfiles;
          return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
        },
        readRecord: createOpProofRecordReader(executeDeps),
      }),
      // Slice 7, part 4 — a saved file's content, name and size, read from its record, its bytes untouched.
      savedFileOf: (record_id) => {
        // Every saved file is kept in the one collection (`received`), as the Data page's Saved files lists them.
        const files = input.collections?.get('file', 'received') as Pick<InboundFileCollection, 'get'> | undefined;
        const record = files?.get(record_id) ?? null;
        if (record === null || record.storage_ref.kind !== 'cas') return null;
        return { sha256: record.storage_ref.blob_hash, name: record.hot_fields.filename, bytes: record.hot_fields.size };
      },
      // Step 4d — as `handleExecute` merges them for a run of the dish.
      settingsOf: (dish) => mergeRecipeConfigLayers({
        bound_dish: {
          config_overlay: dish.config_overlay,
          group_overlay: dish.group_id === undefined ? {} : executeDeps().dishGroupStore?.get(dish.group_id)?.config_overlay ?? {},
        },
      }),
    },
  };
};

/** D-410 part 5d, step 4d — a paid-documents automation's What it does readers. */
/** D-410 part 5d — a paid-documents dish's setting as a run of it reads it: its own and its group's (`settingsOf`), else
 *  its recipe's default. Throws when its dish is gone. */
const paidDocumentsSettingOf = (input: Pick<ComposeAiAutomationInput, 'dishes' | 'recipes'>, paid: PaidDocumentsInput) =>
  (dish_id: string, name: string): unknown => {
    const dish = input.dishes.get(dish_id);
    if (dish === null) throw new Error('Its dish is gone.');
    const own = (paid.settingsOf?.(dish) ?? dish.config_overlay)[name];
    if (own !== undefined) return own;
    // A setting the dish does not hold is its recipe's, as the run reads it.
    const declared = (input.recipes.get(dish.recipe_id) as { variables?: Record<string, unknown> } | null)?.variables?.[name];
    return declared !== null && typeof declared === 'object' ? (declared as { default?: unknown }).default : declared;
  };

/** D-410 slice 7, part 4 — the template a paid-documents dish makes its documents from now, as a run of it reads its
 *  settings (`template_file_ref`, `generation_mode`): its content, mode and name. Null when it names none, or its file is
 *  not kept here. */
const paidDocumentsTemplateOf = (input: Pick<ComposeAiAutomationInput, 'dishes' | 'recipes'>, paid: PaidDocumentsInput) => {
  const settingOf = paidDocumentsSettingOf(input, paid);
  return (dish_id: string): AiAutomationTemplateAtom | null => {
    const ref = settingOf(dish_id, 'template_file_ref');
    if (typeof ref !== 'string' || ref.trim() === '' || paid.savedFileOf === undefined) return null;
    const file = paid.savedFileOf(ref.trim());
    if (file === null) return null;
    return {
      sha256: file.sha256, mode: settingOf(dish_id, 'generation_mode') === 'ai' ? 'ai' : 'static',
      ...(file.name.trim() !== '' ? { name: file.name.trim() } : {}),
    };
  };
};

/** D-410 part 5d, step 4d — a paid-documents automation's What it does readers. */
const paidDocumentsWhatOf = (
  input: Pick<ComposeAiAutomationInput, 'dishes' | 'recipes'>, paid: PaidDocumentsInput,
): AiAutomationPaidDocumentsWhatReaders => {
  const worksOf = (recipe_id: string) => recipeAiAutomationWorks(input.recipes.get(recipe_id));
  const settingOf = paidDocumentsSettingOf(input, paid);
  return {
    worksOf,
    automations: () => paidDocumentAutomationsOf(input.dishes.list(), worksOf),
    offer: (offer_id) => paid.offers.getOffer(offer_id),
    modeOf: (dish_id) => (settingOf(dish_id, 'generation_mode') === 'ai' ? 'ai' : 'static'),
    // Ruling 33 — whether Stripe's disputes are read here.
    disputes: () => paid.disputes?.state() ?? 'not_installed',
  };
};

/** D-410 slice 10 — an op in the owner's words, for the digest's calls on the owner's word: what its manifest says it
 *  does (`heldCallOpLabel`), else the app it is in. Undefined when its app is not installed: never its id. */
const digestOpWords = (manifestOf: (slug: string) => IngredientManifest | undefined) =>
  (ingredient_id: string, operation_id: string): string | undefined => {
    const manifest = manifestOf(ingredient_id);
    const app = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
    return heldCallOpLabel({ slug: ingredient_id, operation_id }, () => manifest) ?? (app !== '' ? `an action in ${app}` : undefined);
  };

/** D-410 slice 10, the digest's third step, its second part (§8; §3.4, 9; §3.8) — how many of the owner's own settings
 *  stand apart from Recued's proposals, counted from the contract store as the gate reads it, at each digest. One
 *  function, which the composed test's server takes too. Without a contract store, nothing. */
export const aiAutomationOwnerSettingsInput = (
  store: Pick<ContractStore, 'scan'> | undefined,
  getManifest: (slug: string) => IngredientManifest | null | undefined,
): Pick<ComposeAiAutomationInput, 'ownerSettings'> =>
  store === undefined ? {} : { ownerSettings: () => countOwnerSettings({ store, getManifest }) };

export const aiAutomationNotifyFirstInputs = (input: {
  readonly block: (AiAutomationNotifyHoldsDeps['block'] & Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>)
    | undefined;
  readonly checkpointStore: AiAutomationNotifyHoldsDeps['checkpointStore'] | undefined;
  readonly gatedActionStore: AiAutomationNotifyHoldsDeps['gatedActionStore'] | undefined;
  /** The DECORATED resumer, the one every answer takes. */
  readonly resumer: AiAutomationNotifyHoldsDeps['resumer'] | undefined;
  /** The undecorated resumer's go. */
  readonly goUnstopped: AiAutomationNotifyHoldsDeps['goUnstopped'] | undefined;
  readonly quietHoursStore: Pick<QuietHoursStore, 'read'> | undefined;
  readonly serverTimeZoneStore: Pick<ServerTimeZoneStore, 'read'> | undefined;
  /** Step 2d — the daily stream: "Your day" carries the calls that wait for it, and Close the day those for it; and
   *  (slice 10) the digest, in "Your day" or "Your week". */
  readonly dayMessage?: Pick<ScheduledSituations,
    'bindWaitingToGo' | 'dayMessageReaches' | 'closeDayMessageReaches' | 'messageNextAt' | 'dayMessageState'
    | 'bindAutomationDigest'> | undefined;
}): Pick<ComposeAiAutomationInput, 'notifyFirst'> => {
  const { block, checkpointStore, gatedActionStore, resumer, goUnstopped } = input;
  if (block === undefined || checkpointStore === undefined || gatedActionStore === undefined || resumer === undefined
    || goUnstopped === undefined) return {};
  return {
    notifyFirst: {
      block,
      holds: createAiAutomationNotifyHolds({ goUnstopped, resumer, checkpointStore, gatedActionStore, block }),
      isQuiet: (at) => shouldSuppressForQuietHours({
        policy: input.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(input.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
      }),
      ...(input.dayMessage !== undefined ? { dayMessage: input.dayMessage } : {}),
    },
  };
};

/** D-410 slice 4a — a case's Chat, as the app opens it from a notice (the app's notice-link allowlist has its exact
 *  shape). Slice 4b — the app's alone: other channels get it through the public address
 *  (`aiAutomationNoticeDelivery`). */
export const aiAutomationCaseLink = (chat_session_id: string): string => `#chat/session/${encodeURIComponent(chat_session_id)}`;

/** D-410 slice 4b — an automation's own page on the Automation page (its dish's), as the app opens it from a notice:
 *  its What it does, then its log. The app's notice-link allowlist has its exact shape. */
export const aiAutomationPageLink = (dish_id: string): string => `#automation/dishes/${encodeURIComponent(dish_id)}`;

/** D-410 part 5d, step 4a — one stored file on its page in the app, its preview open: Data's Files, Saved files (every
 *  stored file's collection, `received`), as the app's `serializeSourceRecordAddress` writes it with `preview`. */
export const aiAutomationFileLink = (record_id: string): string =>
  `#data/files/record/received/${encodeURIComponent(record_id)}/preview`;

/** The playbooks' text readings with words for the owner: what a surfaced case's notice shows (§7.1). D-410 part 5a:
 *  sales' too, as a case that switched playbooks keeps what was read under the first. */
const TEXT_VARIABLES: ReadonlySet<string> = new Set([...SUPPORT_VARIABLES, ...SUPPORT_DRAFT_VARIABLES, ...SALES_VARIABLES,
  // D-410 slice 12e, its seventh part — and a tenant's repair as its case holds it: a correction is told with what is
  // right now, for the owner to tell the contractor if it matters.
  ...TENANT_REQUEST_VARIABLES]
  .filter((variable) => variable.kind === 'text' && AI_AUTOMATION_VARIABLE_WORDS[variable.name] !== undefined)
  .map((variable) => variable.name));

/** D-410 slice 4a — the owner's notice about a case: surfaced (§7.1), or Critical (§8). D-410 part 5a — or a lead
 *  (§7.3): surfaced once and not handed over, so it reads the lead's line and says the automation keeps answering. */
/** D-410 slice 12e, its seventh part — whose a surfaced case is now, as its step left it: the owner's, handed over; or
 *  still the automation's, which keeps answering in it, or closed. ⛔ Each must be true of it: a tenant's correction
 *  told as "the case is yours now", while the automation goes on answering them, has the owner answer beside it. */
const SURFACED_WHOSE = {
  handed_over: ' The case is yours now: the automation only drafts in it until you hand it back.',
  answering: ' The automation keeps answering in it; take the case over to answer it yourself.',
  closed: '',
} as const;

/** 2026-12-24 — why a tenant's email was worked as a stranger's, and what the owner can do about it. The mailbox's page
 *  said only that each reply asks, so the owner of a dripping tap read "your notes do not cover what the customer asks". */
const unconfirmedTenantLine = (tenant: NonNullable<AiAutomationCaseNotice['unconfirmed_tenant']>): string => {
  const whose = `It came from the address of ${tenant.name === undefined ? 'one of your tenants' : `your tenant ${tenant.name}`}`;
  return tenant.unpinned === true
    ? `${whose}, but this mailbox's sender check is not pinned. Recued could not confirm the sender, so it was handled as a`
      + ' stranger\'s. Pin the check in Connections → Mail, on the mailbox\'s page.'
    : `${whose}, but Recued could not confirm the sender, so it was handled as a stranger's.`;
};

export const aiAutomationCaseNotice = (notice: AiAutomationCaseNotice): NotificationMessage => {
  // §8 — the email that surfaced the case, or made it a lead, also made it Critical: that comes first, with why.
  const critical = notice.critical_because !== undefined
    ? [`“${notice.title}” is a Critical case: ${notice.critical_because}.`] : [];
  if (notice.hiring && notice.kind === 'surfaced') {
    const reason = notice.because.trim().replace(/\.$/u, '');
    return {
      title: notice.rank === 'critical' ? 'Critical hiring email' : 'Hiring update',
      text: [...critical, `“${notice.title}” — ${reason}.`].join('\n'),
    };
  }
  // D-410 slice 12e, its second part — a tenant's repair handed to the owner (ruling 32's "Tell the owner"): its own
  // notice, naming the tenant, their unit and the contractor for its kind; the automation keeps answering the tenant.
  if (notice.kind === 'repair') {
    const repair = aiAutomationTenantRepairNotice({
      title: notice.title, variables: notice.variables ?? {},
      ...(notice.repair?.setting !== undefined ? { setting: notice.repair.setting } : {}),
      ...(notice.repair?.tenant !== undefined ? { tenant: notice.repair.tenant } : {}),
      ...(notice.repair?.unit !== undefined ? { unit: notice.repair.unit } : {}),
      // D-410 slice 12e, its third part — Recued asks before it emails the contractor, or says why it did not offer to.
      ...(notice.repair?.contractor_email !== undefined ? { contractor_email: notice.repair.contractor_email } : {}),
    });
    return { title: repair.title, text: [...critical, repair.text].join('\n') };
  }
  if (notice.kind === 'lead') {
    const line = aiAutomationLeadLine(notice.variables ?? {});
    return {
      title: 'AI automation: a new lead',
      text: [...critical, `“${notice.title}” is a lead${line !== '' ? `: ${line}` : ''}. The automation keeps answering from`
        + ' your notes; take the case over to answer it yourself.'].join('\n'),
    };
  }
  // The owner's words for what it read (§7.1), shared with the case's header; a yes-or-no reading is not shown here.
  const read = Object.entries(notice.variables ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && TEXT_VARIABLES.has(entry[0]))
    // A sentence read whole ends as its writer ended it: one full stop follows the last, and none stands before a "; ".
    .map(([name, value]) => `${AI_AUTOMATION_VARIABLE_WORDS[name]}: ${value.trim().replace(/[\s.]+$/u, '')}`);
  const tenant = notice.unconfirmed_tenant === undefined ? [] : [unconfirmedTenantLine(notice.unconfirmed_tenant)];
  const text = notice.kind === 'surfaced'
    ? [
      ...critical,
      `“${notice.title}” needs you: ${notice.because}.${SURFACED_WHOSE[notice.not_handed_over ?? 'handed_over']}`,
      ...(read.length > 0 ? [`What it read: ${read.join('; ')}${/[?!…]$/u.test(read.at(-1)!) ? '' : '.'}`] : []),
      ...tenant,
    ].join('\n')
    : [`“${notice.title}” is a Critical case: ${notice.because}.`, ...tenant].join('\n');
  // Slice 4b — its place, the case's Chat, goes as each channel reads it (`aiAutomationNoticeDelivery`).
  return {
    title: notice.kind === 'surfaced' && critical.length === 0 ? 'AI automation: a case needs you' : 'AI automation: a Critical case',
    text,
  };
};

/** D-410 slice 12a — a reply watch as the automation reads it (ruling 29): the owner's message, its thread, and the one
 *  person it waits for (its Waiting for, or its only recipient). */
export const watchGivenOf = (
  stored: import('../storage/mail-follow-up-store.js').StoredMailFollowUp | null,
): import('../ai-automation/ai-automation-service.js').AiAutomationWatchGiven | null => {
  if (stored === null) return null;
  const recipient = stored.watch.waiting_for?.address ?? (stored.recipients.length === 1 ? stored.recipients[0] : undefined);
  const { state } = stored.watch;
  // Taken back is ended; a conversation D-408 asks the owner to look at, or a draft of its own waiting for them, holds it.
  const standing = stored.watch.automation_follows_up !== true ? 'ended' as const
    : state === 'waiting' ? 'waiting' as const
      : state === 'needs_attention' || state === 'draft_ready' ? 'attention' as const
        : state === 'replied' ? 'replied' as const : 'ended' as const;
  return {
    standing,
    watch_id: stored.watch.id, mail_ref: { slug: stored.watch.mail_ref.slug, record_id: stored.watch.mail_ref.record_id },
    thread_id: stored.thread_id, ...(recipient !== undefined ? { recipient } : {}), sent_at: stored.watch.mail_ref.received_at,
  };
};

/** D-410 slice 12a — how often the watches given to the automation are opened as its cases: soon after boot, then every
 *  few minutes. A follow-up is days away, so minutes do not matter. */
export const AI_AUTOMATION_OUTREACH_SWEEP_FIRST_MS = 30_000;
export const AI_AUTOMATION_OUTREACH_SWEEP_EVERY_MS = 5 * 60_000;

export const composeAiAutomation = (input: ComposeAiAutomationInput): ComposedAiAutomation | undefined => {
  const { db, app } = input;
  if (app.keys === undefined || app.chatDeps === undefined) return undefined;
  const mailboxes = (): MailCollection[] => input.registry.list()
    .filter((entry): entry is MailCollection => entry.platform === 'mail');
  const dishOf = (dish_id: string | undefined): AiAutomationDish | undefined => {
    const dish = dish_id === undefined ? null : input.dishes.get(dish_id);
    return dish === null
      ? undefined
      : {
        dish_id: dish.dish_id, recipe_id: dish.recipe_id, enabled: dish.enabled, created_at: dish.created_at,
        ...(dish.ai_automation !== undefined ? { ai_automation: dish.ai_automation } : {}),
      };
  };
  /** D-410 slice 10, part 4 — whether an automation's Auto is on now, read from its dish each time: switched over and
   *  switched on. A dish that is gone, or keeps no AI automation, is not. */
  const autoOnNow = (dish_id: string): boolean =>
    aiAutomationAutoOn(switchedOverAiAutomation(input.dishes.get(dish_id) ?? {}));
  // Slice 4b — the mail a dish's triggers take, as the claim matches a new email's event. A trigger that takes the
  // event of a mailbox no one could have connected takes every mailbox, one connected later too.
  const canReadInbox = (dish_id: string, slug: string): boolean => {
    const inbox = input.dishes.get(dish_id)?.ai_automation?.inbox;
    return !inbox || (inbox.slug === slug && input.mailboxIncarnation?.(slug) === inbox.receive_incarnation);
  };
  const readsMailbox = (dish_id: string, slug: string): boolean => canReadInbox(dish_id, slug)
    && input.triggers.list().some((trigger) => trigger.dish_id === dish_id && trigger.enabled
      && matchesPattern(trigger.pattern, eventPath('mail', slug, 'message', 'created')));
  const mailTakenOf = (dish_id: string): AiAutomationMailTaken => {
    const boxes = mailboxes().filter(box => canReadInbox(dish_id, box.slug));
    const takes = (pattern: string, slug: string): boolean =>
      matchesPattern(pattern, eventPath('mail', slug, 'message', 'created'));
    const mine = input.triggers.list().filter((trigger) => {
      if (trigger.dish_id !== dish_id) return false;
      const named = trigger.pattern.split('.')[2];
      const slugs = [ANY_MAILBOX, ...boxes.map((box) => box.slug), ...(named !== undefined && !named.includes('*') ? [named] : [])];
      return slugs.some((slug) => takes(trigger.pattern, slug));
    });
    const on = mine.filter((trigger) => trigger.enabled);
    const addresses = boxes.filter((box) => on.some((trigger) => takes(trigger.pattern, box.slug)))
      .map((box) => box.accountEmail.trim() !== '' ? box.accountEmail.trim() : box.slug);
    return {
      dish_on: input.dishes.get(dish_id)?.enabled !== false,
      triggers: mine.length,
      triggers_on: on.length,
      all: canReadInbox(dish_id, ANY_MAILBOX) && on.some((trigger) => takes(trigger.pattern, ANY_MAILBOX)),
      mailboxes: [...new Set(addresses)],
      filtered: on.some((trigger) => trigger.filter !== undefined),
    };
  };
  const ownerTimeZone = ownerTimeZoneOf(db);
  const sendClaims = createMailSendClaimStore(db);
  const mailRow = (ref: { readonly slug: string; readonly record_id: string }): CollectionRecord | null =>
    mailboxes().find((entry) => entry.slug === ref.slug)?.get(ref.record_id) ?? null;
  // Slice 4b — the automation's name on its cases and its notices: its dish's, else its recipe's, as an ask names it,
  // and as a run its record started does.
  const automationName = aiAutomationNameOf(input.dishes, input.recipes);
  // Ruling 17 — the owner's rules that are on, as a fire finds them: the owner has the trigger on (a reviewed run's park
  // ends), its dish is there and on, its recipe is installed (`ruleIsOn`, which the preview of a change reads too).
  // Each named as its dish is, else by its recipe.
  const installed = (recipe_id: string): boolean => input.recipes.get(recipe_id) !== null;
  const ownerRules = (): EventTrigger[] => input.triggers.list()
    .map((trigger) => ({ ...trigger, enabled: input.triggers.ownerEnabled(trigger.trigger_id) }));
  const rulesOn = (): RecordStartRule[] =>
    rulesOnIn({ dishes: input.dishes.list(), triggers: ownerRules(), acting: new Set() }, installed);
  const ruleName = (rule: RecordStartRule): string => {
    const named = rule.dish_id !== undefined ? automationName(rule.dish_id) : undefined;
    const recipe = input.recipes.get(rule.recipe_id)?.metadata?.name;
    return named ?? (typeof recipe === 'string' && recipe.trim() !== '' ? recipe.trim() : rule.recipe_id);
  };
  // Slice 4b — what each notice is sent through: none without the owner's notices.
  const noticeDeps: AiAutomationNoticeDeps | undefined = input.notify === undefined ? undefined : {
    notify: input.notify,
    ...(input.auditLog !== undefined ? { auditLog: input.auditLog } : {}),
    ...(input.publicBaseUrl !== undefined ? { publicBaseUrl: input.publicBaseUrl } : {}),
  };
  const store = createAiAutomationStore(
    db, createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued before AI automations work mail.'), Date.now,
    // Slice 4a, part 1's sixth step — a case whose view changed, told to the paired apps by its ids alone (§15.5).
    {
      caseSteps(id) {
        const dish = dishOf(id);
        const settings = dish?.enabled && switchedOverAiAutomation(dish);
        // The same reader guards both recording a milestone and taking one
        // already in the queue, including links restored from an older store.
        if (!settings || settings.paused || settings.draft_only || (settings.inbox &&
            input.mailboxIncarnation?.(settings.inbox.slug) !== settings.inbox.receive_incarnation)) return;
        const links = input.triggers.list().filter(link => link.enabled && link.dish_id
          && link.pattern.startsWith(`case.${id}.`) && !input.dishes.get(link.dish_id)?.ai_automation?.draft_only);
        return { alerts: settings.case_alerts ?? [], links };
      },
      stepsChanged: () => service.kick(),
      onCaseChanged: (change) => input.bus?.emit({
        kind: 'ai_automation.case_changed', case_id: change.case_id, automation_id: change.dish_id,
        ...(change.chat_session_id !== null ? { chat_session_id: change.chat_session_id } : {}),
      }),
      // D-410 slice 10 — what waits to go changed, told by its automation alone, so Today reads its list again.
      onWaitingChanged: (change) => input.bus?.emit({ kind: 'ai_automation.waiting_changed', automation_id: change.dish_id }),
    },
  );
  const log = input.log ?? ((message: string, detail?: Record<string, unknown>) => console.log(`[ai-automation] ${message}`, detail ?? ''));
  // D-410 part 5b — the lead's ask and the owner's answer, wired at composition so an ask raised before a restart is
  // answerable after it. The ask links the case's Chat through the public address, as a notice does for a messenger
  // or email; an ask carries no place in the app the way a notice does.
  const leads = input.leads === undefined ? undefined : createAiAutomationLeads({
    db, store, ...input.leads, mailRow,
    ...(input.mailboxIncarnation !== undefined ? { mailboxIncarnation: input.mailboxIncarnation } : {}),
    // The person's name in the owner's contacts (the stored email keeps only the address).
    contactName: (address) => app.contactStoreRef?.getByAnyEmail(address)?.name,
    // Part 5b, step 2 — the CRM its leads go to now, read as each ask is raised.
    crmOf: (dish_id) => input.dishes.get(dish_id)?.ai_automation?.sales?.crm,
    withLink: (message, chat_session_id) => {
      let publicBaseUrl: string | null = null;
      try { publicBaseUrl = input.publicBaseUrl?.() ?? null; } catch { publicBaseUrl = null; }
      return aiAutomationNoticeDelivery({ message, place: aiAutomationCaseLink(chat_session_id), publicBaseUrl }).message;
    },
    log,
  });
  leads?.register();
  // The mail automations, in a stable order: the first that follows up a watch, or reminds of invoices, is the one.
  const mailDishes = (): AiAutomationDish[] => input.dishes.list()
    .filter((dish) => recipeAiAutomationWorks(input.recipes.get(dish.recipe_id)) === 'mail')
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((dish) => dishOf(dish.dish_id)).filter((dish) => dish !== undefined);
  const ownAddresses = (): Set<string> =>
    new Set(mailboxes().map((box) => aiAutomationAddressOf(box.accountEmail)).filter((address) => address.length > 0));
  const readMail: AiAutomationServiceDeps['readMail'] = (ref) => {
    const box = mailboxes().find((entry) => entry.slug === ref.slug);
    const row = box?.get(ref.record_id) ?? null;
    if (box === undefined || row === null) return null;
    const text = (field: string): string | undefined => {
      const value = row.hot_fields[field];
      return typeof value === 'string' && value.length > 0 ? value : undefined;
    };
    const subject = text('subject');
    const rfc_message_id = text('rfc_message_id');
    const in_reply_to = text('in_reply_to');
    const reconciliation_id = text('reconciliation_id');
    return {
      received_at: row.received_at,
      from: typeof row.hot_fields.from === 'string' ? row.hot_fields.from : '',
      thread_id: typeof row.hot_fields.thread_id === 'string' && row.hot_fields.thread_id.length > 0 ? row.hot_fields.thread_id : null,
      sender_check: storedSenderCheck(row.hot_fields[MAIL_SENDER_CHECK_FIELD]),
      automatic: row.hot_fields.reply_automation === 'v1:automatic',
      // D-410 slice 10 — how it reads and whom it asks replies to go to, as stored when it arrived (§3.3, §5).
      reads: storedReplyAutomation(row.hot_fields.reply_automation),
      reply_to: storedReplyTo(row.hot_fields.reply_to_kind),
      mailbox_address: box.accountEmail,
      // Sent, and not still being written: a draft reached nobody.
      ...(row.hot_fields.direction === 'outbound' && mailSentByOwner(row.hot_fields, box.accountEmail) ? {
        sent_to: [row.hot_fields.to, row.hot_fields.cc].flatMap((list) => (Array.isArray(list) ? list : [])).map(aiAutomationAddressOf),
      } : {}),
      send_capable: box.sendCapable,
      ...(subject !== undefined ? { subject } : {}),
      ...(rfc_message_id !== undefined ? { rfc_message_id } : {}),
      ...(in_reply_to !== undefined ? { in_reply_to } : {}),
      ...(reconciliation_id !== undefined ? { reconciliation_id } : {}),
    };
  };
  // The email one answers, as `mail.read` finds it (`mail-read-tool.ts`).
  const mailAnswered: AiAutomationServiceDeps['mailAnswered'] = ({ slug, record_id }) => {
    const box = mailboxes().find((entry) => entry.slug === slug);
    const answers = mailReplyParentId(box?.get(record_id)?.hot_fields.in_reply_to);
    const answered = answers === undefined ? null : box?.findReplyOriginal(answers) ?? null;
    return answered === null ? null : { slug, record_id: answered.record_id };
  };
  const mailSince: AiAutomationServiceDeps['mailSince'] = ({ slug, record_id }) => {
    const box = mailboxes().find((entry) => entry.slug === slug);
    const row = box?.get(record_id) ?? null;
    const thread_id = row?.hot_fields.thread_id;
    return box === undefined || row === null || typeof thread_id !== 'string' ? []
      : box.inThreads([thread_id], row.received_at).map((one) => ({ slug, record_id: one.record_id }));
  };
  // Slice 4a — a case's reply goes from the mailbox the email came to. A Gmail mailbox is given the email's thread so
  // its own view stays one thread, as the email door's answer is; other providers thread by the headers.
  const sendMail = (slug: string, mail: MailSendInput): Promise<MailSendResult> => {
    const box = mailboxes().find((entry) => entry.slug === slug);
    if (box === undefined) return Promise.reject(new Error('The mailbox the email came to is not connected.'));
    const { thread_id, ...rest } = mail;
    return box.send(box.provider?.kind === 'gmail' && thread_id !== undefined ? { ...rest, thread_id } : rest);
  };
  // D-410 slice 12b — getting paid at work: its cases opened on the owner's open invoices, each reminder decided at its
  // case, asked in the owner's asks, wired at composition so an ask raised before a restart is answered after it.
  const reminding = input.invoiceReminders;
  const invoiceReminders = reminding === undefined ? undefined : createAiAutomationInvoiceReminders({
    store, dishes: mailDishes, dishById: dishOf, books: reminding.books, ownAddresses,
    ...(reminding.claims && {claims:reminding.claims}),
    // The owner's ruling (2026-12-12): an invoice a payment follow-up of theirs in Customer jobs owns is that follow-up's.
    customerJobsFollowsUp: (invoice_id) => customerFollowUpOwnsInvoice(input.db, invoice_id),
    // A send-only SMTP account receives nothing: a client's reply to it never arrives.
    mailbox: (slug) => {
      const box = mailboxes().find((entry) => entry.slug === slug);
      return box === undefined ? undefined : { send_capable: box.sendCapable, receives: box.provider?.kind !== 'smtp' };
    },
    // Whether a trigger of the automation's that is on takes the mailbox's new mail, as What it does reads it.
    reads: readsMailbox,
    // Its setting's choice of mailbox: each by its address, as What it does names it.
    mailboxList: () => mailboxes().map((box) => ({ slug: box.slug, address: box.accountEmail.trim() !== '' ? box.accountEmail.trim() : box.slug })),
    sendMail, readMail,
    sendClaimStatus: (reconciliation_id) => sendClaims.get(reconciliation_id)?.status ?? null,
    ownerTimeZone,
    ...(reminding.paused !== undefined ? { paused: reminding.paused } : {}),
    // Each reminder goes on its own only once its automation's Auto is on.
    autoOn: (dish_id) => autoOnNow(dish_id),
    ask: (message, options, meta) => reminding.block.ask(message, [...options], meta),
    cancelAsk: (ask_id, options) => reminding.block.cancelAsk(ask_id, options),
    // Its place is the automation's own page, its log.
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
    } : {}),
    // A case opened with a timer: the worker looks at its timers again. Read when called: the service is made below.
    timersChanged: () => service.kick(),
    log,
  });
  // D-410 slice 12c — errands at work: its cases opened on the owner's bills and renewals, each ask in the owner's asks,
  // wired at composition so an ask raised before a restart is answered after it.
  const minding = input.errands;
  const errands = minding === undefined ? undefined : createAiAutomationErrands({
    store, dishes: mailDishes, dishById: dishOf, commitments: minding.commitments, ownerTimeZone,
    // D-410 slice 12c, its third part — its company's email: the newest its mail fact was read from that is still in its
    // mailbox, its From and its thread as stored.
    ...(minding.emailsOf !== undefined ? {
      sourceEmail: async (thing_id: string) => {
        for (const ref of minding.emailsOf!(thing_id)) {
          const row = readMail(ref);
          if (row !== null) {
            return { slug: ref.slug, record_id: ref.record_id, sender: aiAutomationAddressOf(row.from), thread_id: row.thread_id };
          }
        }
        return null;
      },
    } : {}),
    ask: (message, options, meta, extras) => minding.block.ask(message, [...options], meta, undefined, extras),
    cancelAsk: (ask_id, options) => minding.block.cancelAsk(ask_id, options),
    // Its place is the automation's own page, its log.
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
    } : {}),
    // A case opened with a timer: the worker looks at its timers again. Read when called: the service is made below.
    timersChanged: () => service.kick(),
    // D-410 slice 12c, its third part's second half — Cancel it's turn, started by the service. Read when called.
    cancelTurn: (case_id) => service.startErrandCancel(case_id),
    log,
  });
  // D-410 slice 12e, its third part — asking the contractor (ruling 34): its asks in the owner's asks, wired at composition
  // so an ask raised before a restart is answered after it.
  const tenantAsks = input.tenantRequests?.block;
  const tenancyBook = input.tenantRequests?.tenancies;
  const tenantContractors = tenantAsks === undefined || tenancyBook === undefined ? undefined : createAiAutomationTenantContractors({
    store, dishById: dishOf, ownAddresses, sendMail, readMail,
    // Rental Book as it holds the contract now, on the owner's today; unreadable is none, and nothing is offered.
    tenancy: async (contract_id) => {
      try {
        return await tenancyBook.tenancy(contract_id, bookingLocalDay(Date.now(), ownerTimeZone())) ?? undefined;
      } catch {
        return undefined;
      }
    },
    // A send-only SMTP account receives nothing: the contractor's answer to it never arrives.
    mailbox: (slug) => {
      const box = mailboxes().find((entry) => entry.slug === slug);
      return box === undefined ? undefined : { send_capable: box.sendCapable, receives: box.provider?.kind !== 'smtp' };
    },
    reads: readsMailbox,
    sendClaimStatus: (reconciliation_id) => sendClaims.get(reconciliation_id)?.status ?? null,
    ...(input.tenantRequests?.paused !== undefined ? { paused: input.tenantRequests.paused } : {}),
    autoOn: (dish_id) => autoOnNow(dish_id),
    ...(input.stopListed !== undefined ? { stopListed: input.stopListed } : {}),
    ask: (message, options, meta) => tenantAsks.ask(message, [...options], meta),
    cancelAsk: (ask_id, options) => tenantAsks.cancelAsk(ask_id, options),
    // Its place is the automation's own page, its log.
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
    } : {}),
    chatTitle: (chat_session_id) => app.chatDeps?.store.getSession(chat_session_id)?.title,
    // Its seventh part — a timer moved outside the worker's pass (the contractor asked, a day put back): the worker looks
    // at its timers again. Read when called: the service is made below.
    timersChanged: () => service.kick(),
    ownerTimeZone, log,
  });
  // D-410 slice 12e, its fourth part — rent at work (ruling 34): its cases opened on Rental Book's live contracts, each
  // reminder asked in the owner's asks, wired at composition so an ask raised before a restart is answered after it.
  const rentBook = input.tenantRequests?.rent;
  const rentReminders = tenantAsks === undefined || rentBook === undefined ? undefined : createAiAutomationRentReminders({
    store, dishes: mailDishes, dishById: dishOf, book: rentBook, ownAddresses,
    // A send-only SMTP account receives nothing: the tenant's reply to it never arrives.
    mailbox: (slug) => {
      const box = mailboxes().find((entry) => entry.slug === slug);
      return box === undefined ? undefined : { send_capable: box.sendCapable, receives: box.provider?.kind !== 'smtp' };
    },
    reads: readsMailbox,
    // Its fifth part — its setting's choice of mailbox, each by its address, as an invoice's reminders list theirs.
    mailboxList: () => mailboxes().map((box) => ({ slug: box.slug, address: box.accountEmail.trim() !== '' ? box.accountEmail.trim() : box.slug })),
    sendMail, readMail,
    sendClaimStatus: (reconciliation_id) => sendClaims.get(reconciliation_id)?.status ?? null,
    ownerTimeZone,
    ...(input.tenantRequests?.paused !== undefined ? { paused: input.tenantRequests.paused } : {}),
    autoOn: (dish_id) => autoOnNow(dish_id),
    ask: (message, options, meta) => tenantAsks.ask(message, [...options], meta),
    cancelAsk: (ask_id, options) => tenantAsks.cancelAsk(ask_id, options),
    // Its place is the automation's own page, its log.
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
    } : {}),
    // A case opened with a timer: the worker looks at its timers again. Read when called: the service is made below.
    timersChanged: () => service.kick(),
    log,
  });
  // Part 5b, step 2 (ii) — a lead's create the gate held keeps its record once the owner's yes ran it. Heard where every
  // run that waited for the owner settles, after the chat records it. Listening from composition hears every one a
  // running server settles: a yes recorded while the server was down or stopping runs only once it runs again
  // (`recoverPendingAsksOnceRunning`, started after this composes), and a stop waits for a yes under way to settle
  // (the resume holds the drain's `await_inflight`) before it closes the listeners (`close_ws`). Only a crash mid-run
  // settles nothing: its receipt is frozen in doubt at the next start, and its cases keep the run as its anchor says.
  const stopLeadRuns = leads === undefined ? undefined : app.onChatRunSettled?.((settled) => {
    void leads.runSettled(settled).catch((error: unknown) => {
      log('a lead run that settled was not kept', { run_id: settled.run_id, error: error instanceof Error ? error.message : String(error) });
    });
  });
  // The owner's notes an automation may use, and its rating pass's call: the service's, and a comment's case's too (D-410
  // slice 12g, its second part).
  const readKnowledge = async (memory_ids: readonly string[]): Promise<AiAutomationKnowledgeNote[]> => {
    const notes: AiAutomationKnowledgeNote[] = [];
    for (const memory_id of memory_ids) {
      const found = await app.userMemoryStore?.get(memory_id).catch(() => null);
      const text = found?.body ?? found?.row.summary;
      // D-410 slice 7, part 2 — and its title, which the case's turn lists the notes by (ruling 26).
      const title = found?.row.summary;
      if (typeof text === 'string' && text.length > 0) {
        notes.push({ memory_id, text, ...(typeof title === 'string' && title.trim().length > 0 ? { title: title.trim() } : {}) });
      }
    }
    return notes;
  };
  const ratingCall = (request: Record<string, unknown>, opts: { readonly timeout_ms: number }): Promise<unknown> =>
    mailFactAiCallThrough(app.privateAiCall, AI_AUTOMATION_RATING_MANIFEST)(request, opts);
  input.protectedTime?.register({dishes:mailDishes,name:automationName});
  const service = createAiAutomationService({
    ...(input.protectedTime && {availableAt:input.protectedTime.allow}),
    suggestTemplate: request => suggestTemplate(mailFactAiCallThrough(app.privateAiCall, TEMPLATE_MANIFEST), request),
    store,
    mayReplyOnYouTube: (dish_id, life, reviewed) => youtube?.mayReply(dish_id, life, reviewed) ?? Promise.resolve(false),
    mayReplyOnDiscord: (dish_id, connection, target, reviewed) =>
      discord?.mayReply(dish_id, connection, target, reviewed) ?? Promise.resolve(false),
    // D-410 slice 12a — the watches the owner gave it to follow up (ruling 29), and the stop list that holds them back.
    ...(input.mailFollowUps !== undefined ? { outreach: {
      watches: async () => {
        const store = input.mailFollowUps!;
        let ids: string[];
        try { ids = store.automationIds(); } catch { return []; }
        const given = [];
        for (const id of ids) {
          // One watch that cannot be read (the vault locked meanwhile, a row edited) does not stop the others.
          try { const one = watchGivenOf(await store.get(id)); if (one !== null) given.push(one); } catch { /* next */ }
        }
        return given;
      },
      // Not caught: a watch that cannot be read (the vault locked meanwhile) is not one that ended.
      watchOf: async (watch_id: string) => watchGivenOf(await input.mailFollowUps!.get(watch_id)),
      takesMailbox: readsMailbox,
      dishes: mailDishes,
    } } : {}),
    ...(input.stopListed !== undefined ? { stopListed: input.stopListed } : {}),
    ...(input.stopListAdd !== undefined ? { stopListAdd: input.stopListAdd } : {}),
    // D-410 slice 12b — a getting-paid case's timer, its reminders' asks withdrawn, and a reminder's email landing.
    ...(invoiceReminders !== undefined ? { gettingPaid: invoiceReminders } : {}),
    // D-410 slice 12c — an errand case's timer, and its ask withdrawn when the owner takes it over.
    ...(errands !== undefined ? { errands } : {}),
    // D-410 slice 12e, its second part — a tenant found from their email, and their tenancy, in Rental Book.
    ...(input.tenantRequests !== undefined ? { tenancies: input.tenantRequests.tenancies } : {}),
    unpinnedMailbox: (slug) => unpinnedImapMailboxes(mailboxes().filter((box) => box.slug === slug), input.checkerPins).length > 0,
    // D-410 slice 12e, its third part — the contractor asked, their answer, their silence, and the day told to the tenant.
    ...(tenantContractors !== undefined ? { tenantContractors } : {}),
    // D-410 slice 12e, its fourth part — a rent case's timer, its reminders' asks withdrawn, and a reminder's email landing.
    ...(rentReminders !== undefined ? { rent: rentReminders } : {}),
    // D-410 part 5c, step 3b — a booking's day and its time are the owner's.
    ownerTimeZone,
    // Step 4a — and what a booking app can book, for where it books.
    ...(input.bookingAppRead !== undefined ? { bookingAppRead: input.bookingAppRead } : {}),
    // D-410 part 5e — the price checkpoint's recipe, and the dish's write for its price source.
    ...(input.prices?.prices !== undefined ? { prices: input.prices.prices } : {}),
    ...(input.prices?.keepPriceSource !== undefined ? { keepPriceSource: input.prices.keepPriceSource } : {}),
    // D-410 slice 10, part 4 — and the dish's write for its Auto.
    ...(input.keepAuto !== undefined ? { keepAuto: input.keepAuto } : {}),
    ...(input.mailboxIncarnation !== undefined ? { mailboxIncarnation: input.mailboxIncarnation } : {}),
    dishOfTrigger: (trigger_id) => dishOf(input.triggers.get(trigger_id)?.dish_id),
    // D-410 slice 10 — the digest's refusals by cause and its calls on the owner's word, each op in the owner's words.
    ...(input.automationGate !== undefined ? { gateLedger: input.automationGate } : {}),
    ...(input.manifestOf !== undefined ? { opLabel: digestOpWords(input.manifestOf) } : {}),
    // Slice 4b — each piece of an automation's What it does, read where it is set. A reader that cannot read its piece
    // throws, and the page says so on that piece's line.
    whatItDoes: {
      mailOf: mailTakenOf,
      comments: {
        worksOf: (recipe_id) => recipeAiAutomationWorks(input.recipes.get(recipe_id)),
        channelFor: (dish_id) => comments?.channelFor(dish_id) ?? { none: 'not_installed' },
        displayName: (connection) => input.comments?.displayName?.(connection),
      },
      // D-410 ruling 28 — an IMAP mailbox whose checker is not pinned: its senders read unknown (`pinnedSenderCheck`).
      unpinnedMailboxes: () => unpinnedImapMailboxes(mailboxes(), input.checkerPins),
      dishes: () => input.dishes.list().map((dish) => dishOf(dish.dish_id)).filter((dish) => dish !== undefined),
      notesFound: async (memory_ids) => {
        const notes = app.userMemoryStore;
        if (notes === undefined) throw new Error('This server keeps no notes.');
        let found = 0;
        // A note is there while its row is, whether or not its body can be read now; a store that cannot be read
        // throws, and its notes are never counted as gone.
        for (const memory_id of memory_ids) if (await notes.getRow(memory_id) !== null) found += 1;
        return found;
      },
      lookupInstalled: (op_id) => {
        if (input.manifestOf === undefined) throw new Error('This server reads no installed catalogs here.');
        return senderLookupInstalled(input.manifestOf, op_id);
      },
      // A data op is named `<publisher>/<catalog>.<op>`: its app is its catalog, by the name its pack gives it.
      appOf: (op_id) => {
        const slug = op_id.split('/').at(-1)?.split('.')[0] ?? op_id;
        const name = input.manifestOf?.(slug)?.name;
        return typeof name === 'string' && name.trim() !== '' ? name.trim() : slug;
      },
      // As a run finds its model: a slot it pins is there, or the free pool has an entry switched on.
      modelSetUp: (source) => {
        const config = app.resolveLlmConfig();
        if (source === 'free_pool') return (config?.free_pool ?? []).some((entry) =>
          entry.type === 'api' && entry.enabled !== false && !entry.ai_connection_status && isFreePoolSource(entry));
        return config?.[source] != null && !config[source]?.ai_connection_status;
      },
      askChannels: () => {
        if (input.askSettings === undefined) return Promise.reject(new Error('This server sends no asks beyond the app.'));
        return approvalChannelsNowOf(input.askSettings)();
      },
      pauses: () => ({ ai_until: aiPausedUntil(db), server: isServerPausedIn(db) || (app.serverState?.isPaused() ?? false) }),
      recordStarts: (automation_id, kinds) => input.recordStarts === undefined
        ? Promise.reject(new Error('This server reads no recipes here.'))
        : recordStartsOf({ ...input.recordStarts, rules: rulesOn, nameOf: ruleName }, automation_id, kinds),
      timeZone: ownerTimeZone,
      // D-410 part 5d, step 4d — a paid-documents automation's own pieces: its orders as step 2 routes them, its offer as
      // the seller lists it, and its document's mode as a run of its dish reads it.
      ...(input.paidDocuments !== undefined ? { paidDocuments: paidDocumentsWhatOf(input, input.paidDocuments) } : {}),
      // D-410 slice 12d, what the owner sees, its third step — a store-orders automation's page, its store as its sweep
      // decides it (made below, and read only once a page asks).
      ...(input.storeOrders !== undefined ? {
        storeOrders: {
          worksOf: (recipe_id: string) => recipeAiAutomationWorks(input.recipes.get(recipe_id)),
          storeOf: (dish_id: string) => {
            if (storeOrders === undefined) throw new Error('This server follows no store\'s orders.');
            return storeOrders.storeOf(dish_id);
          },
          displayName: input.storeOrders.displayName ?? ((): undefined => undefined),
        },
      } : {}),
    },
    dishById: (dish_id) => dishOf(dish_id),
    async caseStep(item) {
      if (item.trigger_id) {
        app.warehouseBus.emit({ platform: 'case', slug: item.dish_id, entity_type: item.milestone,
          event_kind: 'state_changed', record_id: item.case_id, at: Date.now(),
          record: { trigger_id: item.trigger_id, case_id: item.case_id, milestone: item.milestone } });
      } else if (noticeDeps) {
        await sendAiAutomationNotice(noticeDeps, {
          message: { title: automationName(item.dish_id) || 'Automation',
            text: caseAlertLabel({ on: item.milestone, minutes: item.minutes }) },
          place: item.chat_session_id ? aiAutomationCaseLink(item.chat_session_id) : aiAutomationPageLink(item.dish_id),
          target: item.case_id,
        });
      }
    },
    // Slice 4b — the recipes that declare an AI automation, for the Set up page: each one the recipe list holds, kernel
    // recipes left out as it leaves them out (`metadata.author === 'recued'`), under the name it shows.
    automationRecipes: () => input.recipes.ids().flatMap((recipe_id) => {
      const recipe = input.recipes.get(recipe_id);
      if (recipe === null || recipe.metadata?.author === 'recued' || !aiAutomationUsesModel(recipeAiAutomationWorks(recipe))) return [];
      const name = recipe.metadata?.name;
      return [{ recipe_id, name: typeof name === 'string' && name.trim() !== '' ? name.trim() : recipe_id }];
    }),
    // Ruling 17 — what a change would let each automation's records start: the change made on a copy of the dishes and
    // rules as they are now (each rule with the owner's switch), walked as What it does walks them.
    ...(input.recordStartsPreview !== undefined && input.recordStarts !== undefined ? {
      recordStartsPreview: (method, request) => recordStartsPreviewOf({
        ...input.recordStartsPreview!,
        installed, now: () => Date.now(), recipes: input.recipes,
        dishes: () => input.dishes.list(), triggers: ownerRules,
        preapprovals: input.recordStarts!.preapprovals, makes: input.recordStarts!.makes,
      }, method, request),
    } : {}),
    // Slice 4b — the automation's name on its cases: its dish's, else its recipe's, as an ask names it.
    automationName,
    // D-410 slice 10 — a case's name where Today lists what waits in it: its Chat's title, as its asks name it.
    chatTitleOf: (chat_session_id) => app.chatDeps?.store.getSession(chat_session_id)?.title,
    readMail,
    mailAnswered,
    mailSince,
    // Slice 4a — the case's reply goes from the mailbox the email came to.
    sendMail,
    // Recued's own send claims (D-207), in the database the mail collection keeps them in: the reply landing back in
    // its mailbox is the automation's own only when a claim holds its id, and a failed send was not sent only on proof.
    sendClaimStatus: (reconciliation_id) => sendClaims.get(reconciliation_id)?.status ?? null,
    readEmail: (ref) => app.cacheBlobs === undefined
      ? Promise.resolve(null)
      : readMailFactAiEmail({ blobs: app.cacheBlobs, mailboxes })(ref),
    ownAddresses,
    // D-410 ruling 28 — the email that pinned an IMAP mailbox's checker is the owner's.
    ...(input.checkerPins !== undefined ? { isPinEmail: input.checkerPins.isPinEmail } : {}),
    // D-419 — the goals, composed after this.
    goalMail: {
      writes: () => app.goalsRef?.current?.tools.writesMail() === true, answers: (ref) => app.goalsRef?.current?.tools.handlesMail(ref) === true,
    },
    knownDomains: () => app.contactStoreRef?.listSenderDomains() ?? [],
    isContact: (address) => app.contactStoreRef?.ownerKeeps(address) === true || mailboxes().some((box) => box.wroteTo(address)),
    readKnowledge,
    // D-410 slice 9, part 3 — the owner's own notes, for an automation's settings to offer: each one the owner wrote
    // (edited in place, never replaced; a delete removes it), and never an agent's, which may hold what the chat learned
    // about someone. Read without their bodies; a store that cannot be read throws.
    noteCreateRequestIds: !!app.userMemoryStore?.createNoteOnce,
    ownerNotes: async () => {
      const notes = app.userMemoryStore;
      if (notes === undefined) throw new Error('This server keeps no notes.');
      return (await notes.claimTally()).filter((row) => row.origin_actor === 'user_self')
        .map((row) => ({ memory_id: row.memory_id, ts: row.ts }));
    },
    // Through the chat's privacy layer, on the model the dish chose (the input pins it).
    call: ratingCall,
    ...(input.candidateLookup !== undefined ? { candidateLookup: input.candidateLookup } : {}),
    callHiring: (request, opts) => mailFactAiCallThrough(app.privateAiCall, HIRING_MANIFEST)(request, opts),
    // Slice 4a — the pass over a reply's draft: the same privacy layer, under its own manifest (§3.4, 8), on a copy of
    // the case Chat's aliases (`privateAiCallForSession`), so a value the turn's model was shown as an alias goes out as
    // that alias again. A Chat with none in this process: no call, and the reply asks every time.
    callDraft: (request, opts) => {
      const call = app.privateAiCallForSession?.(opts.session_id);
      if (call === undefined) return Promise.reject(new Error('no aliases in this process for the Chat of the case'));
      return mailFactAiCallThrough(call, AI_AUTOMATION_DRAFT_READING_MANIFEST)(request, opts);
    },
    threadChat: async (ref) => {
      const linked = await input.threadChat({ email: { slug: ref.slug, record_id: ref.record_id } });
      if (linked.state !== 'ready') return null;
      // D-403 — a case is kept under its Chat's key (§15.6), so the Chat exists before the case names it.
      const chat = app.chatDeps;
      if (chat === undefined) return null;
      if (!chat.store.getSession(linked.chat_session_id)) {
        chat.store.createSession({ id: linked.chat_session_id, title: linked.title, now: Date.now() });
      }
      return { chat_session_id: linked.chat_session_id, title: linked.title };
    },
    startTurn: (args) => {
      const chat = app.chatDeps;
      if (chat === undefined) return Promise.reject(new Error('This server runs no chat.'));
      return startAiAutomationTurn(chat, args);
    },
    isPaused: () => isAiPaused(db, Date.now()) || (app.serverState?.isPaused() ?? false),
    ...(noticeDeps !== undefined ? {
      // Slice 4b — each notice links its place (§15.5, §17): an automation's own page, a case's Chat.
      notifyUnrated: (dish_id: string, count: number) => {
        void sendAiAutomationNotice(noticeDeps, {
          message: aiAutomationUnratedNotice(count, automationName(dish_id)),
          place: aiAutomationPageLink(dish_id),
          target: dish_id,
        }).catch(() => undefined);
      },
      // 2026-12-25 — one email opens its case's Chat; several, or one with no Chat, the automation's page.
      notifyUnworked: (dish_id: string, emails: readonly AiAutomationUnworkedEmail[]) => {
        const chat = emails.length === 1 ? emails[0]!.chat_session_id : undefined;
        void sendAiAutomationNotice(noticeDeps, {
          message: aiAutomationUnworkedNotice(emails, automationName(dish_id)),
          place: chat === undefined ? aiAutomationPageLink(dish_id) : aiAutomationCaseLink(chat),
          target: emails.length === 1 ? emails[0]!.case_id : dish_id,
        }).catch(() => undefined);
      },
      notifyCase: (notice: AiAutomationCaseNotice) => {
        void sendAiAutomationNotice(noticeDeps, {
          message: aiAutomationCaseNotice(notice),
          place: aiAutomationCaseLink(notice.chat_session_id),
          target: notice.case_id,
        }).catch(() => undefined);
      },
    } : {}),
    // D-410 part 5b — a case that became a lead asks, in place of its notice (§7.3).
    ...(leads !== undefined ? {
      askLead: (ask: AiAutomationLeadAsk) => {
        void leads.ask(ask).catch((error: unknown) => {
          log('ai automation lead ask not raised', { case_id: ask.case_id, error: error instanceof Error ? error.name : 'error' });
        });
      },
    } : {}),
    ...(input.heldWrites !== undefined ? {
      withdrawHeld: heldWithdrawal(app, input.heldWrites),
      pendingPackReplies: pendingPackReplies(input.heldWrites),
    } : {}),
    // D-410 slice 10 — what waits past an automation's limits, asked about in one approval an hour (§4, §5), answered
    // Release or Hold (part 3, §17.1).
    raiseKept: (calls) => raiseRoundGather(calls, { held: true }),
    // D-410 slice 10, part 2 — Notify first's items: a notice reaches the channels an ask reaches now.
    ...(input.notifyFirst !== undefined ? {
      notifyFirst: {
        block: input.notifyFirst.block, holds: input.notifyFirst.holds,
        ...(input.notifyFirst.isQuiet !== undefined ? { isQuiet: input.notifyFirst.isQuiet } : {}),
        askChannels: () => input.askSettings === undefined
          ? Promise.reject(new Error('This server sends no asks beyond the app.'))
          : approvalChannelsNowOf(input.askSettings)(),
        ...(input.notifyFirst.dayMessage !== undefined ? {
          messageOn: messageOnOf(input.notifyFirst.dayMessage), messageAt: messageAtOf(input.notifyFirst.dayMessage),
          // Part 4, step 4c-2b — and each as an automation's settings read it.
          messageState: input.notifyFirst.dayMessage.dayMessageState,
        } : {}),
        // Step 3d — the app's notice of a call a message carries opens its case's Chat, by the app's own address.
        // Nothing links beyond the app: a call's notice is an ask about a held call, which names its Chat (D-336).
        caseLink: aiAutomationCaseLink,
        // Part 4 — at its time, a call goes only while its automation's Auto is on: Turn off Auto makes it ask.
        autoOn: (dish_id) => autoOnNow(dish_id),
      },
    } : {}),
    // Slice 4a, part 1's sixth step — a reply the owner's hold keeps from going, kept in the case's Chat (ruling 15).
    keepDraft: createAiAutomationDraftKeeper({
      chat: () => app.chatDeps, mailRow, signature: input.signature,
      ...(input.mailboxIncarnation !== undefined ? { mailboxIncarnation: input.mailboxIncarnation } : {}),
      ...(input.bus !== undefined ? { bus: input.bus } : {}),
    }),
    log,
  });
  app.bindAiAutomation?.(service);
  // Step 2d — what waits for "Your day", which the daily stream's message carries, and for Close the day (§4.1).
  const dayMessageItems = service.dayMessageItems();
  if (dayMessageItems !== undefined) input.notifyFirst?.dayMessage?.bindWaitingToGo(dayMessageItems);
  const closingItems = service.dayMessageItems('close_the_day');
  if (closingItems !== undefined) input.notifyFirst?.dayMessage?.bindWaitingToGo(closingItems, 'close_the_day');
  // D-410 slice 10 — the digest, in "Your day" or "Your week", or its own message, while the owner has an automation (§8).
  input.notifyFirst?.dayMessage?.bindAutomationDigest({ read: (span, at) => service.digest(span, at), any: () => service.hasAutomations(),
    // ...and under it, how many of the owner's own settings stand apart from Recued's proposals.
    ...(input.ownerSettings !== undefined ? { settings: input.ownerSettings } : {}) });
  // Count in the audit ledger, once per blocked call. The case's separate handover still runs as before.
  const deliveringAlerts = new Set<Promise<void>>();
  const stopAlerts = noticeDeps && input.automationGate?.onRefusalAlert((id, alert) => {
    const name = automationName(id);
    const delivery = sendAiAutomationNotice(noticeDeps, {
      target: id, place: `${aiAutomationPageLink(id)}/log`,
      message: {
        title: 'Unusual attempts to access other people’s records',
        text: `In the past hour, Recued blocked ${alert.count} attempts by ${name ? `“${name}”` : 'an automation'} to use`
          + ` records that did not belong to the sender. The previous 30-day high was ${alert.previous_peak} in an hour.`
          + ' Review the automation log.',
      },
    }).catch(() => { log('automation refusal alert could not be delivered', { dish_id: id }); })
      .finally(() => deliveringAlerts.delete(delivery));
    deliveringAlerts.add(delivery);
  });
  // §2, ruling 11 — a reply from the owner's side in a held thread ends the new-sender floor's fact.
  const unsubscribe = app.warehouseBus.subscribe('data.mail.**', (event) => {
    if (event.event_kind !== 'created' || typeof event.record_id !== 'string') return;
    void service.onMailStored({ slug: event.slug, record_id: event.record_id }).catch(() => undefined);
  });
  // D-410 part 5c, step 3b — a case's booking call its app's gate held settles where every such run does: its case moves
  // by what the app answered, or lets the run go when it booked nothing.
  const stopBookingRuns = app.onChatRunSettled?.((settled) => {
    try {
      service.bookingRunSettled(settled);
    } catch (error) {
      log('a booking run that settled was not kept', { run_id: settled.run_id, error: error instanceof Error ? error.message : String(error) });
    }
  });
  // A public reply may wait for a second approval at YouTube's pack. Finish keeping its sealed text before shutdown.
  const keepingReplies = new Set<Promise<void>>();
  const stopCommentRuns = app.onChatRunSettled?.((settled) => {
    if (settled.tool_name !== YOUTUBE_COMMENT_REPLY.raw_op_id && settled.tool_name !== DISCORD_COMMENT_REPLY.raw_op_id) return;
    const keeping = caseCommentRunSettled(service.commentCase, settled).catch((error: unknown) => {
      log('a posted comment reply was not kept', { run_id: settled.run_id, error: error instanceof Error ? error.message : String(error) });
    }).finally(() => keepingReplies.delete(keeping));
    keepingReplies.add(keeping);
  });
  // D-410 part 5d, step 2 — an order the store confirms paid opens its case, for the paid-documents automation that
  // works its offer (§7.6): every path that confirms a payment passes the store's `onPaid`.
  const paid = input.paidDocuments;
  const paidDocuments = paid === undefined ? undefined : createAiAutomationPaidDocuments({
    store,
    automations: () => paidDocumentAutomationsOf(input.dishes.list(), (recipe_id) => recipeAiAutomationWorks(input.recipes.get(recipe_id))),
    offerOf: (offer_id) => {
      const offer = paid.offers.getOffer(offer_id);
      return offer === null ? null : { kind: offer.kind, display_name: offer.display_name };
    },
    formEmailOf: (submission_id) => paid.responses.findById(submission_id)?.visitor.email,
    ...(paid.payerEmailOf !== undefined ? { payerEmailOf: paid.payerEmailOf } : {}),
    log,
  });
  // D-410 part 5d, step 3b — an order's case at work: it follows its order, and its document is decided at the case.
  const orderWork = paid === undefined || paid.block === undefined || paid.runRecipe === undefined ? undefined
    : createAiAutomationOrderWork({
      store,
      dishById: (dish_id) => input.dishes.get(dish_id) ?? undefined,
      readOrder: (order_key) => paid.orders.getOrder(order_key),
      // Step 4a — a send's ask links the document it would send, its page in the app, through the public address (an
      // ask, unlike a notice, carries no place the app opens itself: the app links it from the ask's own record).
      ask: (message, options, meta) => {
        const file = meta.payload.artifact_ref;
        let publicBaseUrl: string | null = null;
        try { publicBaseUrl = input.publicBaseUrl?.() ?? null; } catch { publicBaseUrl = null; }
        const linked = typeof file === 'string'
          ? aiAutomationNoticeDelivery({ message, place: aiAutomationFileLink(file), publicBaseUrl }).message : message;
        return paid.block!.ask(linked, [...options], meta);
      },
      cancelAsk: (ask_id, options) => paid.block!.cancelAsk(ask_id, options),
      // Its place is the automation's own page, its log, until an order's case has one of its own (step 4).
      ...(noticeDeps !== undefined ? {
        notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
      } : {}),
      runRecipe: paid.runRecipe,
      ...(paid.paused !== undefined ? { paused: paid.paused } : {}),
      // Part 4 — its document decided at the case goes on its own only once its automation's Auto is on.
      autoOn: (dish_id) => autoOnNow(dish_id),
      // D-410 slice 7, part 4 — its send learned per template: the one its dish makes documents from now.
      templateOf: paidDocumentsTemplateOf(input, paid),
      // Its ask names the document it would send by its file's name and size.
      ...(paid.savedFileOf !== undefined ? { documentOf: paid.savedFileOf } : {}),
      // Step 3c — the sweep: each paid order not yet begun, and the case its payment opens.
      paidOrders: ({ limit, offset }) => paid.orders.listOrders({ phase: 'paid', limit, offset }),
      ...(paidDocuments !== undefined ? { openCase: (order) => paidDocuments.orderPaid(order) } : {}),
      // Ruling 33 — Stripe's disputes since its last read, each told to the case of the order its payment paid.
      ...(paid.disputes !== undefined ? { disputes: paid.disputes } : {}),
      orderOfPayment: (payment_id) => paid.orders.getOrderByPayment('stripe', payment_id),
      ownerTimeZone,
      log,
    });
  if (orderWork !== undefined) {
    paid!.block!.registerAskHandler(AI_AUTOMATION_ORDER_ASK_KIND, (payload, given) => orderWork.answer(payload, given.option));
  }
  const stopPaidOrders = paidDocuments === undefined ? undefined : paid!.orders.onPaid((order) => {
    void paidDocuments.orderPaid(order).then(async (outcome) => {
      if (outcome.outcome !== 'not_handled') await orderWork?.work(outcome.case_id);
    }).catch((error: unknown) => {
      log('a paid order\'s case was not opened', { order_key: order.order_key, error: error instanceof Error ? error.message : String(error) });
    });
  });
  const stopOrderChanges = orderWork === undefined ? undefined : paid!.orders.onChanged((order) => {
    void orderWork.orderChanged(order).catch((error: unknown) => {
      log('an order\'s case did not follow it', { order_key: order.order_key, error: error instanceof Error ? error.message : String(error) });
    });
  });
  // D-410 part 5d, step 3c — the sweep: soon after boot, then every few minutes, one at a time.
  const stopSweeps = orderWork === undefined ? undefined : startAiAutomationOrderSweeps(orderWork, { log });
  // D-410 slices 12b and 12e — a book's change follows at once what waits for the owner's yes; the sweep has it all the same.
  const unfollowed = (what: string) => (error: unknown): void => {
    log('what waits for the owner was not held against its book', { what, error: error instanceof Error ? error.message : String(error) });
  };
  // D-410 slice 12b — the reminders' asks answered, and the invoices swept: soon after boot, then every few minutes.
  if (invoiceReminders !== undefined) {
    reminding!.block.registerAskHandler(AI_AUTOMATION_INVOICE_ASK_KIND, (payload, given) => invoiceReminders.answer(payload, given.option));
  }
  const stopInvoiceSweeps = invoiceReminders === undefined ? undefined : startAiAutomationInvoiceSweeps(invoiceReminders, { log });
  const stopInvoiceChanges = invoiceReminders === undefined || reminding!.changes === undefined ? undefined
    : followBook(reminding!.changes, invoiceReminders.followWaiting, unfollowed('invoice'));
  // D-410 slice 12c — the errands' asks answered, and the commitments swept: soon after boot, then every few minutes.
  if (errands !== undefined) {
    minding!.block.registerAskHandler(AI_AUTOMATION_ERRAND_ASK_KIND, (payload, given) => errands.answer(payload, given.option));
  }
  const stopErrandSweeps = errands === undefined ? undefined : startAiAutomationErrandSweeps(errands, { log });
  // D-410 slice 12e, its third part — the contractor's email and the day told to the tenant, answered.
  if (tenantContractors !== undefined) {
    tenantAsks!.registerAskHandler(AI_AUTOMATION_TENANT_REQUEST_ASK_KIND, (payload, given) => tenantContractors.answer(payload, given.option));
  }
  // D-410 slice 12e, its fourth part — rent's reminders answered, and the live contracts swept: soon after boot, then
  // every few minutes.
  if (rentReminders !== undefined) {
    tenantAsks!.registerAskHandler(AI_AUTOMATION_RENT_ASK_KIND, (payload, given) => rentReminders.answer(payload, given.option));
  }
  const stopRentSweeps = rentReminders === undefined ? undefined : startAiAutomationRentSweeps(rentReminders, { log });
  const stopRentChanges = rentReminders === undefined || input.tenantRequests?.changes === undefined ? undefined
    : followBook(input.tenantRequests.changes, rentReminders.followWaiting, unfollowed('rent'));
  // D-410 slice 12d, its second part — a store's orders: each store an automation works read by a sweep, soon after
  // boot, then every few minutes, one at a time. It runs no model, so none is read or waited for.
  const following = input.storeOrders;
  const storeOrders = following === undefined ? undefined : createAiAutomationStoreOrders({
    store, dishes: () => input.dishes.list(),
    worksOf: (recipe_id) => recipeAiAutomationWorks(input.recipes.get(recipe_id)),
    defaultConnection: following.defaultConnection, reads: following.reads,
    ...(following.connectionSlot !== undefined ? { connectionSlot: following.connectionSlot } : {}),
    ...(following.isSetUp !== undefined ? { isSetUp: following.isSetUp } : {}),
    isPaused: () => isAiPaused(db, Date.now()) || (app.serverState?.isPaused() ?? false),
    // Its place is the automation's own page: an order's case has no Chat.
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message }) => sendAiAutomationNotice(noticeDeps, { message, place: aiAutomationPageLink(dish_id), target: case_id }),
    } : {}),
    ownerTimeZone, log,
  });
  const stopStoreOrderSweeps = storeOrders === undefined ? undefined : startAiAutomationStoreOrderSweeps(storeOrders, { log });
  // D-410 slice 12g, its second part — the comments on the owner's YouTube channel: each channel an automation works read
  // by a sweep, soon after boot, then every few minutes, one at a time. It runs no model.
  const reading = input.comments;
  // …its second step — what waits in its comment cases, worked after each read: each comment rated as an email is, its
  // case moved, and a case that becomes Critical told to the owner on the automation's page. Its third step — and a case
  // a comment moved on worked by its turn, in the case's own Chat, made the first time: a Chat the case keeps under its
  // own key, its title the owner's words and nobody's name (ruling 35).
  const commentWork = reading === undefined ? undefined : createAiAutomationCommentWork({
    store, readKnowledge, call: ratingCall,
    ...(noticeDeps !== undefined ? {
      notice: ({ dish_id, case_id, message, chat_session_id }) => sendAiAutomationNotice(noticeDeps, { message,
        place: chat_session_id === undefined ? aiAutomationPageLink(dish_id) : aiAutomationCaseLink(chat_session_id), target: case_id }),
    } : {}),
    leftOpen: (case_id) => commentsLeftOpen(service.commentCase, case_id),
    caseChat: async (held, title) => {
      const chat = app.chatDeps;
      if (chat === undefined) return null;
      // A case's Chat, once kept, is its own: deleting it deletes the case.
      if (held.chat_session_id !== null) {
        return { chat_session_id: held.chat_session_id, title: chat.store.getSession(held.chat_session_id)?.title ?? title };
      }
      const session_id = `ai-automation-comment-${randomUUID()}`;
      chat.store.createSession({ id: session_id, title, now: Date.now() });
      store.attachChat(held.case_id, session_id);
      // Kept by another pass first: its Chat, and this one stands empty.
      const kept = store.caseById(held.case_id)?.chat_session_id ?? null;
      return kept === null ? null : { chat_session_id: kept, title: chat.store.getSession(kept)?.title ?? title };
    },
    startTurn: (args) => {
      const chat = app.chatDeps;
      if (chat === undefined) return Promise.reject(new Error('This server runs no chat.'));
      return startAiAutomationCommentTurn(chat, args);
    },
    ownerAnswered: (case_id) => service.commentOwnerAnswered(case_id),
    log,
  });
  const discord = !reading?.discord || !commentWork ? undefined : createDiscordComments({
    ...reading.discord, store, dishes: () => input.dishes.list(), work: commentWork.work,
    worksOf: (recipe_id) => recipeAiAutomationWorks(input.recipes.get(recipe_id)),
    ...(reading.isSetUp !== undefined ? { isSetUp: reading.isSetUp } : {}),
    isPaused: () => isAiPaused(db, Date.now()) || (app.serverState?.isPaused() ?? false),
    log,
  });
  const youtube = reading === undefined ? undefined : createAiAutomationComments({
    store, dishes: () => input.dishes.list(),
    worksOf: (recipe_id) => recipeAiAutomationWorks(input.recipes.get(recipe_id)),
    defaultConnection: reading.defaultConnection, reads: reading.reads,
    ...(reading.connectionSlot !== undefined ? { connectionSlot: reading.connectionSlot } : {}),
    ...(reading.isSetUp !== undefined ? { isSetUp: reading.isSetUp } : {}),
    isPaused: () => isAiPaused(db, Date.now()) || (app.serverState?.isPaused() ?? false),
    ...(commentWork !== undefined ? { work: commentWork.work } : {}),
    log,
  });
  const comments: AiAutomationComments | undefined = !youtube || !discord ? youtube : {
    channelFor: (dish_id) => {
      const dish = input.dishes.get(dish_id);
      return dish && recipeAiAutomationWorks(input.recipes.get(dish.recipe_id)) === 'discord'
        ? discord.channelFor(dish_id) : youtube.channelFor(dish_id);
    },
    sweep: async () => { await youtube.sweep(); await discord.sweep(); },
  };
  const stopCommentSweeps = comments === undefined ? undefined : startAiAutomationCommentSweeps(comments, { log });
  // D-410 slice 12a — the watches given to it, opened as its outreach cases: soon after boot, then every few minutes.
  let outreachTimer: ReturnType<typeof setTimeout> | undefined;
  let outreachStopped = false;
  const sweepOutreach = (): void => {
    void service.followWatches()
      .catch((error: unknown) => log('ai automation outreach sweep failed', { error: error instanceof Error ? error.name : 'error' }))
      .finally(() => {
        if (outreachStopped) return;
        outreachTimer = setTimeout(sweepOutreach, AI_AUTOMATION_OUTREACH_SWEEP_EVERY_MS);
        outreachTimer.unref?.();
      });
  };
  if (input.mailFollowUps !== undefined) {
    outreachTimer = setTimeout(sweepOutreach, AI_AUTOMATION_OUTREACH_SWEEP_FIRST_MS);
    outreachTimer.unref?.();
  }
  service.kick();
  return {
    service,
    watches: {
      followerOf: (mailbox_slug: string) => {
        const dish = service.followerOf(mailbox_slug);
        return dish === undefined ? undefined : { name: automationName(dish.dish_id) ?? 'AI automation' };
      },
      sentByAutomation: (reconciliation_id: string | undefined) => service.sentByAutomation(reconciliation_id),
    },
    ...(paidDocuments !== undefined ? { paidDocuments } : {}),
    ...(orderWork !== undefined ? { orderWork } : {}),
    ...(invoiceReminders !== undefined ? { invoiceReminders } : {}),
    ...(errands !== undefined ? { errands } : {}),
    ...(storeOrders !== undefined ? { storeOrders } : {}),
    ...(comments !== undefined ? { comments } : {}),
    ...(tenantContractors !== undefined ? { tenantContractors } : {}),
    ...(rentReminders !== undefined ? { rentReminders } : {}),
    dispose: async () => {
      unsubscribe();
      stopAlerts?.();
      stopLeadRuns?.();
      stopBookingRuns?.();
      stopCommentRuns?.();
      stopPaidOrders?.();
      stopOrderChanges?.();
      stopSweeps?.();
      stopInvoiceSweeps?.();
      stopInvoiceChanges?.();
      stopErrandSweeps?.();
      stopStoreOrderSweeps?.();
      stopRentSweeps?.();
      stopRentChanges?.();
      stopCommentSweeps?.();
      // D-410 slice 12e, its third part — a send held when the owner said yes is looked at again no more.
      tenantContractors?.dispose();
      outreachStopped = true;
      if (outreachTimer !== undefined) clearTimeout(outreachTimer);
      service.stop();
      await Promise.all([...keepingReplies, ...deliveringAlerts]);
      await service.settled();
    },
  };
};
