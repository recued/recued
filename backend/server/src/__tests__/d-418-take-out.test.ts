/** D-418 slice 2 — taking a connected server out of an app's own settings, and putting it back, in a real home folder.
 *
 *  ⛔ What must hold whatever else changes: a server is taken out only of an app that can do the same through Recued; its
 *  key is never in neither place, never readable in the database, and never in an answer or an error; and nothing else in
 *  the app's file changes. */

import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpImportList } from '@recued/contracts';
import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';
import { handleConnectionEnroll, type ConnectionRpcDeps } from '../connection-handler.js';
import { createMcpAppKeyStore, EVERY_APP } from '../mcp-app-keys.js';
import { createAppKeys } from '../mcp-scan/app-access.js';
import { editAppFile } from '../mcp-scan/app-file.js';
import { thisComputer } from '../mcp-scan/app-settings.js';
import { makeMcpImportHandlers } from '../mcp-scan/import-handler.js';
import { createTakenOutStore } from '../mcp-scan/taken-out-store.js';
import { recordPackInventory } from '../pack-inventory.js';
import type { PackInstallRpcDeps } from '../pack-install-handler.js';
import { createChatInboundTokenStore, ensureChatInboundTokenSchema } from '../storage/chat-inbound-token-store.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore } from '../storage/contract-store.js';

/** What a disk can do: write the file, then report an error. */
const disk = vi.hoisted(() => ({ failsAfterWriting: false }));
vi.mock('../durable-fs.js', async (original) => {
  const real = await original<typeof import('../durable-fs.js')>();
  return { ...real, writeFileAtomicSync: (...args: Parameters<typeof real.writeFileAtomicSync>) => {
    real.writeFileAtomicSync(...args);
    if (disk.failsAfterWriting) throw new Error('EIO');
  } };
});

/** Waiting for a lock, without the wait. */
const lockWait = vi.hoisted(() => ({ isShort: false }));
vi.mock('node:timers/promises', async (original) => {
  const real = await original<typeof import('node:timers/promises')>();
  return { ...real, setTimeout: (ms: number) => real.setTimeout(lockWait.isShort ? 0 : ms) };
});

const KEY = 'made-up-key-one';
const NOTES = { command: 'notes-server', args: ['--stdio'], env: { NOTES_KEY: KEY } };

let home: string;
let db: Database.Database;
let vaultKey: Uint8Array | null;
let pack: string;
let take: ReturnType<typeof createTakenOutStore>;

const inHome = (file: string): string => join(home, file);
const write = (file: string, body: unknown): void => {
  mkdirSync(dirname(inHome(file)), { recursive: true });
  writeFileSync(inHome(file), typeof body === 'string' ? body : JSON.stringify(body, null, 2));
};
const read = (file: string): string => readFileSync(inHome(file), 'utf8');

const connections = (): ConnectionRpcDeps => ({ store: createConnectionStore(db), getEncryptionKey: () => vaultKey });
const handlers = () => makeMcpImportHandlers({
  connections: connections(),
  packs: { contractStore: createContractStore(db) } as unknown as PackInstallRpcDeps,
  computer: () => ({ ...thisComputer(), platform: 'darwin', home, env: {} }),
  appKeys: createAppKeys({
    db, tokens: createChatInboundTokenStore(db), contracts: createContractDefinitionStore(createContractStore(db)),
    grants: createContractGrantEntryStore(createContractStore(db)),
  }),
  takenOut: take,
})!.handlers;
const list = () => handlers()['collection.connection.mcpImportList']!({}, undefined) as Promise<McpImportList>;
const notes = async () => (await list()).servers.find(({ connected }) => connected !== undefined);
const takeOut = async (app: string) =>
  handlers()['collection.connection.mcpImportTakeOut']!({ id: (await notes())!.id, app }, undefined) as Promise<McpImportList>;
