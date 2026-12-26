/** Server-side ingredient executor for headless recipe execution.
 *
 *  Wires the ingredient dispatch layer with adapters that work in Node:
 *  - HTTP: full support (fetch is global in Node 18+)
 *  - MCP: full support (JSON-RPC over HTTP)
 *  - LLM: full support when BYOK API keys are configured
 *  - DOM: unsupported (no browser) — throws INGREDIENT_ADAPTER_ALL_FAILED
 *  - Chat: unsupported (no browser) — throws INGREDIENT_ADAPTER_ALL_FAILED
 *
 *  Vault resolution:
 *  Server-side vault is populated from two sources, merged over the encrypted
 *  VaultStore (highest priority first):
 *  1. Per-request overrides (vault field in POST /execute body)
 *  2. Environment variables: RECUED_VAULT_{key}=value
 *
 *  There is no vault-file source. `--vault-file` was specified to carry
 *  publisher-scoped credentials at startup -- the one thing env cannot express,
 *  since a variable name is a single flat token -- but it was never implemented
 *  and no argument parser reads it. `mergeVault`'s first parameter is still
 *  named `fileVault` from that design; both production call sites pass the
 *  VaultStore-loaded credentials into it.
 */

import { IngredientError, createConnectionAdapter, createConnectionApiHandler, createConnectionMcpHandler, createConnectionNotificationHandler, createIngredientExecutor, createKernelAdapter, executeHTTP, executeMCP, withIngredientCache } from '@recued/ingredients';
import type { ConnectionAdapterDeps, ConnectionApiHandlerDeps, ConnectionAuditEmission, ConnectionMcpHandlerDeps, ConnectionNotificationHandlerDeps, IngredientCacheOptions, IngredientExecutor, Adapter, ResolvedCall, McpStreamHandle } from '@recued/ingredients';
import { createAdapterRegistry } from '@recued/engine';
import { ownWordsOf, piiShieldFor } from './auto-pii-apply.js';
import { createBridgeDomAdapter } from './bridges/dom-adapter.js';
import { createPublicFileFetch } from './http-toolkit/http-actions.js';
import {
  executeLLM, createDefaultRegistry, createQuotaTracker,
  executeEmbedding, createDefaultEmbeddingsRegistry, isEmbeddingsManifest, LLMError, normalizeLLMSlot,
  type AdapterRegistry, type EmbeddingsAdapterRegistry, type ContentPart, type LLMConfig, type OwnerClock, type QuotaTracker, type TokenUsage,
} from '@recued/llm';
import { tokenUsageToReport } from './chat-token-usage.js';
import type { RunTokenUsageSink } from './run-token-usage.js';
import { filePreviewKind, isBatchCapableAISlug, isTempFileRef } from '@recued/contracts';
import type { ChunkedUploadAuditInfo, ConnectionKind, ExecutionSource, GatewayCallAudit, MailComposeModelSlot, TempFileRef, WebChatTab } from '@recued/contracts';
import type { CacheStore } from '@recued/cache';
import type { PiiKnownValueSource, PiiLedgerStore } from '@recued/transforms';
import type { RunKnownValues } from './run-known-values.js';
import type { NamespaceStores } from '@recued/contracts';
import { CONNECTION_GATEWAY_AUDIT_SOURCE, resolveDeep } from '@recued/contracts';
import { readConfinedTempFile } from './execution/run-scratch.js';
import type { ActivityAction, AuditLogStore } from '@recued/storage';
import type { ManifestRegistry } from './manifest-loader.js';
import { asManifestLoader } from './manifest-loader.js';
import type { WsServerHandle } from './ws-server.js';
import { assertPreapprovalOrdinaryRun, currentPreapprovalIo } from './preapproval-io-context.js';
import { describeProcessBinding } from './process-binding-identity.js';
import { preapprovalHash } from './preapproval-invocations.js';
import { createConnectionCacheScopes, markConnectionWriteAdmitted, withConnectionRecoveryFetch, withConnectionWriteCache, type ConnectionCacheStore } from './connection-cache-scope.js';
import { withSalesforceOptionalColumns } from './data/salesforce/optional-columns-fetch.js';
import { buildStdioMcpEnvironment } from './mcp-stdio-spawner.js';
import { currentRunAbortContext } from './execution/run-abort-context.js';
import { assertProviderHandoffActive, captureProviderHandoffFence } from './execution/provider-handoff.js';
import { currentChatModelChoice } from './chat-model-choice.js';
export { resolveLLMConfigFromEnv } from './llm-env.js';
export { resolveVaultFromEnv, mergeVault } from './vault-env.js';

/** Pooled sessions consult the dispatching call's ambient binding, so a warm
 * channel never retains the recovery or cancellation state of its opener. A
 * reviewed call's approval is checked again at each write (D-261). */
const recoveryMcpStream = (handle: McpStreamHandle, scopes?: ReturnType<typeof createConnectionCacheScopes>): McpStreamHandle => ({
  send: data => {
    scopes?.assertRecoveryActive(); assertProviderHandoffActive(); currentPreapprovalIo()?.recheckProvider();
    return handle.send(data);
  },
  onMessage: listener => handle.onMessage(listener),
  onClose: listener => handle.onClose(listener),
  onError: listener => handle.onError(listener),
  close: () => handle.close(),
});

const reviewedMcpDeps = (deps: ConnectionMcpHandlerDeps,
  cacheScopes?: ReturnType<typeof createConnectionCacheScopes>,
  checkConnectionRevisions?: () => void): ConnectionMcpHandlerDeps => ({
  ...deps,
  decodeAuth: async row => {
    await cacheScopes?.validateRecord(row);
    checkConnectionRevisions?.();
    cacheScopes?.assertRecoveryActive();
    assertProviderHandoffActive();
    const auth = await deps.decodeAuth(row);
    checkConnectionRevisions?.();
    assertProviderHandoffActive();
    return auth;
  },
  fetchImpl: cacheScopes ? async (...args) => {
    await cacheScopes.validate();
    checkConnectionRevisions?.();
    cacheScopes.assertRecoveryActive();
    return withConnectionRecoveryFetch(deps.fetchImpl ?? globalThis.fetch)(...args);
  } : withConnectionRecoveryFetch(deps.fetchImpl ?? globalThis.fetch),
  ...(deps.wsConnect ? { wsConnect: async (...args) => {
    await cacheScopes?.validate();
    checkConnectionRevisions?.();
    cacheScopes?.assertRecoveryActive();
    assertProviderHandoffActive();
    return recoveryMcpStream(await deps.wsConnect!(...args), cacheScopes);
  } } : {}),
  ...(deps.spawnStdioMcp ? { spawnStdioMcp: async (...args) => {
    await cacheScopes?.validate();
    checkConnectionRevisions?.();
    cacheScopes?.assertRecoveryActive();
    assertProviderHandoffActive();
    return recoveryMcpStream(await deps.spawnStdioMcp!(...args), cacheScopes);
  } } : {}),
  beforeConnect: async call => {
    assertProviderHandoffActive();
    await deps.beforeConnect?.(call);
    assertPreapprovalOrdinaryRun();
    await currentPreapprovalIo()?.validateProvider('mcp', call);
    await cacheScopes?.validate();
    checkConnectionRevisions?.();
    assertProviderHandoffActive();
  },
  processIdentity: spec => preapprovalHash([deps.processIdentity?.(spec) ?? null, currentPreapprovalIo()
    ? describeProcessBinding({ ...spec, env: buildStdioMcpEnvironment(spec.env) }) : null,
    cacheScopes?.currentProcessIdentity(spec) ?? null]),
  beforeRequest: async call => {
    assertProviderHandoffActive();
    cacheScopes?.validateCall(call);
    await deps.beforeRequest?.(call);
    assertPreapprovalOrdinaryRun();
    await currentPreapprovalIo()?.beforeProvider('mcp', call);
    await cacheScopes?.validate();
    checkConnectionRevisions?.();
    cacheScopes?.validateCall(call);
    assertProviderHandoffActive();
    markConnectionWriteAdmitted();
  },
});
const reviewedApiDeps = (deps: ConnectionApiHandlerDeps, checkConnectionRevisions?: () => void,
  cacheScopes?: ReturnType<typeof createConnectionCacheScopes>): ConnectionApiHandlerDeps => ({
  ...deps,
  // D-338 §15 — outermost, so a Salesforce query asked again without a column the org
  // cannot give passes the recovery checks on each try.
  fetchImpl: withSalesforceOptionalColumns(withConnectionRecoveryFetch(deps.fetchImpl ?? globalThis.fetch)),
  ...(deps.managedOAuthFetch ? { managedOAuthFetch: (...args) => {
    cacheScopes?.assertRecoveryActive();
    assertProviderHandoffActive();
    currentPreapprovalIo()?.recheckProvider();
    return deps.managedOAuthFetch!(...args);
  } } satisfies Partial<ConnectionApiHandlerDeps> : {}),
  decodeAuth: async row => {
    await cacheScopes?.validateRecord(row);
    cacheScopes?.assertRecoveryActive();
    assertProviderHandoffActive();
    const auth = await deps.decodeAuth(row);
    assertProviderHandoffActive();
    return auth;
  },
  readFileBytes: async recordId => {
    const reviewed = currentPreapprovalIo();
    if (reviewed) {
      const file = await reviewed.readHttpFile(recordId);
      return { bytes: Buffer.from(file.bytes_b64, 'base64'), filename: file.filename, mime_type: file.mime_type };
    }
    if (!deps.readFileBytes) throw new IngredientError('SERVER_NOT_REACHABLE', 'The upload file reader is unavailable.', {});
    return deps.readFileBytes(recordId);
  },
  beforeRequest: async (call, target) => {
    assertProviderHandoffActive();
    cacheScopes?.validateCall(call);
    await deps.beforeRequest?.(call, target);
    assertPreapprovalOrdinaryRun();
    await currentPreapprovalIo()?.beforeProvider('http', call, target);
    await cacheScopes?.validate();
    checkConnectionRevisions?.();
    cacheScopes?.validateCall(call);
    assertProviderHandoffActive();
    markConnectionWriteAdmitted();
  },
});
const reviewedHttp: Adapter = call => {
  const assertHandoff = captureProviderHandoffFence();
  return executeHTTP(call, async () => {
    assertPreapprovalOrdinaryRun(); await currentPreapprovalIo()?.beforeProvider('http', call); assertHandoff();
  }, (...args) => { assertHandoff(); currentPreapprovalIo()?.recheckProvider(); return globalThis.fetch(...args); });
};
const runMcp: Adapter = call => {
  const assertHandoff = captureProviderHandoffFence();
  return executeMCP(call, (...args) => { assertHandoff(); return globalThis.fetch(...args); });
};

