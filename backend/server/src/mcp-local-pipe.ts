/** D-411 — `recued --mcp` as a pipe to the running server's MCP door.
 *
 *  ⛔⛔ WHY A PIPE. Each `recued --mcp` start used to build its own reduced copy
 *  of the server over the realm database (deleted in slice 5). The copy
 *  listed what the contract granted, as `/mcp` does, but ran only what it had
 *  been given the parts for, so a granted, listed tool could fail
 *  (`work.search` / `work.create`, 2026-11-28). This passes each message to the
 *  server's own MCP door (`local-mcp-door.ts`) and writes the answers back, so
 *  the app gets the same catalog, the same contract check and every part the
 *  server has.
 *
 *  How it maps stdio onto the door:
 *  - One POST per message, the contract key as the bearer. A request carrying
 *    the 2026-07-28 `_meta` gets that revision's headers from its own body. A
 *    JSON answer goes out as one line; an event-stream answer (progress, a
 *    `subscriptions/listen` feed) frame by frame; a 202 writes nothing.
 *    Messages run side by side, as on stdio.
 *  - A handshake-era client is sent the door's tool-list notices: once it has
 *    sent `notifications/initialized`, the pipe holds the door's `GET /mcp`
 *    stream open and forwards its messages. A modern client opens its own
 *    `subscriptions/listen`, which the pipe carries.
 *  - A call that never reached the server (no socket, refused, or a 503 while
 *    the server starts, is busy or stops) is retried for `reachForMs`, which
 *    covers a restart or an update. A connection lost AFTER the request went out
 *    is never retried: the call may have run.
 *  - It opens no database.
 *  - D-411 slice 2: a start with no key of its own asks the door which key is
 *    saved for its app (`LOCAL_MCP_SAVED_KEY_PATH`) and runs under that one,
 *    naming its id on every request (`LOCAL_MCP_SAVED_KEY_HEADER`); the door
 *    serves it only while it is still the app's saved key.
 *  - ⛔ D-411 slice 5: a start that cannot run (Recued is not running, no key, a
 *    key that is not a contract key) SAYS WHY, on stderr and as the answer to the
 *    app's first request, and exits (`runMcpStart`). There is no copy to fall
 *    back to. It waits for the door first: up to `MCP_PIPE_REACH_FOR_MS` while a
 *    server holds the realm or an update runs, `MCP_START_GRACE_MS` otherwise.
 *
 *  ⚠ Light on purpose: every start loads this, and an AI app waits on it, so it
 *  imports nothing of the server. What only a start whose door does not answer
 *  needs is loaded then. */

import { existsSync } from 'node:fs';
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';
import { createInterface } from 'node:readline';
import { dirname } from 'node:path';
import { modernMcpHttpHeaders, readMcpRequestProtocolVersion } from '@recued/ingredients/mcp-protocol.js';
import { getArg } from './cli/parse.js';
import { mcpAppOfStart } from './mcp-app-name.js';
import { standardRealmDbPath } from './realm-db-path.js';
import {
  LOCAL_MCP_APP_HEADER,
  LOCAL_MCP_SAVED_KEY_HEADER,
  LOCAL_MCP_SAVED_KEY_PATH,
  LOCAL_MCP_SAVED_KEY_REFUSALS,
  LOCAL_MCP_START_HEADER,
  localMcpDoorHome,
  localMcpDoorPath,
  localMcpDoorRecordPath,
  localMcpDoorUnavailable,
  ownSocketProblem,
  privateFolderProblem,
} from './local-mcp-door-path.js';
import { connectThroughLocalMcpDoor, readLocalMcpDoorRecord } from './local-mcp-door-handshake.js';

/** A contract key's shape (`MCP_INBOUND_TOKEN_PREFIX`, pinned equal by the
 *  D-411 test). A canonical CLI bearer always contains a `.` and a contract key
 *  never does: that is how the door tells them apart. */
export const PIPED_KEY_PREFIX = 'recued_';

/** A key this start may pipe: a contract key. A canonical CLI bearer is the owner
 *  with no contract at `/mcp`, and `recued --mcp` carries a contract or nothing
 *  (D-228), so it is never piped. */
export const isPipedKeyShape = (bearer: string): boolean =>
  bearer.startsWith(PIPED_KEY_PREFIX) && !bearer.includes('.') && bearer.length > PIPED_KEY_PREFIX.length;

/** How long a call that cannot reach the server is retried, and how long a start
 *  waits for the door while a server holds the realm or an update runs. */
export const MCP_PIPE_REACH_FOR_MS = 30_000;

