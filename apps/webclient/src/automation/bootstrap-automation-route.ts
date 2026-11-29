import { mountPromptSchedulesPanel, promptScheduleChip, type PromptScheduleClient, type PromptSchedulesPanelState } from './prompt-schedules-panel.js';
import { mountAlarmScheduleForm } from './alarm-schedule-form.js';
import type { ReminderRecoveryStore } from '../reminders/reminder-draft-recovery.js';
import type { PromptDraftEntry, PromptRecoveryStore } from './prompt-draft-recovery.js';
import { promptScheduleHref, type PromptSelection } from './prompt-search.js';
import { promptSearchTimingText } from './prompt-search-timing.js';
import type { PromptSchedule } from '@recued/contracts';
import { mountAutomationRehearsalPanel } from './automation-rehearsal-panel.js';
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

import type {
  AutoRunStatusEntry,
  Dish,
  DishLastRun,
  DishRunRow,
  EventTrigger,
  MailFactTypeSpec,
  ServerRecipeListEntry,
  ServerSchedule,
  ServerMissedRunReport,
  MissedSchedulePolicy,
  WatchSourceStatusEntry,
  WatchStatusEntry,
  PreapprovalExecutionStatus,
  PreapprovalActivation,
  PreapprovalCapabilities,
} from '@recued/contracts';
import { mountOneOffReschedule, type OneOffRescheduleCaller } from './one-off-reschedule.js';
import { openPreapprovalActivation } from '../approvals/preapproval-activation.js';
import { preapprovalHref } from '../approvals/preapproval-route.js';
import {
  describeCron,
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
  dishStartsLine,
  dishStatus,
  eventTriggerInWords,
  intervalInWords,
  rowsOfDish,
  timerNextCheck,
  timerNextRun,
  timerRunsPhrase,
  timerWaitsForData,
  whatStartsIt,
  type ConfigEditorOverlayHandle,
  type ConnectionLineSlot,
  type MailboxVariableCallers,
  type BrowserVariableCallers,
  type MailTemplateVariableCallers,
  type MissedRunsAnswer,
} from '@recued/ui-shared';
import { wireRunModal } from '../shell/run-modal.js';
import { bindRecordRefSearchToRecipe } from '../record-ref-search.js';
import { serializeChatSessionAddress } from '../shell/route.js';
import {
  AUTOMATION_ACTION_ATTR as ACTION_ATTR,
  AUTOMATION_CHIP_ATTR,
  AUTOMATION_RULE_ID_ATTR as ROW_ID_ATTR,
  BY_RECIPE_STYLES,
  chipCounts,
  isAutomationChip,
  renderByRecipe,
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
import { serializeShellRoute } from '../shell/route.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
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
const RULE_WORKSPACES = {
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

/** R21 status filter — matches the row's derived ArmedState ('on' =
 *  armed, 'off' = paused, 'tripped' = auto-disabled). Pack filter is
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
  | 'auto-run' | 'triggers' | 'schedules'
  /** D-215 slice 3 — the cross-recipe dish aggregate. */
  | 'dishes';
/** D-319 §5.4 — the page's views, its nav. The four lists by kind are no
 *  longer tabs; they stay reachable by link (a rule's Details, older links). */
export const AUTOMATION_VIEW_TOKENS: readonly AutomationSectionToken[] = ['all', 'coming-up'];
export const AUTOMATION_SECTION_TOKENS: readonly AutomationSectionToken[] = [
  'all',
  'coming-up',
  'auto-run',
  'triggers',
  'schedules',
  'dishes',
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

export type SchedulesListCaller = () => Promise<{ schedules: ServerSchedule[] }>;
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
  workspacePosition?: AutomationWorkspacePosition;
}

interface AutomationWorkspacePosition {
  readonly page: ListScrollPosition;
  readonly rows: ListScrollPosition | undefined;
}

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
  rehearsalCall?: Conn<ServerRpcRegistry>;
  beginRehearsalWork?(): () => void;
  document?: Document;
  schedulesListCaller?: SchedulesListCaller;
  schedulesUpdateCaller?: SchedulesUpdateCaller;
  schedulesRescheduleCaller?: OneOffRescheduleCaller;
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
  /** D-215 slice 4 — absent ⇒ the dish rows stay read-only. */
  dishesUpdateCaller?: DishesUpdateCaller;
  dishesDeleteCaller?: DishesDeleteCaller;
  /** D-215 slice 4b — `dishes.create`, for a STANDALONE (scheduleless) dish. */
  dishesCreateCaller?: DishesCreateCaller;
  /** D-215 slice 5 — absent ⇒ a dish detail shows no history block. */
  dishesHistoryCaller?: DishesHistoryCaller;
  /** `schedules.create` — the modal's Add-schedule. */
  schedulesCreateCaller?: RunModal.RunModalSchedulesCreateCaller;
  /** `triggers.create` — the modal's Add-trigger. */
  triggersCreateCaller?: RunModal.RunModalTriggersCreateCaller;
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
export type DishesListCaller = () => Promise<{
  dishes: Dish[];
  last_runs?: Record<string, DishLastRun>;
}>;

/** D-215 slice 4 — dish mutations. Both optional: a host without them
 *  renders the section read-only (slice 3's shape) rather than dead
 *  buttons. */
export type DishesUpdateCaller = (args: {
  dish_id: string;
  name?: string;
  enabled?: boolean;
  config_overlay?: Record<string, unknown>;
}) => Promise<{ dish: Dish }>;
export type DishesDeleteCaller = (args: {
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
  navigateDeepLink(hash: string): boolean;
  dispose(): void;
}

const AUTOMATION_ROUTE_STYLES = `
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
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-recued-one-off-reschedule] label {
  display: grid;
  gap: 8px;
  max-width: 28rem;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [data-recued-one-off-reschedule] input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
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
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 16px 10px;
  margin-bottom: 28px;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-toolbar .automation-chips { margin: 0; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-toolbar .automation-section-actions,
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-adds { display: contents; }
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
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-group-heading { margin: 0 0 14px; font-size: 17px; font-weight: 650; letter-spacing: -.02em; }
[${AUTOMATION_ROUTE_HOST_ATTR}] .automation-header-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: end;
  gap: 8px;
  grid-area: 1 / 3;
}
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
  --automation-pane-height: clamp(16rem, calc(100dvh - var(--wc-header-height, 64px) - var(--wc-connection-banner-h, 0px) - 9rem), 48rem);
}
[${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto auto minmax(0, 1fr);
  align-items: stretch;
  max-block-size: var(--automation-pane-height);
}
[${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] > .automation-list { max-height: none; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTO_RUN_WORKSPACE_ATTR}] > [${AUTOMATION_ROUTE_SECTION_ATTR}] > div.automation-filter {
  display: grid;
  align-items: stretch;
  grid-template-columns: minmax(0, 1fr) minmax(0, 8rem);
  gap: 4px 10px;
  margin: 0;
}
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTO_RUN_WORKSPACE_ATTR}] .automation-filter > .ref-picker {
  grid-area: 2 / 1;
  min-width: 0;
}
[${AUTO_RUN_WORKSPACE_ATTR}] .automation-filter > .automation-filter-label { grid-area: 1 / 1; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTO_RUN_WORKSPACE_ATTR}] .automation-filter-field {
  display: contents;
}
[${AUTO_RUN_WORKSPACE_ATTR}] .automation-filter-field > .automation-filter-label { grid-area: 1 / 2; }
[${AUTOMATION_ROUTE_HOST_ATTR}] [${AUTO_RUN_WORKSPACE_ATTR}] .automation-filter-field > .automation-filter-select {
  grid-area: 2 / 2;
  inline-size: 100%;
  min-width: 0;
  font: inherit;
  border-radius: var(--wc-radius, 9px);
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
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-toolbar { grid-template-columns: repeat(2,minmax(0,1fr)); }
  [${AUTOMATION_ROUTE_HOST_ATTR}] .automation-list-toolbar .automation-chips { grid-column: 1/-1; }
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
const scheduleCadence = (schedule: ServerSchedule): string =>
  schedule.mode === 'one_shot'
    ? `Once — ${e(formatDateTime(schedule.run_at))}`
    : `${e(describeCron(schedule.cron_expression))} <code>${e(schedule.cron_expression)}</code>`;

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
  'auto-run': 'Auto-run',
  triggers: 'Triggers',
  schedules: 'Schedules',
  dishes: 'Dishes',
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
  armed: ArmedState;
  stateLabel: string;
  detail: string;
  meta: string[];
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
  busy: boolean;
  busyVerb: string | undefined;
  confirmingDelete: boolean;
  /** D-261 — the armed approval on this rule, if any. Present ⇒ the next run
   *  needs no answer from the owner. Absent ⇒ the rule asks as it always did. */
  preapproval?: { execution_status: PreapprovalExecutionStatus } | undefined;
}): string => {
  const metaSpans = args.meta.map((m) => `<span>${e(m)}</span>`).join('');
  const title = args.titleHref
    ? `<a href="${e(args.titleHref)}">${e(args.title)}</a>`
    : e(args.title);
  const busyAttrs = (verb: string): string =>
    args.busy
      ? ` aria-disabled="true"${args.busyVerb === verb ? ' aria-busy="true"' : ''}`
      : '';
  const actionName = (label: string): string =>
    e(`${label} ${args.title} (${args.rule_id})`);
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
  return `
    <li ${AUTOMATION_ROUTE_ROW_ATTR}="${e(`${args.section}:${args.rule_id}`)}" data-armed="${args.armed}">
      <div>
        <p class="automation-row-title">${title}</p>
        <div class="automation-row-detail">${args.detail}</div>
        <div class="automation-row-meta">
          <span ${AUTOMATION_ROUTE_STATE_ATTR} data-armed="${args.armed}">${e(args.stateLabel)}</span>
          ${args.preapproval ? preapprovalBadge(args.preapproval.execution_status) : ''}
          ${metaSpans}
        </div>
        ${args.error ? `<div class="automation-row-meta"><span class="automation-row-error">${e(args.error)}</span></div>` : ''}
        ${args.extra ?? ''}
      </div>
      <div class="automation-row-actions">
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
          : ''}
        ${args.canDetail
          ? `<button type="button" class="automation-button"
              aria-label="${actionName('Details')}"
              ${ACTION_ATTR}="detail:${e(args.section)}"
              ${ROW_ID_ATTR}="${e(args.rule_id)}">Details</button>`
          : ''}
      </div>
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
  } else if (args.loading && args.rows.length === 0) {
    body = `<p ${AUTOMATION_ROUTE_EMPTY_ATTR}="${args.section}">Loading...</p>`;
  } else if (args.rows.length === 0) {
    body = `<p ${AUTOMATION_ROUTE_EMPTY_ATTR}="${args.section}">${e(args.emptyText)}</p>`;
  } else {
    body = `<ul class="automation-list" role="list">${args.rows.join('')}</ul>`;
  }
  const mutationLine = args.mutationError !== undefined
    ? `<p ${AUTOMATION_ROUTE_ERROR_ATTR}="${args.section}:mutation" role="alert">${e(args.mutationError)}</p>`
    : '';
  return `
    <section ${AUTOMATION_ROUTE_SECTION_ATTR}="${args.section}">
      <h2 class="automation-section-title"${args.hint === undefined ? ' tabindex="-1"' : ''}>${e(args.title)}</h2>
      ${args.hint === undefined ? '' : `<p class="automation-section-hint">${e(args.hint)}</p>`}
      ${args.actions ?? ''}
      ${args.filters ?? ''}
      ${mutationLine}
      ${body}
    </section>
  `;
};