/** D-172 P5 / N.8 — the Gateway-gated `file.read` surface, narrowed to what
 *  the ai-* multimodal overload needs (base64 bytes + MIME + name). The
 *  per-request execute handler (`handleExecute`) supplies an implementation
 *  that composes the run's `data-file-read` admission (the SAME
 *  `(channel × actor × contract_id)` probe a first-class `data-file-read`
 *  ingredient dispatch runs) IN FRONT of the audited `file.read` byte read
 *  (A.8 / I-4) — server-executor never reads the CAS directly, and a
 *  non-admit verdict fails closed (no bytes). The full `FileReadResponse`
 *  (record_id / size / blob_hash) satisfies this structurally. */
export type FileReadFn = (
  record_id: string,
) => Promise<{ bytes_b64: string; mime_type: string; filename: string }>;

export interface ServerExecutorConfig {
  /** Host-only synchronous commit participant after asynchronous preparation. */
  prepareLocalCalendarUpdate?: (input: Parameters<NonNullable<import('@recued/ingredients').KernelDispatchers['calendarUpdate']>>[0]) =>
    Promise<import('./local-transaction.js').PreparedLocalWrite>;
  manifests: ManifestRegistry;
  /** Base vault entries from env vars / vault file. */
  vault?: Record<string, unknown>;
  /** LLM configuration (slot_1, optional slot_2, free_pool, etc.). */
  llmConfig?: LLMConfig;
  /** D-174 R28 — per-use LIVE config resolver (from the LLM substrate). When
   *  set, the AI adapter reads config through this at call time (a cheap
   *  decrypted-SQLite read) instead of the boot `llmConfig` snapshot, so a
   *  slot saved after boot — chat OR embeddings — applies without a restart.
   *  Falls back to `llmConfig` when absent (tests / out-of-tree wiring). */
  resolveLlmConfig?: () => LLMConfig | undefined;
  connectedAi?: import('@recued/llm').LLMAdapter['complete'];
  /** Free-pool quota tracker. Long-lived across runs so daily counters +
   *  round-robin cursor persist. Default: in-memory. Inject a persisted
   *  tracker to survive process restarts. */
  llmQuota?: QuotaTracker;
  /** Tab probe for web-chat availability. Default: empty set — the
   *  server does NOT run web-chat by default. See the module header
   *  for the rationale (add a free-pool API key or a BYOK slot instead).
   *  The hook stays injectable for tests / out-of-tree wiring. */
  llmTabProbe?: () => Promise<Set<WebChatTab>>;
  /** Whether this server has a web-chat LLM adapter wired. Default: false.
   *  With the default, `buildAvailability` excludes all web-chat
   *  candidates from match, preflight surfaces "no web-chat on server"
   *  as an actionable issue, and users configure a free-pool key or a
   *  BYOK slot to run AI on schedule. */
  llmWebChatSupported?: boolean;
  /** WebSocket handle — enables chat ingredient delegation to extensions. */
  wsServer?: WsServerHandle;
  /** D-188 — the master pause, late-bound by `composeListeners` like `wsServer`. A catalog
   *  operation run outside a recipe (`runGatedCatalogOperation`: a vendor task edit, the
   *  seller's sync, a source sync) is refused while it holds: the emergency stop, nothing
   *  leaves the server until Resume. Absent ⇒ never paused. */
  isServerPaused?: () => boolean;
  /** Token budget check. Returns true if over budget. */
  checkTokenBudget?: (expectedTokens: number) => boolean;
  /** Token usage reporter. Called after each LLM call. */
  onTokenUsage?: (tokens: number) => void;
  /** D-250 § D — run-scoped usage accumulator behind `AuditEntry.total_usage`.
   *
   *  ⛔ SEPARATE FROM `onTokenUsage`, AND THE SPLIT IS THE POINT. That hook
   *  feeds `llm_config`'s daily counter, which exists to answer a hot-path GATE
   *  question (`isOverBudget`) and therefore collapses every call to one
   *  scalar. This one retains the full report per run so the anchor can carry
   *  it. Two jobs, two shapes — fusing them would force the gate to pay for
   *  attribution it never reads, or the anchor to accept a total it cannot
   *  attribute. Both are called for the same provider result. */
  runTokenUsage?: RunTokenUsageSink;
  /** D-316 amendment — the whole-warehouse known-value matcher the chat aliases
   *  tool results with (`createContactKnownValueIndexBuilder`), lent to a recipe's
   *  own PII tags: every `content`-tagged value of an `ai-*` step's
   *  `llm.pii_fields` (this executor's AI adapter + the preapproval review, which
   *  must build the same request) and of a `pii-protect` step (the execute
   *  handler's engine context), and in every other text of an `ai-*` step
   *  (`piiShieldFor`, 2026-12-25). Absent ⇒ a `content` tag hides only what the
   *  call's identifier tags seeded.
   *  The preapproval review builds per request with this; a RUN shares one
   *  matcher through `piiKnownValuesRuns`. */
  piiKnownValues?: () => PiiKnownValueSource | undefined;
  /** D-316 amendment (2026-10-06) — the same matcher built at most once per run
   *  (`run-known-values.ts`): the AI adapter reads it by the call's `run_id`, the
   *  execute handler hands it to the run's engine context and releases it at the
   *  run's end. Built once per config from `piiKnownValues` so the two readers
   *  share one cache. */
  piiKnownValuesRuns?: RunKnownValues;
  /** 2026-12-25 — the stand-ins of the ONE run this executor is bound to (`execute-handler.ts`). An AI step hides with a copy
   *  of them, so a person a step before it hid is the same stand-in in the step's own words. Absent (a single operation, no
   *  run) ⇒ each AI call starts with none. */
  piiLedgerStore?: PiiLedgerStore;
  /** The owner's day and clock, for a recipe's AI steps. Absent ⇒ they are not told the day, and a time stays a number. */
  ownerClock?: () => OwnerClock;
  /** Optional cache store. When set, createBoundExecutor wraps with
   *  withIngredientCache so HTTP/AI/warehouse reads memoize under the
   *  canonical cacheKey format. Omit for tests or ephemeral servers. */
  cacheStore?: CacheStore;
  /** Pair-scoped instance id used as the cache-key salt. Required when
   *  cacheStore is set; ignored otherwise. */
  instanceId?: string;
  /** Optional default cache byte budget. Triggers LRU eviction on write
   *  when the store exceeds this. */
  cacheMaxBytes?: number;
  /** Kernel dispatchers for the D-103 shared-* ingredient family. The
   *  server runtime wires these to direct in-process store calls. Left
   *  undefined → kernel ingredient calls surface SERVER_NOT_REACHABLE. */
  resourceReview?: import('@recued/contracts').ResourceReviewHooks;
  kernelDispatchers?: import('@recued/ingredients').KernelDispatchers;
  /** D-125 P3.1 — connection store reference. The connection adapter
   *  looks up enrolled records at dispatch time via `.get(kind, name)`.
   *  Server passes the SQLite-backed store from `bin.ts`; absent in
   *  dbless harnesses, in which case the registry slot stays at D-126's
   *  kind-named `unsupported('connection')` default and any
   *  `kind: 'connection'` ingredient fails with
   *  `INGREDIENT_ADAPTER_ALL_FAILED` naming the unwired store. (This read
   *  "surfaces `KIND_NOT_YET_IMPLEMENTED` until P4 wires per-kind
   *  handlers" — P4.1/4.2/4.3 all shipped.) */
  connectionStore?: ConnectionCacheStore;
  /** D-125 P3.2 — audit sink for connection adapter dispatch. When
   *  wired, every adapter call lands one `connection_<kind>` activity
   *  row with the structured detail per `ConnectionAuditDetail`. The
   *  `intent` column is filled from the wrapper manifest's `permission`
   *  field (resolved via the local manifest registry at emission time).
   *  Absent → adapter emits nothing (silent no-op); recipe execution
   *  unaffected. */
  auditLog?: AuditLogStore;
  /** Synchronous, run-local observation of the same host-measured connection
   * telemetry sent to the durable audit log. Used by gated-action settlement
   * to count multi-request acts without trusting provider result JSON. The
   * observer is isolated from dispatch and from the durable audit sink: a
   * throw is swallowed and cannot suppress either one. */
  observeConnectionAudit?: (emission: ConnectionAuditEmission) => void;
  /** D-125 P4.1 — `connection.api` per-kind handler deps. Boot site
   *  (`bin.ts`) closes over `decodeAuthFromStorage` + `encodeAuthForStorage`
   *  + the connection sub-DEK to build `decodeAuth` / `persistAuth`
   *  callbacks. Absent → the api kind stays at the P3.1 placeholder
   *  (`INGREDIENT_ADAPTER_ALL_FAILED` with `kind: 'connection.api'`)
   *  so dbless harnesses + key-uninitialized states surface a clean
   *  diagnostic instead of silently calling out with broken auth. */
  connectionApi?: ConnectionApiHandlerDeps;
  /** D-125 P4.2 — `connection.mcp` per-kind handler deps. Boot site
   *  closes over `decodeAuthFromStorage` + the same connection sub-DEK
   *  used by P4.1. Pool entries scoped per-handler-instance with
   *  `MCP_CLIENT_IDLE_TIMEOUT_MS` reaping. SSE uses Streamable HTTP POST;
   *  websocket and stdio use the injected Node connector/spawner. */
  connectionMcp?: ConnectionMcpHandlerDeps;
  /** D-177 P2b — pre-dispatch gate threaded onto the connection adapter
   *  (`ConnectionAdapterDeps.gateDispatch`). The boot site closes over
   *  the chat MCP-tool annotation store to enforce the per-tool
   *  classification on `connection-mcp-read` / `connection-mcp-write`
   *  kernel dispatches (and to pin their `connection_kind` to `'mcp'`)
   *  at dispatch depth — the engine-side belt-and-suspenders under the
   *  policy verdict, so a recipe binding the slug directly can't
   *  launder a write-classified tool through the read-tier surface.
   *  Absent → no gate (dbless harnesses), matching every other optional
   *  dep here. */
  connectionGateDispatch?: ConnectionAdapterDeps['gateDispatch'];
  /** D-125 P4.3 — `connection.notification` per-kind handler deps. Boot
   *  site closes over `decodeAuthFromStorage` (slack / telegram bearer
   *  token decode) + an `emitInApp` callback wrapping the realtime
   *  `EventBus.emit({ kind: 'notification.notify', ... })` for in-app
   *  delivery. ⚠ It named the bare `'notification'` kind until 2026-09-17, which
   *  NO client subscribes to — the send was counted as delivered and dropped at
   *  the fan-out. P4.3 ships slack / telegram / in-app; email throws
   *  `NOTIFICATION_TRANSPORT_NOT_IMPLEMENTED` until SMTP lands in a
   *  follow-on. Absent → notification kind stays at the P3.1
   *  placeholder (`INGREDIENT_ADAPTER_ALL_FAILED` with
   *  `kind: 'connection.notification'`). */
  connectionNotification?: ConnectionNotificationHandlerDeps;
  /** D-169 P0 follow-on — late-bound bridge dispatcher accessor. When
   *  wired, the executor's `dom` adapter slot consumes
   *  `BridgeDispatcher.dispatch(...)` (via `createBridgeDomAdapter`)
   *  instead of falling through to the registry's default
   *  `unsupported('dom', ...)` placeholder. The accessor is invoked on
   *  every dispatch — the WS server constructs the dispatcher AFTER the
   *  executor is built, so this slot stays callable through the boot
   *  ordering (the boot site publishes the live handle once `attachWebSocket`
   *  returns). Absent → DOM ingredient calls surface `ROLE_RESTRICTION`
   *  on this runtime, matching the pre-D-169 server posture. */
  bridgeDispatcherRef?: () => import('./bridges/dispatcher.js').BridgeDispatcher | undefined;
  /** D-335 slice AP — where a browser step keeps a file it brings in (a download), and reads one it
   *  puts into a page, among the owner's files (`bridges/browser-files.ts`). Absent, a download fails,
   *  saying this server keeps no files from the browser. */
  browserFiles?: import('./bridges/browser-files.js').BrowserFiles;
  /** D-172 P5 / N.8 — Gateway-gated `file.read` for the ai-* multimodal
   *  overload. When wired, a contracted ai-* call whose `llm.data` is a
   *  `data.file` ref (`{ file_ref }` or a resolved file record) has its bytes
   *  fetched through this fn, rendered as a `ContentPart`, and routed to a
   *  modality-capable model. Absent → the overload is inert (a file-ref
   *  `llm.data` is stringified as before — no regression). `handleExecute`
   *  injects this PER-REQUEST (`createBoundExecutor` path): it composes the
   *  run's `data-file-read` admission (reusing the `evaluateAdmission` probe)
   *  in front of the audited byte read, so an actor DENIED `data-file-read`
   *  cannot exfiltrate file bytes via an ai-* `llm.data` (A.8/I-4); raw
   *  `handleFileRead` would bypass the egress gate. The boot config leaves
   *  this unset — the per-request site owns the `(channel × actor ×
   *  contract_id)` context the gate needs. */
  fileRead?: FileReadFn;
}

