import { localUpdateUndoControl, type LocalUpdateUndoCallers } from '../approvals/local-update-undo.js';
import { quotedReply } from '../approvals/person-waits-section.js';
import { runRecordsUndoControl, type RunRecordsUndoCallers } from './run-records-undo.js';
import { recordsRecordAddress } from '../data/records-navigation.js';
import { activeBlockingModal } from '../shell/blocking-modal.js';
/** D-174 P5 - top-level Logs/Audit route.
 *
 *  Consumes the local-UI `execution.list` + `execution.get` RPC seam.
 *  The server owns redaction and policy gating; this route keeps the
 *  projection narrow and never renders raw error details or checkpoint
 *  payload dumps.
 *
 *  D-181 slice 5b adds the **Active** section: a live list of the long-op
 *  governor's in-flight runs + queued calls (the `execution.active` read)
 *  with owner kill / cancel / promote control, refreshed off the
 *  `execution` broadcast deltas. The webclient is the `control`-capable
 *  surface (D-181 §8); a paired bridge mirror is slice 6. The same slice
 *  surfaces the failed/killed `error_category` chip on feed + detail rows.
 */

import type {
  ActiveExecutionEntry,
  Actor,
  CliFailureDetail,
  CliFailureReason,
  DishListRow,
  ExecutionActiveRequest,
  ExecutionActiveResponse,
  ExecutionCancelRequest,
  ExecutionCancelResponse,
  ExecutionGetRequest,
  ExecutionGetResponse,
  ExecutionKeepRequest,
  ExecutionKeepResponse,
  ExecutionKillRequest,
  ExecutionKillResponse,
  ExecutionListCursor,
  ExecutionListQuery,
  ExecutionListResponse,
  ExecutionPrepareRetryResponse,
  ExecutionPromoteRequest,
  ExecutionPromoteResponse,
  HeavyOpErrorCategory,
  LaneStatus,
  PolicyResult,
  RecipeError,
  RunAnchorStatus,
  RunApprovalOutcome,
  RunDegradation,
  RunDetail,
  RunFeedRow,
  RunGatewayCallTraceEntry,
  RunOrigin,
  RunProvenanceLink,
  RunUntestedTool,
  RunYield,
  ServerRecipeFullEntry,
  SessionGrantListRequest,
  SessionGrantListResponse,
  SessionGrantRevokeRequest,
  SessionGrantView,
} from '@recued/contracts';
import { actionNameOrId, grantSwitchText, passActionNames, refusedSwitch, shownPassPermits, stopAllowingSummary } from '@recued/contracts';
import type { RunModal } from '@recued/ui-shared';
import type { PreapprovalCaller, RunPreapprovedWrite, StopAllowingResult } from '@recued/contracts';
import { callerPreapprovalGroupKey } from '../contracts/caller-preapproval-panel.js';
import {
  ACTORS,
  activeEntryOriginWords,
  executionLaneWords,
  // Active work is named as Live control names it: "Daily brief · Summarize text"
  // (an entry from an older server keeps its ids).
  activeEntryTitle,
  RUN_ANCHOR_STATUSES,
  describeTestedRange,
  isCliFailureDetail,
  parseTimelineEntityId,
  runYieldIsTotalRefusal,
  TRIGGER_PREAPPROVAL_KINDS,
  TRIGGER_PREAPPROVAL_TRIGGER_WORDS,
  TRIGGER_PREAPPROVAL_TURN_OFF,
  triggerPreapprovalTurnedOff,
  triggerPreapprovalTurnOffConfirm,
  type TriggerPreapprovalKind,
} from '@recued/contracts';
import { activeWorkGroups, historyOutcome, validRunYield, ERROR_CATEGORY_LABELS, CLI_FAILURE_LABELS } from './run-management.js';
import { checkRunSearchSelection } from './run-search.js';
import { canCompareRun, gatewayCallId } from './run-comparison.js';
import { createRunComparisonDialog } from './run-comparison-dialog.js';
import { NEXT_SEARCH_RUN, PREVIOUS_SEARCH_RUN, MORE_SEARCH_RUNS, RUN_SEARCH_REVIEW_HOST, renderRunSearchReview, type RunSearchReview } from './run-search-review.js';
import { programDisplayName } from '../settings/pack-programs-controls.js';
import {
  LOGS_RUN_SUMMARY_ATTR,
  LOGS_RUN_SUMMARY_STATUS_ATTR,
  RUN_SUMMARY_COPY_MESSAGES,
  logsRunSummary,
  renderLogsRunSummary,
  type RunSummaryCopyState,
} from './run-summary.js';

import {
  REFERENCE_PROVENANCE_STYLES,
  formatClientDateTime,
  renderProvenance,
  renderActionIcon,
  renderActionLabel,
  renderReferenceIdentity,
  renderReferenceLink,
  RefPicker,
  clientTimeHtml,
  formatExactDateTime,
} from '@recued/ui-shared';

import type { BroadcastSubscriber } from '../realtime/subscriber.js';
import {
  createHierarchicalHistory,
  hierarchicalAddress,
  hierarchicalAddressFromHash,
  hierarchicalLevel,
  type HierarchicalHistoryIntent,
} from '../shell/hierarchical-navigation.js';
import {
  customerWorkReturnHash,
  runReviewWorkspaceHref,
  serializeDataEntityVerificationAddress,
  serializeChatPlanAddress,
  serializeLogsRunAddress,
  serializeShellRoute,
  serializeSourceRecordVerificationAddress,
  type ChatPlanAddress,
  type DataEntityVerificationTab,
  type DataVerificationRelationship,
  type LogsRunAddress,
  type RunReviewWorkspace,
  type SourceRecordDataTab,
} from '../shell/route.js';
import {
  focusListTarget,
  readListContinuity,
  readListScroll,
  restoreListScroll,
  updateListContinuity,
  type ListContinuitySnapshot,
} from '../shell/list-preview-continuity.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { runPageObject, type RunPageContext } from '../shell/run-page-context.js';
// D-410 slice 1c — a refused item's way back, as its need's.
import { recordNeedStep } from '../shell/run-needs-offer.js';
// D-410 slice 2 — what a run nobody watched made or changed.
import { ledgerEntryOnRun, ledgerRecordHref, runStartedByWords } from '../data/run-ledger-words.js';

export const LOGS_ROUTE_STYLES_MARKER = 'data-recued-logs-route-styles';
export const LOGS_ROUTE_HOST_ATTR = 'data-recued-logs-route';
export const LOGS_ROUTE_HEADING_ATTR = 'data-recued-logs-route-heading';
export const LOGS_ROUTE_CHAT_RETURN_ATTR =
  'data-recued-logs-route-chat-return';
export const LOGS_ROUTE_FILTER_ATTR = 'data-recued-logs-filter';
export const LOGS_ROUTE_ROW_ATTR = 'data-recued-logs-row';
export const LOGS_ROUTE_STATUS_ATTR = 'data-recued-logs-status';
export const LOGS_ROUTE_POLICY_ATTR = 'data-recued-logs-policy';
export const LOGS_ROUTE_LINK_ATTR = 'data-recued-logs-link';
export const LOGS_ROUTE_DETAIL_ATTR = 'data-recued-logs-detail';
export const LOGS_ROUTE_DETAIL_HEADING_ATTR =
  'data-recued-logs-detail-heading';
export const LOGS_ROUTE_OUTCOME_ATTR = 'data-recued-logs-outcome';
export const LOGS_ROUTE_AFFECTED_ITEMS_ATTR =
  'data-recued-logs-affected-items';
export const LOGS_ROUTE_GATEWAY_TRACE_ATTR = 'data-recued-logs-gateway-trace';
export const LOGS_ROUTE_DEGRADED_ATTR = 'data-recued-logs-degraded';
/** D-237 P2 yield notice — carries the notice KIND so a test (and a reader
 *  inspecting the DOM) can tell an all-refused run from a partial one without
 *  parsing the sentence. */
export const LOGS_ROUTE_YIELD_ATTR = 'data-recued-logs-yield';
/** D-410 slice 1c — marks the list of a run's items refused at their record. */
export const LOGS_ROUTE_REFUSALS_ATTR = 'data-recued-logs-refusals';
/** D-321 — on each "ran under Warn at an untested version" note: the program. */
export const LOGS_ROUTE_UNTESTED_TOOL_ATTR = 'data-recued-logs-untested-tool';
export const LOGS_ROUTE_REDACTED_IO_ATTR = 'data-recued-logs-redacted-io';
export const LOGS_ROUTE_LOAD_MORE_ATTR = 'data-recued-logs-load-more';
export const LOGS_ROUTE_ERROR_ATTR = 'data-recued-logs-error';
export const LOGS_ROUTE_EMPTY_ATTR = 'data-recued-logs-empty';
// D-181 slice 5b — the live Active section + the failed/killed error chip.
export const LOGS_ROUTE_ACTIVE_ATTR = 'data-recued-logs-active';
export const LOGS_ROUTE_ACTIVE_ROW_ATTR = 'data-recued-logs-active-row';
export const LOGS_ROUTE_LANES_ATTR = 'data-recued-logs-lanes';
// R17 — the capped Active peek-strip on the default (#logs) view. The FULL
// operator console (the `LOGS_ROUTE_ACTIVE_ATTR` section + lanes + passes) lives
// at the `#logs/active` deep link; the peek is the at-a-glance twin that never
// buries History.
export const LOGS_ROUTE_PEEK_ATTR = 'data-recued-logs-peek';
// D-186 Slice C — the live "Active passes" (session-grant) section, mirroring
// the Active section's shell + row styling (the selectors below are comma-joined).
export const LOGS_ROUTE_PASSES_ATTR = 'data-recued-logs-passes';
export const LOGS_ROUTE_PASS_ROW_ATTR = 'data-recued-logs-pass-row';
export const LOGS_ROUTE_ERROR_CATEGORY_ATTR = 'data-recued-logs-error-category';
// D-182 — the cli (local-binary) failure chip attr (feed) + stderr detail block.
export const LOGS_ROUTE_CLI_FAILURE_ATTR = 'data-recued-logs-cli-failure';

const LOGS_ROUTE_ACTION_ATTR = 'data-recued-logs-action';
const LOGS_ROUTE_RUN_ID_ATTR = 'data-run-id';
const LOGS_DESKTOP_MEDIA = '(min-width: 1280px) and (hover: hover) and (pointer: fine)';
const LOGS_COMPACT_HISTORY_MEDIA = '(max-width: 860px)';
const LOGS_HISTORY_PREVIEW_ATTR = 'data-recued-logs-history-preview';
const LOGS_HISTORY_PREVIEW_HEADING = 'data-recued-logs-history-preview-heading';
const PREVIEW_RUN_ACTION = 'preview-run';
const LOGS_ROUTE_QUEUED_CALL_ID_ATTR = 'data-queued-call-id';
// D-186 Slice C — the session-grant id carried on the Revoke button.
const LOGS_ROUTE_GRANT_ID_ATTR = 'data-grant-id';
const LOGS_ROUTE_FILTER_KIND_ATTR = 'data-filter-kind';
const DEFAULT_LIMIT = 25;
type ActiveLogsPane = 'work' | 'passes';
const ACTIVE_PANE_IDS = { work: 'logs-active-work', passes: 'logs-active-passes' } as const;
const QUEUED_WORK_HEADING_ID = 'logs-queued-work-heading';

export type RunsListCaller = (
  query: ExecutionListQuery,
) => Promise<ExecutionListResponse>;

export type RunsGetCaller = (
  request: ExecutionGetRequest,
) => Promise<ExecutionGetResponse>;

export type RunsRequestApprovalCaller = (request: { run_id: string }) => Promise<{ run_id: string; ask_id?: string }>;

// D-181 slice 5b — the live-control rpc seam. All four are optional in the
// route; when `activeCaller` is absent the Active section is not rendered (a
// host that wires only the audit feed is unaffected). The three mutators are
// owner-only + bridge-approval-gated server-side (D-181 §13); the webclient
// is the `control` surface so it surfaces the buttons unconditionally.
export type RunsActiveCaller = (
  request: ExecutionActiveRequest,
) => Promise<ExecutionActiveResponse>;

export type RunsKillCaller = (
  request: ExecutionKillRequest,
) => Promise<ExecutionKillResponse>;

export type RunsCancelCaller = (
  request: ExecutionCancelRequest,
) => Promise<ExecutionCancelResponse>;

export type RunsPromoteCaller = (
  request: ExecutionPromoteRequest,
) => Promise<ExecutionPromoteResponse>;

// D-186 Slice C — the live "Active passes" (session-grant) seam. Both are
// optional in the route; when `grantsListCaller` is absent the passes section is
// not rendered (a host that wires only runs/active is unaffected). Owner-only
// server-side (the `collection.contract.` MCP-reserved prefix); the webclient is
// the surface, so it renders the Revoke button unconditionally.
export type RunsSessionGrantListCaller = (
  request: SessionGrantListRequest,
) => Promise<SessionGrantListResponse>;

export type RunsSessionGrantRevokeCaller = (
  request: SessionGrantRevokeRequest,
) => Promise<SessionGrantView>;

/** Optional recipe-name resolution for the Recipe filter combobox —
 *  maps installed recipes to display names (reuses `recipe.list`).
 *  Soft enhancement: absent or failed, the filter is an empty picker. */
export type RunsRecipeNamesCaller = () => Promise<{
  recipes: ReadonlyArray<{ recipe_id: string; name?: string }>;
}>;

/** The names behind the "Run by" filter: every contract there is, the ended ones too. */
export type RunsContractNamesCaller = () => Promise<{
  contracts: ReadonlyArray<{ contract_id: string; display_name: string }>;
}>;

/** Static config for the ★ ref-picker backing the Recipe filter. */
const RECIPE_PICKER_CONFIG: RefPicker.RefPickerRenderConfig = {
  pickerId: 'logs-recipe-filter',
  placeholder: 'Any recipe',
  ariaLabel: 'Show only one Recipe',
  emptyText: 'No recipes match.',
};

export type RunsTimeRange = 'all' | '24h' | '7d' | '30d';

export interface RunsFilters {
  status: RunAnchorStatus | 'all';
  origin: Actor | 'all';
  recipe_id: string;
  time_range: RunsTimeRange;
  kept_only?: boolean;
  /** Only what this contract started. Set by the link on its page; the list says whose runs it shows. */
  contract_id?: string;
}

const defaultRunsFilters = (): RunsFilters => ({
  status: 'all', origin: 'all', recipe_id: '', time_range: 'all',
});

interface RunHistoryState {
  readonly draft: RunsFilters;
  readonly applied: RunsFilters;
  readonly recipeScope: string;
  readonly contractScope?: string;
  readonly advancedFiltersOpen?: boolean;
}

// The caller belongs to one shell/server connection. A new connection cannot
// inherit another server's history filters or return target. The snapshots
// themselves live only in the current document, through the shared continuity
// seam; no run payloads or private filter text enter URLs or durable storage.
const historyNamespaces = new WeakMap<object, string>();
let historyNamespaceSequence = 0;
const historyNamespace = (owner: object): string => {
  let key = historyNamespaces.get(owner);
  if (key === undefined) {
    key = `logs-history:${++historyNamespaceSequence}`;
    historyNamespaces.set(owner, key);
  }
  return key;
};

type PreparedRunRetry = ExecutionPrepareRetryResponse & { recipe: ServerRecipeFullEntry; dish?: DishListRow };
type RetryModal = Pick<RunModal.RunModalHandle, 'destroy' | 'hasInFlightWork'>;

export interface BootstrapLogsRouteOptions {
  root: HTMLElement;
  document?: Document;
  listCaller?: RunsListCaller;
  getCaller?: RunsGetCaller;
  keepRunCaller?: (args: ExecutionKeepRequest) => Promise<ExecutionKeepResponse>;
  requestApprovalCaller?: RunsRequestApprovalCaller;
  runRetry?: {
    prepare(args: ExecutionGetRequest): Promise<PreparedRunRetry>;
    open(prepared: PreparedRunRetry, onClose: () => void): RetryModal;
  };
  localUndo?: LocalUpdateUndoCallers;
  runRecordsUndo?: RunRecordsUndoCallers;
  /** D-181 slice 5b — the live Active section. Wired together: when
   *  `activeCaller` is present the section renders and the three mutators
   *  drive its kill / cancel / promote buttons (absent mutators leave the
   *  list read-only). */
  activeCaller?: RunsActiveCaller;
  killCaller?: RunsKillCaller;
  cancelCaller?: RunsCancelCaller;
  promoteCaller?: RunsPromoteCaller;
  /** D-181 slice 5b — debounce window (ms) for the Active section's
   *  bus-delta-driven re-list. The delay both coalesces a burst of
   *  `execution` deltas into one `execution.active` snapshot AND lets the
   *  server's synchronous `registerRun` settle before the snapshot is taken:
   *  the engine emits the `start` op (execute-handler) BEFORE the run is
   *  inserted into the in-flight registry, so a `start`-triggered snapshot can
   *  race ahead of the insertion and miss the run until the debounce expires.
   *  (Queue membership — a call entering/leaving a lane queue mid-run — now has
   *  its own `queued` / `slot_acquired` deltas from the governor, slice-4
   *  follow-up #2, so the section is fully live off the bus; the only remaining
   *  race the debounce covers is the run-level `start`-before-`registerRun`
   *  window.) Default 250ms; `<= 0` refreshes immediately (tests). */
  activeRefreshDebounceMs?: number;
  /** D-186 Slice C — the live "Active passes" section. Wired together: when
   *  `grantsListCaller` is present the section renders and `grantsRevokeCaller`
   *  drives its Revoke button (absent ⇒ the list is read-only). */
  grantsListCaller?: RunsSessionGrantListCaller;
  grantsRevokeCaller?: RunsSessionGrantRevokeCaller;
  /** D-402 slice F5 (§7.9) — "Stop allowing" on a run that ran without asking under an "Always": ends
   *  everything that caller may do with the recipe (`collection.contract.stopAllowing`). Absent ⇒ the
   *  run's page says where to end it instead. */
  stopAllowingCaller?: (args: { caller: PreapprovalCaller; recipe_id: string }) => Promise<{ ended: StopAllowingResult }>;
  /** D-410 slice 4b (§17.1) — "Turn off Always allow" on a run that ran without asking under its trigger's
   *  pre-approval: ends it now (`collection.contract.revokeTriggerPreapproval`), as the Contracts page's does. Absent ⇒
   *  the run's page says where to end it instead. */
  endTriggerPreapprovalCaller?: (args: { id: string }) => Promise<unknown>;
  /** Backs the Recipe filter combobox (★ ref-picker). */
  recipeNamesCaller?: RunsRecipeNamesCaller;
  initialRunId?: string;
  /** Keep the shell router's cached hash aligned with successful in-page
   *  history writes, which do not emit hashchange. */
  onHashSync?: (hash: string) => void;
  onDesktopHistoryChange?: (visible: boolean) => void;
  /** Originating reviewed Chat action for an exact-run drill-down. Bound to
   * `initialRunId`; selecting another run intentionally drops this context. */
  chatReturn?: ChatPlanAddress;
  receptionReturn?: string;
  workspaceReturn?: RunReviewWorkspace;
  /** R24 follow-on — pre-select the Recipe filter from a `#logs/recipe/<recipe_id>`
   *  deep link (the recipe detail's "View runs in Logs" link), so the History
   *  view opens already scoped to that recipe's runs. Seeds `filters.recipe_id`;
   *  the first feed load queries it and the ref-picker shows it selected. The
   *  shell remounts on a hash change, so it is fixed for one mount. */
  initialRecipeId?: string;
  /** `#logs/contract/<contract_id>`, from "Recent activity" on that contract's page: History opens on what it started. */
  initialContractId?: string;
  contractNamesCaller?: RunsContractNamesCaller;
  searchReturnHash?: string;
  searchReview?: RunSearchReview;
  /** R17 — which view to mount. `'logs'` (default) = History table + the capped
   *  Active peek-strip; `'active'` = the full operator console (uncapped Active
   *  + lanes + passes) reached via the `#logs/active` deep link. The shell
   *  remounts the route on a `#logs` ↔ `#logs/active` hash change, so the view
   *  is fixed for the lifetime of one mount. */
  initialView?: 'logs' | 'active';
  now?: () => number;
  subscribe?: BroadcastSubscriber['on'];
}

export interface RunsLoadErrors {
  feed?: string;
  detail?: string;
  active?: string;
  /** D-186 Slice C — the "Active passes" list error. */
  grants?: string;
}

export type RunOutcomeTone =
  | 'positive'
  | 'attention'
  | 'danger'
  | 'neutral';

export interface RunOutcomeAction {
  readonly href: string;
  readonly label: string;
}

export interface RunRecordWarning {
  readonly code: RunDegradation;
  readonly message: string;
}

export interface RunOutcomeSummary {
  readonly tone: RunOutcomeTone;
  readonly title: string;
  readonly detail: string;
  readonly nextStep?: string;
  readonly action?: RunOutcomeAction;
  readonly recordWarnings: ReadonlyArray<RunRecordWarning>;
  /** D-237 P2 yield, read at the one surface that can contradict the status.
   *  Absent whenever the tally says nothing worth saying — see
   *  {@link projectRunYieldNotice}. */
  readonly yieldNotice?: RunYieldNotice;
}

/** `all-refused` is the run that finished clean having accomplished nothing;
 *  `partial-failure` is the same shape, smaller, and deliberately quieter;
 *  `stopped` is a run a step's `stop_when` ended early, as it was written to. */
export type RunYieldNoticeKind = 'all-refused' | 'partial-failure' | 'stopped';

export interface RunYieldNotice {
  readonly kind: RunYieldNoticeKind;
  readonly message: string;
  /** D-410 slice 1c — each item refused at its record, at most `REFUSED_ITEMS_SHOWN`: what is wrong, its fix, and the
   *  record to open when it is one of Recued's own Records (§17.1). */
  readonly refused?: readonly RunRefusedItem[];
}

/** D-410 slice 1c — one refused item, as the run's page lists it: the need's own words and link
 *  (`recordNeedStep`), so the run's page, its dialog and the chat cannot disagree on where a record is fixed. */
export interface RunRefusedItem {
  readonly words: string;
  readonly fix: string;
  readonly link?: { readonly text: string; readonly href: string };
}

/** D-410 slice 1c — how many refused items the run's page lists one by one. */
const REFUSED_ITEMS_SHOWN = 10;

/** D-410 slice 1c — "the payee is not the bill's": a refusal's words as the run's line quotes them. */
const quotedRefusal = (words: string): string => {
  const trimmed = words.trim().replace(/\.$/u, '');
  return trimmed.length > 0 ? `${trimmed[0]!.toLowerCase()}${trimmed.slice(1)}` : trimmed;
};

export type RunAffectedItemRelationship =
  | 'involved'
  | 'derived'
  | 'action';

export type RunAffectedItemResolution =
  | 'exact'
  | 'resolve-source'
  | 'fallback';

export interface RunAffectedItem {
  readonly entityId: string;
  readonly collection: string;
  readonly recordId: string;
  readonly title: string;
  readonly relationship: RunAffectedItemRelationship;
  readonly relationshipLabel: string;
  readonly resolution: RunAffectedItemResolution;
  readonly href: string;
  readonly actionLabel: string;
}

export interface RunsRoute {
  getRunPageContext(): RunPageContext | null;
  getRuns(): ReadonlyArray<RunFeedRow>;
  getNextCursor(): ExecutionListCursor | null;
  getFilters(): RunsFilters;
  getSelectedRun(): RunDetail | null;
  getLoadErrors(): RunsLoadErrors;
  /** D-181 slice 5b — the current live Active snapshot. */
  getActiveEntries(): ReadonlyArray<ActiveExecutionEntry>;
  getLanes(): ReadonlyArray<LaneStatus>;
  /** D-186 Slice C — the current live "Active passes" snapshot. */
  getSessionGrants(): ReadonlyArray<SessionGrantView>;
  refresh(): Promise<void>;
  /** D-181 slice 5b — re-fetch the `execution.active` snapshot. */
  refreshActive(): Promise<void>;
  /** D-186 Slice C — re-fetch the `session_grant.list` snapshot. */
  refreshGrants(): Promise<void>;
  whenLoaded(): Promise<void>;
  setFilters(filters: Partial<RunsFilters>): Promise<void>;
  loadMore(): Promise<void>;
  openRun(run_id: string): Promise<void>;
  closeRun(): void;
  /** D-181 slice 5b — owner live-control over the long-op governor. */
  killRun(run_id: string): Promise<void>;
  cancelCall(queued_call_id: string): Promise<void>;
  promoteCall(queued_call_id: string): Promise<void>;
  /** D-186 Slice C — revoke one active session grant (expire it early). */
  revokeGrant(contract_id: string): Promise<void>;
  /** Owner control/revocation write still awaiting its source-server result. */
  hasInFlightWork(): boolean;
  /** Contextual shell guard for run controls that cannot be recalled. */
  inFlightWorkPrompt(): string | null;
  dispose(): void;
}

const LOGS_RUN_CONTEXT_GRID_SELECTOR =
  `[${LOGS_ROUTE_DETAIL_ATTR}]:has(> .logs-run-header):not(:has(.logs-run-summary details[open]))`;
const REVIEW_RECORDED_ITEMS_ACTION = 'review-recorded-items';
const RECORDED_ITEMS_ID = 'logs-recorded-items';
const RECORDED_ITEMS_TITLE_ID = 'logs-affected-title';

