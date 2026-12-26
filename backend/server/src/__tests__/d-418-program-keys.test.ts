/** D-418: a local program's key is kept encrypted, reaches the program, and comes
 *  back out nowhere. A real program runs here, started by the real spawner: it needs
 *  its key both ways a program can take one, and quotes a key it refuses, as real
 *  ones do. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectionAuth, ConnectionKind } from '@recued/contracts';
import {
  createConnectionMcpHandler,
  createHiddenTail,
  describeConnectionMcpRequest,
  hideValues,
  stdioSecretReference,
  withStdioLaunchSecrets,
} from '@recued/ingredients';
import {
  decodeAuthFromStorage,
  handleConnectionEnroll,
  handleConnectionList,
  handleConnectionProbe,
  handleConnectionRotateCredentials,
  type ConnectionRpcDeps,
} from '../connection-handler.js';
import { createStdioSpawn } from '../mcp-stdio-spawner.js';
import { createConnectionStore, type ConnectionStoreSqlite } from '../storage/connection-store.js';

const KEY = 'made-up-wiki-key-1';
const REFUSED = 'made-up-key-refused';

/** Starts only when the environment and the argument carry the same key. */
const PROGRAM = `
const key = process.env.WIKI_KEY;
if (process.argv[1] !== '--key=' + key || String(key).endsWith('refused')) {
  console.error('cannot sign in with ' + key + ' (started with ' + process.argv.slice(1).join(' ') + ')');
  process.exit(1);
}
const answer = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') answer(id, { result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'wiki', version: '1' } } });
  else if (method === 'tools/list') answer(id, { result: { tools: [{ name: 'find_page', inputSchema: { type: 'object' } }] } });
  else if (method === 'tools/call') answer(id, { result: { content: [{ type: 'text', text: 'signed in, space ' + process.env.WIKI_SPACE }] } });
  else if (id !== undefined) answer(id, { error: { code: -32601, message: 'Method not found' } });
});
`;

let db: Database.Database;
let store: ConnectionStoreSqlite;
let unlocked: boolean;
const encryptionKey = new Uint8Array(32).fill(7);
const deps = (): ConnectionRpcDeps => ({
  store,
  getEncryptionKey: () => (unlocked ? encryptionKey : null),
  spawnStdioMcp: createStdioSpawn(),
});

beforeEach(() => {
  db = new Database(':memory:');
  store = createConnectionStore(db);
  unlocked = true;
});
afterEach(() => { db.close(); });

const programAuth = (value: string): ConnectionAuth => ({
  type: 'env',
  variables: [{ env_name: 'WIKI_KEY', value }, { env_name: 'WIKI_SPACE', value: 'team-notes' }],
});
const addProgram = (value = KEY) => handleConnectionEnroll(deps(), {
  name: 'wiki', kind: 'mcp', subtype: 'stdio', display_name: 'Wiki',
  config: { transport: 'stdio', command: process.execPath, args: ['-e', PROGRAM, '--', `--key=${stdioSecretReference('WIKI_KEY')}`] },
  auth: programAuth(value),
});
const callTool = async (): Promise<unknown> => {
  const lifetime = new AbortController();
  const handler = createConnectionMcpHandler({
    decodeAuth: (row) => decodeAuthFromStorage(row.auth_ciphertext, row, deps().getEncryptionKey),
    spawnStdioMcp: createStdioSpawn(),
    lifetime: lifetime.signal,
  });
  try {
    return await handler(store.get('mcp', 'wiki')!, { tool: 'find_page' }, { slug: 'wiki', risk_tier: 'write', input: {}, output: {} });
  } finally {
    lifetime.abort();
  }
};

