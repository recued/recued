/** D-403, 2026-11-28 — the Records outbox's delivery receipts, kept 30 days after their event finished.
 *
 *  `core_record_outbox` had no cleanup, and its rows cannot simply be trimmed: each is also a record's
 *  change history (`records.changes.list` reads every one), and the invoice book checks against them (a
 *  record's count of events and its last one are part of what an approved refund or sign-off is checked
 *  against, and a deleted payment's events stop a retry bringing it back). The owner, told so, chose
 *  "Receipts only": every event row stays, and what goes is the per-recipe delivery receipt
 *  (`core_record_outbox_deliveries`) of an event that finished delivering more than 30 days ago.
 *
 *  ⛔ Only a receipt nothing reads again: the delivery loop reads receipts of pending events alone, and a
 *  dead-lettered event keeps its receipts so the owner can still see what failed. What reads a finished
 *  event's receipts is the delivery diagnostic (`getOutboxOverview`), which then shows the event without
 *  them. The pass deletes no event, so the store's own accounting (it counts pending events) is untouched.
 *
 *  Its own module rather than a store method: the store owns the tables' names (`RECORDS_TABLES`), and
 *  a batch delete over two of them needs nothing else from it. */
import type Database from 'better-sqlite3';
import { RECORDS_TABLES } from './store.js';

const DAY_MS = 86_400_000;
export const RECORDS_RECEIPT_RETENTION_DAYS = 30;

export interface RecordsReceiptPrune {
  deleted: number;
  /** A full batch: there may be more. */
  more: boolean;
}

export interface RecordsReceiptRetention {
  /** At most `limit` receipts of events that finished delivering before `now` less 30 days. */
  pruneBatch(now: number, limit: number): RecordsReceiptPrune;
}

export const createRecordsReceiptRetention = (db: Database.Database): RecordsReceiptRetention => {
  const outbox = RECORDS_TABLES.outbox;
  const receipts = RECORDS_TABLES.outbox_deliveries;
  let prune: Database.Statement | undefined;
  return {
    pruneBatch(now, limit) {
      // A server without the Records store has neither table.
      const present = db.prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN (?, ?)`)
        .get(outbox, receipts) as { n: number };
      if (present.n !== 2) return { deleted: 0, more: false };
      // Through the receipts' (status, event_id, binding_digest) index, each joined to its event by key.
      prune ??= db.prepare(`DELETE FROM ${receipts} WHERE (event_id, binding_digest) IN (
        SELECT d.event_id, d.binding_digest FROM ${receipts} d JOIN ${outbox} o ON o.event_id = d.event_id
         WHERE d.status = 'delivered' AND o.status = 'delivered' AND o.delivered_at < ?
         LIMIT ?)`);
      const deleted = prune.run(now - RECORDS_RECEIPT_RETENTION_DAYS * DAY_MS, limit).changes;
      return { deleted, more: deleted >= limit };
    },
  };
};
