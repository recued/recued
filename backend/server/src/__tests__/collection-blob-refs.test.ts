/* `listCollectionReferencedBlobHashes` — the collection CAS-ref reader that the
 * eviction sweep keepset + the archive blob set both build on (blob-encryption
 * Phase 1). Exercised against a REAL sqlite db (the reader was previously only
 * reached through mocks). Key behaviors:
 *   - unions blob_hash across every body `collection_*` table;
 *   - STRUCTURALLY skips collection_* tables with no blob_hash column
 *     (`collection_instances`, `collection_file_inbound_storage_refs`) via the
 *     column probe — WITHOUT swallowing, so a transient error would still throw
 *     (fail-closed, matching the sibling cache/shared/annotation readers). */
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';

import { listCollectionReferencedBlobHashes } from '../storage/collection-blob-refs.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createReceptionDropBlobStore } from '../storage/reception-drop-store.js';
import { createBlobStore } from '../storage/blob-store.js';

describe('listCollectionReferencedBlobHashes', () => {
  let db: Database.Database;
  afterEach(() => db?.close());

  it('returns ∅ when there are no collection_* tables', () => {
    db = new Database(':memory:');
    db.exec(`CREATE TABLE cache_entries (blob_hash TEXT);`);
    expect(listCollectionReferencedBlobHashes(db)).toEqual(new Set());
  });

  it('unions blob_hash across body collection tables, ignoring NULLs + dupes', () => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE collection_mail_work (record_id TEXT PRIMARY KEY, blob_hash TEXT);
      CREATE TABLE collection_calendar_home (record_id TEXT PRIMARY KEY, blob_hash TEXT);
    `);
    db.exec(`
      INSERT INTO collection_mail_work VALUES ('a','h1'),('b','h2'),('c',NULL),('d','h1');
      INSERT INTO collection_calendar_home VALUES ('e','h3'),('f',NULL);
    `);
    expect(listCollectionReferencedBlobHashes(db)).toEqual(new Set(['h1', 'h2', 'h3']));
  });

  it('STRUCTURALLY skips collection_* tables with no blob_hash column (no throw)', () => {
    db = new Database(':memory:');
    // A body table + the two real non-body collection tables that lack a
    // blob_hash column. A naive `SELECT blob_hash FROM collection_instances`
    // would throw "no such column" and — if that throw were swallowed — a
    // transient error would be indistinguishable. The column probe skips these
    // structurally instead.
    db.exec(`
      CREATE TABLE collection_mail_work (record_id TEXT PRIMARY KEY, blob_hash TEXT);
      CREATE TABLE collection_instances (platform TEXT, slug TEXT, config_json TEXT);
      CREATE TABLE collection_file_inbound_storage_refs (slug TEXT, record_id TEXT, storage_ref TEXT);
    `);
    db.exec(`INSERT INTO collection_mail_work VALUES ('a','body-hash');`);
    // Must NOT throw despite the two column-less tables, and returns only the
    // body table's ref.
    expect(listCollectionReferencedBlobHashes(db)).toEqual(new Set(['body-hash']));
  });

  it('fail-closed: a genuine query error on a body table PROPAGATES (not swallowed)', () => {
    db = new Database(':memory:');
    db.exec(`CREATE TABLE collection_mail_work (record_id TEXT PRIMARY KEY, blob_hash TEXT);`);
    db.exec(`INSERT INTO collection_mail_work VALUES ('a','h1');`);
    db.close(); // reading a closed db throws — stands in for a transient/IO error
    expect(() => listCollectionReferencedBlobHashes(db)).toThrow();
    // guard afterEach against double-close
    db = undefined as unknown as Database.Database;
  });
});

/** 2026-11-28 — the owner: "the disk runs short, let it failed out loud for now, we can keep improving later but
 *  deletion or purging require more consideration". A Reception drop's bytes sit in the same root as the
 *  collections'; while its record is the only way to them, the set every sweep and purge keeps must hold them. */
describe('listCollectionReferencedBlobHashes — Reception drops', () => {
  let db: Database.Database;
  let dir: string | undefined;
  afterEach(() => { db?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

  const drop = (store: ReturnType<typeof createReceptionDropBlobStore>, blob_id: string, hash: string) => store.insert({
    blob_id, endpoint_id: 'ep-drop', uploaded_at: 1, source_ip_hash: null, visitor_email_encrypted: null,
    visitor_name_encrypted: null, visitor_description_encrypted: null, filename_sanitized: `${blob_id}.pdf`,
    mime_type_reported: 'application/pdf', mime_type_detected: 'application/pdf', size_bytes: 3, content_hash: hash,
    storage_path: hash, processing_outcome: 'pending' });

  it('keeps what a drop\'s record is the only way to: waiting, failed, or with no file in Data → Files', () => {
    db = new Database(':memory:');
    ensureReceptionSchema(db);
    const drops = createReceptionDropBlobStore(db);
    drop(drops, 'b-waiting', 'h-waiting');
    drop(drops, 'b-nofile', 'h-nofile'); drops.markProcessed({ blob_id: 'b-nofile', outcome: 'processed', data_file_entity_id: null });
    drop(drops, 'b-failed', 'h-failed'); drops.markProcessed({ blob_id: 'b-failed', outcome: 'failed' });
    // Its file is in Data → Files: that file's record holds the bytes, as any received file's does.
    drop(drops, 'b-file', 'h-file'); drops.markProcessed({ blob_id: 'b-file', outcome: 'processed', data_file_entity_id: 'file:1' });
    expect(listCollectionReferencedBlobHashes(db)).toEqual(new Set(['h-waiting', 'h-nofile', 'h-failed']));
  });

  it('⛔ the space-pressure sweep leaves a waiting drop\'s bytes on disk, and still takes what nothing holds', async () => {
    db = new Database(':memory:');
    ensureReceptionSchema(db);
    dir = mkdtempSync(join(tmpdir(), 'recued-drop-keep-'));
    const blobs = createBlobStore(join(dir, 'cache_blobs'));
    const dropped = await blobs.put(Buffer.from('a file a visitor dropped'));
    const stray = await blobs.put(Buffer.from('bytes nothing points at'));
    drop(createReceptionDropBlobStore(db), 'b-waiting', dropped);
    await blobs.sweepOrphans(listCollectionReferencedBlobHashes(db));
    expect(await blobs.has(dropped)).toBe(true);
    expect(await blobs.has(stray)).toBe(false);
  });
});
