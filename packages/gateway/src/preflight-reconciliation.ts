/** D-157 P1 slice 4 — the preflight-approval flow (gateway-side leaf).
 *
 *  D-153's `(channel × actor × contract_id)` policy matrix can yield an
 *  `'ask'` verdict for a boundary-crossing call. The recipe's engine run
 *  cannot wait for the answer in-process — a preflight `ask` can be
 *  outstanding for minutes or days, and a held promise leaks and dies on
 *  restart (I-4). Instead:
 *
 *    1. The engine catches `PreflightRequiredSignal` raised by the
 *       commit-gateway wrapper, snapshots `step.*`, returns
 *       `awaiting_approval`, and ENDS the execution.
 *    2. The host persists the snapshot as a `Checkpoint` (the run's
 *       resumable on-disk identity) and calls `notification.ask(...)`
 *       with kind `gateway.preflight`, payload `{ checkpoint_id }`.
 *    3. When the user answers — any channel, now or after a restart —
 *       the durable `on_answer` handler dispatches:
 *         - `approve` → re-instantiate a FRESH execution from the
 *                       checkpoint, continuing PAST the gate. Resume in
 *                       mechanism only; not a revived process.
 *         - `deny`    → abort the run with a policy error.
 *       Either way the checkpoint is consumed (`CheckpointStore.delete`).
 *
 *  Invariants this leaf upholds:
 *   - I-1  the gateway names no channel — it only calls `ask` /
 *          `registerAskHandler` on the injected `PreflightNotifier`. The
 *          interface has no channel surface to name.
 *   - I-4  no held call — `ask` resolves immediately with `{ ask_id }`;
 *          the engine has already ended. The pause lives entirely on
 *          disk (the `Checkpoint`).
 *   - I-5  the `on_answer` handler is durable, not an awaited promise.
 *          The block persists `(kind, payload)`; this module re-builds
 *          the function fresh at every boot via `registerPreflightHandler`.
 *   - I-6  re-instantiation is faithful — a fresh execution seeded from
 *          the checkpoint's `step_state` reproduces the run past the
 *          gate. The engine pause/resume slice (slice 3) guarantees this;
 *          this module hands the checkpoint to the host's `resumeRun`
 *          callback unchanged.
 *   - I-10 the recipe stays oblivious — the engine surfaces a gated call
 *          as `awaiting_approval` in the result; the recipe JSON / logic
 *          is unchanged. This module never inspects recipe content.
 *
 *  This module is the pure leaf — the `PreflightNotifier` (D-158
 *  notification block) and the `PreflightResumer` (the host's resume +
 *  deny callbacks) are both injected. The boot-sweep wiring + the real
 *  implementations live in `backend/server` as the D-157 server-side
 *  slice.
 *
 *  Spec: D-157 § N.3 / A.2 / I-1 / I-4 / I-5 / I-6 / I-10.
 */

import {
  OPEN_PREVIEW_MAX_LINES,
  RISK_TIERS,
  approvalFieldLabel,
  ANY_ARGUMENT,
  approvalValueLabel,
  askDetailLabel,
  BROWSER_PASS_SESSION_TTL_MS,
  browserActCallUploads,
  UPLOAD_FOLDER_OPTION,
  UPLOAD_JOB_OPTION,
  browserPassActsOf,
  ALLOW_SESSION_OPTION_ID,
  ASK_TITLE_CANNOT_BE_UNDONE,
  ASK_TITLE_CHANGES_ACCESS,
  ASK_TITLE_NOT_ALWAYS_UNDONE,
  NEVER_ASK_OPERATION_OPTION_ID,
  RELAX_OPERATION_TO_ASK_OPTION_ID,
  browserPassKindOfOption,
  BROWSER_REQUEST_PASS_TTL_MS,
  browserPassOffersJob,
  browserPassOffersRequest,
  browserPassOptions,
  browserUploadFolder,
  optionsForBrowserPass,
  isApprovalWorkflowOperation,
  isBrowserPassOptionId,
  stripCorePrefix,
  readBrowserPassOffer,
  readTypedFrom,
  describeTriggerPreapprovalOffer,
  EVENT_PICKED_NOTES,
  readAiWrittenArgs,
  readEmailPickedArgs,
  readEventPickedBy,
  readStartingEmail,
  UNCONFIRMED_SENDER_NOTES,
  unconfirmedSenderOf,
  TRIGGER_PREAPPROVAL_AI_NOTE,
  readTriggerPreapprovalOffer,
  TRIGGER_PREAPPROVAL_OPTION_ID,
  triggerPreapprovalOfferOption,
  CHAIN_RULE_OPTION_ID,
  chainRuleAskOption,
  describeChainRuleAskOffer,
  readChainRuleAskOffer,
  describeKindGrantOffer,
  describeKindGrantOfferPlainly,
  KIND_GRANT_OPTION_ID,
  kindGrantOption,
  readKindGrantOffer,
  mergeValueLabels, gatheredWarnings,
  reviewedEachTime,
  isEveryTimeLiftReason,
  isOperationSpecHash,
  internalReferencesLine,
  isInternalReference,
  isRetryKey,
  kernelWriteKeepsHistory,
  kernelWriteStaysInRecued,
  browserActNamesTabs,
  parseBrowserActSteps,
  parseBridgeKey,
  isUnseenRowLabel,
  renderBatchItemsBlock,
  rowsWithUnseenSaid,
  withUnseenSaid,
  batchItemsPlainLister,
  tier1CallDetails,
  tier1DetailLabel,
  tier1CallTitle,
  grantSwitchText,
  tier1CallsDetails,
  tier1CallsTitle,
  tier1KindsPhrase,
  isTier1RecordLabel,
  tier1WriteStaysInRecued,
  getMessengerVendorDeclaration,
  MAIL_CHAT_DOOR_VENDOR,
  WRITE_STAYS_IN_RECUED_CLAUSE,
  GOAL_LOOK_UP_TOOL,
  GOAL_SUGGEST_TOOL,
  aiAutomationOf,
  isGoalTurnSource,
  madePackTool,
  actionNameFromId,
  actionNameOrId,
  nameSaysItDeletes,
} from '@recued/contracts';
import type {
  ApprovalValueLabels,
  LastingAnswerId,
  BatchedApprovalItem,
  Checkpoint,
  ListedCall,
  OriginUnit,
  OriginUnitKind,
  AuthorizationProvenance,
  ExecutionSource,
  BrowserPassAnswerKind,
  TypedFrom,
  BrowserPassOffer,
  OperationApproval,
  PreflightForeachCover,
  PreflightApprovedTarget,
  PreflightOverrideOffer,
  RiskTier,
} from '@recued/contracts';
import type {
  Answer,
  AskHandlerFn,
  AskHandlerKind,
  AskHandlerRef,
  AskOption,
  NotificationMessage,
} from '@recued/notification';
import type { CheckpointStore } from '@recued/storage';

// ────────────────────────────────────────────────────────────────
// Vocabulary — the constants that name the preflight-approval flow
// ────────────────────────────────────────────────────────────────

/** The `AskHandlerKind` the gateway registers with the notification
 *  block for preflight-approval answers (A.2 step 3). The block persists
 *  this slug — never a closure — and re-dispatches an answer to the
 *  function registered under it, so the handler survives the restart
 *  between an outstanding ask and its answer (I-5; D-158 N.3). */
export const PREFLIGHT_HANDLER_KIND: AskHandlerKind = 'gateway.preflight';

/** D-177 §N.15.9 — the `AskHandlerKind` of a round's gathered approval: one ask for the held calls
 *  of one op an owner's chat round made. Its payload lists each member's own `gateway.preflight`
 *  payload; its answer is given to each in turn (`createGatheredPreflightAnswerHandler`). */
export const PREFLIGHT_GATHERED_HANDLER_KIND: AskHandlerKind = 'gateway.preflight.gathered';

/** 2026-12-26 — an answer a held call offers: a plain yes or no, or one of contracts' `LASTING_ANSWER_IDS`, before which
 *  every place the owner answers in asks again. ⛔ An id that is neither does not compile here: decide which it is. */
type HeldAnswer = AskOption & {
  readonly id: 'approve' | 'deny' | typeof HELD_BATCH_RELEASE_OPTION_ID | typeof HELD_BATCH_HOLD_OPTION_ID
    | typeof CARD_ONE_BY_ONE_OPTION_ID | LastingAnswerId;
};

/** The two answers a preflight ask always offers (A.2):
 *   - `approve` — admit the gated call; the run re-instantiates from
 *                 the checkpoint and continues PAST the gate.
 *   - `deny`    — refuse the call; the run aborts with a policy error.
 *  Two-state by construction; no `Cancel` (a denied run is the
 *  user-facing "don't proceed" outcome — they re-run themselves if they
 *  want a retry, per the no-auto-resume invariant). D-177 P3 adds a
 *  CONDITIONAL third option (`ALLOW_SESSION_ASK_OPTION`) when the host
 *  resolved a session-grant offer for the hold — see `buildPreflightAsk`. */
export const PREFLIGHT_ASK_OPTIONS: readonly HeldAnswer[] = [
  { id: 'approve', label: 'Approve' },
  { id: 'deny', label: 'Deny' },
];

/** D-410 slice 10, part 3 — a batch an AI automation held past its limits (spec §17.1) is answered Release or Hold,
 *  never Approve or Deny. Release lets every call in it go, as an Approve of each. Hold lets none go: each call keeps an
 *  approval of its own, listed with no notice of its own (`AskExtras.listed_only`), which the host raises
 *  (`holdEach`). The owner's ruling, 2026-12-08: "Each waits for you". */
export const HELD_BATCH_RELEASE_OPTION_ID = 'release';
export const HELD_BATCH_HOLD_OPTION_ID = 'hold';
export const PREFLIGHT_HELD_BATCH_OPTIONS: readonly HeldAnswer[] = [
  { id: HELD_BATCH_RELEASE_OPTION_ID, label: 'Release' },
  { id: HELD_BATCH_HOLD_OPTION_ID, label: 'Hold' },
];
/** D-410 slice 10, part 3 — a held batch's own words: why its calls waited, and what Hold does. */
export const HELD_BATCH_WHY = 'Each came after the automation had done as much on its own as its limits allow, so '
  + 'Recued kept them to ask you once.';
export const HELD_BATCH_HOLD_WORDS = 'Hold keeps each one waiting for you in Approvals and in its case, with no notice '
  + 'of its own.';

/** D-410 slice 10, part 3 — is this ask a held batch's (answered Release or Hold)? Read off its payload. */
export const isHeldBatchAsk = (
  ask: { readonly handler_kind: string; readonly handler_payload: Record<string, unknown> },
): boolean => ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND && ask.handler_payload.held_batch === true;

/** D-433 — the card of everything a reply asked for is answered for all its changes, or one by one: then none is answered,
 *  and each gets an approval of its own, sent as any is (`holdEach`). */
export const CARD_ONE_BY_ONE_OPTION_ID = 'one_by_one';
const CARD_YES: HeldAnswer = { id: 'approve', label: 'Yes to all' };
const CARD_NO: HeldAnswer = { id: 'deny', label: 'No to all' };
const CARD_EACH: HeldAnswer = { id: CARD_ONE_BY_ONE_OPTION_ID, label: 'One by one' };
const CARD_EACH_WORDS = '“One by one” asks you about each of them on its own.';
/** D-433 — is this ask a card's? Read off its payload. */
export const isCardAsk = (
  ask: { readonly handler_kind: string; readonly handler_payload: Record<string, unknown> },
): boolean => ask.handler_kind === PREFLIGHT_GATHERED_HANDLER_KIND && ask.handler_payload.card === true;

/** D-177 P3 (N.5) — the third answer: approve AND mint a session grant so
 *  the exact same call repeats without re-asking for the rest of the channel
 *  session (bounded by the offered TTL + use budget). Offered ONLY when the
 *  ask context carries a `session_grant` offer (fail closed — the option is
 *  simply absent otherwise); the D-158 block validates an inbound answer
 *  against the offered options, so an `allow_session` reply on a binary ask
 *  never reaches the handler. */
export const ALLOW_SESSION_ASK_OPTION: HeldAnswer = {
  id: ALLOW_SESSION_OPTION_ID,
  label: 'Allow this session',
};

export { NEVER_ASK_OPERATION_OPTION_ID, RELAX_OPERATION_TO_ASK_OPTION_ID } from '@recued/contracts';

const overrideAskOption = (offer: PreflightOverrideOffer): HeldAnswer =>
  offer.kind === 'never_ask'
    ? {
        id: NEVER_ASK_OPERATION_OPTION_ID,
        label: 'Never ask for this op again',
      }
    : {
        id: RELAX_OPERATION_TO_ASK_OPTION_ID,
        label: 'Relax to ask (grantable)',
      };

/** D-177 P3 — the option list for an ask whose context carries a
 *  session-grant offer: Approve / Allow this session / Deny ("deny last" —
 *  both affirmative answers sit together; the destructive refusal anchors
 *  the end). */
export const PREFLIGHT_ASK_OPTIONS_WITH_SESSION: readonly HeldAnswer[] = [
  PREFLIGHT_ASK_OPTIONS[0],
  ALLOW_SESSION_ASK_OPTION,
  PREFLIGHT_ASK_OPTIONS[1],
];

// ────────────────────────────────────────────────────────────────
// Injected seams — the leaf depends on interfaces, not the server
// ────────────────────────────────────────────────────────────────

/** Why a preflight gate fired — bound to the answer-time handler so the
 *  resume / deny paths surface the same reason the original ask did
 *  ("approved write `mail.send`" / "denied write `mail.send`"). All
 *  fields are JSON-serialisable; the notification block persists this
 *  alongside the `(kind, ask_id)` so a boot-time re-dispatch carries it
 *  back to the handler verbatim. */
export interface PreflightAskContext {
  /** D-402 slice F3 — the owner's answer to the question before a run (`Checkpoint.run_question`):
   *  the resumer starts that run afresh with it, never as a resume of its first step. */
  run_question_answer?: import('@recued/contracts').RunQuestionAnswer;
  /** The recipe whose run paused. OPTIONAL since D-182 §8 — a recipe-LESS
   *  raw-op door hold (`raw_op` set) has no recipe; the resumer reads the
   *  held op identity off `Checkpoint.raw_op`, never off this context. */
  recipe_id?: string;
  /** The step the gate fired at — the `Checkpoint.gated_step_id`. OPTIONAL
   *  since D-182 §8 (a raw op is a single dispatch, not a step in a loop). */
  gated_step_id?: string;
  /** D-182 §8 — the recipe-LESS raw-op door hold marker: the Tier-P op id the
   *  agent is held on. Present ⇒ the ask renders the raw-op sentence (no
   *  recipe/step phrasing) and the answer handler reconstructs a recipe-less
   *  context. The full held call lives on `Checkpoint.raw_op`; this carries
   *  only the id the ask body + payload need. */
  raw_op?: { op_id: string };
  /** The ingredient slug the gated dispatch targeted (when known —
   *  absent only on legacy paths whose gate origin can't be classified). */
  tool_slug?: string;
  /** The named connection the gated call would go out on — WHICH account
   *  the action lands in (`gmail-personal` vs `gmail-work`,
   *  `hubspot-sandbox` vs `hubspot-prod`). Part of the batch aggregation
   *  key and of `BatchedApprovalPayload` from the start, but it never
   *  reached the rendered ask: the owner was asked to approve a write
   *  without being told whose account it hits — the blast radius, left
   *  off the one surface that decides it.
   *
   *  BACKED ON CATALOG HOLDS ONLY. The value flows from
   *  `awaitingApproval.connection_name`, which only the catalog gate sets
   *  (`catalog-gateway.ts`). The commit Gateway's simple-form raise
   *  (`raiseOnAsk`) has the value in scope — it resolves
   *  `resolvedConnectionName` off the hash basis and binds a minted grant
   *  to it — but does not put it on the signal, so a simple-form hold
   *  still renders no connection. Closing that is NOT a rendering change:
   *  the same `awaiting_approval.connection_name` feeds
   *  `Checkpoint.approved_target` (`execute-handler.ts`), whose D-165
   *  op-identity binding deliberately carries only `ingredient_slug` on
   *  the simple-form path, so populating it would tighten the RESUME
   *  ADMISSION check as a side effect. Left for that decision rather than
   *  smuggled in behind a copy edit. Absent on a dispatch with no named
   *  connection. */
  connection_name?: string;
  /** The tool's `RiskTier` — surfaced to the user so the ask's body
   *  carries the structured reason (`"… (write tier — needs approval)"`).
   *  Absent on the same legacy paths as `tool_slug`. */
  risk_tier?: string;
  /** Free-form reason from the policy decision's `detail`. Surfaces in
   *  the ask body. Absent → the body falls back to the structured
   *  fields above. */
  reason?: string;
  /** D-217 § 6.1 — the AMPLIFICATION BOUND of a multi-request act: how many
   *  requests this ONE approval authorizes, and how many bytes leave.
   *
   *  ⛔ Every other gated call is one approval buying one request. A chunked
   *  upload is one approval buying up to 103 — so an ask that says "an upload"
   *  is asking the owner to consent to something it did not describe. Fixed
   *  before the first dispatch (§ 8a), so it is knowable here and is not an
   *  estimate. Absent on every single-request hold. */
  egress_bound?: { readonly requests: number; readonly total_bytes: number };
  /** D-211 — optional standing owner-ruling action for this held op. */
  owner_override_offer?: PreflightOverrideOffer;
  /** D-211 — stored approval was below the effective risk floor. */
  approval_clamped_from?: OperationApproval;
  /** D-209 §1.7 — durable grant-eligibility provenance; not rendered. */
  authorization_provenance?: AuthorizationProvenance;
  /** Unix-ms when the notification block durably recorded the affirmative
   * answer. Populated only on answer-time resume (never trusted from the
   * raise-time payload) so host pre-resume effects can retain the actual owner
   * decision time across crash/recovery retries. It is provenance, not an
   * authority input. */
  approved_at?: number;
  /** D-177 P3 (N.5) — the session-grant offer for this hold, resolved by the
   *  HOST at raise time (`resolveSessionGrantOffer` over the owner cell's
   *  defaults + the host-owned run-shape conditions: a resumable checkpoint
   *  path, a commit-gateway hold, a wired resolver). Present ⇒
   *  `buildPreflightAsk` offers the `allow_session` third option and the
   *  handler payload carries these bounds; absent ⇒ the binary ask,
   *  byte-identical to pre-P3 (fail closed — the option is simply absent).
   *
   *  Dual moment, one field: at ask-build time this is the OFFER (the bounds
   *  snapshot the answer will mint); on the answer-time resume context the
   *  handler populates it ONLY when the recorded answer was `allow_session`
   *  (a plain `approve` on an offering ask must not mint), and the resumer
   *  threads it to the engine as the gated step's mint instruction.
   *
   *  `risk_tier` (codex HIGH fold) is the tier the ask SHOWED the human; the
   *  commit Gateway's mint precondition compares it to the resume decision's
   *  tier and skips the mint on drift — the grant pins what was approved,
   *  never what a policy/manifest mutation re-classified mid-ask.
   *
   *  D-177 P5b (N.11) — `grant_mode: 'open'` marks an offer the raise site
   *  upgraded because the hold's open-projection walk succeeded (the signal
   *  carried a preview): the ask renders the rule-7 sentence + pinned/varies
   *  lines, and the answer's resume instructs the Gateway to mint the
   *  provenance-pinned grant. Absent/`'exact'` keeps the P3 exact-hash flow
   *  byte-identical. */
  session_grant?: {
    ttl_ms: number;
    max_uses: number;
    risk_tier: string;
    grant_mode?: string;
  };
  /** D-177 P5b (N.11) — the held call's pinned/varies summary, threaded from
   *  the signal at RAISE time for the ask-body rendering (what stays pinned,
   *  what may vary — rule 7's clauses made visible). Raise-time only, like
   *  `batch`; never round-tripped onto an answer-time resume context, never
   *  persisted on the handler payload (the mint recomputes the projection
   *  from the resume dispatch itself — D9). */
  open_projection_preview?: {
    pinned: ReadonlyArray<{ label: string; value: string }>;
    varying: ReadonlyArray<{ label: string; origin: string }>;
  };
  /** D-177 P5a (N.10) — present when the host registered this hold in a
   *  batch-ask row: `buildPreflightAsk` renders the enumerated items block
   *  and stamps `batch_id` + `payload_version` onto the handler payload,
   *  so the answer routes through the batch flow (the version pin is the
   *  stale-approve guard — answering a superseded version is rejected and
   *  the live re-rendered ask stands). Raise-time only; never populated
   *  on an answer-time resume context. */
  batch?: {
    batch_id: string;
    payload_version: number;
    items: ReadonlyArray<BatchedApprovalItem>;
    unit: OriginUnit;
  };
  /** D-177 §N.15.9 — a round's gathered holds of one op, asked once (Q7): every held call the
   *  approval covers, listed as a batch's are, and each one's own answer payload, which the
   *  answer is given to in turn. Raise-time only, as `batch` is; ignored beside it. The ask keeps
   *  "Allow in this chat" (the members share the op) and drops the answers of one call. */
  gathered?: {
    items: ReadonlyArray<ListedCall>;
    members: ReadonlyArray<Record<string, unknown>>;
    /** 2026-12-23 — what held AI tool calls are called together (`tier1SharedTitle`). Absent: the first one's title. */
    title?: string;
    /** D-410 slice 10, part 3 — a batch an AI automation held past its limits: answered Release or Hold
     *  (`PREFLIGHT_HELD_BATCH_OPTIONS`), in its own words, offering nothing that stands. Its members are the
     *  automation's own calls, each a raw hold (a Tier-1 write of its case's chat), so a recipe's words never read it. */
    held?: true;
    /** D-433 — a reply's card (`CARD_ONE_BY_ONE_OPTION_ID`). `mixed`: its changes are of different kinds, so each line says
     *  what it does, and no answer stands for a kind; `clause` is then what they all do. */
    card?: { readonly mixed?: { readonly clause: string | undefined } };
  };
  /** A held `foreach` step: every call this ONE approval covers. The engine
   *  approves the step's remaining same-target items together, so an ask that
   *  showed only the item it paused on under-stated what "Approve" does —
   *  found live, when approving one recipient mailed the whole list. Persisted
   *  on the checkpoint context, so a restart's re-raise says it too. Ignored
   *  beside `batch` (a batch-registered hold is one call). */
  foreach_cover?: PreflightForeachCover;
  /** D-177 P5a (N.10) — answer-time resume context ONLY: the member-claim
   *  instruction for ONE held run of a batched approve. The batch answer
   *  flow (the sole writer) populates it per member; the resumer threads
   *  it to the engine, which marks the resumed gated step
   *  (`StepMeta.preflight_batch_claim`) so the commit Gateway atomically
   *  claims the member at the proceed point (the claim IS the consumption
   *  — N.4). Never read at raise time. */
  batch_claim?: { contract_id: string; member_id: string };
  /** D-335 slice F — answer-time resume context ONLY: the pass a site answer chose
   *  ("Allow on <site> for this session" ⇒ `session`, "Always allow on <site>" ⇒
   *  `always`). The resumer mints the offer the checkpoint carries
   *  (`preflight_context.browser_pass`), never a key read again. Absent on every other
   *  answer. ⚠ Not `browser_pass`: a re-raise spreads the checkpoint's context, offer and
   *  all, into this one. */
  browser_pass_kind?: BrowserPassAnswerKind;
  /** Saved asks supporting durable browser-pass decisions. Legacy choices still
   * approve their action without creating a pass. */
  browser_pass_decision_version?: 1;
  /** D-341 slice B2 — answer-time resume context ONLY: the owner chose "Always allow for this
   *  webhook / schedule / trigger". The resumer grants the offer the checkpoint carries
   *  (`preflight_context.trigger_preapproval`), never one read again, then resumes. Absent on
   *  every other answer. ⚠ Not `trigger_preapproval`: a re-raise spreads the checkpoint's
   *  context, offer and all, into this one. */
  trigger_preapproval_answer?: true;
  /** Present only for a saved ask supporting durable trigger-grant identity.
   * Legacy answers still approve their action without minting standing trust. */
  trigger_preapproval_decision_version?: 1;
  /** D-177 N.15 — answer-time resume context ONLY: the owner chose "Allow in this
   *  chat". The resumer grants the offer the checkpoint carries (`preflight_context.kind_grant`),
   *  then resumes. Absent on every other answer. */
  kind_grant_answer?: true;
  /** Present only for saved asks whose kind-grant decisions bind an exact
   * checkpoint. Legacy answers retain their one-time action approval. */
  kind_grant_decision_version?: 1;
  /** Saved recipe session-grant choices supporting exact checkpoint identity.
   * Legacy recipe choices retain their one-time action approval. */
  session_grant_decision_version?: 1;
  /** D-409 ruling 16 — answer-time resume context ONLY: the owner chose "Always allow (30 days / 100 uses)". The
   *  resumer makes the rule the checkpoint's offer names (`preflight_context.chain_rule_offer`), then resumes. Absent on
   *  every other answer. */
  chain_rule_answer?: true;
  /** Present only for a saved ask that offered it. */
  chain_rule_decision_version?: 1;
}

