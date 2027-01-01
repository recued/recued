import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, type RecordsExecutionBinding, type RecordsImportUndoPreviewValue, type RecordsImportUndoResult,
  type RecordsImportUndoReview, type RecordsImportUndoRow, type RecordsImportUndoSummary, type RecordsImportUndoTarget,
  type RecordsPackRef,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import { resourceReviewHash } from '../resource-review.js';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';
import { LOCAL_UPDATE_UNDO_RETENTION_MS } from '../storage/local-update-undo-store.js';

const MAX_ROWS = 1_000;
const MAX_CIPHERTEXT_BYTES = 8 * 1024 * 1024;
const PAGE_SIZE = 10;
const SUMMARY_TEXT_LIMIT = 400;

export interface ImportUndoStamp {
  incarnation: string;
  version: number;
  revision: number;
}

export interface ImportUndoScope {
  binding: RecordsExecutionBinding;
  activation_generation: number;
}

export interface ImportUndoChange {
  id: string;
  after: ImportUndoStamp;
  /** Null marks a row that this import created. Keys in a preimage are
   * friendly field paths from the mapping, including prior null values. */
  before: Record<string, unknown> | null;
  intervening_edit: boolean;
}

export type ImportUndoPlanRow = { label?: string } & (
  | Extract<RecordsImportUndoRow, { action: 'keep' }>
  | { id: string; action: 'remove'; after: ImportUndoStamp }
  | { id: string; action: 'restore'; after: ImportUndoStamp; set: Record<string, unknown>;
      unset: string[]; fields: Array<{ field: string; previous: unknown; current: unknown }> }
);

type ReceiptRow = {
  receipt_id: string; publisher: string; pack_slug: string; entity: string;
  scope: string; started_at: number; retained_until: number; journal_version: number;
  changed_rows: number; payload_bytes: number; state: 'ready' | 'too_large' | 'applied';
  decision_revision: string | null; result: string | null;
};
type JournalRow = {
  pk: string; incarnation: string; version: number; revision: number;
  sealed_before: string; intervening_edit: number;
};

export const sameImportUndoStamp = (a: ImportUndoStamp, b: ImportUndoStamp) =>
  a.incarnation === b.incarnation && a.version === b.version && a.revision === b.revision;

const previewText = (value: unknown): RecordsImportUndoPreviewValue => {
  const text = value === null ? 'Empty' : typeof value === 'string' ? value : JSON.stringify(value) ?? 'Empty';
  return text.length <= SUMMARY_TEXT_LIMIT ? { text } : { text: text.slice(0, SUMMARY_TEXT_LIMIT) + '…', truncated: true };
};
const asPreview = (row: ImportUndoPlanRow): RecordsImportUndoRow => {
  if (row.action === 'keep') return row;
  const label = row.label !== undefined ? { label: row.label } : {};
  if (row.action === 'remove') return { ...label, id: row.id, action: row.action };
  return { ...label, id: row.id, action: row.action,
    fields: row.fields.map(field => ({ field: field.field, previous: previewText(field.previous), current: previewText(field.current) })) };
};

