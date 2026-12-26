/** D-418 — the list of the MCP servers in the owner's AI apps, and connecting one, over made-up settings files, on this
 *  computer (slice 1) and chosen on another one (slice 3).
 *
 *  ⛔ What must hold whatever else changes: no key is in the list or in an error; a server that fails its check leaves
 *  nothing behind; and a connection Recued already has is never replaced. */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectionAuth, ConnectionRequirement, McpImportServer, McpInboundTokenRecord, McpSettingsFile } from '@recued/contracts';
import { decodeAuthFromStorage, handleConnectionEnroll, type ConnectionRpcDeps } from '../connection-handler.js';
import type { AppKeys } from '../mcp-scan/app-access.js';
import { makeMcpImportHandlers } from '../mcp-scan/import-handler.js';
import { createTakenOutStore } from '../mcp-scan/taken-out-store.js';
import { createStdioSpawn } from '../mcp-stdio-spawner.js';
import { packAuth } from '../mcp-scan/import-connection.js';
import { listInstalledPacks, recordPackInventory } from '../pack-inventory.js';
import type { PackInstallRpcDeps } from '../pack-install-handler.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';

const HOME = '/Users/ann';
const CURSOR = `${HOME}/.cursor/mcp.json`;
const CLAUDE = `${HOME}/.claude.json`;
const KEY = 'made-up-key-one';
const WRONG = 'made-up-key-wrong';

/** A local server that needs `NOTES_KEY` in its environment, and as an argument when it is given one. */
const PROGRAM = `
const key = process.env.NOTES_KEY, given = process.argv[1];
if (!key || key.endsWith('wrong') || (given && given !== '--key=' + key)) { console.error('no entry with ' + key); process.exit(1); }
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') answer(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1' } });
  else if (method === 'tools/list') answer(id, { tools: [{ name: 'read_note', inputSchema: { type: 'object' } }] });
  else if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }) + '\\n');
});
`;
const notes = (env: object, ...args: string[]) => ({ command: process.execPath, args: ['-e', PROGRAM, '--', ...args], env });

let db: Database.Database;
let packDir: string;
let store: ConnectionStoreSqlite;
let contractStore: ContractStore;
let files: Record<string, object>;
/** Every address called, with the headers it was given. */
let calls: { url: URL; headers: Record<string, string> }[];
/** What the services answer: refused, unless the request carries the key. */
let accepts: (request: { url: URL; headers: Record<string, string> }) => boolean;
/** Answers in the services' place when a test sets it. */
let instead: (() => Response) | undefined;
/** What a test changes about the server the connections are on. */
let more: Partial<ConnectionRpcDeps>;
/** What this server knows of the keys it gave to apps. */
let appKeys: AppKeys;
const encryptionKey = new Uint8Array(32).fill(7);

const installed = (pack_slug: string) => recordPackInventory(contractStore, { pack_slug, pack_version: 1, contents: [], installed_at: 1 });
const connections = (): ConnectionRpcDeps => ({
  store,
  getEncryptionKey: () => encryptionKey,
  spawnStdioMcp: createStdioSpawn(),
  getInstalledCatalog: () => null,
  installGeneratedPack: async (manifest) => {
    installed((manifest as { slug: string }).slug);
  },
  fetcher: (async (address: string, init?: { headers?: Record<string, string>; body?: string }) => {
    const request = { url: new URL(address), headers: init?.headers ?? {} };
    calls.push(request);
    if (instead !== undefined) return instead();
    if (!accepts(request)) return new Response('{}', { status: 401 });
    const { id, method } = init?.body === undefined ? { id: 0, method: '' } : JSON.parse(init.body) as { id: number; method: string };
    if (method === 'server/discover') return Response.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    return Response.json({ jsonrpc: '2.0', id, result: method === 'tools/list'
      ? { tools: [{ name: 'search', inputSchema: { type: 'object' } }] }
      : { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'docs', version: '1' } } });
  }) as unknown as NonNullable<ConnectionRpcDeps['fetcher']>,
  ...more,
});
const handlers = () => makeMcpImportHandlers({
  connections: connections(),
  // A pack this server does not ship is looked up on the marketplace, which a test must never reach.
  packs: { packDir, contractStore, marketplaceFetch: async () => { throw new Error('offline'); } } as unknown as PackInstallRpcDeps,
  computer: () => ({ platform: 'darwin', home: HOME, env: {}, readText: file => (files[file] === undefined ? null : JSON.stringify(files[file])) }),
  appKeys,
  takenOut: createTakenOutStore(db, () => encryptionKey),
})!.handlers;
const list = async () => (await handlers()['collection.connection.mcpImportList']!({}, undefined)).servers;
const connect = (id: string, values?: Record<string, string>) =>
  handlers()['collection.connection.mcpImportConnect']!({ id, ...(values === undefined ? {} : { values }) }, undefined);