/** How long a start waits for the door when no server holds the realm and no
 *  update runs: the gap of a restart, or an app that opens with the computer a
 *  moment before Recued does. */
export const MCP_START_GRACE_MS = 5_000;

/** How long a start that cannot run waits for the app's first request, to answer
 *  it with why. */
export const MCP_REFUSAL_ANSWER_MS = 10_000;

type JsonObject = Record<string, unknown>;
type RequestId = string | number | null;

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Where a realm's door is: a Unix socket (macOS, Linux), or on Windows a named
 *  pipe found through the record its server published (D-411 slice 4). */
export type LocalMcpDoorEndpoint =
  | { readonly kind: 'socket'; readonly path: string }
  | { readonly kind: 'pipe'; readonly recordPath: string };

export const localMcpDoorEndpointFor = (
  dbPath: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): LocalMcpDoorEndpoint => (platform === 'win32'
  ? { kind: 'pipe', recordPath: localMcpDoorRecordPath(dbPath, env) }
  : { kind: 'socket', path: localMcpDoorPath(dbPath, platform, localMcpDoorHome(env)) });

/** The endpoint, in words for a message. */
export const describeLocalMcpDoor = (endpoint: LocalMcpDoorEndpoint): string => (endpoint.kind === 'socket'
  ? endpoint.path
  : `the pipe published in ${endpoint.recordPath}`);

/** `http.request`'s `createConnection` for a door. A socket is dialled as is (its
 *  folder was checked first); a pipe only after its server PROVED it is this
 *  realm's (`local-mcp-door-handshake.ts`), so a key is never sent to anything
 *  else. Fails with `ENOENT` when there is no door, `ERECUEDDOOR` when the proof
 *  fails. ⚠ Never with `agent: false` too: Node then ignores this. */
export const createDoorConnection = (endpoint: LocalMcpDoorEndpoint) => (
  _options: unknown,
  // Node's own signature; on an error it is called without a socket.
  oncreate: (error: Error | null, socket: Duplex) => void,
): undefined => {
  const failed = (error: Error): void => { oncreate(error, undefined as unknown as Duplex); };
  if (endpoint.kind === 'socket') {
    oncreate(null, connect(endpoint.path));
    return undefined;
  }
  const record = readLocalMcpDoorRecord(endpoint.recordPath);
  if (record === null) {
    failed(Object.assign(new Error(`no door is published at ${endpoint.recordPath}`), { code: 'ENOENT' }));
    return undefined;
  }
  connectThroughLocalMcpDoor(record).then(
    (socket) => { oncreate(null, socket); },
    (error: Error) => { failed(error); },
  );
  return undefined;
};

/** Why the door cannot be used, and whether waiting could change that (a server
 *  that has not opened it yet, or is starting), or null when it answers. A door
 *  that cannot be trusted is not waited for. */
export const localMcpDoorState = async (
  endpoint: LocalMcpDoorEndpoint,
  timeoutMs = 3_000,
): Promise<{ readonly retry: boolean; readonly why: string; readonly unproven?: true } | null> => {
  if (endpoint.kind === 'socket') {
    const socketPath = endpoint.path;
    if (!existsSync(socketPath)) return { retry: true, why: `no server has opened a door at ${socketPath}` };
    const folderProblem = privateFolderProblem(dirname(socketPath));
    if (folderProblem !== null) return { retry: false, why: `its folder is not private to this account (${folderProblem})` };
    const socketProblem = ownSocketProblem(socketPath);
    if (socketProblem !== null) return { retry: false, why: `its socket cannot be trusted (${socketProblem})` };
  } else if (readLocalMcpDoorRecord(endpoint.recordPath) === null) {
    return { retry: true, why: `no server has published a door at ${endpoint.recordPath}` };
  }
  return new Promise((resolve) => {
    const req = httpRequest({
      method: 'GET', path: '/health', timeout: timeoutMs, createConnection: createDoorConnection(endpoint),
    });
    req.once('timeout', () => { req.destroy(new Error('no answer in time')); });
    req.once('error', (error: NodeJS.ErrnoException) => {
      // A Windows record a stopped server left, with another program on its old
      // pipe name: the next boot publishes a new one, so this is waited for too.
      resolve(error.code === 'ERECUEDDOOR'
        ? { retry: true, unproven: true, why: `something answers at its door that cannot prove it is Recued's server (${messageOf(error)})` }
        : { retry: true, why: `it does not answer (${messageOf(error)})` });
    });
    req.once('response', (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? null : { retry: res.statusCode === 503, why: `it answered ${String(res.statusCode)}` });
    });
    req.end();
  });
};

