import type Database from 'better-sqlite3';
import { RpcError, type RecordsDuplicateReceipt, type RecordsDuplicateScope, type RecordsDuplicateUndoRequest } from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import { LOCAL_UPDATE_UNDO_RETENTION_MS } from '../storage/local-update-undo-store.js';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';

const TABLE = 'core_records_duplicate_receipts';
const PAGE_SIZE = 12;
const unavailable = () => new RpcError('not_found', 'This merge receipt has expired or is unavailable.', 404);
const changed = () => new RpcError('records_conflict', 'The merge receipt changed. Reopen duplicate review.', 409);
interface Row {
  receipt_id: string;
  publisher: string;
  pack_slug: string;
  entity: string;
  kept_id: string;
  removed_id: string;
  input_hash: string;
  merged_at: number;
  expires_at: number;
  undone_at: number | null;
  sealed: string | null;
}

const scopeParams = ({ owner, entity }: RecordsDuplicateScope) => [owner.publisher, owner.pack_slug, entity] as const;
const binding = (row: Row) => [row.publisher, row.pack_slug, row.entity, row.receipt_id,
  row.kept_id, row.removed_id, row.input_hash, row.merged_at, row.expires_at] as const;
const view = ({ receipt_id, kept_id, removed_id, merged_at, expires_at, undone_at }: Row): RecordsDuplicateReceipt =>
  ({ receipt_id, kept_id, removed_id, merged_at, expires_at, ...(undone_at === null ? {} : { undone_at }) });

export const createRecordsDuplicateReceipts = <Snapshot>(db: Database.Database, codec: PreapprovalCodec, now: () => number) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      receipt_id TEXT NOT NULL, publisher TEXT NOT NULL, pack_slug TEXT NOT NULL, entity TEXT NOT NULL,
      kept_id TEXT NOT NULL, removed_id TEXT NOT NULL, input_hash TEXT NOT NULL, merged_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, undone_at INTEGER, sealed TEXT,
      PRIMARY KEY (publisher, pack_slug, receipt_id),
      CHECK ((undone_at IS NULL) = (sealed IS NOT NULL)),
      FOREIGN KEY (publisher, pack_slug) REFERENCES core_record_namespaces(publisher, pack_slug) ON DELETE CASCADE
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS core_records_duplicate_receipts_expiry ON ${TABLE}(expires_at);
    CREATE INDEX IF NOT EXISTS core_records_duplicate_receipts_scope
      ON ${TABLE}(publisher, pack_slug, entity, merged_at DESC, receipt_id DESC);
  `);
  const select = db.prepare<[string, string, string], Row>(`
    SELECT * FROM ${TABLE} WHERE publisher=? AND pack_slug=? AND receipt_id=?
  `);
  const list = db.prepare<[string, string, string, number, number, number], Row>(`
    SELECT receipt_id,publisher,pack_slug,entity,kept_id,removed_id,input_hash,merged_at,expires_at,undone_at,NULL AS sealed
    FROM ${TABLE} WHERE publisher=? AND pack_slug=? AND entity=? AND expires_at>?
    ORDER BY merged_at DESC, receipt_id DESC LIMIT ? OFFSET ?
  `);
  const insert = db.prepare(`
    INSERT INTO ${TABLE} (receipt_id,publisher,pack_slug,entity,kept_id,removed_id,input_hash,merged_at,expires_at,undone_at,sealed)
    VALUES (@receipt_id,@publisher,@pack_slug,@entity,@kept_id,@removed_id,@input_hash,@merged_at,@expires_at,@undone_at,@sealed)
  `);
  const consume = db.prepare(`
    UPDATE ${TABLE} SET sealed=NULL,undone_at=? WHERE publisher=? AND pack_slug=? AND receipt_id=? AND undone_at IS NULL
  `);
  const expiry = db.prepare(`DELETE FROM ${TABLE} WHERE expires_at<=?`);
  const read = (scope: RecordsDuplicateScope, id: string) => {
    const row = select.get(scope.owner.publisher, scope.owner.pack_slug, id);
    if (row && row.entity === scope.entity && row.expires_at > now()) return row;
  };
  return {
    assertUnlocked: codec.assertUnlocked,
    list(scope: RecordsDuplicateScope, offset: number) {
      const page = list.all(...scopeParams(scope), now(), PAGE_SIZE + 1, offset);
      return { history: page.slice(0, PAGE_SIZE).map(view), ...(page.length > PAGE_SIZE ? { next_history_offset: offset + PAGE_SIZE } : {}) };
    },
    replay(scope: RecordsDuplicateScope, id: string, hash: string) {
      const prior = select.get(scope.owner.publisher, scope.owner.pack_slug, id);
      if (!prior) return;
      if (prior.entity !== scope.entity || prior.input_hash !== hash) throw changed();
      if (prior.expires_at <= now()) throw unavailable();
      return view(prior);
    },
    save(scope: RecordsDuplicateScope, input: { receipt_id: string; kept_id: string; removed_id: string; input_hash: string }, snapshot: Snapshot) {
      const merged_at = now();
      const row: Row = { ...input, ...scope.owner, entity: scope.entity, merged_at,
        expires_at: merged_at + LOCAL_UPDATE_UNDO_RETENTION_MS, undone_at: null, sealed: null };
      row.sealed = codec.sealSync({ binding: binding(row), snapshot });
      insert.run(row);
      return view(row);
    },
    async undo(input: RecordsDuplicateUndoRequest, reverse: (snapshot: Snapshot) => void) {
      codec.assertUnlocked();
      const row = read(input, input.receipt_id);
      if (!row) throw unavailable();
      if (row.undone_at !== null) return view(row);
      if (!row.sealed) throw changed();
      const decoded = await codec.open(row.sealed) as { binding: unknown; snapshot: Snapshot } | null;
      if (!decoded?.snapshot || JSON.stringify(decoded.binding) !== JSON.stringify(binding(row))) throw changed();
      return commitLocalTransaction(db, () => {
        codec.assertUnlocked();
        const current = read(input, input.receipt_id);
        if (!current) throw unavailable();
        if (current.undone_at !== null) return view(current);
        if (current.sealed !== row.sealed || JSON.stringify(binding(current)) !== JSON.stringify(binding(row))) throw changed();
        reverse(decoded.snapshot);
        const undone_at = now();
        if (consume.run(undone_at, row.publisher, row.pack_slug, row.receipt_id).changes !== 1) throw changed();
        return view({ ...current, undone_at });
      });
    },
    prune: () => { expiry.run(now()); },
  };
};
