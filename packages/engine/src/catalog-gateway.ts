/** D-165 P0 — catalog-form gateway routing (engine side).
 *
 *  When a recipe step targets a *catalog-form* ingredient (its manifest
 *  carries a non-empty `operations` map), the engine routes the call
 *  through this module instead of the plain adapter path. The flow:
 *
 *    1. Read `{ operation, args, connection }` off the step input.
 *    2. Resolve the LOCAL-ONLY per-connection operation profile via
 *       `ctx.connectionProfileResolver`.
 *    3. `resolveCatalogOperationPolicy` → effective (catalog-derived) risk
 *       + grant + approval verdict (Invariant 1).
 *    4. `deny`  → emit a failed gateway audit row, throw (step fails).
 *       `ask`   → throw `PreflightRequiredSignal`; the engine's step loop
 *                 catches it, snapshots `step.*`, and ends the run with
 *                 `awaiting_approval` (D-157 Flow 2 — pause/checkpoint/ask).
 *                 On resume the gated step carries
 *                 `stepMeta.preflight_admitted` and falls through to
 *                 execute (the approval the user just granted).
 *       `admit` → execute via DIRECT surface dispatch: translate the
 *                 operation's API surface binding
 *                 (`surfaces.api.executes[operation_id]`) into connection-api
 *                 wire params and dispatch the catalog ingredient under its
 *                 OWN slug, then emit a success/failed audit row.
 *
 *  D-165 RUNTIME — direct surface dispatch supersedes the P1 `delegates_to`
 *  wrapper-delegation seed. The gateway no longer borrows a pre-existing
 *  simple-form wrapper to carry the wire details; it builds the connection-api
 *  call straight from the operation's declared REST binding (method + path +
 *  static query/headers) and the caller's `args`, then dispatches the catalog
 *  ingredient (`kind: 'connection'`) so the connection adapter does the real
 *  IO. The executor routes by the ingredient's kind WITHOUT re-entering this
 *  catalog branch (catalog-form detection lives in `runStep`, upstream of
 *  `ctx.ingredientExecutor`) — no double-gate, no wrapper hop. The binding
 *  owns the method/path/connection triple (Invariant 4): caller `args` supply
 *  only the per-call payload + path params and cannot redirect the call.
 *
 *  The audit row (Invariant 5) is emitted on every attempt — gate deny, a
 *  missing/unsupported binding, execution success, and execution failure —
 *  but NOT on an `ask` pause (no call has happened yet; it audits when it
 *  actually runs after resume).
 *
 *  Spec: D-165 § Runtime flow / Invariants 1 + 4 + 5.
 */

import {
  fixedQuery,
  heldArgsPreview,
  listedArgumentNames,
  cliToolPolicyOfRuntime,
  CHUNKED_UPLOAD_WIRE_PREFIX,
  CHUNKED_UPLOAD_WIRE_WALK_KEY,
  HTTP_UPLOAD_WIRE_FIELD_KEY,
  HTTP_AUTH_BODY_FIELDS_WIRE_KEY,
  HTTP_UPLOAD_WIRE_KIND_KEY,
  HTTP_UPLOAD_WIRE_TUS_KEY,
  HTTP_UPLOAD_WIRE_MAX_BYTES_KEY,
  D165_CONTRACT_SCHEMA,
  PAGINATION_MAX_PAGES,
  PAGINATION_MAX_RECORDS,
  RECORDS_MAX_PAGE_SIZE,
  RECORDS_MAX_SEARCH_ROWS,
  PreflightRequiredSignal,
  SESSION_GRANT_RISK_TIERS,
  canonicalArgHash,
  captureResourceReview,
  checkPathScope,
  closedRequestSchemaViolation,
  deriveOriginUnit,
  collectOperationAuthorityPaths,
  operationPathTemplate,
  composeForRole,
  extractScopedDestinationEmails,
  isLockedInputKey,
  isPaginationStyle,
  isPreflightRequiredSignal,
  isRealtimeApiBindingKind,
  mergeRoleResults,
  CLI_REACHABILITY_OWNER_PRINCIPAL,
  type ProgramSwitchDetail,
  opGrantEntry,
  cliPrincipalFromExecutionSource,
  contractUnavailableSentence,
  projectResolvedArgs,
  projectToResolution,
  readOwnerOperationOverride,
  standingClosureAdmits,
  operationSpecHash,
  PlatformRecordIdError,
  QualifiedWorkEntityIdError,
  routePlatformRecordOperationArgs,
  resolveCatalogOperationPolicy,
  resolveCliReachabilityPolicy,
  honorsAuthoredNever,
  resolveTrustCeiling,
  AI_DECIDED_WRITE_CEILING,
  lowerTrustCeiling,
  routeQualifiedWorkEntityOperationArgs,
  CONTRACTED_DEFAULT_TRUST_CEILING,
  isRecordsExecutionBinding,
  recordsPrincipalFromExecutionSource,
  CONNECTION_NOT_ADMITTED_DETAIL,
  chainMayStandIn,
  aiAutomationOf, aiAutomationTurnBookingOf,
  authorAlwaysOf,
  gridAdmission,
  operationTermsOf,
  // D-410 slice 12e, its fourth part — the terms that hold for this call.
  termsForCall,
  // D-410 slice 2 — the tripwires, read as the gate reads an op; and the ledger of what a run nobody watched made.
  operationTripwireOf,
  runNobodyWatches,
  ledgerStampsFor,
  // D-410 slice 6 — reach at the gate: an AI automation reads only its reach, and the sender's own records.
  AI_AUTOMATION_REACH_REFUSALS,
  aiAutomationTurnReachOf,
  decideAiAutomationRead,
  senderRecordsOnly,
  type AiAutomationReadDecision,
  // D-419 slice 3 — what a goal's own turn would send or change asks every time.
  goalWakeOf,
  reviewedEachTime,
  RISK_TIER_RANK,
  type AdmissionDecision,
  // D-410 slice 1c — the checks Recued writes for an op's terms, against the record a call settles.
  checkCallAgainstRecord,
  argAtPath,
  recipeCodeForRpcRefusal,
  termsCheckedAgainstRecords,
  // D-410 part 5c — Make a booking's time must be free.
  bookingFreeTimePlan,
  bookingFreeTimeRefusal,
  bookingTermRecord,
  recuedBookingFreeTime,
  type OpTermDeclaration,
  type OpTermRefusal,
  // D-410 slice 8 — Recued's own ledger of payouts.
  payeeKeyOf,
  payeeLabelOf,
  payoutDifferences,
  payoutFactsOf,
  payoutReadBackArgs,
  payoutReadBackOf,
  payoutStillPays,
  aiAutomationAskRows,
  payoutSumsPieces,
  payoutTermsOf,
  type OpReadBack,
  type PayoutLedgerEntry,
  // D-410 slice 12a, step 1 — the stop list holds outreach back (Purpose, §3.2).
  stopListRefusalOf,
  // D-410 slice 9 — the owner's two lifts.
  counterpartyOf,
  decidePayoutLift,
  opLiftChecksOf,
  opLiftTermsHash,
  ownerLiftHolds,
  settlesLedgerRefOf,
  type GatewayLiftAudit,
  type OpLiftLevel,
  type OwnerOpLift,
  type PayoutLedgerTerm,
  type PayoutLiftFacts,
  // D-410 ruling 16 — the owner's own checks.
  causesOfRecuedRecordChecks,
  checkCallAgainstRecordPast,
  ownerCheckCannotVerdict,
  ownerCheckCompares,
  ownerCheckDefinitionHash,
  recuedRecordChecksOfTerms,
  ownerCheckMadeByRunVerdict,
  ownerCheckNoLedgerVerdict,
  ownerCheckRefusal,
  ownerCheckSourceKey,
  ownerCheckUnreadableRowVerdict,
  ownerCheckUsedVerdict,
  ownerCheckVerdict,
  readLedgerRefOf,
  readOwnerChecks,
  recuedRecordCheckOf,
  type GatewayOwnerChecksAudit,
  type OpTermRefusalCause,
  type OwnerCheck,
  type OwnerCheckRead,
  type OwnerCheckSourceRead,
  type OwnerCheckVerdict,
  // D-410 ruling 16, part 5c — a colleague's yes.
  isOneOfAddresses,
  OWNER_CHECK_PERSON_HOURS,
  ownerCheckPersonCannotAskVerdict,
  ownerCheckPersonDeclinedVerdict,
  ownerCheckPersonExpiredVerdict,
  ownerCheckPersonWithdrawnVerdict,
  ownerCheckPersonActionRows,
  type OwnerCheckPersonAnswer,
  type OwnerCheckPersonHold,
  type OwnerCheckAiConfirmation,
  ownerCheckRecordOf,
  ownerCheckChains,
  ownerCheckFallsThrough,
  vendorLabel,
} from '@recued/contracts';
// D-217 § 9.8 — the walk's plan lives in `@recued/ingredients` (the sequencer
// that drives it is the connection adapter). engine → ingredients is the
// allowed direction of the project graph; the engine reaches in only for
// `planChunkedUpload`, to size the act before it dispatches, and for the reader
// of an app's no (`graphql-refusal.ts`), which the adapter cleans of its keys.
import { graphqlRefusal, graphqlRefusalLine, planChunkedUpload } from '@recued/ingredients';
import {
  assertNestedRunCompleted,
  assertNoRecipeCycle,
  extendHeldRecipes,
} from './local-recipe-cycle.js';
import { stoppedReading } from './list-coverage.js';
import { throwIfRunKilled } from './lane.js';
import type {
  OperationSpec,
  ApiExecutionBinding,
  ApiExecutionBindingKind,
  ArgHashes,
  ChunkedUploadWalkInput,
  CatalogDenyReason,
  CatalogOperationResolution,
  CliMethodBinding,
  DispatchRole,
  GatewayCallAudit,
  GraphQLExecutionBinding,
  McpExecutionBinding,
  IngredientManifest,
  ListPart,
  OpenProjectionComputation,
  OperationPaginationSpec,
  OperationRiskTier,
  OwnerOverridePolicy,
  PaginationStyle,
  PathScopeCheck,
  PreflightApprovedTarget,
  PreflightOverrideOffer,
  ProviderApiSurface,
  ResolutionContext,
  RestExecutionBinding,
  RiskTier,
  RecordsExecutionBinding,
  RoleComposition,
  StepMeta,
  StepOptions,
  RecipeErrorCode,
} from '@recued/contracts';
import type {
  ExecutionContext,
  ListPositionOf,
  PreparedOperationBoundWebhookDispatch,
} from './types.js';

/** The catalog-form call shape lifted off a resolved step input. */
interface CatalogCall {
  operation_id: string;
  /** Connection record name the operation dispatches against. */
  connection_name: string;
  /** Transport kind for audit `surface_kind`, when the input declares it
   *  (`connection_kind`). Best-effort — undefined when not present. */
  surface_kind?: string;
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

/** D-177/D-211 catalog-gate loop — true for the tiers a session grant may
 *  absorb an `ask` for: read / write / admin. `destructive` never grants.
 *  Approval provenance separately rejects every `always`. Pre-gates lookup so a
 *  non-grantable catalog op never consults grants. */
const isSessionGrantableTier = (tier: string): boolean =>
  (SESSION_GRANT_RISK_TIERS as readonly string[]).includes(tier);

/** Coerce a value to a plain object, else `{}` — used to read the catalog
 *  call's `args` (the per-call connection-api wire payload the gateway folds
 *  into the surface dispatch input). */
const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Lift the catalog-form call off the step input + the caller-resolved
 *  connection name. `connectionName` is resolved by the engine (the
 *  step-level `connection` field — a `{{ref}}` — resolved against the
 *  stores; see `runIngredient`), NOT read raw from `input` here. The
 *  `operation` key is read raw and STATIC-ONLY in P0: a `{{ref}}`-shaped
 *  operation won't match any declared key and fails closed
 *  (`operation_not_declared`). Dynamic operation selection — and the
 *  resume-binding it would require (Inv-2 hardening) — is P1+. */
const extractCatalogCall = (
  input: Record<string, unknown>,
  connectionName: string,
): CatalogCall => ({
  operation_id: asString(input.operation),
  connection_name: connectionName,
});

const surfaceKindForOperation = (
  manifest: IngredientManifest,
  operationKey: string,
): string | undefined => {
  if (manifest.surfaces?.api?.executes?.[operationKey] !== undefined) return 'api';
  if (manifest.surfaces?.connector?.executes?.[operationKey] !== undefined) return 'connector';
  if (manifest.surfaces?.records?.executes?.[operationKey] !== undefined) return 'records';
  return undefined;
};

/** True iff the op's api binding produces a synchronous HTTP dispatch
 *  (`execInput`). Delegates to the transport protocol registry
 *  (`protocolExecutorFor(...).producesDispatch`) — the SAME source the
 *  dispatch-time `execInput` computation below resolves through — so the
 *  authorization-kind discriminator and the dispatch-kind discriminator can
 *  never disagree (a `rest` binding, or a non-`subscription` `graphql` binding;
 *  a realtime subscription kind has no executor → false). */
const apiBindingProducesDispatch = (
  manifest: IngredientManifest,
  operationKey: string,
): boolean => {
  const binding = manifest.surfaces?.api?.executes?.[operationKey];
  const ex = protocolExecutorFor(binding);
  return ex !== undefined && binding !== undefined && ex.producesDispatch(binding);
};

/** D-182 §6/§7 — the gateway's per-kind discriminator. A catalog op is a `cli`
 *  op iff its connector binding is `cli_invocation` (the decomposer lowers a
 *  `kind: 'cli'` ingredient to a connector surface with `cli_invocation`
 *  bindings + `wire_protocol: 'cli_invocation'`; the manifest's top-level
 *  `kind` is always `connection` for a catalog-form ingredient, so the BINDING
 *  is the real discriminator). A `cli` op authorizes via a per-contract
 *  reachability allowlist, never a connection profile (§7.2).
 *
 *  The discriminator ALIGNS with the dispatch precedence (codex HIGH): dispatch
 *  prefers a dispatchable api binding (rest / non-subscription graphql) and only
 *  falls to the cli binding when none exists (`execInput === undefined &&
 *  connectorBinding.kind === 'cli_invocation'`). So an op carrying BOTH a
 *  dispatchable api binding AND a `cli_invocation` connector binding (not a
 *  decomposer output — surfaces are mutually exclusive there — but a possible
 *  hand-authored / malformed manifest) dispatches via the api/connection path;
 *  authorizing it via cli reachability would bypass the connection profile.
 *  Requiring `!apiBindingProducesDispatch` keeps the two in lockstep, so the
 *  worst case fails SAFE — treated as http/connection (profile-authorized,
 *  api-dispatched). cli reachability governs ONLY genuinely cli-dispatched
 *  ops. */
const isCliInvocationOp = (
  manifest: IngredientManifest,
  operationKey: string,
): boolean =>
  manifest.surfaces?.connector?.executes?.[operationKey]?.kind === 'cli_invocation'
  && !apiBindingProducesDispatch(manifest, operationKey);

/** Host-facing settlement classification for an already-resolved catalog op.
 * This deliberately reuses dispatch precedence: a malformed dual-surface op
 * that actually takes API dispatch cannot be mislabeled as detached merely
 * because it also carries a CLI binding. `operationId` may be either the
 * authored map key or its fully-qualified `OperationSpec.operation_id`. */
export const catalogOperationUsesDetachedCli = (
  manifest: IngredientManifest,
  operationId: string,
): boolean => {
  const operationKey = Object.entries(manifest.operations ?? {}).find(
    ([key, spec]) => key === operationId || spec.operation_id === operationId,
  )?.[0];
  if (operationKey === undefined || !isCliInvocationOp(manifest, operationKey)) {
    return false;
  }
  const binding = manifest.surfaces?.connector?.executes?.[operationKey];
  return binding?.kind === 'cli_invocation' && binding.detached !== undefined;
};

/** Best-effort gateway audit emission. Swallows sink exceptions — audit
 *  back-pressure must never break a recipe run (Invariant 5 is durable,
 *  but a thrown sink is the sink's bug, not the run's). */
const emitGatewayAudit = (
  ctx: ExecutionContext,
  event: GatewayCallAudit,
): void => {
  if (!ctx.onGatewayCall) return;
  try {
    ctx.onGatewayCall(event);
  } catch {
    /* audit-sink failures never break dispatch */
  }
};

/** D-182 §10 step 7 — the call's `canonical_arg_hash` for the audit (the D-177
 *  `canonical_payload_hash` over the resolved op args, the op's
 *  `hash_exclude_args` removed so it matches the grant-gate basis). Fail-OPEN:
 *  `canonicalArgHash` is fail-CLOSED for grants (it THROWS on a non-JSON-clean
 *  payload so no grant mints off an ambiguous hash), but an AUDIT field must
 *  never break dispatch — a non-hashable payload simply audits without the hash.
 *  Computed once eagerly (it is wanted on every outcome incl. the early deny,
 *  which fires before the lazy grant-hash path), so it pays one SHA-256 per
 *  gateway call — negligible against the call's own network IO. */
const auditCanonicalArgHash = (
  args: Record<string, unknown>,
  excludePaths: readonly string[] | undefined,
): string | undefined => {
  try {
    return canonicalArgHash(
      projectResolvedArgs(args),
      excludePaths ? { excludePaths } : {},
    ).canonical_payload_hash;
  } catch {
    return undefined;
  }
};

/** D-182 §6/§10 step 7 — the op-level audit identity fields derived from the
 *  execution context: the `execution_source` (carried verbatim) and the
 *  channel-resolved `origin_unit_id` (`deriveOriginUnit` — chat turn / mcp burst
 *  / fire / run). BOTH or NEITHER: the origin unit is meaningless without the
 *  source. Empty (`{}`) on a dispatch path that wires no source (dbless tests,
 *  legacy direct rpc) — the audit row then carries only the recipe/step ids it
 *  always did, so the recipe-origin path is byte-for-byte unchanged. */
const auditSourceFields = (
  ctx: ExecutionContext,
): Pick<GatewayCallAudit, 'execution_source' | 'origin_unit_id'> => {
  const source = ctx.execution_source;
  if (source === undefined) return {};
  // `deriveOriginUnit` keys some channels DIRECTLY off `run_id` / `correlation_id`
  // (mcp → the correlation id verbatim), so a source-bearing ctx that wired no
  // correlation id would derive `origin_unit_id: ''`. Today `handleExecute`
  // assigns the correlation id before building a source-bearing ctx, so this can't
  // fire — but a future caller threading `execution_source` without it must not
  // persist a meaningless empty grouping id (codex LOW). Omit when degenerate;
  // `execution_source` (the attribution) still stamps either way.
  const originUnitId = deriveOriginUnit(source, {
    run_id: ctx.run_id ?? '',
    correlation_id: ctx.correlation_id ?? '',
  }).id;
  return {
    execution_source: source,
    ...(originUnitId.length > 0 ? { origin_unit_id: originUnitId } : {}),
  };
};

/** Shared audit-row builder — fills the policy-derived fields common to
 *  every outcome from the resolution + call context. `canonicalArgHash` (D-182
 *  §10 step 7) is the call's payload identity, precomputed once at function
 *  entry (it is needed on every outcome, including the early deny that fires
 *  before the lazy grant-hash path) and threaded in; `undefined` when the
 *  payload was not JSON-clean (the audit never recomputes / never throws). */
const auditBase = (
  slug: string,
  call: CatalogCall,
  resolution: CatalogOperationResolution,
  ctx: ExecutionContext,
  stepMeta: StepMeta | undefined,
  canonicalArgHashHex: string | undefined,
): Omit<GatewayCallAudit, 'outcome'> => ({
  ingredient_id: slug,
  operation_id: resolution.operation_id,
  operation_group: resolution.operation_group,
  connection_name: call.connection_name,
  risk_tier: resolution.effective_risk_tier,
  approval: resolution.approval,
  // D-211 §2 — surface the fail-closed clamp of a hand-stored below-floor
  // owner-override approval on the durable audit row.
  ...(resolution.approval_clamped_from !== undefined
    ? { approval_clamped_from: resolution.approval_clamped_from }
    : {}),
  ...(call.surface_kind ? { surface_kind: call.surface_kind } : {}),
  ...(ctx.recipe?.recipe_id ? { recipe_id: ctx.recipe.recipe_id } : {}),
  ...(stepMeta?.step_id ? { step_id: stepMeta.step_id } : {}),
  // D-410 ruling 22, step 3a — its chain, on every row: who let its held actions through is kept by it.
  ...((ctx.run_id ?? ctx.ownerCheckHoldId) !== undefined ? { chain_id: (ctx.run_id ?? ctx.ownerCheckHoldId)! } : {}),
  ...auditSourceFields(ctx),
  ...(canonicalArgHashHex !== undefined ? { canonical_arg_hash: canonicalArgHashHex } : {}),
  // D-410 slice 1a — inside an AI automation, the grid decision that decided this call (§8).
  ...(resolution.grid !== undefined ? { grid: resolution.grid } : {}),
});

/** A thrown gateway error that keeps its own step code. The step runner reads
 *  an error's `code` when it is a `RecipeErrorCode` (`adapterErrorCode`); a
 *  plain `Error` became its catch-all `NETWORK_ERROR`, whose "check your
 *  connection and try again" sent an agent back to retry a refusal that fails
 *  the same way every time (the D-313 class, at the gate). */
const codedError = (message: string, code: RecipeErrorCode): Error =>
  Object.assign(new Error(message), { code });

/** The run a refused cli op was dispatched for: its reachability principal
 *  (`cliPrincipalFromExecutionSource`), `null` when no principal can reach a
 *  cli op. Absent for every op that is not cli. */
interface CliRefusal {
  principal: string | null;
}

/** Why an action was refused `operation_not_granted`, so the sentence can name
 *  where to change it. `principal`: the owner's own runs and automations
 *  (`user_self`), a contract, or `null` when the run names no principal. `rule`:
 *  the decision allowed it until a rule under "Rules for every contract"
 *  (`contract.override`, a "Never allow it") denied it. `connection`: a
 *  connection action, whose grant the pack's Access tab holds. */
interface GrantRefusal {
  principal: string | null;
  rule: boolean;
  connection: boolean;
  /** 2026-12-24 — a pack's action on its own records, off for the owner since the install: their own switch turns it on. */
  switched_off: boolean;
}

/** One plain sentence per deny reason: what an owner reads in a run's output
 *  and an agent reads in a tool result. A `foreach` keeps only an item's
 *  message, so in a recipe's rows this sentence is all the owner sees.
 *
 *  A cli op names no connection, because it has none (the old wording printed
 *  `on connection 'undefined'`). Its switched-off sentence follows the run's
 *  principal: the owner's own runs and automations read the owner's switch,
 *  "Self (you)" on the pack's Access tab (`pack-access-controls.ts`); a
 *  contract's runs read that contract's switch on the same tab; any other run
 *  can never reach a cli op. Only that reason names a remedy, because only its
 *  remedy is one switch; the others say what happened. Keyed by the closed
 *  `CatalogDenyReason`, so a new reason does not compile without a sentence. */
const REFUSAL_SENTENCES: Record<
  CatalogDenyReason,
  (
    op: string,
    connection: string | undefined,
    cli: CliRefusal | undefined,
    grant: GrantRefusal | undefined,
  ) => string
> = {
  cli_reachability_disabled: (op, _connection, cli) => {
    if (cli?.principal === CLI_REACHABILITY_OWNER_PRINCIPAL) {
      return `${op} is switched off, so it did not run. To use it, open its pack in Packs `
        + 'and turn it on under Self (you) on the Access tab.';
    }
    // D-346 follow-up — any contract but the owner's reads only that it is not available.
    if (typeof cli?.principal === 'string') return contractUnavailableSentence(op);
    return `${op} runs a program on your server, which only your own runs, automations you switched on `
      + 'and contracts you allow can do, so it did not run.';
  },
  operation_not_declared: (op) => `Its pack has no action named ${op}, so nothing ran. The service may have withdrawn it.`,
  no_connection_profile: (op, connection) =>
    connection !== undefined
      ? `There is no connection ${connection} set up for ${op}, so it did not run.`
      : `${op} needs a connection and this run named none, so it did not run.`,
  // D-346 follow-up (2026-11-08) — the refusal names where it is changed, as a
  // switched-off program does. With the operation-group gate off (2026-08-07),
  // this reaches a connection action through a rule under "Rules for every
  // contract" that says "Never allow it"; a missing grant reaches it only if that
  // gate comes back. A pack's action on its own records names it too since 2026-12-24,
  // when that switch began to decide it; a recipe calling another is granted elsewhere,
  // and keeps the plain sentence unless a rule denied it.
  operation_not_granted: (op, connection, _cli, grant) => {
    const RULES = 'Rules for every contract, on the Contracts page';
    if (grant?.rule === true) {
      if (grant.principal === CLI_REACHABILITY_OWNER_PRINCIPAL) {
        return `${op} is not allowed for you, so it did not run: a rule says never to allow it. `
          + `To use it, remove that rule under ${RULES}.`;
      }
      return typeof grant.principal === 'string'
        ? contractUnavailableSentence(op)
        : `${op} is not allowed, so it did not run: a rule says never to allow it. `
          + `The owner can remove that rule under ${RULES}.`;
    }
    if (grant?.switched_off === true || (grant?.connection === true && grant.principal === CLI_REACHABILITY_OWNER_PRINCIPAL)) {
      return `${op} is not allowed${connection !== undefined ? ` on connection ${connection}` : ''} for you, so it did not run. `
        + 'To use it, open its pack in Packs and turn it on under Self (you) on the Access tab.';
    }
    // Any contract but the owner's reads only that it is not available (the owner's ruling).
    // ⛔ Not the owner's own: `user_self` is a principal string too, and a recipe calling another that the owner may
    // not run keeps the plain sentence below, as a Records action does when more than its switch refuses it.
    if (typeof grant?.principal === 'string' && grant.principal !== CLI_REACHABILITY_OWNER_PRINCIPAL) {
      return contractUnavailableSentence(op);
    }
    return connection !== undefined
      ? `${op} is not allowed on connection ${connection} for this run, so it did not run.`
      : `${op} is not allowed for this run, so it did not run.`;
  },
  catalog_mismatch: (op, connection) =>
    `${connection !== undefined ? `Connection ${connection}` : 'The connection this run named'} `
      + `belongs to another service, so ${op} did not run.`,
  policy_denied: (op) => `Its pack’s policy does not allow ${op} to run, so it did not run.`,
};

/** Thrown on a gate denial, coded `NOT_AUTHORIZED` (the server refused this
 *  run). The sentence ends with the deny reason in parentheses; the audit row
 *  carries the same reason as its `failure_mode`. */
const denyError = (
  call: CatalogCall,
  resolution: CatalogOperationResolution,
  cli: CliRefusal | undefined,
  grant?: GrantRefusal,
): Error => {
  const op = `'${resolution.operation_id}'`;
  const connection = cli === undefined && call.connection_name
    ? `'${call.connection_name}'`
    : undefined;
  const reason = resolution.deny_reason;
  return codedError(
    reason === undefined
      ? `${op} was refused, so it did not run.`
      : `${REFUSAL_SENTENCES[reason](op, connection, cli, grant)} (${reason})`,
    'NOT_AUTHORIZED',
  );
};

/** Thrown when a catalog operation's `path_scope` rejects the call's resolved
 *  target (D-165 P3.path-picker, Slice 3b), coded `NOT_AUTHORIZED` like
 *  `denyError`. The structured reason + both canonical paths ride the gateway
 *  audit row's `path_scope` detail. The message names the target (or
 *  `(unresolved)` when a template token had no arg), the connection scope, and
 *  the `checkPathScope` reason for log readability. */
const pathScopeError = (
  call: CatalogCall,
  resolution: CatalogOperationResolution,
  ps: PathScopeCheck,
): Error =>
  codedError(
    `D-165 gateway: operation '${resolution.operation_id}' target `
      + `'${ps.target_path ?? '(unresolved)'}' is outside connection `
      + `'${call.connection_name}' scope '${ps.connection_path}' `
      + `(${ps.reason ?? 'path_scope_violation'}).`,
    'NOT_AUTHORIZED',
  );

/** Why a declared operation cannot run as a step, in words, for the gateway's
 *  fail-closed binding check. `no_api_binding`: the pack binds the operation to
 *  nothing. `unsupported_binding_kind`: it is bound, but not to anything this
 *  server runs as a step: a real-time subscription (webhook, queue, push
 *  channel, or a GraphQL `subscription`) delivers events instead, and the rest
 *  (a connector `method_call`, a malformed Records binding) have no runner
 *  here. The failure mode ends the sentence, as on the audit row. */
const cannotRunSentence = (
  operationId: string,
  failureMode: 'no_api_binding' | 'unsupported_binding_kind',
  binding: ApiExecutionBinding | undefined,
): string => {
  const op = `'${operationId}'`;
  if (failureMode === 'no_api_binding') {
    return `Its pack declares ${op} but gives it no way to run, so nothing ran. (no_api_binding)`;
  }
  const deliversEvents = binding !== undefined && (
    isRealtimeApiBindingKind(binding.kind)
    || (binding.kind === 'graphql' && binding.operation_type === 'subscription'));
  return deliversEvents
    ? `${op} delivers events from its service as they happen, which is not an action a step `
      + 'can run, so nothing ran. (unsupported_binding_kind)'
    : `This server cannot run ${op} the way its pack binds it, so nothing ran. `
      + '(unsupported_binding_kind)';
};

/** D-165 follow-on (op-identity binding) — true when the resume-approved
 *  target matches the re-resolved catalog call. A catalog admit-on-resume
 *  requires the FULL triple to match; an absent target (legacy / bare pause)
 *  or any drift (a `{{config.*}}` connection that changed while paused, or a
 *  re-authored operation literal at the same step id) returns false so the
 *  gate re-asks for the current call instead of honoring the stale approval. */
const catalogTargetMatches = (
  target: PreflightApprovedTarget | undefined,
  ingredient_slug: string,
  operation_id: string,
  connection_name: string,
): boolean =>
  target !== undefined
  && target.ingredient_slug === ingredient_slug
  && target.operation_id === operation_id
  && target.connection_name === connection_name;

/** Keys that would pollute the dispatched-input object's prototype if copied
 *  verbatim. Belt-and-suspenders with the null-proto base below + the
 *  connection adapter's own prototype filter (Codex review LOW). */
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Translate a resolved REST surface binding + the caller's `args` into the
 *  connection-api wire params the connection adapter consumes. The binding
 *  owns the protected `method` / `path` / `connection_kind` / `connection`
 *  keys — applied LAST so caller `args` can extend the payload but never
 *  override the call target (Invariant 4). `static_query` / `static_headers`
 *  fold to `query.<k>` / `header.<k>` and are authoritative (they win over a
 *  same-named caller key) — EXCEPT a `merge_query` key, whose static list is
 *  UNIONED with the caller's `query.<k>` (D-182 CRM Tier-P, so a vendor-raw read
 *  can request extra fields), and a value the operation lists as an argument
 *  (`fixedQuery`, D-443). caller `args` (already in connection-api wire-key
 *  form: `body.properties`, the `{{deal_id}}` path-param value, …) carry the
 *  per-call payload. `connection` is omitted when unresolved so the adapter's
 *  own NOT_BOUND path surfaces the missing-connection error. */
const buildApiDispatchInput = (
  binding: RestExecutionBinding,
  args: Record<string, unknown>,
  connectionName: string,
  operation: OperationSpec | undefined,
): Record<string, unknown> => {
  // Null-proto base so a `__proto__` arg key (below) lands as an own property,
  // never the prototype, even before the executor's own filter runs.
  const input: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  // Recipe `args`, minus prototype-sensitive keys and engine-locked keys
  // (method / url / header.host / header.authorization / header.cookie) — the
  // same D-112 guard the executor applies to step input. The check LOWERCASES
  // because arg names are UNTRUSTED and `isLockedInputKey` is case-sensitive by
  // contract; HTTP header names are case-insensitive, so a recipe `header.
  // Authorization` / `header.Cookie` / `header.Host` must still strip (Codex
  // review HIGH). The gateway applies the guard HERE because it then adds the
  // binding's TRUSTED method/path and marks `stepMeta.surface_dispatch` so the
  // executor skips its (now-redundant) re-strip — which would otherwise filter
  // the binding's own `method` back out (`method` is itself a locked key).
  for (const [k, v] of Object.entries(args)) {
    // `.trim()` before the lock check so a whitespace-padded variant
    // (`'method '`, `'header.Authorization '`) can't slip past — it would
    // otherwise fail downstream at Node's invalid-header-name throw instead of
    // being stripped explicitly here (Codex review LOW).
    if (PROTO_KEYS.has(k) || isLockedInputKey(k.trim().toLowerCase())) continue;
    // SMB-finance slice 3 — the `__rc_*` response-capture wire keys are
    // engine-owned (set below from the binding); a recipe arg can never set
    // them, so the adapter's binary-capture branch can't be forced by a recipe.
    if (k.trim().toLowerCase().startsWith('__rc_')) continue;
    // D-217 slice 2b-ii — same rule, higher stakes. The `__cu_*` keys carry a
    // STAGING TOKEN addressing a decrypted file on disk; a recipe that could
    // set one would be reading staged plaintext of the walk's choosing and
    // sending it to a connection. Stripped here, and refused again at the
    // phase builder (`buildChunkedPhaseInput`) for the manifest side.
    if (k.trim().toLowerCase().startsWith(CHUNKED_UPLOAD_WIRE_PREFIX)) continue;
    input[k] = v;
  }
  // What the binding fixes in the query, against what the caller gave (D-182's `merge_query`, D-443's listed
  // arguments): `fixedQuery` has the rule.
  const listed = listedArgumentNames(operation?.request_schema ?? binding.request_schema);
  for (const [k, v] of Object.entries(fixedQuery(binding, listed, input))) input[`query.${k}`] = v;
  // static_headers are publish-validated (the validator rejects locked header
  // names), but re-check at runtime so a stale / hand-built binding can never
  // smuggle an Authorization / Cookie / Host header past the lock.
  for (const [k, v] of Object.entries(binding.static_headers ?? {})) {
    if (isLockedInputKey(`header.${k.trim().toLowerCase()}`)) continue;
    input[`header.${k}`] = v;
  }
  // D-192 — static_body folds as authoritative `body.<k>` args (the binding
  // owns its fixed request body the way static_query owns its params; the
  // azure-devops WIQL list op bakes its query text here). The connection
  // adapter gives a caller `body_raw` precedence over composed `body.*`
  // fields, so strip it whenever the binding declares a static body —
  // otherwise a caller arg could replace the binding-owned body wholesale.
  const hasStaticBody = binding.static_body !== undefined;
  const staticBody = Object.entries(binding.static_body ?? {});
  if (hasStaticBody) delete input.body_raw;
  for (const [k, v] of staticBody) {
    input[`body.${k}`] = v;
  }
  // An explicitly empty static body is still a body contract. This is the
  // truthful representation for POST/PUT APIs whose JSON request body is
  // required but whose non-credential fields are all optional: send `{}` when
  // the caller supplied no dynamic body fields, while retaining structured
  // `body.*` composition when it did. The marker is engine-owned because
  // caller `body_raw` was stripped above.
  // ⚠ ...AND NOT WHEN THE CALLER SENT A WHOLE-OBJECT `body`. `body_raw` WINS in
  // `buildConnectionApiBody`, so injecting `'{}'` here would silently replace a
  // payload the operation declares (`{ key: 'body', type: 'object' }`) with an
  // empty object — the empty-body defect this marker exists to avoid, delivered
  // by the marker itself.
  if (hasStaticBody
    && staticBody.length === 0
    && input.body == null
    && !Object.keys(input).some((key) => key.startsWith('body.'))) {
    input.body_raw = '{}';
  }
  // D-216 — the declaration is executable authority, not documentation. A
  // recipe supplies only the declared file_ref arg; the engine translates it
  // into the adapter's body slot and stamps an unforgeable marker. Without a
  // one-shot declaration no marker is emitted, and the adapter refuses raw
  // body_file/body_binary keys before resolving any bytes.
  const upload = binding.upload;
  if (upload !== undefined && upload.kind !== 'chunked') {
    const fileRef = args[upload.arg];
    if (fileRef !== undefined) {
      const target = upload.kind === 'binary'
        ? 'body_binary'
        : `body_file.${upload.field ?? ''}`;
      input[target] = fileRef;
      if (upload.arg !== target) delete input[upload.arg];
    }
    input[HTTP_UPLOAD_WIRE_KIND_KEY] = upload.kind;
    if (upload.kind === 'multipart' && upload.field !== undefined) {
      input[HTTP_UPLOAD_WIRE_FIELD_KEY] = upload.field;
    }
    if (upload.max_bytes !== undefined) {
      input[HTTP_UPLOAD_WIRE_MAX_BYTES_KEY] = upload.max_bytes;
    }
    if (upload.kind === 'binary' && upload.tus !== undefined) {
      input[HTTP_UPLOAD_WIRE_TUS_KEY] = JSON.stringify(Object.fromEntries(Object.entries(upload.tus.metadata ?? {})
        .flatMap(([name, arg]) => (args[arg] == null || args[arg] === '' ? [] : [[name, String(args[arg])]]))));
    }
  }
  // Body-field auth opt-in. The binding — never a recipe arg — names which of
  // the connection's encrypted `body_field` credentials this operation carries;
  // recipe `__rc_*` keys were stripped above, so the marker's presence proves
  // the manifest asked. Only NAMES cross here; the adapter resolves the values
  // out of the connection record.
  const authBodyFields = binding.auth_body_fields;
  if (Array.isArray(authBodyFields) && authBodyFields.length > 0) {
    input[HTTP_AUTH_BODY_FIELDS_WIRE_KEY] = JSON.stringify(authBodyFields);
  }
  input.method = binding.method;
  input.path = binding.path_template;
  input.connection_kind = 'api';
  if (connectionName) input.connection = connectionName;
  // SMB-finance slice 3 — a `response_capture` REST op (storage-gdrive
  // `file.download`): tell the adapter to read the raw body into base64 +
  // mime + filename (instead of JSON-parsing) so the gateway can ingest the
  // bytes into the CAS and return a `file_ref`. The filename source is
  // pre-resolved here for `static`/`arg` (the adapter reads Content-Disposition
  // for `header`). These keys are engine-owned (stripped from recipe args
  // above) so a recipe can never trigger binary capture on its own.
  const capture = binding.response_capture;
  if (capture) {
    input.__rc_capture = '1';
    if (capture.mime_type) input.__rc_mime = capture.mime_type;
    const fs = capture.filename_source;
    if (fs.kind === 'static') {
      input.__rc_filename = fs.value;
    } else if (fs.kind === 'arg') {
      const fromArg = args[fs.arg];
      if (typeof fromArg === 'string' && fromArg.length > 0) input.__rc_filename = fromArg;
    }
  }
  // Basecamp/int64 audit fold — an opt-in REST response mode preserves JSON
  // integer literals outside JavaScript's safe range as exact decimal strings.
  // The engine owns this key (recipe `__rc_*` args were stripped above), so a
  // caller cannot change the binding's response semantics at invocation time.
  if (binding.response_json?.unsafe_integers === 'string') {
    input.__rc_json_unsafe_integers = 'string';
  }
  // Exact int64 request fold — the binding, never recipe input, selects which
  // top-level JSON body fields consume decimal strings and emit raw integer
  // literals. The adapter validates every selected value before serialization.
  const decimalIntegerFields = binding.request_json?.decimal_integer_fields;
  if (Array.isArray(decimalIntegerFields) && decimalIntegerFields.length > 0) {
    input.__rc_json_decimal_integer_fields = JSON.stringify(
      decimalIntegerFields,
    );
  }
  return input;
};

