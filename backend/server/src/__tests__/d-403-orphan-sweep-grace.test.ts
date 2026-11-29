/** D-403, 2026-11-28 (the owner: "do these", the blob tables left until after the release) — an orphan
 *  sweep keeps any blob written within its grace.
 *
 *  The inventory of every writer into a swept root found no table the keep-set readers miss. What it did
 *  find: a writer stores its bytes before its row lands, and a Reception drop removes its temp, reads the
 *  rest of the visitor's upload and seals their details in between, so a space-pressure sweep in those
 *  seconds deleted the visitor's file and the drop's record then pointed at nothing. Over the real blob
 *  store, the real drop writer, the real keep-set reader and the real cascade. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createRuntimeConfigStore, runtimeDefaults } from '@recued/config';
import { createInMemoryStore } from '@recued/cache';
import { createAuditLogStore, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createGateRegistry } from '../storage-gates.js';
import { createPressureStateStore } from '../pressure-state.js';
import { createBlobStore, resolveBlobObjectPath, type BlobStore } from '../storage/blob-store.js';
import {
  CASCADE_ORPHAN_GRACE_MS,
  createEvictionCascade,
  DEFAULT_CASCADE_CONFIG,
  type CascadeConfig,
} from '../eviction-cascade.js';
import { writeDropBlobStream } from '../ports/reception/drop-blob-storage.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createReceptionDropBlobStore } from '../storage/reception-drop-store.js';
import { listCollectionReferencedBlobHashes } from '../storage/collection-blob-refs.js';

const HOUR = 3_600_000;
const KEY = randomBytes(32);
let root: string;
const databases: Database.Database[] = [];
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'd403-sweep-grace-')); });
afterEach(() => {
  while (databases.length > 0) databases.pop()!.close();
  rmSync(root, { recursive: true, force: true });
});

const writtenAgo = (store: BlobStore, hash: string, ms: number): void => {
  const at = new Date(Date.now() - ms);
  utimesSync(resolveBlobObjectPath(store.root, hash), at, at);
};

describe('the orphan sweep\'s grace', () => {
  it('keeps a blob nothing holds while it is young and takes it once older; with no grace, at once', async () => {
    const blobs = createBlobStore(join(root, 'blobs'));
    const young = await blobs.put(Buffer.from('written a minute ago'));
    const old = await blobs.put(Buffer.from('written two hours ago'));
    writtenAgo(blobs, young, 60_000);
    writtenAgo(blobs, old, 2 * HOUR);
    expect(await blobs.sweepOrphans(new Set(), { graceMs: HOUR })).toBe(1);
    expect(await blobs.has(young)).toBe(true);
    expect(await blobs.has(old)).toBe(false);
    // Against the clock it is given: an hour on, the young one is past the grace too.
    expect(await blobs.sweepOrphans(new Set(), { graceMs: HOUR, now: () => Date.now() + HOUR })).toBe(1);
    expect(await blobs.has(young)).toBe(false);
    // No grace, the default: the keep-set alone decides, as before.
    const fresh = await blobs.put(Buffer.from('written now'));
    expect(await blobs.sweepOrphans(new Set())).toBe(1);
    expect(await blobs.has(fresh)).toBe(false);
  });

  it('a write that finds its blob already stored marks it written now, through put and putFile', async () => {
    const blobs = createBlobStore(join(root, 'blobs'), { getEncryptionKey: () => KEY });
    const bytes = Buffer.from('the same bytes, stored long ago');
    const hash = await blobs.put(bytes);
    writtenAgo(blobs, hash, 2 * HOUR);
    expect(await blobs.put(bytes)).toBe(hash);
    expect(await blobs.sweepOrphans(new Set(), { graceMs: HOUR })).toBe(0);
    writtenAgo(blobs, hash, 2 * HOUR);
    const source = join(root, 'source.bin');
    writeFileSync(source, bytes);
    expect(await blobs.putFile!(source)).toBe(hash);
    expect(await blobs.sweepOrphans(new Set(), { graceMs: HOUR })).toBe(0);
    expect((await blobs.get(hash))!.equals(bytes)).toBe(true);
    // Left alone past the grace, it goes.
    writtenAgo(blobs, hash, 2 * HOUR);
    expect(await blobs.sweepOrphans(new Set(), { graceMs: HOUR })).toBe(1);
  });

  it('a write after the sweep took its blob stores it again', async () => {
    const blobs = createBlobStore(join(root, 'blobs'));
    const bytes = Buffer.from('swept, then written again');
    const hash = await blobs.put(bytes);
    expect(await blobs.sweepOrphans(new Set())).toBe(1);
    expect(await blobs.put(bytes)).toBe(hash);
    expect((await blobs.get(hash))!.equals(bytes)).toBe(true);
  });
});

/** The cache surface's reclaim, as the server composes it: the in-memory cache, the real keep-set reader
 *  over a database holding the Reception tables, and the encrypted root the drops write to. */