/** Why the door cannot be used, or null when it answers. */
export const localMcpDoorProblem = async (
  endpoint: LocalMcpDoorEndpoint,
  timeoutMs = 3_000,
): Promise<string | null> => (await localMcpDoorState(endpoint, timeoutMs))?.why ?? null;

/** Read Server-Sent Events from text chunks: `{ event, data, id }` per complete
 *  event. `id` is the stream's last event id when the event was read, as SSE
 *  keeps it: an `id:` line sets it for this event and the ones after. */
export const createSseReader = (onEvent: (event: { event: string; data: string; id?: string }) => void) => {
  let buffer = '';
  let lastId: string | undefined;
  return (chunk: string): void => {
    buffer += chunk.replace(/\r\n?/g, '\n');
    let end = buffer.indexOf('\n\n');
    while (end !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.length === 0 || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let value = colon === -1 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
        else if (field === 'id' && !value.includes('\0')) lastId = value;
      }
      if (data.length > 0) onEvent({ event, data: data.join('\n'), ...(lastId !== undefined && lastId !== '' ? { id: lastId } : {}) });
      end = buffer.indexOf('\n\n');
    }
  };
};

const readAll = async (res: IncomingMessage): Promise<string> => {
  res.setEncoding('utf8');
  let text = '';
  for await (const chunk of res) text += chunk as string;
  return text;
};

/** The key a piped start runs under: its own (`--token` / `RECUED_MCP_TOKEN`), or
 *  the one saved for its app, by the id the door gave it at start. */
export type McpPipeAuth =
  | { readonly kind: 'bearer'; readonly bearer: string }
  | { readonly kind: 'saved'; readonly tokenId: string };

export interface McpLocalPipeOptions {
  readonly endpoint: LocalMcpDoorEndpoint;
  readonly auth: McpPipeAuth;
  /** The app's name (`--app` / `PLUGIN_DATA`), for `recued mcp-key set`. */
  readonly app: string | null;
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  readonly log?: (message: string) => void;
  readonly reachForMs?: number;
}

type Attempt =
  | { readonly kind: 'answered'; readonly response: IncomingMessage }
  /** Never connected: safe to send again. */
  | { readonly kind: 'unreachable'; readonly why: string }
  /** Connected, then lost: the call may have run. */
  | { readonly kind: 'dropped'; readonly why: string };

