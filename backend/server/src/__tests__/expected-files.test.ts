import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it, vi } from 'vitest';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { CollectionRecord } from '@recued/contracts';
import { createCollectionRegistry } from '../collections/registry.js';
import type { Collection } from '../collections/types.js';
import { createExpectedFileSources } from '../expected-file-sources.js';
import { createExpectedFiles, expectedWindow } from '../expected-files.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { startWatchedFolder } from './helpers/watched-folder.js';

afterEach(() => vi.useRealTimers());

it('keeps the chosen local hour across DST and restores the 31st after a short month', () => {
  const time_zone = 'America/Los_Angeles';
  const weekly = expectedWindow({ frequency: 'weekly', day: 5, time: '17:00', time_zone }, Date.parse('2026-03-10T19:00Z'));
  expect(new Date(weekly.due).toISOString()).toBe('2026-03-07T01:00:00.000Z');
  expect(new Date(weekly.next).toISOString()).toBe('2026-03-14T00:00:00.000Z');
  const monthly = expectedWindow({ frequency: 'monthly', day: 31, time: '08:00', time_zone }, Date.parse('2026-03-01T19:00Z'));
  expect(new Date(monthly.due).toISOString()).toBe('2026-02-28T16:00:00.000Z');
  expect(new Date(monthly.next).toISOString()).toBe('2026-03-31T15:00:00.000Z');
});

