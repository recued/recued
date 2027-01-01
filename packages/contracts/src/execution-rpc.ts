/** D-174 Runs/Audit pair-RPC contracts.
 *
 *  `execution.list` + `execution.get` are local-UI / paired-client reads
 *  over the audit log. These shapes deliberately project the audit row:
 *  no `config_snapshot`, no checkpoint `step_state`, no arg overrides, and
 *  no raw `ExecutionSource` token ids cross the wire.
 */

import type {
  Actor,
  ActorLabel,
  Channel,
  CommitKind,
  CommitStatus,
  RunAnchorStatus,
  RunDegradation,
} from './commits.js';
import type { HeavyOpErrorCategory } from './execution-control.js';
import { isOpTermRefusal, type OpTermRefusal } from './op-term-checks.js';
import type { CliFailureReason } from './cli-failure.js';
import type { RunUntestedTool } from './cli-tool-version.js';
import type { PreflightApprovedTarget } from './checkpoint.js';
import type { RecipeError } from './errors.js';
import type { RunMode } from './memory.js';
import type { ProvenanceAttribution } from './provenance-attribution.js';
import type { TokenUsageReport } from './token-usage-report.js';
import type { ServerExecuteResponse } from './rpc/server-registry.js';
import type { RunSearchScope } from './run-search-filters.js';

/** Run-level policy outcome. `blocked` is forward-compatible for the
 *  Tier-2 per-call commit-log read; Tier-1 never emits it because the
 *  D-153 commit-query substrate is not readable by run yet. */
export type PolicyResult =
  | 'allowed'
  | 'approval-requested'
  | 'denied'
  | 'released-after-approval'
  | 'blocked';

/** Cursor fields mirror the audit-export storage cursor: newest-first
 *  ordering by `started_at` DESC with `run_id` as the deterministic
 *  tiebreaker. */
export interface ExecutionListCursor {
  last_started_at: number;
  last_run_id: string;
}

/** Redaction-safe origin projection. The raw `ExecutionSource` can carry
 *  token ids / webhook secret ids / user ids; Runs only needs the
 *  channel x actor lane and the derived attribution descriptor. */
export interface RunOrigin {
  actor: Actor;
  label: ActorLabel;
  channel?: Channel;
  attribution?: ProvenanceAttribution;
}

export interface RunProvenanceLink {
  entity_id: string;
  kind: string;
  ts: number;
}

export interface RunFeedRow {
  run_id: string;
  recipe_id: string;
  /** Display name is best-effort in Tier-1; falls back to recipe_id. */
  name: string;
  started_at: number;
  finished_at: number;
  duration_ms: number;
  origin: RunOrigin;
  status: RunAnchorStatus;
  policy_result: PolicyResult;
  links: RunProvenanceLink[];
  /** Existing recorded item counts for history review. Absent on older rows;
   * never infer zero work or full success from an omitted tally. */
  run_yield?: RunYield;
  /** D-181 §12 — display category for a failed / killed long-op run
   *  (`killed` / `cancelled_before_dispatch` / `timeout` / `stalled`),
   *  so the feed reads *why* a run ended without opening the detail.
   *  Absent on ordinary failures + non-terminal rows. */
  error_category?: HeavyOpErrorCategory;
  /** D-182 — the reason a `kind: 'cli'` step failed (`not_found` /
   *  `nonzero_exit` / `timeout` / …), derived from the run's first
   *  `cli_failure`-bearing error, so the feed reads "tool not found" without
   *  opening the detail. Set ONLY when the run has no long-op `error_category` —
   *  a kill/stall/timeout WINS the single feed chip (a cli error from a SIGKILLed
   *  subprocess is its consequence, not an independent tool fault). The full
   *  stderr/exit detail always lives on the detail summary's
   *  `errors[].details.cli_failure`. */
  cli_failure_reason?: CliFailureReason;
}

/** Identify the rule from the host's execution source. Several rules may start the same recipe. */
export interface ExecutionRuleFilter { kind: 'schedule' | 'event_trigger' | 'auto_run'; id: string }