const putBack = (id: string) => handlers()['collection.connection.mcpImportPutBack']!({ id }, undefined) as Promise<McpImportList>;
const refusal = (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: Error) => error.message);

/** A key this server gave to an app, for a contract that may use an action of each of `packs`. */
const keyFor = (...packs: readonly string[]) => keyOf('mcp', packs);
const keyOf = (door: 'mcp' | 'mcp_chat', packs: readonly string[]) => {
  const definitions = createContractDefinitionStore(createContractStore(db));
  const { contract_id } = definitions.mint({ minted_by: 'owner', display_name: 'An app', scope: {}, door_types: [door] });
  for (const slug of packs) createContractGrantEntryStore(createContractStore(db)).set(contract_id, `recued-local.${slug}.read_note`, true, 1);
  const { bearer_plaintext, record } = createChatInboundTokenStore(db).issueToken({
    value: { label: `key ${contract_id}`, grants: {}, concurrency_tier: 3, chat_mode: null, contract_id }, now: 1,
  });
  return { contract_id, token_id: record.token_id, entry: { url: 'http://localhost:7777/mcp', headers: { Authorization: `Bearer ${bearer_plaintext}` } } };
};
const cursor = (recued?: object, server: object = NOTES): void =>
  write('.cursor/mcp.json', { mcpServers: { notes: server, ...(recued === undefined ? {} : { recued }) } });

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'd-418-take-out-'));
  db = new Database(':memory:');
  ensureChatInboundTokenSchema(db);
  vaultKey = new Uint8Array(32).fill(7);
  take = createTakenOutStore(db, () => vaultKey);
  await handleConnectionEnroll(connections(), {
    kind: 'mcp', subtype: 'stdio', name: 'notes', display_name: 'notes', config: { command: NOTES.command, args: NOTES.args },
    auth: { type: 'env', variables: [{ env_name: 'NOTES_KEY', value: KEY }] },
  } as Parameters<typeof handleConnectionEnroll>[1]);
  pack = await mcpGeneratedPackSlug({ name: 'notes', kind: 'mcp' });
  recordPackInventory(createContractStore(db), { pack_slug: pack, pack_version: 1, contents: [], installed_at: 1 });
});
afterEach(() => {
  disk.failsAfterWriting = false;
  lockWait.isShort = false;
  db.close();
  rmSync(home, { recursive: true, force: true });
});

