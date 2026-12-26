import type Database from 'better-sqlite3';
import type { LocalChangeSetInspection, LocalChangeSetReview, RecordsExecutionBinding, ResourceReview } from '@recued/contracts';
import { RpcError, LOCAL_CHANGE_SET_LIMITS, matchesLocalChangeHistory, type LocalChangeSetList } from '@recued/contracts';
import type { PreapprovalOrigin } from '../preapproval-model.js';
import type { LocalUpdateCall } from '../local-update-operation.js';
import type { LocalUpdateInverse } from '../local-update-undo-context.js';
import type { LocalMutationReceipt, LocalMutationReceiptBinding } from './local-mutation-receipts.js';
import type { LocalUpdateUndoStore } from './local-update-undo-store.js';

export interface LocalChangeMember {
  id: string; label: string; call: LocalUpdateCall; review: ResourceReview;
  kind: LocalMutationReceipt['kind']; binding?: RecordsExecutionBinding;
  inverse?: LocalUpdateInverse; predecessor?: LocalMutationReceipt;
}
export interface LocalChangeMaterial {
  schema_version: 1; request_id: string; request_hash: string; owner: Extract<PreapprovalOrigin, { mode: 'owner' }>; origin: PreapprovalOrigin;
  epoch: string; retained_until: number; public: LocalChangeSetReview; members: LocalChangeMember[];
  source?: { proposal_id: string; revision: number; snapshot_hash: string };
  run_source_digest?: string;
}
export interface LocalChangeProof {
  member_id: string; binding: LocalMutationReceiptBinding;
  run_predecessor?: { run_id: string; receipt_id: string };
}
export interface LocalChangeRow {
  change_set_id: string; request_id: string; request_hash: string; owner_id: string; credential_id: string;
  source_proposal_id: string | null; undo_of: string | null; source_run_id: string | null;
  epoch: string; expires_at: number; retained_until: number;
  review_hash: string; encrypted: string; proof_json: string;
  status: 'pending' | 'dispatching' | 'completed' | 'denied' | 'failed' | 'unknown';
  decision: 'approve' | 'deny' | null; decision_credential_id: string | null; worker_id: string | null;
  created_at: number; decided_at: number | null;
}
type InspectionRow = Pick<LocalChangeRow, 'change_set_id' | 'source_proposal_id' | 'undo_of' | 'source_run_id' |
  'epoch' | 'expires_at' | 'review_hash' | 'proof_json' | 'status' | 'created_at' | 'decided_at'>;

