/** D-410 slice 3 — the AI automation on a dish: its step hands each message to its case, its own pass rates it, and the
 *  host starts the case's turn under the source it fills from the dish (ruling 10, §1, §2, §7, §15.1, §15.4).
 *
 *  - `hand` — `core.mail.hand-to-ai-automation`, the recipe's step. The dish is the one whose trigger started the run; a dish
 *    the owner has not switched over hands nothing (ruling 15). The thread's claim is taken here, or found taken.
 *  - `threadHolder` — the claim every path that works a thread checks (§7, §15.4): the dispatcher, D-408's reply
 *    preparation and watch alerts, and the email door's reply drafts.
 *  - the worker — rates each handed message in the automation's own pass, works out the floors from facts the
 *    message cannot fake, and queues the turn in the case's Chat (D-408's thread Chat). An unrated message is retried,
 *    then goes on at Critical; one notice per automation says how many could not be rated (§2).
 *  - `onMailStored` — the first reply in one of an automation's cases ends the new-sender floor's fact: every open
 *    case of that sender falls back to the highest the AI rated and any floor still holding (§2, ruling 11).
 *
 *  Slice 4a — the support playbook (§7.1, §7.2). Each rated message steps its case (`stepSupportCase`) on what the pass
 *  read from that message: the AI's reading alone may surface it, raise it and hand it over, and only the playbook's
 *  conditions close it. A message in a case that stays open gets its turn; a closed case's turn does not start. A case
 *  waiting on its customer has a timer, which this worker runs: a reminder turn after 2 days, a close after 7. The
 *  owner's own reply in the thread withdraws what waits in the case, without taking it over (ruling 15). The
 *  automation's own pause holds its messages and its timers, each until the pause ends (§15.3). A surfaced case, and a
 *  case that becomes Critical, each send the owner one notice linking to its Chat (§7.1, §8).
 *
 *  Slice 4a, part 1's fourth step — the case's reply (`case.reply`, §3.3, §7; ruling 11). Before the gate,
 *  `prepareCall` fills in what the case fixes (the email it answers, the turn's attached one, and its From as the
 *  recipient), works out from Recued's own facts whether it is a Reply or a Send, and refuses an email that has its
 *  answer or an ask already waiting for it, before anything is asked. `sendReply` runs it once its cell or the owner
 *  lets it: it reads the case and the email again, sends from the case's mailbox in the email's thread with one
 *  reconciliation id per answer, marks the email answered, steps the case (`reply_sent`) and ends the new-sender floor.
 *  Its copy landing back in the mailbox is the automation's own, never the owner answering.
 *
 *  Slice 4a, part 1's sixth step — taking a case over and handing it back (ruling 15, §7). `takeOver` withdraws what
 *  waits in the case at once (its messages, and its asks from Approvals and every channel they reached), keeps each
 *  withdrawn reply in the case's Chat as a draft (`keepDraft`), and its timers stop with the step. A case the owner
 *  holds only drafts: its turn is told so, its reply is kept as a draft and never sent (`prepareCall`, `sendReply`), and
 *  the gates refuse anything more than a look (`caseHeld`, read where a pause is). `handBack` works the customer's
 *  newest unanswered message as a new one; nothing withdrawn comes back on its own. `caseView` is the case as its owner
 *  reads it. */
import {
  // D-410 slice 6 — the case's lookup of its sender's own records, checked against the turn's reach (§6).
  AI_AUTOMATION_LOOKUP_TOOL,
  AI_AUTOMATION_FREE_TIMES_TOOL,
  AI_AUTOMATION_FREE_TIMES_WORDS,
  aiAutomationTurnBookingOf,
  AI_AUTOMATION_BOOK_TOOL,
  AI_AUTOMATION_BOOK_WORDS,
  AI_AUTOMATION_BOOKING_TYPE_READS,
  AI_AUTOMATION_BOOKING_TYPES_WORDS,
  aiAutomationBookingTypesOf,
  aiAutomationBookingNoticeMs,
  valueAtPath,
  type AiAutomationBookingTypes,
  type AiAutomationBookingChoicesRequest,
  bookingDayAllowed, bookingDays, bookingHourAllowed, type BookingFreeTimeReader,
  BOOKING_APP_NAMES,
  aiAutomationBookingTerms,
  bookingInstant,
  bookingLocalDay,
  bookingTimeWords,
  AI_AUTOMATION_LOOKUP_WORDS,
  aiAutomationLookupNamed,
  aiAutomationTurnReachOf,
  AI_AUTOMATION_REPLY_BODY_MAX_CHARS,
  aiAutomationReplyWithQuote,
  aiAutomationMoneyHundredths,
  aiAutomationMoneyWords,
  aiAutomationPriceTakesAgreedTotal,
  aiAutomationPriceTryHolds,
  isAiAutomationMoney,
  AI_AUTOMATION_REPLY_TOOL,
  AI_AUTOMATION_CASE_VIEW_ACTIONS,
  AI_AUTOMATION_WAITING_LIST_MAX,
  AI_AUTOMATION_LOG_PAGE,
  // D-410 slice 4b — an automation's What it does (§17.3), and its line on the Set up page.
  AI_AUTOMATION_WHAT_CALLS_READ,
  aiAutomationSetupLine,
  aiAutomationWhatItDoes, aiAutomationCommentsWhatItDoes, type AiAutomationCommentChannel,
  // D-410 part 5d, step 4d — a paid-documents automation's What it does, and whom it shares its orders with.
  aiAutomationPaidDocumentsWhatItDoes,
  // D-410 slice 12d — a store-orders automation's What it does.
  aiAutomationStoreOrdersWhatItDoes,
  paidDocumentClaimShared,
  type AiAutomationPaidDocumentsOffer,
  type AiAutomationWorks,
  type PaidDocumentAutomation,
  type SellerOffer,
  RpcError, type AiAutomationSetup,
  type AiAutomationSetupLine,
  GRID_PRESET_NAMES,
  parseDishAiAutomation,
  aiAutomationReplyKind,
  aiAutomationSendRule,
  aiAutomationAiLine,
  aiAutomationReplyWithAiLine,
  aiAutomationLimits,
  aiAutomationPastLimit,
  AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS,
  type AiAutomationMailReads,
  type AiAutomationReplyTo,
  aiAutomationReplySettles,
  aiAutomationReplySettlesEmail,
  aiAutomationReplyTerms,
  aiAutomationAddressOf,
  aiAutomationDomainOf,
  aiAutomationListHas,
  aiAutomationCanBeSales,
  aiAutomationPlaybookPickOf,
  aiAutomationSalesRequired,
  isAiAutomationPlaybookId,
  AI_AUTOMATION_PLAYBOOK_VARIABLES,
  SALES_VARIABLES,
  PER_CASE_BOOKING_VARIABLES,
  aiAutomationOf,
  aiAutomationRecordKinds,
  aiAutomationTurnSource,
  higherIncidentRank,
  incidentFloors,
  incidentRankOf,
  isAiAutomationTurnSource,
  isGovernmentDomain,
  lookalikeDomainOf,
  raisedIncidentRank,
  SUPPORT_DRAFT_VARIABLES,
  SUPPORT_VARIABLES,
  switchedOverAiAutomation,
  type AiAutomationCaseAction,
  type AiAutomationCaseRef,
  type AiAutomationCaseView,
  type AiAutomationCaseWaiting,
  type AiAutomationWaitingItem,
  type AiAutomationWaitingList,
  type AiAutomationLogEntry,
  type AiAutomationLogPage,
  type AutomationCasesRequest, type AutomationCasesPage, type AutomationHistoryRequest, type AutomationHistoryPage,
  type AiAutomationLogRequest,
  type AiAutomationDraftReading,
  type AiAutomationFloor,
  type AiAutomationLookalike,
  type KnownSenderDomain,
  type AiAutomationHandBackResult,
  type AiAutomationNoCause,
  type AiAutomationPlaybookId,
  type AiAutomationPlaybookPick,
  type AiAutomationAskRow,
  type AiAutomationPreparedCall,
  type AiAutomationReplyKind,
  type AiAutomationSenderCheck,
  type AiAutomationTakeOverResult,
  // D-410 slice 12e, its fifth part — the owner's Done on a tenant's request, and what its setting offers.
  type AiAutomationTenantRequestDoneResult, type AiAutomationTenantRequestsOffers,
  type AiAutomationTurnSource,
  type AiAutomationPresetCounts,
  type AiAutomationWhatFacts,
  type AiAutomationWhatItDoes,
  type AiAutomationWhatOther,
  type AiAutomationRecordStarts,
  type AiAutomationRecordStartsPreview,
  type AiAutomationRecordStartsPreviewRequest,
  type GridPresetName,
  type ChatDispatchResult,
  type AiAutomationCaseEvent,
  type ChatModelSourceId,
  type ChatPlanWithdrawal,
  type ChatSessionAiAutomation,
  type ChatSessionAiCase,
  type DishAiAutomation,
  type ExecutionSource,
  type GridDecision,
  type IncidentRank,
  type MailSendClaimStatus,
  type WorkEntityKind,
  readUnseenLetters,
} from '@recued/contracts';
// D-410 part 5e — the price checkpoint (§3.9).
import {
  type AiAutomationCasePrice, type AiAutomationPrice, type AiAutomationPriceHolds, type AiAutomationPriceInputs,
  type AiAutomationPriceSet, type AiAutomationPriceSetRequest, type AiAutomationPriceSource, type AiAutomationPriceSourceDraft, type AiAutomationPriceTry,
  type AiAutomationPriceTryAgreed, type AiAutomationPriceTryRequest,
} from '@recued/contracts';
import type { AiAutomationPriceAgreed, AiAutomationPrices } from './price-source.js';
// D-410 slice 10, part 2 — Notify first's items (§4.1, §15.5).
import { gridCells, incidentRankWords } from '@recued/contracts';
// D-410 slice 10, part 4 — Auto switched on: its review, its switch and Turn off Auto.
import {
  aiAutomationAutoColumns, aiAutomationAutoOn,
  type AiAutomationAuto, type AiAutomationAutoOffWhy, type AiAutomationAutoRehearsal, type AiAutomationAutoReview,
  type AiAutomationAutoSwitchOnRequest, type AiAutomationAutoTurnedOff,
} from '@recued/contracts';
// …and what its limits follow, for its settings.
import type { AiAutomationLimitsHistory } from '@recued/contracts';
// …and the messages its Notify first cells wait for (step 4c-2b).
import type { AiAutomationDayMessage, AiAutomationDayMessages, AiAutomationDayMessageTiming } from '@recued/contracts';
// …and which of them its What it does reads (step 4c-3).
import { aiAutomationDayMessagesUsed, aiAutomationNotifyFirstCells } from '@recued/contracts';
// D-410 slice 10 — the digest.
import { AI_AUTOMATION_DIGEST_SPAN_MS, type AiAutomationDigestEntry, type AiAutomationDigestSpan } from '@recued/contracts';
// D-410 slice 12a — outreach: the follow-ups of the owner's watched messages (ruling 29), held back by the stop list.
import { ERRAND_VARIABLES, GETTING_PAID_VARIABLES, OUTREACH_TIMING, OUTREACH_VARIABLES, RENT_VARIABLES, aiAutomationRentCurrencyOf, stopListRefusalOf, type ContactStopListEntry } from '@recued/contracts';
// D-410 slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from, for its setting.
import type { AiAutomationReminderMailboxes } from '@recued/contracts';
// D-410 slice 12e, its second part — a tenant's request (ruling 32): its pass reads the repair, and its turn the tenancy.
import {
  TENANT_REQUEST_VARIABLES, tenantRepairMissing, tenantRepairReadingsKept, type AiAutomationCaseLife,
  type AiAutomationTenantRequestsSetting,
  type TenantRequestCaseLife,
} from '@recued/contracts';
import type { AiAutomationTenancies, AiAutomationTenancy } from './tenant-requests.js';
import { hiringLines, hiringProcedure, type HiringCall, type createCandidateLookup } from './hiring.js';
// D-410 slice 12e, its third part — the contractor asked, and their answer read by a pass of its own (ruling 34). Its
// ninth part — a new email of theirs read against the repair too.
import { contractorAddressConflict } from './contractor-address.js';
import { CONTRACTOR_NEW_EMAIL_VARIABLES, CONTRACTOR_REPLY_VARIABLES, aiAutomationContractorRepairRead } from '@recued/contracts';
import type { AiAutomationTenantContractors } from './tenant-contractors.js';
import { createHash } from 'node:crypto';
import type { NotificationBlock } from '@recued/notification';
import {
  createAiAutomationNotifyFirst, NOTIFY_FIRST_AFTER_MESSAGE_MS, NOTIFY_FIRST_HANDED_OVER, NOTIFY_FIRST_WROTE_AGAIN,
  notifyFirstMessageItems,
  type AiAutomationNotifyHolds, type AiAutomationNotifyRecheck,
} from './notify-first.js';
import { notifyFirstDeadlineOf } from './notify-first-deadline.js';
import type { NotifyFirstTiming } from '@recued/contracts';
// D-410 slice 7 — learning per automation (ruling 24).
import {
  aiAutomationLearnAtoms, aiAutomationLearnKeyHash, type ActionRank, type GridLearning, type OpTermId,
  // D-410 slice 11 — a placeholder left in a reply.
  aiAutomationPlaceholdersIn,
} from '@recued/contracts';
// D-410 slice 7, part 2 — the owner's notes, read by the case's turn, and a reply's answer (ruling 26).
import {
  AI_AUTOMATION_NOTES_TOOL, AI_AUTOMATION_NOTES_WORDS, aiAutomationAnswerAtom, aiAutomationNotesNamed, aiAutomationReachLimited,
} from '@recued/contracts';
// D-410 slice 9 — its gaps by the asks its log says each caused (§17.3).
import { isAiAutomationPromiseKind, type AiAutomationPromiseKind, type AiAutomationUnstatedAsks } from '@recued/contracts';
// D-410 slice 9, part 3 — what it knows and reads, for its settings.
import {
  AI_AUTOMATION_LOOKUP_OWNER_WORDS, AI_AUTOMATION_NOTE_CHOICES_MAX, SENDER_LOOKUPS, type AiAutomationKnowledgeRead,
  type AiAutomationNoteChoice,
} from '@recued/contracts';
// D-410 slice 7, part 3 — its rules, on its page and on Contracts, and End rule.
import {
  aiAutomationLearnedWhat, aiAutomationLearnedWhere, type AiAutomationLearnedEnd, type AiAutomationLearnedEndRequest,
  type AiAutomationLearnedList, type AiAutomationLearnedRequest, type AiAutomationLearnedRule,
} from '@recued/contracts';
import { containsPotentialPiiAliasLiteral } from '@recued/transforms';
import type { RoundMember } from '../chat-gather.js';
import { mailThreadLinkKey } from '../storage/mail-work-store.js';
import type { MailFactAiEmail } from '../mail-facts/ai-pass.js';
import type { MailSendInput, MailSendResult } from '../collections/mail/mail-collection.js';
import { mailChatAnswerReferences, mailChatAnswerSubject } from '../mail-chat-door/answers.js';
import { aiAutomationReplyReconciliationId, isAiAutomationReplyReconciliationId, type AiAutomationRun } from './case-reply.js';
import {
  aiAutomationSenderKey, type AiAutomationAction, type AiAutomationActionOutcome, type AiAutomationCase, type AiAutomationMessage,
  type AiAutomationNotifyItem, type AiAutomationStore, type AiAutomationVariables, type AiAutomationContractorReply,
} from './ai-automation-store.js';
// D-410 part 5c, step 3b — Make a booking through the grid.
// D-410 slice 12g, its second part, its third step — a comment's case's own tools (ruling 35).
import { AI_AUTOMATION_COMMENT_REPLY_TOOL, AI_AUTOMATION_COMMENT_TOOL } from '@recued/contracts';
// D-410 slice 12e, its sixth part — the tenant's notice of a visit's day, as a case's log names it.
import { AI_AUTOMATION_TENANT_VISIT, aiAutomationTenantVisitDayOf, aiAutomationTenantVisitSettles } from '@recued/contracts';
import { mayResumeCommentReply, prepareCaseCommentRead, prepareCaseCommentReply, type CaseCommentCaseDeps } from './case-comment.js';
import { createCaseOffers } from './case-offers.js';
import { createLiveCases } from './live-cases.js';
import { caseBookingRunSettled, prepareCaseBooking, type CaseBookingCaseDeps } from './case-book.js';
import {
  aiAutomationNotesWithLimit, buildAiAutomationRatingInput, parseAiAutomationRating, type AiAutomationKnowledgeNote,
  type AiAutomationRating, type AiAutomationVariableSpec,
} from './rating.js';
import {
  aiAutomationAgreedTotalOf, aiAutomationDraftMisread, aiAutomationDraftPriced, aiAutomationPriceHeld,
  aiAutomationPriceHeldLost, aiAutomationPriceNote, aiAutomationTenantNote,
  buildAiAutomationDraftFiguresInput, buildAiAutomationDraftReadingInput, parseAiAutomationDraftFigures,
  parseAiAutomationDraftReading, type AiAutomationPriceHeld,
} from './draft-reading.js';
import {
  AI_AUTOMATION_REPLY_WORDS, aiAutomationErrandCancelMessage, aiAutomationErrandHowToMessage, aiAutomationFollowUpMessage,
  aiAutomationPriceChangedWords,
  aiAutomationReminderMessage, aiAutomationTurnMessage, aiAutomationTurnMessageWithEarlier, type AiAutomationTurnPrice,
  type AiAutomationTurnTenant,
} from './turn-text.js';
// D-410 slice 12c, its third part's second half — Cancel it's turn, from the email its case holds.
import { aiAutomationNoPersonAddress, isAiAutomationErrandCaseKey } from '@recued/contracts';
// D-410 slice 12d, what the owner sees, its third step — the store a store-orders automation follows.
import type { StoreOrderStoreDecision } from './store-orders.js';

export type AiAutomationHandOutcome = 'handed' | 'stood_down' | 'not_handled';

/** Why a message was not handed: another automation works its thread, or this one would not work it. */
export type AiAutomationHandReason =
  | 'thread_held' | 'not_from_trigger' | 'not_switched_over' | 'wrong_inbox' | 'before_start' | 'model_unset' | 'mail_gone'
  | 'no_sender' | 'own_mail' | 'blocked_sender' | 'automatic_mail'
  // D-419 — an answer to an email that one of the owner's goals sent, or the report that it did not arrive.
  | 'goal_mail'
  // D-410 slice 12e, its sixth part — a contractor's new email, when Recued asked them about two or more open repairs.
  | 'contractor_unplaced';

export interface AiAutomationHandResult {
  readonly handed: boolean;
  readonly outcome: AiAutomationHandOutcome;
  readonly case_id: string | null;
  readonly reason: AiAutomationHandReason | null;
  /** What became of the message, in the owner's words: its run's summary shows them (the Reply Desk's recipe). */
  readonly words: string;
}

/** The words for each reason, one per reason so none goes unsaid, and for a message handed. */
const HAND_WORDS: Readonly<Record<AiAutomationHandReason, string>> = {
  thread_held: 'Left alone: another AI automation works this conversation.',
  not_from_trigger: 'Not handed: this run was not started by a new email.',
  not_switched_over: "Not handed: this automation keeps today's rules until it is switched over.",
  before_start: 'This email predates the draft-only rule or its arrival time could not be checked.',
  wrong_inbox: 'This email is outside the inbox you chose.',
  model_unset: "Not handed: choose where this automation's AI runs, and the next email goes to it.",
  mail_gone: 'Not handed: the email is no longer in the mailbox.',
  no_sender: 'Left alone: the email names no sender.',
  own_mail: 'Left alone: it is from one of your own addresses.',
  blocked_sender: "Left alone: its sender is on this automation's blocked list.",
  automatic_mail: 'Left alone: it was sent automatically.',
  goal_mail: 'Left alone: it came back to an email one of your goals sent, and that goal handles it.',
  contractor_unplaced: 'Left alone: its sender is a contractor Recued asked about more than one of your repairs, so it cannot'
    + ' tell which this is about. You were told of it.',
};
const HANDED_WORDS = 'Handed to its case. The AI works it there.';

/** D-410 slice 4b — the new mail a dish's triggers take (§17.3): whether the dish is switched on; how many of its
 *  triggers take new mail, and how many of those are on; whether those take every mailbox (a mailbox connected later
 *  too), and the mailboxes connected now that they take, by address; and whether a filter on one lets only some of its
 *  mail through. */
export interface AiAutomationMailTaken {
  readonly dish_on: boolean;
  readonly triggers: number;
  readonly triggers_on: number;
  readonly all: boolean;
  readonly mailboxes: readonly string[];
  readonly filtered: boolean;
}

/** D-410 slice 4b — what an automation's What it does reads, each piece where it is set (§17.3). A reader that throws
 *  could not read its piece, and the page says so on that piece's line. */
export interface AiAutomationWhatReaders {
  /** The new mail a dish's triggers take. */
  readonly mailOf: (dish_id: string) => AiAutomationMailTaken;
  /** D-410 ruling 28 — every mailbox read over IMAP whose server's check the owner has not pinned, by address as
   *  `mailOf` names it. Absent: not read. */
  readonly unpinnedMailboxes?: () => readonly string[];
  /** Every dish, for the other automations that work its mail. */
  readonly dishes: () => readonly AiAutomationDish[];
  /** How many of these notes there are now (the rest are deleted). Throws when Recued cannot read its notes, as while
   *  it is locked: a note it cannot read is never counted as deleted. */
  readonly notesFound: (memory_ids: readonly string[]) => Promise<number>;
  /** Whether a lookup's op is installed, as the lookup itself checks it before it reads. */
  readonly lookupInstalled: (op_id: string) => boolean;
  /** The app a data op reads, by the name the owner knows it by. */
  readonly appOf: (op_id: string) => string;
  /** Whether a model source is set up now, as a run would find it. */
  readonly modelSetUp: (source: ChatModelSourceId) => boolean;
  /** The channels an ask reaches now (`NotificationChannelName`s), by the rule the asks' own fan-out applies. */
  readonly askChannels: () => Promise<readonly string[]>;
  /** Pause AI's end (null: not set), and the server's pause. */
  readonly pauses: () => { readonly ai_until: number | null; readonly server: boolean };
  /** D-410 ruling 17 — the owner's recipes an automation's records can start, given the kinds of record it may make
   *  (`recordStartsOf`, §6.1). */
  readonly recordStarts: (automation_id: string, kinds: readonly WorkEntityKind[]) => Promise<AiAutomationRecordStarts>;
  /** The owner's IANA zone. */
  readonly timeZone?: () => string;
  /** D-410 part 5d, step 4d — a paid-documents automation's own pieces. Absent: every automation's page is an email
   *  automation's. */
  readonly paidDocuments?: AiAutomationPaidDocumentsWhatReaders;
  /** D-410 slice 12d, what the owner sees, its third step — a store-orders automation's own pieces. Absent: no page is a
   *  store-orders automation's. */
  readonly storeOrders?: AiAutomationStoreOrdersWhatReaders;
  readonly comments?: {
    readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
    readonly channelFor: (dish_id: string) => AiAutomationCommentChannel;
    readonly displayName: (connection: string) => string | undefined;
  };
}

/** D-410 part 5d, step 4d — what a paid-documents automation's What it does reads, each piece where it is set. A reader
 *  that throws could not read its piece, and the page says so on that piece's line. */
export interface AiAutomationPaidDocumentsWhatReaders {
  /** What a recipe's automation works, as it declares it. */
  readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
  /** The paid-documents automations switched over, as the server routes each paid order to them
   *  (`paidDocumentAutomationsOf`). */
  readonly automations: () => readonly PaidDocumentAutomation[];
  /** An offer, by its id, as the seller lists it now; null when none has it. */
  readonly offer: (offer_id: string) => Pick<SellerOffer, 'kind' | 'display_name' | 'state'> | null;
  /** How the dish makes each document: its `generation_mode`, as a run of it reads its settings. */
  readonly modeOf: (dish_id: string) => 'static' | 'ai';
  /** D-410 ruling 33 — whether Stripe's disputes are read here (`StripeDisputeReads.state`). Absent: not said. */
  readonly disputes?: () => 'read' | 'not_installed' | 'outdated' | 'no_connection';
}

/** D-410 slice 12d, what the owner sees, its third step — what a store-orders automation's page reads (ruling 31). */
export interface AiAutomationStoreOrdersWhatReaders {
  /** What a recipe's automation works, as it declares it. */
  readonly worksOf: (recipe_id: string) => AiAutomationWorks | undefined;
  /** The store it follows, as its sweep decides it (`AiAutomationStoreOrders.storeOf`). */
  readonly storeOf: (dish_id: string) => StoreOrderStoreDecision;
  /** A connection's name as Connections shows it; undefined when it has none of its own. */
  readonly displayName: (connection: string) => string | undefined;
}

/** The dish behind an automation, as the host reads it each time: its recipe and its settings. */
export interface AiAutomationDish {
  readonly created_at?: number;
  readonly dish_id: string;
  readonly recipe_id: string;
  readonly ai_automation?: unknown;
  /** The dish is switched on (D-319). `false`: it runs nothing, so it claims no thread, which every other rule would
   *  then stand down in. Absent: on. */
  readonly enabled?: boolean;
}

/** A stored email's fields the hand and the floors read. */
export interface AiAutomationMailRow {
  readonly received_at?: number;
  readonly from: string;
  readonly thread_id: string | null;
  /** Its stored sender check (`MAIL_SENDER_CHECK_FIELD`, read through `storedSenderCheck`). */
  readonly sender_check: AiAutomationSenderCheck;
  /** Automatic mail (an out-of-office, a bounce): never worked. */
  readonly automatic: boolean;
  /** D-410 slice 10 — how it reads (`reply-automation.ts`, as stored): a send nobody reviews answers only `unmarked`
   *  (§5). */
  readonly reads: AiAutomationMailReads;
  /** D-410 slice 10 — whom it asks its replies to go to, as stored (`reply_to_kind`): only `from` makes a Reply (§3.3). */
  readonly reply_to: AiAutomationReplyTo;
  /** The mailbox it landed in, bare. */
  readonly mailbox_address: string;
  /** Whom the owner sent it to (its To and Cc, bare), when they sent it. Absent for one that came in, whatever its sender
   *  line says, and for a draft. */
  readonly sent_to?: readonly string[];
  /** Slice 4a — what a reply in its thread needs: its subject, its Message-ID and its parent's (bare), and the
   *  reconciliation id it was sent with, when Recued sent it. */
  readonly subject?: string;
  readonly rfc_message_id?: string;
  readonly in_reply_to?: string;
  readonly reconciliation_id?: string;
  /** Slice 4a — whether its mailbox can send (D-127: IMAP with SMTP, Gmail's send scope, Microsoft's Mail.Send): a
   *  reply goes from it. Absent: not known, and the send decides. */
  readonly send_capable?: boolean;
}

/** D-410 slice 4a — one notice to the owner about a case: it was surfaced (§7.1), or it became Critical (§8). D-410
 *  part 5a — or it became a lead (§7.3): surfaced once, and not handed over, so the automation keeps answering. */
export interface AiAutomationCaseNotice {
  /** D-410 slice 12e, its second part — `repair`: a tenant's repair handed to the owner (ruling 32's "Tell the owner"),
   *  its case not handed over. */
  readonly kind: 'surfaced' | 'critical' | 'lead' | 'repair';
  readonly hiring?: true;
  readonly case_id: string;
  readonly chat_session_id: string;
  /** The case's Chat's title (the thread's). */
  readonly title: string;
  readonly rank: IncidentRank;
  /** Why, in the owner's words. */
  readonly because: string;
  /** What the automation's pass has read in the case, folded by arrival (a surfaced case shows them, §7.1). */
  readonly variables?: AiAutomationVariables;
  /** §8 — the email that surfaced the case, or made it a lead, also made it Critical: why, in the owner's words. That
   *  notice is the one the owner gets, so it says so (D-410 slice 11, driven live 2026-12-11: a forged email surfaced its
   *  case as one the notes do not cover, and its notice never said the email had failed its sender check). */
  readonly critical_because?: string;
  /** D-410 slice 12e, its seventh part — a surfaced case its step did not hand over: the automation keeps answering in it
   *  (`'answering'`: a tenant correcting their repair, or writing with its visit booked), or it closed (`'closed'`). Its
   *  notice does not say the case is the owner's now: it is not. Absent: it is theirs. */
  readonly not_handed_over?: 'answering' | 'closed';
  /** 2026-12-24 — its email came from the address of a tenant in Rental Book and could not be confirmed as theirs, so an
   *  automation that takes tenants' requests worked it as a stranger's: the tenant's name, and whether that is because
   *  the mailbox is read over IMAP and its server's check is not pinned. Absent: no tenant's address, or no such automation. */
  readonly unconfirmed_tenant?: { readonly name?: string; readonly unpinned?: true };
  /** D-410 slice 12e, its second part — a repair's notice: its tenant and their unit as Rental Book names them, read
   *  now, and the owner's contractors (ruling 32). Absent from any other notice. */
  readonly repair?: {
    readonly tenant?: string;
    readonly unit?: string;
    readonly setting?: AiAutomationTenantRequestsSetting;
    /** D-410 slice 12e, its third part — Recued asks the owner before it emails the contractor for a day, or why it did
     *  not offer to (ruling 34). Absent: no contractor with an email address is named for its kind. */
    readonly contractor_email?: 'asked' | { readonly not_offered: string };
  };
}

/** 2026-12-25 — an email an automation took and could not work on: its turn never began, so nobody answers it. */
export interface AiAutomationUnworkedEmail {
  readonly case_id: string;
  /** Its case's Chat, once it has one. */
  readonly chat_session_id?: string;
  readonly subject?: string;
}
/** Why a message settled with no turn that its owner is told of. Not here: what the owner did themselves (deleted the email,
 *  took the case over, switched the automation back), and a message that asks for nothing. */
const UNWORKED: ReadonlySet<string> = new Set(['start_failed', 'no_chat', 'not_worked']);

/** D-410 part 5b — a case that became a lead (§7.3), for its ask to the owner: Create the lead, or Not a lead. */
export interface AiAutomationLeadAsk {
  readonly case_id: string;
  readonly dish_id: string;
  readonly chat_session_id: string;
  /** The case's Chat's title (the thread's). */
  readonly title: string;
  readonly rank: IncidentRank;
  /** The lead's person: the case's sender, bare (§7.3: never someone a message names). */
  readonly sender: string;
  /** What the automation's pass has read in the case, folded by arrival: the lead's line is read from it. */
  readonly variables: AiAutomationVariables;
  /** The case is the owner's: handed over on this step, asking off the listed terms (`because`), or held already. */
  readonly handed_over?: 'now' | 'already';
  readonly because: string;
}

/** D-410 slice 12a — a watch the owner gave their mailbox's automation to follow up (ruling 29), as the automation reads
 *  it from D-408's store. */
export interface AiAutomationWatchGiven {
  readonly watch_id: string;
  /** The owner's own message the watch is on, and its thread. */
  readonly mail_ref: { readonly slug: string; readonly record_id: string };
  readonly thread_id: string | null;
  /** The one person it waits for: its Waiting for, or its only recipient. Absent: several, and none chosen. */
  readonly recipient?: string;
  /** When the owner's message went. */
  readonly sent_at: number;
  /** Where the watch stands for its follow-up: `waiting`, so it goes when due; `attention`, held while D-408 asks the
   *  owner to look at the conversation, or a draft of its own waits for them; `replied`, its person replied; `ended`,
   *  the owner cancelled it, took it back or wrote in the thread, or the message bounced. */
  readonly standing: 'waiting' | 'attention' | 'replied' | 'ended';
}

/** D-410 slice 12a — what following up the owner's watches reads (ruling 29). */
export interface AiAutomationOutreachDeps {
  /** The active watches given to an automation. */
  readonly watches: () => Promise<readonly AiAutomationWatchGiven[]>;
  /** One watch, whatever its state (its `standing` says whether its case follows it up still); null when there is none.
   *  Throws when it cannot be read: a watch not read is not one that ended. */
  readonly watchOf: (watch_id: string) => Promise<AiAutomationWatchGiven | null>;
  /** The mail automations, in a stable order: the first switched over with its follow-ups on, taking the watch's
   *  mailbox, follows a watch up. */
  readonly dishes: () => readonly AiAutomationDish[];
  /** Whether a dish's rules that are on take new mail in this mailbox. The automation following a watch up must: a thread
   *  its case holds is worked by its rules alone, so in a mailbox they do not take, the reply would never reach it. */
  readonly takesMailbox: (dish_id: string, mailbox_slug: string) => boolean;
}