/** D-125 P3.2 — JSON-encoded shape inside the activity entry's `detail`
 *  field for `connection_<kind>` rows. Consumers parse via
 *  `JSON.parse(entry.detail ?? '{}')` and match on this shape. The
 *  activity entry's `target` carries the connection record `name`; the
 *  `action` carries the kind discriminator (`connection_api` /
 *  `connection_mcp` / `connection_notification`); the `timestamp` is
 *  the call start time so the row sorts by dispatch start, not
 *  emission completion.
 *
 *  `intent` carries the wrapper ingredient's `permission` field —
 *  e.g. `'notification_send'` for `slack-post`, `'hubspot_read'` for
 *  `ticket-reader-hubspot`, `'connection.direct'` for the kernel
 *  direct-access ingredient. Empty string when the manifest declares
 *  no permission (forward-compat — pre-D-125 wrappers haven't been
 *  migrated to declare per-call permissions yet, so the field is
 *  optional in the manifest layer). */
export interface ConnectionAuditDetail {
  subtype?: string;
  status: 'ok' | 'error';
  duration_ms: number;
  bytes_in?: number;
  bytes_out?: number;
  /** SHA-256 of one-shot upload content; bytes are never logged. */
  content_sha256?: string;
  /** D-217 § 6.3 — partial-egress honesty for a MULTI-REQUEST act. Present only
   *  on a chunked upload.
   *
   *  ⛔ A failed upload is not a no-op: a walk that stopped at chunk k already
   *  sent k chunks to a third party. `bytes_out` carries the volume; this
   *  carries the shape around it, without which a reader cannot tell a complete
   *  upload from an abandoned one that moved the same bytes. ⚠ And `outcome` is
   *  what keeps § 8.1 alive past this boundary — `committed` and
   *  `committed_unconfirmed` are both `status: 'ok'`, so the distinction the
   *  poll ruling turns on exists only in this field. */
  chunked_upload?: ChunkedUploadAuditInfo;
  error?: { code: string; message: string };
  intent: string;
  /** D-117 follow-on (post-D-127) — engine-supplied recipe identity.
   *  Mirrors `MailSendAuditDetail.recipe_id` / `step_id`: present when
   *  the adapter received a populated `call.stepMeta`, absent for
   *  direct-rpc callers (Settings → Connections probe, kernel
   *  `connection` invoked via MCP agent, tests). Both fields are either
   *  set together (engine path) or omitted together (direct path). */
  recipe_id?: string;
  step_id?: string;
  /** D-128 P6 — platform-reference enrichment scope this call is
   *  operating against (`connection.api.<vendor>.<entity>` for vendor
   *  reconcilers; closed-list scopes pass through but offer no
   *  forensic value beyond the existing `target` connection-name
   *  field). Stamped by the harness / vendor Ds via
   *  `call.stepMeta.platform_scope`; absent for direct-rpc callers and
   *  recipes that don't operate on a specific enrichment scope. Lets
   *  forensic queries filter `connection_*` rows by data scope —
   *  "every HubSpot deal API call this week" — without joining
   *  recipe_id back through the recipe-row catalogue. */
  platform_scope?: string;
}

