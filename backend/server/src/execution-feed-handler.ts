/** D-174 Runs/Audit read-RPC seam.
 *
 *  `execution.list`, `execution.search` and `execution.get` are local-UI / paired-client
 *  reads over existing audit/checkpoint/link stores. The detail shape is
 *  intentionally projected: no audit `config_snapshot`, no checkpoint
 *  `step_state`, and no arg overrides or raw source token ids leave the
 *  server.
 */

import { DONE_PAGE_SPAN_MS, executionSourceContractId, isTerminalCommitStatus, WORKFLOW_QUIET_DEFAULT_HOURS } from '@recued/contracts';
import { listDoneChains } from './done-chains.js';
import { preapprovalCallerName } from './caller-preapproval-rpc.js';
import type Database from 'better-sqlite3';
import {
  ACTORS,
  GATED_ACTION_STATUSES,
  RUN_ANCHOR_STATUSES,
  RpcError,
  parseRunSearchScope,
  runMatchesSearchScope,
  isCliFailureDetail,
  isHeldRunAnchorStatus,
  isLocalMutationReceiptSummary,
  provenanceAttributionFromSource,
  renderActorLabel,
  sanitizeTimelineOriginFilter,
  type Actor,
  type CliFailureReason,
  type Commit,
  type Checkpoint,
  type CommitStatus,
  type ExecutionGetRequest,
  type ExecutionGetResponse,
  type GatedActionGetRequest,
  type GatedActionGetResponse,
  type GatedActionListCursor,
  type GatedActionListRequest,
  type GatedActionListResponse,
  type GatedActionStatus,
  type ExecutionListCursor,
  type ExecutionListQuery,
  type ExecutionListResponse,
  type ExecutionSearchRequest,
  type ExecutionSearchResponse,
  type ExecutionSearchCursor,
  type HandlerSlice,
  type PolicyResult,
  type RunGatewayCallDecision,
  type RunGatewayCallTraceEntry,
  type RunGatewaySummary,
  type RunApprovalCheckpoint,
  type RunApprovalOutcome,
  type RunAuditSummary,
  type RunDetail,
  type RunFeedRow,
  type RunOrigin,
  type RunProvenanceLink,
  type RunAnchorStatus,
  type RunDecision,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { feedYield } from './feed-yield.js';
import type {
  AuditEntry,
  AuditExportLinkRow,
  AuditLogStore,
  CheckpointStore,
  CommitStore,
} from '@recued/storage';

import {
  makeServerExportSource,
  type AuditExportRpcDeps,
} from './audit-export-handler.js';
import type { WsClient } from './ws-server.js';
import {
  projectGatedActionApprovalGroup,
  projectGatedActionReceipt,
  type GatedActionStore,
} from './gated-action-store.js';
import { recipeRunFactsFromAuditEntry } from './recipe-run-facts.js';
import { ownerEntryRefusal, prepareRunRetry, type RetryRecipeReader } from './execution-retry.js';
import type { SettledRunResults } from './settled-run-results.js';
import { personWaitOf } from './storage/owner-check-person-store.js';
import type { ApprovalRecovery } from './approval-recovery.js';
import type { OrdinaryLocalMutations } from './ordinary-local-mutations.js';
import { canKeepRun, createKeptRuns, type KeptRuns } from './storage/kept-runs.js';

export interface ExecutionFeedRpcDeps {
  failedRunTests?: Pick<import('./storage/schedule-failure-tests.js').ScheduleFailureTests, 'hasRun'>;
  /** D-410 ruling 16, part 5c-3 — the colleague a held run waits for, for its page in Logs. */
  personWaits?: Pick<import('./storage/owner-check-person-store.js').OwnerCheckPersonAskStore, 'waitingFor'>;
  /** D-410 ruling 22, step 3a — who let each held action of a chain through (`execution.decisions.get`). Absent: none
   *  kept here, so a chain has none. */
  runDecisions?: Pick<import('./storage/run-decision-store.js').RunDecisionStore,
    'forChain' | 'forChains' | 'chainsEndingIn' | 'keptBefore' | 'exitsFor' | 'exitsEndingIn'>;
  /** D-410 ruling 22, step 3c — the clock Done's first page ends at. Absent ⇒ `Date.now`. */
  now?: () => number;
  /** D-410 ruling 23, step 23c — each workflow's state: Needs you's stalled ones, and the owner's Close. Absent: none
   *  is kept here, so nothing is stalled. */
  workflowStates?: Pick<import('./workflow-states.js').WorkflowStates, 'stalled' | 'close' | 'quietAfterMs'>;
  /** D-410 ruling 23, step 23e — a workflow's own page and the open ones (`workflow-views.ts`). Absent: none kept. */
  workflowViews?: import('./workflow-views.js').WorkflowViews;
  /** D-410 ruling 23, step 23d — replay a branch of a record's workflow (`workflow-replay.ts`). Absent: refused. */
  replayWorkflowBranch?: (input: { workflow_id: string; branch_id: string }) =>
    Promise<{ readonly run_id: string } | { readonly refused: import('./workflow-replay.js').ReplayRefusal }>;
  /** D-410 slice 2 — which records a run nobody watched made or changed, for its page in Logs (§8, §17). D-410 slice
   *  4b — and the record whose event started it (`startOf`). */
  runLedger?: Pick<import('./storage/run-record-ledger-store.js').RunRecordLedgerStore, 'forRun'>
    & Partial<Pick<import('./storage/run-record-ledger-store.js').RunRecordLedgerStore, 'startOf'>>;
  /** D-410 slice 4b — a work record as its owner reads it (a task's title), while it is kept here, and whether it is
   *  deleted since (Data would not open it). */
  workRecordOf?: (entity: import('@recued/contracts').WorkEntityKind, id: string) =>
    { readonly title?: string; readonly deleted?: true } | undefined;
  /** D-410 slice 4b — an AI automation as its owner knows it (`aiAutomationNameOf`). */
  aiAutomationNameOf?: (dish_id: string) => string | undefined;
  db: Database.Database;
  keptRuns?: KeptRuns;
  auditLog: AuditLogStore;
  checkpointStore: CheckpointStore;
  commitStore: CommitStore;
  recordsUpdateOf?: OrdinaryLocalMutations['recordsUpdateOf'];
  /** What a call does, in words; undefined where nothing names it (`describeCommitCall`). */
  callOf?: (commit: Commit) => string | undefined;
  /** What a call changed, by its name; null for one that only read (`describeCommitChange`). */
  changeOf?: (commit: Commit) => string | null;
  serverInstanceId: string;
  recipeNameOf?: (recipeId: string) => string | null | undefined;
  retryRecipeOf?: RetryRecipeReader;
  gatedActionStore?: GatedActionStore;
  approvalRecovery?: ApprovalRecovery;
  /** What an owner's page-started run answered once its approval let it
   *  finish. Absent ⇒ `execution.get` never carries a `result`. */
  settledRunResults?: SettledRunResults;
  /** D-341 slice B1 — triggers' pre-approvals, for what a run made without asking. Absent ⇒
   *  `execution.get` carries no `preapproved`. */
  triggerPreapprovals?: Pick<import('./storage/trigger-preapproval-store.js').TriggerPreapprovalStore, 'runWrites' | 'get'>
    & Partial<Pick<import('./storage/trigger-preapproval-store.js').TriggerPreapprovalStore, 'getCaller'>>;
  /** D-402 slice F5 — an AI app's name, as the owner gave its key, for a caller's pre-approval. */
  aiAppNameOf?: (contract_id: string) => string | undefined;
}

interface ValidatedExecutionListQuery {
  automation_rule?: NonNullable<ExecutionListQuery['automation_rule']>;
  status?: readonly RunAnchorStatus[];
  origin?: readonly Actor[];
  recipe_id?: string;
  contract_id?: string;
  trigger_source?: string;
  kept_only?: boolean;
  since?: number;
  until?: number;
  limit: number;
  cursor?: ExecutionListCursor;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const RUN_STATUS_SET: ReadonlySet<string> = new Set(RUN_ANCHOR_STATUSES);
const ACTOR_SET: ReadonlySet<string> = new Set(ACTORS);

const requireRegisteredClient = (client: WsClient): void => {
  if (!client.instance_id) {
    throw new RpcError(
      'unauthorized',
      'execution rpc requires a registered paired client',
      401,
    );
  }
};

const asObject = (method: string, raw: unknown): Record<string, unknown> => {
  if (raw === null || typeof raw !== 'object') {
    throw new RpcError('bad_request', `${method}: args must be an object`, 400);
  }
  return raw as Record<string, unknown>;
};

const clampLimit = (limit: unknown): number => {
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
    return DEFAULT_LIMIT;
  }
  return Math.min(MAX_LIMIT, Math.floor(limit));
};

const optionalString = (
  method: string,
  value: unknown,
  name: string,
): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0) {
    throw new RpcError('bad_request', `${method}: ${name} must be a non-empty string`, 400);
  }
  return value;
};