export interface ExecutionListQuery {
  automation_rule?: ExecutionRuleFilter;
  status?: ReadonlyArray<RunAnchorStatus>;
  /** Actor-lane filter, sanitized by the server via the timeline filter. */
  origin?: ReadonlyArray<Actor>;
  recipe_id?: string;
  /** Only the runs made under this contract: what one app, one form or one person with access started. */
  contract_id?: string;
  trigger_source?: string;
  kept_only?: boolean;
  since?: number;
  until?: number;
  limit?: number;
  cursor?: ExecutionListCursor;
}

export interface ExecutionListResponse {
  /** Returned only when the server applied the filter. Older servers may ignore it. */
  automation_rule?: ExecutionRuleFilter;
  /** The same for `contract_id`. */
  contract_id?: string;
  runs: RunFeedRow[];
  next_cursor?: ExecutionListCursor;
  can_keep_runs?: true;
}

/** Bounded reads over the complete audit history, not a recent-run window.
 * The cursor follows the audit store's event/started-time order. */
export interface ExecutionSearchCursor { last_event_at: number; last_run_id: string }
export interface ExecutionSearchRequest { query: string; limit?: number; cursor?: ExecutionSearchCursor; filters?: RunSearchScope }
export interface ExecutionSearchResponse {
  runs: RunFeedRow[]; next_cursor?: ExecutionSearchCursor;
  /** Required when filters were requested, so older servers cannot silently widen a search. */
  applied_filters?: RunSearchScope;
}

export interface ExecutionGetRequest {
  run_id: string;
}

/** D-237 P2 — what a run PRODUCED, as opposed to whether it threw.
 *
 *  ⛔ WHY THIS EXISTS. `status` ranges over `RunAnchorStatus` and means "no
 *  exception was thrown"; `output_string` is length-capped free text. Nothing
 *  else on the run anchor measured output, so **a run that processed 400 items
 *  and a run that processed none were structurally identical in the audit
 *  trail** — which is the substrate-level reason this project has repeatedly
 *  shipped, and only ever caught by a live drive, the same failure: a `foreach`
 *  whose per-item writes were all rejected reporting `success`, a records import
 *  that wrote nothing audited `success`, a cursor stall reprocessing nothing
 *  while reporting `success`. None was findable from the trail, because the
 *  trail had no field in which the difference could appear.
 *  Measured at §10.9 of internal design notes.
 *
 *  🔑 IT COSTS NO NEW WRITES, AND THAT IS THE DESIGN CONSTRAINT, NOT A BONUS.
 *  Every number here is derived from the `StepLog`s the engine ALREADY returns
 *  on `ExecutionResult` and is stamped onto the run-anchor row that is ALREADY
 *  written once per run. No new row, no new table, no extra store read, and
 *  nothing added to the per-item path — the audit log grows by four small
 *  integers per run, not by write frequency.
 *
 *  ⛔ AND IT LETS THE COMMIT LOG SHRINK. Per-call commits already cost one row
 *  per boundary-crossing call (a 400-item `foreach` writes ~400 today, with or
 *  without this). What the anchor lacked was a durable summary of them, so
 *  pruning a run's commits destroyed the only evidence of what it did. With the
 *  yield folded onto the anchor, that evidence survives their eviction — this
 *  field is a precondition for pruning commits harder, not a reason the log
 *  grows.
 *
 *  ⚠ EMITTED EVEN WHEN EVERY COUNT IS ZERO, deliberately breaking the audit
 *  substrate's omit-when-falsy convention. A zero yield is the whole signal;
 *  omitting it would restore exactly the ambiguity this field exists to remove.
 *  Absent therefore means "row written before D-237", never "produced nothing". */
