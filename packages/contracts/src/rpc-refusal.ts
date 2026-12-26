/** D-313 — the recipe code a server handler's refusal means.
 *
 *  A server handler behind a kernel op refuses with an `RpcError`: a code
 *  (`not_found`), a message, and most often an HTTP-like status (404). The
 *  step runner keeps a code the recipe vocabulary already has (`mail_draft_*`,
 *  `preapproval_*`). Before this module every other code was `NETWORK_ERROR`,
 *  "check your connection", which an MCP caller reads as "come back later" and
 *  an automation retries.
 *
 *  Measured 2026-09-25, reading every `RpcError(` call in `backend/server/src`,
 *  calls spread over several lines included: 144 codes in 1,550 calls, the
 *  CLI's own client aside; 122 of them unnamed. An earlier count read
 *  one line per call and found about 50, which is how "about 30 left" was
 *  reported before this. 1,140 of the throws carry a literal status.
 *
 *  So the answer is read in this order:
 *  1. `RPC_REFUSAL_RECIPE_CODES`, for a code with no status, or one a specific
 *     recipe code says better than its status can;
 *  2. the status (`recipeCodeForRpcStatus`);
 *  3. otherwise nothing, and the step runner's `NETWORK_ERROR` stands.
 *  `rpc-refusal-codes-are-named.ratchet.test.ts` fails on a server code that
 *  would reach 3, naming the file, unless `RPC_CODES_LEFT_UNNAMED` says why.
 *
 *  ⚠ Only a code written as an rpc code is read this way (lower-case words
 *  with underscores). A system error (`ECONNRESET`, `SQLITE_BUSY`) is not a
 *  handler's refusal, and a status on one would be read as something it is
 *  not.
 *
 *  ⛔ A RECORDS STORE REFUSAL ARRIVES IN THE SAME SHAPE, and is read first, from
 *  `RECORDS_REFUSAL_RECIPE_CODES`. The store throws `RecordsContractError` with a
 *  `records_*` code and no status, nothing between it and the step runner
 *  catches it, and until 2026-10-08 all thirteen codes fell through to
 *  `NETWORK_ERROR`: `invoice-book`'s refused `billable-hours` writes read
 *  "check your connection", and an automation would have retried a refusal that
 *  can never succeed until its circuit breaker opened. */

import type { RecipeErrorCode } from './errors.js';
import type { RecordsErrorCode } from './records.js';

/** The recipe code each Records store refusal means. Keyed on the closed
 *  `RecordsErrorCode` union, so a new store code does not compile until someone
 *  decides what a recipe step should call it. Each line says why, where the
 *  store's own message does not. */
export const RECORDS_REFUSAL_RECIPE_CODES: Readonly<Record<RecordsErrorCode, RecipeErrorCode>> = {
  records_invalid: 'BAD_INPUT',
  records_not_found: 'NOT_FOUND',
  // A row or namespace version that moved since the step read it, or a version
  // literal written for another one; either way the store will not write blind.
  records_conflict: 'CONFLICT',
  records_noop: 'BAD_INPUT', // "The record has these values already": the step asked for nothing
  // A namespace mid-migration (retryable at the store). An orphaned one shares the
  // code; it retries until the breaker opens, as every refusal did before this.
  records_not_ready: 'NOT_READY',
  // The op no longer matches the pack's ready activation (it was updated underneath):
  // a re-run reads the new binding, which is what CONFLICT tells the owner.
  records_stale_operation: 'CONFLICT',
  records_incoherent: 'SERVER_ERROR', // the store found its own state inconsistent
  records_quota_exceeded: 'QUOTA_EXCEEDED',
  records_backpressure: 'STORAGE_PRESSURE', // the outbox or fan-out budget is full; it drains
  records_relationship_restrict: 'BAD_INPUT', // a delete other rows still point at
  records_query_budget: 'BAD_INPUT', // a query asking for more rows than the store will work through
  records_cursor_invalid: 'BAD_INPUT',
  records_unauthorized: 'NOT_AUTHORIZED',
};

/** The recipe code each refusal of a work record means (a task, a note, a promise, a project, a booking, a thing), by the
 *  store or by what writes it (`work-entity-store.ts`, `work-entity-ingredients.ts`). Until 2026-12-25 none had one: of 99
 *  calls given something they cannot use, the 16 that came back as `NETWORK_ERROR` were 15 of these and one situation read. A date in
 *  words, or a record that is not there, read "check your connection", and an automation tried it again until its breaker
 *  opened. `work-record-refusals-are-named.test.ts` keeps a class without a code out. */
