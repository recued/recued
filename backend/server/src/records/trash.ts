import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type RecordsPackRef, type RecordsTrashEntry, type RecordsTrashListRequest, type RecordsTrashMoveRequest,
  type RecordsTrashPage, type RecordsTrashRestored, type RecordsTrashTarget,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import { LOCAL_UPDATE_UNDO_RETENTION_MS } from '../storage/local-update-undo-store.js';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';

const PAGE_SIZE = 30;
export const RECORDS_TRASH_TABLE = 'core_records_trash';
const TABLE = RECORDS_TRASH_TABLE;

interface TrashRow {
  trash_id: string;
  publisher: string;
  pack_slug: string;
  entity: string;
  record_id: string;
  incarnation: string;
  version: number;
  revision: number;
  deleted_at: number;
  expires_at: number;
  sealed_row: string | null;
}

interface TrashSource {
  id: string;
  incarnation: string;
  revision: number;
}

const unavailable = () => new RpcError('not_found', 'This record is no longer in Recently deleted.', 404);

export function createRecordsTrash<Snapshot extends { label?: string }>(db: Database.Database, opts: {
  codec: PreapprovalCodec;
  now(): number;
  take(input: RecordsTrashMoveRequest): Snapshot;
  restore(target: RecordsTrashTarget, source: TrashSource, snapshot: Snapshot): void;
  checkRestored(target: RecordsTrashTarget, source: TrashSource): void;
}) {
  const { codec, now } = opts;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      trash_id TEXT PRIMARY KEY NOT NULL, publisher TEXT NOT NULL, pack_slug TEXT NOT NULL, entity TEXT NOT NULL,
      record_id TEXT NOT NULL, incarnation TEXT NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL,
      deleted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, sealed_row TEXT,
      UNIQUE (publisher, pack_slug, entity, incarnation, revision),
      FOREIGN KEY (publisher, pack_slug) REFERENCES core_record_namespaces(publisher, pack_slug) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS core_records_trash_scope ON ${TABLE}(publisher,pack_slug,entity,deleted_at DESC,trash_id DESC);
    CREATE INDEX IF NOT EXISTS core_records_trash_expiry ON ${TABLE}(expires_at);
  `);
  const scope = (target: { owner: RecordsPackRef; entity: string }) => [target.owner.publisher, target.owner.pack_slug, target.entity] as const;
  const byTarget = db.prepare<[string, string, string, string, number], TrashRow>(`
    SELECT * FROM ${TABLE} WHERE publisher=? AND pack_slug=? AND entity=? AND trash_id=? AND expires_at>?
  `);
  const priorMove = db.prepare<[string, string, string, string, number, number], TrashRow>(`
    SELECT * FROM ${TABLE} WHERE publisher=? AND pack_slug=? AND entity=? AND incarnation=? AND revision=? AND expires_at>?
  `);
  const byScope = 'publisher=? AND pack_slug=? AND entity=? AND expires_at>? AND sealed_row IS NOT NULL';
  const order = 'ORDER BY deleted_at DESC,trash_id DESC LIMIT ?';
  const firstPage = db.prepare<[string, string, string, number, number], TrashRow>(`SELECT * FROM ${TABLE} WHERE ${byScope} ${order}`);
  const olderPage = db.prepare<[string, string, string, number, number, string, number], TrashRow>(`
    SELECT * FROM ${TABLE} WHERE ${byScope} AND (deleted_at,trash_id)<(?,?) ${order}
  `);
  const insert = db.prepare(`
    INSERT INTO ${TABLE}
      (trash_id,publisher,pack_slug,entity,record_id,incarnation,version,revision,deleted_at,expires_at,sealed_row)
    VALUES (@trash_id,@publisher,@pack_slug,@entity,@record_id,@incarnation,@version,@revision,@deleted_at,@expires_at,@sealed_row)
  `);
  const consume = db.prepare(`UPDATE ${TABLE} SET sealed_row=NULL WHERE trash_id=?`);
  const remove = db.prepare(`
    DELETE FROM ${TABLE} WHERE publisher=? AND pack_slug=? AND entity=? AND trash_id=? AND expires_at>? AND sealed_row IS NOT NULL
  `);
  const expire = db.prepare(`DELETE FROM ${TABLE} WHERE expires_at<=?`);
  const forget = db.prepare(`DELETE FROM ${TABLE} WHERE publisher=? AND pack_slug=?`);
  const source = (row: TrashRow): TrashSource => ({ id: row.record_id, incarnation: row.incarnation, revision: row.revision });
  const entry = (row: TrashRow): RecordsTrashEntry =>
    ({ trash_id: row.trash_id, id: row.record_id, deleted_at: row.deleted_at, expires_at: row.expires_at });
  const binding = (row: TrashRow) => [row.trash_id, row.publisher, row.pack_slug, row.entity, row.record_id,
    row.incarnation, row.version, row.revision, row.deleted_at, row.expires_at] as const;
  const read = async (row: TrashRow): Promise<Snapshot> => {
    if (row.sealed_row === null) throw unavailable();
    const decoded = await codec.open(row.sealed_row) as { binding: unknown; snapshot: Snapshot } | null;
    if (!decoded?.snapshot || JSON.stringify(decoded.binding) !== JSON.stringify(binding(row))) {
      throw new RpcError('resource_changed', 'The deleted record could not be verified.', 409);
    }
    return decoded.snapshot;
  };

  return {
    move(input: RecordsTrashMoveRequest): RecordsTrashEntry {
      codec.assertUnlocked();
      return commitLocalTransaction(db, () => {
        const stamp = now();
        expire.run(stamp);
        const prior = priorMove.get(...scope(input), input.expected_incarnation, input.expected_revision, stamp);
        if (prior) {
          if (prior.record_id !== input.id || prior.version !== input.expected_version || prior.sealed_row === null) {
            throw new RpcError('resource_changed', 'The record changed. Refresh Records before moving it.', 409);
          }
          return entry(prior);
        }
        const row: TrashRow = {
          trash_id: randomUUID(), publisher: input.owner.publisher, pack_slug: input.owner.pack_slug, entity: input.entity,
          record_id: input.id, incarnation: input.expected_incarnation, version: input.expected_version,
          revision: input.expected_revision, deleted_at: stamp, expires_at: stamp + LOCAL_UPDATE_UNDO_RETENTION_MS,
          sealed_row: null,
        };
        // Capture the preimage and remove the live row in the same commit.
        const snapshot = opts.take(input);
        row.sealed_row = codec.sealSync({ binding: binding(row), snapshot });
        insert.run(row);
        return entry(row);
      });
    },
    async list(request: RecordsTrashListRequest): Promise<RecordsTrashPage> {
      codec.assertUnlocked();
      const rows = request.before
        ? olderPage.all(...scope(request), now(), request.before.deleted_at, request.before.trash_id, PAGE_SIZE + 1)
        : firstPage.all(...scope(request), now(), PAGE_SIZE + 1);
      const entries = await Promise.all(rows.slice(0, PAGE_SIZE).map(async row => {
        const snapshot = await read(row);
        return { ...entry(row), ...(snapshot.label ? { label: snapshot.label } : {}) };
      }));
      const last = entries.at(-1);
      return { entries, ...(rows.length > PAGE_SIZE && last ? {
        next_cursor: { deleted_at: last.deleted_at, trash_id: last.trash_id },
      } : {}) };
    },
    async restore(target: RecordsTrashTarget): Promise<RecordsTrashRestored> {
      codec.assertUnlocked();
      const row = byTarget.get(...scope(target), target.trash_id, now());
      if (!row) throw unavailable();
      const snapshot = row.sealed_row === null ? null : await read(row);
      return commitLocalTransaction(db, () => {
        codec.assertUnlocked();
        const current = byTarget.get(...scope(target), target.trash_id, now());
        if (!current) throw unavailable();
        const saved = source(current);
        if (current.sealed_row === null) {
          opts.checkRestored(target, saved);
        } else {
          if (snapshot === null || current.sealed_row !== row.sealed_row) {
            throw new RpcError('resource_changed', 'The deleted record changed. Reopen Recently deleted.', 409);
          }
          opts.restore(target, saved, snapshot);
          consume.run(current.trash_id);
        }
        return { id: saved.id, incarnation: saved.incarnation };
      });
    },
    purge(target: RecordsTrashTarget): { removed: boolean } {
      codec.assertUnlocked();
      return { removed: remove.run(...scope(target), target.trash_id, now()).changes === 1 };
    },
    prune() { expire.run(now()); },
    forget(owner: RecordsPackRef) { forget.run(owner.publisher, owner.pack_slug); },
  };
}

export type RecordsTrash = Pick<ReturnType<typeof createRecordsTrash>, 'move' | 'list' | 'restore' | 'purge' | 'prune'>;