/** The narrow notification-block seam this leaf calls — the subset of
 *  the D-158 `NotificationBlock` the preflight flow uses. A
 *  `NotificationBlock` satisfies it structurally. Channel-agnostic by
 *  construction (I-1): the interface offers only `ask` + an `on_answer`
 *  registration; channel fan-out is entirely the block's concern. */
export interface PreflightNotifier {
  ask(
    message: NotificationMessage,
    options: readonly AskOption[],
    handler: AskHandlerRef,
    channels?: undefined,
    extras?: import('@recued/notification').AskExtras,
  ): Promise<{ ask_id: string }>;
  registerAskHandler(kind: AskHandlerKind, handler: AskHandlerFn): void;
  /** D-210 Phase C — the passive fan-out `raisePreflightNotify` uses when
   *  the owner's `inbox_fanout_mode` is `'notify'`. Fire-and-forget:
   *  collects no reply and never throws on a delivery failure, matching
   *  `NotificationBlock.notify`, which satisfies this structurally. */
  notify(message: NotificationMessage): Promise<void>;
}

/** D-177 P5a (N.10) — the batch answer flow's leaf-facing seam. The host
 *  (`backend/server/src/batch-approval.ts`) implements it over the
 *  batch-ask store + the resumer + the session-grant mint; the leaf only
 *  routes a `batch_id`-carrying payload through it. At-least-once safe:
 *  the block re-dispatches a recorded answer after a crash, and the flow
 *  re-enters idempotently (the `closing` state + the recorded answer
 *  prove it is the same answer finishing its work). */
export interface PreflightBatchAnswerHooks {
  handleAnswer(
    payload: Record<string, unknown>,
    answer: Answer,
  ): Promise<'handled' | 'fallback'>;
}

/** The host's resume + deny callbacks — the side of the flow this leaf
 *  cannot own. Both receive the consumed `Checkpoint` plus the original
 *  `PreflightAskContext` so the host can re-instantiate the run (resume)
 *  or write a fresh policy-deny audit row (deny). Both run on the boot
 *  thread after the user answers (potentially after a restart); a
 *  thrown error leaves the ask `'answered'`-but-unhandled and the boot
 *  sweep retries dispatch on the next restart (D-158 A.5). */
export interface PreflightResumer {
  /** Re-instantiate a fresh execution from `checkpoint`, continuing
   *  past the gate. The host loads the recipe by `checkpoint.recipe_id`,
   *  seeds `ctx.stores.step` from `checkpoint.step_state`, and calls
   *  `executeRecipe` with `ctx.resumeFrom = { gated_step_id }`. The
   *  resumed run writes its own fresh audit row (its `run_id` is the
   *  paused anchor's `run_id` — the same execution-request anchor; a
   *  fresh-yet-faithful continuation, not a new request). */
  resumeRun(checkpoint: Checkpoint, context: PreflightAskContext): Promise<void>;
  /** Record the denial outcome — a fresh audit row pinned to the
   *  paused run's `run_id` carrying a `RECIPE_POLICY_DENIED`-shaped
   *  error so the surface mirrors the static gate's deny UX. The
   *  paused anchor's `commit_status` transitions from
   *  `'awaiting_approval'` to `'failed'`; the run is terminal. */
  denyRun(checkpoint: Checkpoint, context: PreflightAskContext): Promise<void>;
}

// ────────────────────────────────────────────────────────────────
// The flow
// ────────────────────────────────────────────────────────────────

/** The three components of a preflight `notification.ask`, ready to
 *  pass straight to `PreflightNotifier.ask(...)`. */
export interface PreflightAsk {
  extras?: import('@recued/notification').AskExtras;
  message: NotificationMessage;
  options: readonly AskOption[];
  handler: AskHandlerRef;
}

// ────────────────────────────────────────────────────────────────
// Ask-body vocabulary — the gate's words, in the owner's language
// ────────────────────────────────────────────────────────────────
//
//  The ask body is not a log line: it is the whole of what the owner has
//  to go on when they decide. Every identifier that appears here has to
//  earn its place by changing an answer, and every internal name has to
//  be spelled out — `risk_tier='write'` names the field the engine reads,
//  not the thing the owner is being asked about. An approval surface the
//  owner skims is an approval surface that approves everything, which is
//  the one failure the gate cannot survive.

/** What each tier MEANS, in consequences. Sourced from the tier's own
 *  definition, not invented per-surface: `Record<RiskTier, …>` is
 *  exhaustive, so a fifth tier fails to compile here rather than
 *  silently rendering as nothing. */
const TIER_CLAUSE: Record<RiskTier, string> = {
  read: 'Your policy gates read actions here',
  write: 'Write actions change data outside Recued',
  admin: 'Admin actions change account settings or access',
  destructive: 'Destructive actions can’t always be undone',
};
/** …and of one whose own name says that it deletes (`nameSaysItDeletes`). ⚠ A newer clause for this level begins with "Destructive
 *  actions" too: clients know by these words that a yes takes a second click (`statedRisk`). */
const DELETE_CLAUSE = 'Destructive actions permanently remove data and cannot be undone';

/** `PreflightAskContext.risk_tier` is a widened `string` (it round-trips
 *  through JSON persistence), so it can NOT index `TIER_CLAUSE` directly —
 *  an unknown tier would resolve to `undefined` and render the word
 *  "undefined" into the sentence the owner is deciding on. Membership is
 *  checked against the tier list itself before the lookup; an unrecognized
 *  tier degrades to no clause at all, never to a broken one. */
const tierClause = (tier: string | undefined, name = ''): string | undefined =>
  tier === 'destructive' && nameSaysItDeletes(name) ? DELETE_CLAUSE
    : tier !== undefined && (RISK_TIERS as readonly string[]).includes(tier)
    ? TIER_CLAUSE[tier as RiskTier]
    : undefined;

/** The write clause for a write that provably stays in Recued — a booking, a
 *  commitment, an event on the local calendar. `TIER_CLAUSE.write` told the
 *  owner those changed data "outside Recued", which is false, and the approval
 *  card repeats this sentence as its consequence line. The proof is
 *  `kernelWriteStaysInRecued`; anything it cannot prove keeps the outside
 *  wording, because a false warning is cheaper than a false reassurance. */
const LOCAL_WRITE_CLAUSE = WRITE_STAYS_IN_RECUED_CLAUSE;
/** The write clause for what a goal suggests about an automation (D-419 §5.12). It changes nothing outside Recued, and to
 *  say that it stays there would be false too: from then on the automation does what it does. */
const AUTOMATION_WRITE_CLAUSE = 'Write actions change your automations';
/** What a yes to a goal's question for the web does (D-419 §5.8): it changes nothing, and somebody else gets to read it. */
const WEB_QUESTION_CLAUSE = 'Questions for the web go to your search service';
/** D-433 — a card with changes that stay in Recued beside one that does not. */
const MIXED_WRITES_CLAUSE = 'Some of these write actions change data outside Recued';

const isArgsRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The arguments of every call this ask covers, or `[]` when any of them is
 *  unknown — a partial list would let one unread call ride on the others'
 *  proof. A batch lists its members; a foreach cover lists its items when it
 *  can; a single hold is the gated step's resolved input, which the engine
 *  records on the checkpoint when it holds a step (`foreach_call` for one item
 *  of a loop). */
const coveredCallArgs = (
  checkpoint: Checkpoint,
  batch: { readonly items: ReadonlyArray<Pick<BatchedApprovalItem, 'args_preview'>> } | undefined,
  cover: PreflightForeachCover | undefined,
): ReadonlyArray<Record<string, unknown>> => {
  const listed = batch?.items ?? cover?.items;
  if (listed !== undefined) {
    const args = listed.map((item) => item.args_preview);
    return args.every(isArgsRecord) ? args : [];
  }
  if (cover !== undefined) return [];
  const item = checkpoint.preflight_context?.foreach_call;
  if (isArgsRecord(item)) return [item];
  const gated = checkpoint.gated_step_id !== undefined
    ? checkpoint.step_state?.[checkpoint.gated_step_id]
    : undefined;
  const input = isArgsRecord(gated) ? gated.input : undefined;
  return isArgsRecord(input) ? [input] : [];
};

/** Why the hold stopped here, as a consequence: what its tier does, or, for a write
 *  `kernelWriteStaysInRecued` proves local, or its host did from the operation's
 *  installed manifest (`stays_in_recued`: a pack's own records), that it stays in
 *  Recued. So for a correction of recorded money, whose tier would have said that it
 *  removes data for good (`kernelWriteKeepsHistory`). The ask and the passive notice both say it, so they never tell the owner
 *  different things about the same hold. */
const heldConsequence = (
  riskTier: string | undefined,
  named: string | undefined,
  args: ReadonlyArray<Record<string, unknown>>,
  checkpoint: Checkpoint,
): string | undefined =>
  (riskTier === 'write' && (checkpoint.preflight_context?.stays_in_recued === true
    || (named !== undefined && kernelWriteStaysInRecued(named, args))))
    || (riskTier === 'destructive' && named !== undefined && kernelWriteKeepsHistory(named))
    ? LOCAL_WRITE_CLAUSE
    : tierClause(riskTier, named === undefined ? undefined : actionNameOrId(named));

/** D-335 slice B — what a held browser click or typing does, on the page the
 *  Bridge read while the run was held (`preflight_context.browser_target`):
 *  "On “Inbox” (mail.google.com), this clicks the button “Send”. A click cannot
 *  be undone." The owner approves the element the page shows, never the one a
 *  model described, and for typing reads the whole text, which is how a page
 *  that steered the model into sending something out is caught. Read
 *  defensively: the target round-trips through JSON, and an older binary may
 *  have written none.
 *
 *  ⛔ NO INDENTED `Label: value` LINE: the approval card reads one as an
 *  operation argument. The typed text goes on its own line as one quoted
 *  string, newlines escaped, so nothing in it can become a line of its own. */
const BROWSER_DOING: Readonly<Record<string, 'clicks' | 'types into'>> = {
  'dom-click': 'clicks',
  'dom-write': 'types into',
};

/** D-423 P3b — where a number the held browser write types came from, a sentence a line, below what the write does, and what
 *  the email of a sign-in code says around it. The server's words, with an email's in them, so each stays one line. */
const typedFromLines = (typed: TypedFrom | undefined): string =>
  (typed === undefined ? '' : [...typed.sources.flatMap(({ words, says }) => [words, ...(says !== undefined ? [`The email says: “${says}”`] : [])]),
    ...(typed.why !== undefined ? [typed.why] : [])].map(oneLine).join('\n'));

const heldBrowserLine = (
  named: string | undefined,
  target: unknown,
  args: Record<string, unknown> | undefined,
  codeStep?: number,
): string | undefined => {
  // Slice C — an opened page has no element yet: the ask shows the whole
  // address, which is what can carry the owner's data to a site.
  if (named === 'dom-open') {
    return typeof args?.address === 'string'
      ? `This opens a new tab in your browser at this address:\n${JSON.stringify(args.address)}`
      : undefined;
  }
  if (named === 'dom-act') return heldBrowserSteps(target, args, codeStep);
  // D-335 slice U — a click call with a key presses that key in the element instead.
  const key = named === 'dom-click' && typeof args?.key === 'string' && args.key.trim() !== ''
    ? parseBridgeKey(args.key)?.name ?? oneLine(args.key) : undefined;
  const doing: string | undefined = key !== undefined ? `presses ${key} in`
    : named !== undefined && Object.hasOwn(BROWSER_DOING, named) ? BROWSER_DOING[named] : undefined;
  if (doing === undefined || target === null || typeof target !== 'object') return undefined;
  const read = target as Record<string, unknown>;
  if (typeof read.site !== 'string') return undefined;
  const quoted = (text: string) => `“${text}”`;
  let head: string;
  if (typeof read.unread === 'string') {
    const element = typeof args?.ref === 'string' ? `ref ${args.ref}`
      : typeof args?.selector === 'string' ? quoted(args.selector) : 'an element';
    // A call on every site (the Browser Toolkit's) names none until the page is read.
    const where = read.site !== '' ? `On ${read.site}` : 'In your browser';
    head = `${where}, this ${doing} ${element}. It could not be shown here: ${read.unread.replace(/\.$/, '')}.`;
  } else if (read.site !== '' && typeof read.title === 'string' && typeof read.role === 'string'
    && typeof read.label === 'string') {
    const page = read.title !== '' ? `${quoted(read.title)} (${read.site})` : read.site;
    const element = read.label !== '' ? `the ${read.role} ${quoted(read.label)}` : `a ${read.role}`;
    head = `On ${page}, this ${doing} ${element}.`;
  } else {
    return undefined;
  }
  if (key !== undefined) return `${head} What the key does there cannot be undone.`;
  if (doing === 'clicks') return `${head} A click cannot be undone.`;
  if (typeof args?.value !== 'string') return head;
  if (read.protected !== false || typeof read.unread === 'string') {
    return `${head} The text is not shown here, ` + (read.protected === true
      ? 'because the field is for a password, a sign-in code or a card.'
      : 'because the field could not be read to tell whether it is for a password.');
  }
  const submit = typeof args.submit_selector === 'string' && args.submit_selector !== ''
    ? '\nIt then presses Enter to send it.' : '';
  // D-335 slice N — then the suggestion it picks, by the text the model gave.
  const picks = typeof args.pick === 'string' && args.pick.trim() !== ''
    ? `\nIt then picks “${oneLine(args.pick)}” from its suggestions.` : '';
  return `${head} The text:\n${JSON.stringify(args.value)}${submit}${picks}`;
};

/** D-335 slice J — what a held sequence (`core.dom.act`) does, step by step, on the page the
 *  Bridge read while the run was held: each element as the page names it, each typed text in full
 *  on its own line, quoted, except what goes into a field for a password, a sign-in code or a
 *  card, which is not shown:
 *
 *    On “Sign in” (example.com), this does 3 steps in your browser, in order:
 *    1. Types into the text box “Email”:
 *    "me@example.com"
 *    2. Types into the password box “Password”, then sends its form. The text is not shown here …
 *    3. …
 *    A click or a sent form cannot be undone. It stops at the first step that does not work.
 *
 *  Slice X — a batch whose steps name their tabs is listed under each tab, as the hold read it
 *  (`HeldBrowserStep.on`): "On “Wikipedia” (en.wikipedia.org):", or for a tab it opens, "In a new
 *  tab at …" with the address in full, as Open a web page's ask shows it. A step on the page as a
 *  whole (a read, a scroll, going to an address, back, a reload, closing the tab) names no element.
 *
 *  Undefined when the steps and what was read do not line up, so the ask says nothing it cannot
 *  stand behind. ⛔ Every name on a line goes through `oneLine`: a selector is the model's, a
 *  label the page's, and either could otherwise write a line of its own. */
