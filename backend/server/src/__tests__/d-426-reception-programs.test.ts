/** D-426 §§ 2, 5 — owner settings, through the Reception handlers and SQLite. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import {
  isReservedLocalRpc, RECEPTION_OWN_WORDS, RECEPTION_RPC_METHODS, type ReceptionProgramSetInput,
} from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { PAUSE_LOCAL_METHODS } from '../pause-rpc-local-methods.js';
import { createPreviewHashStore } from '../ports/reception/preview-hash.js';
import { makeReceptionHandlers } from '../reception-rpc-handler.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { createReceptionProgramStore } from '../storage/reception-program-store.js';
import { createStaffProgramStore } from '../storage/staff-program-store.js';
import { createHostnameRegistryStore } from '../storage/hostname-registry.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';

const client = { ws: {}, instance_id: 'paired', realm: 'owner', display_name: 'owner', connected_at: 1 };
const databases: Database.Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close();
});

const open = (path = ':memory:') => {
  const db = new Database(path);
  databases.push(db);
  ensureReceptionSchema(db);
  const endpoints = createPublicEndpointRegistryStore(db);
  const names = createHostnameRegistryStore(db);
  names.upsert({ hostname: 'one.example.test', enabled: true, ownership_status: 'verified', server_identity_id: 's',
    cert_source: 'byo_uploaded', cert_fingerprint: 'ready' });
  const staff = createStaffProgramStore(db, names, () => Buffer.alloc(32));
  let time = 100;
  const now = () => time;
  const { handlers, methods } = makeReceptionHandlers({
    getStore: () => endpoints, getPreviewStore: createPreviewHashStore,
    getPepper: () => Buffer.alloc(32), getShareBaseUrl: () => 'https://shop.example.test',
    auditLog: createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>()),
    broadcast: () => undefined, now,
    programs: {
      store: createReceptionProgramStore(db, now), staff,
      ownPorts: () => [4711, 8443],
      status: async () => ({ reception_public: false, public_port: { port: 8443, listening: staff.any() } }),
    },
  })!;
  return {
    db, handlers, methods, staff, names,
    tick: () => { time += 1; },
    set: (args: ReceptionProgramSetInput) => handlers['reception.program.set'](args, client),
    list: () => handlers['reception.program.list']({}, client),
    remove: (word: string) => handlers['reception.program.remove']({ word }, client),
    stop: () => handlers['reception.emergency_disable_all']({}, client),
  };
};

it('keeps all three settings available during a pause, paired only and off MCP', async () => {
  const { handlers, methods } = open();
  const unpaired = { ...client, instance_id: null };
  expect(methods).toEqual(RECEPTION_RPC_METHODS);
  for (const method of ['reception.program.list', 'reception.program.set', 'reception.program.remove']) {
    expect(isReservedLocalRpc(method)).toBe(true);
    expect(PAUSE_LOCAL_METHODS.has(method)).toBe(true);
  }
  await expect(handlers['reception.program.list']({}, unpaired)).rejects.toMatchObject({ code: 'permission_denied' });
  await expect(handlers['reception.program.set']({ word: 'shop', port: 8080 }, unpaired))
    .rejects.toMatchObject({ code: 'permission_denied' });
  await expect(handlers['reception.program.remove']({ word: 'shop' }, unpaired)).rejects.toMatchObject({ code: 'permission_denied' });
});

it('registers staff separately, hands the installation key only to the local owner and removes only that binding', async () => {
  const { handlers, staff, names, stop } = open();
  const local = { ...client, ws: { _socket: { remoteAddress: '127.0.0.1' } } };
  const input = { word: 'photos', hostname: 'one.example.test', port: 18653, public_port: 8443, id: 'a'.repeat(32) };
  const set = handlers['reception.staff.set'];
  await expect(set(input, client)).rejects.toMatchObject({ code: 'permission_denied' });
  await expect(set(input, { ...local, instance_id: null })).rejects.toMatchObject({ code: 'permission_denied' });
  for (const change of [{ port: 8443 }, { public_port: 443 }, { word: '' }, { hostname: 'other.example.test' }]) {
    await expect(set({ ...input, ...change }, local)).rejects.toMatchObject({ code: 'bad_request' });
  }
  const { secret } = await set(input, local);
  expect(secret).toHaveLength(64);
  expect(staff.target(input.hostname, input.word)?.secret).toBe(secret);
  const { programs } = await handlers['reception.staff.list']({}, local);
  expect(programs).toEqual([{ word: 'photos', hostname: input.hostname, port: input.port, id: input.id }]);
  await expect(set({ ...input, id: 'b'.repeat(32) }, local)).rejects.toMatchObject({ code: 'bad_request' });
  const remove = handlers['reception.staff.remove'];
  expect(await remove({ ...input, id: 'b'.repeat(32) }, local)).toEqual({ removed: false });
  names.setProgramPort(input.hostname, 7001);
  expect(staff.target(input.hostname, input.word)).toBeNull();
  names.setProgramPort(input.hostname, null);
  expect(await remove(input, local)).toEqual({ removed: true });
  expect((await set(input, local)).secret).not.toBe(secret);
  await stop();
  expect(staff.any()).toBe(false);
});

it('checks the exact word, port and switch before saving', async () => {
  const { set, list } = open();
  for (const word of ['', 'a'.repeat(41), 'Shop', '1shop', '-shop', 'sh_op', 'shop/x', 'shóp', '%73hop', 'shop ', 1, null]) {
    await expect(set({ word: word as string, port: 8080 })).rejects.toMatchObject({ code: 'word_invalid' });
  }
  for (const word of RECEPTION_OWN_WORDS) {
    await expect(set({ word, port: 8080 })).rejects.toMatchObject({ code: 'word_is_receptions' });
  }
  for (const port of [4711, 8443]) {
    await expect(set({ word: 'shop', port })).rejects.toMatchObject({ code: 'port_is_recueds' });
  }
  for (const port of [0, 65536, 1.5, '8080', null]) {
    await expect(set({ word: 'shop', port: port as number })).rejects.toMatchObject({ code: 'bad_request' });
  }
  await expect(set({ word: 'shop', port: 8080, enabled: 'false' as unknown as boolean }))
    .rejects.toMatchObject({ code: 'bad_request' });
  expect((await list()).programs).toEqual([]);
  await set({ word: 'a', port: 1 });
  await set({ word: 'b-'.repeat(20), port: 65535 });
  expect((await list()).programs.map(p => p.word)).toEqual(['a', 'b-'.repeat(20)]);
});

it('rejects a malformed removal but can still remove a word that Reception has since taken', async () => {
  const { db, remove } = open();
  await expect(remove('shop/x')).rejects.toMatchObject({ code: 'word_invalid' });
  expect(await remove('intake')).toEqual({ removed: false });
  // Model a row from before a word became reserved.
  db.exec(`INSERT INTO reception_program (word, port, enabled, created_at, updated_at) VALUES ('intake', 8080, 0, 10, 10)`);
  expect(await remove('intake')).toEqual({ removed: true });
});

it('keeps the switch and creation date through edits, emergency shutoff and a restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'programs-'));
  try {
    const path = join(folder, 'server.db');
    const first = open(path);
    const { program } = await first.set({ word: 'shop', port: 8080 });
    expect(program).toEqual({ word: 'shop', port: 8080, enabled: true, created_at: 100, updated_at: 100 });
    await first.set({ word: 'a', port: 8081, enabled: false });
    await first.set({ word: 'books', port: 8082 });
    first.tick();
    expect(await first.stop()).toEqual({ disabled_count: 2 });
    expect(await first.stop()).toEqual({ disabled_count: 0 });
    first.db.close();

    const again = open(path);
    expect((await again.list()).programs).toEqual([
      { word: 'a', port: 8081, enabled: false, created_at: 100, updated_at: 100 },
      { word: 'books', port: 8082, enabled: false, created_at: 100, updated_at: 101 },
      { ...program, enabled: false, updated_at: 101 },
    ]);
    again.tick();
    again.tick();
    expect((await again.set({ word: 'shop', port: 8083 })).program)
      .toEqual({ ...program, port: 8083, enabled: false, updated_at: 102 });
    await again.set({ word: 'shop', port: 8083, enabled: true });
    expect((await again.list()).programs.filter(p => p.enabled).map(p => p.word)).toEqual(['shop']);
    expect(await again.remove('shop')).toEqual({ removed: true });
    expect(await again.remove('shop')).toEqual({ removed: false });
    again.db.close();
    expect((await open(path).list()).programs.map(p => p.word)).toEqual(['a', 'books']);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

it('counts disabled paths at the limit, permits edits and releases a place on removal', async () => {
  const { set, list, remove } = open();
  for (let i = 0; i < 20; i++) await set({ word: `desk-${i}`, port: 8000, enabled: false });
  await expect(set({ word: 'extra', port: 8000 })).rejects.toMatchObject({ code: 'too_many' });
  expect((await set({ word: 'desk-0', port: 8081 })).program).toMatchObject({ enabled: false, port: 8081 });
  await remove('desk-1');
  await set({ word: 'extra', port: 8000 });
  expect((await list()).programs).toHaveLength(20);
});