/** D-217 slice 2b-ii-β2 — turn a `bind.upload` CHUNKED declaration into the ONE
 *  dispatch input that buys the whole walk.
 *
 *  🔑 **For a chunked op the DECLARATION IS THE PROGRAM** (§ 9.2). D-216's
 *  `bind.upload` is a manifest disclosure — the one-shot runtime egress is
 *  driven by the op's `body_file.*` wire args and nothing reads the declaration
 *  at dispatch. A multi-request protocol has no single set of wire params, so
 *  the declaration has to cross, and this is where it does.
 *
 *  ⚠ **Everything put here is STABLE across attempts, deliberately.** The
 *  commit Gateway hashes this input for the action identity, so a per-attempt
 *  value would give every honest repeat a different `canonical_payload_hash`
 *  and no D-177 grant could ever match. That is why the staging token is NOT
 *  here — the adapter mints one below the commit boundary — and why the content
 *  hash IS: it pins which bytes the count was computed for, and it is the same
 *  every run.
 *
 *  ⚠ **`count` is the reviewable multiplier.** It is fixed here, before the
 *  first dispatch, from two locally-known numbers; the adapter re-derives it
 *  and refuses to walk any other size. One approval buys exactly N requests
 *  (§ 6.1 / § 8a).
 *
 *  🔑 The file arg is left where it was. `spec.arg` names an ordinary op arg
 *  (the predicate refuses the one-shot `body_file.*` wire slots for a chunked
 *  op), so it stays a normal authority-bearing key exactly where
 *  `affects_target` and the open-projection walk expect to find it — the walk
 *  descriptor carries its own copy rather than moving it. */
const applyChunkedUploadWalk = async (
  input: Record<string, unknown>,
  binding: ApiExecutionBinding,
  args: Record<string, unknown>,
  ctx: ExecutionContext,
  operationId: string,
): Promise<void> => {
  if (binding.kind !== 'rest') return;
  const spec = binding.upload;
  if (spec === undefined || spec.kind !== 'chunked') return;

  const fileRef = args[spec.arg];
  if (typeof fileRef !== 'string' || fileRef.length === 0) {
    throw new Error(
      `D-165 gateway: operation '${operationId}' declares a chunked upload but arg `
      + `'${spec.arg}' carries no file_ref.`,
    );
  }
  if (ctx.describeUploadSource === undefined) {
    // Fail closed, like `no_file_ingestor` on the inbound side: a host that
    // cannot size the file cannot fix the APPEND or total request counts, and
    // an unfixed count is the one thing the § 8a carve-out does not permit.
    throw new Error(
      `D-165 gateway: operation '${operationId}' declares a chunked upload but no `
      + `upload-source reader is wired on this host.`,
    );
  }
  const source = await ctx.describeUploadSource(fileRef);
  if (source === undefined) {
    throw new Error(
      `D-165 gateway: operation '${operationId}' cannot read file '${fileRef}' for a chunked upload.`,
    );
  }
  // Sizes the walk AND re-runs the § 8a predicate over the declaration — an
  // installed pack may predate the rule. Throws rather than returning a partial
  // plan; the adapter runs the identical call and refuses any disagreement.
  const plan = planChunkedUpload({ spec, total_bytes: source.size_bytes });

  const walk: ChunkedUploadWalkInput = {
    spec,
    file_ref: fileRef,
    ...(source.content_hash.length > 0 ? { expect_sha256: source.content_hash } : {}),
    total_bytes: source.size_bytes,
    count: plan.count,
    request_bound: plan.request_bound,
    args,
  };
  input[CHUNKED_UPLOAD_WIRE_WALK_KEY] = walk;
};

/** D-217 slice 2b-ii-β2 — turn a `bind.upload` CHUNKED declaration into the ONE
 *  walk descriptor that buys the whole act.
 *
 *  🔑 **For a chunked op the DECLARATION IS THE PROGRAM** (§ 9.2). D-216's
 *  `bind.upload` is a manifest disclosure — the one-shot runtime egress is
 *  driven by the op's `body_file.*` wire args and nothing reads the declaration
 *  at dispatch. A multi-request protocol has no single set of wire params, so
 *  the declaration has to cross, and this is what builds it.
 *
 *  ⚠ **Everything it returns is STABLE across attempts, deliberately.** The
 *  commit Gateway hashes the dispatch input for the action identity, so a
 *  per-attempt value would give every honest repeat a different
 *  `canonical_payload_hash` and no D-177 grant could ever match. That is why the
 *  staging token is NOT here — the adapter mints one below the commit boundary —
 *  and why the content hash IS: it pins which bytes the count was computed for,
 *  and it is the same every run.
 *
 *  ⚠ **`count` is the reviewable multiplier.** Fixed here, before the gate, from
 *  two locally-known numbers; the ask states it and the adapter re-derives it
 *  and refuses to walk any other size. One approval buys exactly N requests
 *  (§ 6.1 / § 8a).
 *
 *  🔑 The file arg is left where it was. `spec.arg` names an ordinary op arg
 *  (the predicate refuses the one-shot `body_file.*` wire slots for a chunked
 *  op), so it stays a normal authority-bearing key exactly where
 *  `affects_target` and the open-projection walk expect to find it — the walk
 *  descriptor carries its own copy rather than moving it.
 *
 *  Returns `undefined` for every non-chunked binding, which is every op but
 *  these. Throws — before the gate — when the declaration or the file makes the
 *  walk impossible; refusing early beats asking someone to approve it first. */
const buildChunkedUploadWalk = async (
  binding: ApiExecutionBinding,
  args: Record<string, unknown>,
  ctx: ExecutionContext,
  operationId: string,
): Promise<ChunkedUploadWalkInput | undefined> => {
  if (binding.kind !== 'rest') return undefined;
  const spec = binding.upload;
  if (spec === undefined || spec.kind !== 'chunked') return undefined;

  const fileRef = args[spec.arg];
  if (typeof fileRef !== 'string' || fileRef.length === 0) {
    throw new Error(
      `D-165 gateway: operation '${operationId}' declares a chunked upload but arg `
      + `'${spec.arg}' carries no file_ref.`,
    );
  }
  if (ctx.describeUploadSource === undefined) {
    // Fail closed, like `no_file_ingestor` on the inbound side: a host that
    // cannot size the file cannot fix the APPEND or total request counts, and
    // an unfixed count is the one thing the § 8a carve-out does not permit.
    throw new Error(
      `D-165 gateway: operation '${operationId}' declares a chunked upload but no `
      + `upload-source reader is wired on this host.`,
    );
  }
  const source = await ctx.describeUploadSource(fileRef);
  if (source === undefined) {
    throw new Error(
      `D-165 gateway: operation '${operationId}' cannot read file '${fileRef}' for a chunked upload.`,
    );
  }
  // Sizes the walk AND re-runs the § 8a predicate — an installed pack may
  // predate the rule. Throws rather than returning a partial plan; the adapter
  // runs the identical call and refuses any disagreement.
  const plan = planChunkedUpload({ spec, total_bytes: source.size_bytes });

  return {
    spec,
    file_ref: fileRef,
    ...(source.content_hash.length > 0 ? { expect_sha256: source.content_hash } : {}),
    total_bytes: source.size_bytes,
    count: plan.count,
    request_bound: plan.request_bound,
    args,
  };
};

/** SMB-finance slice 3 — pick the stable per-item id for a `response_capture`
 *  download's CAS `source_id`. A single binding path-param token keeps the
 *  original human-readable id (`/files/{{file_id}}` → `args.file_id`). When a
 *  target needs multiple path tokens or an arg-backed filename (for example an
 *  E2B volume id plus `query.path`), hash every identity component together so
 *  two foreach items cannot overwrite the same run-scoped CAS record. With no
 *  usable component the seam falls back to the response filename. */
const captureSourceIdArg = (
  binding: RestExecutionBinding,
  args: Record<string, unknown>,
): string | undefined => {
  const components = new Map<string, string>();
  const pathTokens = binding.path_template.matchAll(
    /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g,
  );
  for (const match of pathTokens) {
    const key = match[1];
    const value = args[key];
    if (typeof value === 'string' && value.length > 0) components.set(key, value);
    else if (typeof value === 'number') components.set(key, String(value));
  }
  const fs = binding.response_capture?.filename_source;
  if (fs?.kind === 'arg') {
    const v = args[fs.arg];
    if (typeof v === 'string' && v.length > 0) components.set(fs.arg, v);
  }
  if (components.size === 0) return undefined;
  if (components.size === 1) return components.values().next().value;
  const identity = Object.fromEntries(components);
  return `sha256:${canonicalArgHash(identity).canonical_payload_hash}`;
};

/** Translate a GraphQL surface binding + the caller's `args` (the GraphQL
 *  variables) into connection-api wire params: a POST to the binding's
 *  `endpoint_path` with body `{ query, variables }`. The `query` document is
 *  binding-owned (trusted); the recipe `args` ride wholesale as the `variables`
 *  JSON value — nested under `body.variables`, so they cannot override the
 *  trusted query or inject a header (no locked-key filtering needed, unlike the
 *  REST wire-key path). `method` is still POST (a locked key) so the gateway's
 *  `surface_dispatch` marker carries this past the executor's lock-strip too. */
const buildGraphqlDispatchInput = (
  binding: GraphQLExecutionBinding,
  args: Record<string, unknown>,
  connectionName: string,
): Record<string, unknown> => {
  const input: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  input.method = 'POST';
  input.path = binding.endpoint_path;
  input['body.query'] = binding.query;
  input['body.variables'] = args;
  input.connection_kind = 'api';
  if (connectionName) input.connection = connectionName;
  return input;
};

/** D-225 Slice 1 — translate an `mcp` binding + caller args into the
 *  `connection.mcp` handler's wire params (`tool` / `args`, after the
 *  connection shell strips `connection_kind` + `connection`).
 *
 *  🔑 The caller's args are QUARANTINED into the nested `args` object. Unlike
 *  the rest builder — which copies caller keys onto the top-level input and so
 *  must strip the D-112 locked keys (`method` / `url` / `header.authorization`)
 *  to stop a recipe redirecting the call — an mcp caller key cannot reach a
 *  dispatch key at all. `tool` comes from the binding and sits a level above
 *  anything a recipe can write. That is why this path needs no equivalent of
 *  the raw `connection-mcp-*` anti-spoof gate: the property is structural, not
 *  a check.
 *
 *  Prototype-sensitive keys are still dropped from the args object. They can't
 *  redirect anything here, but they serialize into the JSON-RPC params and are
 *  a hazard to whatever parses them on the far side — same posture the header
 *  and body builders take. */
const buildMcpDispatchInput = (
  binding: McpExecutionBinding,
  args: Record<string, unknown>,
  connectionName: string,
): Record<string, unknown> => {
  const toolArgs: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(args)) {
    if (PROTO_KEYS.has(k.trim())) continue;
    toolArgs[k] = v;
  }
  const input: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  input.connection_kind = 'mcp';
  input.tool = binding.tool;
  input.args = toolArgs;
  if (connectionName) input.connection = connectionName;
  return input;
};

export const catalogInvocationTimeoutMs = (
  manifest: IngredientManifest,
  operationKey: string,
): number | undefined => {
  const opTimeout = manifest.operations?.[operationKey]?.timeout_ms;
  if (typeof opTimeout === 'number') return opTimeout;
  const connectorTimeout =
    manifest.surfaces?.connector?.lifecycle.invoke?.default_method_timeout_ms;
  if (typeof connectorTimeout === 'number') return connectorTimeout;
  const defaultTimeout = (manifest as { default_timeout_ms?: unknown }).default_timeout_ms;
  return typeof defaultTimeout === 'number' ? defaultTimeout : undefined;
};

/** D-166 Slice 4d.4 — the dispatch roles whose composed actor-scoped
 *  `contract.override` policy tightens a catalog resolution. D-211's global
 *  owner operation replacement is resolved before this unchanged layer.
 *  The override scope applies to five roles, but only these three feed a field
 *  that has a slot on `CatalogOperationResolution`:
 *    - `grant_resolution` → the deny-flag (`denied: true` → `allowed: false`),
 *    - `approval_composition` → stricter actor-scoped approval,
 *    - `risk_override`    → `max_risk_without_approval` (no-approval ceiling).
 *  `timeout_override` / `cache_ttl_override` carry fields
 *  with no resolution slot yet (D-166 Invariants 6/7 — "not yet wired");
 *  composing them would be dead work `projectToResolution` discards, so they
 *  are omitted until the resolution shape gains those slots (the same deferral
 *  `projectToResolution` itself documents). */
const OVERRIDE_TIGHTENING_ROLES = [
  'grant_resolution',
  'approval_composition',
  'risk_override',
] as const satisfies readonly DispatchRole[];

/** TIGHTEN the connection-keyed profile-floor `resolution` with the
 *  TIGHTEN-ONLY half of the user's `contract.override` rows for this
 *  `(actor, ingredient_id, operation_id)`.
 *
 *  The separate global D-211 owner row replaces pack defaults BEFORE
 *  resolution. This layer then composes all legacy actor-scoped restrictions
 *  through the lattice AFTER resolution, preserving the prior flow.
 *  Pure modulo the injected `ctx.contractScan`.
 *
 *  A no-op (returns the base resolution untouched) when:
 *    - no `ctx.contractScan` (dbless / unit harness — no contract store wired), or
 *    - no `ctx.actor` (a dispatch path carrying no `execution_source`) — the
 *      override scope's required `actor` segment can't be keyed, so no row matches;
 *    - the base is already `deny` — maximally restrictive, nothing is stricter
 *      (short-circuits the scan; `projectToResolution` would return it anyway).
 *
 *  `mergeRoleResults`' `conflicts` are intentionally NOT surfaced here: the only
 *  scope contributing at dispatch is `override` (`grant` / `policy_resolution`
 *  need segments this context lacks and are skipped by `composeForRole`), and
 *  `override` is `tightening_only` — a commutative+associative strict-family rule
 *  that `composeRows` never emits a conflict for. The dispatch-time merge-card UX
 *  for any future cross-scope same-precedence conflict is out of 4d.4's scope. */
export const applyCatalogOverrideTightening = (
  ctx: Pick<ExecutionContext, 'contractScan' | 'actor'>,
  resolution: CatalogOperationResolution,
  slug: string,
): CatalogOperationResolution => {
  const scan = ctx.contractScan;
  if (!scan || !ctx.actor) return resolution;
  if (resolution.verdict === 'deny') return resolution;
  const context: ResolutionContext = {
    actor: ctx.actor,
    ingredient_id: slug,
    operation_id: resolution.operation_id,
  };
  const perRole: Partial<Record<DispatchRole, RoleComposition>> = {};
  for (const role of OVERRIDE_TIGHTENING_ROLES) {
    perRole[role] = composeForRole(D165_CONTRACT_SCHEMA.composite_keys, role, context, scan);
  }
  const { policy } = mergeRoleResults(perRole);
  return projectToResolution(policy, resolution);
};

// ── Connection-agnostic pagination (collection ops) ─────────────────────────
//
//  A single vendor search/list call returns ONE page; a connection-agnostic
//  `<crm_alias>.search` is WALK-ALL (`CanonicalSearchArgs.limit` is a per-page
//  size HINT, not a total cap). When the dispatched operation declares v3
//  `pagination` (or a legacy CRM catalog still declares surface `pagination_style`)
//  AND the first page carries a vendor cursor, the gateway walks every page and
//  merges the records arrays under the effective `result_path`, so the recipe's
//  projection (`{{step.<raw>.result.<result_path>}}`) sees the full set — not a
//  silently-truncated first page. This is the runtime mirror of the pure
//  install-time read projection / search derivation; it lives here (NOT in the
//  resolver, which is install-time + pure, and NOT as a new engine loop primitive)
//  because the gate has ALREADY resolved risk/grant/approval ONCE — the follow-up
//  pages are the same operation on the same connection, so they ride the same
//  admission without re-prompting. Bounded by `PAGINATION_MAX_RECORDS` +
//  `PAGINATION_MAX_PAGES` (a large set / misbehaving cursor can never run unbounded;
//  the audit row's `pages_fetched` records the walk depth).
//
//  The catalog op dispatches through the connection-api, whose response the catalog
//  `output: { result: "result" }` map keeps under `.result` — so a page value is
//  `{ result: <vendor body> }` and the records / cursor live at `result.<…>` (the
//  same `result.` convention the resolver's projection ref uses).

/** Read a (possibly dotted) path off a plain object, null-safe. Locates the records
 *  array (`result.<result_path>`) + the dialect cursor inside an output-mapped page
 *  value (`{ result: <vendor body> }`). */
const getByPath = (obj: unknown, segments: readonly string[]): unknown => {
  let cur: unknown = obj;
  for (const seg of segments) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
};

/** Literal-dot-key-aware path read for URL-valued pagination cursors only
 *  (D-192 CORE #8f). Microsoft Graph's `@odata.nextLink` sits at the response TOP
 *  LEVEL as a single key containing a dot, NOT a nested `@odata` → `nextLink`
 *  path. Plain `getByPath` split-descends and misses it (`['@odata','nextLink']`
 *  reads undefined → a `next_path` walk silently stops after page 1 with no
 *  truncation flag). Mirrors the fetch layer's `getByDotPath`
 *  (`source-mirror/fetch.ts` — the same mechanism `@odata.etag` capture depends
 *  on; not importable here across the package boundary): try the longest
 *  dotted-literal prefix first (down to two segments), backtracking to shorter
 *  prefixes then the plain nested walk. A documented SAFE SUPERSET — an ordinary
 *  nested path resolves identically because no vendor body carries a literal
 *  dotted key colliding with a real nested path.
 *
 *  DELIBERATELY scoped to URL-valued cursors, which are never accumulated or
 *  written back. The records-array reads (`cursor_from.path`, `result_path`
 *  accumulation, `setByPath` write-back) and condition reads stay on plain
 *  `getByPath` — codex #8f fold: making cursor reads literal-first while the
 *  records envelope stayed nested was ASYMMETRIC (a literal-dot `cursor_from.path`
 *  would advance the cursor while accumulating zero rows, then falsely certify
 *  the truncated mirror as complete). Symmetry restored: the nextLink cursor is
 *  the only literal-aware read; query_token_link shares that safe URL read. */
const getByOpBodyPath = (obj: unknown, segments: readonly string[]): unknown => {
  if (segments.length === 0) return obj;
  if (obj === null || typeof obj !== 'object') return undefined;
  const rec = obj as Record<string, unknown>;
  for (let take = segments.length; take >= 2; take -= 1) {
    const literal = rec[segments.slice(0, take).join('.')];
    if (literal === undefined) continue;
    const resolved = getByOpBodyPath(literal, segments.slice(take));
    if (resolved !== undefined) return resolved;
  }
  const next = rec[segments[0] as string];
  if (segments.length === 1) return next;
  return getByOpBodyPath(next, segments.slice(1));
};

/** Own-property variant of `getByPath` — descends ONLY through own enumerable-or-
 *  not keys, never the prototype chain. Used for the GraphQL response envelope
 *  walk (`result_data_path`), whose path is binding-owned: the publish validator
 *  rejects prototype-sensitive segments, and this is the runtime backstop so a
 *  hand-built binding whose path names `__proto__` / `constructor` / `toString`
 *  reads `undefined` (→ fail-when-data-null) rather than a truthy inherited
 *  value that would mask an absent payload as success. */
const getOwnByPath = (obj: unknown, segments: readonly string[]): unknown => {
  let cur: unknown = obj;
  for (const seg of segments) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
};

/** Clone-and-set a (possibly dotted) path on a plain object, shallow-copying each
 *  level so the source page value is not mutated. Used to replace the records array
 *  (`result.<result_path>`) with the merged set. */
const setByPath = (obj: unknown, segments: readonly string[], value: unknown): unknown => {
  if (segments.length === 0) return value;
  const [head, ...rest] = segments;
  const base: Record<string, unknown> =
    obj !== null && typeof obj === 'object' && !Array.isArray(obj)
      ? { ...(obj as Record<string, unknown>) }
      : {};
  base[head] = setByPath(base[head], rest, value);
  return base;
};

const asArrayValue = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const pathSegments = (path: string): string[] => path.split('.').filter((seg) => seg.length > 0);

const outputPath = (path: string): string[] => ['result', ...pathSegments(path)];

const recordsPathForResultPath = (resultPath: string): string[] =>
  resultPath.length > 0 ? outputPath(resultPath) : ['result'];

/** D-254 slice 2 — WHERE THE RECORDS SIT in the value `runCatalogOperation`
 *  returns, resolved from the manifest exactly as the pagination follower resolves
 *  it: a non-empty per-op `result_path` override wins over the surface default,
 *  then `result.` is prepended.
 *
 *  ⛔⛔ EXPORTED SO NOBODY RE-DERIVES IT. A caller that wants to read the returned
 *  records — the raw-op door, composing routable ids — cannot guess this: the
 *  leading `result` segment is an executor-envelope detail, and the override
 *  precedence is a second rule on top. Re-deriving `'result.' + result_path` at a
 *  second site would agree with this one until the day a pack declares a per-op
 *  override, and then disagree SILENTLY — the caller would read an absent path,
 *  find nothing, and emit no ids, which is indistinguishable from an op that
 *  returned no records. One rule, one function, two consumers. */
export const resolveCatalogRecordsPath = (
  manifest: IngredientManifest,
  operationKey: string,
): readonly string[] => {
  const opResultPath = manifest.operations?.[operationKey]?.result_path;
  const api = manifest.surfaces?.api;
  const resultPath =
    typeof opResultPath === 'string' && opResultPath.length > 0
      ? opResultPath
      : typeof api?.result_path === 'string'
        ? api.result_path
        : '';
  return recordsPathForResultPath(resultPath);
};

const pageParamKey = (placement: 'query' | 'body', param: string): string => `${placement}.${param}`;

/** An explicitly empty static body is lowered to `body_raw: '{}'` so a required
 *  JSON body is still sent. Once pagination adds a structured body field, that
 *  raw marker must yield or the connection adapter will send `{}` and silently
 *  discard the page size/cursor. Caller-owned non-empty raw JSON is never
 *  touched. */
const preferStructuredBodyOverEmptyRaw = (input: Record<string, unknown>): void => {
  if (input.body_raw === '{}'
    && Object.keys(input).some((key) => key.startsWith('body.'))) {
    delete input.body_raw;
  }
};

const applyOperationPaginationPageSize = (
  pagination: OperationPaginationSpec | undefined,
  input: Record<string, unknown>,
): void => {
  const pageSize = pagination?.page_size;
  // graphql_relay's page size is a GraphQL VARIABLE (`{ variable, value }`), not a
  // wire placement param — it rides `body.variables` in the follow builder, never
  // this wire-key path. Skip it here (no `placement`).
  if (pageSize === undefined || !('placement' in pageSize)) return;
  input[pageParamKey(pageSize.placement, pageSize.param)] =
    pageSize.placement === 'query' ? String(pageSize.value) : pageSize.value;
};

/** D-192 #8g (offset) — set the FIRST page's page/offset param to `start`. Offset
 *  is stateful (no response cursor); the first request must carry `start` (page 1
 *  / offset 0) so an API whose default page differs from `start` still lands on
 *  the intended first window. Read-tier only (the caller gates it). */
const applyOperationPaginationFirstOffset = (
  pagination: OperationPaginationSpec | undefined,
  input: Record<string, unknown>,
): void => {
  if (pagination?.style !== 'offset') return;
  const { placement, param } = pagination.param;
  input[pageParamKey(placement, param)] =
    placement === 'query' ? String(pagination.start) : pagination.start;
};

/** A vendor-returned next-page PATH (Salesforce `nextRecordsUrl`) is safe to follow
 *  only if it is a ROOT-RELATIVE same-origin path — the connection adapter joins it
 *  to the connection's `base_url`, so an absolute URL / protocol-relative authority /
 *  `..` traversal could redirect the call off the connection's host (exfiltration).
 *  Fail closed (denylist on the raw string, BEFORE any URL normalization — `new URL`
 *  collapses `\` → `/` and decodes `%2e%2e` → `..`, so a check that ran post-normalize
 *  would be too late). Reject: not starting with a single `/`; a protocol-relative
 *  `//` authority; a scheme (`://`); a backslash (`\`, normalized to `/` by URL / some
 *  servers); ANY percent-encoding (`%` — a real SF query-locator is plain ASCII, so
 *  `%2e%2e` / `%2f` traversal has no legitimate use here); or a literal `.`/`..`
 *  segment. A dialect that legitimately needs encoded path chars must decode-then-
 *  revalidate (none does today). The caller ALSO pins the Salesforce query-locator
 *  prefix (`/services/data/`) on top of this. (The connection adapter's own
 *  `assertUrlSafe` is the second line of defense.) An unsafe path STOPS the walk
 *  (flagged `truncated`), it is never followed. */
const isSafeNextPath = (path: unknown): path is string => {
  if (typeof path !== 'string' || path.length === 0) return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (path.includes('://') || path.includes('\\') || path.includes('%')) return false;
  const pathOnly = path.split('?')[0];
  return !pathOnly.split('/').some((seg) => seg === '.' || seg === '..');
};

/** The result of reading one page's next-page cursor, per dialect:
 *    - `next`    — a cursor to follow (HubSpot `after` token / SF next path).
 *    - `done`    — genuine terminal: no more pages (walk ran to exhaustion).
 *    - `blocked` — a next-page cursor EXISTS but was refused as unsafe (an off-shape
 *                  Salesforce `nextRecordsUrl`). The walk stops, but — unlike `done` —
 *                  the result is INCOMPLETE, so the follower flags it `truncated`
 *                  rather than presenting a partial set as if it were the whole. */
type PaginationCursorStep =
  | { kind: 'next'; cursor: string }
  | { kind: 'done' }
  | { kind: 'blocked' };

/** A path-based continuation rebuilds the request target instead of cloning the
 * first input. Preserve binding-owned response parsing semantics and admitted
 * headers explicitly so page two cannot parse differently or silently fall back
 * to a vendor's default API version. The continuation target has already passed
 * the same-origin/path checks above. Request-body modes are not copied:
 * next_path/link_header continuations are GETs. */
const preserveAdapterResponseModes = (
  firstExecInput: Record<string, unknown>,
  next: Record<string, unknown>,
): void => {
  for (const [key, value] of Object.entries(firstExecInput)) {
    if (key.startsWith('header.')) next[key] = value;
  }
  if (firstExecInput.__rc_json_unsafe_integers === 'string') {
    next.__rc_json_unsafe_integers = 'string';
  }
};

/** The Salesforce query-locator prefix every `nextRecordsUrl` rides
 *  (`/services/data/<version>/query/<locator>`). The soql dialect pins the next path
 *  to this on TOP of `isSafeNextPath` — an allowlist, so a path that is root-relative
 *  yet outside the data-query API (a different SF endpoint) is refused, not followed. */
const SALESFORCE_QUERY_LOCATOR_PREFIX = '/services/data/';

/** Read the next-page cursor from one output-mapped page value, per legacy surface dialect. */
const readLegacyPaginationCursor = (style: PaginationStyle, pageValue: unknown): PaginationCursorStep => {
  if (style === 'hubspot_after') {
    // The `after` token rides a JSON body field (`body.after`), not a URL — it is
    // injection-safe, so there is no `blocked` case for this dialect.
    const after = getByPath(pageValue, ['result', 'paging', 'next', 'after']);
    return typeof after === 'string' && after.length > 0 ? { kind: 'next', cursor: after } : { kind: 'done' };
  }
  if (style === 'pipedrive_cursor') {
    // Pipedrive v2 list endpoints return the next cursor as a JSON body token under
    // `additional_data.next_cursor`; replay the same GET with `query.cursor`.
    const cursor = getByPath(pageValue, ['result', 'additional_data', 'next_cursor']);
    return typeof cursor === 'string' && cursor.length > 0 ? { kind: 'next', cursor } : { kind: 'done' };
  }
  // soql_query_locator — `done: true` is terminal even if a stale url lingers.
  if (getByPath(pageValue, ['result', 'done']) === true) return { kind: 'done' };
  const url = getByPath(pageValue, ['result', 'nextRecordsUrl']);
  if (url === undefined || url === null || url === '') return { kind: 'done' };
  // A next path EXISTS — follow ONLY a safe root-relative path that is a Salesforce
  // query locator. Anything else (off-host, traversal, a different SF endpoint) is
  // BLOCKED (stop + flag truncated), never followed.
  return isSafeNextPath(url) && url.startsWith(SALESFORCE_QUERY_LOCATOR_PREFIX)
    ? { kind: 'next', cursor: url }
    : { kind: 'blocked' };
};

/** Build the next-page dispatch input from the FIRST page's input + the cursor, per
 *  dialect. `hubspot_after` re-issues the SAME `/search` POST with the `after` token
 *  added to the body (HubSpot search pagination resends the full query + cursor);
 *  `pipedrive_cursor` re-issues the SAME list GET with `query.cursor` set;
 *  `soql_query_locator` GETs the vendor-returned next PATH (a path-swap — the
 *  binding's `path_template` + `query.q` are dropped; `nextRecordsUrl` is the full
 *  query-locator continuation). Both build a null-proto object (matching
 *  `buildApiDispatchInput`'s discipline); the first input's keys were already
 *  proto-/locked-key-filtered by `buildApiDispatchInput`. */
const buildLegacyNextPageInput = (
  style: PaginationStyle,
  firstExecInput: Record<string, unknown>,
  cursor: string,
  connectionName: string,
): Record<string, unknown> => {
  const next: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (style === 'hubspot_after') {
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    // HubSpot carries the `after` token differently by TRANSPORT: the POST
    // `/crm/v3/objects/*/search` ops resend the full query in the BODY
    // (`body.after`), but the GET object-list ops (`GET /crm/v3/objects/*`) take
    // it as a QUERY param (`?after=`). connection-api DROPS the request body on
    // GET, so a GET op placing the cursor in the body can never advance — it
    // re-fetches page 1 forever until the record ceiling flags `truncated`,
    // capping the mirror at one page and silently disabling complete-walk delete
    // detection. The op's own method (preserved in `firstExecInput`) is the
    // switch; `readLegacyPaginationCursor` reads the token from the response the
    // same way for both, so only the request rebuild differs.
    if (String(next.method).toUpperCase() === 'GET') {
      next['query.after'] = cursor;
    } else {
      next['body.after'] = cursor;
    }
    return next;
  }
  if (style === 'pipedrive_cursor') {
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    next['query.cursor'] = cursor;
    return next;
  }
  // soql_query_locator
  next.method = 'GET';
  next.path = cursor;
  next.connection_kind = 'api';
  if (connectionName) next.connection = connectionName;
  preserveAdapterResponseModes(firstExecInput, next);
  return next;
};

const paginationConditionMatches = (
  condition: { path: string; equals: string | number | boolean | null },
  pageValue: unknown,
): boolean => getByPath(pageValue, outputPath(condition.path)) === condition.equals;

const readHeaderValue = (headers: unknown, headerName: string): string | undefined => {
  if (headers === null || typeof headers !== 'object') return undefined;
  const normalized = headerName.toLowerCase();
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== normalized) continue;
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      const stringValues = value.filter((entry): entry is string => typeof entry === 'string');
      return stringValues.length > 0 ? stringValues.join(',') : undefined;
    }
    return undefined;
  }
  return undefined;
};

const parseNextLinkHeader = (header: string): string | undefined => {
  for (const part of header.split(',')) {
    const match = part.trim().match(/^<([^>]+)>\s*;(.*)$/);
    if (!match) continue;
    const params = match[2].split(';').map((param) => param.trim().toLowerCase());
    if (params.some((param) => param === 'rel="next"' || param === "rel='next'" || param === 'rel=next')) {
      return match[1];
    }
  }
  return undefined;
};