const ACTION_FOR_CONNECTION_KIND: Record<ConnectionKind, ActivityAction> = {
  api: 'connection_api',
  mcp: 'connection_mcp',
  notification: 'connection_notification',
};

const newConnectionAuditId = (now: number): string =>
  `cn-${now}-${Math.random().toString(36).slice(2, 8)}`;

/** Build the audit emitter wired into the connection adapter. Closes
 *  over the manifest registry to look up `manifest.permission` for
 *  `intent` at emission time without changing the adapter signature
 *  (the adapter stays storage-dep-free). The lookup tolerates a
 *  missing manifest (e.g. ingredient uninstalled mid-call) by surfacing
 *  empty intent — the row still lands, just without the wrapper
 *  attribution. Emission errors are swallowed by the adapter's own
 *  best-effort try/catch wrapper, so a back-pressured audit log can't
 *  break dispatch.
 *
 *  Exported so tests can pin the translation contract (ConnectionAudit
 *  Emission → ActivityEntry) without spinning up the whole executor. */
export const createConnectionAuditEmitter = (
  manifests: ManifestRegistry,
  auditLog?: AuditLogStore,
  observe?: (emission: ConnectionAuditEmission) => void,
): (emission: ConnectionAuditEmission) => Promise<void> =>
  async (emission) => {
    try {
      observe?.(emission);
    } catch {
      // A projection observer is no more authoritative over dispatch than the
      // audit store. Keep it from suppressing the durable row as well.
    }
    if (auditLog === undefined) return;
    const action = ACTION_FOR_CONNECTION_KIND[emission.kind];
    const manifest = manifests.get(emission.slug);
    const intent = (manifest as { permission?: string } | undefined)?.permission ?? '';
    // Empty strings on `recipe_id` / `step_id` are treated as absent so
    // a half-populated stepMeta from a malformed engine call doesn't
    // pollute the audit row with `""` values that would later look
    // queryable but never match.
    const recipe_id =
      typeof emission.recipe_id === 'string' && emission.recipe_id.length > 0
        ? emission.recipe_id
        : undefined;
    const step_id =
      typeof emission.step_id === 'string' && emission.step_id.length > 0
        ? emission.step_id
        : undefined;
    // D-128 P6 — platform_scope mirrors the recipe_id / step_id
    // empty-string-as-absent convention so a half-populated stepMeta
    // doesn't leave queryable-but-never-matching `""` values on the
    // audit row. Vendor reconcilers (D-129+) populate; direct-rpc
    // callers leave absent.
    const platform_scope =
      typeof emission.platform_scope === 'string' && emission.platform_scope.length > 0
        ? emission.platform_scope
        : undefined;
    const detail: ConnectionAuditDetail = {
      ...(emission.subtype !== undefined ? { subtype: emission.subtype } : {}),
      status: emission.status,
      duration_ms: emission.duration_ms,
      ...(emission.bytes_in !== undefined ? { bytes_in: emission.bytes_in } : {}),
      ...(emission.bytes_out !== undefined ? { bytes_out: emission.bytes_out } : {}),
      ...(emission.content_sha256 !== undefined
        ? { content_sha256: emission.content_sha256 }
        : {}),
      ...(emission.chunked_upload !== undefined
        ? { chunked_upload: emission.chunked_upload }
        : {}),
      ...(emission.error !== undefined ? { error: emission.error } : {}),
      intent,
      ...(recipe_id !== undefined ? { recipe_id } : {}),
      ...(step_id !== undefined ? { step_id } : {}),
      ...(platform_scope !== undefined ? { platform_scope } : {}),
    };
    await auditLog.logActivity({
      activity_id: newConnectionAuditId(emission.ts),
      timestamp: emission.ts,
      action,
      target: emission.name,
      detail: JSON.stringify(detail),
    });
  };

/** D-165 P0 — JSON-encoded `detail` shape for `connection_gateway`
 *  activity rows. The activity entry's `target` carries the connection
 *  record `name`; `action` is `connection_gateway`; `timestamp` is the
 *  emission time. `source` is the constant `'connection.gateway'`
 *  provenance the spec mandates; the remaining fields are the resolved
 *  (catalog-derived) operation policy from `GatewayCallAudit`. */
export interface ConnectionGatewayAuditDetail {
  source: typeof CONNECTION_GATEWAY_AUDIT_SOURCE;
  ingredient_id: string;
  operation_id: string;
  operation_group: string | null;
  risk_tier: string;
  approval: string;
  /** D-211 §2 — present when a stored owner-override `approval` was below-floor
   *  at resolve — a hand-stored row, or an rpc-legal ingredient-wide ruling
   *  clamped per-op — and the resolver clamped it fail-closed AT the floor:
   *  carries the stored (below-floor) value so the Runs surface can warn.
   *  Carried verbatim from `GatewayCallAudit`. */
  approval_clamped_from?: string;
  outcome: 'success' | 'failed';
  surface_kind?: string;
  approval_id?: string;
  failure_mode?: string;
  duration_ms?: number;
  recipe_id?: string;
  step_id?: string;
  /** D-182 §6/§10 step 7 — op-level audit identity, carried verbatim from the
   *  `GatewayCallAudit` event into the DURABLE row. Present whether or not a
   *  recipe was the origin: a raw op the LLM calls without a recipe (§8) lands
   *  one of these rows with `recipe_id` / `step_id` ABSENT and `origin_unit_id`
   *  / `execution_source` carrying the recipe-independent attribution +
   *  grouping. No synthetic recipe is fabricated — the row is op-level by
   *  construction (`action: 'connection_gateway'`, `target: connection_name`).
   *  Absent on dispatch paths that wire no source onto `ExecutionContext`. */
  execution_source?: ExecutionSource;
  origin_unit_id?: string;
  canonical_arg_hash?: string;
  /** D-165 P3.path-picker (Slice 3b) — present ONLY on a
   *  `path_scope_violation` outcome: the connection's canonical sub-resource
   *  path, the call's canonical target path, the template, and the
   *  `checkPathScope` reason. Carried verbatim from `GatewayCallAudit.path_-
   *  scope` so the DURABLE row holds the forensic detail the spec mandates
   *  (D-165:933`), not just the in-memory event. */
  path_scope?: GatewayCallAudit['path_scope'];
  /** D-410 slice 1a — inside an AI automation, the grid decision that decided the call, carried verbatim from
   *  `GatewayCallAudit.grid` (§8). */
  grid?: GatewayCallAudit['grid'];
  /** D-410 slice 1c — a call refused against the record it settles: its cause, record and fix, carried verbatim from
   *  `GatewayCallAudit.refusal`, so the durable row keeps the record (§8). */
  refusal?: GatewayCallAudit['refusal'];
  /** D-410 slice 1c — the run a refused call was in (`GatewayCallAudit.run_id`). */
  run_id?: string;
  /** D-410 slice 6 — inside an AI automation, why a read outside its reach was refused, and how many records a lookup
   *  found that were not the sender's (`GatewayCallAudit.reach_refusal`, `.reach_dropped`). */
  reach_refusal?: GatewayCallAudit['reach_refusal'];
  reach_dropped?: number;
  /** D-410 slice 8 — a Pay out or Refund that went through, as it read back (`GatewayCallAudit.payout`). */
  payout?: GatewayCallAudit['payout'];
  /** D-410 slice 9 — what the owner's lift did for the call (`GatewayCallAudit.lift`): the log and the digest say whether
   *  it ran on evidence or on the owner's word (§8). */
  lift?: GatewayCallAudit['lift'];
  /** D-410 ruling 16 — the owner's own checks for the call: which ran and what each vouched with, which of Recued's it
   *  passed over, and whether it ran on the owner's word (§3.8, §8: "the log says whose checks each action ran on"). */
  owner_checks?: GatewayCallAudit['owner_checks'];
}

const newGatewayAuditId = (now: number): string =>
  `gw-${now}-${Math.random().toString(36).slice(2, 8)}`;

/** Build the gateway audit sink wired into the engine's
 *  `ExecutionContext.onGatewayCall` (D-165 P0, Invariant 5). Translates a
 *  `GatewayCallAudit` into one `connection_gateway` activity row carrying
 *  `source: 'connection.gateway'` + the resolved operation policy. The
 *  engine wraps every catalog-form call's success / failure / gate-deny in
 *  a call to this sink. Fire-and-forget: `logActivity` rejections are
 *  swallowed so a back-pressured audit log can't break a recipe run (the
 *  engine's own `onGatewayCall` guard already swallows synchronous
 *  throws). Exported so tests can pin the `GatewayCallAudit → ActivityEntry`
 *  translation without spinning up the whole handler. */