const targetWithAction = (ev: Event): HTMLElement | null => {
  const target = ev.target as (Element & {
    closest?: (selector: string) => Element | null;
  }) | null;
  return target?.closest?.(`[${ACTION_ATTR}]`) as HTMLElement | null;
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
  const historyOwner = automationHistoryOwner(opts.schedulesListCaller ?? opts.root);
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
      TRIGGER_PREAPPROVAL_PANEL_STYLES,
    ].join('\n');
    doc.head.appendChild(style);
  }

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
    if (ownsFocus) routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_ROUTE_ADD_ATTR}="schedules"]`)?.focus();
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
    ...(opts.initialPromptId ? { selection: { id: opts.initialPromptId, ...(opts.initialPromptSelection?.id === opts.initialPromptId ? { identity: opts.initialPromptSelection.identity } : {}) } } : {}),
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
  // D-266 — the missed-run card. Null until read (or when the host has
  // not wired the caller); the report itself is recomputed server-side,
  // so this is a cache of a read and never a source of truth.
  let missedRuns: ServerMissedRunReport | null = null;
  let missedRunsBusy = false;
  let missedRunsError: string | null = null;
  let triggers: ReadonlyArray<EventTrigger> = [];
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
  let dishes: ReadonlyArray<Dish> = [];
  let dishLastRuns: Readonly<Record<string, DishLastRun>> = {};
  /** D-319 §5.4 — the one list's filter (On / Off / Needs you / Failing), or
   *  none; the recipes being switched on; and the section a rule's Details
   *  were opened from, which Back returns to. */
  let chipFilter: AutomationChip | null = promptReturn
    ? promptReturn.chipFilter
    : ruleReturn?.chipFilter ?? null;
  let switchOnBusy = new Set<string>();
  let detailReturnSection: AutomationSectionToken | null =
    opts.initialDetailId ? ruleReturn?.section ?? null : null;
  /** False until a `dishes.list` caller has actually answered — an absent
   *  caller must not render as "no dishes yet". */
  let dishesWired = false;
  /** D-215 slice 4b — the dish row currently showing its rename input, or
   *  null. Kept as state (not DOM) because the section repaints wholesale
   *  on every broadcast; an in-DOM-only edit box would vanish mid-type. */
  let renamingDishId: string | null = null;
  /** D-215 slice 5 — the open dish detail's history and read lifecycle.
   *  Every result is keyed both by dish and request identity: closing and
   *  reopening the SAME dish must not let an older request win. */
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
  // A detail opened from a desktop workspace owns that list's history entry.
  // Direct links and details opened from Overview keep the full rule page.
  let workspaceVisit = detailId !== null && ruleReturn?.workspacePosition ? ruleReturn : undefined;
  let workspaceCanGoBack = workspaceVisit !== undefined;
  let workspaceCloseRequested = false;
  let initialWorkspacePosition = workspaceVisit?.workspacePosition;
  const openTriggerMatches = new Set<string>();
  const workspaceSection = (): RuleWorkspaceSection | null => {
    if (opts.initialPromptId || opts.initialPromptDraft) return null;
    return activeSection === 'auto-run' || activeSection === 'triggers' || activeSection === 'schedules'
      ? activeSection : null;
  };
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
      if (!disposed && activeSection === 'coming-up' && desktopMedia?.matches === true) render();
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
  let recipeFilter: string | null = ruleReturn
    ? ruleReturn.recipeFilter
    : opts.initialRecipeFilter || null;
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
  const triggerMutationErrors = new Map<string, string>();
  const scheduleMutationErrors = new Map<string, string>();
  let loading = false;
  // An explicit load Retry owns focus through the busy repaint. Success
  // advances to the selected section tab; failure returns to Retry. Moving
  // elsewhere while the read is in flight cancels that ownership.
  let pendingRetryFocus: AutomationSectionToken | null = null;
  const rehearsalPanels = new Map<string, { host: HTMLDetailsElement; panel: ReturnType<typeof mountAutomationRehearsalPanel> | null }>();
  const localWritePanels = new Map<string, { host: HTMLDetailsElement; panel: ReturnType<typeof mountScheduledLocalWritesPanel> | null }>();
  // D-341 slice B2b — what a schedule or an event trigger may make its recipe do without asking.
  const preapprovalPanels = new Map<string, { host: HTMLDetailsElement; panel: TriggerPreapprovalPanelMount | null }>();
  // Hidden on a server from before pre-approvals, asked once for the route.
  let preapprovalSupport: TriggerPreapprovalSupport | null = null;
  let oneOffEditor: { id: string; host: HTMLElement; panel: ReturnType<typeof mountOneOffReschedule> } | null = null;
  let disposed = false;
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
      recipeEntries !== null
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
      // Repaint an open Add disclosure, the Dishes section whose Config
      // affordances depend on recipe variable definitions, the one list
      // (what starts each dish; the recipes nobody switched on), and every
      // view showing a timer: its real time and next run are read from its
      // recipe's window (2026-10-05).
      if (
        addPickerFor !== null
        || activeSection === 'dishes'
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
  ): void => {
    openModal?.destroy();
    scheduleCreateKind = null;
    pendingModalReturnFocus = null;
    const returnSection = tab === 'schedule' ? 'schedules' : 'triggers';
    const handle = wireRunModal({
      recipe: entry,
      document: doc,
      initialTab: tab,
      // D-319 §5.4 — its Run tab runs (it said running was unavailable).
      ...(opts.recipeExecuteCaller !== undefined ? { execute: opts.recipeExecuteCaller } : {}),
      ...(opts.mailboxCallers !== undefined ? { mailboxes: opts.mailboxCallers } : {}),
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
        pendingModalReturnFocus = returnSection;
        // The modal mutates rules — re-list so the section reflects them.
        void loadAll();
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
    const selfStopped = !s.enabled && (s.consecutive_failures ?? 0) > 0;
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
  }

  // D-319 §5.4 — filtered by the state the row SHOWS. It tested `enabled`
  // before working out Waiting / Tripped, so "Waiting on you" matched no row.
  const scheduleRows = (): string[] =>
    scheduleItems().filter((item) => matchesStatus(item.armed)).map((item) => item.html);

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
      // D-266 — `next_run_at` is the EXPECTED slot (the server sets it at
      // every fire and touches it nowhere else), so a slot in the past is
      // exactly how late this occurrence is. Nothing is computed from an
      // interval: there is no honest single one for a weekday or
      // alternating cron.
      const lateBy = scheduleLatenessMs(s.next_run_at, opts.now?.() ?? Date.now(), s.enabled);
      return { recipe_id: s.recipe_id, dish_id: s.dish_id ?? null, armed, html: renderRow({
        section: 'schedule',
        rule_id: s.schedule_id,
        title: nameFor(s.recipe_id),
        titleHref: recipeHref(s.recipe_id),
        armed,
        stateLabel: label,
        detail: `<span>${scheduleCadence(s)}</span>`,
        meta: [
          // When a run is overdue, "next <future date>" is the one thing
          // the row must NOT say — it reads as healthy. Say what was due
          // and how late it is instead.
          lateBy === null
            ? `next ${s.enabled ? formatDateTime(s.next_run_at) : '—'}`
            : `due ${formatDateTime(s.next_run_at)} · ${formatLateness(lateBy)}`,
          `last ${formatDateTime(s.last_run_at)}${s.last_status ? ` (${s.last_status})` : ''}`,
        ],
        error: s.last_error,
        toggleTo: !s.enabled,
        toggleLabel: s.enabled ? 'Pause' : 'Resume',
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

  const dishRowExtra = (
    d: Dish,
    ctx: {
      canConfigure: boolean;
      canRename: boolean;
      renaming: boolean;
    },
  ): string => {
    const title = dishTitle(d);
    const actionName = (label: string): string =>
      e(`${label} ${title} (${d.dish_id})`);
    if (ctx.renaming) {
      return `<div class="automation-row-actions">
        <input type="text" class="automation-input"
          ${DISH_RENAME_INPUT_ATTR}="${e(d.dish_id)}"
          value="${e(d.name)}" aria-label="${actionName('Rename')}" />
        <button type="button" class="automation-button"
          aria-label="${actionName('Save name for')}"
          ${ACTION_ATTR}="rename-save:dish" ${ROW_ID_ATTR}="${e(d.dish_id)}">Save name</button>
        <button type="button" class="automation-button"
          aria-label="${actionName('Cancel renaming')}"
          ${ACTION_ATTR}="rename-cancel:dish" ${ROW_ID_ATTR}="${e(d.dish_id)}">Cancel</button>
      </div>`;
    }
    const renaming = busyVerbFor('dish', d.dish_id) === 'rename';
    const renameLabel = renaming ? 'Renaming…' : 'Rename';
    const parts = [
      ctx.canConfigure
        ? `<button type="button" class="automation-button"
             aria-label="${actionName('Config')}"
             ${ACTION_ATTR}="configure:dish" ${ROW_ID_ATTR}="${e(d.dish_id)}"${mutationBusyAttrs('dish', d.dish_id, 'configure')}>Config</button>`
        : '',
      ctx.canRename
        ? `<button type="button" class="automation-button"
             aria-label="${actionName(renameLabel)}"
             ${ACTION_ATTR}="rename:dish" ${ROW_ID_ATTR}="${e(d.dish_id)}"${mutationBusyAttrs('dish', d.dish_id, 'rename')}>${renameLabel}</button>`
        : '',
    ].filter((x) => x !== '');
    return parts.length === 0
      ? ''
      : `<div class="automation-row-actions">${parts.join('')}</div>`;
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

  const dishRows = (): string[] =>
    dishes
      .filter(
        (d) =>
          matchesFilter(d.recipe_id) && matchesStatus(d.enabled ? 'on' : 'off'),
      )
      .map((d) => {
        const origin = dishOrigin(d);
        const last = dishLastRuns[d.dish_id];
        const overlayKeys = Object.keys(d.config_overlay).length;
        // A row is actionable only when the rpcs it would need are wired.
        const actionable = opts.dishesUpdateCaller !== undefined;
        const canConfigure =
          actionable
          && (recipeEntries ?? []).some(
            (r) => r.recipe_id === d.recipe_id
              && Object.keys(r.recipe.variables ?? {}).length > 0,
          );
        const canRename = opts.dishesUpdateCaller !== undefined;
        const canRemove = opts.dishesDeleteCaller !== undefined;
        return renderRow({
          section: 'dish',
          rule_id: d.dish_id,
          title: dishTitle(d),
          titleHref: recipeHref(d.recipe_id),
          armed: d.enabled ? 'on' : 'off',
          stateLabel: d.enabled ? 'On' : 'Paused',
          detail: `<span data-dish-origin="${e(origin.badge)}">${e(origin.label)}</span>`,
          meta: [
            // Absent from the map = never run. Deliberately NOT "unknown":
            // the map omits a dish that has no runs, so this is a fact.
            last === undefined
              ? 'never run'
              : `last ${formatDateTime(last.started_at)} (${last.commit_status})`,
            overlayKeys === 0 ? 'recipe defaults' : `${overlayKeys} config value(s)`,
          ],
          ...(actionable
            ? { toggleTo: !d.enabled, toggleLabel: d.enabled ? 'Pause' : 'Resume' }
            : {}),
          canDelete: canRemove,
          canDetail: true,
          extra: dishRowExtra(d, {
            canConfigure, canRename,
            renaming: renamingDishId === d.dish_id,
          }),
          busy: busy.has(d.dish_id),
          busyVerb: busyVerbFor('dish', d.dish_id),
          confirmingDelete: confirmingDeleteFor('dish', d.dish_id),
        });
      });

  /** The Triggers section's row predicate — shared with the residual
   *  claimed-set so a FILTERED-OUT trigger row can never claim its watch
   *  (codex R21 MEDIUM: a paused trigger claiming a tripped poll loop
   *  made the loop invisible under Status = Tripped). */
  const triggerVisible = (t: EventTrigger): boolean =>
    matchesFilter(t.recipe_id)
    && matchesStatus(t.enabled ? 'on' : t.last_error ? 'tripped' : 'off')
    && (originFilter === 'all' || t.origin === originFilter);

  const triggerRows = (): string[] =>
    triggers.filter(triggerVisible).map((t) => triggerItem(t).html);

  const triggerItems = (): RuleItem[] =>
    triggers.filter((t) => matchesFilter(t.recipe_id)).map(triggerItem);

  const triggerState = (trigger: EventTrigger) => trigger.enabled ? 'on' : trigger.last_error ? 'tripped' : 'off';
  const triggerStateLabel = (trigger: EventTrigger) => trigger.enabled ? 'On' : trigger.last_error ? 'Auto-disabled' : 'Paused';
  const triggerStart = (trigger: EventTrigger) => RunModal.describeMailFactTrigger(trigger, mailFactTemplates, mailFactTypes);

  const triggerItem = (t: EventTrigger): RuleItem => {
      const armed = triggerState(t);
      const fromRecipe = t.origin === 'recipe';
      // D-315 — a trigger on facts read from mail says what it watches in
      // words: its kind, values, "only when" and template.
      const fact = triggerStart(t);
      return { recipe_id: t.recipe_id, dish_id: t.dish_id ?? null, armed, html: renderRow({
        section: 'event_trigger',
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
          `last fired ${formatDateTime(t.last_fired_at)}`,
          // G6 — declarative rows are reconciler-managed: badge the
          // provenance and (below) hide Remove, since the reconciler
          // would re-create a deleted row; Pause is the gesture that
          // sticks.
          ...(fromRecipe ? ['from recipe'] : []),
          // Authoring sugar — surface the compiled changed-fields gate so
          // governance reads WHAT narrows a row, not just its pattern.
          ...(fact === null && t.fields && t.fields.length > 0 ? [`when ${t.fields.join(' / ')} changes`] : []),
        ],
        error: t.last_error,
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
            ? `Tripped (${w.consecutive_failures} failures)`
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
  const residualWatchRows = (): string[] => {
    const claimed = new Set<string>();
    for (const t of triggers) {
      // Only a trigger row that actually RENDERS claims its watches —
      // a filtered-out row's watch falls through to the residual group
      // (where the status filter applies to the WATCH's own state).
      if (!triggerVisible(t)) continue;
      for (const w of watchesForTrigger(t)) claimed.add(w.watch_key);
    }
    return watches
      .filter(
        (w) =>
          !claimed.has(w.watch_key)
          && (recipeFilter === null
            || w.subscriber_recipe_ids.includes(recipeFilter))
          && matchesStatus(watchDisplay(w).armed),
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

  const autoRunRows = (): string[] =>
    autoRunItems().filter((item) => matchesStatus(item.armed)).map((item) => item.html);

  /** A timer's recipe and the settings its dish runs with: what its window
   *  is read from. */
  const timerSubject = (a: AutoRunStatusEntry): {
    readonly recipe: ServerRecipeListEntry['recipe'] | undefined;
    readonly overlay: Readonly<Record<string, unknown>> | undefined;
  } => ({
    recipe: (recipeEntries ?? []).find((entry) => entry.recipe_id === a.recipe_id)?.recipe,
    overlay: a.dish_id ? dishes.find((dish) => dish.dish_id === a.dish_id)?.config_overlay : undefined,
  });

  /** When a timer really runs, without the verb: "every 10 minutes from 8:00
   *  to 9:00 AM on weekdays", "when an email labelled “urgent” arrives,
   *  checking every minute". Its gates decide, not its interval; `null` for a
   *  timer with none (its interval says it). */
  const timerCadence = (a: AutoRunStatusEntry): string | null => {
    const { recipe, overlay } = timerSubject(a);
    if (recipe === undefined || (recipe.trigger_steps ?? []).length === 0) return null;
    return timerRunsPhrase(recipe, a.interval_ms, overlay).replace(/^runs /, '');
  };

  /** A timer's next real run: its first check inside its window; `null` when it
   *  waits for data (no time is its next run). */
  const timerNext = (a: AutoRunStatusEntry): number | null => {
    const { recipe, overlay } = timerSubject(a);
    return timerNextRun(a, recipe, overlay, opts.serverTimeZone?.());
  };

  /** The timer's next line: its next run, or for one that waits for data, its
   *  next check (which runs it only if there is something to run on). */
  const timerNextTiming = (a: AutoRunStatusEntry): { waitsForData: boolean; at: number | null } => {
    const { recipe, overlay } = timerSubject(a);
    return {
      waitsForData: recipe !== undefined && timerWaitsForData(recipe, overlay),
      at: timerNextCheck(a, recipe, overlay, opts.serverTimeZone?.()),
    };
  };

  const timerNextMeta = (a: AutoRunStatusEntry): string => {
    const { waitsForData, at } = timerNextTiming(a);
    return `${waitsForData ? 'next check' : 'next'} ${formatDateTime(at)}`;
  };

  const autoRunState = (a: AutoRunStatusEntry): { armed: ArmedState; label: string; toggleLabel: string } => {
    if (!a.enabled) return { armed: 'off', label: 'Paused', toggleLabel: 'Resume' };
    if (a.auto_disabled) return { armed: 'tripped', label: `Tripped (${a.consecutive_failures} failures)`, toggleLabel: 'Re-arm' };
    return { armed: 'on', label: 'On', toggleLabel: 'Pause' };
  };

  const autoRunTitle = (a: AutoRunStatusEntry): string => {
    const recipe = a.recipe_name ?? a.recipe_id;
    return a.dish_name ? `${recipe} — ${a.dish_name}` : recipe;
  };

  const autoRunCadence = (a: AutoRunStatusEntry): string =>
    `${timerCadence(a) ?? `every ${formatInterval(a.interval_ms)}`}${a.dynamic ? ' (dynamic)' : ''}`;

  const autoRunItems = (): RuleItem[] =>
    autoRun
      .filter((a) => matchesFilter(a.recipe_id))
      .map((a): RuleItem => {
        const { armed, label, toggleLabel } = autoRunState(a);
        const id = autoRunId(a);
        return { recipe_id: a.recipe_id, dish_id: a.dish_id ?? null, armed, html: renderRow({
          section: 'auto_run',
          rule_id: id,
          title: autoRunTitle(a),
          titleHref: recipeHref(a.recipe_id),
          armed,
          stateLabel: label,
          detail: `<span>${e(autoRunCadence(a))}</span>`,
          meta: [
            armed === 'on' ? timerNextMeta(a) : 'next —',
            `last ${formatDateTime(a.last_finished_at)}`,
          ],
          error: a.last_failure_reason,
          toggleTo: armed !== 'on',
          toggleLabel,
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
        return {
          dish,
          name: dishLineName(dish, mine.length),
          status: dishStatus(dish, rows, dishLastRuns[dish.dish_id]),
          needsYou: dishRows.some((item) => item.armed === 'waiting'),
          startsLine: dishStartsLine(recipe ?? {}, rows.schedules, dish.config_overlay),
          lastRun: lastRunText(dish.dish_id),
          rows: dishRows.map((item) => item.html),
          busy: busy.has(dish.dish_id),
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
        strayRows: strays.map((item) => ({ html: item.html,
          chip: item.armed === 'waiting' ? 'needs-you' : item.armed === 'tripped' ? 'failing' : item.armed })),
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
  const comingUpEntries = (): ComingUpEntry[] => {
    const dishById = new Map(dishes.map((dish) => [dish.dish_id, dish]));
    const dishOf = (dish_id: string | undefined): string | null => {
      if (dish_id === undefined) return null;
      const dish = dishById.get(dish_id);
      if (dish === undefined) return null;
      const count = dishes.filter((other) => other.recipe_id === dish.recipe_id).length;
      return dishLineName(dish, count);
    };
    const dishOn = (dish_id: string | undefined): boolean =>
      dish_id === undefined || dishById.get(dish_id)?.enabled !== false;
    const out: ComingUpEntry[] = [];
    for (const s of schedules) {
      if (!matchesFilter(s.recipe_id) || !s.enabled || s.next_run_at === null || !dishOn(s.dish_id)) continue;
      out.push({
        id: `schedule:${s.schedule_id}`,
        at: s.next_run_at,
        recipe_name: nameFor(s.recipe_id),
        href: recipeHref(s.recipe_id),
        dish_name: dishOf(s.dish_id),
        what: s.mode === 'one_shot' ? 'Once' : describeCron(s.cron_expression),
      });
    }
    for (const a of autoRun) {
      if (!matchesFilter(a.recipe_id) || (a.dish_id ?? null) === null || !a.enabled || a.auto_disabled
        || a.next_run_at === null || !dishOn(a.dish_id ?? undefined)) continue;
      // Its next RUN, not its next check: a window that has not opened yet
      // runs nothing at the next check.
      const at = timerNext(a);
      if (at === null) continue;
      const cadence = timerCadence(a) ?? `every ${intervalInWords(a.interval_ms)}`;
      out.push({
        id: `timer:${autoRunId(a)}`,
        at,
        recipe_name: nameFor(a.recipe_id),
        href: recipeHref(a.recipe_id),
        dish_name: dishOf(a.dish_id ?? undefined),
        what: `${cadence.charAt(0).toUpperCase()}${cadence.slice(1)}`,
      });
    }
    for (const prompt of overviewPrompts()) {
      if (!prompt.enabled || prompt.next_run_at === null) continue;
      out.push({ id: prompt.schedule_id, at: prompt.next_run_at, recipe_name: prompt.title,
        href: promptScheduleHref(prompt.schedule_id), dish_name: null,
        conversationHref: serializeChatSessionAddress({ sessionId: prompt.session_id }),
        what: `Prompt · ${promptSearchTimingText(prompt)}` });
    }
    return out;
  };

  // Prompts belong to conversations, so selecting one Recipe narrows them out.
  const overviewPrompts = () => recipeFilter === null ? promptState.rows : [];
  const promptCountsKnown = () => !promptPanel || recipeFilter !== null || promptState.loaded;
  const promptViewFilter = (): AutomationChip | null => activeSection === 'all' ? chipFilter
    : activeSection === 'schedules' ? ({ all: null, on: 'on', off: 'off', tripped: 'failing', waiting: 'needs-you' } as const)[statusFilter] : null;
  const shownPrompts = () => overviewPrompts().filter(row => promptViewFilter() === null || promptScheduleChip(row) === promptViewFilter());
  const overviewCounts = (groups: readonly ByRecipeGroup[]) => {
    const counts = chipCounts(groups);
    for (const row of overviewPrompts()) counts[promptScheduleChip(row)]++;
    return counts;
  };

  // Recipe-filter combobox — names the recipe the view is narrowed to
  // and lets the user change or clear it (× → the full cross-pack view).
  // The deep-link seeds it; the picker mutates `recipeFilter` in-memory.
  const filterBar = (): string => `
    <div class="automation-filter"${busy.size > 0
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
          <option value="all"${statusFilter === 'all' ? ' selected' : ''}>All</option>
          <option value="on"${statusFilter === 'on' ? ' selected' : ''}>Armed</option>
          <option value="off"${statusFilter === 'off' ? ' selected' : ''}>Paused</option>
          <option value="tripped"${statusFilter === 'tripped' ? ' selected' : ''}>Tripped</option>
          <option value="waiting"${statusFilter === 'waiting' ? ' selected' : ''}>Waiting on you</option>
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
  const sectionCount = (token: AutomationSectionToken): number => {
    switch (token) {
      case 'all':
        return byRecipeGroups().reduce((sum, group) =>
          sum + group.lines.length + group.strayRows.length + (group.notSwitchedOn ? 1 : 0), 0) + overviewPrompts().length;
      case 'coming-up':
        return comingUpEntries().length;
      case 'auto-run':
        return autoRun.filter((a) => matchesFilter(a.recipe_id)).length;
      case 'triggers':
        return triggers.filter((t) => matchesFilter(t.recipe_id)).length;
      case 'schedules':
        return schedules.filter((s) => matchesFilter(s.recipe_id)).length + overviewPrompts().length;
      case 'dishes':
        return dishes.filter((d) => matchesFilter(d.recipe_id)).length;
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
      case 'auto-run': return 'auto_run';
      case 'triggers': return 'event_trigger';
      case 'schedules': return 'schedule';
      case 'dishes': return 'dish';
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

  const subNav = (): string => `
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
          ${e(SECTION_LABEL[token])}${loading || !promptCountsKnown() ? '' : ` <span class="automation-subnav-count">${sectionCount(token)}</span>`}
        </button>`).join('')}
    </nav>
  `;

  /** The R21 per-section Add affordance (create path): a disclosure
   *  button + (open) the recipe ref-picker. Only for sections with a
   *  wired create caller; auto-run has no create (a recipe DECLARES
   *  auto_run — arming is the row toggle). */
  const sectionActions = (
    section: AutomationCreateSectionToken,
  ): string => {
    const addAvailable = canCreate(section);
    const open = addPickerFor === section;
    const showCreateSurface = open && (section !== 'schedules' || !showDesktopPromptCreate());
    const chooseKind = section === 'schedules' && opts.rehearsalCall !== undefined;
    const showRecipePicker = showCreateSurface && (!chooseKind || scheduleCreateKind === 'recipe');
    const creationDraft = scheduleCreateKind === 'alarm' ? alarmForm?.hasDraft()
      : scheduleCreateKind === 'prompt' ? promptPanel?.hasDraft() : false;
    // Dishes consumes the same inventory for Config buttons even when this
    // host has no create caller. Surface a failed background read there so
    // configuration does not silently disappear with no recovery path.
    const showClosedDishesFailure =
      section === 'dishes'
      && recipeEntriesError !== null
      && opts.recipeEntriesCaller !== undefined;
    if (!addAvailable && !showClosedDishesFailure) return '';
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
        ${addAvailable
          ? `<button type="button" class="automation-button${section === 'schedules' ? ' automation-button--primary' : ''}"
              ${AUTOMATION_ROUTE_ADD_ATTR}="${section}"
              ${creationDraft ? 'disabled' : ''}
              aria-expanded="${open ? 'true' : 'false'}">
              ${section === 'schedules' ? 'Add schedule'
                : section === 'dishes' ? 'Add dish'
                : 'Add trigger'}
            </button>`
          : ''}
        ${section === 'schedules' && lastAlarm
          ? `<p class="automation-alarm-notice" role="status">${lastAlarm.reminder.state === 'pending' ? 'Alarm set' : 'Alarm history'}: ${e(lastAlarm.reminder.text)}. ${e(lastAlarm.confirmation)}
              <a href="#data/reminder">View or change alarms</a></p>` : ''}
        ${section === 'schedules' && keptAlarm ? '<p class="automation-alarm-notice" role="status">Alarm draft kept in this tab. <a href="#data/reminder">Resume from Reminders</a>, or find it in Universal Search.</p>' : ''}
        ${showCreateSurface ? `<div class="automation-create-surface">
          <h2 class="automation-create-heading">${section === 'schedules' ? 'New schedule' : section === 'triggers' ? 'New trigger' : 'New dish'}</h2>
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
    section: 'auto_run' | 'event_trigger' | 'schedule';
    id: string;
    title: string;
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
        <span class="automation-rule-summary" title="${e(row.summary)}">${e(row.summary)}</span>
        ${row.meta === '' ? '' : `<span class="automation-rule-index-meta">${row.meta}</span>`}
      </button>
      ${row.error === undefined ? '' : `<p class="automation-rule-index-error" role="alert">${e(row.error)}</p>`}
    </li>`;

  const compactAutoRunRow = (timer: AutoRunStatusEntry): string => {
    const id = autoRunId(timer);
    const state = autoRunState(timer);
    const verb = busyVerbFor('auto_run', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('auto_run', id, state.toggleLabel, state.armed !== 'on')
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…'
      : '';
    return workspaceRow({
      section: 'auto_run', id, title: autoRunTitle(timer), ...state, summary: autoRunCadence(timer),
      meta: (progress ? `<strong>${e(progress)}</strong>` : '')
        + (timer.preapproval ? preapprovalBadge(timer.preapproval.execution_status) : ''),
      error: autoRunMutationErrors.get(id),
    });
  };

  const compactTriggerRow = (trigger: EventTrigger): string => {
    const id = trigger.trigger_id;
    const armed = triggerState(trigger);
    const title = nameFor(trigger.recipe_id);
    const starts = triggerStart(trigger) ?? eventTriggerInWords(trigger);
    const pollers = watchesForTrigger(trigger);
    const verb = busyVerbFor('event_trigger', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('event_trigger', id, '', !trigger.enabled)
      : verb === 'delete-confirm' ? 'Removing…'
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…'
      : pollers.some(watch => busyVerbFor('watch', watch.watch_key) !== undefined) ? 'Updating polling…'
      : '';
    const pollingAttention = pollers.some(watch => watchDisplay(watch).armed === 'tripped');
    return workspaceRow({
      section: 'event_trigger', id, title, armed, label: triggerStateLabel(trigger), summary: starts,
      meta: `<span>Last fired ${e(formatDateTime(trigger.last_fired_at))}</span>
        ${progress ? `<strong>${e(progress)}</strong>` : ''}
        ${pollingAttention ? '<span class="automation-row-error">Polling needs attention</span>' : ''}
        ${trigger.preapproval ? preapprovalBadge(trigger.preapproval.execution_status) : ''}`,
      error: triggerMutationErrors.get(id),
    });
  };

  const compactScheduleRow = (schedule: ServerSchedule): string => {
    const id = schedule.schedule_id;
    const state = scheduleState(schedule);
    const lateBy = detailLateness(schedule);
    const nextRun = schedule.enabled && schedule.next_run_at !== null
      ? formatClientDateTime(schedule.next_run_at, { includeSeconds: false })
      : null;
    const when = nextRun === null ? 'No next run' : lateBy === null
      ? `Next run ${nextRun}` : `Due ${nextRun} · ${formatLateness(lateBy)}`;
    const verb = busyVerbFor('schedule', id);
    const progress = verb === 'toggle' ? mutationToggleLabel('schedule', id, '', !schedule.enabled)
      : verb === 'delete-confirm' ? 'Removing…'
      : verb === 'preapproval-remove-confirm' ? 'Removing pre-approval…'
      : oneOffEditor?.id === id && oneOffEditor.panel.pending() ? 'Updating time…'
      : '';
    return workspaceRow({
      section: 'schedule', id, title: nameFor(schedule.recipe_id), ...state,
      summary: schedule.mode === 'one_shot' ? 'Runs once' : describeCron(schedule.cron_expression),
      meta: `<span>${e(when)}</span>
        ${progress ? `<strong>${e(progress)}</strong>` : ''}
        ${schedule.preapproval ? preapprovalBadge(schedule.preapproval.execution_status) : ''}`,
      error: scheduleMutationErrors.get(id),
    });
  };

  const visibleWorkspaceTriggers = (): EventTrigger[] =>
    triggers.filter(t => triggerVisible(t) || busyVerbFor('event_trigger', t.trigger_id) !== undefined);

  const visibleWorkspaceSchedules = (): ServerSchedule[] =>
    schedules.filter(s => busy.has(s.schedule_id)
      || (matchesFilter(s.recipe_id) && matchesStatus(scheduleState(s).armed)));

  const visibleWorkspaceAutoRuns = (): AutoRunStatusEntry[] =>
    autoRun.filter(timer => busy.has(autoRunId(timer))
      || (matchesFilter(timer.recipe_id) && matchesStatus(autoRunState(timer).armed)));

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
      case 'auto-run': return hiddenRuleAlerts(autoRunMutationErrors,
        () => errors.auto_run === undefined && visibleWorkspaceAutoRuns().map(autoRunId),
        (id) => {
          const timer = autoRun.find(timer => autoRunId(timer) === id);
          return timer ? autoRunTitle(timer) : id;
        });
      case 'triggers': return hiddenRuleAlerts(triggerMutationErrors,
        () => errors.triggers === undefined && errors.watches === undefined && visibleWorkspaceTriggers().map(t => t.trigger_id),
        (id) => {
          const trigger = triggers.find(t => t.trigger_id === id);
          return trigger ? nameFor(trigger.recipe_id) : id;
        });
      case 'schedules': return hiddenRuleAlerts(scheduleMutationErrors,
        () => errors.schedules === undefined && visibleWorkspaceSchedules().map(s => s.schedule_id),
        (id) => {
          const schedule = schedules.find(s => s.schedule_id === id);
          return schedule ? nameFor(schedule.recipe_id) : id;
        });
    }
  };

  const missedRunsCard = (): string => renderMissedRunsCard(missedRuns, { busy: missedRunsBusy, error: missedRunsError });

  const activeSectionHtml = (inWorkspace = false, agendaNow?: number): string => {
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
            switchDish: opts.dishesUpdateCaller !== undefined,
            settings: opts.dishesUpdateCaller !== undefined && opts.recipeEntriesCaller !== undefined,
            switchOn: opts.dishesCreateCaller !== undefined && opts.recipeEntriesCaller !== undefined,
          },
        });
        const residual = residualWatchRows();
        const loadError = errors.dishes ?? errors.schedules ?? errors.triggers ?? errors.auto_run;
        const mutationError = mutationErrors.dishes ?? mutationErrors.schedules
          ?? mutationErrors.triggers ?? mutationErrors.auto_run;
        const adds = sectionActions('schedules') + sectionActions('triggers');
        return renderMissedRunsCard(missedRuns, { busy: missedRunsBusy, error: missedRunsError })
          + `<div class="automation-list-toolbar">${renderChips(overviewCounts(groups), chipFilter, promptCountsKnown())}
            ${adds.trim() !== '' ? `<div class="automation-list-adds">${adds}</div>` : ''}</div>`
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
            ? `<h2 class="automation-group-heading">Recipes</h2>${list}`
            : shownPrompts().length > 0 || promptPanel?.hasDraft() || (recipeFilter === null && promptPanel && (!promptState.loaded || promptState.error))
              ? ''
              : loading
              ? '<p class="automation-section-hint" role="status">Loading…</p>'
              : `<p class="automation-section-hint" ${AUTOMATION_ROUTE_EMPTY_ATTR}>${e(chipFilter !== null
                ? 'Nothing here right now.'
                : filtered
                  ? 'This Recipe does not run on its own.'
                  : 'Nothing runs on its own yet. Switch a Recipe on from its page, or add a schedule.')}</p>`)
          + (residual.length > 0
            ? `<section class="automation-recipe"><h3 class="automation-recipe-title">Checking for changes</h3>
                <ul class="automation-list">${residual.join('')}</ul></section>`
            : '');
      }
      case 'coming-up': {
        comingUpSelections = new Map(overviewPrompts().map(row => [row.schedule_id, { ...row }]));
        const entries = comingUpEntries();
        const readingPrompts = promptPanel && recipeFilter === null && !promptState.loaded && !promptState.error;
        const promptError = recipeFilter === null ? promptState.error : '';
        return (comingUpOpening ? '<p class="automation-section-hint" role="status">Checking this scheduled prompt…</p>' : '')
          + (comingUpError ? `<p class="automation-load-error" role="alert" tabindex="-1" data-coming-up-prompt-error>${e(comingUpError)}</p>` : '')
          + (entries.length > 0 ? renderComingUp(entries, undefined, agendaNow)
          : loading || readingPrompts ? '<p class="automation-section-hint" role="status">Loading upcoming runs…</p>'
            : promptError ? '' : renderComingUp([], filtered ? 'This Recipe has no upcoming runs.' : undefined))
          + (readingPrompts && entries.length > 0 ? '<p class="automation-section-hint" role="status">Loading scheduled prompts…</p>' : '')
          + (promptError ? `<div class="automation-load-error" role="alert">Could not refresh prompt schedules. ${e(promptError)}${promptState.loaded ? ' Showing the last loaded prompt schedules.' : ''}
              <button type="button" class="automation-button" data-prompt-overview-retry>Retry</button></div>` : '');
      }
      case 'auto-run':
        return renderSection({
          section: 'auto_run',
          retryToken: 'auto-run',
          retryable: opts.autoRunListCaller !== undefined,
          title: 'Auto-run',
          ...(inWorkspace ? { filters: filterBar() }
            : { hint: 'Recipes that wake up on their own every so often and decide whether to do anything.' }),
          rows: inWorkspace ? visibleWorkspaceAutoRuns().map(compactAutoRunRow) : autoRunRows(),
          loading,
          error: errors.auto_run,
          mutationError: inWorkspace ? undefined : mutationErrors.auto_run,
          emptyText: inWorkspace && autoRun.length > 0 && (filtered || statusFilter !== 'all')
            ? 'No auto-run rules match these filters.'
            : filtered
            ? 'This Recipe does not run on its own.'
            : 'You have no Recipes that run on their own.',
        });
      case 'dishes':
        return renderSection({
          section: 'dish',
          retryToken: 'dishes',
          retryable: opts.dishesListCaller !== undefined,
          title: 'Dishes',
          hint: 'Every set-up copy of a Recipe: what is waiting, what settings it '
            + 'has, and when it last ran. If a schedule, a trigger, or an '
            + 'on-its-own Recipe made it, it says so. Change it on that row, not here.',
          rows: dishRows(),
          actions: sectionActions('dishes'),
          loading,
          error: errors.dishes,
          mutationError: mutationErrors.dishes,
          emptyText: !dishesWired
            ? 'This server does not do dishes yet.'
            : filtered
              ? 'This Recipe has no dishes yet.'
              : 'No dishes yet. Putting a Recipe on a schedule or a trigger makes one.',
        });
      case 'triggers':
        return renderSection({
          section: 'event_trigger',
          retryToken: 'triggers',
          retryable: errors.triggers !== undefined
            ? opts.triggersListCaller !== undefined
            : opts.watchListCaller !== undefined,
          title: 'Triggers',
          ...(!inWorkspace ? { hint: 'Recipes that run when your things change: mail, calendar, files, '
            + 'contacts. Each row shows what checks for changes, if anything does. '
            + 'Some services tell Recued themselves, so they need no checking.' } : {}),
          // R21: the residual poll loops (no rendered trigger row claims
          // them) follow the trigger rows so a tripped loop stays visible.
          rows: [
            ...(inWorkspace ? visibleWorkspaceTriggers().map(compactTriggerRow) : triggerRows()),
            ...residualWatchRows(),
          ],
          loading,
          error: errors.triggers ?? errors.watches,
          mutationError: inWorkspace ? mutationErrors.watches : mutationErrors.triggers ?? mutationErrors.watches,
          emptyText: filtered
            ? 'Nothing sets this Recipe off.'
            : 'Nothing sets a Recipe off yet. Add one here, or from a Recipe in the library.',
          actions: sectionActions('triggers'),
        });
      case 'schedules':
        // D-266 — the missed-run card sits ABOVE the list, not inside a
        // row: it is one question about the outage, not an annotation on
        // each schedule. Empty string when nothing is waiting.
        return (inWorkspace ? '' : missedRunsCard()) + renderSection({
          section: 'schedule',
          retryToken: 'schedules',
          retryable: opts.schedulesListCaller !== undefined,
          title: 'Schedules',
          ...(!inWorkspace ? { hint: 'Recipes that repeat, and one-off runs that have not happened yet.' } : {}),
          rows: inWorkspace ? visibleWorkspaceSchedules().map(compactScheduleRow) : scheduleRows(),
          loading,
          error: errors.schedules,
          mutationError: inWorkspace ? undefined : mutationErrors.schedules,
          emptyText: filtered
            ? 'This Recipe has no schedule.'
            : 'No schedules yet. Add one here, or from a Recipe in the library.',
          actions: detailId === null ? sectionActions('schedules') : '',
        });
    }
  };

  // ── R21 detail — `#automation/<section>/<id>`: one rule's facts +
  // the SAME action machinery (toggle/re-arm/remove buttons carry the
  // section+id, so the delegated handler and post-mutation re-list work
  // unchanged; the detail re-renders with fresh data). No new rpc — the
  // list entries carry everything shown; full run history lives in Logs.
  const renderDetail = (inWorkspace = false): string => {
    const back = `<button type="button" class="automation-button"
      data-recued-automation-back>${inWorkspace ? 'Close details' : `Back to ${e(SECTION_LABEL[detailReturnSection ?? activeSection])}`}</button>`;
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
      ${inWorkspace ? back : ''}
    </header>`;
    const section = (label: string, content: string): string =>
      `<section class="automation-detail-section" aria-label="${e(label)}">
        <h3>${e(label)}</h3>${content}
      </section>`;
    let body: string | null = null;
    if (activeSection === 'schedules') {
      const s = schedules.find((x) => x.schedule_id === detailId);
      if (s !== undefined) {
        const mutationError = inWorkspace ? scheduleMutationErrors.get(s.schedule_id) : undefined;
        body = `
          ${header('Schedule', `<a href="${e(recipeHref(s.recipe_id))}">${e(nameFor(s.recipe_id))}</a>`, scheduleState(s))}
          <div class="automation-detail-grid">
          ${section('Timing', facts([
            ['Cadence', inWorkspace && s.mode === 'one_shot' && s.enabled && s.next_run_at === s.run_at ? 'Once' : scheduleCadence(s)],
            ...(inWorkspace && s.time_zone ? [['Time zone', e(s.time_zone)] as [string, string]] : []),
            // D-266 — an overdue schedule must not show a future-looking
            // "Next run"; say what was due and how late it is.
            ...(detailLateness(s) === null
              ? [['Next run', e(s.enabled ? formatDateTime(s.next_run_at) : '—')] as [string, string]]
              : [['Due', e(`${formatDateTime(s.next_run_at)} · ${formatLateness(detailLateness(s)!)}`)] as [string, string]]),
          ]))}
          ${section('Recent activity', `${facts([
            ['Last run', e(`${formatDateTime(s.last_run_at)}${s.last_status ? ` (${s.last_status})` : ''}`)],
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
          ${section('Controls', `
          <div class="automation-row-actions">
            <button type="button" class="automation-button" ${ACTION_ATTR}="toggle:schedule:${!s.enabled ? 'on' : 'off'}" ${ROW_ID_ATTR}="${e(s.schedule_id)}"${mutationBusyAttrs('schedule', s.schedule_id, 'toggle')}>${e(mutationToggleLabel('schedule', s.schedule_id, s.enabled ? 'Pause' : 'Resume', !s.enabled))}</button>
            ${s.preapproval ? renderPreapprovalButtons('schedule', s.schedule_id, s.preapproval.proposal_id)
              : opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && s.lifecycle_revision !== undefined
                  && canPreapprove('next_schedule')
                ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:schedule" ${ROW_ID_ATTR}="${e(s.schedule_id)}">Look at the next run</button>` : ''}
            ${opts.schedulesRescheduleCaller && s.reschedule_revision && s.reschedule_identity
              ? `<button type="button" class="automation-button" data-recued-reschedule-one-off="${e(s.schedule_id)}"${busy.has(s.schedule_id) || oneOffEditor?.id === s.schedule_id || oneOffEditor?.panel.pending() ? ' disabled' : ''}>Reschedule</button>` : ''}
            <span class="automation-detail-remove">${renderDeleteButtons('schedule', s.schedule_id)}</span>
          </div>
          ${mutationError === undefined ? '' : `<p class="automation-row-error">${e(mutationError)}</p>`}`)}`;
      }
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
                  </div></li>`)
                .join('')}</ul>`;
      if (d !== undefined) {
        const origin = dishOrigin(d);
        body = `
          ${header('Dish', `<a href="${e(recipeHref(d.recipe_id))}">${e(dishTitle(d))}</a>`, { label: d.enabled ? 'On' : 'Paused', armed: d.enabled ? 'on' : 'off' })}
          <div class="automation-detail-grid">
          ${section('Settings', facts([
            ['Origin', e(origin.label)],
            ['Config', e(Object.keys(d.config_overlay).length === 0
              ? 'recipe defaults'
              : `${Object.keys(d.config_overlay).length} value(s)`)],
          ]))}
          ${section('History', historyBlock)}
          </div>`;
      } else {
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
      if (t !== undefined) {
        const fact = triggerStart(t);
        const starts = fact ?? eventTriggerInWords(t);
        const poll = pollStatusBlock(t);
        const error = t.last_error ? `<p class="automation-row-error">${inWorkspace ? '<strong>Last error</strong> ' : ''}${e(t.last_error)}</p>` : '';
        const mutationError = triggerMutationErrors.get(t.trigger_id);
        const activity = section('Recent activity', `${facts([
            ['Origin', e(t.origin === 'recipe' ? 'From a Recipe, looked after by Recued' : 'Manual')],
            ['Last fired', e(formatDateTime(t.last_fired_at))],
          ])}${inWorkspace ? '' : error}`);
        const exactConditions: Array<[string, string]> = [];
        if (fact === null) {
          exactConditions.push(['Pattern', `<code>${e(t.pattern)}</code>`]);
          if (t.filter && Object.keys(t.filter).length > 0) {
            const text = Object.entries(t.filter).map(([key, value]) => `${key} = ${String(value)}`).join(', ');
            exactConditions.push(['Filter', `<code>${e(text)}</code>`]);
          }
          if (t.fields && t.fields.length > 0) exactConditions.push(['Fields', e(t.fields.join(' / '))]);
        }
        const conditions = inWorkspace
          ? section('What starts it', `${error}<p>${e(starts)}</p>
            ${mutationError === undefined ? '' : `<p class="automation-row-error">${e(mutationError)}</p>`}
            ${exactConditions.length > 0 ? `<details data-trigger-matching-rules${openTriggerMatches.has(t.trigger_id) ? ' open' : ''}><summary>Matching rules</summary>${facts(exactConditions)}</details>` : ''}`)
          : section('Conditions', facts([[fact === null ? 'Starts when' : 'Starts on', e(starts)], ...exactConditions]));
        body = `
          ${header('Trigger', `<a href="${e(recipeHref(t.recipe_id))}">${e(nameFor(t.recipe_id))}</a>`, {
            label: triggerStateLabel(t), armed: triggerState(t),
          })}
          ${inWorkspace ? conditions : `<div class="automation-detail-grid">${activity}${conditions}</div>`}
          ${poll ? section('Checking for changes', poll) : ''}
          ${section('Controls', `
          <div class="automation-row-actions">
            <button type="button" class="automation-button" ${ACTION_ATTR}="toggle:event_trigger:${!t.enabled ? 'on' : 'off'}" ${ROW_ID_ATTR}="${e(t.trigger_id)}"${mutationBusyAttrs('event_trigger', t.trigger_id, 'toggle')}>${e(mutationToggleLabel('event_trigger', t.trigger_id, t.enabled ? 'Pause' : 'Resume', !t.enabled))}</button>
            ${t.preapproval ? renderPreapprovalButtons('event_trigger', t.trigger_id, t.preapproval.proposal_id)
              : opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && t.lifecycle_revision !== undefined
                  && canPreapprove('next_trigger')
                ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:event_trigger" ${ROW_ID_ATTR}="${e(t.trigger_id)}">Look at the next run</button>` : ''}
            ${t.origin === 'recipe' ? '' : `<span class="automation-detail-remove">${renderDeleteButtons('event_trigger', t.trigger_id)}</span>`}
          </div>`)}
          ${inWorkspace ? activity : ''}`;
      }
    } else {
      const a = autoRun.find((x) => autoRunId(x) === detailId);
      if (a !== undefined) {
        const id = autoRunId(a);
        const state = autoRunState(a);
        const title = inWorkspace ? autoRunTitle(a) : a.recipe_name ?? a.recipe_id;
        const cadence = inWorkspace ? autoRunCadence(a) : `every ${formatInterval(a.interval_ms)}${a.dynamic ? ' (dynamic)' : ''}`;
        const next = inWorkspace && state.armed === 'on' ? timerNextTiming(a) : { waitsForData: false, at: a.next_run_at };
        const activity: Array<[string, string]> = [['Last finished', e(formatDateTime(a.last_finished_at))]];
        if (inWorkspace) activity.push(['Last failure', e(formatDateTime(a.last_failure_at))]);
        const mutationError = inWorkspace ? autoRunMutationErrors.get(id) : undefined;
        body = `
          ${header('Auto-run', `<a href="${e(recipeHref(a.recipe_id))}">${e(title)}</a>`, state)}
          <div class="automation-detail-grid">
          ${section('Timing', facts([
            ['Cadence', e(cadence)],
            [next.waitsForData ? 'Next check' : 'Next run', e(state.armed === 'on' ? formatDateTime(next.at) : '—')],
          ]))}
          ${section('Recent activity', `${facts(activity)}
          ${a.last_failure_reason ? `<p class="automation-row-error">${e(a.last_failure_reason)}</p>` : ''}`)}
          </div>
          ${section('Controls', `
          ${mutationError === undefined ? '' : `<p class="automation-row-error" role="alert">${e(mutationError)}</p>`}
          <div class="automation-row-actions">
            ${state.armed === 'on' && Object.keys(a.variables ?? {}).length > 0
              ? `<button type="button" class="automation-button" ${ACTION_ATTR}="configure:auto_run" ${ROW_ID_ATTR}="${e(id)}"${mutationBusyAttrs('auto_run', id, 'configure')}>Configure</button>`
              : ''}
            <button type="button" class="automation-button" ${ACTION_ATTR}="toggle:auto_run:${state.armed === 'on' ? 'off' : 'on'}" ${ROW_ID_ATTR}="${e(id)}"${mutationBusyAttrs('auto_run', id, 'toggle')}>${e(mutationToggleLabel('auto_run', id, state.toggleLabel, state.armed !== 'on'))}</button>
            ${a.preapproval ? renderPreapprovalButtons('auto_run', id, a.preapproval.proposal_id)
              : opts.preapprovalPrepareCaller && opts.onPreapprovalPrepared && a.lifecycle_revision !== undefined && !a.auto_disabled
                  && (a.dish_id ?? null) !== null && canPreapprove('next_auto_run')
                ? `<button type="button" class="automation-button" ${ACTION_ATTR}="preapprove:auto_run" ${ROW_ID_ATTR}="${e(id)}">Look at the next run</button>` : ''}
          </div>`)}`;
      }
    }
    const workspace = inWorkspace ? workspaceSection() : null;
    return `
      <section class="automation-detail${inWorkspace ? ' automation-rule-inspector' : ''}" data-recued-automation-detail="${e(detailId ?? '')}"${workspace ? ` aria-label="${RULE_WORKSPACES[workspace].label}"` : ''}>
        ${!inWorkspace || body === null ? back : ''}
        ${body ?? (loading
          ? '<p>Loading…</p>'
          : '<p>This rule no longer exists — it may have been removed.</p>')}
        ${oneOffEditor && activeSection === 'schedules' && detailId === oneOffEditor.id
          ? '<div data-recued-one-off-slot></div>' : ''}
        ${inWorkspace ? '' : '<p class="automation-section-hint">Runs land in <a href="#logs">Logs<span aria-hidden="true">.</span></a></p>'}
      </section>`;
  };

  const focusRenderedDetailHeading = (): void => {
    const heading = routeRoot.querySelector?.(
      `[${AUTOMATION_ROUTE_DETAIL_HEADING_ATTR}]`,
    ) as HTMLElement | null | undefined;
    const fallback = routeRoot.querySelector?.(
      '[data-recued-automation-back]',
    ) as HTMLElement | null | undefined;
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

  const focusRuleListReturn = (focus: AutomationActionFocus | null, position?: AutomationWorkspacePosition): void => {
    const row = focus && findActionFocusTarget(focus);
    const workspaceListHeading = routeRoot.querySelector?.<HTMLElement>(
      `.automation-rule-workspace .automation-section-title`,
    );
    if (position) restoreWorkspacePosition(position);
    focusListTarget(row ?? workspaceListHeading ?? navTabFor(activeSection));
    if (!position || !workspaceListElement()) row?.scrollIntoView?.({ block: 'nearest' });
  };

  const revealActiveSubnav = (): void => {
    const nav = routeRoot.querySelector?.(
      '.automation-subnav',
    ) as HTMLElement | null | undefined;
    const active = nav?.querySelector?.(
      `[${AUTOMATION_ROUTE_SUBNAV_ATTR}][aria-selected="true"]`,
    ) as HTMLElement | null | undefined;
    if (nav == null || active == null) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < navRect.left) {
      nav.scrollLeft -= navRect.left - activeRect.left;
    } else if (activeRect.right > navRect.right) {
      nav.scrollLeft += activeRect.right - navRect.right;
    }
  };

  const mountRehearsal = (): void => {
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
        item.panel = mountAutomationRehearsalPanel({ host, target, call: opts.rehearsalCall!,
          ...(opts.beginRehearsalWork ? { beginWork: opts.beginRehearsalWork } : {}), onActivated: () => { void loadAll(); } });
      });
    }
    routeRoot.querySelector?.('[data-recued-automation-detail]')?.append(entry.host);
  };

  const render = (): void => {
    // Preserve the focused control when async reads replace the list markup.
    const activeElement = doc.activeElement as HTMLElement | null | undefined;
    const desktopWorkspace = showRuleWorkspace() ? workspaceSection() : null;
    const desktopPromptCreate = showDesktopPromptCreate();
    const priorPromptFields = promptCreateFields();
    const promptFieldsScroll = priorPromptFields ? readListScroll(priorPromptFields) : undefined;
    const showList = detailId === null || desktopWorkspace !== null;
    const agendaNow = activeSection === 'coming-up' && desktopMedia?.matches === true
      ? (opts.now ?? Date.now)() : undefined;
    const agendaScroll = agendaNow !== undefined && routeRoot.querySelector?.('.automation-agenda')
      ? readListScroll(opts.root) : undefined;
    const workspacePosition = desktopWorkspace && routeRoot.querySelector?.('.automation-rule-workspace')
      ? captureWorkspacePosition() : undefined;
    const priorInspector = workspaceInspectorElement();
    const sameInspector = priorInspector?.getAttribute('data-recued-automation-detail') === detailId;
    const inspectorScroll = priorInspector && sameInspector ? readListScroll(priorInspector) : undefined;
    const matchingRules = priorInspector?.querySelector<HTMLDetailsElement>('[data-trigger-matching-rules]');
    const priorTrigger = priorInspector?.getAttribute('data-recued-automation-detail');
    if (matchingRules && priorTrigger) {
      if (matchingRules.open) openTriggerMatches.add(priorTrigger);
      else openTriggerMatches.delete(priorTrigger);
    }
    const focusedMatchingRules = sameInspector && matchingRules?.contains(activeElement ?? null);
    const focusedWorkspaceClose = sameInspector && priorInspector && activeElement?.hasAttribute?.('data-recued-automation-back');
    const focusedAction = activeElement?.getAttribute?.(ACTION_ATTR);
    const focusedRuleId = activeElement?.getAttribute?.(ROW_ID_ATTR);
    const focusedRuleDetails = focusedRuleId && focusedAction?.startsWith('detail:')
      ? { verb: 'detail', section: focusedAction.slice('detail:'.length) as AutomationSectionKind, rule_id: focusedRuleId }
      : null;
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
        || (focusedAddPicker && addPickerFor === pendingRecipeEntriesFocus)
        || (focusedScheduleKind && pendingRecipeEntriesFocus === 'schedules');
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false
        && !stillOwnsRequest;
      if (
        activeSection !== pendingRecipeEntriesFocus
        || !showList
        || liveOwnerMovedElsewhere
      ) pendingRecipeEntriesFocus = null;
    }
    if (pendingModalReturnFocus !== null) {
      const focusedReturn =
        activeElement?.getAttribute?.(AUTOMATION_ROUTE_ADD_ATTR)
          === pendingModalReturnFocus;
      const liveOwnerMovedElsewhere =
        activeElement !== null
        && activeElement !== undefined
        && activeElement !== doc.body
        && activeElement.isConnected !== false;
      if (
        activeSection !== pendingModalReturnFocus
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
    const focusedDetailPanel = oneOffEditor?.host.contains(activeElement ?? null)
      || [...rehearsalPanels.values(), ...localWritePanels.values(), ...preapprovalPanels.values()]
        .some(item => item.host.contains(activeElement ?? null))
      ? activeElement : null;
    oneOffEditor?.host.remove();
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
    const historyLink = '<a href="#logs">Run history <span aria-hidden="true">→</span></a>';
    const headerActions = desktopMedia?.matches === true && activeSection === 'all' && detailId === null
      ? `<span class="automation-header-actions">
          <a class="automation-button" href="#automation/auto-run">Review auto-run</a>
          <a class="automation-button" href="#automation/triggers">Review triggers</a>
          <a class="automation-button" href="#automation/schedules">Review schedules</a>
          <a class="automation-button" href="#logs">Run history <span aria-hidden="true">→</span></a>
        </span>`
      : historyLink;
    const panel = opts.initialPromptId
      ? `<p><button type="button" class="automation-button" data-prompt-detail-back>${opts.promptSearchReturnHash ? 'Back to search' : listMemory?.activeSection === 'coming-up' && listMemory.destinationHash === doc.defaultView?.location.hash ? 'Back to Coming up' : 'Back to schedules'}</button></p><div data-prompt-selected-slot></div>`
      : desktopWorkspace
      ? `${desktopWorkspace === 'auto-run' ? '' : filterBar()}${desktopWorkspace === 'schedules' ? missedRunsCard() : ''}${hiddenWorkspaceAlerts(desktopWorkspace)}
        <div class="automation-rule-workspace" ${RULE_WORKSPACES[desktopWorkspace].attr}>
          ${activeSectionHtml(true)}
          ${desktopPromptCreate ? '<section class="automation-prompt-create" aria-label="New scheduled prompt" data-prompt-create-slot></section>'
            : detailId !== null ? renderDetail(true)
            : `<p class="automation-rule-inspector-empty">${RULE_WORKSPACES[desktopWorkspace].hint}</p>`}
        </div>`
      : detailId !== null ? renderDetail() : `${filterBar()}${activeSectionHtml(false, agendaNow)}`;
    routeRoot.innerHTML = `
      <div class="automation-page-header">
        <header class="automation-header">
          <div>
            <h1 class="automation-title" ${AUTOMATION_ROUTE_HEADING_ATTR}>Automation</h1>
            <p class="automation-subtitle">Schedule reminders, run AI requests, and keep your recipes working for you.</p>
          </div>
          ${headerActions}
        </header>
        ${lockBanner()}
        ${subNav()}
      </div>
      <div ${AUTOMATION_ROUTE_SECTION_PANEL_ATTR}
        id="recued-automation-section-panel" role="tabpanel"
        ${desktopWorkspace ? `aria-label="${SECTION_LABEL[desktopWorkspace]}"` : `aria-labelledby="recued-automation-section-tab-${activeSection}"`}>
        ${panel}
      </div>
    `;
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
    // The review is portalled. A repaint reattaches its owner, while switching
    // rules leaves the old owner's panel detached.
    for (const item of rehearsalPanels.values()) {
      if (!item.host.isConnected) item.panel?.dismissReview();
    }
    if (oneOffEditor && activeSection === 'schedules' && detailId === oneOffEditor.id) {
      oneOffEditor.panel.update(schedules.find(s => s.schedule_id === oneOffEditor!.id) ?? null);
      routeRoot.querySelector?.('[data-recued-one-off-slot]')?.replaceWith(oneOffEditor.host);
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
      const fallback = navTabFor(retryFocus);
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
    if (pendingActionFocus !== null) {
      const replacement = findActionFocusTarget(pendingActionFocus)
        ?? (busy.has(pendingActionFocus.rule_id)
          || pendingActionFallbackFocus === null
          ? null
          : findActionFocusTarget(pendingActionFallbackFocus));
      const fallback = navTabFor(activeSection);
      (replacement ?? (busy.has(pendingActionFocus.rule_id) ? null : fallback))
        ?.focus?.({ preventScroll: true });
    } else if (focusedRuleDetails && showList) {
      focusListTarget(findActionFocusTarget(focusedRuleDetails)
        ?? (desktopWorkspace ? routeRoot.querySelector<HTMLElement>('.automation-rule-workspace .automation-section-title') : null));
    }
    if (focusedDetailHeading) focusRenderedDetailHeading();
    const inspector = workspaceInspectorElement();
    if (focusedMatchingRules) focusListTarget(inspector?.querySelector<HTMLElement>('[data-trigger-matching-rules] summary'));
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
      if (recipeEntriesFocus !== null && activeSection === recipeEntriesFocus) {
        const retry = routeRoot.querySelector?.(
          `[${AUTOMATION_ROUTE_ADD_RETRY_ATTR}="${recipeEntriesFocus}"]`,
        ) as HTMLElement | null | undefined;
        const add = routeRoot.querySelector?.(
          `[${AUTOMATION_ROUTE_ADD_ATTR}="${recipeEntriesFocus}"]`,
        ) as HTMLElement | null | undefined;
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
      const replacement = routeRoot.querySelector?.(
        `[${AUTOMATION_ROUTE_ADD_ATTR}="${pendingModalReturnFocus}"]`,
      ) as HTMLElement | null | undefined;
      const fallback = navTabFor(pendingModalReturnFocus);
      (replacement ?? fallback)?.focus?.({ preventScroll: true });
      if (!loading && (replacement ?? fallback) != null) {
        pendingModalReturnFocus = null;
      }
    }
    if (!loading && pendingRetryFocus !== null) pendingRetryFocus = null;
    if (focusedAdd !== null && doc.activeElement === doc.body) {
      routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_ROUTE_ADD_ATTR}="${focusedAdd}"]`)?.focus?.({ preventScroll: true });
    }
    if (promptFocus !== null && !promptHost.isConnected && doc.activeElement === doc.body) {
      const fallback = activeSection === 'all' && chipFilter !== null
        ? routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_CHIP_ATTR}="${chipFilter}"]`)
        : routeRoot.querySelector<HTMLElement>(`[${AUTOMATION_ROUTE_ADD_ATTR}="schedules"]`) ?? navTabFor(activeSection);
      fallback?.focus?.({ preventScroll: true });
    }
    if (workspacePosition) restoreWorkspacePosition(workspacePosition);
    const promptFields = desktopPromptCreate ? promptCreateFields() : null;
    if (promptFields) restoreListScroll(promptFields, promptFieldsScroll);
    if (inspector) restoreListScroll(inspector, inspectorScroll);
    if (agendaScroll) restoreListScroll(opts.root, agendaScroll);
    revealActiveSubnav();
    scheduleAgendaDayRefresh(agendaNow);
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

  const loadAll = async (): Promise<void> => {
    const seq = ++loadSeq;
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
        ? opts.dishesListCaller()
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
      if (schedulesResult.status === 'fulfilled') schedules = schedulesResult.value.schedules;
      else next.schedules = messageForError(schedulesResult.reason);
    }
    if (triggersResult.status === 'fulfilled') {
      triggers = triggersResult.value.triggers;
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
      // `last_runs` is omitted entirely when the server has no audit store;
      // `{}` and "absent" must read the same, so normalise here rather than
      // making every row site handle two shapes.
      dishLastRuns = value?.last_runs ?? {};
    } else {
      next.dishes = messageForError(dishesResult.reason);
    }
    if (autoRunResult.status === 'fulfilled') {
      autoRun = autoRunResult.value.entries;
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
    render();
    if (clampedAgendaTop !== undefined && promptReturn) {
      if (routeInteractions === 0 && view?.location.hash === promptReturn.returnHash
        && activeSection === 'coming-up' && desktopMedia?.matches === true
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
    if (ruleReturnFocus) {
      const focus = ruleReturnFocus;
      ruleReturnFocus = undefined;
      if (routeInteractions === 0 && detailId === null
        && view?.location.hash === ruleReturn?.listHash
        && (doc.activeElement === doc.body || doc.activeElement === null)) {
        focusRuleListReturn(focus, ruleReturn?.workspacePosition);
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
      const message = messageForError(err);
      rowErrors?.set(rule_id, message);
      mutationErrors = {
        ...mutationErrors,
        [sectionErrorKey(section)]: message,
      };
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
   *  owner's mail templates, and their mailboxes and calendars — as on the
   *  recipe page. */
  const formPickers = (entry: ServerRecipeListEntry) => {
    const recordRefSearch = bindRecordRefSearchToRecipe(opts.recordRefSearchCaller, entry.recipe);
    return {
      ...(opts.fileRefSearchCaller !== undefined ? { fileRefSearch: opts.fileRefSearchCaller } : {}),
      ...(recordRefSearch !== undefined ? { recordRefSearch } : {}),
      ...(opts.mailTemplateCallers !== undefined ? { mailTemplates: opts.mailTemplateCallers } : {}),
      ...(opts.mailboxCallers !== undefined ? { mailboxes: opts.mailboxCallers } : {}),
      ...(opts.browserCallers !== undefined ? { browsers: opts.browserCallers } : {}),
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
  const openDishConfigModal = (d: Dish): void => {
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
    if (section === 'schedule' && opts.schedulesUpdateCaller) {
      void runMutation(rule_id, section, () =>
        opts.schedulesUpdateCaller!({ schedule_id: rule_id, enabled }), focus, undefined, action);
    } else if (section === 'event_trigger' && opts.triggersUpdateCaller) {
      void runMutation(rule_id, section, () =>
        opts.triggersUpdateCaller!({ trigger_id: rule_id, enabled }), focus, undefined, action);
    } else if (section === 'watch' && opts.watchUpdateCaller) {
      void runMutation(rule_id, section, () =>
        opts.watchUpdateCaller!({ watch_key: rule_id, enabled }), focus, undefined, action);
    } else if (section === 'dish') {
      if (!dishes.some((x) => x.dish_id === rule_id)) return;
      if (opts.dishesUpdateCaller) {
        void runMutation(rule_id, section, () =>
          opts.dishesUpdateCaller!({ dish_id: rule_id, enabled }), focus, undefined, action);
      }
    } else if (section === 'auto_run' && opts.autoRunUpdateCaller) {
      const entry = autoRun.find((a) => autoRunId(a) === rule_id);
      // D-319 — switching on a recipe nobody switched on asks for its settings
      // first (the switch-on form); a variable-less one just switches on. A
      // dish's timer switches alone: its settings are the dish's.
      if (enabled && entry && (entry.dish_id ?? null) === null && Object.keys(entry.variables ?? {}).length > 0) {
        switchOnTimerRecipe(entry);
        return;
      }
      void runMutation(rule_id, section, () =>
        opts.autoRunUpdateCaller!(entry?.dish_id
          ? { dish_id: entry.dish_id, enabled }
          : { recipe_id: entry?.recipe_id ?? rule_id, enabled }), focus, undefined, action);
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
    } else if (section === 'dish') {
      if (!dishes.some((x) => x.dish_id === rule_id)) return;
      if (opts.dishesDeleteCaller) {
        void runMutation(
          rule_id,
          section,
          () => opts.dishesDeleteCaller!({ dish_id: rule_id }),
          focus,
          fallbackFocus,
          action,
        );
      }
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
    automationHistory.adopt({ ...automationAddress(activeSection, detailId), hash });
    render();
    focusRenderedDetailHeading();
    return true;
  };

  const onDesktopMediaChange = (): void => {
    if (disposed) return;
    if (activeSection === 'coming-up') {
      render();
      return;
    }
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

  const onClick = (ev: Event): void => {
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
    const rescheduleButton = (ev.target as Element | null)?.closest?.('[data-recued-reschedule-one-off]');
    if (rescheduleButton) {
      const id = rescheduleButton.getAttribute('data-recued-reschedule-one-off');
      const schedule = schedules.find(s => s.schedule_id === id);
      if (!schedule?.reschedule_revision || !schedule.reschedule_identity || !opts.schedulesRescheduleCaller || !opts.schedulesListCaller
        || busy.has(schedule.schedule_id) || oneOffEditor?.panel.pending()) return;
      oneOffEditor?.panel.dispose();
      const host = doc.createElement('section');
      const panel = mountOneOffReschedule({ host, schedule, save: opts.schedulesRescheduleCaller,
        read: async () => (await opts.schedulesListCaller!()).schedules.find(s => s.schedule_id === schedule.schedule_id) ?? null,
        now: opts.now ?? Date.now,
        ...(opts.serverTimeZone ? { serverTimeZone: opts.serverTimeZone } : {}),
        ...(opts.beginRehearsalWork ? { beginWork: opts.beginRehearsalWork } : {}),
        onBusy: pending => { if (pending) busy.add(schedule.schedule_id); else busy.delete(schedule.schedule_id); if (!disposed) render(); },
        onCurrent: current => {
          scheduleReadEpoch++;
          const { schedules: _readError, ...otherErrors } = errors; errors = otherErrors;
          schedules = current ? schedules.map(s => s.schedule_id === current.schedule_id ? current : s)
            : schedules.filter(s => s.schedule_id !== schedule.schedule_id);
          if (!disposed) render();
        },
        onClose: () => { if (oneOffEditor?.panel.pending()) return; oneOffEditor?.panel.dispose(); oneOffEditor = null; render(); },
      });
      oneOffEditor = { id: schedule.schedule_id, host, panel }; render();
      host.scrollIntoView?.({ block: 'nearest' });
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
        || activeSection !== section
        || recipeEntriesError === null
        || recipeEntriesRequest !== null
      ) return;
      pendingRecipeEntriesFocus =
        doc.activeElement === recipeEntriesRetryButton ? section : null;
      if (loadRecipeEntries(true)) render();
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
      if (closeWorkspaceRule()) return;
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
      syncHash('replace');
      render();
      focusRuleListReturn(returnFocus);
      return;
    }
    // R21 create path — the per-section Add disclosure.
    const add = (ev.target as (Element & {
      closest?: (selector: string) => Element | null;
    }) | null)?.closest?.(`[${AUTOMATION_ROUTE_ADD_ATTR}]`);
    if (add) {
      const section = add.getAttribute(AUTOMATION_ROUTE_ADD_ATTR);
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
        routeRoot.querySelector<HTMLElement>(opening ? '[data-automation-schedule-kind]'
          : `[${AUTOMATION_ROUTE_ADD_ATTR}="schedules"]`)?.focus();
        return;
      }
      if (section === 'triggers' || section === 'schedules' || section === 'dishes') {
        const opening = addPickerFor !== section;
        addPickerFor = opening ? section : null;
        pendingRecipeEntriesFocus =
          opening && recipeEntries === null && doc.activeElement === add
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
              : routeRoot.querySelector?.(
                  `[${AUTOMATION_ROUTE_ADD_ATTR}="${section}"]`,
                )
          : routeRoot.querySelector?.(
              `[${AUTOMATION_ROUTE_ADD_ATTR}="${section}"]`,
            );
        (focusTarget as HTMLElement | null | undefined)?.focus?.({ preventScroll: true });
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
    if (verb === 'detail') {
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
      if (section === 'dish') {
        dishHistory = null;
        dishHistoryError = null;
        pendingDishHistoryRetryFocus = null;
        loadDishHistory(ruleId);
      }
      syncHash('push', returnTo);
      render();
      focusRenderedDetailHeading();
      return;
    }
    if (busy.has(ruleId)) return;
    if (verb === 'toggle') {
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
      const next = (input?.value ?? '').trim();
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
          () => caller({ dish_id: ruleId, name: next }),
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
      const dish = entry?.dish_id ? dishes.find((d) => d.dish_id === entry.dish_id) : undefined;
      if (dish !== undefined) openDishConfigModal(dish);
      else if (entry && (entry.dish_id ?? null) === null) switchOnTimerRecipe(entry);
    } else if (verb === 'run') {
      onRunNow(section, ruleId, doc.activeElement === target
        ? { verb, section, rule_id: ruleId }
        : undefined);
    }
  };

  // R21 filters — the status/origin selects (change event; the recipe
  // combobox has its own wiring).
  const onFilterChange = (ev: Event): void => {
    const target = ev.target as (Element & { value?: string }) | null;
    if (target === null || typeof target.hasAttribute !== 'function') return;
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
    if (busy.size > 0) {
      focusPendingMutationOwner();
      return;
    }
    if (target.hasAttribute(AUTOMATION_ROUTE_STATUS_FILTER_ATTR)) {
      statusFilter = asStatusFilter(target.value);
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
  routeRoot.addEventListener('keydown', onSubnavKeyDown);
  desktopMedia?.addEventListener?.('change', onDesktopMediaChange);

  const unsubscribers: Array<() => void> = [];
  if (opts.subscribe !== undefined) {
    unsubscribers.push(
      opts.subscribe('schedule', () => {
        void loadAll();
      }),
      opts.subscribe('automation_rule_changed', () => {
        void loadAll();
      }),
      opts.subscribe('reactive_fire', () => {
        void loadAll();
      }),
    );
  }

  render();
  const initialLoad = loadAll();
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
      if (target && loading && desktopMedia?.matches === true && opts.root.scrollTop !== promptReturn.top) {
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
    || promptPanel?.pending() === true || promptPanel?.hasDraft() === true
    || alarmForm?.pending() === true || alarmForm?.hasDraft() === true
    || oneOffEditor?.panel.pending() === true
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
    inFlightWorkPrompt: () =>
      hasAutomationInFlightWork()
        ? 'Something is still happening here. Leave anyway?'
        : null,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearAgendaDayTimer();
      opts.root.removeEventListener('pointerdown', recordRouteInteraction, true);
      opts.root.removeEventListener('keydown', recordRouteInteraction, true);
      desktopMedia?.removeEventListener?.('change', onDesktopMediaChange);
      promptPanel?.dispose();
      alarmForm?.dispose();
      oneOffEditor?.panel.dispose(); oneOffEditor = null;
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
      routeRoot.removeEventListener('keydown', onSubnavKeyDown);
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
import {
  createTriggerPreapprovalSupport,
  mountTriggerPreapprovalPanel,
  TRIGGER_PREAPPROVAL_PANEL_STYLES,
  type TriggerPreapprovalPanelMount,
  type TriggerPreapprovalSupport,
} from '../contracts/trigger-preapproval-panel.js';
import type { TriggerPreapprovalTrigger } from '@recued/contracts';