export interface AiAutomationServiceDeps {
  readonly availableAt?: (desk:string,at:number)=>boolean;
  readonly suggestTemplate?: (request: import('@recued/contracts').TemplateRequest) => Promise<import('@recued/contracts').TemplateSuggestion>;
  readonly store: AiAutomationStore;
  /** The current enrollment of this inbox. An unknown enrollment stops a scoped automation. */
  readonly mailboxIncarnation?: (slug: string) => string | null;
  /** The dish a trigger belongs to (`trigger_id` → its dish). */
  readonly dishOfTrigger: (trigger_id: string) => AiAutomationDish | undefined;
  /** D-410 slice 4b — what an automation's What it does reads, each piece where it is set (§17.3). Absent: it is read
   *  for no automation. */
  readonly whatItDoes?: AiAutomationWhatReaders;
  /** D-410 slice 4b — each recipe that declares an AI automation, with its name, for the Set up page's lines (§17.3).
   *  Absent, the Set up page cannot list them, and says so. */
  readonly automationRecipes?: () => ReadonlyArray<{ readonly recipe_id: string; readonly name: string }>;
  /** D-410 slice 10 (§8) — what the gate did with each automation's calls, for its digest: those Recued's checks refused,
   *  by cause, and those that ran on the owner's word, by op. Deleted with the automation. Absent: the digest says
   *  neither. */
  readonly gateLedger?: Pick<import('../storage/automation-gate-ledger-store.js').AutomationGateLedgerStore, 'counts' | 'forget'>
    & { recentAlert?(id: string): import('@recued/contracts').AiAutomationRefusalAlert | undefined };
  /** …and an op in the owner's words for that line (`heldCallOpLabel`). Undefined, or absent: an action Recued could not
   *  name, never the op's id. */
  readonly opLabel?: (ingredient_id: string, operation_id: string) => string | undefined;
  /** D-410 ruling 17 — what a change would let each automation's records start, read before the change goes (§6.1;
   *  `recordStartsPreviewOf`). Absent: the preview says Recued cannot read it here. */
  readonly recordStartsPreview?: (
    method: AiAutomationRecordStartsPreviewRequest['method'],
    request: Readonly<Record<string, unknown>>,
  ) => Promise<AiAutomationRecordStartsPreview>;
  readonly dishById: (dish_id: string) => AiAutomationDish | undefined;
  /** D-410 slice 4b — the automation as its owner named it (its dish's name, or its recipe's), for a case's header.
   *  Absent, or undefined for a dish: the case is shown without it. */
  readonly automationName?: (dish_id: string) => string | undefined;
  /** D-410 slice 10 — a Chat's title as the owner knows it now: a case's name where the owner's day lists what waits in
   *  it (§17.1). Absent: not named. */
  readonly chatTitleOf?: (chat_session_id: string) => string | undefined;
  readonly readMail: (ref: { slug: string; record_id: string }) => AiAutomationMailRow | null;
  readonly readEmail: (ref: { slug: string; record_id: string }) => Promise<MailFactAiEmail | null>;
  /** The email this one answers, by its In-Reply-To, when its mailbox holds that one. Absent: none is looked for. */
  readonly mailAnswered?: (ref: { readonly slug: string; readonly record_id: string }) => { readonly slug: string; readonly record_id: string } | null;
  /** The emails of this one's thread that came or went after it, the newest first. Absent: none is known. */
  readonly mailSince?: (ref: { readonly slug: string; readonly record_id: string }) => ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  /** Every address of the owner's own mailboxes, bare: their mail is never a case. */
  readonly ownAddresses: () => ReadonlySet<string>;
  /** D-410 ruling 28 — whether an email, by its mailbox and its Message-ID as stored, is the owner's email that pinned
   *  the mailbox's checker: the owner's own, never a case. Absent ⇒ none is. */
  readonly isPinEmail?: (mailbox_address: string, rfc_message_id: string | undefined) => boolean;
  /** D-419 §5.4 — the owner's goals that Recued works on and that may write emails: whether there is one, and whether an
   *  email came back to one they sent, which that goal reads and answers. Absent ⇒ none. */
  readonly goalMail?: {
    readonly writes: () => boolean;
    readonly answers: (ref: { slug: string; record_id: string; received_at?: number }) => boolean;
  };
  /** The domains in the owner's contacts, for the lookalike floor (`lookalikeDomainOf`). */
  readonly knownDomains: () => Iterable<KnownSenderDomain>;
  /** Whether an address is the owner's own contact: they keep it, or they have written to it. Never because it wrote to
   *  them, which makes anyone a contact. */
  readonly isContact: (address: string) => boolean;
  readonly readKnowledge: (memory_ids: readonly string[]) => Promise<AiAutomationKnowledgeNote[]>;
  /** D-410 slice 9, part 3 (ruling 27) — the owner's own notes (each they wrote, never an agent's), with when each was
   *  written, for an automation's settings to offer. Throws when Recued cannot read its notes, so none is ever said to
   *  be gone for that. Absent: none is offered. */
  readonly noteCreateRequestIds?: boolean;
  readonly ownerNotes?: () => Promise<ReadonlyArray<{ readonly memory_id: string; readonly ts: number }>>;
  /** One call through the chat's privacy layer; throws when none could be made. */
  readonly call: (input: Record<string, unknown>, opts: { readonly timeout_ms: number }) => Promise<unknown>;
  /** D-410 §12f. The server searches, and the procedure call may select only a note or interview time. */
  readonly candidateLookup?: ReturnType<typeof createCandidateLookup>;
  readonly callHiring?: AiAutomationServiceDeps['call'];
  /** Slice 4a — one call through the chat's privacy layer for the pass over a reply's draft (§3.4, 8), on a copy of the
   *  case Chat's aliases (`session_id`): the draft comes back from the turn with its real values restored, and a value
   *  the turn's model was shown as an alias must go out as that alias again. Throws when no call could be made, as when
   *  that Chat has no aliases in this process. Absent: no draft is read, so every reply ranks 5 and asks every time. */
  readonly callDraft?: (
    input: Record<string, unknown>, opts: { readonly timeout_ms: number; readonly session_id: string },
  ) => Promise<unknown>;
  /** The thread's Chat (D-408): made when the thread has none. Null: the thread cannot be followed to a Chat. */
  readonly threadChat: (ref: { slug: string; record_id: string }) => Promise<{ chat_session_id: string; title: string } | null>;
  /** Queue the case's turn in its Chat, under the source the host filled. */
  readonly startTurn: (args: {
    session_id: string; title: string; message: string; mail_ref: { slug: string; record_id: string };
    source: AiAutomationTurnSource; model_source_id: ChatModelSourceId;
    hiring_call?: HiringCall;
    /** D-410 slice 10 — the sender's earlier emails the turn answers too, attached after its own (§4.1). */
    earlier?: ReadonlyArray<{ slug: string; record_id: string }>;
  }) => Promise<{ turn_id: string }>;
  /** The owner's Pause-AI switch (D-132): nothing is rated or started while it is on. */
  readonly isPaused: () => boolean;
  readonly pendingPackReplies?: CaseCommentCaseDeps['pendingPackReplies'];
  readonly mayReplyOnYouTube?: CaseCommentCaseDeps['mayReplyOnYouTube'];
  readonly mayReplyOnDiscord?: CaseCommentCaseDeps['mayReplyOnDiscord'];
  /** One notice per automation: this many of its messages could not be rated and went on at Critical (§2, §8). Slice
   *  4b — by its dish, so the notice names the automation and links its own page, where its model is set. */
  readonly caseStep?: (step: import('./case-steps.js').DueCaseStep) => Promise<void>;
  readonly notifyUnrated?: (dish_id: string, count: number) => void;
  /** 2026-12-25 — one notice per automation and pass: these emails could not be worked on, so they have no reply. Only the
   *  log said so, and the automation's page. */
  readonly notifyUnworked?: (dish_id: string, emails: readonly AiAutomationUnworkedEmail[]) => void;
  /** Slice 4a — one notice about a case, linking to its Chat. */
  readonly notifyCase?: (notice: AiAutomationCaseNotice) => void;
  /** D-410 part 5b — the lead's ask, once per case that became a lead (§7.3), in place of its notice: Create the lead
   *  or Not a lead, Take over beside them. Absent (a server that cannot make a lead's task): the lead is told in a
   *  notice, as before. */
  readonly askLead?: (ask: AiAutomationLeadAsk) => void;
  /** Slice 4a — withdraw one of a case's asks, by its held write's run: its card says why, and nothing runs (ruling
   *  15). False when it was answered or gone first. Absent: nothing but the case's own waiting messages is withdrawn. */
  readonly withdrawHeld?: (hold_run_id: string, reason: ChatPlanWithdrawal) => Promise<boolean>;
  /** D-410 slice 10 — raise one ask for calls kept past an automation's limits (`keepPastLimit`): one approval listing
   *  them all, or a lone call's own ask (`raiseRoundGather`, D-177 §N.15.9). Returns the calls it raised; one it could
   *  not is tried again on a later pass. Absent: each call past a limit asks on its own. */
  readonly raiseKept?: (calls: readonly RoundMember[]) => Promise<ReadonlyArray<{ readonly run_id: string }>>;
  /** D-410 slice 10, part 2 — Notify first (§4.1, §15.5): what a call held for its time is told and let go with: the
   *  owner's asks (its notice, answered Stop or Stop all), its hold (`aiAutomationNotifyHolds`), and where an ask reaches
   *  now. Absent ⇒ no call is kept for its time: each asks at once. */
  readonly notifyFirst?: {
    readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'registerAskHandler'>;
    readonly holds: AiAutomationNotifyHolds;
    readonly askChannels: () => Promise<readonly string[]>;
    /** Whether the automation's Auto is on now, read when an item's time comes: Turn off Auto, or switching it back to
     *  today's rules, makes a waiting item ask (part 4). Absent ⇒ as when its call was decided. */
    readonly autoOn?: (dish_id: string) => boolean;
    /** The owner's quiet hours, which hold an item's notice and so its time (§4.1). Absent ⇒ never quiet. */
    readonly isQuiet?: (at: number) => boolean;
    /** Step 2d — whether the message of `timing` goes and reaches the owner beyond the app (§4.1): "Your day"'s. Absent
     *  ⇒ none does, and a call waiting for one asks instead. */
    readonly messageOn?: (timing: NotifyFirstTiming) => Promise<boolean>;
    /** Step 2d — when the message of `timing` next goes, if that can be told (§4.1): a call that must go by a booking's
     *  time waits for it only when it would go an hour after it, before that time. Absent, null or failing ⇒ never. */
    readonly messageAt?: (timing: NotifyFirstTiming) => number | null;
    /** Part 4, step 4c-2b — each message as the owner's settings read it (§4.1): on or off, whether it reaches the owner
     *  beyond the app, its time and what else it brings. Absent ⇒ none can be told, and the settings say only that a
     *  call waiting for a message that is off asks instead. */
    readonly messageState?: (timing: AiAutomationDayMessageTiming) => Promise<AiAutomationDayMessage>;
    /** Part 3, step 3d — the app's own address of a case's Chat, which the app's notice of a call a message carries
     *  opens (§17.1). Absent ⇒ none. Nothing links beyond the app (D-336). */
    readonly caseLink?: (chat_session_id: string) => string;
  };
  /** Slice 4a — send from one of the owner's mailboxes, by its slug: the case's reply. Absent: no reply is sent. */
  readonly sendMail?: (slug: string, input: MailSendInput) => Promise<MailSendResult>;
  /** Slice 4a, part 1's sixth step — keep a reply in the case's Chat as a draft the owner sends, edits or drops
   *  (ruling 15): a reply withdrawn by a take-over (`hold_run_id`, its held write, which holds its text as the owner
   *  last left it), or one written while the owner holds the case (`reply`, with the email it answers and its turn).
   *  False when it could not be kept. Absent: no draft is kept. */
  readonly keepDraft?: (input:
    | { readonly hold_run_id: string }
    | { readonly session_id: string; readonly body: string; readonly comment: true; readonly discord?: true; readonly key: string }
    | {
      readonly session_id: string; readonly body: string;
      readonly answers: { readonly slug: string; readonly record_id: string };
      /** What makes it this draft and no other: kept twice, it is kept once. */
      readonly key: string;
    }) => Promise<boolean>;
  /** How Recued's own send claim for a reconciliation id stands (D-207), or null when it holds none. A message is
   *  Recued's own only when a claim holds its id (`sentByRecued`); a failed send was not sent only on proof. */
  readonly sendClaimStatus?: (reconciliation_id: string) => MailSendClaimStatus | null;
  /** D-410 part 5e — the price checkpoint (§3.9): a price source proven, and a case's price worked out by its recipe
   *  run as the owner's own (`createAiAutomationPrices`). Absent: no price source is tried or kept, and no case has a
   *  price. */
  readonly prices?: AiAutomationPrices;
  /** D-410 part 5e — keep a dish's price source, or take it away (null): the dish's one write for it
   *  (`setDishPriceSource`). False: no such dish with an AI automation. */
  readonly keepPriceSource?: (dish_id: string, source: AiAutomationPriceSource | null) => boolean;
  /** D-410 slice 10, part 4 — keep a dish's Auto, or take it away (null): the dish's one write for it (`setDishAuto`),
   *  which only Auto's switch and Turn off Auto make. False: no such dish with an AI automation. Absent: Auto is never
   *  switched on. */
  readonly keepAuto?: (dish_id: string, auto: AiAutomationAuto | null) => boolean;
  /** D-410 part 5c, step 3b — the owner's IANA zone, read per call: a booking's day and its time are the owner's. Absent:
   *  UTC. */
  readonly ownerTimeZone?: () => string;
  /** D-410 part 5c, step 4a — one of a booking app's reads, run as the owner's own call on the app's one connection, for
   *  the automation's page: what it can book. `unavailable` when its pack is not installed or no connection is set up.
   *  Absent: the page reads nothing, and says so. */
  readonly bookingAppRead?: (app: BookingFreeTimeReader, operation_key: string, args: Readonly<Record<string, unknown>>) =>
    Promise<{ readonly result: unknown } | { readonly unavailable: 'not_installed' | 'no_account' }>;
  readonly now?: () => number;
  /** D-410 slice 12a — the watches the owner gave their mailbox's automation to follow up (ruling 29). Absent: none is
   *  followed, and each keeps D-408's own draft. */
  readonly outreach?: AiAutomationOutreachDeps;
  /** D-410 slice 12a — the owner's stop list (Purpose, §3.2). Absent, or a throw: a follow-up is not sent unchecked. */
  readonly stopListed?: (email: string) => ContactStopListEntry | undefined;
  /** D-410 slice 12a — puts a person who asked not to be written to again on the owner's stop list (Purpose, §3.2): with
   *  the automation, its case and the message that asked. Absent: the case still stops, and nobody is added. */
  readonly stopListAdd?: (email: string, by: {
    readonly dish_id: string; readonly case_id?: string;
    readonly message?: { readonly record_id: string; readonly subject?: string; readonly at?: number };
  }) => void;
  /** D-410 slice 12b — getting paid at work (`invoice-reminders.ts`): a getting-paid case's timer, its reminders' asks
   *  withdrawn, and a reminder's own email landing back in its mailbox. Absent: a getting-paid case's timer waits, and
   *  nothing of its is decided. */
  readonly gettingPaid?: Pick<import('./invoice-reminders.js').AiAutomationInvoiceReminders,
    'timer' | 'withdraw' | 'landed' | 'mailboxes' | 'settledSince'>;
  /** D-410 slice 12e, its fourth part — rent at work (`rent-reminders.ts`): a rent case's timer, its reminders' asks
   *  withdrawn, and a reminder's own email landing back in its mailbox. Absent: a rent case's timer waits, and nothing
   *  of its is asked. */
  readonly rent?: Pick<import('./rent-reminders.js').AiAutomationRentReminders, 'timer' | 'withdraw' | 'landed' | 'offers'>;
  /** D-410 slice 12c — errands at work (`errands.ts`): an errand case's timer, which asks the owner, and its ask withdrawn
   *  when the owner takes the case over. Absent: an errand case's timer waits, and nothing of its is asked. */
  readonly errands?: Pick<import('./errands.js').AiAutomationErrands, 'timer' | 'withdraw' | 'factsOf'>;
  /** D-410 slice 12e, its second part — Rental Book, as a tenant's request reads it (`tenant-requests.ts`): the live
   *  contract a sender is the tenant on, and a tenancy as it stands now. Absent: no case takes the tenant's playbook,
   *  and one that has is worked without its tenancy. */
  readonly tenancies?: AiAutomationTenancies;
  /** D-410 ruling 28 — whether a mailbox is read over IMAP with its server's check not pinned, so no sender there is
   *  confirmed (`unpinnedImapMailboxes`). Absent: a notice does not say so. */
  readonly unpinnedMailbox?: (slug: string) => boolean;
  /** D-410 slice 12e, its third part — asking the contractor (`tenant-contractors.ts`, ruling 34): the email offered as a
   *  repair goes to the owner, their answer once its pass read it, their silence, what waits withdrawn, and the email's
   *  copy landing. Absent: no contractor is emailed, and an answer in such a thread is never handed. Its sixth part — and
   *  a new email of theirs left to the owner, told (`unplaced`). */
  readonly tenantContractors?: Pick<AiAutomationTenantContractors,
    'offer' | 'answered' | 'late' | 'unplaced' | 'withdraw' | 'landed' | 'changed'>;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
  /** Per rating call. Default 60 s. */
  readonly timeoutMs?: number;
  /** First retry after a failed rating; doubles each time, up to ten minutes. Default 30 s. */
  readonly retryDelayMs?: number;
}

/** A rating that failed this often goes on unrated, at Critical (§2). */
export const AI_AUTOMATION_RATING_ATTEMPTS = 3;
/** A message whose work failed this often before its turn could start is dropped; its case stays open. */
export const AI_AUTOMATION_WORK_ATTEMPTS = 5;
const RETRY_MAX_MS = 10 * 60_000;
/** While Pause-AI holds or the vault is locked, the worker looks again this often. */
const HELD_RECHECK_MS = 60_000;
/** Node schedules a delay above this limit after just 1 ms. */
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
/** D-410 slice 12a — how often a follow-up held while D-408 asks the owner to look at its conversation is looked at
 *  again: the owner's look can take days, and a minute's recheck would wake the worker all that while. */
const OUTREACH_ATTENTION_RECHECK_MS = 10 * 60_000;
/** At most this many turns start per pass, so a burst of mail cannot run many models at once. */
const STARTS_PER_PASS = 3;
/** D-410 slice 12e, its third part — at most this many contractors' answers are read per pass, one model call each. */
const CONTRACTOR_REPLIES_PER_PASS = 5;
/** D-410 slice 7, part 2 — a note with no title is listed by the start of its text, at most this long. */
const NOTE_TITLE_CHARS = 80;

/** Whether a wait's one reminder was asked of a turn and has not gone (§7.2). */
const reminderDue = (life: AiAutomationCaseLife): boolean =>
  life.waiting_since !== undefined && life.reminded === true && life.reminder_sent !== true && !life.closed && !life.handed_over;

const awaitingLateContractor = (life: AiAutomationCaseLife): boolean =>
  life.playbook === 'tenant_request' && life.state === 'contractor_asked'
  && life.contractor_late_told === true && life.contractor_heard !== true;
const REVIEW_DELAY = 'The contractor has not replied in two days. Check what the tenant will hear.';
/** …a note's title as the owner wrote it, else the start of its text: as the case's turn lists it (`case.notes`), and as
 *  a learned rule names it (part 3). */
const noteTitleOf = (note: AiAutomationKnowledgeNote): string =>
  note.title ?? (note.text.split('\n')[0] ?? '').slice(0, NOTE_TITLE_CHARS).trim();

/** D-410 part 5a — what the pass reads for an automation: its playbook's variables (§7.2, §7.3), or both playbooks' when
 *  it picks per case, so a case that switches has what it needs (§7.4). Part 5c, step 2b — and, picking per case where
 *  it books, what the sender wants done with an appointment (`PER_CASE_BOOKING_VARIABLES`: measured, all five of booking's
 *  pulled a legal threat's rank down). */
const passVariables = (pick: AiAutomationPlaybookPick, books = false): readonly AiAutomationVariableSpec[] =>
  pick === 'per_case' ? [...SUPPORT_VARIABLES, ...SALES_VARIABLES, ...(books ? PER_CASE_BOOKING_VARIABLES : [])]
    : AI_AUTOMATION_PLAYBOOK_VARIABLES[pick];
/** D-410 part 5a — a message's readings kept to its case's playbook's variables: the case keeps those of its own. */
const readingsOf = (
  read: Readonly<Record<string, string | boolean>>, playbook: AiAutomationPlaybookId,
): Record<string, string | boolean> =>
  Object.fromEntries(Object.entries(read).filter(([name]) => AI_AUTOMATION_PLAYBOOK_VARIABLES[playbook].some((v) => v.name === name)));
/** Slice 4a — and from each reply's draft: the fix it offers (§7.2). D-410 part 5a — a sales case's draft gives none: a
 *  price or a date off the owner's notes is a promise, which the gate ranks (§7.3). */
const DRAFT_VARIABLES: Readonly<Record<AiAutomationPlaybookId, readonly AiAutomationVariableSpec[]>> = {
  support: SUPPORT_DRAFT_VARIABLES,
  sales: [],
  // Part 5c — a booking case's draft gives none either: a time it offers is a promise, which the gate ranks.
  booking: [],
  hiring: [],
  // Part 5d — an order's case writes no reply.
  order: [],
  // D-410 slice 12a — nor does a follow-up's draft: what it promises, the gate ranks.
  outreach: [],
  // D-410 slice 12b — nor does an invoice reminder's: a discount or a later date it offers is a promise, ranked by the gate.
  getting_paid: [],
  // D-410 slice 12c — nor does an errand's: its drafts answer a company in the owner's voice, and each asks (ruling 30).
  errand: [],
  // D-410 slice 12d — a store order's case writes no reply: it follows its order and tells the owner (ruling 31).
  store_order: [],
  // D-410 slice 12e — nor does a tenant's request's draft give one: a date or a visit it offers is a promise, ranked by the
  // gate, and the repair is the owner's to arrange (ruling 32).
  tenant_request: [],
  // D-410 slice 12e, its fourth part — nor does a rent case's: time to pay or a lower sum it offers is a promise, ranked by
  // the gate, and the owner's (ruling 34).
  rent: [],
  // D-410 slice 12g — nor does a comment's reply: what it promises, the gate ranks, and every one asks (ruling 35).
  comment: [],
};
/** Slice 4a — how many of a case's emails, newest first, a reply's promises are checked against (§3.4, 8). */
const DRAFT_HELD_EMAILS = 10;

/** D-410 part 5e, step 2 — the amounts a reply's call carries from its asking (`price_held`): two lists of amounts as a
 *  reply writes them, and, step 5, the total it agreed with the amounts the price at that total lists; or undefined
 *  when it is not that. */
const priceHeldOf = (value: unknown): AiAutomationPriceHeld | undefined => {
  const isObject = (of: unknown): of is Record<string, unknown> => of !== null && typeof of === 'object' && !Array.isArray(of);
  if (!isObject(value)) return undefined;
  const { listed, lower, agreed } = value;
  const amounts = (list: unknown): list is string[] => Array.isArray(list) && list.length <= 100
    && list.every((amount) => typeof amount === 'string' && amount.length > 0 && amount.length <= 64);
  if (!amounts(listed) || !amounts(lower)) return undefined;
  if (agreed === undefined) return { listed, lower };
  if (!isObject(agreed) || !isAiAutomationMoney(agreed.total) || !amounts(agreed.listed)) return undefined;
  return { listed, lower, agreed: { total: agreed.total, listed: agreed.listed } };
};

/** Slice 4a, part 1's sixth step — why a gate refuses anything more than a look in a case the owner holds (ruling 15):
 *  one of the grid decision's pieces ("handed over: …"), shown with the refusal. ⚠ The case's model reads it in its
 *  tool result, so it names the owner in the third person: "yours" would read as the model's own. */
export const AI_AUTOMATION_CASE_HELD = 'the owner holds this case until they hand it back';

/** D-410 §15.5 (2026-12-17) — how long a held call's note waits for its log entry (`noteHeldCall`): the entry follows the
 *  hold within the same turn, so minutes are plenty; and how many notes are kept at once. */
export const AI_AUTOMATION_HELD_CALL_NOTE_MS = 10 * 60_000;
export const AI_AUTOMATION_HELD_CALL_NOTES_MAX = 200;

const RANK_WORDS: Readonly<Record<IncidentRank, string>> = {
  routine: 'Routine', normal: 'Normal', important: 'Important', critical: 'Critical',
};

/** Each floor, in the owner's words, for a notice (the turn's own words are in `turn-text.ts`). */
const FLOOR_NOTICE_WORDS: Readonly<Record<AiAutomationFloor['kind'], string>> = {
  unauthenticated: 'its email failed its sender check',
  lookalike_domain: 'the sender\'s address looks like one you know, but is not',
  government_domain: 'the sender\'s domain is a government\'s',
  important_sender: 'the sender is on the automation\'s important list',
  open_case: 'the sender has another open case at that rank',
  new_sender: 'the automation has not answered the sender before',
};

