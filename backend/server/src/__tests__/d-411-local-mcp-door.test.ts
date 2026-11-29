/** D-411 — the server's local MCP door, and `recued --mcp` piping to it.
 *
 *  ⛔⛔ WHAT THIS PROTECTS. `recued --mcp` used to build its own reduced copy of
 *  the server, so a tool the contract granted and the copy listed could fail
 *  for a part the copy lacked (`work.search` / `work.create`, 2026-11-28). The
 *  start now passes every message to the server's own MCP door, so it runs
 *  whatever `/mcp` runs; since slice 5 there is no copy, and a start that cannot
 *  pipe says why and exits.
 *
 *  The door here is the real `openLocalMcpDoor` over the real HTTP door handler,
 *  with a stand-in dispatch, so each case can name what the server said. The
 *  real server is driven by `d-411-real-server.test.ts` and by
 *  `d-261-boot.test.ts`'s stdio case.
 *
 *  ⚠ Short folders under /tmp: a socket path may have 103 bytes on macOS, and
 *  the OS temp folder there is long. */
import { afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect as netConnect, createServer as createNetServer, type Server as NetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import Database from 'better-sqlite3';
import { MCP_INBOUND_TOKEN_PREFIX, type LifecycleState } from '@recued/contracts';
import {
  MCP_CLIENT_CAPABILITIES_META_KEY,
  MCP_CLIENT_INFO_META_KEY,
  MCP_MODERN_PROTOCOL_VERSION,
  MCP_PROTOCOL_VERSION_META_KEY,
} from '@recued/ingredients/mcp-protocol.js';
import { openLocalMcpDoor, type LocalMcpDoor } from '../local-mcp-door.js';
import { localMcpDoorPath, localMcpDoorRecordPath, localMcpDoorUnavailable } from '../local-mcp-door-path.js';
import { readLocalMcpDoorRecord } from '../local-mcp-door-handshake.js';
import {
  PIPED_KEY_PREFIX,
  createSseReader,
  isPipedKeyShape,
  localMcpDoorProblem,
  refuseMcpStart,
  runMcpLocalPipe,
  runMcpStart,
  savedKeyAtDoor,
  type LocalMcpDoorEndpoint,
  type McpPipeAuth,
  type McpStartOptions,
} from '../mcp-local-pipe.js';
import { LOCAL_MCP_SAVED_KEY_PATH } from '../local-mcp-door-path.js';
import { request as httpRequest } from 'node:http';
import { createMcpAppKeyStore } from '../mcp-app-keys.js';
import type { McpProgressSink } from '../mcp-tool-progress.js';
import { serverEntry } from './helpers/server-bundle.js';

const root = resolve(import.meta.dirname, '../../../..');
const KEY = 'recued_d411_test_key';

const dirs: string[] = [];
const doors: LocalMcpDoor[] = [];
const children = new Set<ChildProcess>();
const netServers = new Set<NetServer>();
afterEach(async () => {
  for (const child of children) child.kill('SIGKILL');
  children.clear();
  for (const server of netServers) await new Promise<void>((done) => { server.close(() => { done(); }); });
  netServers.clear();
  for (const door of doors.splice(0)) await door.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const realmDir = (): string => {
  const dir = mkdtempSync('/tmp/d411-');
  dirs.push(dir);
  return dir;
};

/** A realm whose database exists, since slice 5 refuses a realm with none. It
 *  stays an empty file, so a start that opened it would leave a trace. */
const realmDb = (dir: string = realmDir()): string => {
  const dbPath = join(dir, 'realm.db');
  writeFileSync(dbPath, '');
  return dbPath;
};

/** Nothing opened the realm's database: still empty, and no journal beside it. */
const untouched = (dbPath: string): boolean => statSync(dbPath).size === 0
  && !['-wal', '-shm', '-journal'].some((suffix) => existsSync(`${dbPath}${suffix}`));

/** Read JSON lines off a stream into `lines`. */
const readLines = (output: PassThrough): Array<Record<string, unknown>> => {
  const lines: Array<Record<string, unknown>> = [];
  let buffer = '';
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
      lines.push(JSON.parse(buffer.slice(0, end)) as Record<string, unknown>);
      buffer = buffer.slice(end + 1);
    }
  });
  return lines;
};

/** `recued --mcp`'s start (`runMcpStart`) over in-memory stdio, with short waits
 *  and, unless told otherwise, no server holding the realm. */
const startMcp = (options: {
  args: string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  serverState?: McpStartOptions['serverState'];
  waits?: McpStartOptions['waits'];
}) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines = readLines(output);
  const logs: string[] = [];
  const startedAt = Date.now();
  const done = runMcpStart({
    args: options.args,
    env: options.env ?? {},
    ...(options.platform ? { platform: options.platform } : {}),
    input,
    output,
    log: (message) => { logs.push(message); },
    serverState: options.serverState ?? (() => null),
    waits: { graceMs: 300, expectedMs: 3_000, answerMs: 3_000, reachForMs: 3_000, ...options.waits },
  });
  const send = (message: unknown): void => { input.write(`${JSON.stringify(message)}\n`); };
  const waitFor = async (what: string, test: (line: Record<string, unknown>) => boolean, ms = 8_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = lines.find(test);
      if (hit !== undefined) return hit;
      if (Date.now() > deadline) throw new Error(`no ${what} in ${JSON.stringify(lines)}; logs ${JSON.stringify(logs)}`);
      await new Promise((tick) => setTimeout(tick, 20));
    }
  };
  const messageOf = (line: Record<string, unknown>): string => String((line.error as { message?: unknown } | undefined)?.message);
  return { send, waitFor, messageOf, lines, logs, done, startedAt, input, end: (): void => { input.end(); } };
};

type Envelope = { id?: string | number | null; method?: string; params?: Record<string, unknown> };

/** The stand-in door's principal for a saved key (the real one carries a nonce). */
const SAVED = 'fake-saved:';

