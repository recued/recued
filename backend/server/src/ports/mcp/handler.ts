/** D-148 P6 § A.6 — MCP port handler.
 *
 *  The MCP dispatch lives at `mcp-server.ts` (stdio transport). P6
 *  adds an HTTP transport with bearer auth + per-token rate limit
 *  (`mcp.calls_per_minute`; § P6 acceptance line 2153 said 60, and it is
 *  600 by default since 2026-12-25), served at `/mcp` on the
 *  server's own port: the path router hands every `/mcp/*` URL to this
 *  handler. (P6 first gave it a dedicated port, default 8444; that port
 *  and its `mcp_port` setting were removed 2026-10-09.) MCP carries a
 *  structurally different risk class (AI-agent ingress, prompt-injection
 *  surface) so making `/mcp` public is gated behind the explicit
 *  `public_mcp_acknowledged` sub-toggle per § A.7 — until then it stays
 *  LAN-bound.
 *
 *  Per-rpc dispatch shape: each request is a single JSON-RPC 2.0
 *  envelope `{ jsonrpc: '2.0', id, method, params? }`. The handler
 *  forwards the parsed message to the dispatcher, then writes the
 *  response.
 *
 *  Auth: `Authorization: Bearer <mcp_token>`. The mcp_token is
 *  per-pair (D-137 substrate). The verifier is injected so tests
 *  substitute a fixture store. */

import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LifecycleState } from '@recued/contracts';
import { extractBearerToken } from '../common/bearer.js';
import { writeJson } from '../common/respond.js';
import { createRateLimiter, rateLimitPolicy, type RateLimiter } from '../common/rate-limit.js';
import { requestIsFromThisComputer } from '../../network/request-origin.js';
import {
  MCP_ACCEPTED_LEGACY_PROTOCOL_VERSIONS,
  MCP_HEADER_MISMATCH,
  MCP_MISSING_REQUIRED_CLIENT_CAPABILITY,
  MCP_MODERN_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  MCP_UNSUPPORTED_PROTOCOL_VERSION,
  decodeMcpHttpHeaderValue,
  hasModernMcpClientCapabilities,
  mcpNameHeaderSource,
  modernMcpHttpHeaders,
  readMcpRequestProtocolVersion,
  type McpAcknowledgedNotifications,
} from '@recued/ingredients/mcp-protocol.js';

export const MCP_RATE_LIMIT_WINDOW_MS = 60 * 1000;

/** Pre-auth per-source-IP throttle. Sits BEFORE the bearer verifier so a
 *  flood of token-unknown requests can't force unbounded Argon2id hashing
 *  (the cli/client-token `verify` runs a full Argon2id on EVERY attempt,
 *  by design, for constant-time — CPU+RAM-bound at ~32 MiB/call).
 *
 *  Burst is capped SEPARATELY from the steady rate: a token bucket starts
 *  FULL, so a single fresh-IP bucket sized for "120/min" would let 120
 *  Argon2id calls fire in one instantaneous spike — exactly the spike this
 *  guards against. So the bucket is sized `MCP_PER_IP_BURST` (20) over a
 *  10 s window → 2/s steady (≈120/min) with the instantaneous burst capped
 *  at 20.
 *  Keyed on the raw source IP (not a secret) with a bounded Map so an
 *  IPv6-rotating flood can't grow memory without limit.
 *  ⚠ Not asked when the key is cheap to check (`cheap_to_verify`),
 *  wherever the call comes from: there is nothing to amplify. */
export const MCP_PER_IP_BURST = 20;
export const MCP_PER_IP_REFILL_WINDOW_MS = 10 * 1000;
export const MCP_PER_IP_LIMITER_MAX_KEYS = 100_000;

/** Argon2id verification is intentionally memory-hard (~32 MiB per canonical
 *  client-token attempt). The per-IP rate limiter bounds frequency but rotating
 *  sources can still arrive simultaneously, so bound the expensive operation
 *  independently of request rate. */
export const MCP_MAX_CONCURRENT_VERIFICATIONS = 8;

/** A rate limit cannot bound retained work when a tool call stalls across
 *  several refill windows. These caps bound authenticated body readers and
 *  dispatches globally, while keeping one bearer from occupying the whole
 *  port. */
export const MCP_MAX_IN_FLIGHT_GLOBAL = 64;
export const MCP_MAX_IN_FLIGHT_PER_TOKEN = 16;
export const MCP_MAX_LEGACY_SSE_SESSIONS = 64;
export const MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN = 4;
/** A `GET /mcp` is answered with a legacy SSE session, but not every caller
 *  is a legacy client: a Streamable HTTP client opens the same `GET` as its
 *  optional server stream and ignores the endpoint it is given. A legacy
 *  client POSTs `initialize` to its endpoint the moment it reads it, so a
 *  session that has carried no request this long is IDLE: it stops holding
 *  one of its key's `MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN` slots, where four
 *  modern clients on one key used to lock that key's legacy clients out. The
 *  stream itself is kept: a legacy client whose stream dropped reconnects
 *  with the same `GET` and may stay quiet for a while. */
export const MCP_LEGACY_SSE_IDLE_AFTER_MS = 30_000;
/** Idle sessions one key may hold. Past it, the key's oldest idle session is
 *  closed to make room (its client reconnects), so idle streams never refuse
 *  a client and one key cannot fill `MCP_MAX_LEGACY_SSE_SESSIONS` with them. */