describe('whether an app can do without its own copy', () => {
  const state = async (app = 'Cursor') => (await notes())?.own_copies?.find(copy => copy.app === app)?.take_out;

  it('it can when the contract of its key has the pack', async () => {
    const { entry, contract_id } = keyFor(pack);
    cursor(entry);
    expect(await state()).toBe('ready');
    createContractGrantEntryStore(createContractStore(db)).set(contract_id, `recued-local.${pack}.read_note`, false, 2);
    expect(await state()).toBe('not_shared');
    cursor(keyFor('another-pack').entry);
    expect(await state()).toBe('not_shared');
  });

  it('a marketplace pack counts by the id its switch is kept under, which can name another pack', () => {
    const contracts = createContractDefinitionStore(createContractStore(db));
    const grants = createContractGrantEntryStore(createContractStore(db));
    const { contract_id } = keyFor();
    grants.set(contract_id, 'recued-core/quickbooks-accounting.bill.search', true, 1);
    grants.set(contract_id, 'recued-core/linear.issue.search', false, 1);
    const packToolNames = () => new Map([
      ['recued-core/quickbooks-accounting.bill.search', ['recued_op_recued-core.accounting-quickbooks.bill.search']],
      ['recued-core/linear.issue.search', ['recued_op_recued-core.linear.issue.search']],
    ]);
    const keys = createAppKeys({ db, tokens: createChatInboundTokenStore(db), contracts, grants, packToolNames });
    expect([...keys.packsOf(contract_id)]).toEqual(['accounting-quickbooks']);
  });

  it('it cannot when its contract ended, its key was revoked or is not from here, or Recued is off or not there', async () => {
    const ended = keyFor(pack);
    cursor(ended.entry);
    createContractDefinitionStore(createContractStore(db)).revoke(ended.contract_id, 'test');
    expect(await state()).toBe('not_shared');
    cursor(keyOf('mcp_chat', [pack]).entry);
    expect(await state()).toBe('not_shared');
    const revoked = keyFor(pack);
    cursor(revoked.entry);
    createChatInboundTokenStore(db).revokeToken({ token_id: revoked.token_id, now: 2 });
    expect(await state()).toBe('no_recued');
    cursor({ url: 'https://other.example/mcp', headers: { Authorization: 'Bearer recued_of-another-server' } });
    expect(await state()).toBe('no_recued');
    cursor({ ...keyFor(pack).entry, disabled: true });
    expect(await state()).toBe('no_recued');
    cursor();
    expect(await state()).toBe('no_recued');
  });

  it('Recued cannot tell when the key is not in the settings', async () => {
    cursor({ url: 'http://localhost:7777/mcp', headers: { Authorization: 'Bearer ${env:RECUED_KEY}' } });
    expect(await state()).toBe('unsure');
    cursor({ url: 'http://localhost:7777/mcp' });
    expect(await state()).toBe('unsure');
    cursor({ command: 'recued', args: ['--mcp'], env: { RECUED_MCP_TOKEN: '${env:RECUED_KEY}' } });
    expect(await state()).toBe('unsure');
    write('.claude.json', { mcpServers: { notes: NOTES } });
    expect(await state('Claude Code')).toBe('no_recued');
    write('.claude/settings.json', { enabledPlugins: { 'recued@recued': true } });
    expect(await state('Claude Code')).toBe('unsure');
  });

  it('one that starts Recued itself gets the key saved for it, else the one for every app', async () => {
    const [saved, now] = [createMcpAppKeyStore(db), 1];
    cursor({ command: 'recued', args: ['--mcp', '--app', 'Cursor'] });
    expect(await state()).toBe('no_recued');
    saved.save(EVERY_APP, keyFor(pack).token_id, now);
    expect(await state()).toBe('ready');
    const own = keyFor('another-pack');
    saved.save('Cursor', own.token_id, now);
    expect(await state()).toBe('not_shared');
    createChatInboundTokenStore(db).revokeToken({ token_id: own.token_id, now: 2 });
    expect(await state()).toBe('no_recued');
  });

  it('Recued has to be wherever the server is', async () => {
    const recued = keyFor(pack).entry;
    write('.claude.json', { mcpServers: { notes: NOTES }, projects: { '/a': { mcpServers: { recued } } } });
    expect(await state('Claude Code')).toBe('no_recued');
    write('.claude.json', { mcpServers: { notes: NOTES }, projects: { '/a': { mcpServers: { notes: NOTES, recued } } } });
    expect(await state('Claude Code')).toBe('no_recued');
    write('.claude.json', { projects: { '/a': { mcpServers: { notes: NOTES, recued } } } });
    expect(await state('Claude Code')).toBe('ready');
    write('.claude.json', { mcpServers: { recued }, projects: { '/a': { mcpServers: { notes: NOTES } }, '/b': { mcpServers: { notes: NOTES } } } });
    expect(await state('Claude Code')).toBe('ready');
  });

  it('leaves a project\'s own files alone', async () => {
    write('site/.mcp.json', { mcpServers: { notes: NOTES } });
    write('.claude.json', { mcpServers: { recued: keyFor(pack).entry }, projects: { [inHome('site')]: {} } });
    expect(await state('Claude Code')).toBe('project_file');
    expect(await refusal(takeOut('Claude Code'))).toContain('Recued left it');
    expect(JSON.parse(read('site/.mcp.json'))).toEqual({ mcpServers: { notes: NOTES } });
  });

  it('refuses one that cannot, whatever the page said', async () => {
    cursor();
    const before = read('.cursor/mcp.json');
    expect(await refusal(takeOut('Cursor'))).toBe('Cursor cannot use it through Recued now, so Recued left it in Cursor\'s settings.');
    expect(await refusal(takeOut('Codex'))).toContain('Recued left it');
    expect([read('.cursor/mcp.json'), take.list()]).toEqual([before, []]);
  });
});

