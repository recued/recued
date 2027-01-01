/** D-125 Phase 4.2 — `connection.mcp` per-kind handler.
 *
 *  Second per-kind handler under the `connection` adapter (after
 *  P4.1's api). Implements MCP tool invocation for `kind: 'connection'
 *  + connection_kind: 'mcp'` ingredients, replacing the P3.1
 *  placeholder that surfaces `INGREDIENT_ADAPTER_ALL_FAILED` with
 *  `kind: 'connection.mcp'`.
 *
 *  Wire shape (spec § 4.2):
 *
 *    Input — `params` after the shell strips `connection_kind` +
 *    `connection`. Exactly ONE operation selector (tool wins if present,
 *    backward-compat):
 *      - tool: MCP tool name → `tools/call` (string).
 *      - args: tool arguments object (optional, defaults to `{}`).
 *      - resource: MCP resource uri → `resources/read` (string). The
 *        read-only resource primitive the watch poll-source diffs.
 *      - resources_list: true → `resources/list` (enumerate resources).
 *      - timeout_ms: per-call timeout (optional, clamped via
 *        `resolveTimeoutMs`).
 *
 *    Output — spec § 4.2:
 *      `{ status: 'ok' | 'tool_error',
 *         result: <tool result | resource contents | resource list>,
 *         headers: undefined }`
 *      A JSON-RPC error envelope, or an MCP `tools/call` result carrying
 *      `isError: true`, maps to `tool_error` so wrapper recipes can branch
 *      without unwrapping either protocol error shape. Network failures and
 *      HTTP-level errors throw `IngredientError` (NETWORK_ERROR / STEP_TIMEOUT
 *      / ACTION_DELIVERY_UNCERTAIN).
 *
 *  Connection record shape (per spec § A.5 + § 2.4):
 *    - `record.config.transport`: 'sse' | 'websocket' | 'stdio'.
 *    - `record.config.endpoint`: URL (sse / ws). For stdio instead:
 *      `record.config.{command, args?, env?}` (the launch spec).
 *    - `record.auth`: typed `ConnectionAuth` (decoded by the boot site
 *      via `decodeAuth(record)`).
 *    - `record.health.tools`: cached tool list from the most recent
 *      probe (P2.4). When present, the handler validates `input.tool`
 *      against it and surfaces `MCP_TOOL_NOT_FOUND` early. When
 *      absent (probe not yet run), validation is skipped and the
 *      server's own JSON-RPC error envelope surfaces.
 *
 *  Transport status — ships all three: `sse` (Streamable HTTP — POST
 *  JSON-RPC to the endpoint), `websocket` (D-125 §920 — a long-lived
 *  JSON-RPC socket with the bearer in the upgrade handshake), and `stdio`
 *  (D-125 §921 — a spawned child process, newline-framed JSON-RPC over
 *  stdin/stdout). `websocket` + `stdio` open through injected capabilities
 *  (`wsConnect` / `spawnStdioMcp`) since `ws` + `child_process` are
 *  Node-only and `packages/` can't import `backend/`; both surface
 *  `MCP_TRANSPORT_NOT_IMPLEMENTED` in a runtime that supplies no such
 *  capability (the ext / dbless harnesses).
 *
 *  Idle teardown — an in-memory `Map<pk, McpClient>` with
 *  `last_used_at` bumped on every dispatch + a lazy reaper that prunes
 *  idle entries on the next access. SSE-as-HTTP-POST is stateless, so
 *  reaping is a metadata-only no-op; a `websocket` / `stdio` entry carries
 *  a live `McpStreamSession`, which the reaper (and mid-dispatch eviction)
 *  closes (the ws socket / the stdio child).
 *
 *  Bytes telemetry — populates `ctx.setBytes(in, out)` with the
 *  request envelope length + response envelope length. Audit shell
 *  threads these into the `bytes_in` / `bytes_out` emission fields. */

import {
  CONNECTION_API_TIMEOUT_MS,
  MCP_CLIENT_IDLE_TIMEOUT_MS,
  validateHeaderAuthEntries,
  describeHeaderAuthIssue,
  foldConnectionDispatchHealth,
  canonicalArgHash,
} from '@recued/contracts';
import type {
  ConnectionAuth,
  ConnectionHealth,
  ConnectionRow,
  McpTransport,
  McpToolDescriptor,
  ConnectionDispatchOutcome,
  ToolProgress,
} from '@recued/contracts';
import { createMcpProgressReceiver, withMcpProgressToken } from './mcp-progress.js';
import { connectionAuthSecrets } from './connection-auth-secrets.js';
import { hideValues } from './hide-values.js';
import type { ConnectionHandlerCtx, ConnectionKindHandler } from './connection.js';
import { IngredientError, type ResolvedCall } from './types.js';
import { resolveTimeoutMs, isWriteRiskTier } from './timeout.js';
import { CrossOriginRedirectError, fetchOriginPinned } from './origin-pinned-fetch.js';
import { limitReached, vendorLimit } from './vendor-limit.js';
import {
  createEnsureFreshAuth,
  type EnsureFreshAuthDeps,
} from './connection-api.js';
import {
  DEFAULT_RESPONSE_BODY_MAX_BYTES,
  discardResponseBody,
  readBoundedResponseText,
  ResponseBodyTooLargeError,
} from './bounded-response-body.js';
import {
  MCP_LEGACY_PROTOCOL_VERSION,
  MCP_MODERN_PROTOCOL_VERSION,
  MCP_NEGOTIATION_PROBE_TIMEOUT_MS,
  handshakeMcpHttpHeaders,
  isMcpServerMessage,
  isModernMcpProtocolError,
  mcpHttpHeaderBindingsFromSchema,
  mcpProtocolEra,
  mcpServerRequestReply,
  mergeMcpHttpHeaders,
  modernMcpHttpHeaders,
  modernMcpRequestMeta,
  modernMcpToolArgumentHeaders,
  selectMcpDiscoverVersion,
  selectMcpLegacyInitializeVersion,
  unsupportedMcpResultType,
  withModernMcpRequestMeta,
  type McpAcknowledgedNotifications,
  type McpImplementationInfo,
  type McpHttpHeaderBinding,
  type RecuedMcpProtocolVersion,
} from './mcp-protocol.js';

const KNOWN_TRANSPORTS: ReadonlySet<McpTransport> = new Set<McpTransport>([
  'sse',
  'websocket',
  'stdio',
]);
const PROTOTYPE_SENSITIVE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: unknown;
}

interface JsonRpcErrorEnvelope {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number;
  result?: unknown;
  error?: JsonRpcErrorEnvelope;
}

/** A host page fence can raise the shared RPC error before transport I/O.
 * Preserve that refusal through setup and stream adapters. */
const isConnectionAdmissionError = (error: unknown): error is Error => error instanceof IngredientError
  || error instanceof Error && Reflect.get(error, 'code') === 'connection_changed';

const isRunCancellation = (error: unknown): error is IngredientError =>
  error instanceof IngredientError && error.code === 'run_killed';

interface McpHttpEnvelopeRead {
  envelope: JsonRpcResponse;
  byteLength: number;
}

/** Consume an SSE response incrementally. The callback returns true once the
 * caller has its terminal event; the reader is then cancelled instead of
 * waiting for a server that keeps the HTTP response open. */
const consumeMcpSse = async (
  response: Response,
  onEvent: (event: { event?: string; data: string }) => boolean,
  limitTotal = true,
): Promise<number> => {
  const body = response.body;
  if (body === null) throw new Error('MCP SSE response had no body');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];
  let bytesRead = 0;
  let eventBytes = 0;

  const dispatchEvent = (): boolean => {
    if (dataLines.length === 0) {
      eventName = undefined;
      eventBytes = 0;
      return false;
    }
    const done = onEvent({
      ...(eventName !== undefined ? { event: eventName } : {}),
      data: dataLines.join('\n'),
    });
    eventName = undefined;
    dataLines = [];
    eventBytes = 0;
    return done;
  };
  const consumeLine = (rawLine: string): boolean => {
    eventBytes += new TextEncoder().encode(rawLine).byteLength + 1;
    if (eventBytes > DEFAULT_RESPONSE_BODY_MAX_BYTES) {
      throw new ResponseBodyTooLargeError(
        DEFAULT_RESPONSE_BODY_MAX_BYTES,
        eventBytes,
      );
    }
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') return dispatchEvent();
    if (line.startsWith(':')) return false;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value;
    else if (field === 'data') dataLines.push(value);
    return false;
  };

  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytesRead += chunk.value.byteLength;
      if (limitTotal && bytesRead > DEFAULT_RESPONSE_BODY_MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new ResponseBodyTooLargeError(
          DEFAULT_RESPONSE_BODY_MAX_BYTES,
          bytesRead,
        );
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline === -1) break;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (consumeLine(line)) {
          void reader.cancel().catch(() => undefined);
          return bytesRead;
        }
      }
    }
    buffer += decoder.decode();
    if (buffer !== '' && consumeLine(buffer)) return bytesRead;
    dispatchEvent();
    return bytesRead;
  } finally {
    try { reader.releaseLock(); } catch { /* cancellation owns cleanup */ }
  }
};

/** Read either legal modern HTTP response representation: one JSON object or
 * a response-scoped SSE stream. Notifications on SSE are skipped until the
 * final response carrying `expectedId` arrives.
 *
 * A request the server sends on that stream (it names a `method`) is never
 * taken for the response, even with the same id: servers number their own
 * requests, and a `ping` sharing Recued's id used to resolve the call with an
 * empty result while the real answer was dropped. It goes to
 * `onServerRequest`, whose caller can post the answer back. */
export const readMcpHttpEnvelope = async (
  response: Response,
  expectedId: number,
  onServerRequest?: (request: { id: string | number; method: string }) => void,
  onProgress?: (params: unknown) => void,
): Promise<McpHttpEnvelopeRead> => {
  const isOurResponse = (candidate: JsonRpcResponse): boolean => {
    if (isMcpServerMessage(candidate)) {
      const { id, method } = candidate;
      if (id === undefined && method === 'notifications/progress') onProgress?.(candidate.params);
      if (onServerRequest !== undefined && (typeof id === 'string' || typeof id === 'number')) {
        onServerRequest({ id, method });
      }
      return false;
    }
    return candidate.jsonrpc === '2.0' && candidate.id === expectedId;
  };
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('text/event-stream')) {
    const read = await readBoundedResponseText(response);
    return {
      envelope: JSON.parse(read.text) as JsonRpcResponse,
      byteLength: read.byteLength,
    };
  }
  // Server-side probes use a bounded, already-buffered Response-shaped
  // adapter. Preserve SSE decoding for that seam while native fetch takes the
  // incremental path below and can stop before EOF.
  if ((response as Response & { body?: ReadableStream<Uint8Array> | null }).body === undefined) {
    const read = await readBoundedResponseText(response);
    for (const block of read.text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data === '') continue;
      try {
        const candidate = JSON.parse(data) as JsonRpcResponse;
        if (isOurResponse(candidate)) {
          return { envelope: candidate, byteLength: read.byteLength };
        }
      } catch {
        // Ignore malformed/non-JSON events until a matching response appears.
      }
    }
    throw new Error(`MCP SSE response ended before JSON-RPC id ${expectedId}`);
  }
  let envelope: JsonRpcResponse | undefined;
  const byteLength = await consumeMcpSse(response, ({ data }) => {
    let candidate: JsonRpcResponse;
    try {
      candidate = JSON.parse(data) as JsonRpcResponse;
    } catch {
      return false;
    }
    if (isOurResponse(candidate)) {
      envelope = candidate;
      return true;
    }
    return false;
  });
  if (envelope === undefined) {
    throw new Error(`MCP SSE response ended before JSON-RPC id ${expectedId}`);
  }
  return { envelope, byteLength };
};

/** A connection name and endpoint can stay fixed while its account changes.
 * Keep credentials opaque in pool keys and exclude routine health/use updates. */
const sessionAccountKey = (row: ConnectionRow): string => canonicalArgHash({
  enrolled_at: row.enrolled_at, auth: row.auth_ciphertext, config: row.config_json,
  subtype: row.subtype ?? null, scope: row.subresource_path ?? null,
  granted_scopes: row.granted_scopes_json ?? null,
}).canonical_payload_hash;

/** Pool entry per connection record. Modern HTTP holds metadata only; legacy
 * HTTP+SSE, websocket, and stdio carry a live `McpStreamSession`. */
interface McpClient {
  transport: McpTransport;
  /** Reuse key includes the account identity and endpoint/command. A changed
   * enrollment, credential or target closes the old authenticated session. */
  endpoint: string;
  /** Wall-clock ms of the most recent successful dispatch. The reaper
   *  prunes entries whose `last_used_at` is older than
   *  `MCP_CLIENT_IDLE_TIMEOUT_MS`. */
  last_used_at: number;
  /** Live long-lived session for `transport: 'websocket' | 'stdio'`.
   *  Absent for `sse` (stateless). The reaper / eviction closes it. */
  session?: McpStreamSession;
  /** Negotiated wire revision for stateless HTTP. Stream sessions retain the
   * same selection on the session itself. */
  protocolVersion?: RecuedMcpProtocolVersion;
  protocolFlight?: Promise<RecuedMcpProtocolVersion>;
  /** `Mcp-Session-Id` minted by a handshake-era Streamable HTTP server during
   * `initialize`, echoed on every later POST. Absent for the modern era (which
   * removed sessions) and for servers that mint none. */
  httpSessionId?: string;
  /** Validated 2026-07-28 custom HTTP header bindings keyed by tool name. */
  toolHeaderBindings?: Map<string, McpHttpHeaderBinding[]>;
}

/** D-428 §5.3 — take the connection's own keys out of the error fields the gateway quotes.
 *  This is the transport's freshly parsed answer, before either audience's length limit. */
const toolError = (result: unknown, keys: readonly string[]) => {
  if (typeof result === 'string') result = hideValues(result, keys);
  if (result !== null && typeof result === 'object') {
    const error = result as Record<string, unknown>;
    if (typeof error.message === 'string') error.message = hideValues(error.message, keys);
    if (Array.isArray(error.content)) {
      for (const part of error.content) {
        if (typeof part?.text === 'string') part.text = hideValues(part.text, keys);
      }
    }
  }
  return { status: 'tool_error' as const, result, headers: undefined };
};

/** Map a JSON-RPC response envelope to the spec § 4.2 output shape —
 * shared by all transports. A server-returned error envelope, or the MCP
 * `CallToolResult.isError` form, maps to `tool_error`; otherwise `result`
 * carries the tool result / resource contents / resource list. */