export interface RunYield {
  /** Steps that executed — `skipped === false`. */
  steps_run: number;
  /** Steps a condition skipped. 🔑 The field that separates "correctly had
   *  nothing to do" from "ran and produced nothing", which is the distinction
   *  the whole field exists for. */
  steps_skipped: number;
  /** `foreach` iterations attempted, summed across every step. `0` on a run
   *  with no `foreach` step — not every run has items. */
  items_total: number;
  /** Iterations whose inner step reported an error. ⛔ `items_failed ===
   *  items_total > 0` is the all-refused run that reports `success: true`,
   *  because a `foreach` is continue-on-error by design. */
  items_failed: number;
  /** Mail refusals counted in items_failed that came from a Contacts pause. */
  items_mail_paused?: number;
  /** D-410 slice 1c — items counted in items_failed that were refused because the call contradicted its record
   *  (`REFUSED_BY_RECORD`): "2 of 40 refused: the payee is not the bill's". Apart from the other failures, as the
   *  Contacts pause's are, since a `foreach` goes on past them and a run whose every item was refused still reports
   *  success (§8). */
  items_refused?: number;
  /** D-410 slice 1c — each refused item's refusal, in the order they came, at most `RUN_REFUSALS_MAX`: its cause and
   *  the record it is about, for the run's page to link to (§17.1). */
  refusals?: readonly RunRefusal[];
  /** D-276 — WHICH steps skipped, not just how many.
   *
   *  🔑 `steps_skipped` above is a COUNT, and a count cannot answer the
   *  question a gate poses. Every branching recipe skips steps on every
   *  run by design (the `thread` arm or the `single_body` arm, never
   *  both), so the aggregate is noise with one real signal buried in it.
   *  With the ids, the skip rate of ONE step across runs is a query, and
   *  a gate that never fires — or always fires — becomes visible without
   *  recipes declaring anything or the substrate guessing which step is
   *  a gate.
   *
   *  ⛔⛔ ABSENT IS NOT EMPTY. A row written before D-276 has no field at
   *  all, which is "we did not record this", NOT "nothing skipped".
   *  Counting those rows in a denominator makes a gate that never fires
   *  look like one that sometimes does — the exact reading the field
   *  exists to prevent. Every consumer must filter on presence first;
   *  `gate-rates.ts` does it in SQL and `[]` is a real, different answer
   *  meaning "recorded, and nothing skipped".
   *
   *  ⚠ EMITTED EVEN WHEN EMPTY, for the same reason its three siblings
   *  are emitted at zero. An omitted-when-empty field cannot distinguish
   *  "recorded, nothing skipped" from "never recorded", which would put
   *  the ambiguity back into the one field added to remove it. `[]` is
   *  therefore a real answer and `undefined` means only "row written
   *  before D-276". The cost of the honest form is 24 bytes a row. */
  skipped_step_ids?: readonly string[];
  /** The step whose `stop_when` ended the run early, as a success — the steps
   *  after it did not run and are in neither count above. This is what tells
   *  "stopped: nothing to do" from a run whose later steps were each skipped.
   *
   *  ⛔ ABSENT IS NOT "DID NOT STOP", for the reason on `skipped_step_ids`:
   *  `null` is recorded-and-ran-to-the-end, `undefined` is a row written before
   *  this field existed. Emitted as `null` on every run for that reason. */
  stopped_at?: string | null;
}

/** D-237 P2 — derive the run yield from the per-step logs.
 *
 *  Pure, and structurally typed rather than importing the engine's `StepLog`,
 *  which would invert this package's dependency direction. */
/** D-410 slice 1c — one refused item in a run: the step, the item's index, and its refusal (`OpTermRefusal`). */
export interface RunRefusal {
  readonly step_id: string;
  readonly index: number;
  readonly refusal: OpTermRefusal;
}

/** The most refusals a run keeps one by one; past it, only the count grows. */
export const RUN_REFUSALS_MAX = 50;

