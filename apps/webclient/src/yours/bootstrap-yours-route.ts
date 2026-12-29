import { assetTypeChoices, needsHolder, reminderDates, reviewTypeChange, updateReminderPreview } from './asset-create.js';
import { assetWithSerial, mountParentEditor } from './asset-parent-editor.js';
import { mountReadingHistory } from './asset-reading-history.js';
import { mountAttributeReading, readingReceipt } from './asset-attribute-reading.js';
import { mountDeletionEditor } from './asset-deletion.js';
import { deletionOutcome } from './asset-deletion-view.js';
import { assetDeletionRequests, assetRequests } from './asset-requests.js';
import { assetLinkName, mountAssetLinkEditor } from './asset-link-editor.js';
import { mountReplacementEditor, renderReplacementReceipt, replacementName } from './asset-replacement-editor.js';
import { mountPickupEditor, type TransferSelection } from './asset-pickup-editor.js';
import { pickupContact } from './asset-pickup-view.js';
import { mountReturnDateEditor } from './asset-return-date-editor.js';
import { dateReceipt } from './asset-return-date-view.js';
import { mountLoanEditor } from './asset-loan-editor.js';
import { mountReservationEditor } from './asset-reservation-editor.js';
import { mountAssetDateEditor } from './asset-date-editor.js';
import { mountAssetCreateRecovery } from './asset-create-recovery.js';
import { thingStepWords, YOURS_PURSUIT_HISTORY_DEFAULT, shiftAssetDate, ASSET_CHAT_CONVERSATION, BODY_CHAT_SENT_KEPT, BODY_CLASS_ID, BODY_SUMMARY_RECIPE_ID, WEARABLE_CHECK_RECIPE_ID, WEARABLE_CLASS_ID, BODY_MEASURE_FIELDS, BODY_RANGES_SETTING, isBodyGoalField, readBodyGoal, readBodyRanges, readAssetChatConversation, ASSET_DOCUMENT_DETAILS_ATTRIBUTE, ASSET_EXPECTED_PATTERNS, ASSET_IDENTIFYING_FIELD_NOTE, ASSET_STATUSES, HOME_ASSISTANT_WRITER_SETUP, PROACTIVE_PROPOSAL_KINDS, PURSUIT_CLASS_ID, assetConditionHolds, isAssetDate, occasionIsPrivate, occasionNextDate, occasionWaitingForNext, type Asset, type OccasionCalendarChoice, type AssetClassPreset, type FileAttachmentSelection,
  type AssetEvidence, type AssetPatch, type AssetRule, type ContactRecord, type Episode, type EpisodeInput, type Link, type Occasion, type ProactiveProposal, type PursuitEnding, type SituationRef,
  type TimelineRequest, type TimelineResponse, type TripDetails, type YoursAssetFilter, type YoursAssetLoan, type YoursAssetReservation, type YoursAssetSphere,
  assetInventoryHref, assetServiceDueReason, formatMinorAmount,
  type YoursAssetServiceCorrectionInput, type YoursAssetServiceCorrectionReview,
  type YoursServiceAppointmentChoices, type YoursServiceAppointmentRef, type YoursServiceDue,
  type YoursAssetLendingBlock, type YoursAssetLendingBlockReview, type YoursAssetLendingBlockReviewRequest,
  type YoursAssetLendingAvailability, type YoursAssetLendingSearch, type YoursAssetReservationDates,
  type YoursAssetLoanTransferReview, type YoursAssetLoanTransferReviewRequest,
  type YoursAssetRepairHold, type YoursKitReservationPart, type YoursKitReservationReview, type YoursKitReservationReviewRequest,
  type AssetContentsReview, type YoursAssetLendingPauseReview, type YoursAssetLendingPauseReviewRequest, type YoursKitReturnReview,
  type YoursCommand, type YoursRuleReview, type YoursCommandResult, type YoursOpenAssetLoan, type YoursReadRequest, type YoursSnapshot,
  type AssetReading, type BodyChatAbout, type BodyChatRequest, type BodyChatSent, type BodyGoalField, type BodyNumbersMode, type BodyRange, type CalendarEventDestinations, type ChatModelSourceId } from '@recued/contracts';
import {
  claimEndNamingInWords, memoryClaimSentence, type MemoryClaim, type MemoryClaimsResult, type MemoryGetRequest,
  type MemoryGetResponse, type MemoryReplaceRequest, type MemoryUpdateRequest,
  type AssetReplacementReview, type AssetReplacementReviewRequest,
  type AssetReadingCorrectionReview, type AssetReadingCorrectionReviewRequest,
  type AssetReadingHistoryPage, type AssetReadingHistoryRequest,
  RECUED_BUILTIN_SOURCE_ID,
} from '@recued/contracts';
import { isOwnMemoryEntry, isReplaceableEntry } from '../data/memory-lens.js';
import { mountEpisodeEditor, episodeImpact, episodePeople, type EpisodeEditor } from './episode-editor.js';
import type { DataCommitmentCloseCaller, DataCommitmentReopenCaller, DataContactGetCaller, DataContactListCaller } from '../data/bootstrap-data-route.js';
import { reopenedWords } from '../data/commitment-reopened.js';
import { contactRefOption, readContactReference, searchContactReferences } from '../data/contact-reference-picker.js';
import { RefPicker, formatClientDateTime } from '@recued/ui-shared';
import { renderActionLabel, type IconName } from '@recued/ui-shared/icon-render';
import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import { serializeChatAnswerAddress, serializeLogsRunAddress, serializeShellRoute, serializeSourceRecordAddress, type ChatAnswerAddress } from '../shell/route.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { runPageObject, type RunPageContext } from '../shell/run-page-context.js';
import { openFilePreview, type FilePreviewCallers } from '../files/file-preview.js';
import { mountDocumentEditor, type DocumentEditor } from './asset-document-editor.js';
import { mountAssetFiles, type FilePageState } from './asset-files.js';
import { mountServiceEditor, type ServiceEditor } from './asset-service-editor.js';
import { calendarEventContextHref } from '../calendar/event-context.js';
import { mountAssetEdit } from './asset-edit.js';
import { mountAssetFactsEditor } from './asset-facts-editor.js';
import { mountAssetContentsCheck, openReturnContentsCheck } from './asset-contents-check.js';
import { contentsFindings, contentsOutcomeLabel, contentsReceipt, equipmentList } from './asset-contents-review.js';
import { blockReceipt, lendingDatesWords } from './asset-block-view.js';
import { mountBlockEditor, type BlockContext } from './asset-lending-block.js';
import { assetAvailabilityWords, chooseAssetLendingDates } from './asset-lending-availability.js';
import { openAssetLendingPause } from './asset-lending-pause.js';
import { mountReturnEditor } from './asset-return-editor.js';
import { returnReceipt } from './asset-return-view.js';
import { transferReceipt } from './asset-loan-transfer.js';
import { mountAssetReservationMove } from './asset-reservation-move.js';
import { bookedNames, moveReceipt } from './asset-move-view.js';
import { mountRepairEditor } from './asset-repair-editor.js';
import { repairBookings } from './asset-repair-view.js';
import { changedRuleFields, mountRuleList, ruleDeadline, ruleDelivery, ruleId, ruleSource, ruleWriteSaved, taskWords, type RuleWrite } from './asset-rules.js';
import { assetRuleWhenWords, mountAssetRuleEditor, parseReminderOffsets, ruleOffsetWords } from './asset-rule-editor.js';
import { mountObservationPage } from './asset-observation-page.js';
import { assetObservationFieldName, mountAssetObservationEditor } from './asset-observation-editor.js';
import { renderReadingSparkline } from './reading-sparkline.js';
import { assetFieldName, bodySignalsRow, nameInSentence, readingDayDate, readingOriginWords, readingValueWords } from './reading-words.js';
import { BODY_NUMBERS_DAYS, WHO_ADULT_BMI, ageOn, bodyMassIndex, bodyNumbersDefaults, bodyNumbersText, staleWords, type BodyNumbersAbout, type BodyNumbersDays } from './body-numbers-text.js';
import { mountBodyOverview } from './body-overview.js';
import { checkBodyEdit, type BodyEdit } from './body-edits.js';
import { goalAskWords, goalLineWords, rangeAskWords, rangeDue, rangeLineWords, rangeWords } from './body-goal-words.js';
import { BODY_NUMBERS_CHOICES, BODY_NUMBERS_INTRO, BODY_NUMBERS_TITLE, bodyNumbersSetWords } from './body-numbers-words.js';
import { trendNumber } from './reading-sparkline.js';
import type { BodyChat } from './body-chat.js';
import { BODY_MEASURED_WORDS, BODY_MEASUREMENT_PRIORITY_WORDS, BODY_MEASUREMENT_UNITS, bodyMeasurementFromPatch, isBodyMeasurementField, type BodyMeasure, type BodyMeasureArgs } from './body-measure.js';
import { APPLE_HEALTH_HEADER, APPLE_HEALTH_PACK, APPLE_HEALTH_WEBHOOK_NAME, type AppleHealthConnect, type AppleHealthState } from './body-apple-health.js';
import { blockerLabel as webhookBlockerWords } from '../connections/webhooks-panel.js';
import { copyText } from '../shell/copy-text.js';
import { SECRET_STATE_ATTR, secretState, secretText, secretToggleLabel } from '../shell/secret-on-screen.js';
import type { ChatModelSourceOption } from '../chat/model-routing.js';
import { mountAssetSummary } from './asset-summary.js';
import { assetEvidenceLines, changedAssetPatch, renderAssetSource, type AssetEvidenceLine } from './asset-provenance.js';
import { recordsRecordAddress } from '../data/records-navigation.js';
import { renderMemorySettings, type MemorySettingsState } from './memory-settings.js';
import { dayAfter, dueOnText, groupDueOccurrences, renewalDateWords, taskDueWords } from './due-words.js';
export { parseReminderOffsets } from './asset-rule-editor.js';
import { proposalSourceWords, proposalWhyLine } from './proposal-why-words.js';
import { ensureYoursPickerStyles, keepInlinePickerActionsInPlace, mountAssetPicker, type AssetPicker } from './asset-picker.js';
import { assetChatContext, type ChatAssetContext } from '../chat/asset-context.js';
import { YOURS_STYLES } from './yours-styles.js';
import { yoursActions, yoursDisclosure, yoursEmpty, yoursList, yoursMenu, yoursNavigation, yoursPageHeader, yoursToolbar } from './yours-view.js';
import { focusListTarget, forgetListContinuity, readListContinuity, readListScroll, restoreListScroll, updateListContinuity, type ListScrollPosition } from '../shell/list-preview-continuity.js';
import { mountAssetContextInspector } from './asset-context-inspector.js';
import { mountAssetWriterSetup, type AssetWriterSetupCallers } from './asset-writer-setup.js';
import { factRole, mountAssetTextFactEditor } from './asset-text-fact-editor.js';
import { mountAssetWriterEditor } from './asset-writer-editor.js';
import { citedFileLabel, evidenceReceipt } from './asset-evidence-files.js';
import { mountAssetEvidenceEditor } from './asset-evidence-editor.js';
import { clearYoursFieldErrors, yoursFieldError } from './yours-field-errors.js';
import { factName, namedDateKey } from './fact-words.js';
import { bodySettingName, bodySettingValue } from './body-setting-words.js';
import { mountClassFieldsEditor } from './class-fields-editor.js';
import { classSource, mountClassCatalog, previewClass, type ClassCatalogState } from './class-catalog.js';
import { mountClassSave, type ClassSession } from './class-save.js';
import { CONTACTS_LISTED, peopleChoices, peopleNamed, type PersonChoice } from './people-choices.js';
import { mountSomeoneElse } from './someone-else.js';
import { proposalPreview, reminderTimingWords } from './proposal-preview.js';
import { episodeDateWords, episodeDay, episodeDayWords, returnDateWords, returnWords, serviceAppointmentDate, yoursCalendarDate, yoursDateTime } from './yours-dates.js';
import { mountCountryChoice } from './country-choice.js';
import { renderAssetComparisons } from './asset-comparisons.js';
import { ASSET_STATUS_WORDS } from './asset-status.js';
import { readSearchAssetReturn } from '../shell/search-asset-return.js';
import { PURSUIT_FACTS, changedPursuitPatch, pursuitSaver, endedPursuits, isPursuit, pursuitActive, pursuitEndingWords, pursuitFacts, pursuitTotal, pursuitTree, schedulePausable, schedulePausedUntil } from './pursuits.js';
import { mountPursuitEditor } from './pursuit-editor.js';
import { PURSUIT_MESSAGES_LEFT_OFF, pursuitMessagesForm, pursuitMessagesOnText, type PursuitMessages } from './pursuit-messages.js';
import { hasPursuitDraft, mountPursuitComposer, pursuitWork, pursuitWorkOwner, PURSUIT_TASK_PAGE_SIZE, type PursuitWork } from './pursuit-composer.js';
import { mountPursuitOverviewLayout } from './pursuit-overview-layout.js';

const TABS = ['assets', 'pursuits', 'proposals', 'occurrences', 'occasions', 'episodes'] as const;
type Tab = typeof TABS[number];
// §15.2 amendment — the occurrences tab reads "Due": what is listed is due, overdue
// or coming up. Its address stays `#yours/occurrences`, which links already use.
const TAB_LABELS: Readonly<Record<Tab, string>> = { assets: 'Assets', pursuits: 'Pursuits', proposals: 'Proposals', occurrences: 'Due', occasions: 'Occasions', episodes: 'Episodes' };
const ASSET_FILTER_LABELS: Readonly<Record<YoursAssetFilter, string>> = { missing_facts: 'Missing facts', overdue: 'Overdue dates', on_loan: 'On loan' };
const sphereLabel = (sphere: YoursAssetSphere | undefined) =>
  sphere === 'personal' ? 'Personal' : sphere === 'professional' ? 'Work' : 'Unsorted';
const formatOdometer = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format;
const loanBorrowerWords = (loan: YoursAssetLoan): string => `Lent to ${loan.borrower.name ?? 'a contact no longer on file'}`;
export const loanDueWords = (loan: Pick<YoursOpenAssetLoan, 'due_on' | 'due_state'>): string =>
  loan.due_on ? returnWords(loan.due_on, loan.due_state) : 'No return date';
const loanSummary = (loan: YoursOpenAssetLoan): string => `${loanBorrowerWords(loan)} · ${loanDueWords(loan)}`;
const continuityScopes = new WeakMap<object, string>(); let nextContinuityScope = 0;
const YOURS_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const YOURS_DESKTOP_EDITOR_MEDIA = `${YOURS_DESKTOP_MEDIA} and (min-height: 560px)`;
const ASSET_PREVIEW_ID = 'recued-yours-asset-preview';
const PURSUIT_PREVIEW_ID = 'recued-yours-pursuit-preview';
const PROPOSAL_PREVIEW_ID = 'recued-yours-proposal-preview';
const DUE_PREVIEW_ID = 'recued-yours-due-preview';
const OCCASION_PREVIEW_ID = 'recued-yours-occasion-preview';
const EPISODE_PREVIEW_ID = 'recued-yours-episode-preview';
const EPISODE_SETTINGS_HASH = '#yours/episodes/settings';
const NO_EPISODES = 'Only episodes you record, correct, annotate or keep for a proposal or occasion are stored here.';
type AssetListView = { hash: string; revealFirstOn?: string };
type SphereListView = { sphere: string; outlineTop?: number };
type CompactListView = SphereListView & {
  compactListScroll?: ListScrollPosition;
  draft?: { id: string; values: readonly (readonly [string, string])[] };
  reviewScroll?: ListScrollPosition;
};
type PursuitListView = CompactListView & { ended: boolean; compact: boolean; notice?: string };
type DueListView = CompactListView & { reminderOpen?: boolean };
type PagedListView = CompactListView & {
  hash: string;
  episodeFrom?: number;
  episodeNotice?: string;
  revealFirstEpisode?: boolean;
  nextProposalView?: { hash: string; revealFirst: boolean };
};
type QueueWriteHandoff = { from?: string; selected?: string; order: readonly string[]; failed?: YoursCommandResult['failed']; moved?: boolean };
type QueueWrite = { proposalGroup?: readonly string[]; savedFields?: readonly string[] };
const QUEUE_ITEM = '[data-yours-proposal], [data-yours-occurrence]';
const queueItemId = (node: HTMLElement | null) => node?.dataset.yoursEpisode ?? node?.dataset.yoursOccasion ?? node?.dataset.yoursProposal ?? node?.dataset.yoursOccurrence;
const queueRowId = (node: HTMLElement) => node.dataset.yoursEpisodeRow ?? node.dataset.yoursOccasionRow ?? node.dataset.yoursProposalRow ?? node.dataset.yoursDueRow;
const PROPOSAL_LANES = [
  ['likely_asset', 'Likely assets'], ['gift', 'Gifts'], ['return', 'Returns'], ['pickup', 'Pickups'],
  ['bundle', 'Bundles'], ['other', 'Other proposals and questions'],
] as const;
export interface YoursRouteOptions {
  container: HTMLElement;
  segments?: readonly string[];
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  change(input: YoursCommand): Promise<YoursCommandResult>;
  /** 2026-12-06 (D-342 §35) — a task for a pursuit, added and ticked done from its page (`work_entity.upsert`,
   *  `work_entity.task.mark_done`). Absent: the page lists its tasks only. */
  pursuitTasks?: {
    add(input: { title: string; pursuit_id: string; idempotency_key: string }): Promise<string>;
    done(id: string): Promise<unknown>;
  };
  /** 2026-12-24 (D-343 §10.65) — the one question after a pursuit is added here: a small idea in the morning and a short
   *  check-in in the evening (`yours/pursuit-messages.ts`). Absent: the page asks nothing. */
  pursuitMessages?: PursuitMessages;
  reviewAssetEdit?(input: import('@recued/contracts').YoursAssetEditRequest): Promise<import('@recued/contracts').YoursAssetEditResult>;
  reviewAssetReplacement?(input: AssetReplacementReviewRequest): Promise<AssetReplacementReview>;
  reviewServiceCorrection?(input: YoursAssetServiceCorrectionInput): Promise<YoursAssetServiceCorrectionReview>;
  reviewLendingBlock?(input: YoursAssetLendingBlockReviewRequest): Promise<YoursAssetLendingBlockReview>;
  reviewLendingPause?(input: YoursAssetLendingPauseReviewRequest): Promise<YoursAssetLendingPauseReview>;
  reviewKitReservation?(input: YoursKitReservationReviewRequest): Promise<YoursKitReservationReview>;
  reviewLoanTransfer?(input: YoursAssetLoanTransferReviewRequest): Promise<YoursAssetLoanTransferReview>;
  serviceAppointmentChoices?(query: string): Promise<YoursServiceAppointmentChoices>;
  readingHistory?: {
    list(input: AssetReadingHistoryRequest): Promise<AssetReadingHistoryPage>;
    review(input: AssetReadingCorrectionReviewRequest): Promise<AssetReadingCorrectionReview>;
  };
  /** D-407 slice 4 — the calendars an event can be written to, for the occasions' calendar chosen once. Absent: the
   *  page offers no choice. */
  calendarDestinations?(): Promise<CalendarEventDestinations>;
  closeCommitment: DataCommitmentCloseCaller;
  /** D-343 §10.64 — absent: what is closed here offers no Undo. */
  reopenCommitment?: DataCommitmentReopenCaller;
  contacts?(): Promise<ContactRecord[]>;
  searchContacts?: DataContactListCaller;
  getContact?: DataContactGetCaller;
  episodeContactReturn?: string;
  links?(id: string): Promise<Link[]>;
  timeline?(input: TimelineRequest): Promise<TimelineResponse>;
  /** D-336 slice D — the notes whose claim names this thing (`memory.claims`). */
  claims?(asset: string): Promise<MemoryClaimsResult & { more?: true }>;
  /** D-336 (spec §45) — a "matched by name" line links its name to this thing: the owner's own
   *  note changes in place, an AI's is replaced by the owner's version, as the Memory view's
   *  Replace does. Absent ⇒ no line offers it. */
  memory?: {
    get(args: MemoryGetRequest): Promise<MemoryGetResponse>;
    update(args: MemoryUpdateRequest): Promise<unknown>;
    replace(args: MemoryReplaceRequest): Promise<unknown>;
  };
  files?: FilePreviewCallers & {
    get(input: { record_id: string }): Promise<FileAttachmentSelection>;
    list(input: import('@recued/contracts').FileAttachmentListRequest): Promise<import('@recued/contracts').FileAttachmentListResult>;
  };
  subscribe?: BroadcastSubscriber['on'];
  subscribeReady?: (listener: () => void) => () => void;
  recordOpened?: (ref: import('@recued/contracts').SituationRef) => void;
  askAsset?: (context: ChatAssetContext) => void;
  /** D-339 slices 11 and 13 (§5.6) — "Ask with the numbers": the models Chat can use, the Body's own
   *  conversation, and the send (`yours/body-chat.ts`). Absent ⇒ a Body page offers no such button. */
  bodyChat?: BodyChat;
  /** D-339 slice 18 — a weight or height typed on a Body's page, saved as a measurement in Records
   *  (`yours/body-measure.ts`), never as the Body's own reading. Absent ⇒ a typed one goes in the message only. */
  bodyMeasure?: BodyMeasure;
  /** D-339 slice 21 — "Connect Apple Health" on a Body's page: the webhook made in one step, the pack's install,
   *  and the Shortcut's values (`yours/body-apple-health.ts`). Absent ⇒ a Body's page offers no such button. */
  appleHealth?: AppleHealthConnect;
  /** D-339 slice 12a — set the owner's chats' switch for every Body's numbers (`contract.grant.body_numbers.write`).
   *  Absent ⇒ a Body's page shows the switch as it stands, not to be changed there. */
  bodyNumbers?: { set(chats: BodyNumbersMode): Promise<{ chats: BodyNumbersMode }> };
  prepareFileUpload?: (asset: { id: string; name: string }) => void;
  /** Connection identity keeps private list state separate across server profiles. */
  continuityOwner?: object;
  assetRecoveryScope?: string;
  context?(input: import('@recued/contracts').AssetFactContextRequest): Promise<import('@recued/contracts').AssetFactContext>;
  writerSetup?: AssetWriterSetupCallers;
}
type Editor = { type: 'asset'; asset?: Asset; proposal?: ProactiveProposal; correction?: ProactiveProposal; creation_key?: string;
    /** D-404 slice A — a new asset's type, chosen before the form opens (`#yours/new/<type>`, a chat answer's "Add a Passport"). */
    class_id?: string; unavailableType?: string;
    /** D-404 slice B2 — the chat answer the form was opened from (`…/return/chat/<session>/<message>`): it
     *  offers "Back to chat", and saving returns there, where the answer's line says the thing is in Yours. */
    returnToChat?: ChatAnswerAddress }
  | ({ type: 'block'; refresh?(): Promise<void> } & BlockContext)
  | { type: 'move'; asset: Asset; source: YoursKitReservationPart; reservation: YoursAssetReservation; refresh?(): Promise<void> }
  | { type: 'contents'; asset: Asset; review: AssetContentsReview; returning?: YoursKitReturnReview;
    loan?: YoursAssetLoan; repairPhotos?: YoursRouteOptions['files']; refresh?(): Promise<void> }
  | { type: 'lend'; asset: Asset; refresh?(): Promise<void> }
  | { type: 'reservation'; asset: Asset; reservation?: YoursAssetReservation; borrower?: RefPicker.RefPickerSelection | null;
    pickupOn: string; dueOn: string; refresh?(): Promise<void> }
  | { type: 'repair'; asset: Asset; hold?: YoursAssetRepairHold; loan?: YoursAssetLoan; refresh?(): Promise<void> }
  | { type: 'pickup'; asset: Asset; reservation: YoursAssetReservation; transfer?: TransferSelection; refresh?(): Promise<void> }
  | { type: 'delete'; asset: Asset; refresh?(): Promise<void> }
  | { type: 'return'; asset: Asset; outgoing: YoursAssetLoan; outgoing_email?: string; reservation?: YoursAssetReservation; refresh?(): Promise<void> }
  | { type: 'loan_due'; asset: Asset; loan: YoursAssetLoan; refresh?(): Promise<void> }
  | ServiceEditor
  | { type: 'service_appointment'; asset: Asset; due: YoursServiceDue & { appointment_revision: string }; selection?: RefPicker.RefPickerSelection | null }
  | { type: 'replace_asset'; asset: Asset; refresh?(): Promise<void> }
  /** D-342 — `pursuits` are what "Part of" offers; `part_of` starts a new pursuit under one. */
  | { type: 'pursuit'; asset?: Asset; pursuits: readonly Asset[]; part_of?: string; creation_key?: string }
  /** 2026-12-11 (D-342 §53) — a pause started on a pursuit's page, from `today`, the owner's day its page reckons from. */
  | { type: 'pursuit_pause'; asset: Asset; today: string; until?: string; reason?: string }
  | { type: 'rule'; asset: Asset; rule?: AssetRule; proposal?: ProactiveProposal; classPreset?: AssetClassPreset; classSession?: ClassSession; classCreating?: boolean; classDirty?: boolean; classFocus?: EditorReturnFocus; initialField?: { group: 'dates' | 'readings' | 'observations'; field: string } }
  | { type: 'trip'; proposal: ProactiveProposal }
  | { type: 'relation'; proposal: ProactiveProposal }
  | { type: 'learning'; proposal: ProactiveProposal }
  | { type: 'close'; proposal: ProactiveProposal }
  | { type: 'recall'; proposal: ProactiveProposal }
  | { type: 'reading'; asset: Asset; field?: string }
  /** D-339 slice 15 — set a goal on a Body's reading, or change its number and date (`own`). */
  | { type: 'goal'; body_id: string; body_name: string; field: BodyGoalField; currentUnit?: string; now?: { value: number; unit: string };
    own?: { pursuit_id: string; target: number; unit: string; target_on?: string } }
  /** D-339 slice 16 — set, change or remove the owner's own range for a Body's reading. */
  | { type: 'range'; body_id: string; field: BodyGoalField; now: { value: number; unit: string }; own?: BodyRange }
  | { type: 'ask_numbers'; asset: Asset; sources: ChatModelSourceOption[]; state?: AskNumbersState }
  /** D-339 slice 21 — Connect Apple Health: where its three steps stand, and the token made while this form is open.
   *  Slice 23: opened from chat's step for a Body with no readings, it offers "Back to chat". */
  /** `tokenShown`: the token paints only after the owner pressed Show (shell/secret-on-screen.ts); a newly made token
   *  starts hidden again. */
  | { type: 'apple_health'; asset: Asset; state: AppleHealthState; token?: string; tokenShown?: boolean; returnToChat?: ChatAnswerAddress }
  /** D-339 slice 24 — Connect Apple Health from the pack's install, with several Bodies: which one's iPhone sends. */
  | { type: 'apple_health_body'; bodies: Asset[] }
  | { type: 'condition'; asset: Asset; field?: string }
  | { type: 'date'; asset: Asset; field: string; draft?: string; refresh?(): Promise<void> }
  | { type: 'fact'; asset: Asset; field?: string; group: 'attributes' | 'settings' | 'identity'; refresh?(): Promise<void> }
  | { type: 'attribute_reading'; asset: Asset; attribute: string; refresh?(): Promise<void> }
  | { type: 'reading_history'; asset: Asset; field: string; page?: AssetReadingHistoryPage; refresh?: () => Promise<void> }
  | { type: 'context'; request: import('@recued/contracts').AssetFactContextRequest }
  | { type: 'writer'; asset: Asset; field?: string; binding_id?: string; disable?: boolean; refresh?(): Promise<void> }
  | { type: 'writer_setup'; asset: Asset; field?: string }
  | { type: 'evidence'; asset: Asset; group: 'readings' | 'observations'; field: string; cited?: AssetEvidence; refresh?(): Promise<void> }
  | DocumentEditor
  | { type: 'parent'; asset: Asset; refresh?(): Promise<void> }
  | { type: 'same_thing'; asset: Asset; remove?: import('@recued/contracts').AssetLinkIdentity; refresh?(): Promise<void> }
  | { type: 'class'; preset: AssetClassPreset; creating?: boolean; session?: ClassSession }
  | { type: 'occasion'; occasion?: Occasion; proposal?: ProactiveProposal }
  | { type: 'occasion_rule'; occasion: Occasion; rule?: AssetRule; proposal?: ProactiveProposal }
  | { type: 'occasion_calendar'; chosen: OccasionCalendarChoice | null; destinations?: CalendarEventDestinations['destinations'] }
  | EpisodeEditor;
type EditorReturnFocus = { key: string; asset_id: string; queueId?: string; scope?: string; menu?: string };
/** D-339 slice 13 — what the owner has chosen and typed in "Ask with the numbers", kept on the editor so
 *  a rebuild of the page shows it again. */
interface AskNumbersState {
  request: BodyChatRequest; other: string;
  birth: string; height: string; weight: string; gender: string;
  include: Record<BodyChatAbout, boolean>;
  fields: string[]; days: BodyNumbersDays; lenses: boolean;
  /** The message as it stands; `edited` once the owner has typed in it, after which a choice no longer rewrites it. */
  message: string; edited: boolean;
  source: ChatModelSourceId | undefined; conversation: 'body' | 'new';
}
const BODY_REQUEST_LABELS: Readonly<Record<BodyChatRequest, string>> = {
  explain: 'Explain the numbers', diet: 'Suggest a diet', workout: 'Suggest a workout', other: 'Something else',
};
/** What about the person went, as a sentence names it. */
const BODY_ABOUT_LABELS: Readonly<Record<BodyChatAbout, string>> = { age: 'age', height: 'height', weight: 'weight', bmi: 'BMI', gender: 'gender',
  body_fat: 'body fat', lean_body_mass: 'lean body mass', muscle_mass: 'muscle mass', waist: 'waist', goals: 'goals', ranges: 'ranges' };
const scheduleText = (rule: AssetRule) => rule.schedule.before.map(ruleOffsetWords).join(', ');
const newClassId = () => `owner_${globalThis.crypto.randomUUID().replaceAll('-', '')}`;
/** D-407 slice 3 (Q4) — what each state of an occasion's Private box does, said under it. */
export const OCCASION_PRIVATE_WORDS = 'Private: your messages show it only as Reminder in Yours. The AI still reads it when you ask in chat.';
export const OCCASION_SHOWN_WORDS = 'Shown by name: your messages name it.';
export const YOURS_OCCASION_PRIVACY_ATTR = 'data-yours-occasion-privacy';
/** D-407 slice 5 (U2) — the appointment an occasion holds, on its own page. */
export const YOURS_OCCASION_APPOINTMENT_ATTR = 'data-yours-occasion-appointment';
/** D-407 slice 5 (U2) — where an event an occasion holds came from: an invite, by its organizer, or the owner's event. */
export const occasionHeldFrom = (held: { name: string; appointment?: { organizer?: string } }): string =>
  held.appointment?.organizer ? `from ${held.appointment.organizer}’s invite` : `follows an event in ${held.name}`;
/** D-407 slice 2 — an occasion's "When is the next one?" in Yours. */
export const YOURS_OCCASION_NEXT_ATTR = 'data-yours-occasion-next';
/** D-407 slice 4 — the occasions' calendar chosen once, and In my calendar's words on the form. */
export const YOURS_OCCASION_CALENDAR_ATTR = 'data-yours-occasion-calendar';
/** The next reminder an open item was moved to, on its card. */
export const YOURS_OCCURRENCE_LATER_ATTR = 'data-yours-occurrence-later';
export const YOURS_OCCASION_IN_CALENDAR_ATTR = 'data-yours-occasion-in-calendar';
/** D-407 slice 2 (Q2) — an occasion's zone by its short name on a day ("CST", "GMT+5:30"): the time is shown on the
 *  clock it was kept on, said, never moved to this device's. */
const zoneName = (zone: string, day: string): string => {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(`${day}T12:00:00Z`)).find(part => part.type === 'timeZoneName')?.value ?? zone; }
  catch { return zone; }
};
/** D-407 — the alerts the occasion form offers, in minutes before its time. */
const OCCASION_ALERT_CHOICES = [0, 15, 30, 60, 120, 1440];
/** An alert said as the form and card say it. */
const occasionAlertWords = (minutes: number): string => minutes === 0 ? 'at the time'
  : minutes === 1440 ? '1 day before' : minutes % 60 === 0 ? `${String(minutes / 60)} hour${minutes === 60 ? '' : 's'} before` : `${String(minutes)} minutes before`;
/** This device's day, YYYY-MM-DD. */
const localDay = (at: Date): string => `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
/** §4.7 — the ladder an episode stands on (its `basis`), in the owner's words. */
const EPISODE_BASIS_WORDS: Record<EpisodeInput['basis'], string> = { declared: 'your record', derived: 'planned, and shown to have happened', inferred: 'pieced together from traces' };
/** P47 — the schedule as it will be sent: a clock that lapses on its due day
 * (`strict_expire`) has no repeats, whatever its repeat field says. */
export const ruleScheduleSummary = (rule: AssetRule): string => {
  const points = [scheduleText(rule) && `${scheduleText(rule)} before`, rule.schedule.on_day ? 'on the day' : ''].filter(Boolean);
  const after = rule.schedule.after;
  const timing = points.length ? `remind ${points.join(', ')}` : after && rule.expiry_policy !== 'strict_expire'
    ? 'No reminders before or on the due day' : 'No scheduled reminders';
  return timing + (!after ? '' : rule.expiry_policy === 'strict_expire' ? '; it lapses on the due day, so it does not repeat'
    : `; then every ${ruleOffsetWords(after)}`);
};
export const bootstrapYoursRoute = (options: YoursRouteOptions) => {
  const doc = options.container.ownerDocument;
  if (!doc.head.querySelector('style[data-recued-yours-styles]')) { const style = doc.createElement('style'); style.setAttribute('data-recued-yours-styles', ''); style.textContent = YOURS_STYLES; doc.head.append(style); }
  const root = doc.createElement('main'); root.setAttribute('data-recued-yours', ''); options.container.append(root);
  const continuityOwner = options.continuityOwner ?? options.container;
  if (!continuityScopes.has(continuityOwner)) continuityScopes.set(continuityOwner, `yours-assets-${nextContinuityScope++}`);
  const requestsFor = assetRequests('loan', doc, continuityOwner, options.assetRecoveryScope);
  const repairRequests = assetRequests('repair', doc, continuityOwner, options.assetRecoveryScope);
  const deletions = assetDeletionRequests(doc, continuityOwner, options.assetRecoveryScope);
  const returnRequests = assetRequests('return', doc, continuityOwner, options.assetRecoveryScope);
  const transferRequests = assetRequests('transfer', doc, continuityOwner, options.assetRecoveryScope);
  const pickupRequests = assetRequests('pickup', doc, continuityOwner, options.assetRecoveryScope);
  const dateRequests = assetRequests('return-date', doc, continuityOwner, options.assetRecoveryScope);
  const blockRequests = assetRequests('block', doc, continuityOwner, options.assetRecoveryScope);
  const moveRequests = assetRequests('move', doc, continuityOwner, options.assetRecoveryScope);
  const contentsRequests = assetRequests('contents', doc, continuityOwner, options.assetRecoveryScope);
  const evidenceRequests = assetRequests('evidence', doc, continuityOwner, options.assetRecoveryScope);
  const correctionRequests = assetRequests('correction', doc, continuityOwner, options.assetRecoveryScope);
  const readingRequests = assetRequests('reading', doc, continuityOwner, options.assetRecoveryScope);
  const writersFor = assetRequests('writer', doc, continuityOwner, options.assetRecoveryScope);
  const factsForAsset = assetRequests('fact', doc, continuityOwner, options.assetRecoveryScope);
  const linksFor = assetRequests('link', doc, continuityOwner, options.assetRecoveryScope);
  const replacementsFor = assetRequests('replacement', doc, continuityOwner, options.assetRecoveryScope);
  const continuityKey = continuityScopes.get(continuityOwner)!;
  const pursuitContinuityKey = `${continuityKey}-pursuits`;
  const proposalContinuityKey = `${continuityKey}-proposals`;
  const dueContinuityKey = `${continuityKey}-due`;
  const occasionContinuityKey = `${continuityKey}-occasions`;
  const episodeContinuityKey = `${continuityKey}-episodes`;
  const episodePageKey = (hash: string) => `${episodeContinuityKey}:${hash}`;
  const scrollHost = options.container;
  const workspaceRoster = () => root.querySelector<HTMLElement>('[data-yours-asset-roster], [data-yours-pursuit-roster], [data-yours-proposal-roster], [data-yours-due-roster], [data-yours-occasion-roster], [data-yours-episode-roster]');
  const queueRow = (id: string | undefined) => id === undefined ? undefined
    : [...root.querySelectorAll<HTMLButtonElement>('.yours-queue-row')].find(row => queueRowId(row) === id);
  const readOutlineTop = (outline: HTMLElement) => outline.getBoundingClientRect().top - scrollHost.getBoundingClientRect().top;
  const restoreWorkspaceScroll = (outline: HTMLElement | null, page: ListScrollPosition | undefined, outlineTop?: number) => {
    // Status messages can change height. Keep the list where it was in the viewport.
    if (page && outline && outlineTop !== undefined) {
      restoreListScroll(scrollHost, { top: scrollHost.scrollTop + readOutlineTop(outline) - outlineTop, left: page.left });
    } else restoreListScroll(scrollHost, page);
  };
  const assetRow = (id: string | undefined) => id === undefined ? undefined
    : [...root.querySelectorAll<HTMLElement>('[data-yours-asset]')].find(row => row.dataset.yoursAsset === id);
  const pursuitTrigger = (id: string | undefined) => id === undefined ? undefined
    : [...root.querySelectorAll<HTMLButtonElement>('[data-yours-preview-pursuit]')].find(row => row.dataset.yoursPreviewPursuit === id);
  let restoreListPosition = true;
  let openedAsset: { id: string; kind: 'name' | 'open' } | undefined;
  let openedPursuitId: string | undefined;
  root.addEventListener('click', event => {
    const anchor = (event.target as Element | null)?.closest?.('a');
    if (!anchor?.getAttribute('href')?.startsWith('#yours/asset/')) return;
    const row = anchor.closest<HTMLElement>('[data-yours-asset]');
    const id = row?.dataset.yoursAsset ?? anchor.closest<HTMLElement>('[data-yours-asset-preview]')?.dataset.yoursAssetPreview;
    if (id)
      openedAsset = { id, kind: anchor.hasAttribute('data-yours-open-asset') ? 'open' : 'name' };
    if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      openedPursuitId = anchor.closest<HTMLElement>('[data-yours-pursuit]')?.dataset.yoursPursuit
        ?? anchor.closest<HTMLElement>('[data-yours-pursuit-preview]')?.dataset.yoursPursuitPreview;
    }
  }, true);
  let content: HTMLElement = root;
  let openingTrigger: EditorReturnFocus | undefined;
  const openDisclosures = new Map<string, boolean>();
  let refreshContext: (() => Promise<void>) | undefined;
  let layoutPursuitOverview: (() => void) | undefined;
  let pursuitState: PursuitWork | undefined;
  const pathKey = `${pursuitContinuityKey}-path`;
  const pathReturn = readListContinuity<{ parent: string; work: PursuitWork }>(doc, pathKey);
  let restorePath = true;
  let writerSetup: ReturnType<typeof mountAssetWriterSetup> | undefined; let writerBusy = false;
  let inputAddressFocused = false;
  let refreshingFocus: EditorReturnFocus | undefined;
  const segments = options.segments ?? [];
  const tab: Tab = TABS.includes(segments[0] as Tab) ? segments[0] as Tab : 'assets';
  const selected = segments[0] === 'asset' ? segments[1] : undefined;
  const bodyKey = `${continuityKey}-body-goal`;
  const bodyReturn = readListContinuity<{ parent: string; field: string }>(doc, bodyKey);
  if (bodyReturn && selected !== bodyReturn.focusedId && selected !== bodyReturn.filter?.parent) forgetListContinuity(doc, bodyKey);
  let restoreBody = !!selected && bodyReturn?.filter?.parent === selected;
  let bodySelection = segments[4] === 'reading' ? segments[5] : restoreBody ? bodyReturn?.filter?.field : undefined;
  if (pathReturn && selected !== pathReturn.focusedId && selected !== pathReturn.filter?.parent) forgetListContinuity(doc, pathKey);
  const assetView = segments[2] === 'view' && ['rules', 'files', 'activity'].includes(segments[3] ?? '') ? segments[3]! : 'overview';
  const assetOverview = !!selected && assetView === 'overview';
  const assetRules = !!selected && assetView === 'rules';
  const ruleKey = `${continuityKey}-asset-rule`;
  const ruleReturn = readListContinuity<{ assetId: string }>(doc, ruleKey);
  let selectedRule = segments[4] === 'rule' ? segments[5] : ruleReturn?.filter?.assetId === selected ? ruleReturn?.focusedId : undefined;
  const desktopAssetDetail = assetOverview || assetRules;
  const selectedOccasion = segments[0] === 'occasions' && segments[1] === 'occasion' ? segments[2] : undefined;
  const selectedEpisode = segments[0] === 'episodes' && segments[1] === 'episode' ? segments[2] : undefined;
  const selectedTrace = segments[0] === 'episodes' && segments[1] === 'trace' ? segments[2] : undefined;
  const episodeSettings = segments[0] === 'episodes' && segments[1] === 'settings';
  const classesView = segments[0] === 'classes' || segments[1] === 'classes';
  const assetList = tab === 'assets' && !selected && !classesView;
  const pursuitList = tab === 'pursuits';
  const proposalList = tab === 'proposals';
  const dueList = tab === 'occurrences';
  const occasionList = tab === 'occasions' && !selectedOccasion && !classesView;
  const episodeList = tab === 'episodes' && !selectedEpisode && !selectedTrace && !episodeSettings && !classesView;
  const queueList = proposalList || dueList || occasionList || episodeList;
  const reviewWorkspace = pursuitList || queueList;
  const desktopMedia = assetList || reviewWorkspace || desktopAssetDetail
    ? doc.defaultView?.matchMedia?.(desktopAssetDetail ? YOURS_DESKTOP_EDITOR_MEDIA : YOURS_DESKTOP_MEDIA) : undefined;
  const desktopQueue = () => queueList && !!desktopMedia?.matches;
  const compactReview = () => reviewWorkspace && !desktopMedia?.matches;
  const queueCardSelector = episodeList ? '[data-yours-episode]' : occasionList ? '[data-yours-occasion]' : QUEUE_ITEM;
  const queueFilter = () => root.querySelector<HTMLElement>(proposalList ? '[name="proposal-kind"]' : '[name="sphere-filter"]');
  const pagedQueueHash = queueList ? doc.defaultView?.location.hash : undefined;
  const pagedQueueKey = proposalList ? proposalContinuityKey : occasionList ? occasionContinuityKey
    : episodeList && pagedQueueHash ? episodePageKey(pagedQueueHash) : undefined;
  const rememberedPagedQueue = pagedQueueKey ? readListContinuity<PagedListView>(doc, pagedQueueKey) : null;
  const returnedPagedQueue = rememberedPagedQueue?.filter?.hash === pagedQueueHash ? rememberedPagedQueue : null;
  const continuedProposalView = proposalList && rememberedPagedQueue?.filter?.nextProposalView?.hash === pagedQueueHash
    ? rememberedPagedQueue?.filter?.nextProposalView : undefined;
  let nextProposalView: PagedListView['nextProposalView'];
  let revealPagedProposal = continuedProposalView?.revealFirst === true;
  let revealPagedEpisode = episodeList && returnedPagedQueue?.filter?.revealFirstEpisode === true;
  const rememberedDue = dueList ? readListContinuity<DueListView>(doc, dueContinuityKey) : null;
  const rememberedPursuits = pursuitList ? readListContinuity<PursuitListView>(doc, pursuitContinuityKey) : null;
  let showingEndedPursuits = rememberedPursuits?.filter?.ended ?? false;
  const rememberedReview = returnedPagedQueue ?? rememberedDue ?? rememberedPursuits;
  let compactListScroll = rememberedReview?.filter?.compactListScroll;
  let lastReviewFocus = rememberedReview?.focusedId;
  if (rememberedDue?.previewId && rememberedDue.filter?.reminderOpen)
    openDisclosures.set(`due:${rememberedDue.previewId}:reminder`, true);
  let proposalKind: import('@recued/contracts').ProactiveProposalKind | '' = segments[1] === 'kind' && PROACTIVE_PROPOSAL_KINDS.includes(segments[2] as import('@recued/contracts').ProactiveProposalKind) ? segments[2] as import('@recued/contracts').ProactiveProposalKind : '';
  const pageAt = proposalKind ? 3 : 1;
  // D-405 slice 7 — `#yours/proposals/return/chat/<session>/<message>`: the first mailbox's Proposals (D-325's
  // first session), opened from a chat answer's "Connect your mail", carry that answer for the way back.
  const proposalsReturnToChat: ChatAnswerAddress | undefined = segments[0] === 'proposals' && segments[1] === 'return'
    && segments[2] === 'chat' && segments[3] && segments[4] && segments.length === 5
    ? { sessionId: segments[3], messageId: segments[4] } : undefined;
  const pageNumber = (value: string | undefined) => { const number = Number(value); return Number.isSafeInteger(number) && number > 0 && Number.isSafeInteger((number - 1) * 50) ? number - 1 : 0; };
  let page = segments[pageAt] === 'page' ? pageNumber(segments[pageAt + 1]) : 0;
  const episodeListHash = (targetPage: number) => targetPage ? `#yours/episodes/page/${targetPage + 1}` : '#yours/episodes';
  const proposalListHash = (targetPage = 0) => `#yours/proposals${proposalKind ? `/kind/${proposalKind}` : ''}${targetPage ? `/page/${targetPage + 1}` : ''}`;
  let assetFilter: YoursAssetFilter | '' = ''; let assetSphere: YoursAssetSphere | '' = ''; let search = '';
  let lendingDates: YoursAssetReservationDates | undefined;
  if (segments[0] === 'assets' && !classesView) for (let at = 1; at + 1 < segments.length; at += 2) {
    const value = segments[at + 1]!;
    if (segments[at] === 'filter' && Object.hasOwn(ASSET_FILTER_LABELS, value)) assetFilter = value as YoursAssetFilter;
    if (segments[at] === 'sphere' && (value === 'personal' || value === 'professional' || value === 'unsorted')) assetSphere = value;
    if (segments[at] === 'search') search = value;
    if (segments[at] === 'lending') {
      const [pickup_on, due_on, extra] = value.split('~');
      if (extra === undefined && isAssetDate(pickup_on) && isAssetDate(due_on) && due_on >= pickup_on) lendingDates = { pickup_on, due_on };
    }
    if (segments[at] === 'page') page = pageNumber(value);
  }
  if (lendingDates) assetFilter = '';
  const assetListHash = (targetPage = 0, filter = assetFilter) => `#yours/assets${filter ? `/filter/${filter}` : ''}${assetSphere ? `/sphere/${assetSphere}` : ''}${search ? `/search/${encodeURIComponent(search)}` : ''}${lendingDates ? `/lending/${lendingDates.pickup_on}~${lendingDates.due_on}` : ''}${targetPage ? `/page/${targetPage + 1}` : ''}`;
  const rememberedAssetList = assetList ? readListContinuity<AssetListView>(doc, continuityKey) : null;
  let revealPagedAsset = rememberedAssetList?.filter?.revealFirstOn === assetListHash(page);
  let pagingDestination: string | undefined;
  let previewId = (rememberedAssetList?.filter?.hash === assetListHash(page) ? rememberedAssetList.previewId
    : rememberedReview?.previewId) ?? undefined;
  let renderedAssetListHash: string | undefined;
  let renderedPursuitWorkspace = false;
  let renderedPagedQueue = false;
  let renderedDueWorkspace = false;
  let queueOrder: readonly string[] = [];
  const restoredDraft = rememberedReview?.filter?.draft;
  let queueDraft: { id: string; values: Map<string, string> } | undefined = restoredDraft
    ? { id: restoredDraft.id, values: new Map(restoredDraft.values) } : undefined;
  let queueRecordLink: { id: string; hash: string } | undefined;
  let queueErrorId: string | undefined;
  let queueConfirmation: QueueWriteHandoff | undefined;
  let workspacePosition: {
    list: ListScrollPosition;
    page: ListScrollPosition;
    outlineTop?: number;
    preview?: { id: string; scroll: ListScrollPosition };
    compactQueueReview?: boolean;
  } | undefined;
  const lendingSearchFor = (result: YoursSnapshot): YoursAssetLendingSearch | undefined => {
    const lending = result.asset_lending_availability?.search;
    return lending && lendingDates && lending.dates.pickup_on === lendingDates.pickup_on && lending.dates.due_on === lendingDates.due_on
      ? lending : undefined;
  };
  const assetFiltersApplied = (result: YoursSnapshot) => (!assetFilter || result.asset_filter?.kind === assetFilter)
    && (!assetSphere || result.asset_sphere === assetSphere) && (!lendingDates || !!lendingSearchFor(result));
  const navigateAssets = (targetPage = 0, replaceHistory = false) => {
    const hash = assetListHash(targetPage); const win = doc.defaultView;
    dirty = false; typing = false;
    if (win && win.location.hash !== hash) {
      if (replaceHistory) win.location.replace(hash); else win.location.hash = hash;
      return Promise.resolve();
    }
    page = targetPage; return refresh(true);
  };
  /** The server's own day, which says whether a return date has passed. */
  const serverDay = (): string | undefined => snapshot?.asset_lending_availability?.today ?? snapshot?.asset_loans?.reservations?.today;
  let snapshot: YoursSnapshot | undefined; let contacts: ContactRecord[] = [];
  /** The people this page names whom `contacts` does not hold, by the id that names them; null for one who is gone. */
  let peopleLookedUp = new Map<string, string | null>(); let files: Link[] = [];
  let filesAvailable = false;
  const filePage: FilePageState = { query: '' };
  const directExclusion = episodeSettings && segments[2] === 'exclusions';
  const memorySettings: MemorySettingsState = { adding: directExclusion, enter: directExclusion, drafts: new Map() };
  const classCatalog: ClassCatalogState = { search: '', source: '' };
  let timeline: TimelineResponse | undefined; let editor: Editor | undefined; let routeEditorOpened = false;
  // D-336 slice D — the Relationships section's notes; `failed` when the read failed.
  let relationships: (MemoryClaimsResult & { more?: true }) | undefined; let relationshipsFailed = false;
  let savedServiceId: string | undefined;
  let editorReturnFocus: EditorReturnFocus | undefined;
  let disposed = false; let dirty = false; let typing = false; let busy = false; let loading = false; let generation = 0;
  // Opening the selected item's record retains its draft in this connection's list continuity.
  const retainsQueueDraft = () => queueRecordLink !== undefined && queueRecordLink.id === previewId
    && queueRecordLink.id === queueDraft?.id && queueRecordLink.hash === doc.defaultView?.location.hash
    && !busy && !queueConfirmation;
  let draftVersion = 0;
  let editorIntent = 0;
  let openingIntent = 0;
  root.addEventListener('input', () => { draftVersion++; });
  let blockNotice: YoursCommandResult | undefined;
  let moveNotice: YoursCommandResult | undefined;
  let repairNotice: YoursCommandResult | undefined;
  let deletionNotice: YoursCommandResult | undefined;
  let returnNotice: YoursCommandResult | undefined;
  let transferNotice: YoursCommandResult | undefined;
  let contentsNotice: YoursCommandResult | undefined;
  let evidenceNotice: YoursCommandResult | undefined;
  let readingNotice: YoursCommandResult | undefined;
  let writerNotice: YoursCommandResult | undefined;
  let factNotice: string | undefined;
  let factTarget: string | undefined;
  let linkNotice: string | undefined;
  let parentNotice: string | undefined;
  let loanNotice: string | undefined;
  let message = (episodeList ? returnedPagedQueue?.filter?.episodeNotice : rememberedPursuits?.filter?.notice) ?? '';
  /** D-343 §10.64 — the reminder just closed here: its Undo stands beside `message` for as long as that says so. */
  let closedHere: { id: string; title: string; message: string } | undefined;
  let reminderCheck: { id: string; rule: string; muted: boolean; refused?: string; checked?: boolean } | undefined;
  let error = ''; let errorVersion = 0; let pending = Promise.resolve();
  let openedRecorded = false;
  let sphereFilter = rememberedPursuits?.filter?.sphere
    ?? (continuedProposalView ? rememberedPagedQueue : returnedPagedQueue)?.filter?.sphere
    ?? rememberedDue?.filter?.sphere ?? '';
  const routeAbort = new AbortController();
  doc.addEventListener('pointerdown', event => {
    for (const menu of root.querySelectorAll<HTMLDetailsElement>('[data-yours-menu][open]')) if (!menu.contains(event.target as Node)) menu.open = false;
  }, { signal: routeAbort.signal });
  const referencePickers: RefPicker.RefPickerHandle[] = [];
  const navigationDisposers: Array<() => void> = [];
  const fileMetadata = new Map<string, Promise<FileAttachmentSelection>>();
  // Four metadata reads at a time; queued reads from a replaced snapshot never
  // reach the server. A metadata read does not download file content.
  const metadataLanes = Array.from({ length: 4 }, () => Promise.resolve()); let metadataLane = 0;
  const readFileMetadata = (record_id: string) => {
    let result = fileMetadata.get(record_id);
    if (!result) {
      const version = generation; const lane = metadataLane++ % metadataLanes.length;
      result = metadataLanes[lane]!.then(async () => {
        if (disposed || version !== generation) throw new Error('File view changed');
        const file = await options.files!.get({ record_id });
        if (file.file_id !== record_id) throw new Error('File details no longer match this attachment');
        return file;
      });
      metadataLanes[lane] = result.then(() => {}, () => {}); fileMetadata.set(record_id, result);
    }
    return result;
  };
  const refreshFileMetadata = (id: string) => {
    fileMetadata.delete(id);
    return readFileMetadata(id);
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag); if (text !== undefined) node.textContent = text; parent?.append(node); return node;
  };
  const link = (parent: HTMLElement, label: string, hash: string) => { const node = el('a', label, parent); node.href = hash; return node; };
  const keepDraftOnRecordLink = (node: HTMLAnchorElement, id: string, hash: string) => {
    node.addEventListener('click', event => {
      if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
        queueRecordLink = { id, hash };
    });
  };
  const focusTarget = (node: HTMLElement | null | undefined): EditorReturnFocus | undefined => {
    if (!node || !root.contains(node) || !node.dataset.yoursFocus) return;
    const assetId = node.closest<HTMLElement>('[data-yours-asset]')?.dataset.yoursAsset
      ?? node.closest<HTMLElement>('[data-yours-asset-preview]')?.dataset.yoursAssetPreview
      ?? node.closest<HTMLElement>('[data-yours-pursuit]')?.dataset.yoursPursuit
      ?? node.closest<HTMLElement>('[data-yours-pursuit-preview]')?.dataset.yoursPursuitPreview ?? selected ?? '';
    const queueId = queueItemId(node.closest<HTMLElement>(queueCardSelector)) ?? queueRowId(node);
    return { key: node.dataset.yoursFocus, asset_id: assetId, queueId,
      scope: node.closest<HTMLElement>('[data-yours-focus-scope]')?.dataset.yoursFocusScope,
      menu: node.closest<HTMLDetailsElement>('[data-yours-menu]')?.dataset.yoursMenu };
  };
  const focusAction = (target: EditorReturnFocus) => [...root.querySelectorAll<HTMLElement>('[data-yours-focus]')].find(node => {
    const candidate = focusTarget(node);
    return candidate?.key === target.key && candidate.scope === target.scope && candidate.menu === target.menu && !node.closest('[hidden]');
  });
  const buttonIcons = new WeakMap<HTMLButtonElement, IconName>();
  const setButtonLabel = (node: HTMLButtonElement, label: string, icon = buttonIcons.get(node)) => {
    if (icon) { buttonIcons.set(node, icon); node.classList.add('yours-action'); node.innerHTML = renderActionLabel(icon, label); }
    else node.textContent = label;
  };
  const button = (parent: HTMLElement, label: string, action: (origin: EditorReturnFocus) => void | Promise<void>, key = label, icon?: IconName) => {
    const node = el('button', undefined, parent); setButtonLabel(node, label, icon); node.type = 'button'; node.dataset.yoursFocus = key;
    node.disabled = busy || (!!queueConfirmation && key !== 'close-preview' && !!parent.closest(queueCardSelector));
    node.addEventListener('click', () => { const origin = focusTarget(node); if (!origin) return; void Promise.resolve().then(() => {
      const previous = openingTrigger; openingTrigger = origin;
      try { return action(origin); } finally { openingTrigger = previous; }
    }).catch(showError); }); return node;
  };
  const setError = (value: string, queueId?: string) => { error = value; queueErrorId = queueId; errorVersion++; };
  const showError = (value: unknown, queueId?: string) => { setError(value instanceof Error ? value.message : String(value), queueId); paintStatus(); };
  const paintStatus = () => {
    const opening = openingIntent !== 0 && openingIntent === editorIntent;
    const status = root.querySelector('[data-yours-status]'); if (status) status.textContent = loading && snapshot ? 'Refreshing Yours…' : opening ? 'Opening editor…' : message;
    const undo = root.querySelector<HTMLElement>('[data-yours-undo-close]'); if (undo) undo.hidden = status?.textContent !== closedHere?.message;
    const queueAlert = root.querySelector<HTMLElement>('[data-yours-queue-error]');
    const errorInPreview = queueAlert && !!queueErrorId && previewId === queueErrorId;
    if (queueAlert) queueAlert.textContent = errorInPreview ? error : '';
    const alert = root.querySelector<HTMLElement>('[data-yours-error]'); if (alert) alert.textContent = errorInPreview ? '' : error;
    const refreshButton = root.querySelector<HTMLButtonElement>('[data-yours-focus="refresh"]');
    // D-325 — disabling the active Refresh button moves focus to the body.
    // Keep its identity, but restore it only if the owner has not focused elsewhere.
    if (loading && refreshButton === doc.activeElement) refreshingFocus = focusTarget(refreshButton);
    if (!loading) refreshingFocus = undefined;
    if (refreshButton) { setButtonLabel(refreshButton, loading ? 'Refreshing…' : 'Refresh'); refreshButton.disabled = busy || loading; }
    root.setAttribute('aria-busy', String(busy || loading || opening));
  };
  const restoreEditorFocus = (target: EditorReturnFocus | undefined) => {
    if (!target) return;
    const action = focusAction(target);
    let more = action?.closest<HTMLDetailsElement>('details');
    if (action?.tagName === 'SUMMARY' && action.parentElement === more) more = more?.parentElement?.closest<HTMLDetailsElement>('details');
    while (more) { more.open = true; more = more.parentElement?.closest<HTMLDetailsElement>('details'); }
    const asset = assetRow(target.asset_id);
    const pursuitTarget = pursuitList && target.asset_id ? (root.dataset.yoursQueueReview === 'true' && previewId === target.asset_id
      ? root.querySelector<HTMLElement>('[data-yours-focus="queue-review-heading"]')
      : pursuitTrigger(target.asset_id) ?? queueFilter()) : undefined;
    const menu = target.menu ? [...root.querySelectorAll<HTMLDetailsElement>('[data-yours-menu]')].find(node => node.dataset.yoursMenu === target.menu && !node.closest('[hidden]')) : undefined;
    const scope = target.scope ? [...root.querySelectorAll<HTMLElement>('[data-yours-focus-scope]')].find(node => node.dataset.yoursFocusScope === target.scope && !node.closest('[hidden]')) : undefined;
    const fallback = action ?? menu?.querySelector<HTMLElement>('summary') ?? asset?.querySelector<HTMLElement>('[data-yours-open-asset]')
      ?? scope?.querySelector<HTMLElement>('[data-yours-open-asset], [data-yours-comparison-reading]') ?? asset?.querySelector<HTMLElement>('[data-yours-preview-asset]')
      ?? pursuitTarget
      ?? (queueList && target.queueId ? (root.dataset.yoursQueueReview === 'true' && previewId === target.queueId
        ? root.querySelector<HTMLElement>('[data-yours-focus="queue-review-heading"]') : queueRow(target.queueId) ?? queueFilter()) : null)
      ?? (desktopMedia?.matches && target.asset_id ? root.querySelector<HTMLElement>('[name="search"]') : null)
      ?? scope?.querySelector<HTMLElement>('h2,h3') ?? root.querySelector<HTMLElement>('[data-yours-heading]');
    if (fallback?.matches('h2,h3')) fallback.tabIndex = -1;
    if (desktopMedia?.matches && !desktopAssetDetail) focusListTarget(fallback); else fallback?.focus();
    const visit = action?.closest<HTMLElement>('[data-yours-service-visit], [data-yours-document]');
    if (visit && visit.offsetHeight <= scrollHost.clientHeight) visit.scrollIntoView({ block: 'nearest' });
  };
  const write = async (action: () => Promise<YoursCommandResult | undefined>, keepEditor = false, pendingSave?: QueueWrite,
    focusAfterWrite?: EditorReturnFocus) => {
    if (busy || disposed) return;
    const origin = editorReturnFocus ?? openingTrigger;
    const proposalGroup = pendingSave?.proposalGroup;
    if (queueConfirmation && (origin?.queueId || proposalGroup)) return;
    editorIntent++;
    const pursuitAction = pursuitList ? openingTrigger : undefined;
    const queueAction = queueList ? origin : undefined;
    const queueId = queueAction?.queueId ?? (pursuitList && origin?.asset_id === previewId ? previewId : undefined);
    const handoff: QueueWriteHandoff | undefined = queueList && (queueId || proposalGroup)
      ? { from: previewId ?? proposalGroup?.at(-1), selected: previewId, order: queueOrder } : undefined;
    // A read that started before this decision must not replace its disabled controls.
    if ((editor?.type === 'delete' || (selected && deletions.read(selected)) || handoff || episodeSettings || selectedOccasion || pursuitState || assetView === 'files' || snapshot?.body_edits || snapshot?.asset_rule_reviews) && loading) { generation++; loading = false; }
    const focus = doc.activeElement as HTMLElement | null;
    const controls = [...root.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button,input,select,textarea')]
      .map(node => ({ node, disabled: node.disabled }));
    busy = true; setError(''); paintStatus();
    controls.forEach(({ node }) => { node.disabled = true; });
    const offered = closedHere;
    try {
      const result = await action();
      // An unresolved create stays in its current form, including any later edits.
      if (disposed || !result) return;
      // Another action's own "Completed." is not the one it told of.
      if (closedHere === offered) closedHere = undefined;
      message = result.return_date_resolution ? dateReceipt(result.return_date_resolution, result.message, serverDay()) : result.message;
      loanNotice = editor?.type === 'lend' || result.loan_resolution || result.return_date_resolution || result.pickup_resolution ? message : undefined;
      blockNotice = result.lending_block_resolution ? result : undefined;
      moveNotice = result.reservation_move_resolution ? { ...result, id: selected } : undefined;
      repairNotice = result.repair_resolution ? result : undefined;
      deletionNotice = result.deletion_resolution ? result : undefined;
      returnNotice = result.return_resolution ? result : undefined;
      transferNotice = result.transfer_resolution ? result : undefined;
      contentsNotice = result.contents_resolution ? result : undefined;
      evidenceNotice = result.evidence_resolution ? result : undefined;
      readingNotice = result.attribute_reading_resolution ? result : undefined;
      writerNotice = result.writer_resolution ? result : undefined;
      factNotice = result.fact_resolution ? message : undefined;
      linkNotice = result.link_resolution ? message : undefined;
      parentNotice = editor?.type === 'parent' ? message : undefined;
      if (result.failed?.some(item => !item.unavailable)) {
        if (!proposalGroup || !handoff) { setError(result.failed.map(item => item.reason).join(' '), queueId); return; }
        handoff.failed = result.failed;
      }
      const createdAsset = editor?.type === 'asset' && !editor.asset && !editor.proposal && result.id;
      // D-404 slice B2 — a thing added from a chat answer returns to that answer.
      const backToChat = createdAsset && editor?.type === 'asset' ? editor.returnToChat : undefined;
      const savedClass = classesView && editor?.type === 'class' && result.id;
      if (savedClass) classCatalog.reveal = savedClass;
      const returnFocus = savedClass ? { key: 'Edit class', scope: JSON.stringify(['class', savedClass]), asset_id: '' }
        : !keepEditor ? editorReturnFocus ?? pursuitAction ?? queueAction ?? (selectedOccasion ? origin : undefined) : undefined;
      if (!keepEditor) {
        editor = undefined; editorReturnFocus = undefined;
        if ((dueList || occasionList) && queueDraft && origin?.queueId === queueDraft.id) {
          for (const name of pendingSave?.savedFields ?? []) queueDraft.values.delete(name);
          if (!queueDraft.values.size) queueDraft = undefined;
        } else if (origin?.queueId || proposalGroup) queueDraft = undefined;
        dirty = queueDraft !== undefined || memorySettings.drafts.size > 0;
      }
      if (backToChat && doc.defaultView) { busy = false; doc.defaultView.location.hash = serializeChatAnswerAddress(backToChat); return; }
      if (createdAsset && doc.defaultView) { busy = false; doc.defaultView.location.hash = `#yours/asset/${encodeURIComponent(createdAsset)}`; return; }
      if (handoff) queueConfirmation = handoff;
      else busy = false;
      await refresh(true, focusAfterWrite && (() => {
        const active = doc.activeElement;
        return !active || active === focus || active === doc.body ? focusAfterWrite : undefined;
      }));
      const receipt = returnFocus?.key === 'replace-asset' || result.replacement_resolution === 'saved'
        ? root.querySelector<HTMLElement>('[data-replacement-receipt]') : undefined;
      const writerReceipt = result.writer_resolution && root.querySelector<HTMLElement>('[data-writer-receipt]');
      const copyReceipt = result.attribute_reading_resolution && root.querySelector<HTMLElement>('[data-yours-reading-receipt]');
      const citation = result.evidence_resolution && root.querySelector<HTMLElement>('[data-yours-evidence-receipt]');
      const kitReceipt = result.deletion_resolution ? root.querySelector<HTMLElement>('[data-yours-delete-receipt]')
        : result.repair_resolution ? root.querySelector<HTMLElement>('[data-yours-repair-receipt]')
        : result.return_resolution ? root.querySelector<HTMLElement>('[data-yours-return-receipt], [data-yours-return-pending]')
        : result.transfer_resolution ? root.querySelector<HTMLElement>('[data-yours-transfer-receipt], .transfer-pending')
        : result.pickup_resolution ? root.querySelector<HTMLElement>('[data-yours-status]')
        : result.lending_block_resolution ? root.querySelector<HTMLElement>('[data-yours-block-receipt]')
        : result.reservation_move_resolution ? root.querySelector<HTMLElement>('[data-yours-move-receipt]')
        : result.contents_resolution && root.querySelector<HTMLElement>('[data-yours-contents-receipt]');
      if (kitReceipt) {
        kitReceipt.tabIndex = -1;
        kitReceipt.focus({ preventScroll: true }); kitReceipt.scrollIntoView({ block: result.repair_resolution ? 'start' : 'center' });
      } else if (citation) {
        citation.focus({ preventScroll: true }); citation.scrollIntoView({ block: 'center' });
      } else if (copyReceipt) {
        copyReceipt.focus({ preventScroll: true }); copyReceipt.scrollIntoView({ block: 'center' });
      } else if (writerReceipt && (!returnFocus || !focusAction(returnFocus))) {
        writerReceipt.focus({ preventScroll: true }); writerReceipt.scrollIntoView({ block: 'center' });
      } else if (result.fact_resolution) {
        const section = root.querySelector<HTMLElement>('[data-yours-facts]');
        const row = [...section?.querySelectorAll<HTMLElement>('[data-yours-field]') ?? []].find(item => item.dataset.yoursField === factTarget);
        const target = row ?? section;
        const details = row?.closest('details');
        if (details) details.open = true;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: 'center' });
        factTarget = undefined;
      } else if (result.link_resolution) root.querySelector<HTMLElement>('[data-yours-linked-records]')?.focus();
      else if (receipt) receipt.focus();
      else if (!handoff?.moved) restoreEditorFocus(returnFocus);
    } catch (value) { if (!disposed) showError(value, queueId); }
    finally { busy = false; if (!disposed) {
      controls.forEach(({ node, disabled }) => { if (node.isConnected) node.disabled = disabled; });
      if (!doc.activeElement || doc.activeElement === doc.body) {
        const target = !editor && queueId && previewId === queueId && queueAction ? focusAction(queueAction) : undefined;
        (target ?? (focus?.isConnected ? focus : root.querySelector<HTMLElement>('[data-yours-heading]')))?.focus();
      }
      paintStatus();
    } }
  };
  const change = (input: YoursCommand, keep = false) => write(() => options.change(input), keep);
  // 2026-12-24 (D-343 §10.65; the owner: "go ahead") — the one question after a pursuit is added here, asked once it is
  // saved: what goes wrong with it is nothing to the pursuit. The same form over every repaint, so what is picked stays.
  let messagesForm: HTMLFormElement | undefined;
  const showMessagesForm = () => {
    if (!messagesForm || editor || !content?.isConnected) return;
    for (const control of messagesForm.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('button,input,select')) control.disabled = busy;
    content.before(messagesForm);
  };
  const askAboutMessages = async (id: string) => {
    const calls = options.pursuitMessages; const focusedBefore = doc.activeElement;
    const question = await calls?.ask(id).catch(() => undefined);
    if (!calls || !question || disposed) return;
    messagesForm = pursuitMessagesForm(doc, question, {
      yes: picked => { void write(async () => {
        const on = await calls.turnOn(id, picked);
        messagesForm = undefined;
        return { message: pursuitMessagesOnText(on, picked.place) };
      }); },
      no: () => { messagesForm = undefined; message = PURSUIT_MESSAGES_LEFT_OFF; setError(''); render(); },
    });
    showMessagesForm();
    // Told to someone who has not moved on: nothing they started since is interrupted.
    if (!messagesForm.isConnected || (doc.activeElement !== focusedBefore && doc.activeElement !== doc.body)) return;
    messagesForm.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true }); messagesForm.scrollIntoView?.({ block: 'nearest' });
  };
  // Keep an uncertain reply tied to this draft. A second click checks the server first.
  const bodySaver = (host: HTMLElement) => {
    let pending: BodyEdit | undefined;
    let editedSinceSave = false;
    host.addEventListener('input', () => { if (pending) editedSinceSave = true; });
    const notice = el('div', undefined, host);
    notice.dataset.yoursBodyReview = '';
    notice.hidden = true;
    notice.tabIndex = -1;
    notice.setAttribute('role', 'alert');
    const report = (words: string, action: string, run: () => void) => {
      notice.textContent = words;
      const control = el('button', action, notice);
      control.type = 'button';
      control.addEventListener('click', run);
      notice.hidden = false;
      notice.focus();
    };
    const review = () => {
      if (busy || disposed || (dirty && !doc.defaultView?.confirm('Discard your draft and review the saved values?'))) return;
      const origin = editorReturnFocus;
      editorIntent++; editor = undefined; dirty = false; editorReturnFocus = undefined;
      void refresh(true).then(() => restoreEditorFocus(origin));
    };
    const save = (input: BodyEdit) => write(async () => {
      if (!snapshot?.body_edits) throw new Error('Update your Recued server and reopen this page to review the current unit.');
      notice.hidden = true;
      let conflict = '';
      if (!pending) {
        editedSinceSave = false;
        try { return await options.change(input); }
        catch (error) {
          const failure = classifyRpcError(error);
          if (failure.code === 'resource_changed') conflict = failure.copy;
          else if (failure.connectionCaused) pending = input;
          else throw error;
        }
      }
      const submitted = pending ?? input;
      try {
        const state = await options.read({ asset_id: submitted.asset_id, mark_shown: false });
        if (disposed || !host.isConnected) return;
        const checked = checkBodyEdit(submitted, state);
        pending = undefined;
        if (conflict) report(`${conflict} ${checked.current}`, 'Review saved values', review);
        else if (checked.saved && editedSinceSave) report(`The earlier change was saved. ${checked.current} Your newer draft is still here.`, 'Review saved values', review);
        else if (checked.saved) return checked.saved;
        else report(`We could not verify the change. ${checked.current} Check your values before trying again.`, 'Review saved values', review);
      } catch {
        if (conflict) report(conflict, 'Review saved values', review);
        else report('The reply was interrupted. Check what was saved before trying again.', 'Check save', () => void save(submitted));
      }
      return undefined;
    }, false, undefined, input.action === 'range.set' && input.intent === 'confirm'
      ? focusTarget(host.querySelector<HTMLElement>('[data-yours-range-action]')) : undefined);
    return save;
  };
  const ruleSave = (host: HTMLElement, review: YoursRuleReview | undefined) => {
    const notice = el('div', undefined, host);
    notice.hidden = true; notice.dataset.yoursRuleReview = ''; notice.tabIndex = -1; notice.setAttribute('role', 'alert');
    let pending: RuleWrite | undefined;
    let edited = false;
    host.addEventListener('input', () => { edited = true; });
    const report = (text: string, action: string, run: () => void) => {
      notice.textContent = text;
      const control = el('button', action, notice); control.type = 'button'; control.addEventListener('click', run);
      notice.hidden = false; notice.focus();
    };
    const reviewSaved = () => {
      if (busy || disposed || (dirty && !doc.defaultView?.confirm('Discard your draft and load the saved rule?'))) return;
      const origin = editorReturnFocus;
      editorIntent++; editor = undefined; dirty = false; editorReturnFocus = undefined;
      void refresh(true).then(() => restoreEditorFocus(origin));
    };
    const save = (input: RuleWrite) => write(async () => {
      // Use in a rule can also create a fresh ID directly from an Overview field.
      if (input.action !== 'rule.save' && !snapshot?.asset_rule_reviews) throw new Error('Update the server and reload this page to change rules.');
      notice.hidden = true;
      const submitted = pending ?? input;
      const id = ruleId(submitted);
      selectedRule = id;
      let conflict = '';
      if (!pending) {
        edited = false;
        try { return await options.change(submitted); }
        catch (error) {
          const failure = classifyRpcError(error);
          if (failure.code === 'resource_changed') conflict = failure.copy;
          else if (failure.connectionCaused) pending = submitted;
          else throw error;
        }
      }
      try {
        const fresh = await options.read({ asset_id: submitted.asset_id, include_asset_rule_reviews: true, mark_shown: false });
        if (disposed || !host.isConnected) return;
        const latest = fresh.assets.find(row => row.id === submitted.asset_id)?.rules.find(row => row.id === id);
        const status = fresh.asset_rule_reviews?.find(row => row.rule_id === id);
        const current = latest ? [`Saved rule “${latest.title}”`, latest.consequence === 'floor' ? 'Safety, legal or travel' : 'Routine',
          assetRuleWhenWords(latest.when), ruleDeadline(status), taskWords(latest, status), ruleDelivery(latest, status),
          ruleScheduleSummary(latest)].filter(Boolean).join(' · ') + '.' : 'There is no saved rule with this identity.';
        const verified = !conflict && ruleWriteSaved(submitted, fresh, review);
        pending = undefined;
        if (verified && !edited) return { message: 'Rule change verified.' };
        report(`${conflict || (verified ? 'The earlier change was saved. Your newer draft is here.' :
          'The change could not be verified. Check the saved values before trying again.')} ${current}`, 'Review saved values', reviewSaved);
      } catch {
        if (conflict) report(conflict, 'Review saved values', reviewSaved);
        else report('The reply was interrupted. Check what was saved before trying again.', 'Check save', () => void save(submitted));
      }
      return undefined;
    }, false, undefined, input.action === 'rule.mute' ? { key: 'toggle-reminders', asset_id: input.asset_id,
      scope: JSON.stringify(['rule', input.asset_id, input.rule_id]) } : input.action === 'rule.delete' ? { key: 'Add rule', asset_id: input.asset_id } : undefined);
    return save;
  };
  const occasionReview = (id: string) => {
    const review = snapshot?.occasion_context?.[id];
    if (!review) throw new Error('Update your Recued server and reopen this occasion before making changes.');
    return review;
  };
  const reminderRevision = (id: string, rule: string) => {
    const revision = occasionReview(id).rules[rule];
    if (!revision) throw new Error('Reopen this occasion to review its current reminders.');
    return revision;
  };
  const saveOccasionEdit = (form: HTMLFormElement, input: Extract<YoursCommand, { action: 'occasion.save' | 'occasion.rule' }>) =>
    write(async () => {
      const id = input.action === 'occasion.save' ? input.occasion.id : input.id;
      try { return await options.change(input); }
      catch (cause) {
        if (!id || classifyRpcError(cause).code !== 'resource_changed') throw cause;
        // Keep the form, including its original revision. A second Save must not silently approve newer data.
        const latest = await options.read({ occasion_id: id, mark_shown: false });
        if (disposed || !form.isConnected) return;
        form.querySelector('[data-yours-occasion-conflict]')?.remove();
        const panel = el('section'); panel.dataset.yoursOccasionConflict = ''; panel.tabIndex = -1;
        panel.setAttribute('aria-label', 'Review changes');
        el('h3', 'This occasion changed', panel);
        const row = latest.occasions.find(item => item.id === id);
        if (row) {
          const on = occasionNextDate(row, localDay(new Date())) ?? row.source_next_on;
          const at = row.time && on ? `${row.time}${row.time_zone ? ` ${zoneName(row.time_zone, on)}` : ''}` : undefined;
          el('p', [row.title, on ? yoursCalendarDate(on) : undefined, at].filter(Boolean).join(' · '), panel);
          el('p', [occasionIsPrivate(row) ? 'Private' : 'Shown by name', latest.occasion_events?.[id]?.name,
            row.alert_minutes !== undefined ? `Alert ${occasionAlertWords(row.alert_minutes)}` : undefined].filter(Boolean).join(' · '), panel);
          if (input.action === 'occasion.rule') {
            const rule = row.rules.find(item => item.id === input.rule.id);
            el('p', rule ? [rule.title, reminderTimingWords(rule.schedule, rule.expiry_policy), rule.muted ? 'Muted' : 'Active'].join(' · ')
              : 'This reminder was removed.', panel);
          }
        } else el('p', 'This occasion was removed. Saving the draft cannot restore it.', panel);
        el('p', 'Your draft is below. Copy any edits you want to keep before closing it.', panel);
        const submit = form.querySelector<HTMLButtonElement>('button[type=submit]');
        if (submit) submit.hidden = true;
        const close = el('button', 'Close draft and refresh', panel); close.type = 'button';
        close.addEventListener('click', () => {
          if (dirty && doc.defaultView?.confirm && !doc.defaultView.confirm('Discard your edits and load the latest details?')) return;
          const focus = editorReturnFocus;
          editor = undefined; editorReturnFocus = undefined; dirty = false; editorIntent++;
          void refresh(true, () => focus);
        });
        form.querySelector('h2')!.after(panel); panel.focus();
        return undefined;
      }
    });
  const openCalendarEvent = (host: HTMLElement, event: { slug: string; source_id: string }) => {
    const target = serializeSourceRecordAddress({ tab: 'calendar', collectionSlug: event.slug, recordId: event.source_id });
    link(host, 'Open calendar event', target).className = 'yours-occasion-source';
  };
  /** 2026-12-06 (D-342 §37) — how many History lines the open pursuit's page reads, once "Show earlier" asked for more. */
  let pursuitHistoryLimit: { id: string; limit: number } | undefined;
  /** D-339 slice 21 — make or finish the Apple Health webhook. The form stays open with where it now stands, and with
   *  the token made, which it shows until it closes: the server never returns it. */
  const prepareAppleHealth = (value: Extract<Editor, { type: 'apple_health' }>) => write(async (): Promise<YoursCommandResult> => {
    const prepared = await options.appleHealth!.prepare(value.state.webhook?.ingress_id);
    const token = prepared.token ?? value.token;
    editor = { ...value, state: { ...value.state, webhook: prepared.webhook }, ...(token ? { token } : {}), ...(prepared.token ? { tokenShown: false } : {}) };
    return { message: prepared.webhook.open ? 'The webhook lets messages in.' : 'The webhook is made, but it can’t let messages in yet. The form says why.' };
  }, true);
  /** D-339 slice 24 — the owner's Bodies, from every page of their things (a read takes no type), retired ones left out. */
  const appleHealthBodies = async (): Promise<Asset[]> => {
    const found = new Map<string, Asset>();
    for (let offset = 0, pages = 0; pages < 10; pages += 1) {
      const page = await options.read({ offset, limit: 200 });
      for (const asset of page.assets) if (asset.class_id === BODY_CLASS_ID && asset.status !== 'retired') found.set(asset.id, asset);
      offset += page.assets.length;
      if (page.assets.length < 200 || offset >= (page.total_assets ?? offset)) break;
    }
    return [...found.values()];
  };
  const copyValue = async (text: string, failed = 'It couldn’t be copied here. Select it and copy it yourself.') => {
    message = await copyText(doc, text) ? 'Copied.' : failed; paintStatus();
  };
  /** D-339 slice 12a — set the owner's chats' switch for every Body's numbers; the page reads it again. */
  const setBodyNumbers = (chats: BodyNumbersMode) => write(async (): Promise<YoursCommandResult> =>
    ({ message: bodyNumbersSetWords((await options.bodyNumbers!.set(chats)).chats) }));
  /** D-342 — every pursuit, for "Part of" when the form opens away from the Pursuits tab. A
   *  server that does not echo the filter has none to offer. */
  const readPursuits = async (): Promise<Asset[]> => {
    const result = await options.read({ pursuits: 'only', limit: 200 });
    return result.pursuits === 'only' ? result.assets : [];
  };
  // A draft can hold the displayed snapshot back. Review the current tree from both
  // the list and detail page, then only authorize the set the server just returned.
  const endPursuit = (asset: Asset, ending: PursuitEnding) => write(async () => {
    const current = await options.read({ asset_id: asset.id, review_pursuit_end: true });
    if (disposed) return;
    const target = current.assets[0]; const review = current.pursuit_end_review;
    if (!target || !isPursuit(target) || !pursuitActive(target) || target.id !== asset.id || target.source_id !== asset.source_id
      || target.created_at !== asset.created_at || target.name !== asset.name) {
      throw new Error('This pursuit has changed. Refresh and review it before ending it.');
    }
    if (!review?.revision) throw new Error('Update the server to review this pursuit before ending it.');
    if (review.parts.length || review.contracts.length) {
      const lines = [ending === 'reached' ? `Mark “${target.name}” as reached?` : `Let go of “${target.name}”?`];
      if (review.parts.length) lines.push('These parts will end with it.', ...review.parts.map(name => `• ${name}`),
        'Bringing the pursuit back will leave these parts ended.');
      if (review.contracts.length) lines.push('These contracts will need cancellation or transfer.', ...review.contracts.map(name => `• ${name}`));
      if (!doc.defaultView?.confirm?.(lines.join('\n'))) return;
    }
    return options.change({ action: 'asset.update', id: asset.id, patch: { status: 'retired', attributes: { ended_as: ending } },
      confirm_retirement: true, pursuit_end_revision: review.revision });
  });
  /** 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — a pause ended before its day: its no stays in History, and
   *  from now the pursuit comes up as its How often says (the server holds the time to its own clock). */
  const endPause = (asset: Asset) => change({ action: 'asset.update', id: asset.id, patch: { settings: { pause_lifted_at: Date.now() } } });
  /** Bringing one back clears its ending; its parts stay as they are. */
  const bringBack = (asset: Asset) => change({ action: 'asset.update', id: asset.id,
    patch: { status: 'active', ...(asset.attributes.ended_as != null ? { attributes: { ended_as: null } } : {}) } });
  /** D-336 (spec §45) — link a "matched by name" relationship to this thing. The note is read
   *  first, so the link is made on its current claim; the page then reads its relationships again. */
  const linkThing = (memory_id: string, asset: Asset) => write(async (): Promise<YoursCommandResult> => {
    const memory = options.memory!;
    const entry = await memory.get({ memory_id });
    const place = entry.claim === undefined ? undefined : claimEndNamingInWords(entry.claim, asset.name, 'thing');
    if (entry.claim === undefined || place === undefined) throw new Error('This note no longer names this thing in words. Refresh to see it.');
    const claim: MemoryClaim = { ...entry.claim, [place]: { asset_id: asset.id, name: asset.name } };
    if (isOwnMemoryEntry(entry)) {
      await memory.update({ memory_id, claim });
      return { message: 'Linked.' };
    }
    if (!isReplaceableEntry(entry)) throw new Error('Only your own notes and the current version of an AI’s note can be linked.');
    try {
      await memory.replace({
        memory_id, kind: entry.kind, ...(entry.summary !== undefined && entry.summary.length > 0 ? { summary: entry.summary } : {}),
        body: entry.body ?? '', ...(entry.event_at !== undefined ? { event_at: entry.event_at } : {}), claim,
      });
    } catch (error) {
      // An older server has no `memory.replace` and says so (D-198 §12).
      if (classifyRpcError(error).code === 'unknown_method') throw new Error('Your Recued server needs an update to link an AI’s note.');
      throw error;
    }
    return { message: 'Linked. The note is now yours, in place of the AI’s.' };
  });
  const writerEditor = (field: string): 'writer_setup' | 'writer' => options.writerSetup &&
    Object.hasOwn(HOME_ASSISTANT_WRITER_SETUP.fields, field) ? 'writer_setup' : 'writer';
  const open = (value: Editor, returnFocus?: EditorReturnFocus) => {
    if (disposed) return;
    if (value.type === 'delete' || value.type === 'return' || value.type === 'repair' || value.type === 'pickup' || value.type === 'loan_due' || value.type === 'block' || value.type === 'move' || value.type === 'contents' || value.type === 'evidence' || value.type === 'attribute_reading' || value.type === 'writer' || value.type === 'fact' || value.type === 'same_thing' || value.type === 'replace_asset' || value.type === 'date' || value.type === 'reservation' || value.type === 'lend' || value.type === 'parent') {
      message = ''; setError('');
      if (loading) { generation++; loading = false; }
    }
    if (value.type === 'class' || value.type === 'service_visit' || value.type === 'document' || value.type === 'reading' || value.type === 'condition') message = '';
    if (value.type === 'class' && value.preset.origin !== 'owner') {
      value = { ...value, creating: true, session: { source: value.preset },
        preset: { ...value.preset, id: newClassId(), origin: 'owner', version: 1 } };
    }
    editorIntent++;
    // Internal draft steps keep the page action that opened the whole editor.
    // Async actions pass their captured origin rather than sampling later focus.
    const origin = returnFocus ?? (editor ? editorReturnFocus : openingTrigger ?? focusTarget(doc.activeElement as HTMLElement | null));
    editor = value; editorReturnFocus = origin; dirty = false; render();
    if (value.type === 'parent' || value.type === 'same_thing' || value.type === 'delete' || value.type === 'return' || value.type === 'repair' || value.type === 'pickup') {
      const form = root.querySelector<HTMLElement>('[data-yours-parent], [data-yours-asset-links], [data-yours-repair], [data-yours-pickup], [data-yours-transfer], [data-yours-return], [data-yours-delete]');
      const heading = form?.querySelector('h2');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      form?.scrollIntoView({ block: 'start' });
      return;
    }
    if (value.type === 'reservation' || value.type === 'lend' || value.type === 'replace_asset') {
      const form = root.querySelector<HTMLElement>('[data-yours-reservation], [data-yours-loan], [data-yours-replacement]');
      form?.querySelector<HTMLInputElement>(value.type === 'reservation' && value.reservation ? '[name=reservation-pickup-on]' : '[data-ref-picker-input]')?.focus({ preventScroll: true });
      form?.scrollIntoView({ block: 'start' });
      return;
    }
    if (value.type === 'loan_due') {
      scrollHost.scrollTop = 0;
      root.querySelector<HTMLInputElement>('[name=loan-due-on]')?.focus({ preventScroll: true });
      return;
    }
    if (value.type === 'date') {
      const form = root.querySelector<HTMLElement>('[data-yours-date-editor]');
      form?.querySelector<HTMLInputElement>('[name=fact-date]')?.focus({ preventScroll: true });
      form?.scrollIntoView({ block: 'start' });
      return;
    }
    if (value.type === 'episode') {
      scrollHost.scrollTop = 0;
      root.querySelector<HTMLElement>(value.notesOnly ? '[data-yours-episode-editor] textarea' : '[data-yours-episode-editor] [name=title]')?.focus({ preventScroll: true });
      return;
    }
    if (value.type === 'class') {
      // Start at the top of the new form. Native focus scrolling can race
      // the adjustment for a short screen, especially after a long catalog.
      scrollHost.scrollTop = 0;
      root.querySelector<HTMLInputElement>('[data-yours-class-editor] input[name=name]')?.focus({ preventScroll: true });
      return;
    }
    if (value.type === 'asset' && value.asset && !value.correction && !value.proposal) {
      const form = root.querySelector<HTMLElement>('[data-yours-asset-edit]');
      if (doc.defaultView?.matchMedia?.('(max-height: 680px)').matches) form?.scrollIntoView({ block: 'start' });
      else scrollHost.scrollTop = 0;
      form?.querySelector<HTMLInputElement>('[name=name]')?.focus({ preventScroll: true });
      return;
    }
    if (value.type === 'rule' && !value.classPreset && !value.proposal) {
      const form = root.querySelector<HTMLElement>('[data-yours-asset-rule-editor]');
      form?.scrollIntoView({ block: 'start' });
      form?.querySelector<HTMLInputElement>('[name=title]')?.focus({ preventScroll: true });
      return;
    }
    if (value.type === 'reading' || value.type === 'condition') {
      const form = root.querySelector<HTMLElement>('[data-yours-observation-editor]');
      const target = value.field ? value.type === 'reading' ? 'value' : 'state' : 'field';
      form?.querySelector<HTMLElement>(`[name=observation-${target}]`)?.focus({ preventScroll: true });
      const start = doc.defaultView?.matchMedia?.('(max-height: 680px)').matches
        ? form?.querySelector('.yours-observation-draft') : form;
      start?.scrollIntoView({ block: 'start' });
      return;
    }
    if (value.type === 'writer' || value.type === 'attribute_reading') {
      const page = root.querySelector<HTMLElement>(value.type === 'writer' ? '[data-yours-writer]' : '[data-yours-attribute-reading]')!;
      page.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      page.scrollIntoView({ block: 'start' });
      return;
    }
    if (value.type === 'fact') {
      const form = root.querySelector<HTMLElement>('[data-yours-text-fact]');
      const field = form?.querySelector<HTMLElement>(value.field ? '[name=fact-value]' : '[name=fact-name]');
      field?.focus({ preventScroll: true });
      form?.scrollIntoView({ block: 'start' });
      field?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const control = 'form input:enabled,form select:enabled';
    root.querySelector<HTMLElement>(value.type === 'context' ? '[data-yours-context-heading]' : value.type === 'writer_setup' ? '[data-yours-writer-setup] h2'
      : value.type === 'block' || value.type === 'move' || value.type === 'contents' || value.type === 'evidence' || value.type === 'reading_history' || (value.type === 'document' && value.remove) ? '[data-yours-editor] h2' : control)?.focus();
  };
  const loadEditor = (read: () => Promise<Editor | undefined>) => async (origin: EditorReturnFocus) => {
    if (disposed) return;
    const control = focusAction(origin) as HTMLButtonElement | undefined;
    if (control?.hasAttribute('data-yours-opening')) return;
    const intent = ++editorIntent; const draftAtStart = draftVersion;
    openingIntent = intent;
    const title = control?.textContent ?? '';
    if (control) { control.dataset.yoursOpening = ''; setButtonLabel(control, 'Opening…'); control.disabled = true; }
    paintStatus();
    // A newer request wins before either read finishes. Opening and closing
    // another editor, writing or typing cannot make an older load current again.
    const current = () => !disposed && intent === editorIntent && draftAtStart === draftVersion;
    let value: Editor | undefined;
    try { value = await read(); if (current() && value) open(value, origin); }
    catch (error) { if (current()) showError(error, queueList ? origin.queueId : undefined); }
    finally {
      if (openingIntent === intent) openingIntent = 0;
      if (control?.isConnected) { delete control.dataset.yoursOpening; setButtonLabel(control, title); control.disabled = busy; }
      if (!disposed) paintStatus();
    }
  };
  const section = (parent: HTMLElement, title: string) => { const node = el('section', undefined, parent); node.className = 'yours-section'; el('h3', title, node); return node; };
  const sectionActions = (parent: HTMLElement) => {
    const heading = parent.querySelector('h3')!; const row = el('div'); row.className = 'yours-section-heading'; parent.insertBefore(row, heading); row.append(heading); return yoursActions(row);
  };
  const placementFor = (ref: import('@recued/contracts').SituationRef) => snapshot?.sphere_placements.find(row => row.ref.collection === ref.collection && row.ref.id === ref.id);
  const matchesSphere = (ref: import('@recued/contracts').SituationRef) => !sphereFilter || (placementFor(ref)?.sphere ?? 'unsorted') === sphereFilter;
  const leaveQueueItem = (keepDraft = false) => {
    if (!keepDraft) {
      if (queueDraft && doc.defaultView?.confirm && !doc.defaultView.confirm('Discard these unsaved Yours changes?')) return false;
      queueDraft = undefined; dirty = false;
    }
    editorIntent++;
    if (queueErrorId && !queueConfirmation) setError('');
    for (const disclosure of root.querySelectorAll<HTMLDetailsElement>(':is([data-yours-proposal-preview-pane],[data-yours-due-preview]) [data-yours-disclosure]'))
      openDisclosures.set(disclosure.dataset.yoursDisclosure!, disclosure.open);
    return true;
  };
  const placementChip = (parent: HTMLElement, ref: import('@recued/contracts').SituationRef) => {
    const placement = placementFor(ref); const host = el('details', undefined, parent); host.dataset.yoursSphere = '';
    el('summary', sphereLabel(placement?.sphere), host);
    el('p', `Placement: ${placement?.reason ?? 'unknown'}`, host).className = 'yours-muted';
    el('p', 'Placement controls which AI contracts may read this record.', host);
    const choice = select(host, 'This record’s sphere', `sphere-${ref.collection}-${ref.id}`, [['', 'Use source placement'], ['personal', 'Personal'], ['professional', 'Work']], placement?.pinned ? placement.sphere : '');
    // Choosing a facet is an immediate change, not an unsaved editor draft.
    choice.addEventListener('change', () => { dirty = false; });
    button(host, 'Change', () => change({ action: 'sphere.item', ref, sphere: choice.value as 'personal' | 'professional' || null }));
    button(host, 'Reset', () => change({ action: 'sphere.item', ref, sphere: null }));
  };
  const card = (parent: HTMLElement, title: string, ref?: import('@recued/contracts').SituationRef, identity = ref ? [ref.collection, ref.id] : undefined) => {
    const node = el('article', undefined, parent); node.className = 'yours-card'; el('h3', title, node);
    if (identity) node.dataset.yoursFocusScope = JSON.stringify(identity);
    if (ref) { node.hidden = !assetList && !matchesSphere(ref); placementChip(node, ref); }
    return node;
  };
  // A transient field (a search box) holds off broadcast refreshes but is never an
  // unsaved change, so leaving the page does not ask to discard it.
  const label = (parent: HTMLElement, title: string, name: string, value = '', type = 'text', transient = false) => {
    const host = el('label', title, parent); const input = el('input', undefined, host); input.type = type; input.name = name; input.value = value; input.dataset.yoursFocus = name;
    input.setAttribute('aria-label', title);
    input.addEventListener('input', () => { if (transient) typing = true; else dirty = true; }); return input;
  };
  const queueField = (parent: HTMLElement, id: string, title: string, name: string, value: string, type: string, inPreview: boolean) => {
    const input = label(parent, title, name, value, type);
    if (!inPreview && queueDraft?.id !== id) return input;
    const saved = queueDraft?.id === id ? queueDraft.values.get(name) : undefined;
    if (saved !== undefined) { input.value = saved; dirty = true; }
    input.addEventListener('input', () => {
      const values = queueDraft?.id === id ? queueDraft.values : new Map<string, string>();
      if (input.value === value) values.delete(name); else values.set(name, input.value);
      queueDraft = values.size ? { id, values } : undefined;
      dirty = values.size > 0;
    });
    return input;
  };
  const select = (parent: HTMLElement, title: string, name: string, choices: Array<[string, string]>, value = '') => {
    const host = el('label', title, parent); const input = el('select', undefined, host); input.name = name; input.dataset.yoursFocus = name;
    input.setAttribute('aria-label', title);
    for (const [id, title] of choices) { const option = el('option', title, input); option.value = id; } input.value = value;
    input.addEventListener('change', () => { dirty = true; }); return input;
  };
  const checked = (parent: HTMLElement, title: string, name: string, value: boolean) => { const input = label(parent, title, name, '', 'checkbox'); input.checked = value; return input; };
  const form = (title: string, save: (form: HTMLFormElement) => Promise<void>) => {
    const node = el('form', undefined, content); node.className = 'yours-editor'; node.setAttribute('data-yours-editor', ''); el('h2', title, node);
    node.addEventListener('input', () => { clearYoursFieldErrors(node); if (error) { setError(''); paintStatus(); } });
    node.addEventListener('submit', event => { event.preventDefault(); clearYoursFieldErrors(node); void save(node).catch(showError); });
    return node;
  };
  const formActions = (node: HTMLElement, label = 'Save', back?: () => void, icon: IconName | null = 'save',
    discardQuestion?: () => string) => { const actions = el('div', undefined, node); actions.className = 'yours-actions';
    actions.dataset.yoursEditorActions = '';
    const alert = root.querySelector<HTMLElement>('[data-yours-error]')!; alert.dataset.yoursFormError = ''; actions.append(alert);
    const save = el('button', undefined, actions); save.type = 'submit'; save.dataset.yoursFocus = 'save'; save.className = 'yours-primary'; setButtonLabel(save, label, icon ?? undefined);
    button(actions, 'Cancel', () => { if (dirty && doc.defaultView?.confirm && !doc.defaultView.confirm(discardQuestion?.() ?? 'Discard these unsaved changes?')) return; if (back) { back(); return; }
      editorIntent++; const returnFocus = editorReturnFocus; editor = undefined; dirty = false; editorReturnFocus = undefined; render(); restoreEditorFocus(returnFocus); });
    return actions;
  };
  const keepFocusAboveActions = (scope: HTMLElement, actions: HTMLElement, alwaysPinned = false) => {
    const view = doc.defaultView;
    const media = view?.matchMedia?.(YOURS_DESKTOP_EDITOR_MEDIA);
    if (!view) return;
    const pinned = () => alwaysPinned || media?.matches === true;
    const trackInput = scope.hasAttribute('data-yours-episode-editor') || scope.hasAttribute('data-yours-asset-edit');
    let settling: number | undefined;
    const reveal = (event: Event) => {
      const control = event.target;
      if (!(control instanceof view.HTMLElement) || actions.hidden || actions.contains(control) || !pinned()) return;
      const adjust = () => {
        if (doc.activeElement !== control || !pinned()) return;
        const rect = control.getBoundingClientRect();
        const top = scrollHost.getBoundingClientRect().top + 8;
        const bottom = actions.getBoundingClientRect().top - 8;
        if (trackInput && rect.top < top && rect.height <= bottom - top) scrollHost.scrollTop += rect.top - top;
        else if (rect.bottom > bottom) scrollHost.scrollTop += rect.bottom - bottom;
      };
      view.requestAnimationFrame(adjust);
      // Mobile focus and End in a multiline field can animate the page after
      // that frame. Recheck once when typing settles, only for the same field.
      if (trackInput) {
        view.clearTimeout(settling);
        settling = view.setTimeout(adjust, 210);
      }
    };
    scope.addEventListener('focusin', reveal);
    if (trackInput) scope.addEventListener('input', reveal);
  };
  const field = (node: HTMLFormElement, key: string) => (node.elements.namedItem(key) as HTMLInputElement | null)?.value ?? '';
  const yes = (node: HTMLFormElement, key: string) => (node.elements.namedItem(key) as HTMLInputElement | null)?.checked === true;
  const personChoices = (): Array<[string, string]> => { const { people, addresses } = peopleChoices(contacts);
    return [['', 'Unknown'], ...[...people, ...addresses].map(({ id, name }) => [id, name] as [string, string])]; };
  /** With more contacts than the lists are made from, a search for the others, right after the list. */
  const someoneElse = (parent: HTMLElement, form: HTMLFormElement, id: string, title: string, chosen: (person: PersonChoice) => void): void => {
    if (contacts.length < CONTACTS_LISTED || !options.searchContacts) return;
    const { picker, release } = mountSomeoneElse(parent, form, { id, label: title, search: options.searchContacts, failed: showError,
      chosen: person => { dirty = true; chosen(person); } });
    referencePickers.push(picker); navigationDisposers.push(release);
  };
  const choosePerson = (input: HTMLSelectElement) => ({ id, name }: PersonChoice): void => {
    if (![...input.options].some(option => option.value === id)) el('option', name, input).value = id;
    input.value = id; input.dispatchEvent(new Event('change', { bubbles: true })); input.focus();
  };
  /** §15.3 — a holder by name: the server's lookup for the open asset, else the loaded contacts, else this page's own lookup. */
  const holderName = (id: string): string => {
    if (snapshot?.holder?.contact_id === id) return snapshot.holder.name ?? 'a contact no longer on file';
    const person = contacts.find(row => (row.contact_id ?? row.email) === id); if (person) return person.name ?? person.email;
    return peopleLookedUp.get(id) ?? (id.includes('@') ? id : peopleLookedUp.has(id) ? 'a contact no longer on file' : 'a contact that could not be looked up');
  };
  const presetForAsset = (asset: Asset): AssetClassPreset => ({ id: newClassId(), name: asset.name,
    version: 1, origin: 'owner', fields: { dates: Object.fromEntries(Object.keys(asset.dates).map(key => [key, null])),
      readings: Object.fromEntries(Object.keys(asset.readings).map(key => [key, null])), observations: Object.fromEntries(Object.keys(asset.observations).map(key => [key, null])), settings: {} },
    rules: structuredClone(asset.rules).map(rule => ({ ...rule, pinned: false })), audience: asset.audience ?? 'owner', retirement: asset.retirement,
    ...(asset.sphere ? { sphere: asset.sphere } : {}) });
  const assetPicker = (parent: HTMLElement, id: string, title: string, value?: string,
    allowed?: Parameters<typeof mountAssetPicker>[1]['allowed'], onChange?: (selection: import('@recued/ui-shared').RefPicker.RefPickerSelection | null) => void) => {
    const picker = mountAssetPicker(parent, { id: `yours-${id}`, label: title, ...(value ? { value } : {}),
      assets: [...(snapshot?.assets ?? []), ...(snapshot?.related_assets ?? [])], classes: snapshot?.classes ?? [],
      read: options.read, ...(allowed ? { allowed } : {}), onInput: () => { typing = true; },
      onChange: selection => { dirty = true; onChange?.(selection); } });
    referencePickers.push(picker); return picker;
  };
  const fileFocus = (id?: string) => ({ asset_id: selected!, scope: JSON.stringify(['asset', selected]),
    key: id ? 'file:' + id : 'asset-files' });
  const fileSaved = (id?: string) => {
    filePage.selected = id; filePage.browsing = false;
    editorReturnFocus = fileFocus(id);
  };
  const renderEditor = () => {
    const value = editor!;
    if (value.type === 'reading_history') {
      const calls = options.readingHistory;
      if (!calls) return;
      const node = form(`Reading history · ${assetObservationFieldName(value.field)}`, async () => {});
      const active = () => !disposed && editor === value && node.isConnected;
      const page = mountReadingHistory({
        ...value, form: node, active, calls, write, change: options.change, renderEvidence, occurrences: snapshot?.occurrences ?? [],
        requests: correctionRequests(value.asset, value.field),
        close: () => {
          if (!active() || busy) return;
          editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
          dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
          void refresh(true).then(() => { if (!disposed && !editor) restoreEditorFocus(target); });
        },
      });
      value.refresh = page.refresh;
      navigationDisposers.push(page.dispose);
      return;
    }
    if (value.type === 'replace_asset') {
      let page: ReturnType<typeof mountReplacementEditor>;
      const node = form('Replace asset', async () => { if (!busy) await page.save(); });
      const close = () => {
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false;
        setError(''); message = ''; render(); restoreEditorFocus(origin);
        void refresh();
      };
      const actions = formActions(node, 'Review replacement', close, null, () => page.pending()
        ? 'Leave without checking? This replacement could still save. Check it on the original asset.'
        : 'Discard your replacement choices?');
      page = mountReplacementEditor({ form: node, actions, asset: value.asset, snapshot: snapshot!,
        requests: replacementsFor(value.asset), read: options.read, review: options.reviewAssetReplacement!,
        change: options.change, write, active: () => !disposed && editor === value && node.isConnected,
        changed: () => { dirty = true; } });
      referencePickers.push(page.picker);
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'service_visit') {
      const node = form(`${value.visit ? 'Correct' : 'Log'} service for ${value.asset.name}`, async () => {
        if (!busy) await service.save();
      });
      const actions = formActions(node, value.visit ? 'Review correction' : 'Save service', undefined, null,
        () => service.pending() ? 'Leave this draft? The server may have saved the visit. Check Activity before logging it again.'
          : 'Discard these unsaved changes?');
      const service = mountServiceEditor(node, actions, value, {
        rpc: options, signal: routeAbort.signal, write, error: showError,
        active: () => !disposed && editor === value, changed: () => { dirty = true; },
        saved(id, corrected) {
          if (assetView !== 'activity') return;
          savedServiceId = id;
          editorReturnFocus = { asset_id: value.asset.id, scope: JSON.stringify(['asset', value.asset.id]),
            key: `${corrected ? 'correct-service' : 'service-visit'}:${id}` };
        },
      });
      return;
    }
    if (value.type === 'service_appointment') {
      const { asset, due } = value;
      const search = options.serviceAppointmentChoices;
      if (!search) return;
      const save = (event: YoursServiceAppointmentRef | null) => change({ action: 'asset.service.appointment.set',
        asset_id: asset.id, rule_id: due.rule_id, expected_revision: due.appointment_revision, event });
      const node = form(due.appointment ? 'Change service appointment' : 'Link a service appointment', async () => {
        const choice = picker.getValue();
        if (!choice || picker.getQuery() !== choice.label) yoursFieldError(input, 'Choose an event from the Calendar results.');
        await save(JSON.parse(choice.id) as YoursServiceAppointmentRef);
      });
      el('p', `${due.title} · ${asset.name} · Due ${yoursCalendarDate(due.due_on)}`, node);
      ensureYoursPickerStyles(doc);
      const config = { pickerId: 'yours-service-appointment', ariaLabel: 'Find a Calendar event',
        placeholder: 'Search Calendar events…', emptyText: 'No matching one-time events.',
        truncatedText: 'More events may match. Try a more specific search.' };
      const caption = el('label', config.ariaLabel, node);
      caption.htmlFor = `${config.pickerId}-input`;
      const host = el('div', undefined, node);
      const initial = value.selection ?? null;
      host.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(initial), config);
      const input = host.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
      input.id = caption.htmlFor;
      input.dataset.yoursFocus = config.pickerId;
      input.maxLength = 256;
      const picker = RefPicker.wireRefPicker(host, { config, initialValue: initial, minChars: 0,
        search: async query => {
          const found = await search(query);
          return { options: found.events.map(event => ({ id: JSON.stringify(event.ref), label: event.title,
            sublabel: `${serviceAppointmentDate(event)} · ${event.calendar_name}` })),
            truncated: found.more, ...(!query.trim() ? { emptyText: 'No upcoming one-time events. Search Calendar for other dates.' } : {}),
            ...(found.unavailable_sources?.length ? { retryableError: 'Some calendars are unavailable. Retry to check them again.' } : {}) };
        },
        onChange: selection => { value.selection = selection; dirty = true; },
      });
      referencePickers.push(picker);
      navigationDisposers.push(keepInlinePickerActionsInPlace(node, host));
      const actions = formActions(node, 'Link appointment');
      if (due.appointment) button(actions, 'Unlink appointment', () => save(null));
      keepFocusAboveActions(node, actions);
      return;
    }
    if (value.type === 'lend' || value.type === 'reservation') {
      let reservation: ReturnType<typeof mountReservationEditor> | undefined;
      let loan: ReturnType<typeof mountLoanEditor> | undefined;
      const title = value.type === 'reservation' ? value.reservation ? 'Change reservation' : 'Reserve equipment' : 'Lend equipment';
      const node = form(title, async () => {
        if (!busy) await (reservation ?? loan)?.save();
      });
      ensureYoursPickerStyles(doc);
      const config = { pickerId: 'yours-borrower', ariaLabel: 'Borrower', placeholder: 'Search contacts by name or email…',
        emptyText: 'No matching contacts.', truncatedText: 'More contacts match. Enter a more specific name or email.' };
      const caption = el('label', 'Borrower', node);
      caption.htmlFor = config.pickerId + '-input';
      const host = el('div', undefined, node);
      const initial = value.type === 'reservation' ? value.borrower ?? null : null;
      host.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(initial), config);
      const input = host.querySelector<HTMLInputElement>('[data-ref-picker-input]')!;
      input.id = caption.htmlFor;
      input.dataset.yoursFocus = config.pickerId;
      const toOption = (contact: ContactRecord) => ({ ...contactRefOption(contact), id: contact.contact_id ?? contact.email });
      const picker = RefPicker.wireRefPicker(host, { config, initialValue: initial, explicitChoice: value.type === 'lend', search: query => {
        if (options.searchContacts) return searchContactReferences(options.searchContacts, query, toOption);
        const term = query.trim().toLowerCase();
        return Promise.resolve(contacts.filter(contact => !contact.merged_into
          && [contact.name, contact.email].some(field => field?.toLowerCase().includes(term))).map(toOption));
      }, onChange: borrower => {
        if (value.type === 'reservation') { value.borrower = borrower; dirty = true; }
        else loan?.choose(borrower);
      } });
      referencePickers.push(picker);
      const cancel = () => {
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false;
        setError(''); message = ''; render(); restoreEditorFocus(origin);
        void refresh();
      };
      if (value.type === 'reservation') {
        const pickup = label(node, 'Pickup date', 'reservation-pickup-on', value.pickupOn, 'date');
        const due = label(node, 'Return date', 'loan-due-on', value.dueOn, 'date');
        const include = !value.reservation && options.reviewKitReservation
          ? checked(node, 'Include kit parts', 'include-kit-parts', false) : undefined;
        const actions = formActions(node, 'Reserve asset', cancel, null, () => reservation?.pending()
          ? 'Leave without checking? This request may already have been saved. Check Lending before booking again.'
          : 'Discard your draft? Any existing reservation will stay as it is.');
        reservation = mountReservationEditor({
          asset: value.asset, reservation: value.reservation, loans: snapshot?.asset_loans, form: node,
          caption, host, picker, input, pickup, due, include, actions, read: options.read,
          reviewKit: options.reviewKitReservation, change: options.change, write,
          active: () => !disposed && editor === value && node.isConnected,
          changed: () => { dirty = true; }, clear: () => { setError(''); message = ''; paintStatus(); },
        });
        value.refresh = reservation.refresh;
        return;
      }
      const due = label(node, 'Due back (optional)', 'loan-due-on', '', 'date');
      const actions = formActions(node, 'Record loan', cancel, null, () => loan?.pending()
        ? 'Leave without checking? This loan could still be recorded. Check it under Lending before starting another.'
        : 'Discard this loan draft?');
      navigationDisposers.push(keepInlinePickerActionsInPlace(node, host));
      loan = mountLoanEditor({ form: node, actions, caption, host, picker, input, due, asset: value.asset,
        loans: snapshot!.asset_loans!, requests: requestsFor(value.asset), read: options.read, change: options.change, write,
        active: () => !disposed && editor === value && node.isConnected, changed: () => { dirty = true; } });
      value.refresh = loan.refresh;
      return;
    }
    // 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — a pause started here: the no until a day the chat records,
    //   on today's record. The day is the first it may come up again, after today and within a year, as the server holds it.
    if (value.type === 'pursuit_pause') {
      const node = form(`Pause ${value.asset.name}`, async () => {
        const reason = why.value.trim();
        await change({ action: 'pursuit.pause', id: value.asset.id, until: until.value, ...(reason ? { reason } : {}) });
      });
      el('p', 'It comes up again on the day you pick. Until then nothing suggests it and the evening does not ask about it. Its History keeps the pause.', node);
      const until = label(node, 'Paused until', 'pause-until', value.until ?? '', 'date');
      until.required = true;
      until.min = shiftAssetDate(value.today, { amount: 1, unit: 'days' });
      until.max = shiftAssetDate(value.today, { amount: 12, unit: 'months' });
      until.addEventListener('input', () => { value.until = until.value; });
      const why = label(node, 'Why (optional)', 'pause-reason', value.reason ?? '');
      why.addEventListener('input', () => { value.reason = why.value; });
      keepFocusAboveActions(node, formActions(node, 'Pause', undefined, null));
      return;
    }
    if (value.type === 'writer_setup') {
      if (!options.writerSetup) { el('p', 'Automatic source setup is unavailable.', content); return; }
      const host = el('section', undefined, content); host.className = 'yours-editor';
      writerSetup = mountAssetWriterSetup(host, value.asset, options.writerSetup, {
        ...(value.field ? { field: value.field } : {}), isCurrent: () => !disposed && editor === value,
        dirty: changed => { dirty = changed; }, busy: changed => { writerBusy = changed; },
        close: () => { if (dirty && doc.defaultView?.confirm && !doc.defaultView.confirm('Discard these unsaved changes?')) return;
          editorIntent++; const target = editorReturnFocus; editor = undefined; dirty = false; editorReturnFocus = undefined; render(); restoreEditorFocus(target); },
      });
      return;
    }
    if (value.type === 'delete' || value.type === 'return' || value.type === 'move' || value.type === 'block' || value.type === 'loan_due' || value.type === 'repair' || value.type === 'pickup') {
      const title = value.type === 'move' ? 'Move reservation' : value.type === 'block' ? 'Block lending dates'
        : value.type === 'delete' ? 'Delete asset'
        : value.type === 'return' ? 'Return equipment'
        : value.type === 'repair' ? value.hold ? 'Return to service' : 'Report damage'
        : value.type === 'pickup' ? value.transfer ? 'Transfer loan' : 'Review pickup' : 'Change return date';
      const node = form(title, async () => { await page.save?.(); });
      const active = () => !disposed && editor === value && node.isConnected;
      const common = {
        form: node, active, rpc: options, write,
        dirty: (changed: boolean) => { if (active()) dirty = changed; },
        close: () => {
          if (!active() || busy) return;
          editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
          dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
          void refresh();
        },
      };
      const page: { refresh(): Promise<void>; dispose(): void; save?(): Promise<void> } = value.type === 'move'
        ? mountAssetReservationMove({ ...value, ...common, requests: moveRequests(value.asset) })
        : value.type === 'block' ? mountBlockEditor({ ...value, ...common, requests: blockRequests(value.asset) })
        : value.type === 'repair' ? mountRepairEditor({ ...value, ...common, requests: repairRequests(value.asset),
          files: snapshot?.asset_repairs?.can_attach_photo ? options.files : undefined })
        : value.type === 'delete' ? mountDeletionEditor({ ...value, ...common, requests: deletions,
          pending: () => {
            editor = undefined; editorReturnFocus = undefined; render();
            const notice = root.querySelector<HTMLElement>('[data-yours-delete-pending]');
            if (notice) { notice.tabIndex = -1; notice.focus(); }
          },
          edit: asset => open({ type: 'asset', asset }),
          kit: id => { if (doc.defaultView) doc.defaultView.location.hash = '#yours/asset/' + encodeURIComponent(id); },
          returnLoan: (asset, plan) => {
            if (!plan.loan) return;
            if ([returnRequests, contentsRequests, repairRequests, transferRequests].some(requests => requests(asset).read())) {
              common.close();
              return;
            }
            open({ type: 'return', asset, outgoing: plan.loan, outgoing_email: plan.loan.email,
              reservation: plan.reservations.find(row => !row.kit) });
          },
          manage: async id => {
            if (!assetOverview && doc.defaultView) {
              doc.defaultView.location.hash = '#yours/asset/' + encodeURIComponent(value.asset.id);
              return;
            }
            editor = undefined; editorReturnFocus = undefined;
            await refresh(true);
            if (!disposed && !editor) focusBooking(id);
          },
        })
        : value.type === 'return' ? mountReturnEditor({ ...value, ...common, requests: returnRequests(value.asset),
          damage: (asset, loan) => open({ type: 'repair', asset, loan }),
          kit: (asset, loan, returning) => open({ type: 'contents', asset, loan, review: returning.contents, returning,
            repairPhotos: snapshot?.asset_repairs?.can_attach_photo ? options.files : undefined }),
          transfer: options.reviewLoanTransfer && ((asset, plan, reservation) => open({ type: 'pickup', asset, reservation,
            transfer: { outgoing: plan.outgoing, outgoing_email: plan.outgoing_email, review: options.reviewLoanTransfer! } })),
        })
        : value.type === 'pickup' ? mountPickupEditor({ ...value, ...common, requests: value.transfer ? transferRequests(value.asset) : pickupRequests(value.asset) })
        : mountReturnDateEditor({ ...value, ...common, requests: dateRequests(value.asset) });
      value.refresh = page.refresh;
      navigationDisposers.push(page.dispose);
      return;
    }
    if (value.type === 'contents') {
      let page: ReturnType<typeof mountAssetContentsCheck>;
      const node = form(value.returning ? 'Return kit' : 'Check contents', async () => { if (!busy) await page.save(); });
      const active = () => !disposed && editor === value && node.isConnected;
      page = mountAssetContentsCheck({ ...value, today: serverDay(), form: node, active, rpc: options, write, requests: contentsRequests(value.asset),
        dirty: changed => { if (active()) dirty = changed; },
        close: () => {
          if (!active() || busy) return;
          editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
          dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
          void refresh();
        } });
      value.refresh = page.refresh;
      navigationDisposers.push(page.dispose);
      return;
    }
    if (value.type === 'evidence') {
      let page: ReturnType<typeof mountAssetEvidenceEditor>;
      const node = form(value.cited ? 'Review document evidence' : 'Add evidence', async () => { if (!busy) await page.save(); });
      const active = () => !disposed && editor === value && node.isConnected;
      const actions = formActions(node, '', () => {
        if (!active() || busy || !page.back()) return;
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
        dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
        void refresh();
      }, null);
      page = mountAssetEvidenceEditor({ ...value, form: node, actions, active, links: filesAvailable ? files : undefined,
        supported: !!snapshot?.evidence_review_available, rpc: options, metadata: refreshFileMetadata,
        requests: evidenceRequests(value.asset), write });
      value.refresh = page.refresh;
      navigationDisposers.push(page.dispose);
      return;
    }
    if (value.type === 'writer') {
      let page: ReturnType<typeof mountAssetWriterEditor>;
      const node = form('Review writer access', async () => { if (!busy) await page.submit(); });
      const active = () => !disposed && editor === value && node.isConnected;
      const close = (reload: boolean) => {
        if (!active() || busy) return;
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
        dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
        if (reload) void refresh();
      };
      const actions = formActions(node, 'Review changes', () => close(page.needsRefresh()), null, () => page.pending()
        ? 'This change may already be saved. Leave without checking?' : 'Discard these unsaved changes?');
      page = mountAssetWriterEditor({ form: node, actions, initial: value, snapshot: snapshot!, requests: writersFor(value.asset),
        read: options.read, change: options.change, write, active, close, dirty: changed => { dirty = changed; } });
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'context') {
      refreshContext = mountAssetContextInspector(content, value.request, {
        read: input => options.context ? options.context(input) : Promise.reject(new Error('Context is unavailable on this server.')),
        isCurrent: () => !disposed && editor === value,
        close: () => { editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined; render(); restoreEditorFocus(target); }, sourceLink,
      }).refresh;
      return;
    }
    if (value.type === 'attribute_reading') {
      const { asset, attribute } = value; const text = asset.attributes[attribute];
      if (typeof text !== 'string' || attribute === ASSET_DOCUMENT_DETAILS_ATTRIBUTE) throw new Error('Choose a saved text attribute');
      let page: ReturnType<typeof mountAttributeReading>;
      const node = form('Record as a reading', async () => { if (!busy) await page.submit(); });
      const active = () => !disposed && editor === value && node.isConnected;
      const actions = formActions(node, 'Review reading', () => {
        if (!active() || busy) return;
        const close = page.back();
        if (!close) return;
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
        dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
        if (close.refresh) void refresh();
      }, null);
      page = mountAttributeReading({ form: node, actions, asset, attribute, text, active, requests: readingRequests(asset),
        read: options.read, change: options.change, write, dirty: changed => { dirty = changed; },
        restart: current => open({ type: 'attribute_reading', asset: current, attribute }),
        update: (current, field) => open({ type: 'reading', asset: current, field }), measurements: !!options.bodyMeasure });
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'fact') {
      let page: ReturnType<typeof mountAssetTextFactEditor>;
      const node = form(value.field ? 'Edit fact' : 'Add fact', async () => { if (!busy) await page.save(); });
      const active = () => !disposed && editor === value && node.isConnected;
      const close = (reload: boolean) => {
        if (!active() || busy) return;
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined;
        dirty = false; message = ''; setError(''); render(); restoreEditorFocus(target);
        if (reload) void refresh();
      };
      const actions = formActions(node, 'Save fact', () => close(page.pending()), 'save', () => page.pending()
        ? 'This fact may already be saved. Leave without checking?' : 'Discard these unsaved changes?');
      page = mountAssetTextFactEditor({ form: node, actions, asset: value.asset, group: value.group, field: value.field,
        review: options.reviewAssetEdit, read: options.read, change: options.change, write, active, close,
        requests: factsForAsset(value.asset), label: setButtonLabel, changed: () => { dirty = true; },
        target: path => { factTarget = path; },
        date: (asset, field, draft) => open({ type: 'date', asset, field, draft }) });
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'apple_health_body') {
      // D-339 slice 24 — several Bodies: the owner picks whose iPhone this is; the form opens on that Body's page.
      const node = form('Connect Apple Health', async picked => {
        const chosen = (picked.elements.namedItem('apple-health-body') as RadioNodeList | null)?.value;
        const body = value.bodies.find(row => row.id === chosen) ?? value.bodies[0]!;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false;
        if (doc.defaultView) doc.defaultView.location.hash = serializeShellRoute('yours', 'asset', body.id, 'setup', APPLE_HEALTH_PACK);
      });
      node.dataset.yoursAppleHealthBody = '';
      el('p', 'Which Body’s iPhone will send its readings? Each phone sends its own Body’s readings, and they can share one webhook.', node).className = 'yours-muted';
      const choices = el('fieldset', undefined, node); el('legend', 'The Body', choices);
      value.bodies.forEach((body, at) => {
        const host = el('label', undefined, choices); host.className = 'yours-radio';
        const input = el('input', undefined, host); input.type = 'radio'; input.name = 'apple-health-body'; input.value = body.id; input.checked = at === 0;
        input.dataset.yoursFocus = `apple-health-body-${body.id}`; el('span', body.name, host);
      });
      formActions(node, 'Continue', undefined, null); return;
    }
    if (value.type === 'apple_health') {
      // D-339 slice 21 — Connect Apple Health in three steps: the webhook, made here; the pack, installed through its
      // own review; and the Shortcut, each value it needs ready to copy. The token shows until this form closes.
      const { asset, state, token } = value; const webhook = state.webhook; const ready = webhook?.open === true && !webhook.moved;
      const node = form('Connect Apple Health', async () => {
        if (!ready) { await prepareAppleHealth(value); return; }
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined; dirty = false; render(); restoreEditorFocus(target);
      });
      node.dataset.yoursAppleHealth = !webhook ? 'none' : !webhook.keyed ? 'unkeyed' : ready ? 'open' : 'closed';
      if (value.returnToChat) { const back = link(node, 'Back to chat', serializeChatAnswerAddress(value.returnToChat)); back.dataset.yoursBackToChat = ''; }
      el('p', 'Each morning, a Shortcut on your iPhone sends Health’s readings to this Body. Three steps set it up.', node).className = 'yours-muted';
      const steps = el('ol', undefined, node); steps.className = 'yours-guide-steps';
      const first = el('li', undefined, steps); el('h3', 'A webhook for your phone', first);
      const name = `“${APPLE_HEALTH_WEBHOOK_NAME}”`;
      el('p', !webhook ? `Recued makes one, ${name}, with a token that only your Shortcut will know.`
        : !webhook.keyed ? `${name} has no token yet. Finish it to make one.`
          : webhook.moved ? 'Your server has a new address in your network, so your phone’s posts no longer reach it. Put the new address, in step 3, into the Shortcut.'
          : ready ? `${name} lets messages in. ${webhook.last_post_at === null ? 'No post has come yet.' : `The last post came ${yoursDateTime(webhook.last_post_at)}.`}`
            : `${name} can’t let messages in yet:`, first);
      if (webhook && webhook.keyed && !ready && !webhook.moved) {
        const why = el('ul', undefined, first); why.dataset.yoursAppleHealthBlockers = '';
        for (const blocker of webhook.blockers) el('li', webhookBlockerWords[blocker] ?? blocker, why);
        if (!webhook.blockers.length) el('li', 'Choose Let messages in.', why);
      }
      if (token) {
        const kept = el('div', undefined, first); kept.dataset.yoursAppleHealthToken = '';
        el('p', 'Its token. Copy it into the Shortcut now: once this form closes, it can’t be shown again. It stays hidden on screen unless you show it.', kept);
        const line = el('div', undefined, kept); line.className = 'yours-guide-value';
        const shown = value.tokenShown === true;
        el('code', secretText(token, shown), line).setAttribute(SECRET_STATE_ATTR, secretState(shown));
        button(line, secretToggleLabel(shown, 'the token'), origin => { value.tokenShown = !shown; render(); restoreEditorFocus(origin); }, 'apple-health-show-token');
        button(line, 'Copy the token', () => copyValue(token, shown ? undefined
          : 'It couldn’t be copied here. Show the token, then select it and copy it yourself.'), 'apple-health-copy-token');
      }
      const second = el('li', undefined, steps); el('h3', 'Body signals from Apple Health', second);
      if (state.installed) el('p', 'Installed.', second);
      else if (!webhook?.keyed) el('p', 'Its install needs the webhook, so make that first.', second);
      else {
        el('p', `Install it. If its install asks which webhook to use, choose ${name}.`, second);
        link(second, 'Install Body signals from Apple Health', `#packs/${encodeURIComponent(APPLE_HEALTH_PACK)}`).dataset.yoursAppleHealthInstall = '';
      }
      const third = el('li', undefined, steps); el('h3', 'The Shortcut', third);
      el('p', 'It posts to the address, with the header and the token. Its dictionary holds body_id, day, metrics and sent_at. Section 4 of the Body signals guide shows each action.', third);
      const values = el('dl', undefined, third); values.className = 'yours-facts';
      const valueRow = (title: string, text: string | null, key: string, missing: string) => {
        const row = el('div', undefined, values); row.className = 'yours-fact'; row.dataset.yoursAppleHealthValue = key;
        el('dt', title, row); const detail = el('dd', undefined, row); detail.className = 'yours-guide-value';
        if (text === null) { detail.textContent = missing; return detail; }
        el('code', text, detail); button(detail, 'Copy', () => copyValue(text), `apple-health-copy-${key}`).setAttribute('aria-label', `Copy the ${title}`);
        return detail;
      };
      const address = valueRow('Address', webhook?.address ?? null, 'address', !webhook ? 'Made with the webhook.' : webhookBlockerWords.public_url_unavailable);
      if (webhook?.address && webhook.reach !== 'anywhere') {
        // D-201 Slice 10CC — an address in the owner's own network, and what that means for a phone.
        const where = el('small', webhook.reach === 'home_container'
          ? 'Your server runs in a container and cannot see its computer’s own address: put that computer’s address in place of 127.0.0.1. It works while your iPhone is on your home network.'
          : 'This works while your iPhone is on your home network, so let the Shortcut run when you are at home, such as in the morning.', address);
        where.dataset.yoursAppleHealthReach = webhook.reach;
        el('small', 'The readings are not encrypted on their way inside your network. Connections → Webhooks shows the other addresses this webhook can have, such as one that works from anywhere.', address);
      }
      valueRow('Header name', APPLE_HEALTH_HEADER, 'header', '');
      valueRow('Token', null, 'token', token ? 'The one in step 1.' : webhook?.keyed ? 'The one you copied when the webhook was made. Lost it? Give this webhook new keys in Connections → Webhooks.' : 'Made with the webhook.');
      valueRow('body_id', asset.id, 'body_id', '');
      const actions = formActions(node, ready ? 'Done' : !webhook ? 'Make the webhook' : !webhook.keyed ? 'Finish the webhook' : webhook.moved ? 'The Shortcut has the new address' : 'Let messages in', undefined, null);
      keepFocusAboveActions(steps, actions);
      return;
    }
    if (value.type === 'ask_numbers') {
      // D-339 slices 11 and 13 (§5.6) — the owner chooses what for, what about the person, which readings
      // and days, and which model, and sees the message word for word, changing it as they like. Send is
      // the approval: it is kept on the Body (what kinds of thing went, and to which model), and the
      // message goes to the Body's own conversation as the owner's own words, never as an attachment, so
      // nothing asks to read the numbers again.
      const asset = value.asset; const sources = value.sources;
      const trends = snapshot?.reading_trends?.asset_id === asset.id ? snapshot.reading_trends.readings : [];
      let kept = readAssetChatConversation(asset.settings[ASSET_CHAT_CONVERSATION]);
      const browserDay = (at: number) => { const d = new Date(at); return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      const today = browserDay(Date.now());
      const holder = asset.holder_contact ? contacts.find(row => (row.contact_id ?? row.email) === asset.holder_contact) : undefined;
      const birthOnBody = typeof asset.dates.birth_date === 'string' ? asset.dates.birth_date : '';
      const heightOnBody = asset.readings.height ?? null;
      const weightOnBody = asset.readings.weight ?? null;
      const genderOnBody = typeof asset.attributes.gender === 'string' ? asset.attributes.gender : '';
      // The weight's own day: the Body signals row its writer cites, else the day it was observed.
      const weightDay = weightOnBody ? weightOnBody.evidence.map(row => bodySignalsRow(row)?.day).find((day): day is string => day !== undefined)
        ?? browserDay(weightOnBody.as_of) : undefined;
      const lastSource = kept?.sent[0]?.source;
      // D-339 slice 14 — what has probably changed since it was measured starts unticked, with why.
      const staleness = snapshot?.reading_staleness?.asset_id === asset.id ? snapshot.reading_staleness.readings : [];
      const staleOf = (field: string) => staleness.find(row => row.field === field);
      const dayOf = (reading: AssetReading) => reading.evidence.map(row => bodySignalsRow(row)?.day).find((day): day is string => day !== undefined)
        ?? browserDay(reading.as_of);
      const measures = BODY_MEASURE_FIELDS.filter(field => asset.readings[field]);
      // D-339 slice 15 — the Body's goals, ticked to start: the request is read against them.
      const goals = (snapshot?.goal_progress ?? []).filter(row => row.goal.asset_id === asset.id);
      // D-339 slice 16 — the Body's own ranges, ticked unless one was set long enough ago to need checking.
      const ranges = Object.entries(readBodyRanges(asset.settings)).map(([reading, range]) => ({ reading, ...range!, due: rangeDue(range!, today) }));
      // The Body's own birth date, else its holder's from their contact, when it has a year.
      const birthHeld = birthOnBody || (holder?.birthday && isAssetDate(holder.birthday) ? holder.birthday : '');
      // D-339 slice 18 — the owner: "offers only weight visible when its value is old (other fields such as bday &
      // height & gender only when the data does not exist) because those numbers matter for model to make
      // judgement". A box only for what the Body lacks, or for a weight that has probably changed; what it holds
      // shows as it is, ticked to go, and is changed on the Body's page.
      const asks = { birth: birthHeld === '' || ageOn(birthHeld, today) === undefined, height: heightOnBody?.unit !== 'cm',
        weight: !weightOnBody || staleOf('weight') !== undefined, gender: genderOnBody === '' };
      // A typed weight or height reaches the Body through its summary: with none enrolled (a Body not yet set
      // up), it goes in the message and is saved in Records, and the Body shows it once the summary is set up.
      const summaryKeeps = (snapshot?.observation_bindings ?? []).some(binding => binding.enabled && binding.available !== false
        && binding.asset_id === asset.id && binding.fields.includes('readings.weight'));
      const state = value.state ??= {
        // With no readings yet, the basics about the person answer a diet best (slice 18).
        request: trends.length > 0 ? 'explain' : 'diet', other: '',
        birth: birthHeld,
        height: heightOnBody?.unit === 'cm' ? String(heightOnBody.value) : '', weight: '', gender: genderOnBody,
        include: bodyNumbersDefaults(staleness, ranges),
        fields: trends.map(trend => trend.field), days: 7, lenses: true, message: '', edited: false,
        source: lastSource !== undefined && sources.some(source => source.id === lastSource) ? lastSource : sources[0]?.id,
        conversation: 'body',
      };
      let typed = false;
      /** A typed number, when it is one inside `low`–`high`. */
      const within = (text: string, low: number, high: number): number | undefined => {
        const number = Number(text.trim().replace(',', '.'));
        return text.trim() !== '' && Number.isFinite(number) && number >= low && number <= high ? number : undefined;
      };
      const aboutNow = (): BodyNumbersAbout => {
        const age = state.birth ? ageOn(state.birth, today) : undefined;
        const height = within(state.height, 30, 260);
        const typedWeight = within(state.weight, 2, 500);
        // D-339 slice 18 — a weight typed today is the latest one, whatever the Body holds.
        const weight = typedWeight !== undefined ? { value: typedWeight, unit: 'kg', day: today }
          : weightOnBody ? { value: weightOnBody.value, unit: weightOnBody.unit, ...(weightDay ? { day: weightDay } : {}), ...(staleOf('weight') ? { stale: {} } : {}) }
          : undefined;
        const bmi = bodyMassIndex(height === undefined ? null : { value: height, unit: 'cm' }, weight ?? null);
        // A height kept on the Body says its day when it has probably changed (a child's); a typed one is new.
        const heightStale = staleOf('height') && heightOnBody && heightOnBody.value === height ? { day: dayOf(heightOnBody), stale: {} } : {};
        const measured = measures.filter(field => state.include[field]).map(field => {
          const reading = asset.readings[field]!; const stale = staleOf(field);
          return { field, value: reading.value, unit: reading.unit, day: dayOf(reading),
            ...(stale ? { stale: stale.weight_then ? { weight_then: stale.weight_then } : {} } : {}) };
        });
        return {
          ...(state.include.age && age !== undefined ? { age } : {}),
          ...(state.include.height && height !== undefined ? { height: { value: height, unit: 'cm', ...heightStale } } : {}),
          ...(state.include.weight && weight ? { weight } : {}),
          ...(state.include.bmi && bmi !== undefined ? { bmi } : {}),
          ...(state.include.gender && state.gender.trim() ? { gender: state.gender.trim() } : {}),
          ...(measured.length > 0 ? { measures: measured } : {}),
          ...(state.include.goals && goals.length > 0 ? { goals: goals.map(row => ({ reading: row.goal.reading, target: row.goal.target, unit: row.goal.unit,
            ...(row.target_on ? { target_on: row.target_on } : {}) })) } : {}),
          ...(state.include.ranges && ranges.length > 0 ? { ranges } : {}),
        };
      };
      /** What about the person went, by name, for the record. */
      const aboutList = (about: BodyNumbersAbout): BodyChatAbout[] => [
        ...(about.age !== undefined ? ['age' as const] : []), ...(about.height ? ['height' as const] : []), ...(about.weight ? ['weight' as const] : []),
        ...(about.bmi !== undefined ? ['bmi' as const] : []), ...(about.gender ? ['gender' as const] : []),
        ...(about.measures ?? []).map(measure => measure.field as BodyChatAbout), ...(about.goals?.length ? ['goals' as const] : []),
        ...(about.ranges?.length ? ['ranges' as const] : [])];
      const generate = () => bodyNumbersText(asset.name, trends, { fields: state.fields, days: state.days, lenses: state.lenses,
        about: aboutNow(), request: { kind: state.request, text: state.other } }, Date.now()) ?? '';
      if (!state.edited) state.message = generate();

      const node = form(`Ask with the numbers · ${asset.name}`, async () => {
        const bodyChat = options.bodyChat;
        const text = state.message.trim();
        const source = sources.find(row => row.id === state.source);
        if (busy || !bodyChat) return;
        if (!text) { setError('The message is empty.'); paintStatus(); return; }
        if (!source) { setError('Choose a model.'); paintStatus(); return; }
        const controls = [...node.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>('input,select,textarea,button')]
          .filter(control => control !== submit && !control.disabled);
        busy = true; setError('');
        submit.focus({ preventScroll: true });
        for (const control of controls) control.disabled = true;
        submit.setAttribute('aria-disabled', 'true'); submit.setAttribute('aria-busy', 'true');
        setButtonLabel(submit, 'Sending…'); paintStatus();
        try {
          const conversation = await bodyChat.open({ ...(state.conversation === 'body' && kept ? { session_id: kept.session_id } : {}), title: asset.name, source });
          const about = aboutNow();
          const entry: BodyChatSent = { at: Date.now(), request: state.request, days: state.days,
            readings: trends.filter(trend => state.fields.includes(trend.field)).map(trend => trend.field),
            about: aboutList(about), source: source.id, source_label: source.label };
          const sent = [entry, ...(kept?.sent ?? [])].slice(0, BODY_CHAT_SENT_KEPT);
          const patch: AssetPatch = { settings: { [ASSET_CHAT_CONVERSATION]: { session_id: conversation.session_id, sent } } };
          // D-339 slice 18 — a weight or height typed here is a measurement, a row in Records from `typed`, which
          // the summary shows until a reading from a newer day comes. As the Body's own reading it would outrank
          // every later one until the owner allowed automatic updates on it (slice 13 kept it so).
          const height = within(state.height, 30, 260);
          const typedWeight = within(state.weight, 2, 500);
          const measured: BodyMeasureArgs = { asset_id: asset.id, ...(typedWeight !== undefined ? { weight: typedWeight } : {}),
            ...(height !== undefined && !(heightOnBody?.unit === 'cm' && heightOnBody.value === height) ? { height } : {}) };
          if (options.bodyMeasure && (measured.weight !== undefined || measured.height !== undefined)) await options.bodyMeasure.record(measured);
          // The birth date and gender stay on the Body for next time: no source sends them.
          if (state.birth && state.birth !== birthOnBody && ageOn(state.birth, today) !== undefined) patch.dates = { birth_date: state.birth };
          if (state.gender.trim() && state.gender.trim() !== genderOnBody) patch.attributes = { gender: state.gender.trim() };
          // The approval is kept before the send: what the owner said yes to, whatever the send does next.
          const recorded = await options.change({ action: 'asset.update', id: asset.id, patch });
          if (recorded.failed?.length) throw new Error(recorded.failed.map(item => item.reason).join(' '));
          if (kept?.session_id !== conversation.session_id && keptConversation?.nextElementSibling) {
            keptConversation.nextElementSibling.textContent = keptTitle;
          }
          kept = { session_id: conversation.session_id, sent };
          // Once recorded, a newly chosen conversation is also the retry's destination.
          state.conversation = 'body';
          await bodyChat.send({ session_id: conversation.session_id, text, source });
          // Done before Chat opens: the shell asks before leaving a page with work still going.
          editorIntent++; editor = undefined; dirty = false; editorReturnFocus = undefined; busy = false;
          bodyChat.openChat(conversation.session_id);
        } finally {
          busy = false;
          if (!disposed && submit.isConnected) {
            for (const control of controls) control.disabled = false;
            submit.removeAttribute('aria-disabled'); submit.removeAttribute('aria-busy');
            setButtonLabel(submit, 'Send'); updateDestination(); paintStatus();
          }
        }
      });
      node.dataset.yoursAskNumbers = '';
      el('p', 'Choose what goes to Chat, and to which model. You see the message here, word for word, and can change it before you send it.', node);
      const radio = (parent: HTMLElement, name: string, id: string, title: string, on: boolean, chosen: () => void): HTMLInputElement => {
        const host = el('label', undefined, parent); host.className = 'yours-radio';
        const input = el('input', undefined, host); input.type = 'radio'; input.name = name; input.value = id; input.checked = on;
        input.dataset.yoursFocus = `${name}-${id}`; el('span', title, host);
        input.addEventListener('change', () => { if (input.checked) chosen(); });
        return input;
      };
      const typedInto = (input: HTMLInputElement, keep: (text: string) => void) =>
        input.addEventListener('input', () => { keep(input.value); typed = true; update(); });

      const choices = el('div', undefined, node); choices.className = 'yours-numbers-choices';
      const requestBox = el('fieldset', undefined, choices); requestBox.className = 'yours-numbers-request'; el('legend', 'What for', requestBox);
      for (const kind of ['explain', 'diet', 'workout', 'other'] as const) {
        radio(requestBox, 'numbers-request', kind, BODY_REQUEST_LABELS[kind], state.request === kind, () => { state.request = kind; update(); });
      }
      const other = label(requestBox, 'What you ask', 'numbers-request-other', state.other);
      typedInto(other, text => { state.other = text; });

      const aboutBox = el('fieldset', undefined, choices); el('legend', 'About the person', aboutBox);
      el('p', [asks.birth || asks.height || asks.weight || asks.gender
        ? summaryKeeps ? 'What you enter is kept for next time: a weight or height as typed by you, until a reading from a newer day comes, and a birth date or gender on the Body.'
          : 'A birth date or gender you enter is kept on the Body. A weight or height is saved in Records as typed by you, and shows on the Body once its summary is set up.' : '',
      !asks.birth || !asks.height || weightOnBody || !asks.gender ? 'To change what the Body holds, change it on its page.' : '',
      'The age goes, never the birth date.'].filter(Boolean).join(' '), aboutBox).className = 'yours-muted';
      const include = (key: BodyChatAbout): HTMLInputElement => {
        const box = checked(aboutBox, `Include the ${BODY_ABOUT_LABELS[key]}`, `numbers-about-${key}`, state.include[key]);
        box.addEventListener('change', () => { state.include[key] = box.checked; update(); });
        return box;
      };
      include('age');
      if (asks.birth) {
        const birth = label(aboutBox, 'Birth date', 'numbers-birth', state.birth, 'date'); birth.max = today;
        typedInto(birth, text => { state.birth = text; });
      }
      const ageLine = el('small', '', aboutBox); ageLine.dataset.yoursNumbersAge = '';
      include('height');
      if (asks.height || !heightOnBody) {
        const height = label(aboutBox, 'Height (cm)', 'numbers-height', state.height, 'number');
        height.min = '30'; height.max = '260'; height.step = '0.1'; height.inputMode = 'decimal';
        typedInto(height, text => { state.height = text; });
      } else {
        el('p', `${readingValueWords(heightOnBody.value, heightOnBody.unit)} · ${readingDayDate(dayOf(heightOnBody), new Date())}`, aboutBox)
          .dataset.yoursNumbersHeight = '';
        const heightStale = staleOf('height');
        if (heightStale) el('small', `${staleWords(heightStale, new Date())} It starts unticked.`, aboutBox).dataset.yoursNumbersStale = 'height';
      }
      const weightBox = include('weight');
      let bmiBox: HTMLInputElement | undefined;
      let weightStaleNote: HTMLElement | undefined;
      if (weightOnBody) {
        el('p', `${readingValueWords(weightOnBody.value, weightOnBody.unit)}${weightDay ? ` · ${readingDayDate(weightDay, new Date())}` : ''}`, aboutBox)
          .dataset.yoursNumbersWeight = '';
        const weightStale = staleOf('weight');
        if (weightStale) {
          weightStaleNote = el('small', `${staleWords(weightStale, new Date())} It starts unticked.`, aboutBox); weightStaleNote.dataset.yoursNumbersStale = 'weight';
          weightStaleNote.hidden = within(state.weight, 2, 500) !== undefined;
        }
      }
      // D-339 slice 18 — asked for when the Body has none, or one that has probably changed: a weight typed today
      // is the latest, and is saved as typed by you.
      if (asks.weight) {
        const weight = label(aboutBox, 'Weight today (kg)', 'numbers-weight', state.weight, 'number');
        weight.min = '2'; weight.max = '500'; weight.step = '0.1'; weight.inputMode = 'decimal';
        let weightTypedFresh = within(state.weight, 2, 500) !== undefined;
        typedInto(weight, text => {
          state.weight = text;
          // The first weight typed is today's: one that had probably changed no longer holds the weight and the BMI back.
          if (weightTypedFresh || within(text, 2, 500) === undefined) return;
          weightTypedFresh = true;
          if (weightStaleNote) weightStaleNote.hidden = true;
          if (!staleOf('weight')) return;
          state.include.weight = true; weightBox.checked = true;
          state.include.bmi = true; if (bmiBox) bmiBox.checked = true;
        });
      }
      bmiBox = include('bmi');
      const bmiLine = el('small', '', aboutBox); bmiLine.dataset.yoursNumbersBmi = '';
      include('gender');
      if (asks.gender) {
        const gender = label(aboutBox, 'Gender', 'numbers-gender', state.gender);
        typedInto(gender, text => { state.gender = text; });
      } else el('p', genderOnBody, aboutBox).dataset.yoursNumbersGender = '';
      for (const field of measures) {
        include(field);
        const reading = asset.readings[field]!;
        el('p', `${readingValueWords(reading.value, reading.unit)} · ${readingDayDate(dayOf(reading), new Date())}`, aboutBox).dataset.yoursNumbersMeasure = field;
        const stale = staleOf(field);
        if (stale) el('small', `${staleWords(stale, new Date())} It starts unticked.`, aboutBox).dataset.yoursNumbersStale = field;
      }
      if (goals.length > 0) {
        include('goals');
        for (const row of goals) {
          const words = goalAskWords(row.goal, row.target_on, new Date());
          el('p', words.charAt(0).toUpperCase() + words.slice(1), aboutBox).dataset.yoursNumbersGoal = row.goal.reading;
        }
      }
      if (ranges.length > 0) {
        include('ranges');
        for (const range of ranges) {
          const words = rangeAskWords(range.reading, { ...range, due: false }, new Date());
          el('p', words.charAt(0).toUpperCase() + words.slice(1), aboutBox).dataset.yoursNumbersRange = range.reading;
          if (range.due) el('small', `Set on ${readingDayDate(range.set_on, new Date())}, over 6 months ago. It starts unticked.`, aboutBox).dataset.yoursNumbersRangeDue = range.reading;
        }
      }

      const readingsBox = el('fieldset', undefined, choices); el('legend', 'Readings', readingsBox);
      if (trends.length === 0) el('p', 'No readings yet. The message goes with what you enter about the person.', readingsBox).dataset.yoursNumbersNoReadings = '';
      for (const trend of trends) {
        const box = checked(readingsBox, assetObservationFieldName(trend.field), `numbers-reading-${trend.field}`, state.fields.includes(trend.field));
        box.dataset.yoursNumbersField = trend.field;
        box.addEventListener('change', () => {
          state.fields = trends.map(row => row.field).filter(field => (field === trend.field ? box.checked : state.fields.includes(field))); update();
        });
      }
      const days = select(choices, 'Days', 'numbers-days', BODY_NUMBERS_DAYS.map(count => [String(count), `The last ${String(count)} days`] as [string, string]), String(state.days));
      days.addEventListener('change', () => { state.days = Number(days.value) as BodyNumbersDays; update(); });
      const lenses = checked(choices, 'The usual range and the trend', 'numbers-lenses', state.lenses);
      lenses.addEventListener('change', () => { state.lenses = lenses.checked; update(); });
      // No readings, so no days to choose and no lenses to add.
      if (trends.length === 0) for (const control of [days, lenses]) { const host = control.closest('label'); if (host) host.hidden = true; }

      const review = el('div', undefined, node); review.className = 'yours-numbers-review';
      el('h3', 'The message', review);
      const message = el('textarea', undefined, review); message.name = 'numbers-message'; message.className = 'yours-numbers-message';
      message.dataset.yoursNumbersMessage = ''; message.rows = 14; message.setAttribute('aria-label', 'The message'); message.value = state.message;
      message.addEventListener('input', () => { state.message = message.value; state.edited = true; typed = true; update(); });
      const messageNote = el('div', undefined, review); messageNote.className = 'yours-numbers-message-note';
      const rewrites = el('small', '', messageNote); rewrites.dataset.yoursNumbersRewrites = '';
      const startOver = button(messageNote, 'Start over from the choices', () => {
        state.edited = false; state.message = generate(); message.value = state.message; update(); message.focus();
      }, 'numbers-start-over');

      const destination = el('div', undefined, review); destination.className = 'yours-numbers-destination';
      const sourceBox = el('fieldset', undefined, destination); el('legend', 'Model', sourceBox);
      if (sources.length === 0) el('p', 'Chat has no AI model set up yet. Set one up in Settings ▸ AI models, then come back.', sourceBox).dataset.yoursNumbersNoModel = '';
      for (const source of sources) radio(sourceBox, 'numbers-source', source.id, source.label, state.source === source.id, () => { state.source = source.id; update(); });

      const conversationBox = el('fieldset', undefined, destination); el('legend', 'Conversation', conversationBox);
      const keptTitle = 'The one kept for this Body';
      let keptConversation: HTMLInputElement | undefined;
      let conversationNote: HTMLElement | undefined;
      if (kept) {
        const last = kept.sent[0] ? ` · last ${new Date(kept.sent[0].at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '';
        keptConversation = radio(conversationBox, 'numbers-conversation', 'body', keptTitle + last, state.conversation === 'body', () => { state.conversation = 'body'; update(); });
        radio(conversationBox, 'numbers-conversation', 'new', 'A new one, kept for it from now on', state.conversation === 'new', () => { state.conversation = 'new'; update(); });
      } else {
        conversationNote = el('p', '', conversationBox); conversationNote.className = 'yours-muted';
      }

      const footer = el('div', undefined, node); footer.className = 'yours-numbers-footer';
      const goes = el('p', '', footer); goes.className = 'yours-muted'; goes.dataset.yoursNumbersGoes = '';
      formActions(footer, 'Send', undefined, null);
      const submit = node.querySelector<HTMLButtonElement>('button[type=submit]')!;
      if (kept && kept.sent.length > 0) {
        const before = el('section', undefined, node); before.dataset.yoursNumbersSent = '';
        el('h3', 'Sent before', before);
        const list = el('ul', undefined, before);
        for (const row of kept.sent.slice(0, 3)) {
          el('li', [new Date(row.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), BODY_REQUEST_LABELS[row.request],
            `${String(row.days)} days`, `${String(row.readings.length)} reading${row.readings.length === 1 ? '' : 's'}`,
            ...(row.about.length > 0 ? [row.about.map(item => BODY_ABOUT_LABELS[item]).join(', ')] : []), row.source_label].join(' · '), list);
        }
      }
      const updateDestination = () => {
        const source = sources.find(row => row.id === state.source);
        if (keptConversation) keptConversation.checked = state.conversation === 'body';
        if (conversationNote) conversationNote.textContent = kept ? 'Recued keeps this conversation for the Body.' : 'Recued keeps one conversation for this Body. This starts it.';
        goes.textContent = source
          ? `Nothing is sent until you press Send. It goes to ${source.label}, in ${state.conversation === 'new' || !kept ? 'a new conversation kept for this Body' : 'the conversation kept for this Body'}.`
          : 'Nothing is sent until you press Send.';
        submit.disabled = busy || !source || state.message.trim() === '';
      };
      const update = () => {
        if (!state.edited) { state.message = generate(); if (message.value !== state.message) message.value = state.message; }
        // The owner's own words are asked for only when they chose to ask something else.
        other.disabled = state.request !== 'other';
        if (other.parentElement) other.parentElement.hidden = state.request !== 'other';
        const age = state.birth ? ageOn(state.birth, today) : undefined;
        ageLine.textContent = state.birth === '' ? 'No birth date: the age stays out.' : age === undefined ? 'That date is not a birth date.' : `${String(age)} years old`;
        const typedWeight = within(state.weight, 2, 500);
        const bmi = aboutNow().bmi ?? bodyMassIndex(within(state.height, 30, 260) === undefined ? null : { value: within(state.height, 30, 260)!, unit: 'cm' },
          typedWeight !== undefined ? { value: typedWeight, unit: 'kg' } : weightOnBody ?? null);
        bmiLine.textContent = bmi === undefined ? 'BMI needs a height and a weight.' : `BMI ${trendNumber(bmi)}, worked out from the height and weight`;
        rewrites.textContent = state.edited ? 'Changing a choice keeps your edits.' : 'Choices update the message.';
        startOver.hidden = !state.edited;
        updateDestination();
        // What the owner typed is work to keep; a choice is not.
        dirty = typed;
      };
      update();
      return;
    }
    if (value.type === 'parent') {
      const { asset } = value;
      let page: ReturnType<typeof mountParentEditor>;
      const node = form(asset.belongs_to ? 'Change parent' : 'Choose parent', async () => { if (!busy) await page.save(); });
      const close = () => {
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false;
        setError(''); message = ''; render(); restoreEditorFocus(origin);
        if (page.needsRefresh()) void refresh();
      };
      const actions = formActions(node, 'Save parent', close, null, () => page.pending()
        ? 'Leave without checking? This change may still save. Check the parent before moving this asset again.'
        : 'Discard this parent change?');
      page = mountParentEditor({ form: node, actions, asset, snapshot: snapshot!, read: options.read, review: options.reviewAssetEdit,
        change: options.change, write, close, active: () => !disposed && editor === value && node.isConnected,
        changed: flag => { dirty = flag; }, clear: () => { setError(''); message = ''; paintStatus(); } });
      referencePickers.push(page.picker);
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'same_thing') {
      let page: ReturnType<typeof mountAssetLinkEditor>;
      const node = form('Link records', async () => { if (!busy) await page.save(); });
      const close = () => {
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false;
        setError(''); message = ''; render(); restoreEditorFocus(origin);
        void refresh();
      };
      const actions = formActions(node, 'Review link', close, null, () => page.pending()
        ? 'Leave without checking? The change could still save. Check it on the original asset.'
        : 'Discard this choice?');
      page = mountAssetLinkEditor({ form: node, actions, asset: value.asset, ...(value.remove ? { remove: value.remove } : {}),
        snapshot: snapshot!, requests: linksFor(value.asset), read: options.read, change: options.change, write,
        active: () => !disposed && editor === value && node.isConnected, changed: () => { dirty = true; } });
      if (page.picker) referencePickers.push(page.picker);
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'document') {
      const node = form(value.remove ? 'Remove attachment?' : 'Document details', async () => { if (!busy) await save(); });
      node.addEventListener('input', () => { dirty = true; });
      const actions = formActions(node, value.remove ? 'Remove from asset' : 'Save details', undefined, null);
      const save = mountDocumentEditor(node, actions, value, {
        rpc: options, write, active: () => !disposed && editor === value, done: fileSaved,
      });
      return;
    }
    if (value.type === 'learning') {
      const proposal = value.proposal;
      const relation = proposal.payload.relation as { target_class?: string; sphere?: string } | undefined;
      const node = form(`Edit ${proposal.title}`, async node => {
        const payload = proposal.kind === 'ranking' ? { ...proposal.payload, ranking_factor: Number(field(node, 'factor')) }
          : { ...proposal.payload, relation: { ...relation, target_class: field(node, 'class'), sphere: field(node, 'sphere') || undefined } };
        await change({ action: 'proposal.edit', id: proposal.id, payload });
      });
      el('p', proposal.explanation, node);
      if (proposal.kind === 'ranking') {
        const input = label(node, 'Ranking factor (0.5 to 1.5)', 'factor', String(proposal.payload.ranking_factor), 'number'); input.min = '0.5'; input.max = '1.5'; input.step = '0.1';
      } else {
        select(node, 'Related asset class', 'class', snapshot?.classes.map(row => [row.id, row.name] as [string, string]) ?? [], relation?.target_class);
        select(node, 'Sphere', 'sphere', [['', 'Unsorted'], ['personal', 'Personal'], ['professional', 'Professional']], relation?.sphere ?? '');
      }
      formActions(node); return;
    }
    if (value.type === 'pursuit') {
      const own = value.asset; let fields: ReturnType<typeof mountPursuitEditor>; const saveEdit = own && pursuitSaver(own);
      const creationKey = own ? undefined : value.creation_key ??= `yours:${globalThis.crypto.randomUUID()}`;
      const node = form(own ? `Edit ${own.name}` : 'Add pursuit', async () => {
        const patch = fields.read(Date.now());
        if (!own || !saveEdit) {
          let added: string | undefined;
          await write(async () => {
            const result = await options.change({ action: 'asset.create', class_id: PURSUIT_CLASS_ID, input: { ...patch, name: patch.name!, idempotency_key: creationKey } });
            added = result.id; return result;
          });
          if (added) void askAboutMessages(added);
          return;
        }
        const changed = changedPursuitPatch(patch, own);
        if (Object.keys(changed).length) {
          let meanwhile: string | undefined;
          await write(async () => {
            const result = await saveEdit(changed, options.change);
            if (!('meanwhile' in result)) return result;
            meanwhile = result.meanwhile; return undefined;
          });
          // Said once the fields can take focus again. The form stays, with what they typed.
          if (meanwhile) fields.refuseProgress(meanwhile);
          return;
        }
        editorIntent++; const target = editorReturnFocus; editor = undefined; editorReturnFocus = undefined; dirty = false;
        message = 'No changes to save.'; render(); restoreEditorFocus(target);
      });
      const parentName = own?.belongs_to ? [...value.pursuits, ...(snapshot?.related_assets ?? [])].find(row => row.id === own.belongs_to)?.name : undefined;
      // 2026-12-05 — Days of week only for a server that goes by them (`pursuit_days`); an older one would store them unread.
      fields = mountPursuitEditor(node, own, value.pursuits, { ...(value.part_of ? { partOf: value.part_of } : {}), ...(parentName ? { parentName } : {}),
        rhythms: snapshot?.pursuit_rhythms === true, closeDayOn: snapshot?.close_day_on === true,
        ...(snapshot?.pursuit_rhythms ? { today: serverDay() ?? localDay(new Date()) } : {}),
        days: snapshot?.pursuit_days === true, off: snapshot?.pursuit_off === true, kinds: snapshot?.pursuit_target_kinds === true, changed: () => { dirty = true; } });
      formActions(node, own ? 'Save' : 'Add pursuit'); return;
    }
    if (value.type === 'asset') {
      const simpleCreation = !value.asset && !value.proposal;
      const savedEdit = !!value.asset && !value.proposal && !value.correction;
      const creationKey = value.asset || value.proposal ? undefined : value.creation_key ??= `yours:${globalThis.crypto.randomUUID()}`;
      // P38 — a part edits only its own values; what it inherits stays live, so an
      // inherited place, address or audience is shown but never saved as its own.
      const inherited = value.asset?.inherited_fields ?? {};
      const own: Partial<Asset> = value.asset ? { ...value.asset,
        ...(inherited.audience ? { audience: undefined } : {}), ...(inherited.exact_address ? { exact_address: undefined } : {}),
        ...(inherited.anchors ? { anchors: value.asset.anchors.filter(anchor => anchor.kind !== 'place') } : {}) }
        : (value.proposal?.payload.asset as Partial<Asset> | undefined) ?? (value.class_id ? { class_id: value.class_id } : {});
      const parentName = own.belongs_to ? snapshot?.related_assets.find(row => row.id === own.belongs_to)?.name ?? 'the asset it belongs to' : '';
      const ownPlacement = value.asset ? snapshot?.sphere_placements.find(item => item.ref.id === value.asset!.id) : undefined;
      const initialSphere = (ownPlacement?.pinned ? ownPlacement.sphere : own.sphere_override) ?? null;
      let chosenClass = own.class_id ?? ''; const dates = { ...own.dates }; let initialAudience = '';
      let showNationality = true;
      // The built-in visa class, or a pack's (`travel_visa`).
      const visaClass = () => /(^|_)visa$/u.test(chosenClass);
      let assetEdit: ReturnType<typeof mountAssetEdit> | undefined;
      let audienceChosen = false;
      let facts: ReturnType<typeof mountAssetFactsEditor>;
      // A visa may be tied to a passport it ends with, as an ESTA or eTA does. Only a passport
      // is offered, and a parent that is not one is left alone unless the owner picks a passport instead.
      const isPassport = (asset: Asset) => asset.class_id === 'passport' || asset.settings?.travel_document === true;
      const currentParent = own.belongs_to ? snapshot?.related_assets.find(row => row.id === own.belongs_to) : undefined;
      const passportParent = currentParent && isPassport(currentParent) ? currentParent.id : undefined;
      let passportPicker: AssetPicker | undefined;
      let moreDetails: HTMLDetailsElement | undefined;
      let recovery: ReturnType<typeof mountAssetCreateRecovery> | undefined;
      const node = form(value.proposal ? `Review ${value.proposal.title}` : value.asset ? `Edit ${value.asset.name}` : 'Create asset', async node => {
        if (savedEdit && (!name.value.trim() || name.value.trim().length > 200))
          yoursFieldError(name, 'Enter an asset name of 1 to 200 characters.');
        let detailPatch: AssetPatch;
        try { detailPatch = facts.read(); }
        catch (error) {
          if (moreDetails) { moreDetails.open = true; if (!node.querySelector('[aria-invalid=true]')) moreDetails.querySelector('summary')?.focus(); }
          throw error;
        }
        let country = '', visaFor = '';
        try {
          if (showNationality) country = nationality.read();
          if (visaClass()) visaFor = visaCountry.read();
        } catch (error) {
          if (moreDetails) moreDetails.open = true;
          throw error;
        }
        const visaSetting = savedEdit && !visaClass() ? {} : visaFor ? { valid_for: visaFor } : own.settings?.valid_for ? { valid_for: null } : {};
        const chosenPassport = visaClass() ? passportPicker?.read(false) : undefined;
        const passportLink = chosenPassport === undefined ? {} : chosenPassport ? chosenPassport === own.belongs_to ? {} : { belongs_to: chosenPassport }
          : passportParent ? { belongs_to: null } : {};
        const sphere = field(node, 'sphere') as Asset['sphere_override'] || null;
        const sphereChanged = sphere !== initialSphere;
        const patch: AssetPatch = { name: field(node, 'name').trim(), status: field(node, 'status') as Asset['status'],
          holder_contact: field(node, 'holder') || null, ...(!savedEdit || sphereChanged ? { sphere_override: sphere } : {}),
          // Empty is the class default on a new asset, or the parent's on a part. An
          // audience left as the form first showed it is not a choice: an unset one
          // shows as "Only me", and saving that would pin it.
          ...(field(node, 'audience') === initialAudience && !audienceChosen ? {} : field(node, 'audience') ? { audience: field(node, 'audience') as Asset['audience'] } : value.asset ? { audience: null } : {}),
          class_id: field(node, 'class') || null, dates: Object.fromEntries([...node.querySelectorAll<HTMLInputElement>('input[data-date-field]')].map(input => [input.dataset.dateField!, input.value || null])),
          settings: { ...own.settings, ...(!showNationality && savedEdit ? {} : country ? { nationality: country } : own.settings?.nationality ? { nationality: null } : {}), ...visaSetting },
          document_number: field(node, 'document_number') || null, serial_number: field(node, 'serial_number') || null, exact_address: field(node, 'exact_address') || null,
          ...passportLink, ...detailPatch };
        patch.settings = { ...patch.settings, ...(!showNationality && savedEdit ? {} : country ? { nationality: country } : own.settings?.nationality ? { nationality: null } : {}), ...visaSetting };
        if (assetEdit) {
          const edits = changedAssetPatch(patch, { ...own, sphere_override: initialSphere });
          await write(() => assetEdit!.submit(edits)); return;
        }
        const retirement = value.asset && patch.status && ['sold', 'lost', 'retired'].includes(patch.status) && patch.status !== value.asset.status;
        if (retirement && doc.defaultView?.confirm && !doc.defaultView.confirm(`${snapshot?.retirement_impact?.parts ?? 0} parts go with it; ${snapshot?.retirement_impact?.contracts ?? 0} contracts become tasks under Due, to cancel or transfer. Continue?`)) return;
        await write(async () => {
          // An edit or a correction sends only what changed (`changedAssetPatch`).
          if (value.correction && value.asset) return options.change({ action: 'proposal.dismiss', id: value.correction.id, code: 'wrong', correction: { asset_id: value.asset.id, patch: changedAssetPatch(patch, own) } });
          if (value.proposal) {
            await options.change({ action: 'proposal.edit', id: value.proposal.id, payload: { ...value.proposal.payload, asset: { ...own, ...patch } } });
            return options.change({ action: 'proposal.accept', ids: [value.proposal.id] });
          }
          return recovery!.save({ action: 'asset.create', input: { ...patch, name: patch.name!, idempotency_key: creationKey }, ...(patch.class_id ? { class_id: patch.class_id } : {}) });
        });
      });
      // D-404 slice B2 — opened from a chat answer: the way back to it.
      if (value.returnToChat && !value.asset && !value.proposal) {
        const back = link(node, 'Back to chat', serializeChatAnswerAddress(value.returnToChat)); back.dataset.yoursBackToChat = '';
      }
      if (simpleCreation) node.dataset.yoursAssetCreate = '';
      if (savedEdit) node.dataset.yoursAssetEdit = '';
      const assetGroup = (className: string, parent: HTMLElement, savedParent = parent) => {
        if (!savedEdit && !simpleCreation) return parent;
        const group = el('div', undefined, savedEdit ? savedParent : parent); group.className = className; return group;
      };
      const identity = assetGroup('yours-asset-edit-identity', node);
      const name = label(identity, 'Name', 'name', own.name ?? '');
      name.required = true;
      // D-342 — a pursuit is added on the Pursuits tab, so this form offers its type only to one.
      const classes = snapshot?.classes.filter(preset => preset.id !== PURSUIT_CLASS_ID || chosenClass === PURSUIT_CLASS_ID) ?? [];
      const classChoice = select(identity, simpleCreation ? 'Type (optional)' : 'Class', 'class',
        [['', simpleCreation ? 'Choose later' : 'Unclassified'], ...assetTypeChoices(classes)], chosenClass);
      if (savedEdit && chosenClass && !classes.some(type => type.id === chosenClass)) {
        const saved = el('option', 'Current class (unavailable)', classChoice);
        saved.value = chosenClass; saved.selected = true;
      }
      const unavailable = simpleCreation && value.unavailableType ? el('div', undefined, identity) : undefined;
      if (unavailable) {
        unavailable.className = 'yours-unavailable-type';
        el('p', `“${value.unavailableType}” is unavailable. Choose another type or save without its reminders.`, unavailable);
        const agree = checked(unavailable, 'Save without a type', 'without-type', false);
        agree.required = true;
      }
      const requiredDetails = simpleCreation ? assetGroup('yours-asset-create-holder', identity) : null;
      const primaryDates = simpleCreation ? el('div', undefined, identity) : null;
      if (primaryDates) primaryDates.className = 'yours-create-dates';
      const preview = simpleCreation ? el('div', undefined, node) : null;
      if (preview) preview.className = 'yours-create-preview';
      const typeHint = preview ? el('div', undefined, preview) : null;
      if (typeHint) typeHint.setAttribute('aria-live', 'polite');
      if (creationKey) recovery = mountAssetCreateRecovery(node, creationKey, {
        read: options.read, reviewAssetEdit: options.reviewAssetEdit, change: options.change, holderName, backToChat: !!value.returnToChat,
        active: () => !disposed && editor === value && node.isConnected,
        checkLabel: () => {
          dirty = true;
          const submit = node.querySelector<HTMLButtonElement>('button[type=submit]')!;
          submit.textContent = 'Check save';
        },
      });
      let detailsHost: HTMLElement = identity;
      if (simpleCreation || savedEdit) {
        const more = el('details', undefined, node); more.dataset.yoursAssetMore = '';
        if (savedEdit && (inherited.anchors || inherited.exact_address)) more.open = true;
        moreDetails = more;
        // Defer native reporting until the expanded section has laid out, so
        // WebKit can focus the invalid control and show its validation message.
        let revealingInvalid = false;
        more.addEventListener('invalid', event => {
          if (more.open && !revealingInvalid) return;
          event.preventDefault();
          more.open = true;
          if (revealingInvalid) return;
          revealingInvalid = true;
          doc.defaultView?.requestAnimationFrame(() => {
            revealingInvalid = false;
            if (!more.isConnected || !more.open) return;
            const invalid = node.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input:invalid,select:invalid,textarea:invalid');
            invalid?.focus(); invalid?.reportValidity();
          });
        }, true);
        el('summary', savedEdit ? 'More details' : 'More details (optional)', more);
        if (savedEdit) el('small', 'Other dates, identifiers, settings, places and values', more.querySelector('summary')!);
        detailsHost = el('div', undefined, more); detailsHost.className = 'yours-asset-details';
      }
      const statusFields = savedEdit ? identity : simpleCreation ? assetGroup('yours-asset-create-status', detailsHost) : detailsHost;
      const statusInput = select(statusFields, 'Status', 'status', ASSET_STATUSES.map(status => [status, ASSET_STATUS_WORDS[status]] as [string, string]), own.status ?? 'active');
      if (snapshot?.asset_loans?.asset_id === value.asset?.id && snapshot?.asset_loans?.current) {
        const available = [...statusInput.options].find(option => option.value === 'active');
        if (available) available.disabled = true;
        const hint = el('small', 'Use Record return on the asset page when it comes back.', statusFields);
        hint.className = 'yours-muted';
        hint.id = 'yours-loan-status-hint';
        statusInput.setAttribute('aria-describedby', hint.id);
      }
      const holderChoices = personChoices(); if (own.holder_contact && !holderChoices.some(([id]) => id === own.holder_contact)) holderChoices.push([own.holder_contact, holderName(own.holder_contact)]);
      const holder = select(statusFields, 'Holder', 'holder', holderChoices, own.holder_contact);
      someoneElse(statusFields, node, 'yours-holder-search', 'Holder not in the list', choosePerson(holder));
      const nationalityHost = el('div', undefined, statusFields);
      const nationality = mountCountryChoice(nationalityHost, 'Passport nationality (optional)', 'nationality', typeof own.settings?.nationality === 'string' ? own.settings.nationality : '', () => { dirty = true; });
      // Which country the visa lets its holder into. Nothing checks it; an AI you connect reads it.
      const visaHost = el('div', undefined, statusFields);
      if (savedEdit) visaHost.className = 'yours-asset-edit-visa';
      const visaCountry = mountCountryChoice(visaHost, 'Visa valid for', 'valid_for', typeof own.settings?.valid_for === 'string' ? own.settings.valid_for : '', () => { dirty = true; });
      passportPicker = assetPicker(visaHost, 'visa-passport', 'Tied to passport', passportParent,
        candidate => isPassport(candidate) && candidate.id !== value.asset?.id && ['live', 'stale_unreachable'].includes(candidate.sync_state));
      el('small', 'Optional. Tie it only if the visa stops working when you get a new passport, as an ESTA or eTA does. Retiring that passport then retires the visa too. A trip check lists the traveller’s visas either way.', visaHost).className = 'yours-muted';
      const audienceName = (audience?: string) => audience === 'household' ? 'Me and my household' : 'Only me';
      const classAudience = () => audienceName(snapshot?.classes.find(preset => preset.id === chosenClass)?.audience);
      const audienceDefault: [string, string] | null = value.asset
        ? own.belongs_to ? ['', `Same as ${parentName}${inherited.audience ? ` (${audienceName(value.asset.audience)})` : ''}`] : null
        : ['', `Class default (${classAudience()})`];
      initialAudience = own.audience ?? (audienceDefault ? '' : 'owner');
      const reminders = assetGroup('yours-asset-edit-sharing', statusFields);
      const audience = select(reminders, 'Who sees its reminders', 'audience', [...(audienceDefault ? [audienceDefault] : []), ['owner', 'Only me'], ['household', 'Me and my household']], initialAudience);
      // What the choice resolves to: its own, else a part's parent's (inherited now, or
      // read from the parent when the part has its own), else a new asset's class's.
      const effectiveAudience = () => audience.value || (value.asset
        ? (inherited.audience ? value.asset.audience : undefined) ?? snapshot?.related_assets.find(row => row.id === own.belongs_to)?.audience
        : snapshot?.classes.find(preset => preset.id === chosenClass)?.audience) || 'owner';
      // §15.7 amendment — a shared asset's reminders go somewhere the owner set up in
      // Settings. Say where, or that nothing takes them yet, so the choice is not a
      // word with nothing behind it. Only an enrolled destination counts, as sending does.
      const keptPrivate = savedEdit && !own.belongs_to && !own.audience ? el('p', undefined, reminders) : null;
      const audienceHint = el('p', undefined, preview ?? reminders); audienceHint.dataset.yoursAudienceHint = '';
      const updateAudienceHint = () => {
        if (keptPrivate) {
          keptPrivate.hidden = audience.value !== 'owner' || chosenClass === own.class_id || preset()?.audience !== 'household';
          keptPrivate.textContent = 'This class normally shares reminders. Only me keeps them private.';
        }
        const household = snapshot?.household; audienceHint.replaceChildren();
        audienceHint.hidden = !household || effectiveAudience() !== 'household'; if (!household || audienceHint.hidden) return;
        const selected = household.telegram, ha = household.home_assistant?.selection;
        const group = selected && household.telegram_connections.find(row => row.name === selected.connection_name && row.enrolled_at === selected.connection_enrolled_at);
        const places = [...(group ? [`${group.display_name || group.name} on Telegram`] : []), ...(ha && household.home_assistant!.connections
          .some(row => row.name === ha.connection_name && row.enrolled_at === ha.connection_enrolled_at) ? ['your Home Assistant to-do list'] : [])];
        if (places.length) { audienceHint.textContent = `Its reminders also go to ${places.join(' and ')}.`; return; }
        audienceHint.textContent = 'No household group is set up yet, so its reminders reach only you for now. ';
        link(audienceHint, 'Set up household reminders', '#settings/notifications/find/household-delivery');
      };
      const placement = assetGroup('yours-asset-edit-sharing', statusFields);
      select(placement, 'Sphere', 'sphere', [['', 'Use source placement'], ['personal', 'Personal'], ['professional', 'Professional']], initialSphere ?? '');
      el('p', 'Changing the sphere can change which AI contracts may read this item.', placement);
      const record = assetGroup('yours-asset-edit-record', detailsHost, detailsHost);
      const priority = savedEdit ? el('div', undefined, node) : undefined;
      const summary = priority ? el('div', undefined, priority) : undefined;
      const editDates = priority ? el('div', undefined, priority) : undefined;
      if (priority && summary && editDates) {
        priority.className = 'yours-edit-priority';
        summary.className = 'yours-edit-summary'; summary.setAttribute('aria-live', 'polite');
        editDates.className = 'yours-edit-dates';
        name.parentElement!.className = 'yours-edit-name';
        identity.before(name.parentElement!, priority);
        priority.append(reminders);
      }
      const dateHost = el('fieldset', undefined, record); el('legend', simpleCreation || savedEdit ? 'Other dates' : 'Dates', dateHost);
      const preset = () => classes.find(type => type.id === chosenClass);
      const fillDates = () => {
        dateHost.querySelectorAll('label').forEach(label => label.remove());
        primaryDates?.replaceChildren();
        editDates?.replaceChildren();
        const type = preset(), first = reminderDates(type);
        for (const name of new Set([...Object.keys(type?.fields.dates ?? {}), ...Object.keys(dates)])) {
          const host = editDates && (first.has(name) || own.rules?.some(rule => rule.enabled && rule.when.field === name))
            ? editDates : primaryDates && first.has(name) ? primaryDates : dateHost;
          const input = label(host, name.replaceAll('_', ' '), `date-${name}`, dates[name] ?? '', 'date');
          input.dataset.dateField = name;
          input.addEventListener('input', () => { dates[name] = input.value || null; if (first.has(name)) updateTypeHint(); });
        }
        if (primaryDates || editDates) dateHost.hidden = !dateHost.querySelector('label');
        if (editDates) editDates.hidden = !editDates.querySelector('label');
      };
      const updateTypeHint = () => {
        updateAudienceHint();
        if (!typeHint) return;
        updateReminderPreview(typeHint, preset(), dates, ['active', 'lent'].includes(statusInput.value),
          effectiveAudience() === 'household', !!snapshot?.household);
      };
      const updateType = () => {
        chosenClass = classChoice.value; fillDates();
        if (!value.asset && audience.options[0]?.value === '') audience.options[0].textContent = `Class default (${classAudience()})`;
        if (requiredDetails) {
          const type = preset();
          if (unavailable) {
            unavailable.hidden = !!type;
            unavailable.querySelector('input')!.required = !type;
          }
          node.querySelector('h2')!.textContent = type ? thingStepWords(type.name).link : 'Create asset';
          holder.required = needsHolder(type);
          requiredDetails.hidden = !holder.required;
          if (holder.required) requiredDetails.append(holder.parentElement!);
          else statusFields.insertBefore(holder.parentElement!, nationalityHost);
          showNationality = chosenClass === 'passport' || type?.fields.settings.travel_document === true;
          nationalityHost.hidden = !showNationality;
        }
        if (savedEdit) {
          showNationality = chosenClass === 'passport' || preset()?.fields.settings.travel_document === true;
          nationalityHost.hidden = !showNationality;
          holder.required = needsHolder(preset()) && chosenClass !== own.class_id;
        }
        visaHost.hidden = !visaClass();
        updateTypeHint();
      };
      audience.addEventListener('change', () => { audienceChosen = savedEdit; updateTypeHint(); });
      statusInput.addEventListener('change', updateTypeHint);
      updateType();
      const dateEntry = assetGroup('yours-asset-edit-date-entry', record);
      const newDate = label(dateEntry, 'Name of another date, such as last tuned', 'new-date');
      button(dateEntry, 'Add date', () => { dates[namedDateKey(newDate.value)] ??= null; fillDates(); dirty = true; });
      const identifiers = assetGroup('yours-asset-edit-identifiers', record);
      for (const [key, title] of [['document_number', 'Document number'], ['serial_number', 'Serial number'], ['exact_address', 'Exact address']] as const) {
        const input = label(identifiers, title, key, own[key] ?? ''); const hint = el('small', ASSET_IDENTIFYING_FIELD_NOTE, input.parentElement!); hint.className = 'yours-muted';
        hint.id = `yours-${key}-hint`; input.setAttribute('aria-describedby', hint.id);
        if (key === 'exact_address' && inherited.exact_address && value.asset?.exact_address) {
          input.placeholder = value.asset.exact_address; hint.textContent = `Empty uses ${parentName}’s address. ${ASSET_IDENTIFYING_FIELD_NOTE}`;
        }
      }
      const extraFacts = assetGroup('yours-asset-edit-facts', detailsHost);
      if (inherited.anchors && value.asset) {
        const places = value.asset.anchors.flatMap(anchor => anchor.kind === 'place' ? [anchor.name ?? anchor.address ?? 'a place'] : []);
        el('p', `Place: ${places.join(', ')}, from ${parentName}. Add a place below to give this one its own.`, extraFacts).className = 'yours-muted';
      }
      const mountFacts = () => mountAssetFactsEditor(extraFacts, own, () => { dirty = true; });
      facts = mountFacts();
      classChoice.addEventListener('change', () => {
        if (!simpleCreation) { updateType(); return; }
        const details = [...node.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
          '[data-yours-asset-more] input, [data-yours-asset-more] select, .yours-asset-create-holder select, .yours-create-dates input',
        )].filter(control => !extraFacts.contains(control));
        const nextType = classes.find(type => type.id === classChoice.value);
        const populated = details.filter(control => control.value && !(control === statusInput && control.value === 'active'));
        const names = populated.map(input => (input.getAttribute('aria-label') || input.name.replaceAll('_', ' ')).replace(/^./u, s => s.toUpperCase()));
        if (extraFacts.querySelector('article') || extraFacts.querySelector('input')?.value) names.push('Additional facts');
        // A holder that stays in view on both forms needs no extra decision.
        if (!names.length || names.length === 1 && populated[0] === holder && holder.required && needsHolder(nextType)) {
          updateType(); return;
        }
        reviewTypeChange(node, classChoice, chosenClass, names, clear => {
          if (clear) {
            for (const control of details) control.value = control === statusInput ? 'active' : '';
            for (const key of Object.keys(dates)) delete dates[key];
            passportPicker?.setValue(null);
            extraFacts.replaceChildren(); facts = mountFacts();
          }
          updateType();
        });
      });
      const closeAsset = savedEdit ? () => {
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; dirty = false; editorReturnFocus = undefined; setError('');
        void refresh(true).then(() => restoreEditorFocus(origin));
      } : undefined;
      const actions = formActions(node, value.proposal ? 'Accept' : 'Save', closeAsset, 'save', () =>
        assetEdit?.pending() ? 'Leave this draft? The server may have saved it. Reload the asset to check.' :
        recovery?.pending() ? 'Leave this draft? The server may already have saved the original asset. Later edits will be lost.' : 'Discard these unsaved changes?');
      if (simpleCreation || savedEdit) keepFocusAboveActions(node, actions, true);
      if (summary && value.asset) {
        const original = { ...own, sphere_override: initialSphere ?? undefined };
        assetEdit = mountAssetEdit(node, summary, {
          asset: value.asset, own: original, active: () => !disposed && editor === value, write,
          read: options.reviewAssetEdit, change: request => options.change(request),
          preview: () => changedAssetPatch({ class_id: chosenClass || null, dates: { ...dates },
            status: statusInput.value as Asset['status'],
            ...(audienceChosen ? { audience: audience.value as Asset['audience'] || null } : {}),
          }, original),
        });
      }
      return;
    }
    if (value.type === 'date') {
      let page: ReturnType<typeof mountAssetDateEditor>;
      const node = form(`Record a date for ${value.asset.name}`, () => page.submit());
      const date = label(node, assetObservationFieldName(value.field), 'fact-date', value.draft ?? value.asset.dates[value.field] ?? '', 'date');
      date.required = true; date.min = '0001-01-01'; date.max = '9999-12-31';
      const active = () => !disposed && editor === value && node.isConnected;
      const close = () => {
        if (active()) void write(async () => ({ id: value.asset.id, message: '' }));
      };
      // Cancelling must work offline, even if the previous list read is still
      // waiting. Restore the list and focus before asking for newer details.
      const cancel = () => {
        if (!active() || busy) return;
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false; setError('');
        render(); restoreEditorFocus(origin);
        void refresh();
      };
      const actions = formActions(node, 'Save date', cancel, null, () => page.pending()
        ? 'The date may already be saved. Leave without checking?' : 'Discard this date and keep the saved value?');
      page = mountAssetDateEditor({ asset: value.asset, field: value.field, form: node, date, actions,
        read: options.reviewAssetEdit, change: options.change, write, active, close, label: setButtonLabel,
        dirty: changed => { dirty = changed; } });
      value.refresh = page.refresh;
      return;
    }
    if (value.type === 'goal') {
      const words = nameInSentence(assetFieldName(value.field)); const own = value.own;
      const unit = value.currentUnit ?? value.now?.unit ?? own?.unit ?? '';
      const replacing = !!own && own.unit !== unit;
      const key = own ? undefined : globalThis.crypto.randomUUID();
      let named: HTMLInputElement | undefined; let why: HTMLInputElement | undefined;
      const node = form(own ? `Change the ${words} goal` : `Set a ${words} goal`, async () => {
        const number = target.valueAsNumber;
        if (!Number.isFinite(number)) throw new Error(`Enter the ${words} you are working toward.`);
        const changedTarget = replacing || number !== own?.target;
        const changedDate = by.value !== (own?.target_on ?? '');
        if (own && !changedTarget && !changedDate) throw new Error('Change the target or date to save this goal.');
        await save({ action: 'goal.set', asset_id: value.body_id, reading: value.field,
          expected: { unit, goal: own ? { target: own.target, unit: own.unit, target_on: own.target_on ?? null } : null },
          ...(own ? { pursuit_id: own.pursuit_id } : { idempotency_key: key }),
          ...(replacing ? { replace_unit: true } : {}), ...(changedTarget ? { target: number } : {}),
          ...(!own || changedDate ? { target_on: by.value || null } : {}),
          ...(named?.value.trim() ? { name: named.value.trim() } : {}), ...(why?.value.trim() ? { why: why.value.trim() } : {}) });
      });
      if (replacing) el('p', `Your saved goal is ${readingValueWords(own.target, own.unit)}. Enter a new target in ${unit}. Progress will restart from the current reading.`, node).className = 'yours-notice';
      if (value.now) el('p', `Now ${readingValueWords(value.now.value, unit)}.${own ? '' : ' The goal starts from it.'}`, node).className = 'yours-muted';
      const target = label(node, `Your goal (${unit})`, 'goal-target', own && !replacing ? String(own.target) : '', 'number');
      target.step = 'any'; target.required = true; target.inputMode = 'decimal';
      const by = label(node, 'By (optional)', 'goal-target-on', own?.target_on ?? '', 'date');
      if (!own) {
        named = label(node, 'Name', 'goal-name', `${assetFieldName(value.field)} goal · ${value.body_name}`);
        why = label(node, 'Why (optional)', 'goal-why');
        el('small', 'This creates a private pursuit. Your Body’s chat settings apply to its numbers.', node).className = 'yours-muted';
      }
      const save = bodySaver(node);
      formActions(node, replacing ? `Replace goal in ${unit}` : own ? 'Change goal' : 'Set goal'); return;
    }
    if (value.type === 'range') {
      const words = nameInSentence(assetFieldName(value.field)); const own = value.own; const unit = value.now.unit;
      const replacing = !!own && own.unit !== unit;
      const base = { action: 'range.set', asset_id: value.body_id, reading: value.field, expected: { unit, range: own ?? null } } as const;
      const node = form(own ? `Change your ${words} range` : `Set your ${words} range`, async () => {
        const lowEnd = low.value ? low.valueAsNumber : null;
        const highEnd = high.value ? high.valueAsNumber : null;
        if (lowEnd === null && highEnd === null) throw new Error('Enter a low end, a high end, or both.');
        const changeLow = replacing || lowEnd !== (own?.low ?? null);
        const changeHigh = replacing || highEnd !== (own?.high ?? null);
        await save({ ...base, ...(replacing ? { replace_unit: true } : {}),
          ...(changeLow ? { low: lowEnd } : {}), ...(changeHigh ? { high: highEnd } : {}),
          ...(!changeLow && !changeHigh ? { intent: 'confirm' } : {}) });
      });
      if (replacing) el('p', `Your saved range is ${rangeWords(own)}. Enter a new range in ${unit}. Both previous bounds will be replaced.`, node).className = 'yours-notice';
      el('p', `Now ${readingValueWords(value.now.value, unit)}. Set one or both ends of your own range.`, node).className = 'yours-muted';
      const low = label(node, `Low end (${unit}, optional)`, 'range-low', !replacing && own?.low !== undefined ? String(own.low) : '', 'number');
      low.step = 'any'; low.inputMode = 'decimal';
      const high = label(node, `High end (${unit}, optional)`, 'range-high', !replacing && own?.high !== undefined ? String(own.high) : '', 'number');
      high.step = 'any'; high.inputMode = 'decimal';
      const save = bodySaver(node);
      const actions = formActions(node, replacing ? `Replace range in ${unit}` : own ? 'Change range' : 'Set range');
      if (own) button(actions, 'Remove range', () => save({ ...base, intent: 'remove' }), 'range-remove').className = 'yours-danger';
      return;
    }
    if (value.type === 'reading' || value.type === 'condition') {
      let submit: ReturnType<typeof mountObservationPage>;
      let fields: ReturnType<typeof mountAssetObservationEditor>;
      // D-339 slice 18 — on a Body, a weight in kg or a height in cm is a measurement, saved in Records as typed
      // by you, so a reading from a newer day replaces it. As the Body's own value it would outrank them.
      const bodyMeasure = value.type === 'reading' && value.asset.class_id === 'body' ? options.bodyMeasure : undefined;
      const node = form(value.type === 'reading' ? 'Record an actual reading' : 'Record a condition', async () => {
        const patch = fields.read();
        const measured = bodyMeasure ? bodyMeasurementFromPatch(value.asset.id, patch) : undefined;
        if (bodyMeasure && measured) {
          await write(async (): Promise<YoursCommandResult> => { await bodyMeasure.record(measured); return { message: BODY_MEASURED_WORDS }; });
          return;
        }
        await submit(patch);
      });
      node.dataset.yoursObservationEditor = value.type;
      fields = mountAssetObservationEditor(node, value.asset, value.type, () => { dirty = true; }, value.field,
        bodyMeasure ? { measured: { units: BODY_MEASUREMENT_UNITS, words: BODY_MEASUREMENT_PRIORITY_WORDS } } : {});
      const active = () => !disposed && editor === value && node.isConnected;
      const keep = () => {
        if (!active() || busy) return;
        const origin = editorReturnFocus;
        editorIntent++; editor = undefined; editorReturnFocus = undefined; dirty = false; setError('');
        void refresh(true).then(() => restoreEditorFocus(origin));
      };
      const actions = formActions(node, value.type === 'reading' ? 'Save reading' : 'Save condition');
      const history = options.readingHistory;
      submit = mountObservationPage({ form: node, fields, asset: value.asset, kind: value.type, actions, active, keep,
        label: setButtonLabel, occurrences: snapshot?.occurrences ?? [], read: options.read, change: options.change, write,
        measured: (field, unit) => !!bodyMeasure && isBodyMeasurementField(field) && BODY_MEASUREMENT_UNITS[field] === unit,
        history: history && (field => {
          if (busy || !active() || (dirty && !doc.defaultView?.confirm('Discard your draft and open Reading history?'))) return;
          const version = draftVersion;
          void write(async () => {
            const page = await history.list({ asset_id: value.asset.id, field });
            if (active() && version === draftVersion) {
              busy = false;
              open({ type: 'reading_history', asset: value.asset, field, page });
            }
            return undefined;
          });
        }),
      });
      return;
    }
    if (value.type === 'rule') {
      const own = value.rule; let fields: ReturnType<typeof mountAssetRuleEditor>;
      const reviewed = snapshot?.asset_rule_reviews?.find(row => row.rule_id === own?.id);
      const direct = !value.classPreset && !value.proposal;
      const node = form(own ? `Edit ${own.title}` : 'Add rule', async () => {
        const rule = fields.read();
        const stopsFloor = own?.consequence === 'floor' && own.enabled && !own.muted && (!rule.enabled || !rule.reaction.notify || rule.consequence !== 'floor'
          || rule.when.kind !== 'condition' && !rule.schedule.before.length && !rule.schedule.on_day);
        const changes = own ? changedRuleFields(own, rule) : {};
        const pending = direct && reviewed?.task?.state === 'pending';
        const cancels = pending && (!rule.enabled || rule.reaction.occurrence !== 'action');
        const retimes = pending && !cancels && !!changes.when;
        const task = own && `“${own.title}”${reviewed?.due_on ? ' due ' + yoursCalendarDate(reviewed.due_on) : ''}`;
        const warning = [stopsFloor && 'Stop or lower this safety, legal or travel rule?',
          cancels && `Cancel the open task ${task}? Muting keeps the task open.`,
          retimes && `Changing this trigger can close or replace the open task ${task}. Continue?`].filter(Boolean).join(' ');
        if (warning && !value.classPreset && !doc.defaultView?.confirm(warning)) return;
        if (value.classPreset) {
          const edited = { ...rule, pinned: false };
          const current = value.classPreset.rules;
          const rules = own ? current.map(row => row.id === own.id ? edited : row) : [...current, edited];
          open({ type: 'class', creating: value.classCreating, session: value.classSession, preset: { ...value.classPreset, rules } });
          dirty = true; restoreEditorFocus(value.classFocus);
        }
        else if (value.proposal) await change({ action: 'proposal.edit', id: value.proposal.id, payload: { ...value.proposal.payload,
          ...(value.proposal.kind === 'schedule' ? { rule_id: rule.id, schedule: rule.schedule } : { rule: { ...rule, enabled: false, pinned: false } }) } });
        else {
          const mileage = (rule.when.kind === 'interval' && rule.when.mileage) || (own?.when.kind === 'interval' && own.when.mileage)
            ? { expected_mileage_service: { serviced_on: value.asset.dates.last_serviced_on ?? null,
              mileage: (own?.when.kind === 'interval' ? own.when.mileage : undefined) ?? null } } : {};
          if (!save || (own && !reviewed)) throw new Error('Reload this page to review the saved rule.');
          if (own) await save({ action: 'rule.edit', asset_id: value.asset.id, rule_id: own.id, expected_rule: own,
            expected_revision: reviewed!.revision, changes, confirm_floor_mute: !!stopsFloor,
            ...(cancels || retimes ? { confirm_task_cancel: true } : {}), ...mileage });
          else await save({ action: 'rule.save', asset_id: value.asset.id, creating: true, rule, confirm_floor_mute: false, ...mileage });
        }
      });
      if (direct) node.dataset.yoursAssetRuleEditor = '';
      fields = mountAssetRuleEditor(node, value.asset, own, () => { dirty = true; }, {
        classPreset: !!value.classPreset, proposal: !!value.proposal, scheduleOnly: value.proposal?.kind === 'schedule', initialField: value.initialField,
        ...(direct && reviewed ? { review: reviewed } : {}) });
      const save = direct ? ruleSave(node, reviewed) : undefined;
      const actions = formActions(node, value.classPreset ? 'Keep rule in draft' : value.proposal ? 'Save proposal' : 'Save', value.classPreset ? () => {
        open({ type: 'class', preset: value.classPreset!, creating: value.classCreating, session: value.classSession }); dirty = !!value.classDirty; restoreEditorFocus(value.classFocus);
      } : undefined);
      if (direct) keepFocusAboveActions(node, actions, true);
      if (value.classPreset) { node.dataset.yoursPresetRule = ''; keepFocusAboveActions(node, actions, true); }
      return;
    }
    if (value.type === 'class') {
      const own = value.preset;
      const creating = value.creating ?? !snapshot!.classes.some(row => row.id === own.id);
      const session: ClassSession = value.session ?? (creating ? {} : { original: own });
      const draft = (remove?: string): AssetClassPreset => ({
        ...own, id: identity.value, name: name.value, origin: 'owner',
        audience: audience.value as AssetClassPreset['audience'], retirement: retirement.value as Asset['retirement'],
        fields: fields.read(),
        rules: own.rules.filter(rule => rule.id !== remove).map(rule => {
          const input = timings.get(rule.id);
          if (!input) return rule;
          try { return { ...rule, pinned: false, schedule: { ...rule.schedule, before: parseReminderOffsets(input.value) } }; }
          catch (error) { return yoursFieldError(input, (error as Error).message); }
        }),
      });
      const node = form(creating ? 'Create class preset' : 'Edit class preset', async () => {
        const preset = draft();
        if (!/^[a-z][a-z0-9_]{0,127}$/u.test(preset.id)) yoursFieldError(identity, 'Use a class id such as home_boiler.');
        if (creating && !session.pending && snapshot!.classes.some(row => row.id === preset.id)) {
          yoursFieldError(identity, 'This class id already exists. Choose a different id or edit the existing class.');
        }
        await write(() => recovery.save(preset, creating));
      });
      node.dataset.yoursFocusScope = JSON.stringify(['class-draft']);
      node.dataset.yoursClassEditor = '';
      const body = el('div', undefined, node); body.className = 'yours-class-body';
      const summary = el('aside', undefined, node); summary.className = 'yours-class-detail';
      summary.setAttribute('aria-label', 'New asset preview');
      const status = el('div', undefined, body); status.className = 'yours-class-check'; status.hidden = true;
      if (session.source) {
        const source = session.source;
        const difference = needsHolder(source) && !needsHolder(own) ? ' This copy won’t require a holder.' : '';
        el('p', `Copy of ${source.name} · ${classSource(source)} · v${source.version}.${difference}`, body).className = 'yours-muted';
      } else if (!creating) el('p', `My classes · v${own.version}`, body).className = 'yours-class-kicker';
      const name = label(body, 'Name', 'name', own.name); name.required = true; name.maxLength = 200;
      const rules = el('section', undefined, body); rules.className = 'yours-class-rules';
      const header = el('div', undefined, rules); header.className = 'yours-class-line';
      el('h3', 'Rules', header);
      const timings = new Map<string, HTMLInputElement>();
      const editRule = (ruleId?: string, classFocus?: EditorReturnFocus) => {
        const preset = draft();
        // The quick timing and the full editor share the latest draft, including
        // changes to other rules made before opening this one.
        const rule = preset.rules.find(row => row.id === ruleId);
        const asset: Asset = { ...preset.fields, id: 'class-draft', source_id: 'recued.asset', name: preset.name, status: 'active', audience: preset.audience,
          retirement: preset.retirement, rules: preset.rules, values: [], anchors: [], attributes: {}, field_sources: {}, created_at: 0, updated_at: 0, last_seen_at: 0, sync_state: 'live', conflict_policy: 'recued_wins' };
        open({ type: 'rule', asset, rule, classPreset: preset, classSession: session, classCreating: creating, classDirty: dirty, classFocus });
      };
      button(header, 'Add preset rule', origin => editRule(undefined, origin));
      if (!own.rules.length) el('p', 'Add a field below, then choose when to check it.', rules).className = 'yours-muted';
      for (const rule of own.rules) {
        const row = card(rules, rule.title, undefined, ['class-draft-rule', rule.id]);
        el('p', assetRuleWhenWords(rule.when), row).className = 'yours-muted';
        if (rule.when.kind !== 'condition' && rule.reaction.notify) {
          const timing = label(row, `${rule.title}: remind before`, `before-${rule.id}`, scheduleText(rule));
          timing.placeholder = 'For example 1 month, 2 weeks';
          timings.set(rule.id, timing);
        }
        const buttons = yoursActions(row);
        button(buttons, 'Edit preset rule', origin => editRule(rule.id, origin));
        button(buttons, 'Remove preset rule', () => {
          open({ type: 'class', creating, session, preset: draft(rule.id) });
          dirty = true;
          root.querySelector<HTMLButtonElement>('[data-yours-focus="Add preset rule"]')?.focus();
        }).className = 'yours-quiet';
      }
      const fieldsPanel = yoursDisclosure(body, 'Fields and search'); fieldsPanel.open = true;
      const fields = mountClassFieldsEditor(fieldsPanel, own, () => { dirty = true; updatePreview(); recovery.invalidate(); });
      const defaults = yoursDisclosure(body, 'Defaults'); defaults.open = true;
      const audience = select(defaults, 'Who sees its reminders by default', 'audience', [['owner', 'Only me'], ['household', 'Me and my household']], own.audience);
      const retirement = select(defaults, 'When its parent retires', 'retirement', [['part', 'Goes with its parent'], ['cancel_or_transfer', 'Needs cancelling or transferring']], own.retirement);
      const advanced = yoursDisclosure(body, 'Advanced identity');
      const identity = label(advanced, 'Class id', 'id', own.id); identity.readOnly = !creating;
      el('small', 'A unique identifier for this template. Editing keeps its existing identity.', advanced);
      el('p', 'Search keywords apply immediately. Existing assets keep their fields and rules until you apply the new preset.', body).className = 'yours-muted';
      const actions = formActions(node, 'Save', undefined, 'save', () => session.pending
        ? 'Leave this draft? The server may have saved the original class. Later edits will be lost.' : 'Discard these unsaved changes?');
      keepFocusAboveActions(node, actions, true);
      // On short screens let the page chrome scroll away to fit the first
      // reminder, while keeping the class heading and focused name in view.
      const firstTiming = timings.values().next().value;
      if (firstTiming) name.addEventListener('focus', () => {
        const overlap = firstTiming.getBoundingClientRect().bottom + 8 - actions.getBoundingClientRect().top;
        if (overlap <= 0) return;
        const top = scrollHost.getBoundingClientRect().top;
        const room = node.querySelector('h2')!.getBoundingClientRect().top - top - 10;
        const tabs = root.querySelector('nav')?.getBoundingClientRect().top ?? top;
        scrollHost.scrollTop += Math.min(room, Math.max(tabs - top, overlap));
      }, { once: true });
      const recovery = mountClassSave(node, status, session, {
        read: options.read, change: options.change, newId: newClassId,
        active: () => !disposed && editor === value && node.isConnected,
        review: (preset, next) => {
          open({ type: 'class', preset, session: next, creating: !next.original });
          dirty = preset !== next.original;
        },
        pending: active => {
          if (active) dirty = true;
          identity.readOnly = !creating || active;
          setButtonLabel(actions.querySelector<HTMLButtonElement>('button[type=submit]')!, active ? 'Check save' : 'Save');
        },
      });
      function updatePreview() {
        if (!node.isConnected) return;
        let invalid = false;
        const previewRules = own.rules.map(rule => {
          const input = timings.get(rule.id);
          if (!input) return rule;
          try { return { ...rule, schedule: { ...rule.schedule, before: parseReminderOffsets(input.value) } }; }
          catch { invalid = true; return rule; }
        });
        const previewFields = (group: string) => Object.fromEntries(
          [...fieldsPanel.querySelectorAll<HTMLInputElement>(`[data-yours-class-field="${group}"] input[name^="${group}-key-"]`)]
            .filter(input => input.value.trim()).map(input => [input.value.trim(), null]));
        previewClass(summary, { ...own, name: name.value, id: identity.value, audience: audience.value as AssetClassPreset['audience'],
          rules: previewRules, fields: { ...own.fields, dates: previewFields('dates'), readings: previewFields('readings'), observations: previewFields('observations') } }, invalid);
      }
      const changed = () => { updatePreview(); recovery.invalidate(); };
      node.addEventListener('input', changed); node.addEventListener('change', changed);
      updatePreview();
      return;
    }
    if (value.type === 'occasion_calendar') {
      const { chosen, destinations } = value;
      const calendarKey = (row: { slug: string; calendar_id: string }) => JSON.stringify([row.slug, row.calendar_id]);
      const available = new Map(destinations?.map(row => [calendarKey(row), row]));
      const current = chosen ? calendarKey(chosen) : '';
      const node = form('Occasions calendar', async node => {
        if (!destinations) return;
        const key = field(node, 'occasion-calendar');
        const row = available.get(key);
        if (key && !row) yoursFieldError(choice, 'Choose an available calendar or keep occasions in Recued only.');
        await change({ action: 'settings.update', occasion_calendar: row ? { slug: row.slug, calendar_id: row.calendar_id, name: row.name } : null });
      });
      node.setAttribute(YOURS_OCCASION_CALENDAR_ATTR, '');
      el('p', chosen ? `Occasions you tick In my calendar go in ${chosen.name}.`
        : 'Occasions stay in Recued until you choose a calendar.', node);
      if (chosen?.keeps_private === false) el('p', `${chosen.name} did not keep an event private, so private occasions stay in Recued only.`, node);
      if (!destinations) {
        const back = button(yoursActions(node), 'Back to occasions', () => {
          const origin = editorReturnFocus;
          editor = undefined; editorReturnFocus = undefined; render(); restoreEditorFocus(origin);
        });
        back.focus();
        return;
      }
      const choices: Array<[string, string]> = [['', 'Recued only']];
      for (const [key, row] of available) choices.push([key, row.name]);
      if (chosen && !available.has(current)) choices.push([current, `${chosen.name} (unavailable)`]);
      const choice = select(node, 'Calendar for occasions', 'occasion-calendar', choices, current);
      el('p', 'Choose a calendar only you can see.', node).className = 'yours-muted';
      keepFocusAboveActions(node, formActions(node, 'Save calendar'));
      return;
    }
    if (value.type === 'occasion') {
      const own = value.occasion;
      const event = own?.id && !value.proposal ? snapshot?.occasion_context?.[own.id]?.event : undefined;
      const follows = event?.adopted === true;
      const node = form(own ? 'Edit occasion' : 'Create occasion', async node => {
        // D-407 slice 2 — "When the last one says" keeps its next one as a one-time occasion does, and asks again after it.
        const separate = follows && yes(node, 'separate');
        const repeatValue = own?.source ? 'yearly' : field(node, 'repeat');
        const once = repeatValue === 'once' || repeatValue === 'after_each';
        const date = field(node, 'date');
        if (once && !isAssetDate(date)) throw new Error(repeatValue === 'after_each' ? 'Choose the date of the next one' : 'Choose a date for this one-time occasion');
        const { source_next_on: _previousDate, after_each: _afterEach, time: _time, time_zone: _zone, alert_minutes: _alert, in_calendar: _inCalendar, ...base } = own ?? {};
        // D-407 slice 4 (Q4) — In my calendar, said only to a server that writes the event, when a calendar is chosen.
        const offersCalendar = (!follows || separate) && !own?.source && snapshot?.occasion_calendar_events === true && !!snapshot.settings.occasion_calendar;
        // D-407 slice 2 (Q2) — its time of day, on the zone it was kept on, else this device's.
        const time = !own?.source && snapshot?.occasion_next === true ? field(node, 'time') : '';
        // D-407 — its alert before that time, sent by the occasion itself; it needs the time.
        const alert = !own?.source && snapshot?.occasion_alert === true ? field(node, 'alert') : '';
        if (alert !== '' && !time) throw new Error('An alert needs a time of day');
        const occasion = { ...base, ...(own?.source && own.source_next_on !== undefined ? { source_next_on: own.source_next_on } : {}),
          ...(own?.id ? { id: own.id } : {}), title: field(node, 'title'),
          month_day: once ? date.slice(-5) : field(node, 'month-day'), ...(once ? { source_next_on: date } : {}),
          people: [...new Set([...(field(node, 'person') ? [field(node, 'person')] : []), ...(own?.people.slice(1) ?? [])])], muted: yes(node, 'muted'), rules: own?.rules ?? [],
          // D-407 slice 3 — said only to a server that reads it (`occasion_privacy`); an older one would store it unread.
          ...(snapshot?.occasion_privacy === true ? { private: yes(node, 'private') } : {}),
          ...(repeatValue === 'after_each' ? { after_each: true as const } : {}),
          // The server stamps the owner's zone on a new time (D-269); one kept on its own zone keeps it.
          ...(time ? { time, ...(own?.time_zone ? { time_zone: own.time_zone } : {}) } : {}),
          ...(time && alert !== '' ? { alert_minutes: Number(alert) } : {}),
          ...(offersCalendar ? { in_calendar: yes(node, 'in_calendar') } : separate ? { in_calendar: false } : own?.in_calendar !== undefined ? { in_calendar: own.in_calendar } : {}) };
        const confirmFloor = !!own?.rules.some(rule => rule.consequence === 'floor' && rule.enabled && !rule.muted) && occasion.muted;
        if (confirmFloor && doc.defaultView?.confirm && !doc.defaultView.confirm('Confirm stopping this safety, legal or travel clock?')) return;
        if (value.proposal) await change({ action: 'proposal.edit', id: value.proposal.id, payload: { ...value.proposal.payload, occasion } });
        else await saveOccasionEdit(node, { action: 'occasion.save', occasion, confirm_floor_mute: confirmFloor,
          ...(own?.id ? { expected_revision: occasionReview(own.id).revision } : {}), ...(separate ? { detach_event: true } : {}) });
      });
      node.dataset.yoursOccasionEditor = '';
      const schedule = el('div', undefined, node); schedule.className = 'yours-occasion-editor-schedule';
      const details = el('div', undefined, node); details.className = 'yours-occasion-editor-details';
      label(schedule, 'Name', 'title', own?.title ?? '');
      let detach: HTMLInputElement | undefined;
      if (event?.adopted) {
        const source = el('div', undefined, schedule); source.className = 'yours-occasion-follow';
        el('p', 'The calendar event sets the date and time.', source);
        openCalendarEvent(source, event);
        detach = checked(source, 'Use a separate schedule', 'separate', false);
        el('p', 'Saving a separate schedule stops following the event. The original stays in your calendar.', source);
      }
      const repeat = !own?.source ? select(schedule, 'Repeat', 'repeat', [['yearly', 'Every year'], ['once', 'One time'],
        // D-407 slice 2 — offered only by a server that keeps it (`occasion_next`).
        ...(snapshot?.occasion_next === true || own?.after_each === true ? [['after_each', 'When the last one says'] as [string, string]] : [])],
        own?.after_each === true ? 'after_each' : own?.source_next_on !== undefined ? 'once' : 'yearly') : null;
      const annual = label(schedule, 'Annual date (MM-DD)', 'month-day', own?.month_day ?? '');
      const date = !own?.source ? label(schedule, 'Date', 'date', own?.source_next_on ?? '', 'date') : null;
      // D-407 slice 2 (Q2) — a time beside the date, optional; with none it is a day.
      const clock = !own?.source && snapshot?.occasion_next === true
        ? label(schedule, 'Time (optional)', 'time', own?.time ?? '', 'time') : null;
      // D-407 — an alert before the time, from the occasion itself (never a separate reminder); a server that sends it.
      if (!own?.source && snapshot?.occasion_alert === true) {
        const kept = own?.alert_minutes;
        const option = (minutes: number): [string, string] => { const words = occasionAlertWords(minutes); return [String(minutes), `${words[0]!.toUpperCase()}${words.slice(1)}`]; };
        const choices: Array<[string, string]> = [['', 'No alert'], ...OCCASION_ALERT_CHOICES.map(option)];
        if (kept !== undefined && !OCCASION_ALERT_CHOICES.includes(kept)) choices.push(option(kept));
        select(schedule, 'Alert', 'alert', choices, kept !== undefined ? String(kept) : '');
      }
      const showDate = () => {
        const locked = !!detach && !detach.checked;
        if (repeat) {
          if (locked) repeat.value = own?.after_each ? 'after_each' : 'once';
          repeat.disabled = locked;
        }
        if (clock) { if (locked) clock.value = own?.time ?? ''; clock.disabled = locked; }
        const once = repeat?.value === 'once' || repeat?.value === 'after_each';
        annual.parentElement!.hidden = once; annual.disabled = once || locked;
        if (date) {
          if (locked) date.value = own?.source_next_on ?? '';
          date.parentElement!.hidden = !once; date.disabled = !once || locked;
        }
      };
      repeat?.addEventListener('change', showDate); detach?.addEventListener('change', showDate); showDate();
      const choices = personChoices();
      if (own?.people[0] && !choices.some(([id]) => id === own.people[0])) choices.push([own.people[0], holderName(own.people[0])]);
      const person = select(details, 'Person', 'person', choices, own?.people[0]);
      someoneElse(details, node, 'yours-person-search', 'Person not in the list', choosePerson(person));
      if (own && own.people.length > 1) el('p', `Also with ${own.people.slice(1).map(holderName).join(', ')}`, details).className = 'yours-muted';
      if (snapshot?.occasion_privacy === true) {
        // D-407 slice 3 (Q4) — Private or Shown by name, each said under the box. It starts as the rule says (a
        // person in it is private); on a new occasion it follows the person chosen until the owner sets it.
        const privacy = el('div', undefined, details); privacy.className = 'yours-occasion-editor-option';
        const box = checked(privacy, 'Private', 'private', occasionIsPrivate(own ?? { people: [] }));
        const words = el('p', '', privacy); words.setAttribute(YOURS_OCCASION_PRIVACY_ATTR, '');
        const say = () => { words.textContent = box.checked ? OCCASION_PRIVATE_WORDS : OCCASION_SHOWN_WORDS; };
        let set = false; box.addEventListener('change', () => { set = true; say(); });
        if (!own) person.addEventListener('change', () => { if (!set) { box.checked = occasionIsPrivate({ people: person.value ? [person.value] : [] }); say(); } });
        say();
      }
      // D-407 slice 4 (Q4, U4) — In my calendar, beside Private as the owner paired them, ticked to start for a new occasion; each state says what it does.
      const occasionCalendar = snapshot?.settings.occasion_calendar ?? null;
      if (!own?.source && snapshot?.occasion_calendar_events === true && occasionCalendar) {
        const calendar = el('div', undefined, details); calendar.className = 'yours-occasion-editor-option';
        const box = checked(calendar, 'In my calendar', 'in_calendar', own ? !follows && own.in_calendar === true : true);
        if (detach) {
          const choice = detach;
          const sync = () => { calendar.hidden = !choice.checked; box.disabled = calendar.hidden; };
          choice.addEventListener('change', sync); sync();
        }
        const words = el('p', '', calendar); words.setAttribute(YOURS_OCCASION_IN_CALENDAR_ATTR, '');
        const say = () => { words.textContent = box.checked
          ? `Its event goes in ${occasionCalendar.name}, private when this occasion is, with its alert.`
          : 'Recued only: no entry in your phone\'s calendar. Reminders come from Recued.'; };
        box.addEventListener('change', say); say();
      }
      checked(details, 'Muted', 'muted', own?.muted ?? false);
      keepFocusAboveActions(node, formActions(node));
      return;
    }
    if (value.type === 'occasion_rule') {
      const own = value.rule;
      const annual = value.occasion.source_next_on === undefined || !!value.occasion.source;
      const node = form(own ? `Edit ${own.title}` : annual ? 'Add annual habit' : 'Add reminder', async node => {
        const offset = field(node, 'offset').trim();
        if (offset && (!Number.isSafeInteger(Number(offset)) || Number(offset) < 0)) throw new Error('Use a whole, non-negative offset');
        const rule: AssetRule = { id: own?.id ?? `habit_${globalThis.crypto.randomUUID().replaceAll('-', '')}`, title: field(node, 'title'),
          when: { kind: 'expiry', field: 'next_on', ...(offset && Number(offset) > 0 ? { offset: { amount: Number(offset), unit: field(node, 'offset-unit') as 'days' | 'weeks' | 'months' } } : {}) },
          enabled: yes(node, 'enabled'), muted: own?.muted ?? false, pinned: true, consequence: field(node, 'consequence') as 'floor' | 'routine',
          reaction: { notify: yes(node, 'notify'), occurrence: field(node, 'reaction') as 'action' | 'notice', emit: own?.reaction.emit ?? false },
          expiry_policy: 'strict_expire', schedule: { before: parseReminderOffsets(field(node, 'before')), on_day: yes(node, 'on-day') } };
        const stopping = own?.consequence === 'floor' && own.enabled && !own.muted && (!rule.enabled || !rule.reaction.notify || rule.consequence !== 'floor'
          || !rule.schedule.before.length && !rule.schedule.on_day);
        if (stopping && doc.defaultView?.confirm && !doc.defaultView.confirm('Confirm stopping or lowering this safety, legal or travel clock?')) return;
        if (value.proposal) await change({ action: 'proposal.edit', id: value.proposal.id, payload: { ...value.proposal.payload,
          ...(value.proposal.kind === 'schedule' ? { schedule: rule.schedule } : { rule: { ...rule, enabled: false, pinned: false } }) } });
        else await saveOccasionEdit(node, { action: 'occasion.rule', id: value.occasion.id, rule,
          expected_rule: own ? reminderRevision(value.occasion.id, own.id) : null, confirm_floor_mute: !!stopping });
      });
      if (!own && !annual) el('p', value.occasion.title, node).className = 'yours-muted';
      label(node, 'Title', 'title', own?.title ?? (annual ? 'Annual task' : 'Occasion reminder'));
      select(node, 'Creates', 'reaction', [['action', 'A task to complete'], ['notice', 'A notice with nothing to complete']], own?.reaction.occurrence ?? 'action');
      label(node, 'Due before the occasion (blank for the occasion date)', 'offset', own?.when.kind === 'expiry' && own.when.offset ? String(own.when.offset.amount) : '', 'number');
      select(node, 'Due offset unit', 'offset-unit', [['days', 'days'], ['weeks', 'weeks'], ['months', 'months']], own?.when.kind === 'expiry' ? own.when.offset?.unit ?? 'days' : 'days');
      label(node, 'Remind before the due date', 'before', own ? scheduleText(own) : '1 week'); checked(node, 'On the day', 'on-day', own?.schedule.on_day ?? true);
      select(node, 'Consequence', 'consequence', [['routine', 'Routine'], ['floor', 'Safety, legal or travel']], own?.consequence ?? 'routine');
      checked(node, 'Enabled', 'enabled', own?.enabled ?? true); checked(node, 'Notify', 'notify', own?.reaction.notify ?? true);
      el('p', 'Tasks expire after the due day. Notices need no action.', node);
      keepFocusAboveActions(node, formActions(node)); return;
    }
    if (value.type === 'recall') {
      const node = form('Review the repeat task', async node => { await change({ action: 'proposal.edit', id: value.proposal.id,
        payload: { ...value.proposal.payload, statement: field(node, 'statement'), on: field(node, 'on') } }); });
      el('p', value.proposal.explanation, node); label(node, 'Task', 'statement', String(value.proposal.payload.statement ?? ''));
      label(node, 'Due date', 'on', String(value.proposal.payload.on ?? ''), 'date'); formActions(node, 'Save proposal'); return;
    }
    if (value.type === 'trip') {
      const own = value.proposal.payload.trip as TripDetails;
      const node = form('Trip travellers and dates', async node => {
        const travellers = [...node.querySelectorAll<HTMLInputElement>('input[data-traveller]')].filter(input => input.checked).map(input => input.value);
        const trip: TripDetails = { ...own, travellers, destination_country: country.read(), entry_on: field(node, 'entry'), exit_on: field(node, 'exit'), special_entry_status: yes(node, 'special-entry') };
        await write(async () => { await options.change({ action: 'proposal.edit', id: value.proposal.id, payload: { ...value.proposal.payload, trip } }); return options.change({ action: 'proposal.accept', ids: [value.proposal.id] }); });
      });
      if (value.proposal.edited_at === undefined && (own.destination_country || own.entry_on || own.exit_on))
        el('p', 'What is filled in comes from your booking. Change it if your trip is longer.', node).className = 'yours-muted';
      const country = mountCountryChoice(node, 'Destination country', 'country', own.destination_country ?? '', () => { dirty = true; });
      label(node, 'Entry date', 'entry', own.entry_on ?? '', 'date'); label(node, 'Exit date', 'exit', own.exit_on ?? '', 'date');
      const people = el('fieldset', undefined, node); el('legend', 'Travellers', people);
      const known = peopleChoices(contacts); const shown = new Set<string>();
      const offer = (host: HTMLElement, id: string, name: string) => { shown.add(id); const input = checked(host, name, `traveller-${id}`, own.travellers.includes(id)); input.value = id; input.dataset.traveller = ''; return input; };
      for (const { id, name } of known.people) offer(people, id, name);
      for (const id of own.travellers) if (!shown.has(id)) offer(people, id, known.addresses.find(one => one.id === id)?.name ?? holderName(id));
      if (!shown.size) link(people, 'Add the travellers in Contacts', '#data/contact');
      const rest = known.addresses.filter(({ id }) => !shown.has(id));
      if (rest.length) { const more = el('details', undefined, people); el('summary', `Addresses without a name (${rest.length})`, more); for (const { id, name } of rest) offer(more, id, name); }
      const others = el('div', undefined, people);
      someoneElse(people, node, 'yours-traveller-search', 'Traveller not in the list', ({ id, name }) => {
        const input = people.querySelector<HTMLInputElement>(`input[data-traveller][value="${CSS.escape(id)}"]`) ?? offer(others, id, name);
        input.checked = true; input.focus();
      });
      checked(node, 'A residence permit or special family entry route applies', 'special-entry', own.special_entry_status ?? false);
      formActions(node, 'Save and check'); return;
    }
    if (value.type === 'relation' || value.type === 'close') {
      const own = value.proposal;
      let primary: AssetPicker; let related: AssetPicker;
      const node = form(`Edit ${own.title}`, async node => {
        const payload = { ...own.payload, ...(value.type === 'close' ? { on: field(node, 'on') } : { asset_id: primary.read(),
          [own.kind === 'merge' || own.payload.same_thing === true ? 'other_id' : 'parent_id']: related.read() }) };
        await change({ action: 'proposal.edit', id: own.id, title: field(node, 'title'), payload });
      });
      label(node, 'Title', 'title', own.title);
      if (value.type === 'close') label(node, 'Actual evidence date', 'on', String(own.payload.on ?? ''), 'date');
      else {
        primary = assetPicker(node, 'proposal-asset', 'Asset', String(own.payload.asset_id ?? ''), undefined,
          selection => { if (selection?.id === related?.getValue()?.id) related.setValue(null); });
        related = assetPicker(node, 'proposal-related', 'Related asset', String(own.payload.other_id ?? own.payload.parent_id ?? ''),
          candidate => candidate.id !== primary.getValue()?.id);
      }
      formActions(node, 'Save proposal'); return;
    }
    const node = form(value.notesOnly ? 'Edit note' : value.episode ? 'Correct episode' : 'Record something you did',
      async () => { await write(prepare()); });
    const prepare = mountEpisodeEditor(node, value, snapshot!, contacts, options, referencePickers,
      () => { dirty = true; }, next => { setError(''); open(next); });
    keepFocusAboveActions(node, formActions(node), true);
  };
  type Occurrence = YoursSnapshot['occurrences'][number];
  const occurrenceRef = (item: Occurrence): import('@recued/contracts').SituationRef => item.commitment
    ? { collection: 'commitment', id: item.commitment.id } : { collection: item.subject_kind === 'occasion' ? 'occasion' : 'asset', id: item.asset_id };

  const queueCardParts = (item: HTMLElement, closePreview: () => void, backLabel = 'Close preview') => {
    const header = el('header'); header.className = 'yours-preview-header';
    const heading = item.querySelector('h3')!;
    if (compactReview()) {
      heading.tabIndex = -1;
      heading.dataset.yoursFocus = 'queue-review-heading';
    }
    header.append(heading); item.prepend(header);
    const back = button(header, backLabel, closePreview, 'close-preview');
    const body = el('div', undefined, item); body.className = 'yours-preview-body';
    const placement = item.querySelector<HTMLElement>('[data-yours-sphere]');
    if (placement) body.append(placement);
    const alert = el('p', undefined, item); alert.dataset.yoursQueueError = '';
    alert.setAttribute('role', 'alert');
    const footer = yoursActions(item); footer.classList.add('yours-preview-actions');
    return { header, body, footer, alert, back };
  };

  const closeReminder = async (commitment: NonNullable<Occurrence['commitment']>, outcome: 'fulfill' | 'cancel'): Promise<YoursCommandResult> => {
    const { entity } = await options.closeCommitment({ id: commitment.id, outcome });
    const result = { message: `${outcome === 'fulfill' ? 'Completed' : 'Cancelled'} “${entity.statement}”.` };
    closedHere = options.reopenCommitment && entity.source_id === RECUED_BUILTIN_SOURCE_ID('commitment') ? { id: entity.id, title: entity.statement, message: result.message } : undefined;
    return result;
  };
  const undoClose = async ({ id, title }: { id: string; title: string }): Promise<YoursCommandResult> => {
    const { days_corrected } = await options.reopenCommitment!({ id });
    closedHere = undefined; return { message: reopenedWords(title, days_corrected) };
  };

  const renderOccurrence = (parent: HTMLElement, occurrence: Occurrence, closePreview?: () => void, occasionId?: string) => {
    const item = card(parent, occurrence.title, occurrenceRef(occurrence), ['occurrence', occurrence.id]);
    item.dataset.yoursOccurrence = occurrence.id;
    const dueReview = dueList && !!closePreview;
    const { body, footer } = closePreview ? queueCardParts(item, closePreview, compactReview() ? 'Back to Due' : undefined) : { body: item, footer: undefined };
    if (footer && compactReview()) keepFocusAboveActions(item, footer, true);
    const fieldOwner = occasionId ?? occurrence.id;
    const keepsDraft = !!(closePreview || occasionId);
    const save = (input: YoursCommand, field: HTMLInputElement) => write(() => options.change(input), false, { savedFields: [field.name] });
    const meta = closePreview ? el('div', undefined, body) : body;
    if (!occasionId) {
      const isOccasion = occurrence.subject_kind === 'occasion';
      const hash = isOccasion ? `#yours/occasions/occasion/${encodeURIComponent(occurrence.asset_id)}` : `#yours/asset/${encodeURIComponent(occurrence.asset_id)}`;
      const openRecord = link(meta, isOccasion ? 'Open occasion' : 'Open asset', hash);
      if (dueReview) keepDraftOnRecordLink(openRecord, occurrence.id, hash);
    }
    if (closePreview) {
      meta.className = 'yours-due-meta';
      const placement = body.querySelector<HTMLElement>('[data-yours-sphere]');
      if (placement) meta.append(placement);
    }
    if (occurrence.question) {
      el('p', 'Last-done date unknown; no deadline has been assumed.', body);
      const date = queueField(body, fieldOwner, 'Actual last-done date', `last-done-${occurrence.id}`, '', 'date', keepsDraft);
      button(footer ?? item, 'Save date', () => save({ action: 'occurrence.last_done', id: occurrence.id, on: date.value }, date));
      button(footer ?? item, 'I don’t know', () => save({ action: 'occurrence.last_done', id: occurrence.id, on: null }, date)); return;
    }
    const commitment = occurrence.commitment;
    const deadline = commitment ? taskDueWords(commitment) : `Notice${occurrence.due_on ? ` · ${dueOnText(occurrence.due_on)}` : ''}`;
    if (closePreview) meta.prepend(el('p', deadline)); else el('p', deadline, body);
    if (commitment) {
      // §15.7 (2026-10-24) — a renewal is done by its new date, never by Done alone: Done
      // kept the old date, and the clock that would have reminded again went quiet.
      const renewal = commitment.lifecycle_state === 'pending' ? occurrence.renewal : undefined;
      const date = renewal ? queueField(body, fieldOwner, renewalDateWords(renewal.field), `renewal-${occurrence.id}`, '', 'date', keepsDraft) : null;
      if (date && renewal) date.min = dayAfter(renewal.current) ?? '';
      const actions = footer ?? yoursActions(item);
      if (commitment.lifecycle_state === 'pending') {
        button(actions, dueReview && date ? 'Save renewal' : 'Done', () => write(async () => {
          if (date) return options.change({ action: 'occurrence.renewed', id: occurrence.id, on: date.value });
          return closeReminder(commitment, 'fulfill');
        }, false, date ? { savedFields: [date.name] } : undefined), `${occurrence.id}-fulfill`).className = 'yours-primary';
        const secondary = dueReview ? yoursMenu(actions, occurrence.title, ['due', occurrence.id]) : actions;
        button(secondary, dueReview ? 'Cancel task' : 'Cancel', () => write(async () => {
          return closeReminder(commitment, 'cancel');
        }), `${occurrence.id}-cancel`);
      }
    }
    // Its next reminder at any day and time (`occurrence.later`): a reminder's "Later" offers a day, a week or a month,
    // and points here for the rest. Its deadline and schedule stay as they are.
    if (occurrence.later_until !== null) {
      el('p', `Next reminder ${new Date(occurrence.later_until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`, body)
        .setAttribute(YOURS_OCCURRENCE_LATER_ATTR, '');
    }
    const reminderDisclosure = dueReview ? yoursDisclosure(body, 'Remind me again') : undefined;
    const reminder = reminderDisclosure ?? (closePreview && commitment?.lifecycle_state === 'pending' ? el('div', undefined, body) : body);
    if (reminderDisclosure) {
      reminderDisclosure.classList.add('yours-due-reminder');
      reminderDisclosure.dataset.yoursDisclosure = `due:${occurrence.id}:reminder`;
      reminderDisclosure.open = openDisclosures.get(reminderDisclosure.dataset.yoursDisclosure) ?? false;
      reminderDisclosure.querySelector('summary')!.dataset.yoursFocus = 'due-reminder';
    } else if (reminder !== body) reminder.className = 'yours-due-reminder';
    const reminderFields = reminderDisclosure ? el('div', undefined, reminderDisclosure) : reminder;
    if (reminderDisclosure) reminderFields.className = 'yours-due-reminder-fields';
    const again = queueField(reminderFields, fieldOwner, 'Remind me again on', `later-${occurrence.id}`, '', 'datetime-local', keepsDraft);
    const soon = new Date(Date.now() + 60_000);
    again.min = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}T${
      String(soon.getHours()).padStart(2, '0')}:${String(soon.getMinutes()).padStart(2, '0')}`;
    const reminderActions = reminder !== body ? reminderFields : footer ?? item;
    button(reminderActions, 'Save reminder time', () => save({ action: 'occurrence.later', id: occurrence.id, until: Date.parse(again.value) }, again));
    if (dueReview && footer && !footer.childElementCount) footer.hidden = true;
  };
  /** Opens a cited record where the app can; false when it cannot. */
  const sourceLink = (parent: HTMLElement, source: { collection: string; id: string }): boolean => {
    if (source.collection === 'file' && options.files) button(parent, 'Open evidence', () => openFilePreview(doc, { record_id: source.id }, options.files!, routeAbort.signal));
    else if (source.collection === 'asset') link(parent, 'Open source asset', `#yours/asset/${encodeURIComponent(source.id)}`);
    else if (source.collection === 'episode') link(parent, 'Open precedent', `#yours/episodes/episode/${encodeURIComponent(source.id)}`);
    else if (source.collection === 'history_trace') link(parent, 'Open retained evidence', `#yours/episodes/trace/${encodeURIComponent(source.id)}`);
    else if ((source.collection === 'mail' || source.collection === 'calendar') && source.id.includes(':')) {
      const colon = source.id.indexOf(':'); link(parent, 'Open source record', serializeSourceRecordAddress({ tab: source.collection, collectionSlug: source.id.slice(0, colon), recordId: source.id.slice(colon + 1) }));
    } else return false;
    return true;
  };
  /** §15.3 — what an observation rests on: each item says what it showed and opens where it can. A
   * Body signals row opens in Records, and the days before a state's newest fold away (D-339). */
  const renderEvidence = (parent: HTMLElement, evidence: readonly AssetEvidence[],
    of?: ReturnType<typeof fieldEvidence>) => {
    if (!evidence.length) return;
    const { lines, earlier } = assetEvidenceLines(evidence, of?.unitOf ?? (() => undefined), new Date());
    const draw = (into: HTMLElement, label: string, rows: readonly AssetEvidenceLine[]) => {
      const list = el('ul', undefined, into); list.setAttribute('aria-label', label); list.dataset.yoursEvidence = '';
      for (const line of rows) {
        const item = el('li', line.text, list);
        if (line.records) link(item, 'Open in Records', recordsRecordAddress(line.records));
        else if (line.item) {
          const cited = line.item;
          if (of && cited.collection === 'file') {
            if (options.files && cited.file_version) {
              const version = el('small', undefined, item); version.className = 'evidence-saved-version';
              void readFileMetadata(cited.id).then(file => {
                if (version.isConnected && file.library_version_key === cited.file_version?.key)
                  version.textContent = citedFileLabel(of.asset, file);
              }, () => { version.textContent = 'Cited version unavailable.'; });
            }
            if (!cited.file_version) el('span', ' · Version unconfirmed', item).className = 'yours-muted';
            const actions = yoursActions(item);
            sourceLink(actions, cited);
            if (options.files && of.asset.sync_state === 'live' && ['active', 'lent'].includes(of.asset.status)) {
              button(actions, 'Review document evidence', () => open({ type: 'evidence', asset: of.asset, group: of.group, field: of.field, cited }),
                JSON.stringify(['review-evidence', of.key, cited.file_version?.source_id ?? cited.id, cited.field, cited.value]));
            }
          } else sourceLink(item, cited);
        }
      }
    };
    draw(parent, 'Evidence', lines);
    if (!earlier.length) return;
    const more = yoursDisclosure(parent, `${earlier.length} earlier ${earlier.length === 1 ? 'record' : 'records'}`);
    more.classList.add('yours-source', 'yours-evidence-earlier'); more.dataset.yoursDisclosure = JSON.stringify(['evidence-earlier', of?.key ?? '']);
    draw(more, 'Earlier evidence', earlier);
  };
  /** A reading's or condition's evidence, with its asset's units for the rows it cites. */
  const fieldEvidence = (asset: Asset, group: 'readings' | 'observations', field: string) => ({ key: `${asset.id}:${group}.${field}`, asset, group, field,
    unitOf: (metric: string) => (Object.hasOwn(asset.readings, metric) ? asset.readings[metric]?.unit : undefined) });
  /** P44 — an episode where it is cited (an occasion's history, a pursuit's), with Correct and Hide.
   * A hidden episode leaves every list and is named under Memory exclusions (P17). `here` is the
   * record whose page shows it, which its evidence does not link back to. */
  const renderEpisodeSummary = (item: HTMLElement, episode: EpisodeInput, here?: SituationRef, through?: string) => {
    item.classList.add('yours-event');
    // D-343 slice 5 — a record the owner made in Close the day has no place to be unknown.
    const place = episode.where?.name ?? (episode.assembly_rule === 'owner_record.v1' ? undefined : 'place unknown');
    el('p', `${episodeDateWords(episode.when)}${place ? ` · ${place}` : ''}`, item).className = 'yours-event-date';
    // D-343 slice 2 — a record from closing a day says what was skipped too: never what was done.
    // 2026-12-06 (D-342 §36) — a no is shown as one, with the owner's reason when they gave one.
    // 2026-12-08 (D-342 §51) — and until when, for a no until a day.
    el('p', episode.declined ? `Said no${episode.until ? ` until ${yoursCalendarDate(episode.until)}` : ''} · your record` : episode.outcome === 'skipped' ? 'Skipped · your record' : EPISODE_BASIS_WORDS[episode.basis], item).className = 'yours-muted';
    if (episode.people.length) el('p', `With ${episode.people.map(id => holderName(id)).join(', ')}`, item);
    if (episode.notes) el('p', episode.notes, item);
    if (episode.reason) el('p', `Why: ${episode.reason}`, item).className = 'yours-muted';
    // 2026-12-06 (D-342 §37) — on a pursuit's History, the part it came through.
    if (through) el('p', `Through ${through}`, item).className = 'yours-muted';
    renderEvidence(item, here ? episode.evidence.filter(ref => ref.collection !== here.collection || ref.id !== here.id) : episode.evidence);
  };
  const renderCitedEpisode = (parent: HTMLElement, episode: Episode, here?: SituationRef, groupActions = false, through?: string) => {
    const item = card(parent, episode.title, { collection: 'episode', id: episode.id }); item.dataset.yoursCitedEpisode = episode.id;
    renderEpisodeSummary(item, episode, here, through);
    const actions = groupActions ? yoursActions(item) : item;
    button(actions, 'Correct', () => open({ type: 'episode', episode }), `correct-${episode.id}`);
    button(actions, 'Hide', () => change({ action: 'episode.hide', id: episode.id }), `hide-${episode.id}`);
  };
  const renderProposal = (parent: HTMLElement, proposal: ProactiveProposal, closePreview?: () => void) => {
    const item = card(parent, proposal.title, proposal.subject ?? proposal.sources[0], ['proposal', proposal.id]);
    item.dataset.yoursProposal = proposal.id;
    item.classList.add('yours-proposal');
    const compact = proposalList && !desktopQueue();
    const { body, footer } = closePreview ? queueCardParts(item, closePreview, compact ? 'Back to proposals' : undefined) : { body: item, footer: undefined };
    if (footer && compact) keepFocusAboveActions(item, footer, true);
    const draftField = (title: string, name: string, value: string, type: 'date' | 'number') =>
      queueField(body, proposal.id, title, name, value, type, !!closePreview);
    const preview = proposalPreview(proposal, { assets: [...snapshot!.assets, ...snapshot!.related_assets], classes: snapshot!.classes, occasions: snapshot!.occasions });
    if (preview.subject || preview.lines.length || preview.changes.length) {
      const change = el('div', undefined, body); change.className = 'yours-change-preview'; change.dataset.yoursProposalPreview = proposal.id;
      if (preview.subject) link(change, preview.subject.name, preview.subject.href);
      for (const line of preview.lines) el('p', line, change);
      for (const difference of preview.changes) {
        const pair = el('div', undefined, change); pair.className = 'yours-change-pair';
        for (const [title, value] of [[difference.current_label, difference.current], [difference.proposed_label, difference.proposed]]) {
          const side = el('div', undefined, pair); el('h4', `${title}:`, side); el('p', value, side);
        }
      }
    }
    const why = yoursDisclosure(body, 'Why suggested'); why.dataset.yoursDisclosure = `proposal:${proposal.id}:why`;
    why.open = openDisclosures.get(why.dataset.yoursDisclosure) ?? false;
    why.querySelector('summary')!.dataset.yoursFocus = 'why-suggested';
    el('p', proposal.explanation, why);
    el('small', proposalWhyLine(proposal), why);
    for (const source of proposal.sources) if (!sourceLink(body, source)) el('small', proposalSourceWords(source), body);
    if (closePreview) {
      const placement = body.querySelector<HTMLElement>('[data-yours-sphere]');
      if (placement) body.append(placement);
    }
    if (proposal.kind === 'last_done') { const date = draftField('Actual last-done date', `proposal-${proposal.id}-date`, '', 'date');
      button(footer ?? item, 'Save date', () => change({ action: 'occurrence.last_done', id: String(proposal.payload.occurrence_id), on: date.value }));
      button(footer ?? item, 'I don’t know', () => change({ action: 'occurrence.last_done', id: String(proposal.payload.occurrence_id), on: null })); return;
    }
    if (proposal.kind === 'completion') {
      const date = draftField('Actual service date', `completion-${proposal.id}-date`, String(proposal.payload.on ?? ''), 'date');
      const reading = proposal.payload.unit ? draftField(`Service reading (${proposal.payload.unit})`, `completion-${proposal.id}-reading`, String(proposal.payload.reading ?? ''), 'number') : null;
      if (reading) reading.step = 'any';
      button(footer ?? item, 'Confirm service details', () => write(async () => {
        if (!date.value || reading && !reading.value.trim()) throw new Error('Enter the actual service date and reading');
        await options.change({ action: 'proposal.edit', id: proposal.id, payload: { ...proposal.payload, on: date.value, ...(reading ? { reading: Number(reading.value) } : {}) } });
        return options.change({ action: 'proposal.accept', ids: [proposal.id] });
      }));
      button(footer ?? item, 'I don’t know', () => change({ action: 'proposal.dismiss', id: proposal.id, code: 'not_this_one' })); return;
    }
    if (proposal.kind === 'habit') { link(footer ?? item, 'Review standing task in Contracts', '#contracts'); return; }
    const actions = footer ?? yoursActions(item);
    if (proposal.kind === 'trip') button(actions, 'Choose travellers', () => open({ type: 'trip', proposal })).className = 'yours-primary';
    else button(actions, proposal.kind === 'asset' ? 'Add asset' : proposal.kind === 'schedule' ? 'Apply reminder change'
      : proposal.kind === 'rule' ? proposal.payload.apply_class === true ? 'Apply template' : 'Switch on'
        : proposal.kind === 'goal' ? 'Mark reached' : 'Accept',
    () => change({ action: 'proposal.accept', ids: [proposal.id] }), 'accept-proposal').className = 'yours-primary';
    if (proposal.kind !== 'goal') button(actions, 'Review change', loadEditor(async () => {
      if (proposal.kind === 'asset') return { type: 'asset', proposal };
      if (proposal.kind === 'recall') return { type: 'recall', proposal };
      if (proposal.kind === 'ranking' || proposal.kind === 'relation') return { type: 'learning', proposal };
      if (proposal.kind === 'trip') return { type: 'trip', proposal };
      if (proposal.kind === 'occasion') return { type: 'occasion', occasion: proposal.payload.occasion as Occasion, proposal };
      if (proposal.kind === 'link' || proposal.kind === 'merge') return { type: 'relation', proposal };
      if (proposal.kind === 'close') return { type: 'close', proposal };
      if (proposal.kind === 'rule' || proposal.kind === 'schedule') {
        if (typeof proposal.payload.occasion_id === 'string') {
          const occasion = snapshot?.occasions.find(row => row.id === proposal.payload.occasion_id) ?? (await options.read({ occasion_id: proposal.payload.occasion_id })).occasions[0];
          if (!occasion) throw new Error('Occasion not found. Refresh this proposal.');
          const original = occasion.rules.find(row => row.id === proposal.payload.rule_id);
          const rule = proposal.kind === 'rule' ? proposal.payload.rule as AssetRule : original && { ...original, schedule: proposal.payload.schedule as AssetRule['schedule'] };
          if (!rule) throw new Error('Rule not found. Refresh this proposal.');
          return { type: 'occasion_rule', occasion, rule, proposal };
        }
        const id = String(proposal.payload.asset_id); const asset = snapshot?.assets.find(row => row.id === id) ?? (await options.read({ asset_id: id })).assets[0];
        if (!asset) throw new Error('Asset not found. Refresh this proposal.');
        if (proposal.payload.apply_class === true) return { type: 'class', preset: snapshot!.classes.find(row => row.id === proposal.payload.class_id)! };
        const original = asset.rules.find(row => row.id === proposal.payload.rule_id);
        const rule = proposal.kind === 'rule' ? proposal.payload.rule as AssetRule : original && { ...original, schedule: proposal.payload.schedule as AssetRule['schedule'] };
        if (!rule) throw new Error('Rule not found. Refresh this proposal.');
        return { type: 'rule', asset, rule, proposal };
      }
    }));
    button(actions, proposal.kind === 'goal' ? 'Not yet' : 'Not now', () => change({ action: 'proposal.dismiss', id: proposal.id, code: 'not_now' }));
    const more = yoursMenu(actions, proposal.title, ['proposal', proposal.id]);
    button(more, proposal.kind === 'asset' ? 'Not an asset' : 'Not this one', () => change({ action: 'proposal.dismiss', id: proposal.id, code: proposal.kind === 'asset' ? 'not_an_asset' : 'not_this_one' }));
    button(more, 'Never this kind', () => change({ action: 'proposal.dismiss', id: proposal.id, code: 'never_this_kind' }));
    if (proposal.subject?.collection === 'asset' && proposal.kind !== 'goal') button(more, 'That’s wrong', loadEditor(async () => { const asset = snapshot?.assets.find(asset => asset.id === proposal.subject!.id) ?? (await options.read({ asset_id: proposal.subject!.id })).assets[0];
      if (asset) return { type: 'asset', asset, correction: proposal }; else throw new Error('Asset not found. Refresh this proposal.'); }));
    if (proposal.kind === 'recall') button(more, 'That’s wrong', loadEditor(async () => {
      const review = await options.read({ episode_id: String(proposal.payload.episode_id), include_derived: true });
      const episode = review.episodes[0];
      if (!episode) throw new Error('The precedent is unavailable');
      return { type: 'episode', episode, context: review.episode_context?.[episode.id], correction: proposal };
    }));
    button(more, 'Delete proposal', () => { if (!doc.defaultView?.confirm || doc.defaultView.confirm('Delete this proposal?')) return change({ action: 'proposal.delete', id: proposal.id }); }, undefined, 'delete').classList.add('yours-danger');
    if (proposal.merchant) button(more, `Stop proposing ${proposal.merchant}`, () => change({ action: 'merchant.stop', merchant: proposal.merchant! }));
  };

  const assetIdentity = (asset: Asset, result: YoursSnapshot): string =>
    [result.classes.find(preset => preset.id === asset.class_id)?.name ?? asset.class_id, ASSET_STATUS_WORDS[asset.status]]
      .filter(Boolean).join(' · ');

  const renderAssetSummary = (parent: HTMLElement, asset: Asset, result: YoursSnapshot, compact = false) => {
    const summary = result.asset_summaries?.find(row => row.asset_id === asset.id);
    if (compact && asset.sync_state === 'live' && asset.status === 'active' && summary
      && !summary.open_tasks && !summary.active_rules && !summary.next_due && !summary.missing.length) return;
    mountAssetSummary(parent, asset, summary, fact => {
      const [kind, field] = fact.path.split('.');
      open({ type: kind === 'dates' ? 'date' : kind === 'readings' ? 'reading' : 'condition', asset, field: field! },
        { key: `missing:${asset.id}:${fact.path}`, asset_id: asset.id, scope: JSON.stringify(['asset', asset.id]) });
    });
  };

  const connectWorkspaceSelection = (roster: HTMLElement, pane: HTMLElement, controls: ReadonlyMap<string, HTMLButtonElement>,
    renderPreview: (id: string | undefined, closePreview: () => void) => void, beforeChange?: (next?: string) => boolean,
    focusCompact?: (row: HTMLButtonElement, reviewing: boolean) => void) => {
    if (previewId && !controls.has(previewId)) previewId = undefined;
    const visible = (control: HTMLButtonElement) => !control.closest('details:not([open])');
    const updateTabStops = (focusedId = previewId) => {
      const current = focusedId === undefined ? undefined : controls.get(focusedId);
      const tabStops = new Map<Element | null, HTMLButtonElement>();
      for (const control of controls.values()) {
        const group = control.closest('details');
        if (visible(control) && (control === current || !tabStops.has(group))) tabStops.set(group, control);
      }
      for (const [id, control] of controls) {
        control.tabIndex = focusCompact || control === tabStops.get(control.closest('details')) ? 0 : -1;
        if (id === previewId) control.setAttribute('aria-current', 'true');
        else control.removeAttribute('aria-current');
      }
    };
    const repaint = (focusedId = previewId) => {
      updateTabStops(focusedId);
      pane.replaceChildren();
      pane.hidden = controls.size === 0;
      renderPreview(previewId, closePreview);
    };
    const closePreview = () => {
      if (!previewId || busy || beforeChange?.() === false) return;
      const previous = previewId;
      previewId = undefined;
      repaint(previous);
      const row = controls.get(previous);
      if (focusCompact && row) focusCompact(row, false);
      else focusListTarget(row);
    };
    const select = (id: string) => {
      const control = controls.get(id);
      if (busy || !control || !visible(control)) return;
      if (id !== previewId) {
        if (beforeChange?.(id) === false) { if (previewId) focusListTarget(controls.get(previewId)); return; }
        previewId = id;
        repaint();
      }
      if (focusCompact) focusCompact(control, true);
      else {
        focusListTarget(control);
        control.scrollIntoView({ block: 'nearest' });
      }
    };
    const escapePreview = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !previewId || busy) return;
      event.preventDefault();
      closePreview();
    };
    roster.addEventListener('keydown', event => {
      escapePreview(event);
      if (focusCompact || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const rows = [...controls].filter(([, control]) => visible(control));
      const index = rows.findIndex(([, control]) => control === event.target);
      if (index < 0) return;
      event.preventDefault();
      const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) select(next[0]);
    });
    pane.addEventListener('keydown', escapePreview);
    repaint();
    return { select };
  };

  const showAvailability = (parent: HTMLElement, entry: YoursAssetLendingAvailability) => {
    el('p', assetAvailabilityWords(entry), parent).className = 'yours-muted';
    if (entry.status === 'blocked') el('p', entry.reason, parent);
  };
  const reserveCheckedAsset = (
    parent: HTMLElement, asset: Asset, dates: YoursAssetReservationDates, entry: YoursAssetLendingAvailability,
  ) => {
    if (entry.status === 'blocked') return;
    button(parent, 'Reserve for these dates', origin => open({
      type: 'reservation', asset, pickupOn: dates.pickup_on, dueOn: dates.due_on,
    }, origin), `reserve-checked-asset:${asset.id}`).setAttribute('aria-label', `Reserve ${asset.name} for these dates`);
  };
  const renderAssetWorkspace = (listParent: HTMLElement, pane: HTMLElement, assets: readonly Asset[], result: YoursSnapshot) => {
    const loans = new Map(result.asset_open_loans?.map(loan => [loan.asset_id, loan]));
    const lending = lendingSearchFor(result);
    const availability = new Map(lending?.entries.map(entry => [entry.asset_id, entry]));
    const roster = el('div', undefined, listParent);
    roster.dataset.yoursAssetRoster = '';
    roster.setAttribute('role', 'group');
    roster.setAttribute('aria-label', 'Asset list');
    const controls = new Map<string, HTMLButtonElement>();
    const renderPreview = (id: string | undefined, closePreview: () => void) => {
      const asset = assets.find(row => row.id === id);
      pane.dataset.yoursAssetPreview = asset?.id ?? '';
      if (!asset) {
        delete pane.dataset.yoursFocusScope;
        yoursEmpty(pane, lending ? 'Select an asset to see its availability.' : 'Select an asset to see what needs attention.');
        return;
      }
      pane.dataset.yoursFocusScope = JSON.stringify(['asset', asset.id]);
      const header = el('header', undefined, pane); header.className = 'yours-preview-header';
      const title = el('div', undefined, header);
      el('h3', asset.name, title);
      el('p', assetIdentity(asset, result), title).className = 'yours-muted';
      button(header, 'Close preview', closePreview, 'close-preview');
      const body = el('div', undefined, pane); body.className = 'yours-preview-body';
      const entry = availability.get(asset.id);
      const loan = loans.get(asset.id);
      if (entry) showAvailability(body, entry);
      else if (loan) el('p', loanSummary(loan), body);
      else renderAssetSummary(body, asset, result);
      const moreFacts = body.querySelector<HTMLDetailsElement>('[data-yours-more-facts]');
      if (moreFacts) {
        moreFacts.dataset.yoursDisclosure = `missing-facts:${asset.id}`;
        moreFacts.open = openDisclosures.get(moreFacts.dataset.yoursDisclosure) ?? false;
        moreFacts.querySelector('summary')!.dataset.yoursFocus = 'more-missing-facts';
      }
      placementChip(body, { collection: 'asset', id: asset.id });
      const actions = yoursActions(pane); actions.classList.add('yours-preview-actions');
      if (lending && entry) reserveCheckedAsset(actions, asset, lending.dates, entry);
      const openAsset = link(actions, 'Open asset', `#yours/asset/${encodeURIComponent(asset.id)}`);
      openAsset.className = 'yours-button';
      openAsset.dataset.yoursOpenAsset = '';
      openAsset.dataset.yoursFocus = 'open-preview-asset';
    };

    const summaries = new Map(result.asset_summaries?.map(summary => [summary.asset_id, summary]));
    for (const asset of assets) {
      const row = el('article', undefined, roster);
      row.dataset.yoursAsset = asset.id;
      const trigger = button(el('h3', undefined, row), '', () => selection.select(asset.id), `preview-asset:${asset.id}`);
      trigger.className = 'yours-asset-roster-row';
      trigger.dataset.yoursPreviewAsset = '';
      trigger.setAttribute('aria-label', asset.name);
      trigger.setAttribute('aria-controls', ASSET_PREVIEW_ID);
      trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
      el('strong', asset.name, trigger).title = asset.name;
      const summary = summaries.get(asset.id);
      const due = summary?.next_due;
      const loan = loans.get(asset.id);
      const attention = asset.sync_state !== 'live' ? 'Source unavailable'
        : due?.state === 'overdue' ? (due.estimated ? 'Estimated overdue' : 'Overdue')
        : summary?.missing.length ? 'Missing facts' : '';
      const entry = availability.get(asset.id);
      if (entry) {
        const words = assetAvailabilityWords(entry);
        el('span', words, trigger).className = 'yours-roster-attention';
        trigger.setAttribute('aria-description', entry.status === 'blocked' ? entry.reason : words);
      } else if (attention) el('span', attention, trigger).className = 'yours-roster-attention';
      const sphere = sphereLabel(placementFor({ collection: 'asset', id: asset.id })?.sphere);
      if (loan) {
        const borrower = loanBorrowerWords(loan);
        el('small', borrower, trigger).title = borrower;
        el('small', `${loanDueWords(loan)} · ${sphere}`, trigger);
        trigger.setAttribute('aria-description', `${loanSummary(loan)} · ${sphere}`);
      } else el('small', `${assetIdentity(asset, result)} · ${sphere}`, trigger);
      controls.set(asset.id, trigger);
    }
    const selection = connectWorkspaceSelection(roster, pane, controls, renderPreview);
  };

  const renderPursuitWorkspace = (toolbar: HTMLElement, index: HTMLElement, pane: HTMLElement, result: YoursSnapshot) => {
    const pursuits = result.assets;
    const byId = new Map(pursuits.map(pursuit => [pursuit.id, pursuit]));
    const goals = new Map(result.goal_progress?.map(goal => [goal.pursuit_id, goal]));
    const factsFor = (asset: Asset) => pursuitFacts(asset, 'line', goals.get(asset.id));
    const shown = (asset: Asset) => matchesSphere({ collection: 'asset', id: asset.id });
    const ended = endedPursuits(pursuits);
    const scopedEnded = ended.filter(shown);
    const picked = previewId === undefined ? undefined : byId.get(previewId);
    const previousSection = showingEndedPursuits;
    if (picked && shown(picked)) showingEndedPursuits = !pursuitActive(picked);
    const moved = showingEndedPursuits !== previousSection;
    if (moved && compactReview()) compactListScroll = undefined;
    const rows = showingEndedPursuits ? scopedEnded.map(asset => ({ asset, depth: 0 }))
      : pursuitTree(pursuits).filter(({ asset }) => shown(asset));
    const roster = el('div', undefined, index); roster.dataset.yoursPursuitRoster = '';
    roster.id = 'recued-yours-pursuit-outline';
    roster.setAttribute('role', 'group'); roster.setAttribute('aria-label', 'Pursuit outline');

    if (ended.length || showingEndedPursuits) {
      const sections = el('div', undefined, toolbar); sections.className = 'yours-pursuit-sections';
      sections.setAttribute('role', 'group'); sections.setAttribute('aria-label', 'Pursuit state');
      const sectionButton = (label: string, showEnded: boolean) => {
        const switchSection = button(sections, label, () => {
          if (showingEndedPursuits === showEnded) return;
          showingEndedPursuits = showEnded;
          previewId = undefined; compactListScroll = undefined; lastReviewFocus = undefined;
          if (queueErrorId) setError('');
          render();
          const nextRoster = workspaceRoster();
          if (nextRoster) restoreListScroll(nextRoster, { top: 0, left: 0 });
          restoreListScroll(scrollHost, { top: 0, left: 0 });
        }, showEnded ? 'ended-pursuits' : 'active-pursuits');
        switchSection.setAttribute('aria-pressed', String(showingEndedPursuits === showEnded));
        switchSection.setAttribute('aria-controls', roster.id);
      };
      sectionButton('Active', false);
      sectionButton(`Ended · ${scopedEnded.length}`, true);
    }

    const state = showingEndedPursuits ? 'ended' : 'active';
    const list = yoursList(roster); list.dataset.yoursPursuits = state;
    if (!rows.length) yoursEmpty(list, sphereFilter ? `No ${state} pursuits match this sphere.`
      : showingEndedPursuits ? 'No ended pursuits.' : ended.length ? 'No active pursuits.' : 'Add a pursuit to get started.');
    const controls = new Map<string, HTMLButtonElement>();
    for (const { asset, depth } of rows) {
      const row = el('article', undefined, list); row.className = 'yours-pursuit'; row.dataset.yoursPursuit = asset.id;
      row.dataset.yoursFocusScope = JSON.stringify(['pursuit', asset.id]);
      if (depth) row.style.setProperty('--yours-pursuit-depth', String(Math.min(depth, 4)));
      const trigger = button(row, '', () => selection.select(asset.id), `preview-pursuit:${asset.id}`);
      trigger.className = 'yours-pursuit-roster-row'; trigger.dataset.yoursPreviewPursuit = asset.id;
      trigger.setAttribute('aria-label', asset.name);
      trigger.setAttribute('aria-controls', PURSUIT_PREVIEW_ID);
      if (!compactReview()) trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
      el('strong', asset.name, trigger);
      const parent = asset.belongs_to ? byId.get(asset.belongs_to) : undefined;
      const facts = factsFor(asset);
      const cue = facts.find(([name]) => name === 'Goal' || name === 'Progress')
        ?? facts.find(([name]) => name === 'Target date') ?? facts.find(([name]) => name === 'Target');
      const summary = [parent && `Part of ${parent.name}`,
        showingEndedPursuits ? pursuitEndingWords(asset) : cue && `${cue[0]} ${cue[1]}`].filter(Boolean).join(' · ');
      if (summary) {
        const meta = el('small', summary, trigger); meta.id = `recued-yours-pursuit-summary-${encodeURIComponent(asset.id)}`;
        if (parent) meta.dataset.yoursPursuitParent = parent.id;
        trigger.setAttribute('aria-describedby', meta.id);
      }
      controls.set(asset.id, trigger);
    }

    const selection = connectReviewWorkspace(index, roster, pane, controls, (id, closePreview) => {
      const asset = id === undefined ? undefined : byId.get(id);
      pane.dataset.yoursPursuitPreview = asset?.id ?? '';
      if (!asset) {
        delete pane.dataset.yoursFocusScope;
        yoursEmpty(pane, 'Select a pursuit to see its progress.');
        return;
      }
      pane.dataset.yoursFocusScope = JSON.stringify(['pursuit', asset.id]);
      const active = pursuitActive(asset);
      el('h3', asset.name, pane);
      const { header, body, footer, alert, back } = queueCardParts(pane, closePreview, compactReview() ? 'Back to pursuits' : undefined);
      const reviewActions = el('div', undefined, header); reviewActions.className = 'yours-pursuit-review-controls';
      reviewActions.append(back);
      if (active) {
        const more = yoursMenu(reviewActions, asset.name, ['pursuit', asset.id]);
        button(more, 'Add a part', () => open({ type: 'pursuit', pursuits, part_of: asset.id }), `part-pursuit-${asset.id}`)
          .setAttribute('aria-label', `Add a part to ${asset.name}`);
        button(more, 'Reached', () => endPursuit(asset, 'reached'), `reached-${asset.id}`);
        button(more, 'Let go', () => endPursuit(asset, 'let_go'), `let-go-${asset.id}`);
      }
      footer.prepend(alert);
      if (compactReview()) keepFocusAboveActions(pane, footer, true);
      const parent = asset.belongs_to ? byId.get(asset.belongs_to) : undefined;
      const context = [parent && `Part of ${parent.name}`, !active && pursuitEndingWords(asset)].filter(Boolean).join(' · ');
      if (context) el('p', context, body).className = 'yours-muted';
      const facts = factsFor(asset);
      const lastOn = result.pursuit_activity?.[asset.id]?.last_on;
      if (lastOn) facts.push(['Last worked on', yoursCalendarDate(lastOn)]);
      if (facts.length) {
        const first = ['Goal', 'Progress', 'Target', 'Target date', 'Last worked on'];
        const terms = el('dl', undefined, body); terms.className = 'yours-pursuit-facts';
        for (const [name, value] of [...first.flatMap(name => facts.filter(fact => fact[0] === name)), ...facts.filter(fact => !first.includes(fact[0]))]) {
          el('dt', name, terms); el('dd', value, terms);
        }
      } else if (active) yoursEmpty(body, 'No progress or target recorded.');
      if (active) {
        placementChip(body, { collection: 'asset', id: asset.id });
        button(footer, 'Edit', () => open({ type: 'pursuit', asset, pursuits }), `edit-pursuit-${asset.id}`, 'rename')
          .setAttribute('aria-label', `Edit ${asset.name}`);
      }
      const openPursuit = link(footer, 'Open pursuit', `#yours/asset/${encodeURIComponent(asset.id)}`);
      openPursuit.className = active ? 'yours-button yours-primary' : 'yours-button';
      openPursuit.dataset.yoursFocus = 'open-preview-pursuit';
      if (!active) {
        const bring = button(footer, 'Bring back', () => bringBack(asset), `bring-back-${asset.id}`);
        bring.className = 'yours-primary'; bring.setAttribute('aria-label', `Bring back ${asset.name}`);
      }
    });
    if (moved && previewId) return compactReview() ? pane.querySelector<HTMLElement>('h3') : controls.get(previewId);
  };

  const groupedProposals = (proposals: readonly ProactiveProposal[]) => PROPOSAL_LANES.map(([lane, title]) => ({
    lane, title, rows: proposals.filter(proposal => {
      if ((proposal.lane ?? 'other') !== lane) return false;
      const subject = proposal.subject ?? proposal.sources[0];
      return subject ? matchesSphere(subject) : !sphereFilter || sphereFilter === 'unsorted';
    }),
  })).filter(group => group.rows.length);

  const acceptProposalGroup = (host: HTMLElement, lane: typeof PROPOSAL_LANES[number][0], title: string, rows: readonly ProactiveProposal[]) => {
    if (lane === 'other' || rows.length < 2) return;
    const ids = rows.map(proposal => proposal.id);
    const menu = yoursMenu(host, title, ['proposal-group', lane]);
    const accept = button(menu, `Accept all ${ids.length} proposals`, () => {
      if (!leaveQueueItem()) return;
      return write(() => options.change({ action: 'proposal.accept', ids }), false, { proposalGroup: ids });
    }, `accept-proposal-group:${lane}`);
    if (queueConfirmation) accept.disabled = true;
  };

  const reconcileQueueSelection = (ids: readonly string[], handoff: QueueWriteHandoff | undefined) => {
    queueOrder = ids;
    const visible = new Set(ids);
    if (queueDraft && !visible.has(queueDraft.id)) { queueDraft = undefined; dirty = false; }
    if (handoff?.failed?.length) {
      const failed = handoff.failed.find(item => item.id === previewId && visible.has(item.id))
        ?? (previewId === handoff.selected ? handoff.failed.find(item => visible.has(item.id)) : undefined);
      if (failed) { previewId = failed.id; handoff.moved = true; }
      setError(failed?.reason ?? handoff.failed.map(item => item.reason).join(' '), failed?.id);
    } else if (handoff?.from && previewId === handoff.selected && !visible.has(handoff.from)) {
      const at = handoff.order.indexOf(handoff.from);
      previewId = handoff.order.slice(at + 1).find(id => visible.has(id))
        ?? handoff.order.slice(0, Math.max(0, at)).reverse().find(id => visible.has(id)) ?? queueOrder[0];
      handoff.moved = true;
    }
    if (compactReview() && handoff?.moved && !handoff.failed?.length) {
      lastReviewFocus = previewId;
      previewId = undefined;
    }
  };

  const connectReviewWorkspace = (index: HTMLElement, roster: HTMLElement, pane: HTMLElement, controls: ReadonlyMap<string, HTMLButtonElement>,
    renderPreview: (id: string | undefined, closePreview: () => void) => void) => {
    const compact = compactReview();
    return connectWorkspaceSelection(roster, pane, controls, (id, closePreview) => {
      const reviewing = compact && id !== undefined;
      root.dataset.yoursQueueReview = String(reviewing);
      index.hidden = reviewing;
      if (compact) pane.hidden = !reviewing;
      renderPreview(id, closePreview);
      paintStatus();
    }, next => {
      const keepDraft = (compact && next === undefined) || (!!next && queueDraft?.id === next);
      if (!leaveQueueItem(keepDraft)) return false;
      if (compact && next) compactListScroll ??= readListScroll(scrollHost);
      return true;
    }, compact ? (row, reviewing) => {
      lastReviewFocus = row.dataset.yoursPreviewPursuit ?? queueRowId(row);
      if (reviewing) {
        restoreListScroll(scrollHost, { top: 0, left: 0 });
        focusListTarget(pane.querySelector('h3'));
      } else {
        focusListTarget(row);
        if (compactListScroll) restoreListScroll(scrollHost, compactListScroll);
        else row.scrollIntoView({ block: 'nearest' });
        compactListScroll = undefined;
      }
    } : undefined);
  };

  const reviewQueueFocus = (pane: HTMLElement, handoff: QueueWriteHandoff | undefined) => handoff?.moved
    ? (compactReview() && previewId ? pane.querySelector<HTMLElement>('h3') : queueRow(previewId ?? lastReviewFocus)) ?? queueFilter()
    : undefined;

  const renderProposalWorkspace = (index: HTMLElement, pane: HTMLElement, result: YoursSnapshot,
    groups: ReturnType<typeof groupedProposals>, handoff?: QueueWriteHandoff) => {
    const compact = !desktopQueue();
    const proposals = new Map(groups.flatMap(({ rows }) => rows.map(proposal => [proposal.id, proposal] as const)));
    const assets = new Map([...result.assets, ...result.related_assets].map(asset => [asset.id, asset.name]));
    const occasions = new Map(result.occasions.map(occasion => [occasion.id, occasion.title]));
    reconcileQueueSelection([...proposals.keys()], handoff);
    const roster = el('div', undefined, index); roster.dataset.yoursProposalRoster = '';
    roster.setAttribute('role', 'group'); roster.setAttribute('aria-label', 'Proposal queue');
    if (!proposals.size) yoursEmpty(roster, result.proposals.length ? 'No proposals match this sphere.'
      : proposalKind ? 'No proposals match this kind.' : 'No proposals waiting.');
    const controls = new Map<string, HTMLButtonElement>();
    for (const { lane, title, rows } of groups) {
      const group = el('section', undefined, roster); group.className = 'yours-queue-group';
      const heading = el('header', undefined, group);
      const label = el('h3', title, heading); label.id = `recued-yours-proposals-${lane}`; group.setAttribute('aria-labelledby', label.id);
      acceptProposalGroup(heading, lane, title, rows);
      const list = yoursList(group);
      for (const proposal of rows) {
        const trigger = button(list, '', () => selection.select(proposal.id), `preview-proposal:${proposal.id}`);
        trigger.dataset.yoursProposalRow = proposal.id; trigger.className = 'yours-queue-row';
        trigger.setAttribute('aria-controls', PROPOSAL_PREVIEW_ID);
        if (!compact) trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        trigger.setAttribute('aria-label', proposal.title);
        el('strong', proposal.title, trigger);
        const subject = proposal.subject?.collection === 'asset' ? assets.get(proposal.subject.id)
          : proposal.subject?.collection === 'occasion' ? occasions.get(proposal.subject.id) : undefined;
        const source = proposal.merchant ?? (proposal.sources[0] ? proposalSourceWords(proposal.sources[0]) : undefined);
        const detail = [proposal.kind.replaceAll('_', ' '), subject === proposal.title ? undefined : subject, source].filter(Boolean).join(' · ');
        const meta = el('small', detail, trigger); meta.id = `recued-yours-proposal-meta-${encodeURIComponent(proposal.id)}`;
        trigger.setAttribute('aria-describedby', meta.id);
        controls.set(proposal.id, trigger);
      }
    }
    const selection = connectReviewWorkspace(index, roster, pane, controls, (id, closePreview) => {
      const proposal = id === undefined ? undefined : proposals.get(id);
      pane.dataset.yoursProposalPreviewPane = proposal?.id ?? '';
      if (proposal) renderProposal(pane, proposal, closePreview);
      else yoursEmpty(pane, 'Select a proposal to review its changes.');
    });
    return reviewQueueFocus(pane, handoff);
  };

  const renderDueWorkspace = (index: HTMLElement, pane: HTMLElement, result: YoursSnapshot,
    groups: ReturnType<typeof groupDueOccurrences>, handoff?: QueueWriteHandoff) => {
    const occurrences = new Map(groups.flatMap(({ rows }) => rows.map(item => [item.id, item] as const)));
    reconcileQueueSelection([...occurrences.keys()], handoff);
    const roster = el('div', undefined, index); roster.dataset.yoursDueRoster = '';
    roster.setAttribute('role', 'group'); roster.setAttribute('aria-label', 'Due queue');
    if (!occurrences.size) yoursEmpty(roster, result.occurrences.length
      ? 'No items match this sphere.' : 'Nothing is due. Tasks and notices from your rules appear here when they come up.');
    const controls = new Map<string, HTMLButtonElement>();
    for (const { title, rows } of groups) {
      const group = el('section', undefined, roster); group.className = 'yours-queue-group'; group.setAttribute('aria-label', title);
      el('h3', title, el('header', undefined, group));
      const list = yoursList(group);
      for (const item of rows) {
        const trigger = button(list, '', () => selection.select(item.id), `preview-due:${item.id}`);
        trigger.className = 'yours-queue-row'; trigger.dataset.yoursDueRow = item.id;
        trigger.setAttribute('aria-controls', DUE_PREVIEW_ID);
        if (!compactReview()) trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        trigger.setAttribute('aria-label', item.title);
        el('strong', item.title, trigger);
        const detail = item.question ? 'Question · Last-done date unknown' : item.commitment ? `Task · ${taskDueWords(item.commitment)}`
          : item.due_on ? `Notice · ${dueOnText(item.due_on)}` : 'Notice';
        const meta = el('small', detail, trigger); meta.id = `recued-yours-due-meta-${encodeURIComponent(item.id)}`;
        trigger.setAttribute('aria-describedby', meta.id);
        controls.set(item.id, trigger);
      }
    }
    const selection = connectReviewWorkspace(index, roster, pane, controls, (id, closePreview) => {
      const item = id === undefined ? undefined : occurrences.get(id);
      pane.dataset.yoursDuePreview = item?.id ?? '';
      if (item) renderOccurrence(pane, item, closePreview);
      else yoursEmpty(pane, 'Select an item to see its deadline and actions.');
    });
    return reviewQueueFocus(pane, handoff);
  };

  const renderOccasion = (parent: HTMLElement, occasion: Occasion, result: YoursSnapshot, day: string, closePreview?: () => void) => {
    const item = closePreview ? card(parent, occasion.title, { collection: 'occasion', id: occasion.id }) : el('article', undefined, parent);
    if (!closePreview) {
      item.className = 'yours-occasion-detail';
      item.setAttribute('aria-label', occasion.title);
      item.dataset.yoursFocusScope = JSON.stringify(['occasion', occasion.id]);
    }
    item.classList.add('yours-event'); item.dataset.yoursOccasion = occasion.id;
    const { header, body, footer, alert } = closePreview ? queueCardParts(item, closePreview, compactReview() ? 'Back to occasions' : undefined)
      : { header: undefined, body: el('div', undefined, item), footer: undefined, alert: undefined };
    if (!closePreview) body.className = 'yours-occasion-summary';
    if (footer && alert) footer.prepend(alert);
    if (footer && compactReview()) keepFocusAboveActions(item, footer, true);
    const next = occasionNextDate(occasion, day);
    const waiting = result.occasion_next === true ? occasionWaitingForNext(occasion, day) : undefined;
    const needsDate = !!waiting && !occasion.muted;
    const held = result.occasion_events?.[occasion.id];
    const calendar = result.settings.occasion_calendar;
    const inChosenCalendar = occasion.in_calendar === true && calendar && !occasion.source && occasion.source_active !== false
      && !(calendar.keeps_private === false && occasionIsPrivate(occasion));
    const calendarStatus = held ? (held.error ? `not in ${held.name} yet: ${held.error}`
      : held.appointment ? occasionHeldFrom(held) : `in ${held.name}`)
      : result.occasion_calendar_events === true ? (inChosenCalendar && next ? `waiting for ${calendar.name}` : 'in Recued only') : undefined;
    const event = result.occasion_context?.[occasion.id]?.event;
    if (closePreview) {
      const timing = el('div', undefined, body);
      el('p', `${next ? `Next ${yoursCalendarDate(next)}` : waiting ? `Last ${yoursCalendarDate(waiting)}` : 'No upcoming date'}${
      occasion.time && next ? ` at ${occasion.time}${occasion.time_zone ? ` ${zoneName(occasion.time_zone, next)}` : ''}` : ''}${
      occasion.time && next && occasion.alert_minutes !== undefined && result.occasion_alert === true ? ` · alert ${occasionAlertWords(occasion.alert_minutes)}` : ''}${
      occasion.after_each === true ? ' · when the last one says' : ''}${occasion.muted ? ' · muted' : ''}${
      calendarStatus ? ` · ${calendarStatus}` : ''}${result.occasion_privacy === true && occasionIsPrivate(occasion) ? ' · private' : ''}`, timing).className = 'yours-event-date';
      timing.className = 'yours-occasion-timing';
      const placement = body.querySelector<HTMLElement>('[data-yours-sphere]');
      if (placement) timing.append(placement);
    }
    if (occasion.id === selectedOccasion) {
      if (held?.appointment) {
        const appointment = section(item, 'Appointment'); appointment.setAttribute(YOURS_OCCASION_APPOINTMENT_ATTR, occasion.id);
        body.append(appointment);
        const at = held.appointment.is_all_day
          ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(held.appointment.start_at)
          : new Intl.DateTimeFormat(undefined, { timeZone: occasion.time_zone, month: 'short', day: 'numeric', year: 'numeric',
              hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(held.appointment.start_at);
        el('p', `${held.appointment.title}, ${at}`, appointment).className = 'yours-event-date';
        el('p', held.appointment.organizer ? `Invite from ${held.appointment.organizer} in ${held.name}` : `Follows an event in ${held.name}`, appointment);
        if (held.appointment.booking) el('p', `Its booking: ${held.appointment.booking}`, appointment);
      } else {
        const when = next ? `Next ${yoursCalendarDate(next)}${occasion.time ? ` at ${occasion.time}${occasion.time_zone ? ` ${zoneName(occasion.time_zone, next)}` : ''}` : ''}`
          : waiting ? `Last visit ${yoursCalendarDate(waiting)}` : 'No upcoming date';
        el('p', when, body).className = 'yours-event-date';
      }
      const facts = [occasion.people.map(holderName).join(', '), occasion.where?.name,
        result.occasion_privacy ? occasionIsPrivate(occasion) ? 'Private' : 'Shown by name' : undefined,
        occasion.after_each ? 'Ask after each visit' : occasion.source_next_on === undefined ? 'Every year' : undefined,
        occasion.muted ? 'Muted' : undefined].filter(Boolean);
      if (facts.length) el('p', facts.join(' · '), body).className = 'yours-occasion-facts';
      const calendarLine = el('div', undefined, body); calendarLine.className = 'yours-occasion-calendar';
      if (!held?.appointment) {
        const location = held?.error ? `Calendar sync failed for ${held.name}. ${held.error}`
          : held ? `Calendar · ${held.name}` : occasion.source ? 'Date from a linked record'
          : event?.adopted ? 'Follows a calendar event'
          : inChosenCalendar && next ? `Waiting for ${calendar.name}`
          : inChosenCalendar && needsDate ? `Next visit will go in ${calendar.name}` : 'Recued only';
        el('span', location, calendarLine);
      }
      if (event) openCalendarEvent(calendarLine, event);
      if (occasion.time && next && result.occasion_alert && occasion.alert_minutes !== undefined && !occasion.muted) {
        const owner = held && !held.error && !held.appointment && !event?.adopted && inChosenCalendar ? 'Calendar' : 'Recued';
        el('span', `${owner} alert · ${occasionAlertWords(occasion.alert_minutes)}`, calendarLine);
      }
    }
    // Both answer buttons refer to this particular visit.
    if (needsDate) {
      const ask = el('div', undefined, body); ask.setAttribute(YOURS_OCCASION_NEXT_ATTR, occasion.id);
      el('p', 'When is the next one?', ask).className = 'yours-event-date';
      const fields = el('div', undefined, ask); fields.className = 'yours-occasion-date-fields';
      const dateName = `occasion-next-${occasion.id}`;
      const nextField = (title: string, name: string, value: string, type: 'date' | 'time') => footer
        ? queueField(fields, occasion.id, title, name, value, type, true)
        : label(fields, title, name, value, type, true);
      const on = nextField('Date of the next one', dateName, '', 'date');
      const at = nextField('Time (optional)', `${dateName}-time`, occasion.time ?? '', 'time');
      on.min = day;
      const answers = footer ?? yoursActions(ask); const savedFields = [on.name, at.name];
      const answer = (value: string | null) => write(async () => {
        const revision = occasionReview(occasion.id).revision;
        try {
          return await options.change({ action: 'occasion.next', id: occasion.id, expected_last_on: waiting!,
            expected_revision: revision, on: value, ...(value ? { time: at.value || null } : {}) });
        } catch (cause) {
          if (classifyRpcError(cause).code !== 'resource_changed') throw cause;
          return { message: 'The visit changed while this question was open. Review the current date.' };
        }
      }, false, { savedFields });
      button(answers, 'Save next date', () => {
        if (!isAssetDate(on.value) || on.value < day) {
          showError('Choose today or a later date, or select No next one.', footer ? occasion.id : undefined);
          on.focus();
          return;
        }
        return answer(on.value);
      }, `${dateName}-save`).className = 'yours-primary';
      button(answers, 'No next one', () => answer(null), `${dateName}-none`);
    }
    if (closePreview && occasion.people.length) el('p', occasion.people.map(id => holderName(id)).join(', '), body);
    if (occasion.source_active === false) el('p', 'Its source was removed or hidden. Reminders are suspended.', body);
    const actions = footer ?? yoursActions(body);
    const editOccasion = () => open({ type: 'occasion', occasion });
    const addReminder = occasion.source_next_on !== undefined && !occasion.source ? 'Add reminder' : 'Add habit';
    const addRule = () => open({ type: 'occasion_rule', occasion });
    const openOccasion = (host: HTMLElement) => {
      const hash = `#yours/occasions/occasion/${encodeURIComponent(occasion.id)}`;
      const record = link(host, 'Open occasion', hash);
      record.className = 'yours-button'; record.dataset.yoursFocus = 'open-preview-occasion';
      keepDraftOnRecordLink(record, occasion.id, hash);
    };
    if (footer && !needsDate) openOccasion(footer);
    if (!footer || !needsDate) {
      const edit = button(actions, 'Edit occasion', editOccasion);
      if (!footer && !needsDate) edit.className = 'yours-primary';
    }
    if (!footer) button(actions, addReminder, addRule);
    const menu = yoursMenu(header ?? actions, occasion.title, ['occasion', occasion.id]);
    if (footer) {
      if (needsDate) {
        openOccasion(menu);
        button(menu, 'Edit occasion', editOccasion);
      }
      button(menu, addReminder, addRule);
    }
    button(menu, 'Delete occasion', () => {
      const floor = occasion.rules.some(rule => rule.enabled && rule.consequence === 'floor');
      const effect = event?.adopted || held?.appointment ? 'The original calendar event will stay.'
        : event || inChosenCalendar ? 'Its upcoming calendar event will also be removed.' : 'Its reminders will stop.';
      const question = floor ? 'Confirm removing this safety, legal or travel clock?' : `Delete “${occasion.title}” and its reminders?`;
      if (doc.defaultView?.confirm && !doc.defaultView.confirm(`${question} ${effect}`)) return;
      return change({ action: 'occasion.delete', id: occasion.id, expected_revision: occasionReview(occasion.id).revision, confirm_floor_delete: floor });
    }).className = 'yours-danger';
    const occurrences = result.occurrences.filter(row => row.subject_kind === 'occasion' && row.asset_id === occasion.id);
    const reminders = section(closePreview ? body : item, closePreview ? 'Reminders' : 'Recued reminders');
    if (!closePreview) reminders.classList.add('yours-occasion-reminders');
    if (!occasion.rules.length && !occurrences.length) el('p', 'No reminders set.', reminders).className = 'yours-muted';
    for (const rule of occasion.rules) {
      const title = rule.title === occasion.title ? (occasion.source_next_on !== undefined && !occasion.source ? 'Reminder' : 'Annual reminder') : rule.title;
      const kind = rule.reaction.occurrence === 'action' ? 'Task' : 'Notice';
      const standard = !closePreview && rule.title === occasion.title;
      const row = card(reminders, standard ? kind : title, undefined, ['occasion-rule', occasion.id, rule.id]);
      row.setAttribute('aria-label', standard ? kind : title);
      const timing = reminderTimingWords(rule.schedule, rule.expiry_policy);
      const offset = rule.when.kind === 'expiry' ? rule.when.offset : undefined;
      if (offset) el('p', `Due ${ruleOffsetWords(offset)} before the occasion`, row);
      el('p', [standard ? undefined : kind, timing, !rule.enabled ? 'Disabled' : rule.muted ? 'Muted'
        : !rule.reaction.notify ? 'Notifications off' : undefined].filter(Boolean).join(' · '), row);
      const controls = yoursActions(row);
      button(controls, closePreview ? 'Edit occasion rule' : 'Edit reminder', () => open({ type: 'occasion_rule', occasion, rule }));
      const check = reminderCheck?.id === occasion.id && reminderCheck.rule === rule.id ? reminderCheck : undefined;
      const checking = !!check && !check.checked;
      const label = checking ? 'Check reminder' : rule.muted ? 'Resume' : 'Mute';
      const toggle = button(controls, label, () => {
        if (checking) return refresh(true);
        const needs = rule.consequence === 'floor' && !rule.muted;
        if (needs && doc.defaultView?.confirm && !doc.defaultView.confirm('Confirm stopping this safety, legal or travel clock?')) return;
        const expected = reminderRevision(occasion.id, rule.id);
        return write(async () => {
          const muted = !rule.muted;
          let refused: string | undefined;
          try {
            await options.change({ action: 'occasion.mute', id: occasion.id, rule_id: rule.id, muted, expected_rule: expected, confirm_floor_mute: needs });
          } catch (cause) {
            const failure = classifyRpcError(cause);
            if (failure.code === 'resource_changed') refused = 'This reminder changed. Review its latest settings.';
            else if (failure.kind === 'auth' || (failure.kind === 'error' && failure.code !== null)) throw cause;
          }
          // Re-read on success and after lost replies. A failed read offers only a check, never a blind retry.
          reminderCheck = { id: occasion.id, rule: rule.id, muted, ...(refused ? { refused } : {}) };
          return { message: '' };
        });
      }, 'occasion-reminder-toggle');
      const action = checking ? label : `${label} reminder`;
      toggle.setAttribute('aria-label', `${action} · ${title === 'Reminder' ? occasion.title : title}`);
      if (check) {
        const words = checking ? 'Could not verify this change. Check the reminder again.'
          : check.refused ?? (check.muted === rule.muted ? rule.muted ? 'Reminder muted.' : 'Reminder resumed.'
            : rule.muted ? 'Still muted. You can try again.' : 'Still active. You can try again.');
        const note = el('p', words, row); note.className = 'yours-reminder-result';
        note.setAttribute('role', checking || check.refused || check.muted !== rule.muted ? 'alert' : 'status');
        if (check.checked) reminderCheck = undefined;
      }
    }
    if (!closePreview && !result.phone_ready) {
      const delivery = el('p', 'Recued reminders reach only this app. ', reminders); delivery.className = 'yours-muted';
      link(delivery, 'Choose a phone channel', '#settings/notifications');
    }
    for (const occurrence of occurrences) renderOccurrence(reminders, occurrence, undefined, footer ? occasion.id : undefined);
    // The server reads the history and suggestions for the occasion's own address.
    if (occasion.id === selectedOccasion) {
      if (result.proposals.length) { const suggestions = section(item, 'Suggestions'); result.proposals.forEach(proposal => renderProposal(suggestions, proposal)); }
      const history = section(item, 'History'); result.episodes.forEach(episode => renderCitedEpisode(history, episode));
      if (!result.episodes.length) el('p', 'No episode of this occasion is recorded yet.', history);
    }
  };

  const renderOccasionWorkspace = (toolbar: HTMLElement, index: HTMLElement, pane: HTMLElement,
    result: YoursSnapshot, day: string, handoff?: QueueWriteHandoff) => {
    type OccasionRow = { occasion: Occasion; next: string | null };
    const upcoming: OccasionRow[] = []; const needsDate: OccasionRow[] = []; const undated: OccasionRow[] = [];
    for (const occasion of result.occasions) {
      if (!matchesSphere({ collection: 'occasion', id: occasion.id })) continue;
      const next = occasionNextDate(occasion, day);
      const waiting = result.occasion_next === true ? occasionWaitingForNext(occasion, day) : undefined;
      (next ? upcoming : waiting && !occasion.muted ? needsDate : undated).push({ occasion, next });
    }
    upcoming.sort((a, b) => a.next!.localeCompare(b.next!) || a.occasion.title.localeCompare(b.occasion.title));
    const occasions = new Map([...upcoming, ...needsDate, ...undated].map(({ occasion }) => [occasion.id, occasion] as const));
    reconcileQueueSelection([...occasions.keys()], handoff);
    if (handoff?.from && handoff.from === previewId && handoff.order.indexOf(previewId) !== queueOrder.indexOf(previewId)) {
      handoff.moved = true;
      if (compactReview()) compactListScroll = undefined;
    }
    const roster = el('div', undefined, index); roster.dataset.yoursOccasionRoster = '';
    roster.setAttribute('role', 'group'); roster.setAttribute('aria-label', 'Occasion list');
    if (!occasions.size) yoursEmpty(roster, result.occasions.length ? 'No occasions match this sphere.'
      : 'Add a yearly or one-time occasion. Birthdays also come from your contacts.');
    const controls = new Map<string, HTMLButtonElement>();
    for (const [title, rows] of [['Upcoming', upcoming], ['Needs a date', needsDate], ['No upcoming date', undated]] as const) {
      if (!rows.length) continue;
      const group = el('section', undefined, roster); group.className = 'yours-queue-group'; group.setAttribute('aria-label', title);
      el('h3', title, el('header', undefined, group));
      const list = yoursList(group);
      for (const { occasion, next } of rows) {
        const trigger = button(list, '', () => selection.select(occasion.id), `preview-occasion:${occasion.id}`);
        trigger.className = 'yours-queue-row'; trigger.dataset.yoursOccasionRow = occasion.id;
        trigger.setAttribute('aria-controls', OCCASION_PREVIEW_ID);
        if (!compactReview()) trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
        trigger.setAttribute('aria-label', occasion.title);
        el('strong', occasion.title, trigger);
        const past = occasion.source_next_on;
        const date = next ? yoursCalendarDate(next) : past && isAssetDate(past) && past < day ? `Last ${yoursCalendarDate(past)}` : '';
        const detail = occasion.muted ? (date ? `${date} · muted` : 'Muted') : date;
        if (detail) {
          const meta = el('small', detail, trigger); meta.id = `recued-yours-occasion-meta-${encodeURIComponent(occasion.id)}`;
          trigger.setAttribute('aria-describedby', meta.id);
        }
        controls.set(occasion.id, trigger);
      }
    }
    const followUp = needsDate[0];
    if (followUp) button(toolbar, `Needs a date · ${needsDate.length}`, () => {
      const row = controls.get(followUp.occasion.id);
      if (focusListTarget(row)) row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, 'occasion-needs-date');
    const selection = connectReviewWorkspace(index, roster, pane, controls, (id, closePreview) => {
      const occasion = id === undefined ? undefined : occasions.get(id);
      pane.dataset.yoursOccasionPreview = occasion?.id ?? '';
      if (occasion) renderOccasion(pane, occasion, result, day, closePreview);
      else yoursEmpty(pane, 'Select an occasion to see its date, reminders and calendar status.');
    });
    return reviewQueueFocus(pane, handoff);
  };

  const renderEpisodeDetail = (parent: HTMLElement, episode: EpisodeInput, result: YoursSnapshot) => {
    const id = episode.id!;
    const item = el('article', undefined, parent);
    item.className = 'yours-episode-detail'; item.dataset.yoursEpisode = id;
    item.dataset.yoursFocusScope = JSON.stringify(['episode', id]);
    const main = el('section', undefined, item); main.className = 'yours-episode-main';
    el('p', [episodeDateWords(episode.when), episode.where?.name].filter(Boolean).join(' · '), main).className = 'yours-event-date';
    const names = episodePeople(episode.people, contacts, options);
    const group = el('div', undefined, main); group.className = 'yours-episode-group';
    const renderPeople = () => {
      group.replaceChildren();
      if (episode.people.length) el('p', `With ${episode.people.map(names.label).join(', ')}`, group);
      episodeImpact(group, episode, result.episode_context?.[id], result, names.label);
    };
    renderPeople(); names.resolve(group, renderPeople);
    const actions = yoursActions(main);
    button(actions, 'Edit note', () => open({ type: 'episode', episode, notesOnly: true })).className = 'yours-primary';
    button(actions, 'Correct details', () => open({ type: 'episode', episode }));
    const notes = el('section', undefined, main); notes.className = 'yours-episode-note';
    el('h3', 'Notes', notes);
    el('p', episode.notes || 'No note yet.', notes).className = episode.notes ? '' : 'yours-muted';
    if (episode.reason) { el('h3', 'Reason', notes); el('p', episode.reason, notes); }
    const side = el('aside', undefined, item); side.className = 'yours-episode-side';
    el('h3', 'Record details', side);
    const status = episode.declined ? `Said no${episode.until ? ` until ${yoursCalendarDate(episode.until)}` : ''}`
      : episode.outcome === 'skipped' ? 'Skipped' : episode.outcome === 'done' ? 'Done' : undefined;
    const origin = episode.basis === 'declared' ? 'Your record' : episode.basis === 'derived' ? 'Confirmed by related records' : 'Inferred from related records';
    el('p', [status, origin].filter(Boolean).join(' · '), side);
    placementChip(side, { collection: 'episode', id });
    if (!result.episodes.some(row => row.id === id)) el('p', 'Assembled for this view. Kept only when you correct or annotate it, or a proposal cites it.', side).className = 'yours-muted';
    if (result.suppressions.some(row => row.kind === 'episode' && !row.of && row.value === id)) {
      const hidden = el('p', 'You hid this episode. ', side);
      link(hidden, 'Manage memory exclusions', `${EPISODE_SETTINGS_HASH}/exclusions`);
    }
    if (episode.occasion_id) link(side, 'Open occasion', `#yours/occasions/occasion/${encodeURIComponent(episode.occasion_id)}`);
    for (const subject of episode.subjects) if (subject.collection === 'asset') sourceLink(side, subject);
    if (episode.evidence.length) {
      const sources = yoursDisclosure(side, `Sources (${episode.evidence.length})`);
      const labels = new Map([['calendar', 'Calendar event'], ['mail', 'Email'], ['mail_fact', 'Details from email'], ['history_trace', 'Retained evidence'], ['file', 'Document']]);
      const grouped = new Map<string, AssetEvidence[]>();
      for (const source of episode.evidence) {
        const title = labels.get(source.collection) ?? source.collection.replaceAll('_', ' ');
        if (!grouped.has(title)) grouped.set(title, []);
        grouped.get(title)!.push(source);
      }
      const identifiers = el('details');
      el('summary', 'Record identifiers', identifiers);
      for (const [title, rows] of grouped) {
        for (const [index, row] of rows.entries()) {
          if (!labels.has(row.collection) || row.field || row.value !== undefined || row.file_version) {
            renderEvidence(sources, [row]);
            continue;
          }
          const name = rows.length === 1 ? title : `${title} ${index + 1}`;
          const line = el('p', undefined, sources);
          if (sourceLink(line, row)) {
            const anchor = line.querySelector('a');
            if (anchor) anchor.textContent = name;
          } else line.textContent = name;
          el('p', `${name} · ${row.id}`, identifiers);
        }
      }
      if (identifiers.childElementCount > 1) sources.append(identifiers);
    }
    const removal = yoursDisclosure(side, 'Remove episode');
    el('p', 'This removes the episode from history and stops further suggestions from it. Source records and accepted tasks stay in place.', removal);
    button(removal, 'Delete and stop suggesting', () => change({ action: 'episode.delete', id, suppress: true })).className = 'yours-danger';
  };

  const renderEpisodeCard = (parent: HTMLElement, episode: EpisodeInput, result: YoursSnapshot, closePreview: () => void) => {
    const item = card(parent, episode.title, episode.id ? { collection: 'episode', id: episode.id } : undefined);
    item.dataset.yoursEpisode = episode.id ?? '';
    const { header, body, footer, alert } = queueCardParts(item, closePreview, compactReview() ? 'Back to episodes' : undefined);
    if (footer && alert) footer.prepend(alert);
    if (footer && compactReview()) keepFocusAboveActions(item, footer, true);
    renderEpisodeSummary(body, episode);
    if (footer) {
      const date = body.querySelector('.yours-event-date');
      const sphere = body.querySelector('[data-yours-sphere]');
      if (date && sphere) {
        const timing = el('div'); timing.className = 'yours-episode-timing';
        timing.append(date, sphere); body.prepend(timing);
      }
    }
    if (!result.episodes.some(row => row.id === episode.id)) el('p', 'Assembled for this view. Kept only when you correct or annotate it, or a proposal cites it.', body);
    // The record's own address still opens a hidden episode and explains its exclusion.
    if (result.suppressions.some(row => row.kind === 'episode' && !row.of && row.value === episode.id)) {
      const hidden = el('p', 'You hid this episode. ', body);
      link(hidden, 'Manage memory exclusions', `${EPISODE_SETTINGS_HASH}/exclusions`);
    }
    const actions = footer ?? yoursActions(item);
    const correction = button(actions, 'Correct or annotate', () => open({ type: 'episode', episode }));
    if (footer) correction.className = 'yours-primary';
    const id = episode.id;
    if (id) {
      const menu = yoursMenu(header ?? actions, episode.title, ['episode', id]);
      if (footer) {
        const openEpisode = link(menu, 'Open episode', `#yours/episodes/episode/${encodeURIComponent(id)}`);
        openEpisode.className = 'yours-button'; openEpisode.dataset.yoursFocus = 'open-preview-episode';
      }
      button(menu, 'Delete and stop suggesting', () => change({ action: 'episode.delete', id, suppress: true })).className = 'yours-danger';
    }
  };

  // Group by the day each episode happened, even when it was recorded later.
  const renderEpisodeDays = <Row extends EpisodeInput>(parent: HTMLElement, episodes: readonly Row[], draw: (list: HTMLElement, episode: Row) => void) => {
    let list = parent; let shownDay: string | undefined;
    for (const episode of episodes) {
      const day = episodeDay(episode.when.from);
      if (day !== shownDay) {
        shownDay = day;
        const group = el('section', undefined, parent); group.className = 'yours-episode-day'; group.dataset.yoursEpisodeDay = day;
        const title = episodeDayWords(episode.when.from);
        group.setAttribute('aria-label', title);
        el('h3', title, group); list = yoursList(group);
      }
      draw(list, episode);
    }
  };

  const renderEpisodeWorkspace = (index: HTMLElement, pane: HTMLElement, result: YoursSnapshot, handoff?: QueueWriteHandoff) => {
    const visible = result.episodes.filter(episode => matchesSphere({ collection: 'episode', id: episode.id }));
    const episodes = new Map(visible.map(episode => [episode.id, episode] as const));
    reconcileQueueSelection([...episodes.keys()], handoff);
    if (handoff?.from && handoff.from === previewId && handoff.order.indexOf(previewId) !== queueOrder.indexOf(previewId)) {
      handoff.moved = true;
      if (compactReview()) compactListScroll = undefined;
    }
    const roster = el('div', undefined, index); roster.dataset.yoursEpisodeRoster = '';
    roster.setAttribute('role', 'group'); roster.setAttribute('aria-label', 'Episode timeline');
    if (!visible.length) yoursEmpty(roster, result.episodes.length ? 'No episodes match this sphere on this page.' : NO_EPISODES);
    const controls = new Map<string, HTMLButtonElement>();
    renderEpisodeDays(roster, visible, (list, episode) => {
      const trigger = button(list, '', () => selection.select(episode.id), `preview-episode:${episode.id}`);
      trigger.className = 'yours-queue-row'; trigger.dataset.yoursEpisodeRow = episode.id;
      trigger.setAttribute('aria-controls', EPISODE_PREVIEW_ID);
      if (!compactReview()) trigger.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
      trigger.setAttribute('aria-label', episode.title);
      el('strong', episode.title, trigger);
      const detail = [episode.declined ? `Said no${episode.until ? ` until ${yoursCalendarDate(episode.until)}` : ''}` : episode.outcome === 'skipped' ? 'Skipped' : undefined, episode.where?.name].filter(Boolean).join(' · ');
      if (detail) {
        const meta = el('small', detail, trigger); meta.id = `recued-yours-episode-meta-${encodeURIComponent(episode.id)}`;
        trigger.setAttribute('aria-describedby', meta.id);
      }
      controls.set(episode.id, trigger);
    });
    const selection = connectReviewWorkspace(index, roster, pane, controls, (id, closePreview) => {
      const episode = id === undefined ? undefined : episodes.get(id);
      pane.dataset.yoursEpisodePreview = episode?.id ?? '';
      if (episode) renderEpisodeCard(pane, episode, result, closePreview);
      else yoursEmpty(pane, 'Select an episode to see its notes and evidence.');
    });
    return reviewQueueFocus(pane, handoff);
  };

  const focusBooking = (id: string) => {
    const row = [...root.querySelectorAll<HTMLElement>('[data-booked-reservation]')].find(r => r.dataset.bookedReservation === id);
    if (row) { row.tabIndex = -1; row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'center' }); }
    else showError('The reservation has changed. Refresh to see the current bookings.');
  };
  const render = (queueHandoff?: QueueWriteHandoff, repaintFocus?: EditorReturnFocus) => {
    if (disposed) return;
    const previousRoster = workspaceRoster();
    if (previousRoster) {
      const pane = root.querySelector<HTMLElement>('[data-yours-asset-preview], [data-yours-pursuit-preview], [data-yours-proposal-preview-pane], [data-yours-due-preview], [data-yours-occasion-preview], [data-yours-episode-preview]');
      const body = pane?.querySelector<HTMLElement>('.yours-preview-body');
      const id = pane?.dataset.yoursAssetPreview ?? pane?.dataset.yoursPursuitPreview ?? pane?.dataset.yoursProposalPreviewPane ?? pane?.dataset.yoursDuePreview ?? pane?.dataset.yoursOccasionPreview ?? pane?.dataset.yoursEpisodePreview;
      const page = readListScroll(scrollHost);
      const compactQueueReview = root.dataset.yoursQueueReview === 'true';
      workspacePosition = { list: readListScroll(previousRoster), page,
        ...(reviewWorkspace && !compactQueueReview && page.top > 0 ? { outlineTop: readOutlineTop(previousRoster) } : {}),
        ...(reviewWorkspace ? { compactQueueReview } : {}),
        ...(id && body ? { preview: { id, scroll: readListScroll(body) } } : {}) };
    }
    typing = false;
    refreshContext = undefined;
    layoutPursuitOverview = undefined;
    referencePickers.splice(0).forEach(picker => picker.destroy());
    navigationDisposers.splice(0).forEach(dispose => dispose());
    const active = doc.activeElement as HTMLElement | null;
    const focusedElement = active && root.contains(active) ? active : undefined;
    const focused = repaintFocus ?? focusTarget(focusedElement) ?? (active === doc.body ? refreshingFocus : undefined);
    const focusedMenu = repaintFocus ? undefined : focusedElement?.closest<HTMLDetailsElement>('[data-yours-menu]')?.dataset.yoursMenu;
    // Carry interaction state only into this repaint, by entity and full field
    // identity. An editor, removed field or closed menu must not leave a cache.
    const openMenus = new Set([...root.querySelectorAll<HTMLDetailsElement>('[data-yours-menu][open]')].map(menu => menu.dataset.yoursMenu!));
    for (const disclosure of root.querySelectorAll<HTMLDetailsElement>('[data-yours-disclosure]')) {
      const key = disclosure.dataset.yoursDisclosure!;
      openDisclosures.set(key, disclosure.open);
    }
    writerSetup?.dispose(); writerSetup = undefined;
    root.replaceChildren(); root.dataset.yoursDetail = String(!!selected || !!selectedOccasion);
    root.toggleAttribute('data-yours-occasion-page', !!selectedOccasion && !editor);
    const bodyPage = assetOverview && !editor && snapshot?.assets[0]?.class_id === BODY_CLASS_ID;
    root.toggleAttribute('data-yours-rules-page', assetRules && !editor);
    root.toggleAttribute('data-yours-body-page', bodyPage);
    root.toggleAttribute('data-yours-pursuit-page', assetOverview && !editor && !!snapshot?.assets[0] && isPursuit(snapshot.assets[0]));
    root.dataset.yoursAssetDirectory = String(assetList && !editor);
    root.dataset.yoursQueueReview = 'false';
    const masthead = el('header', undefined, root); masthead.className = 'yours-masthead';
    const introduction = el('div', undefined, masthead); const heading = el('h1', 'Yours', introduction); heading.tabIndex = -1; heading.dataset.yoursHeading = '';
    if (selected) { introduction.className = 'yours-breadcrumb';
      const search = readSearchAssetReturn(doc, continuityOwner);
      const fromSearch = search?.assetId === selected;
      // D-342 — a pursuit's page goes back to the Pursuits tab, which lists it.
      const pursuitPage = !!snapshot?.assets[0] && isPursuit(snapshot.assets[0]);
      const parent = pursuitPage && pathReturn?.focusedId === selected ? pathReturn.filter?.parent : undefined;
      const back = link(introduction, fromSearch ? 'Back to search' : parent ? 'Back to pursuit' : pursuitPage ? 'Pursuits' : 'Assets',
        fromSearch ? search.returnHash : parent ? `#yours/asset/${encodeURIComponent(parent)}` : pursuitPage ? '#yours/pursuits' : readListContinuity<AssetListView>(doc, continuityKey)?.filter?.hash ?? '#yours/assets');
      back.setAttribute('aria-label', fromSearch ? 'Back to search' : parent ? 'Back to pursuit' : pursuitPage ? 'Back to pursuits' : 'Back to assets'); }
    if (selectedOccasion && !editor) {
      introduction.className = 'yours-breadcrumb';
      const prior = readListContinuity<PagedListView>(doc, occasionContinuityKey);
      const hash = prior?.previewId === selectedOccasion ? prior?.filter?.hash : undefined;
      link(introduction, 'Occasions', hash ?? '#yours/occasions').setAttribute('aria-label', 'Back to occasions');
    }
    const restoreInteraction = () => {
      const menus = new Map([...root.querySelectorAll<HTMLDetailsElement>('[data-yours-menu]')].map(menu => [menu.dataset.yoursMenu!, menu]));
      for (const key of openMenus) { const menu = menus.get(key); if (menu) menu.open = true; }
      if (focusedMenu !== undefined) {
        const menu = menus.get(focusedMenu);
        const action = menu?.open && focused ? focusAction(focused) : undefined;
        (action ?? menu?.querySelector<HTMLElement>('summary') ?? heading).focus();
      } else if (focused) restoreEditorFocus(focused);
    };
    if (editor?.type !== 'episode' && ((!assetList && !reviewWorkspace && !selectedOccasion && tab !== 'episodes') || editor)) el('p', 'Your things, the facts, and what comes next.', introduction);
    button(masthead, 'Refresh', () => editor?.type === 'context' ? refreshContext?.() : editor?.type === 'writer_setup' ? writerSetup?.refresh() : refresh(!editor), 'refresh', 'refresh').classList.add('yours-quiet');
    const navigation = yoursNavigation(root, 'Yours'); navigationDisposers.push(navigation.dispose); const nav = navigation.nav;
    // A pursuit's page sits under the Pursuits tab, which lists it.
    const currentTab: Tab = selected && snapshot?.assets[0] && isPursuit(snapshot.assets[0]) ? 'pursuits' : tab;
    for (const id of TABS) { const node = link(nav, TAB_LABELS[id], `#yours/${id}`); node.dataset.yoursFocus = `tab-${id}`; if (id === currentTab) node.setAttribute('aria-current', 'page'); }
    doc.defaultView?.requestAnimationFrame(() => {
      if (!nav.isConnected) return;
      const current = nav.querySelector<HTMLElement>('[aria-current]');
      if (!current) return;
      const rail = nav.getBoundingClientRect(); const active = current.getBoundingClientRect();
      if (active.right > rail.right) nav.scrollLeft += active.right - rail.right + 8;
      else if (active.left < rail.left) nav.scrollLeft -= rail.left - active.left + 8;
    });
    const closed = closedHere?.message === message ? closedHere : undefined;
    const statusRow = closed ? el('div', undefined, root) : root;
    const status = el('p', message, statusRow); status.setAttribute('role', 'status'); status.dataset.yoursStatus = '';
    if (closed) {
      statusRow.className = 'yours-closed-here';
      button(statusRow, 'Undo', () => write(() => undoClose(closed)), 'undo-close', 'undo').dataset.yoursUndoClose = '';
    }
    const alert = el('p', error, root); alert.setAttribute('role', 'alert'); alert.dataset.yoursError = '';
    if (!snapshot) {
      yoursEmpty(root, loading ? 'Loading Yours…' : 'Yours is unavailable. Try Refresh.');
      if (!loading && lendingDates) button(root, 'Clear lending dates', () => { lendingDates = undefined; return navigateAssets(); });
      paintStatus(); restoreInteraction(); return;
    }
    if (!snapshot.phone_ready && (occasionList && editor || selected && segments[3] === 'rules')) {
      const warning = el('p', 'Reminders currently reach only the app. ', root);
      warning.className = 'yours-notice'; link(warning, 'Choose a phone channel', '#settings/notifications');
    }
    content = el('div', undefined, root); content.className = 'yours-content';
    if (editor) { renderEditor(); paintStatus(); return; }
    showMessagesForm();
    // An ambiguous request may have removed the asset already. Resolve it by
    // its original reference before offering any controls for the current ID.
    const deletion = deletionNotice?.deletion_resolution;
    const pendingDeletion = selected && deletions.read(selected);
    if (selected && (pendingDeletion || deletion?.id === selected)) {
      status.hidden = true;
      alert.hidden = !!deletion;
      deletionOutcome(content, deletion, selected, !!pendingDeletion, {
        check: () => { if (pendingDeletion) void write(() => deletions.check(options.change, selected, pendingDeletion)); },
        refresh: async () => {
          await refresh(true);
          const notice = root.querySelector<HTMLElement>('[data-yours-delete-receipt]');
          if (notice) { notice.tabIndex = -1; notice.focus(); }
        },
        back: () => { deletionNotice = undefined; message = ''; render(); restoreEditorFocus({ key: 'delete', asset_id: selected }); },
        leave: () => { void navigateAssets(); },
      });
      paintStatus(); return;
    }
    const queueIntro = reviewWorkspace ? el('div', undefined, content) : undefined;
    if (queueIntro) queueIntro.setAttribute(`data-yours-${pursuitList ? 'pursuit' : proposalList ? 'proposal' : occasionList ? 'occasion' : episodeList ? 'episode' : 'due'}-intro`, '');
    const detailEpisode = selectedEpisode ? snapshot.episodes.find(row => row.id === selectedEpisode)
      ?? snapshot.derived_episodes?.find(row => row.id === selectedEpisode) : undefined;
    const detailOccasion = selectedOccasion ? snapshot.occasions.find(row => row.id === selectedOccasion) : undefined;
    const pageTitle = detailOccasion ? detailOccasion.title : detailEpisode ? detailEpisode.title : classesView ? 'Classes' : episodeSettings ? 'Memory settings' : selectedTrace ? 'Retained evidence' : TAB_LABELS[tab];
    const pageHeader = !selected ? yoursPageHeader(queueIntro ?? content, pageTitle,
      classesView ? 'Reusable starting points for the things you keep.' : {
        assets: undefined,
        pursuits: undefined,
        proposals: undefined,
        occurrences: undefined,
        occasions: undefined,
        episodes: undefined,
      }[tab]) : undefined;
    // D-405 slice 7 — back to the chat answer that asked for the mailbox, which now says one is connected.
    if (proposalsReturnToChat && tab === 'proposals' && !classesView) {
      const back = link(queueIntro ?? content, 'Back to chat', serializeChatAnswerAddress(proposalsReturnToChat)); back.dataset.yoursBackToChat = '';
    }
    let filterToolbar: HTMLElement | undefined;
    let queueFocus: HTMLElement | null | undefined;
    if (!assetList && !selected && !selectedOccasion && !selectedEpisode && !episodeSettings && !selectedTrace && !classesView) {
      const toolbar = filterToolbar = yoursToolbar(queueIntro ?? content);
      toolbar.classList.add(proposalList ? 'yours-proposal-toolbar' : dueList ? 'yours-due-toolbar' : 'yours-compact-filter');
      const filter = select(toolbar, pursuitList || occasionList || episodeList ? 'Sphere' : 'Sphere on this page', 'sphere-filter',
        [['', 'All spheres'], ['personal', 'Personal'], ['professional', 'Work'], ['unsorted', 'Unsorted']], sphereFilter);
      if (pursuitList || episodeList) filter.setAttribute('aria-label', 'Sphere on this page');
      filter.addEventListener('change', () => {
        if (queueList && (desktopQueue() || queueDraft) && !leaveQueueItem()) { filter.value = sphereFilter; return; }
        sphereFilter = filter.value; dirty = false; render(); root.querySelector<HTMLSelectElement>('[name=sphere-filter]')?.focus();
      });
    }
    if (selected) {
      const asset = snapshot.assets[0]; if (!asset) { yoursEmpty(content, 'Asset not found.'); paintStatus(); restoreInteraction(); return; }
      content.dataset.yoursFocusScope = JSON.stringify(['asset', asset.id]);
      const returns = returnRequests(asset);
      const pendingReturn = returns.read();
      const savedReturn = returnNotice?.id === asset.id && returnNotice.return_resolution?.asset_created_at === asset.created_at
        ? returnNotice.return_resolution : undefined;
      // Never paint the old Lent header or loan controls under a confirmed return.
      // Keep the request until the read succeeds, including across another reload.
      if (assetOverview && pendingReturn && savedReturn?.request_id === pendingReturn) {
        status.hidden = alert.hidden = true;
        const notice = el('section', undefined, content);
        notice.className = 'kit-receipt';
        notice.dataset.yoursReturnPending = '';
        el('strong', savedReturn.state === 'saved' ? 'Return recorded' : 'Return stopped', notice);
        el('p', bookedNames([asset]), notice);
        el('p', 'The latest loan details didn’t load. Refresh Lending to see what comes next.', notice).setAttribute('role', 'alert');
        button(notice, 'Refresh Lending', async () => {
          await refresh(true);
          const target = root.querySelector<HTMLElement>('[data-yours-return-receipt], [data-yours-return-pending]');
          if (target) { target.tabIndex = -1; target.focus(); }
        }, 'refresh-return');
        paintStatus(); restoreInteraction(); return;
      }
      const pursuitPage = isPursuit(asset);
      // §15.3 — the header names the holder, and says the status and audience in words.
      const parentName = (id: string) => snapshot!.related_assets.find(row => row.id === id)?.name ?? 'its parent';
      const assetHeader = yoursPageHeader(content, asset.name, [snapshot.classes.find(item => item.id === asset.class_id)?.name ?? 'Unclassified',
        pursuitPage && !pursuitActive(asset) ? pursuitEndingWords(asset) : ASSET_STATUS_WORDS[asset.status],
        `${asset.audience === 'household' ? 'Shared with your household' : 'Only you'}${asset.inherited_fields?.audience ? ` (same as ${parentName(asset.inherited_fields.audience)})` : ''}`].join(' · '));
      assetHeader.header.classList.add('yours-asset-header');
      const editAsset = pursuitPage ? button(assetHeader.actions, 'Edit pursuit', loadEditor(async () => ({ type: 'pursuit', asset, pursuits: await readPursuits() })), undefined, 'rename')
        : button(assetHeader.actions, 'Edit asset', () => open({ type: 'asset', asset }), undefined, 'rename');
      setButtonLabel(editAsset, 'Edit'); editAsset.setAttribute('aria-label', pursuitPage ? 'Edit pursuit' : 'Edit asset');
      if (options.askAsset) { const ask = button(assetHeader.actions, 'Ask about this asset', () => options.askAsset!(assetChatContext(asset, files, filesAvailable))); ask.textContent = 'Ask'; ask.setAttribute('aria-label', 'Ask about this asset'); }
      const serviceVisits = snapshot.asset_service_visits;
      const repairs = snapshot.asset_repairs?.asset_id === asset.id ? snapshot.asset_repairs : undefined;
      const repairPhotos = repairs?.can_attach_photo ? options.files : undefined;
      const contentsChecks = snapshot.asset_contents_checks?.asset_id === asset.id ? snapshot.asset_contents_checks : undefined;
      const kitRequests = contentsRequests(asset);
      const pendingContents = kitRequests.read();
      const checkContents = (origin: EditorReturnFocus, review: AssetContentsReview, returning?: YoursKitReturnReview) => {
        if (busy || disposed || kitRequests.read()) return;
        open({ type: 'contents', asset, review, returning, loan: snapshot?.asset_loans?.current ?? undefined, repairPhotos }, origin);
      };
      const trackServiceCosts = serviceVisits?.cost_summary !== undefined;
      const logService = (host: HTMLElement) => {
        if (serviceVisits?.asset_id !== asset.id || !serviceVisits.can_log) return;
        return button(host, 'Log service', () => open({ type: 'service_visit', asset, today: serviceVisits.today,
          canAttachReceipt: serviceVisits.can_attach_receipt, trackCosts: trackServiceCosts }), 'log-service');
      };
      if (assetView !== 'activity') logService(assetHeader.actions);
      // D-339 slice 11 (§5.6) — on a Body, whose numbers the model reads only when the owner allows it:
      // the owner hands over the days the page holds, after seeing them. Slice 18: on every Body, readings or
      // none. The owner: the form is "for early adopt user that hasn't setup fullly or without a paired scale
      // ... even just the weight/height/age/gender can make up some diet suggestions already".
      if (options.bodyChat && asset.settings.values_on_request === true && !pursuitPage) {
        const bodyChat = options.bodyChat;
        const numbers = button(assetHeader.actions, 'Ask with the numbers',
          loadEditor(async () => ({ type: 'ask_numbers', asset, sources: await bodyChat.sources() })), 'ask-numbers');
        numbers.setAttribute('aria-label', 'Ask with the numbers: choose what goes to Chat');
      }
      if (bodyPage && snapshot.body_numbers) {
        const choice = BODY_NUMBERS_CHOICES.find(row => row.mode === snapshot!.body_numbers!.chats)!;
        const chatAccess = el('div', undefined, assetHeader.header);
        chatAccess.className = 'yours-body-access';
        const access = button(chatAccess, `Chat access · ${choice.label} for all Bodies`, () => {
          const current = root.querySelector<HTMLInputElement>('[data-yours-body-numbers-choice]:checked');
          const target = current && !current.disabled ? current : root.querySelector<HTMLElement>('[data-yours-body-numbers]');
          target?.focus({ preventScroll: true });
          target?.scrollIntoView({ block: 'center' });
        }, 'body-access');
        access.title = choice.words;
        const ask = assetHeader.actions.querySelector('[data-yours-focus="ask-numbers"]');
        if (ask) chatAccess.append(ask);
      }
      const assetMenu = yoursMenu(assetHeader.actions, asset.name, ['asset', asset.id]);
      if (pursuitPage && pursuitActive(asset)) {
        button(assetMenu, 'Reached', () => endPursuit(asset, 'reached'));
        button(assetMenu, 'Let go', () => endPursuit(asset, 'let_go'));
        if (schedulePausedUntil(snapshot.pursuit_schedule) !== undefined) button(assetMenu, 'End the pause', () => endPause(asset), 'end-pause');
        // 2026-12-11 (D-342 §53; the owner: "yes go ahead with 1") — or paused from here, until a day, as the chat can.
        else if (snapshot.pursuit_schedule && schedulePausable(snapshot.pursuit_schedule)) {
          const today = snapshot.pursuit_schedule.today;
          button(assetMenu, 'Pause', origin => open({ type: 'pursuit_pause', asset, today }, origin), 'pause');
        }
      } else if (pursuitPage) button(assetMenu, 'Bring back', () => bringBack(asset));
      const replacement = snapshot.asset_replacement;
      const replacementRequests = replacementsFor(asset);
      const unconfirmed = replacementRequests.read();
      if (!unconfirmed && options.reviewAssetReplacement && replacement?.can_replace) {
        button(assetMenu, 'Replace asset', origin => open({ type: 'replace_asset', asset }, origin), 'replace-asset');
      }
      button(assetMenu, 'Save as class', () => open({ type: 'class', preset: presetForAsset(asset), creating: true }), undefined, 'save');
      button(assetMenu, 'Delete asset', origin => open({ type: 'delete', asset }, origin), 'delete', 'delete').classList.add('yours-danger');
      const metadata = el('div', undefined, assetHeader.text); metadata.className = 'yours-asset-identity';
      if (asset.holder_contact) el('p', `Held by ${holderName(asset.holder_contact)}`, metadata).setAttribute('data-yours-holder', '');
      for (const [label, relatives] of [
        ['Replaced by', replacement?.replaced_by ? [replacement.replaced_by] : []],
        ['Replaces', replacement?.replaces ?? []],
      ] as const) {
        for (const relative of relatives) {
          const row = el('p', undefined, metadata);
          const text = `${label} ${replacementName(relative)}`;
          if (relative.available) link(row, text, `#yours/asset/${encodeURIComponent(relative.id)}`);
          else row.textContent = `${text} (unavailable)`;
        }
      }
      if (unconfirmed) {
        const notice = el('div', undefined, metadata);
        notice.className = 'replacement-alert';
        el('p', 'Replacement unconfirmed. Checking confirms a saved replacement or stops a request that has not arrived.', notice);
        button(notice, 'Check replacement', async () => {
          await write(() => replacementRequests.check(options.change, unconfirmed));
          if (!disposed && !replacementRequests.read() && !root.querySelector('[data-replacement-receipt]'))
            root.querySelector<HTMLElement>('[data-yours-heading]')?.focus();
        });
      }
      if (replacement?.receipt) renderReplacementReceipt(metadata, replacement.receipt);
      placementChip(metadata, { collection: 'asset', id: asset.id });
      const view = assetView;
      const localNavigation = yoursNavigation(content, 'Asset'); navigationDisposers.push(localNavigation.dispose); const localNav = localNavigation.nav; localNav.setAttribute('aria-label', 'Asset sections');
      for (const key of ['overview', 'rules', 'files', 'activity']) {
        const tab = link(localNav, key[0]!.toUpperCase() + key.slice(1), `#yours/asset/${encodeURIComponent(asset.id)}${key === 'overview' ? '' : `/view/${key}`}`);
        if (key === view) tab.setAttribute('aria-current', 'page');
      }
      const panels = Object.fromEntries(['overview', 'rules', 'files', 'activity'].map(key => {
        const panel = el('div', undefined, content); panel.className = 'yours-content'; panel.dataset.yoursAssetPanel = key; panel.hidden = key !== view; return [key, panel];
      })) as Record<'overview' | 'rules' | 'files' | 'activity', HTMLDivElement>;
      const overviewWorkspace = assetOverview && !pursuitPage && desktopMedia?.matches ? el('div', undefined, panels.overview) : undefined;
      const overviewMain = overviewWorkspace ? el('div', undefined, overviewWorkspace) : panels.overview;
      const overviewSide = overviewWorkspace ? el('aside', undefined, overviewWorkspace) : panels.overview;
      if (overviewWorkspace) {
        overviewWorkspace.dataset.yoursAssetOverviewWorkspace = '';
        overviewMain.className = overviewSide.className = 'yours-content';
        overviewSide.dataset.yoursAssetOverviewSide = '';
        overviewSide.setAttribute('aria-label', 'Attention and comparisons');
      }
      const loans = snapshot.asset_loans;
      const blockRequest = blockRequests(asset);
      const pendingBlock = blockRequest.read();
      if (assetOverview && pendingBlock) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Lending dates unconfirmed', notice);
        el('p', 'Checking shows the current block or stops this request if it hasn’t arrived yet.', notice);
        button(notice, 'Check block', () => write(() => blockRequest.check(options.change, pendingBlock)), 'check-block');
      } else if (assetOverview && blockNotice?.id === asset.id && blockNotice.lending_block_resolution && blockNotice.message === message) {
        status.hidden = true;
        blockReceipt(overviewMain, blockNotice.lending_block_resolution, focusBooking);
      }
      const repairAttempts = repairRequests(asset);
      const pendingRepair = repairAttempts.read();
      if (assetOverview && pendingRepair) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Repair unconfirmed', notice);
        const detail = el('p', 'Keep this item out of circulation. Checking confirms the change or stops a request that hasn’t arrived.', notice);
        detail.setAttribute('role', 'status');
        button(notice, 'Check repair', () => write(async () => {
          try { return await repairAttempts.check(options.change, pendingRepair); }
          catch {
            detail.textContent = 'Couldn’t confirm the repair. Check again when connected.';
            return undefined;
          }
        }), 'check-repair');
      } else if (assetOverview && repairNotice?.id === asset.id && repairNotice.message === message && repairNotice.repair_resolution) {
        const receipt = el('div', undefined, overviewMain);
        receipt.className = 'kit-receipt';
        receipt.dataset.yoursRepairReceipt = '';
        el('strong', bookedNames([asset]), receipt);
        receipt.append(status);
        const review = snapshot.repair_review;
        if (review?.asset.id === asset.id && !review.hold && review.bookings.length) repairBookings(receipt, review, true, true);
      }
      const transfers = transferRequests(asset);
      const pendingTransfer = transfers.read();
      const staleLoan = pendingTransfer && transferNotice?.transfer_resolution?.request_id === pendingTransfer ? transferNotice : undefined;
      if (assetOverview && pendingTransfer) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt transfer-pending';
        if (staleLoan) status.hidden = true;
        el('strong', staleLoan?.message ?? 'Transfer unconfirmed', notice);
        el('p', bookedNames([asset]), notice);
        const detail = el('p', staleLoan
          ? 'The latest loan details didn’t load. Check again before handing over the equipment.'
          : 'Wait before handing over the equipment. Checking confirms a saved transfer or stops the request if it hasn’t arrived.', notice);
        detail.setAttribute('role', 'status');
        button(notice, 'Check transfer', () => write(async () => {
          try { return await transfers.check(options.change, pendingTransfer); }
          catch {
            detail.textContent = 'Couldn’t confirm the transfer. Check again when connected.';
            return undefined;
          }
        }), 'check-transfer');
      } else if (assetOverview && loans?.asset_id === asset.id && transferNotice?.id === asset.id
        && transferNotice.message === message && transferNotice.transfer_resolution?.asset_created_at === asset.created_at) {
        status.hidden = true;
        transferReceipt(overviewMain, asset, transferNotice.transfer_resolution, loans);
      }
      const pickups = pickupRequests(asset);
      const pendingPickup = pickups.read();
      if (assetOverview && pendingPickup) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Pickup unconfirmed', notice);
        const detail = el('p', 'Checking confirms this pickup or stops the request if it hasn’t arrived.', notice);
        detail.setAttribute('role', 'status');
        button(notice, 'Check pickup', () => write(async () => {
          try { return await pickups.check(options.change, pendingPickup); }
          catch {
            detail.textContent = 'Couldn’t confirm the pickup. Check again when connected.';
            return undefined;
          }
        }), 'check-pickup');
      }
      if (assetOverview && pendingReturn) {
        const notice = el('section', undefined, overviewMain);
        notice.className = 'kit-receipt transfer-pending';
        notice.dataset.yoursReturnPending = '';
        el('strong', 'Return unconfirmed', notice);
        el('p', bookedNames([asset]), notice);
        const detail = el('p', 'Checking confirms the saved return or stops this request if it hasn’t arrived yet.', notice);
        detail.setAttribute('role', 'status');
        button(notice, 'Check return', () => write(async () => {
          try { return await returns.check(options.change, pendingReturn); }
          catch {
            detail.textContent = 'Couldn’t confirm the return. Check again when connected.';
            return undefined;
          }
        }), 'check-return');
      } else if (assetOverview && savedReturn && returnNotice?.message === message && loans?.asset_id === asset.id) {
        status.hidden = true;
        returnReceipt(overviewMain, asset, savedReturn, loans, repairs?.active?.description,
          pendingPickup || pendingTransfer ? undefined : reservation => open({ type: 'pickup', asset, reservation }));
      }
      const dates = dateRequests(asset);
      const pendingDate = dates.read();
      if (assetOverview && pendingDate) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Return date unconfirmed', notice);
        el('p', 'Check the earlier change to see the current date or stop a request that hasn’t arrived yet.', notice);
        button(notice, 'Check change', origin => write(() => dates.check(options.change, pendingDate), false, undefined,
          { ...origin, key: 'asset-loan-date' }), 'check-return-date');
      }
      const moves = moveRequests(asset);
      const pendingMove = moves.read();
      if (assetOverview && pendingMove) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Move unconfirmed', notice);
        el('p', 'Checking shows the current reservation or stops this request if it hasn’t arrived yet.', notice);
        button(notice, 'Check move', () => write(() => moves.check(options.change, pendingMove)), 'check-move');
      } else if (assetOverview && moveNotice?.id === asset.id && moveNotice.reservation_move_resolution && moveNotice.message === message) {
        status.hidden = true;
        moveReceipt(overviewMain, moveNotice.reservation_move_resolution);
      }
      if (assetOverview && pendingContents) {
        const notice = el('div', undefined, overviewMain);
        notice.className = 'kit-receipt';
        el('strong', 'Kit save unconfirmed', notice);
        el('p', 'Checking finds the original receipt or stops the request if it hasn’t arrived yet.', notice);
        button(notice, 'Check kit save', () => write(() => kitRequests.check(options.change, pendingContents)), 'check-kit-save');
      } else if (assetOverview && contentsNotice?.id === asset.id && contentsNotice.contents_resolution && contentsNotice.message === message) {
        contentsReceipt(overviewMain, contentsNotice.contents_resolution);
      }
      if (assetOverview && !staleLoan && !pendingReturn && loans?.asset_id === asset.id) {
        const lending = section(overviewMain, 'Lending');
        lending.setAttribute('aria-label', 'Lending');
        const actions = sectionActions(lending);
        const pause = loans.lending_pause;
        if (pause) {
          el('p', 'Lending is paused.', lending).className = 'yours-notice';
          el('p', `${equipmentList(pause.missing_parts).join(', ')} reported missing.`, lending);
          el('p', pause.resume_check_id ? 'Contents verified. Resume lending when ready.'
            : 'Run a new contents check before resuming lending.', lending).className = 'yours-muted';
        }
        const current = loans.current;
        const lendingDay = serverDay();
        const loanedWithKit = loans.kit_holds?.some(hold => hold.kind === 'loan');
        const activeRepair = repairs?.active;
        const moveReservation = (origin: EditorReturnFocus, source: YoursKitReservationPart, reservation: YoursAssetReservation) => {
          if (!busy && !disposed && selected === asset.id && !pendingMove)
            open({ type: 'move', asset, source, reservation }, origin);
        };
        const requests = requestsFor(asset);
        const uncertain = requests.read();
        if (loanNotice && loanNotice === message) { status.classList.add('loan-saved'); lending.append(status); }
        if (uncertain) {
          el('p', 'An earlier loan is unconfirmed. Checking stops the request if it hasn’t arrived yet.', lending).className = 'yours-notice';
          button(actions, 'Check loan', async origin => {
            await write(() => requests.check(options.change, uncertain));
            if (!disposed && !requests.read()) restoreEditorFocus({ ...origin, key: 'asset-loan' });
          }, current ? 'check-loan' : 'asset-loan');
        }
        if (current) {
          if (!pendingContents && !pendingRepair && !pendingTransfer) button(actions, 'Record return', origin => {
            const review = loans.return_review;
            if (review?.loan_id === current.id) return checkContents(origin, review.contents, review);
            const bookings = loans.reservations;
            open({ type: 'return', asset, outgoing: current, outgoing_email: loans.current_borrower_email,
              reservation: bookings?.entries.find(row => row.due_on >= bookings.today) }, origin);
          }, 'asset-loan');
          if (loans.can_change_return_date && !pendingDate && !pendingTransfer) button(actions, 'Change return date', () =>
            open({ type: 'loan_due', asset, loan: current }), 'asset-loan-date');
          el('p', loanBorrowerWords(current), lending);
          if (loans.current_borrower_email && loans.current_borrower_email !== current.borrower.name)
            el('p', loans.current_borrower_email, lending).className = 'yours-muted';
          if (current.included_parts?.length)
            el('p', `Includes ${bookedNames(current.included_parts)}`, lending);
          if (current.due_on) el('p', returnDateWords(current.due_on, lendingDay), lending).className = 'yours-muted';
        } else if (loans.can_lend && !uncertain && !pendingRepair && !pendingTransfer) {
          button(actions, asset.status === 'lent' ? 'Record loan' : 'Lend', () => open({ type: 'lend', asset }), 'asset-loan');
        }
        if (!pendingRepair && !pendingContents && repairs?.can_report && !activeRepair) {
          const openLoan = current && !loans.return_review ? current.id : undefined;
          button(actions, openLoan ? 'Return with damage…' : 'Report damage…',
            origin => open({ type: 'repair', asset, loan: current ?? undefined }, origin), 'asset-report-damage');
        }
        const describeRepair = (parent: HTMLElement, hold: YoursAssetRepairHold) => {
          el('p', `Reported ${yoursDateTime(hold.reported_at)}`, parent).className = 'yours-muted';
          el('p', hold.description, parent).style.whiteSpace = 'pre-wrap';
          const photo = hold.photo;
          if (photo && options.files) button(parent, `Open damage photo · ${photo.filename}`, () => openFilePreview(doc,
            { record_id: photo.file_id, filename: photo.filename }, options.files!, routeAbort.signal), `damage-photo:${hold.id}`);
          else if (photo) el('p', photo.filename, parent);
          if (hold.recheck) {
            el('p', `Returned to service ${yoursDateTime(hold.recheck.checked_at)}`, parent).className = 'yours-muted';
            el('p', hold.recheck.note, parent).style.whiteSpace = 'pre-wrap';
          }
        };
        if (repairs && activeRepair) {
          const repair = section(lending, 'Lending paused for repair');
          repair.setAttribute('aria-label', 'Repair hold');
          describeRepair(repair, activeRepair);
          if (repairs.can_report && !pendingRepair) button(repair, 'Return to service…', origin =>
            open({ type: 'repair', asset, hold: activeRepair, loan: current ?? undefined }, origin), 'asset-recheck');
          el('h4', 'Affected reservations', repair);
          if (!repairs.affected_reservations.length) el('p', 'No upcoming reservations.', repair).className = 'yours-muted';
          else {
            const list = el('ul', undefined, repair);
            for (const booking of repairs.affected_reservations) {
              const item = el('li', undefined, list);
              const { reservation } = booking;
              el('p', `${booking.asset.name} · ${reservation.borrower.name ?? 'Contact no longer on file'} · ${yoursCalendarDate(reservation.pickup_on)} to ${yoursCalendarDate(reservation.due_on)}`, item);
              if (!pendingMove) button(item, 'Move reservation', origin =>
                moveReservation(origin, booking.asset, reservation), `repair-move:${reservation.id}`);
            }
          }
        }
        if (repairs?.history.length) {
          const history = yoursDisclosure(lending, 'Repair history');
          history.open = openDisclosures.get('Repair history') ?? false;
          const list = el('ul', undefined, history);
          const append = (holds: readonly YoursAssetRepairHold[]) => {
            for (const hold of holds) describeRepair(el('li', undefined, list), hold);
          };
          append(repairs.history);
          let offset = repairs.next_offset;
          if (offset !== undefined) {
            const more = button(history, 'Show earlier repairs', async () => {
              if (offset === undefined) return;
              more.disabled = true;
              try {
                const page = (await options.read({ asset_id: asset.id, repair_offset: offset, mark_shown: false })).asset_repairs;
                if (disposed || !more.isConnected || page?.asset_id !== asset.id) return;
                append(page.history);
                offset = page.next_offset;
                more.hidden = offset === undefined;
              } finally { if (more.isConnected) more.disabled = false; }
            }, 'more-asset-repairs');
          }
        }
        for (const hold of loans.kit_holds ?? []) {
          const words = hold.kind === 'reservation'
            ? `Reserved with ${hold.kit_name} · ${yoursCalendarDate(hold.pickup_on)} to ${yoursCalendarDate(hold.due_on)}`
            : `On loan with ${hold.kit_name}${hold.due_on ? ` · ${returnDateWords(hold.due_on, lendingDay)}` : ''}`;
          const link = el('a', words, el('p', undefined, lending));
          link.href = `#yours/asset/${encodeURIComponent(hold.kit_id)}`;
        }
        const blocks = loans.lending_blocks;
        const reviewBlock = options.reviewLendingBlock;
        if (blocks && reviewBlock) {
          const editBlock = (origin: EditorReturnFocus, block?: YoursAssetLendingBlock, clear = false) => {
            if (busy || disposed || selected !== asset.id || blockRequest.read()) return;
            const appointments = serviceVisits?.asset_id === asset.id ? serviceVisits.next_due.flatMap(due => {
              const appointment = due.appointment;
              if (appointment?.state !== 'booked' || appointment.stale) return [];
              const dates = appointment.event.lending_dates;
              return dates && dates.through_on >= blocks.today ? [{ title: appointment.event.title, dates }] : [];
            }) : [];
            open({ type: 'block', asset, today: blocks.today, block, clear, appointments, review: reviewBlock }, origin);
          };
          if (blocks.can_block && !pendingBlock) button(actions, 'Block dates', origin => editBlock(origin), 'asset-block-dates');
          const currentBlock = blocks.entries.find(block => block.id === blocks.current_loan_block_id);
          if (currentBlock) el('p', `The open loan overlaps blocked dates ${lendingDatesWords(currentBlock)}.`, lending).className = 'yours-notice';
          if (blocks.entries.length) {
            el('h4', 'Blocked dates', lending);
            const list = el('ul', undefined, lending);
            for (const block of blocks.entries) {
              const entry = el('li', undefined, list);
              el('p', lendingDatesWords(block), entry);
              if (block.reason) el('p', block.reason, entry);
              if (pendingBlock) continue;
              const blockActions = yoursActions(entry);
              if (blocks.can_block) button(blockActions, 'Edit blocked dates', origin => editBlock(origin, block), `asset-block-edit:${block.id}`);
              button(blockActions, 'Clear block', origin => editBlock(origin, block, true), `asset-block-clear:${block.id}`);
            }
          }
        }
        const reservations = loans.reservations;
        if (reservations?.can_reserve) {
          button(actions, 'Reserve', () => open({ type: 'reservation', asset, pickupOn: '', dueOn: '' }), 'asset-reserve');
        }
        if (reservations?.entries.length) {
          el('h4', 'Reservations', lending);
          const list = el('ul', undefined, lending);
          for (const reservation of reservations.entries) {
            const entry = el('li', undefined, list);
            entry.dataset.bookedReservation = reservation.id;
            const borrower = reservation.borrower;
            el('p', `Reserved for ${borrower.name ?? 'a contact no longer on file'}`, entry);
            if (borrower.name && pickupContact(reservation) !== borrower.name)
              el('p', pickupContact(reservation), entry).className = 'yours-muted';
            el('p', `${yoursCalendarDate(reservation.pickup_on)} to ${yoursCalendarDate(reservation.due_on)}`, entry).className = 'yours-muted';
            if (reservation.included_parts?.length)
              el('p', `Includes ${bookedNames(reservation.included_parts)}`, entry);
            if (reservation.part_conflict) el('p', reservation.part_conflict, entry).className = 'yours-notice';
            const blocked = blocks?.entries.find(block => block.id === reservation.blocked_by);
            if (blocked) el('p', `Overlaps blocked dates ${lendingDatesWords(blocked)}. Change the reservation before checkout.`, entry).className = 'yours-notice';
            if (pause && reservations.today <= reservation.due_on) el('p', 'Checkout is paused for this kit.', entry).className = 'yours-notice';
            if (activeRepair && reservations.today <= reservation.due_on) el('p', 'Checkout is paused for repair.', entry).className = 'yours-notice';
            const rowActions = yoursActions(entry);
            const ref = { id: asset.id, reservation_id: reservation.id, expected_revision: reservation.revision };
            if (reservations.can_reserve || reservations.can_edit) {
              if (reservations.today > reservation.due_on) el('p', 'Reservation dates have passed.', entry).className = 'yours-muted';
              else if (reservations.today >= reservation.pickup_on) {
                if (asset.status === 'active' && !current && !loanedWithKit) {
                  if (!pendingPickup && !pendingTransfer) button(rowActions, 'Review pickup', origin =>
                    open({ type: 'pickup', asset, reservation }, origin), `asset-checkout:${reservation.id}`);
                } else if (current && loans.transfer_reservation_id === reservation.id && options.reviewLoanTransfer) {
                  const review = options.reviewLoanTransfer;
                  if (!pendingTransfer) button(rowActions, 'Review transfer', origin =>
                    open({ type: 'pickup', asset, reservation, transfer: {
                      outgoing: current, outgoing_email: loans.current_borrower_email, review,
                    } }, origin), `asset-transfer:${reservation.id}`);
                } else {
                  el('p', 'Waiting for the asset to be returned.', entry).className = 'yours-muted';
                }
              }
              button(rowActions, 'Change reservation', () => open({ type: 'reservation', asset, reservation,
                borrower: borrower.name ? { id: borrower.contact_id, label: borrower.name } : null,
                pickupOn: reservation.pickup_on, dueOn: reservation.due_on }), `asset-reservation-edit:${reservation.id}`);
            }
            if (!pendingMove && reservations.can_move && reservations.today <= reservation.due_on) {
              button(rowActions, 'Move to another asset', origin => moveReservation(origin, asset, reservation),
                `asset-reservation-move:${reservation.id}`);
            }
            button(rowActions, 'Cancel reservation', () => change({ action: 'asset.reservation.cancel', ...ref }), `asset-reservation-cancel:${reservation.id}`);
          }
        }
        if (loans.history.length) {
          const history = yoursDisclosure(lending, 'Loan history');
          history.open = openDisclosures.get('Loan history') ?? false;
          const list = el('ul', undefined, history);
          for (const loan of loans.history) {
            const entry = el('li', undefined, list);
            el('p', `Lent to ${loan.borrower.name ?? 'a contact no longer on file'} on ${yoursCalendarDate(episodeDay(loan.lent_at))}`, entry);
            if (loan.due_on) el('p', `Due back ${yoursCalendarDate(loan.due_on)}`, entry).className = 'yours-muted';
            const outcome = loan.transfer_to ? `Transferred to ${loan.transfer_to.borrower.name ?? 'a contact no longer on file'}`
              : loan.outcome === 'returned' ? 'Returned' : `Loan ended · ${ASSET_STATUS_WORDS[loan.outcome]}`;
            el('p', `${outcome} on ${yoursCalendarDate(episodeDay(loan.closed_at))}`, entry).className = 'yours-muted';
            const checkId = loan.return_check_id;
            if (checkId) button(entry, 'View return check', () => openReturnContentsCheck(doc, {
              signal: routeAbort.signal,
              read: async () => {
                const reply = await options.read({ asset_id: asset.id, contents_check_id: checkId });
                const sameAsset = reply.assets.some(row => row.id === asset.id && row.created_at === asset.created_at);
                if (sameAsset && selected === asset.id && reply.asset_contents_check?.id === checkId) return reply.asset_contents_check;
              },
            }), `return-check:${loan.id}`);
          }
        }
      }
      const pursuitWorkspace = pursuitPage && assetOverview ? el('div', undefined, panels.overview) : undefined;
      if (pursuitWorkspace) pursuitWorkspace.dataset.yoursPursuitOverview = '';
      const pursuitAbout = pursuitPage ? section(pursuitWorkspace ?? panels.overview, 'Pursuit') : undefined;
      // D-342 — the pursuit in its owner's words; its Facts list below leaves these out.
      if (pursuitAbout) {
        const about = pursuitAbout; about.dataset.yoursPursuitFacts = '';
        // D-339 slice 15 — a goal on a Body: where it stands, from the Body's reading.
        const goalProgress = snapshot.goal_progress?.find(row => row.pursuit_id === asset.id);
        const rows: Array<[string, string, string?]> = [...pursuitFacts(asset, 'page', goalProgress, snapshot.pursuit_schedule, snapshot.pursuit_outline,
          snapshot.pursuit_rhythms === true), ...(pursuitActive(asset) ? [] : [['Ended', pursuitEndingWords(asset)] as [string, string]])];
        if (!rows.length) el('p', 'Edit it to add its horizon, why it matters and where you are with it.', about).className = 'yours-muted';
        else { const facts = el('dl', undefined, about); facts.className = 'yours-facts';
          for (const [name, value, path] of rows) {
            const row = el('div', undefined, facts); row.className = 'yours-fact'; el('dt', name, row); const detail = el('dd', value, row);
            // D-342 ruling 7 — the chat may write Where I am too, so each fact says where it came from.
            const source = path ? asset.field_sources[path] : undefined;
            if (path) detail.dataset.yoursFact = path;
            if (path && source) renderAssetSource(detail, source, `${asset.id}:${path}`);
          } }
        const kept = readBodyGoal(asset.settings);
        if (kept && pursuitActive(asset)) {
          const goalActions = yoursActions(about);
          const targetOn = typeof asset.dates.target_on === 'string' ? asset.dates.target_on : undefined;
          if (!snapshot.body_edits) el('p', 'Update your Recued server to edit this goal with the current unit.', goalActions).className = 'yours-muted';
          else if (goalProgress?.problem === 'body_gone' || goalProgress?.problem === 'no_value') el('p', 'This goal needs a current reading.', goalActions).className = 'yours-muted';
          else button(goalActions, 'Change goal', () => open({ type: 'goal', body_id: kept.asset_id, body_name: '', field: kept.reading,
            currentUnit: goalProgress?.current_unit,
            ...(goalProgress?.now ? { now: { value: goalProgress.now.value, unit: kept.unit } } : {}),
            own: { pursuit_id: asset.id, target: kept.target, unit: kept.unit, ...(targetOn ? { target_on: targetOn } : {}) } }), 'change-goal').dataset.yoursGoalAction = kept.reading;
          link(goalActions, 'Open its Body', `#yours/asset/${encodeURIComponent(kept.asset_id)}`).dataset.yoursGoalBody = kept.asset_id;
        }
      }
      // 2026-12-06 (the owner: "yes go ahead", to milestones as dated parts; D-342 §39) — its path: the milestones under it,
      // by date, reached ones ticked, the next one marked, and a field to add one. A server older than this sends none.
      const owner = pursuitWorkOwner(asset);
      if (pursuitWorkspace && pursuitState?.owner !== owner) {
        const prior = pathReturn?.filter?.work;
        pursuitState = prior?.owner === owner ? prior : pursuitWork(owner);
      }
      const submit = (save: () => Promise<YoursCommandResult | undefined>, title: HTMLInputElement) => {
        void write(save, false, undefined, focusTarget(title));
      };
      if (pursuitPage && snapshot.pursuit_milestones && asset.settings.milestone !== true) {
        const path = section(pursuitWorkspace ?? panels.overview, 'Path'); path.dataset.yoursPursuitPath = '';
        if (pursuitWorkspace) path.setAttribute('aria-label', 'Path');
        const milestones = snapshot.pursuit_path ?? [];
        if (milestones.length) {
          const ended = milestones.filter(item => item.status !== 'ahead');
          const past = ended.length && ended.length < milestones.length
            ? yoursDisclosure(path, `${ended.length} past ${ended.length === 1 ? 'milestone' : 'milestones'}`) : undefined;
          const priorList = past ? el('ol', undefined, past) : undefined;
          if (past && priorList) {
            past.dataset.yoursDisclosure = `pursuit-past:${asset.id}`;
            priorList.className = 'yours-pursuit-path';
          }
          const list = el('ol', undefined, path); list.className = 'yours-pursuit-path';
          for (const milestone of milestones) {
            const row = el('li', undefined, priorList && milestone.status !== 'ahead' ? priorList : list); row.dataset.yoursMilestone = milestone.id; row.dataset.status = milestone.status;
            const open = link(row, `${milestone.status === 'reached' ? '✓ ' : milestone.status === 'let_go' ? '– ' : ''}${milestone.name}`,
              `#yours/asset/${encodeURIComponent(milestone.id)}`);
            open.dataset.yoursFocus = `milestone-${milestone.id}`;
            row.toggleAttribute('data-next', !!milestone.next);
            open.addEventListener('click', event => {
              if (!pursuitState || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              updateListContinuity(doc, pathKey, { filter: { parent: asset.id, work: pursuitState }, focusedId: milestone.id, scroll: readListScroll(scrollHost) });
            });
            const words = [milestone.on ? yoursCalendarDate(milestone.on) : 'No date yet', milestone.status === 'reached' ? 'Reached'
              : milestone.status === 'let_go' ? 'Let go' : milestone.status === 'ended_with_parent' ? 'Ended with the pursuit'
                : milestone.status === 'ended' ? 'Ended' : milestone.next ? 'Next' : '', milestone.through ? `Under ${milestone.through.name}` : '']
              .filter(Boolean).join(' · ');
            el('span', ` · ${words}`, row).className = 'yours-muted';
          }
        } else el('p', pursuitActive(asset) ? 'No milestones yet. Add a date to aim for along the way.' : 'No milestones recorded.', path).className = 'yours-muted';
        if (pursuitState && pursuitActive(asset)) {
          const state = pursuitState;
          const form = mountPursuitComposer({
            parent: path, kind: 'milestone', work: state, pursuitId: asset.id, submit, read: options.read,
            create: async ({ title, on, key }) => (await options.change({ action: 'asset.create', class_id: PURSUIT_CLASS_ID,
              input: { name: title, belongs_to: asset.id, settings: { milestone: true },
                ...(on ? { dates: { target_on: on } } : {}), idempotency_key: key } })).id,
          });
          if (milestones.length) {
            const toggle = button(sectionActions(path), 'New milestone', () => {
              state.milestoneOpen = !state.milestoneOpen; showForm();
              if (state.milestoneOpen) form.querySelector('input')?.focus();
            }, 'pursuit-milestone-toggle');
            toggle.setAttribute('aria-controls', form.id);
            const showForm = () => {
              toggle.setAttribute('aria-expanded', String(state.milestoneOpen));
              toggle.textContent = state.milestoneOpen ? 'Hide form' : state.milestone.text || state.milestone.date ? 'Show draft' : 'New milestone';
            };
            form.addEventListener('input', showForm);
            showForm();
          }
        }
      }
      // 2026-12-06 (D-342 §35; the owner: "a completed tasks contribute to the pursuit") — its tasks: the open ones to tick
      // done, then the done ones, each a day worked on it. A server older than this sends none, and none shows.
      const tasks = pursuitPage && snapshot.pursuit_tasks ? section(pursuitWorkspace ?? panels.overview, 'Tasks') : undefined;
      if (tasks && snapshot.pursuit_tasks) {
        tasks.dataset.yoursPursuitTasks = '';
        if (pursuitWorkspace) tasks.setAttribute('aria-label', 'Tasks');
        const taskHeading = tasks.querySelector('h3')!;
        taskHeading.tabIndex = -1; taskHeading.dataset.yoursFocus = 'pursuit-tasks';
        const composerFocus = () => focusTarget(tasks.querySelector<HTMLElement>('[data-yours-pursuit-task-title]') ?? taskHeading);
        const localDay = (at: number) => { const day = new Date(at);
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`; };
        if (snapshot.pursuit_tasks.length) {
          const list = el('ul', undefined, tasks); list.className = 'yours-pursuit-tasks';
          for (const task of snapshot.pursuit_tasks) {
            const row = el('li', undefined, list); row.dataset.yoursPursuitTask = task.id; row.dataset.done = String(task.done);
            row.toggleAttribute('data-saved', pursuitState?.task.saved?.id === task.id);
            el('span', task.title, row);
            const when = task.done ? task.completed_at !== undefined ? `Done ${yoursCalendarDate(localDay(task.completed_at))}` : 'Done'
              : task.due_at !== undefined ? `Due ${yoursCalendarDate(localDay(task.due_at))}` : '';
            if (when) el('span', ` · ${when}`, row).className = 'yours-muted';
            if (!task.done && options.pursuitTasks) button(row, 'Done', () => write(async () => {
              await options.pursuitTasks!.done(task.id); return { message: `${task.title}: done. It counts as a day worked on it.` };
            }, false, undefined, composerFocus()), `pursuit-task-done:${task.id}`);
          }
        } else el('p', pursuitActive(asset) ? 'No tasks yet. Finishing a task counts as a day worked on this pursuit.' : 'No tasks recorded.', tasks).className = 'yours-muted';
        const paging = snapshot.pursuit_task_page;
        if (pursuitState && paging && paging.total > snapshot.pursuit_tasks.length) {
          const nav = el('div', undefined, tasks); nav.className = 'yours-task-pages';
          const end = paging.offset + snapshot.pursuit_tasks.length;
          const go = (offset: number) => {
            if (!pursuitState) return;
            pursuitState.offset = offset; pursuitState.revealTask = undefined;
            return refresh(true, () => focusTarget(taskHeading));
          };
          el('span', `${paging.offset + 1}–${end} of ${paging.total} tasks`, nav);
          if (paging.offset) button(nav, 'Previous tasks', () => go(Math.max(0, paging.offset - PURSUIT_TASK_PAGE_SIZE)));
          if (end < paging.total) button(nav, 'Next tasks', () => go(end));
        }
        if (options.pursuitTasks && pursuitState && pursuitActive(asset)) mountPursuitComposer({
          parent: tasks, kind: 'task', work: pursuitState, pursuitId: asset.id, submit, read: options.read,
          create: ({ title, key }) => options.pursuitTasks!.add({ title, pursuit_id: asset.id, idempotency_key: key }),
        });
      }
      // D-343 slice 5 — its history: what the owner recorded doing or skipping on it in Close the day,
      // the latest first, each to correct or hide as an occasion's history is. A server older than
      // the slice sends a pursuit's page no history of its own (no `pursuit_activity`), so none shows.
      if (pursuitPage && snapshot.pursuit_activity) {
        const history = section(pursuitWorkspace ?? panels.overview, 'History'); history.dataset.yoursPursuitHistory = '';
        if (pursuitWorkspace) history.setAttribute('aria-label', 'History');
        const activity = snapshot.pursuit_activity[asset.id];
        if (activity) el('p', `Last worked on ${yoursCalendarDate(activity.last_on)}${activity.days_30 > 0
          ? ` · ${activity.days_30 === 1 ? '1 day' : `${activity.days_30} days`} in the last 30` : ''}`, history).className = 'yours-muted';
        // 2026-12-06 (the owner: "and the history shows that?"; D-342 §37) — its History from a server that keeps one: what
        // Close the day recorded and the tasks finished, of it and of its parts, newest first.
        if (snapshot.pursuit_history) {
          for (const line of snapshot.pursuit_history) {
            if (line.kind === 'record') renderCitedEpisode(history, line.episode, { collection: 'asset', id: asset.id }, !!pursuitWorkspace, line.through?.name);
            else {
              const item = card(history, line.task.title); item.classList.add('yours-event'); item.dataset.yoursHistoryTask = line.task.id;
              el('p', episodeDateWords({ from: line.at, to: line.at }), item).className = 'yours-event-date';
              el('p', 'Done · task', item).className = 'yours-muted';
              if (line.through) el('p', `Through ${line.through.name}`, item).className = 'yours-muted';
            }
          }
          if (snapshot.pursuit_history_more) button(history, 'Show earlier', () => {
            pursuitHistoryLimit = { id: asset.id, limit: (pursuitHistoryLimit?.id === asset.id ? pursuitHistoryLimit.limit : YOURS_PURSUIT_HISTORY_DEFAULT) + YOURS_PURSUIT_HISTORY_DEFAULT };
            void refresh(true);
          }, 'pursuit-history-more');
          if (!snapshot.pursuit_history.length) el('p', 'Nothing recorded yet. What you tell Close the day about it, and the tasks for it you finish, are kept here.', history).className = 'yours-muted';
        } else {
          // The server lists a pursuit's page the episodes that cite it.
          for (const episode of snapshot.episodes) renderCitedEpisode(history, episode, { collection: 'asset', id: asset.id }, !!pursuitWorkspace);
          if (!snapshot.episodes.length) el('p', 'Nothing recorded yet. What you tell Close the day about it is kept here.', history).className = 'yours-muted';
        }
      }
      const openItems = section(overviewSide, 'Needs attention');
      const attention = yoursDisclosure(openItems, 'Open items'); attention.className = 'yours-attention'; attention.dataset.yoursDisclosure = `attention:${asset.id}`;
      const dueDates = snapshot.occurrences.map(item => item.due_on).filter((on): on is string => !!on && isAssetDate(on)).sort();
      const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      attention.open = !!snapshot.proposals.length || snapshot.occurrences.some(item => item.question || !!item.due_on && isAssetDate(item.due_on) && item.due_on <= today);
      openItems.classList.add('yours-attention-section'); openItems.querySelector('h3')!.hidden = !attention.open;
      attention.addEventListener('toggle', () => { openItems.querySelector('h3')!.hidden = !attention.open; });
      attention.querySelector('summary')!.textContent = [
        snapshot.occurrences.length ? `${snapshot.occurrences.length} open item${snapshot.occurrences.length === 1 ? '' : 's'}` : '',
        snapshot.proposals.length ? `${snapshot.proposals.length} suggestion${snapshot.proposals.length === 1 ? '' : 's'} to review` : '',
        dueDates[0] ? `Next due ${yoursCalendarDate(dueDates[0])}` : '',
      ].filter(Boolean).join(' · ');
      const attentionBody = el('div', undefined, attention); attentionBody.className = 'yours-content';
      snapshot.occurrences.forEach(item => renderOccurrence(attentionBody, item)); snapshot.proposals.forEach(item => renderProposal(attentionBody, item));
      openItems.hidden = !snapshot.occurrences.length && !snapshot.proposals.length;
      // §5.3 — forwarded proof proposes the close of an open task.
      if (snapshot.proof_addresses?.length && snapshot.occurrences.some(item => item.closes_by_proof)) {
        el('p', `To close one with proof, forward the email that shows it was done to ${snapshot.proof_addresses.join(' or ')} from that same mailbox, then accept the proposal it makes here.`, attentionBody)
          .setAttribute('data-yours-proof-addresses', '');
      }
      const assetWriters = (snapshot.observation_bindings ?? []).filter(binding => binding.asset_id === asset.id);
      const rulesWorkspace = assetRules && !pursuitPage && desktopMedia?.matches && assetWriters.length ? el('div', undefined, panels.rules) : undefined;
      if (rulesWorkspace) rulesWorkspace.dataset.yoursAssetRulesWorkspace = '';
      const rules = section(rulesWorkspace ?? panels.rules, 'Rules');
      rules.classList.add('yours-rules');
      const reviews = snapshot.asset_rule_reviews;
      if (reviews) button(sectionActions(rules), 'Add rule', () => open({ type: 'rule', asset })).className = 'yours-primary';
      else el('p', 'Update your Recued server and reload this page to change rules.', rules).className = 'yours-muted';
      if (!asset.rules.length) yoursEmpty(rules, 'No rules yet. Add one when a fact needs a reminder or an action.');
      const ruleItems = asset.rules.map(rule => {
        const review = reviews?.find(row => row.rule_id === rule.id);
        const item = card(rules, rule.title, undefined, ['rule', asset.id, rule.id]);
        item.dataset.yoursRule = rule.id;
        item.tabIndex = -1; item.dataset.yoursFocus = JSON.stringify(['source', 'rule', rule.id]);
        const occurrence = snapshot!.occurrences.find(o => o.asset_id === asset.id && o.rule_id === rule.id);
        const overview = el('div', undefined, item); overview.className = 'yours-rule-status';
        const state = occurrence?.question ? 'Needs a date' : occurrence && !occurrence.commitment ? 'Open notice' : taskWords(rule, review);
        const deadline = ruleDeadline(review);
        el('strong', [state, deadline].filter(Boolean).join(' · '), overview);
        if (occurrence) {
          const due = link(overview, 'Open in Due', '#yours/occurrences');
          due.addEventListener('click', () => updateListContinuity<DueListView>(doc, dueContinuityKey,
            { focusedId: occurrence.id, previewId: occurrence.id, filter: { sphere: '' } }));
        }
        const source = ruleSource(asset, rule);
        const origin = el('p', undefined, item); origin.className = 'yours-rule-source';
        if (source.href) link(origin, source.label, source.href);
        else el('span', source.label, origin);
        el('span', rule.consequence === 'floor' ? 'Safety, legal or travel' : 'Routine', origin).className = 'yours-state';
        const delivery = el('p', undefined, item);
        el('strong', ruleDelivery(rule, review), delivery);
        if (rule.enabled && rule.reaction.notify && !rule.muted && (!review?.task || review.task.state === 'pending') && !review?.needs_input) {
          delivery.append(` · ${ruleScheduleSummary(rule)}`);
        }
        const details = el('details', undefined, item);
        details.dataset.yoursDisclosure = `rule-details:${rule.id}`;
        el('summary', 'How this rule works', details);
        el('p', `${assetRuleWhenWords(rule.when)}. ${rule.reaction.state ? 'Show while active' : rule.reaction.occurrence === 'action'
          ? 'Create a task' : rule.reaction.occurrence === 'notice' ? 'Create a notice' : 'Nothing under Due'}${rule.reaction.emit ? ' and emit an event' : ''}.`, details);
        el('p', `Saved schedule · ${ruleScheduleSummary(rule)}`, details).className = 'yours-muted';
        if (rule.when.kind === 'condition' || rule.when.kind === 'objective') {
          const path = `${rule.when.kind === 'condition' ? 'observations' : 'readings'}.${rule.when.field}`;
          if (!assetWriters.some(binding => binding.enabled && binding.available !== false && binding.fields.includes(path))) {
            el('p', 'Nothing writes this yet. Enroll an observation writer or record it yourself.', details);
          }
        }
        const actions = yoursActions(item);
        const save = ruleSave(item, review);
        if (review) {
          const ref = { asset_id: asset.id, rule_id: rule.id, expected_revision: review.revision };
          const protectedRule = rule.consequence === 'floor';
          const pending = review.task?.state === 'pending';
          const task = `“${rule.title}”${review.due_on ? ' due ' + yoursCalendarDate(review.due_on) : ''}`;
          const heading = el('header', undefined, item);
          heading.className = 'yours-rule-heading';
          heading.append(item.querySelector('h3')!); item.prepend(heading);
          button(heading, 'Edit rule', () => open({ type: 'rule', asset, rule }), undefined, 'rename').classList.add('yours-primary');
          if (review.can_replace) {
            button(actions, 'Create replacement task', () => {
              if (doc.defaultView?.confirm(`Create a new task for ${task}? The cancelled task stays in history.`))
                return save({ action: 'rule.replace_task', ...ref });
            });
          }
          if (rule.enabled && rule.reaction.notify && (!review.task || pending)) {
            button(actions, rule.muted ? 'Unmute' : 'Mute', () => {
              const confirm = protectedRule && !rule.muted;
              if (confirm && !doc.defaultView?.confirm(`Mute reminders for ${task}? This is a safety, legal or travel rule.${pending ? ' The task stays open.' : ''}`)) return;
              return save({ action: 'rule.mute', ...ref, muted: !rule.muted, ...(confirm ? { confirm_floor_mute: true } : {}) });
            }, 'toggle-reminders');
          }
          button(yoursMenu(actions, rule.title, ['rule', asset.id, rule.id]), 'Delete rule', () => {
            if (!doc.defaultView?.confirm(`Delete ${protectedRule ? 'the safety, legal or travel rule ' : ''}${task}?${pending ? ' This also cancels the open task. Mute keeps it open.' : ''}`)) return;
            return save({ action: 'rule.delete', ...ref, ...(protectedRule ? { confirm_floor_delete: true } : {}),
              ...(pending ? { confirm_task_cancel: true } : {}) });
          }).className = 'yours-danger';
        }
        if (options.context) button(actions, 'Explain this rule', () => open({ type: 'context', request: { root: { kind: 'rule', asset_id: asset.id, rule_id: rule.id } } }), `explain-rule-${rule.id}`);
        return { item, rule, review };
      });
      if (assetRules) mountRuleList(rules, ruleItems, selectedRule, id => {
        selectedRule = id;
        updateListContinuity<{ assetId: string }>(doc, ruleKey, { focusedId: id, filter: { assetId: asset.id } });
      });
      const comparisons = renderAssetComparisons(overviewSide, asset, snapshot.reading_comparisons,
        (field, origin) => open({ type: 'reading', asset, field }, focusTarget(origin)), { editSavedReadings: !!overviewWorkspace });
      // A goal pursuit holds values like a Body, but keeps its own overview.
      const isBody = asset.settings.values_on_request === true && !isPursuit(asset);
      const readings = section(overviewMain, bodyPage ? 'Readings' : 'Conditions and readings');
      const readingActions = yoursActions(readings);
      if (bodyPage) {
        readings.dataset.yoursBodyReadings = '';
        const head = el('div', undefined, readings);
        head.className = 'yours-body-heading';
        head.append(readings.querySelector('h3')!, readingActions);
      }
      readingActions.classList.add('yours-reading-actions');
      const facts = section(overviewMain, 'Facts and settings');
      if (overviewWorkspace) overviewSide.hidden = openItems.hidden && !comparisons;
      else {
        // Keep attention first. On a Body the primary task is recording, even before the first reading.
        if (!isBody) overviewMain.insertBefore(facts, readings);
        if (comparisons) overviewMain.append(comparisons);
      }
      // D-339 slice 12a — on a Body's page, the owner's chats' switch for every Body's numbers.
      if (snapshot.body_numbers && asset.class_id === 'body') {
        const chats = snapshot.body_numbers.chats;
        const numbers = section(overviewMain, BODY_NUMBERS_TITLE); numbers.dataset.yoursBodyNumbers = chats;
        numbers.tabIndex = -1;
        if (bodyPage) overviewMain.insertBefore(numbers, facts);
        el('p', BODY_NUMBERS_INTRO, numbers).className = 'yours-muted';
        const choices = el('fieldset', undefined, numbers); el('legend', 'Your chats and the numbers', choices);
        for (const choice of BODY_NUMBERS_CHOICES) {
          const host = el('label', undefined, choices); host.className = 'yours-radio';
          const input = el('input', undefined, host); input.type = 'radio'; input.name = 'body-numbers'; input.value = choice.mode;
          input.checked = choice.mode === chats; input.disabled = options.bodyNumbers === undefined;
          input.dataset.yoursBodyNumbersChoice = choice.mode; input.dataset.yoursFocus = `body-numbers-${choice.mode}`;
          el('span', `${choice.label}: ${choice.words}`, host);
          input.addEventListener('change', () => { if (input.checked && choice.mode !== chats) void setBodyNumbers(choice.mode); });
        }
      }
      // D-404 slice E — the installed recipes that work on things of its type, each opening its page.
      if (snapshot.thing_recipes?.length) {
        const used = section(overviewMain, 'Recipes for it'); used.dataset.yoursThingRecipes = '';
        el('p', 'Installed recipes that work on things of its type.', used).className = 'yours-muted';
        const list = el('ul', undefined, used);
        for (const recipe of snapshot.thing_recipes) {
          link(el('li', undefined, list), recipe.name, serializeShellRoute('recipes', recipe.id)).dataset.yoursThingRecipe = recipe.id;
        }
      }
      const evidence = evidenceRequests(asset);
      const pendingEvidence = evidence.read();
      if (pendingEvidence) {
        const notice = el('div', undefined, readings); notice.className = 'evidence-receipt';
        el('strong', 'One evidence save is unconfirmed', notice);
        el('p', 'Checking confirms the saved version or stops a request that hasn’t arrived yet.', notice);
        button(notice, 'Check evidence save', () => write(() => evidence.check(options.change, pendingEvidence)), 'check-evidence').className = 'yours-primary';
      } else if (evidenceNotice?.evidence_resolution && evidenceNotice.id === asset.id && message === evidenceNotice.message) {
        const receipt = el('div', undefined, readings); receipt.className = 'evidence-receipt';
        receipt.dataset.yoursEvidenceReceipt = ''; receipt.tabIndex = -1; receipt.append(status);
        evidenceReceipt(receipt, asset, evidenceNotice.evidence_resolution, readFileMetadata, options.files, routeAbort.signal);
      }
      readings.hidden = !pendingEvidence && !evidenceNotice && !overviewWorkspace && !isBody && !Object.keys(asset.readings).length && !Object.keys(asset.observations).length;
      const record = button(readingActions, 'Record reading', () => open({ type: 'reading', asset }));
      button(readingActions, 'Record condition', () => open({ type: 'condition', asset }));
      if (bodyPage) record.classList.add('yours-primary');
      const setup = bodyPage ? el('div') : readings;
      const setupActions = bodyPage ? yoursActions(setup) : readingActions;
      // D-339 slice 19 — a Body's summary sets itself up when the Body is added. One added before, or one whose
      // summary was enrolled for an older version of the recipe, says so here, with the owner's one step to fix it.
      if (asset.class_id === BODY_CLASS_ID) {
        const summary = (snapshot.observation_bindings ?? []).filter(binding => binding.asset_id === asset.id && binding.enabled
          && binding.actor_ref === `recipe:${BODY_SUMMARY_RECIPE_ID}`);
        // Ready: the installed version, for every reading and condition the Body has (a type update can add some).
        const bodyFields = [...Object.keys(asset.readings).map(name => `readings.${name}`), ...Object.keys(asset.observations).map(name => `observations.${name}`)];
        const current = summary.filter(binding => binding.available !== false);
        if (!current.some(binding => bodyFields.every(field => binding.fields.includes(field)))) {
          const reason = !summary.length ? 'none' : !current.length ? 'older' : 'fields';
          const why = el('p', reason === 'none' ? 'Its summary isn’t set up, so no reading reaches it from Records.'
            : reason === 'older' ? 'Its summary was set up for an older version of it, so it can’t write the readings. Set it up again.'
              : 'Its summary was set up before some of its readings were added, so it can’t write them. Set it up again.', setup);
          why.className = 'yours-muted'; why.dataset.yoursBodySummary = reason;
          button(setupActions, 'Set up the summary', () => change({ action: 'body.summary.setup', asset_id: asset.id }), 'body-summary-setup');
        }
      }
      // D-339 slice 21 — Connect Apple Health, on every Body: its three steps, and where each stands.
      if (options.appleHealth && asset.class_id === BODY_CLASS_ID) {
        const appleHealth = options.appleHealth;
        button(setupActions, 'Connect Apple Health', loadEditor(async () => ({ type: 'apple_health', asset, state: await appleHealth.state() })), 'apple-health');
      }
      // D-339 slice 20 — a Wearable's sync check sets itself up once it belongs to a Body. One under no Body says
      // what to do; one whose check is not ready (none, or an older version's) offers the owner's one step.
      if (asset.class_id === WEARABLE_CLASS_ID) {
        const check = (snapshot.observation_bindings ?? []).filter(binding => binding.asset_id === asset.id && binding.enabled
          && binding.actor_ref === `recipe:${WEARABLE_CHECK_RECIPE_ID}`);
        const conditions = Object.keys(asset.observations).map(name => `observations.${name}`);
        if (!check.some(binding => binding.available !== false && conditions.every(field => binding.fields.includes(field)))) {
          // Its parent, when the page has it, says whether that is a Body; the server decides when it doesn't.
          const parentRow = snapshot.related_assets.find(row => row.id === asset.belongs_to);
          const underBody = parentRow ? parentRow.class_id === BODY_CLASS_ID : Boolean(asset.belongs_to);
          const reason = !underBody ? 'no-body' : check.length ? 'older' : 'none';
          const why = el('p', reason === 'no-body' ? `Its sync check starts once it belongs to a Body: pick its Body with ${asset.belongs_to ? 'Change parent' : 'Choose parent'}.`
            : reason === 'older' ? 'Its sync check needs setting up again after an update.'
              : 'Its sync check isn’t set up, so nothing notices if it stops syncing.', readings);
          why.className = 'yours-muted'; why.dataset.yoursWearableCheck = reason;
          if (reason !== 'no-body') button(readingActions, 'Set up the sync check', () => change({ action: 'wearable.check.setup', asset_id: asset.id }), 'wearable-check-setup');
        }
      }
      if (options.writerSetup && Object.keys(HOME_ASSISTANT_WRITER_SETUP.fields).some(path => {
        const [group, key] = path.split('.') as ['readings' | 'observations', string]; return Object.hasOwn(asset[group], key);
      })) button(readingActions, 'Automatic updates', () => open({ type: 'writer_setup', asset }), 'automatic-updates');
      const writers = rulesWorkspace ? section(rulesWorkspace, 'Observation writers') : yoursDisclosure(panels.rules, 'Observation writers');
      const writerInstructions = 'Choose an installed recipe and the fields it can report. A changed recipe needs your review again.';
      if (rulesWorkspace) {
        writers.dataset.yoursAssetRuleWriters = ''; writers.setAttribute('aria-label', 'Observation writers');
        if (!assetWriters.length) yoursEmpty(writers, 'No observation writers enrolled.');
      } else el('p', writerInstructions, writers);
      const writerRequest = writersFor(asset);
      const pendingWriter = writerRequest.read();
      if (pendingWriter && (assetRules || assetOverview)) {
        const notice = el('div', undefined, assetRules ? writers : readings);
        notice.className = 'writer-pending';
        el('strong', 'One writer change is unconfirmed', notice);
        el('p', 'Check whether it was saved. This stops the change if it hasn’t arrived yet.', notice);
        button(notice, 'Check writer access', () => write(() => writerRequest.check(options.change, pendingWriter)));
        if (assetRules && !rulesWorkspace) openDisclosures.set('Observation writers', true);
      } else if (writerNotice && writerNotice.message === message && (assetRules || assetOverview)) {
        const receipt = el('div', undefined, assetRules ? writers : readings);
        receipt.tabIndex = -1; receipt.dataset.writerReceipt = ''; receipt.append(status);
        const row = assetWriters.find(item => item.id === writerNotice!.id);
        if (row) {
          const recipe = snapshot.observation_recipes?.find(recipe => row.actor_ref === 'recipe:' + recipe.id);
          const access = !row.enabled ? 'Disabled' : row.available === false ? 'Needs review'
            : row.fields.map(field => assetObservationFieldName(field.split('.')[1]!)).join(', ');
          el('strong', (recipe?.name ?? 'Writer') + ' · ' + access, receipt);
        }
        if (assetRules && !rulesWorkspace) openDisclosures.set('Observation writers', true);
      }
      for (const binding of assetWriters) {
        const recipe = snapshot.observation_recipes?.find(recipe => binding.actor_ref === `recipe:${recipe.id}`);
        const item = card(writers, recipe?.name ?? 'Observation writer', undefined, ['writer', asset.id, binding.id]);
        const state = el('p', !binding.enabled ? 'Disabled' : binding.available === false ? 'Needs enrollment or review' : 'Enabled for these fields', item);
        if (rulesWorkspace) state.className = 'yours-state';
        el('p', binding.fields.map(path => { const [group, field] = path.split('.'); return `${assetObservationFieldName(field ?? path)} ${group === 'readings' ? 'reading' : 'condition'}`; }).join(', '), item);
        const version = binding.recipe_hash ? 'Version ' + binding.recipe_hash.slice(0, 8) : 'Earlier enrollment';
        const authority = el('small', version + (!binding.enabled ? ' · Access ended' : binding.available === false
          ? ' · Review the installed version' : ' · Manual priority applies unless you allow automatic updates.'), item);
        const identity = yoursDisclosure(item, 'Writer details');
        identity.dataset.yoursDisclosure = JSON.stringify(['writer-details', asset.id, binding.id]);
        el('code', `${binding.actor_ref} · ${binding.id}`, identity);
        const actions = rulesWorkspace ? yoursActions(item) : item;
        button(actions, 'Review writer', () => open({ type: 'writer', asset, binding_id: binding.id }));
        if (binding.enabled) button(actions, 'Disable writer', () => open({ type: 'writer', asset, binding_id: binding.id, disable: true }));
        if (rulesWorkspace) item.append(authority, identity);
      }
      if (rulesWorkspace) el('p', writerInstructions, writers).className = 'yours-muted';
      button(rulesWorkspace ? sectionActions(writers) : writers, 'Enroll writer', () => open({ type: 'writer', asset }));
      // A writer by the installed recipe's name, never its binding reference.
      const writerName = (ref: string): string => snapshot!.observation_recipes?.find(recipe => (snapshot!.observation_bindings ?? [])
        .some(binding => binding.source_ref === ref && binding.actor_ref === `recipe:${recipe.id}`))?.name ?? 'An observation writer';
      const observationControls = (item: HTMLElement, path: string, value: Asset['readings'][string] | Asset['observations'][string], sourceHost = item) => {
        const source = asset.field_sources[path];
        if (path.startsWith('readings.')) {
          if (source) renderAssetSource(sourceHost, source, `${asset.id}:${path}`, source.kind === 'observation' ? writerName(source.ref) : undefined);
          else el('small', 'Source not recorded.', sourceHost);
        }
        if (source?.kind !== 'owner') return;
        const updates = sourceHost !== item ? yoursDisclosure(item, 'Automatic updates') : item;
        if (updates !== item) {
          updates.dataset.yoursDisclosure = JSON.stringify(['body-updates', asset.id, path]);
          updates.querySelector('summary')!.dataset.yoursFocus = `updates-${path}`;
        }
        if (asset.automatic_updates?.[path] !== undefined) {
          el('p', 'Automatic updates allowed. Your entry stays until a fresh authorized observation arrives.', updates);
          if (!(snapshot!.observation_bindings ?? []).some(binding => binding.enabled && binding.available !== false && binding.asset_id === asset.id && binding.fields.includes(path)))
            el('p', 'No writer is ready for this field. Review observation writers under Rules.', updates);
        } else {
          el('p', 'Your entry takes priority over automatic updates to this field.', updates);
          if (asset.sync_state === 'live' && ['active', 'lent'].includes(asset.status))
            button(updates, 'Allow automatic updates', () => change({ action: 'asset.automatic_updates', id: asset.id, path, expected: { value, source } }), `allow-automatic-${path}`);
        }
      };
      // D-339 slice 14 — a Body keeps a reading for everything Apple Health can send. Those with no value yet
      // fold under one heading after the rest, each still there to type a value into; any other asset
      // lists them as before.
      const pursuitGoal = isPursuit(asset) ? readBodyGoal(asset.settings) : undefined;
      const readingValues = Object.values(asset.readings);
      const unknownReadings = readingValues.filter(reading => !reading).length;
      const entries: Parameters<typeof mountBodyOverview>[1] = [];
      const ranges = readBodyRanges(asset.settings);
      if (bodyPage && !snapshot.body_edits) el('p', 'Update your Recued server to edit goals and ranges with the current units.', readings).className = 'yours-notice';
      if (bodyPage && !readingValues.some(Boolean)) el('p', 'Record your first reading or connect a source to get started.', readings).className = 'yours-muted';
      const unset = isBody && unknownReadings > 0 ? el('details') : undefined;
      if (unset) {
        unset.className = 'yours-readings-unset'; unset.dataset.yoursReadingsUnset = '';
        unset.dataset.yoursDisclosure = JSON.stringify(['body-readings-unset', asset.id]);
        el('summary', `No value yet (${String(unknownReadings)})`, unset).dataset.yoursFocus = 'body-readings-unset';
      }
      let pursuitProgress: HTMLElement | undefined;
      for (const [name, reading] of Object.entries(asset.readings)) {
        // A goal pursuit's progress is its Body's reading (D-339 slice 15), shown in its Pursuit section.
        if (name === 'progress' && pursuitGoal) continue;
        const item = card(!reading && unset ? unset : readings, assetObservationFieldName(name), undefined, ['field', asset.id, 'readings', name]); item.dataset.yoursReading = name;
        item.classList.add('yours-reading-row');
        if (bodyPage && reading) item.dataset.yoursBodyReading = '';
        item.tabIndex = -1; item.dataset.yoursFocus = JSON.stringify(['source', 'reading', name]);
        const total = name === 'progress' && pursuitWorkspace && (tasks || snapshot.pursuit_milestones) ? pursuitTotal(asset) : undefined;
        const valueLine = el('p', total ? `${total.value} of ${total.total} ${total.unit}`
          : reading ? readingValueWords(reading.value, reading.unit) : 'Unknown', item);
        valueLine.className = 'yours-reading-value';
        if (total) {
          const meter = el('progress', undefined, item);
          meter.max = total.total; meter.value = total.value;
          meter.setAttribute('aria-label', 'Pursuit progress');
          meter.setAttribute('aria-valuetext', valueLine.textContent!);
        }
        // D-339 slice 7a — where it came from and the day it describes, when its writer cites them.
        const origin = reading ? readingOriginWords(name, reading.evidence, new Date()) : undefined;
        if (origin) el('span', ` · ${origin}`, valueLine).className = 'yours-reading-origin';
        const provenance = bodyPage && reading ? el('div', undefined, item) : undefined;
        if (provenance) provenance.className = 'yours-body-origin';
        if (reading) el('small', `Observed ${yoursDateTime(reading.as_of)}`, provenance ?? item);
        // D-339 slice 14 — why it has probably changed since it was measured, when it has.
        const stale = snapshot?.reading_staleness?.asset_id === asset.id ? snapshot.reading_staleness.readings.find(row => row.field === name) : undefined;
        if (reading && stale) { const note = el('p', staleWords(stale, new Date()), item); note.className = 'yours-reading-stale'; note.dataset.yoursReadingStale = stale.reason; }
        // D-339 slice 15 — its goal, with where it stands, one click from the goal's own page.
        const goalField = isBody && isBodyGoalField(name) ? name : undefined;
        const goals = goalField ? snapshot.goal_progress?.filter(row => row.goal.asset_id === asset.id && row.goal.reading === goalField) ?? [] : [];
        const goal = goals.length === 1 ? goals[0] : undefined;
        if (goals.length > 1) el('p', 'Several goals use this reading. Open each goal to review or end it.', item).className = 'yours-notice';
        for (const entry of goals) {
          const line = el('p', `${goalLineWords(entry, now)} · `, item); line.className = 'yours-reading-goal'; line.dataset.yoursReadingGoal = name;
          const visit = link(line, goals.length > 1 ? `Open ${entry.name}` : 'Open goal', `#yours/asset/${encodeURIComponent(entry.pursuit_id)}`);
          visit.dataset.yoursGoalLink = entry.pursuit_id;
          visit.dataset.yoursFocus = `body-goal-${entry.pursuit_id}`;
          visit.addEventListener('click', event => {
            if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            updateListContinuity(doc, bodyKey, { filter: { parent: asset.id, field: name }, focusedId: entry.pursuit_id, scroll: readListScroll(scrollHost) });
          });
        }
        const range = goalField ? ranges[goalField] : undefined;
        const review = !!range && rangeDue(range, today);
        if (range && goalField) {
          const points = snapshot.reading_trends?.asset_id === asset.id ? snapshot.reading_trends.readings.find(row => row.field === name)?.points ?? [] : [];
          const line = el('p', rangeLineWords(goalField, range, reading ?? undefined, points, today), item);
          line.className = 'yours-reading-range'; line.dataset.yoursReadingRange = name;
          if (review && reading && reading.unit === range.unit && snapshot.body_edits) {
            const due = el('p', `Set on ${readingDayDate(range.set_on, now)}, over 6 months ago. Is it still right? `, item);
            due.className = 'yours-reading-stale'; due.dataset.yoursRangeDue = name;
            const save = bodySaver(item);
            button(due, 'Still right', () => save({ action: 'range.set', asset_id: asset.id, reading: goalField,
              intent: 'confirm', expected: { unit: reading.unit, range } }), `range-still-${name}`);
          }
        }
        if (bodyPage && reading) entries.push({ field: name, reading, item, goals: goals.length, review, stale: !!stale,
          changedUnit: (!!range && range.unit !== reading.unit) || goals.some(row => row.goal.unit !== reading.unit) });
        // D-339 slice 7b — its last 30 days, when the server sent them for this asset.
        const trends = snapshot?.reading_trends;
        const trend = trends?.asset_id === asset.id ? trends.readings.find(row => row.field === name) : undefined;
        if (reading && trend) renderReadingSparkline(item, assetObservationFieldName(name), trend);
        if (reading && !bodyPage) renderEvidence(item, reading.evidence, fieldEvidence(asset, 'readings', name));
        const actions = yoursActions(item); const update = button(actions, 'Update reading', () => open({ type: 'reading', asset, field: name }), `reading-${name}`); update.textContent = 'Update'; update.setAttribute('aria-label', 'Update reading');
        if (goalField && reading && goals.length <= 1 && snapshot.body_edits) button(actions, goal ? 'Change goal' : 'Set a goal', () => open({ type: 'goal', body_id: asset.id, body_name: asset.name, field: goalField,
          now: { value: reading.value, unit: reading.unit },
          ...(goal ? { own: { pursuit_id: goal.pursuit_id, target: goal.goal.target, unit: goal.goal.unit, ...(goal.target_on ? { target_on: goal.target_on } : {}) } } : {}) }),
        `goal-${name}`).dataset.yoursGoalAction = name;
        if (goalField && reading && snapshot.body_edits) button(actions, range ? 'Change range' : 'Set your range', () => open({ type: 'range', body_id: asset.id, field: goalField,
          now: { value: reading.value, unit: reading.unit }, ...(range ? { own: range } : {}) }), `range-${name}`).dataset.yoursRangeAction = name;
        const more = yoursMenu(actions, `${assetObservationFieldName(name)} reading`, ['field', asset.id, 'readings', name]);
        if (options.readingHistory && correctionRequests(asset, name).read())
          el('p', 'A change is unconfirmed. Open Reading history to check it.', item).className = 'yours-notice';
        if (options.readingHistory) button(more, 'Reading history', loadEditor(async () => {
          try {
            const page = await options.readingHistory!.list({ asset_id: asset.id, field: name });
            return { type: 'reading_history', asset, field: name, page };
          } catch (cause) {
            if (classifyRpcError(cause).code === 'unknown_method') throw new Error('Update your Recued server to open reading history.');
            throw cause;
          }
        }), `reading-history-${name}`);
        button(more, 'Use in a rule', () => open({ type: 'rule', asset, initialField: { group: 'readings', field: name } }), `use-reading-${name}`);
        button(more, 'Keep updated from a source', () => open({ type: writerEditor(`readings.${name}`), asset, field: `readings.${name}` }), `writer-reading-${name}`);
        if (reading && !pendingEvidence) button(more, 'Add evidence', () => open({ type: 'evidence', asset, group: 'readings', field: name }), `evidence-reading-${name}`);
        if (options.context) button(more, 'Used by', () => open({ type: 'context', request: { root: { kind: 'field', asset_id: asset.id, group: 'readings', field: name } } }), `used-by-reading-${name}`);
        const originHost = name === 'progress' && pursuitWorkspace && (tasks || snapshot.pursuit_milestones)
          ? el('div', undefined, item) : item;
        if (originHost !== item) originHost.className = 'yours-progress-source';
        observationControls(originHost, `readings.${name}`, reading, provenance);
        if (reading && bodyPage && reading.evidence.length) {
          const details = yoursDisclosure(item, 'Evidence');
          details.dataset.yoursDisclosure = JSON.stringify(['body-evidence', asset.id, name]);
          renderEvidence(details, reading.evidence, fieldEvidence(asset, 'readings', name));
        }
        if (name === 'progress' && pursuitWorkspace && pursuitAbout && desktopMedia) {
          item.dataset.yoursPursuitProgress = '';
          pursuitProgress = item;
        }
      }
      if (pursuitWorkspace && pursuitAbout && desktopMedia && (tasks || pursuitProgress || snapshot.pursuit_milestones)) {
        layoutPursuitOverview = mountPursuitOverviewLayout({ workspace: pursuitWorkspace, about: pursuitAbout,
          assetId: asset.id, media: desktopMedia, tasks, progress: pursuitProgress });
      }
      if (bodyPage) mountBodyOverview(readings, entries, bodySelection, field => { bodySelection = field; });
      // D-339 slice 14 — BMI, worked out from the latest height and weight, never stored. WHO's range is an
      // adult's, so it shows for an adult, or when the Body has no birth date to say otherwise.
      const bmi = isBody ? bodyMassIndex(asset.readings.height ?? null, asset.readings.weight ?? null) : undefined;
      if (bmi !== undefined) {
        const item = card(readings, 'BMI'); item.classList.add('yours-reading-row'); item.dataset.yoursReading = 'bmi';
        el('p', trendNumber(bmi), item).className = 'yours-reading-value';
        el('small', `Worked out from ${readingValueWords(asset.readings.height!.value, asset.readings.height!.unit)} and ${readingValueWords(asset.readings.weight!.value, asset.readings.weight!.unit)}`, item);
        const birth = typeof asset.dates.birth_date === 'string' ? asset.dates.birth_date : '';
        const now = new Date(); const today = `${String(now.getFullYear())}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const age = birth ? ageOn(birth, today) : undefined;
        if (age === undefined || age >= WHO_ADULT_BMI.from_age) el('small', `WHO's healthy range for adults: ${String(WHO_ADULT_BMI.low)}–${String(WHO_ADULT_BMI.high)}`, item).dataset.yoursBmiRange = '';
      }
      if (bodyPage && setupActions.childElementCount) {
        setup.className = 'yours-body-setup';
        setup.prepend(el('h4', 'Reading sources'));
        readings.append(setup);
      }
      if (unset) readings.append(unset);
      if (bodyPage && Object.keys(asset.observations).length) el('h3', 'Conditions', readings);
      const expected = (asset.settings[ASSET_EXPECTED_PATTERNS] ?? {}) as Record<string, { active: boolean; at: number } | undefined>;
      for (const [name, observation] of Object.entries(asset.observations)) { const item = card(readings, assetObservationFieldName(name), undefined, ['field', asset.id, 'observations', name]); item.dataset.yoursCondition = name;
        item.classList.add('yours-reading-row');
        item.dataset.yoursField = `observations.${name}`; item.tabIndex = -1; item.dataset.yoursFocus = JSON.stringify(['source', 'field', `observations.${name}`]);
        const source = asset.field_sources[`observations.${name}`];
        // D-340 §4 — past its `until`, a condition no longer holds: "Ended", not "Present".
        const holds = assetConditionHolds(observation, Date.now());
        el('p', observation ? `${holds ? 'Present' : observation.active ? 'Ended' : 'Clear'} · ${observation.certainty}${holds && observation.until !== undefined
          ? ` · until ${yoursDateTime(observation.until)}` : ''}` : 'Unknown', item).className = 'yours-reading-value';
        if (observation) {
          el('small', `Observed ${yoursDateTime(observation.as_of)}`, item);
        }
        if (source) renderAssetSource(item, source, `${asset.id}:observations.${name}`, source.kind === 'observation' ? writerName(source.ref) : undefined);
        else el('small', 'Source not recorded.', item);
        if (observation) renderEvidence(item, observation.evidence, fieldEvidence(asset, 'observations', name));
        const actions = yoursActions(item); button(actions, 'Update condition', () => open({ type: 'condition', asset, field: name }), `condition-${name}`);
        const more = yoursMenu(actions, `${assetObservationFieldName(name)} condition`, ['field', asset.id, 'observations', name]);
        button(more, 'Use in a rule', () => open({ type: 'rule', asset, initialField: { group: 'observations', field: name } }), `use-condition-${name}`);
        button(more, 'Keep updated from a source', () => open({ type: writerEditor(`observations.${name}`), asset, field: `observations.${name}` }), `writer-condition-${name}`);
        if (observation && !pendingEvidence) button(more, 'Add evidence', () => open({ type: 'evidence', asset, group: 'observations', field: name }), `evidence-condition-${name}`);
        if (options.context) button(more, 'Used by', () => open({ type: 'context', request: { root: { kind: 'field', asset_id: asset.id, group: 'observations', field: name } } }), `used-by-condition-${name}`);
        observationControls(item, `observations.${name}`, observation);
        // §4.10 — the owner's word that a present condition is intended, kept for this asset;
        // the rule clock raises nothing for it (`assetConditionExpected`). It sends this one
        // setting: re-sending the others would mark them as typed by the owner.
        const { [name]: mark, ...otherMarks } = expected;
        if (mark) {
          el('p', `You marked this as expected on ${formatClientDateTime(mark.at)}. While it is present, it raises no task or reminder.`, item);
          button(item, 'Not expected after all', () => change({ action: 'asset.update', id: asset.id,
            patch: { settings: { [ASSET_EXPECTED_PATTERNS]: Object.keys(otherMarks).length ? otherMarks : null } } }), `unexpected-${name}`);
        } else if (observation && holds) button(item, 'That’s expected', () => change({ action: 'asset.update', id: asset.id, patch: { settings: {
          [ASSET_EXPECTED_PATTERNS]: { ...expected, [name]: { active: true, at: observation.as_of } } } } }), `expected-${name}`); }
      // §15.3 — each value with where it came from and what can replace it (its rank).
      facts.dataset.yoursFacts = ''; facts.tabIndex = -1;
      const factActions = sectionActions(facts);
      const copies = readingRequests(asset);
      const pendingCopy = copies.read();
      if (pendingCopy) {
        const notice = el('div', undefined, facts);
        notice.className = 'reading-receipt';
        el('strong', 'One reading is unconfirmed', notice);
        el('p', 'Check the original save before recording another note. Checking stops a request that hasn’t arrived yet.', notice);
        button(notice, 'Check save', () => write(() => copies.check(options.change, pendingCopy)), 'check-reading').className = 'yours-primary';
      } else if (readingNotice?.attribute_reading_resolution && readingNotice.id === asset.id && message === readingNotice.message) {
        const receipt = el('div', undefined, facts); receipt.className = 'reading-receipt';
        receipt.dataset.yoursReadingReceipt = ''; receipt.tabIndex = -1; receipt.append(status);
        const result = readingNotice.attribute_reading_resolution;
        readingReceipt(receipt, asset, result, snapshot.occurrences);
        if (result.status === 'saved') {
          const links = yoursActions(receipt);
          if (options.readingHistory) button(links, 'Review in history', loadEditor(async () => ({
            type: 'reading_history', asset, field: result.field,
            page: await options.readingHistory!.list({ asset_id: asset.id, field: result.field }),
          })), 'review-copy');
        }
      }
      const factRequests = factsForAsset(asset);
      const pendingFact = factRequests.read();
      if (pendingFact) {
        el('p', 'One fact save is unconfirmed. Check whether it went through before editing another fact.', facts);
        button(factActions, 'Check save', () => {
          factTarget = undefined;
          return write(() => factRequests.check(options.change, pendingFact));
        }).className = 'yours-primary';
      } else button(factActions, 'Add fact', () => open({ type: 'fact', asset, group: 'attributes' })).className = 'yours-primary';
      if (factNotice && factNotice === message && !factTarget) facts.append(status);
      if (readings.hidden) { const more = yoursMenu(factActions, 'facts', ['facts', asset.id]);
        button(more, 'Record reading', () => open({ type: 'reading', asset })); button(more, 'Record condition', () => open({ type: 'condition', asset })); }
      const definition = el('dl', undefined, facts); definition.className = 'yours-facts';
      const factRows: Array<[path: string, name: string, value: unknown]> = [
        ...Object.entries(asset.dates).map(([name, value]): [string, string, unknown] => [`dates.${name}`, name, value]),
        ...Object.entries(asset.attributes).filter(([key]) => key !== ASSET_DOCUMENT_DETAILS_ATTRIBUTE).map(([name, value]): [string, string, unknown] => [`attributes.${name}`, name, value]),
        // The Body's conversation and its approvals are shown in "Ask with the numbers", not as a fact.
        // Slice 16: and its own ranges, which show under their readings.
        ...Object.entries(asset.settings).filter(([key]) => key !== ASSET_EXPECTED_PATTERNS && key !== ASSET_CHAT_CONVERSATION && key !== BODY_RANGES_SETTING)
          .filter(([key, value]) => !bodyPage || bodySettingValue(key, value) !== undefined).map(([name, value]): [string, string, unknown] => [`settings.${name}`, name, value]),
        ...(asset.holder_contact ? [['holder_contact', 'holder', holderName(asset.holder_contact)] as [string, string, unknown]] : []),
        ...(['document_number', 'serial_number', 'exact_address'] as const).flatMap((name): Array<[string, string, unknown]> => asset[name] === undefined ? [] : [[name, name, asset[name]]]),
      ].filter(([path]) => !pursuitPage || !PURSUIT_FACTS.has(path));
      for (const [path, name, value] of factRows) {
        const bodySetting = bodyPage && path.startsWith('settings.');
        const row = el('div', undefined, definition); row.className = 'yours-fact'; el('dt', bodySetting ? bodySettingName(name) : factName(name), row);
        row.dataset.yoursField = path; row.tabIndex = -1; row.dataset.yoursFocus = JSON.stringify(['source', 'field', path]);
        const detail = el('dd', bodySetting ? bodySettingValue(name, value) : value === null ? 'Unknown' : typeof value === 'object' ? JSON.stringify(value) : path.startsWith('dates.') && typeof value === 'string' ? yoursCalendarDate(value) : String(value), row); detail.dataset.yoursFact = path;
        el('small', factRole(path, value), detail).className = 'text-fact-role';
        if (factNotice && factNotice === message && factTarget === path) detail.append(status);
        if (path.startsWith('dates.') && typeof value === 'string') detail.title = value;
        const inheritedFrom = asset.inherited_fields?.[path]; const source = asset.field_sources[path];
        if (inheritedFrom) el('small', `Same as ${parentName(inheritedFrom)}.`, detail);
        else if (source) renderAssetSource(detail, source, `${asset.id}:${path}`);
        if (path === 'document_number' || path === 'serial_number' || path === 'exact_address') el('small', ASSET_IDENTIFYING_FIELD_NOTE, detail);
        if (path.startsWith('dates.')) {
          const actionHost = el('dd', undefined, row); actionHost.className = 'yours-fact-actions'; const more = yoursMenu(actionHost, name.replaceAll('_', ' '), ['fact', asset.id, path]);
          button(more, 'Record date', () => open({ type: 'date', asset, field: name }, focusTarget(row)), `record-date-${name}`);
          button(more, 'Use in a rule', () => open({ type: 'rule', asset, initialField: { group: 'dates', field: name } }), `use-date-${name}`);
          if (options.context) button(more, 'Used by', () => open({ type: 'context', request: { root: { kind: 'field', asset_id: asset.id, group: 'dates', field: name } } }), `used-by-date-${name}`);
        }
        const identifying = path === 'document_number' || path === 'serial_number' || path === 'exact_address';
        if (identifying || (path.startsWith('attributes.') || path.startsWith('settings.') && !['nationality', 'valid_for'].includes(name))
          && (value === null || ['string', 'number', 'boolean'].includes(typeof value))) {
          if (pendingFact && !(path.startsWith('attributes.') && typeof value === 'string')) continue;
          const actionHost = el('dd', undefined, row); actionHost.className = 'yours-fact-actions';
          const more = yoursMenu(actionHost, bodySetting ? bodySettingName(name) : name.replaceAll('_', ' '), ['fact', asset.id, path]);
          if (!pendingFact) button(more, identifying ? `Edit ${factName(name).toLowerCase()}` : 'Edit fact', () =>
            open({ type: 'fact', asset, group: identifying ? 'identity' : path.startsWith('attributes.') ? 'attributes' : 'settings', field: name }), `edit-fact-${path}`, 'rename');
          if (!pendingCopy && path.startsWith('attributes.') && typeof value === 'string') button(more, 'Record as a reading', () => open({ type: 'attribute_reading', asset, attribute: name }), `record-attribute-${name}`);
        }
      }
      if (pursuitWorkspace || bodyPage) {
        const technical = definition.querySelectorAll(bodyPage ? '[data-yours-field^="settings."]'
          : '[data-yours-field="settings.class_version"],[data-yours-field="settings.class_rule_ids"]');
        if (technical.length) {
          const settings = yoursDisclosure(facts, bodyPage ? 'Body settings' : 'Class settings');
          settings.querySelector('summary')!.dataset.yoursFocus = 'class-settings';
          settings.dataset.yoursDisclosure = `class-settings:${asset.id}`;
          const values = el('dl', undefined, settings); values.className = 'yours-facts';
          values.append(...technical);
          if (!definition.children.length) definition.remove();
        }
      }
      if (!factRows.length) yoursEmpty(facts, 'No facts recorded yet. Add a name and a value, such as length and 25 meters.');
      const related = section(overviewMain, 'Belongs to, parts and contracts');
      const contentsReview = contentsChecks?.review;
      if (contentsReview && !pendingContents) {
        const actions = sectionActions(related);
        button(actions, 'Check contents', origin => checkContents(origin, contentsReview), 'check-contents');
        const lending = loans?.asset_id === asset.id ? loans : undefined;
        const pause = lending?.lending_pause;
        const reviewPause = options.reviewLendingPause;
        const checkId = lending?.pause_from_check_id;
        if (reviewPause && checkId) button(actions, 'Pause lending', async origin => {
          if (busy || disposed || selected !== asset.id) return;
          let refreshAfterReview = false;
          const result = await openAssetLendingPause(doc, {
            asset, checkId, today: serverDay(), signal: routeAbort.signal,
            review: async input => {
              try { return await reviewPause(input); }
              catch (cause) { refreshAfterReview ||= classifyRpcError(cause).code === 'resource_changed'; throw cause; }
            },
            save: async input => {
              busy = true; refreshAfterReview = true; setError(''); paintStatus();
              try { return await options.change(input); }
              finally { busy = false; if (!disposed) paintStatus(); }
            },
          });
          if (disposed || selected !== asset.id) return;
          if (result) message = result.message;
          if (refreshAfterReview) await refresh(true);
          if (!disposed) restoreEditorFocus(refreshAfterReview ? { ...origin, key: 'check-contents' } : origin);
        }, 'pause-lending');
        if (pause?.resume_check_id) {
          const check_id = pause.resume_check_id;
          button(actions, 'Resume lending', async origin => {
            await change({ action: 'asset.lending.resume', asset_id: asset.id, asset_created_at: asset.created_at,
              pause_id: pause.id, check_id });
            if (!disposed) restoreEditorFocus({ ...origin, key: 'check-contents' });
          }, 'resume-lending');
        }
      }
      const parent = snapshot.related_assets.find(row => row.id === asset.belongs_to);
      if (parentNotice && parentNotice === message) { status.classList.add('parent-saved'); related.append(status); }
      if (parent) link(related, `Belongs to ${assetWithSerial(parent)}`, `#yours/asset/${encodeURIComponent(parent.id)}`);
      else el('p', asset.belongs_to ? 'The parent asset is unavailable.' : 'No parent asset.', related);
      for (const row of snapshot.related_assets.filter(row => row.id !== asset.belongs_to)) link(related, `${row.name} · ${row.retirement === 'part' ? 'part' : 'contract'}`, `#yours/asset/${encodeURIComponent(row.id)}`);
      button(related, asset.belongs_to ? 'Change parent' : 'Choose parent', () => open({ type: 'parent', asset }), 'asset-parent');
      const records = section(overviewMain, 'Linked records');
      records.dataset.yoursLinkedRecords = '';
      records.tabIndex = -1;
      if (linkNotice && linkNotice === message) records.append(status);
      const linkRequests = linksFor(asset);
      const pendingLink = linkRequests.read();
      if (pendingLink) {
        const alert = el('div', undefined, records);
        alert.className = 'record-alert';
        el('p', 'Link change unconfirmed. Checking confirms a saved change or stops a request that hasn’t arrived.', alert);
        button(alert, 'Check link', () => write(() => linkRequests.check(options.change, pendingLink)));
      }
      for (const item of snapshot.asset_links ?? []) {
        const row = el('div', undefined, records);
        row.className = 'record-row';
        const details = el('div', undefined, row);
        link(details, assetLinkName(item.record), `#yours/asset/${encodeURIComponent(item.record.id)}`);
        el('p', [item.kind === 'merged' ? 'Merge history' : 'Same item', item.record.place].filter(Boolean).join(' · '), details).className = 'yours-muted';
        if (item.kind === 'linked' && !pendingLink) button(row, 'Remove link', () =>
          open({ type: 'same_thing', asset, remove: item.record }), `remove-link-${item.record.id}`);
      }
      if (!snapshot.asset_links?.length) el('p', 'No other records linked.', records);
      if (!pendingLink) button(records, 'Link another record for the same thing', () => open({ type: 'same_thing', asset }), 'link-asset');

      // D-336 slice D — what memory says about this thing, one sentence a note, each
      // opening its note. Shown only when a note names it, or when the read failed.
      if (relationshipsFailed || (relationships?.claims.length ?? 0) > 0) {
        const relations = section(overviewMain, 'Relationships'); relations.dataset.yoursRelationships = '';
        if (relationshipsFailed) el('p', 'Relationships could not be read. Refresh to retry.', relations).setAttribute('role', 'status');
        for (const row of relationships?.claims ?? []) {
          const item = el('p', undefined, relations); item.dataset.yoursRelationship = row.memory_id;
          link(item, memoryClaimSentence(row.claim), serializeShellRoute('data', 'memory', row.memory_id));
          // The space is outside the phrase, so a narrow line breaks before it, never inside it.
          if (row.by === 'name') { item.append(' '); const note = el('span', 'matched by name', item); note.className = 'yours-muted'; }
          // D-336 (spec §45) — and links it to this thing, where one end names it in words.
          if (row.by === 'name' && options.memory && (row.origin_actor === 'user_self' || row.origin_actor === 'contracted_user')
            && claimEndNamingInWords(row.claim, asset.name, 'thing') !== undefined) {
            item.append(' ');
            button(item, 'Link to this thing', () => linkThing(row.memory_id, asset), `link-thing-${row.memory_id}`)
              .setAttribute('aria-label', `Link to this thing: ${memoryClaimSentence(row.claim)}`);
          }
        }
        if (relationships?.more === true) el('p', 'The newest 50 are shown.', relations).className = 'yours-muted';
      }
      if (view === 'files') mountAssetFiles(panels.files, asset, filesAvailable ? files : undefined, {
        rpc: options, state: filePage, signal: routeAbort.signal, write, done: fileSaved, error: showError,
        edit: value => open(value, fileFocus(value.file._id)),
        metadata: (id, retry) => retry ? refreshFileMetadata(id) : readFileMetadata(id),
        retry: () => refresh(true).then(() => restoreEditorFocus(fileFocus())),
        typing: () => { typing = true; },
      });
      if (view === 'activity' && contentsChecks?.checks.length) {
        const checks = section(panels.activity, 'Contents checks');
        checks.setAttribute('aria-label', 'Contents checks');
        const list = yoursList(checks);
        const seen = new Set<string>();
        const append = (rows: typeof contentsChecks.checks) => {
          let first: HTMLElement | undefined;
          for (const check of rows) {
            if (seen.has(check.id)) continue;
            seen.add(check.id);
            const details = el('details', undefined, list);
            details.className = 'yours-card';
            const summary = el('summary', undefined, details);
            first ??= summary;
            el('time', yoursDateTime(check.checked_at), summary).dateTime = new Date(check.checked_at).toISOString();
            const counts = (['missing', 'found', 'on_loan'] as const).map(outcome => {
              const count = check.parts.filter(part => part.outcome === outcome).length;
              return count ? `${count} ${contentsOutcomeLabel[outcome].toLowerCase()}` : '';
            }).filter(Boolean);
            summary.append(` · ${counts.join(' · ')}`);
            details.append(contentsFindings(doc, check));
          }
          return first;
        };
        append(contentsChecks.checks);
        let offset = contentsChecks.next_offset;
        if (offset !== undefined) {
          const older = button(checks, 'Show older checks', async () => {
            if (offset === undefined) return;
            older.disabled = true;
            try {
              const page = (await options.read({ asset_id: asset.id, contents_check_offset: offset })).asset_contents_checks;
              if (!older.isConnected || page?.asset_id !== asset.id) return;
              const first = append(page.checks);
              offset = page.next_offset;
              older.hidden = offset === undefined;
              first?.focus();
            } finally { older.disabled = false; }
          }, 'older-contents-checks');
        }
      }
      if (view === 'activity' && serviceVisits?.asset_id === asset.id) {
        const services = section(panels.activity, 'Service history');
        panels.activity.prepend(services);
        services.setAttribute('aria-label', 'Service history');
        const workspace = el('div', undefined, services);
        workspace.dataset.yoursServiceWorkspace = '';
        const plan = el('section', undefined, workspace);
        plan.dataset.yoursServicePlan = '';
        plan.setAttribute('aria-label', 'Next service');
        plan.hidden = !serviceVisits.next_due.length;
        if (serviceVisits.next_due.length > 1) el('h4', 'Next service', plan);
        for (const due of serviceVisits.next_due) {
          const label = serviceVisits.next_due.length === 1 ? 'Next service due' : `${due.title} due`;
          const row = el('div', undefined, plan);
          row.dataset.yoursServiceDue = '';
          const line = el('p', `${label} `, row);
          line.className = 'yours-service-due-date';
          el('time', yoursCalendarDate(due.due_on), line).dateTime = due.due_on;
          if (due.mileage) {
            const { target, remaining, unit, calendar_due_on } = due.mileage;
            const reason = assetServiceDueReason(due.mileage);
            if (reason) el('p', reason, row);
            el('p', target === null ? 'Add the odometer at the last service to set the mileage limit.'
              : `Mileage limit · ${formatOdometer(target)} ${unit}${remaining !== null && remaining > 0
                ? ` · ${formatOdometer(remaining)} ${unit} remaining` : ''}`, row);
            if (target !== null && remaining === null) el('p', 'Record the current odometer to check the mileage limit.', row);
            if (calendar_due_on !== due.due_on) el('p', `Calendar limit · ${yoursCalendarDate(calendar_due_on)}`, row);
          }
          const appointment = due.appointment;
          const revision = due.appointment_revision;
          if (!appointment && !(revision && options.serviceAppointmentChoices)) continue;
          const booking = el('div', undefined, row);
          booking.dataset.yoursServiceBooking = '';
          if (appointment?.state === 'booked') {
            const { event } = appointment;
            el('p', `${event.tentative ? 'Tentative for' : 'Booked for'} ${serviceAppointmentDate(event)} · ${event.title}`, booking);
            if (appointment.stale) el('small', 'Calendar sync is out of date. This is the last saved time.', booking);
          } else if (appointment) {
            const messages = {
              cancelled: 'Appointment cancelled. Rebooking needed.',
              missing: 'Appointment missing from Calendar. Rebook or link another event.',
              unavailable: 'Appointment unavailable. Check the Calendar connection or try again.',
            };
            el('p', messages[appointment.state], booking).className = 'yours-notice';
          }
          if (appointment?.state === 'booked' || (revision && options.serviceAppointmentChoices)) {
            const actions = yoursActions(booking);
            if (appointment?.state === 'booked') {
              const { slug, record_id } = appointment.event.ref;
              link(actions, 'Open appointment', calendarEventContextHref({ slug, recordId: record_id }));
            }
            if (revision && options.serviceAppointmentChoices) {
              button(actions, appointment ? 'Change appointment' : 'Link appointment', origin =>
                open({ type: 'service_appointment', asset, due: { ...due, appointment_revision: revision } }, origin),
                `service-appointment:${due.rule_id}`);
            }
          }
        }
        const visits = el('section', undefined, workspace);
        visits.dataset.yoursServiceVisits = '';
        visits.setAttribute('aria-label', 'Service visits');
        const top = el('header', undefined, visits);
        top.dataset.yoursServiceVisitsHeader = '';
        el('h4', 'Visits', top);
        logService(top)?.classList.add('yours-primary');
        const costs = serviceVisits.cost_summary;
        if (costs && (costs.totals.length || costs.missing_count)) {
          const totals = el('div', undefined, plan);
          plan.hidden = false;
          if (!serviceVisits.next_due.length) plan.setAttribute('aria-label', 'Recorded service costs');
          totals.dataset.yoursServiceTotals = '';
          if (costs.totals.length) {
            const amounts = costs.totals.map(cost => formatMinorAmount(cost.amount_minor, cost.currency));
            const line = el('p', 'Recorded service costs', totals);
            el('strong', amounts.join(' · '), line);
          }
          if (costs.missing_count) {
            const count = costs.missing_count;
            el('p', `${count} ${count === 1 ? 'visit' : 'visits'} without a recorded cost`, totals).className = 'yours-muted';
          }
        }
        const located = serviceVisits.requested_visit;
        const pinned = located?.id === savedServiceId && !serviceVisits.visits.some(visit => visit.id === savedServiceId) ? located : undefined;
        if (!serviceVisits.visits.length && !pinned) yoursEmpty(visits, 'No service visits recorded.');
        const list = yoursList(visits);
        const seen = new Set<string>();
        const append = (entries: typeof serviceVisits.visits) => {
          let first: HTMLElement | undefined;
          for (const visit of entries) {
            if (seen.has(visit.id)) continue;
            seen.add(visit.id);
            const item = card(list, yoursCalendarDate(visit.serviced_on));
            item.dataset.yoursServiceVisit = visit.id;
            const heading = item.querySelector('h3')!;
            first ??= heading;
            heading.tabIndex = -1; heading.dataset.yoursFocus = `service-visit:${visit.id}`;
            if (visit.id === savedServiceId) {
              item.dataset.yoursSavedVisit = '';
              el('span', pinned ? 'Saved · Older visit' : 'Saved', heading).className = 'yours-service-tag';
            }
            const work = el('p', visit.work_performed, item);
            work.className = 'yours-service-work';
            work.id = `yours-service-work-${seen.size}`;
            heading.id = `yours-service-date-${seen.size}`;
            heading.setAttribute('aria-describedby', work.id);
            if (visit.odometer) {
              el('p', `Odometer · ${formatOdometer(visit.odometer.value)} ${visit.odometer.unit}`, item).className = 'yours-service-odometer';
            }
            if (visit.cost) el('p', `Cost · ${formatMinorAmount(visit.cost.amount_minor, visit.cost.currency)}`, item).className = 'yours-service-cost';
            const receipt = visit.receipt;
            const revision = visit.revision;
            const canCorrect = serviceVisits.can_correct && revision !== undefined && options.reviewServiceCorrection;
            if (receipt || canCorrect) {
              const sources = el('div', undefined, item);
              sources.className = 'yours-service-visit-actions';
              const actions = canCorrect || (receipt && options.files) ? yoursActions(sources) : sources;
              if (receipt && options.files) {
                const open = button(actions, 'Open receipt', () =>
                  openFilePreview(doc, { record_id: receipt.file_id, filename: receipt.filename }, options.files!, routeAbort.signal));
                open.setAttribute('aria-label', `Open receipt · ${receipt.filename}`);
              }
              if (canCorrect) {
                const correct = button(actions, 'Correct visit', origin =>
                  open({ type: 'service_visit', asset, today: serviceVisits.today, canAttachReceipt: false,
                    trackCosts: trackServiceCosts, visit: { ...visit, revision } }, origin),
                `correct-service:${visit.id}`);
                correct.setAttribute('aria-describedby', `${heading.id} ${work.id}`);
              }
              if (receipt) el('small', receipt.filename, sources).className = 'yours-muted';
            }
            if (visit.last_correction) {
              const history = el('details', undefined, item);
              el('summary', 'Last correction', history);
              el('p', `Corrected ${yoursDateTime(visit.last_correction.corrected_at)}`, history);
              el('p', `Previous service date · ${yoursCalendarDate(visit.last_correction.serviced_on)}`, history);
              el('p', visit.last_correction.work_performed, history).style.whiteSpace = 'pre-wrap';
              const previousOdometer = visit.last_correction.odometer;
              if (previousOdometer || visit.odometer) {
                const previous = previousOdometer ? `${formatOdometer(previousOdometer.value)} ${previousOdometer.unit}` : 'None recorded';
                el('p', `Previous odometer · ${previous}`, history);
              }
              const previousCost = visit.last_correction.cost;
              if (previousCost || visit.cost) {
                const previousAmount = previousCost ? formatMinorAmount(previousCost.amount_minor, previousCost.currency) : 'No cost recorded';
                el('p', `Previous cost · ${previousAmount}`, history);
              }
            }
          }
          return first;
        };
        if (pinned) {
          append([pinned]);
          el('h4', 'Recent visits', list);
        }
        append(serviceVisits.visits);
        let offset = serviceVisits.next_offset;
        if (offset !== undefined) {
          const older = button(visits, 'Show older services', async () => {
            if (offset === undefined) return;
            older.disabled = true;
            try {
              const page = (await options.read({ asset_id: asset.id, service_visit_offset: offset })).asset_service_visits;
              if (!older.isConnected || page?.asset_id !== asset.id) return;
              const fresh = page.visits.filter(visit => !seen.has(visit.id));
              const first = append(fresh);
              // A trip through the editor and Cancel should preserve the loaded history.
              serviceVisits.visits.push(...fresh);
              offset = page.next_offset;
              if (offset === undefined) delete serviceVisits.next_offset; else serviceVisits.next_offset = offset;
              older.hidden = offset === undefined;
              // A page can consist entirely of the older visit already shown above the list.
              (first ?? list.querySelector<HTMLElement>('[data-yours-saved-visit] h3'))?.focus();
            } finally { older.disabled = false; }
          }, 'older-services');
        }
      }
      const events = timeline?.entries ?? [];
      const handoffs = snapshot.observation_handoffs ?? [];
      const activityWorkspace = view === 'activity' && !pursuitPage && events.length && handoffs.length
        ? el('div', undefined, panels.activity) : undefined;
      if (activityWorkspace) activityWorkspace.dataset.yoursAssetActivityWorkspace = '';
      const history = section(activityWorkspace ?? panels.activity, 'History');
      if (!events.length && !handoffs.length) yoursEmpty(history, 'No timeline entries.');
      let timelineDay = ''; let dayList: HTMLOListElement | undefined;
      for (const entry of events) {
        const at = new Date(entry.ts); const day = at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
        if (day !== timelineDay) { timelineDay = day; const group = el('section', undefined, history); group.className = 'yours-history-day';
          el('h4', day, group); dayList = el('ol', undefined, group); dayList.className = 'yours-timeline'; }
        const row = el('li', undefined, dayList!); const heading = el('div', undefined, row); heading.className = 'yours-timeline-heading';
        const words = entry.kind.replace(/[._-]+/gu, ' '); el('strong', words.replace(/^./u, letter => letter.toUpperCase()), heading);
        const when = el('time', at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }), heading);
        if (Number.isFinite(at.getTime())) when.dateTime = at.toISOString();
        const details = yoursDisclosure(row, 'Source details'); details.classList.add('yours-source'); details.dataset.yoursDisclosure = JSON.stringify(['timeline', asset.id, entry.ts, entry.source, entry.kind]);
        el('p', `${yoursDateTime(entry.ts)} · ${entry.source} · ${entry.kind}`, details);
      }
      const handoffHistory = activityWorkspace ? section(activityWorkspace, 'Automatic update handoffs') : history;
      if (activityWorkspace) {
        handoffHistory.dataset.yoursAssetActivityHandoffs = '';
        handoffHistory.setAttribute('aria-label', 'Automatic update handoffs');
      }
      for (const entry of handoffs) {
        const value = entry.value; const title = assetObservationFieldName(entry.path.split('.')[1]!);
        const item = card(handoffHistory, `Automatic updates allowed · ${title}`); item.dataset.yoursHandoff = entry.id;
        el('p', yoursDateTime(entry.at), item);
        el('p', `Previous manual entry: ${value === null ? 'Unknown' : 'value' in value ? `${value.value} ${value.unit}` : `${value.active ? 'Present' : 'Clear'} · ${value.certainty}`}`, item).className = 'yours-handoff-value';
        el('p', `Recorded by you · ${yoursDateTime(entry.source.at)}${value ? ` · observed ${yoursDateTime(value.as_of)}` : ''}`, item);
      }
    } else if (tab === 'assets') {
      if (classesView) {
        link(pageHeader!.actions, 'Assets', '#yours/assets');
        button(pageHeader!.actions, 'Create class', () => open({ type: 'class', creating: true, preset: { id: newClassId(), name: '', version: 1, origin: 'owner', fields: { dates: {}, readings: {}, observations: {}, settings: {} }, rules: [], audience: 'owner', retirement: 'part' } })).className = 'yours-primary';
        mountClassCatalog(content, snapshot.classes, classCatalog, {
          button, typing: () => { typing = true; },
          edit: preset => open({ type: 'class', preset: structuredClone(preset) }),
          remove: async preset => {
            if (!doc.defaultView?.confirm(`Delete “${preset.name}” v${preset.version}? Existing assets keep their own rules.`)) return;
            await change({ action: 'class.delete', id: preset.id, expected_version: preset.version, expected_revision: preset.owner_revision });
          },
        });
      }
      else {
        button(pageHeader!.actions, 'Create asset', () => open({ type: 'asset' })).className = 'yours-primary';
        const actions = yoursMenu(pageHeader!.actions, 'Assets', ['assets', 'directory']);
        link(actions, 'Classes', '#yours/assets/classes').className = 'yours-button';
        link(actions, 'Equipment inventory', assetInventoryHref()).className = 'yours-button';
        for (const id of deletions.pendingIds()) {
          const pending = el('div', undefined, content);
          pending.className = 'kit-receipt';
          el('strong', 'Deletion unconfirmed · ' + id, pending);
          link(pending, 'Check deletion', '#yours/asset/' + encodeURIComponent(id)).className = 'yours-button';
        }
        renderedAssetListHash = assetListHash(page);
        const usePreview = desktopMedia?.matches === true;
        const toolbar = yoursToolbar(content);
        toolbar.classList.add('yours-asset-toolbar');
        const searchRow = el('div', undefined, toolbar); searchRow.className = 'yours-search-row';
        const query = label(searchRow, 'Find assets', 'search', search, 'search', true);
        query.placeholder = 'Find assets';
        query.parentElement!.replaceChildren(query);
        const applySearch = () => { search = query.value.trim(); return navigateAssets(); };
        button(searchRow, 'Search', applySearch);
        query.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void applySearch(); } });
        const filters = yoursDisclosure(searchRow, 'Filters'); filters.classList.add('yours-asset-filters');
        const filter = select(filters, 'Show assets', 'asset-filter', [['', 'All assets'], ...Object.entries(ASSET_FILTER_LABELS)], assetFilter);
        filter.addEventListener('change', () => {
          assetFilter = filter.value as typeof assetFilter;
          lendingDates = undefined;
          search = query.value.trim();
          void navigateAssets();
        });
        const sphere = select(filters, 'Asset sphere', 'asset-sphere', [['', 'All spheres'], ['personal', 'Personal'], ['professional', 'Work'], ['unsorted', 'Unsorted']], assetSphere);
        sphere.addEventListener('change', () => { assetSphere = sphere.value as typeof assetSphere; search = query.value.trim(); void navigateAssets(); });
        const applied = assetFiltersApplied(snapshot);
        const lending = lendingSearchFor(snapshot);
        const availability = new Map(lending?.entries.map(entry => [entry.asset_id, entry]));
        const lendingToday = snapshot.asset_lending_availability?.today;
        if (lendingToday) button(searchRow, lendingDates ? 'Change lending dates' : 'Check lending dates', async () => {
          const term = query.value.trim();
          const dates = await chooseAssetLendingDates(doc, lendingToday, lendingDates, routeAbort.signal);
          if (!dates || disposed) return;
          lendingDates = dates;
          assetFilter = '';
          search = term;
          await navigateAssets();
        }, 'check-lending-dates');
        const results = el('div', undefined, toolbar);
        results.className = 'yours-asset-results';
        if (applied) {
          const count = el('p', `${snapshot.total_assets} ${search || assetFilter || assetSphere ? 'matching ' : ''}asset${snapshot.total_assets === 1 ? '' : 's'}`, results);
          count.dataset.yoursAssetCount = '';
          const more = (page + 1) * 50 < snapshot.total_assets;
          if (page > 0 || more) {
            const pages = el('nav', undefined, results);
            pages.className = 'yours-pages yours-asset-pages';
            pages.setAttribute('aria-label', 'Pages');
            const addPageLink = (label: string, target: number) => {
              const hash = assetListHash(target);
              const anchor = link(pages, label, hash);
              anchor.className = 'yours-button';
              anchor.addEventListener('click', event => {
                if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                  pagingDestination = hash;
                }
              });
            };
            if (page > 0) addPageLink('Previous', page - 1);
            if (more) addPageLink('Next', page + 1);
          }
        }
        const meta = el('div', undefined, toolbar);
        meta.className = 'yours-list-meta yours-asset-facets';
        if (assetFilter) {
          const remove = link(meta, `${ASSET_FILTER_LABELS[assetFilter]} ×`, assetListHash(0, ''));
          remove.className = 'yours-button';
          remove.setAttribute('aria-label', assetFilter === 'on_loan' ? 'Remove filter' : 'Remove attention filter');
        }
        if (assetSphere) el('span', sphereLabel(assetSphere), meta).className = 'yours-filter-chip';
        if (lendingDates) {
          el('span', `${yoursCalendarDate(lendingDates.pickup_on)} to ${yoursCalendarDate(lendingDates.due_on)}`, meta).className = 'yours-filter-chip';
          button(meta, 'Clear lending dates', () => { lendingDates = undefined; return navigateAssets(); }).className = 'yours-quiet';
        }
        if (assetFilter || assetSphere || search) button(meta, 'Clear filters', () => {
          assetFilter = ''; assetSphere = ''; search = ''; lendingDates = undefined; return navigateAssets();
        }).className = 'yours-quiet';
        if (lendingDates && !lending) el('p', 'Lending dates could not be checked. Refresh or clear the dates to see assets.', content);
        if (assetFilter && snapshot.asset_filter?.kind !== assetFilter) el('p', 'Asset filters are unavailable on this server. Choose All assets to view your assets.', content);
        if (assetSphere && snapshot.asset_sphere !== assetSphere) el('p', 'Asset sphere filters are unavailable on this server. Choose All spheres to view your assets.', content);
        if (lending && snapshot.total_assets > 0) el('p',
          `${lending.counts.available} available · ${lending.counts.due_back} due back before pickup · ${lending.counts.blocked} unavailable`, content);
        if (applied) {
          if (assetFilter && assetFilter !== 'on_loan') el('p', assetFilter === 'missing_facts' ? 'Facts required by enabled rules.'
            : usePreview ? 'Due dates before today. Estimated dates are labelled in the preview.'
            : 'Due dates before today. Estimates are labelled on each card.', content);
          if (assetFilter && snapshot.asset_filter?.unavailable) el('p', `${snapshot.asset_filter.unavailable} asset${snapshot.asset_filter.unavailable === 1 ? '' : 's'} could not be checked. Choose All assets to review ${snapshot.asset_filter.unavailable === 1 ? 'it' : 'them'}.`, content);
          if (!snapshot.assets.length) yoursEmpty(content, lending ? 'No lending assets match this search.' : assetFilter === 'on_loan' ? 'No matching loans.'
            : search || assetFilter || assetSphere ? 'No assets match these filters.' : 'No assets yet. Create one, or review the proposals from local receipts.');
        }
        const assets = applied ? snapshot.assets : [];
        if (usePreview) {
          const workspace = el('div', undefined, content);
          workspace.dataset.yoursAssetWorkspace = '';
          const index = el('div', undefined, workspace);
          index.className = 'yours-asset-index';
          const preview = el('section', undefined, workspace);
          preview.id = ASSET_PREVIEW_ID;
          preview.setAttribute('aria-label', 'Asset preview');
          renderAssetWorkspace(index, preview, assets, snapshot);
        } else {
          const list = yoursList(content);
          list.classList.add('yours-asset-directory-list');
          const loans = new Map(snapshot.asset_open_loans?.map(loan => [loan.asset_id, loan]));
          for (const asset of assets) {
            const item = card(list, '', { collection: 'asset', id: asset.id }); item.dataset.yoursAsset = asset.id;
            const href = `#yours/asset/${encodeURIComponent(asset.id)}`;
            const heading = item.querySelector('h3')!;
            link(heading, asset.name, href).dataset.yoursAssetName = '';
            const identity = el('div', undefined, item);
            identity.className = 'yours-asset-identity';
            identity.append(heading);
            el('p', assetIdentity(asset, snapshot), identity).className = 'yours-asset-meta';
            item.prepend(identity);
            const openAsset = link(item, '›', href);
            openAsset.setAttribute('aria-label', 'Open asset'); openAsset.title = `Open ${asset.name}`; openAsset.dataset.yoursOpenAsset = '';
            const entry = availability.get(asset.id);
            const loan = loans.get(asset.id);
            if (lending && entry) {
              const details = el('div', undefined, item);
              details.className = 'yours-asset-row-details';
              showAvailability(details, entry);
              reserveCheckedAsset(details, asset, lending.dates, entry);
            } else if (loan) el('p', loanSummary(loan), item).className = 'yours-asset-row-details';
            else renderAssetSummary(item, asset, snapshot, true);
          }
        }
      }
    } else if (tab === 'pursuits') {
      // A server that does not echo the filter cannot distinguish pursuits from other assets.
      if (snapshot.pursuits !== 'only') {
        filterToolbar?.remove();
        yoursEmpty(content, 'Your Recued server needs an update to keep pursuits.');
      } else {
        const pursuits = snapshot.assets;
        button(pageHeader!.actions, 'Add pursuit', () => open({ type: 'pursuit', pursuits })).className = 'yours-primary';
        const toolbar = filterToolbar!; toolbar.classList.add('yours-pursuit-toolbar');
        renderedPursuitWorkspace = true;
        const workspace = el('div', undefined, content); workspace.dataset.yoursPursuitWorkspace = '';
        workspace.toggleAttribute('data-yours-compact-queue', compactReview());
        const index = el('div', undefined, workspace); index.className = 'yours-pursuit-index';
        const preview = el('section', undefined, workspace); preview.id = PURSUIT_PREVIEW_ID;
        preview.setAttribute('aria-label', 'Pursuit preview');
        queueFocus = renderPursuitWorkspace(toolbar, index, preview, snapshot);
        if (snapshot.total_assets > pursuits.length) {
          el('p', `The first ${pursuits.length} of ${snapshot.total_assets} pursuits are shown.`, queueIntro).className = 'yours-muted';
        }
      }
    } else if (tab === 'proposals') {
      const intro = queueIntro!;
      const toolbar = filterToolbar!;
      const kind = select(toolbar, 'Proposal kind', 'proposal-kind', [['', 'All kinds'], ...PROACTIVE_PROPOSAL_KINDS.map(value => [value, value.replaceAll('_', ' ')] as [string, string])], proposalKind);
      toolbar.prepend(kind.parentElement!);
      kind.addEventListener('change', () => {
        if (!leaveQueueItem()) { kind.value = proposalKind; return; }
        proposalKind = kind.value as typeof proposalKind; page = 0;
        const hash = proposalListHash();
        nextProposalView = { hash, revealFirst: false };
        if (doc.defaultView?.location) doc.defaultView.location.hash = hash; else void refresh(true);
      });
      const groups = groupedProposals(snapshot.proposals);
      const results = el('div', undefined, toolbar); results.className = 'yours-proposal-results';
      const total = snapshot.matching_proposals ?? snapshot.total_proposals;
      const pageCount = groups.reduce((count, group) => count + group.rows.length, 0);
      const pageOnly = !!sphereFilter || (!!proposalKind && snapshot.matching_proposals === undefined);
      const count = pageOnly ? pageCount : total;
      el('p', `${count} proposal${count === 1 ? '' : 's'}${pageOnly ? ' on this page' : ''}`, results).dataset.yoursProposalCount = '';
      const hasNext = (page + 1) * 50 < total;
      if (page > 0 || hasNext) {
        const pages = el('nav', undefined, results); pages.className = 'yours-pages yours-proposal-pages';
        pages.setAttribute('aria-label', 'Pages');
        const pageLink = (title: string, target: number) => {
          const hash = proposalListHash(target);
          const anchor = link(pages, title, hash); anchor.className = 'yours-button';
          anchor.addEventListener('click', event => {
            if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
              nextProposalView = { hash, revealFirst: true };
            }
          });
        };
        if (page > 0) pageLink('Previous', page - 1);
        if (hasNext) pageLink('Next', page + 1);
      }

      const actions = yoursMenu(pageHeader!.actions, 'Proposals', ['proposals', 'settings']);
      const menu = actions.parentElement as HTMLDetailsElement;
      const management = el('div', undefined, intro); management.className = 'yours-proposal-settings';
      const managementPanel = (title: string, id: string) => {
        const host = yoursDisclosure(management, title);
        host.dataset.yoursDisclosure = `proposals:${id}`;
        host.open = openDisclosures.get(host.dataset.yoursDisclosure) ?? false;
        host.hidden = !host.open;
        button(actions, title, () => {
          menu.open = false;
          host.hidden = false; host.open = true;
          host.querySelector('summary')?.focus();
        });
        host.addEventListener('toggle', () => {
          if (!host.open && host.contains(doc.activeElement)) menu.querySelector('summary')?.focus();
          host.hidden = !host.open;
        });
        return host;
      };
      const trust = managementPanel('What is read', 'intake');
      el('p', 'Recued checks stored mail facts on this server for likely durable purchases. Unaccepted proposals stay here until you decide. Pharmacy and health purchases are excluded. Accepted assets remain yours.', trust);
      el('p', `${snapshot.intake.emails_read} emails read locally · ${snapshot.intake.receipts_found} source records checked · ${snapshot.intake.likely_assets} likely assets`, trust);
      for (const source of snapshot.sources) { const input = checked(trust, source.name, `source-${source.id}`, source.enabled); input.addEventListener('change', () => { void change({ action: 'source.set', id: source.id, enabled: input.checked }); }); }
      for (const suppression of snapshot.suppressions.filter(row => row.kind === 'merchant')) { const item = el('p', `Stopped: ${suppression.value}`, trust); button(item, 'Allow again', () => change({ action: 'suppression.delete', id: suppression.id })); }
      button(trust, 'Check local receipts', () => change({ action: 'intake.scan' }));
      button(trust, 'Forget unaccepted extractions', () => { if (doc.defaultView?.confirm && !doc.defaultView.confirm('Forget unaccepted extractions? Emails and assets you accepted remain yours.')) return; return change({ action: 'intake.forget', confirmed: true }); });
      if (snapshot.subscribers?.length) {
        const host = managementPanel('Event subscribers', 'subscribers');
        el('p', 'Select the contract each subscriber uses for event values and subsequent reads. A revoked selection stops access. Review grants in Contracts.', host);
        for (const subscriber of snapshot.subscribers) {
          const choices: Array<[string, string]> = [['', 'Ordinary owner automation'], ...(snapshot.subscriber_contracts ?? []).map(row => [row.id, row.name] as [string, string])];
          if (subscriber.contract_id && !choices.some(([id]) => id === subscriber.contract_id)) choices.push([subscriber.contract_id, 'Selected contract is no longer available']);
          const control = select(host, `${subscriber.recipe_id} · ${subscriber.pattern}`, `subscriber-${subscriber.trigger_id}`, choices, subscriber.contract_id);
          control.addEventListener('change', () => { void change({ action: 'subscriber.contract', trigger_id: subscriber.trigger_id, contract_id: control.value || null }); });
        }
      }
      // §15.4 — what the owner answered on Today stays restorable here.
      if (snapshot.situation_dismissals?.length) {
        const host = managementPanel(`Hidden from Today · ${snapshot.situation_dismissals.length}`, 'dismissals');
        host.dataset.yoursDismissals = '';
        for (const row of snapshot.situation_dismissals) {
          const item = el('p', `${row.scope === 'kind' ? `Every ${row.kind.replaceAll('_', ' ')} item` : row.label} · ${row.code === 'not_now' && row.until
            ? `until ${formatClientDateTime(row.until)}` : row.code === 'never_this_kind' ? 'never this kind' : 'not this one'}`, host);
          button(item, 'Show again', () => change({ action: 'situation.restore', key: row.key }), `restore-${row.key}`);
        }
      }
      for (const issue of snapshot.subscriber_issues ?? []) {
        const item = card(intro, 'A situation subscriber needs reconciliation');
        el('p', 'This run may have performed an action before its result was lost. It will not run again automatically. Review its effects before acknowledging it.', item);
        link(item, 'Review run', serializeLogsRunAddress({ runId: issue.run_id }));
        button(item, 'I reconciled this run', () => {
          if (doc.defaultView?.confirm && !doc.defaultView.confirm('Have you checked the run and reconciled any uncertain effects? This acknowledges the revision without running it again.')) return;
          return change({ action: 'subscriber.reconciled', subscriber_id: issue.subscriber_id, revision: issue.revision, run_id: issue.run_id });
        });
      }
      renderedPagedQueue = true;
      const workspace = el('div', undefined, content); workspace.dataset.yoursProposalWorkspace = '';
      workspace.toggleAttribute('data-yours-compact-queue', compactReview());
      const index = el('div', undefined, workspace); index.className = 'yours-proposal-index';
      const preview = el('section', undefined, workspace); preview.id = PROPOSAL_PREVIEW_ID;
      preview.setAttribute('aria-label', 'Proposal preview');
      queueFocus = renderProposalWorkspace(index, preview, snapshot, groups, queueHandoff);
    } else if (tab === 'occurrences') {
      const visible = snapshot.occurrences.filter(item => matchesSphere(occurrenceRef(item)));
      const groups = groupDueOccurrences(visible, Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);
      const toolbar = filterToolbar!;
      const count = el('p', `${visible.length} item${visible.length === 1 ? '' : 's'}`, toolbar);
      count.dataset.yoursDueCount = '';
      if (!snapshot.phone_ready) {
        const notice = el('p', 'App-only reminders. ', toolbar);
        notice.className = 'yours-due-delivery';
        link(notice, 'Choose a phone channel', '#settings/notifications');
      }
      renderedDueWorkspace = true;
      const workspace = el('div', undefined, content); workspace.dataset.yoursDueWorkspace = '';
      workspace.toggleAttribute('data-yours-compact-queue', compactReview());
      const index = el('div', undefined, workspace); index.className = 'yours-due-index';
      const preview = el('section', undefined, workspace); preview.id = DUE_PREVIEW_ID;
      preview.setAttribute('aria-label', 'Due preview');
      queueFocus = renderDueWorkspace(index, preview, snapshot, groups, queueHandoff);
    } else if (tab === 'occasions') {
      // As in Today, use this device's calendar day for the next date.
      const day = localDay(new Date());
      if (occasionList) {
        button(pageHeader!.actions, 'Create occasion', () => open({ type: 'occasion' })).className = 'yours-primary';
        if (snapshot.occasion_calendar_events === true) {
          const menu = yoursMenu(pageHeader!.actions, 'Occasions', ['occasions', 'settings']);
          button(menu, 'Calendar settings', loadEditor(async () => {
            const calendars = await options.calendarDestinations?.();
            return { type: 'occasion_calendar', chosen: snapshot?.settings.occasion_calendar ?? null,
              destinations: calendars?.destinations };
          }));
        }
        const toolbar = filterToolbar!;
        toolbar.classList.add('yours-occasion-toolbar');
        renderedPagedQueue = true;
        const workspace = el('div', undefined, content); workspace.dataset.yoursOccasionWorkspace = '';
        workspace.toggleAttribute('data-yours-compact-queue', compactReview());
        const index = el('div', undefined, workspace); index.className = 'yours-occasion-index';
        const preview = el('section', undefined, workspace); preview.id = OCCASION_PREVIEW_ID;
        preview.setAttribute('aria-label', 'Occasion preview');
        queueFocus = renderOccasionWorkspace(toolbar, index, preview, snapshot, day, queueHandoff);
        if (!snapshot.phone_ready) {
          const notice = el('p', 'App-only reminders. ', toolbar);
          notice.className = 'yours-occasion-delivery';
          link(notice, 'Choose a phone channel', '#settings/notifications');
        }
      } else {
        if (detailOccasion) {
          placementChip(pageHeader!.actions, { collection: 'occasion', id: detailOccasion.id });
          renderOccasion(content, detailOccasion, snapshot, day);
        } else yoursEmpty(content, 'Occasion not found.');
      }
    } else if (episodeList) {
      button(pageHeader!.actions, 'Record episode', () => open({ type: 'episode' })).className = 'yours-primary';
      const settings = link(pageHeader!.actions, 'Memory settings', EPISODE_SETTINGS_HASH);
      settings.className = 'yours-button'; settings.dataset.yoursFocus = 'episode-memory-settings';
      const toolbar = filterToolbar!;
      toolbar.classList.add('yours-episode-toolbar');
      const more = snapshot.episodes.length === 50;
      if (page > 0 || more) {
        const pagination = el('nav', undefined, toolbar);
        pagination.className = 'yours-pages yours-episode-pages';
        pagination.setAttribute('aria-label', 'Pages');
        const pageLink = (label: string, target: number) => {
          const hash = episodeListHash(target);
          const anchor = link(pagination, label, hash);
          anchor.className = 'yours-button';
          anchor.dataset.yoursFocus = label === 'Newer' ? 'episode-newer' : 'episode-earlier';
          anchor.addEventListener('click', event => {
            if (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
              pagingDestination = hash;
          });
        };
        if (page > 0) pageLink('Newer', page - 1);
        if (more) pageLink('Earlier', page + 1);
      }
      renderedPagedQueue = true;
      const workspace = el('div', undefined, content); workspace.dataset.yoursEpisodeWorkspace = '';
      workspace.toggleAttribute('data-yours-compact-queue', compactReview());
      const index = el('div', undefined, workspace); index.className = 'yours-episode-index';
      const preview = el('section', undefined, workspace); preview.id = EPISODE_PREVIEW_ID;
      preview.setAttribute('aria-label', 'Episode preview');
      queueFocus = renderEpisodeWorkspace(index, preview, snapshot, queueHandoff);
    } else {
      const prior = readListContinuity<PagedListView>(doc, episodeContinuityKey);
      const returnHash = episodeSettings || prior?.previewId === selectedEpisode ? prior?.filter?.hash : undefined;
      link(pageHeader!.actions, 'Back to episodes', returnHash ?? episodeListHash(0)).className = 'yours-button';
      if (episodeSettings) renderMemorySettings(content, snapshot, {
        state: memorySettings, contacts, button, dirty: changed => { dirty = changed; },
        read: input => options.read(input), change: input => options.change(input),
        write: (action, focus) => write(action, false, undefined, focus),
      });
      else if (selectedTrace) {
        const evidence = snapshot.history_evidence ?? [];
        for (const record of evidence) {
          const row = card(content, record.title);
          el('p', `${episodeDateWords(record.when)} · ${record.where?.name ?? 'place unknown'} · retained ${record.retained_at ? new Date(record.retained_at).toLocaleDateString() : 'unknown'}`, row);
          el('p', 'Kept before raw mail retention.', row);
          renderEvidence(row, record.sources);
        }
        if (!evidence.length) yoursEmpty(content, 'Retained evidence is unavailable.');
      } else {
        // P44 — assembled episodes can open at their cited address.
        link(pageHeader!.actions, 'Memory settings', EPISODE_SETTINGS_HASH).className = 'yours-button';
        if (options.episodeContactReturn) link(pageHeader!.actions, 'Back to contact', options.episodeContactReturn).className = 'yours-button';
        if (detailEpisode) renderEpisodeDetail(content, detailEpisode, snapshot);
        else yoursEmpty(content, 'Episode not found.');
      }
    }
    if (snapshot.unmatched_replies.length) { const replies = section(content, 'Unmatched replies'); for (const reply of snapshot.unmatched_replies) { const item = card(replies, reply.reason.replaceAll('_', ' ')); el('p', reply.text, item); button(item, 'Dismiss reply', () => change({ action: 'unmatched.dismiss', id: reply.id })); } }
    for (const disclosure of root.querySelectorAll<HTMLDetailsElement>('[data-yours-disclosure]')) if (openDisclosures.has(disclosure.dataset.yoursDisclosure!)) disclosure.open = openDisclosures.get(disclosure.dataset.yoursDisclosure!)!;
    paintStatus(); restoreInteraction();
    if (bodyPage && restoreBody && bodyReturn) {
      restoreBody = false;
      forgetListContinuity(doc, bodyKey);
      const panel = root.querySelector<HTMLElement>('[data-yours-body-reading]:not([hidden])');
      const goal = [...(panel?.querySelectorAll<HTMLElement>('[data-yours-goal-link]') ?? [])]
        .find(node => node.dataset.yoursGoalLink === bodyReturn.focusedId);
      restoreListScroll(scrollHost, bodyReturn.scroll);
      (goal ?? panel)?.focus({ preventScroll: true });
      (goal ?? panel)?.scrollIntoView({ block: 'nearest' });
    }
    if (restorePath && selected && pathReturn?.filter?.parent === selected && pursuitState?.owner === pathReturn.filter.work.owner) {
      restorePath = false;
      forgetListContinuity(doc, pathKey);
      const row = [...root.querySelectorAll<HTMLElement>('[data-yours-milestone]')].find(node => node.dataset.yoursMilestone === pathReturn.focusedId);
      restoreListScroll(scrollHost, pathReturn.scroll);
      const past = row?.closest('details');
      if (past) past.open = true;
      row?.querySelector('a')?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    }
    const roster = workspaceRoster();
    const compactQueueReview = root.dataset.yoursQueueReview === 'true';
    if (roster && workspacePosition) {
      if (reviewWorkspace && (workspacePosition.compactQueueReview !== compactQueueReview
        || (compactQueueReview && workspacePosition.preview?.id !== previewId))) {
        restoreListScroll(scrollHost, compactReview() && !compactQueueReview && compactListScroll
          ? compactListScroll : { top: 0, left: 0 });
        if (!previewId) compactListScroll = undefined;
        if (pursuitList && workspacePosition.compactQueueReview && !compactReview()) pursuitTrigger(previewId)?.scrollIntoView({ block: 'center' });
      } else {
        restoreListScroll(roster, workspacePosition.list);
        restoreWorkspaceScroll(roster, workspacePosition.page, workspacePosition.outlineTop);
      }
      if (workspacePosition.preview?.id === previewId) {
        const previewBody = root.querySelector<HTMLElement>('.yours-preview-body');
        if (previewBody) restoreListScroll(previewBody, workspacePosition.preview?.scroll);
      }
    }
    if (queueFocus) {
      focusListTarget(queueFocus);
      queueFocus.scrollIntoView({ block: 'nearest' });
    }
    // D-325 — source links focus their exact saved input once. Later broadcasts
    // preserve what the owner is doing instead of pulling focus back to it.
    if (selected && !editor && !inputAddressFocused && ['reading', 'rule', 'field'].includes(segments[4] ?? '') && segments[5]) {
      inputAddressFocused = true;
      const kind = segments[4] === 'reading' ? 'yoursReading' : segments[4] === 'field' ? 'yoursField' : 'yoursRule';
      const target = [...root.querySelectorAll<HTMLElement>(segments[4] === 'reading' ? '[data-yours-reading]' : segments[4] === 'field' ? '[data-yours-field]' : '[data-yours-rule]')]
        .find(node => node.dataset[kind] === segments[5] && !node.closest('[hidden]'));
      if (target) {
        const group = target.closest('details');
        if (group) group.open = true;
        target.tabIndex = -1; target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' });
      }
      else { message = 'That saved input is no longer on file. Review the current item below.'; paintStatus(); }
    }
    if ((assetList && revealPagedAsset) || (proposalList && revealPagedProposal) || (episodeList && revealPagedEpisode)) {
      revealPagedAsset = false;
      revealPagedProposal = false;
      revealPagedEpisode = false;
      const first = queueList ? root.querySelector<HTMLElement>(episodeList ? '[data-yours-episode-row]' : '[data-yours-proposal-row]') ?? queueFilter()
        : root.querySelector<HTMLElement>('[data-yours-preview-asset], [data-yours-asset-name]');
      const focusOwner = doc.activeElement;
      if (first && (!active || active === doc.body || active === doc.documentElement || active === scrollHost)) {
        doc.defaultView?.requestAnimationFrame(() => {
          if (disposed || editor || doc.activeElement !== focusOwner || !first.isConnected) return;
          restoreListScroll(scrollHost, { top: 0, left: 0 });
          focusListTarget(first);
          first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
      }
    }
    if ((assetList || pursuitList || queueList) && restoreListPosition) {
      restoreListPosition = false;
      const remembered = dueList ? rememberedDue : pagedQueueKey ? returnedPagedQueue
        : pursuitList ? rememberedPursuits : rememberedAssetList?.filter?.hash === assetListHash(page) ? rememberedAssetList : null;
      const initialFocus = doc.activeElement;
      if (remembered) doc.defaultView?.requestAnimationFrame(() => {
        if (disposed || editor || doc.activeElement !== initialFocus) return;
        const list = workspaceRoster();
        const row = queueList ? queueRow(remembered.focusedId) : undefined;
        const pursuit = pursuitList ? pursuitTrigger(remembered.focusedId) : undefined;
        if (compactQueueReview) {
          focusListTarget(root.querySelector<HTMLElement>('[data-yours-focus="queue-review-heading"]'));
        } else if (episodeList && remembered.focusKind === 'settings') {
          focusListTarget(root.querySelector<HTMLElement>('[data-yours-focus="episode-memory-settings"]'));
        } else if (queueList) {
          if (remembered.focusedId) focusListTarget(row ?? queueFilter());
        }
        else if (pursuitList) {
          if (remembered.focusedId) focusListTarget(pursuit ?? queueFilter());
        } else {
          const selector = list ? '[data-yours-preview-asset]' : remembered.focusKind === 'name' ? '[data-yours-asset-name]' : '[data-yours-open-asset]';
          focusListTarget(assetRow(remembered.focusedId)?.querySelector<HTMLElement>(selector));
        }
        if (list) restoreListScroll(list, remembered.listScroll);
        restoreWorkspaceScroll(list, remembered.scroll, rememberedPursuits?.filter?.outlineTop ?? rememberedPagedQueue?.filter?.outlineTop ?? rememberedDue?.filter?.outlineTop);
        // The narrow outline scrolls with the page. Reveal the row when its saved position belongs to that layout.
        if (rememberedPursuits?.filter?.compact && !compactReview()) pursuit?.scrollIntoView({ block: 'center' });
        if (rememberedReview?.previewId && rememberedReview.previewId === previewId) {
          const body = root.querySelector<HTMLElement>('.yours-preview-body');
          if (body) restoreListScroll(body, rememberedReview.filter?.reviewScroll);
        }
        // A corrected episode may have moved outside the saved scroll position.
        const previousFrom = returnedPagedQueue?.filter?.episodeFrom;
        if (episodeList && row && previousFrom !== undefined
          && snapshot?.episodes.find(episode => episode.id === remembered.focusedId)?.when.from !== previousFrom) {
          if (compactQueueReview) compactListScroll = undefined;
          else row.scrollIntoView({ block: 'nearest' });
        }
      });
    }
  };
  // The server pages by last update. Read the later pages before sorting by date.
  const readRemainingOccasions = async (first: YoursSnapshot, current: () => boolean): Promise<YoursSnapshot> => {
    const occasions = [...first.occasions];
    const context = { ...first.occasion_context };
    const spherePlacements = [...first.sphere_placements];
    const seen = new Set(occasions.map(occasion => occasion.id));
    const limit = 200;
    for (let offset = first.occasions.length; current(); offset += limit) {
      const result = await options.read({ limit, offset });
      if (!current()) break;
      const added = result.occasions.filter(occasion => !seen.has(occasion.id));
      if (!added.length) break;
      const ids = new Set(added.map(occasion => occasion.id));
      for (const id of ids) {
        seen.add(id);
        const review = result.occasion_context?.[id];
        if (review) context[id] = review;
      }
      occasions.push(...added);
      spherePlacements.push(...result.sphere_placements.filter(row => row.ref.collection === 'occasion' && ids.has(row.ref.id)));
      if (result.occasions.length < limit) break;
    }
    return { ...first, occasions, occasion_context: context, sphere_placements: spherePlacements };
  };
  const refresh = (force = false, repaintFocus?: () => EditorReturnFocus | undefined): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (editor?.type === 'delete') return busy ? Promise.resolve() : editor.refresh?.() ?? Promise.resolve();
    if (busy && selected && deletions.read(selected)) return Promise.resolve();
    if ((editor?.type === 'reading_history' || editor?.type === 'repair' || editor?.type === 'pickup' || editor?.type === 'return' || editor?.type === 'loan_due' || editor?.type === 'block' || editor?.type === 'move' || editor?.type === 'contents' || editor?.type === 'evidence' || editor?.type === 'attribute_reading' || editor?.type === 'writer' || editor?.type === 'fact' || editor?.type === 'same_thing' || editor?.type === 'replace_asset' || editor?.type === 'reservation' || editor?.type === 'lend' || editor?.type === 'parent') && !force) return busy ? Promise.resolve() : editor.refresh?.() ?? Promise.resolve();
    if (editor?.type === 'date' && !force) return editor.refresh?.() ?? Promise.resolve();
    if ((queueList || episodeSettings || selectedOccasion || pursuitState || assetView === 'files') && busy && !force) return Promise.resolve();
    // A broadcast never rebuilds the page over what the owner is typing, in an
    // editor or any other field; the owner's own save, search or Refresh does.
    if ((editor || dirty || typing || hasPursuitDraft(pursuitState)) && !force) { message = editor ? 'Updates are available. Save or cancel your edit to refresh.'
      : 'Updates are available. They appear when you save what you typed, or press Refresh.'; paintStatus(); return Promise.resolve(); }
    if (!editor) { dirty = queueDraft !== undefined || memorySettings.drafts.size > 0; typing = false; }
    const queueHandoff = queueConfirmation;
    const editorAtStart = editor; const draftAtStart = draftVersion; const errorAtStart = errorVersion;
    // A pending read must not rebuild a form opened or a search typed meanwhile.
    const newerDraft = () => (editor !== undefined && editor !== editorAtStart) || draftVersion !== draftAtStart;
    const version = ++generation; loading = true;
    if (!snapshot) render(); else paintStatus();
    pending = (async () => {
      let received = false;
      try {
        const episodeReturn = episodeList && restoreListPosition ? returnedPagedQueue : null;
        const episodeAnchor = episodeList ? queueHandoff?.from ?? episodeReturn?.previewId : undefined;
        const current = () => !disposed && version === generation && !newerDraft();
        const input: YoursReadRequest = { ...(episodeSettings ? { include_memory_places: true } : {}), ...(selected ? { asset_id: selected, include_reading_trends: true,
          ...(repairNotice?.id === selected && repairNotice.message === message && { review_repair: true }) } : {}), ...(selectedOccasion ? { occasion_id: selectedOccasion } : {}),
          ...(assetRules ? { include_asset_rule_reviews: true } : {}),
          ...(savedServiceId ? { service_visit_id: savedServiceId } : {}),
          // 2026-12-06 (D-342 §37) — the History lines "Show earlier" asked for, on the pursuit it asked on.
          ...(assetOverview ? { pursuit_task_limit: PURSUIT_TASK_PAGE_SIZE,
            pursuit_task_offset: pursuitState?.offset ?? (pathReturn?.filter?.parent === selected ? pathReturn?.filter?.work.offset : undefined),
            pursuit_task_id: pursuitState?.revealTask } : {}),
          ...(selected && pursuitHistoryLimit?.id === selected ? { history_limit: pursuitHistoryLimit.limit } : {}),
          // D-342 — the Assets tab leaves pursuits out, and the Pursuits tab reads all of them at once.
          ...(assetList ? { include_asset_summaries: assetFilter !== 'on_loan' && !lendingDates, pursuits: 'exclude' as const,
            ...(assetFilter ? { asset_filter: assetFilter } : {}), ...(assetSphere ? { asset_sphere: assetSphere } : {}),
            ...(lendingDates ? { asset_lending_dates: lendingDates } : {}) } : {}),
          ...(pursuitList ? { pursuits: 'only' as const } : {}),
          ...(selectedEpisode ? { episode_id: selectedEpisode } : {}), ...(selectedTrace ? { trace_id: selectedTrace } : {}), ...(tab === 'episodes' && selectedEpisode ? { include_derived: true } : {}),
          limit: pursuitList ? 200 : 50, offset: pursuitList || occasionList ? 0 : page * 50,
          proposal_offset: tab === 'proposals' ? page * 50 : 0, ...(proposalKind ? { proposal_kind: proposalKind } : {}), ...(search ? { search } : {}), mark_shown: tab === 'proposals' || !!selected || !!selectedOccasion };
        let result = await options.read(episodeAnchor ? { ...input, episode_anchor: episodeAnchor } : input);
        if (!current()) return;
        const view = doc.defaultView;
        const episodeOffset = result.episode_page_offset;
        if (view && pagedQueueKey && episodeAnchor && episodeOffset !== undefined && Number.isSafeInteger(episodeOffset)
          && episodeOffset >= 0 && episodeOffset % 50 === 0 && episodeOffset !== page * 50) {
          const placement = result.sphere_placements.find(row => row.ref.collection === 'episode' && row.ref.id === episodeAnchor);
          if (result.episodes.some(episode => episode.id === episodeAnchor) && (!sphereFilter || (placement?.sphere ?? 'unsorted') === sphereFilter)) {
            const targetPage = episodeOffset / 50;
            const hash = episodeListHash(targetPage);
            const episodeFrom = snapshot?.episodes.find(episode => episode.id === episodeAnchor)?.when.from ?? episodeReturn?.filter?.episodeFrom;
            updateListContinuity<PagedListView>(doc, episodePageKey(hash), {
              page: targetPage,
              filter: { hash, sphere: sphereFilter, episodeFrom, episodeNotice: message },
              focusedId: episodeAnchor, previewId: episodeAnchor, scroll: undefined, listScroll: undefined, focusKind: undefined,
            });
            updateListContinuity<PagedListView>(doc, pagedQueueKey, { focusedId: undefined, previewId: null });
            previewId = undefined; lastReviewFocus = undefined;
            if (queueHandoff) queueHandoff.moved = true;
            busy = false; queueConfirmation = undefined; generation++;
            // Replace the journal entry so Back follows the user's original navigation.
            view.location.replace(hash);
            return;
          }
          // The correction may also have put this episode outside the selected sphere.
          result = await options.read(input);
          if (!current()) return;
        }
        if (occasionList && result.occasions.length >= 50) result = await readRemainingOccasions(result, current);
        if (!current()) return;
        if (assetList && page > 0 && assetFiltersApplied(result) && page * 50 >= result.total_assets) {
          // Back must not reopen this invalid page and redirect again.
          void navigateAssets(Math.max(0, Math.ceil(result.total_assets / 50) - 1), true); return;
        }
        // The Relationships read runs beside the rest but is kept apart from them, so a
        // server with no `memory.claims` (an older one) shows no section rather than a
        // failure among the page's other reads.
        type ClaimsRead = { found: MemoryClaimsResult & { more?: true } } | { failed: boolean } | { none: true };
        const claimsPending: Promise<ClaimsRead> = selected && options.claims ? options.claims(selected).then(
          (found): ClaimsRead => ({ found }), (error: unknown): ClaimsRead => ({ failed: classifyRpcError(error).code !== 'unknown_method' }),
        ) : Promise.resolve({ none: true });
        const extra = await Promise.allSettled([options.contacts?.() ?? Promise.resolve([]), selected ? options.links?.(selected) ?? Promise.resolve([]) : Promise.resolve([]),
          selected ? options.timeline?.({ entity_id: `asset:${selected}`, limit: 30 }) ?? Promise.resolve(undefined) : Promise.resolve(undefined)]);
        const claimsRead = await claimsPending;
        if (!current()) return;
        const listed = extra[0].status === 'fulfilled' ? extra[0].value : [];
        const looked = await Promise.allSettled(!options.getContact ? [] : [...peopleNamed(result)]
          .filter(id => !listed.some(row => (row.contact_id ?? row.email) === id)).slice(0, 60).map(async (id): Promise<[string, string | null]> => {
            const { contact } = await readContactReference(options.getContact, id);
            const { people, addresses } = peopleChoices(contact ? [contact] : []);
            return [id, (people[0] ?? addresses[0])?.name ?? null];
          }));
        if (!current()) return;
        // A reply with no list (a server that answers wrongly) shows no section.
        relationships = 'found' in claimsRead && Array.isArray(claimsRead.found?.claims) ? claimsRead.found : undefined;
        relationshipsFailed = 'failed' in claimsRead && claimsRead.failed === true;
        snapshot = result;
        // A successful transfer followed by a failed read must never label the previous
        // borrower as current. Keep Check transfer available until this asset is fresh.
        const transfer = transferNotice?.transfer_resolution;
        const equipment = result.assets[0];
        const deletion = deletionNotice?.deletion_resolution;
        if (deletion && selected === deletion.id && (deletion.state === 'stopped' || !result.assets.some(
          item => item.id === selected && item.created_at === deletion.asset_created_at)))
          deletions.forget(selected, deletion.request_id);
        const returned = returnNotice?.return_resolution;
        if (returned && equipment && returnNotice?.id === equipment.id && equipment.created_at === returned.asset_created_at
          && result.asset_loans?.asset_id === equipment.id) returnRequests(equipment).forget(returned.request_id);
        if (transfer && equipment && transferNotice?.id === equipment.id && equipment.created_at === transfer.asset_created_at
          && result.asset_loans?.asset_id === equipment.id) transferRequests(equipment).forget(transfer.request_id);
        if (pursuitState && result.pursuit_task_page) {
          pursuitState.offset = result.pursuit_task_page.offset;
          pursuitState.revealTask = undefined;
        }
        if (reminderCheck && !reminderCheck.checked) {
          const check = reminderCheck;
          if (!result.occasions.find(row => row.id === check.id)?.rules.some(rule => rule.id === check.rule)) {
            message = 'This reminder is no longer on this page. Review the current occasions.';
            reminderCheck = undefined;
          } else check.checked = true;
        }
        received = true;
        contacts = listed; peopleLookedUp = new Map(looked.flatMap(one => one.status === 'fulfilled' ? [one.value] : [])); files = extra[1].status === 'fulfilled' ? extra[1].value : []; timeline = extra[2].status === 'fulfilled' ? extra[2].value : undefined;
        filesAvailable = options.links !== undefined && extra[1].status === 'fulfilled';
        fileMetadata.clear();
        const failures = extra.filter((result, index) => result.status === 'rejected' && !(assetView === 'files' && index === 1));
        if (failures.length) setError('Some contacts, file links or history could not be read. Refresh to retry.');
        else if (errorVersion === errorAtStart) setError('');
      } catch (value) {
        if (!disposed && version === generation && !newerDraft()) {
          const reason = value instanceof Error ? value.message : String(value);
          if (queueHandoff) setError(`${reason} Refresh to load the current ${episodeList ? 'episodes' : occasionList ? 'occasions' : dueList ? 'due items' : 'proposals'}.`, previewId);
          else setError(reason);
        }
      }
      finally { if (!disposed && version === generation) { loading = false;
        if (queueHandoff) { busy = false; if (received) queueConfirmation = undefined; }
        if (newerDraft()) { message = editor ? 'Updates are available. Save or cancel your edit to refresh.' : 'Updates are available. Search or press Refresh to update the list.'; paintStatus(); }
        else {
          // This refresh may open its route's form; it must not replace a form
          // the owner opened while the read was pending, or reopen after Cancel.
          // D-404 slice A — `#yours/new/<type>` opens it with that type chosen, when the type is one
          // this form offers (not a pursuit, which has its own tab); any other id opens it with none.
          const openingAsset = snapshot && segments[0] === 'new' && !editor && !routeEditorOpened;
          if (openingAsset) {
            const routeClass = segments[1];
            // D-404 slice B2 — `#yours/new/<type>/return/chat/<session>/<message>`: opened from a chat answer.
            const back = segments[2] === 'return' && segments[3] === 'chat' && segments[4] && segments[5] && segments.length === 6
              ? { sessionId: segments[4], messageId: segments[5] } : undefined;
            editor = { type: 'asset', ...(routeClass && routeClass !== PURSUIT_CLASS_ID && snapshot?.classes.some(row => row.id === routeClass) ? { class_id: routeClass }
              : routeClass ? { unavailableType: routeClass } : {}),
              ...(back ? { returnToChat: back } : {}) };
            routeEditorOpened = true;
          }
          // P44 — `#yours/episodes/episode/<id>/correct` is Correct where an episode is
          // cited outside Yours (a contact's page): it opens the correction once.
          const cited = selectedEpisode && segments[3] === 'correct'
            ? [...(snapshot?.episodes ?? []), ...(snapshot?.derived_episodes ?? [])].find(row => row.id === selectedEpisode) : undefined;
          if (cited && !editor && !routeEditorOpened) { editor = { type: 'episode', episode: cited }; routeEditorOpened = true; }
          // D-339 slice 24 — `#yours/setup/body-signals-apple-health`, from the pack's install when no webhook fits: the
          // owner's Bodies are read (every page of their things), then one Body opens its form, several are asked about,
          // and none opens the form to add one. A replace, so Back skips this address.
          if (segments[0] === 'setup' && segments[1] === APPLE_HEALTH_PACK && options.appleHealth && !editor && !routeEditorOpened) {
            routeEditorOpened = true;
            void appleHealthBodies().then(bodies => {
              if (disposed || editor || !doc.defaultView) return;
              if (bodies.length === 1) doc.defaultView.location.replace(serializeShellRoute('yours', 'asset', bodies[0]!.id, 'setup', APPLE_HEALTH_PACK));
              else if (bodies.length === 0) doc.defaultView.location.replace(serializeShellRoute('yours', 'new', BODY_CLASS_ID));
              else open({ type: 'apple_health_body', bodies });
            }, value => { if (!disposed) showError(value); });
          }
          // D-339 slice 23 — `#yours/asset/<id>/setup/body-signals-apple-health[/return/chat/<session>/<message>]`, chat's
          // step for a Body with no readings: its Connect Apple Health form, opened once, after reading where it stands.
          const setupFor = selected && segments[2] === 'setup' && segments[3] === APPLE_HEALTH_PACK && options.appleHealth
            ? snapshot?.assets.find(row => row.id === selected && row.class_id === BODY_CLASS_ID) : undefined;
          if (setupFor && options.appleHealth && !editor && !routeEditorOpened) {
            routeEditorOpened = true;
            const back = segments[4] === 'return' && segments[5] === 'chat' && segments[6] && segments[7] && segments.length === 8
              ? { sessionId: segments[6], messageId: segments[7] } : undefined;
            void options.appleHealth.state().then(state => { if (!disposed && !editor) open({ type: 'apple_health', asset: setupFor, state, ...(back ? { returnToChat: back } : {}) }); },
              value => { if (!disposed) showError(value); });
          }
          render(received ? queueHandoff : undefined, repaintFocus?.());
          if (openingAsset && (!doc.activeElement || doc.activeElement === doc.body || root.contains(doc.activeElement))) {
            const heading = root.querySelector<HTMLElement>('[data-yours-asset-create] > h2');
            if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
          }
          if (!openedRecorded && selected && snapshot?.assets.some(asset => asset.id === selected)) { openedRecorded = true; options.recordOpened?.({ collection: 'asset', id: selected }); }
        }
      } }
    })(); return pending;
  };
  // A sync emits a burst of warehouse events; one snapshot read follows the burst.
  let broadcastTimer: ReturnType<typeof setTimeout> | undefined;
  const onBroadcast = () => { if (broadcastTimer !== undefined) clearTimeout(broadcastTimer);
    broadcastTimer = setTimeout(() => { broadcastTimer = undefined; void refresh(); }, 400); };
  const unsubscribe = options.subscribe ? [options.subscribe('warehouse', onBroadcast), options.subscribe('memory', onBroadcast)] : [];
  // Initial loading can precede the socket handshake. A connected transition
  // also recovers a failed read; refresh keeps active drafts intact.
  if (options.subscribeReady) unsubscribe.push(options.subscribeReady(() => { void refresh(); }));
  const onDesktopMediaChange = () => {
    if (disposed || editor || !snapshot) return;
    if (desktopAssetDetail && snapshot.assets.some(asset => asset.id === selected && isPursuit(asset))) {
      layoutPursuitOverview?.();
      return;
    }
    if (busy) return;
    const query = assetList && typing ? root.querySelector<HTMLInputElement>('input[name="search"]') : null;
    render();
    if (query) {
      const input = root.querySelector<HTMLInputElement>('input[name="search"]');
      if (input) {
        input.value = query.value;
        if (query.selectionStart !== null && query.selectionEnd !== null) {
          input.setSelectionRange(query.selectionStart, query.selectionEnd, query.selectionDirection ?? undefined);
        }
        typing = true;
      }
    }
  };
  desktopMedia?.addEventListener('change', onDesktopMediaChange);
  void refresh();
  return { dispose() { disposed = true; routeAbort.abort(); generation += 1; if (broadcastTimer !== undefined) clearTimeout(broadcastTimer);
    desktopMedia?.removeEventListener('change', onDesktopMediaChange);
    if (renderedAssetListHash) {
      const list = workspaceRoster();
      const active = doc.activeElement as HTMLElement | null;
      const revealFirstOn = pagingDestination === doc.defaultView?.location.hash ? pagingDestination : undefined;
      updateListContinuity<AssetListView>(doc, continuityKey, {
        filter: { hash: renderedAssetListHash, ...(revealFirstOn ? { revealFirstOn } : {}) }, page,
        focusedId: openedAsset?.id ?? active?.closest<HTMLElement>('[data-yours-asset]')?.dataset.yoursAsset ?? previewId,
        focusKind: openedAsset?.kind, previewId: openedAsset?.id ?? previewId ?? null,
        listScroll: list ? readListScroll(list) : desktopMedia?.matches ? workspacePosition?.list : undefined,
        scroll: readListScroll(scrollHost) });
    }
    if (renderedPursuitWorkspace) {
      const list = workspaceRoster();
      const active = doc.activeElement as HTMLElement | null;
      const reviewBody = root.querySelector<HTMLElement>('[data-yours-pursuit-preview] .yours-preview-body');
      const id = openedPursuitId ?? previewId;
      const scroll = readListScroll(scrollHost);
      const reviewing = root.dataset.yoursQueueReview === 'true';
      updateListContinuity<PursuitListView>(doc, pursuitContinuityKey, {
        filter: { sphere: sphereFilter, ended: showingEndedPursuits, compact: compactReview(), compactListScroll,
          ...(openedPursuitId && message ? { notice: message } : {}),
          ...(reviewBody ? { reviewScroll: readListScroll(reviewBody) } : {}),
          ...(list && !reviewing && scroll.top > 0 ? { outlineTop: readOutlineTop(list) } : {}) },
        focusedId: id ?? active?.dataset.yoursPreviewPursuit ?? lastReviewFocus, previewId: id ?? null,
        listScroll: list ? readListScroll(list) : workspacePosition?.list,
        scroll,
      });
    }
    const draft = retainsQueueDraft() ? queueDraft : undefined;
    if (renderedPagedQueue && pagedQueueKey !== undefined && pagedQueueHash !== undefined) {
      const list = workspaceRoster(); const scroll = readListScroll(scrollHost);
      const episodeFrom = episodeList ? snapshot?.episodes.find(episode => episode.id === previewId)?.when.from : undefined;
      const queueVisible = root.dataset.yoursQueueReview !== 'true';
      const next = nextProposalView?.hash === doc.defaultView?.location.hash ? nextProposalView : undefined;
      const reviewBody = root.querySelector<HTMLElement>(':is([data-yours-occasion-preview],[data-yours-episode-preview]) .yours-preview-body');
      const destination = doc.defaultView?.location.hash;
      const active = doc.activeElement as HTMLElement | null;
      updateListContinuity<PagedListView>(doc, pagedQueueKey, {
        filter: { hash: pagedQueueHash, sphere: sphereFilter, ...(episodeFrom !== undefined ? { episodeFrom } : {}),
          ...(list && queueVisible && scroll.top > 0 ? { outlineTop: readOutlineTop(list) } : {}),
          ...(compactListScroll ? { compactListScroll } : {}), ...(next ? { nextProposalView: next } : {}),
          ...(reviewBody ? { reviewScroll: readListScroll(reviewBody) } : {}),
          ...(draft ? { draft: { id: draft.id, values: [...draft.values] } } : {}),
        },
        focusedId: previewId ?? (episodeList && active ? queueRowId(active) : undefined) ?? lastReviewFocus,
        focusKind: episodeList && destination === EPISODE_SETTINGS_HASH ? 'settings' : undefined,
        previewId: previewId ?? null,
        listScroll: list ? readListScroll(list) : workspacePosition?.list, scroll,
      });
      if (episodeList) {
        updateListContinuity<PagedListView>(doc, episodeContinuityKey, {
          filter: { hash: pagedQueueHash, sphere: sphereFilter }, previewId: previewId ?? null,
        });
        if (destination && pagingDestination === destination) {
          updateListContinuity<PagedListView>(doc, episodePageKey(destination), {
            filter: { hash: destination, sphere: sphereFilter, revealFirstEpisode: true },
            previewId: null, focusedId: undefined, focusKind: undefined, scroll: undefined, listScroll: undefined,
          });
        }
      }
    }
    if (renderedDueWorkspace) {
      const list = workspaceRoster(); const scroll = readListScroll(scrollHost);
      const queueVisible = root.dataset.yoursQueueReview !== 'true';
      const pane = root.querySelector<HTMLElement>('[data-yours-due-preview]');
      const reviewBody = pane?.querySelector<HTMLElement>('.yours-preview-body');
      const reminder = pane?.querySelector<HTMLDetailsElement>('details.yours-due-reminder');
      const active = doc.activeElement as HTMLElement | null;
      updateListContinuity<DueListView>(doc, dueContinuityKey, {
        filter: {
          sphere: sphereFilter,
          ...(list && queueVisible && scroll.top > 0 ? { outlineTop: readOutlineTop(list) } : {}),
          ...(compactListScroll ? { compactListScroll } : {}),
          ...(reviewBody ? { reviewScroll: readListScroll(reviewBody) } : {}),
          ...(reminder?.open ? { reminderOpen: true } : {}),
          ...(draft ? { draft: { id: draft.id, values: [...draft.values] } } : {}),
        },
        focusedId: previewId ?? active?.dataset.yoursDueRow ?? lastReviewFocus, previewId: previewId ?? null,
        listScroll: list ? readListScroll(list) : workspacePosition?.list, scroll,
      });
    }
    referencePickers.splice(0).forEach(picker => picker.destroy());
    navigationDisposers.splice(0).forEach(dispose => dispose());
    writerSetup?.dispose(); unsubscribe.forEach(unsubscribe => unsubscribe()); root.remove(); }, refresh,
    whenLoaded: () => pending, hasUnsavedChanges: () => (dirty || (editor?.type === 'rule' && !!editor.classDirty)) && !retainsQueueDraft(), hasInFlightWork: () => busy || writerBusy,
    getRunPageContext: (): RunPageContext | null => {
      if (disposed || loading || error || !snapshot || editor) return null;
      const asset = selected ? snapshot.assets.find(row => row.id === selected) : undefined;
      const occasion = selectedOccasion ? snapshot.occasions.find(row => row.id === selectedOccasion) : undefined;
      const episode = selectedEpisode
        ? [...snapshot.episodes, ...(snapshot.derived_episodes ?? [])].find(row => row.id === selectedEpisode)
        : undefined;
      const object = asset ? runPageObject('asset', asset.id, { ...asset })
        : occasion ? runPageObject('occasion', occasion.id, { ...occasion })
        : episode?.id ? runPageObject('episode', episode.id, { ...episode }) : null;
      return object ? { label: object.label, objects: [object] } : null;
    },
    unsavedChangesPrompt: () => 'Discard these unsaved Yours changes?', inFlightWorkPrompt: () => busy || writerBusy ? 'A Yours change is still waiting for its result. Stay until it finishes?' : null,
    getRecoveryContextFreshness: (): 'current' | 'unavailable' => snapshot && !loading && !error ? 'current' : 'unavailable' };
};
