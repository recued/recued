/** Recued server types — minimal surface post-trim.
 *
 *  The server is an execution plane only: it runs recipes handed to it
 *  by the paired extension (control plane) or by local MCP clients.
 *  The sync-relay types (vault/installed/instances/schedules/commands/
 *  executions) that used to live here are gone — that responsibility
 *  moved to the cloud Worker.
 */

import type {
  Condition,
  ContainerPickDetail,
  CreatePlanDetail,
  ForeachCheckpointProgress,
  PiiLedgerStoreSnapshot,
  PreflightApprovedTarget,
  RunControlTermination,
  RunDegradation,
  RunNeed,
  RecipeInvocation,
  ResolvedOutputSection,
} from '@recued/contracts';
import type { ExchangeAcknowledgement } from '@recued/engine';

/** A realm identifier — a bearer token the client presents on every
 *  authenticated request. After pairing, the server issues one realm
 *  token (the pairing manager's persistent token) and the extension
 *  sends it on every POST /execute. */
export type RealmId = string;

/** Wire envelope the dispatcher + HTTP serializer use. Discriminated
 *  result with either a successful body or an error. The HTTP layer
 *  maps `status` to the response code; the WS dispatcher converts
 *  thrown `RpcError`s from handlers into this shape.
 *
 *  Note: handlers themselves no longer return `HandlerResult`
 *  directly — they return the bare response type and throw
 *  `RpcError` on failure. The envelope lives here so the transport
 *  layer has a single place to serialize both sides. */
export type HandlerResult<T> =
  | { ok: true; status: number; body: T }
  | {
      ok: false;
      status: number;
      error: {
        code: string;
        message: string;
        /** Structured per-code metadata. Mirrors `RpcError.details`;
         *  carried verbatim to the wire so the client can switch on
         *  typed fields instead of parsing `message`. Codex W3.FU P2
         *  fold landed this slot. */
        details?: Readonly<Record<string, unknown>>;
      };
    };

// ────────────────────────────────────────────────────────────────
// Recipe execution (POST /execute)
// ────────────────────────────────────────────────────────────────

/** POST /execute request body. Either recipe_id (lookup) or recipe (inline). */
export interface ExecuteRequest {
  /** Lookup installed/bundled recipe by id. */
  recipe_id?: string;
  /** Inline recipe definition — takes priority over recipe_id. */
  recipe?: unknown;
  expected_recipe_hash?: string;
  /** Vault overrides for this execution (plaintext key-value). Merged on
   *  top of server vault (populated via pair-sync from extension). */
  vault?: Record<string, unknown>;
  /** Config overrides (recipe variables). */
  config?: Record<string, unknown>;
  /** D-222 — host control-plane identity for a submit originating in one
   *  resolved output filter. Never projected into recipe namespaces. */
  invocation?: RecipeInvocation;
  /** D-179 P1 — standing dish to run as. The dish's `config_overlay`
   *  merges OVER `config` at dispatch (dish → install → defaults) and
   *  the run's audit row carries the dish for attribution. Absent ⇒
   *  an ephemeral dish id is derived from the run id (manual-run
   *  attribution only; nothing persists). */
  dish_id?: string;
  /** D-320 §3.5 — this run's own choice of connection, by slot (the connection
   *  name a pack's catalog declares): `{ "hubspot": "<connection name>" }`. Wins
   *  over the dish's choice and the pack's default, for this run only. A slot the
   *  run does not sign in through, or a connection not on the pack's list for it,
   *  refuses the run (`connection_choice_invalid`). See `run-connection-choice.ts`. */
  connections?: Record<string, string>;
  /** Expected API account revisions by connection name for page arguments. */
  connection_revisions?: Record<string, string>;
  /** Context namespace values (entity_id, page_url, etc.). */
  context?: Record<string, unknown>;
  /** How the execution was triggered (manual, scheduled, backfill, server_command). */
  trigger_source?: string;
  /** D-153 P2.C — typed `(channel × actor)` source the policy gate
   *  evaluates against. Upstream dispatchers (scheduler / MCP server /
   *  webhook receiver / etc.) construct the channel-shaped variant with
   *  the right tagged fields. The execute-handler wires the gate for
   *  channels whose P2.C slice has landed (`schedule` + `reactive` +
   *  `mcp` at present); channels still in the pre-P2.C path leave this
   *  field absent and flow through unchanged. */
  execution_source?: import('@recued/contracts').ExecutionSource;
  /** D-153 P2.C — `ContractSnapshot` resolved at dispatch time for a
   *  source carrying a `contract_id` (`contracted_user`, or a self-
   *  restricted `user_self` — D-161 N.4). Required when
   *  `execution_source` carries a `contract_id` per spec line 429;
   *  system-actor channels (`schedule` / `reactive` / `housekeeping`)
   *  leave this absent; a webhook dispatch carries it exactly when its
   *  trigger row is door-stamped (D-209 #1 W3 — the webhook runner
   *  resolves it via `buildWebhookContractSnapshot`). Each producer resolves
   *  the live authority available to its door (for example, MCP joins the
   *  manifest registry with inbound-token grants), then content-versions the
   *  resulting authority through the shared snapshot finalizer. */
  contract_snapshot?: import('@recued/contracts').ContractSnapshot;
  /** Instance that executed this recipe. Set by the server for attribution. */
  instance_id?: string;
  /** Smart Backfill metadata — Phase 5. Set by the scheduler when
   *  this execution is a catch-up fire so the audit row carries the
   *  diagnostic count + the prior last_run_at, and when the run was
   *  due. Other triggers leave it undefined. */
  backfill?: {
    missed_cycles: number | 'unknown';
    last_run_at_before: number;
    due_at?: number;
  };
  /** D-115 — reactive recipe `process_id`. Set by the server's
   *  auto-run scheduler so the audit row groups under the stable
   *  UUID issued for this install. Other triggers leave it undefined. */
  process_id?: string;
  /** D-160 P3 — the I-7 loop-bound hop token (D-145 #22). The
   *  dispatch-tree depth this run sits at: `0` (the default) for a
   *  top-level run; a re-entrant fire — a `messenger` post that
   *  re-enters as a trigger — carries `nextDispatchDepth(parent)`. The
   *  execute-handler threads it onto the run's `CommitRunIdentity`,
   *  where the Gateway refuses dispatch once it passes
   *  `MAX_DISPATCH_DEPTH`. Absent on the pre-D-160-O-5 dispatch paths
   *  (the channels are not yet wired to `handleExecute`); those flow
   *  through at depth 0. */
  dispatch_depth?: number;
}