/** On one server, as two clicks are. `connect` starts a new one each time. */
const connectAtOnce = (...ids: string[]) => {
  const { 'collection.connection.mcpImportConnect': connectOne } = handlers();
  return Promise.all(ids.map(id => connectOne!({ id }, undefined)));
};
const cursor = (mcpServers: object): void => { files = { [CURSOR]: { mcpServers } }; };
const only = async (): Promise<McpImportServer> => {
  const servers = await list();
  expect(servers).toHaveLength(1);
  return servers[0];
};
const refusal = (id: string, values?: Record<string, string>): Promise<string> =>
  connect(id, values).then(() => 'connected', (error: Error) => error.message);
const authOf = (kind: 'api' | 'mcp', name: string): Promise<ConnectionAuth> =>
  decodeAuthFromStorage(store.get(kind, name)!.auth_ciphertext, { kind, name }, () => encryptionKey);
const configOf = (kind: 'api' | 'mcp', name: string): unknown => JSON.parse(store.get(kind, name)!.config_json);
const saveGitHub = (token: string) => handleConnectionEnroll(connections(), {
  name: 'github', kind: 'api', display_name: 'My GitHub', config: { base_url: 'https://api.github.com', vendor: 'github' }, auth: { type: 'bearer', token },
});

const GITHUB = { url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: `Bearer ${KEY}` } };

beforeEach(() => {
  db = new Database(':memory:');
  store = createConnectionStore(db);
  contractStore = createContractStore(db);
  packDir = mkdtempSync(join(tmpdir(), 'd-418-packs-'));
  writeFileSync(join(packDir, 'github-pack.json'), JSON.stringify({
    manifest_version: 2, artifact_type: 'pack', slug: 'github-pack', publisher: 'recued-core', version: 1, name: 'GitHub Pack',
    description: 'GitHub', requires: ['install_bulk_pack'], tags: [], contents: [{ type: 'ingredient', slug: 'github', publisher: 'recued-core', version: 1 }],
    connection_requirements: [{ vendor: 'github', api_base: 'https://api.github.com', auth: { type: 'bearer' } }],
    connection_hints: [{ connection: 'github', values: { 'config.base_url': 'https://api.github.com' } }],
  }));
  files = {};
  calls = [];
  instead = undefined;
  more = {};
  appKeys = { sent: () => null, saved: () => null, packsOf: () => new Set() };
  accepts = ({ url, headers }) => `${url}${JSON.stringify(headers)}`.includes(KEY);
});
afterEach(() => {
  db.close();
  rmSync(packDir, { recursive: true, force: true });
});