export const createGatewayAuditEmitter = (
  auditLog: AuditLogStore,
  now: () => number = Date.now,
  /** D-410 slice 9, piece 3 — the ledger of actions that ran on the owner's word, told of every call (it keeps only
   *  those), so the op's row on its pack's page counts them without scanning the log. D-410 slice 10 — told each call's
   *  whole row: the composition tells each AI automation's ledger too (`gateCallLedgers`), which reads more of it. */
  ownerWord?: { observe(event: GatewayCallAudit): void },
  /** D-410 ruling 22, step 3a — the decisions of each call's chain (who let it through), told of every call. */
  decisions?: Pick<import('./storage/run-decision-store.js').RunDecisionStore, 'observe'>,
  /** D-410 ruling 22, step 3c — what each of those decisions keeps of the call: the conversation it came from. */
  decisionExtra?: import('./storage/run-decision-store.js').RunDecisionObserveExtra,
): ((event: GatewayCallAudit) => void) =>
  (event) => {
    ownerWord?.observe(event);
    decisions?.observe(event, decisionExtra);
    const ts = now();
    const detail: ConnectionGatewayAuditDetail = {
      source: CONNECTION_GATEWAY_AUDIT_SOURCE,
      ingredient_id: event.ingredient_id,
      operation_id: event.operation_id,
      operation_group: event.operation_group,
      risk_tier: event.risk_tier,
      approval: event.approval,
      // D-211 §2 — fire-and-forget like every sibling field (hot path): the
      // fail-closed clamp marker rides the same best-effort emit.
      ...(event.approval_clamped_from !== undefined
        ? { approval_clamped_from: event.approval_clamped_from }
        : {}),
      outcome: event.outcome,
      ...(event.surface_kind !== undefined ? { surface_kind: event.surface_kind } : {}),
      ...(event.approval_id !== undefined ? { approval_id: event.approval_id } : {}),
      ...(event.failure_mode !== undefined ? { failure_mode: event.failure_mode } : {}),
      ...(event.duration_ms !== undefined ? { duration_ms: event.duration_ms } : {}),
      ...(event.recipe_id !== undefined ? { recipe_id: event.recipe_id } : {}),
      ...(event.step_id !== undefined ? { step_id: event.step_id } : {}),
      // D-182 §6/§10 step 7 — carry the op-level audit identity into the DURABLE
      // row so a recipe-less raw-op call is attributable (execution_source) +
      // groupable (origin_unit_id) without a recipe.
      ...(event.execution_source !== undefined ? { execution_source: event.execution_source } : {}),
      ...(event.origin_unit_id !== undefined ? { origin_unit_id: event.origin_unit_id } : {}),
      ...(event.canonical_arg_hash !== undefined ? { canonical_arg_hash: event.canonical_arg_hash } : {}),
      // D-165 P3.path-picker (Slice 3b) — carry the path-scope forensic detail
      // into the DURABLE row (only set on a `path_scope_violation`).
      ...(event.path_scope !== undefined ? { path_scope: event.path_scope } : {}),
      // D-410 slice 1a — and, inside an AI automation, the grid decision that decided the call.
      ...(event.grid !== undefined ? { grid: event.grid } : {}),
      // D-410 slice 1c — and a refusal's cause, record and fix, and its run.
      ...(event.refusal !== undefined ? { refusal: event.refusal } : {}),
      ...(event.run_id !== undefined ? { run_id: event.run_id } : {}),
      // D-410 slice 6 — and a read outside an automation's reach, or a lookup's records kept from its turn.
      ...(event.reach_refusal !== undefined ? { reach_refusal: event.reach_refusal } : {}),
      ...(event.reach_dropped !== undefined ? { reach_dropped: event.reach_dropped } : {}),
      // D-410 slice 8 — and a payout or refund, as it read back.
      ...(event.payout !== undefined ? { payout: event.payout } : {}),
      // D-410 slice 9 — and what the owner's lift did for it.
      ...(event.lift !== undefined ? { lift: event.lift } : {}),
      // D-410 ruling 16 — and the owner's own checks: whose checks it ran on, or none, on the owner's word.
      ...(event.owner_checks !== undefined ? { owner_checks: event.owner_checks } : {}),
    };
    void auditLog
      .logActivity({
        activity_id: newGatewayAuditId(ts),
        timestamp: ts,
        action: 'connection_gateway',
        target: event.connection_name,
        detail: JSON.stringify(detail),
      })
      .catch(() => {
        /* audit back-pressure never breaks dispatch */
      });
  };

/** D-172 P5 — derive the `data.file` record id from an ai-* `llm.data` value.
 *  Two accepted shapes: an explicit `{ file_ref: '<record_id>' }` wrapper, or
 *  a resolved `data.file` record — identified by a `record_id` PLUS a
 *  file-specific storage marker (`storage_ref` or `blob_hash`). The storage
 *  marker is load-bearing: mail / calendar / contact records also carry
 *  `record_id` + `hot_fields`, so keying on `hot_fields` alone would
 *  mis-detect a resolved non-file record as a file and (once `fileRead` is
 *  wired) break those existing ai-* recipes. Anything else (a string, an
 *  array, a non-file record) is NOT a file ref → null (text path unchanged). */
export const extractFileRecordId = (data: unknown): string | null => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.file_ref === 'string' && d.file_ref.length > 0) return d.file_ref;
  if (
    typeof d.record_id === 'string'
    && d.record_id.length > 0
    && (d.storage_ref !== undefined || typeof d.blob_hash === 'string')
  ) {
    return d.record_id;
  }
  return null;
};

/** D-185 Slice 2 — narrow an ai-* `llm.data` to a `temp` file ref (a prior
 *  `storage:'temp'` cli op's run-scoped output, e.g. an ffmpeg-extracted audio
 *  fed straight to an audio-capable model). The ASYMMETRIC union means
 *  `extractFileRecordId` returns null for a `temp` object (its `file_ref` is not
 *  a string) — so the CAS `data-file-read` admission probe in `execute-handler`
 *  never fires for a `temp` ref, which is correct: a `temp` ref carries no
 *  Gateway `file.read` gate (the producing op was already gated, D-185 §3.2).
 *  The read is instead confined to the producing run's scratch root. Anything
 *  not a `temp` ref → null (the CAS / text paths are unchanged). */
export const extractTempFileRef = (data: unknown): TempFileRef | null => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const fileRef = (data as Record<string, unknown>).file_ref;
  return isTempFileRef(fileRef) ? fileRef : null;
};

/** D-172 P5 — map a `file.read` result to a provider-neutral `ContentPart`.
 *  `media_class` follows N.1: image/* → image, audio/* → audio, else
 *  document. */
export const fileToContentPart = (file: { bytes_b64: string; mime_type: string }): ContentPart => {
  const mime = file.mime_type && file.mime_type.length > 0 ? file.mime_type : 'application/octet-stream';
  const type: ContentPart['type'] = mime.startsWith('image/')
    ? 'image'
    : mime.startsWith('audio/')
      ? 'audio'
      : 'document';
  return { type, source: { kind: 'base64', media_type: mime, data: file.bytes_b64 } };
};

/** A text file (`text/*`, JSON, XML, …: `filePreviewKind`) as a TEXT part, or
 *  `undefined` when it is not one.
 *
 *  ⛔⛔ WHY. `fileToContentPart` sends everything that is not a picture or a sound
 *  as a `document`, and a document part demands a model that DECLARES document
 *  input, which nothing in the product sets (`modalities` is hand-written JSON
 *  only; Test connection proves pictures). Every shipped recipe that hands an AI
 *  step a `file_ref` hands it TEXT: OCR, pdftotext, docling, markitdown and whisper
 *  output, which the packs tell authors to pass this way. All 28 such steps
 *  (`capture-receipt`, `invoice-intake-watch`, the transcription and meeting
 *  recipes among them) therefore failed with AI_MODALITY_UNSUPPORTED on every
 *  normal setup, while their drives stubbed the AI step. Text is what every model
 *  reads, and an all-text part list demands no modality.
 *
 *  Decoded with the declared charset, else UTF-8, without failing on a bad byte:
 *  a replacement character costs a model nothing. A NUL is binary labelled as
 *  text, so that file keeps the document path rather than handing the model noise. */
export const textFileContentPart = (
  file: { bytes_b64: string; mime_type: string },
): ContentPart | undefined => {
  if (filePreviewKind(file.mime_type ?? '') !== 'text') return undefined;
  const charset = /;\s*charset=([^;]+)/iu.exec(file.mime_type)?.[1]?.trim().replace(/^"|"$/gu, '');
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(charset || 'utf-8'); } catch { decoder = new TextDecoder('utf-8'); }
  const text = decoder.decode(Buffer.from(file.bytes_b64, 'base64'));
  return text.includes('\u0000') ? undefined : { type: 'text', text };
};