describe('taking a server out and putting it back', () => {
  it('changes that one server in the file, keeps its key where nobody can read it, and says so', async () => {
    cursor(keyFor(pack).entry);
    const before = read('.cursor/mcp.json');
    const { servers, taken_out } = await takeOut('Cursor');
    expect(Object.keys(JSON.parse(read('.cursor/mcp.json')).mcpServers)).toEqual(['recued']);
    expect(taken_out).toEqual([{ id: expect.any(String), app: 'Cursor', name: 'notes', taken_at: expect.any(Number), back: false }]);
    expect(servers.some(({ connected }) => connected !== undefined)).toBe(false);
    expect(connections().store.get('mcp', 'notes')).not.toBeNull();
    expect(db.serialize().includes(KEY) || JSON.stringify([servers, taken_out]).includes(KEY)).toBe(false);

    // It says nothing about the apps on another computer.
    const elsewhere = await handlers()['collection.connection.mcpImportList']!({ files: [{ name: 'mcp.json', text: '{}' }] }, undefined);
    expect(elsewhere).toMatchObject({ taken_out: [] });

    const after = await putBack(taken_out[0].id);
    expect(JSON.parse(read('.cursor/mcp.json'))).toEqual(JSON.parse(before));
    expect(after.taken_out).toMatchObject([{ back: true }]);
    expect(after.servers.find(({ connected }) => connected !== undefined)?.own_copies).toEqual([{ app: 'Cursor', take_out: 'ready' }]);
  });

  it('takes it out of every place the app itself has it, and only out of that app', async () => {
    const recued = keyFor(pack).entry;
    const claude = { mcpServers: { recued, notes: NOTES }, projects: { '/a': { history: ['x'], mcpServers: { notes: NOTES } } } };
    write('.claude.json', claude);
    cursor(recued);
    const { taken_out } = await takeOut('Claude Code');
    expect(JSON.parse(read('.claude.json'))).toEqual({ mcpServers: { recued }, projects: { '/a': { history: ['x'], mcpServers: {} } } });
    expect(taken_out.map(({ app, project }) => [app, project])).toEqual([['Claude Code', '/a'], ['Claude Code', undefined]]);
    expect((await notes())?.own_copies).toEqual([{ app: 'Cursor', take_out: 'ready' }]);
    for (const { id } of taken_out) await putBack(id);
    expect(JSON.parse(read('.claude.json'))).toEqual(claude);
    expect((await takeOut('Cursor')).taken_out.map(({ app, back }) => [app, back]))
      .toEqual([['Cursor', false], ['Claude Code', true], ['Claude Code', true]]);
  });

  it('in Codex\'s settings too', async () => {
    const recued = keyFor(pack).entry;
    const settings = `model = "x" # mine\n\n[mcp_servers.recued]\nurl = "${recued.url}"\nhttp_headers = { Authorization = "${recued.headers.Authorization}" }\n`;
    const server = `[mcp_servers.notes]\ncommand = "notes-server"\nargs = ["--stdio"]\n\n[mcp_servers.notes.env]\nNOTES_KEY = "${KEY}"\n`;
    write('.codex/config.toml', `${settings}\n${server}`);
    const { taken_out: [{ id }] } = await takeOut('Codex');
    expect(read('.codex/config.toml').trimEnd()).toBe(settings.trimEnd());
    await putBack(id);
    expect(read('.codex/config.toml')).toBe(`${settings}\n${server}`);
  });

  it('an app that loses it again can have it back again, and Recued keeps one copy of it', async () => {
    cursor(keyFor(pack).entry);
    const { taken_out: [{ id }] } = await takeOut('Cursor');
    const without = read('.cursor/mcp.json');
    await putBack(id);
    const { ino } = statSync(inHome('.cursor/mcp.json'));
    await putBack(id);
    expect(statSync(inHome('.cursor/mcp.json')).ino).toBe(ino);
    write('.cursor/mcp.json', without);
    expect((await list()).taken_out).toMatchObject([{ id, back: false }]);
    await putBack(id);
    const again = await takeOut('Cursor');
    expect(again.taken_out).toHaveLength(1);
    await putBack(again.taken_out[0].id);
    expect(read('.cursor/mcp.json')).toContain(KEY);
  });

  it('the owner can delete the copy', async () => {
    cursor(keyFor(pack).entry);
    const { taken_out: [{ id }] } = await takeOut('Cursor');
    expect(await handlers()['collection.connection.mcpImportForget']!({ id }, undefined)).toMatchObject({ taken_out: [] });
    expect(await refusal(putBack(id))).toBe('Recued no longer has this copy.');
  });

  it('never writes over another server of that name', async () => {
    cursor(keyFor(pack).entry);
    const { taken_out: [{ id }] } = await takeOut('Cursor');
    cursor(undefined, { command: 'something-else' });
    const before = read('.cursor/mcp.json');
    expect(await refusal(putBack(id))).toBe('Cursor has another server named notes now. Rename or remove that one in Cursor, then put this one back.');
    expect([read('.cursor/mcp.json'), (await list()).taken_out]).toMatchObject([before, [{ back: false }]]);
  });

  it('makes the file again when the app has none', async () => {
    cursor(keyFor(pack).entry);
    const { taken_out: [{ id }] } = await takeOut('Cursor');
    rmSync(inHome('.cursor/mcp.json'));
    await putBack(id);
    expect(JSON.parse(read('.cursor/mcp.json'))).toEqual({ mcpServers: { notes: NOTES } });
    expect(statSync(inHome('.cursor/mcp.json')).mode & 0o777).toBe(0o600);
  });
});