const optionalFiniteNumber = (
  method: string,
  value: unknown,
  name: string,
): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RpcError('bad_request', `${method}: ${name} must be a finite number`, 400);
  }
  return value;
};

const optionalGatedActionCursor = (
  method: string,
  value: unknown,
): GatedActionListCursor | undefined => {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RpcError('bad_request', `${method}: before must be an object`, 400);
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.change_seq !== 'number'
    || !Number.isInteger(obj.change_seq)
    || obj.change_seq < 1
    || typeof obj.action_ref !== 'string'
    || obj.action_ref.length === 0
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: before must carry change_seq and action_ref`,
      400,
    );
  }
  return {
    change_seq: obj.change_seq,
    action_ref: obj.action_ref,
  };
};

const optionalCursor = (
  method: string,
  value: unknown,
): ExecutionListCursor | undefined => {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') {
    throw new RpcError('bad_request', `${method}: cursor must be an object`, 400);
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.last_started_at !== 'number'
    || !Number.isFinite(obj.last_started_at)
    || typeof obj.last_run_id !== 'string'
    || obj.last_run_id.length === 0
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: cursor must carry last_started_at and last_run_id`,
      400,
    );
  }
  return {
    last_started_at: obj.last_started_at,
    last_run_id: obj.last_run_id,
  };
};

const optionalStatusFilter = (
  method: string,
  value: unknown,
): readonly RunAnchorStatus[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    throw new RpcError('bad_request', `${method}: status must be an array`, 400);
  }
  const out: RunAnchorStatus[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !RUN_STATUS_SET.has(item)) {
      throw new RpcError('bad_request', `${method}: unknown status '${String(item)}'`, 400);
    }
    out.push(item as RunAnchorStatus);
  }
  return out.length > 0 ? out : undefined;
};

const optionalActorFilter = (value: unknown): readonly Actor[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return undefined;
  const actors = value.filter((item): item is Actor =>
    typeof item === 'string' && ACTOR_SET.has(item),
  );
  return sanitizeTimelineOriginFilter(actors);
};

const validateListQuery = (raw: ExecutionListQuery): ValidatedExecutionListQuery => {
  const args = asObject('execution.list', raw);
  const since = optionalFiniteNumber('execution.list', args.since, 'since');
  const until = optionalFiniteNumber('execution.list', args.until, 'until');
  if (since !== undefined && until !== undefined && since > until) {
    throw new RpcError('bad_request', 'execution.list: since must be <= until', 400);
  }
  const out: ValidatedExecutionListQuery = {
    limit: clampLimit(args.limit),
  };
  const status = optionalStatusFilter('execution.list', args.status);
  const origin = optionalActorFilter(args.origin);
  const recipeId = optionalString('execution.list', args.recipe_id, 'recipe_id');
  const contractId = optionalString('execution.list', args.contract_id, 'contract_id');
  const triggerSource = optionalString(
    'execution.list',
    args.trigger_source,
    'trigger_source',
  );
  const cursor = optionalCursor('execution.list', args.cursor);
  if (args.kept_only !== undefined && typeof args.kept_only !== 'boolean') {
    throw new RpcError('bad_request', 'execution.list: kept_only must be a boolean', 400);
  }
  if (args.kept_only === true) out.kept_only = true;
  if (status) out.status = status;
  if (origin) out.origin = origin;
  if (recipeId) out.recipe_id = recipeId;
  if (contractId) out.contract_id = contractId;
  if (triggerSource) out.trigger_source = triggerSource;
  if (args.automation_rule !== undefined) {
    const { kind, id } = asObject('execution.list', args.automation_rule);
    if (!recipeId || (kind !== 'schedule' && kind !== 'event_trigger' && kind !== 'auto_run')
      || typeof id !== 'string' || !id.trim() || id.length > 256) {
      throw new RpcError('bad_request', 'execution.list: automation_rule requires a recipe, rule kind and id', 400);
    }
    out.automation_rule = { kind, id };
  }
  if (since !== undefined) out.since = since;
  if (until !== undefined) out.until = until;
  if (cursor) out.cursor = cursor;
  return out;
};

const requireRunId = (method: string, raw: unknown): string => {
  const args = asObject(method, raw);
  if (typeof args.run_id !== 'string' || args.run_id.length === 0) {
    throw new RpcError('bad_request', `${method}: run_id is required`, 400);
  }
  return args.run_id;
};