const envelopeToShape = (
  envelope: JsonRpcResponse,
  isToolCall: boolean,
  keys: readonly string[],
): { status: 'ok' | 'tool_error'; result: unknown; headers: undefined } => {
  if (envelope.error) {
    return toolError(envelope.error, keys);
  }
  // MCP tools/call reports an invoked-tool failure inside a successful
  // JSON-RPC result (`CallToolResult.isError`), not as a JSON-RPC error
  // envelope. Treating that as `ok` makes downstream result-path extraction
  // hide the real peer refusal behind a misleading "path missing" error.
  if (
    isToolCall
    && envelope.result !== null
    && typeof envelope.result === 'object'
    && !Array.isArray(envelope.result)
    && (envelope.result as { isError?: unknown }).isError === true
  ) {
    return toolError(envelope.result, keys);
  }
  // 2026-07-28 polymorphic results. Recued consumes only `complete`; anything
  // else (today, MRTR's `input_required`) is a request for more input, not an
  // answer, and MUST NOT reach the recipe as one.
  const unsupported = unsupportedMcpResultType(envelope.result);
  if (unsupported !== undefined) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: server returned an unsupported MCP resultType '${unsupported}' — Recued declares no client capabilities and cannot satisfy a multi-round-trip request`,
      { result_type: unsupported },
    );
  }
  return { status: 'ok', result: envelope.result, headers: undefined };
};

/** Per-dispatch params shared by the websocket + stdio paths (hoisted
 *  above the transport branch in the handler so both reuse one definition). */
interface StreamDispatchParams {
  onProgress?: (progress: ToolProgress) => void;
  method: string;
  jsonRpcParams: unknown;
  subject: string;
  subjectMeta: Record<string, string>;
  isWrite: boolean;
  timeoutMs: number;
}

/** Map a websocket / stdio dispatch failure to the ingredient error
 *  taxonomy — identical for both stream transports (the channel either
 *  delivers a JSON-RPC response or fails; there is no HTTP status). A
 *  `tools/call` write that may have committed before the channel died →
 *  ACTION_DELIVERY_UNCERTAIN; an `AbortError`-named cause (timeout) →
 *  STEP_TIMEOUT; otherwise NETWORK_ERROR. An already-classified
 *  IngredientError is rethrown by the caller before reaching here. */
const mapStreamDispatchError = (
  e: unknown,
  record: ConnectionRow,
  call: ResolvedCall,
  d: StreamDispatchParams,
): IngredientError => {
  const isAbort = (e as Error).name === 'AbortError';
  if (d.isWrite) {
    return new IngredientError(
      'ACTION_DELIVERY_UNCERTAIN',
      `MCP write to '${record.name}' ${d.subject} ${isAbort ? `timed out after ${d.timeoutMs}ms` : `failed: ${(e as Error).message}`} — outcome cannot be confirmed, please verify state in the target system before retrying`,
      { slug: call.slug, name: record.name, ...d.subjectMeta, cause: isAbort ? 'timeout' : 'network' },
    );
  }
  if (isAbort) {
    return new IngredientError(
      'STEP_TIMEOUT',
      `connection.mcp call to '${record.name}' ${d.subject} timed out after ${d.timeoutMs}ms`,
      { slug: call.slug, name: record.name, ...d.subjectMeta },
    );
  }
  return new IngredientError(
    'NETWORK_ERROR',
    `connection.mcp call to '${record.name}' ${d.subject} failed: ${(e as Error).message}`,
    { slug: call.slug, name: record.name, ...d.subjectMeta },
  );
};

// ────────────────────────────────────────────────────────────────
// Stream transports (websocket §920 / stdio §921) — injected channel
//   + one shared session (JSON-RPC id-correlation + initialize handshake)
// ────────────────────────────────────────────────────────────────

/** Identifies this client in the handshake's `clientInfo`. */
const MCP_CLIENT_INFO = { name: 'recued-connection-mcp', version: '1' } as const;

/** A live, opened bidirectional MCP message channel as the portable
 *  handler sees it — one framed JSON-RPC message per `send` / `onMessage`
 *  event. Both stateful transports satisfy it: a `ws` socket (the bearer
 *  rides the upgrade handshake, §920) and a spawned stdio child
 *  (newline-framed JSON-RPC over stdin/stdout, §921). Deliberately
 *  minimal + transport-agnostic — NOT `ws`'s / `child_process`'s type —
 *  so `packages/ingredients` stays free of those Node-only imports (the
 *  public boundary: nothing in `packages/` imports `backend/`). The boot
 *  site supplies the concrete implementations (`mcp-ws-connector.ts` /
 *  `mcp-stdio-spawner.ts`); tests inject mocks. */
export interface McpStreamHandle {
  /** Send one framed JSON-RPC message (already serialized to a string).
   * Async admission failures reject this request; channel death uses onError. */
  send: (data: string) => void | Promise<void>;
  /** Register a per-frame text listener. The handler registers exactly
   *  one router that correlates responses by JSON-RPC id. */
  onMessage: (listener: (data: string) => void) => void;
  /** Fires once when the channel closes for any reason (clean or error). */
  onClose: (listener: (info: { code?: number; reason?: string }) => void) => void;
  /** Fires on a channel-level error (may precede / replace `onClose`). */
  onError: (listener: (err: Error) => void) => void;
  /** Close the channel. Idempotent. */
  close: () => void;
}

/** Back-compat alias — the ws connector implements this name. */
export type WsClientHandle = McpStreamHandle;
/** The stdio spawner implements this name (same shape; a spawned child). */
export type StdioClientHandle = McpStreamHandle;

/** Opens a WebSocket to `url`, resolving once the socket is OPEN — the
 *  bearer / custom-auth headers ride in the upgrade handshake per D-125
 *  §920/§339. Rejects on connect failure / non-101 response / abort (the
 *  caller maps the rejection to the ingredient error taxonomy; an
 *  `AbortError`-named rejection → STEP_TIMEOUT). The implementation MUST
 *  NOT follow cross-origin redirects — the WS equivalent of the sse
 *  path's `fetchOriginPinned` origin pinning. */
export type WsConnect = (
  url: string,
  opts: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<WsClientHandle>;

/** Spawns a stdio MCP child process (D-125 §921), resolving once the
 *  child has started (the MCP server reads the `initialize` request from
 *  stdin when ready; the OS pipe buffers it). Rejects on spawn failure
 *  (ENOENT, …) or abort. The implementation MUST use `shell: false` + an
 *  explicit args array (no shell parsing) and curate a minimal env
 *  (PATH/HOME + the spec's `env`), and MUST hide the spec's `secrets` in
 *  whatever it reports of the program's own output. The command is user-enrolled
 *  (Settings → Connections), never pack-injected — see the handler. */
export type StdioSpawn = (
  spec: StdioMcpLaunchSpec,
  opts: { signal?: AbortSignal },
) => Promise<StdioClientHandle>;

/** Open the two-endpoint HTTP+SSE transport defined by MCP 2024-11-05.
 * The GET stream announces the message endpoint and carries responses; each
 * outbound JSON-RPC message is POSTed to that same-origin endpoint. */
const openLegacyMcpSseHandle = async (
  fetchImpl: typeof fetch,
  endpointUrl: URL,
  baseHeaders: Record<string, string>,
  timeoutMs: number,
): Promise<McpStreamHandle> => {
  const controller = new AbortController();
  const messageListeners: Array<(data: string) => void> = [];
  const closeListeners: Array<(info: { code?: number; reason?: string }) => void> = [];
  const errorListeners: Array<(error: Error) => void> = [];
  let closed = false;
  let messageEndpoint: URL | undefined;
  let endpointResolve: (() => void) | undefined;
  let endpointReject: ((error: Error) => void) | undefined;
  const endpointReady = new Promise<void>((resolve, reject) => {
    endpointResolve = resolve;
    endpointReject = reject;
  });
  const close = (reason = 'client closed'): void => {
    if (closed) return;
    closed = true;
    controller.abort();
    for (const listener of closeListeners) listener({ reason });
  };
  const fail = (error: Error): void => {
    if (closed) return;
    for (const listener of errorListeners) listener(error);
    endpointReject?.(error);
    close(error.message);
  };

  let streamResponse: Response;
  try {
    streamResponse = await fetchOriginPinned(fetchImpl, endpointUrl.toString(), {
      method: 'GET',
      headers: {
        ...baseHeaders,
        Accept: 'text/event-stream',
      },
      signal: controller.signal,
    }, endpointUrl.origin);
  } catch (error) {
    controller.abort();
    throw error;
  }
  if (!streamResponse.ok) {
    discardResponseBody(streamResponse);
    controller.abort();
    throw new Error(
      `MCP legacy SSE endpoint returned ${streamResponse.status} ${streamResponse.statusText}`,
    );
  }
  if (!(streamResponse.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream')) {
    discardResponseBody(streamResponse);
    controller.abort();
    throw new Error('MCP legacy endpoint did not return text/event-stream');
  }

  void consumeMcpSse(streamResponse, ({ event, data }) => {
    if (event === 'endpoint') {
      try {
        const candidate = new URL(data, endpointUrl);
        if (candidate.origin !== endpointUrl.origin) {
          throw new Error('MCP legacy message endpoint changed origin');
        }
        // Query-auth credentials installed on the enrolled endpoint remain
        // client-owned even when the server announces a session-specific
        // message path. Never overwrite the server's own query keys.
        for (const [key, value] of endpointUrl.searchParams) {
          if (!candidate.searchParams.has(key)) candidate.searchParams.set(key, value);
        }
        messageEndpoint = candidate;
        endpointResolve?.();
      } catch (error) {
        fail(error as Error);
      }
      return false;
    }
    if (event === undefined || event === 'message') {
      for (const listener of messageListeners) listener(data);
    }
    return false;
  }, false).then(
    () => close('legacy SSE stream ended'),
    (error: unknown) => {
      if (!closed) fail(error as Error);
    },
  );

  const timer = setTimeout(() => {
    const error = new Error(`MCP legacy SSE endpoint event timed out after ${timeoutMs}ms`);
    error.name = 'AbortError';
    fail(error);
  }, timeoutMs);
  try {
    await endpointReady;
  } finally {
    clearTimeout(timer);
  }

  return {
    send(data) {
      if (closed || messageEndpoint === undefined) {
        throw new Error('MCP legacy SSE session is closed');
      }
      return fetchOriginPinned(fetchImpl, messageEndpoint.toString(), {
        method: 'POST',
        headers: {
          ...baseHeaders,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: data,
        signal: controller.signal,
      }, endpointUrl.origin).then(async (response) => {
        if (!response.ok) {
          discardResponseBody(response);
          throw new Error(
            `MCP legacy message endpoint returned ${response.status} ${response.statusText}`,
          );
        }
        // The 2024 transport returns 202 and delivers the response on the GET
        // stream. Preserve interoperability with lenient one-endpoint servers
        // that return a JSON-RPC response directly from POST.
        if (response.status !== 202 && response.status !== 204) {
          const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
          if (contentType.includes('application/json')) {
            const read = await readBoundedResponseText(response);
            for (const listener of messageListeners) listener(read.text);
            return;
          }
        }
        discardResponseBody(response);
      }).catch((error: unknown) => {
        // A caller's refused handoff says nothing about another caller's
        // admitted request. Leave the shared stream open and reject this send.
        if (!closed && !isRunCancellation(error)) fail(error as Error);
        throw error;
      });
    },
    onMessage(listener) { messageListeners.push(listener); },
    onClose(listener) { closeListeners.push(listener); },
    onError(listener) { errorListeners.push(listener); },
    close: () => close(),
  };
};

/** Named so that the handler reports a step that ran out of time. */
const mcpTimeoutError = (what: string, timeoutMs: number): Error => {
  const err = new Error(`MCP ${what} timed out after ${timeoutMs}ms`);
  err.name = 'AbortError';
  return err;
};

/** A long-lived MCP session over one stream channel (a `ws` socket or a
 *  stdio child), bound to one pooled connection record. Owns the JSON-RPC
 *  request/response correlation (by `id`) over the multiplexed channel +
 *  the one-time `initialize` handshake. A closed / errored channel rejects
 *  every in-flight request and latches the session dead so the pool evicts
 *  + reopens it. Transport-agnostic — it touches only `McpStreamHandle`. */
class McpStreamSession {
  private readonly pending = new Map<number, {
    resolve: (v: JsonRpcResponse) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    progress?: (params: unknown) => void;
  }>();
  private closed = false;
  private closeError: Error | null = null;
  private initFlight: Promise<void> | null = null;
  private initialized = false;
  private selectedProtocolVersion: RecuedMcpProtocolVersion | undefined;

  constructor(private readonly handle: McpStreamHandle) {
    handle.onMessage((data) => this.routeMessage(data));
    handle.onClose((info) => this.fail(
      `MCP session closed${info.reason ? `: ${info.reason}` : ''}`
      + `${typeof info.code === 'number' ? ` (code ${info.code})` : ''}`,
    ));
    handle.onError((err) => this.fail(`MCP session error: ${err.message}`, err));
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** True while ≥1 request is awaiting a response. The idle reaper skips
   *  a session with in-flight work so a long call isn't torn out from
   *  under itself (today MAX_TIMEOUT_MS 2 min < the 5-min idle window, so
   *  this is belt-and-suspenders — but it makes the invariant explicit
   *  + robust if either bound changes). */
  get hasPending(): boolean {
    return this.pending.size > 0;
  }

  get protocolVersion(): RecuedMcpProtocolVersion | undefined {
    return this.selectedProtocolVersion;
  }

  selectProtocolVersion(version: RecuedMcpProtocolVersion): void {
    if (
      this.selectedProtocolVersion !== undefined
      && this.selectedProtocolVersion !== version
    ) {
      throw new Error(
        `MCP session protocol changed from ${this.selectedProtocolVersion} to ${version}`,
      );
    }
    this.selectedProtocolVersion = version;
  }

  /** Route one inbound frame to its waiting request by JSON-RPC id.
   *  Unparseable frames, notifications (no numeric id), and responses to
   *  already-settled requests are ignored — a multiplexed socket sees
   *  all three legitimately.
   *
   *  ⛔ A request FROM the server (it names a `method`) is answered, never
   *  routed. Servers number their own requests from the same small integers,
   *  so a server's `ping` id 1 used to resolve this client's request id 1 with
   *  the ping itself (an empty result), the real answer arriving later to
   *  nobody; and with no answer the server waited out its own timeout. */
  private routeMessage(data: string): void {
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(data) as JsonRpcResponse;
    } catch {
      return;
    }
    if (isMcpServerMessage(msg)) {
      const { id, method } = msg;
      if (id === undefined && method === 'notifications/progress') {
        const params = msg.params as { progressToken?: unknown } | undefined;
        if (typeof params?.progressToken === 'number') {
          this.pending.get(params.progressToken)?.progress?.(params);
        }
      }
      if (typeof id === 'string' || typeof id === 'number') this.answerServerRequest(id, method);
      return;
    }
    if (typeof msg.id !== 'number') return;
    const waiter = this.pending.get(msg.id);
    if (waiter === undefined) return;
    this.pending.delete(msg.id);
    clearTimeout(waiter.timer);
    waiter.resolve(msg);
  }

  /** Best-effort: a channel that cannot take the answer is failing anyway, and
   *  its own close/error listener reports that. */
  private answerServerRequest(id: string | number, method: string): void {
    if (this.closed) return;
    try {
      const sent = this.handle.send(JSON.stringify(mcpServerRequestReply(id, method)));
      if (sent) void sent.catch(() => { /* see above */ });
    } catch {
      // see above
    }
  }

  /** Tear down on close / error: reject every in-flight request with a
   *  non-abort error (→ NETWORK_ERROR / ACTION_DELIVERY_UNCERTAIN at the
   *  handler) + latch the session dead. Idempotent. */
  private fail(reason: string, error?: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = isConnectionAdmissionError(error) ? error : new Error(reason);
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(this.closeError);
    }
    this.pending.clear();
    // Close the underlying channel. ws emits 'close' AFTER 'error' (so
    // this is a no-op then); a stdio child's 'error' likewise precedes
    // 'exit'. But an 'error'-without-'close' would otherwise leak the
    // socket / child — the pool drops the entry on `isClosed`, so without
    // this the fd / process would dangle. Idempotent (the channel's
    // close() swallows already-closed).
    try { this.handle.close(); } catch { /* idempotent */ }
  }

  /** Send a JSON-RPC request + await the response correlated by `id`.
   *  Rejects with an `AbortError`-named error on timeout (→ STEP_TIMEOUT)
   *  or the close error if the channel dies first (→ NETWORK_ERROR). */
  request(
    id: number,
    method: string,
    params: unknown,
    timeoutMs: number,
    onProgress?: (progress: ToolProgress) => void,
  ): Promise<JsonRpcResponse> {
    if (this.closed) {
      return Promise.reject(this.closeError ?? new Error('MCP session is closed'));
    }
    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(mcpTimeoutError('request', timeoutMs));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer,
        ...(onProgress ? { progress: createMcpProgressReceiver(id, onProgress) } : {}) });
      const rejectSend = (error: unknown): void => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        reject(error);
      };
      try {
        const sent = this.handle.send(JSON.stringify({ jsonrpc: '2.0', id, method,
          params: onProgress ? withMcpProgressToken(params, id) : params }));
        if (sent) void sent.catch(rejectSend);
      } catch (e) {
        rejectSend(e);
      }
    });
  }

  /** Dispatch one ordinary MCP request using the selected era's wire shape. */
  requestMcp(
    id: number,
    method: string,
    params: unknown,
    timeoutMs: number,
    onProgress?: (progress: ToolProgress) => void,
  ): Promise<JsonRpcResponse> {
    if (this.selectedProtocolVersion === undefined) {
      return Promise.reject(new Error('MCP request attempted before version negotiation'));
    }
    return this.request(
      id,
      method,
      this.selectedProtocolVersion === MCP_MODERN_PROTOCOL_VERSION
        ? withModernMcpRequestMeta(params, MCP_CLIENT_INFO)
        : params,
      timeoutMs,
      onProgress,
    );
  }

  /** Run the MCP `initialize` handshake at most once per session;
   *  concurrent callers share the single in-flight handshake. After a
   *  successful initialize, fire the `notifications/initialized` message
   *  the spec requires for a stateful transport (best-effort — a lenient
   *  server services `tools/call` without it; the stateless sse probe
   *  skips it entirely). A failed handshake clears the flight so a fresh
   *  socket can retry. */
  ensureLegacyInitialized(allocId: () => number, timeoutMs: number): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initFlight !== null) return this.initFlight;
    const flight = (async () => {
      const resp = await this.request(allocId(), 'initialize', {
        protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
      }, timeoutMs);
      if (resp.error) {
        throw new Error(`MCP initialize failed: ${resp.error.message}`);
      }
      const selected = selectMcpLegacyInitializeVersion(resp.result);
      if (selected === undefined) {
        const returned = resp.result !== null && typeof resp.result === 'object'
          ? (resp.result as { protocolVersion?: unknown }).protocolVersion
          : undefined;
        throw new Error(
          `MCP initialize selected unsupported protocol version '${String(returned)}'`,
        );
      }
      this.selectProtocolVersion(selected);
      let notificationTimer: ReturnType<typeof setTimeout> | undefined;
      const notificationTimeout = new Error(`MCP initialized notification timed out after ${timeoutMs}ms`);
      notificationTimeout.name = 'AbortError';
      try {
        const sent = this.handle.send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
        if (sent) await Promise.race([sent, new Promise<never>((_resolve, reject) => {
          notificationTimer = setTimeout(() => reject(notificationTimeout), timeoutMs);
        })]);
      } catch (error) {
        // A missing required notification cannot leave a stopped run's
        // incomplete session in the pool. Bound async notification admission.
        if (isRunCancellation(error) || error === notificationTimeout) throw error;
        // best-effort notification — see JSDoc.
      } finally {
        if (notificationTimer !== undefined) clearTimeout(notificationTimer);
      }
      this.initialized = true;
    })();
    flight.catch(() => { this.initFlight = null; });
    this.initFlight = flight;
    return flight;
  }

  /** Close the channel + latch dead (`fail` closes the handle). */
  close(): void {
    this.fail('client closed');
  }
}

/** A server of the current revision that refused what this client asked for. The
 * older handshake would not help. */
class McpModernRefusal extends Error {}

/** Whether the channel answers `server/discover` as a server of the current
 * revision does. */
const speaksModernMcp = async (
  session: McpStreamSession,
  allocId: () => number,
  timeoutMs: number,
  clientInfo: McpImplementationInfo,
): Promise<boolean> => {
  const discover = await session.request(
    allocId(),
    'server/discover',
    { _meta: modernMcpRequestMeta(clientInfo) },
    Math.min(timeoutMs, MCP_NEGOTIATION_PROBE_TIMEOUT_MS),
  );
  if (
    discover.jsonrpc === '2.0'
    && discover.error === undefined
    && selectMcpDiscoverVersion(discover.result) === MCP_MODERN_PROTOCOL_VERSION
  ) {
    session.selectProtocolVersion(MCP_MODERN_PROTOCOL_VERSION);
    return true;
  }
  if (isModernMcpProtocolError(discover)) {
    throw new McpModernRefusal(
      `MCP modern version negotiation failed: ${discover.error?.message ?? 'protocol error'}`,
    );
  }
  return false;
};

/** Settle on a revision over the first channel. False when the older lifecycle
 * needs a fresh one; throws when it stayed silent for all of its time.
 *
 * ⛔ A channel that has said NOTHING is not given up. Its program may still be
 * starting: `npx` downloads it first. Closing it then throws the download away,
 * and leaves npm's lock behind, which holds up the next start for a minute
 * (measured 2026-12-22: 68 s instead of 19). The specification asks for no
 * fresh start here either: "does not respond within a reasonable timeout […]
 * Fall back to the `initialize` handshake" (2026-07-28, stdio). */
const settleOnFirstChannel = async (
  session: McpStreamSession,
  allocId: () => number,
  timeoutMs: number,
  clientInfo: McpImplementationInfo,
): Promise<boolean> => {
  const startedAt = Date.now();
  const left = (): number => timeoutMs - (Date.now() - startedAt);
  /** Undefined when the request failed: no answer in time, or the channel ended. */
  const answered = async (asked: Promise<boolean>): Promise<boolean | undefined> => {
    try {
      return await asked;
    } catch (error) {
      if (isRunCancellation(error) || error instanceof McpModernRefusal) throw error;
      return undefined;
    }
  };

  const modern = await answered(speaksModernMcp(session, allocId, timeoutMs, clientInfo));
  if (modern !== undefined || session.isClosed || left() <= 0) return modern === true;
  if (await answered(session.ensureLegacyInitialized(allocId, left()).then(() => true))) return true;
  if (session.isClosed) return false;
  if (left() <= 0) throw mcpTimeoutError('request', timeoutMs);
  // It is up now and refuses the older handshake, so it may speak only the current one.
  return await answered(speaksModernMcp(session, allocId, left(), clientInfo)) === true;
};

/** Modern-first stream negotiation. A first channel that answered, or ended, is
 * disposable on fallback because some legacy stdio servers exit when their first
 * request is not `initialize`, while others return a normal method-not-found
 * response. Opening a fresh legacy connection handles both behaviors and prevents
 * a partially observed modern probe from contaminating the legacy lifecycle. */
const openNegotiatedMcpStreamSession = async (
  open: () => Promise<McpStreamHandle>,
  allocId: () => number,
  timeoutMs: number,
  clientInfo: McpImplementationInfo = MCP_CLIENT_INFO,
): Promise<McpStreamSession> => {
  let first: McpStreamSession | undefined;
  let settled = false;
  try {
    first = new McpStreamSession(await open());
    settled = await settleOnFirstChannel(first, allocId, timeoutMs, clientInfo);
    if (settled) return first;
  } catch (error) {
    // A channel that did not open is no evidence of a revision: the fresh one
    // below says why. Auth/server failures during ordinary calls still fail
    // normally; this catch is confined to the version probe.
    if (first !== undefined || isRunCancellation(error)) throw error;
  } finally {
    if (!settled) first?.close();
  }

  const legacySession = new McpStreamSession(await open());
  try {
    await legacySession.ensureLegacyInitialized(allocId, timeoutMs);
    return legacySession;
  } catch (error) {
    legacySession.close();
    throw error;
  }
};

/** Result of a short-lived MCP stream probe. JSON-RPC error envelopes are
 *  returned as data so the connection health layer can preserve its existing
 *  `auth_failed` classification; transport/open/request failures still throw
 *  and are classified as unreachable by that layer. */
export type McpStreamProbeResult =
  | { ok: true; tools: string[]; descriptors: McpToolDescriptor[] }
  | {
      ok: false;
      stage: 'initialize' | 'tools_list';
      reason:
        | 'jsonrpc_error'
        | 'invalid_response'
        | 'pagination_cycle'
        | 'pagination_limit';
    };

/** Hard ceiling for a malicious/broken server that emits an endless chain of
 *  unique cursors. The overall probe deadline is the primary bound; this cap
 *  also keeps a zero-latency in-process server from spinning forever. */
export const MCP_TOOL_LIST_PROBE_MAX_PAGES = 100;

export type McpToolListPageResult =
  | { ok: true; tools: string[]; descriptors: McpToolDescriptor[]; nextCursor?: string }
  | { ok: false };

/** Validate one MCP `tools/list` result page. Tool names form an enforcement
 *  cache, so a malformed/partial page must fail the probe rather than produce
 *  an incomplete allow-list that later rejects a valid tool. `nextCursor` is
 *  opaque; an empty string is valid when the property is present. */
export const parseMcpToolListPage = (
  result: unknown,
  options: { validateHttpHeaders?: boolean } = {},
): McpToolListPageResult => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false };
  }
  const record = result as Record<string, unknown>;
  if (!Array.isArray(record.tools)) return { ok: false };
  const tools: string[] = [];
  // D-225 Slice 2 — retain the DESCRIPTOR, not just the name. A generated pack
  // is minted from `{ name, input_schema }`, and the grant identity it derives
  // is a hash over that pair — so a probe that kept only names would leave the
  // generator unable to distinguish a tool from the same tool with a different
  // argument shape. `tools` is preserved verbatim alongside because it is
  // PERSISTED (`ConnectionHealth.tools`) and read by the dispatch-time
  // pre-validation; widening the stored element type would have made every
  // already-stored row unreadable.
  const descriptors: McpToolDescriptor[] = [];
  for (const tool of record.tools) {
    if (!tool || typeof tool !== 'object' || Array.isArray(tool)) return { ok: false };
    const entry = tool as Record<string, unknown>;
    const name = entry.name;
    if (typeof name !== 'string' || name.length === 0) return { ok: false };
    const descriptor: McpToolDescriptor = { name };
    if (typeof entry.description === 'string') descriptor.description = entry.description;
    // MCP publishes `inputSchema`; the stored shape is snake_case.
    if (entry.inputSchema !== undefined) descriptor.input_schema = entry.inputSchema;
    // Carried for DISPLAY only — never for tiering. It is the server's claim
    // about its own tool, so nothing that gates may read it (see
    // `GENERATED_RISK` in `@recued/ingredient-authoring`'s mcp-pack).
    const annotations = entry.annotations;
    if (annotations !== null && typeof annotations === 'object' && !Array.isArray(annotations)) {
      const hint = (annotations as Record<string, unknown>).destructiveHint;
      if (typeof hint === 'boolean') descriptor.destructive_hint = hint;
      const readOnly = (annotations as Record<string, unknown>).readOnlyHint;
      if (typeof readOnly === 'boolean') descriptor.read_only_hint = readOnly;
    }
    // The 2026-07-28 HTTP transport requires clients to exclude a tool whose
    // custom-header annotations are invalid. Stream transports may ignore the
    // extension, so HTTP probes opt into this check.
    if (options.validateHttpHeaders === true) {
      const headerSchema = mcpHttpHeaderBindingsFromSchema(entry.inputSchema);
      if (!headerSchema.ok) continue;
    }
    tools.push(name);
    descriptors.push(descriptor);
  }
  if (Object.prototype.hasOwnProperty.call(record, 'nextCursor')) {
    if (typeof record.nextCursor !== 'string') return { ok: false };
    return { ok: true, tools, descriptors, nextCursor: record.nextCursor };
  }
  return { ok: true, tools, descriptors };
};

const streamProbeTimeoutError = (timeoutMs: number): Error => mcpTimeoutError('stream probe', timeoutMs);

const streamProbeStoppedError = (): Error => {
  const err = new Error('MCP stream probe stopped: the server is stopping');
  err.name = 'AbortError';
  return err;
};

/** Open disposable websocket / stdio MCP channels, negotiate modern-first with
 *  legacy initialization fallback, enumerate tools, then close. This deliberately
 *  shares `McpStreamSession` with live MCP execution so message framing,
 *  response-id correlation, timeout behavior, and close/error handling cannot
 *  drift between "Probe" and a real recipe run. The opener owns transport and
 *  auth details; the helper owns protocol lifecycle and leak-safe teardown.
 *
 *  `signal` stops the probe as its deadline would: an open in progress is
 *  aborted (no child is left starting) and an open channel closes, failing
 *  whatever waits on it. */
export const probeMcpStreamTools = async (
  open: (signal: AbortSignal) => Promise<McpStreamHandle>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<McpStreamProbeResult> => {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw streamProbeTimeoutError(timeoutMs);
  }
  if (signal?.aborted) throw streamProbeStoppedError();
  const deadline = Date.now() + timeoutMs;
  const remainingMs = (): number => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw streamProbeTimeoutError(timeoutMs);
    return remaining;
  };
  /** Undone when the probe ends, whichever way it ends. */
  const onStop: Array<() => void> = [];
  /** ⚠ Runs `stop` at once on a signal already aborted: a listener added then
   *  never fires, and negotiation's fallback opens a second channel after the
   *  first failed — on a stop, among other reasons. */
  const whenStopped = (stop: () => void): void => {
    if (signal === undefined) return;
    if (signal.aborted) { stop(); return; }
    signal.addEventListener('abort', stop, { once: true });
    onStop.push(() => signal.removeEventListener('abort', stop));
  };
  const openBounded = async (): Promise<McpStreamHandle> => {
    if (signal?.aborted) throw streamProbeStoppedError();
    // ⛔ Before `open`: with no time left nothing would close what it starts.
    const timeLeft = remainingMs();
    const controller = new AbortController();
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    whenStopped(() => controller.abort());
    const openPromise = open(controller.signal).then((handle): McpStreamHandle => {
      if (controller.signal.aborted) {
        try { handle.close(); } catch { /* already closed */ }
        throw signal?.aborted ? streamProbeStoppedError() : streamProbeTimeoutError(timeoutMs);
      }
      if (signal === undefined) return handle;
      // A stop closes the channel, and the session hears of it at once rather
      // than whenever the child or socket gets round to reporting its close.
      const closeListeners: Array<(info: { code?: number; reason?: string }) => void> = [];
      whenStopped(() => {
        try { handle.close(); } catch { /* already closed */ }
        for (const listener of closeListeners) listener({ reason: 'the server is stopping' });
      });
      return {
        send: (data) => handle.send(data),
        onMessage: (listener) => handle.onMessage(listener),
        onClose: (listener) => { closeListeners.push(listener); handle.onClose(listener); },
        onError: (listener) => handle.onError(listener),
        close: () => handle.close(),
      };
    });
    const openTimeout = new Promise<never>((_resolve, reject) => {
      openTimer = setTimeout(() => {
        controller.abort();
        reject(streamProbeTimeoutError(timeoutMs));
      }, timeLeft);
    });
    const openStopped = new Promise<never>((_resolve, reject) => {
      whenStopped(() => reject(streamProbeStoppedError()));
    });
    openStopped.catch(() => { /* settled through the race below */ });
    try {
      return await Promise.race([openPromise, openTimeout, openStopped]);
    } finally {
      if (openTimer !== undefined) clearTimeout(openTimer);
    }
  };
  try {
    return await probeOverStream(openBounded, remainingMs);
  } finally {
    for (const undo of onStop) undo();
  }
};

/** `probeMcpStreamTools`' protocol half, over a channel its opener bounds. */
const probeOverStream = async (
  openBounded: () => Promise<McpStreamHandle>,
  remainingMs: () => number,
): Promise<McpStreamProbeResult> => {
  let nextProbeRequestId = 1;
  const allocProbeRequestId = (): number => nextProbeRequestId++;
  let session: McpStreamSession;
  try {
    session = await openNegotiatedMcpStreamSession(
      openBounded,
      allocProbeRequestId,
      remainingMs(),
      { name: 'recued-connection-probe', version: '1' },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('MCP initialize failed:')) {
      return { ok: false, stage: 'initialize', reason: 'jsonrpc_error' };
    }
    if (message.startsWith('MCP initialize selected unsupported')) {
      return { ok: false, stage: 'initialize', reason: 'invalid_response' };
    }
    throw error;
  }
  try {
    const tools = new Set<string>();
    // D-225 Slice 2 — carried beside the name set so a caller can derive
    // descriptor hashes (drift detection) without a second round trip. Deduped
    // on NAME, matching the name set: a server repeating a tool across pages
    // must not produce two descriptors that then look like drift.
    const descriptors = new Map<string, McpToolDescriptor>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let pageIndex = 0; pageIndex < MCP_TOOL_LIST_PROBE_MAX_PAGES; pageIndex += 1) {
      const toolsList = await session.requestMcp(
        allocProbeRequestId(),
        'tools/list',
        cursor === undefined ? {} : { cursor },
        remainingMs(),
      );
      if (toolsList.jsonrpc !== '2.0') {
        return { ok: false, stage: 'tools_list', reason: 'invalid_response' };
      }
      if (toolsList.error !== undefined) {
        return { ok: false, stage: 'tools_list', reason: 'jsonrpc_error' };
      }
      const page = parseMcpToolListPage(toolsList.result);
      if (!page.ok) {
        return { ok: false, stage: 'tools_list', reason: 'invalid_response' };
      }
      for (const name of page.tools) tools.add(name);
      for (const d of page.descriptors) if (!descriptors.has(d.name)) descriptors.set(d.name, d);
      if (page.nextCursor === undefined) {
        return { ok: true, tools: [...tools], descriptors: [...descriptors.values()] };
      }
      if (seenCursors.has(page.nextCursor)) {
        return { ok: false, stage: 'tools_list', reason: 'pagination_cycle' };
      }
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    return { ok: false, stage: 'tools_list', reason: 'pagination_limit' };
  } finally {
    session.close();
  }
};

/** Probe a conforming 2024-11-05 two-endpoint HTTP+SSE server. This is the
 * fallback used by the backend health probe after modern discovery fails. */
export const probeMcpLegacySseTools = async (
  fetchImpl: typeof fetch,
  endpoint: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<McpStreamProbeResult> => {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw streamProbeTimeoutError(timeoutMs);
  }
  const deadline = Date.now() + timeoutMs;
  const remainingMs = (): number => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw streamProbeTimeoutError(timeoutMs);
    return remaining;
  };
  let nextId = 1;
  const session = new McpStreamSession(await openLegacyMcpSseHandle(
    fetchImpl,
    new URL(endpoint),
    headers,
    remainingMs(),
  ));
  try {
    try {
      await session.ensureLegacyInitialized(() => nextId++, remainingMs());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        stage: 'initialize',
        reason: message.includes('unsupported protocol version')
          ? 'invalid_response'
          : 'jsonrpc_error',
      };
    }
    const tools = new Set<string>();
    const descriptors = new Map<string, McpToolDescriptor>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    for (let pageIndex = 0; pageIndex < MCP_TOOL_LIST_PROBE_MAX_PAGES; pageIndex += 1) {
      const response = await session.requestMcp(
        nextId++,
        'tools/list',
        cursor === undefined ? {} : { cursor },
        remainingMs(),
      );
      if (response.jsonrpc !== '2.0') {
        return { ok: false, stage: 'tools_list', reason: 'invalid_response' };
      }
      if (response.error !== undefined) {
        return { ok: false, stage: 'tools_list', reason: 'jsonrpc_error' };
      }
      const page = parseMcpToolListPage(response.result);
      if (!page.ok) {
        return { ok: false, stage: 'tools_list', reason: 'invalid_response' };
      }
      for (const tool of page.tools) tools.add(tool);
      for (const descriptor of page.descriptors) {
        if (!descriptors.has(descriptor.name)) descriptors.set(descriptor.name, descriptor);
      }
      if (page.nextCursor === undefined) {
        return { ok: true, tools: [...tools], descriptors: [...descriptors.values()] };
      }
      if (seenCursors.has(page.nextCursor)) {
        return { ok: false, stage: 'tools_list', reason: 'pagination_cycle' };
      }
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    return { ok: false, stage: 'tools_list', reason: 'pagination_limit' };
  } finally {
    session.close();
  }
};

export interface ConnectionMcpHandlerDeps {
  /** Captured once per invocation; pooled socket callbacks must not consult
   * whichever request originally opened the connection's async context. */
  captureProgress?: () => ((progress: ToolProgress) => void) | undefined;
  /** Host validation before credentials/connection setup. Process identity is
   * also part of a stdio pool key, preventing reuse of a different executable. */
  beforeConnect?: (call: ResolvedCall) => Promise<void>;
  processIdentity?: (spec: StdioMcpLaunchSpec) => string;
  /** Host gate at the tool/resource egress, after asynchronous credentials and
   * protocol negotiation. A refusal is not a delivery-uncertain result. */
  beforeRequest?: (call: ResolvedCall) => Promise<void>;
  /** Recheck the installed tool at send time, after asynchronous admission. */
  assertToolCurrent?: (record: ConnectionRow, call: ResolvedCall) => void;
  /** Decrypt at-rest `auth_ciphertext` to a typed `ConnectionAuth`.
   *  Boot site closes over `decodeAuthFromStorage` from
   *  `backend/server/src/connection-handler.ts` + the connection
   *  sub-DEK; tests inject a stub returning a synthetic auth. */
  decodeAuth: (row: ConnectionRow) => Promise<ConnectionAuth>;

  /** Persist a refreshed OAuth2 auth back to the connection store — the same
   *  re-encode-and-upsert the api handler uses (D-125 P4.1). Optional ONLY for
   *  dbless harnesses / read-only previews: when absent the refresh still runs
   *  but the rotated auth isn't written back, so if the issuer ROTATED the
   *  `refresh_token` the next refresh can fail closed (the old token may be
   *  revoked). Production boot always supplies it. */
  persistAuth?: EnsureFreshAuthDeps['persistAuth'];

  /** D-232 § 22 — write the connection's health back after a dispatch.
   *
   *  ⚠ OPTIONAL FOR HARNESSES, LOAD-BEARING IN PRODUCTION. Omitting it means
   *  health is written only by the manual probe, which is the state this exists
   *  to end: a connection that fails every call still reading `ok` from whenever
   *  someone last pressed the button. Wired in `wire-executor-config`.
   *
   *  Never called for a `call_failed` outcome — see `foldConnectionDispatchHealth`,
   *  which returns null there so a refused call cannot refresh `last_probed_at`
   *  and make the connection look freshly verified. */
  persistHealth?: (name: string, health: ConnectionHealth) => Promise<void>;

  /** Advisory sink for a refreshed credential that could not be written back.
   * The in-flight MCP call still uses the fresh token; production records the
   * storage failure without exposing credential material. */
  onPersistFailure?: EnsureFreshAuthDeps['onPersistFailure'];

  /** fetch implementation. Defaults to `globalThis.fetch`. Tests
   *  inject a stub that returns canned responses to assert wire-shape
   *  construction + auth injection + JSON-RPC envelope handling. */
  fetchImpl?: typeof fetch;

  /** Server capability for using a CA confined to one enrolled HTTP origin. */
  fetchForConnection?: (record: ConnectionRow, fetchImpl: typeof fetch) => typeof fetch;

  /** Wall-clock source. Defaults to `Date.now`. Tests inject a
   *  deterministic stub to pin idle-teardown semantics + per-call
   *  duration math. */
  now?: () => number;

  /** Idle timeout override (ms). Defaults to
   *  `MCP_CLIENT_IDLE_TIMEOUT_MS` (5 min). Tests use a small value
   *  to assert the reaper without slowing the suite. */
  idleTimeoutMs?: number;

  /** How long this handler lives. When it aborts, every pooled session closes
   *  (a websocket, a stdio child, a legacy HTTP+SSE stream), a session still
   *  opening closes as it lands, and no call is taken after.
   *
   *  ⛔ A HANDLER BUILT FOR ONE RUN NEEDS ONE. The idle reaper runs on the
   *  handler's NEXT dispatch, and the server builds a handler per run and per
   *  direct call, so for those the next dispatch never came: every run that
   *  used a stdio connection left its child running until the server exited
   *  (one a minute, for a recipe firing every minute). A handler kept for the
   *  server's whole life (the watch poll's) needs none. */
  lifetime?: AbortSignal;

  /** Open a WebSocket for `transport: 'websocket'` connections (D-125
   *  §920). The server boot site supplies a `ws`-backed connector that
   *  sets the bearer / custom-auth headers in the upgrade handshake — the
   *  WHATWG `WebSocket` global can't set request headers, so this can't be
   *  a portable default. Absent in runtimes that can't open raw
   *  header-bearing WebSockets (the ext, dbless harnesses): a `websocket`
   *  dispatch there surfaces `MCP_TRANSPORT_NOT_IMPLEMENTED`. */
  wsConnect?: WsConnect;

  /** Spawn a stdio MCP child process for `transport: 'stdio'` connections
   *  (D-125 §921). The server boot site supplies a `child_process`-backed
   *  spawner (`shell: false`, curated minimal env) — `child_process` is
   *  Node-only, so this can't be a portable default. Absent in runtimes
   *  that can't fork processes (the ext, dbless harnesses): a `stdio`
   *  dispatch there surfaces `MCP_TRANSPORT_NOT_IMPLEMENTED`. */
  spawnStdioMcp?: StdioSpawn;
}

const readEndpoint = (row: ConnectionRow, transport: McpTransport): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.config_json);
  } catch {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: malformed config_json for connection '${row.name}'`,
      { name: row.name },
    );
  }
  const config = parsed as Record<string, unknown> | null;
  const endpoint = config?.endpoint;
  if (typeof endpoint !== 'string' || endpoint.trim() === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: connection '${row.name}' has no endpoint in config (re-enroll in Settings → Connections)`,
      { name: row.name, transport },
    );
  }
  return endpoint;
};

const resolveMcpConnectionFetch = (
  deps: Pick<ConnectionMcpHandlerDeps, 'fetchForConnection'>,
  row: ConnectionRow,
  fetchImpl: typeof fetch,
): typeof fetch => {
  if (deps.fetchForConnection) return deps.fetchForConnection(row, fetchImpl);
  const config = JSON.parse(row.config_json) as Record<string, unknown> | null;
  if (config?.mcp_tls != null) {
    throw new IngredientError('MCP_TRANSPORT_NOT_IMPLEMENTED', 'This runtime cannot use the imported MCP certificate authority.', {});
  }
  return fetchImpl;
};

const STDIO_PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface StdioMcpLaunchSpec {
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** D-418: values in this spec the program may print back. Only
   *  `withStdioLaunchSecrets` sets it, on the spec a program is started with. */
  secrets?: readonly string[];
}

export type StdioMcpLaunchSpecResult =
  | { ok: true; spec: StdioMcpLaunchSpec }
  | {
      ok: false;
      code:
        | 'missing_command'
        | 'command_must_be_absolute_or_bare'
        | 'args_must_be_strings'
        | 'env_must_be_strings';
      message: string;
    };

/** Validate the user-enrolled stdio launch object once for both live execution
 *  and manual probing. Besides shape checks, this strips prototype-sensitive
 *  env keys before the object reaches the Node spawner. */
export const resolveStdioMcpLaunchSpec = (
  config: Record<string, unknown>,
): StdioMcpLaunchSpecResult => {
  const command = config.command;
  if (typeof command !== 'string' || command.trim() === '') {
    return {
      ok: false,
      code: 'missing_command',
      message: 'stdio transport requires a non-empty config.command (re-enroll in Settings → Connections)',
    };
  }
  const cmd = command.trim();
  // `C:/Program Files/…` is an absolute path on Windows, and how many write one in JSON.
  if (cmd.includes('/') && !/^(?:[a-z]:)?\//i.test(cmd)) {
    return {
      ok: false,
      code: 'command_must_be_absolute_or_bare',
      message: `stdio config.command must be an absolute path or a bare executable name (got a relative path '${cmd}')`,
    };
  }

  let args: string[] = [];
  const rawArgs = config.args;
  if (rawArgs !== undefined && rawArgs !== null) {
    if (!Array.isArray(rawArgs) || !rawArgs.every((arg) => typeof arg === 'string')) {
      return {
        ok: false,
        code: 'args_must_be_strings',
        message: 'stdio config.args must be an array of strings',
      };
    }
    args = rawArgs as string[];
  }

  let env: Record<string, string> | undefined;
  const rawEnv = config.env;
  if (rawEnv !== undefined && rawEnv !== null) {
    if (
      typeof rawEnv !== 'object' ||
      Array.isArray(rawEnv) ||
      !Object.values(rawEnv as Record<string, unknown>)
        .every((value) => typeof value === 'string')
    ) {
      return {
        ok: false,
        code: 'env_must_be_strings',
        message: 'stdio config.env must be an object of string values',
      };
    }
    env = {};
    for (const [key, value] of Object.entries(rawEnv as Record<string, string>)) {
      if (!STDIO_PROTOTYPE_KEYS.has(key)) env[key] = value;
    }
  }

  return {
    ok: true,
    spec: env === undefined ? { command: cmd, args } : { command: cmd, args, env },
  };
};

/** How an argument refers to a value the connection keeps encrypted. */
export const stdioSecretReference = (env_name: string): string => `\${${env_name}}`;

/** D-418: the spec a program is STARTED with. The connection's encrypted values
 *  go into its environment, and `${NAME}` in an argument becomes the value of that
 *  name. A name the connection doesn't hold stays as it was written: nothing here
 *  is a shell.
 *
 *  ⛔ For the two places that start a program, the live call and the probe, and
 *  nowhere else. `describeConnectionMcpRequest`, the session key and the process
 *  identity all read the spec without the values, so no hash and no review of a
 *  call is ever made from a key. Replacing a key still starts a new program: the
 *  session key includes the encrypted form. */
export const withStdioLaunchSecrets = (
  spec: StdioMcpLaunchSpec,
  auth: ConnectionAuth,
): StdioMcpLaunchSpec => {
  const held = new Map(auth.type === 'env'
    ? auth.variables.map(({ env_name, value }) => [env_name, value] as const)
    : []);
  const env = { ...spec.env, ...Object.fromEntries(held) };
  return {
    command: spec.command,
    args: spec.args.map((arg) => arg.replace(/\$\{([^{}]+)\}/g, (whole, name: string) => held.get(name) ?? whole)),
    ...(spec.env === undefined && held.size === 0 ? {} : { env }),
    secrets: Object.values(env),
  };
};

/** Read + validate the stdio launch config (`config.command` / `config.args`
 *  / `config.env`). The command is user-enrolled (Settings → Connections) —
 *  never pack-injected (packs reference connections by name, they don't carry
 *  executable config) — so the surface is "the user chose to run this local
 *  MCP server"; the spawner keeps `shell: false` so there is no
 *  shell-injection. Accepts an absolute path (`/usr/local/bin/mcp-server`) OR
 *  a bare PATH-resolved name (`npx` / `uvx` / `node` — the common MCP launch
 *  pattern); rejects a relative-with-slash command (cwd-dependent, ambiguous). */
const readStdioCommand = (
  row: ConnectionRow,
  call: Pick<ResolvedCall, 'slug'>,
): StdioMcpLaunchSpec => {
  const fail = (msg: string): never => {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: ${msg} for connection '${row.name}'`,
      { slug: call.slug, name: row.name },
    );
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.config_json);
  } catch {
    return fail('malformed config_json');
  }
  const config = (parsed as Record<string, unknown> | null) ?? {};
  const resolved = resolveStdioMcpLaunchSpec(config);
  return resolved.ok ? resolved.spec : fail(resolved.message);
};