/** D-172 P5 / N.8 — resolve an ai-* `llm.data` file ref into multimodal
 *  content parts. Returns a rewritten input carrying `llm.content_parts` (the
 *  media) + a textual `llm.data` placeholder (so the contracted prompt
 *  builder has its required field and the model gets a human-readable hint).
 *  No-op (returns the input unchanged) when: the slug doesn't take a single
 *  `llm.data` (only the batch-capable contracted set qualifies — `ai-compare`
 *  / `ai-prompt` route their payload elsewhere), the caller already supplied
 *  `llm.content_parts`, or `llm.data` is not a file ref. The byte read goes
 *  through the Gateway-gated `fileRead` (A.8/I-4) — never the CAS directly.
 *
 *  `textAsText` sends a text file as a text part (`textFileContentPart`). It is
 *  off for an owner-REVIEWED run: that review pinned the file by content hash, as
 *  a document part, and its last check compares the request it reviewed with the
 *  one about to leave; a text part would differ from it on every run.
 *  Exported for unit testing. */
export const resolveAiFileRef = async (
  slug: string,
  input: Record<string, unknown>,
  fileRead?: FileReadFn,
  run_id?: string,
  options: { textAsText?: boolean } = {},
): Promise<Record<string, unknown>> => {
  const partFor = (file: { bytes_b64: string; mime_type: string }): ContentPart =>
    (options.textAsText === true ? textFileContentPart(file) : undefined) ?? fileToContentPart(file);
  if (!isBatchCapableAISlug(slug)) return input;
  if (input['llm.content_parts'] !== undefined) return input;
  // D-185 Slice 2 — a `temp` ref resolves UNCONDITIONALLY (no Gateway file.read
  // gate; the producing op was already gated, §3.2), confined to THIS run's
  // scratch root so a hand-crafted `{ backing:'temp', path }` can't escape it.
  // Checked BEFORE the CAS branch so it works even when the gated `fileRead` is
  // unwired (an ungated channel).
  const temp = extractTempFileRef(input['llm.data']);
  if (temp) {
    const file = readConfinedTempFile(temp, run_id ?? '');
    const part = partFor(file);
    return {
      ...input,
      'llm.data': `[${part.type}: ${file.filename}]`,
      'llm.content_parts': [part],
    };
  }
  // CAS ref — needs the Gateway-gated `fileRead` (A.8/I-4); inert without it.
  if (!fileRead) return input;
  const recordId = extractFileRecordId(input['llm.data']);
  if (!recordId) return input;
  const file = await fileRead(recordId);
  const part = partFor(file);
  return {
    ...input,
    'llm.data': `[${part.type}: ${file.filename}]`,
    'llm.content_parts': [part],
  };
};

/** Build an LLM adapter that conforms to the Adapter signature.
 *  Re-loads the manifest from the registry since executeLLM needs it
 *  for slug-based routing (contracted vs uncontracted prompts).
 *
 *  The server uses the default adapter registry — anthropic / openai /
 *  openai-compatible / google. Scheduled/headless AI on the server routes
 *  through a free-pool API key or a BYOK slot. */
const createLLMAdapter = (
  manifests: ManifestRegistry,
  llmConfig: LLMConfig | undefined,
  quota: QuotaTracker,
  tabProbe: () => Promise<Set<WebChatTab>>,
  webChatSupported: boolean,
  checkBudget?: (expected: number) => boolean,
  reportUsage?: (tokens: number) => void,
  fileRead?: FileReadFn,
  resolveLlmConfig?: () => LLMConfig | undefined,
  runTokenUsage?: RunTokenUsageSink,
  piiKnownValues?: () => PiiKnownValueSource | undefined,
  piiKnownValuesRuns?: RunKnownValues,
  mailComposeModelSlot?: MailComposeModelSlot,
  connected?: import('@recued/llm').LLMAdapter['complete'],
  ownerClock?: () => OwnerClock,
  piiLedgerStore?: PiiLedgerStore,
): Adapter => {
  const adapters = createDefaultRegistry({ connected });
  const embeddingsAdapters = createDefaultEmbeddingsRegistry();
  return async (resolved) => {
    const run = currentRunAbortContext();
    const signal = run?.signal;
    const assertHandoff = captureProviderHandoffFence();
    assertHandoff();
    const admitAiDispatch = () => {
      assertHandoff();
      run?.before_ai_dispatch?.({
        recipe_id: resolved.stepMeta?.recipe_id,
        step_id: resolved.stepMeta?.step_id,
        ingredient_slug: resolved.slug,
      });
    };
    const guardedAdapters: AdapterRegistry = key => {
      const adapter = adapters(key);
      return { ...adapter, complete: (...args) => { assertHandoff(); return adapter.complete(...args); } };
    };
    const guardedEmbeddings: EmbeddingsAdapterRegistry = key => {
      const adapter = embeddingsAdapters(key);
      return { ...adapter, embed: (...args) => { assertHandoff(); return adapter.embed(...args); } };
    };
    // D-250 § D — ONE sink for both consumers of a provider result, so a future
    // call path cannot wire the budget counter and forget the anchor (or the
    // reverse). The two branches are independent: either may be unwired.
    // ⚠ `run_id` comes off `stepMeta`, which `prefetch.ts` / `step-runner.ts`
    // populate from `ctx.run_id`. A dispatcher that supplies no run id records
    // nothing — the sink drops it rather than bucketing it under a shared key.
    const emitUsage = (usage: TokenUsage): void => {
      reportUsage?.(usage.total_tokens);
      const run_id = resolved.stepMeta?.run_id;
      if (runTokenUsage !== undefined && run_id !== undefined) {
        runTokenUsage.record(run_id, tokenUsageToReport(usage));
      }
    };
    // Drafting uses the selected slot's live configuration and speed. The pin
    // goes into routing after recipe inputs have been validated.
    const config = resolveLlmConfig?.() ?? llmConfig;
    let modelInput = resolved.input;
    if (mailComposeModelSlot) {
      const slot = normalizeLLMSlot(config?.[mailComposeModelSlot], mailComposeModelSlot);
      if (!slot) throw new LLMError('AI_LLM_UNAVAILABLE', 'The selected model slot is unavailable. Choose another model or Automatic.');
      modelInput = { ...modelInput, 'llm.pin_slot': mailComposeModelSlot, 'llm.model_hint': slot.speed };
    }
    // Budget enforcement
    if (checkBudget) {
      const hint = (modelInput['llm.model_hint'] as string) ?? 'quality';
      const expected = hint === 'fast' ? 4000 : 8000;
      if (checkBudget(expected)) {
        throw new Error('AI_TOKEN_BUDGET_EXCEEDED: Daily token budget exhausted. Increase budget via `recued llm set-budget <tokens>` or wait until tomorrow.');
      }
    }
    const manifest = manifests.get(resolved.slug);
    if (!manifest) {
      throw new Error(`LLM adapter: no manifest found for slug '${resolved.slug}'`);
    }
    // D-174 R28 — resolve config PER-USE (a cheap decrypted-SQLite read) so a
    // slot saved after boot applies without a restart; fall back to the boot
    // snapshot when no resolver is wired (tests / out-of-tree). One adapter
    // serves every `kind:'ai'` ingredient, so it gates here when nothing is
    // configured rather than at boot.
    if (!config) {
      throw new LLMError(
        'AI_LLM_UNAVAILABLE',
        'No LLM configured. Set up a model in Settings → AI/Models.',
      );
    }
    // D-174 R28 — embeddings ingredients (`kind:'ai'` + `output.vector`, e.g.
    // `ai-embed`) route to the embeddings executor, NOT the chat executor.
    // Branch BEFORE the chat-only file-ref / PII-match logic — embeddings takes
    // the raw text `llm.data`. The vector is returned to the recipe as the step
    // output; the housekeeping `data_enrichment_vector_index` sidecar is a
    // separate path.
    if (isEmbeddingsManifest(manifest)) {
      return executeEmbedding(manifest, resolved.input, {
        config,
        adapters: signal ? guardedEmbeddings : embeddingsAdapters,
        quota,
        onTokenUsage: emitUsage,
        beforeDispatch: run?.before_ai_dispatch ? admitAiDispatch : undefined,
      });
    }
    // D-172 P5 / N.8 — when an ai-* `llm.data` is a `data.file` (CAS) ref and
    // the boot site wired a Gateway-gated `file.read`, resolve it to multimodal
    // content parts before the call. D-185 Slice 2 — a `temp` ref resolves here
    // too (confined to the run's scratch root) EVEN WITHOUT a wired `fileRead`.
    // Inert (input unchanged) when llm.data is not a file ref — no regression on
    // text calls.
    const reviewed = currentPreapprovalIo();
    const input = await resolveAiFileRef(
      resolved.slug,
      modelInput,
      reviewed ? recordId => reviewed.readAiFile(recordId) : fileRead,
      resolved.stepMeta?.run_id,
      { textAsText: !reviewed },
    );
    assertHandoff();
    // The run's shared matcher when the call carries its run id (the same
    // `stepMeta.run_id` the token sink keys on); else one built for this call.
    const knownValues = piiKnownValuesRuns
      ? piiKnownValuesRuns.forRun(resolved.stepMeta?.run_id)
      : piiKnownValues;
    // D-344 slice C — inside an owner's chat turn, the model that chat runs on, preferred (a reviewed
    // run keeps the slot it was reviewed on).
    const chatChoice = reviewed ? undefined : currentChatModelChoice();
    return executeLLM(manifest, input, {
      config,
      adapters: signal ? guardedAdapters : adapters,
      quota,
      tabProbe,
      webChatSupported,
      onTokenUsage: emitUsage,
      ...(knownValues ? { piiKnownValues: knownValues } : {}),
      // A reviewed call hides as its review did (`preapproval-ai.ts`), which had the step alone, and no run.
      piiShield: piiShieldFor(reviewed ? { own: { step: resolved.own_words?.step } }
        : { ledger: piiLedgerStore?.fork, own: resolved.own_words }),
      ownerClock: ownerClock?.(),
      ...(reviewed ? { matchContext: () => ({ pinSlot: reviewed.aiSlot() }) }
        : chatChoice ? { matchContext: () => ({ prefer: chatChoice }) } : {}),
      beforeComplete: async (request: import('@recued/llm').LLMProviderInvocation) => {
        assertPreapprovalOrdinaryRun(); await reviewed?.beforeAiProvider(resolved, request);
        assertHandoff();
      },
      // The step that hands the request to the provider; nothing in it awaits (`beforeDispatch`). A
      // reviewed call checks its approval here once more (D-261), first, so a refusal spends neither
      // the schedule's AI call nor the source's allowance and is not taken for a sent request.
      beforeDispatch: run?.before_ai_dispatch || reviewed ? () => {
        reviewed?.recheckAiProvider();
        admitAiDispatch();
        reviewed?.markAiProviderEntered();
      } : undefined,
    });
  };
};