/** D-201 Slice 10N — `InternalExecuteOverrides.onStoppedByRestart`.
 *
 *  D-201 Slice 10R (10Q finding 1) — `returned` also carries every step after
 *  the approved one that had finished before the stop, as it came out, and the
 *  run's alias ledgers then: the next start replays them all and goes on from
 *  the first step that had not started, so none is sent twice. A later step
 *  that could have sent something and was under way at the stop makes the run
 *  `in_doubt`, naming it (`step_id`); the approved step had then returned. */
export type ApprovedRunRestartStop =
  | { readonly kind: 'unsent' }
  | {
    readonly kind: 'returned';
    readonly value: unknown;
    readonly later: readonly import('@recued/engine').ReplayedStep[];
    readonly pii_ledgers?: PiiLedgerStoreSnapshot;
    /** D-201 Slice 10BO (10BM finding 7) — the approved step was skipped: the
     *  run kept for the next start replays it as one, so every row past it
     *  says so. It was replayed as one that ran, and a cancelled receipt then
     *  read as not gone through. */
    readonly approved_skipped?: true;
  }
  | {
    readonly kind: 'in_doubt';
    /** The later step in doubt; absent when it is the approved one. */
    readonly step_id?: string;
    /** D-201 Slice 10W (10V finding 1) — what went through before the step in
     *  doubt, for the owner's try again to go on from it: the approved step's
     *  value and each later step that finished first, with the run's alias
     *  ledgers. Present only with `step_id` (the approved step came back). */
    readonly value?: unknown;
    readonly later?: readonly import('@recued/engine').ReplayedStep[];
    readonly pii_ledgers?: PiiLedgerStoreSnapshot;
    /** D-201 Slice 10BC (10AY findings 2 and 11) — held at the approved step
     *  after the run went past it, for Recued cannot keep what that step did
     *  (a loop resumed past its first item, a chunked upload, a resume bound
     *  to an egress budget or a resource review, or a hand-off its receipt
     *  cannot prove; a loop that finished is kept since 10BH): the try again
     *  asks for it again and runs again each later step that went through.
     *  Never with `step_id`. */
    readonly later_run_again?: true;
    /** D-201 Slice 10BH — the approved step is a loop that was kept (with
     *  `step_id`): the start settles its receipt item by item. */
    readonly approved_foreach?: true;
    /** D-201 Slice 10BJ (10BF finding 9) — the approved step was skipped (with
     *  `step_id`): the start settles its receipt as skipped, as the live stop
     *  does, and reads it so. */
    readonly approved_skipped?: true;
    /** D-201 Slice 10BI (10BF finding 5) — held at the approved step, which
     *  returned having handed its work on with no hand-off its receipt can
     *  check: what the run did is kept, only the hand-off is unproven. Never
     *  with `step_id`. */
    readonly handoff_unproven?: true;
    /** D-201 Slice 10BP (the 10BM audit's note) — the approved step came back
     *  before the stop, though Recued cannot keep what it did, and nothing
     *  after it started: worded as returned. Never with `step_id`. */
    readonly returned_not_kept?: true;
  };

/** D-201 Slice 10AB (10AA finding 2) — where a held try again failed: the
 *  step it failed at (absent when no step can be named, as when the run failed
 *  after every step finished), the approved step's value, and each step that
 *  finished before it, as a stop keeps them, with the run's alias ledgers. */
export interface ApprovedRunFailure {
  readonly step_id?: string;
  readonly value: unknown;
  readonly later: readonly import('@recued/engine').ReplayedStep[];
  readonly pii_ledgers?: PiiLedgerStoreSnapshot;
  /** D-201 Slice 10AG (10AE finding 10) — the try again failed before its
   *  approved step ran: its ask for that step again could not be written. What
   *  the run kept stands as it was; `value` and `later` carry nothing. D-201
   *  Slice 10AK (10AI finding 12) — also when the approved step itself failed,
   *  or ended in doubt: nothing past it to hold the run from. */
  readonly unasked?: true;
  /** D-201 Slice 10BJ (10BF finding 9) — the approved step was skipped. */
  readonly approved_skipped?: true;
  /** D-201 Slice 10BH — the approved step is a loop that was kept: a hold
   *  past it says so, for the receipt its items settled (`partial`, `failed`)
   *  reads as known. */
  readonly approved_foreach?: true;
}

/** D-157 server-wiring — `handleExecute` internal-only overrides.
 *  Only `PreflightResumer.resumeRun` constructs these; wire-facing
 *  dispatchers (rpc / chat / scheduler / mcp) MUST NOT pass them. The
 *  fields live on a separate parameter so the public `ExecuteRequest`
 *  type cannot carry a `run_id` override that smuggles past a wire
 *  builder — a misbehaving dispatcher cannot accidentally overwrite an
 *  unrelated run's audit row by setting these fields. */
/** What a part of an import runs with. Every later part runs with the same. */
export interface ImportRunSettled {
  readonly connections: readonly import('./run-connection-choice.js').ConnectionUsed[];
  readonly config: Readonly<Record<string, unknown>>;
}

