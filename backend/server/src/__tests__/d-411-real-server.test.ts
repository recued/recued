/** D-411 against a REAL server: the real `recued serve`, the real `recued --mcp`
 *  and the real `recued mcp-key`, one boot sequence.
 *
 *  ⛔⛔ WHY THIS EXISTS. Until slice 5 deleted it, `recued --mcp` with no server
 *  started its own copy of the server, and three tests drove that copy: an
 *  app running under the key its owner saved (`bin-router.test.ts`), a tokened
 *  start's composed catalog (`bin-router.test.ts`), and a held write that
 *  survives a restart and is announced when the owner approves it
 *  (`mcp-async-actions-live-drive.test.ts`). Each is now a property of the
 *  server's own door reached through the pipe, so each is driven here, through
 *  the same boot the owner runs:
 *
 *    seed an owner → boot, enrol, reboot → mint a contract and its key
 *    → an app with no key starts: refused, told what to do, and LISTED
 *    → `recued mcp-key list` shows it; `recued mcp-key set` saves the key
 *    → the app starts again: it pipes under the saved key, sees the contract's
 *      catalog (Recued's own tools and registry tools, nothing ungranted)
 *    → a write is held for the owner → the SERVER RESTARTS under the pipe
 *    → the owner approves AT ONCE, before the pipe's notice stream is back
 *    → a client that left before the restart comes back with `Last-Event-ID`
 *      and is told the write completed (the notice would have been lost)
 *    → the pipe is told it completed too, and gets its exact result.
 *
 *  The door's mechanics (refusals, waits, the socket's checks) are in
 *  `d-411-local-mcp-door.test.ts`, over a stand-in dispatch. */
import { afterEach, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type ClientRequest } from 'node:http';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { generateRecoveryKey } from '@recued/crypto';
import { openDatabase } from '../open-database.js';
import { createClientTokenStore } from '../pairing/client-tokens.js';
import { localMcpDoorPath } from '../local-mcp-door-path.js';
import { createSseReader } from '../mcp-local-pipe.js';
import { serverEntry } from './helpers/server-bundle.js';

const root = resolve(import.meta.dirname, '../../../..');
const tsconfig = join(root, 'backend/server/tsconfig.json');

/** One boot's bound, below the case's: a starved boot must fail with its own log
 *  (`d-261-boot.test.ts` measured 240 s under full-suite contention). */
const BOOT_MS = 240_000;
/** Three boots, and everything between them. */
const CASE_MS = 3 * BOOT_MS + 180_000;

const children = new Set<ChildProcess>();
const sockets = new Set<WebSocket>();
const dirs: string[] = [];

const stop = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const ended = new Promise<void>((done) => { child.once('exit', () => { done(); }); });
  child.kill('SIGTERM');
  const force = setTimeout(() => { child.kill('SIGKILL'); }, 4_000);
  await ended;
  clearTimeout(force);
  children.delete(child);
};
afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  sockets.clear();
  await Promise.all([...children].map(stop));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

/** The install this realm's server and commands share: its own update lease, so
 *  no boot here contends with another test's (`d-261-boot.test.ts`). */
const installEnv = (dir: string): NodeJS.ProcessEnv => ({
  ...process.env,
  TSX_TSCONFIG_PATH: tsconfig,
  RECUED_LLM_API_KEY: '',
  RECUED_LLM_SLOT2_API_KEY: '',
  RECUED_DISTRIBUTION_CHANNEL: 'docker-thin',
  RECUED_BIN_DIR: join(dir, 'bin'),
});

const rpc = <T>(socket: WebSocket, method: string, args: unknown = {}): Promise<T> => new Promise((ok, no) => {
  const request_id = randomUUID();
  const timer = setTimeout(() => { socket.off('message', receive); no(new Error(`RPC timed out: ${method}`)); }, 60_000);
  const receive = (bytes: import('ws').RawData): void => {
    const response = JSON.parse(bytes.toString()) as { request_id?: string; error?: { code: string; message: string }; result?: unknown };
    if (response.request_id !== request_id) return;
    clearTimeout(timer);
    socket.off('message', receive);
    if (response.error) no(new Error(`${method}: ${response.error.code}: ${response.error.message}`));
    else ok(response.result as T);
  };
  socket.on('message', receive);
  socket.send(JSON.stringify({ type: 'rpc', request_id, method, args }));
});