/** A door over a stand-in dispatch that records what reached it. */
const openFakeDoor = async (options: {
  dbPath?: string;
  state?: () => LifecycleState;
  db?: Database.Database;
  /** Answers `tools/call` instead of the stand-in's progress-then-result. */
  onToolsCall?: (message: Envelope, sendProgress?: McpProgressSink) => Promise<unknown>;
  /** D-411 slice 2 — the saved keys that still work; given ⇒ the door serves saved keys. */
  activeSavedIds?: Set<string>;
  /** D-411 slice 4 — the Windows door, run here on a Unix socket standing in for the pipe. */
  platform?: NodeJS.Platform;
  /** The event id the stand-in's 2025-era stream opens with. */
  legacyCursor?: string;
  env?: NodeJS.ProcessEnv;
  pipeName?: () => string;
} = {}) => {
  const dbPath = options.dbPath ?? realmDb();
  const reached: Envelope[] = [];
  /** The principal each dispatch ran under. */
  const tokens: Array<string | undefined> = [];
  const active = options.activeSavedIds;
  const legacyStreams: Array<(frame: { jsonrpc: '2.0'; method: string; params?: Record<string, unknown> }, eventId?: string) => void> = [];
  /** The `Last-Event-ID` each 2025-era stream opened with. */
  const legacyOpens: Array<string | undefined> = [];
  const feedsClosed: string[] = [];
  const door = await openLocalMcpDoor({
    dbPath,
    mcpHttpDeps: {
      verifier: (token) => token === KEY
        || (active !== undefined && token.startsWith(SAVED) && active.has(token.slice(SAVED.length))),
      ...(active !== undefined
        ? {
            principalForSavedKey: (token_id: string) => `${SAVED}${token_id}`,
            isSavedKeyPrincipal: (bearer: string) => bearer.startsWith(SAVED),
          }
        : {}),
      dispatch: async (envelope, token, sendProgress?: McpProgressSink) => {
        const message = envelope as Envelope;
        reached.push(message);
        tokens.push(token);
        if (message.method === 'initialize') {
          return { jsonrpc: '2.0', id: message.id, result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'stand-in', version: '0' },
          } };
        }
        if (message.method === 'tools/list') {
          return { jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'work.search' }] } };
        }
        if (message.method === 'tools/call' && options.onToolsCall) return options.onToolsCall(message, sendProgress);
        if (message.method === 'tools/call') {
          sendProgress?.({ jsonrpc: '2.0', method: 'notifications/progress',
            params: { progressToken: 'p1', progress: 1, message: 'step one' } });
          return { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'ran' }] } };
        }
        if (message.id === undefined) return null;
        return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
      },
      subscriptions: {
        open: async ({ send, subscription_id }) => {
          send({ jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { subscription_id } });
          return {
            acknowledged: {} as never,
            close: () => { feedsClosed.push(String(subscription_id)); },
          };
        },
        openLegacy: ({ send, lastEventId }) => {
          legacyStreams.push(send);
          legacyOpens.push(lastEventId);
          return {
            close: () => { legacyStreams.splice(legacyStreams.indexOf(send), 1); },
            ...(options.legacyCursor !== undefined ? { cursor: options.legacyCursor } : {}),
          };
        },
      },
    },
    ...(options.state ? { lifecycleState: options.state } : {}),
    ...(options.db ? { db: options.db } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.pipeName ? { pipeName: options.pipeName } : {}),
    log: () => undefined,
  });
  if (door === null) throw new Error('the door did not open');
  doors.push(door);
  return { door, dbPath, reached, tokens, legacyStreams, legacyOpens, feedsClosed };
};

/** A pipe over in-memory stdio, reading its output as JSON lines. */
const startPipe = (target: string | LocalMcpDoorEndpoint, options: {
  bearer?: string;
  auth?: McpPipeAuth;
  app?: string | null;
  reachForMs?: number;
} = {}) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: Array<Record<string, unknown>> = [];
  const logs: string[] = [];
  let buffer = '';
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
      lines.push(JSON.parse(buffer.slice(0, end)) as Record<string, unknown>);
      buffer = buffer.slice(end + 1);
    }
  });
  const done = runMcpLocalPipe({
    endpoint: typeof target === 'string' ? { kind: 'socket', path: target } : target,
    auth: options.auth ?? { kind: 'bearer', bearer: options.bearer ?? KEY },
    app: options.app ?? null,
    input,
    output,
    log: (message) => { logs.push(message); },
    reachForMs: options.reachForMs ?? 3_000,
  });
  const send = (message: unknown): void => { input.write(`${JSON.stringify(message)}\n`); };
  const waitFor = async (what: string, test: (line: Record<string, unknown>) => boolean, ms = 8_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const hit = lines.find(test);
      if (hit !== undefined) return hit;
      if (Date.now() > until) throw new Error(`no ${what} in ${JSON.stringify(lines)}; logs ${JSON.stringify(logs)}`);
      await new Promise((tick) => setTimeout(tick, 20));
    }
  };
  const end = async (): Promise<void> => { input.end(); await done; };
  return { send, waitFor, lines, logs, end };
};

const until = async (what: string, test: () => boolean, ms = 8_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((tick) => setTimeout(tick, 20));
  }
};

const modernMeta = {
  [MCP_PROTOCOL_VERSION_META_KEY]: MCP_MODERN_PROTOCOL_VERSION,
  [MCP_CLIENT_INFO_META_KEY]: { name: 'd411-test', version: '1' },
  [MCP_CLIENT_CAPABILITIES_META_KEY]: {},
};