const readHealth = (row: ConnectionRow): ConnectionHealth | undefined => {
  if (row.health_json === undefined) return undefined;
  try {
    const parsed = JSON.parse(row.health_json) as ConnectionHealth;
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Malformed health JSON — treat as absent. The probe will
    // overwrite on next run, and the handler proceeds without
    // pre-validation rather than failing the call.
  }
  return undefined;
};

const isMcpTransport = (v: unknown): v is McpTransport =>
  typeof v === 'string' && KNOWN_TRANSPORTS.has(v as McpTransport);

const getTransport = (row: ConnectionRow): McpTransport => {
  if (isMcpTransport(row.subtype)) return row.subtype;
  // Fall back to config.transport for legacy enrollments where
  // subtype wasn't stamped at row time. New enrollments always set
  // subtype on the connection row (P2.1 enroll handler).
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.config_json);
  } catch {
    parsed = null;
  }
  const fromConfig = (parsed as Record<string, unknown> | null)?.transport;
  if (isMcpTransport(fromConfig)) return fromConfig;
  throw new IngredientError(
    'INGREDIENT_OUTPUT_VALIDATION_FAILED',
    `connection.mcp: connection '${row.name}' has no transport (expected sse / websocket / stdio)`,
    { name: row.name },
  );
};

/** Inject auth into request headers per spec § A.5. For HTTP-based
 *  transports (sse, the streamable-HTTP variant we ship today): bearer
 *  token in `Authorization`, custom header for type=header, query
 *  param for type=query (mounted on the URL by the caller).
 *
 *  `oauth2_refresh` auth reaches here ALREADY refreshed — the dispatch runs
 *  `ensureFreshAuth` (the `createEnsureFreshAuth` gate shared with
 *  connection.api) before injection, so `current_access_token` is live (or the
 *  refresh threw `TOKEN_REFRESH_FAILED` and never reached this point). The
 *  `OAUTH_EXPIRED` throw below is now only a defensive fallback for the
 *  never-acquired-and-not-refreshable case. */