const safeSameOriginPathFromLink = (
  rawLink: string,
  api: ProviderApiSurface | undefined,
  connectionBaseUrl: string | undefined,
): string | undefined => {
  const baseUrl =
    typeof connectionBaseUrl === 'string' && connectionBaseUrl.length > 0
      ? connectionBaseUrl
      : api?.default_base_url;
  if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
    return undefined;
  }
  try {
    const base = new URL(baseUrl);
    const url = new URL(rawLink, base);
    if (url.origin !== base.origin) return undefined;
    // Origin is pinned (the SSRF boundary). `new URL` has already RESOLVED the
    // pathname — `.`/`..`/`%2e%2e` traversal is normalised away, so the residual
    // risks are a protocol-relative pathname (`//host`, which the connection
    // adapter would re-resolve off-origin) or a backslash the path walk could
    // split wrong. Validate the PATHNAME for those; PRESERVE `url.search`
    // verbatim, including percent-encoding — `@odata.nextLink` is opaque and real
    // Graph links carry `%24skiptoken` / `%2c` (codex #8f HIGH fold: the blanket
    // `isSafeNextPath` `%` rejection was designed for a RAW root-relative string,
    // not a post-`new URL` origin-pinned URL, and rejecting an encoded query
    // breaks valid pagination without adding any SSRF protection). The connection
    // adapter re-validates same-origin + runs `assertUrlSafe` on the re-resolved
    // path as the second line of defense.
    const { pathname } = url;
    if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) {
      return undefined;
    }
    return `${pathname}${url.search}`;
  } catch {
    return undefined;
  }
};

/** Per-walk state the cursor read needs beyond the single page value. Only the
 *  stateful `offset` style reads it (the response-cursor styles ignore it):
 *  `pagesFetched` computes the next page/offset value, and `recordsPath` supplies
 *  the empty-page terminus offset lacks a response cursor for. */
interface PaginationWalkState {
  pagesFetched: number;
  recordsPath: readonly string[];
  /** The page or offset value of the first of those pages; the list's own first one when left out. */
  start?: number;
}

/** D-437 §4.7 — a list in the order of its IDs goes on after the last one it gave, and ends with a page that has none. */
const afterLastRecord = (records: unknown, idFrom: string): PaginationCursorStep => {
  const last = asArrayValue(records).at(-1);
  if (last === undefined) return { kind: 'done' };
  const id = getByPath(last, pathSegments(idFrom));
  // ⛔ It is put into the vendor's own query language: nothing but an ID may pass.
  return /^[\w-]+$/.test(String(id)) && (typeof id === 'string' || Number.isFinite(id))
    ? { kind: 'next', cursor: String(id) } : { kind: 'blocked' };
};

const readOperationPaginationCursor = (
  pagination: OperationPaginationSpec,
  pageValue: unknown,
  api: ProviderApiSurface | undefined,
  connectionBaseUrl: string | undefined,
  walk: PaginationWalkState,
): PaginationCursorStep => {
  // single_page — no walk: the single gated page IS the complete set. Returning
  // `done` immediately routes the follower through its `pages === 1 && !truncated`
  // exit → `pages_fetched: 1` (→ #8f `list_complete: true`), while the record
  // ceiling still truncates a single page that overshoots (honest).
  if (pagination.style === 'single_page') return { kind: 'done' };

  if (pagination.style === 'body_cursor') {
    if (pagination.next_when !== undefined && !paginationConditionMatches(pagination.next_when, pageValue)) {
      return { kind: 'done' };
    }
    const records = asArrayValue(getByPath(pageValue, outputPath(pagination.cursor_from.path)));
    const selected =
      pagination.cursor_from.select === 'first' ? records[0] : records[records.length - 1];
    const cursor = getByPath(selected, pathSegments(pagination.cursor_from.field));
    if (typeof cursor === 'string' && cursor.length > 0) return { kind: 'next', cursor };
    if (typeof cursor === 'number' && Number.isFinite(cursor)) return { kind: 'next', cursor: String(cursor) };
    // No advancing cursor. If `next_when` was DEFINED (and matched — we passed the
    // check above), the vendor explicitly signalled MORE pages, so a missing cursor
    // is a completeness contradiction → `blocked` (honest incompleteness), never a
    // `done` that would falsely certify the walk complete. With no `next_when`,
    // cursor-absence IS the natural terminus → `done`.
    return pagination.next_when !== undefined ? { kind: 'blocked' } : { kind: 'done' };
  }

  if (pagination.style === 'query_token') {
    // A TOP-LEVEL opaque token at a body path (Todoist `next_cursor`, Google
    // `nextPageToken`) — distinct from body_cursor's per-item token. A non-empty
    // string/number → continue (replayed on the SAME op input as `token_to`);
    // empty/absent (or a matched `done_when`) → done.
    if (pagination.done_when !== undefined && paginationConditionMatches(pagination.done_when, pageValue)) {
      return { kind: 'done' };
    }
    const token = getByPath(pageValue, outputPath(pagination.token_from));
    if (typeof token === 'string' && token.length > 0) return { kind: 'next', cursor: token };
    if (typeof token === 'number' && Number.isFinite(token)) return { kind: 'next', cursor: String(token) };
    // Token absent. For query_token, token-absence IS the standard terminus (Google
    // `nextPageToken`, Todoist `next_cursor`) → `done`. But if a `done_when` was
    // DEFINED and did NOT match (we passed the check above), the vendor explicitly
    // signalled NOT-done while giving no token — a completeness contradiction →
    // `blocked` (honest incompleteness) rather than a falsely-complete `done`.
    return pagination.done_when !== undefined ? { kind: 'blocked' } : { kind: 'done' };
  }

  if (pagination.style === 'query_token_link') {
    // Some vendors return a full next-page URL while accepting the continuation
    // as an ordinary query token on the original operation. Extract only that
    // scalar and replay the admitted method/path: unlike `next_path`, no returned
    // hostname or path can redirect the request or widen its capability.
    if (pagination.done_when !== undefined && paginationConditionMatches(pagination.done_when, pageValue)) {
      return { kind: 'done' };
    }
    const raw = getByOpBodyPath(pageValue, outputPath(pagination.link_from));
    if (raw === undefined || raw === null || raw === '') return { kind: 'done' };
    if (typeof raw !== 'string') return { kind: 'blocked' };
    try {
      const link = new URL(raw, 'https://pagination.invalid');
      const token = link.searchParams.get(pagination.query_param);
      return token !== null && token.length > 0
        ? { kind: 'next', cursor: token }
        : { kind: 'blocked' };
    } catch {
      return { kind: 'blocked' };
    }
  }

  if (pagination.style === 'offset') {
    // Stateful — the next value is COMPUTED from the running page count, not read
    // from the response. Terminate on `done_when`, an empty records page (offset's
    // only natural terminus), or the follower's ceilings.
    if (pagination.done_when !== undefined && paginationConditionMatches(pagination.done_when, pageValue)) {
      return { kind: 'done' };
    }
    if (asArrayValue(getByPath(pageValue, walk.recordsPath)).length === 0) return { kind: 'done' };
    // page-based increment bumps the page NUMBER (+1); by_page_size advances by the
    // per-page record count (validation guarantees page_size for by_page_size — the
    // `?? 1` is only a fail-safe if a malformed spec slips the gate).
    const inc =
      pagination.increment === 'by_page_size' ? pagination.page_size?.value ?? 1 : 1;
    // After `pagesFetched` pages starting at `start`, the next window is
    // `start + pagesFetched * inc` (page-based inc = 1; offset-based inc = page size).
    return { kind: 'next', cursor: String((walk.start ?? pagination.start) + walk.pagesFetched * inc) };
  }

  if (pagination.style === 'graphql_relay') {
    // Relay `pageInfo` — the cursor rides a GraphQL VARIABLE, but the response read
    // is an ordinary body-path read (the graphql body sits under the `.result`
    // envelope like every op). Field names default to the Relay spec but are
    // pack-declarable for non-conformant vendors.
    const pageInfo = getByPath(pageValue, outputPath(pagination.page_info_path));
    const hasNext = getByPath(pageInfo, pathSegments(pagination.has_next_field ?? 'hasNextPage'));
    if (hasNext !== true) return { kind: 'done' };
    const endCursor = getByPath(pageInfo, pathSegments(pagination.end_cursor_field ?? 'endCursor'));
    if (typeof endCursor === 'string' && endCursor.length > 0) return { kind: 'next', cursor: endCursor };
    // hasNextPage claims MORE but there is no cursor to advance — a malformed /
    // partial relay page. This is `blocked`, NOT `done`: the vendor has PROVEN the
    // set is incomplete, so certifying it complete (which `done` → `!truncated` →
    // #8f `list_complete: true` would do) is a completeness LIE that could feed an
    // absence-based delete diff and false-tombstone every record past this page.
    // `blocked` stops the walk AND flags `truncated` (honest incompleteness).
    return { kind: 'blocked' };
  }

  if (pagination.style === 'last_id') {
    if (pagination.done_when !== undefined && paginationConditionMatches(pagination.done_when, pageValue)) return { kind: 'done' };
    return afterLastRecord(getByPath(pageValue, walk.recordsPath), pagination.id_from);
  }

  if (pagination.style === 'next_path') {
    if (pagination.done_when !== undefined && paginationConditionMatches(pagination.done_when, pageValue)) {
      return { kind: 'done' };
    }
    const raw = getByOpBodyPath(pageValue, outputPath(pagination.path));
    if (raw === undefined || raw === null || raw === '') return { kind: 'done' };
    if (typeof raw !== 'string') return { kind: 'blocked' };
    // D-192 CORE #8f — a next_path value is EITHER a root-relative path (Twilio
    // `next_page_uri`, the original contract — followed as-is, same-origin by
    // construction, no base-url dependency) OR an ABSOLUTE same-origin URL
    // (Microsoft Graph `@odata.nextLink`). The absolute form is resolved through
    // the SAME same-origin machinery `link_header` already uses
    // (`safeSameOriginPathFromLink` pins the origin against the connection base +
    // extracts pathname+search); a cross-origin or unresolvable link → undefined →
    // blocked (stop + `truncated`, never followed). A percent-encoded absolute URL
    // is refused by that helper's conservative path check → blocked → the walk
    // truncates and the Source is flagged incomplete (honest) rather than
    // following an ambiguously-encoded URL; relaxing query-encoding is a
    // deliberate future change (it also gates `link_header`'s shipped consumers).
    const nextPath = isSafeNextPath(raw)
      ? raw
      : safeSameOriginPathFromLink(raw, api, connectionBaseUrl);
    if (nextPath === undefined) return { kind: 'blocked' };
    if (pagination.path_prefix !== undefined && !nextPath.startsWith(pagination.path_prefix)) {
      return { kind: 'blocked' };
    }
    return { kind: 'next', cursor: nextPath };
  }

  if (pagination.style === 'link_header') {
    const headerName = pagination.header ?? 'link';
    const header = readHeaderValue(getByPath(pageValue, ['headers']), headerName);
    if (header === undefined || header.length === 0) return { kind: 'done' };
    const nextLink = parseNextLinkHeader(header);
    if (nextLink === undefined) return { kind: 'done' };
    const nextPath = safeSameOriginPathFromLink(nextLink, api, connectionBaseUrl);
    return nextPath !== undefined ? { kind: 'next', cursor: nextPath } : { kind: 'blocked' };
  }

  // Exhaustive over the discriminated union — an unrecognized style fails closed
  // (stop the walk, never re-dispatch off an unknown dialect).
  return { kind: 'done' };
};

const buildOperationNextPageInput = (
  pagination: OperationPaginationSpec,
  firstExecInput: Record<string, unknown>,
  cursor: string,
  connectionName: string,
): Record<string, unknown> => {
  const next: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (pagination.style === 'body_cursor') {
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    applyOperationPaginationPageSize(pagination, next);
    next[pageParamKey(pagination.cursor_to.placement, pagination.cursor_to.param)] = cursor;
    preferStructuredBodyOverEmptyRaw(next);
    return next;
  }
  if (pagination.style === 'query_token' || pagination.style === 'query_token_link') {
    // Replay the SAME op input + the token param (reuses the op path_template
    // through the connection-api adapter — no vendor continuation path). The
    // link variant has already reduced the returned URL to this opaque scalar.
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    applyOperationPaginationPageSize(pagination, next);
    next[pageParamKey(pagination.token_to.placement, pagination.token_to.param)] = cursor;
    preferStructuredBodyOverEmptyRaw(next);
    return next;
  }
  if (pagination.style === 'offset') {
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    applyOperationPaginationPageSize(pagination, next);
    // `cursor` is the computed page/offset value — numeric in a body, string in a
    // query (mirrors the page-size convention).
    next[pageParamKey(pagination.param.placement, pagination.param.param)] =
      pagination.param.placement === 'query' ? cursor : Number(cursor);
    preferStructuredBodyOverEmptyRaw(next);
    return next;
  }
  if (pagination.style === 'graphql_relay') {
    // The cursor rides a GraphQL VARIABLE, so replay the SAME query with the
    // `after` variable set on `body.variables` (and the page-size variable when
    // declared) — never a path swap.
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    const callerVars = firstExecInput['body.variables'];
    const vars: Record<string, unknown> =
      callerVars !== null && typeof callerVars === 'object' && !Array.isArray(callerVars)
        ? { ...(callerVars as Record<string, unknown>) }
        : {};
    vars[pagination.cursor_variable] = cursor;
    if (pagination.page_size !== undefined) vars[pagination.page_size.variable] = pagination.page_size.value;
    next['body.variables'] = vars;
    return next;
  }
  if (pagination.style === 'last_id') {
    for (const [k, v] of Object.entries(firstExecInput)) next[k] = v;
    applyOperationPaginationPageSize(pagination, next);
    const { placement, param, value } = pagination.after;
    const condition = value.replace('{id}', () => cursor);
    if (placement === 'variable') next['body.variables'] = { ...asRecord(firstExecInput['body.variables']), [param]: condition };
    else next[pageParamKey(placement, param)] = condition;
    preferStructuredBodyOverEmptyRaw(next);
    return next;
  }
  // next_path / link_header — GET the vendor-returned continuation PATH (a
  // path-swap; single_page never reaches here — its read returns `done`).
  next.method = 'GET';
  next.path = cursor;
  next.connection_kind = 'api';
  if (connectionName) next.connection = connectionName;
  preserveAdapterResponseModes(firstExecInput, next);
  return next;
};

/** D-437 §4.7 — HubSpot ends a search at 10,000 results, and counts through it. Read in parts it is asked instead, in the
 *  order of the IDs, for those after the last one: that has no end, and nothing moves when a record changes meanwhile. */
const hubspotSearchAfter = (firstExecInput: Record<string, unknown>, id: string | undefined, pageSize: number): Record<string, unknown> => {
  const next: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(firstExecInput)) if (k !== 'body.after') next[k] = v;
  next['body.limit'] = pageSize;
  next['body.sorts'] = [{ propertyName: 'hs_object_id', direction: 'ASCENDING' }];
  if (id !== undefined) {
    const groups = asArrayValue(next['body.filterGroups']).map(asRecord);
    // Groups are alternatives, so each of them takes the condition.
    next['body.filterGroups'] = (groups.length === 0 ? [{}] : groups).map((group) => ({
      ...group, filters: [...asArrayValue(group.filters), { propertyName: 'hs_object_id', operator: 'GT', value: id }],
    }));
  }
  return next;
};
/** https://developers.hubspot.com/docs/api-reference/legacy/crm/search-the-crm (read 2026-12-29). */
const HUBSPOT_SEARCH_LARGEST_PAGE = 200;
const isHubspotSearch = (style: PaginationStyle | undefined, input: Record<string, unknown>): boolean =>
  style === 'hubspot_after' && String(input.method).toUpperCase() === 'POST';

interface FollowPaginationArgs {
  ctx: ExecutionContext;
  slug: string;
  output: Record<string, string> | undefined;
  stepOptions: StepOptions | undefined;
  surfaceMeta: StepMeta | undefined;
  manifest: IngredientManifest;
  /** the short operation key (`manifest.operations` / `executes` key) — used to read
   *  the op's per-op `result_path` override (the records envelope to merge at). */
  operationKey: string;
  /** the gateway-resolved effective risk tier — pagination is READ-ONLY (a write /
   *  admin / destructive op must never be auto-re-dispatched). */
  riskTier: OperationRiskTier;
  firstExecInput: Record<string, unknown>;
  firstResult: unknown;
  connectionName: string;
  connectionBaseUrl?: string | undefined;
  /** Whether the legacy surface `pagination_style` (hubspot_after / soql /
   *  pipedrive_cursor) may drive the walk. REST passes it (default true); the
   *  graphql executor passes `false` — those legacy dialects are REST-shaped
   *  (they read `result.paging.next.after` / `nextRecordsUrl` / a GET path swap),
   *  so a graphql op only ever walks its own op-local `graphql_relay` contract. */
  allowLegacyDialect?: boolean;
  /** Read this part of the list and no further, instead of following its pages to the ceilings. */
  part?: OpenListPart | undefined;
}

/** How the pages of a list follow each other. */
interface ListPages {
  readonly declared: OperationPaginationSpec | undefined;
  readonly legacyStyle: PaginationStyle | undefined;
  /** A legacy list may set its own size in partFrom, outside the pack's page_size. */
  readonly largerLegacyPage?: boolean;
  readonly recordsPath: readonly string[];
  readonly hasContent: (page: unknown) => boolean;
  /** What comes after `page`, the last of `pagesFetched` that began at `from` (`undefined`: the list's beginning). */
  readonly stepAfter: (page: unknown, pagesFetched: number, from?: string) => PaginationCursorStep;
  readonly inputAt: (cursor: string) => Record<string, unknown>;
  /** The request a part begins with: at its place, or at the list's beginning. */
  readonly partFrom: (at: string | undefined) => Record<string, unknown>;
}

/** Pagination applies to READ-tier ops with an operation-local contract or a legacy surface dialect: undefined for
 *  anything else, a write above all, which is never sent again for the sake of its answer's next page. Invoked from BOTH
 *  the rest and graphql protocol executors (rest for the wire-param styles + legacy dialects; graphql for
 *  `graphql_relay`, whose cursor rides a body variable) — the STYLE, not the binding kind, selects the branch, so no
 *  transport switch lives here (§0.5). */
const listPagesOf = (
  a: Pick<FollowPaginationArgs, 'manifest' | 'operationKey' | 'riskTier' | 'firstExecInput' | 'connectionName' | 'connectionBaseUrl' | 'allowLegacyDialect' | 'part'>,
): ListPages | undefined => {
  const api = a.manifest.surfaces?.api;
  const declared = a.manifest.operations?.[a.operationKey]?.pagination;
  const legacyStyle =
    a.allowLegacyDialect !== false
    && declared === undefined
    && isPaginationStyle(api?.pagination_style)
      ? api.pagination_style
      : undefined;
  if (a.riskTier !== 'read' || (declared === undefined && legacyStyle === undefined)) return undefined;
  const recordsPath = resolveCatalogRecordsPath(a.manifest, a.operationKey);
  // ⛔ An answer without content (a 204, whose value is '') has no records and no next page. Zoho CRM answers so for a kind
  // it holds no record of; read as a page whose cursor is missing, it said there were records left out.
  const hasContent = (page: unknown): boolean => getByPath(page, ['result']) !== '';
  if (a.part !== undefined && isHubspotSearch(legacyStyle, a.firstExecInput)) {
    const pageSize = a.part.usual_pages ? HUBSPOT_SEARCH_LARGEST_PAGE / 2 : HUBSPOT_SEARCH_LARGEST_PAGE;
    const partFrom = (at: string | undefined) => hubspotSearchAfter(a.firstExecInput, at, pageSize);
    return {
      declared, legacyStyle, recordsPath, hasContent, partFrom, inputAt: partFrom, largerLegacyPage: !a.part.usual_pages,
      stepAfter: (page) => {
        const step = readLegacyPaginationCursor('hubspot_after', page);
        return step.kind === 'next' ? afterLastRecord(getByPath(page, recordsPath), 'id') : step;
      },
    };
  }
  const inputAt = (cursor: string): Record<string, unknown> =>
    declared !== undefined
      ? buildOperationNextPageInput(declared, a.firstExecInput, cursor, a.connectionName)
      : buildLegacyNextPageInput(legacyStyle!, a.firstExecInput, cursor, a.connectionName);
  return {
    declared, legacyStyle, recordsPath, hasContent, inputAt,
    partFrom: (at) => (at === undefined ? a.firstExecInput : inputAt(at)),
    stepAfter: (page, pagesFetched, from) =>
      !hasContent(page) ? { kind: 'done' }
        : declared !== undefined
          ? readOperationPaginationCursor(declared, page, api, a.connectionBaseUrl,
            { pagesFetched, recordsPath, ...(from === undefined ? {} : { start: Number(from) }) })
          : readLegacyPaginationCursor(legacyStyle!, page),
  };
};

/** A part of a list whose place the host has opened. */
interface OpenListPart {
  /** Where it starts, as the vendor's request says it. Undefined: at the beginning. */
  readonly at: string | undefined;
  readonly pages: number;
  readonly usual_pages?: true;
  readonly of: ListPositionOf;
}

/** D-437 §4.1 — the catalog as a part of a list uses it: with the largest page the vendor gives, as most count requests. */
const withLargestPages = (manifest: IngredientManifest, operationKey: string): IngredientManifest => {
  const operation = manifest.operations?.[operationKey];
  const pagination = operation?.pagination;
  // A GraphQL list's size is one of its variables, and has no `max` to go by.
  if (operation === undefined || pagination === undefined || pagination.style === 'graphql_relay') return manifest;
  const size = pagination.page_size;
  if (size?.max === undefined) return manifest;
  const largest: OperationPaginationSpec = { ...pagination, page_size: { ...size, value: size.max } };
  return { ...manifest, operations: { ...manifest.operations, [operationKey]: { ...operation, pagination: largest } } };
};

/** ⛔ Where a vendor counts pages, a place is kept as the number of records before it. Kept as a page's number, it would mean
 *  another record as soon as the size of a page changes, and those in between would be left out without a word. */
const countedPlace = (pagination: OperationPaginationSpec | undefined): { keep(at: string): string; open(place: string): string } => {
  if (pagination?.style !== 'offset') return { keep: (at) => at, open: (place) => place };
  const size = pagination.increment === 'by_page_size' ? 1 : pagination.page_size?.value ?? 1;
  return {
    keep: (at) => String((Number(at) - pagination.start) * size),
    open: (place) => String(pagination.start + Math.floor(Number(place) / size)),
  };
};

/** Settle a step's part of a list before anyone is asked for an approval and before anything is sent. */
const openListPart = (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, operationKey: string, riskTier: OperationRiskTier,
  connectionName: string, part: ListPart, args_hash: string | undefined,
): OpenListPart => {
  const named = manifest.operations?.[operationKey]?.operation_id ?? operationKey;
  const refuse = (why: string): Error => codedError(`'${named}' can't be read in parts: ${why}. Nothing ran.`, 'BAD_INPUT');
  if (riskTier !== 'read') throw refuse('it does more than read here');
  if (listPagesOf({
    manifest, operationKey, riskTier, firstExecInput: {}, connectionName,
    allowLegacyDialect: manifest.surfaces?.api?.executes?.[operationKey]?.kind === 'rest',
  }) === undefined) {
    throw refuse('its pack does not say how its list goes on');
  }
  const positions = ctx.listPositions;
  if (positions === undefined) throw refuse('this host keeps no places in a list');
  const of: ListPositionOf = {
    slug, operation: operationKey, connection_name: connectionName, ...(args_hash === undefined ? {} : { args_hash }),
  };
  return {
    at: part.from === '' ? undefined
      : countedPlace(manifest.operations?.[operationKey]?.pagination).open(positions.open(part.from, of)),
    pages: Math.min(Math.max(Math.trunc(part.pages) || 1, 1), PAGINATION_MAX_PAGES),
    ...(part.usual_pages ? { usual_pages: true } : {}),
    of,
  };
};

/** Whether a list can be read in parts: its pack says how its pages follow each other. */
export const readsInParts = (manifest: IngredientManifest, operationKey: string): boolean => listPagesOf({
  manifest, operationKey, riskTier: manifest.operations?.[operationKey]?.risk_tier ?? 'admin', firstExecInput: {},
  connectionName: '', allowLegacyDialect: manifest.surfaces?.api?.executes?.[operationKey]?.kind === 'rest',
}) !== undefined;

/** The pages of one part, whole, after its first was fetched, and where the list goes on (`null`: it has ended). */
const readListPart = async (
  a: FollowPaginationArgs, list: ListPages, part: OpenListPart,
): Promise<{ result: unknown; pages_fetched: number; truncated?: boolean; next: string | null }> => {
  let rows = asArrayValue(getByPath(a.firstResult, list.recordsPath));
  const records = [...rows];
  let page = a.firstResult;
  let withContent = a.firstResult;
  let at = part.at;
  let same = false;
  for (let pages = 1; ; pages += 1) {
    const step = list.stepAfter(page, pages, part.at);
    if (step.kind === 'blocked' || (step.kind === 'next' && (step.cursor === at || same))) {
      const named = a.manifest.operations?.[a.operationKey]?.operation_id ?? a.operationKey;
      throw codedError(`'${named}' says that its list goes on, but not where.`, 'API_SERVER_ERROR');
    }
    if (step.kind === 'done' || pages >= part.pages) {
      const next = step.kind === 'done' ? null : step.cursor;
      return {
        result: pages === 1 ? a.firstResult : setByPath(withContent, list.recordsPath, records),
        pages_fetched: pages, next, ...(next === null ? {} : { truncated: true }),
      };
    }
    at = step.cursor;
    throwIfRunKilled(a.ctx);
    // Sequential by construction — each page's place comes from the page before.
    // eslint-disable-next-line no-await-in-loop
    page = await a.ctx.ingredientExecutor(a.slug, list.inputAt(at), a.output, a.stepOptions, a.surfaceMeta);
    throwIfRunKilled(a.ctx);
    if (list.hasContent(page)) withContent = page;
    const before = rows;
    rows = asArrayValue(getByPath(page, list.recordsPath));
    // Pages that are counted have no place of their own. A vendor that pays no heed to the count gives the same page each
    // time, and never an end.
    same = list.declared?.style === 'offset' && rows.length > 0 && JSON.stringify(rows) === JSON.stringify(before);
    records.push(...rows);
  }
};

/** Walk the vendor cursor across pages (after the gated FIRST dispatch) and merge the
 *  records under `result_path`. Returns the (possibly merged) result + the page count
 *  (`pages_fetched`) + a `truncated` flag, or the first result with `pages_fetched`
 *  undefined when pagination does not apply (so the audit row omits the field for a
 *  genuinely non-paginated op). A single page (no cursor) within the ceiling returns
 *  the first result untouched.
 *
 *  READ-ONLY (SECURITY): pagination re-dispatches the SAME admitted op N times off ONE
 *  gate decision; that is only safe for a read. A write / admin / destructive op is
 *  NEVER paginated — even if its response happened to carry a cursor-shaped field, the
 *  follower must not replay the POST/PATCH/DELETE. Gated on the gateway-resolved
 *  EFFECTIVE risk tier (Invariant 1), not the op id, so an escalated read is excluded too.
 *
 *  result_path (per-op override): pagination merges at the EFFECTIVE records envelope —
 *  a NON-EMPTY per-op `OperationSpec.result_path` (lowered from the authoring
 *  `OperationRow.result_path` by the decomposer AND by `operationFamiliesFromCatalog`
 *  for the by-ref bundled-catalog path) wins over the surface-level
 *  `surfaces.api.result_path`, the SAME precedence the install resolver bakes into the
 *  read-projection ref (`effectiveResultPath`), so the follower merges at exactly the
 *  envelope the projection reads. First-party CRM catalogs declare none → the surface
 *  default. */
const followPagination = async (
  a: FollowPaginationArgs,
): Promise<{ result: unknown; pages_fetched?: number; truncated?: boolean; next?: string | null }> => {
  // Effective records-envelope path: a NON-EMPTY per-op `result_path` override wins
  // over the surface default — the SAME precedence the install resolver bakes into the
  // read-projection ref (`effectiveResultPath`), so the follower merges pages at
  // exactly the envelope the projection reads (a 3rd-party pack may use a per-op
  // envelope; first-party CRM catalogs declare none → the surface default).

  // Non-read op / no dialect → no follow (the gated first result is returned as-is).
  // `result_path` may be empty: that is the catalog convention for a bare array at
  // `result`. `single_page` passes this gate too and short-circuits to `pages_fetched:1`.
  const list = listPagesOf(a);
  if (list === undefined) return { result: a.firstResult };
  if (a.part !== undefined) return readListPart(a, list, a.part);

  const { declared: operationPagination, legacyStyle, recordsPath, hasContent } = list;
  const accumulated: unknown[] = [...asArrayValue(getByPath(a.firstResult, recordsPath))];
  let pages = 1;
  let lastPage: unknown = a.firstResult;
  let truncated = false;
  let step = list.stepAfter(a.firstResult, pages);

  while (step.kind === 'next') {
    throwIfRunKilled(a.ctx);
    // Bound BEFORE fetching the next page: a cursor still exists but we are at a
    // ceiling, so the walk is being cut short — the merged set is incomplete.
    if (pages >= PAGINATION_MAX_PAGES || accumulated.length >= PAGINATION_MAX_RECORDS) {
      truncated = true;
      break;
    }
    // Sequential by construction — each page's cursor comes from the prior response.
    // eslint-disable-next-line no-await-in-loop
    const pageVal = await a.ctx.ingredientExecutor(
      a.slug, list.inputAt(step.cursor), a.output, a.stepOptions, a.surfaceMeta,
    );
    throwIfRunKilled(a.ctx);
    pages += 1;
    if (hasContent(pageVal)) lastPage = pageVal;
    accumulated.push(...asArrayValue(getByPath(pageVal, recordsPath)));
    step = list.stepAfter(pageVal, pages);
  }
  // A next-page cursor existed but was refused as unsafe — incomplete, not terminal.
  if (step.kind === 'blocked') truncated = true;

  // A single fetched page may itself overshoot the record ceiling — bound + flag.
  const overflow = accumulated.length > PAGINATION_MAX_RECORDS;
  if (overflow) truncated = true;
  const merged = overflow ? accumulated.slice(0, PAGINATION_MAX_RECORDS) : accumulated;

  // Single page that ran to genuine exhaustion (no cursor, within ceiling) → untouched
  // (also covers single-record reads whose response carries no cursor). Otherwise
  // re-shape the LAST page's output-mapped value with the merged (bounded) records so
  // the projection reads the full set. Truncation is never silent — `truncated` rides
  // the audit row.
  if (pages === 1 && !truncated) return { result: a.firstResult, pages_fetched: 1 };
  const result = setByPath(lastPage, recordsPath, merged);
  if (truncated) {
    // An offset is computed even for a full last page. Only a next link, a positive flag or a
    // record actually left out proves another result exists.
    const style = operationPagination?.style;
    const sure = overflow || style === 'graphql_relay' || style === 'link_header'
      || (operationPagination?.style === 'body_cursor' && operationPagination.next_when !== undefined)
      || (operationPagination?.style === 'query_token' && operationPagination.done_when !== undefined)
      || (step.kind === 'next' && (style === 'next_path' || style === 'query_token_link'
        || legacyStyle === 'hubspot_after' || legacyStyle === 'soql_query_locator'));
    stoppedReading(result, recordsPath, sure);
  }
  return {
    result,
    pages_fetched: pages,
    ...(truncated ? { truncated: true } : {}),
  };
};

/** ⛔⛔ `pages: "all"` — A RECORDS SEARCH READ PAGE BY PAGE.
 *
 *  The store answers one page (`limit`, at most `RECORDS_MAX_PAGE_SIZE`) and
 *  returns `next_cursor` when rows were left out, and a recipe has no loop to
 *  follow it. So a search that needed more than a page stopped at the first
 *  without a word: the month-end closer lost every statement line past the
 *  200th from its counts and the accountant's CSV (2026-09-24 audit). A step
 *  that says `pages: "all"` (`StepPages`) gets every page instead, `limit` rows
 *  at a time (the most a page holds when it gives none), up to
 *  `RECORDS_MAX_SEARCH_ROWS` in all. Only a step that asks: other recipes rely
 *  on the one-page ceiling.
 *
 *  The answer keeps the store's shape: `records`, and `next_cursor` only while
 *  rows are still left, so "did I get everything" is asked the same way as of
 *  one page. The last page is sized to the cap, so that cursor sits right after
 *  the last row returned. It lives here for the reason `followPagination` does:
 *  the gate resolved the grant once, and every page is the same read on the
 *  same namespace.
 *
 *  ⚠ Pages are weakly consistent, so a row seen on two pages is kept once, by
 *  `id` (the store's rule for merging live pages). A page that adds no new row
 *  while saying more remain is not progress, and it fails the step rather than
 *  loop. */
const readRecordsSearch = async (
  args: Record<string, unknown>,
  execute: (args: Record<string, unknown>) => unknown,
  checkKilled: () => void,
): Promise<{ result: unknown; pages_fetched: number }> => {
  const size = args.limit === undefined ? RECORDS_MAX_PAGE_SIZE : args.limit;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || size > RECORDS_MAX_PAGE_SIZE) {
    // A page size the store would refuse reaches it as authored, and is refused
    // there in its own words.
    return { result: await execute(args), pages_fetched: 1 };
  }
  const records: unknown[] = [];
  const seen = new Set<string>();
  let prevCursor: unknown;
  let cursor: unknown = args.cursor;
  for (let pages = 1; ; pages += 1) {
    const page = (await execute({
      ...args,
      ...(cursor === undefined ? {} : { cursor }),
      limit: Math.min(size, RECORDS_MAX_SEARCH_ROWS - records.length),
    }) ?? {}) as { records?: unknown; next_cursor?: unknown; prev_cursor?: unknown };
    checkKilled();
    if (pages === 1) prevCursor = page.prev_cursor;
    const before = records.length;
    for (const record of Array.isArray(page.records) ? page.records : []) {
      const id = (record as { id?: unknown } | null)?.id;
      if (typeof id === 'string') {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      records.push(record);
    }
    const next = typeof page.next_cursor === 'string' && page.next_cursor !== ''
      ? page.next_cursor
      : undefined;
    if (next === undefined || records.length >= RECORDS_MAX_SEARCH_ROWS) {
      return {
        result: {
          records,
          ...(next === undefined ? {} : { next_cursor: next }),
          ...(typeof prevCursor === 'string' ? { prev_cursor: prevCursor } : {}),
        },
        pages_fetched: pages,
      };
    }
    // Every page adds a row or fails here, and the walk ends at the cap, so it
    // cannot run on: no page count is needed on top.
    if (records.length === before) {
      throw new Error(
        `records search stopped after ${pages} pages with ${records.length} rows: a page added no new row`,
      );
    }
    cursor = next;
  }
};

// ── GraphQL response envelope (D-192 Gate E′) ───────────────────────────────
//
//  GraphQL rides the shared HTTP transport (a `graphql` binding dispatches as a
//  POST `{ query, variables }` — see `buildGraphqlDispatchInput`), but its
//  response semantics differ from REST: the server returns HTTP 200 even when
//  the operation FAILED, carrying `{ data, errors }`. The connection-api
//  status-only classifier can't see that, so without an envelope check a failed
//  GraphQL op is a silent empty success (the projection reads `result.data.*` →
//  null, no failure raised). The gateway therefore reads the op's data payload
//  at the binding's `result_data_path` (default `data`) and FAILS the step when
//  it is null/absent (fail-when-data-null), surfacing the response `errors[]`.
//  Partial data (a present-but-nulls payload) is tolerated — the recipe sees
//  the nulls and any `errors` stay on `result.errors`. ⛔ Not for a change: one
//  that says no inside its answer, or left every field empty beside `errors`, was
//  told as done (D-428 § 5.3, `graphqlFailure`).

/** Summarize a GraphQL response's top-level `errors[]` for the
 *  fail-when-data-null message. Joins the first few `message` strings, bounded
 *  so a hostile / huge error list can't blow the thrown message. Returns
 *  `undefined` when there are none (a null data with no errors — an empty or
 *  malformed response). */
