/** Phase 7 (D-110 + D-111) — DB-backed instance configuration store.
 *
 *  Every `data.{platform}.{slug}` pairing on this server lives as one
 *  row in `collection_instances`. TOML is the operator-concern surface
 *  (`db_path`, ports, bootstrap pairing); per-instance config + cached
 *  caps + auth_state all live here — so user-facing Add / Edit /
 *  Remove actions flow through the extension UI + the enroll rpc
 *  family, never by hand-editing TOML.
 *
 *  `config_json` carries adapter-specific knobs (path for fs, bucket
 *  + credentials for s3, polling cadence, etc.). Secrets inside this
 *  JSON are expected to be encrypted at-rest via the existing
 *  @recued/crypto sub-DEK wrapper (same pattern mail/oauth tokens
 *  use — see collections/mail/oauth.ts). The store itself treats the
 *  column as opaque bytes; callers opt into encryption by wrapping
 *  sensitive fields before `upsert`.
 *
 *  `caps_json` is the serialized `FileCollectionCaps` produced at
 *  enroll time by the adapter's `probeCaps()`. Cached so parseRecipe
 *  doesn't need to touch the adapter on every install. Re-probe and the
 *  bounded adapter restart are explicit (`collection.file.resync`).
 *
 *  `auth_state` is separated from `caps_json` so runtime token
 *  expiry flips one column without rewriting the cached caps. The
 *  effective caps at dispatch time are `caps AND auth_state ===
 *  'healthy'` (enforced in the engine's gating layer, not the store).
 */

import type Database from 'better-sqlite3';
import { collectionAuthenticationLocks } from '../collection-authentication-locks.js';
import { initializePreapprovalLifecycle, synchronizePreapprovalIdentity } from '../storage/preapproval-lifecycle.js';
import type {
  CollectionAuthState,
  CollectionCaps,
  CollectionPlatform,
} from '@recued/contracts';

const TABLE = 'collection_instances';

export const collectionInstancePreapprovalMaterial = (row: Pick<CollectionInstanceRecord,
  'adapter_type' | 'config' | 'caps' | 'auth_state'>): unknown => ({
  adapter_type: row.adapter_type, config: row.config, caps: row.caps, auth_state: row.auth_state,
});

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS ${TABLE} (
    platform           TEXT NOT NULL,
    slug               TEXT NOT NULL,
    adapter_type       TEXT NOT NULL,
    config_json        TEXT NOT NULL,
    caps_json          TEXT NOT NULL,
    auth_state         TEXT NOT NULL,
    last_synced_at     INTEGER,
    created_at         INTEGER NOT NULL,
    updated_at         INTEGER NOT NULL,
    backfill_complete  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (platform, slug)
  );

  CREATE INDEX IF NOT EXISTS idx_${TABLE}_platform
    ON ${TABLE} (platform);

  CREATE INDEX IF NOT EXISTS idx_${TABLE}_auth_state
    ON ${TABLE} (auth_state);