const authTypeOf = (auth: ConnectionAuth): string => {
  const raw = (auth as { type?: unknown }).type;
  return typeof raw === 'string' ? raw : String(raw);
};

const requireAuthString = (
  auth: ConnectionAuth,
  field: string,
): string => {
  const value = (auth as unknown as Record<string, unknown>)[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: auth.${field} is required for auth.type='${authTypeOf(auth)}'`,
      { auth_type: authTypeOf(auth), field },
    );
  }
  return value;
};

const requireAuthNameString = (
  auth: ConnectionAuth,
  field: string,
): string => {
  const value = requireAuthString(auth, field);
  if (PROTOTYPE_SENSITIVE_KEYS.has(value)) {
    throw new IngredientError(
      'INGREDIENT_OUTPUT_VALIDATION_FAILED',
      `connection.mcp: auth.${field} cannot be a reserved object key`,
      { auth_type: authTypeOf(auth), field },
    );
  }
  return value;
};

const injectAuthHeaders = (
  auth: ConnectionAuth,
  headers: Record<string, string>,
  url: URL,
): void => {
  switch (auth.type) {
    case 'none':
      return;
    case 'bearer':
      headers['Authorization'] = `Bearer ${requireAuthString(auth, 'token')}`;
      return;
    case 'basic': {
      const b64 = btoa(
        `${requireAuthString(auth, 'username')}:${requireAuthString(auth, 'password')}`,
      );
      headers['Authorization'] = `Basic ${b64}`;
      return;
    }
    case 'header': {
      const res = validateHeaderAuthEntries(auth.headers);
      if (!res.ok) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.mcp: auth.headers ${describeHeaderAuthIssue(res.issue)}`,
          { auth_type: 'header' },
        );
      }
      // `res.entries` header names are proto-safe (validated), so the plain-object
      // assignment below cannot pollute the prototype.
      for (const h of res.entries) headers[h.header_name] = h.value;
      return;
    }
    case 'query':
      url.searchParams.set(requireAuthNameString(auth, 'param_name'), requireAuthString(auth, 'value'));
      return;
    case 'oauth2_refresh':
    case 'oauth2_client_credentials':
      if (
        typeof auth.current_access_token !== 'string' ||
        auth.current_access_token.trim() === ''
      ) {
        throw new IngredientError(
          'OAUTH_EXPIRED',
          'connection.mcp: OAuth2 access token unavailable after refresh — reconnect the account',
          { auth_type: auth.type },
        );
      }
      headers['Authorization'] = `Bearer ${auth.current_access_token}`;
      return;
  }
  throw new IngredientError(
    'INGREDIENT_OUTPUT_VALIDATION_FAILED',
    `connection.mcp: unsupported auth.type '${authTypeOf(auth)}'`,
    { auth_type: authTypeOf(auth) },
  );
};