describe('D-411 — where the door is, and which keys pipe', () => {
  it('puts one socket per realm in a run folder beside the database', () => {
    expect(localMcpDoorPath('/srv/recued/recued-server.db')).toBe('/srv/recued/run/recued-server.mcp.sock');
    expect(localMcpDoorPath('/srv/recued/second.db')).toBe('/srv/recued/run/second.mcp.sock');
  });

  it('says when a socket path is too long, or the platform has no door yet', () => {
    expect(localMcpDoorUnavailable(`/${'x'.repeat(120)}/realm.mcp.sock`, 'darwin')).toMatch(/bytes/);
    expect(localMcpDoorUnavailable('/srv/recued/run/realm.mcp.sock', 'darwin')).toBeNull();
    expect(localMcpDoorUnavailable('/srv/recued/run/realm.mcp.sock', 'aix')).toMatch(/no local MCP door on aix/);
    // Windows has a door since slice 4: a named pipe, with no such path limit.
    expect(localMcpDoorUnavailable('C:\\recued\\run\\realm.mcp.sock', 'win32')).toBeNull();
  });

  /** ⛔ D-411 slice 5 — with no copy to fall back to, a realm whose folder cannot
   *  hold a socket still needs a door. */
  it("moves a long realm path's door to ~/.recued/run, to the same place from both ends", () => {
    const home = () => '/home/someone';
    // 86 bytes of folder: its socket would take 105, over a Mac's 103 and within Linux's 107.
    const folder = `/${'a'.repeat(85)}`;
    const dbPath = `${folder}/realm.db`;
    expect(Buffer.byteLength(`${folder}/run/realm.mcp.sock`)).toBe(105);
    expect(localMcpDoorPath(dbPath, 'linux', home)).toBe(`${folder}/run/realm.mcp.sock`);
    const moved = localMcpDoorPath(dbPath, 'darwin', home);
    expect(moved).toMatch(/^\/home\/someone\/\.recued\/run\/[0-9a-f]{16}\.mcp\.sock$/);
    expect(localMcpDoorUnavailable(moved, 'darwin')).toBeNull();
    // Named by the realm: one realm always meets at one door, and another realm does not.
    expect(localMcpDoorPath(dbPath, 'darwin', home)).toBe(moved);
    expect(localMcpDoorPath(`${folder}/second.db`, 'darwin', home)).not.toBe(moved);
    // Only a home folder of some 60 bytes leaves no room even there.
    expect(localMcpDoorUnavailable(localMcpDoorPath(dbPath, 'darwin', () => `/Users/${'n'.repeat(60)}`), 'darwin'))
      .toMatch(/bytes/);
  });

  it('pipes contract keys only, by the same shape the door tells them apart by', () => {
    expect(PIPED_KEY_PREFIX).toBe(MCP_INBOUND_TOKEN_PREFIX);
    expect(isPipedKeyShape('recued_abc123')).toBe(true);
    // A canonical CLI bearer is the owner with no contract at `/mcp` (D-228).
    expect(isPipedKeyShape('tok_1.secret')).toBe(false);
    expect(isPipedKeyShape('recued_a.b')).toBe(false);
    expect(isPipedKeyShape('recued_')).toBe(false);
  });

  it('reads event streams split anywhere, with comments and CRLF', () => {
    const events: Array<{ event: string; data: string }> = [];
    const read = createSseReader((event) => { events.push(event); });
    read(': keep-alive\n\nevent: endpoint\r\ndata: /mcp?sessionId=1\r\n\r\nda');
    read('ta: {"a":1}\n');
    read('\nevent: message\ndata: line one\ndata: line two\n\n');
    expect(events).toEqual([
      { event: 'endpoint', data: '/mcp?sessionId=1' },
      { event: 'message', data: '{"a":1}' },
      { event: 'message', data: 'line one\nline two' },
    ]);
  });

  it('keeps an event id as SSE does: it holds for the events after it until another replaces it', () => {
    const events: Array<{ event: string; data: string; id?: string }> = [];
    const read = createSseReader((event) => { events.push(event); });
    read('id: r1.5\nevent: endpoint\ndata: /mcp\n\n');
    read('event: message\ndata: {"a":1}\n\n');
    read('id: r1.9.2.mcpact_x\r\nevent: message\r\ndata: {"b":2}\r\n\r\n');
    // An id alone carries no event; one with a NUL is ignored.
    read('id: r1.10\n\nid: bad\u0000id\nevent: message\ndata: {"c":3}\n\n');
    expect(events).toEqual([
      { event: 'endpoint', data: '/mcp', id: 'r1.5' },
      { event: 'message', data: '{"a":1}', id: 'r1.5' },
      { event: 'message', data: '{"b":2}', id: 'r1.9.2.mcpact_x' },
      { event: 'message', data: '{"c":3}', id: 'r1.10' },
    ]);
  });
});

describe('D-411 — the door is a socket only this account can open', () => {
  it('makes the run folder 0700 and the socket 0600', async () => {
    const { door, dbPath } = await openFakeDoor();
    expect(door.path).toBe(localMcpDoorPath(dbPath));
    expect(lstatSync(door.path).isSocket()).toBe(true);
    expect(lstatSync(door.path).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(door.path)).mode & 0o777).toBe(0o700);
  });

  it("opens a long realm path's door in ~/.recued/run, closed to other accounts, where a start finds it", async () => {
    const home = realmDir();
    let folder = realpathSync(realmDir());
    while (Buffer.byteLength(join(folder, 'run', 'realm.mcp.sock')) <= 107) folder = join(folder, 'a-folder-with-a-long-name');
    mkdirSync(folder, { recursive: true });
    const dbPath = realmDb(folder);
    const { door } = await openFakeDoor({ dbPath, env: { HOME: home } });
    expect(dirname(door.path)).toBe(join(home, '.recued', 'run'));
    expect(door.path).toBe(localMcpDoorPath(dbPath, process.platform, () => home));
    expect(lstatSync(door.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, '.recued', 'run')).mode & 0o777).toBe(0o700);
    expect(statSync(join(home, '.recued')).mode & 0o777).toBe(0o700);
    expect(existsSync(join(folder, 'run'))).toBe(false);

    const start = startMcp({ args: ['--mcp', '--db', dbPath], env: { HOME: home, RECUED_MCP_TOKEN: KEY } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await start.waitFor('tools/list answer', (line) => line.id === 1 && line.result !== undefined);
    start.end();
    expect(await start.done).toBe(0);
  });

  it('closes a run folder this account left open before using it', async () => {
    const dir = realmDir();
    mkdirSync(join(dir, 'run'), { mode: 0o755 });
    const { door } = await openFakeDoor({ dbPath: join(dir, 'realm.db') });
    expect(statSync(dirname(door.path)).mode & 0o777).toBe(0o700);
  });

  it('replaces the socket a crashed server left, and leaves a live one alone', async () => {
    const dir = realmDir();
    const dbPath = join(dir, 'realm.db');
    const path = localMcpDoorPath(dbPath);
    mkdirSync(dirname(path), { mode: 0o700 });
    // A server killed before it could remove its socket.
    spawnSync(process.execPath, ['-e',
      `require('node:net').createServer().listen(${JSON.stringify(path)}, () => process.kill(process.pid, 'SIGKILL'))`]);
    expect(lstatSync(path).isSocket()).toBe(true);
    const { door } = await openFakeDoor({ dbPath });
    expect(door.path).toBe(path);
    await door.close();
    expect(existsSync(path)).toBe(false);

    // Another server on this realm answering there: no second door.
    const live = createNetServer();
    netServers.add(live);
    await new Promise<void>((done) => { live.listen(path, done); });
    const second = await openLocalMcpDoor({
      dbPath,
      mcpHttpDeps: { verifier: () => true, dispatch: async () => null },
      log: () => undefined,
    });
    expect(second).toBeNull();
    expect(lstatSync(path).isSocket()).toBe(true);
  });
});