/** D-335 slice AQ — a file's size as an ask says it. */
const fileSizeSaid = (bytes: number): string => (bytes < 1_000 ? `${String(bytes)} bytes`
  : bytes < 1_000_000 ? `${String(Math.round(bytes / 1_000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** `codeStep` (D-423 P3c): the step whose sign-in code the question offers from its email. */
const heldBrowserSteps = (target: unknown, args: Record<string, unknown> | undefined, codeStep?: number): string | undefined => {
  if (target === null || typeof target !== 'object') return undefined;
  const read = target as Record<string, unknown>;
  const parsed = parseBrowserActSteps(args?.steps, { page: args?.page });
  if (!parsed.ok || typeof read.site !== 'string' || !Array.isArray(read.steps)
    || read.steps.length !== parsed.steps.length) return undefined;
  const quoted = (text: string) => `“${oneLine(text)}”`;
  // Slice X — the steps under their tabs, when the batch names its tabs.
  const byTab = browserActNamesTabs(parsed.steps);
  const tabHeading = (on: unknown): string | undefined => {
    if (on === null || typeof on !== 'object') return undefined;
    const tab = on as Record<string, unknown>;
    if (typeof tab.opens === 'string') return `In a new tab at ${JSON.stringify(oneLine(tab.opens))}:`;
    if (typeof tab.site !== 'string') return undefined;
    return typeof tab.title === 'string' && tab.title !== '' && tab.site !== ''
      ? `On ${quoted(tab.title)} (${oneLine(tab.site)}):` : tab.site !== '' ? `On ${oneLine(tab.site)}:` : undefined;
  };
  const lines: string[] = [];
  let heading: string | undefined;
  let acts = false;
  for (const [index, step] of parsed.steps.entries()) {
    const seen = read.steps[index] as Record<string, unknown> | null;
    if (seen === null || typeof seen !== 'object') return undefined;
    if (byTab) {
      const on = tabHeading(seen.on);
      if (on !== undefined && on !== heading) {
        lines.push(on);
        heading = on;
      }
    }
    const n = `${index + 1}.`;
    if (step.do === 'wait') {
      const wait = step.url_includes !== undefined ? `Waits for the address to contain ${quoted(step.url_includes)}.`
        : step.selector === undefined ? `Waits ${step.seconds} seconds.`
          : `Waits for ${quoted(step.selector)} to ${step.until === 'gone' ? 'go' : 'show'}.`;
      lines.push(`${n} ${wait}`);
      continue;
    }
    // Slice X — the steps on the page as a whole.
    if (step.do === 'data') {
      lines.push(`${n} Processes retained browser data on the server, without changing the page.`);
      continue;
    }
    if (step.do === 'table') {
      lines.push(`${n} Reads the table ${quoted(step.ref ?? step.selector ?? '')}.`);
      continue;
    }
    if (step.do === 'read') {
      lines.push(`${n} Reads the page${step.find !== undefined ? `, the part about ${quoted(step.find)}`
        : step.form === 'text' ? ' as text' : ''}.`);
      continue;
    }
    if (step.do === 'collect') {
      acts ||= step.max_pages > 1;
      lines.push(`${n} Collects ${Object.keys(step.fields).map(quoted).join(', ')} from up to ${step.max_pages} pages and `
        + `${step.max_items} items, for at most ${step.max_seconds} seconds. `
        + (step.next === undefined ? 'Reads this page only.' : `Follows same-site links matching ${quoted('text' in step.next ? step.next.text : step.next.selector)}.`));
      continue;
    }
    // Slice AD — a question about the page, which a separate AI answers from its text.
    if (step.do === 'ask') {
      lines.push(`${n} Has a separate AI answer from the page's text: ${quoted(step.question)}.`);
      continue;
    }
    if (step.do === 'go') {
      acts = true;
      lines.push(`${n} Loads this address in the tab:\n${JSON.stringify(step.address)}`);
      continue;
    }
    if (step.do === 'back' || step.do === 'reload' || step.do === 'close') {
      acts = true;
      lines.push(`${n} ${step.do === 'back' ? 'Goes back a page' : step.do === 'reload' ? 'Reloads the page' : 'Closes the tab'}.`);
      continue;
    }
    // D-335 slice AP — a file kept among the owner's files, by its address; it changes nothing on the page.
    if (step.do === 'download' && step.address !== undefined) {
      lines.push(`${n} Saves the file at this address among your files:\n${JSON.stringify(step.address)}`);
      continue;
    }
    const named = 'ref' in step && step.ref !== undefined ? `ref ${oneLine(step.ref)}`
      : 'selector' in step && step.selector !== undefined ? quoted(step.selector)
        // Slice Y — an element named by its text: that text, and the role that narrows it.
        : 'text' in step && step.text !== undefined
          ? `${'role' in step && step.role !== undefined ? `the ${oneLine(step.role)} ` : ''}${quoted(step.text)}` : undefined;
    let element: string;
    let shownNot = false;
    if (typeof seen.unread === 'string') {
      element = `${named ?? 'the page'}, which could not be shown here (${oneLine(seen.unread).replace(/\.$/, '')})`;
    } else if (typeof seen.role === 'string' && typeof seen.label === 'string') {
      element = seen.label !== '' ? `the ${oneLine(seen.role)} ${quoted(seen.label)}` : `a ${oneLine(seen.role)}`;
      shownNot = seen.protected === true;
    } else if (seen.whole_page === true && step.do === 'scroll' && named === undefined) {
      element = 'the page';
    } else {
      return undefined;
    }
    if (step.do === 'scroll') {
      lines.push(`${n} Scrolls ${element} ${step.screen !== undefined ? `to screen ${step.screen}`
        : step.to === 'top' ? 'to the top' : step.to === 'bottom' ? 'to the bottom'
          : step.to === 'previous' ? 'up a screen' : 'down a screen'}.`);
    } else if (step.do === 'hover') {
      lines.push(`${n} Points at ${element}.`);
    } else if (step.do === 'wheel') {
      lines.push(`${n} Uses the mouse wheel ${step.direction} ${step.pixels} CSS pixels over ${element}.`);
    } else if (step.do === 'seek') {
      acts = true;
      lines.push(`${n} Seeks ${element} to ${step.at_seconds} seconds.`);
    } else if (step.do === 'drag') {
      acts = true;
      const drop = isArgsRecord(seen.drop) && typeof seen.drop.role === 'string' && typeof seen.drop.label === 'string'
        ? `the ${oneLine(seen.drop.role)}${seen.drop.label ? ` ${quoted(seen.drop.label)}` : ''}`
        : step.drop.ref !== undefined ? `ref ${oneLine(step.drop.ref)}` : quoted(step.drop.selector);
      lines.push(`${n} Drags ${element} onto ${drop}.`);
    } else if (step.do === 'download') {
      lines.push(`${n} Saves the file ${element} links to among your files.`);
    } else if (step.do === 'upload') {
      // D-335 slice AQ — one of the owner's files leaves for the site: the ask names it as their files do.
      acts = true;
      const which = (ref: string, item: unknown) => {
        const file = isArgsRecord(item) ? item : undefined;
        return typeof file?.filename === 'string' ? `${quoted(file.filename)}${typeof file.size_bytes === 'number'
          ? ` (${fileSizeSaid(file.size_bytes)})` : ''}` : oneLine(ref);
      };
      const known = Array.isArray(seen.files) ? seen.files : [];
      const files = step.files?.map((ref, index) => which(ref, known[index])) ?? [which(step.file!, seen.file)];
      const action = step.delivery === 'drop' ? 'Drops' : 'Puts';
      lines.push(`${n} ${action} your ${files.length === 1 ? 'file' : 'files'} ${files.join(', ')} ${step.delivery === 'drop' ? 'onto' : 'into'} ${element}, for the site to receive.`);
    } else if (step.do === 'click') {
      acts = true;
      lines.push(`${n} ${step.count === 3 ? 'Triple-clicks' : step.count === 2 ? 'Double-clicks' : 'Clicks'} ${element}${step.download_wait === undefined ? ''
        : ` and waits up to ${step.download_wait} seconds to save its generated download`}.`);
    } else if (step.do === 'submit') {
      acts = true;
      lines.push(`${n} Sends the form ${element} is in.`);
    } else if (step.do === 'press') {
      // Slice U — a key, which can send what a field holds as a click on Send would.
      acts = true;
      lines.push(`${n} Presses ${oneLine(step.key)} in ${element}.`);
    } else if (step.secret !== undefined) {
      // Slice Z — a secret is never in the step, so never in the ask: Recued types it when the step runs.
      acts ||= step.submit === true;
      lines.push(`${n} Types your ${step.secret} into ${element}${step.submit === true ? ', then sends its form' : ''}. `
        + (step.secret === 'sign-in code' ? codeStep === index + 1 ? 'It is the one that came by email.' : 'Recued asks you for it when the step runs.'
          : 'Recued types the one you saved for this field on this site, or asks you for it when the step runs.'));
    } else {
      // Slice L — then the suggestion it picks, by its text, which the ask names as the model gave it.
      const picks = step.pick !== undefined ? `, then picks ${quoted(step.pick)} from its suggestions` : '';
      const sends = step.submit === true ? (picks !== '' ? ' and sends its form' : ', then sends its form') : '';
      acts ||= step.submit === true || step.pick !== undefined || step.delivery === 'paste';
      const verb = step.delivery === 'paste' ? 'Pastes' : 'Types';
      // An element that could not be read may be a password field: its text is not shown.
      lines.push(shownNot || typeof seen.unread === 'string'
        ? `${n} ${verb} into ${element}${picks}${sends}. The text is not shown here, `
          + (shownNot ? 'because the field is for a password, a sign-in code or a card.'
            : 'because the field could not be read to tell whether it is for a password.')
        : `${n} ${verb} into ${element}${picks}${sends}:\n${JSON.stringify(step.value)}`);
    }
  }
  const page = typeof read.title === 'string' && read.title !== '' && read.site !== ''
    ? `${quoted(read.title)} (${read.site})` : read.site;
  const where = !byTab && page !== '' ? `On ${page}, this` : 'This';
  const count = parsed.steps.length;
  return `${where} does ${count} step${count === 1 ? '' : 's'} in your browser, in order:\n${lines.join('\n')}\n`
    + `${acts ? 'A click or a sent form cannot be undone. ' : ''}It stops at the first step that does not work.`;
};

/** D-410 slice 4a, part 2 — a stored hold's source is an AI automation's. Read defensively: stored JSON. */
const isAiAutomationSource = (source: unknown): boolean =>
  typeof source === 'object' && source !== null && aiAutomationOf(source as ExecutionSource) !== undefined;

/** D-410 slice 4b — the longest name an ask says: a Chat titled by a long subject is cut, never the ask. */
const AI_AUTOMATION_NAME_MAX = 120;

/** D-410 slice 4b — the names an AI automation's held call recorded (`ai_automation_names`): its automation and its
 *  case's Chat, each on one line and cut to {@link AI_AUTOMATION_NAME_MAX}. Read defensively: stored JSON, and a Chat's
 *  title can be an email's subject, which its sender wrote. */
const aiAutomationNamesOf = (checkpoint: Checkpoint): { readonly automation?: string; readonly case_chat?: string } => {
  const names: unknown = checkpoint.preflight_context?.ai_automation_names;
  if (names === null || typeof names !== 'object' || Array.isArray(names)) return {};
  const read = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const line = oneLine(value);
    if (line === '') return undefined;
    return line.length > AI_AUTOMATION_NAME_MAX ? `${line.slice(0, AI_AUTOMATION_NAME_MAX - 1).trimEnd()}…` : line;
  };
  const { automation, case_chat } = names as { automation?: unknown; case_chat?: unknown };
  const automationName = read(automation);
  const caseChat = read(case_chat);
  return {
    ...(automationName !== undefined ? { automation: automationName } : {}),
    ...(caseChat !== undefined ? { case_chat: caseChat } : {}),
  };
};

/** D-329 — who proposed a held Tier-1 write, in the owner's words: their own chat in the
 *  app, their own chat on a messenger, one of their scheduled prompts (D-341 B3), or an AI agent
 *  (an AI app, or anyone acting under a contract; a door's starter is named on its own line,
 *  `startedByPhrase`). The owner reads it on a phone or in Telegram, away from the conversation,
 *  so the chat is named. D-410 slice 4a, part 2: or one of their AI automations. */
const tier1Proposer = (source: unknown, automationName?: string): string => {
  const s = source as { channel?: unknown; actor?: unknown; vendor?: unknown; prompt_schedule?: unknown } | null | undefined;
  if (s?.channel === 'schedule' && s.actor === 'system' && s.prompt_schedule !== undefined) return 'Your scheduled prompt';
  // D-410 slice 4b — by its name too, as the owner named it: an owner with two automations reads whose ask it is.
  if (isAiAutomationSource(source)) return automationName !== undefined ? `Your AI automation “${automationName}”` : 'Your AI automation';
  // D-419 slice 3 — a goal of the owner's: which one is a row of the ask's own (`ai_automation_rows`).
  if (isGoalTurnSource(source)) return 'Your goal';
  if (s?.actor !== 'user_self') return 'An AI agent';
  // D-343 (the owner's day audit, 2026-11-15) — the AI in the chat proposes it, not the chat.
  if (s.channel === 'chat') return 'The AI in your chat';
  if (s.channel !== 'messenger' || typeof s.vendor !== 'string') return 'An AI agent';
  if (s.vendor === MAIL_CHAT_DOOR_VENDOR) return 'The AI in your email chat';
  const name = getMessengerVendorDeclaration(s.vendor)?.display_name;
  return name !== undefined ? `The AI in your ${oneLine(name)} chat` : 'The AI in your chat';
};

/** D-329 — a held Tier-1 tool call (`Checkpoint.raw_op.tier1_tool`): its tool, its switch
 *  title in the owner's words ("Add a calendar event"), who proposed it, the arguments it
 *  would run with, and why it was held, judged by the kernel op the tool writes with. Read
 *  off the checkpoint, so a boot re-raise words it the same. */
const tier1HoldOf = (checkpoint: Checkpoint, riskTier: string | undefined) => {
  const tool = checkpoint.raw_op?.tier1_tool;
  if (tool === undefined) return undefined;
  const args = checkpoint.raw_op!.op_args;
  const title = oneLine(tier1CallTitle(tool, args, checkpoint.preflight_context?.value_labels) ?? tool);
  return {
    tool,
    // The kind of thing a work tool adds or changes, so the owner reads "Change a thing you
    // own", not "Change a task, note or more". 2026-12-16 (D-342 §81) — and what its record is, by the names its
    // ask was given: "Mark a milestone reached".
    title,
    proposer: tier1Proposer(checkpoint.raw_op!.execution_source, aiAutomationNamesOf(checkpoint).automation),
    args,
    clause: riskTier !== 'write' ? tierClause(riskTier, title)
      : tool === GOAL_SUGGEST_TOOL ? AUTOMATION_WRITE_CLAUSE : tool === GOAL_LOOK_UP_TOOL ? WEB_QUESTION_CLAUSE : tier1WriteStaysInRecued(tool, args) ? LOCAL_WRITE_CLAUSE : tierClause(riskTier),
  };
};
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** D-343 (the owner, 2026-11-14: "the approval message can be more human friendly") — why a held AI
 *  tool call waits, in a message's plain words. The card's own line stays the tier's clause. */
const PLAIN_CLAUSES = new Map<string, readonly [string, string]>([
  [LOCAL_WRITE_CLAUSE, ['This changes your data in Recued', 'These change your data in Recued']],
  [AUTOMATION_WRITE_CLAUSE, ['This changes your automations', 'These change your automations']],
  [WEB_QUESTION_CLAUSE, ['This goes to your search service', 'These go to your search service']],
  [TIER_CLAUSE.write, ['This changes data outside Recued', 'These change data outside Recued']],
  [MIXED_WRITES_CLAUSE, ['This changes data outside Recued', 'Some of these change data outside Recued']],
  [TIER_CLAUSE.admin, ['This changes account settings or access', 'These change account settings or access']],
  [DELETE_CLAUSE, ['This permanently removes data and cannot be undone', 'These permanently remove data and cannot be undone']],
  [TIER_CLAUSE.destructive, ['This can’t always be undone', 'These can’t always be undone']],
  [TIER_CLAUSE.read, ['Your policy asks before this read', 'Your policy asks before these reads']],
]);
/** `goesUnlessStopped` (D-410 slice 10): the notice of a call that goes on its own says what the call changes and no
 *  more. It waits for no yes, and with nothing to say of what it changes, it says nothing. */
const plainHeldLine = (clause: string | undefined, many: boolean, goesUnlessStopped = false): string => {
  const words = clause !== undefined ? PLAIN_CLAUSES.get(clause) : undefined;
  if (goesUnlessStopped) return words !== undefined ? `${words[many ? 1 : 0]}.` : '';
  return `${words !== undefined ? words[many ? 1 : 0] : 'Recued asks you first'}, so ${many ? 'they wait' : 'it waits'} for your yes.`;
};
/** One held call's details as a message lists them: the record by its name alone ("Call the
 *  plumber", not "Task: Call the plumber"), then any other detail as the card shows it.
 *  2026-12-16 (D-342) — "as the card shows it" by name too: "Ended as: Reached", where it printed the bare key
 *  ("ended_as: Reached"); a record's own name keeps its key, which the line drops. */
const plainItemParts = (args: Readonly<Record<string, unknown>>, labels: ApprovalValueLabels | undefined, value_max?: number): string[] => {
  if (Object.keys(args).length === 0) return [];
  const words = (label: string): string => isTier1RecordLabel(label) ? label : tier1DetailLabel(label);
  return renderBatchItemsBlock([{ summary: '', args_preview: args }], labels, undefined, words, value_max).split('\n')
    .map((line) => line.trim()).filter((line) => line.length > 0)
    .map((line) => {
      const at = line.indexOf(': ');
      return at > 0 && isTier1RecordLabel(line.slice(0, at)) ? line.slice(at + 2) : line;
    });
};

/** D-433 — a card's changes, one line each: what it does, then all it writes. */
const cardLines = (items: readonly ListedCall[], labels: ApprovalValueLabels | undefined, value_max?: number): string =>
  items.map((item, i) => {
    const parts = plainItemParts(item.args_preview as Record<string, unknown>, labels, value_max);
    return `\n  ${String(i + 1)}. ${item.summary}${parts.length === 0 ? '' : `: ${parts.join(' · ')}`}`;
  }).join('');

/** The origin unit, in words. `turn` / `burst` / `fire` / `run` are the
 *  aggregation-key vocabulary (`deriveOriginUnit`) — precise internally,
 *  meaningless to a reader, and "3 pending actions in this burst" is not
 *  a sentence anyone can act on. Exhaustive over the closed list. */
const UNIT_PHRASE: Record<OriginUnitKind, string> = {
  turn: 'this chat turn',
  burst: 'this agent request',
  fire: 'this automatic run',
  run: 'this run',
};

/** Render a millisecond TTL for the ask body — whole days from two on, whole hours when round,
 *  else whole minutes (sub-minute TTLs round up to 1 min; the rendering is
 *  advisory, the enforced bound is `expiry_at`). */
const renderTtl = (ttl_ms: number): string => {
  if (ttl_ms >= 2 * 86_400_000 && ttl_ms % 86_400_000 === 0) return `${ttl_ms / 86_400_000} days`;
  if (ttl_ms >= 3_600_000 && ttl_ms % 3_600_000 === 0) {
    const h = ttl_ms / 3_600_000;
    return `${h} hour${h === 1 ? '' : 's'}`;
  }
  const m = Math.max(1, Math.round(ttl_ms / 60_000));
  return `${m} minute${m === 1 ? '' : 's'}`;
};

/** One line of the open-grant block, whatever it holds: a fixed value is
 *  whatever the model typed, so a line break in it could otherwise write lines,
 *  or a paragraph, of the block's own. */
/** On one line, with what it hides said in front (2026-12-25, `unseen-letters.ts`): an AI's words stand in most of these. */
const oneLine = (text: string): string => withUnseenSaid(text).replace(/\s+/g, ' ').trim();

/** One preview value, parsed back from the JSON the walk rendered it as.
 *  `undefined` when it is not whole JSON: the walk clips a long value. */
const parsePreviewValue = (value: string): unknown => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
};

/** Whether a fixed value carries nothing: unset, blank, or an empty list or
 *  object. Such a value is still fixed, so it is still named, on one line. */
const isEmptyPreviewValue = (value: string): boolean => {
  const parsed = parsePreviewValue(value.trim());
  if (parsed === null) return true;
  if (typeof parsed === 'string') return parsed.trim() === '';
  if (Array.isArray(parsed)) return parsed.length === 0;
  return parsed !== undefined && typeof parsed === 'object' && Object.keys(parsed).length === 0;
};

/** A fixed value as a person reads it: text without its quotes and a list
 *  comma-joined. A text that would read as another value (`"null"`, `"0"`)
 *  keeps its quotes, and a clipped value stays as the walk rendered it. */
const readablePreviewValue = (value: string): string => {
  const parsed = parsePreviewValue(value);
  const plain = (v: unknown): string | undefined =>
    typeof v === 'string'
      ? parsePreviewValue(v) === undefined ? v : JSON.stringify(v)
      : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined;
  if (Array.isArray(parsed)) {
    const items = parsed.map(plain);
    return items.every((item): item is string => item !== undefined) ? items.join(', ') : value;
  }
  return plain(parsed) ?? value;
};

/** What a varying root follows, in words. Anything else names its class. */
const VARYING_SOURCE: Readonly<Record<string, string>> = {
  context_event: 'the event that started the run',
  connection: 'the connected account',
  stored_user: 'a record you saved',
  door_submission: 'what the visitor submitted',
};