const derivePolicyResult = (entry: AuditEntry): PolicyResult => {
  if (entry.commit_status === 'awaiting_approval') return 'approval-requested';
  // D-234 § 234.4 — ⛔ THE LITERAL STAYS, BUT THE FALL-THROUGH DOES NOT. A run
  // held for a PEER'S answer is not an approval request (there is nothing here to
  // approve) — but letting it drop to the `'allowed'` default below would report
  // that policy cleared a run which is, right now, suspended. `'approval-
  // requested'` is the closest honest value in the closed `PolicyResult` union:
  // both mean "held pending someone's answer", and the run's own
  // `commit_status` is what distinguishes WHOSE. Widening `PolicyResult` is the
  // better fix and is deferred with the rest of the surfaces slice.
  if (entry.commit_status === 'awaiting_peer') return 'approval-requested';
  const out = entry.output_string?.toLowerCase() ?? '';
  if (out.includes('approval:allow')) return 'released-after-approval';
  if (out.includes('approval:deny')) return 'denied';
  // Refused before its first step, or by the owner's no to the whole run: there is no commit to say so.
  if (entry.errors?.some((error) => error.code === 'RECIPE_POLICY_DENIED') === true) return 'denied';
  return 'allowed';
};

const BLOCKED_COMMIT_STATUSES: ReadonlySet<CommitStatus> = new Set([
  'failed',
  'cancelled',
  'in_doubt',
]);

const commitDecision = (commit: Commit): RunGatewayCallDecision =>
  BLOCKED_COMMIT_STATUSES.has(commit.status) ? 'blocked' : 'allowed';

const commitPolicyResult = (commit: Commit): PolicyResult =>
  commitDecision(commit) === 'blocked' ? 'blocked' : 'allowed';

const policyResultFromCommits = (
  entry: AuditEntry,
  commits: readonly Commit[],
): PolicyResult => {
  if (commits.length === 0) return derivePolicyResult(entry);
  return commits.some((commit) => commitPolicyResult(commit) === 'blocked')
    ? 'blocked'
    : 'allowed';
};

const projectGatewayTrace = (
  commits: readonly Commit[],
  { recordsUpdateOf, callOf }: Pick<ExecutionFeedRpcDeps, 'recordsUpdateOf' | 'callOf'>,
): RunGatewayCallTraceEntry[] =>
  commits.map((commit) => {
    const row: RunGatewayCallTraceEntry = {
      commit_id: commit.commit_id,
      kind: commit.kind,
      ingredient: commit.ingredient,
      tool: commit.tool,
      decision: commitDecision(commit),
      verdict: commit.status,
      dispatched_at: commit.dispatched_at,
    };
    if (commit.sent_by?.operation !== undefined) row.operation = commit.sent_by.operation;
    const does = callOf?.(commit);
    if (does !== undefined) row.does = does;
    if (commit.completed_at !== undefined) row.completed_at = commit.completed_at;
    if (commit.duration_ms !== undefined) row.duration_ms = commit.duration_ms;
    if (commit.cached === true) row.cached = true;
    if (isLocalMutationReceiptSummary(commit.local_receipt)) row.local_receipt = {
      receipt_id: commit.local_receipt.receipt_id, kind: commit.local_receipt.kind, committed_at: commit.local_receipt.committed_at,
    };
    if (row.local_receipt?.kind === 'records') {
      const update = recordsUpdateOf?.(commit);
      if (update !== undefined) row.records_update = update;
    }
    if (commit.trigger_preapproval !== undefined) row.trigger_preapproval = { id: commit.trigger_preapproval.id };
    return row;
  });

/** What a run that was stopped or ran out of time did last (`RunGatewaySummary.last_change`), or what is still open of it.
 *  `commits`: newest first. */
const lastChangeOf = (
  entry: AuditEntry, commits: readonly Commit[], changeOf: ExecutionFeedRpcDeps['changeOf'],
): Pick<RunGatewaySummary, 'last_change'> => {
  if (changeOf === undefined || (entry.commit_status !== 'killed' && entry.errors?.[0]?.code !== 'RECIPE_BUDGET_EXCEEDED')) return {};
  const changes = commits.flatMap((commit) => {
    const does = changeOf(commit);
    return does === null ? [] : [{ does, status: commit.status, at: commit.dispatched_at, ended: commit.completed_at ?? 0 }];
  });
  // The last to end; within one millisecond the last to start, then the last saved.
  const last = changes.find(({ status }) => status === 'in_doubt' || !isTerminalCommitStatus(status))
    ?? changes.reverse().sort((a, b) => b.ended - a.ended || b.at - a.at)[0];
  return last === undefined ? {} : { last_change: { does: last.does, status: last.status } };
};

/** What the owner answered to the steps a run held for them, once it waits no more: from their answers, kept by run
 *  (`run_decisions`), and for a No also from the run's own record (`details.denied_by`, `preflight-resumer.ts`), which is
 *  kept longer. 2026-12-27 — it was read from `output_string`, where nothing ever wrote an answer: Logs said an app's
 *  contract did not allow the step the owner had refused, and that an approved run had waited for no approval. */
const approvalOutcomeOf = (entry: AuditEntry, decisions: readonly RunDecision[]): RunApprovalOutcome | undefined => {
  if (isHeldRunAnchorStatus(entry.commit_status)) return undefined;
  const answers = decisions.flatMap((decision) => decision.by === 'owner' ? [decision.verdict] : []);
  if (answers.includes('refused') || entry.errors?.some((error) => error.details?.denied_by === 'owner')) return 'deny';
  return answers.includes('let_through') ? 'allow' : undefined;
};

const projectOrigin = (entry: AuditEntry): RunOrigin => {
  const source = entry.execution_source;
  const origin: RunOrigin = source
    ? {
        actor: source.actor,
        label: renderActorLabel(source),
        channel: source.channel,
      }
    : { actor: 'system', label: 'system' };
  const attribution = provenanceAttributionFromSource(
    source,
    entry.contract_snapshot,
  );
  if (attribution) origin.attribution = attribution;
  return origin;
};

const projectLinks = (
  rows: readonly AuditExportLinkRow[],
): RunProvenanceLink[] =>
  rows.map((row) => ({
    entity_id: row.entity_id,
    kind: row.kind,
    ts: row.ts,
  }));

const bucketLinksByRun = (
  rows: readonly AuditExportLinkRow[],
): Map<string, AuditExportLinkRow[]> => {
  const out = new Map<string, AuditExportLinkRow[]>();
  for (const row of rows) {
    const bucket = out.get(row.memory_id);
    if (bucket) bucket.push(row);
    else out.set(row.memory_id, [row]);
  }
  return out;
};

/** D-182 — the reason the run's first cli (`kind: 'cli'`) step failed, for the
 *  feed chip. Derived structurally from the `cli_failure` carrier the executor
 *  attaches (never a message-match); undefined for a non-cli failure. The full
 *  stderr/exit detail rides the detail summary's `errors[].details.cli_failure`. */