export const createRecordsImportUndo = (db: Database.Database, opts: {
  codec: PreapprovalCodec;
  now(): number;
  active(scope: ImportUndoScope): boolean;
  plan(scope: ImportUndoScope, entries: readonly ImportUndoChange[]): ImportUndoPlanRow[];
  reverse(scope: ImportUndoScope, row: Exclude<ImportUndoPlanRow, { action: 'keep' }>): void;
}) => {
  const { codec, now } = opts;
  db.exec(`
    CREATE TABLE IF NOT EXISTS core_records_import_undo (
      receipt_id TEXT PRIMARY KEY, publisher TEXT NOT NULL, pack_slug TEXT NOT NULL, entity TEXT NOT NULL,
      run_id TEXT, scope TEXT NOT NULL, started_at INTEGER NOT NULL, retained_until INTEGER NOT NULL,
      journal_version INTEGER NOT NULL DEFAULT 0, changed_rows INTEGER NOT NULL DEFAULT 0,
      payload_bytes INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'ready', decision_revision TEXT, result TEXT,
      FOREIGN KEY (publisher,pack_slug) REFERENCES core_record_namespaces(publisher,pack_slug) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS core_records_import_undo_latest ON core_records_import_undo(publisher,pack_slug,started_at DESC);
    CREATE INDEX IF NOT EXISTS core_records_import_undo_run ON core_records_import_undo(publisher,pack_slug,run_id,started_at DESC);
    CREATE INDEX IF NOT EXISTS core_records_import_undo_expiry ON core_records_import_undo(retained_until);
    CREATE TABLE IF NOT EXISTS core_records_import_undo_entry (
      receipt_id TEXT NOT NULL REFERENCES core_records_import_undo(receipt_id) ON DELETE CASCADE,
      pk TEXT NOT NULL, incarnation TEXT NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL,
      sealed_before TEXT NOT NULL, intervening_edit INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(receipt_id,pk)
    );
  `);
  const get = db.prepare('SELECT * FROM core_records_import_undo WHERE receipt_id=? AND publisher=? AND pack_slug=?');
  const latest = db.prepare(`SELECT * FROM core_records_import_undo WHERE publisher=? AND pack_slug=? AND retained_until>?
    ORDER BY started_at DESC,rowid DESC LIMIT 1`);
  const byRun = db.prepare(`SELECT * FROM core_records_import_undo WHERE publisher=? AND pack_slug=? AND run_id=? AND retained_until>?
    ORDER BY started_at DESC,rowid DESC LIMIT 1`);
  const expiry = db.prepare('DELETE FROM core_records_import_undo WHERE retained_until<=?');
  const forget = db.prepare('DELETE FROM core_records_import_undo WHERE publisher=? AND pack_slug=?');
  const add = db.prepare(`INSERT OR IGNORE INTO core_records_import_undo
    (receipt_id,publisher,pack_slug,entity,run_id,scope,started_at,retained_until) VALUES (?,?,?,?,?,?,?,?)`);
  const entry = db.prepare('SELECT * FROM core_records_import_undo_entry WHERE receipt_id=? AND pk=?');
  const entries = db.prepare('SELECT * FROM core_records_import_undo_entry WHERE receipt_id=? ORDER BY rowid');
  const addEntry = db.prepare(`INSERT INTO core_records_import_undo_entry
    (receipt_id,pk,incarnation,version,revision,sealed_before) VALUES (?,?,?,?,?,?)`);
  const trackEntry = db.prepare(`UPDATE core_records_import_undo_entry
    SET incarnation=?,version=?,revision=?,intervening_edit=? WHERE receipt_id=? AND pk=?`);
  const bump = db.prepare(`UPDATE core_records_import_undo
    SET journal_version=journal_version+1,changed_rows=changed_rows+?,payload_bytes=payload_bytes+? WHERE receipt_id=?`);
  const clear = db.prepare('DELETE FROM core_records_import_undo_entry WHERE receipt_id=?');
  const tooLarge = db.prepare(`UPDATE core_records_import_undo SET state='too_large',journal_version=journal_version+1,
    changed_rows=0,payload_bytes=0 WHERE receipt_id=?`);
  const settle = db.prepare(`UPDATE core_records_import_undo SET state='applied',decision_revision=?,result=?,payload_bytes=0
    WHERE receipt_id=?`);

  /** Imports under way. What such a one still writes would stay behind if it was undone now. */
  const running = new Set<string>();

  const scopeOf = (row: ReceiptRow): ImportUndoScope => JSON.parse(row.scope) as ImportUndoScope;
  const project = (row: ReceiptRow): RecordsImportUndoSummary => ({
    receipt_id: row.receipt_id, entity: row.entity, started_at: row.started_at,
    retained_until: row.retained_until, changed_rows: row.changed_rows,
    status: row.state === 'ready' && !opts.active(scopeOf(row)) ? 'namespace_changed' : row.state,
    ...(row.result === null ? {} : { result: JSON.parse(row.result) as RecordsImportUndoResult }),
  });
  const unavailable = () => new RpcError('not_found', 'This import’s undo details are no longer available.', 404);
  const stale = () => new RpcError('resource_changed', 'The import or its records changed. Review undo again.', 409);
  const requireReceipt = (target: RecordsImportUndoTarget): ReceiptRow => {
    const row = get.get(target.receipt_id, target.owner.publisher, target.owner.pack_slug) as ReceiptRow | undefined;
    if (!row || row.retained_until <= now()) throw unavailable();
    return row;
  };

  const load = async (target: RecordsImportUndoTarget) => {
    codec.assertUnlocked();
    const row = requireReceipt(target);
    const summary = project(row);
    if (summary.status !== 'ready') return { row, changes: [] };
    const journal = entries.all(row.receipt_id) as JournalRow[];
    if (journal.length !== row.changed_rows || journal.length > MAX_ROWS || row.payload_bytes > MAX_CIPHERTEXT_BYTES)
      throw unavailable();
    const changes = await Promise.all(journal.map(async saved => {
      const preimage = await codec.open(saved.sealed_before) as { receipt_id: string; pk: string; before: ImportUndoChange['before'] };
      if (preimage.receipt_id !== row.receipt_id || preimage.pk !== saved.pk) throw unavailable();
      return { id: saved.pk, after: { incarnation: saved.incarnation, version: saved.version, revision: saved.revision },
        before: preimage.before, intervening_edit: saved.intervening_edit === 1 } satisfies ImportUndoChange;
    }));
    codec.assertUnlocked();
    return { row, changes };
  };

  const reviewed = (row: ReceiptRow, plan: ImportUndoPlanRow[]) => {
    const counts = { restored: 0, removed: 0, kept: 0 };
    for (const item of plan) counts[item.action === 'restore' ? 'restored' : item.action === 'remove' ? 'removed' : 'kept']++;
    const revision = resourceReviewHash([row.receipt_id, row.journal_version, plan.map(item =>
      item.action === 'keep' ? [item.id, item.action, item.reason] : [item.id, item.action, item.after])]);
    return { counts, revision };
  };

  return {
    /** Capture is optional on a sealed host. Both the preimage and its latest
     * row identity commit with their actual import write. `end` when the import is over. */
    begin(scope: ImportUndoScope, runId: string | undefined, started: number) {
      try { codec.assertUnlocked(); }
      catch (error) { if (error instanceof RpcError && error.code === 'server_locked') return; throw error; }
      expiry.run(now());
      const receiptId = randomUUID();
      const { owner, entity } = scope.binding;
      const bound = JSON.stringify(scope);
      running.add(receiptId);
      const note = (id: string, before: ImportUndoChange['before'], from: ImportUndoStamp | null, after: ImportUndoStamp): void => {
        if (!db.inTransaction) throw new Error('The import and its undo journal must commit together.');
        add.run(receiptId, owner.publisher, owner.pack_slug, entity, runId ?? null, bound, started, started + LOCAL_UPDATE_UNDO_RETENTION_MS);
        const saved = get.get(receiptId, owner.publisher, owner.pack_slug) as ReceiptRow;
        if (saved.state !== 'ready') return;
        const prior = entry.get(receiptId, id) as JournalRow | undefined;
        if (prior) {
          const interveningEdit = prior.intervening_edit || !from || !sameImportUndoStamp(prior, from);
          trackEntry.run(after.incarnation, after.version, after.revision, interveningEdit ? 1 : 0, receiptId, id);
          bump.run(0, 0, receiptId);
          return;
        }
        const sealed = codec.sealSync({ receipt_id: receiptId, pk: id, before });
        const size = Buffer.byteLength(sealed);
        if (saved.changed_rows >= MAX_ROWS || saved.payload_bytes + size > MAX_CIPHERTEXT_BYTES) {
          clear.run(receiptId);
          tooLarge.run(receiptId);
          return;
        }
        addEntry.run(receiptId, id, after.incarnation, after.version, after.revision, sealed);
        bump.run(1, size, receiptId);
      };
      return { note, end: (): void => { running.delete(receiptId); } };
    },
    latest(owner: RecordsPackRef, runId?: string): RecordsImportUndoSummary | null {
      expiry.run(now());
      const row = (runId === undefined ? latest.get(owner.publisher, owner.pack_slug, now())
        : byRun.get(owner.publisher, owner.pack_slug, runId, now())) as ReceiptRow | undefined;
      return row ? project(row) : null;
    },
    async review(target: RecordsImportUndoTarget, offset: number): Promise<RecordsImportUndoReview> {
      const saved = await load(target);
      return db.transaction(() => {
        const row = requireReceipt(target);
        const summary = project(row);
        if (summary.status !== 'ready') return { summary, rows: [], counts: summary.result ?? { restored: 0, removed: 0, kept: 0 }, next_offset: null };
        if (row.journal_version !== saved.row.journal_version) throw stale();
        const plan = opts.plan(scopeOf(row), saved.changes);
        const { counts, revision } = reviewed(row, plan);
        const end = offset + PAGE_SIZE;
        return { summary, revision, counts,
          rows: plan.slice(offset, end).map(asPreview), next_offset: end < plan.length ? end : null };
      })();
    },
    async apply(target: RecordsImportUndoTarget, revision: string): Promise<RecordsImportUndoSummary> {
      const saved = await load(target);
      return commitLocalTransaction(db, () => {
        const row = requireReceipt(target);
        if (row.state === 'applied' && row.decision_revision === revision) return project(row);
        const scope = scopeOf(row);
        if (running.has(row.receipt_id) || row.state !== 'ready' || !opts.active(scope) || row.journal_version !== saved.row.journal_version) throw stale();
        codec.assertUnlocked();
        const plan = opts.plan(scope, saved.changes);
        const checked = reviewed(row, plan);
        if (checked.revision !== revision || checked.counts.restored + checked.counts.removed === 0) throw stale();
        // Deletes release quota before restores. The reverse-reference check
        // remains the normal Records delete validator at write time.
        for (const action of ['remove', 'restore'] as const) {
          for (const item of plan) if (item.action === action) opts.reverse(scope, item);
        }
        settle.run(revision, JSON.stringify(checked.counts), row.receipt_id);
        clear.run(row.receipt_id);
        return project(requireReceipt(target));
      });
    },
    forget(owner: RecordsPackRef): void { forget.run(owner.publisher, owner.pack_slug); },
  };
};

export type RecordsImportUndo = ReturnType<typeof createRecordsImportUndo>;