export const WORK_RECORD_REFUSAL_RECIPE_CODES: Readonly<Record<string, RecipeErrorCode>> = {
  WORK_ENTITY_INVALID: 'BAD_INPUT', // a word, a date or a size the store does not take
  ASSET_INVALID: 'BAD_INPUT',
  WORK_ENTITY_NOT_FOUND: 'NOT_FOUND',
  WORK_ENTITY_WRITE_CONFLICT: 'CONFLICT', // the service's record moved since: a new run reads it as it is now
  COMMITMENT_LIFECYCLE_FORBIDDEN: 'BAD_INPUT', // done already, or never open: running it again changes nothing
  ASSET_REMINDER_OPEN: 'BAD_INPUT', // an AI's date that a thing's open reminder reads: keep the reminder instead
  // Where it is kept.
  SOURCE_REGISTRATION_INVALID: 'NOT_CONFIGURED', // no such Source here, or one that cannot be registered as given
  SOURCE_NOT_WRITE_CAPABLE: 'NOT_CONFIGURED',
  unknown_kind: 'BAD_INPUT',
  unknown_source: 'NOT_CONFIGURED',
  kind_source_mismatch: 'NOT_CONFIGURED',
  // A connected app's half of the write. What the app said has its own code where it has one (`recipe_code`).
  WORK_ENTITY_VENDOR_NOT_SET_UP: 'NOT_CONFIGURED',
  WORK_ENTITY_VENDOR_NOT_ALLOWED: 'NOT_AUTHORIZED',
  WORK_ENTITY_VENDOR_WRITE_FAILED: 'API_SERVER_ERROR',
  WORK_ENTITY_WRITE_VERIFY_FAILED: 'NOT_CONFIGURED', // it went to the wrong field: a new run writes it there again
};

/** A code whose meaning the status cannot carry. Each line says which. */
export const RPC_REFUSAL_RECIPE_CODES: Readonly<Record<string, RecipeErrorCode>> = {
  // ── The first mapped set (D-313 and its amendment) ──
  bad_request: 'BAD_INPUT',
  not_found: 'NOT_FOUND',
  file_not_found: 'NOT_FOUND',
  not_configured: 'NOT_CONFIGURED',
  unauthorized: 'NOT_AUTHORIZED',
  conflict: 'CONFLICT',
  internal_error: 'SERVER_ERROR',
  invalid_cron: 'BAD_INPUT',

  // ── Thrown at some sites with no status ──
  collection_not_found: 'NOT_FOUND', // mail/file instance or collection that is not there (404, 503, none)
  contract_write_loosens: 'NOT_AUTHORIZED',
  failed_precondition: 'NOT_CONFIGURED', // "set this server's timezone first"
  forbidden: 'NOT_AUTHORIZED',
  internal: 'SERVER_ERROR',
  invalid_argument: 'BAD_INPUT',
  invalid_request: 'BAD_INPUT',
  locked: 'SERVER_LOCKED', // "Server is locked — unlock to …"
  owner_operation_below_floor: 'NOT_AUTHORIZED',
  owner_operation_risk_downgrade_confirm: 'NOT_AUTHORIZED',
  owner_operation_rank_below_proposal_confirm: 'NOT_AUTHORIZED', // D-410 slice 1b
  owner_operation_lift_confirm: 'NOT_AUTHORIZED', // D-410 slice 9: a lift is confirmed past its warning first
  owner_operation_lift_unavailable: 'BAD_INPUT', // D-410 slice 9: an op no lift can open, or not that far
  owner_check_invalid: 'BAD_INPUT', // D-410 ruling 16: a check of the owner's own that cannot be written as it is
  owner_check_confirm: 'NOT_AUTHORIZED', // D-410 ruling 16: one in place of Recued's is confirmed past its warning first
  owner_check_untestable: 'BAD_INPUT', // D-410 ruling 16, part 3: a check with no source, or none to test it on
  permission_denied: 'NOT_AUTHORIZED',
  storage_pressure: 'STORAGE_PRESSURE',
  unavailable: 'SERVER_ERROR',
  unsupported: 'BAD_INPUT', // "only your own memory (user_self) is editable"; the rest are Settings
  webhook_registration_unconfirmed: 'ACTION_DELIVERY_UNCERTAIN', // status computed at the site
  webhook_registration_event_types_unknown: 'BAD_INPUT', // 409, but the owner's event names are what to change

  // ── A specific recipe code says it better than the status ──
  ai_invalid_output: 'AI_OUTPUT_INVALID', // 502
  binding_exchange_failed: 'API_SERVER_ERROR', // the cloud's answer; status computed
  collection_source_unreachable: 'COLLECTION_SOURCE_UNREACHABLE', // 502
  connection_pick_required: 'NOT_CONFIGURED', // 400: the owner has to pick one
  connection_required: 'NOT_CONFIGURED', // 400
  connection_target_unpinned: 'NOT_CONFIGURED', // 400
  contract_use_exhausted: 'QUOTA_EXCEEDED', // 429, but it does not come back by waiting
  credential_rotation_outcome_unknown: 'ACTION_DELIVERY_UNCERTAIN', // 503: "check its status before trying again"
  ddns_pause_cloud_failed: 'API_SERVER_ERROR', // 502 from the cloud
  dish_disabled: 'NOT_AUTHORIZED', // 409, but the owner turned it off: running again cannot help
  file_storage_missing: 'NOT_CONFIGURED', // 500/404: the file's storage is not set up
  file_unavailable: 'FILE_UNAVAILABLE', // D-417: this one file is gone, too big or damaged; the next may not be
  mail_sender_required: 'NOT_CONFIGURED', // 400: name a mailbox that can send ("Send from")
  not_unlocked: 'SERVER_LOCKED', // 409
  pack_not_installed: 'NOT_CONFIGURED', // 400: "needs a pack that is not installed"
  payload_too_large: 'VALUE_TOO_LARGE', // 413, shared storage and annotations
  program_not_installed: 'CLI_TOOL_NOT_FOUND', // 400, D-346 A: a program a step launches is not on the server
  recipe_not_found: 'RECIPE_NOT_FOUND', // 404
  remote_fetch_failed: 'API_SERVER_ERROR', // 502/504: Google, S3, Notion or a URL answered badly
  server_not_reachable: 'COLLECTION_SOURCE_UNREACHABLE', // 503: "…_ADAPTER_UNREACHABLE: instance is not running"
  trigger_pattern_invalid: 'TRIGGER_PATTERN_INVALID', // 400
  usage_limit_exceeded: 'QUOTA_EXCEEDED', // 429, a use limit, not a rate
  webhook_not_ready: 'NOT_CONFIGURED', // 409: the webhook is not set up yet
};