const LOGS_ROUTE_STYLES = `
[${LOGS_ROUTE_HOST_ATTR}] {
  /* Inherit the shell's light/dark tokens instead of hard-pinning light
     values, which left inner --bg/--surface-sunk elements dark-on-dark
     in dark mode (visual-UX review). */
  max-width: var(--wc-content-max, 1080px);
  margin: 0 auto;
  padding: 16px;
  color: var(--fg);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-page-header { display: contents; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-header {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 14px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-title {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  margin-bottom: 18px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-heading,
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-source {
  min-width: 0;
  max-width: 100%;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 16px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-heading .logs-title {
  font-size: 24px;
  line-height: 1.3;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-source {
  margin-left: auto;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-source:not(:has(> *)) { display: none; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-search-review {
  min-width: 0; margin-bottom: 18px; padding: 14px; border: 1px solid var(--border); border-radius: 10px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-search-review p { margin: 0 0 8px; overflow-wrap: anywhere; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-search-review-buttons { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
:is([${LOGS_ROUTE_CHAT_RETURN_ATTR}], [data-logs-workspace-return], [data-logs-reception-return]) {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.4;
}
:is([${LOGS_ROUTE_CHAT_RETURN_ATTR}], [data-logs-workspace-return], [data-logs-reception-return]) > span {
  min-width: 0;
  max-width: 30ch;
  overflow-wrap: anywhere;
}
:is([${LOGS_ROUTE_CHAT_RETURN_ATTR}], [data-logs-workspace-return], [data-logs-reception-return]) a {
  box-sizing: border-box;
  min-height: 44px;
  max-width: 100%;
  flex: 0 1 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
  color: var(--accent);
  font-weight: 680;
  text-decoration: none;
  text-align: center;
  overflow-wrap: anywhere;
}
:is([${LOGS_ROUTE_CHAT_RETURN_ATTR}], [data-logs-workspace-return], [data-logs-reception-return]) a:hover,
:is([${LOGS_ROUTE_CHAT_RETURN_ATTR}], [data-logs-workspace-return], [data-logs-reception-return]) a:focus-visible {
  background: var(--accent-weak);
}
[${LOGS_ROUTE_HOST_ATTR}] a,
[${LOGS_ROUTE_HOST_ATTR}] .logs-inline-link {
  color: var(--accent);
  font-size: 13px;
  text-decoration: none;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-inline-link,
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links a,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta a {
  box-sizing: border-box;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  padding: 4px 2px;
  border-radius: 5px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-inline-link:hover,
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links a:hover,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta a:hover {
  background: var(--accent-weak);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-inline-link:focus-visible,
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links a:focus-visible,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-section-note {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.5;
  margin: 4px 0 14px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-view-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
  margin-bottom: 18px;
  width: fit-content;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 8px);
  background: var(--surface);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-view-nav a {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  padding: 8px 16px;
  border-radius: var(--wc-radius, 6px);
  color: var(--muted);
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-view-nav a[aria-current="page"] {
  background: var(--accent-weak);
  color: var(--accent);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-view-nav a:hover { background: var(--surface-subtle); }
[${LOGS_ROUTE_HOST_ATTR}] .logs-view-nav a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 24px;
  margin-block-end: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-overview > .logs-page-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  min-width: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-overview :is(.logs-header, .logs-view-nav) {
  margin: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-overview .logs-title { font-size: 24px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-head h2 { margin: 0; font-size: 16px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-count { margin: 0; color: var(--muted); font-size: 12px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-caption {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  margin-inline-start: auto;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-panel {
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 8px);
  background: var(--surface);
  padding: 10px 12px;
  margin-bottom: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-draft { margin: 8px 0 0; color: var(--muted); font-size: 12px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-outcome-note {
  display: block;
  margin-top: 5px;
  max-width: 26ch;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.45;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-overview > .logs-page-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-block-end: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-overview :is(.logs-header, .logs-view-nav) { margin: 0; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-views {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  margin-block-end: 12px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 8px);
  background: var(--surface-sunk);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-views .logs-button {
  min-height: 44px;
  justify-content: center;
  border-color: transparent;
  background: transparent;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-views .logs-button[aria-pressed="true"] {
  border-color: var(--border);
  background: var(--surface);
  color: var(--fg);
}
.logs-active-layout[data-recued-logs-active-pane="work"] > [${LOGS_ROUTE_PASSES_ATTR}],
.logs-active-layout[data-recued-logs-active-pane="passes"] > [${LOGS_ROUTE_ACTIVE_ATTR}] {
  display: none;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  gap: 4px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface-sunk);
  padding: 3px;
  margin: 0 0 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-summary > :is(span, button) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 2px 6px;
  min-width: 0;
  padding-inline: 4px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-summary strong { font-size: 13px; color: var(--fg); }
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-summary .logs-button {
  color: var(--accent);
  min-height: 44px;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-summary .logs-button strong { color: inherit; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-work-group { margin-top: 12px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-work-group h3 { margin: 0 0 7px; font-size: 14px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-work-state {
  display: inline-flex;
  min-height: 24px;
  align-items: center;
  font-size: 12px;
  font-weight: 650;
  color: var(--accent);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-controls .logs-button {
  min-height: 44px;
}
@media (max-width: 860px) {
  [${LOGS_ROUTE_HOST_ATTR}] [${LOGS_ROUTE_ACTIVE_ROW_ATTR}][data-entry-kind="queued-call"] {
    grid-template-columns: minmax(0, 1fr);
  }
  [${LOGS_ROUTE_HOST_ATTR}] [${LOGS_ROUTE_ACTIVE_ROW_ATTR}][data-entry-kind="queued-call"] .logs-active-controls {
    justify-content: flex-start;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-active-head .logs-button,
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-head .logs-button,
  [${LOGS_ROUTE_HOST_ATTR}] .logs-panel > .logs-button { min-height: 44px; }
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-intent {
  margin: 6px 0 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-active-control-note {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.4;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-panel {
  min-width: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-results,
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-list { display: contents; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(312px, 33%, 372px);
  align-items: start;
  gap: 20px;
  margin-block-start: 18px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview > .logs-history-list {
  display: block;
  min-width: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-actions { display:inline-flex; align-items:center; gap:6px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-preview-trigger { min-height:36px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-preview-trigger[aria-current="true"] { color:var(--accent); background:var(--accent-weak); }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview .logs-table { table-layout:fixed; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview th:nth-child(2) { width:8rem; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview th:nth-child(3) { width:27%; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-layout--preview th:last-child { width:136px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] {
  position:sticky; inset-block-start:12px; min-width:0;
  display:flex; flex-direction:column; max-block-size:clamp(220px,calc(100dvh - 104px),620px);
  border:1px solid var(--border); border-radius:var(--wc-radius-lg,12px); background:var(--surface);
}
[${LOGS_HISTORY_PREVIEW_ATTR}] > header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas:
    "title title close"
    "identity review review";
  align-items: center;
  gap: 2px 8px;
  padding: 10px 14px 6px;
  border-bottom: 1px solid var(--border);
}
[${LOGS_HISTORY_PREVIEW_ATTR}] h2 {
  grid-area: title;
  min-width: 0;
  margin:0; font-size:16px; line-height:1.3; overflow-wrap:anywhere; overflow:hidden;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2;
}
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-id {
  grid-area: identity;
  min-width: 0;
  margin:0; color:var(--muted); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
}
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-close {
  grid-area: close;
  justify-self: end;
  display:grid; place-items:center; width:36px; min-height:36px; padding:0;
}
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-close svg { width:16px; height:16px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-body {
  min-height:0; overflow:auto; padding:14px; scrollbar-width:thin; font-size:13px; line-height:1.5; overflow-wrap:anywhere;
}
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-body p { margin:0 0 8px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-outcome-title { margin:0 0 4px; font-size:14px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-facts {
  display:grid; grid-template-columns:auto minmax(0,1fr); gap:6px 12px; align-items:baseline; margin:12px 0 0;
}
[${LOGS_HISTORY_PREVIEW_ATTR}] dt { color:var(--muted); }
[${LOGS_HISTORY_PREVIEW_ATTR}] dd { min-width:0; margin:0; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-reason { margin-top:12px; border-top:1px solid var(--border); padding-top:10px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-reason p { margin:4px 0 0; color:var(--fg-muted); white-space:pre-wrap; }
[${LOGS_HISTORY_PREVIEW_ATTR}] :is(h2,.logs-preview-body):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
[${LOGS_HISTORY_PREVIEW_ATTR}] .logs-preview-full {
  grid-area: review;
  justify-self: end;
  display:inline-flex; align-items:center; min-height:36px; text-decoration:none; color:var(--accent); font-weight:650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] :is(.logs-filter-fields, .logs-filter-advanced-fields) {
  display: grid;
  gap: 8px;
  min-width: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-fields {
  flex: 1 0 min(300px, 100%);
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-fields:has(> :nth-child(3)) {
  grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-advanced-fields {
  grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr));
  padding-block-start: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-more[open] { flex: 1 0 100%; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-panel .logs-button { min-height: 40px; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-more summary {
  box-sizing: border-box;
  width: fit-content;
  list-style: none;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-more summary::-webkit-details-marker { display: none; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-more summary::after {
  content: "";
  width: 5px;
  height: 5px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: translateY(-1px) rotate(45deg);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-more[open] summary::after {
  transform: translateY(1px) rotate(225deg);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-count {
  padding: 0 5px;
  border-radius: 10px;
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 11px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-filter-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: start;
  gap: 6px 8px;
  min-width: 0;
  max-width: 100%;
  font-size: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary > details {
  min-width: 0;
  max-width: 100%;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary:has(> details[open]) { flex-basis: 100%; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary > details[open] { flex: 1 1 min(250px, 100%); }
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary > p {
  flex-basis: 100%;
  order: 1;
  margin: 0;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary > p:empty { position: absolute; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary summary {
  cursor: pointer;
  min-height: 44px;
  box-sizing: border-box;
  padding: 12px 8px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
  font-size: 13px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary textarea {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  margin-top: 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font: 12px/1.5 var(--mono, monospace);
  resize: vertical;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary :is(summary, textarea):focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-field {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 12px;
  color: var(--muted);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-select {
  min-width: 0;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  padding: 7px 9px;
  font: inherit;
  font-size: 13px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  padding: 7px 10px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-button > svg { flex-shrink: 0; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-button--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-button:disabled,
[${LOGS_ROUTE_HOST_ATTR}] .logs-button[aria-disabled="true"] {
  cursor: not-allowed;
  opacity: .65;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-table thead th {
  text-align: left;
  padding: 6px 10px;
  font-size: 11px;
  font-weight: 650;
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-table td {
  padding: 8px 10px;
  vertical-align: top;
  border-bottom: 1px solid var(--border-subtle);
}
[${LOGS_ROUTE_ROW_ATTR}] {
  cursor: pointer;
}
[${LOGS_ROUTE_ROW_ATTR}][data-selected="true"] {
  background: var(--surface-sunk, var(--surface));
}
/* Risk marker: an inset rule on the first cell (border-left on a collapsed
   table cell is unreliable; an inset box-shadow paints cleanly). */
[${LOGS_ROUTE_ROW_ATTR}][data-risk="blocked"] td:first-child {
  box-shadow: inset 2px 0 0 var(--danger);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-title {
  min-width: 0;
  display: block;
  font-weight: 650;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-sub {
  min-width: 0;
  display: block;
  margin-top: 2px;
  color: var(--muted);
  font-size: 11px;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-status,
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-policy {
  display: table-cell;
  flex-wrap: wrap;
  gap: 6px 8px;
  align-items: center;
  justify-content: flex-start;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cell-open {
  text-align: right;
  white-space: nowrap;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-open {
  min-width: 36px;
  min-height: 36px;
  padding: 2px 9px;
  font-size: 14px;
  line-height: 1.2;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-width: 0;
  max-width: 100%;
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links a,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta a,
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-meta > span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
/* R17 — Status / Policy = single color-coded chips (near-monochrome: one
   accent, one danger). The ok tone keeps the default fg; the rest tint. */
[${LOGS_ROUTE_STATUS_ATTR}],
[${LOGS_ROUTE_POLICY_ATTR}] {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fg);
  font-size: 12px;
  font-weight: 650;
}
[${LOGS_ROUTE_STATUS_ATTR}][data-tone="off"],
[${LOGS_ROUTE_POLICY_ATTR}][data-tone="off"] {
  color: var(--danger);
}
[${LOGS_ROUTE_STATUS_ATTR}][data-tone="accent"],
[${LOGS_ROUTE_POLICY_ATTR}][data-tone="accent"] {
  color: var(--accent);
}
[${LOGS_ROUTE_STATUS_ATTR}][data-tone="neutral"],
[${LOGS_ROUTE_POLICY_ATTR}][data-tone="neutral"] {
  color: var(--muted);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-glyph {
  min-width: 1.5em;
  font-weight: 800;
  text-align: center;
}
[${LOGS_ROUTE_DETAIL_ATTR}] {
  --logs-review-columns: minmax(0, 1.5fr) minmax(260px, 1fr);
  --logs-review-gap: 20px;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 8px);
  background: var(--surface);
  padding: clamp(12px, 2vw, 24px);
}
[${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-header,
[${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-header-title { display: contents; }
[${LOGS_ROUTE_DETAIL_ATTR}] h2,
[${LOGS_ROUTE_DETAIL_ATTR}] h3 {
  margin: 0 0 8px;
  font-size: 15px;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_DETAIL_ATTR}] h2 {
  font-size: 22px;
  line-height: 1.3;
}
[${LOGS_ROUTE_DETAIL_ATTR}] h3 {
  margin-top: 18px;
  font-size: 15px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-back {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-bottom: 2px;
  color: var(--accent);
  text-decoration: none;
  font-weight: 650;
  font-size: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-back:focus-visible,
[${LOGS_ROUTE_HOST_ATTR}] .logs-technical > summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
  border-radius: 4px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-context {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin: 18px 0 24px;
  padding: 14px 16px;
  border-radius: var(--wc-radius, 6px);
  background: var(--surface-subtle);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-context > div { min-width: 0; }
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-context dt {
  color: var(--muted);
  font-size: 12px;
  margin-bottom: 5px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-context dd {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-run-id {
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
  margin: 4px 0 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-grid,
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-primary,
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-evidence {
  display: grid;
  align-content: start;
  gap: 14px;
  min-width: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-evidence-section {
  min-width: 0;
  margin: 0;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-evidence-section > h3 {
  margin: 0 0 10px;
  font-size: 14px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-evidence-section > .logs-detail-row {
  margin: 10px 0 0;
  line-height: 1.5;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-evidence-section > .logs-detail-row:first-of-type {
  border-top: 0;
  padding-top: 0;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-review-primary > [${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] {
  margin: 0;
  padding: 16px;
}
[${LOGS_ROUTE_DETAIL_ATTR}] > .logs-review-grid { margin-block-start: 16px; }
[${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}
[${LOGS_ROUTE_DETAIL_ATTR}] > .logs-run-actions {
  margin-block-start: 16px;
  padding-block-start: 12px;
  border-top: 1px solid var(--border);
}
[${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-actions .logs-button {
  box-sizing: border-box;
  min-height: 44px;
  max-width: 100%;
}
[${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-actions > [${LOGS_ROUTE_ERROR_ATTR}] {
  flex-basis: 100%;
  order: 1;
  margin: 0;
  overflow-wrap: anywhere;
}
@media (min-width: 960px) {
  [${LOGS_ROUTE_HOST_ATTR}] .logs-review-grid-with-items {
    grid-template-columns: var(--logs-review-columns);
    align-items: start;
    gap: var(--logs-review-gap);
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-review-grid:not(.logs-review-grid-with-items) > .logs-review-evidence {
    grid-template-columns: var(--logs-review-columns);
    align-items: start;
    gap: var(--logs-review-gap);
  }
}
@media (max-width: 700px) {
  [${LOGS_ROUTE_HOST_ATTR}] .logs-run-context {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 16px;
    padding: 12px;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-review-source {
    width: 100%;
    margin-left: 0;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-review-source > aside {
    justify-content: space-between;
  }
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-technical {
  margin-top: 24px;
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-technical > summary {
  min-height: 44px;
  padding: 12px 0;
  box-sizing: border-box;
  cursor: pointer;
  font-weight: 650;
  font-size: 14px;
}
[${LOGS_ROUTE_HOST_ATTR}] :is(.logs-technical-overview, .logs-technical-run, .logs-technical-gateway) {
  display: contents;
}
[${LOGS_ROUTE_HOST_ATTR}] a.logs-affected-action,
[${LOGS_ROUTE_HOST_ATTR}] .logs-row-links a {
  font-family: inherit;
  font-size: 13px;
  text-decoration: none;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-confirmed-change button {
  box-sizing: border-box;
  min-height: 44px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius, 6px);
  background: var(--surface);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-confirmed-change button:hover {
  background: var(--surface-subtle);
  border-color: var(--border-strong);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-confirmed-change button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-confirmed-change button:disabled {
  opacity: .65;
  cursor: not-allowed;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-technical-note {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

[${LOGS_ROUTE_OUTCOME_ATTR}] {
  margin: 10px 0 12px;
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--fg);
  border-radius: 7px;
  background: var(--surface-sunk, var(--surface));
}
[${LOGS_ROUTE_OUTCOME_ATTR}]:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
[${LOGS_ROUTE_OUTCOME_ATTR}][data-tone="attention"] {
  border-left-color: var(--accent);
}
[${LOGS_ROUTE_OUTCOME_ATTR}][data-tone="danger"] {
  border-left-color: var(--danger);
}
[${LOGS_ROUTE_OUTCOME_ATTR}][data-tone="neutral"] {
  border-left-color: var(--muted);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-label {
  margin: 0 0 3px;
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .04em;
  text-transform: uppercase;
}
[${LOGS_ROUTE_OUTCOME_ATTR}] .logs-outcome-title {
  margin: 0;
  color: var(--fg-strong, var(--fg));
  font-size: 16px;
  line-height: 1.3;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-copy,
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-next {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.45;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-next {
  color: var(--fg);
}
/* D-237 P2 yield notice. The all-refused case contradicts a green status, so it
   is given the accent rule the outcome section itself uses for attention; the
   partial case states a fact and stays muted, because a rule down the side of
   every run that dropped 3 of 400 items is a rule nobody reads. */
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-yield {
  margin: 7px 0 0;
  padding: 6px 0 6px 9px;
  border-left: 3px solid var(--muted);
  color: var(--fg);
  font-size: 13px;
  line-height: 1.45;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-yield[${LOGS_ROUTE_YIELD_ATTR}="all-refused"] {
  border-left-color: var(--accent);
  font-weight: 600;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-action {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  margin-top: 7px;
  padding: 0 9px;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--surface);
  font-weight: 680;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-action:hover,
[${LOGS_ROUTE_HOST_ATTR}] .logs-outcome-action:focus-visible {
  border-color: var(--accent);
  background: var(--accent-weak);
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] {
  margin: 0 0 14px;
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] h3 {
  margin: 0;
  font-size: 14px;
}
#${RECORDED_ITEMS_TITLE_ID} {
  scroll-margin-block-start: 8px;
}
#${RECORDED_ITEMS_TITLE_ID}:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-intro,
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-empty {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.45;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-list {
  display: grid;
  gap: 8px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px 12px;
  align-items: center;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-copy {
  min-width: 0;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-title {
  display: flex;
  flex-wrap: wrap;
  gap: 5px 8px;
  align-items: baseline;
  font-size: 13px;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-relationship {
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: .03em;
  text-transform: uppercase;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-reference,
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-fallback {
  display: block;
  margin-top: 3px;
  overflow-wrap: anywhere;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.35;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-action {
  box-sizing: border-box;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 9px;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--surface);
  font-weight: 680;
  text-align: center;
}
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-action:hover,
[${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-action:focus-visible {
  border-color: var(--accent);
  background: var(--accent-weak);
}
[${LOGS_ROUTE_OUTCOME_ATTR}] > [${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] {
  margin: 9px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
}
[${LOGS_ROUTE_OUTCOME_ATTR}] .logs-affected-list { margin: 0; }
[${LOGS_ROUTE_OUTCOME_ATTR}]:not(:has(> .logs-outcome-action)) :is(.logs-affected-action, .logs-review-recorded-items) {
  color: var(--on-accent);
  background: var(--accent);
  border-color: var(--accent);
}
[${LOGS_ROUTE_OUTCOME_ATTR}]:not(:has(> .logs-outcome-action)) :is(.logs-affected-action, .logs-review-recorded-items):is(:hover, :focus-visible) {
  color: var(--accent);
  background: var(--surface);
}
[${LOGS_ROUTE_OUTCOME_ATTR}] .logs-review-recorded-items {
  box-sizing: border-box;
  min-height: 44px;
  margin-block-start: 9px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-detail-row {
  min-width: 0;
  border-top: 1px solid var(--border-subtle);
  padding-top: 8px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_DEGRADED_ATTR}],
[${LOGS_ROUTE_REDACTED_IO_ATTR}],
[${LOGS_ROUTE_EMPTY_ATTR}],
[${LOGS_ROUTE_ERROR_ATTR}] {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_DEGRADED_ATTR}] {
  border-left: 2px solid var(--accent);
  padding-left: 8px;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-record-warnings {
  margin-top: 9px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-record-warnings strong {
  font-weight: 680;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-record-warnings ul {
  display: grid;
  gap: 2px;
  margin: 3px 0 0;
  padding-left: 18px;
  font-weight: 400;
}
@media (max-width: 560px) {
  [${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-row {
    grid-template-columns: minmax(0, 1fr);
  }
  [${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}] .logs-affected-action {
    width: 100%;
  }
}
[${LOGS_ROUTE_ERROR_ATTR}] {
  border-left: 2px solid var(--danger);
  padding-left: 8px;
  color: var(--danger);
}
[${LOGS_ROUTE_EMPTY_ATTR}],
[${LOGS_ROUTE_REDACTED_IO_ATTR}] {
  color: var(--muted);
}
[${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] .logs-trace-title {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-gateway-columns { display: none; }
[${LOGS_ROUTE_ACTIVE_ATTR}],
[${LOGS_ROUTE_PASSES_ATTR}] {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  padding: 12px;
  margin-bottom: 14px;
}
[data-recued-webclient-content]:has(> [${LOGS_ROUTE_HOST_ATTR}] .logs-history-list--sticky) {
  overflow-anchor: none;
}
[data-recued-webclient-content]:has(> [${LOGS_ROUTE_HOST_ATTR}] .logs-history-list--sticky [${LOGS_ROUTE_ROW_ATTR}] :focus) {
  scroll-padding-block-start: calc(var(--logs-history-toolbar-block-size, 44px) + var(--logs-history-columns-block-size, 0px) + 8px);
  /* A row revealed at the bottom clears the edge as one at the top clears the header: flush with it, the scroll's
     whole pixel cut up to half a pixel off a row whose edge the fonts made fractional (the M1 Max's, 2026-12-13). */
  scroll-padding-block-end: 8px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-list--sticky {
  display: block;
  min-width: 0;
}
.logs-history-list--sticky > .logs-history-head {
  position: sticky;
  inset-block-start: 0;
  z-index: 3;
  box-sizing: border-box;
  min-height: 44px;
  gap: 4px 8px;
  padding-block: 3px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface);
}
.logs-history-actions > button { flex-shrink: 0; }
.logs-history-refresh-error {
  min-width: 0;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-history-refresh-error p {
  margin: 0;
  font-size: 12px;
  line-height: 1.35;
}
@media ${LOGS_DESKTOP_MEDIA} {
  .logs-history-list--sticky .logs-table thead {
    position: sticky;
    inset-block-start: var(--logs-history-toolbar-block-size, 44px);
    z-index: 2;
    background: var(--surface);
    box-shadow: 0 1px 0 var(--border);
  }
  [data-recued-webclient-content]:has(> [${LOGS_ROUTE_HOST_ATTR}] > .logs-review-header--sticky) {
    scroll-padding-block-start: calc(var(--logs-review-header-block-size, 62px) + 8px);
  }
  [${LOGS_ROUTE_HOST_ATTR}] > .logs-review-header--sticky {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    padding-block: 6px;
    background: var(--surface);
    box-shadow: 0 1px 0 var(--border);
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-review-header--sticky .logs-back {
    margin-block-end: 0;
  }
  [${LOGS_ROUTE_DETAIL_ATTR}] .logs-run-header:has(> .logs-run-actions details[open]) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    column-gap: var(--wc-space-lg, 24px);
  }
  .logs-run-header > .logs-run-header-title {
    display: block;
    min-width: 0;
    grid-area: 1 / 1;
  }
  .logs-run-header h2 { margin-block-end: 4px; }
  .logs-run-header > [${LOGS_ROUTE_OUTCOME_ATTR}] {
    grid-area: 2 / 1;
    min-width: 0;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-run-header > .logs-run-actions {
    grid-area: 1 / 2;
    justify-content: flex-end;
  }
  .logs-run-header:has(> .logs-run-actions details[open]) > .logs-run-actions {
    grid-area: 1 / 2 / span 2;
    inline-size: min(26rem, 34vw);
  }

  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} {
    display: grid;
    grid-template-columns: var(--logs-review-columns);
    align-items: start;
    column-gap: var(--logs-review-gap);
  }
  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} > :not(.logs-run-header, .logs-run-context) { grid-column: 1 / -1; }
  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} .logs-run-header > [${LOGS_ROUTE_OUTCOME_ATTR}] { margin-block-end: 0; }
  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} > .logs-run-context {
    grid-area: 2 / 2;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: baseline;
    gap: 7px 14px;
    margin: 10px 0 24px;
    padding: 12px 14px;
  }
  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} > .logs-run-context > div { display: contents; }
  ${LOGS_RUN_CONTEXT_GRID_SELECTOR} > .logs-run-context dt { margin: 0; }

  .logs-technical[open] .logs-technical-overview {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: max-content 1fr;
    grid-template-areas: "note run" "gateway run";
    align-items: start;
    gap: 10px var(--logs-review-gap);
    margin: 5px 0 14px;
    min-width: 0;
  }
  .logs-technical[open] .logs-technical-note {
    grid-area: note;
    margin: 0;
  }
  .logs-technical[open] .logs-technical-gateway {
    display: block;
    grid-area: gateway;
    min-width: 0;
  }
  .logs-technical[open] .logs-technical-gateway > h3 { margin: 0 0 5px; }
  .logs-technical[open] .logs-technical-run {
    display: grid;
    grid-area: run;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 6px 12px;
    min-width: 0;
    padding: 10px 12px;
    border-radius: var(--wc-radius, 6px);
    background: var(--surface-subtle);
  }
  .logs-technical[open] .logs-technical-run > :is(.logs-detail-meta, .logs-detail-row) { grid-column: 1 / -1; }
  .logs-technical[open] .logs-technical-run > :is(div, p),
  .logs-technical[open] .logs-technical-gateway > p { margin: 0; }
  .logs-technical[open] :is(.logs-technical-run, .logs-technical-gateway) > .logs-detail-row {
    border: 0;
    padding: 0;
  }

  .logs-technical[open] :is(.logs-gateway-columns, [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] > .logs-detail-row) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 7rem minmax(0, 1.4fr);
    align-items: baseline;
    gap: 3px 16px;
  }
  .logs-technical[open] .logs-gateway-columns {
    padding-block: 6px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 650;
    letter-spacing: .04em;
    text-transform: uppercase;
  }
  [${LOGS_ROUTE_HOST_ATTR}]:has(> .logs-review-header--sticky) .logs-gateway-trace > .logs-gateway-columns {
    position: sticky;
    inset-block-start: var(--logs-review-header-block-size);
    z-index: 1;
    background: var(--surface);
    box-shadow: 0 1px 0 var(--border);
  }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] { gap: 0; }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] > .logs-detail-row {
    box-sizing: border-box;
    min-height: 34px;
    padding-block: 7px;
  }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] .logs-trace-title { display: contents; }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] .logs-detail-meta {
    gap: 4px 10px;
    margin: 0;
  }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] :is(.logs-trace-title > strong, .logs-detail-meta > span) {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .logs-technical[open] [${LOGS_ROUTE_GATEWAY_TRACE_ATTR}] > li > :is([data-local-mutation-receipt], [data-trigger-preapproval]) {
    grid-column: 1 / -1;
  }

  [${LOGS_ROUTE_HOST_ATTR}] > .logs-active-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr);
    align-items: start;
    gap: var(--wc-space-lg, 24px);
  }
  [${LOGS_ROUTE_HOST_ATTR}] > .logs-active-layout > section {
    min-width: 0;
    padding: 16px;
    border-radius: var(--wc-radius-lg, 14px);
  }
  [${LOGS_ROUTE_HOST_ATTR}] > .logs-active-layout > :only-child {
    grid-column: 1 / -1;
  }
}
[${LOGS_ROUTE_ACTIVE_ATTR}] .logs-active-head,
[${LOGS_ROUTE_PASSES_ATTR}] .logs-active-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
[${LOGS_ROUTE_ACTIVE_ATTR}] h2,
[${LOGS_ROUTE_PASSES_ATTR}] h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
[${LOGS_ROUTE_LANES_ATTR}] {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-bottom: 4px;
  color: var(--muted);
  font-size: 12px;
}
[${LOGS_ROUTE_LANES_ATTR}] .logs-lane {
  min-width: 0;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_LANES_ATTR}] .logs-lane[data-saturated="true"] {
  color: var(--fg);
  font-weight: 650;
}
[${LOGS_ROUTE_ACTIVE_ATTR}] .logs-active-feed,
[${LOGS_ROUTE_PASSES_ATTR}] .logs-active-feed {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}],
[${LOGS_ROUTE_PASS_ROW_ATTR}] {
  min-width: 0;
  border: 1px solid var(--border);
  border-left: 2px solid var(--accent);
  border-radius: 8px;
  background: var(--surface-sunk, var(--surface));
  padding: 10px;
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}] > div:first-child,
[${LOGS_ROUTE_PASS_ROW_ATTR}] > div:first-child {
  min-width: 0;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}][data-stalled="true"] {
  border-left-color: var(--danger);
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}] .logs-active-title,
[${LOGS_ROUTE_PASS_ROW_ATTR}] .logs-active-title {
  min-width: 0;
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}] .logs-active-meta,
[${LOGS_ROUTE_PASS_ROW_ATTR}] .logs-active-meta {
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}] .logs-active-meta > span,
[${LOGS_ROUTE_PASS_ROW_ATTR}] .logs-active-meta > span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_ACTIVE_ROW_ATTR}] .logs-active-controls,
[${LOGS_ROUTE_PASS_ROW_ATTR}] .logs-active-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-button--danger {
  border-color: var(--danger);
  color: var(--danger);
}
[${LOGS_ROUTE_PEEK_ATTR}] {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 8px);
  background: var(--surface);
}
[${LOGS_ROUTE_PEEK_ATTR}] > [${LOGS_ROUTE_ERROR_ATTR}] {
  margin: 8px 0;
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-peek-idle {
  margin: 10px 0;
  color: var(--muted);
  font-size: 13px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-peek-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-peek-totals {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding-block: 6px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-peek-count {
  font-size: 13px;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-peek-stalled {
  color: var(--danger);
  font-size: 12px;
  font-weight: 650;
}
[${LOGS_ROUTE_ERROR_CATEGORY_ATTR}],
[${LOGS_ROUTE_CLI_FAILURE_ATTR}] {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--danger);
  font-size: 12px;
  font-weight: 650;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cli-failure {
  color: var(--danger);
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cli-install {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 6px 0 0;
  min-width: 0;
  font-size: 12px;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cli-install code {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--surface-sunk);
  overflow-wrap: anywhere;
}
[${LOGS_ROUTE_HOST_ATTR}] .logs-cli-stderr {
  margin: 6px 0 0;
  padding: 8px;
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-word;
}
@media ${LOGS_COMPACT_HISTORY_MEDIA} {
  [${LOGS_ROUTE_HOST_ATTR}] .logs-filter-panel :is(.logs-button, .logs-select),
  [${LOGS_ROUTE_PEEK_ATTR}] .logs-inline-link,
  [${LOGS_ROUTE_HOST_ATTR}] .logs-run-summary :is(button, summary) {
    min-height: 44px;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-actions .logs-button svg { display: none; }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-cards {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
    min-width: 0;
    padding: 0 10px 8px;
    border: 1px solid var(--border);
    border-radius: var(--wc-radius-lg, 8px);
    background: var(--surface);
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-card[data-risk="blocked"] {
    border-inline-start: 2px solid var(--danger);
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-row-title-action {
    flex: 1 0 min(8ch, 100%);
    justify-content: flex-start;
    min-height: 44px;
    padding: 4px 1px;
    border: 0;
    background: transparent;
    color: var(--accent);
    text-align: start;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-row-title-action:is(:hover, :focus-visible) {
    text-decoration: underline;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-card-time {
    color: var(--muted);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-card-outcome {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    min-width: 0;
  }
  [${LOGS_ROUTE_HOST_ATTR}] .logs-card-outcome .logs-cell-outcome-note {
    max-width: none;
    overflow-wrap: anywhere;
  }
}
@media (max-width: 560px) {
  [${LOGS_ROUTE_HOST_ATTR}] .logs-history-overview > [${LOGS_ROUTE_PEEK_ATTR}],
  [${LOGS_ROUTE_HOST_ATTR}] .logs-filter-fields { flex-basis: 100%; }
}
`;

const STATUS_LABELS: Record<RunAnchorStatus, string> = {
  pending: 'pending',
  running: 'running',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
  killed: 'killed',
  in_doubt: 'in doubt',
  awaiting_approval: 'awaiting approval',
  // D-234 § 234.4 — waiting on ANOTHER OWNER, not on you. The wording carries
  // the whole difference: there is nothing here for you to approve.
  awaiting_peer: 'waiting on a peer',
};

// R17 — near-monochrome chip tone per status (one accent, one danger). Drives
// the color-coded Status chip; replaces the old per-status glyph. `ok` = the
// unremarkable settled-good state (fg), `off` = danger, `accent` = live /
// needs-attention, `neutral` = a benign stop.
type ChipTone = 'ok' | 'off' | 'accent' | 'neutral';

const STATUS_TONES: Record<RunAnchorStatus, ChipTone> = {
  pending: 'accent',
  running: 'accent',
  succeeded: 'ok',
  failed: 'off',
  cancelled: 'neutral',
  killed: 'off',
  in_doubt: 'accent',
  awaiting_approval: 'accent',
  // `accent` (live / needs attention), not `neutral`: the run is genuinely in
  // flight, just not on this server.
  awaiting_peer: 'accent',
};

const POLICY_LABELS: Record<PolicyResult, string> = {
  allowed: 'allowed',
  'approval-requested': 'approval requested',
  denied: 'denied',
  'released-after-approval': 'released after approval',
  blocked: 'blocked',
};

const POLICY_TONES: Record<PolicyResult, ChipTone> = {
  allowed: 'ok',
  'approval-requested': 'accent',
  denied: 'off',
  'released-after-approval': 'ok',
  blocked: 'off',
};

const ACTOR_LABELS: Record<Actor, string> = {
  user_self: 'You',
  contracted_user: 'Connected agent',
  system: 'System',
  anonymous: 'Anonymous visitor',
};

const DEGRADATION_MESSAGES: Record<RunDegradation, string> = {
  audit_unwritten: 'Recued could not save part of this run’s story.',
  provenance_incomplete:
    'Some links to what this run touched are missing.',
};

const APPROVAL_OUTCOME_LABELS: Record<RunApprovalOutcome, string> = {
  allow: 'Approved',
  deny: 'Denied',
  edit: 'Edited',
  dismiss: 'Dismissed',
  dismiss_unseen: 'Closed without looking',
};

type RunOutcomeCore = Omit<RunOutcomeSummary, 'recordWarnings'>;

const FAILED_CATEGORY_OUTCOMES: Record<
  HeavyOpErrorCategory,
  RunOutcomeCore
> = {
  timeout: {
    tone: 'danger',
    title: 'Run timed out',
    detail:
      'The run ran out of time before it finished. Earlier steps may already have changed things.',
    nextStep: 'Check the app or the data it touched before you try again.',
  },
  oom: {
    tone: 'danger',
    title: 'The run ran out of memory',
    detail:
      'The run ran out of memory and stopped. Earlier steps may already have changed things.',
    nextStep: 'Check the app or the data it touched before you try again.',
  },
  crashed: {
    tone: 'danger',
    title: 'Run crashed',
    detail:
      'The run stopped without warning before it finished. Earlier steps may already have changed things.',
    nextStep: 'Check the app or the data it touched before you try again.',
  },
  stalled: {
    tone: 'danger',
    title: 'Run stalled',
    detail:
      'The run stopped because it was getting nowhere. Earlier steps may already have changed things.',
    nextStep: 'Check the app or the data it touched before you try again.',
  },
  killed: {
    tone: 'danger',
    title: 'Run was stopped',
    detail:
      'The run was stopped while it was still doing something. Earlier steps may already have changed things.',
    nextStep: 'Check the app or the data it touched before you try again.',
  },
  cancelled_before_dispatch: {
    tone: 'neutral',
    title: 'A waiting step was cancelled',
    detail:
      'A waiting step was cancelled before it was sent, so the run never finished. Earlier steps may already have changed things.',
    nextStep:
      'Look at what happened, and at the app or data it touched, before you run it again.',
  },
};

const CLI_FAILURE_OUTCOMES: Record<CliFailureReason, RunOutcomeCore> = {
  not_found: {
    tone: 'danger',
    title: 'A tool it needed is missing',
    detail:
      'The run could not start a tool it needed, so it never finished. Earlier steps may already have changed things.',
    nextStep:
      'Read the error below, then install or set up the missing tool.',
  },
  spawn_error: {
    tone: 'danger',
    title: 'A tool it needed would not start',
    detail:
      'The run could not start a tool it needed, so it never finished. Earlier steps may already have changed things.',
    nextStep: 'Read the error below before you try again.',
  },
  nonzero_exit: {
    tone: 'danger',
    title: 'A tool it needed gave an error',
    detail:
      'A tool stopped the run before it finished. Earlier steps may already have changed things.',
    nextStep:
      'Read the error, and check the app or data it touched, before you try again.',
  },
  timeout: {
    tone: 'danger',
    title: 'A tool it needed took too long',
    detail:
      'A tool took too long. Earlier steps may already have changed things.',
    nextStep:
      'Read the error, and check the app or data it touched, before you try again.',
  },
  bad_output: {
    tone: 'danger',
    title: 'A tool sent back something Recued could not read',
    detail:
      'The run could not use what a tool sent back. Earlier steps may already have changed things.',
    nextStep:
      'Read the error, and check the app or data it touched, before you try again.',
  },
  // D-321 — refused before the tool started, so nothing of this step ran.
  untested_version: {
    tone: 'danger',
    title: 'A tool it needed is a version its pack was not tested with',
    detail:
      'Recued did not start the tool, so the run never finished. Earlier steps may already have changed things.',
    nextStep:
      'Read the error below, then install a tested version, or choose Warn for the tool on its pack’s page.',
  },
  broken: {
    tone: 'danger',
    title: 'A tool it needed does not start',
    detail:
      'The tool is installed but does not start, so the run never finished. Earlier steps may already have changed things.',
    nextStep: 'Read the error below, then repair or reinstall the tool.',
  },
};

// D-181 slice 5b — the live Active-section copy.
const ACTIVE_STATE_LABELS: Record<ActiveExecutionEntry['state'], string> = {
  running: 'running',
  waiting_slot: 'queued',
  detached: 'detached',
  stopping: 'stopping…',
};


const TIME_RANGE_LABELS: Record<RunsTimeRange, string> = {
  all: 'All time',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};

const TIME_RANGE_MS: Partial<Record<RunsTimeRange, number>> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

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

const removeChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const messageForError = (err: unknown): string =>
  humanizeRpcError(err);

const formatDateTime = (ts: number): string => {
  return formatClientDateTime(ts, { invalidText: String(ts) });
};
/** Inside one run: its start, steps and errors fall within a minute, so their order needs the second. */
const formatStepTime = (at: number | string, invalidText = String(at)): string => formatExactDateTime(at, { invalidText });