const GRAPHQL_ERROR_MESSAGES_MAX = 3;
const GRAPHQL_ERROR_MESSAGE_MAX_CHARS = 200;
const GRAPHQL_ERROR_DETAIL_MAX_CHARS = 500;
const graphqlErrorDetail = (errors: readonly unknown[]): string | undefined => {
  if (errors.length === 0) return undefined;
  const messages = errors.slice(0, GRAPHQL_ERROR_MESSAGES_MAX).map((e) => {
    const m = e !== null && typeof e === 'object'
      ? (e as Record<string, unknown>).message
      : undefined;
    const s = typeof m === 'string' && m.length > 0 ? m : '(no message)';
    // Truncate EACH message before the join so one hostile huge `message`
    // can't allocate a giant intermediate string ahead of the final cap.
    return s.length > GRAPHQL_ERROR_MESSAGE_MAX_CHARS
      ? `${s.slice(0, GRAPHQL_ERROR_MESSAGE_MAX_CHARS)}…`
      : s;
  });
  const more = errors.length > GRAPHQL_ERROR_MESSAGES_MAX
    ? ` (+${errors.length - GRAPHQL_ERROR_MESSAGES_MAX} more)`
    : '';
  const joined = `${messages.join('; ')}${more}`;
  return joined.length > GRAPHQL_ERROR_DETAIL_MAX_CHARS
    ? `${joined.slice(0, GRAPHQL_ERROR_DETAIL_MAX_CHARS)}…`
    : joined;
};

/** The first three usable messages, for a change. A read keeps its diagnostic above. */
const graphqlWords = (errors: readonly unknown[]): string => {
  const words: string[] = [];
  for (const error of errors) {
    if (error === null || typeof error !== 'object') continue;
    const line = answerLine(graphqlRefusalLine(error as Record<string, unknown>) ?? '', GRAPHQL_ERROR_MESSAGE_MAX_CHARS);
    if (line) words.push(line);
    if (words.length === GRAPHQL_ERROR_MESSAGES_MAX) break;
  }
  return answerLine(words.join('; '), GRAPHQL_ERROR_DETAIL_MAX_CHARS);
};

/** What a run says when an app turned one of its changes down. The owner reads it on the run's page, and the AI that
 *  started the run reads it too. As in Chat (`app-change-error.ts`), an app's no is no proof that nothing was done.
 *  ⚠ Model-facing (chat-prompt log). */
const appSaidNo = (slug: string, words: string): string =>
  `${vendorLabel(slug)} answered${words ? `: “${words}”` : ' with an error and gave no reason.'} Recued cannot tell whether `
  + 'any of it was done, so look there before you run it again.';

/** A query changes nothing, whatever risk its owner gives it. */
const isGraphqlChange = (binding: GraphQLExecutionBinding, risk: OperationRiskTier): boolean =>
  binding.operation_type === 'mutation' && risk !== 'read';

/** What went wrong by the app's own answer (nothing when it gave no reason), or undefined when the answer is a result.
 *  One reader for the step and for the record of the call, so a failed step never stands beside a change "that went
 *  through".
 *
 *  A null or absent payload fails any operation. The rest is about a change (D-428 § 5.3): an answer that says no inside
 *  itself (`graphqlRefusal`), and one whose every field is empty beside `errors`. A field with a value beside `errors`
 *  (even false or zero) stays the partial result it was. */
const graphqlFailure = (
  answer: unknown,
  binding: GraphQLExecutionBinding,
  risk: OperationRiskTier,
): readonly unknown[] | undefined => {
  const body = getOwnByPath(answer, ['result']);
  const data = getOwnByPath(body, pathSegments(binding.result_data_path ?? 'data'));
  const top = getOwnByPath(body, ['errors']);
  // Their `path` names the field of the answer, not what to correct.
  const errors = Array.isArray(top) ? top.map(error => ({ message: getOwnByPath(error, ['message']) })) : [];
  const change = isGraphqlChange(binding, risk);
  const refused = change ? graphqlRefusal(body, binding.query) : undefined;
  if (refused !== undefined) return [...refused, ...errors];
  if (data === null || data === undefined) return errors;
  const empty = typeof data === 'object' && Object.values(data).every(value => value === null || value === undefined);
  return change && empty && !Array.isArray(data) && errors.length > 0 ? errors : undefined;
};

// ── Transport protocol executors (D-192 Gate E′ Gap 4a) ─────────────────────
//
//  The pluggable transport seam (§0.5 anti-hardcoding-drift). Each API
//  execution-binding kind (`OperationBinding.kind`) that has a synchronous
//  runtime is ONE registry entry owning BOTH halves of its protocol — the
//  request-side dispatch build AND the response-side adaptation. A new protocol
//  (gRPC / OData / …) is a new entry, NEVER a `kind === 'x'` branch in the shared
//  gateway. REST is the DEFAULT protocol, not the hardcoded one. The realtime
//  subscription kinds (`webhook_subscription` / `queue_subscription` /
//  `push_channel`) and a graphql `subscription` have no synchronous runtime and
//  produce no dispatch (fail closed `unsupported_binding_kind` at the dispatch
//  site).

/** The normalized result of a protocol's response adaptation. The shared
 *  `runCatalogOperation` emits the audit row + returns/throws off this, so audit
 *  emission + the try/catch orchestration stay in ONE place — no protocol entry
 *  touches the audit sink or the `failureAudited` flag. */
type ProtocolResponseOutcome =
  | {
      readonly kind: 'ok';
      readonly result: unknown;
      readonly pages_fetched?: number;
      readonly truncated?: boolean;
      /** Where a list read in parts goes on, as the vendor gave it. `null`: it has ended. */
      readonly next?: string | null;
    }
  | {
      readonly kind: 'fail';
      readonly failure_mode: string;
      readonly message: string;
      /** D-232 § 21 — the `RecipeErrorCode` this failure should carry.
       *
       *  ⛔⛔ WITHOUT IT THE THROW IS A BARE `Error` AND THE STEP RUNNER DEFAULTS
       *  TO `NETWORK_ERROR` — the same code a genuinely unreachable peer gets.
       *  That collapse is why "nobody answered" and "they answered and refused
       *  you" were indistinguishable to every consumer downstream, § 21's
       *  classifier included. `failure_mode` already distinguished them, but it
       *  goes only to the AUDIT row; nothing on the error the caller sees. */
      readonly error_code?: RecipeErrorCode;
      readonly mcp_tool_result_error?: true;
      /** D-428 §5.3 — the app answered. Empty when it supplied no words. */
      readonly app_words?: string;
    };

/** Everything a protocol's `adaptResponse` needs — the executor's first result
 *  plus the full dispatch context (structured objects, so each field read is
 *  byte-for-byte the same as the inline response blocks this replaced). */
interface ProtocolAdaptResponseArgs<B extends ApiExecutionBinding = ApiExecutionBinding> {
  readonly binding: B;
  readonly firstResult: unknown;
  readonly firstExecInput: Record<string, unknown>;
  readonly ctx: ExecutionContext;
  readonly manifest: IngredientManifest;
  readonly call: CatalogCall;
  readonly resolution: CatalogOperationResolution;
  readonly slug: string;
  readonly output: Record<string, string> | undefined;
  readonly stepOptions: StepOptions | undefined;
  readonly surfaceMeta: StepMeta | undefined;
  readonly stepMeta: StepMeta | undefined;
  readonly args: Record<string, unknown>;
  readonly connectionName: string;
  readonly connectionBaseUrl: string | undefined;
  readonly part: OpenListPart | undefined;
}

/** Context for the OPTIONAL pre-dispatch wire-input tweak (rest read-tier page
 *  size). */
interface ProtocolBeforeDispatchArgs {
  readonly manifest: IngredientManifest;
  readonly operationKey: string;
  readonly riskTier: OperationRiskTier;
}

/** One transport protocol's executor, keyed by `ApiExecutionBinding['kind']`.
 *  Every method receives the binding of THAT kind — the registry lookup
 *  (`protocolExecutorFor`) ties the map key to the binding subtype, and the
 *  methods are declared with METHOD syntax so their parameters stay bivariant
 *  (a `ProtocolExecutor<RestExecutionBinding>` slots into the union-keyed
 *  `PROTOCOL_EXECUTORS` with no cast). */
interface ProtocolExecutor<B extends ApiExecutionBinding = ApiExecutionBinding> {
  /** D-261 identity classification belongs to the same binding resolver that
   * constructs the live call. It does not grant permission to execute it. */
  readonly family: 'http' | 'graphql' | 'mcp';
  /** True iff a binding of this kind produces a synchronous HTTP dispatch. Drives
   *  BOTH the dispatch build AND the authorization-kind discriminator
   *  (`apiBindingProducesDispatch`) off ONE source, so the two can never disagree.
   *  (A graphql `subscription` needs an unbuilt WS/SSE substrate → false.) */
  producesDispatch(binding: B): boolean;
  /** Translate the binding + resolved args into connection-api wire params.
   *  Called ONLY when `producesDispatch(binding)` is true. */
  buildDispatchInput(
    binding: B,
    args: Record<string, unknown>,
    connectionName: string,
    operation: OperationSpec | undefined,
  ): Record<string, unknown>;
  /** OPTIONAL in-place tweak of the built wire input before dispatch (rest
   *  read-tier page size). Omitted by protocols that need none. */
  beforeDispatch?(input: Record<string, unknown>, a: ProtocolBeforeDispatchArgs): void;
  /** D-428 § 5.3 — whether an answer with a good status says the app did not do it. The record of the call asks
   *  this (`StepMeta.surface_refused`): it is written below, where no protocol is known. Must agree with
   *  `adaptResponse`. Omitted by a protocol whose status says it all. */
  refused?(answer: unknown, binding: B, risk: OperationRiskTier): boolean;
  /** Adapt the executor's first result into the normalized outcome (graphql
   *  fail-when-data-null envelope; rest response_capture-or-pagination). A
   *  protocol needing no response shaping returns `{ kind: 'ok', result:
   *  firstResult }`. */
  adaptResponse(a: ProtocolAdaptResponseArgs<B>): Promise<ProtocolResponseOutcome>;
}

const REST_PROTOCOL_EXECUTOR: ProtocolExecutor<RestExecutionBinding> = {
  family: 'http',
  producesDispatch: () => true,
  buildDispatchInput: (binding, args, connectionName, operation) =>
    buildApiDispatchInput(binding, args, connectionName, operation),
  beforeDispatch: (input, a) => {
    const operation = a.manifest.operations?.[a.operationKey];
    // Seed a bounded FIRST page from the AUTHORED read contract even when a
    // connection/profile escalates the effective tier. The follower still gates
    // on `a.riskTier === 'read'`, so an escalation gets one bounded dispatch and
    // never an automatic replay. A genuinely authored write/admin/destructive op
    // is never page-sized.
    if (operation?.risk_tier === 'read') {
      const pagination = operation.pagination;
      applyOperationPaginationPageSize(pagination, input);
      // offset is stateful — seed the FIRST page's page/offset param to `start`.
      applyOperationPaginationFirstOffset(pagination, input);
      preferStructuredBodyOverEmptyRaw(input);
    }
  },
  adaptResponse: async (a) => {
    const { binding } = a;
    // SMB-finance slice 3 — response_capture (storage-gdrive `file.download`):
    // the adapter returned `{ status, headers, bytes_b64, mime_type, filename }`.
    // Ingest the bytes into the CAS (`data.file.received`, origin
    // `connection_download`) and return `{ file_ref, ... }` with the bytes
    // STRIPPED — the base64 transited adapter→gateway in memory only and never
    // lands in an op-step value or the audit (D-172 content isolation, mirrors
    // the CLI output_capture path). Non-collection — pagination is skipped. The
    // `source_id` keys off the target identity args the foreach binds (stable
    // across a resume, collision-free across foreach items) when present, else
    // the filename.
    if (binding.response_capture) {
      if (!a.ctx.ingestFileDownload) {
        return {
          kind: 'fail',
          failure_mode: 'no_file_ingestor',
          message:
            `D-165 gateway: operation '${a.resolution.operation_id}' declares response_capture `
            + `but no file-download ingestor is wired (no_file_ingestor).`,
        };
      }
      const r = asRecord(a.firstResult);
      const bytes_b64 = typeof r.bytes_b64 === 'string' ? r.bytes_b64 : '';
      const filename =
        typeof r.filename === 'string' && r.filename.length > 0 ? r.filename : 'download';
      const mime_type =
        typeof r.mime_type === 'string' && r.mime_type.length > 0
          ? r.mime_type
          : 'application/octet-stream';
      const idArg = captureSourceIdArg(binding, a.args);
      const source_id =
        `${a.stepMeta?.run_id ?? 'dl'}:${a.resolution.operation_id}:${idArg ?? filename}`;
      const { record_id } = await a.ctx.ingestFileDownload({
        bytes_b64, filename, mime_type, source_id,
        // The PACK declares it, on the binding — never a recipe arg.
        ...(binding.response_capture.ai_enrichment === 'opt_out'
          ? { ai_enrichment: 'opt_out' as const } : {}),
      });
      return {
        kind: 'ok',
        result: { file_ref: record_id, filename, mime_type, status: r.status },
      };
    }

    // Connection-agnostic pagination — when the surface declares a cursor dialect
    // and the first page carries a cursor, walk every page + merge the records
    // under `result_path` (bounded by PAGINATION_MAX_*). A non-paginated / single
    // page returns `firstResult` untouched (`pages_fetched` undefined → omitted
    // from the audit). READ-ONLY: the effective risk tier gates the follower so a
    // write / admin / destructive op is never auto-re-dispatched (Invariant 1).
    const paged = await followPagination({
      ctx: a.ctx,
      slug: a.slug,
      output: a.output,
      stepOptions: a.stepOptions,
      surfaceMeta: a.surfaceMeta,
      manifest: a.manifest,
      operationKey: a.call.operation_id,
      riskTier: a.resolution.effective_risk_tier,
      firstExecInput: a.firstExecInput,
      firstResult: a.firstResult,
      connectionName: a.connectionName,
      connectionBaseUrl: a.connectionBaseUrl,
      part: a.part,
    });
    return {
      kind: 'ok',
      result: paged.result,
      ...(paged.next !== undefined ? { next: paged.next } : {}),
      ...(paged.pages_fetched !== undefined ? { pages_fetched: paged.pages_fetched } : {}),
      ...(paged.truncated ? { truncated: true } : {}),
    };
  },
};

const GRAPHQL_PROTOCOL_EXECUTOR: ProtocolExecutor<GraphQLExecutionBinding> = {
  family: 'graphql',
  // graphql `subscription` needs a WS/SSE substrate (not built) — only
  // query/mutation POST-dispatch. A subscription binding produces no dispatch
  // and fails closed `unsupported_binding_kind` at the dispatch site (mirrors the
  // validator).
  producesDispatch: (binding) => binding.operation_type !== 'subscription',
  buildDispatchInput: (binding, args, connectionName) =>
    buildGraphqlDispatchInput(binding, args, connectionName),
  beforeDispatch: (input, a) => {
    // D-192 #8g — inject a declared graphql_relay page-size VARIABLE onto the
    // FIRST page's `body.variables` too, so page 1 matches every follow page (a
    // vendor whose query REQUIRES the size variable would otherwise fail page 1)
    // and the walk uses one consistent page size. Read-tier only. The follow
    // builder re-injects it on each subsequent page.
    if (a.riskTier !== 'read') return;
    const pagination = a.manifest.operations?.[a.operationKey]?.pagination;
    if (pagination?.style !== 'graphql_relay' || pagination.page_size === undefined) return;
    const vars = input['body.variables'];
    if (vars !== null && typeof vars === 'object' && !Array.isArray(vars)) {
      (vars as Record<string, unknown>)[pagination.page_size.variable] = pagination.page_size.value;
    }
  },
  refused: (answer, binding, risk) => graphqlFailure(answer, binding, risk) !== undefined,
  adaptResponse: async (a) => {
    // D-192 Gate E′ — GraphQL response envelope (fail-when-data-null). GraphQL
    // returns HTTP 200 even when the operation failed, so a null/absent data
    // payload is a FAILED op, not a silent empty success. Read the payload at the
    // binding's `result_data_path` (default `data`) within the response body (the
    // connection-api `result` envelope); when null/undefined, surface the
    // response `errors[]` and fail the step. On success the value passes through
    // UNCHANGED (no hoist). `getOwnByPath` walks own properties only — a
    // binding-owned `result_data_path` naming `__proto__`/`toString` reads
    // `undefined` (→ fail) instead of a truthy inherited value.
    //
    // This runs after `ctx.ingredientExecutor` returns, so the record of the call
    // is written by then. `refused` above tells it the same thing from the same
    // reader (`graphqlFailure`).
    const risk = a.resolution.effective_risk_tier;
    const errors = graphqlFailure(a.firstResult, a.binding, risk);
    if (errors !== undefined) {
      const failed = { kind: 'fail', failure_mode: 'graphql_error',
        ...(getOwnByPath(a.firstResult, ['result']) !== undefined ? { app_words: graphqlWords(errors) } : {}) } as const;
      if (isGraphqlChange(a.binding, risk) && failed.app_words !== undefined) {
        return { ...failed, error_code: 'API_REFUSED', message: appSaidNo(a.slug, failed.app_words) };
      }
      const dataPath = a.binding.result_data_path ?? 'data';
      const detail = graphqlErrorDetail(errors);
      return {
        ...failed,
        message:
          `D-165 gateway: graphql operation '${a.resolution.operation_id}' on connection `
          + `'${a.call.connection_name}' returned no data at `
          + `'${dataPath === '' ? '(root)' : dataPath}'`
          + (detail ? ` — ${detail}` : '') + '.',
      };
    }
    // D-192 #8g — the first page's data payload is present; walk Relay `pageInfo`
    // pagination when the op declares `graphql_relay` (the cursor rides a body
    // VARIABLE, so it can only walk here, not in the rest executor). A non-relay /
    // single-page graphql op returns `firstResult` untouched (`pages_fetched`
    // undefined → omitted from the audit). READ-ONLY: the follower's own effective-
    // risk-tier guard bars re-dispatching a graphql mutation.
    const paged = await followPagination({
      ctx: a.ctx,
      slug: a.slug,
      output: a.output,
      stepOptions: a.stepOptions,
      surfaceMeta: a.surfaceMeta,
      manifest: a.manifest,
      operationKey: a.call.operation_id,
      riskTier: a.resolution.effective_risk_tier,
      firstExecInput: a.firstExecInput,
      firstResult: a.firstResult,
      connectionName: a.connectionName,
      connectionBaseUrl: a.connectionBaseUrl,
      // graphql only walks its own op-local `graphql_relay` contract — the legacy
      // surface dialects are REST-shaped.
      allowLegacyDialect: false,
      part: a.part,
    });
    return {
      kind: 'ok',
      result: paged.result,
      ...(paged.next !== undefined ? { next: paged.next } : {}),
      ...(paged.pages_fetched !== undefined ? { pages_fetched: paged.pages_fetched } : {}),
      ...(paged.truncated ? { truncated: true } : {}),
    };
  },
};

const MCP_PROTOCOL_EXECUTOR: ProtocolExecutor<McpExecutionBinding> = {
  family: 'mcp',
  // Every `tools/call` is a synchronous request/response. (MCP's other
  // primitives — resources, prompts, sampling — are NOT reachable from a
  // declared op: the binding's only selector is `tool`. A resource read stays
  // on the raw `connection.mcp` path, where `resource` / `resources_list` live.)
  producesDispatch: () => true,
  buildDispatchInput: (binding, args, connectionName) =>
    buildMcpDispatchInput(binding, args, connectionName),
  refused: (answer) => getOwnByPath(answer, ['status']) === 'tool_error',
  adaptResponse: async (a) => {
    // ⛔ A tool that RAN and RAISED must not read as success. The
    // `connection.mcp` handler maps a JSON-RPC error envelope to
    // `status: 'tool_error'` and returns HTTP-200-equivalent — so, exactly like
    // a GraphQL 200 carrying `errors`, the transport's status-only classifier
    // cannot see the failure and the step would otherwise succeed with an error
    // object in `result`. Classify it here.
    //
    // The record of the call is written by now; `refused` above tells it the same.
    const status = getOwnByPath(a.firstResult, ['status']);
    if (status === 'tool_error') {
      const result = getOwnByPath(a.firstResult, ['result']);
      const detail = mcpToolErrorDetail(result);
      return {
        kind: 'fail',
        failure_mode: 'mcp_tool_error',
        app_words: mcpToolErrorDetail(result, true),
        // § 21 — REACHED AND REFUSED, which is not a network problem. This is
        // what lets `NETWORK_ERROR` go back to meaning what it says, and with it
        // `unavailable` (come back later) vs `error` (a human must look).
        error_code: 'MCP_TOOL_ERROR',
        // CallToolResult.isError proves the reader answered at the tool level.
        ...(getOwnByPath(result, ['isError']) === true && typeof getOwnByPath(result, ['code']) !== 'number'
          ? { mcp_tool_result_error: true }
          : {}),
        message:
          `D-165 gateway: mcp operation '${a.resolution.operation_id}' on connection `
          + `'${a.call.connection_name}' invoked tool '${a.binding.tool}' and the server `
          + `returned an error` + (detail ? ` — ${detail}` : '') + '.',
      };
    }
    // No pagination: MCP has no transport-level cursor contract, so a tool that
    // pages does it in its own arguments and the recipe walks it. Passing the
    // envelope through UNCHANGED matches the graphql success path.
    return { kind: 'ok', result: a.firstResult };
  },
};

/** Best-effort one-line summary of an MCP tool failure, for the step-failure
 *  message. Shape-tolerant — a server that returns something else yields no
 *  detail rather than a misleading one.
 *
 *  ⛔⛔ TWO SHAPES, AND ONLY ONE OF THEM WAS READ. A tool can fail as a JSON-RPC
 *  ERROR ENVELOPE (`{message, code}`) or — far more commonly, because it is what
 *  the MCP spec defines for a tool that ran and failed — as a SUCCESSFUL result
 *  carrying `{ isError: true, content: [{ type: 'text', text }] }`. This function
 *  understood only the first, so every tool error of the second shape produced
 *  an EMPTY detail and the caller received:
 *
 *    "…invoked tool 'X' and the server returned an error."
 *
 *  with the reason discarded. The two-server drive spent three rounds on that
 *  one sentence: behind it were a missing pack dependency, a Records exposure
 *  fence about step ORDER, and finally the participant guard that was supposed
 *  to fire — each perfectly legible AT THE DOOR, each thrown away one hop later.
 *  Diagnosing any of them required bypassing this path entirely and knocking on
 *  the peer directly.
 *
 *  🔑 A REMOTE FAILURE IS ONLY AS ACTIONABLE AS THE WORST LINK IN ITS REPORTING.
 *  D-232 § 21 classifies failures so a caller can tell "they refused you" from
 *  "they were down" — and a classifier can only ever see what survived transport.
 *  This is that link. */
const MCP_TOOL_ERROR_DETAIL_MAX = 600;

/** D-428 §5.3 — only the app's words, separate from the diagnostic with the operation and connection.
 *  The transport has removed its own keys before either cut. Count characters, not UTF-16 units. */
const answerLine = (words: string, max: number): string => {
  const line = words.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  if (line.length <= max) return line;
  const chars = Array.from(line.slice(0, 2 * max + 1));
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : line;
};

const mcpToolErrorDetail = (err: unknown, wordsOnly = false): string => {
  if (typeof err === 'string') return wordsOnly ? answerLine(err, MCP_TOOL_ERROR_DETAIL_MAX) : err;
  if (err === null || typeof err !== 'object') return '';
  const parts: string[] = [];
  // The MCP tool-failure shape first — it is the one servers actually send.
  const content = getOwnByPath(err, ['content']);
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const block of content) {
      const text = getOwnByPath(block, ['text']);
      if (typeof text === 'string' && text.length > 0) texts.push(text);
    }
    if (texts.length > 0) parts.push(texts.join(' '));
  }
  const message = getOwnByPath(err, ['message']);
  const code = getOwnByPath(err, ['code']);
  if (typeof message === 'string' && message.length > 0) parts.push(message);
  if (wordsOnly) return answerLine(parts.join(' '), MCP_TOOL_ERROR_DETAIL_MAX);
  if (typeof code === 'number') parts.push(`code ${code}`);
  // ⚠ CAP IT — this string is PEER-SUPPLIED and lands in a step-failure message
  // and an audit row. A peer's own success envelope runs ~800 characters, and a
  // hostile or merely verbose one is unbounded. Truncation marks itself so a
  // reader knows the reason was cut rather than being that short.
  const joined = parts.join(' ');
  return joined.length > MCP_TOOL_ERROR_DETAIL_MAX
    ? `${joined.slice(0, MCP_TOOL_ERROR_DETAIL_MAX)}…`
    : joined;
};

/** The dispatchable transport registry — keyed by `ApiExecutionBinding['kind']`.
 *  ONLY the kinds with a synchronous runtime appear; a lookup for a realtime
 *  subscription kind returns undefined (→ no dispatch, fail closed). */
const PROTOCOL_EXECUTORS: Partial<Record<ApiExecutionBindingKind, ProtocolExecutor>> = {
  rest: REST_PROTOCOL_EXECUTOR,
  graphql: GRAPHQL_PROTOCOL_EXECUTOR,
  // D-225 Slice 1 — MCP is a transport like its two peers. Registering it HERE
  // is what makes the declaration live: `protocolExecutorFor` is the single
  // seam both the dispatch site and the authorization discriminator
  // (`apiBindingProducesDispatch`) resolve through, so an mcp op is authorized
  // and executed off the same source as a REST one, with no second code path.
  mcp: MCP_PROTOCOL_EXECUTOR,
};

/** Look up the transport executor for a binding, or undefined when the binding is
 *  absent or its kind has no synchronous runtime (a realtime subscription kind).
 *  The lookup is the SINGLE seam tying `binding.kind` to its executor — the two
 *  dispatch consumers (`apiBindingProducesDispatch` for authorization, the
 *  dispatch site for execution) both resolve through here, so they never
 *  diverge. */
/** D-232 — is this op an `mcp` binding with no connection, i.e. a recipe on
 *  THIS server? The two halves matter separately:
 *
 *   - `kind === 'mcp'` — the only binding whose target is a TOOL NAME, and
 *     recipe-backed tools are named `<publisher>/<recipe_id>`. A rest/graphql
 *     op with no connection is a misconfiguration, not a local call, and must
 *     keep failing the way it does today.
 *   - empty `connectionName` — the routing decision itself. A connection means
 *     someone else's server; its absence means this one.
 *
 *  ⚠ `connectionName` is engine-resolved from the step's `connection` field, so
 *  a recipe CAN choose local by omitting it. That is the intended control and
 *  it is safe: the binding still owns `tool`, so omitting a connection can only
 *  redirect the call to the same recipe on this server — never to a different
 *  recipe, and never to a different peer. */
const isLocalRecipeInvocation = (
  manifest: IngredientManifest,
  operationKey: string,
  connectionName: string,
): boolean => {
  if (connectionName) return false;
  const binding = manifest.surfaces?.api?.executes?.[operationKey];
  return binding !== undefined && binding.kind === 'mcp';
};

/** The recipe id an mcp binding names, with the publisher prefix stripped
 *  (`recued-core/peer-appointment-reply` → `peer-appointment-reply`).
 *
 *  ⛔ Read from the BINDING, never from caller args — the same structural
 *  property that makes `buildMcpDispatchInput` need no anti-spoof gate. A
 *  recipe cannot name the recipe it invokes. */
const localRecipeIdFor = (
  manifest: IngredientManifest,
  operationKey: string,
): string => {
  const binding = manifest.surfaces?.api?.executes?.[operationKey];
  const tool = binding !== undefined && binding.kind === 'mcp' ? binding.tool : '';
  const slash = tool.lastIndexOf('/');
  return slash === -1 ? tool : tool.slice(slash + 1);
};

const protocolExecutorFor = (
  binding: ApiExecutionBinding | undefined,
): ProtocolExecutor | undefined =>
  binding === undefined ? undefined : PROTOCOL_EXECUTORS[binding.kind];

export type CatalogDispatchDescription =
  | { family: 'http' | 'graphql' | 'mcp'; binding: ApiExecutionBinding; input: Record<string, unknown> }
  | { family: 'cli'; binding: CliMethodBinding; input: Record<string, unknown> }
  | { family: 'kernel'; binding: RecordsExecutionBinding; input: Record<string, unknown> };

/** Pure binding construction shared by dispatch and future-execution review.
 * Resolves the same API-before-CLI precedence; never loads a secret, invokes
 * a connector, changes admission, or evaluates an authored script. The host
 * must additionally pin the live connection/account and governed children. */
const describeCatalogApiDispatch = (
  manifest: IngredientManifest, operationKey: string,
  args: Record<string, unknown>, connectionName: string,
): Extract<CatalogDispatchDescription, { family: 'http' | 'graphql' | 'mcp' }> | null => {
  const binding = manifest.surfaces?.api?.executes?.[operationKey];
  const protocol = protocolExecutorFor(binding);
  if (binding && protocol?.producesDispatch(binding)) return {
    family: protocol.family, binding,
    input: protocol.buildDispatchInput(binding, args, connectionName, manifest.operations?.[operationKey]),
  };
  return null;
};

export const describeCatalogDispatch = (
  manifest: IngredientManifest, operationKey: string,
  args: Record<string, unknown>, connectionName: string,
): CatalogDispatchDescription | null => {
  const api = describeCatalogApiDispatch(manifest, operationKey, args, connectionName);
  // Local recipe calls precede Records; Records precede transport dispatch in
  // runCatalogOperation. Preserve that order even for mixed-surface manifests.
  if (isLocalRecipeInvocation(manifest, operationKey, connectionName)) return api;
  const records = manifest.surfaces?.records?.executes?.[operationKey];
  if (isRecordsExecutionBinding(records)) return { family: 'kernel', binding: records, input: args };
  if (api) return api;
  const cli = manifest.surfaces?.connector?.executes?.[operationKey];
  if (cli?.kind === 'cli_invocation') return { family: 'cli', binding: cli, input: args };
  return null;
};

/** Mutates only the constructed wire request, using the live protocol's exact
 * first-page normalization. Preparation supplies the freshly resolved tier. */
export const normalizeCatalogDispatchInput = (
  manifest: IngredientManifest, operationKey: string, input: Record<string, unknown>, riskTier: OperationRiskTier,
): void => {
  protocolExecutorFor(manifest.surfaces?.api?.executes?.[operationKey])?.beforeDispatch?.(input,
    { manifest, operationKey, riskTier });
};

/** Pure authority routing, shared with preparation. Independent flags preserve
 * the dispatcher's existing precedence for mixed-surface manifests. */
export const describeCatalogAuthority = (manifest: IngredientManifest, operationKey: string, connectionName: string) => {
  const records = manifest.surfaces?.records?.executes?.[operationKey];
  const local = isLocalRecipeInvocation(manifest, operationKey, connectionName);
  return { local_recipe: local, local_recipe_id: local ? localRecipeIdFor(manifest, operationKey) : null,
    cli: isCliInvocationOp(manifest, operationKey), records: records !== undefined,
    records_binding: isRecordsExecutionBinding(records) ? records : undefined };
};

/** D-254 — the audit `failure_mode` for each platform-record refusal. */
const PLATFORM_RECORD_FAILURE_MODES: Readonly<Record<PlatformRecordIdError['code'], string>> = {
  PLATFORM_ID_SOURCE_MISMATCH: 'platform_record_source_mismatch',
  PLATFORM_ID_KIND_MISMATCH: 'platform_record_kind_mismatch',
  PLATFORM_ID_CONNECTION_REQUIRED: 'platform_record_connection_required',
};

/** D-410 slice 1c — what a check read returned: the record, none, or why Recued could not read it. A read that asks
 *  first, is not granted, or fails is unreadable, never empty: the check cannot vouch for what it did not read. */
type CheckRead = { readonly found: true; readonly record: unknown } | { readonly found: false } | { readonly unreadable: string };

/** D-410 slice 1c — one of the pack's own reads, made by Recued to check a call (§3.4, 10): fresh (a cached read once
 *  answered a check-then-write with an earlier run's view, `steps.ts`), through the same gate and connection as any
 *  read, so it needs the same grant, and kept apart from the run's own reads (the learner never counts it as a record
 *  the run found). */
/** D-410 slice 8 — the options of each read Recued makes itself to check a call, marked here and nowhere else, so no
 *  recipe or model can pass a read off as one. Such a read is not the AI's: what it returns never reaches the turn,
 *  only the comparison (§3.4, 10). So an AI automation's own gates, its reach (§6) and its grid with its pause, do not
 *  hold it, as they would hold a read its turn made: they hold the call being checked. */
const TERM_CHECK_READS = new WeakSet<object>();

/** D-410 part 5c, step 3b — A CASE'S BOOKING, DECIDED AT ITS CASE (`case.book`; the owner's ruling, 2026-12-08:
 *  *"Through the grid"*). Its automation's grid decided the call where its case made it: its cell, its terms, its
 *  rehearsal and its limits, and the owner's answer when it asked. The host that ran it marks the options of the one
 *  call it decided, by its op and the hash of its arguments, and nothing else marks them: the options are this
 *  module's own objects, so no recipe or model can pass a call off as one. Here the mark answers the gate's own cell
 *  for that call alone, so it is not asked twice. What only the app's op carries still stands: a refusal (a pause, the
 *  case held), and the owner's and its pack's own word for the op (their rank, their "ask every time", a review its
 *  lift needs, a tripwire), which asks once more (§3.4, 7). */
const CASE_BOOKINGS = new WeakMap<object, { readonly operation_id: string; readonly args_hash: string | undefined }>();

/** The options a case's booking call runs with, marked for that call: its op (`<publisher>/<pack>.<op>`), and its
 *  arguments as they are sent. */
export const aiAutomationCaseBookingOptions = (call: {
  readonly operation_id: string; readonly args: Record<string, unknown>;
}): StepOptions => {
  const options: StepOptions = { cache: 'fresh' };
  CASE_BOOKINGS.set(options, { operation_id: call.operation_id, args_hash: auditCanonicalArgHash(call.args, undefined) });
  return options;
};

/** Whether these options mark this very call as a case's booking its automation decided. */
const caseBookingDecided = (
  options: StepOptions | undefined, operation_id: string, args: Record<string, unknown>,
): boolean => {
  const marked = options === undefined ? undefined : CASE_BOOKINGS.get(options);
  if (marked === undefined || marked.operation_id !== operation_id) return false;
  const args_hash = auditCanonicalArgHash(args, undefined);
  return args_hash !== undefined && marked.args_hash === args_hash;
};

const readForTermCheck = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string,
  readKey: string, readArgs: Record<string, unknown>, stepMeta: StepMeta | undefined,
): Promise<CheckRead> => {
  if (manifest.operations?.[readKey]?.risk_tier !== 'read') {
    return { unreadable: `'${readKey}' is not one of its pack's reads` };
  }
  try {
    const options: StepOptions = { cache: 'fresh' };
    TERM_CHECK_READS.add(options);
    const record = await runCatalogOperationInner(
      ctx, manifest, slug, { operation: readKey, args: readArgs, connection: connectionName }, connectionName,
      undefined, options, stepMeta,
    );
    return record === undefined || record === null ? { found: false }
      : { found: true, record: bookingTermRecord(manifest.operations[readKey].operation_id, record) };
  } catch (error) {
    if (error instanceof PreflightRequiredSignal || isPreflightRequiredSignal(error)) {
      return { unreadable: `reading it asks first ('${readKey}')` };
    }
    const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
    const status = error !== null && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
    // D-410 slice 8 — a vendor's 404 reaches here as the connection adapter's `API_NOT_FOUND`: there is no such record.
    if (code === 'NOT_FOUND' || code === 'API_NOT_FOUND' || status === 404
      || (typeof code === 'string' && recipeCodeForRpcRefusal(code, status) === 'NOT_FOUND')) return { found: false };
    return { unreadable: error instanceof Error && error.message.length > 0 ? error.message : String(error) };
  }
};

