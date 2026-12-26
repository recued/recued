/** D-418 — a local MCP server's program: how long it has to start, and what the owner is told when it could not be read. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ConnectionAuth } from '@recued/contracts';
import type { StdioSpawn } from '@recued/ingredients';
import {
  firstMintGeneratedPack,
  handleConnectionEnroll,
  handleConnectionProbe,
  makeConnectionHandlers,
  type ConnectionRpcDeps,
} from '../connection-handler.js';
import { createStdioSpawn } from '../mcp-stdio-spawner.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';

const KEY = 'made-up-wiki-key';
const wiki = { kind: 'mcp' as const, name: 'wiki' };
const encryptionKey = new Uint8Array(32).fill(3);

let db: Database.Database;
let store: ConnectionStoreSqlite;
beforeEach(() => {
  db = new Database(':memory:');
  store = createConnectionStore(db);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});

const depsWith = (spawnStdioMcp?: StdioSpawn): ConnectionRpcDeps => ({
  store,
  getEncryptionKey: () => encryptionKey,
  getInstalledCatalog: () => null,
  installGeneratedPack: async () => {},
  ...(spawnStdioMcp !== undefined ? { spawnStdioMcp } : {}),
});
const keyed: ConnectionAuth = { type: 'env', variables: [{ env_name: 'WIKI_KEY', value: KEY }] };
const saving = (args: string[], command = 'node') =>
  ({ ...wiki, subtype: 'stdio', display_name: 'Wiki', config: { transport: 'stdio', command, args }, auth: keyed });

/** The seconds each program that `call` starts had, when none of them ever answers. */
const secondsGiven = async (call: (deps: ConnectionRpcDeps) => Promise<unknown>): Promise<number[]> => {
  const given: number[] = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const silent: StdioSpawn = async () => {
    const started = Date.now();
    return { send() {}, onMessage() {}, onClose() {}, onError() {}, close() { given.push((Date.now() - started) / 1000); } };
  };
  let done = false;
  void call(depsWith(silent)).catch(() => {}).then(() => { done = true; });
  while (!done) {
    // Real work, such as reading the key, settles between the seconds.
    await new Promise(setImmediate);
    await vi.advanceTimersByTimeAsync(1_000);
  }
  return given;
};
/** The same, for a call the owner makes and waits for. */
const secondsForOwner = (method: string, args: unknown) => secondsGiven((deps) =>
  (makeConnectionHandlers(deps)!.handlers as unknown as Record<string, (args: unknown) => Promise<unknown>>)[method]!(args));

it.each<[string, string, () => unknown]>([
  ['adding it', 'enroll', () => saving(['wiki.js'])],
  ['checking it', 'probe', () => wiki],
  ['looking at its tools', 'mcpPackPreview', () => wiki],
  ['installing its pack', 'mcpPackCommit', () => ({ ...wiki, reviewed_ops: [] })],
  ['replacing its key', 'rotateCredentials', () => ({
    ...wiki, attempt_id: 'program-start-attempt', expected_updated_at: store.get('mcp', 'wiki')!.updated_at, patch: { auth: keyed },
  })],
])('gives the program 90 seconds when the owner waits: %s', async (_what, method, args) => {
  if (method !== 'enroll') await handleConnectionEnroll(depsWith(), saving(['wiki.js']));
  expect(await secondsForOwner(`collection.connection.${method}`, args())).toEqual([90]);
});

it('gives it 10 seconds in the background, where other work waits behind it', async () => {
  await handleConnectionEnroll(depsWith(), saving(['wiki.js']));
  expect(await secondsGiven((deps) => firstMintGeneratedPack(deps, wiki))).toEqual([10]);
  vi.useRealTimers();
  expect(await secondsGiven((deps) => handleConnectionProbe(deps, wiki))).toEqual([10]);
});

/** Answers `initialize` and lists one tool. */
const WORKING = `require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  const result = method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'wiki', version: '1' } }
    : { tools: [{ name: 'find_page', inputSchema: { type: 'object' } }] };
  if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});`;

it('answers a save with what the check found, so nobody has to start the program again', async () => {
  const saved = await handleConnectionEnroll(depsWith(createStdioSpawn()), saving(['-e', WORKING]));
  expect(saved).toMatchObject({ probe: { status: 'ok' }, generated_pack: { status: 'minted', operations: 1 } });
  expect(saved.probe).toEqual(JSON.parse(store.get('mcp', 'wiki')!.health_json!));

  // With its pack in place the save checks nothing, so it claims nothing.
  const again = await handleConnectionEnroll({ ...depsWith(createStdioSpawn()), getInstalledCatalog: () => ({}) as never }, saving(['-e', WORKING]));
  expect(again).toMatchObject({ probe: { status: 'unknown' }, generated_pack: { status: 'skipped' } });
});

it.each([
  ['never answers', 'node', 'setInterval(() => {}, 1000)', 'It did not answer within 0.4 seconds.'],
  ['is not there', 'no-such-program', '', 'Recued did not find the program no-such-program on its computer.'],
  ['stops', 'node', 'console.error(`${process.env.WIKI_KEY} is not valid`); process.exit(3)', 'It stopped before it listed its tools, and said: "*** is not valid".'],
])('tells the owner why when the program %s, at the save and in the review', async (_what, command, script, why) => {
  const { handlers } = makeConnectionHandlers({ ...depsWith(createStdioSpawn()), programStartMs: command === 'node' && script.startsWith('setInterval') ? 400 : 8_000 })!;
  const reason = `Recued could not read this server's tools. ${why}`;
  const saved = await handlers['collection.connection.enroll']!(saving(['-e', script], command) as never, undefined as never);
  expect(saved).toMatchObject({ probe: { status: 'unreachable' }, generated_pack: { status: 'deferred', reason } });
  await expect(handlers['collection.connection.mcpPackPreview']!(wiki as never, undefined as never)).rejects.toMatchObject({ code: 'unavailable', message: reason });
});

it('says so when it could not check a server at all', async () => {
  const saved = await handleConnectionEnroll(depsWith(), saving(['wiki.js']));
  expect(saved.generated_pack).toMatchObject({
    status: 'deferred', reason: "Recued could not read this server's tools. It could not be checked (transport_stdio_probe_unavailable).",
  });
});