/** `recued serve` on the realm, and an owner's socket once its LAN listener is bound. */
const boot = async (dir: string, bearer: string): Promise<{ child: ChildProcess; socket: WebSocket; log: () => string }> => {
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const child = spawn(process.execPath, [...await serverEntry(), 'serve',
    '--db', join(dir, 'realm.db'), '--config', join(dir, 'config.toml'), '--port', '0'], {
    cwd: root, env: installEnv(dir), stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let output = '';
  child.stdout!.on('data', (bytes) => { output += String(bytes); });
  child.stderr!.on('data', (bytes) => { output += String(bytes); });
  // The boot banner holds a pairing code: never quote it.
  const log = (): string => output.split('\n').filter((line) => !line.includes('Pairing code')).slice(-60).join('\n');
  const port = await new Promise<number>((ready, fail) => {
    const timer = setTimeout(() => { clearInterval(poll); fail(new Error(`boot timed out:\n${log()}`)); }, BOOT_MS);
    const poll = setInterval(() => {
      const bound = [...output.matchAll(/\[listener\] path listener bound\s*\{([^}]{1,1000})\}/g)]
        .find((match) => /\blistener:\s*['"]lan['"]/.test(match[1]!));
      const actual = Number(/\bport:\s*(\d+)/.exec(bound?.[1] ?? '')?.[1]);
      if (Number.isSafeInteger(actual) && actual > 0 && actual <= 65_535) {
        clearTimeout(timer); clearInterval(poll); ready(actual);
      } else if (child.exitCode !== null) {
        clearTimeout(timer); clearInterval(poll); fail(new Error(`boot exited:\n${log()}`));
      }
    }, 25);
  });
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/ws`, { headers: { Authorization: `Bearer ${bearer}` } });
  sockets.add(socket);
  await new Promise<void>((ready, fail) => { socket.once('open', () => { ready(); }); socket.once('error', fail); });
  return { child, socket, log };
};

type Line = Record<string, unknown>;

/** A real `recued --mcp`, as an app starts it: stdin stays open until `end`. */
const startMcp = async (dir: string, env: NodeJS.ProcessEnv) => {
  const child = spawn(process.execPath, [...await serverEntry(), '--mcp', '--db', join(dir, 'realm.db')], {
    cwd: root, env: { ...installEnv(dir), ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.add(child);
  const lines: Line[] = [];
  let buffer = '';
  let stderr = '';
  let exit: number | null | undefined;
  child.once('exit', (code) => { exit = code; });
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      // ⛔ stdout is the MCP stream: a line that is not JSON-RPC fails the drive.
      if (line.length > 0) lines.push(JSON.parse(line) as Line);
    }
  });
  child.stderr!.on('data', (bytes) => { stderr += String(bytes); });
  const why = (what: string): string =>
    `${what} (${exit === undefined ? 'still running' : `exited ${String(exit)}`})\n--- stderr ---\n${stderr.slice(-3_000)}`;
  const waitFor = async (what: string, test: (line: Line) => boolean, ms = 60_000): Promise<Line> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = lines.find(test);
      if (hit !== undefined) return hit;
      if (exit !== undefined || Date.now() > deadline) throw new Error(why(`no ${what}`));
      await sleep(25);
    }
  };
  const waitForStderr = async (text: string, ms = 60_000): Promise<void> => {
    const deadline = Date.now() + ms;
    while (!stderr.includes(text)) {
      if (exit !== undefined || Date.now() > deadline) throw new Error(why(`stderr never said ${JSON.stringify(text)}`));
      await sleep(25);
    }
  };
  let nextId = 1;
  const request = async (method: string, params: unknown = {}, ms = 60_000): Promise<Line> => {
    const id = nextId;
    nextId += 1;
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return waitFor(`answer to ${method}`, (line) => line.id === id, ms);
  };
  const notify = (method: string): void => { child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`); };
  const exited = async (): Promise<number | null> => {
    if (exit !== undefined) return exit;
    return new Promise((done) => { child.once('exit', (code) => { done(code); }); });
  };
  const end = async (): Promise<number | null> => { child.stdin!.end(); return exited(); };
  return { lines, request, notify, waitFor, waitForStderr, exited, end, stderr: () => stderr, running: () => exit === undefined };
};

/** `recued mcp-key …` against the same realm and install. */
const mcpKey = async (dir: string, args: string[], input = '') => {
  const run = spawnSync(process.execPath, [...await serverEntry(), 'mcp-key', ...args, '--db', join(dir, 'realm.db')], {
    cwd: root, env: installEnv(dir), input, encoding: 'utf8', timeout: 120_000,
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
};

/** A 2025-era `GET /mcp` stream on the realm's local door, as an HTTP client
 *  holds one: every event it carries, with its id. */
const openDoorStream = (dbPath: string, key: string, lastEventId?: string) => new Promise<{
  events: Array<{ event: string; data: string; id?: string }>;
  close: () => void;
}>((ok, no) => {
  const req: ClientRequest = httpRequest({
    socketPath: localMcpDoorPath(dbPath),
    method: 'GET',
    path: '/mcp',
    headers: {
      authorization: `Bearer ${key}`,
      accept: 'text/event-stream',
      ...(lastEventId !== undefined ? { 'last-event-id': lastEventId } : {}),
    },
  });
  req.once('error', no);
  req.once('response', (res) => {
    if (res.statusCode !== 200) { res.resume(); no(new Error(`GET /mcp answered ${String(res.statusCode)}`)); return; }
    const events: Array<{ event: string; data: string; id?: string }> = [];
    res.setEncoding('utf8');
    const read = createSseReader((event) => { events.push(event); });
    res.on('data', (chunk: string) => { read(chunk); });
    res.on('error', () => undefined);
    ok({ events, close: () => { req.destroy(); } });
  });
  req.end();
});

const waitUntil = async (what: string, test: () => boolean, ms = 60_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
};

const textOf = (answer: Line): string => {
  const result = answer.result as { content?: Array<{ text?: string }>; structuredContent?: unknown } | undefined;
  return `${(result?.content ?? []).map((part) => part.text ?? '').join('\n')} ${JSON.stringify(result?.structuredContent ?? '')}`;
};

it('an app is given a key, runs the contract through the pipe, and hears a held write finish across a server restart', async () => {
  // ⚠ A short folder: the OS temp folder is long enough on a Mac that the realm's
  // socket would move to the real `~/.recued/run` (`localMcpDoorPath`).
  const dir = mkdtempSync('/tmp/d411-real-');
  dirs.push(dir);
  writeFileSync(join(dir, 'config.toml'), '');
  // An owner's client, seeded before the first boot as `d-261-boot.test.ts` does.
  let owner: string;
  const seed = await openDatabase(join(dir, 'realm.db'));
  try {
    const token = await createClientTokenStore(seed, { argon2_params: { t: 1, m: 8, p: 1 } })
      .issue({ client_kind: 'webclient', metadata: { instance_id: 'd411-owner' } });
    owner = `${token.token_id}.${token.bearer}`;
  } finally { seed.close(); }
  const enrol = await boot(dir, owner);
  await rpc(enrol.socket, 'pair.registerRecoveryKey', { recoveryKey: generateRecoveryKey().mnemonic });
  enrol.socket.terminate();
  await stop(enrol.child);
  let server = await boot(dir, owner);

  // A contract granting a read and a write, and its key.
  const contract = await rpc<{ contract_id: string }>(server.socket, 'collection.contract.mintContract',
    { display_name: 'D-411 drive', scope: {}, key_authority: 'contract' });
  const issued = await rpc<{ bearer_plaintext: string }>(server.socket, 'chat.inbound_token.issue',
    { label: 'D-411 drive', contract_id: contract.contract_id, grants: {}, concurrency_tier: 5, chat_mode: null });
  for (const entry_key of ['primitive.work.search', 'primitive.work.create', 'core.work-entity.read', 'data.note', 'core.work-entity.note.create']) {
    await rpc(server.socket, 'contract.grant.write', { contract_id: contract.contract_id, entry_key, granted: true });
  }
  const key = issued.bearer_plaintext;

  // ── an app that cannot pass a key (Codex hands a plugin only PLUGIN_DATA) ──
  const appFolder = join(dir, 'codex-plugin-data');
  mkdirSync(appFolder);
  const appEnv = { PLUGIN_DATA: appFolder, RECUED_MCP_TOKEN: '' };
  const unkeyed = await startMcp(dir, appEnv);
  const refused = await unkeyed.request('initialize', {});
  const refusal = String((refused.error as { message?: string } | undefined)?.message);
  expect(refusal, unkeyed.stderr()).toContain('No contract key is saved for this app (');
  expect(refusal).toContain('codex-plugin-data');
  expect(refusal).toContain('recued mcp-key set');
  expect(await unkeyed.exited()).toBe(1);

  // ⛔ The refused start is what puts the app in the list `set` offers.
  const listed = await mcpKey(dir, ['list']);
  expect(listed.status, listed.out).toBe(0);
  expect(listed.out).toContain('codex-plugin-data');
  const saved = await mcpKey(dir, ['set', '--app', appFolder], `${key}\n`);
  expect(saved.status, saved.out).toBe(0);
  expect(saved.out).toContain('now uses contract "D-411 drive"');
  expect(`${listed.out}${saved.out}`).not.toContain(key);

  // ── the app starts again: the pipe, under the key saved for it ──
  const app = await startMcp(dir, appEnv);
  const init = await app.request('initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'd411-drive', version: '1' },
  });
  expect(app.stderr()).toContain("using the running server's MCP door");
  expect(app.stderr()).toContain('with the key saved for this app');
  // D-411 slice 3: a 2025-era handshake is told the action notices exist.
  expect((init.result as { capabilities?: { experimental?: Record<string, { notificationMethod?: string }> } })
    .capabilities?.experimental?.['com.recued/async-actions']?.notificationMethod).toBe('notifications/recued/action-status');
  app.notify('notifications/initialized');
  await app.waitForStderr("receiving the server's notices.");

  // The contract's catalog: registry tools and Recued's own, and nothing ungranted.
  const list = await app.request('tools/list', {});
  const names = ((list.result as { tools?: Array<{ name: string }> }).tools ?? []).map((tool) => tool.name);
  expect(names).toContain('work.search');
  expect(names).toContain('work.create');
  expect(names.some((name) => name.startsWith('recued_')), names.join(', ')).toBe(true);
  expect(names).not.toContain('recipe.run');

  // ── a write is held for the owner ──
  const created = await app.request('tools/call', {
    name: 'work.create', arguments: { kind: 'note', title: 'D-411 drive note', body: 'Written through the pipe.' },
  });
  const createdText = textOf(created);
  const actionRef = (createdText.match(/"?action_ref"?\s*[:=]\s*\\?"([^"\\]+)/) ?? [])[1];
  expect(createdText).toContain('awaiting_approval');
  expect(actionRef, createdText).toBeDefined();

  // An HTTP client's 2025-era stream on the door: it hears the opening's id, and goes.
  const dbPath = join(dir, 'realm.db');
  const before = await openDoorStream(dbPath, key);
  await waitUntil('the opening', () => before.events.some((event) => event.event === 'endpoint'));
  const heardTo = before.events.find((event) => event.event === 'endpoint')!.id;
  expect(heardTo).toMatch(/^r1\.\d+$/);
  before.close();

  // ── the server restarts under the running pipe ──
  server.socket.terminate();
  await stop(server.child);
  server = await boot(dir, owner);
  expect(app.running(), app.stderr()).toBe(true);

  // ── the owner approves it at once: the pipe's notice stream may not be back ──
  const asks = JSON.stringify(await rpc(server.socket, 'notification.pending_asks', {}));
  const askIds = [...asks.matchAll(/"ask_id":"([^"]+)"/g)].map((match) => match[1]!);
  expect(askIds.length, asks.slice(0, 500)).toBeGreaterThanOrEqual(1);
  await rpc(server.socket, 'notification.submitAnswer', { ask_id: askIds[askIds.length - 1], option_id: 'approve' });
  let settledText = '';
  for (let i = 0; i < 120 && !/"status":"completed"/.test(settledText); i += 1) {
    settledText = textOf(await app.request('tools/call', { name: 'recued_actionStatus', arguments: { action_ref: actionRef } }));
    if (!/"status":"completed"/.test(settledText)) await sleep(250);
  }
  expect(settledText).toContain('"status":"completed"');

  // ⛔⛔ The client that left before the restart comes back naming what it heard
  // last, and is told the write completed: the store, not a stream, remembered.
  const after = await openDoorStream(dbPath, key, heardTo);
  const frames = () => after.events.filter((event) => event.event === 'message')
    .map((event) => ({ id: event.id, message: JSON.parse(event.data) as Line }));
  await waitUntil('the missed notice', () => frames().some(({ message }) => message.method === 'notifications/recued/action-status'));
  const missed = frames().find(({ message }) => message.method === 'notifications/recued/action-status')!;
  expect(missed.message.params).toMatchObject({ action_ref: actionRef, status: 'completed', terminal: true });
  expect(missed.id).toMatch(new RegExp(`^r1\\.\\d+\\.\\d+\\.${actionRef!}$`));
  // …after being told the tool list may have changed while it was away.
  expect(frames()[0]!.message.method).toBe('notifications/tools/list_changed');
  after.close();

  // The pipe is told it finished, on its stream, live or when the stream came back…
  const notice = await app.waitFor('the terminal action notice', (line) => line.method === 'notifications/recued/action-status'
    && (line.params as { action_ref?: string } | undefined)?.action_ref === actionRef
    && (line.params as { terminal?: boolean }).terminal === true, 120_000);
  expect(notice.params).toMatchObject({ action_ref: actionRef, status: 'completed', terminal: true });
  await app.waitForStderr("receiving the server's notices again.", 120_000);
  // …and asks for the exact result, which the restart did not lose.
  const status = await app.request('tools/call', { name: 'recued_actionStatus', arguments: { action_ref: actionRef } });
  expect((status.result as { structuredContent?: Record<string, unknown> }).structuredContent)
    .toMatchObject({ action_ref: actionRef, status: 'completed', terminal: true });
  const found = await app.request('tools/call', { name: 'work.search', arguments: { kind: 'note', query: 'D-411 drive note' } });
  expect(textOf(found)).toContain('D-411 drive note');

  expect(await app.end()).toBe(0);
  expect(app.stderr()).not.toContain(key);
}, CASE_MS);