export const deriveRunYield = (
  steps: ReadonlyArray<{
    id?: string;
    skipped?: boolean;
    stopped?: boolean;
    foreach?: {
      items: number; failed: number; mail_paused?: number; refused?: number;
      refusals?: ReadonlyArray<{ readonly index: number; readonly refusal: unknown }>;
    };
  }>,
): RunYield => {
  let steps_run = 0;
  let steps_skipped = 0;
  let items_total = 0;
  let items_failed = 0;
  let items_mail_paused = 0;
  let items_refused = 0;
  const refusals: RunRefusal[] = [];
  const skipped_step_ids: string[] = [];
  let stopped_at: string | null = null;
  for (const s of steps) {
    if (s.stopped === true && typeof s.id === 'string' && s.id !== '') stopped_at = s.id;
    if (s.skipped === true) {
      steps_skipped += 1;
      // ⚠ An id-less step still counts in `steps_skipped` but cannot be
      // named. Dropping it from the id list rather than inventing a
      // placeholder keeps the list joinable; the two therefore need not
      // agree in length, and no consumer may assume they do.
      if (typeof s.id === 'string' && s.id !== '') skipped_step_ids.push(s.id);
    } else steps_run += 1;
    // ⚠ Malformed tallies are SKIPPED, never coerced — a `NaN` total renders a
    // confident, meaningless yield, which is worse than an absent one. Same
    // policy the agent-projection tally already applies.
    const f = s.foreach;
    if (f !== undefined && Number.isFinite(f.items) && Number.isFinite(f.failed)) {
      items_total += f.items;
      items_failed += f.failed;
      if (f.mail_paused !== undefined && Number.isSafeInteger(f.mail_paused) && f.mail_paused > 0
        && f.mail_paused <= f.failed) items_mail_paused += f.mail_paused;
      if (f.refused !== undefined && Number.isSafeInteger(f.refused) && f.refused > 0 && f.refused <= f.failed) {
        items_refused += f.refused;
        for (const one of f.refusals ?? []) {
          if (refusals.length >= RUN_REFUSALS_MAX) break;
          if (typeof s.id === 'string' && s.id !== '' && Number.isSafeInteger(one.index) && isOpTermRefusal(one.refusal)) {
            refusals.push({ step_id: s.id, index: one.index, refusal: one.refusal });
          }
        }
      }
    }
  }
  return { steps_run, steps_skipped, items_total, items_failed,
    ...(items_mail_paused > 0 ? { items_mail_paused } : {}),
    ...(items_refused > 0 ? { items_refused, ...(refusals.length > 0 ? { refusals } : {}) } : {}),
    skipped_step_ids, stopped_at };
};

/** True iff the yield PROVES the run produced nothing — every `foreach` item it
 *  attempted was refused. D-237 P2 named this case in {@link RunYield}'s own
 *  doc and shipped the owner-facing notice for it; this is the predicate that
 *  lets a NON-display reader act on it, so "the run finished" and "the run did
 *  something" stop being the same question.
 *
 *  🔑 IT DOES NOT MEAN "FAILED", AND MUST NOT BE USED TO REWRITE
 *  `commit_status`. A `foreach` is continue-on-error by design, so the anchor
 *  is right that the run completed; what is false is the INFERENCE that a
 *  completed run yielded anything. Readers that care about the outcome ask
 *  this; readers that care about the lifecycle keep reading the status.
 *
 *  ⛔ ABSENT IS NOT ZERO. `undefined` means the row predates D-237, never
 *  "produced nothing" — such a row returns `false` and keeps its historical
 *  reading. Getting this backwards would silently reclassify every pre-D-237
 *  run in the store as a non-event.
 *
 *  ⛔ A MALFORMED TALLY IS NOT A REFUSAL. Non-finite counts, or `items_failed`
 *  above `items_total`, return `false` rather than a confident wrong answer —
 *  the same policy {@link deriveRunYield} applies when it skips a `NaN` tally.
 *
 *  ⚠ Takes `unknown` on purpose: the reactive transforms receive audit rows as
 *  untyped data, and a cast at the call site would be a lie the compiler could
 *  not catch. */
export const runYieldIsTotalRefusal = (runYield: unknown): boolean => {
  if (runYield === null || typeof runYield !== 'object' || Array.isArray(runYield)) return false;
  const { items_total: total, items_failed: failed } =
    runYield as { items_total?: unknown; items_failed?: unknown };
  if (typeof total !== 'number' || typeof failed !== 'number') return false;
  if (!Number.isFinite(total) || !Number.isFinite(failed)) return false;
  if (total <= 0 || failed <= 0 || failed > total) return false;
  return failed === total;
};

/** D-348 §8.7 (ruled 2026-12-20) — how many files a run's file-saving loops left unsaved: the failed items of each
 *  `foreach` over a file save (`FILE_SAVING_KERNEL_OPS`), as the step runner counts them. An automation whose run
 *  completed with some tells the owner once for that run (`automation-failure-reporter.ts`); one whose every item
 *  failed is a total refusal instead ({@link runYieldIsTotalRefusal}).
 *
 *  ⛔ A malformed tally counts nothing, as in {@link deriveRunYield}: `files_unsaved` is part of `failed`. */