/** The MCP operation a dispatch resolves to. `tool` is the founding op
 *  (`tools/call`); `resource_read` / `resource_list` are the read-only
 *  resource primitives (`resources/read` by uri, `resources/list`) — the
 *  poll-source's fetch reads a resource and diffs it. Exactly one is
 *  selected by the input params; `tool` wins if present (backward-compat
 *  with every existing caller). */
type McpOperation =
  | { mode: 'tool'; tool: string; args: Record<string, unknown> }
  | { mode: 'resource_read'; uri: string }
  | { mode: 'resource_list' };

const resolveMcpOperation = (
  params: Record<string, unknown>,
  record: ConnectionRow,
  call: Pick<ResolvedCall, 'slug'>,
): McpOperation => {
  const meta = { slug: call.slug, name: record.name };
  // Tool call — presence of `tool` selects it. Validated exactly as
  // before so every existing caller's diagnostics are unchanged.
  if (params.tool !== undefined) {
    const tool = params.tool;
    if (typeof tool !== 'string' || tool.trim() === '') {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: 'tool' is required (got ${typeof tool})`,
        meta,
      );
    }
    const args = params.args;
    if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: 'args' must be an object when present (got ${typeof args})`,
        meta,
      );
    }
    return { mode: 'tool', tool, args: (args as Record<string, unknown>) ?? {} };
  }
  // Resource read — by uri. Read-only; the wrapper recipe declares the
  // read risk tier, so the adapter's write-uncertainty path stays off.
  if (params.resource !== undefined) {
    const uri = params.resource;
    if (typeof uri !== 'string' || uri.trim() === '') {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: 'resource' must be a non-empty URI string (got ${typeof uri})`,
        meta,
      );
    }
    return { mode: 'resource_read', uri };
  }
  // Resource enumeration — `resources_list: true`.
  if (params.resources_list === true) {
    return { mode: 'resource_list' };
  }
  throw new IngredientError(
    'INGREDIENT_OUTPUT_VALIDATION_FAILED',
    `connection.mcp: one of 'tool', 'resource', or 'resources_list' is required`,
    meta,
  );
};

/** The JSON-RPC method + params + a human subject label for an op. */
const wireForOperation = (
  op: McpOperation,
): { method: string; jsonRpcParams: unknown; subject: string } => {
  switch (op.mode) {
    case 'tool':
      return {
        method: 'tools/call',
        jsonRpcParams: { name: op.tool, arguments: op.args },
        subject: `tool '${op.tool}'`,
      };
    case 'resource_read':
      return {
        method: 'resources/read',
        jsonRpcParams: { uri: op.uri },
        subject: `resource '${op.uri}'`,
      };
    case 'resource_list':
      return { method: 'resources/list', jsonRpcParams: {}, subject: 'resources/list' };
  }
};

/** The operation and material transport description used by both dispatch and
 * a future-execution review. This performs no discovery, authentication or I/O.
 * Health timestamps are observations; cached tool definitions affect dispatch. */
export const describeConnectionMcpRequest = (
  record: ConnectionRow, params: Record<string, unknown>, slug: string,
) => {
  const call = { slug };
  const operation = resolveMcpOperation(params, record, call);
  const health = readHealth(record);
  if (operation.mode === 'tool' && Array.isArray(health?.tools) && health.tools.length > 0
    && !health.tools.includes(operation.tool)) {
    throw new IngredientError('MCP_TOOL_NOT_FOUND',
      `connection.mcp: tool '${operation.tool}' not in cached tool list for connection '${record.name}' (re-probe to refresh)`,
      { slug, name: record.name, tool: operation.tool, available: health.tools });
  }
  const transport = getTransport(record);
  const endpoint = transport === 'stdio' ? null : readEndpoint(record, transport);
  const launch = transport === 'stdio' ? readStdioCommand(record, call) : null;
  return { operation, ...wireForOperation(operation), transport, endpoint, launch,
    timeout_ms: resolveTimeoutMs(params.timeout_ms ?? CONNECTION_API_TIMEOUT_MS),
    protocol_versions: [MCP_MODERN_PROTOCOL_VERSION, MCP_LEGACY_PROTOCOL_VERSION],
    tool_schema: operation.mode === 'tool' ? health?.mcp_tool_schemas?.[operation.tool] ?? null : null,
    tool_hashes: [...(health?.tool_hashes ?? [])].sort(),
  };
};

let nextRequestId = 1;

/** Build the mcp handler bound to per-runtime deps. The returned
 *  `ConnectionKindHandler` is registered at the boot site:
 *
 *    createConnectionAdapter({
 *      store,
 *      handlers: {
 *        api: createConnectionApiHandler({...}),
 *        mcp: createConnectionMcpHandler({...}),
 *      },
 *      ...
 *    })
 *
 *  The pool map is closed over the factory call — one map per handler
 *  instance, scoped to one runtime. Server + ext get separate pools;
 *  that's correct: each runtime maintains its own client lifecycle.
 *  Idle teardown runs lazily at every dispatch entry — no setInterval,
 *  so a quiet handler doesn't keep the event loop alive. */
export const createConnectionMcpHandler = (
  deps: ConnectionMcpHandlerDeps,
): ConnectionKindHandler => {
  const defaultFetch = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const now = deps.now ?? (() => Date.now());
  const idleTimeoutMs = deps.idleTimeoutMs ?? MCP_CLIENT_IDLE_TIMEOUT_MS;
  // Shared OAuth2 refresh gate (same single-flight impl as connection.api).
  // The no-op persist runs only when the boot site supplies none (dbless
  // harnesses / previews); a real refresh there would lose an issuer-rotated
  // `refresh_token`. Production boot (wire-executor-config) always supplies
  // persistAuth, so the no-op never runs on a live refresh path.
  const ensureFreshAuth = createEnsureFreshAuth({
    persistAuth: deps.persistAuth ?? (async () => {}),
    fetchImpl: defaultFetch,
    now,
    ...(deps.onPersistFailure ? { onPersistFailure: deps.onPersistFailure } : {}),
  });

  // Per-record client state. Modern HTTP entries are bookkeeping; legacy
  // HTTP+SSE, websocket, and stdio entries carry a live stream session.
  const clientPool = new Map<string, McpClient>();
  // A reused socket authenticated when it opened. Its token can differ from today's.
  const handshakeKeys = new WeakMap<McpStreamSession, readonly string[]>();
  const ended = () => new IngredientError('run_killed', 'The run ended before its MCP session opened.');
  // An open that lands after the lifetime ended finds its pool slot gone, as a
  // superseded one does; it closes its channel the same way, and says why.
  const superseded = () => deps.lifetime?.aborted ? ended() : new IngredientError('CONNECTION_REFUSED',
    'The MCP account changed while its session was opening. Review the account and try again.',
    { reason: 'connection_changed' });
  deps.lifetime?.addEventListener('abort', () => {
    for (const client of clientPool.values()) client.session?.close();
    clientPool.clear();
  }, { once: true });
  // Single-flight session open per record — two concurrent dispatches to
  // the same record share one ws-connect / stdio-spawn + initialize rather
  // than racing two channels. Keyed by record.pk; the entry carries the
  // `targetKey` (endpoint / command signature) so a join only happens for
  // the SAME target — a concurrent re-enrollment that changed the target
  // must NOT receive a session pointed at the old one. Shared across
  // transports (a record is one transport at a time).
  const openFlight = new Map<string, { targetKey: string; flight: Promise<McpStreamSession> }>();

  const reapIdleClients = (): void => {
    const cutoff = now() - idleTimeoutMs;
    for (const [pk, client] of clientPool.entries()) {
      // Never reap a session with an in-flight request — closing it would
      // reject a legitimate long call (`last_used_at` only bumps on
      // success, so a slow request looks "idle" mid-flight).
      if (client.session?.hasPending || client.protocolFlight
        || openFlight.get(pk)?.targetKey === client.endpoint) continue;
      if (client.last_used_at < cutoff) {
        clientPool.delete(pk);
        // Close any long-lived legacy SSE / websocket / stdio channel.
        client.session?.close();
      }
    }
  };

  /** Evict a pooled session that died mid-dispatch so the next call reopens
   *  (shared by the ws + stdio dispatch catch blocks). */
  const evictIfDead = (pk: string): void => {
    const entry = clientPool.get(pk);
    if (entry?.session && entry.session.isClosed) clientPool.delete(pk);
  };

  /** Reuse a live pooled session for `record` (same target, not closed), or
   *  run `open()` to make a fresh one — with a target-aware single-flight so
   *  concurrent dispatches to the SAME target share one open, while a
   *  concurrent re-enrollment (different target) gets its own. A reserved pool
   *  slot also detects replacements by a different transport while opening.
   *  Superseded opens close their own channel and preserve the current one.
   *  `open()` returns an already-initialized session (or throws). */
  const openSession = async (
    pk: string,
    targetKey: string,
    transport: McpTransport,
    open: () => Promise<McpStreamSession>,
  ): Promise<McpStreamSession> => {
    if (deps.lifetime?.aborted) throw ended();
    const existing = clientPool.get(pk);
    // Reuse only a LIVE session still pointed at the SAME target. A
    // re-enrolled connection (same pk, new endpoint / command) must not keep
    // talking to the old target — close + reopen.
    if (existing?.session && !existing.session.isClosed && existing.transport === transport && existing.endpoint === targetKey) {
      return existing.session;
    }
    const inflight = openFlight.get(pk);
    if (inflight && inflight.targetKey === targetKey
      && existing?.transport === transport && existing.endpoint === targetKey) {
      try { return await inflight.flight; }
      catch (error) {
        if (!isRunCancellation(error)) throw error;
        // Only setup was shared. A stopped opener cannot cancel another run;
        // the waiter re-enters setup under its own host admission checks.
        const current = clientPool.get(pk);
        if (current && (current.transport !== transport || current.endpoint !== targetKey)) throw superseded();
        return openSession(pk, targetKey, transport, open);
      }
    }
    if (existing) {
      existing.session?.close();
      clientPool.delete(pk);
    }
    const client: McpClient = { transport, endpoint: targetKey, last_used_at: now() };
    clientPool.set(pk, client);

    const flight = (async (): Promise<McpStreamSession> => {
      const session = await open();
      if (clientPool.get(pk) !== client) {
        session.close();
        throw superseded();
      }
      client.session = session;
      client.last_used_at = now();
      return session;
    })();

    openFlight.set(pk, { targetKey, flight });
    try {
      return await flight;
    } finally {
      // Only clear the slot if it's still OURS (a superseding open may have
      // replaced it with a different-target flight).
      if (openFlight.get(pk)?.flight === flight) openFlight.delete(pk);
      if (!client.session && clientPool.get(pk) === client) clientPool.delete(pk);
    }
  };

  /** Reuse / open a ws session for `record`. On a fresh open the OAuth2 token
   *  is refreshed + injected into the handshake headers (a reused socket
   *  keeps its handshake-time credentials — see `dispatchWebsocket`). */
  const openWsSession = (
    record: ConnectionRow,
    wsConnect: WsConnect,
    endpointUrl: URL,
    timeoutMs: number,
  ): Promise<McpStreamSession> => {
    const endpointStr = endpointUrl.toString();
    const targetKey = JSON.stringify([endpointStr, sessionAccountKey(record)]);
    return openSession(record.pk, targetKey, 'websocket', async () => {
      let keys: readonly string[] = [];
      const openHandle = async (): Promise<WsClientHandle> => {
        // Decode + refresh auth for every physical connection. Legacy fallback
        // deliberately opens a fresh connection after the modern probe.
        const auth = await deps.decodeAuth(record);
        const liveAuth = await ensureFreshAuth(record, auth);
        keys = connectionAuthSecrets(liveAuth);
        const url = new URL(endpointStr);
        const headers: Record<string, string> = {};
        injectAuthHeaders(liveAuth, headers, url);
        const connectController = new AbortController();
        const connectTimer = setTimeout(() => connectController.abort(), timeoutMs);
        try {
          return await wsConnect(url.toString(), {
            headers,
            signal: connectController.signal,
          });
        } finally {
          clearTimeout(connectTimer);
        }
      };
      const session = await openNegotiatedMcpStreamSession(openHandle, () => nextRequestId++, timeoutMs);
      handshakeKeys.set(session, keys);
      return session;
    });
  };

  /** Dispatch one MCP op over a long-lived WebSocket (D-125 §920). The
   *  socket is pooled per connection record + reused across runs; the
   *  bearer / custom-auth rides in the upgrade handshake (set by the
   *  injected `wsConnect`), so a reused socket keeps its handshake-time
   *  token — a refreshed token applies only when the next socket opens
   *  (after idle teardown, an endpoint change, or a server-side close on
   *  expiry; `openWsSession` forces a reopen on an endpoint change). SSRF: the
   *  injected connector refuses cross-origin redirects, the WS equivalent
   *  of the sse path's origin pinning; a user-enrolled local / self-hosted
   *  `ws://` endpoint stays allowed by design (same as connection.api). */
  const dispatchWebsocket = async (
    record: ConnectionRow,
    call: ResolvedCall,
    ctx: ConnectionHandlerCtx | undefined,
    d: StreamDispatchParams,
  ): Promise<unknown> => {
    if (deps.wsConnect === undefined) {
      // This runtime can't open header-bearing WebSockets (ext / dbless).
      throw new IngredientError(
        'MCP_TRANSPORT_NOT_IMPLEMENTED',
        `connection.mcp: transport 'websocket' is not available in this runtime (no ws connector)`,
        { slug: call.slug, name: record.name, transport: 'websocket' },
      );
    }
    const wsConnect = deps.wsConnect;
    const endpoint = readEndpoint(record, 'websocket');
    let endpointUrl: URL;
    try {
      endpointUrl = new URL(endpoint);
    } catch (e) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: malformed endpoint '${endpoint}' for connection '${record.name}': ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    }
    if (endpointUrl.protocol !== 'ws:' && endpointUrl.protocol !== 'wss:') {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: websocket transport requires a ws:// or wss:// endpoint, got '${endpointUrl.protocol}' for connection '${record.name}'`,
        { slug: call.slug, name: record.name },
      );
    }

    let session: McpStreamSession;
    try { session = await openWsSession(record, wsConnect, endpointUrl, d.timeoutMs); }
    catch (error) {
      evictIfDead(record.pk);
      if (isConnectionAdmissionError(error)) throw error;
      throw mapStreamDispatchError(error, record, call, d);
    }
    await deps.beforeRequest?.(call);
    deps.assertToolCurrent?.(record, call);
    try {
      const reqId = nextRequestId++;
      const envelope = await session.requestMcp(reqId, d.method, d.jsonRpcParams, d.timeoutMs, d.onProgress);
      if (envelope.jsonrpc !== '2.0') {
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.mcp: ${record.name} returned non-JSON-RPC response`,
          { name: record.name },
        );
      }
      // Bytes telemetry — request + response envelope sizes (mirrors sse).
      const baseWireParams = session.protocolVersion === MCP_MODERN_PROTOCOL_VERSION
        ? withModernMcpRequestMeta(d.jsonRpcParams, MCP_CLIENT_INFO)
        : d.jsonRpcParams;
      const wireParams = d.onProgress ? withMcpProgressToken(baseWireParams, reqId) : baseWireParams;
      const requestBody = JSON.stringify({
        jsonrpc: '2.0', id: reqId, method: d.method, params: wireParams,
      });
      const bytesOut = new TextEncoder().encode(requestBody).byteLength;
      const bytesIn = new TextEncoder().encode(JSON.stringify(envelope)).byteLength;
      ctx?.setBytes(bytesIn, bytesOut);
      // Pool bump after a successful wire.
      const entry = clientPool.get(record.pk);
      if (entry) entry.last_used_at = now();
      return envelopeToShape(envelope, d.method === 'tools/call', handshakeKeys.get(session) ?? []);
    } catch (e) {
      evictIfDead(record.pk);
      if (isConnectionAdmissionError(e)) throw e;
      throw mapStreamDispatchError(e, record, call, d);
    }
  };

  // ── stdio transport (D-125 §921) — spawn + pump JSON-RPC over stdio ──

  /** Reuse / spawn a stdio session for `record` (target-aware single-flight
   *  shared with ws; a changed command signature or a dead child respawns). */
  const spawnStdioSession = (
    record: ConnectionRow,
    spawnStdio: StdioSpawn,
    spec: StdioMcpLaunchSpec,
    targetKey: string,
    timeoutMs: number,
  ): Promise<McpStreamSession> =>
    openSession(record.pk, targetKey, 'stdio', async () => {
      const openHandle = async (): Promise<StdioClientHandle> => {
        const spawnController = new AbortController();
        const spawnTimer = setTimeout(() => spawnController.abort(), timeoutMs);
        try {
          return await spawnStdio(spec, { signal: spawnController.signal });
        } finally {
          clearTimeout(spawnTimer);
        }
      };
      return openNegotiatedMcpStreamSession(
        openHandle,
        () => nextRequestId++,
        timeoutMs,
      );
    });

  /** Dispatch one MCP op over a long-lived stdio child (D-125 §921). The
   *  child is pooled per connection record + reused across runs (a reactive
   *  recipe firing every minute reuses the warm child without re-spawn
   *  cost). The command is user-enrolled (Settings → Connections) — never
   *  pack-injected — and spawned with `shell: false` + an explicit args
   *  array, so there is no shell-injection surface. */
  const dispatchStdio = async (
    record: ConnectionRow,
    call: ResolvedCall,
    ctx: ConnectionHandlerCtx | undefined,
    d: StreamDispatchParams,
  ): Promise<unknown> => {
    if (deps.spawnStdioMcp === undefined) {
      // This runtime can't fork processes (ext / dbless harnesses).
      throw new IngredientError(
        'MCP_TRANSPORT_NOT_IMPLEMENTED',
        `connection.mcp: transport 'stdio' is not available in this runtime (no process spawner)`,
        { slug: call.slug, name: record.name, transport: 'stdio' },
      );
    }
    const spawnStdio = deps.spawnStdioMcp;
    const spec = readStdioCommand(record, call);
    // Before anything starts, as the other transports do: a locked server refuses
    // the call here, instead of reporting a write that may have gone out.
    const auth = await deps.decodeAuth(record);
    // Stable reuse-key: command + args + env. A re-enrollment that changes
    // any of these respawns rather than reusing the stale child.
    const targetKey = JSON.stringify([spec.command, spec.args, spec.env ?? null,
      deps.processIdentity?.(spec) ?? null, sessionAccountKey(record)]);

    let session: McpStreamSession;
    try {
      session = await spawnStdioSession(
        record, spawnStdio, withStdioLaunchSecrets(spec, auth), targetKey, d.timeoutMs,
      );
    }
    catch (error) {
      evictIfDead(record.pk);
      if (isConnectionAdmissionError(error)) throw error;
      throw mapStreamDispatchError(error, record, call, d);
    }
    await deps.beforeRequest?.(call);
    deps.assertToolCurrent?.(record, call);
    try {
      const reqId = nextRequestId++;
      const envelope = await session.requestMcp(reqId, d.method, d.jsonRpcParams, d.timeoutMs, d.onProgress);
      if (envelope.jsonrpc !== '2.0') {
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.mcp: ${record.name} returned non-JSON-RPC response`,
          { name: record.name },
        );
      }
      const baseWireParams = session.protocolVersion === MCP_MODERN_PROTOCOL_VERSION
        ? withModernMcpRequestMeta(d.jsonRpcParams, MCP_CLIENT_INFO)
        : d.jsonRpcParams;
      const wireParams = d.onProgress ? withMcpProgressToken(baseWireParams, reqId) : baseWireParams;
      const requestBody = JSON.stringify({
        jsonrpc: '2.0', id: reqId, method: d.method, params: wireParams,
      });
      const bytesOut = new TextEncoder().encode(requestBody).byteLength;
      const bytesIn = new TextEncoder().encode(JSON.stringify(envelope)).byteLength;
      ctx?.setBytes(bytesIn, bytesOut);
      const entry = clientPool.get(record.pk);
      if (entry) entry.last_used_at = now();
      return envelopeToShape(envelope, d.method === 'tools/call', connectionAuthSecrets(auth));
    } catch (e) {
      evictIfDead(record.pk);
      if (isConnectionAdmissionError(e)) throw e;
      throw mapStreamDispatchError(e, record, call, d);
    }
  };

  /** Negotiate the stateless HTTP era once per pooled connection. Modern
   * discovery is authoritative only on a well-formed success; an unrecognized
   * 4xx or method-not-found response falls back to the validated legacy
   * lifecycle. Recognized modern protocol errors, auth failures, rate limits,
   * and 5xx responses fail without downgrading. */
  const negotiateHttpProtocolOnce = async (
    client: McpClient,
    record: ConnectionRow,
    url: URL,
    baseHeaders: Record<string, string>,
    auth: ConnectionAuth,
    timeoutMs: number,
    fetchImpl: typeof fetch,
  ): Promise<RecuedMcpProtocolVersion> => {
    if (client.protocolVersion !== undefined) return client.protocolVersion;

    const postNegotiationRequest = async (
      request: JsonRpcRequest,
      modernHeaders?: Record<string, string>,
      options: { tolerateTimeout?: boolean } = {},
    ): Promise<{
      status: number;
      envelope?: JsonRpcResponse;
      timedOut?: boolean;
      sessionId?: string;
    }> => {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        Math.min(timeoutMs, MCP_NEGOTIATION_PROBE_TIMEOUT_MS),
      );
      let response: Response;
      try {
        response = await fetchOriginPinned(fetchImpl, url.toString(), {
          method: 'POST',
          headers: {
            ...baseHeaders,
            ...modernHeaders,
          },
          body: JSON.stringify(request),
          signal: controller.signal,
        }, url.origin);
      } catch (error) {
        if (isConnectionAdmissionError(error)) throw error;
        // A probe that times out means "not a modern server" — the spec names a
        // non-response as a fallback trigger, not a fatal condition. Reporting
        // it as NETWORK_ERROR here would strand every legacy server that
        // black-holes an unknown method instead of refusing it.
        if (options.tolerateTimeout === true && (error as Error).name === 'AbortError') {
          return { status: 0, timedOut: true };
        }
        if (error instanceof CrossOriginRedirectError) {
          throw new IngredientError(
            'URL_REF_INVALID',
            `connection.mcp: ${error.message} — cross-origin redirect refused`,
            { name: record.name },
          );
        }
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.mcp version negotiation with '${record.name}' failed: ${(error as Error).message}`,
          { name: record.name },
        );
      } finally {
        clearTimeout(timer);
      }
      const limit = vendorLimit(response.status, response.headers, undefined, Date.now());
      if (limit !== undefined) {
        discardResponseBody(response);
        throw limitReached(
          `connection.mcp: ${record.name} returned ${response.status} ${response.statusText} during version negotiation`,
          limit,
          { status: response.status, name: record.name },
        );
      }
      if (response.status === 401 || response.status === 403) {
        discardResponseBody(response);
        throw new IngredientError(
          'OAUTH_EXPIRED',
          `connection.mcp: ${record.name} returned ${response.status} ${response.statusText}`,
          { status: response.status, name: record.name },
        );
      }
      if (response.status >= 500) {
        discardResponseBody(response);
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.mcp version negotiation with '${record.name}' returned ${response.status} ${response.statusText}`,
          { status: response.status, name: record.name },
        );
      }
      const sessionId = response.headers.get('mcp-session-id') ?? undefined;
      try {
        const read = await readMcpHttpEnvelope(response, request.id);
        return {
          status: response.status,
          envelope: read.envelope,
          ...(sessionId !== undefined ? { sessionId } : {}),
        };
      } catch {
        discardResponseBody(response);
        return { status: response.status };
      }
    };

    const discoverRequest: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: nextRequestId++,
      method: 'server/discover',
      params: { _meta: modernMcpRequestMeta(MCP_CLIENT_INFO) },
    };
    const discover = await postNegotiationRequest(discoverRequest, modernMcpHttpHeaders('server/discover', {
      _meta: modernMcpRequestMeta(MCP_CLIENT_INFO),
    }), { tolerateTimeout: true });
    if (
      discover.status >= 200
      && discover.status < 300
      && discover.envelope?.jsonrpc === '2.0'
      && discover.envelope.error === undefined
      && selectMcpDiscoverVersion(discover.envelope.result) === MCP_MODERN_PROTOCOL_VERSION
    ) {
      client.protocolVersion = MCP_MODERN_PROTOCOL_VERSION;
      return client.protocolVersion;
    }
    if (isModernMcpProtocolError(discover.envelope)) {
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp modern version negotiation with '${record.name}' failed: ${discover.envelope?.error?.message ?? 'protocol error'}`,
        { name: record.name },
      );
    }

    // ── Streamable HTTP, handshake era (2025-03-26 … 2025-11-25) ──
    // One POST endpoint, an `initialize` handshake, and — unlike 2024-11-05 —
    // no GET stream to announce a message endpoint. This is the shape most
    // deployed remote MCP servers still speak, and it answers the SAME url we
    // just probed, so it costs one request to rule in before falling all the
    // way back to the two-endpoint transport (whose opening GET such a server
    // answers with 405).
    const initializeRequest: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: nextRequestId++,
      method: 'initialize',
      params: {
        protocolVersion: MCP_LEGACY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
      },
    };
    const initialized = await postNegotiationRequest(
      initializeRequest,
      { Accept: 'application/json, text/event-stream' },
      { tolerateTimeout: true },
    );
    if (
      initialized.status >= 200
      && initialized.status < 300
      && initialized.envelope?.jsonrpc === '2.0'
      && initialized.envelope.error === undefined
    ) {
      const selected = selectMcpLegacyInitializeVersion(initialized.envelope.result);
      if (selected !== undefined) {
        // Sessions were removed in 2026-07-28 but are how these revisions bind
        // a handshake to its follow-up calls; echo the id back when the server
        // minted one, and stay stateless when it did not.
        client.httpSessionId = initialized.sessionId;
        client.protocolVersion = selected;
        // These revisions require the notification to complete the lifecycle.
        // Best-effort: a lenient server serves `tools/call` without it, and a
        // strict one has already recorded the handshake.
        try {
          const ack = await fetchOriginPinned(fetchImpl, url.toString(), {
            method: 'POST',
            headers: {
              ...baseHeaders,
              Accept: 'application/json, text/event-stream',
              ...(initialized.sessionId !== undefined
                ? { 'Mcp-Session-Id': initialized.sessionId }
                : {}),
              ...handshakeMcpHttpHeaders(selected),
            },
            body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
            signal: AbortSignal.timeout(
              Math.min(timeoutMs, MCP_NEGOTIATION_PROBE_TIMEOUT_MS),
            ),
          }, url.origin);
          discardResponseBody(ack);
        } catch {
          // see above — the handshake itself already succeeded.
        }
        return client.protocolVersion;
      }
    }

    let legacySession: McpStreamSession | undefined;
    try {
      legacySession = new McpStreamSession(await openLegacyMcpSseHandle(
        fetchImpl,
        url,
        baseHeaders,
        timeoutMs,
      ));
      await legacySession.ensureLegacyInitialized(() => nextRequestId++, timeoutMs);
      if (clientPool.get(record.pk) !== client) throw superseded();
      client.session?.close();
      client.session = legacySession;
      handshakeKeys.set(legacySession, connectionAuthSecrets(auth));
      client.protocolVersion = MCP_LEGACY_PROTOCOL_VERSION;
      return client.protocolVersion;
    } catch (error) {
      legacySession?.close();
      if (isConnectionAdmissionError(error)) throw error;
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp legacy HTTP+SSE negotiation with '${record.name}' failed: ${(error as Error).message}`,
        { name: record.name },
      );
    }
  };

  const negotiateHttpProtocol = async (
    client: McpClient, record: ConnectionRow, url: URL,
    headers: Record<string, string>, auth: ConnectionAuth, timeoutMs: number, fetchImpl: typeof fetch,
  ): Promise<RecuedMcpProtocolVersion> => {
    if (client.protocolVersion !== undefined) return client.protocolVersion;
    const waiting = client.protocolFlight;
    if (waiting) {
      try { return await waiting; }
      catch (error) {
        if (!isRunCancellation(error)) throw error;
        if (clientPool.get(record.pk) !== client) throw superseded();
        if (client.protocolFlight === waiting) delete client.protocolFlight;
        // No tool/resource request has been sent. Retry only negotiation,
        // with the waiting caller's transport fence and credentials.
        return negotiateHttpProtocol(client, record, url, headers, auth, timeoutMs, fetchImpl);
      }
    }
    const flight = negotiateHttpProtocolOnce(client, record, url, headers, auth, timeoutMs, fetchImpl);
    client.protocolFlight = flight;
    try { return await flight; }
    finally { if (client.protocolFlight === flight) delete client.protocolFlight; }
  };

  const dispatch = async (
    record: ConnectionRow,
    params: Record<string, unknown>,
    call: ResolvedCall,
    ctx?: ConnectionHandlerCtx,
    /** Set on the one retry after the server ended this call's session. */
    afterSessionLoss = false,
  ): Promise<unknown> => {
    if (deps.lifetime?.aborted) throw ended();
    // Lazy reaper — every dispatch entry prunes idle clients before
    // taking its own slot. Cheap when the pool is small; correct.
    reapIdleClients();

    // ────────────── input validation + op resolution ──────────────
    const requestDescription = describeConnectionMcpRequest(record, params, call.slug);
    const { operation: op, method, jsonRpcParams, subject } = requestDescription;
    await deps.beforeConnect?.(call);

    // ────────────── shared dispatch params (both transports) ──────────────
    // Hoisted above the transport branch so sse + websocket share one
    // definition. `subjectMeta` preserves the tool-call `tool` key for
    // backward-compat with error consumers + adds `resource` for the
    // resource ops. Write-uncertainty applies ONLY to tool calls —
    // `resources/read` / `resources/list` are read-only MCP primitives,
    // so a network failure on them is a plain read failure even if the
    // wrapper mis-declares a write tier.
    const subjectMeta: Record<string, string> =
      op.mode === 'tool'
        ? { subject, tool: op.tool }
        : op.mode === 'resource_read'
          ? { subject, resource: op.uri }
          : { subject };
    const isWrite = op.mode === 'tool' && isWriteRiskTier(call.risk_tier);
    const timeoutMs = requestDescription.timeout_ms;

    // ────────────── transport dispatch ──────────────
    const streamParams: StreamDispatchParams = {
      method, jsonRpcParams, subject, subjectMeta, isWrite, timeoutMs,
      onProgress: deps.captureProgress?.(),
    };
    const transport = requestDescription.transport;
    if (transport === 'websocket') {
      return await dispatchWebsocket(record, call, ctx, streamParams);
    }
    if (transport === 'stdio') {
      return await dispatchStdio(record, call, ctx, streamParams);
    }
    if (transport !== 'sse') {
      // any future transport — not wired.
      throw new IngredientError(
        'MCP_TRANSPORT_NOT_IMPLEMENTED',
        `connection.mcp: transport '${transport}' not yet wired in this runtime (sse + websocket + stdio supported)`,
        { slug: call.slug, name: record.name, transport },
      );
    }

    const endpoint = readEndpoint(record, transport);
    const fetchImpl = resolveMcpConnectionFetch(deps, record, defaultFetch);
    const targetKey = JSON.stringify([endpoint, sessionAccountKey(record)]);

    // ────────────── pool entry ──────────────
    const existing = clientPool.get(record.pk);
    const client: McpClient = existing?.transport === transport && existing.endpoint === targetKey
      ? existing
      : { transport, endpoint: targetKey, last_used_at: now() };
    if (client !== existing) {
      existing?.session?.close();
      clientPool.set(record.pk, client);
    }

    // ────────────── auth + URL ──────────────
    const auth = await deps.decodeAuth(record);
    // Refresh a missing/stale OAuth2 access token before header injection
    // (no-op for non-oauth2 auth). For `oauth2_refresh` this turns an expired
    // token into a live one rather than failing the dispatch with OAUTH_EXPIRED.
    const liveAuth = await ensureFreshAuth(record, auth);
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch (e) {
      throw new IngredientError(
        'INGREDIENT_OUTPUT_VALIDATION_FAILED',
        `connection.mcp: malformed endpoint '${endpoint}' for connection '${record.name}': ${(e as Error).message}`,
        { slug: call.slug, name: record.name },
      );
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };
    injectAuthHeaders(liveAuth, headers, url);

    const protocolVersion = await negotiateHttpProtocol(
      client,
      record,
      url,
      headers,
      liveAuth,
      timeoutMs,
      fetchImpl,
    );
    if (clientPool.get(record.pk) !== client) {
      client.session?.close();
      throw superseded();
    }

    const requestId = nextRequestId++;
    const isLegacyEra = mcpProtocolEra(protocolVersion) === 'legacy';
    // Only the 2024-11-05 two-endpoint transport holds a live channel. A
    // handshake-era Streamable HTTP connection is legacy but SESSIONLESS, and
    // takes the POST path below.
    if (isLegacyEra && client.session !== undefined) {
      const session = client.session;
      if (session.isClosed) {
        clientPool.delete(record.pk);
        throw new IngredientError(
          'NETWORK_ERROR',
          `connection.mcp: legacy HTTP+SSE session for '${record.name}' is closed`,
          { name: record.name },
        );
      }
      await deps.beforeRequest?.(call);
      deps.assertToolCurrent?.(record, call);
      try {
        const envelope = await session.requestMcp(
          requestId,
          method,
          jsonRpcParams,
          timeoutMs,
          streamParams.onProgress,
        );
        const requestBody = JSON.stringify({
          jsonrpc: '2.0', id: requestId, method,
          params: streamParams.onProgress ? withMcpProgressToken(jsonRpcParams, requestId) : jsonRpcParams,
        });
        ctx?.setBytes(
          new TextEncoder().encode(JSON.stringify(envelope)).byteLength,
          new TextEncoder().encode(requestBody).byteLength,
        );
        client.last_used_at = now();
        return envelopeToShape(envelope, method === 'tools/call', handshakeKeys.get(session) ?? []);
      } catch (error) {
        evictIfDead(record.pk);
        if (isConnectionAdmissionError(error)) throw error;
        throw mapStreamDispatchError(error, record, call, streamParams);
      }
    }

    // ────────────── JSON-RPC envelope ──────────────
    // Per-request metadata and the mirrored headers are 2026-07-28 constructs.
    // A handshake-era server established its version once, at `initialize`;
    // sending them there would be an unrecognized `_meta` block plus headers
    // that revision never defined.
    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: requestId,
      method,
      params: isLegacyEra
        ? jsonRpcParams
        : withModernMcpRequestMeta(jsonRpcParams, MCP_CLIENT_INFO),
    };
    if (streamParams.onProgress) {
      request.params = withMcpProgressToken(request.params, requestId);
      headers.Accept = 'application/json, text/event-stream';
    }
    if (isLegacyEra) {
      headers.Accept = 'application/json, text/event-stream';
      if (client.httpSessionId !== undefined) {
        headers['Mcp-Session-Id'] = client.httpSessionId;
      }
      // From 2025-06-18 every request after `initialize` names the revision.
      Object.assign(headers, handshakeMcpHttpHeaders(protocolVersion));
    } else {
      Object.assign(headers, modernMcpHttpHeaders(method, jsonRpcParams));
    }
    if (!isLegacyEra && op.mode === 'tool') {
      const health = readHealth(record);
      const schemas = health?.mcp_tool_schemas;
      if (
        schemas !== undefined
        && !Object.prototype.hasOwnProperty.call(schemas, op.tool)
      ) {
        throw new IngredientError(
          'MCP_TOOL_NOT_FOUND',
          `connection.mcp: modern HTTP schema for tool '${op.tool}' is not cached for '${record.name}' (re-probe the connection before calling it)`,
          { slug: call.slug, name: record.name, tool: op.tool },
        );
      }
      const bindingResult = mcpHttpHeaderBindingsFromSchema(schemas?.[op.tool]);
      if (!bindingResult.ok) {
        throw new IngredientError(
          'MCP_TOOL_NOT_FOUND',
          `connection.mcp: tool '${op.tool}' has invalid x-mcp-header annotations and was rejected: ${bindingResult.reason}`,
          { slug: call.slug, name: record.name, tool: op.tool },
        );
      }
      try {
        Object.assign(
          headers,
          modernMcpToolArgumentHeaders(bindingResult.bindings, op.args),
        );
      } catch (error) {
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.mcp: tool '${op.tool}' custom-header argument is invalid: ${(error as Error).message}`,
          { slug: call.slug, name: record.name, tool: op.tool },
        );
      }
    }
    const requestBody = JSON.stringify(request);
    const bytesOut = new TextEncoder().encode(requestBody).byteLength;

    await deps.beforeRequest?.(call);
    deps.assertToolCurrent?.(record, call);
    // ────────────── fetch with timeout ──────────────
    // `timeoutMs`, `subjectMeta`, `isWrite` are hoisted above the
    // transport branch (shared with the websocket path).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      // SSRF: follow redirects manually, pinned to the enrolled MCP
      // endpoint's origin. A cross-origin 3xx from a compromised /
      // malicious endpoint would otherwise be followed (carrying the
      // injected auth headers) and its JSON-RPC body returned to the
      // recipe. Same-origin redirects still work.
      response = await fetchOriginPinned(fetchImpl, url.toString(), {
        method: 'POST',
        headers,
        body: requestBody,
        signal: controller.signal,
      }, url.origin);
    } catch (e) {
      clearTimeout(timer);
      if (isConnectionAdmissionError(e)) throw e;
      if (e instanceof CrossOriginRedirectError) {
        throw new IngredientError(
          'URL_REF_INVALID',
          `connection.mcp (${call.slug}): ${e.message} — cross-origin redirect refused`,
          { slug: call.slug, name: record.name, ...subjectMeta },
        );
      }
      const isAbort = (e as Error).name === 'AbortError';
      if (isWrite) {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `MCP write to '${record.name}' ${subject} ${isAbort ? `timed out after ${timeoutMs}ms` : `failed: ${(e as Error).message}`} — outcome cannot be confirmed, please verify state in the target system before retrying`,
          {
            slug: call.slug,
            name: record.name,
            ...subjectMeta,
            cause: isAbort ? 'timeout' : 'network',
          },
        );
      }
      if (isAbort) {
        throw new IngredientError(
          'STEP_TIMEOUT',
          `connection.mcp call to '${record.name}' ${subject} timed out after ${timeoutMs}ms`,
          { slug: call.slug, name: record.name, ...subjectMeta },
        );
      }
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp call to '${record.name}' ${subject} failed: ${(e as Error).message}`,
        { slug: call.slug, name: record.name, ...subjectMeta },
      );
    }
    const finishResponse = (): void => {
      discardResponseBody(response);
      clearTimeout(timer);
    };

    // ────────────── HTTP status classification ──────────────
    if (!response.ok) {
      finishResponse();
      // From 2025-03-26, a 404 to a request that carried `Mcp-Session-Id` means the
      // server has ended that session (it restarted, or the session expired), and
      // the client MUST start a new one. The server ran nothing, so the request goes
      // again once, on a fresh session. Until 2026-10-25 the dead id stayed pooled
      // and every call failed until the idle reaper dropped the entry 5 minutes later.
      if (
        response.status === 404
        && isLegacyEra
        && client.httpSessionId !== undefined
        && !afterSessionLoss
      ) {
        if (clientPool.get(record.pk) === client) clientPool.delete(record.pk);
        return dispatch(record, params, call, ctx, true);
      }
      const limit = vendorLimit(response.status, response.headers, undefined, Date.now());
      if (limit !== undefined) {
        throw limitReached(
          `connection.mcp: ${record.name} returned ${response.status} ${response.statusText}`,
          limit,
          { status: response.status, name: record.name },
        );
      }
      if (response.status === 401 || response.status === 403) {
        throw new IngredientError(
          'OAUTH_EXPIRED',
          `connection.mcp: ${record.name} returned ${response.status} ${response.statusText}`,
          { status: response.status, name: record.name },
        );
      }
      if (response.status >= 500 && isWrite) {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `MCP write to '${record.name}' returned ${response.status} ${response.statusText} — outcome cannot be confirmed, please verify state in the target system before retrying`,
          { status: response.status, name: record.name, ...subjectMeta, cause: 'server_5xx' },
        );
      }
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp: ${record.name} returned ${response.status} ${response.statusText}`,
        { status: response.status, name: record.name },
      );
    }

    // ────────────── parse JSON-RPC envelope ──────────────
    let envelope: JsonRpcResponse;
    let measuredBytes: number;
    try {
      const read = await readMcpHttpEnvelope(response, requestId, (serverRequest) => {
        // A handshake-era server may ask something of the client mid-call, most often
        // a `ping`. The transport takes the answer as its own POST. Best-effort: the
        // call does not wait on it.
        void fetchOriginPinned(fetchImpl, url.toString(), {
          method: 'POST',
          headers,
          body: JSON.stringify(mcpServerRequestReply(serverRequest.id, serverRequest.method)),
          signal: AbortSignal.timeout(MCP_NEGOTIATION_PROBE_TIMEOUT_MS),
        }, url.origin).then(discardResponseBody, () => { /* best-effort */ });
      }, createMcpProgressReceiver(requestId, streamParams.onProgress));
      measuredBytes = read.byteLength;
      envelope = read.envelope;
    } catch (e) {
      finishResponse();
      if (e instanceof ResponseBodyTooLargeError) {
        if (isWrite) {
          throw new IngredientError(
            'ACTION_DELIVERY_UNCERTAIN',
            `MCP write to '${record.name}' returned an oversized response after invocation — outcome cannot be confirmed, please verify state in the target system before retrying`,
            { name: record.name, ...subjectMeta, cause: 'response_too_large', max_bytes: e.maxBytes },
          );
        }
        throw new IngredientError(
          'INGREDIENT_OUTPUT_VALIDATION_FAILED',
          `connection.mcp: ${record.name} response exceeded the ${e.maxBytes}-byte body limit`,
          { name: record.name, max_bytes: e.maxBytes },
        );
      }
      const isAbort = (e as Error).name === 'AbortError';
      if (isWrite) {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `MCP write to '${record.name}' ${isAbort ? `timed out after ${timeoutMs}ms while reading the response` : 'returned an unreadable response'} — outcome cannot be confirmed, please verify state in the target system before retrying`,
          { name: record.name, ...subjectMeta, cause: isAbort ? 'timeout' : 'malformed_response' },
        );
      }
      if (isAbort) {
        throw new IngredientError(
          'STEP_TIMEOUT',
          `connection.mcp call to '${record.name}' ${subject} timed out after ${timeoutMs}ms while reading the response`,
          { slug: call.slug, name: record.name, ...subjectMeta },
        );
      }
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp: ${record.name} returned malformed JSON: ${(e as Error).message}`,
        { name: record.name },
      );
    }
    finishResponse();
    if (envelope.jsonrpc !== '2.0') {
      if (isWrite) {
        throw new IngredientError(
          'ACTION_DELIVERY_UNCERTAIN',
          `MCP write to '${record.name}' returned a non-JSON-RPC response after invocation — outcome cannot be confirmed, please verify state in the target system before retrying`,
          { name: record.name, ...subjectMeta, cause: 'invalid_response_envelope' },
        );
      }
      throw new IngredientError(
        'NETWORK_ERROR',
        `connection.mcp: ${record.name} returned non-JSON-RPC response`,
        { name: record.name },
      );
    }

    // ────────────── bytes telemetry ──────────────
    const declaredLen = response.headers.get('content-length');
    const bytesIn = declaredLen !== null && Number.isFinite(Number(declaredLen))
      ? Number(declaredLen)
      : measuredBytes;
    ctx?.setBytes(bytesIn, bytesOut);

    // ────────────── pool bump (after successful wire) ──────────────
    client.last_used_at = now();

    // ────────────── shape ──────────────
    // Spec § 4.2 — shared `envelopeToShape` (see its JSDoc); identical
    // mapping for the websocket path.
    return envelopeToShape(envelope, method === 'tools/call', connectionAuthSecrets(liveAuth));
  };

  // ── D-232 § 22 — EVERY DISPATCH IS A HEALTH PROBE, AND THE HONEST ONE ──
  //
  // ⛔⛔ HEALTH WAS WRITTEN ONLY BY THE MANUAL PROBE. This handler read
  // `health.tools` for tool pre-validation and never wrote anything back, so a
  // connection that failed every call for a week still reported `ok` from
  // whenever someone last pressed the button. Anything consulting that field —
  // a retry policy, a fail-fast gate, the Connections panel — was consulting
  // nobody's opinion.
  //
  // 🔑 THE CLASSIFICATION IS THE SAME REACHED/NOT-REACHED LINE AS § 21, so one
  // rule serves both consumers and they cannot disagree: a call the asker is
  // told to treat as `error` can never simultaneously be evidence that the
  // connection is down.
  //   · returned `ok`          → the peer answered            → 'ok'
  //   · returned `tool_error`  → answered and refused the CALL → 'call_failed'
  //     (⛔ health MUST NOT move — a correctly-enforced refusal is not an outage)
  //   · OAUTH_EXPIRED / 401,403 → reached, credential rejected → 'auth_failed'
  //   · NETWORK_ERROR / timeout → never reached                → 'unreachable'
  //   · anything else           → reached far enough to fail   → 'call_failed'
  //
  // ⚠ REPORTING IS BEST-EFFORT AND NEVER CHANGES THE CALL'S OUTCOME. A health
  // write that throws must not turn a successful dispatch into a failure, nor
  // replace the real error with a bookkeeping one.
  const reportHealth = async (
    record: ConnectionRow,
    outcome: ConnectionDispatchOutcome,
    detail?: string,
  ): Promise<void> => {
    if (deps.persistHealth === undefined) return;
    const folded = foldConnectionDispatchHealth(readHealth(record), outcome, now(), detail);
    if (folded === null) return; // 'call_failed' — deliberately no write at all
    try {
      await deps.persistHealth(record.name, folded);
    } catch {
      // Swallowed on purpose; see the note above.
    }
  };

  const outcomeForThrow = (e: unknown): ConnectionDispatchOutcome => {
    const code = (e as { code?: unknown } | null)?.code;
    if (code === 'OAUTH_EXPIRED' || code === 'OAUTH_REVOKED') return 'auth_failed';
    if (code === 'NETWORK_ERROR' || code === 'STEP_TIMEOUT') return 'unreachable';
    // ⚠ `ACTION_DELIVERY_UNCERTAIN` and `API_RATE_LIMITED` land here: the peer
    // was REACHED in both (a 5xx and a 429 are answers), so neither is evidence
    // the connection is down.
    return 'call_failed';
  };

  return async (
    record: ConnectionRow,
    params: Record<string, unknown>,
    call: ResolvedCall,
    ctx?: ConnectionHandlerCtx,
  ): Promise<unknown> => {
    try {
      const out = await dispatch(record, params, call, ctx);
      const status = (out as { status?: unknown } | null)?.status;
      await reportHealth(record, status === 'tool_error' ? 'call_failed' : 'ok');
      return out;
    } catch (e) {
      await reportHealth(record, outcomeForThrow(e), (e as Error)?.message);
      throw e;
    }
  };
};

