import { ensureWorkBodyLinkSchema, registerWorkBodyLinkFunction, workBodyLinkOwners, type WorkBodyLinkQuery } from './work-entity-body-links.js';
import { NoteEditConflictError, noteEditRevision } from '../note-edit-revision.js';
import { createProjectDatePlanStore, ensureProjectDatePlanSchema, type ProjectDatePlanStore } from './project-date-plan-store.js';
import { createTaskRepeatStore, ensureTaskRepeatSchema, type TaskRepeatStore } from './task-repeats.js';
import { editTaskChecklist } from './task-checklist.js';
import { createTaskDuplicateStore, ensureTaskDuplicateSchema, TASK_DUPLICATE_TABLE } from './task-duplicates.js';
import { createNoteVersionStore, ensureNoteVersionSchema, noteHasLocalHistory, type NoteVersionFiles } from './note-version-store.js';
import { createNoteProcedureStore, ensureNoteProcedureSchema, type NoteProcedureStore } from './note-procedure-store.js';
import { currentAssetLoan, ensureAssetLoanSchema, settleAssetLoanOnStatusChange, type AssetLoanNow } from './asset-loan-store.js';
import { createAssetKitReservationStore } from './asset-kit-reservation-store.js';
import { createAssetServiceVisitStore, ensureAssetServiceVisitSchema, type AssetServices } from './asset-service-visit-store.js';
import { ensureAssetContentsCheckSchema } from './asset-contents-check-store.js';
import { ensureAssetInventorySchema } from './asset-inventory-store.js';
import { createAssetReadingHistory, ensureAssetReadingCorrections } from './asset-reading-history.js';
/** D-145 PA1 — Canonical work entity storage (`task` / `note` /
 *  `commitment` / `project`) + Source registry + note access ledger.
 *
 *  Per § A.1 + § A.1.6 + § A.2.1. Each kind has its own SQLite table
 *  with the per-kind canonical fields plus the uniform Source-row-
 *  identity columns. The Source registry is one shared table. The
 *  note access ledger is server-internal — no cross-cloud sync
 *  (D-097 / D-168), never returned via MCP.
 *
 *  Many-to-many relationships (`blocks_task_ids`, `related_contact_ids`
 *  etc.) ship as JSON-array columns at PA1. Lifting to junction
 *  tables stays open for PA4 if reactive triggers need indexed
 *  reverse lookup; the row-shape contract on `WorkEntity*` stays
 *  identical either way.
 *
 *  Spec: D-145 § A.1 + § A.1.6 + § A.2.1. */

import {
  FTS_REINDEX_PAGE,
  checkQuerySpelling,
  createFtsTable,
  appendRecord as ftsAppendRecord,
  deleteRecord as ftsDeleteRecord,
  indexRecord as ftsIndexRecord,
  search as ftsSearch,
  toFtsMatch,
  type FtsWordCheck,
} from '@recued/fts';
import type Database from 'better-sqlite3';
import type { AssetWriterDeliveryOutcome, TaskChecklist, TaskChecklistEdit, TaskChecklistSetCheckedRequest, TaskEventDeadline, TaskRepeatOptions } from '@recued/contracts';
import type { CalendarFollowUpTask } from '@recued/contracts';
import type { StoredCalendarFollowUp } from '../collections/calendar/meeting-follow-ups.js';
import type { ProjectReplanResult, ProjectCloseoutAddress, StoredProjectCloseout } from '@recued/contracts';
import type { ServerRpcRegistry } from '@recued/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJsonString, canonicalRecipeDefinition } from '@recued/recipes';
import { readAssetTypeSearchTerms } from '../asset-search-terms.js';
import { ASSET_SEARCH_TERMS } from '@recued/contracts';

import {
  WORK_ENTITY_LONG_TEXT_FIELD,
  WORK_ENTITY_TITLE_FIELD,
  workEntityFtsKey,
  workEntityFtsScope,
  workEntitySearchableText,
} from '../work-entity-searchable-text.js';
import {
  ASSET_SOURCE_RANKS, ASSET_DOCUMENT_DETAILS_ATTRIBUTE, PURSUIT_CLASS_ID, AssetValidationError, validateAsset, canonicalJSONStringify,
  type Asset, type AssetContributionKind, type AssetEvidence, type AssetFactSource, type AssetPatch, type AssetWriteSource, type AssetCondition, type AssetReading, type AssetAttributeReadingCommand, type AssetAddEvidenceCommand,
  CONFLICT_POLICIES,
  COMMITMENT_AMOUNT_REGEX,
  COMMITMENT_CURRENCY_REGEX,
  COMMITMENT_DIRECTION_SET,
  COMMITMENT_DERIVATION_SET,
  COMMITMENT_DUE_STATUS_SET,
  COMMITMENT_EVIDENCE_BLOB_MAX_BYTES,
  COMMITMENT_EVIDENCE_KIND_SET,
  COMMITMENT_MAIL_EVIDENCE_SNIPPET_MAX,
  COMMITMENT_MAIL_EVIDENCE_SOURCE_SET,
  COMMITMENT_MESSAGE_EVIDENCE_SNIPPET_MAX,
  COMMITMENT_EXPIRY_POLICY_SET,
  COMMITMENT_LIFECYCLE_STATE_SET,
  COMMITMENT_STATEMENT_MAX,
  NOTE_ACCESS_KIND_SET,
  NOTE_TITLE_MAX,
  PROJECT_HIERARCHY_MAX_DEPTH,
  PROJECT_STATE_SET,
  PROJECT_TITLE_MAX,
  SOURCE_KIND_SET,
  SOURCE_TOP_TIER_KIND_SET,
  isSourceSyncPosture,
  SYNC_STATES,
  SYNC_STATE_SET,
  TASK_PRIORITY_SET,
  TASK_TITLE_MAX,
  TASK_STATE_MAX,
  parseTaskListFilter,
  parseCommitmentViewFilters,
  RECUED_BUILTIN_SOURCE_ID,
  RpcError,
  type AvailabilityRawCalendarEvent,
  type DeletedWorkCursor,
  type DeletedWorkEntry,
  type DeletedWorkKind,
  type DeletedWorkPage,
  type DeletedWorkRestoreRequest,
  type CommitmentViewFilters,
  calendarDayMs,
  localDayAsDateOnly,
  timedDueMs,
  type TaskListFilter,
  type TaskCommitmentBlocker,
  WORK_ENTITY_KINDS,
  WORK_ENTITY_KIND_SET,
  BOOKING_DEFAULT_LIFECYCLE_STATE,
  BOOKING_LIFECYCLE_STATE_SET,
  BOOKING_TITLE_MAX,
  isSchedulingLinkTeam,
  type Booking,
  type CalendarBookingOverlap,
  type BookingHistorySummary,
  type BookingLifecycleState,
  type Commitment,
  type CommitmentDirection,
  type CommitmentDerivation,
  type CommitmentDueStatus,
  type CommitmentEvidenceEntry,
  type CommitmentExpiryPolicy,
  type CommitmentLifecycleState,
  type ConflictPolicy,
  type MonetaryValue,
  type Note,
  type NoteVersionList,
  type NoteVersionPreview,
  type NoteVersionRestoreRequest,
  type NoteAccessKind,
  type NoteAccessLedgerEntry,
  type Project,
  type ProjectState,
  type SourceRegistration,
  type SourceKind,
  type SourceSyncPosture,
  type SourceTopTierKind,
  type SyncState,
  type Task,
  type WorkEntityPendingWrite,
  type TaskPriority,
  type WorkEntity,
  type WorkEntityDeleteRpcRequest,
  type WorkEntityKind,
  ledgerWorkKeyPrefix,
} from '@recued/contracts';

import { contactAddressSet } from './contact-merge-graph.js';
import { createDataRepairLedger } from './data-repair-ledger.js';
import { createCalendarMeetingNoteLinks, ensureCalendarMeetingNoteSchema } from './calendar-meeting-note-links.js';
import { ensureRunRecordLedgerSchema, RUN_RECORD_LEDGER_TABLE, RUN_RECORD_START_TABLE } from './run-record-ledger-store.js';
import { createWorkingDayCalendarStore } from './working-day-calendar-store.js';
import { createReceptionBookingHostStore, RECEPTION_BOOKING_HOST_TABLE, type ReceptionBookingHostStore } from './reception-booking-host-store.js';
import { bookingOverlapsClosedDates } from '../reception-closure-calendars.js';

// ────────────────────────────────────────────────────────────────
// Table names — exported for tests + downstream housekeeping refs.
// ────────────────────────────────────────────────────────────────

export const SOURCE_REGISTRY_TABLE = 'source_registry';
export const TASK_TABLE = 'data_task';
export const NOTE_TABLE = 'data_note';
export const COMMITMENT_TABLE = 'data_commitment';
export const PROJECT_TABLE = 'data_project';
export const BOOKING_TABLE = 'data_booking';
export const ASSET_TABLE = 'data_asset';
const CONFIRMED_BOOKING_AVAILABILITY_WHERE = `lifecycle_state = 'confirmed' AND deleted_at IS NULL
  AND sync_state IN ('live', 'stale_unreachable') AND slot_end_at IS NOT NULL`;
const hasSqliteTable = (db: Database.Database, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
const CLASS_UPDATE_ASSET_WHERE = `class_id IS NOT NULL AND class_id<>'' AND status IN ('active','lent')
  AND deleted_at IS NULL AND sync_state IN ('live','stale_unreachable')`;
const WALKABLE_ASSET_WHERE = "deleted_at IS NULL AND sync_state IN ('live','stale_unreachable')";
const EVIDENCE_ASSET_WHERE = `${WALKABLE_ASSET_WHERE} AND status IN ('active','lent') AND EXISTS (
  SELECT 1 FROM json_each(data_blob,'$.observations') observation
  WHERE json_extract(observation.value,'$.active')=1
    AND json_extract(data_blob,'$.field_sources.' || json_quote('observations.' || observation.key) || '.kind')='observation')`;
export const NOTE_ACCESS_LEDGER_TABLE = 'note_access_ledger';
export const NOTE_FTS_TABLE = 'data_note_fts';
/** D-145 — the searchable index behind `work.search`, across ALL FIVE kinds.
 *
 *  ⛔ NOT `NOTE_FTS_TABLE`, which this does not replace and does not use.
 *  That one indexes `data_note(body)` under FTS5's DEFAULT tokenizer and has
 *  never had a reader: it was materialized to satisfy the note canonical
 *  schema's `fts5:body` declaration (`2be3fe709`, a Codex schema-conformance
 *  finding), not to answer a query. Wiring it would have fixed nothing —
 *  measured 2026-09-05, `unicode61` returns 0 for `Kestrel rings` against a
 *  note titled `Kestrel ring 04`, because it does not stem and the plural is
 *  a different term. It also covers `body` only, so it cannot find a record
 *  by its own title, and it exists for one kind of five. */
export const WORK_ENTITY_FTS_TABLE = 'work_entity_fts';
/** The house tokenizer, matching `USER_MEMORY_FTS_TOKENIZER`. `porter` is the
 *  load-bearing word: it stems, so `rings` finds `ring`. `user-memory-store.ts`
 *  records the argument that this is a strict improvement — stemming MERGES
 *  terms, so `stem(t) === stem(q)` holds wherever `t === q` did, and no query
 *  that matched before can stop matching.
 *
 *  ⛔ CHANGING THIS STRING RE-INDEXES EVERY WORK ENTITY ON EVERY SERVER at the
 *  next boot. `createFtsTable` compares it against the recorded declaration and
 *  drops a mismatched index; the reindex below then walks all five tables. */
export const WORK_ENTITY_FTS_TOKENIZER = 'porter unicode61 remove_diacritics 2';
/** Per-connection scratch index for `matchTextsByQuery`.
 *
 *  ⚠ TWO NAMES ON PURPOSE. The CREATE is qualified `temp.` so the table lands
 *  in the temp schema and never in the user's database file; every reference
 *  after that is BARE, because SQLite resolves an unqualified name against temp
 *  first, and `@recued/fts` rejects a dotted name outright (`escapeIdent`) — its
 *  identifier guard is right, and the qualifier belongs only in the DDL. */
const SCRATCH_FTS_TABLE = 'work_entity_fts_scratch';

/** The five (kind, table) pairs the index spans. A `Map` over `WorkEntityKind`
 *  rather than a literal list so a NEW KIND is a type error here, not a kind
 *  that silently indexes nothing. */
const WORK_ENTITY_FTS_SOURCES: ReadonlyArray<readonly [WorkEntityKind, string]> = [
  ['task', TASK_TABLE],
  ['note', NOTE_TABLE],
  ['commitment', COMMITMENT_TABLE],
  ['project', PROJECT_TABLE],
  ['booking', BOOKING_TABLE],
  ['asset', ASSET_TABLE],
];
/** D-145 PA2 — per-kind default-Source memory. Server-global (per
 *  the single-user-warehouse invariant); one row per kind. The
 *  `prefs.<kind>.last_used_source_id` shape in § A.2.2 is the
 *  recipe-time read path; this table is its server-side backing
 *  store. Hard FK with `ON DELETE CASCADE` so unregistering the
 *  pointed-at Source clears the default automatically (the only
 *  load-bearing place a hard FK against `source_registry` is
 *  appropriate — the default is a forward-looking pointer, not
 *  preserved history like the data_<kind>.source_id columns). */
export const WORK_ENTITY_DEFAULT_SOURCE_TABLE = 'work_entity_default_source';

const TABLE_FOR_KIND: Record<WorkEntityKind, string> = {
  task: TASK_TABLE,
  note: NOTE_TABLE,
  commitment: COMMITMENT_TABLE,
  project: PROJECT_TABLE,
  booking: BOOKING_TABLE,
  asset: ASSET_TABLE,
};

// ────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────

export class WorkEntityValidationError extends Error {
  readonly code = 'WORK_ENTITY_INVALID';
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = 'WorkEntityValidationError';
    this.field = field;
  }
}

/** A word that is not in its closed list, said with the words that are: whoever wrote it cannot guess them. */
const unknownWord = (what: string, value: unknown, allowed: ReadonlySet<string>, field = what): WorkEntityValidationError =>
  new WorkEntityValidationError(`unknown ${what} '${String(value)}' (one of ${[...allowed].join(', ')})`, field);

export class SourceRegistrationError extends Error {
  readonly code = 'SOURCE_REGISTRATION_INVALID';
  constructor(message: string) {
    super(message);
    this.name = 'SourceRegistrationError';
  }
}

// ────────────────────────────────────────────────────────────────
// Schema install — idempotent, safe on every boot.
// ────────────────────────────────────────────────────────────────

// § A.1.6 — `source_id` is intentionally NOT a hard FK to
// `source_registry(id)`. The 'orphaned' sync_state preserves rows
// whose Source row has been unregistered (audit + cascade history),
// so the substrate must allow `data_<kind>.source_id` to reference a
// source_registry id that no longer exists. Write-time validation in
// `resolveSourceIdentity` enforces existence at insert; the schema
// stays soft so unregister-then-orphan is a single atomic transaction.
const SOURCE_ROW_IDENTITY_DDL = `
  source_id              TEXT NOT NULL,
  source_record_id       TEXT,
  connection_id          TEXT,
  source_updated_at      INTEGER,
  last_seen_at           INTEGER NOT NULL,
  deleted_at             INTEGER,
  sync_state             TEXT NOT NULL DEFAULT 'live',
  conflict_policy        TEXT NOT NULL DEFAULT 'source_wins',
  source_record_hash     TEXT,
  source_extension_blob  TEXT,
  source_version_token   TEXT,
  pending_write_blob     TEXT
`;

const sourceRowIdentityIndexes = (kind: WorkEntityKind, table: string): string => `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_${kind}_source_record
    ON ${table} (source_id, source_record_id)
    WHERE source_record_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_${kind}_sync_state
    ON ${table} (sync_state)
    WHERE sync_state != 'live';
  CREATE INDEX IF NOT EXISTS idx_${kind}_last_seen
    ON ${table} (source_id, last_seen_at);
  CREATE INDEX IF NOT EXISTS idx_${kind}_deleted_at
    ON ${table} (deleted_at)
    WHERE deleted_at IS NOT NULL;
`;

interface AssetSummaryFieldEntry {
  status: AssetRow['status']; sync_state: AssetRow['sync_state']; deleted_at: AssetRow['deleted_at']; fields: string;
}
interface AssetSummaryFieldScope {
  entries: Map<string, AssetSummaryFieldEntry>; closed: boolean; owner?: object;
}
// Functions belong to a connection, including when two stores share it. Each
// synchronous reader installs its own batch and restores the outer reader.
const assetSummaryFieldScopes = new WeakMap<Database.Database, AssetSummaryFieldScope>();
const closeAssetSummaryFieldScope = (db: Database.Database, scope: AssetSummaryFieldScope) => {
  scope.closed = true; scope.entries.clear(); scope.owner = undefined;
  if (assetSummaryFieldScopes.get(db) === scope) assetSummaryFieldScopes.delete(db);
};

/** Register `js_lower` on this CONNECTION.
 *
 *  ⛔ SQLite's built-in `LOWER()` folds ASCII ONLY (no ICU in better-sqlite3):
 *  `LOWER('École')` is `'École'`, while JS `.toLowerCase()` folds the full
 *  Unicode range. Building a search pattern in JS and comparing it against a
 *  SQL-lowered column therefore matches NOTHING for any accented or non-Latin
 *  term — and because the count query runs the same predicate, the empty page
 *  reads as authoritative rather than broken.
 *
 *  Called from BOTH `ensureWorkEntitySchema` and `createWorkEntityStore`
 *  (mirroring `phone_match_forms_json` in `contact-store.ts`, for the same
 *  reason): a function is bound to a connection, not to a schema, so binding it
 *  in only one of the two would make booking search depend on the order a
 *  caller happened to use. Re-registration safely replaces in better-sqlite3,
 *  so calling it twice is a no-op. */
const registerWorkEntitySqlFunctions = (db: Database.Database): void => {
  registerWorkBodyLinkFunction(db);
  db.function('js_lower', { deterministic: true }, (value: unknown) =>
    typeof value === 'string' ? value.toLowerCase() : '');
  db.function('asset_summary_history_fields', { deterministic: true }, (blob: unknown, status: unknown, sync: unknown, deleted: unknown) => {
    try {
      const cached = typeof blob === 'string' ? assetSummaryFieldScopes.get(db)?.entries.get(blob) : undefined;
      if (cached && cached.status === status && cached.sync_state === sync && cached.deleted_at === deleted) return cached.fields;
      const data = JSON.parse(blob as string) as Asset & { _kind?: unknown };
      if (Object.hasOwn(data, '_kind') && data._kind !== 'asset') return '[]';
      return assetSummaryHistoryFieldsJson({ ...data, status, sync_state: sync,
        ...(deleted !== null ? { deleted_at: deleted } : {}) } as Asset);
    } catch { return 'null'; /* Unsupported legacy rows retain ordinary history reads. */ }
  });
};

export const ensureWorkEntitySchema = (db: Database.Database): void => {
  registerWorkEntitySqlFunctions(db);
  // Foreign-key enforcement matches existing stores' assumption.
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${SOURCE_REGISTRY_TABLE} (
      id                     TEXT PRIMARY KEY,
      top_tier_kind          TEXT NOT NULL,
      source_kind            TEXT NOT NULL,
      source_label           TEXT NOT NULL,
      write_capable          INTEGER NOT NULL,
      schema_extension_blob  TEXT,
      registered_at          INTEGER NOT NULL,
      config_blob            TEXT,
      sync_posture           TEXT NOT NULL DEFAULT 'records'
    );
    CREATE INDEX IF NOT EXISTS idx_source_registry_kind
      ON ${SOURCE_REGISTRY_TABLE} (top_tier_kind);
    CREATE TABLE IF NOT EXISTS project_copy_receipts (
      request_id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      project_id TEXT NOT NULL,
      task_count INTEGER NOT NULL
    );
  `);

  // D-145 PA11 — Settings → Work Entities user toggle. `enabled`
  // joined source_registry at PA11; pre-launch zero-migration rule
  // (`feedback_pre_launch_no_migration.md`) means an ALTER on existing
  // dev databases brings the column into existence without a
  // migration script. SQLite raises a `duplicate column name` error
  // when the column already exists; swallow that exact error so boot
  // stays idempotent. Any other error propagates.
  // D-187 Sources half — `enabled` LEFT source_registry with the Settings →
  // Work Entities page that set it. Guarded DROP, the mirror of the ADD this
  // replaces: the upsert names its columns explicitly, so an existing dev
  // database that kept the column would fail every Source INSERT. "no such
  // column" is swallowed so boot stays idempotent.
  try {
    db.exec(`ALTER TABLE ${SOURCE_REGISTRY_TABLE} DROP COLUMN enabled`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such column: "?enabled"?/i.test(msg)) throw err;
  }

  // D-192 P-1 — `sync_posture` joins source_registry at P-1 (the file
  // SOURCE family prerequisite). Same pre-launch zero-migration ADD
  // COLUMN idiom as `enabled` above: existing dev rows default to
  // `'records'` (every Source built before P-1 is records-posture).
  try {
    db.exec(
      `ALTER TABLE ${SOURCE_REGISTRY_TABLE} ADD COLUMN sync_posture TEXT NOT NULL DEFAULT 'records'`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/duplicate column name: sync_posture/i.test(msg)) throw err;
  }

  // D-187 Sources half — `mcp_exposed` LEFT source_registry. It was a GLOBAL
  // per-Source AI-read gate standing in for a verb grant that did not exist
  // yet; the contract now governs the work graph through
  // `core.work-entity.read` (owner-on / door-off) ∧ the `data.<kind>`
  // collection grant, so nothing reads the column. Same pre-launch
  // zero-migration idiom as the ADDs above, in the DROP direction — and it is
  // not optional tidying: the column is NOT NULL with no default, and the
  // upsert below names its columns explicitly, so an existing dev database
  // that kept the column would fail every Source INSERT. SQLite raises "no
  // such column" once it is gone; swallow that exact error so boot stays
  // idempotent. Any other error propagates.
  try {
    db.exec(`ALTER TABLE ${SOURCE_REGISTRY_TABLE} DROP COLUMN mcp_exposed`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such column: "?mcp_exposed"?/i.test(msg)) throw err;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TASK_TABLE} (
      id                       TEXT PRIMARY KEY,
      title                    TEXT NOT NULL,
      body                     TEXT,
      done                     INTEGER NOT NULL DEFAULT 0,
      due_at                   INTEGER,
      priority                 TEXT,
      created_at               INTEGER NOT NULL,
      updated_at               INTEGER NOT NULL,
      completed_at             INTEGER,
      assigned_contact_id      TEXT,
      parent_calendar_event_id TEXT,
      linked_mail_thread_id    TEXT,
      parent_project_id        TEXT,
      blocks_task_ids          TEXT NOT NULL DEFAULT '[]',
      checklist                TEXT,
      event_deadline           TEXT,
      calendar_follow_up      TEXT,
      pursuit_ids              TEXT,
      state                    TEXT,
      progress                 INTEGER,
      deletion_id              TEXT,
      ${SOURCE_ROW_IDENTITY_DDL}
    );
    CREATE INDEX IF NOT EXISTS idx_task_done_due
      ON ${TASK_TABLE} (done, due_at);
    CREATE INDEX IF NOT EXISTS idx_task_assigned_done
      ON ${TASK_TABLE} (assigned_contact_id, done);
    CREATE INDEX IF NOT EXISTS idx_task_project_done
      ON ${TASK_TABLE} (parent_project_id, done);
    -- countTasksLinkedToThread() is called ONCE PER THREAD by the D-123
    -- task-signal-density producer; without this it scanned every task row on
    -- every call. Same quadratic shape as the mail thread lookup, one table
    -- over.
    -- THE LIST ORDERING INDEX. list<Kind>s pages with
    --   ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?, and every existing index
    --   here leads with a FILTER column, which cannot serve that order.
    --   Measured at 100k rows: 43.0ms -> 0.2ms, and the sort disappears.
    --
    -- THE OBVIOUS COMPOSITE DOES NOT WORK. (sync_state, <order cols>) looks like
    --   the textbook answer -- filter first, then order -- and measured 28.1ms
    --   against 27.4ms, i.e. nothing at all. The list filter is
    --   sync_state IN ('live','stale_unreachable'), and an IN over two values
    --   makes SQLite merge two ranges, which forfeits the index's ordering and
    --   sends it straight back to a temp b-tree. The bare ordering index wins
    --   because the filter is low-selectivity anyway (almost every row is live).
    --
    -- data_note's recency index also covers its id tie-breaker, so tied
    --   timestamps page stably without a temporary sort.
    CREATE INDEX IF NOT EXISTS idx_task_updated_at
      ON ${TASK_TABLE} (updated_at DESC, id ASC);
    CREATE INDEX IF NOT EXISTS idx_task_linked_thread
      ON ${TASK_TABLE} (linked_mail_thread_id)
      WHERE linked_mail_thread_id IS NOT NULL;
    ${sourceRowIdentityIndexes('task', TASK_TABLE)}
  `);
  ensureTaskRepeatSchema(db);

  // CREATE IF NOT EXISTS leaves older timestamp-only indexes unchanged. Upgrade
  // under one writer lock, including the shape check, so another schema opener
  // cannot observe a missing index or rebuild one that was already upgraded.
  db.transaction(() => {
    const keys = (db.prepare('PRAGMA index_xinfo(idx_task_updated_at)').all() as
      Array<{ name: string | null; desc: number; key: number }>).filter((column) => column.key === 1);
    if (keys.length === 2 && keys[0]?.name === 'updated_at' && keys[0].desc === 1
      && keys[1]?.name === 'id' && keys[1].desc === 0) return;
    db.exec(`DROP INDEX IF EXISTS idx_task_updated_at;
      CREATE INDEX idx_task_updated_at ON ${TASK_TABLE} (updated_at DESC, id ASC)`);
  }).immediate();

  // Add task fields to databases created before they were introduced.
  for (const ddl of [
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN state TEXT`,
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN progress INTEGER`,
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN checklist TEXT`,
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN event_deadline TEXT`,
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN calendar_follow_up TEXT`,
    `ALTER TABLE ${TASK_TABLE} ADD COLUMN pursuit_ids TEXT`,
  ]) {
    try {
      db.exec(ddl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name: (state|progress|checklist|event_deadline|calendar_follow_up|pursuit_ids)$/i.test(msg)) throw err;
    }
  }
  // 2026-12-06 (D-342 §37) — a task's pursuits, a JSON list. A database that kept one pursuit a task (§35's
  // `pursuit_id`, never released) keeps it as the list's one.
  if ((db.prepare(`PRAGMA table_info(${TASK_TABLE})`).all() as Array<{ name: string }>).some(column => column.name === 'pursuit_id')) {
    db.exec(`UPDATE ${TASK_TABLE} SET pursuit_ids = json_array(pursuit_id) WHERE pursuit_id IS NOT NULL AND pursuit_ids IS NULL`);
  }
  // A pursuit's tasks, for its page, its History and when it was last done.
  db.exec(`DROP INDEX IF EXISTS idx_task_pursuit;
    CREATE INDEX IF NOT EXISTS idx_task_pursuits ON ${TASK_TABLE} (id) WHERE pursuit_ids IS NOT NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_task_event_deadline ON ${TASK_TABLE} (id)
    WHERE event_deadline IS NOT NULL AND done = 0 AND deleted_at IS NULL AND sync_state = 'live'`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_task_calendar_follow_up ON ${TASK_TABLE} (
     json_extract(calendar_follow_up, '$.event.series_key'), json_extract(calendar_follow_up, '$.meeting.start_at') DESC, id)
    WHERE calendar_follow_up IS NOT NULL AND done = 0 AND deleted_at IS NULL AND sync_state = 'live'`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${NOTE_TABLE} (
      id                          TEXT PRIMARY KEY,
      title                       TEXT,
      body                        TEXT NOT NULL,
      created_at                  INTEGER NOT NULL,
      updated_at                  INTEGER NOT NULL,
      last_user_action_at         INTEGER NOT NULL,
      related_contact_ids         TEXT NOT NULL DEFAULT '[]',
      related_calendar_event_ids  TEXT NOT NULL DEFAULT '[]',
      related_mail_thread_ids     TEXT NOT NULL DEFAULT '[]',
      related_project_ids         TEXT NOT NULL DEFAULT '[]',
      deletion_id                 TEXT,
      ${SOURCE_ROW_IDENTITY_DDL}
    );
    CREATE INDEX IF NOT EXISTS idx_note_last_user_action
      ON ${NOTE_TABLE} (last_user_action_at DESC, id ASC);
    ${sourceRowIdentityIndexes('note', NOTE_TABLE)}
  `);
  ensureNoteVersionSchema(db, NOTE_TABLE);
  ensureNoteProcedureSchema(db, NOTE_TABLE);
  ensureCalendarMeetingNoteSchema(db, NOTE_TABLE);
  db.exec(`
    CREATE TABLE IF NOT EXISTS data_note_share_receipts (
      request_id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL REFERENCES ${NOTE_TABLE}(id) ON DELETE CASCADE,
      request_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_note_share_receipts_note ON data_note_share_receipts(note_id);
    CREATE TABLE IF NOT EXISTS data_note_checklist_receipts (
      request_id TEXT PRIMARY KEY,
      note_id TEXT REFERENCES ${NOTE_TABLE}(id) ON DELETE SET NULL,
      request_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_note_checklist_receipts_note ON data_note_checklist_receipts(note_id);
  `);

  // Stable note paging added an id tie-breaker. Upgrade the old timestamp-only
  // index atomically, checking its shape under the same writer lock as tasks.
  db.transaction(() => {
    const keys = (db.prepare('PRAGMA index_xinfo(idx_note_last_user_action)').all() as
      Array<{ name: string | null; desc: number; key: number }>).filter((column) => column.key === 1);
    if (keys.length === 2 && keys[0]?.name === 'last_user_action_at' && keys[0].desc === 1
      && keys[1]?.name === 'id' && keys[1].desc === 0) return;
    db.exec(`DROP INDEX IF EXISTS idx_note_last_user_action;
      CREATE INDEX idx_note_last_user_action ON ${NOTE_TABLE} (last_user_action_at DESC, id ASC)`);
  }).immediate();

  db.transaction(() => {
    for (const [kind, table] of [['task', TASK_TABLE], ['note', NOTE_TABLE]] as const) {
      if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = 'deletion_id'").get(table)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN deletion_id TEXT`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_${kind}_deleted_work ON ${table} (deleted_at DESC, id DESC)
        WHERE source_id = '${RECUED_BUILTIN_SOURCE_ID(kind)}' AND sync_state = 'tombstoned' AND deleted_at IS NOT NULL`);
    }
  }).immediate();

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${COMMITMENT_TABLE} (
      id                          TEXT PRIMARY KEY,
      direction                   TEXT NOT NULL,
      statement                   TEXT NOT NULL,
      promised_at                 INTEGER NOT NULL,
      promised_for_at             INTEGER,
      lifecycle_state             TEXT NOT NULL DEFAULT 'pending',
      due_status                  TEXT NOT NULL DEFAULT 'no_deadline',
      expiry_policy               TEXT NOT NULL DEFAULT 'escalate_overdue',
      state_changed_at            INTEGER NOT NULL,
      lifecycle_changed_at        INTEGER NOT NULL,
      due_status_changed_at       INTEGER NOT NULL,
      derivation                  TEXT NOT NULL,
      derivation_confidence       REAL,
      monetary_amount             TEXT,
      monetary_currency           TEXT,
      counterparty_contact_id     TEXT,
      derived_from_mail_thread_id TEXT,
      derived_from_meeting_id     TEXT,
      blocks_task_ids             TEXT NOT NULL DEFAULT '[]',
      blocks_project_ids          TEXT NOT NULL DEFAULT '[]',
      evidence_blob               TEXT,
      created_at                  INTEGER NOT NULL,
      updated_at                  INTEGER NOT NULL,
      ${SOURCE_ROW_IDENTITY_DDL},
      CHECK (
        (monetary_amount IS NULL AND monetary_currency IS NULL)
        OR (monetary_amount IS NOT NULL AND monetary_currency IS NOT NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS idx_commitment_lifecycle_due
      ON ${COMMITMENT_TABLE} (lifecycle_state, promised_for_at);
    CREATE INDEX IF NOT EXISTS idx_commitment_due_status
      ON ${COMMITMENT_TABLE} (due_status, promised_for_at);
    CREATE INDEX IF NOT EXISTS idx_commitment_counterparty_lifecycle
      ON ${COMMITMENT_TABLE} (counterparty_contact_id, lifecycle_state);
    CREATE INDEX IF NOT EXISTS idx_commitment_direction_lifecycle
      ON ${COMMITMENT_TABLE} (direction, lifecycle_state);
    -- THE LIST ORDERING INDEX. list<Kind>s pages with
    --   ORDER BY state_changed_at DESC LIMIT ? OFFSET ?, and every existing index
    --   here leads with a FILTER column, which cannot serve that order.
    --   Measured at 100k rows: 50.8ms -> 0.2ms, and the sort disappears.
    --
    -- THE OBVIOUS COMPOSITE DOES NOT WORK. (sync_state, <order cols>) looks like
    --   the textbook answer -- filter first, then order -- and measured 28.1ms
    --   against 27.4ms, i.e. nothing at all. The list filter is
    --   sync_state IN ('live','stale_unreachable'), and an IN over two values
    --   makes SQLite merge two ranges, which forfeits the index's ordering and
    --   sends it straight back to a temp b-tree. The bare ordering index wins
    --   because the filter is low-selectivity anyway (almost every row is live).
    --
    -- data_note's recency index also covers its id tie-breaker, so tied
    --   timestamps page stably without a temporary sort.
    CREATE INDEX IF NOT EXISTS idx_commitment_state_changed
      ON ${COMMITMENT_TABLE} (state_changed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_commitment_counterparty_currency
      ON ${COMMITMENT_TABLE} (counterparty_contact_id, lifecycle_state, monetary_currency);
    ${sourceRowIdentityIndexes('commitment', COMMITMENT_TABLE)}
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${PROJECT_TABLE} (
      id                    TEXT PRIMARY KEY,
      title                 TEXT NOT NULL,
      description           TEXT,
      state                 TEXT NOT NULL DEFAULT 'active',
      created_at            INTEGER NOT NULL,
      updated_at            INTEGER NOT NULL,
      target_completion_at  INTEGER,
      time_budget_minutes   INTEGER,
      last_activity_at      INTEGER NOT NULL,
      related_contact_ids   TEXT NOT NULL DEFAULT '[]',
      parent_project_id     TEXT,
      work_hold_at          INTEGER,
      ${SOURCE_ROW_IDENTITY_DDL}
    );
    CREATE INDEX IF NOT EXISTS idx_project_state_activity
      ON ${PROJECT_TABLE} (state, last_activity_at DESC);
    CREATE INDEX IF NOT EXISTS idx_project_target_state
      ON ${PROJECT_TABLE} (target_completion_at, state);
    -- THE LIST ORDERING INDEX. list<Kind>s pages with
    --   ORDER BY last_activity_at DESC LIMIT ? OFFSET ?, and every existing index
    --   here leads with a FILTER column, which cannot serve that order.
    --   Measured at 100k rows: 38.3ms -> 0.2ms, and the sort disappears.
    --
    -- THE OBVIOUS COMPOSITE DOES NOT WORK. (sync_state, <order cols>) looks like
    --   the textbook answer -- filter first, then order -- and measured 28.1ms
    --   against 27.4ms, i.e. nothing at all. The list filter is
    --   sync_state IN ('live','stale_unreachable'), and an IN over two values
    --   makes SQLite merge two ranges, which forfeits the index's ordering and
    --   sends it straight back to a temp b-tree. The bare ordering index wins
    --   because the filter is low-selectivity anyway (almost every row is live).
    --
    -- data_note's recency index also covers its id tie-breaker, so tied
    --   timestamps page stably without a temporary sort.
    CREATE INDEX IF NOT EXISTS idx_project_last_activity
      ON ${PROJECT_TABLE} (last_activity_at DESC);
    CREATE INDEX IF NOT EXISTS idx_project_parent
      ON ${PROJECT_TABLE} (parent_project_id);
    CREATE TABLE IF NOT EXISTS project_replan_receipts (
      request_id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      project_id TEXT NOT NULL,
      target_completion_at INTEGER NOT NULL,
      task_count INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_replan_project ON project_replan_receipts(project_id);
    CREATE TRIGGER IF NOT EXISTS delete_project_replans
      AFTER DELETE ON ${PROJECT_TABLE}
      BEGIN
        DELETE FROM project_replan_receipts WHERE project_id = OLD.id;
      END;
    CREATE TABLE IF NOT EXISTS project_closeout_receipts (
      request_id TEXT PRIMARY KEY,
      request_hash TEXT NOT NULL,
      project_id TEXT NOT NULL,
      project_created_at INTEGER NOT NULL,
      closed_at INTEGER NOT NULL,
      record_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_closeout_history
      ON project_closeout_receipts(project_id, project_created_at, closed_at DESC);
    CREATE TRIGGER IF NOT EXISTS delete_project_closeouts
      AFTER DELETE ON ${PROJECT_TABLE}
      BEGIN
        DELETE FROM project_closeout_receipts WHERE project_id = OLD.id;
      END;
    ${sourceRowIdentityIndexes('project', PROJECT_TABLE)}
  `);
  ensureProjectDatePlanSchema(db);
  try {
    db.exec(`ALTER TABLE ${PROJECT_TABLE} ADD COLUMN time_budget_minutes INTEGER`);
  } catch (err) {
    if (!(err instanceof Error) || !/duplicate column name: time_budget_minutes/i.test(err.message)) throw err;
  }
  try {
    db.exec(`ALTER TABLE ${PROJECT_TABLE} ADD COLUMN work_hold_at INTEGER`);
  } catch (err) {
    if (!(err instanceof Error) || !/duplicate column name: work_hold_at/i.test(err.message)) throw err;
  }

  // D-210 — `booking`, the mutable business entity for a reservation.
  //
  // 🔑 THE BOOKING OWNS ITS OWN TIME (D-210 A.2, slice 3). This reverses
  // the original "no time column" ruling, and on a CHANGED PREMISE, not a
  // changed mind: that ruling rested on the calendar event owning the
  // slot, and A.2 makes booking and calendar DISJOINT — a booking is
  // never in the calendar. A centre cannot depend on an absent leaf for
  // a core attribute, so the slot is the booking's own fact.
  //
  // 🔑 TWO columns, not three. `duration_minutes` is NOT stored: it is
  // `slot_end_at - slot_start_at`, and storing it would recreate exactly
  // the defect the original ruling correctly feared — one fact held
  // twice, and therefore able to drift. Derive it at the read edge.
  //
  // Both-or-neither via CHECK, mirroring the monetary pair below: a
  // half-populated slot is not a "partly known" time, it is a corrupt
  // one. Nullable as a PAIR because a booking's life can begin before
  // its time is agreed (an owner-authored enquiry) and a phone booking
  // is minted by hand.
  //
  // `lifecycle_state` defaults to 'confirmed', NOT the first member of
  // BOOKING_LIFECYCLE_STATES — a Recued-minted booking is created at
  // APPROVE, so the approval is the confirmation. `pending` exists for
  // owner-authored flows and nothing in Recued writes it.
  //
  // ⛔ NO CALENDAR COLUMN, and adding one back is not a small convenience.
  // `calendar_event_source_id` lived here until slice 3c; it is gone with
  // the event-creation seam and the `scheduled-from` edge. A pointer is
  // what let a reservation exist as two artifacts that drift — the whole
  // defect A.2 removed. `reception_record_id` below is provenance (which
  // ASK this booking came from), not a second home for its time.
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${BOOKING_TABLE} (
      id                        TEXT PRIMARY KEY,
      title                     TEXT NOT NULL,
      lifecycle_state           TEXT NOT NULL DEFAULT 'confirmed',
      state_changed_at          INTEGER NOT NULL,
      created_at                INTEGER NOT NULL,
      updated_at                INTEGER NOT NULL,
      slot_start_at             INTEGER,
      slot_end_at               INTEGER,
      monetary_amount           TEXT,
      monetary_currency         TEXT,
      counterparty_contact_id   TEXT,
      reception_record_id       TEXT,
      reception_endpoint_id     TEXT,
      ${SOURCE_ROW_IDENTITY_DDL},
      CHECK (
        (monetary_amount IS NULL AND monetary_currency IS NULL)
        OR (monetary_amount IS NOT NULL AND monetary_currency IS NOT NULL)
      ),
      CHECK (
        (slot_start_at IS NULL AND slot_end_at IS NULL)
        OR (slot_start_at IS NOT NULL AND slot_end_at IS NOT NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS idx_booking_lifecycle_created
      ON ${BOOKING_TABLE} (lifecycle_state, created_at DESC);
    -- THE LIST ORDERING INDEX. list<Kind>s pages with
    --   ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?, and every existing index
    --   here leads with a FILTER column, which cannot serve that order.
    --   Measured at 100k rows: 39.5ms -> 0.2ms, and the sort disappears.
    --
    -- THE OBVIOUS COMPOSITE DOES NOT WORK. (sync_state, <order cols>) looks like
    --   the textbook answer -- filter first, then order -- and measured 28.1ms
    --   against 27.4ms, i.e. nothing at all. The list filter is
    --   sync_state IN ('live','stale_unreachable'), and an IN over two values
    --   makes SQLite merge two ranges, which forfeits the index's ordering and
    --   sends it straight back to a temp b-tree. The bare ordering index wins
    --   because the filter is low-selectivity anyway (almost every row is live).
    --
    -- data_note's recency index also covers its id tie-breaker, so tied
    --   timestamps page stably without a temporary sort.
    CREATE INDEX IF NOT EXISTS idx_booking_created
      ON ${BOOKING_TABLE} (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_booking_counterparty_lifecycle
      ON ${BOOKING_TABLE} (counterparty_contact_id, lifecycle_state);
    CREATE INDEX IF NOT EXISTS idx_booking_counterparty_history
      ON ${BOOKING_TABLE} (counterparty_contact_id, lifecycle_state, state_changed_at DESC);
    -- UNIQUE, not a plain index: ONE booking per reception record is the
    -- rule, and booking-create mints a fresh uuid per call, so nothing else
    -- stops a retried / replayed approve from minting a SECOND booking for the
    -- same request -- duplicating the customer and the money. The reception
    -- mint path (D-210 slice 3) reads this row back as its idempotency anchor,
    -- exactly as the calendar seam uses resolved_calendar_event_id (I-4).
    -- (No backticks in here: this comment lives INSIDE a template literal.)
    CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_reception_record
      ON ${BOOKING_TABLE} (reception_record_id)
      WHERE reception_record_id IS NOT NULL;
    ${sourceRowIdentityIndexes('booking', BOOKING_TABLE)}
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${ASSET_TABLE} (
      id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', class_id TEXT,
      status TEXT NOT NULL DEFAULT 'active', holder_contact TEXT, belongs_to TEXT,
      document_number TEXT, serial_number TEXT, exact_address TEXT,
      audience TEXT, sphere TEXT, sphere_override TEXT,
      retirement TEXT NOT NULL DEFAULT 'part', data_blob TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
      ${SOURCE_ROW_IDENTITY_DDL}
    );
    ${sourceRowIdentityIndexes('asset', ASSET_TABLE)}
    CREATE INDEX IF NOT EXISTS idx_asset_parent ON ${ASSET_TABLE}(belongs_to);
    CREATE INDEX IF NOT EXISTS idx_asset_holder ON ${ASSET_TABLE}(holder_contact, status);
    CREATE INDEX IF NOT EXISTS idx_asset_summary_history_order ON ${ASSET_TABLE}(updated_at DESC,id ASC);
    CREATE INDEX IF NOT EXISTS idx_asset_class_updates ON ${ASSET_TABLE}(id)
      WHERE ${CLASS_UPDATE_ASSET_WHERE};
    CREATE TABLE IF NOT EXISTS asset_observation_binding (
      id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, actor_ref TEXT NOT NULL,
      source_ref TEXT NOT NULL, fields TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      UNIQUE(asset_id, actor_ref, source_ref)
    );
    CREATE TABLE IF NOT EXISTS asset_observation_delivery (
      binding_id TEXT NOT NULL, path TEXT NOT NULL,
      at INTEGER NOT NULL, observation_at INTEGER NOT NULL, outcome TEXT NOT NULL, run_id TEXT,
      accepted_at INTEGER, accepted_observation_at INTEGER, accepted_run_id TEXT,
      PRIMARY KEY(binding_id, path)
    );
    CREATE TABLE IF NOT EXISTS asset_reading_history (
      asset_id TEXT NOT NULL, field TEXT NOT NULL, as_of INTEGER NOT NULL,
      value TEXT NOT NULL, PRIMARY KEY(asset_id, field, as_of)
    );
    CREATE TABLE IF NOT EXISTS asset_observation_handoff (
      id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, path TEXT NOT NULL,
      at INTEGER NOT NULL, receipt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_observation_handoff ON asset_observation_handoff(asset_id, at DESC);
    CREATE TABLE IF NOT EXISTS asset_retirement_job (
      asset_id TEXT PRIMARY KEY, status TEXT NOT NULL, created_at INTEGER NOT NULL
    );
  `);
  ensureAssetLoanSchema(db);
  ensureAssetServiceVisitSchema(db);
  ensureAssetContentsCheckSchema(db);
  ensureAssetInventorySchema(db);
  ensureAssetReadingCorrections(db);

  // D-192 P4 — `source_version_token` (conditional-write precondition,
  // vendor version value VERBATIM) + `pending_write_blob` (dirty-write
  // state JSON) on every kind table that pre-dates them. Same
  // swallow-duplicate-column idiom as the PA11 / D-179 ALTERs above.
  //
  // ⚠ `data_booking` is deliberately ABSENT — it ships with both
  // columns in its CREATE TABLE above, so an ALTER would be a no-op
  // that only widens the swallow window. Hand-listed rather than
  // derived from WORK_ENTITY_KINDS for exactly that reason.
  for (const table of [TASK_TABLE, NOTE_TABLE, COMMITMENT_TABLE, PROJECT_TABLE]) {
    for (const column of ['source_version_token TEXT', 'pending_write_blob TEXT']) {
      try {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/duplicate column name: (source_version_token|pending_write_blob)/i.test(msg)) throw err;
      }
    }
  }

  // D-192 F1 — `evidence_blob` (immutable capture snapshots for
  // `evidence_captured` commitments) on a `data_commitment` table that
  // pre-dates it. Same swallow-duplicate-column idiom.
  try {
    db.exec(`ALTER TABLE ${COMMITMENT_TABLE} ADD COLUMN evidence_blob TEXT`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/duplicate column name: evidence_blob/i.test(msg)) throw err;
  }

  // D-210 A.2 slice 3 — the booking's own slot, on a `data_booking` that
  // pre-dates it. REQUIRED, not belt-and-braces: `CREATE TABLE IF NOT
  // EXISTS` above skips an existing table outright, so without this a dev
  // server keeps the old shape and every prepared statement naming these
  // columns throws at PREPARE time — the failure the D-210 slice-3 rename
  // hit in `reception-store.ts`.
  //
  // ⚠ No CHECK comes with an ALTER (SQLite cannot add one to a live
  // table). A pre-existing row cannot violate both-or-neither — it has
  // NULL for both — and every write goes through `writeBooking`, which
  // resolves the pair together. Fresh DBs get the CHECK from the CREATE.
  for (const column of ['slot_start_at INTEGER', 'slot_end_at INTEGER', 'reception_endpoint_id TEXT']) {
    try {
      db.exec(`ALTER TABLE ${BOOKING_TABLE} ADD COLUMN ${column}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/duplicate column name: (slot_start_at|slot_end_at|reception_endpoint_id)/i.test(msg)) throw err;
    }
  }

  // ⚠ AFTER the ALTER, deliberately — NOT in the CREATE TABLE block with
  // booking's other indices. On a pre-existing table `CREATE TABLE IF NOT
  // EXISTS` is a no-op, so the column does not exist until the loop above
  // runs and an index naming it would throw `no such column`.
  //
  // "What is booked, and when" is the primary business query now that the
  // booking owns its slot and the calendar is not there to answer it.
  // Partial: an un-timed booking is never a row this index is asked about.
  // The end-time index lets availability checks skip bookings that already ended.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_booking_slot_start
      ON ${BOOKING_TABLE} (slot_start_at)
      WHERE slot_start_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_booking_confirmed_end
      ON ${BOOKING_TABLE} (lifecycle_state, slot_end_at, id)
      WHERE ${CONFIRMED_BOOKING_AVAILABILITY_WHERE};
    CREATE INDEX IF NOT EXISTS idx_booking_confirmed_reception_endpoint
      ON ${BOOKING_TABLE} (reception_endpoint_id, slot_end_at)
      WHERE reception_endpoint_id IS NOT NULL AND ${CONFIRMED_BOOKING_AVAILABILITY_WHERE};
  `);

  // D-187 Sources half — the `work_entity_default_source` table is DROPPED
  // with the per-kind default it held. Write routing is `explicit source_id ??
  // RECUED_BUILTIN_SOURCE_ID(kind)`, which is what the LLM path already did
  // deliberately. Pre-launch, zero installs ⇒ drop outright, no migration.
  db.exec(`DROP TABLE IF EXISTS ${WORK_ENTITY_DEFAULT_SOURCE_TABLE};`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ${NOTE_ACCESS_LEDGER_TABLE} (
      id              TEXT PRIMARY KEY,
      note_id         TEXT NOT NULL REFERENCES ${NOTE_TABLE}(id),
      accessed_at     INTEGER NOT NULL,
      access_kind     TEXT NOT NULL,
      access_actor    TEXT,
      metadata_blob   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_nal_note_time
      ON ${NOTE_ACCESS_LEDGER_TABLE} (note_id, accessed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_nal_kind_time
      ON ${NOTE_ACCESS_LEDGER_TABLE} (access_kind, accessed_at DESC);
  `);

  // Full-text search index over note body per § A.1.2. Contentless
  // FTS5 table mirrored from `data_note(body)`; triggers keep both
  // sides in sync. A single rebuild on schema-install handles dev
  // databases that pre-date the FTS pass — `INSERT INTO ... (rowid,
  // body) SELECT ...` is a no-op when the FTS table is already
  // populated for those rowids.
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS ${NOTE_FTS_TABLE}
      USING fts5(body, content='${NOTE_TABLE}', content_rowid='rowid');
    CREATE TRIGGER IF NOT EXISTS trg_${NOTE_TABLE}_ai_fts
      AFTER INSERT ON ${NOTE_TABLE} BEGIN
        INSERT INTO ${NOTE_FTS_TABLE}(rowid, body) VALUES (new.rowid, new.body);
      END;
    CREATE TRIGGER IF NOT EXISTS trg_${NOTE_TABLE}_au_fts
      AFTER UPDATE OF body ON ${NOTE_TABLE} BEGIN
        INSERT INTO ${NOTE_FTS_TABLE}(${NOTE_FTS_TABLE}, rowid, body) VALUES('delete', old.rowid, old.body);
        INSERT INTO ${NOTE_FTS_TABLE}(rowid, body) VALUES (new.rowid, new.body);
      END;
    CREATE TRIGGER IF NOT EXISTS trg_${NOTE_TABLE}_ad_fts
      AFTER DELETE ON ${NOTE_TABLE} BEGIN
        INSERT INTO ${NOTE_FTS_TABLE}(${NOTE_FTS_TABLE}, rowid, body) VALUES('delete', old.rowid, old.body);
      END;
  `);


  // The work.search index — all five kinds, title + long text, porter-stemmed.
  //
  // ⚠ MIGRATION IS `createFtsTable`'s, NOT HAND-ROLLED. It compares the recorded
  // tokenizer against ours and rebuilds on a mismatch, and its comments record a
  // measured incident where a naive drop-then-refill left `search()` returning 0
  // where it had returned 3, with nothing red — the drop opened a window in which
  // the index is EMPTY and a throw inside the refill lands in it. Re-indexing in
  // place has no such window. Inherit that, do not re-derive it.
  const { migrated } = createFtsTable(db, WORK_ENTITY_FTS_TABLE, {
    tokenizer: WORK_ENTITY_FTS_TOKENIZER,
    reindex: () => reindexWorkEntityFts(db),
  });
  // ⛔⛔ THE UPGRADE PATH, AND IT IS NOT COVERED BY `createFtsTable`'s OWN
  // MIGRATION. That helper reindexes on a CHANGED tokenizer or a stale content
  // format; a table that did not exist at all takes its `declared === null`
  // branch, commented *"Fresh table: nothing to migrate"*. That is exactly right
  // for `shared-store` and `user-memory-store`, which create their index in the
  // same breath as the data it covers — and exactly WRONG here, because this
  // index was added to five tables that already hold a user's whole history.
  //
  // Without this, every server that upgrades into the index build creates it
  // EMPTY and never fills it: `work.search` with a `query` returns nothing for
  // every pre-existing note, task, project, commitment and booking, while
  // `work.read` and every list serve them normally. Measured — the first drive
  // after shipping returned `[]` where it had returned the row.
  //
  // The condition is "index empty AND the store is not", which is idempotent and
  // also repairs a backfill that died half-way. In the ordinary case it costs one
  // `LIMIT 1`.
  //
  // ⚠ THE EMPTINESS CHECK IS THE WHOLE GUARD, and it is deliberately the ONLY
  // one. A `storeHasRows()` companion was written and removed: with the index
  // empty and the store empty too, the walk is five `LIMIT 500` queries that
  // return nothing, and the guard would cost up to five `LIMIT 1` queries to
  // avoid them. It bought nothing measurable and was unfalsifiable by any test —
  // mutation-tested, deleting it changed no observable behaviour.
  if (!migrated && workEntityFtsIsEmpty(db)) {
    reindexWorkEntityFts(db);
  }

  ensureWorkBodyLinkSchema(db);
  ensureTaskDuplicateSchema(db);
  // D-410 slice 4b — a work record an AI automation made is in the ledger of what runs nobody watched made, kept while
  // the record exists (§8, §15.6): deleting its row forgets its entries, in the same statement, whoever deletes it. A
  // tombstone keeps the row (it can be restored), and so its entries.
  ensureRunRecordLedgerSchema(db);
  for (const [kind, table] of Object.entries(TABLE_FOR_KIND) as Array<[WorkEntityKind, string]>) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS forget_run_ledger_${kind} AFTER DELETE ON ${table}
      BEGIN
        DELETE FROM ${RUN_RECORD_LEDGER_TABLE} WHERE record_key = '${ledgerWorkKeyPrefix(kind)}' || OLD.id;
      END;`);
    // And the runs its events started (§17.1). A trigger of its own: an existing database keeps the body each trigger
    // was made with (`IF NOT EXISTS`), so a body never changes; a new one is added.
    db.exec(`CREATE TRIGGER IF NOT EXISTS forget_run_start_${kind} AFTER DELETE ON ${table}
      BEGIN
        DELETE FROM ${RUN_RECORD_START_TABLE} WHERE record_key = '${ledgerWorkKeyPrefix(kind)}' || OLD.id;
      END;`);
    // A start is kept only while its record is: a fire can wait (in the queue, or for the pre-approval clock), and a
    // start kept for a record deleted outright meanwhile would have nothing left to forget it. `RAISE(IGNORE)` skips
    // the row; the insert goes on. ⚠ This trigger is on the starts' table and names this one, so rebuilding this table
    // (copy, drop, rename) fails until the trigger is dropped first; the next open makes it again.
    const prefix = ledgerWorkKeyPrefix(kind);
    db.exec(`CREATE TRIGGER IF NOT EXISTS keep_run_start_${kind} BEFORE INSERT ON ${RUN_RECORD_START_TABLE}
      WHEN substr(NEW.record_key, 1, ${prefix.length}) = '${prefix}'
        AND NOT EXISTS (SELECT 1 FROM ${table} WHERE id = substr(NEW.record_key, ${prefix.length + 1}))
      BEGIN
        SELECT RAISE(IGNORE);
      END;`);
  }
  repairWorkEntityTextDates(db, Date.now());
  reindexAssetSearchText(db, Date.now());
};

/** D-325 (2026-10-25) — once per format, every asset re-indexed by its places, details,
 *  identifiers and search keywords (including type defaults). An asset written before it is found by its name only,
 *  and only its next write would re-index it. ⛔ Assets alone: the content format is
 *  shared by every index, so bumping it would rebuild mail's at boot too. No notice: it
 *  changes no record, only what a search finds. */
const reindexAssetSearchText = (db: Database.Database, now: number): void => {
  const ledger = createDataRepairLedger(db);
  if (ledger.get(ASSET_SEARCH_TEXT_REINDEX_ID) !== null) return;
  db.transaction(() => {
    // Again under the write lock, as the text-dates repair above does.
    if (ledger.get(ASSET_SEARCH_TEXT_REINDEX_ID) !== null) return;
    const assets = reindexWorkEntityKindFts(db, 'asset', ASSET_TABLE);
    ledger.record({ repair_id: ASSET_SEARCH_TEXT_REINDEX_ID, applied_at: now, summary: { assets } });
  }).immediate();
};

// ────────────────────────────────────────────────────────────────
// The text-dates repair (once per server)
// ────────────────────────────────────────────────────────────────

/** The D-308 ledger id of the one-off repair of dates stored as text. */
export const WORK_ENTITY_TEXT_DATES_REPAIR_ID = 'work-entity-text-dates-v1';
/** The one-off re-index of asset shared values and keyword metadata. */
/** v3 (2026-11-18, D-404): a type's name is one of its keywords, so every asset is indexed again once. */
export const ASSET_SEARCH_TEXT_REINDEX_ID = 'asset-search-text-v3';

export type WorkEntityDateKind = 'task' | 'commitment' | 'project' | 'booking';

export interface WorkEntityTextDateFix {
  readonly kind: WorkEntityDateKind;
  readonly id: string;
  readonly field: string;
  /** What was stored. */
  readonly was: string;
  /** What is stored now — `null` when the text named no date and was cleared. */
  readonly now: number | null;
}

export interface WorkEntityTextDatesSummary {
  readonly fixed: readonly WorkEntityTextDateFix[];
  /** Text that named no date: cleared, and kept here verbatim. */
  readonly cleared: readonly WorkEntityTextDateFix[];
}

/** Every date column a caller writes. `day` marks a date that names a DAY — its
 *  zone-less time reads as that day — and `required` one that cannot be cleared. */
const TEXT_DATE_COLUMNS: ReadonlyArray<{
  readonly kind: WorkEntityDateKind;
  readonly table: string;
  readonly column: string;
  readonly day: boolean;
  readonly required: boolean;
}> = [
  { kind: 'task', table: TASK_TABLE, column: 'due_at', day: true, required: false },
  { kind: 'task', table: TASK_TABLE, column: 'completed_at', day: false, required: false },
  { kind: 'commitment', table: COMMITMENT_TABLE, column: 'promised_for_at', day: true, required: false },
  { kind: 'commitment', table: COMMITMENT_TABLE, column: 'promised_at', day: false, required: true },
  { kind: 'project', table: PROJECT_TABLE, column: 'target_completion_at', day: true, required: false },
  { kind: 'booking', table: BOOKING_TABLE, column: 'slot_start_at', day: false, required: false },
  { kind: 'booking', table: BOOKING_TABLE, column: 'slot_end_at', day: false, required: false },
];

const ZONED_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/iu;
/** A date-time with no zone — `T` or a space, then at least `HH:MM`. */
export const ZONELESS_DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/u;
/** Epoch ms has had 12+ digits since 2001; fewer is seconds or a compact date. */
const EPOCH_MS_DIGITS = /^\d{12,}$/u;

/** Text that names exactly ONE instant, as epoch ms — or null:
 *  - epoch ms as digits → that number;
 *  - a calendar day `YYYY-MM-DD` → UTC midnight, the "whole day" convention
 *    (`calendarDayMs`, `due-day.ts`);
 *  - an ISO date-time WITH its zone (`Z`, `+02:00`) → that instant.
 *  A day that does not exist (`2026-02-30`) names none, and neither does a
 *  date-time with no zone: it is a different instant in every zone. */
export const unambiguousDateMs = (text: string): number | null => {
  const t = text.trim();
  if (EPOCH_MS_DIGITS.test(t)) return Number(t);
  const day = calendarDayMs(t.slice(0, 10));
  if (day === null) return null;
  if (t.length === 10) return day;
  if (!ZONED_DATE_TIME.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
};

/** A due date someone wrote, as the store keeps it: `unambiguousDateMs`, and a TIME
 *  that falls on midnight UTC a millisecond past it (`timedDueMs`). There alone it
 *  would be the whole day: "by 7:00 PM" in Chicago was kept as "the next day"
 *  (2026-12-24). Midnight written in UTC stays the day, as recipes and other apps
 *  write one. */
export const dueTextMs = (text: string): number | null => {
  const ms = unambiguousDateMs(text);
  return ms !== null && /T.*[+-](?!00:?00$)\d{2}:?\d{2}$/iu.test(text.trim()) ? timedDueMs(ms) : ms;
};

/** A stored text date as epoch ms, or null when it names none. What
 *  `unambiguousDateMs` reads, and a date-time with NO zone as well — the
 *  repair cannot refuse what is already stored:
 *  - for a day field, its date: the day it named;
 *  - otherwise in the server's zone, the one `date_parse` read it in when it
 *    was written — the only record of what it meant. */
export const storedTextDateMs = (text: string, day: boolean): number | null => {
  const t = text.trim();
  const ms = unambiguousDateMs(t);
  if (ms !== null || !ZONELESS_DATE_TIME.test(t)) return ms;
  if (day) return calendarDayMs(t.slice(0, 10));
  if (calendarDayMs(t.slice(0, 10)) === null) return null;
  const local = Date.parse(t.replace(' ', 'T'));
  return Number.isFinite(local) ? local : null;
};

/** ⛔ DATES STORED AS TEXT, REPAIRED ONCE. Before the store refused them, a
 *  recipe could store a date as text: the first-run seed's ISO strings, and a
 *  federated project's target from the run dialog's zone-less clock. Text reads
 *  as `NaN` to every sweep, so those commitments never came due — and now that
 *  an update carries the stored value into a refused write, such a record could
 *  not even be renamed. Each is converted (`storedTextDateMs`); text that names
 *  no date is cleared (a promise's `promised_at` falls back to its creation) and
 *  kept verbatim in the summary. Recorded in the D-308 ledger in the SAME
 *  transaction as the writes, so it runs once per server; the owner is told by
 *  `work-entity-date-repair-notice.ts` at boot. */
const repairWorkEntityTextDates = (db: Database.Database, now: number): void => {
  const ledger = createDataRepairLedger(db);
  if (ledger.get(WORK_ENTITY_TEXT_DATES_REPAIR_ID) !== null) return;
  db.transaction(() => {
    // Again under the write lock: another process opening this database (the
    // MCP server beside the server) may have run it since the check above.
    if (ledger.get(WORK_ENTITY_TEXT_DATES_REPAIR_ID) !== null) return;
    const fixed: WorkEntityTextDateFix[] = [];
    const cleared: WorkEntityTextDateFix[] = [];
    for (const { kind, table, column, day, required } of TEXT_DATE_COLUMNS) {
      const rows = db.prepare(
        `SELECT id, ${column} AS value, created_at FROM ${table} WHERE typeof(${column}) = 'text'`,
      ).all() as Array<{ id: string; value: string; created_at: number }>;
      const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`);
      for (const row of rows) {
        const ms = storedTextDateMs(row.value, day);
        const next = ms ?? (required ? row.created_at : null);
        update.run(next, row.id);
        (ms === null ? cleared : fixed).push({ kind, id: row.id, field: column, was: row.value, now: next });
      }
    }
    ledger.record({
      repair_id: WORK_ENTITY_TEXT_DATES_REPAIR_ID,
      applied_at: now,
      summary: { fixed, cleared } satisfies WorkEntityTextDatesSummary,
    });
  }).immediate();
};

/** One row, or none — never a COUNT over an index that may hold millions.
 *
 *  ⛔ DROPPING THIS MAKES EVERY BOOT WALK THE WHOLE STORE, and the walk is
 *  invisible: search keeps working, so nothing goes red. `work-entity-fts-write-paths.test.ts`
 *  detects it by deleting one row from the index ONLY and asserting a re-boot
 *  does NOT bring it back — the one observable difference between "skipped" and
 *  "re-ran". */
const workEntityFtsIsEmpty = (db: Database.Database): boolean =>
  db.prepare(`SELECT 1 FROM ${WORK_ENTITY_FTS_TABLE} LIMIT 1`).get() === undefined;

/** Repopulate the whole work-entity index, one page at a time.
 *
 *  Reads the columns DIRECTLY rather than materializing entities: a rebuild runs
 *  at boot on a cold cache and the row parsers do JSON work per row that the
 *  index does not need. `deleted_at IS NULL` is deliberately NOT applied —
 *  tombstoned rows are cheap to carry and the read path re-filters anyway (see
 *  `searchIdsByText`), so an index entry for a row the query would drop costs a
 *  join, while a MISSING entry for a row the query would keep is unfindable. */
const reindexWorkEntityFts = (db: Database.Database): void => {
  for (const [kind, table] of WORK_ENTITY_FTS_SOURCES) reindexWorkEntityKindFts(db, kind, table);
};
/** One kind's part of {@link reindexWorkEntityFts}; the number of rows it indexed. */
const reindexWorkEntityKindFts = (db: Database.Database, kind: WorkEntityKind, table: string, classId?: string): number => {
  let indexed = 0;
  const typeTerms = kind === 'asset' ? readAssetTypeSearchTerms(db, classId) : new Map<string, string[]>();
  const long = WORK_ENTITY_LONG_TEXT_FIELD[kind];
  // ⚠ BOTH FIELDS ARE PER-KIND AND EITHER CAN BE ABSENT. `commitment` has no
  // `title` column and `booking` no long text; naming a column that does not
  // exist is a hard `SqliteError` at boot, on the migration path, where it is
  // most expensive to discover.
  const title = WORK_ENTITY_TITLE_FIELD[kind];
  const cols = [
    'id',
    title === null ? "'' AS title" : `${title} AS title`,
    ...(long === null ? [] : [`${long} AS long_text`]),
    'source_extension_blob',
    // An asset's places, details and identifiers live in its blob (`assetSharedValues`).
    ...(kind === 'asset' ? ['data_blob', 'class_id'] : []),
  ].join(', ');
  let offset = 0;
  for (;;) {
    const rows = db
      .prepare(`SELECT ${cols} FROM ${table}${classId === undefined ? '' : ' WHERE class_id=?'} ORDER BY id LIMIT ? OFFSET ?`)
      .all(...(classId === undefined ? [] : [classId]), FTS_REINDEX_PAGE, offset) as Array<{
        id: string;
        title: string | null;
        long_text?: string | null;
        source_extension_blob?: string | null;
        data_blob?: string | null;
        class_id?: string | null;
      }>;
    if (rows.length === 0) break;
    for (const row of rows) {
      ftsIndexRecord(
        db,
        WORK_ENTITY_FTS_TABLE,
        workEntityFtsKey(kind, row.id),
        workEntitySearchableText(kind, {
          title: row.title,
          ...(title !== null ? { [title]: row.title } : {}),
          source_extension_blob: row.source_extension_blob ?? null,
          ...(long !== null ? { [long]: row.long_text ?? null } : {}),
          ...(row.data_blob !== undefined ? { data_blob: row.data_blob } : {}),
        }, typeTerms.get(row.class_id ?? '') ?? []),
      );
      indexed += 1;
    }
    if (rows.length < FTS_REINDEX_PAGE) break;
    offset += FTS_REINDEX_PAGE;
  }
  return indexed;
};

/** Refresh derived text when type keywords change. Asset facts, versions and
 * timestamps remain untouched; type storage and index updates share a transaction. */
export const reindexAssetTypeSearchTerms = (db: Database.Database, classId: string): void => {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('data_asset','work_entity_fts')").all();
  if (tables.length === 2) reindexWorkEntityKindFts(db, 'asset', ASSET_TABLE, classId);
};

// ────────────────────────────────────────────────────────────────
// JSON helpers
// ────────────────────────────────────────────────────────────────

const stringifyArray = (arr?: readonly string[]): string =>
  arr && arr.length > 0 ? JSON.stringify(arr) : '[]';

const parseStringArray = (raw: string | null | undefined): string[] => {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as string[]).filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const stringifyJsonObject = (
  obj?: Record<string, unknown>,
): string | null => (obj === undefined ? null : JSON.stringify(obj));

const parseJsonObject = (
  raw: string | null | undefined,
): Record<string, unknown> | undefined => {
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const boolToInt = (b: boolean | undefined, dflt: boolean): number =>
  (b === undefined ? dflt : b) ? 1 : 0;

const intToBool = (n: number | null): boolean => n === 1;

// ────────────────────────────────────────────────────────────────
// Source identity helpers — write-input shape shared across kinds.
// ────────────────────────────────────────────────────────────────

export interface WorkEntitySourceIdentityInput {
  source_id: string;
  source_record_id?: string;
  connection_id?: string;
  source_updated_at?: number;
  last_seen_at?: number;
  sync_state?: SyncState;
  conflict_policy?: ConflictPolicy;
  source_record_hash?: string;
  source_extension_blob?: Record<string, unknown>;
  /** D-192 P4 — the vendor version value VERBATIM (etag / revision /
   *  content-hash / raw timestamp string), the conditional-write
   *  precondition token. `pending_write` is deliberately NOT part of
   *  this input: the dirty-write state has its own
   *  `stagePendingWrite` / `clearPendingWrite` channel so a full-row
   *  upsert (sync, dispatcher patch) can never silently clear a
   *  staged local edit. */
  source_version_token?: string;
}

interface ResolvedSourceIdentity {
  source_id: string;
  source_record_id: string | null;
  connection_id: string | null;
  source_updated_at: number | null;
  last_seen_at: number;
  deleted_at: number | null;
  sync_state: SyncState;
  conflict_policy: ConflictPolicy;
  source_record_hash: string | null;
  source_extension_blob: string | null;
  source_version_token: string | null;
}

const resolveSourceIdentity = (
  input: WorkEntitySourceIdentityInput,
  now: number,
  store: WorkEntityStoreInternal,
  expectedKind: WorkEntityKind,
): ResolvedSourceIdentity => {
  if (typeof input.source_id !== 'string' || input.source_id.length === 0) {
    throw new WorkEntityValidationError('source_id is required', 'source_id');
  }
  const registeredKind = store.sourceTopTierKind(input.source_id);
  if (registeredKind === null) {
    throw new WorkEntityValidationError(
      `source_id '${input.source_id}' is not registered in source_registry`,
      'source_id',
    );
  }
  // § A.2 per-kind scoping — a Source is bound to one top_tier_kind.
  // Writing a `task` row against a `note` Source crosses kinds and
  // breaks the polymorphic resolver's invariant; reject at write time.
  if (registeredKind !== expectedKind) {
    throw new WorkEntityValidationError(
      `source_id '${input.source_id}' is registered for top_tier_kind '${registeredKind}', not '${expectedKind}'`,
      'source_id',
    );
  }
  const sync_state = input.sync_state ?? 'live';
  if (!SYNC_STATE_SET.has(sync_state)) {
    throw new WorkEntityValidationError(`unknown sync_state '${sync_state}'`, 'sync_state');
  }
  const conflict_policy = input.conflict_policy ?? 'source_wins';
  if (!CONFLICT_POLICIES.includes(conflict_policy)) {
    throw new WorkEntityValidationError(
      `unknown conflict_policy '${conflict_policy}'`,
      'conflict_policy',
    );
  }
  return {
    source_id: input.source_id,
    source_record_id: input.source_record_id ?? null,
    connection_id: input.connection_id ?? null,
    source_updated_at: input.source_updated_at ?? null,
    last_seen_at: input.last_seen_at ?? now,
    // A full-row write asserts a LIVE row: the upsert's ON CONFLICT
    // clauses carry `deleted_at = excluded.deleted_at`, so writing a
    // tombstoned row RESURRECTS it (D-192 P3b — a remote record that
    // reappears un-archives under its original local id; matches the
    // `sync_state` reset in the same clause).
    deleted_at: null,
    sync_state,
    conflict_policy,
    source_record_hash: input.source_record_hash ?? null,
    source_extension_blob: stringifyJsonObject(input.source_extension_blob),
    source_version_token: input.source_version_token ?? null,
  };
};

// ────────────────────────────────────────────────────────────────
// Per-kind input + row shapes
// ────────────────────────────────────────────────────────────────

export interface TaskWriteInput extends WorkEntitySourceIdentityInput {
  id?: string;
  checklist_edit?: TaskChecklistEdit;
  title: string;
  body?: string;
  done?: boolean;
  due_at?: number;
  /** Host-only clock rule. Null converts the deadline to a fixed date (or clears it). */
  eventDeadline?: TaskEventDeadline | null;
  /** Host-only provenance, verified against the saved calendar. */
  calendarFollowUp?: StoredCalendarFollowUp;
  /** 2026-12-06 (D-342 §35, §37) — the pursuits the task is for, checked by the writer that sets them. Undefined keeps
   *  the row's own, so a write that does not name them (a repeat, a sync, a deadline) never drops them; null clears them. */
  pursuitIds?: readonly string[] | null;
  priority?: TaskPriority;
  completed_at?: number;
  assigned_contact_id?: string;
  parent_calendar_event_id?: string;
  linked_mail_thread_id?: string;
  parent_project_id?: string;
  blocks_task_ids?: readonly string[];
  /** D-179 fork (a) — free-form domain state + 0–100 progress. */
  state?: string;
  progress?: number;
  created_at?: number;
  updated_at?: number;
  repeat?: TaskRepeatOptions;
}

export interface NoteWriteInput extends WorkEntitySourceIdentityInput {
  id?: string;
  expected_revision?: string;
  title?: string;
  body: string;
  last_user_action_at?: number;
  related_contact_ids?: readonly string[];
  related_calendar_event_ids?: readonly string[];
  related_mail_thread_ids?: readonly string[];
  related_project_ids?: readonly string[];
  created_at?: number;
  updated_at?: number;
}

export interface CommitmentWriteInput extends WorkEntitySourceIdentityInput {
  id?: string;
  direction: CommitmentDirection;
  statement: string;
  promised_at?: number;
  promised_for_at?: number;
  lifecycle_state?: CommitmentLifecycleState;
  due_status?: CommitmentDueStatus;
  expiry_policy?: CommitmentExpiryPolicy;
  derivation: CommitmentDerivation;
  derivation_confidence?: number;
  monetary_value?: MonetaryValue;
  counterparty_contact_id?: string;
  derived_from_mail_thread_id?: string;
  derived_from_meeting_id?: string;
  blocks_task_ids?: readonly string[];
  blocks_project_ids?: readonly string[];
  /** D-192 F1 — immutable evidence snapshots (capture-owned lane;
   *  never sync-written). Validated: non-empty array of entries with
   *  a registered `kind`, serialized ≤
   *  `COMMITMENT_EVIDENCE_BLOB_MAX_BYTES` (over-cap REFUSES — clipped
   *  evidence is not the as-was value). */
  evidence_blob?: readonly CommitmentEvidenceEntry[];
  created_at?: number;
  updated_at?: number;
  state_changed_at?: number;
  lifecycle_changed_at?: number;
  due_status_changed_at?: number;
}

/** D-210 — the booking business row. The booking owns its own WHEN
 *  (A.2): booking and calendar are disjoint, so the slot is this row's
 *  fact and not a pointer to somebody else's. */
export interface BookingWriteInput extends WorkEntitySourceIdentityInput {
  id?: string;
  title: string;
  /** Defaults to `BOOKING_DEFAULT_LIFECYCLE_STATE` ('confirmed'), NOT
   *  the first member of the enum. */
  lifecycle_state?: BookingLifecycleState;
  /** BOTH-OR-NEITHER. Supplying one without the other is rejected rather
   *  than half-written — see `resolveBookingSlot`. Duration is derived
   *  (`slot_end_at - slot_start_at`), never stored. */
  slot_start_at?: number;
  slot_end_at?: number;
  monetary_value?: MonetaryValue;
  counterparty_contact_id?: string;
  reception_record_id?: string;
  created_at?: number;
  updated_at?: number;
  state_changed_at?: number;
}

/** D-325 — an explicit, ranked PATCH, not a full-row upsert. */
export type AssetWriteInput = AssetPatch & WorkEntitySourceIdentityInput & {
  id?: string; source: AssetWriteSource;
  /** Host-only accepted preset baseline. Public dispatchers whitelist
   * AssetPatch fields and never forward this authority from an op/RPC. */
  preset_application?: boolean;
  /** Host-only revision for a confirmed attribute copy. Public patch dispatchers
   * never forward it; retries recognize the canonical field receipt. */
  attribute_reading_revision?: { field: string; revision: string };
  /** Host-only: an AI's write the owner approved, written at their rank (D-343 ruling 16).
   * A value it re-sends unchanged keeps the source it has, or the owner's rank would lock out
   * the document or device that gave it. Public patch dispatchers never forward it. */
  owner_approved_ai?: boolean;
};
export interface AssetWriteOptions {
  /** Refuse, rather than keep, a field a higher-ranked source set that this write
   * would change, so that nothing is written and the writer learns why. */
  strict?: boolean;
}
/** A strict write would have changed fields that a higher-ranked source holds. */
export class AssetFieldHeldError extends AssetValidationError {
  constructor(readonly held: ReadonlyArray<{ path: string; kind: AssetContributionKind }>) {
    super(`A higher-ranked source holds ${held.map(entry => entry.path).join(', ')}`, held[0]?.path);
    this.name = 'AssetFieldHeldError';
  }
}
export interface AssetObservationBinding {
  id: string; asset_id: string; actor_ref: string; source_ref: string; fields: string[]; enabled: boolean;
  recipe_hash?: string;
}

export interface ProjectWriteInput extends WorkEntitySourceIdentityInput {
  id?: string;
  title: string;
  description?: string;
  state?: ProjectState;
  target_completion_at?: number;
  /** Omit to preserve the budget of an existing project. */
  time_budget_minutes?: number | null;
  last_activity_at?: number;
  related_contact_ids?: readonly string[];
  parent_project_id?: string;
  created_at?: number;
  updated_at?: number;
}

export interface WorkEntityListQuery {
  asset_parent_search?: true;
  /** Commitment-only exact blocking membership, before pagination and count. */
  blocks_project_id?: string;
  /** Note-only exact membership, applied before pagination and count. */
  related_project_id?: string;
  /** Filter on `sync_state`. Default: rows in `live` or
   *  `stale_unreachable` only — tombstoned + orphaned excluded. */
  sync_states?: readonly SyncState[];
  source_id?: string;
  /** When true, returns rows even when `deleted_at IS NOT NULL`.
   *  Default false — § A.1.6 "All Sources" filter. */
  include_deleted?: boolean;
  /** Task/project-only exact parent scope. Used by recipe-callable native
   *  reads and the federated-project Source so a project board never has to
   *  materialize every private task and filter after the fact. */
  parent_project_id?: string;
  limit?: number;
  offset?: number;
  /** Task/note/booking/commitment search. Applied by SQL before pagination. */
  search?: string;
  /** Asset-only class scope (D-342), applied before pagination and count: `only` keeps the
   *  assets of this class, `except` every other one, an unclassified asset included. */
  asset_class?: { id: string; match: 'only' | 'except' };
  task_filter?: TaskListFilter;
  collapse_task_duplicates?: boolean;
  commitment_filter?: CommitmentViewFilters;
  /** Server-internal, never from the wire: the zone a DATE-ONLY due's day is
   *  read in by `task_filter` (`due-day.ts`). The filter's own bounds are
   *  instants; a date-only due is "today" when its DAY is today there, and
   *  overdue once that day is over. Absent ⇒ UTC. */
  time_zone?: string;
  /** Internal read policy exclusions, applied before pagination and count. */
  excluded_source_ids?: readonly string[];
  /** Booking-only business lifecycle filter. */
  booking_lifecycle_states?: readonly BookingLifecycleState[];
  /** Commitment-only lifecycle filter, so a reader of open obligations never
   *  pages through every closed one. */
  commitment_lifecycle_states?: readonly CommitmentLifecycleState[];
}

export interface WorkEntityRelationshipCounts {
  active_count: number;
  historical_count: number;
  observed_count: number;
}

export interface WorkEntityContactRelationshipSummary {
  tasks: WorkEntityRelationshipCounts;
  bookings: WorkEntityRelationshipCounts;
  projects: WorkEntityRelationshipCounts;
}

/** A task, promise or booking as its reminder needs it (`listDueBetween`): when it is due, promised for or starts. */
export interface WorkDue {
  readonly id: string;
  readonly title: string;
  readonly anchor_at: number;
}

const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 1000;

// `asset_class` is read by `assetListWhere` alone, which validates it there.
type NormalizedListQuery = Omit<Required<WorkEntityListQuery>, 'task_filter' | 'commitment_filter' | 'time_zone' | 'asset_class' | 'asset_parent_search'> & {
  task_filter: TaskListFilter | null;
  commitment_filter: CommitmentViewFilters | null;
  time_zone: string | undefined;
};
const normalizeListQuery = (q?: WorkEntityListQuery, searchLimit = 200): NormalizedListQuery => {
  const pausedRepeats = q?.task_filter?.completion === 'paused_repeats';
  const sync_states =
    q?.sync_states && q.sync_states.length > 0
      ? q.sync_states
      : pausedRepeats ? (['live', 'tombstoned'] as const) : (['live', 'stale_unreachable'] as const);
  for (const s of sync_states) {
    if (!SYNC_STATE_SET.has(s)) {
      throw new WorkEntityValidationError(`unknown sync_state '${s}'`, 'sync_states');
    }
  }
  const limit = Math.min(Math.max(q?.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const offset = Math.max(q?.offset ?? 0, 0);
  if (q?.search !== undefined && typeof q.search !== 'string') {
    throw new WorkEntityValidationError('search must be a string', 'search');
  }
  const search = q?.search?.trim() ?? '';
  if (search.length > searchLimit) {
    throw new WorkEntityValidationError(`search is limited to ${searchLimit} characters`, 'search');
  }
  const task_filter = q?.task_filter === undefined ? null : parseTaskListFilter(q.task_filter);
  if (q?.task_filter !== undefined && task_filter === null) {
    throw new WorkEntityValidationError('invalid task filter', 'task_filter');
  }
  const commitment_filter = q?.commitment_filter === undefined ? null : parseCommitmentViewFilters(q.commitment_filter);
  if (q?.commitment_filter !== undefined && commitment_filter === null) {
    throw new WorkEntityValidationError('invalid commitment filter', 'commitment_filter');
  }
  const booking_lifecycle_states = [
    ...new Set(q?.booking_lifecycle_states ?? []),
  ];
  for (const state of booking_lifecycle_states) {
    if (!BOOKING_LIFECYCLE_STATE_SET.has(state)) {
      throw new WorkEntityValidationError(
        `unknown booking lifecycle_state '${String(state)}'`,
        'booking_lifecycle_states',
      );
    }
  }
  const commitment_lifecycle_states = [...new Set(q?.commitment_lifecycle_states ?? [])];
  for (const state of commitment_lifecycle_states) {
    if (!COMMITMENT_LIFECYCLE_STATE_SET.has(state)) {
      throw new WorkEntityValidationError(`unknown commitment lifecycle_state '${String(state)}'`, 'commitment_lifecycle_states');
    }
  }
  return {
    sync_states,
    source_id: q?.source_id ?? '',
    include_deleted: q?.include_deleted ?? pausedRepeats,
    parent_project_id: q?.parent_project_id ?? '',
    related_project_id: q?.related_project_id ?? '',
    blocks_project_id: q?.blocks_project_id ?? '',
    limit,
    offset,
    search,
    booking_lifecycle_states,
    commitment_lifecycle_states,
    task_filter,
    collapse_task_duplicates: q?.collapse_task_duplicates === true,
    commitment_filter,
    time_zone: q?.time_zone,
    excluded_source_ids: q?.excluded_source_ids ?? [],
  };
};

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

const buildListWhere = (
  q: NormalizedListQuery,
  bookingFilters = false,
  parentProjectFilter = false,
  taskFilters = false,
  commitmentFilters = false,
  noteFilters = false,
): { sql: string; params: unknown[] } => {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const projectFilters = parentProjectFilter && !taskFilters;
  if (q.commitment_filter !== null) {
    if (!commitmentFilters) throw new WorkEntityValidationError('commitment_filter requires commitments', 'commitment_filter');
    const { direction, status } = q.commitment_filter;
    if (direction !== 'all') { clauses.push('direction = ?'); params.push(direction); }
    if (status === 'open' || status === 'overdue') clauses.push("lifecycle_state = 'pending'");
    if (status === 'overdue') clauses.push("due_status = 'overdue'");
    if (status === 'closed') clauses.push("lifecycle_state IN ('fulfilled', 'cancelled', 'expired')");
  }
  if (q.related_project_id) {
    if (!noteFilters) throw new WorkEntityValidationError('related_project_id requires notes', 'related_project_id');
    // Keep membership scalar: an EXISTS-join plan can consume duplicate array
    // members as OFFSET rows when paging through the recency index.
    clauses.push('EXISTS (SELECT 1 FROM json_each(related_project_ids) WHERE value = ? LIMIT 1)');
    params.push(q.related_project_id);
  }
  if (q.blocks_project_id) {
    if (!commitmentFilters) throw new WorkEntityValidationError('blocks_project_id requires commitments', 'blocks_project_id');
    clauses.push('EXISTS (SELECT 1 FROM json_each(blocks_project_ids) WHERE value = ? LIMIT 1)');
    params.push(q.blocks_project_id);
  }
  if (q.commitment_lifecycle_states.length > 0) {
    if (!commitmentFilters) {
      throw new WorkEntityValidationError('commitment_lifecycle_states requires commitments', 'commitment_lifecycle_states');
    }
    clauses.push(`lifecycle_state IN (${q.commitment_lifecycle_states.map(() => '?').join(', ')})`);
    params.push(...q.commitment_lifecycle_states);
  }
  const placeholders = q.sync_states.map(() => '?').join(', ');
  clauses.push(`sync_state IN (${placeholders})`);
  params.push(...q.sync_states);
  const collapseDuplicates = taskFilters && q.collapse_task_duplicates && !q.source_id && !q.include_deleted && !q.parent_project_id;
  const pairedTaskVisibility = collapseDuplicates ? `related_task.deleted_at IS NULL AND related_task.sync_state IN (${placeholders})
    AND EXISTS (SELECT 1 FROM ${SOURCE_REGISTRY_TABLE} AS source
      WHERE source.id = related_task.source_id AND source.sync_posture <> 'read_through')`
    + (q.excluded_source_ids.length > 0 ? ` AND related_task.source_id NOT IN (${q.excluded_source_ids.map(() => '?').join(', ')})` : '') : '';
  const pairedTaskParams = collapseDuplicates ? [...q.sync_states, ...q.excluded_source_ids] : [];
  if (collapseDuplicates) {
    // Fall back to the second task if the chosen record leaves the visible
    // sources. Apply the same projection before both paging and counting.
    clauses.push(`NOT EXISTS (SELECT 1 FROM ${TASK_DUPLICATE_TABLE} AS pair
      JOIN ${TASK_TABLE} AS related_task ON related_task.id = pair.primary_id
      WHERE pair.secondary_id = ${TASK_TABLE}.id AND ${pairedTaskVisibility})`);
    params.push(...pairedTaskParams);
  }
  if (q.source_id) {
    clauses.push('source_id = ?');
    params.push(q.source_id);
  }
  if (q.excluded_source_ids.length > 0) {
    clauses.push(`source_id NOT IN (${q.excluded_source_ids.map(() => '?').join(', ')})`);
    params.push(...q.excluded_source_ids);
  }
  // ⛔ READ IS ALWAYS FAN-OUT (D-187 Sources half). The `enabled = 0` exclusion
  // that stood here is gone with the toggle that set it: every registered
  // Source contributes to a `data.<kind>` read, identically for the owner and
  // for a door. Muting is not a Source property — a Source is declared by a
  // PACK (`work_entity_sources[]`), so uninstalling the pack is how its rows
  // stop arriving. Orphan rows (Source unregistered, `source_id` no longer in
  // source_registry) stay handled by the default `sync_state` filter, which is
  // a separate concern and untouched.
  if (!q.include_deleted) {
    clauses.push('deleted_at IS NULL');
  }
  if (q.parent_project_id.length > 0) {
    if (!parentProjectFilter) {
      throw new WorkEntityValidationError(
        'parent_project_id is a task/project-only filter',
        'parent_project_id',
      );
    }
    clauses.push('parent_project_id = ?');
    params.push(q.parent_project_id);
  }
  if (bookingFilters) {
    if (q.search.length > 0) {
      // `js_lower` (not SQL `LOWER`) on BOTH sides — see `ensureWorkEntitySchema`.
      // The JS-built pattern folds the full Unicode range, so the column must
      // fold the same way or `École` never matches the title it is stored under.
      const pattern = `%${escapeLike(q.search.toLowerCase())}%`;
      clauses.push(
        `(js_lower(title) LIKE ? ESCAPE '\\' OR js_lower(id) LIKE ? ESCAPE '\\' `
          + `OR js_lower(COALESCE(counterparty_contact_id, '')) LIKE ? ESCAPE '\\')`,
      );
      params.push(pattern, pattern, pattern);
    }
    if (q.booking_lifecycle_states.length > 0) {
      clauses.push(
        `lifecycle_state IN (${q.booking_lifecycle_states.map(() => '?').join(', ')})`,
      );
      params.push(...q.booking_lifecycle_states);
    }
  } else if ((!taskFilters && !projectFilters && !commitmentFilters && !noteFilters && q.search.length > 0) || q.booking_lifecycle_states.length > 0) {
    throw new WorkEntityValidationError(
      'search requires tasks, projects, notes, bookings or commitments; booking_lifecycle_states requires bookings',
      q.search.length > 0 ? 'search' : 'booking_lifecycle_states',
    );
  }
  if (commitmentFilters && q.search.length > 0) {
    const pattern = `%${escapeLike(q.search.toLowerCase())}%`;
    clauses.push(`(js_lower(statement) LIKE ? ESCAPE '\\' OR js_lower(id) LIKE ? ESCAPE '\\' OR js_lower(COALESCE(counterparty_contact_id, '')) LIKE ? ESCAPE '\\')`);
    params.push(pattern, pattern, pattern);
  }
  if (projectFilters && q.search.length > 0) {
    const pattern = `%${escapeLike(q.search.toLowerCase())}%`;
    clauses.push(`(js_lower(title) LIKE ? ESCAPE '\\' OR js_lower(COALESCE(description, '')) LIKE ? ESCAPE '\\')`);
    params.push(pattern, pattern);
  }
  if ((taskFilters || noteFilters) && q.search.length > 0) {
    const pattern = `%${escapeLike(q.search.toLowerCase())}%`;
    const alias = collapseDuplicates ? ` OR EXISTS (SELECT 1 FROM ${TASK_DUPLICATE_TABLE} AS pair
      JOIN ${TASK_TABLE} AS related_task ON related_task.id = pair.secondary_id
      WHERE pair.primary_id = ${TASK_TABLE}.id AND ${pairedTaskVisibility}
        AND (js_lower(related_task.title) LIKE ? ESCAPE '\\' OR js_lower(COALESCE(related_task.body, '')) LIKE ? ESCAPE '\\'))` : '';
    clauses.push(`(js_lower(title) LIKE ? ESCAPE '\\' OR js_lower(COALESCE(body, '')) LIKE ? ESCAPE '\\'${alias})`);
    params.push(pattern, pattern);
    if (collapseDuplicates) params.push(...pairedTaskParams, pattern, pattern);
  }
  if (q.task_filter !== null) {
    if (!taskFilters) throw new WorkEntityValidationError('task_filter requires tasks', 'task_filter');
    const { completion, due } = q.task_filter;
    if (completion === 'paused_repeats') {
      clauses.push('id IN (SELECT head_task_id FROM task_repeat_series WHERE paused = 1)');
    } else if (completion !== 'all') {
      clauses.push('done = ?');
      params.push(completion === 'completed' ? 1 : 0);
    }
    // ⛔ A due at UTC midnight names a DAY (`due-day.ts`). It is overdue once
    // that day is over and "today" for the whole of it — so it is compared as a
    // date, against the local dates of the filter's instants. Every other due
    // is an instant and is compared as one, exactly as before. (Live drive:
    // "due Monday" was listed overdue on Sunday evening in Pacific time.)
    const DAY = 'due_at % 86400000 = 0';
    if (completion !== 'paused_repeats' && due.kind === 'overdue') {
      clauses.push(`done = 0 AND ((${DAY} AND due_at < ?) OR (NOT ${DAY} AND due_at < ?))`);
      params.push(localDayAsDateOnly(due.before, q.time_zone), due.before);
    } else if (completion !== 'paused_repeats' && due.kind === 'range') {
      clauses.push(
        `((${DAY} AND due_at >= ? AND due_at < ?) OR (NOT ${DAY} AND due_at >= ? AND due_at < ?))`,
      );
      params.push(
        localDayAsDateOnly(due.from, q.time_zone),
        localDayAsDateOnly(due.before, q.time_zone),
        due.from,
        due.before,
      );
    }
  }
  return { sql: `WHERE ${clauses.join(' AND ')}`, params };
};

// ────────────────────────────────────────────────────────────────
// Row shapes (raw SQLite -> typed)
// ────────────────────────────────────────────────────────────────

interface SourceRowIdentityRow {
  source_id: string;
  source_record_id: string | null;
  connection_id: string | null;
  source_updated_at: number | null;
  last_seen_at: number;
  deleted_at: number | null;
  sync_state: SyncState;
  conflict_policy: ConflictPolicy;
  source_record_hash: string | null;
  source_extension_blob: string | null;
  source_version_token: string | null;
  pending_write_blob: string | null;
}

const projectSourceRowIdentity = (
  row: SourceRowIdentityRow,
): {
  source_id: string;
  source_record_id?: string;
  connection_id?: string;
  source_updated_at?: number;
  last_seen_at: number;
  deleted_at?: number;
  sync_state: SyncState;
  conflict_policy: ConflictPolicy;
  source_record_hash?: string;
  source_extension_blob?: Record<string, unknown>;
  source_version_token?: string;
  pending_write?: WorkEntityPendingWrite;
} => {
  const out: ReturnType<typeof projectSourceRowIdentity> = {
    source_id: row.source_id,
    last_seen_at: row.last_seen_at,
    sync_state: row.sync_state,
    conflict_policy: row.conflict_policy,
  };
  if (row.source_record_id !== null) out.source_record_id = row.source_record_id;
  if (row.connection_id !== null) out.connection_id = row.connection_id;
  if (row.source_updated_at !== null) out.source_updated_at = row.source_updated_at;
  if (row.deleted_at !== null) out.deleted_at = row.deleted_at;
  if (row.source_record_hash !== null) out.source_record_hash = row.source_record_hash;
  const ext = parseJsonObject(row.source_extension_blob);
  if (ext) out.source_extension_blob = ext;
  if (row.source_version_token !== null) out.source_version_token = row.source_version_token;
  const pw = parseJsonObject(row.pending_write_blob);
  if (pw) out.pending_write = pw as unknown as WorkEntityPendingWrite;
  return out;
};

/** The asset list and sphere selection share visibility and literal search. */
export const assetListWhere = (query?: WorkEntityListQuery) => {
  const norm = normalizeListQuery(query); const where = buildListWhere({ ...norm, search: '' });
  if (norm.search) {
    const term = norm.search.toLowerCase();
    where.sql += ` AND (instr(js_lower(name),?)>0 OR instr(js_lower(COALESCE(class_id,'')),?)>0`;
    where.params.push(term, term);
    if (query?.asset_parent_search) {
      where.sql += ` OR instr(js_lower(COALESCE(serial_number,'')),?)>0 OR EXISTS (
        SELECT 1 FROM json_each(data_blob,'$.anchors') AS place
        WHERE json_extract(place.value,'$.kind')='place' AND instr(js_lower(COALESCE(json_extract(place.value,'$.name'),'')),?)>0)`;
      where.params.push(term, term);
    }
    where.sql += ')';
  }
  const scope = query?.asset_class;
  if (scope !== undefined) {
    if (!scope || typeof scope.id !== 'string' || !scope.id || (scope.match !== 'only' && scope.match !== 'except')) throw new WorkEntityValidationError('invalid asset class scope', 'asset_class');
    where.sql += scope.match === 'only' ? ' AND class_id=?' : ' AND (class_id IS NULL OR class_id<>?)'; where.params.push(scope.id);
  }
  return { norm, where };
};

/** The owner's raw summary and its history stream request the same fields. */
export const assetSummaryHistoryFields = (asset: Pick<Asset, 'deleted_at' | 'sync_state' | 'status' | 'rules'>): string[] =>
  asset.deleted_at == null && ['live', 'stale_unreachable'].includes(asset.sync_state) && ['active', 'lent'].includes(asset.status)
    ? asset.rules.flatMap(rule => rule.enabled && rule.when.kind === 'objective' ? [rule.when.field] : []) : [];

const assetSummaryHistoryFieldsJson = (asset: Asset & { _kind?: unknown }): string => {
  try {
    if (Object.hasOwn(asset, '_kind') && asset._kind !== 'asset') return '[]';
    const fields = assetSummaryHistoryFields(asset);
    return fields.every(field => typeof field === 'string') ? JSON.stringify([...new Set(fields)]) : 'null';
  } catch { return 'null'; }
};

export interface AssetSummaryHistoryQuery extends Pick<WorkEntityListQuery, 'search' | 'asset_class'> {
  /** Internal selector CTEs defining asset_summary_history_members(id).
   * Membership is resolved before joining any reading histories. */
  selection?: { ctes: string; params: readonly unknown[] };
}

type AssetData = Pick<Asset, 'dates' | 'readings' | 'observations' | 'values' | 'anchors' | 'attributes' | 'settings' | 'rules' | 'field_sources' | 'automatic_updates'>;
export interface AssetRow extends SourceRowIdentityRow {
  id: string; name: string; class_id: string | null; status: Asset['status']; holder_contact: string | null;
  belongs_to: string | null; audience: Asset['audience'] | null; sphere: Asset['sphere'] | null;
  sphere_override: Asset['sphere_override'] | null; retirement: Asset['retirement'];
  document_number: string | null; serial_number: string | null; exact_address: string | null;
  data_blob: string; created_at: number; updated_at: number;
}
export const rowToAsset = (row: AssetRow): Asset => ({
  ...JSON.parse(row.data_blob) as AssetData,
  ...projectSourceRowIdentity(row), id: row.id, name: row.name, status: row.status,
  retirement: row.retirement, created_at: row.created_at, updated_at: row.updated_at,
  ...(row.class_id !== null ? { class_id: row.class_id } : {}),
  ...(row.holder_contact !== null ? { holder_contact: row.holder_contact } : {}),
  ...(row.belongs_to !== null ? { belongs_to: row.belongs_to } : {}),
  ...(row.audience != null ? { audience: row.audience } : {}),
  ...(row.sphere != null ? { sphere: row.sphere } : {}),
  ...(row.sphere_override != null ? { sphere_override: row.sphere_override } : {}),
  ...(row.document_number !== null ? { document_number: row.document_number } : {}),
  ...(row.serial_number !== null ? { serial_number: row.serial_number } : {}),
  ...(row.exact_address !== null ? { exact_address: row.exact_address } : {}),
});

/** Native decoders publish only their current batch's already parsed fields.
 * Misses, including lookahead, retain the ordinary decoder. Identical blobs and
 * columns can share fields. Each cursor captures the scope that created it. */
export const createAssetSummaryHistoryBatch = (db: Database.Database) => {
  const scope = assetSummaryFieldScopes.get(db); const owner = {};
  let pending = new Map<string, AssetSummaryFieldEntry>();
  const active = () => scope && !scope.closed && assetSummaryFieldScopes.get(db) === scope;
  return {
    add(row: AssetRow, asset: Asset) {
      if (!active() || pending.size === 200 || typeof row.data_blob !== 'string' || !row.data_blob.trimStart().startsWith('{')) return;
      const prior = pending.get(row.data_blob) ?? scope!.entries.get(row.data_blob);
      pending.set(row.data_blob, prior && prior.status === row.status && prior.sync_state === row.sync_state && prior.deleted_at === row.deleted_at
        ? prior : { status: row.status, sync_state: row.sync_state, deleted_at: row.deleted_at, fields: assetSummaryHistoryFieldsJson(asset) });
    },
    publish() {
      if (active()) {
        scope!.entries = pending; scope!.owner = owner;
        pending = new Map();
      } else {
        pending.clear();
      }
    },
    close() {
      pending.clear();
      if (scope?.owner === owner) { scope.entries.clear(); scope.owner = undefined; }
    },
  };
};

interface TaskRow extends SourceRowIdentityRow {
  id: string;
  title: string;
  body: string | null;
  done: number;
  due_at: number | null;
  priority: TaskPriority | null;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
  assigned_contact_id: string | null;
  parent_calendar_event_id: string | null;
  linked_mail_thread_id: string | null;
  parent_project_id: string | null;
  held_project_title?: string | null;
  blocks_task_ids: string;
  checklist: string | null;
  event_deadline: string | null;
  calendar_follow_up: string | null;
  pursuit_ids?: string | null;
  state: string | null;
  progress: number | null;
}

const rowToTask = (row: TaskRow): Task => {
  const t: Task = {
    id: row.id,
    title: row.title,
    done: intToBool(row.done),
    created_at: row.created_at,
    updated_at: row.updated_at,
    blocks_task_ids: parseStringArray(row.blocks_task_ids),
    ...projectSourceRowIdentity(row),
  };
  if (row.body !== null) t.body = row.body;
  if (row.checklist != null) t.checklist = JSON.parse(row.checklist) as TaskChecklist;
  if (row.event_deadline != null) t.event_deadline = JSON.parse(row.event_deadline) as TaskEventDeadline;
  if (row.calendar_follow_up != null) t.calendar_follow_up = (JSON.parse(row.calendar_follow_up) as StoredCalendarFollowUp).event;
  if (row.due_at !== null) t.due_at = row.due_at;
  if (row.priority !== null) t.priority = row.priority;
  if (row.completed_at !== null) t.completed_at = row.completed_at;
  if (row.assigned_contact_id !== null) t.assigned_contact_id = row.assigned_contact_id;
  if (row.parent_calendar_event_id !== null)
    t.parent_calendar_event_id = row.parent_calendar_event_id;
  if (row.linked_mail_thread_id !== null) t.linked_mail_thread_id = row.linked_mail_thread_id;
  if (row.parent_project_id !== null) t.parent_project_id = row.parent_project_id;
  if (row.parent_project_id !== null && row.held_project_title != null) {
    t.project_work_hold = { project_id: row.parent_project_id, title: row.held_project_title };
  }
  if (row.pursuit_ids != null) { const ids = parseStringArray(row.pursuit_ids); if (ids.length) t.pursuit_ids = ids; }
  if (row.state !== null) t.state = row.state;
  if (row.progress !== null) t.progress = row.progress;
  return t;
};

interface NoteRow extends SourceRowIdentityRow {
  id: string;
  title: string | null;
  body: string;
  created_at: number;
  updated_at: number;
  last_user_action_at: number;
  related_contact_ids: string;
  related_calendar_event_ids: string;
  related_mail_thread_ids: string;
  related_project_ids: string;
}

const rowToNote = (row: NoteRow): Note => {
  const n: Note = {
    id: row.id,
    body: row.body,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_user_action_at: row.last_user_action_at,
    related_contact_ids: parseStringArray(row.related_contact_ids),
    related_calendar_event_ids: parseStringArray(row.related_calendar_event_ids),
    related_mail_thread_ids: parseStringArray(row.related_mail_thread_ids),
    related_project_ids: parseStringArray(row.related_project_ids),
    ...projectSourceRowIdentity(row),
  };
  if (row.title !== null) n.title = row.title;
  return n;
};

interface CommitmentRow extends SourceRowIdentityRow {
  id: string;
  direction: CommitmentDirection;
  statement: string;
  promised_at: number;
  promised_for_at: number | null;
  lifecycle_state: CommitmentLifecycleState;
  due_status: CommitmentDueStatus;
  expiry_policy: CommitmentExpiryPolicy;
  state_changed_at: number;
  lifecycle_changed_at: number;
  due_status_changed_at: number;
  derivation: CommitmentDerivation;
  derivation_confidence: number | null;
  monetary_amount: string | null;
  monetary_currency: string | null;
  counterparty_contact_id: string | null;
  derived_from_mail_thread_id: string | null;
  derived_from_meeting_id: string | null;
  blocks_task_ids: string;
  blocks_project_ids: string;
  evidence_blob: string | null;
  created_at: number;
  updated_at: number;
}

const rowToCommitment = (row: CommitmentRow): Commitment => {
  const c: Commitment = {
    id: row.id,
    direction: row.direction,
    statement: row.statement,
    promised_at: row.promised_at,
    lifecycle_state: row.lifecycle_state,
    due_status: row.due_status,
    expiry_policy: row.expiry_policy,
    created_at: row.created_at,
    updated_at: row.updated_at,
    state_changed_at: row.state_changed_at,
    lifecycle_changed_at: row.lifecycle_changed_at,
    due_status_changed_at: row.due_status_changed_at,
    derivation: row.derivation,
    blocks_task_ids: parseStringArray(row.blocks_task_ids),
    blocks_project_ids: parseStringArray(row.blocks_project_ids),
    ...projectSourceRowIdentity(row),
  };
  if (row.promised_for_at !== null) c.promised_for_at = row.promised_for_at;
  if (row.derivation_confidence !== null) c.derivation_confidence = row.derivation_confidence;
  if (row.monetary_amount !== null && row.monetary_currency !== null) {
    c.monetary_value = { amount: row.monetary_amount, currency: row.monetary_currency };
  }
  if (row.counterparty_contact_id !== null) c.counterparty_contact_id = row.counterparty_contact_id;
  if (row.derived_from_mail_thread_id !== null)
    c.derived_from_mail_thread_id = row.derived_from_mail_thread_id;
  if (row.derived_from_meeting_id !== null)
    c.derived_from_meeting_id = row.derived_from_meeting_id;
  if (row.evidence_blob !== null) {
    c.evidence_blob = JSON.parse(row.evidence_blob) as CommitmentEvidenceEntry[];
  }
  return c;
};

interface ProjectRow extends SourceRowIdentityRow {
  id: string;
  title: string;
  description: string | null;
  state: ProjectState;
  work_hold_at: number | null;
  created_at: number;
  updated_at: number;
  target_completion_at: number | null;
  time_budget_minutes: number | null;
  last_activity_at: number;
  related_contact_ids: string;
  parent_project_id: string | null;
}

const rowToProject = (row: ProjectRow): Project => {
  const p: Project = {
    id: row.id,
    title: row.title,
    state: row.state,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_activity_at: row.last_activity_at,
    related_contact_ids: parseStringArray(row.related_contact_ids),
    ...projectSourceRowIdentity(row),
  };
  if (row.description !== null) p.description = row.description;
  if (row.work_hold_at != null) p.work_hold_at = row.work_hold_at;
  if (row.target_completion_at !== null) p.target_completion_at = row.target_completion_at;
  if (row.time_budget_minutes != null) p.time_budget_minutes = row.time_budget_minutes;
  if (row.parent_project_id !== null) p.parent_project_id = row.parent_project_id;
  return p;
};

/** Run after both schemas are ready so existing confirmed bookings count immediately. */
export const backfillReceptionBookingLinkAssociations = (db: Database.Database): void => {
  db.exec(`
    UPDATE ${BOOKING_TABLE} AS booking
       SET reception_endpoint_id = submission.endpoint_id
      FROM reception_form_submission AS submission
     WHERE booking.reception_endpoint_id IS NULL
       AND booking.reception_record_id = submission.submission_id
       AND submission.slot_start_at IS NOT NULL
  `);
};

interface BookingRow extends SourceRowIdentityRow {
  id: string;
  title: string;
  lifecycle_state: BookingLifecycleState;
  state_changed_at: number;
  created_at: number;
  updated_at: number;
  slot_start_at: number | null;
  slot_end_at: number | null;
  monetary_amount: string | null;
  monetary_currency: string | null;
  counterparty_contact_id: string | null;
  reception_record_id: string | null;
  reception_endpoint_id: string | null;
}

const rowToBooking = (row: BookingRow): Booking => {
  const b: Booking = {
    id: row.id,
    title: row.title,
    lifecycle_state: row.lifecycle_state,
    created_at: row.created_at,
    updated_at: row.updated_at,
    state_changed_at: row.state_changed_at,
    ...projectSourceRowIdentity(row),
  };
  // Both-or-neither, mirroring the table CHECK. Emitted as a pair so a
  // consumer never has to reason about a start with no end.
  if (row.slot_start_at !== null && row.slot_end_at !== null) {
    b.slot_start_at = row.slot_start_at;
    b.slot_end_at = row.slot_end_at;
  }
  // Both-or-neither, mirroring the table CHECK — a half-populated pair
  // would otherwise surface as a MonetaryValue with an empty currency.
  if (row.monetary_amount !== null && row.monetary_currency !== null) {
    b.monetary_value = { amount: row.monetary_amount, currency: row.monetary_currency };
  }
  if (row.counterparty_contact_id !== null) b.counterparty_contact_id = row.counterparty_contact_id;
  if (row.reception_record_id !== null) b.reception_record_id = row.reception_record_id;
  return b;
};

// ────────────────────────────────────────────────────────────────
// Source registry
// ────────────────────────────────────────────────────────────────

interface SourceRegistryRow {
  id: string;
  top_tier_kind: SourceTopTierKind;
  source_kind: SourceKind;
  source_label: string;
  write_capable: number;
  schema_extension_blob: string | null;
  registered_at: number;
  config_blob: string | null;
  sync_posture: string;
}

/** Coerce a persisted `sync_posture` cell to a valid posture, defaulting
 *  `records` for a null / legacy / invalid value (the store-side
 *  `undefined → records` half of the D-192 P-1 optional-field contract). */
const coerceSourceSyncPosture = (v: unknown): SourceSyncPosture =>
  isSourceSyncPosture(v) ? v : 'records';

const rowToSourceRegistration = (row: SourceRegistryRow): SourceRegistration => {
  const reg: SourceRegistration = {
    id: row.id,
    top_tier_kind: row.top_tier_kind,
    source_kind: row.source_kind,
    sync_posture: coerceSourceSyncPosture(row.sync_posture),
    source_label: row.source_label,
    write_capable: intToBool(row.write_capable),
    registered_at: row.registered_at,
  };
  const ext = parseJsonObject(row.schema_extension_blob);
  if (ext) reg.schema_extension_blob = ext;
  const cfg = parseJsonObject(row.config_blob);
  if (cfg) reg.config_blob = cfg;
  return reg;
};

// ────────────────────────────────────────────────────────────────
// Per-kind validators
// ────────────────────────────────────────────────────────────────

const validateText = (
  field: string,
  v: string | undefined,
  max: number,
  required: boolean,
): void => {
  if (v === undefined || v === null) {
    if (required) {
      throw new WorkEntityValidationError(`${field} is required`, field);
    }
    return;
  }
  if (typeof v !== 'string') {
    throw new WorkEntityValidationError(`${field} must be a string`, field);
  }
  if (required && v.length === 0) {
    throw new WorkEntityValidationError(`${field} is required`, field);
  }
  if (v.length > max) {
    throw new WorkEntityValidationError(
      `${field} exceeds max length ${max}`,
      field,
    );
  }
};

/** ⛔ A DATE IS EPOCH MS. A date stored as text reads as `NaN` to every sweep
 *  and comparison — a commitment promised as text never came due, never
 *  reminded, never escalated, while every list rendered it correctly with
 *  `new Date(text)`. Converting text is the caller's side (`dateInputMs` in
 *  `work-entity-ingredients.ts`, `coerceDateMs` for vendor rows); the store
 *  only refuses. `null` clears the date; absent leaves it as it is. */
const validateDateField = (field: string, value: unknown): void => {
  if (value === undefined || value === null) return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new WorkEntityValidationError(`${field} must be a finite number`, field);
  }
};

const validateTaskInput = (input: TaskWriteInput): void => {
  validateText('title', input.title, TASK_TITLE_MAX, true);
  if (input.priority !== undefined && !TASK_PRIORITY_SET.has(input.priority)) {
    throw unknownWord('priority', input.priority, TASK_PRIORITY_SET);
  }
  if (input.due_at !== undefined && !Number.isFinite(input.due_at)) {
    throw new WorkEntityValidationError('due_at must be a finite number', 'due_at');
  }
  if (input.completed_at !== undefined && !Number.isFinite(input.completed_at)) {
    throw new WorkEntityValidationError(
      'completed_at must be a finite number',
      'completed_at',
    );
  }
  // D-179 fork (a) — free-form state (bounded, non-empty) + integer
  // 0–100 progress. No enum, no transition validation by design.
  if (input.state !== undefined) {
    validateText('state', input.state, TASK_STATE_MAX, true);
  }
  if (input.progress !== undefined) {
    if (!Number.isInteger(input.progress) || input.progress < 0 || input.progress > 100) {
      throw new WorkEntityValidationError(
        'progress must be an integer between 0 and 100',
        'progress',
      );
    }
  }
};

const validateNoteInput = (input: NoteWriteInput): void => {
  // `body` must be present but MAY be the empty string: a D-192 P6
  // source-mirrored note never carries complete remote content in the
  // canonical long-body column (the bounded excerpt rides the preview
  // lane in `source_extension_blob`), so the sync fold writes `''`.
  // The non-empty requirement for USER note writes lives in the
  // note-create/update dispatchers (the commitment precedent: shape at
  // the storage layer, semantics at the ingredient layer).
  if ((input.body as string | undefined) === undefined || input.body === null) {
    throw new WorkEntityValidationError('body is required', 'body');
  }
  validateText('body', input.body, Number.MAX_SAFE_INTEGER, false);
  if (input.title !== undefined) {
    validateText('title', input.title, NOTE_TITLE_MAX, false);
  }
};

/** Membership-only validation at PA1 — the lifecycle × due_status
 *  transition table from § A.1.3 is enforced by PA3's kernel CRUD
 *  ingredients (`commitment-fulfill` / `commitment-cancel` /
 *  `commitment-update`), not at the raw storage layer. PA1's
 *  `writeCommitment` is the lowest-level upsert so reconcilers +
 *  test fixtures can populate any valid enum tuple; user-facing
 *  state moves go through the ingredient layer with transition
 *  validation on top. */
/** A booking's counterparty must be an OPAQUE identifier, never the visitor's
 *  address or name.
 *
 *  🔴 Booking-specific ON PURPOSE. `counterparty_contact_id` is shared across
 *  work-entity kinds and `commitment` legitimately keys on an email — so this
 *  cannot move to a column-wide fence. What makes booking different is
 *  `getBookingHistory`: it echoes this value back and renders history to the
 *  owner on the approval, managed-reschedule and detail surfaces, so whatever
 *  lands here becomes part of a privacy-minimal response.
 *
 *  ⛔ The invariant already existed, enforced at ONE call site: the reception
 *  mint deliberately refuses `projectContact`'s `?? email` fallback
 *  (`reception-booking-mint.ts:75-83`). But the kernel `booking-create` /
 *  `booking-update` ingredients pass a caller-supplied value straight through,
 *  so a recipe or a granted agent could put an email in the column and every
 *  later history response would carry it. Enforce at the column, not at the one
 *  writer that happens to get it right. */
const BOOKING_CONTACT_ID_REGEX = /^[A-Za-z0-9._:-]{1,256}$/;

const validateBookingInput = (input: BookingWriteInput): void => {
  validateText('title', input.title, BOOKING_TITLE_MAX, true);
  validateDateField('slot_start_at', input.slot_start_at);
  validateDateField('slot_end_at', input.slot_end_at);
  if (
    input.counterparty_contact_id !== undefined
    && !BOOKING_CONTACT_ID_REGEX.test(input.counterparty_contact_id)
  ) {
    throw new WorkEntityValidationError(
      'counterparty_contact_id must be an opaque identifier '
        + '([A-Za-z0-9._:-], 1-256 chars) — a booking counterparty is resolved '
        + 'through the contact store, never carried as an address or a name',
      'counterparty_contact_id',
    );
  }
  if (
    input.lifecycle_state !== undefined
    && !BOOKING_LIFECYCLE_STATE_SET.has(input.lifecycle_state)
  ) {
    throw unknownWord('lifecycle_state', input.lifecycle_state, BOOKING_LIFECYCLE_STATE_SET);
  }
  // Same money contract as `commitment` — one nullable value object,
  // both halves or neither, enforced again by the table CHECK. Reusing
  // the COMMITMENT_* regexes deliberately: they encode the format, not
  // the entity, and a second copy would be a second thing to drift.
  if (input.monetary_value !== undefined) {
    const { amount, currency } = input.monetary_value;
    if (typeof amount !== 'string' || !COMMITMENT_AMOUNT_REGEX.test(amount)) {
      throw new WorkEntityValidationError(
        'monetary_value.amount must be a decimal string at scale 2',
        'monetary_value.amount',
      );
    }
    if (typeof currency !== 'string' || !COMMITMENT_CURRENCY_REGEX.test(currency)) {
      throw new WorkEntityValidationError(
        'monetary_value.currency must be a 3-letter ISO 4217 code',
        'monetary_value.currency',
      );
    }
  }
};

const validateCommitmentInput = (input: CommitmentWriteInput): void => {
  validateDateField('promised_at', input.promised_at);
  validateDateField('promised_for_at', input.promised_for_at);
  if (!COMMITMENT_DIRECTION_SET.has(input.direction)) {
    throw unknownWord('direction', input.direction, COMMITMENT_DIRECTION_SET);
  }
  validateText('statement', input.statement, COMMITMENT_STATEMENT_MAX, true);
  if (
    input.lifecycle_state !== undefined
    && !COMMITMENT_LIFECYCLE_STATE_SET.has(input.lifecycle_state)
  ) {
    throw unknownWord('lifecycle_state', input.lifecycle_state, COMMITMENT_LIFECYCLE_STATE_SET);
  }
  if (
    input.due_status !== undefined
    && !COMMITMENT_DUE_STATUS_SET.has(input.due_status)
  ) {
    throw unknownWord('due_status', input.due_status, COMMITMENT_DUE_STATUS_SET);
  }
  if (
    input.expiry_policy !== undefined
    && !COMMITMENT_EXPIRY_POLICY_SET.has(input.expiry_policy)
  ) {
    throw unknownWord('expiry_policy', input.expiry_policy, COMMITMENT_EXPIRY_POLICY_SET);
  }
  if (!COMMITMENT_DERIVATION_SET.has(input.derivation)) {
    throw unknownWord('derivation', input.derivation, COMMITMENT_DERIVATION_SET);
  }
  if (
    input.derivation_confidence !== undefined
    && (input.derivation_confidence < 0 || input.derivation_confidence > 1)
  ) {
    throw new WorkEntityValidationError(
      'derivation_confidence must be in [0, 1]',
      'derivation_confidence',
    );
  }
  if (input.monetary_value !== undefined) {
    const { amount, currency } = input.monetary_value;
    if (typeof amount !== 'string' || !COMMITMENT_AMOUNT_REGEX.test(amount)) {
      throw new WorkEntityValidationError(
        'monetary_value.amount must be a decimal string at scale 2',
        'monetary_value.amount',
      );
    }
    if (typeof currency !== 'string' || !COMMITMENT_CURRENCY_REGEX.test(currency)) {
      throw new WorkEntityValidationError(
        'monetary_value.currency must be a 3-letter ISO 4217 code',
        'monetary_value.currency',
      );
    }
  }
  // D-192 F1 — evidence is capture-owned + fail-closed: a present blob
  // must be a NON-EMPTY array of registered-kind entries (invariant 1:
  // no evidence, no commitment — an empty array is a producer bug, not
  // an evidence-less write, which simply omits the field) and its
  // serialized form must fit the cap (over-cap REFUSES — clipped
  // evidence is not the as-was value).
  if (input.evidence_blob !== undefined) {
    if (!Array.isArray(input.evidence_blob) || input.evidence_blob.length === 0) {
      throw new WorkEntityValidationError(
        'evidence_blob must be a non-empty array when present',
        'evidence_blob',
      );
    }
    for (const [i, entry] of input.evidence_blob.entries()) {
      if (!COMMITMENT_EVIDENCE_KIND_SET.has(entry.kind)) {
        throw unknownWord('evidence kind', entry.kind, COMMITMENT_EVIDENCE_KIND_SET, `evidence_blob[${i}].kind`);
      }
      // Common fields on every family (`CommitmentEvidenceBase`).
      if (typeof entry.full_target_id !== 'string' || entry.full_target_id.length === 0) {
        throw new WorkEntityValidationError(
          'evidence entries must carry a non-empty full_target_id',
          `evidence_blob[${i}].full_target_id`,
        );
      }
      if (typeof entry.captured_at !== 'number' || !Number.isFinite(entry.captured_at)) {
        throw new WorkEntityValidationError(
          'evidence entries must carry a captured_at timestamp',
          `evidence_blob[${i}].captured_at`,
        );
      }
      // Per-family shape (the `kind`-discriminated union). `crm_field`
      // carries the field/value diff; `mail` carries the extraction's
      // source family + actor + bounded paraphrase + confidence.
      if (entry.kind === 'crm_field') {
        if (typeof entry.field !== 'string' || entry.field.length === 0) {
          throw new WorkEntityValidationError(
            'crm_field evidence entries must carry a non-empty field key',
            `evidence_blob[${i}].field`,
          );
        }
        if (typeof entry.value !== 'string' || entry.value.length === 0) {
          throw new WorkEntityValidationError(
            'crm_field evidence entries must carry the non-empty as-was value',
            `evidence_blob[${i}].value`,
          );
        }
      } else if (entry.kind === 'mail') {
        // `mail` — the email flagship's extracted-promise snapshot.
        if (!COMMITMENT_MAIL_EVIDENCE_SOURCE_SET.has(entry.source)) {
          throw new WorkEntityValidationError(
            `mail evidence entries must carry a known source family (got '${String(entry.source)}')`,
            `evidence_blob[${i}].source`,
          );
        }
        // Lightweight actor-email shape guard (a body-shaped string must
        // not ride this slot). The producer-side `CommitmentTrackerSchema`
        // applies the strict RFC-shaped check before the funnel ever
        // reaches here; the store only needs the coarse guard.
        if (
          typeof entry.actor_email !== 'string' ||
          entry.actor_email.length < 3 ||
          entry.actor_email.length > 254 ||
          !entry.actor_email.includes('@') ||
          /\s/.test(entry.actor_email)
        ) {
          throw new WorkEntityValidationError(
            'mail evidence entries must carry a non-empty actor_email (email-shaped, no whitespace)',
            `evidence_blob[${i}].actor_email`,
          );
        }
        if (
          typeof entry.snippet !== 'string' ||
          entry.snippet.length === 0 ||
          entry.snippet.length > COMMITMENT_MAIL_EVIDENCE_SNIPPET_MAX
        ) {
          throw new WorkEntityValidationError(
            `mail evidence entries must carry a non-empty snippet ≤ ${COMMITMENT_MAIL_EVIDENCE_SNIPPET_MAX} chars`,
            `evidence_blob[${i}].snippet`,
          );
        }
        if (
          typeof entry.confidence !== 'number' ||
          !Number.isFinite(entry.confidence) ||
          entry.confidence < 0 ||
          entry.confidence > 1
        ) {
          throw new WorkEntityValidationError(
            'mail evidence entries must carry a confidence in [0, 1]',
            `evidence_blob[${i}].confidence`,
          );
        }
        if (typeof entry.source_at !== 'number' || !Number.isFinite(entry.source_at)) {
          throw new WorkEntityValidationError(
            'mail evidence entries must carry a source_at timestamp',
            `evidence_blob[${i}].source_at`,
          );
        }
      } else {
        // `message` — the messenger flagship's matched-message snapshot
        // (kinds-taxonomy § 3a). `vendor` + `actor_platform_id` are the
        // `(vendor, platform_id)` linker key; `actor_contact_id`,
        // `confidence`, and the base `vendor_url` permalink are optional.
        if (typeof entry.vendor !== 'string' || entry.vendor.length === 0) {
          throw new WorkEntityValidationError(
            'message evidence entries must carry a non-empty vendor',
            `evidence_blob[${i}].vendor`,
          );
        }
        if (
          typeof entry.actor_platform_id !== 'string' ||
          entry.actor_platform_id.length === 0
        ) {
          throw new WorkEntityValidationError(
            'message evidence entries must carry a non-empty actor_platform_id',
            `evidence_blob[${i}].actor_platform_id`,
          );
        }
        if (
          entry.actor_contact_id !== undefined &&
          (typeof entry.actor_contact_id !== 'string' || entry.actor_contact_id.length === 0)
        ) {
          throw new WorkEntityValidationError(
            'message evidence actor_contact_id must be a non-empty string when present',
            `evidence_blob[${i}].actor_contact_id`,
          );
        }
        if (
          typeof entry.snippet !== 'string' ||
          entry.snippet.length === 0 ||
          entry.snippet.length > COMMITMENT_MESSAGE_EVIDENCE_SNIPPET_MAX
        ) {
          throw new WorkEntityValidationError(
            `message evidence entries must carry a non-empty snippet ≤ ${COMMITMENT_MESSAGE_EVIDENCE_SNIPPET_MAX} chars`,
            `evidence_blob[${i}].snippet`,
          );
        }
        if (typeof entry.sent_at !== 'number' || !Number.isFinite(entry.sent_at)) {
          throw new WorkEntityValidationError(
            'message evidence entries must carry a sent_at timestamp',
            `evidence_blob[${i}].sent_at`,
          );
        }
        if (
          entry.confidence !== undefined &&
          (typeof entry.confidence !== 'number' ||
            !Number.isFinite(entry.confidence) ||
            entry.confidence < 0 ||
            entry.confidence > 1)
        ) {
          throw new WorkEntityValidationError(
            'message evidence confidence must be a number in [0, 1] when present',
            `evidence_blob[${i}].confidence`,
          );
        }
      }
    }
    const bytes = Buffer.byteLength(JSON.stringify(input.evidence_blob), 'utf8');
    if (bytes > COMMITMENT_EVIDENCE_BLOB_MAX_BYTES) {
      throw new WorkEntityValidationError(
        `evidence_blob serializes to ${bytes} bytes — cap is ${COMMITMENT_EVIDENCE_BLOB_MAX_BYTES}`,
        'evidence_blob',
      );
    }
  }
};

const validateProjectInput = (input: ProjectWriteInput): void => {
  validateText('title', input.title, PROJECT_TITLE_MAX, true);
  validateDateField('target_completion_at', input.target_completion_at);
  if (input.time_budget_minutes != null
    && (!Number.isSafeInteger(input.time_budget_minutes) || input.time_budget_minutes < 1)) {
    throw new WorkEntityValidationError('Choose a positive time budget in whole minutes.', 'time_budget_minutes');
  }
  if (input.state !== undefined && !PROJECT_STATE_SET.has(input.state)) {
    throw unknownWord('state', input.state, PROJECT_STATE_SET);
  }
};

// ────────────────────────────────────────────────────────────────
// Project hierarchy depth check (§ A.1.4 cap)
// ────────────────────────────────────────────────────────────────

const checkProjectHierarchyDepth = (
  db: Database.Database,
  parent_project_id: string,
  selfId?: string,
): void => {
  let cursor: string | null = parent_project_id;
  let depth = 1;
  const seen = new Set<string>();
  while (cursor) {
    if (selfId && cursor === selfId) {
      throw new WorkEntityValidationError(
        'project hierarchy contains a cycle',
        'parent_project_id',
      );
    }
    if (seen.has(cursor)) {
      throw new WorkEntityValidationError(
        'project hierarchy contains a cycle',
        'parent_project_id',
      );
    }
    seen.add(cursor);
    if (depth >= PROJECT_HIERARCHY_MAX_DEPTH) {
      throw new WorkEntityValidationError(
        `project hierarchy exceeds depth ${PROJECT_HIERARCHY_MAX_DEPTH}`,
        'parent_project_id',
      );
    }
    const next = db
      .prepare(`SELECT parent_project_id FROM ${PROJECT_TABLE} WHERE id = ?`)
      .get(cursor) as { parent_project_id: string | null } | undefined;
    if (!next) break;
    cursor = next.parent_project_id;
    depth += 1;
  }
};

// ────────────────────────────────────────────────────────────────
// Store factory
// ────────────────────────────────────────────────────────────────

interface WorkEntityStoreInternal {
  sourceExists(source_id: string): boolean;
  sourceTopTierKind(source_id: string): SourceTopTierKind | null;
}

export interface WorkEntityStore {
  writeAsset(input: AssetWriteInput, now?: number, options?: AssetWriteOptions): Asset;
  /** Run `write`, then roll back everything it wrote: what a write would do, or why
   * it would be refused, with nothing written. */
  dryRun<T>(write: () => T): T;
  recordAttributeReading(input: AssetAttributeReadingCommand, source: AssetWriteSource, now?: number,
    claim?: (asset: Asset, replay: boolean) => void): Asset;
  addAssetEvidence(input: AssetAddEvidenceCommand, retainAttachment: (assetId: string) => AssetEvidence, now?: number): Asset;
  ensureAsset(input: AssetWriteInput & { id: string }, now?: number): { asset: Asset; created: boolean };
  readAsset(id: string): Asset | null;
  /** Raw point-read equivalents, including deleted/unavailable rows and explicit
   * null misses. SQL batches contain at most 200 IDs. Returns undefined for
   * customized point readers so callers can retain their behavior and read order. */
  readAssets(ids: readonly string[]): Map<string, Asset | null> | undefined;
  readAssetEffective(id: string, canReadParent?: (parent: Asset) => boolean): Asset | null;
  /** Bulk owner projection, equivalent to readAssetEffective with default parent
   * access. Scoped readers must keep supplying their parent predicate above.
   * Raw scan rows may be reused within the same synchronous owner read only. */
  readAssetsEffective(ids: readonly string[], scanned?: readonly Asset[]): Map<string, Asset>;
  /** True only while both owner projection readers retain their native behavior. */
  hasDefaultAssetProjection(): boolean;
  listAssets(query?: WorkEntityListQuery): Asset[];
  /** Visible assets with open loans, in return-date order with undated loans last. */
  listAssetIdsOnLoan(query?: Pick<WorkEntityListQuery, 'search' | 'asset_class'>): string[];
  /** Lazy raw attention candidates in ordinary list order, grouped by 200.
   * Consume synchronously and close before awaiting; false requests scan fallback.
   * Replacement listByKind implementations retain their existing scan. */
  assetCandidates(query?: Pick<WorkEntityListQuery, 'search' | 'asset_class'>): Generator<{ assets: Asset[] }, boolean, void> | undefined;
  listAssetChildren(id: string): Asset[];
  /** 2026-12-06 (D-342 §35, §37) — the live tasks for any of these pursuits (`pursuit_ids`), done or not, the latest
   *  changed first. */
  listPursuitTasks(ids: readonly string[]): Task[];
  countAssets(query?: WorkEntityListQuery): number;
  /** D-325 §15.7 amendment — the assets whose reminders reach the household: those
   *  the asset list shows whose audience is `household`, their own or else a live
   *  parent's (as `readAssetEffective` inherits it), and that are active or lent (as
   *  the reminder service sends). By name: the first `limit`, and how many in all.
   *  Optional so a test double need not carry it; the store this server builds does. */
  listHouseholdAssets?(limit: number): { assets: Array<{ id: string; name: string }>; total: number };
  /** The assets the asset list shows that name a holder or are out on loan, newest-updated
   *  first, at most `limit`: what `work.search` matches a holder's or a borrower's name
   *  against, since a name is never indexed. Optional so a test double need not carry it;
   *  the store this server builds does. */
  listAssetsWithHolder?(limit: number): Asset[];
  /** What is kept beside an asset's own fields and `work.read` tells with them: the loan it is
   *  out on (its own, or that of the kit it went out with), and its recorded services, newest
   *  first, with what they cost in all. Optional as above. */
  assetLoan?(asset: Pick<Asset, 'id' | 'created_at'>): AssetLoanNow | undefined;
  assetServices?(id: string, latest: number): AssetServices | undefined;
  deleteAsset(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  walkByAssetId(after_id: string, batch_size: number): Asset[];
  /** ID-ordered active/lent assets with an assigned class, using the ordinary
   * walk's deleted and sync-state visibility. Reads fresh candidates per call. */
  walkAssetsForClassUpdates(after_id: string, batch_size: number): Asset[];
  /** Hydrate only active source observations. The cursor retains the ordinary
   * walk's page boundary so later pages are read after any annotation await.
   * Binding availability is checked separately and can change during a page. */
  walkAssetsForEvidenceRefresh(after_id: string, batch_size: number): { assets: Asset[]; cursor: string };
  bindAssetObservations(binding: AssetObservationBinding): void;
  /** P33 merge — the duplicate's observation bindings and reading history move to
   * the kept asset (whose own binding for the same feed wins). Not a reassignment
   * a caller may make: the merge has already retired the duplicate. */
  moveAssetObservations(from_id: string, to_id: string): void;
  /** Stable actor/source order also determines the first matching binding. */
  listAssetObservationBindings(asset_id: string): AssetObservationBinding[];
  /** Bounded equivalent of the individual binding reads, including empty lists.
   * Callers must discard prefetched bindings when yielding to an owner edit. */
  listAssetObservationBindingsForAssets(asset_ids: readonly string[]): Map<string, AssetObservationBinding[]>;
  allowAssetAutomaticUpdates(input: { id: string; path: string;
    expected: { value: AssetReading | AssetCondition | null; source: Asset['field_sources'][string] } }, now?: number): Asset;
  assetObservationHandoffs(asset_id: string, limit?: number): Array<{ id: string; path: string; at: number;
    value: AssetReading | AssetCondition | null; source: Asset['field_sources'][string] }>;
  writeAssetObservations(input: { binding_id: string; actor_ref: string; recipe_hash?: string;
    readings?: Record<string, AssetReading>; observations?: Record<string, Omit<AssetCondition, 'source'>> }, now?: number, runId?: string): { asset: Asset; changed_fields: string[]; prior?: Asset };
  /** Newest first, at most `limit`; with `since`, only samples as of it or later (D-339 slice 7b: a
   * page's 30 days, read by the primary key's range, however often its source writes). */
  assetReadingHistory(asset_id: string, field: string, limit?: number, since?: number): AssetReading[];
  /** Fresh histories for distinct asset/field pairs, including empty results.
   * Each pair keeps the individual read's newest-first order and limit. */
  assetReadingHistories(requests: readonly { asset_id: string; field: string }[], limit?: number): Map<string, Map<string, AssetReading[]>>;
  /** Scope a synchronous, replayable native owner list read to one lazy history
   * cursor. The callback must reset its selection state on entry: a cleanup
   * failure replays it with ordinary history reads. Nothing crosses an await. */
  withAssetReadingHistories<T>(query: AssetSummaryHistoryQuery, read: () => T): T;
  /** Latest actual sample known at an owner action, independent of retention
   * windows used by trend queries. Never substitutes a later reading. */
  assetReadingAt(asset_id: string, field: string, at: number): AssetReading | null;
  readingCorrections: Pick<ReturnType<typeof createAssetReadingHistory>, 'list' | 'review' | 'apply'>;
  pendingAssetRetirements(): Array<{ asset_id: string; status: Asset['status']; created_at: number }>;
  acknowledgeAssetRetirement(asset_id: string): void;
  /** Metadata-only relationship aggregate for one resolved contact. The caller
   * supplies the stable contact id when resolved plus the complete merge/alias address set;
   * storage matches both key spaces because legacy/native task rows use email,
   * while bookings require the opaque id and project arrays may contain either.
   * Disabled, deleted, tombstoned, and orphaned rows follow ordinary list-read
   * visibility. No row bodies or titles leave this boundary. */
  summarizeContactRelationships(input: {
    contact_id?: string;
    emails: readonly string[];
  }): WorkEntityContactRelationshipSummary;
  // ── tasks ──────────────────────────────────────────────────────
  listBodyLinkOwners(query: WorkBodyLinkQuery): Array<{ kind: 'task' | 'note'; id: string }>;
  listDeletedWork(before: DeletedWorkCursor | undefined, limit: number): DeletedWorkPage;
  moveWorkToDeleted(kind: DeletedWorkKind, id: string, version: NonNullable<WorkEntityDeleteRpcRequest['recoverable']>,
    now?: number): Extract<WorkEntity, { _kind: DeletedWorkKind }> | null;
  restoreDeletedWork(request: DeletedWorkRestoreRequest, now?: number): {
    entity: Extract<WorkEntity, { _kind: DeletedWorkKind }>;
    prior: Extract<WorkEntity, { _kind: DeletedWorkKind }>;
  } | null;
  writeTask(input: TaskWriteInput, now?: number): Task;
  listTaskEventDeadlines(after: string, limit: number): Task[];
  listCalendarFollowUps(current: StoredCalendarFollowUp, limit: number, offset: number): CalendarFollowUpTask[];
  calendarMeetingNotes: ReturnType<typeof createCalendarMeetingNoteLinks>;
  reconcileTaskEventDeadline(expected: Task, status: TaskEventDeadline['status'], dueAt: number | undefined, now?: number): { before: Task; task: Task } | null;
  setTaskChecklistChecked(input: TaskChecklistSetCheckedRequest, now?: number): { before: Task; task: Task };
  taskRepeats: TaskRepeatStore;
  /** Atomic create-if-absent for a caller-derived stable local task id. The
   * existing row is returned unchanged; callers verify their idempotency
   * marker before treating it as the same logical task. */
  ensureTask(
    input: TaskWriteInput & { id: string },
    now?: number,
  ): { task: Task; created: boolean };
  readTask(id: string): Task | null;
  taskDuplicates: ReturnType<typeof createTaskDuplicateStore>;
  listTasks(query?: WorkEntityListQuery): Task[];
  listLocalTaskDependents(projectId: string, taskId: string): Task[];
  writeTaskDeadlineReview(prepare: () => Array<{ before: Task; input: TaskWriteInput }>, now?: number):
    Array<{ before: Task; after: Task }>;
  findTask(predicate: (t: Task) => boolean, query?: WorkEntityListQuery): Task | null;
  deleteTask(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  countTasks(query?: WorkEntityListQuery): number;
  /** D-145 PA9 — monotonic id-cursor walk over live + stale_unreachable
   *  tasks for the `task_duplicate_candidate` housekeeping producer's
   *  walker. Tombstoned + orphan rows are excluded (mirrors
   *  `listTasks`'s default `sync_states` filter). Order is `id ASC` so
   *  the harness's `max_target_id_seen` cursor resumes deterministically
   *  across yields. */
  walkByTaskId(after_id: string, batch_size: number): Task[];
  /** D-145 PA9 — candidate-narrowed cross-source duplicate lookup.
   *  Returns live + stale_unreachable tasks whose `source_id` differs
   *  from the focal task's, optionally narrowed by
   *  `assigned_contact_id` when supplied (uses
   *  `idx_task_assigned_done` for index-narrowed scan). Result is
   *  capped at `limit` to bound the producer's per-task comparison
   *  budget. The producer ranks the returned candidates client-side
   *  into `exact / probable / low` bands. */
  findCrossSourceTaskCandidates(opts: {
    exclude_source_id: string;
    exclude_task_id: string;
    assigned_contact_id: string | null;
    limit: number;
  }): Task[];
  // ── notes ──────────────────────────────────────────────────────
  writeNote(input: NoteWriteInput, now?: number): Note;
  writeNoteTasks(prepare: () => {
    prior: Note;
    body: string;
    tasks: Array<TaskWriteInput & { id: string }>;
  }, now?: number): { prior: Note; note: Note; tasks: Task[] };
  createNoteChecklist(requestId: string, requestHash: string, prepare: (noteId: string) => {
    title: string;
    body: string;
    tasks: Array<TaskWriteInput & { id: string }>;
  }, now?: number): { note: Note; tasks: Task[]; created: boolean };
  listNoteVersions(id: string): NoteVersionList;
  bindNoteVersionFiles(files: NoteVersionFiles): void;
  previewNoteVersion(id: string, version: number): NoteVersionPreview;
  restoreNoteVersion(input: NoteVersionRestoreRequest, now?: number): { note: Note; prior: Note; restored: boolean };
  readonly noteProcedures: NoteProcedureStore;
  appendSharedNote(input: ServerRpcRegistry['work_entity.note.shared_append']['request'], now?: number): {
    result: ServerRpcRegistry['work_entity.note.shared_append']['response'];
    written?: { before: Note; after: Note };
  };
  appendSavedNote(input: { note_id: string; request_id: string; request_hash: string }, prepare: () => {
    destination: Note; section: string; attachFiles: () => void;
  }, now?: number): { before: Note; after: Note } | undefined;
  /** Atomic create-if-absent for a caller-derived stable local note id — the
   *  store half of an idempotent create (see `ensureTask`). */
  ensureNote(input: NoteWriteInput & { id: string }, now?: number): { note: Note; created: boolean };
  listMarkdownImportOrigins(folder: string): Array<{ id: string; path: string; digest: string }>;
  writeImportedNotes<T>(prepare: () => {
    inputs: Array<NoteWriteInput & { id: string }>;
    updates: Array<{ prior: Note; body: string; source_extension_blob: Record<string, unknown> }>;
    result: T;
    afterWrite?: (notes: readonly Note[]) => void;
  }, now?: number): { notes: Note[]; updated: Array<{ prior: Note; note: Note }>; result: T };
  readNote(id: string): Note | null;
  listNotes(query?: WorkEntityListQuery): Note[];
  findNote(predicate: (n: Note) => boolean, query?: WorkEntityListQuery): Note | null;
  deleteNote(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  countNotes(query?: WorkEntityListQuery): number;
  /** D-145 PA9 — monotonic id-cursor walk over live + stale_unreachable
   *  notes for the `note_relevance_decay` housekeeping producer's
   *  walker. Tombstoned + orphan rows are excluded (mirrors
   *  `listNotes`'s default `sync_states` filter). Order is `id ASC` so
   *  the harness's `max_target_id_seen` cursor resumes deterministically
   *  across yields. */
  walkByNoteId(after_id: string, batch_size: number): Note[];
  recordNoteAccess(input: {
    note_id: string;
    accessed_at: number;
    access_kind: NoteAccessKind;
    access_actor?: string;
    metadata_blob?: Record<string, unknown>;
  }): NoteAccessLedgerEntry;
  listNoteAccess(note_id: string, opts?: { limit?: number }): NoteAccessLedgerEntry[];
  // ── commitments ────────────────────────────────────────────────
  writeCommitment(input: CommitmentWriteInput, now?: number): Commitment;
  /** Atomic create-if-absent for a caller-derived stable local commitment id
   *  (see `ensureTask`). */
  ensureCommitment(
    input: CommitmentWriteInput & { id: string },
    now?: number,
  ): { commitment: Commitment; created: boolean };
  readCommitment(id: string): Commitment | null;
  listCommitments(query?: WorkEntityListQuery): Commitment[];
  listTaskCommitmentBlockers(taskIds: readonly string[]): Map<string, TaskCommitmentBlocker[]>;
  findCommitment(
    predicate: (c: Commitment) => boolean,
    query?: WorkEntityListQuery,
  ): Commitment | null;
  deleteCommitment(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  countCommitments(query?: WorkEntityListQuery): number;
  // ── bookings (D-210) ───────────────────────────────────────────
  writeBooking(input: BookingWriteInput, now?: number): Booking;
  readonly receptionBookingHosts: Pick<ReceptionBookingHostStore,
    'assignment' | 'listBusy' | 'configureAvailability' | 'free' | 'transfer' | 'deliver'>;
  listUnassignedReceptionBookingBusy(input: Parameters<WorkEntityStore['listReceptionBookingBusy']>[0]): AvailabilityRawCalendarEvent[];
  /** Atomic create-if-absent for a caller-derived stable local booking id
   *  (see `ensureTask`). */
  ensureBooking(input: BookingWriteInput & { id: string }, now?: number): { booking: Booking; created: boolean };
  readBooking(id: string): Booking | null;
  listBookings(query?: WorkEntityListQuery): Booking[];
  listConfirmedBookingOverlaps(startAt: number, endAt: number, limit: number): CalendarBookingOverlap[];
  /** ⛔ Every open task, promise or booking due in `[from, until]`, soonest first: what their reminders are about
   *  (`work-entity-reminder-sweep.ts`). By date and with no limit: the lists above give the rows changed last, 100 of
   *  them unless asked for more, and a deadline outside those was never told of. */
  listDueBetween(kind: 'task' | 'commitment' | 'booking', from: number, until: number): WorkDue[];
  listReceptionBookingBusy(input: {
    endpoint_id: string;
    window_start: number;
    window_end: number;
    exclude_booking_id?: string;
  }): AvailabilityRawCalendarEvent[];
  listReceptionConfirmedBookings(input: Parameters<WorkEntityStore['listReceptionBookingBusy']>[0]):
    Array<AvailabilityRawCalendarEvent & { booking_id: string; title: string }>;
  findBooking(
    predicate: (b: Booking) => boolean,
    query?: WorkEntityListQuery,
  ): Booking | null;
  deleteBooking(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  countBookings(query?: WorkEntityListQuery): number;
  /** Owner-only prior completed/no-show history for one opaque contact id. */
  getBookingHistory(input: {
    counterparty_contact_id: string;
    exclude_booking_id?: string;
    limit?: number;
  }): BookingHistorySummary;
  // ── projects ───────────────────────────────────────────────────
  writeProject(input: ProjectWriteInput, now?: number): Project;
  /** Atomic create-if-absent for a caller-derived stable local project id
   *  (see `ensureTask`). */
  ensureProject(input: ProjectWriteInput & { id: string }, now?: number): { project: Project; created: boolean };
  readProject(id: string): Project | null;
  listProjects(query?: WorkEntityListQuery): Project[];
  findProject(
    predicate: (p: Project) => boolean,
    query?: WorkEntityListQuery,
  ): Project | null;
  deleteProject(id: string, opts?: { tombstone?: boolean; now?: number }): boolean;
  countProjects(query?: WorkEntityListQuery): number;
  /** D-145 PA9 — monotonic id-cursor walk over live + stale_unreachable
   *  projects for the `project_next_action_gap` housekeeping producer's
   *  walker. Tombstoned + orphan rows are excluded (mirrors
   *  `listProjects`'s default `sync_states` filter). Order is `id ASC` so
   *  the harness's `max_target_id_seen` cursor resumes deterministically
   *  across yields. */
  walkByProjectId(after_id: string, batch_size: number): Project[];
  // ── source registry ────────────────────────────────────────────
  registerSource(reg: Omit<SourceRegistration, 'registered_at'> & { registered_at?: number }): SourceRegistration;
  unregisterSource(id: string): boolean;
  getSource(id: string): SourceRegistration | null;
  listSources(top_tier_kind?: SourceTopTierKind): SourceRegistration[];
  // ── polymorphic ────────────────────────────────────────────────
  /** Generic by-kind read. Returns the row tagged with `_kind`. */
  readByKind<K extends WorkEntityKind>(kind: K, id: string): WorkEntity | null;
  /** Metadata-only resolution of a retained Source identity. This grants no
   * access: consumers must fence the canonical local id before loading values. */
  localIdBySourceIdentity(kind: WorkEntityKind, source_id: string, source_record_id: string): string | null;
  /** Resolve the stable mirror identity emitted at tool boundaries. The
   *  `(source_id, source_record_id)` pair is unique within each kind table;
   *  unlike a local row id it can also be handed safely to a provider tool. */
  readBySourceIdentity(
    kind: WorkEntityKind,
    source_id: string,
    source_record_id: string,
  ): WorkEntity | null;
  countByKind(kind: WorkEntityKind, query?: WorkEntityListQuery): number;
  /** Synchronous local reads sharing one SQLite snapshot; never call a provider. */
  readSnapshot<T>(read: () => T): T;
  projectDatePlans: ProjectDatePlanStore;
  changeProjectWorkHold(project: Project, action: 'hold' | 'resume', at: number): Project;
  writeProjectCopy(requestId: string, requestHash: string, prepare: (projectId: string) => {
    project: ProjectWriteInput;
    tasks: TaskWriteInput[];
    linkedTask?: Task;
  }, now?: number): {
    result: { project_id: string; task_count: number };
    created?: { project: Project; tasks: Task[]; link?: { before: Task; after: Task } };
  };
  writeProjectReplan(requestId: string, requestHash: string, prepare: () => {
    project: Project;
    target: number;
    tasks: Array<{ before: Task; due_at: number }>;
  }, now?: number): {
    result: ProjectReplanResult;
    writes?: { before: Project; after: Project; tasks: Array<{ before: Task; after: Task }> };
  };
  hasProjectCloseout(address: ProjectCloseoutAddress): boolean;
  readProjectCloseout(address: ProjectCloseoutAddress, id?: string): {
    record: StoredProjectCloseout;
    previous_id?: string;
  } | null;
  writeProjectCloseout(requestId: string, requestHash: string, prepare: () => {
    project: Project;
    tasks: Task[];
    record: StoredProjectCloseout;
  }): {
    receipt: StoredProjectCloseout['receipt'];
    writes?: { before: Project; after: Project; tasks: Array<{ before: Task; after: Task }> };
  };
  /** Generic by-kind list across all Sources (or one when
   *  `query.source_id` is set). Returns rows tagged with `_kind`. */
  listByKind(kind: WorkEntityKind, query?: WorkEntityListQuery): WorkEntity[];
  // ── D-192 source-data purge (source-data-removal on teardown) ───
  /** D-192 — enumerate the canonical-record identities `(kind, id)` for
   *  a Source across all four work-entity tables, in EVERY sync_state
   *  (live / stale_unreachable / orphaned / tombstoned). The purge
   *  orchestrator reads this BEFORE `deleteRecordsForSource` to cascade
   *  each record's live-derived data (annotations / links / enrichments
   *  are keyed `(collection = kind, target_id = row id)`). Unbounded — a
   *  Source teardown reaps its whole record set. A source_id is
   *  kind-specific by construction (`<vendor>.<conn>.<kind>`), so in
   *  practice every returned row shares one kind; the cross-table walk
   *  mirrors `unregisterSource` and stays correct regardless. */
  listRecordIdentitiesForSource(source_id: string): Array<{ kind: WorkEntityKind; id: string }>;
  /** D-192 — hard-delete EVERY canonical row for a Source across the
   *  four work-entity tables, regardless of sync_state (an already-
   *  orphaned row from a prior `unregisterSource` is deleted too). This
   *  is the opt-in teardown purge (the "also remove the mirrored data"
   *  path), distinct from `unregisterSource` which orphan-flips +
   *  preserves. One transaction; returns total rows deleted; idempotent
   *  (a re-run deletes 0). Does NOT touch derived data — the orchestrator
   *  cascades annotations / links / enrichments separately. */
  /** Ids of one kind whose title or long text matches `query`, newest-updated
   *  first, via the porter-stemmed FTS index.
   *
   *  🔑 THIS IS WHY THE INDEX EXISTS, and it is not (only) about match quality.
   *  The read tool previously scanned `listByKind(kind, { limit: 1000 })` —
   *  which is `ORDER BY updated_at DESC LIMIT 1000` — and filtered in JS, so
   *  `work.search` was BLIND to anything past a user's 1000 most recently
   *  touched records of a kind. A note written last year was unfindable by
   *  query, and the tool reported an honest-looking zero. Matching in the index
   *  reaches every row.
   *
   *  Returns ids only; the caller re-reads and applies every other filter
   *  (source, done, tombstones, orphans), so a stale index entry costs a
   *  dropped join row and never a wrong result. */
  searchIdsByText(kind: WorkEntityKind, query: string, limit: number): string[];
  /** Indexed owner search, newest first with a stable id tie-breaker. Deleted,
   *  orphaned and read-through residue cannot consume a page. */
  searchPageByText(kind: WorkEntityKind, query: string, options: {
    limit: number; offset: number; exclude_source_ids?: readonly string[];
  }): WorkEntity[];
  /** Current type metadata for text matching with a permission-checked holder name. */
  assetTypeSearchTerms?(classId: string | undefined): readonly string[];
  /** Match arbitrary TEXTS against `query` under the same tokenizer and match
   *  rule the durable index uses, returning the indices that matched.
   *
   *  ⛔ THIS EXISTS SO THERE IS ONE MATCHER, NOT TWO. `work.search` also has to
   *  judge READ-THROUGH items — live vendor records that by declaration never
   *  touch local storage, so they can never be in the durable index. Filtering
   *  those with a hand-written approximation would give one tool two grammars:
   *  the same record findable from one Source and not another, drifting apart
   *  on the first change to either. So they run through a TEMP FTS table on
   *  this same connection, with the same tokenizer constant and the same
   *  `toFtsMatch`. `work-entity-fts-write-paths.test.ts` asserts the two paths
   *  agree query-for-query. */
  matchTextsByQuery(texts: readonly string[], query: string): number[];
  /** Each plain word of a search checked against the durable index: present,
   *  or the closest word a record holds (`checkQuerySpelling`). ⚠ INDEX-WIDE —
   *  every kind and Source — so a caller confirms a suggestion against what IT
   *  may read before showing it to anyone (`work.search` does). Optional so a
   *  test double need not carry it; the store this server builds does. */
  checkSpelling?(query: string): FtsWordCheck[];
  deleteRecordsForSource(source_id: string): number;
  /** D-192 — count the canonical rows a Source teardown would purge
   *  (all sync_states), for the removal-dialog "[N] records" preview.
   *  Cheap COUNT; no row materialization. */
  countRecordsForSource(source_id: string): number;
  /** Repair a previously omitted mirror flag without emitting a new task event. */
  reconcileTaskCompletion(sourceId: string, connection: string, completedState: string): number;
  // ── dirty-write state (D-192 P4 — spec § Conflict model) ───────
  /** Stage a Recued-originated dirty-write on a row. A DEDICATED
   *  channel, deliberately outside the full-row upsert column set: a
   *  sync-cycle upsert or a dispatcher patch must never silently
   *  clear a staged local edit. Overwrites any prior staged state
   *  (the P4 write executor owns the lifecycle). False when the row
   *  does not exist. */
  stagePendingWrite(
    kind: WorkEntityKind,
    id: string,
    pending: WorkEntityPendingWrite,
  ): boolean;
  /** Clear the row's dirty-write state (vendor acknowledged /
   *  post-write verified / edit abandoned). False when the row does
   *  not exist or carried no pending write. */
  clearPendingWrite(kind: WorkEntityKind, id: string): boolean;
}

const nativeAssetProjections = new WeakMap<object, Pick<WorkEntityStore, 'hasDefaultAssetProjection' | 'readAssetEffective' | 'readAssetsEffective'>>();
/** Check native data properties without invoking custom guards or getters. */
export const hasNativeAssetProjection = (store: WorkEntityStore): boolean => {
  const native = nativeAssetProjections.get(store);
  return !!native && Object.entries(native).every(([key, value]) => Object.getOwnPropertyDescriptor(store, key)?.value === value);
};

export interface CreateWorkEntityStoreOptions {
  newId?: () => string;
}

export const createWorkEntityStore = (
  db: Database.Database,
  opts: CreateWorkEntityStoreOptions = {},
): WorkEntityStore => {
  // A store may be built on a connection whose schema was ensured elsewhere (or
  // by a test helper); the search predicate needs `js_lower` on THIS connection.
  registerWorkEntitySqlFunctions(db);
  const newId = opts.newId ?? ((): string => randomUUID());

  // ── source registry helpers ─────────────────────────────────────
  const sourceExistsStmt = db.prepare(
    `SELECT 1 FROM ${SOURCE_REGISTRY_TABLE} WHERE id = ?`,
  );
  const sourceKindStmt = db.prepare(
    `SELECT top_tier_kind FROM ${SOURCE_REGISTRY_TABLE} WHERE id = ?`,
  );
  const internal: WorkEntityStoreInternal = {
    sourceExists: (id) => sourceExistsStmt.get(id) !== undefined,
    sourceTopTierKind: (id) => {
      const row = sourceKindStmt.get(id) as { top_tier_kind: SourceTopTierKind } | undefined;
      return row ? row.top_tier_kind : null;
    },
  };

  // D-145 PA3 — `registerSource` upgraded to UPSERT semantics so the
  // first-dispatch capability probe can flip `write_capable: false →
  // true` in-place without a separate `updateSource` method. PA2 only
  // ever inserted (idempotent + skip-when-present at the boot wire);
  // PA3's connection-Source probe needs to mutate `write_capable` (and
  // optionally `source_label` / `schema_extension_blob` / `config_blob`)
  // when scope is confirmed at first vendor write. `registered_at`
  // preservation is intentional: re-registering doesn't move the
  // first-seen timestamp (the boot wire's idempotent register would
  // otherwise drift it on every restart). `top_tier_kind` is locked on
  // first insert — flipping a Source's kind after registration would
  // strand any rows referencing the prior kind, so we reject the change
  // explicitly instead of silently overwriting.
  // D-145 PA11 — `registerSource` does NOT overwrite `enabled` on
  // UPSERT. The user-driven enable/disable toggle (Settings → Work
  // Entities) must survive boot-wire re-registration; otherwise every
  // server restart would silently re-enable a Source the user
  // disabled. The insert path defaults to `enabled = 1` for
  // first-registration; the conflict path leaves the column alone.
  const insertSourceStmt = db.prepare(`
    INSERT INTO ${SOURCE_REGISTRY_TABLE}
      (id, top_tier_kind, source_kind, source_label, write_capable,
       schema_extension_blob, registered_at, config_blob,
       sync_posture)
    VALUES
      (@id, @top_tier_kind, @source_kind, @source_label, @write_capable,
       @schema_extension_blob, @registered_at, @config_blob,
       @sync_posture)
    ON CONFLICT(id) DO UPDATE SET
      source_kind            = excluded.source_kind,
      source_label           = excluded.source_label,
      write_capable          = excluded.write_capable,
      schema_extension_blob  = excluded.schema_extension_blob,
      config_blob            = excluded.config_blob,
      sync_posture           = CASE
        WHEN @sync_posture_supplied = 1 THEN excluded.sync_posture
        ELSE sync_posture
      END
  `);
  const getSourceStmt = db.prepare(
    `SELECT * FROM ${SOURCE_REGISTRY_TABLE} WHERE id = ?`,
  );

  const registerSource: WorkEntityStore['registerSource'] = (reg) => {
    if (typeof reg.id !== 'string' || reg.id.length === 0) {
      throw new SourceRegistrationError('id is required');
    }
    if (!SOURCE_TOP_TIER_KIND_SET.has(reg.top_tier_kind)) {
      throw new SourceRegistrationError(`unknown top_tier_kind '${reg.top_tier_kind}'`);
    }
    if (!SOURCE_KIND_SET.has(reg.source_kind)) {
      throw new SourceRegistrationError(`unknown source_kind '${reg.source_kind}'`);
    }
    if (reg.sync_posture !== undefined && !isSourceSyncPosture(reg.sync_posture)) {
      throw new SourceRegistrationError(`unknown sync_posture '${String(reg.sync_posture)}'`);
    }
    if (typeof reg.source_label !== 'string' || reg.source_label.length === 0) {
      throw new SourceRegistrationError('source_label is required');
    }
    const existing = internal.sourceTopTierKind(reg.id);
    if (existing !== null && existing !== reg.top_tier_kind) {
      throw new SourceRegistrationError(
        `source_id '${reg.id}' is already registered for top_tier_kind '${existing}'; cannot re-register as '${reg.top_tier_kind}'`,
      );
    }
    const existingRow = existing !== null ? getSourceStmt.get(reg.id) as SourceRegistryRow | undefined : undefined;
    // Preserve `registered_at` on UPSERT — re-registering doesn't move
    // the first-seen timestamp (boot-wire idempotent re-registers would
    // otherwise drift it on every restart).
    const registered_at = existingRow ? existingRow.registered_at : (reg.registered_at ?? Date.now());
    insertSourceStmt.run({
      id: reg.id,
      top_tier_kind: reg.top_tier_kind,
      source_kind: reg.source_kind,
      source_label: reg.source_label,
      write_capable: reg.write_capable ? 1 : 0,
      schema_extension_blob: stringifyJsonObject(reg.schema_extension_blob),
      registered_at,
      config_blob: stringifyJsonObject(reg.config_blob),
      // D-192 P-1 — first-insert posture (default `records`). On conflict an
      // omitted posture preserves the structural value (capability probes and
      // old callers must not reset it); an explicit declaration posture updates
      // it so a pack declaration update/reinstall can migrate records ↔
      // read-through deliberately. There is no user/runtime posture toggle.
      sync_posture: reg.sync_posture ?? 'records',
      sync_posture_supplied: reg.sync_posture === undefined ? 0 : 1,
    });
    // Re-read the row so we surface the actual persisted `enabled`
    // value (the conflict path may have preserved a prior toggle).
    const persisted = getSourceStmt.get(reg.id) as SourceRegistryRow;
    const out: SourceRegistration = {
      id: reg.id,
      top_tier_kind: reg.top_tier_kind,
      source_kind: reg.source_kind,
      sync_posture: coerceSourceSyncPosture(persisted.sync_posture),
      source_label: reg.source_label,
      write_capable: reg.write_capable,
      registered_at,
    };
    if (reg.schema_extension_blob) out.schema_extension_blob = reg.schema_extension_blob;
    if (reg.config_blob) out.config_blob = reg.config_blob;
    return out;
  };

  const unregisterSource: WorkEntityStore['unregisterSource'] = (id) => {
    // § A.1.6 — when a Source is unregistered, dependent rows
    // transition to `sync_state: 'orphaned'` (preserved for audit +
    // cascade history), not deleted. The polymorphic resolver's
    // default "All Sources" filter already excludes orphaned rows;
    // explicit queries can still read them via `sync_states:
    // ['orphaned']`. Run inside a transaction so the orphan flip and
    // the registry delete commit atomically.
    const tx = db.transaction((sourceId: string): boolean => {
      const now = Date.now();
      for (const kind of WORK_ENTITY_KINDS) {
        const table = TABLE_FOR_KIND[kind];
        // Skip rows already tombstoned — those carry their own
        // deleted_at + sync_state that the orphan flip should not
        // overwrite. Live + stale_unreachable rows flip to orphaned.
        db.prepare(
          `UPDATE ${table}
             SET sync_state = 'orphaned', updated_at = ?
           WHERE source_id = ? AND sync_state IN ('live', 'stale_unreachable')`,
        ).run(now, sourceId);
      }
      const result = db
        .prepare(`DELETE FROM ${SOURCE_REGISTRY_TABLE} WHERE id = ?`)
        .run(sourceId);
      return result.changes > 0;
    });
    return tx(id);
  };

  // D-192 source-data purge — the opt-in "also remove the mirrored
  // data" teardown path. `unregisterSource` (above) orphan-flips +
  // preserves the rows (the default, unchecked); these hard-delete
  // them when the user opts in. Prepared once at factory init.
  const purgeIdentityStmts = WORK_ENTITY_KINDS.map((kind) => ({
    kind,
    stmt: db.prepare(`SELECT id FROM ${TABLE_FOR_KIND[kind]} WHERE source_id = ?`),
  }));
  const purgeDeleteStmts = WORK_ENTITY_KINDS.map((kind) =>
    db.prepare(`DELETE FROM ${TABLE_FOR_KIND[kind]} WHERE source_id = ?`),
  );
  // Notes carry a `note_access_ledger` child with `note_id NOT NULL
  // REFERENCES data_note(id)` — under the app's `foreign_keys = ON`
  // (compose-storage-context), deleting the note rows first raises a FK
  // violation. Clear the ledger for this Source's notes first, exactly
  // as the single-note hard-delete does.
  const purgeNoteLedgerStmt = db.prepare(
    `DELETE FROM ${NOTE_ACCESS_LEDGER_TABLE}
       WHERE note_id IN (SELECT id FROM ${NOTE_TABLE} WHERE source_id = ?)`,
  );
  const countRecordsForSourceStmt = db.prepare(
    `SELECT
         (SELECT COUNT(*) FROM ${TASK_TABLE} WHERE source_id = ?)
       + (SELECT COUNT(*) FROM ${NOTE_TABLE} WHERE source_id = ?)
       + (SELECT COUNT(*) FROM ${COMMITMENT_TABLE} WHERE source_id = ?)
       + (SELECT COUNT(*) FROM ${PROJECT_TABLE} WHERE source_id = ?) AS n`,
  );

  const listRecordIdentitiesForSource: WorkEntityStore['listRecordIdentitiesForSource'] = (
    source_id,
  ) => {
    const out: Array<{ kind: WorkEntityKind; id: string }> = [];
    for (const { kind, stmt } of purgeIdentityStmts) {
      for (const row of stmt.all(source_id) as Array<{ id: string }>) {
        out.push({ kind, id: row.id });
      }
    }
    return out;
  };

  const deleteRecordsForSource: WorkEntityStore['deleteRecordsForSource'] = (source_id) => {
    const tx = db.transaction((sid: string): number => {
      // FK-satisfying child cleanup before the parent note rows.
      purgeNoteLedgerStmt.run(sid);
      let total = 0;
      for (const stmt of purgeDeleteStmts) total += stmt.run(sid).changes;
      return total;
    });
    return tx(source_id);
  };

  const countRecordsForSource: WorkEntityStore['countRecordsForSource'] = (source_id) =>
    (countRecordsForSourceStmt.get(source_id, source_id, source_id, source_id) as { n: number }).n;

  const getSource: WorkEntityStore['getSource'] = (id) => {
    const row = getSourceStmt.get(id) as SourceRegistryRow | undefined;
    return row ? rowToSourceRegistration(row) : null;
  };

  const listSources: WorkEntityStore['listSources'] = (kind) => {
    const rows = (kind
      ? db
          .prepare(
            `SELECT * FROM ${SOURCE_REGISTRY_TABLE} WHERE top_tier_kind = ? ORDER BY registered_at`,
          )
          .all(kind)
      : db.prepare(`SELECT * FROM ${SOURCE_REGISTRY_TABLE} ORDER BY registered_at`).all()) as SourceRegistryRow[];
    return rows.map(rowToSourceRegistration);
  };

  /* ⛔ NO SOURCE-POLICY WRITERS REMAIN (D-187 Sources half). `setSourceEnabled`
   *  and the default-Source family below it were deleted with the Settings →
   *  Work Entities page. A Source is declared by a PACK, so `registerSource` /
   *  `unregisterSource` at pack boundaries are its only lifecycle writers, and
   *  reads fan out over whatever is registered. The auto-clear transaction that
   *  coupled the two (disabling a Source dropped any default pointing at it)
   *  goes with both halves — there is nothing left for it to reconcile. */


  // ── tasks ───────────────────────────────────────────────────────
  /** Index one record for `work.search`, from the entity the write just
   *  materialized — so the text indexed is exactly the text a reader sees.
   *
   *  ⛔ CALLED FROM EVERY `write*`, at the single shared `return written` anchor.
   *  A write path that skips it leaves the record UNFINDABLE while every other
   *  read of it succeeds, and nothing goes red: the row is there, `work.read`
   *  serves it, only `query` cannot reach it. `work-entity-fts-write-paths.test.ts`
   *  drives all five writers and asserts each is reachable by query, so a sixth
   *  kind added without a hook fails there rather than in the field. */
  const indexWorkEntity = (kind: WorkEntityKind, entity: { id: string }): void => {
    ftsIndexRecord(
      db,
      WORK_ENTITY_FTS_TABLE,
      workEntityFtsKey(kind, entity.id),
      workEntitySearchableText(kind, entity as Record<string, unknown>, kind === 'asset'
        ? assetTypeSearchTerms((entity as { class_id?: string }).class_id) : []),
    );
  };

  const assetTypeSearchTerms = (classId: string | undefined): readonly string[] =>
    classId ? readAssetTypeSearchTerms(db, classId).get(classId) ?? [] : [];

  // ── assets: ranked patches, source-bound observations and one parent ─────
  const readAsset: WorkEntityStore['readAsset'] = id => {
    const row = db.prepare(`SELECT * FROM ${ASSET_TABLE} WHERE id = ?`).get(id) as AssetRow | undefined;
    return row ? rowToAsset(row) : null;
  };
  function readAssets(this: Pick<WorkEntityStore, 'readAsset'>, ids: readonly string[]): ReturnType<WorkEntityStore['readAssets']> {
    if (this?.readAsset !== readAsset) return undefined;
    const keys = [...new Set(ids)]; const result = new Map<string, Asset | null>();
    for (const id of keys) result.set(id, null);
    for (let offset = 0; offset < keys.length; offset += 200) {
      const page = keys.slice(offset, offset + 200);
      const rows = db.prepare(`SELECT * FROM ${ASSET_TABLE} WHERE id IN (${page.map(() => '?').join(',')})`).all(...page) as AssetRow[];
      for (const row of rows) result.set(row.id, rowToAsset(row));
    }
    return result;
  }
  const persistAsset = (asset: Asset, identity: WorkEntitySourceIdentityInput, now: number): Asset => {
    const sri = resolveSourceIdentity(identity, now, internal, 'asset');
    const data: AssetData = { dates: asset.dates, readings: asset.readings, observations: asset.observations,
      values: asset.values, anchors: asset.anchors, attributes: asset.attributes, settings: asset.settings,
      rules: asset.rules, field_sources: asset.field_sources,
      ...(asset.automatic_updates && Object.keys(asset.automatic_updates).length ? { automatic_updates: asset.automatic_updates } : {}) };
    const params = { id: asset.id, name: asset.name, class_id: asset.class_id ?? null,
      status: asset.status, holder_contact: asset.holder_contact ?? null, belongs_to: asset.belongs_to ?? null,
      document_number: asset.document_number ?? null, serial_number: asset.serial_number ?? null, exact_address: asset.exact_address ?? null,
      audience: asset.audience ?? null, sphere: asset.sphere ?? null, sphere_override: asset.sphere_override ?? null,
      retirement: asset.retirement, created_at: asset.created_at, updated_at: now,
      data_blob: JSON.stringify(data), ...sri };
    const columns = Object.keys(params);
    db.prepare(`INSERT INTO ${ASSET_TABLE} (${columns.join(',')}) VALUES (${columns.map(name => `@${name}`).join(',')})
      ON CONFLICT(id) DO UPDATE SET ${columns.filter(name => name !== 'id' && name !== 'created_at').map(name => `${name}=excluded.${name}`).join(',')}`).run(params);
    const written = readAsset(asset.id)!;
    indexWorkEntity('asset', written);
    return written;
  };
  const checkAssetParent = (asset: Asset, previous: Asset | null): void => {
    // Retirement reconciles asynchronously, including after a restart. A new link or a
    // reactivated part must not join a cascade after its owner has reviewed the set.
    let joining = (asset.status === 'active' || asset.status === 'lent') && (!previous || previous.belongs_to !== asset.belongs_to
      || previous.retirement !== asset.retirement || (previous.status !== 'active' && previous.status !== 'lent'));
    const seen = new Set([asset.id]);
    let id = asset.belongs_to;
    while (id !== undefined) {
      if (seen.has(id)) throw new AssetValidationError('belongs_to would create a cycle', 'belongs_to');
      seen.add(id);
      const parent = readAsset(id);
      if (!parent || parent.deleted_at != null || !['live', 'stale_unreachable'].includes(parent.sync_state)) {
        throw new AssetValidationError('belongs_to must name a live asset', 'belongs_to');
      }
      if (joining && parent.class_id === PURSUIT_CLASS_ID && parent.status === 'retired'
        && db.prepare('SELECT 1 FROM asset_retirement_job WHERE asset_id=?').get(id)) {
        throw new AssetValidationError('This pursuit is ending. Refresh before adding or bringing back a part.', 'belongs_to');
      }
      joining = joining && parent.retirement === 'part';
      id = parent.belongs_to;
    }
  };
  const readingCorrections = createAssetReadingHistory(db, {
    readAsset,
    canWrite: asset => {
      const source = getSource(asset.source_id);
      return asset.sync_state === 'live' && source?.source_kind === 'builtin' && source.write_capable === true;
    },
    persist: (asset, now) => persistAsset(asset, asset, now),
  });
  const saveAssetReading = (asset: Asset, field: string, reading: AssetReading): void => {
    const source = asset.field_sources[`readings.${field}`];
    db.prepare(`INSERT INTO asset_reading_history(asset_id,field,as_of,value,fact_source) VALUES(?,?,?,?,?)
      ON CONFLICT(asset_id,field,as_of) DO UPDATE SET value=excluded.value,fact_source=excluded.fact_source`)
      .run(asset.id, field, reading.as_of, JSON.stringify(reading), source ? JSON.stringify(source) : null);
  };
  const writeAsset: WorkEntityStore['writeAsset'] = (input, now = Date.now(), options = {}) => db.transaction(() => {
    consumeScheduledLocalAuthority(db);
    if (input.preset_application && input.source?.kind !== 'owner') throw new AssetValidationError('A preset application requires a direct owner action');
    if (!input.source || !['owner', 'confirmed_document', 'extracted'].includes(input.source.kind)
      || typeof input.source.ref !== 'string' || !input.source.ref.trim()) throw new AssetValidationError('An explicit fact source is required', 'source');
    const existing = input.id ? readAsset(input.id) : null;
    if (existing && (existing.deleted_at != null || existing.sync_state === 'tombstoned')) throw new AssetValidationError('This asset was deleted');
    if (existing && existing.source_id !== input.source_id) throw new AssetValidationError('Assets cannot move between Sources', 'source_id');
    const draft: Asset = existing ? structuredClone(existing) : {
      id: input.id ?? newId(), name: '', status: 'active', source_id: input.source_id,
      last_seen_at: now, sync_state: 'live', conflict_policy: 'recued_wins',
      dates: {}, readings: {}, observations: {}, values: [], anchors: [], attributes: {}, settings: {}, rules: [],
      field_sources: {}, retirement: 'part', created_at: now, updated_at: now,
    };
    const source = { ...input.source, at: now };
    // User and AI may both edit retrieval keywords. Keep the actual writer's provenance;
    // this exception gives no authority over dates, other details or rules.
    const accepts = (path: string, by: AssetFactSource): boolean => path === `attributes.${ASSET_SEARCH_TERMS}`
      || !draft.field_sources[path] || ASSET_SOURCE_RANKS[draft.field_sources[path]!.kind] <= ASSET_SOURCE_RANKS[by.kind];
    const same = (before: unknown, after: unknown): boolean => {
      if (before === after) return true;
      if (before === undefined || after === undefined) return false;
      try { return canonicalJSONStringify(before) === canonicalJSONStringify(after); }
      catch { throw new AssetValidationError('Asset facts must contain valid JSON'); }
    };
    const held: Array<{ path: string; kind: AssetContributionKind }> = [];
    const stamp = (path: string, before: unknown, after: unknown, by: AssetFactSource = source): boolean => {
      if (!accepts(path, by)) {
        if (options.strict && !same(before, after)) held.push({ path, kind: draft.field_sources[path]!.kind });
        return false;
      }
      const prior = draft.field_sources[path];
      // D-343 ruling 16 — what an approved AI write re-sends unchanged keeps its source.
      if (same(before, after) && (input.owner_approved_ai === true || prior?.kind === by.kind && prior.ref === by.ref)) return false;
      draft.field_sources[path] = by; return true;
    };
    for (const name of ['name', 'class_id', 'status', 'holder_contact', 'belongs_to', 'audience', 'sphere', 'sphere_override',
      'document_number', 'serial_number', 'exact_address', 'retirement', 'values', 'anchors'] as const) {
      if (!Object.hasOwn(input, name) || input[name] === undefined) continue;
      const value = input[name];
      // A form's unchanged blank optional field is still unknown. Preserve an
      // existing deletion receipt, but never turn an empty slot into a new pin.
      if (value === null && draft[name] === undefined) continue;
      if (stamp(name, draft[name], value)) {
        if (value === null) delete (draft as unknown as Record<string, unknown>)[name];
        else (draft as unknown as Record<string, unknown>)[name] = structuredClone(value);
      }
    }
    for (const name of ['dates', 'readings', 'observations', 'attributes', 'settings'] as const) {
      const patch = input[name];
      if (patch === undefined) continue;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new AssetValidationError(`${name} must be an object`, name);
      for (const [field, raw] of Object.entries(patch)) {
        if (['__proto__', 'prototype', 'constructor'].includes(field)) throw new AssetValidationError('Reserved field name', name);
        const path = `${name}.${field}`;
        const observed = name === 'readings' || name === 'observations';
        // Applying a class carries its existing fact maps forward; it is not a
        // new manual sample and cannot reclaim a released or automated field.
        if (input.preset_application && observed && existing && Object.hasOwn(existing[name], field)
          && canonicalJSONStringify(raw) === canonicalJSONStringify(existing[name][field])) continue;
        const manualSample = observed && source.kind === 'owner'
          && (raw !== null || draft[name][field] != null || draft.field_sources[path]?.kind === 'owner');
        if (manualSample && draft.automatic_updates?.[path] !== undefined) {
          delete draft.automatic_updates[path];
          if (!Object.keys(draft.automatic_updates).length) delete draft.automatic_updates;
        }
        if (raw === null && ['dates', 'readings', 'observations'].includes(name)
          && (draft[name][field] === undefined || draft[name][field] === null) && !manualSample) {
          // Declaring an unknown typed field is not an owner-authored fact.
          // Otherwise a preset's empty battery slot would outrank its device forever.
          (draft[name] as Record<string, unknown>)[field] = null; continue;
        }
        const value = name === 'observations' && raw !== null ? { ...raw as AssetCondition, source: source.ref } : raw;
        if (name === 'readings' && value && readingCorrections.markedIncorrect(draft.id, field, value as AssetReading))
          throw new AssetValidationError('This reading is marked incorrect. Restore it in Reading history to use it again.', path);
        if (stamp(path, draft[name][field], value) || manualSample) {
          (draft[name] as Record<string, unknown>)[field] = structuredClone(value);
          // Every explicit manual sample, including an identical sample or
          // clear, invalidates stale handoffs even within one clock tick.
          if (manualSample) draft.field_sources[path] = { ...source, revision: name === 'readings' && input.attribute_reading_revision?.field === field ? input.attribute_reading_revision.revision : newId() };
        }
      }
    }
    if (input.rules !== undefined) {
      if (!Array.isArray(input.rules)) throw new AssetValidationError('rules must be rows', 'rules');
      const ids = new Set(input.rules.map(rule => rule.id));
      if (ids.size !== input.rules.length) throw new AssetValidationError('Duplicate rule identity', 'rules.id');
      const rows = new Map(draft.rules.map(rule => [rule.id, rule]));
      for (const rule of input.rules) {
        const previous = rows.get(rule.id);
        if (input.preset_application && previous?.pinned) continue;
        const changed = !previous || canonicalJSONStringify({ ...previous, pinned: false }) !== canonicalJSONStringify({ ...rule, pinned: false });
        const value = { ...structuredClone(rule),
          ...(input.source.kind === 'extracted' ? { enabled: false, pinned: false } : {}),
          ...(existing && input.source.kind === 'owner' ? { pinned: input.preset_application ? false : changed || previous?.pinned === true || rule.pinned } : {}) };
        if (stamp(`rules.${rule.id}`, rows.get(rule.id), value)) rows.set(rule.id, value);
      }
      // A replacement by the owner removes omitted rows. A lower-ranked
      // contribution can never remove an owner row or unpin it.
      if (input.source.kind === 'owner') for (const [id, row] of rows) {
        if (!ids.has(id) && !(input.preset_application && row.pinned) && stamp(`rules.${id}`, row, null)) rows.delete(id);
      }
      draft.rules = [...rows.values()];
    }
    if (held.length) throw new AssetFieldHeldError(held);
    validateAsset(draft); checkAssetParent(draft, existing);
    if (existing && existing.status !== draft.status) settleAssetLoanOnStatusChange(db, draft, now);
    if (existing && JSON.stringify(existing) === JSON.stringify(draft)) return existing;
    const written = persistAsset(draft, { ...existing, ...input }, now);
    for (const [field, reading] of Object.entries(written.readings)) {
      const sourcePath = `readings.${field}`;
      if (reading && (JSON.stringify(existing?.readings[field]) !== JSON.stringify(reading)
        || JSON.stringify(existing?.field_sources[sourcePath]) !== JSON.stringify(written.field_sources[sourcePath]))) {
        saveAssetReading(written, field, reading);
      }
    }
    if (['sold', 'lost', 'retired'].includes(written.status) && existing?.status !== written.status) {
      db.prepare(`INSERT INTO asset_retirement_job(asset_id,status,created_at) VALUES(?,?,?)
        ON CONFLICT(asset_id) DO UPDATE SET status=excluded.status,created_at=excluded.created_at`).run(written.id, written.status, now);
    }
    return written;
  })();
  const recordAttributeReading: WorkEntityStore['recordAttributeReading'] = (input, source, now = Date.now(), claim) => db.transaction(() => {
    const validField = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/u.test(value) && !['constructor', 'prototype'].includes(value);
    if (source.kind !== 'owner' || input.action !== 'asset.record_attribute_reading') throw new AssetValidationError('Recording an attribute requires the owner');
    if (!validField(input.attribute) || input.attribute === ASSET_DOCUMENT_DETAILS_ATTRIBUTE || !validField(input.field)) throw new AssetValidationError('Choose an ordinary text attribute and a valid reading field');
    if (typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id)) throw new AssetValidationError('A stable reading request is required');
    if (!input.expected_source || typeof input.expected_source.value !== 'string' || !input.expected_target || typeof input.expected_target.exists !== 'boolean'
      || input.expected_target.value !== null) throw new AssetValidationError('Review the text and choose a new or unknown reading');
    if (!input.reading || Object.keys(input.reading).some(key => !['value', 'unit', 'as_of'].includes(key))
      || !Number.isSafeInteger(input.reading.as_of) || input.reading.as_of < 0) throw new AssetValidationError('Enter the actual observation time');
    const asset = readAsset(input.id); const registered = asset && getSource(asset.source_id);
    if (!asset || asset.deleted_at != null || asset.sync_state !== 'live' || !['active', 'lent'].includes(asset.status)
      || !registered || registered.source_kind !== 'builtin' || !registered.write_capable) throw new AssetValidationError('Choose an active local asset');
    const sourcePath = `attributes.${input.attribute}`; const path = `readings.${input.field}`;
    const reading: AssetReading = { ...input.reading, evidence: [{ collection: 'asset', id: asset.id, field: sourcePath, value: input.expected_source.value }] };
    const revision = `attribute:${createHash('sha256').update(canonicalJSONStringify({ input, source })).digest('hex')}`;
    if (asset.class_id === 'body' && (input.field === 'height' || input.field === 'weight'))
      throw new AssetValidationError('Use the Body measurement form for height and weight.');
    const replay = asset.field_sources[path]?.kind === 'owner' && asset.field_sources[path]?.revision === revision;
    // Claim the owner's request in this transaction. A failed precondition or write rolls the claim back.
    claim?.(asset, replay);
    if (replay) {
      if (canonicalJSONStringify(asset.readings[input.field]) !== canonicalJSONStringify(reading)) throw new AssetValidationError('This reading field changed. Refresh and review its current value.');
      return asset;
    }
    if (input.reading.as_of > now) throw new AssetValidationError('The observation time cannot be in the future');
    if (!Object.hasOwn(asset.attributes, input.attribute) || asset.attributes[input.attribute] !== input.expected_source.value
      || canonicalJSONStringify(asset.field_sources[sourcePath] ?? null) !== canonicalJSONStringify(input.expected_source.source))
      throw new AssetValidationError('This text or its source changed. Refresh and review it before recording a reading.');
    const target = { exists: Object.hasOwn(asset.readings, input.field), value: asset.readings[input.field] ?? null, source: asset.field_sources[path] ?? null };
    if (canonicalJSONStringify(target) !== canonicalJSONStringify(input.expected_target)) throw new AssetValidationError('This reading field changed. Refresh and review its current value.');
    if (asset.rules.some(rule => rule.when.kind === 'objective' && rule.when.field === input.field && rule.when.unit !== input.reading.unit)) throw new AssetValidationError('Use the unit required by this reading’s rules');
    return writeAsset({ id: asset.id, source_id: asset.source_id, source,
      readings: { [input.field]: reading },
      attribute_reading_revision: { field: input.field, revision } }, now);
  })();
  const addAssetEvidence: WorkEntityStore['addAssetEvidence'] = (input, retainAttachment, now = Date.now()) => db.transaction(() => {
    if (typeof input.path !== 'string' || !/^(readings|observations)\.[a-z][a-z0-9_]{0,63}$/u.test(input.path)
      || input.evidence?.collection !== 'file' || typeof input.evidence.id !== 'string' || !input.evidence.id.startsWith('file:')) throw new AssetValidationError('Choose a saved observation and an attached file');
    const [group, field] = input.path.split('.') as ['readings' | 'observations', string];
    const asset = readAsset(input.id); const registered = asset && getSource(asset.source_id);
    if (!asset || asset.deleted_at != null || asset.sync_state !== 'live' || !['active', 'lent'].includes(asset.status) || !registered?.write_capable || registered.source_kind !== 'builtin') throw new AssetValidationError('Choose an active local asset');
    const value = asset[group][field]; const source = asset.field_sources[input.path] ?? null;
    if (!value || !Array.isArray(input.expected?.value?.evidence)) throw new AssetValidationError('Record the observation before adding evidence');
    const changed = 'This observation changed. Refresh and review it before saving evidence.';
    if (canonicalJSONStringify(source) !== canonicalJSONStringify(input.expected.source)) throw new AssetValidationError(changed);
    const evidence = [...input.expected.value.evidence];
    const previous = input.replace_evidence;
    const key = (row: AssetEvidence) => canonicalJSONStringify(row);
    const slot = previous === undefined ? evidence.length : evidence.findIndex(row => key(row) === key(previous));
    if (previous !== undefined && (previous?.collection !== 'file' || slot < 0)) throw new AssetValidationError(changed);
    const citation = { ...previous, ...retainAttachment(asset.id) };
    if (previous !== undefined) evidence.splice(slot, 1);
    if (!evidence.some(row => key(row) === key(citation))) evidence.splice(slot, 0, citation);
    const next = { ...input.expected.value, evidence };
    if (canonicalJSONStringify(value) === canonicalJSONStringify(next)) return asset;
    if (canonicalJSONStringify(value) !== canonicalJSONStringify(input.expected.value)) throw new AssetValidationError(changed);
    const draft = structuredClone(asset); draft[group][field]!.evidence = evidence;
    validateAsset(draft);
    const written = persistAsset(draft, asset, now);
    if (group === 'readings') saveAssetReading(written, field, written.readings[field]!);
    return written;
  }).immediate();
  const projectAssetEffective = (id: string, read: WorkEntityStore['readAsset'], canReadParent: (parent: Asset) => boolean = () => true): Asset | null => {
    const resolve = (key: string, seen: Set<string>): Asset | null => {
      const own = read(key);
      if (!own || seen.has(key)) return own;
      seen.add(key);
      const rawParent = own.belongs_to ? read(own.belongs_to) : null;
      const parent = rawParent && rawParent.deleted_at == null && canReadParent(rawParent) ? resolve(rawParent.id, seen) : null;
      if (own.sphere_override !== undefined) own.sphere = own.sphere_override;
      if (!parent) return own;
      const inherited: Record<string, string> = {};
      for (const field of ['sphere', 'audience'] as const) if (own[field] === undefined && parent[field] !== undefined) {
        (own as unknown as Record<string, unknown>)[field] = parent[field]; inherited[field] = parent.id;
      }
      if (!own.anchors.some(anchor => anchor.kind === 'place')) {
        const places = parent.anchors.filter(anchor => anchor.kind === 'place');
        if (places.length) { own.anchors.push(...places); inherited.anchors = parent.id; }
        if (own.exact_address === undefined && parent.exact_address !== undefined) {
          own.exact_address = parent.exact_address; inherited.exact_address = parent.id;
        }
      }
      if (Object.keys(inherited).length) own.inherited_fields = inherited;
      return own;
    };
    return resolve(id, new Set());
  };
  const readAssetEffective: WorkEntityStore['readAssetEffective'] = (id, canReadParent) => projectAssetEffective(id, readAsset, canReadParent);
  const readAssetsEffective: WorkEntityStore['readAssetsEffective'] = (ids, scanned) => {
    const result = new Map<string, Asset>(); const keys = [...new Set(ids)];
    const known = new Map(scanned?.map(asset => [asset.id, asset]));
    for (let offset = 0; offset < keys.length; offset += 200) {
      const page = keys.slice(offset, offset + 200);
      const raw = new Map<string, Asset>(); const unread = new Set<string>(); const expanded = new Set<string>();
      let legacyParent = false;
      const pending = page.map(id => ({ id, root: true }));
      for (const { id, root } of pending) {
        const asset = known.get(id);
        if (!asset) { unread.add(id); continue; }
        raw.set(id, asset);
        if ((!root && asset.deleted_at != null) || expanded.has(id)) continue;
        expanded.add(id);
        if (asset.belongs_to) pending.push({ id: asset.belongs_to, root: false });
      }
      // UNION bounds legacy cycles. Keep a deleted parent for the ordinary
      // projection's stop check, but do not follow its own parents unless it
      // was explicitly requested as a root.
      if (unread.size) {
        const missing = [...unread]; const roots = page.filter(id => unread.has(id)); const allRoots = roots.length === missing.length;
        const expand = allRoots ? '1' : `deleted_at IS NULL${roots.length ? ` OR id IN (${roots.map(() => '?').join(',')})` : ''}`;
        const rows = db.prepare(`WITH RECURSIVE ancestry(id,expand) AS (
          SELECT id,${expand} FROM ${ASSET_TABLE} WHERE id IN (${missing.map(() => '?').join(',')})
          UNION
          SELECT parent.id,parent.deleted_at IS NULL FROM ancestry link
            JOIN ${ASSET_TABLE} child ON child.id=link.id
            JOIN ${ASSET_TABLE} parent ON parent.id=child.belongs_to WHERE link.expand=1
        ) SELECT * FROM ${ASSET_TABLE} WHERE id IN (SELECT id FROM ancestry)`)
          .all(...(allRoots ? [] : roots), ...missing) as AssetRow[];
        for (const row of rows) if (!raw.has(row.id)) {
          const asset = known.get(row.id) ?? rowToAsset(row); raw.set(row.id, asset);
          if (!known.has(row.id) && asset.belongs_to && asset.belongs_to !== row.belongs_to) legacyParent = true;
        }
      }
      // Legacy blobs can supply a parent absent from the canonical column used
      // by the ancestry CTE. Retain known scan rows and fetch missing links afresh.
      if (legacyParent) {
        const read = (id: string) => { const asset = known.get(id); return asset ? structuredClone(asset) : readAsset(id); };
        for (const id of page) { const asset = projectAssetEffective(id, read); if (asset) result.set(id, asset); }
        continue;
      }
      const read = (id: string) => { const asset = raw.get(id); return asset ? structuredClone(asset) : null; };
      for (const id of page) { const asset = projectAssetEffective(id, read); if (asset) result.set(id, asset); }
    }
    return result;
  };
  const ensureAsset: WorkEntityStore['ensureAsset'] = (input, now) => db.transaction(() => {
    const current = readAsset(input.id);
    return current ? { asset: current, created: false } : { asset: writeAsset(input, now), created: true };
  })();
  const dryRun: WorkEntityStore['dryRun'] = write => {
    const rollBack = Symbol('dry run');
    let result: ReturnType<typeof write> | undefined;
    try { db.transaction(() => { result = write(); throw rollBack; })(); }
    catch (error) { if (error !== rollBack) throw error; }
    return result as ReturnType<typeof write>;
  };
  const listAssets: WorkEntityStore['listAssets'] = query => {
    const { norm, where } = assetListWhere(query);
    return (db.prepare(`SELECT * FROM ${ASSET_TABLE} ${where.sql} ORDER BY updated_at DESC,id ASC LIMIT ? OFFSET ?`)
      .all(...where.params, norm.limit, norm.offset) as AssetRow[]).map(rowToAsset);
  };
  const listAssetIdsOnLoan: WorkEntityStore['listAssetIdsOnLoan'] = query => {
    const { where } = assetListWhere(query);
    return db.prepare(`SELECT loan.asset_id FROM asset_loan loan WHERE loan.closed_at IS NULL
        AND EXISTS (SELECT 1 FROM ${ASSET_TABLE} ${where.sql} AND id=loan.asset_id AND status='lent')
        ORDER BY loan.due_on IS NULL, loan.due_on, loan.asset_id`)
      .pluck().all(...where.params) as string[];
  };
  function assetCandidates(this: Pick<WorkEntityStore, 'listByKind'>,
    query?: Pick<WorkEntityListQuery, 'search' | 'asset_class'>): ReturnType<WorkEntityStore['assetCandidates']> {
    if (this?.listByKind !== listByKind) return undefined;
    const { where } = assetListWhere(query); const fields = createAssetSummaryHistoryBatch(db);
    return (function* (): Generator<{ assets: Asset[] }, boolean, void> {
      const cursor = db.prepare(`SELECT * FROM ${ASSET_TABLE} ${where.sql} ORDER BY updated_at DESC,id ASC`)
        .iterate(...where.params) as IterableIterator<AssetRow>;
      try {
        let assets: Asset[] = []; let complete = false;
        while (!complete) {
          // Decode the original raw page before packing candidates, preserving
          // decode/projection error order when legacy _kind values exclude rows.
          const scanned: Array<{ asset: Asset; row: AssetRow }> = [];
          for (let count = 0; count < 200; count++) {
            const next = cursor.next(); if (next.done) { complete = true; break; }
            scanned.push({ asset: rowToAsset(next.value), row: next.value });
          }
          for (const { asset: raw, row } of scanned) {
            const { _kind, ...asset } = { _kind: 'asset', ...raw };
            if (_kind !== 'asset') continue;
            assets.push(asset); fields.add(row, asset);
            if (assets.length === 200) { fields.publish(); yield { assets }; assets = []; }
          }
        }
        if (assets.length) { fields.publish(); yield { assets }; }
        return true;
      } finally { fields.close(); cursor.return?.(); }
    })();
  }
  const countAssets: WorkEntityStore['countAssets'] = query => {
    const { where } = assetListWhere(query);
    return (db.prepare(`SELECT COUNT(*) AS n FROM ${ASSET_TABLE} ${where.sql}`).get(...where.params) as { n: number }).n;
  };
  const listAssetsWithHolder: NonNullable<WorkEntityStore['listAssetsWithHolder']> = limit => {
    const { where } = assetListWhere();
    return (db.prepare(`SELECT * FROM ${ASSET_TABLE} ${where.sql} AND (holder_contact IS NOT NULL
        OR id IN (SELECT asset_id FROM asset_loan WHERE closed_at IS NULL)) ORDER BY updated_at DESC,id ASC LIMIT ?`)
      .all(...where.params, limit) as AssetRow[]).map(rowToAsset);
  };
  let assetKits: ReturnType<typeof createAssetKitReservationStore> | undefined;
  const assetLoan: NonNullable<WorkEntityStore['assetLoan']> = asset => {
    const loan = currentAssetLoan(db, assetKits ??= createAssetKitReservationStore(db), asset);
    return loan && { borrower_id: loan.borrower_id, lent_at: loan.lent_at, due_on: loan.due_on,
      ...(loan.asset_id !== asset.id ? { kit_id: loan.asset_id } : {}) };
  };
  const serviceVisits = createAssetServiceVisitStore(db);
  const assetServices: NonNullable<WorkEntityStore['assetServices']> = (id, latest) => {
    const { visits, recorded } = serviceVisits.latest(id, latest);
    return recorded === 0 ? undefined : { visits, recorded, ...serviceVisits.costSummary(id) };
  };
  // Each row climbs its parents only while its audience is unset, so it ends on the
  // first audience it has; the depth bound stands in for the no-cycles rule.
  const listHouseholdAssets: NonNullable<WorkEntityStore['listHouseholdAssets']> = limit => {
    const { where } = assetListWhere();
    const rows = db.prepare(`WITH RECURSIVE effective(id, name, status, audience, parent, depth) AS (
        SELECT id, name, status, audience, belongs_to, 0 FROM ${ASSET_TABLE} ${where.sql}
        UNION ALL
        SELECT effective.id, effective.name, effective.status, parent.audience, parent.belongs_to, effective.depth + 1
        FROM effective JOIN ${ASSET_TABLE} parent ON parent.id = effective.parent AND parent.deleted_at IS NULL
        WHERE effective.audience IS NULL AND effective.depth < 64)
      SELECT id, name, COUNT(*) OVER () AS total FROM effective
      WHERE audience = 'household' AND status IN ('active', 'lent') ORDER BY js_lower(name), id LIMIT ?`)
      .all(...where.params, limit) as Array<{ id: string; name: string; total: number }>;
    return { assets: rows.map(({ id, name }) => ({ id, name })), total: rows[0]?.total ?? 0 };
  };
  const hasFileVersionBindings = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='file_attachment_bindings'").get();
  const deleteAsset: WorkEntityStore['deleteAsset'] = (id, options) => db.transaction(() => {
    const now = options?.now ?? Date.now();
    const result = options?.tombstone
      ? db.prepare(`UPDATE ${ASSET_TABLE} SET deleted_at=?,sync_state='tombstoned',updated_at=? WHERE id=?`).run(now, now, id)
      : db.prepare(`DELETE FROM ${ASSET_TABLE} WHERE id=?`).run(id);
    if (!result.changes) return false;
    db.prepare('DELETE FROM asset_contents_check WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_loan WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_loan_reservation WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_lending_block_request WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_lending_block WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_lending_pause WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_repair_hold WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_service_visit_correction WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_service_visit WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_service_appointment WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_observation_delivery WHERE binding_id IN (SELECT id FROM asset_observation_binding WHERE asset_id=?)').run(id);
    db.prepare('DELETE FROM asset_observation_binding WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_reading_history WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_reading_request WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_reading_correction WHERE asset_id=?').run(id);
    if (hasFileVersionBindings()) db.prepare("DELETE FROM file_attachment_bindings WHERE kind='asset_evidence' AND owner_id=?").run(id);
    db.prepare('DELETE FROM asset_observation_handoff WHERE asset_id=?').run(id);
    db.prepare('DELETE FROM asset_retirement_job WHERE asset_id=?').run(id);
    db.prepare(`UPDATE ${ASSET_TABLE} SET belongs_to=NULL,updated_at=?,data_blob=json_remove(data_blob,'$.field_sources.belongs_to') WHERE belongs_to=?`).run(now, id);
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('asset', id));
    return true;
  })();
  const walkByAssetId: WorkEntityStore['walkByAssetId'] = (after, limit) =>
    (db.prepare(`SELECT * FROM ${ASSET_TABLE} WHERE id>? AND deleted_at IS NULL AND sync_state IN ('live','stale_unreachable') ORDER BY id LIMIT ?`)
      .all(after, Math.min(MAX_LIST_LIMIT, Math.max(1, limit))) as AssetRow[]).map(rowToAsset);
  const walkAssetsForClassUpdates: WorkEntityStore['walkAssetsForClassUpdates'] = (after, limit) =>
    (db.prepare(`SELECT * FROM ${ASSET_TABLE} WHERE id>? AND ${CLASS_UPDATE_ASSET_WHERE} ORDER BY id LIMIT ?`)
      .all(after, Math.min(MAX_LIST_LIMIT, Math.max(1, limit))) as AssetRow[]).map(rowToAsset);
  const walkAssetsForEvidenceRefresh: WorkEntityStore['walkAssetsForEvidenceRefresh'] = (after, limit) => {
    // Skip empty pages, but keep the next candidate's original raw page. Packing
    // candidates from later pages together would freeze their facts too early.
    const rows = db.prepare(`WITH evidence_first AS (
      SELECT id FROM ${ASSET_TABLE} WHERE id>@after AND ${EVIDENCE_ASSET_WHERE} ORDER BY id LIMIT 1
    ), evidence_skipped AS (
      SELECT COUNT(*) AS n FROM ${ASSET_TABLE}
        WHERE id>@after AND id<(SELECT id FROM evidence_first) AND ${WALKABLE_ASSET_WHERE}
    ), evidence_end AS (
      SELECT COALESCE(
        (SELECT id FROM ${ASSET_TABLE} WHERE id>=(SELECT id FROM evidence_first) AND ${WALKABLE_ASSET_WHERE}
          ORDER BY id LIMIT 1 OFFSET (@size-1-(SELECT n FROM evidence_skipped)%@size)),
        (SELECT id FROM ${ASSET_TABLE} WHERE ${WALKABLE_ASSET_WHERE} ORDER BY id DESC LIMIT 1)) AS id
    ) SELECT *, (SELECT id FROM evidence_end) AS evidence_page_end FROM ${ASSET_TABLE}
      WHERE id>=(SELECT id FROM evidence_first) AND id<=(SELECT id FROM evidence_end) AND ${EVIDENCE_ASSET_WHERE}
      ORDER BY id`).all({ after, size: Math.min(MAX_LIST_LIMIT, Math.max(1, limit)) }) as Array<AssetRow & { evidence_page_end: string }>;
    return { assets: rows.map(rowToAsset), cursor: rows[0]?.evidence_page_end ?? after };
  };
  const bindingColumns = db.prepare('PRAGMA table_info(asset_observation_binding)').all() as { name: string }[];
  if (!bindingColumns.some(row => row.name === 'recipe_hash')) db.exec('ALTER TABLE asset_observation_binding ADD COLUMN recipe_hash TEXT');
  if (!bindingColumns.some(row => row.name === 'revision')) db.exec('ALTER TABLE asset_observation_binding ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
  const bindAssetObservations: WorkEntityStore['bindAssetObservations'] = binding => {
    const asset = readAsset(binding.asset_id);
    if (!asset || asset.deleted_at != null) throw new AssetValidationError('A live asset is required');
    if (!binding.id || !binding.actor_ref || !binding.source_ref || !Array.isArray(binding.fields) || !binding.fields.length || typeof binding.enabled !== 'boolean') {
      throw new AssetValidationError('An observation binding needs its source, actor and fields');
    }
    for (const path of binding.fields) {
      const [kind, field, extra] = path.split('.');
      if (extra || !field || (kind !== 'readings' && kind !== 'observations') || !Object.hasOwn(asset[kind], field)) {
        throw new AssetValidationError(`Binding field '${path}' is not a typed observation`);
      }
    }
    const prior = db.prepare('SELECT asset_id,actor_ref,source_ref FROM asset_observation_binding WHERE id=?').get(binding.id) as Pick<AssetObservationBinding, 'asset_id' | 'actor_ref' | 'source_ref'> | undefined;
    if (prior && (prior.asset_id !== binding.asset_id || prior.actor_ref !== binding.actor_ref || prior.source_ref !== binding.source_ref)) throw new AssetValidationError('Binding identities cannot be reassigned');
    db.prepare(`INSERT INTO asset_observation_binding(id,asset_id,actor_ref,source_ref,fields,enabled,recipe_hash) VALUES(@id,@asset_id,@actor_ref,@source_ref,@fields,@enabled,@recipe_hash)
      ON CONFLICT(id) DO UPDATE SET fields=excluded.fields,enabled=excluded.enabled,recipe_hash=excluded.recipe_hash,revision=revision+1
      WHERE fields IS NOT excluded.fields OR enabled IS NOT excluded.enabled OR recipe_hash IS NOT excluded.recipe_hash`).run({ ...binding, recipe_hash: binding.recipe_hash ?? null, fields: JSON.stringify(binding.fields), enabled: binding.enabled ? 1 : 0 });
  };
  const moveAssetObservations: WorkEntityStore['moveAssetObservations'] = (from, to) => db.transaction(() => {
    if (from === to || !readAsset(to)) throw new AssetValidationError('Move observations to another live asset');
    db.prepare('UPDATE OR IGNORE asset_observation_binding SET asset_id=? WHERE asset_id=?').run(to, from);
    db.prepare('DELETE FROM asset_observation_delivery WHERE binding_id IN (SELECT id FROM asset_observation_binding WHERE asset_id=?)').run(from);
    db.prepare('DELETE FROM asset_observation_binding WHERE asset_id=?').run(from);
    db.prepare('UPDATE OR IGNORE asset_reading_history SET asset_id=? WHERE asset_id=?').run(to, from);
    db.prepare('DELETE FROM asset_reading_history WHERE asset_id=?').run(from);
    db.prepare('UPDATE asset_reading_correction SET asset_id=? WHERE asset_id=?').run(to, from);
    db.prepare('UPDATE asset_observation_handoff SET asset_id=? WHERE asset_id=?').run(to, from);
    // A moved reading can still cite bytes even after the retired duplicate is deleted.
    if (hasFileVersionBindings()) db.prepare(`INSERT OR IGNORE INTO file_attachment_bindings (kind,owner_id,session_id,version_id)
      SELECT b.kind,?,b.session_id,b.version_id FROM file_attachment_bindings b
      WHERE b.kind='asset_evidence' AND b.owner_id=? AND EXISTS (
        SELECT 1 FROM (
          SELECT value FROM asset_reading_history WHERE asset_id=?
          UNION ALL SELECT value FROM asset_reading_correction WHERE asset_id=? AND restored_at IS NULL
        ) h, json_each(h.value, '$.evidence') e
        WHERE json_extract(e.value, '$.collection')='file' AND json_extract(e.value, '$.id')=b.version_id
      )`).run(to, from, to, to);
  })();
  type ObservationBindingRow = Omit<AssetObservationBinding, 'fields' | 'enabled' | 'recipe_hash'> & { fields: string; enabled: number; recipe_hash: string | null; revision: number };
  const observationBinding = ({ recipe_hash, revision: _revision, ...row }: ObservationBindingRow): AssetObservationBinding =>
    ({ ...row, ...(recipe_hash ? { recipe_hash } : {}), fields: JSON.parse(row.fields) as string[], enabled: row.enabled === 1 });
  const listAssetObservationBindings: WorkEntityStore['listAssetObservationBindings'] = id =>
    (db.prepare('SELECT * FROM asset_observation_binding WHERE asset_id=? ORDER BY actor_ref,source_ref').all(id) as ObservationBindingRow[]).map(observationBinding);
  const listAssetObservationBindingsForAssets: WorkEntityStore['listAssetObservationBindingsForAssets'] = ids => {
    const keys = [...new Set(ids)]; const result = new Map<string, AssetObservationBinding[]>(keys.map(id => [id, []]));
    for (let offset = 0; offset < keys.length; offset += 200) {
      const group = keys.slice(offset, offset + 200);
      const rows = db.prepare(`SELECT * FROM asset_observation_binding WHERE asset_id IN (${group.map(() => '?').join(',')}) ORDER BY asset_id,actor_ref,source_ref`).all(...group) as ObservationBindingRow[];
      for (const row of rows) result.get(row.asset_id)!.push(observationBinding(row));
    }
    return result;
  };
  const allowAssetAutomaticUpdates: WorkEntityStore['allowAssetAutomaticUpdates'] = (input, now = Date.now()) => db.transaction(() => {
    const asset = readAsset(input.id);
    if (!asset || asset.deleted_at != null || asset.sync_state !== 'live' || !['active', 'lent'].includes(asset.status)) throw new AssetValidationError('Choose an active local asset');
    if (typeof input.path !== 'string' || !/^(readings|observations)\.[a-z][a-z0-9_]{0,63}$/u.test(input.path)) throw new AssetValidationError('Choose a reading or condition');
    const [kind, field] = input.path.split('.') as ['readings' | 'observations', string];
    const source = asset.field_sources[input.path];
    // A response can be lost just before the first automatic sample arrives.
    // Retrying cannot turn a completed handoff into an error or add a receipt.
    if (Object.hasOwn(asset[kind], field) && source?.kind === 'observation') return asset;
    if (!Object.hasOwn(asset[kind], field) || source?.kind !== 'owner') throw new AssetValidationError('This field no longer has a manual override. Refresh the asset.');
    const value = asset[kind][field]!;
    if (!input.expected || canonicalJSONStringify(input.expected) !== canonicalJSONStringify({ value, source })) throw new AssetValidationError('This field changed. Refresh the asset before allowing automatic updates.');
    if (asset.automatic_updates?.[input.path] !== undefined) return asset;
    if (!Number.isSafeInteger(now) || now < 0 || now > 8.64e15) throw new AssetValidationError('Invalid handoff time');
    const draft = structuredClone(asset);
    draft.automatic_updates = { ...draft.automatic_updates, [input.path]: Math.max(now, source.at, value?.as_of ?? 0) };
    validateAsset(draft);
    db.prepare('INSERT INTO asset_observation_handoff(id,asset_id,path,at,receipt) VALUES(?,?,?,?,?)')
      .run(newId(), asset.id, input.path, now, JSON.stringify({ value, source }));
    return persistAsset(draft, asset, now);
  })();
  const assetObservationHandoffs: WorkEntityStore['assetObservationHandoffs'] = (id, limit = 30) =>
    (db.prepare('SELECT id,path,at,receipt FROM asset_observation_handoff WHERE asset_id=? ORDER BY at DESC,rowid DESC LIMIT ?')
      .all(id, Math.min(1000, Math.max(1, limit))) as Array<{ id: string; path: string; at: number; receipt: string }>)
      .map(({ receipt, ...row }) => ({ ...row, ...JSON.parse(receipt) as Pick<ReturnType<WorkEntityStore['assetObservationHandoffs']>[number], 'value' | 'source'> }));
  const writeAssetObservations: WorkEntityStore['writeAssetObservations'] = (input, now = Date.now(), runId) => db.transaction(() => {
    if (!Number.isSafeInteger(now) || now < 0 || now > 8.64e15 || runId !== undefined && (typeof runId !== 'string' || !runId.trim() || runId.length > 1024)) throw new AssetValidationError('Invalid native submission identity or time');
    if (Object.keys(input).some(key => !['binding_id', 'actor_ref', 'recipe_hash', 'readings', 'observations'].includes(key))) throw new AssetValidationError('The observation op writes only observations and readings');
    for (const kind of ['readings', 'observations'] as const) if (input[kind] !== undefined
      && (!input[kind] || typeof input[kind] !== 'object' || Array.isArray(input[kind]))) throw new AssetValidationError(`${kind} must be a field map`);
    const row = db.prepare('SELECT asset_id FROM asset_observation_binding WHERE id=? AND actor_ref=? AND enabled=1').get(input.binding_id, input.actor_ref) as { asset_id: string } | undefined;
    if (!row) throw new AssetValidationError('No enabled observation binding for this source');
    const binding = listAssetObservationBindings(row.asset_id).find(value => value.id === input.binding_id)!;
    if (binding.recipe_hash && binding.recipe_hash !== input.recipe_hash) throw new AssetValidationError('The bound recipe changed. Review and enroll its current version before it can write observations');
    if (binding.recipe_hash) {
      const installed = db.prepare('SELECT recipe_json FROM recipes WHERE recipe_id=?').get(binding.actor_ref.slice('recipe:'.length)) as { recipe_json: string } | undefined;
      if (!installed || createHash('sha256').update(canonicalJsonString(canonicalRecipeDefinition(JSON.parse(installed.recipe_json)))).digest('hex') !== binding.recipe_hash) {
        throw new AssetValidationError('The enrolled recipe is no longer installed at this version. Review and enroll its current version');
      }
    }
    const asset = readAsset(row.asset_id);
    if (!asset || asset.deleted_at != null || asset.sync_state !== 'live' || !['active', 'lent'].includes(asset.status)) throw new AssetValidationError('Observations cannot change a closed asset');
    const draft = structuredClone(asset); const changed_fields: string[] = [];
    const deliveries: Array<{ path: string; observation_at: number; outcome: AssetWriterDeliveryOutcome }> = [];
    // Same transaction as acceptance: a later invalid field or persistence
    // failure cannot leave a receipt for a submission that rolled back.
    const saveDeliveries = (): void => {
      if (!deliveries.length) return;
      const write = db.prepare(`INSERT INTO asset_observation_delivery(binding_id,path,at,observation_at,outcome,run_id,accepted_at,accepted_observation_at,accepted_run_id)
          VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(binding_id,path) DO UPDATE SET
          at=excluded.at,observation_at=excluded.observation_at,outcome=excluded.outcome,run_id=excluded.run_id,
          accepted_at=coalesce(excluded.accepted_at,asset_observation_delivery.accepted_at),
          accepted_observation_at=coalesce(excluded.accepted_observation_at,asset_observation_delivery.accepted_observation_at),
          accepted_run_id=CASE WHEN excluded.accepted_at IS NOT NULL THEN excluded.accepted_run_id ELSE asset_observation_delivery.accepted_run_id END`);
      for (const receipt of deliveries) {
        const accepted = receipt.outcome === 'accepted' || receipt.outcome === 'confirmed';
        write.run(binding.id, receipt.path, now, receipt.observation_at, receipt.outcome, runId ?? null,
            accepted ? now : null, accepted ? receipt.observation_at : null, accepted ? runId ?? null : null);
      }
    };
    const readingsToSave = new Set<string>(); let refreshed = false;
    for (const kind of ['readings', 'observations'] as const) for (const [field, raw] of Object.entries(input[kind] ?? {})) {
      const path = `${kind}.${field}`;
      if (!binding.fields.includes(path)) throw new AssetValidationError(`This source is not bound to ${path}`);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AssetValidationError(`Invalid observation at ${path}`);
      // D-340 §4 — a condition may say when it stops holding (`until`); validateAsset checks it.
      const fields = kind === 'readings' ? ['value', 'unit', 'as_of', 'evidence'] : ['active', 'certainty', 'as_of', 'until', 'evidence'];
      if (Object.keys(raw).some(key => !fields.includes(key)) || raw.as_of > now) throw new AssetValidationError(`Unexpected field or future as-of at ${path}`);
      const value = kind === 'observations' ? { ...raw, source: binding.source_ref } : raw;
      const candidate = structuredClone(draft);
      (candidate[kind] as Record<string, unknown>)[field] = value;
      validateAsset(candidate);
      const settled = (outcome: AssetWriterDeliveryOutcome): void => { deliveries.push({ path, observation_at: value.as_of, outcome }); };
      if (kind === 'readings' && readingCorrections.markedIncorrect(asset.id, field, value as AssetReading)) { settled('marked_incorrect'); continue; }
      const handoff = draft.field_sources[path]?.kind === 'owner' ? draft.automatic_updates?.[path] : undefined;
      if (draft.field_sources[path] && ASSET_SOURCE_RANKS[draft.field_sources[path]!.kind] > ASSET_SOURCE_RANKS.observation && handoff === undefined) { settled(draft.field_sources[path]!.kind === 'owner' ? 'manual_priority' : 'protected_source'); continue; }
      if (handoff !== undefined && value.as_of <= handoff) { settled('before_handoff'); continue; }
      if (draft[kind][field] && value.as_of < draft[kind][field]!.as_of) { settled('older_observation'); continue; }
      const prior = draft[kind][field];
      const semantic = (item: unknown): string => {
        if (!item || typeof item !== 'object') return JSON.stringify(item);
        const { as_of: _at, evidence: _evidence, ...facts } = item as Record<string, unknown>;
        return canonicalJSONStringify(facts);
      };
      if (handoff === undefined && semantic(prior) === semantic(value)) {
        if (prior && value.as_of > prior.as_of) {
          (draft[kind] as Record<string, unknown>)[field] = value; refreshed = true;
          draft.field_sources[path] = { kind: 'observation', ref: binding.source_ref, at: now };
          if (kind === 'readings') readingsToSave.add(field);
          settled('confirmed');
        } else {
          settled('unchanged');
        }
        continue;
      }
      if (prior?.as_of === value.as_of) throw new AssetValidationError('Conflicting observations have the same as-of');
      (draft[kind] as Record<string, unknown>)[field] = value;
      draft.field_sources[path] = { kind: 'observation', ref: binding.source_ref, at: now };
      if (draft.automatic_updates) {
        delete draft.automatic_updates[path];
        if (!Object.keys(draft.automatic_updates).length) delete draft.automatic_updates;
      }
      changed_fields.push(path);
      if (kind === 'readings') readingsToSave.add(field);
      settled('accepted');
    }
    if (!changed_fields.length && !refreshed) { saveDeliveries(); return { asset, changed_fields }; }
    // Fresh confirmation advances as-of/history, without changing the semantic
    // update timestamp or publishing a revision. Older contradictory readings
    // are still rejected after a fresh confirmation.
    const written = persistAsset(draft, asset, changed_fields.length ? now : asset.updated_at);
    for (const field of readingsToSave) saveAssetReading(written, field, written.readings[field]!);
    saveDeliveries();
    if (!changed_fields.length) return { asset: written, changed_fields };
    return { asset: written, changed_fields, prior: asset };
  })();
  const readingHistoryLimit = (limit: number) => Math.min(10000, Math.max(1, limit));
  const assetReadingHistory: WorkEntityStore['assetReadingHistory'] = (id, field, limit = 100, since) => {
    const rows = (since === undefined
      ? db.prepare('SELECT value FROM asset_reading_history WHERE asset_id=? AND field=? ORDER BY as_of DESC LIMIT ?')
        .all(id, field, readingHistoryLimit(limit))
      : db.prepare('SELECT value FROM asset_reading_history WHERE asset_id=? AND field=? AND as_of>=? ORDER BY as_of DESC LIMIT ?')
        .all(id, field, since, readingHistoryLimit(limit))) as Array<{ value: string }>;
    return rows.map(row => JSON.parse(row.value) as AssetReading);
  };
  type ReadingHistories = ReturnType<WorkEntityStore['assetReadingHistories']>;
  interface SummaryHistoryReader { fields: AssetSummaryFieldScope; read(requests: readonly { asset_id: string; field: string }[]): ReadingHistories; close(): void }
  let summaryHistoryReader: SummaryHistoryReader | undefined;
  const createSummaryHistoryReader = (query: AssetSummaryHistoryQuery): SummaryHistoryReader => {
    const { where } = assetListWhere(query);
    const { selection } = query;
    const fields: AssetSummaryFieldScope = { entries: new Map(), closed: false };
    interface HistoryRow { asset_id: string; supported: number; field: string | null; history_rowid: number | null; value: string }
    let cursor: IterableIterator<HistoryRow> | undefined; let next: IteratorResult<HistoryRow> | undefined;
    const step = () => {
      if (!cursor) cursor = db.prepare(`${selection ? `${selection.ctes},` : 'WITH'} reading_stream_candidates AS (
        SELECT * FROM ${ASSET_TABLE} INDEXED BY idx_asset_summary_history_order ${where.sql}
          ${selection ? 'AND id IN (SELECT id FROM asset_summary_history_members)' : ''}
      ) SELECT candidate.id AS asset_id,wanted.type IS NOT 'null' AS supported,wanted.value AS field,
          history.rowid AS history_rowid,history.value
        FROM reading_stream_candidates candidate LEFT JOIN json_each(
          asset_summary_history_fields(candidate.data_blob,candidate.status,candidate.sync_state,candidate.deleted_at)) wanted ON 1
          LEFT JOIN asset_reading_history history ON history.rowid IN (
            SELECT rowid FROM asset_reading_history WHERE asset_id=candidate.id AND field=wanted.value ORDER BY as_of DESC LIMIT 100)
        ORDER BY candidate.updated_at DESC,candidate.id ASC,wanted.value ASC,history.as_of DESC`)
        .iterate(...(selection?.params ?? []), ...where.params) as IterableIterator<HistoryRow>;
      next = cursor.next();
    };
    return {
      fields,
      read(requests) {
        const result: ReadingHistories = new Map();
        for (const { asset_id, field } of requests) {
          if (typeof asset_id !== 'string' || typeof field !== 'string') throw new Error('Unsupported summary history identity');
          let fields = result.get(asset_id); if (!fields) { fields = new Map(); result.set(asset_id, fields); }
          if (!fields.has(field)) fields.set(field, []);
        }
        if (!result.size) return result;
        if (!next) step();
        for (const [id, fields] of result) {
          while (!next!.done && next!.value.asset_id !== id) step();
          if (next!.done) throw new Error('Summary history cursor order changed');
          const seen = new Set<string>();
          while (!next!.done && next!.value.asset_id === id) {
            const row = next!.value;
            if (!row.supported) throw new Error('Unsupported summary history fields');
            if (row.field !== null && fields.has(row.field)) {
              seen.add(row.field);
              if (row.history_rowid !== null) fields.get(row.field)!.push(JSON.parse(row.value) as AssetReading);
            }
            step();
          }
          if ([...fields.keys()].some(field => !seen.has(field))) throw new Error('Summary history request changed');
        }
        return result;
      },
      close() {
        closeAssetSummaryFieldScope(db, fields);
        const active = cursor; cursor = undefined; next = undefined; active?.return?.();
      },
    };
  };
  function withAssetReadingHistories<T>(this: Pick<WorkEntityStore, 'listByKind'>,
    query: AssetSummaryHistoryQuery, read: () => T): T {
    const previous = summaryHistoryReader; const previousFields = assetSummaryFieldScopes.get(db);
    let reader: SummaryHistoryReader | undefined;
    try { if (this?.listByKind === listByKind) reader = createSummaryHistoryReader(query); } catch { /* Retain ordinary normalization and error behavior. */ }
    summaryHistoryReader = reader;
    if (reader) assetSummaryFieldScopes.set(db, reader.fields); else assetSummaryFieldScopes.delete(db);
    try {
      let value: T;
      try { value = read(); }
      catch (error) { try { reader?.close(); } catch { /* Keep the original projection error. */ } throw error; }
      try { reader?.close(); }
      catch { summaryHistoryReader = undefined; return read(); }
      return value;
    } finally {
      summaryHistoryReader = previous;
      if (previousFields && !previousFields.closed) assetSummaryFieldScopes.set(db, previousFields);
      else assetSummaryFieldScopes.delete(db);
    }
  }
  const assetReadingHistories: WorkEntityStore['assetReadingHistories'] = (requests, limit = 100) => {
    if (summaryHistoryReader && limit === 100 && requests.length) {
      try { return summaryHistoryReader.read(requests); }
      catch {
        const failed = summaryHistoryReader; summaryHistoryReader = undefined;
        try { failed.close(); } catch { /* Preserve the ordinary batch and individual fallback. */ }
      }
    }
    const result = new Map<string, Map<string, AssetReading[]>>(); const keys: Array<{ asset_id: string; field: string }> = [];
    for (const { asset_id, field } of requests) {
      let fields = result.get(asset_id); if (!fields) { fields = new Map(); result.set(asset_id, fields); }
      if (!fields.has(field)) { fields.set(field, []); keys.push({ asset_id, field }); }
    }
    for (let offset = 0; offset < keys.length; offset += 200) {
      const page = keys.slice(offset, offset + 200);
      // Limit each indexed pair lookup before reading values; a long history
      // must not be scanned in full merely to rank its newest samples.
      const rows = db.prepare(`WITH reading_requested(asset_id,field) AS (VALUES ${page.map(() => '(?,?)').join(',')})
        SELECT wanted.asset_id,wanted.field,history.value FROM reading_requested wanted CROSS JOIN asset_reading_history history
        WHERE history.rowid IN (SELECT rowid FROM asset_reading_history
          WHERE asset_id=wanted.asset_id AND field=wanted.field ORDER BY as_of DESC LIMIT ?)
        ORDER BY wanted.asset_id,wanted.field,history.as_of DESC`)
        .all(...page.flatMap(({ asset_id, field }) => [asset_id, field]), readingHistoryLimit(limit)) as Array<{ asset_id: string; field: string; value: string }>;
      for (const row of rows) result.get(row.asset_id)!.get(row.field)!.push(JSON.parse(row.value) as AssetReading);
    }
    return result;
  };
  const assetReadingAt: WorkEntityStore['assetReadingAt'] = (id, field, at) => {
    const row = db.prepare('SELECT value FROM asset_reading_history WHERE asset_id=? AND field=? AND as_of<=? ORDER BY as_of DESC LIMIT 1')
      .get(id, field, at) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as AssetReading : null;
  };
  const pendingAssetRetirements: WorkEntityStore['pendingAssetRetirements'] = () =>
    db.prepare('SELECT * FROM asset_retirement_job ORDER BY created_at,asset_id').all() as ReturnType<WorkEntityStore['pendingAssetRetirements']>;
  const acknowledgeAssetRetirement: WorkEntityStore['acknowledgeAssetRetirement'] = id => { db.prepare('DELETE FROM asset_retirement_job WHERE asset_id=?').run(id); };

  const writeTaskRowOnce = (input: TaskWriteInput, now: number): Task => {
    validateTaskInput(input);
    const id = input.id ?? newId();
    const created_at = input.created_at ?? now;
    const updated_at = input.updated_at ?? now;
    const sri = resolveSourceIdentity(input, now, internal, 'task');
    const completed_at = input.completed_at ?? (input.done ? now : undefined);
    let checklist: TaskChecklist | undefined;
    if (input.checklist_edit !== undefined) {
      const before = readTask(id);
      if (sri.source_id !== RECUED_BUILTIN_SOURCE_ID('task') || sri.sync_state !== 'live' || sri.deleted_at != null
        || (before && (before.source_id !== sri.source_id || before.sync_state !== 'live' || before.deleted_at != null || before.pending_write))) {
        throw new RpcError('bad_request', 'Checklists are available on live Recued tasks.', 400);
      }
      checklist = editTaskChecklist(before?.checklist, input.checklist_edit);
    }
    db.prepare(
      `INSERT INTO ${TASK_TABLE}
         (id, title, body, done, due_at, priority, created_at, updated_at,
          completed_at, assigned_contact_id, parent_calendar_event_id,
          linked_mail_thread_id, parent_project_id, blocks_task_ids,
          state, progress, checklist, event_deadline, calendar_follow_up, pursuit_ids,
          source_id, source_record_id, connection_id, source_updated_at,
          last_seen_at, deleted_at, sync_state, conflict_policy,
          source_record_hash, source_extension_blob, source_version_token)
       VALUES
         (@id, @title, @body, @done, @due_at, @priority, @created_at, @updated_at,
          @completed_at, @assigned_contact_id, @parent_calendar_event_id,
          @linked_mail_thread_id, @parent_project_id, @blocks_task_ids,
          @state, @progress, @checklist, @event_deadline, @calendar_follow_up, @pursuit_ids,
          @source_id, @source_record_id, @connection_id, @source_updated_at,
          @last_seen_at, @deleted_at, @sync_state, @conflict_policy,
          @source_record_hash, @source_extension_blob, @source_version_token)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         done = excluded.done,
         due_at = excluded.due_at,
         priority = excluded.priority,
         updated_at = excluded.updated_at,
         completed_at = excluded.completed_at,
         assigned_contact_id = excluded.assigned_contact_id,
         parent_calendar_event_id = excluded.parent_calendar_event_id,
         linked_mail_thread_id = excluded.linked_mail_thread_id,
         parent_project_id = excluded.parent_project_id,
         blocks_task_ids = excluded.blocks_task_ids,
         state = excluded.state,
         progress = excluded.progress,
         checklist = COALESCE(excluded.checklist, ${TASK_TABLE}.checklist),
         event_deadline = CASE
           WHEN @event_deadline IS NOT NULL THEN excluded.event_deadline
           WHEN @clear_event_deadline = 1 OR ${TASK_TABLE}.due_at IS NOT excluded.due_at
             OR ${TASK_TABLE}.source_id IS NOT excluded.source_id THEN NULL
           ELSE ${TASK_TABLE}.event_deadline
         END,
         calendar_follow_up = CASE
           WHEN ${TASK_TABLE}.source_id IS NOT excluded.source_id THEN NULL
           ELSE COALESCE(excluded.calendar_follow_up, ${TASK_TABLE}.calendar_follow_up)
         END,
         pursuit_ids = CASE WHEN @clear_pursuits = 1 THEN NULL ELSE COALESCE(excluded.pursuit_ids, ${TASK_TABLE}.pursuit_ids) END,
         source_id = excluded.source_id,
         source_record_id = excluded.source_record_id,
         connection_id = excluded.connection_id,
         source_updated_at = excluded.source_updated_at,
         last_seen_at = excluded.last_seen_at,
         deleted_at = excluded.deleted_at,
         sync_state = excluded.sync_state,
         conflict_policy = excluded.conflict_policy,
         source_record_hash = excluded.source_record_hash,
         source_extension_blob = excluded.source_extension_blob,
         source_version_token = excluded.source_version_token`,
    ).run({
      id,
      title: input.title,
      body: input.body ?? null,
      done: boolToInt(input.done, false),
      due_at: input.due_at ?? null,
      priority: input.priority ?? null,
      created_at,
      updated_at,
      completed_at: completed_at ?? null,
      assigned_contact_id: input.assigned_contact_id ?? null,
      parent_calendar_event_id: input.parent_calendar_event_id ?? null,
      linked_mail_thread_id: input.linked_mail_thread_id ?? null,
      parent_project_id: input.parent_project_id ?? null,
      blocks_task_ids: stringifyArray(input.blocks_task_ids),
      state: input.state ?? null,
      progress: input.progress ?? null,
      checklist: checklist === undefined ? null : JSON.stringify(checklist),
      event_deadline: input.eventDeadline ? JSON.stringify(input.eventDeadline) : null,
      clear_event_deadline: input.eventDeadline === null ? 1 : 0,
      calendar_follow_up: input.calendarFollowUp ? JSON.stringify(input.calendarFollowUp) : null,
      // The writer that sets them checks and dedupes them (`taskPursuitIds`).
      pursuit_ids: input.pursuitIds?.length ? JSON.stringify([...input.pursuitIds]) : null,
      clear_pursuits: input.pursuitIds === null || input.pursuitIds?.length === 0 ? 1 : 0,
      source_id: sri.source_id,
      source_record_id: sri.source_record_id,
      connection_id: sri.connection_id,
      source_updated_at: sri.source_updated_at,
      last_seen_at: sri.last_seen_at,
      deleted_at: sri.deleted_at,
      sync_state: sri.sync_state,
      conflict_policy: sri.conflict_policy,
      source_record_hash: sri.source_record_hash,
      source_extension_blob: sri.source_extension_blob,
      source_version_token: sri.source_version_token,
    });
    const written = readTask(id);
    if (!written) throw new Error(`writeTask: row ${id} missing post-insert`);
    indexWorkEntity('task', written);
    return written;
  };
  const writeTaskRowWithChecklist = db.transaction(writeTaskRowOnce);
  const writeTaskRow: WorkEntityStore['writeTask'] = (input, now = Date.now()) => input.checklist_edit === undefined
    ? writeTaskRowOnce(input, now) : writeTaskRowWithChecklist.immediate(input, now);

  const taskWithProjectHold = `SELECT ${TASK_TABLE}.*,
    (SELECT p.title FROM ${PROJECT_TABLE} p
      WHERE p.id = ${TASK_TABLE}.parent_project_id AND p.source_id = '${RECUED_BUILTIN_SOURCE_ID('project')}'
        AND p.state = 'paused' AND p.work_hold_at IS NOT NULL AND p.sync_state = 'live' AND p.deleted_at IS NULL
        AND ${TASK_TABLE}.source_id = '${RECUED_BUILTIN_SOURCE_ID('task')}' AND ${TASK_TABLE}.done = 0) AS held_project_title
    FROM ${TASK_TABLE}`;
  const listPursuitTasks: WorkEntityStore['listPursuitTasks'] = (ids) => ids.length === 0 ? [] : (db.prepare(
    `${taskWithProjectHold} WHERE pursuit_ids IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(${TASK_TABLE}.pursuit_ids) AS j
       WHERE j.value IN (${ids.map(() => '?').join(',')})) AND deleted_at IS NULL AND sync_state = 'live'
     ORDER BY updated_at DESC, id`).all(...ids) as TaskRow[]).map(rowToTask);
  const readTask: WorkEntityStore['readTask'] = (id) => {
    const row = db.prepare(`${taskWithProjectHold} WHERE id = ?`).get(id) as
      | TaskRow
      | undefined;
    return row ? rowToTask(row) : null;
  };

  const listTaskEventDeadlines: WorkEntityStore['listTaskEventDeadlines'] = (after, limit) =>
    (db.prepare(`SELECT * FROM ${TASK_TABLE} WHERE id > ? AND event_deadline IS NOT NULL
      AND source_id = ? AND done = 0 AND deleted_at IS NULL AND sync_state = 'live' AND pending_write_blob IS NULL
      AND json_extract(event_deadline, '$.status') = 'following' ORDER BY id LIMIT ?`)
      .all(after, RECUED_BUILTIN_SOURCE_ID('task'), limit) as TaskRow[]).map(rowToTask);

  const followUps = db.prepare(`SELECT id, title, due_at, calendar_follow_up FROM ${TASK_TABLE}
    WHERE calendar_follow_up IS NOT NULL AND source_id = ? AND done = 0
      AND deleted_at IS NULL AND sync_state = 'live' AND pending_write_blob IS NULL
      AND json_extract(calendar_follow_up, '$.event.series_key') = ?
      AND json_extract(calendar_follow_up, '$.meeting.start_at') < ?
      AND json_extract(calendar_follow_up, '$.event.source_id') != ?
    ORDER BY json_extract(calendar_follow_up, '$.meeting.start_at') DESC, id LIMIT ? OFFSET ?`);
  const listCalendarFollowUps: WorkEntityStore['listCalendarFollowUps'] = (current, limit, offset) =>
    (followUps.all(RECUED_BUILTIN_SOURCE_ID('task'), current.event.series_key, current.meeting.start_at,
      current.event.source_id, limit, offset) as Array<Pick<TaskRow, 'id' | 'title' | 'due_at'> & { calendar_follow_up: string }>)
      .map(row => ({
        id: row.id, title: row.title,
        ...(row.due_at !== null ? { due_at: row.due_at } : {}),
        meeting: (JSON.parse(row.calendar_follow_up) as StoredCalendarFollowUp).meeting,
      }));

  const reconcileTaskEventDeadline = db.transaction((expected: Task, status: TaskEventDeadline['status'], dueAt: number | undefined,
    now = Date.now()): { before: Task; task: Task } | null => {
    const before = readTask(expected.id);
    const deadline = before?.event_deadline;
    if (!before || before.done || before.deleted_at != null || before.pending_write || before.sync_state !== 'live'
      || before.source_id !== RECUED_BUILTIN_SOURCE_ID('task') || before.created_at !== expected.created_at
      || before.due_at !== expected.due_at || deadline?.status !== 'following'
      || JSON.stringify(deadline) !== JSON.stringify(expected.event_deadline)) return null;
    const due = dueAt ?? before.due_at;
    if (due === before.due_at && status === deadline.status) return null;
    db.prepare(`UPDATE ${TASK_TABLE} SET due_at = ?, event_deadline = ?, updated_at = ? WHERE id = ?`)
      .run(due ?? null, JSON.stringify({ ...deadline, status }), Math.max(now, before.updated_at + 1), before.id);
    return { before, task: readTask(before.id)! };
  });

  const setChecklistChecked = db.transaction((input: TaskChecklistSetCheckedRequest, now: number) => {
    const before = readTask(input.id);
    if (!before || before.source_id !== RECUED_BUILTIN_SOURCE_ID('task') || before.sync_state !== 'live'
      || before.deleted_at != null || before.pending_write) {
      throw new RpcError('not_found', 'This Recued task is unavailable.', 404);
    }
    const checklist = before.checklist;
    const step = checklist?.steps.find(item => item.id === input.step_id);
    if (!checklist || !step) throw new RpcError('not_found', 'This checklist step is unavailable. Reopen the task to check its steps.', 404);
    if (step.checked === input.checked) return { before, task: before };
    const updated = { ...checklist, steps: checklist.steps.map(item => item.id === step.id ? { ...item, checked: input.checked } : item) };
    db.prepare(`UPDATE ${TASK_TABLE} SET checklist = ?, updated_at = ? WHERE id = ?`)
      .run(JSON.stringify(updated), now, input.id);
    const task = { ...before, checklist: updated, updated_at: now };
    indexWorkEntity('task', task);
    return { before, task };
  });
  const setTaskChecklistChecked: WorkEntityStore['setTaskChecklistChecked'] = (input, now = Date.now()) =>
    setChecklistChecked.immediate(input, now);

  const ensureTask: WorkEntityStore['ensureTask'] = (input, now = Date.now()) => {
    validateTaskInput(input);
    if (input.id.length === 0) {
      throw new WorkEntityValidationError('id is required', 'id');
    }
    const apply = db.transaction((): { task: Task; created: boolean } => {
      const existing = readTask(input.id);
      if (existing !== null) return { task: existing, created: false };
      return { task: writeTask(input, now), created: true };
    });
    // Acquire the writer lock before the read so two server processes cannot
    // both observe absence and emit two logical creates for the same key.
    return apply.immediate();
  };

  const listTasks: WorkEntityStore['listTasks'] = (q) => {
    const norm = normalizeListQuery(q, 2000);
    const where = buildListWhere(norm, false, true, true);
    // UI task views order the complete set before paging. Native callers that
    // omit task_filter retain their existing updated-first list contract.
    const order = norm.task_filter === null ? 'updated_at DESC, id ASC'
      : norm.task_filter.sort === 'due_asc' ? 'due_at IS NULL ASC, due_at ASC, id ASC'
      : 'done ASC, CASE WHEN done = 0 THEN due_at IS NULL ELSE 0 END ASC, '
        + 'CASE WHEN done = 0 THEN due_at END ASC, '
        + 'CASE WHEN done = 1 THEN completed_at END DESC, updated_at DESC, id ASC';
    const rows = db
      .prepare(
        `${taskWithProjectHold} ${where.sql}
         ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...where.params, norm.limit, norm.offset) as TaskRow[];
    return rows.map(rowToTask);
  };

  const findTask: WorkEntityStore['findTask'] = (predicate, q) => {
    for (const t of listTasks(q)) {
      if (predicate(t)) return t;
    }
    return null;
  };

  const searchIdsByText: WorkEntityStore['searchIdsByText'] = (kind, query, limit) => {
    // `toFtsMatch` is rung 1 of `toFtsMatchLadder` — AND over every token the
    // caller typed.
    //
    // ⛔ THE LADDER'S RELAXATION RUNGS ARE DELIBERATELY NOT USED. They exist for
    // natural-language RETRIEVAL, where returning the best of a bad set beats
    // returning nothing; `work.search`'s `query` is a FILTER on a list the user
    // is browsing, and the `loose` rung ORs the terms — `kestrel budget` would
    // return every Kestrel record, which reads as the tool ignoring half the
    // query. If recall proves too tight, add `relaxed` (drops function words
    // only, still a conjunction) and surface the rung on the result so the
    // model can tell an exact hit from a widened one — never `loose` silently.
    const match = toFtsMatch(query);
    if (match === null) return [];
    if (kind === 'asset') {
      // Keywords expand the matching set, but their frequency and length must
      // not decide which records survive the cap before newest-first sorting.
      return (db.prepare(`SELECT ${WORK_ENTITY_FTS_TABLE}.key FROM ${WORK_ENTITY_FTS_TABLE}
        JOIN ${ASSET_TABLE} AS asset ON ${WORK_ENTITY_FTS_TABLE}.key='asset.' || asset.id
        WHERE ${WORK_ENTITY_FTS_TABLE}.key LIKE 'asset.%' AND ${WORK_ENTITY_FTS_TABLE} MATCH ?
        ORDER BY asset.updated_at DESC,asset.id ASC LIMIT ?`)
        .all(match, Math.max(1, Math.min(MAX_LIST_LIMIT, Math.trunc(limit)))) as Array<{ key: string }>)
        .map(row => row.key.slice('asset.'.length));
    }
    return ftsSearch(db, WORK_ENTITY_FTS_TABLE, {
      scope: workEntityFtsScope(kind),
      query: match,
      limit,
    }).map((row) => row.key.slice(kind.length + 1));
  };

  const searchPageByText: WorkEntityStore['searchPageByText'] = (kind, query, options) => {
    const match = toFtsMatch(query);
    if (match === null) return [];
    const table = WORK_ENTITY_FTS_SOURCES.find(([candidate]) => candidate === kind)?.[1];
    if (!table) throw new WorkEntityValidationError('Unknown search kind', 'kind');
    const rows = db.prepare(`SELECT entity.id FROM ${WORK_ENTITY_FTS_TABLE}
      JOIN ${table} AS entity ON ${WORK_ENTITY_FTS_TABLE}.key = ? || entity.id
      WHERE entity.deleted_at IS NULL AND entity.sync_state IN ('live','stale_unreachable')
        AND entity.source_id NOT IN (SELECT value FROM json_each(?))
        AND ${WORK_ENTITY_FTS_TABLE} MATCH ?
      ORDER BY entity.updated_at DESC, entity.id ASC LIMIT ? OFFSET ?`)
      .all(`${kind}.`, JSON.stringify(options.exclude_source_ids ?? []), match, options.limit, options.offset) as Array<{ id: string }>;
    return rows.flatMap(({ id }) => {
      const entity = readByKind(kind, id);
      return entity === null ? [] : [entity];
    });
  };

  const matchTextsByQuery: WorkEntityStore['matchTextsByQuery'] = (texts, query) => {
    if (texts.length === 0) return [];
    const match = toFtsMatch(query);
    if (match === null) return [];
    // TEMP, so it is per-connection and vanishes with it — no table added to the
    // user's database, and no second SQLite driver handle (the D-212 chokepoint
    // ratchet allows exactly one production constructor, and it is not this).
    // The DDL mirrors `createFtsTable`'s one statement; the tokenizer comes from
    // the shared constant so the two cannot drift apart silently.
    db.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS temp.${SCRATCH_FTS_TABLE} `
      + `USING fts5(key UNINDEXED, blob_text, tokenize='${WORK_ENTITY_FTS_TOKENIZER}')`,
    );
    db.prepare(`DELETE FROM ${SCRATCH_FTS_TABLE}`).run();
    // Appended, not indexed by key: the table is emptied before and after, and a key map for it would be a table in
    // the user's database (`@recued/fts` keeps one per index it replaces rows in).
    texts.forEach((text, i) => {
      ftsAppendRecord(db, SCRATCH_FTS_TABLE, `i.${i}`, text);
    });
    const hits = ftsSearch(db, SCRATCH_FTS_TABLE, {
      query: match,
      limit: texts.length,
    }).map((row) => Number.parseInt(row.key.slice(2), 10));
    db.prepare(`DELETE FROM ${SCRATCH_FTS_TABLE}`).run();
    return hits.filter((i) => Number.isInteger(i) && i >= 0 && i < texts.length);
  };

  const deleteTask: WorkEntityStore['deleteTask'] = (id, opts) => {
    if (opts?.tombstone) {
      const now = opts.now ?? Date.now();
      const result = db
        .prepare(
          `UPDATE ${TASK_TABLE}
           SET sync_state = 'tombstoned', deleted_at = ?, updated_at = ?, deletion_id = ?
           WHERE id = ?`,
        )
        .run(now, now, randomUUID(), id);
      return result.changes > 0;
    }
    const result = db.prepare(`DELETE FROM ${TASK_TABLE} WHERE id = ?`).run(id);
    // Hard delete only. A TOMBSTONE keeps the row and its text, and the read
    // path re-filters tombstones off the join — so dropping the index entry
    // there would buy nothing and cost a rebuild if the row is ever restored.
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('task', id));
    return result.changes > 0;
  };

  const taskRepeats = createTaskRepeatStore(db, { read: readTask, write: writeTaskRow, remove: deleteTask });
  const writeTask: WorkEntityStore['writeTask'] = (input, now = Date.now()) =>
    input.repeat === undefined ? taskRepeats.writeOccurrence(input, now) : taskRepeats.write(input, now);

  const taskDependents = db.prepare(`SELECT task.* FROM ${TASK_TABLE} AS task
    WHERE task.parent_project_id = ? AND task.done = 0 AND task.source_id = ?
      AND task.sync_state = 'live' AND task.deleted_at IS NULL AND task.pending_write_blob IS NULL
      AND task.due_at IS NOT NULL AND task.id != ?
      AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(task.blocks_task_ids)
        THEN task.blocks_task_ids ELSE '[]' END) AS blocker WHERE blocker.value = ?)
    ORDER BY task.due_at, task.id`);
  const listLocalTaskDependents: WorkEntityStore['listLocalTaskDependents'] = (projectId, taskId) =>
    (taskDependents.all(projectId, RECUED_BUILTIN_SOURCE_ID('task'), taskId, taskId) as TaskRow[]).map(rowToTask);

  // Recheck the reviewed snapshot and commit all selected dates under one writer lock.
  const writeTaskDeadlineReview: WorkEntityStore['writeTaskDeadlineReview'] = (prepare, now = Date.now()) =>
    db.transaction(() => prepare().map(({ before, input }) => ({ before, after: writeTask(input, now) }))).immediate();

  const countTasks: WorkEntityStore['countTasks'] = (q) => {
    const norm = normalizeListQuery(q, 2000);
    const where = buildListWhere(norm, false, true, true);
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${TASK_TABLE} ${where.sql}`)
      .get(...where.params) as { n: number };
    return row.n;
  };

  const walkByTaskIdStmt = db.prepare(
    `SELECT * FROM ${TASK_TABLE}
       WHERE id > ?
         AND sync_state IN ('live', 'stale_unreachable')
       ORDER BY id ASC
       LIMIT ?`,
  );
  const walkByTaskId: WorkEntityStore['walkByTaskId'] = (after_id, batch_size) => {
    const safe = Math.max(1, Math.min(batch_size, MAX_LIST_LIMIT));
    const rows = walkByTaskIdStmt.all(after_id, safe) as TaskRow[];
    return rows.map(rowToTask);
  };

  // D-145 PA9 — cross-source candidate query for
  // `task_duplicate_candidate`. Two prepared variants: assigned (uses
  // `idx_task_assigned_done` for index-narrowed scan) + unassigned
  // (table scan bounded by `LIMIT`; unassigned tasks are less common
  // and a hard cap keeps the producer's per-task budget tight).
  const findCrossSourceTasksAssignedStmt = db.prepare(
    `SELECT * FROM ${TASK_TABLE}
       WHERE assigned_contact_id = ?
         AND source_id != ?
         AND id != ?
         AND sync_state IN ('live', 'stale_unreachable')
         AND deleted_at IS NULL
       ORDER BY id ASC
       LIMIT ?`,
  );
  const findCrossSourceTasksUnassignedStmt = db.prepare(
    `SELECT * FROM ${TASK_TABLE}
       WHERE assigned_contact_id IS NULL
         AND source_id != ?
         AND id != ?
         AND sync_state IN ('live', 'stale_unreachable')
         AND deleted_at IS NULL
       ORDER BY id ASC
       LIMIT ?`,
  );
  const findCrossSourceTaskCandidates: WorkEntityStore['findCrossSourceTaskCandidates'] = (opts) => {
    const safe = Math.max(1, Math.min(opts.limit, MAX_LIST_LIMIT));
    // D-205 #3.5 — `assigned_contact_id` holds an EMAIL, and a merge leaves each
    // task keyed on whichever address it was assigned under. Narrowing on the
    // survivor's address alone would miss the duplicate whose twin was assigned
    // under an address the same person has since merged away — i.e. it would
    // fail to spot a duplicate for the very reason the two records ARE the same
    // person. The set is `[the address]` at zero merges, so the prepared
    // single-address statement above still serves the common case.
    const assigned = opts.assigned_contact_id;
    const rows = (assigned !== null && assigned !== ''
      ? (() => {
          const addresses = contactAddressSet(db, assigned);
          if (addresses.length <= 1) {
            return findCrossSourceTasksAssignedStmt.all(
              addresses[0] ?? assigned,
              opts.exclude_source_id,
              opts.exclude_task_id,
              safe,
            );
          }
          return db
            .prepare(
              `SELECT * FROM ${TASK_TABLE}
                 WHERE assigned_contact_id IN (${addresses.map(() => '?').join(', ')})
                   AND source_id != ?
                   AND id != ?
                   AND sync_state IN ('live', 'stale_unreachable')
                   AND deleted_at IS NULL
                 ORDER BY id ASC
                 LIMIT ?`,
            )
            .all(...addresses, opts.exclude_source_id, opts.exclude_task_id, safe);
        })()
      : findCrossSourceTasksUnassignedStmt.all(
          opts.exclude_source_id,
          opts.exclude_task_id,
          safe,
        )) as TaskRow[];
    return rows.map(rowToTask);
  };

  const emptyRelationshipCounts = (): WorkEntityRelationshipCounts => ({
    active_count: 0,
    historical_count: 0,
    observed_count: 0,
  });
  const relationshipCounts = (row: {
    active_count: number | null;
    historical_count: number | null;
    observed_count: number;
  } | undefined): WorkEntityRelationshipCounts => row
    ? {
        active_count: row.active_count ?? 0,
        historical_count: row.historical_count ?? 0,
        observed_count: row.observed_count,
      }
    : emptyRelationshipCounts();
  const relationshipVisible = buildListWhere(normalizeListQuery({ limit: 1 }));
  const summarizeTaskRelationshipsStmt = db.prepare(
    `SELECT
       SUM(CASE WHEN done = 0 THEN 1 ELSE 0 END) AS active_count,
       SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS historical_count,
       COUNT(*) AS observed_count
     FROM ${TASK_TABLE} ${relationshipVisible.sql}
       AND assigned_contact_id IN (SELECT value FROM json_each(?))`,
  );
  const summarizeBookingRelationshipsStmt = db.prepare(
    `SELECT
       SUM(CASE WHEN lifecycle_state IN ('pending', 'confirmed') THEN 1 ELSE 0 END) AS active_count,
       SUM(CASE WHEN lifecycle_state IN ('completed', 'cancelled', 'no_show') THEN 1 ELSE 0 END) AS historical_count,
       COUNT(*) AS observed_count
     FROM ${BOOKING_TABLE} ${relationshipVisible.sql}
       AND counterparty_contact_id IN (SELECT value FROM json_each(?))`,
  );
  const summarizeProjectRelationshipsStmt = db.prepare(
    `SELECT
       SUM(CASE WHEN state IN ('active', 'paused') THEN 1 ELSE 0 END) AS active_count,
       SUM(CASE WHEN state IN ('completed', 'archived') THEN 1 ELSE 0 END) AS historical_count,
       COUNT(*) AS observed_count
     FROM ${PROJECT_TABLE} ${relationshipVisible.sql}
       AND EXISTS (
         SELECT 1 FROM json_each(${PROJECT_TABLE}.related_contact_ids) AS related
          WHERE related.value IN (SELECT value FROM json_each(?))
       )`,
  );
  const summarizeContactRelationships: WorkEntityStore['summarizeContactRelationships'] = (
    input,
  ) => {
    const identifiers = [...new Set([
      input.contact_id ?? '',
      ...input.emails,
    ].filter((value) => value.length > 0))];
    if (identifiers.length === 0) {
      return {
        tasks: emptyRelationshipCounts(),
        bookings: emptyRelationshipCounts(),
        projects: emptyRelationshipCounts(),
      };
    }
    // One JSON parameter keeps the query complete even for a contact with a large
    // merge/alias address set; expanding a `?` per address would eventually hit
    // SQLite's bound-variable ceiling and turn "many aliases" into a partial read.
    const identifiersJson = JSON.stringify(identifiers);
    const task = summarizeTaskRelationshipsStmt.get(
      ...relationshipVisible.params,
      identifiersJson,
    ) as {
      active_count: number | null;
      historical_count: number | null;
      observed_count: number;
    } | undefined;
    const booking = summarizeBookingRelationshipsStmt.get(
      ...relationshipVisible.params,
      identifiersJson,
    ) as {
      active_count: number | null;
      historical_count: number | null;
      observed_count: number;
    } | undefined;
    const project = summarizeProjectRelationshipsStmt.get(
      ...relationshipVisible.params,
      identifiersJson,
    ) as {
      active_count: number | null;
      historical_count: number | null;
      observed_count: number;
    } | undefined;
    return {
      tasks: relationshipCounts(task),
      bookings: relationshipCounts(booking),
      projects: relationshipCounts(project),
    };
  };

  // ── notes ───────────────────────────────────────────────────────
  const noteVersions = createNoteVersionStore(db);
  let noteVersionFiles: NoteVersionFiles | undefined;
  const writeNote: WorkEntityStore['writeNote'] = (input, now = Date.now()) => db.transaction(() => {
    validateNoteInput(input);
    const previous = input.id ? readNote(input.id) : null;
    if (input.expected_revision !== undefined) {
      if (!previous || !/^[a-f0-9]{64}$/u.test(input.expected_revision) || noteEditRevision(previous) !== input.expected_revision) throw new NoteEditConflictError();
    }
    const id = input.id ?? newId();
    const created_at = input.created_at ?? now;
    const updated_at = input.updated_at ?? now;
    const last_user_action_at = input.last_user_action_at ?? now;
    const sri = resolveSourceIdentity(input, now, internal, 'note');
    db.prepare(
      `INSERT INTO ${NOTE_TABLE}
         (id, title, body, created_at, updated_at, last_user_action_at,
          related_contact_ids, related_calendar_event_ids,
          related_mail_thread_ids, related_project_ids,
          source_id, source_record_id, connection_id, source_updated_at,
          last_seen_at, deleted_at, sync_state, conflict_policy,
          source_record_hash, source_extension_blob, source_version_token)
       VALUES
         (@id, @title, @body, @created_at, @updated_at, @last_user_action_at,
          @related_contact_ids, @related_calendar_event_ids,
          @related_mail_thread_ids, @related_project_ids,
          @source_id, @source_record_id, @connection_id, @source_updated_at,
          @last_seen_at, @deleted_at, @sync_state, @conflict_policy,
          @source_record_hash, @source_extension_blob, @source_version_token)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         updated_at = excluded.updated_at,
         last_user_action_at = excluded.last_user_action_at,
         related_contact_ids = excluded.related_contact_ids,
         related_calendar_event_ids = excluded.related_calendar_event_ids,
         related_mail_thread_ids = excluded.related_mail_thread_ids,
         related_project_ids = excluded.related_project_ids,
         source_id = excluded.source_id,
         source_record_id = excluded.source_record_id,
         connection_id = excluded.connection_id,
         source_updated_at = excluded.source_updated_at,
         last_seen_at = excluded.last_seen_at,
         sync_state = excluded.sync_state,
         conflict_policy = excluded.conflict_policy,
         source_record_hash = excluded.source_record_hash,
         source_extension_blob = excluded.source_extension_blob,
         source_version_token = excluded.source_version_token`,
    ).run({
      id,
      title: input.title ?? null,
      body: input.body,
      created_at,
      updated_at,
      last_user_action_at,
      related_contact_ids: stringifyArray(input.related_contact_ids),
      related_calendar_event_ids: stringifyArray(input.related_calendar_event_ids),
      related_mail_thread_ids: stringifyArray(input.related_mail_thread_ids),
      related_project_ids: stringifyArray(input.related_project_ids),
      source_id: sri.source_id,
      source_record_id: sri.source_record_id,
      connection_id: sri.connection_id,
      source_updated_at: sri.source_updated_at,
      last_seen_at: sri.last_seen_at,
      deleted_at: sri.deleted_at,
      sync_state: sri.sync_state,
      conflict_policy: sri.conflict_policy,
      source_record_hash: sri.source_record_hash,
      source_extension_blob: sri.source_extension_blob,
      source_version_token: sri.source_version_token,
    });
    const written = readNote(id);
    if (!written) throw new Error(`writeNote: row ${id} missing post-insert`);
    if (previous && noteHasLocalHistory(previous) && noteHasLocalHistory(written)
      && (previous.title !== written.title || previous.body !== written.body)) {
      noteVersions.capture(previous, noteVersionFiles);
    }
    indexWorkEntity('note', written);
    return written;
  }).immediate();

  const readNote: WorkEntityStore['readNote'] = (id) => {
    const row = db.prepare(`SELECT * FROM ${NOTE_TABLE} WHERE id = ?`).get(id) as
      | NoteRow
      | undefined;
    return row ? rowToNote(row) : null;
  };

  const requireVersionedNote = (id: string): Note => {
    const note = readNote(id);
    if (!note || !noteHasLocalHistory(note)) throw new RpcError('not_found', 'Version history is unavailable for this note.', 404);
    return note;
  };
  const listNoteVersions = db.transaction((id: string): NoteVersionList =>
    noteVersions.list(requireVersionedNote(id).id));
  const previewNoteVersion = db.transaction((id: string, version: number): NoteVersionPreview =>
    noteVersions.plan(requireVersionedNote(id), version, noteVersionFiles).preview);
  const restoreNoteVersion = db.transaction((input: NoteVersionRestoreRequest, now = Date.now()) => {
    const prior = requireVersionedNote(input.id);
    const { preview: { saved, expected_revision }, attachments } = noteVersions.plan(prior, input.version, noteVersionFiles);
    if (expected_revision !== input.expected_revision) {
      throw new RpcError('resource_changed', 'This note changed. Review the current version before restoring.', 409);
    }
    if (input.restore_attachments && (!attachments || attachments.changes.some(change => change.state === 'unavailable'))) {
      throw new RpcError('resource_changed', 'Some attachments from this version are unavailable. Review the version to restore its text.', 409);
    }
    const textChanged = (prior.title ?? null) !== saved.title || prior.body !== saved.body;
    const restoreFiles = input.restore_attachments && attachments?.changes.length ? attachments : undefined;
    if (!textChanged && !restoreFiles) return { note: prior, prior, restored: false };
    if (!textChanged) noteVersions.capture(prior, noteVersionFiles);
    const note = writeNote({
      ...prior, title: saved.title ?? undefined, body: saved.body,
      expected_revision: noteEditRevision(prior), updated_at: now, last_user_action_at: now,
    }, now);
    restoreFiles?.apply();
    return { note, prior, restored: true };
  });

  const readNoteAppendReceipt = db.prepare<[string], { request_hash: string }>(
    'SELECT request_hash FROM data_note_share_receipts WHERE request_id = ?',
  );
  const writeNoteAppendReceipt = db.prepare('INSERT INTO data_note_share_receipts (request_id, note_id, request_hash) VALUES (?, ?, ?)');
  const appendNoteBody = (before: Note, body: string, now: number): Note => {
    const separator = !before.body || before.body.endsWith('\n\n') ? '' : before.body.endsWith('\n') ? '\n' : '\n\n';
    return writeNote({ ...before, body: before.body + separator + body, expected_revision: noteEditRevision(before),
      updated_at: now, last_user_action_at: now }, now);
  };
  const appendSharedNote: WorkEntityStore['appendSharedNote'] = ({ id, request_id, expected_revision, body }, now = Date.now()) =>
    db.transaction(() => {
      const result = { id, request_id };
      const hash = createHash('sha256').update(JSON.stringify([id, expected_revision, body])).digest('hex');
      const receipt = readNoteAppendReceipt.get(request_id);
      if (receipt) {
        if (receipt.request_hash !== hash) throw new RpcError('resource_changed', 'This share already belongs to a saved append.', 409);
        return { result: { ...result, state: 'appended' as const } };
      }
      const before = readNote(id);
      const source = before && getSource(before.source_id);
      if (!before || !noteHasLocalHistory(before) || source?.source_kind !== 'builtin'
        || !source.write_capable || source.sync_posture === 'read_through') {
        return { result: { ...result, state: 'note_unavailable' as const } };
      }
      if (noteEditRevision(before) !== expected_revision) return { result: { ...result, state: 'note_changed' as const } };
      const after = appendNoteBody(before, body, now);
      writeNoteAppendReceipt.run(request_id, id, hash);
      return { result: { ...result, state: 'appended' as const }, written: { before, after } };
    }).immediate();

  const appendSavedNote: WorkEntityStore['appendSavedNote'] = ({ note_id, request_id, request_hash }, prepare, now = Date.now()) =>
    db.transaction(() => {
      // Shared web captures use UUIDs directly. Saved-note appends bind a
      // separate receipt to the two notes and the chosen file versions.
      const key = `saved-note-append:${request_id}`;
      const receipt = readNoteAppendReceipt.get(key);
      if (receipt) {
        if (receipt.request_hash !== request_hash) throw new RpcError('resource_changed', 'This request already belongs to a saved append.', 409);
        return undefined;
      }
      const { destination: before, section, attachFiles } = prepare();
      const after = appendNoteBody(before, section, now);
      attachFiles();
      writeNoteAppendReceipt.run(key, note_id, request_hash);
      return { before, after };
    }).immediate();

  const listNotes: WorkEntityStore['listNotes'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, false, false, false, false, true);
    const rows = db
      .prepare(
        `SELECT * FROM ${NOTE_TABLE} ${where.sql}
         ORDER BY last_user_action_at DESC, id ASC LIMIT ? OFFSET ?`,
      )
      .all(...where.params, norm.limit, norm.offset) as NoteRow[];
    return rows.map(rowToNote);
  };

  const findNote: WorkEntityStore['findNote'] = (predicate, q) => {
    for (const n of listNotes(q)) {
      if (predicate(n)) return n;
    }
    return null;
  };

  const deleteNote: WorkEntityStore['deleteNote'] = (id, opts) => {
    if (opts?.tombstone) {
      const now = opts.now ?? Date.now();
      const result = db
        .prepare(
          `UPDATE ${NOTE_TABLE}
           SET sync_state = 'tombstoned', deleted_at = ?, updated_at = ?, deletion_id = ?
           WHERE id = ?`,
        )
        .run(now, now, randomUUID(), id);
      return result.changes > 0;
    }
    // Hard delete cascades by clearing the ledger first to satisfy FK.
    db.prepare(`DELETE FROM ${NOTE_ACCESS_LEDGER_TABLE} WHERE note_id = ?`).run(id);
    const result = db.prepare(`DELETE FROM ${NOTE_TABLE} WHERE id = ?`).run(id);
    // Hard delete only. A TOMBSTONE keeps the row and its text, and the read
    // path re-filters tombstones off the join — so dropping the index entry
    // there would buy nothing and cost a rebuild if the row is ever restored.
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('note', id));
    return result.changes > 0;
  };

  const deletedWorkTables = { task: TASK_TABLE, note: NOTE_TABLE };
  const localWorkScope = (kind: DeletedWorkKind): string => `
    w.source_id = '${RECUED_BUILTIN_SOURCE_ID(kind)}' AND w.pending_write_blob IS NULL
    AND EXISTS (SELECT 1 FROM ${SOURCE_REGISTRY_TABLE} s WHERE s.id = w.source_id
      AND s.source_kind = 'builtin' AND s.top_tier_kind = '${kind}' AND s.write_capable = 1 AND s.sync_posture = 'records')
    ${kind === 'task' ? `AND NOT EXISTS (SELECT 1 FROM task_repeat_occurrences r WHERE r.task_id = w.id)
      AND NOT EXISTS (SELECT 1 FROM task_repeat_completion_undo u WHERE u.next_task_id = w.id AND u.undone_review_revision IS NOT NULL)
      AND (CASE WHEN json_valid(w.source_extension_blob) THEN json_extract(w.source_extension_blob, '$.kind') END)
        IS NOT 'recued_reminder'` : ''}`;
  // Older tombstones already have a deletion time and never had a deletion ID.
  // Save their derived ID on restore so a retry can confirm the same decision.
  const deletionId = "COALESCE(w.deletion_id, 'legacy:' || w.deleted_at)";
  const deletedWorkSelect = (kind: DeletedWorkKind): string => `
    SELECT '${kind}' AS kind, w.id, w.title, w.deleted_at, ${deletionId} AS deletion_id
      FROM ${deletedWorkTables[kind]} w
     WHERE w.sync_state = 'tombstoned' AND w.deleted_at IS NOT NULL AND ${localWorkScope(kind)}`;
  const listDeletedWorkStmt = db.prepare(`
    SELECT * FROM (${deletedWorkSelect('task')} UNION ALL ${deletedWorkSelect('note')})
     WHERE @deleted_at IS NULL OR (deleted_at, kind, id) < (@deleted_at, @kind, @id)
     ORDER BY deleted_at DESC, kind DESC, id DESC LIMIT @limit`);
  const listDeletedWork: WorkEntityStore['listDeletedWork'] = (before, limit) => {
    const items = listDeletedWorkStmt.all({
      limit: limit + 1, deleted_at: before?.deleted_at ?? null, kind: before?.kind ?? null, id: before?.id ?? null,
    }) as DeletedWorkEntry[];
    if (items.length <= limit) return { items, next: null };
    items.pop();
    const { deleted_at, kind, id } = items[items.length - 1]!;
    return { items, next: { deleted_at, kind, id } };
  };
  const restoreWorkStatements = (kind: DeletedWorkKind) => ({
    check: db.prepare(`
      SELECT w.sync_state, w.deleted_at, ${deletionId} AS deletion_id FROM ${deletedWorkTables[kind]} w
       WHERE w.id = ? AND ${localWorkScope(kind)}`),
    apply: db.prepare(`
      UPDATE ${deletedWorkTables[kind]} SET sync_state = 'live', deleted_at = NULL,
        deletion_id = @deletion_id, updated_at = MAX(updated_at + 1, @now)
        ${kind === 'note' ? ', last_user_action_at = MAX(last_user_action_at, @now)' : ''}
       WHERE id = @id`),
  });
  const restoreWork = { task: restoreWorkStatements('task'), note: restoreWorkStatements('note') };
  const readRestorableWork = (kind: DeletedWorkKind, id: string): Extract<WorkEntity, { _kind: DeletedWorkKind }> => {
    if (kind === 'task') {
      const task = readTask(id);
      if (task) return { _kind: 'task', ...task };
    } else {
      const note = readNote(id);
      if (note) return { _kind: 'note', ...note };
    }
    throw new RpcError('not_found', 'This record is unavailable to restore.', 404);
  };
  const applyDeletedWorkRestore = db.transaction((request: DeletedWorkRestoreRequest, now: number) => {
    const { kind, id, deletion_id } = request;
    const statements = restoreWork[kind];
    const row = statements.check.get(id) as { sync_state: string; deleted_at: number | null; deletion_id: string | null } | undefined;
    if (!row) throw new RpcError('not_found', 'This record is unavailable to restore.', 404);
    if (row.deletion_id !== deletion_id) {
      throw new RpcError('resource_changed', 'This deletion changed. Refresh the list before restoring it.', 409);
    }
    if (row.sync_state === 'live' && row.deleted_at === null) return null;
    if (row.sync_state !== 'tombstoned' || row.deleted_at === null) {
      throw new RpcError('not_found', 'This record is unavailable to restore.', 404);
    }
    const prior = readRestorableWork(kind, id);
    statements.apply.run({ id, deletion_id, now });
    const entity = readRestorableWork(kind, id);
    indexWorkEntity(kind, entity);
    return { prior, entity };
  });
  const restoreDeletedWork: WorkEntityStore['restoreDeletedWork'] = (request, now = Date.now()) =>
    applyDeletedWorkRestore.immediate(request, now);

  const applyMoveToDeleted = db.transaction((kind: DeletedWorkKind, id: string,
    version: NonNullable<WorkEntityDeleteRpcRequest['recoverable']>, now: number) => {
    if (!restoreWork[kind].check.get(id)) {
      throw new RpcError('resource_changed', 'This record changed. Reopen it before deleting it.', 409);
    }
    const prior = readRestorableWork(kind, id);
    if (prior.created_at === version.created_at && prior.sync_state === 'tombstoned' && prior.deleted_at != null) return null;
    if (prior.sync_state !== 'live' || prior.deleted_at != null
      || prior.created_at !== version.created_at || prior.updated_at !== version.updated_at) {
      throw new RpcError('resource_changed', 'This record changed. Reopen it before deleting it.', 409);
    }
    const remove = kind === 'task' ? deleteTask : deleteNote;
    remove(id, { tombstone: true, now: Math.max(now, prior.updated_at) });
    return prior;
  });
  const moveWorkToDeleted: WorkEntityStore['moveWorkToDeleted'] = (kind, id, version, now = Date.now()) =>
    applyMoveToDeleted.immediate(kind, id, version, now);

  const countNotes: WorkEntityStore['countNotes'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, false, false, false, false, true);
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${NOTE_TABLE} ${where.sql}`)
      .get(...where.params) as { n: number };
    return row.n;
  };

  const walkByNoteIdStmt = db.prepare(
    `SELECT * FROM ${NOTE_TABLE}
       WHERE id > ?
         AND sync_state IN ('live', 'stale_unreachable')
       ORDER BY id ASC
       LIMIT ?`,
  );
  const walkByNoteId: WorkEntityStore['walkByNoteId'] = (after_id, batch_size) => {
    const safe = Math.max(1, Math.min(batch_size, MAX_LIST_LIMIT));
    const rows = walkByNoteIdStmt.all(after_id, safe) as NoteRow[];
    return rows.map(rowToNote);
  };

  const recordNoteAccess: WorkEntityStore['recordNoteAccess'] = (input) => {
    if (!NOTE_ACCESS_KIND_SET.has(input.access_kind)) {
      throw new WorkEntityValidationError(
        `unknown access_kind '${input.access_kind}'`,
        'access_kind',
      );
    }
    const id = newId();
    db.prepare(
      `INSERT INTO ${NOTE_ACCESS_LEDGER_TABLE}
         (id, note_id, accessed_at, access_kind, access_actor, metadata_blob)
       VALUES
         (?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.note_id,
      input.accessed_at,
      input.access_kind,
      input.access_actor ?? null,
      stringifyJsonObject(input.metadata_blob),
    );
    const out: NoteAccessLedgerEntry = {
      id,
      note_id: input.note_id,
      accessed_at: input.accessed_at,
      access_kind: input.access_kind,
    };
    if (input.access_actor !== undefined) out.access_actor = input.access_actor;
    if (input.metadata_blob !== undefined) out.metadata_blob = input.metadata_blob;
    return out;
  };

  const listNoteAccess: WorkEntityStore['listNoteAccess'] = (note_id, opts) => {
    const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 1000);
    const rows = db
      .prepare(
        `SELECT * FROM ${NOTE_ACCESS_LEDGER_TABLE}
         WHERE note_id = ? ORDER BY accessed_at DESC LIMIT ?`,
      )
      .all(note_id, limit) as Array<{
        id: string;
        note_id: string;
        accessed_at: number;
        access_kind: NoteAccessKind;
        access_actor: string | null;
        metadata_blob: string | null;
      }>;
    return rows.map((r) => {
      const e: NoteAccessLedgerEntry = {
        id: r.id,
        note_id: r.note_id,
        accessed_at: r.accessed_at,
        access_kind: r.access_kind,
      };
      if (r.access_actor !== null) e.access_actor = r.access_actor;
      const blob = parseJsonObject(r.metadata_blob);
      if (blob) e.metadata_blob = blob;
      return e;
    });
  };

  // ── commitments ─────────────────────────────────────────────────
  const writeCommitment: WorkEntityStore['writeCommitment'] = (input, now = Date.now()) => {
    validateCommitmentInput(input);
    const id = input.id ?? newId();
    const created_at = input.created_at ?? now;
    const updated_at = input.updated_at ?? now;
    const promised_at = input.promised_at ?? now;
    const lifecycle_state = input.lifecycle_state ?? 'pending';
    const due_status =
      input.due_status
      ?? (input.promised_for_at === undefined ? 'no_deadline' : 'not_due');
    const expiry_policy = input.expiry_policy ?? 'escalate_overdue';
    const state_changed_at = input.state_changed_at ?? now;
    const lifecycle_changed_at = input.lifecycle_changed_at ?? now;
    const due_status_changed_at = input.due_status_changed_at ?? now;
    const sri = resolveSourceIdentity(input, now, internal, 'commitment');
    const monetary_amount = input.monetary_value?.amount ?? null;
    const monetary_currency = input.monetary_value?.currency ?? null;
    db.prepare(
      `INSERT INTO ${COMMITMENT_TABLE}
         (id, direction, statement, promised_at, promised_for_at,
          lifecycle_state, due_status, expiry_policy,
          state_changed_at, lifecycle_changed_at, due_status_changed_at,
          derivation, derivation_confidence,
          monetary_amount, monetary_currency,
          counterparty_contact_id, derived_from_mail_thread_id,
          derived_from_meeting_id, blocks_task_ids, blocks_project_ids,
          evidence_blob, created_at, updated_at,
          source_id, source_record_id, connection_id, source_updated_at,
          last_seen_at, deleted_at, sync_state, conflict_policy,
          source_record_hash, source_extension_blob, source_version_token)
       VALUES
         (@id, @direction, @statement, @promised_at, @promised_for_at,
          @lifecycle_state, @due_status, @expiry_policy,
          @state_changed_at, @lifecycle_changed_at, @due_status_changed_at,
          @derivation, @derivation_confidence,
          @monetary_amount, @monetary_currency,
          @counterparty_contact_id, @derived_from_mail_thread_id,
          @derived_from_meeting_id, @blocks_task_ids, @blocks_project_ids,
          @evidence_blob, @created_at, @updated_at,
          @source_id, @source_record_id, @connection_id, @source_updated_at,
          @last_seen_at, @deleted_at, @sync_state, @conflict_policy,
          @source_record_hash, @source_extension_blob, @source_version_token)
       ON CONFLICT(id) DO UPDATE SET
         direction = excluded.direction,
         statement = excluded.statement,
         promised_at = excluded.promised_at,
         promised_for_at = excluded.promised_for_at,
         lifecycle_state = excluded.lifecycle_state,
         due_status = excluded.due_status,
         expiry_policy = excluded.expiry_policy,
         state_changed_at = excluded.state_changed_at,
         lifecycle_changed_at = excluded.lifecycle_changed_at,
         due_status_changed_at = excluded.due_status_changed_at,
         derivation = excluded.derivation,
         derivation_confidence = excluded.derivation_confidence,
         monetary_amount = excluded.monetary_amount,
         monetary_currency = excluded.monetary_currency,
         counterparty_contact_id = excluded.counterparty_contact_id,
         derived_from_mail_thread_id = excluded.derived_from_mail_thread_id,
         derived_from_meeting_id = excluded.derived_from_meeting_id,
         blocks_task_ids = excluded.blocks_task_ids,
         blocks_project_ids = excluded.blocks_project_ids,
         evidence_blob = COALESCE(evidence_blob, excluded.evidence_blob),
         updated_at = excluded.updated_at,
         source_id = excluded.source_id,
         source_record_id = excluded.source_record_id,
         connection_id = excluded.connection_id,
         source_updated_at = excluded.source_updated_at,
         last_seen_at = excluded.last_seen_at,
         sync_state = excluded.sync_state,
         conflict_policy = excluded.conflict_policy,
         source_record_hash = excluded.source_record_hash,
         source_extension_blob = excluded.source_extension_blob,
         source_version_token = excluded.source_version_token`,
    ).run({
      id,
      direction: input.direction,
      statement: input.statement,
      promised_at,
      promised_for_at: input.promised_for_at ?? null,
      lifecycle_state,
      due_status,
      expiry_policy,
      state_changed_at,
      lifecycle_changed_at,
      due_status_changed_at,
      derivation: input.derivation,
      derivation_confidence: input.derivation_confidence ?? null,
      monetary_amount,
      monetary_currency,
      counterparty_contact_id: input.counterparty_contact_id ?? null,
      derived_from_mail_thread_id: input.derived_from_mail_thread_id ?? null,
      derived_from_meeting_id: input.derived_from_meeting_id ?? null,
      blocks_task_ids: stringifyArray(input.blocks_task_ids),
      blocks_project_ids: stringifyArray(input.blocks_project_ids),
      // Evidence is IMMUTABLE once written (invariant 2) — the upsert's
      // COALESCE is FIRST-WRITE-WINS (stored blob outranks excluded):
      // an update that doesn't carry evidence keeps it, and an update
      // that DOES carry a different blob is silently ignored (codex
      // LOW — a backfill/import re-write must never replace the
      // original as-was capture). There is no clear-evidence write.
      evidence_blob:
        input.evidence_blob !== undefined ? JSON.stringify(input.evidence_blob) : null,
      created_at,
      updated_at,
      source_id: sri.source_id,
      source_record_id: sri.source_record_id,
      connection_id: sri.connection_id,
      source_updated_at: sri.source_updated_at,
      last_seen_at: sri.last_seen_at,
      deleted_at: sri.deleted_at,
      sync_state: sri.sync_state,
      conflict_policy: sri.conflict_policy,
      source_record_hash: sri.source_record_hash,
      source_extension_blob: sri.source_extension_blob,
      source_version_token: sri.source_version_token,
    });
    const written = readCommitment(id);
    if (!written) throw new Error(`writeCommitment: row ${id} missing post-insert`);
    indexWorkEntity('commitment', written);
    return written;
  };

  const readCommitment: WorkEntityStore['readCommitment'] = (id) => {
    const row = db.prepare(`SELECT * FROM ${COMMITMENT_TABLE} WHERE id = ?`).get(id) as
      | CommitmentRow
      | undefined;
    return row ? rowToCommitment(row) : null;
  };

  const listCommitments: WorkEntityStore['listCommitments'] = (q) => {
    const norm = normalizeListQuery(q, 2000);
    const where = buildListWhere(norm, false, false, false, true);
    const order = norm.commitment_filter === null ? 'state_changed_at DESC'
      : "CASE lifecycle_state WHEN 'pending' THEN 0 WHEN 'fulfilled' THEN 1 WHEN 'cancelled' THEN 2 ELSE 3 END, COALESCE(promised_for_at, 8640000000000001), id";
    const rows = db
      .prepare(
        `SELECT * FROM ${COMMITMENT_TABLE} ${where.sql}
         ORDER BY ${order} LIMIT ? OFFSET ?`,
      )
      .all(...where.params, norm.limit, norm.offset) as CommitmentRow[];
    return rows.map(rowToCommitment);
  };

  const taskCommitmentBlockers = db.prepare(`
    SELECT DISTINCT link.value AS task_id, commitment.id, commitment.statement,
      CASE WHEN commitment.sync_state = 'live' AND commitment.pending_write_blob IS NULL
        THEN commitment.lifecycle_state ELSE 'unconfirmed' END AS state
    FROM ${COMMITMENT_TABLE} AS commitment
    JOIN json_each(CASE WHEN json_valid(commitment.blocks_task_ids)
      THEN commitment.blocks_task_ids ELSE '[]' END) AS link
    WHERE commitment.source_id = ? AND commitment.deleted_at IS NULL AND commitment.sync_state != 'tombstoned'
      AND typeof(link.key) = 'integer' AND link.type = 'text' AND link.value IN (SELECT value FROM json_each(?))
    ORDER BY commitment.promised_for_at IS NULL, commitment.promised_for_at, commitment.id
  `);
  const listTaskCommitmentBlockers: WorkEntityStore['listTaskCommitmentBlockers'] = (taskIds) => {
    const byTask = new Map<string, TaskCommitmentBlocker[]>();
    if (!taskIds.length) return byTask;
    const rows = taskCommitmentBlockers.all(
      RECUED_BUILTIN_SOURCE_ID('commitment'), JSON.stringify(taskIds),
    ) as (TaskCommitmentBlocker & { task_id: string })[];
    for (const { task_id, ...blocker } of rows) {
      const list = byTask.get(task_id);
      if (list) list.push(blocker);
      else byTask.set(task_id, [blocker]);
    }
    return byTask;
  };

  const findCommitment: WorkEntityStore['findCommitment'] = (predicate, q) => {
    for (const c of listCommitments(q)) {
      if (predicate(c)) return c;
    }
    return null;
  };

  const deleteCommitment: WorkEntityStore['deleteCommitment'] = (id, opts) => {
    if (opts?.tombstone) {
      const now = opts.now ?? Date.now();
      const result = db
        .prepare(
          `UPDATE ${COMMITMENT_TABLE}
           SET sync_state = 'tombstoned', deleted_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, id);
      return result.changes > 0;
    }
    const result = db.prepare(`DELETE FROM ${COMMITMENT_TABLE} WHERE id = ?`).run(id);
    // Hard delete only. A TOMBSTONE keeps the row and its text, and the read
    // path re-filters tombstones off the join — so dropping the index entry
    // there would buy nothing and cost a rebuild if the row is ever restored.
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('commitment', id));
    return result.changes > 0;
  };

  const countCommitments: WorkEntityStore['countCommitments'] = (q) => {
    const norm = normalizeListQuery(q, 2000);
    const where = buildListWhere(norm, false, false, false, true);
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${COMMITMENT_TABLE} ${where.sql}`)
      .get(...where.params) as { n: number };
    return row.n;
  };

  // ── bookings (D-210) ────────────────────────────────────────────
  const receptionBookingHosts = createReceptionBookingHostStore(db);
  const bookingById = db.prepare(`SELECT * FROM ${BOOKING_TABLE} WHERE id = ?`);
  const receptionBookingIntervals = db.prepare(`
    SELECT id AS booking_id, title, slot_start_at AS start_at, slot_end_at AS end_at
      FROM ${BOOKING_TABLE}
     WHERE reception_endpoint_id = @endpoint_id AND reception_endpoint_id IS NOT NULL
       AND ${CONFIRMED_BOOKING_AVAILABILITY_WHERE}
       AND slot_start_at < @window_end AND slot_end_at > @window_start
       AND slot_end_at > slot_start_at AND id IS NOT @exclude_booking_id
       AND (@unassigned_only = 0 OR NOT EXISTS (
         SELECT 1 FROM ${RECEPTION_BOOKING_HOST_TABLE} WHERE booking_id = ${BOOKING_TABLE}.id
       ))
     LIMIT @limit
  `);
  const listReceptionConfirmedBookings: WorkEntityStore['listReceptionConfirmedBookings'] = input =>
    receptionBookingIntervals.all({ ...input, exclude_booking_id: input.exclude_booking_id ?? null, limit: -1, unassigned_only: 0 }) as
      ReturnType<WorkEntityStore['listReceptionConfirmedBookings']>;
  const listReceptionBookingBusy: WorkEntityStore['listReceptionBookingBusy'] = input =>
    listReceptionConfirmedBookings(input).map(({ start_at, end_at }) => ({ start_at, end_at }));
  const listUnassignedReceptionBookingBusy: WorkEntityStore['listUnassignedReceptionBookingBusy'] = input => {
    const rows = receptionBookingIntervals.all({ ...input, exclude_booking_id: input.exclude_booking_id ?? null, limit: -1, unassigned_only: 1 }) as AvailabilityRawCalendarEvent[];
    return rows.map(({ start_at, end_at }) => ({ start_at, end_at }));
  };

  const receptionEndpointForBooking = (recordId: string | null): string | null => {
    if (recordId === null || !hasSqliteTable(db, 'reception_form_submission')) return null;
    const row = db.prepare(`
      SELECT endpoint_id FROM reception_form_submission WHERE submission_id = ? AND slot_start_at IS NOT NULL
    `).get(recordId) as { endpoint_id: string } | undefined;
    return row?.endpoint_id ?? null;
  };

  const readReceptionBookingSettings = (endpointId: string) => {
    if (!hasSqliteTable(db, 'public_endpoint_registry')) return undefined;
    return db.prepare(`
      SELECT json_type(metadata_blob, '$.one_booking_at_a_time') = 'true' AS single_booking,
             json_extract(metadata_blob, '$.closure_calendar_id') AS closure_calendar_id,
             json_extract(metadata_blob, '$.available_window_definition.tz') AS time_zone,
             json_extract(metadata_blob, '$.team') AS team,
             json_type(metadata_blob, '$.check_local_calendar') = 'true' AS check_local
        FROM public_endpoint_registry
       WHERE endpoint_id = ? AND kind = 'scheduling_link' AND json_valid(metadata_blob)
    `).get(endpointId) as { single_booking: number | null; closure_calendar_id: unknown; time_zone: unknown; team: string | null; check_local: number | null } | undefined;
  };
  let closureCalendars: ReturnType<typeof createWorkingDayCalendarStore> | undefined;

  const writeBookingAtomically = db.transaction((input: BookingWriteInput, now: number): Booking => {
    validateBookingInput(input);
    const id = input.id ?? newId();
    const created_at = input.created_at ?? now;
    const updated_at = input.updated_at ?? now;
    // ⚠ NOT BOOKING_LIFECYCLE_STATES[0] — see the enum's own comment.
    const lifecycle_state = input.lifecycle_state ?? BOOKING_DEFAULT_LIFECYCLE_STATE;
    const state_changed_at = input.state_changed_at ?? now;
    const sri = resolveSourceIdentity(input, now, internal, 'booking');
    const monetary_amount = input.monetary_value?.amount ?? null;
    const monetary_currency = input.monetary_value?.currency ?? null;
    // D-210 A.2 — the slot is both-or-neither. Throwing beats letting the
    // table CHECK do it: this raises at the public store boundary with the
    // field names in the message, and an ALTERed dev table has no CHECK to
    // fall back on, so a half-supplied pair would otherwise persist there
    // and nowhere else.
    const slotStart = input.slot_start_at ?? null;
    const slotEnd = input.slot_end_at ?? null;
    if ((slotStart === null) !== (slotEnd === null)) {
      throw new WorkEntityValidationError(
        'writeBooking: slot_start_at and slot_end_at must be supplied together (a half-populated slot is a corrupt time, not a partly known one)',
        'slot_start_at',
      );
    }
    if (slotStart !== null && slotEnd !== null && slotEnd <= slotStart) {
      throw new WorkEntityValidationError('writeBooking: slot_end_at must be after slot_start_at', 'slot_end_at');
    }
    const before = input.id === undefined ? undefined : bookingById.get(id) as BookingRow | undefined;
    const reception_record_id = before?.reception_record_id ?? input.reception_record_id ?? null;
    const reception_endpoint_id = before?.reception_endpoint_id ?? receptionEndpointForBooking(reception_record_id);
    const assigned = receptionBookingHosts.assignment(id);
    let hostSelection = assigned;
    if (assigned && lifecycle_state === 'confirmed' && (slotStart === null || slotEnd === null)) {
      throw new RpcError('booking_slot_conflict', 'Choose a time for the assigned teammate.', 409);
    }
    const keepsConfirmedTime = before?.lifecycle_state === 'confirmed' && before.deleted_at === null
      && (before.sync_state === 'live' || before.sync_state === 'stale_unreachable')
      && before.slot_start_at === slotStart && before.slot_end_at === slotEnd
      && before.reception_endpoint_id === reception_endpoint_id;
    if (reception_endpoint_id !== null && lifecycle_state === 'confirmed' && slotStart !== null && slotEnd !== null
      && sri.deleted_at === null && (sri.sync_state === 'live' || sri.sync_state === 'stale_unreachable')
      && !keepsConfirmedTime) {
      const settings = readReceptionBookingSettings(reception_endpoint_id);
      if (settings && settings.closure_calendar_id !== null) {
        const { closure_calendar_id, time_zone } = settings;
        const calendar = typeof closure_calendar_id === 'string'
          ? (closureCalendars ??= createWorkingDayCalendarStore(db)).get(closure_calendar_id) : null;
        if (!calendar || typeof time_zone !== 'string') {
          throw new RpcError('resource_changed', 'The booking link’s closure calendar is unavailable. Check its Special hours.', 409);
        }
        if (bookingOverlapsClosedDates(calendar.closed_dates, { start_at: slotStart, end_at: slotEnd }, time_zone)) {
          throw new RpcError('booking_slot_conflict', 'This booking link is closed on the selected date. Choose another time.', 409);
        }
      }
      const team: unknown = settings?.team == null ? null : JSON.parse(settings.team);
      const slot = { start_at: slotStart, end_at: slotEnd };
      const timeZone = typeof settings?.time_zone === 'string' ? settings.time_zone : assigned?.time_zone ?? 'UTC';
      // Existing bookings without a host must keep their time when a link adopts a team.
      if ((assigned || team !== null || settings?.single_booking) && receptionBookingIntervals.get({
        endpoint_id: reception_endpoint_id, window_start: slotStart, window_end: slotEnd, exclude_booking_id: id,
        limit: 1, unassigned_only: assigned || team !== null ? 1 : 0,
      })) {
        throw new RpcError('booking_slot_conflict', 'This scheduling link already has a confirmed booking at that time. Choose another time.', 409);
      }
      if (assigned) {
        if (!receptionBookingHosts.free(assigned.host, slot, timeZone, settings?.check_local === 1, id)) {
          throw new RpcError('booking_slot_conflict', 'The assigned teammate is unavailable at that time. Choose another time.', 409);
        }
      } else if (team !== null) {
        if (!isSchedulingLinkTeam(team)) throw new RpcError('resource_changed', 'Check the booking link’s saved team.', 409);
        const host = receptionBookingHosts.pick(team.hosts, slot, timeZone, settings?.check_local === 1);
        if (!host) throw new RpcError('booking_slot_conflict', 'No teammate is available at that time. Choose another time.', 409);
        hostSelection = { host, sender: team.sender_mail_instance, time_zone: timeZone };
      }
    }
    db.prepare(
      `INSERT INTO ${BOOKING_TABLE}
         (id, title, lifecycle_state, state_changed_at,
          created_at, updated_at, slot_start_at, slot_end_at,
          monetary_amount, monetary_currency, counterparty_contact_id,
          reception_record_id, reception_endpoint_id,
          source_id, source_record_id, connection_id, source_updated_at,
          last_seen_at, deleted_at, sync_state, conflict_policy,
          source_record_hash, source_extension_blob, source_version_token)
       VALUES
         (@id, @title, @lifecycle_state, @state_changed_at,
          @created_at, @updated_at, @slot_start_at, @slot_end_at,
          @monetary_amount, @monetary_currency, @counterparty_contact_id,
          @reception_record_id, @reception_endpoint_id,
          @source_id, @source_record_id, @connection_id, @source_updated_at,
          @last_seen_at, @deleted_at, @sync_state, @conflict_policy,
          @source_record_hash, @source_extension_blob, @source_version_token)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         lifecycle_state = excluded.lifecycle_state,
         state_changed_at = excluded.state_changed_at,
         slot_start_at = excluded.slot_start_at,
         slot_end_at = excluded.slot_end_at,
         monetary_amount = excluded.monetary_amount,
         monetary_currency = excluded.monetary_currency,
         counterparty_contact_id = excluded.counterparty_contact_id,
         -- FIRST-WRITE-WINS (stored value outranks excluded), the
         -- evidence_blob precedent. The dispatcher happens to carry the old
         -- value forward, but the store is public: a bare upsert naming a
         -- different reception_record_id would silently REWRITE which
         -- visitor request this booking came from. Provenance that lies is
         -- worse than absent, so the column is write-once HERE, not merely by
         -- convention in one caller. (No backticks: inside a template literal.)
         reception_record_id = COALESCE(reception_record_id, excluded.reception_record_id),
         reception_endpoint_id = COALESCE(reception_endpoint_id, excluded.reception_endpoint_id),
         updated_at = excluded.updated_at,
         source_id = excluded.source_id,
         source_record_id = excluded.source_record_id,
         connection_id = excluded.connection_id,
         source_updated_at = excluded.source_updated_at,
         last_seen_at = excluded.last_seen_at,
         sync_state = excluded.sync_state,
         conflict_policy = excluded.conflict_policy,
         source_record_hash = excluded.source_record_hash,
         source_extension_blob = excluded.source_extension_blob,
         source_version_token = excluded.source_version_token`,
    ).run({
      id,
      title: input.title,
      lifecycle_state,
      state_changed_at,
      created_at,
      updated_at,
      slot_start_at: slotStart,
      slot_end_at: slotEnd,
      monetary_amount,
      monetary_currency,
      counterparty_contact_id: input.counterparty_contact_id ?? null,
      reception_record_id,
      reception_endpoint_id,
      source_id: sri.source_id,
      source_record_id: sri.source_record_id,
      connection_id: sri.connection_id,
      source_updated_at: sri.source_updated_at,
      last_seen_at: sri.last_seen_at,
      deleted_at: sri.deleted_at,
      sync_state: sri.sync_state,
      conflict_policy: sri.conflict_policy,
      source_record_hash: sri.source_record_hash,
      source_extension_blob: sri.source_extension_blob,
      source_version_token: sri.source_version_token,
    });
    if (hostSelection) {
      if (!assigned) receptionBookingHosts.save(id, hostSelection);
      if (lifecycle_state === 'confirmed' && !keepsConfirmedTime
        && slotStart !== null && slotEnd !== null && sri.deleted_at === null
        && (sri.sync_state === 'live' || sri.sync_state === 'stale_unreachable')) {
        receptionBookingHosts.enqueue(id, assigned ? 'moved' : 'confirmed', { start_at: slotStart, end_at: slotEnd }, now);
      } else if (lifecycle_state === 'cancelled' && before?.lifecycle_state === 'confirmed'
        && before.slot_start_at !== null && before.slot_end_at !== null) {
        receptionBookingHosts.enqueue(id, 'cancelled', { start_at: before.slot_start_at, end_at: before.slot_end_at }, now);
      }
    }
    const written = readBooking(id);
    if (!written) throw new Error(`writeBooking: row ${id} missing post-insert`);
    indexWorkEntity('booking', written);
    return written;
  });
  const writeBooking: WorkEntityStore['writeBooking'] = (input, now = Date.now()) =>
    writeBookingAtomically.immediate(input, now);

  const projectBooking = (row: BookingRow): Booking => {
    const booking = rowToBooking(row);
    const assigned = receptionBookingHosts.assignment(booking.id);
    if (assigned) booking.assigned_host = { name: assigned.host.name, notice: receptionBookingHosts.noticeFor(booking.id) };
    return booking;
  };
  const readBooking: WorkEntityStore['readBooking'] = (id) => {
    const row = bookingById.get(id) as BookingRow | undefined;
    return row ? projectBooking(row) : null;
  };

  const listBookings: WorkEntityStore['listBookings'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, true);
    const rows = db
      .prepare(
        // `id DESC` is a TIEBREAK, not decoration: paging with LIMIT/OFFSET over
        // a non-total order lets same-millisecond rows (seeded / imported in one
        // batch) duplicate or skip across pages. `getBookingHistory` and the
        // client-side sort both already tiebreak; this was the odd one out.
        `SELECT * FROM ${BOOKING_TABLE} ${where.sql}
         ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...where.params, norm.limit, norm.offset) as BookingRow[];
    return rows.map(projectBooking);
  };

  const dueBetween = (table: string, title: string, due: string, open: string) => db.prepare(
    `SELECT id, ${title} AS title, ${due} AS anchor_at FROM ${table}
     WHERE ${open} AND ${due} BETWEEN ? AND ? AND sync_state = 'live' AND deleted_at IS NULL ORDER BY ${due}, id`);
  const dueStatements = {
    task: dueBetween(TASK_TABLE, 'title', 'due_at', 'done = 0'),
    // D-325 — a promise made by an occasion or an asset has reminders of its own.
    commitment: dueBetween(COMMITMENT_TABLE, 'statement', 'promised_for_at', "lifecycle_state = 'pending' AND derivation <> 'rule_emitted'"),
    booking: dueBetween(BOOKING_TABLE, 'title', 'slot_start_at', "lifecycle_state NOT IN ('cancelled', 'completed', 'no_show')"),
  };
  const listDueBetween: WorkEntityStore['listDueBetween'] = (kind, from, until) => dueStatements[kind].all(from, until) as WorkDue[];

  const findBooking: WorkEntityStore['findBooking'] = (predicate, q) => {
    for (const b of listBookings(q)) {
      if (predicate(b)) return b;
    }
    return null;
  };

  const listConfirmedBookingOverlaps: WorkEntityStore['listConfirmedBookingOverlaps'] = (startAt, endAt, limit) =>
    db.prepare(`SELECT id, title, slot_start_at AS start_at, slot_end_at AS end_at
      FROM ${BOOKING_TABLE}
      WHERE ${CONFIRMED_BOOKING_AVAILABILITY_WHERE}
        AND slot_start_at < ? AND slot_end_at > ? AND slot_end_at > slot_start_at
      ORDER BY slot_end_at, id LIMIT ?`).all(endAt, startAt, limit) as CalendarBookingOverlap[];

  const deleteBooking: WorkEntityStore['deleteBooking'] = (id, opts) => {
    if (opts?.tombstone) {
      const now = opts.now ?? Date.now();
      const result = db
        .prepare(
          `UPDATE ${BOOKING_TABLE}
           SET sync_state = 'tombstoned', deleted_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, id);
      return result.changes > 0;
    }
    const result = db.prepare(`DELETE FROM ${BOOKING_TABLE} WHERE id = ?`).run(id);
    // Hard delete only. A TOMBSTONE keeps the row and its text, and the read
    // path re-filters tombstones off the join — so dropping the index entry
    // there would buy nothing and cost a rebuild if the row is ever restored.
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('booking', id));
    return result.changes > 0;
  };

  const countBookings: WorkEntityStore['countBookings'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, true);
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${BOOKING_TABLE} ${where.sql}`)
      .get(...where.params) as { n: number };
    return row.n;
  };

  const getBookingHistory: WorkEntityStore['getBookingHistory'] = (input) => {
    if (
      typeof input.counterparty_contact_id !== 'string'
      || input.counterparty_contact_id.trim().length === 0
      || input.counterparty_contact_id.length > 256
    ) {
      throw new WorkEntityValidationError(
        'counterparty_contact_id must be a non-empty string up to 256 characters',
        'counterparty_contact_id',
      );
    }
    if (
      input.exclude_booking_id !== undefined
      && (typeof input.exclude_booking_id !== 'string' || input.exclude_booking_id.length === 0)
    ) {
      throw new WorkEntityValidationError(
        'exclude_booking_id must be a non-empty string when supplied',
        'exclude_booking_id',
      );
    }
    if (
      input.limit !== undefined
      && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50)
    ) {
      throw new WorkEntityValidationError(
        'limit must be an integer between 1 and 50',
        'limit',
      );
    }
    const limit = input.limit ?? 10;
    const extra = input.exclude_booking_id !== undefined ? ' AND id <> ?' : '';
    const params = [
      input.counterparty_contact_id,
      ...(input.exclude_booking_id !== undefined ? [input.exclude_booking_id] : []),
    ];
    // History is an owner-side business lookup, not a live Source browse.
    // Keep terminal rows even if their import Source is later disabled or
    // unreachable; only explicit deletion removes a historical fact.
    const where = `WHERE deleted_at IS NULL
       AND lifecycle_state IN ('completed', 'no_show')
       AND counterparty_contact_id = ?${extra}`;
    const rows = db.prepare(
      `SELECT * FROM ${BOOKING_TABLE} ${where}
       ORDER BY state_changed_at DESC, id DESC LIMIT ?`,
    ).all(...params, limit) as BookingRow[];
    const count = db.prepare(
      `SELECT COUNT(*) AS n FROM ${BOOKING_TABLE} ${where}`,
    ).get(...params) as { n: number };
    return {
      counterparty_contact_id: input.counterparty_contact_id,
      total: count.n,
      entries: rows.map((row) => ({
        id: row.id,
        title: row.title,
        // The SQL closed-list makes this narrowing true at the same boundary.
        lifecycle_state: row.lifecycle_state as 'completed' | 'no_show',
        created_at: row.created_at,
        state_changed_at: row.state_changed_at,
        ...(row.slot_start_at !== null && row.slot_end_at !== null
          ? { slot_start_at: row.slot_start_at, slot_end_at: row.slot_end_at }
          : {}),
      })),
    };
  };

  // ── projects ────────────────────────────────────────────────────
  const writeProject: WorkEntityStore['writeProject'] = (input, now = Date.now()) => {
    validateProjectInput(input);
    const id = input.id ?? newId();
    const created_at = input.created_at ?? now;
    const updated_at = input.updated_at ?? now;
    const last_activity_at = input.last_activity_at ?? now;
    if (input.parent_project_id) {
      checkProjectHierarchyDepth(db, input.parent_project_id, id);
    }
    const sri = resolveSourceIdentity(input, now, internal, 'project');
    // Resume owns the deadline-reminder changes that clear the hold.
    if (input.id && (input.state !== 'paused' || sri.source_id !== RECUED_BUILTIN_SOURCE_ID('project'))
      && db.prepare(`SELECT 1 FROM ${PROJECT_TABLE} WHERE id=? AND work_hold_at IS NOT NULL`).get(id)) {
      throw new WorkEntityValidationError('Resume project work before changing its state.', 'state');
    }
    if (input.time_budget_minutes !== undefined && sri.source_id !== RECUED_BUILTIN_SOURCE_ID('project')) {
      throw new WorkEntityValidationError('Time budgets are available for Recued projects.', 'time_budget_minutes');
    }
    db.prepare(
      `INSERT INTO ${PROJECT_TABLE}
         (id, title, description, state, created_at, updated_at,
          target_completion_at, time_budget_minutes, last_activity_at, related_contact_ids,
          parent_project_id,
          source_id, source_record_id, connection_id, source_updated_at,
          last_seen_at, deleted_at, sync_state, conflict_policy,
          source_record_hash, source_extension_blob, source_version_token)
       VALUES
         (@id, @title, @description, @state, @created_at, @updated_at,
          @target_completion_at, @time_budget_minutes, @last_activity_at, @related_contact_ids,
          @parent_project_id,
          @source_id, @source_record_id, @connection_id, @source_updated_at,
          @last_seen_at, @deleted_at, @sync_state, @conflict_policy,
          @source_record_hash, @source_extension_blob, @source_version_token)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         state = excluded.state,
         updated_at = excluded.updated_at,
         target_completion_at = excluded.target_completion_at,
         time_budget_minutes = CASE
           WHEN @write_time_budget OR ${PROJECT_TABLE}.source_id IS NOT excluded.source_id THEN excluded.time_budget_minutes
           ELSE ${PROJECT_TABLE}.time_budget_minutes
         END,
         last_activity_at = excluded.last_activity_at,
         related_contact_ids = excluded.related_contact_ids,
         parent_project_id = excluded.parent_project_id,
         source_id = excluded.source_id,
         source_record_id = excluded.source_record_id,
         connection_id = excluded.connection_id,
         source_updated_at = excluded.source_updated_at,
         last_seen_at = excluded.last_seen_at,
         deleted_at = excluded.deleted_at,
         sync_state = excluded.sync_state,
         conflict_policy = excluded.conflict_policy,
         source_record_hash = excluded.source_record_hash,
         source_extension_blob = excluded.source_extension_blob,
         source_version_token = excluded.source_version_token`,
    ).run({
      id,
      title: input.title,
      description: input.description ?? null,
      state: input.state ?? 'active',
      created_at,
      updated_at,
      target_completion_at: input.target_completion_at ?? null,
      time_budget_minutes: input.time_budget_minutes ?? null,
      write_time_budget: input.time_budget_minutes === undefined ? 0 : 1,
      last_activity_at,
      related_contact_ids: stringifyArray(input.related_contact_ids),
      parent_project_id: input.parent_project_id ?? null,
      source_id: sri.source_id,
      source_record_id: sri.source_record_id,
      connection_id: sri.connection_id,
      source_updated_at: sri.source_updated_at,
      last_seen_at: sri.last_seen_at,
      deleted_at: sri.deleted_at,
      sync_state: sri.sync_state,
      conflict_policy: sri.conflict_policy,
      source_record_hash: sri.source_record_hash,
      source_extension_blob: sri.source_extension_blob,
      source_version_token: sri.source_version_token,
    });
    const written = readProject(id);
    if (!written) throw new Error(`writeProject: row ${id} missing post-insert`);
    indexWorkEntity('project', written);
    return written;
  };

  const readProject: WorkEntityStore['readProject'] = (id) => {
    const row = db.prepare(`SELECT * FROM ${PROJECT_TABLE} WHERE id = ?`).get(id) as
      | ProjectRow
      | undefined;
    return row ? rowToProject(row) : null;
  };

  const changeProjectWorkHold: WorkEntityStore['changeProjectWorkHold'] = (project, action, at) => {
    if (!db.inTransaction) throw new Error('Project holds require a transaction with the deadline reminders.');
    const setHold = db.prepare(`UPDATE ${PROJECT_TABLE} SET work_hold_at=? WHERE id=? AND created_at=?`);
    if (action === 'resume') setHold.run(null, project.id, project.created_at);
    const after = writeProject({ ...project, state: action === 'hold' ? 'paused' : 'active', updated_at: at, last_activity_at: at }, at);
    if (action === 'resume') return after;
    setHold.run(at, project.id, project.created_at);
    return { ...after, work_hold_at: at };
  };

  const listProjects: WorkEntityStore['listProjects'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, false, true);
    const rows = db
      .prepare(
        `SELECT * FROM ${PROJECT_TABLE} ${where.sql}
         ORDER BY last_activity_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...where.params, norm.limit, norm.offset) as ProjectRow[];
    return rows.map(rowToProject);
  };

  const findProject: WorkEntityStore['findProject'] = (predicate, q) => {
    for (const p of listProjects(q)) {
      if (predicate(p)) return p;
    }
    return null;
  };

  const deleteProject: WorkEntityStore['deleteProject'] = (id, opts) => {
    if (opts?.tombstone) {
      const now = opts.now ?? Date.now();
      const result = db
        .prepare(
          `UPDATE ${PROJECT_TABLE}
           SET sync_state = 'tombstoned', deleted_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, now, id);
      return result.changes > 0;
    }
    const result = db.prepare(`DELETE FROM ${PROJECT_TABLE} WHERE id = ?`).run(id);
    // Hard delete only. A TOMBSTONE keeps the row and its text, and the read
    // path re-filters tombstones off the join — so dropping the index entry
    // there would buy nothing and cost a rebuild if the row is ever restored.
    ftsDeleteRecord(db, WORK_ENTITY_FTS_TABLE, workEntityFtsKey('project', id));
    return result.changes > 0;
  };

  const countProjects: WorkEntityStore['countProjects'] = (q) => {
    const norm = normalizeListQuery(q);
    const where = buildListWhere(norm, false, true);
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${PROJECT_TABLE} ${where.sql}`)
      .get(...where.params) as { n: number };
    return row.n;
  };

  const walkByProjectIdStmt = db.prepare(
    `SELECT * FROM ${PROJECT_TABLE}
       WHERE id > ?
         AND sync_state IN ('live', 'stale_unreachable')
       ORDER BY id ASC
       LIMIT ?`,
  );
  const walkByProjectId: WorkEntityStore['walkByProjectId'] = (after_id, batch_size) => {
    const safe = Math.max(1, Math.min(batch_size, MAX_LIST_LIMIT));
    const rows = walkByProjectIdStmt.all(after_id, safe) as ProjectRow[];
    return rows.map(rowToProject);
  };

  // ── polymorphic ─────────────────────────────────────────────────
  const readByKind: WorkEntityStore['readByKind'] = (kind, id) => {
    if (!WORK_ENTITY_KIND_SET.has(kind)) return null;
    switch (kind) {
      case 'asset': { const a = readAsset(id); return a ? { _kind: 'asset', ...a } : null; }
      case 'task': {
        const t = readTask(id);
        return t ? { _kind: 'task', ...t } : null;
      }
      case 'note': {
        const n = readNote(id);
        return n ? { _kind: 'note', ...n } : null;
      }
      case 'commitment': {
        const c = readCommitment(id);
        return c ? { _kind: 'commitment', ...c } : null;
      }
      case 'project': {
        const p = readProject(id);
        return p ? { _kind: 'project', ...p } : null;
      }
      case 'booking': {
        const b = readBooking(id);
        return b ? { _kind: 'booking', ...b } : null;
      }
    }
  };

  const localIdBySourceIdentity: WorkEntityStore['localIdBySourceIdentity'] = (kind, source_id, source_record_id) => {
    if (!WORK_ENTITY_KIND_SET.has(kind)) return null;
    const row = db.prepare(`SELECT id FROM ${TABLE_FOR_KIND[kind]} WHERE source_id = ? AND source_record_id = ?`)
      .get(source_id, source_record_id) as { id: string } | undefined;
    return row?.id ?? null;
  };
  const readBySourceIdentity: WorkEntityStore['readBySourceIdentity'] = (kind, source_id, source_record_id) => {
    const id = localIdBySourceIdentity(kind, source_id, source_record_id);
    return id === null ? null : readByKind(kind, id);
  };

  const countByKind: WorkEntityStore['countByKind'] = (kind, query) => {
    switch (kind) {
      case 'asset': return countAssets(query);
      case 'task':
        return countTasks(query);
      case 'note':
        return countNotes(query);
      case 'commitment':
        return countCommitments(query);
      case 'project':
        return countProjects(query);
      case 'booking':
        return countBookings(query);
    }
  };

  const listByKind: WorkEntityStore['listByKind'] = (kind, query) => {
    if (!WORK_ENTITY_KIND_SET.has(kind)) {
      throw new WorkEntityValidationError(`unknown kind '${kind}'`, 'kind');
    }
    switch (kind) {
      case 'asset': return listAssets(query).map(asset => ({ _kind: 'asset' as const, ...asset }));
      case 'task':
        return listTasks(query).map((t) => ({ _kind: 'task' as const, ...t }));
      case 'note':
        return listNotes(query).map((n) => ({ _kind: 'note' as const, ...n }));
      case 'commitment':
        return listCommitments(query).map((c) => ({ _kind: 'commitment' as const, ...c }));
      case 'project':
        return listProjects(query).map((p) => ({ _kind: 'project' as const, ...p }));
      case 'booking':
        return listBookings(query).map((b) => ({ _kind: 'booking' as const, ...b }));
    }
  };

  // ── dirty-write state (D-192 P4) — dedicated UPDATE channel, never
  //    part of the full-row upsert column set (see the interface doc).
  const stagePendingWrite: WorkEntityStore['stagePendingWrite'] = (kind, id, pending) => {
    if (!WORK_ENTITY_KIND_SET.has(kind)) {
      throw new WorkEntityValidationError(`unknown kind '${kind}'`, 'kind');
    }
    const res = db
      .prepare(`UPDATE ${TABLE_FOR_KIND[kind]} SET pending_write_blob = ? WHERE id = ?`)
      .run(JSON.stringify(pending), id);
    return res.changes > 0;
  };

  const clearPendingWrite: WorkEntityStore['clearPendingWrite'] = (kind, id) => {
    if (!WORK_ENTITY_KIND_SET.has(kind)) {
      throw new WorkEntityValidationError(`unknown kind '${kind}'`, 'kind');
    }
    const res = db
      .prepare(
        `UPDATE ${TABLE_FOR_KIND[kind]} SET pending_write_blob = NULL
          WHERE id = ? AND pending_write_blob IS NOT NULL`,
      )
      .run(id);
    return res.changes > 0;
  };

  // Idempotent creates for notes, commitments and projects — the same shape as
  // `ensureTask`: read-then-insert under the writer lock, so two processes can
  // never both see absence and both create.
  const ensureNote: WorkEntityStore['ensureNote'] = (input, now = Date.now()) => {
    validateNoteInput(input);
    if (input.id.length === 0) throw new WorkEntityValidationError('id is required', 'id');
    const apply = db.transaction((): { note: Note; created: boolean } => {
      const existing = readNote(input.id);
      if (existing !== null) return { note: existing, created: false };
      return { note: writeNote(input, now), created: true };
    });
    return apply.immediate();
  };

  // A folder's cross-links become visible with all of their targets and FTS rows.
  const listMarkdownImportOrigins: WorkEntityStore['listMarkdownImportOrigins'] = folder =>
    db.prepare(`
      SELECT id, json_extract(source_extension_blob, '$.markdown_import.path') AS path,
        json_extract(source_extension_blob, '$.markdown_import.digest') AS digest
      FROM ${NOTE_TABLE}
      WHERE source_id = ? AND id GLOB 'note-import-*'
        AND CASE WHEN json_valid(source_extension_blob) THEN
          json_extract(source_extension_blob, '$.markdown_import.folder') = ?
          AND json_type(source_extension_blob, '$.markdown_import.path') = 'text'
          AND json_type(source_extension_blob, '$.markdown_import.digest') = 'text' END
      ORDER BY id
    `).all(RECUED_BUILTIN_SOURCE_ID('note'), folder) as Array<{ id: string; path: string; digest: string }>;

  const writeImportedNotes: WorkEntityStore['writeImportedNotes'] = (prepare, now = Date.now()) => db.transaction(() => {
    const { inputs, updates, result, afterWrite } = prepare();
    const notes = inputs.map(input => {
      const saved = ensureNote(input, now);
      if (!saved.created) throw new RpcError('resource_changed', 'An import destination changed. Review the folder again.', 409);
      return saved.note;
    });
    const updated = updates.map(({ prior, body, source_extension_blob }) => ({
      prior,
      note: writeNote({
        ...prior, body, source_extension_blob, expected_revision: noteEditRevision(prior),
        updated_at: now, last_user_action_at: now,
      }, now),
    }));
    afterWrite?.([...notes, ...updated.map(row => row.note)]);
    return { notes, updated, result };
  }).immediate();

  const insertNoteTasks = (tasks: Array<TaskWriteInput & { id: string }>, now: number): Task[] => tasks.map(input => {
    const saved = ensureTask(input, now);
    if (!saved.created) throw new RpcError('resource_changed', 'A checklist task changed before saving. Review the note again.', 409);
    return saved.task;
  });

  const writeNoteTasks: WorkEntityStore['writeNoteTasks'] = (prepare, now = Date.now()) => db.transaction(() => {
    const { prior, body, tasks } = prepare();
    if (!tasks.length) return { prior, note: prior, tasks: [] };
    const written = insertNoteTasks(tasks, now);
    const note = writeNote({ ...prior, body, expected_revision: noteEditRevision(prior), updated_at: now, last_user_action_at: now }, now);
    return { prior, note, tasks: written };
  }).immediate();

  const createNoteChecklist: WorkEntityStore['createNoteChecklist'] = (requestId, requestHash, prepare, now = Date.now()) =>
    db.transaction(() => {
      const receipt = db.prepare<[string], { note_id: string | null; request_hash: string }>(
        'SELECT note_id, request_hash FROM data_note_checklist_receipts WHERE request_id = ?',
      ).get(requestId);
      if (receipt) {
        if (receipt.request_hash !== requestHash) throw new RpcError('resource_changed', 'This request already started another checklist.', 409);
        const note = receipt.note_id ? readNote(receipt.note_id) : null;
        if (!note || !noteHasLocalHistory(note)) throw new RpcError('not_found', 'The checklist created by this request is unavailable.', 404);
        return { note, tasks: [], created: false };
      }
      const id = newId();
      const { title, body, tasks } = prepare(id);
      const saved = ensureNote({ id, source_id: RECUED_BUILTIN_SOURCE_ID('note'), title, body }, now);
      if (!saved.created) throw new RpcError('resource_changed', 'The checklist destination changed. Try again.', 409);
      const written = insertNoteTasks(tasks, now);
      db.prepare('INSERT INTO data_note_checklist_receipts (request_id, note_id, request_hash) VALUES (?, ?, ?)')
        .run(requestId, id, requestHash);
      return { note: saved.note, tasks: written, created: true };
    }).immediate();

  const ensureCommitment: WorkEntityStore['ensureCommitment'] = (input, now = Date.now()) => {
    validateCommitmentInput(input);
    if (input.id.length === 0) throw new WorkEntityValidationError('id is required', 'id');
    const apply = db.transaction((): { commitment: Commitment; created: boolean } => {
      const existing = readCommitment(input.id);
      if (existing !== null) return { commitment: existing, created: false };
      return { commitment: writeCommitment(input, now), created: true };
    });
    return apply.immediate();
  };

  const ensureProject: WorkEntityStore['ensureProject'] = (input, now = Date.now()) => {
    validateProjectInput(input);
    if (input.id.length === 0) throw new WorkEntityValidationError('id is required', 'id');
    const apply = db.transaction((): { project: Project; created: boolean } => {
      const existing = readProject(input.id);
      if (existing !== null) return { project: existing, created: false };
      return { project: writeProject(input, now), created: true };
    });
    return apply.immediate();
  };

  const writeProjectCopy: WorkEntityStore['writeProjectCopy'] = (requestId, requestHash, prepare, now = Date.now()) =>
    db.transaction(() => {
      const receipt = db.prepare('SELECT request_hash,project_id,task_count FROM project_copy_receipts WHERE request_id=?')
        .get(requestId) as { request_hash: string; project_id: string; task_count: number } | undefined;
      if (receipt) {
        if (receipt.request_hash !== requestHash) throw new WorkEntityValidationError('This project copy request was already used.');
        return { result: { project_id: receipt.project_id, task_count: receipt.task_count } };
      }
      const projectId = newId();
      const plan = prepare(projectId);
      const project = writeProject({ ...plan.project, id: projectId }, now);
      const tasks = plan.tasks.map(input => writeTask(input, now));
      const before = plan.linkedTask;
      const link = before ? {
        before, after: writeTask({ ...before, parent_project_id: project.id, updated_at: now }, now),
      } : undefined;
      const result = { project_id: project.id, task_count: tasks.length };
      db.prepare('INSERT INTO project_copy_receipts VALUES (?,?,?,?)')
        .run(requestId, requestHash, project.id, tasks.length);
      return { result, created: { project, tasks, link } };
    }).immediate();

  const writeProjectReplan: WorkEntityStore['writeProjectReplan'] = (requestId, requestHash, prepare, now = Date.now()) =>
    db.transaction(() => {
      const prior = db.prepare(`SELECT request_hash, project_id, target_completion_at, task_count
        FROM project_replan_receipts WHERE request_id = ?`).get(requestId) as
        (ProjectReplanResult & { request_hash: string }) | undefined;
      if (prior) {
        const { request_hash, ...result } = prior;
        if (request_hash !== requestHash) throw new RpcError('resource_changed', 'This save request was already used. Review the current dates again.', 409);
        return { result };
      }
      const { project, target, tasks } = prepare();
      const after = writeProject({ ...project, target_completion_at: target, updated_at: now, last_activity_at: now }, now);
      const moved = tasks.map(({ before, due_at }) => ({
        before, after: writeTask({ ...before, due_at, updated_at: now }, now),
      }));
      const result = { project_id: project.id, target_completion_at: target, task_count: moved.length };
      db.prepare(`INSERT INTO project_replan_receipts
        (request_id, request_hash, project_id, target_completion_at, task_count) VALUES (?, ?, ?, ?, ?)`)
        .run(requestId, requestHash, result.project_id, result.target_completion_at, result.task_count);
      return { result, writes: { before: project, after, tasks: moved } };
    }).immediate();

  const hasProjectCloseout: WorkEntityStore['hasProjectCloseout'] = address =>
    db.prepare('SELECT 1 FROM project_closeout_receipts WHERE project_id=? AND project_created_at=? LIMIT 1')
      .get(address.project_id, address.project_created_at) !== undefined;

  const readProjectCloseout: WorkEntityStore['readProjectCloseout'] = (address, id) => {
    const row = db.prepare(`
      SELECT rowid,closed_at,record_json FROM project_closeout_receipts
      WHERE project_id=? AND project_created_at=? ${id === undefined ? '' : 'AND request_id=?'}
      ORDER BY closed_at DESC,rowid DESC LIMIT 1
    `).get(address.project_id, address.project_created_at, ...(id === undefined ? [] : [id])) as
      { rowid: number; closed_at: number; record_json: string } | undefined;
    if (!row) return null;
    const previous = db.prepare(`
      SELECT request_id FROM project_closeout_receipts
      WHERE project_id=? AND project_created_at=? AND (closed_at<? OR (closed_at=? AND rowid<?))
      ORDER BY closed_at DESC,rowid DESC LIMIT 1
    `).get(address.project_id, address.project_created_at, row.closed_at, row.closed_at, row.rowid) as
      { request_id: string } | undefined;
    const record = JSON.parse(row.record_json) as StoredProjectCloseout;
    return { record, ...(previous ? { previous_id: previous.request_id } : {}) };
  };

  const writeProjectCloseout: WorkEntityStore['writeProjectCloseout'] = (requestId, requestHash, prepare) =>
    db.transaction(() => {
      const prior = db.prepare('SELECT request_hash,record_json FROM project_closeout_receipts WHERE request_id=?')
        .get(requestId) as { request_hash: string; record_json: string } | undefined;
      if (prior) {
        if (prior.request_hash !== requestHash) throw new WorkEntityValidationError('This closeout request was already used.');
        const saved = JSON.parse(prior.record_json) as StoredProjectCloseout;
        return { receipt: saved.receipt };
      }
      const { project, tasks, record } = prepare();
      const { closed_at: at, destination } = record.receipt;
      const after = writeProject({ ...project, state: 'completed', updated_at: at, last_activity_at: at }, at);
      const moved = tasks.map(before => {
        if (!destination) throw new WorkEntityValidationError('Choose a destination for the tasks being moved.');
        return { before, after: writeTask({ ...before, parent_project_id: destination.id, updated_at: at }, at) };
      });
      db.prepare(`INSERT INTO project_closeout_receipts
        (request_id,request_hash,project_id,project_created_at,closed_at,record_json) VALUES (?,?,?,?,?,?)`)
        .run(requestId, requestHash, project.id, project.created_at, at, JSON.stringify(record));
      return { receipt: record.receipt, writes: { before: project, after, tasks: moved } };
    }).immediate();

  const ensureBooking: WorkEntityStore['ensureBooking'] = (input, now = Date.now()) => {
    validateBookingInput(input);
    if (input.id.length === 0) throw new WorkEntityValidationError('id is required', 'id');
    const apply = db.transaction((): { booking: Booking; created: boolean } => {
      const existing = readBooking(input.id);
      if (existing !== null) return { booking: existing, created: false };
      return { booking: writeBooking(input, now), created: true };
    });
    return apply.immediate();
  };
  const store: WorkEntityStore = {
    listBodyLinkOwners: query => workBodyLinkOwners(db, query),
    listDeletedWork,
    moveWorkToDeleted,
    restoreDeletedWork,
    summarizeContactRelationships,
    writeTask,
    listTaskEventDeadlines,
    listCalendarFollowUps,
    calendarMeetingNotes: createCalendarMeetingNoteLinks(db),
    reconcileTaskEventDeadline: reconcileTaskEventDeadline.immediate,
    setTaskChecklistChecked,
    listLocalTaskDependents,
    writeTaskDeadlineReview,
    taskRepeats,
    ensureTask,
    readTask,
    taskDuplicates: createTaskDuplicateStore(db, { readTask, getSource, findCrossSourceTaskCandidates }),
    listTasks,
    findTask,
    deleteTask,
    countTasks,
    walkByTaskId,
    findCrossSourceTaskCandidates,
    writeNote,
    listNoteVersions,
    bindNoteVersionFiles: files => { noteVersionFiles = files; },
    previewNoteVersion,
    restoreNoteVersion: restoreNoteVersion.immediate,
    noteProcedures: createNoteProcedureStore(db, readNote),
    appendSharedNote,
    appendSavedNote,
    ensureNote,
    listMarkdownImportOrigins,
    writeImportedNotes,
    writeNoteTasks,
    createNoteChecklist,
    readNote,
    listNotes,
    findNote,
    deleteNote,
    countNotes,
    walkByNoteId,
    recordNoteAccess,
    listNoteAccess,
    writeCommitment,
    ensureCommitment,
    readCommitment,
    listCommitments,
    listTaskCommitmentBlockers,
    findCommitment,
    deleteCommitment,
    countCommitments,
    writeAsset, ensureAsset, dryRun, readAsset, readAssets, readAssetEffective, readAssetsEffective,
    hasDefaultAssetProjection() { return this.readAssetEffective === readAssetEffective && this.readAssetsEffective === readAssetsEffective; },
    listAssets, listAssetIdsOnLoan, assetCandidates, countAssets, listHouseholdAssets, listAssetsWithHolder, assetLoan, assetServices, deleteAsset, walkByAssetId, walkAssetsForClassUpdates, walkAssetsForEvidenceRefresh,
    listAssetChildren: id => (db.prepare(`SELECT * FROM ${ASSET_TABLE} WHERE belongs_to=? AND deleted_at IS NULL ORDER BY id`).all(id) as AssetRow[]).map(rowToAsset),
    listPursuitTasks,
    bindAssetObservations, moveAssetObservations, listAssetObservationBindings, listAssetObservationBindingsForAssets, allowAssetAutomaticUpdates, assetObservationHandoffs, writeAssetObservations, assetReadingHistory, assetReadingHistories, withAssetReadingHistories, assetReadingAt, recordAttributeReading, addAssetEvidence,
    readingCorrections,
    pendingAssetRetirements, acknowledgeAssetRetirement,
    writeBooking,
    receptionBookingHosts,
    ensureBooking,
    readBooking,
    listBookings,
    listDueBetween,
    listConfirmedBookingOverlaps,
    listReceptionBookingBusy,
    listUnassignedReceptionBookingBusy,
    listReceptionConfirmedBookings,
    findBooking,
    deleteBooking,
    countBookings,
    getBookingHistory,
    writeProject,
    ensureProject,
    readProject,
    listProjects,
    findProject,
    deleteProject,
    countProjects,
    walkByProjectId,
    registerSource,
    unregisterSource,
    getSource,
    listSources,
    readByKind,
    localIdBySourceIdentity,
    readBySourceIdentity,
    countByKind,
    readSnapshot: read => db.transaction(read).deferred(),
    projectDatePlans: createProjectDatePlanStore(db),
    changeProjectWorkHold,
    writeProjectCopy,
    writeProjectReplan,
    hasProjectCloseout,
    readProjectCloseout,
    writeProjectCloseout,
    listByKind,
    listRecordIdentitiesForSource,
    searchIdsByText,
    searchPageByText,
    assetTypeSearchTerms,
    matchTextsByQuery,
    checkSpelling: (query: string): FtsWordCheck[] =>
      checkQuerySpelling(db, WORK_ENTITY_FTS_TABLE, query),
    deleteRecordsForSource,
    countRecordsForSource,
    reconcileTaskCompletion: (sourceId, connection, completedState) => db.prepare(
      `UPDATE ${TASK_TABLE} SET done = 1, source_record_hash = NULL
       WHERE source_id = ? AND connection_id = ? AND source_record_id IS NOT NULL
         AND state = ? AND done = 0 AND pending_write_blob IS NULL
         AND sync_state = 'live' AND deleted_at IS NULL`,
    ).run(sourceId, connection, completedState).changes,
    stagePendingWrite,
    clearPendingWrite,
  };
  nativeAssetProjections.set(store, { hasDefaultAssetProjection: store.hasDefaultAssetProjection, readAssetEffective, readAssetsEffective });
  return store;
};

// ────────────────────────────────────────────────────────────────
// Module-level exports — referenced by tests + downstream housekeeping
// ────────────────────────────────────────────────────────────────

export {
  WORK_ENTITY_KINDS,
  TABLE_FOR_KIND,
};
export const ALL_SYNC_STATES = SYNC_STATES;
import { consumeScheduledLocalAuthority } from '../scheduled-local-authority-context.js';