/** Codes that stay `NETWORK_ERROR`, each with why. */
export const RPC_CODES_LEFT_UNNAMED: Readonly<Record<string, string>> = {
  broker_unavailable: 'owner-only OAuth setup and consent-status transport; API dispatch uses its ingredient errors, never this control-plane code',
  cancelled: 'the Kitchen test run stopping itself (499); never a step\'s refusal',
  rpc_overloaded: 'a client asking more than the server takes at once: the WebSocket server\'s in-flight cap and the Bridge\'s waiting note clips (`bridge.noteClip.stage`); neither is a recipe step\'s call',
};

/** The recipe code an rpc refusal's HTTP-like status means. */
export const recipeCodeForRpcStatus = (status: number): RecipeErrorCode | undefined => {
  if (!Number.isInteger(status)) return undefined;
  switch (status) {
    case 400: return 'BAD_INPUT';
    case 401: return 'NOT_AUTHORIZED';
    case 402: return 'NOT_CONFIGURED'; // a subscription the server does not have
    case 403: return 'NOT_AUTHORIZED';
    case 404: return 'NOT_FOUND';
    case 408: return 'STEP_TIMEOUT';
    case 409: return 'CONFLICT';
    case 410: return 'NOT_FOUND';
    case 413: return 'BAD_INPUT';
    case 422: return 'BAD_INPUT';
    case 423: return 'SERVER_LOCKED';
    case 429: return 'API_RATE_LIMITED';
    case 499: return undefined; // a request its caller stopped
    case 501: return 'BAD_INPUT'; // the server cannot do this for what was asked
    case 507: return 'STORAGE_PRESSURE';
    default:
      if (status >= 400 && status < 500) return 'BAD_INPUT';
      if (status >= 500 && status < 600) return 'SERVER_ERROR';
      return undefined;
  }
};

const RPC_CODE = /^[a-z][a-z0-9_]*$/u;

/** The recipe code for a server handler's refusal, or a Records store's or a work record's, or
 *  `undefined` when it is none this can name (the caller's fallback stands). */
export const recipeCodeForRpcRefusal = (code: string, status: unknown): RecipeErrorCode | undefined => {
  if (Object.hasOwn(WORK_RECORD_REFUSAL_RECIPE_CODES, code)) return WORK_RECORD_REFUSAL_RECIPE_CODES[code];
  if (!RPC_CODE.test(code)) return undefined;
  if (Object.hasOwn(RECORDS_REFUSAL_RECIPE_CODES, code)) {
    return RECORDS_REFUSAL_RECIPE_CODES[code as RecordsErrorCode];
  }
  if (Object.hasOwn(RPC_REFUSAL_RECIPE_CODES, code)) return RPC_REFUSAL_RECIPE_CODES[code];
  if (Object.hasOwn(RPC_CODES_LEFT_UNNAMED, code)) return undefined;
  return typeof status === 'number' ? recipeCodeForRpcStatus(status) : undefined;
};