const cliFailureReasonOf = (entry: AuditEntry): CliFailureReason | undefined => {
  for (const err of entry.errors ?? []) {
    const detail = err.details?.cli_failure;
    if (isCliFailureDetail(detail)) return detail.reason;
  }
  return undefined;
};

const projectRunFeedRow = (
  entry: AuditEntry,
  links: readonly AuditExportLinkRow[],
  commits: readonly Commit[],
): RunFeedRow => {
  // D-182 — a long-op `error_category` (kill / stall / timeout) WINS the single
  // feed chip: a cli error from a SIGKILLed subprocess is the kill's CONSEQUENCE,
  // not an independent tool fault, so don't show "tool error" beside "killed". The
  // full cli detail still rides the detail summary's `errors[].details.cli_failure`.
  const cliFailureReason = entry.error_category === undefined
    ? cliFailureReasonOf(entry)
    : undefined;
  const yieldSummary = feedYield(entry.run_yield);
  return {
    run_id: entry.run_id,
    recipe_id: entry.recipe_id,
    name: entry.recipe_id,
    started_at: entry.started_at,
    finished_at: entry.finished_at,
    duration_ms: entry.duration_ms,
    origin: projectOrigin(entry),
    status: entry.commit_status,
    policy_result: policyResultFromCommits(entry, commits),
    links: projectLinks(links),
    ...(yieldSummary !== undefined ? { run_yield: yieldSummary } : {}),
    // D-181 §12 — long-op display category, persisted verbatim on the anchor.
    ...(entry.error_category !== undefined ? { error_category: entry.error_category } : {}),
    // D-182 — cli failure reason for the feed chip (disjoint from error_category).
    ...(cliFailureReason !== undefined ? { cli_failure_reason: cliFailureReason } : {}),
  };
};

const projectAuditSummary = (entry: AuditEntry): RunAuditSummary => {
  const out: RunAuditSummary = {
    run_id: entry.run_id,
    recipe_id: entry.recipe_id,
    recipe_hash: entry.recipe_hash,
    started_at: entry.started_at,
    finished_at: entry.finished_at,
    duration_ms: entry.duration_ms,
    status: entry.commit_status,
    origin: projectOrigin(entry),
    trigger_source: entry.trigger_source,
    instance_id: entry.instance_id,
    errors: entry.errors ?? [],
  };
  if (entry.error_category !== undefined) out.error_category = entry.error_category;
  if (entry.output_string !== undefined) out.output_string = entry.output_string;
  if (entry.run_mode !== undefined) out.run_mode = entry.run_mode;
  if (entry.process_id !== undefined) out.process_id = entry.process_id;
  if (entry.recipe_insight_id !== undefined) {
    out.recipe_insight_id = entry.recipe_insight_id;
  }
  if (entry.channel_session_id !== undefined) {
    out.channel_session_id = entry.channel_session_id;
  }
  if (entry.cognition_session_id !== undefined) {
    out.cognition_session_id = entry.cognition_session_id;
  }
  if (entry.correlation_id !== undefined) out.correlation_id = entry.correlation_id;
  if (entry.checkpoint_id !== undefined) out.checkpoint_id = entry.checkpoint_id;
  if (entry.ask_id !== undefined) out.ask_id = entry.ask_id;
  // D-237 P2 — ⛔ `!== undefined`, never a truthiness or emptiness guard like
  // the `degraded` line below. An all-zero yield is the run this field exists to
  // expose; dropping it here would put back the exact ambiguity P2 removes.
  if (entry.run_yield !== undefined) out.run_yield = entry.run_yield;
  // D-250 § D — the SECOND hand-written copier this field has to cross; the
  // D-237 test header names this exact seam as the one a pure derivation test
  // would pass straight through. `!== undefined` for the same reason as the
  // yield above, though the reading differs: here absence means the run made no
  // provider call, which is a real answer and must not become a zero.
  if (entry.total_usage !== undefined) out.total_usage = entry.total_usage;
  if (entry.degraded !== undefined && entry.degraded.length > 0) {
    out.degraded = [...entry.degraded];
  }
  // D-321 — the second hand-written copier this field crosses, after
  // `buildAuditEntry`: programs the run started under Warn at an untested
  // version, for its Logs detail.
  if (entry.untested_tools !== undefined && entry.untested_tools.length > 0) {
    out.untested_tools = entry.untested_tools.map((t) => ({ ...t, tested: { ...t.tested } }));
  }
  return out;
};

const projectCheckpoint = (checkpoint: Checkpoint): RunApprovalCheckpoint => {
  // D-182 §8 — the caller filters raw-op (recipe-less) checkpoints OUT before
  // mapping, so a checkpoint reaching here is recipe-bound and the `isCheckpoint`
  // guard guarantees `recipe_id` / `gated_step_id` (the `!`s assert that).
  const out: RunApprovalCheckpoint = {
    checkpoint_id: checkpoint.checkpoint_id,
    run_id: checkpoint.run_id,
    recipe_id: checkpoint.recipe_id!,
    gated_step_id: checkpoint.gated_step_id!,
    created_at: checkpoint.created_at,
  };
  if (checkpoint.approved_target !== undefined) {
    out.approved_target = checkpoint.approved_target as RunApprovalCheckpoint['approved_target'];
  }
  return out;
};

const matchesListFilter = (
  entry: AuditEntry,
  query: ValidatedExecutionListQuery,
): boolean => {
  if (query.status && !query.status.includes(entry.commit_status)) return false;
  if (query.automation_rule) {
    const { kind, id } = query.automation_rule;
    const source = entry.execution_source;
    if (kind === 'schedule' && !(source?.channel === 'schedule' && source.schedule_id === id)) return false;
    if (kind === 'event_trigger' && !(source?.channel === 'reactive' && source.trigger_id === id)) return false;
    if (kind === 'auto_run' && !(source?.channel === 'reactive' && source.event_kind === 'auto_run_tick'
      && !source.trigger_id && source.dish_id === id)) return false;
  }
  if (
    query.origin
    && !query.origin.includes(entry.execution_source?.actor ?? 'system')
  ) {
    return false;
  }
  if (
    query.trigger_source !== undefined
    && entry.trigger_source !== query.trigger_source
  ) {
    return false;
  }
  if (
    query.contract_id !== undefined
    && (entry.execution_source === undefined || executionSourceContractId(entry.execution_source) !== query.contract_id)
  ) {
    return false;
  }
  return true;
};

const cursorFromEntry = (entry: AuditEntry): ExecutionListCursor => ({
  last_started_at: entry.started_at,
  last_run_id: entry.run_id,
});

const exportDeps = (deps: ExecutionFeedRpcDeps): AuditExportRpcDeps => ({
  db: deps.db,
  auditLog: deps.auditLog,
  serverInstanceId: deps.serverInstanceId,
});