export interface InternalExecuteOverrides {
  /** Host-side proof for a surface that offered the exact installed recipe. */
  verifyRecipe?: (recipe: import('@recued/contracts').RecipeDefinition) => void;
  /** D-402 slice F3 (§7.4) — the owner's answer to the question before this run: "Yes, this time",
   *  "Always, for this recipe" or "Ask me at each step". Set only by the resumer as it starts a run
   *  held before step 1 afresh, never by an ExecuteRequest: the run is not asked again. */
  run_question?: import('@recued/contracts').RunQuestionAnswer;
  /** D-402 slice C — a trial run of a draft (`recipe.try`): each change in a web page is asked about
   *  at its step, on the live page (`bridges/browser-trials.ts`), and every other write is held as an
   *  owner's "always ask" action, whatever would stand in for it. Set only by `recipe.try`, never by an
   *  ExecuteRequest; kept on a held run's checkpoint, so a resume is a trial too. */
  trial?: true;
  /** D-410 ruling 16, part 5 — set ONLY by a check of the owner's own that reads a recipe's output: every read of the
   *  run is fresh, above a step's own `cache` (§3.8: "read fresh, never from a cache"). */
  fresh_reads?: true;
  /** D-419 §5.2 — set ONLY where a goal reads its number (`goals/goal-number.ts`): given what the recipe's
   *  `output.measures` came to, when the run finished. ⛔ Not on the response: what a contract withholds of a run's
   *  output (`outputForExecutionSource`) a caller would otherwise read here. */
  on_measures?: (measures: readonly import('@recued/contracts').ResolvedRecipeMeasure[]) => void;
  /** D-437 §4.2 — set ONLY by an import, whose list this run reads one part of (`imports/import-part.ts`): where the part
   *  begins (the name the part before gave, absent for the first), who is told the connections and settings the run settled
   *  on, before it reads, and who is given what came. ⛔ Such a run leaves an entry in the history only when it failed: the
   *  import has one of its own (§4.9). */
  import_part?: {
    readonly position?: string;
    readonly settled: (run: ImportRunSettled) => void;
    readonly sink: (part: import('@recued/contracts').ResolvedImportPart) => void;
  };
  /** A recorder installed by the capture host or by a schedule with retention enabled. */
  regression_capture?: {
    input: NonNullable<import('@recued/engine').ExecutionContext['onTestCaptureInput']>;
    result(result: import('@recued/engine').ExecutionResult): void;
    /** D-402 slice C (§8.3) — a held trial's run ended at its hold and nothing of it runs again: the
     *  owner declined it, its approval could no longer act, or it expired. No part reports a result
     *  after the hold, so this is how the trial's saved test learns it ended (`browser-trials.ts`). */
    ended?(): void;
  };
  /** D-410 slice 11 — steps whose results its host reads as the run ends, in-process and never in its response: a paid
   *  document's AI draft, read for a placeholder before its send is decided (`ai-automation/paid-documents.ts`). Each
   *  named step the run reached is handed over, run or skipped; one it never reached is not. */
  step_results?: {
    readonly ids: readonly string[];
    readonly sink: (steps: ReadonlyArray<{ readonly id: string; readonly skipped: boolean; readonly result: unknown }>) => void;
  };
  /** D-261 opaque host-issued run handle. The private runtime WeakMap must
   * recognize it; a serialized future/grant id carries no execution authority. */
  preapproval_run?: object;
  /** Host-issued, unclaimed automatic-run poll. It confers no approval until
   * the ordinary trigger phase qualifies and the runtime claims this run. */
  preapproval_candidate?: object;
  /** Ordinary automatic polls advance their durable qualifying sequence at
   * the same phase boundary. Only the owned driver installs this callback. */
  after_auto_run_qualification?: () => void;
  auto_run_qualification?: import('@recued/contracts').Checkpoint['auto_run_qualification'];
  /** Authenticated external tool entry, never accepted from ExecuteRequest. */
  entry_tool_name?: string;
  /** D-177 §N.15.9 — set ONLY by the owner's chat, for a call its round repeats: keep a hold's ask
   *  for the round's end, asked once with the round's other held calls of its op (Q7). Called once
   *  the hold's checkpoint and anchor are durable; `true` kept it (no ask now), `false` raises its
   *  own ask as before. Never from an ExecuteRequest. */
  defer_ask?: (hold: import('./chat-gather.js').DeferredHold) => boolean;
  /** D-348 slice 5 — set ONLY by the owner's chat: the key of the request the turn that starts this
   *  run is part of, so a held call on the rule the owner accepted for it goes ahead without asking.
   *  A resumed run carries none. Never from an ExecuteRequest. */
  chain_request_key?: string;
  /** D-336 (spec §53) — set only by a chat door: its look at each record change the run makes
   *  (`ExecutionContext.recordChangeCheck`), so a CRM contact the user named only in part is
   *  asked about when the run found it itself. Never from an ExecuteRequest. */
  record_change_check?: NonNullable<import('@recued/engine').ExecutionContext['recordChangeCheck']>;
  /** D-320 §3.5 — set ONLY by `localRecipeInvoker`: the calling run's settled
   *  connection per slot. The called run takes it for each slot they share, so one
   *  run's steps stay on one account; a slot it does not use is skipped. Internal,
   *  so a wire caller's `connections` is always held to the stricter rule. */
  inherited_connections?: Readonly<Record<string, string>>;
  /** D-320 phase 3 (3b) — set ONLY by the webhook and public-form runners: their
   *  recipe's main dish's choice of connection per slot, and its name. Their
   *  `run_id` makes the run skip the main dish, so they pass its settings and this
   *  themselves, as the door was derived from both (`settleDoorConnections`). Not
   *  read on a resume, which carries the values its paused record holds. */
  dish_connections?: { readonly choices: Readonly<Record<string, string>>; readonly label: string };
  /** D-221 watcher causality minted only by the durable Records outbox
   * runner. It never appears on ExecuteRequest, so recipe/client args cannot
   * reset a root, depth, or watcher identity. */
  records_event?: {
    root_event_id: string;
    causal_depth: number;
    watcher_digest: string;
  };
  /** Override the minted `run_id`. The resumer uses this to re-issue
   *  the paused anchor's `run_id` so the resumed run transitions the
   *  same execution-request anchor in place. */
  run_id?: string;
  /** D-315 §6.4 — told the run's id as soon as it exists (minted, or the
   *  `run_id` override), before anything can fail. The event-trigger runtime
   *  uses it so the dispatcher's `trigger_fired` entry can name the run for
   *  EVERY outcome — a failed or held run included, not only a clean one.
   *  ⚠ Not a way to CHOOSE the id: passing `run_id` means "resume". */
  onRunMinted?: (run_id: string) => void;
  /** Host-only durable subscriber receipt. Must commit before recipe execution;
   * a failed claim aborts rather than entering a second run. Never wire input. */
  beforeRunStart?: (run_id: string) => void | Promise<void>;
  /** A durable owner workflow links each item to the run's retained outcome. */
  retainRunAudit?: true;
  /** Stable receipt for the checkpointed gated STEP being resumed. It is not
   * the run id (a run can gate more than once) and not an ask id (one ask can
   * cover many steps and be re-rendered). Populated only by the host resumer. */
  gated_action_ref?: string;
  /** D-201 Slice 10N — where the server's own stop left a resumed run whose
   *  receipt this run claimed (`gated_action_ref`): before its approved step
   *  started (`unsent`; the receipt is left for the resumer to hand back),
   *  after the step returned (`returned`, with the value it left; the receipt
   *  is settled), or neither (`in_doubt`; the receipt and the run record say
   *  so). Called once, before the run's record is written. Only the host
   *  resumer sets it; without it a stop is reported as before.
   *
   *  D-201 Slice 10R — also set on the run that finishes a kept one (no
   *  receipt of its own: the first stop settled it), so a second stop keeps
   *  what that run did too. While it is set, the run's alias ledgers live in a
   *  store the handler owns, which it serializes into `returned`.
   *
   *  D-201 Slice 10AB (10AA finding 12) — returns true when the caller holds
   *  the run for the owner's try again (a webhook run left in doubt): its temp
   *  files and "Yes, this time" pre-approvals are kept then, as for a run the
   *  next start finishes. They were released at the stop, and the try again
   *  went on without them. */
  onStoppedByRestart?: (outcome: ApprovedRunRestartStop) => boolean | void;
  /** D-201 Slice 10AB (10AA finding 2) — set only by the owner's try again of
   *  a held run whose approved step came back: the run failed at a later step,
   *  rather than being stopped, and this says where (classified as a stop is).
   *  Called once, before the run's record is written. Returns true when the
   *  caller holds the run again, from the step that failed: its temp files
   *  and pre-approvals are then kept. Without it, the held row was dropped and
   *  the delivery's retry ran the recipe from its first step, its approved
   *  step again. */
  onFailedAfterApproval?: (outcome: ApprovedRunFailure) => boolean | void;
  /** D-201 Slice 10AV (10AS findings 7 and 9) — the row first, before each
   *  step from the approved one on starts: what the run would leave were the
   *  server to die there, a stop with that step in doubt
   *  (`ApprovedRunRestartStop` `in_doubt`, naming it when it is a later one).
   *  A death runs nothing the drain sees, so the stop's own report
   *  (`onStoppedByRestart`) never came: the next start found the approved
   *  step's receipt dispatching and its try again asked for the approved
   *  write again, and ran it twice. Not called for a step the run replays,
   *  which sends nothing. Set by the host resumer with `onStoppedByRestart`;
   *  synchronous, so the row is written before the step's work begins. */
  onStepUnderWay?: (outcome: Extract<ApprovedRunRestartStop, { kind: 'in_doubt' }>) => void;
  /** D-201 Slice 10AB (10AA finding 13) — set only by the owner's try again of
   *  a held run whose approved step was in doubt: the ask it makes for that
   *  step again carries `Checkpoint.asked_again_in_doubt`, so a refusal says
   *  the earlier run was in doubt rather than reading as an ordinary one. */
  asked_again_in_doubt?: true;
  /** R2 step 6 (write-saga) — set ONLY by the saga compensation
   *  dispatcher (`saga-server-wiring.ts`): this run COMPENSATES the
   *  named commit, and every commit it dispatches carries the link as
   *  `predecessor_commit_id` (D-153 § compensating commits — the pair
   *  filter behind `isCompensatingCommit`). Internal-only for the same
   *  reason as `run_id`: a wire dispatcher must not be able to stamp
   *  false compensation provenance onto arbitrary runs. */
  predecessor_commit_id?: string;
  /** D-192 6c.2c — set ONLY by the create-plan re-run wiring: the id of the STEP
   *  whose work-entity vendor create the user approved via the create-plan confirm
   *  (the step that raised `create_plan_required`; captured from the RecipeError's
   *  `source.step_id`). Threaded onto `ExecutionContext.work_entity_write_
   *  preadmitted_step_id` → `buildStepMeta` stamps `StepMeta.work_entity_write_
   *  preadmitted` on THAT step only → the kernel create adapter → the vendor
   *  create's `preflight_admitted`, so the write executor's standalone gated spine
   *  admits past the op's `'ask'` verdict (it has no pause path) — for the confirmed
   *  write alone, never another `ask`-create in the same replayed recipe. Internal-
   *  only for the same reason as `run_id`: a wire dispatcher must never pre-admit a
   *  vendor write. `ask`→admit only — never a `'deny'` bypass. */
  work_entity_write_preadmitted_step_id?: string;
  /** The consumed checkpoint's resume payload. The handler seeds
   *  `stores.step` with `step_state` BEFORE dispatch, then enters the
   *  engine's resume mode at `gated_step_id`. */
  resume_from?: {
    resource_review?: import("@recued/contracts").ResourceReview;
    gated_step_id: string;
    step_state: Record<string, unknown>;
    approval_recovery?: true;
    /** D-201 Slice 10N — the gated step's value from the run a restart
     *  stopped after the step returned. It stands in for the step's call
     *  (the engine's `resumeFrom.replayed_result`). Only the host resumer
     *  sets it, from its own record of that stop. D-201 Slice 10BO (10BM
     *  finding 7) — `skipped` when the step was skipped: the stop's
     *  classification reads it so. D-201 Slice 10BU (10BS finding 2) — and the
     *  engine keeps the step skipped: "the value is null either way" held for
     *  a plain step whose filter still read true, not for a loop, which was
     *  replayed as one that ran. */
    replayed_result?: { readonly value: unknown; readonly skipped?: true };
    /** D-201 Slice 10R — the steps after it that had finished before that
     *  stop, as they came out (the engine's `resumeFrom.replayed_steps`). Same
     *  boundary: only the host resumer sets it, from its own record. */
    replayed_steps?: readonly import('@recued/engine').ReplayedStep[];
    execution_phase?: 'trigger' | 'prefetch' | 'sequential';
    trigger_state?: Record<string, unknown>;
    prefetch_completed?: string[];
    foreach_progress?: ForeachCheckpointProgress;
    /** Host-recorded amplification bound for the approved dispatch. A
     * resumed foreach may spend this authority on only its current item; the
     * engine clears admission before advancing to another item. */
    egress_bound?: { readonly requests: number; readonly total_bytes: number };
    /** D-165 follow-on (op-identity binding) — the consumed checkpoint's
     *  `approved_target`, threaded onto `ExecutionContext.resumeFrom` so the
     *  catalog gate can re-verify the resumed call against the approved
     *  identity. Absent on a checkpoint that captured no identity. */
    approved_target?: PreflightApprovedTarget;
    /** D-173 N.5 — the consumed checkpoint's `arg_overrides` (the
     *  admin-only `reception.inbox.approve` rpc approved-with-edits).
     *  Threaded verbatim onto `ExecutionContext.resumeFrom.arg_overrides`
     *  so the engine shallow-merges them over the GATED STEP's authored
     *  args before dispatch. Sourced ONLY from `checkpoint.arg_overrides`
     *  (see `preflight-resumer.ts` → `buildResumeInputs`) — this internal-
     *  only override channel is the boundary that keeps overrides off any
     *  caller / channel / wire path (N.5 MUST). Absent on a plain
     *  binary-gate checkpoint ⇒ resume is byte-identical to today. */
    arg_overrides?: Record<string, unknown>;
    /** D-177 P3 — the `allow_session` answer's mint instruction (the
     *  bounds the preflight ask offered). Threaded onto
     *  `ExecutionContext.resumeFrom.session_grant` so the engine marks the
     *  resumed gated step and the commit Gateway mints a session grant from
     *  that dispatch's own envelope (the D9 merged-args basis). Sourced
     *  ONLY from the preflight answer context (`PreflightResumer.resumeRun`
     *  populates it exactly when the recorded answer was `allow_session`) —
     *  internal-only for the same reason as the siblings: a wire dispatcher
     *  must not be able to mint itself a standing loosening of the gate.
     *  Absent ⇒ resume is byte-identical to the plain approve path.
     *  D-177 P5b — `grant_mode: 'open'` selects the N.11 provenance-pinned
     *  mint; threaded opaquely (the Gateway validates the mode). */
    session_grant?: {
      ttl_ms: number;
      max_uses: number;
      risk_tier: string;
      grant_mode?: string;
    };
    /** Host-only identity of the saved recipe grant choice. Kept out of the
     * engine and authored step metadata; the host adds it at the mint seam. */
    session_grant_decision?: { version: 1; approval_ref: string };
    /** D-177 P5a (N.10) — the batched approve's member-claim instruction
     *  for this held run. Threaded onto
     *  `ExecutionContext.resumeFrom.batch_claim` so the engine marks the
     *  resumed gated step and the commit Gateway atomically claims the
     *  named `grant_mode: 'batch'` member at the proceed point (the claim
     *  IS the consumption — N.4; a member an agent replay already claimed
     *  re-holds, so the approved budget is never exceeded). Sourced ONLY
     *  from the batch answer flow (`batch-approval.ts` populates the
     *  resume context per member) — internal-only for the same reason as
     *  the siblings. Absent ⇒ resume is byte-identical to the plain
     *  approve path. */
    batch_claim?: { contract_id: string; member_id: string };
    /** § 7 follow-on (pii-ledger-in-checkpoint) — the consumed
     *  `Checkpoint.pii_ledgers` snapshot, threaded verbatim onto
     *  `ExecutionContext.resumeFrom.pii_ledgers` so the engine hydrates the
     *  resumed run's `PiiLedgerStore` and post-gate `pii-restore` steps
     *  return real values. Sourced ONLY from the consumed checkpoint (see
     *  `preflight-resumer.ts` → `buildResumeInputs`) — internal-only like
     *  its siblings. Absent ⇒ a plain fresh store (legacy checkpoints /
     *  runs that never aliased). */
    pii_ledgers?: PiiLedgerStoreSnapshot;
    list_reads?: import('@recued/contracts').Checkpoint['list_reads'];
  };
  /** D-232 — the cycle guard's ancestor set for a NESTED run: every recipe
   *  already on this call's stack, the callee included (the gateway widens it
   *  before handing it to the invoker). Threaded onto
   *  `ExecutionContext.heldRecipes` so the guard composes down the dispatch
   *  tree instead of protecting the first hop only.
   *
   *  ⛔ Internal-only for a sharper reason than its siblings: this set is the
   *  guard's ENTIRE memory. A wire dispatcher able to supply it could hand in
   *  an empty stack and re-enter a recipe already running — A → B → A, admitted
   *  because the caller said there was no ancestry. Only `handleExecute`'s own
   *  `localRecipeInvoker` populates it. */
  held_recipes?: ReadonlySet<string>;
  /** D-402 ruling 17 — for a run another recipe's run started (D-232): the outermost run, whose caller's
   *  answer covers this recipe's writes at the versions its question saw. Passed down unchanged, so a
   *  recipe two levels in is covered by the same answer. ⛔ Internal-only, as `held_recipes` is: a caller
   *  able to supply it could claim another run's answer. Only `handleExecute`'s own `localRecipeInvoker`
   *  sets it, from the run that started this one. */
  outer_caller_run?: import('./trigger-preapproval-admission.js').CallerPreapprovalOuterRun;
  /** D-428 §5.3 — the email this run goes back to, and whether its sender is confirmed, where the run cannot read it
   *  itself: a run resumed (from its checkpoint, `starting_email`), and one another recipe's run started. ⛔
   *  Internal-only, as `held_recipes` is: a caller able to supply `confirmed` could make a forged email's run ask nobody. */
  starting_email?: import('@recued/contracts').StartingEmail;
  /** D-232 § 20.9 — the exchange this run belongs to, for a run the host
   *  dispatched ON BEHALF of one: the fire's own `run-ingredient` dispatch,
   *  which carries the answer and is therefore the run whose outcome "did it
   *  reach the peer" is actually asking about.
   *
   *  ⛔ Internal-only, like its siblings, and here the reason is that the ref is
   *  an ADDRESS: a wire dispatcher able to set it could file its run under
   *  somebody else's exchange, and the query surface would then report a
   *  stranger's run as part of your conversation. Only `handleExecute`'s own
   *  `exchangeFireHandler` populates it. */
  exchange_ref?: string;
  /** D-232 § 20.19 — this nested run IS a granted recipe's work: the host
   *  dispatched it on behalf of a run whose recipe the door was granted, so the
   *  callee's steps inherit that coverage the way they already inherit the
   *  contract. Without it the rule stops at the first hop — the fire's own
   *  `run-ingredient` carrier run holds no grant of its own and is refused for
   *  a grant its declaring run holds.
   *
   *  ⛔ Internal-only, and here the reason is the sharpest of the three: this
   *  flag IS an authorization. A wire dispatcher able to set it would hand
   *  itself the coverage of a recipe it was never granted, turning the whole
   *  gate off with one boolean. Only `handleExecute`'s own `localRecipeInvoker`
   *  and `exchangeFireHandler` populate it, and only from a coverage they
   *  resolved for the parent run — never from anything on the request.
   *
   *  ⛔ THE NAME, NOT A BOOLEAN. An approval can outlive the grant that
   *  justified it, and the approval-resume authority has to re-ask "does this
   *  door STILL hold that grant" before the approved effect dispatches. A
   *  yes/no cannot answer it. Persisted onto the run anchor as
   *  `AuditEntry.granted_by_recipe` so the answer survives the pause. */
  granted_by_recipe?: string;
}