/** Default tab-probe — empty. The server doesn't run web-chat; match
 *  uses the pool or BYOK slots instead. Callers that want to revive
 *  the delegation path can inject their own `llmTabProbe`. */
const emptyTabProbe = async (): Promise<Set<WebChatTab>> => new Set();

/** Load vault entries from a JSON file. Top-level object with string values.
 *  Supports nested scoping: { "recued-core": { "hubspot_token": "..." } }. */
export const loadVaultFile = (path: string): Record<string, unknown> => {
  const { readFileSync } = require('node:fs');
  const raw = readFileSync(path, 'utf-8');
  return JSON.parse(raw);
};

/** Create the server-side ingredient executor.
 *  Returns a function matching the IngredientExecutor signature that
 *  the engine expects. */
/** Build a chat adapter that delegates to a connected extension via WebSocket.
 *  Uses the broadcast → claim → confirm → execute protocol. */
const createChatDelegationAdapter = (wsServer: WsServerHandle): Adapter =>
  async (resolved: ResolvedCall) => wsServer.delegateChat(resolved.slug, resolved.input);

export const createServerExecutor = (
  config: ServerExecutorConfig,
): IngredientExecutor => {
  // Server runtime adapter set: HTTP + MCP universal, AI when LLM
  // slot wired, chat delegated via WS when an extension is paired.
  // DOM omitted — server has no browser. Unsupported kinds get
  // INGREDIENT_ADAPTER_ALL_FAILED placeholders from the factory.
  const ai = createLLMAdapter(
    config.manifests,
    config.llmConfig,
    config.llmQuota ?? createQuotaTracker(),
    config.llmTabProbe ?? emptyTabProbe,
    config.llmWebChatSupported ?? false,
    config.checkTokenBudget,
    config.onTokenUsage,
    config.fileRead,
    config.resolveLlmConfig,
    config.runTokenUsage,
    config.piiKnownValues,
    config.piiKnownValuesRuns,
    undefined,
    config.connectedAi,
    config.ownerClock,
  );
  const adapterRegistry = createAdapterRegistry({
    http: reviewedHttp,
    mcp: runMcp,
    // D-174 R28 — always wire the AI adapter; it resolves config PER-USE
    // (`resolveLlmConfig`) and surfaces AI_LLM_UNAVAILABLE when nothing is
    // configured, rather than gating on a boot `slot_1` snapshot (which never
    // saw a post-boot slot, and excluded embeddings-only configs entirely).
    ai,
    chat: config.wsServer ? createChatDelegationAdapter(config.wsServer) : undefined,
    // D-169 P0 follow-on — DOM-ingredient runner consumer. Materialises
    // the `dom` adapter slot when the WS layer has wired a bridge
    // dispatcher accessor. Without `bridgeDispatcherRef`, the slot stays
    // at the registry's default `unsupported('dom', ...)` placeholder
    // (`INGREDIENT_ADAPTER_ALL_FAILED` for kind: 'dom') matching the
    // pre-D-169 server posture. The accessor is invoked per dispatch
    // so the late-bound dispatcher handle from `createWebSocketUpgrade`
    // is picked up after the executor has been built.
    dom: config.bridgeDispatcherRef
      ? createBridgeDomAdapter({
          manifests: config.manifests,
          getDispatcher: config.bridgeDispatcherRef,
          // D-335 slice AD — a batch's ask step puts its question through this same AI adapter.
          askModel: ai,
          // D-335 slice AP — a file a page links to, kept among the owner's files. D-345 slice E — fetched
          // by the server first when its address is public.
          ...(config.browserFiles ? { files: config.browserFiles, fetchFile: createPublicFileFetch() } : {}),
        })
      : undefined,
    // D-125 P3.1 — connection adapter shell. Per-kind handlers (api /
    // mcp / notification) ship in P4.x; absent handlers throw
    // `INGREDIENT_ADAPTER_ALL_FAILED` with `kind: 'connection.<kind>'`
    // at dispatch time. Skipping the slot when no store is wired keeps
    // D-126's kind-named `unsupported('connection')` default in place for
    // dbless harnesses — INGREDIENT_ADAPTER_ALL_FAILED naming the unwired
    // store, NOT a "not yet shipped" claim. P3/P4.x all shipped.
    //
    // D-125 P3.2 — `auditLog` (when wired) feeds the per-dispatch
    // emitter that lands one `connection_<kind>` activity row per call.
    // The emitter resolves `intent` from `manifests.get(slug).permission`
    // at emission time (no contract change to ResolvedCall). Audit
    // sink failures are swallowed by the adapter's try/catch — back-
    // pressure can't break recipe runs.
    connection: config.connectionStore
      ? createConnectionAdapter({
          store: config.connectionStore,
          ...(config.auditLog || config.observeConnectionAudit
            ? {
                emitAudit: createConnectionAuditEmitter(
                  config.manifests,
                  config.auditLog,
                  config.observeConnectionAudit,
                ),
              }
            : {}),
          // D-177 P2b — per-tool classification gate for the kernel
          // connection-mcp-{read,write} dispatch surfaces (no-op for
          // every other slug; absent in dbless harnesses).
          ...(config.connectionGateDispatch
            ? { gateDispatch: config.connectionGateDispatch }
            : {}),
          // D-125 P4.1 (api) + P4.2 (mcp) + P4.3 (notification). Each
          // handler is wired only when the boot site supplies its
          // deps; absent deps leave the kind at P3.1's placeholder
          // (clean `INGREDIENT_ADAPTER_ALL_FAILED`).
          handlers: {
            ...(config.connectionApi
              ? { api: withConnectionWriteCache(config.connectionStore, createConnectionApiHandler(reviewedApiDeps(config.connectionApi))) }
              : {}),
            ...(config.connectionMcp
              ? { mcp: withConnectionWriteCache(config.connectionStore, createConnectionMcpHandler(reviewedMcpDeps(config.connectionMcp))) }
              : {}),
            ...(config.connectionNotification
              ? { notification: createConnectionNotificationHandler(config.connectionNotification) }
              : {}),
          },
        })
      : undefined,
  });
  const kernelAdapter = config.kernelDispatchers
    ? createKernelAdapter(config.kernelDispatchers)
    : undefined;

  return createIngredientExecutor({
    manifestLoader: asManifestLoader(config.manifests),
    adapterRegistry,
    kernelAdapter,
    resolveRefs: undefined,
  });
};

/** Create namespace stores for a single execution.
 *  The `resolveRefs` function is wired into the executor's dispatch layer
 *  so vault/config/context references in ingredient inputs get resolved. */
export const createNamespaceStores = (
  vault: Record<string, unknown>,
  config: Record<string, unknown>,
  context: Record<string, unknown>,
): NamespaceStores => ({
  vault,
  config,
  context,
  meta: {},
  step: {},
});

/** Create an ingredient executor with ref resolution bound to specific stores.
 *  This wraps the base executor to resolve {{vault.*}}, {{config.*}} etc.
 *  in ingredient inputs before they're dispatched to adapters.
 *
 *  When config.cacheStore is set, the returned executor is additionally
 *  wrapped with withIngredientCache using the pair-scoped instance id.
 *  Category + risk_tier policy from derivePolicy determines what gets
 *  memoized; action/write/admin/destructive are bypassed. */