/** Pipe stdio to the door until the app closes stdin. */
export const runMcpLocalPipe = (options: McpLocalPipeOptions): Promise<void> => {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const log = options.log ?? ((message: string) => { console.error(message); });
  const reachForMs = options.reachForMs ?? MCP_PIPE_REACH_FOR_MS;
  const { endpoint, auth } = options;
  const doorConnection = createDoorConnection(endpoint);
  const appHeader = options.app === null ? undefined : encodeURIComponent(options.app);
  /** The headers that say who is calling, on every request and on the notice stream. */
  const whoHeaders = (): Record<string, string> => (auth.kind === 'bearer'
    ? { authorization: `Bearer ${auth.bearer}` }
    : {
        [LOCAL_MCP_SAVED_KEY_HEADER]: auth.tokenId,
        ...(appHeader !== undefined ? { [LOCAL_MCP_APP_HEADER]: appHeader } : {}),
      });

  let closing = false;
  let outputOpen = true;
  let appRecorded = appHeader === undefined;
  const said = new Set<string>();
  const sayOnce = (key: string, message: string): void => {
    if (said.has(key)) return;
    said.add(key);
    log(message);
  };

  const write = (message: unknown): void => {
    if (!outputOpen) return;
    try { output.write(`${JSON.stringify(message)}\n`); } catch { outputOpen = false; }
  };
  output.on?.('error', () => { outputOpen = false; });
  const forward = (data: string): void => {
    let message: unknown;
    try { message = JSON.parse(data); } catch {
      sayOnce('bad-frame', '[recued mcp] the server sent a frame that is not JSON; it was skipped.');
      return;
    }
    write(message);
  };
  const answerError = (id: RequestId, code: number, message: string): void => {
    write({ jsonrpc: '2.0', id, error: { code, message } });
  };

  const notRunning = `Recued is not running here: nothing answers at ${describeLocalMcpDoor(endpoint)}. `
    + 'Start Recued (recued start), then try again.';
  /** What to tell the app about a refusal that came before dispatch. */
  const refusal = (status: number, body: unknown): { code: number; message: string; retry: boolean } => {
    const error = isObject(body) && isObject(body.error) ? body.error : undefined;
    const detail = typeof error?.message === 'string' ? error.message : `HTTP ${String(status)}`;
    if (status === 401) {
      // A saved key's refusal says which key and what to do; keep the door's words.
      const code = typeof error?.code === 'string' ? error.code : undefined;
      if (code !== undefined && (LOCAL_MCP_SAVED_KEY_REFUSALS as readonly string[]).includes(code)) {
        return { code: -32001, message: `Recued refused the key saved for this app: ${detail}`, retry: false };
      }
      return {
        code: -32001,
        message: 'Recued refused this contract key: it is unknown, revoked or expired. '
          + 'Copy a current key from the Contracts page of the web app into this app\'s settings.',
        retry: false,
      };
    }
    if (status === 503 || status === 429) return { code: -32000, message: `Recued is not ready: ${detail}`, retry: true };
    if (status === 413) return { code: -32000, message: 'The request is larger than Recued accepts.', retry: false };
    return { code: -32000, message: `Recued refused the request: ${detail}`, retry: false };
  };

  const open = new Set<ClientRequest>();
  /** Open `subscriptions/listen` feeds by request id, so a cancellation ends one. */
  const feeds = new Map<RequestId, ClientRequest>();
  /** Requests the app cancelled: they get no answer from here (MCP: the receiver
   *  of a cancellation sends none). */
  const cancelled = new Set<RequestId>();
  const answerUnlessCancelled = (id: RequestId, code: number, message: string): void => {
    if (!cancelled.has(id)) answerError(id, code, message);
  };

  const headersFor = (message: unknown): Record<string, string> => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...whoHeaders(),
    };
    if (!appRecorded && appHeader !== undefined) {
      headers[LOCAL_MCP_APP_HEADER] = appHeader;
      headers[LOCAL_MCP_START_HEADER] = '1';
    }
    if (isObject(message) && typeof message.method === 'string') {
      const version = readMcpRequestProtocolVersion(message.params);
      if (typeof version === 'string') {
        for (const [name, value] of Object.entries(modernMcpHttpHeaders(message.method, message.params))) {
          headers[name.toLowerCase()] = value;
        }
        headers['mcp-protocol-version'] = version;
      }
    }
    return headers;
  };

  const postOnce = (body: string, headers: Record<string, string>, feedId?: RequestId): Promise<Attempt> =>
    new Promise((resolve) => {
      let connected = false;
      const req = httpRequest({
        method: 'POST',
        path: '/mcp',
        // A fresh connection per call (no agent): a kept-alive one the server
        // dropped would fail AFTER the send, and read as a call that may have run.
        createConnection: doorConnection,
        headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
      });
      open.add(req);
      if (feedId !== undefined) feeds.set(feedId, req);
      const forget = (): void => {
        open.delete(req);
        if (feedId !== undefined && feeds.get(feedId) === req) feeds.delete(feedId);
      };
      req.once('close', forget);
      req.once('socket', (socket) => {
        if (!socket.connecting) connected = true;
        else socket.once('connect', () => { connected = true; });
      });
      req.once('response', (response) => { resolve({ kind: 'answered', response }); });
      req.once('error', (error: NodeJS.ErrnoException) => {
        forget();
        // A door that failed its proof was sent nothing but a nonce.
        const neverSent = !connected
          && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED' || error.code === 'ERECUEDDOOR');
        resolve(neverSent
          ? {
              kind: 'unreachable',
              why: error.code === 'ERECUEDDOOR'
                ? `Something answers at Recued's door that cannot prove it is Recued's server (${messageOf(error)}); `
                  + 'nothing was sent to it. Restart Recued, then try again.'
                : notRunning,
            }
          : { kind: 'dropped', why: messageOf(error) });
      });
      req.end(body);
    });

  /** Settle one answered call: true when done, false when it should be sent again. */
  const relay = async (
    response: IncomingMessage,
    id: RequestId | undefined,
    onJson: (body: JsonObject) => void,
  ): Promise<{ done: true } | { done: false; code: number; message: string }> => {
    const status = response.statusCode ?? 0;
    if (status < 400 && !appRecorded) appRecorded = true;
    if (status === 202) {
      response.resume();
      return { done: true };
    }
    const type = String(response.headers['content-type'] ?? '');
    if (type.startsWith('text/event-stream')) {
      response.setEncoding('utf8');
      let answered = false;
      const read = createSseReader(({ data }) => {
        if (id !== undefined && !answered) {
          try {
            const frame = JSON.parse(data) as unknown;
            if (isObject(frame) && frame.id === id && ('result' in frame || 'error' in frame)) answered = true;
          } catch { /* `forward` reports it */ }
        }
        forward(data);
      });
      try {
        for await (const chunk of response) read(chunk as string);
      } catch {
        // Ended by a cancellation, by this pipe closing, or by the server going away.
      }
      // A stream that ended before its answer (a progress stream cut by a restart,
      // a feed the server closed) must not leave the app waiting on the id.
      if (id !== undefined && !answered && !closing) {
        answerUnlessCancelled(id, -32000, 'The connection to Recued closed before it answered. '
          + 'The call may have run: check before repeating it.');
      }
      return { done: true };
    }
    const text = await readAll(response);
    let body: unknown;
    try { body = JSON.parse(text); } catch { body = undefined; }
    if (isObject(body) && body.jsonrpc === '2.0') {
      onJson(body);
      write(body);
      return { done: true };
    }
    const refused = refusal(status, body);
    if (refused.retry) return { done: false, code: refused.code, message: refused.message };
    if (status === 401) sayOnce('401', `[recued mcp] ${refused.message}`);
    if (id !== undefined) answerUnlessCancelled(id, refused.code, refused.message);
    else sayOnce(`refused-${String(status)}`, `[recued mcp] ${refused.message}`);
    return { done: true };
  };

  const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

  /** Send one message, retrying while the server cannot be reached. */
  const send = async (body: string, message: unknown, onJson: (body: JsonObject) => void): Promise<void> => {
    const isRequest = isObject(message) && typeof message.method === 'string' && 'id' in message;
    const rawId = isRequest ? (message as JsonObject).id : undefined;
    const id: RequestId | undefined = typeof rawId === 'string' || typeof rawId === 'number' || rawId === null
      ? rawId
      : undefined;
    const isFeed = isObject(message) && message.method === 'subscriptions/listen' && id !== undefined;
    const deadline = Date.now() + reachForMs;
    let wait = 250;
    let last = { code: -32000, message: notRunning };
    for (;;) {
      const attempt = await postOnce(body, headersFor(message), isFeed ? id : undefined);
      if (attempt.kind === 'answered') {
        const settled = await relay(attempt.response, id, onJson);
        if (settled.done) return;
        last = { code: settled.code, message: settled.message };
      } else if (attempt.kind === 'dropped') {
        if (closing) return;
        const message = `The connection to Recued closed before it answered (${attempt.why}). `
          + 'The call may have run: check before repeating it.';
        if (id !== undefined) answerUnlessCancelled(id, -32000, message);
        else sayOnce('dropped', `[recued mcp] ${message}`);
        return;
      } else {
        last = { code: -32000, message: attempt.why };
      }
      if (closing || Date.now() + wait > deadline) {
        if (id !== undefined) answerUnlessCancelled(id, last.code, last.message);
        else sayOnce('unsent', `[recued mcp] ${last.message}`);
        return;
      }
      await sleep(wait);
      wait = Math.min(wait * 2, 2_000);
    }
  };

  // ── tool-list notices for a handshake-era client ───────────────────────
  let handshakeAsksForNotices = false;
  let clientInitialized = false;
  let noticeStream: ClientRequest | undefined;
  let noticeWait = 1_000;
  let noticeOpens = 0;
  /** ⛔ The last event id the notice stream carried (its opening has one), sent
   *  back when it reopens (`Last-Event-ID`): the door then tells it what moved
   *  while it was down, a server restart included. Without it a notice sent in
   *  the gap was lost. */
  let lastNoticeEventId: string | undefined;
  const openNoticeStream = (): void => {
    if (closing || noticeStream !== undefined) return;
    const openedAt = Date.now();
    let ended = false;
    const again = (): void => {
      if (ended) return;
      ended = true;
      noticeStream = undefined;
      if (closing) return;
      if (Date.now() - openedAt > 60_000) noticeWait = 1_000;
      const delay = noticeWait;
      noticeWait = Math.min(noticeWait * 2, 30_000);
      setTimeout(openNoticeStream, delay).unref?.();
    };
    const req = httpRequest({
      method: 'GET',
      path: '/mcp',
      createConnection: doorConnection,
      headers: {
        ...whoHeaders(),
        accept: 'text/event-stream',
        ...(lastNoticeEventId !== undefined ? { 'last-event-id': lastNoticeEventId } : {}),
      },
    });
    noticeStream = req;
    req.once('error', again);
    req.once('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        if (res.statusCode === 401) {
          ended = true;
          noticeStream = undefined;
          sayOnce('401', auth.kind === 'saved'
            ? '[recued mcp] Recued refused the key saved for this app. Save a current one with "recued mcp-key set", then restart the app.'
            : '[recued mcp] Recued refused this contract key: it is unknown, revoked or expired.');
          return;
        }
        res.once('end', again);
        return;
      }
      // Said once, and again after each of the first few drops (a server
      // restart): an app's log then shows when it hears the server's notices.
      noticeOpens += 1;
      if (noticeOpens <= 6) {
        log(noticeOpens === 1
          ? "[recued mcp] receiving the server's notices."
          : "[recued mcp] receiving the server's notices again.");
      }
      res.setEncoding('utf8');
      const read = createSseReader(({ event, data, id }) => {
        if (id !== undefined) lastNoticeEventId = id;
        if (event === 'message') forward(data);
      });
      res.on('data', (chunk: string) => { read(chunk); });
      res.once('close', again);
    });
    req.end();
  };
  const maybeOpenNotices = (): void => {
    if (handshakeAsksForNotices && clientInitialized) openNoticeStream();
  };

  // ── the stdio loop ─────────────────────────────────────────────────────
  return new Promise<void>((resolve) => {
    const inFlight = new Set<Promise<void>>();
    const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
    lines.on('line', (line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0 || closing) return;
      let message: unknown;
      try {
        message = JSON.parse(trimmed);
      } catch {
        write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        return;
      }
      const method = isObject(message) && typeof message.method === 'string' ? message.method : undefined;
      if (method === 'notifications/cancelled' && isObject(message) && isObject(message.params)) {
        const target = message.params.requestId;
        if (typeof target === 'string' || typeof target === 'number') {
          cancelled.add(target);
          feeds.get(target)?.destroy();
        }
      }
      // A handshake-era `initialize` (no 2026-07-28 `_meta`) whose answer declares
      // `tools.listChanged` gets the door's GET stream once the client is ready.
      const handshake = method === 'initialize'
        && isObject(message)
        && readMcpRequestProtocolVersion(message.params) === undefined;
      const onJson = (body: JsonObject): void => {
        if (!handshake || !isObject(body.result)) return;
        const capabilities = body.result.capabilities;
        const tools = isObject(capabilities) ? capabilities.tools : undefined;
        if (isObject(tools) && tools.listChanged === true) {
          handshakeAsksForNotices = true;
          maybeOpenNotices();
        }
      };
      const work = send(trimmed, message, onJson)
        .catch((error: unknown) => {
          sayOnce('pipe-error', `[recued mcp] a call through the pipe failed: ${messageOf(error)}`);
        })
        .then(() => {
          if (method === 'notifications/initialized') {
            clientInitialized = true;
            maybeOpenNotices();
          }
        })
        .finally(() => { inFlight.delete(work); });
      inFlight.add(work);
    });
    lines.once('close', () => {
      closing = true;
      noticeStream?.destroy();
      for (const feed of feeds.values()) feed.destroy();
      // Answers still on their way are written; then whatever is left is ended.
      const settled = Promise.allSettled([...inFlight]);
      const limit = new Promise<void>((done) => { setTimeout(done, 10_000).unref?.(); });
      void Promise.race([settled, limit]).then(() => {
        for (const req of open) req.destroy();
        resolve();
      });
    });
  });
};