export const MCP_MAX_IDLE_LEGACY_SSE_SESSIONS_PER_TOKEN = 16;
/** `subscriptions/listen` feeds. Counted SEPARATELY from the legacy SSE
 *  sessions above: they are different resources on different eras, and sharing
 *  a budget would let a deprecated-transport client starve the modern one. */
export const MCP_MAX_LISTEN_STREAMS = 64;
/** Was 4 until 2026-10-27. Claude Code holds one feed per session, and an owner
 *  running several sessions on one key left the fifth onward without notices
 *  (each still worked). The catalog check is shared per key, so more feeds on
 *  one key cost sockets, not catalog reads. */
export const MCP_MAX_LISTEN_STREAMS_PER_TOKEN = 16;
/** How often an open server stream (a listen feed or a legacy SSE session) gets
 *  an SSE comment, so a proxy with an idle timeout does not cut it. A comment
 *  and never an empty `data:` event: Gemini CLI parses every event as JSON and
 *  marks the server disconnected when one fails. */
export const MCP_SSE_KEEPALIVE_MS = 25_000;
/** Queued-but-unflushed bytes a server stream may accumulate before the server
 *  gives up on it.
 *
 *  ⛔ THE STREAM-COUNT CAPS DO NOT BOUND MEMORY. A client that stays CONNECTED
 *  but stops reading makes every `res.write()` queue instead of flush, so a
 *  bearer whose catalog keeps moving grows the response buffer without limit
 *  while sitting comfortably inside its per-key allowance. Notifications
 *  are tiny, so crossing this at all means the peer is not draining — and since
 *  every frame we send is a "your catalog moved, re-list" hint, ending the
 *  response is the correct recovery: the client reconnects and re-lists, which
 *  is what the notification was asking for anyway. */
export const MCP_LISTEN_STREAM_MAX_BUFFERED_BYTES = 256 * 1024;

/** Resolve the client IP for the pre-auth throttle. `X-Forwarded-For` is
 *  trusted ONLY when the operator opts in (`trust_forwarded_for`) — behind
 *  a trusted reverse proxy / Pro tunnel — because a direct listener lets any
 *  caller forge the header and sidestep the per-IP bucket. Default (no
 *  trust) keys on the real socket peer; behind an untrusted-by-config proxy
 *  the per-IP throttle degrades to a shared bucket (still fail-safe — it
 *  throttles, never grants extra). */
const clientIp = (req: IncomingMessage, trustForwardedFor: boolean): string => {
  if (trustForwardedFor) {
    const fwd = req.headers['x-forwarded-for'];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
};

/** Hash a bearer for use as a rate-limit Map key, so the plaintext bearer
 *  is never retained in the limiter's in-memory bucket map (hygiene — a
 *  heap dump shouldn't surface every token that ever authenticated). The
 *  16-hex sha256 prefix is collision-resistant for keying. */
const limiterTokenKey = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 16);

/** Per-token verifier. Returns true iff the token is a currently-
 *  valid MCP token for this server. */
export type McpBearerVerifier = (token: string) => boolean | Promise<boolean>;

/** Resolve the authenticated token's authored concurrent-call ceiling. The
 *  D-137 inbound-token store carries a 3 / 5 / 10 tier; canonical owner CLI
 *  tokens have no authored tier and return `undefined`, retaining the port's
 *  conservative fixed ceiling. This seam runs only after bearer verification. */
export type McpConcurrencyLimitResolver = (
  token: string,
) => number | undefined;

/** Dispatch a JSON-RPC envelope. The handler hands the validated bearer
 *  token to the closure so the dispatcher can derive a per-request
 *  `mcp_token_id` (D-137 channel-isolation invariant). Token is optional
 *  in the type so legacy fixtures that ignore it still type-check; the
 *  HTTP transport's gate guarantees a non-empty token at runtime. */
export type McpDispatch = (envelope: unknown, token?: string,
  sendProgress?: import('../../mcp-tool-progress.js').McpProgressSink) => Promise<unknown | null>;

/** D-148 § A.6 line 820 — `GET /mcp/catalog` returns the topic +
 *  tool list visible to the calling token. The dispatcher resolves
 *  the per-token visibility set; the handler is a pure carrier. */
export type McpCatalogDispatch = (token: string) => Promise<unknown>;

/** The serving half of the door's pushes, injected so the door stays a
 *  transport: it owns the socket, the caps and the SSE framing; the port owns
 *  what may be acknowledged and when to push. */
export interface McpSubscriptionsPort {
  /** A 2026-07-28 `subscriptions/listen` feed. */
  open(input: {
    token: string;
    filter: unknown;
    subscription_id: string | number | null;
    send: (frame: { jsonrpc: '2.0'; method: string; params: Record<string, unknown> }) => void;
  }): Promise<{
    /** The subset actually honoured. The door does not read it — it has
     *  already been sent to the client as the first frame — but it is the
     *  session's defining property, and a port type that hides it forces
     *  every other caller to cast back to the concrete implementation. */
    readonly acknowledged: McpAcknowledgedNotifications;
    close(): void;
  }>;
  /** The tool-list notices for a 2025-era client's `GET /mcp` stream, and
   *  (D-411 slice 3) Recued's own action-status and recipe-callback notices,
   *  which carry `params`.
   *
   *  D-411 — resumability: a frame may carry an SSE event id, the stream's
   *  opening carries `cursor`, and a client that reconnects names the last id
   *  it heard (`Last-Event-ID`) so the port can tell it what it missed. */
  openLegacy(input: {
    token: string;
    send: (frame: { jsonrpc: '2.0'; method: string; params?: Record<string, unknown> }, eventId?: string) => void;
    lastEventId?: string;
  }): { close(): void; readonly cursor?: string };
}