`;

const hasColumn = (db: Database.Database, column: string): boolean => {
  const rows = db.prepare(`PRAGMA table_info(${TABLE})`).all() as Array<{
    name: string;
  }>;
  return rows.some((r) => r.name === column);
};

const AUTH_STATES: readonly CollectionAuthState[] = [
  'healthy',
  'expired',
  'unauthorized',
  'degraded',
];

const isAuthState = (v: string): v is CollectionAuthState =>
  (AUTH_STATES as readonly string[]).includes(v);

export interface CollectionInstanceRecord<Caps = CollectionCaps> {
  platform: CollectionPlatform;
  slug: string;
  adapter_type: string;
  /** Adapter-specific config. Callers parse + validate per adapter;
   *  the store treats it as opaque JSON so new adapters don't need
   *  store changes. Secret fields should be encrypted before arrival
   *  — the store never encrypts on callers' behalf. */
  config: Record<string, unknown>;
  caps: Caps;
  auth_state: CollectionAuthState;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number;
  /** D-124 Phase 2.1 — denormalized "initial backfill drain done" bool.
   *  Source of truth stays the adapter's cursor (gcal `nextSyncToken`,
   *  graph `deltaLink`, gmail `historyId`, etc.); this column is the
   *  fast emit-side lookup the trigger fan-out uses to suppress events
   *  while the source adapter is still draining its initial window.
   *  Adapter flips it via `markBackfillComplete` exactly once when the
   *  cursor first becomes stable. `upsert` preserves the value across
   *  routine config / caps / auth_state updates; only `markBackfillComplete`
   *  writes it. */
  backfill_complete: boolean;
}

export interface CollectionInstanceStore {
  /** Stable host identity across updates; delete/recreate always changes it.
   * Narrow non-SQLite doubles may omit this, disabling version-bound reviews. */
  getIncarnation?(platform: CollectionPlatform, slug: string): string | null;
  /** D-322 §44 — shared lifecycle lease across store handles for this DB.
   * Optional for narrow non-SQLite test doubles. */
  authenticationLocks?: Set<string>;
  /** Insert-or-replace by `(platform, slug)`. `created_at` preserved
   *  on replace — only `updated_at` moves forward on updates.
   *  `backfill_complete` is NOT a caller input — it's preserved across
   *  updates and defaults to `false` on insert. Adapters write it via
   *  `markBackfillComplete` at their cursor-stable-persist site. */
  upsert(
    record: Omit<
      CollectionInstanceRecord,
      'created_at' | 'updated_at' | 'backfill_complete'
    >,
  ): CollectionInstanceRecord;
  get(
    platform: CollectionPlatform,
    slug: string,
  ): CollectionInstanceRecord | null;
  /** Every row. Callers that care about filtering pass a platform. */
  list(platform?: CollectionPlatform): CollectionInstanceRecord[];
  delete(platform: CollectionPlatform, slug: string): boolean;
  /** Narrow write for the sync loop — updates auth_state +
   *  last_synced_at without touching caps / config. Returns the
   *  updated row or `null` when the `(platform, slug)` pair is
   *  unknown. */
  updateAuthState(
    platform: CollectionPlatform,
    slug: string,
    patch: { auth_state: CollectionAuthState; last_synced_at?: number },
  ): CollectionInstanceRecord | null;
  /** Narrow write for an explicit re-probe — replaces cached caps. */
  updateCaps(
    platform: CollectionPlatform,
    slug: string,
    caps: CollectionCaps,
  ): CollectionInstanceRecord | null;
  /** D-403 slice 4 — the sync start date an owner's purge sets (`config.sync_from`, epoch ms), or
   *  clears with null. One field written in place, so a sync loop's write at the same moment is
   *  never lost to a whole-row copy. ⛔ Its only writer: `upsert` keeps the stored date whatever
   *  config it is given (`OWNER_HELD_CONFIG_KEYS`). */
  updateSyncFrom?(
    platform: CollectionPlatform,
    slug: string,
    at: number | null,
  ): CollectionInstanceRecord | null;
  /** D-403 — the owner moved the start date back (`config.relist`): the next start lists the window
   *  from `from` again, and a copy from before `until` (the date it was moved back from) is one fetched
   *  again, never news. Cleared with null once that listing is done. Written in place; `upsert` keeps
   *  it, as it keeps the start date. */
  updateRelist?(
    platform: CollectionPlatform,
    slug: string,
    relist: CollectionRelist | null,
  ): CollectionInstanceRecord | null;
  /** D-413 slice 2 — the owner paused a mailbox's first read (`config.first_read_paused`), or resumed it (cleared).
   *  Written in place; `upsert` keeps it, as it keeps the start date. */
  updateFirstReadPaused?(
    platform: CollectionPlatform,
    slug: string,
    paused: boolean,
  ): CollectionInstanceRecord | null;
  /** D-413 ruling 5 — when a mailbox's first read began (`config.first_read_started_at`, ms), so mail received after
   *  it is news while the read runs; `null` clears it once the read is done. Written in place; `upsert` keeps it. */
  updateFirstReadStartedAt?(
    platform: CollectionPlatform,
    slug: string,
    at: number | null,
  ): CollectionInstanceRecord | null;
  /** D-413 slice 3 — where a mailbox's history starts (`config.history_from`: a date, or `'all'`), when its owner moves
   *  it further back. Written in place; `upsert` keeps it, as it keeps the start date. */
  updateHistoryFrom?(
    platform: CollectionPlatform,
    slug: string,
    from: number | 'all',
  ): CollectionInstanceRecord | null;
  /** 2026-12-24 — a mailbox over IMAP or at Outlook reads its Sent folder too from its next start (`config.sent_mail`), added
   *  at `since` (epoch ms, `config.sent_mail_since`). Written in place; `upsert` keeps both, as it keeps where its history
   *  starts. */
  updateSentMail?(platform: CollectionPlatform, slug: string, since: number): CollectionInstanceRecord | null;
  /** D-124 Phase 2.1 — flip `backfill_complete` to true. Idempotent —
   *  adapters call this once at their cursor-stable-persist site, and a
   *  second call after restart (where the cursor is already stable) is
   *  a no-op write. Returns the updated row or `null` when the
   *  `(platform, slug)` pair is unknown. */
  markBackfillComplete(
    platform: CollectionPlatform,
    slug: string,
  ): CollectionInstanceRecord | null;
}

export interface CreateInstanceStoreOptions {
  db: Database.Database;
  /** Test hook. Production leaves at `Date.now`. */
  now?: () => number;
}

const parseRow = (row: {
  platform: string;
  slug: string;
  adapter_type: string;
  config_json: string;
  caps_json: string;
  auth_state: string;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number;
  backfill_complete: number;
}): CollectionInstanceRecord => {
  const auth_state = isAuthState(row.auth_state) ? row.auth_state : 'healthy';
  return {
    platform: row.platform as CollectionPlatform,
    slug: row.slug,
    adapter_type: row.adapter_type,
    config: JSON.parse(row.config_json) as Record<string, unknown>,
    caps: JSON.parse(row.caps_json) as CollectionCaps,
    auth_state,
    last_synced_at: row.last_synced_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    backfill_complete: row.backfill_complete === 1,
  };
};

/** D-403 — a mailbox's or a calendar's listing of the window again, after the owner moved its start
 *  date back from `until` to `from` (epoch ms). */
export interface CollectionRelist { from: number; until: number }

export const isCollectionRelist = (value: unknown): value is CollectionRelist => {
  const relist = value as Partial<CollectionRelist> | null;
  return typeof relist === 'object' && relist !== null && Number.isSafeInteger(relist.from) && Number.isSafeInteger(relist.until)
    && relist.from! > 0 && relist.from! < relist.until!;
};

/** ⛔ D-403 — the config keys only their own narrow writers change on a row that exists: the sync start
 *  date (`updateSyncFrom`) and the re-list (`updateRelist`); and D-413's first read, its pause
 *  (`updateFirstReadPaused`) and when it began (`updateFirstReadStartedAt`); where its history starts (`history_from`,
 *  set at enrolment, moved only further back by its own setter); and whether a mailbox's Sent folder comes in too, and
 *  since when (`sent_mail`, `sent_mail_since`, `updateSentMail`). A whole-row copy is made from a read taken
 *  before an await (calendar Re-sync probes between its read and its write; `collection.calendar.update`
 *  takes any config key), so writing its config as it was read would undo a purge's start date made
 *  meanwhile, and the purged copies would come back with the next listing. */
export const OWNER_HELD_CONFIG_KEYS = ['sync_from', 'relist', 'first_read_paused', 'first_read_started_at', 'history_from', 'sent_mail',
  'sent_mail_since'] as const;

/** The config an upsert writes: the one given, with each owner-held key as the stored row has it (or
 *  without it, for a row that has none). A row's creation sets them as given (D-413 slice 3: a mailbox is enrolled
 *  with where its history starts); only a row that exists keeps them from what an upsert is given. */
const withOwnerHeldConfig = (config: Record<string, unknown>, storedJson: string | undefined): Record<string, unknown> => {
  if (storedJson === undefined) return { ...config };
  let stored: Record<string, unknown> = {};
  try { stored = storedJson ? JSON.parse(storedJson) as Record<string, unknown> : {}; } catch { stored = {}; }
  const next: Record<string, unknown> = { ...config };
  for (const key of OWNER_HELD_CONFIG_KEYS) {
    delete next[key];
    if (stored[key] !== undefined) next[key] = stored[key];
  }
  return next;
};

export const createInstanceStore = (
  opts: CreateInstanceStoreOptions,
): CollectionInstanceStore => {
  const { db, now = () => Date.now() } = opts;
  db.exec(SCHEMA);
  // D-124 Phase 2.1 — idempotent ALTER for DBs that pre-date the
  // backfill_complete column. CREATE TABLE IF NOT EXISTS skips the
  // column on existing tables; this ensures every boot lands a row
  // with the column present. Default 0 (false) preserves the
  // safest-flush semantics for old rows: trigger fan-out stays
  // suppressed until the adapter completes its first drain after
  // upgrade.
  if (!hasColumn(db, 'backfill_complete')) {
    db.exec(
      `ALTER TABLE ${TABLE} ADD COLUMN backfill_complete INTEGER NOT NULL DEFAULT 0`,
    );
  }

  // upsert preserves backfill_complete on UPDATE — only an explicit
  // markBackfillComplete writes the column. INSERT path takes the
  // column's DEFAULT 0 (FALSE).
  const upsertStmt = db.prepare(`
    INSERT INTO ${TABLE} (
      platform, slug, adapter_type,
      config_json, caps_json,
      auth_state, last_synced_at,
      created_at, updated_at
    )
    VALUES (
      @platform, @slug, @adapter_type,
      @config_json, @caps_json,
      @auth_state, @last_synced_at,
      @created_at, @updated_at
    )
    ON CONFLICT (platform, slug) DO UPDATE SET
      adapter_type   = excluded.adapter_type,
      config_json    = excluded.config_json,
      caps_json      = excluded.caps_json,
      auth_state     = excluded.auth_state,
      last_synced_at = excluded.last_synced_at,
      updated_at     = excluded.updated_at
  `);

  const getStmt = db.prepare(`
    SELECT platform, slug, adapter_type, config_json, caps_json,
           auth_state, last_synced_at, created_at, updated_at,
           backfill_complete
      FROM ${TABLE}
     WHERE platform = ? AND slug = ?
  `);

  const listAllStmt = db.prepare(`
    SELECT platform, slug, adapter_type, config_json, caps_json,
           auth_state, last_synced_at, created_at, updated_at,
           backfill_complete
      FROM ${TABLE}
     ORDER BY created_at ASC
  `);
  const listByPlatformStmt = db.prepare(`
    SELECT platform, slug, adapter_type, config_json, caps_json,
           auth_state, last_synced_at, created_at, updated_at,
           backfill_complete
      FROM ${TABLE}
     WHERE platform = ?
     ORDER BY created_at ASC
  `);

  const deleteStmt = db.prepare(
    `DELETE FROM ${TABLE} WHERE platform = ? AND slug = ?`,
  );

  const updateAuthStmt = db.prepare(`
    UPDATE ${TABLE}
       SET auth_state     = @auth_state,
           last_synced_at = COALESCE(@last_synced_at, last_synced_at),
           updated_at     = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);

  const updateCapsStmt = db.prepare(`
    UPDATE ${TABLE}
       SET caps_json  = @caps_json,
           updated_at = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateRelistStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = CASE WHEN @relist IS NULL THEN json_remove(config_json, '$.relist')
                              ELSE json_set(config_json, '$.relist', json(@relist)) END,
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateFirstReadPausedStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = CASE WHEN @paused = 0 THEN json_remove(config_json, '$.first_read_paused')
                              ELSE json_set(config_json, '$.first_read_paused', json('true')) END,
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateFirstReadStartedAtStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = CASE WHEN @at IS NULL THEN json_remove(config_json, '$.first_read_started_at')
                              ELSE json_set(config_json, '$.first_read_started_at', @at) END,
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateHistoryFromStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = json_set(config_json, '$.history_from', json(@from)),
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateSentMailStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = json_set(config_json, '$.sent_mail', json('true'), '$.sent_mail_since', @since),
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);
  const updateSyncFromStmt = db.prepare(`
    UPDATE ${TABLE}
       SET config_json = CASE WHEN @at IS NULL THEN json_remove(config_json, '$.sync_from')
                              ELSE json_set(config_json, '$.sync_from', @at) END,
           updated_at  = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);

  const markBackfillStmt = db.prepare(`
    UPDATE ${TABLE}
       SET backfill_complete = 1,
           updated_at        = @updated_at
     WHERE platform = @platform AND slug = @slug
  `);

  initializePreapprovalLifecycle(db);
  const synchronize = (platform: CollectionPlatform, slug: string, row: CollectionInstanceRecord | null) =>
    synchronizePreapprovalIdentity(db, 'collection_instance', `${platform}:${slug}`,
      row ? collectionInstancePreapprovalMaterial(row) : null);
  // Backfill legacy rows before any preview savepoint can roll this identity back.
  db.transaction(() => {
    for (const raw of listAllStmt.all() as Parameters<typeof parseRow>[0][]) {
      const row = parseRow(raw); synchronize(row.platform, row.slug, row);
    }
  }).immediate();
  return {
    getIncarnation(platform, slug) {
      const row = db.prepare("SELECT incarnation FROM preapproval_resource_identity WHERE kind='collection_instance' AND key=? AND present=1")
        .get(`${platform}:${slug}`) as { incarnation: string } | undefined;
      return row?.incarnation ?? null;
    },
    authenticationLocks: collectionAuthenticationLocks(db),
    upsert(record) {
      return db.transaction(() => {
        const ts = now();
        const existing = getStmt.get(record.platform, record.slug) as
          | { created_at: number; config_json: string }
          | undefined;
        const created_at = existing ? existing.created_at : ts;
        upsertStmt.run({
          platform: record.platform,
          slug: record.slug,
          adapter_type: record.adapter_type,
          config_json: JSON.stringify(withOwnerHeldConfig(record.config ?? {}, existing?.config_json)),
          caps_json: JSON.stringify(record.caps),
          auth_state: record.auth_state,
          last_synced_at: record.last_synced_at,
          created_at,
          updated_at: ts,
        });
        // Re-read so the returned record reflects the persisted
        // backfill_complete (preserved on update, DEFAULT 0 on insert) —
        // the caller's input deliberately omits the column.
        const stored = this.get(record.platform, record.slug);
        if (!stored) {
          // Should be unreachable — we just wrote the row.
          throw new Error(
            `instance-store.upsert: row vanished after write: ${record.platform}/${record.slug}`,
          );
        }
        synchronize(record.platform, record.slug, stored);
        return stored;
      }).immediate();
    },
    get(platform, slug) {
      const row = getStmt.get(platform, slug) as Parameters<typeof parseRow>[0] | undefined;
      return row ? parseRow(row) : null;
    },
    list(platform) {
      const rows = (platform
        ? listByPlatformStmt.all(platform)
        : listAllStmt.all()) as Parameters<typeof parseRow>[0][];
      return rows.map(parseRow);
    },
    delete(platform, slug) {
      return db.transaction(() => {
        synchronize(platform, slug, null);
        const res = deleteStmt.run(platform, slug);
        if (res.changes > 0 && platform === 'mail' && db.prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mail_inbox_snoozes'",
        ).get()) {
          db.prepare('DELETE FROM mail_inbox_snoozes WHERE slug = ?').run(slug);
        }
        return res.changes > 0;
      }).immediate();
    },
    updateAuthState(platform, slug, patch) {
      return db.transaction(() => {
        const ts = now();
        const res = updateAuthStmt.run({
          platform,
          slug,
          auth_state: patch.auth_state,
          last_synced_at: patch.last_synced_at ?? null,
          updated_at: ts,
        });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateCaps(platform, slug, caps) {
      return db.transaction(() => {
        const ts = now();
        const res = updateCapsStmt.run({
          platform,
          slug,
          caps_json: JSON.stringify(caps),
          updated_at: ts,
        });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateSyncFrom(platform, slug, at) {
      if (at !== null && (!Number.isSafeInteger(at) || at <= 0)) throw new RangeError('updateSyncFrom: at must be an epoch ms or null');
      return db.transaction(() => {
        const res = updateSyncFromStmt.run({ platform, slug, at, updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateRelist(platform, slug, relist) {
      if (relist !== null && !isCollectionRelist(relist)) throw new RangeError('updateRelist: from and until must be epoch ms, from before until');
      return db.transaction(() => {
        const res = updateRelistStmt.run({ platform, slug, relist: relist === null ? null : JSON.stringify(relist), updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateFirstReadPaused(platform, slug, paused) {
      return db.transaction(() => {
        const res = updateFirstReadPausedStmt.run({ platform, slug, paused: paused ? 1 : 0, updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateFirstReadStartedAt(platform, slug, at) {
      return db.transaction(() => {
        const res = updateFirstReadStartedAtStmt.run({ platform, slug, at, updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateHistoryFrom(platform, slug, from) {
      if (from !== 'all' && (!Number.isSafeInteger(from) || from <= 0)) throw new RangeError('updateHistoryFrom: from must be an epoch ms or "all"');
      return db.transaction(() => {
        const res = updateHistoryFromStmt.run({ platform, slug, from: JSON.stringify(from), updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    updateSentMail(platform, slug, since) {
      return db.transaction(() => {
        const res = updateSentMailStmt.run({ platform, slug, since, updated_at: now() });
        if (res.changes === 0) return null;
        const stored = this.get(platform, slug); synchronize(platform, slug, stored); return stored;
      }).immediate();
    },
    markBackfillComplete(platform, slug) {
      const ts = now();
      const res = markBackfillStmt.run({ platform, slug, updated_at: ts });
      if (res.changes === 0) return null;
      return this.get(platform, slug);
    },
  };
};