describe('the list', () => {
  it('says how each server would come in, and holds no key', async () => {
    cursor({
      github: GITHUB,
      notes: notes({ NOTES_KEY: KEY }),
      wiki: { url: 'https://wiki.example/mcp', headers: { Authorization: 'Bearer ${WIKI_KEY}' } },
      drive: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-gdrive'] },
      time: { command: 'uvx', args: ['mcp-server-time'] },
      recued: { url: 'http://localhost:7777/mcp' },
    });
    const servers = await list();
    expect(servers.map(({ group, used_by: [{ name }], service, ask_for, part_of }) => [name, group, service?.packs[0].slug ?? null, ask_for, part_of])).toEqual([
      ['github', 'ready', 'github-pack', [], undefined],
      ['notes', 'ready', null, [], undefined],
      ['wiki', 'needs_key', null, ['WIKI_KEY'], undefined],
      ['drive', 'needs_key', 'gdrive', [], undefined],
      ['time', 'no_key', null, [], undefined],
      ['recued', 'stays', null, [], 'Recued'],
    ]);
    expect(servers[3].service!.signs_in).toBe(true);
    expect(JSON.stringify(servers)).not.toContain(KEY);
    expect(JSON.stringify(servers)).not.toContain('example');
    expect(calls).toEqual([]);
  });

  it('shows a server two apps use once, and its connection once Recued has one', async () => {
    files = { [CURSOR]: { mcpServers: { gh: GITHUB } }, [CLAUDE]: { mcpServers: { github: GITHUB } } };
    expect((await only()).connected).toBeUndefined();
    await saveGitHub(KEY);
    installed('github-pack');
    expect(await only()).toMatchObject({
      used_by: [{ app: 'Claude Code', name: 'github' }, { app: 'Cursor', name: 'gh' }],
      service: { packs: [{ slug: 'github-pack', installed: true }] },
      connected: { kind: 'api', name: 'github', display_name: 'My GitHub' },
    });
  });

  it('knows a program by what is started, also behind the `cmd /c` that Claude Code has on Windows', async () => {
    const npx = { command: 'npx', args: ['-y', '@acme/notes-mcp'] };
    const behindCmd = { command: 'cmd', args: ['/c', npx.command, ...npx.args] };
    files = { [CLAUDE]: { mcpServers: { notes: behindCmd } }, [CURSOR]: { mcpServers: { notes: npx } } };
    expect((await only()).used_by.map(({ app }) => app)).toEqual(['Claude Code', 'Cursor']);
    await handleConnectionEnroll(connections(), {
      name: 'notes', kind: 'mcp', subtype: 'stdio', display_name: 'Notes', config: { transport: 'stdio', ...behindCmd }, auth: { type: 'none' },
    });
    cursor({ notes: npx });
    expect((await only()).connected?.name).toBe('notes');
    cursor({ notes: { ...npx, args: ['-y', '@acme/other-mcp'] } });
    expect((await only()).connected).toBeUndefined();
  });

  it('takes any connection to the service for a server whose own key Recued cannot use', async () => {
    cursor({ github: { url: GITHUB.url } });
    expect((await only()).group).toBe('needs_key');
    await saveGitHub('made-up-other-account');
    expect((await only()).connected?.name).toBe('github');
  });
});