export const runFilesUnsaved = (
  steps: ReadonlyArray<{ foreach?: { items: number; failed: number; files_unsaved?: number } }>,
): number => {
  let unsaved = 0;
  for (const { foreach: f } of steps) {
    if (f === undefined || !Number.isFinite(f.items) || !Number.isFinite(f.failed)) continue;
    const n = f.files_unsaved;
    if (n !== undefined && Number.isSafeInteger(n) && n > 0 && n <= f.failed) unsaved += n;
  }
  return unsaved;
};

export interface RunAuditSummary {
  run_id: string;
  recipe_id: string;
  recipe_hash: string;
  started_at: number;
  finished_at: number;
  duration_ms: number;
  status: RunAnchorStatus;
  origin: RunOrigin;
  trigger_source: string | null;
  instance_id: string | null;
  errors: RecipeError[];
  /** D-181 §12 — display category for a failed / killed long-op run. Same
   *  field as `RunFeedRow.error_category`, carried onto the run detail. */
  error_category?: HeavyOpErrorCategory;
  degraded?: RunDegradation[];
  output_string?: string;
  run_mode?: RunMode;
  process_id?: string;
  recipe_insight_id?: number;
  channel_session_id?: string;
  cognition_session_id?: string;
  correlation_id?: string;
  checkpoint_id?: string;
  ask_id?: string;
  /** D-237 P2 — what the run produced. Absent on rows written before D-237;
   *  present-and-all-zero is a real answer, not a missing one. */
  run_yield?: RunYield;
  /** D-250 § D — what the run SPENT. ⚠ Unlike `run_yield` directly above, ABSENT
   *  IS THE COMMON CASE and it means "no provider call" (or a row predating the
   *  field) — never zero. See `AuditEntry.total_usage` for why the two fields
   *  take opposite emit rules. */
  total_usage?: TokenUsageReport;
  /** D-321 — programs this run started under Warn although their version was
   *  not one the pack was tested with. Absent when there were none. */
  untested_tools?: RunUntestedTool[];
}

export interface RunApprovalCheckpoint {
  checkpoint_id: string;
  run_id: string;
  recipe_id: string;
  gated_step_id: string;
  created_at: number;
  approved_target?: PreflightApprovedTarget;
}

export type RunApprovalOutcome =
  | 'allow'
  | 'deny'
  | 'edit'
  | 'dismiss'
  | 'dismiss_unseen';

export interface RunApprovalSummary {
  checkpoints: RunApprovalCheckpoint[];
  ask_id?: string;
  checkpoint_id?: string;
  outcome?: RunApprovalOutcome;
  output_string?: string;
}

export type RunGatewayCallDecision = 'allowed' | 'blocked';

/** The row and field names confirmed by a reviewed Records update. */
export interface RunRecordsUpdate {
  owner: import('./records.js').RecordsPackRef;
  entity: string;
  id: string;
  incarnation: string;
  changed_fields: string[];
}

export interface RunGatewayCallTraceEntry {
  commit_id: string;
  kind: CommitKind;
  ingredient: string;
  tool: string;
  /** Which of its app's actions it was ("invoice.void"). Recorded since 2026-12-29. */
  operation?: string;
  /** What it does, in words ("Void invoice · QuickBooks Accounting", "Send an email"). Absent where nothing names it. */
  does?: string;
  decision: RunGatewayCallDecision;
  verdict: CommitStatus;
  dispatched_at: number;
  completed_at?: number;
  duration_ms?: number;
  cached?: true;
  local_receipt?: import('./resource-review.js').LocalMutationReceiptSummary;
  /** Projected from the same transaction's receipt for this call. */
  records_update?: RunRecordsUpdate;
  /** D-341 slice B1 — the trigger pre-approval this write ran under without asking, by its id
   *  (`collection.contract.listTriggerPreapprovals`). Absent on every other call. */
  trigger_preapproval?: { id: string };
}