export interface McpPortHandlerOptions {
  verifier: McpBearerVerifier;
  /** Per-token rate limiter (`mcp.calls_per_minute`). */
  limiter: RateLimiter;
  /** The same for calls that do not come from this computer itself (`mcp.remote_calls_per_minute`), counted apart. Absent:
   *  `limiter`. */
  remote_limiter?: RateLimiter;
  /** Whether checking this key costs next to nothing, whoever sends it: no Argon2id, also when nobody has the key.
   *  Absent: none does. */
  cheap_to_verify?: (token: string) => boolean;
  /** Forward to the MCP dispatcher. Returns the JSON-RPC response
   *  (or null for notifications). */
  dispatch: McpDispatch;
  /** Optional `GET /mcp/catalog` handler. When wired, the route
   *  goes through the same bearer + rate-limit gate as POST. When
   *  unwired, GET /mcp/catalog returns 404 (vendor-agnostic
   *  closed-list response). */
  catalog?: McpCatalogDispatch;
  /** The door's pushes. When wired, a 2026-07-28 `subscriptions/listen` POST
   *  gets a standing SSE response instead of a JSON one, and a `GET /mcp`
   *  session carries tool-list notices to its 2025-era client. When UNWIRED
   *  `subscriptions/listen` falls through to the dispatcher, which answers
   *  `-32601` → mapped to 404 for a modern client, the honest "this server does
   *  not push", and a GET session carries its endpoint and replies only. */
  subscriptions?: McpSubscriptionsPort;
  /** `MCP_SSE_KEEPALIVE_MS` override; tests shorten it. */
  sse_keepalive_ms?: number;
  /** Body cap. Defaults to {@link MCP_MAX_BODY_BYTES}, which is sized for a Kitchen
   *  import of a source at its limit; most envelopes are tiny. */
  max_body_bytes?: number;
  /** Pre-auth per-source-IP throttle. Consulted BEFORE the bearer
   *  verifier so a token-unknown flood can't drive unbounded Argon2id
   *  work. Defaults to an internal bounded limiter (`MCP_PER_IP_BURST`
   *  per `MCP_PER_IP_REFILL_WINDOW_MS`, over `MCP_PER_IP_LIMITER_MAX_KEYS`
   *  keys); tests inject one with a controlled clock. */
  per_ip_limiter?: RateLimiter;
  /** Trust `X-Forwarded-For` for the per-IP key. Default `false`
   *  (key on the socket peer). Operators behind a trusted reverse
   *  proxy / Pro tunnel flip this on at boot so per-IP attribution
   *  survives the hop. */
  trust_forwarded_for?: boolean;
  /** Concurrency overrides for tests / constrained embeddings. Invalid values
   *  fall back to the exported defaults. */
  max_concurrent_verifications?: number;
  max_in_flight_global?: number;
  max_in_flight_per_token?: number;
  /** Late-bound authored limit for this verified bearer. The configured
   *  `max_in_flight_per_token` remains a hard upper bound. */
  resolve_concurrency_limit?: McpConcurrencyLimitResolver;
  /** Explicit browser origins allowed to reach the MCP door. When omitted,
   * an Origin header must name the request Host; non-browser clients normally
   * omit Origin and remain unaffected. */
  allowed_origins?: readonly string[];
  /** The server's lifecycle. Until it is `running`, every MCP request but
   *  `/health` is answered 503, as the web app's RPC answers `not_ready`. */
  lifecycle_state?: () => LifecycleState;
  /** Clock for `MCP_LEGACY_SSE_IDLE_AFTER_MS`. Defaults to `Date.now`; tests
   *  inject one. */
  now?: () => number;
}

/** D-332 — the HTTP door's request cap: 1.25 MiB. It was 256 KiB, which refused a Kitchen
 *  import of 118 of the 1,074 shipped packs (the largest request 589 KB) while Kitchen
 *  accepts sources of `KITCHEN_DRAFT_SOURCE_MAX_BYTES` (1,000,000). JSON escaping added at
 *  most 15.7 % over those packs, so a source at the limit is ~1.16 MB plus its envelope.
 *  ⚠ The body is read only after the bearer is verified and the call admitted (at most
 *  `MCP_MAX_IN_FLIGHT_PER_TOKEN` per key, `MCP_MAX_IN_FLIGHT_GLOBAL` in all), so the most an
 *  authenticated caller can make the server buffer is 64 × 1.25 MiB = 80 MiB (was 16 MiB). */
export const MCP_MAX_BODY_BYTES = 1_310_720;

const readBody = async (req: IncomingMessage, cap: number): Promise<Buffer | null> => {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let overLimit = false;
    let settled = false;
    const done = (b: Buffer | null): void => {
      if (settled) return;
      settled = true;
      resolve(b);
    };
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > cap) {
        overLimit = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => done(overLimit ? null : Buffer.concat(chunks)));
    req.on('error', () => done(null));
    req.on('close', () => done(null));
  });
};