// ────────────────────────────────────────────────────────────────
// Push capability discovery (2026-07-28 `subscriptions/listen`)
// ────────────────────────────────────────────────────────────────

/** What a server DECLARED it will push, read off its own acknowledgement. */
/** Re-exported from `mcp-protocol.ts`, where it moved when Recued gained the
 *  SERVING side of `subscriptions/listen` — the shape is the protocol's, not
 *  this client transport's, and both ends must read the same one. */
export type { McpAcknowledgedNotifications } from './mcp-protocol.js';

/** Why an MCP connection does not push. Every member is an ANSWER, not an
 *  error: an ordinary MCP server that never implemented `subscriptions/listen`
 *  reports `listen_method_unsupported` and stays perfectly healthy. */
export type McpPushUnavailableReason =
  | 'listen_method_unsupported'
  | 'listen_not_streamed'
  | 'listen_no_acknowledgement'
  | 'listen_error';

export interface McpPushProbeResult {
  /** Resource URIs the server lists — the candidates worth subscribing to. */
  resources: string[];
  /** Present iff the server opened a listen stream and acknowledged a filter.
   *  ⛔ This is the server's OWN DECLARATION of what it will send, not our
   *  inference from what it accepted: the revision requires the acknowledgement
   *  to reflect the subset it agreed to honour, and to omit what it does not
   *  support. Reading it is the whole probe. */
  acknowledged?: McpAcknowledgedNotifications;
  /** Why push is unavailable, when it is. */
  reason?: McpPushUnavailableReason;
}