/** D-177 P5b (N.11 rule 7) — the open-grant confirm block: what "Allow this
 *  session" lets happen without asking, said as what stays fixed and what may
 *  change. Every clause maps onto an enforced bound: the use budget
 *  (`max_uses`), the lifetime (`expiry_at`), the tool (the recipe and
 *  operation binding), the fixed values (the projection's pinned roots and
 *  derived pins) and the values that may change (its clean roots).
 *
 *  ⛔⛔ THE LIST IS COMPLETE OR IT SAYS IT IS NOT. It read "pinned attachments =
 *  [] … pinned references = []" for a held mail send and stopped: the preview
 *  was cut at 12 lines before the empty values were hidden, so `to` and the
 *  sending mailbox, fixed all the same, never showed (live, 2026-10-19). The
 *  owner asked whether "from/to is never in the picture". Now every fixed value
 *  is named: those with a value first, one per line; the empty ones together on
 *  one line; and a cut says how many it left out.
 *
 *  ⚠ "- " AT THE LEFT MARGIN, NEVER AN INDENTED `key: value`. The approval card
 *  reads every indented `key: value` line as an argument of the call
 *  (`projectGeneratedApprovalAsk`); these lines are about the grant.
 *
 *  ⛔ IN THE OWNER'S WORDS (owner, 2026-10-19). It read "lets mail-send run …",
 *  `sender_mail_instance = …` and "these stay empty: in_reply_to, …": an action
 *  id and field names the rows above it had already put into words. `actor` is
 *  who goes ahead (`grantActor`), and each field is named as the rows name it
 *  (`approvalFieldLabel`). */
const renderOpenGrantBlock = (
  offer: { ttl_ms: number; max_uses: number },
  preview: PreflightAskContext['open_projection_preview'],
  actor: string,
  opts: {
    readonly valueLabels?: unknown;
    readonly heldArgs?: Record<string, unknown>;
  } = {},
): string => {
  const fixedSet: string[] = [];
  const fixedEmpty: string[] = [];
  for (const { label, value } of preview?.pinned ?? []) {
    if (isEmptyPreviewValue(value)) {
      fixedEmpty.push(oneLine(approvalFieldLabel(label)));
      continue;
    }
    // A mailbox reads as its address, as it does in the argument lines.
    const known = approvalValueLabel(opts.valueLabels, label, parsePreviewValue(value));
    fixedSet.push(`- ${oneLine(approvalFieldLabel(label))}: ${oneLine(known ?? readablePreviewValue(value))}`);
  }
  // Where a value comes from, in words. The template path it is read through is
  // engine detail, and the card's technical bits keep the call's inputs.
  const varying = (preview?.varying ?? []).map(({ label, origin }) => {
    const [path] = label.split(' ← ');
    const source = Object.hasOwn(VARYING_SOURCE, origin) ? VARYING_SOURCE[origin]! : origin;
    return oneLine(`- ${approvalFieldLabel(path!)} follows ${source}`);
  });
  const capped = (lines: readonly string[], noun: string): string[] =>
    lines.length <= OPEN_PREVIEW_MAX_LINES
      ? [...lines]
      : [...lines.slice(0, OPEN_PREVIEW_MAX_LINES), `- and ${lines.length - OPEN_PREVIEW_MAX_LINES} more ${noun}`];

  const lines: string[] = [...capped(fixedSet, 'fixed inputs')];
  if (fixedEmpty.length > 0) lines.push(`- these stay empty: ${fixedEmpty.join(', ')}`);
  lines.push(...capped(varying, 'inputs that may change'));

  // Every other input of the call may change from one run to the next: the
  // grant fixes only the inputs that decide where it goes.
  const guarded = new Set(
    [...(preview?.pinned ?? []), ...(preview?.varying ?? [])]
      .map(({ label }) => label.split(' ← ')[0]!.split('.')[0]!),
  );
  const free = opts.heldArgs !== undefined
    ? Object.keys(opts.heldArgs).filter((key) => !guarded.has(key)).sort().map(approvalFieldLabel)
    : [];

  const uses = `up to ${offer.max_uses} more time${offer.max_uses === 1 ? '' : 's'}`;
  const opening = oneLine(`'Allow this session' lets ${actor} ${uses} within ${renderTtl(offer.ttl_ms)} `
    + 'without asking you, as long as '
    + (lines.length > 0 ? 'these stay exactly as they are now:' : 'its inputs stay exactly as they are now.'));
  const closing = lines.length === 0
    ? ''
    : free.length > 0
      ? `\nThese may change from one run to the next: ${oneLine(free.join(', '))}. A change to anything above asks you again.`
      : '\nA change to anything above asks you again.';
  return [opening, ...lines].join('\n') + closing;
};

/** D-336 (spec §52) — at most this many of a held call's rows go in its ask, the rest by count:
 *  its card shows them all. */
const HELD_DETAILS_MAX_ROWS = 12;
/** …each value this long at least, and longer where the message has room: the card shows it whole. */
const HELD_DETAIL_VALUE_CLIP = 200;
/** D-409 ruling 9 (the owner, 2026-11-28: *"using 4096 will cover most cases and more convinient for users"*) — a value
 *  is shown in a message up to this many characters, and never so far that the whole message passes
 *  `ASK_MESSAGE_TEXT_BUDGET`: Telegram's transport would cut its middle, and every line after the value. An AI's alone at
 *  first, and every value since 2026-12-23. */
const LONG_VALUE_IN_MESSAGE_MAX = 4_096;
/** …and of several calls each value this long at least, as the card's text lists them. */
const LIST_VALUE_AT_LEAST = 96;
/** What a clipped value says of the rest. */
const VALUE_REST = ' (the rest in Recued)';
/** Room kept in a Telegram message for the link line a reminder of the ask adds (`ui_link_url`). */
const MESSAGE_LINK_RESERVE = 160;
/** D-409 ruling 9 — the longest an ask's message may be in Telegram, the channel it is sized to: the Telegram
 *  transport's own budget (`TELEGRAM_TEXT_BUDGET`, `@recued/transport`; a backend test holds the two equal). */
export const ASK_MESSAGE_TEXT_BUDGET = 4_096 - 96;
/** What an ask may say in a message, its title, a blank line and its text together, leaving room for a reminder's link. */
export const ASK_MESSAGE_ROOM = ASK_MESSAGE_TEXT_BUDGET - MESSAGE_LINK_RESERVE;

/** A single held call's recorded rows (`preflight_context.held_details`) as its ask's lines.
 *  Read defensively: they are stored JSON, and display only.
 *
 *  ⛔ FLUSH-LEFT `- ` LINES, NOT THE INDENTED ARGUMENT LINES A BATCH LISTS. The approval card
 *  reads an indented `  key: value` line as an argument the call sent and puts it in its
 *  technical bits (`projectGeneratedApprovalAsk`, `@recued/ui-shared`), and it shows these rows
 *  from the server already. Each value is one line, its whitespace collapsed, so no value can
 *  open a line of its own: a `Reason:` or `Started by:` line, or the question's paragraph. In a
 *  message (`in_lines`) a value keeps its lines, each behind a mark (`markedLines`). */
const renderHeldDetailsBlock = (rows: unknown, clip: number = HELD_DETAIL_VALUE_CLIP, names_folded = false, in_lines = false): string => {
  const lines = askRowLines(rows, Math.max(HELD_DETAIL_VALUE_CLIP, clip), HELD_DETAILS_MAX_ROWS, names_folded, in_lines);
  return lines === '' ? '' : `\n\n${lines}`;
};

/** 2026-12-25 — the lines of a value that has several, for a message: a held reply of four paragraphs was one block in
 *  Telegram, "Hi Ana, Yes, the cottage is dog friendly. Best, Robin". ⛔ The mark stands before every one of them, so that a
 *  line somebody wrote ("Approve?", "- To: …") never reads as the message's own. Undefined for a value of one line. */
const markedLines = (value: string, clip: number): string | undefined => {
  const lines = value.split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/u).map(oneLine)
    .filter((line, at, all) => line !== '' || (at > 0 && all[at - 1] !== ''));
  if (lines.at(-1) === '') lines.pop();
  if (lines.length < 2) return undefined;
  let left = clip;
  const cut = lines.findIndex((line) => (left -= line.length) < 0);
  if (cut !== -1) lines.splice(cut, Infinity, `${lines[cut]!.slice(0, Math.max(0, left + lines[cut]!.length - 1))}…${VALUE_REST}`);
  return lines.map((line) => `│ ${line}`.trimEnd()).join('\n');
};

/** Rows as lines, each value cut at `clip` and then saying where the rest is, the first `max_rows` of them and then how
 *  many more. 2026-12-24 — a row the card keeps under "The technical bits" (`detail`) is no line: how an AI automation's
 *  grid decided goes unsaid, and a value the call sends (`names_folded`) is named with the others in one line. */
const askRowLines = (rows: unknown, clip: number, max_rows: number, names_folded = false, in_lines = false): string => {
  if (!Array.isArray(rows)) return '';
  const folded = new Set<string>();
  const said = rowsWithUnseenSaid(rows.flatMap((row: unknown) => {
    if (row === null || typeof row !== 'object') return [];
    const { label, value, detail } = row as { label?: unknown; value?: unknown; detail?: unknown };
    return typeof label === 'string' && typeof value === 'string' ? [{ label, value, detail }] : [];
  }));
  // What a value hides comes first, so that "and 3 more" never means it.
  const hides = said.filter(({ label }) => isUnseenRowLabel(label));
  const lines = [...hides, ...said.filter((row) => !hides.includes(row))].flatMap((row) => {
    const { label, value, detail } = { detail: undefined, ...row };
    const shownLabel = oneLine(askDetailLabel(label));
    if (detail === true) {
      if (shownLabel !== '') folded.add(shownLabel);
      return [];
    }
    const shownValue = oneLine(value);
    if (shownLabel === '' || shownValue === '') return [];
    const marked = in_lines ? markedLines(value, clip) : undefined;
    return [marked !== undefined ? `- ${shownLabel}:\n${marked}` : `- ${shownLabel}: ${shownValue.length > clip ? `${shownValue.slice(0, clip - 1)}…${VALUE_REST}` : shownValue}`];
  });
  const more = lines.length - max_rows;
  return [...lines.slice(0, max_rows), ...(more > 0 ? [`- and ${more} more in Recued`] : []),
    ...(names_folded && folded.size > 0 ? [`- ${internalReferencesLine([...folded])}`] : [])].join('\n');
};

/** Rows in the `room` a message has left for them: each value at the greatest length at which they all fit, a cut one
 *  saying where the rest is. */
const rowLinesWithin = (rows: unknown, room: number, in_lines = false): string => {
  const at = (clip: number): string => askRowLines(rows, clip, HELD_DETAILS_MAX_ROWS, true, in_lines);
  return at(greatestThatFits(HELD_DETAIL_VALUE_CLIP, LONG_VALUE_IN_MESSAGE_MAX, (clip) => at(clip).length <= room));
};

/** The greatest length that still fits; the least one where none does. */
const greatestThatFits = (least: number, most: number, fits: (length: number) => boolean): number => {
  while (least < most) {
    const length = Math.ceil((least + most) / 2);
    if (fits(length)) least = length;
    else most = length - 1;
  }
  return least;
};

/** D-402 ruling 19 — the rows of the question before a run, as lines of its text: whole, or what fits in a message's `room`. */
export const runQuestionRowLines = (rows: unknown, room?: number): string => (room === undefined ? askRowLines(rows, Infinity, Infinity, true) : rowLinesWithin(rows, room, true));

/** What "Allow this session" lets happen when the grant is EXACT, or a raw op's,
 *  which is exact too: the same call again, inputs and all. Only the open grant
 *  had a sentence (`renderOpenGrantBlock`), so for these the button said nothing
 *  about what it allows (owner, 2026-10-19). Opens the way the open block does,
 *  so the #approvals card shows it and the pop-up leaves it out
 *  (`splitSessionGrantTerms`). In the owner's words, like the open block. */
const renderExactGrantBlock = (offer: { ttl_ms: number; max_uses: number }, actor: string): string =>
  oneLine(`'Allow this session' lets ${actor} up to ${offer.max_uses} more `
    + `time${offer.max_uses === 1 ? '' : 's'} within ${renderTtl(offer.ttl_ms)} without asking you, `
    + 'but only exactly as it is now, with every detail the same.')
  + '\nAny change asks you again.';

/** D-335 slice F — what the two site answers on a held browser write let happen. Its own
 *  paragraph right before the question, like the grant blocks, but not one the card takes
 *  out (`splitSessionGrantTerms` takes only "'Allow this session' lets …"): every surface
 *  shows it, since "Always allow" does not end by itself. */
const renderBrowserPassBlock = (offer: BrowserPassOffer): string => {
  const { upload, site } = offer.key;
  if (upload) {
    const where = offer.key.browser ? ' in the selected browser' : '';
    // Begin with the exact label so the shared card also shows these
    // terms beside a condensed review, where the full message is folded.
    const terms = optionsForBrowserPass(offer).map(option => {
      const label = '“' + option.label + '” ';
      if (option.id === UPLOAD_JOB_OPTION) return label + 'covers files this app can read until its job ends or one hour after it started.';
      if (option.id === UPLOAD_FOLDER_OPTION && upload.kind === 'folder') {
        return label + 'covers saved copies from “' + browserUploadFolder(upload) + '”, excluding subfolders.';
      }
      return label + 'covers all files the app can read now or later, without asking again.';
    });
    return oneLine(terms.join(' ') + ' These permissions apply to ' + site + where
      + ', including other accounts on that site. End them in Contracts.');
  }
  // D-423 P3b — for a sign-in code the one answer is for its sender's codes on this site.
  if (offer.key.code_from !== undefined) {
    return oneLine(`“${browserPassOptions(offer.host, { code_from: offer.key.code_from })[0]!.label}” lets `
      + `${offer.key.principal.kind === 'owner_chat' ? 'your chats' : 'this AI app'} type sign-in codes from this sender on `
      + `${offer.host} without asking, until you end it under Contracts.`);
  }
  const acts = browserPassActsOf(offer.key);
  const everywhere = offer.key.principal.kind === 'owner_chat' ? 'in all your chats' : 'for this AI app';
  // D-402 (2026-11-23) — the narrowest, first, as its button is: an AI app's job ends when the app ends it, starts
  //   another, or an hour after it began.
  return oneLine((browserPassOffersJob(offer) ? `“Allow on ${offer.host} until this job ends” stops asking about ${acts} `
      + 'for the rest of the job this AI app started: until it ends the job, or an hour after the job began. ' : '')
    + `“Allow on ${offer.host} for this session” stops asking about ${acts} in this `
    + `conversation, for up to ${renderTtl(BROWSER_PASS_SESSION_TTL_MS)}. “Always allow on ${offer.host}” stops `
    + `asking about them ${everywhere}, until you end it under Contracts.`
    // D-402 slice H4d — a pass for a recipe that names its browsers is the browser's it was granted in.
    + (offer.key.browser !== undefined ? ` ${browserPassOffersJob(offer) ? 'All three are' : 'Both are'} for ${offer.browser_name !== undefined ? `“${offer.browser_name}”`
      : 'the browser it runs in'} alone: in another browser, each still asks.` : '')
    // D-341 slice A — and, from the owner's own chat, the switch below its input.
    + (browserPassOffersRequest(offer) ? ' “Don’t ask about browser actions in this chat” stops asking about any of '
      + `them, on any site, in this conversation, until you turn it off below the chat's input, for up to `
      + `${renderTtl(BROWSER_REQUEST_PASS_TTL_MS)}.` : ''));
};

/** Render a byte count as a size a reader can act on.
 *
 *  ⚠ `104857600` is a number the reader has to do arithmetic on before it means
 *  anything, and an approval surface that makes the owner compute the blast
 *  radius has not stated it. Binary units (the ceiling is 512 MiB, and calling
 *  that "537 MB" to match marketing decimals would misreport the actual bound).
 *  Rounded to one decimal below GB — the decision is "is that a lot of my data
 *  leaving", not an invoice. */
/** "WHICH account does this land in" is the first question a reader asks of
 *  any write, and it is the difference between a sandbox and production —
 *  so the connection is named, EXCEPT when naming it a second time is all
 *  the phrase would do. `recued-core/reception-intake.intake.materialize on
 *  reception-intake` spends a clause restating a segment the reader has
 *  already read, and a sentence that repeats itself is a sentence people
 *  learn to skim. Compared against the op id's own segments, so the account
 *  drops out only when it is LITERALLY already on screen: a `hubspot-prod`
 *  connection under a `…/hubspot.deal.update` op is a different string and
 *  survives, which is exactly the sandbox-vs-production case. */
const connectionPhrase = (
  connection: string | undefined,
  named: string | undefined,
): string =>
  // An empty name is no connection: a local program's step (a `cli` op)
  // arrives with `''`, and the ask read "…is waiting for your approval on ."
  connection === undefined || connection === ''
    || (named ?? '').split(/[/.]/).includes(connection)
    ? ''
    : ` on ${connection}`;

/** The title is also the Slack / Telegram / OS notification preview — the
 *  one line a reader is guaranteed to see — so it carries what tells one
 *  queued ask from another. A publisher handle tells them nothing: it is
 *  the same `recued-core/` on every first-party op, and it costs the front
 *  of the line, which is the part that survives truncation on a phone. The
 *  full id stays in the body, which is where identity belongs. */
const titleOperation = (named: string): string =>
  named.slice(named.indexOf('/') + 1);

/** An action inside a sentence, by its name in words, in quotes (the owner, 2026-12-29: "turn them into plain words"). An MCP
 *  server's tool goes by its own name (D-418: the rest of its id is a code, and the connection says which server); what has no
 *  words, by its id. */
const spokenAction = (named: string): string => {
  const words = actionNameFromId(named);
  return madePackTool(named) ?? (words === undefined ? named : `“${words}”`);
};

/** What a title names when it has no words of its own: the operation. D-418 — an MCP server's tool also names its
 *  connection, since two servers can each have a `search`. */
const titleSubject = (named: string | undefined, onConnection: string): string | undefined => {
  const madeTool = named === undefined ? undefined : madePackTool(named);
  return madeTool !== undefined ? `${madeTool}${onConnection}` : named === undefined ? undefined : actionNameFromId(named) ?? titleOperation(named);
};

/** The held recipe's own title, when the run recorded one. Read defensively off
 *  the persisted checkpoint: a missing or malformed value titles the ask by its
 *  operation instead. A raw-op hold has no recipe and no title. */
const recipeTitleOf = (checkpoint: Checkpoint): string | undefined => {
  const title: unknown = checkpoint.preflight_context?.recipe_title;
  // One line, always: it opens the body, and the card reads the lines by position.
  return typeof title === 'string' && title.trim() !== '' ? oneLine(title) : undefined;
};

/** The tier, in the title, in words, and only where it changes the decision: a
 *  write is what an approval usually is, and the body's second line says what
 *  each tier does. Where that line says the write stays in Recued, the title adds
 *  nothing (a correction that keeps its history). Two branches, not a lookup: the
 *  tier is a widened string read back off persisted JSON. */
const tierTitleWords = (tier: string | undefined, clause: string | undefined): string =>
  clause === LOCAL_WRITE_CLAUSE
    ? ''
    : tier === 'destructive'
    ? clause === DELETE_CLAUSE ? ASK_TITLE_CANNOT_BE_UNDONE : ASK_TITLE_NOT_ALWAYS_UNDONE
    : tier === 'admin'
      ? ASK_TITLE_CHANGES_ACCESS
      : '';

/** Recipe ids a person wrote are short (`send-email`, `sync-deals`) and are
 *  left exactly as they are. Ones the pack machinery generates are not:
 *  `reception-intake-review-then-approve-intake-materialize-1` is 56
 *  characters that mostly restate the operation named later in the same
 *  sentence, and it lands in front of every word that decides anything.
 *
 *  ⚠ Clipped MIDDLE-OUT, never from the end. These ids are NUMBERED
 *  (`…-1`, `…-2`) — a tail cut would render two different recipes
 *  identically, which is worse than the length it fixed. Both ends survive,
 *  so the id still names one recipe. */
const RECIPE_ID_CLIP = 44;
const RECIPE_ID_HEAD = 24;
const RECIPE_ID_TAIL = 16;

