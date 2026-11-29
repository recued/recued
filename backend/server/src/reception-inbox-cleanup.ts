/** D-173 D10 — the cleanup of turned-away Reception requests, built 2026-11-28.
 *
 *  The owner, asked whether a turned-away request should be cleared: *"for reception the need for it to be
 *  as evidence is more obvious in some cases? especially for corporate? maybe a off switch and export?"*,
 *  then *"Build all four, with cleanup off by default."* So nothing is cleared until the owner sets
 *  `reception.inbox.auto_cleanup_days` (0, the default, is off); a request the owner keeps ("Keep this
 *  request") is never cleared; and the Dismissed list exports to one file first.
 *
 *  When it is on, a turned-away request dismissed more than that many days ago goes from the inbox, and
 *  what the visitor sent goes with it, as D10 says, but only where that is safe:
 *  - a form post or a booking request (`reception_form_submission`), ⛔ only while nothing was made from it
 *    (`deleteUnresolved`: no task, note, event or response points back at it);
 *  - a drop's record (`reception_drop_blob_metadata`: the visitor's sealed email, name and note). The owner,
 *    2026-11-28: *"since we have an export option, cleanup also take a cleared drop's record is fine"*.
 *    ⛔ Its file in Data → Files never goes: once there it is the owner's file (*"if an inbox file is
 *    already becoming a data->file, then it should not be removed along with the purge"*). A drop whose
 *    link saved no file to Data → Files held its file only through this record, so the file goes with it,
 *    as a form post's answers do;
 *  - an approval, a quote or a vendor signal keeps its record, and only the inbox entry goes;
 *  - ⛔ only a record no other inbox item points at (kept, or not yet old), and no open request still
 *    waiting for the owner (a held checkpoint naming it).
 *
 *  ⛔ What the visitor sent goes FIRST, the inbox entries after: a stop between the two leaves entries that
 *  point at nothing, which the next pass clears, where the other order would leave the visitor's details
 *  behind with nothing left pointing at them. Everything after reading the open requests is synchronous,
 *  so the owner cannot keep a request in the middle of a pass. One activity records each pass that cleared
 *  something: how many, never what. */
import type Database from 'better-sqlite3';
import type { RuntimeConfigStore } from '@recued/config';
import type { ActivityAction, AuditLogStore, CheckpointStore } from '@recued/storage';
import type { ReceptionInboxSubviewStore } from './reception-inbox-handler.js';
import { composeReceptionVisitorRecords } from './reception-visitor-records.js';
import type { DropBlobStore } from './storage/reception-drop-store.js';
import type { FormSubmissionStore } from './storage/reception-form-store.js';
import { createReceptionInboxSubviewStore } from './storage/reception-inbox-subview-store.js';

export const RECEPTION_INBOX_CLEANUP_DAYS_KEY = 'reception.inbox.auto_cleanup_days';
const DAY_MS = 86_400_000;
const ACTION_CLEANED = 'reception.inbox.cleaned' as ActivityAction;

export interface ReceptionInboxCleanupDeps {
  readonly subviewStore: Required<Pick<ReceptionInboxSubviewStore, 'listClearable' | 'countForRecord' | 'remove'>>;
  /** The owner's setting, read at each pass: whole days, 0 (or anything not a positive number) is off. */
  readonly readDays: () => unknown;
  /** The held checkpoints: an open request names its record in its state. */
  readonly checkpointStore: Pick<CheckpointStore, 'list'>;
  /** The guarded delete of what the visitor sent (`composeReceptionVisitorRecords`): a form post or booking
   *  request nothing was made from, or a drop's record. Never a file in Data → Files. */
  readonly deleteVisitorRecord: (record_id: string) => boolean;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly now: () => number;
}

export interface ReceptionInboxCleanupResult {
  /** The days it ran with; 0 when off. */
  days: number;
  /** Turned-away requests cleared from the inbox. */
  cleared: number;
  /** Of their records, the form posts, booking requests and drops' records deleted with what the visitor sent. */
  details_deleted: number;
}

export const runReceptionInboxCleanup = async (deps: ReceptionInboxCleanupDeps): Promise<ReceptionInboxCleanupResult> => {
  const raw = deps.readDays();
  const days = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  if (days === 0) return { days: 0, cleared: 0, details_deleted: 0 };
  const now = deps.now();
  // The open requests, read before anything changes: the only wait in the pass.
  const open = (await deps.checkpointStore.list()).map((checkpoint) => JSON.stringify(checkpoint));
  const rows = deps.subviewStore.listClearable(now - days * DAY_MS);
  if (rows.length === 0) return { days, cleared: 0, details_deleted: 0 };
  const clearing = new Map<string, number>();
  for (const row of rows) clearing.set(row.source_record_ref, (clearing.get(row.source_record_ref) ?? 0) + 1);
  let detailsDeleted = 0;
  for (const [record, count] of clearing) {
    // Another inbox item still points at it: one kept, or one not yet old enough.
    if (deps.subviewStore.countForRecord(record) > count) continue;
    // An open request still waits on it.
    if (open.some((state) => state.includes(record))) continue;
    if (deps.deleteVisitorRecord(record)) detailsDeleted += 1;
  }
  const cleared = deps.subviewStore.remove(rows.map((row) => row.hold_id));
  if (cleared > 0 || detailsDeleted > 0) {
    await deps.auditLog?.logActivity({
      activity_id: `reception.inbox.cleaned-${now}`,
      timestamp: now,
      action: ACTION_CLEANED,
      target: 'reception:inbox',
      detail: JSON.stringify({ days, cleared, details_deleted: detailsDeleted }),
      reserve: true,
    });
  }
  return { days, cleared, details_deleted: detailsDeleted };
};

/** The pass as the server runs it, from the stores the start-up already holds: its own subview store over
 *  the same table (`compose-listeners` builds the inbox's), what the visitor sent as Remove finds it (form
 *  posts and, with the drop store, drops' records), the checkpoints, and the setting read at each pass. */
export const composeReceptionInboxCleanup = (input: {
  readonly db: Database.Database;
  readonly submissions: Pick<FormSubmissionStore, 'findById' | 'deleteUnresolved'>;
  /** Absent: a cleared drop keeps its record, as before 2026-11-28. */
  readonly drops?: Pick<DropBlobStore, 'findById' | 'deleteRecord'>;
  readonly checkpointStore: Pick<CheckpointStore, 'list'>;
  readonly runtimeConfig: Pick<RuntimeConfigStore, 'get'>;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly now?: () => number;
}): (() => Promise<ReceptionInboxCleanupResult>) => {
  const subviewStore = createReceptionInboxSubviewStore(input.db) as Required<ReceptionInboxSubviewStore>;
  const records = composeReceptionVisitorRecords({
    submissions: input.submissions,
    ...(input.drops !== undefined ? { drops: input.drops } : {}),
  });
  return () => runReceptionInboxCleanup({
    subviewStore,
    readDays: () => { try { return input.runtimeConfig.get(RECEPTION_INBOX_CLEANUP_DAYS_KEY); } catch { return 0; } },
    checkpointStore: input.checkpointStore,
    deleteVisitorRecord: (record_id) => records.delete(record_id),
    ...(input.auditLog !== undefined ? { auditLog: input.auditLog } : {}),
    now: input.now ?? Date.now,
  });
};