export const createBoundExecutor = (
  config: ServerExecutorConfig,
  stores: NamespaceStores,
  recipeContext?: { recipe_id: string; recipe_ttl: number; mailComposeModelSlot?: MailComposeModelSlot },
  /** D-145 engine-wiring slice 3b.3 — `withIngredientCache` `onStatus`
   *  observer. Forwarded straight into the L1 ingredient cache so the
   *  commit Gateway can flag an L1-hit commit `cached`. Only consumed
   *  on the cache-enabled branch below (cacheStore + instanceId +
   *  recipeContext all set); ignored otherwise. */
  onCacheStatus?: IngredientCacheOptions['onStatus'],
  resultEvidence?: IngredientCacheOptions['resultEvidence'],
  /** Host freshness fence, checked across cache awaits and before provider I/O. */
  checkConnectionRevisions?: () => void,
  /** Host run signal; never supplied through recipe arguments or step metadata. */
  runAbortSignal?: AbortSignal,
): IngredientExecutor => {
  const cacheScopes = createConnectionCacheScopes(config.connectionStore, {
    manifest: slug => config.manifests.get(slug),
    gateDispatch: config.connectionGateDispatch,
    recoverySignal: runAbortSignal,
    checkRecovery: () => { assertPreapprovalOrdinaryRun(); checkConnectionRevisions?.(); },
    processIdentity: spec => preapprovalHash([config.connectionMcp?.processIdentity?.(spec) ?? null,
      describeProcessBinding({ ...spec, env: buildStdioMcpEnvironment(spec.env) })]),
  });
  // D-103 Phase A: bound executor must also register the kernel adapter
  // when the server wires in-process shared-store dispatchers. Without
  // this, recipes invoked via handleExecute (MCP / rpc / scheduler) hit
  // `INGREDIENT_ADAPTER_ALL_FAILED` on any shared-* step — even though
  // the non-bound createServerExecutor path works fine.
  const ai = createLLMAdapter(
    config.manifests,
    config.llmConfig,
    config.llmQuota ?? createQuotaTracker(),
    config.llmTabProbe ?? emptyTabProbe,
    config.llmWebChatSupported ?? false,
    config.checkTokenBudget,
    config.onTokenUsage,
    config.fileRead,
    config.resolveLlmConfig,
    config.runTokenUsage,
    config.piiKnownValues,
    config.piiKnownValuesRuns,
    recipeContext?.mailComposeModelSlot,
    config.connectedAi,
    config.ownerClock,
    config.piiLedgerStore,
  );
  const adapterRegistry = createAdapterRegistry({
    http: reviewedHttp,
    mcp: runMcp,
    // D-174 R28 — always wire the AI adapter (per-use config resolution); see
    // createServerExecutor for the rationale.
    ai,
    chat: config.wsServer ? createChatDelegationAdapter(config.wsServer) : undefined,
    // D-169 P0 follow-on — DOM-ingredient runner consumer. Materialises
    // the `dom` adapter slot when the WS layer has wired a bridge
    // dispatcher accessor. Without `bridgeDispatcherRef`, the slot stays
    // at the registry's default `unsupported('dom', ...)` placeholder
    // (`INGREDIENT_ADAPTER_ALL_FAILED` for kind: 'dom') matching the
    // pre-D-169 server posture. The accessor is invoked per dispatch
    // so the late-bound dispatcher handle from `createWebSocketUpgrade`
    // is picked up after the executor has been built.
    dom: config.bridgeDispatcherRef
      ? createBridgeDomAdapter({
          manifests: config.manifests,
          getDispatcher: config.bridgeDispatcherRef,
          // D-335 slice AD — a batch's ask step puts its question through this same AI adapter.
          askModel: ai,
          // D-335 slice AP — a file a page links to, kept among the owner's files. D-345 slice E — fetched
          // by the server first when its address is public.
          ...(config.browserFiles ? { files: config.browserFiles, fetchFile: createPublicFileFetch() } : {}),
        })
      : undefined,
    // D-125 P3.1 — connection adapter shell. Per-kind handlers (api /
    // mcp / notification) ship in P4.x; absent handlers throw
    // `INGREDIENT_ADAPTER_ALL_FAILED` with `kind: 'connection.<kind>'`
    // at dispatch time. Skipping the slot when no store is wired keeps
    // D-126's kind-named `unsupported('connection')` default in place for
    // dbless harnesses — INGREDIENT_ADAPTER_ALL_FAILED naming the unwired
    // store, NOT a "not yet shipped" claim. P3/P4.x all shipped.
    //
    // D-125 P3.2 — `auditLog` (when wired) feeds the per-dispatch
    // emitter that lands one `connection_<kind>` activity row per call.
    // The emitter resolves `intent` from `manifests.get(slug).permission`
    // at emission time (no contract change to ResolvedCall). Audit
    // sink failures are swallowed by the adapter's try/catch — back-
    // pressure can't break recipe runs.
    connection: config.connectionStore
      ? createConnectionAdapter({
          store: config.connectionStore,
          ...(config.auditLog || config.observeConnectionAudit
            ? {
                emitAudit: createConnectionAuditEmitter(
                  config.manifests,
                  config.auditLog,
                  config.observeConnectionAudit,
                ),
              }
            : {}),
          // D-177 P2b — per-tool classification gate for the kernel
          // connection-mcp-{read,write} dispatch surfaces (no-op for
          // every other slug; absent in dbless harnesses).
          ...(config.connectionGateDispatch
            ? { gateDispatch: config.connectionGateDispatch }
            : {}),
          // D-125 P4.1 (api) + P4.2 (mcp) + P4.3 (notification). Each
          // handler is wired only when the boot site supplies its
          // deps; absent deps leave the kind at P3.1's placeholder
          // (clean `INGREDIENT_ADAPTER_ALL_FAILED`).
          handlers: {
            ...(config.connectionApi
              ? { api: withConnectionWriteCache(config.connectionStore, createConnectionApiHandler(reviewedApiDeps(config.connectionApi, checkConnectionRevisions, cacheScopes))) }
              : {}),
            ...(config.connectionMcp
              ? { mcp: (() => {
                const handler = createConnectionMcpHandler(reviewedMcpDeps(config.connectionMcp, cacheScopes, checkConnectionRevisions));
                return withConnectionWriteCache(config.connectionStore!, async (...args: Parameters<typeof handler>) => {
                  await cacheScopes.validateRecord(args[0]);
                  return handler(...args);
                });
              })() }
              : {}),
            ...(config.connectionNotification
              ? { notification: createConnectionNotificationHandler(config.connectionNotification) }
              : {}),
          },
        })
      : undefined,
  });
  const kernelAdapter = config.kernelDispatchers
    ? createKernelAdapter(config.kernelDispatchers)
    : undefined;

  // D-402 slice B4 — an Act call's data steps carry `{{item.*}}` templates that Act's own data engine
  // binds per item, so outside a foreach (where nothing else is `item`) they reach it unresolved, as
  // they do from the toolkit. Row conditionals always bind to the captured row.
  const resolveRefs = (obj: Record<string, unknown>, slug?: string) =>
    resolveDeep(obj, stores, slug === 'dom-act'
      ? { deferItem: stores.item === undefined, deferBrowserRowConditional: true } : undefined) as Record<string, unknown>;

  const raw = createIngredientExecutor({
    manifestLoader: async slug => {
      const manifest = config.manifests.get(slug);
      cacheScopes.validateManifest(manifest);
      return manifest;
    },
    adapterRegistry,
    kernelAdapter,
    resolveRefs: (obj, slug) => {
      const resolved = resolveRefs(obj, slug);
      cacheScopes.validateInput(resolved);
      return resolved;
    },
    ownWords: (obj) => ({ step: ownWordsOf(obj, stores.config), settings: stores.config }),
  });

  const guard = (executor: IngredientExecutor): IngredientExecutor => checkConnectionRevisions
    ? async (...args) => {
      checkConnectionRevisions();
      const result = await executor(...args);
      checkConnectionRevisions();
      return result;
    }
    : executor;
  const guardedRaw = guard(raw);
  if (!config.cacheStore || !config.instanceId || !recipeContext) {
    return async (slug, input, stepOutput, stepOptions, stepMeta) => {
      // Fresh calls also capture the source account before asynchronous work.
      try { resultEvidence?.({ slug, input, stepMeta }); } catch { /* optional host metadata */ }
      return guardedRaw(slug, input, stepOutput, stepOptions, stepMeta);
    };
  }

  return guard(withIngredientCache(guardedRaw, {
    cacheScope: cacheScopes.cacheScope,
    manifestLoader: async (slug) => config.manifests.get(slug) ?? null,
    store: config.cacheStore,
    recipe_ttl: recipeContext.recipe_ttl,
    recipe_id: recipeContext.recipe_id,
    // D-103: cache key no longer includes instance_id.
    max_bytes: config.cacheMaxBytes,
    resolveRefs,
    // D-145 engine-wiring slice 3b.3 — surface L1 cache hits to the
    // commit Gateway. Conditional spread keeps the option absent when
    // no observer is wired (the cache wrapper's own default).
    ...(onCacheStatus ? { onStatus: onCacheStatus } : {}),
    ...(resultEvidence ? { resultEvidence } : {}),
  }));
};