describe('when it goes wrong', () => {
  it('a file Recued cannot read whole stays as it is, and no error quotes it', async () => {
    cursor(keyFor(pack).entry);
    const { taken_out: [{ id }] } = await takeOut('Cursor');
    write('.cursor/mcp.json', `{ "mcpServers": { "other": { "env": { "OTHER_KEY": "${KEY}" } } `);
    expect(await refusal(putBack(id))).toBe(`Recued could not change ${inHome('.cursor/mcp.json')}.`);
    take.remove(id);
    cursor(keyFor(pack).entry, { ...NOTES, note: '@' });
    const bytes = Buffer.from(read('.cursor/mcp.json').replace('@', '\u00ff'), 'latin1');
    writeFileSync(inHome('.cursor/mcp.json'), bytes);
    expect(await refusal(takeOut('Cursor'))).toBe(`Recued could not change ${inHome('.cursor/mcp.json')}.`);
    expect([readFileSync(inHome('.cursor/mcp.json')), take.list()]).toEqual([bytes, []]);
  });

  it('a file that is not to be written stays as it is, and Recued keeps no copy', async () => {
    cursor(keyFor(pack).entry);
    const before = read('.cursor/mcp.json');
    chmodSync(inHome('.cursor/mcp.json'), 0o400);
    expect(await refusal(takeOut('Cursor'))).toBe(`Recued is not allowed to change ${inHome('.cursor/mcp.json')}.`);
    expect([read('.cursor/mcp.json'), take.list()]).toEqual([before, []]);
  });

  it('nothing is taken out while Recued cannot keep it', async () => {
    cursor(keyFor(pack).entry);
    const [{ id }, before] = [(await notes())!, read('.cursor/mcp.json')];
    vaultKey = null;
    const locked = handlers()['collection.connection.mcpImportTakeOut']!({ id, app: 'Cursor' }, undefined);
    expect(await refusal(locked)).not.toBe('done');
    expect([read('.cursor/mcp.json'), take.list()]).toEqual([before, []]);
  });

  it('a server the app changed in between stays, and Recued keeps no copy', async () => {
    cursor(keyFor(pack).entry);
    const { save } = take;
    take = { ...take, save: async (...args) => {
      const id = await save(...args);
      write('.cursor/mcp.json', read('.cursor/mcp.json').replace(KEY, 'a-newer-key'));
      return id;
    } };
    expect(await refusal(takeOut('Cursor'))).toBe('Cursor changed its settings just now. Look again, then take it out.');
    expect([read('.cursor/mcp.json').includes('a-newer-key'), take.list()]).toEqual([true, []]);
  });

  it('Claude Code\'s settings are left alone while it saves them itself, and so is its lock', async () => {
    const lock = inHome('.claude.json.lock');
    write('.claude.json', { mcpServers: { notes: NOTES, recued: keyFor(pack).entry } });
    const before = read('.claude.json');
    mkdirSync(lock);
    lockWait.isShort = true;
    expect(await refusal(takeOut('Claude Code'))).toBe('Claude Code is saving its settings right now. Try again in a moment.');
    expect([read('.claude.json'), take.list(), existsSync(lock)]).toEqual([before, [], true]);
  });

  it('the key is kept when the file was written and an error came after', async () => {
    cursor(keyFor(pack).entry);
    disk.failsAfterWriting = true;
    expect(await refusal(takeOut('Cursor'))).toContain('Recued could not change');
    expect(read('.cursor/mcp.json')).not.toContain(KEY);
    const { taken_out: [{ id, back }] } = await list();
    expect(back).toBe(false);
    expect(await take.open(id)).toContain(KEY);
  });
});