/** D-410 slice 1c — the call's arguments a read is made with, by the author's map (read argument → call argument). */
const checkReadArgs = (map: Readonly<Record<string, string>>, args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(map).flatMap(([readArg, callArg]) => {
    const value = argAtPath(args, callArg);
    return value === undefined ? [] : [[readArg, value]];
  }));

/** D-410 part 5c — MAKE A BOOKING'S TIME IS FREE (§7.5). Before a booking is made or moved, the vendor's free times for
 *  the time asked are read fresh, through the pack's own read, as the record checks read theirs, and a time not among
 *  them is refused before any cell or ask, whoever calls. A move's event type is the booking's, read before the call by
 *  its Prepared elsewhere. A call that books past the free times on purpose (Acuity's `admin`) is not checked for the
 *  owner, and refused for an AI automation. A pack whose own terms replaced Recued's Make a booking is not checked. */
const refusalByFreeTime = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string, operationId: string,
  terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>, stepMeta: StepMeta | undefined,
  preparedReads: ReadonlyMap<OpTermDeclaration, unknown>, checkedStart: (at: number) => void,
): Promise<OpTermRefusal | undefined> => {
  const read = recuedBookingFreeTime(operationId);
  const declaration = (terms ?? []).find((each) => each.term === 'make_booking');
  if (read === undefined || declaration === undefined) return undefined;
  const plan = bookingFreeTimePlan({
    read, args, now: Date.now(), automation: aiAutomationOf(ctx.execution_source) !== undefined,
    ...(preparedReads.has(declaration) ? { prepared: preparedReads.get(declaration) } : {}),
  });
  if ('skip' in plan) return undefined;
  if ('refusal' in plan) return plan.refusal;
  const listed = await readForTermCheck(ctx, manifest, slug, connectionName, read.op, { ...plan.args }, stepMeta);
  checkedStart(plan.at);
  return bookingFreeTimeRefusal({ read, at: plan.at, listed });
};

/** D-410 slice 1c — the first refusal the op's terms give this call, or undefined when it contradicts no record. Each
 *  term with a Settles read reads its record, and its Prepared elsewhere read when it declares one, then Recued's own
 *  comparisons decide (`checkCallAgainstRecord`). */
const refusalAgainstRecords = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string,
  checked: readonly OpTermDeclaration[], args: Record<string, unknown>, stepMeta: StepMeta | undefined,
  prepared_reads?: Map<OpTermDeclaration, unknown>,
  caseCounterparty?: string,
  /** D-410 ruling 16 — the refusals of Recued's checks the owner turned off or put their own in place of (§3.8), each
   *  kept in `passedOver` instead of refusing. */
  off: ReadonlySet<OpTermRefusalCause> = new Set(),
  passedOver: OpTermRefusal[] = [],
): Promise<OpTermRefusal | undefined> => {
  for (const declaration of checked) {
    const read = declaration.settles!.read!;
    const prepared = declaration.prepared_elsewhere === undefined ? undefined
      : await readForTermCheck(ctx, manifest, slug, connectionName, declaration.prepared_elsewhere.op,
        checkReadArgs(declaration.prepared_elsewhere.args, args), stepMeta);
    // The roles the call does not carry come from that read: when it cannot be read, nothing can be compared.
    if (prepared !== undefined && !('record' in prepared)) {
      const refusal = checkCallAgainstRecord({ declaration, args,
        settled: { unreadable: 'unreadable' in prepared ? prepared.unreadable : 'what the call is for was not found' } });
      if (refusal !== undefined) return refusal;
      continue;
    }
    // D-410 slice 8 — kept for the ledger of payouts, which reads a payout's payee and amount from it after the call.
    if (prepared !== undefined && 'record' in prepared) prepared_reads?.set(declaration, prepared.record);
    const settled = await readForTermCheck(ctx, manifest, slug, connectionName, read.op, checkReadArgs(read.args, args), stepMeta);
    const past = checkCallAgainstRecordPast({
      declaration, args, settled,
      // D-410 slice 8 (rule 11) — in a case, a record acted on for a person must be the case's sender's.
      ...(caseCounterparty !== undefined && declaration.counterparty?.kind === 'person' ? { caseCounterparty } : {}),
      ...(prepared !== undefined && 'record' in prepared ? { prepared: prepared.record } : {}),
    }, off);
    passedOver.push(...past.passedOver.map((refusal) => withRecordsPlace(refusal, manifest)));
    if (past.refusal !== undefined) return withRecordsPlace(past.refusal, manifest);
  }
  return undefined;
};

/** D-410 ruling 16 — THE OWNER'S OWN CHECKS, for one call (§3.8): each read from its source, fresh, through the gate as
 *  Recued's own check reads are (`readForTermCheck`, on the source's pack and connection), and compared by Recued. The
 *  first that does not vouch refuses the call, before any ask (§3.4, 11). A piece of evidence a run nobody watched made
 *  or changed vouches for nothing, and one another action used is refused here, before the owner is asked; it is bound
 *  to this action only just before the action runs (`evidence`). A row that cannot be read as a check refuses. */
const refusalByOwnerChecks = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string, operation_id: string,
  checks: { readonly checks: readonly OwnerCheck[]; readonly unreadable: readonly string[] },
  terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>, stepMeta: StepMeta | undefined,
  action: string,
  ran: Array<{ check_id: string; name?: string; kind?: 'op' | 'mail_fact' | 'recipe' | 'person'; passed: boolean;
    evidence_id?: string; tested?: true }>,
  evidence: Array<{ source: string; evidence_id: string; check: OwnerCheck }>,
  /** D-410 ruling 16, part 5c — the colleague's yes the call waits for, when no check refused it: the caller holds it. */
  held: OwnerCheckPersonHold[],
  /** D-410 ruling 18 — each check that vouched, with what it read, for the AI's second confirmation. */
  vouched: Array<{ readonly check: OwnerCheck; readonly record?: unknown }> = [],
): Promise<OpTermRefusal | undefined> => {
  // D-410 ruling 16, part 3 — whether a check's test stands for its definition as it is now: only then does it vouch.
  const tested = (check: OwnerCheck): boolean => {
    try { return ctx.ownerCheckTested?.(slug, operation_id, check.check_id, ownerCheckDefinitionHash(check)) === true; } catch { return false; }
  };
  const from = (terms ?? []).map((declaration) => declaration.settles?.from).find((source) => source !== undefined);
  const recordValue = from !== undefined && 'arg' in from ? argAtPath(args, from.arg) : undefined;
  const record_id = typeof recordValue === 'string' || typeof recordValue === 'number' ? String(recordValue) : undefined;
  const refuse = (check: OwnerCheck, verdict: Extract<OwnerCheckVerdict, { passed: false }>): OpTermRefusal =>
    ownerCheckRefusal({ check, verdict, terms, ...(record_id !== undefined ? { record_id } : {}) });
  for (const check_id of checks.unreadable) {
    ran.push({ check_id, passed: false });
    return refuse({ check_id, name: check_id, ingredient_id: slug, operation_id, terms_hash: '' },
      ownerCheckUnreadableRowVerdict(check_id));
  }
  // D-410 ruling 16, part 2 — whom the call is for, so nobody vouches for an action toward themselves.
  const counterparty = (terms ?? []).flatMap((declaration) => (declaration.counterparty?.from ?? [])
    .flatMap((from) => ('arg' in from ? [argAtPath(args, from.arg)] : [])))
    .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number').map(String);
  // D-410 ruling 21 — the owner's checks as fallback chains (`ownerCheckChains`): one that cannot be read as a chain
  // refuses, as a row that cannot be read as a check does.
  const { chains, broken } = ownerCheckChains(checks.checks);
  for (const check_id of broken) {
    ran.push({ check_id, passed: false });
    return refuse({ check_id, name: check_id, ingredient_id: slug, operation_id, terms_hash: '' },
      ownerCheckUnreadableRowVerdict(check_id));
  }
  /** One check that reads, read and compared: its verdict, kept in `ran`, and on a pass its evidence and record. */
  const judge = async (
    check: OwnerCheck, source: Exclude<NonNullable<OwnerCheck['source']>, { kind: 'person' }>,
  ): Promise<OwnerCheckVerdict> => {
    // D-410 ruling 16, part 2 — evidence that is not a pack's read (a mail fact) is read by the host, each piece with
    // why it cannot vouch if it cannot. The newest piece that matches the call, can vouch and no other action used,
    // vouches; when none does, the first reason met is the refusal.
    if (source.kind !== 'op') {
      const key = ownerCheckSourceKey(source, '');
      let read: OwnerCheckSourceRead;
      try {
        read = ctx.readOwnerCheckSource === undefined
          ? { unreadable: source.kind === 'mail_fact' ? 'this server reads no mail facts' : 'this server runs no recipe for a check' }
          : await ctx.readOwnerCheckSource({ source, args, counterparty, compares: ownerCheckCompares(check) });
      } catch (error) {
        read = { unreadable: error instanceof Error && error.message.length > 0 ? error.message : String(error) };
      }
      let verdict: OwnerCheckVerdict | undefined;
      let first: Extract<OwnerCheckVerdict, { passed: false }> | undefined;
      let vouchedRecord: unknown;
      if ('unreadable' in read) verdict = ownerCheckVerdict({ check, args, read, now: Date.now() });
      else {
        for (const piece of read.pieces) {
          if (piece.cannot !== undefined) { first ??= ownerCheckCannotVerdict(check, piece.cannot); continue; }
          const matched = ownerCheckVerdict({ check, args, read: { found: true, record: piece.record }, now: Date.now(),
            ...(piece.evidence_id !== undefined ? { evidence_id: piece.evidence_id } : {}) });
          if (!matched.passed) { first ??= matched; continue; }
          // D-410 ruling 16, part 5 — a piece names itself (a mail fact), or the check's path into its record does (a
          // recipe's output). A check that may vouch at every read names none, and is bound to nothing.
          const evidenceId = piece.evidence_id ?? matched.evidence_id;
          if (evidenceId === undefined) { verdict = matched; vouchedRecord = piece.record; break; }
          if (ctx.ownerCheckEvidence === undefined) { first ??= ownerCheckNoLedgerVerdict(check); continue; }
          let used = true;
          try { used = ctx.ownerCheckEvidence.usedByAnother({ source: key, evidence_id: evidenceId, action }); } catch { used = true; }
          if (used) { first ??= ownerCheckUsedVerdict(check); continue; }
          verdict = matched;
          vouchedRecord = piece.record;
          evidence.push({ source: key, evidence_id: evidenceId, check });
          break;
        }
        verdict ??= first ?? ownerCheckVerdict({ check, args, read: { found: false }, now: Date.now() });
      }
      ran.push({ check_id: check.check_id, name: check.name, ...(check.source !== undefined ? { kind: check.source.kind } : {}),
      passed: verdict.passed,
        ...(verdict.passed && verdict.evidence_id !== undefined ? { evidence_id: verdict.evidence_id } : {}),
        ...(verdict.passed && tested(check) ? { tested: true as const } : {}) });
      if (verdict.passed) {
        const shown = ownerCheckRecordOf(check, vouchedRecord);
        vouched.push({ check, ...(shown !== undefined ? { record: shown } : {}) });
      }
      return verdict;
    }
    const sourceManifest = source.ingredient_id === slug ? manifest : ctx.manifestGetter?.(source.ingredient_id) ?? null;
    const connection = source.connection ?? (source.ingredient_id === slug ? connectionName : '');
    const read: OwnerCheckRead = sourceManifest === null
      ? { unreadable: `its source, ${source.ingredient_id}, is not installed` }
      : await readForTermCheck(ctx, sourceManifest, source.ingredient_id, connection, source.operation,
        checkReadArgs(source.args, args), stepMeta);
    let verdict: OwnerCheckVerdict = ownerCheckVerdict({ check, args, read, now: Date.now() });
    if (verdict.passed && verdict.evidence_id !== undefined) {
      const key = ownerCheckSourceKey(source, connection);
      // Nothing Recued made vouches: a record a run nobody watched made or changed, as the record ledger keys it.
      const ref = sourceManifest === null ? undefined
        : readLedgerRefOf({ manifest: sourceManifest, readOp: source.operation, id: verdict.evidence_id,
          ...(connection.length > 0 ? { connection } : {}) });
      let madeByRun = false;
      try { madeByRun = ref !== undefined && ctx.recordFromUnwatchedRun?.(ref) === true; } catch { madeByRun = true; }
      if (madeByRun) verdict = ownerCheckMadeByRunVerdict(check);
      else if (ctx.ownerCheckEvidence === undefined) verdict = ownerCheckNoLedgerVerdict(check);
      else {
        let used = true;
        try { used = ctx.ownerCheckEvidence.usedByAnother({ source: key, evidence_id: verdict.evidence_id, action }); } catch { used = true; }
        if (used) verdict = ownerCheckUsedVerdict(check);
        else evidence.push({ source: key, evidence_id: verdict.evidence_id, check });
      }
    }
    ran.push({ check_id: check.check_id, name: check.name, ...(check.source !== undefined ? { kind: check.source.kind } : {}),
      passed: verdict.passed,
      ...(verdict.passed && verdict.evidence_id !== undefined ? { evidence_id: verdict.evidence_id } : {}),
      ...(verdict.passed && tested(check) ? { tested: true as const } : {}) });
    if (verdict.passed) {
      const shown = 'record' in read ? ownerCheckRecordOf(check, read.record) : undefined;
      vouched.push({ check, ...(shown !== undefined ? { record: shown } : {}) });
    }
    return verdict;
  };
  // D-410 ruling 16, part 5c — a colleague's yes is asked for last: a call another check refuses is never put to them.
  const persons: OwnerCheck[] = [];
  for (const chain of chains) {
    let fell: { readonly check: OwnerCheck; readonly verdict: Extract<OwnerCheckVerdict, { passed: false }> } | undefined;
    let settled = false;
    for (const check of chain) {
      const source = check.source;
      // Recued's checks turned off, with nothing in their place: nothing to read.
      if (source === undefined) { settled = true; break; }
      if (source.kind === 'person') { persons.push(check); settled = true; break; }
      const verdict = await judge(check, source);
      if (verdict.passed) { settled = true; break; }
      // D-410 ruling 21 — only nothing found, or nothing read, falls through to the chain's next check; evidence that
      // is there and does not vouch ends the chain, before any weaker evidence is tried.
      if (!ownerCheckFallsThrough(verdict)) return refuse(check, verdict);
      fell ??= { check, verdict };
    }
    // Nothing in the chain vouched: refused for its first check's reason.
    if (!settled && fell !== undefined) return refuse(fell.check, fell.verdict);
  }
  // D-410 ruling 16, part 5c — A COLLEAGUE'S YES (§3.8): the host keeps their answers, by the action they are for. A
  // yes vouches for this action, once; a no refuses it, as no answer in time does; none yet holds the call, which waits
  // for it as for a peer's answer. ⛔ Only in a run: a call outside one has no step to come back to, so it is refused.
  for (const check of persons) {
    const source = check.source;
    if (source?.kind !== 'person') continue;
    const hours = source.within_hours ?? OWNER_CHECK_PERSON_HOURS;
    let verdict: OwnerCheckVerdict;
    // D-410 ruling 22 — a run, or a call outside one that keeps a hold's id (the owner's own chat call), can wait.
    if (ctx.ownerCheckPersons === undefined || (ctx.run_id === undefined && ctx.ownerCheckHoldId === undefined)) {
      verdict = ownerCheckPersonCannotAskVerdict(check);
    }
    else {
      let answer: OwnerCheckPersonAnswer | undefined;
      let unreadable: string | undefined;
      try {
        answer = ctx.ownerCheckPersons.answer({ ingredient_id: slug, operation_id, connection_name: connectionName,
          check_id: check.check_id, action });
      } catch (error) {
        unreadable = error instanceof Error && error.message.length > 0 ? error.message : String(error);
      }
      if (answer === undefined) {
        verdict = ownerCheckVerdict({ check, args, read: { unreadable: unreadable ?? 'its answers could not be read' }, now: Date.now() });
      } else if (answer.state === 'none' || answer.state === 'pending') {
        held.push({ ingredient_id: slug, operation_id, connection_name: connectionName, check_id: check.check_id,
          name: check.name, from: [...source.from], within_hours: hours, action, counterparty: [...counterparty],
          // Part 5c-2 — the action in words for the colleague's email: only what its terms name.
          details: ownerCheckPersonActionRows({ terms, args, pack: manifest.name, operation: operation_id,
            connection: connectionName }) });
        return undefined;
      } else if (answer.state === 'no') verdict = ownerCheckPersonDeclinedVerdict(check);
      else if (answer.state === 'expired') verdict = ownerCheckPersonExpiredVerdict(check, hours);
      // Part 5c-3 — the owner stopped waiting: refused, never answered in the colleague's place.
      else if (answer.state === 'withdrawn') verdict = ownerCheckPersonWithdrawnVerdict(check);
      // The host records only an answer from one of the people named, never one the action is for; the gate keeps its
      // own word on both, as it does for a mail fact.
      else if (!isOneOfAddresses(answer.by, source.from)) {
        verdict = ownerCheckCannotVerdict(check, 'it was answered by someone it does not name');
      } else if (counterparty.some((party) => isOneOfAddresses(party, [answer.by]))) {
        verdict = ownerCheckCannotVerdict(check, 'the one who answered is the one this action is for');
      } else if (ctx.ownerCheckEvidence === undefined) verdict = ownerCheckNoLedgerVerdict(check);
      else {
        const key = ownerCheckSourceKey(source, connectionName);
        let used = true;
        try { used = ctx.ownerCheckEvidence.usedByAnother({ source: key, evidence_id: answer.ask_id, action }); } catch { used = true; }
        if (used) verdict = ownerCheckUsedVerdict(check);
        else {
          verdict = { passed: true, evidence_id: answer.ask_id };
          evidence.push({ source: key, evidence_id: answer.ask_id, check });
        }
      }
    }
    ran.push({ check_id: check.check_id, name: check.name, ...(check.source !== undefined ? { kind: check.source.kind } : {}),
      passed: verdict.passed,
      ...(verdict.passed && verdict.evidence_id !== undefined ? { evidence_id: verdict.evidence_id } : {}),
      ...(verdict.passed && tested(check) ? { tested: true as const } : {}) });
    if (!verdict.passed) return refuse(check, verdict);
    vouched.push({ check });
  }
  return undefined;
};

/** D-410 slice 8 — where the ledger of payouts says a refusal's record was read, when its pack declares no read-back. */
const PAYOUT_LEDGER_READ = 'recued.payouts';

/** D-410 slice 8 — does the vendor now show an earlier payout paid nothing (§3.4, 12)? Read again fresh through its
 *  pack's read-back; one that cannot be read again is taken as still paying. */
const paidNothingSince = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string,
  readBack: OpReadBack | undefined, entry: PayoutLedgerEntry, stepMeta: StepMeta | undefined,
): Promise<boolean> => {
  if (readBack === undefined || entry.read_back_args === undefined || entry.read_back_op !== readBack.op) return false;
  const again = await readForTermCheck(ctx, manifest, slug, connectionName, readBack.op, { ...entry.read_back_args }, stepMeta);
  return 'record' in again && payoutReadBackOf(readBack, again.record).failed;
};

/** D-410 slice 8 — ONE PAYOUT PER RECORD (§3.6; §3.4, 10-12). A Pay out naming a record its vendor cannot show (no
 *  Settles read: Stripe's `transfer_group`, Adyen's `reference`) is checked against Recued's own ledger of payouts:
 *  refused when Recued paid that record to that payee already. Each earlier payout is read again at the vendor first,
 *  so one that failed, was returned or was reversed since leaves the record open, and the same call then goes through.
 *  A ledger that cannot be read vouches for nothing: refused as unreadable. */
const refusalAgainstPayouts = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string,
  terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>, stepMeta: StepMeta | undefined,
): Promise<OpTermRefusal | undefined> => {
  const ledger = ctx.payoutLedger;
  if (ledger === undefined) return undefined;
  for (const declaration of terms ?? []) {
    if (declaration.term !== 'pay_out' || declaration.settles === undefined || declaration.settles.read !== undefined) continue;
    const facts = payoutFactsOf(declaration, args);
    if (facts?.settles === undefined) continue;
    const { kind, id } = facts.settles;
    const read_op = declaration.read_back?.op ?? PAYOUT_LEDGER_READ;
    const payee_key = payeeKeyOf(facts.payee);
    let earlier: readonly PayoutLedgerEntry[];
    try {
      earlier = ledger.forRecord({ catalog_slug: slug, connection: connectionName, settles_kind: kind, settles_id: id,
        ...(payee_key !== undefined ? { payee_key } : {}) });
    } catch (error) {
      return { cause: 'record_unreadable', term: 'pay_out', record: { kind, id, read_op },
        words: `Recued could not read its own payouts to check this ${kind}: ${error instanceof Error ? error.message : String(error)}.`,
        fix: 'Try again once Recued\'s storage answers.' };
    }
    for (const entry of earlier.filter(payoutStillPays)) {
      if (await paidNothingSince(ctx, manifest, slug, connectionName, declaration.read_back, entry, stepMeta)) {
        try { ledger.markFailed(entry.payout_id); } catch { /* read again next time */ }
        continue;
      }
      return { cause: 'already_done', term: 'pay_out', record: { kind, id, read_op },
        words: `Recued has paid this ${kind} to this payee already.`,
        fix: `If that payout failed or was returned, it is read again at the vendor each time this is tried. To pay more, name a new ${kind} for the difference.` };
    }
  }
  return undefined;
};

/** D-410 slice 8 — each Pay out and Refund that went through, read back from the vendor and kept in Recued's own
 *  ledger (§3.6): what it paid, compared with what Recued checked (the call's arguments, and the Prepared elsewhere
 *  read the record checks made). Never throws: the money has moved. The first one's outcome goes on the audit row. */
const keepPayouts = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string,
  terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>, returned: unknown,
  prepared_reads: ReadonlyMap<OpTermDeclaration, unknown>, stepMeta: StepMeta | undefined, operation_id: string,
  approvedByOwner = false,
): Promise<GatewayCallAudit['payout']> => {
  const ledger = ctx.payoutLedger;
  if (ledger === undefined) return undefined;
  let outcome: GatewayCallAudit['payout'];
  for (const declaration of payoutTermsOf(terms)) {
    try {
      const facts = payoutFactsOf(declaration, args, prepared_reads.get(declaration));
      if (facts === undefined) continue;
      const readBack = declaration.read_back;
      const readArgs = readBack === undefined ? undefined : payoutReadBackArgs(readBack, args, returned);
      const read = readBack === undefined || readArgs === undefined ? undefined
        : await readForTermCheck(ctx, manifest, slug, connectionName, readBack.op, { ...readArgs }, stepMeta);
      const paid = readBack !== undefined && read !== undefined && 'record' in read ? payoutReadBackOf(readBack, read.record) : undefined;
      const differs = paid === undefined ? [] : payoutDifferences(facts, paid);
      const status = paid === undefined ? 'unread' : paid.failed ? 'failed' : differs.length > 0 ? 'differs' : 'paid';
      // What the vendor paid is what the ledger counts, when it says: a refund that names no amount refunds what is left.
      const amount = paid?.amount_minor ?? facts.amount_minor;
      const currency = paid?.currency ?? facts.currency;
      const payee_key = payeeKeyOf(facts.payee);
      const payee_label = payeeLabelOf(facts.payee);
      const turn = (ctx.execution_source as { ai_automation?: { automation_id?: unknown; case_id?: unknown } } | undefined)?.ai_automation;
      const text = (value: unknown): string | undefined => (typeof value === 'string' && value.length > 0 ? value : undefined);
      const automation_id = text(turn?.automation_id), case_id = text(turn?.case_id);
      ledger.record({
        operation_id, catalog_slug: slug, connection: connectionName, term: facts.term,
        ...(payee_key !== undefined ? { payee_key } : {}),
        ...(payee_label !== undefined ? { payee_label } : {}),
        ...(amount !== undefined ? { amount_minor: amount.toString() } : {}),
        ...(currency !== undefined ? { currency } : {}),
        ...(facts.settles !== undefined ? { settles_kind: facts.settles.kind, settles_id: facts.settles.id } : {}),
        status,
        ...(differs.length > 0 ? { differs } : {}),
        ...(readBack !== undefined && readArgs !== undefined ? { read_back_op: readBack.op, read_back_args: readArgs } : {}),
        ...(ctx.run_id !== undefined ? { run_id: ctx.run_id } : {}),
        ...(automation_id !== undefined ? { automation_id } : {}),
        ...(case_id !== undefined ? { case_id } : {}),
        actor: String(ctx.actor ?? ctx.execution_source?.actor ?? 'unknown'),
        channel: String(ctx.execution_source?.channel ?? 'unknown'),
        // D-410 slice 9 — an ask the owner answered: what the first lift knows a payee by (§3.6).
        ...(approvedByOwner ? { approved_by_owner: true } : {}),
      });
      outcome ??= { status, ...(differs.length > 0 ? { differs } : {}) };
    } catch { /* the ledger never fails a call that went out */ }
  }
  return outcome;
};

/** D-410 slice 9 — a payee's payment settings changed through Recued (§3.6: "payment details changed since the last
 *  approved payout"): each Change payment settings term of a call that went through, for whom its Counterparty names,
 *  and whether the owner approved it. Recued keeps that it happened, never the details. Never throws. */
const keepPayeeChanges = (
  ctx: ExecutionContext, slug: string, connectionName: string, terms: readonly OpTermDeclaration[] | undefined,
  args: Record<string, unknown>, prepared_reads: ReadonlyMap<OpTermDeclaration, unknown>, operation_id: string,
  byOwner: boolean,
): void => {
  const changed = ctx.payoutLedger?.payeeChanged;
  if (changed === undefined) return;
  for (const declaration of terms ?? []) {
    if (declaration.term !== 'change_payment_settings') continue;
    try {
      const payee_key = payeeKeyOf(counterpartyOf(declaration, args, prepared_reads.get(declaration)));
      if (payee_key === undefined) continue;
      changed.call(ctx.payoutLedger, {
        catalog_slug: slug, connection: connectionName, payee_key, operation_id, by_owner: byOwner,
        ...(ctx.run_id !== undefined ? { run_id: ctx.run_id } : {}),
      });
    } catch { /* the ledger never fails a call that went through */ }
  }
};

/** D-410 ruling 18 — THE AI'S SECOND CONFIRMATION (§3.8), for a call the owner's lift would open: each check that
 *  vouched and that the owner asked it to confirm, in the order they ran. The first no, or the first with no answer at
 *  all (no AI here, none reached, the owner's choice of 2026-12-05: "Ask you"), in words for the owner's ask; undefined
 *  when every one confirmed, or none was asked to. Its yes adds nothing. */
const aiConfirmationWithheld = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, operation_id: string, operationKey: string,
  args: Record<string, unknown>, vouched: ReadonlyArray<{ readonly check: OwnerCheck; readonly record?: unknown }>,
  /** D-410 ruling 22, step 3a — told the name of each check the AI confirmed, so its yes is kept with the lift. */
  confirmed: string[] = [],
): Promise<string | undefined> => {
  const asked = vouched.filter((entry) => entry.check.ai_confirm !== undefined);
  if (asked.length === 0) return undefined;
  const spec = manifest.operations?.[operationKey] as { description?: unknown } | undefined;
  const description = typeof spec?.description === 'string' ? spec.description : undefined;
  // The email the run started from, by its trigger's event: its sender wrote it.
  const payload = (ctx.stores?.context as { event?: { payload?: { slug?: unknown; record_id?: unknown } } } | undefined)
    ?.event?.payload;
  const email = typeof payload?.slug === 'string' && payload.slug !== '' && typeof payload.record_id === 'string'
    && payload.record_id !== '' ? { slug: payload.slug, record_id: payload.record_id } : undefined;
  for (const { check, record } of asked) {
    let answer: OwnerCheckAiConfirmation;
    if (ctx.ownerCheckAiConfirm === undefined) answer = { confirmed: false, because: 'this server has no AI to confirm it' };
    else {
      try {
        answer = await ctx.ownerCheckAiConfirm({
          check: { check_id: check.check_id, name: check.name,
            ...(check.ai_confirm?.watch_for !== undefined ? { watch_for: check.ai_confirm.watch_for } : {}) },
          action: { ingredient_id: slug, operation_id, ...(description !== undefined ? { description } : {}), args },
          ...(record !== undefined ? { record } : {}),
          ...(email !== undefined ? { email } : {}),
        });
      } catch {
        answer = { confirmed: false, because: 'the AI could not be reached' };
      }
    }
    if (answer?.confirmed !== true) {
      const because = typeof (answer as { because?: unknown } | undefined)?.because === 'string'
        ? (answer as { because: string }).because : 'it did not confirm the call';
      return `Recued's AI did not confirm "${check.name}": ${because}.`;
    }
    confirmed.push(check.name);
  }
  return undefined;
};

/** D-410 slice 9 — THE OWNER'S LIFT, for one call (§3.4, 9; §3.6; ruling 11). A Pay out or Refund the owner lifted
 *  stops asking every time for a call the lift opens: known (a payee they approved a payout to before, unchanged since,
 *  for a record no run nobody watched made or changed, within the most they approved over a day and over 30 days), or,
 *  on the second lift, vouched for by its record, read fresh from the vendor just before. Read after the refusals, for a
 *  call still asking for its term alone. Undefined when the op has no lift to read for this call. */
const ownerLiftFor = (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, connectionName: string, operation_id: string,
  lift: OwnerOpLift | undefined, resolution: CatalogOperationResolution,
  terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>,
  prepared_reads: ReadonlyMap<OpTermDeclaration, unknown>, checked: readonly OpTermDeclaration[],
  /** D-410 ruling 16 — the call runs on the owner's word: one of Recued's checks was passed over with no tested check
   *  of the owner's in its place, or a check of the owner's own not yet tested let it through (§3.8); whether every
   *  Recued check the op makes was replaced by a tested check of the owner's that vouched (part 3), so Recued's own
   *  proof is not needed; and whether its record no longer vouches for its payee, since the payee check was passed
   *  over. */
  ownerChecks: { readonly onOwnerWord: boolean; readonly recuedCovered: boolean; readonly payeeUnchecked: boolean }
    = { onOwnerWord: false, recuedCovered: false, payeeUnchecked: false },
): GatewayLiftAudit | undefined => {
  if (lift === undefined || resolution.verdict === 'deny') return undefined;
  const reason = resolution.authorization_provenance.lift_reason;
  if (reason !== 'term_pay_out' && reason !== 'term_refund') return undefined;
  const found = opLiftChecksOf(terms);
  if ('unavailable' in found) return { opened: false, because: found.unavailable.words };
  // D-410 slice 9, part 2 — proven while its proof stands (`opProven`, the host's proofs): a lift chosen on evidence
  // holds only then, and an action runs on evidence only then.
  const terms_hash = opLiftTermsHash(terms);
  let proven = false;
  try { proven = ctx.opProven?.(slug, operation_id, terms_hash) === true; } catch { proven = false; }
  // D-410 ruling 16, part 3 — or every Recued check it makes stands in tested checks of the owner's that vouched.
  if (ownerChecks.recuedCovered) proven = true;
  // D-410 ruling 16 — a call that ran past a check, or on one of the owner's own not yet tested, is on the owner's word.
  if (ownerChecks.onOwnerWord) proven = false;
  const holds = ownerLiftHolds(lift, { terms_hash, proven });
  if (!holds.holds) return { opened: false, because: holds.because };
  const automation = aiAutomationOf(ctx.execution_source);
  const now = Date.now();
  let opened: { readonly as: OpLiftLevel; readonly because: string } | undefined;
  for (const declaration of payoutTermsOf(terms)) {
    const facts = payoutFactsOf(declaration, args, prepared_reads.get(declaration));
    const payee_key = payeeKeyOf(facts?.payee);
    // A record it reads must be one no run nobody watched made or changed. The host's ledger says; without it, or
    // when it cannot say, the record clears nothing.
    let fromUnwatched = false;
    if (declaration.settles?.read !== undefined) {
      const ref = facts?.settles === undefined ? undefined
        : settlesLedgerRefOf({ manifest, declaration, id: facts.settles.id, connection: connectionName });
      try { fromUnwatched = ref === undefined || ctx.recordFromUnwatchedRun?.(ref) !== false; } catch { fromUnwatched = true; }
    }
    let ledgerFacts: PayoutLiftFacts | undefined;
    if (payee_key !== undefined && facts?.currency !== undefined && ctx.payoutLedger?.liftFacts !== undefined) {
      try {
        ledgerFacts = ctx.payoutLedger.liftFacts({
          term: declaration.term as PayoutLedgerTerm, catalog_slug: slug, connection: connectionName, payee_key,
          currency: facts.currency, ...(automation !== undefined ? { automation_id: automation.automation_id } : {}), now,
        });
      } catch { ledgerFacts = undefined; }
    }
    const decision = decidePayoutLift(lift.level, {
      term: declaration.term as PayoutLedgerTerm,
      record: declaration.settles?.record ?? found.checks.record,
      // A record whose payee check was passed over vouches for no payee (§3.8).
      record_checked: checked.includes(declaration) && !ownerChecks.payeeUnchecked,
      record_from_unwatched_run: fromUnwatched,
      ...(payee_key !== undefined ? { payee_key } : {}),
      ...(facts?.amount_minor !== undefined ? { amount_minor: facts.amount_minor } : {}),
      ...(facts?.currency !== undefined ? { currency: facts.currency } : {}),
      ...(ledgerFacts !== undefined ? { facts: ledgerFacts } : {}),
    });
    if (!decision.opens) return { opened: false, because: decision.because };
    // An op paying two ways opens as the weaker of the two: vouched for, when either was.
    if (opened === undefined || decision.as === 'vouched') opened = { as: decision.as, because: decision.because };
  }
  return opened === undefined ? undefined : { opened: true, as: opened.as, on: holds.on, because: opened.because };
};

/** D-410 slice 8, part 3 — the sums a Pay out or Refund inside an AI automation shows on its ask (§3.6; §17.2: "the
 *  ranks, term, cell and sums on an ask ... go in rows the host writes, and in its text"): what was paid to its payee,
 *  by its automation and in its case, over the last 24 hours and the last 30 days, as grid pieces, which the ask's
 *  rows show (`aiAutomationAskRows`). Never decides anything, and never blocks a call: sums that cannot be read are
 *  not shown. */
const payoutSumsPiecesFor = (
  ctx: ExecutionContext, terms: readonly OpTermDeclaration[] | undefined, args: Record<string, unknown>,
  prepared_reads: ReadonlyMap<OpTermDeclaration, unknown>,
  automation: { readonly automation_id?: string; readonly case_id?: string } | undefined,
): string[] => {
  const ledger = ctx.payoutLedger;
  const declaration = payoutTermsOf(terms)[0];
  if (ledger?.sums === undefined || automation === undefined || declaration === undefined) return [];
  try {
    const facts = payoutFactsOf(declaration, args, prepared_reads.get(declaration));
    if (facts === undefined) return [];
    const now = Date.now();
    const payee_key = payeeKeyOf(facts.payee);
    return payoutSumsPieces(facts.term, {
      ...(payee_key !== undefined ? { payee: ledger.sums({ term: facts.term, payee_key }, now) } : {}),
      ...(automation.automation_id !== undefined ? { automation: ledger.sums({ term: facts.term, automation_id: automation.automation_id }, now) } : {}),
      ...(automation.case_id !== undefined ? { case: ledger.sums({ term: facts.term, case_id: automation.case_id }, now) } : {}),
    });
  } catch {
    return [];
  }
};

/** D-410 slice 8 — the case a call that acts on a record for a person is held to, and its sender (§3.4, 11: someone
 *  else's order is refused before any ask): inside an AI automation's case, the host's (`aiAutomationCaseSender`), and
 *  only once the sender's mail passed its sender check (§2). Slice 11 — and in a run that is no case's turn, the case
 *  whose record started it (ruling 17; `aiAutomationRunCase`), on the same terms: a rule the owner set on a new task runs
 *  for the stranger whose message made the task, so it is held as the case's own call is. Undefined outside a case, for
 *  a case whose sender did not pass, when no checked term's counterparty is a person (a business account is no case's
 *  sender), or when the host cannot say: such a call is checked as before, and asks. */