export const handleExecutionList = async (
  deps: ExecutionFeedRpcDeps,
  raw: ExecutionListQuery,
): Promise<ExecutionListResponse> => {
  const query = validateListQuery(raw);
  const source = makeServerExportSource(exportDeps(deps));
  const kept = query.kept_only ? deps.keptRuns : undefined;
  if (query.kept_only && !kept) throw new RpcError('not_configured', 'Kept runs are unavailable.', 503);
  const wanted = query.limit + 1;
  const matches: AuditEntry[] = [];
  let scanCursor = query.cursor;
  let exhausted = false;
  let guard = 0;

  while (matches.length < wanted && !exhausted) {
    const pageSize = Math.max(Math.min(MAX_LIMIT, wanted * 4), wanted);
    const options = {
      ...(query.since !== undefined ? { since: query.since } : {}),
      ...(query.until !== undefined ? { until: query.until } : {}),
      ...(query.recipe_id !== undefined ? { recipe_id: query.recipe_id } : {}),
      page_size: pageSize,
      ...(scanCursor ? { cursor: scanCursor } : {}),
    };
    const page = kept ? kept.page(options) : await source.fetchEntries(options);
    if (page.length === 0) break;
    for (const entry of page) {
      if (matchesListFilter(entry, query)) {
        matches.push(entry);
        if (matches.length === wanted) break;
      }
    }
    const lastScanned = page[page.length - 1]!;
    scanCursor = cursorFromEntry(lastScanned);
    exhausted = page.length < pageSize;
    guard += 1;
    if (guard > 1000) {
      throw new RpcError('internal', 'execution.list: pagination scan did not converge', 500);
    }
  }

  const pageEntries = matches.slice(0, query.limit);
  const [links, commitPages] = pageEntries.length === 0
    ? [[], []] as const
    : await Promise.all([
        source.fetchLinks(pageEntries.map((entry) => entry.run_id)),
        Promise.all(pageEntries.map((entry) => deps.commitStore.listByRun(entry.run_id))),
      ]);
  const linksByRun = bucketLinksByRun(links);
  const commitsByRun = new Map<string, readonly Commit[]>();
  pageEntries.forEach((entry, index) => {
    commitsByRun.set(entry.run_id, commitPages[index] ?? []);
  });
  // The list is read by a person: the recipe's name, as a search over the same runs answers it, not its code.
  const names = new Map([...new Set(pageEntries.map((entry) => entry.recipe_id))].map((id) => [id, deps.recipeNameOf?.(id) || id]));
  const runs = pageEntries.map((entry) => ({
    ...projectRunFeedRow(
      entry,
      linksByRun.get(entry.run_id) ?? [],
      commitsByRun.get(entry.run_id) ?? [],
    ),
    name: names.get(entry.recipe_id)!,
  }));
  const response: ExecutionListResponse = { runs, ...(deps.keptRuns ? { can_keep_runs: true } : {}) };
  if (query.automation_rule) response.automation_rule = query.automation_rule;
  if (query.contract_id !== undefined) response.contract_id = query.contract_id;
  if (matches.length > query.limit && pageEntries.length > 0) {
    response.next_cursor = cursorFromEntry(pageEntries[pageEntries.length - 1]!);
  }
  return response;
};

export const handleExecutionSearch = async (
  deps: ExecutionFeedRpcDeps, raw: ExecutionSearchRequest,
): Promise<ExecutionSearchResponse> => {
  const args = asObject('execution.search', raw);
  const invalid = (): never => { throw new RpcError('bad_request', 'execution.search: invalid query, limit, or cursor', 400); };
  if (typeof args.query !== 'string' || args.query.length > 2000) return invalid();
  if (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || Number(args.limit) < 1)) return invalid();
  const limit = Math.min(Number(args.limit ?? 20), 50);
  const filters = args.filters === undefined ? undefined : parseRunSearchScope(args.filters);
  if (filters === null) return invalid();
  let cursor: ExecutionSearchCursor | undefined;
  if (args.cursor !== undefined) {
    const c = args.cursor as ExecutionSearchCursor;
    if (!c || !Number.isFinite(c.last_event_at) || Math.abs(c.last_event_at) > 8.64e15
      || typeof c.last_run_id !== 'string' || !c.last_run_id || c.last_run_id.length > 2000) return invalid();
    cursor = { last_event_at: c.last_event_at, last_run_id: c.last_run_id };
  }
  const fold = (value: string): string => value.normalize('NFKC').toLowerCase().replace(/ς/gu, 'σ');
  const terms = fold(args.query).split(/\s+/u).filter(Boolean);
  const names = new Map<string, string>();
  const matches: Array<{ entry: AuditEntry; name: string }> = [];
  let scanned = 0, exhausted = false;
  // Each request does bounded work. Even a page without matches can have an
  // older-history cursor; the client must not call that an exhausted search.
  while (scanned < 500 && matches.length < limit && !exhausted) {
    const size = Math.min(100, 500 - scanned);
    const page = await deps.auditLog.listWindow({ limit: size,
      ...(cursor ? { before: { ts: cursor.last_event_at, id: cursor.last_run_id } } : {}) });
    if (!page.length) { exhausted = true; break; }
    for (let index = 0; index < page.length; index++) {
      const entry = page[index]!;
      const next = { last_event_at: entry.event_at ?? entry.started_at, last_run_id: entry.run_id };
      if (cursor && (next.last_event_at > cursor.last_event_at
        || next.last_event_at === cursor.last_event_at && next.last_run_id === cursor.last_run_id)) {
        throw new RpcError('internal', 'Run history cursor did not advance.', 500);
      }
      cursor = next; scanned++;
      if (!names.has(entry.recipe_id)) names.set(entry.recipe_id, deps.recipeNameOf?.(entry.recipe_id) || entry.recipe_id);
      const name = names.get(entry.recipe_id)!;
      const text = fold(entry.run_id + ' ' + entry.recipe_id + ' ' + name);
      if (terms.every(term => text.includes(term)) && (!filters || runMatchesSearchScope({
        started_at: entry.started_at, status: entry.commit_status, run_yield: feedYield(entry.run_yield), error_category: entry.error_category,
      }, filters))) matches.push({ entry, name });
      if (index === page.length - 1 && page.length < size) exhausted = true;
      if (matches.length === limit) break;
    }
  }
  const runs = await Promise.all(matches.map(async ({ entry, name }) => ({
    ...projectRunFeedRow(entry, [], await deps.commitStore.listByRun(entry.run_id)), name,
  })));
  return { runs, ...(filters ? { applied_filters: filters } : {}), ...(!exhausted && cursor ? { next_cursor: cursor } : {}) };
};

