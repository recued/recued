/** Collection CAS blob-reference reader.
 *
 *  Every warehouse `collection_*` table (mail / calendar / file / webhook
 *  bodies) keeps a `blob_hash` column pointing at a CAS object in the
 *  encrypted `cache_blobs` root (collections reuse the cache blob store).
 *  Both the archive export (which bundles referenced blobs) and the eviction
 *  cascade's orphan sweep (which keeps referenced blobs) need the union of
 *  those hashes across every collection table — so the scan lives here, in one
 *  place, consumed by both. */

import type Database from 'better-sqlite3';

/** Quote a SQLite identifier (table/column name), escaping embedded
 *  double-quotes. Collection table names come from `sqlite_master` — for an
 *  import that's an attacker-supplyable archive — so any name interpolated
 *  into SQL must be quoted to avoid a malformed/injected statement. */
export const quoteSqliteIdent = (name: string): string =>
  `"${name.replace(/"/g, '""')}"`;

/** Union of every CAS blob hash referenced by any `collection_*` table's
 *  `blob_hash` column. Returns an empty set when no collection tables exist.
 *
 *  ⚠ The name predates its one non-collection source (2026-11-28): Reception drops
 *  (`reception_drop_blob_metadata`) put their bytes in this same root at upload, and
 *  until a file record in Data → Files holds them, the drop's own record is the only
 *  thing pointing at them — a drop still waiting to be read (`pending`), or one whose
 *  link saves no file to Data → Files (no `data_file_entity_id`; a `failed` or
 *  refused drop too). Every reader of this set must keep those bytes, so they join it
 *  here, in the one place. The owner, asked about the space-pressure sweep reaping
 *  them: "the disk runs short, let it failed out loud for now, we can keep improving
 *  later but deletion or purging require more consideration". A drop whose file is in
 *  Data → Files is held by that file's record, as any received file is.
 *
 *  FAIL-CLOSED (like the sibling cache / shared / annotation readers, which all
 *  throw on error). This is deliberate: the eviction cascade consumes this set
 *  to decide which blobs to KEEP during a destructive orphan sweep, so a
 *  silently-incomplete set would reap LIVE collection bodies. A transient db
 *  error (SQLITE_BUSY / I/O — most likely exactly when the cascade runs, under
 *  storage pressure) therefore PROPAGATES → the sweep aborts with zero
 *  deletions rather than sweeping against a partial keepset.
 *
 *  Not every `collection_*` table carries a `blob_hash` column — e.g.
 *  `collection_instances` and `collection_file_inbound_storage_refs` do not.
 *  Those are skipped via a STRUCTURAL column probe (bound parameter, no
 *  interpolation), NOT by swallowing the resulting "no such column" — so a
 *  genuine transient error on a real body table is never mistaken for a missing
 *  column.
 *
 *  Both consumers now hold this line. The archive's `collectBlobHashesByStore`
 *  used to opt out, catching everything as "absent" — which turned a transient
 *  error into a signed backup missing the payloads its database references.
 *  Reaping live bodies and shipping an incomplete backup are the same mistake
 *  at different moments, so neither caller is lenient. */
export const listCollectionReferencedBlobHashes = (
  db: Database.Database,
): Set<string> => {
  const hashes = new Set<string>();
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'collection_%'`,
    )
    .all() as Array<{ name: string }>;
  const hasBlobHash = db.prepare(
    `SELECT 1 FROM pragma_table_info(?) WHERE name = 'blob_hash' LIMIT 1`,
  );
  for (const { name } of tables) {
    // Structural skip: a collection_* table with no blob_hash column holds no
    // CAS references (it is not a body table). Probe the column instead of
    // catching the query error, so transient errors still surface.
    if (!hasBlobHash.get(name)) continue;
    const rows = db
      .prepare(
        `SELECT DISTINCT blob_hash FROM ${quoteSqliteIdent(name)} WHERE blob_hash IS NOT NULL`,
      )
      .all() as Array<{ blob_hash: string }>;
    for (const r of rows) if (r.blob_hash) hashes.add(r.blob_hash);
  }
  // Reception drops (see above). Structural probe, never a swallowed error: a read
  // that fails throws, and the sweep that asked deletes nothing.
  const hasDrops = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reception_drop_blob_metadata'`)
    .get();
  if (hasDrops) {
    const drops = db
      .prepare(
        `SELECT storage_path, content_hash FROM reception_drop_blob_metadata
          WHERE processing_outcome = 'pending' OR data_file_entity_id IS NULL`,
      )
      .all() as Array<{ storage_path: string | null; content_hash: string | null }>;
    for (const d of drops) {
      if (d.storage_path) hashes.add(d.storage_path);
      if (d.content_hash) hashes.add(d.content_hash);
    }
  }
  return hashes;
};