describe('an app\'s file', () => {
  const FILE = 'settings.json';
  const edit = (text: string): string => text.replace('old', 'new');

  it('stays a link, as open to others as it was, with its byte-order mark', async () => {
    write('real/settings.json', '\uFEFF{"a":"old"}');
    chmodSync(inHome('real/settings.json'), 0o644);
    symlinkSync(inHome('real/settings.json'), inHome(FILE));
    await editAppFile({ file: inHome(FILE), locks: false }, (text) => {
      expect(text.startsWith('{')).toBe(true);
      return edit(text);
    });
    expect(lstatSync(inHome(FILE)).isSymbolicLink()).toBe(true);
    expect(read('real/settings.json')).toBe('\uFEFF{"a":"new"}');
    expect(statSync(inHome('real/settings.json')).mode & 0o777).toBe(0o644);
  });

  it('is changed only under Claude Code\'s own lock, which is gone afterwards', async () => {
    const lock = inHome(`${FILE}.lock`);
    write(FILE, 'old');
    mkdirSync(lock);
    const change = editAppFile({ file: inHome(FILE), locks: true }, (text) => {
      expect(existsSync(lock)).toBe(true);
      return edit(text);
    });
    await new Promise((resolve) => { setTimeout(resolve, 250); });
    expect(read(FILE)).toBe('old');
    write(FILE, 'old, and more');
    rmdirSync(lock);
    await change;
    expect([read(FILE), existsSync(lock)]).toEqual(['new, and more', false]);
  });

  it('is not kept waiting by a lock that was left behind', async () => {
    write(FILE, 'old');
    mkdirSync(inHome(`${FILE}.lock`));
    const minuteAgo = Date.now() / 1000 - 60;
    utimesSync(inHome(`${FILE}.lock`), minuteAgo, minuteAgo);
    await editAppFile({ file: inHome(FILE), locks: true }, edit);
    expect(read(FILE)).toBe('new');
  });
});