/** Internal-only metadata key for the durable audit row written by
 * `handleExecute`. A symbol keeps this host-owned address out of JSON / model
 * projections while allowing the in-process Chat dispatcher to correlate an
 * execution receipt with the exact Logs run. It is absent when no audit anchor
 * was durably written. */
export const EXECUTE_RESPONSE_AUDIT_RUN_ID: unique symbol = Symbol(
  'recued.execute_response_audit_run_id',
);

/** Internal-only metadata key for the standing dish that was actually
 * dispatched. Ephemeral dish ids are deliberately never stamped: they are a
 * pure function of `run_id`, resolve to no store row, and would look like an
 * owner-manageable handle on the canonical chat log. */
export const EXECUTE_RESPONSE_STANDING_DISH_ID: unique symbol = Symbol(
  'recued.execute_response_standing_dish_id',
);

/** POST /execute response on success. Mirrors engine ExecutionResult.
 *  Render blocks carry an index signature for block-specific extras
 *  (label, source, etc.) — same shape as engine/src/types.ts. */
export interface ExecuteResponse {
  /** Host-internal, non-serializable audit address. See
   * `stampExecuteResponseAuditRun`. */
  readonly [EXECUTE_RESPONSE_AUDIT_RUN_ID]?: string;
  /** Host-internal, non-serializable standing-dish address. */
  readonly [EXECUTE_RESPONSE_STANDING_DISH_ID]?: string;
  recipe_id: string;
  recipe_hash: string;
  success: boolean;
  output: {
    render: ResolvedOutputSection[];
    sidebar: ResolvedOutputSection[];
  };
  /** ⚠ `foreach` WAS ALREADY BEING COPIED ONTO EVERY RESPONSE AND WAS MISSING
   *  FROM THIS TYPE, so no typed consumer could read it. The enumerating copier
   *  in `execute-handler.ts` emits `...(s.foreach === undefined ? {} : { foreach: s.foreach })`;
   *  the declaration simply never caught up. D-268 needs it to ask
   *  `deriveRunYield` whether a run refused every item it attempted — a run that
   *  reports `success: true` while producing nothing. */
  steps: {
    id: string; type: string; skipped: boolean; duration_ms: number; error: unknown;
    /** Channels a notification missed. Only the owner sees them. */
    failed_channels?: readonly import('@recued/contracts').NotificationDeliveryChannel[];
    foreach?: { items: number; failed: number; mail_paused?: number; files_unsaved?: number };
    /** On the step whose `stop_when` ended the run. */
    stopped?: true;
  }[];
  errors: unknown[];
  duration_ms: number;
  /** D-437 — running the recipe began its import, or found it under way (`imports/run-door.ts`). */
  import?: import('@recued/contracts').ImportView;
  /** Post-execution observability degradation. The run's side effects
   *  already happened; callers should surface that recording is
   *  incomplete without marking the recipe execution itself failed. */
  degraded?: RunDegradation[];
  /** D-115 Phase 5 — reactive trigger gate short-circuited the run.
   *  Silent-skip: no audit entry, scheduler counter unchanged. Only
   *  ever set on `trigger_source: 'auto_run'` runs. */
  trigger_skipped?: boolean;
  /** A step's `stop_when` ended the run early, as a success: the steps after
   *  it did not run. Unlike `trigger_skipped`, the steps up to it DID run, and
   *  their output is the answer. */
  stopped?: { step_id: string; condition: string | Condition };
  /** D-115 Phase 5 — dynamic-interval hint (epoch ms) the recipe's
   *  `next_run_at` step computed. Scheduler's `markFinished` uses it
   *  when `auto_run.dynamic` is true. */
  next_run_at?: number;
  /** D-157 — the run is durably PAUSED at the preflight gate, awaiting the
   *  user's approval (a `checkpoint_id` + `notification.ask` were minted).
   *  Distinct from a terminal failure: `success` is `false` but the run is
   *  queued, not failed. Set only when the pause is durable (a checkpoint
   *  write succeeded); a pause that downgraded to terminal failure leaves
   *  this unset. Lets callers (esp. the chat tool-loop) tell the model the
   *  action is awaiting approval instead of mistaking the bare `success:
   *  false` for a silent failure and retrying. */
  awaiting_approval?: boolean;
  /** The channels this run's approval ask went to (`ui`, `email`, `slack` …,
   *  its `fanout_channels`), with `awaiting_approval`, once the ask was raised.
   *  The agent projection names the ones besides the app
   *  (`approval_elsewhere`). */
  approval_channels?: readonly string[];
  /** D-display-mode P4 — whether this run was audit-exempt (no anchor written).
   *
   *  ⚠ PAIRED WITH `ServerExecuteResponse.audit_exempt` in contracts, which is
   *  the WIRE shape this one mirrors. The two are twins by construction (see
   *  this interface's own header) and nothing enforces the pairing, so a field
   *  added to one and not the other is invisible until a client reads
   *  `undefined` forever. The full reasoning — why a client needs it, and why it
   *  must never re-derive it — lives on the contracts side. */
  audit_exempt?: boolean;
  /** Durable operation-scoped receipt for the checkpointed gated step. */
  action_ref?: string;
  /** D-234 § 234.4 — the run is durably PAUSED waiting on a PEER'S answer. Same
   *  shape of fact as `awaiting_approval` above and the same third state:
   *  `success` is `false`, the run is queued, not failed.
   *
   *  ⛔⛔ A SEPARATE FIELD, NOT A WIDENING OF `awaiting_approval`, FOR THE REASON
   *  `awaiting_peer` IS A SEPARATE `commit_status` (`commits.ts`
   *  `RUN_ANCHOR_STATUSES`): the owner cannot ANSWER this hold, only cancel it or
   *  keep waiting. A caller that read it as `awaiting_approval` would offer an
   *  approve affordance for something no approval resolves; a caller that does
   *  not know this field does nothing at all, which is the harmless direction.
   *
   *  ⇒ So the question every reader of the pair has to answer is the one
   *  `isHeldRunAnchorStatus` poses one layer down: does this site mean "the run is
   *  HELD" (read BOTH — a visitor page, a durability claim, a resumer) or "held
   *  for MY OWNER'S APPROVAL specifically" (read `awaiting_approval` alone — an
   *  approvals queue, an approve/deny button)?
   *
   *  ⚠ MUTUALLY EXCLUSIVE WITH `awaiting_approval` BY CONSTRUCTION, matching the
   *  anchor rule that an approval pause wins when both are somehow set: the
   *  response carries whichever the host wrote the checkpoint for, never both. */
  awaiting_peer?: boolean;
  /** D-410 ruling 22, slice 1d — with `awaiting_peer`: it waits for a colleague's yes (one of the owner's checks: its
   *  name, and until when, unless the colleague already wrote back), not for a peer server. Its chat says so, never that
   *  it failed. */
  waiting_for_colleague?: { readonly name: string; readonly until?: number };
  /** D-232 § 19.3 — the receipt for an exchange this run FIRED: the ref the
   *  caller asks about later, and where the rest of the answer arrives.
   *
   *  ⛔ THIS IS THE EXCHANGE'S ONLY JUSTIFICATION REACHING THE CALLER. A sender
   *  expects nothing back — that is the post office — and the one thing the
   *  substrate adds over a letter is that you can ask what happened to it. The
   *  ref is the handle for asking. Until this field existed the engine derived
   *  the receipt (`acknowledgementFor`, so no recipe could forget it) and then
   *  nothing carried it: every answer went out and every caller was left with
   *  nothing to ask about.
   *
   *  Passes through `projectRunResultForAgent` as its own named third state, so
   *  an agent is TOLD the answer was accepted rather than handed an empty
   *  `output.render` beside a flag — the shape that once made a model report an
   *  unchecked recipe's empty result as "you have none". */
  exchange_ack?: ExchangeAcknowledgement;
  /** D-232 § 30 — what the PEER reported when this run's fire reached them.
   *
   *  ⚠ NOT the sibling above renamed. `exchange_ack` is OUR receipt (did our
   *  letter go — on this path, yes) and this is THEIRS (did their reply go).
   *  Both are true at once, about different questions, which is exactly why
   *  the § 29 defect one layer down was possible: one ack read as an answer to
   *  both. Absent unless a correspondent actually sent a receipt. */
  exchange_peer_ack?: ExchangeAcknowledgement;
  /** D-181 § 9 — the run was terminated by the OWNER, not by a
   *  recipe-internal failure: `'killed'` = an `execution.kill` aborted a
   *  running op; `'cancelled_before_dispatch'` = an `execution.cancel`
   *  dropped a queued call before it dispatched. `success` is `false`
   *  either way, but this distinguishes a deliberate user cancellation
   *  from an ordinary failure so the agent-facing projection
   *  (`run-result-agent-projection.ts`) renders a "the user cancelled
   *  this — resolve with them, do NOT retry" tool result instead of a
   *  retryable error. Sourced from the in-flight registry's control
   *  termination (D-181 slice 4); unset on success / pause / ordinary
   *  failure. */
  run_terminated?: RunControlTermination;
  /** D-192 Slice 6b — a work-entity create in this run could not proceed because
   *  its vendor container dependency (Linear `team`, an Asana `workspace`) was
   *  AMBIGUOUS. Like `awaiting_approval`, `success` is `false` but this is NOT a
   *  silent failure: a D-158 pick ask was raised (its `ask_id` when the raise
   *  succeeded) and, once the user chooses, a fresh run re-does the create off
   *  the stored selection. Lets the chat tool-loop tell the model the create is
   *  queued behind a container choice instead of retrying the bare failure.
   *  Carries the choice set so a UI can render its own picker. */
  container_pick_required?: ContainerPickDetail & {
    ask_id?: string;
    /** S4 — computed at the `handleExecute` catch site: whether the ACTING
     *  contract may create a NEW container of this ref (its resolved `create_op`
     *  granted under the `admitVendorWrite` allowlist). Drives the chat
     *  projection's permission-branched copy — an actionable create path
     *  (`container_names` fast-track / a create tool) when true, or
     *  `no_new_project_permission` (pick-only) when a create op exists but this
     *  contract lacks the grant. */
    can_create_new_container?: boolean;
  };
  /** D-192 Slice 6c — a work-entity create in this run DECIDED to create a named
   *  vendor container that doesn't exist yet (a granted `create_op`), so it can't
   *  proceed until the user confirms. Like `awaiting_approval`, `success` is
   *  `false` but this is NOT a silent failure: ONE create-plan confirm was raised
   *  (its `ask_id` when the raise succeeded) enumerating the container create(s) +
   *  the pending write, and on approval a fresh run creates the container(s) then
   *  re-does the write. Carries the plan so a UI can render its own confirm. */
  create_plan_required?: CreatePlanDetail & { ask_id?: string };
  /** D-182 §10 step 8 / R1 — kernel-canonical-runnability pre-run warnings.
   *  One per `core.crm.*`/`core.acct.*` read/search op-step whose convention
   *  provider was not connected: the op returned an empty result and the recipe
   *  ran on empty data (downstream-safe), so `success` can be `true` while this
   *  discloses the degraded read. An unbound canonical WRITE fails closed before
   *  the run instead (the `connection_required` rpc error), so it never reaches
   *  here. Present only when ≥1 read warning fired. */
  runnability_warnings?: string[];
  /** D-321 P2 / C2 — what a failed step needed and did not have, on the owner's
   *  own runs only (`run-needs.ts`). The agent projection drops it. */
  run_needs?: RunNeed[];
  /** D-341 slice A — how many of this run's browser writes ran without asking because the owner's
   *  chat has "Don't ask about browser actions" on (its request pass). Only the owner's own chat
   *  has one. The agent projection says it in words (`ran_without_asking`). */
  request_pass_writes?: number;
  /** D-402 slice F5 (§7.10) — every write of this run that ran without asking, by what let it
   *  through, and the run's caller (whose "Stop allowing" ends the standing kinds). The owner's run
   *  page reads it; the agent projection says it in words (`ran_without_asking`) and drops it. */
  let_through?: import('@recued/contracts').RunLetThrough;
  /** D-423 P3a — this answer passes on a sign-in code or a password link that an email brought into
   *  the run, and the contract of the app that ran it wants the app told. The agent projection says it
   *  in words (`note`), with the tool the app can let Recued ask with. */
  sign_in_mail?: { readonly kind: import('./mail-sign-in-line.js').SignInMailKind; readonly asks_with?: string | undefined };
}