const MCP_PUSH_PROBE_MAX_RESOURCES = 50;

const parseAcknowledgedNotifications = (value: unknown): McpAcknowledgedNotifications | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const uris = Array.isArray(row.resourceSubscriptions)
    ? row.resourceSubscriptions.filter((u): u is string => typeof u === 'string')
    : undefined;
  return {
    ...(row.toolsListChanged === true ? { toolsListChanged: true } : {}),
    ...(row.promptsListChanged === true ? { promptsListChanged: true } : {}),
    ...(row.resourcesListChanged === true ? { resourcesListChanged: true } : {}),
    ...(uris !== undefined && uris.length > 0 ? { resourceSubscriptions: uris } : {}),
  };
};

/** Classify a non-streamed answer to `subscriptions/listen`.
 *
 *  ⛔ HTTP STATUS ALONE GETS THIS BACKWARDS IN BOTH DIRECTIONS. A JSON-RPC
 *  server answers a missing method with HTTP 200 carrying `-32601` — a
 *  DEFINITIVE refusal that `response.ok` reads as "not streamed", earning the
 *  fast retry ladder it can never satisfy. And a transient HTTP 503 is not a
 *  statement about the method at all, yet `!response.ok` read it as
 *  "unsupported" and sentenced it to the 900s ceiling. So the body decides when
 *  it can: `-32601` / `-32600` is the method being refused; anything else on a
 *  non-2xx is transport trouble worth retrying soon. */