describe('D-411 — the pipe', () => {
  it('carries a handshake-era session: answers, progress, notifications and tool-list notices', async () => {
    const { door, reached, legacyStreams } = await openFakeDoor();
    const pipe = startPipe(door.path);
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    const init = await pipe.waitFor('initialize answer', (line) => line.id === 1);
    expect(init).toMatchObject({ result: { capabilities: { tools: { listChanged: true } } } });

    // Once the client says it is ready, the door's GET stream carries the notices.
    pipe.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await until('the notice stream', () => legacyStreams.length === 1);
    legacyStreams[0]!({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    await pipe.waitFor('tool-list notice', (line) => line.method === 'notifications/tools/list_changed');
    // An app's log says when the server's notices reach it.
    expect(pipe.logs).toContain("[recued mcp] receiving the server's notices.");

    pipe.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'work.search', arguments: {} } });
    await pipe.waitFor('call answer', (line) => line.id === 2);
    const progress = pipe.lines.findIndex((line) => line.method === 'notifications/progress');
    const answer = pipe.lines.findIndex((line) => line.id === 2);
    expect(progress).toBeGreaterThanOrEqual(0);
    expect(progress).toBeLessThan(answer);

    // A notification gets no answer; a line that is not JSON gets a parse error.
    const before = pipe.lines.length;
    pipe.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 99 } });
    await until('the notification to arrive', () => reached.some((message) => message.method === 'notifications/cancelled'));
    expect(pipe.lines.length).toBe(before);
    await pipe.end();
    expect(reached.map((message) => message.method)).toEqual([
      'initialize', 'notifications/initialized', 'tools/call', 'notifications/cancelled',
    ]);
  });

  /** ⛔ D-411 — a notice the door sent while the pipe's stream was down was lost.
   *  The pipe now reopens with the last event id it heard (`Last-Event-ID`), so
   *  the door can tell it what moved meanwhile (`mcp-door-notices.ts`). */
  it('reopens its notice stream after a restart with the last event id it heard', async () => {
    const dbPath = realmDb();
    const first = await openFakeDoor({ dbPath, legacyCursor: 'r1.5' });
    const pipe = startPipe(first.door.path, { reachForMs: 5_000 });
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    await pipe.waitFor('initialize answer', (line) => line.id === 1);
    pipe.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await until('the notice stream', () => first.legacyStreams.length === 1);
    // The first stream opens with nothing to resume.
    expect(first.legacyOpens).toEqual([undefined]);
    first.legacyStreams[0]!({ jsonrpc: '2.0', method: 'notifications/recued/action-status', params: { action_ref: 'mcpact_a' } }, 'r1.9.2.mcpact_a');
    await pipe.waitFor('the notice', (line) => line.method === 'notifications/recued/action-status');

    // The server restarts: its door goes, and a new one opens.
    await first.door.close();
    const second = await openFakeDoor({ dbPath, legacyCursor: 'r1.20' });
    await until('the notice stream, again', () => second.legacyOpens.length === 1, 10_000);
    expect(second.legacyOpens).toEqual(['r1.9.2.mcpact_a']);
    await until('the log line', () => pipe.logs.includes("[recued mcp] receiving the server's notices again."));

    // A stream that heard nothing but its opening comes back with the opening's id.
    await second.door.close();
    const third = await openFakeDoor({ dbPath });
    await until('the notice stream, a third time', () => third.legacyOpens.length === 1, 10_000);
    expect(third.legacyOpens).toEqual(['r1.20']);
    await pipe.end();
  }, 30_000);

  it('answers a call whose event stream was cut before its answer', async () => {
    let progressed!: () => void;
    const progressSent = new Promise<void>((done) => { progressed = done; });
    const { door } = await openFakeDoor({
      onToolsCall: async (_message, sendProgress) => {
        sendProgress?.({ jsonrpc: '2.0', method: 'notifications/progress',
          params: { progressToken: 'p', progress: 1, message: 'working' } });
        progressed();
        return new Promise(() => undefined);
      },
    });
    const pipe = startPipe(door.path);
    pipe.send({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'work.search', arguments: {} } });
    await progressSent;
    await pipe.waitFor('progress', (line) => line.method === 'notifications/progress');
    // The server goes away in the middle of the call.
    await door.close();
    const cut = await pipe.waitFor("the cut call's answer", (line) => line.id === 7);
    expect(String((cut.error as { message: string }).message)).toContain('may have run');
    await pipe.end();
  });

  it('answers a line that is not JSON with a parse error', async () => {
    const { door } = await openFakeDoor();
    const input = new PassThrough();
    const output = new PassThrough();
    let text = '';
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => { text += chunk; });
    const done = runMcpLocalPipe({ endpoint: { kind: 'socket', path: door.path }, auth: { kind: 'bearer', bearer: KEY }, app: null, input, output, log: () => undefined });
    input.write('{not json\n');
    input.end();
    await done;
    expect(JSON.parse(text.trim())).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  });

  it('gives a 2026-07-28 request the headers the door checks, and carries its listen feed', async () => {
    const { door, reached, feedsClosed } = await openFakeDoor();
    const pipe = startPipe(door.path);
    pipe.send({ jsonrpc: '2.0', id: 'list', method: 'tools/list', params: { _meta: modernMeta } });
    const listed = await pipe.waitFor('tools/list answer', (line) => line.id === 'list');
    // A header the door did not like would be a 400 with MCP_HEADER_MISMATCH here.
    expect(listed).toMatchObject({ result: { tools: [{ name: 'work.search' }] } });
    expect(reached.some((message) => message.method === 'tools/list')).toBe(true);

    pipe.send({ jsonrpc: '2.0', id: 'feed', method: 'subscriptions/listen',
      params: { _meta: modernMeta, notifications: { toolsListChanged: true } } });
    await pipe.waitFor('feed acknowledgement', (line) => line.method === 'notifications/subscriptions/acknowledged');
    // The app cancels its feed: the pipe ends it, and the server's side closes.
    pipe.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'feed' } });
    await until('the feed to close', () => feedsClosed.includes('feed'));
    await pipe.end();
    expect(pipe.lines.some((line) => line.id === 'feed')).toBe(false);
  });

  it('answers a refused key with what to do, and says it once', async () => {
    const { door } = await openFakeDoor();
    const pipe = startPipe(door.path, { bearer: 'recued_not_this_one' });
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    pipe.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const refused = await pipe.waitFor('refusal', (line) => line.id === 1);
    expect(refused).toMatchObject({ error: { code: -32001 } });
    expect(String((refused.error as { message: string }).message)).toContain('refused this contract key');
    await pipe.waitFor('second refusal', (line) => line.id === 2);
    await pipe.end();
    expect(pipe.logs.filter((line) => line.includes('refused this contract key'))).toHaveLength(1);
  });

  it('sends a call again while the server restarts, and gives up after the window', async () => {
    const dbPath = join(realmDir(), 'realm.db');
    const path = localMcpDoorPath(dbPath);
    mkdirSync(dirname(path), { mode: 0o700 });
    const waiting = startPipe(path, { reachForMs: 5_000 });
    waiting.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await new Promise((tick) => setTimeout(tick, 400));
    expect(waiting.lines).toEqual([]);
    await openFakeDoor({ dbPath });
    await waiting.waitFor('answer once the server is back', (line) => line.id === 1);
    await waiting.end();

    const stopped = startPipe(join(dirname(path), 'nobody.mcp.sock'), { reachForMs: 300 });
    stopped.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const gaveUp = await stopped.waitFor('not-running answer', (line) => line.id === 1);
    expect(String((gaveUp.error as { message: string }).message)).toContain('Recued is not running');
    await stopped.end();
  });

  it('waits while the server is still starting', async () => {
    let state: LifecycleState = 'booting';
    const { door } = await openFakeDoor({ state: () => state });
    const pipe = startPipe(door.path, { reachForMs: 5_000 });
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await new Promise((tick) => setTimeout(tick, 400));
    expect(pipe.lines).toEqual([]);
    state = 'running';
    await pipe.waitFor('answer once running', (line) => line.id === 1 && line.result !== undefined);
    await pipe.end();
  });

  it('records the app a pipe names once an answer succeeds, and not for a refused key', async () => {
    const db = new Database(':memory:');
    try {
      const { door } = await openFakeDoor({ db });
      const refused = startPipe(door.path, { bearer: 'recued_not_this_one', app: 'refused-app' });
      refused.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      await refused.waitFor('refusal', (line) => line.id === 1);
      await refused.end();
      const pipe = startPipe(door.path, { app: 'claude-code' });
      pipe.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      await pipe.waitFor('initialize answer', (line) => line.id === 1);
      await pipe.end();
      const apps = createMcpAppKeyStore(db).list().map((row) => row.app);
      expect(apps).toContain('claude-code');
      expect(apps).not.toContain('refused-app');
    } finally {
      db.close();
    }
  });
});