const formatDuration = (ms: number): string => {
  if (!Number.isFinite(ms)) return 'duration unknown';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
};

const detailErrors = (detail: RunDetail): ReadonlyArray<RecipeError> =>
  detail.errors.length > 0 ? detail.errors : detail.audit.errors;

const firstCliFailureReason = (
  detail: RunDetail,
): CliFailureReason | undefined => {
  for (const err of detailErrors(detail)) {
    const cli = err.details.cli_failure;
    if (isCliFailureDetail(cli)) return cli.reason;
  }
  return undefined;
};

const failedOutcome = (detail: RunDetail): RunOutcomeCore => {
  const errors = detailErrors(detail);
  const first = errors[0];
  if (first?.code === 'MAIL_AUTOMATION_PAUSED') {
    return { tone: 'neutral', title: 'Automated email skipped', detail: first.message };
  }
  const category = detail.audit.error_category;
  if (category !== undefined) return FAILED_CATEGORY_OUTCOMES[category];

  if (errors.some(error => error.code === 'RECIPE_APPROVAL_TIMEOUT')) {
    return {
      tone: 'attention',
      title: 'Approval expired',
      detail: 'The run stopped while waiting for approval.',
      ...(detail.approval_recovery === undefined
        ? { nextStep: 'Check any changes made by earlier steps before you start another run.' } : {}),
    };
  }
  // Someone said no to the step's approval.
  if (detail.approvals.outcome === 'deny') {
    return {
      tone: 'danger',
      title: 'Permission was denied',
      detail:
        'The step you said no to was not sent. Earlier steps may already have changed things.',
      nextStep:
        'Read the error and the permission details below before you try again.',
    };
  }
  // 2026-12-27 — withdrawn while it waited, for a newer version of its record (D-410 §20.4): no switch or contract decided that either.
  if (errors.some((error) => error.details.replaced_by !== undefined)) {
    return {
      tone: 'neutral',
      title: 'A newer version replaced it',
      detail: 'Its record changed while this run waited, so the step it waited with was not sent. Earlier steps may already have changed things.',
      nextStep: 'There is nothing to do. The newer run asks again if it gets that far.',
    };
  }
  // D-188 — refused because the owner paused the server (the admission's `server_paused`).
  // No switch or contract decided it, so "Not allowed … change that contract" would send the
  // owner to the wrong page; Resume is the fix. A deliberate state, not a fault: neutral, as
  // a cancelled run is.
  if (errors.some((error) => /\bserver_paused\b/u.test(error.message))) {
    return {
      tone: 'neutral',
      title: 'The server was paused',
      detail: 'The server was paused, so a step it took was not sent. Earlier steps may already have changed things.',
      nextStep: 'Resume the server from its menu in the top bar, then run it again.',
    };
  }
  // D-346 follow-up (2026-11-08) — refused by a switch or a contract, which no one said no to:
  // it read "The step you said no to was not sent" here too. An app's run is refused by its
  // contract, which the owner can change; the owner's own, by a switch the error names.
  const refused =
    detail.gateway.policy_result === 'denied'
    || errors.some((error) => error.code === 'RECIPE_POLICY_DENIED'
      || (error.code === 'NOT_AUTHORIZED'
        && /\((?:operation_not_granted|cli_reachability_disabled)\)\s*$/u.test(error.message)));
  if (refused) {
    const anApp = detail.audit.origin.actor === 'contracted_user';
    // Its contract leaves off data the run touches, which has a switch of its own ("Your mail"). The app read only that
    // it is not available, so this is where the owner learns which switch. A run certain to need it never started.
    const kept = errors.flatMap((error) => error.details.needs).filter((entry): entry is string => typeof entry === 'string');
    const off = kept.length > 0 ? kept : errors.flatMap((error) => refusedSwitch(error.message) ?? []);
    if (anApp && off.length > 0) {
      const names = [...new Set(off)].map((entry) => `“${grantSwitchText(entry)?.title ?? entry}”`).join(' and ');
      return {
        tone: 'danger',
        title: 'Not allowed',
        detail: `${kept.length > 0 ? 'The recipe' : 'A step it took'} needs ${names}, which the app's contract has turned off, so `
          + (kept.length > 0 ? 'the run did not start.' : 'that step was not sent. Earlier steps may already have changed things.'),
        nextStep: `To allow it, turn on ${names} for that contract, under Actions on the Contracts page.`,
      };
    }
    return {
      tone: 'danger',
      title: 'Not allowed',
      detail: anApp
        ? 'Its contract does not allow a step it took, so that step was not sent. Earlier steps may already have changed things.'
        : 'A step it took is switched off or not allowed, so that step was not sent. Earlier steps may already have changed things.',
      nextStep: anApp
        ? 'Read the error below. To allow it, change that contract on the Contracts page.'
        : 'Read the error below: it says what to turn on and where.',
    };
  }

  const cliFailure = firstCliFailureReason(detail);
  if (cliFailure !== undefined) return CLI_FAILURE_OUTCOMES[cliFailure];

  return {
    tone: 'danger',
    title: 'Run failed',
    detail:
      'The run ended before it finished. Earlier steps may already have changed things.',
    nextStep:
      'Read the error, and check the app or data it touched, before you try again.',
  };
};

const runOutcomeCore = (detail: RunDetail): RunOutcomeCore => {
  const status = detail.audit.status;
  switch (status) {
    case 'pending':
      return {
        tone: 'attention',
        title: 'The run is waiting to start',
        detail: 'Recued has written the run down, but it has not started.',
        nextStep: 'Check how it is doing before you start another run.',
        action: {
          href: serializeShellRoute('logs', 'active'),
          label: 'View live status',
        },
      };
    case 'running':
      return {
        tone: 'attention',
        title: 'The run is still going',
        detail:
          'The run has started. Nothing has been written down about how it ended.',
        nextStep: 'Check how it is doing before you start another run.',
        action: {
          href: serializeShellRoute('logs', 'active'),
          label: 'View live status',
        },
      };
    case 'succeeded':
      return {
        tone: 'positive',
        title: 'Run completed',
        detail: 'The run finished, and it worked.',
      };
    case 'failed':
      return failedOutcome(detail);
    case 'cancelled':
      return {
        tone: 'neutral',
        title: 'Run was cancelled',
        detail:
          'The run stopped before it finished. Earlier steps may already have changed things.',
        nextStep:
          'Look at what happened, and at the app or data it touched, before you run it again.',
      };
    case 'killed':
      return FAILED_CATEGORY_OUTCOMES.killed;
    case 'in_doubt':
      return {
        tone: 'attention',
        title: 'Somebody needs to check what happened',
        detail:
          'Recued lost contact before it could tell whether this finished.',
        nextStep:
          'Check the app or the data it touched before you try again. Recued will not run it again by itself.',
      };
    case 'awaiting_approval': {
      const askId = detail.approvals.ask_id ?? detail.audit.ask_id;
      const hasAsk = askId !== undefined && askId.length > 0;
      return {
        tone: 'attention',
        title: 'The run is waiting for your yes',
        detail:
          'The run stopped before the step that needs your yes. That step has not happened.',
        nextStep: hasAsk
          ? 'Look at it, then carry on or stop it.'
          : 'This is not in your approvals list. Go to wherever it was asked for.',
        ...(hasAsk
          ? {
              action: {
                href: serializeShellRoute('approvals', askId),
                label: detail.recovered_from_run_id ? 'Review approval' : 'Look at this run',
              },
            }
          : {}),
      };
    }
    case 'awaiting_peer': {
      // D-410 ruling 16, part 5c-3 — a colleague's yes, asked by email: the same hold, but the owner can stop waiting for
      // it in Approvals, which lists it. Still no review: the owner never answers in the colleague's place.
      const waits = detail.waiting_for;
      if (waits !== undefined) {
        const until = new Date(waits.expires_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        return {
          tone: 'attention',
          title: 'Waiting for a colleague\'s yes',
          detail: `The run stopped to ask ${waits.from.join(' or ')} to approve its next action ("${waits.name}"). `
            + 'Nothing else has run.'
            + (waits.unread_reply === undefined ? ''
              : waits.wrote_back_at !== undefined ? ` ${waits.unread_reply.by} wrote back${quotedReply(waits.unread_reply.text)}.`
                : ` The reply from ${waits.unread_reply.by} could not be read as an answer`
                  + `${quotedReply(waits.unread_reply.text)}; they can reply again with just Approve or Do not approve.`),
          // 2026-12-25 — a colleague who wrote back is no silence: the wait has no time limit since.
          nextStep: (waits.wrote_back_at !== undefined
            ? 'It carries on by itself once they reply with just Approve, with no time limit. If they asked you something, '
              + 'answer them yourself, then remind them in Approvals. '
            : `It carries on by itself when they answer, until ${until}; no answer by then refuses the action. `)
            + 'To stop waiting, cancel it in Approvals. You cannot answer in their place.',
          action: { href: serializeShellRoute('approvals'), label: 'Open Approvals' },
        };
      }
      // D-234 § 234.4 — ⛔ NO ACTION LINK, DELIBERATELY. The `awaiting_approval`
      // arm above offers "Look at this run" because the owner CAN answer it. This
      // hold is answerable only by another server's owner; the affordances here
      // are wait or cancel, and offering a review link would send someone to a
      // queue that will never contain this. That asymmetry is exactly why
      // § 234.4 made this a distinct status rather than a flag.
      return {
        tone: 'attention',
        title: 'Waiting on a peer',
        detail:
          'The run stopped after asking another Recued server. Nothing else has run, '
          + 'and they will answer when they are ready.',
        nextStep:
          'There is nothing to do. The run carries on by itself when they answer. '
          + 'If you no longer need it, stop it from the run.',
      };
    }
    default: {
      const exhaustiveStatus: never = status;
      return exhaustiveStatus;
    }
  }
};

/** Plain-language projection for the run-detail hero.
 *
 * Status remains the authority for whether a run completed. Structured
 * termination / policy / CLI fields only refine a failed status, and audit
 * degradation stays a separate record warning because it does not change the
 * side-effect outcome.
 */
/** What became of the last action of a run that was stopped or ran out of time, or of one still open. "On record": a local
 *  program's is not. */
const lastChangeWords = ({ does, status }: NonNullable<RunDetail['gateway']['last_change']>): string => {
  switch (status) {
    case 'succeeded': return `The last action on record, “${does}”, went through.`;
    case 'in_doubt': return `Recued cannot tell whether “${does}” went through.`;
    case 'pending':
    case 'running': return `Whether “${does}” went through is not known yet.`;
    default: return `The last action on record, “${does}”, did not go through.`;
  }
};

export const projectRunOutcomeSummary = (
  detail: RunDetail,
): RunOutcomeSummary => {
  let core = runOutcomeCore(detail);
  const last = detail.gateway.last_change;
  if (last !== undefined) core = { ...core, detail: `${core.detail} ${lastChangeWords(last)}` };
  const recorded = historyOutcome(detail.audit);
  if (detail.audit.status === 'succeeded') {
    if (recorded.kind === 'refused') {
      core = { ...core, title: recorded.label,
        detail: 'The run finished without an error, but none of the counted items succeeded.' };
    } else if (recorded.kind === 'partial') {
      core = { ...core, title: recorded.label, detail: 'The run finished with some item failures.' };
    } else if (recorded.kind === 'stopped') {
      core = { ...core, title: recorded.label, tone: 'neutral',
        detail: 'A recipe stop condition ended the run before later steps.' };
    }
  }
  const recordWarnings = (detail.audit.degraded ?? []).map((code) => ({
    code,
    message: DEGRADATION_MESSAGES[code],
  }));
  const hasRecordWarning = recordWarnings.length > 0;
  const yieldNotice = projectRunYieldNotice(detail.audit.run_yield, detail.audit.status);
  // An all-refused run is the one case where a positive status is not merely
  // incomplete but actively misleading, so it escalates tone by exactly the
  // mechanism a record warning uses. A partial failure is REPORTED and does not
  // escalate: real work landed, and raising attention every time one item of
  // four hundred fails teaches the reader to stop reading the tone.
  const positiveIsMisleading = yieldNotice?.kind === 'all-refused';
  const escalates = hasRecordWarning || positiveIsMisleading;
  return {
    ...core,
    ...(escalates && core.tone === 'positive'
      ? { tone: 'attention' as const }
      : {}),
    ...(core.nextStep === undefined && positiveIsMisleading
      ? {
          nextStep:
            'Look at the steps below to see what was refused, before you call '
            + 'this run as done.',
        }
      : core.nextStep === undefined && hasRecordWarning
        ? {
            nextStep:
              'Read the warning before you trust this run’s story.',
          }
        : {}),
    recordWarnings,
    ...(yieldNotice !== undefined ? { yieldNotice } : {}),
  };
};

/** D-237 P2's yield, read for the one thing `status` structurally cannot say.
 *
 *  `status: 'succeeded'` means no exception was thrown. A `foreach` whose every
 *  per-item write was refused throws nothing — so the run that did all of its
 *  work and the run that did none of it are the same green row. That is the
 *  failure class D-237 P2 exists to expose (its own entry lists three real
 *  incidents: a foreach with all writes rejected, an import that wrote nothing,
 *  a stalled cursor — each reporting `success`), and P2 shipped it as far as the
 *  wire: derived on the anchor, persisted on the audit entry, projected onto
 *  `RunAuditSummary`, and then read by nobody. This is the first surface to read
 *  it; the data has been arriving here since P2 shipped.
 *
 *  ⛔ ABSENT IS NOT ZERO. `run_yield === undefined` means the anchor was written
 *  before D-237 — never "produced nothing". Rendering a yield for those rows
 *  would manufacture a pathology out of an old row, which is the same reason the
 *  server's projection guards on `!== undefined` rather than on truthiness.
 *
 *  ⛔ A malformed tally is SKIPPED, never coerced — matching `deriveRunYield`'s
 *  own rule that a NaN total must not render a confident, meaningless claim.
 *  `items_failed > items_total` is impossible from the deriver and is treated as
 *  malformed rather than clamped, because a clamp would report a fabricated
 *  all-refused run as fact.
 *
 *  A zero-item run yields nothing here: recipes without a `foreach` legitimately
 *  touch no items, and flagging them would bury the real signal in noise.
 *
 *  A run a step's `stop_when` ended early gets a `stopped` notice naming the step:
 *  without it, "stopped, nothing to do" is the same green row as a run whose later
 *  steps were each skipped. Refused items outrank it — the more urgent sentence.
 */
export const projectRunYieldNotice = (
  runYield: RunYield | undefined,
  status: RunAnchorStatus = 'succeeded',
): RunYieldNotice | undefined => {
  if (!validRunYield(runYield)) return undefined;
  const refusal = projectRefusalNotice(runYield, status);
  if (refusal !== undefined) return refusal;
  if (status === 'succeeded' && typeof runYield.stopped_at === 'string' && runYield.stopped_at !== '') {
    return {
      kind: 'stopped',
      message: `This run ended early at step "${runYield.stopped_at}": its stop condition `
        + 'held, so the steps after it had nothing to do and did not run.',
    };
  }
  return undefined;
};

const projectRefusalNotice = (runYield: RunYield, status: RunAnchorStatus): RunYieldNotice | undefined => {
  const total = runYield.items_total;
  const failed = runYield.items_failed;
  if (!Number.isFinite(total) || !Number.isFinite(failed)) return undefined;
  if (total <= 0 || failed <= 0 || failed > total) return undefined;
  // 🔑 THE SAME PREDICATE THE NON-DISPLAY READERS USE. This notice was the only
  // place that knew what "all refused" meant; the reactive predicate and the
  // execution-case compiler now ask the same question, and a second inline
  // `failed === total` here would be the seam they eventually disagree across.
  const allRefused = runYieldIsTotalRefusal(runYield);
  const paused = runYield.items_mail_paused ?? 0;
  const pauseReason = Number.isSafeInteger(paused) && paused > 0 && paused <= failed
    ? `${paused === 1 ? 'One email was' : `${paused} emails were`} skipped because a recipient has automated email paused in Contacts.`
    : undefined;
  if (pauseReason && paused === failed) {
    return { kind: allRefused ? 'all-refused' : 'partial-failure', message: pauseReason };
  }
  const pauseDetail = pauseReason ? ` ${pauseReason}` : '';
  // D-410 slice 1c — refused at their record, counted apart and said why ("2 of 40 refused: the payee is not the
  // bill's"), each one's record listed to open (§8, §17.1).
  const refusedCount = runYield.items_refused ?? 0;
  const refusals = runYield.refusals ?? [];
  const refusedWhy = [...new Set(refusals.map((one) => quotedRefusal(one.refusal.words)))];
  const refusedReason = Number.isSafeInteger(refusedCount) && refusedCount > 0 && refusedCount <= failed
    ? `${refusedCount} of ${total} refused: ${refusedWhy.length > 0 ? refusedWhy.join('; ') : 'each contradicted the record it was for'}.`
    : undefined;
  const refused: RunRefusedItem[] = refusals.slice(0, REFUSED_ITEMS_SHOWN).map(({ refusal }) => {
    const { link } = recordNeedStep({ refusal });
    return { words: refusal.words, fix: refusal.fix, ...(link !== null ? { link } : {}) };
  });
  const withRefused = (notice: RunYieldNotice): RunYieldNotice => (refusedReason === undefined ? notice : {
    ...notice,
    message: refusedCount === failed && !pauseReason
      ? refusedReason + (status === 'succeeded' && notice.kind === 'partial-failure'
        ? ' The rest went through, which is why the run still finished without an error.' : '')
      : `${notice.message} ${refusedReason}`,
    ...(refused.length > 0 ? { refused } : {}),
  });
  if (allRefused) {
    return withRefused({
      kind: 'all-refused',
      message: (total === 1
        ? 'The one thing this run touched failed.'
        : `All ${total} things this run touched failed.`)
        + (status === 'succeeded'
          ? ' It finished without an error, but none of those items succeeded.' : '') + pauseDetail,
    });
  }
  return withRefused({
    kind: 'partial-failure',
    message: `${failed} of ${total} failed.`
      + (status === 'succeeded'
        ? ' The rest went through, which is why the run still finished without an error.' : '') + pauseDetail,
  });
};

const originLabel = (origin: RunOrigin): string => {
  if (origin.channel === 'mcp') return 'Connected agent';
  if (origin.channel === 'reception') return 'Reception';
  if (origin.channel === 'schedule') return 'Scheduler';
  if (origin.channel === 'chat' || origin.channel === 'messenger') {
    return 'Bridge';
  }
  if (origin.channel === 'housekeeping' || origin.channel === 'reactive') {
    return 'System';
  }
  if (origin.channel === 'user') return 'You';
  return ACTOR_LABELS[origin.actor];
};

const renderOrigin = (origin: RunOrigin): string => renderProvenance({
  primary: originLabel(origin),
  ...(origin.attribution === undefined
    ? {}
    : { detail: origin.attribution.label }),
  kind: origin.attribution?.kind
    ?? (origin.actor === 'user_self'
      ? 'user'
      : origin.actor === 'contracted_user'
        ? 'agent'
        : origin.actor === 'anonymous'
          ? 'visitor'
          : 'system'),
  ariaLabel: 'Run origin',
});

const rowRisk = (row: RunFeedRow): 'blocked' | 'normal' =>
  row.policy_result === 'denied' || row.policy_result === 'blocked'
    ? 'blocked'
    : 'normal';

const runHref = (
  run_id: string,
  returnToChat?: ChatPlanAddress,
  returnToReception?: string,
  returnToWorkspace?: RunReviewWorkspace,
): string => serializeLogsRunAddress({
  runId: run_id,
  ...(returnToChat !== undefined ? { returnToChat } : {}),
  ...(returnToReception !== undefined ? { returnToReception } : {}),
  ...(returnToWorkspace !== undefined ? { returnToWorkspace } : {}),
});

const recipeHref = (recipe_id: string): string =>
  serializeShellRoute('recipes', recipe_id);

const hasRunLink = (
  row: Pick<RunFeedRow, 'status' | 'policy_result'>,
): boolean =>
  row.status === 'awaiting_approval'
  || row.policy_result === 'approval-requested'
  || row.policy_result === 'released-after-approval';

// R17 — a single color-coded chip (tone via `data-tone`); the redundant glyph
// is gone, so a settled run reads "succeeded" not "OK succeeded".
const renderStatus = (status: RunAnchorStatus): string =>
  `<span ${LOGS_ROUTE_STATUS_ATTR}="${e(status)}" data-tone="${STATUS_TONES[status]}">${e(STATUS_LABELS[status])}</span>`;

// R17 — same single-chip treatment. The History table renders this ONLY when
// the policy is not the boring `allowed` default (see `renderHistoryRow`), so
// the old "OK succeeded · OK allowed" double-glyph is gone; the detail's
// gateway trace still calls it directly for its allowed/blocked decisions.
const renderPolicy = (policy: PolicyResult): string =>
  `<span ${LOGS_ROUTE_POLICY_ATTR}="${e(policy)}" data-tone="${POLICY_TONES[policy]}">${e(POLICY_LABELS[policy])}</span>`;

// D-181 slice 5b — the failed/killed `error_category` chip (§12). Closed enum,
// so an unknown value (forward-compat) falls back to the raw token rather than
// rendering blank.
const renderErrorCategory = (category: HeavyOpErrorCategory): string => `
  <span ${LOGS_ROUTE_ERROR_CATEGORY_ATTR}="${e(category)}">
    <span class="logs-glyph" aria-hidden="true">!</span>
    <span>${e(ERROR_CATEGORY_LABELS[category] ?? category)}</span>
  </span>
`;

// D-182 — the feed-row cli failure chip. Disjoint from the error_category chip
// (a stall/kill category); at most one renders per row.
const renderCliFailureChip = (reason: CliFailureReason): string => `
  <span ${LOGS_ROUTE_CLI_FAILURE_ATTR}="${e(reason)}">
    <span class="logs-glyph" aria-hidden="true">!</span>
    <span>${e(CLI_FAILURE_LABELS[reason] ?? reason)}</span>
  </span>
`;

// D-321 — a tool installed outside the server's PATH: where it is, and the
// command that gives the server a terminal's PATH when the server offers one.
// Stored run data, so both are checked again and escaped.
const renderCliOutsidePath = (cli: CliFailureDetail): string => {
  if (typeof cli.found_at !== 'string' || cli.found_at.length === 0) return '';
  const repair = typeof cli.repair === 'string' && cli.repair.length > 0
    ? `<span>Fix it from a terminal:</span><code>${e(cli.repair)}</code>`
    : '';
  return `<div class="logs-cli-install"><span>Installed at ${e(cli.found_at)}, outside the server's PATH.</span>${repair}</div>`;
};

// D-182 — the detail-pane cli failure block: the reason + which tool + exit code,
// plus the tool's own stderr tail (the executor already content-isolation-gated
// it — absent for an input_materialize op). Renders ONLY the structured
// cli_failure sub-object, NEVER the raw err.details blob (which can carry secrets).
const renderCliFailureDetail = (cli: CliFailureDetail): string => {
  const meta = [`<span>${e(CLI_FAILURE_LABELS[cli.reason] ?? cli.reason)}</span>`];
  if (cli.tool !== undefined && cli.tool.length > 0) meta.push(`<span>tool ${e(cli.tool)}</span>`);
  if (cli.exit_code !== undefined) meta.push(`<span>exit ${e(String(cli.exit_code))}</span>`);
  const hasStderr = typeof cli.stderr === 'string' && cli.stderr.length > 0;
  const trimNote = cli.stderr_truncated ? `${hasStderr ? '\n' : ''}…(earlier tool output trimmed)` : '';
  const stderrBlock = hasStderr || cli.stderr_truncated
    ? `<pre class="logs-cli-stderr">${e((cli.stderr ?? '') + trimNote)}</pre>`
    : '';
  // D-321 § 3.6 — a tool that was not found: how to install it, written by the
  // server for its own system. Shown, never run. A link is rendered only when
  // it is https — this is stored run data, so it is checked again here.
  const commands = (cli.install ?? []).filter((c) => typeof c === 'string' && c.length > 0);
  const links = (cli.install_docs ?? []).filter((u) => typeof u === 'string' && u.startsWith('https://'));
  const installBlock = commands.length > 0 || links.length > 0
    ? `<div class="logs-cli-install">${commands.length > 0 ? '<span>Install with:</span>' : ''}${
      commands.map((c) => `<code>${e(c)}</code>`).join('')}${
      links.map((u) => `<a class="rx-link" href="${e(u)}" target="_blank" rel="noopener noreferrer">Install instructions</a>`).join('')}</div>`
    : '';
  return `
    <div class="logs-detail-meta logs-cli-failure">${meta.join('')}</div>
    ${stderrBlock}
    ${installBlock}
    ${renderCliOutsidePath(cli)}
  `;
};

const EXECUTION_PROVENANCE_KINDS: ReadonlySet<string> = new Set([
  'execution.action',
  'execution.derived',
  'execution.write',
]);

const isExecutionProvenanceLink = (
  link: RunProvenanceLink,
): boolean => EXECUTION_PROVENANCE_KINDS.has(link.kind);

const isProjectableExecutionProvenanceLink = (
  link: RunProvenanceLink,
): boolean =>
  isExecutionProvenanceLink(link)
  && parseTimelineEntityId(link.entity_id) !== null;

const AFFECTED_RELATIONSHIP_BY_KIND: Readonly<
  Record<string, {
    relationship: RunAffectedItemRelationship;
    label: string;
    rank: number;
  }>
> = {
  'execution.action': {
    relationship: 'action',
    label: 'Used by action',
    rank: 1,
  },
  'execution.derived': {
    relationship: 'derived',
    label: 'Created or changed',
    rank: 3,
  },
  'execution.write': {
    // The persisted kind predates access-mode storage: it can name the written
    // target OR an input read by a local side-effecting step. Do not claim this
    // exact item changed until provenance retains that distinction.
    relationship: 'involved',
    label: 'Involved in change',
    rank: 2,
  },
};

const SOURCE_TAB_BY_COLLECTION: Readonly<
  Partial<Record<string, SourceRecordDataTab>>
> = {
  mail: 'mail',
  calendar: 'calendar',
  file: 'files',
  files: 'files',
};

const DIRECT_DATA_TAB_BY_COLLECTION: Readonly<
  Partial<Record<string, DataEntityVerificationTab>>
> = {
  contact: 'contact',
  form_response: 'form_response',
  crm: 'crm',
  task: 'task',
  note: 'note',
  commitment: 'commitment',
  project: 'project',
  booking: 'booking',
  annotation: 'annotation',
  link: 'link',
  shared: 'shared',
};

const COLLECTION_TITLES: Readonly<Record<string, string>> = {
  mail: 'Mail message',
  calendar: 'Calendar event',
  file: 'File',
  files: 'File',
  contact: 'Contact',
  form_response: 'Form response',
  crm: 'CRM record',
  task: 'Task',
  note: 'Note',
  commitment: 'Commitment',
  project: 'Project',
  booking: 'Booking',
  annotation: 'Annotation',
  link: 'Data link',
  shared: 'Shared data item',
};

const humanizeCollection = (collection: string): string => {
  const raw = collection
    .split('.')
    .filter((part) => part.length > 0)
    .slice(-2)
    .join(' ')
    .replace(/[_-]+/g, ' ')
    .trim();
  return raw.length === 0
    ? 'Data item'
    : raw.charAt(0).toUpperCase() + raw.slice(1);
};

const isCrmCollection = (collection: string): boolean =>
  collection === 'deal'
  || collection === 'account'
  || collection === 'owner'
  || collection.startsWith('connection.api.');

const affectedActionLabel = (
  status: RunAnchorStatus,
  relationship: RunAffectedItemRelationship,
  resolution: RunAffectedItemResolution,
): string => {
  if (resolution === 'fallback') return 'Open Data';
  if (
    status === 'failed'
    || status === 'cancelled'
    || status === 'killed'
    || status === 'in_doubt'
  ) {
    return 'Check before running it again';
  }
  if (status === 'succeeded') {
    return relationship === 'derived' ? 'View result' : 'Verify item';
  }
  return 'Review item';
};

interface AffectedItemTarget {
  readonly title: string;
  readonly resolution: RunAffectedItemResolution;
  readonly href: string;
}

const affectedItemTarget = (
  collection: string,
  recordId: string,
  entityId: string,
  returnToRun: LogsRunAddress,
  verificationRelationship: DataVerificationRelationship,
): AffectedItemTarget => {
  const sourceTab = SOURCE_TAB_BY_COLLECTION[collection];
  if (sourceTab !== undefined) {
    return {
      title: COLLECTION_TITLES[collection] ?? 'Source record',
      resolution: 'resolve-source',
      href: serializeSourceRecordVerificationAddress({
        tab: sourceTab,
        recordId,
        returnToRun,
        verificationRelationship,
      }),
    };
  }

  const directTab = DIRECT_DATA_TAB_BY_COLLECTION[collection];
  if (directTab !== undefined) {
    return {
      title: COLLECTION_TITLES[collection] ?? humanizeCollection(collection),
      resolution: 'exact',
      href: serializeDataEntityVerificationAddress({
        tab: directTab,
        entityId: directTab === 'crm' ? entityId : recordId,
        returnToRun,
        verificationRelationship,
      }),
    };
  }

  // Assets are owned by Yours; Data has no asset tab to verify one in.
  if (collection === 'asset') {
    return { title: 'Asset', resolution: 'exact', href: `#yours/asset/${encodeURIComponent(recordId)}` };
  }

  if (isCrmCollection(collection)) {
    return {
      title: `CRM ${humanizeCollection(collection).toLowerCase()}`,
      resolution: 'exact',
      href: serializeDataEntityVerificationAddress({
        tab: 'crm',
        entityId,
        returnToRun,
        verificationRelationship,
      }),
    };
  }

  return {
    title: humanizeCollection(collection),
    resolution: 'fallback',
    href: serializeShellRoute('data'),
  };
};

/** Turn raw provenance edges into one human-readable verification target per
 * entity. A stronger write/derived relationship wins when a run emitted more
 * than one edge for the same item; source mirrors route through an account
 * resolver because the persisted edge does not carry a collection slug. */
export const projectRunAffectedItems = (
  links: ReadonlyArray<RunProvenanceLink>,
  run: Pick<RunFeedRow, 'run_id' | 'status'>,
  returnToChat?: ChatPlanAddress,
  returnToReception?: string,
  returnToWorkspace?: RunReviewWorkspace,
): ReadonlyArray<RunAffectedItem> => {
  const returnToRun: LogsRunAddress = {
    runId: run.run_id,
    ...(returnToChat !== undefined ? { returnToChat } : {}),
    ...(returnToReception !== undefined ? { returnToReception } : {}),
    ...(returnToWorkspace !== undefined ? { returnToWorkspace } : {}),
  };
  const projected = new Map<string, RunAffectedItem & { readonly rank: number }>();
  for (const link of links) {
    const relationship = AFFECTED_RELATIONSHIP_BY_KIND[link.kind];
    if (relationship === undefined) continue;
    const parsed = parseTimelineEntityId(link.entity_id);
    if (parsed === null) continue;
    const target = affectedItemTarget(
      parsed.collection,
      parsed.id,
      link.entity_id,
      returnToRun,
      relationship.relationship,
    );
    const previous = projected.get(link.entity_id);
    if (previous !== undefined && previous.rank >= relationship.rank) continue;
    projected.set(link.entity_id, {
      entityId: link.entity_id,
      collection: parsed.collection,
      recordId: parsed.id,
      title: target.title,
      relationship: relationship.relationship,
      relationshipLabel: relationship.label,
      resolution: target.resolution,
      href: target.href,
      actionLabel: affectedActionLabel(
        run.status,
        relationship.relationship,
        target.resolution,
      ),
      rank: relationship.rank,
    });
  }
  return [...projected.values()].map(({ rank: _rank, ...item }) => item);
};

const renderProvenanceLink = (
  link: RunProvenanceLink,
  idx: number,
): string => {
  const kind = link.kind.toLowerCase();
  const href = kind.includes('connection') ? '#connections' : '#data';
  const label = kind.includes('connection') ? 'Connection' : 'Data entity';
  return renderReferenceLink({
    label: `${label}: ${link.kind} ${link.entity_id}`,
    referenceId: link.entity_id,
    href,
    attributes: { [LOGS_ROUTE_LINK_ATTR]: `entity:${idx}` },
  });
};

const renderRunLinks = (
  row: Pick<RunFeedRow, 'run_id' | 'recipe_id' | 'status' | 'policy_result' | 'links'>
    & { ask_id?: string },
): string => {
  // R17 — the approval link is run-SCOPED when the run carries a pending ask id:
  // `#approvals/<ask_id>` focuses + highlights that one card instead of dropping
  // the user at the whole queue. Falls back to the bare queue when the id is
  // absent (an older audit row, or a released-after-approval run whose ask has
  // since closed — the focus target degrades to the queue with no highlight).
  //
  // D-210 Phase C — but a run STILL AWAITING with no ask id is a case the
  // fallback above cannot serve: `#approvals` is ask-store-backed, so it
  // structurally cannot contain a hold that has no ask. The link would land
  // the user in an empty queue and tell them nothing is waiting while it is.
  // Render NO link rather than a dead one.
  //
  // Two different states reach here, and suppression is right for both:
  //   - a hold whose lifecycle a PARTY owns directly (the Reception inbox in
  //     notify mode), deliberately never given a durable ask;
  //   - a raise that FAILED after the checkpoint write, until the boot sweep
  //     re-raises — the queue is equally empty in the meantime.
  // The name below says only what this actually knows: awaiting, no ask. It
  // does NOT claim to know which of the two it is.
  //
  // ⛔ Do NOT redirect to the inbox instead. The client cannot tell a
  // reception hold from an ask-less MCP hold without re-deriving
  // `isReceptionOriginSource` here, which is the second-derivation drift the
  // D-210 fanout fence exists to avoid — and it would be simply wrong for the
  // MCP case. The detail pane this sits in already names the run; a link that
  // cannot be made correct is better absent.
  const awaitingWithNoAsk =
    row.status === 'awaiting_approval'
    && !(row.ask_id !== undefined && row.ask_id.length > 0);
  const approvalHref = row.ask_id !== undefined && row.ask_id.length > 0
    ? serializeShellRoute('approvals', row.ask_id)
    : '#approvals';
  const approvalLink = hasRunLink(row) && !awaitingWithNoAsk
    ? renderReferenceLink({
        label: 'Approval',
        href: approvalHref,
        ...(row.ask_id === undefined ? {} : { referenceId: row.ask_id }),
        attributes: { [LOGS_ROUTE_LINK_ATTR]: 'approval' },
      })
    : '';
  // Execution provenance now has a human, outcome-adjacent verification
  // surface. Keep legacy/non-execution links — and malformed execution links
  // that cannot be projected there — in this technical row. Suppressing by
  // kind alone would make old or corrupt audit evidence disappear entirely.
  const provenance = row.links
    .filter((link) => !isProjectableExecutionProvenanceLink(link))
    .map(renderProvenanceLink)
    .join('');
  return `
    <div class="logs-row-links">
      ${renderReferenceLink({
        label: `Recipe: ${row.recipe_id}`,
        referenceId: row.recipe_id,
        href: recipeHref(row.recipe_id),
        attributes: { [LOGS_ROUTE_LINK_ATTR]: 'recipe' },
      })}
      ${approvalLink}
      ${provenance}
    </div>
  `;
};

const renderFilterOptions = <T extends string>(
  values: ReadonlyArray<T>,
  selected: T | 'all',
  labels: Record<T, string>,
): string => [
  `<option value="all"${selected === 'all' ? ' selected' : ''}>All</option>`,
  ...values.map((value) =>
    `<option value="${e(value)}"${selected === value ? ' selected' : ''}>${e(labels[value])}</option>`,
  ),
].join('');

const renderFilters = (
  filters: RunsFilters,
  applied: RunsFilters,
  recipePickerHtml: string,
  feedBusy: boolean,
  applyingFilters: boolean,
  clearingFilters: boolean,
  canKeepRuns: boolean,
  advancedOpen: boolean,
  runBy: readonly { readonly id: string; readonly name: string }[] | null,
): string => {
  const applyStateAttrs = feedBusy
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const applyLabel = applyingFilters
    ? 'Applying…'
    : feedBusy
      ? 'Loading…'
      : 'Apply';
  const advancedCount = Number(applied.origin !== 'all') + Number(applied.time_range !== 'all')
    + Number(canKeepRuns && applied.kept_only === true);
  return `
  <div class="logs-filters">
    <div class="logs-filter-fields">
      <label class="logs-field">
        <span>Status</span>
        <select class="logs-select" ${LOGS_ROUTE_FILTER_ATTR}="status" ${LOGS_ROUTE_FILTER_KIND_ATTR}="status">
          ${renderFilterOptions(RUN_ANCHOR_STATUSES, filters.status, STATUS_LABELS)}
        </select>
      </label>
      <div class="logs-field">
        <span>Recipe</span>
        ${recipePickerHtml}
      </div>
      ${runBy === null ? '' : `<label class="logs-field">
        <span>Run by</span>
        <select class="logs-select" ${LOGS_ROUTE_FILTER_ATTR}="contract_id" ${LOGS_ROUTE_FILTER_KIND_ATTR}="contract_id">
          <option value=""${filters.contract_id === undefined ? ' selected' : ''}>Anyone</option>
          ${runBy.map(({ id, name }) => `<option value="${e(id)}"${filters.contract_id === id ? ' selected' : ''}>${e(name)}</option>`).join('')}
        </select>
      </label>`}
    </div>
    <details class="logs-filter-more"${advancedOpen ? ' open' : ''}>
      <summary class="logs-button">Filters${advancedCount === 0 ? ''
        : ` <span class="logs-filter-count">${advancedCount}<span class="logs-sr-only"> applied</span></span>`}</summary>
      <div class="logs-filter-advanced-fields">
        <label class="logs-field">
          <span>Origin</span>
          <select class="logs-select" ${LOGS_ROUTE_FILTER_ATTR}="origin" ${LOGS_ROUTE_FILTER_KIND_ATTR}="origin">
            ${renderFilterOptions(ACTORS, filters.origin, ACTOR_LABELS)}
          </select>
        </label>
        <label class="logs-field">
          <span>Time range</span>
          <select class="logs-select" ${LOGS_ROUTE_FILTER_ATTR}="time_range" ${LOGS_ROUTE_FILTER_KIND_ATTR}="time_range">
            ${Object.entries(TIME_RANGE_LABELS).map(([value, label]) =>
              `<option value="${e(value)}"${filters.time_range === value ? ' selected' : ''}>${e(label)}</option>`,
            ).join('')}
          </select>
        </label>
        ${canKeepRuns ? `<label class="logs-field">
          <span>Retention</span>
          <select class="logs-select" ${LOGS_ROUTE_FILTER_ATTR}="kept_only" ${LOGS_ROUTE_FILTER_KIND_ATTR}="kept_only">
            <option value="all"${filters.kept_only ? '' : ' selected'}>All runs</option>
            <option value="kept"${filters.kept_only ? ' selected' : ''}>Kept</option>
          </select>
        </label>` : ''}
      </div>
      <p class="logs-filter-draft">Status filters use the recorded run state. Outcomes also show item results.</p>
    </details>
    <div class="logs-filter-actions">
      <button type="button" class="logs-button logs-button--primary"
        ${LOGS_ROUTE_ACTION_ATTR}="apply-filters"${applyStateAttrs}>${applyLabel}</button>
      <button type="button" class="logs-button"
        ${LOGS_ROUTE_ACTION_ATTR}="clear-filters"${applyStateAttrs}>${clearingFilters ? 'Clearing…' : 'Clear filters'}</button>
    </div>
  </div>
`;
};

// R17 — the History table's status cell: the status chip plus, at most, one
// failure-reason chip (a long-op kill/stall category WINS over a cli-tool
// reason — see `projectRunFeedRow`, so the two are never both present).
const renderHistoryStatusCell = (row: RunFeedRow): string => `
  ${(() => {
    const outcome = historyOutcome(row);
    return `<span data-recued-logs-history-outcome="${outcome.kind}"><span ${LOGS_ROUTE_STATUS_ATTR}="${e(row.status)}" data-tone="${outcome.tone}">${e(outcome.label)}</span>${outcome.note === undefined ? '' : `<span class="logs-cell-outcome-note">${e(outcome.note)}</span>`}</span>`;
  })()}
  ${row.error_category !== undefined ? renderErrorCategory(row.error_category) : ''}
  ${row.error_category === undefined && row.cli_failure_reason !== undefined ? renderCliFailureChip(row.cli_failure_reason) : ''}
`;

const shortRunTime = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

const renderHistoryRow = (
  row: RunFeedRow,
  selected: boolean,
  card: boolean,
  allowPreview: boolean,
  previewedRunId: string | undefined,
): string => {
  const compact = previewedRunId !== undefined;
  const previewed = row.run_id === previewedRunId;
  const subject = row.name || row.recipe_id;
  const openAction = `${LOGS_ROUTE_ACTION_ATTR}="open-detail" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(row.run_id)}"`;
  const openLabel = e(`Open run detail for ${subject} (${row.run_id})`);
  const rowAttrs = `${LOGS_ROUTE_ROW_ATTR}="${e(row.run_id)}" data-risk="${rowRisk(row)}"${selected ? ' data-selected="true"' : ''} ${openAction}`;
  const policy = row.policy_result === 'allowed' ? '' : renderPolicy(row.policy_result);
  if (card) {
    const timestamp = new Date(row.started_at);
    const timeHtml = Number.isNaN(timestamp.getTime())
      ? '<span class="logs-card-time">Unknown start time</span>'
      : `<time class="logs-card-time" datetime="${timestamp.toISOString()}" title="${e(formatExactDateTime(row.started_at))}">${e(shortRunTime.format(timestamp))}</time>`;
    return `
      <li class="logs-history-card" ${rowAttrs}>
        <button type="button" class="logs-button logs-row-open logs-row-title-action" ${openAction}
          aria-label="${openLabel}"><span class="logs-cell-title">${e(subject)}</span></button>
        ${timeHtml}
        <div class="logs-card-outcome">${renderHistoryStatusCell(row)}${policy}</div>
      </li>
    `;
  }
  return `
    <tr ${rowAttrs}>
      <td>
        <span class="logs-cell-title">${e(subject)}</span>
        <span class="logs-cell-sub">${e(row.recipe_id)}</span>
      </td>
      ${compact ? '' : `<td>${renderOrigin(row.origin)}</td>`}
      <td>${clientTimeHtml(row.started_at, { invalidText: String(row.started_at) })}</td>
      ${compact ? '' : `<td>${e(formatDuration(row.duration_ms))}</td>`}
      <td class="logs-cell-status">${renderHistoryStatusCell(row)}</td>
      ${compact ? '' : `<td class="logs-cell-policy">${policy}</td>`}
      <td class="logs-cell-open">${allowPreview ? `<div class="logs-row-actions">
        <button type="button" class="logs-button logs-preview-trigger"
          ${LOGS_ROUTE_ACTION_ATTR}="${PREVIEW_RUN_ACTION}" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(row.run_id)}"
          aria-label="${e(`Preview ${subject} (${row.run_id})`)}"${previewed
            ? ' aria-current="true" aria-keyshortcuts="ArrowRight Escape"'
            : ''}>Preview</button>` : ''}
        <button type="button" class="logs-button logs-row-open" ${openAction}
          aria-label="${openLabel}">▸</button>${allowPreview ? '</div>' : ''}
      </td>
    </tr>
  `;
};