const clipRecipeId = (recipe_id: string | undefined): string => {
  // `String(...)` rather than a `?? ''` default: an absent recipe id on a
  // recipe-BOUND hold renders "undefined" here, exactly as the template
  // literal this replaced did. Papering it over as an empty string would
  // turn a visible contract violation into a sentence missing a subject.
  const id = String(recipe_id);
  return id.length <= RECIPE_ID_CLIP
    ? id
    : `${id.slice(0, RECIPE_ID_HEAD)}…${id.slice(-RECIPE_ID_TAIL)}`;
};

const formatEgressBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 0) return `${String(bytes)} bytes`;
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Whole numbers stay whole (`5 MB`, not `5.0 MB`); everything else gets one
  // decimal, which is the resolution the decision actually turns on.
  const rendered = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${rendered} ${units[unit]}`;
};

/** D-161 Part B (display) — the owner's words for who STARTED a door-origin run.
 *
 *  The opening sentence reads identically whether the owner typed the request
 *  at a paired device or a stranger posted a public form, and nothing else on
 *  the ask recovers the difference. `preflight_context.origin_actor` is written
 *  ONLY for a door dispatch (the host gates it on `isDoorDispatchSource`), so a
 *  PRESENT value is already the signal; this turns it into a sentence.
 *
 *  ⛔ AN EXPLICIT TWO-BRANCH FUNCTION, NOT A `Record<string, string>` LOOKUP. A
 *  closed vocabulary keyed by a widened string fails OPEN — and worse here,
 *  since the key is read back off persisted JSON: `origin_actor: 'toString'`
 *  would resolve to a function through the prototype. Branching on the two
 *  known members cannot do either.
 *
 *  ⛔ UNKNOWN VALUE ⇒ NO LINE, DELIBERATELY. `origin_actor` is a widened
 *  `string` so that an older binary can never reject a checkpoint — and a
 *  rejected checkpoint is a pending approval the owner loses. The renderer
 *  completes that contract by staying silent rather than printing a bare enum
 *  member at someone deciding whether to approve a real action. */
const startedByPhrase = (actor: string | undefined): string | undefined => {
  if (actor === 'anonymous') {
    return 'someone outside this server, through a public door';
  }
  if (actor === 'contracted_user') return 'an outside AI, through a door you opened';
  return undefined;
};

/** Build the preflight `notification.ask` for one gated run (A.2).
 *
 *  The handler `payload` carries the `checkpoint_id` (the resumable
 *  on-disk identity, per D-158 N.3) plus the `PreflightAskContext`
 *  fields so the durable `on_answer` handler reconstructs the resume /
 *  deny call without re-reading the audit row. JSON-serialisable: the
 *  block persists the payload verbatim, never a closure (D-158 I-4).
 *
 *  D-177 P3 — a context carrying a `session_grant` offer renders the
 *  three-option list (`PREFLIGHT_ASK_OPTIONS_WITH_SESSION`) and persists the
 *  offered bounds on the payload, so the answer mints exactly what the ask
 *  offered even if the cell defaults are tuned while the ask is outstanding.
 *  Absent offer ⇒ the binary ask, byte-identical to pre-P3. */
/** The foreach cover as persisted — read defensively, because a malformed one
 *  must degrade to a single-call ask, never lose the hold. */
export const readForeachCover = (value: unknown): PreflightForeachCover | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { total, items } = value as { total?: unknown; items?: unknown };
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 2) return undefined;
  const listed = Array.isArray(items)
    && items.length === total
    && items.every((item) => item !== null && typeof item === 'object'
      && typeof (item as { summary?: unknown }).summary === 'string'
      && ((item as { args_preview?: unknown }).args_preview === undefined ? Array.isArray((item as { args_brief?: unknown }).args_brief)
        : isArgsRecord((item as { args_preview?: unknown }).args_preview)))
    ? items as PreflightForeachCover['items']
    : undefined;
  return listed !== undefined ? { total, items: listed } : { total };
};

export const buildPreflightAsk = (args: {
  checkpoint: Checkpoint;
  context: PreflightAskContext;
  /** D-410 slice 10 — the words are for the notice of a call that goes on its own unless it is stopped: the message
   *  says what it changes, and not that it waits for a yes. Its title and its closing line are the notice's own. */
  goes_unless_stopped?: boolean;
}): PreflightAsk => {
  const { checkpoint, context } = args;
  // D-177 P5a (N.10) — the items rendering: a batch-registered hold
  // enumerates its resolved members in the ask body (the reviewable
  // payload). A single-member batch is the degenerate case — same shape,
  // one item.
  const batch = context.batch;
  // D-177 §N.15.9 — a round's gathered holds of one op (Q7), listed as a batch's members are.
  const gathered = batch === undefined && context.gathered !== undefined && context.gathered.items.length > 0
    ? context.gathered : undefined;
  // D-410 slice 10, part 3 — a batch held past its automation's limits: Release or Hold, and nothing that stands.
  const heldBatch = gathered?.held === true;
  // D-433 — a reply's card, and one of different kinds: no standing answer covers those.
  const card = gathered?.card;
  const mixed = card?.mixed;
  const cover = batch === undefined && gathered === undefined ? readForeachCover(context.foreach_cover) : undefined;
  const listed = batch ?? gathered;
  const count = listed?.items.length ?? cover?.total ?? 1;
  // Without the listed items the total is an upper bound (an item aimed at a
  // different account is asked about on its own), so it is worded as one.
  const upTo = cover !== undefined && cover.items === undefined ? 'up to ' : '';
  // What is being run. `raw_op` names the op directly; on a catalog hold
  // `tool_slug` already IS the operation id. Neither ⇒ a legacy path
  // whose gate origin can't be classified: say that, rather than name
  // something we don't know.
  const named = context.raw_op?.op_id ?? context.tool_slug;
  const madeTool = named === undefined ? undefined : madePackTool(named);
  const action = named === undefined ? 'a boundary-crossing call' : spokenAction(named);
  // An older recipe hold's sentence carries the id: the card reads it there (`askIdentity`).
  const actionId = madeTool ?? named ?? action;
  // A bound customer acceptance always needs a fresh owner decision.
  const freshReview = named !== undefined && isApprovalWorkflowOperation(named)
    || ['core.work-entity.customer-account-payment.correct','customer-account-payment-correct','core-customer-account-payment-correct','core.work-entity.customer-account-payment.apply','customer-account-payment-apply','core-customer-account-payment-apply','core.work-entity.customer-refund.correct','customer-refund-correct','core-customer-refund-correct','core.work-entity.customer-refund.apply','customer-refund-apply','core-customer-refund-apply','core.work-entity.customer-payment.correct','customer-payment-correct','core-customer-payment-correct','core.work-entity.customer-invoice.credit','customer-invoice-credit','core-customer-invoice-credit','core.work-entity.customer-invoice.credit.correct','customer-invoice-credit-correct','core-customer-invoice-credit-correct'].includes(named ?? '')
    || context.authorization_provenance?.lift_reason === 'review_approval_workflow'
    || context.authorization_provenance?.lift_reason === 'review_customer_payment';
  // D-335 slice F — a held browser write offers a pass on its site in place of D-177's
  // "Allow this session", whose exact grant matched the page handle and the ref and so never
  // covered a second write. One call only: a batch or a foreach cover is many.
  const allArgs = coveredCallArgs(checkpoint, listed, cover);
  const [heldArgs, ...moreArgs] = allArgs;
  const uploads = (named === 'core.dom.act' || stripCorePrefix(context.tool_slug ?? named ?? '') === 'dom-act')
    && allArgs.some(browserActCallUploads);
  const sitePass = freshReview || listed !== undefined || cover !== undefined
    ? undefined
    : readBrowserPassOffer(checkpoint.preflight_context?.browser_pass);
  // A re-raised question from before D-430 can have a generic offer stored on an upload.
  const browserPass = uploads && !sitePass?.key.upload ? undefined : sitePass;
  // D-423 P3b — where a number it types came from. One call only: a list of calls says it on each one's own ask.
  const typedFrom = listed !== undefined || cover !== undefined ? undefined : readTypedFrom(checkpoint.preflight_context?.typed_from);
  // D-341 slice B2 — a held write a trigger's run made offers its pre-approval on that trigger,
  // in place of "Allow this session" too: an exact grant matches the same values only, and the
  // next post, morning or event brings new ones. One call only, as a site pass; or a round's
  // gathered calls of one op (D-177 §N.15.9), whose trigger and op are every member's: a
  // scheduled prompt's gathered writes keep the one answer that stops it asking next time.
  const triggerOffer = freshReview || uploads || heldBatch || mixed !== undefined || batch !== undefined || cover !== undefined || browserPass !== undefined
    ? undefined
    : readTriggerPreapprovalOffer(checkpoint.preflight_context?.trigger_preapproval);
  // D-409 ruling 16 — a recipe's held call the learner now holds offers "Always allow (30 days / 100 uses)", beside a
  // trigger's forever one: one call only, never a gathered round, a loop's cover, a review or a site answer.
  const chainOffer = freshReview || uploads || heldBatch || mixed !== undefined || batch !== undefined || cover !== undefined || browserPass !== undefined
    ? undefined
    : readChainRuleAskOffer(checkpoint.preflight_context?.chain_rule_offer);
  // D-177 N.15 — a held write the owner's own conversation made offers "Allow in this chat" in
  // place of "Allow this session", whose exact grant matches the very same call only. One call
  // only, and never on a review the owner gives each time. A send is no exception (§N.15.6: Q7's
  // "never an hour of sending" went with the by-name send lift; every op follows its setting).
  // D-423 P3b — nor for a sign-in code that has just come: "in this chat" would let the next ones go too.
  const kindOffer = freshReview || uploads || heldBatch || mixed !== undefined || batch !== undefined || cover !== undefined || browserPass !== undefined
    || triggerOffer !== undefined || typedFrom?.sign_in_code === true || reviewedEachTime(context.authorization_provenance?.lift_reason)
    ? undefined
    : readKindGrantOffer(checkpoint.preflight_context?.kind_grant);
  // A gathered approval is many calls: an exact grant from one of them would match that one only.
  const sessionGrant = freshReview || uploads || gathered !== undefined || browserPass !== undefined || triggerOffer !== undefined
    || kindOffer !== undefined || typedFrom?.sign_in_code === true
    ? undefined : context.session_grant;
  // A gathered approval keeps its three answers; an op's own setting is changed on one call's ask.
  const overrideOffer = freshReview || uploads || gathered !== undefined ? undefined : context.owner_override_offer;
  // WHICH account this lands in — unless the op id already said so.
  const onConnection = connectionPhrase(context.connection_name, named);

  // Sentence 1 — what wants to happen, where, and who asked.
  // D-182 §8 — a recipe-LESS raw-op door hold has neither recipe nor step
  // to name. A raw op is never batch-registered (v1), so it is always
  // the single-call sentence.
  //
  // ⛔ IN THE OWNER'S WORDS FIRST. It read "Recipe send-composed-mail wants to
  // run mail-send (step send).": a recipe id, an operation and a step the owner
  // sees nowhere else (owner, 2026-10-19). A hold whose run recorded its
  // recipe's title opens with that title, and the ids move to the `Technical:`
  // line right after the consequence, where the approval card reads them. A
  // hold with no recorded title (an older checkpoint) keeps its old sentence.
  const recipeTitle = context.raw_op === undefined ? recipeTitleOf(checkpoint) : undefined;
  const own = tier1HoldOf(checkpoint, context.risk_tier);
  const tier1 = own !== undefined && mixed !== undefined ? { ...own, clause: mixed.clause }
    : own === undefined || gathered?.title === undefined ? own : { ...own, title: oneLine(gathered.title) };
  const opening =
    tier1 !== undefined
      ? mixed !== undefined ? `${tier1.proposer} wants to make ${count} changes.`
      : count > 1 && gathered !== undefined
        // D-410 slice 10, part 3 — a held batch's calls came from its cases, past its limits, never from one turn.
        ? heldBatch
          ? `${tier1.proposer} wants to ${lowerFirst(tier1.title)} ${count} times, past its limits.`
          : `${tier1.proposer} wants to ${lowerFirst(tier1.title)} ${count} times, all from ${UNIT_PHRASE.turn}.`
        : `${tier1.proposer} wants to ${lowerFirst(tier1.title)}.`
      : context.raw_op !== undefined
      ? count > 1 && gathered !== undefined
        ? heldBatch
          ? `An AI agent wants to run ${action}${onConnection} ${count} times, past its limits.`
          : `An AI agent wants to run ${action}${onConnection} ${count} times, all from ${UNIT_PHRASE.turn}.`
        : `An AI agent wants to run ${action}${onConnection}.`
      : recipeTitle !== undefined
        ? count > 1 && listed !== undefined
          ? `"${recipeTitle}" is waiting for your approval to run ${count} actions${onConnection}, `
            + `all from ${UNIT_PHRASE[batch?.unit.kind ?? 'turn']}.`
          : cover !== undefined
            ? `"${recipeTitle}" is waiting for your approval for ${upTo}${count} items${onConnection}. `
              + 'One approval covers them all.'
            : `"${recipeTitle}" is waiting for your approval${onConnection}.`
      : count > 1 && listed !== undefined
        ? `Recipe ${clipRecipeId(context.recipe_id)} wants to run ${count} `
          + `${actionId} actions${onConnection}, all from `
          + `${UNIT_PHRASE[batch?.unit.kind ?? 'turn']}.`
        : cover !== undefined
          ? `Recipe ${clipRecipeId(context.recipe_id)} wants to run `
            + `${actionId}${onConnection} for ${upTo}${count} items (step `
            + `${context.gated_step_id}). One approval covers them all.`
          : `Recipe ${clipRecipeId(context.recipe_id)} wants to run `
            + `${actionId}${onConnection} (step ${context.gated_step_id}).`;

  // Sentence 2 — why it stopped here. The tier IS the reason; naming the
  // consequence answers "should I care?" in a way `risk_tier='write'`
  // never did.
  const clause = tier1 !== undefined ? tier1.clause : heldConsequence(
    context.risk_tier,
    named,
    allArgs,
    checkpoint,
  );
  // ⛔ THE SECOND LINE OF THE BODY, AND THE CARD READS IT THERE. The approval
  // card (`projectGeneratedApprovalAsk`) shows this clause as its consequence
  // line, and takes it ONLY from line 2 so nothing later in the body (a raw
  // `Reason:`) can supply one. Keep `opening` to one line and this right after.
  const held =
    clause !== undefined
      ? `${clause}, so Recued held ${count === 1 ? 'it' : 'them'} for you.`
      : `Recued held ${count === 1 ? 'it' : 'them'} for your approval.`;

  // D-161 Part B — WHO started this, when it was not the owner. Flush-left and
  // `Label: value`, exactly like `Reason:` below.
  //
  // ⛔ THE INDENT IS THE CONTRACT, NOT THE WORDING. `projectGeneratedApprovalAsk`
  // (`packages/ui-shared/src/approval-card/card.ts`) re-reads this body, and its
  // field rule is `^(\s{2,})([^:]+):\s*(.*)$` — an INDENTED `Started by: …`
  // would be projected as an operation ARGUMENT, sitting in Technical details
  // among values the agent actually sent. Flush-left keeps it prose everywhere
  // and lets the card claim it with a rule of its own.
  // Line 3 when the opening is in the owner's words: the ids, for reference and
  // for the card, which reads them from exactly this line.
  const technicalLine = mixed !== undefined ? '' : tier1 !== undefined
    ? `\nTechnical: tool ${tier1.tool}.`
    : recipeTitle !== undefined
    ? `\nTechnical: recipe ${clipRecipeId(context.recipe_id)}, step ${context.gated_step_id}, `
      + `action ${named ?? action}${onConnection}.`
    : context.raw_op !== undefined && action !== actionId ? `\nTechnical: action ${actionId}.` : '';

  const startedBy = startedByPhrase(checkpoint.preflight_context?.origin_actor);
  // D-410 ruling 23, step 23d — a newer version of the record replaced an earlier run's ask (spec §20.4).
  const startedByLine =
    (startedBy !== undefined ? `\n\nStarted by: ${startedBy}.` : '')
    + (checkpoint.preflight_context?.replaces !== undefined
      ? '\n\nThis replaces the approval an earlier version of the same record was waiting for, which is withdrawn.'
      : '');

  // D-409 slice 2 (spec §3) — a recipe's held write whose arguments an AI step's output reaches, named with D-341
  // ruling 8's words. Flush-left on a paragraph of its own and before any `Reason:`, so the approval card claims it
  // as it claims `Started by:`. Not a chat's own call (its opening says the AI wants it) nor an agent's raw op.
  const aiWrites = tier1 === undefined && context.raw_op === undefined
    && readAiWrittenArgs(checkpoint.preflight_context).length > 0;
  const aiLine = aiWrites ? `\n\n${TRIGGER_PREAPPROVAL_AI_NOTE}` : '';
  // D-348 A10, D-416 — a write only the owner sees that asks because what started its run picked its record, named
  // as that run's event is (`event_picked_by`): said as the AI's line is, beside it.
  const emailLine = tier1 === undefined && context.raw_op === undefined
    && readEmailPickedArgs(checkpoint.preflight_context).length > 0
    ? `\n\n${EVENT_PICKED_NOTES[readEventPickedBy(checkpoint.preflight_context)]}` : '';
  // D-428 §5.3 — and one in a run whose email's sender nothing confirms, where no standing yes counts.
  const unconfirmed = unconfirmedSenderOf(readStartingEmail(checkpoint.starting_email));
  const senderLine = unconfirmed !== undefined ? `\n\n${UNCONFIRMED_SENDER_NOTES[unconfirmed]}` : '';

  // The policy decision's own words, when it had any. Kept on its own
  // labeled line rather than jammed into the sentence as a dash clause —
  // it is a distinct claim from a distinct authority, and a reader should
  // be able to tell which parts of this message Recued wrote.
  //
  // ⛔ NO BLANK LINE OF ITS OWN. It is the one multi-line string this body
  // carries raw, and the card reads the paragraph before the question as the
  // terms of "Allow this session" (`splitSessionGrantTerms`): a reason that
  // could open a paragraph could write terms the grant does not have.
  const reasonLine =
    context.reason !== undefined && context.reason.length > 0
      ? `\n\nReason: ${withUnseenSaid(context.reason).split(/\r?\n/).filter((line) => line.trim() !== '').join('\n')}`
      : '';

  // D-217 § 6.1 — the amplification bound, on its own line.
  //
  // ⛔ **One approval buying N requests is the thing a reviewer must see before
  // approving, and it is the ONE fact this ask would otherwise omit.** Every
  // other gated call here is one approval, one request; "wants to run
  // x-media.upload on x-media" reads identically whether that means one request
  // or a hundred and three, and the owner's yes means something different in
  // each case. So the bound is stated in the body, not left to be dug out of the
  // args preview.
  //
  // ⚠ Bytes are rendered as a size, not a raw integer — `104857600` is a number
  // a reader has to do arithmetic on before it means anything, and an approval
  // surface that makes the reader compute the blast radius has not stated it.
  const egressBoundLine =
    context.egress_bound !== undefined
      ? `\n\nThis one approval covers up to ${context.egress_bound.requests} `
        + `request${context.egress_bound.requests === 1 ? '' : 's'}, sending `
        + `${formatEgressBytes(context.egress_bound.total_bytes)} off this machine.`
      : '';

  const resourceBlock = checkpoint.resource_review
    ? '\n\nReview the exact before/after values in Recued before approving.' : '';
  // D-336 slice N's open item — where a held call can be changed before it is approved: its
  // chat's card. Named, never linked (the owner: "Name the chat, no link"), so no id leaves
  // Recued and it reads the same whichever web app the owner uses.
  const chatTitle = checkpoint.preflight_context?.change_in_chat;
  // An approval of several (D-177 §N.15.9) takes no change to one of them.
  const changeBlock = tier1 !== undefined && gathered === undefined && typeof chatTitle === 'string' && chatTitle.trim() !== ''
    ? `\n\nTo change it first, open the chat “${chatTitle.trim()}” in Recued.` : '';
  // D-410 slice 4b — an AI automation's call names the case it is in, where nothing above names its Chat: named, never
  // linked, as the line above is. A call its card can change says that Chat already.
  const caseChat = tier1 !== undefined && gathered === undefined && changeBlock === ''
    && isAiAutomationSource(checkpoint.raw_op?.execution_source) ? aiAutomationNamesOf(checkpoint).case_chat : undefined;
  const caseBlock = caseChat !== undefined ? `\n\nIts case is the chat “${caseChat}” in Recued.` : '';
  const clampWarning = context.approval_clamped_from !== undefined
    ? `\n\nWarning: stored approval '${context.approval_clamped_from}' is below `
      + `the ${context.risk_tier ?? 'operation'} risk floor and was clamped. `
      + "Review or reset it on the Contract's operation row."
    : '';

  // A value the owner knows by another name reads that way: a mailbox's name
  // as its address, as the server recorded it when it held the run.
  const valueLabels = checkpoint.preflight_context?.value_labels;
  // A held AI tool's call lists the record it changes as what it is ("Thing: Family car"),
  // and leaves its `kind` to the title.
  const tier1Shown = tier1 === undefined
    ? undefined
    // D-336 slice G — and a held save's notes in memory it meets ("Contradicts").
    : { title: tier1.title, ...tier1CallDetails(tier1.tool, tier1.args, valueLabels, checkpoint.preflight_context?.memory_conflicts) };
  // D-336 (spec §52), and since 2026-12-23 every value the call sends (D-419 §5.8, ruling 3): a single held call's rows, as
  // its card shows them, recorded when it was held. It listed nothing, so an ask answered in Telegram, Slack or email
  // named the action alone. An AI automation's reply has the rows its host wrote (D-410 slice 4a, part 2).
  const rows = count === 1 ? checkpoint.preflight_context?.held_details : undefined;
  // D-410 slice 4a, part 2 — and an AI automation's call, why it asks, as its host wrote it: in a paragraph of its own
  // after what the call does. An approval of several has no one call's.
  const automationBlock = count === 1 ? renderHeldDetailsBlock(checkpoint.preflight_context?.ai_automation_rows) : '';
  // D-409 ruling 9 — a long value goes in at up to 4,096 characters first; below, it takes what is left of a Telegram
  // message once everything else is said.
  const recorded = renderHeldDetailsBlock(rows, LONG_VALUE_IN_MESSAGE_MAX, true);
  // 2026-12-26 — with the action it is: what goes into one that makes a secret is hidden (`withoutSecretsOf`).
  const callsOf = (items: readonly ListedCall[]): readonly ListedCall[] =>
    items.map((item) => ({ ...item, ...(named !== undefined ? { action: named } : {}),
      // A call with nothing to show is its action's id.
      ...(item.summary === named ? { summary: actionNameFromId(named) ?? named } : {}) }));
  const listedBlock = (): string => {
    // A hold recorded before its rows were. 2026-12-16 (D-342) — by the card's names for them ("Ended as", not "ended_as").
    if (tier1Shown !== undefined && gathered === undefined) {
      return `\n\n${renderBatchItemsBlock([{ summary: tier1Shown.title, args_preview: tier1Shown.args }], tier1Shown.labels, undefined, tier1DetailLabel)}`;
    }
    if (mixed !== undefined) return `\n${cardLines(gathered!.items, valueLabels)}`;
    // D-410 slice 10, part 3 — a held batch's tail says its answer covers every call: it is answered Release or Hold.
    if (listed !== undefined) return `\n\n${renderBatchItemsBlock(callsOf(listed.items), valueLabels, heldBatch ? 'your answer' : undefined)}`;
    return cover?.items !== undefined ? `\n\n${renderBatchItemsBlock(callsOf(cover.items), valueLabels)}` : '';
  };
  // D-429 §3.2 — a batch, a gathered approval and a loop keep their own lists. Only the indexed
  // warning precedes them, in both the approval page's text and the channels' plain version.
  const warning = count > 1 ? renderHeldDetailsBlock(gatheredWarnings([checkpoint.preflight_context?.held_details]), LONG_VALUE_IN_MESSAGE_MAX) : '';
  let itemsBlock = recorded !== '' ? recorded : warning + listedBlock();

  // D-177 P5b (N.11 rule 7) — an OPEN offer renders its confirm sentence:
  // every clause maps 1:1 onto an enforced bound (use budget → `max_uses`,
  // lifetime → `expiry_at`, the tool phrase → recipe+ingredient binding, the
  // populated pinned lines → the projection's pinned roots, the varies lines
  // → its clean roots). Null/blank pinned values remain enforced by the
  // projection and hash; only their redundant human-preview lines are omitted.
  // Who "Allow this session" lets go ahead. A session grant is bound to the
  // recipe and its step, so a hold that recorded the recipe's title names it;
  // an older hold, or an agent's raw op, names the action as before.
  const grantActor = recipeTitle !== undefined ? `"${recipeTitle}" do this` : `${action} run`;
  const grantBlock =
    sessionGrant === undefined
      ? ''
      : sessionGrant.grant_mode === 'open'
        ? `\n\n${renderOpenGrantBlock(
            sessionGrant,
            context.open_projection_preview,
            grantActor,
            {
              valueLabels,
              ...(heldArgs !== undefined && moreArgs.length === 0 ? { heldArgs } : {}),
            },
          )}`
        : `\n\n${renderExactGrantBlock(sessionGrant, grantActor)}`;
  const passBlock = browserPass !== undefined ? '\n\n' + renderBrowserPassBlock(browserPass)
    : uploads && !heldBatch ? '\n\n“Approve” covers ' + (count > 1 ? 'these actions' : 'this upload')
      + ' once. A site permission for clicks or typing does not cover files. '
      + 'Remembering uploads requires an app with permission to read the files and a separate upload step on one site.'
      : '';
  // A scheduled prompt is its own recipe (D-341 B3): "when it runs on its schedule", even where its
  // run is a recipe's, a Browser Toolkit action's (B5): the prompt is what runs on its schedule.
  const triggerBlock = triggerOffer === undefined ? ''
    : `\n\n${describeTriggerPreapprovalOffer(triggerOffer,
      triggerOffer.trigger.kind === 'prompt_schedule' && triggerOffer.prompt_sha256 === undefined ? 'it'
        : recipeTitle !== undefined ? `"${recipeTitle}"` : 'the recipe', { ai_said: aiWrites })}`;
  const kindBlock = kindOffer === undefined ? '' : `\n\n${describeKindGrantOffer(kindOffer)}`;
  const chainBlock = chainOffer === undefined ? ''
    : `\n\n${describeChainRuleAskOffer(chainOffer, recipeTitle !== undefined ? `"${recipeTitle}"` : 'the recipe')}`;

  // The question goes LAST, always — it is what the buttons answer, and a
  // reader who has to scroll back up past the evidence to find what they
  // are saying yes to is a reader who stops reading the evidence. (The
  // open-grant block used to land AFTER "Approve?" for exactly this
  // reason: the question was baked into the sentence instead of being
  // composed last.)
  // D-410 slice 10, part 3 — a held batch says why its calls waited and what Hold does, then asks.
  const question = heldBatch
    ? `${HELD_BATCH_WHY}\n\n${HELD_BATCH_HOLD_WORDS}\n\nRelease all ${count}, or hold them?`
    : card !== undefined ? `${CARD_EACH_WORDS}\n\nYes to all ${count}?`
    : count > 1
      ? upTo !== '' ? 'Approve all of them?' : `Approve all ${count}?`
      : 'Approve?';

  // Every ask used to be titled "Approval required" — identical across
  // every pending decision, and the title is also the notification
  // preview on Slack / Telegram / the OS and the one line a reader is
  // guaranteed to see. Five queued asks were five identical previews. So
  // it carries what distinguishes one from another: what, and how much.
  // Only when the dispatch is actually identifiable, though — an unknown
  // tool has nothing to say beyond the old constant, and inventing a
  // specific-sounding title for it would be worse than admitting it.
  //
  // ⛔ AND IN THE OWNER'S WORDS, NOT THE ENGINE'S. "Approve mail-send (write)"
  // reached the owner as an email subject (live, 2026-10-18): an operation's
  // internal name and a risk tier they see nowhere else. A recipe's hold is
  // titled by the recipe's own title, recorded on its checkpoint when it was
  // held; any other by what it does ("Void invoice · QuickBooks Accounting").
  // The tier is said in words only where it changes the decision. The approval
  // card reads it from the body's second line, which states it in full
  // (`askConsequence`, `@recued/ui-shared`).
  const subject = mixed !== undefined ? `${count} changes`
    : tier1?.title ?? recipeTitleOf(checkpoint) ?? titleSubject(named, onConnection);
  const scope = mixed !== undefined ? '' : count > 1 ? `, ${upTo}${count} ${listed !== undefined ? 'actions' : 'items'}` : '';
  // D-410 slice 10, part 3 — a held batch is titled by its two answers.
  const verb = heldBatch ? 'Release or hold' : 'Approve';
  const title =
    subject !== undefined
      ? `${verb}: ${subject}${scope}${tierTitleWords(context.risk_tier, clause)}`
      : 'Approval required';

  // D-335 slice B — the page and element a held browser call acts on, for one
  // call only: a batch or a foreach cover lists its own items.
  const browserLine = count === 1 && moreArgs.length === 0
    ? [heldBrowserLine(named, checkpoint.preflight_context?.browser_target, heldArgs, typedFrom?.step), typedFromLines(typedFrom)].filter(Boolean).join('\n')
    : '';
  const browserBlock = browserLine !== '' ? `\n\n${browserLine}` : '';

  // D-343 (the owner, 2026-11-14) — a held AI tool call in a message's plain words, for the channels
  // that show text (Telegram, Slack, email): what it does and to which records, why it waits, and
  // what "Allow in this chat" lets happen. No tool name and no raw arguments. The app's card reads
  // `text`, line by line, and keeps its own layout and its Technical details.
  const kindWords = kindOffer === undefined ? ''
    : `\n\n${describeKindGrantOfferPlainly(kindOffer, tier1KindsPhrase(kindOffer.name))}`;
  const plainRestAfter = `${browserBlock}${egressBoundLine}${reasonLine}${resourceBlock}${clampWarning}`;
  const plainRest = `${startedByLine}${aiLine}${emailLine}${senderLine}${plainRestAfter}`;
  const plainHeld = plainHeldLine(clause, count > 1, args.goes_unless_stopped === true);
  const plainHeldBlock = plainHeld === '' ? '' : `\n\n${plainHeld}`;
  // D-409 ruling 16 — the learned rule's terms before "Allow this session"'s, which the card reads right before the question.
  const plainAnswers = `${changeBlock}${caseBlock}${chainBlock}${grantBlock}${passBlock}${triggerBlock}${kindWords}\n\n${question}`;
  // The listed calls of a recipe or an outside agent, in words.
  const calls = tier1 !== undefined || recorded !== '' ? undefined : listed?.items ?? cover?.items;
  const aiArgs = readAiWrittenArgs(checkpoint.preflight_context);
  const byRecipe = (key: string): boolean =>
    context.raw_op === undefined && !aiArgs.some((arg) => key === arg || key.startsWith(`${arg}.`));
  const callList = calls === undefined ? undefined : batchItemsPlainLister(callsOf(calls), {
    ...(valueLabels !== undefined ? { labels: valueLabels } : {}),
    ...(heldBatch ? { answering: 'your answer' } : {}),
    leave_out: (key) => byRecipe(key) && isRetryKey(key),
    internal: (key, value) => clause === LOCAL_WRITE_CLAUSE && byRecipe(key) && isInternalReference(key, value),
  });
  const plainFor = (rowsBlock: string, value_max?: number): { title: string; text: string } => tier1 !== undefined && tier1Shown !== undefined ? (() => {
    const many = count > 1 && gathered !== undefined;
    const titled = mixed !== undefined ? `make ${count} changes` : many ? tier1CallsTitle(tier1.title, count) : tier1.title;
    const items = (gathered !== undefined ? gathered.items.map((item) => item.args_preview) : [tier1Shown.args])
      .map((itemArgs) => plainItemParts(itemArgs as Record<string, unknown>, gathered !== undefined ? valueLabels : tier1Shown.labels, value_max));
    const list = recorded !== ''
      ? rowsBlock.replace(/^\n\n/u, '\n')
      : mixed !== undefined ? warning + cardLines(gathered!.items, valueLabels, value_max)
      : many
        ? warning + items.map((parts, i) => `\n  ${String(i + 1)}. ${parts.join(' · ') || '(no details)'}`).join('')
        : (items[0] ?? []).map((part) => `\n  ${part}`).join('');
    // D-343 (the owner's day audit, 2026-11-15) — the title asks ("Approve: Change a task") and the
    // buttons answer, so a single call's message ends without asking a third time.
    const answers = count > 1 ? plainAnswers : `${changeBlock}${caseBlock}${chainBlock}${grantBlock}${passBlock}${triggerBlock}${kindWords}`;
    return {
      title: `${verb}: ${mixed !== undefined ? subject : titled}${tierTitleWords(context.risk_tier, clause)}`,
      text: `${tier1.proposer} wants to ${lowerFirst(titled)}${list === '' ? '.' : `:${list}`}${automationBlock}`
        + `${plainHeldBlock}${plainRest}${answers}`,
    };
  })() : (() => {
    // A recipe's hold, or an outside agent's call: the recipe by its title, the call in words. The
    // listed items in words, with "For all 3:" for what they share (2026-12-24, `renderBatchItemsPlainly`).
    const opName = named !== undefined ? grantSwitchText(named)?.title : undefined;
    const rawName = madeTool ?? (named === undefined ? undefined
      : actionNameFromId(named) ?? checkpoint.raw_op?.operation ?? titleOperation(named));
    const who = recipeTitle !== undefined ? `"${recipeTitle}" wants to go ahead`
      : context.raw_op !== undefined && rawName !== undefined
        ? `An AI agent wants to ${opName !== undefined ? lowerFirst(opName) : `use “${rawName}”`}` : undefined;
    const times = cover !== undefined ? ` for ${upTo}${String(count)} items` : count > 1 ? ` ${String(count)} times` : '';
    const items = callList === undefined ? rowsBlock : warning + `\n\n${callList(value_max)}`;
    const plainTitle = recipeTitle === undefined && context.raw_op !== undefined && rawName !== undefined
      ? `${verb}: ${madeTool !== undefined ? subject : rawName}${scope}${tierTitleWords(context.risk_tier, clause)}` : title;
    return {
      title: plainTitle,
      text: who === undefined
        // No name to say it by: the sentence it has, without its technical line.
        ? `${opening}\n${plainHeld}${plainRest}${items}${automationBlock}${plainAnswers}`
        // D-409 ruling 9 — its AI is named beside the values it wrote, in the first line: a channel that trims a
        // long message cuts its middle, and the line goes only with the message.
        : `${who}${times}${onConnection}`
          + (cover !== undefined
            ? `. One yes covers them all.${aiWrites ? ` ${TRIGGER_PREAPPROVAL_AI_NOTE}` : ''}${items.replace(/^\n\n/u, '\n')}`
            : items === ''
              ? `.${aiWrites ? ` ${TRIGGER_PREAPPROVAL_AI_NOTE}` : ''}`
              : `${aiWrites ? `. ${TRIGGER_PREAPPROVAL_AI_NOTE.replace(/\.$/u, '')}` : ''}:${items.replace(/^\n\n/u, '\n')}`)
          + `${automationBlock}${plainHeldBlock}${startedByLine}${emailLine}${senderLine}${plainRestAfter}${plainAnswers}`,
    };
  })();
  // D-409 ruling 9 — its long values take what is left of a Telegram message once everything else is said (the title, a
  // reminder's link line and the answers among it), so the whole message fits and its transport cuts nothing.
  let plain = plainFor(itemsBlock);
  const overBy = ({ title: titled, text }: { title: string; text: string }): number => titled.length + 2 + text.length - ASK_MESSAGE_ROOM;
  if (recorded !== '') {
    if (overBy(plain) > 0) itemsBlock = `\n\n${rowLinesWithin(rows, recorded.length - 2 - overBy(plain))}`;
    // The message has them with their lines, the card's text without.
    const inLines = renderHeldDetailsBlock(rows, LONG_VALUE_IN_MESSAGE_MAX, true, true);
    plain = plainFor(inLines);
    if (overBy(plain) > 0) plain = plainFor(`\n\n${rowLinesWithin(rows, inLines.length - 2 - overBy(plain), true)}`);
  } else if (count > 1) {
    // 2026-12-25 — and so do the values of several calls: two emails showed the first 96 characters each, one alone all of it.
    const max = greatestThatFits(LIST_VALUE_AT_LEAST, LONG_VALUE_IN_MESSAGE_MAX, (length) => overBy(plainFor(itemsBlock, length)) <= 0);
    plain = plainFor(itemsBlock, max);
  }
  // D-433 §5 — a yes covers what was shown: where a message has no room for every change, it can only be answered one by one.
  const allShown = card === undefined || overBy(plain) <= 0;
  const message: NotificationMessage = {
    title,
    text:
      `${opening}\n${held}${technicalLine}${startedByLine}${aiLine}${emailLine}${senderLine}${browserBlock}${egressBoundLine}${reasonLine}`
      + `${resourceBlock}${clampWarning}${itemsBlock}${automationBlock}${changeBlock}${caseBlock}${chainBlock}${grantBlock}${passBlock}${triggerBlock}${kindBlock}\n\n${question}`,
    plain,
  };
  // D-177 §N.15.9 — a gathered approval's answer goes to each member's own handler, in turn; the
  // checkpoints are listed beside them so a boot finds the ask any member is held by.
  const handler: AskHandlerRef = gathered !== undefined ? {
    kind: PREFLIGHT_GATHERED_HANDLER_KIND,
    payload: {
      members: gathered.members.map((member) => ({ ...member })),
      checkpoint_ids: gathered.members.flatMap((member) =>
        typeof member.checkpoint_id === 'string' ? [member.checkpoint_id] : []),
      // D-410 slice 10, part 3 — answered Release or Hold (`createGatheredPreflightAnswerHandler`).
      ...(heldBatch ? { held_batch: true } : {}),
      ...(card !== undefined ? { card: true } : {}),
    },
  } : {
    kind: PREFLIGHT_HANDLER_KIND,
    payload: {
      checkpoint_id: checkpoint.checkpoint_id,
      run_id: checkpoint.run_id,
      // D-182 §8 — recipe-bound holds carry the recipe identity; a recipe-less
      // raw-op hold carries `raw_op_id` instead (the answer handler branches on
      // it). Mutually exclusive — the checkpoint guard enforces the partition.
      ...(context.recipe_id !== undefined ? { recipe_id: context.recipe_id } : {}),
      ...(context.gated_step_id !== undefined
        ? { gated_step_id: context.gated_step_id }
        : {}),
      ...(context.raw_op !== undefined ? { raw_op_id: context.raw_op.op_id } : {}),
      ...(context.tool_slug !== undefined ? { tool_slug: context.tool_slug } : {}),
      ...(context.risk_tier !== undefined ? { risk_tier: context.risk_tier } : {}),
      ...(context.reason !== undefined ? { reason: context.reason } : {}),
      ...(overrideOffer !== undefined
        ? { owner_override_offer: overrideOffer }
        : {}),
      ...(triggerOffer !== undefined ? { trigger_preapproval_decision_version: 1 } : {}),
      ...(chainOffer !== undefined ? { chain_rule_decision_version: 1 } : {}),
      ...(browserPass !== undefined ? { browser_pass_decision_version: 1 } : {}),
      ...(typedFrom !== undefined ? { typed_from: typedFrom } : {}),
      ...(kindOffer !== undefined ? { kind_grant_decision_version: 1 } : {}),
      ...(context.authorization_provenance !== undefined
        ? { authorization_provenance: context.authorization_provenance }
        : {}),
      ...(sessionGrant !== undefined
        ? { session_grant: sessionGrant }
        : {}),
      ...(sessionGrant !== undefined && checkpoint.raw_op === undefined
        ? { session_grant_decision_version: 1 } : {}),
      // D-177 P5a — the batch identity + the version pin (the stale-approve
      // guard): the answer flow transitions the row `open → closing`
      // guarded by exactly this version; a superseded ask's answer fails
      // the guard and is rejected (the live re-rendered ask is the re-ask).
      ...(batch !== undefined
        ? { batch_id: batch.batch_id, payload_version: batch.payload_version }
        : {}),
    },
  };
  const options: readonly HeldAnswer[] = heldBatch ? PREFLIGHT_HELD_BATCH_OPTIONS
    : card !== undefined
      ? allShown ? [CARD_YES, ...(kindOffer !== undefined ? [kindGrantOption()] : []), CARD_NO, CARD_EACH] : [CARD_EACH]
    : overrideOffer === undefined && browserPass === undefined && triggerOffer === undefined && kindOffer === undefined
      && chainOffer === undefined
      ? sessionGrant !== undefined
        ? PREFLIGHT_ASK_OPTIONS_WITH_SESSION
        : PREFLIGHT_ASK_OPTIONS
      : [
          PREFLIGHT_ASK_OPTIONS[0],
          ...(sessionGrant !== undefined ? [ALLOW_SESSION_ASK_OPTION] : []),
          ...(browserPass !== undefined
            ? optionsForBrowserPass(browserPass) : []),
          // D-409 ruling 16 — the limited "always" before the forever one, as their terms read above them.
          ...(chainOffer !== undefined ? [chainRuleAskOption()] : []),
          ...(triggerOffer !== undefined ? [triggerPreapprovalOfferOption(triggerOffer)] : []),
          ...(kindOffer !== undefined ? [kindGrantOption()] : []),
          ...(overrideOffer !== undefined ? [overrideAskOption(overrideOffer)] : []),
          PREFLIGHT_ASK_OPTIONS[1],
        ];
  const extras: import('@recued/notification').AskExtras = {
    ...(checkpoint.resource_review ? { resource_review: structuredClone(checkpoint.resource_review) } : {}),
    // D-419 §5.11 — beside their answer to a goal the owner may say how they want it: a no with a note lets it ask for
    // that instead, and nobody else is there to be told. Unasked for, the block drops what they wrote.
    ...(isGoalTurnSource(checkpoint.raw_op?.execution_source) ? { note_prompt: 'optional' as const } : {}),
  };
  return { message, options, handler, ...(Object.keys(extras).length > 0 ? { extras } : {}) };
};

/** D-177 P3 — narrow the persisted `session_grant` payload back to the
 *  offer shape. The payload was authored by `buildPreflightAsk` from the
 *  host-resolved offer, but it round-trips through JSON persistence — so
 *  re-validate structurally: both bounds must be finite positives (and
 *  `max_uses` an integer ≥ 1, mirroring the mint primitive's own guard), and
 *  the offered `risk_tier` a non-empty string (the mint precondition
 *  compares it to the resume decision's tier). Anything else returns
 *  `undefined` → the answer degrades to a plain approve (the grant is a
 *  convenience; the approval is the contract). Exported for the P5a batch
 *  answer flow — its degenerate single-member `allow_session` arm runs
 *  exactly this validation (one reader, two consumers). */
export const readSessionGrantPayload = (
  value: unknown,
): {
  ttl_ms: number;
  max_uses: number;
  risk_tier: string;
  grant_mode?: string;
} | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.ttl_ms !== 'number' || !Number.isFinite(v.ttl_ms) || v.ttl_ms <= 0) {
    return undefined;
  }
  if (typeof v.max_uses !== 'number' || !Number.isInteger(v.max_uses) || v.max_uses < 1) {
    return undefined;
  }
  if (typeof v.risk_tier !== 'string' || v.risk_tier.length === 0) {
    return undefined;
  }
  // D-177 P5b — the mode survives the round-trip ONLY as the literal
  // 'open'; anything else (absent, 'exact', tampered/unknown vocabulary)
  // drops to the exact-hash mint — degrading STRICTER, never looser (an
  // exact grant pins the full payload; the human's approval covers it
  // either way).
  return {
    ttl_ms: v.ttl_ms,
    max_uses: v.max_uses,
    risk_tier: v.risk_tier,
    ...(v.grant_mode === 'open' ? { grant_mode: 'open' } : {}),
  };
};

/** Narrow persisted D-209 provenance. Corruption drops this copied context;
 *  grant enforcement still reads the authoritative checkpoint and the current
 *  admission, so it remains fail-closed. */
const readAuthorizationProvenance = (
  value: unknown,
): AuthorizationProvenance | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (
    v.pre_lift_approval !== 'never'
    && v.pre_lift_approval !== 'ask'
    && v.pre_lift_approval !== 'always'
  ) return undefined;
  if (
    v.lift_reason !== undefined
    && v.lift_reason !== 'review_send'
    && v.lift_reason !== 'review_commitment'
    && v.lift_reason !== 'review_quote_signoff'
    && v.lift_reason !== 'review_approval_workflow'
    && v.lift_reason !== 'review_customer_payment'
    && v.lift_reason !== 'quality'
    && v.lift_reason !== 'ai_automation_cell'
    && v.lift_reason !== 'review_goal'
    && !isEveryTimeLiftReason(v.lift_reason)
  ) return undefined;
  return {
    pre_lift_approval: v.pre_lift_approval,
    ...(v.lift_reason !== undefined ? { lift_reason: v.lift_reason } : {}),
  };
};

/** Re-validate the persisted D-211 affordance before it reaches a standing
 * policy write. Kind and approval are paired so payload tampering cannot turn
 * one displayed action into another. */
export const readPreflightOverrideOffer = (
  value: unknown,
): PreflightOverrideOffer | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (typeof v.ingredient_id !== 'string' || v.ingredient_id.length === 0) {
    return undefined;
  }
  if (typeof v.operation_id !== 'string' || v.operation_id.length === 0) {
    return undefined;
  }
  if (!isOperationSpecHash(v.op_hash)) return undefined;
  const base = {
    ingredient_id: v.ingredient_id,
    operation_id: v.operation_id,
    op_hash: v.op_hash,
  };
  if (v.kind === 'never_ask' && v.approval === 'never') {
    return { ...base, kind: 'never_ask', approval: 'never' };
  }
  if (v.kind === 'relax_to_ask' && v.approval === 'ask') {
    return { ...base, kind: 'relax_to_ask', approval: 'ask' };
  }
  return undefined;
};

/** Build the durable `on_answer` handler for preflight-approval
 *  answers (A.2 step 4-5). When the user answers — any channel, now or
 *  after a restart — the handler resolves the checkpoint, dispatches
 *  resume / deny to the host's callbacks, and consumes the checkpoint.
 *
 *  Idempotent on at-least-once dispatch: the block re-dispatches a
 *  persisted answer when a crash interrupted the handler between
 *  recording the answer and finishing the resume/deny work; the
 *  consume-on-answer discipline (`CheckpointStore.delete`) is idempotent,
 *  and a re-instantiated run's seed lookup will find the checkpoint
 *  already gone — the host's `resumeRun` MUST be safe to call once and
 *  silently no-op on the retry (the audit row says whether the run
 *  already finished).
 *
 *  A malformed payload throws — the notification block treats the throw
 *  as a handler failure and leaves the ask in `'answered'` state for
 *  the next boot sweep. A missing-checkpoint (the user answered after
 *  the run was reaped by a staleness guard, or a manual delete) is
 *  treated as a silent skip — there is nothing to resume or deny, the
 *  paused run no longer exists in the system. */
export const PREPARED_PREFLIGHT_EDITS_KIND = 'preflight_checkpoint_edits';
export const PREPARED_PREFLIGHT_DENIAL_KIND = 'preflight_denial';

/** Host history is part of handling a prepared denial. A failed projection
 *  leaves the durable answer available for recovery before its hold is consumed. */
export const applyPreparedPreflightDenial = async (
  answer: Answer,
  checkpointId: string,
  record: ((answer: Answer) => Promise<void>) | undefined,
): Promise<void> => {
  if (answer.option !== 'deny' || answer.prepared?.kind !== PREPARED_PREFLIGHT_DENIAL_KIND
    || answer.prepared.checkpoint_id !== checkpointId || record === undefined) {
    throw new Error('gateway.preflight on_answer: invalid or unwired prepared denial');
  }
  await record(answer);
};

/** Host-validated checkpoint patch captured with the winning answer. Kept
 *  generic at the notification boundary; only this consumer interprets it. */
export interface PreparedPreflightEdits extends Record<string, unknown> {
  kind: typeof PREPARED_PREFLIGHT_EDITS_KIND;
  checkpoint_id: string;
  arg_overrides: Record<string, unknown>;
  approved_target?: PreflightApprovedTarget;
}

/** Host-authored identity of the durable answer applying a standing ruling.
 * The optional revision is an opaque host snapshot carried by the saved ask. */
export interface PreflightOverrideDecision {
  decision_id: string;
  answered_at: number;
  holds: ReadonlyArray<{ run_id: string; checkpoint_id: string; raw_op?: true }>;
  policy_revision?: string;
}

export type PreflightOverrideWriter = (
  offer: PreflightOverrideOffer,
  decision: PreflightOverrideDecision,
) => Promise<void>;

export const readPreparedPreflightEdits = (data: Record<string, unknown>, checkpointId: string): PreparedPreflightEdits => {
  const edits = data.arg_overrides;
  const target = data.approved_target;
  if (data.kind !== PREPARED_PREFLIGHT_EDITS_KIND || data.checkpoint_id !== checkpointId
    || edits === null || typeof edits !== 'object' || Array.isArray(edits)
    || Object.keys(edits).some(key => ['__proto__', 'constructor', 'prototype'].includes(key))
    || (target !== undefined && (target === null || typeof target !== 'object' || Array.isArray(target)
      || ['ingredient_slug', 'operation_id', 'connection_name'].some(key =>
        (target as Record<string, unknown>)[key] !== undefined && typeof (target as Record<string, unknown>)[key] !== 'string')))) {
    throw new Error('gateway.preflight on_answer: invalid prepared checkpoint edits');
  }
  return data as PreparedPreflightEdits;
};

export const createPreflightAnswerHandler = (deps: {
  checkpointStore: CheckpointStore;
  resumer: PreflightResumer;
  recordPreparedDenial?: (answer: Answer) => Promise<void>;
  /** D-177 P5a (N.10) — the batch answer flow (host-implemented; the leaf
   *  cannot reach the batch-ask store). When the payload carries a
   *  `batch_id`, the handler delegates FIRST: `'handled'` means the batch
   *  flow ran the whole answer (version-guarded close, mint, per-member
   *  resume/deny, checkpoint consumption — or rejected a stale answer);
   *  `'fallback'` means the batch row could not own the answer (row
   *  missing with legacy fields present — e.g. a store wiped mid-flight)
   *  and the legacy single-checkpoint path below proceeds. Absent dep ⇒
   *  batch payloads fall through to the legacy path (which resolves the
   *  single-member v1 ask correctly and throws-to-retry on a
   *  multi-member payload — fail closed, never a partial resume). */
  batchApprovals?: PreflightBatchAnswerHooks;
  upsertOverride?: PreflightOverrideWriter;
}): AskHandlerFn => {
  const answerOne = async (payload: Record<string, unknown>, answer: Answer): Promise<void> => {
    // D-177 P5a — batch-registered asks route through the batch flow.
    if (typeof payload.batch_id === 'string' && payload.batch_id.length > 0) {
      // codex MEDIUM fold — a batch payload with NO batch hooks wired
      // must FAIL CLOSED, not leak into the legacy single-checkpoint
      // path: a multi-member payload's legacy fields anchor only its
      // newest member, so the legacy path would silently resume one of
      // N reviewed actions. Throwing leaves the ask `answered` for the
      // boot sweep to retry once the hooks are wired (production wires
      // them unconditionally with the notification block). The legacy
      // path is reachable for a batch payload ONLY via the hooks'
      // explicit `'fallback'` disposition (the v1 row-missing case,
      // where the legacy fields ARE the single member).
      if (deps.batchApprovals === undefined) {
        throw new Error(
          'gateway.preflight on_answer: payload carries batch_id '
            + `'${payload.batch_id}' but no batch answer hooks are wired — `
            + 'fail closed; retried at next boot',
        );
      }
      // The batch coordinator owns standing-override persistence too. It
      // applies the row's version guard BEFORE writing, so answering a
      // superseded ask can never mutate the owner's policy as a side effect.
      const disposition = await deps.batchApprovals.handleAnswer(payload, answer);
      if (disposition === 'handled') return;
      // 'fallback' — continue into the legacy single-checkpoint path.
    }
    let effectiveAnswer = answer;
    let overrideOffer: PreflightOverrideOffer | undefined;
    const overrideOptionSelected =
      answer.option === NEVER_ASK_OPERATION_OPTION_ID
      || answer.option === RELAX_OPERATION_TO_ASK_OPTION_ID;
    if (overrideOptionSelected) {
      overrideOffer = readPreflightOverrideOffer(payload.owner_override_offer);
      const expectedOverrideOption = overrideOffer?.kind === 'never_ask'
        ? NEVER_ASK_OPERATION_OPTION_ID
        : overrideOffer?.kind === 'relax_to_ask'
          ? RELAX_OPERATION_TO_ASK_OPTION_ID
          : undefined;
      if (overrideOffer === undefined || answer.option !== expectedOverrideOption) {
        throw new Error(
          'gateway.preflight on_answer: standing override option does not match a valid offer',
        );
      }
      if (deps.upsertOverride === undefined) {
        throw new Error(
          'gateway.preflight on_answer: standing override option selected but no writer is wired',
        );
      }
    }
    const checkpointId = payload.checkpoint_id;
    const runId = payload.run_id;
    // D-182 §8 — a recipe-LESS raw-op door payload carries `raw_op_id` instead
    // of `recipe_id` / `gated_step_id`; the resumer reads the full held call
    // off `Checkpoint.raw_op` and never touches those context fields. Detect it
    // first, then validate the variant's required fields.
    const rawOpId = payload.raw_op_id;
    const isRawOp = typeof rawOpId === 'string' && rawOpId.length > 0;
    if (typeof checkpointId !== 'string' || checkpointId.length === 0
      || typeof runId !== 'string' || runId.length === 0) {
      throw new Error(
        'gateway.preflight on_answer: malformed payload — expected '
          + '{ checkpoint_id: string, run_id: string, ... }',
      );
    }
    const recipeId = payload.recipe_id;
    const gatedStepId = payload.gated_step_id;
    if (!isRawOp && (
      typeof recipeId !== 'string'
      || recipeId.length === 0
      || typeof gatedStepId !== 'string'
      || gatedStepId.length === 0
    )) {
      throw new Error(
        'gateway.preflight on_answer: malformed payload — expected '
          + '{ checkpoint_id: string, run_id: string, recipe_id: string, '
          + 'gated_step_id: string } (recipe-bound) or a raw_op_id (raw-op)',
      );
    }
    const authorizationProvenance = readAuthorizationProvenance(
      payload.authorization_provenance,
    );
    const context: PreflightAskContext = {
      ...(isRawOp
        ? { raw_op: { op_id: rawOpId as string } }
        : { recipe_id: recipeId as string, gated_step_id: gatedStepId as string }),
      ...(typeof payload.tool_slug === 'string' ? { tool_slug: payload.tool_slug } : {}),
      ...(typeof payload.risk_tier === 'string' ? { risk_tier: payload.risk_tier } : {}),
      ...(typeof payload.reason === 'string' ? { reason: payload.reason } : {}),
      ...(authorizationProvenance !== undefined
        ? { authorization_provenance: authorizationProvenance }
        : {}),
    };
    const preparedDenial = answer.prepared?.kind === PREPARED_PREFLIGHT_DENIAL_KIND;
    if (preparedDenial) await applyPreparedPreflightDenial(answer, checkpointId, deps.recordPreparedDenial);
    let checkpoint = await deps.checkpointStore.get(checkpointId);
    if (checkpoint === null) {
      // The paused run no longer exists in the system — a staleness
      // guard or a manual delete consumed the checkpoint before the
      // answer arrived. Silent skip: nothing to resume or deny.
      return;
    }
    if (answer.prepared !== undefined && !preparedDenial) {
      const prepared = readPreparedPreflightEdits(answer.prepared, checkpointId);
      if (!['approve', 'allow_session', TRIGGER_PREAPPROVAL_OPTION_ID, KIND_GRANT_OPTION_ID, CHAIN_RULE_OPTION_ID]
        .includes(effectiveAnswer.option)
        && !isBrowserPassOptionId(effectiveAnswer.option)) {
        throw new Error('gateway.preflight on_answer: prepared edits require an approval');
      }
      // The decision is already durable. Retry applies this same winning
      // patch before resuming, including after a failed write or restart.
      checkpoint = await deps.checkpointStore.setArgOverrides(checkpointId, {
        arg_overrides: prepared.arg_overrides,
        ...(prepared.approved_target !== undefined ? { approved_target: prepared.approved_target } : {}),
      });
    }
    // Checkpoint existence is the single-ask stale guard: a consumed/deleted
    // hold cannot mutate standing policy. Persist before resume so the resumed
    // dispatch observes the ruling selected alongside its approval.
    if (overrideOffer !== undefined) {
      const revision = payload.owner_override_policy_revision;
      if (revision !== undefined && (typeof revision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(revision))) {
        throw new Error('gateway.preflight on_answer: malformed standing-policy revision');
      }
      await deps.upsertOverride!(overrideOffer, {
        decision_id: JSON.stringify(['preflight', runId, checkpointId]),
        answered_at: answer.answered_at,
        holds: [{ run_id: runId as string, checkpoint_id: checkpointId, ...(isRawOp ? { raw_op: true as const } : {}) }],
        ...(revision !== undefined ? { policy_revision: revision } : {}),
      });
      effectiveAnswer = { ...answer, option: 'approve' };
    }
    if (
      effectiveAnswer.option === 'approve'
      || effectiveAnswer.option === 'allow_session'
      || isBrowserPassOptionId(effectiveAnswer.option)
      || effectiveAnswer.option === TRIGGER_PREAPPROVAL_OPTION_ID
      || effectiveAnswer.option === KIND_GRANT_OPTION_ID
      || effectiveAnswer.option === CHAIN_RULE_OPTION_ID
    ) {
      // D-177 P3 — `allow_session` is approve PLUS a mint instruction: the
      // resume context carries the bounds the ask offered (read back off the
      // persisted payload — the snapshot taken at raise time), and the
      // resumer threads them to the engine as the gated step's mint marker.
      // The bounds are forwarded ONLY for an `allow_session` answer — a
      // plain `approve` on an offering ask must not mint. Fail-open on the
      // GRANT only: a malformed/absent `session_grant` payload (the block
      // already rejects an option the ask never offered, so this is
      // defense-in-depth against corrupted persisted state) degrades to a
      // plain approve — the human's "go ahead" is honored; the convenience
      // grant is dropped.
      const grant =
        effectiveAnswer.option === 'allow_session' && (isRawOp || payload.session_grant_decision_version === 1)
          ? readSessionGrantPayload(payload.session_grant)
          : undefined;
      // D-335 slice F — a site answer is approve PLUS the pass the hold offered, which the
      // resumer reads off the checkpoint, where the hold recorded it. An offer that no longer
      // reads degrades to a plain approve, as a malformed grant does above.
      const passOffer = readBrowserPassOffer(checkpoint.preflight_context?.browser_pass);
      const pass =
        isBrowserPassOptionId(effectiveAnswer.option)
        && passOffer !== undefined && optionsForBrowserPass(passOffer).some(choice => choice.id === effectiveAnswer.option)
          ? browserPassKindOfOption(effectiveAnswer.option)
          : undefined;
      // D-341 slice B2 — "Always allow for this …" is approve PLUS the pre-approval the hold
      // offered, which the resumer reads off the checkpoint. An offer that no longer reads
      // degrades to a plain approve, as a site answer's does.
      const triggerGrant = effectiveAnswer.option === TRIGGER_PREAPPROVAL_OPTION_ID
        && readTriggerPreapprovalOffer(checkpoint.preflight_context?.trigger_preapproval) !== undefined;
      // D-177 N.15 — "Allow in this chat" is approve PLUS the grant the hold offered,
      // which the resumer reads off the checkpoint. An offer that no longer reads degrades to a plain
      // approve, as a trigger's does.
      const kindGrant = effectiveAnswer.option === KIND_GRANT_OPTION_ID
        && readKindGrantOffer(checkpoint.preflight_context?.kind_grant) !== undefined;
      // D-409 ruling 16 — "Always allow (30 days / 100 uses)" is approve PLUS the rule the hold offered, which the
      // resumer makes from the checkpoint. An offer that no longer reads degrades to a plain approve.
      const chainRule = effectiveAnswer.option === CHAIN_RULE_OPTION_ID
        && readChainRuleAskOffer(checkpoint.preflight_context?.chain_rule_offer) !== undefined;
      await deps.resumer.resumeRun(checkpoint, {
        ...context,
        approved_at: effectiveAnswer.answered_at,
        ...(grant !== undefined ? { session_grant: grant } : {}),
        ...(grant !== undefined && !isRawOp && payload.session_grant_decision_version === 1
          ? { session_grant_decision_version: 1 as const } : {}),
        ...(pass !== undefined ? { browser_pass_kind: pass } : {}),
        ...(pass !== undefined && payload.browser_pass_decision_version === 1
          ? { browser_pass_decision_version: 1 as const } : {}),
        ...(triggerGrant ? { trigger_preapproval_answer: true as const } : {}),
        ...(triggerGrant && payload.trigger_preapproval_decision_version === 1
          ? { trigger_preapproval_decision_version: 1 as const } : {}),
        ...(kindGrant ? { kind_grant_answer: true as const } : {}),
        ...(kindGrant && payload.kind_grant_decision_version === 1
          ? { kind_grant_decision_version: 1 as const } : {}),
        ...(chainRule ? { chain_rule_answer: true as const } : {}),
        ...(chainRule && payload.chain_rule_decision_version === 1
          ? { chain_rule_decision_version: 1 as const } : {}),
      });
    } else {
      // Any other answer is treated as deny. The closed option lists
      // pre-validate to `approve`/`allow_session`/the site answers/`deny` at the block's
      // selection layer; this is a defense-in-depth narrow.
      await deps.resumer.denyRun(checkpoint, context);
    }
    // Consume — idempotent. A crash between `resumeRun`/`denyRun` and
    // this delete leaves the checkpoint to a boot-sweep retry; the
    // host's callbacks MUST be safe to call again on the same input.
    await deps.checkpointStore.delete(checkpointId);
  };
  return (payload, answer) => typeof payload.raw_op_id === 'string' && typeof payload.checkpoint_id === 'string'
    ? afterItsOtherAnswer(deps.checkpointStore, payload.checkpoint_id, () => answerOne(payload, answer))
    : answerOne(payload, answer);
};

/** D-433 — a change on a card has two approvals once its line is answered alone: the card's, and its own. Their answers to
 *  that one change wait for each other, so the later one finds its hold used up and does nothing. Without this a no that
 *  came while a yes was making the change wrote "refused" over it. Never for another change's answer. */
const answering = new WeakMap<object, Map<string, Promise<void>>>();
export const afterItsOtherAnswer = async (store: object, checkpoint_id: string, answer: () => Promise<void>): Promise<void> => {
  const running = answering.get(store) ?? new Map<string, Promise<void>>();
  answering.set(store, running);
  const mine = (running.get(checkpoint_id) ?? Promise.resolve()).catch(() => undefined).then(answer);
  running.set(checkpoint_id, mine);
  try {
    await mine;
  } finally {
    if (running.get(checkpoint_id) === mine) running.delete(checkpoint_id);
  }
};

/** Register the `gateway.preflight` `on_answer` handler with the
 *  notification block. Call once at boot, before live traffic — the
 *  block re-dispatches a persisted answer to the function registered
 *  here (the registration is per-process; the persisted
 *  `(kind, payload)` is what is durable). */
export const registerPreflightHandler = (
  notifier: PreflightNotifier,
  deps: {
    checkpointStore: CheckpointStore;
    resumer: PreflightResumer;
    recordPreparedDenial?: (answer: Answer) => Promise<void>;
    batchApprovals?: PreflightBatchAnswerHooks;
    upsertOverride?: PreflightOverrideWriter;
    /** D-410 slice 10, part 3 — a held batch's Hold (`createGatheredPreflightAnswerHandler`). */
    holdEach?: HeldBatchHold;
  },
): void => {
  notifier.registerAskHandler(
    PREFLIGHT_HANDLER_KIND,
    createPreflightAnswerHandler(deps),
  );
  notifier.registerAskHandler(
    PREFLIGHT_GATHERED_HANDLER_KIND,
    createGatheredPreflightAnswerHandler(deps),
  );
};

/** D-177 §N.15.9 — the answer to a round's gathered approval, given to each member's own
 *  `gateway.preflight` handler in the listed order: approve resumes each as approved, deny
 *  declines each, and a standing answer ("Allow in this chat", or a scheduled prompt's "Always
 *  allow for this scheduled prompt") is given with the first member's answer and the rest are
 *  approved (each member's own answer would grant once per run). Every member is answered even
 *  when one throws; the first error is rethrown after, so the block retries and the members
 *  already answered, their checkpoints consumed, are skipped then.
 *
 *  D-410 slice 10, part 3 — a held batch (`held_batch` on its payload): Release is an Approve of each member; any
 *  other answer is its Hold, which answers none of them and hands them to the host's `holdEach`, each to get an
 *  approval of its own with no notice of its own. ⛔ Never a Deny of each: that would hand every case over, and is
 *  what an answer this handler did not know used to become. */
export const createGatheredPreflightAnswerHandler = (
  deps: Parameters<typeof createPreflightAnswerHandler>[0] & {
    /** Host-implemented: the leaf cannot raise a raw hold's own ask. Absent ⇒ a Hold throws, so nothing goes and the
     *  block replays the answer. */
    readonly holdEach?: HeldBatchHold;
  },
): AskHandlerFn => {
  const answerOne = createPreflightAnswerHandler(deps);
  return async (payload: Record<string, unknown>, answer: Answer) => {
    const members = Array.isArray(payload.members)
      ? payload.members.filter((member): member is Record<string, unknown> =>
        member !== null && typeof member === 'object' && !Array.isArray(member))
      : [];
    const held = payload.held_batch === true;
    // Only Release lets a held batch's calls go; whatever else it is answered is its Hold.
    const release = held && answer.option === HELD_BATCH_RELEASE_OPTION_ID;
    if (held && !release) {
      if (deps.holdEach === undefined) throw new Error('a held batch\'s Hold has no host to raise each call\'s own ask');
      await deps.holdEach(members);
      return;
    }
    if (payload.card === true && answer.option === CARD_ONE_BY_ONE_OPTION_ID) {
      if (deps.holdEach === undefined) throw new Error('a card\'s "One by one" has no host to raise each change\'s own ask');
      await deps.holdEach(members, { sent: true });
      return;
    }
    let failed: unknown;
    let standing = answer.option === KIND_GRANT_OPTION_ID || answer.option === TRIGGER_PREAPPROVAL_OPTION_ID
      || answer.option === CHAIN_RULE_OPTION_ID;
    let first = true;
    for (const member of members) {
      try {
        // D-433 — a line answered alone before is passed over, so what stands is given with the first that still waits.
        if (payload.card === true && await deps.checkpointStore.get(String(member.checkpoint_id)) === null) continue;
        const option = release || (standing && !first) ? PREFLIGHT_ASK_OPTIONS[0].id : answer.option;
        first = false;
        await answerOne(member, { ...answer, option });
      } catch (error) {
        failed ??= error;
      }
    }
    if (failed !== undefined) throw failed;
  };
};

/** D-177 §N.15.9 — is this ask an approval of held calls: a call's own (`gateway.preflight`, one
 *  hold or a batch) or a round's gathered one? What holds back an approval (the owner's pause) holds
 *  back both. */
export const isPreflightApprovalKind = (kind: string): boolean =>
  kind === PREFLIGHT_HANDLER_KIND || kind === PREFLIGHT_GATHERED_HANDLER_KIND;

/** D-177 §N.15.9 — the holds an approval answers, as its payload names them (its checkpoint, its
 *  run, either or both): a call's own ask its one, a gathered approval each member's. Empty for any
 *  other ask. A reader matches the field it holds, so a hold named by its run alone is still found by
 *  its run, as a call's own ask always was. */
export const preflightAskHolds = (
  ask: { readonly handler_kind: string; readonly handler_payload: Record<string, unknown> },
): ReadonlyArray<{ readonly checkpoint_id?: string; readonly run_id?: string }> => {
  const holdOf = (payload: unknown): ReadonlyArray<{ readonly checkpoint_id?: string; readonly run_id?: string }> => {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return [];
    const { checkpoint_id, run_id } = payload as { checkpoint_id?: unknown; run_id?: unknown };
    const checkpoint = typeof checkpoint_id === 'string' && checkpoint_id.length > 0 ? checkpoint_id : undefined;
    const run = typeof run_id === 'string' && run_id.length > 0 ? run_id : undefined;
    return checkpoint === undefined && run === undefined ? [] : [{
      ...(checkpoint !== undefined ? { checkpoint_id: checkpoint } : {}),
      ...(run !== undefined ? { run_id: run } : {}),
    }];
  };
  if (ask.handler_kind === PREFLIGHT_HANDLER_KIND) return holdOf(ask.handler_payload);
  if (ask.handler_kind !== PREFLIGHT_GATHERED_HANDLER_KIND || !Array.isArray(ask.handler_payload.members)) return [];
  return ask.handler_payload.members.flatMap(holdOf);
};

/** D-177 §N.15.9 — does this ask hold that checkpoint? A call's own ask names it; a gathered
 *  approval lists every member's. The boot sweep pairs a hold with its ask by this, so a gathered
 *  ask is never raised again for one of its members. */
export const preflightAskHoldsCheckpoint = (
  ask: { readonly handler_kind: string; readonly handler_payload: Record<string, unknown> },
  checkpoint_id: string,
): boolean => preflightAskHolds(ask).some((hold) => hold.checkpoint_id === checkpoint_id);

/** D-410 slice 10, part 3 — a held batch's Hold, as the host does it: each member (its own answer payload, as the
 *  batch's ask keeps it) given an approval of its own with no notice of its own, recorded on its hold. Throws to have the
 *  answer replayed; a member already given its own is never given another. */
export type HeldBatchHold = (
  members: ReadonlyArray<Record<string, unknown>>,
  /** D-433 — `sent`: each one's approval goes out as any does, for a card answered "One by one". */
  how?: { readonly sent?: true },
) => Promise<void>;

/** D-177 §N.15.9 — one held call of a round's gathered approval: its checkpoint and the ask its
 *  hold would have raised, and what it does, for the approval's list (its arguments as resolved,
 *  and a line to fall back on). */
export interface GatheredHoldAsk {
  readonly checkpoint: Checkpoint;
  readonly context: PreflightAskContext;
  readonly item: ListedCall;
}

/** D-177 §N.15.9 — a round's gathered approval: one member asks as its hold would have; two or
 *  more ask once, in the first one's words (its recipe, its op, its connection, which they share),
 *  every member listed, with each one's own answer payload for the answer to go to. The names the
 *  members carry are all kept (a mailbox's address, a contact's name). */
export const buildGatheredPreflightAsk = (
  members: ReadonlyArray<GatheredHoldAsk>,
  /** D-410 slice 10, part 3 — `held`: a batch an AI automation held past its limits, answered Release or Hold. One
   *  member is still its own ask, with Approve and Deny: all Hold would leave of it.
   *  D-433 — `card`: a reply's card; `mixed` where its changes are of different kinds. One change alone asks as ever. */
  opts?: { readonly held?: true; readonly card?: { readonly mixed: boolean } },
): PreflightAsk => {
  const [lead] = members;
  if (lead === undefined) throw new Error('a gathered approval needs at least one held call');
  if (members.length === 1) return buildPreflightAsk({ checkpoint: lead.checkpoint, context: lead.context });
  const answers = members.map((member) =>
    buildPreflightAsk({ checkpoint: member.checkpoint, context: member.context }).handler.payload);
  // D-177 §N.15.9 (1c-b) — a chat's own write is listed as its own approval lists it: its kind's
  // title, and its arguments as the owner reads them, the records by their names.
  const calls = members.flatMap(({ checkpoint: { raw_op, preflight_context } }) => raw_op?.tier1_tool === undefined ? []
    : [{ tool: raw_op.tier1_tool, args: raw_op.op_args, labels: preflight_context?.value_labels, conflicts: preflight_context?.memory_conflicts }]);
  const mixed = opts?.card?.mixed === true;
  const { title, each } = calls.length !== members.length ? { title: undefined, each: undefined }
    // Each line of a mixed card has its own kind's title, so its rows need say nothing a shared one leaves out.
    : mixed ? { title: undefined, each: calls.map((call) => tier1CallDetails(call.tool, call.args, call.labels, call.conflicts)) }
      : tier1CallsDetails(calls);
  const clauses = [...new Set(members.map(({ checkpoint: held, context }) => tier1HoldOf(held, context.risk_tier)?.clause))];
  const listed = members.map((member, index) => {
    const shown = each?.[index];
    const tier1 = tier1HoldOf(member.checkpoint, member.context.risk_tier);
    if (tier1 === undefined || shown === undefined) {
      // A browser ref, or the same words typed twice, can mean different things on two pages.
      const { browser_target, value_labels } = member.checkpoint.preflight_context ?? {};
      if (member.item.labels !== undefined) return { item: member.item };
      if (browser_target) return { item: { ...member.item, labels: value_labels ?? {} } };
      return { item: member.item, labels: value_labels };
    }
    // 2026-12-23 — each value by its own call's name for it: of two tasks moved to one day, both had the first one's old
    //   date. The people a call carries are named alike in every one.
    const args_preview = Object.fromEntries(Object.entries(shown.args)
      .map(([key, value]) => [key, approvalValueLabel(shown.labels, key, value) ?? value]));
    const people = shown.labels?.[ANY_ARGUMENT];
    return { item: { summary: tier1.title, args_preview }, labels: people === undefined ? undefined : { [ANY_ARGUMENT]: people } };
  });
  let labels: ReturnType<typeof mergeValueLabels>;
  for (const entry of listed) labels = mergeValueLabels(labels, entry.labels);
  // Never the lead's own names: they would name the others' values too.
  // D-429 §3.2 — only the combined warning belongs above the list, never the lead's own.
  const held_details = gatheredWarnings(members.map((member) => member.checkpoint.preflight_context?.held_details));
  const checkpoint: Checkpoint = { ...lead.checkpoint,
    preflight_context: { ...lead.checkpoint.preflight_context, value_labels: labels, held_details } };
  return buildPreflightAsk({
    checkpoint,
    context: {
      ...lead.context,
      gathered: {
        items: listed.map((entry) => entry.item),
        members: answers,
        ...(title !== undefined ? { title } : {}),
        ...(opts?.held === true ? { held: true as const } : {}),
        ...(opts?.card !== undefined
          ? { card: mixed ? { mixed: { clause: clauses.length === 1 ? clauses[0] : MIXED_WRITES_CLAUSE } } : {} } : {}),
      },
    },
  });
};

/** D-177 §N.15.9 — raise a round's gathered approval (`buildGatheredPreflightAsk`). Returns the
 *  ask's id, for each member's hold to record. */
export const raiseGatheredPreflightAsk = async (
  notifier: PreflightNotifier,
  members: ReadonlyArray<GatheredHoldAsk>,
  opts?: Parameters<typeof buildGatheredPreflightAsk>[1],
): Promise<{ ask_id: string }> => {
  const { message, options, handler, extras } = buildGatheredPreflightAsk(members, opts);
  return extras ? notifier.ask(message, options, handler, undefined, extras)
    : notifier.ask(message, options, handler);
};

/** Raise the preflight `notification.ask` for a freshly-persisted
 *  checkpoint (A.2 step 3). The host calls this immediately after
 *  writing the checkpoint. Returns the minted `ask_id` so the host
 *  can record `checkpoint_id` ↔ `ask_id` on the run anchor (D-157 §
 *  A.3) — that pairing lets a boot sweep find an `awaiting_approval`
 *  run and confirm its ask is still pending in D-158. */
export const raisePreflightAsk = async (
  notifier: PreflightNotifier,
  args: { checkpoint: Checkpoint; context: PreflightAskContext },
  /** D-410 slice 10, part 3 — how it is asked, beside what the ask itself carries: `listed_only` for a call a held
   *  batch's Hold keeps waiting, listed with no notice of its own. */
  asked?: { readonly listed_only?: true },
): Promise<{ ask_id: string }> => {
  const { message, options, handler, extras } = buildPreflightAsk(args);
  const all = asked?.listed_only === true ? { ...extras, listed_only: true as const } : extras;
  return all ? notifier.ask(message, options, handler, undefined, all)
    : notifier.ask(message, options, handler);
};

/** D-210 Phase C — the PASSIVE twin of `raisePreflightAsk`.
 *
 *  Same moment, same durable hold, different device surface: instead of an
 *  actionable approve/deny card this fires a fire-and-forget heads-up and
 *  the item is reviewed in the inbox. The caller picks between the two on
 *  the owner's `inbox_fanout_mode` — ONE surface per item, never both.
 *
 *  ⚠ THIS IS NOT A WEAKER GATE. The checkpoint is already written and the
 *  run is already paused when this fires; nothing proceeds until the owner
 *  releases it from the inbox. What changes is only how they hear about
 *  it. Read `notify` here as "the question is waiting elsewhere", never as
 *  "no question was asked".
 *
 *  Returns nothing — deliberately. `raisePreflightAsk` returns an `ask_id`
 *  so the host can pin `checkpoint_id ↔ ask_id` on the run anchor; a
 *  passive notify mints no durable ask, so the anchor stays ask-less and
 *  the inbox releases it through the no-ask path
 *  (`reception-inbox-no-ask-release.ts`). An anchor whose `ask_id` is
 *  absent is the SIGNAL that this happened.
 *
 *  ── Why it does not reuse the ask body ─────────────────────────────
 *  `buildPreflightAsk`'s text is composed around a question it puts last,
 *  because that is what the buttons answer. Delivered with no buttons it
 *  would read as a question the owner cannot answer — the surface would
 *  be asking something it has no way to hear back on. So the body is
 *  written for what it is: a statement that something is held, plus where
 *  to go. It carries the same identifying facts (what, on which account,
 *  which tier) — a passive notice that omitted them would be an
 *  interruption with no information in it.
 *
 *  ⛔ IN THE OWNER'S WORDS, AS THE ASK IS (owner, 2026-10-20). It was left out
 *  when the ask moved to them, and read "Waiting for you: core.task.create
 *  (write)" over "Recipe recued-core/reception-intake-materialize asked to run
 *  core.task.create on personal.", and it told the owner a task kept in Recued
 *  changed data "outside Recued". It now takes the ask's title, opening,
 *  consequence and "Started by:" line, from the same helpers. It leaves out the
 *  ask's `Technical:` line: that line is there for the approval card, which
 *  reads it, and this notice has no card. A hold with no recorded title (an
 *  older checkpoint) keeps the old sentence, as the ask does. */
export const raisePreflightNotify = async (
  notifier: PreflightNotifier,
  args: { checkpoint: Checkpoint; context: PreflightAskContext },
): Promise<void> => {
  const { checkpoint, context } = args;
  // Same vocabulary the ask body uses, so the two surfaces name the same
  // call the same way.
  const named = context.raw_op?.op_id ?? context.tool_slug;
  const action = named === undefined ? 'a boundary-crossing call' : spokenAction(named);
  const onConnection = connectionPhrase(context.connection_name, named);
  const recipeTitle = context.raw_op === undefined ? recipeTitleOf(checkpoint) : undefined;
  const tier1 = tier1HoldOf(checkpoint, context.risk_tier);

  const opening =
    tier1 !== undefined
      ? `${tier1.proposer} asked to ${lowerFirst(tier1.title)}.`
      : context.raw_op !== undefined
      ? `An AI agent asked to run ${action}${onConnection}.`
      : recipeTitle !== undefined
        ? `"${recipeTitle}" is waiting for your approval${onConnection}.`
        : `Recipe ${clipRecipeId(context.recipe_id)} asked to run ${action}${onConnection}.`;
  // The calls it covers, read as the ask reads them. A foreach hold's cover is
  // on the checkpoint, so a hold covering several items is never proved local
  // from one of them.
  const cover = readForeachCover(
    context.foreach_cover ?? checkpoint.preflight_context?.foreach_cover,
  );
  const clause = tier1 !== undefined ? tier1.clause : heldConsequence(
    context.risk_tier,
    named,
    coveredCallArgs(checkpoint, undefined, cover),
    checkpoint,
  );
  const held =
    clause !== undefined
      ? `${clause}, so Recued is holding it for you.`
      : 'Recued is holding it for you.';
  const startedBy = startedByPhrase(checkpoint.preflight_context?.origin_actor);
  const startedByLine = startedBy !== undefined ? `\n\nStarted by: ${startedBy}.` : '';
  const reasonLine =
    context.reason !== undefined && context.reason.length > 0
      ? `\n\nReason: ${withUnseenSaid(context.reason)}`
      : '';

  // The ask's subject: the notice names the hold as its approval would have.
  // The tier is said in words only where it changes the decision; the body's
  // second line states it in full.
  const subject = tier1?.title ?? recipeTitle ?? titleSubject(named, onConnection);
  await notifier.notify({
    title:
      subject !== undefined
        ? `Waiting for you: ${subject}${tierTitleWords(context.risk_tier, clause)}`
        : 'Waiting for you',
    // No question, and no implied deadline: the closing line says where the
    // decision lives, because this surface cannot take one.
    text:
      `${opening}\n${held}${startedByLine}${reasonLine}`
      + '\n\nNothing happens until you review it in your inbox.',
  });
};