export const createLocalChangeSetStore = (db: Database.Database, undo: LocalUpdateUndoStore, now: () => number) => {
  db.exec(`CREATE TABLE IF NOT EXISTS local_change_sets (
    change_set_id TEXT PRIMARY KEY, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
    owner_id TEXT NOT NULL, credential_id TEXT NOT NULL, source_proposal_id TEXT, undo_of TEXT, source_run_id TEXT,
    epoch TEXT NOT NULL, expires_at INTEGER NOT NULL, retained_until INTEGER NOT NULL, review_hash TEXT NOT NULL,
    encrypted TEXT NOT NULL, proof_json TEXT NOT NULL, status TEXT NOT NULL, decision TEXT,
    decision_credential_id TEXT, worker_id TEXT, created_at INTEGER NOT NULL, decided_at INTEGER,
    UNIQUE(owner_id,credential_id,request_id));
    CREATE INDEX IF NOT EXISTS local_change_set_history ON local_change_sets(owner_id, created_at DESC, change_set_id DESC);
    CREATE INDEX IF NOT EXISTS local_change_set_source ON local_change_sets(source_proposal_id);
    CREATE TABLE IF NOT EXISTS local_change_set_members (
      change_set_id TEXT NOT NULL,member_id TEXT NOT NULL,receipt_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY(change_set_id,member_id));
    CREATE TABLE IF NOT EXISTS local_change_set_undos (
      original_set_id TEXT PRIMARY KEY,undo_set_id TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS local_update_undo_links (
      predecessor_receipt_id TEXT PRIMARY KEY,undo_receipt_id TEXT NOT NULL UNIQUE,undo_id TEXT NOT NULL UNIQUE);`);
  const columns = db.prepare('PRAGMA table_info(local_change_sets)').all() as { name: string }[];
  if (!columns.some(column => column.name === 'source_run_id')) {
    db.exec('ALTER TABLE local_change_sets ADD COLUMN source_run_id TEXT');
  }
  db.exec(`CREATE INDEX IF NOT EXISTS local_change_sets_run ON local_change_sets(owner_id, source_run_id);
    CREATE UNIQUE INDEX IF NOT EXISTS local_change_sets_run_claim ON local_change_sets(owner_id, source_run_id)
      WHERE source_run_id IS NOT NULL AND status IN ('dispatching', 'completed', 'unknown');`);
  const row = (id: string): LocalChangeRow | undefined => db.prepare('SELECT * FROM local_change_sets WHERE change_set_id=?').get(id) as LocalChangeRow | undefined;
  const runUndo = (runId: string, ownerId: string, credentialId?: string): LocalChangeRow | undefined =>
    db.prepare(`SELECT * FROM local_change_sets WHERE owner_id=? AND source_run_id=? AND
      (status IN ('dispatching', 'completed', 'unknown') OR
        (status='pending' AND credential_id=? AND epoch=? AND expires_at>?))
      ORDER BY CASE WHEN status='pending' THEN 1 ELSE 0 END, created_at DESC, change_set_id DESC LIMIT 1`)
      .get(ownerId, runId, credentialId ?? null, undo.clock.snapshot().epoch, now()) as LocalChangeRow | undefined;
  const prune = (): void => {
    undo.prune();
    db.prepare("UPDATE local_change_sets SET encrypted='' WHERE encrypted<>'' AND (retained_until<=? OR epoch<>?)")
      .run(now(), undo.clock.snapshot().epoch);
  };
  const receipts = (value: InspectionRow): Array<{ member_id: string; receipt: LocalMutationReceipt }> | null => {
    try {
      const expected = JSON.parse(value.proof_json) as LocalChangeProof[];
      const links = db.prepare('SELECT member_id,receipt_id FROM local_change_set_members WHERE change_set_id=?')
        .all(value.change_set_id) as { member_id: string; receipt_id: string }[];
      if (!Array.isArray(expected) || !expected.length || expected.length > LOCAL_CHANGE_SET_LIMITS.members || links.length !== expected.length
        || new Set(expected.map(item => item.member_id)).size !== expected.length) return null;
      const reversing = Boolean(value.undo_of || value.source_run_id);
      const result = expected.map(item => {
        if (item.binding.owner_ref !== value.change_set_id || item.binding.identity_hash !== value.review_hash
          || item.binding.attempt_id !== value.change_set_id + ':' + item.member_id
          || item.binding.owner !== (reversing ? 'local_undo' : 'local_change_set')) throw new Error('Receipt binding changed');
        const receipt = undo.journal.find(item.binding);
        if (!receipt || !links.some(link => link.member_id === item.member_id && link.receipt_id === receipt.receipt_id)) throw new Error('Receipt proof is unavailable');
        if (value.source_run_id) {
          const original = item.run_predecessor;
          if (original?.run_id !== value.source_run_id || !db.prepare(`SELECT 1 FROM local_update_undo_links
            WHERE predecessor_receipt_id=? AND undo_receipt_id=? AND undo_id=?`)
            .get(original.receipt_id, receipt.receipt_id, value.change_set_id + ':' + item.member_id)) {
            throw new Error('Run undo proof is unavailable');
          }
        }
        return { member_id: item.member_id, receipt };
      });
      if (value.undo_of) {
        if (!db.prepare('SELECT 1 FROM local_change_set_undos WHERE original_set_id=? AND undo_set_id=?').get(value.undo_of,value.change_set_id)) return null;
        const parent = row(value.undo_of);
        if (!parent || parent.undo_of || parent.status !== 'completed') return null;
        const originals = receipts(parent);
        if (!originals || originals.length !== result.length) return null;
        for (const item of result) {
          const original = originals.find(member => member.member_id === item.member_id);
          if (!original || !db.prepare('SELECT 1 FROM local_update_undo_links WHERE predecessor_receipt_id=? AND undo_receipt_id=? AND undo_id=?')
            .get(original.receipt.receipt_id,item.receipt.receipt_id,value.change_set_id + ':' + item.member_id)) return null;
        }
      }
      return result;
    } catch { return null; }
  };
  const inspect = (value: InspectionRow): LocalChangeSetInspection => {
    const proof = value.status === 'completed' ? receipts(value) : null;
    const undoId = db.prepare('SELECT undo_set_id FROM local_change_set_undos WHERE original_set_id=?').pluck().get(value.change_set_id) as string | undefined;
    let available = value.status === 'completed' && proof !== null && !value.undo_of && !value.source_run_id && !undoId;
    if (available) {
      try {
        for (const item of proof!) {
          undo.assertAvailable(item.receipt);
          if (db.prepare('SELECT 1 FROM local_update_undo_links WHERE predecessor_receipt_id=?').get(item.receipt.receipt_id)) available = false;
        }
      } catch { available = false; }
    }
    return { change_set_id: value.change_set_id, source_proposal_id: value.source_proposal_id, undo_of: value.undo_of,
      ...(value.source_run_id ? { source_run_id: value.source_run_id } : {}),
      status: value.status === 'dispatching' || (value.status === 'completed' && !proof) ? 'unknown'
        : value.status === 'pending' && (value.expires_at <= now() || value.epoch !== undo.clock.snapshot().epoch) ? 'expired' : value.status,
      created_at: value.created_at, decided_at: value.decided_at,
      receipts: proof?.map(item => ({ member_id: item.member_id, local_receipt: { receipt_id: item.receipt.receipt_id,
        kind: item.receipt.kind, committed_at: item.receipt.committed_at } })) ?? [],
      undo_available: available, undo_change_set_id: undoId ?? null };
  };
  const list = (ownerId: string, { cursor, history }: LocalChangeSetList) => {
    const fields = 'change_set_id,source_proposal_id,undo_of,source_run_id,epoch,expires_at,review_hash,proof_json,status,created_at,decided_at';
    const limit = 50;
    if (!history) {
      const rows = db.prepare(`SELECT ${fields} FROM local_change_sets WHERE owner_id=? AND change_set_id>?
        ORDER BY change_set_id LIMIT ?`).all(ownerId, cursor, limit + 1) as InspectionRow[];
      return { items: rows.slice(0, limit).map(inspect), next_cursor: rows.length > limit ? rows[limit - 1]!.change_set_id : null };
    }
    // The anchor need not still match the filter after a decision. Never look it up across owners.
    const anchor = cursor ? db.prepare('SELECT created_at FROM local_change_sets WHERE owner_id=? AND change_set_id=?')
      .pluck().get(ownerId, cursor) : undefined;
    if (cursor && typeof anchor !== 'number') {
      throw new RpcError('bad_request', 'This history page is no longer available. Refresh to see the latest changes.', 400);
    }
    const candidates = history === 'needs_review' ? " AND status='pending'"
      : history === 'needs_checking' ? " AND status IN ('unknown','dispatching','completed')"
        : history === 'can_undo' ? " AND status='completed' AND undo_of IS NULL AND source_run_id IS NULL" : '';
    const query = db.prepare(`SELECT ${fields} FROM local_change_sets WHERE owner_id=?${candidates}
      ${cursor ? 'AND (created_at,change_set_id)<(?,?)' : ''}
      ORDER BY created_at DESC, change_set_id DESC`);
    const items: LocalChangeSetInspection[] = [];
    // Stream candidates. Expiry, missing proofs and undo retention can change the effective status.
    for (const value of query.iterate(...(cursor ? [ownerId, anchor, cursor] : [ownerId]))) {
      const item = inspect(value as InspectionRow);
      if (!matchesLocalChangeHistory(item, history)) continue;
      if (items.length === limit) return { items, next_cursor: items[limit - 1]!.change_set_id };
      items.push(item);
    }
    return { items, next_cursor: null };
  };
  return { row, runUndo, prune, receipts, inspect, list };
};