export const createAiAutomationService = (deps: AiAutomationServiceDeps) => {
  const now = deps.now ?? Date.now;
  /** D-410 part 5c, step 3b — a booking's case, as its call is filled and run (`case-book.ts`). */
  const bookingCase: CaseBookingCaseDeps = {
    ...(deps.availableAt && {availableAt:deps.availableAt}),
    caseById: (case_id) => deps.store.caseById(case_id),
    details: (case_id) => deps.store.details(case_id),
    waitingAskFor: (case_id, settles) => deps.store.waitingAskFor(case_id, settles),
    currentBooking: (dish_id) => {
      const dish = deps.dishById(dish_id);
      const current = settingsOf(dish);
      return dish?.enabled === false || current?.paused ? undefined : current?.booking;
    },
    hiring: (case_id, request) => {
      const newest = deps.store.newestMessageOf(case_id);
      if (!newest || newest.answered_at !== null || newest.slug !== request.slug || newest.record_id !== request.record_id) return undefined;
      return settingsOf(deps.dishById(newest.dish_id))?.hiring;
    },
    timeZone: () => deps.ownerTimeZone?.() ?? 'UTC',
    now: () => now(),
  };
  /** D-410 slice 12g, its second part, its third step — a comment's case, for its tools' preparation and its reply's
   *  handler (ruling 35). */
  const commentCase: CaseCommentCaseDeps = {
    pendingPackReplies: (held) => deps.pendingPackReplies?.(held) ?? Promise.resolve([]),
    reviewedComment: (case_id, comment_id) => deps.store.reviewedComment(case_id, comment_id),
    mayReplyOnYouTube: (dish_id, life, reviewed) => deps.mayReplyOnYouTube?.(dish_id, life, reviewed) ?? Promise.resolve(false),
    mayReplyOnDiscord: (dish_id, connection, channel, reviewed) =>
      deps.mayReplyOnDiscord?.(dish_id, connection, channel, reviewed) ?? Promise.resolve(false),
    caseById: (case_id) => deps.store.caseById(case_id),
    commentThreadOf: (case_id) => deps.store.commentThreadOf(case_id),
    waitingAskFor: (case_id, settles) => deps.store.waitingAskFor(case_id, settles),
    withdrawAsk: (action_id) => { deps.store.settleAction(action_id, 'withdrawn'); },
    hasPostedReply: (case_id, reply_to) => deps.store.hasPostedReply(case_id, reply_to),
    keepPostedReply: (...args) => deps.store.keepPostedReply(...args),
    keepDraft: async (held, body, settles) => held.chat_session_id !== null && deps.keepDraft !== undefined
      && deps.keepDraft({ session_id: held.chat_session_id, body, comment: true,
        ...(held.life.playbook === 'comment' && held.life.discord ? { discord: true } : {}), key: `${held.case_id}\n${settles}\n${body}` }),
    now: () => now(),
  };
  const log = deps.log ?? (() => {});
  const settingsOf = (dish: AiAutomationDish | undefined): DishAiAutomation | undefined => {
    const settings = dish === undefined ? undefined : switchedOverAiAutomation(dish);
    const inbox = settings?.inbox;
    return inbox && deps.mailboxIncarnation?.(inbox.slug) !== inbox.receive_incarnation ? undefined : settings;
  };
  /** D-410 slice 12b — where the owner is, for a step that reads a calendar day (a date a client promised); none when it
   *  cannot be read: UTC. */
  const ownerZone = (): { readonly time_zone?: string } => {
    try {
      const zone = deps.ownerTimeZone?.();
      return zone !== undefined ? { time_zone: zone } : {};
    } catch {
      return {};
    }
  };
  const threadKeyOf = (ref: { slug: string; record_id: string }, thread_id: string | null): string =>
    mailThreadLinkKey({ slug: ref.slug, thread_id, seed_record_id: ref.record_id });
  /** D-410 slice 12a — the automation that follows up the owner's watches on a mailbox (ruling 29): the first mail
   *  automation switched over and on, with a model and its follow-ups on, whose rules take that mailbox's mail. None: no
   *  watch there is followed, and each keeps D-408's own draft. */
  const followerDish = (mailbox_slug: string): AiAutomationDish | undefined => deps.outreach?.dishes().find((dish) => {
    const settings = settingsOf(dish);
    return dish.enabled !== false && settings?.follows_up === true && settings.model_source_id !== undefined
      && deps.outreach!.takesMailbox(dish.dish_id, mailbox_slug);
  });
  /** D-410 slice 12a — why an outreach case's follow-ups end (ruling 29): its watch's, or its automation's; undefined while
   *  they go on. */
  const outreachEnds = (dish_id: string, watch: AiAutomationWatchGiven | null): 'replied' | 'watch_ended' | 'automation_off' | undefined => {
    if (watch === null || watch.standing === 'ended') return 'watch_ended';
    if (watch.standing === 'replied') return 'replied';
    const dish = deps.dishById(dish_id);
    if (dish === undefined || dish.enabled === false || settingsOf(dish)?.follows_up !== true) return 'automation_off';
    return undefined;
  };
  const result = (
    outcome: AiAutomationHandOutcome, reason: AiAutomationHandReason | null, case_id: string | null = null,
  ): AiAutomationHandResult =>
    ({ handed: outcome === 'handed', outcome, case_id, reason, words: reason === null ? HANDED_WORDS : HAND_WORDS[reason] });

  /** A case that follows an unpaid invoice or rent reads its thread whoever wrote there last: a day they promise holds its
   *  next reminder. */
  const followsPayment = (ref: { slug: string; record_id: string }, mail: AiAutomationMailRow): boolean => {
    const playbook = deps.store.caseByThread(threadKeyOf(ref, mail.thread_id))?.life.playbook;
    return playbook === 'getting_paid' || playbook === 'rent';
  };

  /** Whether an automation would work this mail at all: not the owner's own, not blocked, not automatic, not a goal's. */
  const declines = (settings: DishAiAutomation, mail: AiAutomationMailRow, ref: { slug: string; record_id: string }): AiAutomationHandReason | null => {
    const sender = aiAutomationAddressOf(mail.from);
    if (sender.length === 0) return 'no_sender';
    if (deps.ownAddresses().has(sender) || sender === aiAutomationAddressOf(mail.mailbox_address)) return 'own_mail';
    if (deps.isPinEmail?.(mail.mailbox_address, mail.rfc_message_id) === true) return 'own_mail';
    if (aiAutomationListHas(settings.blocked, sender)) return 'blocked_sender';
    if (mail.automatic) return 'automatic_mail';
    if (deps.goalMail?.answers({ slug: ref.slug, record_id: ref.record_id, ...(mail.received_at !== undefined ? { received_at: mail.received_at } : {}) }) === true
      && !followsPayment(ref, mail)) return 'goal_mail';
    return null;
  };

  /** D-410 slice 12e, its sixth part — the email starts a thread no case holds, passed its sender check, and its sender
   *  is a contractor Recued asked about two or more of this automation's open repairs: a new email of their own may be
   *  about any of them, so the automation leaves it to the owner, telling them (*recommended*). Those repairs; undefined
   *  for any other email. With one, the claim joins the thread to it (`claim`'s `sender_passed`). */
  const contractorUnplaced = (
    dish: { readonly dish_id: string }, ref: { slug: string; record_id: string }, mail: AiAutomationMailRow,
  ): ReadonlyArray<{ readonly case_id: string; readonly repair_at: number }> | undefined => {
    if (mail.sender_check !== 'pass' || deps.store.holderOf(threadKeyOf(ref, mail.thread_id)) !== null) return undefined;
    const repairs = deps.store.contractorRepairs(dish.dish_id, aiAutomationAddressOf(mail.from));
    return repairs.length > 1 ? repairs : undefined;
  };

  // ── The worker ─────────────────────────────────────────────────
  // D-410 slice 10 — the calls kept past each automation's limits for its next batch, and when it is asked about; and
  // when each automation last asked about one (`keepPastLimit`).
  const pastLimitBatches = new Map<string, { readonly calls: RoundMember[]; readonly due_at: number }>();
  const pastLimitAsked = new Map<string, number>();
  let stopped = false;
  let running: Promise<void> | undefined;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The next pass: when the next message comes due, or, while the worker is held (Pause-AI, a locked vault), a while
   *  from now; never a due time already past, which would turn the worker into a loop while it is held. */
  const schedule = (held: boolean): void => {
    if (stopped) return;
    const message = deps.store.nextDueAt();
    const timerAt = deps.store.nextTimerAt();
    // D-410 slice 10 — and when the next batch kept past an automation's limits is asked about.
    const dues = [message, timerAt, deps.caseStep ? deps.store.caseSteps.next() : undefined, ...[...pastLimitBatches.values()].map((batch) => batch.due_at),
      // D-410 slice 10 — and when the next Notify first item is looked at.
      notifyFirst?.nextAt()]
      .filter((due): due is number => due !== undefined);
    const at = dues.length === 0 ? undefined : Math.min(...dues);
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (at === undefined) return;
    const delay = held ? Math.max(HELD_RECHECK_MS, at - now()) : Math.max(0, at - now());
    // Cap only this sleep. The next pass reads the original deadlines again, including 30-day quiet closes.
    timer = setTimeout(() => { timer = undefined; kick(); }, Math.min(delay, MAX_TIMER_DELAY_MS));
    timer.unref?.();
  };

  /** D-410 slice 10 — the AI line a case's reply carries, as its ask shows it and as it goes (§5). D-410 slice 12c, its
   *  third part — an errand's reply is the owner's own, in their voice whatever the automation's (ruling 30). */
  const replyAiLine = (held: Pick<AiAutomationCase, 'life'>, settings: Pick<DishAiAutomation, 'voice'>): string | undefined =>
    aiAutomationAiLine(held.life.playbook === 'errand' ? { voice: { ...settings.voice, speaks_for: 'owner' as const } } : settings);

  /** 2026-12-24 — nobody waits for an answer to it, as far as the email itself shows: a list's, a bulk sender's or a
   *  delivery report's marks, or an address no person reads. The facts that keep a reply from going unreviewed (§5). */
  const maybeNobodys = (mail: AiAutomationMailRow): boolean =>
    mail.reads !== 'unmarked' || aiAutomationNoPersonAddress(aiAutomationAddressOf(mail.from));

  const rate = async (
    message: AiAutomationMessage, mail: AiAutomationMailRow, settings: DishAiAutomation, model: ChatModelSourceId,
    /** The playbook of the case the message is in. D-410 slice 12a — a reply in an outreach case: its pass also reads
     *  whether they ask to stop. Slice 12b, its third part — a client's email in an invoice's case: its pass reads only
     *  what they say of paying (`GETTING_PAID_VARIABLES`), and places it nowhere, since nothing moves out of that case.
     *  Slice 12c, its third part — a company's email in an errand's case: likewise, only whether it asks the owner
     *  something (`ERRAND_VARIABLES`), placed nowhere. Slice 12e, its second part — a tenant's email in a tenant's
     *  request: only its repair (`TENANT_REQUEST_VARIABLES`), placed nowhere, since nothing moves out of that case. Its
     *  fourth part — a tenant's email in a rent case: only what they say of the rent (`RENT_VARIABLES`), placed nowhere,
     *  since nothing moves out of that case either. */
    playbook?: AiAutomationPlaybookId,
  ): Promise<{ readonly rating: AiAutomationRating | null; readonly retry: boolean }> => {
    const email = await deps.readEmail({ slug: message.slug, record_id: message.record_id });
    if (email === null) return { rating: null, retry: false };
    const pick = aiAutomationPlaybookPickOf(settings);
    const invoice = playbook === 'getting_paid';
    const errand = playbook === 'errand';
    const tenant = playbook === 'tenant_request';
    const rent = playbook === 'rent';
    // D-410 part 5b, step 3 — a pass that reads sales' variables reads the owner's discount limit as one more note.
    const knowledge = aiAutomationNotesWithLimit(await deps.readKnowledge(settings.knowledge?.memory_ids ?? []),
      aiAutomationCanBeSales(pick) && !invoice && !errand && !tenant && !rent ? settings.sales?.discount_limit : undefined);
    // 2026-12-24 (§7.4) — an automation set to one job places only an email nobody may be waiting on: of its answer "none"
    // alone is used, so a newsletter or a receipt is left alone there too. A person's email is asked of as before.
    const place = (pick === 'per_case' || maybeNobodys(mail)) && !invoice && !errand && !tenant && !rent;
    // D-410 part 5c, step 2b — picking per case, an automation that says where it books places an email in booking too.
    const books = place && (pick === 'booking' || (pick === 'per_case' && settings.booking !== undefined));
    const variables = invoice ? GETTING_PAID_VARIABLES : errand ? ERRAND_VARIABLES : tenant ? TENANT_REQUEST_VARIABLES
      : rent ? RENT_VARIABLES : playbook === 'outreach' ? [...passVariables(pick, books), ...OUTREACH_VARIABLES] : passVariables(pick, books);
    try {
      const body = await deps.call(buildAiAutomationRatingInput({
        ref: { slug: message.slug, record_id: message.record_id }, email, knowledge, variables,
        model_source_id: model, now: now(), ...(place ? { place } : {}), ...(books ? { booking: true } : {}),
      }), { timeout_ms: deps.timeoutMs ?? 60_000 });
      const rating = parseAiAutomationRating(body, variables, place, books)
        ?? (pick === 'per_case' ? null : parseAiAutomationRating(body, variables));
      if (rating === null) throw new Error('the rating was not the shape asked for');
      return { rating, retry: false };
    } catch (error) {
      if (message.attempts + 1 >= AI_AUTOMATION_RATING_ATTEMPTS) return { rating: null, retry: false };
      const delay = Math.min(RETRY_MAX_MS, (deps.retryDelayMs ?? 30_000) * 2 ** message.attempts);
      deps.store.retry(message, now() + delay, error instanceof Error ? error.message.slice(0, 200) : 'rating failed');
      return { rating: null, retry: true };
    }
  };

  /** A sender whose domain only looks like one the owner knows (§2, ruling 14), as the case's approvals say it. */
  const lookalikeOf = (sender: string): AiAutomationLookalike | undefined => {
    const address = aiAutomationAddressOf(sender);
    const of = lookalikeDomainOf(aiAutomationDomainOf(address), deps.knownDomains());
    return of === undefined ? undefined : { sender: address, of };
  };

  /** The floors for a case's sender, from facts the message cannot fake (§2). */
  const floorsFor = (input: {
    dish_id: string; settings: DishAiAutomation; sender: string; sender_check: AiAutomationSenderCheck; case_id: string;
    lookalike: AiAutomationLookalike | undefined;
  }): AiAutomationFloor[] => {
    const sender_key = aiAutomationSenderKey(input.sender);
    const domain = aiAutomationDomainOf(input.sender);
    const openRank = deps.store.openCaseRankOf(input.dish_id, sender_key, input.case_id);
    return incidentFloors({
      sender_check: input.sender_check,
      ...(input.lookalike !== undefined ? { lookalike_of: input.lookalike.of } : {}),
      // Slice 4a, part 3 (§18.1): the rating sees the domain only as an alias.
      ...(isGovernmentDomain(domain) ? { government: true } : {}),
      important: aiAutomationListHas(input.settings.important, input.sender),
      ...(openRank !== undefined ? { open_case_rank: openRank } : {}),
      new_sender: !deps.store.answered(input.dish_id, sender_key),
    }, input.settings);
  };

  /** Why a rank is what it is, in the owner's words, for a notice. */
  const rankBecause = (
    rank: IncidentRank, floors: readonly AiAutomationFloor[], unrated: boolean, unplaced: false | 'books' | true = false,
  ): string => {
    const words = floors.filter((floor) => floor.rank === rank).map((floor) => FLOOR_NOTICE_WORDS[floor.kind]);
    if (words.length > 0) return words.join(', and ');
    // D-410 part 5a — a rank the pass gave with no placement is no answer (§7.4).
    // Part 5c, step 2b — where it books, a booking was among the places it could not tell between.
    if (unplaced === 'books') return 'the automation could not tell if its message is support, sales or a booking';
    if (unplaced) return 'the automation could not tell if its message is support or sales';
    return unrated ? 'its message could not be rated' : `the automation rated it ${RANK_WORDS[rank]}`;
  };

  // ── D-410 slice 12e, its second part — a tenant's request (ruling 32) ──────────────────────────────────────────────
  /** Today in the owner's zone (`YYYY-MM-DD`), as Rental Book's contracts are dated; UTC when it cannot be read. */
  const ownerToday = (): string => bookingLocalDay(now(), ownerZone().time_zone ?? 'UTC');
  /** A contract as it stands now; none when Rental Book cannot be read, or it is gone. */
  const tenancyOf = async (contract_id: string): Promise<AiAutomationTenancy | undefined> => {
    try {
      return await deps.tenancies?.tenancy(contract_id, ownerToday()) ?? undefined;
    } catch (error) {
      log('ai automation tenancy not read: Rental Book could not be read', { error: error instanceof Error ? error.name : 'error' });
      return undefined;
    }
  };
  /** The one live contract in Rental Book its sender's address is the tenant's on, for an automation that takes tenants'
   *  requests and a case that is not one yet. None when Rental Book cannot be read. */
  const tenantContractOf = async (held: AiAutomationCase, sender: string, settings: DishAiAutomation): Promise<string | undefined> => {
    if (settings.tenant_requests === undefined || deps.tenancies === undefined || held.life.playbook === 'tenant_request') return undefined;
    try {
      return (await deps.tenancies.contractOf(sender, ownerToday()))?.contract_id;
    } catch (error) {
      log('ai automation tenant not looked up: Rental Book could not be read',
        { dish_id: held.dish_id, case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return undefined;
    }
  };
  /** An automation that takes tenants' requests (`tenant_requests`) moves a case into the tenant's playbook when the
   *  email it works passed its sender check in a case never forged, and Rental Book holds its sender as the tenant on
   *  exactly one live contract (ruling 32's "Sender is a tenant"). The case's new life; none when it stays as it is: a
   *  tenant's already, held by the owner, or following an order, an invoice, an errand, a store's order or a booking.
   *  Rental Book unreadable: the case is worked as it was placed, and its next email looks again. */
  const tenantSwitch = async (
    held: AiAutomationCase, sender: string, settings: DishAiAutomation, sender_check: AiAutomationSenderCheck,
  ): Promise<AiAutomationCaseLife | undefined> => {
    if (sender_check !== 'pass') return undefined;
    const contract_id = await tenantContractOf(held, sender, settings);
    if (contract_id === undefined) return undefined;
    const switched = deps.store.switchToTenantRequest(held.case_id, contract_id) ?? undefined;
    if (switched !== undefined) log('ai automation case is a tenant\'s request', { dish_id: held.dish_id, case_id: held.case_id });
    return switched;
  };
  /** 2026-12-24 — for a case's notice: the tenant whose address its newest email came from, when nothing confirmed that
   *  they sent it, so `tenantSwitch` left the case a stranger's (`AiAutomationCaseNotice.unconfirmed_tenant`). Never for
   *  an email that failed its check: its notice says that. */
  const unconfirmedTenant = async (case_id: string): Promise<Pick<AiAutomationCaseNotice, 'unconfirmed_tenant'>> => {
    const held = deps.store.caseById(case_id);
    const newest = deps.store.newestMessageOf(case_id);
    const settings = held === null ? undefined : settingsOf(deps.dishById(held.dish_id));
    if (held === null || newest === null || settings === undefined) return {};
    if (deps.readMail({ slug: newest.slug, record_id: newest.record_id })?.sender_check !== 'unknown') return {};
    const sender = (await deps.store.details(case_id))?.sender;
    const contract_id = sender === undefined ? undefined : await tenantContractOf(held, sender, settings);
    if (contract_id === undefined) return {};
    const name = (await tenancyOf(contract_id))?.tenant_name;
    return { unconfirmed_tenant: {
      ...(name !== undefined ? { name } : {}), ...(deps.unpinnedMailbox?.(newest.slug) === true ? { unpinned: true as const } : {}),
    } };
  };
  /** A repair handed to the owner (ruling 32's "Tell the owner"), in its notice: what the case read, its tenant and their
   *  unit as Rental Book names them now, and the contractor the owner gave for its kind. */
  const notifyRepair = async (input: {
    readonly case_id: string; readonly chat: { readonly chat_session_id: string; readonly title: string };
    readonly rank: IncidentRank; readonly because: string; readonly settings: DishAiAutomation;
    readonly critical_because?: string;
    /** D-410 slice 12e, its third part — the contractor's email offered, or why not (ruling 34). */
    readonly contractor_email?: 'asked' | { readonly not_offered: string };
  }): Promise<void> => {
    if (deps.notifyCase === undefined) return;
    const held = deps.store.caseById(input.case_id);
    const variables = (await deps.store.details(input.case_id))?.variables ?? {};
    const tenancy = held?.life.playbook === 'tenant_request' ? await tenancyOf(held.life.contract_id) : undefined;
    const setting = input.settings.tenant_requests;
    deps.notifyCase({
      kind: 'repair', case_id: input.case_id, chat_session_id: input.chat.chat_session_id, title: input.chat.title,
      rank: input.rank, because: input.because, variables,
      repair: {
        ...(tenancy?.tenant_name !== undefined ? { tenant: tenancy.tenant_name } : {}),
        ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
        ...(setting !== undefined ? { setting } : {}),
        ...(input.contractor_email !== undefined ? { contractor_email: input.contractor_email } : {}),
      },
      ...(input.critical_because !== undefined ? { critical_because: input.critical_because } : {}),
    });
  };
  /** D-410 slice 12e, its third part — a repair told to the owner, with Recued's offer to email the contractor for a day
   *  (ruling 34). 2026-12-24 — once: by the question about that email, which opens with it, or, when nothing is asked, in
   *  its own notice, saying why not. A Critical case always has its notice, before the question (§8). */
  const tellRepair = async (input: Omit<Parameters<typeof notifyRepair>[0], 'contractor_email'>): Promise<void> => {
    const offered = await deps.tenantContractors?.offer(input.case_id);
    const critical = input.critical_because !== undefined;
    if (!critical && offered?.says === 'asked' && await offered.raise()) return;
    await notifyRepair({ ...input, ...(offered?.says !== undefined ? { contractor_email: offered.says } : {}) });
    if (critical) await offered?.raise();
  };
  /** D-410 slice 12e, its sixth part — whether a booked day is the turn's to tell: always, unless it came in an email the
   *  contractor wrote new (`visit_new_email`), which may be another job's; that one only once the owner let its notice to
   *  the tenant go (Send it, or a send of its own), so the tenant has been told it. */
  const visitTellable = (case_id: string, life: TenantRequestCaseLife): boolean => {
    if (life.visit_new_email !== true) return true;
    if (life.visit === undefined || life.reported_at === undefined) return false;
    const day = aiAutomationTenantVisitDayOf(aiAutomationTenantVisitSettles(life.contract_id, life.reported_at, life.visit));
    return deps.store.actionsOfCase(case_id, 500).some((logged) => logged.tool_name === AI_AUTOMATION_TENANT_VISIT
      && logged.settles !== undefined && aiAutomationTenantVisitDayOf(logged.settles) === day
      && (logged.outcome === 'approved' || logged.outcome === 'edited' || logged.outcome === 'auto' || logged.outcome === 'went'));
  };
  /** What a tenant's request's turn is told (`aiAutomationTenantTurnLine`): the tenancy, by Recued's id and its days,
   *  and, where the owner holds the case and reads every reply first, its rent and balance, in the currency a rent
   *  reminder says them in; and the repair: none reported, still asked about, with the owner, with a contractor asked
   *  for a day, or with the day they gave. */
  const turnTenantOf = async (
    case_id: string, life: TenantRequestCaseLife, settings: DishAiAutomation,
  ): Promise<AiAutomationTurnTenant> => {
    const tenancy = await tenancyOf(life.contract_id);
    const currency = aiAutomationRentCurrencyOf(settings.tenant_requests?.rent, tenancy);
    const reported = life.details_read?.includes('repair') === true;
    // D-410 slice 12e, its sixth part — a day from a contractor's new email the owner has not let go yet: the turn is told
    // the contractor was asked, never that a visit is booked (it may be another job's).
    const booked = life.state === 'booked' && visitTellable(case_id, life);
    return {
      contract_id: life.contract_id,
      // D-410 slice 12e, its third part — or with a contractor asked, or a day booked (ruling 34).
      repair: !reported ? 'none' : life.state === 'reported' ? 'asking'
        : life.state === 'contractor_asked' || (life.state === 'booked' && !booked) ? 'contractor_asked'
          : life.state === 'booked' ? 'booked' : 'with_owner',
      ...(booked && life.visit !== undefined ? { visit: life.visit } : {}),
      ...(awaitingLateContractor(life) ? { contractor_late: true } : {}),
      missing: tenantRepairMissing(life.details_read),
      ...(tenancy?.start_date !== undefined ? { start_date: tenancy.start_date } : {}),
      ...(tenancy?.end_date !== undefined ? { end_date: tenancy.end_date } : {}),
      ...(life.handed_over && tenancy?.rent !== undefined ? { rent: tenancy.rent } : {}),
      ...(life.handed_over && tenancy?.balance !== undefined ? { balance: tenancy.balance } : {}),
      ...(life.handed_over && currency !== undefined ? { currency } : {}),
    };
  };

  /** D-410 §12f. Run before rating or placement, including on hand-back. No answer, bad
   * authentication, a changed sender and an unreadable tracker all stay with the owner.
   * Only a successful empty search on a new thread permits ordinary mail handling. */
  const workHiring = async (
    message: AiAutomationMessage, current: AiAutomationCase, sender: string, mail: AiAutomationMailRow,
    settings: DishAiAutomation, recipe_id: string, chat: { chat_session_id: string; title: string },
    sender_check: AiAutomationSenderCheck,
  ): Promise<'started' | 'settled' | undefined> => {
    const { life, case_id, dish_id } = current;
    const setting = settings.hiring;
    if (life.playbook !== 'hiring' && (setting === undefined || (life.playbook !== 'support' && life.playbook !== 'sales'
      && !(life.playbook === 'booking' && !life.booking && !life.booking_run)))) return undefined;
    const checked = sender_check === 'pass' && aiAutomationAddressOf(mail.from) === aiAutomationAddressOf(sender);
    // The owner can answer or take over during either remote read, or while a turn waits for Chat.
    // Leave that withdrawal in place. A late result must not reopen the case.
    const stillWaiting = (): boolean => {
      const live = deps.store.message(dish_id, message.slug, message.record_id);
      return live?.state === 'waiting' && live.answered_at === null;
    };
    const match = !checked || setting === undefined || (life.playbook === 'hiring' && setting.tracker !== life.tracker)
      ? 'unknown' : await deps.candidateLookup?.find(setting.tracker, aiAutomationAddressOf(sender)).catch(() => 'unknown' as const);
    if (!stillWaiting()) return 'settled';
    if (match === 'absent' && life.playbook !== 'hiring') return undefined;
    const lookalike = lookalikeOf(sender);
    const floors = floorsFor({ dish_id, settings, sender, sender_check, case_id, lookalike });
    const rank = incidentRankOf({ rated: 'important', case_rated_max: current.rank, floors });
    const held = deps.store.recordHiring(case_id, {
      ...(match === 'candidate' && setting ? { tracker: setting.tracker } : {}),
      rank, forged: mail.sender_check === 'fail', chat_session_id: chat.chat_session_id,
    });
    const toOwner = async (because: string): Promise<'settled'> => {
      if (!stillWaiting()) return 'settled';
      const step = deps.store.step(case_id, held?.life.playbook === 'hiring'
        ? { kind: 'message', at: now(), read: {}, authenticated: checked, unread: true }
        : { kind: 'take_over', at: now() });
      deps.store.settle(message, 'dropped', { reason: 'hiring_owner' });
      if (step !== null) {
        if (step.effects.includes('hand_over')) await askWaitingOf(case_id);
        deps.notifyCase?.({ kind: 'surfaced', case_id, ...chat, rank, because, hiring: true,
          ...(rank === 'critical' ? { critical_because: rankBecause(rank, floors, false) } : {}) });
      }
      return 'settled';
    };
    if (match !== 'candidate' || !setting || held?.life.playbook !== 'hiring') {
      return toOwner('Please answer this email. Recued could not confirm its sender in your hiring tracker.');
    }
    if (held.life.handed_over || !deps.callHiring || !settings.model_source_id) return toOwner('This candidate needs your reply.');
    const ref = { slug: message.slug, record_id: message.record_id };
    const call = deps.callHiring;
    let procedure: HiringCall | undefined;
    try {
      const email = await deps.readEmail(ref);
      if (email !== null) procedure = await hiringProcedure({
        email, notes: await deps.readKnowledge(settings.knowledge?.memory_ids ?? []), life: held.life,
        interviews: setting.interview !== undefined, now: now(), zone: ownerZone().time_zone ?? 'UTC',
        model: settings.model_source_id, call: (packet) => call(packet, { timeout_ms: deps.timeoutMs ?? 60_000 }),
      });
    } catch { /* A failed read or model call also needs the owner. */ }
    if (!stillWaiting()) return 'settled';
    if (!procedure) return toOwner('This candidate needs your reply. No process answer or interview was sent.');
    const stepped = deps.store.step(case_id, { kind: 'message', at: now(), read: {}, authenticated: true });
    if (!stepped || stepped.life.handed_over) return toOwner('This candidate needs your reply.');
    if (rank === 'critical' && current.rank !== 'critical') {
      deps.notifyCase?.({ kind: 'critical', case_id, ...chat, rank, because: rankBecause(rank, floors, false) });
    }
    const source = aiAutomationTurnSource({
      dish_id, recipe_id, settings, case_id, incident_rank: rank, sender_check, playbook: 'hiring',
      ...(lookalike !== undefined ? { lookalike } : {}),
      ...(procedure.tool_name === AI_AUTOMATION_BOOK_TOOL ? { interview_request: ref } : {}),
    });
    try {
      const { turn_id } = await deps.startTurn({
        session_id: chat.chat_session_id, title: chat.title, mail_ref: ref, source, model_source_id: settings.model_source_id,
        message: procedure.tool_name === AI_AUTOMATION_REPLY_TOOL
          ? 'Answer the process question from your notes.' : 'Check the requested interview time.',
        hiring_call: procedure,
      });
      if (!stillWaiting()) return 'settled';
      deps.store.settle(message, 'queued', { turn_id });
      return 'started';
    } catch {
      return toOwner('Please check this candidate’s email. Recued could not confirm the action.');
    }
  };

  const work = async (message: AiAutomationMessage): Promise<'started' | 'settled' | 'retry' | 'held'> => {
    const dish = deps.dishById(message.dish_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings === undefined) {
      deps.store.settle(message, 'dropped', { reason: 'not_switched_over' });
      return 'settled';
    }
    // §15.3 — its own pause holds its messages: each waits, and none is counted against it.
    if (settings.paused === true) {
      deps.store.defer(message, now() + HELD_RECHECK_MS);
      return 'held';
    }
    if (settings.model_source_id === undefined) {
      deps.store.settle(message, 'dropped', { reason: 'model_unset' });
      return 'settled';
    }
    const ref = { slug: message.slug, record_id: message.record_id };
    const mail = deps.readMail(ref);
    const current = deps.store.caseById(message.case_id);
    const details = current === null ? null : await deps.store.details(current.case_id);
    if (mail === null || current === null || details === null) {
      deps.store.settle(message, 'dropped', { reason: 'mail_gone' });
      return 'settled';
    }
    // The case's Chat first: a thread that cannot be followed to one is not worked, and not rated either.
    const chat = await deps.threadChat(ref);
    if (chat === null) {
      deps.store.settle(message, 'dropped', { reason: 'no_chat' });
      return 'settled';
    }
    // Slice 4a, part 1's sixth step — a message worked again after the owner handed its case back (ruling 15) was rated
    // and stepped when it came, and the owner has seen what that read: it is worked as a new one on the rank the case
    // has, without a second rating or step, so an anger already read does not hand the case straight back.
    const again = message.again === 1;
    // D-410 slice 10 — the customer wrote again: a reply still waiting for its time that answers an older email is
    // withdrawn now, and this message read instead (§4.1); at its time it would be anyway.
    await replaceWaitingOf(current.case_id);
    // A forged message stays in the case: its floor holds while the case does (§2).
    const sender_check: AiAutomationSenderCheck = current.forged ? 'fail' : mail.sender_check;
    const hiring = await workHiring(message, current, details.sender, mail, settings, dish.recipe_id, chat, sender_check);
    if (hiring !== undefined) return hiring;
    // D-410 slice 12e, its second part — a tenant's email takes its case into the tenant's playbook on their contract
    // before it is rated (ruling 32's "Sender is a tenant"), so its pass reads the repair whatever triage would say.
    const caseLife = again ? current.life : await tenantSwitch(current, details.sender, settings, sender_check) ?? current.life;
    let rating: AiAutomationRating | null = null;
    if (!again) {
      const rated = await rate(message, mail, settings, settings.model_source_id, caseLife.playbook);
      if (rated.retry) return 'retry';
      rating = rated.rating;
    }
    const lookalike = lookalikeOf(details.sender);
    const floors = floorsFor({ dish_id: dish.dish_id, settings, sender: details.sender, sender_check, case_id: current.case_id, lookalike });
    let rank = current.rank;
    let life = caseLife;
    let because: string | undefined;
    let nothing = false;
    // D-410 slice 12c, its third part — a company's email in an errand case that asks the owner nothing.
    let quiet = false;
    if (!again) {
      // D-410 part 5a — the playbook the email is placed in: the automation's, or its pass's when it picks per case
      // (§7.4). The case follows it, unless the owner holds it; its rank and what was read stay.
      const pick = aiAutomationPlaybookPickOf(settings);
      // D-410 slice 12a — a reply in an outreach case asking not to be written to again is read before the case moves on
      // (ruling 29): the case stays outreach, its step stops it, and its person joins the stop list. Any other reply moves
      // it to support or sales, as any email is placed.
      const stops = life.playbook === 'outreach' && rating?.variables.asked_to_stop === true;
      // Slice 12b, its third part — an invoice's case is never placed: its pass is not asked to (`rate`), so it never
      // answers 'none' or null for one, and nothing moves out of it (`switchAiAutomationCasePlaybook`).
      const placed = stops ? life.playbook : pick === 'per_case' ? rating?.playbook : pick;
      // Any other reply moves an outreach case out, even one the owner holds: to where it is placed, or to support, where
      // every case starts, when the pass placed it nowhere, found nothing in it to answer, or failed, so it is worked as a
      // first email is. Its playbook only follows up: a reply left in it could not be answered.
      const moves = life.playbook === 'outreach' && !stops && !isAiAutomationPlaybookId(placed) ? 'support' : placed;
      // Part 5c — or a booking automation's.
      if (isAiAutomationPlaybookId(moves) && moves !== life.playbook) {
        life = deps.store.switchPlaybook(current.case_id, moves) ?? life;
      }
      // An email the pass would not place is no answer: its rank is Critical (§7.4). One asking to stop is answered by
      // the stop itself.
      const unplaced = !stops && pick === 'per_case' && rating !== null && rating.playbook === null
        ? settings.booking !== undefined ? 'books' as const : true : false;
      const rated = unplaced ? null : rating?.rank ?? null;
      rank = incidentRankOf({ rated, ...(current.rated_max !== undefined ? { case_rated_max: current.rated_max } : {}), floors });
      // §8 — this email made the case Critical: the owner is told once, why included, whichever notice tells them.
      const madeCritical = rank === 'critical' && current.rank !== 'critical'
        ? rankBecause(rank, floors, rated === null, unplaced) : undefined;
      const read = readingsOf(rating?.variables ?? {}, life.playbook);
      // D-410 slice 12e, its fifth part — in a tenant's request, a detail of the repair it holds keeps its first reading:
      // a later email fills only what is still missing. The step reads this email's own readings, and a request reported
      // again is read afresh from them (below). Its seventh part — unless the tenant corrects it, in mail that passed its
      // sender check.
      const kept = life.playbook === 'tenant_request'
        ? tenantRepairReadingsKept(read, details.variables, mail.sender_check === 'pass') : read;
      await deps.store.rate(current.case_id, {
        rank, rated, forged: mail.sender_check === 'fail', variables: kept, chat_session_id: chat.chat_session_id,
      });
      // A case's only email, with nothing to answer, is not worked (§7.4): no step and no turn. Only below Important: one
      // that matters more (a tax office's demand, a scam) is worked as any email, as an automation set to Support works
      // it, and a Critical one is told to the owner (§8), so none is left unseen.
      nothing = !stops && rating?.playbook === 'none' && (rank === 'routine' || rank === 'normal')
        && deps.store.messagesOf(current.case_id, 2).length === 1;
      // Slice 4a — the case moves in its playbook on what the pass read from THIS message (§7.1, §7.2). Part 5a — with
      // whether the email passed its sender check, and the lead's variables the owner requires (§7.3).
      // Slice 12b, its third part — and whether its pass read it at all: an invoice's case gives one it could not read to
      // the owner, since it may say they paid or push back.
      const stepped = nothing ? null : deps.store.step(current.case_id, {
        kind: 'message', at: now(), read, authenticated: mail.sender_check === 'pass', ...(rating === null ? { unread: true } : {}),
      }, { sales_required: aiAutomationSalesRequired(settings), ...ownerZone() });
      if (stepped?.effects.includes('raise') === true) {
        rank = raisedIncidentRank(rank);
        deps.store.raise(current.case_id, rank);
      }
      // D-410 slice 12e, its second part — a tenant's request that was done, reported again, is a new repair read afresh:
      // what was read of the one before (where, its kind, which names the contractor) is not this one's.
      if (stepped !== null && stepped.life.playbook === 'tenant_request' && life.closed && !stepped.life.closed) {
        await deps.store.refreshVariables(current.case_id, TENANT_REQUEST_VARIABLES.map((variable) => variable.name), read);
      }
      // D-410 slice 12a — they asked not to be written to again: on the owner's stop list, with the message that asked, so
      // no outreach goes to them from anyone (Purpose, §3.2). Only the owner takes them off.
      if (stepped?.stop === true) {
        const asker = aiAutomationAddressOf(mail.from);
        try {
          deps.stopListAdd?.(asker, { dish_id: dish.dish_id, case_id: current.case_id,
            message: { record_id: message.record_id, ...(mail.subject !== undefined ? { subject: mail.subject } : {}), at: now() } });
        } catch (error) {
          log('ai automation stop list not written', { dish_id: dish.dish_id, case_id: current.case_id, error: error instanceof Error ? error.name : 'error' });
        }
        log('ai automation case stopped: asked not to be written to again', { dish_id: dish.dish_id, case_id: current.case_id });
      }
      // D-410 slice 12e, its seventh part — the contractor's email, still waiting for the owner's yes, asked again as it is
      // now when this email changed what the case holds of the repair. Not on the email that handed the repair over: its
      // ask is new. 2026-12-25 — a correction is told by that question, which says so first, and by a notice only when
      // nothing is asked again; a case just made Critical has its notice (§8), then the question.
      const openRepair = stepped !== null && stepped.repair !== true && stepped.life.playbook === 'tenant_request'
        && stepped.life.state === 'with_owner';
      const corrected = openRepair && stepped.effects.includes('surface') && !stepped.life.handed_over;
      const askedAgain = async (): Promise<boolean> =>
        await deps.tenantContractors?.changed(current.case_id, corrected) === true;
      const askedFirst = corrected && madeCritical === undefined;
      const toldByQuestion = askedFirst && await askedAgain();
      if (stepped?.lead === true && deps.askLead !== undefined) {
        // D-410 part 5b — a case that became a lead asks the owner, once (§7.3; the owner's choice, 2026-12-05: every case
        // reaching a lead). On the listed terms the automation keeps answering; asking off them, the ask says the case
        // is the owner's now, in place of the surfaced notice; in a case the owner holds, that it is theirs.
        const folded = (await deps.store.details(current.case_id))?.variables ?? {};
        deps.askLead({
          case_id: current.case_id, dish_id: dish.dish_id, chat_session_id: chat.chat_session_id, title: chat.title, rank,
          sender: details.sender, variables: folded, because: stepped.because,
          ...(stepped.effects.includes('hand_over') ? { handed_over: 'now' as const } : life.handed_over ? { handed_over: 'already' as const } : {}),
        });
      } else if (stepped?.repair === true) {
        // D-410 slice 12e, its second part — a tenant's repair goes to the owner on its own (ruling 32's "Tell the
        // owner"), once: not in the surfaced notice, since its case is not handed over.
        await tellRepair({ case_id: current.case_id, chat, rank, because: stepped.because, settings,
          ...(madeCritical !== undefined ? { critical_because: madeCritical } : {}) });
      } else if (stepped?.effects.includes('surface') === true && !toldByQuestion) {
        const folded = (await deps.store.details(current.case_id))?.variables;
        // Part 5a — a case that became a lead is surfaced as one: it is not handed over (§7.3). Part 5b — only where no
        // ask can go, and never for a case the owner holds, which the lead notice would say the automation answers.
        const lead = stepped.lead === true && !stepped.life.handed_over;
        deps.notifyCase?.({
          kind: lead ? 'lead' : 'surfaced', case_id: current.case_id, chat_session_id: chat.chat_session_id, title: chat.title,
          rank, because: stepped.because, ...(folded !== undefined ? { variables: folded } : {}),
          ...(madeCritical !== undefined ? { critical_because: madeCritical } : {}),
          // D-410 slice 12e, its seventh part — and whose the case is, as its step left it: a surfacing need not hand it over.
          ...(!stepped.life.handed_over ? { not_handed_over: stepped.life.closed ? 'closed' as const : 'answering' as const } : {}),
          ...await unconfirmedTenant(current.case_id),
        });
      } else if (rank === 'critical' && current.rank !== 'critical') {
        // §8 — a Critical case always notifies the owner, once, when it becomes Critical.
        deps.notifyCase?.({
          kind: 'critical', case_id: current.case_id, chat_session_id: chat.chat_session_id, title: chat.title, rank,
          // Slice 4b — no rating was made when the model failed, or answered that it was unsure (`rank: null`): either
          // way it did not rate it Critical, and the notice must not say it did.
          because: madeCritical ?? rankBecause(rank, floors, rated === null, unplaced),
          ...await unconfirmedTenant(current.case_id),
        });
      }
      if (stepped !== null) ({ life, because } = stepped);
      quiet = stepped !== null && stepped.life.playbook === 'errand' && !stepped.effects.includes('keep_going');
      // D-410 slice 12b — what a getting-paid case's message withdraws is a reminder still waiting: its client wrote.
      if (stepped?.effects.includes('withdraw') === true && stepped.life.playbook === 'getting_paid') {
        await deps.gettingPaid?.withdraw(current.case_id, stepped.because);
      }
      // D-410 slice 12e, its fourth part — and a rent case's: its tenant wrote.
      if (stepped?.effects.includes('withdraw') === true && stepped.life.playbook === 'rent') {
        await deps.rent?.withdraw(current.case_id, stepped.because);
      }
      if (stepped?.effects.includes('hand_over') === true) await askWaitingOf(current.case_id);
      // D-410 slice 12e, its third part — a tenant's request done: an email to its contractor, or its day to the tenant,
      // still waiting for the owner is withdrawn.
      if (stepped?.effects.includes('close') === true && stepped.life.playbook === 'tenant_request') {
        await deps.tenantContractors?.withdraw(current.case_id, stepped.because);
      }
      if (openRepair && !askedFirst) await askedAgain();
    }
    if (nothing) {
      // Closed, so it is not one of the sender's open cases, whose rank floors their next (§2); their next email in the
      // thread opens it again, and is worked.
      deps.store.closeUnworked(current.case_id);
      deps.store.settle(message, 'dropped', { reason: 'nothing_to_answer' });
      log('ai automation nothing to answer', { dish_id: dish.dish_id, case_id: current.case_id });
      return 'settled';
    }
    // A closed case's turn does not start: the playbook's conditions closed it (a confirmed fix, §7.2).
    if (life.closed) {
      deps.store.settle(message, 'dropped', { reason: 'case_closed' });
      log('ai automation case closed', { dish_id: dish.dish_id, case_id: current.case_id, ...(because !== undefined ? { because } : {}) });
      return 'settled';
    }
    // D-410 slice 12c, its third part — a company's email in an errand case that asks the owner nothing is not answered: it
    // only told them something (ruling 30). One its pass could not read went to the owner with its step's notice.
    if (quiet) {
      deps.store.settle(message, 'dropped', { reason: 'nothing_to_answer' });
      log('ai automation errand: nothing to answer', { dish_id: dish.dish_id, case_id: current.case_id });
      return 'settled';
    }
    // D-410 part 5e, step 2 — a sales case's price, worked out as its email arrives, before its turn writes (§3.9).
    const casePrice = life.playbook === 'sales'
      ? await workOutCasePrice(dish.dish_id, settings, current.case_id, ref, sender_check) : undefined;
    // The host fills the source from the dish, now, as it starts the turn: its grid included.
    // D-410 slice 6 — and the sender check of the email it works: only a sender who passed has records it may read.
    const source = aiAutomationTurnSource({ dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: current.case_id,
      incident_rank: rank, sender_check, playbook: life.playbook, ...(lookalike !== undefined ? { lookalike } : {}) });
    const sender_key = aiAutomationSenderKey(details.sender);
    // D-410 slice 10 — the sender's earlier emails whose replies were withdrawn when they wrote again, given to this turn
    // to answer too (§4.1): with its own email alone it may answer the newest and leave theirs unanswered.
    const earlier = deps.store.earlierUnanswered(current.case_id, ref).filter((one) => deps.readMail(one) !== null);
    // D-410 slice 12c, its third part — an errand case's turn is told whose errand it is: the owner's own, with a company.
    const errand = life.playbook === 'errand' ? await deps.errands?.factsOf(current.case_id) : undefined;
    // D-410 slice 12e, its second part — a tenant's request's turn is told the tenancy and what the repair still lacks.
    const tenant = life.playbook === 'tenant_request' ? await turnTenantOf(current.case_id, life, settings) : undefined;
    const text = aiAutomationTurnMessage({
      case_id: current.case_id, rank, unrated: again ? current.rated_max === undefined : rating === null, floors,
      // Written to is no word for one who only looks like somebody: the owner may have answered the copy too.
      sender_is_contact: lookalike === undefined && deps.isContact(details.sender),
      other_cases: deps.store.otherOpenCases(dish.dish_id, sender_key, current.case_id),
      // Slice 4a — a case the owner holds only drafts, and its turn is told so (ruling 15).
      ...(life.handed_over ? { held: true } : {}),
      ...(again ? { handed_back: true } : {}),
      ...(earlier.length > 0 ? { earlier: earlier.length } : {}),
      ...(errand !== undefined ? { errand } : {}),
      ...(tenant !== undefined ? { tenant } : {}),
      // D-410 part 5b, step 3 — a sales case's turn is told the owner's discount limit. Part 5e, step 2 — or its price,
      // whose lowest total holds the limit.
      ...(casePrice !== undefined
        ? { price: turnPriceOf(casePrice, settings) }
        : life.playbook === 'sales' && settings.sales?.discount_limit !== undefined
          ? { discount_limit: settings.sales.discount_limit } : {}),
    });
    let turn_id: string;
    try {
      ({ turn_id } = await deps.startTurn({
        session_id: chat.chat_session_id, title: chat.title, message: text, mail_ref: ref, source,
        model_source_id: settings.model_source_id, ...(earlier.length > 0 ? { earlier } : {}),
      }));
    } catch (error) {
      // Not tried again: a start that failed may still have queued its turn, and a second one would work the message
      // twice (D-408's preparation drops a failed start the same way).
      deps.store.settle(message, 'dropped', { reason: 'start_failed' });
      log('ai automation turn not started', { dish_id: dish.dish_id, case_id: current.case_id, error: error instanceof Error ? error.name : 'error' });
      return 'settled';
    }
    deps.store.settle(message, 'queued', { turn_id, ...(rating === null && !again ? { reason: 'unrated' } : {}) });
    if (earlier.length > 0) deps.store.carry(current.case_id, earlier, ref);
    log('ai automation turn queued', { dish_id: dish.dish_id, case_id: current.case_id, rank, unrated: rating === null && !again, again });
    return 'started';
  };

  // ── D-410 slice 12e, its third part — a contractor's answer (ruling 34) ────────────────────────────────────────────
  /** Its pass: the day they give, its time, and whether they decline, ask something or name a cost
   *  (`CONTRACTOR_REPLY_VARIABLES`, measured live before it shipped), with no notes and placed nowhere; its rank is not
   *  kept. The variables it read, and the day the email was written (the day its day is read from); null when it could
   *  not be read after its tries, `retry` when it is tried again later. Its ninth part — given `repair`, the repair a new
   *  email of theirs may be about, it reads whether it is about another job too (`CONTRACTOR_NEW_EMAIL_VARIABLES`,
   *  measured live before it shipped). */
  const rateContractorReply = async (
    reply: AiAutomationContractorReply, model: ChatModelSourceId,
    repair?: NonNullable<ReturnType<typeof aiAutomationContractorRepairRead>>,
  ): Promise<{ readonly read: Record<string, string | boolean>; readonly written_at?: number } | null | 'retry'> => {
    const ref = { slug: reply.slug, record_id: reply.record_id };
    const email = await deps.readEmail(ref);
    if (email === null) return null;
    const written = Date.parse(email.date);
    // A new thread can mention several homes. No date or decline in it can safely be applied to this repair.
    if (repair !== undefined && contractorAddressConflict(repair.home, email)) return { read: { check_address: true } };
    const variables = repair !== undefined ? CONTRACTOR_NEW_EMAIL_VARIABLES : CONTRACTOR_REPLY_VARIABLES;
    try {
      const body = await deps.call(buildAiAutomationRatingInput({
        ref, email, knowledge: [], variables, model_source_id: model, now: now(), ...(repair !== undefined ? { repair } : {}),
      }), { timeout_ms: deps.timeoutMs ?? 60_000 });
      const rating = parseAiAutomationRating(body, variables, false, false);
      if (rating === null) throw new Error('the reading was not the shape asked for');
      return { read: { ...rating.variables }, ...(Number.isFinite(written) ? { written_at: written } : {}) };
    } catch (error) {
      if (reply.attempts + 1 >= AI_AUTOMATION_RATING_ATTEMPTS) return null;
      const delay = Math.min(RETRY_MAX_MS, (deps.retryDelayMs ?? 30_000) * 2 ** reply.attempts);
      deps.store.retryContractorReply(reply, now() + delay, error instanceof Error ? error.message.slice(0, 200) : 'reading failed');
      return 'retry';
    }
  };

  /** D-410 slice 12e, its ninth part — the repair a contractor's new email is read against: the home as Rental Book holds
   *  it now, and what is wrong and where as the case holds them. Undefined when either cannot be read. */
  const contractorRepairOf = async (case_id: string, contract_id: string) => {
    const details = await deps.store.details(case_id);
    if (details === null) return undefined;
    const tenancy = await tenancyOf(contract_id);
    return aiAutomationContractorRepairRead({
      details: details.variables,
      ...(tenancy?.unit !== undefined ? { unit: tenancy.unit } : {}),
      ...(tenancy?.address !== undefined ? { address: tenancy.address } : {}),
    });
  };

  /** A contractor's answer, in the thread Recued's email to them opened: read by its own pass, then handed to its case
   *  (`tenantContractors.answered`). ⛔ Never one of the case's messages: no turn answers it, nothing it says is rated
   *  into the case, and it withdraws nothing of the tenant's. One from an address other than the one Recued emailed, or
   *  that did not pass its sender check, is not read at all: the owner is told of it. Held while its automation is
   *  paused, no attempt counted. D-410 slice 12e, its sixth part — or in a new email of theirs, its thread joined by their
   *  address (`by_address`): read the same, and told as such (`new_email`). Its ninth part — read against the repair
   *  Recued asked them about, as Rental Book holds its home now and the case holds what is wrong
   *  (`aiAutomationContractorRepairRead`), for whether it is about another job; with neither, read as before. */
  const workContractorReply = async (reply: AiAutomationContractorReply): Promise<'settled' | 'retry' | 'held'> => {
    const dish = deps.dishById(reply.dish_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings === undefined || deps.tenantContractors === undefined) {
      deps.store.settleContractorReply(reply, 'dropped', 'not_switched_over');
      return 'settled';
    }
    if (settings.paused === true) {
      deps.store.retryContractorReply(reply, now() + HELD_RECHECK_MS, null, false);
      return 'held';
    }
    const ref = { slug: reply.slug, record_id: reply.record_id };
    const mail = deps.readMail(ref);
    const held = deps.store.caseById(reply.case_id);
    // D-410 slice 12e, its sixth part — a thread their address joined may be one an email with no thread id is alone in.
    const thread = mail === null ? null : deps.store.contractorThreadOf(threadKeyOf(ref, mail.thread_id));
    if (mail === null || held === null || held.life.playbook !== 'tenant_request' || thread === null || thread.case_id !== held.case_id) {
      deps.store.settleContractorReply(reply, 'dropped', mail === null ? 'mail_gone' : 'not_its_thread');
      return 'settled';
    }
    const other_sender = !thread.sentTo(aiAutomationAddressOf(mail.from));
    const authenticated = mail.sender_check === 'pass';
    let read: Record<string, string | boolean> = {};
    let at = now();
    let unread = false;
    if (!other_sender && authenticated) {
      const model = settings.model_source_id;
      const repair = model !== undefined && thread.by_address ? await contractorRepairOf(held.case_id, held.life.contract_id) : undefined;
      const rated = model === undefined ? null : await rateContractorReply(reply, model, repair);
      if (rated === 'retry') return 'retry';
      if (rated === null) unread = true;
      else {
        read = rated.read;
        // Its day is read from the day the email was written, whenever it is worked: never a later one, nor the future.
        if (rated.written_at !== undefined && rated.written_at <= at) at = rated.written_at;
      }
    }
    await deps.tenantContractors.answered(held.case_id, {
      at, read, authenticated, thread,
      ...(other_sender ? { other_sender: true } : {}),
      ...(unread ? { unread: true } : {}),
      ...(thread.by_address ? { new_email: true } : {}),
    });
    deps.store.settleContractorReply(reply, 'done', other_sender ? 'other_sender' : !authenticated ? 'unchecked' : unread ? 'unread' : undefined);
    log('ai automation contractor answer worked', { dish_id: dish.dish_id, case_id: held.case_id, other_sender, authenticated, unread });
    return 'settled';
  };

  /** One pass over the due messages. `held`: Pause-AI or a locked vault stopped it, and nothing was counted against the
   *  messages it did not reach. */
  /** Slice 4a — a case's timer came due (§7.2): a reminder turn after 2 days of waiting, a close after 7. Held while
   *  its automation is paused or switched back, and looked at again later. */
  /** D-410 slice 12a — an outreach case's timer (§7.5; ruling 29). Its person on the stop list: no follow-up can go to
   *  them, so the case stops before any model is asked. Otherwise its step asks for a follow-up, and the case's turn
   *  writes it on the owner's own watched message, in its thread's Chat. */
  const followUpDue = async (
    held: AiAutomationCase, dish: AiAutomationDish, settings: DishAiAutomation,
  ): Promise<'started' | 'settled' | 'held'> => {
    const details = await deps.store.details(held.case_id);
    const person = details === null ? '' : aiAutomationAddressOf(details.sender);
    let listed: ContactStopListEntry | undefined;
    try {
      if (deps.stopListed === undefined) throw new Error('no stop list');
      listed = deps.stopListed(person);
    } catch {
      // Not read, not checked: the follow-up waits until the list can be read.
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    if (listed !== undefined) {
      deps.store.stopOutreach(held.case_id);
      log('ai automation follow-up stopped: on the stop list', { dish_id: dish.dish_id, case_id: held.case_id });
      return 'settled';
    }
    // The case follows its watch (ruling 29): one that ended, or an automation that no longer follows it up, ends the
    // case; one D-408 holds for the owner's look holds the follow-up until the conversation is clear. Read before the
    // timer steps, so a follow-up held is asked for once it may go.
    const outreachLife = held.life;
    if (outreachLife.playbook !== 'outreach') return 'settled';
    let watch: AiAutomationWatchGiven | null;
    try {
      watch = await deps.outreach?.watchOf(outreachLife.watch_id) ?? null;
    } catch {
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    const ends = outreachEnds(dish.dish_id, watch);
    if (ends !== undefined || watch === null) {
      deps.store.endOutreach(held.case_id, ends === 'replied');
      log('ai automation follow-ups ended', { dish_id: dish.dish_id, case_id: held.case_id, because: ends ?? 'watch_ended' });
      return 'settled';
    }
    if (watch.standing === 'attention') {
      deps.store.deferTimer(held.case_id, now() + OUTREACH_ATTENTION_RECHECK_MS);
      return 'held';
    }
    const stepped = deps.store.step(held.case_id, { kind: 'timer', at: now() });
    if (stepped === null || !stepped.effects.includes('remind') || stepped.life.playbook !== 'outreach') {
      if (stepped?.effects.includes('close') === true) {
        log('ai automation case closed', { dish_id: dish.dish_id, case_id: held.case_id, because: stepped.because });
      }
      return 'settled';
    }
    const life = stepped.life;
    const chat = await deps.threadChat(watch.mail_ref);
    if (chat === null) return 'settled';
    deps.store.attachChat(held.case_id, chat.chat_session_id);
    const source = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank,
      // The owner's own message: nobody else's mail to check.
      sender_check: 'pass',
    });
    try {
      await deps.startTurn({
        session_id: chat.chat_session_id, title: chat.title, mail_ref: watch.mail_ref, source, model_source_id: settings.model_source_id!,
        message: aiAutomationFollowUpMessage({ case_id: held.case_id, rank: held.rank, follow_up: life.follow_ups + 1,
          of: OUTREACH_TIMING.follow_ups, days: Math.round(OUTREACH_TIMING.follow_up_after_ms / 86_400_000) }),
      });
    } catch (error) {
      log('ai automation follow-up not started', { dish_id: dish.dish_id, case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return 'settled';
    }
    log('ai automation follow-up queued', { dish_id: dish.dish_id, case_id: held.case_id, follow_up: life.follow_ups + 1 });
    return 'started';
  };

  /** D-410 slice 12a — each watch the owner gave their automation, opened as its outreach case (ruling 29): keyed by the
   *  watch's thread, as its person's reply will be, so the reply lands in it. A watch with no thread id to key it by, or
   *  no one person it waits for, is not followed, nor one on a thread another case holds: each keeps D-408's draft. */
  const followWatches = async (): Promise<number> => {
    if (deps.outreach === undefined || deps.isPaused()) return 0;
    let opened = 0;
    for (const watch of await deps.outreach.watches()) {
      if (watch.thread_id === null || watch.recipient === undefined) continue;
      if (watch.standing === 'replied' || watch.standing === 'ended') continue;
      const dish = followerDish(watch.mail_ref.slug);
      if (dish === undefined) continue;
      const result = await deps.store.openOutreachCase({
        dish_id: dish.dish_id, thread_key: threadKeyOf(watch.mail_ref, watch.thread_id), sender: watch.recipient,
        slug: watch.mail_ref.slug, thread_id: watch.thread_id, watch_id: watch.watch_id, sent_at: watch.sent_at,
      });
      if (result.opened) {
        opened += 1;
        log('ai automation follows up a watch', { dish_id: dish.dish_id, case_id: result.case.case_id });
      }
    }
    // And each open case whose watch ended, or whose automation no longer follows it up, ends: no follow-up goes after.
    // A watch that cannot be read now is left for the next sweep.
    for (const open of deps.store.openOutreachCases()) {
      let watch: AiAutomationWatchGiven | null;
      try { watch = await deps.outreach.watchOf(open.watch_id); } catch { continue; }
      const ends = outreachEnds(open.dish_id, watch);
      if (ends !== undefined && deps.store.endOutreach(open.case_id, ends === 'replied') !== null) {
        log('ai automation follow-ups ended', { dish_id: open.dish_id, case_id: open.case_id, because: ends });
      }
    }
    if (opened > 0) schedule(false);
    return opened;
  };

  /** D-410 slice 12a — does an automation hold this watch, following it up itself (ruling 29)? Its open outreach case for
   *  this watch, on its thread, in an automation whose follow-ups are still on. D-408 makes no draft of its own only then. */
  const holdsWatch = (watch: { readonly id: string; readonly mail_ref: { readonly slug: string; readonly record_id: string } }): boolean => {
    const ref = { slug: watch.mail_ref.slug, record_id: watch.mail_ref.record_id };
    const mail = deps.readMail(ref);
    if (mail === null || mail.thread_id === null) return false;
    const held = deps.store.caseByThread(threadKeyOf(ref, mail.thread_id));
    if (held === null || held.life.playbook !== 'outreach' || held.life.watch_id !== watch.id || held.life.closed) return false;
    const dish = deps.dishById(held.dish_id);
    return dish !== undefined && dish.enabled !== false && settingsOf(dish)?.follows_up === true;
  };

  const timerDue = async (held: AiAutomationCase): Promise<'started' | 'settled' | 'held'> => {
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings === undefined || settings.paused === true || settings.model_source_id === undefined) {
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    // D-410 slice 12a — an outreach case's follow-up has its own path, on the owner's watched message.
    if (held.life.playbook === 'outreach') return followUpDue(held, dish, settings);
    // D-410 slice 12b — and a getting-paid case's reminder its own, decided at the case: no turn writes it.
    if (held.life.playbook === 'getting_paid') {
      if (deps.gettingPaid !== undefined) return deps.gettingPaid.timer(held);
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    // D-410 slice 12e, its fourth part — and a rent case's reminder its own, asked of the owner every time (ruling 34).
    if (held.life.playbook === 'rent') {
      if (deps.rent !== undefined) return deps.rent.timer(held);
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    // D-410 slice 12c — and an errand case's ask its own: it asks the owner, and no turn runs.
    if (held.life.playbook === 'errand') {
      if (deps.errands !== undefined) return deps.errands.timer(held);
      deps.store.deferTimer(held.case_id, now() + HELD_RECHECK_MS);
      return 'held';
    }
    // D-410 slice 12e, its second part — and a tenant's repair still missing its details after 2 days goes to the owner
    // with what the tenant has said (ruling 32's "Tell the owner"): its notice, and no turn.
    if (held.life.playbook === 'tenant_request') {
      const stepped = deps.store.step(held.case_id, { kind: 'timer', at: now() });
      // D-410 slice 12e, its third part — the contractor silent for 2 days: told to the owner, once (ruling 34).
      if (stepped?.life.playbook === 'tenant_request' && stepped.life.repair_review === 'completion'
        && stepped.effects.includes('withdraw')) {
        await deps.tenantContractors?.withdraw(held.case_id,stepped.because);
        return 'settled';
      }
      if (stepped?.contractor === 'late') {
        await deps.tenantContractors?.late(held.case_id);
        return 'settled';
      }
      if (stepped?.repair !== true) return 'settled';
      const newest = deps.store.newestMessageOf(held.case_id);
      const chat = newest === null ? null : await deps.threadChat({ slug: newest.slug, record_id: newest.record_id });
      if (chat === null) {
        log('ai automation repair not told: its thread has no Chat', { dish_id: dish.dish_id, case_id: held.case_id });
        return 'settled';
      }
      await tellRepair({ case_id: held.case_id, chat, rank: held.rank, because: stepped.because, settings });
      log('ai automation repair told to the owner', { dish_id: dish.dish_id, case_id: held.case_id, because: stepped.because });
      return 'settled';
    }
    const stepped = deps.store.step(held.case_id, { kind: 'timer', at: now() });
    if (stepped === null || !stepped.effects.includes('remind')) {
      if (stepped?.effects.includes('close') === true) {
        log('ai automation case closed', { dish_id: dish.dish_id, case_id: held.case_id, because: stepped.because });
      }
      return 'settled';
    }
    // The reminder follows up the case's newest message, in its Chat, under the source the host fills now.
    const newest = deps.store.newestMessageOf(held.case_id);
    if (newest === null || held.chat_session_id === null) return 'settled';
    const ref = { slug: newest.slug, record_id: newest.record_id };
    // What it reminds them of is in the last reply that went to them: with none to read, nothing can say that they need
    // one. A mailbox that does not read its sent mail has none; nor has a wait that began when the owner wrote in the
    // thread to somebody else.
    if (repliedTo(ref) === null) {
      log('ai automation reminder not made: no reply to its sender to read', { dish_id: dish.dish_id, case_id: held.case_id });
      return 'settled';
    }
    const chat = await deps.threadChat(ref);
    if (chat === null) return 'settled';
    // D-410 slice 6 — the newest email's sender check, failed for good once a message in the case was forged (§2).
    const newestMail = deps.readMail(ref);
    const newestCheck = held.forged ? 'fail' as const : newestMail?.sender_check ?? 'unknown';
    const lookalike = newestMail === null ? undefined : lookalikeOf(newestMail.from);
    const source = aiAutomationTurnSource({
      dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id: held.case_id, incident_rank: held.rank,
      sender_check: newestCheck, ...(lookalike !== undefined ? { lookalike } : {}),
    });
    const settled = held.life.waiting_since === undefined ? [] : await deps.gettingPaid?.settledSince(held.sender_key, held.life.waiting_since) ?? [];
    try {
      await deps.startTurn({
        session_id: chat.chat_session_id, title: chat.title, mail_ref: ref, source, model_source_id: settings.model_source_id,
        message: aiAutomationReminderMessage({ case_id: held.case_id, rank: held.rank, settled }),
      });
    } catch (error) {
      log('ai automation reminder not started', { dish_id: dish.dish_id, case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return 'settled';
    }
    log('ai automation reminder queued', { dish_id: dish.dish_id, case_id: held.case_id });
    return 'started';
  };

  const pass = async (): Promise<{ held: boolean }> => {
    let started = 0;
    // Slice 4b — per automation: each notice names its own.
    const unrated = new Map<string, number>();
    const unworked = new Map<string, AiAutomationUnworkedEmail[]>();
    /** An email that settled with no turn, for its automation's notice. One in a case the owner holds is theirs already. */
    const noteUnworked = (email: { readonly dish_id: string; readonly case_id: string; readonly slug: string; readonly record_id: string }): void => {
      const current = deps.store.caseById(email.case_id);
      if (current === null || current.life.handed_over) return;
      const subject = deps.readMail({ slug: email.slug, record_id: email.record_id })?.subject?.trim();
      unworked.set(email.dish_id, [...unworked.get(email.dish_id) ?? [], { case_id: email.case_id,
        ...(current.chat_session_id !== null ? { chat_session_id: current.chat_session_id } : {}),
        ...(subject !== undefined && subject !== '' ? { subject } : {}) }]);
    };
    let held = false;
    for (const message of deps.store.due(20)) {
      if (stopped || started >= STARTS_PER_PASS) break;
      if (deps.isPaused()) { held = true; break; }
      try { deps.store.assertUnlocked(); } catch { held = true; break; }
      try {
        const outcome = await work(message);
        const worked = deps.store.message(message.dish_id, message.slug, message.record_id);
        if (outcome === 'started') {
          started++;
          if (worked?.reason === 'unrated') unrated.set(message.dish_id, (unrated.get(message.dish_id) ?? 0) + 1);
        } else if (worked?.state === 'dropped' && UNWORKED.has(worked.reason ?? '')) noteUnworked(message);
      } catch (error) {
        // One message failing before its turn could start must not stop the others: tried again later, a few times.
        log('ai automation message not worked', { error: error instanceof Error ? error.name : 'error' });
        if (message.attempts + 1 >= AI_AUTOMATION_WORK_ATTEMPTS) {
          deps.store.settle(message, 'dropped', { reason: 'not_worked' });
          noteUnworked(message);
        } else deps.store.retry(message, now() + Math.min(RETRY_MAX_MS, (deps.retryDelayMs ?? 30_000) * 2 ** message.attempts), 'not worked');
      }
    }
    // D-410 slice 12e, its third part — contractors' answers waiting for their pass: a few each pass, each one model call.
    for (const reply of held ? [] : deps.store.dueContractorReplies(CONTRACTOR_REPLIES_PER_PASS)) {
      if (stopped) break;
      if (deps.isPaused()) { held = true; break; }
      try { deps.store.assertUnlocked(); } catch { held = true; break; }
      try {
        await workContractorReply(reply);
      } catch (error) {
        log('ai automation contractor answer not worked', { error: error instanceof Error ? error.name : 'error' });
        if (reply.attempts + 1 >= AI_AUTOMATION_WORK_ATTEMPTS) {
          deps.store.settleContractorReply(reply, 'dropped', 'not_worked');
          noteUnworked(reply);
        } else {
          deps.store.retryContractorReply(reply, now() + Math.min(RETRY_MAX_MS, (deps.retryDelayMs ?? 30_000) * 2 ** reply.attempts),
            'not worked');
        }
      }
    }
    for (const due of held ? [] : deps.store.dueTimers(20)) {
      if (stopped || started >= STARTS_PER_PASS) break;
      if (deps.isPaused()) { held = true; break; }
      try { deps.store.assertUnlocked(); } catch { held = true; break; }
      try {
        if (await timerDue(due) === 'started') started++;
      } catch (error) {
        // Looked at again later; a timer that keeps failing never stops the worker.
        log('ai automation timer not run', { error: error instanceof Error ? error.name : 'error' });
        deps.store.deferTimer(due.case_id, now() + HELD_RECHECK_MS);
      }
    }
    if (deps.caseStep && !held && deps.store.caseSteps.next() !== undefined) {
      for (let i = 0; !stopped && i < 20; i++) {
        if (deps.isPaused()) { held = true; break; }
        try { deps.store.assertUnlocked(); } catch { held = true; break; }
        const item = deps.store.caseSteps.take();
        if (item === undefined) break;
        if (!item) continue;
        try { await deps.caseStep(item); }
        catch { log('case follow-up could not be delivered', { case_id: item.case_id, event: item.milestone }); }
      }
    }
    for (const [dish_id, count] of unrated) deps.notifyUnrated?.(dish_id, count);
    for (const [dish_id, emails] of unworked) deps.notifyUnworked?.(dish_id, emails);
    // D-410 slice 10, part 2 — Notify first's items: a notice sent, a call let go or made to ask, as each one's time
    // comes. A pause does not hold them: an item whose time comes during one asks instead (§15.3). A locked vault does.
    if (!stopped && notifyFirst !== undefined && (notifyFirst.nextAt() ?? Infinity) <= now()) {
      let unlocked = true;
      try { deps.store.assertUnlocked(); } catch { unlocked = false; }
      if (unlocked) await notifyFirst.pass();
      else held = true;
    }
    // D-410 slice 10 — each batch kept past an automation's limits whose hour is up is asked about; while Recued is
    // paused or the vault is locked, it waits as everything else here does.
    if (!stopped && [...pastLimitBatches.values()].some((batch) => batch.due_at <= now())) {
      let ready = !held && !deps.isPaused();
      if (ready) {
        try { deps.store.assertUnlocked(); } catch { ready = false; }
      }
      if (ready) await askKeptBatches();
      else held = true;
    }
    return { held };
  };

  /** D-410 slice 10 — ask about each batch whose hour is up: one approval for its calls (`raiseKept`). A call whose ask
   *  the automation withdrew meanwhile (its owner answered the thread, or took the case over), or that was answered on
   *  its card, is left out; one that could not be asked waits for a later pass. */
  const askKeptBatches = async (): Promise<void> => {
    for (const [automation_id, batch] of [...pastLimitBatches]) {
      if (stopped || batch.due_at > now()) continue;
      pastLimitBatches.delete(automation_id);
      const calls = batch.calls.filter((call) => {
        const action = deps.store.actionByHold(call.run_id);
        return action === null || action.outcome === undefined;
      });
      if (calls.length === 0) continue;
      pastLimitAsked.set(automation_id, now());
      let raised = new Set<string>();
      try {
        raised = new Set((await deps.raiseKept!(calls)).map((call) => call.run_id));
      } catch (error) {
        log('ai automation batch past its limits not asked', {
          dish_id: automation_id, error: error instanceof Error ? error.name : 'error',
        });
      }
      const left = calls.filter((call) => !raised.has(call.run_id));
      log('ai automation batch past its limits asked', { dish_id: automation_id, asked: raised.size, left: left.length });
      if (left.length === 0) continue;
      // Not asked: tried again shortly, with any call kept since.
      const since = pastLimitBatches.get(automation_id)?.calls ?? [];
      pastLimitBatches.set(automation_id, { calls: [...left, ...since], due_at: now() + HELD_RECHECK_MS });
    }
  };

  /** D-410 slice 10 — a call held past its automation's limits (§4, §5; ruling 11): the first of its hour asks on its own,
   *  at once, so the owner learns the automation reached a limit as it does (false: its hold raises its own ask). Each
   *  after it in that hour is kept (true), and asked about with the rest of its batch when the hour is up: one approval
   *  listing them all, never one ask each. Kept in memory: a server stopped with a batch kept raises each call's own
   *  ask as it starts again (the hold sweep), never fewer asks than calls. */
  const keepPastLimit = (automation_id: string, call: RoundMember): boolean => {
    if (deps.raiseKept === undefined || stopped) return false;
    const at = now();
    const batch = pastLimitBatches.get(automation_id);
    if (batch !== undefined) {
      batch.calls.push(call);
      return true;
    }
    const last = pastLimitAsked.get(automation_id);
    if (last === undefined || at - last >= AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS) {
      pastLimitAsked.set(automation_id, at);
      return false;
    }
    pastLimitBatches.set(automation_id, { calls: [call], due_at: last + AI_AUTOMATION_PAST_LIMIT_ASK_EVERY_MS });
    schedule(false);
    return true;
  };

  /** D-410 slice 10 — a kept call whose card the owner answers before its batch is asked about: it leaves the batch,
   *  and its own ask goes out now for the answer to go through, so every answer to a held call answers its ask. False
   *  when it is not kept here, or its ask could not be raised: it stays in its batch. */
  const raiseKeptNow = async (run_id: string): Promise<boolean> => {
    for (const [automation_id, batch] of deps.raiseKept === undefined ? [] : pastLimitBatches) {
      const at = batch.calls.findIndex((call) => call.run_id === run_id);
      if (at < 0) continue;
      const [call] = batch.calls.splice(at, 1);
      if (batch.calls.length === 0) pastLimitBatches.delete(automation_id);
      let raised = false;
      try {
        raised = (await deps.raiseKept!([call!])).some((one) => one.run_id === run_id);
      } catch (error) {
        log('ai automation call past its limits not asked', {
          dish_id: automation_id, error: error instanceof Error ? error.name : 'error',
        });
      }
      if (!raised) {
        const kept = pastLimitBatches.get(automation_id);
        if (kept !== undefined) kept.calls.push(call!);
        else pastLimitBatches.set(automation_id, { calls: [call!], due_at: batch.due_at });
      }
      return raised;
    }
    // D-410 slice 10 — or a call waiting for its time: it asks at once, its notice closed (`askNow`).
    return notifyFirst !== undefined && await notifyFirst.askNow(run_id).catch(() => false);
  };

  // ── Notify first (slice 10, part 2; §4.1, §15.3, §15.5) ─────────────
  /** What a Notify first item's time finds: its case taken over withdraws it; its case a no handed over, a pause, Auto
   *  off, or a cell that no longer lets it go at its case's rank now makes it ask instead (§7, §15.3, §4.1); else it
   *  goes. */
  /** D-410 slice 10 — a reply the customer wrote past (§4.1): a message came into its case after the email it answers,
   *  or a reminder follows up, so a newer message from the customer replaces it. Only a reply names an email in what it
   *  settles; any other call is not one. 2026-12-27 — nor is a candidate's answer (§12f): each of their emails has a reply of
   *  its own, a line of the owner's notes, so a later email replaces none. */
  const answersOlder = (action: Pick<AiAutomationAction, 'case_id' | 'settles'>): boolean => {
    if (action.settles === undefined) return false;
    const email = aiAutomationReplySettlesEmail(action.settles);
    return email !== null && deps.store.newerMessageThan(action.case_id, email)
      && !(action.settles === aiAutomationReplySettles('reply', email)
        && deps.store.caseById(action.case_id)?.life.playbook === 'hiring');
  };

  /** 2026-12-27 — whether what replaces such a reply takes its email over too, so it can be withdrawn (§4.1): the turn on
   *  their newer message is still to come, and is given both (`turnBegins`); they closed the case; or it is a reminder,
   *  which their writing ends. Where none does, a reply withdrawn is an email nobody answers: it asks the owner instead. */
  const newerAnswersIt = (action: Pick<AiAutomationAction, 'case_id' | 'settles'>): boolean => {
    const email = action.settles === undefined ? null : aiAutomationReplySettlesEmail(action.settles);
    return email !== null && (action.settles !== aiAutomationReplySettles('reply', email)
      || deps.store.caseById(action.case_id)?.life.closed === true || deps.store.newerTurnToCome(action.case_id, email));
  };

  /** What the reply a held call sends settles (`aiAutomationReplySettles`), read from the call itself: its log entry comes
   *  after it is kept. Undefined for any other call, a reminder's and a follow-up's among them. */
  const replySettledBy = (raw: RoundMember['checkpoint']['raw_op']): string | undefined => {
    const args = raw?.operation === AI_AUTOMATION_REPLY_TOOL ? raw.op_args : undefined;
    const answers = args?.answers as { readonly slug?: unknown; readonly record_id?: unknown } | null | undefined;
    return args === undefined || args.reminder === true || args.follow_up === true || typeof answers?.slug !== 'string'
      || typeof answers.record_id !== 'string' ? undefined
      : aiAutomationReplySettles('reply', { slug: answers.slug, record_id: answers.record_id });
  };

  const recheckNotify = (item: AiAutomationNotifyItem): AiAutomationNotifyRecheck => {
    const held = deps.store.caseById(item.case_id);
    if (held === null) return { kind: 'ask', why: 'its case could not be read' };
    // Taken over, the owner said they will not have it (ruling 15).
    if (held.life.handed_over && held.life.taken_over === true) return { kind: 'withdraw', reason: 'taken_over' };
    // A reply the customer wrote past: the turn on their newer message, still to come, answers both (§4.1). 2026-12-27 —
    // with none to come, nobody else would answer its email.
    const action = deps.store.actionByHold(item.hold_run_id);
    if (action !== null && answersOlder(action)) {
      return newerAnswersIt(action) ? { kind: 'withdraw', reason: 'newer_message' } : { kind: 'ask', why: NOTIFY_FIRST_WROTE_AGAIN };
    }
    // Handed over by a no, it asks: a no hands a case over without withdrawing what it asked, so the owner may still
    // approve it, and nothing in it goes on its own (§7).
    if (held.life.handed_over) return { kind: 'ask', why: NOTIFY_FIRST_HANDED_OVER };
    if (action?.tool_name === 'case.reply' && awaitingLateContractor(held.life)) return { kind: 'ask', why: REVIEW_DELAY };
    const settings = settingsOf(deps.dishById(item.dish_id));
    if (settings === undefined) return { kind: 'ask', why: 'its automation is no longer switched on' };
    if (deps.isPaused()) return { kind: 'ask', why: 'Recued was paused when its time came' };
    if (settings.paused === true) return { kind: 'ask', why: 'its automation was paused when its time came' };
    const decided = action?.grid;
    if (decided === undefined) return { kind: 'ask', why: 'what let it wait for its time could not be read' };
    if (!(deps.notifyFirst?.autoOn?.(item.dish_id) ?? decided.rehearsal !== true)) {
      return { kind: 'ask', why: 'Auto was off when its time came' };
    }
    const cell = gridCells(settings.grid)[held.rank][decided.action_rank - 1];
    if (cell !== 'notify_first' && cell !== 'auto') {
      return { kind: 'ask', why: `its case is ${incidentRankWords(held.rank)} now, where this asks first` };
    }
    return { kind: 'go' };
  };

  const notifyFirst = deps.notifyFirst === undefined ? undefined : createAiAutomationNotifyFirst({
    store: deps.store, block: deps.notifyFirst.block, holds: deps.notifyFirst.holds,
    askChannels: deps.notifyFirst.askChannels, recheck: recheckNotify,
    ...(deps.notifyFirst.isQuiet !== undefined ? { isQuiet: deps.notifyFirst.isQuiet } : {}),
    ...(deps.notifyFirst.messageOn !== undefined ? { messageOn: deps.notifyFirst.messageOn } : {}),
    ...(deps.notifyFirst.messageAt !== undefined ? { messageAt: deps.notifyFirst.messageAt } : {}),
    ...(deps.notifyFirst.caseLink !== undefined ? { caseLink: deps.notifyFirst.caseLink } : {}),
    withdrawHold: async (item, reason) => {
      const action = deps.store.actionByHold(item.hold_run_id);
      return action !== null && (await withdrawOne(action, reason)).withdrawn;
    },
    now, log,
  });
  // Its answers wired at composition, so a notice sent before a restart is answerable after it.
  notifyFirst?.register();

  /** D-410 slice 10 — keep a call held for its time (Notify first) as an item: its hold's keeper (`deferAsk`). True when
   *  kept, its ask not raised: its notice goes in the next pass, or, for one timed for a message (`timing`, step 2d), in
   *  that message. False ⇒ it asks at once. */
  const keepNotifyFirst = (
    automation_id: string, call: RoundMember, wait_ms: number, timing?: NotifyFirstTiming, deadline_at?: number,
  ): boolean => {
    if (notifyFirst === undefined || stopped) return false;
    const kept = notifyFirst.keep(automation_id, call, wait_ms, timing, deadline_at);
    if (kept) kick();
    return kept;
  };

  /** D-410 slice 10 — the gate's keeper for a call its decision says waits for its time (`GridDecision.notify_first`,
   *  §4.1): kept as an item for the short wait its grid set, or, step 2d, for "Your day" or Close the day, to go an hour
   *  after that message reaches the owner (`NOTIFY_FIRST_AFTER_MESSAGE_MS`). The gate keeps one for a message only while
   *  the message reaches them (`messageOn`). Step 2d: one that must go by a booking's time (`notifyFirstDeadlineOf`) is
   *  kept only when it would go before that time; else it asks at once. */
  const keepForItsTime = (decision: GridDecision, call: RoundMember): boolean => {
    const itsTime = decision.notify_first;
    if (itsTime === undefined) return false;
    const raw = call.checkpoint.raw_op;
    const case_id = aiAutomationOf(raw?.execution_source)?.case_id;
    const life = case_id === undefined ? undefined : deps.store.caseById(case_id)?.life;
    // 2026-12-27 — a reply written once the turn on their newer message had begun (after the owner's yes to a booking, say)
    // knows nothing of that message, and no turn is left to answer both: the owner reads it first.
    const settles = replySettledBy(raw);
    if (case_id !== undefined && settles !== undefined && answersOlder({ case_id, settles })
      && !newerAnswersIt({ case_id, settles })) return false;
    const deadline = notifyFirstDeadlineOf({ raw_op: raw, booking: life?.booking, now: now() });
    if (itsTime.timing === 'short_wait') {
      const wait_ms = itsTime.wait_minutes * 60_000;
      if (deadline !== undefined && now() + wait_ms >= deadline) return false;
      return keepNotifyFirst(decision.automation_id, call, wait_ms, undefined, deadline);
    }
    if (itsTime.timing === 'your_day' || itsTime.timing === 'close_the_day') {
      if (deadline !== undefined) {
        let at: number | null = null;
        try {
          at = deps.notifyFirst?.messageAt?.(itsTime.timing) ?? null;
        } catch {
          at = null;
        }
        if (at === null || at + NOTIFY_FIRST_AFTER_MESSAGE_MS >= deadline) return false;
      }
      return keepNotifyFirst(decision.automation_id, call, NOTIFY_FIRST_AFTER_MESSAGE_MS, itsTime.timing, deadline);
    }
    return false;
  };

  /** D-410 slice 10, step 2d — whether the message of `timing` goes now and reaches the owner on a channel of theirs
   *  besides the app, so a call timed for it can wait for it (§4.1). While it does not, such a call asks as any ask
   *  does. The short wait has no message. Never throws: one that cannot be read is false. */
  const messageOn = async (timing: NotifyFirstTiming): Promise<boolean> => {
    const on = deps.notifyFirst?.messageOn;
    if (notifyFirst === undefined || stopped || timing === 'short_wait' || on === undefined) return false;
    try {
      return await on(timing) === true;
    } catch {
      return false;
    }
  };

  const kick = (): void => {
    if (stopped) return;
    if (running) { again = true; return; }
    let held = false;
    running = pass().then((outcome) => { held = outcome.held; }, () => { held = true; }).finally(() => {
      running = undefined;
      if (again && !held) { again = false; kick(); } else { again = false; schedule(held); }
    });
  };

  // A missing diagnostic must never change whether a rule works an email.
  const recordSkip = (id: string, ref: { slug: string; record_id: string }, reason: AiAutomationHandReason) => {
    try {
      deps.store.assertUnlocked();
      deps.store.live.skip(id, ref.slug, ref.record_id, deps.mailboxIncarnation?.(ref.slug) ?? undefined, HAND_WORDS[reason]);
    } catch { log('automation skip reason unavailable', { dish_id: id }); }
  };

  // ── The step ───────────────────────────────────────────────────
  const hand = async (input: {
    slug: string; record_id: string; origin_execution_source?: ExecutionSource; recipe_id?: string;
  }): Promise<AiAutomationHandResult> => {
    const origin = input.origin_execution_source;
    const trigger_id = origin?.channel === 'reactive' ? origin.trigger_id : undefined;
    if (trigger_id === undefined || isAiAutomationTurnSource(origin)) return result('not_handled', 'not_from_trigger');
    const dish = deps.dishOfTrigger(trigger_id);
    const settings = settingsOf(dish);
    if (dish === undefined || settings === undefined) return result('not_handled', 'not_switched_over');
    const skip = (reason: AiAutomationHandReason, stoodDown = false) => {
      recordSkip(dish.dish_id, input, reason);
      return result(stoodDown ? 'stood_down' : 'not_handled',reason);
    };
    if (settings.inbox && settings.inbox.slug !== input.slug) return skip('wrong_inbox');
    if (settings.model_source_id === undefined) return skip('model_unset');
    const ref = { slug: input.slug, record_id: input.record_id };
    const mail = deps.readMail(ref);
    if (mail === null) return result('not_handled', 'mail_gone');
    if (settings.draft_only && (!dish.created_at || !mail.received_at || mail.received_at <= dish.created_at))
      return skip('before_start', true);
    const declined = declines(settings, mail, ref);
    if (declined !== null) return skip(declined);
    deps.store.assertUnlocked();
    const unplaced = contractorUnplaced(dish, ref, mail);
    if (unplaced !== undefined) {
      if (deps.tenantContractors !== undefined && deps.store.noteContractorUnplaced(dish.dish_id, ref.slug, ref.record_id)) {
        await deps.tenantContractors.unplaced({
          dish_id: dish.dish_id, sender: aiAutomationAddressOf(mail.from), case_ids: unplaced.map((repair) => repair.case_id),
        });
      }
      log('ai automation left a contractor\'s new email to the owner', { dish_id: dish.dish_id, repairs: unplaced.length });
      return skip('contractor_unplaced');
    }
    const claim = await deps.store.claim({
      thread_key: threadKeyOf(ref, mail.thread_id), dish_id: dish.dish_id, sender: aiAutomationAddressOf(mail.from),
      slug: ref.slug, thread_id: mail.thread_id, sender_passed: mail.sender_check === 'pass',
    });
    if (claim.holder !== dish.dish_id) {
      log('ai automation stood down: another automation works this thread', { dish_id: dish.dish_id, holder: claim.holder });
      return skip('thread_held', true);
    }
    // D-410 slice 12e, its third part — an answer in the thread Recued's email to a contractor opened is its tenant's
    // request's, read by a pass of its own: never one of the case's messages, which are the tenant's (ruling 34).
    const contractorThread = deps.store.contractorThreadOf(threadKeyOf(ref, mail.thread_id));
    if (contractorThread !== null && contractorThread.case_id === claim.case.case_id) {
      deps.store.enqueueContractorReply({ dish_id: dish.dish_id, slug: ref.slug, record_id: ref.record_id, case_id: claim.case.case_id });
      kick();
      return result('handed', null, claim.case.case_id);
    }
    deps.store.enqueue({ dish_id: dish.dish_id, slug: ref.slug, record_id: ref.record_id, case_id: claim.case.case_id });
    kick();
    return result('handed', null, claim.case.case_id);
  };

  /** The trigger dispatcher's check, per rule and mail event (§7, §15.4): whether this rule works the message. A thread
   *  an automation holds is worked only by that automation's rules. One no automation holds yet is claimed here, before
   *  any rule runs on it, for the first automation (oldest rule first) whose rule takes the event and that would work
   *  the mail; every other rule stands down. A locked vault claims nothing: the rules run as before. */
  const dispatchWorks = (
    trigger_id: string,
    ref: { slug: string; record_id: string },
    automationRules: () => readonly string[],
  ): boolean => {
    const origin = deps.dishOfTrigger(trigger_id);
    const parsed = origin?.ai_automation === undefined ? undefined : parseDishAiAutomation(origin.ai_automation);
    const inbox = parsed?.ok ? parsed.value.inbox : undefined;
    if (inbox && (ref.slug !== inbox.slug || deps.mailboxIncarnation?.(ref.slug) !== inbox.receive_incarnation)) return false;
    const mail = deps.readMail(ref);
    if (mail === null) return true;
    const thread_key = threadKeyOf(ref, mail.thread_id);
    let holder = deps.store.holderOf(thread_key);
    if (holder === null) {
      for (const rule of automationRules()) {
        const dish = deps.dishOfTrigger(rule);
        const settings = settingsOf(dish);
        // A switched-off dish runs nothing: its claim would leave the thread to no rule at all.
        if (dish === undefined || dish.enabled === false || settings === undefined || settings.model_source_id === undefined
          || (settings.inbox && settings.inbox.slug !== ref.slug)
          || (settings.draft_only && (!dish.created_at || !mail.received_at || mail.received_at <= dish.created_at))
          || declines(settings, mail, ref) !== null || contractorUnplaced(dish, ref, mail) !== undefined) continue;
        try {
          holder = deps.store.claimSync({
            thread_key, dish_id: dish.dish_id, sender: aiAutomationAddressOf(mail.from), slug: ref.slug, thread_id: mail.thread_id,
            sender_passed: mail.sender_check === 'pass',
          }).holder;
        } catch {
          return true;
        }
        break;
      }
    }
    if (holder === null) return true;
    const works = deps.dishOfTrigger(trigger_id)?.dish_id === holder;
    if (!works) {
      if (origin && settingsOf(origin)) recordSkip(origin.dish_id, ref, 'thread_held');
      log('rule stood down: an AI automation works this thread', { trigger_id, holder });
    }
    return works;
  };

  /** The automation that holds a message's thread, or null: the claim each path that works a thread checks. */
  const threadHolder = (ref: { slug: string; record_id: string }): string | null => {
    const mail = deps.readMail(ref);
    return mail === null ? null : deps.store.holderOf(threadKeyOf(ref, mail.thread_id));
  };

  /** §2, ruling 11 — a reply in a held thread from the owner's side ends the new-sender floor's fact: each of that
   *  sender's open cases falls back to the highest the AI rated and the floors still holding.
   *
   *  ⚠ The sender's-open-case floor is worked out from the cases' ranks WITHOUT it, never from their stored ranks:
   *  those were raised by the very floor that just ended, so read as they stand, each case would hold the others
   *  at Normal and nothing would ever fall. A case no rating was made for stays as it is (Critical), and lends that. */
  /** Slice 4a — withdraw the case's asks still waiting for the owner, each through its held write, and log each one
   *  withdrawn. One answered first keeps its answer, which its settlement logs. On a take-over each withdrawn reply is
   *  kept in the case's Chat as a draft (ruling 15); the owner's own reply in the thread answered the email, so there
   *  it is not. How many were withdrawn, and how many replies kept. */
  const withdrawAsks = async (
    held: AiAutomationCase, reason: ChatPlanWithdrawal,
  ): Promise<{ readonly withdrawn: number; readonly drafts: number }> => {
    if (deps.withdrawHeld === undefined && deps.pendingPackReplies === undefined) return { withdrawn: 0, drafts: 0 };
    let withdrawn = 0;
    let drafts = 0;
    for (const ask of deps.store.waitingAsks(held.case_id)) {
      if (ask.hold_run_id === undefined) continue;
      // D-410 slice 10 — a call waiting for its time has its notice closed first; one whose Stop, go or ask instead got
      // there first is left to that. One whose hold could not be withdrawn asks instead (`settleRelease`).
      const released = notifyFirst === undefined
        ? 'none' : await notifyFirst.release(ask.hold_run_id, reason).catch(() => 'raced' as const);
      if (released === 'raced') continue;
      const one = await withdrawOne(ask, reason);
      if (released === 'released') await notifyFirst?.settleRelease(ask.hold_run_id, one.withdrawn).catch(() => undefined);
      if (one.withdrawn) withdrawn += 1;
      if (one.draft) drafts += 1;
    }
    // A public reply can still be waiting at the pack after the Chat plan settled. Take only approvals
    // that predate this withdrawal. A new draft after a hand-back belongs to a later review.
    if (held.life.playbook === 'comment') {
      const pending = await commentCase.pendingPackReplies(held).catch(() => {
        log('ai automation could not list pending public replies', { case_id: held.case_id });
        return [];
      });
      for (const reply of pending) {
        if ((reply.reply_revision ?? 0) >= (held.life.reply_revision ?? 0)) continue;
        if (!await reply.withdraw(reason).catch(() => false)) continue;
        withdrawn += 1;
        if (reason === 'taken_over' && await commentCase.keepDraft(held, reply.text, reply.run_id).catch(() => false)) drafts += 1;
      }
    }
    return { withdrawn, drafts };
  };

  /** D-410 slice 10 — a newer message from the customer replaces a reply still waiting for its time (§4.1): its notice
   *  closed saying why and its hold withdrawn, nothing kept as a draft, since the newer message is read instead. Only
   *  what waits for its time: an ask waiting for the owner's yes stays beside the newer message, theirs to judge, and
   *  one whose Stop, go or ask got there first is left to that. 2026-12-27 — nor one whose email nobody else would answer
   *  then (`newerAnswersIt`). Never throws. */
  const replaceWaitingOf = async (case_id: string): Promise<void> => {
    if (notifyFirst === undefined || deps.withdrawHeld === undefined) return;
    let replaced = 0;
    for (const ask of deps.store.waitingAsks(case_id)) {
      if (ask.hold_run_id === undefined) continue;
      try {
        if (!answersOlder(ask) || !newerAnswersIt(ask)) continue;
        const released = await notifyFirst.release(ask.hold_run_id, 'newer_message').catch(() => 'raced' as const);
        if (released !== 'released') continue;
        const one = await withdrawOne(ask, 'newer_message');
        await notifyFirst.settleRelease(ask.hold_run_id, one.withdrawn).catch(() => undefined);
        if (one.withdrawn) replaced += 1;
      } catch (error) {
        // Its time withdraws it then, by the same reading (`recheckNotify`).
        log('ai automation reply waiting for its time not withdrawn on a newer message', {
          hold_run_id: ask.hold_run_id, error: error instanceof Error ? error.name : 'error',
        });
      }
    }
    if (replaced > 0) log('ai automation customer wrote again: replies waiting for their time withdrawn', { case_id, replaced });
  };

  /** 2026-12-27 — a case's turn on an email begins (§4.1), perhaps long after it was queued: one turn of a Chat runs at a
   *  time, so the turn on their earlier email may have written its reply since. One still waiting for its time is
   *  withdrawn now, as when an email is read, and this turn answers that email too. What the turn is told then, and the
   *  earlier emails it is given; undefined when both are as it was queued, and for a turn that works no email of the case
   *  still without an answer (a reminder's), or a candidate's, whose emails each have a reply of their own (§12f). */
  const turnBegins = async (input: {
    readonly source: ExecutionSource;
    readonly message: string;
    readonly attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  }): Promise<{
    readonly message: string;
    readonly earlier: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
  } | undefined> => {
    const [own, ...given] = input.attached;
    const held = deps.store.caseById(aiAutomationOf(input.source)?.case_id ?? '');
    const email = held === null || own === undefined ? null : deps.store.message(held.dish_id, own.slug, own.record_id);
    if (held === null || own === undefined || email?.case_id !== held.case_id || email.answered_at !== null) return undefined;
    await replaceWaitingOf(held.case_id);
    const earlier = held.life.playbook === 'hiring' ? []
      : deps.store.earlierUnanswered(held.case_id, own).filter((one) => deps.readMail(one) !== null);
    deps.store.carry(held.case_id, earlier, own);
    deps.store.turnBegan(held.case_id, own);
    if (earlier.length === given.length
      && earlier.every((one, at) => one.slug === given[at]!.slug && one.record_id === given[at]!.record_id)) return undefined;
    log('ai automation turn given earlier emails as it began', { case_id: held.case_id, was: given.length, now: earlier.length });
    return { message: aiAutomationTurnMessageWithEarlier(input.message, earlier.length), earlier };
  };

  /** D-410 slice 10 — a step that handed its case over (a no, ruling 12; or what a message read, §7.1): each call in it
   *  still waiting for its time asks at once, rather than say it goes until its time and ask then; a reply the customer
   *  already wrote past is withdrawn instead, never asked about (§4.1). Never throws. */
  const askWaitingOf = async (case_id: string): Promise<void> => {
    if (notifyFirst === undefined) return;
    await replaceWaitingOf(case_id);
    const asked = await notifyFirst.handedOver(case_id).catch(() => 0);
    if (asked > 0) log('ai automation case handed over: its calls waiting for their time ask', { case_id, asked });
  };

  /** One waiting ask of a case withdrawn (ruling 15): its hold, then its action, and a reply kept as a draft in the case's
   *  Chat when the owner took the case over. */
  const withdrawOne = async (
    ask: AiAutomationAction, reason: ChatPlanWithdrawal,
  ): Promise<{ readonly withdrawn: boolean; readonly draft: boolean }> => {
    if (deps.withdrawHeld === undefined || ask.hold_run_id === undefined) return { withdrawn: false, draft: false };
    const done = await deps.withdrawHeld(ask.hold_run_id, reason).catch(() => false);
    if (!done || !deps.store.settleAction(ask.action_id, 'withdrawn', reason)) return { withdrawn: false, draft: false };
    const draft = reason === 'taken_over' && (ask.tool_name === AI_AUTOMATION_REPLY_TOOL || ask.tool_name === AI_AUTOMATION_COMMENT_REPLY_TOOL)
      && await deps.keepDraft?.({ hold_run_id: ask.hold_run_id }).catch(() => false) === true;
    return { withdrawn: true, draft };
  };

  /** D-410 part 5c, steps 3b and 4b — a booking case moved by what its call came to, from its turn or a held run that
   *  settled. A booking moved or cancelled inside the owner's notice period surfaces the case (§7.5), as a no's surfacing
   *  does: one notice to the owner, linking to its Chat. */
  const stepBookingEvent = async (case_id: string, event: AiAutomationCaseEvent): Promise<void> => {
    const held = deps.store.caseById(case_id);
    if (held === null) return;
    const settings = settingsOf(deps.dishById(held.dish_id));
    const booking = held.life.playbook === 'hiring' ? settings?.hiring?.interview : settings?.booking;
    const stepped = deps.store.step(case_id, event, { booking_notice_ms: aiAutomationBookingNoticeMs(booking) });
    if (stepped === null || !stepped.effects.includes('surface')) return;
    if (stepped.effects.includes('hand_over')) await askWaitingOf(case_id);
    const newest = deps.store.newestMessageOf(case_id);
    const chat = newest === null ? null : await deps.threadChat({ slug: newest.slug, record_id: newest.record_id }).catch(() => null);
    if (chat === null) return;
    deps.notifyCase?.({
      kind: 'surfaced', case_id, chat_session_id: chat.chat_session_id, title: chat.title, rank: held.rank, because: stepped.because,
      ...(held.life.playbook === 'hiring' ? { hiring: true } : {}),
    });
  };
  const stepBookingQuietly = (case_id: string, event: AiAutomationCaseEvent): void => {
    void stepBookingEvent(case_id, event).catch((error: unknown) => {
      log('ai automation: a booking case was not moved', { case_id, error: error instanceof Error ? error.message : String(error) });
    });
  };

  /** Slice 4a — a no in a case (ruling 12, §7.1): the playbook moves it toward the owner, and the host does what the
   *  step says: a raise lifts its rank, and a surfacing sends the owner one notice linking to its Chat. */
  const stepNo = async (held: AiAutomationCase, cause: AiAutomationNoCause, why?: string): Promise<void> => {
    const stepped = deps.store.step(held.case_id, { kind: 'no', at: now(), cause });
    if (stepped === null) return;
    let rank = held.rank;
    if (stepped.effects.includes('raise')) {
      rank = raisedIncidentRank(rank);
      if (rank !== held.rank) deps.store.raise(held.case_id, rank);
    }
    log('ai automation case moved on a no', { case_id: held.case_id, cause, because: stepped.because });
    if (stepped.effects.includes('hand_over')) await askWaitingOf(held.case_id);
    if (!stepped.effects.includes('surface')) return;
    const newest = deps.store.newestMessageOf(held.case_id);
    const chat = newest === null ? null : await deps.threadChat({ slug: newest.slug, record_id: newest.record_id }).catch(() => null);
    if (chat === null) return;
    const folded = held.life.playbook === 'hiring' ? undefined : (await deps.store.details(held.case_id))?.variables;
    deps.notifyCase?.({
      kind: 'surfaced', case_id: held.case_id, chat_session_id: chat.chat_session_id, title: chat.title, rank,
      ...(held.life.playbook === 'hiring' ? { hiring: true } : {}),
      because: why ?? stepped.because, ...(folded !== undefined ? { variables: folded } : {}),
      ...await unconfirmedTenant(held.case_id),
    });
  };

  /** ⛔ "Not sent" only on proof (D-207): no claim (it failed before any attempt), the provider's refusal (`not_sent`), or
   *  the owner's word (`released`). Any other end may have reached the customer. */
  const provenNotSent = (reconciliation_id: string): boolean => {
    const claim = deps.sendClaimStatus?.(reconciliation_id) ?? null;
    return claim === null || claim === 'not_sent' || claim === 'released';
  };
  /** Whether a failed call was a reply that may have gone all the same. */
  const mayHaveGone = (action: AiAutomationAction): boolean => action.tool_name === AI_AUTOMATION_REPLY_TOOL
    && action.settles !== undefined && !provenNotSent(aiAutomationReplyReconciliationId(action.case_id, action.settles));
  /** 2026-12-25 — why a call that failed brought its case to the owner: of a reply, whether its customer may have it. */
  const failedWhy = (action: AiAutomationAction): string | undefined => action.tool_name !== AI_AUTOMATION_REPLY_TOOL ? undefined
    : mayHaveGone(action) ? 'its reply may have gone, and Recued could not tell. Look in the mailbox\'s sent mail before you answer'
      : 'its reply was not sent';

  /** Slice 4a — an action a case's turn asked for, as its cell decided it, into the automation's log (§8, §15.5). A
   *  cell that does not allow it is a no in the case; a pause is not one: it holds the automation, not the case. Nor is
   *  the owner holding the case (ruling 15): that refusal is theirs, and a no would only surface the case to them again. */
  const logAction = async (input: {
    readonly source: ExecutionSource; readonly session_id: string; readonly turn_id: string; readonly tool_name: string;
    readonly grid: GridDecision; readonly hold_run_id?: string; readonly args_hash: string; readonly settles?: string;
  }): Promise<void> => {
    // §15.5 — once in the log, its note has done its work: every reader reads the log.
    if (input.hold_run_id !== undefined) heldCalls.delete(input.hold_run_id);
    const automation = aiAutomationOf(input.source);
    if (automation?.case_id === undefined) return;
    const held = deps.store.caseById(automation.case_id);
    if (held === null || held.dish_id !== automation.automation_id) return;
    const logged = deps.store.logAction({
      case_id: held.case_id, dish_id: held.dish_id, session_id: input.session_id, turn_id: input.turn_id,
      tool_name: input.tool_name, grid: input.grid, args_hash: input.args_hash,
      ...(input.hold_run_id !== undefined ? { hold_run_id: input.hold_run_id } : {}),
      ...(input.settles !== undefined ? { settles: input.settles } : {}),
    });
    if (logged !== null && input.grid.action === 'refuse' && input.grid.paused !== true && input.grid.held !== true) {
      await stepNo(held, 'not_allowed');
    }
  };

  /** 2026-12-25 — what a call its cell let run came to. The log says it was done from the moment it is let go
   *  (`logAction`), so one that was not is corrected here. The vendor's failure of what goes outside is a no in the case, as
   *  it is after an approval (ruling 12), and what the call was learned by starts again (ruling 24). A refusal of Recued's
   *  own (the customer wrote again, the owner answered first, the time was taken) moves nothing: the turn reads why. */
  const ran = async (input: AiAutomationRun & { readonly result: ChatDispatchResult }): Promise<void> => {
    const { source, result, ...run } = input;
    const case_id = aiAutomationOf(source)?.case_id;
    if (case_id === undefined) return;
    if (result.ok && result.run_failed === undefined) {
      const drafted = run.tool_name === AI_AUTOMATION_REPLY_TOOL && (result.result as { drafted?: unknown } | null | undefined)?.drafted === true;
      if (drafted) deps.store.ranOtherwise({ case_id, ...run }, 'withdrawn');
      return;
    }
    const action = deps.store.ranOtherwise({ case_id, ...run }, 'failed');
    if (action === null || (action.grid?.action_rank ?? 0) < 2) return;
    if (!result.ok && result.reason !== 'execution_error' && result.reason !== 'connection_unavailable') return;
    deps.store.resetLearning(action.action_id, 'failed');
    const held = deps.store.caseById(case_id);
    if (held !== null) await stepNo(held, 'vendor_error', failedWhy(action));
  };

  /** D-410 §15.5 (2026-12-17) — a call a case's turn is about to hold, noted until its entry reaches the log. The log
   *  is written once the hold is out (`logAutomationAction`), and
   *  the ask goes to each channel before that: the ask a messenger receives in that moment reads its kind from here
   *  (`heldCallOf`), so its line can say how many more of its kind wait. Only that line reads it; the app's card and
   *  the approval of a kind read the log alone. Kept in memory, for minutes at most: a hold that never asked leaves a
   *  note nobody reads. */
  const heldCalls = new Map<string, { readonly case_id: string; readonly tool_name: string; readonly grid: GridDecision; readonly at: number }>();
  const noteHeldCall = (input: {
    readonly source: ExecutionSource; readonly tool_name: string; readonly grid: GridDecision; readonly hold_run_id: string;
  }): void => {
    const automation = aiAutomationOf(input.source);
    if (automation?.case_id === undefined) return;
    const held = deps.store.caseById(automation.case_id);
    if (held === null || held.dish_id !== automation.automation_id) return;
    const at = now();
    for (const [hold_run_id, note] of heldCalls) {
      if (at - note.at > AI_AUTOMATION_HELD_CALL_NOTE_MS) heldCalls.delete(hold_run_id);
    }
    if (heldCalls.size >= AI_AUTOMATION_HELD_CALL_NOTES_MAX) {
      const oldest = heldCalls.keys().next();
      if (oldest.done !== true) heldCalls.delete(oldest.value);
    }
    heldCalls.set(input.hold_run_id, { case_id: held.case_id, tool_name: input.tool_name, grid: input.grid, at });
  };
  /** The note of a call held a moment ago and not in the log yet, as the log's `actionByHold` gives one. */
  const heldCallOf = (hold_run_id: string): { readonly case_id: string; readonly tool_name: string; readonly grid: GridDecision } | null => {
    const note = heldCalls.get(hold_run_id);
    if (note === undefined || now() - note.at > AI_AUTOMATION_HELD_CALL_NOTE_MS) return null;
    return { case_id: note.case_id, tool_name: note.tool_name, grid: note.grid };
  };

  /** D-410 slice 10 — why a call its cell lets go waits for the owner instead (§4, §5; ruling 11): the automation has
   *  acted on its own as often as its limit for an hour or a day allows, or a reply's person has had as many as one gets
   *  in an hour. Counted from its log as the call would go; undefined: it goes. A case or a count that cannot be read
   *  holds the call: a limit that fails open bounds nothing. */
  const pastLimit = (input: {
    readonly source: ExecutionSource; readonly tool_name: string; readonly decision: GridDecision;
  }): string | undefined => {
    const automation = aiAutomationOf(input.source);
    if (automation === undefined || input.decision.action_rank < 2) return undefined;
    const held = automation.case_id !== undefined ? deps.store.caseById(automation.case_id) : null;
    if (held === null || held.dish_id !== automation.automation_id) return 'its case could not be read';
    try {
      const counts = deps.store.limitCounts(held.dish_id, held.sender_key, now());
      return aiAutomationPastLimit({
        limits: aiAutomationLimits(settingsOf(deps.dishById(held.dish_id)) ?? {}, counts), counts,
        reply: input.tool_name === AI_AUTOMATION_REPLY_TOOL,
      });
    } catch (error) {
      log('ai automation limits were not read', { dish_id: held.dish_id, error: String(error) });
      return 'its limits could not be read';
    }
  };

  /** Slice 4a — one of a case's held writes settled: what became of its ask goes in the log, and a no moves the case.
   *  An answer that ran other arguments than the model's (`args_hash`) was edited. A held write that failed once let
   *  run is the vendor's error: a held write's resume keeps its failure's code and words, not a record refusal's
   *  cause, so who and how much come with the ops that check a record. */
  const holdSettled = async (input: {
    readonly hold_run_id: string; readonly outcome: 'ran' | 'denied' | 'expired' | 'failed'; readonly args_hash?: string;
    /** D-410 slice 10 — it went because nobody stopped it in its time (Notify first): no one's approval. */
    readonly unstopped?: true;
  }): Promise<void> => {
    const action = deps.store.actionByHold(input.hold_run_id);
    if (action === null) return;
    const outcome: AiAutomationActionOutcome = input.outcome === 'ran'
      ? (input.unstopped === true ? 'went'
        : input.args_hash !== undefined && input.args_hash !== action.args_hash ? 'edited' : 'approved')
      : input.outcome;
    if (!deps.store.settleAction(action.action_id, outcome)) return;
    // D-410 slice 7 — an ask approved as it was teaches its keys; a Deny, or a call that failed once approved, resets
    // them (ruling 24; D-348 Q4). An edit teaches nothing and resets nothing (ruling 15), nor does an ask that expired.
    // D-410 slice 10 — nor one that went because nobody stopped it: nobody reviewed it (§4.1).
    try {
      if (outcome === 'approved') {
        const learned = deps.store.teach(action.action_id);
        if (learned.length > 0) log('ai automation learned', { dish_id: action.dish_id, action_id: action.action_id, keys: learned.length });
      } else if (outcome === 'denied' || outcome === 'failed') {
        deps.store.resetLearning(action.action_id, outcome);
      }
    } catch (error) {
      log('ai automation learning was not kept', { action_id: action.action_id, error: String(error) });
    }
    const cause: AiAutomationNoCause | undefined = input.outcome === 'denied' ? 'denied'
      : input.outcome === 'expired' ? 'expired' : input.outcome === 'failed' ? 'vendor_error' : undefined;
    if (cause === undefined) return;
    const held = deps.store.caseById(action.case_id);
    if (held !== null) await stepNo(held, cause, cause === 'vendor_error' ? failedWhy(action) : undefined);
  };

  const onMailStored = async (ref: { slug: string; record_id: string }): Promise<void> => {
    const mail = deps.readMail(ref);
    if (mail === null) return;
    const from = aiAutomationAddressOf(mail.from);
    if (!deps.ownAddresses().has(from) && from !== aiAutomationAddressOf(mail.mailbox_address)) return;
    // Slice 4a — the case's own reply, landing back in the mailbox: the automation's, never the owner answering. Known
    // by Recued's own send claim, never by the header alone, which anyone can write.
    if (isAiAutomationReplyReconciliationId(mail.reconciliation_id) && (deps.sendClaimStatus?.(mail.reconciliation_id) ?? null) !== null) {
      // D-410 slice 12b — an invoice reminder's: its case keeps it, and takes its thread.
      await deps.gettingPaid?.landed(ref, { thread_id: mail.thread_id, reconciliation_id: mail.reconciliation_id });
      // D-410 slice 12e, its fourth part — a rent reminder's: its case keeps it, and takes its thread.
      await deps.rent?.landed(ref, { thread_id: mail.thread_id, reconciliation_id: mail.reconciliation_id });
      // D-410 slice 12e, its third part — a contractor's email's: its thread joins its tenant's request.
      await deps.tenantContractors?.landed(ref, { thread_id: mail.thread_id, reconciliation_id: mail.reconciliation_id });
      return;
    }
    const held = deps.store.caseByThread(threadKeyOf(ref, mail.thread_id));
    if (held === null) return;
    // Slice 4a — the owner answered in the thread (ruling 15): the automation stands down for what came before, and
    // what waits in the case is withdrawn, without taking it over. The case now waits on its customer, and every email
    // it had by then has its answer, so no reply of the automation's answers one again (§3.3, Settles).
    const at = now();
    deps.store.answerMessagesBefore(held.case_id, at);
    const stepped = deps.store.step(held.case_id, { kind: 'reply_sent', at, by: 'owner', offers_fix: false });
    if (stepped?.effects.includes('withdraw') === true) {
      const dropped = deps.store.withdrawWaiting(held.case_id, now(), 'owner_answered');
      const { withdrawn } = await withdrawAsks(held, 'owner_answered');
      // D-410 slice 12b — and a getting-paid case's reminder still waiting: the owner wrote in its thread.
      if (stepped.life.playbook === 'getting_paid') await deps.gettingPaid?.withdraw(held.case_id, stepped.because, 'owner_answered');
      // D-410 slice 12e, its fourth part — and a rent case's reminder still waiting.
      if (stepped.life.playbook === 'rent') await deps.rent?.withdraw(held.case_id, stepped.because, 'owner_answered');
      // D-410 slice 12e, its third part — and a tenant's request's day still waiting to be told: the owner wrote to them.
      if (stepped.life.playbook === 'tenant_request') {
        await deps.tenantContractors?.withdraw(held.case_id, stepped.because, 'owner_answered', ['visit']);
      }
      if (dropped + withdrawn > 0) log('ai automation stood down: the owner answered', { case_id: held.case_id, dropped, withdrawn });
    }
    await senderAnswered(held);
  };

  /** §2, ruling 11 — the first answer to a sender, the owner's or the automation's, ends the new-sender floor's fact:
   *  each of that sender's open cases falls back to the highest the AI rated and the floors still holding. */
  const senderAnswered = async (held: AiAutomationCase): Promise<void> => {
    if (!deps.store.markAnswered(held.dish_id, held.sender_key)) return;
    const settings = settingsOf(deps.dishById(held.dish_id));
    if (settings === undefined) return;
    const open = deps.store.openCasesOf(held.dish_id, held.sender_key);
    const own = new Map<string, IncidentRank>();
    for (const one of open) {
      const details = one.rated_max === undefined ? null : await deps.store.details(one.case_id);
      if (one.rated_max === undefined || details === null) { own.set(one.case_id, one.rank); continue; }
      const floors = floorsFor({
        dish_id: held.dish_id, settings, sender: details.sender, sender_check: one.forged ? 'fail' : 'unknown', case_id: one.case_id,
        lookalike: lookalikeOf(details.sender),
      }).filter((floor) => floor.kind !== 'open_case');
      own.set(one.case_id, incidentRankOf({ rated: one.rated_max, floors }));
    }
    for (const one of open) {
      if (one.rated_max === undefined) continue;
      let rank = own.get(one.case_id) ?? one.rank;
      for (const [case_id, other] of own) if (case_id !== one.case_id) rank = higherIncidentRank(rank, other);
      if (rank !== one.rank) deps.store.setRank(one.case_id, rank);
    }
  };

  /** The last email that went to an email's sender in its thread since it came: what a reminder follows up (§7.2). Null
   *  when its mailbox holds none. */
  const repliedTo = (ref: { readonly slug: string; readonly record_id: string }): { readonly slug: string; readonly record_id: string } | null => {
    const sender = aiAutomationAddressOf(deps.readMail(ref)?.from ?? '');
    return sender === '' || deps.ownAddresses().has(sender) ? null
      : deps.mailSince?.(ref).find((one) => deps.readMail(one)?.sent_to?.includes(sender) === true) ?? null;
  };

  /** Whether a turn working these emails reads this one too, though it was never handed over: an earlier email of the
   *  same conversation, so that the AI knows what its sender is answering (§6, "the case's own conversation").
   *
   *  ⛔ Only one that sender already has: the owner sent it to them, or they wrote it. The turn's reply goes to them, and
   *  a stranger may get an email into someone else's thread with a forged From and a copied `References` (§3.3): so
   *  never for an email that did not pass its sender check, nor one the owner sent to somebody else.
   *
   *  The last reply that went to that very address since is read whatever that check said (2026-12-26): a reminder of it
   *  goes to the same address, and many a mailbox proves no sender. */
  const readsEarlier = (attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>,
    ref: { readonly slug: string; readonly record_id: string }): boolean => {
    const earlier = deps.readMail(ref);
    return earlier !== null && earlier.thread_id !== null && attached.some((one) => {
      const mail = one.slug === ref.slug ? deps.readMail(one) : null;
      if (mail !== null && repliedTo(one)?.record_id === ref.record_id) return true;
      if (mail === null || mail.sender_check !== 'pass' || mail.thread_id !== earlier.thread_id) return false;
      const sender = aiAutomationAddressOf(mail.from);
      if (sender.length === 0 || deps.ownAddresses().has(sender) || sender === aiAutomationAddressOf(mail.mailbox_address)) return false;
      return earlier.sent_to !== undefined
        ? earlier.sent_to.includes(sender)
        : earlier.sender_check === 'pass' && aiAutomationAddressOf(earlier.from) === sender;
    });
  };

  /** Slice 4a — what a case's reply is, from what Recued read itself: the case, the email it answers (one the case
   *  holds) and that email's own sender check. Its recipient is that email's From. Or why there is no reply to make. */
  const replyFacts = async (source: ExecutionSource, answers: { readonly slug: string; readonly record_id: string }, body: string): Promise<
    | { readonly refused: string }
    | {
      readonly held: AiAutomationCase; readonly mail: AiAutomationMailRow; readonly to: string;
      // D-410 slice 12b — never an invoice reminder: that answers no email (`aiAutomationPaymentReminderSettles`). Nor,
      // slice 12e's third part, a contractor's email or a visit's notice: no turn sends either (`tenant-contractors.ts`).
      readonly kind: Exclude<AiAutomationReplyKind, 'payment_reminder' | 'contractor_request' | 'visit_notice' | 'rent_reminder'> | 'answered';
    }
  > => {
    const automation = aiAutomationOf(source);
    const case_id = automation?.case_id;
    const held = case_id === undefined ? null : deps.store.caseById(case_id);
    if (automation === undefined || held === null || held.dish_id !== automation.automation_id) {
      return { refused: AI_AUTOMATION_REPLY_WORDS.gone };
    }
    // D-410 slice 12a — an outreach case follows up the owner's own watched message (ruling 29): the email it is attached
    // is that message, never one the case was handed, and its follow-up goes to the one person the watch waits for, its
    // case's. It is a follow-up only while one is due.
    if (held.life.playbook === 'outreach') {
      const life = held.life;
      let watch: AiAutomationWatchGiven | null;
      try { watch = await deps.outreach?.watchOf(life.watch_id) ?? null; } catch { watch = null; }
      if (watch === null || watch.mail_ref.slug !== answers.slug || watch.mail_ref.record_id !== answers.record_id) {
        return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      }
      const mail = deps.readMail(answers);
      const details = mail === null ? null : await deps.store.details(held.case_id);
      if (mail === null || details === null) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      if (mail.send_capable === false) return { refused: AI_AUTOMATION_REPLY_WORDS.cannot_send };
      const to = aiAutomationAddressOf(details.sender);
      if (to.length === 0) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      // Only while its watch still waits: one that ended, or that D-408 holds for the owner's look, has no follow-up due.
      const due = watch.standing === 'waiting' && life.state === 'waiting' && life.reminded === true && !life.closed
        && !life.handed_over && life.follow_ups < OUTREACH_TIMING.follow_ups;
      return { held, mail, kind: due ? 'follow_up' : 'answered', to };
    }
    // D-410 slice 12c, its fifth part — an errand case answers the emails of the thread it took, as its turn reads them
    // (`caseHolds`): its company's, handed to it or not. Found driven live: the renewal's notice, auto-generated, was
    // never handed, and Cancel it's drafted cancellation was refused as answering no email of the case.
    if (held.life.playbook === 'errand') {
      const mail = deps.readMail(answers);
      if (mail === null || held.thread_key !== threadKeyOf(answers, mail.thread_id)) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      const details = await deps.store.details(held.case_id);
      if (details === null) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      if (mail.send_capable === false) return { refused: AI_AUTOMATION_REPLY_WORDS.cannot_send };
      const to = aiAutomationAddressOf(mail.from);
      // It answers the company, never one of the owner's own emails in the thread (`declines`' own mail).
      if (to.length === 0 || deps.ownAddresses().has(to) || to === aiAutomationAddressOf(mail.mailbox_address)) {
        return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
      }
      // One answer per email: an email never handed to the case (the renewal's notice) has no row to mark it answered, so
      // its answer is the reply that may have gone to it, by its send's claim (only `not_sent` or `released` proves none
      // went, as `sendReply` reads it).
      const message = deps.store.message(held.dish_id, answers.slug, answers.record_id);
      const maybeSent = !provenNotSent(aiAutomationReplyReconciliationId(held.case_id, aiAutomationReplySettles('reply', answers)));
      const kind = aiAutomationReplyKind({
        from: to, case_sender: aiAutomationAddressOf(details.sender), sender_check: mail.sender_check, forged: held.forged,
        answered: message !== null ? message.answered_at !== null : maybeSent,
        reminder_due: false, reply_to: mail.reply_to,
      });
      return { held, mail, kind, to };
    }
    const message = deps.store.message(held.dish_id, answers.slug, answers.record_id);
    const mail = message?.case_id === held.case_id ? deps.readMail(answers) : null;
    const details = mail === null ? null : await deps.store.details(held.case_id);
    if (message === null || mail === null || details === null) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
    const to = aiAutomationAddressOf(mail.from);
    if (to.length === 0) return { refused: AI_AUTOMATION_REPLY_WORDS.no_email };
    if (held.life.playbook === 'hiring' || automation.hiring) {
      const settings = settingsOf(deps.dishById(held.dish_id));
      // Recheck the owner's selected lines at preparation and again after any wait for approval.
      if (held.life.playbook !== 'hiring' || !automation.hiring || settings?.hiring?.tracker !== held.life.tracker
        || mail.sender_check !== 'pass' || to !== aiAutomationAddressOf(details.sender)
        || !hiringLines(await deps.readKnowledge(settings.knowledge?.memory_ids ?? [])).includes(body)) {
        return { refused: AI_AUTOMATION_REPLY_WORDS.changed };
      }
    }
    // D-127 — a mailbox that cannot send (Gmail without its send scope, say) never carries a reply: refused here, before
    // the owner is asked to approve one that could only fail.
    if (mail.send_capable === false) return { refused: AI_AUTOMATION_REPLY_WORDS.cannot_send };
    const life = held.life;
    const kind = aiAutomationReplyKind({
      from: to, case_sender: aiAutomationAddressOf(details.sender), sender_check: mail.sender_check, forged: held.forged,
      answered: message.answered_at !== null,
      reminder_due: reminderDue(life),
      reply_to: mail.reply_to,
    });
    return { held, mail, kind, to };
  };

  /** D-410 part 5e, step 2 — a sales case's price, worked out as its email arrives (§3.9): its automation's price
   *  source run on the email's inputs and its case's readings, held by checkpoint 1 to its sender and the automation's
   *  ceilings, and sealed with the case. A sender who did not pass the email's check gets none: a price is only for
   *  the person it is for. Undefined: the automation prices nothing (no source, or a server with no price checkpoint). */
  const workOutCasePrice = async (
    dish_id: string, settings: DishAiAutomation, case_id: string, ref: { readonly slug: string; readonly record_id: string },
    sender_check: AiAutomationSenderCheck,
  ): Promise<AiAutomationCasePrice | undefined> => {
    const source = settings.sales?.price_source;
    if (source === undefined || deps.prices === undefined) return undefined;
    const at = now();
    let worked: AiAutomationCasePrice;
    if (sender_check !== 'pass') {
      worked = { none: ['No price: the email did not pass its sender check, and a price is only for the person it is for.'], at };
    } else {
      const { inputs } = await priceInputsOf(dish_id, ref, {});
      try {
        const result = await deps.prices.workOut(source, inputs, priceHoldsOf(settings, inputs.sender ?? ''));
        worked = 'problems' in result
          ? { none: result.problems, ...(result.missing !== undefined ? { missing: result.missing } : {}), at }
          : { price: result.price, at };
      } catch (error) {
        log('ai automation price not worked out', { dish_id, case_id, error: error instanceof Error ? error.name : 'error' });
        worked = { none: ['No price: your price recipe could not be run.'], at };
      }
    }
    await deps.store.notePrice(case_id, worked);
    log('ai automation price worked out', { dish_id, case_id, priced: 'price' in worked });
    return worked;
  };

  /** …what checkpoint 1 holds a case's price to: its sender, and the automation's ceilings as they stand. */
  const priceHoldsOf = (settings: DishAiAutomation, sender: string): AiAutomationPriceHolds => ({
    sender,
    ...(settings.sales?.largest_total !== undefined ? { largest_total: settings.sales.largest_total } : {}),
    ...(settings.sales?.discount_limit !== undefined ? { discount_limit: settings.sales.discount_limit } : {}),
  });

  /** D-410 part 5e, step 5 — the price a case's recipe works out at the lower total a reply agrees (§3.9, "an agreed
   *  lower price"), on the case's inputs, held by checkpoint 1 as any price is and to that total. Not the case's: the
   *  case keeps the price its email's arrival worked out. Undefined: none, or its recipe does not take the total
   *  agreed. */
  const workOutAgreedPrice = async (
    held: AiAutomationCase, settings: DishAiAutomation, ref: { readonly slug: string; readonly record_id: string },
    agreed: AiAutomationPriceAgreed,
  ): Promise<AiAutomationPrice | undefined> => {
    const source = settings.sales?.price_source;
    if (source === undefined || deps.prices === undefined || !aiAutomationPriceTakesAgreedTotal(source)) return undefined;
    try {
      const { inputs } = await priceInputsOf(held.dish_id, ref, {});
      const result = await deps.prices.workOut(source, inputs, priceHoldsOf(settings, inputs.sender ?? ''), agreed);
      if ('problems' in result) {
        log('ai automation agreed price not held', { case_id: held.case_id, problems: result.problems.length });
        return undefined;
      }
      return result.price;
    } catch (error) {
      log('ai automation agreed price not worked out', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return undefined;
    }
  };

  /** …as the turn is told it: the price, or none and what of the sender's it needs. Step 5 — with whether its recipe
   *  takes the total agreed, so that the turn writes the mark beside a lower total it agrees. */
  const turnPriceOf = (price: AiAutomationCasePrice, settings: DishAiAutomation): AiAutomationTurnPrice => {
    if (!('price' in price)) return { none: true, ...(price.missing !== undefined ? { lacks: price.missing } : {}) };
    const source = settings.sales?.price_source;
    return { price: price.price, ...(source !== undefined && aiAutomationPriceTakesAgreedTotal(source) ? { agreed: true } : {}) };
  };

  /** …and why there is none, as a reply's ask says it: "this case has no price: your price recipe needs …". */
  const noPriceWords = (none: readonly string[]): string => {
    const first = (none[0] ?? 'your price recipe gave none').replace(/^No price: /u, '').replace(/\.$/u, '');
    return /^[A-Z][a-z]/u.test(first) ? `${first[0]!.toLowerCase()}${first.slice(1)}` : first;
  };

  /** …the price a case keeps, when its automation prices it: a sales case, with a price source. Undefined otherwise,
   *  and for a case worked before its automation had one. */
  const casePriceOf = async (held: AiAutomationCase, settings: DishAiAutomation): Promise<AiAutomationCasePrice | undefined> =>
    held.life.playbook === 'sales' && settings.sales?.price_source !== undefined
      ? (await deps.store.details(held.case_id))?.price : undefined;

  /** …and, as a reply goes, the price worked out again for the email it answers (§3.9: read fresh), which the case
   *  then keeps: why the reply is not sent, when the price no longer holds an amount it held as the reply was asked.
   *  Undefined: it still holds them all, or its automation prices nothing now (its source taken away, or the case no
   *  longer in sales), so there is nothing to hold them to. */
  const priceChangedSince = async (
    held: AiAutomationCase, mail: AiAutomationMailRow, answers: { readonly slug: string; readonly record_id: string },
    body: string, was: AiAutomationPriceHeld,
  ): Promise<string | undefined> => {
    const settings = settingsOf(deps.dishById(held.dish_id));
    if (settings === undefined || held.life.playbook !== 'sales') return undefined;
    const now = await workOutCasePrice(held.dish_id, settings, held.case_id, answers, held.forged ? 'fail' : mail.sender_check);
    if (now === undefined) return undefined;
    const lost = aiAutomationPriceHeldLost(body, was, 'price' in now ? now.price : null);
    // Step 5 — and the quote of the price at the total the reply agreed: that price worked out again at it, and every
    // amount of it the reply states still one it lists.
    const at = lost.length > 0 || was.agreed === undefined || !('price' in now) ? undefined : was.agreed;
    const agreedNow = at === undefined || !('price' in now) ? undefined
      : await workOutAgreedPrice(held, settings, answers, { currency: now.price.currency, total: at.total });
    const gone = at === undefined ? lost : aiAutomationPriceHeldLost(body, { listed: at.listed, lower: [] }, agreedNow ?? null);
    if (gone.length === 0) return undefined;
    log('ai automation reply held to a price that changed', {
      case_id: held.case_id, amounts: gone.length, priced: 'price' in now, agreed: at !== undefined,
    });
    return aiAutomationPriceChangedWords(gone, turnPriceOf(now, settings), 'none' in now ? noPriceWords(now.none) : undefined);
  };

  /** Slice 4a — the case's emails, as a reply's tripwire reads them: what a promised amount or date may be found in
   *  (§3.4, 8). */
  const caseEmailTexts = async (case_id: string): Promise<string[]> => {
    const texts: string[] = [];
    for (const message of deps.store.messagesOf(case_id, DRAFT_HELD_EMAILS)) {
      const email = await deps.readEmail({ slug: message.slug, record_id: message.record_id });
      if (email !== null) texts.push(`${email.subject}\n${email.body_text}`);
    }
    return texts;
  };

  const holdsAny = (held: AiAutomationPriceHeld): boolean => held.listed.length + held.lower.length > 0;

  /** Slice 4a — the automation's own pass over a reply's draft (§3.4, 8): what it promises, checked against the owner's
   *  notes and the case's emails, and the playbook's variables a draft establishes (§7.2's "the fix offered"). Made in
   *  the case's Chat, on its aliases, and not made while a pause holds the automation, whose gate refuses the call
   *  anyway. Unread when it cannot be made or it fails: then nothing says what the reply promises, and the gate asks
   *  every time. */
  const readDraft = async (
    held: AiAutomationCase, answers: { readonly slug: string; readonly record_id: string }, draft: string,
    casePrice: AiAutomationCasePrice | undefined, quoted = false, agreed = false,
  ): Promise<AiAutomationDraftReading> => {
    // 2026-12-25 — letters that draw nothing on a screen: the owner let texts go that they can read, so this one asks.
    if (readUnseenLetters(draft) !== null) return { read: false };
    const settings = settingsOf(deps.dishById(held.dish_id));
    const model = settings?.model_source_id;
    const session_id = held.chat_session_id;
    if (deps.callDraft === undefined || settings === undefined || model === undefined || session_id === null
      || settings.paused === true || deps.isPaused()) {
      return { read: false };
    }
    try {
      const email = await deps.readEmail(answers);
      if (email === null) return { read: false };
      // D-410 part 5e, step 2 — a sales case its automation prices is read with its price as one more note, in place
      // of the discount limit's: every amount it writes is held to the price, by rule (§3.9, checkpoint 2).
      const price: AiAutomationPrice | null | undefined = casePrice === undefined ? undefined
        : 'price' in casePrice ? casePrice.price : null;
      // D-410 part 5b, step 3 — a sales case's draft is read with the owner's discount limit as one more note, and a
      // discount it offers as a share within the limit is in pattern.
      const discount_limit = held.life.playbook === 'sales' && price === undefined ? settings.sales?.discount_limit : undefined;
      const owners = await deps.readKnowledge(settings.knowledge?.memory_ids ?? []);
      // 2026-12-24 — a tenant's request's draft is read with how the repair stands as one more note, as its turn was told.
      const repair = held.life.playbook === 'tenant_request'
        ? aiAutomationTenantNote(await turnTenantOf(held.case_id, held.life, settings)) : undefined;
      const knowledge = price !== undefined
        ? (price !== null ? [...owners, aiAutomationPriceNote(price)] : owners)
        : [...aiAutomationNotesWithLimit(owners, discount_limit), ...(repair !== undefined ? [repair] : [])];
      const variables = DRAFT_VARIABLES[held.life.playbook];
      const opts = { timeout_ms: deps.timeoutMs ?? 60_000, session_id };
      const callDraft = deps.callDraft;
      const read = callDraft(buildAiAutomationDraftReadingInput({
        ref: answers, email, knowledge, variables, draft, model_source_id: model, now: now(),
      }), opts);
      // Part 5e, step 3 — with a price, and an amount in the draft it holds, a call of its own beside that one, for what
      // each amount is for (§3.9). One that fails gives no figures, and each amount the price holds asks.
      const figures = price === undefined || price === null || !holdsAny(aiAutomationPriceHeld(draft, price))
        ? Promise.resolve(undefined)
        : (async () => parseAiAutomationDraftFigures(await callDraft(
          buildAiAutomationDraftFiguresInput({ draft, price, model_source_id: model, now: now() }), opts,
        )))().catch(() => undefined);
      const body = await read;
      const notes = knowledge.map((note) => note.text);
      const reading = parseAiAutomationDraftReading(
        body, variables, [...notes, ...await caseEmailTexts(held.case_id)], discount_limit, notes, price,
      );
      if (casePrice === undefined || !reading.read) return reading;
      if (!('price' in casePrice)) return { ...reading, priced: aiAutomationDraftPriced(draft, { none: noPriceWords(casePrice.none) }) };
      // Part 5e, step 3 — and each amount the price holds, against what the figures call read it as (§3.9): one given
      // as something the price does not list it as, or not read, asks.
      const misread = aiAutomationDraftMisread(draft, casePrice.price, await figures ?? []);
      return {
        ...reading,
        priced: { ...aiAutomationDraftPriced(draft, casePrice.price, quoted, agreed), ...(misread.length > 0 ? { misread } : {}) },
      };
    } catch (error) {
      log('ai automation draft not read', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error' });
      return { read: false };
    }
  };

  /** Slice 4a, part 2 — what a reply's ask shows of it, in place of its arguments (§15.5): its text whole, the address
   *  it goes to (a stored email keeps no sender's name), and the thread of the email it answers, by its subject. */
  const replyAskRows = (
    body: string, mail: AiAutomationMailRow, to: string, aiLine: string | undefined, wroteAgain = false,
  ): AiAutomationAskRow[] => {
    const subject = mail.subject?.replace(/\s+/gu, ' ').trim() ?? '';
    return [
      { label: 'Reply', value: body, ai_written: true },
      // D-410 slice 10 — what Recued adds below it as it goes (§5): the owner reads the reply as it will arrive.
      ...(aiLine !== undefined ? [{ label: 'Ends with', value: aiLine }] : []),
      { label: 'To', value: to },
      ...(subject !== '' ? [{ label: 'Thread', value: `“${subject}”` }] : []),
      // 2026-12-27 — written without knowing what they wrote since: said, since it is why one that would go by itself asks.
      ...(wroteAgain ? [{ label: 'Since then', value: 'the customer wrote again, after the email this answers' }] : []),
    ];
  };

  /** Slice 4a — a case's call, filled in from the case before the gate (§7; ruling 11). The model gives the reply's
   *  text alone; whom it answers is the case's, and a `to` or `answers` of the model's is never read. An email gets one
   *  answer: one that has it, or whose reply already waits for the owner, is refused here, before anything is asked
   *  (§3.3, Settles; §3.4, 11). Undefined for a tool the host fills nothing in for. */
  const prepareCall = async (input: {
    readonly source: ExecutionSource;
    readonly tool_name: string;
    readonly args: unknown;
    /** The email the host attached to the turn: the one a reply answers. */
    readonly attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>;
    /** D-410 part 5c, step 3b — the case's free times for a day, as its turn reads them (`case.free_times`): a booking's
     *  time is read against them before anything is asked. Absent: the gate reads them at the call. */
    readonly freeTimesOf?: (day: string) => Promise<ChatDispatchResult>;
  }): Promise<AiAutomationPreparedCall | undefined> => {
    // D-410 slice 6 — a lookup names one its turn's reach allows, and a cursor at most; the gate writes the query, from
    // the sender, and keeps only the sender's records (§6). A read: nothing it settles, nothing it ranks above 1.
    if (input.tool_name === AI_AUTOMATION_LOOKUP_TOOL) {
      const raw = input.args !== null && typeof input.args === 'object' && !Array.isArray(input.args)
        ? input.args as Record<string, unknown> : {};
      const named = aiAutomationLookupNamed(aiAutomationTurnReachOf(input.source)?.reach, raw.lookup);
      if (named === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_LOOKUP_WORDS.unknown };
      const cursor = raw.cursor;
      if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 512 || /\s/u.test(cursor))) {
        return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_LOOKUP_WORDS.bad_cursor };
      }
      return { ok: true, args: { lookup: named.lookup.name, ...(cursor !== undefined ? { cursor } : {}) },
        terms: [{ term: 'look_draft' }], settles: '' };
    }
    // D-410 slice 7, part 2 — the owner's notes, the list or some by number (ruling 26). A read: nothing it settles, and
    // nothing it ranks above 1.
    if (input.tool_name === AI_AUTOMATION_NOTES_TOOL) {
      const named = aiAutomationNotesNamed(input.args);
      if (named === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_NOTES_WORDS.bad_notes };
      return { ok: true, args: 'read' in named ? { notes: [...named.read] } : {}, terms: [{ term: 'look_draft' }], settles: '' };
    }
    // D-410 part 5c, step 3a — the owner's free times, one day: only where the automation books, and the day alone.
    // Recued writes the read from the setting at the call (`case-free-times.ts`). A read: nothing it settles.
    if (input.tool_name === AI_AUTOMATION_FREE_TIMES_TOOL) {
      if (aiAutomationTurnBookingOf(input.source) === undefined) {
        return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_FREE_TIMES_WORDS.not_booking };
      }
      const day = input.args !== null && typeof input.args === 'object' && !Array.isArray(input.args)
        ? (input.args as Record<string, unknown>).day : undefined;
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(day.trim())) {
        return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_FREE_TIMES_WORDS.bad_day };
      }
      return { ok: true, args: { day: day.trim() }, terms: [{ term: 'look_draft' }], settles: '' };
    }
    // D-410 slice 12g, its second part, its third step — a comment's case: its thread, a read of its own; its reply,
    // which Recued names the thread and the comment for, declared a Reply to the public, so it asks every time
    // (`case-comment.ts`; ruling 35).
    if (input.tool_name === AI_AUTOMATION_COMMENT_TOOL) return prepareCaseCommentRead(commentCase, input.source);
    if (input.tool_name === AI_AUTOMATION_COMMENT_REPLY_TOOL) return prepareCaseCommentReply(commentCase, input.source, input.args, true);
    // D-410 part 5c, step 3b — Make a booking through the grid (`case-book.ts`): Recued fills in whom, what and which from
    // the case; the gate ranks it by Recued's declaration of the app's op, completed by the case, and its cell decides.
    if (input.tool_name === AI_AUTOMATION_BOOK_TOOL) {
      const prepared = await prepareCaseBooking(bookingCase, input.source, input.args, true);
      if ('refused' in prepared) return { ok: false, reason: 'classification_blocked', detail: prepared.refused };
      // The time, read against the app's free times before anything is asked. A read that fails leaves it to the gate,
      // which reads them again at the call.
      if (prepared.start !== undefined && input.freeTimesOf !== undefined) {
        const read = await input.freeTimesOf(bookingLocalDay(prepared.start, prepared.zone));
        const listed = read.ok && read.result !== null && typeof read.result === 'object'
          ? (read.result as { readonly free?: unknown }).free : undefined;
        if (Array.isArray(listed) ? !listed.some((free) => bookingInstant(free) === prepared.start)
          : aiAutomationOf(input.source)?.hiring === true || prepared.setting.allowed_days !== undefined) {
          if (Array.isArray(listed) && prepared.action === 'book' && !aiAutomationOf(input.source)?.hiring) {
            try { live.lost(prepared.case_id,prepared.setting,prepared.start,prepared.zone,listed,input.attached); }
            catch { log('automation could not record time conflict', { case_id:prepared.case_id }); }
          }
          return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_BOOK_WORDS.not_free };
        }
      }
      const raw = input.args as Record<string, unknown>;
      const app = BOOKING_APP_NAMES[prepared.setting.app];
      const when = (at: number): string => `${bookingTimeWords(at, prepared.zone)} (${prepared.zone})`;
      return {
        ok: true,
        args: {
          action: prepared.action, ...(prepared.start !== undefined ? { start: String(raw.start).trim() } : {}), call: prepared.call,
          ...(prepared.action === 'book' ? { request: `booking:${prepared.case_id}` } : {}),
        },
        terms: aiAutomationBookingTerms(prepared.call.operation_id, 'call.args.', prepared.action === 'book' ? 'request' : undefined),
        settles: prepared.settles,
        ...(prepared.action === 'book' && prepared.setting.ask_first_booking &&
          (aiAutomationOf(input.source)?.sender_passed !== true || !deps.store.hasPriorBooking(prepared.case_id))
          ? { send_rule: 'Ask before booking for someone without a previous confirmed booking on this desk.' } : {}),
        // What its ask shows, in place of the app's arguments.
        rows: [
          { label: 'Booking', value: prepared.action === 'book' ? `Book a time at ${app}`
            : prepared.action === 'move' ? `Move the booking at ${app}` : `Cancel the booking at ${app}` },
          ...(prepared.kept_start !== undefined ? [{ label: prepared.action === 'move' ? 'From' : 'When', value: when(prepared.kept_start) }] : []),
          ...(prepared.start !== undefined ? [{ label: prepared.action === 'move' ? 'To' : 'When', value: when(prepared.start) }] : []),
          { label: 'For', value: prepared.sender.name !== undefined ? `${prepared.sender.name} <${prepared.sender.address}>` : prepared.sender.address },
        ],
        // §2 — a change of a booking for today is decided at Important at least.
        ...(prepared.same_day ? { incident_at_least: 'important' as const } : {}),
      };
    }
    if (input.tool_name !== AI_AUTOMATION_REPLY_TOOL) return undefined;
    const raw = input.args !== null && typeof input.args === 'object' && !Array.isArray(input.args)
      ? input.args as Record<string, unknown> : {};
    const body = typeof raw.body === 'string' ? raw.body.trim() : '';
    if (body.length === 0) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.no_body };
    if (body.length > AI_AUTOMATION_REPLY_BODY_MAX_CHARS) {
      return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.too_long };
    }
    const answers = input.attached[0];
    if (answers === undefined) return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.no_email };
    const facts = await replyFacts(input.source, answers, body);
    if ('refused' in facts) return { ok: false, reason: 'classification_blocked', detail: facts.refused };
    if (facts.kind === 'answered') {
      return { ok: false, reason: 'classification_blocked',
        detail: facts.held.life.playbook === 'outreach' ? AI_AUTOMATION_REPLY_WORDS.follow_up_not_due : AI_AUTOMATION_REPLY_WORDS.answered };
    }
    const settles = aiAutomationReplySettles(facts.kind, answers, facts.held.life.waiting_since);
    if (deps.store.waitingAskFor(facts.held.case_id, settles) !== null) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.under_way };
    }
    // D-410 part 5e, step 2 — the case's price, read once: the draft reading holds the reply to it, and the amounts it
    // holds, found by rule whatever the reading made of the reply, go with the reply to its send, which holds the price
    // worked out again to them (§3.9).
    const settings = settingsOf(deps.dishById(facts.held.dish_id));
    const casePrice = settings === undefined ? undefined : await casePriceOf(facts.held, settings);
    // Step 4 — the owner's own quote, where the turn wrote its mark (§3.9): `reply` goes, and `own`, the turn's own words,
    // is what the reading and the rule read. A mark written twice, or with no quote to put there, is refused, so it
    // never reaches the customer.
    const price = casePrice !== undefined && 'price' in casePrice ? casePrice.price : undefined;
    const full = aiAutomationReplyWithQuote(body, price?.quote_text);
    if ('refused' in full) {
      return {
        ok: false, reason: 'invalid_args',
        detail: full.refused === 'twice' ? AI_AUTOMATION_REPLY_WORDS.quote_twice : AI_AUTOMATION_REPLY_WORDS.no_quote,
      };
    }
    // Step 5 — a reply that puts the quote in and agrees one lower total within the room puts in, in its place, the
    // quote of the price its recipe works out at that total, when its recipe takes it (§3.9, "an agreed lower price").
    // More than one, or no such price, is refused back to the turn, which writes the reply with the total alone.
    const source = settings?.sales?.price_source;
    const lower = full.quoted && price !== undefined && source !== undefined && aiAutomationPriceTakesAgreedTotal(source)
      ? aiAutomationAgreedTotalOf(full.own, price) : undefined;
    if (lower !== undefined && 'many' in lower) {
      return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.agreed_many };
    }
    const agreed = lower === undefined || settings === undefined || price === undefined ? undefined
      : await workOutAgreedPrice(facts.held, settings, answers, { currency: price.currency, total: lower.total });
    if (lower !== undefined && agreed === undefined) {
      return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.agreed_none };
    }
    // …and so is one with no quote to put in: the full price's would state another total.
    const quoted = agreed === undefined ? full : aiAutomationReplyWithQuote(body, agreed.quote_text);
    if ('refused' in quoted) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.agreed_none };
    const reply = quoted.reply;
    if (reply.length > AI_AUTOMATION_REPLY_BODY_MAX_CHARS) {
      return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.too_long };
    }
    // Slice 4a, part 1's sixth step — a case the owner holds only drafts (ruling 15, §7.1): its reply is a draft, ranked
    // 1 (look or draft), which `sendReply` keeps in the case's Chat and never sends. No pass reads what it promises: it
    // promises the sender nothing until the owner sends it.
    if (facts.held.life.handed_over || settings?.draft_only || aiAutomationOf(input.source)?.draft_only) {
      return {
        ok: true,
        args: { body: reply, to: facts.to, answers: { slug: answers.slug, record_id: answers.record_id }, draft: true },
        terms: [{ term: 'look_draft' }],
        settles,
      };
    }
    // §3.4, 8 — what the draft promises, read before the gate ranks the reply by it; and the fix it offers (§7.2), which
    // the case reads once the reply goes. The amounts it holds are the reply's, the quote's among them.
    const reading = await readDraft(facts.held, answers, quoted.own, casePrice, quoted.quoted, agreed !== undefined);
    const fix_offered = reading.read ? reading.variables.fix_offered : undefined;
    const price_held: AiAutomationPriceHeld | undefined = price === undefined ? undefined : {
      ...aiAutomationPriceHeld(reply, price),
      ...(agreed !== undefined && lower !== undefined
        ? { agreed: { total: lower.total, listed: aiAutomationPriceHeld(reply, agreed).listed } } : {}),
    };
    // D-410 slice 10 — what a send nobody reviews never does (§5; ruling 14): it asks every time instead, whatever its
    // cell. The text is read as it would go: restored by the turn's privacy layer, with its quote.
    // D-410 slice 12a — a follow-up answers nobody's email (it follows up the owner's own), so only whom it goes to and
    // its text are read: no email's look or sender check stands for it.
    const followUp = facts.kind === 'follow_up';
    const send_rule = aiAutomationSendRule({
      reads: followUp ? 'unmarked' : facts.mail.reads, from: facts.to, sender_check: followUp ? 'pass' : facts.mail.sender_check,
      alias_left: containsPotentialPiiAliasLiteral(reply),
      // D-410 slice 11 — nor a placeholder for someone to fill in, such as "[Owner]".
      placeholder_left: aiAutomationPlaceholdersIn(reply).length > 0,
      // D-410 slice 12c, its third part — nor an errand's reply: it speaks for the owner to a company (ruling 30).
      ...(facts.held.life.playbook === 'errand' ? { errand: true } : {}),
    }) ?? (awaitingLateContractor(facts.held.life) ? REVIEW_DELAY : undefined);
    // D-410 slice 12a — THE STOP LIST HOLDS (Purpose, §3.2): a reply its terms declare outreach (a follow-up) is refused
    // before anything is asked when its person is on the owner's stop list, or the list cannot be read. A person on it
    // stops the case: no follow-up can go to them.
    const terms = aiAutomationReplyTerms(facts.kind);
    const stopped = stopListRefusalOf(terms, { to: facts.to, body: reply }, deps.stopListed);
    if (stopped !== undefined) {
      if (stopped.record.id !== undefined && deps.stopListed?.(stopped.record.id) !== undefined) deps.store.stopOutreach(facts.held.case_id);
      return { ok: false, reason: 'classification_blocked', detail: `${stopped.words} ${stopped.fix}` };
    }
    return {
      ok: true,
      args: {
        body: reply, to: facts.to, answers: { slug: answers.slug, record_id: answers.record_id },
        ...(facts.kind === 'reminder' ? { reminder: true } : {}),
        ...(followUp ? { follow_up: true } : {}),
        ...(typeof fix_offered === 'string' ? { fix_offered } : {}),
        ...(price_held !== undefined && price_held.listed.length + price_held.lower.length > 0 ? { price_held } : {}),
      },
      terms,
      settles,
      reading,
      rows: replyAskRows(reply, facts.mail, facts.to, replyAiLine(facts.held, settings ?? {}),
        answersOlder({ case_id: facts.held.case_id, settles })),
      ...(send_rule !== undefined ? { send_rule } : {}),
    };
  };

  /** Slice 4a — send a case's reply, once its cell or the owner lets it (§3.3, §7). Read again first: the case, the
   *  email it answers, that a reply to it has no answer yet, that it still goes to that email's From, and, in a case its
   *  automation prices, that the price worked out again still holds its amounts (D-410 part 5e, §3.9). Sent from the
   *  case's mailbox in the email's thread (`Re:` its subject, In-Reply-To and References naming it), with one
   *  reconciliation id per answer, so a second attempt at the same answer is refused by the send claim (D-207). Then
   *  the email is answered, the case waits on its sender (`reply_sent`), and the new-sender floor ends.
   *
   *  D-410 slice 10 — what a send nobody reviews never does (§5) is decided before it is asked (`prepareCall`'s
   *  `send_rule`): a reply that breaks it asks every time. Every reply goes with the AI line its automation's settings
   *  hold as it goes, and one its cell let go is marked automatic (`Auto-Submitted`). ⚠ Not yet the caps, which come
   *  before Auto does (slice 10's next step). */
  const sendReply = async (input: {
    /** Revalidate a reviewed alternative after the last await. */
    readonly beforeSend?: () => void;
    readonly source: ExecutionSource;
    readonly args: unknown;
    /** The arguments the owner changed on the ask (`ChatDispatchContext.owner_edits`). */
    readonly owner_edits?: readonly string[];
    /** The Chat the call was made in (`ChatDispatchContext.session_id`): where a draft is kept. */
    readonly session_id?: string;
    /** D-410 slice 10 — its cell let it go, so no person read it (`ChatDispatchContext.ai_automation_unreviewed`). */
    readonly unreviewed?: boolean;
  }): Promise<ChatDispatchResult> => {
    const raw = input.args !== null && typeof input.args === 'object' && !Array.isArray(input.args)
      ? input.args as Record<string, unknown> : {};
    const body = typeof raw.body === 'string' ? raw.body.trim() : '';
    const pinned = raw.answers !== null && typeof raw.answers === 'object' ? raw.answers as Record<string, unknown> : {};
    const answers = typeof pinned.slug === 'string' && typeof pinned.record_id === 'string'
      ? { slug: pinned.slug, record_id: pinned.record_id } : undefined;
    if (body.length === 0 || body.length > AI_AUTOMATION_REPLY_BODY_MAX_CHARS || answers === undefined || typeof raw.to !== 'string') {
      return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.changed };
    }
    const facts = await replyFacts(input.source, answers, body);
    if ('refused' in facts) return { ok: false, reason: 'classification_blocked', detail: facts.refused };
    const reminder = raw.reminder === true;
    // D-410 slice 12a — an outreach case sends only follow-ups, each while its case still waits for it.
    const outreach = facts.held.life.playbook === 'outreach';
    const followUp = raw.follow_up === true;
    if (!reminder && facts.kind === 'answered') {
      return { ok: false, reason: 'classification_blocked',
        detail: outreach ? AI_AUTOMATION_REPLY_WORDS.follow_up_over : AI_AUTOMATION_REPLY_WORDS.answered };
    }
    // Slice 4a, part 1's sixth step — a case the owner holds only drafts (ruling 15): a reply prepared as a draft, or
    // one let run after the owner took the case over (an ask they answered as they took it), is kept in the case's
    // Chat as a draft and never sent.
    if (raw.draft === true || facts.held.life.handed_over || aiAutomationOf(input.source)?.draft_only
      || settingsOf(deps.dishById(facts.held.dish_id))?.draft_only) {
      if (input.beforeSend) return {ok:false, reason:'classification_blocked', detail:AI_AUTOMATION_REPLY_WORDS.changed};
      return keepReplyDraft({
        held: facts.held, answers, body, prepared_as_draft: raw.draft === true,
        session_id: input.session_id ?? facts.held.chat_session_id,
        settles: aiAutomationReplySettles(outreach ? 'follow_up' : reminder ? 'reminder' : 'reply', answers, facts.held.life.waiting_since),
      });
    }
    if (followUp !== outreach || (followUp && facts.kind !== 'follow_up')) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.follow_up_over };
    }
    if (deps.sendMail === undefined) {
      return { ok: false, reason: 'connection_unavailable', detail: 'This server cannot send mail, so the reply was not sent.' };
    }
    // A reminder follows up the wait it was asked in: once the sender wrote, or the wait's reminder went, it is not
    // sent. A case waiting again (the owner handed it back) has a new wait, which this reminder then follows up once.
    if (reminder && (facts.held.life.waiting_since === undefined || facts.held.life.reminder_sent === true)) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.reminder_over };
    }
    if (aiAutomationAddressOf(raw.to) !== facts.to) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.changed };
    }
    // D-410 part 5e, step 2 — the price run again as the reply goes (§3.9, read fresh): an amount its case's price held
    // as the reply was asked that the price worked out now does not hold as it did, or no price now, and it is not
    // sent; the case keeps the new price. A text the owner rewrote on the ask is theirs, and goes as they wrote it.
    const checkPrice = raw.price_held !== undefined && input.owner_edits?.includes('body') !== true;
    if (checkPrice) {
      const was = priceHeldOf(raw.price_held);
      if (was === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_REPLY_WORDS.changed };
      const changed = await priceChangedSince(facts.held, facts.mail, answers, body, was);
      if (changed !== undefined) return { ok: false, reason: 'classification_blocked', detail: changed };
    }
    // A price recipe can run long enough for the owner to answer, pause, or take over. Check the live case
    // after the last await. Nothing may yield between these checks and handing the reply to the mailbox.
    const held = deps.store.caseById(facts.held.case_id);
    if (held === null || held.dish_id !== facts.held.dish_id || held.life.playbook !== facts.held.life.playbook
      || (held.life.closed && !facts.held.life.closed)) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.gone };
    }
    const settles = aiAutomationReplySettles(followUp ? 'follow_up' : reminder ? 'reminder' : 'reply', answers, held.life.waiting_since);
    if (held.life.handed_over) {
      if (input.beforeSend) return {ok:false, reason:'classification_blocked', detail:AI_AUTOMATION_REPLY_WORDS.changed};
      return keepReplyDraft({ held, answers, body, prepared_as_draft: false, session_id: input.session_id ?? held.chat_session_id, settles });
    }
    const dish = deps.dishById(held.dish_id);
    const settings = settingsOf(dish);
    if (settings === undefined || dish?.enabled === false || settings.paused || deps.isPaused()) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.inactive };
    }
    if (!outreach && held.life.playbook !== 'errand') {
      const message = deps.store.message(held.dish_id, answers.slug, answers.record_id);
      if (message?.case_id !== held.case_id) {
        return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.no_email };
      }
      if (!reminder && message.answered_at !== null) {
        return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.answered };
      }
      // A quote uses this case's latest requirements. Independent questions (e.g. two candidate emails)
      // can each have a reply that the owner explicitly approved.
      if (checkPrice && deps.store.newerMessageThan(held.case_id, answers)) {
        return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.newer };
      }
    }
    const { mail } = facts;
    // D-410 slice 10 — the AI line, as the automation's settings hold it now (§5): the owner's yes does not drop it.
    const aiLine = replyAiLine(held, settings);
    const parent = mail.rfc_message_id;
    const reconciliation_id = aiAutomationReplyReconciliationId(held.case_id, settles);
    let sent: MailSendResult;
    input.beforeSend?.();
    try {
      sent = await deps.sendMail(answers.slug, {
        to: [facts.to],
        subject: mailChatAnswerSubject(mail.subject ?? ''),
        body_text: aiAutomationReplyWithAiLine(body, aiLine),
        // D-410 slice 10 — a reply nobody read first is marked automatic, so an auto-responder leaves it be (§5).
        ...(input.unreviewed === true ? { automatic: true } : {}),
        ...(parent !== undefined
          ? { in_reply_to: `<${parent}>`, references: mailChatAnswerReferences(mail.in_reply_to !== undefined ? [mail.in_reply_to] : [], parent) }
          : {}),
        ...(mail.thread_id !== null ? { thread_id: mail.thread_id } : {}),
        reconciliation_id,
      });
    } catch (error) {
      log('ai automation reply not sent', { case_id: held.case_id, error: error instanceof Error ? error.name : 'error',
        claim: deps.sendClaimStatus?.(reconciliation_id) ?? null });
      return {
        ok: false, reason: 'execution_error',
        detail: provenNotSent(reconciliation_id)
          ? `The reply was not sent: ${error instanceof Error ? error.message : String(error)}`
          : AI_AUTOMATION_REPLY_WORDS.unsure,
      };
    }
    // An owner reviewing a new offer cannot be credited with an earlier reply. The mail
    // claim identifies the question being answered, not which wording was delivered.
    if (input.beforeSend && sent.already_sent) {
      return { ok:true, result:{ sent:false, already_sent:true } };
    }
    // The case moves once per answer, read from the case and not from the send's result: an earlier attempt at the
    // same answer that went (`already_sent`) may have stopped before it moved the case.
    const at = now();
    const after = deps.store.caseById(held.case_id);
    const moves = followUp
      ? after !== null && after.life.playbook === 'outreach' && after.life.state === 'waiting' && after.life.reminded === true
      : reminder
        ? after !== null && after.life.waiting_since !== undefined && after.life.reminder_sent !== true
        : deps.store.answerMessage(held.dish_id, answers.slug, answers.record_id, at);
    if (moves) {
      // §7.2 — a reply that offers a fix starts the 7 quiet days to resolved. What it offers was read from the turn's
      // draft: a text the owner rewrote is theirs and is not read again, so it offers none Recued knows of.
      const offers_fix = typeof raw.fix_offered === 'string' && raw.fix_offered.length > 0
        && input.owner_edits?.includes('body') !== true;
      // D-410 slice 12a — a follow-up moves its outreach case as a reminder moves a support case: its wait's send went.
      // Each process reply answers just its own question. Approvals can arrive in either order.
      if (after?.life.playbook !== 'hiring' || !deps.store.hasUnanswered(held.case_id)) {
        deps.store.step(held.case_id, { kind: 'reply_sent', at, by: 'automation', offers_fix, ...(reminder || followUp ? { reminder: true } : {}) });
      }
      if (!followUp) await senderAnswered(held);
    }
    log('ai automation reply sent', { case_id: held.case_id, reminder, ...(followUp ? { follow_up: true } : {}),
      ...(sent.already_sent === true ? { earlier: true } : {}) });
    return { ok: true, result: { sent: true, to: facts.to, ...(reminder ? { reminder: true } : {}), ...(followUp ? { follow_up: true } : {}) } };
  };

  /** Slice 4a, part 1's sixth step — a reply kept in the case's Chat as a draft, never sent (ruling 15). One prepared as
   *  a send whose ask waited is withdrawn in the log: what it asked was never done. One prepared as a draft keeps the
   *  outcome its cell or the owner gave it. */
  const keepReplyDraft = async (input: {
    readonly held: AiAutomationCase; readonly answers: { readonly slug: string; readonly record_id: string };
    readonly body: string; readonly session_id: string | null; readonly settles: string; readonly prepared_as_draft: boolean;
  }): Promise<ChatDispatchResult> => {
    const { held, session_id } = input;
    const kept = session_id !== null && deps.keepDraft !== undefined && await deps.keepDraft({
      session_id, body: input.body, answers: input.answers, key: `${held.case_id}\n${input.settles}\n${input.body}`,
    }).catch(() => false);
    if (!input.prepared_as_draft) {
      const ask = deps.store.waitingAskFor(held.case_id, input.settles);
      if (ask !== null) deps.store.settleAction(ask.action_id, 'withdrawn');
    }
    log('ai automation reply kept as a draft', { case_id: held.case_id, kept });
    return kept
      ? { ok: true, result: { sent: false, drafted: true, note: AI_AUTOMATION_REPLY_WORDS.drafted } }
      : { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.not_drafted };
  };

  /** Slice 4b — the automation's name on a case's view, when it has one. */
  /** An entry of a case's log as the owner reads it (§7, §17): a case's view and its automation's log say it alike. */
  const caseActionOf = (action: AiAutomationAction): AiAutomationCaseAction => ({
    action_id: action.action_id, tool_name: action.tool_name, turn_id: action.turn_id, decision: action.decision,
    ...(action.grid !== undefined ? { grid: action.grid } : {}),
    ...(action.hold_run_id !== undefined ? { hold_run_id: action.hold_run_id } : {}),
    ...(action.outcome !== undefined ? { outcome: action.outcome } : {}),
    ...(action.withdrawn_because !== undefined ? { withdrawn_because: action.withdrawn_because } : {}),
    ...(action.outcome === 'failed' && mayHaveGone(action) ? { unconfirmed: true as const } : {}),
    decided_at: action.decided_at,
    ...(action.settled_at !== undefined ? { settled_at: action.settled_at } : {}),
    ...(action.corrected_at !== undefined ? { corrected_at: action.corrected_at } : {}),
  });
  const withAutomationName = (name: string | undefined): { automation_name?: string } =>
    name !== undefined && name.trim() !== '' ? { automation_name: name.trim() } : {};
  /** Slice 4b — what each of Recued's presets would have done with the automation's last calls, from the log's own
   *  rows (§1.1, §17.3): its What it does says it, and slice 9 shows it beside each preset of its grid (ruling 27). */
  const presetCountsOf = (automation_id: string): AiAutomationPresetCounts => {
    const rows = deps.store.logOf(automation_id, AI_AUTOMATION_WHAT_CALLS_READ + 1);
    const decided = rows.slice(0, AI_AUTOMATION_WHAT_CALLS_READ)
      .flatMap(({ action }) => action.grid?.by_preset !== undefined ? [action.grid.by_preset] : []);
    const on_its_own = Object.fromEntries(GRID_PRESET_NAMES.map((preset) => [
      preset, decided.filter((cells) => cells[preset] === 'auto' || cells[preset] === 'notify_first').length,
    ])) as Record<GridPresetName, number>;
    return {
      read: Math.min(rows.length, AI_AUTOMATION_WHAT_CALLS_READ), total: decided.length,
      more: rows.length > AI_AUTOMATION_WHAT_CALLS_READ, on_its_own,
    };
  };
  /** D-410 slice 9 — its asks whose Why names a promise its notes do not state, among its newest calls, as What it does
   *  counts them toward that gap (§17.3): each ask once, and each kind of promise it named. */
  const unstatedAsksOf = (automation_id: string): AiAutomationUnstatedAsks => {
    const by_kind: Partial<Record<AiAutomationPromiseKind, number>> = {};
    let asks = 0;
    for (const { action } of deps.store.logOf(automation_id, AI_AUTOMATION_WHAT_CALLS_READ)) {
      const named = action.grid?.unstated;
      const kinds = [...new Set(Array.isArray(named) ? named.filter(isAiAutomationPromiseKind) : [])];
      if (kinds.length === 0) continue;
      asks += 1;
      for (const kind of kinds) by_kind[kind] = (by_kind[kind] ?? 0) + 1;
    }
    return { asks, by_kind };
  };
  /** D-410 slice 9, part 3 (ruling 27) — what an automation knows and reads, for its settings (§6): its notes by the
   *  titles its turn lists them by, in its knowledge set's order; those its turn can no longer read; the owner's other
   *  notes, newest first; and each lookup Recued declares, with whether its app is installed (null: not readable). The
   *  owner's notes are listed first, so a store that cannot be read fails the read rather than calling its notes gone.
   *  Null when its dish is gone or keeps no AI automation settings. */
  /** D-410 part 5c, step 4a — what a booking app can book, read live for the automation's page (§7.5): its event or
   *  appointment types, by the id the setting keeps and the name the owner reads. Null for no such automation. */
  const bookingTypes = async (request: AiAutomationBookingChoicesRequest): Promise<AiAutomationBookingTypes | null> => {
    if ('automation_id' in request && deps.dishById(request.automation_id)?.ai_automation === undefined) return null;
    const { app } = request;
    const name = BOOKING_APP_NAMES[app];
    const unreadable = { app, unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS.unreadable(name) };
    if (deps.bookingAppRead === undefined) return { app, unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS.not_installed(name) };
    const plan = AI_AUTOMATION_BOOKING_TYPE_READS[app];
    try {
      let args: Record<string, unknown> = {};
      if (plan.first !== undefined) {
        const first = await deps.bookingAppRead(app, plan.first.op, {});
        if ('unavailable' in first) return { app, unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS[first.unavailable](name) };
        const value = valueAtPath(first.result, plan.first.from);
        if (typeof value !== 'string' || value === '') return unreadable;
        args = { [plan.first.takes]: value };
      }
      const listed = await deps.bookingAppRead(app, plan.op, args);
      if ('unavailable' in listed) return { app, unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS[listed.unavailable](name) };
      const types = aiAutomationBookingTypesOf(app, listed.result);
      return types === undefined ? unreadable : { app, types };
    } catch (error) {
      log('ai automation: what a booking app can book was not read', { app, error: error instanceof Error ? error.message : String(error) });
      return unreadable;
    }
  };

  const knowledgeRead = async (automation_id: string | null): Promise<AiAutomationKnowledgeRead | null> => {
    const dish = automation_id === null ? undefined : deps.dishById(automation_id);
    const parsed = dish?.ai_automation === undefined ? undefined : parseDishAiAutomation(dish.ai_automation);
    if (automation_id !== null && parsed?.ok !== true) return null;
    const ids = parsed?.ok ? parsed.value.knowledge?.memory_ids ?? [] : [];
    const owned = deps.ownerNotes === undefined ? [] : await deps.ownerNotes();
    const offered = owned.filter((note) => !ids.includes(note.memory_id)).sort((a, b) => b.ts - a.ts)
      .slice(0, AI_AUTOMATION_NOTE_CHOICES_MAX).map((note) => note.memory_id);
    const wanted = [...ids, ...offered];
    const read = new Map((wanted.length === 0 ? [] : await deps.readKnowledge(wanted)).map((note) => [note.memory_id, note]));
    const choices = (memory_ids: readonly string[]): AiAutomationNoteChoice[] => memory_ids.flatMap((memory_id) => {
      const note = read.get(memory_id);
      return note === undefined ? [] : [{ memory_id, title: noteTitleOf(note) }];
    });
    return {
      notes: choices(ids),
      gone: ids.filter((memory_id) => !read.has(memory_id)),
      others: choices(offered),
      ...(automation_id === null && deps.noteCreateRequestIds && { note_create_request_ids: true as const }),
      ...(automation_id === null && owned.length > AI_AUTOMATION_NOTE_CHOICES_MAX && { recent_notes_only: true as const }),
      lookups: Object.keys(SENDER_LOOKUPS).map((op_id) => {
        const words = AI_AUTOMATION_LOOKUP_OWNER_WORDS[op_id];
        let installed: boolean | null = null;
        try {
          installed = deps.whatItDoes?.lookupInstalled(op_id) ?? null;
        } catch (error) {
          log('ai automation knowledge read: a lookup\'s app could not be read', { op_id, error: String(error) });
        }
        return { op_id, finds: words?.finds ?? op_id, app: words?.app ?? op_id, installed };
      }),
    };
  };
  /** D-410 slice 9, the Automation page's half (ruling 27) — what each preset would have done, for an automation's grid
   *  on its page. Null when its dish is gone, or keeps no AI automation. */
  const rehearsalPresets = (automation_id: string): AiAutomationPresetCounts | null =>
    deps.dishById(automation_id)?.ai_automation === undefined ? null : presetCountsOf(automation_id);
  /** Slice 4b — the automation's What it does (§17.3): every piece of it as it stands, read where it is set, in the
   *  owner's words. Null when its dish is gone or keeps no AI automation settings. Each piece is read on its own: one
   *  that cannot be read is said to be unreadable on its own line, and the rest are read as they are. */
  const whatItDoes = async (automation_id: string): Promise<AiAutomationWhatItDoes | null> => {
    const readers = deps.whatItDoes;
    const dish = deps.dishById(automation_id);
    const parsed = dish?.ai_automation === undefined ? undefined : parseDishAiAutomation(dish.ai_automation);
    if (readers === undefined || dish === undefined || parsed?.ok !== true) return null;
    const settings = parsed.value;
    const unread = (piece: string, error: unknown): 'unreadable' => {
      deps.log?.('what it does: a piece could not be read', { automation_id, piece, error: String(error) });
      return 'unreadable';
    };
    const read = <T>(piece: string, reader: () => T): T | 'unreadable' => {
      try {
        return reader();
      } catch (error) {
        return unread(piece, error);
      }
    };
    const readLater = async <T>(piece: string, reader: () => Promise<T>): Promise<T | 'unreadable'> => {
      try {
        return await reader();
      } catch (error) {
        return unread(piece, error);
      }
    };
    // A name that cannot be read is left out, as an ask leaves it out: the page names the automation by what it is.
    const nameOf = (dish_id: string): string | undefined => {
      try {
        return withAutomationName(deps.automationName?.(dish_id)).automation_name;
      } catch (error) {
        unread('name', error);
        return undefined;
      }
    };
    const now = deps.now?.() ?? Date.now();
    const time_zone = readers.timeZone === undefined ? undefined : read('time zone', readers.timeZone);
    const pausedAllOf = (pauses: ReturnType<AiAutomationWhatReaders['pauses']> | 'unreadable'): AiAutomationWhatFacts['paused_all'] =>
      pauses === 'unreadable' ? 'unreadable' : {
        ai: pauses.ai_until !== null && now < pauses.ai_until,
        ...(pauses.ai_until !== null && now < pauses.ai_until ? { ai_until: pauses.ai_until } : {}),
        server: pauses.server,
      };
    // D-410 part 5d, step 4d — a paid-documents automation's page: its orders, its document and its asks, nothing of mail.
    const paid = readers.paidDocuments;
    if (paid !== undefined && read('works', () => paid.worksOf(dish.recipe_id)) === 'paid_documents') {
      const offer_id = settings.paid_documents?.offer_id;
      const offer = offer_id === undefined ? null : read('offer', (): AiAutomationPaidDocumentsOffer => {
        const listed = paid.offer(offer_id);
        return listed === null ? { offer_id, gone: true }
          : { offer_id, display_name: listed.display_name, document: listed.kind === 'document', state: listed.state };
      });
      // As the server routes an order: the others switched over that name its offer, or, naming none, name none too.
      const shared = read('others', () => paidDocumentClaimShared(
        { dish_id: automation_id, ...(offer_id !== undefined ? { offer_id } : {}) }, paid.automations(),
      ).map((other) => ({ automation_id: other.dish_id, name: nameOf(other.dish_id) ?? 'Another automation' })));
      const mode = read('document', () => paid.modeOf(automation_id));
      const channels = await readLater('channels', () => readers.askChannels());
      return aiAutomationPaidDocumentsWhatItDoes({
        automation_id,
        name: nameOf(automation_id) ?? 'This automation',
        settings,
        dish_on: dish.enabled !== false,
        offer,
        shared,
        mode,
        // D-410 slice 7, part 4 — the templates its approvals have taught it.
        learned: read('learned', () => deps.store.learnedCount(automation_id)),
        // D-410 ruling 33 — whether Stripe's disputes are read.
        ...(paid.disputes !== undefined ? { disputes: read('disputes', paid.disputes) } : {}),
        ask_channels: channels,
        paused_all: pausedAllOf(read('pauses', () => readers.pauses())),
        now,
        ...(time_zone !== undefined && time_zone !== 'unreadable' ? { time_zone } : {}),
      });
    }
    // D-410 slice 12d, what the owner sees, its third step — a store-orders automation's page: its store, how far it has
    // read it, and the orders it follows, nothing of mail.
    const stores = readers.storeOrders;
    if (stores !== undefined && read('works', () => stores.worksOf(dish.recipe_id)) === 'store_orders') {
      const decided = read('store', () => stores.storeOf(automation_id));
      const on = decided !== 'unreadable' && 'connection' in decided ? decided : undefined;
      const display_name = on === undefined ? undefined : read('store', () => stores.displayName(on.connection));
      const progress = on === undefined ? undefined : read('read', () => deps.store.storeOrderReadsOf(automation_id, on.connection));
      return aiAutomationStoreOrdersWhatItDoes({
        automation_id,
        name: nameOf(automation_id) ?? 'This automation',
        settings,
        dish_on: dish.enabled !== false,
        store: decided === 'unreadable' ? 'unreadable' : 'none' in decided ? { none: decided.none }
          : { connection: decided.connection,
            ...(display_name !== undefined && display_name !== 'unreadable' && display_name.trim() !== ''
              ? { display_name: display_name.trim() } : {}) },
        shared: decided === 'unreadable' ? 'unreadable' : 'none' in decided ? []
          : decided.shared.map((other) => ({ automation_id: other, name: nameOf(other) ?? 'Another automation' })),
        ...(progress === 'unreadable' ? { read_to: 'unreadable' as const }
          : progress !== undefined && progress !== null ? { read_to: progress.read_to } : {}),
        ...(on?.failed !== undefined ? { read_failed: on.failed } : {}),
        // D-410 ruling 33 — whether its store's disputes are read.
        ...(on !== undefined ? { disputes: on.disputes } : {}),
        following: read('cases', () => deps.store.openStoreOrderCases(automation_id).length),
        paused_all: pausedAllOf(read('pauses', () => readers.pauses())),
        now,
        ...(time_zone !== undefined && time_zone !== 'unreadable' ? { time_zone } : {}),
      });
    }
    const memory_ids = settings.knowledge?.memory_ids ?? [];
    const found = memory_ids.length === 0 ? 0 : await readLater('knowledge', () => readers.notesFound(memory_ids));
    const model = settings.model_source_id;
    const modelReady = model === undefined ? undefined : read('model', () => readers.modelSetUp(model));
    const comments = readers.comments;
    const publicWork = comments && read('works', () => comments.worksOf(dish.recipe_id));
    if (comments !== undefined && (publicWork === 'comments' || publicWork === 'discord')) {
      const channel = read('YouTube', () => comments.channelFor(automation_id));
      const on = channel !== 'unreadable' && 'connection' in channel ? channel : undefined;
      const display = on && read('YouTube connection', () => comments.displayName(on.connection));
      return aiAutomationCommentsWhatItDoes({
        discord: publicWork === 'discord',
        automation_id, name: nameOf(automation_id) ?? 'This automation', settings, dish_on: dish.enabled !== false, channel,
        ...(display && display !== 'unreadable' ? { display_name: display } : {}),
        shared: (on?.shared ?? []).map((id) => ({ automation_id: id, name: nameOf(id) ?? 'Another automation' })),
        knowledge: found === 'unreadable' ? 'unreadable' : { found, deleted: memory_ids.length - found },
        model_set_up: modelReady === 'unreadable' ? undefined : modelReady,
        ask_channels: await readLater('asks', () => readers.askChannels()),
        paused_all: pausedAllOf(read('pauses', () => readers.pauses())),
        now, ...(time_zone !== undefined && time_zone !== 'unreadable' ? { time_zone } : {}),
      });
    }
    const taken = read('mail', () => readers.mailOf(automation_id));
    // Each a lookup Recued declares: settings holding any other are refused whole (`parseDishAiAutomation`).
    const lookups = (settings.reach?.lookups ?? []).map((op_id) => {
      const installed = read('lookup', () => readers.lookupInstalled(op_id));
      return { op_id, installed: installed === 'unreadable' ? undefined : installed };
    });
    const data_apps = [...new Set((settings.reach?.data ?? []).map((op_id) => {
      const app = read('data', () => readers.appOf(op_id));
      return app === 'unreadable' ? op_id : app;
    }))];
    // What each preset would have done with its calls, from the log's own rows (read while Recued is locked too).
    const calls = read('log', () => presetCountsOf(automation_id));
    // Slice 9 — and which of its asks a note would have answered (§17.3).
    const unstated = read('log', () => unstatedAsksOf(automation_id));
    const channels = await readLater('channels', () => readers.askChannels());
    const pauses = read('pauses', () => readers.pauses());
    // The other automations on, with a trigger on, that take new emails to one of its mailboxes, each with the mailboxes
    // both take.
    const onItsMail = (taken: AiAutomationMailTaken, counts: (other: AiAutomationDish) => boolean): AiAutomationWhatOther[] =>
      readers.dishes().flatMap((other) => {
        if (other.dish_id === automation_id || other.enabled === false || !counts(other)) return [];
        const theirs = readers.mailOf(other.dish_id);
        if (!theirs.dish_on || theirs.triggers_on === 0) return [];
        const all = taken.all && theirs.all;
        const mailboxes = all ? []
          : taken.all ? theirs.mailboxes
            : theirs.all ? taken.mailboxes
              : taken.mailboxes.filter((address) => theirs.mailboxes.includes(address));
        if (!all && mailboxes.length === 0) return [];
        return [{ automation_id: other.dish_id, name: nameOf(other.dish_id) ?? 'Another automation', mailboxes, all }];
      });
    // Those that would claim a new thread: switched over, with a model chosen (as `dispatchWorks` claims).
    const others = taken === 'unreadable' ? 'unreadable'
      : read('others', () => onItsMail(taken, (other) => switchedOverAiAutomation(other)?.model_source_id !== undefined));
    // D-432 — and those without Recued's AI, which one it takes does not start (`threadWorker`).
    const held_back = taken === 'unreadable' ? 'unreadable'
      : read('held back', () => onItsMail(taken, (other) => switchedOverAiAutomation(other) === undefined));
    // Ruling 17 — the owner's recipes its records can start, by the kinds its grid lets it make (§6.1).
    const starts = await readLater('record starts',
      () => readers.recordStarts(automation_id, aiAutomationRecordKinds(settings.grid)));
    // D-410 slice 7, part 3 — how many live rules its approvals have taught it.
    const learned = read('learned', () => deps.store.learnedCount(automation_id));
    // D-410 slice 10, part 4, step 4c-3 — its busiest hour and day, which raise its limits, counted as its turn counts
    // them (as `limitsHistory`); and the messages its Notify first cells wait for, read only when one does.
    const limits_history = read('limits', (): AiAutomationLimitsHistory => {
      const { busiest_hour, busiest_day } = deps.store.limitCounts(automation_id, '', now);
      return { busiest_hour, busiest_day };
    });
    // D-410 ruling 28 — which of its mailboxes no sender passes in: read over IMAP, their server's check not pinned.
    const unpinnedOf = readers.unpinnedMailboxes;
    const unpinned = unpinnedOf === undefined || taken === 'unreadable' ? undefined
      : read('mailboxes', () => unpinnedOf().filter((address) => taken.mailboxes.includes(address)));
    const waitsFor = aiAutomationDayMessagesUsed(aiAutomationNotifyFirstCells(settings.grid).map((cell) => cell.timing));
    const messages = waitsFor.length === 0 ? undefined : await readLater('messages', () => dayMessages());
    // D-410 slice 12e, its fifth part — Rental Book, while it takes tenants' requests: without it, nothing finds a tenant.
    const rentOffers = deps.rent?.offers;
    const rental_book = settings.tenant_requests === undefined || rentOffers === undefined ? undefined
      : read('rental book', () => rentOffers(automation_id)?.rental_book);
    const facts: AiAutomationWhatFacts = {
      automation_id,
      name: nameOf(automation_id) ?? 'This automation',
      settings,
      dish_on: dish.enabled !== false,
      sources: taken === 'unreadable' ? 'unreadable' : {
        all: taken.all, mailboxes: taken.mailboxes, triggers: taken.triggers, triggers_on: taken.triggers_on,
        filtered: taken.filtered,
      },
      ...(unpinned !== undefined ? { unpinned } : {}),
      knowledge: found === 'unreadable' ? 'unreadable' : { found, deleted: memory_ids.length - found },
      lookups,
      ...(settings.hiring ? { hiring_ready: read('hiring', () => deps.candidateLookup?.ready(settings.hiring!.tracker) ?? false) } : {}),
      data_apps,
      model_set_up: modelReady === 'unreadable' ? undefined : modelReady,
      calls,
      unstated,
      ask_channels: channels,
      paused_all: pausedAllOf(pauses),
      others,
      held_back,
      starts,
      learned,
      limits_history,
      ...(messages !== undefined ? { messages } : {}),
      ...(deps.goalMail?.writes() === true ? { goals_write: true as const } : {}),
      ...(rental_book !== undefined ? { rental_book } : {}),
      now,
      ...(time_zone !== undefined && time_zone !== 'unreadable' ? { time_zone } : {}),
    };
    return aiAutomationWhatItDoes(facts);
  };
  /** Slice 4b — the Set up page's line for each AI automation (§17.3): a line for each dish of each recipe that declares
   *  one, else one saying the recipe is not switched on, as the Automation page says it of a recipe that starts on its
   *  own and has no dish. Each line is made from its What it does, so the two cannot disagree. A dish that keeps no AI
   *  settings keeps today's rules, as its mail is worked. Throws when the recipes or the dishes cannot be read. */
  const setup = async (): Promise<AiAutomationSetup> => {
    const recipes = deps.automationRecipes;
    if (deps.whatItDoes === undefined || recipes === undefined) throw new Error('This server lists no AI automations here.');
    const dishes = deps.whatItDoes.dishes();
    const automations: AiAutomationSetupLine[] = [];
    for (const { recipe_id, name } of recipes()) {
      const own = dishes.filter((dish) => dish.recipe_id === recipe_id);
      if (own.length === 0) automations.push(aiAutomationSetupLine({ recipe_id, name }));
      for (const dish of own) {
        // The dish's own name, as its cases name it; its recipe's when it has none, or when it cannot be read.
        let named: string | undefined;
        try {
          named = withAutomationName(deps.automationName?.(dish.dish_id)).automation_name;
        } catch (error) {
          deps.log?.('set up: an automation\'s name could not be read', { automation_id: dish.dish_id, error: String(error) });
        }
        automations.push(aiAutomationSetupLine({
          recipe_id,
          name: named ?? name,
          dish: {
            automation_id: dish.dish_id,
            dish_on: dish.enabled !== false,
            page: dish.ai_automation === undefined ? 'todays_rules' : await whatItDoes(dish.dish_id),
          },
        }));
      }
    }
    return { automations };
  };
  /** An entry as its automation's log lists it, and a learned rule the asks that taught it: with its case, and that
   *  case's name as its Chat is titled now, read for the listing and kept nowhere else. */
  const logEntryOf = (row: { readonly action: AiAutomationAction; readonly chat_session_id: string | null }): AiAutomationLogEntry => {
    const case_name = caseNameOf(row.chat_session_id);
    return {
      ...caseActionOf(row.action), case_id: row.action.case_id, chat_session_id: row.chat_session_id,
      ...(case_name !== undefined ? { case_name } : {}),
    };
  };
  /** Slice 4b — an automation's log, a page at a time, for its page (§17.1): its cases' entries, newest first, each with
   *  its case and the case's Chat. One more is read than shown, to know whether an older one is there. D-410 slice 10 —
   *  `counted`: only what a digest counted of it, in the span its digest read. */
  const logPage = (request: AiAutomationLogRequest): AiAutomationLogPage => {
    const counted = request.counted === undefined ? undefined : {
      kind: request.counted.kind, from: request.counted.at - AI_AUTOMATION_DIGEST_SPAN_MS[request.counted.span], to: request.counted.at,
    };
    const rows = deps.store.logOf(request.automation_id, AI_AUTOMATION_LOG_PAGE + 1, request.cursor, counted);
    const shown = rows.slice(0, AI_AUTOMATION_LOG_PAGE);
    const last = shown.at(-1);
    const alert = counted === undefined && request.cursor === undefined
      ? deps.gateLedger?.recentAlert?.(request.automation_id) : undefined;
    return {
      ...(alert !== undefined ? { refusal_alert: alert } : {}),
      entries: shown.map(logEntryOf),
      ...(rows.length > AI_AUTOMATION_LOG_PAGE && last !== undefined
        ? { next_cursor: { decided_at: last.action.decided_at, action_id: last.action.action_id } } : {}),
    };
  };
  /** D-410 slice 7, part 3 — an automation's live rules, or every automation's (none named: for Contracts), the newest
   *  learned first (§17.1; ruling 24): what each lets go and where it holds, in the owner's words, and the asks that
   *  taught it as its log lists them, each linking to its case. The notes a rule names are read once for all of them;
   *  notes that cannot be read are said to be removed, never guessed. A rule of an automation in rehearsal says it waits
   *  for Auto (§1.1); with Auto on (slice 10, part 4) it goes. */
  const learnedRules = async (request: AiAutomationLearnedRequest): Promise<AiAutomationLearnedList> => {
    const rows = await deps.store.learnedRules(request.automation_id);
    const noteIds = [...new Set(rows.flatMap((row) => row.atom?.answer?.notes ?? []))];
    const titles = new Map<string, string>();
    if (noteIds.length > 0) {
      try {
        for (const note of await deps.readKnowledge(noteIds)) titles.set(note.memory_id, noteTitleOf(note));
      } catch (error) {
        log('learned rules: their notes could not be read', { notes: noteIds.length, error: String(error) });
      }
    }
    const names = new Map<string, string | undefined>();
    const nameOf = (dish_id: string): string | undefined => {
      if (!names.has(dish_id)) {
        let name: string | undefined;
        try {
          name = withAutomationName(deps.automationName?.(dish_id)).automation_name;
        } catch (error) {
          log('learned rules: an automation\'s name could not be read', { automation_id: dish_id, error: String(error) });
        }
        names.set(dish_id, name);
      }
      return names.get(dish_id);
    };
    return {
      rules: rows.map((row): AiAutomationLearnedRule => {
        const name = nameOf(row.dish_id);
        return {
          automation_id: row.dish_id,
          ...(name !== undefined ? { automation_name: name } : {}),
          key_hash: row.key_hash,
          what: aiAutomationLearnedWhat(row.atom, { note: (memory_id) => titles.get(memory_id) }),
          where: aiAutomationLearnedWhere(row),
          learned_at: row.learned_at,
          lapses_at: row.lapses_at,
          ...(aiAutomationAutoOn(settingsOf(deps.dishById(row.dish_id))) ? {} : { rehearsal: true as const }),
          taught_by: deps.store.actionsByIds(row.dish_id, row.taught_by).map(logEntryOf),
        };
      }),
    };
  };
  /** D-410 slice 7, part 3 — End rule (ruling 24): the owner ends one of an automation's rules. What it covers asks
   *  again, and its approvals count from now. */
  const endLearnedRule = (request: AiAutomationLearnedEndRequest): AiAutomationLearnedEnd => {
    const ended = deps.store.endRule(request.automation_id, request.key_hash);
    log('ai automation learned rule ended by the owner', { automation_id: request.automation_id, ended });
    return { ended };
  };
  /** D-410 slice 10, part 4 — an automation's setting as kept, switched over or not: Auto's review reads it either way. */
  const keptSettingsOf = (dish: AiAutomationDish | undefined): DishAiAutomation | undefined => {
    if (dish?.ai_automation === undefined) return undefined;
    const parsed = parseDishAiAutomation(dish.ai_automation);
    return parsed.ok ? parsed.value : undefined;
  };
  /** What its grid would have done with the calls it asked the owner about in rehearsal, among its last calls (§1.1):
   *  those ranked 2 or more, since a look or a draft goes on its own in rehearsal too and a refused call asked nobody.
   *  Each by Recued's preset's cell where its grid is one, as its settings count each preset (after the same
   *  tighteners), else by the cell its own grid held at the call. */
  const autoRehearsalOf = (automation_id: string, grid: DishAiAutomation['grid']): AiAutomationAutoRehearsal => {
    const rows = deps.store.logOf(automation_id, AI_AUTOMATION_WHAT_CALLS_READ + 1);
    const asked = rows.slice(0, AI_AUTOMATION_WHAT_CALLS_READ).flatMap(({ action }) =>
      action.grid?.rehearsal === true && action.grid.action === 'ask' && action.grid.action_rank >= 2 ? [action.grid] : []);
    const cellOf = (logged: (typeof asked)[number]): string | undefined =>
      grid.preset === 'custom' ? logged.cell : logged.by_preset?.[grid.preset];
    return {
      read: Math.min(rows.length, AI_AUTOMATION_WHAT_CALLS_READ), total: asked.length,
      more: rows.length > AI_AUTOMATION_WHAT_CALLS_READ,
      on_its_own: asked.filter((logged) => cellOf(logged) === 'auto' || cellOf(logged) === 'notify_first').length,
    };
  };
  /** What the switch echoes: what the review showed that Auto would act on, never its counts, which move with each call:
   *  whether it is switched over, its cells and their timings, the owner's limits, and its live rules. */
  const autoDigestOf = (settings: DishAiAutomation, rule_keys: readonly string[]): string =>
    createHash('sha256').update(JSON.stringify({
      switched_over: settings.switched_over, cells: gridCells(settings.grid), notify_first: settings.grid.notify_first ?? null,
      limits: settings.limits ?? null, rules: [...rule_keys].sort(),
    })).digest('hex');
  /** D-410 slice 10, part 4 — what switching an automation's Auto on would let it do (§1.1; the owner, 2026-12-11: its
   *  owner's call, whenever they choose): what its grid would have done in rehearsal, each cell that acts on its own,
   *  the rules it learned, which go at once, and its limits, with the digest its switch echoes. Null: no such
   *  automation. A part that cannot be read throws: a review that cannot say what Auto would do is no review. */
  const autoReview = async (automation_id: string): Promise<AiAutomationAutoReview | null> => {
    if (keptSettingsOf(deps.dishById(automation_id)) === undefined) return null;
    const { rules } = await learnedRules({ automation_id });
    // Read after the rules, so the review and its digest are of the settings as they stand now.
    const settings = keptSettingsOf(deps.dishById(automation_id));
    if (settings === undefined) return null;
    const counts = deps.store.limitCounts(automation_id, '', now());
    const name = withAutomationName(deps.automationName?.(automation_id)).automation_name;
    return {
      automation_id,
      ...(name !== undefined ? { automation_name: name } : {}),
      switched_over: settings.switched_over,
      ...(aiAutomationAutoOn(settings) ? { on_at: settings.auto!.on_at } : {}),
      grid: settings.grid.preset,
      rehearsal: autoRehearsalOf(automation_id, settings.grid),
      columns: aiAutomationAutoColumns(settings.grid),
      learned: rules.map((rule) => ({ what: rule.what, where: rule.where })),
      limits: aiAutomationLimits(settings, counts),
      ...(settings.limits !== undefined ? { limits_owner: true as const } : {}),
      review_digest: autoDigestOf(settings, rules.map((rule) => rule.key_hash)),
    };
  };
  /** D-410 slice 10, part 4 — what its limits follow, for its settings (§4; ruling 11): its busiest hour and day of the
   *  last 30, counted as its turn counts them, from which its settings work out the limits it acts within. Null: no such
   *  automation. */
  const limitsHistory = (automation_id: string): AiAutomationLimitsHistory | null => {
    if (keptSettingsOf(deps.dishById(automation_id)) === undefined) return null;
    const { busiest_hour, busiest_day } = deps.store.limitCounts(automation_id, '', now());
    return { busiest_hour, busiest_day };
  };
  /** D-410 slice 10, part 4, step 4c-2b — the messages Notify first's cells wait for, for an automation's settings
   *  (§4.1): each as the server has it, or null when none can be told. The owner's own, so one read serves every
   *  automation. */
  /** D-410 slice 12b, its fourth part — the mailboxes an automation's invoice reminders may go from, for its setting
   *  (`ai_automation.invoice_reminders.mailboxes`). Null: no such automation. `unavailable`: this server composes no
   *  invoice reminders. */
  const reminderMailboxes = (automation_id: string): AiAutomationReminderMailboxes | null | 'unavailable' =>
    deps.gettingPaid === undefined ? 'unavailable' : deps.gettingPaid.mailboxes(automation_id);

  const dayMessages = async (): Promise<AiAutomationDayMessages> => {
    const state = deps.notifyFirst?.messageState;
    if (state === undefined) return { your_day: null, close_the_day: null };
    const [your_day, close_the_day] = await Promise.all([state('your_day'), state('close_the_day')]);
    return { your_day, close_the_day };
  };
  /** D-410 slice 10 — the digest (§8): what each AI automation did in the `span` before `at`, by its name, in the order
   *  its dishes are kept: one switched over, or that was and acted since. One whose counts cannot be read says so; one
   *  whose name cannot be read is named by its recipe. Empty when this server lists no automations here. */
  const digest = (span: AiAutomationDigestSpan, at: number): AiAutomationDigestEntry[] => {
    const readers = deps.whatItDoes;
    if (readers === undefined) return [];
    const recipeNames = new Map((deps.automationRecipes?.() ?? []).map(({ recipe_id, name }) => [recipe_id, name]));
    return readers.dishes().filter((dish) => dish.ai_automation !== undefined).map((dish): AiAutomationDigestEntry => {
      let named: string | undefined;
      try {
        named = withAutomationName(deps.automationName?.(dish.dish_id)).automation_name;
      } catch (error) {
        log('digest: an automation\'s name could not be read', { automation_id: dish.dish_id, error: String(error) });
      }
      const name = named ?? recipeNames.get(dish.recipe_id) ?? 'An AI automation';
      try {
        const from = at - AI_AUTOMATION_DIGEST_SPAN_MS[span];
        const counts = deps.store.digestCounts(dish.dish_id, from, at);
        const gate = deps.gateLedger?.counts(dish.dish_id, from, at);
        return { automation_id: dish.dish_id, name, counts: gate === undefined ? counts
          : { ...counts, checks_refused: gate.refused, on_owner_word: ownerWordOps(gate.owner_word) } };
      } catch (error) {
        log('digest: what an automation did could not be read', { automation_id: dish.dish_id, error: String(error) });
        return { automation_id: dish.dish_id, name, counts: 'unreadable' };
      }
    });
  };
  /** D-410 slice 10 — the ops that ran on the owner's word, in the owner's words, most first: two ops said alike are one
   *  line, with their counts added. One with no words of its own, or whose words cannot be read, is an action Recued
   *  could not name: the digest goes to the owner, who reads no op's id. */
  const ownerWordOps = (
    ops: readonly { readonly ingredient_id: string; readonly operation_id: string; readonly count: number }[],
  ): Array<{ readonly op: string; readonly count: number }> => {
    const byWords = new Map<string, number>();
    for (const one of ops) {
      let words: string | undefined;
      try {
        words = deps.opLabel?.(one.ingredient_id, one.operation_id);
      } catch (error) {
        log('digest: an op\'s words could not be read', { operation_id: one.operation_id, error: String(error) });
      }
      const op = words ?? 'an action Recued could not name';
      byWords.set(op, (byWords.get(op) ?? 0) + one.count);
    }
    return [...byWords].map(([op, count]) => ({ op, count })).sort((a, b) => b.count - a.count);
  };
  /** …and whether there is any here for it to say, by the same list: with none, the digest is neither offered nor sent. */
  const hasAutomations = (): boolean => deps.whatItDoes?.dishes().some((dish) => dish.ai_automation !== undefined) === true;
  /** D-410 slice 10, part 4 — the owner's yes to Auto's review: Auto on from now, with what they were shown kept (§8).
   *  Refused when it keeps today's rules, when the review no longer holds (`moved`), or when its dish could not be
   *  written. On already, it stays on from when it was switched on. Null: no such automation. */
  const switchAutoOn = async (request: AiAutomationAutoSwitchOnRequest):
    Promise<{ readonly on_at: number } | { readonly refused: 'not_switched_over' | 'moved' | 'unwritable' } | null> => {
    const review = await autoReview(request.automation_id);
    if (review === null) return null;
    if (!review.switched_over) return { refused: 'not_switched_over' };
    if (review.on_at !== undefined) return { on_at: review.on_at };
    if (review.review_digest !== request.review_digest) return { refused: 'moved' };
    const on_at = now();
    if (deps.keepAuto?.(request.automation_id, { on_at }) !== true) return { refused: 'unwritable' };
    try {
      deps.store.autoSwitchedOn(request.automation_id, on_at, review);
    } catch (error) {
      log('ai automation auto: what the owner was shown was not kept', { automation_id: request.automation_id, error: String(error) });
    }
    log('ai automation auto switched on', { automation_id: request.automation_id, rules: review.learned.length });
    return { on_at };
  };
  /** D-410 slice 10, part 4 — Auto went off: its switch kept as ended, and its learned rules ended (ruling 24). */
  const autoOff = (automation_id: string, why: AiAutomationAutoOffWhy): number => {
    try {
      const rules_ended = deps.store.autoEnded(automation_id, why, now());
      log('ai automation auto off', { automation_id, why, rules_ended });
      return rules_ended;
    } catch (error) {
      // Auto is off on its dish already, so nothing goes on its own: a rule left live waits, as every rule in rehearsal.
      log('ai automation auto off: its rules were not ended', { automation_id, why, error: String(error) });
      return 0;
    }
  };
  /** D-410 slice 10, part 4 — Turn off Auto: every cell asks again, with the automation still running, and the rules it
   *  learned end (ruling 24). Off already, nothing changes. Null: no such automation. */
  const turnAutoOff = (automation_id: string): AiAutomationAutoTurnedOff | 'unwritable' | null => {
    const settings = keptSettingsOf(deps.dishById(automation_id));
    if (settings === undefined) return null;
    if (settings.auto === undefined) return { turned_off: false, rules_ended: 0 };
    if (deps.keepAuto?.(automation_id, null) !== true) return 'unwritable';
    return { turned_off: true, rules_ended: autoOff(automation_id, 'turned_off') };
  };
  /** Slice 4b — each case's Chat, for the Chat list: its automation, and whether the owner holds it. */
  const chatCases = (chat_session_ids?: readonly string[]): Map<string, ChatSessionAiCase> =>
    new Map([...deps.store.chatCases(chat_session_ids)].map(([chat_session_id, held]) =>
      [chat_session_id, { automation_id: held.dish_id, handed_over: held.handed_over, ...(held.comment ? { comment: held.comment } : {}) }]));
  /** Slice 4b — the automations with cases, named as a case's header names them, for the Chat list's filter. */
  const caseAutomations = (): ChatSessionAiAutomation[] => deps.store.caseDishes().map((dish_id) => {
    const name = withAutomationName(deps.automationName?.(dish_id)).automation_name;
    return { automation_id: dish_id, ...(name !== undefined ? { name } : {}) };
  });
  /** Slice 4a, part 1's sixth step — a case as its owner reads it (§7, §17), or null when there is none. */
  const caseView = async (ref: AiAutomationCaseRef): Promise<AiAutomationCaseView | null> => {
    const found = 'case_id' in ref ? deps.store.caseById(ref.case_id) : deps.store.caseByChat(ref.chat_session_id);
    return found === null ? null : viewOf(found);
  };
  const visitRevision = (held:AiAutomationCase) => held.life.playbook === 'tenant_request' &&
    held.life.state === 'booked' && held.life.visit && !held.life.closed
    ? createHash('sha256').update(JSON.stringify([held.case_id,held.updated_at,held.life])).digest('hex') : undefined;
  const viewOf = async (held: AiAutomationCase): Promise<AiAutomationCaseView> => ({
    case_id: held.case_id,
    automation_id: held.dish_id,
    ...withAutomationName(deps.automationName?.(held.dish_id)),
    chat_session_id: held.chat_session_id,
    rank: held.rank,
    life: held.life,
    ...(visitRevision(held) && {visit_revision:visitRevision(held)!}),
    ...(held.timer_at !== undefined ? { timer_at: held.timer_at } : {}),
    // Sealed with the vault: while it is locked, the case shows no variables rather than failing whole, and says so
    // (slice 4b), so its header never reads a case it could not open as one where nothing was read. D-410 part 5e —
    // its price, or why it has none, sealed with them (§3.9).
    // Only the owner sees authors. The model's case.comment still uses its anonymous read.
    ...held.life.playbook === 'comment' ? await deps.store.commentThreadOf(held.case_id, 10).then(
      (thread) => ({
        variables: {},
        comments: thread.map(({ by, text, at, author, comment_id, unanswered }) => ({
          by, text, at, ...(author ? { name: author.name } : {}),
          ...(by === 'commenter' && unanswered ? { unanswered_id: comment_id } : {}),
        })),
      }),
      () => ({ variables: {}, variables_unread: true as const }),
    ) : held.life.playbook === 'hiring' ? { variables: {} } : await deps.store.details(held.case_id).then(
      (details) => ({ variables: details?.variables ?? {}, ...(details?.price !== undefined ? { price: details.price } : {}) }),
      () => ({ variables: {}, variables_unread: true as const }),
    ),
    actions: deps.store.actionsOfCase(held.case_id, AI_AUTOMATION_CASE_VIEW_ACTIONS).map(caseActionOf),
    ...waitingOf(held.case_id),
    created_at: held.created_at,
    updated_at: held.updated_at,
  });
  /** D-410 slice 10 — the case's calls held for their time, for their cards in its Chat (§4.1): each goes unless the
   *  owner stops it, at its time once its notice is out. */
  const waitingOf = (case_id: string): { waiting?: AiAutomationCaseWaiting[] } => {
    const waiting = deps.store.caseNotifyItems(case_id).map((item): AiAutomationCaseWaiting => ({
      hold_run_id: item.hold_run_id,
      state: item.state === 'going' ? 'going' : 'waiting',
      ...(item.due_at !== null ? { goes_at: item.due_at } : {}),
    }));
    return waiting.length > 0 ? { waiting } : {};
  };

  /** D-410 slice 10 — every call held for its time that still waits or is going now, of every automation, oldest
   *  first, for Today (§4.1, §17, §17.1): what it does, its automation, its case, when it goes once its notice is out,
   *  and that notice, which Stop and Stop all answer. One whose case or hold is gone is left out: nothing of it goes. */
  /** A case's name as Today shows it: its Chat's title, on one line; none for a case with no Chat, or a blank title. */
  const caseNameOf = (chat_session_id: string | null): string | undefined => {
    const name = chat_session_id === null ? undefined : deps.chatTitleOf?.(chat_session_id)?.replace(/\s+/gu, ' ').trim();
    return name === '' ? undefined : name;
  };
  const live = createLiveCases(deps,now, id => {
    const dish = deps.dishById(id);
    return dish?.enabled === false ? undefined : settingsOf(dish);
  },caseNameOf);
  const stoppedMail = new Map<string,string>([
    ['not_switched_over', HAND_WORDS.not_switched_over],
    ['model_unset', HAND_WORDS.model_unset],
    ['mail_gone', HAND_WORDS.mail_gone],
    ['hiring_owner', 'The candidate’s case needed your review.'],
    ['case_closed', 'The case was already closed.'],
    ['nothing_to_answer', 'Recued found no message left to answer.'],
    ['taken_over', 'You took over before Recued could reply.'],
    ['owner_answered', 'You answered the conversation.'],
    ['no_chat', 'The case had no Chat for a reply.'],
    ['start_failed', 'Recued could not start work on this email.'],
    ['not_worked', 'Processing stopped after repeated attempts.'],
  ]);
  const explainMail = (r: import('@recued/contracts').ExplainMailRequest): import('@recued/contracts').ExplainMailResult => {
    deps.store.assertUnlocked();
    const dish = deps.dishById(r.automation_id);
    if (!dish?.ai_automation) throw new RpcError('bad_request', 'Check the selected automation.', 400);
    const settings = settingsOf(dish);
    const mail = deps.readMail(r);
    const current = (reason:string) => ({ recorded:false,reason });
    if (!mail) return current(HAND_WORDS.mail_gone);
    const inbox = switchedOverAiAutomation(dish)?.inbox;
    if (inbox && inbox.slug !== r.slug) return current(HAND_WORDS.wrong_inbox);
    if (inbox && !settings) return current('Check the inbox and automation switch. The current connection may have changed.');
    const message = deps.store.message(r.automation_id,r.slug,r.record_id);
    if (message) return { recorded:true, case_id:message.case_id,
      reason:message.answered_at !== null ? 'An answer was recorded in this conversation.'
        : message.state === 'dropped' ? stoppedMail.get(message.reason ?? '') ?? 'Processing stopped before a reply was sent. Check the case history.'
        : message.state === 'waiting' ? 'This email is queued for processing.'
        : deps.store.caseNotifyItems(message.case_id).length ? 'This case has a scheduled action. Check the timing in Today.'
        : deps.store.waitingAsks(message.case_id).length ? 'This case is waiting for your approval.'
        : deps.store.caseById(message.case_id)?.life.handed_over ? 'The case is with you. No answer is recorded for this email.'
        : 'This email reached a case. No answer is recorded for it.' };
    const reason = deps.store.live.skipped(r.automation_id,r.slug,r.record_id,deps.mailboxIncarnation?.(r.slug) ?? undefined);
    if (reason) return { recorded:true,reason };
    if (!settings) return current(HAND_WORDS.not_switched_over);
    if (dish.enabled === false || settings.paused || deps.isPaused()) return current('Processing is paused.');
    if (!settings.model_source_id) return current(HAND_WORDS.model_unset);
    const declined = declines(settings,mail,r);
    if (declined) return current(HAND_WORDS[declined]);
    const holder = threadHolder(r);
    if (holder && holder !== dish.dish_id) return current(HAND_WORDS.thread_held);
    return current('No matching decision is on file. Check when this inbox was enabled and which messages its rules accept.');
  };
  const casesPage = (request: AutomationCasesRequest): AutomationCasesPage => {
    const rows = deps.store.casesOf(request.automation_id, AI_AUTOMATION_LOG_PAGE + 1, request.cursor);
    const cases = rows.slice(0, AI_AUTOMATION_LOG_PAGE).map(({ case_id, updated_at, chat_session_id }) => {
      const name = caseNameOf(chat_session_id);
      return { case_id, updated_at, ...(name ? { name } : {}) };
    });
    const last = cases.at(-1);
    return { cases, ...(last && rows.length > cases.length
      ? { next_cursor: { case_id: last.case_id, updated_at: last.updated_at } } : {}) };
  };
  const caseHistory = (request: AutomationHistoryRequest): AutomationHistoryPage | null => {
    const held = deps.store.caseById(request.case_id);
    if (!held || held.dish_id !== request.automation_id) return null;
    const { case_id, chat_session_id, rank, life, timer_at, created_at, updated_at } = held;
    const rows = deps.store.caseEvents(case_id, AI_AUTOMATION_LOG_PAGE + 1, request.cursor);
    const events = rows.slice(0, AI_AUTOMATION_LOG_PAGE).map(row =>
      row.kind === 'action' || row.kind === 'outcome' ? { ...row, action: caseActionOf(row.action) } : row);
    const last = events.at(-1);
    const { waiting } = waitingOf(case_id);
    const pending = deps.store.waitingAsks(case_id).filter(ask =>
      !waiting?.some(item => item.hold_run_id === ask.hold_run_id)).length;
    return {
      current: { case_id, automation_id: held.dish_id, chat_session_id, rank, life, created_at, updated_at,
        ...(timer_at !== undefined ? { timer_at } : {}), ...(waiting ? { waiting } : {}) },
      pending, events, ...(last && rows.length > events.length
        ? { next_cursor: { at: last.at, position: last.position } } : {}),
    };
  };
  const waitingList = async (): Promise<AiAutomationWaitingList> => {
    const holds = deps.notifyFirst?.holds;
    if (holds === undefined) return { items: [] };
    const queued = deps.store.notifyQueue(AI_AUTOMATION_WAITING_LIST_MAX + 1);
    const items: AiAutomationWaitingItem[] = [];
    for (const item of queued.slice(0, AI_AUTOMATION_WAITING_LIST_MAX)) {
      const held = deps.store.caseById(item.case_id);
      const checkpoint = held === null ? null : await holds.checkpoint(item.checkpoint_id).catch(() => null);
      if (held === null || checkpoint === null) continue;
      const case_name = caseNameOf(held.chat_session_id);
      items.push({
        hold_run_id: item.hold_run_id,
        state: item.state === 'going' ? 'going' : 'waiting',
        ...(item.due_at !== null ? { goes_at: item.due_at } : {}),
        automation_id: item.dish_id,
        ...withAutomationName(deps.automationName?.(item.dish_id)),
        case_id: item.case_id,
        chat_session_id: held.chat_session_id,
        ...(case_name !== undefined ? { case_name } : {}),
        what: whatOf(() => holds.what(checkpoint)),
        // D-410 slice 10, step 2d — its notice once its time counts: one a message is carrying has none to answer yet.
        ...(item.state === 'waiting' && item.ask_id !== null && item.due_at !== null
          ? { notice_ask_id: item.ask_id } : {}),
      });
    }
    return { items, ...(queued.length > AI_AUTOMATION_WAITING_LIST_MAX ? { more: true as const } : {}) };
  };
  /** Step 2d — Notify first's calls that wait for "Your day", for the daily stream to carry, or for Close the day, for
   *  the evening notice to (§4.1): each with its case's name as Today shows it. Undefined without Notify first. */
  const dayMessageItems = (timing: 'your_day' | 'close_the_day' = 'your_day') => notifyFirst === undefined ? undefined
    : notifyFirstMessageItems(notifyFirst, timing, (case_id) => {
      const held = deps.store.caseById(case_id);
      return held === null ? undefined : caseNameOf(held.chat_session_id);
    });
  /** What a call held for its time does, as its ask says it; "An action" when that cannot be read. */
  const whatOf = (read: () => string): string => {
    try {
      return read().trim() || 'An action';
    } catch {
      return 'An action';
    }
  };

  /** Slice 4a, part 1's sixth step — the owner takes a case over (ruling 15, §7): what waits in it is withdrawn at once,
   *  its messages and its asks (from Approvals and every channel they reached), each withdrawn reply kept in its Chat as
   *  a draft. Its timers stop with the step. From now on the automation only drafts in it, until it is handed back.
   *  Taken over again, it withdraws whatever came to wait since. Null for a case that is not there. */
  const takeOver = async (case_id: string): Promise<AiAutomationTakeOverResult | null> => {
    const held = deps.store.caseById(case_id);
    if (held === null) return null;
    const stepped = deps.store.step(case_id, { kind: 'take_over', at: now() });
    const dropped = deps.store.withdrawWaiting(case_id, now(), 'taken_over');
    const { withdrawn, drafts } = await withdrawAsks(stepped ? { ...held, life: stepped.life } : held, 'taken_over');
    // D-410 slice 12b — a getting-paid case's reminder still waiting is the owner's no more: its ask is closed.
    if (stepped?.life.playbook === 'getting_paid') await deps.gettingPaid?.withdraw(case_id, stepped.because, 'taken_over');
    // D-410 slice 12e, its fourth part — and a rent case's reminder still waiting: the owner chases the rent now.
    if (stepped?.life.playbook === 'rent') await deps.rent?.withdraw(case_id, stepped.because, 'taken_over');
    // D-410 slice 12c — and an errand case's ask, still open, is the owner's no more to answer: it is closed.
    if (stepped?.life.playbook === 'errand') await deps.errands?.withdraw(case_id, stepped.because);
    // D-410 slice 12e, its third part — and a tenant's request's day still waiting to be told: the owner tells them. An
    // email to its contractor still waits: the owner's yes to it is theirs to give.
    if (stepped?.life.playbook === 'tenant_request') {
      await deps.tenantContractors?.withdraw(case_id, stepped.because, 'taken_over', ['visit']);
    }
    log('ai automation case taken over', { case_id, dropped, withdrawn, drafts });
    return { case: await viewOf(deps.store.caseById(case_id) ?? held), withdrawn, drafts, dropped };
  };

  /** Slice 4a, part 1's sixth step — the owner hands a case back (ruling 15): the automation works the customer's newest
   *  unanswered message as a new one. Nothing withdrawn comes back on its own. A case not handed over is left as it is.
   *  Null for a case that is not there. */
  const handBack = async (case_id: string): Promise<AiAutomationHandBackResult | null> => {
    const held = deps.store.caseById(case_id);
    if (held === null) return null;
    const stepped = deps.store.step(case_id, { kind: 'hand_back', at: now() });
    const comment = held.life.playbook === 'comment';
    const working_newest = stepped?.effects.includes('work_newest') === true
      && (comment ? deps.store.requeueNewestComment(case_id) : deps.store.requeueNewest(case_id) !== null);
    log('ai automation case handed back', { case_id, working_newest });
    // Comments run at the next sweep, subject to the same channel, pause and model checks as a new comment.
    if (working_newest && !comment) kick();
    return { case: await viewOf(deps.store.caseById(case_id) ?? held), working_newest };
  };

  /** D-410 slice 12e, its fifth part — the owner says a tenant's request is done (ruling 32): it closes, and an email to
   *  its contractor or its day's notice to the tenant, still waiting for the owner, is withdrawn, as when the tenant says
   *  so. Its other asks stay the owner's to answer. Null for a case that is not there; `not_a_request` for any other
   *  playbook's, which has no Done of the owner's. One already done is left as it is. */
  const visitCancelled = async (case_id:string, revision:string):Promise<AiAutomationTenantRequestDoneResult|null> => {
    const held = deps.store.caseById(case_id);
    if (!held) return null;
    if (visitRevision(held) !== revision) throw new RpcError('resource_changed','The visit changed. Review the new date.',409);
    const step = deps.store.step(case_id,{kind:'visit_cancelled',at:now()});
    if (!step?.effects.includes('withdraw')) throw new RpcError('resource_changed','Review this repair again.',409);
    await deps.tenantContractors?.withdraw(case_id,step.because);
    const current = deps.store.caseById(case_id);
    return current && {case:await viewOf(current)};
  };

  const requestDone = async (case_id: string): Promise<AiAutomationTenantRequestDoneResult | null | 'not_a_request'> => {
    const held = deps.store.caseById(case_id);
    if (held === null) return null;
    if (held.life.playbook !== 'tenant_request') return 'not_a_request';
    const stepped = deps.store.step(case_id, { kind: 'tenant_request_done', at: now() });
    if (stepped?.effects.includes('close') === true) await deps.tenantContractors?.withdraw(case_id, stepped.because);
    log('ai automation tenant request done', { case_id, closed: stepped?.effects.includes('close') === true });
    return { case: await viewOf(deps.store.caseById(case_id) ?? held) };
  };

  /** D-410 slice 12e, its fifth part — what an automation's tenants' setting offers, for its form
   *  (`ai_automation.tenant_requests.offers`). Null: no such automation. `unavailable`: this server chases no rent. */
  const tenantRequestsOffers = (automation_id: string): AiAutomationTenantRequestsOffers | null | 'unavailable' =>
    deps.rent === undefined ? 'unavailable' : deps.rent.offers(automation_id);

  /** Slice 4a, part 1's sixth step — the words for a case the owner holds (ruling 15), which the gates read where they
   *  read a pause: a look or a draft still runs, anything more is refused. Undefined while it is not held. */
  const caseHeld = (case_id: string): string | undefined =>
    deps.store.caseById(case_id)?.life.handed_over === true ? AI_AUTOMATION_CASE_HELD : undefined;

  /** D-410 slice 7 — what the automation has learned of a call its turn makes, for the gate (ruling 24): the keys the
   *  call is learned under, kept with the call sealed, and how far each is learned. Undefined for a call outside an
   *  automation, or one that is not learned (`aiAutomationLearnAtoms`). Never throws: a learning that cannot be read is
   *  none, and the call asks. */
  const learningFor = (input: {
    readonly source: ExecutionSource; readonly tool_name: string; readonly args: unknown;
    readonly action_rank: ActionRank; readonly term: OpTermId | null;
    /** Part 2 — the turn the call is made in: what it read keys a Reply's answer. */
    readonly turn_id?: string;
  }): GridLearning | undefined => {
    try {
      const automation = aiAutomationOf(input.source);
      if (automation === undefined) return undefined;
      const atoms = aiAutomationLearnAtoms(input.tool_name, input.args);
      if (atoms === undefined || atoms.length === 0) return undefined;
      const keys = atoms.map((atom) => ({
        atom,
        key_hash: aiAutomationLearnKeyHash({
          automation_id: automation.automation_id, action_rank: input.action_rank,
          incident_rank: automation.incident_rank, term: input.term, atom,
        }),
      }));
      deps.store.noteLearnKeys({
        dish_id: automation.automation_id, tool_name: input.tool_name, action_rank: input.action_rank,
        incident_rank: automation.incident_rank, term: input.term, keys,
      });
      const standing = deps.store.learningOf(automation.automation_id, keys.map((key) => key.key_hash), now());
      // Part 2 — a Reply in the case, at Routine or Normal, while the reach is limited: its answer too, learned apart from
      // whom it goes to, by what its turn read (ruling 9, Q6; ruling 26). A reply drawn from nothing has no answer.
      const reads = input.tool_name === AI_AUTOMATION_REPLY_TOOL && input.term === 'reply' && input.turn_id !== undefined
        && (automation.incident_rank === 'routine' || automation.incident_rank === 'normal')
        && aiAutomationReachLimited(aiAutomationTurnReachOf(input.source)?.reach)
        ? deps.store.turnReads(automation.automation_id, input.turn_id) : undefined;
      const answerAtom = reads === undefined ? undefined : aiAutomationAnswerAtom(reads);
      const answer = answerAtom === undefined ? undefined : ((): GridLearning['answer'] => {
        const key = aiAutomationLearnKeyHash({
          automation_id: automation.automation_id, action_rank: input.action_rank,
          incident_rank: automation.incident_rank, term: input.term, atom: answerAtom,
        });
        deps.store.noteLearnKeys({
          dish_id: automation.automation_id, tool_name: input.tool_name, action_rank: input.action_rank,
          incident_rank: automation.incident_rank, term: input.term, keys: [{ key_hash: key, atom: answerAtom }],
        });
        return { key, ...deps.store.learningOf(automation.automation_id, [key], now()) };
      })();
      return {
        keys: keys.map((key) => key.key_hash),
        per: atoms.some((atom) => atom.recipient !== undefined) ? 'address' : 'call',
        learned: standing.learned,
        approvals: standing.approvals,
        ...(answer !== undefined ? { answer } : {}),
      };
    } catch (error) {
      log('ai automation learning was not read', { tool_name: input.tool_name, error: String(error) });
      return undefined;
    }
  };

  /** D-410 slice 7, part 2 — the case's turn reads the owner's notes (ruling 26; §6): with none named, their titles by
   *  number (a note's place in the automation's knowledge set); with numbers, those notes whole, and the read is kept for
   *  the turn, so its reply is learned by what it drew on (§4). Only the notes the owner gave this automation. */
  const readNotes = async (input: {
    readonly source: ExecutionSource; readonly args: unknown; readonly turn_id?: string;
  }): Promise<ChatDispatchResult> => {
    const automation = aiAutomationOf(input.source);
    const held = automation?.case_id === undefined ? null : deps.store.caseById(automation.case_id);
    if (automation === undefined || held === null || held.dish_id !== automation.automation_id) {
      return { ok: false, reason: 'classification_blocked', detail: AI_AUTOMATION_REPLY_WORDS.gone };
    }
    const named = aiAutomationNotesNamed(input.args);
    if (named === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_NOTES_WORDS.bad_notes };
    const memory_ids = settingsOf(deps.dishById(held.dish_id))?.knowledge?.memory_ids ?? [];
    const found = memory_ids.length === 0 ? [] : await deps.readKnowledge(memory_ids);
    const numbered = found
      .map((note) => ({ note, number: memory_ids.indexOf(note.memory_id) + 1 }))
      .filter((each) => each.number > 0);
    if (numbered.length === 0) return { ok: true, result: { notes: [], detail: AI_AUTOMATION_NOTES_WORDS.none } };
    if ('list' in named) {
      return { ok: true, result: { notes: numbered.map(({ note, number }) => ({ note: number, title: noteTitleOf(note) })) } };
    }
    const chosen = named.read.map((number) => numbered.find((each) => each.number === number));
    if (chosen.some((each) => each === undefined)) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_NOTES_WORDS.unknown };
    const read = chosen as Array<{ readonly note: AiAutomationKnowledgeNote; readonly number: number }>;
    if (input.turn_id !== undefined) {
      deps.store.noteTurnRead({
        dish_id: held.dish_id, case_id: held.case_id, turn_id: input.turn_id, kind: 'note', refs: read.map(({ note }) => note.memory_id),
      });
    }
    return { ok: true, result: { notes: read.map(({ note, number }) => ({ note: number, title: noteTitleOf(note), text: note.text })) } };
  };

  /** D-410 slice 7, part 2 — a lookup of the sender's records the case's turn made, kept for the turn by the lookup's
   *  name (ruling 26): its reply's answer is keyed by it, never by what it returned. */
  const noteLookupRead = (input: { readonly source: ExecutionSource; readonly turn_id?: string; readonly lookup: string }): void => {
    const automation = aiAutomationOf(input.source);
    if (automation?.case_id === undefined || input.turn_id === undefined) return;
    deps.store.noteTurnRead({
      dish_id: automation.automation_id, case_id: automation.case_id, turn_id: input.turn_id, kind: 'lookup', refs: [input.lookup],
    });
  };

  /** The model a case's continuation runs on: the one its dish chose (§15.1). */
  const modelOf = (source: AiAutomationTurnSource): ChatModelSourceId | undefined =>
    settingsOf(deps.dishById(source.ai_automation.automation_id))?.model_source_id;

  /** D-410 part 5e, step 1 — a price source's inputs from an email (§3.9): its sender, subject and text, and what its
   *  case in this automation has read; the owner's own over them. */
  const priceInputsOf = async (
    dish_id: string, email: { readonly slug: string; readonly record_id: string } | undefined, written: AiAutomationPriceInputs,
  ): Promise<{ readonly inputs: AiAutomationPriceInputs; readonly sender_unchecked?: true; readonly gone?: true }> => {
    if (email === undefined) return { inputs: written };
    const mail = deps.readMail(email);
    const stored = mail === null ? null : await deps.readEmail(email);
    if (mail === null || stored === null) return { inputs: written, gone: true };
    const message = deps.store.message(dish_id, email.slug, email.record_id);
    const details = message === null ? null : await deps.store.details(message.case_id);
    const read: Record<string, string> = {};
    for (const [name, value] of Object.entries(details?.variables ?? {})) {
      if (typeof value === 'string' && value.trim().length > 0) read[name] = value;
    }
    const inputs: AiAutomationPriceInputs = {
      sender: aiAutomationAddressOf(mail.from), subject: stored.subject, text: stored.body_text,
      ...(read.need !== undefined ? { need: read.need } : {}), ...(read.scope !== undefined ? { scope: read.scope } : {}),
      ...(read.timeframe !== undefined ? { timeframe: read.timeframe } : {}),
      ...(read.budget !== undefined ? { budget: read.budget } : {}),
      ...written,
    };
    return { inputs, ...(mail.sender_check !== 'pass' ? { sender_unchecked: true as const } : {}) };
  };

  /** D-410 part 5e, step 1 — what a price source works out on an email's inputs, as its form tries it before keeping it
   *  (§3.9): its recipe proven, run on the inputs as it was proven, and held by checkpoint 1 to the inputs' sender and
   *  the automation's ceilings as they stand. Sets nothing. Null: no such automation. */
  const tryPriceSource = async (
    request: { readonly automation_id: string; readonly price_source: AiAutomationPriceSourceDraft }
      & Pick<AiAutomationPriceTryRequest, 'email' | 'inputs'>,
  ): Promise<{ readonly tried: AiAutomationPriceTry; readonly source?: AiAutomationPriceSource } | null> => {
    const dish = deps.dishById(request.automation_id);
    const parsed = dish?.ai_automation === undefined ? undefined : parseDishAiAutomation(dish.ai_automation);
    if (dish === undefined || parsed?.ok !== true) return null;
    const given = await priceInputsOf(dish.dish_id, request.email, request.inputs ?? {});
    const { inputs } = given;
    if (given.gone === true) return { tried: { inputs, problems: ['That email is no longer in your mailbox: pick another.'] } };
    const noted = given.sender_unchecked === true ? { sender_unchecked: true as const } : {};
    if (deps.prices === undefined) {
      return { tried: { inputs, problems: ['This server works out no price: it runs no recipe for one.'], ...noted } };
    }
    const proof = await deps.prices.prove(request.price_source);
    if ('problems' in proof) return { tried: { inputs, problems: proof.problems, ...noted } };
    const asks = proof.asks_ai === true ? { asks_ai: true as const } : {};
    const sender = inputs.sender?.trim() ?? '';
    if (sender.length === 0) {
      return { tried: { inputs, problems: ['Name the sender: a price is held to the person who asked for it.'], ...noted, ...asks } };
    }
    const sales = parsed.value.sales;
    const holds: AiAutomationPriceHolds = {
      sender,
      ...(sales?.largest_total !== undefined ? { largest_total: sales.largest_total } : {}),
      ...(sales?.discount_limit !== undefined ? { discount_limit: sales.discount_limit } : {}),
    };
    const worked = await deps.prices.workOut(proof.source, inputs, holds);
    // Step 5 — a price that holds, tried at its lowest total too when its recipe takes the total agreed.
    const agreed = 'problems' in worked ? undefined : await agreedTryOf(proof.source, inputs, holds, worked.price);
    const tried: AiAutomationPriceTry = {
      inputs, problems: 'problems' in worked ? worked.problems : [],
      ...(worked.price !== undefined ? { price: worked.price } : {}), ...(agreed !== undefined ? { agreed } : {}), ...noted, ...asks,
    };
    return { tried, source: proof.source };
  };

  /** D-410 part 5e, step 5 — a recipe that takes the total agreed, tried at its price's lowest total as well, the least
   *  a reply may agree (§3.9): held as a reply's agreed price is, and with a quote when the full price has one, as a
   *  reply agreeing that total puts it in. None when the recipe takes no total agreed, or its price has no room. */
  const agreedTryOf = async (
    source: AiAutomationPriceSource, inputs: AiAutomationPriceInputs, holds: AiAutomationPriceHolds, price: AiAutomationPrice,
  ): Promise<AiAutomationPriceTryAgreed | undefined> => {
    const total = price.lowest_total;
    if (deps.prices === undefined || !aiAutomationPriceTakesAgreedTotal(source) || total === undefined
      || aiAutomationMoneyHundredths(total) >= aiAutomationMoneyHundredths(price.total)) return undefined;
    const at = await deps.prices.workOut(source, inputs, holds, { currency: price.currency, total });
    const problems = 'problems' in at ? [...at.problems] : [];
    if (!('problems' in at) && price.quote_text !== undefined && at.price.quote_text === undefined) {
      problems.push(`Given the total agreed, ${aiAutomationMoneyWords(price.currency, total)}, your recipe wrote no quote: a reply`
        + ' agreeing a lower total puts in your quote for that total, as it does your quote for the full price.');
    }
    return { total, ...(at.price !== undefined ? { price: at.price } : {}), problems };
  };

  /** D-410 part 5e, step 1 — keep a price source once its try holds, or take the automation's away (§3.9). Null: no
   *  such automation. */
  const setPriceSource = async (request: AiAutomationPriceSetRequest): Promise<AiAutomationPriceSet | null> => {
    const dish = deps.dishById(request.automation_id);
    const parsed = dish?.ai_automation === undefined ? undefined : parseDishAiAutomation(dish.ai_automation);
    if (dish === undefined || parsed?.ok !== true) return null;
    const now = parsed.value.sales?.price_source ?? null;
    if (request.price_source === null) {
      if (now === null) return { kept: false, price_source: null };
      if (deps.keepPriceSource?.(dish.dish_id, null) !== true) return null;
      log('ai automation price source taken away', { dish_id: dish.dish_id });
      return { kept: false, price_source: null };
    }
    const result = await tryPriceSource({
      automation_id: request.automation_id, price_source: request.price_source,
      ...(request.email !== undefined ? { email: request.email } : {}), ...(request.inputs !== undefined ? { inputs: request.inputs } : {}),
    });
    if (result === null) return null;
    const { tried, source } = result;
    if (!aiAutomationPriceTryHolds(tried) || source === undefined || deps.keepPriceSource === undefined) {
      return { kept: false, tried, price_source: now };
    }
    if (!deps.keepPriceSource(dish.dish_id, source)) return null;
    log('ai automation price source kept', { dish_id: dish.dish_id, recipe_id: source.recipe_id });
    return { kept: true, tried, price_source: source };
  };

  return {
    hand,
    threadHolder,
    dispatchWorks,
    onMailStored,
    modelOf,
    logAction, ran,
    holdSettled,
    learningFor,
    readNotes,
    noteLookupRead,
    prepareCall,
    turnBegins,
    /** D-410 slice 12a — the watches the owner gave their automation, opened as its outreach cases; and whether one
     *  holds a watch, which D-408 asks before it makes a draft of its own (ruling 29). */
    followWatches,
    holdsWatch,
    /** D-410 slice 12a — the automation that would follow up a watch on this mailbox (ruling 29), for D-408's start. */
    followerOf: (mailbox_slug: string): AiAutomationDish | undefined => followerDish(mailbox_slug),
    /** D-410 slice 12a — an email is an automation's own reply, known by Recued's send claim, never its headers alone. */
    sentByAutomation: (reconciliation_id: string | undefined): boolean =>
      isAiAutomationReplyReconciliationId(reconciliation_id) && (deps.sendClaimStatus?.(reconciliation_id) ?? null) !== null,
    /** D-410 part 5c, step 3b — a booking's case, for its call's handler; the case moved by what its call came to; and a
     *  call held at its app's gate, settled. */
    bookingCase,
    bookingAllowed: (source: import('@recued/contracts').ExecutionSource, at: number) => {
      const turn = aiAutomationOf(source), original = aiAutomationTurnBookingOf(source);
      if (!turn || !original || !turn.case_id || deps.isPaused()) return false;
      const held = deps.store.caseById(turn.case_id);
      if (!held || held.dish_id !== turn.automation_id || held.life.closed || held.life.handed_over || held.life.taken_over) return false;
      const current = turn.hiring && turn.interview_request ? bookingCase.hiring?.(turn.case_id, turn.interview_request)?.interview
        : bookingCase.currentBooking?.(turn.automation_id);
      const zone = bookingCase.timeZone();
      return !!current && current.app === original.app && current.event_type === original.event_type
        && current.ask_first_booking === original.ask_first_booking && current.afternoons_only === original.afternoons_only
        && bookingDays(original).join() === bookingDays(current).join()
        && (deps.availableAt?.(turn.automation_id,at) ?? true)
        && bookingDayAllowed(current, bookingLocalDay(at,zone)) && bookingHourAllowed(current, at, zone);
    },
    stepBooking: stepBookingQuietly,
    /** D-410 slice 12g, its second part, its third step — a comment's case, for its tools' handlers (ruling 35). */
    commentCase,
    mayResumeCommentReply: (source: ExecutionSource, connection: string, args: Record<string, unknown>) =>
      mayResumeCommentReply(commentCase, source, connection, args),
    /** …and the owner answered under its comment at YouTube: what waits for them in its case is withdrawn, as when they
     *  answer an email in its thread (ruling 15). */
    commentOwnerAnswered: async (case_id: string): Promise<void> => {
      const held = deps.store.caseById(case_id);
      if (held === null) return;
      const { withdrawn } = await withdrawAsks(held, 'owner_answered');
      if (withdrawn > 0) log('ai automation stood down: the owner answered', { case_id, withdrawn });
    },
    bookingRunSettled: (settled: { readonly run_id: string; readonly result: unknown; readonly state?: 'succeeded' | 'failed' | 'interrupted' }): void =>
      caseBookingRunSettled({
        caseIdByBookingRun: (run_id) => deps.store.caseIdByBookingRun(run_id),
        caseById: (case_id) => deps.store.caseById(case_id),
        step: stepBookingQuietly, now: () => now(),
      }, settled),
    sendReply,
    pastLimit,
    keepPastLimit,
    raiseKeptNow,
    /** D-410 slice 10 — a call held for its time whose time came and nobody stopped it: it is going, or went. No answer
     *  to its card can stop it now (§4.1). */
    goneUnstopped: (run_id: string): boolean => {
      const state = deps.store.notifyItem(run_id)?.state;
      return state === 'going' || state === 'went';
    },
    keepNotifyFirst,
    keepForItsTime,
    messageOn,
    waitingList,
    dayMessageItems,
    results:deps.store.evidence?.results, playbookShelf:deps.store.evidence?.shelf,
    savePlaybook:deps.store.evidence?.save,
    versions:(id:string,change?:import('@recued/contracts').RuleDraftRequest)=>{
      const settings=settingsOf(deps.dishById(id));
      if (!settings) throw new RpcError('not_found','Check the automation and refresh.',404);
      return change?deps.store.evidence.saveRule(change,settings):deps.store.evidence.history(id,settings);
    },
    caseView, casesPage, caseHistory, changeReminder: deps.store.changeReminder, liveCases: live.page, attention: live.attention,
    offer: createCaseOffers(deps, now, live, prepareCall, sendReply), explainMail, alternatives: live.alternatives,
    chatCases,
    caseAutomations,
    /** Slice 4b — an automation as its owner knows it, as a case's header names it, for its asks (§15.5). */
    automationNameOf: (dish_id: string): string | undefined => withAutomationName(deps.automationName?.(dish_id)).automation_name,
    logPage,
    /** D-410 slice 7, part 3 — its learned rules, and End rule. */
    learnedRules,
    endLearnedRule,
    wrongCall: (automation_id: string, action_id: string) => deps.store.wrongCall(automation_id, action_id),
    /** D-410 slice 9 (ruling 27) — what each preset would have done, for its grid's settings; part 3, what it knows and
     *  reads. */
    rehearsalPresets,
    /** D-410 slice 10, part 4 — Auto's review, its switch, and Turn off Auto; and the dish handler's word that a save
     *  switched an automation back to today's rules, Auto going off with it as Turn off Auto takes it. */
    autoReview,
    switchAutoOn,
    turnAutoOff,
    autoEnded: (dish_id: string): void => { autoOff(dish_id, 'switched_back'); },
    /** …and what its limits follow, for its settings, and the messages its Notify first cells wait for. */
    limitsHistory,
    dayMessages,
    reminderMailboxes,
    // D-410 slice 12e, its fifth part — what the tenants' setting offers, and the owner's Done on a tenant's request.
    tenantRequestsOffers,
    requestDone, visitCancelled,
    /** D-410 slice 10 — the digest, for the day message that carries it or its own (§8). */
    digest,
    hasAutomations,
    knowledgeRead,
    bookingTypes,
    whatItDoes,
    setup,
    suggestTemplate(request: import('@recued/contracts').TemplateRequest) {
      if (deps.isPaused() || !deps.suggestTemplate || !deps.whatItDoes?.modelSetUp(request.model)) {
        throw new RpcError('bad_request', 'Choose an available model and check that AI is on.', 400);
      }
      deps.store.assertUnlocked();
      return deps.suggestTemplate(request);
    },
    /** D-410 part 5e, step 1 — try a price source on an email's inputs (sets nothing), and keep one once its try holds. */
    tryPriceSource: async (request: AiAutomationPriceTryRequest): Promise<AiAutomationPriceTry | null> =>
      (await tryPriceSource(request))?.tried ?? null,
    setPriceSource,
    /** Ruling 17 — what a change would let each automation's records start, before it goes (§6.1). Sets nothing. */
    recordStartsPreview: (
      method: AiAutomationRecordStartsPreviewRequest['method'],
      request: Readonly<Record<string, unknown>>,
    ): Promise<AiAutomationRecordStartsPreview> => deps.recordStartsPreview === undefined
      ? Promise.reject(new Error('This server cannot read what a change would let its AI automations start.'))
      : deps.recordStartsPreview(method, request),
    takeOver,
    /** D-410 slice 12c, its third part's second half — the owner chose Cancel it on a renewal (ruling 30): the case's turn
     *  reads the company's email its case took the thread of, tells the owner how to cancel in a task, and drafts the
     *  cancellation when the company's address takes replies, which asks before it goes. Not started, saying why, when
     *  that email cannot be read in the case, or its automation cannot run a turn: the owner cancels it themselves. */
    startErrandCancel: async (case_id: string): Promise<{ readonly started: true } | { readonly started: false; readonly because: string }> => {
      const held = deps.store.caseById(case_id);
      if (held === null || held.life.playbook !== 'errand' || held.life.state !== 'cancelling' || held.life.closed
        || held.life.handed_over) {
        return { started: false, because: 'its case no longer waits to be cancelled' };
      }
      const dish = deps.dishById(held.dish_id);
      const settings = settingsOf(dish);
      if (dish === undefined || settings === undefined || settings.model_source_id === undefined) {
        return { started: false, because: 'its automation cannot run a turn now' };
      }
      if (settings.paused === true || deps.isPaused()) return { started: false, because: 'its automation is paused' };
      const details = await deps.store.details(case_id);
      const source = details?.source_mail;
      const mail = source === undefined ? null : deps.readMail(source);
      // Its turn reads only what the case holds: the emails in the thread it took (`caseHolds`).
      if (source === undefined || mail === null || isAiAutomationErrandCaseKey(held.thread_key)
        || held.thread_key !== threadKeyOf(source, mail.thread_id)) {
        return { started: false, because: 'Recued could not read the email it came in' };
      }
      const errand = await deps.errands?.factsOf(case_id);
      if (errand === undefined) return { started: false, because: 'Recued could not read its commitment' };
      const chat = await deps.threadChat(source);
      if (chat === null) return { started: false, because: 'Recued could not open its case\'s chat' };
      deps.store.attachChat(case_id, chat.chat_session_id);
      const lookalike = lookalikeOf(mail.from);
      const turnSource = aiAutomationTurnSource({
        dish_id: dish.dish_id, recipe_id: dish.recipe_id, settings, case_id, incident_rank: held.rank,
        sender_check: mail.sender_check, playbook: 'errand', ...(lookalike !== undefined ? { lookalike } : {}),
      });
      // Two turns, one call each, so neither waits behind the other's question to the owner: the cancellation, when the
      // company takes email, then how to cancel it, in a task. Driven live, a call made behind one waiting for the owner
      // was dropped once the conversation carried on.
      const takes_replies = !aiAutomationNoPersonAddress(aiAutomationAddressOf(mail.from));
      const messages = [
        ...(takes_replies ? [aiAutomationErrandCancelMessage({ case_id, rank: held.rank, errand })] : []),
        aiAutomationErrandHowToMessage({ case_id, rank: held.rank, errand, takes_replies }),
      ];
      try {
        for (const message of messages) {
          await deps.startTurn({
            session_id: chat.chat_session_id, title: chat.title, mail_ref: source, source: turnSource,
            model_source_id: settings.model_source_id, message,
          });
        }
      } catch (error) {
        log('ai automation errand cancel not started', { dish_id: dish.dish_id, case_id, error: error instanceof Error ? error.name : 'error' });
        return { started: false, because: 'its turn could not be started' };
      }
      log('ai automation errand cancel queued', { dish_id: dish.dish_id, case_id });
      return { started: true };
    },
    handBack,
    caseHeld,
    /** The automation's log since `since`, oldest first (§15.5). */
    actionsOf: (dish_id: string, since: number) => deps.store.actionsOf(dish_id, since),
    /** A dish deleted takes its cases with it (D-403). */
    // D-410 slice 10 — and what the gate kept of its calls for its digest.
    forgetDish: (dish_id: string): void => { deps.store.forgetDish(dish_id); deps.gateLedger?.forget(dish_id); },
    caseOf: (case_id: string): AiAutomationCase | null => deps.store.caseById(case_id),
    /** D-419 — its cases by kind, for a goal that counts them. */
    caseKinds: (dish_id: string) => deps.store.caseKinds(dish_id),
    /** Slice 4a, part 2's last step — the log's entry for a held write, for its ask's kind (§15.5). */
    actionByHold: (hold_run_id: string) => deps.store.actionByHold(hold_run_id),
    /** D-410 §15.5 (2026-12-17) — a call about to be held, noted until its log entry is written; and the note, for the
     *  line a messenger's ask carries while the log has none yet. */
    noteHeldCall,
    heldCallOf,
    /** D-410 slice 10 — a call held for its time, kept as an item: the case it is in, its hold and when it goes, for its
     *  notice's card (§15.5). */
    notifyItem: (hold_run_id: string): AiAutomationNotifyItem | null => deps.store.notifyItem(hold_run_id),
    /** …and asks approved together, every ask of one kind at once: counted once when learning comes (ruling 14). */
    markApprovedTogether: (hold_run_ids: readonly string[], group_id: string): number =>
      deps.store.markApprovedTogether(hold_run_ids, group_id),
    /** D-410 slice 7 — the mark taken back from an ask the approval did not answer: it counts on its own again. */
    unmarkApprovedTogether: (hold_run_id: string, group_id: string): boolean =>
      deps.store.unmarkApprovedTogether(hold_run_id, group_id),
    readsEarlier,
    /** The earlier email the turn's own answers, which its host opens for it beside that one (§6): what a customer's
     *  "Tuesday is fine" is about. Undefined when there is none, or none the turn reads. */
    answeredEmail: (attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>):
    { readonly slug: string; readonly record_id: string } | undefined => {
      const ref = attached[0] === undefined ? null : deps.mailAnswered?.(attached[0]) ?? null;
      return ref !== null && !attached.some((one) => one.slug === ref.slug && one.record_id === ref.record_id)
        && readsEarlier(attached, ref) ? ref : undefined;
    },
    /** …and what a reminder's turn holds instead: the reply it follows up. Undefined for any other turn. */
    repliedEmail: (source: ExecutionSource, attached: ReadonlyArray<{ readonly slug: string; readonly record_id: string }>):
    { readonly slug: string; readonly record_id: string } | undefined => {
      const case_id = aiAutomationOf(source)?.case_id;
      const held = case_id === undefined || attached[0] === undefined ? null : deps.store.caseById(case_id);
      return held !== null && held.life.playbook === 'support' && reminderDue(held.life) ? repliedTo(attached[0]!) ?? undefined : undefined;
    },
    /** Slice 4a — whether the case holds this email: one of the messages handed to it, which its turn reads, with the
     *  earlier ones of their conversation (`readsEarlier`).
     *  D-410 slice 12a — and an outreach case, never handed one, holds the owner's own emails in its thread: the one its
     *  watch follows up, attached to its turn and written from (ruling 29), and the follow-ups that went; nobody else's.
     *  Found driven live: its turn read the owner's email first, was refused, and wrote nothing. */
    caseHolds: (automation: { readonly automation_id: string; readonly case_id: string },
      ref: { readonly slug: string; readonly record_id: string }): boolean => {
      if (deps.store.message(automation.automation_id, ref.slug, ref.record_id)?.case_id === automation.case_id) return true;
      const held = deps.store.caseById(automation.case_id);
      if (held === null || held.dish_id !== automation.automation_id) return false;
      // D-410 slice 12c, its third part's second half — an errand case holds the emails in the thread it took: the
      // company's email its commitment was read from, which Cancel it's turn reads, and what came in it since.
      if (held.life.playbook === 'errand') {
        const mail = deps.readMail(ref);
        return mail !== null && !isAiAutomationErrandCaseKey(held.thread_key) && held.thread_key === threadKeyOf(ref, mail.thread_id);
      }
      if (held.life.playbook !== 'outreach') return false;
      const mail = deps.readMail(ref);
      if (mail === null) return false;
      const from = aiAutomationAddressOf(mail.from);
      return (deps.ownAddresses().has(from) || from === aiAutomationAddressOf(mail.mailbox_address))
        && held.thread_key === threadKeyOf(ref, mail.thread_id);
    },
    /** D-410 slice 6 — the case's sender, bare, read from where the store keeps it sealed: what a lookup of the sender's
     *  own records is pointed at (§6). Never put on the turn's source, which audit rows keep. */
    senderOf: async (case_id: string): Promise<string | undefined> => {
      const details = await deps.store.details(case_id);
      return details === null ? undefined : aiAutomationAddressOf(details.sender);
    },
    /** D-410 slice 11 — the sender a run one of this case's records started is held to (ruling 17; §3.4, 11): the case's
     *  sender, only while no message in it failed its sender check and its newest passed, as a turn's own calls are
     *  held only once its email passed (§2). Undefined: a sender nothing confirms, whom no record is held to. */
    passedSenderOf: async (case_id: string): Promise<string | undefined> => {
      const held = deps.store.caseById(case_id);
      if (held === null || held.forged) return undefined;
      const newest = deps.store.newestMessageOf(case_id);
      if (newest === null || deps.readMail({ slug: newest.slug, record_id: newest.record_id })?.sender_check !== 'pass') return undefined;
      const details = await deps.store.details(case_id);
      return details === null ? undefined : aiAutomationAddressOf(details.sender);
    },
    /** D-428 §5.3 — the email behind a run that this case started, by a milestone or a record: its newest, and whether a
     *  message in it failed its sender check. Undefined when no email is behind it (a comment's case). */
    caseEmail(case_id: string): { readonly forged: boolean; readonly email: { readonly slug: string; readonly record_id: string } } | undefined {
      const held = deps.store.caseById(case_id), newest = held === null ? null : deps.store.newestMessageOf(case_id);
      return held === null || newest === null ? undefined
        : { forged: held.forged, email: { slug: newest.slug, record_id: newest.record_id } };
    },
    /** D-410 slice 11 — a call held to this case's sender, refused because its record is not the sender's: a no in the
     *  case (ruling 12), which surfaces it and hands it over. */
    refusedAtRecord: async (case_id: string): Promise<void> => {
      const held = deps.store.caseById(case_id);
      if (held !== null) await stepNo(held, 'refused_who');
    },
    kick,
    /** Resolves once the current pass is done (tests). */
    settled: async (): Promise<void> => { while (running) await running; },
    stop(): void { stopped = true; if (timer) clearTimeout(timer); timer = undefined; },
  };
};

/** The turn's model preference for a dish's model choice: one of the owner's own keys, pinned, or the free pool. */
export const aiAutomationModelPref = (
  model: ChatModelSourceId,
): { current: 'byok' | 'free_pool'; source_id?: ChatModelSourceId } =>
  model === 'free_pool' ? { current: 'free_pool' } : { current: 'byok', source_id: model };

export type AiAutomationService = ReturnType<typeof createAiAutomationService>;
export type { IncidentRank };