it('waits for a complete folder walk, notifies once across restart, and settles a late file for only one deadline', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const clock = (t: string) => vi.setSystemTime(Date.parse('2026-04-' + t + 'Z'));
  clock('03T09:00');
  const db = new Database(':memory:');
  const root = mkdtempSync(join(tmpdir(), 'expected-files-'));
  const registry = createCollectionRegistry();
  writeFileSync(join(root, 'Sales March 2026.csv'), 'old');
  const folder = await startWatchedFolder({ db, bus: createWarehouseEventBus(), registry, root, slug: 'reports' });
  let paused = false;
  const pushes: unknown[] = [];
  const history: string[] = [];
  const make = () => createExpectedFiles({ db, files: createExpectedFileSources(registry), timeZone: () => 'UTC',
    codec: createPreapprovalCodec(() => new Uint8Array(32).fill(6)), canRun: () => !paused,
    auditLog: { logActivity: async entry => { history.push(entry.activity_id!); } },
    notifier: { notify: async message => { pushes.push(message); } } });
  let service = make();
  try {
    const sample = service.examples({ slug: 'reports' }).examples[0]!;
    expect(sample.pattern).toBe('sales # #.csv');
    const input = { frequency: 'weekly', day: 5, time: '17:00', time_zone: 'UTC', slug: 'reports',
      record_id: sample.record_id, version: sample.version } as const;
    await expect(service.add({ ...input, day: 7 })).rejects.toThrow();
    await expect(service.add({ ...input, version: 'stale' })).rejects.toThrow();
    const first = await service.add(input);
    expect((await service.add(input)).id).toBe(first.id);
    const status = () => service.list().watches[0]!.status;
    expect(status()).toBe('waiting');
    expect(db.prepare("SELECT value FROM server_state WHERE key LIKE 'expected-file.%'").get()).not.toEqual(
      expect.objectContaining({ value: expect.stringContaining('Sales March') }));
    clock('03T17:01');
    folder.collection.beginWalk();
    await folder.collection.endWalk({ complete: false });
    await service.tick();
    expect(status()).toBe('checking');
    expect(pushes).toHaveLength(0);
    paused = true;
    await folder.stack.walkFolderAgain('reports');
    await service.tick();
    expect(pushes).toHaveLength(0);
    paused = false;
    await service.tick();
    expect(status()).toBe('missing');
    await service.stop();
    service = make();
    await service.tick();
    expect(history).toHaveLength(1);
    expect(pushes).toHaveLength(1);
    expect(JSON.stringify(pushes)).not.toContain('Sales');
    clock('03T17:10');
    writeFileSync(join(root, 'Sales April 2026.csv'), 'new');
    await folder.stack.walkFolderAgain('reports');
    await service.tick();
    expect(status()).toBe('arrived');
    clock('10T17:01');
    await folder.stack.walkFolderAgain('reports');
    await service.tick();
    expect(status()).toBe('missing');
    expect(pushes).toHaveLength(2);
    const saved = folder.stack.instances.get('file', 'reports')!;
    folder.stack.instances.upsert({ ...saved, config: { path: join(root, 'somewhere-else') } });
    await service.tick();
    expect(status()).toBe('checking');
    await expect(service.add(input)).rejects.toThrow('example changed');
    expect(service.remove(first.id).removed).toBe(true);
    expect(service.list().watches).toEqual([]);
  } finally {
    await service.stop();
    await folder.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('binds an attachment to its sender and inbox, waits for sync and looks past a page of unrelated files', () => {
  const record = (id: string, at: number, from: string): CollectionRecord => ({ record_id: 'mail:' + id, received_at: at,
    modified_at: at, source_id: id, hot_fields: { from, direction: 'inbound' }, size_bytes: 12 });
  const rows = new Map<string, CollectionRecord>();
  const attachments: CollectionRecord[] = [];
  const include = (i: number, sender: string, at: number, mailbox = 'office') => {
    const email = record(String(i), at, sender);
    rows.set(email.record_id, email);
    attachments.unshift({ ...email, record_id: 'file:' + i, received_at: i + 100, source_id: mailbox + '/' + email.record_id + ':1',
      hot_fields: { filename: 'Report ' + i + '.pdf', origin: 'mail_attachment' } });
  };
  include(0, 'Billing <reports@example.org>', 1);
  const health = () => ({ state: 'connected', pending_queue_size: 0, last_indexed_at: 300, error_count_24h: 0 });
  const inbox = { platform: 'mail', slug: 'office', accountEmail: 'me@example.org', get: (id: string) => rows.get(id), firstRead: () => null,
    lastInboundSyncAt: 4, health };
  const files = { platform: 'file', slug: 'received', health, get: (id: string) => attachments.find(a => a.record_id === id),
    list: (args: { limit: number; before?: { received_at: number } }) =>
      attachments.filter(a => a.received_at < (args.before?.received_at ?? Infinity)).slice(0, args.limit) };
  const sources = createExpectedFileSources({ get: (platform, slug) =>
    (platform === 'file' ? files : slug === 'office' ? inbox : { ...inbox, slug }) as unknown as Collection,
    list: () => [] });
  const source = sources.example('received', 'file:0')!.source;
  include(1, 'reports@example.org', 4); // A newly indexed historical email.
  include(2, 'reports@example.org', 150, 'home');
  include(3, 'other@example.org', 150);
  expect(sources.check(source, 10, 100, 400)).toBe('checking');
  inbox.lastInboundSyncAt = 300;
  expect(sources.check(source, 10, 100, 400)).toBe('missing');
  inbox.accountEmail = 'replacement@example.org';
  expect(sources.check(source, 10, 100, 400)).toBe('checking');
  inbox.accountEmail = 'me@example.org';
  include(110, 'Unknown sender', 150);
  expect(sources.check(source, 10, 100, 400)).toBe('checking');
  include(4, 'reports@example.org', 151);
  for (let i = 5; i < 110; i++) include(i, 'other@example.org', 155);
  expect(sources.check(source, 10, 100, 400)).toMatchObject({ at: 151 });
});

it('compares only selected cells, refuses stale acceptance and advances the encrypted baseline only after review', async () => {
  const db = new Database(':memory:');
  const sample = { record_id: 'file:sample', filename: 'Stock 2026-03.csv', source: 'shop', pattern: 'stock #-#.csv', version: 'v1' };
  const source = { slug: 'shop', key: 'stock', location: 'location' };
  const first = { source, example: sample, at: 1 };
  let at = Date.parse('2026-04-03T12:00Z');
  const arrival = { ...first, at: at + 1000, example: { ...sample, record_id: 'file:report', filename: 'Stock 2026-04.csv', version: 'v2' } };
  const header = 'SKU,Stock,AsOf,Private\n';
  const old = header + 'Shoe,8,2026-03-27,hidden\nCoat,5,2026-03-27,hidden';
  let report = old;
  const push = vi.fn(async () => {});
  let beforeRead: (() => void) | undefined;
  const make = () => createExpectedFiles({ db, timeZone: () => 'UTC', now: () => at, canRun: () => true,
    codec: createPreapprovalCodec(() => new Uint8Array(32).fill(5)),
    files: { sources: () => [], examples: () => ({ examples: [sample] }), example: () => first, check: () => arrival },
    readCsv: async id => { beforeRead?.(); return Buffer.from(id === sample.record_id ? old : report); },
    auditLog: { logActivity: async () => {} }, notifier: { notify: push } });
  let service = make();
  try {
    const input = { frequency: 'weekly', day: 5, time: '17:00', time_zone: 'UTC', slug: 'shop', record_id: sample.record_id, version: 'v1' } as const;
    const preview = await service.preview(input);
    expect(preview).toMatchObject({ columns: ['SKU', 'Stock', 'AsOf', 'Private'], rows: 2 });
    const csv = { key: 'SKU', columns: ['Stock'], date_column: 'AsOf', hash: preview.hash };
    await expect(service.add({ ...input, csv: { ...csv, hash: 'stale' } })).rejects.toThrow('changed');
    const watch = await service.add({ ...input, csv });
    const current = () => service.list().watches[0]!;
    at = Date.parse('2026-04-03T17:01Z');
    for (const [bad, issue] of [[old, 'outside'], [header, 'no data'], ['SKU,AsOf\nX,2026-04-03', 'missing'],
      [header + 'A,1,2026-04-03,x\nA,2,2026-04-03,y', 'duplicate'], [header + 'A,1,2026-02-31,x', 'valid']] as const) {
      report = bad;
      await service.tick();
      expect(current().status).toBe('review');
      expect(current().report?.issue).toContain(issue);
      expect(current().report?.changes).toBeUndefined();
    }
    report = header + 'Shoe,0,2026-04-03,hidden\nBoot,6,2026-04-03,hidden';
    await service.tick();
    const changes = current().report!.changes!;
    expect(changes).toMatchObject({ added: 1, removed: 1, changed: 1 });
    expect(changes.examples).toContainEqual({ key: 'Shoe', column: 'Stock', before: '8', after: '0' });
    expect(JSON.stringify(current())).not.toContain('hidden');
    expect(push).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(push.mock.calls)).not.toContain('Shoe');
    expect(JSON.stringify(db.prepare("SELECT value FROM server_state").all())).not.toContain('Shoe');
    await service.stop();
    service = make();
    report = report.replace('Shoe,0', 'Shoe,2');
    await expect(service.accept(watch.id, changes.token)).rejects.toThrow('changed');
    await service.tick();
    const corrected = current().report!.changes!;
    expect(corrected.examples[0]).toMatchObject({ before: '8', after: '2' });
    await service.accept(watch.id, corrected.token);
    expect(current().status).toBe('arrived');
    at = Date.parse('2026-04-10T17:01Z');
    arrival.at = at - 60000;
    report = report.replaceAll('2026-04-03', '2026-04-10').replace('Shoe,2', 'Shoe,4');
    await service.tick();
    expect(current().report?.changes?.examples[0]).toMatchObject({ before: '2', after: '4' });
    beforeRead = () => { service.remove(watch.id); };
    await service.tick();
    expect(service.list().watches).toEqual([]);
    expect(db.prepare("SELECT * FROM server_state WHERE key GLOB 'expected-*'").all()).toEqual([]);
  } finally { await service.stop(); db.close(); }
});