const renderHistoryError = (error: string): string =>
  `<p ${LOGS_ROUTE_ERROR_ATTR} role="alert">${e(error)}</p>`;
const LAST_LOADED_RUNS_NOTICE = '<p class="logs-section-note">Showing the last loaded runs.</p>';

const renderFeed = (
  runs: ReadonlyArray<RunFeedRow>,
  loading: boolean,
  error: string | undefined,
  selectedRunId: string | null,
  cards: boolean,
  allowPreview = false,
  previewedRunId?: string,
): string => {
  if (error !== undefined && runs.length === 0) {
    return `${renderHistoryError(error)}<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="refresh-history">Retry history</button>`;
  }
  if (loading && runs.length === 0) {
    return `<p ${LOGS_ROUTE_EMPTY_ATTR}>Loading runs...</p>`;
  }
  if (runs.length === 0) {
    return `<p ${LOGS_ROUTE_EMPTY_ATTR}>No runs match these filters.</p>`;
  }
  const rows = runs.map(row => renderHistoryRow(
    row, row.run_id === selectedRunId, cards, allowPreview, previewedRunId,
  )).join('');
  if (cards) return `<ul class="logs-history-cards" aria-label="Run history" role="list">${rows}</ul>`;
  const compact = previewedRunId !== undefined;
  return `
    <table class="logs-table">
      <caption class="logs-sr-only">Run history</caption>
      <thead>
        <tr>
          <th scope="col">Run</th>
          ${compact ? '' : '<th scope="col">Origin</th>'}
          <th scope="col">Started</th>
          ${compact ? '' : '<th scope="col">Duration</th>'}
          <th scope="col">Outcome</th>
          ${compact ? '' : '<th scope="col">Policy</th>'}
          <th scope="col"><span class="logs-sr-only">${allowPreview ? 'Run actions' : 'Open'}</span></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
};

// D-181 slice 5b — wall-clock wait formatter for the lane line. Mirrors the
// server `/status` `fmtWait` (ms → `45s` / `12m` / `3h`), `—` when idle.
const formatWait = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.round(m / 60)}h`;
};

const renderLanes = (lanes: ReadonlyArray<LaneStatus>): string => {
  if (lanes.length === 0) return '';
  const chips = lanes.map((lane) => {
    const saturated = lane.capacity > 0 && lane.in_use >= lane.capacity;
    const queuedPart = lane.queued > 0
      ? `, ${lane.queued} queued, oldest ${formatWait(lane.oldest_wait_ms)}`
      : '';
    return `<span class="logs-lane" data-lane="${e(lane.lane)}" data-saturated="${saturated}">${e(executionLaneWords(lane.lane))} ${e(String(lane.in_use))}/${e(String(lane.capacity))}${e(queuedPart)}</span>`;
  }).join('');
  return `<div ${LOGS_ROUTE_LANES_ATTR}>${chips}</div>`;
};

type LogsActiveControlAction = 'kill-run' | 'cancel-call' | 'promote-call';

const renderActiveControls = (
  entry: ActiveExecutionEntry,
  pendingAction: LogsActiveControlAction | undefined,
  providerWaitNoteId: string | undefined,
): string => {
  const pendingAttrs = (action: LogsActiveControlAction): string =>
    pendingAction === undefined
      ? ''
      : ` aria-disabled="true"${pendingAction === action
        ? ' aria-busy="true"'
        : ''}`;
  if (entry.entry_kind === 'queued-call') {
    if (entry.queued_call_id === undefined || entry.queued_call_id.length === 0) return '';
    const id = e(entry.queued_call_id);
    const subject = e(activeEntryTitle(entry));
    const moveLabel = pendingAction === 'promote-call' ? 'Moving…' : 'Move to front';
    return `
      <div class="logs-active-controls">
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="promote-call" ${LOGS_ROUTE_QUEUED_CALL_ID_ATTR}="${id}" aria-label="${moveLabel} ${subject} (${id})"${pendingAttrs('promote-call')}>${moveLabel}</button>
        <button type="button" class="logs-button logs-button--danger" ${LOGS_ROUTE_ACTION_ATTR}="cancel-call" ${LOGS_ROUTE_QUEUED_CALL_ID_ATTR}="${id}" aria-label="${pendingAction === 'cancel-call' ? 'Cancelling…' : 'Cancel'} ${subject} (${id})"${pendingAttrs('cancel-call')}>${pendingAction === 'cancel-call' ? 'Cancelling…' : 'Cancel'}</button>
      </div>
    `;
  }
  // Only run and detached-job entries can be killed by run_id. A queued call
  // without its call identity stays read-only; its parent run is not a fallback.
  if (entry.run_id !== undefined && entry.run_id.length > 0) {
    const waiting = providerWaitNoteId !== undefined;
    const [readyLabel, pendingLabel] = waiting ? ['Stop waiting', 'Stopping wait…'] : ['Stop run', 'Stopping…'];
    const label = pendingAction === 'kill-run' ? pendingLabel : readyLabel;
    const describedBy = waiting ? ` aria-describedby="${e(providerWaitNoteId)}"` : '';
    return `
      <div class="logs-active-controls">
        <button type="button" class="logs-button logs-button--danger" ${LOGS_ROUTE_ACTION_ATTR}="kill-run" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(entry.run_id)}" aria-label="${e(`${label} ${activeEntryTitle(entry)} (${entry.run_id})`)}"${describedBy}${pendingAttrs('kill-run')}>${label}</button>
      </div>
    `;
  }
  return '';
};

const activeEntryId = (entry: ActiveExecutionEntry): string =>
  entry.entry_kind === 'queued-call'
    ? entry.queued_call_id ?? entry.run_id ?? ''
    : entry.run_id ?? '';

const renderActiveEntry = (
  entry: ActiveExecutionEntry,
  now: number,
  pendingControls: ReadonlyMap<string, LogsActiveControlAction>,
): string => {
  const stalled = entry.progress.stalled === true;
  const sinceTs = entry.slot_acquired_at ?? entry.started_at;
  const elapsed = Number.isFinite(now) && now >= sinceTs
    ? `<span>${e(formatDuration(now - sinceTs))}</span>`
    : '';
  const laneMeta = entry.lane !== undefined ? `<span>${e(executionLaneWords(entry.lane))}</span>` : '';
  const origin = activeEntryOriginWords(entry.origin);
  const id = activeEntryId(entry);
  const providerWaitNoteId = entry.entry_kind !== 'queued-call' && id !== '' && entry.kill?.mechanism === 'abandon_await'
    ? `logs-active-wait-${encodeURIComponent(id)}` : undefined;
  return `
    <li ${LOGS_ROUTE_ACTIVE_ROW_ATTR}="${e(id)}" data-stalled="${stalled}" data-entry-kind="${e(entry.entry_kind)}">
      <div>
        <p class="logs-active-title">${e(activeEntryTitle(entry))}</p>
        <div class="logs-active-meta">
          <span class="logs-work-state">${e(ACTIVE_STATE_LABELS[entry.state])}</span>
          ${laneMeta}
          ${origin !== undefined ? `<span>${e(origin)}</span>` : ''}
          ${elapsed}
          ${stalled ? '<span>No recent progress (stalled)</span>' : ''}
        </div>
        ${entry.intent === undefined ? '' : `<p class="logs-active-intent">${e(entry.intent)}</p>`}
        ${providerWaitNoteId === undefined ? '' : `<p class="logs-active-control-note" id="${e(providerWaitNoteId)}">The provider may still finish the call.</p>`}
      </div>
      ${renderActiveControls(entry, pendingControls.get(id), providerWaitNoteId)}
    </li>
  `;
};

const renderActivePeek = (
  entries: ReadonlyArray<ActiveExecutionEntry>,
  loading: boolean,
  error: string | undefined,
): string => {
  const consoleHref = e(serializeShellRoute('logs', 'active'));
  const manageLink = `<a class="logs-inline-link" ${LOGS_ROUTE_LINK_ATTR}="manage-active" href="${consoleHref}">Manage active work</a>`;
  const shell = (body: string): string =>
    `<section ${LOGS_ROUTE_PEEK_ATTR}>${body}</section>`;
  const errorLine = error !== undefined
    ? `<p ${LOGS_ROUTE_ERROR_ATTR}>${e(error)}</p>`
    : '';
  if (error !== undefined && entries.length === 0) return shell(errorLine);
  if (loading && entries.length === 0) {
    return shell('<p class="logs-peek-idle">Checking for active runs…</p>');
  }
  if (entries.length === 0) {
    return shell('<p class="logs-peek-idle">Nothing running.</p>');
  }
  const stalled = entries.filter(entry => entry.progress.stalled === true).length;
  return shell(`${errorLine}
    <div class="logs-peek-head">
      <div class="logs-peek-totals">
        <span class="logs-peek-count">${entries.length} active ${entries.length === 1 ? 'entry' : 'entries'}</span>
        ${stalled > 0 ? `<span class="logs-peek-stalled">${stalled} stalled</span>` : ''}
      </div>
      ${manageLink}
    </div>
  `);
};

const renderActive = (
  entries: ReadonlyArray<ActiveExecutionEntry>,
  lanes: ReadonlyArray<LaneStatus>,
  loading: boolean,
  error: string | undefined,
  notice: string | undefined,
  now: number,
  pendingControls: ReadonlyMap<string, LogsActiveControlAction>,
): string => {
  const refreshAttrs = loading
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const refreshLabel = loading ? 'Refreshing…' : 'Refresh';
  const errorLine = error !== undefined
    ? `<p ${LOGS_ROUTE_ERROR_ATTR}>${e(error)}</p>`
    : '';
  const groups = activeWorkGroups(entries);
  const group = (key: 'in-progress' | 'queued', title: string, rows: ReadonlyArray<ActiveExecutionEntry>): string => {
    if (rows.length === 0) return '';
    const headingAttrs = key === 'queued' ? ` id="${QUEUED_WORK_HEADING_ID}" tabindex="-1"` : '';
    return `<section class="logs-work-group" data-recued-logs-work-group="${key}" aria-label="${title}">
      <h3${headingAttrs}>${title} (${rows.length})</h3>
      <ul class="logs-active-feed" role="list">${rows.map(entry => renderActiveEntry(entry, now, pendingControls)).join('')}</ul>
    </section>`;
  };
  const count = groups.queued.length;
  const queuedCount = count === 0 ? '<span>Queued <strong>0</strong></span>'
    : `<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="jump-queued"
        aria-label="Show queued work (${count})">Queued <strong>${count}</strong></button>`;
  const summary = entries.length === 0 ? '' : `<div class="logs-active-summary" role="group" aria-label="Loaded active work">
    <span>In progress <strong>${groups.inProgress.length}</strong></span>
    ${queuedCount}
    <span>Stalled <strong>${groups.stalled}</strong></span>
  </div>`;
  const body = error !== undefined && entries.length === 0
    ? ''
    : loading && entries.length === 0 && lanes.length === 0
      ? `<p ${LOGS_ROUTE_EMPTY_ATTR}>Loading active executions...</p>`
      : entries.length === 0
        ? `<p ${LOGS_ROUTE_EMPTY_ATTR}>No active executions.</p>`
        : group('in-progress', 'In progress', groups.inProgress) + group('queued', 'Waiting for a slot', groups.queued);
  const id = ACTIVE_PANE_IDS.work;
  return `
    <section ${LOGS_ROUTE_ACTIVE_ATTR} id="${id}" aria-labelledby="${id}-heading">
      <div class="logs-active-head">
        <h2 id="${id}-heading" tabindex="-1">Active work</h2>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="refresh-active" aria-label="${refreshLabel} active runs"${refreshAttrs}>${renderActionLabel('refresh', refreshLabel)}</button>
      </div>
      ${error !== undefined && entries.length > 0 ? '<p class="logs-section-note">Showing the last loaded snapshot.</p>' : ''}
      ${summary}
      ${renderLanes(lanes)}
      ${notice !== undefined ? `<p ${LOGS_ROUTE_DEGRADED_ATTR}>${e(notice)}</p>` : ''}
      ${errorLine}${body}
    </section>
  `;
};

// ════════════════════════════════════════════════════════════════
// D-186 Slice C — the live "Active passes" (session-grant) section.
// ════════════════════════════════════════════════════════════════

// Short, user-facing label for each grant_mode (what kind of pass it is).
const PASS_MODE_LABELS: Record<SessionGrantView['grant_mode'], string> = {
  exact: 'one call',
  batch: 'batch',
  open: 'open-ended',
  scoped: 'scoped',
  raw_op: 'direct op',
  // D-177 N.15 — "Allow in this chat": any call of one kind.
  kind: 'one kind',
};

/** "expires in 4m" — recomputed from `expiry_at` at render time so the label
 *  stays fresh between server re-lists (falls back to the server's
 *  `remaining_ttl_ms` snapshot when the row has no `expiry_at`). */
const formatExpiresIn = (grant: SessionGrantView, now: number): string => {
  const remaining =
    grant.expiry_at !== undefined ? grant.expiry_at - now : grant.remaining_ttl_ms;
  if (remaining === undefined) return 'no expiry';
  if (remaining <= 0) return 'expiring';
  return `expires in ${formatWait(remaining)}`;
};

/** What the pass lets through — prefer the operation(s) (most specific), else
 *  the ingredient(s); append the bound connection as "via <conn>". */
const passPermitsSummary = (grant: SessionGrantView): string => {
  const parts: string[] = [];
  // By the names the server gave them ("Send an email"), where it printed "send-email".
  const actions = passActionNames(grant);
  if (actions.length > 0) parts.push(actions.join(', '));
  const conns = shownPassPermits(grant).connection_names ?? [];
  if (conns.length > 0) parts.push(`via ${conns.join(', ')}`);
  return parts.join(' ');
};

/** The remaining budget — a batch grant's count is its items; everything else
 *  shows uses-left. Empty when unbounded (no session grant is, but defensive). */
const passBudgetSummary = (grant: SessionGrantView): string => {
  if (grant.grant_mode === 'batch' && grant.member_count !== undefined) {
    return grant.uses_remaining !== undefined && grant.uses_remaining !== grant.member_count
      ? `${grant.uses_remaining}/${grant.member_count} items left`
      : `${grant.member_count} item${grant.member_count === 1 ? '' : 's'}`;
  }
  if (grant.uses_remaining !== undefined && grant.max_uses !== undefined) {
    return `${grant.uses_remaining}/${grant.max_uses} uses left`;
  }
  return '';
};

const renderPassControls = (grant: SessionGrantView, busy: boolean): string => {
  const pending = busy
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  return `
    <div class="logs-active-controls">
      <button type="button" class="logs-button logs-button--danger" ${LOGS_ROUTE_ACTION_ATTR}="revoke-grant" ${LOGS_ROUTE_GRANT_ID_ATTR}="${e(grant.contract_id)}" aria-label="${e(`${busy ? 'Revoking…' : 'Revoke'} ${grant.display_name} (${grant.contract_id})`)}"${pending}>${busy ? 'Revoking…' : 'Revoke'}</button>
    </div>
  `;
};

const renderPassEntry = (
  grant: SessionGrantView,
  now: number,
  busyIds: ReadonlySet<string>,
): string => {
  const permits = passPermitsSummary(grant);
  const budget = passBudgetSummary(grant);
  return `
    <li ${LOGS_ROUTE_PASS_ROW_ATTR}="${e(grant.contract_id)}" data-grant-mode="${e(grant.grant_mode)}">
      <div>
        <p class="logs-active-title">${e(grant.display_name)}</p>
        <div class="logs-active-meta">
          <span>${e(PASS_MODE_LABELS[grant.grant_mode])}</span>
          ${permits.length > 0 ? `<span>${e(permits)}</span>` : ''}
          <span>${e(formatExpiresIn(grant, now))}</span>
          ${budget.length > 0 ? `<span>${e(budget)}</span>` : ''}
        </div>
      </div>
      ${renderPassControls(grant, busyIds.has(grant.contract_id))}
    </li>
  `;
};

const renderPasses = (
  grants: ReadonlyArray<SessionGrantView>,
  loading: boolean,
  error: string | undefined,
  notice: string | undefined,
  now: number,
  busyIds: ReadonlySet<string>,
): string => {
  const refreshAttrs = loading
    ? ' aria-disabled="true" aria-busy="true"'
    : '';
  const refreshLabel = loading ? 'Refreshing…' : 'Refresh';
  const errorLine = error !== undefined
    ? `<p ${LOGS_ROUTE_ERROR_ATTR}>${e(error)}</p>`
    : '';
  const body = error !== undefined && grants.length === 0
    ? ''
    : loading && grants.length === 0
      ? `<p ${LOGS_ROUTE_EMPTY_ATTR}>Loading active passes...</p>`
      : grants.length === 0
        ? `<p ${LOGS_ROUTE_EMPTY_ATTR}>No active passes.</p>`
        : `<ul class="logs-active-feed" role="list">${grants.map((grant) => renderPassEntry(grant, now, busyIds)).join('')}</ul>`;
  const id = ACTIVE_PANE_IDS.passes;
  return `
    <section ${LOGS_ROUTE_PASSES_ATTR} id="${id}" aria-labelledby="${id}-heading">
      <div class="logs-active-head">
        <h2 id="${id}-heading" tabindex="-1">Active passes</h2>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="refresh-passes" aria-label="${refreshLabel} active passes"${refreshAttrs}>${renderActionLabel('refresh', refreshLabel)}</button>
      </div>
      <p class="logs-section-note">Temporary session permissions. Revoking a pass changes future authorization.</p>
      ${error !== undefined && grants.length > 0 ? '<p class="logs-section-note">Showing the last loaded snapshot.</p>' : ''}
      ${notice !== undefined ? `<p ${LOGS_ROUTE_DEGRADED_ATTR}>${e(notice)}</p>` : ''}
      ${errorLine}${body}
    </section>
  `;
};

const renderErrors = (errors: ReadonlyArray<RecipeError>): string => {
  if (errors.length === 0) {
    return '<p class="logs-detail-row">No run errors recorded.</p>';
  }
  return `
    <ul class="logs-detail-list" role="list">
      ${errors.map((err) => {
        // D-182 — narrow ONLY the structured cli_failure sub-object (executor-
        // gated); the raw err.details blob is never rendered (it can carry secrets).
        const cli = err.details.cli_failure;
        return `
        <li class="logs-detail-row">
          <strong>${err.severity === 'warn' ? 'Warning: ' : ''}${e(err.message)}</strong>
          ${isCliFailureDetail(cli) ? renderCliFailureDetail(cli) : ''}
          <div class="logs-detail-meta">
            ${err.source.step_id ? `<span>step ${e(err.source.step_id)}</span>` : ''}
            ${err.source.ingredient_slug ? `<span>action ${e(err.source.ingredient_slug)}</span>` : ''}
            ${err.retryable ? '<span>can be tried again</span>' : ''}
            <span>${e(formatStepTime(err.timestamp, 'Unknown time'))}</span>
            <span>${e(err.code)}</span>
          </div>
        </li>
      `;
      }).join('')}
    </ul>
  `;
};

const renderApprovals = (detail: RunDetail): string => {
  const approvals = detail.approvals;
  const checkpointRows = approvals.checkpoints.map((checkpoint) => `
    <li class="logs-detail-row">
      <strong>${e(checkpoint.gated_step_id)}</strong>
      <div class="logs-detail-meta">
        <span>checkpoint ${e(checkpoint.checkpoint_id)}</span>
        <span>${e(formatStepTime(checkpoint.created_at))}</span>
      </div>
    </li>
  `).join('');
  const outcome = approvals.outcome !== undefined
    ? `<p class="logs-detail-row">Approval result: ${e(APPROVAL_OUTCOME_LABELS[approvals.outcome])}</p>`
    : '';
  if (checkpointRows.length === 0 && outcome.length === 0) {
    return '<p class="logs-detail-row">No approval is recorded for this run.</p>';
  }
  return `
    ${outcome}
    ${checkpointRows.length > 0
      ? `<ul class="logs-detail-list" role="list">${checkpointRows}</ul>`
      : ''}
  `;
};

const renderGatewayTraceRow = (trace: RunGatewayCallTraceEntry): string => `
  <li class="logs-detail-row">
    <div class="logs-trace-title">
      <strong>${e(trace.does ?? gatewayCallId(trace))}</strong>
      ${renderStatus(trace.verdict)}
    </div>
    <div class="logs-detail-meta">
      ${trace.does === undefined ? '' : `<span>${e(gatewayCallId(trace))}</span>`}
      <span>ref ${e(trace.commit_id)}</span>
      <span>type ${e(trace.kind)}</span>
      <span>${e(formatStepTime(trace.dispatched_at))}</span>
      ${trace.duration_ms !== undefined ? `<span>${e(formatDuration(trace.duration_ms))}</span>` : ''}
      ${trace.cached === true ? '<span>cached</span>' : ''}
    </div>
    ${trace.local_receipt ? `<div data-local-mutation-receipt="${e(trace.local_receipt.receipt_id)}">${trace.local_receipt.kind === 'records' ? 'Records' : 'Calendar'} change confirmed</div>` : ''}
    ${trace.trigger_preapproval ? `<div data-trigger-preapproval="${e(trace.trigger_preapproval.id)}">Pre-approved: ran without asking</div>` : ''}
  </li>
`;

// The kinds' own words, so a kind added there is named here too (B4's form was missing from a copy).
const PREAPPROVED_TRIGGER_WORDS: Readonly<Record<string, string>> = TRIGGER_PREAPPROVAL_TRIGGER_WORDS;

/** D-410 slice 4b — a trigger's pre-approval on the run's page takes a key beside the callers' ("owner_chat|…",
 *  "ai_app:…|…"), so one confirm, one busy state and one focus serve both. */
const triggerPreapprovalKey = (preapproval_id: string): string => `trigger:${preapproval_id}`;

/** A trigger kind this client has words for: one from a newer server keeps the way to Contracts. */
const knownTriggerKind = (kind: string): TriggerPreapprovalKind | undefined =>
  (TRIGGER_PREAPPROVAL_KINDS as readonly string[]).includes(kind) ? kind as TriggerPreapprovalKind : undefined;