describe('D-411 slice 5 — a start that cannot pipe says why, and exits', () => {
  it('refuses a key that is not a contract key, before it looks for a server', async () => {
    // A canonical CLI bearer is the owner with no contract at `/mcp` (D-228).
    const start = startMcp({ args: ['--mcp', '--db', realmDb()], env: { RECUED_MCP_TOKEN: 'tok_1.secret' } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const refused = await start.waitFor('the refusal', (line) => line.id === 1);
    expect(refused).toMatchObject({ error: { code: -32001 } });
    expect(start.messageOf(refused)).toContain('not a contract key');
    expect(await start.done).toBe(1);
    expect(start.logs.join('\n')).toContain('not a contract key');
    expect(start.logs.join('\n')).not.toContain('waiting');
  });

  it('says at once that there is no database, and makes none', async () => {
    const dbPath = join(realmDir(), 'realm.db');
    const start = startMcp({ args: ['--mcp', '--db', dbPath], env: { RECUED_MCP_TOKEN: KEY } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const refused = await start.waitFor('the refusal', (line) => line.id === 1);
    expect(start.messageOf(refused)).toContain(`There is no Recued database at ${dbPath}`);
    expect(await start.done).toBe(1);
    expect(existsSync(dbPath)).toBe(false);
  });

  it('waits a moment for a server that is not there, then says Recued is not running and how to start it', async () => {
    const start = startMcp({ args: ['--mcp', '--db', realmDb()], env: { RECUED_MCP_TOKEN: KEY }, waits: { graceMs: 400 } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const refused = await start.waitFor('the not-running answer', (line) => line.id === 1);
    expect(Date.now() - start.startedAt).toBeGreaterThanOrEqual(400);
    expect(refused).toMatchObject({ error: { code: -32000 } });
    expect(start.messageOf(refused)).toContain('Recued is not running on this computer');
    expect(start.messageOf(refused)).toContain('recued start');
    expect(await start.done).toBe(1);
    expect(start.logs.some((line) => line.startsWith("[recued mcp] waiting for Recued's MCP door"))).toBe(true);
  });

  it('waits the whole window while a server holds the realm, and pipes once its door opens', async () => {
    const dbPath = realmDb();
    const start = startMcp({
      args: ['--mcp', '--db', dbPath], env: { RECUED_MCP_TOKEN: KEY },
      serverState: () => 'running', waits: { graceMs: 100, expectedMs: 8_000 },
    });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    start.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await new Promise((tick) => setTimeout(tick, 600));
    expect(start.lines).toEqual([]);
    await openFakeDoor({ dbPath });
    await start.waitFor('tools/list answer', (line) => line.id === 2 && line.result !== undefined);
    start.end();
    expect(await start.done).toBe(0);
  });

  it('a server that began starting during the grace gets the whole window', async () => {
    const dbPath = realmDb();
    let state: 'running' | null = null;
    const start = startMcp({
      args: ['--mcp', '--db', dbPath], env: { RECUED_MCP_TOKEN: KEY },
      serverState: () => state, waits: { graceMs: 400, expectedMs: 8_000 },
    });
    start.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await new Promise((tick) => setTimeout(tick, 150));
    state = 'running';
    await new Promise((tick) => setTimeout(tick, 800));
    expect(start.lines).toEqual([]);
    await openFakeDoor({ dbPath });
    await start.waitFor('tools/list answer', (line) => line.id === 1 && line.result !== undefined);
    start.end();
    expect(await start.done).toBe(0);
  });

  it('says so when a server holds the realm but its door never answers, or an update runs', async () => {
    const running = startMcp({
      args: ['--mcp', '--db', realmDb()], env: { RECUED_MCP_TOKEN: KEY },
      serverState: () => 'running', waits: { graceMs: 100, expectedMs: 300 },
    });
    running.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const stuck = await running.waitFor('the answer', (line) => line.id === 1);
    expect(running.messageOf(stuck)).toContain('Recued is running, but its MCP door did not answer');
    expect(running.messageOf(stuck)).toContain('recued stop, then recued start');
    expect(await running.done).toBe(1);

    const updating = startMcp({
      args: ['--mcp', '--db', realmDb()], env: { RECUED_MCP_TOKEN: KEY },
      serverState: () => 'updating', waits: { graceMs: 100, expectedMs: 300 },
    });
    updating.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect(updating.messageOf(await updating.waitFor('the answer', (line) => line.id === 1)))
      .toContain('Recued is updating right now');
    expect(await updating.done).toBe(1);
  });

  it('refuses a door it cannot trust at once, and sends it nothing', async () => {
    const dbPath = realmDb();
    const path = localMcpDoorPath(dbPath);
    mkdirSync(dirname(path), { mode: 0o700 });
    chmodSync(dirname(path), 0o755);
    const received: string[] = [];
    const listener = createNetServer((socket) => { socket.on('data', (chunk) => { received.push(String(chunk)); }); });
    netServers.add(listener);
    await new Promise<void>((done) => { listener.listen(path, done); });
    const start = startMcp({ args: ['--mcp', '--db', dbPath], env: { RECUED_MCP_TOKEN: KEY }, waits: { graceMs: 5_000 } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const refused = await start.waitFor('the refusal', (line) => line.id === 1, 3_000);
    expect(Date.now() - start.startedAt).toBeLessThan(3_000);
    expect(start.messageOf(refused)).toContain('its folder is not private to this account');
    expect(start.messageOf(refused)).toContain('nothing was sent to it');
    expect(await start.done).toBe(1);
    expect(received).toEqual([]);
  });

  it('answers each request it is sent with why, never a notification, then closes stdin', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const lines = readLines(output);
    const logs: string[] = [];
    const done = refuseMcpStart({ message: 'Recued is not running.', code: -32000, input, output, log: (m) => { logs.push(m); }, waitMs: 3_000 });
    input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write('not json\n');
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'initialize', params: {} })}\n`);
    await done;
    await until('the answer', () => lines.length > 0);
    expect(lines).toEqual([{ jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'Recued is not running.' } }]);
    expect(logs).toEqual(['[recued mcp] Recued is not running.']);
    expect(input.destroyed).toBe(true);

    // An app that sends nothing is not waited for past the limit.
    const quiet = new PassThrough();
    const startedAt = Date.now();
    await refuseMcpStart({ message: 'x', code: -32000, input: quiet, output: new PassThrough(), log: () => undefined, waitMs: 200 });
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(quiet.destroyed).toBe(true);
  });
});

describe('D-411 — the real recued --mcp', () => {
  /** The real binary: `recued --mcp` with a contract key pipes to the door its
   *  `--db` names, and never opens that realm's database. */
  it('pipes to the door and opens no database', async () => {
    const { door, dbPath, reached } = await openFakeDoor();
    const child = spawn(process.execPath, [...await serverEntry(), '--mcp', '--db', dbPath, '--app', 'claude-code'], {
      cwd: root,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: join(root, 'backend/server/tsconfig.json'),
        RECUED_MCP_TOKEN: KEY,
        RECUED_LLM_API_KEY: '',
        RECUED_LLM_SLOT2_API_KEY: '',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (bytes) => { stdout += String(bytes); });
    child.stderr!.on('data', (bytes) => { stderr += String(bytes); });
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
    await until('two answers', () => stdout.split('\n').filter((line) => line.trim().length > 0).length >= 2, 90_000);
    child.stdin!.end();
    const exited = await new Promise<number | null>((done) => { child.once('exit', (code) => { done(code); }); });
    const answers = stdout.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(answers.find((line) => line.id === 2), stderr).toMatchObject({ result: { tools: [{ name: 'work.search' }] } });
    expect(stderr).toContain("using the running server's MCP door");
    // The pipe sends lines side by side, so the two may reach the door in either order.
    expect(reached.map((message) => message.method).sort()).toEqual(['initialize', 'tools/list']);
    expect(exited).toBe(0);
    // The copy opened the realm database; the pipe never does.
    expect(untouched(dbPath)).toBe(true);
  }, 120_000);

  /** ⛔ D-411 slice 5 — with no server there is no copy to start: the real binary
   *  says so to the app, keeps stdout to JSON-RPC, and exits non-zero. */
  it('with no server, answers the app that Recued is not running, and exits 1', async () => {
    const dbPath = realmDb();
    const child = spawn(process.execPath, [...await serverEntry(), '--mcp', '--db', dbPath], {
      cwd: root,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: join(root, 'backend/server/tsconfig.json'),
        RECUED_MCP_TOKEN: KEY,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (bytes) => { stdout += String(bytes); });
    child.stderr!.on('data', (bytes) => { stderr += String(bytes); });
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    // stdin stays open, as an app keeps it: the start must end on its own.
    const exited = await new Promise<number | null>((done) => { child.once('exit', (code) => { done(code); }); });
    const lines = stdout.split('\n').filter((line) => line.trim().length > 0);
    expect(lines.map((line) => JSON.parse(line) as unknown), stderr).toEqual([{
      jsonrpc: '2.0', id: 1, error: { code: -32000, message: expect.stringContaining('Recued is not running on this computer') },
    }]);
    expect(stderr).toContain('Recued is not running on this computer');
    expect(stderr).toContain('recued start');
    expect(exited).toBe(1);
    expect(untouched(dbPath)).toBe(true);
  }, 120_000);
});

/** One raw request to a door, for what the pipe never sends. */
const rawRequest = (socketPath: string, input: {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: Record<string, unknown> }> => new Promise((resolve, reject) => {
  const req = httpRequest({ socketPath, method: input.method, path: input.path, agent: false, headers: input.headers ?? {} });
  req.once('error', reject);
  req.once('response', (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => { text += chunk; });
    res.once('end', () => {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
      resolve({ status: res.statusCode ?? 0, body });
    });
  });
  req.end(input.body);
});

describe('D-411 slice 2 — a start with no key of its own runs under the key saved for its app', () => {
  /** A door holding saved keys (D-334 rows), of which `active` still work. */
  const withSavedKeys = async (rows: Array<[app: string, token_id: string]>, active: string[]) => {
    const db = new Database(':memory:');
    const keys = createMcpAppKeyStore(db);
    for (const [app, token_id] of rows) keys.save(app, token_id, 1_000);
    const opened = await openFakeDoor({ db, activeSavedIds: new Set(active) });
    return { ...opened, db, keys };
  };

  it("names the app's own saved key, else the one for every app", async () => {
    const { door, db } = await withSavedKeys([['claude-desktop', 'tok-app'], ['*', 'tok-every']], ['tok-app', 'tok-every']);
    expect(await savedKeyAtDoor({ kind: 'socket', path: door.path }, 'claude-desktop')).toEqual({ ok: true, token_id: 'tok-app', for: 'app' });
    expect(await savedKeyAtDoor({ kind: 'socket', path: door.path }, 'codex')).toEqual({ ok: true, token_id: 'tok-every', for: 'every_app' });
    expect(await savedKeyAtDoor({ kind: 'socket', path: door.path }, null)).toEqual({ ok: true, token_id: 'tok-every', for: 'every_app' });
    await door.close();
    db.close();
  });

  it('says why when nothing is saved, and never swaps a revoked key for the one for every app', async () => {
    // The app's own key is revoked: D-334 never falls back to the key for every app.
    const revoked = await withSavedKeys([['claude-desktop', 'tok-revoked'], ['*', 'tok-every']], ['tok-every']);
    expect(await savedKeyAtDoor({ kind: 'socket', path: revoked.door.path }, 'claude-desktop')).toEqual({
      ok: false, message: expect.stringContaining('The contract key saved for this app is revoked or no longer on this server'),
    });
    const why = await rawRequest(revoked.door.path, {
      method: 'GET', path: LOCAL_MCP_SAVED_KEY_PATH, headers: { 'x-recued-mcp-app': 'claude-desktop' },
    });
    expect(why.status).toBe(404);
    expect(why.body).toMatchObject({ error: { code: 'saved_key_unusable' } });
    expect(await savedKeyAtDoor({ kind: 'socket', path: revoked.door.path }, 'codex')).toEqual({ ok: true, token_id: 'tok-every', for: 'every_app' });

    const empty = await withSavedKeys([], []);
    expect(await savedKeyAtDoor({ kind: 'socket', path: empty.door.path }, 'codex')).toEqual({
      ok: false, message: expect.stringContaining('No contract key is saved for this app (codex)'),
    });
    const none = await rawRequest(empty.door.path, {
      method: 'GET', path: LOCAL_MCP_SAVED_KEY_PATH, headers: { 'x-recued-mcp-app': 'codex' },
    });
    expect(none.body).toMatchObject({ error: { code: 'no_saved_key' } });
    expect(String((none.body.error as { message: string }).message)).toContain('recued mcp-key set');
    await revoked.door.close();
    await empty.door.close();
    revoked.db.close();
    empty.db.close();
  });

  it('a door without saved-key support says so', async () => {
    const { door } = await openFakeDoor();
    expect(await savedKeyAtDoor({ kind: 'socket', path: door.path }, 'codex')).toEqual({
      ok: false, message: 'This server does not serve saved keys on its local door.',
    });
  });

  it('pipes under the saved key, and stops using it the moment the owner changes it', async () => {
    const { door, db, keys, tokens } = await withSavedKeys([['claude-desktop', 'tok-app']], ['tok-app', 'tok-new']);
    const pipe = startPipe(door.path, { auth: { kind: 'saved', tokenId: 'tok-app' }, app: 'claude-desktop' });
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await pipe.waitFor('tools/list answer', (line) => line.id === 1 && line.result !== undefined);
    expect(tokens).toEqual([`${SAVED}tok-app`]);

    // The owner saves a different key: the running start does not silently adopt it.
    keys.save('claude-desktop', 'tok-new', 2_000);
    pipe.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const changed = await pipe.waitFor('refusal', (line) => line.id === 2);
    expect(changed).toMatchObject({ error: { code: -32001 } });
    expect(String((changed.error as { message: string }).message)).toContain('Restart the app');
    expect(tokens).toEqual([`${SAVED}tok-app`]);
    await pipe.end();
    await door.close();
    db.close();
  });

  it("refuses a saved key's principal that a client sends itself", async () => {
    const { door, db, reached } = await withSavedKeys([['claude-desktop', 'tok-app']], ['tok-app']);
    const forged = await rawRequest(door.path, {
      method: 'POST',
      path: '/mcp',
      headers: { authorization: `Bearer ${SAVED}tok-app`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(forged.status).toBe(401);
    expect(reached).toEqual([]);
    await door.close();
    db.close();
  });

  /** ⛔ D-411 slice 5 — the copy recorded every start, and that list is how an
   *  app that cannot pass a key gets one (`recued mcp-key set` offers it). */
  it('a start with no working saved key is told what to do, and its app is still listed', async () => {
    const { db, dbPath } = await withSavedKeys([], []);
    // An empty RECUED_MCP_TOKEN is no key (D-334).
    const start = startMcp({ args: ['--mcp', '--db', dbPath, '--app', 'codex'], env: { RECUED_MCP_TOKEN: '' } });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const refused = await start.waitFor('the refusal', (line) => line.id === 1);
    expect(refused).toMatchObject({ error: { code: -32001 } });
    expect(start.messageOf(refused)).toContain('No contract key is saved for this app (codex)');
    expect(start.messageOf(refused)).toContain('recued mcp-key set');
    expect(await start.done).toBe(1);
    expect(createMcpAppKeyStore(db).list().map((row) => row.app)).toContain('codex');
    db.close();
  });

  it('a lookup without the start header, or without an app, lists nothing', async () => {
    const { db, door } = await withSavedKeys([], []);
    await rawRequest(door.path, { method: 'GET', path: LOCAL_MCP_SAVED_KEY_PATH, headers: { 'x-recued-mcp-app': 'probe' } });
    expect(await savedKeyAtDoor({ kind: 'socket', path: door.path }, null)).toMatchObject({ ok: false });
    expect(createMcpAppKeyStore(db).list().map((row) => row.app)).toEqual([]);
    db.close();
  });

  /** The real binary: no key of its own, an app name, and a key the owner saved for it. */
  it('the real recued --mcp with no key pipes under the key saved for its app', async () => {
    const { door, dbPath, db, reached, tokens } = await withSavedKeys([['claude-desktop', 'tok-app']], ['tok-app']);
    const child = spawn(process.execPath, [...await serverEntry(), '--mcp', '--db', dbPath, '--app', 'claude-desktop'], {
      cwd: root,
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: join(root, 'backend/server/tsconfig.json'),
        RECUED_MCP_TOKEN: '',
        RECUED_LLM_API_KEY: '',
        RECUED_LLM_SLOT2_API_KEY: '',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout!.on('data', (bytes) => { stdout += String(bytes); });
    child.stderr!.on('data', (bytes) => { stderr += String(bytes); });
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    await until('the initialize answer', () => stdout.includes('"id":1'), 90_000);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })}\n`);
    await until('the tools/list answer', () => stdout.includes('"id":2'), 90_000);
    child.stdin!.end();
    const exited = await new Promise<number | null>((done) => { child.once('exit', (code) => { done(code); }); });
    const answers = stdout.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(answers.find((line) => line.id === 2), stderr).toMatchObject({ result: { tools: [{ name: 'work.search' }] } });
    expect(stderr).toContain('with the key saved for this app');
    expect(reached.map((message) => message.method)).toEqual(['initialize', 'tools/list']);
    expect(new Set(tokens)).toEqual(new Set([`${SAVED}tok-app`]));
    expect(exited).toBe(0);
    expect(untouched(dbPath)).toBe(true);
    await door.close();
    db.close();
  }, 120_000);
});

/** ⛔ D-411 slice 4 — the Windows door. Node cannot make a named pipe the owner's
 *  alone, and its name is public, so every connection starts with the server
 *  proving it knows the secret its record holds (`local-mcp-door-handshake.ts`).
 *  Run here on a Unix socket standing in for the pipe; the named pipe itself was
 *  checked on Windows (D-411 §8). */
describe('D-411 slice 4 — the Windows door proves itself before the pipe sends anything', () => {
  const windowsDoor = async () => {
    const dir = realmDir();
    const env = { LOCALAPPDATA: join(dir, 'appdata') };
    mkdirSync(join(dir, 'realm'));
    const dbPath = realmDb(join(dir, 'realm'));
    const pipe = join(dir, 'p.sock');
    const opened = await openFakeDoor({ dbPath, platform: 'win32', env, pipeName: () => pipe });
    const recordPath = localMcpDoorRecordPath(dbPath, env);
    return { ...opened, dir, env, pipe, recordPath, endpoint: { kind: 'pipe', recordPath } as const };
  };

  /** A program under another account at the published pipe name: it cannot read
   *  the record, so its proof is wrong, and it keeps whatever it is sent. */
  const squatAt = async (path: string) => {
    const received: string[] = [];
    const squatter = createNetServer((socket) => {
      socket.on('error', () => undefined);
      socket.on('data', (chunk) => {
        received.push(String(chunk));
        socket.write('RECUED-DOOR/1 not-the-proof\n');
      });
    });
    netServers.add(squatter);
    await new Promise<void>((done) => { squatter.listen(path, done); });
    return received;
  };

  it("publishes its door in the user's profile, not in the realm's folder", async () => {
    const { door, dir, env, pipe, recordPath } = await windowsDoor();
    expect(door.path).toBe(pipe);
    expect(recordPath.startsWith(join(env.LOCALAPPDATA, 'recued', 'run'))).toBe(true);
    expect(readLocalMcpDoorRecord(recordPath)).toMatchObject({ v: 1, pipe, pid: process.pid });
    expect(readdirSync(join(dir, 'realm'))).not.toContain('run');
    // One file per realm, whatever the case of its path.
    expect(localMcpDoorRecordPath('C:\\Realm\\Server.db', env)).toBe(localMcpDoorRecordPath('c:\\realm\\server.db', env));
  });

  it('carries a session once the door has proved itself', async () => {
    const { endpoint } = await windowsDoor();
    expect(await localMcpDoorProblem(endpoint)).toBeNull();
    const pipe = startPipe(endpoint);
    pipe.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    pipe.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await pipe.waitFor('tools/list answer', (line) => line.id === 2 && line.result !== undefined);
    await pipe.end();
  });

  it('refuses a squatter at the published name, and sends it nothing but a nonce', async () => {
    const { door, pipe, recordPath, endpoint, dbPath, env } = await windowsDoor();
    // The server stops (a restart, an update): its record stays behind, and
    // another program takes the pipe name before the server is back.
    const kept = `${recordPath}.kept`;
    copyFileSync(recordPath, kept);
    await door.close();
    copyFileSync(kept, recordPath);
    const received = await squatAt(pipe);

    expect(await localMcpDoorProblem(endpoint)).toMatch(/cannot prove/);
    const start = startMcp({ args: ['--mcp', '--db', dbPath], env: { ...env, RECUED_MCP_TOKEN: KEY }, platform: 'win32' });
    start.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const said = start.messageOf(await start.waitFor('the refusal', (line) => line.id === 1));
    expect(said).toContain('cannot prove');
    expect(said).toContain('Nothing was sent to it.');
    expect(await start.done).toBe(1);

    const call = startPipe(endpoint, { reachForMs: 300 });
    call.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const refused = await call.waitFor('the refusal', (line) => line.id === 1);
    expect(String((refused.error as { message: string }).message)).toContain('nothing was sent to it');
    await call.end();
    // Only hellos reached it: no key, no request.
    expect(received.length).toBeGreaterThan(0);
    expect(received.every((chunk) => /^RECUED-DOOR\/1 [A-Za-z0-9_-]+\n$/.test(chunk))).toBe(true);
    expect(received.join('')).not.toContain(KEY);
  });

  it('a record a stopped server left reads as not running', async () => {
    const { door, recordPath, endpoint } = await windowsDoor();
    const kept = `${recordPath}.kept`;
    copyFileSync(recordPath, kept);
    await door.close();
    expect(existsSync(recordPath)).toBe(false);
    copyFileSync(kept, recordPath);
    expect(await localMcpDoorProblem(endpoint)).toMatch(/does not answer/);
    const call = startPipe(endpoint, { reachForMs: 300 });
    call.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const refused = await call.waitFor('the not-running answer', (line) => line.id === 1);
    expect(String((refused.error as { message: string }).message)).toContain('Recued is not running');
    await call.end();
  });

  it("a second server on the realm keeps the first one's door; a stale record is replaced", async () => {
    const first = await windowsDoor();
    const second = await openLocalMcpDoor({
      dbPath: first.dbPath, platform: 'win32', env: first.env, pipeName: () => join(first.dir, 'p2.sock'),
      mcpHttpDeps: { verifier: () => true, dispatch: async () => null }, log: () => undefined,
    });
    expect(second).toBeNull();
    expect(readLocalMcpDoorRecord(first.recordPath)?.pipe).toBe(first.pipe);

    const kept = `${first.recordPath}.kept`;
    copyFileSync(first.recordPath, kept);
    await first.door.close();
    copyFileSync(kept, first.recordPath);
    const third = await openLocalMcpDoor({
      dbPath: first.dbPath, platform: 'win32', env: first.env, pipeName: () => join(first.dir, 'p3.sock'),
      mcpHttpDeps: { verifier: () => true, dispatch: async () => null }, log: () => undefined,
    });
    expect(third).not.toBeNull();
    doors.push(third!);
    expect(readLocalMcpDoorRecord(first.recordPath)?.pipe).toBe(join(first.dir, 'p3.sock'));
  });

  /** ⛔ Found by this test: the hello reader put the bytes after the first line
   *  back on the stream while its listener was attached, which re-emitted them to
   *  itself forever and froze the whole process, for any packet of two lines. */
  it('closes a connection that skips the proof, before it reaches the MCP handler, and keeps serving', async () => {
    const { pipe, reached, endpoint } = await windowsDoor();
    const socket = netConnect(pipe);
    const closed = new Promise<void>((done) => { socket.once('close', () => { done(); }); });
    socket.on('error', () => undefined);
    socket.write('POST /mcp HTTP/1.1\r\nhost: x\r\ncontent-length: 2\r\n\r\n{}');
    await closed;
    expect(reached).toEqual([]);
    // The door still answers: nothing froze.
    const session = startPipe(endpoint);
    session.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    await session.waitFor('tools/list answer', (line) => line.id === 1 && line.result !== undefined);
    await session.end();
  });

  it('serves a client that sends its hello and its request in one packet', async () => {
    const { pipe, recordPath } = await windowsDoor();
    const record = readLocalMcpDoorRecord(recordPath)!;
    const { localMcpDoorProof } = await import('../local-mcp-door-handshake.js');
    const nonce = 'n'.repeat(32);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const socket = netConnect(pipe);
    socket.on('error', () => undefined);
    let text = '';
    socket.on('data', (chunk) => { text += String(chunk); });
    const ended = new Promise<void>((done) => { socket.once('close', () => { done(); }); });
    socket.write(`RECUED-DOOR/1 ${nonce}\nPOST /mcp HTTP/1.1\r\nhost: door\r\nauthorization: Bearer ${KEY}\r\n`
      + `content-type: application/json\r\nconnection: close\r\ncontent-length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`);
    await ended;
    const [proofLine, ...http] = text.split('\n');
    expect(proofLine).toBe(`RECUED-DOOR/1 ${localMcpDoorProof(record, nonce)}`);
    expect(http.join('\n')).toMatch(/^HTTP\/1\.1 200/);
    expect(http.join('\n')).toContain('work.search');
  });
});