export const createMcpPortHandler = (
  options: McpPortHandlerOptions,
): ((req: IncomingMessage, res: ServerResponse) => Promise<void>) => {
  const { verifier, limiter, dispatch, catalog, subscriptions } = options;
  const remoteLimiter = options.remote_limiter ?? limiter;
  const cap = options.max_body_bytes ?? MCP_MAX_BODY_BYTES;
  const trustForwardedFor = options.trust_forwarded_for ?? false;
  // Pre-auth per-IP throttle (default: bounded internal limiter). Bounds
  // the Argon2id amplification surface before the verifier ever runs.
  const perIpLimiter = options.per_ip_limiter ?? createRateLimiter({
    capacity: MCP_PER_IP_BURST,
    refill_window_ms: MCP_PER_IP_REFILL_WINDOW_MS,
    max_keys: MCP_PER_IP_LIMITER_MAX_KEYS,
  });
  const positiveInteger = (value: number | undefined, fallback: number): number => {
    if (value === undefined || !Number.isFinite(value)) return fallback;
    const integer = Math.floor(value);
    return integer >= 1 ? integer : fallback;
  };
  const maxConcurrentVerifications = positiveInteger(
    options.max_concurrent_verifications,
    MCP_MAX_CONCURRENT_VERIFICATIONS,
  );
  const maxInFlightGlobal = positiveInteger(
    options.max_in_flight_global,
    MCP_MAX_IN_FLIGHT_GLOBAL,
  );
  const maxInFlightPerToken = Math.min(
    maxInFlightGlobal,
    positiveInteger(options.max_in_flight_per_token, MCP_MAX_IN_FLIGHT_PER_TOKEN),
  );
  let activeVerifications = 0;
  let activeDispatches = 0;
  const activeDispatchesByToken = new Map<string, number>();
  const allowedOrigins = options.allowed_origins === undefined
    ? undefined
    : new Set(options.allowed_origins.map((origin) => new URL(origin).origin));
  const now = options.now ?? Date.now;
  const legacySseSessions = new Map<string, {
    tokenKey: string;
    response: ServerResponse;
    opened_at: number;
    /** A request has arrived on this session's endpoint. */
    carried: boolean;
  }>();
  /** Open `subscriptions/listen` feeds, for the caps. */
  const listenStreams = new Set<{ tokenKey: string; response: ServerResponse }>();
  const keepaliveMs = positiveInteger(options.sse_keepalive_ms, MCP_SSE_KEEPALIVE_MS);

  /** Write one block to an open server stream. A peer that is not draining
   *  gets ended rather than buffered (`MCP_LISTEN_STREAM_MAX_BUFFERED_BYTES`). */
  const writeToStream = (res: ServerResponse, block: string): void => {
    if (res.writableEnded || res.destroyed) return;
    if (res.writableLength > MCP_LISTEN_STREAM_MAX_BUFFERED_BYTES) {
      res.destroy();
      return;
    }
    res.write(block);
  };

  /** Keep an open server stream from looking idle to a proxy until it closes. */
  /** An SSE `id:` line, or nothing: only an id with no line break or NUL in it. */
  const sseId = (eventId: string | undefined): string =>
    (eventId !== undefined && eventId.length > 0 && !/[\r\n\0]/.test(eventId) ? `id: ${eventId}\n` : '');
  const headerValue = (value: string | string[] | undefined): string | undefined =>
    (Array.isArray(value) ? value[0] : value);

  const keepStreamAlive = (res: ServerResponse): void => {
    const timer = setInterval(() => { writeToStream(res, ': keep-alive\n\n'); }, keepaliveMs);
    timer.unref?.();
    res.once('close', () => { clearInterval(timer); });
  };

  const originAllowed = (req: IncomingMessage): boolean => {
    const rawOrigin = req.headers.origin;
    if (rawOrigin === undefined) return true;
    if (Array.isArray(rawOrigin)) return false;
    let origin: URL;
    try {
      origin = new URL(rawOrigin);
    } catch {
      return false;
    }
    if (origin.protocol !== 'http:' && origin.protocol !== 'https:') return false;
    if (allowedOrigins !== undefined) return allowedOrigins.has(origin.origin);
    const rawHost = req.headers.host;
    const host = Array.isArray(rawHost) ? rawHost[0] : rawHost;
    return typeof host === 'string' && origin.host.toLowerCase() === host.toLowerCase();
  };

  const writeOverloaded = (res: ServerResponse, message: string): void => {
    writeJson(
      res,
      503,
      { error: { code: 'mcp_overloaded', message } },
      { 'retry-after': '1' },
    );
  };

  /** Reserve one authenticated request slot. The returned release is
   *  idempotent so a future branch cannot underflow the counters. */
  const admitDispatch = (token: string, res: ServerResponse): (() => void) | null => {
    const tokenKey = limiterTokenKey(token);
    const tokenActive = activeDispatchesByToken.get(tokenKey) ?? 0;
    let tokenLimit = maxInFlightPerToken;
    try {
      const authoredLimit = options.resolve_concurrency_limit?.(token);
      if (authoredLimit !== undefined) {
        tokenLimit = Math.min(
          tokenLimit,
          positiveInteger(authoredLimit, 1),
        );
      }
    } catch {
      // A limit resolver reads security-relevant token state. A failed read
      // must not silently widen the caller back to the transport default.
      writeOverloaded(res, 'MCP concurrency policy is temporarily unavailable.');
      return null;
    }
    if (activeDispatches >= maxInFlightGlobal || tokenActive >= tokenLimit) {
      writeOverloaded(res, 'Too many MCP calls are already running; retry shortly.');
      return null;
    }
    activeDispatches += 1;
    activeDispatchesByToken.set(tokenKey, tokenActive + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeDispatches -= 1;
      const remaining = (activeDispatchesByToken.get(tokenKey) ?? 1) - 1;
      if (remaining > 0) activeDispatchesByToken.set(tokenKey, remaining);
      else activeDispatchesByToken.delete(tokenKey);
    };
  };

  // Codex P2 #5 fold — bearer + rate-limit gate that both POST and
  // the catalog GET share. Returns the validated token, or null
  // when the response has already been written.
  const gate = async (req: IncomingMessage, res: ServerResponse): Promise<string | null> => {
    const token = extractBearerToken(req);
    const perToken = requestIsFromThisComputer(req) ? limiter : remoteLimiter;
    // Pre-auth per-IP throttle FIRST — before verifying the bearer, so a
    // token-unknown flood can't force unbounded Argon2id hashing (the cli
    // verifier hashes every attempt by design). 429 with a generic message
    // so it doesn't fingerprint the bearer state.
    const throttled = token === null || options.cheap_to_verify?.(token) !== true;
    // The caller hears its limits with every answer, so a program that paces
    // itself never meets them.
    const policy = rateLimitPolicy([...(throttled ? [['address', perIpLimiter]] as const : []), ['key', perToken]]);
    if (policy !== null) res.setHeader('ratelimit-policy', policy);
    if (throttled) {
      const ipDecision = perIpLimiter.consume(`ip:${clientIp(req, trustForwardedFor)}`);
      if (!ipDecision.allowed) {
        writeJson(
          res,
          429,
          {
            error: { code: 'rate_limited', message: 'MCP port rate limit exceeded' },
            retry_after_ms: ipDecision.retry_after_ms,
          },
          { 'retry-after': String(Math.ceil(ipDecision.retry_after_ms / 1000)) },
        );
        return null;
      }
    }
    if (!token) {
      writeJson(res, 401, {
        error: { code: 'unauthorized', message: 'bearer token required on MCP port' },
      });
      return null;
    }
    if (activeVerifications >= maxConcurrentVerifications) {
      writeOverloaded(res, 'MCP authentication is busy; retry shortly.');
      return null;
    }
    activeVerifications += 1;
    let verified = false;
    try {
      verified = await verifier(token);
    } finally {
      activeVerifications -= 1;
    }
    if (!verified) {
      writeJson(res, 401, {
        error: { code: 'unauthorized', message: 'invalid token' },
      });
      return null;
    }
    const decision = perToken.consume(`mcp:${limiterTokenKey(token)}`);
    if (!decision.allowed) {
      writeJson(
        res,
        429,
        {
          error: { code: 'rate_limited', message: 'MCP port rate limit exceeded' },
          retry_after_ms: decision.retry_after_ms,
        },
        { 'retry-after': String(Math.ceil(decision.retry_after_ms / 1000)) },
      );
      return null;
    }
    return token;
  };

  return async (req, res) => {
    const url = req.url ?? '/';
    const [pathname] = url.split('?');

    if (pathname === '/health' && req.method === 'GET') {
      writeJson(res, 200, { status: 'ok' });
      return;
    }

    // MCP 2026-07-28 requires this check on every incoming connection and
    // requires it to happen before credentials or dispatch are consulted.
    if (!originAllowed(req)) {
      writeJson(res, 403, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32000, message: 'Invalid Origin for MCP endpoint.' },
      });
      return;
    }

    // What the rest of the boot wires (the source write executor, read-through
    // reads, schedulers) is not there until the server is `running`: a call
    // would get a refused or reduced answer. An AI app reconnecting right after
    // a restart is told to retry instead.
    const state = options.lifecycle_state?.();
    if (state !== undefined && state !== 'running') {
      writeJson(res, 503, { error: state === 'booting'
        ? { code: 'not_ready', message: 'The server is starting; retry shortly.' }
        : { code: 'draining', message: 'The server is stopping.' } }, { 'retry-after': '1' });
      return;
    }

    // D-148 § A.6 line 820 — token-scoped catalog route. Same
    // bearer + rate-limit gate as POST so the per-token quota
    // applies uniformly across rpc + catalog discovery.
    if (pathname === '/mcp/catalog' && req.method === 'GET') {
      if (!catalog) {
        writeJson(res, 404, { error: { code: 'not_found' } });
        return;
      }
      const token = await gate(req, res);
      if (token === null) return;
      const release = admitDispatch(token, res);
      if (!release) return;
      try {
        const result = await catalog(token);
        writeJson(res, 200, result);
      } finally {
        release();
      }
      return;
    }

    // Codex P2 #1 fold — closed-list path discriminator. The path
    // router fans every `/mcp/*` URL into this role (per `network.ts`
    // `matchesPathRole`), so unknown subpaths like `/mcp/typo` would
    // otherwise reach the POST branch and authenticate / rate-limit
    // before 404-ing. Reject anything outside the closed list BEFORE
    // auth so probes can't fingerprint the role and the role handler
    // honours its sub-path 404 contract.
    if (pathname !== '/mcp') {
      writeJson(res, 404, { error: { code: 'not_found' } });
      return;
    }

    if (req.method === 'GET') {
      const token = await gate(req, res);
      if (token === null) return;
      const tokenKey = limiterTokenKey(token);
      const openedAt = now();
      let tokenSessions = 0;
      // Oldest first: a Map iterates in insertion order.
      const idleTokenSessions: string[] = [];
      for (const [id, session] of legacySseSessions) {
        if (session.tokenKey !== tokenKey) continue;
        if (!session.carried && openedAt - session.opened_at >= MCP_LEGACY_SSE_IDLE_AFTER_MS) {
          idleTokenSessions.push(id);
        } else {
          tokenSessions += 1;
        }
      }
      if (tokenSessions >= MCP_MAX_LEGACY_SSE_SESSIONS_PER_TOKEN) {
        writeOverloaded(res, 'Too many legacy MCP SSE sessions are already open.');
        return;
      }
      if (idleTokenSessions.length >= MCP_MAX_IDLE_LEGACY_SSE_SESSIONS_PER_TOKEN) {
        const oldest = idleTokenSessions[0]!;
        const idle = legacySseSessions.get(oldest)!;
        legacySseSessions.delete(oldest);
        idle.response.end();
      }
      if (legacySseSessions.size >= MCP_MAX_LEGACY_SSE_SESSIONS) {
        writeOverloaded(res, 'Too many legacy MCP SSE sessions are already open.');
        return;
      }
      const sessionId = randomUUID();
      legacySseSessions.set(sessionId, {
        tokenKey,
        response: res,
        opened_at: openedAt,
        carried: false,
      });
      res.statusCode = 200;
      res.setHeader('content-type', 'text/event-stream');
      res.setHeader('cache-control', 'no-cache, no-transform');
      res.setHeader('connection', 'keep-alive');
      res.setHeader('x-accel-buffering', 'no');
      res.flushHeaders?.();
      // The only channel a 2025-era server has: tool-list notices go on this
      // stream, whichever kind of client opened it. Both kinds read a
      // `message` event (and skip the `endpoint` one when they do not use it).
      // ⚠ The `endpoint` event goes first, so a frame sent while the port opens
      // waits for it.
      const lastEventId = headerValue(req.headers['last-event-id']);
      let opened = false;
      const early: string[] = [];
      const notices = subscriptions?.openLegacy({
        token,
        ...(lastEventId !== undefined && lastEventId.length > 0 && lastEventId.length <= 200 ? { lastEventId } : {}),
        send: (frame, eventId) => {
          const event = `${sseId(eventId)}event: message\ndata: ${JSON.stringify(frame)}\n\n`;
          if (opened) writeToStream(res, event);
          else early.push(event);
        },
      });
      res.write(`${sseId(notices?.cursor)}event: endpoint\ndata: /mcp?sessionId=${encodeURIComponent(sessionId)}\n\n`);
      opened = true;
      for (const event of early.splice(0)) writeToStream(res, event);
      keepStreamAlive(res);
      const forget = (): void => {
        if (legacySseSessions.get(sessionId)?.response === res) {
          legacySseSessions.delete(sessionId);
        }
        notices?.close();
      };
      res.once('close', forget);
      return;
    }

    if (req.method !== 'POST') {
      writeJson(res, 405, {
        error: { code: 'method_not_allowed', message: 'MCP port accepts POST only' },
      });
      return;
    }

    const token = await gate(req, res);
    if (token === null) return;
    const sessionId = new URL(url, 'http://mcp.invalid').searchParams.get('sessionId');
    const legacySession = sessionId === null ? undefined : legacySseSessions.get(sessionId);
    if (
      sessionId !== null
      && (
        legacySession === undefined
        || legacySession.tokenKey !== limiterTokenKey(token)
        || legacySession.response.writableEnded
        || legacySession.response.destroyed
      )
    ) {
      writeJson(res, 404, { error: { code: 'not_found' } });
      return;
    }
    if (legacySession !== undefined) legacySession.carried = true;
    const release = admitDispatch(token, res);
    if (!release) return;
    try {
      const body = await readBody(req, cap);
      if (!body) {
        writeJson(res, 413, { error: { code: 'payload_too_large' } });
        return;
      }
      let envelope: unknown;
      try {
        envelope = JSON.parse(body.toString('utf-8'));
      } catch {
        writeJson(res, 400, { error: { code: 'invalid_json' } });
        return;
      }

      // MCP 2026-07-28 requires the HTTP protocol header to match the
      // per-request `_meta` declaration. Validate this at the transport
      // boundary so spec-defined header failures carry HTTP 400 instead of a
      // successful HTTP status containing only a JSON-RPC error.
      const bodyProtocolVersion = envelope !== null
        && typeof envelope === 'object'
        && !Array.isArray(envelope)
        ? readMcpRequestProtocolVersion(
            (envelope as { params?: unknown }).params,
          )
        : undefined;
      const rawProtocolHeader = req.headers['mcp-protocol-version'];
      const headerProtocolVersion = Array.isArray(rawProtocolHeader)
        ? rawProtocolHeader[0]
        : rawProtocolHeader;
      // A legacy-era client sends this header too. Since 2025-06-18 it names
      // the revision `initialize` settled on, on every later request, and the
      // official SDKs send it whichever revision that was. Ours always settles
      // on 2024-11-05, so that header over a body with no `_meta` declaration
      // is a legacy request, not a modern one missing its `_meta`. Reading it
      // as modern refused every SDK-built client right after its handshake
      // (Cline 3.0.73, 2026-10-24), on both HTTP transports.
      // Any legacy-era revision reads as legacy here, not only the one we
      // settle on: a client naming its own (off-spec, but a client that did
      // would otherwise be refused in words about `_meta` it cannot act on)
      // gets the same answers, because the methods this door serves kept one
      // wire shape through 2025-11-25. The modern revision without `_meta`,
      // and dates we do not know, are still refused below.
      const legacyRequest = bodyProtocolVersion === undefined
        && (
          headerProtocolVersion === undefined
          || (MCP_ACCEPTED_LEGACY_PROTOCOL_VERSIONS as readonly string[])
            .includes(headerProtocolVersion)
        );
      if (!legacyRequest) {
        const responseId = envelope !== null
          && typeof envelope === 'object'
          && !Array.isArray(envelope)
          && ('id' in envelope)
          ? ((envelope as { id?: unknown }).id ?? null)
          : null;
        if (
          typeof bodyProtocolVersion !== 'string'
          || headerProtocolVersion !== bodyProtocolVersion
        ) {
          writeJson(res, 400, {
            jsonrpc: '2.0',
            id: responseId,
            error: {
              code: MCP_HEADER_MISMATCH,
              message: 'MCP-Protocol-Version header must match params._meta protocolVersion.',
            },
          });
          return;
        }
        if (bodyProtocolVersion !== MCP_MODERN_PROTOCOL_VERSION) {
          writeJson(res, 400, {
            jsonrpc: '2.0',
            id: responseId,
            error: {
              code: MCP_UNSUPPORTED_PROTOCOL_VERSION,
              message: `Unsupported MCP protocol version: ${bodyProtocolVersion}`,
              data: {
                supported: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
                requested: bodyProtocolVersion,
              },
            },
          });
          return;
        }
        const request = envelope as { method?: unknown; params?: unknown };
        const requestMethod = typeof request.method === 'string' ? request.method : '';
        const expectedHeaders = modernMcpHttpHeaders(requestMethod, request.params);
        const rawMethodHeader = req.headers['mcp-method'];
        const rawNameHeader = req.headers['mcp-name'];
        const methodHeader = typeof rawMethodHeader === 'string' ? rawMethodHeader : undefined;
        const nameHeader = typeof rawNameHeader === 'string' ? rawNameHeader : undefined;
        // Compare the DECODED header against the raw body value. Whether to
        // base64 a header is the client's call — only some values force it —
        // so matching our own re-encoded form would reject a conforming client
        // that encodes more eagerly than Recued does.
        const expectedName = mcpNameHeaderSource(requestMethod, request.params);
        const presentedName = nameHeader === undefined
          ? undefined
          : decodeMcpHttpHeaderValue(nameHeader);
        if (
          methodHeader !== expectedHeaders['Mcp-Method']
          || presentedName !== expectedName
        ) {
          writeJson(res, 400, {
            jsonrpc: '2.0',
            id: responseId,
            error: {
              code: MCP_HEADER_MISMATCH,
              message: 'MCP method/name headers must match the JSON-RPC request body.',
            },
          });
          return;
        }
        // `clientCapabilities` is a REQUIRED per-request field; a request
        // missing it is malformed. The dispatcher checks this too (it serves
        // stdio, which has no status line), but only this door can attach the
        // 400 the HTTP binding requires — and -32602 is too overloaded to map
        // by code alone after the fact.
        if (!hasModernMcpClientCapabilities(request.params)) {
          writeJson(res, 400, {
            jsonrpc: '2.0',
            id: responseId,
            error: {
              code: -32602,
              message: 'Modern MCP requests require clientCapabilities in params._meta.',
            },
          });
          return;
        }
      }

      // ── `subscriptions/listen` — the one POST whose response stays open ──
      //
      // Placed AFTER every protocol validation above and BEFORE the dispatch:
      // a listen request must satisfy the same era, header and `_meta` rules as
      // any other modern request, and only then take a different response path.
      // A legacy-era request skipped those rules, so it never takes this path:
      // it falls through to the dispatcher, which answers it as the unknown
      // method `subscriptions/listen` is in that era. (Until 2026-10-24 one
      // with no header and no `_meta` opened a stream here.)
      //
      // ⚠ THE IN-FLIGHT SLOT IS RELEASED WHEN THIS HANDLER RETURNS, NOT WHEN
      // THE STREAM CLOSES — the `finally` below runs on the `return` here while
      // the response lives on. Holding it for the life of the feed would let
      // four streams eat a quarter of `MCP_MAX_IN_FLIGHT_PER_TOKEN` forever.
      // The streams have their OWN cap for that reason.
      const envelopeMethod = envelope !== null
        && typeof envelope === 'object'
        && !Array.isArray(envelope)
        ? (envelope as { method?: unknown }).method
        : undefined;
      if (
        subscriptions !== undefined
        && !legacyRequest
        && envelopeMethod === 'subscriptions/listen'
      ) {
        const tokenKey = limiterTokenKey(token);
        let tokenStreams = 0;
        for (const open of listenStreams) {
          if (open.tokenKey === tokenKey) tokenStreams += 1;
        }
        if (
          listenStreams.size >= MCP_MAX_LISTEN_STREAMS
          || tokenStreams >= MCP_MAX_LISTEN_STREAMS_PER_TOKEN
        ) {
          writeOverloaded(res, 'Too many MCP subscription streams are already open.');
          return;
        }
        const params = envelope !== null
          && typeof envelope === 'object'
          && !Array.isArray(envelope)
          ? (envelope as { params?: unknown }).params
          : undefined;
        const rawId = envelope !== null
          && typeof envelope === 'object'
          && !Array.isArray(envelope)
          ? (envelope as { id?: unknown }).id
          : undefined;
        const subscriptionId = typeof rawId === 'string' || typeof rawId === 'number'
          ? rawId
          : null;
        const entry = { tokenKey, response: res };
        listenStreams.add(entry);
        res.statusCode = 200;
        res.setHeader('content-type', 'text/event-stream');
        res.setHeader('cache-control', 'no-cache, no-transform');
        res.setHeader('connection', 'keep-alive');
        res.setHeader('x-accel-buffering', 'no');
        res.flushHeaders?.();
        const send = (frame: {
          jsonrpc: '2.0';
          method: string;
          params: Record<string, unknown>;
        }): void => {
          writeToStream(res, `data: ${JSON.stringify(frame)}\n\n`);
        };
        keepStreamAlive(res);
        let session: { close(): void } | undefined;
        // ⛔ REGISTERED BEFORE THE AWAIT. A client that disconnects while
        // `open()` is still resolving would otherwise leave a watcher with no
        // reader — the close handler fires, finds no session, and the session
        // arrives afterwards unreferenced. The `closed` flag closes whichever
        // order they happen in.
        let closed = false;
        const forget = (): void => {
          if (closed) return;
          closed = true;
          listenStreams.delete(entry);
          session?.close();
        };
        res.once('close', forget);
        try {
          session = await subscriptions.open({
            token,
            filter: params !== null && typeof params === 'object' && !Array.isArray(params)
              ? (params as { notifications?: unknown }).notifications
              : undefined,
            subscription_id: subscriptionId,
            send,
          });
          if (closed) session.close();
        } catch {
          forget();
          if (!res.writableEnded) res.end();
        }
        return;
      }

      // Open a request-scoped SSE response lazily, only when a client accepts
      // it and the dispatcher reports real progress. Ordinary calls stay JSON.
      let progressStream = false;
      let progressClosed = false;
      const acceptsProgress = legacySession !== undefined
        || String(req.headers.accept ?? '').split(',').some(value => {
          const [mediaType, ...parameters] = value.trim().split(';');
          return mediaType === 'text/event-stream'
            && !parameters.some(parameter => /^q\s*=\s*0(?:\.0*)?$/i.test(parameter.trim()));
        });
      if (acceptsProgress) res.once('close', () => { progressClosed = true; });
      const sendProgress: import('../../mcp-tool-progress.js').McpProgressSink | undefined = acceptsProgress
        ? (notification) => {
            if (progressClosed || res.writableEnded) return;
            if (legacySession !== undefined) {
              writeToStream(legacySession.response, `event: message\ndata: ${JSON.stringify(notification)}\n\n`);
              return;
            }
            if (!progressStream) {
              progressStream = true;
              res.statusCode = 200;
              res.setHeader('content-type', 'text/event-stream');
              res.setHeader('cache-control', 'no-cache, no-transform');
              res.setHeader('x-accel-buffering', 'no');
              res.flushHeaders?.();
              keepStreamAlive(res);
            }
            writeToStream(res, `data: ${JSON.stringify(notification)}\n\n`);
          } : undefined;
      let response: unknown;
      try {
        response = sendProgress === undefined
          ? await dispatch(envelope, token)
          : await dispatch(envelope, token, sendProgress);
      } catch (error) {
        if (progressStream && !res.writableEnded) res.end();
        throw error;
      } finally {
        progressClosed = true;
      }
      if (progressStream) {
        if (!res.destroyed && !res.writableEnded) {
          if (response !== null && response !== undefined) writeToStream(res, `data: ${JSON.stringify(response)}\n\n`);
          res.end();
        }
        return;
      }
      // Accepted notification POSTs have no body in both supported HTTP eras.
      if (response === null || typeof response === 'undefined') {
        res.statusCode = 202;
        res.end();
        return;
      }
      if (legacySession !== undefined) {
        legacySession.response.write(`event: message\ndata: ${JSON.stringify(response)}\n\n`);
        res.statusCode = 202;
        res.end();
        return;
      }
      // The dispatcher is transport-agnostic (it also serves stdio), so the
      // HTTP status for a protocol-defined error is this door's obligation.
      // Returning 200 beside one is not cosmetic: a dual-era client discovers
      // the server's era by inspecting the body of a 4xx, so a modern error
      // delivered as 200 is a modern error that client never looks for.
      const responseError = response !== null
        && typeof response === 'object'
        && !Array.isArray(response)
        ? (response as { error?: { code?: unknown } }).error
        : undefined;
      const errorCode = responseError?.code;
      const protocolErrorStatus =
        errorCode === MCP_HEADER_MISMATCH
        || errorCode === MCP_MISSING_REQUIRED_CLIENT_CAPABILITY
        || errorCode === MCP_UNSUPPORTED_PROTOCOL_VERSION
          ? 400
          // 404 belongs to the modern transport; the deprecated 2024-11-05
          // transport answers an unknown method with a plain JSON-RPC error.
          : errorCode === -32601 && bodyProtocolVersion === MCP_MODERN_PROTOCOL_VERSION
            ? 404
            : 200;
      writeJson(res, protocolErrorStatus, response);
    } finally {
      release();
    }
  };
};