const caseHeldTo = async (
  ctx: ExecutionContext, checked: readonly OpTermDeclaration[],
): Promise<{ readonly case_id: string; readonly sender: string } | undefined> => {
  if (!checked.some((declaration) => declaration.counterparty?.kind === 'person')) return undefined;
  const named = (sender: unknown): sender is string => typeof sender === 'string' && sender.trim() !== '';
  const turn = aiAutomationOf(ctx.execution_source) as { readonly case_id?: unknown; readonly sender_passed?: unknown } | undefined;
  try {
    if (turn !== undefined) {
      if (typeof turn.case_id !== 'string' || turn.sender_passed !== true) return undefined;
      const sender = await ctx.aiAutomationCaseSender?.(turn.case_id);
      return named(sender) ? { case_id: turn.case_id, sender } : undefined;
    }
    if (typeof ctx.run_id !== 'string' || ctx.run_id === '') return undefined;
    const started = await ctx.aiAutomationRunCase?.(ctx.run_id);
    return started !== undefined && named(started.sender) ? { case_id: started.case_id, sender: started.sender } : undefined;
  } catch {
    return undefined;
  }
};

/** D-410 slice 1c — where the refused record is in Data, when the read that returned it is one of Recued's own
 *  Records: the refusal's way back links there (§17.1). A vendor's record is fixed in the vendor's app. */
const withRecordsPlace = (refusal: OpTermRefusal, manifest: IngredientManifest): OpTermRefusal => {
  const binding = manifest.surfaces?.records?.executes?.[refusal.record.read_op];
  if (!isRecordsExecutionBinding(binding)) return refusal;
  return {
    ...refusal,
    record: {
      ...refusal.record,
      in_records: { publisher: binding.owner.publisher, pack_slug: binding.owner.pack_slug, entity: binding.entity },
    },
  };
};

/** Route a catalog-form ingredient call through the D-165 P0 gateway.
 *  Returns the executed call's result on `admit`; throws on `deny` (step
 *  fails) or `ask` (`PreflightRequiredSignal` → engine pause).
 *
 *  `connectionName` is the engine-resolved step-level `connection` (a
 *  `{{ref}}` resolved against the stores — see `runIngredient`), NOT a raw
 *  `input` field. It drives the profile lookup + audit AND is folded back
 *  into the dispatched input so the downstream connection adapter binds
 *  the same record. */
export const runCatalogOperation = async (
  ctx: ExecutionContext, manifest: IngredientManifest, slug: string, input: Record<string, unknown>,
  connectionName: string, output: Record<string, string> | undefined,
  stepOptions: StepOptions | undefined, stepMeta: StepMeta | undefined,
): Promise<unknown> => {
  const hooks = ctx.reviewedExecution;
  // D-348 slice 6 — the call as the gate admitted it, for the rule's host to keep what a read found.
  const admitted: AdmittedRead = {};
  const run = (options: StepOptions | undefined): Promise<unknown> => (!hooks
    ? runCatalogOperationInner(ctx, manifest, slug, input, connectionName, output, options, stepMeta, admitted)
    : hooks.invoke({ slug, input, output, catalog: true, connection_name: connectionName, stepMeta },
      // Reviewed execution never reads a cache; a step's `pages` still applies.
      () => runCatalogOperationInner(
        { ...ctx, ingredientExecutor: (delegateSlug, delegateInput, delegateOutput, delegateOptions, meta) =>
          hooks.delegate({ slug: delegateSlug, input: delegateInput, stepMeta: meta },
            () => ctx.ingredientExecutor(delegateSlug, delegateInput, delegateOutput, delegateOptions, meta)) },
        manifest, slug, input, connectionName, output, { ...options, cache: 'fresh' }, stepMeta, admitted,
      )));
  const result = await run(stepOptions).catch((error: unknown) => {
    const part = stepOptions?.part;
    const tooBig = (error as { details?: { max_bytes?: unknown } } | undefined)?.details?.max_bytes !== undefined;
    if (part === undefined || part.usual_pages || !tooBig || !admitted.larger_page) throw error;
    return run({ ...stepOptions, part: { ...part, usual_pages: true } });
  });
  if (admitted.args !== undefined && admitted.operation_key !== undefined && ctx.chainRules?.found !== undefined) {
    try {
      ctx.chainRules.found({
        slug,
        operation_key: admitted.operation_key,
        ...(admitted.connection_name ? { connection_name: admitted.connection_name } : {}),
        args: admitted.args,
        record_ids: catalogRecordIds(result, resolveCatalogRecordsPath(manifest, admitted.operation_key)),
      });
    } catch {
      /* what a read found is kept best effort: a delete it would have let through asks */
    }
  }
  return result;
};

/** D-348 slice 6 — a read the gate admitted: its op, account and the arguments it is sent with. */
interface AdmittedRead {
  larger_page?: boolean;
  args?: Record<string, unknown>;
  operation_key?: string;
  connection_name?: string;
}

/** D-348 slice 6 — the ids of the records a read returned, read where D-254 reads them to compose
 *  them for a caller (`stampPlatformRecordIds`): the records at its records path, each by its
 *  `id`; a targeted read's record is the body itself. Nothing else in the result (an association,
 *  a field's value) is a record it found. */
const catalogRecordIds = (result: unknown, path: readonly string[]): string[] => {
  const at = (root: unknown, segs: readonly string[]): unknown => segs.reduce<unknown>(
    (node, seg) => (node !== null && typeof node === 'object' && !Array.isArray(node)
      ? (node as Record<string, unknown>)[seg] : undefined), root);
  const idOf = (record: unknown): string | undefined => {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) return undefined;
    const id = (record as Record<string, unknown>)['id'];
    return (typeof id === 'string' && id.length > 0) || (typeof id === 'number' && Number.isFinite(id)) ? String(id) : undefined;
  };
  const rows = path.length > 0 ? at(result, path) : result;
  const records = Array.isArray(rows) ? rows : [path.length > 0 ? at(result, path.slice(0, 1)) : result];
  return records.map(idOf).filter((id): id is string => id !== undefined);
};

/** D-410 slice 6 — a lookup's result with only the sender's own records at its records path (§6): a list filtered,
 *  a single record kept only when it is the sender's. A result whose records path holds nothing is returned as it is:
 *  it found no record. The rest of the result (a cursor, a count) is the vendor's, not a record. */
const keepSenderRecords = (
  result: unknown, path: readonly string[], read: Extract<AiAutomationReadDecision, { verdict: 'lookup' }>,
): { result: unknown; dropped: number } => {
  const replaced = (node: unknown, segments: readonly string[]): { node: unknown; dropped: number } => {
    if (segments.length === 0) {
      if (Array.isArray(node)) {
        const kept = senderRecordsOnly(node, read.lookup, read.sender);
        return { node: kept, dropped: node.length - kept.length };
      }
      if (node === null || node === undefined) return { node, dropped: 0 };
      return senderRecordsOnly([node], read.lookup, read.sender).length === 1 ? { node, dropped: 0 } : { node: null, dropped: 1 };
    }
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return { node, dropped: 0 };
    const [head, ...rest] = segments;
    const inner = replaced((node as Record<string, unknown>)[head!], rest);
    return { node: { ...(node as Record<string, unknown>), [head!]: inner.node }, dropped: inner.dropped };
  };
  const out = replaced(result, path);
  return { result: out.node, dropped: out.dropped };
};