const renderTriggerPreapproved = (
  writes: ReadonlyArray<RunPreapprovedWrite>,
  stop: { readonly view: RunStopAllowingView | null; readonly canEnd: boolean } = { view: null, canEnd: false },
): string => {
  if (writes.length === 0) return '';
  const first = writes[0]!;
  const trigger = PREAPPROVED_TRIGGER_WORDS[first.trigger_kind];
  const kind = knownTriggerKind(first.trigger_kind);
  const key = triggerPreapprovalKey(first.preapproval_id);
  const view = stop.view?.key === key ? stop.view : null;
  const keyAttr = `${LOGS_STOP_ALLOWING_KEY_ATTR}="${e(key)}"`;
  // D-410 slice 4b (§17.1) — turned off from here, in the Contracts page's words.
  const confirm = (confirmKind: TriggerPreapprovalKind, busy: boolean): string => `<p class="logs-detail-row">
        <span>${e(triggerPreapprovalTurnOffConfirm(confirmKind))}</span>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing-confirm" ${keyAttr}${
          busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${busy ? 'Working…' : e(TRIGGER_PREAPPROVAL_TURN_OFF)}</button>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing-cancel" ${keyAttr}${
          busy ? ' aria-disabled="true"' : ''}>Cancel</button></p>`;
  // Turned off since: said so, with nothing to press. Turned off from here only when the server says it is still on:
  // an older one does not say, and turning off goes by id (`RunPreapprovedWrite.ended`).
  const controls = first.ended === true
    ? '<p class="logs-detail-row" data-trigger-preapproved-ended>You have turned it off since.</p>'
    : !stop.canEnd || kind === undefined || first.ended !== false
      ? `<p class="logs-detail-row">It stays on until you end it:
        <a class="logs-inline-link" data-trigger-preapproved-end href="${e(serializeShellRoute('contracts'))}">End it under Contracts</a></p>`
      : view?.phase === 'done'
        ? `<p class="logs-detail-row" role="status" tabindex="-1" ${LOGS_STOP_ALLOWING_NOTE_ATTR}="${e(key)}">${e(view.message ?? '')}</p>`
        : view?.phase === 'confirm' || view?.phase === 'busy'
          ? confirm(kind, view.phase === 'busy')
          : `${view?.phase === 'error' ? `<p class="logs-detail-row" role="alert">${e(view.message ?? '')}</p>` : ''}
      <p class="logs-detail-row">It stays on until you end it.
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing" ${keyAttr}>${
          e(TRIGGER_PREAPPROVAL_TURN_OFF)}</button></p>`;
  return `
    <div data-trigger-preapproved>
      <p class="logs-detail-row">Ran without asking, as you allowed ${trigger !== undefined ? `for ${trigger}` : 'ahead'}:</p>
      ${preapprovedWrites(writes, 'data-trigger-preapproved-write')}
      ${controls}
    </div>
  `;
};

/** D-410 slice 4b — what started the run, when an AI automation's record did (§17.1, §17.3): the record and the
 *  automation that made it, then a link to each. Its pre-approval follows, with the way to end it. */
const renderStartedBy = (detail: RunDetail): string => {
  if (detail.started_by === undefined) return '';
  const { sentence, links } = runStartedByWords(detail.started_by);
  return `
    <div data-run-started-by>
      <p class="logs-detail-row">${e(sentence)}</p>${links.length > 0 ? `
      <p class="logs-detail-row">${links.map((link) => `<a class="logs-inline-link" href="${e(link.href)}"${
        link.label !== undefined ? ` aria-label="${e(link.label)}"` : ''}>${e(link.text)}</a>`).join(' ')}</p>` : ''}
    </div>`;
};

/** D-402 slice F5 — where "Stop allowing" stands on the run's page: the card it is on (a caller and a
 *  recipe), and how far it got. */
export interface RunStopAllowingView {
  readonly key: string;
  readonly phase: 'confirm' | 'busy' | 'done' | 'error';
  readonly message?: string;
}
export const LOGS_STOP_ALLOWING_KEY_ATTR = 'data-recued-logs-stop-allowing-key';
export const LOGS_STOP_ALLOWING_NOTE_ATTR = 'data-recued-logs-stop-allowing-note';

const preapprovedWrites = (writes: ReadonlyArray<RunPreapprovedWrite>, preapprovalAttr: string): string => `
      <ul class="logs-detail-list" role="list">
        ${writes.map((write) => `<li class="logs-detail-row" title="${e(write.op)}" ${preapprovalAttr}="${e(write.preapproval_id)}">${e(actionNameOrId(write.op))} · ${
          write.writes === 1 ? 'once' : `${String(write.writes)} times`}</li>`).join('')}
      </ul>`;

/** An "Always" that let this run's writes through: who holds it, and taking it back from here. */
const renderAlwaysPreapproved = (
  writes: ReadonlyArray<RunPreapprovedWrite>,
  stop: { readonly view: RunStopAllowingView | null; readonly canStop: boolean },
): string => {
  const groups = new Map<string, RunPreapprovedWrite[]>();
  for (const write of writes) {
    const key = callerPreapprovalGroupKey(write.caller!, write.recipe_id ?? '');
    groups.set(key, [...(groups.get(key) ?? []), write]);
  }
  return [...groups].map(([key, held]) => {
    const view = stop.view?.key === key ? stop.view : null;
    const keyAttr = `${LOGS_STOP_ALLOWING_KEY_ATTR}="${e(key)}"`;
    const confirm = (busy: boolean) => `<p class="logs-detail-row"><span>It asks again from now on.</span>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing-confirm" ${keyAttr}${
          busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${busy ? 'Working…' : 'Stop allowing'}</button>
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing-cancel" ${keyAttr}${
          busy ? ' aria-disabled="true"' : ''}>Cancel</button></p>`;
    const controls = !stop.canStop
      ? `<p class="logs-detail-row">It stays on until you end it:
        <a class="logs-inline-link" data-trigger-preapproved-end href="${e(serializeShellRoute('contracts'))}">End it under Contracts</a></p>`
      : view?.phase === 'done'
        ? `<p class="logs-detail-row" role="status" tabindex="-1" ${LOGS_STOP_ALLOWING_NOTE_ATTR}="${e(key)}">${e(view.message ?? '')}</p>`
        : view?.phase === 'confirm' || view?.phase === 'busy'
          ? confirm(view.phase === 'busy')
          : `${view?.phase === 'error' ? `<p class="logs-detail-row" role="alert">${e(view.message ?? '')}</p>` : ''}
      <p class="logs-detail-row">It stays on until you end it.
        <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="stop-allowing" ${keyAttr}>Stop allowing</button></p>`;
    return `
    <div data-run-preapproved-always="${e(key)}">
      <p class="logs-detail-row">Ran without asking, as you allowed “Always” for ${e(held[0]!.caller_name ?? 'its caller')}:</p>
      ${preapprovedWrites(held, 'data-run-preapproved-write')}
      ${controls}
    </div>`;
  }).join('');
};

/** D-410 slice 2 — which records the run made or changed, when nobody watched it (spec §8, §17): each linking to its
 *  record's page, which lists the run back. */
const renderMadeOrChanged = (detail: RunDetail): string => {
  const entries = detail.made_or_changed ?? [];
  if (entries.length === 0) return '';
  return `
    <div data-run-made-or-changed>
      <p class="logs-detail-row">Records it made or changed while nobody watched:</p>
      <ul class="logs-detail-list" role="list">
        ${entries.map((entry) => {
          const href = ledgerRecordHref(entry);
          return `<li class="logs-detail-row">${e(ledgerEntryOnRun(entry))}${href !== undefined
            ? ` <a class="logs-inline-link" href="${e(href)}">Open it</a>` : ''}</li>`;
        }).join('')}
      </ul>
    </div>`;
};

/** D-341 slice B1 — what the run made without asking, under its trigger's standing pre-approval:
 *  each op and how many times. A Records write has no gateway row, so this is its only line.
 *  Ruling 10 — it has no end date, so where it shows acting, it says where to end it.
 *  D-402 slice F5 — and under a caller's: this run's own "Yes, this time" (it ended with the run), or
 *  an "Always", which "Stop allowing" ends from here. */
const renderPreapproved = (
  detail: RunDetail,
  stop: { readonly view: RunStopAllowingView | null; readonly canStop: boolean; readonly canEnd?: boolean } =
    { view: null, canStop: false },
): string => {
  const writes = detail.preapproved ?? [];
  if (writes.length === 0) return '';
  const thisRun = writes.filter((write) => write.caller !== undefined && write.this_run === true);
  return [
    renderTriggerPreapproved(writes.filter((write) => write.caller === undefined),
      { view: stop.view, canEnd: stop.canEnd === true }),
    thisRun.length === 0 ? '' : `
    <div data-run-preapproved-this-run>
      <p class="logs-detail-row">Ran without asking, as you approved this run before it started:</p>
      ${preapprovedWrites(thisRun, 'data-run-preapproved-write')}
    </div>`,
    renderAlwaysPreapproved(writes.filter((write) => write.caller !== undefined && write.this_run !== true), stop),
  ].join('');
};

const renderGatewayTrace = (trace: ReadonlyArray<RunGatewayCallTraceEntry>): string =>
  trace.length === 0
    ? '<p class="logs-detail-row">No per-step gateway activity was recorded for this run.</p>'
    : `<div class="logs-gateway-trace">
        <div class="logs-gateway-columns" aria-hidden="true">
          <span>Call</span>
          <span>Result</span>
          <span>Details</span>
        </div>
        <ul class="logs-detail-list" ${LOGS_ROUTE_GATEWAY_TRACE_ATTR} role="list">
          ${trace.map(renderGatewayTraceRow).join('')}
        </ul>
      </div>`;

const renderRecordWarnings = (
  warnings: ReadonlyArray<RunRecordWarning>,
): string => {
  if (warnings.length === 0) return '';
  const label = warnings.length === 1 ? 'Record warning' : 'Record warnings';
  return `
    <div class="logs-record-warnings" ${LOGS_ROUTE_DEGRADED_ATTR} role="note">
      <strong>${label}</strong>
      <ul role="list">
        ${warnings.map((warning) =>
          `<li data-degradation="${e(warning.code)}">${e(warning.message)}</li>`,
        ).join('')}
      </ul>
    </div>
  `;
};

/** D-321 — a program the run started under Warn although its version was not
 *  one the pack was tested with. Stored run data, so every part is escaped. */
const renderUntestedTools = (tools: ReadonlyArray<RunUntestedTool> | undefined): string =>
  (tools ?? []).map((tool) => {
    const name = programDisplayName(tool.tool);
    const used = tool.state === 'untested' && tool.version !== undefined
      ? `This run used ${name} ${tool.version}, a version its pack was not tested with`
      : `This run used ${name}, whose version could not be read`;
    return `<p class="logs-outcome-yield" ${LOGS_ROUTE_UNTESTED_TOOL_ATTR}="${e(tool.tool)}" role="note">${
      e(`${used}; the pack was tested with ${describeTestedRange(tool.tested)}. It ran because ${name} is set to Warn on its pack's page.`)
    }</p>`;
  }).join('');

const renderOutcome = (detail: RunDetail, recordedAction: string): string => {
  const summary = projectRunOutcomeSummary(detail);
  return `
    <section ${LOGS_ROUTE_OUTCOME_ATTR}="${e(detail.audit.status)}" data-tone="${e(summary.tone)}" aria-label="Run outcome" tabindex="-1">
      <p class="logs-outcome-label">Outcome</p>
      <h3 class="logs-outcome-title">${e(summary.title)}</h3>
      <p class="logs-outcome-copy">${e(summary.detail)}</p>
      ${summary.nextStep !== undefined
        ? `<p class="logs-outcome-next"><strong>Next:</strong> ${e(summary.nextStep)}</p>`
        : ''}
      ${summary.action !== undefined
        ? `<a class="logs-outcome-action" href="${e(summary.action.href)}">${e(summary.action.label)}</a>`
        : ''}
      ${recordedAction}
      ${summary.yieldNotice !== undefined
        ? `<p class="logs-outcome-yield" ${LOGS_ROUTE_YIELD_ATTR}="${e(summary.yieldNotice.kind)}" role="note">${e(summary.yieldNotice.message)}</p>`
        : ''}
      ${summary.yieldNotice?.refused !== undefined && summary.yieldNotice.refused.length > 0
        ? `<ul class="logs-outcome-refusals" ${LOGS_ROUTE_REFUSALS_ATTR}>${summary.yieldNotice.refused.map((item) => `<li>${e(item.words)} ${e(item.fix)}${item.link !== undefined
          ? ` <a href="${e(item.link.href)}">${e(item.link.text)}</a>` : ''}</li>`).join('')}</ul>`
        : ''}
      ${renderUntestedTools(detail.audit.untested_tools)}
      ${renderRecordWarnings(summary.recordWarnings)}
    </section>
  `;
};

type ApprovalRequestView = { busy: boolean; error?: string };

const renderApprovalRecovery = (detail: RunDetail, request: ApprovalRequestView | undefined, canRequest: boolean): string => {
  const recovery = detail.approval_recovery;
  if (recovery?.state === 'available' && canRequest) {
    return `<div aria-label="Recover expired approval">
      <p>Continue from the held step using the results of steps that finished.${recovery.expires_at === undefined ? '' : ` Request approval by ${e(formatDateTime(recovery.expires_at))}.`}</p>
      <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="request-approval-again" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(detail.audit.run_id)}"${request?.busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${request?.busy ? 'Requesting approval…' : 'Request approval again'}</button>
      ${request?.error ? `<p role="alert" ${LOGS_ROUTE_ERROR_ATTR}>${e(request.error)}</p>` : ''}
    </div>`;
  }
  if (recovery?.state === 'requested') {
    return `<a class="logs-button" href="${e(runHref(recovery.run_id))}">Open continuation</a>`;
  }
  return '';
};

interface HistoryRunPreview {
  readonly row: RunFeedRow;
  result:
    | { phase: 'loading'; retrying: boolean }
    | { phase: 'ready'; detail: RunDetail }
    | { phase: 'error'; message: string };
}

type HistoryRunIdentity = Pick<RunFeedRow, 'run_id' | 'recipe_id' | 'started_at'>;
const sameHistoryRun = (a: HistoryRunIdentity, b: HistoryRunIdentity): boolean =>
  a.run_id === b.run_id && a.recipe_id === b.recipe_id && a.started_at === b.started_at;

const previewVersion = (row: RunFeedRow): string => JSON.stringify([
  row.status, row.policy_result, row.duration_ms, row.finished_at, row.error_category, row.cli_failure_reason,
  row.run_yield?.items_total, row.run_yield?.items_failed, row.run_yield?.items_mail_paused, row.run_yield?.stopped_at,
  row.run_yield?.items_refused,
]);

const renderHistoryPreviewOutcome = (detail: RunDetail): string => {
  const summary = projectRunOutcomeSummary(detail);
  const audit = detail.audit;
  const recordedError = detailErrors(detail).find(error => error.severity !== 'warn' && error.message.trim())?.message.trim();
  const reason = recordedError && (recordedError.length > 360 ? `${recordedError.slice(0, 360)}…` : recordedError);
  return `
    <h3 class="logs-preview-outcome-title">${e(summary.title)}</h3>
    <p>${e(summary.detail)}</p>
    ${summary.yieldNotice ? `<p role="note">${e(summary.yieldNotice.message)}</p>` : ''}
    ${renderRecordWarnings(summary.recordWarnings)}
    <dl class="logs-preview-facts">
      <dt>Policy decision</dt><dd>${renderPolicy(detail.gateway.policy_result)}</dd>
      <dt>Started</dt><dd>${clientTimeHtml(audit.started_at, { invalidText: String(audit.started_at) })}</dd>
      <dt>Duration</dt><dd>${e(formatDuration(audit.duration_ms))}</dd>
      <dt>Initiated by</dt><dd>${renderOrigin(audit.origin)}</dd>
    </dl>
    ${reason ? `<div class="logs-preview-reason"><strong>Recorded error</strong><p>${e(reason)}</p></div>` : ''}
  `;
};

const renderHistoryPreview = ({ row, result }: HistoryRunPreview): string => {
  const retrying = result.phase === 'loading' && result.retrying;
  const title = e(row.name || row.recipe_id);
  return `
    <aside ${LOGS_HISTORY_PREVIEW_ATTR}="${e(row.run_id)}" role="region" aria-label="Run preview">
      <header>
        <h2 ${LOGS_HISTORY_PREVIEW_HEADING} tabindex="-1" title="${title}">${title}</h2>
        <p class="logs-preview-id" title="${e(row.run_id)}">Run ${e(row.run_id)}</p>
        <button type="button" class="logs-button logs-preview-close" ${LOGS_ROUTE_ACTION_ATTR}="close-preview"
          aria-label="Close preview" title="Close preview">${renderActionIcon('close')}</button>
        <a class="logs-button logs-preview-full" href="${e(runHref(row.run_id))}"
          ${LOGS_ROUTE_ACTION_ATTR}="open-preview-review">Open full review</a>
      </header>
      <div class="logs-preview-body" role="group" aria-label="Preview content" tabindex="0">
        ${result.phase === 'loading' ? '<p role="status">Loading run preview…</p>' : ''}
        ${result.phase === 'ready' ? renderHistoryPreviewOutcome(result.detail) : ''}
        ${result.phase === 'error' ? `<p role="alert">${e(result.message)}</p>` : ''}
        ${result.phase === 'error' || retrying ? `<button type="button" class="logs-button"
          ${LOGS_ROUTE_ACTION_ATTR}="retry-preview"${retrying ? ' aria-disabled="true" aria-busy="true"' : ''}>Retry preview</button>` : ''}
      </div>
    </aside>
  `;
};

const runNeedsAffectedItemVerification = (status: RunAnchorStatus): boolean =>
  status === 'failed'
  || status === 'cancelled'
  || status === 'killed'
  || status === 'in_doubt';

const affectedItemsIntro = (status: RunAnchorStatus): string => {
  if (runNeedsAffectedItemVerification(status)) {
    return 'Check these recorded items before retrying or starting a replacement run.';
  }
  if (status === 'succeeded') {
    return 'Open a recorded item to review what the run used or changed.';
  }
  return 'These items were already involved in the run.';
};

const renderAffectedItems = (
  items: ReadonlyArray<RunAffectedItem>,
  status: RunAnchorStatus,
  inOutcome: boolean,
): string => {
  if (items.length === 0 && !runNeedsAffectedItemVerification(status)) {
    return '';
  }
  const rows = items.map((item, idx) => `
    <li class="logs-affected-row" data-resolution="${e(item.resolution)}">
      <div class="logs-affected-copy">
        <div class="logs-affected-title">
          <span class="logs-affected-relationship">${e(item.relationshipLabel)}</span>
          <strong>${e(item.title)}</strong>
        </div>
        ${renderReferenceIdentity({
          label: 'Reference',
          value: item.recordId,
          className: 'logs-affected-reference',
        })}
        ${item.resolution === 'resolve-source'
          ? '<span class="logs-affected-fallback">Data will check connected sources before opening this record.</span>'
          : item.resolution === 'fallback'
            ? '<span class="logs-affected-fallback">An exact record view is not available for this collection yet.</span>'
            : ''}
      </div>
      ${renderReferenceLink({
        label: item.actionLabel,
        referenceId: item.recordId,
        href: item.href,
        className: 'logs-affected-action',
        attributes: { [LOGS_ROUTE_LINK_ATTR]: `affected:${idx}` },
      })}
    </li>
  `).join('');
  return `
    <section ${LOGS_ROUTE_AFFECTED_ITEMS_ATTR}${inOutcome
      ? ' aria-label="Recorded item"'
      : ` id="${RECORDED_ITEMS_ID}" aria-labelledby="${RECORDED_ITEMS_TITLE_ID}"`}>
      ${inOutcome ? '' : `
        <h3 id="${RECORDED_ITEMS_TITLE_ID}" tabindex="-1">Recorded items</h3>
        <p class="logs-affected-intro">${e(affectedItemsIntro(status))}</p>
      `}
      ${rows.length > 0
        ? `<ul class="logs-affected-list" role="list">${rows}</ul>`
        : '<p class="logs-affected-empty">No item links were recorded. Check the destination app directly before retrying.</p>'}
    </section>
  `;
};

const renderConfirmedChanges = (traces: readonly RunGatewayCallTraceEntry[]): string => {
  const changes = [...new Map(traces.flatMap(({ local_receipt: receipt, records_update: update }) =>
    receipt ? [[receipt.receipt_id, { receipt, update: receipt.kind === 'records' ? update : undefined }] as const] : [],
  )).values()];
  const linked = changes.flatMap(({ receipt, update }) => update === undefined ? [] : [`
    <li class="logs-affected-row logs-confirmed-change" data-local-mutation-receipt="${e(receipt.receipt_id)}">
      <div class="logs-affected-copy">
        <div class="logs-affected-title"><strong>${e(update.id)}</strong></div>
        <span class="logs-affected-reference">${e(update.owner.publisher)}/${e(update.owner.pack_slug)} · ${e(update.entity)}</span>
        <span class="logs-affected-reference">Changed ${e(update.changed_fields.join(', '))} · ${e(formatStepTime(receipt.committed_at))}</span>
      </div>
      <a class="logs-affected-action" ${LOGS_ROUTE_LINK_ATTR}="records-update:${e(receipt.receipt_id)}"
        aria-label="Open record ${e(update.id)}"
        href="${e(recordsRecordAddress({ owner: update.owner, entity: update.entity, id: update.id, expected_incarnation: update.incarnation }))}">Open record</a>
    </li>`]);
  const other = changes.flatMap(({ receipt, update }) => update !== undefined ? [] : [`
    <div class="logs-confirmed-change" data-local-mutation-receipt="${e(receipt.receipt_id)}">
      <h3>${receipt.kind === 'records' ? 'Records' : 'Calendar'} change confirmed</h3>
    </div>`]);
  return `
    ${linked.length === 0 ? '' : `<section ${LOGS_ROUTE_AFFECTED_ITEMS_ATTR} aria-labelledby="logs-confirmed-records-title">
      <h3 id="logs-confirmed-records-title">Confirmed record changes</h3>
      <ul class="logs-affected-list" role="list">${linked.join('')}</ul>
    </section>`}
    ${other.join('')}`;
};

const renderChatReturn = (
  address: ChatPlanAddress | undefined,
): string => address === undefined
  ? ''
  : `<aside ${LOGS_ROUTE_CHAT_RETURN_ATTR} role="note">
      <span>You came here from an action in Chat.</span>
      <a href="${e(serializeChatPlanAddress(address))}" aria-label="Back to the originating Chat action">Back to this Chat action</a>
    </aside>`;

const renderWorkspaceReturn = (address: RunReviewWorkspace | undefined): string => {
  if (address === undefined) return '';
  const href = runReviewWorkspaceHref(address);
  if (href === undefined) return '';
  const source = address.surface === 'recipes' ? 'Recipes' : address.surface === 'packs' ? 'Packs' : 'Approvals';
  const label = address.surface === 'recipes' ? 'Back to Recipe'
    : address.surface === 'packs' ? 'Back to Pack' : 'Back to approval review';
  return `<aside data-logs-workspace-return="${address.surface}" role="note"><span>You came here from ${source}.</span><a href="${e(href)}">${label}</a></aside>`;
};

const renderLogNavigation = (view: 'logs' | 'active', historyHash: string): string => `
  <div class="logs-page-header">
    <header class="logs-header"><h1 class="logs-title" ${LOGS_ROUTE_HEADING_ATTR}>Logs</h1></header>
    <nav class="logs-view-nav" aria-label="Log views">
      <a href="${e(historyHash)}" ${LOGS_ROUTE_LINK_ATTR}="view-history"${view === 'logs' ? ' aria-current="page"' : ''}>History</a>
      <a href="${e(serializeShellRoute('logs', 'active'))}" ${LOGS_ROUTE_LINK_ATTR}="view-active"${view === 'active' ? ' aria-current="page"' : ''}>Active</a>
    </nav>
  </div>
`;

const renderActiveViews = (pane: ActiveLogsPane): string => `
  <div class="logs-active-views" role="group" aria-label="Active Logs views">
    <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="show-active-work"
      aria-controls="${ACTIVE_PANE_IDS.work}" aria-pressed="${pane === 'work'}">Work</button>
    <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="show-active-passes"
      aria-controls="${ACTIVE_PANE_IDS.passes}" aria-pressed="${pane === 'passes'}">Active passes</button>
  </div>