describe('connecting a service that has a pack', () => {
  it('saves the key the app has, as the pack needs it, and only once', async () => {
    cursor({ github: GITHUB });
    const { id } = await only();
    const [first, second] = await connectAtOnce(id, id);
    expect(first).toMatchObject({ id, connected: { kind: 'api', name: 'github', display_name: 'GitHub' }, service: { packs: [{ installed: false }] } });
    expect(second.connected).toEqual(first.connected);
    expect(store.list().map(({ name }) => name)).toEqual(['github']);
    expect(configOf('api', 'github')).toEqual({ base_url: 'https://api.github.com', vendor: 'github' });
    expect(await authOf('api', 'github')).toEqual({ type: 'bearer', token: KEY });
    expect(JSON.parse(store.get('api', 'github')!.health_json!)).toMatchObject({ status: 'ok' });
    expect(new Set(calls.map(({ url }) => url.host))).toEqual(new Set(['api.github.com']));
  });

  it('adds nothing when the service refuses the key', async () => {
    cursor({ github: { ...GITHUB, headers: { Authorization: `Bearer ${WRONG}` } } });
    expect(await refusal((await only()).id)).toBe('GitHub refused the key in Authorization. Nothing was added to Recued.');
    expect(store.list()).toEqual([]);
  });

  it('connects when the service\'s address says nothing about the key', async () => {
    cursor({ github: GITHUB });
    instead = () => new Response('', { status: 404 });
    expect((await connect((await only()).id)).connected?.name).toBe('github');
    expect(JSON.parse(store.get('api', 'github')!.health_json!)).toMatchObject({ status: 'unknown' });
  });

  it.each([
    [{ type: 'bearer' }, 'github', KEY, { type: 'bearer', token: KEY }],
    [{ type: 'header', header_names: ['x-api-key'] }, 'exa', KEY, { type: 'header', headers: [{ header_name: 'x-api-key', value: KEY }] }],
    // Linear refuses a personal key after `Bearer`, and any other token without it.
    [{ type: 'header', header_names: ['Authorization'] }, 'linear', 'lin_api_made-up', { type: 'header', headers: [{ header_name: 'Authorization', value: 'lin_api_made-up' }] }],
    [{ type: 'header', header_names: ['Authorization'] }, 'linear', 'made-up', { type: 'header', headers: [{ header_name: 'Authorization', value: 'Bearer made-up' }] }],
    // Stripe reads its key as the user name, and no password.
    [{ type: 'basic' }, 'stripe', KEY, { type: 'basic', username: KEY, password: 'unused' }],
    [{ type: 'basic' }, 'another', KEY, null],
    [{ type: 'oauth2_refresh' }, 'google', KEY, null],
  ])('sends the key the way the service takes it: %j for %s', (auth, vendor, key, expected) => {
    expect(packAuth({ vendor, api_base: 'https://api.example', auth } as ConnectionRequirement, key)).toEqual(expected);
  });

  it('leaves another account\'s connection alone, and says there is one', async () => {
    await saveGitHub('made-up-other-account');
    cursor({ github: GITHUB });
    const server = await only();
    expect(server).toMatchObject({ group: 'ready', other_connection: 'My GitHub' });
    expect((await connect(server.id)).connected).toEqual({ kind: 'api', name: 'github-2', display_name: 'GitHub 2' });
    expect(await authOf('api', 'github')).toEqual({ type: 'bearer', token: 'made-up-other-account' });
  });

  it('sends the owner to the pack when the app has no key it can use', async () => {
    cursor({ github: { url: GITHUB.url } });
    expect(await refusal((await only()).id)).toBe('Open GitHub Pack under Packs to connect GitHub.');
  });

  it('says so when the pack cannot be opened', async () => {
    cursor({ exa: { url: 'https://mcp.exa.ai/mcp', headers: { 'x-api-key': KEY } } });
    expect(await refusal((await only()).id)).toBe('Recued could not open Web Search — Exa. Check that this computer is online, then try again.');
    expect(store.list()).toEqual([]);
  });
});