const classifyNonStreamedListen = (
  status: number,
  body: string,
): McpPushUnavailableReason => {
  let code: unknown;
  try {
    code = (JSON.parse(body) as { error?: { code?: unknown } } | null)?.error?.code;
  } catch {
    code = undefined;
  }
  if (code === -32601 || code === -32600) return 'listen_method_unsupported';
  if (status === 404 || status === 405 || status === 501) return 'listen_method_unsupported';
  // A 2xx with no JSON-RPC error is a server that answered without opening a
  // feed; a 5xx / 429 / 401 is transport or policy trouble, and retrying it
  // soon is right.
  return status >= 200 && status < 300 ? 'listen_not_streamed' : 'listen_error';
};

/** Does this MCP server push, and for what?
 *
 *  🔑 ASKED, NOT INFERRED. MCP 2026-07-28 removed the GET stream and protocol
 *  sessions; the only server→client channel left is `subscriptions/listen`,
 *  whose response stream stays open. So "does this connection push" is a normal
 *  request with a normal answer — one round trip at probe time, exactly like the
 *  `tools/list` beside it — and the server's `notifications/subscriptions/
 *  acknowledged` frame states the subset it will honour.
 *
 *  ⚠ THE STREAM IS OPENED AND IMMEDIATELY CLOSED. A probe must not hold a
 *  long-lived stream open: it is establishing a capability, not consuming a
 *  feed. `consumeMcpSse` cancels the reader as soon as the acknowledgement
 *  arrives, and closing the stream is itself the cancellation signal per the
 *  transport.
 *
 *  ⛔ A SERVER THAT REFUSES THE METHOD IS NOT BROKEN. `-32601` / HTTP 404 means
 *  legacy-era or simply no push — an ordinary, expected answer that belongs in
 *  the capability record, never a health failure. Every branch here returns a
 *  RESULT; nothing throws for an absent capability. */
export const probeMcpPushSupport = async (
  fetchImpl: typeof fetch,
  endpoint: string,
  headers: Record<string, string>,
  timeoutMs: number,
  clientInfo: McpImplementationInfo,
): Promise<McpPushProbeResult> => {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  const remaining = (): number => Math.max(0, deadline - Date.now());

  // ⛔ ONE DEADLINE FOR THE WHOLE PROBE, NOT ONE PER REQUEST'S HEADERS. A
  // per-request timer cleared when `fetch` resolves bounds only the time to
  // FIRST BYTE: `response.json()` / `.text()` afterwards is unbounded, so a
  // server that returns headers instantly and then dribbles a body forever
  // holds the probe — and the socket — with its deadline already cancelled.
  // A single controller armed for the caller's budget covers headers AND
  // bodies for every request the probe makes.
  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => { controller.abort(); }, Math.max(0, timeoutMs));
  try {
    return await runPushProbe();
  } finally {
    clearTimeout(deadlineTimer);
  }

  async function runPushProbe(): Promise<McpPushProbeResult> {
  const post = async (
    method: string,
    params: Record<string, unknown>,
  ): Promise<Response | null> => {
    if (remaining() <= 0) return null;
    try {
      return await fetchImpl(endpoint, {
        method: 'POST',
        headers: mergeMcpHttpHeaders(
          headers,
          { 'Content-Type': 'application/json' },
          modernMcpHttpHeaders(method, params),
        ),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `push-probe-${method}`,
          method,
          params: withModernMcpRequestMeta(params, clientInfo),
        }),
        signal: controller.signal,
      });
    } catch {
      return null;
    }
  };

  // 1 — what is there to subscribe to. A server with no resources can still
  //     honour list-changed signals, so an empty list is not an exit.
  const resources: string[] = [];
  const listed = await post('resources/list', {});
  if (listed !== null && listed.ok) {
    try {
      const body = await listed.json() as { result?: { resources?: unknown } };
      const rows = Array.isArray(body.result?.resources) ? body.result.resources : [];
      for (const row of rows) {
        const uri = (row as { uri?: unknown } | null)?.uri;
        if (typeof uri === 'string' && resources.length < MCP_PUSH_PROBE_MAX_RESOURCES) {
          resources.push(uri);
        }
      }
    } catch {
      // A malformed resources/list is not a push answer; the listen attempt below
      // still decides the capability.
    }
  }

  // 2 — ask for everything we could ever want. The acknowledgement narrows it.
  const filter = {
    toolsListChanged: true,
    resourcesListChanged: true,
    ...(resources.length > 0 ? { resourceSubscriptions: resources } : {}),
  };
  const stream = await post('subscriptions/listen', { notifications: filter });
  if (stream === null) return { resources, reason: 'listen_error' };
  if (stream.status === 404 || stream.status === 405) {
    void stream.body?.cancel();
    return { resources, reason: 'listen_method_unsupported' };
  }
  // ⚠ A caller may hand us a bounded/adapted fetcher whose response is not a
  // full `Response` (the connection probe's `HttpFetcher` is exactly that in
  // some harnesses). No headers or no body means no stream to read, which is a
  // capability answer — never a throw from inside a health probe.
  const shaped = stream as Response & { headers?: Headers };
  if (typeof shaped.headers?.get !== 'function' || stream.body === null) {
    return { resources, reason: 'listen_not_streamed' };
  }
  const contentType = (stream.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('text/event-stream')) {
    // A JSON body here is either a JSON-RPC error (method unknown) or a server
    // that answered the request without opening a feed. Neither pushes.
    return { resources, reason: classifyNonStreamedListen(stream.status, await stream.text()) };
  }

  let acknowledged: McpAcknowledgedNotifications | null = null;
  try {
    await consumeMcpSse(stream, (event) => {
      let frame: { method?: unknown; params?: unknown };
      try {
        frame = JSON.parse(event.data) as typeof frame;
      } catch {
        return false;
      }
      if (frame.method !== 'notifications/subscriptions/acknowledged') return false;
      const params = frame.params as { notifications?: unknown } | null;
      acknowledged = parseAcknowledgedNotifications(params?.notifications ?? {});
      return true;
    });
  } catch {
    return { resources, reason: 'listen_error' };
  }
  if (acknowledged === null) return { resources, reason: 'listen_no_acknowledgement' };
  return { resources, acknowledged };
  }
};

// ────────────────────────────────────────────────────────────────
// Case 1 slice B — the standing listen stream.
// ────────────────────────────────────────────────────────────────

/** A live `subscriptions/listen` stream. */
export interface McpListenStreamHandle {
  /** The filter the SERVER acknowledged — its own declaration of what it will
   *  send, which is the only correct basis for a correlation guard. Present
   *  because `openMcpListenStream` does not resolve until the acknowledgement
   *  lands: an unacknowledged stream is not an open subscription. */
  readonly acknowledged: McpAcknowledgedNotifications;
  /** Settles when the feed ends for ANY reason — server close, transport
   *  error, or `close()`. `reason: 'closed'` iff the end was ours; every other
   *  ending is one the caller may want to re-open after. */
  readonly ended: Promise<{ reason: 'closed' | 'ended' | 'error'; error?: unknown }>;
  close(): void;
}

export type McpListenOpenResult =
  | { ok: true; handle: McpListenStreamHandle }
  | { ok: false; reason: McpPushUnavailableReason };

/** Open one standing `subscriptions/listen` feed.
 *
 *  🔑 THE FILTER IS SENT ONCE AND ANSWERED ONCE. 2026-07-28 has no verb for
 *  widening a live subscription, so the acknowledged set is fixed for the life
 *  of the stream — a caller whose demand changes CLOSES and RE-OPENS. That is
 *  why the handle exposes `acknowledged` rather than the filter we asked for:
 *  the server is permitted to honour a subset, and the difference is exactly
 *  what a correlation guard must be built from.
 *
 *  ⚠ UNBOUNDED IN TIME, BOUNDED PER FRAME. `consumeMcpSse`'s cumulative byte
 *  cap is disabled (`limitTotal: false`) because a feed that runs for a week
 *  legitimately carries more bytes than any single response may — but the
 *  PER-EVENT cap stays, so one oversized frame still fails loudly instead of
 *  growing a buffer without limit.
 *
 *  ⛔ THE OPEN HAS A DEADLINE; THE READ DOES NOT. A server that accepts the
 *  POST and never answers would otherwise hold a slot forever. The timer is
 *  cleared the moment the acknowledgement arrives — after that, silence is the
 *  normal state of a subscription and must never be read as failure. */
export const openMcpListenStream = async (
  fetchImpl: typeof fetch,
  endpoint: string,
  headers: Record<string, string>,
  filter: McpAcknowledgedNotifications,
  clientInfo: McpImplementationInfo,
  openTimeoutMs: number,
  onResourceUpdated: (uri: string) => void,
): Promise<McpListenOpenResult> => {
  const params = { notifications: filter };
  const controller = new AbortController();
  const openTimer = setTimeout(() => { controller.abort(); }, Math.max(0, openTimeoutMs));
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: mergeMcpHttpHeaders(
        headers,
        { 'Content-Type': 'application/json' },
        modernMcpHttpHeaders('subscriptions/listen', params),
      ),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'listen',
        method: 'subscriptions/listen',
        params: withModernMcpRequestMeta(params, clientInfo),
      }),
      signal: controller.signal,
    });
  } catch {
    clearTimeout(openTimer);
    return { ok: false, reason: 'listen_error' };
  }
  if (response.status === 404 || response.status === 405) {
    clearTimeout(openTimer);
    void response.body?.cancel();
    return { ok: false, reason: 'listen_method_unsupported' };
  }
  const shaped = response as Response & { headers?: Headers };
  if (typeof shaped.headers?.get !== 'function' || response.body === null) {
    clearTimeout(openTimer);
    return { ok: false, reason: 'listen_not_streamed' };
  }
  if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream')) {
    // ⚠ Read the body BEFORE disarming — the deadline must cover the body too,
    // or a server that sends headers and then stalls holds this open forever.
    const body = await response.text().catch(() => '');
    clearTimeout(openTimer);
    return { ok: false, reason: classifyNonStreamedListen(response.status, body) };
  }

  // The reader runs for the life of the feed. `acknowledged` resolves off the
  // first frame; everything after it is delivered to the caller.
  let settleAck: (ack: McpAcknowledgedNotifications | null) => void = () => {};
  const ackArrived = new Promise<McpAcknowledgedNotifications | null>((resolve) => {
    settleAck = resolve;
  });
  let closedByUs = false;

  const ended = (async (): Promise<{ reason: 'closed' | 'ended' | 'error'; error?: unknown }> => {
    try {
      await consumeMcpSse(response, (event) => {
        let frame: { method?: unknown; params?: unknown };
        try {
          frame = JSON.parse(event.data) as typeof frame;
        } catch {
          // A frame we cannot parse is not a reason to drop a working feed.
          return false;
        }
        if (frame.method === 'notifications/subscriptions/acknowledged') {
          const p = frame.params as { notifications?: unknown } | null;
          settleAck(parseAcknowledgedNotifications(p?.notifications ?? {}));
          return false;
        }
        if (frame.method === 'notifications/resources/updated') {
          const uri = (frame.params as { uri?: unknown } | null)?.uri;
          if (typeof uri === 'string') onResourceUpdated(uri);
        }
        // Never `true`: only `close()` ends this stream from our side.
        return false;
      }, false);
      settleAck(null);
      return { reason: closedByUs ? 'closed' : 'ended' };
    } catch (error) {
      settleAck(null);
      return closedByUs ? { reason: 'closed' } : { reason: 'error', error };
    }
  })();

  const acknowledged = await ackArrived;
  clearTimeout(openTimer);
  if (acknowledged === null) {
    // The feed ended (or failed) before saying what it would send. Nothing was
    // subscribed, so there is nothing to hand back and nothing to close.
    controller.abort();
    return { ok: false, reason: 'listen_no_acknowledgement' };
  }
  return {
    ok: true,
    handle: {
      acknowledged,
      ended,
      close() {
        closedByUs = true;
        controller.abort();
      },
    },
  };
};

/** How long an open+acknowledge may take before the attempt is abandoned. */
export const MCP_LISTEN_OPEN_TIMEOUT_MS = 15_000;

/** Bind a listen opener to one connection store row's transport + credential.
 *
 *  The three private helpers a dispatch uses to reach an MCP server —
 *  `getTransport`, `readEndpoint`, `injectAuthHeaders` — stay private; this is
 *  the one exported way to get a standing feed, so endpoint resolution and auth
 *  injection cannot drift between the request path and the subscription path.
 *
 *  ⛔ HTTP ONLY, AND IT SAYS SO. `subscriptions/listen` is a POST whose response
 *  stays open, so it exists only on the `sse` (streamable-HTTP) transport. A
 *  `websocket` or `stdio` connection reports `listen_method_unsupported` —
 *  an accurate capability answer rather than a transport error, because from
 *  the caller's side the fact is the same: this connection will not push.
 *
 *  ⚠ THE CREDENTIAL IS RESOLVED PER OPEN, INCLUDING EVERY RE-OPEN — so a caller
 *  whose `decodeAuth` refreshes returns a live token on reconnect. It is NOT
 *  refreshed for a feed already open: a bearer that expires mid-stream ends the
 *  feed, and the re-open ladder is what recovers it. That is the honest
 *  boundary of what a standing stream can do without a renegotiation verb the
 *  2026-07-28 revision does not have. */
export const createMcpListenOpener = (
  deps: Pick<ConnectionMcpHandlerDeps, 'decodeAuth' | 'fetchImpl' | 'fetchForConnection'>,
) => async (input: {
  row: ConnectionRow;
  uris: string[];
  onResourceUpdated: (uri: string) => void;
  openTimeoutMs?: number;
}): Promise<McpListenOpenResult> => {
  let transport: McpTransport;
  try {
    transport = getTransport(input.row);
  } catch {
    return { ok: false, reason: 'listen_method_unsupported' };
  }
  if (transport !== 'sse') return { ok: false, reason: 'listen_method_unsupported' };

  let url: URL;
  let fetchImpl: typeof fetch;
  const headers: Record<string, string> = {};
  try {
    url = new URL(readEndpoint(input.row, transport));
    fetchImpl = resolveMcpConnectionFetch(deps, input.row, deps.fetchImpl ?? globalThis.fetch.bind(globalThis));
    injectAuthHeaders(await deps.decodeAuth(input.row), headers, url);
  } catch {
    // A malformed endpoint or an undecryptable credential is not a push
    // answer we can refine — the connection's own health surfaces the cause.
    return { ok: false, reason: 'listen_error' };
  }

  return openMcpListenStream(
    fetchImpl,
    url.toString(),
    headers,
    { resourceSubscriptions: input.uris },
    MCP_CLIENT_INFO,
    input.openTimeoutMs ?? MCP_LISTEN_OPEN_TIMEOUT_MS,
    input.onResourceUpdated,
  );
};