const pressureSweep = async (db: Database.Database, cacheBlobs: BlobStore, config: CascadeConfig): Promise<void> => {
  const registry = createGateRegistry({
    config: createRuntimeConfigStore(runtimeDefaults()),
    initialUsage: { vault: 0, account_store: 0, shared_store: 0, cache: 0, audit: 0, schedules: 0 },
  });
  // Under pressure before the cascade exists, so the reclaim below is the one that runs, not one the
  // gate's change started.
  const gate = registry.get('cache')!;
  gate.setUsed(gate.info().pressureAt + 1);
  const cascade = createEvictionCascade({
    registry,
    state: createPressureStateStore(db),
    auditLog: createAuditLogStore(
      createSQLiteCollection<AuditEntry>(db, 'audit_entries'),
      createSQLiteCollection<ActivityEntry>(db, 'audit_activities'),
    ),
    cache: createInMemoryStore({ onBytesChanged: (delta) => registry.cache.addUsed(delta) }),
    cacheBlobs,
    cacheBlobRefs: () => new Set(),
    collectionBlobRefs: () => listCollectionReferencedBlobHashes(db),
    config: () => config,
    db,
  });
  try {
    // `ran`, not `success`: the pressure here is a number, with no cache values to evict, so the gate
    // stays over its line whatever the sweep frees.
    expect(await cascade.reclaim('cache', { force: true })).toMatchObject({ ran: true });
  } finally {
    await cascade.close();
  }
};

describe('⛔ a Reception drop\'s file and a space-pressure sweep before its record lands', () => {
  const dropFile = async () => {
    const db = new Database(':memory:');
    databases.push(db);
    ensureReceptionSchema(db);
    const cacheBlobs = createBlobStore(join(root, 'cache_blobs'), { getEncryptionKey: () => KEY });
    const written = await writeDropBlobStream(Readable.from([Buffer.from('%PDF-1.7 the file a visitor dropped')]), {
      drop_blobs_root: join(root, 'drop_blobs'), blobs: cacheBlobs, size_cap_bytes: 1_000_000, now: Date.now(),
    });
    return { db, cacheBlobs, written };
  };

  it('the sweep leaves the file, and the record that lands after holds it as any drop\'s does', async () => {
    expect(DEFAULT_CASCADE_CONFIG.orphanGraceMs).toBe(CASCADE_ORPHAN_GRACE_MS);
    const { db, cacheBlobs, written } = await dropFile();
    // The drop handler is still reading the rest of the upload and sealing the visitor's details.
    expect(listCollectionReferencedBlobHashes(db).has(written.content_hash)).toBe(false);
    await pressureSweep(db, cacheBlobs, DEFAULT_CASCADE_CONFIG);
    expect(await cacheBlobs.has(written.content_hash)).toBe(true);
    createReceptionDropBlobStore(db).insert({
      blob_id: 'b-1', endpoint_id: 'ep-drop', uploaded_at: Date.now(), source_ip_hash: null, visitor_email_encrypted: null,
      visitor_name_encrypted: null, visitor_description_encrypted: null, filename_sanitized: 'file.pdf',
      mime_type_reported: 'application/pdf', mime_type_detected: 'application/pdf', size_bytes: written.size_bytes,
      content_hash: written.content_hash, storage_path: written.relative_path, processing_outcome: 'pending',
    });
    expect(listCollectionReferencedBlobHashes(db).has(written.content_hash)).toBe(true);
  });

  it('…and the grace is what kept it: with none, the same sweep takes the visitor\'s file', async () => {
    const { db, cacheBlobs, written } = await dropFile();
    await pressureSweep(db, cacheBlobs, { ...DEFAULT_CASCADE_CONFIG, orphanGraceMs: 0 });
    expect(await cacheBlobs.has(written.content_hash)).toBe(false);
  });
});