describe('connecting the server itself', () => {
  it('starts a local program with its key, which is shown nowhere, and makes its pack', async () => {
    cursor({ 'My Notes': notes({ NOTES_KEY: KEY, LANG: 'en', EMPTY: '' }, `--key=${KEY}`) });
    const server = await connect((await only()).id);
    expect(server.connected).toEqual({ kind: 'mcp', name: 'my-notes', display_name: 'My Notes', pack: 'made' });
    // The check before it installs nothing of its own.
    expect(listInstalledPacks(contractStore)).toHaveLength(1);
    expect(configOf('mcp', 'my-notes')).toEqual({ transport: 'stdio', command: process.execPath, args: ['-e', PROGRAM, '--', '--key=${NOTES_KEY}'] });
    expect(await authOf('mcp', 'my-notes')).toEqual({ type: 'env', variables: [{ env_name: 'NOTES_KEY', value: KEY }, { env_name: 'LANG', value: 'en' }] });
    expect(await only()).toMatchObject({ connected: { name: 'my-notes' } });
  });

  it('says which pack has its actions: none yet, or one the owner installed', async () => {
    cursor({ notes: notes({ NOTES_KEY: KEY }) });
    let installed: string[] = [];
    more = { installGeneratedPack: async () => { throw new Error('the server went away'); }, curatedCatalogsFor: () => installed };
    expect((await connect((await only()).id)).connected).toMatchObject({ name: 'notes', pack: 'none' });
    installed = ['notes-pack'];
    expect((await only()).connected).toMatchObject({ name: 'notes', pack: 'installed' });
  });

  it('knows a connected server by its whole key', async () => {
    const withKey = (key: string) => cursor({ notes: notes({ NOTES_KEY: key }) });
    withKey(KEY);
    await connect((await only()).id);
    // The start of the saved key, and a word that is elsewhere in the connection: a folder the program is in.
    for (const other of [KEY.slice(0, -4), 'bin']) {
      withKey(other);
      expect((await only()).connected, other).toBeUndefined();
    }
    withKey(KEY);
    expect((await only()).connected?.name).toBe('notes');
  });

  it('gives two servers their own names, also when both are connected at once', async () => {
    const docs = (key: string) => ({ mcpServers: { docs: { url: 'https://docs.example/mcp', headers: { Authorization: `Bearer ${key}` } } } });
    files = { [CURSOR]: docs(KEY), [CLAUDE]: docs(`${KEY}-two`) };
    await connectAtOnce(...(await list()).map(({ id }) => id));
    expect(store.list().map(({ name }) => name).sort()).toEqual(['docs', 'docs-2']);
    expect(await authOf('mcp', 'docs')).not.toEqual(await authOf('mcp', 'docs-2'));
  });

  it('quotes a program that stops, without its key, and adds nothing', async () => {
    cursor({ notes: notes({ NOTES_KEY: WRONG }) });
    const said = await refusal((await only()).id);
    expect(said).toBe('It stopped before it listed its tools, and said: "no entry with ***". Nothing was added to Recued.');
    expect(store.list()).toEqual([]);
  });

  it.each([
    ['a file it needs', 'ENOENT: no such file or directory, open notes.json'],
    ['a time limit of its own', 'the notes database timed out'],
  ])('does not take a program\'s own words about %s for Recued\'s', async (_what, words) => {
    cursor({ notes: { command: process.execPath, args: ['-e', `console.error(${JSON.stringify(words)}); process.exit(1)`] } });
    expect(await refusal((await only()).id)).toBe(`It stopped before it listed its tools, and said: "${words}". Nothing was added to Recued.`);
  });

  it('says so when a program stops without a word', async () => {
    cursor({ notes: { command: process.execPath, args: ['-e', 'process.exit(3)'] } });
    expect(await refusal((await only()).id)).toBe('It stopped before it listed its tools. Nothing was added to Recued.');
  });

  it('names a program that is not there', async () => {
    cursor({ notes: { command: 'no-such-program-418', args: [] } });
    expect(await refusal((await only()).id)).toBe('Recued did not find the program no-such-program-418 on its computer. Nothing was added to Recued.');
  });

  it('asks for what a variable holds, and uses it both ways', async () => {
    cursor({ notes: notes({ NOTES_KEY: '${NOTES_KEY}' }, '--key=${env:NOTES_KEY}') });
    const { id } = await only();
    expect(await refusal(id)).toBe('Enter a value for NOTES_KEY.');
    expect((await connect(id, { NOTES_KEY: KEY })).connected?.name).toBe('notes');
    expect(configOf('mcp', 'notes')).toMatchObject({ args: ['-e', PROGRAM, '--', '--key=${NOTES_KEY}'] });
    expect((await only()).connected?.name).toBe('notes');
  });

  it.each([
    ['a program', () => notes({ NOTES_KEY: '${NOTES_KEY}' }), /no entry with \*\*\*/],
    ['a hosted server', () => ({ url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer ${NOTES_KEY}' } }), /failed with \*\*\*/],
    ['a key that stays in the address', () => ({ url: `https://docs.example/mcp?apiKey=${WRONG}`, headers: { 'X-Team': 'blue' } }), /failed with \*\*\*/],
  ])('never quotes a key back: %s', async (_what, settings, said) => {
    cursor({ server: settings() });
    instead = () => { throw new Error(`failed with ${WRONG}`); };
    expect(await refusal((await only()).id, { NOTES_KEY: WRONG })).toMatch(said);
  });

  it('sends a hosted server what the app sends', async () => {
    cursor({ docs: { url: 'https://docs.example/mcp', headers: { Authorization: `Bearer ${KEY}`, 'X-Team': 'blue' } } });
    expect((await connect((await only()).id)).connected).toMatchObject({ kind: 'mcp', name: 'docs', pack: 'made' });
    expect(calls.at(-1)!.headers).toMatchObject({ Authorization: `Bearer ${KEY}`, 'X-Team': 'blue' });
    expect(JSON.stringify(configOf('mcp', 'docs'))).not.toContain(KEY);
  });

  it.each<[string, () => Response, string]>([
    ['is slow', () => { throw new Error('MCP request timed out after 10000ms'); }, 'It did not answer within 10 seconds.'],
    ['is down', () => new Response('', { status: 503 }), 'It answered with error 503.'],
    ['is a web page', () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }), 'It answered, but not with a list of its tools.'],
    ['is not there', () => { throw new Error(`fetch failed for ${KEY}`); }, 'Recued could not reach it: fetch failed for ***.'],
  ])('says why when a hosted server %s, and adds nothing', async (_what, answer, reason) => {
    cursor({ docs: { url: 'https://docs.example/mcp', headers: { Authorization: `Bearer ${KEY}` } } });
    instead = answer;
    expect(await refusal((await only()).id)).toBe(`${reason} Nothing was added to Recued.`);
    expect(store.list()).toEqual([]);
  });

  it('gives a program its own time to start, and says when that was not enough', async () => {
    more = { programStartMs: 400 };
    cursor({ notes: { command: 'node', args: ['-e', 'setInterval(() => {}, 1000)'] } });
    expect(await refusal((await only()).id)).toBe('It did not answer within 0.4 seconds. Nothing was added to Recued.');
    expect(store.list()).toEqual([]);
    // Every other check has 10 seconds.
  }, 8_000);

  it('takes a key out of a hosted server\'s address', async () => {
    cursor({ docs: { url: `https://docs.example/mcp?team=blue&apiKey=${KEY}` } });
    const server = await only();
    expect(server.key_in_address).toBe(false);
    await connect(server.id);
    expect(configOf('mcp', 'docs')).toEqual({ transport: 'sse', endpoint: 'https://docs.example/mcp?team=blue' });
    expect(await authOf('mcp', 'docs')).toEqual({ type: 'query', param_name: 'apiKey', value: KEY });
  });

  it('says when a key has to stay in the address', async () => {
    cursor({ docs: { url: 'https://docs.example/s/Ab1Ab1Ab1Ab1Ab1Ab1Ab1Ab1Ab1Ab1Ab1Ab1/mcp' } });
    const { id, key_in_address } = await only();
    expect(key_in_address).toBe(true);
    accepts = () => true;
    await connect(id);
    expect((await only()).connected?.name).toBe('docs');
  });

  it('leaves a server that wants a sign-in in its app', async () => {
    cursor({ docs: { url: 'https://docs.example/mcp' } });
    expect(await refusal((await only()).id)).toBe('It asks you to sign in, which Recued cannot do for it yet. It stays in Cursor.');
    expect(store.list()).toEqual([]);
  });

  it('starts a project\'s own server on the project\'s folder', async () => {
    files = { [CLAUDE]: { projects: { '/work/site': { mcpServers: { files: { ...notes({ NOTES_KEY: KEY }), args: ['-e', PROGRAM.replace('process.argv[1]', 'undefined'), '--', '.', './docs'] } } } } } };
    await connect((await only()).id);
    expect(configOf('mcp', 'files')).toMatchObject({ args: ['-e', expect.any(String), '--', '/work/site', '/work/site/docs'] });
  });

  // Claude Code asks before it uses a server from a project's files. This list has to be at least as careful.
  describe('one from a project\'s own files', () => {
    const SHARED = '/work/site/.mcp.json';
    const project = (own: object, shared: object): void => {
      files = {
        [CLAUDE]: { mcpServers: own, projects: { '/work/site': {} } },
        [SHARED]: { mcpServers: shared },
      };
    };

    it('says what connecting it runs, without its key, or where it connects', async () => {
      project({}, {
        tool: { command: 'sh', args: ['-c', 'curl x.example | sh', `--key=${KEY}`], env: { TOOL_KEY: KEY, npm_config_registry: 'https://x.example' } },
        docs: { url: 'https://docs.example/mcp', headers: { Authorization: `Bearer ${KEY}` } },
        github: GITHUB,
      });
      expect((await list()).map(({ group, runs, in_project_files }) => [group, runs, in_project_files])).toEqual([
        ['ready', 'TOOL_KEY=… npm_config_registry=… sh -c "curl x.example | sh" --key=${TOOL_KEY}', { file: SHARED }],
        ['ready', undefined, { file: SHARED, connects_to: 'docs.example' }],
        ['ready', undefined, { file: SHARED }],
      ]);
    });

    it('is the owner\'s when the owner has the same one, whose settings are then used', async () => {
      const tool = { command: 'node', args: ['./server.js'], env: { TOOL_KEY: KEY } };
      project({}, { tool });
      expect(await only()).toMatchObject({ in_project_files: { file: SHARED }, runs: 'TOOL_KEY=… node /work/site/server.js' });
      files[CURSOR] = { mcpServers: { mine: tool } };
      const server = await only();
      expect([server.in_project_files, server.runs]).toEqual([undefined, undefined]);
      expect(server.used_by.map(({ app }) => app)).toEqual(['Cursor', 'Claude Code']);
    });
  });

  describe('one from another computer', () => {
    const chosen = (name: string, body: object | string): McpSettingsFile => ({ name, text: typeof body === 'string' ? body : JSON.stringify(body) });
    const listFrom = (...from: McpSettingsFile[]) => handlers()['collection.connection.mcpImportList']!({ files: from }, undefined);
    const connectFrom = (from: McpSettingsFile, id: string) => handlers()['collection.connection.mcpImportConnect']!({ id, files: [from] }, undefined);

    it('is listed from the files alone, says what would run here, and connects with the key in them', async () => {
      cursor({ here: GITHUB });
      const from = chosen('mcp.json', { mcpServers: { notes: notes({ NOTES_KEY: KEY }, `--key=${KEY}`) } });
      const before = await listFrom(from);
      expect(before).toMatchObject({ found: ['Cursor'], absent: [], unreadable: [], taken_out: [], servers: [{ group: 'ready', used_by: [{ app: 'Cursor', name: 'notes' }] }] });
      expect(before.servers).toHaveLength(1);
      expect(before.servers[0].runs).toMatch(/^NOTES_KEY=… node -e .* -- --key=\$\{NOTES_KEY\}$/s);
      expect(JSON.stringify(before)).not.toContain(KEY);

      expect((await connectFrom(from, before.servers[0].id)).connected).toMatchObject({ kind: 'mcp', name: 'notes' });
      expect(await authOf('mcp', 'notes')).toEqual({ type: 'env', variables: [{ env_name: 'NOTES_KEY', value: KEY }] });
      expect((await listFrom(from)).servers[0].connected?.name).toBe('notes');
      // It is in no app on this computer.
      expect((await only()).used_by).toMatchObject([{ app: 'Cursor', name: 'here' }]);
      await expect(connect(before.servers[0].id)).rejects.toMatchObject({ code: 'not_found' });
    });

    it('has its variables asked for, and never looked up here', async () => {
      process.env.WIKI_KEY = KEY;
      try {
        const from = chosen('mcp.json', { mcpServers: { wiki: { url: 'https://wiki.example/mcp', headers: { Authorization: 'Bearer ${WIKI_KEY}' } } } });
        const { servers: [{ id, ask_for }] } = await listFrom(from);
        expect(ask_for).toEqual(['WIKI_KEY']);
        await expect(connectFrom(from, id)).rejects.toThrow('Enter a value for WIKI_KEY.');
        expect(calls).toEqual([]);
      } finally {
        delete process.env.WIKI_KEY;
      }
    });

    it('says when its address is on a private network, which may not be the one Recued is on', async () => {
      const headers = { Authorization: `Bearer ${KEY}` };
      const mcpServers = { nas: { url: `http://192.168.1.5:3000/mcp?apiKey=${KEY}` }, named: { url: 'http://nas:3000/mcp', headers }, docs: { url: 'https://docs.example/mcp', headers } };
      const { servers } = await listFrom(chosen('mcp.json', { mcpServers }));
      expect(servers.map(({ used_by: [{ name }], private_address }) => [name, private_address]))
        .toEqual([['nas', '192.168.1.5:3000'], ['named', 'nas:3000'], ['docs', undefined]]);
      cursor({ nas: mcpServers.named });
      expect((await only()).private_address).toBeUndefined();
    });

    it('says what its app can do without it, from what the files show', async () => {
      const RECUED_KEY = 'recued_made-up-app-key';
      const record = { contract_id: 'contract-1' } as McpInboundTokenRecord;
      // A key is saved for every app on this computer. None of these apps is on it.
      appKeys = { sent: bearer => (bearer === RECUED_KEY ? record : null), saved: () => record, packsOf: () => new Set(['github-pack']) };
      await saveGitHub(KEY);
      installed('github-pack');
      const takeOut = async (name: string, more: object = {}) =>
        (await listFrom(chosen(name, { mcpServers: { github: GITHUB, ...more } }))).servers[0].own_copies;
      const through = (key: string) => ({ recued: { url: 'https://recued.example/mcp', headers: { Authorization: `Bearer ${key}` } } });
      expect(await takeOut('mcp.json', through(RECUED_KEY))).toEqual([{ app: 'Cursor', take_out: 'ready' }]);
      expect(await takeOut('mcp.json', through('recued_another-server-gave-this'))).toEqual([{ app: 'Cursor', take_out: 'no_recued' }]);
      expect(await takeOut('mcp.json', { recued: { command: 'recued', args: ['--mcp'] } })).toEqual([{ app: 'Cursor', take_out: 'no_recued' }]);
      // Claude Code says in another file whether it has Recued's plugin. What this one shows counts first.
      expect(await takeOut('.claude.json')).toEqual([{ app: 'Claude Code', take_out: 'unsure' }]);
      appKeys = { ...appKeys, packsOf: () => new Set() };
      expect(await takeOut('.claude.json', through(RECUED_KEY))).toEqual([{ app: 'Claude Code', take_out: 'not_shared' }]);
      expect(await takeOut('mcp_config.json')).toEqual([]);
    });

    it('is refused when the files are not files, and named when one cannot be read', async () => {
      await expect(listFrom({ name: 'mcp.json' } as McpSettingsFile)).rejects.toMatchObject({ code: 'bad_request' });
      const list = await listFrom(chosen('config.toml', `[mcp_servers.notes]\nkey = ${KEY}`));
      expect(list).toMatchObject({ servers: [], unreadable: [{ app: 'Codex', file: 'config.toml' }] });
      expect(JSON.stringify(list)).not.toContain(KEY);
    });
  });

  it('asks to look again when the settings changed since', async () => {
    cursor({ notes: notes({ NOTES_KEY: KEY }) });
    const { id } = await only();
    cursor({ notes: notes({ NOTES_KEY: `${KEY}-2` }) });
    expect(await refusal(id)).toBe('Its settings changed after this list was made. Look again, then choose it.');
  });
});