export const handleExecutionGet = async (
  deps: ExecutionFeedRpcDeps,
  raw: ExecutionGetRequest,
  client?: WsClient,
): Promise<ExecutionGetResponse> => {
  const runId = requireRunId('execution.get', raw);
  const entry = await deps.auditLog.get(runId);
  if (!entry) {
    throw new RpcError('not_found', `execution.get: run '${runId}' not found`, 404);
  }
  const source = makeServerExportSource(exportDeps(deps));
  const [linkRows, checkpoints, commits, approvalRecovery] = await Promise.all([
    source.fetchLinks([runId]),
    deps.checkpointStore.listByRun(runId),
    deps.commitStore.listByRun(runId),
    deps.approvalRecovery?.inspect(entry),
  ]);
  const approvalOutcome = approvalOutcomeOf(entry, deps.runDecisions?.forChain(runId) ?? []);
  // Resolve a recorded link only. A record may have other independent runs of the same recipe.
  const workflow_id = client?.client_kind === 'webclient' && client.instance_id
    ? deps.workflowViews?.workflowIdOf?.(runId) : undefined;
  const detail: RunDetail = {
    ...(workflow_id ? { workflow_id } : {}),
    audit: projectAuditSummary(entry),
    ...(deps.keptRuns && client?.client_kind === 'webclient' && canKeepRun(entry)
      ? { kept_at: deps.keptRuns.get(runId) } : {}),
    ...(approvalRecovery ? { approval_recovery: approvalRecovery } : {}),
    ...(entry.recovered_from_run_id ? { recovered_from_run_id: entry.recovered_from_run_id } : {}),
    ...(deps.failedRunTests?.hasRun(runId, entry.recipe_id) ? { failed_run_test_available: true } : {}),
    ...(!commits.length && !checkpoints.length && ownerEntryRefusal(entry, client)
      && prepareRunRetry(entry, deps.retryRecipeOf) ? { prepare_retry_available: true } : {}),
    approvals: {
      // D-182 §8 — the recipe-run approval feed lists recipe checkpoints only.
      // A raw-op door checkpoint is recipe-less + anchorless (it has no
      // recipe-run `AuditEntry`, so `execution.get` 404s for its run_id and it
      // never shares a recipe run's run_id); filter it out defensively so the
      // recipe-shaped projection never sees a recipe-less row.
      checkpoints: checkpoints.filter((c) => c.raw_op === undefined).map(projectCheckpoint),
      ...(entry.ask_id !== undefined ? { ask_id: entry.ask_id } : {}),
      ...(entry.checkpoint_id !== undefined ? { checkpoint_id: entry.checkpoint_id } : {}),
      ...(approvalOutcome !== undefined ? { outcome: approvalOutcome } : {}),
      ...(entry.output_string !== undefined ? { output_string: entry.output_string } : {}),
    },
    errors: entry.errors ?? [],
    links: projectLinks(linkRows),
    gateway: {
      policy_result: policyResultFromCommits(entry, commits),
      per_call_trace: projectGatewayTrace(commits, deps),
      ...lastChangeOf(entry, commits, deps.changeOf),
    },
  };
  // D-410 slice 2 — which records it made or changed, when nobody watched it (§8, §17): what the record's page names
  // it by. Each entry is kept while its record exists, so a record deleted since is no longer listed.
  const madeOrChanged = deps.runLedger?.forRun(runId) ?? [];
  if (madeOrChanged.length > 0) detail.made_or_changed = madeOrChanged;
  // D-410 slice 4b — the record whose event started it, when an AI automation made the record (§17.1): its Why names
  // the record and the automation.
  const start = deps.runLedger?.startOf?.(runId);
  if (start?.made?.run_kind === 'ai_automation') {
    const shown = start.record.kind === 'work' ? deps.workRecordOf?.(start.record.entity, start.record.id) : undefined;
    const title = shown?.title;
    const automation_name = start.made.dish_id !== undefined ? deps.aiAutomationNameOf?.(start.made.dish_id) : undefined;
    detail.started_by = {
      record: start.record, made: start.made,
      ...(title !== undefined && title.trim() !== '' ? { title } : {}),
      ...(automation_name !== undefined ? { automation_name } : {}),
      ...(shown?.deleted === true ? { deleted: true } : {}),
    };
  }
  // D-410 ruling 16, part 5c-3 — the colleague a held run waits for: its page names them and the check, never a peer
  // server's question, which holds the same way.
  if (entry.commit_status === 'awaiting_peer') {
    const waits = deps.personWaits?.waitingFor(runId);
    if (waits !== undefined) detail.waiting_for = personWaitOf(waits);
  }
  // D-341 slice B1 — what the run made without asking, from the pre-approvals' own record: a
  // Records write runs through no commit, so the trace above cannot show it.
  const preapproved = deps.triggerPreapprovals?.runWrites(runId) ?? [];
  if (preapproved.length > 0) {
    detail.preapproved = preapproved.map((write) => {
      // D-402 slice F5 — a caller's (the owner's chats, or an AI app): whose, and whether it ended
      // with the run. A trigger's reads as before.
      const held = deps.triggerPreapprovals!.getCaller?.(write.preapproval_id);
      if (held !== undefined) {
        return {
          preapproval_id: write.preapproval_id, trigger_kind: 'caller', op: write.op, writes: write.uses,
          caller: held.caller, caller_name: preapprovalCallerName(held.caller, deps.aiAppNameOf), recipe_id: held.recipe_id,
          ...(held.run_id !== undefined ? { this_run: true } : {}),
        };
      }
      const row = deps.triggerPreapprovals!.get(write.preapproval_id);
      return {
        preapproval_id: write.preapproval_id,
        trigger_kind: row?.trigger.kind ?? 'unknown',
        op: write.op,
        writes: write.uses,
        // D-410 slice 4b — whether the owner has turned it off since, so its page offers to turn off only one still on.
        ...(row !== undefined ? { ended: row.revoked_at !== undefined } : {}),
      };
    });
  }
  // A held run the owner started from a page, now finished: what `execute`
  // would have answered, with the same receipt line under it.
  const settled = deps.settledRunResults?.get(runId);
  if (settled === undefined) return { run: detail };
  const runFacts = recipeRunFactsFromAuditEntry(entry);
  return {
    run: detail,
    result: runFacts === undefined ? settled : { ...settled, run_facts: runFacts },
  };
};

const GATED_ACTION_STATUS_SET: ReadonlySet<string> = new Set(
  GATED_ACTION_STATUSES,
);

const requireGatedActionStore = (deps: ExecutionFeedRpcDeps): GatedActionStore => {
  if (deps.gatedActionStore === undefined) {
    throw new RpcError(
      'not_configured',
      'operation receipts are not configured on this server',
      503,
    );
  }
  return deps.gatedActionStore;
};