/** What the door said about the key saved for `app` (or for every app): its id
 *  and whose it is, or why there is none in the door's words, which say what to
 *  do (`LOCAL_MCP_SAVED_KEY_REFUSALS`).
 *
 *  ⛔ The lookup is the app's START, so the door records the app whatever it
 *  answers: an app that cannot pass a key starts with none, and the list
 *  `recued mcp-key set` offers is how its owner gives it one. */
export type SavedKeyAnswer =
  | { readonly ok: true; readonly token_id: string; readonly for: 'app' | 'every_app' }
  | { readonly ok: false; readonly message: string };

export const savedKeyAtDoor = (
  endpoint: LocalMcpDoorEndpoint,
  app: string | null,
  timeoutMs = 3_000,
): Promise<SavedKeyAnswer> => new Promise((resolve) => {
  const req = httpRequest({
    method: 'GET',
    path: LOCAL_MCP_SAVED_KEY_PATH,
    createConnection: createDoorConnection(endpoint),
    timeout: timeoutMs,
    headers: app === null ? {} : { [LOCAL_MCP_APP_HEADER]: encodeURIComponent(app), [LOCAL_MCP_START_HEADER]: '1' },
  });
  const unanswered = (why: string): void => {
    resolve({ ok: false, message: `Recued did not say which contract key is saved for this app (${why}). Start this app again.` });
  };
  req.once('timeout', () => { req.destroy(new Error('no answer in time')); });
  req.once('error', (error: Error) => { unanswered(messageOf(error)); });
  req.once('response', (res) => {
    void readAll(res).then((text) => {
      let body: unknown;
      try { body = JSON.parse(text) as unknown; } catch { body = undefined; }
      if (res.statusCode === 200 && isObject(body) && typeof body.token_id === 'string'
        && (body.for === 'app' || body.for === 'every_app')) {
        resolve({ ok: true, token_id: body.token_id, for: body.for });
        return;
      }
      const error = isObject(body) && isObject(body.error) ? body.error : undefined;
      if (res.statusCode === 404 && typeof error?.message === 'string') {
        resolve({ ok: false, message: error.message });
        return;
      }
      unanswered(`it answered ${String(res.statusCode)}`);
    }, (error: unknown) => { unanswered(messageOf(error)); });
  });
  req.end();
});