const runCatalogOperationInner = async (
  ctx: ExecutionContext,
  manifest: IngredientManifest,
  slug: string,
  input: Record<string, unknown>,
  connectionName: string,
  output: Record<string, string> | undefined,
  stepOptions: StepOptions | undefined,
  stepMeta: StepMeta | undefined,
  admitted?: AdmittedRead,
): Promise<unknown> => {
  throwIfRunKilled(ctx);
  const rawCall = extractCatalogCall(input, connectionName);
  const call: CatalogCall = {
    ...rawCall,
    // The audit surface is derived from the catalog binding, never copied from
    // recipe input. Missing bindings keep the historical api/default failure
    // mode for back-compat with existing D-165 tests.
    surface_kind: surfaceKindForOperation(manifest, rawCall.operation_id) ?? 'api',
  };

  // D-182 §10 step 7 — the call's payload-identity hash for the gateway audit,
  // computed once from the ORIGINAL op args (before any pagination continuation
  // rewrites `input`) with the op's declared volatile exclusions, so it matches
  // the grant-gate basis and stays stable across every audited outcome.
  const originalArgs = asRecord(input.args);
  let auditArgHash = auditCanonicalArgHash(
    originalArgs,
    manifest.operations?.[call.operation_id]?.hash_exclude_args,
  );

  // D-182 §6/§7 — per-kind authorization. The Gateway stays the single audit /
  // policy / session-grant / dispatch boundary (D-153 unchanged); what's
  // per-kind is ONLY the `authorized` preflight stage — WHICH source the op's
  // grant resolves against. A `cli` op (connector `cli_invocation` binding)
  // authorizes via a per-contract REACHABILITY allowlist keyed by the dispatched
  // cli INGREDIENT + the op's risk tier (§7.2), NOT a connection profile — so a
  // connection-less by-value cli pack never reaches `no_connection_profile`; the
  // `[[project_cli_op_gateway_no_connection_profile_gap]]` dissolves by
  // construction. Every other kind (api / connection / mcp) keeps the
  // connection-keyed profile path verbatim.
  //
  // (The full §6 `KindHandler.preflight`/`.execute` registry-object model —
  // re-homing the EXECUTE primitive per kind + raw-op door exposure — is the
  // deferred §6/§8 follow-on the spec itself gates on the GatewayCallAudit
  // op-level amendment; Increment 3 lands the AUTHORIZATION-stage seam, the one
  // stage with a kind divergence today, which is where the cli gap lives.)
  // D-232 — an `mcp` binding with NO connection names a recipe on THIS server.
  // There is no separate declaration for local vs remote: the binding names a
  // recipe and the gateway routes on whether a connection was resolved. This is
  // the third connection-less kind, after `cli` and `records`, and it takes the
  // same shape they do — skip the profile, authorize by a local resolver,
  // dispatch in-process.
  const authorityTarget = describeCatalogAuthority(manifest, call.operation_id, connectionName);
  const rawRecordsBinding = manifest.surfaces?.records?.executes?.[call.operation_id];
  const isLocalRecipeOp = authorityTarget.local_recipe;
  const isCliOp = authorityTarget.cli;
  const recordsBinding = authorityTarget.records_binding;
  const isRecordsOp = authorityTarget.records;
  // ⛔ `pages: "all"` reads a Records search page by page (`StepPages`). On any
  // other operation nothing would read it, and a step that believes it read
  // everything would hold one page, so it is refused before anything runs:
  // `BAD_INPUT`, since the step asked for something this operation cannot give.
  if (stepOptions?.pages === 'all' && rawRecordsBinding?.action !== 'search') {
    const named = manifest.operations?.[call.operation_id]?.operation_id ?? call.operation_id;
    throw codedError(
      `pages: "all" reads a Records search page by page, and '${named}' is not one, so nothing ran.`,
      'BAD_INPUT',
    );
  }

  // The cli kind never binds a connection — its profile / base-url resolution
  // is skipped (the per-contract reachability allowlist is its authorization
  // source instead).
  const profile = !isCliOp && !isRecordsOp && !isLocalRecipeOp && connectionName
    ? await ctx.connectionProfileResolver?.(connectionName)
    : null;
  const connectionBaseUrl = !isCliOp && !isRecordsOp && !isLocalRecipeOp && connectionName
    ? await ctx.connectionBaseUrlResolver?.(connectionName)
    : undefined;
  throwIfRunKilled(ctx);

  const recordsPrincipal = isRecordsOp
    ? recordsPrincipalFromExecutionSource(
        ctx.execution_source ?? {
          actor: ctx.actor ?? '',
          ...(ctx.contract_id !== undefined ? { contract_id: ctx.contract_id } : {}),
        },
      )
    : null;
  let recordsReachable = false;
  let recordsSwitchedOff = false;
  if (recordsBinding !== undefined) {
    try {
      const answer = ctx.recordsReachabilityResolver?.(
        recordsPrincipal,
        slug,
        call.operation_id,
        recordsBinding,
      );
      recordsReachable = answer === true;
      recordsSwitchedOff = answer === 'switched_off';
    } catch {
      recordsReachable = false;
    }
  }
  // D-232 — the local-recipe kind's authorization source. A connectionless mcp
  // op has no connection profile to resolve against, so the profile is
  // SYNTHESISED from a reachability verdict, exactly as Records does above.
  //
  // ⛔ ABSENT RESOLVER DENIES. Invariant 3 says operations default OFF, and the
  // tempting shortcut here — "the binding declared it, so admit it" — would
  // invert that for the one kind whose target is another recipe. A host that
  // has not opted in must not gain recipe-to-recipe dispatch by upgrading.
  let localRecipeReachable = false;
  if (isLocalRecipeOp) {
    try {
      localRecipeReachable = ctx.localRecipeReachabilityResolver?.(
        localRecipeIdFor(manifest, call.operation_id),
        call.operation_id,
      ) ?? false;
    } catch {
      localRecipeReachable = false;
    }
  }
  const effectiveProfile = isRecordsOp
    ? {
        allowed_operations: recordsReachable ? [call.operation_id] : [],
        catalog_slug: slug,
      }
    : isLocalRecipeOp
      // D-428 § 5.3 (7) — no recipe of this server has that name: what the step lacks is a connection to the server that has
      // the tool (`no_connection_profile`), and not a permission. "Not allowed" sent the owner to a switch that was on.
      ? localRecipeReachable ? { allowed_operations: [call.operation_id], catalog_slug: slug } : null
      : profile;

  // D-182 §7.2 (increment 3, ENFORCED) — the per-contract cli reachability
  // verdict: may a recipe run under THIS principal reach this cli ingredient's
  // OPERATION? cli is connection-less + pack-only, so admission is a
  // (contract × pack-op) grant keyed on the op id — NOT the risk tier. Principal =
  // the run's FULL execution source mapped via `cliPrincipalFromExecutionSource`
  // (a contract-in-force wins first; else the unrestricted owner or the run of an
  // automation they switched on; else `null` ⇒ deny). Passing the full source is
  // load-bearing: D-215 owner automations are deliberately contract-free and are
  // distinguishable from other `system` work only by what their host stamps on it.
  // Risk tier stays computed below ONLY for the approval/notification stage
  // (write/destructive → ask the owner) — it never gates here. An UNDECLARED op
  // (no manifest entry → no risk) is skipped (the resolver returns
  // `operation_not_declared`, ahead of any reachability deny). A throwing store
  // read fails CLOSED to not-reachable (a transient SQLite error must never
  // accidentally admit); the resolver itself maps a null principal → false.
  // The principal also picks the sentence a refusal reads (`REFUSAL_SENTENCES`).
  const cliPrincipal = isCliOp
    ? cliPrincipalFromExecutionSource(
        ctx.execution_source ?? {
          actor: ctx.actor ?? '',
          ...(ctx.contract_id !== undefined ? { contract_id: ctx.contract_id } : {}),
        },
      )
    : null;
  let cliReachable = false;
  if (isCliOp) {
    // The op must be DECLARED (carries a risk tier in the manifest) to be
    // reachable; an undeclared op short-circuits to `operation_not_declared`.
    const cliRisk = manifest.operations?.[call.operation_id]?.risk_tier;
    if (cliRisk !== undefined) {
      try {
        cliReachable = ctx.cliReachabilityResolver?.(cliPrincipal, slug, call.operation_id) ?? false;
      } catch {
        cliReachable = false;
      }
    }
  }

  // D-209 §1.4 — the dispatch's applicable STAGE-TRUST ceiling, derived from the FULL
  // execution_source (never reconstructed from actor/contract_id — MCP owner-vs-bound
  // needs channel + mcp_token_id). An ABSENT source FAILS CLOSED to the LOW `read`
  // ceiling (reads admit, writes HOLD) — reversing the earlier DEF-3 `admin` default.
  // Every legitimate dispatch now carries a classified source: owner-automation an
  // OWNER_CONTRACT_ID (→ read → hold), a door its door contract, housekeeping its own
  // channel, the owner-direct HID a contract-free `user`/`chat` source (→ admin →
  // relax). So a source-LESS dispatch is genuinely unattributable and a write must not
  // admit. The resolver relaxes a `write→ask` op at/below this ceiling, BEFORE the
  // contract.override tighten below.
  // D-209 #1 — `ctx.contract_snapshot` rides along so a door's AUTHORED ceiling
  // (`max_risk_without_approval`, honored only on a contract_id match) governs
  // this dispatch instead of the flat contracted default.
  const sourceCeiling = ctx.execution_source
    ? resolveTrustCeiling(ctx.execution_source, ctx.contract_snapshot)
    : CONTRACTED_DEFAULT_TRUST_CEILING;
  // D-409 — a write an AI step decided, in a run the owner started by hand, takes the AI's ceiling.
  const dispatchCeiling = stepMeta?.step_id !== undefined && ctx.ai_decided_write_steps?.has(stepMeta.step_id) === true
    ? lowerTrustCeiling(sourceCeiling, AI_DECIDED_WRITE_CEILING)
    : sourceCeiling;
  // D-177 §N.15.7 — in the owner's own chat an op its author set to `never` runs as authored,
  // although the floor raised it to `ask` and the chat's ceiling no longer relaxes that.
  const honorAuthoredNever = ctx.execution_source !== undefined && honorsAuthoredNever(ctx.execution_source);

  // D-211 §2 — the owner's global REPLACE-IF-PRESENT ruling for this op,
  // read from the actorless exact-operation row BEFORE resolution. It travels
  // outside the legacy lattice; `applyOverrideTightening` below keeps the
  // actor-scoped restriction fields separate. The global row is keyed on the
  // fully-qualified `operation_id` (the declared spec's id — same key the
  // rpc write-site validates), using the raw call key for an
  // undeclared op (which the resolver denies regardless). NOTE: an override
  // row has ZERO effect on reachability/grants — it only feeds the resolver's
  // risk/approval replace step.
  const qualifiedOpId =
    manifest.operations?.[call.operation_id]?.operation_id ?? call.operation_id;
  const ownedOverride = readOwnerOperationOverride({
    scan: ctx.contractScan,
    ingredient_id: slug,
    operation_id: qualifiedOpId,
  });
  // D-402 slice C — a trial run of a draft: an operation that writes asks first, as one the owner set
  // to "always ask" does (no ceiling relaxes it, nothing stands in for it). Reads stay as they are.
  const declaredRisk = manifest.operations?.[call.operation_id]?.risk_tier;
  const ownerOverride = ctx.trial === true && declaredRisk !== undefined && declaredRisk !== 'read'
    ? { ...ownedOverride, approval: 'always' as const } : ownedOverride;

  // Resolve the per-kind authorization floor (Invariant 1) + the owner's
  // D-211 replace-if-present ruling + the source-trust ceiling relax (D-209
  // Slice B), then TIGHTEN it with the tighten-only half of the user's
  // `contract.override` rows for this (actor, ingredient, operation) — D-166
  // Slice 4d.4. The tighten layer only ever restricts. An absent scan seam
  // leaves both layers unapplied; an absent actor skips only the legacy
  // actor-scoped tightening while the global owner row still resolves.
  // D-410 slice 2 — a standing tripwire asks every time in a run nobody watches (§3.4, 6), read against the op's terms
  // as the gate reads them, so Recued's own declarations for its Records ops answer theirs.
  // D-410 slice 12e, its fourth part — all of them as an owner's check or lift was stamped with them (`opLiftTermsHash`),
  // and this call decided by those that hold for it (`termsForCall`): Rental Book's contract update is Accept or sign
  // only for a call that ends the tenancy.
  const declaredTerms = operationTermsOf(manifest, call.operation_id);
  const operationTerms = termsForCall(declaredTerms, originalArgs);
  // D-410 ruling 16 — the evidence the owner's checks vouched with, bound to this action just before it runs; and the action, as a run's
  // step tried again is the same one (a call with no run is one action each time it reaches the gate).
  const ownerEvidence: Array<{ source: string; evidence_id: string; check: OwnerCheck }> = [];
  let ownerCheckActionKey: string | undefined;
  // D-410 ruling 22 — or a call held outside a run, by its hold's id: the same at every try, as a run's step is.
  const ownerCheckAction = (): string => ownerCheckActionKey ??= (ctx.run_id ?? ctx.ownerCheckHoldId) !== undefined
    ? [ctx.run_id ?? ctx.ownerCheckHoldId, stepMeta?.step_id ?? '', slug, call.operation_id, auditArgHash].join('|')
    : `call|${globalThis.crypto.randomUUID()}`;
  let ownerChecksAudit: GatewayOwnerChecksAudit | undefined;
  const tripwireContext = {
    ...(runNobodyWatches(ctx.execution_source) ? { unwatched: true } : {}),
    ...(operationTerms !== undefined ? { operation_terms: operationTerms } : {}),
  };
  // D-410 slice 2 — in a run nobody watches, what a call that succeeded made or changed, for the ledger (§8, §15.6).
  // After the call, never before: a call that failed made nothing. The host's throw changes no call.
  const stampLedger = (args: unknown, result: unknown): void => {
    if (ctx.recordLedger === undefined || !runNobodyWatches(ctx.execution_source)) return;
    try {
      const stamps = ledgerStampsFor({
        manifest, operation: call.operation_id, args, result,
        ...(operationTerms !== undefined ? { terms: operationTerms } : {}),
        connection: connectionName,
      });
      if (stamps.length > 0) ctx.recordLedger(stamps);
    } catch { /* the ledger never fails a call */ }
  };
  // D-410 slice 9 — set once the owner's lift opened this call (below, after the record checks): the resolver then takes
  // away its term's asking every time, and nothing else.
  let termLifted = false;
  const resolveBase = (
    candidate: OwnerOverridePolicy | undefined,
  ): CatalogOperationResolution => (
    isCliOp
      ? resolveCliReachabilityPolicy({
          operations: manifest.operations ?? {},
          operation_id: call.operation_id,
          // A reachable dispatch admits; absent allowlist row ⇒
          // `cli_reachability_disabled` (fail closed). No catalog_slug guard —
          // the reachability row's ingredient_id key IS the binding (F5).
          reachable: cliReachable,
          ceiling: dispatchCeiling,
          ...(manifest.default_policy ? { default_policy: manifest.default_policy } : {}),
          ...(candidate !== undefined ? { owner_override: candidate } : {}),
          ...(honorAuthoredNever ? { honor_authored_never: true } : {}),
          ...tripwireContext,
          ...(termLifted ? { term_lifted: true } : {}),
        })
      : resolveCatalogOperationPolicy({
          operations: manifest.operations ?? {},
          operation_id: call.operation_id,
          profile: effectiveProfile,
          // The dispatched catalog ingredient's slug — denies a cross-vendor
          // mismatch (a profile seeded for another catalog with a colliding
          // short key) before the grant check.
          catalog_slug: slug,
          ceiling: dispatchCeiling,
          ...(manifest.default_policy ? { default_policy: manifest.default_policy } : {}),
          ...(candidate !== undefined ? { owner_override: candidate } : {}),
          ...(honorAuthoredNever ? { honor_authored_never: true } : {}),
          ...tripwireContext,
          ...(termLifted ? { term_lifted: true } : {}),
        })
  );
  const resolveWithOwnerOverride = (
    candidate: OwnerOverridePolicy | undefined,
  ): CatalogOperationResolution => applyCatalogOverrideTightening(ctx, resolveBase(candidate), slug);
  // Kept apart so a refusal can say whether a rule on the Contracts page made it.
  let baseResolution = resolveBase(ownerOverride);
  let tightenedResolution = applyCatalogOverrideTightening(ctx, baseResolution, slug);
  // D-410 slice 9 — what the owner's lift did for this call, for its audit rows (§8).
  let liftAudit: GatewayLiftAudit | undefined;
  /** D-410 ruling 18 — why the AI's second confirmation kept the lift closed, for the owner's ask. */
  let aiWithheldReason: string | undefined;

  // D-410 slice 1c — REFUSE BEFORE ASKING (§3.4, 11). A call that contradicts the record it settles (the wrong payee,
  // more than is due, settled already, a condition the record fails) is refused here: before any cell, ask, standing
  // permission or learning, whoever makes it, the owner's chat included. The record is read fresh each time, so the
  // same call goes through once the owner fixes the record (rule 12), and no "do it anyway" exists. An op whose terms
  // declare no Settles read is not checked; a call the access check already refused is not read for.
  // D-410 slice 8 — the Prepared elsewhere reads the checks made, for the ledger of payouts after the call.
  let checkedBookingStart: number | undefined;
  const preparedReads = new Map<OpTermDeclaration, unknown>();
  if (tightenedResolution.verdict !== 'deny') {
    const checked = termsCheckedAgainstRecords(operationTerms);
    // D-410 ruling 16 — THE OWNER'S OWN CHECKS for this op (§3.8), read only for a call no access rule denied, and the
    // Recued checks they turned off or stand in for, which hold only for the terms they were written for: a pack update
    // brings Recued's checks back. A read Recued makes to check another call runs none of them (one check's source
    // could be another's op, and back).
    const ownerChecks = stepOptions !== undefined && TERM_CHECK_READS.has(stepOptions)
      ? { checks: [], unreadable: [] }
      : readOwnerChecks({ scan: ctx.contractScan, ingredient_id: slug, operation_id: qualifiedOpId });
    const termsNow = opLiftTermsHash(declaredTerms);
    const recuedChecksOff = causesOfRecuedRecordChecks(ownerChecks.checks
      .filter((check) => check.terms_hash === termsNow).flatMap((check) => check.replaces ?? []));
    // What Recued's checks the owner turned off would have refused, which this call ran past.
    const passedOver: OpTermRefusal[] = [];
    // D-410 slice 8 — and a Pay out naming a record its vendor cannot show is checked against Recued's own ledger of
    // payouts: one record, paid once (§3.6).
    const heldTo = checked.length > 0 ? await caseHeldTo(ctx, checked) : undefined;
    let refusal = checked.length > 0
      ? await refusalAgainstRecords(ctx, manifest, slug, connectionName, checked, originalArgs, stepMeta, preparedReads,
        heldTo?.sender, recuedChecksOff, passedOver)
      : undefined;
    // D-410 part 5c — and a booking's time must be one of the vendor's free times (§7.5).
    refusal ??= await refusalByFreeTime(ctx, manifest, slug, connectionName, qualifiedOpId, operationTerms, originalArgs,
      stepMeta, preparedReads, at => { checkedBookingStart = at; });
    // D-410 slice 12a, step 1 — THE STOP LIST HOLDS (Purpose, §3.2): a message the op's terms declare outreach never goes
    // to anyone on the owner's stop list, whoever sends it. Read after the record checks, so a counterparty their Prepared
    // read names is known; a gate given no stop list refuses outreach rather than send it unchecked.
    refusal ??= stopListRefusalOf(operationTerms, originalArgs, ctx.outreachStopListed,
      (declaration) => preparedReads.get(declaration));
    if (refusal === undefined) {
      const ledgerRefusal = await refusalAgainstPayouts(ctx, manifest, slug, connectionName, operationTerms, originalArgs, stepMeta);
      if (ledgerRefusal !== undefined && recuedChecksOff.has(ledgerRefusal.cause) && recuedRecordCheckOf(ledgerRefusal.cause) !== undefined) {
        passedOver.push(ledgerRefusal);
      } else refusal = ledgerRefusal;
    }
    // D-410 ruling 16 — then the owner's own checks (§3.8), which only a call no Recued check refused reaches.
    const ran: Array<{ check_id: string; name?: string; kind?: 'op' | 'mail_fact' | 'recipe' | 'person'; passed: boolean;
      evidence_id?: string; tested?: true }> = [];
    const personHeld: OwnerCheckPersonHold[] = [];
    // D-410 ruling 18 — each check that vouched, with what it read: the AI's second confirmation reads them.
    const vouched: Array<{ readonly check: OwnerCheck; readonly record?: unknown }> = [];
    if (refusal === undefined && (ownerChecks.checks.length > 0 || ownerChecks.unreadable.length > 0)) {
      refusal = await refusalByOwnerChecks(ctx, manifest, slug, connectionName, qualifiedOpId, ownerChecks, operationTerms,
        originalArgs, stepMeta, ownerCheckAction(), ran, ownerEvidence, personHeld, vouched);
    }
    // D-410 ruling 16, part 3 — on evidence or on the owner's word. A Recued check passed over counts as checked only
    // where a tested check of the owner's that vouched stands in its place; a check of the owner's not yet tested that
    // let the call through leaves it on the owner's word.
    const testedInPlaceOf = (family: string): boolean => ownerChecks.checks.some((check) => check.source !== undefined
      && check.terms_hash === termsNow && (check.replaces ?? []).some((replaced) => replaced === family)
      && ran.some((done) => done.check_id === check.check_id && done.passed && done.tested === true));
    const uncovered = passedOver.some((over) => {
      const family = recuedRecordCheckOf(over.cause);
      return family === undefined || !testedInPlaceOf(family);
    });
    const onOwnerWord = uncovered || ran.some((done) => done.passed && done.tested !== true);
    // The Recued checks that need the op's proof are those that read the vendor's record; one payout per record,
    // checked against Recued's own ledger, compares with Recued's own store and needs none.
    const families = recuedRecordChecksOfTerms(checked);
    const recuedCovered = families.length === 0 ? ran.some((done) => done.passed && done.tested === true)
      : families.every(testedInPlaceOf);
    if (passedOver.length > 0 || ran.length > 0) {
      ownerChecksAudit = {
        ...(passedOver.length > 0 ? { passed_over: passedOver.map((over) => ({ check: recuedRecordCheckOf(over.cause)!, cause: over.cause })) } : {}),
        ...(ran.length > 0 ? { ran } : {}),
        ...(onOwnerWord ? { on_owner_word: true as const } : {}),
      };
    }
    if (refusal !== undefined) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, tightenedResolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: 'term_refused',
        refusal,
        // Its run, which a chat-started run's origin unit (its turn) does not name (§17.2 2).
        ...(ctx.run_id !== undefined ? { run_id: ctx.run_id } : {}),
        ...(ownerChecksAudit !== undefined ? { owner_checks: ownerChecksAudit } : {}),
      });
      // A refusal teaches nothing: it resets the learning of the request or recipe this call was in (D-348 Q4).
      try {
        ctx.chainRules?.refused?.({ slug, operation_id: call.operation_id, connection_name: connectionName });
      } catch {
        /* resetting the count is best effort: the refusal stands either way */
      }
      // D-410 slice 11 — a record not the sender's, in a case or in a run its record started: the case moves on the no
      // (ruling 12: it surfaces and is handed over).
      if (refusal.cause === 'not_the_cases' && heldTo !== undefined) {
        try {
          ctx.aiAutomationCaseRefused?.(heldTo.case_id, refusal);
        } catch {
          /* the case moving is best effort: the refusal stands either way */
        }
      }
      throw Object.assign(codedError(`${refusal.words} ${refusal.fix}`, 'REFUSED_BY_RECORD'), { op_term_refusal: refusal });
    }
    // D-410 ruling 16, part 5c — A CALL WAITING FOR A COLLEAGUE'S YES IS HELD HERE, before the lift: their yes is
    // evidence the lift reads, and nothing past this point runs without it. The engine ends the run `awaiting_peer`
    // (never the owner's ask); on their answer the step re-runs, unapproved, and this gate reads it.
    const waitingFor = personHeld[0];
    if (waitingFor !== undefined) {
      throw new PreflightRequiredSignal(
        `catalog operation '${qualifiedOpId}' waits for "${waitingFor.name}" on connection '${connectionName}'`,
        { person_approval: waitingFor },
      );
    }
    // D-410 slice 9 — THE OWNER'S LIFT (§3.4, 9; §3.6): read only now, so only a call that agrees with its record gets
    // this far. A call it opens no longer asks every time; the op's own rules decide it from here.
    // D-410 slice 12e, its fourth part — with every term, as the lift was stamped with them: one a call does not hold
    // for can only keep it closed.
    liftAudit = ownerLiftFor(ctx, manifest, slug, connectionName, qualifiedOpId, ownerOverride?.lift, tightenedResolution,
      declaredTerms, originalArgs, preparedReads, checked, {
        onOwnerWord: ownerChecksAudit?.on_owner_word === true,
        recuedCovered,
        payeeUnchecked: passedOver.some((over) => over.cause === 'not_its_counterparty' || over.cause === 'not_the_cases'),
      });
    // D-410 ruling 18 — the AI's second confirmation, asked only now, for a call the lift would open (any other call
    // asks the owner anyway): its no, or no answer at all, keeps the lift closed, so the call asks the owner instead.
    if (liftAudit?.opened === true) {
      const confirmedBy: string[] = [];
      const withheld = await aiConfirmationWithheld(ctx, manifest, slug, qualifiedOpId, call.operation_id, originalArgs, vouched,
        confirmedBy);
      if (withheld !== undefined) {
        liftAudit = { opened: false, because: withheld };
        aiWithheldReason = withheld;
      } else if (confirmedBy.length > 0) {
        // D-410 ruling 22, step 3a — its yes, kept with the lift it let open.
        liftAudit = { ...liftAudit, ai_confirmed: confirmedBy };
      }
    }
    if (liftAudit?.opened === true) {
      termLifted = true;
      baseResolution = resolveBase(ownerOverride);
      tightenedResolution = applyCatalogOverrideTightening(ctx, baseResolution, slug);
    }
  }

  // D-410 slice 6 — REACH AT THE GATE (§6). Inside an AI automation a read goes only within the automation's reach:
  // data the owner granted by name as it is, a lookup of the sender's own records pointed at the case's sender (who
  // must have passed the sender check), and nothing else. Refused, never asked: only the owner widens a reach. The
  // gate decides this, not the AI. A write is the grid's below. A lookup is read only through a vendor's API, where
  // its records are filtered; on any other surface it is refused. D-410 part 5c, step 3a — and, where the automation
  // books, its app's read of free times, which names no event and no person, so the reach stays limited.
  // D-410 slice 8 — a read Recued makes itself to check a call: no AI automation's gate holds it (`TERM_CHECK_READS`).
  const termCheckRead = stepOptions !== undefined && TERM_CHECK_READS.has(stepOptions);
  const reachRead = await (async (): Promise<AiAutomationReadDecision | undefined> => {
    if (termCheckRead || tightenedResolution.verdict === 'deny' || tightenedResolution.effective_risk_tier !== 'read') return undefined;
    const turn = aiAutomationTurnReachOf(ctx.execution_source);
    if (turn === undefined) return undefined;
    const looksUp = turn.reach.lookups?.includes(qualifiedOpId) === true;
    let sender: string | undefined;
    if (looksUp && turn.sender_passed && turn.case_id !== undefined) {
      try { sender = await ctx.aiAutomationCaseSender?.(turn.case_id); } catch { sender = undefined; }
    }
    const decided = decideAiAutomationRead({
      operation_id: qualifiedOpId, reach: turn.reach, sender_passed: turn.sender_passed,
      ...(sender !== undefined ? { sender } : {}),
      // D-410 part 5c, step 3a — where it books: that app's free times are read, and nothing else of it.
      ...(turn.booking !== undefined ? { booking: turn.booking } : {}),
    });
    return decided.verdict === 'lookup' && call.surface_kind !== 'api'
      ? { verdict: 'refused', cause: 'not_a_sender_lookup' } : decided;
  })();
  if (reachRead?.verdict === 'refused') {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, tightenedResolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'outside_reach',
      reach_refusal: reachRead.cause,
      ...(ctx.run_id !== undefined ? { run_id: ctx.run_id } : {}),
    });
    throw codedError(AI_AUTOMATION_REACH_REFUSALS[reachRead.cause], 'OUTSIDE_AUTOMATION_REACH');
  }

  // D-410 slice 1a — inside an AI automation, the cell decides this op in place of the trust ceiling, every standing
  // permission and the learner (§15.2), and the owner's own rulings still come first (§5): D-211's `always`, and the
  // D-166 rows read as the owner's own ("You"), since an automation runs as `system`, a caller those rows are never
  // offered for. A refusal the resolution found stands. Outside every AI automation nothing here changes.
  const gridded = ((): { readonly resolution: CatalogOperationResolution; readonly refusal?: AdmissionDecision } | undefined => {
    if (termCheckRead || aiAutomationOf(ctx.execution_source) === undefined || tightenedResolution.verdict === 'deny') return undefined;
    const asOwner = ctx.actor === 'user_self'
      ? tightenedResolution
      : applyCatalogOverrideTightening({ ...ctx, actor: 'user_self' }, baseResolution, slug);
    if (asOwner.verdict === 'deny') return { resolution: asOwner };
    const ownerAlwaysAsks = ownerOverride?.approval === 'always' ? 'Always ask, set for this op'
      : (asOwner.approval === 'always' && tightenedResolution.approval !== 'always')
        || (asOwner.verdict === 'ask' && tightenedResolution.verdict === 'admit')
        ? 'Always ask, for You' : undefined;
    const base: AdmissionDecision = tightenedResolution.verdict === 'admit'
      ? { verdict: 'admit', authorization_provenance: tightenedResolution.authorization_provenance }
      : {
          verdict: 'ask', risk_tier: tightenedResolution.effective_risk_tier as RiskTier, detail: '',
          authorization_provenance: tightenedResolution.authorization_provenance,
        };
    // The rank reads the op's own tier, or the owner's when it is stricter (as the kernel gate does).
    const effective = tightenedResolution.effective_risk_tier as RiskTier;
    const risk: RiskTier = declaredRisk !== undefined
      && (RISK_TIER_RANK[declaredRisk] ?? 0) > (RISK_TIER_RANK[effective] ?? 0) ? declaredRisk as RiskTier : effective;
    // ⚠ For the automation the call runs inside: read with no automation, the automation's own pause was never seen
    // here, only Pause AI. D-410 slice 4a — and its case, which the owner may hold (ruling 15).
    const automation = aiAutomationOf(ctx.execution_source);
    const paused = ctx.aiAutomationPaused?.(automation?.automation_id);
    // D-410 slice 10, part 4 — and its Auto, as its dish holds it now: Turn off Auto holds a turn already running.
    const autoOn = ctx.aiAutomationAutoOn?.(automation?.automation_id);
    const held = automation?.case_id !== undefined ? ctx.aiAutomationCaseHeld?.(automation.case_id) : undefined;
    // D-410 slice 1b — the op's own terms (or, on Recued's Records store, its binding's), the owner's rank for it, and
    // the pack's own `always` above the floor (§3.4, 9; §3.6).
    const spec = manifest.operations?.[call.operation_id];
    const decision = gridAdmission({
      source: ctx.execution_source, op: qualifiedOpId, risk, args: originalArgs, base,
      terms: operationTerms ?? [],
      ...(ownerOverride?.rank !== undefined ? { ownerRank: ownerOverride.rank } : {}),
      // D-410 slice 2 — a standing tripwire ranks it 5 (§3.4, 6).
      tripwire: operationTripwireOf(manifest, call.operation_id, ownerOverride?.rank, risk),
      authorAlways: authorAlwaysOf(spec, effective, ownerOverride?.approval),
      // D-410 slice 9 — a call the owner's lift opened: its cell decides it, as for any op that does not ask every time.
      ...(termLifted ? { termLifted: true } : {}),
      ...(ownerAlwaysAsks !== undefined ? { ownerAlwaysAsks } : {}),
      ...(paused !== undefined ? { paused } : {}),
      ...(autoOn !== undefined ? { autoOn } : {}),
      ...(held !== undefined ? { held } : {}),
    });
    if (decision === undefined) return undefined;
    // D-410 part 5c, step 3b — a case's booking its automation's grid decided at its case: the cell's ask is answered
    // there, once. The owner's and the pack's own word for the app's op asks again; a refusal stands.
    if (decision.verdict === 'ask' && caseBookingDecided(stepOptions, qualifiedOpId, originalArgs)
      && ownerAlwaysAsks === undefined && ownerOverride?.rank === undefined
      && authorAlwaysOf(spec, effective, ownerOverride?.approval) !== true
      && operationTripwireOf(manifest, call.operation_id, ownerOverride?.rank, risk)?.stands !== true
      && !(tightenedResolution.verdict === 'ask' && reviewedEachTime(tightenedResolution.authorization_provenance.lift_reason))) {
      return { resolution: { ...tightenedResolution, verdict: 'admit', ...(decision.grid !== undefined ? { grid: decision.grid } : {}) } };
    }
    // D-410 slice 8, part 3 — and, for a Pay out or Refund, the sums its ask shows (§3.6, §17.2).
    const sumsPieces = decision.grid === undefined ? []
      : payoutSumsPiecesFor(ctx, operationTerms, originalArgs, preparedReads, automation);
    const grid = decision.grid === undefined || sumsPieces.length === 0 ? decision.grid
      : { ...decision.grid, pieces: [...decision.grid.pieces, ...sumsPieces] };
    if (decision.verdict === 'deny') return { resolution: { ...tightenedResolution, ...(grid ? { grid } : {}) }, refusal: decision };
    if (decision.verdict === 'admit') return { resolution: { ...tightenedResolution, verdict: 'admit', ...(grid ? { grid } : {}) } };
    return {
      resolution: {
        ...tightenedResolution, verdict: 'ask', authorization_provenance: decision.authorization_provenance,
        ...(grid ? { grid } : {}),
      },
    };
  })();
  // D-419 slice 3 — what a goal's own turn would send or change asks its owner every time (G3, G4), whatever the op's own
  // setting lets go: read by the op's own tier, or the owner's when it is stricter, as the cell above reads it. Its review
  // reason is what keeps a session grant, a learned rule or a trigger's pre-approval from standing in for the yes. A
  // refusal the resolution found stands.
  const asksForGoal = !termCheckRead && goalWakeOf(ctx.execution_source) !== undefined
    && tightenedResolution.verdict !== 'deny'
    && (tightenedResolution.effective_risk_tier !== 'read' || (declaredRisk !== undefined && declaredRisk !== 'read'));
  const askedForGoal: CatalogOperationResolution | undefined = !asksForGoal ? undefined : {
    ...tightenedResolution,
    verdict: 'ask',
    approval: tightenedResolution.approval === 'always' ? 'always' : 'ask',
    authorization_provenance: {
      ...tightenedResolution.authorization_provenance,
      lift_reason: reviewedEachTime(tightenedResolution.authorization_provenance.lift_reason)
        ? tightenedResolution.authorization_provenance.lift_reason : 'review_goal',
    },
  };
  const resolution: CatalogOperationResolution = gridded?.resolution ?? askedForGoal ?? tightenedResolution;

  // D-410 slice 1a — the cell is Not allowed, or a pause holds the automation (slice 4a: or the owner holds its case):
  // audited like any refusal, in the words the grid gave, before anything is asked.
  if (gridded?.refusal !== undefined && gridded.refusal.verdict === 'deny') {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: gridded.refusal.code,
    });
    throw codedError(gridded.refusal.detail, 'NOT_AUTHORIZED');
  }

  // D-211 Slice 2 — offer a standing ruling only when simulating that exact
  // write proves the label truthful after provider deny, trust relaxation, and
  // profile tightening. A floor-clamped or otherwise ineffective change is
  // never offered.
  const declaredOp = manifest.operations?.[call.operation_id];
  let ownerOverrideOffer: PreflightOverrideOffer | undefined;
  // D-410 slice 1a — never inside an AI automation: there its cell decides, and an owner's "never ask" stands in for
  // nothing (§15.2), so the offer would promise what it cannot do.
  // D-419 slice 3 — nor for a goal's turn, whose every write asks whatever that ruling says.
  if (resolution.verdict === 'ask' && gridded === undefined && !asksForGoal) {
    // D-339 slice 12a — never for a read its op holds at `always` (a Body's numbers): "Never ask for
    // this op again" wrote an override for every caller, AI apps too, past the hold that is the point.
    // Who may read it without asking is the owner's per-caller answer (`ctx.heldReads`).
    if (declaredOp !== undefined && resolution.effective_risk_tier === 'read' && declaredOp.approval !== 'always') {
      const candidate: OwnerOverridePolicy = {
        ...ownerOverride,
        approval: 'never',
      };
      const simulated = resolveWithOwnerOverride(candidate);
      if (simulated.verdict === 'admit' && simulated.approval === 'never') {
        ownerOverrideOffer = {
          kind: 'never_ask',
          ingredient_id: slug,
          operation_id: resolution.operation_id,
          op_hash: operationSpecHash(declaredOp),
          approval: 'never',
        };
      }
    } else if (
      resolution.effective_risk_tier === 'write'
      && declaredOp?.risk_tier === 'write'
      && declaredOp.approval === 'always'
    ) {
      const candidate: OwnerOverridePolicy = {
        ...ownerOverride,
        approval: 'ask',
      };
      const simulated = resolveWithOwnerOverride(candidate);
      if (simulated.verdict === 'ask' && simulated.approval === 'ask') {
        ownerOverrideOffer = {
          kind: 'relax_to_ask',
          ingredient_id: slug,
          operation_id: resolution.operation_id,
          op_hash: operationSpecHash(declaredOp),
          approval: 'ask',
        };
      }
    }
  }

  // ── deny ── audit the rejection, then fail the step.
  if (resolution.verdict === 'deny') {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      ...(resolution.deny_reason ? { failure_mode: resolution.deny_reason } : {}),
    });
    // An `operation_not_granted` names where it is changed: a rule under "Rules
    // for every contract" when the decision allowed it until a rule denied it,
    // else a connection action's grant on its pack's Access tab.
    const grant: GrantRefusal | undefined = resolution.deny_reason === 'operation_not_granted'
      ? {
          principal: cliPrincipalFromExecutionSource(
            ctx.execution_source ?? {
              actor: ctx.actor ?? '',
              ...(ctx.contract_id !== undefined ? { contract_id: ctx.contract_id } : {}),
            },
          ),
          rule: baseResolution.verdict !== 'deny',
          connection: !isCliOp && !isRecordsOp && !isLocalRecipeOp,
          switched_off: recordsSwitchedOff && baseResolution.verdict === 'deny',
        }
      : undefined;
    const refused = denyError(call, resolution, isCliOp ? { principal: cliPrincipal } : undefined, grant);
    // D-346 follow-up (2026-11-08) — a program switched off for the owner carries its switch,
    // so the run dialog can turn it on in one click (the step runner keeps it in the step
    // error's `details`, the server names it a run need). Never for a contract's run.
    if (resolution.deny_reason === 'cli_reachability_disabled' && cliPrincipal === CLI_REACHABILITY_OWNER_PRINCIPAL) {
      const program_switch: ProgramSwitchDetail = { ingredient_id: slug, operation_id: call.operation_id };
      throw Object.assign(refused, { program_switch });
    }
    // 2026-12-24 — and a pack's action on its own records, off for the owner since the install.
    if (grant?.switched_off === true) {
      const program_switch: ProgramSwitchDetail = {
        ingredient_id: slug, operation_id: call.operation_id, entry_key: opGrantEntry(resolution.operation_id) };
      throw Object.assign(refused, { program_switch });
    }
    throw refused;
  }

  const lists = stepOptions?.part === undefined || stepOptions.part.usual_pages ? manifest : withLargestPages(manifest, call.operation_id);
  const part = stepOptions?.part === undefined ? undefined
    : openListPart(ctx, lists, slug, call.operation_id, resolution.effective_risk_tier, connectionName, stepOptions.part, auditArgHash);

  // D-336 (spec §53) — the host's look at a change to one record, before it is asked about,
  // routed or made: a CRM contact the user named only in part, which the run found itself.
  const recordArg = declaredOp?.record_id_arg;
  const recordId = recordArg === undefined ? undefined : originalArgs[recordArg];
  if (ctx.recordChangeCheck !== undefined && declaredOp?.risk_tier !== 'read'
    && typeof recordId === 'string' && recordId !== '') {
    let refusal: string | undefined;
    try {
      refusal = await ctx.recordChangeCheck({ operation_id: resolution.operation_id, record_id: recordId });
    } catch {
      // A look that cannot answer lets the call go, as one with nothing to say does.
      refusal = undefined;
    }
    if (refusal !== undefined) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: 'record_change_unconfirmed',
      });
      // `BAD_INPUT`: this call, as given, is not to be made yet; the words say what first.
      throw codedError(refusal, 'BAD_INPUT');
    }
  }

  // A model-facing qualified id is routing metadata, not a provider-native
  // argument. Validate the exact declared Source + selected connection and
  // unwrap it before request-schema checks, approval, grants, or dispatch. A
  // mismatch therefore cannot be approved into a wrong-provider call.
  let effectiveArgs = originalArgs;
  try {
    effectiveArgs = routeQualifiedWorkEntityOperationArgs({
      manifest,
      operation: call.operation_id,
      connection_name: call.connection_name,
      args: originalArgs,
    }).args;
  } catch (error) {
    if (error instanceof QualifiedWorkEntityIdError) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: error.code === 'SOURCE_MISMATCH'
          ? 'source_mismatch'
          : 'qualified_id_invalid',
      });
    }
    throw error;
  }

  // D-254 slice 1 — the same rule for the OTHER id family. A platform-record id
  // (`<vendor>_<entity>_<connection>_<native>`) is routing metadata too, and
  // until now nothing could read it back: the composer shipped with no inverse,
  // so a record that reached a recipe step could not say which connection it
  // came from. Unwrapped HERE, beside the work-entity twin and for the identical
  // reason — a mismatch must not be approved into a wrong-account call.
  try {
    effectiveArgs = routePlatformRecordOperationArgs({
      id_arg: manifest.operations?.[call.operation_id]?.record_id_arg,
      operation: call.operation_id,
      connection_name: call.connection_name,
      args: effectiveArgs,
    }).args;
  } catch (error) {
    if (error instanceof PlatformRecordIdError) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        // Deliberately NOT the work-entity classifier. Two id families fail for
        // the same reason and a shared code would send whoever greps it to the
        // wrong router.
        failure_mode: PLATFORM_RECORD_FAILURE_MODES[error.code],
      });
    }
    throw error;
  }

  // D-410 slice 6 — a lookup of the sender's own records takes the query Recued writes from the sender; the model's
  // own query, whatever it named, is dropped (§6, §15.4).
  if (reachRead?.verdict === 'lookup') {
    effectiveArgs = { ...effectiveArgs, [reachRead.lookup.query_arg]: reachRead.lookup.query(reachRead.sender) };
  }

  auditArgHash = auditCanonicalArgHash(
    effectiveArgs,
    manifest.operations?.[call.operation_id]?.hash_exclude_args,
  );

  // ── closed request schema ── opt-in curated operations reject malformed,
  // missing, or undeclared args before an approval pause/session-grant match
  // can confer authority and before any provider boundary is crossed.
  const op = declaredOp;
  const requestSchemaViolation = closedRequestSchemaViolation(
    op?.request_schema,
    effectiveArgs,
  );
  if (requestSchemaViolation !== null) {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'request_schema_violation',
    });
    // `BAD_INPUT`: the caller sent arguments this op cannot take, which a retry
    // of the same call will not change.
    throw codedError(
      `D-165 gateway: operation '${resolution.operation_id}' arguments violate `
      + `its closed request schema: ${requestSchemaViolation}.`,
      'BAD_INPUT',
    );
  }

  // ── path-scope ── (D-165 P3.path-picker, Slice 3b) when the dispatched
  // operation pins the call to a sub-resource of the connection
  // (`OperationSpec.path_scope`), enforce it on BOTH the auto-`admit` and the
  // `ask` paths — placed AFTER the deny gate but BEFORE the `ask` pause so an
  // out-of-scope call is rejected WITHOUT prompting the user to approve it (the
  // path check is independent of, and stricter than, the approval gate). The
  // connection's permission boundary (`subresource_path`) is a
  // CONNECTION-RECORD attribute resolved via `ctx.connectionSubresourcePath-
  // Resolver`; absent (unscoped connection / no store wired) it canonicalizes
  // to `/` — whole-account, the pre-path-picker default, so path scope only
  // ever RESTRICTS a connection that carries a `subresource_path`. The target
  // is derived from the SAME decoded `args` the dispatch consumes
  // (`effectiveArgs`), so a transport that percent-decodes args cannot
  // reopen the literal-dot traversal bypass `checkPathScope` closes (Slice 3a).
  // The op is looked up by the SHORT key (`call.operation_id` — the `operations`
  // map key), the same key the policy + binding lookups use. A violation audits
  // `path_scope_violation` carrying both canonical paths + the template
  // (spec `:933`), then fails the step.
  if (op?.path_scope) {
    const subresourcePath = await ctx.connectionSubresourcePathResolver?.(
      call.connection_name,
    );
    throwIfRunKilled(ctx);
    const ps = checkPathScope(op.path_scope, effectiveArgs, subresourcePath);
    if (!ps.ok) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: 'path_scope_violation',
        path_scope: {
          policy: op.path_scope.policy,
          connection_path: ps.connection_path,
          ...(ps.target_path !== undefined ? { target_path: ps.target_path } : {}),
          ...(op.path_scope.target_path_template !== undefined
            ? { template: op.path_scope.target_path_template }
            : {}),
          ...(ps.reason !== undefined ? { reason: ps.reason } : {}),
        },
      });
      throw pathScopeError(call, resolution, ps);
    }
  }

  // ── connection scope ── (D-320 audit) the governing contract's list of
  // connections, checked here too, before the `ask`: the admission probe refuses
  // such a call only as it dispatches, so a write would first be held for the
  // owner's approval and then refused. Names no connection: the caller may not be
  // the owner (ruling 12).
  if (call.connection_name && ctx.admitsConnection?.(call.connection_name) === false) {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'connection_not_in_scope',
    });
    throw codedError(
      `D-165 gateway: operation '${resolution.operation_id}' did not run: `
        + `${CONNECTION_NOT_ADMITTED_DETAIL} (connection_not_in_scope).`,
      'NOT_AUTHORIZED',
    );
  }

  // ── the caller's grant ── (D-346 follow-up, 2026-11-08) the per-call admission's
  // grant check, made here too, before the `ask`: that admission refuses an action
  // switched off for its caller only as it dispatches, so the owner was first asked to
  // approve a write that was then refused. The refusal is the admission's own, its code
  // (`RECIPE_POLICY_DENIED`, the commit gateway's) and its words (the owner reads where to
  // turn it on; any other contract, that it is not available), only earlier: a door whose
  // contract changed mid-run (`webhook-door-replaced-mid-run`) reads the same either way.
  // A paused server (D-188) is refused here too, the owner's ruling of the same day:
  // nothing new is asked during a pause, so a caller the pause stops is not held for an
  // approval that could only end in the admission's `server_paused`.
  const refusal = ctx.operationRefusal?.(slug, call.operation_id);
  if (refusal !== undefined) {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: refusal.code === 'server_paused' ? 'server_paused' : 'operation_not_granted',
    });
    throw codedError(refusal.message, 'RECIPE_POLICY_DENIED');
  }

  // ── ask ── pause for preflight approval (D-157 Flow 2), unless the
  // user already approved this boundary crossing and the run is resuming
  // at this gated step. No per-call audit row on a pause — the call has
  // not happened; it audits when it actually executes after resume.
  //
  // D-165 follow-on (op-identity binding): on a FRESH run `preflight_admitted`
  // is absent, so an `ask` raises the normal pause. On RESUME the engine sets
  // `preflight_admitted` + `preflight_approved_target` on the gated step —
  // but the prior approval is honored ONLY when the re-resolved
  // (ingredient_slug, operation_id, connection_name) STILL matches what the
  // user approved. `connection_name` is engine-resolved from the step's
  // `connection` field (a `{{config.*}}` / `{{ref}}` that can resolve to a
  // DIFFERENT connection if config changed while paused), and a re-authored
  // recipe can change the operation literal at the same step id — either
  // drift would otherwise let an approval for connection/operation A admit a
  // now-resolved B. On a mismatch (or an absent target — a legacy / bare
  // pause), `resumeApproved` is false and we re-raise with the CURRENT
  // identity, minting a fresh checkpoint + ask for the drifted call (fail
  // closed). A re-raised pause writes no audit row here (the call has not
  // happened); it audits when it actually executes after the new approval.
  // D-173 N.5 §3 — approve-with-edits reconciliation lives at the EXACT-MATCH
  // guard below, deliberately WITHOUT a special-case engine branch. When the
  // admin-only `reception.inbox.approve` rpc approves-with-edits it
  // (re)computes `approved_target` FROM THE MERGED ARGS at approve time and
  // writes that recomputed identity onto `Checkpoint.approved_target`
  // (alongside `arg_overrides`). Both flow through the already-wired channel
  // (`buildResumeInputs` → `internal.resume_from` → `ctx.resumeFrom` →
  // `StepMeta.preflight_approved_target`), so the dispatch's re-resolved
  // `(slug, operation_id, connection_name)` — which reflects the merge,
  // applied in `runIngredient` BEFORE `resolveCatalogConnection` — is
  // verified against the recomputed target by the SAME `catalogTargetMatches`
  // call. The human consciously chose the target, so the recomputed value
  // matches and the call admits; the drift guard stays at FULL strength on
  // EVERY path (an edited resume whose `approved_target` does NOT match the
  // re-resolved identity — e.g. an independent `{{config.*}}` connection that
  // drifted out from under the approval — still re-asks, fail closed). This
  // is why N.5 §3 is sound and NOT an approval-bypass: the recompute is an
  // approve-time act of the same admin, not an engine relaxation.
  // D-177 catalog-gate loop — the action-identity hashes for a session-grant
  // match / mint, computed LAZILY (only the ask-branch + the resume mint need
  // them) and ONCE. Basis: the RESOLVED operation `args` (the same object the
  // dispatch consumes), projected to JSON wire form, with the op's
  // `hash_exclude_args` removed — a SELF-CONSISTENT basis (the gate hashes the
  // same way at mint and at match, so a grant provably matches its own
  // repeat). Fail-closed to undefined on a non-canonicalizable payload: no
  // hashes ⇒ no grant match and no mint, so the op holds as today. Op `args`
  // are the operation payload, NOT auth — the connection adapter resolves
  // `{{vault.*}}` at dispatch, so the basis is secret-free (and the strict
  // recipe validator rejects recipe-authored `{{vault.*}}` refs outright —
  // codex); a runtime-opaque arg that happened to carry a secret would only
  // re-ask on rotation (conservative), never leak (the hash is one-way).
  //
  // Known residue (codex, expected behavior): the grant pins the recipe
  // (`recipe_hash`) + operation_id + arg shape + payload, but NOT the catalog
  // manifest's wire BINDING for the operation (method/path live in the
  // manifest, not the recipe). A manifest UPGRADE that re-points an op's
  // binding is a curated, user-initiated trust event (the catalog publisher's,
  // installed by the user — not a model/agent re-aim), analogous to a recipe
  // edit; with a short-TTL session grant the practical window is negligible.
  // Recipes that pin `ingredient_version` re-ask on upgrade via `recipe_hash`.
  let catalogHashes: ArgHashes | undefined;
  // The projected wire form of the op args, memoized alongside the hashes —
  // the batch-ask member preview basis (N.10 items rendering). Set only when
  // hashing succeeded (a non-canonicalizable payload is never a batch member).
  let catalogProjectedArgs: Record<string, unknown> | undefined;
  let catalogHashesComputed = false;
  const getCatalogHashes = (): ArgHashes | undefined => {
    if (!catalogHashesComputed) {
      catalogHashesComputed = true;
      try {
        const projected = projectResolvedArgs(effectiveArgs);
        catalogHashes = canonicalArgHash(
          projected,
          op?.hash_exclude_args ? { excludePaths: op.hash_exclude_args } : {},
        );
        catalogProjectedArgs = projected;
      } catch {
        catalogHashes = undefined;
      }
    }
    return catalogHashes;
  };

  // D-177 catalog open mode (N.11) — the dispatch's open projection, computed
  // lazily at most once and only where an ask path needs it (the fire-hash
  // for the match, the raise preview, the open resume mint); admit/deny never
  // pay the walk. Gated on the host hook + the hashes (a dispatch that can't
  // canonicalize can neither match nor mint an open grant). The hook is
  // synchronous by contract, so callers inside the await-free match → consume
  // span stay await-free. `undefined` is memoized too (a refused walk is
  // refused for the whole dispatch).
  let openProjectionMemo: OpenProjectionComputation | undefined;
  let openProjectionComputed = false;
  const openProjectionOnce = (): OpenProjectionComputation | undefined => {
    if (!openProjectionComputed) {
      openProjectionComputed = true;
      if (
        ctx.catalogSessionGrants?.resolveOpenProjection !== undefined
        && getCatalogHashes() !== undefined
      ) {
        try {
          openProjectionMemo = ctx.catalogSessionGrants.resolveOpenProjection({
            ingredient_slug: slug,
            operation_id: resolution.operation_id,
            args: effectiveArgs,
            ...(stepMeta?.step_id !== undefined && stepMeta.step_id !== ''
              ? { gated_step_id: stepMeta.step_id }
              : {}),
          });
        } catch {
          openProjectionMemo = undefined; // fail closed — never a dispatch dependency
        }
      }
    }
    return openProjectionMemo;
  };

  // D-177 N.11 rule 5 (slice D) — the dispatch's canonical email destinations
  // for the `'scoped'` grant arm: the op's resolved args walked over its N.2
  // authority set (`collectOperationAuthorityPaths`), v1 email shape only
  // (5.i.3 — a non-email authority value supplies nothing and the scoped arm
  // fails closed to ask). Lazy + memoized like the open walk; only ask-branch
  // paths pay it. The op + connection axes are structurally bound by the
  // grant scope, so only the destination values need containment (5.d).
  let scopedDestinationsMemo: string[] | undefined;
  let scopedDestinationsComputed = false;
  const scopedDestinationsOnce = (): string[] | undefined => {
    if (!scopedDestinationsComputed) {
      scopedDestinationsComputed = true;
      if (op !== undefined) {
        try {
          scopedDestinationsMemo = extractScopedDestinationEmails(
            effectiveArgs,
            // D-177 N.2 — same authority set the publish validator + open walk
            // use (path-template target ids included; one source of truth).
            collectOperationAuthorityPaths(op, operationPathTemplate(manifest, call.operation_id)),
          );
        } catch {
          scopedDestinationsMemo = undefined; // fail closed — never a dispatch dependency
        }
      }
    }
    return scopedDestinationsMemo;
  };

  // D-217 slice 2b-ii-β2 — the walk descriptor, built ONCE and BEFORE the gate.
  //
  // ⛔ **The order is the requirement, not a convenience.** § 6.1 says the
  // amplification bound must be visible to the reviewer BEFORE approving, and
  // the gate below runs well ahead of the dispatch-input build — so a walk
  // computed at dispatch time could not have reached the ask at all. Computed
  // here, ONE object serves both: the ask states this `count`, and the dispatch
  // input carries this same object. Two derivations would agree right up until
  // one of them changed.
  //
  // ⚠ A second consequence worth keeping: the § 8a predicate re-check and the
  // over-ceiling refusal now happen BEFORE the owner is asked. Refusing a walk
  // that cannot run is better than asking someone to approve it first.
  //
  // ⚠ Costs one metadata read (no decrypt) on a chunked op that the gate may
  // then deny. That is the right trade — the size is part of what the denial
  // decision is about.
  const chunkedBinding = manifest.surfaces?.api?.executes?.[call.operation_id];
  const chunkedWalk = chunkedBinding !== undefined
    ? await buildChunkedUploadWalk(
        chunkedBinding, effectiveArgs, ctx, resolution.operation_id,
      )
    : undefined;
  throwIfRunKilled(ctx);

  /** Raise the catalog operation's preflight-approval hold — the original
   *  `ask` pause, factored so the failed-consume / failed-claim fallbacks
   *  re-raise the identical signal (fail closed). Attaches the action-
   *  identity hashes + the (size-capped) projected-args preview so the host
   *  can register the hold as a batch-ask member (N.10), and the open
   *  preview when the walk classified this dispatch — PRESENCE upgrades the
   *  host's `allow_session` offer to `grant_mode: 'open'` (N.11), exactly
   *  the commit Gateway's raise contract. All lazy + memoized; a fallback
   *  re-raise recomputes nothing. */
  let resourceReview = stepMeta?.resource_review || (resolution.verdict === 'ask' && stepMeta?.preflight_admitted === true)
    ? captureResourceReview(ctx.resourceReview, slug,
    { operation: call.operation_id, args: effectiveArgs }, stepMeta?.resource_review,
    stepMeta?.preflight_admitted === true) : undefined;
  const raiseCatalogAsk = (): never => {
    resourceReview ??= captureResourceReview(ctx.resourceReview, slug,
      { operation: call.operation_id, args: effectiveArgs }, undefined,
      stepMeta?.preflight_admitted === true);
    const hashes = getCatalogHashes();
    const openPreview = openProjectionOnce()?.preview;
    throw new PreflightRequiredSignal(
      `catalog operation '${resolution.operation_id}' requires approval `
        + `(risk_tier='${resolution.effective_risk_tier}') on connection `
        + `'${call.connection_name}'`,
      {
        ...(resourceReview ? { resource_review: resourceReview } : {}),
        tool_slug: resolution.operation_id,
        risk_tier: resolution.effective_risk_tier,
        // No `reason` — `approve <tier> operation '<op_id>'` restated the
        // two fields beside it, so the ask body rendered the same facts
        // twice and the word "Reason:" promised an explanation that never
        // came. The ask names the operation and what its tier means; a
        // `reason` is for a policy decision that has something to ADD.
        // D-410 ruling 18 — which a lift the AI's second confirmation kept
        // closed has: why the owner is asked after all.
        ...(aiWithheldReason !== undefined ? { reason: aiWithheldReason } : {}),
        // op-identity binding — the resolved triple the host persists on
        // `Checkpoint.approved_target` for resume-time re-verification.
        ingredient_slug: slug,
        operation_id: resolution.operation_id,
        connection_name: call.connection_name,
        ...(hashes !== undefined
          ? {
              arg_shape_hash: hashes.arg_shape_hash,
              canonical_payload_hash: hashes.canonical_payload_hash,
            }
          : {}),
        // Byte-accurate cap (mirrors the commit Gateway): the budget is
        // durable-row bytes, not UTF-16 code units; past it, how each of its
        // long values begins. Secret-free by
        // construction — op args are payload, not auth (the connection
        // adapter resolves `{{vault.*}}` at dispatch; the strict recipe
        // validator rejects recipe-authored vault refs outright).
        ...(hashes !== undefined && catalogProjectedArgs !== undefined ? heldArgsPreview(catalogProjectedArgs, undefined, resolution.operation_id) : {}),
        ...(openPreview !== undefined
          ? { open_projection_preview: openPreview }
          : {}),
        // D-217 § 6.1 — a chunked upload is the one gated call where ONE
        // approval buys MANY requests. Read off the SAME descriptor the
        // dispatch input will carry, so the number the owner is shown is the
        // number the adapter is pinned to.
        ...(chunkedWalk !== undefined
          ? {
              egress_bound: {
                requests: chunkedWalk.request_bound,
                total_bytes: chunkedWalk.total_bytes,
              },
            }
          : {}),
        ...(ownerOverrideOffer !== undefined
          ? { owner_override_offer: ownerOverrideOffer }
          : {}),
        ...(resolution.approval_clamped_from !== undefined
          ? { approval_clamped_from: resolution.approval_clamped_from }
          : {}),
        authorization_provenance: resolution.authorization_provenance,
        // D-410 slice 8 — inside an AI automation, the rows its ask shows (its case, the action and its rank, its grid,
        // a payout's sums), which the host records on the hold: a pack op held here says why it asks.
        ...(resolution.grid !== undefined && aiAutomationOf(ctx.execution_source) !== undefined
          ? { ai_automation_rows: aiAutomationAskRows(resolution.grid,
            { inCase: aiAutomationOf(ctx.execution_source)?.case_id !== undefined }) }
          : {}),
      },
    );
  };

  const reviewedApproved = ctx.reviewedExecution ? await ctx.reviewedExecution.catalogApproved({ slug, operation_id: resolution.operation_id,
    connection_name: call.connection_name, stepMeta }) : false;
  if (reviewedApproved) {
    const retainedReview = ctx.reviewedExecution?.catalogResourceReview?.({ slug, operation_id: resolution.operation_id,
      connection_name: call.connection_name, stepMeta });
    if (retainedReview) resourceReview = captureResourceReview(ctx.resourceReview, slug,
      { operation: call.operation_id, args: effectiveArgs }, retainedReview);
  }
  const resumeApproved =
    !reviewedApproved && stepMeta?.preflight_admitted === true
    && catalogTargetMatches(
      stepMeta.preflight_approved_target,
      slug,
      resolution.operation_id,
      call.connection_name,
    );
  if (ctx.resumeFrom?.approval_recovery && stepMeta?.step_id === ctx.resumeFrom.gated_step_id && !resumeApproved) {
    throw codedError('The held operation or its account changed after approval was requested.', 'RECIPE_VALIDATION_FAILED');
  }

  // D-177 catalog-gate loop — set when the ask-branch matched a live session
  // grant: the dispatch is grant-admitted and the gate CONSUMES one use at the
  // proceed point below (a failed consume re-raises the hold — fail closed).
  let grantAdmitContractId: string | undefined;
  // D-348 — the request's rule that admitted the call, for the commit its local change writes.
  let chainRuleAdmitted: string | undefined;
  // D-177 catalog open mode — the fire hash the matched grant was evaluated
  // against, kept so the proceed-point consume store-verifies an `'open'`
  // consumption against the same recomputation (defense in depth).
  let grantAdmitOpenHash: string | undefined;
  // Slice D — the destinations a `'scoped'` match was evaluated against, kept
  // so the proceed-point consume RE-VERIFIES the same containment (5.a).
  let grantAdmitDestinations: ReadonlyArray<string> | undefined;
  // D-207 follow-on — the door's owner-CONFIRMED standing closure. Read on the
  // ask branch only, BEFORE the session-grant lookup: if the owner already said
  // "this door may do exactly these ops" at bind, a grant is a second answer to
  // a question they have answered. Absent field / other contract / tier above
  // `write` / op not in the closure ⇒ false, and everything below runs as
  // before.
  const standingAdmit =
    resolution.verdict === 'ask'
    && !reviewedApproved
    && !resumeApproved
    && standingClosureAdmits(
      ctx.contract_snapshot,
      ctx.execution_source,
      resolution.operation_id,
      resolution.effective_risk_tier,
      resolution.authorization_provenance.lift_reason,
    );

  const localAutomationPermit = resolution.verdict === 'ask' && !reviewedApproved && !resumeApproved && !standingAdmit
    ? ctx.resourceReview?.localAutomation?.authorize({ slug, input: { operation: call.operation_id, args: effectiveArgs },
      risk_tier: resolution.effective_risk_tier, provenance: resolution.authorization_provenance }) : undefined;
  if (localAutomationPermit) resourceReview ??= captureResourceReview(ctx.resourceReview, slug,
    { operation: call.operation_id, args: effectiveArgs });
  if (resolution.verdict === 'ask' && !reviewedApproved && !resumeApproved && !standingAdmit && !localAutomationPermit) {
    // Consult a live session grant before raising (N.4, ask-branch only): a
    // match ADMITS the dispatch instead of pausing. Gated on a grantable tier
    // (read / write / admin) and the hashes (a non-canonicalizable payload can't
    // grant-match). A throwing match is a no-match (hold — fail closed). The
    // host's `match` adds the run's channel / actor / session + recipe
    // identity to the per-op envelope.
    const hashes = getCatalogHashes();
    let grantId: string | null = null;
    let fireOpenHash: string | undefined;
    let fireDestinations: string[] | undefined;
    if (
      ctx.catalogSessionGrants !== undefined
      && hashes !== undefined
      && isSessionGrantableTier(resolution.effective_risk_tier)
      // A review the owner gives each time, and an AI automation's cell asking (D-410 slice 1a, §15.2), take no
      // session grant. This gate made no review lift before D-410, so nothing it held before is affected.
      && !reviewedEachTime(resolution.authorization_provenance.lift_reason)
    ) {
      // D-177 catalog open mode — the fire's recomputed projection hash,
      // computed BEFORE the lookup so an `'open'` grant can be matched (the
      // N.4 open arm fails closed without it); a refused walk supplies
      // nothing and only exact/batch rows remain matchable. Synchronous
      // (hook contract), so the match → consume span stays await-free.
      fireOpenHash = openProjectionOnce()?.pinned_projection_hash;
      // Slice D — the scoped arm's destination tokens, computed before the
      // lookup (the N.4 scoped arm fails closed without them). The host's
      // `match` closure pairs them with the per-session forwarded-sender
      // candidate index (5.d).
      fireDestinations = scopedDestinationsOnce();
      try {
        grantId = ctx.catalogSessionGrants.match({
          ingredient_slug: slug,
          operation_id: resolution.operation_id,
          ...(call.connection_name ? { connection_name: call.connection_name } : {}),
          risk_tier: resolution.effective_risk_tier as RiskTier,
          pre_lift_approval:
            resolution.authorization_provenance.pre_lift_approval,
          arg_shape_hash: hashes.arg_shape_hash,
          canonical_payload_hash: hashes.canonical_payload_hash,
          ...(fireOpenHash !== undefined
            ? { open_pinned_projection_hash: fireOpenHash }
            : {}),
          ...(fireDestinations !== undefined
            ? { destination_emails: fireDestinations }
            : {}),
        });
      } catch {
        grantId = null;
      }
    }
    // D-341 slice B1 — a catalog op the run's trigger was pre-approved for goes ahead without
    // asking: the host names the trigger, the recipe version and the step's own op from the run,
    // checks the op is this call's, and spends a use. As at the commit gateway: never destructive,
    // never past the owner's `always`, and only for the hold the run's own ceiling makes: a review
    // an op always gets (a send, a proposal, a quote, a payment, a quality check) is never waived.
    let triggerPreapprovalId: string | null = null;
    const provenance = resolution.authorization_provenance;
    if (
      grantId === null
      && ctx.triggerPreapprovals !== undefined
      && resolution.effective_risk_tier !== 'destructive'
      && provenance.lift_reason === undefined
      && (provenance.pre_lift_approval === 'never' || provenance.pre_lift_approval === 'ask')
    ) {
      try {
        triggerPreapprovalId = ctx.triggerPreapprovals.admit({
          slug,
          operation_id: resolution.operation_id,
          ...(stepMeta?.step_id ? { step_id: stepMeta.step_id } : {}),
          risk_tier: resolution.effective_risk_tier as RiskTier,
        });
      } catch {
        triggerPreapprovalId = null; // fail closed — the ask stands
      }
    }
    // D-348 slice 5 — a catalog op on the rule the owner accepted for the request its run was made
    // for goes ahead without asking, where a chain may stand in (`chainMayStandIn`, the check its
    // evidence makes too); the host spends a use. Slice 6 — a delete too, which the host lets
    // through only for the record its operation names (`record_id_arg`) when a read of the same
    // run, pack, account and kind of record found it (`found`, Q7).
    let chainRuleId: string | null = null;
    if (
      grantId === null
      && triggerPreapprovalId === null
      && ctx.chainRules !== undefined
      && chainMayStandIn({ slug, risk_tier: resolution.effective_risk_tier, provenance, args: effectiveArgs })
    ) {
      try {
        const recordArg = resolution.effective_risk_tier === 'destructive'
          ? manifest.operations?.[call.operation_id]?.record_id_arg : undefined;
        const record = recordArg !== undefined ? effectiveArgs[recordArg] : undefined;
        chainRuleId = ctx.chainRules.admit({
          slug,
          operation_id: resolution.operation_id,
          operation_key: call.operation_id,
          ...(call.connection_name ? { connection_name: call.connection_name } : {}),
          risk_tier: resolution.effective_risk_tier as RiskTier,
          args: effectiveArgs,
          ...((typeof record === 'string' && record.length > 0) || (typeof record === 'number' && Number.isFinite(record))
            ? { record_id: String(record) } : {}),
        });
      } catch {
        chainRuleId = null; // fail closed — the ask stands
      }
    }
    // D-339 slice 12a — a read its op holds at `always` (a Body's numbers) goes ahead without asking
    // when the owner lets this run's caller make it: their chats' "Allow" on a Body's page. Only that
    // hold: not one a review lifted, not one the run's ceiling raised. The host answers from the run.
    let heldReadAdmitted = false;
    if (
      grantId === null
      && triggerPreapprovalId === null
      && chainRuleId === null
      && ctx.heldReads !== undefined
      && resolution.effective_risk_tier === 'read'
      && declaredOp?.risk_tier === 'read'
      && declaredOp.approval === 'always'
      && provenance.lift_reason === undefined
      && provenance.pre_lift_approval === 'always'
    ) {
      try {
        heldReadAdmitted = ctx.heldReads.admit({ slug, operation_id: resolution.operation_id }) === true;
      } catch {
        heldReadAdmitted = false; // fail closed — the ask stands
      }
    }
    if (grantId === null && triggerPreapprovalId === null && chainRuleId === null && !heldReadAdmitted) raiseCatalogAsk();
    // Let through by a standing permission, it runs under a review of its change as an approved
    // call does, so it keeps a receipt and can be undone. Only a local change has one to capture.
    resourceReview ??= captureResourceReview(ctx.resourceReview, slug,
      { operation: call.operation_id, args: effectiveArgs }, undefined, false);
    // `raiseCatalogAsk` threw on null; the `?? undefined` only satisfies the
    // type-narrowing (grantId is a non-null string past the guard).
    grantAdmitContractId = grantId ?? undefined;
    chainRuleAdmitted = chainRuleId ?? undefined;
    grantAdmitOpenHash = fireOpenHash;
    grantAdmitDestinations = fireDestinations;
  }
  if (admitted !== undefined && resolution.effective_risk_tier === 'read') {
    admitted.args = effectiveArgs;
    admitted.operation_key = call.operation_id;
    if (call.connection_name) admitted.connection_name = call.connection_name;
  }

  // ── admit (or resumed-admitted) ── execute via direct surface dispatch,
  // audit the outcome on both branches.
  //
  // D-165 RUNTIME — the gate has resolved risk/grant/approval on the catalog
  // operation; it now performs the IO by translating the operation's REST
  // surface binding into connection-api wire params (method + path + static
  // query/headers from the binding; body + path-param values from the caller's
  // `args`) and dispatching the catalog ingredient (`kind: 'connection'`)
  // under its OWN slug. The executor routes by kind through the connection
  // adapter and does NOT re-enter this catalog branch (catalog-form detection
  // lives in `runStep`, upstream of `ctx.ingredientExecutor`) — no wrapper
  // hop, no double-gate. The catalog ingredient is itself `risk_tier: read`,
  // so the downstream adapter gate is a no-op and this gate stays the sole
  // authority. The audit attributes to the CATALOG ingredient (`slug`).
  //
  // The binding lookup is keyed by the SHORT operation key (`call.operation_id`
  // — e.g. `deal.read`), the same key `operations` + `executes` share. REST and
  // GraphQL bindings translate to a connection-api HTTP call; `cli_invocation`
  // bindings translate to the server's shell-free CLI executor. Missing or
  // non-synchronous bindings fail CLOSED: the runtime refuses to call an
  // operation it cannot translate (Invariant 4).
  const binding = manifest.surfaces?.api?.executes?.[call.operation_id];
  const connectorBinding = manifest.surfaces?.connector?.executes?.[call.operation_id];
  // D-192 Gate E′ Gap 4a — dispatch through the transport protocol registry (the
  // per-`OperationBinding.kind` executor seam), not an inline kind-ternary. REST
  // + non-subscription GraphQL have entries; a realtime subscription kind (or a
  // graphql `subscription`) resolves no executor / `producesDispatch` false →
  // `execInput` undefined → fail closed `unsupported_binding_kind` below.
  const protocolEx = protocolExecutorFor(binding);
  let dispatchArgs = effectiveArgs;
  let execInput = describeCatalogApiDispatch(manifest, call.operation_id, dispatchArgs, connectionName)?.input;
  // D-217 slice 2b-ii-β2 — attach the walk built above (before the gate, so the
  // ask could state its bound). The SAME object the owner's approval was
  // rendered from, applied BEFORE `authorityExecInput` is captured so it is part
  // of what gets hashed and persisted rather than a rider added afterwards.
  if (execInput !== undefined && chunkedWalk !== undefined) {
    execInput[CHUNKED_UPLOAD_WIRE_WALK_KEY] = chunkedWalk;
  }
  const authorityExecInput = execInput;
  const cliBinding: CliMethodBinding | undefined =
    execInput === undefined && connectorBinding?.kind === 'cli_invocation'
      ? connectorBinding
      : undefined;
  if (!execInput && !cliBinding && !recordsBinding) {
    const failure_mode =
      binding || connectorBinding || rawRecordsBinding ? 'unsupported_binding_kind' : 'no_api_binding';
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode,
    });
    // `BAD_INPUT`: the step named an operation it cannot run, and running it
    // again changes nothing. (The publish-time validator refuses an unwired
    // operation in a catalog with an `api` surface; a connector-only catalog
    // is exempt there, so this is its only check.)
    throw codedError(cannotRunSentence(resolution.operation_id, failure_mode, binding), 'BAD_INPUT');
  }
  if (cliBinding && !ctx.cliInvocationExecutor) {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'no_cli_executor',
    });
    throw new Error(
      `D-165 gateway: operation '${resolution.operation_id}' on connection `
        + `'${call.connection_name}' has a cli_invocation binding but no CLI executor is wired `
        + `(no_cli_executor).`,
    );
  }
  if (isLocalRecipeOp && !ctx.localRecipeInvoker) {
    throw new Error(
      `D-232 local recipe operation '${call.operation_id}' has no localRecipeInvoker.`,
    );
  }
  if (recordsBinding && !ctx.recordsOperationExecutor) {
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'no_records_executor',
    });
    throw new Error(
      `D-221 Records operation '${resolution.operation_id}' has no local executor (no_records_executor).`,
    );
  }

  // Mark the dispatch trusted so the executor skips its D-112 locked-key strip
  // for the binding's `method` (the gateway already filtered the recipe args).
  // D-177 P1b — thread the SHORT operation key (the `operations` map index)
  // alongside: the surface-dispatch wire input carries no `operation` field,
  // and the downstream commit Gateway needs the op row to resolve the op-level
  // `hash_exclude_args` for the call's canonical payload hash. Same trust
  // story as `surface_dispatch` (engine-set only, never copied from recipe
  // JSON; honored downstream only when `surface_dispatch` is set). `stepMeta`
  // is otherwise UNCHANGED — dispatch is under the catalog's own slug (no
  // delegate re-point), so a resume `preflight_approved_target` already names
  // this `slug` and the downstream commit gateway's slug-bound admission
  // matches. (An undefined `stepMeta` — unit harnesses — needs no flag: their
  // stub executors don't strip.)
  const surfaceMeta: StepMeta | undefined = stepMeta
    ? { ...stepMeta, surface_dispatch: true, surface_operation_key: call.operation_id,
      surface_risk_tier: resolution.effective_risk_tier as RiskTier,
      ...(binding && protocolEx?.refused
        ? { surface_refused: (answer: unknown) => protocolEx.refused!(answer, binding, resolution.effective_risk_tier) } : {}),
      ...(binding?.kind === 'mcp' ? { surface_mcp_binding: binding } : {}) }
    : stepMeta;
  let providerSurfaceMeta = surfaceMeta;

  // D-177 catalog-gate loop — mint on a resume-admitted `allow_session` answer
  // (the marker the engine threaded onto the gated step). THIS dispatch's own
  // envelope is the D9 basis — the same hashes a future repeat is matched
  // against, so the grant provably matches itself. Exact and open modes mint
  // here: an `'open'` marker recomputes the projection from THIS resume
  // dispatch's own walk (the same closure future fires are matched with), and
  // a refused recompute — the op's `authority_args` opt-in withdrawn
  // mid-pause, a store mutated a walked root into an unclassifiable shape —
  // degrades to NO mint (fail closed; the human-approved resume proceeds
  // regardless). A `'batch'`/unknown-mode marker mints nothing here (the
  // batch grant is the coordinator's mint from the answered ask's member
  // snapshot — N.10). The tier the ask SHOWED must equal the resume tier (a
  // mid-pause re-classification mints nothing — the grant pins what was
  // approved). Best-effort: a refused / throwing mint never blocks the
  // approved dispatch. The downstream commit Gateway never double-mints: the
  // catalog ingredient dispatches read-tier, so its ask-branch (where its own
  // mint lives) never runs, and it strips the marker before the inner adapter.
  const markerMode = stepMeta?.preflight_session_grant?.grant_mode ?? 'exact';
  if (
    resumeApproved
    && stepMeta?.preflight_session_grant !== undefined
    && (markerMode === 'exact' || markerMode === 'open')
    && stepMeta.preflight_session_grant.risk_tier === resolution.effective_risk_tier
    && ctx.catalogSessionGrants?.mint !== undefined
    && isSessionGrantableTier(resolution.effective_risk_tier)
    && (
      resolution.authorization_provenance.pre_lift_approval === 'never'
      || resolution.authorization_provenance.pre_lift_approval === 'ask'
    )
  ) {
    const hashes = getCatalogHashes();
    const openComputation = markerMode === 'open' ? openProjectionOnce() : undefined;
    if (hashes !== undefined && (markerMode === 'exact' || openComputation !== undefined)) {
      try {
        ctx.catalogSessionGrants.mint({
          ingredient_slug: slug,
          operation_id: resolution.operation_id,
          ...(call.connection_name ? { connection_name: call.connection_name } : {}),
          risk_tier: resolution.effective_risk_tier as RiskTier,
          pre_lift_approval:
            resolution.authorization_provenance.pre_lift_approval,
          arg_shape_hash: hashes.arg_shape_hash,
          canonical_payload_hash: hashes.canonical_payload_hash,
          ttl_ms: stepMeta.preflight_session_grant.ttl_ms,
          max_uses: stepMeta.preflight_session_grant.max_uses,
          ...(markerMode === 'open' && openComputation !== undefined
            ? {
                grant_mode: 'open' as const,
                pinned_projection_hash: openComputation.pinned_projection_hash,
                open_projection: openComputation.projection,
              }
            : {}),
        });
      } catch {
        /* best-effort — the approval resumes regardless (N.5) */
      }
    }
  }

  // D-177 catalog batch (N.10) — a batch-approved RESUME carries the member-
  // claim marker: the upstream batched approval admits THIS dispatch, and the
  // named member must be atomically claimed at the proceed point (the claim
  // IS the consumption — N.4; an agent replay that claimed it first wins the
  // budget and this dispatch re-holds). Hash-verified against THIS dispatch's
  // envelope (a drifted resume re-asks, never spends the member); no hashes /
  // no hook / a throwing claim all re-raise — fail closed, the marker never
  // dispatches unclaimed. Gated on the `'ask'` verdict like the commit
  // Gateway's claim: a resume that re-evaluates to `'admit'` (policy loosened
  // mid-ask) needs no approval authority, so no member burns — the unclaimed
  // member stays absorbable.
  if (
    resolution.verdict === 'ask'
    && resumeApproved
    && stepMeta?.preflight_batch_claim !== undefined
  ) {
    let claimed = false;
    try {
      const hashes = getCatalogHashes();
      claimed =
        hashes !== undefined
        && ctx.catalogSessionGrants?.claimBatchMember !== undefined
        && ctx.catalogSessionGrants.claimBatchMember(
          stepMeta.preflight_batch_claim.contract_id,
          stepMeta.preflight_batch_claim.member_id,
          {
            arg_shape_hash: hashes.arg_shape_hash,
            canonical_payload_hash: hashes.canonical_payload_hash,
          },
        );
    } catch {
      claimed = false;
    }
    if (!claimed) raiseCatalogAsk();
  }

  // D-177 catalog-gate loop — consume the matched grant's use at the proceed
  // point, synchronously before dispatch. The store's transaction owns the
  // liveness check and spend across processes sharing SQLite. Exact-mode
  // consumption trusts the match's hash verification (same posture as the
  // commit Gateway). A `'batch'`-row consume atomically claims the member
  // the envelope hash selects; an `'open'`-row consume is store-verified against the
  // fire's recomputed projection hash (defense in depth). A failed / throwing
  // consume — the grant was revoked / expired / exhausted between match and
  // here — re-raises the hold: no use spent on a dead grant, no dispatch, no
  // audit row. Fail closed.
  //
  // Known residue (codex, theoretical): the catalog ingredient dispatches
  // read-tier downstream, which auto-admits at the commit Gateway in EVERY
  // baseline cell, so no second hold. A non-baseline cell/overlay that made
  // read-tier ASK (not expressible today — reads pass the gate, D7) could
  // re-hold the downstream read AFTER this consume spent a use — conservative
  // (a wasted use + a re-ask, never an unauthorized action), the same "use
  // burned on a subsequently-held dispatch" posture the commit Gateway carries.
  if (grantAdmitContractId !== undefined) {
    let consumed = false;
    try {
      const hashes = getCatalogHashes();
      consumed =
        hashes !== undefined
        && ctx.catalogSessionGrants !== undefined
        && ctx.catalogSessionGrants.consume(grantAdmitContractId, {
          canonical_payload_hash: hashes.canonical_payload_hash,
          ...(grantAdmitOpenHash !== undefined
            ? { pinned_projection_hash: grantAdmitOpenHash }
            : {}),
          // Slice D — the scoped arm's containment is RE-VERIFIED at the
          // store (5.a); the host closure pairs these with the live sender
          // candidate index.
          ...(grantAdmitDestinations !== undefined
            ? { destination_emails: grantAdmitDestinations }
            : {}),
          // D-177 N.15 — the op the match named; a `'kind'` row re-verifies it.
          operation_id: resolution.operation_id,
        });
    } catch {
      consumed = false;
    }
    if (!consumed) raiseCatalogAsk();
  }

  // D-410 ruling 16 — EACH PIECE OF EVIDENCE VOUCHES ONCE (§3.8): bound to this action now, after every grant,
  // approval and ask, just before it runs. Another action that took it since this call was checked refuses it here.
  for (const piece of ownerEvidence) {
    let claimed = false;
    try {
      claimed = ctx.ownerCheckEvidence?.claim({ source: piece.source, evidence_id: piece.evidence_id, action: ownerCheckAction(),
        ingredient_id: slug, operation_id: qualifiedOpId, check_id: piece.check.check_id }) === true;
    } catch { claimed = false; }
    if (claimed) continue;
    const from = (operationTerms ?? []).map((declaration) => declaration.settles?.from).find((source) => source !== undefined);
    const recordValue = from !== undefined && 'arg' in from ? argAtPath(originalArgs, from.arg) : undefined;
    const refusal = ownerCheckRefusal({ check: piece.check, verdict: ownerCheckUsedVerdict(piece.check), terms: operationTerms,
      ...(typeof recordValue === 'string' || typeof recordValue === 'number' ? { record_id: String(recordValue) } : {}) });
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'failed',
      failure_mode: 'term_refused',
      refusal,
      ...(ctx.run_id !== undefined ? { run_id: ctx.run_id } : {}),
      ...(ownerChecksAudit !== undefined ? { owner_checks: ownerChecksAudit } : {}),
    });
    throw Object.assign(codedError(`${refusal.words} ${refusal.fix}`, 'REFUSED_BY_RECORD'), { op_term_refusal: refusal });
  }

  // D-196 direct-MCP usage admission. This host hook is deliberately after
  // every catalog grant/approval check and grant consumption, but before the
  // first CLI/API dispatch action. A usage denial throws and crosses no
  // provider boundary; normal recipe contexts leave the hook absent.
  throwIfRunKilled(ctx);
  ctx.onCatalogDispatchProceed?.({
    ingredient_slug: slug,
    operation_id: resolution.operation_id,
    args: effectiveArgs,
    connection_name: call.connection_name,
  });

  const started = Date.now();
  // A failure inside the dispatch try emits ITS OWN specific-failure_mode audit
  // (e.g. graphql_error / no_file_ingestor) and sets this flag so the catch-all
  // below does not emit a SECOND generic `error` row for the same throw. An
  // unexpected executor throw leaves it false → the catch audits `error`.
  let failureAudited = false;
  let operationBoundDispatch: PreparedOperationBoundWebhookDispatch | undefined;
  let operationBoundFailurePhase: 'dispatch_preparation' | 'provider' =
    'dispatch_preparation';
  try {
    if (isLocalRecipeOp) {
      const target = localRecipeIdFor(manifest, call.operation_id);
      // ⛔ THE GUARD LIVES HERE, not in the recipe. The gateway is the single
      // dispatch boundary, so this is the only place a cycle CANNOT be authored
      // around. It runs AFTER the policy gate admitted — a refused cycle is a
      // substrate refusal, not a permission one, and conflating them would let
      // an owner "approve" their way into an infinite loop.
      assertNoRecipeCycle(target, ctx.heldRecipes);
      const result = await ctx.localRecipeInvoker!({
        recipe_id: target,
        args: effectiveArgs,
        held_recipes: extendHeldRecipes(ctx.heldRecipes, target),
        ...(stepMeta?.invocation_path ? { invocation_path: stepMeta.invocation_path } : {}),
      });
      throwIfRunKilled(ctx);
      // ⛔⛔ A NESTED RUN THAT PAUSED IS NOT A RESULT. `executeRecipe` RETURNS
      // on a preflight hold — `{success: false, errors: [], awaiting_approval}`
      // — it does not throw. Passing that object through as this step's value
      // makes the caller continue as though the callee finished, and because
      // BOTH error arrays are empty the parent then reports `success: true`
      // having done nothing. Refused loudly until nested pause/resume exists:
      // the caller's checkpoint would have to carry the callee's, and its
      // re-run would have to RESUME the callee rather than re-invoke it. A
      // wrong answer that announces itself beats a silent one.
      assertNestedRunCompleted(target, result);
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'success',
        duration_ms: Date.now() - started,
      });
      return result;
    }
    if (recordsBinding) {
      if (recordsPrincipal === null) {
        throw new Error(`D-221 Records operation '${resolution.operation_id}' has no derived execution principal.`);
      }
      const principal = recordsPrincipal;
      const executeRecords = (args: Record<string, unknown>): unknown => {
        const localDispatch = () => (ctx.resourceReview?.run.bind(ctx.resourceReview) ?? ((_r, f) => f()))(resourceReview, () => {
          const result = ctx.recordsOperationExecutor!({
            binding: recordsBinding,
            args,
            principal,
            ...(ctx.outputRecipeHash ? { recipe_digest: ctx.outputRecipeHash } : {}),
            ...(ctx.runAbortSignal ? { signal: ctx.runAbortSignal } : {}),
            ...(ctx.recordsMutationContext ?? {}),
          });
          // A write can commit and synchronously notify a sink that kills the
          // run. Retain that boundary before yielding or checking cancellation.
          if (reviewedApproved && resourceReview) ctx.reviewedExecution?.recordsMutationReturned?.({
            slug, operation_id: resolution.operation_id, connection_name: call.connection_name, stepMeta,
          });
          return result;
        });
        const dispatch = () => localAutomationPermit && ctx.resourceReview?.localAutomation
          ? ctx.resourceReview.localAutomation.run(localAutomationPermit, localDispatch) : localDispatch();
        return !reviewedApproved && resourceReview && ctx.localMutations
          ? ctx.localMutations.run({ slug, operation: resolution.operation_id,
              input: { operation: call.operation_id, args }, review: resourceReview,
              ...(stepMeta ? { stepMeta } : {}),
              ...(chainRuleAdmitted !== undefined ? { chain_rule_id: chainRuleAdmitted } : {}) }, dispatch)
          : dispatch();
      };
      // A step that says `pages: "all"` reads its search page by page (the
      // check above refused it on anything but a search); every other call
      // reaches the store once, exactly as before.
      const read: { result: unknown; pages_fetched?: number } = stepOptions?.pages === 'all'
        ? await readRecordsSearch(effectiveArgs, executeRecords, () => throwIfRunKilled(ctx))
        : { result: await executeRecords(effectiveArgs) };
      throwIfRunKilled(ctx);
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'success',
        duration_ms: Date.now() - started,
        ...(read.pages_fetched !== undefined ? { pages_fetched: read.pages_fetched } : {}),
      });
      stampLedger(effectiveArgs, read.result);
      return read.result;
    }
    const operationBound = op?.operation_bound_webhook;
    if (operationBound !== undefined) {
      if (op?.risk_tier === 'read') {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' cannot be read-tier.`,
        );
      }
      if (typeof op?.cache_ttl_ms === 'number' && op.cache_ttl_ms > 0) {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' cannot cache provider dispatch.`,
        );
      }
      if (binding?.kind !== 'rest' || cliBinding !== undefined) {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' requires a REST catalog binding.`,
        );
      }
      if (surfaceMeta === undefined || authorityExecInput === undefined) {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' requires trusted step metadata.`,
        );
      }
      if (!ctx.operationBoundWebhook) {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' has no trusted resolver.`,
        );
      }
      if (!ctx.operationBoundWebhookConsumer) {
        throw new Error(
          `D-201 operation-bound webhook '${operationBound.binding}' requires stored consumer provenance.`,
        );
      }
      const prepared = await ctx.operationBoundWebhook({
        consumer: ctx.operationBoundWebhookConsumer,
        ingredient_slug: slug,
        operation_id: call.operation_id,
        execution_binding: binding,
        logical_binding: operationBound.binding,
        intent: operationBound.intent,
        connection_name: connectionName,
        args: dispatchArgs,
      });
      throwIfRunKilled(ctx);
      if (!prepared
        || prepared.dispatch_args === null
        || typeof prepared.dispatch_args !== 'object'
        || Array.isArray(prepared.dispatch_args)
        || typeof prepared.validateDispatchInput !== 'function'
        || typeof prepared.projectResult !== 'function'
        || typeof prepared.projectError !== 'function') {
        throw new Error('D-201 operation-bound webhook resolver returned an invalid dispatch');
      }
      // Arm redaction before any code reads the injected dispatch graph. REST
      // lowering or a future protocol hook can throw, and its error must never
      // echo the canonical callback URL before the provider is reached.
      operationBoundDispatch = prepared;
      dispatchArgs = prepared.dispatch_args;
      providerSurfaceMeta = {
        ...surfaceMeta,
        surface_dispatch_authority_input: authorityExecInput,
        surface_dispatch_sensitive: true,
      };
      // Rebuild only after trusted injection. The Source-validated effective
      // args remain the request-schema, approval/grant-hash, and audit basis.
      execInput = protocolEx!.buildDispatchInput(binding, dispatchArgs, connectionName, manifest.operations?.[call.operation_id]);
      prepared.validateDispatchInput(execInput);
    }
    if (cliBinding) {
      const timeout_ms = catalogInvocationTimeoutMs(manifest, call.operation_id);
      // D-321 — the catalog's tested range and the probe that reads the
      // installed version travel together (the catalog validator refuses a
      // range without its probe); the executor checks them before it starts
      // anything. A catalog that declares no range is not probed (R5). Read
      // through `cliToolPolicyOfRuntime`, which checks a stored catalog's values
      // again: one that predates the catalog validator was never held to them.
      // …and where the owner gets the tool, for a refusal that it is not found.
      const { tool_version, tool_install } = cliToolPolicyOfRuntime(manifest.surfaces?.connector?.runtime);
      const result = await ctx.cliInvocationExecutor!({
        slug,
        operation_key: call.operation_id,
        operation_id: resolution.operation_id,
        binding: cliBinding,
        args: effectiveArgs,
        ...(tool_version !== undefined ? { tool_version } : {}),
        ...(tool_install !== undefined ? { tool_install } : {}),
        ...(timeout_ms !== undefined ? { timeout_ms } : {}),
        ...(ctx.runAbortSignal ? { signal: ctx.runAbortSignal } : {}),
        ...(stepMeta ? { stepMeta } : {}),
      });
      throwIfRunKilled(ctx);
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'success',
        duration_ms: Date.now() - started,
      });
      stampLedger(effectiveArgs, result);
      return result;
    }

    if (!execInput) {
      throw new Error(
        `D-165 gateway: operation '${resolution.operation_id}' had no API dispatch input after CLI dispatch narrowing.`,
      );
    }
    // `execInput` is defined ⇒ `protocolEx` + `binding` were both resolved above
    // (the only path that builds it); narrow for the type-checker + fail closed
    // if that invariant is ever violated (unreachable).
    if (protocolEx === undefined || binding === undefined) {
      throw new Error(
        `D-165 gateway: operation '${resolution.operation_id}' has a dispatch input but no protocol executor (unreachable).`,
      );
    }

    // D-192 Gate E′ Gap 4a — pre-dispatch protocol hook (rest read-tier page size).
    normalizeCatalogDispatchInput(lists, call.operation_id, execInput, resolution.effective_risk_tier);
    // A future protocol hook must not rewrite an adapter-owned callback field
    // after the initial catalog lowering check above.
    operationBoundDispatch?.validateDispatchInput(execInput);
    // A calendar read or approval can yield while the owner changes the
    // schedule. Check again here, including on a resumed approval.
    if (checkedBookingStart !== undefined && ctx.execution_source && aiAutomationOf(ctx.execution_source)) {
      const allowed = ctx.aiAutomationBookingAllowed?.(ctx.execution_source, checkedBookingStart);
      if (allowed === false || (allowed === undefined && aiAutomationTurnBookingOf(ctx.execution_source)?.allowed_days))
        throw codedError('Booking settings changed. Review the current availability before booking.', 'NOT_AUTHORIZED');
    }
    operationBoundFailurePhase = 'provider';

    const list = part === undefined ? undefined : listPagesOf({
      manifest: lists, operationKey: call.operation_id, riskTier: resolution.effective_risk_tier, firstExecInput: execInput,
      connectionName, connectionBaseUrl, allowLegacyDialect: binding.kind === 'rest', part,
    });
    const start = list?.partFrom(part?.at);
    if (admitted && start) {
      // D-437: retry only when the usual page would be smaller. A pack can already
      // request its maximum, and a continuation URL can carry its own page size.
      const size = declaredOp?.pagination?.page_size;
      admitted.larger_page = list?.largerLegacyPage === true || (size !== undefined && 'placement' in size
        && Number(start[pageParamKey(size.placement, size.param)]) > size.value);
    }
    const firstResult = await ctx.ingredientExecutor(
      slug, start ?? execInput, output, stepOptions, providerSurfaceMeta,
    );
    throwIfRunKilled(ctx);

    // D-192 Gate E′ Gap 4a — response adaptation through the SAME protocol entry
    // that built the dispatch (graphql fail-when-data-null envelope; rest
    // response_capture-or-pagination). The entry returns a NORMALIZED outcome;
    // audit emission + the throw stay HERE so no protocol touches the audit sink
    // or the `failureAudited` flag, and the success/fail audit rows are emitted
    // from ONE place each. A `fail` outcome carries the specific `failure_mode`
    // (graphql_error / no_file_ingestor) so the catch-all below does not emit a
    // second generic `error` row for the same throw.
    const adapted = await protocolEx.adaptResponse({
      binding,
      firstResult,
      firstExecInput: execInput,
      ctx,
      manifest: lists,
      call,
      resolution,
      slug,
      output,
      stepOptions,
      surfaceMeta: providerSurfaceMeta,
      stepMeta,
      args: dispatchArgs,
      connectionName,
      connectionBaseUrl,
      part,
    });
    throwIfRunKilled(ctx);
    if (adapted.kind === 'fail') {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: adapted.failure_mode,
        duration_ms: Date.now() - started,
      });
      failureAudited = true;
      // The step runner reads `.code` off a thrown error and uses it in place of
      // its `NETWORK_ERROR` default (see `step-runner.ts` adapterCode), so the
      // classification survives all the way to the caller instead of stopping at
      // the audit row.
      throw Object.assign(new Error(adapted.message), {
        ...(adapted.error_code !== undefined ? { code: adapted.error_code } : {}),
        ...(adapted.mcp_tool_result_error === true ? { mcp_tool_result_error: true } : {}),
        // D-428 §5.3 — a partial effect is possible. Only a change's answered error carries
        // these words, never a dispatch exception with the very same message.
        ...(adapted.app_words !== undefined && resolution.effective_risk_tier !== 'read' && !ctx.recipe
          ? { app_change_words: adapted.app_words } : {}),
      });
    }
    const dispatchedResult = operationBoundDispatch === undefined
      ? adapted.result
      : await operationBoundDispatch.projectResult(adapted.result);
    throwIfRunKilled(ctx);
    // D-410 slice 6 — a lookup returns the sender's own records only: one whose declared customer field is not the
    // sender's address never reaches the turn (§6).
    const sendersOnly = reachRead?.verdict === 'lookup'
      ? keepSenderRecords(dispatchedResult, resolveCatalogRecordsPath(manifest, call.operation_id), reachRead)
      : undefined;
    const projectedResult = sendersOnly?.result ?? dispatchedResult;
    // D-410 slice 8 — a Pay out or Refund that went through is read back and kept in Recued's own ledger (§3.6).
    const payout = ctx.payoutLedger === undefined ? undefined
      : await keepPayouts(ctx, manifest, slug, connectionName, operationTerms, effectiveArgs, dispatchedResult, preparedReads,
        stepMeta, resolution.operation_id, resumeApproved || reviewedApproved);
    // D-410 slice 9 — and a payee whose payment settings it changed, for the lifts (§3.6).
    keepPayeeChanges(ctx, slug, connectionName, operationTerms, effectiveArgs, preparedReads, resolution.operation_id,
      resumeApproved || reviewedApproved);
    emitGatewayAudit(ctx, {
      ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
      outcome: 'success',
      duration_ms: Date.now() - started,
      ...(adapted.pages_fetched !== undefined ? { pages_fetched: adapted.pages_fetched } : {}),
      ...(adapted.truncated ? { truncated: true } : {}),
      ...(sendersOnly !== undefined ? { reach_dropped: sendersOnly.dropped } : {}),
      ...(payout !== undefined ? { payout } : {}),
      ...(liftAudit !== undefined ? { lift: liftAudit } : {}),
      ...(ownerChecksAudit !== undefined ? { owner_checks: ownerChecksAudit } : {}),
    });
    stampLedger(effectiveArgs, projectedResult);
    if (part === undefined || adapted.next === undefined) return projectedResult;
    return {
      ...asRecord(projectedResult),
      next_position: adapted.next === null ? null
        : ctx.listPositions!.keep(countedPlace(lists.operations?.[call.operation_id]?.pagination).keep(adapted.next), part.of),
    };
  } catch (e) {
    // A preflight pause raised downstream (e.g. the commit gateway around
    // `ingredientExecutor`) is control flow, not a failed call — re-throw
    // without auditing it as an execution failure.
    if (isPreflightRequiredSignal(e)) throw e;
    // A failure that already emitted its specific-failure_mode audit above
    // (graphql_error / no_file_ingestor) does not get a second generic row.
    if (!failureAudited) {
      emitGatewayAudit(ctx, {
        ...auditBase(slug, call, resolution, ctx, stepMeta, auditArgHash),
        outcome: 'failed',
        failure_mode: 'error',
        duration_ms: Date.now() - started,
      });
    }
    throw operationBoundDispatch === undefined
      ? e
      : operationBoundDispatch.projectError(e, operationBoundFailurePhase);
  }
};