`;

const KEEP_RUN_ACTION = 'keep-run';

const renderDetail = (
  detail: RunDetail | null,
  selectedRunId: string | null,
  loading: boolean,
  retrying: boolean,
  error: string | undefined,
  returnToChat?: ChatPlanAddress,
  returnToReception?: string,
  summaryHtml = '',
  recipeName?: string,
  technicalOpen = false,
  returnToWorkspace?: RunReviewWorkspace,
  /** D-402 slice F5 — "Stop allowing" on the run's page. An object, last: a shifted argument is a
   *  type error, never a silent swap. D-410 slice 4b — and turning off its trigger's pre-approval (`canEnd`). */
  stopAllowing: { readonly view: RunStopAllowingView | null; readonly canStop: boolean; readonly canEnd?: boolean } =
    { view: null, canStop: false },
  approvalRequest?: { readonly view: ApprovalRequestView | undefined; readonly canRequest: boolean },
  canCompare = false,
  retry?: { busy: boolean; error?: string },
  keepRun?: { busy: boolean; error?: string },
): string => {
  if (error !== undefined) {
    return `<section ${LOGS_ROUTE_DETAIL_ATTR} aria-label="Run detail"><h2 ${LOGS_ROUTE_DETAIL_HEADING_ATTR}="${e(selectedRunId ?? '')}" tabindex="-1">Run detail</h2><p ${LOGS_ROUTE_ERROR_ATTR} role="alert">${e(error)}</p>${selectedRunId === null
      ? ''
      : `<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="retry-detail" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(selectedRunId)}">${renderActionLabel('refresh', 'Retry')}</button>`}</section>`;
  }
  if (loading || detail === null) {
    return `<section ${LOGS_ROUTE_DETAIL_ATTR} aria-label="Run detail" aria-busy="true"><h2 ${LOGS_ROUTE_DETAIL_HEADING_ATTR}="${e(selectedRunId ?? '')}" tabindex="-1">Run detail</h2><p ${LOGS_ROUTE_EMPTY_ATTR} role="status">Loading ${e(selectedRunId ?? 'run')}...</p>${retrying && selectedRunId !== null
      ? `<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="retry-detail" ${LOGS_ROUTE_RUN_ID_ATTR}="${e(selectedRunId)}" aria-disabled="true" aria-busy="true">${renderActionLabel('refresh', 'Retrying…')}</button>`
      : ''}</section>`;
  }

  const audit = detail.audit;
  const askId = detail.approvals.ask_id ?? audit.ask_id;
  const affectedItems = projectRunAffectedItems(
    detail.links, audit, returnToChat, returnToReception, returnToWorkspace,
  );
  const [record] = affectedItems;
  // A source lookup still addresses the recorded item by ID.
  const inlineRecord = affectedItems.length === 1 && record !== undefined && record.resolution !== 'fallback';
  const recordedItems = renderAffectedItems(affectedItems, audit.status, inlineRecord);
  const recordedAction = inlineRecord ? recordedItems : affectedItems.length === 0 ? ''
    : `<button type="button" class="logs-button logs-review-recorded-items"
        ${LOGS_ROUTE_ACTION_ATTR}="${REVIEW_RECORDED_ITEMS_ACTION}" aria-controls="${RECORDED_ITEMS_ID}">Review recorded items</button>`;
  const itemReview = `
    ${renderConfirmedChanges(detail.gateway.per_call_trace)}
    ${inlineRecord ? '' : recordedItems}
  `.trim();
  const compareAction = canCompare && canCompareRun(audit)
    ? `<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="compare-runs">Compare runs</button>` : '';
  const keepAction = keepRun && detail.kept_at !== undefined
    ? `<button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="${KEEP_RUN_ACTION}"
          ${keepRun.busy ? 'aria-disabled="true" aria-busy="true"' : ''}>${
            keepRun.busy ? 'Saving…' : detail.kept_at === null ? 'Keep run' : 'Stop keeping'
          }</button>
       ${keepRun.error ? `<p role="alert" ${LOGS_ROUTE_ERROR_ATTR}>${e(keepRun.error)}</p>` : ''}` : '';
  return `
    <section ${LOGS_ROUTE_DETAIL_ATTR}="${e(audit.run_id)}" aria-label="Run detail">
      <div class="logs-run-header">
        <div class="logs-run-header-title">
          <h2 ${LOGS_ROUTE_DETAIL_HEADING_ATTR}="${e(audit.run_id)}" tabindex="-1">${e(recipeName?.trim() || audit.recipe_id)}</h2>
          <p class="logs-run-id">${recipeName !== undefined && recipeName !== audit.recipe_id ? `${e(audit.recipe_id)} · ` : ''}Run ${e(audit.run_id)}</p>
        </div>
        ${renderOutcome(detail, recordedAction)}
      </div>
      ${detail.recovered_from_run_id ? `<p>Continued from an expired approval. <a href="${e(runHref(detail.recovered_from_run_id))}">Open original run</a></p>` : ''}
      ${renderApprovalRecovery(detail, approvalRequest?.view, approvalRequest?.canRequest === true)}
      ${detail.prepare_retry_available && retry ? `<p><button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="prepare-retry"${retry.busy ? ' aria-disabled="true" aria-busy="true"' : ''}>${retry.busy ? 'Preparing retry…' : 'Prepare retry'}</button></p>
      ${retry.error ? `<p ${LOGS_ROUTE_ERROR_ATTR} role="alert">${e(retry.error)}</p>` : ''}` : ''}
      <div data-run-records-undo></div>
      ${detail.failed_run_test_available ? `<p><a class="logs-button" href="${e(serializeShellRoute('kitchen', 'recipe', audit.recipe_id, 'failed-run', audit.run_id))}">Use failed run as a test</a></p>` : ''}
      <div class="logs-review-grid${itemReview.length > 0 ? ' logs-review-grid-with-items' : ''}">
        ${itemReview.length > 0 ? `<div class="logs-review-primary">${itemReview}</div>` : ''}
        <aside class="logs-review-evidence" aria-label="Run evidence">
          <section class="logs-evidence-section" aria-labelledby="logs-decisions-title">
            <h3 id="logs-decisions-title">Approvals and decisions</h3>
            <p class="logs-detail-row">Permission decision: ${renderPolicy(detail.gateway.policy_result)}</p>
            ${renderApprovals(detail)}
            ${renderStartedBy(detail)}
            ${renderPreapproved(detail, stopAllowing)}
            ${renderMadeOrChanged(detail)}
            ${renderRunLinks({
              run_id: audit.run_id,
              recipe_id: audit.recipe_id,
              status: audit.status,
              policy_result: detail.gateway.policy_result,
              links: detail.links,
              ...(askId !== undefined ? { ask_id: askId } : {}),
            })}
          </section>
          <section class="logs-evidence-section" aria-labelledby="logs-errors-title">
            <h3 id="logs-errors-title">Errors</h3>
            ${renderErrors(detailErrors(detail))}
          </section>
        </aside>
      </div>
      <dl class="logs-run-context">
        <div><dt>Initiated by</dt><dd>${renderOrigin(audit.origin)}</dd></div>
        <div><dt>Started</dt><dd>${e(formatStepTime(audit.started_at))}</dd></div>
        <div><dt>Duration</dt><dd>${e(formatDuration(audit.duration_ms))}</dd></div>
      </dl>
      ${compareAction || keepAction || summaryHtml
        ? `<section class="logs-run-actions" aria-label="Run actions">${compareAction}${keepAction}${summaryHtml}</section>` : ''}
      <details class="logs-technical" data-recued-logs-technical="${e(audit.run_id)}"${technicalOpen ? ' open' : ''}>
        <summary data-recued-logs-technical-toggle>Technical evidence</summary>
        <div class="logs-technical-overview">
          <p class="logs-technical-note">Recorded gateway calls, permission checks and local change receipts.</p>
          <div class="logs-technical-run">
            <div class="logs-detail-meta">
              <span>run ${e(audit.run_id)}</span>
              <span>hash ${e(audit.recipe_hash)}</span>
              ${renderStatus(audit.status)}
              ${audit.error_category !== undefined ? renderErrorCategory(audit.error_category) : ''}
            </div>
            <p class="logs-detail-row">Trigger source: ${e(audit.trigger_source ?? 'not recorded')}</p>
            ${audit.instance_id !== null ? `<p class="logs-detail-row">Instance: ${e(audit.instance_id)}</p>` : ''}
            ${audit.output_string !== undefined
              ? `<p ${LOGS_ROUTE_REDACTED_IO_ATTR}>Redacted output is recorded for this run.</p>`
              : `<p ${LOGS_ROUTE_REDACTED_IO_ATTR}>No redacted output summary recorded.</p>`}
            <div class="logs-row-links">${renderReferenceLink({
              label: 'Run link', referenceId: audit.run_id,
              href: runHref(audit.run_id, returnToChat, returnToReception, returnToWorkspace),
              attributes: { [LOGS_ROUTE_LINK_ATTR]: 'audit' },
            })}</div>
          </div>
          <div class="logs-technical-gateway">
            <h3>Gateway</h3>
            <p class="logs-detail-row">Recorded result: ${renderPolicy(detail.gateway.policy_result)}</p>
          </div>
        </div>
        ${renderGatewayTrace(detail.gateway.per_call_trace)}
      </details>
    </section>
  `;
};

const targetWithAction = (ev: Event): HTMLElement | null => {
  const target = ev.target as (Element & {
    closest?: (selector: string) => Element | null;
  }) | null;
  return target?.closest?.(`[${LOGS_ROUTE_ACTION_ATTR}]`) as HTMLElement | null;
};

const buildQuery = (
  filters: RunsFilters,
  cursor: ExecutionListCursor | null,
  now: number,
): ExecutionListQuery => {
  const query: ExecutionListQuery = { limit: DEFAULT_LIMIT };
  if (filters.kept_only) query.kept_only = true;
  if (filters.status !== 'all') query.status = [filters.status];
  if (filters.origin !== 'all') query.origin = [filters.origin];
  const recipeId = filters.recipe_id.trim();
  if (recipeId.length > 0) query.recipe_id = recipeId;
  if (filters.contract_id !== undefined) query.contract_id = filters.contract_id;
  const range = TIME_RANGE_MS[filters.time_range];
  if (range !== undefined) query.since = now - range;
  if (cursor !== null) query.cursor = cursor;
  return query;
};

const dedupeRuns = (
  rows: ReadonlyArray<RunFeedRow>,
): ReadonlyArray<RunFeedRow> => {
  const byId = new Map<string, RunFeedRow>();
  for (const row of rows) byId.set(row.run_id, row);
  return [...byId.values()];
};

export const bootstrapLogsRoute = (
  opts: BootstrapLogsRouteOptions,
): RunsRoute => {
  const doc = opts.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapLogsRoute: no document available - pass `opts.document` for non-browser environments',
    );
  }

  if (doc.head.querySelector(`style[${LOGS_ROUTE_STYLES_MARKER}]`) === null) {
    const style = doc.createElement('style');
    style.setAttribute(LOGS_ROUTE_STYLES_MARKER, '');
    style.textContent = [
      LOGS_ROUTE_STYLES,
      REFERENCE_PROVENANCE_STYLES,
      RefPicker.REF_PICKER_STYLES,
    ].join(
      '\n',
    );
    doc.head.appendChild(style);
  }

  const routeRoot = doc.createElement('div');
  routeRoot.setAttribute(LOGS_ROUTE_HOST_ATTR, '');
  opts.root.appendChild(routeRoot);
  const runComparison = createRunComparisonDialog(doc, opts.listCaller && opts.getCaller ? {
    list: opts.listCaller, get: opts.getCaller,
    labels: { status: STATUS_LABELS, policy: POLICY_LABELS, approval: APPROVAL_OUTCOME_LABELS },
  } : undefined);
  const previewBreakpoint = doc.defaultView?.matchMedia?.(LOGS_DESKTOP_MEDIA);
  const compactHistoryBreakpoint = doc.defaultView?.matchMedia?.(LOGS_COMPACT_HISTORY_MEDIA);

  // R17 — fixed for this mount; the shell remounts the route on a
  // #logs ↔ #logs/active hash change. 'active' = the full operator console;
  // 'logs' = the default History view with an Active summary.
  const view: 'logs' | 'active' = opts.initialView ?? 'logs';

  const continuityNamespace = historyNamespace(opts.listCaller ?? opts.root);
  const listContinuityKey = (scope: string): string =>
    `${continuityNamespace}:list:${scope}`;
  const runContinuityKey = (runId: string): string =>
    `${continuityNamespace}:run:${runId}`;
  const rememberedHistory = readListContinuity<RunHistoryState>(
    doc,
    view === 'active'
      ? `${continuityNamespace}:last-history`
      : opts.initialRunId === undefined
        ? listContinuityKey(opts.initialContractId === undefined
          ? opts.initialRecipeId ?? '' : `contract:${opts.initialContractId}`)
        : runContinuityKey(opts.initialRunId),
  );
  let listRecipeScope = rememberedHistory?.filter?.recipeScope
    ?? opts.initialRecipeId ?? '';
  let listContractScope = rememberedHistory?.filter === undefined
    ? opts.initialContractId : rememberedHistory.filter.contractScope;
  let filters: RunsFilters = rememberedHistory?.filter === undefined
    ? { ...defaultRunsFilters(), recipe_id: opts.initialRecipeId ?? '',
        ...(opts.initialContractId === undefined ? {} : { contract_id: opts.initialContractId }) }
    : { ...rememberedHistory.filter.draft };
  let appliedFilters: RunsFilters = rememberedHistory?.filter === undefined
    ? { ...filters } : { ...rememberedHistory.filter.applied };
  let advancedFiltersOpen = rememberedHistory?.filter?.advancedFiltersOpen ?? false;
  let loadedPages = 0;
  const pagesToRestore = rememberedHistory?.page ?? 1;
  let historyLoaded = false;
  let pendingHistoryRestore = opts.initialRunId === undefined
    ? rememberedHistory : null;
  let returnHistory = rememberedHistory;
  let runs: ReadonlyArray<RunFeedRow> = [];
  let historyPreview: HistoryRunPreview | null = null;
  let nextCursor: ExecutionListCursor | null = null;
  let selectedRunId: string | null = opts.initialRunId ?? null;
  let canKeepRuns = false;
  const pendingKeeps = new Set<string>();
  const keepErrors = new Map<string, string>();
  let searchReview = opts.searchReview, searchReturnHash = opts.searchReturnHash;
  // D-402 slice F5 — "Stop allowing" on the open run's page, and where focus goes once it repaints.
  let stopAllowingView: (RunStopAllowingView & { readonly run_id: string }) | null = null;
  let pendingStopAllowingFocus: { readonly key: string; readonly target: 'idle' | 'confirm' | 'note' } | null = null;
  let selectedRun: RunDetail | null = null;
  const initialFocusRunId = opts.initialRunId ?? null;
  let pendingInitialRunFocus = initialFocusRunId !== null;
  // The Chat return is meaningful only for the exact inbound run. A later
  // History selection becomes an ordinary Logs drill-down and drops it.
  const chatReturnRunId =
    opts.chatReturn !== undefined && selectedRunId !== null
      ? selectedRunId
      : null;
  let chatReturn =
    chatReturnRunId === null ? undefined : opts.chatReturn;
  const receptionReturnRunId = opts.receptionReturn === undefined ? null : selectedRunId;
  let receptionReturn = opts.receptionReturn === undefined ? undefined : customerWorkReturnHash(opts.receptionReturn);
  let workspaceReturn = selectedRunId !== null && opts.workspaceReturn !== undefined
    && runReviewWorkspaceHref(opts.workspaceReturn) !== undefined ? opts.workspaceReturn : undefined;
  const workspaceReturnRunId = workspaceReturn === undefined ? null : selectedRunId;
  const historyListAddress = () => {
    if (listContractScope !== undefined) {
      return hierarchicalAddress('logs', hierarchicalLevel(`contract:${listContractScope}`, 'contract', listContractScope));
    }
    const recipeId = listRecipeScope.trim();
    return recipeId.length === 0 ? hierarchicalAddress('logs')
      : hierarchicalAddress('logs', hierarchicalLevel(`recipe:${recipeId}`, 'recipe', recipeId));
  };
  const logsListAddress = () => view === 'active'
    ? hierarchicalAddress('logs', hierarchicalLevel('view:active', 'active'))
    : historyListAddress();
  const logsRunAddress = (
    runId: string,
    returnToChat?: ChatPlanAddress,
  ) => hierarchicalAddressFromHash(
    'logs',
    runHref(runId, returnToChat, receptionReturn, workspaceReturn),
    hierarchicalLevel(`run:${runId}`, runId),
  );
  const logsHistory = createHierarchicalHistory({
    initial: selectedRunId === null
      ? logsListAddress()
      : logsRunAddress(selectedRunId, chatReturn),
    history: () => doc.defaultView?.history,
    onCommit: (address) => opts.onHashSync?.(address.hash),
  });
  const nativeReturnState = (runId: string) => ({
    recuedLogsReturn: {
      namespace: continuityNamespace, runId, listHash: logsListAddress().hash,
    },
  });
  let ownsNativeListEntry = false;
  try {
    const state = doc.defaultView?.history?.state?.recuedLogsReturn as
      { namespace?: unknown; runId?: unknown; listHash?: unknown } | undefined;
    ownsNativeListEntry = rememberedHistory !== null && selectedRunId !== null
      && state?.namespace === continuityNamespace && state.runId === selectedRunId
      && state.listHash === logsListAddress().hash;
  } catch { /* Embedded hosts can restrict History state. */ }
  let loadingFeed = false;
  let loadingMore = false;
  // Distinguish an explicit filter submission from initial/broadcast loads so
  // Apply can own the keyboard action with precise progress copy while every
  // feed read still shares one visible, single-flight boundary.
  let applyingFilters = false;
  let clearingFilters = false;
  let refreshingHistory = false;
  let queuedHistoryRefresh = false;
  let pendingLoadMoreFocus = false;
  let pendingLoadedRunFocusId: string | null = null;
  let loadingDetail = false;
  let retryingDetail = false;
  // A row activation is an in-page master → detail navigation. Delay its focus
  // handoff until the final detail/error paint; the loading heading is itself
  // replaced. Once focused, later feed/active repaints restore the same owner.
  let pendingDetailFocusRunId: string | null = null;
  let errors: RunsLoadErrors = {};
  let disposed = false;
  const localUndoControls = new Map<string, HTMLElement>();
  let runUndoControl: { run: RunDetail; node: HTMLElement } | undefined;
  const pendingUndoIds = new Set<string>();
  const approvalRequests = new Map<string, ApprovalRequestView>();
  const localUndo = opts.localUndo === undefined ? undefined : {
    ...opts.localUndo,
    decide: async (args: Parameters<LocalUpdateUndoCallers['decide']>[0]) => {
      pendingUndoIds.add(args.undo_id);
      try { return await opts.localUndo!.decide(args); }
      finally { pendingUndoIds.delete(args.undo_id); }
    },
  };
  let runSummaryCopyState: RunSummaryCopyState = 'idle';
  let runSummaryCopySeq = 0;
  let cancelRunSummaryCopy: (() => void) | null = null;
  const resetRunSummaryCopy = (): void => {
    runSummaryCopySeq += 1;
    cancelRunSummaryCopy?.();
    cancelRunSummaryCopy = null;
    runSummaryCopyState = 'idle';
  };
  let feedSeq = 0;
  let detailSeq = 0;
  let retryBusy = false;
  let retryError: string | undefined;
  let retryModal: RetryModal | null = null;
  const retryButton = () => routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="prepare-retry"]`);
  const resetRunRetry = (): void => {
    retryModal?.destroy();
    retryModal = null;
    retryBusy = false;
    retryError = undefined;
  };
  // D-181 slice 5b — the live Active section.
  let activeEntries: ReadonlyArray<ActiveExecutionEntry> = [];
  let lanes: ReadonlyArray<LaneStatus> = [];
  let loadingActive = false;
  let activeSeq = 0;
  let activeNotice: string | undefined;
  const pendingControls = new Map<string, LogsActiveControlAction>();
  // A successful control ACK is authoritative even when the defensive active
  // re-list fails or briefly returns a pre-action snapshot. Filter that entry
  // until one successful snapshot proves it absent, then release the id.
  const locallyRetiredActiveIds = new Set<string>();
  const hasActiveSection = opts.activeCaller !== undefined;
  const activeRefreshDebounceMs = opts.activeRefreshDebounceMs ?? 250;
  let activeRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  // D-186 Slice C — the live "Active passes" (session-grant) section. Reuses
  // the active section's debounce window for its bus-delta re-list.
  let sessionGrants: ReadonlyArray<SessionGrantView> = [];
  let loadingGrants = false;
  let grantsSeq = 0;
  let grantsNotice: string | undefined;
  const busyGrantIds = new Set<string>();
  const searchReviewBusy = (): boolean => loadingDetail || pendingControls.size > 0 || busyGrantIds.size > 0
    || pendingUndoIds.size > 0 || stopAllowingView?.phase === 'busy';
  const locallyRevokedGrantIds = new Set<string>();
  const hasPassesSection = opts.grantsListCaller !== undefined;
  let grantsRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  let activePane: ActiveLogsPane = hasActiveSection ? 'work' : 'passes';
  const useActiveViews = (): boolean => hasActiveSection && hasPassesSection && previewBreakpoint?.matches === false;
  const activePaneHeading = () => routeRoot.querySelector?.<HTMLElement>(`#${ACTIVE_PANE_IDS[activePane]}-heading`);
  const queuedWorkHeading = () => routeRoot.querySelector?.<HTMLElement>(`#${QUEUED_WORK_HEADING_ID}`);

  // Recipe filter combobox (★ ref-picker). `recipeNameOptions` loads once
  // from `recipe.list`; the picker filters them client-side. The single
  // source of truth for the chosen recipe stays `filters.recipe_id` — the
  // resting selection is derived from it at render time.
  let recipeNameOptions: ReadonlyArray<RefPicker.RefPickerOption> = [];
  let recipePicker: RefPicker.RefPickerHandle | null = null;

  const resolveRecipeSelection = (): RefPicker.RefPickerSelection | null => {
    const id = filters.recipe_id.trim();
    if (id === '') return null;
    const match = recipeNameOptions.find((option) => option.id === id);
    return { id, label: match?.label ?? id };
  };

  // "Run by": here while the page was opened on one contract's runs, or keeps that filter from before.
  let contractNames: ReadonlyArray<{ readonly id: string; readonly name: string }> = [];
  const contractName = (id: string | undefined): string | undefined => contractNames.find((one) => one.id === id)?.name;
  const runByOptions = (): readonly { readonly id: string; readonly name: string }[] | null => {
    const chosen = filters.contract_id ?? appliedFilters.contract_id;
    if (chosen === undefined && opts.initialContractId === undefined) return null;
    return chosen === undefined || contractNames.some((one) => one.id === chosen)
      ? contractNames : [{ id: chosen, name: 'The one you came from' }, ...contractNames];
  };

  const recipeSearch = (
    query: string,
  ): Promise<readonly RefPicker.RefPickerOption[]> =>
    Promise.resolve(RefPicker.filterRefOptions(recipeNameOptions, query));

  // Mount once the shell first exists, then re-attach after every full
  // re-paint — the picker keeps its own state, so `rewire` restores an
  // open dropdown / in-progress query / focus.
  const hasFilterDraft = (): boolean =>
    filters.status !== appliedFilters.status || filters.origin !== appliedFilters.origin
    || filters.recipe_id.trim() !== appliedFilters.recipe_id.trim()
    || filters.time_range !== appliedFilters.time_range || Boolean(filters.kept_only) !== Boolean(appliedFilters.kept_only)
    || filters.contract_id !== appliedFilters.contract_id;
  const paintFilterDraft = (): void => {
    const notice = routeRoot.querySelector?.<HTMLElement>('[data-recued-logs-filter-draft]');
    if (notice) notice.hidden = !hasFilterDraft();
  };

  const mountRecipePicker = (): void => {
    if (recipePicker === null) {
      recipePicker = RefPicker.wireRefPicker(routeRoot, {
        search: recipeSearch,
        config: RECIPE_PICKER_CONFIG,
        minChars: 0,
        initialValue: resolveRecipeSelection(),
        // Mirror the old free-text input: stage the filter; the Apply
        // button applies it (no auto-refetch on pick).
        onChange: (selection) => {
          filters = { ...filters, recipe_id: selection?.id ?? '' };
          paintFilterDraft();
        },
      });
    } else {
      recipePicker.rewire(routeRoot);
    }
  };

  const isDesktopHistory = (): boolean =>
    view === 'logs' && selectedRunId === null && previewBreakpoint?.matches === true;
  const canPreviewHistory = (): boolean => isDesktopHistory() && opts.getCaller !== undefined;
  const historyRunButton = (id: string | null | undefined, action = 'open-detail'): HTMLElement | undefined =>
    id == null ? undefined : Array.from(routeRoot.querySelectorAll?.<HTMLElement>(
      `button[${LOGS_ROUTE_ACTION_ATTR}="${action}"]`,
    ) ?? []).find(node => node.getAttribute(LOGS_ROUTE_RUN_ID_ATTR) === id);
  const historyHeading = (): HTMLElement | null | undefined =>
    routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_HEADING_ATTR}]`);
  const focusHistoryRun = (id: string | null | undefined, action = PREVIEW_RUN_ACTION): void => {
    const runButton = historyRunButton(id, action) ?? historyRunButton(id);
    if (!focusListTarget(runButton)) {
      const heading = historyHeading();
      heading?.setAttribute('tabindex', '-1');
      focusListTarget(heading);
    }
  };
  const historyPreviewElement = () => routeRoot.querySelector?.<HTMLElement>(`[${LOGS_HISTORY_PREVIEW_ATTR}]`);
  const historyPreviewHeading = () => routeRoot.querySelector?.<HTMLElement>(`[${LOGS_HISTORY_PREVIEW_HEADING}]`);

  // The table has fewer columns beside a preview, so a row's height can
  // change. Anchor the first visible run when the history changes width.
  const historyListAnchor = (): { id: string; top: number } | undefined => {
    const viewport = opts.root.getBoundingClientRect();
    for (const row of routeRoot.querySelectorAll<HTMLElement>(`[${LOGS_ROUTE_ROW_ATTR}]`)) {
      const { top, bottom } = row.getBoundingClientRect();
      const id = row.getAttribute(LOGS_ROUTE_ROW_ATTR);
      if (id && bottom > viewport.top && top < viewport.bottom) return { id, top };
    }
    return undefined;
  };

  const rememberHistory = (focusedId?: string): void => {
    const active = doc.activeElement as HTMLElement | null | undefined;
    const rowId = focusedId
      ?? active?.getAttribute?.(LOGS_ROUTE_RUN_ID_ATTR) ?? undefined;
    const snapshot: ListContinuitySnapshot<RunHistoryState> = {
      filter: {
        draft: { ...filters }, applied: { ...appliedFilters },
        recipeScope: listRecipeScope,
        ...(listContractScope === undefined ? {} : { contractScope: listContractScope }),
        advancedFiltersOpen: historyFiltersDisclosure()?.open ?? advancedFiltersOpen,
      },
      page: Math.max(1, loadedPages),
      ...(rowId === undefined ? {} : { focusedId: rowId }),
      focusKind: active?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === PREVIEW_RUN_ACTION
        && active.getAttribute(LOGS_ROUTE_RUN_ID_ATTR) === rowId ? PREVIEW_RUN_ACTION : undefined,
      scroll: readListScroll(opts.root),
    };
    returnHistory = updateListContinuity(doc, listContinuityKey(
      listContractScope === undefined ? listRecipeScope : `contract:${listContractScope}`), snapshot);
    updateListContinuity(doc, `${continuityNamespace}:last-history`, snapshot);
    if (focusedId !== undefined) {
      updateListContinuity(doc, runContinuityKey(focusedId), snapshot);
    }
  };

  const placeRunActions = (): void => {
    const actions = routeRoot.querySelector?.<HTMLElement>('.logs-run-actions');
    const detail = actions?.closest?.(`[${LOGS_ROUTE_DETAIL_ATTR}]`);
    const header = detail?.querySelector(':scope > .logs-run-header');
    if (!actions || !detail || !header) return;
    const desktop = previewBreakpoint?.matches === true;
    if ((actions.parentElement === header) === desktop) return;
    const anchor = desktop ? header.querySelector(`[${LOGS_ROUTE_OUTCOME_ATTR}]`)
      : detail.querySelector(':scope > .logs-technical');
    if (!anchor) return;

    // Move the same controls when crossing the breakpoint so other run
    // controls and a pending clipboard request keep their ownership.
    const active = doc.activeElement as HTMLElement | null;
    const focused = actions.contains(active) ? active : null;
    const field = actions.querySelector('textarea');
    const scrollTop = field?.scrollTop;
    const selection = field && focused === field
      ? [field.selectionStart, field.selectionEnd, field.selectionDirection] as const : null;
    anchor.before(actions);
    if (focused) {
      focused.focus({ preventScroll: true });
      if (selection && field) field.setSelectionRange(...selection);
      focused.scrollIntoView?.({ block: 'nearest' });
    }
    if (field && scrollTop !== undefined) field.scrollTop = scrollTop;
  };

  // The columns start below the header's measured height, including wrapped text.
  const measureStickyHeaders = (): HTMLElement[] => {
    const reviewHeader = routeRoot.querySelector?.<HTMLElement>(':scope > .logs-review-header--sticky');
    if (reviewHeader) {
      const height = `${reviewHeader.getBoundingClientRect().height}px`;
      routeRoot.style.setProperty('--logs-review-header-block-size', height);
      opts.root.style.setProperty('--logs-review-header-block-size', height);
      return [reviewHeader];
    }
    const toolbar = routeRoot.querySelector?.<HTMLElement>('.logs-history-list--sticky > .logs-history-head');
    if (!toolbar) return [];
    const columns = isDesktopHistory()
      ? routeRoot.querySelector?.<HTMLElement>('.logs-history-list--sticky .logs-table thead') : null;
    const toolbarHeight = Math.ceil(toolbar.getBoundingClientRect().height);
    const columnsHeight = Math.ceil(columns?.getBoundingClientRect().height ?? 0);
    opts.root.style.setProperty('--logs-history-toolbar-block-size', `${toolbarHeight}px`);
    opts.root.style.setProperty('--logs-history-columns-block-size', `${columnsHeight}px`);
    return columns ? [toolbar, columns] : [toolbar];
  };
  const stickyHeaderObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(measureStickyHeaders) : undefined;
  const historyFiltersDisclosure = (): HTMLDetailsElement | undefined =>
    routeRoot.querySelector?.<HTMLDetailsElement>('.logs-filter-more') ?? undefined;
  const recordedItemsHeading = (): HTMLElement | null | undefined =>
    routeRoot.querySelector?.<HTMLElement>(`#${RECORDED_ITEMS_TITLE_ID}`);

  const render = (): void => {
    runComparison.sync();
    opts.onDesktopHistoryChange?.(isDesktopHistory());
    stickyHeaderObserver?.disconnect();
    const historyVisible = view === 'logs' && selectedRunId === null;
    const compactHistory = compactHistoryBreakpoint?.matches === true;
    const stickyHistory = historyVisible && runs.length > 0;
    const toolbarError = stickyHistory ? errors.feed : undefined;
    routeRoot.setAttribute('data-recued-logs-history-loading', String(loadingFeed || loadingMore));
    const activeElement = doc.activeElement as HTMLElement | null | undefined;
    const filtersDisclosure = historyFiltersDisclosure();
    const focusedFiltersDisclosure = activeElement != null
      && activeElement === filtersDisclosure?.querySelector('summary');
    advancedFiltersOpen = filtersDisclosure?.open ?? advancedFiltersOpen;
    const previewEnabled = canPreviewHistory();
    const selection = historyPreview?.row;
    if (selection && !runs.some(row => sameHistoryRun(row, selection))) {
      historyPreview = null;
    }
    // A compact viewport hides the pane while the same run remains selected.
    const visiblePreview = previewEnabled ? historyPreview : null;
    const previousPreview = historyPreviewElement();
    const previousPreviewId = previousPreview?.getAttribute(LOGS_HISTORY_PREVIEW_ATTR);
    const previewScroll = selectedRunId === null && view === 'logs' && (previousPreview || visiblePreview)
      ? readListScroll(opts.root) : undefined;
    const anchor = previewScroll && previewScroll.top > 0 && Boolean(previousPreview) !== Boolean(visiblePreview)
      ? historyListAnchor() : undefined;
    const previewBodySelector = '.logs-preview-body';
    const previewBodyTop = previousPreviewId === historyPreview?.row.run_id
      ? previousPreview?.querySelector<HTMLElement>(previewBodySelector)?.scrollTop : undefined;
    const focusedPreviewAction = activeElement && previousPreview?.contains(activeElement)
      ? activeElement.getAttribute(LOGS_ROUTE_ACTION_ATTR) ?? (activeElement.matches(previewBodySelector) ? 'body' : 'heading')
      : null;
    const focusedPreviewRunId = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === PREVIEW_RUN_ACTION
      ? activeElement.getAttribute(LOGS_ROUTE_RUN_ID_ATTR) : null;
    const summaryRunId = selectedRun !== null && !loadingDetail
      && errors.detail === undefined && selectedRun.audit.run_id === selectedRunId
      ? selectedRunId : null;
    const oldSummary = routeRoot.querySelector?.(`[${LOGS_RUN_SUMMARY_ATTR}]`);
    const sameSummary = summaryRunId !== null
      && oldSummary?.getAttribute(LOGS_RUN_SUMMARY_ATTR) === summaryRunId;
    const focusedSummaryTag = sameSummary && activeElement != null
      && oldSummary?.contains(activeElement)
      ? activeElement.tagName.toLowerCase() : null;
    const focusedKeepRun = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === KEEP_RUN_ACTION
      && routeRoot.contains(activeElement) ? selectedRunId : null;
    const summaryOpen = sameSummary
      && oldSummary?.querySelector('details')?.open === true;
    const summaryField = sameSummary ? oldSummary?.querySelector('textarea') : null;
    const summaryViewport = summaryField
      ? { height: summaryField.style.height, scrollTop: summaryField.scrollTop }
      : null;
    const summarySelection = focusedSummaryTag === 'textarea'
      ? { start: (activeElement as HTMLTextAreaElement).selectionStart,
          end: (activeElement as HTMLTextAreaElement).selectionEnd,
          direction: (activeElement as HTMLTextAreaElement).selectionDirection }
      : null;
    if (focusedSummaryTag !== null) {
      pendingInitialRunFocus = false;
      pendingDetailFocusRunId = null;
    }
    const oldTechnical = routeRoot.querySelector?.<HTMLDetailsElement>(
      '[data-recued-logs-technical]',
    );
    const technicalOpen = selectedRunId !== null
      && oldTechnical?.getAttribute('data-recued-logs-technical') === selectedRunId
      && oldTechnical.open;
    const focusedTechnical = activeElement?.hasAttribute?.(
      'data-recued-logs-technical-toggle',
    ) === true;
    const focusedUndo = activeElement != null
      && (runUndoControl?.node.contains(activeElement)
        || Array.from(localUndoControls.values()).some(control => control.contains(activeElement)))
      ? activeElement : null;
    const focusedOutcome = activeElement?.hasAttribute?.(LOGS_ROUTE_OUTCOME_ATTR) === true;
    const focusedBack = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR)
      === 'back-to-history';
    const focusedSearchNavigation = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR);
    const focusedDetailRunId = activeElement?.getAttribute?.(
      LOGS_ROUTE_DETAIL_HEADING_ATTR,
    ) ?? null;
    const focusedView = activeElement?.getAttribute?.(LOGS_ROUTE_LINK_ATTR);
    const sameReview = summaryRunId !== null && activeElement?.closest?.(`[${LOGS_ROUTE_DETAIL_ATTR}]`)
      ?.getAttribute(LOGS_ROUTE_DETAIL_ATTR) === summaryRunId;
    const focusedRecordedHeading = sameReview && activeElement === recordedItemsHeading();
    const focusedReviewAction = sameReview && (focusedSearchNavigation === REVIEW_RECORDED_ITEMS_ACTION
      || focusedSearchNavigation === 'compare-runs') ? focusedSearchNavigation : undefined;
    const focusedRecordedHref = sameReview && focusedView?.startsWith('affected:')
      ? activeElement?.getAttribute('href') : undefined;
    const restoreViewFocus = (): void => {
      if (focusedView !== 'view-history' && focusedView !== 'view-active' && focusedView !== 'manage-active') return;
      const link = routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_LINK_ATTR}="${focusedView}"]`);
      focusListTarget(link ?? (focusedView === 'manage-active'
        ? routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_LINK_ATTR}="view-active"]`)
        : null));
    };
    const focusedHistoryRefresh = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === 'refresh-history';
    const focusedApply = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    ) === 'apply-filters';
    const focusedClear = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    ) === 'clear-filters';
    const focusedLoadMore = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    ) === 'load-more';
    const focusedHistoryRunId = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    ) === 'open-detail'
      ? activeElement.getAttribute(LOGS_ROUTE_RUN_ID_ATTR)
      : null;
    const focusedDetailRetryRunId = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    ) === 'retry-detail'
      ? activeElement.getAttribute(LOGS_ROUTE_RUN_ID_ATTR)
      : null;
    const focusedApprovalRequest = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === 'request-approval-again';
    const focusedRetryPreparation = activeElement?.getAttribute?.(LOGS_ROUTE_ACTION_ATTR) === 'prepare-retry';
    const focusedFilterKindRaw = activeElement?.getAttribute?.(
      LOGS_ROUTE_FILTER_KIND_ATTR,
    );
    const focusedFilterKind = focusedFilterKindRaw === 'status'
      || focusedFilterKindRaw === 'origin'
      || focusedFilterKindRaw === 'time_range'
      || focusedFilterKindRaw === 'kept_only'
      || focusedFilterKindRaw === 'contract_id'
        ? focusedFilterKindRaw
        : null;
    const focusedRecipePickerShell = activeElement?.closest?.(
      `[data-ref-picker="${RECIPE_PICKER_CONFIG.pickerId}"]`,
    );
    const focusedRecipePicker = activeElement?.hasAttribute?.(
      RefPicker.REF_PICKER_INPUT_ATTR,
    ) === true
      && focusedRecipePickerShell !== null
      && focusedRecipePickerShell !== undefined;
    const focusedRecipeSelection = focusedRecipePicker
      ? {
          query: recipePicker?.getQuery()
            ?? (activeElement as HTMLInputElement).value,
          start: (activeElement as HTMLInputElement).selectionStart,
          end: (activeElement as HTMLInputElement).selectionEnd,
        }
      : null;
    const focusedActiveActionRaw = activeElement?.getAttribute?.(
      LOGS_ROUTE_ACTION_ATTR,
    );
    const focusedActiveAction = focusedActiveActionRaw === 'kill-run'
      || focusedActiveActionRaw === 'cancel-call'
      || focusedActiveActionRaw === 'promote-call'
        ? focusedActiveActionRaw
        : null;
    const focusedActiveControlId = focusedActiveAction === null
      ? null
      : activeElement?.getAttribute?.(
          focusedActiveAction === 'kill-run'
            ? LOGS_ROUTE_RUN_ID_ATTR
            : LOGS_ROUTE_QUEUED_CALL_ID_ATTR,
        ) ?? null;
    const focusedActiveControl = focusedActiveAction === null
      || focusedActiveControlId === null
        ? null
        : {
            action: focusedActiveAction,
            id: focusedActiveControlId,
          };
    const focusedGrantControlId = focusedActiveActionRaw === 'revoke-grant'
      ? activeElement?.getAttribute?.(LOGS_ROUTE_GRANT_ID_ATTR) ?? null
      : null;
    const focusedRefreshAction = focusedActiveActionRaw === 'refresh-active'
      || focusedActiveActionRaw === 'refresh-passes'
        ? focusedActiveActionRaw
        : null;
    const nowMs = opts.now?.() ?? Date.now();
    if (view === 'active') {
      // Console — the cross-session operator surface: the uncapped Active list
      // (+ lanes + controls) and the Active passes. No feed, no Recipe picker.
      const focusInWork = activeElement?.closest?.(`[${LOGS_ROUTE_ACTIVE_ATTR}]`);
      const focusInPasses = activeElement?.closest?.(`[${LOGS_ROUTE_PASSES_ATTR}]`);
      if (focusInWork) activePane = 'work';
      else if (focusInPasses) activePane = 'passes';
      const useViews = useActiveViews();
      const focusedActiveNav = focusedActiveActionRaw === 'show-active-work'
        || focusedActiveActionRaw === 'show-active-passes' || focusedActiveActionRaw === 'jump-queued';
      const focusedQueueHeading = activeElement?.id === QUEUED_WORK_HEADING_ID;
      const focusedPaneHeading = activeElement?.id === `${ACTIVE_PANE_IDS[activePane]}-heading`;
      const focusedGrantRow = focusedGrantControlId === null
        ? null
        : activeElement?.closest?.(`[${LOGS_ROUTE_PASS_ROW_ATTR}]`);
      const nextGrantId = focusedGrantRow?.nextElementSibling?.getAttribute(LOGS_ROUTE_PASS_ROW_ATTR);
      const previousGrantId = focusedGrantRow?.previousElementSibling?.getAttribute(LOGS_ROUTE_PASS_ROW_ATTR);
      routeRoot.innerHTML = `
        <div class="logs-active-overview">
          ${renderLogNavigation(view, historyListAddress().hash)}
          ${useViews ? renderActiveViews(activePane) : ''}
        </div>
        <div class="logs-active-layout"${useViews ? ` data-recued-logs-active-pane="${activePane}"` : ''}>
          ${hasActiveSection
            ? renderActive(
                activeEntries,
                lanes,
                loadingActive,
                errors.active,
                activeNotice,
                nowMs,
                pendingControls,
              )
            : ''}
          ${hasPassesSection
            ? renderPasses(
                sessionGrants,
                loadingGrants,
                errors.grants,
                grantsNotice,
                nowMs,
                busyGrantIds,
              )
            : ''}
        </div>
      `;
      restoreViewFocus();
      if (focusedActiveNav || focusedQueueHeading || focusedPaneHeading) {
        const replacement = focusedActiveNav
          ? routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="${focusedActiveActionRaw}"]`)
          : focusedQueueHeading ? queuedWorkHeading() : activePaneHeading();
        focusListTarget(replacement ?? activePaneHeading());
      }
      if (
        focusedActiveControl !== null
        || focusedGrantControlId !== null
        || focusedRefreshAction !== null
      ) {
        const queryable = routeRoot as unknown as {
          querySelectorAll?: (
            selectors: string,
          ) => ArrayLike<HTMLElement>;
          querySelector?: (selectors: string) => HTMLElement | null;
        };
        const controls = Array.from(
          queryable.querySelectorAll?.(`[${LOGS_ROUTE_ACTION_ATTR}]`) ?? [],
        );
        const activeControls = controls.filter((candidate) => {
          const action = candidate.getAttribute(LOGS_ROUTE_ACTION_ATTR);
          return action === 'kill-run'
            || action === 'cancel-call'
            || action === 'promote-call';
        });
        const grantControls = controls.filter(
          (candidate) => candidate.getAttribute(LOGS_ROUTE_ACTION_ATTR)
            === 'revoke-grant',
        );
        const grantControlFor = (id: string | null | undefined): HTMLElement | undefined =>
          id == null ? undefined : grantControls.find(
            (candidate) => candidate.getAttribute(LOGS_ROUTE_GRANT_ID_ATTR) === id,
          );
        const exact = focusedRefreshAction !== null
          ? controls.find(
              (candidate) => candidate.getAttribute(LOGS_ROUTE_ACTION_ATTR)
                === focusedRefreshAction,
            )
          : focusedActiveControl === null
            ? grantControlFor(focusedGrantControlId)
            : activeControls.find((candidate) => {
                if (
                  candidate.getAttribute(LOGS_ROUTE_ACTION_ATTR)
                    !== focusedActiveControl.action
                ) return false;
                return candidate.getAttribute(
                  focusedActiveControl.action === 'kill-run'
                    ? LOGS_ROUTE_RUN_ID_ATTR
                    : LOGS_ROUTE_QUEUED_CALL_ID_ATTR,
                ) === focusedActiveControl.id;
              });
        const heading = queryable.querySelector?.(
          `[${LOGS_ROUTE_HEADING_ATTR}]`,
        ) ?? null;
        const fallback = focusedRefreshAction !== null
          ? undefined
          : focusedActiveControl === null
            ? grantControlFor(nextGrantId) ?? grantControlFor(previousGrantId) ?? grantControls[0]
            : activeControls[0];
        const focusTarget = exact ?? fallback ?? activePaneHeading() ?? heading;
        if (focusTarget === heading) heading?.setAttribute('tabindex', '-1');
        focusListTarget(focusTarget);
        if (!exact) focusTarget?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    routeRoot.innerHTML = selectedRunId !== null ? `
      <header class="logs-review-header${searchReview === undefined && !searchReturnHash ? ' logs-review-header--sticky' : ''}">
        <div class="logs-review-heading">
          <a class="logs-back" href="${e(logsListAddress().hash)}" ${LOGS_ROUTE_ACTION_ATTR}="back-to-history">← Back to history</a>
          <h1 class="logs-title" ${LOGS_ROUTE_HEADING_ATTR}>Run review</h1>
        </div>
        <div class="logs-review-source">
          ${searchReturnHash && (selectedRunId === opts.initialRunId || searchReview?.search.matches.some(row => row.run_id === selectedRunId)) ? `<aside data-logs-search-return role="note"><a href="${e(searchReturnHash)}">Back to search</a></aside>` : ''}
          ${renderChatReturn(chatReturn)}
          ${renderWorkspaceReturn(workspaceReturn)}
          ${receptionReturn === undefined ? '' : `<aside data-logs-reception-return role="note"><a href="${e(receptionReturn)}">Back to customer ${receptionReturn.startsWith('#reception/jobs/') ? 'job' : receptionReturn.startsWith('#reception/signoffs/') ? 'sign-off' : 'accounts'}</a></aside>`}
        </div>
      </header>
      ${renderRunSearchReview(searchReview, selectedRunId, LOGS_ROUTE_ACTION_ATTR, searchReviewBusy())}
      ${renderDetail(
        selectedRun, selectedRunId, loadingDetail, retryingDetail, errors.detail,
        chatReturn, receptionReturn,
        selectedRun !== null && summaryRunId !== null
          ? renderLogsRunSummary(selectedRun, runSummaryCopyState, summaryOpen) : '',
        selectedRun === null ? undefined
          : recipeNameOptions.find(option => option.id === selectedRun?.audit.recipe_id)?.label
            ?? runs.find(run => run.run_id === selectedRunId
              && run.recipe_id === selectedRun?.audit.recipe_id)?.name,
        technicalOpen,
        workspaceReturn,
        {
          view: stopAllowingView !== null && stopAllowingView.run_id === selectedRunId ? stopAllowingView : null,
          canStop: opts.stopAllowingCaller !== undefined,
          canEnd: opts.endTriggerPreapprovalCaller !== undefined,
        },
        { view: approvalRequests.get(selectedRunId), canRequest: opts.requestApprovalCaller !== undefined },
        runComparison.available(),
        opts.runRetry ? { busy: retryBusy, error: retryError } : undefined,
        opts.keepRunCaller ? { busy: pendingKeeps.has(selectedRunId), error: keepErrors.get(selectedRunId) } : undefined,
      )}
    ` : `
      <div class="logs-history-overview">
        ${renderLogNavigation(view, historyListAddress().hash)}
        ${hasActiveSection
          ? renderActivePeek(activeEntries, loadingActive, errors.active)
          : ''}
      </div>
      <section class="logs-filter-panel" aria-label="Filter run history">
      ${renderFilters(
        filters, appliedFilters,
        RefPicker.renderRefPicker(
          RefPicker.initialRefPickerState(resolveRecipeSelection()),
          RECIPE_PICKER_CONFIG,
        ),
        loadingFeed || loadingMore, applyingFilters, clearingFilters, canKeepRuns, advancedFiltersOpen,
        runByOptions(),
      )}
      <p class="logs-filter-draft" data-recued-logs-filter-draft${hasFilterDraft() ? '' : ' hidden'}>Filter edits are not applied. Choose Apply to update history.</p>
      </section>
      <div class="logs-history-results${visiblePreview ? ' logs-history-layout--preview' : ''}">
        <div class="logs-history-list${stickyHistory ? ' logs-history-list--sticky' : ''}">
          <div class="logs-history-head">
            <div class="logs-history-caption">
              <h2${compactHistory ? ' class="logs-sr-only"' : ''}>Run history</h2>
              <p class="logs-history-count">${loadingFeed && runs.length === 0 ? 'Loading recorded runs…' : `${runs.length} loaded ${runs.length === 1 ? 'run' : 'runs'}${contractName(appliedFilters.contract_id) === undefined ? '' : ` by ${e(contractName(appliedFilters.contract_id)!)}`}${compactHistory ? '' : ' · newest first'}`}</p>
            </div>
            <div class="logs-history-actions">
              ${toolbarError === undefined ? '' : `<div class="logs-history-refresh-error">${renderHistoryError(toolbarError)}${LAST_LOADED_RUNS_NOTICE}</div>`}
              <button type="button" class="logs-button" ${LOGS_ROUTE_ACTION_ATTR}="refresh-history"
                aria-label="${toolbarError === undefined ? (refreshingHistory ? 'Refreshing history' : 'Refresh history') : 'Retry history'}"${loadingFeed || loadingMore ? ' aria-disabled="true"' : ''}${refreshingHistory ? ' aria-busy="true"' : ''}>${toolbarError === undefined ? renderActionLabel('refresh', refreshingHistory ? 'Refreshing…' : 'Refresh') : 'Retry history'}</button>
              ${nextCursor === null ? '' : `<button type="button" class="logs-button" ${LOGS_ROUTE_LOAD_MORE_ATTR}
                ${LOGS_ROUTE_ACTION_ATTR}="load-more" aria-disabled="${loadingMore || loadingFeed}">${loadingMore ? 'Loading...' : 'Load more'}</button>`}
            </div>
          </div>
          <div class="logs-layout">
            <section class="logs-panel">
              ${renderFeed(
                runs, loadingFeed, stickyHistory ? undefined : errors.feed,
                visiblePreview?.row.run_id ?? returnHistory?.focusedId ?? null, compactHistory,
                previewEnabled, visiblePreview?.row.run_id,
              )}
            </section>
          </div>
        </div>
        ${visiblePreview ? renderHistoryPreview(visiblePreview) : ''}
      </div>
    `;
    for (const header of measureStickyHeaders()) stickyHeaderObserver?.observe(header);
    placeRunActions();
    // (Re-)attach the Recipe combobox to the freshly-painted shell.
    if (localUndo && selectedRun) {
      for (const trace of selectedRun.gateway.per_call_trace) {
        const receipt = trace.local_receipt;
        if (!receipt) continue;
        const slot = Array.from(routeRoot.querySelectorAll<HTMLElement>('[data-local-mutation-receipt]'))
          .find(node => node.getAttribute('data-local-mutation-receipt') === receipt.receipt_id);
        if (slot !== undefined) {
          let control = localUndoControls.get(receipt.receipt_id);
          if (control === undefined) {
            control = localUpdateUndoControl(doc, localUndo, receipt.receipt_id);
            localUndoControls.set(receipt.receipt_id, control);
          }
          slot.appendChild(control);
        }
      }
    }
    const runUndoSlot = opts.runRecordsUndo ? routeRoot.querySelector?.<HTMLElement>('[data-run-records-undo]') : undefined;
    const undoRun = selectedRun;
    if (runUndoSlot && opts.runRecordsUndo && undoRun?.audit.status === 'succeeded'
      && !loadingDetail && !errors.detail) {
      if (runUndoControl?.run !== undoRun && new Set(undoRun.gateway.per_call_trace.flatMap(trace =>
        trace.local_receipt?.kind === 'records' ? [trace.local_receipt.receipt_id] : [],
      )).size >= 2) {
        runUndoControl = {
          run: undoRun,
          node: runRecordsUndoControl(doc, undoRun.audit.run_id, opts.runRecordsUndo, () => !disposed && selectedRun === undoRun),
        };
      }
      if (runUndoControl?.run === undoRun) runUndoSlot.appendChild(runUndoControl.node);
    }
    if (selectedRunId === null) mountRecipePicker();
    restoreViewFocus();
    if (focusedHistoryRefresh) focusListTarget(routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="refresh-history"]`));
    if (focusedUndo?.isConnected) focusListTarget(focusedUndo);
    if (focusedOutcome) {
      focusListTarget(routeRoot.querySelector?.<HTMLElement>(`[${LOGS_ROUTE_OUTCOME_ATTR}]`));
    }
    if (focusedBack) {
      focusListTarget(routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="back-to-history"]`));
    }
    if (focusedTechnical) {
      focusListTarget(routeRoot.querySelector<HTMLElement>('[data-recued-logs-technical-toggle]'));
    }
    // D-402 slice F5 — "Stop allowing" keeps focus where the owner is: its confirm, what it ended, or its
    // button again.
    if (pendingStopAllowingFocus !== null) {
      const { key, target } = pendingStopAllowingFocus;
      pendingStopAllowingFocus = null;
      const nodes = Array.from(routeRoot.querySelectorAll?.<HTMLElement>(target === 'note'
        ? `[${LOGS_STOP_ALLOWING_NOTE_ATTR}]`
        : `[${LOGS_ROUTE_ACTION_ATTR}="${target === 'confirm' ? 'stop-allowing-confirm' : 'stop-allowing'}"]`) ?? []);
      focusListTarget(nodes.find((node) => (target === 'note'
        ? node.getAttribute(LOGS_STOP_ALLOWING_NOTE_ATTR) : node.getAttribute(LOGS_STOP_ALLOWING_KEY_ATTR)) === key));
    }
    if (selectedRunId === null && !loadingFeed && !loadingMore
      && (historyLoaded || errors.feed !== undefined) && pendingHistoryRestore !== null) {
      const snapshot = pendingHistoryRestore;
      pendingHistoryRestore = null;
      focusHistoryRun(snapshot.focusedId, snapshot.focusKind === PREVIEW_RUN_ACTION ? PREVIEW_RUN_ACTION : 'open-detail');
      restoreListScroll(opts.root, snapshot.scroll);
    }
    const replacementSummaryField = summaryViewport === null ? null
      : routeRoot.querySelector<HTMLTextAreaElement>(`[${LOGS_RUN_SUMMARY_ATTR}] textarea`);
    if (replacementSummaryField !== null && summaryViewport !== null) {
      replacementSummaryField.style.height = summaryViewport.height;
    }
    if (focusedSummaryTag === 'button' || focusedSummaryTag === 'summary' || focusedSummaryTag === 'textarea') {
      const replacement = routeRoot.querySelector<HTMLElement>(
        `[${LOGS_RUN_SUMMARY_ATTR}] ${focusedSummaryTag}`,
      );
      replacement?.focus({ preventScroll: true });
      if (summarySelection !== null && replacement !== null) {
        (replacement as HTMLTextAreaElement).setSelectionRange(
          summarySelection.start, summarySelection.end, summarySelection.direction,
        );
      }
    }
    if (replacementSummaryField !== null && summaryViewport !== null) {
      replacementSummaryField.scrollTop = summaryViewport.scrollTop;
    }
    if (focusedFiltersDisclosure) {
      focusListTarget(historyFiltersDisclosure()?.querySelector('summary'));
    } else if (focusedFilterKind !== null) {
      const replacement = routeRoot.querySelector?.(
        `[${LOGS_ROUTE_FILTER_KIND_ATTR}="${focusedFilterKind}"]`,
      ) as HTMLElement | null | undefined;
      replacement?.focus?.({ preventScroll: true });
    }
    if (focusedRecipePicker) {
      const replacement = routeRoot.querySelector?.(
        `[data-ref-picker="${RECIPE_PICKER_CONFIG.pickerId}"] `
        + `[${RefPicker.REF_PICKER_INPUT_ATTR}]`,
      ) as HTMLInputElement | null | undefined;
      if (focusedRecipeSelection !== null) {
        recipePicker?.setQuery(focusedRecipeSelection.query);
      }
      replacement?.focus?.({ preventScroll: true });
      if (
        focusedRecipeSelection !== null
        && focusedRecipeSelection.start !== null
        && focusedRecipeSelection.end !== null
      ) {
        replacement?.setSelectionRange?.(
          focusedRecipeSelection.start,
          focusedRecipeSelection.end,
        );
      }
    }
    if (pendingDetailFocusRunId === null && [PREVIOUS_SEARCH_RUN, NEXT_SEARCH_RUN, MORE_SEARCH_RUNS].includes(focusedSearchNavigation ?? '')) {
      routeRoot.querySelector<HTMLButtonElement>(`[${LOGS_ROUTE_ACTION_ATTR}="${focusedSearchNavigation}"]:not(:disabled)`)?.focus({ preventScroll: true });
    }
    if (focusedApply || focusedClear) {
      const replacement = routeRoot.querySelector?.(
        `[${LOGS_ROUTE_ACTION_ATTR}="${focusedClear ? 'clear-filters' : 'apply-filters'}"]`,
      ) as HTMLElement | null | undefined;
      replacement?.focus?.({ preventScroll: true });
    }
    const shouldRestoreLoadMoreFocus = focusedLoadMore || pendingLoadMoreFocus;
    pendingLoadMoreFocus = false;
    const appendedRun = shouldRestoreLoadMoreFocus ? historyRunButton(pendingLoadedRunFocusId) : undefined;
    if (shouldRestoreLoadMoreFocus) {
      const replacement = routeRoot.querySelector?.<HTMLElement>(
        `[${LOGS_ROUTE_ACTION_ATTR}="load-more"]`,
      );
      if (!focusListTarget(appendedRun ?? replacement)) {
        const heading = historyHeading();
        heading?.setAttribute('tabindex', '-1');
        focusListTarget(heading);
      }
    }
    pendingLoadedRunFocusId = null;
    if (
      focusedHistoryRunId !== null
      && !(
        pendingDetailFocusRunId === focusedHistoryRunId
        && selectedRunId === focusedHistoryRunId
        && !loadingDetail
      )
    ) {
      const opener = Array.from(routeRoot.querySelectorAll<HTMLElement>(
        `button[${LOGS_ROUTE_ACTION_ATTR}="open-detail"]`,
      )).find(
        (candidate) => candidate.getAttribute(LOGS_ROUTE_RUN_ID_ATTR)
          === focusedHistoryRunId,
      );
      opener?.focus?.({ preventScroll: true });
    }
    if (
      focusedDetailRetryRunId !== null
      && selectedRunId === focusedDetailRetryRunId
    ) {
      const retry = routeRoot.querySelector?.(
        `[${LOGS_ROUTE_ACTION_ATTR}="retry-detail"]`
        + `[${LOGS_ROUTE_RUN_ID_ATTR}="${CSS.escape(focusedDetailRetryRunId)}"]`,
      ) as HTMLElement | null | undefined;
      retry?.focus?.({ preventScroll: true });
    }
    if (focusedApprovalRequest) {
      focusListTarget(routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="request-approval-again"]`));
    }
    if (focusedRetryPreparation) focusListTarget(retryButton());
    if (focusedKeepRun !== null && focusedKeepRun === selectedRunId) {
      focusListTarget(routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="${KEEP_RUN_ACTION}"]`));
    }
    if (focusedRecordedHeading) {
      focusListTarget(recordedItemsHeading());
    } else if (focusedReviewAction !== undefined) {
      focusListTarget(routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="${focusedReviewAction}"]`));
    } else if (focusedRecordedHref) {
      const actions = routeRoot.querySelectorAll<HTMLElement>(`[${LOGS_ROUTE_LINK_ATTR}^="affected:"]`);
      focusListTarget(Array.from(actions).find(node => node.getAttribute(LOGS_ROUTE_LINK_ATTR) === focusedView
        && node.getAttribute('href') === focusedRecordedHref));
    }
    const detailFocusRunId = pendingDetailFocusRunId ?? focusedDetailRunId;
    if (
      detailFocusRunId !== null
      && selectedRunId === detailFocusRunId
      && (!loadingDetail || !retryingDetail)
    ) {
      const heading = routeRoot.querySelector?.(
        `[${LOGS_ROUTE_DETAIL_HEADING_ATTR}]`,
      ) as HTMLElement | null | undefined;
      const retry = errors.detail === undefined
        ? null
        : routeRoot.querySelector?.(
            `[${LOGS_ROUTE_ACTION_ATTR}="retry-detail"]`
            + `[${LOGS_ROUTE_RUN_ID_ATTR}="${CSS.escape(detailFocusRunId)}"]`,
          ) as HTMLElement | null | undefined;
      const target = retry ?? heading;
      if (
        heading?.getAttribute(LOGS_ROUTE_DETAIL_HEADING_ATTR)
          === detailFocusRunId
      ) {
        if (!loadingDetail && pendingDetailFocusRunId === detailFocusRunId) {
          pendingDetailFocusRunId = null;
        }
        target?.focus?.({ preventScroll: true });
      }
    }
    if (selectedRunId === null && view === 'logs') {
      const pane = historyPreviewElement();
      const body = pane?.querySelector<HTMLElement>(previewBodySelector);
      if (focusedPreviewAction) {
        if (pane) {
          const control = focusedPreviewAction === 'body' ? body
            : pane.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="${focusedPreviewAction}"]`);
          focusListTarget(control ?? historyPreviewHeading());
        } else {
          focusHistoryRun(previousPreviewId);
        }
      } else if (focusedPreviewRunId !== null) {
        focusHistoryRun(focusedPreviewRunId);
      }
      if (body && previewBodyTop !== undefined) body.scrollTop = previewBodyTop;
      restoreListScroll(opts.root, previewScroll);
      if (anchor && previewScroll) {
        const row = historyRunButton(anchor.id)?.closest<HTMLElement>(`[${LOGS_ROUTE_ROW_ATTR}]`);
        if (row) opts.root.scrollTop += row.getBoundingClientRect().top - anchor.top;
      }
      appendedRun?.closest?.<HTMLElement>(`[${LOGS_ROUTE_ROW_ATTR}]`)
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  };

  // Paging updates only the queue. The current detail, open disclosures, text
  // selection and unfinished local controls keep their native DOM ownership.
  const paintSearchReview = (): void => {
    if (disposed || !searchReview) return;
    const host = routeRoot.querySelector<HTMLElement>(`[${RUN_SEARCH_REVIEW_HOST}]`);
    if (!host) return;
    const active = doc.activeElement as HTMLElement | null;
    const action = active && host.contains(active) ? active.getAttribute(LOGS_ROUTE_ACTION_ATTR) : null;
    host.outerHTML = renderRunSearchReview(searchReview, selectedRunId, LOGS_ROUTE_ACTION_ATTR, searchReviewBusy());
    if (action) {
      const replacement = routeRoot.querySelector<HTMLElement>(`[${RUN_SEARCH_REVIEW_HOST}] [${LOGS_ROUTE_ACTION_ATTR}="${action}"]:not(:disabled)`)
        ?? routeRoot.querySelector<HTMLElement>('[data-run-review-position]');
      replacement?.focus({ preventScroll: true });
    }
  };

  const paintRunSummaryCopy = (): void => {
    const host = routeRoot.querySelector?.(`[${LOGS_RUN_SUMMARY_ATTR}]`);
    if (!host || host.getAttribute(LOGS_RUN_SUMMARY_ATTR) !== selectedRunId) return;
    const button = host.querySelector('[data-recued-logs-action="copy-run-summary"]');
    const status = host.querySelector(`[${LOGS_RUN_SUMMARY_STATUS_ATTR}]`);
    if (status) status.textContent = RUN_SUMMARY_COPY_MESSAGES[runSummaryCopyState];
    if (runSummaryCopyState === 'copying') {
      button?.setAttribute('aria-busy', 'true');
      button?.setAttribute('aria-disabled', 'true');
    } else {
      button?.removeAttribute('aria-busy');
      button?.removeAttribute('aria-disabled');
    }
    if (runSummaryCopyState === 'manual') {
      const details = host.querySelector('details');
      if (details) details.open = true;
      const field = host.querySelector('textarea');
      if (field && doc.activeElement === button) { field.focus(); field.select(); }
    }
  };

  const copyRunSummary = async (): Promise<void> => {
    const run = selectedRun;
    if (disposed || loadingDetail || errors.detail !== undefined || run === null
      || run.audit.run_id !== selectedRunId || runSummaryCopyState === 'copying') return;
    pendingInitialRunFocus = false;
    pendingDetailFocusRunId = null;
    const seq = ++runSummaryCopySeq;
    const current = (): boolean => !disposed && seq === runSummaryCopySeq && selectedRun === run;
    runSummaryCopyState = 'copying';
    paintRunSummaryCopy();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const clipboard = doc.defaultView?.navigator?.clipboard;
      if (typeof clipboard?.writeText !== 'function') throw new Error('Clipboard unavailable');
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Clipboard timed out')), 5_000);
        cancelRunSummaryCopy = () => reject(new Error('Run changed'));
      });
      await Promise.race([clipboard.writeText(logsRunSummary(run)), deadline]);
      if (current()) { runSummaryCopyState = 'copied'; paintRunSummaryCopy(); }
    } catch {
      if (current()) { runSummaryCopyState = 'manual'; paintRunSummaryCopy(); }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (current()) cancelRunSummaryCopy = null;
    }
  };

  /** Delay focus until the feed and exact detail have both settled; otherwise
   * the last parallel hydration paint can replace the focused outcome. */
  const focusInitialRunOutcome = (): void => {
    if (
      !pendingInitialRunFocus
      || selectedRunId !== initialFocusRunId
      || loadingDetail
    ) return;
    const queryable = routeRoot as unknown as {
      querySelector?: (selectors: string) => HTMLElement | null;
    };
    const outcome =
      queryable.querySelector?.(errors.detail === undefined
        ? `[${LOGS_ROUTE_OUTCOME_ATTR}]`
        : `[${LOGS_ROUTE_ACTION_ATTR}="retry-detail"]`) ?? null;
    if (outcome === null) return;
    pendingInitialRunFocus = false;
    outcome.focus?.({ preventScroll: true });
  };

  const loadRecipeNames = async (): Promise<void> => {
    if (opts.recipeNamesCaller === undefined) return;
    try {
      const { recipes } = await opts.recipeNamesCaller();
      recipeNameOptions = recipes.map((r) => {
        const named = typeof r.name === 'string' && r.name.length > 0;
        return {
          id: r.recipe_id,
          label: named ? r.name! : r.recipe_id,
          // When a human name resolves, keep the id as a disambiguating
          // sub-line; otherwise the label already IS the id.
          ...(named ? { sublabel: r.recipe_id } : {}),
        };
      });
      if (!disposed) render();
    } catch {
      // Soft enhancement — leave the picker empty on failure.
    }
  };

  const loadContractNames = async (): Promise<void> => {
    if (opts.contractNamesCaller === undefined) return;
    try {
      const { contracts } = await opts.contractNamesCaller();
      contractNames = contracts.map(({ contract_id, display_name }) => ({ id: contract_id, name: display_name.trim() || 'No name' }));
      if (!disposed) render();
    } catch {
      // The list of runs is right without it; only the name is missing.
    }
  };

  const readHistoryPreview = async (row: RunFeedRow, retrying = false): Promise<void> => {
    const caller = opts.getCaller;
    if (disposed || caller === undefined) return;
    const request: HistoryRunPreview = { row, result: { phase: 'loading', retrying } };
    historyPreview = request;
    render();
    try {
      const { run } = await caller({ run_id: row.run_id });
      if (disposed || historyPreview !== request) return;
      if (!run || !sameHistoryRun(row, run.audit) || !RUN_ANCHOR_STATUSES.includes(run.audit.status)) {
        throw new Error('This run could not be confirmed. Refresh run history before trying again.');
      }
      request.result = { phase: 'ready', detail: run };
    } catch (err) {
      if (disposed || historyPreview !== request) return;
      request.result = { phase: 'error', message: messageForError(err) };
    }
    if (!disposed && historyPreview === request) render();
  };

  const closeHistoryPreview = (): void => {
    if (!historyPreview) return;
    historyPreview = null;
    render();
  };

  const loadFeed = async (
    mode: 'replace' | 'append',
    owner: 'background' | 'filters' | 'clear-filters' | 'history-refresh' = 'background',
    restorePages = Math.max(1, loadedPages),
  ): Promise<void> => {
    if (disposed || (mode === 'append' && loadingMore)) return;
    if (opts.listCaller === undefined) {
      applyingFilters = false;
      clearingFilters = false;
      refreshingHistory = false;
      errors = { ...errors, feed: 'execution.list caller is not wired in this host.' };
      render();
      return;
    }
    const seq = ++feedSeq;
    const submittingFilters = owner === 'filters' || owner === 'clear-filters';
    const queryFilters = { ...(submittingFilters ? filters : appliedFilters) };
    const requestedPages = submittingFilters ? 1 : restorePages;
    const queryTime = opts.now?.() ?? Date.now();
    const previousCursor = nextCursor;
    applyingFilters = mode === 'replace' && owner === 'filters';
    clearingFilters = mode === 'replace' && owner === 'clear-filters';
    refreshingHistory = mode === 'replace' && owner === 'history-refresh';
    if (mode === 'replace') {
      loadingFeed = true;
      if (submittingFilters) nextCursor = null;
    } else {
      loadingMore = true;
      pendingLoadedRunFocusId = null;
    }
    errors = { ...errors, feed: undefined };
    render();
    try {
      let response = await opts.listCaller(buildQuery(
        queryFilters, mode === 'append' ? nextCursor : null, queryTime,
      ));
      if (disposed || seq !== feedSeq) return;
      if (queryFilters.kept_only && response.can_keep_runs !== true) throw new Error('This server could not filter for kept runs.');
      // An older server does not know the filter and answers with everyone's runs: say so, never show them as this one's.
      if (queryFilters.contract_id !== response.contract_id) throw new Error('This server is too old to show who ran what. Update it, or press Clear filters to see all runs.');
      let pageCount = 1;
      let restoredRuns: ReadonlyArray<RunFeedRow> = response.runs;
      while (mode === 'replace' && pageCount < requestedPages && response.next_cursor !== undefined) {
        response = await opts.listCaller(buildQuery(queryFilters, response.next_cursor, queryTime));
        if (disposed || seq !== feedSeq) return;
        if (queryFilters.kept_only && response.can_keep_runs !== true) throw new Error('This server could not filter for kept runs.');
        restoredRuns = dedupeRuns([...restoredRuns, ...response.runs]);
        pageCount += 1;
      }
      if (mode === 'append') {
        const priorRunIds = new Set(runs.map((run) => run.run_id));
        pendingLoadedRunFocusId = response.runs.find(
          (run) => !priorRunIds.has(run.run_id),
        )?.run_id ?? null;
        runs = dedupeRuns([...runs, ...response.runs]);
        loadedPages += 1;
      } else {
        runs = restoredRuns;
        loadedPages = pageCount;
      }
      appliedFilters = queryFilters;
      canKeepRuns = response.can_keep_runs === true;
      historyLoaded = true;
      nextCursor = response.next_cursor ?? null;
      const { feed: _feed, ...rest } = errors;
      errors = rest;
    } catch (err) {
      if (disposed || seq !== feedSeq) return;
      if (mode === 'replace' && submittingFilters) nextCursor = previousCursor;
      errors = { ...errors, feed: messageForError(err) };
    } finally {
      if (!disposed && seq === feedSeq) {
        loadingFeed = false;
        loadingMore = false;
        applyingFilters = false;
        clearingFilters = false;
        refreshingHistory = false;
        const previousPreview = historyPreview?.row;
        const refreshed = previousPreview && runs.find(row => sameHistoryRun(row, previousPreview));
        if (previousPreview && refreshed && previewVersion(previousPreview) !== previewVersion(refreshed)) {
          void readHistoryPreview(refreshed);
        } else {
          render();
        }
        if (queuedHistoryRefresh) {
          queuedHistoryRefresh = false;
          if (errors.feed === undefined) queueMicrotask(() => { if (!disposed) void loadFeed('replace'); });
        }
      }
    }
  };

  // Keep the URL addressable on in-page run-workspace selection. Entering a
  // run pushes a native Back target; sibling run changes replace it. The
  // shared controller remains exception-safe and never remounts the shell.
  const syncSelectedHash = (
    run_id: string,
    intent: HierarchicalHistoryIntent = 'auto',
  ): void => {
    if (disposed || view !== 'logs') return;
    let markNativeEntry = ownsNativeListEntry;
    try {
      markNativeEntry ||= intent === 'push'
        && typeof doc.defaultView?.history?.pushState === 'function'
        && typeof doc.defaultView?.history?.back === 'function';
    } catch { /* The shared writer handles a restricted History seam. */ }
    const commit = logsHistory.navigate(logsRunAddress(run_id, chatReturn), {
      intent, ...(markNativeEntry ? { state: nativeReturnState(run_id) } : {}),
    });
    if (commit.committed && commit.mode === 'push') ownsNativeListEntry = markNativeEntry;
  };

  const openRun = async (
    run_id: string,
    focusDetail = false,
    retrying = false,
  ): Promise<void> => {
    if (
      disposed
      || (loadingDetail && selectedRunId === run_id)
    ) return;
    resetRunRetry();
    const openingFromList = selectedRunId === null;
    if (openingFromList) rememberHistory(run_id);
    historyPreview = null;
    localUndoControls.clear();
    runUndoControl = undefined;
    resetRunSummaryCopy();
    pendingDetailFocusRunId = focusDetail ? run_id : null;
    if (run_id !== initialFocusRunId) pendingInitialRunFocus = false;
    if (chatReturn !== undefined && run_id !== chatReturnRunId) {
      chatReturn = undefined;
    }
    if (receptionReturn !== undefined && run_id !== receptionReturnRunId) receptionReturn = undefined;
    if (workspaceReturn !== undefined && run_id !== workspaceReturnRunId) workspaceReturn = undefined;
    selectedRunId = run_id;
    const searchRow = searchReview?.search.matches.find(row => row.run_id === run_id);
    if (searchReview && !searchRow) { searchReview.end(); searchReview = undefined; searchReturnHash = undefined; }
    searchReview?.select(run_id);
    syncSelectedHash(run_id, openingFromList ? 'push' : 'auto');
    if (opts.getCaller === undefined) {
      errors = { ...errors, detail: 'execution.get caller is not wired in this host.' };
      render();
      return;
    }
    const seq = ++detailSeq;
    selectedRun = null;
    loadingDetail = true;
    retryingDetail = retrying;
    errors = { ...errors, detail: undefined };
    render();
    if (!retrying) restoreListScroll(opts.root, { top: 0, left: 0 });
    try {
      const response = await opts.getCaller({ run_id });
      if (disposed || seq !== detailSeq) return;
      if (response.run == null) { searchReview?.changed(); throw new Error('Run not found. It may no longer be available.'); }
      if (response.run.audit.run_id !== run_id) {
        searchReview?.changed();
        throw new Error('The server returned a different run. Retry to load this run.');
      }
      if (searchReview && searchRow) {
        try { checkRunSearchSelection(searchRow, response.run.audit, searchReview.search.scope); }
        catch (failure) { searchReview.changed(); throw failure; }
      }
      selectedRun = response.run;
      const { detail: _detail, ...rest } = errors;
      errors = rest;
    } catch (err) {
      if (disposed || seq !== detailSeq) return;
      if (classifyRpcError(err).code === 'not_found') searchReview?.changed();
      errors = { ...errors, detail: messageForError(err) };
    } finally {
      if (!disposed && seq === detailSeq) {
        loadingDetail = false;
        retryingDetail = false;
        render();
      }
    }
  };

  const closeRun = (): void => {
    if (disposed || selectedRunId === null) return;
    if (pendingUndoIds.size > 0) {
      const confirm = doc.defaultView?.confirm;
      if (typeof confirm === 'function'
        && !confirm('An undo action is still in progress. Leave Logs anyway?')) return;
      // The owner has already answered the leave guard. Finish locally so a
      // native hash transition does not ask the same question a second time.
    } else if (ownsNativeListEntry) {
      try {
        const history = doc.defaultView?.history;
        if (typeof history?.back === 'function') {
          history.back();
          return;
        }
      } catch { /* Fall back to in-page navigation in restricted hosts. */ }
    }
    detailSeq += 1;
    resetRunRetry();
    searchReview?.end(); searchReview = undefined; searchReturnHash = undefined;
    localUndoControls.clear();
    runUndoControl = undefined;
    resetRunSummaryCopy();
    pendingInitialRunFocus = false;
    pendingDetailFocusRunId = null;
    pendingHistoryRestore = returnHistory ?? {};
    selectedRunId = null;
    selectedRun = null;
    loadingDetail = false;
    retryingDetail = false;
    chatReturn = undefined;
    receptionReturn = undefined;
    workspaceReturn = undefined;
    errors = { ...errors, detail: undefined };
    logsHistory.navigate(logsListAddress(), { intent: 'replace' });
    if (!historyLoaded && !loadingFeed) {
      void loadFeed('replace', 'background', pagesToRestore);
    } else {
      render();
    }
  };

  const loadActive = async (): Promise<void> => {
    if (opts.activeCaller === undefined) return;
    const seq = ++activeSeq;
    loadingActive = true;
    errors = { ...errors, active: undefined };
    render();
    try {
      // Owner view — no `session_id`: the Runs page is the cross-session
      // owner surface, so the server returns every attended + unattended
      // entry (D-181 §7b / handler `handleExecutionActive`).
      const response = await opts.activeCaller({});
      if (disposed || seq !== activeSeq) return;
      const returnedIds = new Set(response.entries.map(activeEntryId));
      activeEntries = response.entries.filter(
        (entry) => !locallyRetiredActiveIds.has(activeEntryId(entry)),
      );
      for (const id of [...locallyRetiredActiveIds]) {
        if (!returnedIds.has(id)) locallyRetiredActiveIds.delete(id);
      }
      lanes = response.lanes;
      const { active: _active, ...rest } = errors;
      errors = rest;
    } catch (err) {
      if (disposed || seq !== activeSeq) return;
      errors = { ...errors, active: messageForError(err) };
    } finally {
      if (!disposed && seq === activeSeq) {
        loadingActive = false;
        render();
      }
    }
  };

  /** Debounced re-list for the bus-delta path (NOT user actions, which
   *  re-list immediately). Coalesces a delta burst + survives the
   *  emit-`start`-before-`registerRun` race (see `activeRefreshDebounceMs`). */
  const scheduleActiveRefresh = (): void => {
    if (opts.activeCaller === undefined || disposed) return;
    if (activeRefreshDebounceMs <= 0) {
      void loadActive();
      return;
    }
    if (activeRefreshTimer !== null) clearTimeout(activeRefreshTimer);
    activeRefreshTimer = setTimeout(() => {
      activeRefreshTimer = null;
      void loadActive();
    }, activeRefreshDebounceMs);
  };

  /** Run one live-control mutation, then re-list. `pendingControls` keeps the
   *  initiating action busy and its sibling guarded through the write and its
   *  reconciliation read; an acknowledged retirement is applied immediately
   *  and filters stale snapshots. `notice` surfaces the
   *  server's non-terminal verdict (`already_terminal` / `already_dispatched`
   *  / `not_found`) so a no-op click is legible rather than silent. */
  const runControl = async (
    action: LogsActiveControlAction,
    busyId: string,
    op: () => Promise<{ noticed?: string; retired?: boolean } | void>,
  ): Promise<void> => {
    if (busyId.length === 0 || pendingControls.has(busyId)) return;
    pendingControls.set(busyId, action);
    activeNotice = undefined;
    render();
    try {
      const result = await op();
      if (disposed) return;
      if (result && result.noticed !== undefined) activeNotice = result.noticed;
      if (result?.retired === true) {
        locallyRetiredActiveIds.add(busyId);
        activeEntries = activeEntries.filter(
          (entry) => activeEntryId(entry) !== busyId,
        );
        render();
      }
    } catch (err) {
      if (disposed) return;
      activeNotice = messageForError(err);
    } finally {
      if (!disposed) await loadActive();
      pendingControls.delete(busyId);
      if (!disposed) render();
    }
  };

  const killRun = (run_id: string): Promise<void> =>
    runControl('kill-run', run_id, async () => {
      if (opts.killCaller === undefined) {
        return { noticed: 'execution.kill caller is not wired in this host.' };
      }
      const { status } = await opts.killCaller({ run_id });
      if (status === 'killed') return { retired: true };
      return {
        noticed: status === 'already_terminal'
          ? 'That run has already finished.'
          : 'That run has stopped.',
      };
    });

  const cancelCall = (queued_call_id: string): Promise<void> =>
    runControl('cancel-call', queued_call_id, async () => {
      if (opts.cancelCaller === undefined) {
        return { noticed: 'execution.cancel caller is not wired in this host.' };
      }
      const { status } = await opts.cancelCaller({ queued_call_id });
      if (status === 'cancelled_before_dispatch') return { retired: true };
      return {
        noticed: status === 'already_dispatched'
          ? 'That has already started. Check In progress.'
          : 'That is no longer waiting.',
      };
    });

  const promoteCall = (queued_call_id: string): Promise<void> =>
    runControl('promote-call', queued_call_id, async () => {
      if (opts.promoteCaller === undefined) {
        return { noticed: 'execution.promote caller is not wired in this host.' };
      }
      const { status } = await opts.promoteCaller({ queued_call_id });
      if (status === 'promoted') return { retired: true };
      return { noticed: 'That is no longer waiting.' };
    });

  // ── D-186 Slice C — "Active passes" (session-grant) load + revoke ──

  const loadGrants = async (): Promise<void> => {
    if (opts.grantsListCaller === undefined) return;
    const seq = ++grantsSeq;
    loadingGrants = true;
    errors = { ...errors, grants: undefined };
    render();
    try {
      // Owner view — no `channel_session_id`: the Runs page is the cross-session
      // owner surface, so the server returns every ACTIVE session grant owner-
      // wide (handler `handleSessionGrantList`).
      const response = await opts.grantsListCaller({});
      if (disposed || seq !== grantsSeq) return;
      const returnedIds = new Set(
        response.grants.map((grant) => grant.contract_id),
      );
      sessionGrants = response.grants.filter(
        (grant) => !locallyRevokedGrantIds.has(grant.contract_id),
      );
      for (const id of [...locallyRevokedGrantIds]) {
        if (!returnedIds.has(id)) locallyRevokedGrantIds.delete(id);
      }
      const { grants: _grants, ...rest } = errors;
      errors = rest;
    } catch (err) {
      if (disposed || seq !== grantsSeq) return;
      errors = { ...errors, grants: messageForError(err) };
    } finally {
      if (!disposed && seq === grantsSeq) {
        loadingGrants = false;
        render();
      }
    }
  };

  /** Debounced re-list for the `contract.contract_definition_changed` bus path
   *  (a grant minted at the gate / revoked / consumed-to-exhaustion on any
   *  paired client). Coalesces a burst into one `session_grant.list`. Reuses
   *  the Active section's debounce window. */
  const scheduleGrantsRefresh = (): void => {
    if (opts.grantsListCaller === undefined || disposed) return;
    if (activeRefreshDebounceMs <= 0) {
      void loadGrants();
      return;
    }
    if (grantsRefreshTimer !== null) clearTimeout(grantsRefreshTimer);
    grantsRefreshTimer = setTimeout(() => {
      grantsRefreshTimer = null;
      void loadGrants();
    }, activeRefreshDebounceMs);
  };

  const revokeGrant = async (contract_id: string): Promise<void> => {
    if (contract_id.length === 0 || busyGrantIds.has(contract_id)) return;
    busyGrantIds.add(contract_id);
    grantsNotice = undefined;
    render();
    try {
      if (opts.grantsRevokeCaller === undefined) {
        grantsNotice = 'session_grant.revoke caller is not wired in this host.';
        return;
      }
      await opts.grantsRevokeCaller({ contract_id });
      if (disposed) return;
      locallyRevokedGrantIds.add(contract_id);
      sessionGrants = sessionGrants.filter(
        (grant) => grant.contract_id !== contract_id,
      );
      render();
      // Success path stays silent — the acknowledged row retires immediately,
      // and the re-list below confirms it (or the tombstone filters a stale
      // snapshot). The server broadcast re-lists every other paired client.
    } catch (err) {
      if (disposed) return;
      // A `not_found` means the pass already expired / was revoked elsewhere —
      // surface it so a no-op click is legible rather than silent (mirrors the
      // Active section's `runControl` notice posture).
      grantsNotice = messageForError(err);
    } finally {
      // Hold the busy flag THROUGH the re-list (no flash-of-enabled-button → no
      // duplicate revoke rpc). Clear + re-render after, so a write failure keeps
      // the row and re-enables it; an acknowledged revoke stays retired even if
      // this defensive read fails.
      if (!disposed) await loadGrants();
      busyGrantIds.delete(contract_id);
      if (!disposed) render();
    }
  };

  /** What ends the standing allowance a key names on the open run's page, and what it says once ended: a caller's
   *  "Always" (D-402 slice F5), or (D-410 slice 4b) its trigger's pre-approval, in the Contracts page's words. */
  const endingOnRun = (key: string): (() => Promise<string>) | undefined => {
    const writes = selectedRun?.preapproved ?? [];
    const trigger = writes.find((write) => write.caller === undefined && triggerPreapprovalKey(write.preapproval_id) === key);
    if (trigger !== undefined) {
      const endTrigger = opts.endTriggerPreapprovalCaller;
      const kind = knownTriggerKind(trigger.trigger_kind);
      if (endTrigger === undefined || kind === undefined || trigger.ended !== false) return undefined;
      return async () => {
        await endTrigger({ id: trigger.preapproval_id });
        return triggerPreapprovalTurnedOff(kind);
      };
    }
    const held = writes.find((write) => write.caller !== undefined && write.this_run !== true
      && callerPreapprovalGroupKey(write.caller, write.recipe_id ?? '') === key);
    const stop = opts.stopAllowingCaller;
    if (stop === undefined || held?.caller === undefined || held.recipe_id === undefined) return undefined;
    const { caller, recipe_id } = held;
    return async () => {
      const { ended } = await stop({ caller, recipe_id });
      const summary = stopAllowingSummary(ended);
      return summary !== '' ? `Ended ${summary}. It asks again from now on.` : 'Nothing was left to end.';
    };
  };

  const stopAllowingFromRun = async (run_id: string, key: string): Promise<void> => {
    const ending = endingOnRun(key);
    if (ending === undefined) return;
    stopAllowingView = { run_id, key, phase: 'busy' };
    pendingStopAllowingFocus = { key, target: 'confirm' };
    render();
    try {
      stopAllowingView = { run_id, key, phase: 'done', message: await ending() };
      pendingStopAllowingFocus = { key, target: 'note' };
    } catch (error) {
      stopAllowingView = { run_id, key, phase: 'error',
        message: `Recued could not end it: ${error instanceof Error ? error.message.replace(/^collection\.contract\.\w+: /u, '') : String(error)}` };
      pendingStopAllowingFocus = { key, target: 'idle' };
    }
    if (selectedRunId === run_id) render();
  };

  const changeRunKeep = async (target: HTMLElement): Promise<void> => {
    const run = selectedRun, call = opts.keepRunCaller;
    if (!call || run?.kept_at === undefined || run.audit.run_id !== selectedRunId || loadingDetail) return;
    const run_id = run.audit.run_id;
    if (pendingKeeps.has(run_id)) return;
    const keep = run.kept_at === null;
    focusListTarget(target);
    pendingKeeps.add(run_id);
    keepErrors.delete(run_id);
    render();
    try {
      const result = await call({ run_id, keep });
      if (disposed) return;
      if (result.run_id !== run_id || (keep ? !Number.isSafeInteger(result.kept_at) : result.kept_at !== null)) {
        throw new Error('The keep decision could not be confirmed. Try again.');
      }
      if (selectedRun?.audit.run_id === run_id) selectedRun = { ...selectedRun, kept_at: result.kept_at };
      if (appliedFilters.kept_only) {
        if (!keep) runs = runs.filter(row => row.run_id !== run_id);
        void loadFeed('replace');
      }
    } catch (error) {
      if (!disposed) keepErrors.set(run_id, messageForError(error));
    } finally {
      pendingKeeps.delete(run_id);
      if (!disposed && selectedRunId === run_id) render();
    }
  };

  const prepareRetry = async (target: HTMLElement): Promise<void> => {
    const run = selectedRun;
    const retry = opts.runRetry;
    if (!retry || !run?.prepare_retry_available || run.audit.run_id !== selectedRunId
      || loadingDetail || retryBusy || retryModal || activeBlockingModal(doc)) return;
    const isCurrent = () => !disposed && selectedRun === run && selectedRunId === run.audit.run_id;
    focusListTarget(target);
    retryBusy = true;
    retryError = undefined;
    render();
    try {
      const prepared = await retry.prepare({ run_id: run.audit.run_id });
      if (!isCurrent() || activeBlockingModal(doc)) return;
      retryBusy = false;
      render();
      retryModal = retry.open(prepared, () => {
        retryModal = null;
        if (isCurrent()) focusListTarget(retryButton());
      });
    } catch (error) {
      if (isCurrent()) retryError = messageForError(error);
    } finally {
      if (isCurrent() && retryModal === null) {
        retryBusy = false;
        render();
      }
    }
  };

  const onClick = (ev: Event): void => {
    const target = targetWithAction(ev);
    if (target === null) return;
    const action = target.getAttribute(LOGS_ROUTE_ACTION_ATTR);
    if (action === REVIEW_RECORDED_ITEMS_ACTION) {
      const heading = recordedItemsHeading();
      focusListTarget(heading);
      heading?.scrollIntoView({ block: 'start' });
      return;
    }
    if (action === 'prepare-retry') {
      void prepareRetry(target);
      return;
    }
    if (action === 'compare-runs') {
      const run = selectedRun;
      if (!run || run.audit.run_id !== selectedRunId || loadingDetail) return;
      const title = recipeNameOptions.find(option => option.id === run.audit.recipe_id)?.label || run.audit.recipe_id;
      runComparison.open(run, title, runHref(run.audit.run_id, chatReturn, receptionReturn, workspaceReturn),
        () => !disposed && selectedRun === run && selectedRunId === run.audit.run_id,
        () => routeRoot.querySelector<HTMLElement>(`[${LOGS_ROUTE_ACTION_ATTR}="compare-runs"]`)?.focus());
      return;
    }
    if (action === 'request-approval-again') {
      const runId = target.getAttribute(LOGS_ROUTE_RUN_ID_ATTR);
      if (runId === null || runId !== selectedRunId || selectedRun?.approval_recovery?.state !== 'available'
        || !opts.requestApprovalCaller || approvalRequests.get(runId)?.busy) return;
      const requestApproval = opts.requestApprovalCaller;
      approvalRequests.set(runId, { busy: true });
      render();
      void (async () => {
        try {
          const continued = await requestApproval({ run_id: runId });
          approvalRequests.delete(runId);
          if (!disposed && selectedRunId === runId) await openRun(continued.run_id, true);
        } catch (error) {
          approvalRequests.set(runId, { busy: false, error: messageForError(error) });
          if (!disposed && selectedRunId === runId) render();
        }
      })();
      return;
    }
    if (action === PREVIEW_RUN_ACTION && canPreviewHistory()) {
      const row = runs.find(run => run.run_id === target.getAttribute(LOGS_ROUTE_RUN_ID_ATTR));
      if (row) {
        focusListTarget(target);
        if (historyPreview?.row.run_id !== row.run_id) void readHistoryPreview(row);
        if ((ev as MouseEvent).detail === 0) focusListTarget(historyPreviewHeading());
      }
      return;
    }
    if (action === 'close-preview') {
      focusListTarget(target);
      closeHistoryPreview();
      return;
    }
    if (action === 'retry-preview') {
      if (historyPreview?.result.phase === 'error') {
        focusListTarget(target);
        void readHistoryPreview(historyPreview.row, true);
      }
      return;
    }
    if (action === 'open-preview-review' && historyPreview) {
      const mouse = ev as MouseEvent;
      if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey
        || (mouse.button !== undefined && mouse.button !== 0)) return;
      ev.preventDefault();
      const id = historyPreview.row.run_id;
      focusHistoryRun(id);
      void openRun(id, true);
      return;
    }
    if (action === MORE_SEARCH_RUNS) {
      ev.preventDefault();
      if (searchReview && !searchReviewBusy() && !searchReview.search.loading) void searchReview.loadOlder?.();
      return;
    }
    if (action === PREVIOUS_SEARCH_RUN || action === NEXT_SEARCH_RUN) {
      ev.preventDefault();
      if (!searchReview || searchReviewBusy() || target.hasAttribute('disabled')) return;
      const index = searchReview.search.matches.findIndex(row => row.run_id === selectedRunId);
      const row = index < 0 ? undefined : searchReview.search.matches[index + (action === NEXT_SEARCH_RUN ? 1 : -1)];
      if (row) void openRun(row.run_id, true);
      return;
    }
    if (action === 'back-to-history') {
      const mouse = ev as MouseEvent;
      if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.altKey
        || (mouse.button !== undefined && mouse.button !== 0)) return;
      ev.preventDefault();
      closeRun();
      return;
    }
    if (action === 'refresh-history') {
      if (!loadingFeed && !loadingMore) void loadFeed('replace', 'history-refresh');
      return;
    }
    // D-402 slice F5 — "Stop allowing" from the run's page: asks once more, then ends it.
    if (action === 'stop-allowing' || action === 'stop-allowing-cancel' || action === 'stop-allowing-confirm') {
      const key = target.getAttribute(LOGS_STOP_ALLOWING_KEY_ATTR);
      if (key === null || selectedRunId === null || stopAllowingView?.phase === 'busy') return;
      if (action === 'stop-allowing') {
        stopAllowingView = { run_id: selectedRunId, key, phase: 'confirm' };
        pendingStopAllowingFocus = { key, target: 'confirm' };
        render();
      } else if (action === 'stop-allowing-cancel') {
        stopAllowingView = null;
        pendingStopAllowingFocus = { key, target: 'idle' };
        render();
      } else {
        void stopAllowingFromRun(selectedRunId, key);
      }
      return;
    }
    if (action === 'copy-run-summary') {
      void copyRunSummary();
      return;
    }
    if (action === KEEP_RUN_ACTION) {
      void changeRunKeep(target);
      return;
    }
    if (action === 'apply-filters') {
      if (!loadingFeed && !loadingMore) void loadFeed('replace', 'filters');
      return;
    }
    if (action === 'clear-filters') {
      if (loadingFeed || loadingMore) return;
      // This newer action owns focus, even if an earlier run read is pending.
      pendingInitialRunFocus = false;
      pendingDetailFocusRunId = null;
      filters = defaultRunsFilters();
      listRecipeScope = '';
      listContractScope = undefined;
      recipePicker?.setValue(null);
      // Drop a recipe-only list address without remounting the route. An
      // exact run and its return context stay open while its history resets.
      if (selectedRunId === null) {
        logsHistory.navigate(hierarchicalAddress('logs'), { intent: 'replace' });
      }
      void loadFeed('replace', 'clear-filters');
      return;
    }
    if (action === 'load-more') {
      if (nextCursor !== null && !loadingFeed && !loadingMore) {
        pendingLoadMoreFocus = true;
        void loadFeed('append');
      }
      return;
    }
    if (action === 'open-detail') {
      const runId = target.getAttribute(LOGS_ROUTE_RUN_ID_ATTR);
      if (runId !== null && runId.length > 0) void openRun(runId, true);
      return;
    }
    if (action === 'retry-detail') {
      const runId = target.getAttribute(LOGS_ROUTE_RUN_ID_ATTR);
      if (runId !== null && runId.length > 0) void openRun(runId, true, true);
      return;
    }
    if (action === 'show-active-work' || action === 'show-active-passes') {
      const pane = action === 'show-active-work' ? 'work' : 'passes';
      if (pane !== activePane) {
        focusListTarget(target);
        activePane = pane;
        render();
        restoreListScroll(opts.root, { top: 0, left: 0 });
      }
      return;
    }
    if (action === 'jump-queued') {
      const heading = queuedWorkHeading();
      focusListTarget(heading);
      heading?.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (action === 'refresh-active') {
      if (!loadingActive) void loadActive();
      return;
    }
    if (action === 'kill-run') {
      const runId = target.getAttribute(LOGS_ROUTE_RUN_ID_ATTR);
      if (runId !== null && runId.length > 0) void killRun(runId);
      return;
    }
    if (action === 'cancel-call') {
      const callId = target.getAttribute(LOGS_ROUTE_QUEUED_CALL_ID_ATTR);
      if (callId !== null && callId.length > 0) void cancelCall(callId);
      return;
    }
    if (action === 'promote-call') {
      const callId = target.getAttribute(LOGS_ROUTE_QUEUED_CALL_ID_ATTR);
      if (callId !== null && callId.length > 0) void promoteCall(callId);
      return;
    }
    if (action === 'refresh-passes') {
      if (!loadingGrants) void loadGrants();
      return;
    }
    if (action === 'revoke-grant') {
      const grantId = target.getAttribute(LOGS_ROUTE_GRANT_ID_ATTR);
      if (grantId !== null && grantId.length > 0) void revokeGrant(grantId);
    }
  };

  const onChange = (ev: Event): void => {
    const target = ev.target as HTMLSelectElement | null;
    if (target === null || typeof target.getAttribute !== 'function') return;
    const kind = target.getAttribute(LOGS_ROUTE_FILTER_KIND_ATTR);
    if (kind === 'status') {
      filters = { ...filters, status: target.value as RunsFilters['status'] };
    } else if (kind === 'origin') {
      filters = { ...filters, origin: target.value as RunsFilters['origin'] };
    } else if (kind === 'time_range') {
      filters = { ...filters, time_range: target.value as RunsTimeRange };
    } else if (kind === 'kept_only') {
      filters = { ...filters, kept_only: target.value === 'kept' };
    } else if (kind === 'contract_id') {
      const { contract_id: _contract, ...rest } = filters;
      filters = target.value === '' ? rest : { ...rest, contract_id: target.value };
    }
    paintFilterDraft();
  };

  const onPreviewKeyDown = (event: KeyboardEvent): void => {
    if (!canPreviewHistory() || !historyPreview || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const id = historyPreview.row.run_id;
    const opener = historyRunButton(id, PREVIEW_RUN_ACTION);
    const target = event.target as HTMLElement | null;
    const pane = historyPreviewElement();
    const inPreview = pane?.contains(target) === true;
    if (event.key === 'Escape' && (inPreview || target === opener)) {
      closeHistoryPreview();
    } else if (event.key === 'ArrowRight' && target === opener) {
      focusListTarget(historyPreviewHeading());
    } else if (event.key === 'ArrowLeft' && inPreview && target?.closest('header')) {
      focusHistoryRun(id);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const onHistoryBreakpointChange = (): void => {
    if (disposed || view !== 'logs') return;
    if (selectedRunId === null) render();
    else placeRunActions();
  };
  const onDesktopBreakpointChange = (): void => {
    if (disposed) return;
    if (view === 'active') render();
    else onHistoryBreakpointChange();
  };
  routeRoot.addEventListener('click', onClick);
  routeRoot.addEventListener('change', onChange);
  routeRoot.addEventListener('keydown', onPreviewKeyDown);
  previewBreakpoint?.addEventListener?.('change', onDesktopBreakpointChange);
  compactHistoryBreakpoint?.addEventListener?.('change', onHistoryBreakpointChange);

  const unsubscribers: Array<() => void> = [];
  if (searchReview) unsubscribers.push(searchReview.onChange(paintSearchReview));
  if (opts.subscribe !== undefined) {
    // The History feed + its session/ask-driven re-list only exist in the
    // default view; the console has no feed, so don't subscribe there.
    if (view === 'logs') {
      unsubscribers.push(
        opts.subscribe('session_lifecycle', () => {
          if (loadingFeed || loadingMore) queuedHistoryRefresh = true;
          else void loadFeed('replace');
        }),
        opts.subscribe('notification.ask_closed', () => {
          if (loadingFeed || loadingMore) queuedHistoryRefresh = true;
          else void loadFeed('replace');
        }),
      );
    }
    // D-181 slice 5b + slice-4 follow-up #2 — the Active section re-lists off
    // the long-op governor's live deltas, now covering every membership change:
    // the engine `start` adds the run; the governor emits `queued` /
    // `slot_acquired` (a call entering/leaving a lane queue mid-run) + `stalled`
    // / `promoted` / `cancelled` / `killed`; and the registry's `retired` (every
    // `completeRun`) removes the run — the ONLY removal signal on the
    // durable-pause / trigger-skipped exits, which emit no `complete`/`error`.
    // So the section stays live off the bus alone — no catch-up poll. Skip the
    // high-frequency `progress` op (it never changes membership — `stalled`
    // carries the only progress transition the list cares about). The refresh is
    // debounced (`scheduleActiveRefresh`) to coalesce bursts AND to outlast the
    // server's emit-`start`-before-`registerRun` window so a freshly-started run
    // reliably appears.
    if (hasActiveSection) {
      unsubscribers.push(
        opts.subscribe('execution', (event) => {
          if (event.op === 'progress') return;
          scheduleActiveRefresh();
        }),
      );
    }
    // D-186 Slice C — the "Active passes" section re-lists off the
    // `contract.contract_definition_changed` bus kind (the authoritative
    // mint/revoke signal — fired by the session-grant resolver on a gate mint
    // and by `session_grant.revoke`). A peer minting / revoking a pass reflects
    // live here without a manual refresh. Debounced (`scheduleGrantsRefresh`) to
    // coalesce a burst. (The kind also fires for standing-contract + delegation
    // lifecycle, which the list filters out — a harmless extra re-list.)
    if (hasPassesSection && view === 'active') {
      unsubscribers.push(
        opts.subscribe('contract.contract_definition_changed', () => {
          scheduleGrantsRefresh();
        }),
      );
    }
  }

  render();
  const initialLoad = (view === 'active'
    ? Promise.all([
        // Console — the Active list (+ lanes) and Active passes; no feed.
        hasActiveSection ? loadActive() : Promise.resolve(),
        hasPassesSection ? loadGrants() : Promise.resolve(),
      ])
    : Promise.all([
        // Default — the History feed and a deep-linked run are independent
        // reads. Start the exact detail immediately instead of making it wait
        // for the list; that also prevents a late list completion from opening
        // the stale run after this route has already been disposed.
        loadFeed('replace', 'background', pagesToRestore),
        selectedRunId !== null
          ? openRun(selectedRunId)
          : Promise.resolve(),
        hasActiveSection ? loadActive() : Promise.resolve(),
        loadRecipeNames(),
        loadContractNames(),
      ])
  ).then(() => {
    if (!disposed) focusInitialRunOutcome();
  });

  const hasLogsInFlightWork = (): boolean =>
    pendingControls.size > 0 || busyGrantIds.size > 0 || pendingUndoIds.size > 0
    || pendingKeeps.size > 0
    || retryModal?.hasInFlightWork() === true;

  return {
    getRuns: () => runs,
    getNextCursor: () => nextCursor,
    getFilters: () => filters,
    getSelectedRun: () => selectedRun,
    getRunPageContext: () => {
      if (disposed || loadingDetail || errors.detail || !selectedRun
        || selectedRun.audit.run_id !== selectedRunId) return null;
      const object = runPageObject('run', selectedRun.audit.run_id, { ...selectedRun.audit });
      return { label: object.label, objects: [object] };
    },
    getLoadErrors: () => errors,
    getActiveEntries: () => activeEntries,
    getLanes: () => lanes,
    getSessionGrants: () => sessionGrants,
    refresh: () => loadFeed('replace'),
    refreshActive: () => loadActive(),
    refreshGrants: () => loadGrants(),
    whenLoaded: () => initialLoad,
    setFilters: async (next) => {
      filters = { ...filters, ...next };
      // A programmatic recipe-filter change must push into the picker's
      // own state, else the next `rewire()` repaints the (now stale)
      // internal selection over the freshly-rendered label.
      if (next.recipe_id !== undefined) {
        recipePicker?.setValue(resolveRecipeSelection());
      }
      await loadFeed('replace', 'filters');
    },
    loadMore: async () => {
      if (nextCursor === null || loadingFeed || loadingMore) return;
      await loadFeed('append');
    },
    openRun,
    closeRun,
    killRun,
    cancelCall,
    promoteCall,
    revokeGrant,
    hasInFlightWork: hasLogsInFlightWork,
    inFlightWorkPrompt: () =>
      pendingUndoIds.size > 0
        ? 'An undo action is still in progress. Leave Logs anyway?'
        : hasLogsInFlightWork()
          ? 'A run action is still in progress. Leave Logs anyway?'
          : null,
    dispose: () => {
      if (disposed) return;
      if (view === 'logs' && selectedRunId === null) rememberHistory();
      disposed = true;
      runComparison.dispose();
      resetRunRetry();
      stickyHeaderObserver?.disconnect();
      opts.root.style?.removeProperty?.('--logs-history-toolbar-block-size');
      opts.root.style?.removeProperty?.('--logs-history-columns-block-size');
      opts.onDesktopHistoryChange?.(false);
      historyPreview = null;
      searchReview?.dispose();
      localUndoControls.clear();
      runUndoControl = undefined;
      resetRunSummaryCopy();
      if (activeRefreshTimer !== null) {
        clearTimeout(activeRefreshTimer);
        activeRefreshTimer = null;
      }
      if (grantsRefreshTimer !== null) {
        clearTimeout(grantsRefreshTimer);
        grantsRefreshTimer = null;
      }
      for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
      recipePicker?.destroy();
      recipePicker = null;
      routeRoot.removeEventListener('click', onClick);
      routeRoot.removeEventListener('change', onChange);
      routeRoot.removeEventListener('keydown', onPreviewKeyDown);
      previewBreakpoint?.removeEventListener?.('change', onDesktopBreakpointChange);
      compactHistoryBreakpoint?.removeEventListener?.('change', onHistoryBreakpointChange);
      try {
        removeChildren(routeRoot);
        opts.root.removeChild(routeRoot);
      } catch {
        // Test fakes may detach the host first. Event listeners and
        // subscriptions have already been removed.
      }
    },
  };
};