export const handleGatedActionGet = async (
  deps: ExecutionFeedRpcDeps,
  raw: GatedActionGetRequest,
): Promise<GatedActionGetResponse> => {
  const args = asObject('execution.action.get', raw);
  if (typeof args.action_ref !== 'string' || args.action_ref.length === 0) {
    throw new RpcError(
      'bad_request',
      'execution.action.get: action_ref is required',
      400,
    );
  }
  const store = requireGatedActionStore(deps);
  // One snapshot owns both projections. Reading the point row and then a
  // separate list allowed an approval-link transition between them to leave
  // the requested receipt absent from its own selected group.
  const records = await store.list();
  const record = records.find((candidate) => candidate.action_ref === args.action_ref) ?? null;
  if (record === null) {
    throw new RpcError(
      'not_found',
      `execution.action.get: action '${args.action_ref}' not found`,
      404,
    );
  }
  const receipt = projectGatedActionReceipt(record);
  const groupReceipts = records
    .filter((candidate) => candidate.approval_ref === record.approval_ref)
    .map((candidate) => projectGatedActionReceipt(candidate, { includeResult: false }));
  return {
    receipt,
    group: projectGatedActionApprovalGroup(groupReceipts),
  };
};

export const handleGatedActionList = async (
  deps: ExecutionFeedRpcDeps,
  raw: GatedActionListRequest,
): Promise<GatedActionListResponse> => {
  const args = asObject('execution.action.list', raw);
  const since = optionalFiniteNumber(
    'execution.action.list',
    args.since,
    'since',
  );
  const sinceChangeSeq = optionalFiniteNumber(
    'execution.action.list',
    args.since_change_seq,
    'since_change_seq',
  );
  if (sinceChangeSeq !== undefined
    && (!Number.isInteger(sinceChangeSeq) || sinceChangeSeq < 0)) {
    throw new RpcError(
      'bad_request',
      'execution.action.list: since_change_seq must be a non-negative integer',
      400,
    );
  }
  const sinceChangeEpoch = optionalString(
    'execution.action.list',
    args.since_change_epoch,
    'since_change_epoch',
  );
  const before = optionalGatedActionCursor(
    'execution.action.list',
    args.before,
  );
  const limit = clampLimit(args.limit);
  let statuses: GatedActionStatus[] | undefined;
  if (args.status !== undefined) {
    if (!Array.isArray(args.status)) {
      throw new RpcError(
        'bad_request',
        'execution.action.list: status must be an array',
        400,
      );
    }
    statuses = args.status.map((status) => {
      if (typeof status !== 'string' || !GATED_ACTION_STATUS_SET.has(status)) {
        throw new RpcError(
          'bad_request',
          `execution.action.list: unknown status '${String(status)}'`,
          400,
        );
      }
      return status as GatedActionStatus;
    });
  }
  const store = requireGatedActionStore(deps);
  const changeClock = store.changeClock();
  const effectiveSinceChangeSeq = sinceChangeSeq === undefined
    ? undefined
    : sinceChangeEpoch === undefined
      ? undefined
      : sinceChangeEpoch === changeClock.epoch
        ? sinceChangeSeq
        : changeClock.floor;
  const allRecords = await store.list();
  const eligible = allRecords
    .filter((record) => since === undefined || record.updated_at >= since)
    .filter((record) => effectiveSinceChangeSeq === undefined
      || record.change_seq >= effectiveSinceChangeSeq)
    .filter((record) => statuses === undefined || statuses.includes(record.status))
    .filter((record) => before === undefined
      || record.change_seq < before.change_seq
      || (record.change_seq === before.change_seq
        && record.action_ref.localeCompare(before.action_ref) < 0));
  const records = eligible.slice(0, limit);
  // Lists are summaries. A retained result may be as large as 1 MiB and belongs
  // on the one-receipt get path, never multiplied across a 200-row page.
  const receipts = records.map((record) =>
    projectGatedActionReceipt(record, { includeResult: false }),
  );
  const selectedApprovalRefs = new Set(
    receipts.map((receipt) => receipt.approval_ref),
  );
  const grouped = new Map<string, typeof receipts>();
  for (const record of allRecords) {
    if (!selectedApprovalRefs.has(record.approval_ref)) continue;
    const receipt = projectGatedActionReceipt(record, { includeResult: false });
    const group = grouped.get(receipt.approval_ref);
    if (group === undefined) grouped.set(receipt.approval_ref, [receipt]);
    else group.push(receipt);
  }
  const nextCursor = eligible.length > limit
    ? records.at(-1)
    : undefined;
  return {
    change_epoch: changeClock.epoch,
    change_floor: changeClock.floor,
    receipts,
    groups: [...grouped.values()].map(projectGatedActionApprovalGroup),
    ...(nextCursor !== undefined
      ? {
          next_cursor: {
            change_seq: nextCursor.change_seq,
            action_ref: nextCursor.action_ref,
          },
        }
      : {}),
  };
};

type ExecutionFeedMethods =
  | 'execution.list'
  | 'execution.search'
  | 'execution.get'
  | 'execution.decisions.get'
  | 'execution.done.list'
  | 'execution.workflows.stalled'
  | 'execution.workflows.close'
  | 'execution.workflows.replay'
  | 'execution.workflows.get'
  | 'execution.workflows.list'
  | 'execution.keep'
  | 'execution.approval.request_again'
  | 'execution.retry.prepare'
  | 'execution.action.get'
  | 'execution.action.list';