/** Attach a trustworthy Logs address without widening the wire response or the
 * agent-visible execution result. Non-enumerable symbol properties are omitted
 * by JSON serialization and object spread. */
export const stampExecuteResponseAuditRun = (
  response: ExecuteResponse,
  run_id: string | undefined,
): ExecuteResponse => {
  if (run_id === undefined) return response;
  Object.defineProperty(response, EXECUTE_RESPONSE_AUDIT_RUN_ID, {
    value: run_id,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return response;
};

/** Read the host-stamped durable Logs address, if this response has one. */
export const executeResponseAuditRunId = (
  response: ExecuteResponse,
): string | undefined => response[EXECUTE_RESPONSE_AUDIT_RUN_ID];

/** Attach the existing standing dish that was dispatched. Callers must pass
 * only a persisted dish id; the execute handler owns that discrimination. */
export const stampExecuteResponseStandingDish = (
  response: ExecuteResponse,
  dish_id: string | undefined,
): ExecuteResponse => {
  if (dish_id === undefined) return response;
  Object.defineProperty(response, EXECUTE_RESPONSE_STANDING_DISH_ID, {
    value: dish_id,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return response;
};

/** Read the host-stamped standing dish address, if this run used one. */
export const executeResponseStandingDishId = (
  response: ExecuteResponse,
): string | undefined => response[EXECUTE_RESPONSE_STANDING_DISH_ID];

// ────────────────────────────────────────────────────────────────
// Recipe store — pair-sync cache of recipes the extension pushed
// ────────────────────────────────────────────────────────────────

/** A recipe the server knows about. Populated via pair-sync push from
 *  the extension, not fetched directly from marketplace. */
export interface StoredRecipe {
  recipe_id: string;
  publisher_id: string;
  version: number;
  recipe_hash: string;
  recipe_json: string;
  /** Where the recipe came from, for provenance only. */
  source: 'bundled' | 'pair-sync' | 'inline';
  installed_at: number;
  /** D-145 PA10 follow-on — slug of the pack that installed this
   *  recipe, or `null` for pre-existing / manually installed rows.
   *  Drives the pack-aware uninstall transaction in
   *  `pack-uninstall-handler.ts` — uninstall drops only rows where
   *  `pack_slug === <uninstalling_slug>`, leaving pre-existing rows
   *  + rows owned by other packs untouched. */
  pack_slug: string | null;
}