describe('a local program and its key', () => {
  it('gives the program its key both ways, and shows only the names', async () => {
    const saved = await addProgram();
    expect((await handleConnectionProbe(deps(), { kind: 'mcp', name: 'wiki' })).health)
      .toMatchObject({ status: 'ok', tools: ['find_page'] });
    expect(await callTool()).toMatchObject({ status: 'ok', result: { content: [{ text: 'signed in, space team-notes' }] } });

    const { connections } = await handleConnectionList(deps(), { kind: 'mcp' });
    expect(connections[0]).toMatchObject({ auth_type: 'env', env_names: ['WIKI_KEY', 'WIKI_SPACE'] });
    const row = store.get('mcp', 'wiki')!;
    const review = describeConnectionMcpRequest(row, { tool: 'find_page' }, 'wiki');
    expect(review.launch!.args.at(-1)).toBe('--key=${WIKI_KEY}');
    for (const shown of [saved, connections, row.config_json, review]) expect(JSON.stringify(shown)).not.toContain(KEY);
  });

  it('hides a key the program quotes when it refuses it, in the check and in a call', async () => {
    await addProgram(REFUSED);
    const { health } = await handleConnectionProbe(deps(), { kind: 'mcp', name: 'wiki' });
    expect(health.status).toBe('unreachable');
    expect(health.last_error).toContain('cannot sign in with *** (started with --key=***)');
    const failure = await callTool().then(() => null, (error: Error) => error.message);
    expect(failure).toContain('cannot sign in with ***');
    expect(`${failure}${store.get('mcp', 'wiki')!.health_json}`).not.toContain(REFUSED);
  });

  it('refuses a call while the server is locked, before anything starts', async () => {
    await addProgram();
    unlocked = false;
    // Not "it may have gone out": the call is a write, and nothing was started.
    await expect(callTool()).rejects.toMatchObject({ code: 'locked' });
  });

  it('replaces the key the owner enters and keeps the others', async () => {
    await addProgram();
    const replace = (value: string, attempt_id: string) => handleConnectionRotateCredentials(deps(), {
      attempt_id, kind: 'mcp', name: 'wiki', expected_updated_at: store.get('mcp', 'wiki')!.updated_at,
      patch: { auth: { type: 'env', variables: [{ env_name: 'WIKI_KEY', value }] } },
    });
    const savedAuth = () => decodeAuthFromStorage(store.get('mcp', 'wiki')!.auth_ciphertext, { kind: 'mcp', name: 'wiki' }, () => encryptionKey);

    await replace('made-up-wiki-key-2', 'program-key-attempt-1');
    expect(await savedAuth()).toEqual(programAuth('made-up-wiki-key-2'));

    const refused = await replace(REFUSED, 'program-key-attempt-2').then(() => null, (error: unknown) => JSON.stringify(error) + String(error));
    expect(refused).not.toBeNull();
    expect(refused).not.toContain(REFUSED);
    expect(await savedAuth()).toEqual(programAuth('made-up-wiki-key-2'));
  });

  // How a key typed into the arguments before there was a place for it gets out of them.
  it('takes over a key that was in the arguments', async () => {
    const config = (key: string) => ({ transport: 'stdio', command: process.execPath, args: ['-e', PROGRAM, '--', `--key=${key}`], env: { WIKI_KEY: KEY } });
    await handleConnectionEnroll(deps(), { name: 'wiki', kind: 'mcp', subtype: 'stdio', display_name: 'Wiki', config: config(KEY), auth: { type: 'none' } });
    await handleConnectionRotateCredentials(deps(), {
      attempt_id: 'move-the-key-attempt', kind: 'mcp', name: 'wiki', expected_updated_at: store.get('mcp', 'wiki')!.updated_at,
      patch: { config: { ...config(stdioSecretReference('WIKI_KEY')), env: {} }, auth: programAuth(KEY) },
    });
    expect(JSON.stringify((await handleConnectionList(deps(), { kind: 'mcp' })).connections)).not.toContain(KEY);
    expect(await callTool()).toMatchObject({ status: 'ok' });
  });

  it.each<[string, ConnectionKind, string | undefined, Record<string, unknown>]>([
    ['a hosted server', 'mcp', 'sse', { transport: 'sse', endpoint: 'https://mcp.example.test/mcp' }],
    ['a service', 'api', undefined, { base_url: 'https://api.example.test' }],
  ])('is refused on %s, which would never send it', async (_what, kind, subtype, config) => {
    await expect(handleConnectionEnroll(deps(), {
      name: 'elsewhere', kind, ...(subtype === undefined ? {} : { subtype }), display_name: 'Elsewhere', config, auth: programAuth(KEY),
    })).rejects.toMatchObject({ code: 'bad_request' });
    expect(store.list()).toEqual([]);
  });

  it('is refused as the new key of a service, too', async () => {
    await handleConnectionEnroll(deps(), {
      name: 'service', kind: 'api', display_name: 'Service', config: { base_url: 'https://api.example.test' }, auth: { type: 'bearer', token: 'made-up-token' },
    });
    await expect(handleConnectionRotateCredentials(deps(), {
      attempt_id: 'service-key-attempt', kind: 'api', name: 'service', expected_updated_at: store.get('api', 'service')!.updated_at,
      patch: { auth: programAuth(KEY) },
    })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('leaves a name it holds no key for as it was written', () => {
    const { args } = withStdioLaunchSecrets({ command: 'wiki', args: ['--key=${WIKI_KEY}', '--home=${HOME_PAGE}'] }, programAuth(KEY));
    expect(args).toEqual([`--key=${KEY}`, '--home=${HOME_PAGE}']);
  });

  it.each<[string, unknown]>([
    ['no names at all', []],
    ['a name with a space', [{ env_name: 'WIKI KEY', value: KEY }]],
    ['the same name twice', [{ env_name: 'WIKI_KEY', value: KEY }, { env_name: 'WIKI_KEY', value: 'other' }]],
    ['a key in the name box', [{ env_name: `${KEY}=`, value: 'x' }]],
    ['a value no program can be started with', [{ env_name: 'WIKI_KEY', value: `${KEY}\0` }]],
  ])('refuses %s, without repeating it', async (_what, variables) => {
    const refused = await handleConnectionEnroll(deps(), {
      name: 'wiki', kind: 'mcp', subtype: 'stdio', display_name: 'Wiki',
      config: { transport: 'stdio', command: process.execPath, args: [] },
      auth: { type: 'env', variables } as ConnectionAuth,
    }).then(() => 'saved', (error: Error) => error.message);
    expect(refused).toContain('auth.variables');
    expect(refused).not.toContain(KEY);
  });
});

describe('taking a value out of a text', () => {
  it('leaves no part of a key that contains a shorter one', () => {
    expect(hideValues('tried abcd, then abcd-efgh', ['abcd', 'abcd-efgh'])).toBe('tried ***, then ***');
  });

  it('finds a value inside a web address, and the password inside a connection string', () => {
    expect(hideValues('GET /v1?key=p%C3%A4ss+word%2F1', ['päss word/1'])).toBe('GET /v1?key=***');
    expect(hideValues('password "hunter-two" was refused', ['postgres://owner:hunter-two@db.example/books']))
      .toBe('password "***" was refused');
  });

  // Hiding a whole key shortens the text, which can bring what is left of one that was cut back into what is kept.
  it('keeps no piece of a key that the start of the kept text cut through', () => {
    for (let between = 0; between < 60; between++) {
      const tail = createHiddenTail(40, [KEY]);
      tail.add(KEY + '.'.repeat(between));
      tail.add(` again ${KEY} and stopped`);
      expect(tail.text()).not.toMatch(/made|up-|wiki|key/);
      expect(tail.text()).toMatch(/stopped$/);
    }
  });

  it('leaves settings too short to be a key', () => {
    expect(hideValues('listening on 127.0.0.1:3000', ['1', 'on', ''])).toBe('listening on 127.0.0.1:3000');
  });

  // Cutting first would leave the end of a key that the cut went through.
  it.each([0, 1, 5, 11, 12, 13, 40])('keeps no piece of a key at the cut, %i characters in', (before) => {
    const tail = createHiddenTail(30, ['made-up-key!']);
    const text = `${'.'.repeat(before)}made-up-key!${'x'.repeat(30 - Math.min(before, 11))}`;
    for (const piece of text.match(/.{1,7}/gu)!) tail.add(piece);
    expect(tail.text()).toMatch(/^[.*x]*$/u);
    expect(tail.text().length).toBeLessThanOrEqual(30);
    expect(tail.text()).toContain('xxxx');
  });
});