export const makeExecutionFeedHandlers = (
  input: ExecutionFeedRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, ExecutionFeedMethods, WsClient> | undefined => {
  if (!input) return undefined;
  const keptRuns = input.keptRuns ?? createKeptRuns(input.db);
  const deps = { ...input, keptRuns };
  return {
    methods: [
      'execution.list',
      'execution.search',
      'execution.get',
      'execution.decisions.get',
      'execution.done.list',
      'execution.workflows.stalled',
      'execution.workflows.close',
      'execution.workflows.replay',
      'execution.workflows.get',
      'execution.workflows.list',
      'execution.keep',
      'execution.approval.request_again',
      'execution.retry.prepare',
      'execution.action.get',
      'execution.action.list',
    ],
    handlers: {
      'execution.search': async (args, client) => {
        requireRegisteredClient(client);
        return handleExecutionSearch(deps, args);
      },
      'execution.list': async (args, client) => {
        requireRegisteredClient(client);
        return handleExecutionList(deps, args as ExecutionListQuery);
      },
      'execution.get': async (args, client) => {
        requireRegisteredClient(client);
        return handleExecutionGet(deps, args as ExecutionGetRequest, client);
      },
      // D-410 ruling 22, step 3a — a chain's decisions, oldest first: a run's, or a held call's by its hold id.
      'execution.decisions.get': async (args, client) => {
        requireRegisteredClient(client);
        const run_id = requireRunId('execution.decisions.get', args);
        return { decisions: deps.runDecisions?.forChain(run_id) ?? [] };
      },
      // D-410 ruling 22, step 3c — Automation's Done: the chains that finished in the seven days before `before`.
      'execution.done.list': async (args, client) => {
        requireRegisteredClient(client);
        const asked = (args as { before?: unknown } | undefined)?.before;
        if (asked !== undefined && (typeof asked !== 'number' || !Number.isFinite(asked))) {
          throw new RpcError('bad_request', 'execution.done.list: before must be a time.', 400);
        }
        const before = asked ?? (deps.now ?? Date.now)();
        if (deps.runDecisions === undefined) {
          return { chains: [], from: before - DONE_PAGE_SPAN_MS, before, total: 0, older: false };
        }
        // D-410 ruling 23, step 23e — each chain with the workflow it is a knot of, so Done shows one entry per workflow.
        const views = deps.workflowViews;
        return listDoneChains({ runDecisions: deps.runDecisions, ...(deps.auditLog !== undefined ? { auditLog: deps.auditLog } : {}),
          ...(views?.chainWorkflows !== undefined ? { workflowsOf: (ids: readonly string[]) => views.chainWorkflows(ids) } : {}) },
          { before });
      },
      // D-410 ruling 23, step 23c — Needs you's stalled workflows, due now, with the owner's quiet period.
      'execution.workflows.stalled': async (_args, client) => {
        requireRegisteredClient(client);
        const states = deps.workflowStates;
        if (states === undefined) return { workflows: [], quiet_after_hours: WORKFLOW_QUIET_DEFAULT_HOURS };
        return { workflows: states.stalled(), quiet_after_hours: states.quietAfterMs() / 3_600_000 };
      },
      // D-410 ruling 23, step 23c — the owner's Close of a stalled workflow.
      'execution.workflows.close': async (args, client) => {
        requireRegisteredClient(client);
        const workflow_id = (args as { workflow_id?: unknown } | undefined)?.workflow_id;
        if (typeof workflow_id !== 'string' || workflow_id.length === 0) {
          throw new RpcError('bad_request', 'execution.workflows.close: workflow_id is required.', 400);
        }
        const result = deps.workflowStates?.close(workflow_id) ?? { refused: 'not_found' as const };
        if ('closed' in result) return { workflow: result.closed };
        if (result.refused === 'not_found') throw new RpcError('not_found', 'This workflow is gone.', 404);
        throw new RpcError('conflict', 'This workflow is no longer stalled: something in it moved since.', 409);
      },
      // D-410 ruling 23, step 23e — a workflow's own page; null for one not kept.
      'execution.workflows.get': async (args, client) => {
        requireRegisteredClient(client);
        const workflow_id = (args as { workflow_id?: unknown } | undefined)?.workflow_id;
        if (typeof workflow_id !== 'string' || workflow_id.length === 0) {
          throw new RpcError('bad_request', 'execution.workflows.get: workflow_id is required.', 400);
        }
        return { workflow: deps.workflowViews !== undefined ? await deps.workflowViews.get(workflow_id) : null };
      },
      // D-410 ruling 23, step 23e — the records' workflows not ended, for the overview.
      'execution.workflows.list': async (_args, client) => {
        requireRegisteredClient(client);
        return { workflows: deps.workflowViews !== undefined ? await deps.workflowViews.list() : [] };
      },
      // D-410 ruling 23, step 23d — replay a branch from what it was given ("Use this version").
      'execution.workflows.replay': async (args, client) => {
        requireRegisteredClient(client);
        const { workflow_id, branch_id } = (args ?? {}) as { workflow_id?: unknown; branch_id?: unknown };
        if (typeof workflow_id !== 'string' || workflow_id === '' || typeof branch_id !== 'string' || branch_id === '') {
          throw new RpcError('bad_request', 'execution.workflows.replay: workflow_id and branch_id are required.', 400);
        }
        if (deps.replayWorkflowBranch === undefined) throw new RpcError('not_configured', 'Replaying is unavailable here.', 503);
        const result = await deps.replayWorkflowBranch({ workflow_id, branch_id });
        if ('run_id' in result) return { run_id: result.run_id };
        switch (result.refused) {
          case 'not_found': throw new RpcError('not_found', 'This workflow or its branch is gone.', 404);
          case 'no_record': throw new RpcError('conflict', 'Only a workflow that follows a record can be replayed.', 409);
          case 'nothing_kept': throw new RpcError('conflict', 'Nothing this branch was given is kept, so it cannot be replayed.', 409);
          case 'record_gone': throw new RpcError('conflict', 'What this workflow follows is gone, so it cannot be replayed.', 409);
        }
      },
      'execution.keep': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Open Logs in your paired webclient to keep a run.', 403);
        const run_id = requireRunId('execution.keep', args);
        if (typeof args.keep !== 'boolean') throw new RpcError('bad_request', 'Choose whether to keep this run.', 400);
        return { run_id, kept_at: keptRuns.change(run_id, args.keep) };
      },
      'execution.approval.request_again': async (args, client) => {
        requireRegisteredClient(client);
        const runId = requireRunId('execution.approval.request_again', args);
        if (!deps.approvalRecovery) throw new RpcError('not_configured', 'Approval recovery is unavailable on this server.', 503);
        const original = await deps.auditLog.get(runId);
        if (!original) throw new RpcError('not_found', 'The original run is no longer available.', 404);
        return deps.approvalRecovery.request(original);
      },
      'execution.retry.prepare': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Open Logs in your paired webclient to prepare a retry.', 403);
        const runId = requireRunId('execution.retry.prepare', args);
        const entry = await deps.auditLog.get(runId);
        if (!entry) throw new RpcError('not_found', 'The original run is no longer available.', 404);
        if (!ownerEntryRefusal(entry, client)) throw new RpcError('run_retry_unavailable', 'This run is unavailable for a prepared retry.', 409);
        const [checkpoints, commits] = await Promise.all([deps.checkpointStore.listByRun(runId), deps.commitStore.listByRun(runId)]);
        const prepared = !checkpoints.length && !commits.length && prepareRunRetry(entry, deps.retryRecipeOf);
        if (!prepared) throw new RpcError('run_retry_unavailable', 'The previous inputs could not be used. Open the installed recipe to review its current settings.', 409);
        return prepared;
      },
      'execution.action.get': async (args, client) => {
        requireRegisteredClient(client);
        return handleGatedActionGet(deps, args as GatedActionGetRequest);
      },
      'execution.action.list': async (args, client) => {
        requireRegisteredClient(client);
        return handleGatedActionList(deps, args as GatedActionListRequest);
      },
    },
  };
};