/** Say why this start cannot run: on stderr, and as the error answer to the app's
 *  requests, since an app shows its `initialize` failing where stderr goes unseen.
 *  Resolves once one request is answered, stdin closes, or `waitMs` passes; then
 *  stdin is closed too, so the process can end (an app keeps it open). */
export const refuseMcpStart = (options: {
  readonly message: string;
  /** -32001 for a key problem, -32000 otherwise, as the pipe answers them. */
  readonly code: number;
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  readonly log?: (message: string) => void;
  readonly waitMs?: number;
}): Promise<void> => new Promise((resolve) => {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  (options.log ?? ((message: string) => { console.error(message); }))(`[recued mcp] ${options.message}`);
  const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    lines.close();
    (input as NodeJS.ReadableStream & { destroy?: () => void }).destroy?.();
    resolve();
  };
  const timer = setTimeout(finish, options.waitMs ?? MCP_REFUSAL_ANSWER_MS);
  lines.on('line', (line) => {
    if (done) return;
    let message: unknown;
    try { message = JSON.parse(line.trim()); } catch { return; }
    // A notification gets no answer; a request does, with the reason.
    if (!isObject(message) || typeof message.method !== 'string') return;
    const id = message.id;
    if (typeof id !== 'string' && typeof id !== 'number') return;
    try {
      output.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: options.code, message: options.message } })}\n`, () => { finish(); });
    } catch {
      finish();
    }
  });
  lines.once('close', finish);
});

/** What a start's realm is doing when its door does not answer: a live server
 *  holds it (it is starting, or predates its door), an update runs, or neither. */
export type McpStartServerState = 'running' | 'updating' | null;

/** The realm's instance lock and the install's update lease, read as `recued stop`
 *  and `recued mcp-key` read them. Loaded only when the door does not answer. */
const serverStateOf = (env: NodeJS.ProcessEnv) => async (dbPath: string): Promise<McpStartServerState> => {
  try {
    const { liveServerHolding } = await import('./lifecycle/instance-lock.js');
    if (liveServerHolding(dbPath) !== null) return 'running';
  } catch { /* unreadable: no evidence of a server */ }
  try {
    const [{ mcpLeaseHolder }, { updateLeasePathForInstall }, { runningAsPackagedBinary }] = await Promise.all([
      import('./update/mcp-step-aside.js'),
      import('./update/install-paths.js'),
      import('./packaged-binary.js'),
    ]);
    if (mcpLeaseHolder(updateLeasePathForInstall(env, runningAsPackagedBinary)) !== null) return 'updating';
  } catch { /* unreadable: no evidence of an update */ }
  return null;
};

export interface McpStartOptions {
  readonly args: string[];
  readonly env: NodeJS.ProcessEnv;
  readonly log?: (message: string) => void;
  /** Tests run the Windows door on a Unix socket. */
  readonly platform?: NodeJS.Platform;
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  /** What the realm is doing while its door does not answer (`serverStateOf`). */
  readonly serverState?: (dbPath: string) => Promise<McpStartServerState> | McpStartServerState;
  /** Tests shorten the waits. */
  readonly waits?: {
    readonly graceMs?: number;
    readonly expectedMs?: number;
    readonly answerMs?: number;
    readonly reachForMs?: number;
  };
}

/** `recued --mcp` (D-411): pipe this app to its realm's running server's MCP door
 *  until the app closes stdin, and return 0; or say why it cannot and return 1.
 *  The start runs under its own contract key (`--token` / `RECUED_MCP_TOKEN`) or,
 *  with none, the key the owner saved for its app or for every app. Never opens
 *  the database.
 *
 *  ⚠ A start's own key is never swapped for a saved one (D-334): a key that is
 *  not a contract key is refused, and a contract key the door refuses is
 *  answered as refused. */
export const runMcpStart = async (options: McpStartOptions): Promise<number> => {
  const log = options.log ?? ((message: string) => { console.error(message); });
  const refuse = async (message: string, code = -32000): Promise<number> => {
    await refuseMcpStart({ message, code, input: options.input, output: options.output, log, waitMs: options.waits?.answerMs });
    return 1;
  };

  const given = getArg(options.args, 'token') ?? options.env.RECUED_MCP_TOKEN;
  const ownKey = given !== undefined && given.length > 0 ? given : undefined;
  if (ownKey !== undefined && !isPipedKeyShape(ownKey)) {
    return refuse('The key this app passed is not a contract key, so Recued did not use it. '
      + 'recued --mcp runs under a contract\'s key, which starts "recued_": copy one from the Contracts page '
      + 'of the web app into this app\'s settings.', -32001);
  }

  const explicit = getArg(options.args, 'db') ?? options.env.DB_PATH;
  const dbPath = explicit !== undefined && explicit !== '' ? explicit : standardRealmDbPath({ env: options.env });
  if (!existsSync(dbPath)) {
    return refuse(`There is no Recued database at ${dbPath}. Install Recued and start it (recued start), `
      + 'or pass --db with the database it uses.');
  }
  const platform = options.platform ?? process.platform;
  const endpoint = localMcpDoorEndpointFor(dbPath, options.env, platform);
  const where = describeLocalMcpDoor(endpoint);
  if (endpoint.kind === 'socket') {
    const unavailable = localMcpDoorUnavailable(endpoint.path, platform);
    if (unavailable !== null) return refuse(`recued --mcp cannot reach Recued on this computer: ${unavailable}.`);
  }

  // Wait for the door: a server that is starting, or restarting, opens it soon.
  const serverState = options.serverState ?? serverStateOf(options.env);
  let state = await localMcpDoorState(endpoint);
  if (state !== null && state.retry) {
    const startedAt = Date.now();
    const graceMs = options.waits?.graceMs ?? MCP_START_GRACE_MS;
    const expectedMs = options.waits?.expectedMs ?? MCP_PIPE_REACH_FOR_MS;
    let budget = (await serverState(dbPath)) === null ? graceMs : expectedMs;
    log(`[recued mcp] waiting for Recued's MCP door at ${where} (${state.why}).`);
    let wait = 100;
    while (state !== null && state.retry && Date.now() - startedAt < budget) {
      await new Promise<void>((done) => { setTimeout(done, wait); });
      wait = Math.min(wait * 2, 1_000);
      state = await localMcpDoorState(endpoint);
      // A server that began starting meanwhile gets the whole window.
      if (state !== null && budget < expectedMs && (await serverState(dbPath)) !== null) budget = expectedMs;
    }
  }
  if (state !== null) {
    if (!state.retry) return refuse(`Recued's MCP door at ${where} cannot be used (${state.why}), so nothing was sent to it.`);
    const sent = state.unproven === true ? ' Nothing was sent to it.' : '';
    const now = await serverState(dbPath);
    if (now === 'running') {
      return refuse(`Recued is running, but its MCP door did not answer (${state.why}).${sent} `
        + 'Restart Recued (recued stop, then recued start), then start this app again.');
    }
    if (now === 'updating') return refuse('Recued is updating right now. Start this app again in a moment.');
    return refuse(`Recued is not running on this computer (${state.why}).${sent} `
      + 'Start it (recued start), then start this app again.');
  }

  const { app, problem: appProblem } = mcpAppOfStart(options.args, options.env);
  if (appProblem !== null) log(`[recued mcp] ignored ${appProblem}.`);
  let auth: McpPipeAuth;
  let whose: string;
  if (ownKey !== undefined) {
    auth = { kind: 'bearer', bearer: ownKey };
    whose = 'the key this app passed';
  } else {
    const saved = await savedKeyAtDoor(endpoint, app);
    if (!saved.ok) return refuse(saved.message, -32001);
    auth = { kind: 'saved', tokenId: saved.token_id };
    whose = saved.for === 'app' ? 'the key saved for this app' : 'the key saved for every app';
  }
  log(`[recued mcp] using the running server's MCP door at ${where}, with ${whose}.`);
  await runMcpLocalPipe({
    endpoint, auth, app, log,
    ...(options.input !== undefined ? { input: options.input } : {}),
    ...(options.output !== undefined ? { output: options.output } : {}),
    ...(options.waits?.reachForMs !== undefined ? { reachForMs: options.waits.reachForMs } : {}),
  });
  return 0;
};