export interface RunGatewaySummary {
  policy_result: PolicyResult;
  per_call_trace: RunGatewayCallTraceEntry[];
  /** The last change on record of a run that was stopped or ran out of time, by its name ("Send an email"), and what became
   *  of it: neither calls it back. One that is still open goes before a later one. Absent for any other run, and when it
   *  has none (a local program's leaves no commit). */
  last_change?: { does: string; status: CommitStatus };
}

/** D-341 slice B1 — what a run made without asking under its trigger's standing pre-approval:
 *  one entry per pre-approval and op, in the order they were first made. */
export interface RunPreapprovedWrite {
  preapproval_id: string;
  /** The kind of trigger it names (`webhook`, `schedule`, `event_trigger` today). */
  trigger_kind: string;
  /** The op, as the gate names it (a catalog op's qualified id, else the ingredient's slug). */
  op: string;
  /** How many of its writes this run made. */
  writes: number;
  /** D-402 slice F5 — a caller's pre-approval (the owner's chats, or an AI app), not a trigger's
   *  (`trigger_kind: 'caller'`): who holds it and by what name, the recipe, and whether it was this
   *  run's own "Yes, this time" (it ended with the run) or an "Always" (it stands until it is
   *  ended). Absent for a trigger's, and from a server older than these. */
  caller?: import('./trigger-preapproval.js').PreapprovalCaller;
  caller_name?: string;
  recipe_id?: string;
  this_run?: boolean;
  /** D-410 slice 4b — a trigger's: whether the owner has turned it off since. The run's page turns off only one still
   *  on: turning off is by its id, so one ended and since replaced would be reported off while its successor is on.
   *  Absent from an older server, and when its row is gone: the page then points to Contracts instead. */
  ended?: boolean;
}

export interface RunDetail {
  audit: RunAuditSummary;
  /** The recorded workflow of this run. Only present while its link is kept. */
  workflow_id?: string;
  /** Null for a keepable run with no keep. Absent when the control is unavailable. */
  kept_at?: number | null;
  /** D-410 slice 2 — which records the run made or changed, when nobody watched it (spec §8, §17). Absent when it
   *  touched none, or someone watched it. */
  made_or_changed?: import('./run-record-ledger.js').RunLedgerEntry[];
  /** D-410 slice 4b — the record whose event started the run, when an AI automation made it (§17.1). Absent for any
   *  other run, once the record is deleted, and from a server older than the field. */
  started_by?: import('./run-record-ledger.js').RunStartedBy;
  approval_recovery?: RunApprovalRecovery;
  recovered_from_run_id?: string;
  failed_run_test_available?: true;
  /** The paired owner can prepare ordinary input fields for a fresh run. */
  prepare_retry_available?: true;
  approvals: RunApprovalSummary;
  errors: RecipeError[];
  links: RunProvenanceLink[];
  gateway: RunGatewaySummary;
  /** D-341 slice B1 — what ran without asking, under a trigger's pre-approval. Absent when nothing
   *  did, and from a server older than the field. */
  preapproved?: RunPreapprovedWrite[];
  /** D-410 ruling 16, part 5c-3 — the colleague a held run waits for: its check, whom it asked, and until when. Absent
   *  for any other run (a peer server's question among them), and from a server older than the field. */
  waiting_for?: import('./owner-checks.js').OwnerCheckPersonWait;
}

export type RunApprovalRecovery =
  | { state: 'available'; step_id: string; expires_at?: number }
  | { state: 'requested'; run_id: string; ask_id?: string };

export interface ExecutionPrepareRetryResponse {
  recipe_id: string;
  recipe_hash: string;
  dish_id?: string;
  config: Record<string, string | number | boolean>;
}

export interface ExecutionGetResponse {
  run: RunDetail;
  /** A run the owner started from a page that stopped at an approval, and has
   *  since finished: what `execute` would have answered had it not been held.
   *  The page that got "held" reads it here to show the recipe's own result.
   *
   *  ⚠ Kept in the server's memory for a while after the run settles — absent
   *  once that lapses, after a restart, for a denied run (its record says why),
   *  for any run that never paused, and from a server older than the field. */
  result?: ServerExecuteResponse;
}

export interface ExecutionKeepRequest extends ExecutionGetRequest {
  keep: boolean;
}

export interface ExecutionKeepResponse extends ExecutionGetRequest {
  kept_at: number | null;
}
