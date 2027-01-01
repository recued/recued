import { createCaseAttention, type CaseAttentionOptions } from './case-attention.js';
import { createExpectedFilePanel } from './expected-files.js';
import { createPrivateChecks } from './private-checks.js';
import { ARRIVAL_OFFERS_ATTR, ARRIVAL_OFFERS_STYLES, createArrivalOffers } from './arrival-offers.js';
import { ASK_CARD_STYLES } from '@recued/ui-shared/approval-card';
import { GOALS_SECTION } from '../goals/goal-links.js';
import { GOALS_STYLES } from '../goals/goals-styles.js';
import { createGoals, GOALS_SLOT_ATTR, type GoalsOptions } from '../goals/goals-view.js';
import { mountPromptSchedulesPanel, promptScheduleChip, type PromptScheduleClient, type PromptSchedulesPanelState } from './prompt-schedules-panel.js';
import { mountAlarmScheduleForm } from './alarm-schedule-form.js';
import type { ReminderRecoveryStore } from '../reminders/reminder-draft-recovery.js';
import type { PromptDraftEntry, PromptRecoveryStore } from './prompt-draft-recovery.js';
import { promptScheduleHref, type PromptSelection } from './prompt-search.js';
import { promptSearchTimingText } from './prompt-search-timing.js';
import type { PromptSchedule } from '@recued/contracts';
import { mountAutomationRehearsalPanel } from './automation-rehearsal-panel.js';
import { mountAutomationTracePanel } from './automation-trace-panel.js';
import { mountAutomationDealPausesPanel } from './automation-deal-pauses-panel.js';
import { flowHref } from './flow-model.js';
import { createDishGroupsDialog, type DishGroupCallers } from './dish-groups-dialog.js';
// D-410 slice 4a, part 2 — an AI automation's block under its dish's line.
import {
  AI_AUTOMATION_ACTIONS,
  AI_AUTOMATION_BOOKING_APP_ATTR,
  AI_AUTOMATION_HIRING_ATTR, AI_AUTOMATION_INTERVIEW_APP_ATTR, AI_AUTOMATION_INTERVIEW_TYPE_ATTR, AI_AUTOMATION_INTERVIEW_NOTICE_ATTR,
  AI_AUTOMATION_BOOKING_NOTICE_ATTR,
  AI_AUTOMATION_BOOKING_TYPE_ATTR,
  AI_AUTOMATION_DISCOUNT_LIMIT_ATTR,
  AI_AUTOMATION_LEAD_CRM_ATTR,
  AI_AUTOMATION_LEAD_EMAILS_ATTR,
  AI_AUTOMATION_LEAD_NEED_ATTR,
  AI_AUTOMATION_MODEL_ATTR,
  AI_AUTOMATION_NEEDS_YOU,
  AI_AUTOMATION_PLAYBOOK_ATTR,
  AI_AUTOMATION_FOLLOWS_UP_ATTR,
  // D-410 slice 12b, its fourth part — its invoice reminders.
  AI_AUTOMATION_REMINDS_INVOICES_ATTR,
  // D-410 slice 12c, its fourth part — its errands.
  AI_AUTOMATION_HANDLES_ERRANDS_ATTR,
  aiAutomationLineState,
  // D-410 slice 10, part 4 — an Auto panel goes once its dish no longer fits it.
  aiAutomationOpenFits,
  nextAiAutomation,
  preapprovalsOpened,
  readAiAutomationDiscountLimit,
  // D-410 slice 9's other half, its last part — what it answers, on its own page.
  renderAiAutomationAnswers,
  type AiAutomationChange,
  type AiAutomationLineView,
  type AiAutomationModelChoice,
  type AiAutomationOpen,
} from './ai-automation-line.js';
import { AI_AUTOMATION_LOG_STYLES, mountAiAutomationLogPanel, type AiAutomationLogPanel } from './ai-automation-log.js';
// D-410 slice 7, part 3 — what it has learned, on its dish's page.
import {
  AI_AUTOMATION_LEARNED_STYLES, mountAiAutomationLearnedPanel, type AiAutomationLearnedPanel,
} from './ai-automation-learned.js';
// D-410 slice 9 (ruling 27) — its own settings, on its dish's page.
import {
  AI_AUTOMATION_SETTINGS_STYLES, mountAiAutomationSettingsPanel, type AiAutomationSettingsPanel,
} from './ai-automation-settings.js';
// D-410 part 5e, step 1 — its prices, on its Sales settings.
import {
  AI_AUTOMATION_LARGEST_TOTAL_INVALID,
  AI_AUTOMATION_PRICE_FIELD_ATTR,
  AI_AUTOMATION_PRICE_KEY_ATTR,
  aiAutomationPriceDraftOf,
  aiAutomationPriceFormKey,
  aiAutomationPriceFormOf,
  aiAutomationPriceFormWith,
  aiAutomationPriceKeepable,
  aiAutomationPriceTryInputs,
  readAiAutomationLargestTotal,
  readAiAutomationPriceField,
  sameAiAutomationLargestTotal,
  type AiAutomationPriceField,
  type AiAutomationPriceForm,
  type PriceEmailChoices,
  type AiAutomationPriceView,
} from './ai-automation-price.js';
import {
  AI_AUTOMATION_WHAT_STYLES, mountAiAutomationWhatPanel, type AiAutomationWhatPanel,
} from './ai-automation-what-it-does.js';
import {
  // D-410 slice 10, part 4 — Auto, switched on from its review on its line, and turned off.
  AI_AUTOMATION_AUTO_REVIEW_MOVED,
  type AiAutomationAutoRequest,
  type AiAutomationAutoReview,
  type AiAutomationAutoSwitchOnRequest,
  type AiAutomationAutoSwitchedOn,
  type AiAutomationAutoTurnOffRequest,
  type AiAutomationAutoTurnedOff,
  aiAutomationPlaybookPickOf,
  aiAutomationCanBook,
  aiAutomationSalesRequired,
  AI_AUTOMATION_BOOKING_TYPES_WORDS,
  AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT,
  BOOKING_APP_NAMES,
  isAiAutomationBookingApp,
  isHiringTracker,
  isAiAutomationBookingNoticeHours,
  parseAiAutomationBookingSetting,
  type AiAutomationBookingTypes,
  type AiAutomationBookingTypesRequest,
  type AiAutomationReminderMailboxes,
  type AiAutomationReminderMailboxesRequest,
  // D-410 slice 12e, its fifth part — what its tenants' setting offers.
  type AiAutomationTenantRequestsOffers,
  type AiAutomationTenantRequestsOffersRequest,
  type BookingFreeTimeReader,
  isAiAutomationLeadCrmCreate,
  isAiAutomationPlaybookPick,
  isChatModelSourceId,
  isSalesLeadVariable,
  aiAutomationUsesModel, isDiscordSnowflake, recipeAiAutomationWorks,
  type AiAutomationWorks,
  type AiAutomationLearnedEnd,
  type AiAutomationLearnedEndRequest,
  type AiAutomationLearnedList,
  type AiAutomationLearnedRequest,
  type AiAutomationLogCounted,
  type AiAutomationLogPage,
  type AiAutomationLogRequest,
  type AiAutomationPresetCounts,
  type AiAutomationRehearsalPresetsRequest,
  type AiAutomationLimitsHistory,
  type AiAutomationLimitsHistoryRequest,
  // D-410 slice 10, part 4 — the messages its Notify first cells wait for.
  type AiAutomationDayMessages, type AiAutomationDayMessageTiming,
  type AiAutomationKnowledgeRead,
  type AiAutomationKnowledgeRequest,
  type AiAutomationPriceSet,
  type AiAutomationPriceSetRequest,
  type AiAutomationPriceTry,
  type AiAutomationPriceTryRequest,
  type AiAutomationWhatItDoes,
  type AiAutomationWhatItDoesRequest,
  type TriggerPreapprovalChoice,
  type TriggerPreapprovalKind,
  type TriggerPreapprovalView,
  type OwnerCheckRecipeOption, paidDocumentAutomationsOf, paidDocumentClaimShared, type SellerOffer,
} from '@recued/contracts';
import { automationTraceDealRule } from '@recued/contracts';
import type { Conn, ServerRpcRegistry, RehearsalTarget } from '@recued/contracts';
/** Reactive-substrate slice 1 — top-level Automation route.
 *
 *  The cross-pack governance view: every rule that runs without the
 *  user — cron schedules, warehouse event-triggers, auto-run tickers —
 *  in one surface with arm/disarm per row.
 *  Governance-load-bearing, not tidiness: "you control autonomous
 *  action" fails if you must open each pack to see what fires.
 *
 *  Four sections, one mechanism each:
 *    - Schedules            `schedules.{list,update,delete}`
 *    - Event triggers       `triggers.{list,update,delete}`
 *    - Watches              `watch.{list,update}` (poll-manager / G6 —
 *      the connection-entity poll loops trigger demand spins up;
 *      pause/resume only, rows derive from triggers + connections)
 *    - Auto-run             `auto_run.{list,update}`
 *
 *  Recipe-origin trigger rows (G6 declarative reconciler) show a
 *  "from recipe" badge and hide Remove — the reconciler would re-create
 *  a deleted row on the next recipe-store mutation; disarm is the
 *  supported gesture and it sticks.
 *
 *  Live refresh rides the D-121 bus: `schedule` (CRUD + fires),
 *  `automation_rule_changed` (trigger CRUD / auto-run toggle / watch
 *  pause + auto-disable / dispatcher auto-disable), `reactive_fire`
 *  (auto-run + trigger last-run stamps). Each section degrades
 *  independently — a missing caller or a failed load renders that
 *  section's error line without taking the page down. */

import { runDecisionWords } from './run-decision-words.js';
// D-410 ruling 22, step 3c — Done, beside Coming up.
import {
  AUTOMATION_DONE_ATTR, AUTOMATION_DONE_CONTROL_ATTR, AUTOMATION_DONE_HEADING_ATTR, AUTOMATION_DONE_MORE_ATTR,
  AUTOMATION_DONE_RETRY_ATTR, AUTOMATION_DONE_TOGGLE_ATTR, DONE_VIEW_STYLES, renderDoneView, type DoneViewState,
} from './done-view.js';
// D-410 ruling 23, step 23c — Needs you's stalled workflows.
import {
  AUTOMATION_STALLED_CLOSE_ATTR, AUTOMATION_STALLED_QUIET_ATTR, AUTOMATION_STALLED_QUIET_SAVE_ATTR, STALLED_VIEW_STYLES,
  renderStalledView, type StalledViewState,
} from './stalled-view.js';
// D-410 ruling 23, step 23e — a workflow's own page, and the records' open workflows.
import {
  AUTOMATION_DISH_WORKFLOW_ATTR, AUTOMATION_WORKFLOW_CLOSE_ATTR, AUTOMATION_WORKFLOW_ENTRY_ATTR,
  AUTOMATION_WORKFLOW_LIST_ATTR, AUTOMATION_WORKFLOW_LIST_RETRY_ATTR, AUTOMATION_WORKFLOW_REPLAY_ATTR,
  AUTOMATION_WORKFLOW_RETRY_ATTR, AUTOMATION_WORKFLOW_STALLED_RUN_ATTR, AUTOMATION_WORKFLOW_VERSION_ATTR,
  AUTOMATION_WORKFLOW_VERSIONS_ATTR, WORKFLOW_STATUS_LABELS, WORKFLOW_VIEW_STYLES, asWorkflowStatusFilter, renderDishWorkflowField,
  renderOverviewWorkflows, renderWorkflowList, renderWorkflowPage, scheduleRunWords, selectedWorkflowBranch,
  type WorkflowListState, type WorkflowPageState, type WorkflowStatusFilter,
} from './workflow-view.js';
import type {
  AutoRunStatusEntry,
  Dish,
  DonePage,
  DishLastRun,
  DishListRow,
  DishReview,
  DishReviewRequest,
  DishRunRow,
  EventTrigger,
  MailFactTypeSpec,
  ServerRecipeListEntry,
  ServerSchedule,
  ScheduleMailboxSyncRequirement,
  ServerMissedRunReport,
  MissedSchedulePolicy,
  WatchSourceStatusEntry,
  WatchStatusEntry,
  PreapprovalExecutionStatus,
  PreapprovalActivation,
  PreapprovalCapabilities,
  StalledWorkflow,
  WorkflowSummary,
  WorkflowView,
} from '@recued/contracts';
import { mountOneOffReschedule, type OneOffRescheduleCaller } from './one-off-reschedule.js';
import { mountRecurringTiming, type RecurringTimingCallers } from './recurring-timing.js';
import type { ScheduleTimeForm, ScheduleTimeOptions } from './schedule-time-form.js';
import { mountScheduleSkipControls, type ScheduleSkipCallers } from './schedule-skip-controls.js';
import { mountSchedulePauseControls, RESUME_CONFLICT, type SchedulePauseCallers } from './schedule-pause-controls.js';
import { formatReminderTimePreview } from '../reminders/reminder-time.js';
import { openScheduleMailboxSyncEditor } from './schedule-mailbox-sync-editor.js';
import { openClosureCalendarsDialog, type ClosureCalendarCallers } from './schedule-closure-calendars-dialog.js';
import { openPreapprovalActivation } from '../approvals/preapproval-activation.js';
import { preapprovalHref } from '../approvals/preapproval-route.js';
import {
  describeCron,
  readMonthlyWorkingDay,
  decodeMcpResourceUri,
  isNotSwitchedOn,
  MCP_RESOURCE_POLL_SOURCE_ID,
} from '@recued/contracts';

import {
  formatClientDateTime,
  formatLateness,
  scheduleLatenessMs,
  MISSED_RUNS_ACTION_ATTR,
  parseMissedRunsAction,
  RefPicker,
  renderMissedRunsCard,
  RunModal,
  wireConfigEditorOverlay,
  dishLineName,
  dishNextRun,
  dishStartsLine,
  dishStatus,
  eventTriggerInWords,
  intervalInWords,
  rowsOfDish,
  whatStartsIt,
  type ConfigEditorOverlayHandle,
  type ConnectionLineSlot,
  type MailboxVariableCallers,
  type BrowserVariableCallers,
  type ProjectVariableCallers,
  type MailTemplateVariableCallers,
  type MissedRunsAnswer,
  counted,
} from '@recued/ui-shared';
import { wireRunModal } from '../shell/run-modal.js';
import { ruleTargets, type RuleTarget } from './rule-targets.js';
import { bindRecordRefSearchToRecipe } from '../record-ref-search.js';
import { serializeChatSessionAddress, serializeRecipeRunsAddress } from '../shell/route.js';
import {
  AUTOMATION_ACTION_ATTR as ACTION_ATTR,
  AUTOMATION_CHIP_ATTR,
  AUTOMATION_COMING_UP_ATTR,
  AUTOMATION_RULE_ID_ATTR as ROW_ID_ATTR,
  BY_RECIPE_STYLES,
  chipCounts,
  isAutomationChip,
  renderByRecipe,
  renderOverviewMenu,
  AUTOMATION_OVERVIEW_MENU_ATTR,
  renderChips,
  renderComingUp,
  type AutomationChip,
  type ByRecipeGroup,
  type ComingUpEntry,
} from './by-recipe.js';
import { NOT_INSTALLED_TEXT, isInstalledRecipeEntry, startsOnItsOwn } from '../recipes/running-as.js';
import { dishFormStart, openDishForm, type DishFormMode } from '../recipes/dish-form.js';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import {
  createHierarchicalHistory,
  hierarchicalAddress,
  hierarchicalLevel,
  type HierarchicalHistoryIntent,
} from '../shell/hierarchical-navigation.js';
import { dishChangeComplete, dishExceptions, dishStartSummary, renderDishStarts, type StartsView } from './dish-starts.js';
import { renderDishDecision, type DishDecision } from './dish-review.js';
import { timerView, timerOverview, type TimerView } from './auto-run-view.js';
import { DISH_PAGE_STYLES } from './dish-page-styles.js';
import { templatesHref } from './playbook-template-model.js';
import { emailSetupHref, oneWordHref } from './email-automation-entry.js';
import { serializeShellRoute } from '../shell/route.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { focusListTarget, readListScroll, restoreListScroll, type ListScrollPosition } from '../shell/list-preview-continuity.js';

/** Static config for the ★ ref-picker backing the recipe filter. */
const RECIPE_PICKER_CONFIG: RefPicker.RefPickerRenderConfig = {
  pickerId: 'automation-recipe-filter',
  placeholder: 'All recipes',
  ariaLabel: 'Show only one Recipe',
  emptyText: 'No automatic Recipes match.',
};

/** R21 create path — the "Add" recipe picker (which recipe to schedule /
 *  attach a trigger to; options = EVERY installed recipe, not just the
 *  already-automated set the filter picker shows). */
const ADD_PICKER_CONFIG: RefPicker.RefPickerRenderConfig = {
  pickerId: 'automation-add-recipe',
  placeholder: 'Choose a recipe…',
  ariaLabel: 'Choose a recipe to automate',
  emptyText: 'No installed Recipes match.',
};

export const AUTOMATION_ROUTE_STYLES_MARKER = 'data-recued-automation-route-styles';
export const AUTOMATION_ROUTE_HOST_ATTR = 'data-recued-automation-route';
export const AUTOMATION_ROUTE_HEADING_ATTR = 'data-recued-automation-heading';
export const AUTOMATION_ROUTE_SECTION_ATTR = 'data-recued-automation-section';
export const AUTOMATION_ROUTE_ROW_ATTR = 'data-recued-automation-row';
export const AUTOMATION_ROUTE_STATE_ATTR = 'data-recued-automation-state';
/** D-261 — the list-row marker for a rule whose next run is already approved. */
export const AUTOMATION_ROUTE_PREAPPROVAL_ATTR = 'data-recued-automation-preapproval';
export const AUTOMATION_ROUTE_ERROR_ATTR = 'data-recued-automation-error';
export const AUTOMATION_ROUTE_RETRY_ATTR = 'data-recued-automation-retry';
export const AUTOMATION_ROUTE_EMPTY_ATTR = 'data-recued-automation-empty';
export const AUTOMATION_ROUTE_DETAIL_HEADING_ATTR =
  'data-recued-automation-detail-heading';
const AUTO_RUN_WORKSPACE_ATTR = 'data-recued-auto-run-workspace';
const TRIGGER_WORKSPACE_ATTR = 'data-recued-trigger-workspace';
const SCHEDULE_WORKSPACE_ATTR = 'data-recued-schedule-workspace';
const AUTOMATION_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
/** D-410 part 5b, step 4 — the controls of an AI automation's block, kept through the page's redraws. */
const AI_CONTROL_ATTRS: readonly string[] = [
  AI_AUTOMATION_MODEL_ATTR, AI_AUTOMATION_PLAYBOOK_ATTR, AI_AUTOMATION_LEAD_NEED_ATTR,
  // D-410 slice 12a, part 4 — its follow-ups.
  AI_AUTOMATION_FOLLOWS_UP_ATTR,
  // D-410 slice 12b, its fourth part — its invoice reminders.
  AI_AUTOMATION_REMINDS_INVOICES_ATTR,
  // D-410 slice 12c, its fourth part — its errands.
  AI_AUTOMATION_HANDLES_ERRANDS_ATTR,
  AI_AUTOMATION_LEAD_CRM_ATTR, AI_AUTOMATION_LEAD_EMAILS_ATTR, AI_AUTOMATION_DISCOUNT_LIMIT_ATTR,
  AI_AUTOMATION_BOOKING_APP_ATTR, AI_AUTOMATION_BOOKING_TYPE_ATTR, AI_AUTOMATION_BOOKING_NOTICE_ATTR,
  AI_AUTOMATION_HIRING_ATTR, AI_AUTOMATION_INTERVIEW_APP_ATTR, AI_AUTOMATION_INTERVIEW_TYPE_ATTR, AI_AUTOMATION_INTERVIEW_NOTICE_ATTR,
  // D-410 part 5e, step 1 — the price form's fields, each by its key.
  AI_AUTOMATION_PRICE_FIELD_ATTR,
];
interface AiControl {
  readonly attr: string;
  readonly dish_id: string;
  /** A box's or a radio's value; null for a list or the discount limit. */
  readonly value: string | null;
  /** A discount limit's text as typed, and its caret; D-410 part 5e, step 1 — or a price field's. */
  readonly text?: { readonly value: string; readonly start: number | null; readonly end: number | null };
  /** D-410 part 5e, step 1 — a price field's key (`AI_AUTOMATION_PRICE_KEY_ATTR`): the block has several. */
  readonly key?: string;
  /** Kept for the owner while its dish is written, which disables it: the count of their presses and keys then. */
  readonly held?: number;
}
const RULE_WORKSPACES = {
  dishes: { attr: 'data-recued-dish-workspace', label: 'Dish details', hint: 'Select a dish to see what starts it.' },
  'auto-run': { attr: AUTO_RUN_WORKSPACE_ATTR, label: 'Auto-run details', hint: 'Select an auto-run rule to review it.' },
  triggers: { attr: TRIGGER_WORKSPACE_ATTR, label: 'Trigger details', hint: 'Select a trigger to review it.' },
  schedules: { attr: SCHEDULE_WORKSPACE_ATTR, label: 'Schedule details', hint: 'Select a schedule to review it.' },
};
type RuleWorkspaceSection = keyof typeof RULE_WORKSPACES;
/** R21 — one sub-nav tab per section. Value = the section HASH token
 *  (`auto-run` / `triggers` / `schedules`); `data-active` marks the
 *  visible one. */
export const AUTOMATION_ROUTE_SUBNAV_ATTR = 'data-recued-automation-subnav';
export const AUTOMATION_ROUTE_SECTION_PANEL_ATTR =
  'data-recued-automation-section-panel';
/** R21 — a trigger row's inline backing-poll status line. Value = the
 *  backing `watch_key`. */
export const AUTOMATION_ROUTE_POLL_ATTR = 'data-recued-automation-poll';
/** R21 — a section's "Add" (create) disclosure button. Value = the
 *  section hash token (`triggers` / `schedules`). */
export const AUTOMATION_ROUTE_ADD_ATTR = 'data-recued-automation-add';
/** A failed full-recipe inventory read inside an Add disclosure. Value =
 *  the section whose picker owns the failure. */
export const AUTOMATION_ROUTE_ADD_ERROR_ATTR =
  'data-recued-automation-add-error';
/** Retry a failed full-recipe inventory read. Value = the section whose
 *  Add disclosure (or Dishes config affordances) needs that inventory. */
export const AUTOMATION_ROUTE_ADD_RETRY_ATTR =
  'data-recued-automation-add-retry';
/** D-215 slice 4b — the inline rename box on a dish row. Value = dish_id. */
export const DISH_RENAME_INPUT_ATTR = 'data-recued-dish-rename';
/** D-215 slice 5 — the dish detail's run-history list. Value = dish_id. */
export const DISH_HISTORY_ATTR = 'data-recued-dish-history';
/** D-410 ruling 22, step 3c — the overview's "Waiting on others": the colleagues' waits, linking to Approvals. Value = how many. */
export const AUTOMATION_WAITING_ON_OTHERS_ATTR = 'data-recued-automation-waiting-on-others';
/** D-410 ruling 22, step 3b — a run's line in a dish's History saying who let its held actions through. Value = run_id. */
export const DISH_RUN_DECISIONS_ATTR = 'data-recued-dish-run-decisions';
/** D-215 slice 5 — a dish-history read failure. Value = dish_id. */
export const DISH_HISTORY_ERROR_ATTR = 'data-recued-dish-history-error';
/** D-215 slice 5 — retry the open dish's history read. Value = dish_id. */
export const DISH_HISTORY_RETRY_ATTR = 'data-recued-dish-history-retry';
/** D-215 slice 5 — the RETIRED-dish notice (history without a dish row). */
export const DISH_RETIRED_ATTR = 'data-recued-dish-retired';
/** R21 — the status filter select (armed/paused/tripped). */
export const AUTOMATION_ROUTE_STATUS_FILTER_ATTR =
  'data-recued-automation-status-filter';
/** R21 — the origin filter select (manual/from-recipe; Triggers only). */
export const AUTOMATION_ROUTE_ORIGIN_FILTER_ATTR =
  'data-recued-automation-origin-filter';

/** R21 status filter — matches the row's derived ArmedState. Triggers
 * use 'tripped' for errors regardless of the switch position. Pack filter is
 *  DEFERRED: rule rows carry no pack provenance today (recipe.list
 *  entries would need the install's pack id threaded through). */
export const AUTOMATION_STATUS_FILTERS = [
  'all', 'on', 'off', 'tripped', 'waiting',
] as const;
export type AutomationStatusFilter = (typeof AUTOMATION_STATUS_FILTERS)[number];

/** ⛔ DERIVED FROM THE TUPLE, NOT HAND-WRITTEN BESIDE IT. The input
 *  handler used to read `v === 'on' || v === 'off' || v === 'tripped'`,
 *  a closed list sitting next to the union with nothing tying them
 *  together — so adding `'waiting'` rendered the option, typechecked,
 *  and SILENTLY fell through to `'all'` when anyone picked it. */
const asStatusFilter = (value: unknown): AutomationStatusFilter =>
  (AUTOMATION_STATUS_FILTERS as readonly unknown[]).includes(value)
    ? value as AutomationStatusFilter
    : 'all';
export type AutomationOriginFilter = 'all' | 'user' | 'recipe';


/** Action namespaces for the delegated click handler. `watch` is no
 *  longer a rendered SECTION (R21 dissolved it into the Triggers view)
 *  but stays an action namespace — inline poll-status controls and the
 *  residual poll-loop rows still route their mutations through it. */
export type AutomationSectionKind =
  | 'schedule'
  | 'event_trigger'
  | 'watch'
  | 'auto_run'
  /** D-215 slice 3 — the dish rows. Read-only in this slice (no toggle,
   *  no remove); slice 4 wires the mutations onto the same namespace. */
  | 'dish';

interface AutomationActionFocus {
  verb: string;
  section: AutomationSectionKind;
  rule_id: string;
  enabled?: boolean;
}

interface AutomationDeleteConfirmation {
  section: AutomationSectionKind;
  rule_id: string;
}

/** R21 — the page's sections, as their HASH tokens (the
 *  `#automation/<section>` segment; R16 deep-link pattern). */
export type AutomationSectionToken =
  /** D-319 §5.4 — one list, grouped by recipe then dish: the page. */
  | 'all'
  /** D-319 §5.4 — the next runs, by time. */
  | 'coming-up'
  /** D-410 ruling 22, step 3c — what finished, by when, with who decided. */
  | 'done'
  | 'auto-run' | 'triggers' | 'schedules'
  /** D-215 slice 3 — the cross-recipe dish aggregate. */
  | 'dishes'
  /** D-410 ruling 23, step 23e — the records' open workflows; one's own page is `workflows/<id>`. Reached by link. */
  | 'workflows'
  /** D-419 §5.10 — a goal's page (`goals/<id>`), and the form that sets one (`goals/new`). The list of them heads the
   *  Overview, so this has no list of its own. */
  | 'goals';
/** D-319 §5.4 — the page's views, its nav. The four lists by kind are no
 *  longer tabs; they stay reachable by link (a rule's Details, older links). */
export const AUTOMATION_VIEW_TOKENS: readonly AutomationSectionToken[] = ['all', 'coming-up', 'done'];
export const AUTOMATION_SECTION_TOKENS: readonly AutomationSectionToken[] = [
  'all',
  'coming-up',
  'done',
  'auto-run',
  'triggers',
  'schedules',
  'dishes',
  'workflows',
  'goals',
];
const isViewToken = (token: AutomationSectionToken): boolean =>
  (AUTOMATION_VIEW_TOKENS as readonly string[]).includes(token);
export const isAutomationSectionToken = (
  v: string,
): v is AutomationSectionToken =>
  (AUTOMATION_SECTION_TOKENS as readonly string[]).includes(v);

type AutomationCreateSectionToken = Extract<
  AutomationSectionToken,
  'triggers' | 'schedules' | 'dishes'
>;
const isAutomationCreateSectionToken = (
  value: string,
): value is AutomationCreateSectionToken =>
  value === 'triggers' || value === 'schedules' || value === 'dishes';

export type SchedulesListCaller = RunModal.RunModalSchedulesListCaller;
export type SchedulesUpdateCaller = (args: {
  schedule_id: string;
  enabled?: boolean;
  /** D-215 slice 4b. ⛔ D-319: settings are a dish's, and the server refuses
   *  them on a schedule row — nothing here sends this any more. */
  config_overlay?: Record<string, unknown>;
  /** D-266 — the owner's missed-run policy. Declared rather than left
   *  to ride the passthrough: the bootstrap forwards `args` whole, so
   *  this already REACHED the rpc while the type said it could not —
   *  and the first refactor that destructured `args` would have
   *  dropped it silently, with nothing red. Accept and advertise. */
  missed_policy?: MissedSchedulePolicy;
  mailbox_sync?: ScheduleMailboxSyncRequirement | null;
  cron_expression?: string;
  working_day_closed_dates?: string[];
}) => Promise<{ schedule: ServerSchedule }>;
export type SchedulesDeleteCaller = (args: {
  schedule_id: string;
}) => Promise<{ deleted: true }>;
/** D-266 — reads the one-per-wake missed-run card. Recomputed server-side
 *  on every call; there is no stored ask behind it. */
export type SchedulesMissedCaller = () => Promise<ServerMissedRunReport>;
/** D-266 — answers the card. Omitting `recipe_ids` answers every entry,
 *  which is what [Run them] / [Skip them] send. */
export type SchedulesAnswerMissedCaller = (args: {
  answer: MissedRunsAnswer;
  recipe_ids?: string[];
}) => Promise<{ ran: string[]; skipped: string[] }>;
export type TriggersListCaller = () => Promise<{ triggers: EventTrigger[] }>;
export type TriggersUpdateCaller = (args: {
  trigger_id: string;
  enabled?: boolean;
}) => Promise<{ trigger: EventTrigger }>;
export type TriggersDeleteCaller = (args: {
  trigger_id: string;
}) => Promise<{ ok: true }>;
export type AutoRunListCaller = () => Promise<{ entries: AutoRunStatusEntry[] }>;
export type AutoRunUpdateCaller = (args: {
  /** D-319 — one dish's timer. */
  dish_id?: string;
  /** D-319 — with no dish: the recipe's main dish, made from
   *  `config_overlay` when it has none (switching it on). */
  recipe_id?: string;
  enabled?: boolean;
  config_overlay?: Record<string, unknown>;
}) => Promise<{ entry: AutoRunStatusEntry }>;
export type WatchListCaller = () => Promise<{
  watches: WatchStatusEntry[];
  /** WatchSource push-source governance rows. Optional on the wire so
   *  the route tolerates a pre-generalization server. */
  sources?: WatchSourceStatusEntry[];
}>;
export type WatchUpdateCaller = (args: {
  watch_key: string;
  enabled: boolean;
}) => Promise<{ entry: WatchStatusEntry }>;
/** Run-Now — polls the key immediately; resolves once the poll lands
 *  so the follow-up re-list shows the fresh `last_poll_at`. */
export type WatchRunNowCaller = (args: {
  watch_key: string;
}) => Promise<{ entry: WatchStatusEntry }>;
/** Optional recipe-name resolution — maps recipe ids on schedule /
 *  trigger rows to display names. Soft-enhancement: absent or failed,
 *  rows render the raw recipe id. */
export type RecipeNamesCaller = () => Promise<{
  recipes: ReadonlyArray<{ recipe_id: string; name?: string }>;
}>;
/** Vault lock-state reader (`auth.state`). R21.1 — autonomous execution
 *  (schedules / triggers / auto-run / watches / housekeeping) is paused
 *  while the vault is sealed, so the route surfaces a banner when state
 *  is not `'unlocked'`. Soft-enhancement: absent or failed, no banner. */
export type AuthStateCaller = () => Promise<{
  state: 'uninitialized' | 'locked' | 'unlocked';
}>;

export interface PromptListMemory {
  returnHash: string; destinationHash: string; activeSection: AutomationSectionToken;
  statusFilter: AutomationStatusFilter; chipFilter: AutomationChip | null; query: string; focusId: string; top: number;
}

interface AutomationRuleReturn {
  owner: string;
  listHash: string;
  detailHash: string;
  section: AutomationSectionToken;
  recipeFilter: string | null;
  statusFilter: AutomationStatusFilter;
  originFilter: AutomationOriginFilter;
  chipFilter: AutomationChip | null;
  focus: AutomationActionFocus;
  listPosition?: AutomationWorkspacePosition;
  workspacePosition?: AutomationWorkspacePosition;
}

interface AutomationWorkspacePosition {
  readonly page: ListScrollPosition;
  readonly rows: ListScrollPosition | undefined;
}

interface DoneVisit {
  readonly key: string;
  readonly listHash: string;
  readonly destinationHash: string;
  readonly pages: DoneViewState['pages'];
  readonly error: string | null;
  readonly recipe: string | null;
  readonly expanded: readonly string[];
  readonly scroll: ListScrollPosition;
  readonly focus: string;
}

// Only the visit key belongs in browser history. Decisions and loaded weeks
// stay in the current shell, scoped to its server caller.
const doneVisits = new WeakMap<object, DoneVisit>();

interface WorkflowListVisit {
  readonly key: string;
  readonly listHash: string;
  readonly destinationHash: string;
  readonly workflowId: string;
  readonly recipe: string | null;
  readonly status: WorkflowStatusFilter;
  readonly scroll: ListScrollPosition;
}

const workflowListVisits = new WeakMap<object, WorkflowListVisit>();

// History entries can outlive a shell or server connection.
const automationHistoryOwners = new WeakMap<object, string>();
const automationHistoryOwner = (caller: object): string => {
  let owner = automationHistoryOwners.get(caller);
  if (owner === undefined) {
    owner = Math.random().toString(36).slice(2);
    automationHistoryOwners.set(caller, owner);
  }
  return owner;
};

export interface BootstrapAutomationRouteOptions {
  root: HTMLElement;
  reminderRecovery?: ReminderRecoveryStore;
  promptRecovery?: PromptRecoveryStore;
  initialPromptDraft?: PromptDraftEntry;
  initialPromptSelection?: PromptSelection;
  initialPromptId?: string;
  openPromptSchedule?: (row: PromptSchedule) => void;
  promptSearchReturnHash?: string;
  promptListMemory?: { value?: PromptListMemory };
  attention?: CaseAttentionOptions;
  /** D-419 — the owner's goals. Absent ⇒ the page has none. */
  goals?: Pick<GoalsOptions, 'call' | 'beginWork' | 'say'>;
  rehearsalCall?: Conn<ServerRpcRegistry>;
  beginRehearsalWork?(): () => void;
  document?: Document;
  schedulesListCaller?: SchedulesListCaller;
  schedulesUpdateCaller?: SchedulesUpdateCaller;
  schedulesRescheduleCaller?: OneOffRescheduleCaller;
  recurringTimingCallers?: RecurringTimingCallers;
  scheduleSkipCallers?: ScheduleSkipCallers;
  schedulePauseCallers?: SchedulePauseCallers;
  scheduleFailureTestCaller?: (args: import('@recued/contracts').ScheduleFailureTestSetting) => Promise<{ enabled: boolean }>;
  schedulesDeleteCaller?: SchedulesDeleteCaller;
  /** D-266 — soft enhancement. Absent ⇒ no missed-run card, and no load
   *  error: a host that has not opted in is not a failure. */
  schedulesMissedCaller?: SchedulesMissedCaller;
  schedulesAnswerMissedCaller?: SchedulesAnswerMissedCaller;
  triggersListCaller?: TriggersListCaller;
  triggersUpdateCaller?: TriggersUpdateCaller;
  triggersDeleteCaller?: TriggersDeleteCaller;
  autoRunListCaller?: AutoRunListCaller;
  autoRunUpdateCaller?: AutoRunUpdateCaller;
  preapprovalPrepareCaller?: Parameters<typeof openPreapprovalActivation>[0]['prepare'];
  onPreapprovalPrepared?: Parameters<typeof openPreapprovalActivation>[0]['onPrepared'];
  /** Remove the approval on an already pre-approved rule, in place. Absent ⇒
   *  the row still links to the review page, which owns the same action. */
  preapprovalRemoveCaller?: (proposalId: string, requestId: string) => Promise<void>;
  /** D-261 §6.2 — what this server can actually pre-approve. Soft: an absent or
   *  failing caller leaves the offer exactly as it was. */
  preapprovalCapabilitiesCaller?: () => Promise<PreapprovalCapabilities>;
  watchListCaller?: WatchListCaller;
  watchUpdateCaller?: WatchUpdateCaller;
  watchRunNowCaller?: WatchRunNowCaller;
  recipeNamesCaller?: RecipeNamesCaller;
  authStateCaller?: AuthStateCaller;
  // ── R21 create path — per-section "Add" → recipe picker → the shared
  // run-modal on the Schedule|Trigger tab. All optional: a host without
  // them renders no Add affordance (management-only parity). ──
  /** Full `recipe.list` entries (the modal needs the recipe body for
   *  widgets/targeting). Absent → no Add affordance. */
  recipeEntriesCaller?: () => Promise<{ recipes: ServerRecipeListEntry[] }>;
  /** The server's zone (D-269), on whose clock a timer's window opens, so a
   *  timer's next run is its first check inside the window. Absent: this
   *  browser's. */
  serverTimeZone?: () => string | undefined;
  /** D-319 — what a first dish starts from (a mail template), for Switch on. */
  dishesDefaultsCaller?: (args: { recipe_id: string }) => Promise<{ config_overlay: Record<string, unknown> }>;
  /** D-320 §4 — `packs.connections.recipe`: the recipe's slots, for the dish
   *  form's Connection lines. Absent (or a server without the rpc) ⇒ no lines;
   *  the dish's choice is left as it is. */
  recipeConnectionsCaller?: (args: { recipe_id: string }) => Promise<{ slots: ReadonlyArray<ConnectionLineSlot> }>;
  /** D-319 §5.4 — the run dialog's Run tab. Absent, it said "Running is not
   *  available on this server yet" in a dialog opened to add a rule. */
  recipeExecuteCaller?: RunModal.RunModalExecuteCaller;
  /** D-215 slice 3 — `dishes.list`. Absent ⇒ the Dishes section renders
   *  its "not wired" error line; every other section is unaffected. */
  dishesListCaller?: DishesListCaller;
  dishGroups?: DishGroupCallers;
  /** D-215 slice 4 — absent ⇒ the dish rows stay read-only. */
  dishesUpdateCaller?: DishesUpdateCaller;
  dishesDeleteCaller?: DishesDeleteCaller;
  /** D-215 slice 4b — `dishes.create`, for a STANDALONE (scheduleless) dish. */
  dishesCreateCaller?: DishesCreateCaller;
  /** D-215 slice 5 — absent ⇒ a dish detail shows no history block. */
  dishesHistoryCaller?: DishesHistoryCaller;
  /** D-410 ruling 22, step 3c — Done: a page of the chains that finished (`execution.done.list`). Absent ⇒ Done says it
   *  cannot be read here. */
  executionDoneListCaller?: (args: { before?: number }) => Promise<DonePage>;
  /** D-410 ruling 22, step 3c — the colleagues' waits (`collection.operation.listPersonWaits`): the overview's "Waiting
   *  on others" counts them and links to Approvals, where they are reminded or cancelled. Absent ⇒ no chip. */
  personWaitsListCaller?: () => Promise<{ waits: readonly unknown[] }>;
  /** D-410 ruling 23, step 23c — Needs you's stalled workflows, with the owner's quiet period
   *  (`execution.workflows.stalled`); Close of one (`execution.workflows.close`); and the quiet period's hours
   *  (`server.setConfigField`). Absent ⇒ no stalled workflows show. */
  stalledWorkflowsCaller?: () => Promise<{ workflows: readonly StalledWorkflow[]; quiet_after_hours: number }>;
  closeWorkflowCaller?: (args: { workflow_id: string }) => Promise<unknown>;
  setWorkflowQuietHoursCaller?: (hours: number) => Promise<unknown>;
  /** D-410 ruling 23, step 23e — a workflow's own page (`execution.workflows.get`), the records' open workflows
   *  (`execution.workflows.list`), and a branch's replay (`execution.workflows.replay`). Absent ⇒ the page and the
   *  list say they cannot be read here, and no branch offers a replay. */
  workflowGetCaller?: (args: { workflow_id: string }) => Promise<{ workflow: WorkflowView | null }>;
  workflowListCaller?: () => Promise<{ workflows: readonly WorkflowSummary[] }>;
  replayWorkflowCaller?: (args: { workflow_id: string; branch_id: string }) => Promise<{ run_id: string }>;
  /** D-410 slice 4b — `ai_automation.log.list`: an AI automation's log, on its dish's page. Absent ⇒ no log there. */
  aiAutomationCorrectionCaller?: import('./ai-automation-correction.js').CorrectAction;
  aiAutomationLogCaller?: (request: AiAutomationLogRequest) => Promise<AiAutomationLogPage>;
  /** D-410 slice 4b — `ai_automation.what_it_does`: an AI automation's What it does, on its dish's page (§17.3).
   *  Absent ⇒ none there. */
  aiAutomationWhatItDoesCaller?: (request: AiAutomationWhatItDoesRequest) => Promise<AiAutomationWhatItDoes>;
  /** D-410 slice 7, part 3 — `ai_automation.learned.list` and `.end`: what an AI automation has learned, on its dish's
   *  page, and End rule (§17.1; ruling 24). Absent ⇒ none there. */
  aiAutomationLearnedCallers?: {
    readonly list: (request: AiAutomationLearnedRequest) => Promise<AiAutomationLearnedList>;
    readonly end: (request: AiAutomationLearnedEndRequest) => Promise<AiAutomationLearnedEnd>;
  };
  /** D-410 slice 9 (ruling 27) — `ai_automation.rehearsal.presets`: what each preset would have done, beside its grid's
   *  choices in its settings on its dish's page. Absent ⇒ its settings show without it. Its settings themselves are
   *  shown for any dish that keeps them, and written through `dishesUpdateCaller`. */
  aiAutomationRehearsalPresetsCaller?: (request: AiAutomationRehearsalPresetsRequest) => Promise<AiAutomationPresetCounts>;
  /** D-410 slice 10, part 4 — `ai_automation.limits.history`: an email automation's busiest hour and day of the last 30,
   *  which its limits follow, for its limits in its settings. Absent ⇒ its limits show as they start. */
  aiAutomationLimitsHistoryCaller?: (request: AiAutomationLimitsHistoryRequest) => Promise<AiAutomationLimitsHistory>;
  /** D-410 slice 10, part 4 — `ai_automation.notify_first.messages`: whether "Your day" and Close the day are on and reach
   *  the owner beyond the app, for an email automation's Notify first timings. Absent ⇒ its settings say only that a call
   *  waiting for a message that is off asks instead. */
  aiAutomationDayMessagesCaller?: () => Promise<AiAutomationDayMessages>;
  /** …and turning one on (`yours.change`), said first with what else it brings. Absent ⇒ none is offered. */
  aiAutomationDayMessageOnCaller?: (timing: AiAutomationDayMessageTiming) => Promise<void>;
  /** D-410 slice 9, part 3 — `ai_automation.knowledge.read`: its notes by title, the owner's others, and its lookups,
   *  for what it knows and reads in its settings. Absent ⇒ that part is not shown. */
  aiAutomationKnowledgeReadCaller?: (request: AiAutomationKnowledgeRequest) => Promise<AiAutomationKnowledgeRead>;
  /** D-410 part 5d, step 4c — the seller's offers (`server.seller.getOverview`), for the orders a paid-documents
   *  automation works. Absent: its settings show the offer it names, with no list. */
  aiAutomationOffersCaller?: () => Promise<readonly Pick<SellerOffer, 'offer_id' | 'kind' | 'display_name' | 'state'>[]>;
  /** D-410 part 5c, step 4a — `ai_automation.booking.types`: what a booking app can book, for where a Booking automation
   *  books. Absent ⇒ its app is chosen with nothing to choose there, and the page says it reads nothing. */
  aiAutomationBookingTypesCaller?: (request: AiAutomationBookingTypesRequest) => Promise<AiAutomationBookingTypes>;
  /** D-410 slice 12b, its fourth part — `ai_automation.invoice_reminders.mailboxes`: the mailboxes an automation's invoice
   *  reminders may go from. Absent ⇒ its reminders can be switched off, never on. */
  aiAutomationReminderMailboxesCaller?: (request: AiAutomationReminderMailboxesRequest) => Promise<AiAutomationReminderMailboxes>;
  /** D-410 slice 12e, its fifth part — `ai_automation.tenant_requests.offers`: what an email automation's tenants' setting
   *  offers, for its form (Rental Book, and the mailboxes its rent reminders may go from). Absent ⇒ its form shows the
   *  mailbox it keeps, with no list, and says nothing of Rental Book. */
  aiAutomationTenantRequestsOffersCaller?: (request: AiAutomationTenantRequestsOffersRequest) => Promise<AiAutomationTenantRequestsOffers>;
  /** D-410 part 5e, step 1 — an AI automation's price recipe: the owner's recipes it may be, as their checks' list reads
   *  them (`collection.operation.ownerCheckRecipes`), its try (`ai_automation.price_source.try`) and its keeping
   *  (`.set`). Absent ⇒ the block shows the kept recipe and offers no form. */
  aiAutomationPriceCallers?: {
    readonly recipes: () => Promise<{ recipes: OwnerCheckRecipeOption[] }>;
    readonly emails?: (query: string) => Promise<PriceEmailChoices>;
    readonly tryIt: (request: AiAutomationPriceTryRequest) => Promise<AiAutomationPriceTry>;
    readonly keep: (request: AiAutomationPriceSetRequest) => Promise<AiAutomationPriceSet>;
  };
  /** D-410 slice 10, part 4 — `ai_automation.auto.review`, `.switch_on` and `.turn_off`: Auto, on an AI automation's
   *  line (§1.1). Absent ⇒ its line offers neither Switch Auto on nor Turn off Auto. */
  aiAutomationAutoCallers?: {
    readonly review: (request: AiAutomationAutoRequest) => Promise<AiAutomationAutoReview>;
    readonly switchOn: (request: AiAutomationAutoSwitchOnRequest) => Promise<AiAutomationAutoSwitchedOn>;
    readonly turnOff: (request: AiAutomationAutoTurnOffRequest) => Promise<AiAutomationAutoTurnedOff>;
  };
  /** D-410 slice 4a — where an AI automation's AI may run (`aiAutomationModelChoices` over `server.getLLMConfig`),
   *  read when the page first shows a dish of a recipe that declares support, and asked again by the switch-on form.
   *  Absent ⇒ an AI automation's block names no choice and the form asks none: its dish starts with none, and hands
   *  no email to an AI (ruling 14). */
  aiAutomationModels?: () => Promise<ReadonlyArray<AiAutomationModelChoice>>;
  /** D-410 slice 4a — a trigger's pre-approvals (`collection.contract.triggerPreapprovalChoices`), for the warning on
   *  switching an AI automation back (ruling 15). Absent ⇒ the warning says it could not read them. */
  preapprovalChoicesCaller?: (args: { trigger: TriggerPreapprovalTrigger }) => Promise<{ recipes: ReadonlyArray<TriggerPreapprovalChoice> }>;
  /** `schedules.create` — the modal's Add-schedule. */
  schedulesCreateCaller?: RunModal.RunModalSchedulesCreateCaller;
  workingDaySchedulePreview?: RunModal.RunModalWorkingDayPreviewCaller;
  closureCalendars?: ClosureCalendarCallers;
  /** `triggers.create` — the modal's Add-trigger. */
  triggersCreateCaller?: RunModal.RunModalTriggersCreateCaller;
  /** D-427 §3.5 — the connected folders, for the modal's "A file that arrives". */
  fileFoldersCaller?: RunModal.RunModalFileFoldersCaller;
  /** D-315 §5.1 — the owner's mail templates, for the modal's "A mail fact"
   *  "Read by" picker. Absent ⇒ no template narrowing is offered. */
  mailFactTemplatesCaller?: RunModal.RunModalMailFactTemplatesCaller;
  /** D-315 §4.5 — the owner's kinds of email, offered beside the built-in ones. */
  mailFactTypesCaller?: RunModal.RunModalMailFactTypesCaller;
  /** D-200 — owner-file inventory for `file_ref` config fields. */
  fileRefSearchCaller?: RefPicker.RefPickerSearchCaller;
  /** D-319 — a `mail_template` setting in the settings form: the owner's
   *  templates (the recipe page's picker). Absent ⇒ a text box. */
  mailTemplateCallers?: MailTemplateVariableCallers;
  /** The owner's mailboxes and calendars, for a setting that names one
   *  (`mailbox_settings`). Absent ⇒ a text box. */
  mailboxCallers?: MailboxVariableCallers;
  /** D-402 slice H2b — the owner's paired browsers, for a dish's browser settings (`pair.browsers`). */
  browserCallers?: BrowserVariableCallers;
  /** The owner's projects, for a setting that holds one or several (`project_settings`). Absent ⇒ a text box. */
  projectCallers?: ProjectVariableCallers;
  /** D-221 record picker for a `record_ref` setting, bound per recipe. */
  recordRefSearchCaller?: (
    owner: { publisher: string; pack_slug: string },
    entity: string,
    scope?: Readonly<Record<string, string>>,
  ) => RefPicker.RefPickerSearchCaller;
  /** R21 — `#automation/<section>` deep-link: which section opens. Absent →
   *  the one list (D-319 §5.4). */
  initialSection?: AutomationSectionToken;
  /** R21 — `#automation/<section>/<id>` deep-link: one rule's detail
   *  within `initialSection`. */
  initialDetailId?: string;
  /** D-410 slice 4b — `#automation/dishes/<id>/log`: the dish's page, with the owner moved to its AI automation's log.
   *  D-348 §8 slice 2 — `#automation/triggers/<id>/rehearsal`: the trigger's page, its rehearsal open (an armed offer's
   *  link). */
  initialDetailPart?: 'log' | 'settings' | 'rehearsal';
  /** D-410 slice 10 — `…/log/<kind>/<span>/<at>`: that log shows what a digest counted of it, from a link of the digest's.
   *  Only the log first made for `initialDetailId`: one made again, or another dish's, shows all of it. */
  initialLogCounted?: AiAutomationLogCounted;
  /** Called after a successful in-page history write so the shell's cached
   *  address remains aligned with the visible section/detail. */
  onHashSync?: (hash: string) => void;
  /** LEGACY `#automation/<recipe-id>` deep-link (the Recipes R24 detail
   *  links here) — narrow the view to one recipe's rules. The bootstrap
   *  routes a non-section first segment into this. After the initial
   *  load, the view one-shot auto-picks the first section that has rows
   *  for the recipe (a recipe with only a schedule shouldn't land on an
   *  empty Auto-run tab). Clearing the picker (×) shows everything. */
  initialRecipeFilter?: string;
  now?: () => number;
  subscribe?: BroadcastSubscriber['on'];
}

/** D-215 slice 3 — `dishes.list`, including the slice-3 last-outcome map. */
export type DishesListCaller = (review?: DishReviewRequest) => Promise<{
  review?: DishReview;
  dishes: DishListRow[];
  automation_limits?: import('@recued/contracts').AutomationDeskLimits;
  last_runs?: Record<string, DishLastRun>;
}>;

/** D-215 slice 4 — dish mutations. Both optional: a host without them
 *  renders the section read-only (slice 3's shape) rather than dead
 *  buttons. */
export type DishesUpdateCaller = (args: {
  expected_starts_revision?: string;
  dish_id: string;
  name?: string;
  enabled?: boolean;
  config_overlay?: Record<string, unknown>;
  /** D-410 slice 4a — the dish's whole AI automation (`nextAiAutomation`), which replaces the one it had. */
  ai_automation?: Record<string, unknown>;
  /** D-410 ruling 23, step 23e — what one workflow of a dish of its own follows; `null` follows its trigger. */
  workflow_entry?: 'record' | 'occurrence' | null;
}) => Promise<{ dish: Dish }>;
export type DishesDeleteCaller = (args: {
  expected_starts_revision?: string;
  dish_id: string;
}) => Promise<{ deleted: true }>;
/** D-215 slice 5 — `dishes.history`. */
export type DishesHistoryCaller = (args: {
  dish_id: string;
  limit?: number;
}) => Promise<{ runs: DishRunRow[] }>;
export type DishesCreateCaller = (args: {
  recipe_id: string;
  name?: string;
  /** D-410 slice 4a — a dish of a recipe that declares support, switched on where its AI runs. */
  ai_automation?: Record<string, unknown>;
}) => Promise<{ dish: Dish }>;

export interface AutomationLoadErrors {
  /** D-215 slice 3. */
  dishes?: string;
  schedules?: string;
  triggers?: string;
  watches?: string;
  auto_run?: string;
}

export interface AutomationRoute {
  getSchedules(): ReadonlyArray<ServerSchedule>;
  getTriggers(): ReadonlyArray<EventTrigger>;
  getWatches(): ReadonlyArray<WatchStatusEntry>;
  getAutoRun(): ReadonlyArray<AutoRunStatusEntry>;
  /** R21 — the visible section (hash token). */
  getActiveSection(): AutomationSectionToken;
  /** R21 — the open rule detail's id, or null on the section list. */
  getDetailId(): string | null;
  /** The active recipe-focus id, or null when the full view shows. */
  getRecipeFilter(): string | null;
  getLoadErrors(): AutomationLoadErrors;
  /** Failed pause/resume/remove actions, keyed like load errors but
   *  kept SEPARATE so the post-mutation re-list can't wash a failure
   *  away (codex MEDIUM fold). Cleared per section on the next
   *  successful mutation in that section. */
  getMutationErrors(): AutomationLoadErrors;
  refresh(): Promise<void>;
  whenLoaded(): Promise<void>;
  /** True while a row mutation or child editor owns an unresolved command. */
  hasInFlightWork(): boolean;
  /** Contextual shell guard for Automation commands that cannot be recalled. */
  inFlightWorkPrompt(): string | null;
  /** D-419 — a goal being set or changed that is not saved: leaving asks first. */
  hasUnsavedChanges(): boolean;
  unsavedChangesPrompt(): string | null;
  navigateDeepLink(hash: string): boolean;
  navigateDeepLinkAfterLeave(hash: string): boolean;
  dispose(): void;
}

const AUTOMATION_ROUTE_STYLES = `
:is(.automation-trace, .automation-deal-pauses) {
  display: grid;
  gap: 8px;
  padding-block: 8px;
  min-width: 0;
}
:is(.automation-trace, .automation-deal-pauses) p { margin: 0; overflow-wrap: anywhere; }
:is(.automation-trace, .automation-deal-pauses) form,
.automation-trace-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
}
:is(.automation-trace, .automation-deal-pauses) label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
:is(.automation-trace, .automation-deal-pauses) :is(input, select) {
  max-width: 100%;
  min-height: 36px;
  color: var(--fg);
  border: 1px solid var(--border);
  background: var(--surface);
  border-radius: 6px;
  padding-inline: 8px;
}
.automation-trace pre {
  max-height: 18rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: var(--wc-content-max, 1080px);
  margin: 0 auto;
  padding: 28px 24px 48px;
  color: var(--fg);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-page-header { display: contents; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 28px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-header > a { gap: 6px; flex: 0 0 auto; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-title {
  margin: 0;
  font-size: 28px;
  font-weight: 650;
  letter-spacing: -.035em;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subtitle {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin: 20px 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter > .ref-picker {
  flex: 1 1 240px;
  min-width: 220px;
  max-width: 320px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter-label {
  flex: none;
  font-size: 12px;
  color: var(--muted);
}
/* A label and its select wrap as one. Apart, the row broke between them:
   "Status" ended one line and its select began the next on a phone, and
   "Origin" did the same at 640-700px. */
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter-field {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
[${AUTOMATION_ROUTE_SECTION_ATTR}] {
  margin-bottom: 22px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-section-title {
  min-width: 0;
  max-width: 100%;
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-section-title a {
  max-width: 100%;
  justify-content: flex-start;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-section-hint {
  margin: 0 0 10px;
  color: var(--muted);
  font-size: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list {
  display: grid;
  min-width: 0;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[${AUTOMATION_ROUTE_ROW_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--border);
  border-left: 2px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  padding: 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: start;
}
[${AUTOMATION_ROUTE_ROW_ATTR}] > * {
  min-width: 0;
}
[${AUTOMATION_ROUTE_ROW_ATTR}][data-armed="off"] {
  opacity: .72;
}
[${AUTOMATION_ROUTE_ROW_ATTR}][data-armed="tripped"] {
  border-left-color: var(--danger);
}
/* D-266 — waiting on the owner. Accent rather than danger: nothing has
   failed, the schedule is holding for an answer it was told to ask for. */
[${AUTOMATION_ROUTE_ROW_ATTR}][data-armed="waiting"] {
  border-left-color: var(--accent);
}
/* D-319 §5.4 — inside a recipe's group a row needs no card of its own, nor
   the recipe's name again (its buttons still say it). */
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-recipe [${AUTOMATION_ROUTE_ROW_ATTR}] {
  border-width: 0 0 0 2px;
  border-radius: 0;
  background: none;
  padding: 4px 0 4px 10px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-recipe .automation-row-title {
  display: none;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-title a {
  box-sizing: border-box;
  min-height: 36px;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 4px 2px;
  border-radius: 5px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-detail,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-meta {
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-detail > *,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-meta > * {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-detail code {
  font-size: 12px;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_STATE_ATTR}] {
  font-weight: 650;
  font-size: 12px;
  color: var(--fg);
}
[${AUTOMATION_ROUTE_PREAPPROVAL_ATTR}] {
  font-weight: 650;
  font-size: 12px;
  color: var(--accent);
}
/* Held and in-doubt are the two the owner has to act on, so they carry the
   same colour as a tripped rule rather than the calm approved one. */
[${AUTOMATION_ROUTE_PREAPPROVAL_ATTR}][data-attention="yes"] {
  color: var(--danger);
}
[${AUTOMATION_ROUTE_STATE_ATTR}][data-armed="tripped"],
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-error {
  color: var(--danger);
}
[${AUTOMATION_ROUTE_STATE_ATTR}][data-armed="waiting"] {
  color: var(--accent);
  font-weight: 650;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-error {
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions {
  display: flex;
  gap: 6px;
  align-items: center;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions [${ACTION_ATTR}^="delete:"] {
  color: var(--fg-muted);
  border-color: transparent;
  background: transparent;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions [${ACTION_ATTR}^="delete:"]:hover {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 7%, transparent);
}
@media (max-width: 560px) {
  [${AUTOMATION_ROUTE_ROW_ATTR}] {
    grid-template-columns: minmax(0, 1fr);
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions {
    flex-wrap: wrap;
    justify-content: flex-start;
  }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions a {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-title a:hover,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions a:hover {
  background: var(--accent-weak);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-title a:focus-visible,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-row-actions a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail :where(*) {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail {
  --wc-control-h: 44px;
  display: grid;
  gap: 16px;
  font-size: 14px;
  line-height: 1.5;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail > [data-recued-automation-back] {
  justify-self: start;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-detail-header, .automation-detail-section, .automation-detail > details) {
  padding: clamp(14px, 2vw, 22px);
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 10px);
  background: var(--surface);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-identity {
  flex: 1 1 180px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-kind {
  margin: 0 0 4px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-header .automation-section-title {
  margin: 0;
  font-size: 20px;
  line-height: 1.35;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-header .automation-section-title a {
  font-size: inherit;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-state {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 4px 0 4px 12px;
  border-left: 3px solid var(--border);
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-state > span {
  color: var(--muted);
  font-size: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-state[data-armed="on"],
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-state[data-armed="waiting"] {
  border-left-color: var(--accent);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-state[data-armed="tripped"] {
  border-left-color: var(--danger);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-grid {
  display: grid;
  gap: 16px;
  align-items: start;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-section > h3 {
  margin: 0 0 14px;
  font-size: 15px;
  line-height: 1.4;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-section > :last-child {
  margin-bottom: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  min-width: 0;
  max-width: 100%;
  gap: 12px 16px;
  margin: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts dt {
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts code {
  display: block;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface-subtle);
  font-size: 12px;
  line-height: 1.6;
  white-space: normal;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-note {
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts + :is([data-edit-recurring-timing], [data-edit-working-day-schedule], .automation-detail-note) {
  margin-block: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time label {
  display: grid;
  gap: 8px;
  max-width: 28rem;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time :is(input, select) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time [hidden] { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 16px;
  max-width: 760px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields > :is(fieldset, p) { grid-column: 1 / -1; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields > p { margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields fieldset {
  min-width: 0;
  margin: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields fieldset > div {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 4px 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields .prompt-schedule-check {
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-repeat-fields .prompt-schedule-check input { width: auto; margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time .prompt-schedule-preview {
  max-width: 760px;
  margin-block: 16px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface-subtle);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time .prompt-schedule-preview :is(h3, p) { margin: 0; font-size: 13px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-time .prompt-schedule-preview ol { margin: 8px 0; padding: 0; list-style: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .scheduled-local-writes pre {
  max-width: 100%;
  max-height: 24rem;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form],
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-kind {
  display: grid;
  gap: 18px;
  width: 100%;
  max-width: 760px;
  min-width: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] { margin-top: 24px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] h3 { font-size: 17px; letter-spacing: -.02em; margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] p { font-size: 13px; color: var(--fg-muted); line-height: 1.6; margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] [role="alert"]:empty { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] [role="alert"]:not(:empty) { color: var(--danger); }
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] label {
  display: grid;
  gap: 7px;
  font-size: 12px;
  font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] :is(input, textarea),
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-schedule-kind] {
  font: inherit;
  font-size: 14px;
  font-weight: 400;
  color: inherit;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 42px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-alarm-form] textarea { min-height: 100px; resize: vertical; line-height: 1.6; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-kind { gap: 7px; max-width: 360px; font-size: 12px; font-weight: 600; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-alarm-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is([data-alarm-create-slot], [data-prompt-create-slot], .automation-alarm-notice) {
  width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail :is(button, a) {
  min-width: 44px;
  min-height: 44px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail .automation-button {
  padding: 8px 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail .automation-row-actions {
  flex-wrap: wrap;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-remove {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-inline-start: auto;
  padding-inline-start: 16px;
  border-inline-start: 1px solid var(--border);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-remove:empty { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail .automation-rows {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail .automation-rows > li {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface-subtle);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail > details > summary {
  display: list-item;
  min-height: 44px;
  padding: 10px 0;
  font-weight: 600;
  cursor: pointer;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail :is(button, summary):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (min-width: 800px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-remove {
    flex-basis: 100%;
    margin-inline-start: 0;
    padding: 12px 0 0;
    border-inline-start: 0;
    border-top: 1px solid var(--border);
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts dd {
    margin-bottom: 12px;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail-facts dd:last-child {
    margin-bottom: 0;
  }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-button {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  padding: 6px 10px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-button--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-button:disabled,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-button[aria-disabled="true"] {
  cursor: not-allowed;
  opacity: .65;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] a {
  box-sizing: border-box;
  min-width: 36px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
  font-size: 12px;
  text-decoration: none;
  border-radius: 5px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] a:hover {
  background: var(--accent-weak);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
/* D-410 ruling 22, step 3c — "Waiting on others": a filter's shape beside the filters, a link's colour (it goes to
   Approvals). The page's own link rule would square it. */
[${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-chip--link {
  border-radius: 999px;
  min-height: 32px;
  padding: 5px 10px;
  font-size: 13px;
  gap: 4px;
}
[${AUTOMATION_ROUTE_ERROR_ATTR}],
[${AUTOMATION_ROUTE_ADD_ERROR_ATTR}],
[${AUTOMATION_ROUTE_EMPTY_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_ERROR_ATTR}],
[${AUTOMATION_ROUTE_ADD_ERROR_ATTR}] {
  border-left: 2px solid var(--danger);
  padding-left: 8px;
  color: var(--danger);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-load-error {
  display: flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-load-error > span {
  flex: 1 1 180px;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-load-error > button {
  flex: 0 0 auto;
}
[${AUTOMATION_ROUTE_EMPTY_ATTR}] {
  color: var(--muted);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-lock-banner {
  margin: 12px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  font-size: 13px;
  line-height: 1.45;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-lock-banner strong {
  color: var(--danger);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav {
  display: flex;
  min-width: 0;
  max-width: 100%;
  gap: 4px;
  margin: 12px 0 0;
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-compact-header > .automation-header {
  align-items: center;
  margin: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-compact-header > .automation-subnav {
  margin-block: 8px 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedules-toolbar,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedules-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedules-toolbar {
  justify-content: space-between;
  min-height: var(--wc-control-h, 40px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedules-title { min-width: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedules-title h2 { margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-count {
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) {
  display: grid;
  align-items: stretch;
  grid-template-columns: minmax(0, 1fr) minmax(0, 8rem);
  gap: 4px 8px;
  margin: 8px 0 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) > .ref-picker {
  grid-area: 2 / 1;
  min-width: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) :is(.ref-picker-input, .automation-filter-select) {
  min-height: var(--wc-control-h, 40px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) > .automation-filter-label { grid-area: 1 / 1; }
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) > .automation-filter-field {
  grid-area: 1 / 2 / span 2;
  display: grid;
  grid-template-rows: subgrid;
  min-width: 0;
  gap: inherit;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-schedule-filter, .automation-workflow-filter) .automation-filter-select {
  min-width: 0;
  inline-size: 100%;
  border-radius: var(--wc-radius, 9px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-workflow-filter {
  grid-template-columns: minmax(0, 1fr) minmax(0, 10.5rem);
  width: min(100%, 38rem);
  margin: 0;
}
@media (max-width: 340px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-workflow-filter { grid-template-columns: minmax(0, 1fr); }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-workflow-filter > .automation-filter-field {
    grid-area: 3 / 1; grid-template-rows: auto auto;
  }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-title {
  display: grid;
  grid-template-columns: minmax(0,1fr) auto;
  align-items: center;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-rule[${AUTOMATION_ROUTE_ROW_ATTR}^="schedule:"] { opacity: 1; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-title strong { font-size: 16px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-title a { font-weight: 500; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-title a:only-child { font-size: 14px; font-weight: 650; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-actions { justify-content: flex-start; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-detail .automation-button[hidden] { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-controls .automation-resume-time { font-weight: 600; margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-resume-time + .automation-detail-facts {
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: 10px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-switches { align-items: center; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel > .automation-row-actions { display: contents; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel > :is(section, p) { flex-basis: 100%; min-width: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel > section {
  padding: 0;
  border: none;
  max-width: 100%;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel > section > h4 { margin: 0 0 8px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel > section > label { display: grid; min-width: 0; gap: 4px; margin-bottom: 8px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-pause-panel input { box-sizing: border-box; max-width: 100%; min-width: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-switches:has([data-reviewing-pause]) > button { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-row-meta { margin-top: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-schedule-next {
  color: var(--fg);
  font-weight: 600;
  flex-basis: 100%;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row [${ACTION_ATTR}="detail:schedule"] {
  color: var(--accent);
  background: var(--accent-weak);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading .automation-detail-identity { flex: 1 1 8rem; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading .automation-detail-state {
  font-size: 12px;
  width: fit-content;
  margin-top: 4px;
  padding: 0 0 0 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-controls {
  display: grid;
  gap: 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-controls .automation-row-actions { justify-content: flex-start; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-controls .automation-row-error { margin: 0; }
@media (max-width: 560px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-compact-header .automation-title { font-size: 24px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading { align-items: center; gap: 8px; justify-content: flex-start; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading .automation-detail-identity { flex-basis: 100%; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading .automation-section-title { text-wrap: balance; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row .automation-button { padding-inline: 8px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-row { padding-block: 6px; gap: 4px; }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav-tab {
  box-sizing: border-box;
  flex: 0 0 auto;
  min-height: 36px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 8px 12px;
  cursor: pointer;
  font-size: 13px;
  color: var(--fg-muted);
  white-space: nowrap;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav-tab[data-active='true'] {
  color: var(--fg);
  font-weight: 600;
  border-bottom-color: var(--accent, var(--fg));
}
/* Keep keyboard focus inside the scrolling row instead of clipping the
   shell's outer button shadow. */
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav .automation-subnav-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
  box-shadow: none;
}
/* A finger's height on a phone. ⛔ 36px. */
@media (max-width: 640px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav-tab { min-height: 44px; }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-subnav-count {
  font-size: 11px;
  color: var(--fg-muted);
  font-variant-numeric: tabular-nums;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll {
  box-sizing: border-box;
  display: flex;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
  padding: 4px 8px;
  border-left: 2px solid var(--border);
  font-size: 12px;
  color: var(--fg-muted);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll > span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll > span:not(.automation-poll-state) {
  flex: 1 1 180px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll > .automation-row-error {
  flex-basis: 100%;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll > button {
  flex: 0 0 auto;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll[data-armed='tripped'] {
  border-left-color: var(--danger);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll-state {
  font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-poll-state[data-armed='tripped'] {
  color: var(--danger);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-button--small {
  font-size: 11px;
  padding: 1px 8px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-section-actions {
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
  margin: 4px 0 16px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header {
  display: grid; grid-template-columns: minmax(0, 1fr) 4rem max-content; align-items: center; gap: 6px 12px;
  margin-bottom: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-title {
  grid-area: 1 / 1; font-size: clamp(22px, 2.2vw, 28px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-subnav { grid-area: 2 / 1 / 3 / 3; margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-lock-banner {
  grid-column: 1 / -1; margin: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-actions,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-actions {
  display: flex; gap: 6px; align-items: center; justify-content: end;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-actions { grid-area: 1 / 2 / 2 / 4; flex-wrap: wrap; }
[${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-overview-actions, .automation-overview-row-actions) .automation-button {
  box-sizing: border-box; min-height: var(--wc-control-h, 40px); border-radius: var(--wc-radius, 9px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-overview-history {
  grid-area: 2 / 3; gap: 5px; padding-inline: 4px; font-weight: 600; white-space: nowrap;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-toolbar {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-toolbar :is(.automation-chips, .automation-chips-row) { margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-filter {
  display: flex; align-items: center; flex: 1 1 14rem; gap: 8px; min-width: 0; max-width: 22rem;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-filter > .ref-picker { flex: 1; min-width: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-filter .ref-picker-input { min-height: var(--wc-control-h, 40px); }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTOMATION_OVERVIEW_MENU_ATTR}] { position: relative; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTOMATION_OVERVIEW_MENU_ATTR}] > summary {
  display: flex; align-items: center; justify-content: center; gap: 6px; list-style: none; font-weight: 600;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTOMATION_OVERVIEW_MENU_ATTR}] > summary::-webkit-details-marker { display: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTOMATION_OVERVIEW_MENU_ATTR}] > summary:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-actions summary::after {
  content: ''; border: solid currentColor; border-width: 0 1px 1px 0; width: 5px; height: 5px;
  transform: translateY(-1px) rotate(45deg);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-actions summary {
  min-width: var(--wc-control-h, 40px); font-size: 17px; line-height: 1;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-menu-items {
  box-sizing: border-box; position: absolute; inset-block-start: calc(100% + 4px); inset-inline-end: 0;
  z-index: 8; display: grid; gap: 2px; min-width: 10.5rem; width: max-content; max-width: calc(100vw - 32px);
  padding: 5px; border: 1px solid var(--border); border-radius: var(--wc-radius, 9px); background: var(--surface);
  box-shadow: var(--wc-shadow-panel, 0 10px 24px #0002);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-automation-menu-above] > .automation-menu-items {
  inset-block: auto calc(100% + 4px);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-menu-items > :is(a, button) {
  display: flex; align-items: center; justify-content: start; padding: 6px 9px; border-color: transparent;
  border-radius: 5px; background: transparent; text-align: start; color: var(--fg);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-menu-items > :is(a, button):hover { background: var(--surface-subtle, var(--accent-weak)); }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-menu-items > .automation-button--danger { color: var(--danger); }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-creation { display: grid; gap: 8px; margin-bottom: 12px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-creation > .automation-section-actions { display: contents; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-create-heading {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-recipe > .automation-list > .automation-overview-rule,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-dish-rows > .automation-overview-rule {
  grid-template-columns: minmax(0, 1fr) auto; padding: 8px 0; border-width: 1px 0 0; align-items: center;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-rule .automation-row-detail,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-rule .automation-row-meta { margin-top: 3px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-title [${AUTOMATION_ROUTE_STATE_ATTR}] {
  padding: 0 7px; border: 1px solid var(--border); border-radius: 999px; font-size: 11px; font-weight: 500;
}
@media (min-width: 1000px) and (hover: hover) and (pointer: fine) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header { grid-template-columns: auto minmax(0, 1fr) auto auto; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-actions { grid-area: 1 / 4; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-overview-history { grid-area: 1 / 3; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-subnav { grid-area: 1 / 2; justify-self: start; }
}
@media (max-width: 680px), (pointer: coarse) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] :is(.automation-overview-actions, .automation-overview-row-actions) .automation-button,
  [${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-overview-history,
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-filter .ref-picker-input,
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-toolbar a.automation-chip--link { min-height: 44px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-subnav-tab { min-width: 44px; min-height: 44px; padding-inline: 4px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-actions summary { min-width: 44px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-filter { flex-basis: 100%; max-width: none; }
}
@media (max-width: 620px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-actions:has(> .automation-flow-link) {
    display: grid; grid-template-columns: auto auto;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-row-actions > .automation-flow-link {
    grid-column: 1 / -1; justify-content: center;
  }
}
@media (max-width: 380px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header { column-gap: 6px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-toolbar .automation-chip { min-width: 44px; padding-inline: 6px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-overview-history > [aria-hidden] { display: none; }
}
@media (max-width: 340px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header { grid-template-columns: minmax(0, 1fr) auto; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-title { grid-column: 1 / -1; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-actions { grid-area: 2 / 2; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] a.automation-overview-history { grid-area: 2 / 1; justify-self: start; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-overview-header .automation-subnav { grid-area: 3 / 1 / 4 / -1; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-dish-line,
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-recipe > .automation-list > .automation-overview-rule,
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-dish-rows > .automation-overview-rule { grid-template-columns: minmax(0, 1fr); }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-surface {
  box-sizing: border-box;
  grid-column: 1 / -1;
  order: 1;
  width: 100%;
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-heading { margin: 0 0 6px; font-size: 17px; font-weight: 650; letter-spacing: -.02em; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-description { margin: 0 0 20px; font-size: 13px; color: var(--fg-muted); line-height: 1.6; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-surface [data-prompt-schedules] { margin-top: 24px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-surface .prompt-schedule-toolbar { margin-bottom: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-rule-workspace {
  --automation-pane-height: clamp(16rem, calc(100dvh - var(--wc-header-height, 64px) - var(--wc-connection-banner-h, 0px) - 14rem), 48rem);
  display: grid;
  grid-template-columns: minmax(16rem, 36%) minmax(0, 1fr);
  align-items: start;
  gap: var(--wc-space-lg, 24px);
}
.automation-rule-workspace > * { min-width: 0; }
.automation-rule-workspace > [${AUTOMATION_ROUTE_SECTION_ATTR}] {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
}
.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-section-title {
  display: flex;
  align-items: center;
  min-height: var(--wc-control-h, 40px);
  margin: 0;
}
.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-section-actions { margin: 0; }
.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > :not(.automation-section-title, .automation-section-actions),
.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-section-actions:has(.automation-create-surface, .automation-load-error) {
  grid-column: 1 / -1;
}
.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-list {
  max-height: calc(var(--automation-pane-height) - var(--wc-control-h, 40px) - 8px);
  overflow: auto;
  scrollbar-width: thin;
  padding: 3px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-rule-workspace[${AUTO_RUN_WORKSPACE_ATTR}] {
  --automation-pane-height: clamp(16rem, calc(100dvh - var(--wc-header-height, 64px) - var(--wc-connection-banner-h, 0px) - 7rem), 48rem);
}
[${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto auto minmax(0, 1fr);
  align-items: stretch;
  max-block-size: var(--automation-pane-height);
}
[${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-list { max-height: none; }
[${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}]:has(> .automation-load-error) {
  grid-template-rows: auto auto auto minmax(0, 1fr);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTO_RUN_WORKSPACE_ATTR}] .automation-schedule-filter { margin: 0; }
[${AUTO_RUN_WORKSPACE_ATTR}] .automation-rule-select .automation-rule-summary {
  white-space: normal;
  font-weight: 600;
  color: var(--fg);
}
[${AUTO_RUN_WORKSPACE_ATTR}] .automation-rule-select .automation-rule-index-heading strong {
  white-space: normal;
  overflow-wrap: anywhere;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .timer-row .dish-open { gap: 6px; padding: 12px; }
.timer-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 9px; font-size: 13px; font-weight: 600; }
.timer-parent-note { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 16px; background: var(--accent-weak); border-radius: var(--wc-radius, 9px); }
.timer-parent-note > span { flex: 1 1 12rem; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail .automation-detail-facts dd:first-of-type { font-weight: 600; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail:not(.automation-rule-inspector) {
  max-width: 52rem;
  gap: 10px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail .automation-detail-header { align-items: center; gap: 8px 12px; }
@media (max-width: 560px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail .automation-detail-identity { flex-basis: 100%; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail .automation-section-title { text-wrap: balance; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-timer-detail .automation-detail-state { display: flex; align-items: baseline; gap: 6px; padding-block: 0; }
}
.automation-rule-workspace .automation-rule-index { display: block; padding: 0; opacity: 1; }
.automation-rule-workspace .automation-rule-select {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  display: grid;
  gap: 4px;
  padding: 9px 11px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: var(--fg);
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.automation-rule-workspace .automation-rule-select:hover { background: var(--surface-subtle); }
.automation-rule-workspace .automation-rule-select[aria-current="true"] {
  background: var(--accent-weak);
  box-shadow: inset 3px 0 var(--accent);
}
.automation-rule-workspace .automation-rule-select:focus-visible { outline-offset: -2px; }
[${SCHEDULE_WORKSPACE_ATTR}] .automation-rule-select { gap: 3px; padding-block: 8px; line-height: 1.35; }
[${SCHEDULE_WORKSPACE_ATTR}] .automation-rule-select .automation-rule-summary {
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--fg);
  font-weight: 600;
}
[${SCHEDULE_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-schedule-filter { margin: 0; }
[${SCHEDULE_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-list {
  max-height: calc(var(--automation-pane-height) - 7rem);
}
[${SCHEDULE_WORKSPACE_ATTR}] .automation-rule-inspector > .automation-schedule-time {
  padding: 12px 16px;
}
.automation-rule-workspace .automation-rule-index-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: baseline;
}
.automation-rule-workspace .automation-rule-index-heading strong,
.automation-rule-workspace .automation-rule-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.automation-rule-workspace .automation-rule-summary,
.automation-rule-workspace .automation-rule-index-meta { font-size: 12px; color: var(--muted); }
.automation-rule-workspace .automation-rule-index-meta { display: flex; flex-wrap: wrap; gap: 3px 8px; }
.automation-rule-workspace .automation-rule-index-error {
  margin: 0;
  padding: 2px 11px 8px;
  font-size: 12px;
  color: var(--danger);
  overflow-wrap: anywhere;
}
.automation-rule-workspace .automation-rule-inspector,
.automation-rule-workspace .automation-rule-inspector-empty,
.automation-rule-workspace .automation-prompt-create {
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 10px);
  background: var(--surface);
}
.automation-rule-workspace .automation-rule-inspector-empty { margin: 0; padding: 16px; color: var(--muted); }
.automation-rule-workspace .automation-rule-inspector {
  grid-auto-rows: max-content;
  max-height: var(--automation-pane-height);
  overflow: auto;
  scrollbar-width: thin;
  gap: 0;
}
.automation-rule-workspace .automation-rule-inspector > :is(header, section, details, p) {
  padding: 12px 16px;
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid var(--border);
}
.automation-rule-workspace .automation-rule-inspector > :last-child { border-bottom: 0; }
.automation-rule-workspace .automation-rule-inspector header {
  position: sticky;
  top: 0;
  z-index: 1;
  align-items: center;
  gap: 8px 16px;
}
.automation-rule-workspace .automation-rule-inspector .automation-detail-section > h3 { margin-bottom: 6px; }
.automation-rule-workspace .automation-rule-inspector .automation-detail-facts { grid-template-columns: minmax(5rem, max-content) minmax(0, 1fr); }
.automation-rule-workspace .automation-rule-inspector > [data-recued-automation-back] { margin: 12px 16px; }
.automation-rule-workspace .automation-rule-inspector > p { margin: 0; overflow-wrap: anywhere; }
.automation-rule-inspector > .automation-detail-grid { gap: 0; align-items: stretch; border-bottom: 1px solid var(--border); }
.automation-rule-inspector > .automation-detail-grid > section { padding: 12px 16px; border: 0; border-radius: 0; }
.automation-rule-inspector > .automation-detail-grid > section + section { border-inline-start: 1px solid var(--border); }
.automation-prompt-create {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  max-block-size: var(--automation-pane-height);
  overflow: hidden;
}
.automation-prompt-create :is([data-prompt-schedules], [data-prompt-schedules] > section, .prompt-schedule-content) {
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  min-block-size: 0;
  min-inline-size: 0;
}
.automation-prompt-create [data-prompt-schedules] > section {
  grid-template-rows: auto minmax(0, 1fr);
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-toolbar {
  margin: 0;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
}
.automation-prompt-create [data-prompt-schedules] form {
  min-block-size: 0;
  max-inline-size: none;
  grid-template: minmax(0, 1fr) auto / minmax(0, 1fr);
  gap: 0;
  margin: 0;
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-fields {
  display: grid;
  align-content: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scroll-padding: 12px;
  padding: 14px 16px;
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-timing-review,
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-timing-fields {
  display: grid;
  align-content: start;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  min-inline-size: 0;
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-timing-review {
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  column-gap: 16px;
}
.automation-prompt-create .prompt-schedule-timing-fields {
  grid-area: 1 / 1;
}
.automation-prompt-create .prompt-schedule-timing-fields > label:has(input:is([type="datetime-local"], [role="combobox"])) {
  grid-column: 1 / -1;
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-preview {
  grid-area: 1 / 2;
  position: sticky;
  align-self: start;
  top: 0;
}
.automation-prompt-create .prompt-schedule-timing-review > :not(.prompt-schedule-timing-fields, .prompt-schedule-preview) {
  grid-column: 1 / -1;
}
.automation-prompt-create [data-prompt-schedules] .prompt-schedule-footer {
  display: grid;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border);
}
.automation-prompt-create [data-prompt-schedule-actions] {
  justify-content: flex-end;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-recued-automation-section-panel] > [data-prompt-schedules] { margin-top: 32px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-alarm-notice { box-sizing: border-box; grid-column: 1/-1; order: 2; margin: 0; padding: 14px 18px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); font-size: 13px; line-height: 1.6; }
@media (max-width: 680px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] { padding: 20px 16px 32px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-header { flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-create-surface { padding: 18px 16px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter > .ref-picker { min-width: 0; }
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-add-picker {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 360px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-filter-select {
  font-size: 12px;
  color: var(--fg);
  background: none;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 2px 6px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px 12px;
  margin-block: 8px 12px;
}
.automation-trigger-filter :is(.ref-picker, .automation-filter-field) { min-width: 0; }
.automation-trigger-filter :is(.ref-picker-input, .automation-filter-select) {
  min-height: var(--wc-control-h, 40px);
  min-width: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter .automation-filter-select {
  border-radius: var(--wc-radius, 9px);
  width: 9rem;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row {
  grid-template-columns: minmax(0, 1fr);
  opacity: 1;
  padding: 12px;
}
.automation-trigger-row .automation-row-title {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}
.automation-trigger-row .automation-row-title strong { font-size: 16px; font-weight: 650; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row .automation-row-title a {
  font-size: 13px;
  font-weight: 500;
}
:is(.automation-trigger-row, [${TRIGGER_WORKSPACE_ATTR}]) [${AUTOMATION_ROUTE_STATE_ATTR}][data-armed="on"] {
  color: var(--accent);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-rule-recipe {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 10px;
  min-width: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.automation-rule-recipe a { max-width: 100%; }
:is([${TRIGGER_WORKSPACE_ATTR}], [${SCHEDULE_WORKSPACE_ATTR}]) .automation-rule-select :is(.automation-rule-index-heading strong, .automation-rule-summary, .automation-rule-index-meta) {
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.4;
}
:is([${TRIGGER_WORKSPACE_ATTR}], [${SCHEDULE_WORKSPACE_ATTR}]) .automation-rule-index-meta > * { min-width: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row .automation-row-detail {
  color: var(--fg);
  font-size: 13px;
  margin: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row .automation-row-actions {
  flex-wrap: wrap;
  justify-content: flex-start;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row [${ACTION_ATTR}="detail:event_trigger"] {
  color: var(--accent);
  background: var(--accent-weak);
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading {
  gap: 8px;
  align-items: center;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading .automation-detail-identity { flex: 1 1 12rem; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading .automation-section-title {
  width: fit-content;
  outline-offset: 1px;
  margin-bottom: 4px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading .automation-section-title a {
  display: flex;
  width: fit-content;
  font-size: 14px;
  font-weight: 500;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading .automation-detail-state {
  display: block;
  font-size: 13px;
  padding: 0 0 0 8px;
}
.automation-trigger-controls p { margin: 6px 0; }
.automation-trigger-controls > p:first-of-type::first-letter,
.automation-trigger-row .automation-row-detail > span::first-letter { text-transform: uppercase; }
:is([${AUTOMATION_ROUTE_SECTION_ATTR}="event_trigger"], [${AUTOMATION_ROUTE_SECTION_ATTR}="schedule"]) > .automation-load-error { margin-bottom: 12px; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-controls .automation-row-actions {
  margin-top: 8px;
  justify-content: flex-start;
}
.automation-trigger-help, [data-trigger-matching-rules] {
  font-size: 13px;
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.automation-trigger-help p { max-width: 62ch; color: var(--muted); }
:is(.automation-trigger-help, [data-trigger-matching-rules]) summary {
  cursor: pointer;
  color: var(--accent);
  font-weight: 600;
  line-height: var(--wc-control-h, 40px);
}
@media (max-width: 760px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter {
    grid-template-columns: minmax(0, 1.1fr) repeat(2, minmax(0, 1fr));
    align-items: stretch;
    gap: 4px 8px;
  }
  .automation-trigger-filter > .ref-picker { grid-area: 2 / 1; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter .automation-filter-field {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
    gap: inherit;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter .automation-filter-select { width: 100%; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row { padding-block: 6px 10px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-heading .automation-detail-identity { flex-basis: 10rem; }
}
@media (max-width: 375px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-filter { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .automation-trigger-filter > .ref-picker { grid-area: 1 / 1 / 2 / -1; }
  .automation-trigger-filter > .automation-filter-label { display: none; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-row .automation-button { padding-inline: 8px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading .automation-button { padding-inline: 7px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-schedule-heading { padding-inline: 10px; }
}
@media (max-height: 540px) {
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail:not(.automation-rule-inspector):has(.automation-trigger-heading, .automation-schedule-heading) {
    gap: 8px;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-detail:not(.automation-rule-inspector) > :is(.automation-trigger-heading, .automation-trigger-controls, .automation-schedule-heading, .automation-schedule-controls) {
    padding-block: 8px;
  }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-controls > h3 { margin-bottom: 4px; }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-trigger-controls .automation-row-actions { margin-top: 6px; }
}
`;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });

const e = (value: unknown): string => escapeHtml(String(value));

const messageForError = (err: unknown): string =>
  humanizeRpcError(err);

const formatDateTime = (ts: number | null | undefined): string => {
  if (ts === null || ts === undefined) return 'never';
  return formatClientDateTime(ts, { invalidText: String(ts) });
};

/** A one-shot's cron expression is only a storage compatibility detail. The
 * owner scheduled one instant, so render that intent instead of presenting it
 * as a recurring cron rule. Returns trusted markup with every value escaped. */
const scheduleCadence = (schedule: ServerSchedule): string => {
  if (schedule.mode === 'one_shot') return `Once — ${e(formatDateTime(schedule.run_at))}`;
  const cadence = e(describeCron(schedule.cron_expression));
  return readMonthlyWorkingDay(schedule.cron_expression.trim().split(/\s+/))
    ? cadence : `${cadence} <code>${e(schedule.cron_expression)}</code>`;
};

const formatInterval = (ms: number): string => {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${(ms / 3_600_000).toFixed(ms % 3_600_000 === 0 ? 0 : 1)}h`;
};

const recipeHref = (recipe_id: string): string =>
  serializeShellRoute('recipes', recipe_id);

/** R21 sub-nav labels, in render order (treemap §4: Auto-run first). */
const SECTION_LABEL: Record<AutomationSectionToken, string> = {
  all: 'Overview',
  'coming-up': 'Coming up',
  done: 'Done',
  'auto-run': 'Auto-run',
  triggers: 'Triggers',
  schedules: 'Schedules',
  dishes: 'Dishes',
  workflows: 'Workflows',
  goals: 'Goals',
};

/** D-266 adds `'waiting'`: armed, not paused, and holding for an answer
 *  about a run it missed.
 *
 *  ⛔ IT NEEDED ITS OWN STATE RATHER THAN A STATUS STRING. Such a
 *  schedule has `enabled: true`, so it rendered "On" — indistinguishable
 *  from one running fine, in a list where the whole question is WHICH
 *  row wants you. The card says something is waiting; only the row says
 *  which. `matchesStatus` compares against this union, so the filter
 *  picks it up with one added option. */
type ArmedState = 'on' | 'off' | 'tripped' | 'waiting';

/** D-261 — the list-row pre-approval marker.
 *
 *  ⛔ WHY IT EXISTS: an armed rule and an ordinary one rendered IDENTICALLY in
 *  the list. The only way to learn that a schedule's next run was already
 *  approved was to open its Details, one rule at a time — so the owner could
 *  not answer "what will run tonight without asking me?" from this page at all,
 *  which is the question the page is for.
 *
 *  ⚠ THE STATUS IS PART OF THE MARKER, NOT DECORATION. `describeAutomation`
 *  returns `preapproval` whenever the rule is managed and an execution row
 *  exists — including non-usable ones — so a terminal or stuck execution
 *  reaches here too. `held` is the one that matters most: a reviewed run that
 *  paused on an UNCOVERED call is waiting for an answer the owner does not know
 *  is owed, which is exactly the state a list marker should surface. */
const preapprovalBadge = (status: PreapprovalExecutionStatus): string => {
  const [label, attention]: [string, boolean] = status === 'held'
    ? ['Already said yes · still needs you', true]
    : status === 'in_doubt'
      ? ['Pre-approved · unconfirmed', true]
      : status === 'running'
        ? ['Pre-approved · running', false]
        : status === 'prepared' || status === 'active'
          ? ['Pre-approved', false]
          // succeeded / partial / failed / cancelled / expired / invalidated —
          // the approval is spent or gone; say so rather than implying it still
          // covers the next run.
          : [`Pre-approval ${status.replaceAll('_', ' ')}`, false];
  return `<span ${AUTOMATION_ROUTE_PREAPPROVAL_ATTR} data-status="${e(status)}"`
    + `${attention ? ' data-attention="yes"' : ''}>${e(label)}</span>`;
};

const renderRow = (args: {
  section: AutomationSectionKind;
  rule_id: string;
  title: string;
  titleHref?: string;
  triggerTarget?: RuleTarget & { subject: string };
  scheduleTarget?: RuleTarget & { cadence: string };
  mutationError?: string;
  armed: ArmedState;
  stateLabel: string;
  detail: string;
  meta: string[];
  scheduleNextRun?: string;
  error?: string | null;
  /** Omit BOTH toggle fields to render a toggle-less row (push-source
   *  rows: their enablement lives at their own config boundary, not
   *  here). */
  toggleTo?: boolean;
  toggleLabel?: string;
  canDelete: boolean;
  /** Renders a "Run now" action (`run:<section>`). Watch rows offer it
   *  while the poll loop is armed. */
  canRunNow?: boolean;
  /** R21 — renders a "Details" action (`detail:<section>`) opening the
   *  rule's `#automation/<section>/<id>` view. Rule rows only (poll
   *  loops are infra — no detail). */
  canDetail?: boolean;
  /** R21 — extra pre-built HTML after the meta/error lines (the trigger
   *  rows' inline backing-poll status). Caller-escaped. */
  extra?: string;
  overviewLabel?: string;
  busy: boolean;
  busyVerb: string | undefined;
  confirmingDelete: boolean;
  /** D-261 — the armed approval on this rule, if any. Present ⇒ the next run
   *  needs no answer from the owner. Absent ⇒ the rule asks as it always did. */
  preapproval?: { execution_status: PreapprovalExecutionStatus } | undefined;
}): string => {
  const metaSpans = args.meta.map((m) => `<span>${e(m)}</span>`).join('');
  const recipe = args.titleHref
    ? `<a href="${e(args.titleHref)}">${e(args.title)}</a>`
    : e(args.title);
  const target = args.triggerTarget;
  const busyAttrs = (verb: string): string =>
    args.busy
      ? ` aria-disabled="true"${args.busyVerb === verb ? ' aria-busy="true"' : ''}`
      : '';
  const scheduleLabel = args.scheduleTarget?.label;
  const subject = target?.subject ?? (args.scheduleTarget?.label
    ? `${args.title} · ${args.scheduleTarget.label} · ${args.scheduleTarget.cadence}` : `${args.title} (${args.rule_id})`);
  const actionName = (label: string): string => e(`${label} ${subject}`);
  const toggleLabel = args.busy && args.busyVerb === 'toggle'
    ? args.toggleLabel === 'Re-arm'
      ? 'Re-arming…'
      : args.toggleTo
        ? 'Resuming…'
        : 'Pausing…'
    : args.toggleLabel;
  const runLabel = args.busyVerb === 'run' ? 'Running…' : 'Run now';
  const confirmDeleteLabel = args.busyVerb === 'delete-confirm'
    ? 'Removing…'
    : 'Confirm remove';
  const status = `<span ${AUTOMATION_ROUTE_STATE_ATTR} data-armed="${args.armed}">${e(args.stateLabel)}</span>`;
  const controls = `
        ${args.toggleLabel !== undefined
          ? `<button type="button" class="automation-button"
          aria-label="${actionName(toggleLabel ?? args.toggleLabel)}"
          ${ACTION_ATTR}="toggle:${e(args.section)}:${args.toggleTo ? 'on' : 'off'}"
          ${ROW_ID_ATTR}="${e(args.rule_id)}"${busyAttrs('toggle')}>${e(toggleLabel ?? args.toggleLabel)}</button>`
          : ''}
        ${args.canRunNow
          ? `<button type="button" class="automation-button"
              aria-label="${actionName(runLabel)}"
              ${ACTION_ATTR}="run:${e(args.section)}"
              ${ROW_ID_ATTR}="${e(args.rule_id)}"${busyAttrs('run')}>${runLabel}</button>`
          : ''}
        ${args.canDelete
          ? args.confirmingDelete
            ? `<button type="button" class="automation-button automation-button--danger"
                aria-label="${actionName(confirmDeleteLabel)}"
                ${ACTION_ATTR}="delete-confirm:${e(args.section)}"
                ${ROW_ID_ATTR}="${e(args.rule_id)}"${busyAttrs('delete-confirm')}>${confirmDeleteLabel}</button>
              <button type="button" class="automation-button"
                aria-label="${actionName('Cancel')}"
                ${ACTION_ATTR}="delete-cancel:${e(args.section)}"
                ${ROW_ID_ATTR}="${e(args.rule_id)}"${busyAttrs('delete-cancel')}>Cancel</button>`
            : `<button type="button" class="automation-button automation-button--danger"
                aria-label="${actionName('Remove')}"
                ${ACTION_ATTR}="delete:${e(args.section)}"
                ${ROW_ID_ATTR}="${e(args.rule_id)}">Remove</button>`
          : ''}`.trim();
  const flowSection = args.section === 'schedule' ? 'schedules' : args.section === 'event_trigger' ? 'triggers'
    : args.section === 'auto_run' ? 'auto-run' : 'dishes';
  const flow = args.canDetail
    ? `<a class="automation-button automation-flow-link" href="${e(flowHref(flowSection, args.rule_id))}"
          aria-label="${actionName('View flow')}">View flow</a>` : '';
  const inspect = args.canDetail
    ? `<button type="button" class="automation-button"
        aria-label="${actionName('Details')}"
        ${ACTION_ATTR}="detail:${e(args.section)}"
        ${ROW_ID_ATTR}="${e(args.rule_id)}">Details</button>`
    : '';
  const details = target || args.scheduleNextRun ? inspect + flow : flow + inspect;
  return `
    <li ${AUTOMATION_ROUTE_ROW_ATTR}="${e(`${args.section}:${args.rule_id}`)}" data-armed="${args.armed}"
      ${args.overviewLabel ? 'class="automation-overview-rule"'
        : target ? 'class="automation-trigger-row"'
        : args.scheduleNextRun !== undefined ? 'class="automation-schedule-row"' : ''}>
      <div>
        ${args.overviewLabel
          ? `<p class="automation-overview-row-title"><strong>${e(args.overviewLabel)}</strong> ${status}</p>`
          : target ? `<p class="automation-row-title">
              <span class="automation-rule-recipe"><strong>${e(target.label)}</strong>${recipe}</span>${status}</p>`
          : args.scheduleTarget ? `<p class="automation-row-title">
              <span class="automation-rule-recipe">${scheduleLabel ? `<strong>${e(scheduleLabel)}</strong>` : ''}${recipe}</span>${status}</p>`
          : `<p class="automation-row-title">${recipe}</p>`}
        ${args.scheduleNextRun === undefined ? `<div class="automation-row-detail">${args.detail}</div>` : ''}
        <div class="automation-row-meta">
          ${args.scheduleNextRun !== undefined
            ? `<span class="automation-schedule-next">${e(args.scheduleNextRun)}</span>${metaSpans}<span>${args.detail}</span>`
            : args.overviewLabel || target ? '' : status}
          ${target?.dishOff ? '<strong>Dish is off</strong>' : ''}
          ${args.preapproval ? preapprovalBadge(args.preapproval.execution_status) : ''}
          ${args.scheduleNextRun === undefined ? metaSpans : ''}
        </div>
        ${args.error ? `<div class="automation-row-meta"><span class="automation-row-error">${e(args.error)}</span></div>` : ''}
        ${args.mutationError === undefined ? '' : `<p class="automation-row-error" ${AUTOMATION_ROUTE_ERROR_ATTR}="${args.section}:mutation" role="alert">${e(args.mutationError)}</p>`}
        ${target ? '' : args.extra ?? ''}
      </div>
      ${args.overviewLabel
        ? `<div class="automation-overview-row-actions">${details}${renderOverviewMenu(
            `rule:${args.section}:${args.rule_id}`, `Actions for ${subject}`, controls, 'row',
          )}</div>`
        : `<div class="automation-row-actions">${args.scheduleNextRun === undefined && !target ? controls + details : details + controls}</div>`}
      ${target ? args.extra ?? '' : ''}
    </li>
  `;
};

const renderSection = (args: {
  section: AutomationSectionKind;
  retryToken: AutomationSectionToken;
  retryable: boolean;
  title: string;
  hint?: string;
  rows: string[];
  loading: boolean;
  error: string | undefined;
  /** Failed mutation in this section — rendered ABOVE the (still
   *  valid) list instead of replacing it. */
  mutationError: string | undefined;
  emptyText: string;
  /** R21 — pre-built section-action HTML (the Add affordance). */
  actions?: string;
  filters?: string;
  toolbar?: string;
  relatedRows?: string[];
  footer?: string;
  emptyAction?: string;
}): string => {
  let body: string;
  if (args.error !== undefined) {
    const retrying = args.loading;
    const retry = args.retryable
      ? `<button type="button" class="automation-button"
          ${AUTOMATION_ROUTE_RETRY_ATTR}="${args.retryToken}"
          ${retrying ? 'aria-disabled="true" aria-busy="true"' : ''}>
          ${retrying ? 'Retrying…' : 'Retry'}
        </button>`
      : '';
    body = `<div class="automation-load-error"
      ${AUTOMATION_ROUTE_ERROR_ATTR}="${args.section}"
      role="${retrying ? 'status' : 'alert'}">
      <span>${e(args.error)}</span>${retry}
    </div>`;
  } else if (args.loading && args.rows.length === 0 && !args.relatedRows?.length) {
    body = `<p ${AUTOMATION_ROUTE_EMPTY_ATTR}="${args.section}">Loading...</p>`;
  } else {
    const empty = `<p ${AUTOMATION_ROUTE_EMPTY_ATTR}="${args.section}">${e(args.emptyText)}${args.emptyAction ?? ''}</p>`;
    const related = args.relatedRows?.length
      ? `<li class="automation-section-hint"><h3>Other checks for changes</h3></li>${args.relatedRows.join('')}` : '';
    body = !args.rows.length && !related ? empty
      : `<ul class="automation-list" role="list">${args.rows.length ? args.rows.join('') : `<li>${empty}</li>`}${related}</ul>`;
  }
  const mutationLine = args.mutationError !== undefined
    ? `<p ${AUTOMATION_ROUTE_ERROR_ATTR}="${args.section}:mutation" role="alert">${e(args.mutationError)}</p>`
    : '';
  const title = `<h2 class="automation-section-title"${args.hint === undefined ? ' tabindex="-1"' : ''}>${e(args.title)}</h2>`;
  const count = args.error === undefined && (!args.loading || args.rows.length > 0)
    ? `<span class="automation-schedule-count">${args.rows.length}</span>` : '';
  return `
    <section ${AUTOMATION_ROUTE_SECTION_ATTR}="${args.section}">
      ${args.toolbar === undefined ? title : `
        <header class="automation-schedules-toolbar">
          <div class="automation-schedules-title">${title}${count}</div>
          ${args.toolbar ? `<div class="automation-row-actions">${args.toolbar}</div>` : ''}
        </header>`}
      ${args.hint === undefined ? '' : `<p class="automation-section-hint">${e(args.hint)}</p>`}
      ${args.actions ?? ''}
      ${args.filters ?? ''}
      ${mutationLine}
      ${body}
      ${args.footer ?? ''}
    </section>
  `;
};

const targetWithAction = (ev: Event): HTMLElement | null => {
  const target = ev.target as (Element & {
    closest?: (selector: string) => Element | null;
  }) | null;
  return target?.closest?.(`[${ACTION_ATTR}]`) as HTMLElement | null;
};

/** D-410 ruling 22, step 3b — who let a run's held actions through, under its History row; nothing when no decision
 *  was kept (most runs hold nothing), or from a server before step 3b. */
const runDecisionLine = (run: DishRunRow): string => {
  const words = run.decisions !== undefined ? runDecisionWords(run.decisions) : undefined;
  return words === undefined ? ''
    : `<div class="automation-row-meta" ${DISH_RUN_DECISIONS_ATTR}="${e(run.run_id)}"><span>${e(words)}</span></div>`;
};

export const bootstrapAutomationRoute = (
  opts: BootstrapAutomationRouteOptions,
): AutomationRoute => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapAutomationRoute: no document available - pass `opts.document` for non-browser environments',
    );
  }
  const view = doc.defaultView;
  const desktopMedia = view?.matchMedia?.(AUTOMATION_DESKTOP_MEDIA);
  const listMemory = opts.promptListMemory?.value;
  const promptReturn = !opts.initialPromptId && listMemory && listMemory.returnHash === view?.location.hash ? listMemory : undefined;
  const navigationOwner = opts.schedulesListCaller ?? opts.root;
  const historyOwner = automationHistoryOwner(navigationOwner);
  const doneVisit = doneVisits.get(navigationOwner);
  const doneReturn = doneVisit && opts.initialSection === 'done' && !opts.initialDetailId
    && view?.location.hash === doneVisit.listHash && view.history.state?.recuedAutomationDoneList === doneVisit.key
    ? doneVisit : undefined;
  const doneReviewReturn = doneVisit && opts.initialSection === 'workflows' && opts.initialDetailId
    && view?.location.hash === doneVisit.destinationHash && view.history.state?.recuedAutomationDoneReview === doneVisit.key
    ? doneVisit : undefined;
  const workflowListVisit = workflowListVisits.get(navigationOwner);
  const ownedWorkflowListVisit = workflowListVisit && view?.history.state?.recuedAutomationWorkflowList === workflowListVisit.key
    ? workflowListVisit : undefined;
  const workflowListReturn = view?.location.hash === ownedWorkflowListVisit?.listHash ? ownedWorkflowListVisit : undefined;
  let pendingWorkflowListReturn = workflowListReturn;
  let openingWorkflowFromList: WorkflowListVisit | undefined;
  const historyReturn: AutomationRuleReturn | undefined = view?.history?.state?.recuedAutomationRuleReturn;
  const ruleReturn = !opts.initialPromptId && !opts.initialPromptDraft && !promptReturn
    && historyReturn?.owner === historyOwner
    && (opts.initialDetailId ? historyReturn.detailHash : historyReturn.listHash) === view?.location.hash
    ? historyReturn
    : undefined;
  let ruleReturnFocus = opts.initialDetailId ? undefined : ruleReturn?.focus;
  let routeInteractions = 0;
  const recordRouteInteraction = () => { routeInteractions++; };
  opts.root.addEventListener('pointerdown', recordRouteInteraction, true);
  opts.root.addEventListener('keydown', recordRouteInteraction, true);

  if (doc.head.querySelector(`style[${AUTOMATION_ROUTE_STYLES_MARKER}]`) === null) {
    const style = doc.createElement('style');
    style.setAttribute(AUTOMATION_ROUTE_STYLES_MARKER, '');
    style.textContent = [
      AUTOMATION_ROUTE_STYLES,
      RefPicker.REF_PICKER_STYLES,
      BY_RECIPE_STYLES,
      DISH_PAGE_STYLES,
      TRIGGER_PREAPPROVAL_PANEL_STYLES,
      AI_AUTOMATION_LOG_STYLES,
      AI_AUTOMATION_WHAT_STYLES,
      AI_AUTOMATION_LEARNED_STYLES,
      AI_AUTOMATION_SETTINGS_STYLES,
      DONE_VIEW_STYLES,
      STALLED_VIEW_STYLES,
      WORKFLOW_VIEW_STYLES,
      ARRIVAL_OFFERS_STYLES,
      ASK_CARD_STYLES,
      GOALS_STYLES,
    ].join('\n');
    doc.head.appendChild(style);
  }

  const attention = createCaseAttention(doc, opts.attention, () => render());
  const privateChecks = opts.attention && createPrivateChecks(doc, opts.attention.call, 'automation', opts.attention.beginWork);
  // D-348 §8 slice 2 — path 1's offers: what the owner did the same way three times, to do automatically (A5).
  const expectedFiles = opts.attention && createExpectedFilePanel(doc, opts.attention.call, 'automation', opts.attention.beginWork);
  const arrivalOffers = opts.attention && createArrivalOffers(doc, opts.attention.call, 'automation');
  /** D-419 — what was painted around a goal's page last. */
  let goalSurround = '';
  /** The goal's page (or the form) at this address; the Overview has the list of them. */
  const goalAtAddress = (): string | null => (activeSection === GOALS_SECTION ? detailId : null);
  const goals = opts.goals && createGoals(doc, {
    ...opts.goals,
    ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
    open: (goal_id) => {
      activeSection = goal_id === null ? 'all' : GOALS_SECTION;
      detailId = goal_id;
      detailReturnSection = goal_id === null ? null : 'all';
      syncHash('replace');
      render();
      restoreListScroll(opts.root, { top: 0, left: 0 });
      if (goal_id === null) navTabFor('all')?.focus?.({ preventScroll: true });
    },
    startsOf: (dish_id) => {
      if (loading || startsUnavailable()) return undefined;
      const rows = linkedStarts(dish_id);
      return [
        ...rows.schedules.map(({ schedule_id }) => ({ kind: 'schedule' as const, schedule_id })),
        ...rows.triggers.map(({ trigger_id }) => ({ kind: 'event_trigger' as const, trigger_id })),
        ...(rows.timer !== undefined ? [{ kind: 'auto_run' as const, dish_id }] : []),
      ];
    },
    recipeName: (recipe_id) => recipeNames.get(recipe_id),
    mayFocus: () => {
      const active = doc.activeElement;
      return routeInteractions === 0 && (active === null || active === doc.body || active === opts.root);
    },
  });
  const routeRoot = doc.createElement('div');
  routeRoot.setAttribute(AUTOMATION_ROUTE_HOST_ATTR, '');
  opts.root.appendChild(routeRoot);

  let scheduleCreateKind: 'alarm' | 'prompt' | 'recipe' | null = null;
  let lastAlarm: import('@recued/contracts').ReminderCreateResult | undefined;
  let keptAlarm = false;
  const closeScheduleCreate = (result?: import('@recued/contracts').ReminderCreateResult, keptId?: string) => {
    const ownsFocus = doc.activeElement === doc.body || alarmHost.contains?.(doc.activeElement) || promptHost.contains?.(doc.activeElement);
    if (result) lastAlarm = result;
    keptAlarm = Boolean(keptId);
    addPickerFor = null; scheduleCreateKind = null; render();
    if (ownsFocus) addFocusTarget('schedules')?.focus();
  };
  const alarmHost = doc.createElement('div');
  const alarmForm = opts.rehearsalCall ? mountAlarmScheduleForm({ host: alarmHost,
    recovery: opts.reminderRecovery,
    create: args => opts.rehearsalCall!('reminder.create', args), onClose: closeScheduleCreate,
    ...(opts.serverTimeZone ? { timeZone: opts.serverTimeZone } : {}) }) : undefined;
  const promptHost = doc.createElement('div');
  let promptState: PromptSchedulesPanelState = { rows: [], loaded: false, error: '' };
  let comingUpSelections = new Map<string, PromptSchedule>();
  let comingUpOpening: string | undefined, comingUpError = '';
  let clampedAgendaTop: number | undefined;
  let renderPromptOverview = (): void => {};
  const promptPanel = opts.rehearsalCall ? mountPromptSchedulesPanel({ host: promptHost, call: opts.rehearsalCall as PromptScheduleClient,
    ...(opts.initialPromptId ? { historyOwner: navigationOwner,
      detailBack: opts.promptSearchReturnHash ? 'Back to search'
        : listMemory?.activeSection === 'coming-up' && listMemory.destinationHash === view?.location.hash ? 'Back to Coming up' : 'Back to schedules',
      selection: { id: opts.initialPromptId, ...(opts.initialPromptSelection?.id === opts.initialPromptId ? { identity: opts.initialPromptSelection.identity } : {}) } } : {}),
    canFocusSelection: () => routeInteractions === 0 && (doc.activeElement === doc.body || doc.activeElement === doc.documentElement || opts.root.contains?.(doc.activeElement) === true),
    initialQuery: promptReturn?.query,
    openSchedule: row => openSavedPrompt(row),
    hideCreate: true, recovery: opts.promptRecovery, onCreateClosed: keptId => {
      closeScheduleCreate();
      if (keptId) routeRoot.querySelector<HTMLElement>(`[data-prompt-focus="draft-resume:${keptId}"]`)?.focus();
    },
    onStateChange: state => { promptState = state; renderPromptOverview(); },
    // D-341 slice B3 — each scheduled prompt's own standing pre-approvals, on its card.
    triggerPreapprovals: {
      choices: (args) => opts.rehearsalCall!('collection.contract.triggerPreapprovalChoices', args),
      grant: (args) => opts.rehearsalCall!('collection.contract.grantTriggerPreapproval', args),
      revoke: (args) => opts.rehearsalCall!('collection.contract.revokeTriggerPreapproval', args),
    },
    ...(opts.subscribe ? { subscribe: opts.subscribe } : {}) }) : undefined;
  promptPanel?.setSession();

  let schedules: ReadonlyArray<ServerSchedule> = [];
  let mailboxSyncAvailable = false;
  let workingDaySchedulesAvailable = false;
  let timingEditAvailable = false;
  let workingDayCalendars: import('@recued/contracts').WorkingDayCalendar[] | undefined;
  // D-266 — the missed-run card. Null until read (or when the host has
  // not wired the caller); the report itself is recomputed server-side,
  // so this is a cache of a read and never a source of truth.
  let missedRuns: ServerMissedRunReport | null = null;
  let missedRunsBusy = false;
  let missedRunsError: string | null = null;
  let triggers: ReadonlyArray<EventTrigger> = [];
  let targets = ruleTargets([], []);
  let scheduleTargets = ruleTargets([], []);
  /** D-315 §5.1 — a trigger on facts read from mail is said in words, which
   *  name the template it is narrowed to and the owner's kinds of email.
   *  Read with the triggers whenever one of them is on facts. Unknown (null)
   *  until read, or when the read failed: a narrowing then reads "read by one
   *  template", never "a template that was deleted". */
  let mailFactTemplates: readonly RunModal.RunModalMailFactTemplate[] | null = null;
  let mailFactTypes: readonly MailFactTypeSpec[] = [];
  let mailFactNamesSeq = 0;
  let watches: ReadonlyArray<WatchStatusEntry> = [];
  let autoRun: ReadonlyArray<AutoRunStatusEntry> = [];
  /** D-319 — an auto-run row is one dish's timer; a recipe nobody switched on
   *  is one row with no dish, keyed by the recipe. */
  const autoRunId = (a: AutoRunStatusEntry): string => a.dish_id ?? a.recipe_id;
  // D-215 slice 3 — the dish aggregate + its last-outcome map. `lastRuns`
  // is keyed by dish_id and a dish that has NEVER run is simply absent
  // (never present-with-nulls), so "unknown" and "never run" stay the
  // same rendering rather than becoming a false failure.
  let dishes: ReadonlyArray<DishListRow> = [];
  let dishLastRuns: Readonly<Record<string, DishLastRun>> = {};
  /** D-319 §5.4 — the one list's filter (On / Off / Needs you / Failing), or
   *  none; the recipes being switched on; and the section a rule's Details
   *  were opened from, which Back returns to. */
  let chipFilter: AutomationChip | null = promptReturn
    ? promptReturn.chipFilter
    : ruleReturn?.chipFilter ?? null;
  let switchOnBusy = new Set<string>();
  /** D-410 slice 4a — where an AI automation's AI may run: not read yet (`null`), being read, read, or unreadable. */
  let aiModels: ReadonlyArray<AiAutomationModelChoice> | 'reading' | 'unavailable' | null = null;
  /** D-410 slice 4a — the one AI automation panel open (switch over or switch back; slice 10, part 4: Switch Auto on
   *  or Turn off Auto), by its dish. */
  let aiOpen: { readonly dish_id: string; readonly open: AiAutomationOpen } | null = null;
  /** Each switch-back warning's read (and each Auto review's), so a late answer for a panel closed or reopened meanwhile
   *  is dropped. */
  let aiOpenSeq = 0;
  /** D-410 part 5b, step 4 — a CRM picked for a dish's leads and not saved, until the owner says whether it emails new
   *  leads; and a discount limit typed that is not one, as typed. One of each, by its dish. */
  let aiLeadCrmPick: { readonly dish_id: string; readonly create: string; readonly emails: boolean | null } | null = null;
  /** D-410 part 5c, step 4a — an app picked for a Booking automation's bookings, not yet saved; and what each app can
   *  book, read once per dish and app while the page is open. */
  let aiBookingPick: { readonly dish_id: string; readonly app: BookingFreeTimeReader } | null = null;
  let aiInterviewPick: { readonly dish_id: string; readonly app: BookingFreeTimeReader } | null = null;
  const aiBookingTypes = new Map<string, 'reading' | AiAutomationBookingTypes>();
  const ensureBookingTypes = (dish_id: string, app: BookingFreeTimeReader): void => {
    const key = `${dish_id}\n${app}`;
    if (opts.aiAutomationBookingTypesCaller === undefined || aiBookingTypes.has(key)) return;
    aiBookingTypes.set(key, 'reading');
    void opts.aiAutomationBookingTypesCaller({ automation_id: dish_id, app }).then((types) => {
      aiBookingTypes.set(key, types);
    }, () => {
      aiBookingTypes.set(key, { app, unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS.unreadable(BOOKING_APP_NAMES[app]) });
    }).finally(() => render());
  };
  /** D-410 slice 12b, its fourth part — the mailboxes each automation's invoice reminders may go from, read once per dish
   *  for each read of the page's triggers (which every write reads again): the mailboxes it reads follow its triggers. */
  const aiReminderMailboxes = new Map<string, 'reading' | 'unavailable' | AiAutomationReminderMailboxes>();
  const ensureReminderMailboxes = (dish_id: string): void => {
    if (opts.aiAutomationReminderMailboxesCaller === undefined || aiReminderMailboxes.has(dish_id)) return;
    aiReminderMailboxes.set(dish_id, 'reading');
    void opts.aiAutomationReminderMailboxesCaller({ automation_id: dish_id }).then((read) => {
      if (aiReminderMailboxes.get(dish_id) === 'reading') aiReminderMailboxes.set(dish_id, read);
    }, () => {
      if (aiReminderMailboxes.get(dish_id) === 'reading') aiReminderMailboxes.set(dish_id, 'unavailable');
    }).finally(() => { if (!disposed) render(); });
  };
  let aiDiscountTyped: { readonly dish_id: string; readonly typed: string } | null = null;
  /** D-410 part 5e, step 1 — each automation's prices block, by dish: its form, what is typed, what is under way; and
   *  the owner's recipes a price may come from, read again as a form opens. */
  const aiPrice = new Map<string, AiAutomationPriceView>();
  let aiPriceRecipes: AiAutomationPriceView['recipes'];
  /** …and the button to take the focus once it is drawn: Change (or Choose), as the form closes or the recipe goes. */
  let aiButtonFocusRequest: { readonly action: string; readonly dish_id: string; readonly held: number } | null = null;
  /** …and a control of the block to move the owner to once it is drawn: where its leads go, after its question's Save or
   *  Cancel, whose buttons go with the question. */
  let aiFocusRequest: AiControl | null = null;
  /** The list being drawn: what the discount limit's box dispatches meanwhile is the drawing's, never the owner's. */
  let drawing = false;
  /** A press under way, anywhere: a discount limit it takes the owner from is sent once it is over (`afterPress`), as
   *  the page drawn again under the pointer would lose its click. A context menu ends it: no click follows one, and
   *  Chrome on a Mac opens it on the press, whose end the page then never hears. */
  let pressing = false;
  let holdingGroupButton = false;
  let groupRedrawPending = false;
  let afterPress: (() => void) | null = null;
  /** The discount limit left while its dish was being written, by dish: sent once that is done. */
  const aiDiscountAfterWrite = new Map<string, string>();
  let detailReturnSection: AutomationSectionToken | null =
    opts.initialDetailId ? ruleReturn?.section ?? (opts.initialSection === GOALS_SECTION ? 'all' : null) : null;
  /** False until a `dishes.list` caller has actually answered — an absent
   *  caller must not render as "no dishes yet". */
  let dishesWired = false;
  /** D-215 slice 4b — the dish row currently showing its rename input, or
   *  null. Kept as state (not DOM) because the section repaints wholesale
   *  on every broadcast; an in-DOM-only edit box would vanish mid-type. */
  let renamingDishId: string | null = null;
  let renameDraft = '';
  let renameError = '';
  let dishDecision: DishDecision | null = null;
  let reviewDialog: HTMLDialogElement | null = null;
  /** D-215 slice 5 — the open dish detail's history and read lifecycle.
   *  Every result is keyed both by dish and request identity: closing and
   *  reopening the SAME dish must not let an older request win. */
  /** D-410 ruling 22, step 3c — Done's pages, newest first, and the colleagues' waits the overview counts. */
  let done: DoneViewState = { pages: doneReturn?.pages ?? [], loading: false, error: doneReturn?.error ?? null };
  const expandedDoneWorkflows = new Set(doneReturn?.expanded);
  let pendingDoneReview: DoneVisit | undefined;
  let doneRequest = 0;
  let waitingOnOthers: number | null = null;
  /** D-410 ruling 23, step 23c — Needs you's stalled workflows, as last read. */
  let stalled: StalledViewState = { workflows: [], quiet_after_hours: 24, closing: new Set(), savingQuiet: false, error: null };
  let stalledRequest = 0;
  /** D-410 ruling 23, step 23e — the workflow whose page is open, as last read, and the records' open workflows. */
  let workflowPage: { workflow_id: string; state: WorkflowPageState } | null = null;
  let workflowRequest = 0;
  let workflowList: WorkflowListState = { workflows: null, error: null };
  let workflowListRequest = 0;
  /** D-410 ruling 23, step 23e — a dish's workflow choice on its way, or the error its save left. */
  let dishEntry: { dish_id: string; saving: boolean; error: string | null } | null = null;
  /** A page opened at its address takes the focus once it is read. */
  let focusWorkflowOnLoad = opts.initialSection === 'workflows' && (opts.initialDetailId ?? '') !== '';
  let dishHistory: { dish_id: string; runs: DishRunRow[] } | null = null;
  let dishHistoryError: { dish_id: string; message: string } | null = null;
  let dishHistoryRequest: { dish_id: string; seq: number } | null = null;
  let dishHistoryRequestSeq = 0;
  let pendingDishHistoryRetryFocus: string | null = null;
  // R21 — the visible section. A section deep-link seeds it; a legacy
  // recipe deep-link leaves it on the default and the post-load one-shot
  // below repoints it at the first section with rows for that recipe.
  let activeSection: AutomationSectionToken = promptReturn?.activeSection ?? opts.initialSection ?? 'all';
  /** R21 detail — the open rule id within `activeSection`, or null (list). */
  let detailId: string | null =
    opts.initialSection !== undefined && opts.initialDetailId !== undefined
    && opts.initialDetailId.length > 0
      ? opts.initialDetailId
      : null;
  const openedWorkflowFromDone = (): boolean => doneReviewReturn !== undefined && activeSection === 'workflows'
    && view?.location.hash === doneReviewReturn.destinationHash;
  const openedWorkflowFromList = (): boolean => ownedWorkflowListVisit !== undefined && activeSection === 'workflows'
    && view?.location.hash === ownedWorkflowListVisit.destinationHash;
  const showsOverview = (): boolean => activeSection === 'all' && detailId === null && !opts.initialPromptId;
  const showsCreateSection = (section: AutomationCreateSectionToken): boolean =>
    activeSection === section || (showsOverview() && section !== 'dishes');
  const openOverviewMenu = (): HTMLDetailsElement | null | undefined =>
    routeRoot.querySelector?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}][open]`);
  const placeOverviewMenu = (): void => {
    const menu = openOverviewMenu();
    const items = menu?.querySelector<HTMLElement>('.automation-menu-items');
    if (!menu || !items || !view) return;
    const anchor = menu.getBoundingClientRect();
    const clip = opts.root.getBoundingClientRect();
    const below = Math.min(view.innerHeight, clip.bottom) - anchor.bottom;
    const above = anchor.top - Math.max(0, clip.top);
    menu.toggleAttribute('data-automation-menu-above', below < items.offsetHeight + 4 && above > below);
  };
  const onOverviewMenuToggle = (event: Event): void => {
    if ((event.target as Element | null)?.hasAttribute?.(AUTOMATION_OVERVIEW_MENU_ATTR)) placeOverviewMenu();
  };
  const addFocusTarget = (section: AutomationCreateSectionToken): HTMLElement | null | undefined =>
    routeRoot.querySelector?.<HTMLElement>(showsOverview()
      ? `[${AUTOMATION_OVERVIEW_MENU_ATTR}="add"] > summary`
      : `[${AUTOMATION_ROUTE_ADD_ATTR}="${section}"]`);
  // A detail opened from a desktop workspace owns that list's history entry.
  // Direct links and details opened from Overview keep the full rule page.
  let workspaceVisit = detailId !== null && ruleReturn?.workspacePosition ? ruleReturn : undefined;
  let workspaceCanGoBack = workspaceVisit !== undefined;
  let workspaceCloseRequested = false;
  let initialWorkspacePosition = workspaceVisit?.workspacePosition;
  const openTriggerMatches = new Set<string>();
  const workspaceSection = (): RuleWorkspaceSection | null => {
    if (opts.initialPromptId || opts.initialPromptDraft) return null;
    return activeSection === 'dishes' || activeSection === 'auto-run' || activeSection === 'triggers' || activeSection === 'schedules'
      ? activeSection : null;
  };
  /** The workflow of the rule that fills the page: links to Logs there open its runs. */
  const openRuleRecipeId = (): string | undefined => detailId === null || showRuleWorkspace() ? undefined
    : (activeSection === 'dishes' ? dishes.find(row => row.dish_id === detailId)
      : activeSection === 'auto-run' ? autoRun.find(row => autoRunId(row) === detailId)
      : activeSection === 'triggers' ? triggers.find(row => row.trigger_id === detailId)
      : activeSection === 'schedules' ? schedules.find(row => row.schedule_id === detailId) : undefined)?.recipe_id;
  const showRuleWorkspace = (): boolean =>
    workspaceSection() !== null && desktopMedia?.matches === true
    && (detailId === null || workspaceVisit !== undefined);
  const showDesktopPromptCreate = (): boolean =>
    activeSection === 'schedules' && detailId === null && showRuleWorkspace()
    && addPickerFor === 'schedules' && scheduleCreateKind === 'prompt';
  const promptCreatePane = () => routeRoot.querySelector?.<HTMLElement>('.automation-prompt-create');
  const promptCreateFields = () => promptCreatePane()?.querySelector?.<HTMLElement>('.prompt-schedule-fields');
  const workspaceListElement = () => routeRoot.querySelector?.<HTMLElement>(
    `.automation-rule-workspace [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-list`,
  );
  const workspaceInspectorElement = () => routeRoot.querySelector?.<HTMLElement>(
    `.automation-rule-workspace .automation-rule-inspector`,
  );
  const captureWorkspacePosition = (): AutomationWorkspacePosition => {
    const index = workspaceListElement();
    return { page: readListScroll(opts.root), rows: index ? readListScroll(index) : undefined };
  };
  const restoreWorkspacePosition = (position: AutomationWorkspacePosition): void => {
    const index = workspaceListElement();
    if (index) restoreListScroll(index, position.rows);
    restoreListScroll(opts.root, position.page);
  };
  let agendaDayTimer: number | undefined;
  const clearAgendaDayTimer = (): void => {
    if (agendaDayTimer !== undefined) view?.clearTimeout?.(agendaDayTimer);
    agendaDayTimer = undefined;
  };
  const scheduleAgendaDayRefresh = (now: number | undefined): void => {
    if (now === undefined) {
      clearAgendaDayTimer();
      return;
    }
    if (agendaDayTimer !== undefined) return;
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    agendaDayTimer = view?.setTimeout?.(() => {
      agendaDayTimer = undefined;
      if (!disposed && activeSection === 'coming-up') render();
    }, midnight.getTime() - now);
  };
  const automationAddress = (
    section: AutomationSectionToken,
    detail: string | null,
  ) => hierarchicalAddress(
    'automation',
    hierarchicalLevel(`section:${section}`, section),
    ...(detail === null
      ? []
      : [hierarchicalLevel(`detail:${section}:${detail}`, detail)]),
  );
  const automationHistory = createHierarchicalHistory({
    initial: automationAddress(activeSection, detailId),
    history: () => doc.defaultView?.history
      ?? (globalThis as { history?: History }).history,
    onCommit: (address) => opts.onHashSync?.(address.hash),
  });
  // R21.1 — vault lock state. `null` = unknown (caller absent / not yet
  // read). Drives the "automation paused — vault locked" banner.
  let vaultState: 'uninitialized' | 'locked' | 'unlocked' | null = null;
  let recipeNames = new Map<string, string>();
  // `#automation/<recipe-id>` deep-link focus, now also driven by the
  // recipe-filter combobox. Null = the full cross-pack view; a recipe id
  // narrows the recipe-bound sections and hides the global push-source
  // section. The deep-link seeds it; the picker mutates it in-memory.
  const listReturn = doneReturn ?? workflowListReturn;
  let recipeFilter: string | null = listReturn ? listReturn.recipe
    : ruleReturn ? ruleReturn.recipeFilter
      : opts.initialRecipeFilter || null;
  let workflowStatusFilter = workflowListReturn?.status ?? 'all';
  let recipePicker: RefPicker.RefPickerHandle | null = null;
  // One-shot guard: resolve a deep-link filter's label (id→name) into the
  // picker exactly once, the first time recipe names load. Re-syncing on
  // every background re-list would clobber an in-progress typed query.
  let recipeFilterLabelSynced = false;
  let errors: AutomationLoadErrors = {};
  // Failed pause/resume/remove actions — separate from load errors so
  // the post-mutation re-list can't wash a failure away (codex MEDIUM
  // fold). Cleared per section on the next successful mutation there.
  let mutationErrors: AutomationLoadErrors = {};
  const autoRunMutationErrors = new Map<string, string>();
  const savedTimers = new Map<string, { title: string; enabled: boolean }>();
  const triggerMutationErrors = new Map<string, string>();
  const scheduleMutationErrors = new Map<string, string>();
  let loading = true;
  // An explicit load Retry owns focus through the busy repaint. Success
  // advances to the selected section tab; failure returns to Retry. Moving
  // elsewhere while the read is in flight cancels that ownership.
  let pendingRetryFocus: AutomationSectionToken | null = null;
  const rehearsalPanels = new Map<string, { host: HTMLDetailsElement; panel: ReturnType<typeof mountAutomationRehearsalPanel> | null }>();
  let tracePanel: { id: string; host: HTMLDetailsElement; panel: ReturnType<typeof mountAutomationTracePanel> | null } | null = null;
  let dealPausesPanel: { id: string; host: HTMLDetailsElement; panel?: ReturnType<typeof mountAutomationDealPausesPanel> } | undefined;
  const localWritePanels = new Map<string, { host: HTMLDetailsElement; panel: ReturnType<typeof mountScheduledLocalWritesPanel> | null }>();
  let aiCallsPanel: { id: string; host: HTMLElement; panel: ReturnType<typeof mountScheduleAiCallsPanel> } | null = null;
  /** D-410 slice 4b — the open dish's AI automation log. Made when its page opens (which starts its read), placed by each
   *  repaint, and gone once the page shows another. */
  let aiLogPanel: AiAutomationLogPanel | null = null;
  /** D-410 slice 4b — the open dish's What it does: made when its page opens, placed by each repaint, read again when
   *  its dish's settings or triggers change, and gone once the page shows another. `said`: the dish and its triggers as
   *  last read. */
  let aiWhatPanel: { panel: AiAutomationWhatPanel; said: string } | null = null;
  /** D-410 slice 7, part 3 — the open dish's learned rules: made when its page opens, as its log is, placed by each
   *  repaint, and gone once the page shows another. */
  let aiLearnedPanel: AiAutomationLearnedPanel | null = null;
  /** D-410 slice 9 (ruling 27) — the open dish's own settings: made when its page shows a dish that keeps an AI
   *  automation's settings, told of each change to them, and gone once the page shows another. */
  let aiSettingsPanel: AiAutomationSettingsPanel | null = null;
  /** A link to its settings moves the owner to them once they show, unless they have moved first. */
  let pendingAiSettingsFocus = opts.initialDetailPart === 'settings' && opts.initialSection === 'dishes'
    && opts.initialDetailId !== undefined && opts.initialDetailId.length > 0;
  /** A link to the log moves the owner to it once it shows, unless they have moved first. */
  let pendingAiLogFocus = opts.initialDetailPart === 'log' && opts.initialSection === 'dishes'
    && opts.initialDetailId !== undefined && opts.initialDetailId.length > 0;
  /** D-410 slice 10 — a digest's link: the log first made for its dish shows what the digest counted. */
  let pendingAiLogCounted = pendingAiLogFocus ? opts.initialLogCounted : undefined;
  /** D-348 §8 slice 2 — an armed offer's link opens the trigger's rehearsal once it shows, unless the owner moved first. */
  let pendingRehearsalOpen = opts.initialDetailPart === 'rehearsal' && opts.initialSection === 'triggers'
    && opts.initialDetailId !== undefined && opts.initialDetailId.length > 0;
  // D-341 slice B2b — what a schedule or an event trigger may make its recipe do without asking.
  const preapprovalPanels = new Map<string, { host: HTMLDetailsElement; panel: TriggerPreapprovalPanelMount | null }>();
  // Hidden on a server from before pre-approvals, asked once for the route.
  let preapprovalSupport: TriggerPreapprovalSupport | null = null;
  let mailboxSyncEditor: ReturnType<typeof openScheduleMailboxSyncEditor> | null = null;
  let closureCalendarsDialog: ReturnType<typeof openClosureCalendarsDialog> | null = null;
  let timeEditor: { id: string; host: HTMLElement; panel: ScheduleTimeForm } | null = null;
  let scheduleSkipPanel: { id: string; host: HTMLElement; panel: ReturnType<typeof mountScheduleSkipControls> } | null = null;
  let schedulePausePanel: { id: string; host: HTMLElement; panel: ReturnType<typeof mountSchedulePauseControls> } | null = null;
  let schedulePauseTimer: ReturnType<typeof setTimeout> | undefined;
  const watchSchedulePauseDeadline = (): void => {
    clearTimeout(schedulePauseTimer);
    const now = (opts.now ?? Date.now)();
    let next = Infinity;
    for (const schedule of schedules) {
      const until = schedule.timed_pause?.pending?.until_at;
      if (until !== undefined && until > now) next = Math.min(next, until);
    }
    if (!Number.isFinite(next)) return;
    schedulePauseTimer = setTimeout(() => {
      if (disposed) return;
      if ((opts.now ?? Date.now)() < next) watchSchedulePauseDeadline();
      else void loadAll();
    }, Math.min(next - now + 5, 2_147_000_000));
  };
  let disposed = false;
  const dishGroups = opts.dishGroups ? createDishGroupsDialog(
    doc, opts.dishGroups,
    () => { if (!disposed) void loadAll(); },
    () => routeRoot.querySelector<HTMLButtonElement>('[data-automation-dish-groups]')?.focus(),
  ) : null;
  let loadSeq = 0;
  let scheduleReadEpoch = 0;
  /** Rule ids with an in-flight mutation — their actions remain focusable but
   *  are guarded by the delegated busy check. */
  const busy = new Set<string>();
  /** The exact mutation owning a busy row. This drives visible progress and
   *  distinguishes the initiator from sibling controls that are merely locked. */
  const busyActions = new Map<string, AutomationActionFocus>();
  let deleteConfirmation: AutomationDeleteConfirmation | null = null;
  let revokeConfirmation: { section: AutomationSectionKind; rule_id: string } | null = null;
  /** ⛔ NULL MEANS "NOT ANSWERED", NOT "NOTHING SUPPORTED". The gate below is
   *  monotone: an unknown capability set leaves the offer where the presence of
   *  `lifecycle_revision` already put it, so a transient rpc failure cannot
   *  silently withdraw a feature the server does support. */
  let preapprovalCapabilities: PreapprovalCapabilities | null = null;
  // Carry a focused row mutation's semantic identity through its busy repaint
  // and the authoritative re-list (for example Pause → Pausing… → Resume).
  let pendingActionFocus: AutomationActionFocus | null = null;
  // Delete has no same-row successor: fall through to a neighboring row's
  // safe Details action after a successful authoritative re-list.
  let pendingActionFallbackFocus: AutomationActionFocus | null = null;

  const busyVerbFor = (
    section: AutomationSectionKind,
    rule_id: string,
  ): string | undefined => {
    const action = busyActions.get(rule_id);
    return action?.section === section ? action.verb : undefined;
  };

  const mutationBusyAttrs = (
    section: AutomationSectionKind,
    rule_id: string,
    verb: string,
  ): string =>
    busy.has(rule_id)
      ? ` aria-disabled="true"${busyVerbFor(section, rule_id) === verb
        ? ' aria-busy="true"'
        : ''}`
      : '';

  const mutationToggleLabel = (
    section: AutomationSectionKind,
    rule_id: string,
    label: string,
    toggleTo: boolean,
  ): string => {
    if (busyVerbFor(section, rule_id) !== 'toggle') return label;
    if (label === 'Re-arm') return 'Re-arming…';
    return (busyActions.get(rule_id)?.enabled ?? toggleTo) ? 'Resuming…' : 'Pausing…';
  };

  const confirmingDeleteFor = (
    section: AutomationSectionKind,
    rule_id: string,
  ): boolean =>
    deleteConfirmation?.section === section
    && deleteConfirmation.rule_id === rule_id;

  /** D-261 §6.2 — may this server pre-approve THIS kind of activation?
   *
   *  ⛔ THE SPEC'S OWN CONTRACT, AND IT WAS NEVER CONSULTED: "Capability presence
   *  is conditional on the persistent repository, origin resolver, binding
   *  identities, child-call gates, decision channel and dispatch hooks all being
   *  wired. Clients retain ordinary Arm/Schedule when unavailable, without a
   *  false pre-approved label." The server computed that answer on every boot
   *  and no client ever asked, so the offer was gated on `lifecycle_revision`
   *  alone — which proves the repository composed, and nothing about what the
   *  server can actually freeze.
   *
   *  ⚠ MONOTONE BY CONSTRUCTION. `null` (unasked, unwired host, failed rpc) keeps
   *  the prior behaviour; only a real answer can narrow the offer. Today every
   *  composed server advertises all four kinds, so this withdraws nothing — the
   *  point is that a server which stops advertising one is now HONOURED rather
   *  than contradicted by a button that leads to a refusal. */
  const canPreapprove = (kind: PreapprovalActivation['kind']): boolean =>
    preapprovalCapabilities === null
    || preapprovalCapabilities.activation_kinds.includes(kind);

  const confirmingRevokeFor = (
    section: AutomationSectionKind,
    rule_id: string,
  ): boolean =>
    revokeConfirmation?.section === section
    && revokeConfirmation.rule_id === rule_id;

  /** The pre-approval controls on an armed rule: review it, or remove it here.
   *
   *  Confirmed like Remove and for the same reason — pressing this discards an
   *  owner decision (the selected members, the reviewed content, the challenge)
   *  and the only way back is to review the whole execution again. It is not a
   *  Pause.
   *
   *  ⚠ The request id is minted ONCE per row and RETAINED across a failed
   *  attempt: the repository dedupes revocations on `(request_id,
   *  responder_key)`, so a fresh id per press would make a lost response into a
   *  second revocation rather than a replay of the first. */
  const revokeRequestIds = new Map<string, string>();
  const revokeRequestIdFor = (section: AutomationSectionKind, rule_id: string): string => {
    const key = `${section}:${rule_id}`;
    const existing = revokeRequestIds.get(key);
    if (existing !== undefined) return existing;
    const minted = crypto.randomUUID();
    revokeRequestIds.set(key, minted);
    return minted;
  };

  const renderPreapprovalButtons = (
    section: AutomationSectionKind,
    rule_id: string,
    proposal_id: string,
  ): string =>
    `<a class="automation-button" href="${e(preapprovalHref(proposal_id))}">Look at this run</a>`
    // The other half of the same rule: a rule-delete confirmation hides this
    // destructive control, leaving the review LINK (navigation, not a mutation).
    + (opts.preapprovalRemoveCaller === undefined || confirmingDeleteFor(section, rule_id)
      ? ''
      : confirmingRevokeFor(section, rule_id)
        ? `<button type="button" class="automation-button automation-button--danger"
            aria-label="Confirm remove pre-approval"
            ${ACTION_ATTR}="preapproval-remove-confirm:${e(section)}"
            ${ROW_ID_ATTR}="${e(rule_id)}"${mutationBusyAttrs(section, rule_id, 'preapproval-remove-confirm')}>${
          busyVerbFor(section, rule_id) === 'preapproval-remove-confirm' ? 'Removing…' : 'Yes, take back this approval'}</button>
          <button type="button" class="automation-button"
            aria-label="Keep pre-approval"
            ${ACTION_ATTR}="preapproval-remove-cancel:${e(section)}"
            ${ROW_ID_ATTR}="${e(rule_id)}"${mutationBusyAttrs(section, rule_id, 'preapproval-remove-cancel')}>Keep</button>`
        : `<button type="button" class="automation-button automation-button--danger"
            aria-label="Remove pre-approval"
            ${ACTION_ATTR}="preapproval-remove:${e(section)}"
            ${ROW_ID_ATTR}="${e(rule_id)}">Remove pre-approval</button>`);

  /** The armed proposal on a rule, read at press time off the SAME rendered
   *  rows the owner clicked — never cached alongside the button. */
  const preapprovalProposalFor = (
    section: AutomationSectionKind,
    rule_id: string,
  ): string | null => {
    switch (section) {
      case 'schedule':
        return schedules.find((row) => row.schedule_id === rule_id)?.preapproval?.proposal_id ?? null;
      case 'event_trigger':
        return triggers.find((row) => row.trigger_id === rule_id)?.preapproval?.proposal_id ?? null;
      case 'auto_run':
        return autoRun.find((row) => autoRunId(row) === rule_id)?.preapproval?.proposal_id ?? null;
      case 'watch':
      case 'dish':
        return null;
    }
  };

  const automationRuleExists = (
    section: AutomationSectionKind,
    rule_id: string,
  ): boolean => {
    switch (section) {
      case 'schedule':
        return schedules.some((row) => row.schedule_id === rule_id);
      case 'event_trigger':
        return triggers.some((row) => row.trigger_id === rule_id);
      case 'watch':
        return watches.some((row) => row.watch_key === rule_id);
      case 'auto_run':
        return autoRun.some((row) => autoRunId(row) === rule_id);
      case 'dish':
        return dishes.some((row) => row.dish_id === rule_id);
    }
  };

  const renderDeleteButtons = (
    section: AutomationSectionKind,
    rule_id: string,
  ): string =>
    // ⛔ ONE DESTRUCTIVE CHOICE ON SCREEN AT A TIME. Browser-verified 2026-09-06:
    // with a pre-approval removal armed, this row read
    // `… Confirm remove approval | Keep | Remove` — and that last button deletes
    // the whole rule. Two destructive controls, adjacent, near-identical labels,
    // one of them mid-confirmation. A confirm step exists to focus a decision,
    // so it hides the other one until it resolves. Symmetric below.
    confirmingRevokeFor(section, rule_id)
      ? ''
      : confirmingDeleteFor(section, rule_id)
      ? `<button type="button" class="automation-button automation-button--danger"
          ${ACTION_ATTR}="delete-confirm:${e(section)}"
          ${ROW_ID_ATTR}="${e(rule_id)}"${mutationBusyAttrs(section, rule_id, 'delete-confirm')}>${busyVerbFor(section, rule_id) === 'delete-confirm' ? 'Removing…' : 'Confirm remove'}</button>
        <button type="button" class="automation-button"
          ${ACTION_ATTR}="delete-cancel:${e(section)}"
          ${ROW_ID_ATTR}="${e(rule_id)}"${mutationBusyAttrs(section, rule_id, 'delete-cancel')}>Cancel</button>`
      : `<button type="button" class="automation-button automation-button--danger"
          ${ACTION_ATTR}="delete:${e(section)}"
          ${ROW_ID_ATTR}="${e(rule_id)}">Remove</button>`;

  const matchesActionFocus = (
    element: { getAttribute?: (name: string) => string | null } | null | undefined,
    focus: AutomationActionFocus,
  ): boolean => {
    const action = element?.getAttribute?.(ACTION_ATTR);
    const prefix = `${focus.verb}:${focus.section}`;
    return element?.getAttribute?.(ROW_ID_ATTR) === focus.rule_id
      && (action === prefix || action?.startsWith(`${prefix}:`) === true);
  };

  const findActionFocusTarget = (
    focus: AutomationActionFocus,
  ): HTMLElement | null => {
    const candidates = routeRoot.querySelectorAll?.(
      `[${ACTION_ATTR}][${ROW_ID_ATTR}]`,
    );
    if (candidates === undefined) return null;
    const match = Array.from(candidates).find((candidate) =>
      matchesActionFocus(candidate, focus));
    return (match as HTMLElement | undefined) ?? null;
  };

  /** D-410 part 5b, step 4 — the control of an AI automation's block that `el` is, if one: by its attribute and dish,
   *  a box or a radio by its value too; a discount limit the owner has typed (its text no longer what it was drawn with)
   *  with that text, where its caret was. The page draws its list again on every read (each reactive fire, so each email
   *  an automation answers): the control keeps the focus through it, and the text being typed is not drawn over. */
  const aiControlAt = (el: HTMLElement | null | undefined): AiControl | null => {
    const attr = AI_CONTROL_ATTRS.find((name) => el?.hasAttribute?.(name) === true);
    const dish_id = attr === undefined ? null : el?.getAttribute?.(attr) ?? null;
    if (attr === undefined || dish_id === null) return null;
    const input = el as HTMLInputElement;
    const key = attr === AI_AUTOMATION_PRICE_FIELD_ATTR ? el?.getAttribute?.(AI_AUTOMATION_PRICE_KEY_ATTR) ?? null : null;
    // D-410 part 5e, step 1 — a price field's text too: kept as typed, its caret is where the owner left it.
    const text = (attr === AI_AUTOMATION_DISCOUNT_LIMIT_ATTR || (key !== null && input.tagName === 'INPUT'))
      && typeof input.value === 'string';
    const typed = text && (attr !== AI_AUTOMATION_DISCOUNT_LIMIT_ATTR || input.value !== input.defaultValue);
    return {
      attr, dish_id,
      value: attr === AI_AUTOMATION_LEAD_NEED_ATTR || attr === AI_AUTOMATION_LEAD_EMAILS_ATTR ? el?.getAttribute?.('value') ?? null : null,
      ...(key !== null ? { key } : {}),
      ...(typed ? { text: { value: input.value, start: input.selectionStart ?? null, end: input.selectionEnd ?? null } } : {}),
    };
  };
  /** …and the button of the block it is, by its action and dish: one drawn again, even while its dish is written,
   *  which only marks it `aria-disabled`, keeps the focus. */
  const aiButtonAt = (el: HTMLElement | null | undefined): { readonly action: string; readonly dish_id: string } | null => {
    const action = el?.getAttribute?.(ACTION_ATTR) ?? null;
    const dish_id = el?.getAttribute?.(ROW_ID_ATTR) ?? null;
    return action !== null && dish_id !== null && (Object.values(AI_AUTOMATION_ACTIONS) as string[]).includes(action)
      ? { action, dish_id } : null;
  };
  const findAiControl = (control: AiControl): HTMLElement | null => {
    const candidates = routeRoot.querySelectorAll?.(`[${control.attr}]`);
    if (candidates === undefined) return null;
    const match = Array.from(candidates).find((candidate) => candidate.getAttribute(control.attr) === control.dish_id
      && (control.value === null || candidate.getAttribute('value') === control.value)
      && (control.key === undefined || candidate.getAttribute(AI_AUTOMATION_PRICE_KEY_ATTR) === control.key));
    return (match as HTMLElement | undefined) ?? null;
  };
  /** Its control drawn again takes the focus unless it is disabled, and the text typed into it with its caret, as the
   *  owner left them. True once focused. */
  const keepAiControl = (control: AiControl): boolean => {
    const el = findAiControl(control);
    if (el === null) return false;
    const input = el as HTMLInputElement;
    // A box or a radio is disabled by its fieldset, which `disabled` does not say.
    const disabled = typeof el.matches === 'function' ? el.matches(':disabled') : input.disabled === true;
    if (!disabled) el.focus?.({ preventScroll: true });
    if (control.key !== undefined && control.text !== undefined) {
      // D-410 part 5e, step 1 — a price field is drawn from what was typed: only its caret goes back.
      if (input.value !== control.text.value) input.value = control.text.value;
      if (!disabled && control.text.start !== null && control.text.end !== null) {
        input.setSelectionRange?.(control.text.start, control.text.end);
      }
      return !disabled;
    }
    // Text reading as the limit drawn is that limit, saved: the box shows it as the page writes it.
    const drawn = readAiAutomationDiscountLimit(input.defaultValue ?? '');
    const typed = control.text === undefined ? null : readAiAutomationDiscountLimit(control.text.value);
    if (control.text !== undefined && (drawn === null || typed === null || drawn.limit !== typed.limit)) {
      input.value = control.text.value;
      if (!disabled && control.text.start !== null && control.text.end !== null) {
        input.setSelectionRange?.(control.text.start, control.text.end);
      }
    }
    return !disabled;
  };

  /** Internal view controls bypass the shell's route-switch work tracker. If
   * one is activated while a row mutation owns the route, return focus to the
   * semantic owner instead of letting a tab/filter repaint hide it. */
  const focusPendingMutationOwner = (): void => {
    const focus = pendingActionFocus
      ?? Array.from(busyActions.values()).find((candidate) =>
        busy.has(candidate.rule_id))
      ?? null;
    if (focus === null) return;
    const owner = findActionFocusTarget(focus) ?? (showRuleWorkspace() && sectionTokenForKind(focus.section) === activeSection
      ? findActionFocusTarget({ ...focus, verb: 'detail' }) : null);
    owner?.focus?.({ preventScroll: true });
    owner?.scrollIntoView?.({ block: 'nearest' });
  };

  const deletionFallbackFocus = (
    section: AutomationSectionKind,
    rule_id: string,
  ): AutomationActionFocus | null => {
    const candidates = routeRoot.querySelectorAll?.(
      `[${ACTION_ATTR}][${ROW_ID_ATTR}]`,
    );
    if (candidates === undefined) return null;
    const buttons = (Array.from(candidates) as HTMLElement[]).filter((button) => {
      const action = button.getAttribute?.(ACTION_ATTR);
      return action === `delete:${section}`
        || action === `delete-confirm:${section}`;
    });
    const removedIndex = buttons.findIndex(
      (button) => button.getAttribute?.(ROW_ID_ATTR) === rule_id,
    );
    if (removedIndex < 0) return null;
    const neighbor = buttons[removedIndex + 1] ?? buttons[removedIndex - 1];
    const neighborId = neighbor?.getAttribute?.(ROW_ID_ATTR);
    return neighborId === null || neighborId === undefined
      ? null
      : { verb: 'detail', section, rule_id: neighborId };
  };

  const nameFor = (recipe_id: string): string =>
    recipeNames.get(recipe_id) ?? recipe_id;

  const matchesFilter = (recipe_id: string): boolean =>
    recipeFilter === null || recipe_id === recipeFilter;

  // R21 filters — status (all sections) + origin (Triggers only).
  let statusFilter: AutomationStatusFilter = promptReturn?.statusFilter
    ?? ruleReturn?.statusFilter ?? 'all';
  const openSavedPrompt = (row: PromptSchedule, top = opts.root.scrollTop): void => {
    const destinationHash = promptScheduleHref(row.schedule_id);
    if (opts.promptListMemory) opts.promptListMemory.value = { returnHash: doc.defaultView?.location.hash ?? '#automation/schedules',
      destinationHash, activeSection, statusFilter, chipFilter, query: promptPanel?.getQuery() ?? '', focusId: row.schedule_id, top };
    if (opts.openPromptSchedule) opts.openPromptSchedule(row); else if (doc.defaultView) doc.defaultView.location.hash = destinationHash;
  };
  let originFilter: AutomationOriginFilter = ruleReturn?.originFilter ?? 'all';
  const matchesStatus = (armed: ArmedState): boolean =>
    statusFilter === 'all' || armed === statusFilter;

  // ── Recipe filter combobox (★ ref-picker) ─────────────────────────
  // Options = the recipes that actually HAVE automation (distinct ids
  // across every section), labelled via `nameFor`. Recomputed live so it
  // tracks the loaded data; the picker filters it client-side.
  const automationRecipeOptions = (): RefPicker.RefPickerOption[] => {
    const ids = new Set<string>();
    for (const s of schedules) ids.add(s.recipe_id);
    for (const t of triggers) ids.add(t.recipe_id);
    for (const a of autoRun) ids.add(a.recipe_id);
    for (const w of watches) for (const id of w.subscriber_recipe_ids) ids.add(id);
    if (activeSection === 'workflows') {
      for (const entry of workflowList.workflows ?? []) {
        const id = entry.last?.recipe_id;
        if (id) ids.add(id);
      }
    }
    return [...ids]
      .map((id) => {
        const name = recipeNames.get(id);
        return name !== undefined
          ? { id, label: name, sublabel: id }
          : { id, label: id };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  };

  const recipeSearch = (
    query: string,
  ): Promise<readonly RefPicker.RefPickerOption[]> =>
    Promise.resolve(RefPicker.filterRefOptions(automationRecipeOptions(), query));

  const resolveRecipeSelection = (): RefPicker.RefPickerSelection | null =>
    recipeFilter === null
      ? null
      : { id: recipeFilter, label: nameFor(recipeFilter) };

  // Mount once the shell first exists, then re-attach after every render.
  // onChange applies the filter IMMEDIATELY (no Apply button) — set the
  // filter + re-render the sections; `rewire()` reconciles the picker.
  const mountRecipePicker = (): void => {
    if (recipePicker === null) {
      recipePicker = RefPicker.wireRefPicker(routeRoot, {
        search: recipeSearch,
        config: RECIPE_PICKER_CONFIG,
        minChars: 0,
        initialValue: resolveRecipeSelection(),
        onChange: (selection) => {
          if (busy.size > 0) {
            recipePicker?.setValue(resolveRecipeSelection());
            focusPendingMutationOwner();
            return;
          }
          recipeFilter = selection?.id ?? null;
          render();
        },
      });
    } else {
      recipePicker.rewire(routeRoot);
    }
  };

  // ── R21 create path — per-section "Add" → recipe picker → the shared
  // run-modal opened on the Schedule|Trigger tab. ──
  /** Which section's Add picker is disclosed (`triggers` / `schedules`). */
  let addPickerFor: AutomationCreateSectionToken | null = null;
  let addPicker: RefPicker.RefPickerHandle | null = null;
  /** Full recipe entries (the modal and Dishes config affordances need the
   *  recipe body). Null is strictly "not loaded" — a failed read retains
   *  provenance below instead of becoming a false empty inventory. */
  let recipeEntries: ServerRecipeListEntry[] | null = null;
  let recipeEntriesError: string | null = null;
  let recipeEntriesRequest: number | null = null;
  let recipeEntriesRequestSeq = 0;
  /** A focused Add/Retry owns the async replacement. Initial success moves
   *  into the picker; retry success does the same, while failure returns to
   *  Retry. Moving to another live control cancels that ownership. */
  let pendingRecipeEntriesFocus: AutomationCreateSectionToken | null = null;
  let openModal: RunModal.RunModalHandle | null = null;
  /** Add disclosure to restore after its modal closes. It remains armed
   *  through the close-triggered re-list, unless the user moves elsewhere. */
  let pendingModalReturnFocus:
    | Extract<AutomationSectionToken, 'triggers' | 'schedules'>
    | null = null;
  // D-179 — the auto-run config editor (the shared config-editor overlay).
  // Detached on close / route teardown.
  let autoRunConfigHandle: ConfigEditorOverlayHandle | null = null;
  let preapprovalActivation: ReturnType<typeof openPreapprovalActivation> | null = null;

  const canCreate = (
    section: AutomationCreateSectionToken,
  ): boolean =>
    (section === 'schedules' && opts.rehearsalCall !== undefined)
    || opts.recipeEntriesCaller !== undefined
    && (section === 'schedules'
      ? opts.schedulesCreateCaller !== undefined
      : section === 'dishes'
        // D-215 slice 4b — a STANDALONE dish: assigned to a recipe with no
        // schedule and no trigger. This is the only path that mints a dish
        // the owner owns outright; every other dish on this surface was
        // auto-minted BY a rule and is managed by it.
        ? opts.dishesCreateCaller !== undefined
        : opts.triggersCreateCaller !== undefined);

  const loadRecipeEntries = (explicitRetry = false): boolean => {
    if (
      (recipeEntries !== null && !explicitRetry)
      || opts.recipeEntriesCaller === undefined
      || recipeEntriesRequest !== null
      // A background Dishes repaint must not turn a persistent failure into
      // an unbounded retry loop. Only the visible Retry clears this gate.
      || (!explicitRetry && recipeEntriesError !== null)
    ) return false;

    const request = ++recipeEntriesRequestSeq;
    recipeEntriesRequest = request;
    void (async () => {
      try {
        const { recipes } = await opts.recipeEntriesCaller!();
        if (disposed || recipeEntriesRequest !== request) return;
        recipeEntries = recipes;
        recipeEntriesError = null;
      } catch (error) {
        if (disposed || recipeEntriesRequest !== request) return;
        recipeEntriesError = messageForError(error);
      }
      if (recipeEntriesRequest !== request) return;
      recipeEntriesRequest = null;
      // D-410 slice 4b — a recipe read now can say the open dish is an AI automation's.
      ensureAiLog();
      ensureAiWhat();
      ensureAiLearned();
      ensureAiSettings();
      // Repaint an open Add disclosure, the Dishes section whose Config
      // affordances depend on recipe variable definitions, the one list
      // (what starts each dish; the recipes nobody switched on), and every
      // view showing a timer: its real time and next run are read from its
      // recipe's window (2026-10-05).
      if (
        addPickerFor !== null
        || activeSection === 'dishes'
        || (activeSection === 'schedules' && detailId !== null)
        || activeSection === 'all'
        || activeSection === 'coming-up'
        || activeSection === 'auto-run'
      ) render();
    })();
    return true;
  };

  /** D-319 — the recipes, read now: Switch on needs one's settings. */
  const loadRecipeEntriesNow = async (): Promise<void> => {
    if (recipeEntries !== null || opts.recipeEntriesCaller === undefined) return;
    const { recipes } = await opts.recipeEntriesCaller();
    if (disposed) return;
    recipeEntries = recipes;
    recipeEntriesError = null;
  };

  const allRecipeOptions = (): RefPicker.RefPickerOption[] =>
    (recipeEntries ?? [])
      .map((entry) => {
        const name = entry.recipe.metadata?.name?.trim();
        return name !== undefined && name.length > 0
          ? { id: entry.recipe_id, label: name, sublabel: entry.recipe_id }
          : { id: entry.recipe_id, label: entry.recipe_id };
      })
      .sort((a, b) => a.label.localeCompare(b.label));

  /** A recipe the Dishes section's Add can make a dish for: not one the
   *  server only ships that starts on its own — that switch is refused. A
   *  schedule or trigger runs the shipped copy, so those pickers list it. */
  const dishable = (recipe_id: string): boolean => {
    const entry = (recipeEntries ?? []).find((r) => r.recipe_id === recipe_id);
    return entry === undefined || isInstalledRecipeEntry(entry) || !startsOnItsOwn(entry.recipe);
  };

  const addRecipeSearch = (
    query: string,
  ): Promise<readonly RefPicker.RefPickerOption[]> =>
    Promise.resolve(RefPicker.filterRefOptions(
      addPickerFor === 'dishes'
        ? allRecipeOptions().filter((option) => dishable(option.id))
        : allRecipeOptions(),
      query,
    ));

  const openCreateModal = (
    entry: ServerRecipeListEntry,
    tab: 'schedule' | 'trigger',
    workingDayScheduleId?: string,
  ): void => {
    openModal?.destroy();
    scheduleCreateKind = null;
    pendingModalReturnFocus = null;
    const returnSection = tab === 'schedule' ? 'schedules' : 'triggers';
    const handle = wireRunModal({
      recipe: entry,
      document: doc,
      initialTab: tab,
      ...(opts.workingDaySchedulePreview ? { workingDaySchedulePreview: opts.workingDaySchedulePreview } : {}),
      ...(workingDayScheduleId ? { initialWorkingDayScheduleId: workingDayScheduleId } : {}),
      // D-319 §5.4 — its Run tab runs (it said running was unavailable).
      ...(opts.recipeExecuteCaller !== undefined ? { execute: opts.recipeExecuteCaller } : {}),
      ...(opts.mailboxCallers !== undefined ? { mailboxes: opts.mailboxCallers } : {}),
      ...(opts.projectCallers !== undefined ? { projects: opts.projectCallers } : {}),
      // D-320 — the Run tab's Connection lines, from the recipe's slots.
      ...(opts.recipeConnectionsCaller !== undefined
        ? { connectionSlots: () => opts.recipeConnectionsCaller!({ recipe_id: entry.recipe_id }) }
        : {}),
      // D-319 — a schedule or trigger added here is a dish's: which one, when
      // the recipe has more than one.
      ...(dishesWired ? { dishes: dishes.filter((dish) => dish.recipe_id === entry.recipe_id) } : {}),
      ...(opts.schedulesListCaller !== undefined
        ? { schedulesList: opts.schedulesListCaller }
        : {}),
      ...(opts.schedulesCreateCaller !== undefined
        ? { schedulesCreate: opts.schedulesCreateCaller }
        : {}),
      ...(opts.schedulesUpdateCaller !== undefined
        ? { schedulesUpdate: opts.schedulesUpdateCaller }
        : {}),
      ...(opts.schedulesDeleteCaller !== undefined
        ? { schedulesDelete: opts.schedulesDeleteCaller }
        : {}),
      ...(opts.triggersListCaller !== undefined
        ? { triggersList: opts.triggersListCaller }
        : {}),
      ...(opts.triggersCreateCaller !== undefined
        ? { triggersCreate: opts.triggersCreateCaller }
        : {}),
      ...(opts.fileFoldersCaller !== undefined ? { fileFolders: opts.fileFoldersCaller } : {}),
      ...(opts.mailFactTemplatesCaller !== undefined
        ? { mailFactTemplates: opts.mailFactTemplatesCaller }
        : {}),
      ...(opts.mailFactTypesCaller !== undefined
        ? { mailFactTypes: opts.mailFactTypesCaller }
        : {}),
      ...(opts.fileRefSearchCaller !== undefined
        ? { fileRefSearch: opts.fileRefSearchCaller }
        : {}),
      ...(opts.triggersUpdateCaller !== undefined
        ? { triggersUpdate: opts.triggersUpdateCaller }
        : {}),
      ...(opts.triggersDeleteCaller !== undefined
        ? { triggersDelete: opts.triggersDeleteCaller }
        : {}),
      onClose: () => {
        openModal?.destroy();
        openModal = null;
        if (disposed) return;
        if (workingDayScheduleId) {
          const interaction = routeInteractions;
          void loadAll().then(() => {
            if (!disposed && detailId === workingDayScheduleId && interaction === routeInteractions)
              routeRoot.querySelector<HTMLElement>('[data-edit-working-day-schedule]')?.focus({ preventScroll: true });
          });
        } else {
          pendingModalReturnFocus = returnSection;
          // The modal mutates rules — re-list so the section reflects them.
          void loadAll();
        }
      },
    });
    openModal = handle;
    doc.body.appendChild(handle.element);
  };

  /** (Re-)attach the Add recipe picker after a paint, mirroring
   *  `mountRecipePicker`; torn down whenever the disclosure closes. */
  const mountAddPicker = (): void => {
    if (addPickerFor === null || recipeEntries === null
      || (addPickerFor === 'schedules' && opts.rehearsalCall && scheduleCreateKind !== 'recipe')) {
      addPicker?.destroy();
      addPicker = null;
      return;
    }
    if (addPicker === null) {
      addPicker = RefPicker.wireRefPicker(routeRoot, {
        search: addRecipeSearch,
        config: ADD_PICKER_CONFIG,
        minChars: 0,
        initialValue: null,
        onChange: (selection) => {
          if (selection === null || addPickerFor === null) return;
          const entry = (recipeEntries ?? []).find(
            (r) => r.recipe_id === selection.id,
          );
          if (entry === undefined) return;
          if (addPickerFor === 'dishes') {
            addPickerFor = null;
            pendingRecipeEntriesFocus = null;
            // D-319 — a dish is made with its settings asked, as on the
            // recipe page: Switch on (or Save settings) for a first one,
            // Add another after.
            render();
            void makeDish(entry.recipe_id);
            return;
          }
          const tab = addPickerFor === 'schedules' ? 'schedule' : 'trigger';
          addPickerFor = null;
          pendingRecipeEntriesFocus = null;
          openCreateModal(entry, tab);
          render();
        },
      });
    } else {
      addPicker.rewire(routeRoot);
    }
  };

  /** The list and detail share the same derived schedule state, including
   *  the difference between an owner pause and a server stop after failures. */
  const detailLateness = (s: ServerSchedule): number | null =>
    scheduleLatenessMs(s.next_run_at, opts.now?.() ?? Date.now(), s.enabled);
  const scheduleState = (s: ServerSchedule): { armed: ArmedState; label: string } => {
    const waiting = waitingScheduleIds().has(s.schedule_id);
    const selfStopped = !s.timed_pause?.pending && !s.enabled && (s.consecutive_failures ?? 0) > 0;
    const target = scheduleTargets.get(s.schedule_id);
    // The dish gates dispatch independently of the schedule's own switch.
    // Keep filtering by the switch, but explain why a saved time may not fire.
    if (s.enabled && !waiting && (target?.dishOff || target?.unresolved)) {
      return { armed: 'on', label: target.dishOff ? 'Dish off' : 'Dish unknown' };
    }
    return {
      armed: waiting ? 'waiting' : s.enabled ? 'on' : selfStopped ? 'tripped' : 'off',
      label: waiting ? 'Waiting on you' : s.enabled ? 'On' : selfStopped ? 'Auto-disabled' : 'Paused',
    };
  };

  /** D-266 — which schedules are holding for an answer. Derived from the
   *  missed-run report the route already fetches for the card, so the row
   *  mark and the card can never disagree about what is waiting. */
  const waitingScheduleIds = (): ReadonlySet<string> =>
    new Set((missedRuns?.entries ?? []).flatMap((entry) => entry.schedule_ids));

  /** D-319 §5.4 — one rule row, as the lists by kind and the grouped list
   *  both show it, with what the grouped list needs to place and filter it. */
  interface RuleItem {
    readonly html: string;
    readonly recipe_id: string;
    readonly dish_id: string | null;
    readonly armed: ArmedState;
    readonly lastError?: string | null;
  }

  // D-319 §5.4 — filtered by the state the row SHOWS. It tested `enabled`
  // before working out Waiting / Tripped, so "Waiting on you" matched no row.
  const mailboxSyncSkipIsLatest = (schedule: ServerSchedule): boolean =>
    schedule.last_status === 'skipped' && schedule.mailbox_sync_skip !== undefined
    && (schedule.last_run_at === null || schedule.last_run_at < schedule.mailbox_sync_skip.at);

  const mailboxSyncSkipReason = (skip: NonNullable<ServerSchedule['mailbox_sync_skip']>): string => {
    switch (skip.reason) {
      case 'mailbox_unavailable': return 'The mailbox is unavailable or has changed.';
      case 'initial_sync': return 'The mailbox has yet to finish its first sync.';
      case 'sync_unhealthy': return 'The mailbox sync needs attention.';
      case 'sync_too_old': return 'The most recent mailbox sync was too old.';
    }
  };

  const scheduleRows = (): string[] =>
    scheduleItems().filter((item) => matchesStatus(item.armed)).map((item) => item.html);

  const scheduleZone = (s: ServerSchedule) => s.time_zone ?? s.timed_pause?.time_zone ?? opts.serverTimeZone?.();
  const scheduleCadenceLabel = (s: ServerSchedule): string => s.mode === 'one_shot'
    ? 'Runs once' : `${describeCron(s.cron_expression)} · ${scheduleZone(s) ?? 'server time'}`;
  const scheduleSubject = (s: ServerSchedule): string => {
    const label = scheduleTargets.get(s.schedule_id)?.label;
    return label ? `${nameFor(s.recipe_id)} · ${label}` : nameFor(s.recipe_id);
  };

  // A pending pause is projected as disabled. Its cutoff and the first
  // eligible occurrence are independent, including across a weekend.
  const scheduleTiming = (s: ServerSchedule) => {
    const target = scheduleTargets.get(s.schedule_id)!;
    const pending = s.timed_pause?.pending;
    const blocked = target.dishOff || target.unresolved;
    const at = pending ? pending.first_run_at : s.enabled ? s.next_run_at : null;
    const late = !blocked && !pending ? detailLateness(s) : null;
    const label = blocked ? 'Scheduled time' : pending ? 'First run' : late === null ? 'Next run' : 'Due';
    const suffix = late === null ? '' : ` · ${formatLateness(late)}`;
    const date = (value: number) => formatClientDateTime(value, { includeSeconds: false, includeWeekday: true });
    const summary = at === null ? (pending ? 'No first run scheduled' : 'No next run') : `${label} ${date(at)}${suffix}`;
    const extra: string[] = [];
    if (pending) extra.push(`Paused until ${date(pending.until_at)}`);
    const skip = s.occurrence_skip?.pending;
    if (skip && skip.run_at > (opts.now ?? Date.now)()) extra.push(`Skipping ${date(skip.run_at)}`);
    if (target.dishOff) extra.push('Dish is off. Runs are skipped.');
    else if (target.unresolved && !s.enabled) extra.push('Dish status unknown');
    return { label, at, suffix, summary, extra };
  };

  const scheduleItems = (): RuleItem[] =>
    schedules
      .filter((s) => matchesFilter(s.recipe_id))
      .map((s): RuleItem => {
      // D-268 — a schedule the SERVER stopped is not a schedule the owner
      // paused, and they rendered identically: `off` / "Paused" for both, so
      // the one needing action was the one that looked handled. An owner
      // arm/disarm clears `consecutive_failures` in both directions, so a
      // non-zero counter on a disabled row means exactly one thing.
      // `ArmedState` already carried `'tripped'` for the trigger rows; only
      // this derivation was missing it.
      const { armed, label } = scheduleState(s);
      const timing = scheduleTiming(s);
      const pending = s.timed_pause?.pending;
      const compact = activeSection === 'schedules';
      const syncSkip = mailboxSyncSkipIsLatest(s);
      return { recipe_id: s.recipe_id, dish_id: s.dish_id ?? null, armed, html: renderRow({
        section: 'schedule',
        ...(activeSection === 'all' ? { overviewLabel: 'Schedule' } : {}),
        rule_id: s.schedule_id,
        title: nameFor(s.recipe_id),
        titleHref: recipeHref(s.recipe_id),
        armed,
        stateLabel: label,
        scheduleTarget: { ...scheduleTargets.get(s.schedule_id)!,
          cadence: s.mode === 'one_shot' ? formatDateTime(s.run_at) : scheduleCadenceLabel(s) },
        ...(scheduleMutationErrors.has(s.schedule_id) ? { mutationError: scheduleMutationErrors.get(s.schedule_id)! } : {}),
        ...(compact ? { scheduleNextRun: timing.summary } : {}),
        detail: e(scheduleCadenceLabel(s)),
        meta: [
          ...timing.extra,
          ...(compact ? [] : [timing.summary]),
          ...(syncSkip ? ['Last occurrence skipped for mailbox sync']
            : compact ? [] : [`last ${formatDateTime(s.last_run_at)}${s.last_status ? ` (${scheduleRunWords(s)})` : ''}`]),
        ],
        error: s.last_error,
        ...(!pending || (opts.schedulePauseCallers && pending.resume_revision) ? {
          toggleTo: !s.enabled,
          toggleLabel: s.enabled ? 'Pause' : pending ? 'Resume now' : 'Resume',
        } : {}),
        canDelete: true,
        canDetail: true,
        busy: busy.has(s.schedule_id),
        busyVerb: busyVerbFor('schedule', s.schedule_id),
        confirmingDelete: confirmingDeleteFor('schedule', s.schedule_id),
        ...(s.preapproval ? { preapproval: s.preapproval } : {}),
      }) };
    });

  /** A dish's badge: the recipe's main dish, or one the owner added.
   *  D-319 retired the managed dishes D-215 badged here (one a schedule,
   *  trigger or timer minted and owned), so every dish is the owner's own and
   *  its row's actions write the dish itself. */
  const dishOrigin = (d: Dish): { label: string; badge: string } => {
    // D-319 — a schedule, trigger or timer belongs to a dish and mints none.
    if (d.is_default) return { label: 'Main', badge: 'main' };
    return { label: 'Assigned', badge: 'assigned' };
  };

  /** A dish's display name. The DEFAULT dish carries `name: ''` and renders
   *  under its recipe's own name (D-179 fork (c): the default dish only
   *  surfaces once a second dish exists, and never invents a label). */
  const dishTitle = (d: Dish): string =>
    d.name !== '' ? d.name : nameFor(d.recipe_id);

  /** D-215 slice 4b — a dish row's trailing affordances.
   *
   *  Composed, NOT nested. An earlier nesting hung Rename inside the
   *  `canConfigure` branch, so a recipe declaring no variables silently
   *  lost its Rename button — the two are independent and now read that
   *  way. */
  const doneRows = () => routeRoot.querySelectorAll?.<HTMLElement>(`[${AUTOMATION_DONE_ATTR}] > li`) ?? [];
  const doneHeading = () => routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_DONE_HEADING_ATTR}]`);
  const findDoneControl = (key: string): HTMLElement | undefined =>
    Array.from(routeRoot.querySelectorAll?.<HTMLElement>(`[${AUTOMATION_DONE_CONTROL_ATTR}]`) ?? [])
      .find(element => element.getAttribute(AUTOMATION_DONE_CONTROL_ATTR) === key);
  /** Read the latest seven days or append the week before the earliest loaded page. */
  const loadDone = (before?: number, focusOnRead = false): void => {
    const caller = opts.executionDoneListCaller;
    if (caller === undefined) {
      done = { pages: [], loading: false, error: 'this page cannot read it here' };
      return;
    }
    const seq = ++doneRequest;
    const interaction = routeInteractions;
    const previousRows = before === undefined ? 0 : doneRows().length;
    done = before === undefined ? { pages: [], loading: true, error: null } : { ...done, loading: true, error: null };
    void (async () => {
      try {
        const page = await caller(before !== undefined ? { before } : {});
        if (disposed || seq !== doneRequest) return;
        done = { pages: before === undefined ? [page] : [...done.pages, page], loading: false, error: null };
      } catch (err) {
        if (disposed || seq !== doneRequest) return;
        done = {
          ...done, loading: false,
          error: (err as { code?: unknown } | null)?.code === 'unknown_method'
            ? 'your Recued server is older than Done. Update it to see what finished.'
            : messageForError(err),
        };
      }
      if (activeSection !== 'done') return;
      render();
      if (focusOnRead && interaction === routeInteractions) {
        const target = done.error !== null
          ? findDoneControl(before === undefined ? 'retry' : 'more')
          : before === undefined ? doneHeading() : doneRows()[previousRows] ?? findDoneControl('more');
        const focus = target ?? doneHeading();
        focusListTarget(focus);
        focus?.scrollIntoView?.({ block: 'nearest' });
      }
    })();
  };

  /** D-410 ruling 22, step 3c — how many actions wait for a colleague's yes, for the overview's "Waiting on others". A
   *  read that fails shows no chip rather than a wrong count. */
  const loadWaitingOnOthers = (): void => {
    const caller = opts.personWaitsListCaller;
    if (caller === undefined) return;
    void (async () => {
      let count: number | null = null;
      try {
        count = (await caller()).waits.length;
      } catch {
        count = null;
      }
      if (disposed || count === waitingOnOthers) return;
      waitingOnOthers = count;
      if (activeSection === 'all') render();
    })();
  };

  /** D-410 ruling 23, step 23c — Needs you's stalled workflows. A read that fails keeps what was shown, saying so; one
   *  after a Close or a Save keeps what that said. */
  const loadStalled = (keepError = false): void => {
    const caller = opts.stalledWorkflowsCaller;
    if (caller === undefined) return;
    const request = ++stalledRequest;
    void (async () => {
      try {
        const answer = await caller();
        if (disposed || request !== stalledRequest) return;
        stalled = { ...stalled, workflows: answer.workflows, quiet_after_hours: answer.quiet_after_hours,
          error: keepError ? stalled.error : null };
      } catch (err) {
        if (disposed || request !== stalledRequest) return;
        // An older server has no such list: nothing is stalled, and nothing is said.
        if ((err as { code?: unknown } | null)?.code === 'unknown_method') return;
        stalled = { ...stalled, error: `Could not read what is stalled: ${err instanceof Error ? err.message : String(err)}` };
      }
      if (activeSection === 'all') render();
    })();
  };
  /** Its workflows narrowed to the Recipe chosen, by the step that left each stalled. */
  const shownStalled = (): StalledViewState => (recipeFilter === null ? stalled
    : { ...stalled, workflows: stalled.workflows.filter((workflow) => workflow.stall.recipe_id === recipeFilter) });
  /** Close one; a refusal (it moved since) says so, and the list is read again either way. */
  const closeStalled = async (workflow_id: string): Promise<void> => {
    const caller = opts.closeWorkflowCaller;
    if (caller === undefined || stalled.closing.has(workflow_id)) return;
    stalled = { ...stalled, closing: new Set([...stalled.closing, workflow_id]), error: null };
    render();
    let error: string | null = null;
    try {
      await caller({ workflow_id });
    } catch (err) {
      error = `Could not close it: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (disposed) return;
    const closing = new Set(stalled.closing);
    closing.delete(workflow_id);
    stalled = { ...stalled, closing, error,
      workflows: error === null ? stalled.workflows.filter((workflow) => workflow.workflow_id !== workflow_id) : stalled.workflows };
    render();
    loadStalled(error !== null);
  };
  /** Save the quiet period's hours. */
  const saveQuietHours = async (raw: string): Promise<void> => {
    const caller = opts.setWorkflowQuietHoursCaller;
    const hours = Number(raw);
    if (caller === undefined || stalled.savingQuiet) return;
    if (raw.trim() === '' || !Number.isInteger(hours) || hours < 0 || hours > 8760) {
      stalled = { ...stalled, error: 'Enter a whole number of hours, from 0 to 8760.' };
      render();
      return;
    }
    stalled = { ...stalled, savingQuiet: true, error: null };
    render();
    let error: string | null = null;
    try {
      await caller(hours);
    } catch (err) {
      error = `Could not save the hours: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (disposed) return;
    stalled = { ...stalled, savingQuiet: false, error, ...(error === null ? { quiet_after_hours: hours } : {}) };
    render();
    loadStalled(error !== null);
  };

  /** D-410 ruling 23, step 23e — a workflow's page: read as it opens, and again after a replay, a Close or a reload. A
   *  read that fails keeps what was shown, saying so. */
  const loadWorkflow = (workflow_id: string): void => {
    const caller = opts.workflowGetCaller;
    const base: WorkflowPageState = workflowPage?.workflow_id === workflow_id ? workflowPage.state
      : { view: undefined, loadError: null, replaying: null, closing: false, replayed: null, actionError: null };
    if (caller === undefined) {
      workflowPage = { workflow_id, state: { ...base, loadError: 'this page cannot read workflows here' } };
      return;
    }
    const request = ++workflowRequest;
    workflowPage = { workflow_id, state: { ...base, loadError: null } };
    void (async () => {
      let next: Partial<WorkflowPageState>;
      try {
        next = { view: (await caller({ workflow_id })).workflow, loadError: null };
      } catch (err) {
        next = { loadError: (err as { code?: unknown } | null)?.code === 'unknown_method'
          ? 'your Recued server is older than workflows. Update it to see them.' : messageForError(err) };
      }
      if (disposed || request !== workflowRequest || workflowPage?.workflow_id !== workflow_id) return;
      workflowPage = { workflow_id, state: { ...workflowPage.state, ...next } };
      if (activeSection !== 'workflows' || detailId !== workflow_id) return;
      render();
      if (focusWorkflowOnLoad) {
        focusWorkflowOnLoad = false;
        const active = doc.activeElement;
        // The shell can focus its content region as the address changes, before the workflow arrives.
        if (routeInteractions === 0 && (active === null || active === doc.body || active === opts.root)) {
          restoreListScroll(opts.root, { top: 0, left: 0 });
          focusRenderedDetailHeading();
        }
      }
    })();
  };
  /** The records' open workflows, for their list. */
  const loadWorkflowList = (): void => {
    const caller = opts.workflowListCaller;
    if (caller === undefined) {
      workflowList = { workflows: null, error: 'this page cannot read workflows here' };
      return;
    }
    const request = ++workflowListRequest;
    workflowList = { ...workflowList, error: null };
    void (async () => {
      let next: WorkflowListState;
      try {
        next = { workflows: (await caller()).workflows, error: null };
      } catch (err) {
        next = { workflows: workflowList.workflows, error: (err as { code?: unknown } | null)?.code === 'unknown_method'
          ? 'your Recued server is older than workflows. Update it to see them.' : messageForError(err) };
      }
      if (disposed || request !== workflowListRequest) return;
      workflowList = next;
      // Its list, or the overview's card of it.
      if ((activeSection === 'workflows' || activeSection === 'all') && detailId === null) render();
      const visit = pendingWorkflowListReturn;
      pendingWorkflowListReturn = undefined;
      if (!visit || routeInteractions > 0 || activeSection !== 'workflows' || view?.location.hash !== visit.listHash) return;
      const list = routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_WORKFLOW_LIST_ATTR}]`);
      const row = Array.from(list?.querySelectorAll<HTMLElement>(`[${AUTOMATION_WORKFLOW_ENTRY_ATTR}]`) ?? [])
        .find(entry => entry.getAttribute(AUTOMATION_WORKFLOW_ENTRY_ATTR) === visit.workflowId);
      const target = row?.querySelector<HTMLAnchorElement>('a')
        ?? list?.querySelector<HTMLElement>(next.error ? `[${AUTOMATION_WORKFLOW_LIST_RETRY_ATTR}]` : 'h2');
      restoreListScroll(opts.root, visit.scroll);
      focusListTarget(target);
      target?.scrollIntoView?.({ block: 'nearest' });
    })();
  };
  /** Its workflows narrowed to the Recipe chosen, by the step that says where each is. */
  const shownWorkflowList = (): WorkflowListState => (recipeFilter === null || workflowList.workflows === null ? workflowList
    : { ...workflowList, workflows: workflowList.workflows.filter((summary) => summary.last?.recipe_id === recipeFilter) });
  /** "Use this version": what the replay started is linked, and the page read again. */
  const replayWorkflowBranch = async (branch_id: string): Promise<void> => {
    const caller = opts.replayWorkflowCaller;
    const page = workflowPage;
    if (caller === undefined || page === null || page.workflow_id !== detailId || activeSection !== 'workflows'
      || page.state.replaying !== null || page.state.closing || page.state.view?.workflow.entry !== 'record') return;
    const branch = selectedWorkflowBranch(page.state.view, page.state.selectedBranchId);
    if (branch?.branch_id !== branch_id || !branch.replayable) return;
    const { workflow_id } = page;
    workflowPage = { workflow_id, state: { ...page.state, selectedBranchId: branch_id, replaying: branch_id,
      replayed: null, replayError: null, actionError: null } };
    render();
    let replayed: WorkflowPageState['replayed'] = null;
    let replayError: WorkflowPageState['replayError'] = null;
    try {
      replayed = { branch_id, run_id: (await caller({ workflow_id, branch_id })).run_id };
    } catch (err) {
      replayError = { branch_id, message: `Could not use this version: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (disposed || workflowPage?.workflow_id !== workflow_id) return;
    workflowPage = { workflow_id, state: { ...workflowPage.state, replaying: null, replayed, replayError } };
    render();
    loadWorkflow(workflow_id);
  };
  /** D-410 ruling 23, step 23e — what one workflow of a dish of its own follows: saved as chosen; a failure says so,
   *  and the choice shown is the one the server keeps. */
  const saveDishWorkflowEntry = async (dish_id: string, value: string): Promise<void> => {
    const caller = opts.dishesUpdateCaller;
    if (caller === undefined || (dishEntry?.dish_id === dish_id && dishEntry.saving)) {
      render();
      return;
    }
    const workflow_entry = value === 'record' || value === 'occurrence' ? value : null;
    dishEntry = { dish_id, saving: true, error: null };
    render();
    let error: string | null = null;
    try {
      const { dish } = await caller({ dish_id, workflow_entry });
      dishes = dishes.map((row) => {
        if (row.dish_id !== dish_id) return row;
        const { workflow_entry: _was, ...rest } = row;
        return dish.workflow_entry !== undefined ? { ...rest, workflow_entry: dish.workflow_entry } : rest;
      });
    } catch (err) {
      error = `Could not save it: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (disposed) return;
    dishEntry = { dish_id, saving: false, error };
    render();
  };
  /** Close the stalled workflow whose page is open; a refusal (it moved since) says so, and the page is read again. */
  const closeWorkflowPage = async (): Promise<void> => {
    const caller = opts.closeWorkflowCaller;
    const page = workflowPage;
    if (caller === undefined || page === null || page.workflow_id !== detailId || activeSection !== 'workflows'
      || page.state.closing || page.state.replaying !== null || page.state.view?.workflow.state !== 'stalled') return;
    const { workflow_id } = page;
    workflowPage = { workflow_id, state: { ...page.state, closing: true, actionError: null } };
    render();
    let actionError: string | null = null;
    try {
      await caller({ workflow_id });
    } catch (err) {
      actionError = `Could not close it: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (disposed || workflowPage?.workflow_id !== workflow_id) return;
    workflowPage = { workflow_id, state: { ...workflowPage.state, closing: false, actionError } };
    render();
    // Its Close goes with it: the heading keeps the focus.
    if (actionError === null) focusRenderedDetailHeading();
    loadWorkflow(workflow_id);
    loadStalled();
  };

  /** D-215 slice 5 — load the open dish's history. A request identity is
   *  required in addition to the dish id: the user can leave and reopen the
   *  same detail while its prior read is still settling. */
  const loadDishHistory = (dish_id: string): boolean => {
    const caller = opts.dishesHistoryCaller;
    if (caller === undefined || dishHistoryRequest?.dish_id === dish_id) {
      return false;
    }
    const request = { dish_id, seq: ++dishHistoryRequestSeq };
    dishHistoryRequest = request;
    void (async () => {
      try {
        const { runs } = await caller({ dish_id });
        if (
          disposed
          || dishHistoryRequest !== request
          || detailId !== dish_id
          || activeSection !== 'dishes'
        ) return;
        dishHistory = { dish_id, runs };
        dishHistoryError = null;
      } catch (err) {
        if (
          disposed
          || dishHistoryRequest !== request
          || detailId !== dish_id
          || activeSection !== 'dishes'
        ) return;
        dishHistory = null;
        dishHistoryError = { dish_id, message: messageForError(err) };
      } finally {
        if (dishHistoryRequest !== request) return;
        dishHistoryRequest = null;
        if (disposed || detailId !== dish_id || activeSection !== 'dishes') return;
        render();
      }
    })();
    return true;
  };

  /** What kept settings say an automation works, with its recipe not read: a paid-documents automation's name an offer,
   *  a store-orders automation's (D-410 slice 12d) its store; any other kept one works email. */
  const aiWorksOfSettings = (settings: NonNullable<DishListRow['ai_automation']>): AiAutomationWorks =>
    settings.discord_channel_id !== undefined ? 'discord' : settings.paid_documents !== undefined ? 'paid_documents' : settings.store_orders !== undefined ? 'store_orders' : 'mail';
  /** D-410 part 5d, step 4b — what a dish's AI automation works: as its recipe declares it, or, with its recipe not read,
   *  as its settings say. */
  const aiWorksOf = (dish: DishListRow | Dish): AiAutomationWorks | undefined => {
    const recipe = (recipeEntries ?? []).find((entry) => entry.recipe_id === dish.recipe_id)?.recipe;
    if (recipe !== undefined) return recipeAiAutomationWorks(recipe);
    return dish.ai_automation === undefined ? undefined : aiWorksOfSettings(dish.ai_automation);
  };
  /** D-410 part 5d, step 4c — whether what it works is known: its recipe read (or not to be read, or not readable), or
   *  its settings naming an offer. Until then a paid-documents automation naming none would be taken for an email one,
   *  so the parts of its page that differ between them (What it does, its learned rules, its settings) wait. */
  const aiWorksKnown = (dish: DishListRow | Dish): boolean =>
    recipeEntries !== null || recipeEntriesError !== null || opts.recipeEntriesCaller === undefined
    || dish.ai_automation?.paid_documents !== undefined || dish.ai_automation?.store_orders !== undefined;
  /** D-410 part 5d, step 4c — the other paid-documents automations, switched over, that work the same orders as this
   *  one (`paidDocumentClaimShared`, by the rule the server routes orders by), as their lines name them. This one is
   *  counted as switched over, so its page says so before it is. */
  const paidDocumentsSharedWith = (dish_id: string): string[] => {
    const self = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (self === undefined) return [];
    const offer_id = self.ai_automation?.paid_documents?.offer_id;
    const others = paidDocumentAutomationsOf(dishes, (recipe_id) => {
      const recipe = (recipeEntries ?? []).find((entry) => entry.recipe_id === recipe_id)?.recipe;
      return recipe === undefined ? undefined : recipeAiAutomationWorks(recipe);
    });
    return paidDocumentClaimShared({ dish_id, ...(offer_id !== undefined ? { offer_id } : {}) }, others)
      .flatMap((other) => {
        const dish = dishes.find((candidate) => candidate.dish_id === other.dish_id);
        return dish === undefined ? [] : [dishTitle(dish)];
      });
  };
  /** D-410 slice 4b — whether a dish's page shows its AI automation's log: each dish whose line shows the AI block (its
   *  recipe declares support, or the dish keeps settings for one), switched over or not, since a log outlives a switch
   *  back. */
  const dishShowsAiLog = (dish_id: string): boolean => {
    if (opts.aiAutomationLogCaller === undefined) return false;
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    // D-410 part 5d, step 4b — whatever it works: a paid-documents automation's log reads its orders' actions. Slice
    // 12d, its drive — but a store-orders automation decides nothing in its cases, so it has no log to show; and until
    // what it works is known none is shown, as its What it does waits, so a store's never shows one first.
    if (dish === undefined || !aiWorksKnown(dish)) return false;
    const works = aiWorksOf(dish);
    return works !== undefined && works !== 'store_orders';
  };
  /** D-410 slice 4b — the pieces of a dish its What it does reads from the dish and its triggers: a change to any of
   *  them reads it again. */
  const aiWhatSaid = (dish: DishListRow): string => JSON.stringify([
    dish.enabled, dish.ai_automation,
    triggers.filter((trigger) => trigger.dish_id === dish.dish_id)
      .map((trigger) => [trigger.trigger_id, trigger.pattern, trigger.enabled, trigger.filter ?? null]),
    // D-410 part 5d, step 4d — a paid-documents automation's says whom it shares its orders with, which another dish's
    // change moves.
    ...(aiWorksOf(dish) === 'paid_documents' ? [paidDocumentsSharedWith(dish.dish_id)] : []),
    // Changing a connection, pausing another dish, or switching one back can clear a channel conflict.
    ...(aiWorksOf(dish) === 'comments' || aiWorksOf(dish) === 'discord' ? [dishes.filter((other) => aiWorksOf(other) === aiWorksOf(dish))
      .map((other) => [other.dish_id, other.name, other.enabled, other.connections, other.ai_automation?.switched_over,
        other.ai_automation?.paused, other.config_overlay?.channel_id, other.ai_automation?.discord_channel_id])] : []),
  ]);
  /** The open dish's What it does, made once its page shows a dish that keeps AI automation settings (switched over
   *  or not: it says what is missing); a page opened again, or a dish whose settings or triggers changed, reads it
   *  again. */
  const ensureAiWhat = (reopen = false): void => {
    const caller = opts.aiAutomationWhatItDoesCaller;
    const dish = detailId === null ? undefined : dishes.find((candidate) => candidate.dish_id === detailId);
    // D-410 part 5d, step 4d — a paid-documents automation's too, which its server says as its own; made once what it
    // works is known, so its page never shows the other kind's.
    if (caller === undefined || activeSection !== 'dishes' || dish === undefined || dish.ai_automation === undefined
      || !aiWorksKnown(dish)) return;
    const said = aiWhatSaid(dish);
    if (aiWhatPanel?.panel.dish_id === dish.dish_id) {
      if (reopen || aiWhatPanel.said !== said) aiWhatPanel.panel.refresh();
      aiWhatPanel.said = said;
      return;
    }
    aiWhatPanel?.panel.dispose();
    aiWhatPanel = {
      panel: mountAiAutomationWhatPanel({
        // Its line is on the Automation page, under its recipe (`#automation/<recipe id>`).
        document: doc, dish_id: dish.dish_id, read: caller, lineHref: serializeShellRoute('automation', dish.recipe_id),
      }),
      said,
    };
  };
  /** D-410 slice 9 (ruling 27) — keep one of an automation's settings from its own page: its whole setting, as the server
   *  keeps it, with the one change, as its line writes it; then the page reads the dishes again, so its line, its What
   *  it does and its settings all show what was kept. A refusal goes back to the settings, which say it. */
  const saveAiAutomationSetting = async (dish_id: string, change: AiAutomationChange): Promise<void> => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const update = opts.dishesUpdateCaller;
    if (dish === undefined || update === undefined) throw new Error('This page cannot change this automation now.');
    busy.add(dish_id);
    render();
    try {
      await update({ dish_id, ai_automation: nextAiAutomation(dish.ai_automation, change) });
    } finally {
      try {
        await loadAll();
      } finally {
        busy.delete(dish_id);
        if (!disposed) render();
      }
    }
  };
  /** D-410 slice 9 (ruling 27) — the open dish's settings, made once its page shows a dish that keeps an AI automation's
   *  settings (switched over or not: they are set before it is); a page opened again reads what each preset would
   *  have done again. */
  const ensureAiSettings = (reopen = false): void => {
    const dish = detailId === null ? undefined : dishes.find((candidate) => candidate.dish_id === detailId);
    if (activeSection !== 'dishes' || dish === undefined || dish.ai_automation === undefined || !aiWorksKnown(dish)) return;
    if (aiSettingsPanel?.dish_id === dish.dish_id) {
      aiSettingsPanel.update(dish.ai_automation);
      if (reopen) aiSettingsPanel.refresh();
      return;
    }
    aiSettingsPanel?.dispose();
    const works = aiWorksOf(dish);
    const paid = works === 'paid_documents';
    // Comments share the owner's notes. Limits and Notify first apply to mail.
    const mail = works === 'mail';
    aiSettingsPanel = mountAiAutomationSettingsPanel({
      document: doc, dish_id: dish.dish_id, called: dishTitle(dish), settings: dish.ai_automation,
      // What each preset would have done, for its grid: a store-orders automation has none to set.
      ...((mail || paid) && opts.aiAutomationRehearsalPresetsCaller !== undefined
        ? { readPresets: opts.aiAutomationRehearsalPresetsCaller } : {}),
      ...(aiAutomationUsesModel(works) && opts.aiAutomationKnowledgeReadCaller !== undefined ? { readKnowledge: opts.aiAutomationKnowledgeReadCaller } : {}),
      // D-410 slice 10, part 4 — an email automation's limits follow its busiest hour and day.
      ...(mail && opts.aiAutomationLimitsHistoryCaller !== undefined ? { readLimitsHistory: opts.aiAutomationLimitsHistoryCaller } : {}),
      // …and the messages its Notify first cells wait for, and turning one on.
      ...(mail && opts.aiAutomationDayMessagesCaller !== undefined ? { readMessages: opts.aiAutomationDayMessagesCaller } : {}),
      // D-410 slice 12e, its fifth part — an email automation's tenants' setting: Rental Book, and its rent's mailboxes.
      ...(mail && opts.aiAutomationTenantRequestsOffersCaller !== undefined ? {
        readTenantOffers: opts.aiAutomationTenantRequestsOffersCaller,
        // …and the automation that chases rent instead, by its name.
        automationName: (automation_id: string) => {
          const other = dishes.find((each) => each.dish_id === automation_id);
          return other === undefined ? undefined : dishTitle(other);
        },
      } : {}),
      // A message turned on changes no setting of a dish, so the What it does shown, which may say the message's gap, is
      // read again here. The message is the owner's own, so any automation's may (D-410 slice 10, step 4c-3).
      ...(mail && opts.aiAutomationDayMessageOnCaller !== undefined ? {
        turnOnMessage: async (timing: AiAutomationDayMessageTiming) => {
          await opts.aiAutomationDayMessageOnCaller!(timing);
          aiWhatPanel?.panel.refresh();
        },
      } : {}),
      // D-410 part 5d, step 4c — a paid-documents automation's: which orders it works, and whom it shares them with.
      // D-410 slice 12d — a store-orders automation's: no grid, its own settings alone.
      ...(works === 'store_orders' || works === 'comments' || works === 'discord' ? { works } : {}),
      ...(paid ? {
        works: 'paid_documents' as const,
        ...(opts.aiAutomationOffersCaller !== undefined ? { readOffers: opts.aiAutomationOffersCaller } : {}),
        shared: () => paidDocumentsSharedWith(dish.dish_id),
      } : {}),
      ...(opts.dishesUpdateCaller !== undefined
        ? { save: (change: AiAutomationChange) => saveAiAutomationSetting(dish.dish_id, change) } : {}),
    });
  };
  /** D-410 slice 7, part 3 — the open dish's learned rules, made once its page shows its log, since a rule outlives a
   *  switch back as its log does; a page opened again reads them again (`reopen`). */
  const ensureAiLearned = (reopen = false): void => {
    const callers = opts.aiAutomationLearnedCallers;
    if (callers === undefined || activeSection !== 'dishes' || detailId === null) return;
    const dish = dishes.find((candidate) => candidate.dish_id === detailId);
    // D-410 slice 7, part 4 — any automation's, since a paid-documents automation learns its templates too; made once
    // what it works is known. D-410 slice 12d — not a store-orders automation's: it acts on nothing, so learns nothing.
    if (dish === undefined || !aiWorksKnown(dish)) return;
    const works = aiWorksOf(dish);
    if (works !== 'mail' && works !== 'paid_documents') return;
    if (aiLearnedPanel?.automation_id === detailId) {
      if (reopen) aiLearnedPanel.refresh();
      return;
    }
    aiLearnedPanel?.dispose();
    aiLearnedPanel = mountAiAutomationLearnedPanel({
      document: doc, automation_id: detailId, read: callers.list, end: callers.end,
      // Its What it does counts its rules.
      onEnded: () => { aiWhatPanel?.panel.refresh(); },
    });
  };
  /** The open dish's log, made once its page shows it; a page opened again reads it again (`reopen`). */
  const ensureAiLog = (reopen = false): void => {
    const caller = opts.aiAutomationLogCaller;
    if (caller === undefined || activeSection !== 'dishes' || detailId === null || !dishShowsAiLog(detailId)) return;
    if (aiLogPanel?.dish_id === detailId) {
      if (reopen) aiLogPanel.refresh();
      return;
    }
    aiLogPanel?.dispose();
    const counted = detailId === opts.initialDetailId ? pendingAiLogCounted : undefined;
    pendingAiLogCounted = undefined;
    const dish = dishes.find(candidate => candidate.dish_id === detailId);
    const works = dish && aiWorksOf(dish);
    const editableGrid = dish?.ai_automation !== undefined && opts.dishesUpdateCaller !== undefined
      && (works === 'mail' || works === 'paid_documents');
    aiLogPanel = mountAiAutomationLogPanel({
      ...(opts.aiAutomationCorrectionCaller === undefined ? {} : {
        correct: async (request) => {
          const result = await opts.aiAutomationCorrectionCaller!(request);
          if (aiLearnedPanel?.automation_id === request.automation_id) aiLearnedPanel.refresh();
          return result;
        },
      }),
      ...(editableGrid ? {
        review: grid => {
          if (aiSettingsPanel?.dish_id === grid.automation_id) aiSettingsPanel.reviewCell(grid.incident_rank, grid.action_rank);
        },
      } : {}),
      document: doc, dish_id: detailId, read: caller, ...(counted !== undefined ? { counted } : {}),
    });
  };

  const linkedStarts = (id: string) => rowsOfDish(id, { schedules, triggers, autoRun });
  const dishStartView = (): StartsView => {
    const waiting = waitingScheduleIds();
    return {
      cadence: scheduleCadenceLabel, waiting: s => waiting.has(s.schedule_id),
      trigger: t => triggerStart(t) ?? eventTriggerInWords(t), timer: autoRunCadence,
    };
  };
  const startsUnavailable = () => errors.schedules !== undefined || errors.triggers !== undefined
    || errors.auto_run !== undefined || errors.dishes !== undefined;
  const dishReadWarning = (): string => !startsUnavailable() ? '' :
    `<div class="automation-load-error" role="${loading ? 'status' : 'alert'}">
      <span>Could not verify all starts. Retry before switching or removing a dish.</span>
      <button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="dishes"
        ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>
    </div>`;

  const dishLabel = (d: Dish): string => {
    const title = dishTitle(d);
    const duplicate = dishes.some(other => other.dish_id !== d.dish_id && dishTitle(other) === title
      && nameFor(other.recipe_id) === nameFor(d.recipe_id));
    return duplicate ? `${title} (${d.dish_id})` : title;
  };
  const dishIdentity = (d: Dish): string => d.name && d.name !== nameFor(d.recipe_id)
    ? `${dishLabel(d)} · ${nameFor(d.recipe_id)}` : dishLabel(d);

  const dishControls = (d: Dish, detail = false): string => {
    const id = d.dish_id;
    const title = dishIdentity(d);
    const actionName = (label: string) => e(`${label} ${title}`);
    if (renamingDishId === id) {
      return `<div class="dish-rename">
        <input type="text" class="automation-input" ${DISH_RENAME_INPUT_ATTR}="${e(id)}"
          value="${e(renameDraft)}" aria-label="${actionName('Rename')}" ${renameError ? 'aria-invalid="true" aria-describedby="dish-rename-error"' : ''} />
        <button type="button" class="automation-button automation-button--primary" aria-label="${actionName('Save name for')}"
          ${ACTION_ATTR}="rename-save:dish" ${ROW_ID_ATTR}="${e(id)}">Save name</button>
        <button type="button" class="automation-button" aria-label="${actionName('Cancel renaming')}"
          ${ACTION_ATTR}="rename-cancel:dish" ${ROW_ID_ATTR}="${e(id)}">Cancel</button>
        ${renameError ? `<span role="alert" id="dish-rename-error">${e(renameError)}</span>` : ''}
      </div>`;
    }
    const button = (verb: string, label: string, suffix = '') =>
      `<button type="button" class="automation-button${verb === 'delete' ? ' automation-button--danger' : ''}"
        aria-label="${actionName(label)}" ${ACTION_ATTR}="${verb}:dish${suffix}" ${ROW_ID_ATTR}="${e(id)}"${mutationBusyAttrs('dish', id, verb)}>${label}</button>`;
    const rename = opts.dishesUpdateCaller ? button('rename', busyVerbFor('dish', id) === 'rename' ? 'Renaming…' : 'Rename') : '';
    const toggle = opts.dishesUpdateCaller && !startsUnavailable() ? button('toggle',
      mutationToggleLabel('dish', id, d.enabled ? 'Pause' : 'Resume', !d.enabled), d.enabled ? ':off' : ':on') : '';
    const remove = opts.dishesDeleteCaller && !startsUnavailable() ? button('delete', 'Remove') : '';
    const config = canConfigureDish(d) ? button('configure', 'Settings') : '';
    const flow = `<a href="${e(flowHref('dishes', id))}" aria-label="${actionName('View flow for')}">View flow</a>`;
    const more = detail ? config + remove : renderOverviewMenu(`rule:dish:${id}`, `Actions for ${title}`, config + `<a href="${e(recipeHref(d.recipe_id))}">View recipe</a>` + flow + remove, 'row');
    return `<div class="dish-controls automation-overview-row-actions">${toggle}${rename}${more}</div>`;
  };

  const focusDishRenameInput = (dish_id: string): void => {
    const input = routeRoot.querySelector?.(
      `[${DISH_RENAME_INPUT_ATTR}="${dish_id}"]`,
    ) as HTMLElement | null | undefined;
    input?.focus?.({ preventScroll: true });
    input?.scrollIntoView?.({ block: 'nearest' });
  };

  const focusDishRenameAction = (dish_id: string): void => {
    const rename = findActionFocusTarget({
      verb: 'rename',
      section: 'dish',
      rule_id: dish_id,
    });
    rename?.focus?.({ preventScroll: true });
    rename?.scrollIntoView?.({ block: 'nearest' });
  };

  const canConfigureDish = (dish: Dish): boolean =>
    opts.dishesUpdateCaller !== undefined
    && (recipeEntries ?? []).some(entry =>
      entry.recipe_id === dish.recipe_id && Object.keys(entry.recipe.variables ?? {}).length > 0);

  const visibleDishes = () => {
    const waiting = waitingScheduleIds();
    const unknown = startsUnavailable();
    return dishes.filter(d => matchesFilter(d.recipe_id)).flatMap(d => {
      const id = d.dish_id;
      const rows = linkedStarts(id);
      const last = dishLastRuns[id];
      const status = dishStatus(d, rows, last);
      const held = [...rows.triggers, ...rows.schedules, rows.timer].some(r =>
        r?.preapproval?.execution_status === 'held' || r?.preapproval?.execution_status === 'in_doubt');
      const needsReview = held || rows.schedules.some(s => waiting.has(s.schedule_id)) || last?.commit_status === 'awaiting_approval';
      const failing = status.kind === 'failing';
      if (!busy.has(id) && renamingDishId !== id && !(statusFilter === 'all'
          || (statusFilter === 'on' && d.enabled) || (statusFilter === 'off' && !d.enabled)
          || (statusFilter === 'tripped' && failing) || (statusFilter === 'waiting' && needsReview))) return [];
      const state: ArmedState = !d.enabled ? 'off' : unknown ? 'on' : failing ? 'tripped' : needsReview ? 'waiting' : 'on';
      const label = state === 'off' ? 'Paused' : state === 'tripped' ? 'Failing' : state === 'waiting' ? 'Needs you' : 'On';
      const origin = dishOrigin(d);
      const recipe = (recipeEntries ?? []).find(entry => entry.recipe_id === d.recipe_id)?.recipe;
      const timeZone = opts.serverTimeZone?.();
      let next = dishNextRun(d, rows, { ...(recipe && { recipe }), ...(timeZone && { timeZone }), ...(last && { last }) });
      if (d.enabled) {
        for (const schedule of rows.schedules) {
          const first = schedule.timed_pause?.pending?.first_run_at;
          if (first != null && (next === null || first < next)) next = first;
        }
      }
      return [{ d, id, rows, last, status, state, label, origin, next, needsReview }];
    });
  };

  const dishOverview = (): string => {
    const visible = visibleDishes();
    if (startsUnavailable() || !visible.length) return '';
    const section = (label: string, lines: string[]) => !lines.length ? '' :
      `<section><h3>${e(label)}</h3><ul>${lines.join('')}</ul></section>`;
    const line = (d: Dish, text: string, attention = false) =>
      `<li><button type="button" ${ACTION_ATTR}="inspect:dish" ${ROW_ID_ATTR}="${e(d.dish_id)}">
        <strong>${e(dishIdentity(d))}</strong><span class="${attention ? 'dish-problem' : ''}">${e(text)}</span>
        <b>Details <span aria-hidden="true">→</span></b>
      </button></li>`;
    const issues = visible.flatMap(({ d, status, needsReview }) => status.kind === 'failing'
      ? [line(d, status.reason, true)] : needsReview ? [line(d, 'Waiting for your decision')] : []);
    const upcoming = visible.flatMap(({ d, next }) => next === null ? [] : [{ d, next }])
      .sort((a, b) => a.next - b.next).slice(0, 5).map(({ d, next }) =>
        line(d, formatClientDateTime(next, { includeSeconds: false, includeWeekday: true })));
    const paused = visible.flatMap(({ d, rows }) => rows.schedules.flatMap(s => s.timed_pause?.pending
      ? [line(d, `Paused until ${formatClientDateTime(s.timed_pause.pending.until_at, { includeSeconds: false, includeWeekday: true })}`)] : []));
    const content = section('Needs attention', issues) + section('Timed pauses', paused) + section('Next run by dish', upcoming);
    return content ? `<aside class="automation-rule-inspector dish-overview" aria-label="Dish activity">${content}</aside>`
      : '<p class="automation-rule-inspector-empty">Select a dish to see what starts it.</p>';
  };

  const dishRows = (inWorkspace: boolean): string[] => {
    const unknown = startsUnavailable();
    return visibleDishes().map(({ d, id, rows, last, status, state, label, origin, next }) => {
      const exceptions = unknown ? '' : dishExceptions(rows);
      const summary = unknown ? 'Starts unavailable' : !d.enabled ? 'Automatic starts paused'
        : next !== null ? `Next ${formatClientDateTime(next, { includeSeconds: false, includeWeekday: true })}`
        : rows.triggers.some(t => t.enabled) ? 'Waiting for an event' : rows.timer?.enabled && !rows.timer.auto_disabled
          ? 'Timer on' : rows.schedules.length || rows.triggers.length || rows.timer ? 'No active starts' : 'No automatic starts';
      const config = Object.keys(d.config_overlay).length;
      const meta = `<span data-dish-origin="${origin.badge}">${origin.label}</span>
        ${!unknown && (rows.triggers.length || rows.schedules.length || rows.timer) ? `<span>${e(dishStartSummary(rows))}</span>` : ''}
        ${exceptions ? `<span class="dish-attention">${e(exceptions)}</span>` : ''}
        ${!unknown && status.kind === 'failing' ? `<span class="automation-row-error">${e(status.reason)}</span>` : ''}
        <span>${last ? `Last ${e(formatDateTime(last.started_at))} (${e(last.commit_status)})` : 'never run'} · ${config ? `${config} config value${config === 1 ? '' : 's'}` : 'recipe defaults'}</span>`;
      const title = dishLabel(d);
      const recipeName = d.name && d.name !== nameFor(d.recipe_id) ? nameFor(d.recipe_id) : '';
      if (inWorkspace) return workspaceRow({ section: 'dish', id, title, recipe: recipeName, armed: state, label, summary, meta });
      return `<li class="dish-row" ${AUTOMATION_ROUTE_ROW_ATTR}="dish:${e(id)}" data-armed="${state}">
        <button type="button" class="dish-open" ${ACTION_ATTR}="detail:dish" ${ROW_ID_ATTR}="${e(id)}"
          aria-label="${e(`Details ${dishIdentity(d)} · ${label} · ${summary}`)}">
          <span class="dish-heading"><strong>${e(title)}</strong>
            <span ${AUTOMATION_ROUTE_STATE_ATTR} data-armed="${state}">${e(label)}</span>
            <span class="dish-disclosure">Details <span aria-hidden="true">→</span></span>
          </span>
          ${recipeName ? `<span class="dish-recipe">${e(recipeName)}</span>` : ''}
        </button>
        <div class="dish-description"><span class="dish-next">${e(summary)}</span>
          <span class="dish-meta">${meta}</span></div>${dishControls(d)}</li>`;
    });
  };

  // A manual pause preserves the previous dispatch error. Neither it nor
  // the enabled bit tells us who stopped the trigger.
  const triggerState = (t: EventTrigger) => t.enabled ? 'on' : 'off';
  const triggerStateLabel = (t: EventTrigger) => t.enabled ? 'On' : 'Off';
  const triggerOrigin = (t: EventTrigger) => t.origin === 'recipe' ? 'From recipe' : 'Manual';
  const triggerSubject = (t: EventTrigger) =>
    `${targets.get(t.trigger_id)!.label} · ${nameFor(t.recipe_id)} · ${triggerOrigin(t)}`;
  const triggerActivity = (t: EventTrigger) => t.last_fired_at === null ? 'Never fired' : `Last fired ${formatDateTime(t.last_fired_at)}`;
  const triggerVisible = (t: EventTrigger): boolean =>
    busyVerbFor('event_trigger', t.trigger_id) !== undefined
    || (matchesFilter(t.recipe_id) && (originFilter === 'all' || t.origin === originFilter)
      && (statusFilter === 'tripped' ? !!t.last_error
        : statusFilter === 'waiting' ? t.preapproval?.execution_status === 'held' || t.preapproval?.execution_status === 'in_doubt'
        : matchesStatus(triggerState(t))));

  const triggerItems = (): RuleItem[] =>
    triggers.filter((t) => matchesFilter(t.recipe_id)).map(triggerItem);

  const triggerStart = (trigger: EventTrigger) => RunModal.describeMailFactTrigger(trigger, mailFactTemplates, mailFactTypes);

  const triggerItem = (t: EventTrigger): RuleItem => {
      const armed = triggerState(t);
      const fromRecipe = t.origin === 'recipe';
      // D-315 — a trigger on facts read from mail says what it watches in
      // words: its kind, values, "only when" and template.
      const fact = triggerStart(t);
      return { recipe_id: t.recipe_id, dish_id: t.dish_id ?? null, armed, lastError: t.last_error, html: renderRow({
        section: 'event_trigger',
        ...(activeSection === 'all' ? { overviewLabel: 'Trigger' } : {
          triggerTarget: { ...targets.get(t.trigger_id)!, subject: triggerSubject(t) },
          mutationError: triggerMutationErrors.get(t.trigger_id),
        }),
        rule_id: t.trigger_id,
        title: nameFor(t.recipe_id),
        titleHref: recipeHref(t.recipe_id),
        armed,
        stateLabel: triggerStateLabel(t),
        // Any other trigger in words too — its filter included ("when a
        // calendar invite arrives", not `data.file.received.*.created` beside
        // `record.mime_type = text/calendar`). The raw pattern and filter stay
        // on its Details.
        detail: fact !== null
          ? `<span>on ${e(fact)}</span>`
          : `<span>when ${e(eventTriggerInWords(t))}</span>`,
        meta: [
          triggerOrigin(t),
          triggerActivity(t),
          // Authoring sugar — surface the compiled changed-fields gate so
          // governance reads WHAT narrows a row, not just its pattern.
          ...(fact === null && t.fields && t.fields.length > 0 ? [`when ${t.fields.join(' / ')} changes`] : []),
        ],
        error: t.last_error ? `Last error · ${t.last_error}` : null,
        toggleTo: !t.enabled,
        toggleLabel: t.enabled ? 'Pause' : 'Resume',
        canDelete: !fromRecipe,
        // R21 — the backing poll loop's status, inline (dissolved Watches).
        extra: pollStatusBlock(t),
        canDetail: true,
        busy: busy.has(t.trigger_id),
        busyVerb: busyVerbFor('event_trigger', t.trigger_id),
        confirmingDelete: confirmingDeleteFor('event_trigger', t.trigger_id),
        ...(t.preapproval ? { preapproval: t.preapproval } : {}),
      }) };
    };

  // ── R21: Watches DISSOLVED — a poll loop is runtime infra UNDER a
  // trigger, not a peer section. Each trigger row carries its backing
  // poll status INLINE; poll loops no rendered trigger row claims render
  // as a residual group after the trigger rows. Push sources (webhook /
  // messenger / reception) left this surface — their config + status
  // live at the Connection / Reception boundary (R21 lock). ──

  /** Shared watch display classification (treemap §4 status set —
   *  Covered-by-sync / Tripped / Paused / Polling / Baselining / Idle). */
  const watchDisplay = (w: WatchStatusEntry): {
    armed: ArmedState;
    stateLabel: string;
    toggleLabel: string;
  } => {
    const tripped = !w.enabled && w.consecutive_failures > 0;
    return {
      armed: w.active ? 'on' : tripped ? 'tripped' : 'off',
      stateLabel: w.deferred_to === 'reconciler'
        ? 'Covered by sync'
        : !w.enabled
          ? tripped
            ? `Tripped (${counted(w.consecutive_failures, 'failure')})`
            : 'Paused'
          : w.active
            ? w.baselined
              ? 'Polling'
              : 'Baselining'
            : 'Idle',
      // A tripped watch re-arms with the same "turn it on" gesture
      // (enable clears the failure counter server-side).
      toggleLabel: w.enabled ? 'Pause' : tripped ? 'Re-arm' : 'Resume',
    };
  };

  /** mcp-resource watches key `entity` to a base64url-encoded uri —
   *  decode it to a readable label. Escaped by every consumer. */
  const watchTitle = (w: WatchStatusEntry): string =>
    w.source_id === MCP_RESOURCE_POLL_SOURCE_ID
      ? `MCP resource ${decodeMcpResourceUri(w.entity) ?? w.entity} — ${w.connection_name}`
      : `${w.vendor} ${w.entity} — ${w.connection_name}`;

  /** The poll loops backing one trigger. Join = the watch's refcount
   *  (`subscriber_recipe_ids` lists the recipes whose ENABLED trigger
   *  rows demand the key), refined by the trigger's own pattern when the
   *  recipe demands several keys (the pattern names the vendor.entity —
   *  or, for mcp-resource keys, embeds the encoded entity). A pattern
   *  the refinement can't place keeps every candidate (over-showing a
   *  status line beats hiding a tripped loop). */
  /** SEGMENT-bounded containment — the needle must end at a `.` segment
   *  boundary or the end of the pattern (codex R21 MEDIUM: a bare
   *  `includes` let a `deal` watch attach to a `deal_note` trigger). */
  const patternHasSegment = (pattern: string, needle: string): boolean =>
    pattern.includes(`${needle}.`) || pattern.endsWith(needle);

  const watchesForTrigger = (t: EventTrigger): WatchStatusEntry[] => {
    if (errors.watches !== undefined) return [];
    const candidates = watches.filter((w) =>
      w.subscriber_recipe_ids.includes(t.recipe_id),
    );
    if (candidates.length <= 1) return candidates;
    const refined = candidates.filter(
      (w) =>
        patternHasSegment(t.pattern, `.${w.vendor}.${w.entity}`)
        || patternHasSegment(t.pattern, `.${w.entity}`),
    );
    return refined.length > 0 ? refined : candidates;
  };

  /** One trigger row's inline backing-poll status block. The controls
   *  reuse the delegated `watch` action namespace (`toggle:watch` /
   *  `run:watch` + the watch_key as rule id) — the same mutation path
   *  the old section rows used. */
  const pollStatusBlock = (t: EventTrigger): string =>
    watchesForTrigger(t)
      .map((w) => {
        const d = watchDisplay(w);
        return `
          <div class="automation-poll" ${AUTOMATION_ROUTE_POLL_ATTR}="${e(w.watch_key)}" data-armed="${d.armed}">
            <span class="automation-poll-state" data-armed="${d.armed}">${e(d.stateLabel)}</span>
            <span>${e(watchTitle(w))} · every ${e(formatInterval(w.effective_interval_ms))} · last poll ${e(formatDateTime(w.last_poll_at))}${w.last_status ? ` (${e(w.last_status)})` : ''}</span>
            ${w.last_error ? `<span class="automation-row-error">${e(w.last_error)}</span>` : ''}
            <button type="button" class="automation-button automation-button--small"
              ${ACTION_ATTR}="toggle:watch:${!w.enabled ? 'on' : 'off'}"
              ${ROW_ID_ATTR}="${e(w.watch_key)}"${mutationBusyAttrs('watch', w.watch_key, 'toggle')}>${e(
                mutationToggleLabel('watch', w.watch_key, d.toggleLabel, !w.enabled),
              )}</button>
            ${w.active && opts.watchRunNowCaller !== undefined
              ? `<button type="button" class="automation-button automation-button--small"
                  ${ACTION_ATTR}="run:watch"
                  ${ROW_ID_ATTR}="${e(w.watch_key)}"${mutationBusyAttrs('watch', w.watch_key, 'run')}>${busyVerbFor('watch', w.watch_key) === 'run' ? 'Running…' : 'Run now'}</button>`
              : ''}
          </div>`;
      })
      .join('');

  /** Poll loops no rendered trigger row claims (e.g. every demanding
   *  trigger is paused, so the refcount dropped them) — a residual group
   *  after the trigger rows, so a tripped or still-running loop never
   *  disappears from governance view. */
  const residualWatchRows = (visible = triggers.filter(triggerVisible)): string[] => {
    if (errors.watches !== undefined) return [];
    const claimed = new Set<string>();
    for (const t of visible) {
      // Only a trigger row that actually RENDERS claims its watches —
      // a filtered-out row's watch falls through to the residual group
      // (where the status filter applies to the WATCH's own state).
      for (const w of watchesForTrigger(t)) claimed.add(w.watch_key);
    }
    return watches
      .filter(
        (w) =>
          !claimed.has(w.watch_key)
          && (recipeFilter === null
            || w.subscriber_recipe_ids.includes(recipeFilter))
          && (matchesStatus(watchDisplay(w).armed) || (statusFilter === 'tripped' && !!w.last_error)),
      )
      .map((w) => {
        const d = watchDisplay(w);
        const subscribers = w.subscriber_recipe_ids
          .map((id) => `<a href="${e(recipeHref(id))}">${e(nameFor(id))}</a>`)
          .join(', ');
        return renderRow({
          section: 'watch',
          rule_id: w.watch_key,
          title: watchTitle(w),
          armed: d.armed,
          stateLabel: d.stateLabel,
          detail: `<span>poll loop · every ${e(formatInterval(w.effective_interval_ms))}</span>`
            + (subscribers.length > 0 ? `<span>for ${subscribers}</span>` : ''),
          meta: [
            `last poll ${formatDateTime(w.last_poll_at)}${w.last_status ? ` (${w.last_status})` : ''}`,
          ],
          error: w.last_error,
          toggleTo: !w.enabled,
          toggleLabel: d.toggleLabel,
          canDelete: false,
          // Run-Now only where the server would accept it (armed loop);
          // paused / deferred / idle rows keep the action hidden rather
          // than render a button that 409s.
          canRunNow: w.active && opts.watchRunNowCaller !== undefined,
          busy: busy.has(w.watch_key),
          busyVerb: busyVerbFor('watch', w.watch_key),
          confirmingDelete: false,
        });
      });
  };

  const timerSubject = (a: AutoRunStatusEntry) => {
    const dish = a.dish_id ? dishes.find(d => d.dish_id === a.dish_id && d.recipe_id === a.recipe_id) : undefined;
    const recipe = recipeEntries?.find(entry => entry.recipe_id === a.recipe_id)?.recipe;
    const overlay = dish?.inherited_config
      ? { ...dish.inherited_config, ...dish.config_overlay } : dish?.config_overlay ?? a.config_overlay;
    return { dish, recipe, overlay, timeZone: opts.serverTimeZone?.(), last: dish && dishLastRuns[dish.dish_id],
      missingDish: !!a.dish_id && !!opts.dishesListCaller && (!dish || errors.dishes !== undefined),
      missingRecipe: !!opts.recipeEntriesCaller && (!recipe || recipeEntriesError !== null),
      stale: errors.auto_run !== undefined };
  };

  const timerInfo = (timer: AutoRunStatusEntry) => timerView(timer, timerSubject(timer));

  const autoRunCadence = (a: AutoRunStatusEntry): string => timerInfo(a).cadence;

  const autoRunItems = (): RuleItem[] =>
    autoRun
      .filter((a) => matchesFilter(a.recipe_id))
      .map((a): RuleItem => {
        const t = timerInfo(a);
        const { armed, label, id } = t;
        return { recipe_id: a.recipe_id, dish_id: a.dish_id ?? null, armed, html: renderRow({
          section: 'auto_run',
          ...(activeSection === 'all' ? { overviewLabel: 'Timer' } : {}),
          rule_id: id,
          title: t.title,
          titleHref: recipeHref(a.recipe_id),
          armed,
          stateLabel: label,
          detail: `<span>${e(t.cadence)}</span>`,
          meta: [
            t.at === null ? t.next : `${t.nextLabel.toLowerCase()} ${formatDateTime(t.at)}`,
            `last ${formatDateTime(a.last_finished_at)}`,
          ],
          error: a.last_failure_reason,
          toggleTo: t.toggleTo,
          ...(t.canToggle && { toggleLabel: t.action }),
          canDelete: false,
          canDetail: true,
          ...(a.preapproval ? { preapproval: a.preapproval } : {}),
          busy: busy.has(id),
          busyVerb: busyVerbFor('auto_run', id),
          confirmingDelete: false,
        }) };
      });

  // ── D-319 §5.4 — the one list, and "Coming up" ────────────────────

  /** A dish's last run, as its line says it. */
  const lastRunText = (dish_id: string): string => {
    const last = dishLastRuns[dish_id];
    if (last === undefined) return 'never run';
    const when = formatDateTime(last.started_at);
    return last.commit_status === 'succeeded' ? `✓ ${when}`
      : last.commit_status === 'failed' ? `✗ ${when}`
        : last.commit_status === 'awaiting_approval' ? `waiting for you since ${when}`
          : `${last.commit_status} ${when}`;
  };

  // ── D-410 slice 4a — an AI automation on its dish's line ──────────

  /** Read where its AI may run, once. A read that failed is tried again on the page's next read (`loadAll` clears
   *  it), never from here: called while drawing, a retry here would draw and read again for as long as it fails. */
  const ensureAiModels = (): void => {
    const read = opts.aiAutomationModels;
    if (read === undefined || aiModels !== null) return;
    aiModels = 'reading';
    void read().then(
      (choices) => { if (!disposed) { aiModels = choices; render(); } },
      () => { if (!disposed) { aiModels = 'unavailable'; render(); } },
    );
  };

  /** A dish's AI automation block, when its recipe declares support, or the dish already holds one (a recipe the
   *  page has not read yet). */
  /** D-410 part 5c, step 4a — a Booking automation's view of where it books: the app picked and not saved, and what that
   *  app (or the one it books on) can book, read as it is shown. Step 2b — and one picking per case. */
  const bookingViewOf = (dish: Dish, interview = false): Pick<AiAutomationLineView, 'bookingPick' | 'bookingTypes' | 'interviewPick' | 'interviewTypes'> => {
    const settings = dish.ai_automation;
    // Part 5c, step 2b — or one picking per case, where where it books is the owner's to add.
    if (settings === undefined || (interview ? !settings.hiring : !aiAutomationCanBook(aiAutomationPlaybookPickOf(settings)))) return {};
    const pending = interview ? aiInterviewPick : aiBookingPick;
    const pick = pending?.dish_id === dish.dish_id ? pending : undefined;
    const app = pick?.app ?? (interview ? settings.hiring?.interview : settings.booking)?.app;
    if (app === undefined) return {};
    ensureBookingTypes(dish.dish_id, app);
    const types = aiBookingTypes.get(`${dish.dish_id}\n${app}`);
    if (interview) return { ...(pick ? { interviewPick: { app: pick.app } } : {}), ...(types ? { interviewTypes: types } : {}) };
    return { ...(pick !== undefined ? { bookingPick: { app: pick.app } } : {}), ...(types !== undefined ? { bookingTypes: types } : {}) };
  };

  /** D-410 slice 12b, its fourth part — a mail automation's view of where its invoice reminders go from, for its own page:
   *  the mailboxes read for it while it is switched over (its controls write only then), and the automation that
   *  reminds instead. */
  const reminderViewOf = (dish: Dish): Pick<AiAutomationLineView, 'reminderMailboxes' | 'remindedBy'> => {
    if (dish.ai_automation?.switched_over !== true || opts.aiAutomationReminderMailboxesCaller === undefined) return {};
    ensureReminderMailboxes(dish.dish_id);
    const read = aiReminderMailboxes.get(dish.dish_id);
    if (read === undefined) return {};
    const by = typeof read === 'object' && read.reminded_by !== undefined
      ? dishes.find((other) => other.dish_id === read.reminded_by) : undefined;
    return { reminderMailboxes: read, ...(by !== undefined ? { remindedBy: dishTitle(by) } : {}) };
  };

  const aiAutomationLine = (
    dish: Dish,
    recipe: ServerRecipeListEntry['recipe'] | undefined,
    called: string,
  ): AiAutomationLineView | undefined => {
    const works = recipe !== undefined ? recipeAiAutomationWorks(recipe)
      : dish.ai_automation === undefined ? undefined : aiWorksOfSettings(dish.ai_automation);
    if (works === undefined || !aiWorksKnown(dish)) return undefined;
    // D-410 part 5d, step 4b — a paid-documents automation runs no model: none is read, none chosen. Slice 12d — nor a
    // store-orders one.
    if (aiAutomationUsesModel(works)) ensureAiModels();
    return {
      dish_id: dish.dish_id,
      ...(works !== 'mail' ? { works } : {}),
      ...(works === 'discord' && isDiscordSnowflake(dish.config_overlay?.channel_id)
        ? { discordChannel: dish.config_overlay.channel_id } : {}),
      called,
      settings: dish.ai_automation,
      models: aiModels === null || aiModels === 'reading' ? (opts.aiAutomationModels === undefined ? 'unavailable' : 'reading')
        : aiModels,
      open: aiOpen?.dish_id === dish.dish_id && aiAutomationOpenFits(aiOpen.open, dish.ai_automation) ? aiOpen.open : null,
      busy: busy.has(dish.dish_id),
      canChange: opts.dishesUpdateCaller !== undefined,
      ...(works !== 'comments' && works !== 'discord' && opts.aiAutomationAutoCallers !== undefined ? { autoSwitch: true } : {}),
      ...(aiLeadCrmPick?.dish_id === dish.dish_id
        ? { leadCrmPick: { create: aiLeadCrmPick.create, emails: aiLeadCrmPick.emails } } : {}),
      // D-410 part 5c, step 4a — where a Booking automation books, and what its app can book, read as it is shown.
      ...bookingViewOf(dish),
      ...bookingViewOf(dish, true),
      ...(aiDiscountTyped?.dish_id === dish.dish_id ? { discountTyped: aiDiscountTyped.typed } : {}),
      ...(opts.aiAutomationPriceCallers !== undefined
        ? { price: { canPickEmail: !!opts.aiAutomationPriceCallers.emails, ...(aiPrice.get(dish.dish_id) ?? {}), ...(aiPriceRecipes !== undefined ? { recipes: aiPriceRecipes } : {}) } }
        : {}),
    };
  };

  /** Write a dish's AI automation: its whole setting, as the server keeps it, with the one change. `settled` runs once
   *  the page has read the dishes again after it, whether it was written or not. */
  const changeAiAutomation = (dish_id: string, change: AiAutomationChange, settled?: () => void): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const update = opts.dishesUpdateCaller;
    if (dish === undefined || update === undefined) return;
    if (change.kind === 'switch-over' || change.kind === 'switch-back') aiOpen = null;
    const written = runMutation(dish_id, 'dish', () => update({ dish_id, ai_automation: nextAiAutomation(dish.ai_automation, change) }));
    void (settled !== undefined ? written.finally(settled) : written);
  };

  /** Switch back's warning: what the dish's pre-approvals would let it do again, read from each of its triggers
   *  (ruling 15). A read that fails says so, and never reads as none. */
  const openSwitchBack = (dish_id: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish === undefined) return;
    const call = opts.preapprovalChoicesCaller;
    const seq = ++aiOpenSeq;
    if (call === undefined) {
      aiOpen = { dish_id, open: { kind: 'switch-back', preapprovals: { state: 'failed' } } };
      render();
      return;
    }
    aiOpen = { dish_id, open: { kind: 'switch-back', preapprovals: { state: 'reading' } } };
    render();
    const refs: Array<{ readonly kind: TriggerPreapprovalKind; readonly trigger: TriggerPreapprovalTrigger }> = [
      ...triggers.filter((row) => row.dish_id === dish_id)
        .map((row) => ({ kind: 'event_trigger' as const, trigger: { kind: 'event_trigger' as const, trigger_id: row.trigger_id } })),
      ...schedules.filter((row) => row.dish_id === dish_id)
        .map((row) => ({ kind: 'schedule' as const, trigger: { kind: 'schedule' as const, schedule_id: row.schedule_id } })),
      ...(autoRun.some((row) => row.dish_id === dish_id)
        ? [{ kind: 'auto_run' as const, trigger: { kind: 'auto_run' as const, dish_id } }] : []),
    ];
    void Promise.all(refs.map(async (ref) => {
      const { recipes } = await call({ trigger: ref.trigger });
      return recipes.flatMap((choice) => choice.preapprovals.map((view: TriggerPreapprovalView) => ({ kind: ref.kind, view })));
    })).then(
      (read) => {
        if (disposed || seq !== aiOpenSeq || aiOpen?.dish_id !== dish_id) return;
        aiOpen = { dish_id, open: { kind: 'switch-back', preapprovals: { state: 'read', lines: preapprovalsOpened(read.flat(), dish.recipe_id) } } };
        render();
      },
      () => {
        if (disposed || seq !== aiOpenSeq || aiOpen?.dish_id !== dish_id) return;
        aiOpen = { dish_id, open: { kind: 'switch-back', preapprovals: { state: 'failed' } } };
        render();
      },
    );
  };

  /** D-410 slice 10, part 4 — an Auto panel's review (`ai_automation.auto.review`), read as it opens, and again after a
   *  switch refused because what it would do moved since (`moved`). A late answer for a panel closed or reopened
   *  meanwhile is dropped. A read that fails says so, and one from a server that has no such rpc (`unknown_method`)
   *  says it needs a newer one: a server whose service is not connected has the rpc, so it only failed. */
  const readAutoReview = (dish_id: string, kind: 'auto-on' | 'auto-off', moved = false): void => {
    const call = opts.aiAutomationAutoCallers?.review;
    if (call === undefined) return;
    const seq = ++aiOpenSeq;
    const again = moved ? { moved: true as const } : {};
    aiOpen = { dish_id, open: { kind, review: { state: 'reading', ...again } } };
    render();
    void call({ automation_id: dish_id }).then(
      (review) => {
        if (disposed || seq !== aiOpenSeq || aiOpen?.dish_id !== dish_id) return;
        aiOpen = { dish_id, open: { kind, review: { state: 'read', review, ...again } } };
        render();
      },
      (err: unknown) => {
        if (disposed || seq !== aiOpenSeq || aiOpen?.dish_id !== dish_id) return;
        const newer = classifyRpcError(err).code === 'unknown_method';
        aiOpen = { dish_id, open: { kind, review: { state: 'failed', ...(newer ? { newer: true as const } : {}) } } };
        render();
      },
    );
  };

  /** D-410 slice 10, part 4 — the panel open for a dish, closed once its write is done unless the owner closed or
   *  replaced it meanwhile (`seq`, as the panel was when its confirm was pressed). */
  const closeAiOpen = (dish_id: string, seq: number): void => {
    if (disposed || seq !== aiOpenSeq || aiOpen?.dish_id !== dish_id) return;
    ++aiOpenSeq;
    aiOpen = null;
  };

  /** D-410 slice 10, part 4 — Switch Auto on, from the review its panel shows: it sends what that review showed
   *  (`review_digest`), so nothing is switched on from a review still reading, one that failed, or one replaced. Refused
   *  because what it would do moved since, the panel reads it again and says so. Switched on, or refused otherwise, the
   *  panel closes, and a refusal is said where the page says a dish's (`runMutation`). */
  const confirmAutoOn = (dish_id: string): void => {
    const open = aiOpen?.dish_id === dish_id ? aiOpen.open : null;
    const call = opts.aiAutomationAutoCallers?.switchOn;
    if (open?.kind !== 'auto-on' || open.review.state !== 'read' || call === undefined) return;
    const { review_digest } = open.review.review;
    const seq = aiOpenSeq;
    void runMutation(dish_id, 'dish', async () => {
      try {
        await call({ automation_id: dish_id, review_digest });
      } catch (err) {
        const said = classifyRpcError(err);
        if (said.code === 'conflict' && said.copy === AI_AUTOMATION_AUTO_REVIEW_MOVED) {
          if (!disposed && seq === aiOpenSeq && aiOpen?.dish_id === dish_id) readAutoReview(dish_id, 'auto-on', true);
          return;
        }
        closeAiOpen(dish_id, seq);
        throw err;
      }
      closeAiOpen(dish_id, seq);
    });
  };

  /** D-410 slice 10, part 4 — Turn off Auto, from its panel, whether or not the rules it ends were read yet: it only
   *  tightens. Done or refused, the panel closes, and a refusal is said where the page says a dish's. */
  const confirmAutoOff = (dish_id: string): void => {
    const open = aiOpen?.dish_id === dish_id ? aiOpen.open : null;
    const call = opts.aiAutomationAutoCallers?.turnOff;
    if (open?.kind !== 'auto-off' || call === undefined) return;
    const seq = aiOpenSeq;
    void runMutation(dish_id, 'dish', async () => {
      try {
        await call({ automation_id: dish_id });
      } finally {
        closeAiOpen(dish_id, seq);
      }
    });
  };

  /** A press on the block; true when it was one. */
  const onAiAutomationAction = (action: string, dish_id: string): boolean => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (!(Object.values(AI_AUTOMATION_ACTIONS) as string[]).includes(action)) return false;
    if (dish === undefined) return true;
    const current = dish.ai_automation;
    switch (action) {
      case AI_AUTOMATION_ACTIONS.pause: changeAiAutomation(dish_id, { kind: 'pause' }); break;
      case AI_AUTOMATION_ACTIONS.resume: changeAiAutomation(dish_id, { kind: 'resume' }); break;
      case AI_AUTOMATION_ACTIONS.switchOver: {
        ++aiOpenSeq;
        // The model it was switched back with is where the list starts, unless it is no longer set up.
        const kept = current?.model_source_id;
        const model = kept === undefined || (Array.isArray(aiModels) && !aiModels.some((choice) => choice.id === kept)) ? '' : kept;
        aiOpen = { dish_id, open: { kind: 'switch-over', model } };
        render();
        break;
      }
      case AI_AUTOMATION_ACTIONS.switchOverConfirm: {
        const open = aiOpen?.dish_id === dish_id ? aiOpen.open : null;
        // D-410 part 5d, step 4b — a paid-documents automation switches over with no model to choose; slice 12d, a
        // store-orders one too.
        if (open?.kind === 'switch-over' && !aiAutomationUsesModel(aiWorksOf(dish))) changeAiAutomation(dish_id, { kind: 'switch-over' });
        else if (open?.kind === 'switch-over' && open.model !== '') {
          const discord = aiWorksOf(dish) === 'discord';
          const channel = dish.config_overlay?.channel_id;
          if (!discord || isDiscordSnowflake(channel)) changeAiAutomation(dish_id, {
            kind: 'switch-over', model: open.model, ...(discord ? { discordChannel: channel as string } : {}),
          });
        }
        break;
      }
      case AI_AUTOMATION_ACTIONS.switchBack: openSwitchBack(dish_id); break;
      case AI_AUTOMATION_ACTIONS.switchBackConfirm: {
        const open = aiOpen?.dish_id === dish_id ? aiOpen.open : null;
        if (open?.kind === 'switch-back' && open.preapprovals.state !== 'reading') changeAiAutomation(dish_id, { kind: 'switch-back' });
        break;
      }
      case AI_AUTOMATION_ACTIONS.cancel:
        ++aiOpenSeq;
        aiOpen = null;
        render();
        break;
      // D-410 slice 10, part 4 — Auto: its review, then its switch; Turn off Auto, after what it ends.
      case AI_AUTOMATION_ACTIONS.autoOn: readAutoReview(dish_id, 'auto-on'); break;
      case AI_AUTOMATION_ACTIONS.autoOnConfirm: confirmAutoOn(dish_id); break;
      case AI_AUTOMATION_ACTIONS.autoOff: readAutoReview(dish_id, 'auto-off'); break;
      case AI_AUTOMATION_ACTIONS.autoOffConfirm: confirmAutoOff(dish_id); break;
      // D-410 part 5b, step 4 — a CRM picked for its leads, saved once the owner says whether it emails new leads.
      case AI_AUTOMATION_ACTIONS.leadCrmConfirm: {
        const pick = aiLeadCrmPick?.dish_id === dish_id ? aiLeadCrmPick : null;
        if (pick === null || pick.emails === null) break;
        const crm = { create: pick.create, emails_new_leads: pick.emails };
        const interaction = routeInteractions;
        // The pick stays until the page reads it back saved, so the list never shows the CRM it had meanwhile; one
        // that was not saved stays beside why, to save again or cancel. Saved, its buttons go: the owner is moved to
        // where its leads go, unless they moved first.
        changeAiAutomation(dish_id, { kind: 'lead-crm', crm }, () => {
          const now = dishes.find((candidate) => candidate.dish_id === dish_id)?.ai_automation?.sales?.crm;
          if (aiLeadCrmPick === pick && now?.create === crm.create && now.emails_new_leads === crm.emails_new_leads) {
            aiLeadCrmPick = null;
            if (interaction === routeInteractions) aiFocusRequest = { attr: AI_AUTOMATION_LEAD_CRM_ATTR, dish_id, value: null };
          }
          if (!disposed) render();
        });
        break;
      }
      case AI_AUTOMATION_ACTIONS.leadCrmCancel:
        if (aiLeadCrmPick?.dish_id === dish_id) {
          aiLeadCrmPick = null;
          aiFocusRequest = { attr: AI_AUTOMATION_LEAD_CRM_ATTR, dish_id, value: null };
        }
        render();
        break;
      // D-410 part 5e, step 1 — its prices.
      case AI_AUTOMATION_ACTIONS.priceOpen: {
        const { error: _error, ...view } = aiPrice.get(dish_id) ?? {};
        aiPrice.set(dish_id, { ...view, form: aiAutomationPriceFormOf(current?.sales?.price_source) });
        loadAiPriceRecipes();
        aiFocusRequest = { attr: AI_AUTOMATION_PRICE_FIELD_ATTR, dish_id, value: null, key: 'recipe' };
        render();
        break;
      }
      case AI_AUTOMATION_ACTIONS.priceCancel: {
        const { form: _form, ...view } = aiPrice.get(dish_id) ?? {};
        aiPrice.set(dish_id, view);
        aiButtonFocusRequest = { action: AI_AUTOMATION_ACTIONS.priceOpen, dish_id, held: routeInteractions };
        render();
        break;
      }
      case AI_AUTOMATION_ACTIONS.priceSearch: void findPriceEmails(dish_id); break;
      case AI_AUTOMATION_ACTIONS.priceTry: void tryAiPrice(dish_id, 'try'); break;
      case AI_AUTOMATION_ACTIONS.priceKeep: void tryAiPrice(dish_id, 'keep'); break;
      case AI_AUTOMATION_ACTIONS.priceRemove: removeAiPrice(dish_id); break;
      case AI_AUTOMATION_ACTIONS.largestTotalSave: saveAiLargestTotal(dish_id); break;
    }
    return true;
  };

  /** D-410 part 5e, step 1 — the owner's recipes a price may come from, read as a form opens: one saved since is there. */
  const loadAiPriceRecipes = (): void => {
    const callers = opts.aiAutomationPriceCallers;
    if (callers === undefined || aiPriceRecipes === 'reading') return;
    aiPriceRecipes = 'reading';
    void callers.recipes().then(
      ({ recipes }) => { if (!disposed) { aiPriceRecipes = recipes; render(); } },
      (err: unknown) => { if (!disposed) { aiPriceRecipes = { failed: messageForError(err) }; render(); } },
    );
  };

  /** …the form's recipe in the list read, if it is there. */
  const aiPriceRecipeOf = (form: AiAutomationPriceForm): OwnerCheckRecipeOption | undefined =>
    Array.isArray(aiPriceRecipes) ? aiPriceRecipes.find((recipe) => recipe.recipe_id === form.recipe_id) : undefined;

  /** …a field changed: a list as it is picked, drawn again; text as it is typed, kept and not drawn (the box shows it). */
  const findPriceEmails = async (dish_id: string): Promise<void> => {
    const find = opts.aiAutomationPriceCallers?.emails;
    const view = aiPrice.get(dish_id);
    const form = view?.form;
    if (!find || !form?.mail || form.working || form.mail.loading) return;
    const mail = { query: form.mail.query, loading: true, emails: [], warnings: [] };
    const { tried: _tried, error: _error, ...rest } = form;
    aiPrice.set(dish_id, { ...view, form: { ...rest, mail } });
    render();
    let result: PriceEmailChoices;
    try { result = await find(mail.query.trim()); }
    catch (error) { result = { emails: [], warnings: [messageForError(error)] }; }
    const now = aiPrice.get(dish_id);
    if (disposed || !now?.form || now.form.mail !== mail) return;
    aiPrice.set(dish_id, { ...now, form: { ...now.form, mail: { query: mail.query, ...result } } });
    aiFocusRequest = { attr: AI_AUTOMATION_PRICE_FIELD_ATTR, dish_id, value: null, key: result.emails.length ? 'email' : 'search' };
    render();
  };

  const onAiPriceField = (dish_id: string, field: AiAutomationPriceField, value: string, draw: boolean): void => {
    const view = aiPrice.get(dish_id) ?? {};
    if (field.kind === 'largest-currency' || field.kind === 'largest-amount') {
      const saved = dishes.find((candidate) => candidate.dish_id === dish_id)?.ai_automation?.sales?.largest_total;
      const typed = view.largest ?? { currency: saved?.currency ?? '', amount: saved?.amount ?? '' };
      aiPrice.set(dish_id, {
        ...view,
        largest: field.kind === 'largest-currency' ? { currency: value, amount: typed.amount } : { currency: typed.currency, amount: value },
      });
    } else if (view.form !== undefined && view.form.working === undefined) {
      const { error: _error, ...form } = view.form;
      aiPrice.set(dish_id, { ...view, form: aiAutomationPriceFormWith(form, field, value) });
      if (field.kind === 'sample' && value === 'mail') {
        void findPriceEmails(dish_id);
        return;
      }
    }
    if (draw) render();
  };

  /** …Try it, or Keep it: the server proves the recipe, runs it on the inputs and checks its price; keeping, it tries it
   *  again and keeps it only if that holds. Kept, the form closes and the page reads the dish back with it. */
  const tryAiPrice = async (dish_id: string, verb: 'try' | 'keep'): Promise<void> => {
    const callers = opts.aiAutomationPriceCallers;
    const view = aiPrice.get(dish_id);
    const form = view?.form;
    if (callers === undefined || view === undefined || form === undefined || form.working !== undefined || busy.has(dish_id)) return;
    const recipe = aiPriceRecipeOf(form);
    const draft = aiAutomationPriceDraftOf(form, recipe);
    const refuse = (error: string): void => {
      aiPrice.set(dish_id, { ...view, form: { ...form, error } });
      render();
    };
    if ('missing' in draft) { refuse(draft.missing); return; }
    if (form.mail && !form.mail.selected) {
      refuse('Choose an email to try the recipe on.');
      return;
    }
    if (verb === 'keep' && !aiAutomationPriceKeepable(form, recipe)) {
      refuse('Try it as it is now, and keep it once its price holds.');
      return;
    }
    const key = aiAutomationPriceFormKey(form, recipe);
    const inputs = aiAutomationPriceTryInputs(form);
    const request = { automation_id: dish_id, price_source: draft.draft,
      ...(form.mail?.selected ? { email: form.mail.selected } : Object.keys(inputs).length > 0 ? { inputs } : {}) };
    const { error: _error, ...clean } = form;
    const pending = { ...clean, working: verb };
    aiPrice.set(dish_id, { ...view, form: pending });
    render();
    /** The answer, onto the form as it is now: unless it was closed meanwhile. Undefined closes it. */
    const settle = (next: (was: AiAutomationPriceForm) => AiAutomationPriceForm | undefined): void => {
      const now = aiPrice.get(dish_id);
      if (disposed || now?.form !== pending) return;
      const { working: _working, ...was } = now.form;
      const after = next(was);
      if (after !== undefined) aiPrice.set(dish_id, { ...now, form: after });
      else {
        const { form: _form, ...closed } = now;
        aiPrice.set(dish_id, closed);
        aiButtonFocusRequest = { action: AI_AUTOMATION_ACTIONS.priceOpen, dish_id, held: routeInteractions };
      }
      render();
    };
    if (verb === 'try') {
      try {
        const result = await callers.tryIt(request);
        settle((was) => ({ ...was, tried: { key, result } }));
      } catch (err) {
        settle((was) => ({ ...was, error: messageForError(err) }));
      }
      return;
    }
    await runMutation(dish_id, 'dish', async () => {
      try {
        const set = await callers.keep(request);
        settle((was) => (set.kept ? undefined : { ...was, ...(set.tried !== undefined ? { tried: { key, result: set.tried } } : {}) }));
      } catch (err) {
        settle((was) => ({ ...was, error: messageForError(err) }));
      }
    });
  };

  /** …Take it away: its own write, as a price recipe is only kept by one. */
  const removeAiPrice = (dish_id: string): void => {
    const callers = opts.aiAutomationPriceCallers;
    const { error: _error, ...view } = aiPrice.get(dish_id) ?? {};
    if (callers === undefined || view.working === true || busy.has(dish_id)) return;
    aiPrice.set(dish_id, { ...view, working: true });
    aiButtonFocusRequest = { action: AI_AUTOMATION_ACTIONS.priceOpen, dish_id, held: routeInteractions };
    const done = (error?: string): void => {
      const { working: _working, error: _was, ...now } = aiPrice.get(dish_id) ?? {};
      aiPrice.set(dish_id, { ...now, ...(error !== undefined ? { error } : {}) });
    };
    void runMutation(dish_id, 'dish', async () => {
      try {
        await callers.keep({ automation_id: dish_id, price_source: null });
        done();
      } catch (err) {
        done(messageForError(err));
      }
    });
  };

  /** …Save the largest total: as typed, blank for none; one typed that is not a total stays as typed, saying what one is.
   *  Saved, the boxes show it as the server keeps it; not saved, what was typed stays, to save again. */
  const saveAiLargestTotal = (dish_id: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const view = aiPrice.get(dish_id) ?? {};
    const typed = view.largest;
    const saved = dish?.ai_automation?.sales?.largest_total;
    if (dish === undefined || opts.dishesUpdateCaller === undefined || view.working === true || busy.has(dish_id)) return;
    const read = typed === undefined ? { largest: saved } : readAiAutomationLargestTotal(typed.currency, typed.amount);
    if (read === null) {
      aiPrice.set(dish_id, { ...view, largest: { ...typed!, problem: AI_AUTOMATION_LARGEST_TOTAL_INVALID } });
      render();
      return;
    }
    if (sameAiAutomationLargestTotal(read.largest, saved)) {
      const { largest: _typed, ...unchanged } = view;
      aiPrice.set(dish_id, unchanged);
      render();
      return;
    }
    aiPrice.set(dish_id, { ...view, working: true });
    changeAiAutomation(dish_id, { kind: 'largest-total', largest: read.largest }, () => {
      const { working: _working, largest: _typed, ...now } = aiPrice.get(dish_id) ?? {};
      const kept = dishes.find((candidate) => candidate.dish_id === dish_id)?.ai_automation?.sales?.largest_total;
      aiPrice.set(dish_id, sameAiAutomationLargestTotal(kept, read.largest) || typed === undefined
        ? now : { ...now, largest: { currency: typed.currency, amount: typed.amount } });
      if (!disposed) render();
    });
  };

  /** The model list moved: a dish switched over runs on it from its next email; the switch-over panel keeps it. */
  const onAiAutomationModel = (dish_id: string, value: string): void => {
    if (!isChatModelSourceId(value)) return;
    const open = aiOpen?.dish_id === dish_id ? aiOpen.open : null;
    if (open?.kind === 'switch-over') {
      aiOpen = { dish_id, open: { kind: 'switch-over', model: value } };
      render();
      return;
    }
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true || dish.ai_automation.model_source_id === value) return;
    changeAiAutomation(dish_id, { kind: 'model', model: value });
  };

  /** D-410 part 5a — what an AI automation answers: sent at once, as where its AI runs is. */
  /** D-410 slice 12a, part 4 — its follow-ups on or off (ruling 29), only while it is switched over, as its other settings;
   *  a box already as the dish keeps it sends nothing. */
  const onAiAutomationFollowsUp = (dish_id: string, on: boolean): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    if ((dish.ai_automation.follows_up === true) === on) return;
    changeAiAutomation(dish_id, { kind: 'follows-up', on });
  };

  /** D-410 slice 12c, its fourth part — its errands on or off (ruling 30), only while it is switched over, as its other
   *  settings; a box already as the dish keeps it sends nothing. */
  const onAiAutomationHandlesErrands = (dish_id: string, on: boolean): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    if ((dish.ai_automation.handles_errands === true) === on) return;
    changeAiAutomation(dish_id, { kind: 'handles-errands', on });
  };

  /** D-410 slice 12b, its fourth part — its invoice reminders off, or on from a mailbox, only while it is switched over,
   *  as its other settings; a choice already as the dish keeps it sends nothing. Its mailboxes are read again with the
   *  page's read after the write (its triggers): which automation reminds, and what holds the one chosen, may change. */
  const onAiAutomationRemindsInvoices = (dish_id: string, value: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    const from = value === '' ? undefined : value;
    if (dish.ai_automation.reminds_invoices?.from === from) return;
    changeAiAutomation(dish_id, { kind: 'reminds-invoices', from });
  };

  const onAiAutomationPlaybook = (dish_id: string, value: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (!isAiAutomationPlaybookPick(value) || dish?.ai_automation?.switched_over !== true) return;
    if (aiAutomationPlaybookPickOf(dish.ai_automation) === value) return;
    changeAiAutomation(dish_id, { kind: 'playbook', playbook: value });
  };

  /** D-410 part 5a — a box of what a lead needs: the readings ticked after it, never none. A box the page held ticked
   *  that a stale page let go is drawn ticked again, and nothing is sent. */
  const onAiAutomationLeadNeed = (dish_id: string, value: string, ticked: boolean): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (!isSalesLeadVariable(value) || dish?.ai_automation?.switched_over !== true) return;
    const was = aiAutomationSalesRequired(dish.ai_automation);
    const required = ticked ? [...was.filter((name) => name !== value), value] : was.filter((name) => name !== value);
    if (required.length === 0) {
      render();
      return;
    }
    if (required.length === was.length && required.every((name) => was.includes(name))) return;
    changeAiAutomation(dish_id, { kind: 'lead-needs', required });
  };

  /** D-410 part 5b, step 4 — where a sales automation's leads go. A task in Recued is sent at once. A CRM waits for the
   *  owner's answer to whether it emails new leads, which its question starts without; the CRM it has, picked again, is
   *  no change. Anything that is no choice is drawn back as it was. */
  const onAiAutomationLeadCrm = (dish_id: string, value: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    const saved = dish.ai_automation.sales?.crm;
    if (aiLeadCrmPick?.dish_id === dish_id) aiLeadCrmPick = null;
    if ((value !== '' && !isAiAutomationLeadCrmCreate(value)) || (value === '' ? saved === undefined : saved?.create === value)) {
      render();
      return;
    }
    if (value === '') {
      changeAiAutomation(dish_id, { kind: 'lead-crm', crm: undefined });
      return;
    }
    aiLeadCrmPick = { dish_id, create: value, emails: null };
    render();
  };

  /** D-410 part 5c, step 4a — the app a Booking automation books on: kept as picked until what it books there is chosen,
   *  which saves both; "Choose an app" takes the setting away. */
  const onAiAutomationBookingApp = (dish_id: string, value: string, interview = false): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    const saved = interview ? dish.ai_automation.hiring?.interview : dish.ai_automation.booking;
    if (interview) aiInterviewPick = null;
    else if (aiBookingPick?.dish_id === dish_id) aiBookingPick = null;
    if (value === '') {
      if (saved !== undefined) changeAiAutomation(dish_id, { kind: interview ? 'interview' : 'booking', booking: undefined });
      else render();
      return;
    }
    if (!isAiAutomationBookingApp(value)) {
      render();
      return;
    }
    if (interview) aiInterviewPick = { dish_id, app: value };
    else aiBookingPick = { dish_id, app: value };
    render();
  };

  /** …and what it books there: saved with its app at once. */
  const onAiAutomationBookingType = (dish_id: string, value: string, interview = false): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true || value === '') return;
    const pick = interview ? aiInterviewPick : aiBookingPick;
    const saved = interview ? dish.ai_automation.hiring?.interview : dish.ai_automation.booking;
    const app = pick?.dish_id === dish_id ? pick.app : saved?.app;
    if (app === undefined) return;
    const parsed = parseAiAutomationBookingSetting({ ...saved, app, event_type: value });
    if ('error' in parsed) {
      render();
      return;
    }
    if (interview) aiInterviewPick = null;
    else if (aiBookingPick?.dish_id === dish_id) aiBookingPick = null;
    if (saved?.app === parsed.booking.app && saved.event_type === parsed.booking.event_type) {
      render();
      return;
    }
    changeAiAutomation(dish_id, { kind: interview ? 'interview' : 'booking', booking: parsed.booking });
  };

  /** D-410 part 5c, step 4b — its notice period: sent at once; the one it has, or what is none, sends nothing. */
  const onAiAutomationBookingNotice = (dish_id: string, value: string, interview = false): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const saved = dish?.ai_automation?.switched_over === true
      ? interview ? dish.ai_automation.hiring?.interview : dish.ai_automation.booking : undefined;
    const hours = Number(value);
    if (saved === undefined || !isAiAutomationBookingNoticeHours(hours)
      || hours === (saved.notice_hours ?? AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT)) {
      render();
      return;
    }
    if (interview) {
      const { notice_hours: _old, ...booking } = saved;
      changeAiAutomation(dish_id, { kind: 'interview', booking: hours === AI_AUTOMATION_BOOKING_NOTICE_HOURS_DEFAULT
        ? booking : { ...booking, notice_hours: hours } });
    } else changeAiAutomation(dish_id, { kind: 'booking-notice', hours });
  };

  /** …the owner's answer to whether that CRM emails new leads: kept with a CRM picked and not saved, whose Save it lets
   *  go; sent at once for the CRM it has. */
  const onAiAutomationLeadEmails = (dish_id: string, value: string): void => {
    if (value !== 'yes' && value !== 'no') return;
    const emails = value === 'yes';
    if (aiLeadCrmPick?.dish_id === dish_id) {
      aiLeadCrmPick = { ...aiLeadCrmPick, emails };
      render();
      return;
    }
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const saved = dish?.ai_automation?.switched_over === true ? dish.ai_automation.sales?.crm : undefined;
    if (saved === undefined || saved.emails_new_leads === emails) return;
    changeAiAutomation(dish_id, { kind: 'lead-crm', crm: { create: saved.create, emails_new_leads: emails } });
  };

  /** …and the largest discount it offers: blank takes it away. One typed that is not a limit stays as typed, saying
   *  what a limit is, and nothing is sent. */
  const onAiAutomationDiscountLimit = (dish_id: string, value: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    if (dish?.ai_automation?.switched_over !== true) return;
    const read = readAiAutomationDiscountLimit(value);
    if (read === null) {
      aiDiscountTyped = { dish_id, typed: value };
      render();
      return;
    }
    if (aiDiscountTyped?.dish_id === dish_id) aiDiscountTyped = null;
    if (read.limit === dish.ai_automation.sales?.discount_limit) {
      render();
      return;
    }
    changeAiAutomation(dish_id, { kind: 'discount-limit', limit: read.limit });
  };

  /** …and, the page gone, sent with nothing drawn: only a limit, other than the dish's, of a dish on these rules. A
   *  write that fails then has no page to say so; the page read again shows the limit the dish kept. */
  const sendLimitUnseen = (dish_id: string, value: string): void => {
    const dish = dishes.find((candidate) => candidate.dish_id === dish_id);
    const read = readAiAutomationDiscountLimit(value);
    const update = opts.dishesUpdateCaller;
    if (dish?.ai_automation?.switched_over !== true || read === null || update === undefined
      || read.limit === dish.ai_automation.sales?.discount_limit) return;
    void update({ dish_id, ai_automation: nextAiAutomation(dish.ai_automation, { kind: 'discount-limit', limit: read.limit }) })
      .catch(() => undefined);
  };

  /** …which is read on Enter, and as the owner leaves its box, not on its `change`: text a redraw put back reads to the
   *  browser as set by the page, so it dispatches no `change` for it. Left, it is read once the owner is where they
   *  went, so the page drawn again keeps them there, which a `change`, dispatched as they leave, cannot. */
  const onAiDiscountCommit = (ev: Event): void => {
    if (drawing) return;
    const target = ev.target as (Element & { value?: string; defaultValue?: string }) | null;
    if (target === null || typeof target.hasAttribute !== 'function' || !target.hasAttribute(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR)) return;
    if (ev.type === 'keydown' && ((ev as KeyboardEvent).key !== 'Enter' || (ev as KeyboardEvent).isComposing === true)) return;
    // Left as drawn, there is nothing to read: the page is not drawn again as the owner moves on.
    if (ev.type === 'focusout' && target.defaultValue === target.value) return;
    const dish_id = target.getAttribute(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR);
    if (dish_id === null) return;
    const value = target.value ?? '';
    // Another row being written holds nothing here: its text would be lost with it.
    if (ev.type === 'keydown') {
      // Its own dish being written, the box is read-only and its text already sent: Enter again does nothing.
      if (!busy.has(dish_id)) onAiAutomationDiscountLimit(dish_id, value);
      return;
    }
    const commit = (): void => {
      // The page gone (what was pressed took the owner elsewhere), it goes all the same, with nothing to draw; not
      // while its dish is being written, as what that write leaves is never read back to build on.
      if (disposed) {
        if (!busy.has(dish_id)) sendLimitUnseen(dish_id, value);
        return;
      }
      // Still in its box, the owner has left the window, not the box: they finish typing when they come back.
      if (doc.activeElement?.getAttribute?.(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR) === dish_id) return;
      // Its dish being written (by what the owner pressed as they left, say), it goes once that is done.
      if (busy.has(dish_id)) {
        aiDiscountAfterWrite.set(dish_id, value);
        return;
      }
      onAiAutomationDiscountLimit(dish_id, value);
    };
    if (pressing) afterPress = commit;
    else setTimeout(commit, 0);
  };
  /** A press's end (or its context menu) runs what waited for it once its click has landed: a timer set as the press
   *  ends runs after the click it ends in. */
  const onPress = (ev: Event): void => {
    pressing = ev.type === 'pointerdown';
    holdingGroupButton = pressing && !!(ev.target as Element | null)?.closest?.('[data-automation-dish-groups]');
    if (!holdingGroupButton && groupRedrawPending) {
      groupRedrawPending = false;
      setTimeout(() => { if (!disposed) render(); }, 0);
    }
    if (pressing) {
      const menu = openOverviewMenu();
      if (menu && !menu.contains(ev.target as Node | null)) menu.open = false;
    }
    if (pressing || afterPress === null) return;
    const after = afterPress;
    afterPress = null;
    setTimeout(after, 0);
  };

  /** Grouped by recipe, then by dish; each dish's rows under it. */
  const byRecipeGroups = (): ByRecipeGroup[] => {
    const schedule = scheduleItems();
    const trigger = triggerItems();
    const timer = autoRunItems();
    const recipeIds = new Set<string>();
    for (const dish of dishes) if (matchesFilter(dish.recipe_id)) recipeIds.add(dish.recipe_id);
    for (const item of [...schedule, ...trigger, ...timer]) recipeIds.add(item.recipe_id);
    for (const entry of recipeEntries ?? []) {
      if (matchesFilter(entry.recipe_id) && startsOnItsOwn(entry.recipe)) recipeIds.add(entry.recipe_id);
    }
    const groups = [...recipeIds].map((recipe_id): ByRecipeGroup => {
      const listed = (recipeEntries ?? []).find((entry) => entry.recipe_id === recipe_id);
      const recipe = listed?.recipe;
      // A recipe the server only ships is not the owner's to switch on: never
      // "Not switched on", so its group shows only for rows of its own (made
      // before the server refused the switch). Unlisted reads as installed.
      const shippedOnly = listed !== undefined && !isInstalledRecipeEntry(listed) && startsOnItsOwn(listed.recipe);
      const mine = dishes.filter((dish) => dish.recipe_id === recipe_id)
        .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.created_at - b.created_at);
      const lines = mine.map((dish) => {
        const rows = rowsOfDish(dish.dish_id, { triggers, schedules, autoRun });
        const own = (items: readonly RuleItem[]): RuleItem[] => items.filter((item) => item.dish_id === dish.dish_id);
        const dishRows = [...own(trigger), ...own(schedule), ...own(timer)];
        const ai = aiAutomationLine(dish, recipe, dishLineName(dish, mine.length) ?? nameFor(recipe_id));
        return {
          dish,
          name: dishLineName(dish, mine.length),
          status: dishStatus(dish, rows, dishLastRuns[dish.dish_id]),
          // D-410 slice 4a — an AI automation whose emails no AI can work (no model chosen, or the one chosen is no
          // longer set up) needs the owner, as its own chip says.
          needsYou: dishRows.some((item) => item.armed === 'waiting')
            || (ai !== undefined && AI_AUTOMATION_NEEDS_YOU.has(aiAutomationLineState(ai))),
          startsLine: dishStartsLine(recipe ?? {}, rows.schedules, dish.config_overlay),
          lastRun: lastRunText(dish.dish_id),
          rows: dishRows.map((item) => item.html),
          busy: busy.has(dish.dish_id),
          ...(ai !== undefined ? { aiAutomation: ai } : {}),
        };
      });
      const dishIds = new Set(mine.map((dish) => dish.dish_id));
      const strays = [...trigger, ...schedule].filter((item) =>
        item.recipe_id === recipe_id && (item.dish_id === null || !dishIds.has(item.dish_id)));
      const dishlessTimer = autoRun.find((entry) => entry.recipe_id === recipe_id && (entry.dish_id ?? null) === null);
      return {
        recipe_id,
        name: nameFor(recipe_id),
        href: recipeHref(recipe_id),
        lines,
        // Overview groups failed legacy rules by health independently of
        // the switch label shown on each trigger.
        strayRows: strays.map((item) => ({ html: item.html,
          chip: item.armed === 'waiting' ? 'needs-you'
            : item.armed === 'tripped' || (item.armed === 'off' && item.lastError) ? 'failing' : item.armed })),
        // The contracts' rule: the server's one-time notice names the recipes
        // it matches, so the two cannot disagree.
        notSwitchedOn: !shippedOnly && isNotSwitchedOn({
          recipe,
          dishes: mine.length,
          dishlessTimer: dishlessTimer !== undefined,
        }),
        notInstalled: shippedOnly,
        lead: recipe !== undefined
          ? whatStartsIt(recipe)
          : dishlessTimer !== undefined ? `It runs every ${intervalInWords(dishlessTimer.interval_ms)}.` : '',
        switchOnBusy: switchOnBusy.has(recipe_id),
      };
    });
    return groups.sort((a, b) => a.name.localeCompare(b.name) || a.recipe_id.localeCompare(b.recipe_id));
  };

  /** The next runs on their own: each schedule's and timer's, of a dish on. */
  // Count and render the same snapshot. An unavailable list leaves the last
  // rows in memory for review, but cannot establish a next run or a total.
  const comingUpAgenda = () => {
    const entries: ComingUpEntry[] = [];
    const issues = new Set<string>();
    const promptError = recipeFilter === null && promptState.error;
    if (errors.schedules !== undefined) issues.add('Could not refresh recipe schedules.');
    if (errors.auto_run !== undefined) issues.add('Could not refresh timers.');
    if (errors.dishes !== undefined) issues.add('Could not check which dishes are on.');
    if (promptError) issues.add('Could not refresh prompt schedules.');
    const readingPrompts = !!promptPanel && recipeFilter === null && !promptState.loaded && !promptError;
    let readingTimers = false, missingTimerRecipe = false;

    const dishById = new Map(dishes.map(dish => [dish.dish_id, dish]));
    const perRecipe = new Map<string, number>();
    for (const dish of dishes) perRecipe.set(dish.recipe_id, (perRecipe.get(dish.recipe_id) ?? 0) + 1);
    const dishInfo = (id: string | undefined) => {
      if (id === undefined) return { name: null, unknown: false };
      const dish = dishById.get(id);
      if (dish?.enabled === false) return null;
      const unknown = errors.dishes !== undefined || !dish;
      if (unknown) issues.add('Could not check which dishes are on.');
      return { name: dish ? dishLineName(dish, perRecipe.get(dish.recipe_id) ?? 1) : null, unknown };
    };
    const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const s of schedules) {
      if (!matchesFilter(s.recipe_id) || !s.enabled || s.next_run_at === null) continue;
      const dish = dishInfo(s.dish_id);
      if (!dish) continue;
      const zone = s.time_zone ?? opts.serverTimeZone?.();
      const cadence = describeCron(s.cron_expression);
      entries.push({
        id: `schedule:${s.schedule_id}`, at: s.next_run_at,
        recipe_name: nameFor(s.recipe_id), dish_name: dish.name,
        rule: { kind: 'schedule', id: s.schedule_id, href: automationAddress('schedules', s.schedule_id).hash },
        href: recipeHref(s.recipe_id),
        what: s.mode === 'one_shot' ? 'Once' : zone === viewerZone ? cadence : `${cadence} · ${zone ?? 'server time'}`,
        uncertain: errors.schedules !== undefined ? 'Last known schedule' : dish.unknown ? 'Dish status unknown' : null,
      });
    }
    for (const a of autoRun) {
      if (!matchesFilter(a.recipe_id) || !a.dish_id || !a.enabled || a.auto_disabled || a.next_run_at === null) continue;
      const dish = dishInfo(a.dish_id);
      if (!dish) continue;
      // A timer's next check may be outside its window or waiting for data.
      // Until its recipe and settings are available, don't call that a run.
      if (dish.unknown) continue;
      const timer = timerInfo(a);
      if (timer.missingRecipe) {
        if (recipeEntriesRequest !== null) readingTimers = true;
        else missingTimerRecipe = true;
        continue;
      }
      const { eligibleRun: at, cadence } = timer;
      if (at === null) continue;
      entries.push({
        id: `timer:${a.dish_id}`, at,
        recipe_name: nameFor(a.recipe_id), dish_name: dish.name,
        rule: { kind: 'auto_run', id: a.dish_id, href: automationAddress('auto-run', a.dish_id).hash },
        href: recipeHref(a.recipe_id),
        what: `${cadence.charAt(0).toUpperCase()}${cadence.slice(1)}`,
        uncertain: errors.auto_run !== undefined ? 'Last known timer' : null,
      });
    }
    for (const prompt of overviewPrompts()) {
      if (!prompt.enabled || prompt.next_run_at === null) continue;
      entries.push({ id: prompt.schedule_id, at: prompt.next_run_at, recipe_name: prompt.title,
        href: promptScheduleHref(prompt.schedule_id), dish_name: null,
        conversationHref: serializeChatSessionAddress({ sessionId: prompt.session_id }),
        what: `Prompt · ${promptSearchTimingText(prompt)}`,
        uncertain: promptError ? 'Last known prompt schedule' : null });
    }
    if (missingTimerRecipe) issues.add('Could not check when timers can run.');
    const pending = loading || readingPrompts || readingTimers;
    return { entries, issues: [...issues], pending, missingTimerRecipe, complete: !pending && !issues.size };
  };
  type Agenda = ReturnType<typeof comingUpAgenda>;
  // Prompts belong to conversations, so selecting one Recipe narrows them out.
  const overviewPrompts = () => recipeFilter === null ? promptState.rows : [];
  const promptCountsKnown = () => !promptPanel || recipeFilter !== null || promptState.loaded;
  const promptViewFilter = (): AutomationChip | null => activeSection === 'all' ? chipFilter
    : activeSection === 'schedules' ? ({ all: null, on: 'on', off: 'off', tripped: 'failing', waiting: 'needs-you' } as const)[statusFilter] : null;
  const shownPrompts = () => overviewPrompts().filter(row => promptViewFilter() === null || promptScheduleChip(row) === promptViewFilter());
  const overviewCounts = (groups: readonly ByRecipeGroup[]) => {
    const counts = chipCounts(groups);
    for (const row of overviewPrompts()) counts[promptScheduleChip(row)]++;
    // D-410 ruling 23, step 23c — a stalled workflow needs the owner too.
    counts['needs-you'] += shownStalled().workflows.length + (attention?.total() ?? 0);
    return counts;
  };

  // Recipe-filter combobox — names the recipe the view is narrowed to
  // and lets the user change or clear it (× → the full cross-pack view).
  // The deep-link seeds it; the picker mutates `recipeFilter` in-memory.
  const filterBar = (): string => `
    <div class="${showsOverview() || activeSection === 'coming-up' ? 'automation-overview-filter'
      : activeSection === 'schedules' || activeSection === 'dishes' || activeSection === 'auto-run' ? 'automation-schedule-filter'
        : activeSection === 'done' ? 'automation-done-filter'
          : activeSection === 'triggers' ? 'automation-trigger-filter'
          : activeSection === 'workflows' ? 'automation-workflow-filter' : 'automation-filter'}"${busy.size > 0
      ? ' inert aria-disabled="true"'
      : ''}>
      <span class="automation-filter-label">Recipe</span>
      ${RefPicker.renderRefPicker(
        RefPicker.initialRefPickerState(resolveRecipeSelection()),
        RECIPE_PICKER_CONFIG,
      )}
      ${isViewToken(activeSection) ? '' : `<span class="automation-filter-field">
        <label class="automation-filter-label" for="automation-status-filter">Status</label>
        <select id="automation-status-filter" class="automation-filter-select"
          ${AUTOMATION_ROUTE_STATUS_FILTER_ATTR}>
          ${activeSection === 'workflows'
            ? Object.entries(WORKFLOW_STATUS_LABELS).map(([key, label]) =>
              `<option value="${key}"${workflowStatusFilter === key ? ' selected' : ''}>${label}</option>`).join('')
            : activeSection === 'triggers' || activeSection === 'dishes' || activeSection === 'auto-run'
            ? Object.entries(activeSection === 'auto-run'
              ? { all: 'All', on: 'On', off: 'Paused', tripped: 'Tripped', waiting: 'Needs you' }
              : activeSection === 'dishes'
              ? { all: 'All', on: 'On', off: 'Paused', tripped: 'Failing', waiting: 'Needs you' }
              : { all: 'All', on: 'On', off: 'Off', tripped: 'With errors', waiting: 'Needs review' })
              .map(([key, label]) => `<option value="${key}"${statusFilter === key ? ' selected' : ''}>${label}</option>`).join('')
            : `<option value="all"${statusFilter === 'all' ? ' selected' : ''}>All</option>
          <option value="on"${statusFilter === 'on' ? ' selected' : ''}>Armed</option>
          <option value="off"${statusFilter === 'off' ? ' selected' : ''}>Paused</option>
          <option value="tripped"${statusFilter === 'tripped' ? ' selected' : ''}>Tripped</option>
          <option value="waiting"${statusFilter === 'waiting' ? ' selected' : ''}>Waiting on you</option>`}
        </select>
      </span>`}
      ${activeSection === 'triggers'
        ? `<span class="automation-filter-field">
        <label class="automation-filter-label" for="automation-origin-filter">Origin</label>
        <select id="automation-origin-filter" class="automation-filter-select"
          ${AUTOMATION_ROUTE_ORIGIN_FILTER_ATTR}>
          <option value="all"${originFilter === 'all' ? ' selected' : ''}>All</option>
          <option value="user"${originFilter === 'user' ? ' selected' : ''}>Manual</option>
          <option value="recipe"${originFilter === 'recipe' ? ' selected' : ''}>From recipe</option>
        </select>
      </span>`
        : ''}
    </div>
  `;

  // R21.1 — the vault gates ALL autonomous execution. When it's sealed,
  // nothing on this page runs; surface that plainly so a locked vault
  // doesn't read as broken automation. Only `'locked'` banners — an
  // `'uninitialized'` server has no vault (and no automation) to pause,
  // and `'unlocked'` / unknown stay silent.
  const lockBanner = (): string =>
    vaultState === 'locked'
      ? `<div class="automation-lock-banner" role="status">
          <strong>Automation paused — vault locked.</strong>
          Schedules, event triggers, auto-run, and watches don't run while the
          vault is sealed. Unlock the vault to resume; in-flight rules pick up
          automatically.
        </div>`
      : '';

  // ── R21 sub-nav — one tab per section, count-badged once loaded.
  // Tab clicks flip `activeSection` and align its hierarchical address without
  // a remount. Sideways tab changes replace the current entry.
  const sectionCount = (token: AutomationSectionToken, agenda: Agenda): number => {
    switch (token) {
      case 'all':
        return byRecipeGroups().reduce((sum, group) =>
          sum + group.lines.length + group.strayRows.length + (group.notSwitchedOn ? 1 : 0), 0) + overviewPrompts().length;
      case 'coming-up':
        return agenda.entries.length;
      case 'done':
        return done.pages[0]?.chains.length ?? 0;
      case 'auto-run':
        return autoRun.filter((a) => matchesFilter(a.recipe_id)).length;
      case 'triggers':
        return triggers.filter((t) => matchesFilter(t.recipe_id)).length;
      case 'schedules':
        return schedules.filter((s) => matchesFilter(s.recipe_id)).length + overviewPrompts().length;
      case 'dishes':
        return dishes.filter((d) => matchesFilter(d.recipe_id)).length;
      case 'workflows':
        return shownWorkflowList().workflows?.length ?? 0;
      case 'goals':
        return 0;
    }
  };

  /** The section a rule's kind lives in (its Details open there). */
  const sectionTokenForKind = (kind: AutomationSectionKind): AutomationSectionToken | null => {
    switch (kind) {
      case 'schedule': return 'schedules';
      case 'event_trigger': return 'triggers';
      case 'auto_run': return 'auto-run';
      case 'dish': return 'dishes';
      default: return null;
    }
  };

  const actionSectionForToken = (
    token: AutomationSectionToken,
  ): AutomationSectionKind => {
    switch (token) {
      // The grouped views act on dishes (their rows keep their own kinds).
      case 'all': return 'dish';
      case 'coming-up': return 'dish';
      case 'done': return 'dish';
      case 'auto-run': return 'auto_run';
      case 'triggers': return 'event_trigger';
      case 'schedules': return 'schedule';
      case 'dishes': return 'dish';
      case 'workflows': return 'dish';
      case 'goals': return 'dish';
    }
  };

  const syncHash = (
    intent: HierarchicalHistoryIntent = 'auto',
    returnTo?: AutomationRuleReturn,
  ) => automationHistory.navigate(automationAddress(activeSection, detailId), {
    intent,
    state: returnTo && { recuedAutomationRuleReturn: returnTo },
  });

  const markRuleListEntry = (returnTo: AutomationRuleReturn): void => {
    try {
      view?.history.replaceState({ ...view.history.state, recuedAutomationRuleReturn: returnTo }, '');
    } catch {
      // Embedded History may be unavailable.
    }
  };

  const subNav = (agenda: Agenda): string => `
    <nav class="automation-subnav" data-recued-scroll-rail role="tablist" aria-label="Automation sections"
      aria-orientation="horizontal">
      ${AUTOMATION_VIEW_TOKENS.map((token) => `
        <button type="button" class="automation-subnav-tab" role="tab"
          ${AUTOMATION_ROUTE_SUBNAV_ATTR}="${token}"
          id="recued-automation-section-tab-${token}"
          aria-controls="recued-automation-section-panel"
          aria-selected="${activeSection === token ? 'true' : 'false'}"
          tabindex="${activeSection === token || (!isViewToken(activeSection) && token === 'all') ? '0' : '-1'}"
          ${busy.size > 0 ? 'aria-disabled="true"' : ''}
          data-active="${activeSection === token ? 'true' : 'false'}">
          ${e(SECTION_LABEL[token])}${loading || !promptCountsKnown() || token === 'done'
            || (token === 'coming-up' && !agenda.complete) ? '' : ` <span class="automation-subnav-count">${sectionCount(token, agenda)}</span>`}
        </button>`).join('')}
    </nav>
  `;

  const hasScheduleDraft = (): boolean => scheduleCreateKind === 'alarm' ? alarmForm?.hasDraft() === true
    : scheduleCreateKind === 'prompt' && promptPanel?.hasDraft() === true;
  const addButton = (section: AutomationCreateSectionToken): string => canCreate(section)
    ? `<button type="button" class="automation-button${(section === 'schedules' || section === 'dishes') && !showsOverview() ? ' automation-button--primary' : ''}"
        ${AUTOMATION_ROUTE_ADD_ATTR}="${section}" ${hasScheduleDraft() ? 'disabled' : ''}
        aria-expanded="${addPickerFor === section ? 'true' : 'false'}">
        ${section === 'schedules' ? 'Add schedule' : section === 'dishes' ? 'Add dish' : 'Add trigger'}
      </button>`
    : '';
  const closureCalendarsButton = (): string => workingDayCalendars !== undefined && opts.closureCalendars
    ? '<button type="button" class="automation-button" data-automation-closure-calendars>Closure calendars</button>'
    : '';

  /** The R21 per-section Add affordance (create path): a disclosure
   *  button + (open) the recipe ref-picker. Only for sections with a
   *  wired create caller; auto-run has no create (a recipe DECLARES
   *  auto_run — arming is the row toggle). */
  const sectionActions = (
    section: AutomationCreateSectionToken,
    placement: 'section' | 'overview' | 'below-toolbar' = 'section',
  ): string => {
    const inOverview = placement === 'overview';
    const open = addPickerFor === section;
    const showCreateSurface = open && (section !== 'schedules' || !showDesktopPromptCreate());
    const chooseKind = section === 'schedules' && opts.rehearsalCall !== undefined;
    const showRecipePicker = showCreateSurface && (!chooseKind || scheduleCreateKind === 'recipe');
    const creationDraft = hasScheduleDraft();
    // Dishes consumes the same inventory for Config buttons even when this
    // host has no create caller. Surface a failed background read there so
    // configuration does not silently disappear with no recovery path.
    const showClosedDishesFailure =
      section === 'dishes'
      && recipeEntriesError !== null
      && opts.recipeEntriesCaller !== undefined;
    const showDishGroups = section === 'dishes' && dishGroups !== null && placement === 'section';
    const startControls = placement === 'section' ? addButton(section) : '';
    const showAlarmNotice = section === 'schedules' && (lastAlarm || keptAlarm);
    if (!startControls && !showCreateSurface && !showClosedDishesFailure && !showDishGroups && !showAlarmNotice) return '';
    const inventoryLoading = recipeEntriesRequest !== null;
    const inventoryFailure = recipeEntriesError === null
      ? ''
      : `<div class="automation-load-error"
          ${AUTOMATION_ROUTE_ADD_ERROR_ATTR}="${section}"
          role="${inventoryLoading ? 'status' : 'alert'}">
          <span>Could not load installed recipes: ${e(recipeEntriesError)}</span>
          <button type="button" class="automation-button"
            ${AUTOMATION_ROUTE_ADD_RETRY_ATTR}="${section}"
            ${inventoryLoading ? 'aria-disabled="true" aria-busy="true"' : ''}>
            ${inventoryLoading ? 'Retrying…' : 'Retry'}
          </button>
        </div>`;
    return `
      <div class="automation-section-actions">
        ${showDishGroups ? '<button type="button" class="automation-button" data-automation-dish-groups>Dish groups</button>' : ''}
        ${startControls}
        ${section === 'schedules' && lastAlarm
          ? `<p class="automation-alarm-notice" role="status">${lastAlarm.reminder.state === 'pending' ? 'Alarm set' : 'Alarm history'}: ${e(lastAlarm.reminder.text)}. ${e(lastAlarm.confirmation)}
              <a href="#data/reminder">View or change alarms</a></p>` : ''}
        ${section === 'schedules' && keptAlarm ? '<p class="automation-alarm-notice" role="status">Alarm draft kept in this tab. <a href="#data/reminder">Resume from Reminders</a>, or find it in Universal Search.</p>' : ''}
        ${showCreateSurface ? `<div class="automation-create-surface">
          ${inOverview ? '<div class="automation-overview-create-heading">' : ''}
            <h2 class="automation-create-heading">${section === 'schedules' ? 'New schedule' : section === 'triggers' ? 'New trigger' : 'New dish'}</h2>
            ${inOverview ? `<button type="button" class="automation-button" data-automation-close-create="${section}"
              ${creationDraft ? 'disabled' : ''}>Close</button></div>` : ''}
          <p class="automation-create-description">${section === 'schedules' ? 'Choose what happens at the scheduled time.' : 'Choose the recipe you want to use.'}</p>` : ''}
        ${showCreateSurface && chooseKind ? `<label class="automation-schedule-kind"><span id="automation-schedule-kind-label">Schedule type</span>
          <select data-automation-schedule-kind aria-labelledby="automation-schedule-kind-label" ${creationDraft ? 'disabled' : ''}>
            <option value="" ${scheduleCreateKind === null ? 'selected' : ''}>Choose what to schedule…</option>
            <option value="alarm" ${scheduleCreateKind === 'alarm' ? 'selected' : ''}>Alarm — send a reminder</option>
            <option value="prompt" ${scheduleCreateKind === 'prompt' ? 'selected' : ''}>Prompt — run an AI request</option>
            ${opts.recipeEntriesCaller && opts.schedulesCreateCaller
              ? `<option value="recipe" ${scheduleCreateKind === 'recipe' ? 'selected' : ''}>Recipe — run an installed recipe</option>` : ''}
          </select></label>
          ${scheduleCreateKind === 'alarm' ? '<div data-alarm-create-slot></div>' : ''}
          ${scheduleCreateKind === 'prompt' ? '<div data-prompt-create-slot></div>' : ''}` : ''}
        ${showRecipePicker
          ? recipeEntriesError !== null
            ? inventoryFailure
            : recipeEntries === null
              ? '<p class="automation-section-hint" role="status">Loading installed recipes…</p>'
              : `<div class="automation-add-picker">${RefPicker.renderRefPicker(
                  RefPicker.initialRefPickerState(null),
                  ADD_PICKER_CONFIG,
                )}</div>`
          : showClosedDishesFailure ? inventoryFailure : ''}
        ${showCreateSurface ? '</div>' : ''}
      </div>`;
  };

  const workspaceRow = (row: {
    section: 'auto_run' | 'event_trigger' | 'schedule' | 'dish';
    id: string;
    title: string;
    recipe?: string;
    armed: ArmedState;
    label: string;
    summary: string;
    meta: string;
    error?: string;
  }): string => `
    <li class="automation-rule-index" ${AUTOMATION_ROUTE_ROW_ATTR}="${row.section}:${e(row.id)}" data-armed="${row.armed}">
      <button type="button" class="automation-rule-select" ${ACTION_ATTR}="detail:${row.section}" ${ROW_ID_ATTR}="${e(row.id)}"
        ${detailId === row.id ? 'aria-current="true"' : ''}>
        <span class="automation-rule-index-heading">
          <strong title="${e(row.title)}">${e(row.title)}</strong>
          <span ${AUTOMATION_ROUTE_STATE_ATTR} data-armed="${row.armed}">${e(row.label)}</span>
        </span>
        ${row.recipe ? `<span class="automation-rule-recipe">${e(row.recipe)}</span>` : ''}
        <span class="automation-rule-summary" title="${e(row.summary)}">${e(row.summary)}</span>
        ${row.meta === '' ? '' : `<span class="automation-rule-index-meta">${row.meta}</span>`}
      </button>
      ${row.error === undefined ? '' : `<p class="automation-rule-index-error" role="alert">${e(row.error)}</p>`}
    </li>`;

  const timerSwitch = (t: TimerView, detail: boolean): string => {
    if (!opts.autoRunUpdateCaller || !t.canToggle) return '';
    const text = mutationToggleLabel('auto_run', t.id, t.action, t.toggleTo);
    return `<button type="button" class="automation-button"
      ${detail ? '' : `aria-label="${e(`${text} ${t.title} (${t.id})`)}"`}
      ${ACTION_ATTR}="toggle:auto_run:${t.toggleTo ? 'on' : 'off'}" ${ROW_ID_ATTR}="${e(t.id)}"${mutationBusyAttrs('auto_run', t.id, 'toggle')}>${e(text)}</button>`;
  };

  const timerDishLink = (t: TimerView): string => t.timer.dish_id && !t.missingDish
    ? `<a class="automation-button" href="${e(automationAddress('dishes', t.timer.dish_id).hash)}">Review dish</a>` : '';

  const timerRow = (t: TimerView, inWorkspace: boolean): string => {
    const { timer, id, label, armed, title } = t;
    const verb = busyVerbFor('auto_run', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('auto_run', id, t.action, t.toggleTo)
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…' : '';
    const badge = timer.preapproval ? preapprovalBadge(timer.preapproval.execution_status) : '';
    const error = autoRunMutationErrors.get(id);
    if (inWorkspace) return workspaceRow({
      section: 'auto_run', id, title, armed, label, summary: t.next,
      meta: (progress ? `<strong>${e(progress)}</strong>` : '') + (t.readIssue ? '' : `<span>${e(t.cadence)}</span>`) + badge,
      error,
    });
    return `<li class="dish-row timer-row" ${AUTOMATION_ROUTE_ROW_ATTR}="auto_run:${e(id)}" data-armed="${armed}">
      <button type="button" class="dish-open" ${ACTION_ATTR}="detail:auto_run" ${ROW_ID_ATTR}="${e(id)}"
        aria-label="${e(`Details ${title} (${id})`)}">
        <span class="dish-heading"><strong>${e(title)}</strong>
          <span class="dish-disclosure">Details <span aria-hidden="true">→</span></span>
        </span>
        <span class="timer-summary"><span ${AUTOMATION_ROUTE_STATE_ATTR} data-armed="${armed}">${e(label)}</span>
          <span>${e(t.next)}</span></span>
        ${t.readIssue ? '' : `<span class="dish-recipe">${e(t.cadence)}</span>`}
        ${timer.last_failure_reason ? `<span class="automation-row-error">${e(timer.last_failure_reason)}</span>` : ''}${badge}
      </button>
      <div class="dish-controls">
        ${timerSwitch(t, false)}${t.blocked ? timerDishLink(t) : ''}
        <a class="automation-button" href="${e(flowHref('auto-run', id))}" aria-label="${e(`View flow ${title} (${id})`)}">View flow</a>
      </div>
      ${error ? `<p role="alert" class="automation-rule-index-error">${e(error)}</p>` : ''}
    </li>`;
  };

  const compactTriggerRow = (trigger: EventTrigger): string => {
    const id = trigger.trigger_id;
    const armed = triggerState(trigger);
    const target = targets.get(id)!;
    const starts = triggerStart(trigger) ?? eventTriggerInWords(trigger);
    const pollers = watchesForTrigger(trigger);
    const verb = busyVerbFor('event_trigger', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('event_trigger', id, '', !trigger.enabled)
      : verb === 'delete-confirm' ? 'Removing…'
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…'
      : pollers.some(watch => busyVerbFor('watch', watch.watch_key) !== undefined) ? 'Updating polling…'
      : '';
    const pollingAttention = pollers.some(watch => watchDisplay(watch).armed === 'tripped' || watch.last_error);
    return workspaceRow({
      section: 'event_trigger', id, title: target.label, recipe: nameFor(trigger.recipe_id),
      armed, label: triggerStateLabel(trigger), summary: starts,
      meta: `${target.dishOff ? '<strong>Dish is off</strong>' : ''}
        <span>${triggerOrigin(trigger)}</span><span>${e(triggerActivity(trigger))}</span>
        ${trigger.last_error ? `<span class="automation-row-error">Last error · ${e(trigger.last_error)}</span>` : ''}
        ${progress ? `<strong>${e(progress)}</strong>` : ''}
        ${pollingAttention ? '<span class="automation-row-error">Polling needs attention</span>' : ''}
        ${trigger.preapproval ? preapprovalBadge(trigger.preapproval.execution_status) : ''}`,
      error: triggerMutationErrors.get(id),
    });
  };

  const compactScheduleRow = (schedule: ServerSchedule): string => {
    const id = schedule.schedule_id;
    const state = scheduleState(schedule);
    const target = scheduleTargets.get(id)!;
    const timing = scheduleTiming(schedule);
    const verb = busyVerbFor('schedule', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('schedule', id, '', !schedule.enabled)
      : verb === 'delete-confirm' ? 'Removing…'
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…'
      : timeEditor?.id === id && timeEditor.panel.pending() ? 'Updating time…'
      : '';
    return workspaceRow({
      section: 'schedule', id, title: target.label || nameFor(schedule.recipe_id), ...state,
      ...(target.label ? { recipe: nameFor(schedule.recipe_id) } : {}),
      summary: timing.summary,
      meta: `${timing.extra.map(line => `<span>${e(line)}</span>`).join('')}
        <span>${e(scheduleCadenceLabel(schedule))}</span>
        ${mailboxSyncSkipIsLatest(schedule) ? '<span>Last occurrence skipped for mailbox sync</span>' : ''}
        ${progress ? `<strong>${e(progress)}</strong>` : ''}
        ${schedule.preapproval ? preapprovalBadge(schedule.preapproval.execution_status) : ''}`,
      error: scheduleMutationErrors.get(id),
    });
  };

  const visibleWorkspaceSchedules = (): ServerSchedule[] =>
    schedules.filter(s => busy.has(s.schedule_id)
      || (matchesFilter(s.recipe_id) && matchesStatus(scheduleState(s).armed)));

  const visibleTimers = (): TimerView[] => autoRun.filter(a => busy.has(autoRunId(a)) || matchesFilter(a.recipe_id))
    .map(timerInfo).filter(t => busy.has(t.id) || matchesStatus(t.armed));

  const timerReadError = (selected?: string): string => {
    const saved = [...savedTimers].filter(([id]) => !selected || id === selected)
      .map(([, row]) => `${selected ? '' : row.title + ' · '}${row.enabled ? 'Timer enabled' : 'Timer paused'}.`);
    return saved.length ? `${saved.join(' ')} Retry to verify the current status.`
      : `Timer status unavailable. ${errors.auto_run ?? ''}`;
  };

  const timerWarning = (rows: TimerView[]): string => {
    const stale = errors.auto_run !== undefined;
    const recipe = rows.some(t => t.missingRecipe);
    const dish = rows.some(t => t.missingDish);
    if (!stale && !recipe && !dish) return '';
    const reading = loading || (recipe && recipeEntriesRequest !== null);
    const issue = stale ? timerReadError(detailId ?? undefined)
      : dish && recipe ? 'Could not verify the dishes or recipes.'
      : dish ? 'Could not verify dish status.' : 'Could not verify recipe timing and settings.';
    return `<div class="automation-load-error" role="${reading ? 'status' : 'alert'}">
      <span>${reading ? 'Checking timers…' : e(issue)}</span>
      <button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="auto-run"
        ${reading ? 'aria-disabled="true" aria-busy="true"' : ''}>${reading ? 'Checking…' : 'Retry'}</button>
    </div>`;
  };

  const hiddenRuleAlerts = (
    rowErrors: ReadonlyMap<string, string>,
    visibleRuleIds: () => string[] | false,
    ruleTitle: (id: string) => string,
  ): string => {
    if (rowErrors.size === 0) return '';
    const visible = new Set(visibleRuleIds() || []);
    return [...rowErrors].filter(([id]) => !visible.has(id)).map(([id, error]) =>
      `<p class="automation-load-error" role="alert">${e(ruleTitle(id))}: ${e(error)}</p>`,
    ).join('');
  };

  const hiddenWorkspaceAlerts = (section: RuleWorkspaceSection): string => {
    switch (section) {
      case 'dishes': return '';
      case 'auto-run': return hiddenRuleAlerts(autoRunMutationErrors,
        () => errors.auto_run === undefined && visibleTimers().map(t => t.id),
        (id) => {
          const timer = autoRun.find(timer => autoRunId(timer) === id);
          return timer ? timerInfo(timer).title : id;
        });
      case 'triggers': return hiddenRuleAlerts(triggerMutationErrors,
        () => errors.triggers === undefined && triggers.filter(triggerVisible).map(t => t.trigger_id),
        (id) => {
          const trigger = triggers.find(t => t.trigger_id === id);
          return trigger ? triggerSubject(trigger) : id;
        });
      case 'schedules': return hiddenRuleAlerts(scheduleMutationErrors,
        () => errors.schedules === undefined && visibleWorkspaceSchedules().map(s => s.schedule_id),
        (id) => {
          const schedule = schedules.find(s => s.schedule_id === id);
          return schedule ? scheduleSubject(schedule) : id;
        });
    }
  };

  const missedRunsCard = (): string => renderMissedRunsCard(missedRuns, { busy: missedRunsBusy, error: missedRunsError });

  const scheduleReadWarning = (rows: readonly ServerSchedule[]): string => {
    if (!rows.some(s => scheduleTargets.get(s.schedule_id)?.unresolved)) return '';
    return `<div class="automation-load-error" role="${loading ? 'status' : 'alert'}">
      <span>Could not verify ${rows.length === 1 ? 'this dish' : 'some dishes'}. Check the dish before changing a schedule.</span>
      ${opts.dishesListCaller ? `<button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="dishes"
        ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>` : ''}
    </div>`;
  };

  const triggerReadWarning = (rows: readonly EventTrigger[]): string => {
    const missing = opts.dishesListCaller && rows.some(row => targets.get(row.trigger_id)?.unresolved);
    const warnings = [
      missing ? 'Some dishes could not be verified. Check the dish before changing a trigger.' : '',
      errors.watches !== undefined ? `Polling status unavailable. ${errors.watches}` : '',
    ].filter(Boolean);
    if (!warnings.length) return '';
    return `<div class="automation-load-error" role="${loading ? 'status' : 'alert'}">
      <span>${e(warnings.join(' '))}</span>
      ${missing || opts.watchListCaller ? `<button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="triggers"
        ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>` : ''}
    </div>`;
  };

  const activeSectionHtml = (agenda: Agenda, agendaNow: number, inWorkspace = false, timerList?: TimerView[]): string => {
    const filtered = recipeFilter !== null;
    switch (activeSection) {
      case 'all': {
        // D-319 §5.4 — one list. The missed-run card feeds Needs you, so it
        // heads the page; the poll loops no trigger claims close it.
        const groups = byRecipeGroups();
        const list = renderByRecipe({
          groups,
          chip: chipFilter,
          can: {
            switchDish: opts.dishesUpdateCaller !== undefined && !startsUnavailable(),
            settings: opts.dishesUpdateCaller !== undefined && opts.recipeEntriesCaller !== undefined,
            switchOn: opts.dishesCreateCaller !== undefined && opts.recipeEntriesCaller !== undefined,
          },
        });
        const residual = residualWatchRows();
        const loadError = errors.dishes ?? errors.schedules ?? errors.triggers ?? errors.auto_run;
        // Visible schedule failures live beside that schedule. Keep a fallback
        // if a filter or a concurrent removal can hide the affected row.
        const scheduleError = scheduleMutationErrors.size && (chipFilter !== null || recipeFilter !== null
          || [...scheduleMutationErrors.keys()].some(id => !schedules.some(s => s.schedule_id === id)))
          ? mutationErrors.schedules : undefined;
        const mutationError = mutationErrors.dishes ?? scheduleError
          ?? mutationErrors.triggers ?? mutationErrors.auto_run;
        const creation = sectionActions('schedules', 'overview') + sectionActions('triggers', 'overview');
        // D-419 §5.10 — goals head the Overview. The filters below are the list's, so none of them hides a goal.
        return (goals ? `<div ${GOALS_SLOT_ATTR}="overview"></div>` : '') + `<div class="automation-overview-toolbar">${filterBar()}${renderChips(overviewCounts(groups), chipFilter, promptCountsKnown(),
            waitingOnOthers !== null && waitingOnOthers > 0
              ? `<a class="automation-chip automation-chip--link" href="${e(serializeShellRoute('approvals'))}"
                  ${AUTOMATION_WAITING_ON_OTHERS_ATTR}="${waitingOnOthers}">Waiting on others <span class="automation-chip-count">${waitingOnOthers}</span></a>`
              : undefined)}
            ${desktopMedia?.matches === true ? '' : closureCalendarsButton()}</div>`
          + renderMissedRunsCard(missedRuns, { busy: missedRunsBusy, error: missedRunsError })
          + (creation === '' ? '' : `<div class="automation-overview-creation">${creation}</div>`)
          + (privateChecks && (chipFilter === null || chipFilter === 'needs-you') ? '<div data-private-checks hidden></div>' : '')
          + (attention && (chipFilter === null || chipFilter === 'needs-you') ? '<div data-case-attention-slot></div>' : '')
          // D-348 §8 slice 2 — offers wait on no one: shown with everything, not under Needs you.
          + (expectedFiles && chipFilter === null ? '<div data-expected-files hidden></div>' : '')
          + (arrivalOffers && chipFilter === null ? `<div ${ARRIVAL_OFFERS_ATTR} hidden></div>` : '')
          // D-410 ruling 23, step 23c — the stalled workflows head Needs you, as the missed runs do the page.
          + (opts.stalledWorkflowsCaller !== undefined && (chipFilter === null || chipFilter === 'needs-you')
            ? renderStalledView(shownStalled(), { recipeName: nameFor }, { showEmpty: chipFilter === 'needs-you' })
            : '')
          // D-410 ruling 23, step 23e — the records' workflows moving or waiting, and those stalled but not yet due in
          // Needs you: the newest few, and the way to all of them.
          + (opts.workflowListCaller !== undefined && chipFilter === null
            ? renderOverviewWorkflows(shownWorkflowList(),
              new Set(shownStalled().workflows.map((workflow) => workflow.workflow_id)), { recipeName: nameFor })
            : '')
          + (loadError !== undefined
            ? `<div class="automation-load-error" ${AUTOMATION_ROUTE_ERROR_ATTR}="all" role="${loading ? 'status' : 'alert'}">
                <span>${e(loadError)}</span>
                <button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="all"
                  ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>
              </div>`
            : '')
          + (mutationError !== undefined
            ? `<p class="automation-row-error" role="alert">${e(mutationError)}</p>` : '')
          // A re-read keeps the list on screen (and what has focus in it).
          + (list !== ''
            ? list
            : shownPrompts().length > 0 || promptPanel?.hasDraft() || (recipeFilter === null && promptPanel && (!promptState.loaded || promptState.error))
              ? ''
              : loading
              ? '<p class="automation-section-hint" role="status">Loading…</p>'
              : `<p class="automation-section-hint" ${AUTOMATION_ROUTE_EMPTY_ATTR}>${e(chipFilter !== null
                ? 'Nothing here right now.'
                : filtered
                  ? 'This Recipe does not run on its own.'
                  : 'Nothing runs on its own yet. Switch a Recipe on from its page, or add a schedule.')}</p>`)
          + (!loading && !filtered && !loadError && chipFilter === null && list === '' && !shownPrompts().length && !residual.length
            ? `<p class="automation-section-hint"><a href="${e(emailSetupHref())}">Try drafting replies, preparing quotes or offering appointment times →</a></p>` : '')
          + (residual.length > 0
            ? `<section class="automation-recipe"><h2 class="automation-recipe-title">Checking for changes</h2>
                <ul class="automation-list">${residual.join('')}</ul></section>`
            : '');
      }
      case 'coming-up': {
        comingUpSelections = new Map(overviewPrompts().map(row => [row.schedule_id, { ...row }]));
        const { issues, entries, complete, pending } = agenda;
        const warning = issues.length ? `<div class="automation-agenda-warning" role="alert">
          <span><strong>Incomplete agenda</strong>${e(issues.join(' '))}</span>
          <button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="coming-up"
            ${loading ? 'aria-disabled="true"' : ''}>Retry</button>
        </div>` : '';
        const pendingText = entries.length ? 'Checking upcoming runs…' : 'Loading upcoming runs…';
        return `<div class="automation-overview-toolbar">${filterBar()}</div>`
          + '<p hidden role="status" data-agenda-return class="automation-section-hint"></p>'
          + warning
          + (pending ? `<p class="automation-section-hint" role="status">${pendingText}</p>` : '')
          + (comingUpOpening ? '<p class="automation-section-hint" role="status">Checking this scheduled prompt…</p>' : '')
          + (comingUpError ? `<p class="automation-load-error" role="alert" tabindex="-1" data-coming-up-prompt-error>${e(comingUpError)}</p>` : '')
          + (entries.length ? renderComingUp(entries, agendaNow, complete)
            : complete ? `<p class="automation-section-hint" ${AUTOMATION_COMING_UP_ATTR}>${filtered
              ? 'This Recipe has no upcoming runs.' : 'Nothing is due to run on its own.'}</p>` : '');
      }

      // A goal's page is always a detail.
      case 'goals':
        return '';
      // D-410 ruling 23, step 23e — the records' open workflows, each linking to its page.
      case 'workflows':
        return renderWorkflowList(shownWorkflowList(), { recipeName: nameFor }, {
          filters: filterBar(), status: workflowStatusFilter, recipeFiltered: recipeFilter !== null,
        });
      // D-410 ruling 22, step 3c — what finished, by when, with who decided.
      case 'done':
        // A Recipe chosen narrows Done to its runs; a conversation's calls belong to no recipe, as its prompts do not.
        return renderDoneView(recipeFilter === null ? done : {
          ...done,
          pages: done.pages.map((page) => {
            const chains = page.chains.filter((chain) => chain.run?.recipe_id === recipeFilter);
            return { ...page, chains, total: chains.length };
          }),
        }, {
          runTitle: (run) => {
            const dish = run.dish_id !== undefined ? dishes.find((d) => d.dish_id === run.dish_id) : undefined;
            const dishName = dish !== undefined
              ? dishLineName(dish, dishes.filter((other) => other.recipe_id === dish.recipe_id).length) : null;
            return dishName !== null ? `${nameFor(run.recipe_id)} · ${dishName}` : nameFor(run.recipe_id);
          },
          recipeName: nameFor,
        }, { filter: filterBar(), expanded: expandedDoneWorkflows });
      case 'auto-run': {
        const timers = timerList ?? visibleTimers();
        const narrowed = filtered || statusFilter !== 'all';
        return renderSection({
          section: 'auto_run',
          retryToken: 'auto-run',
          retryable: opts.autoRunListCaller !== undefined,
          title: 'Auto-run',
          toolbar: '',
          filters: filterBar() + (inWorkspace ? '' : hiddenWorkspaceAlerts('auto-run')),
          actions: errors.auto_run === undefined ? timerWarning(timers) : '',
          rows: timers.map(t => timerRow(t, inWorkspace)),
          loading,
          error: errors.auto_run === undefined ? undefined : timerReadError(),
          mutationError: undefined,
          emptyText: narrowed ? 'No timers match these filters.' : 'No recipes with automatic checks.',
          emptyAction: narrowed ? ' <button type="button" class="automation-button" data-clear-timer-filters>Clear filters</button>' : '',
        });
      }
      case 'dishes':
        return renderSection({
          section: 'dish',
          retryToken: 'dishes',
          retryable: opts.dishesListCaller !== undefined,
          title: 'Dishes',
          toolbar: (dishGroups ? '<button type="button" class="automation-button" data-automation-dish-groups>Dish groups</button>' : '') + addButton('dishes'),
          actions: sectionActions('dishes', 'below-toolbar'),
          filters: filterBar() + (errors.dishes === undefined ? dishReadWarning() : ''),
          rows: dishRows(inWorkspace),
          loading,
          error: errors.dishes,
          mutationError: mutationErrors.dishes,
          emptyText: !dishesWired ? 'This server does not do dishes yet.'
            : startsUnavailable() && (statusFilter === 'tripped' || statusFilter === 'waiting') ? 'The current status is unavailable.'
            : statusFilter !== 'all' || filtered ? 'No dishes match these filters.'
            : 'No dishes yet. Add a dish to save settings for a recipe.',
        });
      case 'triggers': {
        const visible = triggers.filter(triggerVisible);
        const narrowed = filtered || statusFilter !== 'all' || originFilter !== 'all';
        return renderSection({
          section: 'event_trigger',
          retryToken: 'triggers',
          retryable: opts.triggersListCaller !== undefined,
          title: 'Triggers',
          toolbar: addButton('triggers'),
          actions: sectionActions('triggers', 'below-toolbar'),
          filters: (inWorkspace ? '' : filterBar() + hiddenWorkspaceAlerts('triggers'))
            + (errors.triggers === undefined ? triggerReadWarning(triggers) : ''),
          rows: inWorkspace ? visible.map(compactTriggerRow) : visible.map(t => triggerItem(t).html),
          relatedRows: residualWatchRows(visible),
          loading,
          error: errors.triggers,
          mutationError: mutationErrors.watches,
          emptyText: narrowed ? 'No triggers match these filters.' : 'No triggers yet. Add one here or from a recipe.',
          emptyAction: narrowed ? ' <button type="button" class="automation-button" data-clear-trigger-filters>Clear filters</button>' : '',
          footer: `<details class="automation-trigger-help"><summary>How triggers work</summary>
            <p>A trigger runs a recipe when a matching change arrives. Some services send updates directly. Others need regular checks.</p>
            <p>Pause a trigger to stop that rule. Pausing a shared check can affect several rules. Recipe triggers can be paused and resumed. Only manual triggers can be removed here.</p>
          </details>`,
        });
      }
      case 'schedules':
        // D-266 — the missed-run card sits ABOVE the list, not inside a
        // row: it is one question about the outage, not an annotation on
        // each schedule. Empty string when nothing is waiting.
        return (inWorkspace ? '' : missedRunsCard()) + renderSection({
          section: 'schedule',
          retryToken: 'schedules',
          retryable: opts.schedulesListCaller !== undefined,
          title: 'Schedules',
          rows: inWorkspace ? visibleWorkspaceSchedules().map(compactScheduleRow) : scheduleRows(),
          loading,
          error: errors.schedules,
          mutationError: undefined,
          emptyText: filtered || statusFilter !== 'all'
            ? 'No schedules match these filters.'
            : 'No schedules yet. Add one here, or from a Recipe in the library.',
          toolbar: detailId === null ? closureCalendarsButton() + addButton('schedules') : '',
          actions: detailId === null ? sectionActions('schedules', 'below-toolbar') : '',
          filters: filterBar() + (inWorkspace ? '' : hiddenWorkspaceAlerts('schedules'))
            + (errors.schedules === undefined ? scheduleReadWarning(schedules) : ''),
        });
    }
  };

  // ── R21 detail — `#automation/<section>/<id>`: one rule's facts +
  // the SAME action machinery (toggle/re-arm/remove buttons carry the
  // section+id, so the delegated handler and post-mutation re-list work
  // unchanged; the detail re-renders with fresh data). No new rpc — the
  // list entries carry everything shown; full run history lives in Logs.
  const detailBackButton = (inWorkspace: boolean, extraClass = ''): string => {
    const backSection = openedWorkflowFromDone() ? 'done' : detailReturnSection ?? activeSection;
    return `<button type="button" class="automation-button${extraClass}"
      data-recued-automation-back>${inWorkspace ? 'Close details' : `Back to ${e(SECTION_LABEL[backSection])}`}</button>`;
  };
  const renderDetail = (inWorkspace = false): string => {
    const back = detailBackButton(inWorkspace);
    const fromAgenda = detailReturnSection === 'coming-up';
    const stale = fromAgenda && activeSection === 'schedules' && errors.schedules !== undefined;
    const dishWarning = (id: string | undefined): string => {
      if (!fromAgenda || !id) return '';
      const dish = dishes.find(item => item.dish_id === id);
      if (!dish || errors.dishes !== undefined) return 'Dish status is unknown. Return to Coming up to retry.';
      return dish.enabled ? '' : 'This dish is off. Its automatic runs are paused.';
    };
    let warning = '';
    const facts = (pairs: Array<[string, string]>): string =>
      `<dl class="automation-detail-facts">${pairs
        .map(([k, v]) => `<dt>${e(k)}</dt><dd>${v}</dd>`)
        .join('')}</dl>`;
    const heading = (content: string): string =>
      `<h2 class="automation-section-title" tabindex="-1" `
      + `${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}>${content}</h2>`;
    const header = (
      kind: string,
      title: string,
      state: { label: string; armed: ArmedState },
    ): string => `<header class="automation-detail-header">
      <div class="automation-detail-identity">
        ${inWorkspace ? '' : `<p class="automation-detail-kind">${e(kind)}</p>`}${heading(title)}
      </div>
      <p class="automation-detail-state" data-armed="${state.armed}">
        ${inWorkspace ? '' : '<span>State</span>'}<strong>${e(state.label)}</strong>
      </p>
      ${detailId && (activeSection === 'dishes' || activeSection === 'auto-run' || activeSection === 'triggers' || activeSection === 'schedules')
        && !(activeSection === 'dishes' && !dishes.some(row => row.dish_id === detailId))
        && !(activeSection === 'auto-run' && errors.auto_run !== undefined)
        ? `<a class="automation-button" href="${e(flowHref(activeSection, detailId))}">View flow</a>` : ''}
      ${inWorkspace ? back : ''}
    </header>`;
    const section = (label: string, content: string): string =>
      `<section class="automation-detail-section" aria-label="${e(label)}">
        <h3>${e(label)}</h3>${content}
      </section>`;
    const timeSlot = activeSection === 'schedules' && detailId === timeEditor?.id
      ? '<div data-recued-schedule-time-slot></div>' : '';
    let body: string | null = null;
    if (activeSection === 'schedules') {
      const s = schedules.find((x) => x.schedule_id === detailId);
      if (s !== undefined) {
        const mutationError = scheduleMutationErrors.get(s.schedule_id);
        const state = scheduleState(s);
        const timing = scheduleTiming(s);
        const target = scheduleTargets.get(s.schedule_id)!;
        const pending = s.timed_pause?.pending;
        const zone = scheduleZone(s);
        const workingDay = s.mode !== 'one_shot' && readMonthlyWorkingDay(s.cron_expression.trim().split(/\s+/));
        const calendar = workingDayCalendars?.find(row => row.calendar_id === s.working_day_calendar?.calendar_id);
        const timingZone = s.timed_pause?.pending ? s.timed_pause.time_zone
          : workingDay ? s.time_zone ?? opts.serverTimeZone?.() : undefined;
        // The cutoff already names the saved zone. Keep the offset on both
        // instants (they can span a clock change) without repeating the IANA name.
        const timingDate = (at: number, showZoneName = true): string => timingZone
          ? formatReminderTimePreview(at, timingZone) + (showZoneName ? ` (${timingZone})` : '') : formatDateTime(at);
        warning = target.dishOff ? 'This dish is off. Its automatic runs are paused.'
          : fromAgenda && target.unresolved ? 'Dish status is unknown. Return to Coming up to retry.' : '';
        const settingsDish = !target.unresolved && errors.dishes === undefined && dishes.find(dish =>
          dish.recipe_id === s.recipe_id && dish.publisher_id === s.publisher_id
          && (s.dish_id === undefined ? dish.is_default : dish.dish_id === s.dish_id));
        body = `
          <header class="automation-detail-header automation-schedule-heading">
            <div class="automation-detail-identity">
              ${heading(`<a href="${e(recipeHref(s.recipe_id))}">${e(nameFor(s.recipe_id))}</a>`
                + (target.label ? ` · ${e(target.label)}` : ''))}
              <p class="automation-detail-state" data-armed="${state.armed}"><strong>${e(state.label)}</strong></p>
            </div>
            <a class="automation-button" href="${e(flowHref('schedules', s.schedule_id))}">View flow</a>
            ${back}
          </header>
          ${!inWorkspace && !fromAgenda ? scheduleReadWarning([s]) : ''}
          <section class="automation-detail-section automation-schedule-controls" aria-label="Controls">
            ${pending ? `<p class="automation-resume-time">Paused until ${e(timingDate(pending.until_at))}</p>` : ''}
            ${facts([[stale ? 'Scheduled time' : timing.label, e(timing.at === null ? '—' : timingDate(timing.at, !pending) + timing.suffix)]])}
            <div class="automation-row-actions automation-schedule-switches">
              ${pending ? '' : `<button type="button" class="automation-button" ${ACTION_ATTR}="toggle:schedule:${!s.enabled ? 'on' : 'off'}" ${ROW_ID_ATTR}="${e(s.schedule_id)}"${mutationBusyAttrs('schedule', s.schedule_id, 'toggle')}>${e(mutationToggleLabel('schedule', s.schedule_id, s.enabled ? 'Pause' : 'Resume', !s.enabled))}</button>`}
              ${opts.schedulePauseCallers && s.timed_pause ? '<div data-schedule-pause-slot></div>' : ''}
              ${opts.schedulesRescheduleCaller && s.reschedule_revision && s.reschedule_identity
                ? `<button type="button" class="automation-button" data-recued-reschedule-one-off="${e(s.schedule_id)}"${busy.has(s.schedule_id) || timeEditor?.id === s.schedule_id || timeEditor?.panel.pending() ? ' disabled' : ''}>Reschedule</button>` : ''}
            </div>
            ${mutationError === undefined ? '' : `<p class="automation-row-error" role="alert">${e(mutationError)}</p>`}
          </section>
          ${timeSlot}
          <div class="automation-detail-grid">
          ${section('Timing', facts([
            ['Cadence', inWorkspace && s.mode === 'one_shot' && s.enabled && s.next_run_at === s.run_at ? 'Once' : scheduleCadence(s)],
            ...(zone && s.mode !== 'one_shot' ? [['Time zone', e(zone)] as [string, string]] : []),
            ...(calendar ? [['Closure calendar', e(calendar.name)] as [string, string]] : []),
            ...(s.working_day_closed_dates?.length ? [['Closed dates', e(s.working_day_closed_dates.join(', '))] as [string, string]] : []),
            ...(s.mailbox_sync ? [['Mailbox sync', e(s.mailbox_sync.slug + ' · within ' + s.mailbox_sync.max_age_minutes + ' minutes')] as [string, string]] : []),
          ]) + (workingDaySchedulesAvailable && opts.workingDaySchedulePreview && opts.schedulesUpdateCaller && opts.recipeEntriesCaller
            && workingDay
              ? `<button type="button" class="automation-button" data-edit-working-day-schedule="${e(s.schedule_id)}">Edit timing</button>` : '')
            + (!timingEditAvailable || !opts.recurringTimingCallers || !opts.schedulesListCaller || s.mode === 'one_shot' || workingDay ? ''
              : s.preapproval ? '<p class="automation-detail-note">The next run is approved. Remove that approval to change the timing.</p>'
              : `<button type="button" class="automation-button" data-edit-recurring-timing="${e(s.schedule_id)}"${busy.has(s.schedule_id) || timeEditor?.id === s.schedule_id || timeEditor?.panel.pending() ? ' disabled' : ''}>Edit timing</button>`)
            + (opts.scheduleSkipCallers && s.occurrence_skip ? '<div data-schedule-skip-slot></div>' : '')
            + (mailboxSyncAvailable && s.mode !== 'one_shot' && opts.mailboxCallers && opts.schedulesUpdateCaller
              ? `<button type="button" class="automation-button" data-edit-schedule-mailbox-sync="${e(s.schedule_id)}">
                ${s.mailbox_sync ? 'Edit mailbox requirement' : 'Set mailbox requirement'}</button>` : ''))}
          ${section('Recent activity', `${facts([
            ['Last run', e(`${formatDateTime(s.last_run_at)}${s.last_status && !mailboxSyncSkipIsLatest(s) ? ` (${scheduleRunWords(s)})` : ''}`)],
            ...(s.mailbox_sync_skip ? [[
              'Last mailbox sync skip',
              e(`${formatDateTime(s.mailbox_sync_skip.at)} · ${s.mailbox_sync_skip.slug}. ${mailboxSyncSkipReason(s.mailbox_sync_skip)}
                ${s.mailbox_sync_skip.last_synced_at === null ? '' : `Last synced ${formatDateTime(s.mailbox_sync_skip.last_synced_at)}.`}`),
            ] as [string, string]] : []),
            // D-266 — the forensic pair. `Last run` says when it stopped;
            // `Before that` says whether it was running normally before it
            // did, which is the question you actually have in front of a
            // stale or errored schedule. Shown as '—' rather than hidden:
            // "it has only ever run once" is itself an answer.
            ['Before that', e(formatDateTime(s.prev_run_at ?? null))],
            ...(s.missed_cycles === undefined
              ? []
              : [[
                'Missed since',
                e(s.missed_cycles === 'unknown'
                  ? 'at least one run'
                  : `${s.missed_cycles + 1} run${s.missed_cycles === 0 ? '' : 's'}`),
              ] as [string, string]]),
          ])}
          ${s.last_error ? `<p class="automation-row-error">${e(s.last_error)}</p>` : ''}`)}
          </div>
          ${opts.rehearsalCall && s.mode !== 'one_shot' ? '<div data-schedule-ai-calls-slot></div>' : ''}
          ${opts.scheduleFailureTestCaller && s.failed_run_test ? section('Failed-run testing', `
            <div class="automation-row-actions">
              <button type="button" class="automation-button" ${ACTION_ATTR}="failure-test:schedule" ${ROW_ID_ATTR}="${e(s.schedule_id)}"
                aria-pressed="${s.failed_run_test.enabled}"${busy.has(s.schedule_id) ? ' aria-disabled="true" aria-busy="true"' : ''}>Keep latest failed run for testing</button>
              ${s.failed_run_test.latest ? `<a href="${e(serializeShellRoute('logs', s.failed_run_test.latest.run_id))}">Review failed run</a>` : ''}
            </div>`) : ''}
          ${section('Schedule options', `
          <div class="automation-row-actions">
            ${settingsDish && canConfigureDish(settingsDish)
              ? `<button type="button" class="automation-button" ${ACTION_ATTR}="configure:dish" ${ROW_ID_ATTR}="${e(settingsDish.dish_id)}"${mutationBusyAttrs('dish', settingsDish.dish_id, 'configure')}>Recipe settings</button>` : ''}
            ${s.preapproval ? renderPreapprovalButtons('schedule', s.schedule_id, s.preapproval.proposal_id)
              : !s.timed_pause?.pending && opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && s.lifecycle_revision !== undefined
                  && canPreapprove('next_schedule')
                ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:schedule" ${ROW_ID_ATTR}="${e(s.schedule_id)}">Look at the next run</button>` : ''}
            <span class="automation-detail-remove">${renderDeleteButtons('schedule', s.schedule_id)}</span>
          </div>`)}`;
      }
    } else if (activeSection === 'workflows' && detailId !== null) {
      // D-410 ruling 23, step 23e — a workflow's own page.
      const names = { recipeName: nameFor };
      const state: WorkflowPageState = workflowPage?.workflow_id === detailId ? workflowPage.state
        : { view: undefined, loadError: null, replaying: null, closing: false, replayed: null, actionError: null };
      body = renderWorkflowPage(state, names, heading);
    } else if (activeSection === 'dishes' && detailId !== null) {
      const d = dishes.find((x) => x.dish_id === detailId);
      const runs = dishHistory?.dish_id === detailId ? dishHistory.runs : null;
      const historyError = dishHistoryError?.dish_id === detailId
        ? dishHistoryError.message
        : null;
      const historyLoading = dishHistoryRequest?.dish_id === detailId;
      const historyBlock = opts.dishesHistoryCaller === undefined
        ? ''
        : historyError !== null
          ? `<div class="automation-load-error"
              ${DISH_HISTORY_ERROR_ATTR}="${e(detailId)}"
              role="${historyLoading ? 'status' : 'alert'}">
              <span>Could not load run history: ${e(historyError)}</span>
              <button type="button" class="automation-button"
                ${DISH_HISTORY_RETRY_ATTR}="${e(detailId)}"
                ${historyLoading ? 'aria-disabled="true" aria-busy="true"' : ''}>
                ${historyLoading ? 'Retrying…' : 'Retry'}
              </button>
            </div>`
          : runs === null
          ? '<p class="automation-empty">Loading history…</p>'
          : runs.length === 0
            ? '<p class="automation-empty">No runs recorded for this dish.</p>'
            : `<ul class="automation-rows" ${DISH_HISTORY_ATTR}="${e(detailId)}">${runs
                .map((r) => `<li data-run-status="${e(r.commit_status)}">
                  <div><p class="automation-row-title">${e(formatDateTime(r.started_at))}</p>
                  <div class="automation-row-meta">
                    <span>${e(r.commit_status)}</span>
                    <span>${e(`${r.duration_ms}ms`)}</span>
                    ${r.trigger_source !== null ? `<span>${e(r.trigger_source)}</span>` : ''}
                  </div>
                  ${r.error !== null ? `<div class="automation-row-meta"><span class="automation-row-error">${e(r.error)}</span></div>` : ''}
                  ${runDecisionLine(r)}
                  </div></li>`)
                .join('')}</ul>`;
      if (errors.dishes !== undefined) {
        body = `${inWorkspace ? back : ''}<div class="automation-load-error" role="alert">
          <span>Could not verify this dish. ${e(errors.dishes)}</span>
          ${inWorkspace ? '' : `<button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="dishes"
            ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>`}
        </div>${section('History', historyBlock)}`;
      } else if (d !== undefined) {
        const origin = dishOrigin(d);
        // D-410 slice 9's other half, its last part (ruling 27) — what it answers and its sales settings, after its
        // settings, while it is switched over (its controls write only then): the controls its line had, wired as there.
        const lineView = aiAutomationLine(d, (recipeEntries ?? []).find((entry) => entry.recipe_id === d.recipe_id)?.recipe,
          dishTitle(d));
        // D-410 slice 12b, its fourth part — where its invoice reminders go from, read for this page only, which shows them.
        const answersView = lineView === undefined || lineView.works !== undefined ? lineView : { ...lineView, ...reminderViewOf(d) };
        // D-410 part 5d, step 4b — an email automation's: a paid-documents automation answers no email.
        const answers = answersView !== undefined && answersView.works === undefined && aiAutomationLineState(answersView) !== 'today'
          ? section('What it answers', renderAiAutomationAnswers(answersView)) : '';
        body = `
          ${header('Dish', `<a href="${e(recipeHref(d.recipe_id))}">${e(dishIdentity(d))}</a>`, { label: d.enabled ? 'On' : 'Paused', armed: d.enabled ? 'on' : 'off' })}
          <section class="dish-actions">${dishControls(d, true)}</section>
          ${section('What starts it', startsUnavailable()
            ? (inWorkspace ? '<p>Starts unavailable. Retry from the dish list.</p>' : dishReadWarning())
            : (d.enabled ? '' : '<p>This dish is paused. Automatic runs are skipped.</p>') + renderDishStarts(linkedStarts(d.dish_id), dishStartView()))}
          <div class="automation-detail-grid">
          ${section('Settings', facts([
            ['Origin', e(origin.label)],
            ['Config', e(Object.keys(d.config_overlay).length === 0
              ? 'recipe defaults'
              : `${Object.keys(d.config_overlay).length} value(s)`)],
            // D-410 ruling 23, step 23e — what one workflow of it follows.
            ['Workflow', renderDishWorkflowField(d, { editable: opts.dishesUpdateCaller !== undefined,
              saving: dishEntry?.dish_id === d.dish_id && dishEntry.saving,
              error: dishEntry?.dish_id === d.dish_id ? dishEntry.error : null })],
          ]))}
          ${section('History', historyBlock)}
          </div>
          ${aiWhatPanel?.panel.dish_id === d.dish_id ? '<div data-ai-automation-what-slot></div>' : ''}
          ${aiSettingsPanel?.dish_id === d.dish_id ? '<div data-ai-automation-settings-slot></div>' : ''}
          ${answers}
          ${aiLearnedPanel?.automation_id === d.dish_id ? '<div data-ai-automation-learned-slot></div>' : ''}
          ${aiLogPanel?.dish_id === d.dish_id ? '<div data-ai-automation-log-slot></div>' : ''}`;
      } else if (!loading) {
        // ⛔ D-215 § 9e — a RETIRED dish: its runs are in audit, its row is
        // not. Reachable without a stale bookmark — a one-shot retires
        // itself the moment it succeeds, so an open detail becomes this on
        // the very next refresh. It must read as RETIRED, never as an error
        // and never as an empty state, because the history below is real.
        body = `
          ${header('Dish', 'Retired dish', { label: 'Retired', armed: 'off' })}
          ${section('About this dish', `
          <p class="automation-detail-note" ${DISH_RETIRED_ATTR}="${e(detailId)}">
            This dish no longer exists — a one-shot retires itself once it
            succeeds, and a config change replaces the dish it versioned.
            Its run history is kept.
          </p>`)}
          ${section('History', historyBlock)}`;
      }
    } else if (activeSection === 'triggers') {
      const t = triggers.find((x) => x.trigger_id === detailId);
      if (errors.triggers !== undefined) {
        body = `${back}<div class="automation-load-error" role="alert">
          <span>Could not verify this trigger. ${e(errors.triggers)}</span>
          ${inWorkspace || !opts.triggersListCaller ? '' : `<button type="button" class="automation-button" ${AUTOMATION_ROUTE_RETRY_ATTR}="triggers"
            ${loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${loading ? 'Retrying…' : 'Retry'}</button>`}
        </div>`;
      } else if (t !== undefined) {
        const target = targets.get(t.trigger_id)!;
        const recipe = nameFor(t.recipe_id);
        const subject = e(triggerSubject(t));
        const flow = `<a class="automation-button" href="${e(flowHref('triggers', t.trigger_id))}" aria-label="View flow for ${subject}">View flow</a>`;
        const toggle = mutationToggleLabel('event_trigger', t.trigger_id, t.enabled ? 'Pause' : 'Resume', !t.enabled);
        const fact = triggerStart(t);
        const starts = fact ?? eventTriggerInWords(t);
        const poll = pollStatusBlock(t);
        const mutationError = triggerMutationErrors.get(t.trigger_id);
        const exactConditions: Array<[string, string]> = [];
        if (fact === null) {
          exactConditions.push(['Pattern', `<code>${e(t.pattern)}</code>`]);
          if (t.filter && Object.keys(t.filter).length > 0) {
            const text = Object.entries(t.filter).map(([key, value]) => `${key} = ${String(value)}`).join(', ');
            exactConditions.push(['Filter', `<code>${e(text)}</code>`]);
          }
          if (t.fields && t.fields.length > 0) exactConditions.push(['Fields', e(t.fields.join(' / '))]);
          if (t.fills !== undefined) exactConditions.push(['The file goes into', `<code>${e(t.fills)}</code>`]);
        }
        body = `
          <header class="automation-detail-header automation-trigger-heading">
            <div class="automation-detail-identity">
              ${heading(`${e(target.label)} <a href="${e(recipeHref(t.recipe_id))}">${e(recipe)}</a>`)}
              <p class="automation-detail-state" data-armed="${triggerState(t)}">
                <strong>${triggerStateLabel(t)}</strong> · ${triggerOrigin(t)}${target.dishOff ? ' · Dish is off' : ''}
              </p>
            </div>
            ${inWorkspace ? flow : ''}
            ${back}
          </header>
          ${inWorkspace ? '' : triggerReadWarning([t])}
          <section class="automation-detail-section automation-trigger-controls" aria-label="What starts it">
            <h3>What starts it</h3>
            <p>${e(starts)}</p>
            <p class="automation-row-meta">${e(triggerActivity(t))} ${t.preapproval ? preapprovalBadge(t.preapproval.execution_status) : ''}</p>
            ${t.last_error ? `<p class="automation-row-error"><strong>Last error</strong> · ${e(t.last_error)}</p>` : ''}
            ${mutationError === undefined ? '' : `<p class="automation-row-error"${inWorkspace ? '' : ' role="alert"'}>${e(mutationError)}</p>`}
            <div class="automation-row-actions" role="group" aria-label="Controls for ${subject}">
              <button type="button" class="automation-button" aria-label="${e(toggle)} ${subject}"
                ${ACTION_ATTR}="toggle:event_trigger:${!t.enabled ? 'on' : 'off'}" ${ROW_ID_ATTR}="${e(t.trigger_id)}"${mutationBusyAttrs('event_trigger', t.trigger_id, 'toggle')}>${e(toggle)}</button>
              ${inWorkspace ? '' : flow}
              ${t.preapproval ? renderPreapprovalButtons('event_trigger', t.trigger_id, t.preapproval.proposal_id)
                : opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && t.lifecycle_revision !== undefined
                    && canPreapprove('next_trigger') && t.fills === undefined
                  ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:event_trigger" ${ROW_ID_ATTR}="${e(t.trigger_id)}">Look at the next run</button>` : ''}
              ${t.origin === 'recipe' ? '' : `<span class="automation-detail-remove">${renderDeleteButtons('event_trigger', t.trigger_id)}</span>`}
            </div>
            ${exactConditions.length ? `<details data-trigger-matching-rules${openTriggerMatches.has(t.trigger_id) ? ' open' : ''}><summary>Matching rules</summary>${facts(exactConditions)}</details>` : ''}
          </section>
          ${poll ? section('Checking for changes', poll) : ''}`;
      }
    } else {
      const a = autoRun.find(x => autoRunId(x) === detailId);
      if (errors.auto_run !== undefined) {
        // A failed read must not leave old timer controls live, including
        // when a saved pause is waiting for its first successful read.
        const title = a ? timerInfo(a).title : 'Auto-run';
        const error = detailId ? autoRunMutationErrors.get(detailId) : undefined;
        body = `${header('Auto-run', e(title), { label: 'Unverified', armed: 'waiting' })}
          ${error ? `<p class="automation-row-error" role="alert">${e(error)}</p>` : ''}
          ${inWorkspace ? '<p>Timer status unavailable. Retry from the list.</p>' : timerWarning([])}`;
      } else if (a !== undefined) {
        const t = timerInfo(a);
        const { id, title } = t;
        const mutationError = autoRunMutationErrors.get(id);
        const canConfigure = t.dish && !t.readIssue && canConfigureDish(t.dish);
        const next = t.at !== null ? formatClientDateTime(t.at, { includeWeekday: true }) : t.next;
        const times: Array<[string, string]> = [
          [t.at === null ? 'Status' : t.nextLabel, e(next)],
        ];
        if (t.earlierCheck) times.push(['Next check', e(t.earlierCheck)]);
        if (!t.readIssue) times.push(['Cadence', e(t.cadence)]);
        if (t.zone) times.push(['Window zone', e(t.zone)]);
        const controls = [
          timerSwitch(t, true),
          canConfigure ? `<button type="button" class="automation-button" ${ACTION_ATTR}="configure:auto_run" ${ROW_ID_ATTR}="${e(id)}"${mutationBusyAttrs('auto_run', id, 'configure')}>Configure</button>` : '',
          t.blocked ? '' : timerDishLink(t),
          a.preapproval ? renderPreapprovalButtons('auto_run', id, a.preapproval.proposal_id)
            : opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && a.lifecycle_revision !== undefined && !a.auto_disabled
                && a.dish_id && !t.blocked && !t.readIssue && canPreapprove('next_auto_run')
              ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:auto_run" ${ROW_ID_ATTR}="${e(id)}">Look at the next run</button>` : '',
        ].join('');
        body = `
          ${header('Auto-run', `<a href="${e(recipeHref(a.recipe_id))}">${e(title)}</a>`, t)}
          ${!inWorkspace ? timerWarning([t]) : ''}
          ${t.blocked ? `<div class="timer-parent-note"><span>This timer can run only when its dish is on. Check the other rules before resuming.</span>${timerDishLink(t)}</div>` : ''}
          ${section('Timing', facts(times))}
          ${!controls && !mutationError ? '' : section('Controls', `
            ${mutationError === undefined ? '' : `<p class="automation-row-error" role="alert">${e(mutationError)}</p>`}
            <div class="automation-row-actions">${controls}</div>`)}
          ${section('Recent activity', `${facts([
            ['Last finished', e(formatDateTime(a.last_finished_at))],
            ['Last failure', e(formatDateTime(a.last_failure_at))],
          ])}
          ${a.last_failure_reason ? `<p class="automation-row-error">${e(a.last_failure_reason)}</p>` : ''}`)}`;
      }
    }
    const workspace = inWorkspace ? workspaceSection() : null;
    return `
      <section class="automation-detail${activeSection === 'schedules' ? ' automation-schedule-detail' : activeSection === 'auto-run' ? ' automation-timer-detail' : ''}${inWorkspace ? ' automation-rule-inspector' : ''}" data-recued-automation-detail="${e(detailId ?? '')}"${workspace ? ` aria-label="${RULE_WORKSPACES[workspace].label}"` : ''}>
        ${body === null || (!inWorkspace && activeSection !== 'schedules' && activeSection !== 'triggers' && activeSection !== 'workflows') ? back : ''}
        ${warning ? `<p role="alert" class="automation-load-error">${e(warning)}</p>` : ''}
        ${stale && body ? '<p role="alert" class="automation-load-error">Showing the last known settings. Return to Coming up to retry.</p>' : ''}
        ${body ?? (loading
          ? '<p>Loading…</p>'
          : stale ? '<p role="alert">Could not load this rule. Return to Coming up to retry.</p>'
            : '<p>This rule no longer exists — it may have been removed.</p>')}
        ${body === null ? timeSlot : ''}
        ${inWorkspace || activeSection === 'workflows' ? '' : `<p class="automation-section-hint">Runs land in <a href="${e(serializeRecipeRunsAddress(openRuleRecipeId()))}">Logs<span aria-hidden="true">.</span></a></p>`}
      </section>`;
  };

  const focusRenderedDetailHeading = (opening = false): void => {
    const heading = routeRoot.querySelector?.(
      `[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`,
    ) as HTMLElement | null | undefined;
    const fallback = routeRoot.querySelector?.(
      '[data-recued-automation-back]',
    ) as HTMLElement | null | undefined;
    if (opening && !showRuleWorkspace() && (activeSection === 'auto-run' || activeSection === 'dishes' || activeSection === 'schedules' || activeSection === 'triggers' || detailReturnSection === 'coming-up')) {
      restoreListScroll(opts.root, { top: 0, left: 0 });
    }
    (heading ?? fallback)?.focus?.({ preventScroll: true });
  };

  /** Keep a deep-linked or repainted active tab visible inside the narrow
   *  horizontal strip without moving the page vertically. `scrollIntoView`
   *  can also scroll ancestor containers, so adjust only this nav's own
   *  horizontal position from its painted geometry. */
  /** D-319 §5.4 — where focus lands in the nav: a view's own tab or, from a
   *  list by kind (it has no tab of its own), the nav's one keyboard stop. */
  const navTabFor = (token: string): HTMLElement | null | undefined =>
    (routeRoot.querySelector?.(`[${AUTOMATION_ROUTE_SUBNAV_ATTR}="${token}"]`)
      ?? routeRoot.querySelector?.(`[${AUTOMATION_ROUTE_SUBNAV_ATTR}][tabindex="0"]`)) as HTMLElement | null | undefined;

  const scheduleHeading = () => routeRoot.querySelector?.<HTMLElement>(
    `[${AUTOMATION_ROUTE_SECTION_ATTR}="schedule"] .automation-section-title`,
  ) ?? routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`);

  const triggerListHeading = () => routeRoot.querySelector?.<HTMLElement>(
    `[${AUTOMATION_ROUTE_SECTION_ATTR}="event_trigger"] .automation-section-title`,
  );

  const focusRuleListReturn = (focus: AutomationActionFocus | null, position?: AutomationWorkspacePosition): void => {
    const row = focus && findActionFocusTarget(focus);
    const workspaceListHeading = routeRoot.querySelector?.<HTMLElement>(
      `.automation-rule-workspace .automation-section-title`,
    );
    if (activeSection === 'coming-up' && !row) {
      const notice = routeRoot.querySelector?.<HTMLElement>('[data-agenda-return]');
      if (notice) {
        notice.hidden = false;
        notice.textContent = 'This run is no longer listed. Check the current agenda.';
      }
      restoreListScroll(opts.root, { top: 0, left: 0 });
      focusListTarget(navTabFor('coming-up'));
      return;
    }
    if (!row && activeSection === 'triggers') {
      restoreListScroll(opts.root, { top: 0, left: 0 });
      focusListTarget(triggerListHeading());
      return;
    }
    if (position) restoreWorkspacePosition(position);
    focusListTarget(row ?? workspaceListHeading ?? navTabFor(activeSection));
    if (!position || !workspaceListElement()) row?.scrollIntoView?.({ block: 'nearest' });
  };

  const revealRailItem = (rail: HTMLElement | null | undefined, active: HTMLElement | null | undefined): void => {
    if (rail == null || active == null) return;
    const navRect = rail.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < navRect.left) {
      rail.scrollLeft -= navRect.left - activeRect.left;
    } else if (activeRect.right > navRect.right) {
      rail.scrollLeft += activeRect.right - navRect.right;
    }
  };
  const revealActiveSubnav = (): void => {
    const nav = routeRoot.querySelector?.<HTMLElement>('.automation-subnav');
    revealRailItem(nav, nav?.querySelector<HTMLElement>(`[${AUTOMATION_ROUTE_SUBNAV_ATTR}][aria-selected="true"]`));
  };
  const workflowVersions = () => routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_WORKFLOW_VERSIONS_ATTR}]`);
  const checkedWorkflowVersion = (rail: HTMLElement | null | undefined) =>
    rail?.querySelector?.<HTMLInputElement>(`[${AUTOMATION_WORKFLOW_VERSION_ATTR}]:checked`);
  const revealActiveWorkflowVersion = (): void => {
    const rail = workflowVersions();
    revealRailItem(rail, checkedWorkflowVersion(rail)?.parentElement);
  };
  const onRouteResize = (): void => {
    placeOverviewMenu();
    revealActiveWorkflowVersion();
  };

  const mountRehearsal = (): void => {
    const traceRule = opts.rehearsalCall && activeSection === 'triggers' && errors.triggers === undefined
      ? triggers.find(item => item.trigger_id === detailId && automationTraceDealRule(item.pattern))
      : undefined;
    if (tracePanel && tracePanel.id !== traceRule?.trigger_id) {
      tracePanel.panel?.dispose();
      tracePanel.host.remove();
      tracePanel = null;
    }
    if (dealPausesPanel && dealPausesPanel.id !== traceRule?.trigger_id) {
      dealPausesPanel.panel?.dispose();
      dealPausesPanel.host.remove();
      dealPausesPanel = undefined;
    }
    if (activeSection === 'triggers' && (errors.triggers !== undefined || !detailId || !targets.has(detailId))) return;
    if (traceRule && opts.rehearsalCall) {
      const call = opts.rehearsalCall;
      const detail = routeRoot.querySelector?.<HTMLElement>('[data-recued-automation-detail]');
      if (detail) {
        if (!dealPausesPanel) {
          const host = doc.createElement('details');
          const summary = doc.createElement('summary');
          summary.textContent = 'Pause for a deal';
          host.append(summary);
          const entry = { host, id: traceRule.trigger_id, panel: undefined as ReturnType<typeof mountAutomationDealPausesPanel> | undefined };
          dealPausesPanel = entry;
          host.addEventListener('toggle', () => {
            if (!host.open || entry.panel || disposed || dealPausesPanel !== entry || !routeRoot.contains(host)) return;
            entry.panel = mountAutomationDealPausesPanel({ host, triggerId: entry.id, call,
              ...(opts.beginRehearsalWork ? { beginWork: opts.beginRehearsalWork } : {}) });
          });
        }
        detail.append(dealPausesPanel.host);
      }
    }
    if (activeSection === 'schedules' && schedules.find(s => s.schedule_id === detailId)?.mode === 'one_shot') return;
    if (opts.rehearsalCall && activeSection === 'schedules' && detailId !== null) {
      const scheduleId = detailId;
      let entry = localWritePanels.get(scheduleId);
      if (!entry) {
        if (localWritePanels.size >= 10) {
          const idle = [...localWritePanels].find(([, item]) => !item.panel?.pending());
          if (idle) { idle[1].panel?.dispose(); idle[1].host.remove(); localWritePanels.delete(idle[0]); }
        }
        const host = doc.createElement('details'), summary = doc.createElement('summary');
        summary.textContent = 'Scheduled local writes'; host.append(summary);
        entry = { host, panel: null }; localWritePanels.set(scheduleId, entry);
        const item = entry;
        host.addEventListener('toggle', () => {
          if (!host.open || item.panel || disposed || !routeRoot.contains(host)) return;
          item.panel = mountScheduledLocalWritesPanel({ host, scheduleId, call: opts.rehearsalCall! });
        });
      }
      routeRoot.querySelector?.('[data-recued-automation-detail]')?.append(entry.host);
    }
    // D-341 slices B2b and B1b — "What it may do without asking", on a recurring schedule's, an
    // event trigger's or an auto-run's own page: its pre-approvals, and the writes its recipe could
    // make without asking. An auto-run is named by its timer's dish; with none, nobody switched
    // it on, so there is nothing to allow yet.
    const timerDish = activeSection === 'auto-run' && detailId !== null
      ? autoRun.find(item => autoRunId(item) === detailId)?.dish_id ?? null : null;
    if (opts.rehearsalCall && detailId !== null
      && (activeSection === 'schedules' || activeSection === 'triggers' || timerDish !== null)) {
      const call = opts.rehearsalCall;
      const trigger: TriggerPreapprovalTrigger = activeSection === 'schedules'
        ? { kind: 'schedule', schedule_id: detailId }
        : activeSection === 'triggers'
          ? { kind: 'event_trigger', trigger_id: detailId }
          : { kind: 'auto_run', dish_id: timerDish! };
      const key = JSON.stringify(trigger);
      let entry = preapprovalPanels.get(key);
      if (!entry) {
        if (preapprovalPanels.size >= 10) {
          const idle = [...preapprovalPanels].find(([, item]) => !item.panel?.pending());
          if (idle) { idle[1].panel?.dispose(); idle[1].host.remove(); preapprovalPanels.delete(idle[0]); }
        }
        const host = doc.createElement('details'), summary = doc.createElement('summary');
        summary.textContent = 'What it may do without asking'; host.append(summary);
        (preapprovalSupport ??= createTriggerPreapprovalSupport((args) => call('collection.contract.triggerPreapprovalChoices', args)))
          .show(host, trigger, { openWhenOn: true });
        entry = { host, panel: null }; preapprovalPanels.set(key, entry);
        const item = entry;
        host.addEventListener('toggle', () => {
          if (!host.open || item.panel || disposed || !routeRoot.contains(host)) return;
          item.panel = mountTriggerPreapprovalPanel({ host, trigger, callers: {
            choices: (args) => call('collection.contract.triggerPreapprovalChoices', args),
            grant: (args) => call('collection.contract.grantTriggerPreapproval', args),
            revoke: (args) => call('collection.contract.revokeTriggerPreapproval', args),
          }, ...(opts.subscribe !== undefined ? { subscribe: opts.subscribe } : {}) });
        });
      }
      routeRoot.querySelector?.('[data-recued-automation-detail]')?.append(entry.host);
    }
    if (!opts.rehearsalCall || detailId === null) return;
    const kind = activeSection === 'triggers' ? 'trigger' : activeSection === 'schedules' ? 'schedule' : activeSection === 'auto-run' ? 'timer' : null;
    if (!kind) return;
    const timer = kind === 'timer' ? autoRun.find(item => autoRunId(item) === detailId) : undefined;
    if (kind === 'timer' && !timer?.dish_id) return;
    const target: RehearsalTarget = { kind, id: timer?.dish_id ?? detailId };
    const key = JSON.stringify([target.kind, target.id]);
    const ensureRehearsal = (item: NonNullable<ReturnType<typeof rehearsalPanels.get>>) =>
      item.panel ??= mountAutomationRehearsalPanel({ host: item.host, target, call: opts.rehearsalCall!,
        ...(opts.beginRehearsalWork ? { beginWork: opts.beginRehearsalWork } : {}), onActivated: () => { void loadAll(); } });
    let entry = rehearsalPanels.get(key);
    if (!entry) {
      if (rehearsalPanels.size >= 10) {
        const idle = [...rehearsalPanels].find(([, item]) => !item.panel?.hasUnsavedChanges() && !item.panel?.hasInFlightWork());
        if (idle) { idle[1].panel?.dispose(); idle[1].host.remove(); rehearsalPanels.delete(idle[0]); }
        else {
          const notice = doc.createElement('p'); notice.textContent = 'Ten rehearsals have unfinished edits or work. Finish one before opening another.';
          routeRoot.querySelector?.('[data-recued-automation-detail]')?.append(notice); return;
        }
      }
      const host = doc.createElement('details'), summary = doc.createElement('summary');
      summary.textContent = 'Rehearsal and reviewed activation'; host.append(summary);
      entry = { host, panel: null }; rehearsalPanels.set(key, entry);
      const item = entry;
      host.addEventListener('toggle', () => {
        if (!host.open || item.panel || disposed || !routeRoot.contains(host)) return;
        ensureRehearsal(item);
      });
    }
    const detail = routeRoot.querySelector?.('[data-recued-automation-detail]');
    if (traceRule && detail) {
      if (!tracePanel) {
        const host = doc.createElement('details');
        const summary = doc.createElement('summary');
        summary.textContent = 'Trace next change';
        host.append(summary);
        const item = { id: traceRule.trigger_id, host, panel: null as ReturnType<typeof mountAutomationTracePanel> | null };
        tracePanel = item;
        const rehearsal = entry;
        host.addEventListener('toggle', () => {
          if (!host.open || item.panel || disposed || tracePanel !== item || !routeRoot.contains(host)) return;
          item.panel = mountAutomationTracePanel({
            host, triggerId: item.id, call: opts.rehearsalCall!,
            useInRehearsal: async scenario => {
              rehearsal.host.open = true;
              const panel = ensureRehearsal(rehearsal);
              await panel.whenLoaded();
              if (disposed || tracePanel !== item || !host.isConnected) throw new Error('Open this rule again to use its captured change.');
              panel.addCapturedCase(scenario);
            },
          });
        });
      }
      detail.append(tracePanel.host);
    }
    detail?.append(entry.host);
    if (pendingRehearsalOpen) {
      if (routeInteractions > 0 || kind !== 'trigger' || detailId !== opts.initialDetailId) pendingRehearsalOpen = false;
      else if (entry.host.isConnected) {
        pendingRehearsalOpen = false;
        entry.host.open = true;
        ensureRehearsal(entry);
        entry.host.scrollIntoView?.({ block: 'start' });
      }
    }
  };

  const render = (): void => {
    // Completing the initial list read replaces the button. Keep the pressed node through its click.
    if (holdingGroupButton) {
      groupRedrawPending = true;
      return;
    }
    // D-410 slice 4b — a log whose dish's page is gone goes with it, and so does its What it does (or one whose dish
    // keeps no AI automation now).
    if (aiLogPanel !== null && (activeSection !== 'dishes' || detailId !== aiLogPanel.dish_id)) {
      aiLogPanel.dispose();
      aiLogPanel = null;
    }
    // D-410 slice 7, part 3 — and its learned rules.
    if (aiLearnedPanel !== null && (activeSection !== 'dishes' || detailId !== aiLearnedPanel.automation_id)) {
      aiLearnedPanel.dispose();
      aiLearnedPanel = null;
    }
    // D-410 slice 9 (ruling 27) — and its settings (or ones whose dish keeps none now). Each read of the dishes tells
    // them of a change (`ensureAiSettings`), and nothing else changes a dish's AI automation.
    if (aiSettingsPanel !== null && (activeSection !== 'dishes' || detailId !== aiSettingsPanel.dish_id
      || dishes.find((dish) => dish.dish_id === aiSettingsPanel!.dish_id)?.ai_automation === undefined)) {
      aiSettingsPanel.dispose();
      aiSettingsPanel = null;
    }
    // Slice 9's other half, its last part — while a write of its dish is in flight (what it answers is on the same page),
    // its settings keep nothing: each write is the dish's whole setting, so two at once would lose one.
    aiSettingsPanel?.hold(busy.has(aiSettingsPanel.dish_id));
    if (aiWhatPanel !== null && (activeSection !== 'dishes' || detailId !== aiWhatPanel.panel.dish_id
      || dishes.find((dish) => dish.dish_id === aiWhatPanel!.panel.dish_id)?.ai_automation === undefined)) {
      aiWhatPanel.panel.dispose();
      aiWhatPanel = null;
    }
    // Preserve the focused control when async reads replace the list markup.
    const activeElement = doc.activeElement as HTMLElement | null | undefined;
    const editingName = renamingDishId ? routeRoot.querySelector?.<HTMLInputElement>(`[${DISH_RENAME_INPUT_ATTR}]`) : null;
    if (editingName?.getAttribute(DISH_RENAME_INPUT_ATTR) === renamingDishId) renameDraft = editingName.value;
    const selection = editingName && activeElement === editingName
      ? [editingName.selectionStart, editingName.selectionEnd, editingName.selectionDirection] as const : null;
    const priorOpenMenu = openOverviewMenu();
    const openMenuKey = priorOpenMenu?.getAttribute(AUTOMATION_OVERVIEW_MENU_ATTR);
    const focusedMenu = activeElement?.closest?.(`[${AUTOMATION_OVERVIEW_MENU_ATTR}]`);
    const focusedMenuKey = focusedMenu?.getAttribute(AUTOMATION_OVERVIEW_MENU_ATTR);
    const focusedMenuSummary = activeElement?.tagName === 'SUMMARY';
    const focusedMenuLink = focusedMenu ? activeElement?.getAttribute('href') : undefined;
    const desktopWorkspace = showRuleWorkspace() ? workspaceSection() : null;
    const desktopPromptCreate = showDesktopPromptCreate();
    const priorPromptFields = promptCreateFields();
    const promptFieldsScroll = priorPromptFields ? readListScroll(priorPromptFields) : undefined;
    const showList = detailId === null || desktopWorkspace !== null;
    const agenda = comingUpAgenda();
    const agendaNow = (opts.now ?? Date.now)();
    const agendaScroll = activeSection === 'coming-up' && routeRoot.querySelector?.('.automation-agenda')
      ? readListScroll(opts.root) : undefined;
    const priorWorkflowVersions = workflowVersions();
    const priorWorkflowVersion = checkedWorkflowVersion(priorWorkflowVersions)?.value;
    const workflowVersionsScroll = priorWorkflowVersions ? readListScroll(priorWorkflowVersions) : undefined;
    const doneScroll = activeSection === 'done' && doneHeading() ? readListScroll(opts.root) : undefined;
    const focusedDoneControl = activeSection === 'done' ? activeElement?.getAttribute?.(AUTOMATION_DONE_CONTROL_ATTR) : null;
    const workspacePosition = desktopWorkspace && routeRoot.querySelector?.('.automation-rule-workspace')
      ? captureWorkspacePosition() : undefined;
    const priorInspector = workspaceInspectorElement();
    const sameInspector = priorInspector?.getAttribute('data-recued-automation-detail') === detailId;
    const inspectorScroll = priorInspector && sameInspector ? readListScroll(priorInspector) : undefined;
    const priorDetail = priorInspector ?? routeRoot.querySelector?.<HTMLElement>('[data-recued-automation-detail]');
    const matchingRules = priorDetail?.querySelector?.<HTMLDetailsElement>('[data-trigger-matching-rules]');
    const priorTrigger = priorDetail?.getAttribute('data-recued-automation-detail');
    if (matchingRules && priorTrigger) {
      if (matchingRules.open) openTriggerMatches.add(priorTrigger);
      else openTriggerMatches.delete(priorTrigger);
    }
    const focusedMatchingRules = priorTrigger === detailId && matchingRules?.contains(activeElement ?? null);
    const focusedWorkspaceClose = priorTrigger === detailId && activeElement?.hasAttribute?.('data-recued-automation-back');
    const help = routeRoot.querySelector?.<HTMLDetailsElement>('.automation-trigger-help');
    const helpFocused = help?.contains(activeElement ?? null);
    const focusedAction = activeElement?.getAttribute?.(ACTION_ATTR);
    const focusedRuleId = activeElement?.getAttribute?.(ROW_ID_ATTR);
    const focusedRuleDetails = focusedRuleId && focusedAction?.startsWith('detail:')
      ? { verb: 'detail', section: focusedAction.slice('detail:'.length) as AutomationSectionKind, rule_id: focusedRuleId }
      : null;
    // …and any other button of a row (its toggle, settings, Run, Remove) by its verb and section, so a toggle another
    // screen flipped is still the one; and a filter chip. A redraw lost their focus (2026-12-06: each reactive fire
    // redraws, so each email an automation answers); they go back below, where nothing else took it.
    const [focusedVerb, focusedSectionKind] = focusedAction?.split(':') ?? [];
    const focusedRowAction: AutomationActionFocus | null = focusedRuleId && focusedRuleDetails === null && focusedVerb
      && focusedSectionKind ? { verb: focusedVerb, section: focusedSectionKind as AutomationSectionKind, rule_id: focusedRuleId }
      : null;
    const focusedChipValue = activeElement?.getAttribute?.(AUTOMATION_CHIP_ATTR) ?? null;
    const focusedChip = focusedChipValue !== null && isAutomationChip(focusedChipValue) ? focusedChipValue : null;
    const focusedRetryRaw = activeElement?.getAttribute?.(
      AUTOMATION_ROUTE_RETRY_ATTR,
    );
    const focusedRetry = focusedRetryRaw !== null
      && focusedRetryRaw !== undefined
      && isAutomationSectionToken(focusedRetryRaw)
        ? focusedRetryRaw
        : null;
    const focusedDishHistoryRetryRaw = activeElement?.getAttribute?.(
      DISH_HISTORY_RETRY_ATTR,
    );
    const focusedDishHistoryRetry =
      focusedDishHistoryRetryRaw !== null
      && focusedDishHistoryRetryRaw !== undefined
      && focusedDishHistoryRetryRaw.length > 0
        ? focusedDishHistoryRetryRaw
        : null;
    const focusedRecipeEntriesRetryRaw = activeElement?.getAttribute?.(
      AUTOMATION_ROUTE_ADD_RETRY_ATTR,
    );
    const focusedRecipeEntriesRetry =
      focusedRecipeEntriesRetryRaw !== null
      && focusedRecipeEntriesRetryRaw !== undefined
      && isAutomationCreateSectionToken(focusedRecipeEntriesRetryRaw)
        ? focusedRecipeEntriesRetryRaw
        : null;
    const focusedAddRaw = activeElement?.getAttribute?.(
      AUTOMATION_ROUTE_ADD_ATTR,
    );
    const focusedScheduleKind = activeElement?.hasAttribute?.('data-automation-schedule-kind') === true;
    const focusedAdd =
      focusedAddRaw !== null
      && focusedAddRaw !== undefined
      && isAutomationCreateSectionToken(focusedAddRaw)
        ? focusedAddRaw
        : null;
    const focusedAddPicker =
      activeElement?.hasAttribute?.(RefPicker.REF_PICKER_INPUT_ATTR) === true
      && activeElement.closest?.(
        `[data-ref-picker="${ADD_PICKER_CONFIG.pickerId}"]`,
      ) !== null;
    if (pendingRetryFocus !== null) {
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false
        && focusedRetry !== pendingRetryFocus;
      if (liveOwnerMovedElsewhere) pendingRetryFocus = null;
    }
    if (pendingDishHistoryRetryFocus !== null) {
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false
        && focusedDishHistoryRetry !== pendingDishHistoryRetryFocus;
      if (liveOwnerMovedElsewhere) pendingDishHistoryRetryFocus = null;
    }
    if (pendingRecipeEntriesFocus !== null) {
      const stillOwnsRequest =
        focusedRecipeEntriesRetry === pendingRecipeEntriesFocus
        || focusedAdd === pendingRecipeEntriesFocus
        || (focusedMenuKey === 'add' && focusedMenuSummary)
        || (focusedAddPicker && addPickerFor === pendingRecipeEntriesFocus)
        || (focusedScheduleKind && pendingRecipeEntriesFocus === 'schedules');
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false
        && !stillOwnsRequest;
      if (
        !showsCreateSection(pendingRecipeEntriesFocus)
        || !showList
        || liveOwnerMovedElsewhere
      ) pendingRecipeEntriesFocus = null;
    }
    if (pendingModalReturnFocus !== null) {
      const focusedReturn = activeElement === addFocusTarget(pendingModalReturnFocus);
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false;
      if (
        !showsCreateSection(pendingModalReturnFocus)
        || !showList
        || addPickerFor !== null
        || (!focusedReturn && liveOwnerMovedElsewhere)
      ) {
        pendingModalReturnFocus = null;
      }
    }
    const focusedDetailHeading = activeElement?.hasAttribute?.(
      AUTOMATION_ROUTE_DETAIL_HEADING_ATTR,
    ) === true;
    // A workflow link or control keeps the focus across a repaint.
    const focusedWorkflowControl = ((): string | null => {
      if (activeSection === 'workflows' && detailId !== null && activeElement?.hasAttribute?.('data-recued-automation-back')) {
        return '[data-recued-automation-back]';
      }
      for (const attr of [AUTOMATION_WORKFLOW_REPLAY_ATTR, AUTOMATION_WORKFLOW_CLOSE_ATTR, AUTOMATION_WORKFLOW_RETRY_ATTR,
        AUTOMATION_WORKFLOW_LIST_RETRY_ATTR, AUTOMATION_DISH_WORKFLOW_ATTR,
        AUTOMATION_WORKFLOW_VERSION_ATTR, AUTOMATION_WORKFLOW_STALLED_RUN_ATTR]) {
        const value = activeElement?.getAttribute?.(attr);
        if (value === null || value === undefined) continue;
        return value === '' ? `[${attr}]` : `[${attr}="${value.replace(/["\\]/gu, '\\$&')}"]`;
      }
      if (activeSection === 'workflows' && detailId === null) {
        if (activeElement?.id === 'automation-workflows-heading') return '#automation-workflows-heading';
        const entry = activeElement?.closest?.(`[${AUTOMATION_WORKFLOW_ENTRY_ATTR}]`);
        const id = entry?.getAttribute(AUTOMATION_WORKFLOW_ENTRY_ATTR);
        if (id) return `[${AUTOMATION_WORKFLOW_ENTRY_ATTR}="${id.replace(/["\\]/gu, '\\$&')}"] a`;
      }
      return null;
    })();
    if (
      pendingActionFocus !== null
      && activeElement !== null
      && activeElement !== undefined
      && activeElement !== doc.body
      && !matchesActionFocus(activeElement, pendingActionFocus)
    ) {
      // Do not pull the user back to a completed mutation after they moved to
      // another control while its RPC was in flight.
      pendingActionFocus = null;
      pendingActionFallbackFocus = null;
    }
    const focusedSectionRaw = activeElement?.getAttribute?.(
      AUTOMATION_ROUTE_SUBNAV_ATTR,
    );
    const focusedSection = focusedSectionRaw !== null
      && focusedSectionRaw !== undefined
      && isAutomationSectionToken(focusedSectionRaw)
        ? focusedSectionRaw
        : null;
    const focusedFilter = activeElement?.hasAttribute?.(
      AUTOMATION_ROUTE_STATUS_FILTER_ATTR,
    ) === true
      ? 'status'
      : activeElement?.hasAttribute?.(AUTOMATION_ROUTE_ORIGIN_FILTER_ATTR)
        === true
        ? 'origin'
        : null;
    const focusedAiControl = aiControlAt(activeElement);
    const focusedAiButton = aiButtonAt(activeElement);
    // A control kept for the owner while its dish is written is theirs no longer once they are somewhere else.
    if (aiFocusRequest?.held !== undefined && activeElement !== null && activeElement !== undefined
      && activeElement !== doc.body && activeElement !== doc.documentElement) aiFocusRequest = null;
    const focusedPickerShell = activeElement?.closest?.('[data-ref-picker]');
    const focusedPickerId = activeElement?.hasAttribute?.(
      RefPicker.REF_PICKER_INPUT_ATTR,
    ) === true
      ? focusedPickerShell?.getAttribute?.('data-ref-picker')
      : null;
    const focusedRoutePickerId = focusedPickerId === RECIPE_PICKER_CONFIG.pickerId
      || focusedPickerId === ADD_PICKER_CONFIG.pickerId
        ? focusedPickerId
        : null;
    const focusedPickerHandle = focusedRoutePickerId === RECIPE_PICKER_CONFIG.pickerId
      ? recipePicker
      : focusedRoutePickerId === ADD_PICKER_CONFIG.pickerId
        ? addPicker
        : null;
    const focusedPickerQuery = focusedRoutePickerId === null
      ? null
      : focusedPickerHandle?.getQuery()
        ?? (activeElement as HTMLInputElement).value;
    const focusedPickerCommittedLabel = focusedPickerHandle?.getValue()?.label ?? '';
    const focusedPickerSelection = focusedRoutePickerId === null
      ? null
      : {
          query: focusedPickerQuery !== focusedPickerCommittedLabel
            ? focusedPickerQuery
            : null,
          start: (activeElement as HTMLInputElement).selectionStart,
          end: (activeElement as HTMLInputElement).selectionEnd,
        };
    const focusedDetailPanel = timeEditor?.host.contains(activeElement ?? null)
      || scheduleSkipPanel?.host.contains(activeElement ?? null)
      || schedulePausePanel?.host.contains(activeElement ?? null)
      || tracePanel?.host.contains(activeElement ?? null)
      || aiCallsPanel?.host.contains(activeElement ?? null)
      || aiLogPanel?.host.contains(activeElement ?? null)
      || aiWhatPanel?.panel.host.contains(activeElement ?? null)
      || aiLearnedPanel?.host.contains(activeElement ?? null)
      || aiSettingsPanel?.host.contains(activeElement ?? null)
      || [...rehearsalPanels.values(), ...localWritePanels.values(), ...preapprovalPanels.values()]
        .some(item => item.host.contains(activeElement ?? null))
      ? activeElement : null;
    timeEditor?.host.remove();
    scheduleSkipPanel?.host.remove();
    schedulePausePanel?.host.remove();
    tracePanel?.host.remove();
    aiCallsPanel?.host.remove();
    aiLogPanel?.host.remove();
    aiWhatPanel?.panel.host.remove();
    aiLearnedPanel?.host.remove();
    aiSettingsPanel?.host.remove();
    for (const item of rehearsalPanels.values()) item.host.remove();
    for (const item of localWritePanels.values()) item.host.remove();
    for (const item of preapprovalPanels.values()) item.host.remove();
    const promptFocus = promptHost.contains?.(doc.activeElement) ? doc.activeElement as HTMLElement : null;
    const comingUpFocus = activeElement?.getAttribute?.('data-coming-up-prompt');
    const comingUpConversationFocus = activeElement?.getAttribute?.('data-coming-up-conversation');
    const comingUpRecipeFocus = activeElement?.getAttribute?.('data-coming-up-recipe');
    const comingUpErrorFocus = activeElement?.hasAttribute?.('data-coming-up-prompt-error');
    const promptBackFocus = activeElement?.hasAttribute?.('data-prompt-detail-back');
    const alarmFocus = alarmHost.contains?.(doc.activeElement) ? doc.activeElement as HTMLElement : null;
    if (alarmForm) alarmHost.remove();
    if (promptPanel) promptHost.remove();
    const workflowDetail = activeSection === 'workflows' && detailId !== null;
    // From a goal's page the way back is a link: leaving a form with something typed in it then asks first, as any link does.
    const pageAction = activeSection === GOALS_SECTION
      ? `<a class="automation-button automation-workflow-back" href="${e(serializeShellRoute('automation'))}">Back to Overview</a>`
      : workflowDetail ? detailBackButton(false, ' automation-workflow-back')
      : `<a href="${e(serializeRecipeRunsAddress(openRuleRecipeId()))}"${showsOverview() ? ' class="automation-overview-history"' : ''}>Run history <span aria-hidden="true">→</span></a>`;
    const heading = `<h1 class="automation-title" ${AUTOMATION_ROUTE_HEADING_ATTR}>Automation</h1>`;
    const compactHeader = activeSection === 'auto-run' || activeSection === 'dishes' || activeSection === 'coming-up' || activeSection === 'schedules' || activeSection === 'triggers'
      || activeSection === 'done' || activeSection === 'workflows' || activeSection === GOALS_SECTION || detailReturnSection === 'coming-up';
    const pageHeader = showsOverview() ? `
      <header class="automation-overview-header">
        ${heading}
        ${subNav(agenda)}
        ${pageAction}
        <div class="automation-overview-actions">
          ${desktopMedia?.matches === true ? renderOverviewMenu('review', 'Review rules',
            '<a href="#automation/dishes">Review dishes</a>'
            + '<a href="#automation/auto-run">Review auto-run</a>'
            + '<a href="#automation/triggers">Review triggers</a>'
            + '<a href="#automation/schedules">Review schedules</a>'
            + closureCalendarsButton()) : ''}
          ${renderOverviewMenu('add', 'Add automation',
            `<a href="${e(templatesHref())}">Start from a template</a>
             <a href="${e(templatesHref('describe'))}">Describe what you want</a>
             <a href="${e(templatesHref('blank'))}">Build from scratch</a>
             <a href="${e(emailSetupHref())}">Set up email help</a>
             <a href="${oneWordHref()}">Get a one-word answer by email</a>` + addButton('schedules') + addButton('triggers'), 'primary')}
        </div>
        ${lockBanner()}
      </header>` : `
      <div class="automation-page-header${compactHeader ? ' automation-compact-header' : ''}">
        <header class="automation-header">
          <div>
            ${heading}
            ${compactHeader ? '' : '<p class="automation-subtitle">Schedule reminders, run AI requests, and keep your recipes working for you.</p>'}
          </div>
          ${pageAction}
        </header>
        ${lockBanner()}
        ${subNav(agenda)}
      </div>`;
    const timerList = desktopWorkspace === 'auto-run' ? visibleTimers() : undefined;
    const panel = opts.initialPromptId
      ? '<div data-prompt-selected-slot></div>'
      : desktopWorkspace
      ? `${desktopWorkspace === 'triggers' ? filterBar() : ''}${desktopWorkspace === 'schedules' ? missedRunsCard() : ''}${hiddenWorkspaceAlerts(desktopWorkspace)}
        <div class="automation-rule-workspace" ${RULE_WORKSPACES[desktopWorkspace].attr}>
          ${activeSectionHtml(agenda, agendaNow, true, timerList)}
          ${desktopPromptCreate ? '<section class="automation-prompt-create" aria-label="New scheduled prompt" data-prompt-create-slot></section>'
            : detailId !== null ? renderDetail(true)
            : desktopWorkspace === 'dishes' ? dishOverview()
            : timerList && errors.auto_run === undefined
              ? timerOverview(timerList) || `<p class="automation-rule-inspector-empty">${RULE_WORKSPACES['auto-run'].hint}</p>`
            : `<p class="automation-rule-inspector-empty">${RULE_WORKSPACES[desktopWorkspace].hint}</p>`}
        </div>`
      : activeSection === GOALS_SECTION ? `<div ${GOALS_SLOT_ATTR}="page"></div>`
      : detailId !== null ? renderDetail() : `${showsOverview() || compactHeader ? '' : filterBar()}${activeSectionHtml(agenda, agendaNow)}`;
    const markup = `
      ${opts.initialPromptId ? lockBanner() : pageHeader}
      <div ${AUTOMATION_ROUTE_SECTION_PANEL_ATTR}
        id="recued-automation-section-panel" role="${opts.initialPromptId ? 'region' : 'tabpanel'}"
        ${opts.initialPromptId ? 'aria-label="Scheduled prompt"' : desktopWorkspace || activeSection === 'dishes' || activeSection === 'auto-run' || activeSection === 'workflows' || activeSection === GOALS_SECTION || activeSection === 'triggers'
          ? `aria-label="${SECTION_LABEL[desktopWorkspace ?? activeSection]}"`
          : `aria-labelledby="recued-automation-section-tab-${activeSection}"`}>
        ${panel}
      </div>
    `;
    // D-419 — nothing around a goal's page changed: what the owner has open or is filling in there is left alone.
    const goalShown = goalAtAddress();
    if (goalShown !== null && goals?.shows(goalShown) === true && markup === goalSurround) {
      goals.aroundChanged();
      return;
    }
    goalSurround = goalShown === null ? '' : markup;
    const goalsFocus = goals?.detach();
    // D-410 part 5b, step 4 — a focused box with text typed in it, taken out of the page, dispatches its `change` and
    // its leaving as it goes (Chrome does): a redraw commits nothing, so the box's listener ignores what drawing dispatches.
    drawing = true;
    try {
      attention?.rememberFocus();
      routeRoot.innerHTML = markup;
      attention?.mount(routeRoot);
      privateChecks?.mount(routeRoot, chipFilter === 'needs-you');
      arrivalOffers?.mount(routeRoot);
      expectedFiles?.mount(routeRoot);
      goals?.mount(routeRoot, goalShown, goalsFocus);
    } finally {
      drawing = false;
    }
    if (openMenuKey || focusedMenuKey) {
      for (const menu of routeRoot.querySelectorAll?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}]`) ?? []) {
        const key = menu.getAttribute(AUTOMATION_OVERVIEW_MENU_ATTR);
        if (key === openMenuKey) menu.open = true;
        if (key === focusedMenuKey && focusedMenuSummary) menu.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
        else if (key === focusedMenuKey && focusedMenuLink) {
          Array.from(menu.querySelectorAll('a')).find(link => link.getAttribute('href') === focusedMenuLink)?.focus({ preventScroll: true });
        }
      }
      placeOverviewMenu();
    }
    if (comingUpOpening) for (const link of routeRoot.querySelectorAll?.('[data-coming-up-prompt]') ?? []) link.setAttribute('aria-disabled', 'true');
    if (comingUpFocus) findComingUpLink(comingUpFocus)?.focus({ preventScroll: true });
    if (comingUpConversationFocus) findComingUpLink(comingUpConversationFocus, 'conversation')?.focus({ preventScroll: true });
    if (comingUpRecipeFocus) findComingUpLink(comingUpRecipeFocus, 'recipe')?.focus({ preventScroll: true });
    if (comingUpErrorFocus) routeRoot.querySelector<HTMLElement>('[data-coming-up-prompt-error]')?.focus({ preventScroll: true });
    if (promptBackFocus) routeRoot.querySelector<HTMLElement>('[data-prompt-detail-back]')?.focus({ preventScroll: true });
    promptPanel?.setFilter(opts.initialPromptId ? null : promptViewFilter());
    if (promptPanel && detailId === null && (activeSection === 'all' || activeSection === 'schedules')
      && (opts.initialPromptId || promptPanel.hasSearch() || promptPanel.hasDraft() || promptPanel.hasRecoveries() || scheduleCreateKind === 'prompt' || shownPrompts().length > 0
        || recipeFilter === null && (!promptState.loaded || !!promptState.error))) {
      const slot = routeRoot.querySelector('[data-prompt-selected-slot]') ?? routeRoot.querySelector('[data-prompt-create-slot]')
        ?? routeRoot.querySelector(`[${AUTOMATION_ROUTE_SECTION_PANEL_ATTR}]`);
      slot?.appendChild(promptHost);
      promptFocus?.focus?.({ preventScroll: true });
    }
    if (alarmForm) routeRoot.querySelector('[data-alarm-create-slot]')?.appendChild(alarmHost);
    alarmFocus?.focus?.({ preventScroll: true });
    if (focusedScheduleKind) routeRoot.querySelector<HTMLElement>('[data-automation-schedule-kind]')?.focus?.({ preventScroll: true });
    mountRehearsal();
    const aiWhatSlot = aiWhatPanel !== null ? routeRoot.querySelector?.('[data-ai-automation-what-slot]') : null;
    if (aiWhatSlot && aiWhatPanel) aiWhatSlot.replaceWith(aiWhatPanel.panel.host);
    const aiSettingsSlot = aiSettingsPanel !== null ? routeRoot.querySelector?.('[data-ai-automation-settings-slot]') : null;
    if (aiSettingsSlot && aiSettingsPanel) aiSettingsSlot.replaceWith(aiSettingsPanel.host);
    const aiLearnedSlot = aiLearnedPanel !== null ? routeRoot.querySelector?.('[data-ai-automation-learned-slot]') : null;
    if (aiLearnedSlot && aiLearnedPanel) aiLearnedSlot.replaceWith(aiLearnedPanel.host);
    const aiLogSlot = aiLogPanel !== null ? routeRoot.querySelector?.('[data-ai-automation-log-slot]') : null;
    if (aiLogSlot && aiLogPanel) aiLogSlot.replaceWith(aiLogPanel.host);
    const aiCallsSlot = opts.rehearsalCall ? routeRoot.querySelector?.('[data-schedule-ai-calls-slot]') : null;
    if (aiCallsPanel && (aiCallsPanel.id !== detailId || !aiCallsSlot)) {
      aiCallsPanel.panel.dispose();
      aiCallsPanel = null;
    }
    if (aiCallsSlot && detailId !== null && opts.rehearsalCall) {
      if (!aiCallsPanel) {
        const host = doc.createElement('section');
        host.className = 'automation-detail-section';
        host.setAttribute('aria-label', 'Daily AI call limit');
        aiCallsPanel = { id: detailId, host, panel: mountScheduleAiCallsPanel({ host, scheduleId: detailId, call: opts.rehearsalCall }) };
      }
      aiCallsSlot.replaceWith(aiCallsPanel.host);
    }
    // The review is portalled. A repaint reattaches its owner, while switching
    // rules leaves the old owner's panel detached.
    for (const item of rehearsalPanels.values()) {
      if (!item.host.isConnected) item.panel?.dismissReview();
    }
    if (timeEditor && activeSection === 'schedules' && detailId === timeEditor.id) {
      timeEditor.panel.update(schedules.find(s => s.schedule_id === timeEditor!.id) ?? null);
      routeRoot.querySelector?.('[data-recued-schedule-time-slot]')?.replaceWith(timeEditor.host);
    }
    const skipSlot = opts.scheduleSkipCallers ? routeRoot.querySelector?.('[data-schedule-skip-slot]') : null;
    if (scheduleSkipPanel && (scheduleSkipPanel.id !== detailId || !skipSlot)) {
      scheduleSkipPanel.panel.dispose();
      scheduleSkipPanel = null;
    }
    const skipSchedule = skipSlot ? schedules.find(s => s.schedule_id === detailId) : undefined;
    if (skipSlot && skipSchedule && opts.scheduleSkipCallers) {
      if (!scheduleSkipPanel) {
        const host = doc.createElement('div');
        const panel = mountScheduleSkipControls({ host, schedule: skipSchedule, calls: opts.scheduleSkipCallers,
          now: opts.now ?? Date.now, serverTimeZone: opts.serverTimeZone, refresh: loadAll,
          onCurrent: current => {
            if (disposed) return;
            scheduleReadEpoch++;
            schedules = schedules.map(row => row.schedule_id === current.schedule_id ? current : row);
            render();
          },
        });
        scheduleSkipPanel = { id: skipSchedule.schedule_id, host, panel };
      } else scheduleSkipPanel.panel.update(skipSchedule);
      skipSlot.replaceWith(scheduleSkipPanel.host);
    }
    const pauseSlot = opts.schedulePauseCallers ? routeRoot.querySelector('[data-schedule-pause-slot]') : null;
    if (schedulePausePanel && (schedulePausePanel.id !== detailId || !pauseSlot)) {
      schedulePausePanel.panel.dispose();
      schedulePausePanel = null;
    }
    const pauseSchedule = pauseSlot ? schedules.find(s => s.schedule_id === detailId) : undefined;
    if (pauseSlot && pauseSchedule && opts.schedulePauseCallers) {
      if (!schedulePausePanel) {
        const host = doc.createElement('div');
        host.className = 'automation-pause-panel';
        const panel = mountSchedulePauseControls({ host, schedule: pauseSchedule, calls: opts.schedulePauseCallers,
          now: opts.now ?? Date.now, refresh: loadAll,
          onCurrent: current => {
            if (disposed) return;
            scheduleReadEpoch++;
            schedules = schedules.map(row => row.schedule_id === current.schedule_id ? current : row);
            scheduleMutationErrors.delete(current.schedule_id);
            watchSchedulePauseDeadline();
            render();
          },
        });
        schedulePausePanel = { id: pauseSchedule.schedule_id, host, panel };
      } else schedulePausePanel.panel.update(pauseSchedule);
      pauseSlot.replaceWith(schedulePausePanel.host);
    }
    if (focusedDetailPanel?.isConnected && (doc.activeElement === doc.body || doc.activeElement == null)) focusListTarget(focusedDetailPanel);
    if (focusedSection !== null) {
      const replacement = routeRoot.querySelector(
        `[${AUTOMATION_ROUTE_SUBNAV_ATTR}="${focusedSection}"]`,
      ) as HTMLElement | null;
      replacement?.focus?.({ preventScroll: true });
    }
    const retryFocus = pendingRetryFocus ?? focusedRetry;
    if (retryFocus !== null) {
      const replacement = routeRoot.querySelector?.(
        `[${AUTOMATION_ROUTE_RETRY_ATTR}="${retryFocus}"]`,
      ) as HTMLElement | null | undefined;
      const fallback = retryFocus === 'auto-run'
        ? routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`)
          ?? routeRoot.querySelector?.<HTMLElement>('.automation-section-title')
        : retryFocus === 'triggers'
        ? triggerListHeading() ?? routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`)
        : retryFocus === 'dishes' && activeSection === 'schedules' ? scheduleHeading() ?? navTabFor(activeSection)
        : navTabFor(retryFocus);
      (replacement ?? (!loading ? fallback : null))
        ?.focus?.({ preventScroll: true });
    }
    const dishHistoryRetryFocus = pendingDishHistoryRetryFocus
      ?? focusedDishHistoryRetry;
    if (dishHistoryRetryFocus !== null) {
      const replacement = routeRoot.querySelector?.(
        `[${DISH_HISTORY_RETRY_ATTR}="${dishHistoryRetryFocus}"]`,
      ) as HTMLElement | null | undefined;
      const historyStillLoading =
        dishHistoryRequest?.dish_id === dishHistoryRetryFocus;
      const fallback = routeRoot.querySelector?.(
        `[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`,
      ) as HTMLElement | null | undefined;
      (replacement ?? (!historyStillLoading ? fallback : null))
        ?.focus?.({ preventScroll: true });
      if (!historyStillLoading) pendingDishHistoryRetryFocus = null;
    }
    if (focusedFilter !== null) {
      const attr = focusedFilter === 'status'
        ? AUTOMATION_ROUTE_STATUS_FILTER_ATTR
        : AUTOMATION_ROUTE_ORIGIN_FILTER_ATTR;
      const replacement = routeRoot.querySelector(
        `[${attr}]`,
      ) as HTMLElement | null;
      replacement?.focus?.({ preventScroll: true });
    }
    // A control disabled while its dish is written takes the focus back once it is not, unless the owner moves first.
    if (focusedAiControl !== null && !keepAiControl(focusedAiControl) && findAiControl(focusedAiControl) !== null) {
      const { text: _typed, ...control } = focusedAiControl;
      aiFocusRequest = { ...control, held: routeInteractions };
    }
    if (aiFocusRequest !== null) {
      const request = aiFocusRequest;
      // Held while its control is disabled (its dish being written), dropped once it is gone, or once the owner has
      // pressed or typed anything since.
      if ((request.held !== undefined && request.held !== routeInteractions)
        || keepAiControl(request) || findAiControl(request) === null) aiFocusRequest = null;
    }
    if (pendingActionFocus !== null) {
      const replacement = findActionFocusTarget(pendingActionFocus)
        ?? (busy.has(pendingActionFocus.rule_id)
          || pendingActionFallbackFocus === null
          ? null
          : findActionFocusTarget(pendingActionFallbackFocus));
      const retryTimer = activeSection === 'auto-run' && errors.auto_run !== undefined
        ? routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_ROUTE_RETRY_ATTR}="auto-run"]`) : null;
      const fallback = retryTimer ?? (activeSection === 'triggers' ? triggerListHeading()
        ?? routeRoot.querySelector?.<HTMLElement>('[data-recued-automation-back]') : navTabFor(activeSection));
      const final = !busy.has(pendingActionFocus.rule_id);
      const target = replacement ?? (final ? fallback : null);
      target?.focus?.({ preventScroll: true });
      if (final && activeSection === 'auto-run' && (retryTimer || autoRunMutationErrors.has(pendingActionFocus.rule_id))) {
        target?.scrollIntoView?.({ block: 'nearest' });
      }
    } else if (focusedRuleDetails && showList) {
      focusListTarget(findActionFocusTarget(focusedRuleDetails)
        ?? (activeSection === 'coming-up' ? navTabFor('coming-up')
          : desktopWorkspace ? routeRoot.querySelector<HTMLElement>('.automation-rule-workspace .automation-section-title') : null));
    }
    if (focusedDetailHeading) focusRenderedDetailHeading();
    if (focusedWorkflowControl !== null) {
      // The same control, else (Close once closed, a Retry once read) the page's heading, or the list's.
      const replacement = routeRoot.querySelector?.(focusedWorkflowControl) as HTMLElement | null | undefined;
      if (replacement) replacement.focus?.({ preventScroll: true });
      else if (detailId !== null) focusRenderedDetailHeading();
      else (routeRoot.querySelector?.('#automation-workflows-heading') as HTMLElement | null | undefined)?.focus?.({ preventScroll: true });
    }
    // D-410 slice 9 (ruling 27) — and a link to its settings, to them.
    if (pendingAiSettingsFocus) {
      if (routeInteractions > 0 || detailId !== opts.initialDetailId) pendingAiSettingsFocus = false;
      else if (aiSettingsPanel?.host.isConnected === true) {
        pendingAiSettingsFocus = false;
        aiSettingsPanel.focusHeading();
      }
    }
    // D-410 slice 4b — a link to an AI automation's log moves the owner to it once it shows, unless they moved first.
    if (pendingAiLogFocus) {
      if (routeInteractions > 0 || detailId !== opts.initialDetailId) pendingAiLogFocus = false;
      else if (aiLogPanel?.host.isConnected === true) {
        pendingAiLogFocus = false;
        aiLogPanel.focusHeading();
      }
    }
    const inspector = workspaceInspectorElement();
    if (focusedMatchingRules) focusListTarget(routeRoot.querySelector<HTMLElement>('[data-trigger-matching-rules] summary'));
    if (help?.open || helpFocused) {
      const next = routeRoot.querySelector<HTMLDetailsElement>('.automation-trigger-help');
      if (next && help?.open) next.open = true;
      if (helpFocused) focusListTarget(next?.querySelector('summary'));
    }
    if (focusedWorkspaceClose) focusListTarget(routeRoot.querySelector<HTMLElement>('[data-recued-automation-back]'));
    if (showList) {
      const focusedPickerReplacement = focusedRoutePickerId === null
        ? null
        : routeRoot.querySelector?.(
            `[data-ref-picker="${focusedRoutePickerId}"] `
            + `[${RefPicker.REF_PICKER_INPUT_ATTR}]`,
          ) as HTMLInputElement | null | undefined;
      // Restore focus before re-attaching the picker listeners. A committed
      // selection closes its popup; focusing only after rewire would look like
      // a fresh user focus and reopen the full inventory after every filter
      // repaint. An already-open picker still repaints open from handle state.
      focusedPickerReplacement?.focus?.({ preventScroll: true });
      // (Re-)attach the recipe-filter combobox to the freshly-painted shell.
      mountRecipePicker();
      // (Re-)attach / tear down the Add recipe picker (R21 create path).
      mountAddPicker();
      if (focusedRoutePickerId !== null) {
        const replacementHandle = focusedRoutePickerId === RECIPE_PICKER_CONFIG.pickerId
          ? recipePicker
          : addPicker;
        if (
          focusedPickerSelection !== null
          && focusedPickerSelection.query !== null
        ) {
          replacementHandle?.setQuery(focusedPickerSelection.query);
        }
        if (
          focusedPickerSelection !== null
          && focusedPickerSelection.start !== null
          && focusedPickerSelection.end !== null
        ) {
          focusedPickerReplacement?.setSelectionRange?.(
            focusedPickerSelection.start,
            focusedPickerSelection.end,
          );
        }
      }
      const recipeEntriesFocus = pendingRecipeEntriesFocus
        ?? focusedRecipeEntriesRetry;
      if (recipeEntriesFocus !== null && showsCreateSection(recipeEntriesFocus)) {
        const retry = routeRoot.querySelector?.(
          `[${AUTOMATION_ROUTE_ADD_RETRY_ATTR}="${recipeEntriesFocus}"]`,
        ) as HTMLElement | null | undefined;
        const add = addFocusTarget(recipeEntriesFocus);
        const picker = routeRoot.querySelector?.(
          `[data-ref-picker="${ADD_PICKER_CONFIG.pickerId}"] `
          + `[${RefPicker.REF_PICKER_INPUT_ATTR}]`,
        ) as HTMLElement | null | undefined;
        const tab = navTabFor(recipeEntriesFocus);
        const replacement = recipeEntriesError !== null
          ? retry
          : addPickerFor === recipeEntriesFocus && recipeEntries !== null
            ? picker
            : addPickerFor === recipeEntriesFocus
              ? add
              : add ?? tab;
        replacement?.focus?.({ preventScroll: true });
        if (
          pendingRecipeEntriesFocus !== null
          && (
            recipeEntriesRequest === null
            || (addPickerFor !== recipeEntriesFocus && recipeEntriesError === null)
          )
        ) pendingRecipeEntriesFocus = null;
      }
    }
    if (pendingModalReturnFocus !== null) {
      const replacement = addFocusTarget(pendingModalReturnFocus);
      const fallback = navTabFor(pendingModalReturnFocus);
      (replacement ?? fallback)?.focus?.({ preventScroll: true });
      if (!loading && (replacement ?? fallback) != null) {
        pendingModalReturnFocus = null;
      }
    }
    if (!loading && pendingRetryFocus !== null) pendingRetryFocus = null;
    if (focusedAdd !== null && doc.activeElement === doc.body) {
      const openMenu = openOverviewMenu();
      const target = openMenu?.querySelector<HTMLElement>(`[${AUTOMATION_ROUTE_ADD_ATTR}="${focusedAdd}"]`)
        ?? addFocusTarget(focusedAdd);
      target?.focus?.({ preventScroll: true });
    }
    // D-410 part 5b, step 4 — a button of an AI automation's block keeps the focus as the page is drawn again (each
    // email an automation answers draws it), where nothing else took it.
    if (focusedAiButton !== null && doc.activeElement === doc.body) {
      (Array.from(routeRoot.querySelectorAll?.(`[${ACTION_ATTR}][${ROW_ID_ATTR}]`) ?? []).find((button) =>
        button.getAttribute(ACTION_ATTR) === focusedAiButton.action
        && button.getAttribute(ROW_ID_ATTR) === focusedAiButton.dish_id) as HTMLElement | undefined)?.focus?.({ preventScroll: true });
    }
    // D-410 part 5e, step 1 — the prices block's button asked for, once the button pressed is gone (with the form, or
    // with the recipe taken away, which stays drawn while it is written); dropped once the owner presses or types again.
    if (aiButtonFocusRequest !== null) {
      const wanted = aiButtonFocusRequest;
      if (wanted.held !== routeInteractions) aiButtonFocusRequest = null;
      else if (doc.activeElement === null || doc.activeElement === doc.body) {
        const button = Array.from(routeRoot.querySelectorAll?.(`[${ACTION_ATTR}][${ROW_ID_ATTR}]`) ?? []).find((candidate) =>
          candidate.getAttribute(ACTION_ATTR) === wanted.action && candidate.getAttribute(ROW_ID_ATTR) === wanted.dish_id) as HTMLElement | undefined;
        if (button !== undefined) {
          aiButtonFocusRequest = null;
          button.focus?.({ preventScroll: true });
        }
      }
    }
    if (focusedRowAction !== null && doc.activeElement === doc.body) {
      findActionFocusTarget(focusedRowAction)?.focus?.({ preventScroll: true });
    }
    if (focusedChip !== null && doc.activeElement === doc.body) {
      routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_CHIP_ATTR}="${focusedChip}"]`)?.focus?.({ preventScroll: true });
    }
    if (promptFocus !== null && !promptHost.isConnected && doc.activeElement === doc.body) {
      const fallback = activeSection === 'all' && chipFilter !== null
        ? routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_CHIP_ATTR}="${chipFilter}"]`)
        : addFocusTarget('schedules') ?? navTabFor(activeSection);
      fallback?.focus?.({ preventScroll: true });
    }
    if (selection) {
      const input = routeRoot.querySelector?.<HTMLInputElement>(`[${DISH_RENAME_INPUT_ATTR}]`);
      if (input && input.getAttribute(DISH_RENAME_INPUT_ATTR) === renamingDishId) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
      }
    }
    if (workspacePosition) restoreWorkspacePosition(workspacePosition);
    const promptFields = desktopPromptCreate ? promptCreateFields() : null;
    if (promptFields) restoreListScroll(promptFields, promptFieldsScroll);
    if (inspector) restoreListScroll(inspector, inspectorScroll);
    if (agendaScroll) restoreListScroll(opts.root, agendaScroll);
    if (focusedDoneControl && doc.activeElement === doc.body) focusListTarget(findDoneControl(focusedDoneControl));
    if (doneScroll) restoreListScroll(opts.root, doneScroll);
    revealActiveSubnav();
    drawDishReview();
    const versions = workflowVersions();
    if (versions) {
      restoreListScroll(versions, workflowVersionsScroll);
      if (checkedWorkflowVersion(versions)?.value !== priorWorkflowVersion) revealActiveWorkflowVersion();
    }
    scheduleAgendaDayRefresh(activeSection === 'coming-up' ? agendaNow : undefined);
    // On browser Back the independent prompt and timer reads can change
    // both the position of the selected row and the list's scroll range.
    if (ruleReturnFocus && activeSection === 'coming-up' && !agenda.pending) {
      const focus = ruleReturnFocus;
      ruleReturnFocus = undefined;
      if (routeInteractions === 0 && view?.location.hash === ruleReturn?.listHash
        && (!doc.activeElement || doc.activeElement === doc.body || doc.activeElement === opts.root)) {
        focusRuleListReturn(focus, ruleReturn?.listPosition);
      }
    }
  };
  renderPromptOverview = () => { if (!disposed) render(); };

  /** The templates and kinds a fact trigger's words name, read again with
   *  every triggers list that has one: a template renamed, switched off or
   *  deleted since reads as it now is. */
  const loadMailFactNames = (): void => {
    const templatesCaller = opts.mailFactTemplatesCaller;
    if (templatesCaller === undefined) return;
    if (!triggers.some((t) => RunModal.describeMailFactTrigger(t, null) !== null)) return;
    const seq = ++mailFactNamesSeq;
    void Promise.all([
      templatesCaller().then((result) => result.templates, () => null),
      opts.mailFactTypesCaller?.().then((result) => result.types, () => null) ?? Promise.resolve(null),
    ]).then(([templates, types]) => {
      if (disposed || seq !== mailFactNamesSeq) return;
      // A failed read keeps what was known: the words stay as they were.
      if (templates !== null) mailFactTemplates = templates;
      if (types !== null) mailFactTypes = types;
      if (templates !== null || types !== null) render();
    });
  };

  // Keep a native modal outside the list redraw so a background read cannot
  // dismiss it or transfer a keystroke to a different control underneath.
  const closeDishReview = (): void => {
    const decision = dishDecision;
    dishDecision = null;
    reviewDialog?.close?.();
    reviewDialog?.remove?.();
    reviewDialog = null;
    if (!decision || disposed) return;
    const id = decision.request.dish_id;
    const menu = decision.returnToMenu ? Array.from(routeRoot.querySelectorAll?.<HTMLDetailsElement>(
      `[${AUTOMATION_OVERVIEW_MENU_ATTR}]`) ?? []).find(el =>
        el.getAttribute(AUTOMATION_OVERVIEW_MENU_ATTR) === `rule:dish:${id}`) : undefined;
    const verb = decision.request.action === 'remove' ? 'delete' : 'toggle';
    const visible = Array.from(routeRoot.querySelectorAll?.<HTMLElement>(`[${ACTION_ATTR}][${ROW_ID_ATTR}]`) ?? [])
      .find(button => matchesActionFocus(button, { verb, section: 'dish', rule_id: id })
        && !button.closest?.('details:not([open])'));
    focusListTarget(menu?.querySelector<HTMLElement>('summary') ?? visible
      ?? findActionFocusTarget({ verb: 'detail', section: 'dish', rule_id: id })
      ?? routeRoot.querySelector?.<HTMLElement>(`[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}], .automation-section-title`)
      ?? navTabFor(activeSection));
  };

  let paintedDecision = '';
  const drawDishReview = (): void => {
    if (!dishDecision || !reviewDialog) return;
    const decision = dishDecision;
    const id = decision.request.dish_id;
    const saving = busy.has(id);
    if (loading && !saving && decision.review && !decision.written && !decision.error) {
      reviewDialog.setAttribute('aria-busy', 'true');
      reviewDialog.querySelector?.('[data-recued-automation-action="review-confirm:dish"]')?.setAttribute('aria-disabled', 'true');
      return;
    }
    reviewDialog.removeAttribute?.('aria-busy');
    reviewDialog.querySelector?.('[data-recued-automation-action="review-confirm:dish"]')?.removeAttribute('aria-disabled');
    if (decision.written && !saving && !loading && !startsUnavailable() && (decision.review || decision.plain)) {
      const dish = dishes.find(d => d.dish_id === id);
      const { action } = decision.request;
      if (!decision.review ? action === 'remove' ? !dish : dish?.enabled === (action === 'resume')
        : dishChangeComplete(decision.review, dish, linkedStarts(id))
          && (!decision.review.next_main || dishes.some(d => d.dish_id === decision.review?.next_main && d.is_default))) {
        closeDishReview();
        if (!dish && detailId === id && activeSection === 'dishes') {
          routeRoot.querySelector?.<HTMLElement>('[data-recued-automation-back]')?.click?.();
        }
        return;
      }
      decision.partial = true;
    }
    const html = renderDishDecision(decision, dishes, dishIdentity, dishStartView(), saving, loading, startsUnavailable());
    if (html === paintedDecision) return;
    paintedDecision = html;
    const dialog = reviewDialog;
    dialog.innerHTML = html;
    if (!dialog.open) dialog.showModal?.();
    dialog.querySelector?.<HTMLElement>('h2')?.focus?.({ preventScroll: true });
  };

  const openDishReview = (id: string, action: DishReviewRequest['action'], target: HTMLElement): void => {
    const original = dishes.find(d => d.dish_id === id);
    if (!original || dishDecision || (action === 'remove' ? !opts.dishesDeleteCaller : !opts.dishesUpdateCaller)) return;
    if (startsUnavailable()) return;
    const menu = target.closest?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}]`);
    if (menu) menu.open = false;
    dishDecision = { request: { dish_id: id, action }, original, returnToMenu: !!menu };
    paintedDecision = '';
    const dialog = doc.createElement('dialog');
    dialog.setAttribute('class', 'dish-review');
    dialog.setAttribute('aria-labelledby', 'dish-review-title');
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (!busy.has(id)) closeDishReview();
    });
    dialog.addEventListener('click', onClick);
    reviewDialog = dialog;
    opts.root.appendChild(dialog);
    void loadAll();
  };

  const handleDishReview = (verb: string, id: string): void => {
    const decision = dishDecision;
    if (!decision || decision.request.dish_id !== id || busy.has(id)) return;
    if (verb === 'review-cancel') return closeDishReview();
    if (loading || decision.partial) return;
    if (verb === 'review-retry') {
      delete decision.error;
      void loadAll();
      return;
    }
    const { review, request } = decision;
    if ((!review && !decision.plain) || decision.written || decision.error || startsUnavailable()) return;
    if (verb === 'review-accept') {
      decision.changed = false;
      drawDishReview();
      return;
    }
    if (decision.changed || verb !== 'review-confirm') return;
    const remove = request.action === 'remove';
    const enabled = request.action === 'resume';
    const input = { dish_id: id, ...(review && { expected_starts_revision: review.revision }) };
    void runMutation(id, 'dish', async () => {
      try {
        if (remove) await opts.dishesDeleteCaller!(input);
        else await opts.dishesUpdateCaller!({ ...input, enabled });
        decision.written = true;
      } catch (err) {
        if (classifyRpcError(err).code === 'conflict') decision.changed = true;
        else decision.error = messageForError(err);
      }
    }, undefined, undefined, { verb: remove ? 'delete-confirm' : 'toggle', section: 'dish', rule_id: id, enabled });
  };

  const loadAll = async (): Promise<void> => {
    const seq = ++loadSeq;
    const reviewing = dishDecision && !dishDecision.written ? dishDecision : null;
    const scheduleEpoch = scheduleReadEpoch;
    loading = true;
    render();

    const [
      schedulesResult,
      triggersResult,
      watchesResult,
      autoRunResult,
      dishesResult,
      missedRunsResult,
      namesResult,
      authStateResult,
      capabilitiesResult,
    ] = await Promise.allSettled([
      opts.schedulesListCaller
        ? opts.schedulesListCaller()
        : Promise.reject(new Error('Recued cannot list schedules here.')),
      opts.triggersListCaller
        ? opts.triggersListCaller()
        : Promise.reject(new Error('Recued cannot list triggers here.')),
      opts.watchListCaller
        ? opts.watchListCaller()
        : Promise.reject(new Error('Recued cannot list watchers here.')),
      opts.autoRunListCaller
        ? opts.autoRunListCaller()
        : Promise.reject(new Error('Recued cannot list Recipes that run on their own here.')),
      // D-215 slice 3 — SOFT enhancement, unlike the four core lists above.
      // An absent caller is a host that has not opted in, not a failure: it
      // must not put an error on `getLoadErrors()` (which every existing
      // host asserts on). `dishesWired` keeps the section from claiming
      // "no dishes yet" when the truth is "nobody asked".
      opts.dishesListCaller
        ? opts.dishesListCaller(reviewing?.request)
        : Promise.resolve(null),
      // D-266 soft enhancement — absent caller leaves the card off.
      opts.schedulesMissedCaller
        ? opts.schedulesMissedCaller()
        : Promise.resolve(null),
      // Soft enhancement — absent caller resolves to no names.
      opts.recipeNamesCaller
        ? opts.recipeNamesCaller()
        : Promise.resolve({ recipes: [] as ReadonlyArray<{ recipe_id: string; name?: string }> }),
      // R21.1 soft enhancement — absent caller leaves the lock banner off.
      opts.authStateCaller
        ? opts.authStateCaller()
        : Promise.resolve({ state: 'unlocked' as const }),
      // D-261 soft enhancement — absent/failing caller leaves the offer as-is.
      opts.preapprovalCapabilitiesCaller
        ? opts.preapprovalCapabilitiesCaller()
        : Promise.resolve(null),
    ]);
    if (disposed || seq !== loadSeq) return;

    if (capabilitiesResult.status === 'fulfilled' && capabilitiesResult.value !== null) {
      preapprovalCapabilities = capabilitiesResult.value;
    }
    // D-266 — a failed read leaves the PRIOR card standing rather than
    // blanking it: the misses it names are still outstanding, and
    // dropping the card would make the question disappear without
    // anyone answering it.
    if (missedRunsResult.status === 'fulfilled' && missedRunsResult.value !== null) {
      missedRuns = missedRunsResult.value;
      missedRunsError = null;
    }

    const next: AutomationLoadErrors = {};
    // A reschedule receipt or reconciliation is newer than a list requested
    // before it. Other sections can still finish their independent reads.
    if (scheduleEpoch === scheduleReadEpoch) {
      if (schedulesResult.status === 'fulfilled') {
        schedules = schedulesResult.value.schedules;
        watchSchedulePauseDeadline();
        mailboxSyncAvailable = schedulesResult.value.mailbox_sync_available === true;
        workingDayCalendars = schedulesResult.value.working_day_calendars;
        workingDaySchedulesAvailable = 'working_day_schedules_available' in schedulesResult.value
          && schedulesResult.value.working_day_schedules_available === true;
        timingEditAvailable = 'timing_edit_available' in schedulesResult.value && schedulesResult.value.timing_edit_available === true;
      } else next.schedules = messageForError(schedulesResult.reason);
    }
    if (triggersResult.status === 'fulfilled') {
      triggers = triggersResult.value.triggers;
      // D-410 slice 12b, its fourth part — the mailboxes an automation reads follow its triggers.
      aiReminderMailboxes.clear();
      loadMailFactNames();
    } else {
      next.triggers = messageForError(triggersResult.reason);
    }
    if (watchesResult.status === 'fulfilled') {
      // R21: push sources (`.sources`) left this surface — only the poll
      // loops are consumed (inline trigger status + the residual group).
      watches = watchesResult.value.watches;
    } else {
      next.watches = messageForError(watchesResult.reason);
    }
    if (dishesResult.status === 'fulfilled') {
      // D-215 slice 4b — the dish rows need the recipe's variable
      // DEFINITIONS to decide whether a Config affordance applies, and
      // `recipeEntries` is otherwise loaded lazily (only when the Add
      // picker is disclosed). Without this the button never appeared —
      // a defect the first version of the row shipped with.
      if (dishesResult.value !== null) void loadRecipeEntries();
      // `null` is the soft "no caller wired" sentinel above — distinct from
      // a real empty answer, which is what `dishesWired` preserves.
      const value = dishesResult.value;
      dishesWired = value !== null;
      dishes = value?.dishes ?? [];
      // D-410 slice 4a — a read of where an AI automation's AI may run that failed is tried again with the page's.
      if (aiModels === 'unavailable') aiModels = null;
      // `last_runs` is omitted entirely when the server has no audit store;
      // `{}` and "absent" must read the same, so normalise here rather than
      // making every row site handle two shapes.
      dishLastRuns = value?.last_runs ?? {};
    } else {
      next.dishes = messageForError(dishesResult.reason);
    }
    if (autoRunResult.status === 'fulfilled') {
      autoRun = autoRunResult.value.entries;
      savedTimers.clear();
    } else {
      next.auto_run = messageForError(autoRunResult.reason);
    }
    // R21.1 — soft enhancement: a failed read leaves the prior state
    // (or null) untouched rather than flashing the banner on a transient
    // rpc error.
    if (authStateResult.status === 'fulfilled') {
      vaultState = authStateResult.value.state;
    }
    if (namesResult.status === 'fulfilled') {
      recipeNames = new Map(
        namesResult.value.recipes
          .filter((r) => typeof r.name === 'string' && r.name.length > 0)
          .map((r) => [r.recipe_id, r.name as string]),
      );
      // First names load — push the deep-link selection's now-known label
      // into the picker's own state so the next render()'s rewire() shows
      // the recipe NAME, not the bare id it was seeded with pre-load. Once
      // only: a later background re-list must not overwrite a typed query.
      if (!recipeFilterLabelSynced) {
        if (recipeFilter !== null) {
          recipePicker?.setValue(resolveRecipeSelection());
        }
        recipeFilterLabelSynced = true;
      }
    }
    // D-319 — a recipe link (#automation/<recipe-id>) lands on the one list
    // narrowed to that recipe: every row of it is there, so nothing moves.
    if (
      deleteConfirmation !== null
      && !automationRuleExists(
        deleteConfirmation.section,
        deleteConfirmation.rule_id,
      )
    ) {
      deleteConfirmation = null;
      revokeConfirmation = null;
    }
    errors = next;
    if (reviewing && reviewing === dishDecision && !reviewing.written) {
      const answer = dishesResult.status === 'fulfilled' ? dishesResult.value : undefined;
      const review = answer?.review;
      reviewing.plain = !!answer && !review && !answer.automation_limits;
      if (reviewing.review && reviewing.review.revision !== review?.revision) reviewing.changed = true;
      if (review?.dish_id === reviewing.request.dish_id && review.action === reviewing.request.action
          && review.revision && dishes.some(d => d.dish_id === review.dish_id)) {
        reviewing.review = review;
      } else delete reviewing.review;
    }
    const verifiedDishes = errors.dishes === undefined ? dishes : [];
    targets = ruleTargets(triggers, verifiedDishes);
    scheduleTargets = ruleTargets(schedules, verifiedDishes);
    loading = false;
    if (
      activeSection === 'dishes'
      && detailId !== null
      && opts.dishesHistoryCaller !== undefined
      && dishHistory?.dish_id !== detailId
      && dishHistoryError?.dish_id !== detailId
      && dishHistoryRequest?.dish_id !== detailId
    ) {
      // A URL can mount directly at #automation/dishes/<id>; unlike an
      // in-page Details click, that path has no click handler to start the
      // additive history read after the dish list resolves.
      loadDishHistory(detailId);
    }
    // D-410 slice 4b — and its AI automation's log and What it does, once the dish is known; What it does again when
    // its dish's settings or triggers changed. Slice 7, part 3 — and its learned rules. Slice 9 — and its settings.
    ensureAiLog();
    ensureAiWhat();
    ensureAiLearned();
    ensureAiSettings();
    // D-410 ruling 22, step 3c — Done, when the page opened on it (a click on its tab reads it there), and the
    // colleagues' waits the overview counts.
    if (activeSection === 'done' && done.pages.length === 0 && !done.loading) loadDone();
    loadWaitingOnOthers();
    loadStalled();
    // D-410 ruling 23, step 23e — a workflow's page opened at its address, or the open ones; read again on a reload.
    if (activeSection === 'workflows') {
      if (detailId !== null) loadWorkflow(detailId);
      else loadWorkflowList();
    } else if (activeSection === 'all' && opts.workflowListCaller !== undefined) loadWorkflowList();
    render();
    if (clampedAgendaTop !== undefined && promptReturn) {
      if (routeInteractions === 0 && view?.location.hash === promptReturn.returnHash
        && activeSection === 'coming-up'
        && opts.root.scrollTop === clampedAgendaTop && findComingUpLink(promptReturn.focusId) === doc.activeElement) {
        opts.root.scrollTop = promptReturn.top;
      }
      clampedAgendaTop = undefined;
    }
    if (initialWorkspacePosition) {
      if (routeInteractions === 0 && workspaceVisit === ruleReturn && showRuleWorkspace()) {
        restoreWorkspacePosition(initialWorkspacePosition);
      }
      initialWorkspacePosition = undefined;
    }
    if (ruleReturnFocus && activeSection !== 'coming-up') {
      const focus = ruleReturnFocus;
      ruleReturnFocus = undefined;
      if (routeInteractions === 0 && detailId === null
        && view?.location.hash === ruleReturn?.listHash
        && (doc.activeElement === doc.body || doc.activeElement === null)) {
        focusRuleListReturn(focus, ruleReturn?.workspacePosition ?? ruleReturn?.listPosition);
      }
    }
  };

  const runMutation = async (
    rule_id: string,
    section: AutomationSectionKind,
    mutate: () => Promise<unknown>,
    focus?: AutomationActionFocus,
    fallbackFocus?: AutomationActionFocus | null,
    action?: AutomationActionFocus,
    focusAfterInitialRender = false,
  ): Promise<void> => {
    if (busy.has(rule_id)) return;
    const rowErrors = section === 'event_trigger' ? triggerMutationErrors
      : section === 'schedule' ? scheduleMutationErrors
      : section === 'auto_run' ? autoRunMutationErrors : undefined;
    if (focus !== undefined && !focusAfterInitialRender) {
      pendingActionFocus = focus;
      pendingActionFallbackFocus = fallbackFocus ?? null;
    }
    if (action !== undefined) busyActions.set(rule_id, action);
    busy.add(rule_id);
    render();
    if (focus !== undefined && focusAfterInitialRender) {
      pendingActionFocus = focus;
      pendingActionFallbackFocus = fallbackFocus ?? null;
      const replacement = findActionFocusTarget(focus);
      replacement?.focus?.({ preventScroll: true });
      replacement?.scrollIntoView?.({ block: 'nearest' });
    }
    try {
      await mutate();
      rowErrors?.delete(rule_id);
      const { [sectionErrorKey(section)]: _cleared, ...rest } = mutationErrors;
      mutationErrors = rest;
    } catch (err) {
      // D-410 ruling 17 — a change the owner cancelled in the warning before it changed nothing and failed at nothing:
      // the page shows the row as it is, with nothing to say.
      if ((err as { code?: unknown } | null)?.code !== 'aborted') {
        const message = messageForError(err);
        rowErrors?.set(rule_id, message);
        mutationErrors = {
          ...mutationErrors,
          [sectionErrorKey(section)]: message,
        };
      }
    }
    // Re-list either way — on failure the fresh list shows the
    // authoritative state next to the preserved mutation error. The action
    // remains busy through this reconciliation; an acknowledged write is not
    // finished from the user's perspective until its authoritative row is
    // back on screen.
    try {
      await loadAll();
    } finally {
      busy.delete(rule_id);
      busyActions.delete(rule_id);
      if (!disposed) render();
      // D-410 part 5b, step 4 — a discount limit left while this dish was written goes now.
      const leftLimit = aiDiscountAfterWrite.get(rule_id);
      if (leftLimit !== undefined) {
        aiDiscountAfterWrite.delete(rule_id);
        if (!disposed) onAiAutomationDiscountLimit(rule_id, leftLimit);
      }
      if (pendingActionFocus === focus) {
        pendingActionFocus = null;
        pendingActionFallbackFocus = null;
      }
    }
  };

  // D-179 — the auto-run config editor, for a host that makes no dishes
  // itself (`switchOnTimerRecipe`). Renders the recipe's variable widgets;
  // on confirm it sends them to `auto_run.update`, which (D-319) makes the
  // recipe's main dish from them. `mode: 'resume'` also switches the timer
  // on in the same call; `'edit'` leaves it as it is. Widget values are read
  // on confirm (native inputs hold their own state), so no re-render / caret
  // dance.
  const closeAutoRunConfigModal = (): void => {
    autoRunConfigHandle?.destroy();
  };

  const openAutoRunConfigModal = (
    entry: AutoRunStatusEntry,
    mode: 'resume' | 'edit',
  ): void => {
    const caller = opts.autoRunUpdateCaller;
    if (caller === undefined || doc === undefined) return;
    closeAutoRunConfigModal();
    autoRunConfigHandle = wireConfigEditorOverlay({
      document: doc,
      title: entry.recipe_name ?? entry.recipe_id,
      copy: 'These settings are used every time it runs on its own.',
      confirmLabel: mode === 'resume' ? 'Resume' : 'Save',
      // A recipe's own settings (its mail template) are not a dish's (D-315).
      variables: entry.variables ?? {},
      currentOverlay: entry.config_overlay,
      ...(opts.fileRefSearchCaller !== undefined
        ? { fileRefSearch: opts.fileRefSearchCaller }
        : {}),
      // Which settings name a mailbox is on the recipe's list row, not the timer's.
      ...((): { mailboxes?: { settings: NonNullable<ServerRecipeListEntry['mailbox_settings']>; callers: MailboxVariableCallers } } => {
        const settings = (recipeEntries ?? []).find((row) => row.recipe_id === entry.recipe_id)?.mailbox_settings;
        return opts.mailboxCallers !== undefined && settings !== undefined && settings.length > 0
          ? { mailboxes: { settings, callers: opts.mailboxCallers } }
          : {};
      })(),
      // D-402 slice H2b — and which name a browser.
      ...((): { browsers?: { settings: NonNullable<ServerRecipeListEntry['browser_settings']>; callers: BrowserVariableCallers } } => {
        const settings = (recipeEntries ?? []).find((row) => row.recipe_id === entry.recipe_id)?.browser_settings;
        return opts.browserCallers !== undefined && settings !== undefined && settings.length > 0
          ? { browsers: { settings, callers: opts.browserCallers } }
          : {};
      })(),
      // And which hold a project.
      ...((): { projects?: { settings: NonNullable<ServerRecipeListEntry['project_settings']>; callers: ProjectVariableCallers } } => {
        const settings = (recipeEntries ?? []).find((row) => row.recipe_id === entry.recipe_id)?.project_settings;
        return opts.projectCallers !== undefined && settings !== undefined && settings.length > 0
          ? { projects: { settings, callers: opts.projectCallers } }
          : {};
      })(),
      // `mode: 'resume'` re-enables in the same call (arm-time is a config
      // adjustment point); `'edit'` leaves the enable state untouched.
      // D-319 — a row with no dish switches the recipe on: its main dish is
      // made from these settings. A dish's settings are the dish's (its
      // Settings); a timer has none of its own.
      onConfirm: (config) => {
        void runMutation(autoRunId(entry), 'auto_run', () =>
          caller({
            recipe_id: entry.recipe_id,
            ...(mode === 'resume' ? { enabled: true } : {}),
            config_overlay: config,
          }));
      },
      onClose: () => { autoRunConfigHandle = null; },
    });
  };

  /** The settings form's pickers: files, records of the recipe's pack, the
   *  owner's mail templates, their mailboxes, calendars, browsers and projects —
   *  as on the recipe page. */
  const formPickers = (entry: ServerRecipeListEntry) => {
    const recordRefSearch = bindRecordRefSearchToRecipe(opts.recordRefSearchCaller, entry.recipe);
    return {
      ...(opts.fileRefSearchCaller !== undefined ? { fileRefSearch: opts.fileRefSearchCaller } : {}),
      ...(recordRefSearch !== undefined ? { recordRefSearch } : {}),
      ...(opts.mailTemplateCallers !== undefined ? { mailTemplates: opts.mailTemplateCallers } : {}),
      ...(opts.mailboxCallers !== undefined ? { mailboxes: opts.mailboxCallers } : {}),
      ...(opts.browserCallers !== undefined ? { browsers: opts.browserCallers } : {}),
      ...(opts.projectCallers !== undefined ? { projects: opts.projectCallers } : {}),
    };
  };

  /** D-215 slice 4b — edit a dish's config.
   *
   *  Routed by the SAME write-target rule as toggle / remove (§ 4.4a): an
   *  assigned dish writes `dishes.update`, a one-shot writes
   *  `schedules.update` (whose reconcile MINTS a new dish and dissolves the
   *  prior — the immutable path the slice-0 guard exists to protect), and a
   *  subordinate managed dish never gets here at all.
   *
   *  The variable DEFINITIONS come from the recipe, not the dish: a dish
   *  stores values, the recipe declares their shape. No recipe entry (the
   *  lazy list has not loaded, or the recipe is gone) ⇒ no editor, rather
   *  than an editor with no widgets. */
  const openDishConfigModal = (d: DishListRow): void => {
    if (doc === undefined) return;
    const entry = (recipeEntries ?? []).find((r) => r.recipe_id === d.recipe_id);
    if (entry === undefined) return;
    closeAutoRunConfigModal();
    const open = (connectionSlots: ReadonlyArray<ConnectionLineSlot> | undefined): void => {
      const mine = dishes.filter((dish) => dish.recipe_id === d.recipe_id);
      // D-319 §5.2 — the same form as the recipe page's Settings: the dish's
      // settings (a mail template too), in place, from its next run.
      autoRunConfigHandle = openDishForm({
        document: doc,
        mode: 'settings',
        entry,
        dishes: mine,
        dish: d,
        start: dishFormStart('settings', mine, d) ?? { ...d.config_overlay },
        callers: {
          ...(opts.dishesUpdateCaller !== undefined ? { update: opts.dishesUpdateCaller as never } : {}),
        },
        ...formPickers(entry),
        ...(connectionSlots !== undefined ? { connectionSlots } : {}),
        onSaved: () => { if (!disposed) void loadAll(); },
        onClose: () => { autoRunConfigHandle = null; },
      });
    };
    // D-320 — the recipe's slots, for the Connection lines. With no way to read
    // them the form opens at once, as before; a read that fails opens it without
    // them. Left, or another form opened, meanwhile: retired.
    if (opts.recipeConnectionsCaller === undefined) {
      open(undefined);
      return;
    }
    void readConnectionSlots(d.recipe_id).then((connectionSlots) => {
      if (disposed || autoRunConfigHandle !== null) return;
      open(connectionSlots);
    });
  };

  /** D-320 — a recipe's slots for the Connection lines; undefined when the
   *  server has no such rpc or the read fails, and the form opens without them. */
  const readConnectionSlots = async (
    recipe_id: string,
  ): Promise<ReadonlyArray<ConnectionLineSlot> | undefined> => {
    const read = opts.recipeConnectionsCaller;
    if (read === undefined) return undefined;
    return read({ recipe_id }).then((answer) => answer.slots, () => undefined);
  };

  /** D-319 — a timer's recipe nobody switched on: the switch-on form (from
   *  what the install chose), where this host makes dishes; else the timer's
   *  own editor, whose settings make the main dish on the server. */
  const switchOnTimerRecipe = (entry: AutoRunStatusEntry): void => {
    if (opts.dishesCreateCaller !== undefined && opts.recipeEntriesCaller !== undefined) void makeDish(entry.recipe_id);
    else openAutoRunConfigModal(entry, 'resume');
  };

  /** D-319 §5.4 — make a dish with its settings asked: "Not switched on" →
   *  Switch on, and the Dishes section's Add dish. A first dish starts from
   *  what the install chose (Switch on, or Save settings for a recipe the
   *  owner runs); another starts from the main dish's settings. */
  const makeDish = async (recipe_id: string): Promise<void> => {
    if (doc === undefined || switchOnBusy.has(recipe_id) || autoRunConfigHandle !== null) return;
    const create = opts.dishesCreateCaller;
    if (create === undefined) return;
    switchOnBusy = new Set(switchOnBusy).add(recipe_id);
    const nextErrors = { ...mutationErrors };
    delete nextErrors.dishes;
    mutationErrors = nextErrors;
    render();
    const mineNow = (): Dish[] => dishes.filter((dish) => dish.recipe_id === recipe_id);
    let start: Record<string, unknown> | null = mineNow().length > 0 ? dishFormStart('add', mineNow()) : null;
    // D-320 — the recipe's slots, for the Connection lines (never fails the form).
    const connectionSlots = opts.recipeConnectionsCaller === undefined
      ? undefined
      : await readConnectionSlots(recipe_id);
    try {
      if (recipeEntries === null) await loadRecipeEntriesNow();
      if (start === null) {
        start = opts.dishesDefaultsCaller !== undefined
          ? { ...(await opts.dishesDefaultsCaller({ recipe_id })).config_overlay }
          : {};
      }
    } catch (error) {
      if (!disposed) {
        mutationErrors = { ...mutationErrors, dishes: `Recued could not read what this recipe starts from: ${messageForError(error)}` };
      }
      switchOnBusy = new Set([...switchOnBusy].filter((id) => id !== recipe_id));
      if (!disposed) render();
      return;
    }
    switchOnBusy = new Set([...switchOnBusy].filter((id) => id !== recipe_id));
    if (disposed) return;
    render();
    const entry = (recipeEntries ?? []).find((r) => r.recipe_id === recipe_id);
    if (entry === undefined || autoRunConfigHandle !== null) return;
    if (!dishable(recipe_id)) {
      // A control painted before the list said so: the server refuses this
      // switch, so say why here instead of opening a form it would refuse.
      mutationErrors = { ...mutationErrors, dishes: `${nameFor(recipe_id)}: ${NOT_INSTALLED_TEXT} Install it from Packs to switch it on.` };
      render();
      return;
    }
    // D-410 slice 4a — a recipe that declares an AI automation asks where its AI runs, read now: the owner may have
    // just set a model up. A read that fails asks nothing, and the dish starts with none.
    const aiModelsRead = opts.aiAutomationModels !== undefined && aiAutomationUsesModel(recipeAiAutomationWorks(entry.recipe))
      ? await opts.aiAutomationModels().then((choices) => choices, () => undefined)
      : undefined;
    if (disposed || autoRunConfigHandle !== null) return;
    const mine = mineNow();
    const mode: DishFormMode = mine.length > 0 ? 'add'
      : startsOnItsOwn(entry.recipe) ? 'switch-on' : 'save-settings';
    autoRunConfigHandle = openDishForm({
      document: doc,
      mode,
      entry,
      dishes: mine,
      start,
      callers: {
        create: create as never,
        ...(opts.schedulesCreateCaller !== undefined ? { schedulesCreate: opts.schedulesCreateCaller as never } : {}),
      },
      ...formPickers(entry),
      ...(connectionSlots !== undefined ? { connectionSlots } : {}),
      ...(aiModelsRead !== undefined ? { aiModels: aiModelsRead } : {}),
      onCreated: (_dish, scheduleError) => {
        if (scheduleError !== null && !disposed) {
          mutationErrors = {
            ...mutationErrors,
            dishes: `${mode === 'switch-on' ? 'Switched on' : 'Saved'}, but Recued could not add the schedule: ${messageForError(scheduleError)}`,
          };
        }
      },
      onSaved: () => { if (!disposed) void loadAll(); },
      onClose: () => { autoRunConfigHandle = null; },
    });
  };

  const sectionErrorKey = (
    section: AutomationSectionKind,
  ): keyof AutomationLoadErrors => {
    switch (section) {
      case 'schedule':
        return 'schedules';
      case 'event_trigger':
        return 'triggers';
      case 'watch':
        return 'watches';
      case 'auto_run':
        return 'auto_run';
      case 'dish':
        return 'dishes';
    }
  };

  const onToggle = (
    section: AutomationSectionKind,
    rule_id: string,
    enabled: boolean,
    focus?: AutomationActionFocus,
  ): void => {
    const action = { verb: 'toggle', section, rule_id, enabled } satisfies AutomationActionFocus;
    if (section === 'schedule') {
      const schedule = schedules.find(row => row.schedule_id === rule_id);
      if (!schedule || schedule.enabled === enabled) return;
      // Both the phone list and Overview reach this switch. A plain enable
      // would cancel even a pause extended by somebody else since this read.
      const pending = schedule.timed_pause?.pending;
      if (pending) {
        const calls = opts.schedulePauseCallers;
        if (!enabled || !calls || !pending.resume_revision) return;
        void runMutation(rule_id, section, async () => {
          try {
            await calls.change({ schedule_id: rule_id, until_at: null, expected_revision: pending.resume_revision });
          } catch (err) {
            if (classifyRpcError(err).code !== 'conflict') throw err;
            // Leave the refreshed dates unobstructed. A later menu or a
            // control the owner moved to while waiting keeps its own focus.
            const menu = openOverviewMenu();
            if (menu?.getAttribute(AUTOMATION_OVERVIEW_MENU_ATTR) === `rule:schedule:${rule_id}`) {
              const inside = menu.contains(doc.activeElement ?? null);
              menu.open = false;
              if (pendingActionFocus === focus) pendingActionFocus = null;
              if (inside) menu.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
            }
            throw new Error(RESUME_CONFLICT);
          }
        }, focus, undefined, action);
      } else if (opts.schedulesUpdateCaller) {
        void runMutation(rule_id, section, () =>
          opts.schedulesUpdateCaller!({ schedule_id: rule_id, enabled }), focus, undefined, action);
      }
    } else if (section === 'event_trigger' && opts.triggersUpdateCaller) {
      void runMutation(rule_id, section, () =>
        opts.triggersUpdateCaller!({ trigger_id: rule_id, enabled }), focus, undefined, action);
    } else if (section === 'watch' && opts.watchUpdateCaller) {
      void runMutation(rule_id, section, () =>
        opts.watchUpdateCaller!({ watch_key: rule_id, enabled }), focus, undefined, action);
    } else if (section === 'auto_run' && opts.autoRunUpdateCaller) {
      const entry = autoRun.find((a) => autoRunId(a) === rule_id);
      if (!entry) return;
      const info = timerInfo(entry);
      if (!info.canToggle || enabled !== info.toggleTo) return;
      // D-319 — switching on a recipe nobody switched on asks for its settings
      // first (the switch-on form); a variable-less one just switches on. A
      // dish's timer switches alone: its settings are the dish's.
      if (enabled && (entry.dish_id ?? null) === null && Object.keys(entry.variables ?? {}).length > 0) {
        switchOnTimerRecipe(entry);
        return;
      }
      void runMutation(rule_id, section, async () => {
        const saved = await opts.autoRunUpdateCaller!(entry.dish_id
          ? { dish_id: entry.dish_id, enabled }
          : { recipe_id: entry.recipe_id, enabled });
        if ((entry.dish_id && saved.entry.dish_id !== entry.dish_id)
            || saved.entry.recipe_id !== entry.recipe_id || saved.entry.enabled !== enabled) {
          throw new Error('Could not verify the saved timer. Check its current settings.');
        }
        savedTimers.set(rule_id, { title: info.title, enabled });
      }, focus, undefined, action);
    }
  };

  const onRunNow = (
    section: AutomationSectionKind,
    rule_id: string,
    focus?: AutomationActionFocus,
  ): void => {
    if (section === 'watch' && opts.watchRunNowCaller) {
      void runMutation(rule_id, section, () =>
        opts.watchRunNowCaller!({ watch_key: rule_id }), focus, undefined, {
          verb: 'run', section, rule_id,
        });
    }
  };

  const onDelete = (
    section: AutomationSectionKind,
    rule_id: string,
    focus?: AutomationActionFocus,
  ): void => {
    const action = {
      verb: focus?.verb ?? 'delete-confirm',
      section,
      rule_id,
    } satisfies AutomationActionFocus;
    const fallbackFocus = focus === undefined
      ? undefined
      : deletionFallbackFocus(section, rule_id);
    if (section === 'schedule' && opts.schedulesDeleteCaller) {
      void runMutation(
        rule_id,
        section,
        () => opts.schedulesDeleteCaller!({ schedule_id: rule_id }),
        focus,
        fallbackFocus,
        action,
      );
    } else if (section === 'event_trigger' && opts.triggersDeleteCaller) {
      void runMutation(
        rule_id,
        section,
        () => opts.triggersDeleteCaller!({ trigger_id: rule_id }),
        focus,
        fallbackFocus,
        action,
      );
    }
  };

  const activateSection = (token: AutomationSectionToken): boolean => {
    if (opts.initialPromptId) {
      if (promptPanel?.protectDraft()) return false;
      if (doc.defaultView) doc.defaultView.location.hash = serializeShellRoute('automation', token);
      return false;
    }
    if (busy.size > 0) {
      focusPendingMutationOwner();
      return false;
    }
    if (token === activeSection) return true;
    activeSection = token;
    // D-410 ruling 22, step 3c — Done reads what finished each time it opens.
    if (token === 'done') loadDone();
    // Switching sections leaves any open detail (it belongs to the
    // previous section), closes an open Add disclosure (per-section
    // state — returning later shouldn't resurrect it; codex R21 LOW),
    // and supersedes a pending legacy auto-pick.
    detailId = null;
    detailReturnSection = null;
    workspaceVisit = undefined;
    workspaceCanGoBack = false;
    workspaceCloseRequested = false;
    pendingDishHistoryRetryFocus = null;
    pendingRecipeEntriesFocus = null;
    addPickerFor = null;
    deleteConfirmation = null;
    revokeConfirmation = null;
    pendingModalReturnFocus = null;
    syncHash('replace');
    render();
    return true;
  };

  const releaseWorkspaceDetailFocus = (): void => {
    pendingActionFocus = null;
    pendingActionFallbackFocus = null;
    if (deleteConfirmation && !busy.has(deleteConfirmation.rule_id)) deleteConfirmation = null;
    if (revokeConfirmation && !busy.has(revokeConfirmation.rule_id)) revokeConfirmation = null;
  };

  const selectDish = (id: string): void => {
    dishHistory = null;
    dishHistoryError = null;
    pendingDishHistoryRetryFocus = null;
    loadDishHistory(id);
    ensureAiLog(true);
    ensureAiWhat(true);
    ensureAiLearned(true);
    ensureAiSettings(true);
  };

  const openWorkspaceRule = (section: AutomationSectionKind, ruleId: string): void => {
    if (workspaceCloseRequested || !automationRuleExists(section, ruleId)) return;
    if (detailId === ruleId) {
      focusRenderedDetailHeading();
      return;
    }
    const switching = workspaceVisit !== undefined;
    const origin: AutomationRuleReturn = {
      owner: historyOwner,
      listHash: workspaceVisit?.listHash ?? view?.location.hash ?? automationAddress(activeSection, null).hash,
      detailHash: automationAddress(activeSection, ruleId).hash,
      section: activeSection,
      recipeFilter, statusFilter, originFilter, chipFilter,
      focus: { verb: 'detail', section, rule_id: ruleId },
      workspacePosition: captureWorkspacePosition(),
    };
    if (!switching) {
      markRuleListEntry(origin);
      if (opts.promptListMemory) delete opts.promptListMemory.value;
    }
    releaseWorkspaceDetailFocus();
    detailId = ruleId;
    if (section === 'dish') selectDish(ruleId);
    workspaceVisit = origin;
    const result = syncHash(switching ? 'replace' : 'push', origin);
    if (!switching) workspaceCanGoBack = result.committed && result.mode === 'push';
    render();
    focusRenderedDetailHeading();
  };

  const closeWorkspaceRule = (arrivedHash?: string): boolean => {
    const origin = workspaceVisit;
    if (origin === undefined || detailId === null) return false;
    if (arrivedHash === undefined && workspaceCanGoBack && view?.location.hash === origin.detailHash
      && typeof view.history.back === 'function') {
      if (!workspaceCloseRequested) {
        workspaceCloseRequested = true;
        try {
          view.history.back();
          return true;
        } catch {
          workspaceCloseRequested = false;
        }
      } else {
        return true;
      }
    }
    const position = showRuleWorkspace() ? captureWorkspacePosition() : origin.workspacePosition;
    releaseWorkspaceDetailFocus();
    detailId = null;
    workspaceVisit = undefined;
    workspaceCanGoBack = false;
    workspaceCloseRequested = false;
    if (arrivedHash === undefined) syncHash('replace');
    else automationHistory.adopt({ ...automationAddress(origin.section, null), hash: arrivedHash });
    render();
    focusRuleListReturn(origin.focus, position);
    return true;
  };

  const navigateRuleWorkspace = (hash: string): boolean => {
    if (disposed || workspaceSection() === null) return false;
    if (workspaceVisit?.listHash === hash) return closeWorkspaceRule(hash);
    const forward: AutomationRuleReturn | undefined = view?.history?.state?.recuedAutomationRuleReturn;
    if (detailId !== null || !forward?.workspacePosition || forward.owner !== historyOwner
      || forward.section !== activeSection || forward.detailHash !== hash
      || forward.listHash !== automationHistory.current().hash) return false;
    // Keep the mounted list and any work started there when revisiting its
    // detail. A fresh deep link has no return entry owned by this route.
    releaseWorkspaceDetailFocus();
    workspaceVisit = {
      ...forward, recipeFilter, statusFilter, originFilter, chipFilter,
      workspacePosition: captureWorkspacePosition(),
    };
    workspaceCanGoBack = true;
    detailId = forward.focus.rule_id;
    if (activeSection === 'dishes') selectDish(detailId);
    automationHistory.adopt({ ...automationAddress(activeSection, detailId), hash });
    render();
    focusRenderedDetailHeading();
    return true;
  };

  const onDesktopMediaChange = (): void => {
    if (disposed) return;
    if (workspaceSection() === null && (activeSection !== 'all' || detailId !== null)) return;
    const activeElement = doc.activeElement as HTMLElement | null;
    const focusInPrompt = (promptCreatePane() || showDesktopPromptCreate()) && promptHost.contains?.(activeElement);
    const list = workspaceListElement();
    const focusInList = list?.contains(doc.activeElement) === true;
    if (workspaceVisit && list) workspaceVisit = { ...workspaceVisit, workspacePosition: captureWorkspacePosition() };
    render();
    if (workspaceVisit && showRuleWorkspace() && workspaceVisit.workspacePosition) {
      restoreWorkspacePosition(workspaceVisit.workspacePosition);
    } else if (focusInList && detailId !== null) {
      focusRenderedDetailHeading();
    }
    if (focusInPrompt && activeElement?.isConnected) {
      promptCreatePane()?.scrollIntoView?.({ block: 'nearest' });
      activeElement.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const onSubnavKeyDown = (ev: Event): void => {
    const event = ev as KeyboardEvent;
    if (!event.defaultPrevented && !event.isComposing && (event.key === 'Enter' || event.key === 'Escape')
      && (event.target as Element | null)?.hasAttribute?.(DISH_RENAME_INPUT_ATTR)) {
      event.preventDefault();
      event.stopPropagation();
      const verb = event.key === 'Enter' ? 'rename-save' : 'rename-cancel';
      if (renamingDishId) {
        const button = findActionFocusTarget({ verb, section: 'dish', rule_id: renamingDishId });
        button?.focus?.({ preventScroll: true });
        button?.click?.();
      }
      return;
    }
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
      const menu = (event.target as Element | null)?.closest?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}][open]`);
      if (menu) {
        menu.open = false;
        menu.querySelector<HTMLElement>('summary')?.focus();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && showRuleWorkspace()
      && (event.target as Element | null)?.closest?.('.automation-rule-inspector, .automation-rule-select[aria-current="true"]')
      && closeWorkspaceRule()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const tab = (event.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_ROUTE_SUBNAV_ATTR}]`);
    if (tab === null || tab === undefined) return;
    const token = tab.getAttribute(AUTOMATION_ROUTE_SUBNAV_ATTR);
    if (token === null || !isAutomationSectionToken(token)) return;
    const currentIndex = Math.max(0, AUTOMATION_VIEW_TOKENS.indexOf(token));
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % AUTOMATION_VIEW_TOKENS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (
        currentIndex - 1 + AUTOMATION_VIEW_TOKENS.length
      ) % AUTOMATION_VIEW_TOKENS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = AUTOMATION_VIEW_TOKENS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const next = AUTOMATION_VIEW_TOKENS[nextIndex]!;
    if (!activateSection(next)) return;
    const replacement = routeRoot.querySelector?.(
      `[${AUTOMATION_ROUTE_SUBNAV_ATTR}="${next}"]`,
    ) as HTMLElement | null | undefined;
    replacement?.focus?.({ preventScroll: true });
  };

  /** D-266 — answer the missed-run card.
   *
   *  ⚠ RE-READS THE REPORT RATHER THAN CLEARING IT LOCALLY. The server
   *  recomputes what is outstanding, so the authoritative answer to
   *  "is anything still waiting?" is its next read — and a regular
   *  cycle that fired between the render and the click has already
   *  resolved some of what the card showed. */
  const answerMissedRuns = async (
    answer: MissedRunsAnswer,
    recipe_id?: string,
  ): Promise<void> => {
    const call = opts.schedulesAnswerMissedCaller;
    if (call === undefined || missedRunsBusy) return;
    missedRunsBusy = true;
    missedRunsError = null;
    render();
    try {
      await call(recipe_id === undefined ? { answer } : { answer, recipe_ids: [recipe_id] });
      if (disposed) return;
      // 'run' only GRANTS the catch-up; the scheduler fires it on its
      // next tick, so the schedule list is refreshed here for the
      // status/timestamps and again whenever the route next loads.
      missedRuns = opts.schedulesMissedCaller
        ? await opts.schedulesMissedCaller()
        : null;
    } catch (err) {
      if (disposed) return;
      missedRunsError = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed) {
        missedRunsBusy = false;
        render();
      }
    }
  };

  /** The form for a schedule's new time is part of its page: one at a time, and gone when it is closed. */
  const openTimeEditor = (schedule: ServerSchedule, opener: string, mount: (options: ScheduleTimeOptions) => ScheduleTimeForm): void => {
    const id = schedule.schedule_id, list = opts.schedulesListCaller;
    if (!list || busy.has(id) || timeEditor?.panel.pending()) return;
    timeEditor?.panel.dispose();
    const host = doc.createElement('section');
    const panel = mount({ host, schedule,
      read: async () => (await list()).schedules.find(s => s.schedule_id === id) ?? null,
      now: opts.now ?? Date.now,
      ...(opts.beginRehearsalWork ? { beginWork: opts.beginRehearsalWork } : {}),
      onBusy: pending => { if (pending) busy.add(id); else busy.delete(id); if (!disposed) render(); },
      onCurrent: current => {
        scheduleReadEpoch++;
        const { schedules: _readError, ...otherErrors } = errors; errors = otherErrors;
        schedules = current ? schedules.map(s => s.schedule_id === current.schedule_id ? current : s)
          : schedules.filter(s => s.schedule_id !== id);
        scheduleTargets = ruleTargets(schedules, errors.dishes === undefined ? dishes : []);
        if (!disposed) render();
      },
      onClose: () => {
        if (timeEditor?.panel.pending()) return;
        timeEditor?.panel.dispose();
        timeEditor = null;
        render();
        const resumeFocus = routeRoot.querySelector<HTMLButtonElement>(opener);
        if (resumeFocus) resumeFocus.focus();
        else focusRenderedDetailHeading();
      },
    });
    timeEditor = { id, host, panel }; render();
    host.scrollIntoView?.({ block: 'nearest' });
    panel.focusTime();
  };

  const onClick = (ev: Event): void => {
    const navigationClick = ev as MouseEvent;
    const followLink = !ev.defaultPrevented && !(navigationClick.button > 0 || navigationClick.ctrlKey
      || navigationClick.metaKey || navigationClick.shiftKey || navigationClick.altKey);
    if (activeSection === 'done' && view && followLink) {
      const link = (ev.target as Element | null)?.closest?.(`a[${AUTOMATION_DONE_CONTROL_ATTR}]`);
      if (link) {
        const focus = link.getAttribute(AUTOMATION_DONE_CONTROL_ATTR);
        const destinationHash = link.getAttribute('href');
        if (focus && destinationHash) {
          const visit: DoneVisit = {
            key: Math.random().toString(36).slice(2),
            listHash: view.location.hash,
            destinationHash,
            pages: done.pages,
            error: done.error,
            recipe: recipeFilter,
            expanded: [...expandedDoneWorkflows],
            scroll: readListScroll(opts.root),
            focus,
          };
          try {
            view.history.replaceState({ ...view.history.state, recuedAutomationDoneList: visit.key }, '');
            doneVisits.set(navigationOwner, visit);
            pendingDoneReview = focus.startsWith('workflow:') ? visit : undefined;
          } catch {
            // Keep the normal link when History is unavailable.
          }
        }
        return;
      }
    }
    if (activeSection === 'workflows' && detailId === null && view && followLink) {
      const link = (ev.target as Element | null)?.closest?.(`[${AUTOMATION_WORKFLOW_LIST_ATTR}] [${AUTOMATION_WORKFLOW_ENTRY_ATTR}] a`);
      const workflowId = link?.closest?.(`[${AUTOMATION_WORKFLOW_ENTRY_ATTR}]`)?.getAttribute(AUTOMATION_WORKFLOW_ENTRY_ATTR);
      const destinationHash = link?.getAttribute('href');
      if (workflowId && destinationHash) {
        const visit: WorkflowListVisit = {
          key: Math.random().toString(36).slice(2), listHash: view.location.hash, destinationHash,
          workflowId, recipe: recipeFilter, status: workflowStatusFilter, scroll: readListScroll(opts.root),
        };
        try {
          view.history.replaceState({ ...view.history.state, recuedAutomationWorkflowList: visit.key }, '');
          workflowListVisits.set(navigationOwner, visit);
          openingWorkflowFromList = visit;
        } catch {
          // Keep the normal link when History is unavailable.
        }
        return;
      }
    }
    if ((ev.target as Element | null)?.closest?.('[data-automation-dish-groups]')) {
      dishGroups?.open();
      return;
    }
    const promptLink = (ev.target as Element | null)?.closest?.('[data-coming-up-prompt]');
    if (promptLink) {
      const mouse = ev as MouseEvent;
      if (mouse.button > 0 || mouse.ctrlKey || mouse.metaKey || mouse.shiftKey || mouse.altKey) return;
      ev.preventDefault();
      const row = comingUpSelections.get(promptLink.getAttribute('data-coming-up-prompt') ?? '');
      if (!row || comingUpOpening || !promptPanel || promptPanel.protectDraft()) return;
      const interaction = routeInteractions, hash = doc.defaultView?.location.hash, top = opts.root.scrollTop;
      comingUpOpening = row.schedule_id; comingUpError = ''; render();
      const ownsVisit = () => !disposed && activeSection === 'coming-up' && doc.defaultView?.location.hash === hash && interaction === routeInteractions;
      void promptPanel.resolveSchedule(row).then(fresh => {
        if (fresh && ownsVisit()) openSavedPrompt(fresh, top);
      }).catch(failure => {
        if (ownsVisit()) comingUpError = humanizeRpcError(failure);
      }).finally(() => {
        comingUpOpening = undefined;
        if (disposed) return;
        render();
        if (comingUpError && ownsVisit()) routeRoot.querySelector<HTMLElement>('[data-coming-up-prompt-error]')?.focus({ preventScroll: true });
      });
      return;
    }
    if ((ev.target as Element | null)?.closest?.('[data-prompt-overview-retry]')) {
      void promptPanel?.refresh(); return;
    }
    const calendars = (ev.target as Element | null)?.closest?.('[data-automation-closure-calendars]');
    if (calendars) {
      if (!opts.closureCalendars || !workingDayCalendars || closureCalendarsDialog) return;
      const reviewMenu = calendars.closest?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}]`);
      if (reviewMenu) reviewMenu.open = false;
      closureCalendarsDialog = openClosureCalendarsDialog({
        document: doc, calendars: workingDayCalendars, callers: opts.closureCalendars,
        scheduleName: row => {
          const dish = dishes.find(candidate => candidate.dish_id === row.dish_id);
          return dish ? `${nameFor(row.recipe_id)} · ${dish.name}` : nameFor(row.recipe_id);
        },
        onClose: saved => {
          closureCalendarsDialog = null;
          if (!disposed && saved) void loadAll();
          if (!disposed && reviewMenu && showsOverview()) {
            routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}="review"] summary`)?.focus();
          }
        },
      });
      return;
    }
    const timingButton = (ev.target as Element | null)?.closest?.('[data-edit-working-day-schedule]');
    if (timingButton) {
      const id = timingButton.getAttribute('data-edit-working-day-schedule');
      const schedule = schedules.find(row => row.schedule_id === id);
      const read = opts.recipeEntriesCaller;
      if (!schedule || !read || openModal || busy.has(schedule.schedule_id)) return;
      const interaction = routeInteractions;
      const ownsVisit = () => !disposed && !openModal && detailId === id && interaction === routeInteractions;
      void (recipeEntries ? Promise.resolve({ recipes: recipeEntries }) : read()).then(({ recipes }) => {
        if (!ownsVisit()) return;
        const entry = recipes.find(row => row.recipe_id === schedule.recipe_id);
        if (!entry) throw new Error('The recipe for this schedule is unavailable.');
        openCreateModal(entry, 'schedule', schedule.schedule_id);
      }).catch(err => {
        if (!ownsVisit()) return;
        scheduleMutationErrors.set(schedule.schedule_id, messageForError(err));
        render();
      });
      return;
    }
    const mailboxSyncButton = (ev.target as Element | null)?.closest?.('[data-edit-schedule-mailbox-sync]');
    if (mailboxSyncButton) {
      const id = mailboxSyncButton.getAttribute('data-edit-schedule-mailbox-sync');
      const schedule = schedules.find(s => s.schedule_id === id);
      if (!schedule || schedule.mode === 'one_shot' || !opts.mailboxCallers || !opts.schedulesUpdateCaller
        || !mailboxSyncAvailable || mailboxSyncEditor || busy.has(schedule.schedule_id)) return;
      const update = opts.schedulesUpdateCaller;
      mailboxSyncEditor = openScheduleMailboxSyncEditor({
        document: doc,
        schedule,
        mailboxes: opts.mailboxCallers,
        save: async mailbox_sync => (await update({ schedule_id: schedule.schedule_id, mailbox_sync })).schedule,
        onSaved: saved => {
          scheduleReadEpoch++;
          schedules = schedules.map(row => row.schedule_id === saved.schedule_id
            ? { ...row, mailbox_sync: saved.mailbox_sync } : row);
          if (!disposed) { render(); void loadAll(); }
        },
        onClose: () => {
          mailboxSyncEditor = null;
          if (disposed || detailId !== schedule.schedule_id) return;
          routeRoot.querySelector<HTMLElement>('[data-edit-schedule-mailbox-sync]')?.focus({ preventScroll: true });
        },
      });
      return;
    }
    const rescheduleButton = (ev.target as Element | null)?.closest?.('[data-recued-reschedule-one-off]');
    if (rescheduleButton) {
      const id = rescheduleButton.getAttribute('data-recued-reschedule-one-off');
      const schedule = schedules.find(s => s.schedule_id === id), save = opts.schedulesRescheduleCaller;
      if (!schedule?.reschedule_revision || !schedule.reschedule_identity || !save) return;
      openTimeEditor(schedule, '[data-recued-reschedule-one-off]', options => mountOneOffReschedule({ ...options, save,
        ...(opts.serverTimeZone ? { serverTimeZone: opts.serverTimeZone } : {}) }));
      return;
    }
    const recurringTimingButton = (ev.target as Element | null)?.closest?.('[data-edit-recurring-timing]');
    if (recurringTimingButton) {
      const id = recurringTimingButton.getAttribute('data-edit-recurring-timing');
      const schedule = schedules.find(s => s.schedule_id === id), calls = opts.recurringTimingCallers;
      if (!schedule || !calls) return;
      const timeZone = scheduleZone(schedule);
      openTimeEditor(schedule, '[data-edit-recurring-timing]', options => mountRecurringTiming({ ...options, calls, ...(timeZone ? { timeZone } : {}) }));
      return;
    }
    // D-266 — the missed-run card's two buttons. Probed first because
    // the card is outside the section's row machinery entirely.
    const missedRunsButton = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${MISSED_RUNS_ACTION_ATTR}]`) as
      | HTMLElement
      | null
      | undefined;
    if (missedRunsButton) {
      const parsed = parseMissedRunsAction(
        missedRunsButton.getAttribute(MISSED_RUNS_ACTION_ATTR),
      );
      if (parsed !== null) void answerMissedRuns(parsed.answer, parsed.recipe_id);
      return;
    }
    // D-410 ruling 23, step 23c — Close a stalled workflow, or save the quiet period's hours.
    const stalledTarget = ev.target as (Element & { closest?: (selector: string) => Element | null }) | null;
    const stalledClose = stalledTarget?.closest?.(`[${AUTOMATION_STALLED_CLOSE_ATTR}]`);
    if (stalledClose) {
      const workflow_id = stalledClose.getAttribute(AUTOMATION_STALLED_CLOSE_ATTR);
      if (workflow_id) void closeStalled(workflow_id);
      return;
    }
    if (stalledTarget?.closest?.(`[${AUTOMATION_STALLED_QUIET_SAVE_ATTR}]`)) {
      const input = routeRoot.querySelector?.(`[${AUTOMATION_STALLED_QUIET_ATTR}]`) as { value?: string } | null | undefined;
      void saveQuietHours(input?.value ?? '');
      return;
    }
    // D-410 ruling 23, step 23e — on a workflow's page: use a branch's version, Close it, or read it again; on the list
    // of them, read it again.
    const workflowReplay = stalledTarget?.closest?.(`[${AUTOMATION_WORKFLOW_REPLAY_ATTR}]`);
    if (workflowReplay) {
      const branch_id = workflowReplay.getAttribute(AUTOMATION_WORKFLOW_REPLAY_ATTR);
      if (branch_id) void replayWorkflowBranch(branch_id);
      return;
    }
    if (stalledTarget?.closest?.(`[${AUTOMATION_WORKFLOW_CLOSE_ATTR}]`)) {
      void closeWorkflowPage();
      return;
    }
    if (stalledTarget?.closest?.(`[${AUTOMATION_WORKFLOW_RETRY_ATTR}]`)) {
      if (activeSection === 'workflows' && detailId !== null) {
        loadWorkflow(detailId);
        render();
      }
      return;
    }
    if (stalledTarget?.closest?.(`[${AUTOMATION_WORKFLOW_LIST_RETRY_ATTR}]`)) {
      loadWorkflowList();
      render();
      return;
    }
    // D-410 ruling 22, step 3c — Done's next seven days, or its first page again after it failed.
    const doneTarget = ev.target as (Element & { closest?: (selector: string) => Element | null }) | null;
    const doneToggle = doneTarget?.closest?.(`[${AUTOMATION_DONE_TOGGLE_ATTR}]`);
    if (doneToggle && activeSection === 'done') {
      const id = doneToggle.getAttribute(AUTOMATION_DONE_TOGGLE_ATTR);
      if (id !== null) {
        if (!expandedDoneWorkflows.delete(id)) expandedDoneWorkflows.add(id);
        render();
      }
      return;
    }
    const doneMore = doneTarget?.closest?.(`[${AUTOMATION_DONE_MORE_ATTR}]`);
    const doneRetry = doneMore ? null : doneTarget?.closest?.(`[${AUTOMATION_DONE_RETRY_ATTR}]`);
    if (doneMore || doneRetry) {
      if (activeSection !== 'done' || done.loading) return;
      const oldest = done.pages[done.pages.length - 1];
      loadDone(doneMore ? oldest?.from : undefined, true);
      render();
      return;
    }
    const dishHistoryRetryButton = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${DISH_HISTORY_RETRY_ATTR}]`) as
      | HTMLElement
      | null
      | undefined;
    if (dishHistoryRetryButton) {
      const dishId = dishHistoryRetryButton.getAttribute(
        DISH_HISTORY_RETRY_ATTR,
      );
      if (
        dishId === null
        || activeSection !== 'dishes'
        || detailId !== dishId
        || dishHistoryRequest?.dish_id === dishId
      ) return;
      pendingDishHistoryRetryFocus =
        doc.activeElement === dishHistoryRetryButton ? dishId : null;
      if (loadDishHistory(dishId)) render();
      return;
    }
    const recipeEntriesRetryButton = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_ROUTE_ADD_RETRY_ATTR}]`) as
      | HTMLElement
      | null
      | undefined;
    if (recipeEntriesRetryButton) {
      const section = recipeEntriesRetryButton.getAttribute(
        AUTOMATION_ROUTE_ADD_RETRY_ATTR,
      );
      if (
        section === null
        || !isAutomationCreateSectionToken(section)
        || !showsCreateSection(section)
        || recipeEntriesError === null
        || recipeEntriesRequest !== null
      ) return;
      pendingRecipeEntriesFocus =
        doc.activeElement === recipeEntriesRetryButton ? section : null;
      if (loadRecipeEntries(true)) render();
      return;
    }
    if ((activeSection === 'triggers' && (ev.target as Element | null)?.closest?.('[data-clear-trigger-filters]'))
        || (activeSection === 'auto-run' && (ev.target as Element | null)?.closest?.('[data-clear-timer-filters]'))) {
      if (busy.size) {
        focusPendingMutationOwner();
        return;
      }
      recipeFilter = null;
      statusFilter = 'all';
      originFilter = 'all';
      recipePicker?.setValue(null);
      render();
      focusListTarget(activeSection === 'triggers' ? triggerListHeading()
        : routeRoot.querySelector<HTMLElement>('.automation-section-title'));
      return;
    }
    const retryButton = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_ROUTE_RETRY_ATTR}]`) as
      | HTMLElement
      | null
      | undefined;
    if (retryButton) {
      const token = retryButton.getAttribute(AUTOMATION_ROUTE_RETRY_ATTR);
      if (token === null || !isAutomationSectionToken(token) || loading) return;
      if (token === 'auto-run' && (recipeEntriesError !== null || autoRun.some(t => timerSubject(t).missingRecipe))) {
        if (recipeEntriesRequest !== null) return;
        loadRecipeEntries(true);
      }
      if (token === 'coming-up') {
        if (recipeFilter === null && promptState.error) void promptPanel?.refresh();
        if (comingUpAgenda().missingTimerRecipe) loadRecipeEntries(true);
      }
      pendingRetryFocus = doc.activeElement === retryButton ? token : null;
      void loadAll();
      return;
    }
    const promptBack = (ev.target as Element | null)?.closest?.('[data-prompt-detail-back]');
    if (promptBack) {
      if (promptPanel?.protectDraft()) return;
      const origin = opts.promptListMemory?.value;
      const hash = opts.promptSearchReturnHash ?? (origin && origin.destinationHash === doc.defaultView?.location.hash ? origin.returnHash : '#automation/schedules');
      if (doc.defaultView) doc.defaultView.location.hash = hash;
      return;
    }
    // R21 detail — the back button returns to the section list.
    const backButton = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.('[data-recued-automation-back]');
    if (backButton) {
      if ((openedWorkflowFromDone() || openedWorkflowFromList()) && view) {
        view.history.back();
        return;
      }
      if (closeWorkspaceRule()) return;
      const origin: AutomationRuleReturn | undefined = view?.history?.state?.recuedAutomationRuleReturn;
      const listPosition = origin?.owner === historyOwner && origin?.detailHash === view?.location.hash
        ? origin.listPosition : undefined;
      const returnFocus = detailId === null
        ? null
        : {
            verb: 'detail',
            section: actionSectionForToken(activeSection),
            rule_id: detailId,
          } satisfies AutomationActionFocus;
      detailId = null;
      pendingDishHistoryRetryFocus = null;
      if (detailReturnSection !== null) {
        activeSection = detailReturnSection;
        detailReturnSection = null;
      }
      // D-410 ruling 23, step 23e — from a workflow's page, the open ones, read again.
      if (activeSection === 'workflows') loadWorkflowList();
      syncHash('replace');
      render();
      focusRuleListReturn(returnFocus, listPosition);
      return;
    }
    // R21 create path — the per-section Add disclosure.
    const targetAdd = ev.target as Element | null;
    const add = targetAdd?.closest?.(`[${AUTOMATION_ROUTE_ADD_ATTR}]`)
      ?? targetAdd?.closest?.('[data-automation-close-create]');
    if (add) {
      const section = add.getAttribute(AUTOMATION_ROUTE_ADD_ATTR) ?? add.getAttribute('data-automation-close-create');
      const menu = add.closest?.<HTMLDetailsElement>(`[${AUTOMATION_OVERVIEW_MENU_ATTR}="add"]`);
      if (menu) menu.open = false;
      if (section === 'schedules' && opts.rehearsalCall) {
        if (alarmForm?.pending() || promptPanel?.pending()) return;
        if (promptPanel?.hasDraft()) { promptPanel.openCreate(); return; }
        if (alarmForm?.hasDraft()) {
          addPickerFor = section; scheduleCreateKind = 'alarm'; render(); alarmForm.open(); return;
        }
        const opening = addPickerFor !== section;
        addPickerFor = opening ? section : null;
        if (!alarmForm?.hasDraft() && !promptPanel?.hasDraft()) scheduleCreateKind = null;
        pendingRecipeEntriesFocus = null; render();
        const next = opening ? routeRoot.querySelector<HTMLElement>('[data-automation-schedule-kind]')
          : addFocusTarget('schedules');
        next?.focus();
        return;
      }
      if (section === 'triggers' || section === 'schedules' || section === 'dishes') {
        const opening = addPickerFor !== section;
        addPickerFor = opening ? section : null;
        pendingRecipeEntriesFocus =
          opening && recipeEntries === null && (doc.activeElement === add || menu)
            ? section
            : null;
        if (addPickerFor !== null) void loadRecipeEntries();
        render();
        // `render()` replaces both the disclosure button and, when opening,
        // introduces a new combobox. Keep the keyboard path continuous:
        // enter the disclosed picker, or return to the replacement toggle
        // when the user closes it.
        const focusTarget = opening
          ? recipeEntriesError !== null
            ? routeRoot.querySelector?.(
                `[${AUTOMATION_ROUTE_ADD_RETRY_ATTR}="${section}"]`,
              )
            : recipeEntries !== null
              ? routeRoot.querySelector?.(
                  `[data-ref-picker="${ADD_PICKER_CONFIG.pickerId}"] `
                  + `[${RefPicker.REF_PICKER_INPUT_ATTR}]`,
                )
              : addFocusTarget(section)
          : addFocusTarget(section);
        (focusTarget as HTMLElement | null | undefined)?.focus?.({ preventScroll: !menu });
      }
      return;
    }
    // R21 sub-nav — tab clicks flip the visible section + sync the hash.
    const tab = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_ROUTE_SUBNAV_ATTR}]`);
    if (tab) {
      if (busy.size > 0) {
        focusPendingMutationOwner();
        return;
      }
      const token = tab.getAttribute(AUTOMATION_ROUTE_SUBNAV_ATTR);
      if (token !== null && isAutomationSectionToken(token)) {
        activateSection(token);
      }
      return;
    }
    // D-319 §5.4 — the one list's filter chips (a second press clears it).
    const chip = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_CHIP_ATTR}]`);
    if (chip) {
      const value = chip.getAttribute(AUTOMATION_CHIP_ATTR);
      if (value !== null && isAutomationChip(value)) {
        chipFilter = chipFilter === value ? null : value;
        render();
        (routeRoot.querySelector?.(`[${AUTOMATION_CHIP_ATTR}="${value}"]`) as HTMLElement | null | undefined)
          ?.focus?.({ preventScroll: true });
      }
      return;
    }
    const target = targetWithAction(ev);
    if (target === null) return;
    const action = target.getAttribute(ACTION_ATTR);
    const ruleId = target.getAttribute(ROW_ID_ATTR);
    if (action === null || ruleId === null || ruleId.length === 0) return;
    // D-319 §5.4 — a recipe nobody switched on: the switch-on form.
    if (action === 'switch-on:recipe') {
      void makeDish(ruleId);
      return;
    }
    const [verb, section, to] = action.split(':') as [
      string,
      AutomationSectionKind,
      string | undefined,
    ];
    // Details is read-only — it must work DURING a mutation (codex R21
    // LOW: the button renders enabled, so a busy-guard swallow would be
    // a dead click). Mutating verbs stay busy-guarded below.
    if (verb === 'inspect' && (section === 'dish' || section === 'auto_run')
        && sectionTokenForKind(section) === activeSection && showRuleWorkspace()) {
      openWorkspaceRule(section, ruleId);
      return;
    }
    if (verb === 'detail') {
      if (target.hasAttribute?.('href')) {
        if (!followLink) return;
        ev.preventDefault();
      }
      const own = sectionTokenForKind(section);
      if (own === activeSection && showRuleWorkspace()) {
        openWorkspaceRule(section, ruleId);
        return;
      }
      // D-319 §5.4 — from the one list, a rule's Details open in its own
      // kind's section; Back returns to the list.
      let returnTo: AutomationRuleReturn | undefined;
      if (view && detailId === null && own !== null) {
        returnTo = {
          owner: historyOwner,
          listHash: view.location.hash,
          detailHash: automationAddress(own, ruleId).hash,
          section: activeSection,
          recipeFilter, statusFilter, originFilter, chipFilter,
          focus: { verb, section, rule_id: ruleId },
          ...(showsOverview() || activeSection === 'dishes' || activeSection === 'auto-run' || activeSection === 'schedules' || activeSection === 'triggers' || activeSection === 'coming-up'
            ? { listPosition: captureWorkspacePosition() } : {}),
        };
        // Retain the exact list entry for browser Back and its context on
        // the detail entry for Forward followed by the in-page Back button.
        markRuleListEntry(returnTo);
        if (opts.promptListMemory) delete opts.promptListMemory.value;
      }
      if (own !== null && own !== activeSection) {
        detailReturnSection = activeSection;
        activeSection = own;
      }
      detailId = ruleId;
      if (section === 'dish') selectDish(ruleId);
      syncHash('push', returnTo);
      render();
      focusRenderedDetailHeading(true);
      return;
    }
    if (busy.has(ruleId)) return;
    if (section === 'dish') {
      if (verb.startsWith('review-')) return handleDishReview(verb, ruleId);
      if (verb === 'toggle') return openDishReview(ruleId, to === 'on' ? 'resume' : 'pause', target);
      if (verb === 'delete') return openDishReview(ruleId, 'remove', target);
    }
    // D-410 slice 4a — an AI automation's block.
    if (onAiAutomationAction(action, ruleId)) return;
    if (verb === 'failure-test' && section === 'schedule') {
      const state = schedules.find(schedule => schedule.schedule_id === ruleId)?.failed_run_test;
      const change = opts.scheduleFailureTestCaller;
      if (!state || !change) return;
      void runMutation(ruleId, section, () => change({ schedule_id: ruleId, enabled: !state.enabled }),
        doc.activeElement === target ? { verb, section, rule_id: ruleId } : undefined);
    } else if (verb === 'toggle') {
      onToggle(section, ruleId, to === 'on', doc.activeElement === target
        ? { verb, section, rule_id: ruleId }
        : undefined);
    } else if (verb === 'delete') {
      if (!automationRuleExists(section, ruleId)) return;
      deleteConfirmation = { section, rule_id: ruleId };
      render();
      const confirm = findActionFocusTarget({
        verb: 'delete-confirm',
        section,
        rule_id: ruleId,
      });
      confirm?.focus?.({ preventScroll: true });
      confirm?.scrollIntoView?.({ block: 'nearest' });
    } else if (verb === 'delete-cancel') {
      if (!confirmingDeleteFor(section, ruleId)) return;
      deleteConfirmation = null;
      revokeConfirmation = null;
      render();
      const remove = findActionFocusTarget({
        verb: 'delete',
        section,
        rule_id: ruleId,
      });
      remove?.focus?.({ preventScroll: true });
      remove?.scrollIntoView?.({ block: 'nearest' });
    } else if (verb === 'delete-confirm') {
      if (!confirmingDeleteFor(section, ruleId)) return;
      onDelete(
        section,
        ruleId,
        doc.activeElement === target
          ? { verb, section, rule_id: ruleId }
          : undefined,
      );
    } else if (verb === 'preapproval-remove') {
      if (!automationRuleExists(section, ruleId)) return;
      revokeConfirmation = { section, rule_id: ruleId };
      render();
      const confirm = findActionFocusTarget({
        verb: 'preapproval-remove-confirm',
        section,
        rule_id: ruleId,
      });
      confirm?.focus?.({ preventScroll: true });
      confirm?.scrollIntoView?.({ block: 'nearest' });
    } else if (verb === 'preapproval-remove-cancel') {
      if (!confirmingRevokeFor(section, ruleId)) return;
      revokeConfirmation = null;
      render();
      const remove = findActionFocusTarget({
        verb: 'preapproval-remove',
        section,
        rule_id: ruleId,
      });
      remove?.focus?.({ preventScroll: true });
      remove?.scrollIntoView?.({ block: 'nearest' });
    } else if (verb === 'preapproval-remove-confirm') {
      if (!confirmingRevokeFor(section, ruleId)) return;
      const remove = opts.preapprovalRemoveCaller;
      if (remove === undefined) return;
      const proposalId = preapprovalProposalFor(section, ruleId);
      if (proposalId === null) return;
      const requestId = revokeRequestIdFor(section, ruleId);
      const action = doc.activeElement === target
        ? { verb, section, rule_id: ruleId }
        : undefined;
      void runMutation(
        ruleId,
        section,
        async () => {
          await remove(proposalId, requestId);
          // Kept only until the revocation is known to have landed: a retry
          // must replay the SAME request, a fresh arm must not.
          revokeRequestIds.delete(`${section}:${ruleId}`);
          if (confirmingRevokeFor(section, ruleId)) revokeConfirmation = null;
        },
        action,
        undefined,
        action,
      );
    } else if (verb === 'rename' && section === 'dish') {
      const dish = dishes.find(d => d.dish_id === ruleId);
      if (!dish || !opts.dishesUpdateCaller) return;
      renameDraft = dish.name;
      renameError = '';
      renamingDishId = ruleId;
      render();
      focusDishRenameInput(ruleId);
    } else if (verb === 'rename-cancel' && section === 'dish') {
      const ownsFocus = doc.activeElement === target;
      renamingDishId = null;
      render();
      if (ownsFocus) focusDishRenameAction(ruleId);
    } else if (verb === 'rename-save' && section === 'dish') {
      const ownsFocus = doc.activeElement === target;
      const input = routeRoot.querySelector?.(
        `[${DISH_RENAME_INPUT_ATTR}="${ruleId}"]`,
      ) as { value?: string } | null;
      if (renamingDishId !== ruleId) return;
      const next = (input?.value ?? '').trim();
      if (!next) {
        renameError = 'Enter a name for this dish.';
        render();
        focusDishRenameInput(ruleId);
        return;
      }
      const typed = input?.value ?? next;
      renamingDishId = null;
      const caller = opts.dishesUpdateCaller;
      const current = dishes.find((x) => x.dish_id === ruleId);
      // An unchanged name is not a write. An EMPTY name is also refused:
      // `name: ''` is reserved for the invisible default dish (D-179 fork
      // (c)), so blanking a named dish would silently disguise it as one.
      if (caller !== undefined && next.length > 0 && next !== current?.name) {
        const focus = ownsFocus
          ? { verb: 'rename', section: 'dish', rule_id: ruleId } as const
          : undefined;
        void runMutation(
          ruleId,
          'dish',
          async () => {
            try {
              await caller({ dish_id: ruleId, name: next });
            } catch (error) {
              if (disposed || renamingDishId !== null) throw error;
              renameDraft = typed;
              renamingDishId = ruleId;
              renameError = messageForError(error);
              if ((focus && pendingActionFocus === focus) || doc.activeElement === doc.body) {
                pendingActionFocus = null;
                render();
                focusDishRenameInput(ruleId);
              }
            }
          },
          focus,
          undefined,
          { verb: 'rename', section: 'dish', rule_id: ruleId },
          true,
        );
      } else {
        render();
        if (ownsFocus) focusDishRenameAction(ruleId);
      }
    } else if (verb === 'configure' && section === 'dish') {
      const d = dishes.find((x) => x.dish_id === ruleId);
      if (d !== undefined) openDishConfigModal(d);
    } else if (verb === 'preapprove' && (section === 'auto_run' || section === 'event_trigger' || section === 'schedule')) {
      const entry = section === 'auto_run' ? autoRun.find(a => autoRunId(a) === ruleId)
        : section === 'event_trigger' ? triggers.find(t => t.trigger_id === ruleId) : schedules.find(s => s.schedule_id === ruleId);
      if (!entry || entry.lifecycle_revision === undefined || entry.preapproval || ('auto_disabled' in entry && entry.auto_disabled)
        || !opts.preapprovalPrepareCaller || !opts.onPreapprovalPrepared) return;
      // D-319 — a timer's next run is one dish's; a recipe with no dish has none.
      if (section === 'auto_run' && (!('dish_id' in entry) || (entry.dish_id ?? null) === null)) return;
      preapprovalActivation?.destroy();
      preapprovalActivation = openPreapprovalActivation({ document: doc, recipe_id: entry.recipe_id,
        publisher_id: entry.publisher_id, name: ('recipe_name' in entry ? entry.recipe_name : nameFor(entry.recipe_id)) ?? entry.recipe_id,
        activation: section === 'auto_run'
          ? { kind: 'next_auto_run', recipe_id: entry.recipe_id,
            publisher_id: entry.publisher_id, dish_id: entry.dish_id!, expected_revision: entry.lifecycle_revision }
          : section === 'event_trigger' ? { kind: 'next_trigger', trigger_id: ruleId, expected_revision: entry.lifecycle_revision }
            : { kind: 'next_schedule', schedule_id: ruleId, expected_revision: entry.lifecycle_revision },
        scheduledFor: 'next_run_at' in entry ? entry.next_run_at : null,
        prepare: opts.preapprovalPrepareCaller, onPrepared: opts.onPreapprovalPrepared,
        onClose: () => { preapprovalActivation = null; },
      });
    } else if (verb === 'configure' && section === 'auto_run') {
      // D-319 — a timer's settings are its dish's: edit the dish. A recipe
      // nobody switched on configures by switching on (its settings form).
      const entry = autoRun.find((a) => autoRunId(a) === ruleId);
      if (!entry || errors.auto_run !== undefined) return;
      const { dish, missingDish, missingRecipe } = timerSubject(entry);
      if (missingDish || missingRecipe) return;
      if (dish !== undefined) openDishConfigModal(dish);
      else if (entry && (entry.dish_id ?? null) === null) switchOnTimerRecipe(entry);
    } else if (verb === 'run') {
      onRunNow(section, ruleId, doc.activeElement === target
        ? { verb, section, rule_id: ruleId }
        : undefined);
    }
  };

  /** D-410 part 5e, step 1 — what the owner types into an automation's price form or its largest total, kept as typed.
   *  Nothing is drawn: the box shows it, and the page's next drawing draws it from what is kept. */
  const onAiPriceInput = (ev: Event): void => {
    const target = ev.target as (Element & { value?: string }) | null;
    if (target === null || typeof target.hasAttribute !== 'function' || !target.hasAttribute(AI_AUTOMATION_PRICE_FIELD_ATTR)) return;
    const dish_id = target.getAttribute(AI_AUTOMATION_PRICE_FIELD_ATTR);
    const field = readAiAutomationPriceField(target.getAttribute(AI_AUTOMATION_PRICE_KEY_ATTR));
    if (dish_id === null || field === null || field.kind === 'recipe' || field.kind === 'section' || field.kind === 'setting'
      || field.kind === 'sample' || field.kind === 'email') return;
    onAiPriceField(dish_id, field, target.value ?? '', false);
  };

  // R21 filters — the status/origin selects (change event; the recipe
  // combobox has its own wiring).
  const onFilterChange = (ev: Event): void => {
    const target = ev.target as (Element & { value?: string }) | null;
    if (target === null || typeof target.hasAttribute !== 'function') return;
    if (target.hasAttribute(AUTOMATION_WORKFLOW_VERSION_ATTR)) {
      const page = workflowPage;
      const version = target.value;
      if (activeSection === 'workflows' && page !== null && page.workflow_id === detailId
        && typeof version === 'string' && (target as HTMLInputElement).checked
        && page.state.view?.branches.some(branch => branch.branch_id === version)) {
        workflowPage = { ...page, state: { ...page.state, selectedBranchId: version } };
        render();
      }
      return;
    }
    // D-410 part 5b, step 4 — the discount limit's box is read on Enter and as it is left (`onAiDiscountCommit`), never on
    // its `change`: not even to send the owner to a write under way, which would take them from where they went.
    if (target.hasAttribute(AI_AUTOMATION_DISCOUNT_LIMIT_ATTR)) return;
    // D-410 part 5e, step 1 — the price form's text is read as it is typed (`onAiPriceInput`), never on its `change`.
    const priceField = target.hasAttribute(AI_AUTOMATION_PRICE_FIELD_ATTR)
      ? readAiAutomationPriceField(target.getAttribute(AI_AUTOMATION_PRICE_KEY_ATTR)) : null;
    if (priceField !== null && priceField.kind !== 'recipe' && priceField.kind !== 'section' && priceField.kind !== 'setting'
      && priceField.kind !== 'sample' && priceField.kind !== 'email') return;
    if (target.hasAttribute('data-automation-schedule-kind')) {
      if (alarmForm?.hasDraft() || promptPanel?.hasDraft() || alarmForm?.pending() || promptPanel?.pending()) { render(); return; }
      const kind = target.value;
      scheduleCreateKind = kind === 'alarm' || kind === 'prompt' || kind === 'recipe' ? kind : null;
      pendingRecipeEntriesFocus = scheduleCreateKind === 'recipe' ? 'schedules' : null;
      if (scheduleCreateKind === 'recipe') loadRecipeEntries();
      render();
      if (scheduleCreateKind === 'alarm') { alarmForm?.open(); render(); }
      if (scheduleCreateKind === 'prompt') {
        recipeFilter = null; recipePicker?.setValue(null); chipFilter = null;
        promptPanel?.openCreate(); render();
        promptCreatePane()?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    // D-410 ruling 23, step 23e — what one workflow of a dish of its own follows: a dish's own field, never held by
    // another rule's change.
    if (target.hasAttribute(AUTOMATION_DISH_WORKFLOW_ATTR)) {
      const dish_id = target.getAttribute(AUTOMATION_DISH_WORKFLOW_ATTR);
      if (dish_id !== null) void saveDishWorkflowEntry(dish_id, target.value ?? '');
      return;
    }
    if (busy.size > 0) {
      focusPendingMutationOwner();
      return;
    }
    // D-410 slice 4a — where an AI automation's AI runs.
    if (target.hasAttribute(AI_AUTOMATION_MODEL_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_MODEL_ATTR);
      if (dish_id !== null) onAiAutomationModel(dish_id, target.value ?? '');
      return;
    }
    // D-410 part 5a — what it answers, and what a lead needs.
    if (target.hasAttribute(AI_AUTOMATION_PLAYBOOK_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_PLAYBOOK_ATTR);
      if (dish_id !== null) onAiAutomationPlaybook(dish_id, target.value ?? '');
      return;
    }
    // D-410 slice 12a, part 4 — whether it follows up the messages the owner watches and gives it.
    if (target.hasAttribute(AI_AUTOMATION_FOLLOWS_UP_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_FOLLOWS_UP_ATTR);
      if (dish_id !== null) onAiAutomationFollowsUp(dish_id, (target as { checked?: boolean }).checked === true);
      return;
    }
    // D-410 slice 12c, its fourth part — whether it takes on the owner's bills and renewals.
    if (target.hasAttribute(AI_AUTOMATION_HANDLES_ERRANDS_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_HANDLES_ERRANDS_ATTR);
      if (dish_id !== null) onAiAutomationHandlesErrands(dish_id, (target as { checked?: boolean }).checked === true);
      return;
    }
    // D-410 slice 12b, its fourth part — its invoice reminders: off, or on from a mailbox it reads.
    if (target.hasAttribute(AI_AUTOMATION_REMINDS_INVOICES_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_REMINDS_INVOICES_ATTR);
      if (dish_id !== null) onAiAutomationRemindsInvoices(dish_id, target.value ?? '');
      return;
    }
    if (target.hasAttribute(AI_AUTOMATION_LEAD_NEED_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_LEAD_NEED_ATTR);
      if (dish_id !== null) onAiAutomationLeadNeed(dish_id, target.value ?? '', (target as { checked?: boolean }).checked === true);
      return;
    }
    // D-410 part 5e, step 1 — the price form's lists: its recipe, the output that is the price, what each setting takes.
    if (priceField !== null) {
      const dish_id = target.getAttribute(AI_AUTOMATION_PRICE_FIELD_ATTR);
      if (dish_id !== null) onAiPriceField(dish_id, priceField, target.value ?? '', true);
      return;
    }
    if (target.hasAttribute(AI_AUTOMATION_HIRING_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_HIRING_ATTR);
      const tracker = target.value || undefined;
      if (dish_id !== null && (tracker === undefined || isHiringTracker(tracker))) {
        aiInterviewPick = null;
        changeAiAutomation(dish_id, { kind: 'hiring', tracker });
      }
      return;
    }
    for (const [attribute, choose] of [
      [AI_AUTOMATION_INTERVIEW_APP_ATTR, onAiAutomationBookingApp],
      [AI_AUTOMATION_INTERVIEW_TYPE_ATTR, onAiAutomationBookingType],
      [AI_AUTOMATION_INTERVIEW_NOTICE_ATTR, onAiAutomationBookingNotice],
    ] as const) {
      if (!target.hasAttribute(attribute)) continue;
      const dish_id = target.getAttribute(attribute);
      if (dish_id !== null) choose(dish_id, target.value ?? '', true);
      return;
    }
    // D-410 part 5c, step 4a — where a Booking automation books, and what it books there.
    if (target.hasAttribute(AI_AUTOMATION_BOOKING_APP_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_BOOKING_APP_ATTR);
      if (dish_id !== null) onAiAutomationBookingApp(dish_id, target.value ?? '');
      return;
    }
    if (target.hasAttribute(AI_AUTOMATION_BOOKING_TYPE_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_BOOKING_TYPE_ATTR);
      if (dish_id !== null) onAiAutomationBookingType(dish_id, target.value ?? '');
      return;
    }
    if (target.hasAttribute(AI_AUTOMATION_BOOKING_NOTICE_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_BOOKING_NOTICE_ATTR);
      if (dish_id !== null) onAiAutomationBookingNotice(dish_id, target.value ?? '');
      return;
    }
    // D-410 part 5b, step 4 — where its leads go, whether that CRM emails new leads, and the discount limit.
    if (target.hasAttribute(AI_AUTOMATION_LEAD_CRM_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_LEAD_CRM_ATTR);
      if (dish_id !== null) onAiAutomationLeadCrm(dish_id, target.value ?? '');
      return;
    }
    if (target.hasAttribute(AI_AUTOMATION_LEAD_EMAILS_ATTR)) {
      const dish_id = target.getAttribute(AI_AUTOMATION_LEAD_EMAILS_ATTR);
      // A radio's change is its own ticking; one let go says nothing.
      if (dish_id !== null && (target as { checked?: boolean }).checked !== false) onAiAutomationLeadEmails(dish_id, target.value ?? '');
      return;
    }
    if (target.hasAttribute(AUTOMATION_ROUTE_STATUS_FILTER_ATTR)) {
      if (activeSection === 'workflows') workflowStatusFilter = asWorkflowStatusFilter(target.value);
      else statusFilter = asStatusFilter(target.value);
      render();
      return;
    }
    if (target.hasAttribute(AUTOMATION_ROUTE_ORIGIN_FILTER_ATTR)) {
      const v = target.value ?? 'all';
      originFilter = v === 'user' || v === 'recipe' ? v : 'all';
      render();
    }
  };

  routeRoot.addEventListener('click', onClick);
  routeRoot.addEventListener('change', onFilterChange);
  routeRoot.addEventListener('input', onAiPriceInput);
  routeRoot.addEventListener('keydown', onSubnavKeyDown);
  routeRoot.addEventListener('keydown', onAiDiscountCommit);
  routeRoot.addEventListener('focusout', onAiDiscountCommit);
  routeRoot.addEventListener('toggle', onOverviewMenuToggle, true);
  // On the page's document: a press anywhere, the top bar's included, is one the owner makes.
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu']) doc.addEventListener?.(type, onPress, true);
  desktopMedia?.addEventListener?.('change', onDesktopMediaChange);
  view?.addEventListener?.('resize', onRouteResize);
  view?.addEventListener?.('blur', onPress);

  const unsubscribers: Array<() => void> = [];
  if (opts.subscribe !== undefined) {
    unsubscribers.push(
      opts.subscribe('schedule', () => {
        void aiCallsPanel?.panel.refresh();
        void loadAll();
      }),
      opts.subscribe('automation_rule_changed', () => {
        void loadAll();
      }),
      opts.subscribe('reactive_fire', () => {
        void loadAll();
      }),
    );
    // D-410 slice 4b — one of the open AI automation's cases changed: its log reads its newest page again. Only a page
    // that can show a log listens.
    if (opts.aiAutomationLogCaller !== undefined || opts.aiAutomationWhatItDoesCaller !== undefined
      || opts.aiAutomationLearnedCallers !== undefined || opts.aiAutomationRehearsalPresetsCaller !== undefined
      || opts.aiAutomationLimitsHistoryCaller !== undefined) {
      unsubscribers.push(opts.subscribe('ai_automation.case_changed', (event) => {
        if (aiLogPanel !== null && event.automation_id === aiLogPanel.dish_id) aiLogPanel.changed();
        // Its What it does counts what each preset would have done from the same log.
        if (aiWhatPanel !== null && event.automation_id === aiWhatPanel.panel.dish_id) aiWhatPanel.panel.changed();
        // D-410 slice 7, part 3 — an approval that taught a rule, or a Deny that ended one, settled one of its asks.
        if (aiLearnedPanel !== null && event.automation_id === aiLearnedPanel.automation_id) aiLearnedPanel.changed();
        // D-410 slice 9 — and what each preset would have done, counted from the same log; slice 10, part 4, and its
        // busiest hour and day.
        if (aiSettingsPanel !== null && event.automation_id === aiSettingsPanel.dish_id) aiSettingsPanel.changed();
      }));
    }
    if (opts.rehearsalCall !== undefined) {
      unsubscribers.push(opts.subscribe('execution', event => {
        if (aiCallsPanel && (event.op === 'complete' || event.op === 'error')
          && schedules.some(row => row.schedule_id === aiCallsPanel?.id && row.recipe_id === event.recipe_id)) {
          void aiCallsPanel.panel.refresh();
        }
      }));
    }
  }

  render();
  if (focusWorkflowOnLoad) restoreListScroll(opts.root, { top: 0, left: 0 });
  const initialLoad = loadAll();
  if (doneReturn) queueMicrotask(() => {
    if (disposed || routeInteractions > 0 || view?.location.hash !== doneReturn.listHash) return;
    focusListTarget(findDoneControl(doneReturn.focus) ?? doneHeading());
    restoreListScroll(opts.root, doneReturn.scroll);
  });
  function findComingUpLink(id: string, kind: 'prompt' | 'conversation' | 'recipe' = 'prompt'): HTMLElement | undefined {
    const attr = 'data-coming-up-' + kind;
    return Array.from(routeRoot.querySelectorAll?.<HTMLElement>(`[${attr}]`) ?? [])
      .find(el => el.getAttribute(attr) === id);
  }
  // Only the prompt list owns this return. Unrelated recipe/capability reads
  // may still be pending, and later overview paints preserve this control.
  if (promptReturn) void promptPanel?.whenLoaded().then(() => {
    if (disposed || routeInteractions > 0 || view?.location.hash !== promptReturn.returnHash) return;
    if (promptReturn.activeSection === 'coming-up') {
      const target = findComingUpLink(promptReturn.focusId);
      if (target) target.focus({ preventScroll: true });
      else {
        comingUpError = 'This scheduled prompt is no longer in Coming up. Review its current schedule in Overview.';
        render(); routeRoot.querySelector<HTMLElement>('[data-coming-up-prompt-error]')?.focus({ preventScroll: true });
      }
      opts.root.scrollTop = promptReturn.top;
      // Prompt focus can return before the loaded recipe rows give the agenda its full height.
      if (target && loading && opts.root.scrollTop !== promptReturn.top) {
        clampedAgendaTop = opts.root.scrollTop;
      }
    } else if (promptPanel?.focusSchedule(promptReturn.focusId)) opts.root.scrollTop = promptReturn.top;
  });
  if (opts.initialPromptDraft && promptPanel) {
    activeSection = 'schedules'; detailId = null;
    addPickerFor = opts.initialPromptDraft.original ? null : 'schedules'; scheduleCreateKind = opts.initialPromptDraft.original ? null : 'prompt'; render();
    if (!promptPanel.resumeDraft(opts.initialPromptDraft.id, opts.initialPromptDraft)) {
      addPickerFor = null; scheduleCreateKind = null;
      promptPanel.showRecoveryNotice('This recovery copy changed or is no longer available. Review the current drafts.'); render();
    }
  }
  const hasAutomationInFlightWork = (): boolean =>
    busy.size > 0
    || dishGroups?.pending() === true
    || expectedFiles?.busy() === true
    || goals?.hasInFlightWork() === true
    || promptPanel?.pending() === true || promptPanel?.hasDraft() === true
    || alarmForm?.pending() === true || alarmForm?.hasDraft() === true
    || mailboxSyncEditor?.pending() === true
    || closureCalendarsDialog?.pending() === true
    || timeEditor?.panel.pending() === true
    || scheduleSkipPanel?.panel.pending() === true
    || schedulePausePanel?.panel.pending() === true
    || aiCallsPanel?.panel.hasInFlightWork() === true
    || [...rehearsalPanels.values()].some(item => item.panel?.hasInFlightWork() || item.panel?.hasUnsavedChanges())
    || [...localWritePanels.values()].some(item => item.panel?.pending())
    || [...preapprovalPanels.values()].some(item => item.panel?.pending())
    || openModal?.hasInFlightWork() === true
    || preapprovalActivation?.hasInFlightWork() === true
    || autoRunConfigHandle?.hasInFlightWork() === true;

  return {
    getSchedules: () => schedules,
    getTriggers: () => triggers,
    getWatches: () => watches,
    getAutoRun: () => autoRun,
    getActiveSection: () => activeSection,
    getDetailId: () => detailId,
    getRecipeFilter: () => recipeFilter,
    getLoadErrors: () => errors,
    getMutationErrors: () => mutationErrors,
    refresh: () => loadAll(),
    whenLoaded: () => initialLoad,
    hasInFlightWork: hasAutomationInFlightWork,
    navigateDeepLink: navigateRuleWorkspace,
    navigateDeepLinkAfterLeave: (hash) => {
      const done = pendingDoneReview;
      const workflow = openingWorkflowFromList;
      pendingDoneReview = undefined;
      openingWorkflowFromList = undefined;
      const state = done?.destinationHash === hash ? { recuedAutomationDoneReview: done.key }
        : workflow?.destinationHash === hash ? { recuedAutomationWorkflowList: workflow.key } : undefined;
      if (view && state) {
        try {
          view.history.replaceState({ ...view.history.state, ...state }, '');
        } catch {
          // The workflow still opens with its standard return.
        }
      }
      return false;
    },
    inFlightWorkPrompt: () =>
      hasAutomationInFlightWork()
        ? 'Something is still happening here. Leave anyway?'
        : null,
    hasUnsavedChanges: () => (goals?.unsavedChangesPrompt() ?? null) !== null,
    unsavedChangesPrompt: () => goals?.unsavedChangesPrompt() ?? null,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      closeDishReview();
      attention?.dispose();
      privateChecks?.dispose();
      expectedFiles?.dispose();
      arrivalOffers?.dispose();
      goals?.dispose();
      dishGroups?.dispose();
      clearAgendaDayTimer();
      opts.root.removeEventListener('pointerdown', recordRouteInteraction, true);
      opts.root.removeEventListener('keydown', recordRouteInteraction, true);
      desktopMedia?.removeEventListener?.('change', onDesktopMediaChange);
      view?.removeEventListener?.('resize', onRouteResize);
      view?.removeEventListener?.('blur', onPress);
      promptPanel?.dispose();
      alarmForm?.dispose();
      mailboxSyncEditor?.close(); mailboxSyncEditor = null;
      closureCalendarsDialog?.close(); closureCalendarsDialog = null;
      timeEditor?.panel.dispose(); timeEditor = null;
      scheduleSkipPanel?.panel.dispose(); scheduleSkipPanel = null;
      schedulePausePanel?.panel.dispose(); schedulePausePanel = null;
      clearTimeout(schedulePauseTimer);
      tracePanel?.panel?.dispose(); tracePanel?.host.remove(); tracePanel = null;
      dealPausesPanel?.panel?.dispose(); dealPausesPanel?.host.remove(); dealPausesPanel = undefined;
      aiCallsPanel?.panel.dispose(); aiCallsPanel = null;
      aiLogPanel?.dispose(); aiLogPanel = null;
      aiWhatPanel?.panel.dispose(); aiWhatPanel = null;
      aiLearnedPanel?.dispose(); aiLearnedPanel = null;
      aiSettingsPanel?.dispose(); aiSettingsPanel = null;
      for (const item of rehearsalPanels.values()) { item.panel?.dispose(); item.host.remove(); }
      rehearsalPanels.clear();
      for (const item of localWritePanels.values()) { item.panel?.dispose(); item.host.remove(); }
      localWritePanels.clear();
      for (const item of preapprovalPanels.values()) { item.panel?.dispose(); item.host.remove(); }
      preapprovalPanels.clear();
      for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
      recipePicker?.destroy();
      recipePicker = null;
      addPicker?.destroy();
      addPicker = null;
      openModal?.destroy();
      openModal = null;
      closeAutoRunConfigModal();
      preapprovalActivation?.destroy();
      preapprovalActivation = null;
      routeRoot.removeEventListener('click', onClick);
      routeRoot.removeEventListener('change', onFilterChange);
      routeRoot.removeEventListener('input', onAiPriceInput);
      routeRoot.removeEventListener('keydown', onSubnavKeyDown);
      routeRoot.removeEventListener('keydown', onAiDiscountCommit);
      routeRoot.removeEventListener('focusout', onAiDiscountCommit);
      routeRoot.removeEventListener('toggle', onOverviewMenuToggle, true);
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu']) doc.removeEventListener?.(type, onPress, true);
      try {
        while (routeRoot.firstChild) routeRoot.removeChild(routeRoot.firstChild);
        opts.root.removeChild(routeRoot);
      } catch {
        // Test fakes may detach the host first.
      }
    },
  };
};
import { mountScheduledLocalWritesPanel } from './scheduled-local-writes-panel.js';
import { mountScheduleAiCallsPanel } from './schedule-ai-calls-panel.js';
import {
  createTriggerPreapprovalSupport,
  mountTriggerPreapprovalPanel,
  TRIGGER_PREAPPROVAL_PANEL_STYLES,
  type TriggerPreapprovalPanelMount,
  type TriggerPreapprovalSupport,
} from '../contracts/trigger-preapproval-panel.js';
import type { TriggerPreapprovalTrigger } from '@recued/contracts';
