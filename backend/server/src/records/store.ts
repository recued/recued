import { currentResourceReview, resourceReviewHash, withResourceReview } from '../resource-review.js';
import { recordLocalMutation, withLocalMutationScope } from '../local-mutation-context.js';
import { afterLocalCommit, commitLocalTransaction } from '../local-transaction.js';
import type { LocalUpdateInverse } from '../local-update-undo-context.js';
import {
  csvCell as sharedCsvCell,
  ORDERED_FIELD_KINDS,
  ORDERED_RECORD_KEYS,
} from '@recued/contracts';
import {
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECORDS_DEFAULT_BYTE_QUOTA,
  RECORDS_DEFAULT_OUTBOX_QUOTA,
  RECORDS_DEFAULT_PAGE_SIZE,
  RECORDS_DEFAULT_ROW_QUOTA,
  RECORDS_QUOTA_NO_LIMIT,
  RECORDS_DECIMAL_SCALE,
  RECORDS_MAX_CAUSAL_DEPTH,
  RECORDS_MAX_CAUSAL_FANOUT,
  RECORDS_MAX_GET_MANY_IDS,
  RECORDS_MAX_ID_BYTES,
  recordNameFields,
  RECORDS_MAX_IN_ITEMS,
  RECORDS_MAX_INDEXED_STRING_BYTES,
  RECORDS_MAX_PAGE_SIZE,
  RECORDS_MAX_PREDICATES,
  RECORDS_MAX_BATCH_OPS,
  RECORDS_RECIPE_BATCH_MAX,
  RECORDS_MAX_QUERY_ROWS,
  RECORDS_MAX_ROW_BYTES,
  RECORDS_MAX_TEXT_BYTES,
  RECORDS_IMPORT_ECHO_CHARS,
  RECORDS_IMPORT_HEADER_LIMIT,
  RECORDS_IMPORT_PREVIEW_LIMIT,
  RECORDS_IMPORT_SAMPLE_LIMIT,
  RecordsContractError,
  RpcError,
  isRecordsExecutionBinding,
  isRecordsRowIncarnation,
  type RecordsErrorCode,
  type RecordsImportFailure,
  type RecordsImportPreviewRow,
  type RecordsImportRowOutcome,
  type RecordsImportResult,
  type EntitySchemaIngredientInput,
  type IngredientManifest,
  type RecipeDefinition,
  type RecordsAuthorBinding,
  type RecordsChange,
  type RecordsChangeFeed,
  type RecordsChangeQuery,
  type RecordsCsvExportEnvelope,
  type RecordsEventPointer,
  type RecordsExportEnvelope,
  type RecordsAction,
  type RecordsExecutionBinding,
  type RecordsExecutionCall,
  type ReviewedResource,
  isRecordsBatchAction,
  type RecordsFieldKind,
  createRecordsAggregator,
  createRecordsGroupedAggregator,
  isRecordsViewGroupField,
  validateRecordsGroupBy,
  type RecordsBatchAllow,
  type RecordsGroupedAggregateResult,
  validateRecordsAggregateSelect,
  type RecordsFieldSnapshot,
  type RecordsFieldEditApplyRequest,
  type RecordsFieldEditResult,
  type RecordsFieldEditReview,
  type RecordsFieldEditReviewRequest,
  type RecordsDuplicateListRequest,
  type RecordsDuplicateList,
  type RecordsDuplicateMergeRequest,
  type RecordsDuplicateReceipt,
  type RecordsDuplicateReview,
  type RecordsDuplicateReviewRequest,
  type RecordsDuplicateRow,
  type RecordsDuplicateScope,
  type RecordsDuplicateUndoRequest,
  type RecordsFilter,
  type RecordsFriendlyRecord,
  type RecordsGlobalQuotaSnapshot,
  type RecordsGroupCounts,
  type RecordsGroupKey,
  type RecordsHistoryPage,
  type RecordsHistoryRequest,
  type RecordsMutationCause,
  type RecordsNamespaceState,
  type RecordsNamespaceView,
  type RecordsOutboxOverview,
  type RecordsOutboxStatus,
  type RecordsOwnerGetResponse,
  type RecordsOwnerRecordDiagnostics,
  type RecordsOwnerSearchRequest,
  type RecordsOwnerSearchResult,
  type RecordsImportConflictMode,
  type RecordsPackRef,
  type RecordsQuotaSnapshot,
  type RecordsRetentionPolicy,
  type RecordsSchemaSnapshot,
  type RecordsSlot,
  type RecordsTriggeredRun,
  type RecordsWatcherAttempt,
  type RecordsTrashMoveRequest,
  type RecordsTrashScope,
  type RecordsUpdateReviewFence,
  type RunRecordsUpdate,
} from '@recued/contracts';
import { hashRecipe } from '@recued/recipes';
import { csvColumns, getTransform } from '@recued/transforms';
import {
  dateFormatRefusal,
  dateMismatchMessage,
  planCsvImport,
  validateCsvImportSpec,
  type CsvImportSpec,
} from './csv-import.js';
import type { RecordsImportAudit } from './import-audit.js';
import { createRecordsImportUndo, sameImportUndoStamp, type ImportUndoPlanRow, type ImportUndoStamp,
  type RecordsImportUndo } from './import-undo.js';
import { createRecordsRelated, type RecordsRelatedLinkRow } from './related-records.js';
import { createRecordsDuplicateReceipts } from './duplicate-receipts.js';
import { createRetainerLedger, type RetainerLedger } from './retainer-ledger.js';
import { createRecordsTrash, type RecordsTrash } from './trash.js';
import { kindsSinceAfter, kindsSinceMigration, type RecordsKindSince, type RecordsKindsSince } from './kinds-since.js';
import type { PreapprovalCodec } from '../storage/preapproval-codec.js';
import type {
  RecordsMigrationFinalizeStep,
  RecordsMigrationPlan,
  RecordsMigrationTransformStep,
  RecordsMigrationVerifyStep,
} from './migration.js';
import {
  deriveRecordsSubscriberBindings,
  recordsSubscriberMatches,
  type RecordsSubscriberBinding,
} from './subscribers.js';
import {
  recordsNamespaceReviewDigest,
  recordsOwnerPolicyDigest,
} from './review-fence.js';

const ROW_TABLE = 'core_records';
const TASK_TIME_PROJECT_TABLE = 'task_time_entry_projects';
export const BILLABLE_HOURS_OWNER = { publisher: 'recued-core', pack_slug: 'billable-hours' } as const;
export const INVOICE_BOOK_OWNER = { publisher: 'recued-core', pack_slug: 'invoice-book' } as const;
const NAMESPACE_TABLE = 'core_record_namespaces';
const REVERSE_TABLE = 'core_record_reverse_refs';
const OUTBOX_TABLE = 'core_record_outbox';
const RETENTION_TABLE = 'core_record_retention';
const META_TABLE = 'core_record_meta';
const RECEIPT_TABLE = 'core_record_migration_receipts';
const FIELD_EDIT_RECEIPT_TABLE = 'core_record_field_edit_receipts';
const MIGRATION_TABLE = 'core_record_migrations';
const MIGRATION_STEP_TABLE = 'core_record_migration_steps';
const OUTBOX_DELIVERY_TABLE = 'core_record_outbox_deliveries';
const CURSOR_TABLE = 'core_record_cursors';

/** One export envelope is fully materialized (it carries a digest over the whole
 *  selection), so it is bounded by accounting rather than by streaming. */
const RECORDS_MAX_EXPORT_BYTES = 64 * 1024 * 1024;

const SLOT_NAMES: readonly RecordsSlot[] = [
  'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10',
  'dec1', 'dec2', 'dec3', 'dec4', 'dec5',
  's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10',
  't1', 't2',
  'd1', 'd2', 'd3',
  'dt1', 'dt2', 'dt3',
  'b1', 'b2', 'b3', 'b4', 'b5',
  'r1', 'r2', 'r3', 'r4', 'r5',
];
const INDEXED_SLOTS = SLOT_NAMES.filter((slot) => !slot.startsWith('t'));
const SLOT_SET = new Set<string>(SLOT_NAMES);

/** A task's time lives in Billable Hours, including entries saved before project attribution. */
export const hasSavedTaskTime = (db: Database.Database, taskId: string, taskCreatedAt: number): boolean => {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(NAMESPACE_TABLE)) return false;
  if (db.prepare(`SELECT 1 FROM ${TASK_TIME_PROJECT_TABLE} WHERE task_id=? AND task_created_at=? LIMIT 1`).get(taskId, taskCreatedAt)) return true;
  const { publisher, pack_slug } = BILLABLE_HOURS_OWNER;
  const ns = db.prepare(`SELECT schema_json FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`)
    .get(publisher, pack_slug) as { schema_json: string } | undefined;
  if (!ns) return false;
  const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
  const slot = schema.entities.entry?.fields.find(field => field.key === 'task_ref')?.slot;
  return !!slot && SLOT_SET.has(slot) && !!db.prepare(`SELECT 1 FROM ${ROW_TABLE}
    WHERE publisher=? AND pack_slug=? AND kind='entry' AND ${slot}=? LIMIT 1`)
    .get(publisher, pack_slug, `recued/task/${taskId}/${taskCreatedAt}`);
};
const SUPPRESSED_CAUSES = new Set<RecordsMutationCause>([
  'migration',
  'retention',
  'uninstall_purge',
  'owner_bulk_delete',
  'owner_trash',
  'owner_import_undo',
  'owner_duplicate_merge',
  'owner_retainer_close',
]);
/** Causes that are history and nothing more (D-437 ruling 3: an import starts no recipe). The event is written as already
 *  delivered, so a record's history has it, and no watcher, no waiting count and no notice per record does. */
const HISTORY_ONLY_CAUSES = new Set<RecordsMutationCause>(['import']);
/** Whether a change waits in the outbox for its watchers, and so counts against its limit. */
const waitsForWatchers = (cause: RecordsMutationCause): boolean =>
  !SUPPRESSED_CAUSES.has(cause) && !HISTORY_ONLY_CAUSES.has(cause);
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const encoder = new TextEncoder();

interface NamespaceRow {
  publisher: string;
  pack_slug: string;
  state: string;
  version: number | null;
  from_version: number | null;
  target_version: number | null;
  storage_schema_hash: string | null;
  declaration_hash: string | null;
  target_storage_schema_hash: string | null;
  migration_id: string | null;
  schema_json: string;
  operations_json: string;
  migration_plans_json: string;
  artifact_digest: string;
  review_artifact_digest: string | null;
  activation_generation: number;
  state_generation: number;
  data_generation: number;
  row_count: number;
  payload_bytes: number;
  row_limit: number;
  byte_limit: number;
  outbox_count: number;
  outbox_limit: number;
  subscriber_digest: string;
  subscribers_json: string;
  last_known_state: string | null;
  detected_at: number | null;
  reason: string | null;
  evidence_ref: string | null;
  updated_at: number;
  /** `RecordsKindsSince` */
  kinds_since_json: string;
}

interface MigrationRow {
  publisher: string;
  pack_slug: string;
  migration_id: string;
  plan_digest: string;
  from_version: number;
  target_version: number;
  lock_generation: number;
  target_storage_schema_hash: string;
  target_declaration_hash: string;
  target_artifact_digest: string;
  target_schema_json: string;
  route_schemas_json: string;
  artifact_pins_json: string;
  target_operations_json: string;
  target_migration_plans_json: string;
  target_subscriber_digest: string;
  target_subscribers_json: string;
  required_steps_json: string;
  ordered_steps_json: string;
  reserved_byte_delta: number;
  status: 'running' | 'complete' | 'failed';
  error: string | null;
  started_at: number;
  updated_at: number;
}

interface MigrationStepRow {
  cursor: string;
  rows_changed: number;
  complete: number;
  args_hash: string;
  op: string;
}

export interface RecordsMigrationRequiredStep {
  recipe_digest: string;
  step_id: string;
  args_hash: string;
  op: string;
}

type PhysicalValue = string | number | bigint | null;
type PhysicalFields = Record<RecordsSlot, PhysicalValue>;
type RowShape = PhysicalFields & {
  resource_incarnation: string;
  publisher: string;
  pack_slug: string;
  kind: string;
  pk: string;
  version: number;
  revision: number;
  created_at: number;
  updated_at: number;
  created_by: string;
  updated_by: string;
  payload_bytes: number;
};

interface CursorPayload {
  v: 1;
  publisher: string;
  pack_slug: string;
  version: number;
  /** Bound so an activation replacement can DROP a namespace's cursors rather
   *  than compare against them — install/promote/orphan/purge all invalidate. */
  activation_generation: number;
  operation_digest: string;
  entity: string;
  filters_hash: string;
  sort: string;
  nav: 'next' | 'prev';
  boundary_id: string;
  boundary_value: CursorValue;
}

type CursorValue =
  | { type: 'null' }
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'bigint'; value: string };

export interface RecordsInstallInput {
  owner: RecordsPackRef;
  version: number;
  storage_schema_hash: string;
  declaration_hash: string;
  artifact_digest: string;
  /** The digest the owner's review computes for this artifact (over the authored recipe bodies, before lowering), so
   *  the next review can tell this pack unchanged. `artifact_digest` binds the lowered runtime bodies and never equals
   *  it. Absent ⇒ NULL, and the next review reads the pack as changed, as before. */
  review_artifact_digest?: string;
  schema: RecordsSchemaSnapshot;
  bindings: Record<string, RecordsAuthorBinding | RecordsExecutionBinding>;
  migration_plans?: readonly RecordsMigrationPlan[];
  subscriber_digest?: string;
  subscribers?: readonly RecordsSubscriberBinding[];
  expected_state_generation?: number;
}

export type RecordsNamespaceSummary = RecordsNamespaceView;

export type RecordsOwnerSearchInput = RecordsOwnerSearchRequest;

interface TaskTimeProjectAttribution {
  entry_id: string;
  task_id: string;
  task_created_at: number;
  project_id: string | null;
  project_created_at: number | null;
}

interface RecordsTrashSnapshot {
  label?: string;
  values: Record<string, unknown>;
  populated_fields: Pick<RecordsFieldSnapshot, 'key' | 'kind'>[];
  references: Array<{ kind: string; id: string; incarnation: string }>;
  created_at: number;
  created_by: string;
  task_time?: Omit<TaskTimeProjectAttribution, 'entry_id'>;
}

interface ProjectTimeLedgerEntry {
  task_id: string;
  task_created_at: number;
  minutes: number;
  billable: 0 | 1;
}

/** D-437 §4.4 — one record of an import beside the pack's own. */
export type RecordsImportComparison =
  | { state: 'new'; op: { entity: string; action: 'create'; args: Record<string, unknown> } }
  | { state: 'same' }
  /** `seen` changes with every change of the pack's record, and when it is deleted and made again. */
  | { state: 'changed'; seen: string; changes: Array<{ field: string; from: unknown; to: unknown }>;
      op: { entity: string; action: 'update'; args: Record<string, unknown> } }
  /** The pack cannot take it as it is. */
  | { state: 'refused'; reason: string };

export interface RecordsStore {
  /** Companion state for the owner-only retainer service and the billing guards. */
  retainerLedger: RetainerLedger;
  installedBinding(owner: RecordsPackRef, entity: string, action: RecordsAction): RecordsExecutionBinding | undefined;
  importUndo?: Pick<RecordsImportUndo, 'latest' | 'review' | 'apply'>;
  trash?: RecordsTrash;
  /** Host-only review using the normal write validators in a rolled-back
   * transaction. No row, event, accounting or change notice is published. */
  reviewMutation(binding: RecordsExecutionBinding, args: Record<string, unknown>,
    approved?: readonly ReviewedResource[]): ReviewedResource[];
  /** New owner review only: refresh CAS values by rehearsing the same intent
   * under rollback. This supplies arguments, never execution authority. */
  rebaseMutation(binding: RecordsExecutionBinding, args: Record<string, unknown>,
    prior: readonly ReviewedResource[]): Record<string, unknown>;
  /** Host-only identity for version-bound approval; never an agent row field. */
  reviewSnapshot(owner: RecordsPackRef, entity: string, id: string):
    { record: RecordsFriendlyRecord; incarnation: string } | null;
  installNamespace(input: RecordsInstallInput): RecordsNamespaceSummary;
  execute(call: RecordsExecutionCall): unknown;
  /** D-437 §4.4 — what saving these records through this batch operation would do, each held against the pack's own by the
   *  fields it carries. Nothing is written. */
  compareImport(binding: RecordsExecutionBinding, records: readonly { entity: string; id: string; values: Record<string, unknown> }[]): RecordsImportComparison[];
  /** D-437 §4.5 — an import has saved the last of its records: open pages read once. */
  announceImported(owner: RecordsPackRef, entity: string): void;
  getNamespace(owner: RecordsPackRef): RecordsNamespaceSummary | null;
  /** `getNamespace(owner)?.state` alone: reads only the lifecycle columns and
   * decodes no schema, for a caller that checks ready and version per request. */
  getNamespaceState(owner: RecordsPackRef): RecordsNamespaceState | null;
  listNamespaces(): RecordsNamespaceSummary[];
  listKinds(owner: RecordsPackRef): Array<{ kind: string; rows: number; payload_bytes: number }>;
  /** D-403 — every pack's kinds with rows: their rows and bytes, the oldest `updated_at`, and the rows
   *  created at or after `since` with their bytes. One grouped read of the row table. */
  ownerKindAges(since: number): Array<{ owner: RecordsPackRef; kind: string; rows: number; payload_bytes: number;
    oldest_updated_at: number | null; added_since: number; added_bytes_since: number }>;
  /** D-403 — a kind's rows last saved before `before`: how many, their bytes, the oldest and newest. */
  ownerCountOlderThan(owner: RecordsPackRef, kind: string, before: number): { rows: number; payload_bytes: number;
    oldest: number | null; newest: number | null };
  /** D-403 — delete up to `limit` of a kind's rows last saved before `before`, oldest first, each through
   *  the owner delete (`deleteRecord` under `owner_bulk_delete`: CAS, references, quota and outbox as any
   *  owner delete, and no watcher event, so no recipe wakes). A row another row restricts stays and is
   *  counted in `blocked`; `skip` passes over that many oldest rows, which are the ones held so far. */
  ownerDeleteOlderThan(owner: RecordsPackRef, kind: string, before: number, limit?: number, skip?: number):
    { deleted: number; blocked: number; payload_bytes: number };
  /** D-403 — a kind's rows by one of its own dates (`field`: a required `date` or `datetime` field of its
   *  schema) before `cutoff` (a `YYYY-MM-DD` day for a date, an epoch ms for a datetime), not by when each
   *  row was saved: a backfill saves months of readings on one day. How many, their bytes, the oldest
   *  and newest of that date. Read through the slot's own index. */
  ownerCountDatedBefore(owner: RecordsPackRef, kind: string, field: string, cutoff: string | number): { rows: number;
    payload_bytes: number; oldest: string | number | null; newest: string | number | null };
  /** D-403 — delete up to `limit` of those rows, oldest of that date first, as `ownerDeleteOlderThan` does.
   *  ⛔ A row saved at or after `savedBefore` stays: one written while the purge runs is not one the owner
   *  was shown. The next batch starts `after` the last row this one read (a backfill landing between
   *  batches cannot shift a skip count), and `last` is that row. */
  ownerDeleteDatedBefore(owner: RecordsPackRef, kind: string, field: string, cutoff: string | number, savedBefore: number,
    limit?: number, after?: { value: string | number; pk: string }):
    { deleted: number; blocked: number; payload_bytes: number; last?: { value: string | number; pk: string } };
  ownerSearch(input: RecordsOwnerSearchInput): RecordsOwnerSearchResult;
  /** Host-only report through the Records aggregate's indexed scan and work budget.
   * Each filter object adds predicates, so a field can have both range bounds. */
  ownerGroupedAggregate(input: {
    owner: RecordsPackRef;
    entity: string;
    /** Restrict the scan to this indexed exact-match or in-list filter. */
    scope_field: string;
    filters: readonly Record<string, unknown>[];
    group_by: string;
    select: NonNullable<RecordsExecutionBinding['select']>;
    exclude_task_time_attributions?: true;
  }): RecordsGroupedAggregateResult;
  readTaskTimeProject(entryId: string, incarnation: string): Omit<TaskTimeProjectAttribution, 'entry_id'> | undefined;
  /** Called in the transaction that saves or moves a time entry. */
  recordTaskTimeProject(input: TaskTimeProjectAttribution, move?: { expected_incarnation: string }): void;
  ownerProjectTimeEntries(input: { project_id: string; project_created_at: number; from: string; through: string }): Iterable<ProjectTimeLedgerEntry>;
  /** Stream unclaimed time in Invoice Book's owner review transaction. */
  ownerUnbilledTime(through: string): Iterable<{ engagement_id: string; worked_on: string; minutes: number }>;
  ownerGet(owner: RecordsPackRef, entity: string, id: string): RecordsFriendlyRecord | null;
  ownerInspect(owner: RecordsPackRef, entity: string, id: string, expectedIncarnation?: string): RecordsOwnerGetResponse;
  related: Pick<ReturnType<typeof createRecordsRelated>, 'list' | 'link' | 'unlink'>;
  reviewFieldEdit(input: RecordsFieldEditReviewRequest): RecordsFieldEditReview;
  applyFieldEdit(input: RecordsFieldEditApplyRequest): RecordsFieldEditResult;
  duplicates?: {
    available(scope: RecordsDuplicateScope): boolean;
    list(input: RecordsDuplicateListRequest): RecordsDuplicateList;
    review(input: RecordsDuplicateReviewRequest): RecordsDuplicateReview;
    merge(input: RecordsDuplicateMergeRequest): RecordsDuplicateReceipt;
    undo(input: RecordsDuplicateUndoRequest): Promise<RecordsDuplicateReceipt>;
    prune(): void;
  };
  ownerDelete(input: {
    owner: RecordsPackRef;
    entity: string;
    id: string;
    expected_version: number;
    expected_revision: number;
    expected_incarnation?: string;
    principal: string;
  }): { deleted: true; id: string; revision: number };
  setQuota(owner: RecordsPackRef, input: { row_limit?: number; byte_limit?: number; outbox_limit?: number }): RecordsQuotaSnapshot;
  getGlobalQuota(): RecordsGlobalQuotaSnapshot;
  setGlobalQuota(input: { row_limit?: number; byte_limit?: number; outbox_limit?: number }): RecordsGlobalQuotaSnapshot;
  setRetention(owner: RecordsPackRef, entity: string, policy: RecordsRetentionPolicy): void;
  getRetention(owner: RecordsPackRef): Record<string, RecordsRetentionPolicy>;
  runRetention(owner: RecordsPackRef, now?: number, batchSize?: number): { deleted: number; blocked: string[] };
  exportNamespace(owner: RecordsPackRef, entity?: string): RecordsExportEnvelope;
  exportNamespaceCsv(owner: RecordsPackRef, entity?: string): RecordsCsvExportEnvelope;
  orphanNamespace(owner: RecordsPackRef, expectedStateGeneration?: number): RecordsNamespaceSummary;
  purgeNamespace(owner: RecordsPackRef, confirmation: string): { rows_deleted: number; events_deleted: number };
  ownerPurgeNamespace(owner: RecordsPackRef, confirmation: string): { rows_deleted: number; events_deleted: number };
  auditAccounting(owner: RecordsPackRef): {
    coherent: boolean;
    expected_rows: number;
    expected_bytes: number;
    expected_outbox: number;
  };
  repairAccounting(owner: RecordsPackRef): RecordsNamespaceSummary;
  /** Per-entity installed natural key, canonically ordered. Read by the upgrade
   *  authority: a natural key is NOT part of `storage_schema_hash`, so without
   *  this a key added or changed at a version bump takes the schema-unchanged
   *  sweep and leaves existing rows at ids the new key does not derive. */
  getEntityNaturalKeys(owner: RecordsPackRef): Record<string, string[]>;
  isInstalledOperationId(operationId: string): boolean;
  isInstalledCatalogOperation(catalogSlug: string, operationKey: string): boolean;
  listOutbox(owner: RecordsPackRef, status?: 'pending' | 'delivered' | 'dead_letter'): RecordsEventPointer[];
  /** P2/F2 — one bounded, chronological page of this pack's change history.
   *  Read-only over the outbox rows the write path already emits; adds no state. */
  listChanges(query: RecordsChangeQuery, reviewViewId?: string): RecordsChangeFeed;
  listRecordHistory(query: RecordsHistoryRequest): RecordsHistoryPage;
  getChange(owner: RecordsPackRef, eventId: string): RecordsEventPointer | null;
  getOutboxOverview(owner: RecordsPackRef, status?: RecordsOutboxStatus, limit?: number): RecordsOutboxOverview;
  retireOutboxEvent(owner: RecordsPackRef, eventId: string, confirmation: string): boolean;
  acknowledgeEvent(eventId: string, subscriberDigest: string): boolean;
  deadLetterEvent(eventId: string, reason: string): boolean;
  listPendingDeliveries(limit?: number): RecordsOutboxDelivery[];
  /** Live, read-only status of both the event and its exact subscriber receipt. */
  isDeliveryPending(eventId: string, bindingDigest: string): boolean;
  /** What the writes of a run started by a change are marked with, read back from that change's receipt: for a run that
   *  goes on after its question was answered, which no delivery hands it to again. Undefined for any other run, and once
   *  the receipt is gone (30 days after the change). */
  watcherRunMark(eventId: string, runId: string): Pick<Required<RecordsExecutionCall>, 'root_event_id' | 'causal_depth' | 'watcher_digest'> | undefined;
  acknowledgeDelivery(eventId: string, bindingDigest: string, attempt?: RecordsWatcherAttempt): boolean;
  failDelivery(eventId: string, bindingDigest: string, reason: string, maxRetries?: number, attempt?: RecordsWatcherAttempt): boolean;
  explainIndexes(): string[];
  beginMigration(input: RecordsMigrationStartInput): RecordsMigrationView;
  getMigration(owner: RecordsPackRef): RecordsMigrationView | null;
  getInstalledMigrationPlans(owner: RecordsPackRef): RecordsMigrationPlan[];
  runMigrationTransform(input: RecordsMigrationStepRunInput): RecordsMigrationBatchResult;
  runMigrationVerify(input: RecordsMigrationVerifyRunInput): RecordsMigrationBatchResult;
  runMigrationFinalizer(input: RecordsMigrationFinalizeRunInput): RecordsMigrationBatchResult;
  promoteMigration(input: RecordsMigrationPromoteInput): RecordsNamespaceSummary;
  preflightMigration(input: RecordsMigrationPreflightInput): RecordsMigrationPreflightResult;
  acquireExecutionLease(input: RecordsExecutionLeaseInput): RecordsExecutionLease;
  fenceNamespace(input: RecordsNamespaceFenceInput): RecordsNamespaceFence;
  waitForNamespaceQuiescence(input: RecordsNamespaceQuiescenceInput): Promise<RecordsNamespaceQuiescenceResult>;
  releaseNamespaceFence(fence: RecordsNamespaceFence): void;
  /** Final synchronous CAS immediately before update mutation. */
  assertUpdateReviewFence(fence: RecordsUpdateReviewFence): void;
  countActiveExecutionLeases(owner: RecordsPackRef): number;
  /** The review digest kept when the installed artifact was installed (`RecordsInstallInput.review_artifact_digest`);
   *  null when none was kept or there is no namespace. */
  reviewArtifactDigest(owner: RecordsPackRef): string | null;
}

export interface RecordsExecutionLeaseTarget {
  binding: RecordsExecutionBinding;
}

export interface RecordsExecutionLeaseInput {
  lease_id: string;
  recipe_id: string;
  caller_pack: string;
  targets: readonly RecordsExecutionLeaseTarget[];
}

export interface RecordsExecutionLease {
  lease_id: string;
  release(): void;
}

export interface RecordsNamespaceFenceInput {
  owner: RecordsPackRef;
  expected_activation_generation: number;
}

export interface RecordsNamespaceFence {
  fence_id: string;
  owner: RecordsPackRef;
  activation_generation: number;
}

export interface RecordsNamespaceQuiescenceInput extends RecordsNamespaceFence {
  timeout_ms: number;
}

export interface RecordsNamespaceLeaseBlocker {
  lease_id: string;
  recipe_id: string;
  caller_pack: string;
}

export interface RecordsNamespaceQuiescenceResult {
  drained: boolean;
  blockers: RecordsNamespaceLeaseBlocker[];
}

export interface RecordsMigrationStartInput {
  owner: RecordsPackRef;
  migration_id: string;
  plan_digest: string;
  from_version: number;
  target_version: number;
  target_storage_schema_hash: string;
  target_declaration_hash: string;
  target_artifact_digest: string;
  target_schema: RecordsSchemaSnapshot;
  route_schemas?: Record<string, RecordsSchemaSnapshot>;
  /** Immutable provenance digests for every source/intermediate/target
   * artifact selected by the route review. */
  artifact_pins: Record<string, string>;
  target_bindings: Record<string, RecordsExecutionBinding>;
  target_migration_plans?: readonly RecordsMigrationPlan[];
  target_subscriber_digest: string;
  target_subscribers: readonly RecordsSubscriberBinding[];
  required_steps: readonly RecordsMigrationRequiredStep[];
  /** Full classified literal bodies in execution order. Identities alone are
   * insufficient to resume safely while offline after a crash. */
  ordered_steps: ReadonlyArray<RecordsMigrationSelectedStep>;
  expected_state_generation: number;
  /** Positive target growth proven by the rolled-back exact preflight. */
  reserved_byte_delta?: number;
}

export interface RecordsMigrationSelectedStep {
  recipe_digest: string;
  step: RecordsMigrationTransformStep | RecordsMigrationVerifyStep | RecordsMigrationFinalizeStep;
}

export interface RecordsMigrationView {
  owner: RecordsPackRef;
  migration_id: string;
  plan_digest: string;
  from_version: number;
  target_version: number;
  lock_generation: number;
  status: 'running' | 'complete' | 'failed';
  target_schema: RecordsSchemaSnapshot;
  reserved_byte_delta: number;
  started_at: number;
  updated_at: number;
  error?: string;
}

interface RecordsMigrationRunBase {
  owner: RecordsPackRef;
  migration_id: string;
  lock_generation: number;
  recipe_digest: string;
  batch_size?: number;
}

export interface RecordsMigrationStepRunInput extends RecordsMigrationRunBase {
  step: RecordsMigrationTransformStep;
}
export interface RecordsMigrationVerifyRunInput extends RecordsMigrationRunBase {
  step: RecordsMigrationVerifyStep;
}
export interface RecordsMigrationFinalizeRunInput extends RecordsMigrationRunBase {
  step: RecordsMigrationFinalizeStep;
  required_receipts: ReadonlyArray<{
    recipe_digest: string;
    step_id: string;
    args_hash: string;
  }>;
}
export interface RecordsMigrationBatchResult {
  done: boolean;
  cursor: string;
  rows_changed: number;
}
export interface RecordsMigrationPromoteInput {
  owner: RecordsPackRef;
  migration_id: string;
  lock_generation: number;
  /** As `RecordsInstallInput.review_artifact_digest`, for the version promoted to. Absent ⇒ NULL. */
  review_artifact_digest?: string;
  finalizer: {
    recipe_digest: string;
    step_id: string;
    args_hash: string;
  };
}

export interface RecordsMigrationPreflightInput {
  start: RecordsMigrationStartInput;
  ordered_steps: ReadonlyArray<RecordsMigrationSelectedStep>;
}

export interface RecordsMigrationPreflightResult {
  batches: number;
  rows_changed: number;
  byte_delta: number;
}

export interface RecordsOutboxDelivery {
  event: RecordsEventPointer;
  subscriber: RecordsSubscriberBinding;
  root_event_id: string;
  causal_depth: number;
  watcher_digest?: string;
  retry_count: number;
}

/** What the Records store tells the run ledger (D-410 slice 2): a record, or a whole pack's, is gone. */
export interface RecordsRunLedger {
  forgetRecord(owner: RecordsPackRef, entity: string, id: string): void;
  forgetPack(owner: RecordsPackRef): void;
}

export interface CreateRecordsStoreOptions {
  now?: () => number;
  id?: () => string;
  importUndoCodec?: PreapprovalCodec;
  /** D-221 — sink for the one-per-import audit fact (see `import-audit.ts`).
   *
   *  ⚠ A TYPED EVENT, NOT AN `AuditLogStore`. The records store owns no audit
   *  table and should not learn about one; the server turns the fact into an
   *  activity row, exactly as it does for `onGatewayCall`. Optional so a store
   *  without a sink still imports — but ⛔ an UNWIRED sink is silence, so the
   *  boot wiring is asserted in `records-import-audit.test.ts` rather than
   *  trusted. */
  onImport?: (event: RecordsImportAudit) => void;
  /** D-282 B4 — sink for "a row in this pack changed", so a screen can redraw.
   *
   *  ⛔⛔ AN UNWIRED SINK IS SILENCE, which is what this whole slice is repairing:
   *  `packs-panel.ts` has declared and implemented `refreshAppView()` since the Use
   *  tab shipped and NOTHING has ever called it, so every open pack view has gone
   *  stale after a write by a schedule, a webhook, the AI, a peer or the owner's
   *  other device. The boot wiring below is asserted by a test against the real
   *  composer, exactly as `onImport`'s is, because "someone forgot to wire it" is the
   *  failure this shape invites — twice now.
   *
   *  ⚠ CALLED WHERE THE WATCHER OUTBOX IS, so it inherits that suppression list:
   *  `migration`, `retention`, `uninstall_purge` and `owner_bulk_delete` emit
   *  nothing. A file import tells one change for the whole file, with an empty `id` (D-437). Import undo publishes its
   *  refresh notifications after its receipt commits, without a watcher event. The suppression list stops the operations re-triggering RECIPES,
   *  which is a different question from whether a SCREEN should redraw — an owner
   *  bulk delete is a case a refresh would want. Splitting the two policies is a
   *  change to the write path, not to this option.
   *
   *  ⚠ A throwing sink must never fail a write that already committed. */
  onChange?: (event: RecordsChangeNotice) => void;
  /** D-410 slice 2 — the ledger of which records runs nobody watched made or changed (`run-record-ledger-store.ts`),
   *  kept while a record it names exists (spec §15.6). It forgets a record's entries in the transaction that deletes
   *  the record, whoever deletes it (the owner, a run, a purge by date, retention, an import's undo), and a pack's
   *  with its namespace's purge. ⛔ An unwired ledger keeps the entries of records that are gone. */
  runLedger?: RecordsRunLedger;
}

/** What changed, for a surface that only needs to know whether to re-read.
 *  Deliberately thinner than `RecordsEventPointer`: no revision, no changed
 *  fields, no causal chain — a screen redraws or it does not. */
export interface RecordsChangeNotice {
  owner: RecordsPackRef;
  entity: string;
  id: string;
  op: 'insert' | 'update' | 'delete';
}

/** What one imported row did. `'skipped'` and `'updated'` are reachable only
 *  under the matching `on_conflict` mode; a failure is a throw, never a value. */
type RowOutcome = 'written' | 'replayed' | 'updated' | 'skipped';

/** D-292 — how much of an import's text is re-read to echo its header. A header
 *  row is one record at the top of the file; 64 KiB holds any real one many
 *  times over, and a file whose first record is longer is not a spreadsheet
 *  anyone can map by eye (the echo is display-only — the import's own parse of
 *  the whole text is what decides everything written). */
const IMPORT_HEADER_PREFIX_CHARS = 64 * 1024;

/** D-292 — a string the import ECHOES back (a header name, a preview cell), cut
 *  to `RECORDS_IMPORT_ECHO_CHARS` with a trailing `…`. Never applied to anything
 *  written: a preview row shows at most a screenful, the rehearsal used it all. */
const echoText = (value: string): string =>
  value.length > RECORDS_IMPORT_ECHO_CHARS
    ? `${value.slice(0, RECORDS_IMPORT_ECHO_CHARS)}…`
    : value;

const fail = (
  code: ConstructorParameters<typeof RecordsContractError>[0],
  message: string,
  details?: Record<string, unknown>,
  retryable = false,
): never => {
  throw new RecordsContractError(code, message, { details, retryable });
};

const requireValue = <T>(value: T | null | undefined, code: 'records_not_found' | 'records_incoherent', message: string): T => {
  if (value === null || value === undefined) fail(code, message);
  return value as T;
};

const assertPackRef = (owner: RecordsPackRef): void => {
  if (!owner || typeof owner.publisher !== 'string' || owner.publisher.length === 0
    || typeof owner.pack_slug !== 'string' || owner.pack_slug.length === 0) {
    fail('records_invalid', 'a verified publisher and pack slug are required');
  }
};

const bytes = (value: string): number => encoder.encode(value).byteLength;

/** The smallest string strictly greater than every string starting with
 *  `prefix`, under binary collation — i.e. the exclusive upper bound of the
 *  prefix range. Increments the last code point below U+10FFFF and drops the
 *  U+10FFFF tail after it. `null` when no such string exists (an all-U+10FFFF
 *  prefix), where the range is unbounded above. */
const lexicographicSuccessor = (prefix: string): string | null => {
  const points = [...prefix];
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const code = points[index]!.codePointAt(0)!;
    if (code < 0x10ffff) {
      // Skip the surrogate block so the successor stays well-formed.
      const next = code === 0xd7ff ? 0xe000 : code + 1;
      return [...points.slice(0, index), String.fromCodePoint(next)].join('');
    }
  }
  return null;
};

/** Lone surrogates survive JS string validation and byte-length checks, but
 *  SQLite stores UTF-8 — so they land as U+FFFD. Two distinct inputs then read
 *  back identical while having hashed to DIFFERENT natural ids, which both
 *  defeats uniqueness and turns an exact retry into a conflict instead of a
 *  replay. Refuse them at the boundary rather than persisting a value the store
 *  cannot represent. */
const hasLoneSurrogate = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0xd800 || code > 0xdfff) continue;
    if (code >= 0xdc00) return true; // Trailing surrogate with no lead.
    const next = value.charCodeAt(index + 1);
    if (Number.isNaN(next) || next < 0xdc00 || next > 0xdfff) return true;
    index += 1; // Well-formed pair.
  }
  return false;
};

const assertId = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) {
    fail('records_invalid', 'record id must be a non-empty string without NUL');
  }
  const id = value as string;
  if (hasLoneSurrogate(id)) {
    fail('records_invalid', 'record id contains an unpaired UTF-16 surrogate');
  }
  if (bytes(id) > RECORDS_MAX_ID_BYTES) {
    fail('records_invalid', `record id exceeds ${RECORDS_MAX_ID_BYTES} UTF-8 bytes`);
  }
  return id;
};

const assertSafePositive = (value: unknown, name: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    fail('records_invalid', `${name} must be a positive safe integer`);
  }
  return value as number;
};

const assertSafeNonNegative = (value: unknown, name: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    fail('records_invalid', `${name} must be a non-negative safe integer`);
  }
  return value as number;
};

/** Reject exotic runtime values even when an internal caller bypasses JSON. */
const assertJsonTree = (value: unknown, path = '$', seen = new Set<object>()): void => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('records_invalid', `${path} contains a non-finite number`);
    return;
  }
  if (typeof value !== 'object') fail('records_invalid', `${path} is not JSON data`);
  const object = value as object;
  if (seen.has(object)) fail('records_invalid', `${path} is cyclic`);
  seen.add(object);
  if (Array.isArray(value)) {
    for (let idx = 0; idx < value.length; idx += 1) {
      if (!Object.hasOwn(value, idx)) fail('records_invalid', `${path} contains a sparse array`);
      assertJsonTree(value[idx], `${path}[${idx}]`, seen);
    }
  } else {
    const record = value as Record<PropertyKey, unknown>;
    const proto = Object.getPrototypeOf(record);
    if (proto !== Object.prototype && proto !== null) fail('records_invalid', `${path} is not a plain object`);
    for (const rawKey of Reflect.ownKeys(record)) {
      if (typeof rawKey !== 'string') {
        fail('records_invalid', `${path} contains a symbol key`);
      }
      const key = rawKey as string;
      if (key === '__proto__' || key === 'prototype' || key === 'constructor' || key.includes('.')) {
        fail('records_invalid', `${path}.${key} is not a safe own-property key`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (!descriptor || descriptor.get || descriptor.set) fail('records_invalid', `${path}.${key} is an accessor`);
      assertJsonTree(descriptor!.value, `${path}.${key}`, seen);
    }
  }
  seen.delete(object);
};

export const recordsPathValue = (root: Record<string, unknown>, path: string): { present: boolean; value: unknown } => {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)
      || !Object.hasOwn(current, segment)) return { present: false, value: undefined };
    current = (current as Record<string, unknown>)[segment];
  }
  return { present: true, value: current };
};

const setPath = (root: Record<string, unknown>, path: string, value: unknown): void => {
  const segments = path.split('.');
  let cursor = root;
  for (let idx = 0; idx < segments.length - 1; idx += 1) {
    const segment = segments[idx];
    const next = cursor[segment];
    if (next === undefined) cursor[segment] = {};
    cursor = cursor[segment] as Record<string, unknown>;
  }
  cursor[segments[segments.length - 1]] = value;
};

const leafPaths = (value: Record<string, unknown>, prefix = ''): string[] => {
  const out: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
      const nested = leafPaths(child as Record<string, unknown>, path);
      if (nested.length === 0) out.push(path);
      else out.push(...nested);
    } else {
      out.push(path);
    }
  }
  return out;
};

const encodeDecimal = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^[+-]?[0-9]+(?:\.[0-9]{1,4})?$/.test(value)) {
    fail('records_invalid', `decimal must be an ASCII fixed-point string with at most ${RECORDS_DECIMAL_SCALE} fractional digits`);
  }
  const input = value as string;
  const negative = input.startsWith('-');
  const unsigned = input.replace(/^[+-]/, '');
  const [whole, fraction = ''] = unsigned.split('.');
  const scaled = BigInt(whole) * 10n ** BigInt(RECORDS_DECIMAL_SCALE)
    + BigInt(fraction.padEnd(RECORDS_DECIMAL_SCALE, '0'));
  const signed = negative ? -scaled : scaled;
  if (signed < INT64_MIN || signed > INT64_MAX) fail('records_invalid', 'decimal exceeds signed 64-bit scaled range');
  return signed;
};

const decodeDecimal = (value: number | bigint): string => {
  const scaled = typeof value === 'bigint' ? value : BigInt(value);
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const base = 10n ** BigInt(RECORDS_DECIMAL_SCALE);
  return `${negative ? '-' : ''}${abs / base}.${(abs % base).toString().padStart(RECORDS_DECIMAL_SCALE, '0')}`;
};

const encodeDate = (value: unknown): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail('records_invalid', 'date must be canonical YYYY-MM-DD');
  }
  const input = value as string;
  // `Date.UTC(0..99, ...)` silently adds 1900, so validate through the ISO
  // parser instead. Four-digit proleptic years (including 0000..0099) are part
  // of the admitted canonical grammar and must not be rejected accidentally.
  const date = new Date(`${input}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input) {
    fail('records_invalid', `'${input}' is not a real calendar date`);
  }
  return input;
};

const encodeDatetime = (value: unknown): number => {
  if (typeof value !== 'string') {
    fail('records_invalid', 'datetime must be an offset-bearing ISO timestamp without leap seconds');
  }
  const input = value as string;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(input);
  if (match === null) {
    return fail('records_invalid', 'datetime must be an offset-bearing ISO timestamp without leap seconds');
  }
  // Date.parse normalizes invalid calendar/time components (for example,
  // 2023-02-29 and 24:00) instead of rejecting them. Validate every component
  // before using the parser so distinct invalid wire values cannot silently
  // converge on a different stored instant.
  encodeDate(`${match[1]}-${match[2]}-${match[3]}`);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[8] === 'Z' ? 0 : Number(match[10]);
  const offsetMinute = match[8] === 'Z' ? 0 : Number(match[11]);
  if (hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    fail('records_invalid', 'datetime contains an invalid clock or UTC-offset component');
  }
  const parsed = Date.parse(input);
  if (!Number.isSafeInteger(parsed)) fail('records_invalid', 'datetime is outside the supported epoch-ms range');
  return parsed;
};

const canonicalRef = (value: unknown): { encoded: string; kind: string; id: string } => {
  if (typeof value !== 'string' || value.split('/').length !== 2) {
    fail('records_invalid', 'reference must contain exactly one unescaped slash');
  }
  const input = value as string;
  const [kind, encodedId] = input.split('/');
  if (!/^[a-z][a-z0-9_]*$/.test(kind) || encodedId.length === 0) {
    fail('records_invalid', 'reference kind/id is malformed');
  }
  let id: string;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    return fail('records_invalid', 'reference contains malformed percent encoding');
  }
  assertId(id);
  const canonical = `${kind}/${encodeURIComponent(id)}`;
  if (canonical !== input) fail('records_invalid', 'reference is not canonically percent encoded');
  return { encoded: canonical, kind, id };
};

const normalizeField = (field: RecordsFieldSnapshot, value: unknown): PhysicalValue => {
  if (value === null || value === undefined) return null;
  switch (field.kind) {
    case 'id': return assertId(value);
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)
        || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        return fail('records_invalid', `field '${field.key}' requires a finite number (integer values must be safe)`);
      }
      // Collapse -0 to 0. SQLite reads -0 back as +0, while replay-equality and
      // the update no-op check both use `Object.is` — so persisting -0 makes an
      // exact create retry look like a DIFFERENT row (conflict instead of
      // replay) and makes `0 → -0` look like a real edit (revision bump plus a
      // watcher event for a value the store cannot even represent).
      return value === 0 ? 0 : value;
    case 'decimal': return encodeDecimal(value);
    case 'string':
      if (typeof value !== 'string' || bytes(value) > RECORDS_MAX_INDEXED_STRING_BYTES) {
        return fail('records_invalid', `field '${field.key}' requires at most ${RECORDS_MAX_INDEXED_STRING_BYTES} UTF-8 bytes`);
      }
      if (hasLoneSurrogate(value)) {
        return fail('records_invalid', `field '${field.key}' contains an unpaired UTF-16 surrogate`);
      }
      return value;
    case 'text':
      if (typeof value !== 'string' || bytes(value) > RECORDS_MAX_TEXT_BYTES) {
        return fail('records_invalid', `field '${field.key}' requires at most ${RECORDS_MAX_TEXT_BYTES} UTF-8 bytes`);
      }
      if (hasLoneSurrogate(value)) {
        return fail('records_invalid', `field '${field.key}' contains an unpaired UTF-16 surrogate`);
      }
      return value;
    case 'date': return encodeDate(value);
    case 'datetime': return encodeDatetime(value);
    case 'boolean':
      if (typeof value !== 'boolean') return fail('records_invalid', `field '${field.key}' requires a boolean`);
      return value ? 1 : 0;
    case 'ref': return canonicalRef(value).encoded;
  }
};

const wireValue = (field: RecordsFieldSnapshot, value: PhysicalValue): unknown => {
  if (value === null) return null;
  if (field.kind === 'decimal') return decodeDecimal(value as number | bigint);
  if (field.kind === 'datetime') return new Date(Number(value)).toISOString();
  if (field.kind === 'boolean') return value === 1 || value === 1n;
  return value;
};

const emptyPhysical = (): PhysicalFields => Object.fromEntries(
  SLOT_NAMES.map((slot) => [slot, null]),
) as PhysicalFields;

const logicalPayloadBytes = (id: string, values: PhysicalFields): number => {
  let total = bytes(id);
  for (const slot of SLOT_NAMES) {
    const value = values[slot];
    if (value === null) continue;
    total += typeof value === 'string' ? bytes(value) : bytes(String(value));
  }
  if (total > RECORDS_MAX_ROW_BYTES) fail('records_invalid', `record exceeds ${RECORDS_MAX_ROW_BYTES} logical bytes`);
  return total;
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
};

const csvCell = (value: unknown): string => {
  const rendered = value === null || value === undefined
    ? ''
    : typeof value === 'string'
      ? value
      : typeof value === 'object'
        ? canonicalJson(value)
        : String(value);
  // ⚠ NEUTRALISATION ADDED 2026-09-18 via the shared `csvCell`; `alwaysQuote`
  //   preserves this file's uniformly-quoted rows. Rendering stays local —
  //   objects canonicalise here for a stable hash, which is this surface's
  //   concern and not the escaper's.
  return sharedCsvCell(rendered, { alwaysQuote: true });
};

// The columns `stateFromRow` reads, and all that `getNamespaceState` selects.
// Typing the row as this Pick makes reading any other column a compile error.
const NAMESPACE_STATE_COLUMNS = [
  'state', 'version', 'from_version', 'target_version', 'storage_schema_hash', 'declaration_hash',
  'target_storage_schema_hash', 'migration_id', 'last_known_state', 'detected_at', 'reason',
  'evidence_ref', 'updated_at',
] as const satisfies readonly (keyof NamespaceRow)[];
type NamespaceStateRow = Pick<NamespaceRow, typeof NAMESPACE_STATE_COLUMNS[number]>;

// The columns a record read (`ownerGet`, `ownerInspect`) takes from its namespace: the
// state it checks and the schema it decodes. `SELECT *` also copied the pack's
// operations, subscribers and migration plans out of SQLite on every read (15.5 KB of
// operations for invoice-book). Typed as this Pick, like the state row above.
const NAMESPACE_READ_COLUMNS = [
  'publisher', 'pack_slug', 'state', 'schema_json',
] as const satisfies readonly (keyof NamespaceRow)[];
type NamespaceReadRow = Pick<NamespaceRow, typeof NAMESPACE_READ_COLUMNS[number]>;

const stateFromRow = (row: NamespaceStateRow): RecordsNamespaceState => {
  if (row.state === 'ready') return {
    state: 'ready',
    version: row.version!,
    storage_schema_hash: row.storage_schema_hash!,
    declaration_hash: row.declaration_hash!,
  };
  if (row.state === 'migrating') return {
    state: 'migrating',
    from_version: row.from_version!,
    target_version: row.target_version!,
    target_storage_schema_hash: row.target_storage_schema_hash!,
    migration_id: row.migration_id!,
  };
  if (row.state === 'orphaned') return {
    state: 'orphaned',
    last_version: row.version!,
    storage_schema_hash: row.storage_schema_hash!,
    declaration_hash: row.declaration_hash!,
  };
  return {
    state: 'incoherent',
    last_known_state: row.last_known_state ?? 'unknown',
    detected_at: row.detected_at ?? row.updated_at,
    reason: row.reason ?? 'namespace metadata is incoherent',
    ...(row.evidence_ref ? { evidence_ref: row.evidence_ref } : {}),
  };
};

const ensureSchema = (db: Database.Database): void => {
  const slotSql = [
    ...Array.from({ length: 10 }, (_, idx) => `n${idx + 1} REAL`),
    ...Array.from({ length: 5 }, (_, idx) => `dec${idx + 1} INTEGER`),
    ...Array.from({ length: 10 }, (_, idx) => `s${idx + 1} TEXT COLLATE BINARY`),
    't1 TEXT', 't2 TEXT',
    'd1 TEXT', 'd2 TEXT', 'd3 TEXT',
    'dt1 INTEGER', 'dt2 INTEGER', 'dt3 INTEGER',
    ...Array.from({ length: 5 }, (_, idx) => `b${idx + 1} INTEGER CHECK (b${idx + 1} IS NULL OR b${idx + 1} IN (0,1))`),
    'r1 TEXT', 'r2 TEXT', 'r3 TEXT', 'r4 TEXT', 'r5 TEXT',
  ].join(',\n');
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${ROW_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      kind TEXT NOT NULL,
      pk TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version > 0),
      revision INTEGER NOT NULL CHECK (revision >= 0),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      payload_bytes INTEGER NOT NULL CHECK (payload_bytes >= 0),
      ${slotSql},
      PRIMARY KEY (publisher, pack_slug, kind, pk)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${TASK_TIME_PROJECT_TABLE} (
      entry_id TEXT PRIMARY KEY NOT NULL,
      entry_incarnation TEXT NOT NULL,
      task_id TEXT NOT NULL,
      task_created_at INTEGER NOT NULL,
      project_id TEXT,
      project_created_at INTEGER,
      CHECK ((project_id IS NULL) = (project_created_at IS NULL))
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS task_time_entry_projects_project_idx
      ON ${TASK_TIME_PROJECT_TABLE}(project_id, project_created_at);

    CREATE TABLE IF NOT EXISTS ${NAMESPACE_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('ready','migrating','orphaned','incoherent')),
      version INTEGER,
      from_version INTEGER,
      target_version INTEGER,
      storage_schema_hash TEXT,
      declaration_hash TEXT,
      target_storage_schema_hash TEXT,
      migration_id TEXT,
      schema_json TEXT NOT NULL,
      operations_json TEXT NOT NULL,
      migration_plans_json TEXT NOT NULL DEFAULT '[]',
      artifact_digest TEXT NOT NULL,
      review_artifact_digest TEXT,
      activation_generation INTEGER NOT NULL,
      state_generation INTEGER NOT NULL,
      data_generation INTEGER NOT NULL,
      row_count INTEGER NOT NULL,
      payload_bytes INTEGER NOT NULL,
      row_limit INTEGER NOT NULL,
      byte_limit INTEGER NOT NULL,
      outbox_count INTEGER NOT NULL,
      outbox_limit INTEGER NOT NULL,
      subscriber_digest TEXT NOT NULL,
      subscribers_json TEXT NOT NULL,
      last_known_state TEXT,
      detected_at INTEGER,
      reason TEXT,
      evidence_ref TEXT,
      updated_at INTEGER NOT NULL,
      kinds_since_json TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (publisher, pack_slug)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${FIELD_EDIT_RECEIPT_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      request_id TEXT NOT NULL,
      input_hash TEXT NOT NULL,
      changed INTEGER NOT NULL,
      unchanged INTEGER NOT NULL,
      PRIMARY KEY (publisher, pack_slug, request_id),
      FOREIGN KEY (publisher, pack_slug) REFERENCES ${NAMESPACE_TABLE}(publisher, pack_slug) ON DELETE CASCADE
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${REVERSE_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_pk TEXT NOT NULL,
      source_slot TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      target_pk TEXT NOT NULL,
      PRIMARY KEY (publisher, pack_slug, source_kind, source_pk, source_slot),
      FOREIGN KEY (publisher, pack_slug, source_kind, source_pk)
        REFERENCES ${ROW_TABLE}(publisher, pack_slug, kind, pk) ON DELETE CASCADE
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS core_record_reverse_target_idx
      ON ${REVERSE_TABLE}(publisher, pack_slug, target_kind, target_pk, source_kind, source_pk);

    CREATE TABLE IF NOT EXISTS ${OUTBOX_TABLE} (
      event_id TEXT PRIMARY KEY,
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      kind TEXT NOT NULL,
      pk TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_revision INTEGER NOT NULL,
      record_incarnation TEXT,
      changed_fields_json TEXT NOT NULL,
      activation_generation INTEGER NOT NULL,
      subscriber_digest TEXT NOT NULL,
      cause TEXT NOT NULL,
      root_event_id TEXT NOT NULL,
      causal_depth INTEGER NOT NULL,
      watcher_digest TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending','delivered','dead_letter')),
      retry_count INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at INTEGER NOT NULL,
      delivered_at INTEGER
    );
    -- D-230 raised the outbox quota 100k -> 1M, which turned two hot scans
    -- into real costs. Measured at 500k rows:
    --   pending count (runs on EVERY records write, it is the backpressure
    --   check)          9.52ms -> 0.07ms
    --   causal fanout guard (EVERY watcher execution)
    --                   8.22ms -> 0.01ms
    CREATE INDEX IF NOT EXISTS core_record_outbox_status_idx
      ON ${OUTBOX_TABLE}(status);
    CREATE INDEX IF NOT EXISTS core_record_outbox_root_event_idx
      ON ${OUTBOX_TABLE}(root_event_id)
      WHERE root_event_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS core_record_outbox_pack_idx
      ON ${OUTBOX_TABLE}(publisher, pack_slug, status, created_at, event_id);
    -- P2/F2 change review. The history read is a keyset walk over
    -- (created_at, event_id) for ONE pack across EVERY status, and
    -- core_record_outbox_pack_idx cannot serve it: status sits in position 3,
    -- so an all-status range degrades to a scan of the pack's whole history
    -- (bounded at the 1M outbox quota, which is exactly the size D-230's note
    -- above measured as a real cost).
    -- ⚠ ONE index, not two: entity stays a residual predicate rather than
    -- earning its own column, because the caller's watermark already bounds the
    -- range to "since I last looked". A second index would buy a filter over an
    -- already-small window and charge write amplification on every records write.
    CREATE INDEX IF NOT EXISTS core_record_outbox_history_idx
      ON ${OUTBOX_TABLE}(publisher, pack_slug, created_at, event_id);

    CREATE TABLE IF NOT EXISTS ${OUTBOX_DELIVERY_TABLE} (
      event_id TEXT NOT NULL,
      binding_digest TEXT NOT NULL,
      recipe_id TEXT NOT NULL,
      recipe_digest TEXT NOT NULL,
      trigger_digest TEXT NOT NULL,
      subscriber_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','delivered','dead_letter')),
      retry_count INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      delivered_at INTEGER,
      last_outcome TEXT,
      last_run_id TEXT,
      PRIMARY KEY (event_id, binding_digest),
      FOREIGN KEY (event_id) REFERENCES ${OUTBOX_TABLE}(event_id) ON DELETE CASCADE
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS core_record_outbox_delivery_pending_idx
      ON ${OUTBOX_DELIVERY_TABLE}(status,event_id,binding_digest);

    CREATE TABLE IF NOT EXISTS ${RETENTION_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      kind TEXT NOT NULL,
      policy_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (publisher, pack_slug, kind)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${CURSOR_TABLE} (
      token TEXT PRIMARY KEY,
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      entity TEXT NOT NULL,
      operation_digest TEXT NOT NULL,
      pack_version INTEGER NOT NULL,
      activation_generation INTEGER NOT NULL,
      filters_hash TEXT NOT NULL,
      sort TEXT NOT NULL,
      nav TEXT NOT NULL CHECK (nav IN ('next','prev')),
      boundary_id TEXT NOT NULL,
      boundary_value_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS core_record_cursors_owner_idx
      ON ${CURSOR_TABLE}(publisher, pack_slug, created_at);
    CREATE INDEX IF NOT EXISTS core_record_cursors_age_idx
      ON ${CURSOR_TABLE}(created_at);

    CREATE TABLE IF NOT EXISTS ${RECEIPT_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      migration_id TEXT NOT NULL,
      batch_cursor TEXT NOT NULL,
      mapping_hash TEXT NOT NULL,
      rows_changed INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (publisher, pack_slug, migration_id, batch_cursor)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      migration_id TEXT NOT NULL,
      plan_digest TEXT NOT NULL,
      from_version INTEGER NOT NULL,
      target_version INTEGER NOT NULL,
      lock_generation INTEGER NOT NULL,
      target_storage_schema_hash TEXT NOT NULL,
      target_declaration_hash TEXT NOT NULL,
      target_artifact_digest TEXT NOT NULL,
      target_schema_json TEXT NOT NULL,
      route_schemas_json TEXT NOT NULL,
      artifact_pins_json TEXT NOT NULL,
      target_operations_json TEXT NOT NULL,
      target_migration_plans_json TEXT NOT NULL DEFAULT '[]',
      target_subscriber_digest TEXT NOT NULL,
      target_subscribers_json TEXT NOT NULL,
      required_steps_json TEXT NOT NULL,
      ordered_steps_json TEXT NOT NULL,
      reserved_byte_delta INTEGER NOT NULL DEFAULT 0 CHECK(reserved_byte_delta >= 0),
      status TEXT NOT NULL CHECK(status IN ('running','complete','failed')),
      error TEXT,
      started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (publisher, pack_slug)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${MIGRATION_STEP_TABLE} (
      publisher TEXT NOT NULL,
      pack_slug TEXT NOT NULL,
      migration_id TEXT NOT NULL,
      recipe_digest TEXT NOT NULL,
      step_id TEXT NOT NULL,
      op TEXT NOT NULL,
      args_hash TEXT NOT NULL,
      cursor TEXT NOT NULL,
      rows_changed INTEGER NOT NULL,
      complete INTEGER NOT NULL CHECK(complete IN (0,1)),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (publisher, pack_slug, migration_id, recipe_digest, step_id)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS ${META_TABLE} (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // A deleted ID may be recreated at revision zero, even at the same clock
  // tick. Keep its incarnation separate from the existing revision counter.
  db.transaction(() => {
    const columns = db.prepare('PRAGMA table_info(' + ROW_TABLE + ')').all() as { name: string }[];
    if (!columns.some(column => column.name === 'resource_incarnation')) {
      db.exec('ALTER TABLE ' + ROW_TABLE + ' ADD COLUMN resource_incarnation TEXT');
    }
    const outboxColumns = db.prepare(`PRAGMA table_info(${OUTBOX_TABLE})`).all() as Array<{ name: string }>;
    if (!outboxColumns.some(column => column.name === 'record_incarnation')) {
      db.exec(`ALTER TABLE ${OUTBOX_TABLE} ADD COLUMN record_incarnation TEXT`);
      // A reviewed write's receipt and inverse were committed with its event.
      // Other older events lack an incarnation and stay in the pack's change feed.
      const inverseColumns = db.prepare('PRAGMA table_info(local_update_inverses)').all() as Array<{ name: string }>;
      if (inverseColumns.some(column => column.name === 'records_event_id')
        && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='local_mutation_receipts'").get()) {
        db.exec(`UPDATE ${OUTBOX_TABLE} AS event
          SET record_incarnation=json_extract(receipt.data,'$.records_update.incarnation')
          FROM local_update_inverses AS inverse JOIN local_mutation_receipts AS receipt
            ON json_extract(receipt.data,'$.receipt_id')=inverse.receipt_id
          WHERE event.event_id=inverse.records_event_id AND event.event_type='record.updated'
            AND json_extract(receipt.data,'$.digest')=inverse.receipt_digest
            AND json_extract(receipt.data,'$.kind')='records'
            AND json_extract(receipt.data,'$.records_update.owner.publisher')=event.publisher
            AND json_extract(receipt.data,'$.records_update.owner.pack_slug')=event.pack_slug
            AND json_extract(receipt.data,'$.records_update.entity')=event.kind
            AND json_extract(receipt.data,'$.records_update.id')=event.pk
            AND json_type(receipt.data,'$.records_update.incarnation')='text'
            AND length(json_extract(receipt.data,'$.records_update.incarnation'))=32
            AND json_extract(receipt.data,'$.records_update.incarnation') NOT GLOB '*[^0-9a-f]*'`);
      }
    }
    db.exec(`CREATE INDEX IF NOT EXISTS core_record_outbox_incarnation_idx
      ON ${OUTBOX_TABLE}(record_incarnation,event_revision DESC) WHERE record_incarnation IS NOT NULL`);
    const deliveryColumns = db.prepare(`PRAGMA table_info(${OUTBOX_DELIVERY_TABLE})`).all() as Array<{ name: string }>;
    for (const column of ['last_outcome', 'last_run_id']) {
      if (!deliveryColumns.some(existing => existing.name === column)) db.exec(`ALTER TABLE ${OUTBOX_DELIVERY_TABLE} ADD COLUMN ${column} TEXT`);
    }
    db.exec(`CREATE TRIGGER IF NOT EXISTS core_records_resource_incarnation
      AFTER INSERT ON ${ROW_TABLE}
      BEGIN
        UPDATE ${ROW_TABLE} SET resource_incarnation=lower(hex(randomblob(16)))
        WHERE publisher=NEW.publisher AND pack_slug=NEW.pack_slug AND kind=NEW.kind AND pk=NEW.pk;
      END`);
    // Also heal a column created by an interrupted older upgrade. Never
    // rotate an existing token on a normal reopen.
    db.exec('UPDATE ' + ROW_TABLE + ' SET resource_incarnation = lower(hex(randomblob(16))) WHERE resource_incarnation IS NULL');
    db.exec(`CREATE TRIGGER IF NOT EXISTS task_time_entry_project_release AFTER DELETE ON ${ROW_TABLE}
      WHEN OLD.publisher='${BILLABLE_HOURS_OWNER.publisher}' AND OLD.pack_slug='${BILLABLE_HOURS_OWNER.pack_slug}' AND OLD.kind='entry'
      BEGIN
        DELETE FROM ${TASK_TIME_PROJECT_TABLE} WHERE entry_id=OLD.pk AND entry_incarnation=OLD.resource_incarnation;
      END`);
  }).immediate();
  const namespaceColumns = db.prepare(`PRAGMA table_info(${NAMESPACE_TABLE})`).all() as Array<{ name: string }>;
  if (!namespaceColumns.some((column) => column.name === 'migration_plans_json')) {
    db.exec(`ALTER TABLE ${NAMESPACE_TABLE} ADD COLUMN migration_plans_json TEXT NOT NULL DEFAULT '[]'`);
  }
  // NULL for a namespace installed before it was kept: its next review compares as before.
  if (!namespaceColumns.some((column) => column.name === 'review_artifact_digest')) {
    db.exec(`ALTER TABLE ${NAMESPACE_TABLE} ADD COLUMN review_artifact_digest TEXT`);
  }
  const migrationColumns = db.prepare(`PRAGMA table_info(${MIGRATION_TABLE})`).all() as Array<{ name: string }>;
  if (!migrationColumns.some((column) => column.name === 'target_migration_plans_json')) {
    db.exec(`ALTER TABLE ${MIGRATION_TABLE} ADD COLUMN target_migration_plans_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!migrationColumns.some((column) => column.name === 'artifact_pins_json')) {
    db.exec(`ALTER TABLE ${MIGRATION_TABLE} ADD COLUMN artifact_pins_json TEXT NOT NULL DEFAULT '{}'`);
  }
  if (!migrationColumns.some((column) => column.name === 'ordered_steps_json')) {
    db.exec(`ALTER TABLE ${MIGRATION_TABLE} ADD COLUMN ordered_steps_json TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!migrationColumns.some((column) => column.name === 'reserved_byte_delta')) {
    db.exec(`ALTER TABLE ${MIGRATION_TABLE} ADD COLUMN reserved_byte_delta INTEGER NOT NULL DEFAULT 0`);
  }
  // A pack updated before this was kept has that one update on file; what earlier ones did is not known. (An update from
  // before its steps were kept says nothing either: `[]`.)
  if (!namespaceColumns.some((column) => column.name === 'kinds_since_json')) db.transaction(() => {
    db.exec(`ALTER TABLE ${NAMESPACE_TABLE} ADD COLUMN kinds_since_json TEXT NOT NULL DEFAULT '{}'`);
    const known = db.prepare(`UPDATE ${NAMESPACE_TABLE} SET kinds_since_json=? WHERE publisher=? AND pack_slug=?`);
    for (const last of db.prepare(`SELECT m.* FROM ${MIGRATION_TABLE} m JOIN ${NAMESPACE_TABLE} n USING (publisher,pack_slug)
      WHERE m.status='complete' AND m.ordered_steps_json<>'[]' AND n.version=m.target_version
        AND n.storage_schema_hash=m.target_storage_schema_hash`).all() as MigrationRow[]) {
      known.run(JSON.stringify(kindsSinceMigration({}, last)), last.publisher, last.pack_slug);
    }
  }).immediate();
  for (const slot of INDEXED_SLOTS) {
    const indexName = `core_records_${slot}_idx`;
    const existing = db.prepare(`SELECT sql FROM sqlite_master WHERE type='index' AND name=?`)
      .get(indexName) as { sql: string | null } | undefined;
    // D-221 is pre-launch: replace the early dense prototype indexes in place.
    // A null-heavy row should enter only the few indexes for fields it owns,
    // not all 41 fixed-family indexes. `is_null` deliberately uses the bounded
    // namespace-primary-key path below rather than rebuilding a dense mirror.
    if (existing?.sql && !existing.sql.toLowerCase().includes(`where ${slot} is not null`)) {
      db.exec(`DROP INDEX ${indexName}`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS core_records_${slot}_idx
      ON ${ROW_TABLE}(publisher, pack_slug, kind, ${slot}, pk)
      WHERE ${slot} IS NOT NULL`);
  }
};

/** Validate the Records portion of a staged whole-database restore without
 * mutating it. Old archives that predate Records contain none of these tables
 * and remain valid. Once any Records table is present, however, the restore
 * must carry the complete namespace/data/control-plane checkpoint. */
export const assertRecordsRestoreCoherence = (db: Database.Database): void => {
  const tableExists = (name: string): boolean => Boolean(db.prepare(
    `SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`,
  ).get(name));
  const decodeContractSegments = (key: string): string[] => key.split('.').map((segment) =>
    segment.replace(/%2E/gi, '.').replace(/%25/gi, '%'));
  const requiredTables = [
    ROW_TABLE,
    NAMESPACE_TABLE,
    REVERSE_TABLE,
    OUTBOX_TABLE,
    OUTBOX_DELIVERY_TABLE,
    RETENTION_TABLE,
    META_TABLE,
    RECEIPT_TABLE,
    MIGRATION_TABLE,
    MIGRATION_STEP_TABLE,
  ] as const;
  const present = new Set((db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'core_record%'`,
  ).all() as Array<{ name: string }>).map((row) => row.name));
  if (present.size === 0) return;
  const missing = requiredTables.filter((table) => !present.has(table));
  if (missing.length > 0) {
    throw new Error(`records_restore_incoherent: incomplete Records checkpoint; missing ${missing.join(', ')}`);
  }

  const recordsTables = new Set<string>(requiredTables);
  const foreignKeyFailures = (db.prepare('PRAGMA foreign_key_check').all() as Array<{ table: string }>)
    .filter((failure) => recordsTables.has(failure.table));
  if (foreignKeyFailures.length > 0) {
    throw new Error(`records_restore_incoherent: ${foreignKeyFailures.length} Records foreign-key failure(s)`);
  }
  for (const table of [ROW_TABLE, REVERSE_TABLE, OUTBOX_TABLE, RETENTION_TABLE, RECEIPT_TABLE, MIGRATION_TABLE, MIGRATION_STEP_TABLE]) {
    const orphan = db.prepare(`SELECT 1 FROM ${table} AS child
      LEFT JOIN ${NAMESPACE_TABLE} AS ns
        ON ns.publisher=child.publisher AND ns.pack_slug=child.pack_slug
      WHERE ns.publisher IS NULL LIMIT 1`).get();
    if (orphan) throw new Error(`records_restore_incoherent: ${table} contains a namespace orphan`);
  }

  const namespaceRows = db.prepare(`SELECT * FROM ${NAMESPACE_TABLE} ORDER BY publisher,pack_slug`).all() as NamespaceRow[];
  for (const ns of namespaceRows) {
    const label = `${ns.publisher}/${ns.pack_slug}`;
    let schema: RecordsSchemaSnapshot;
    let operations: Record<string, RecordsExecutionBinding>;
    let migrationPlans: RecordsMigrationPlan[];
    let subscribers: RecordsSubscriberBinding[];
    try {
      schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      operations = JSON.parse(ns.operations_json) as Record<string, RecordsExecutionBinding>;
      migrationPlans = JSON.parse(ns.migration_plans_json) as RecordsMigrationPlan[];
      subscribers = JSON.parse(ns.subscribers_json) as RecordsSubscriberBinding[];
    } catch {
      throw new Error(`records_restore_incoherent: ${label} has unreadable immutable snapshots`);
    }
    if (!schema || typeof schema !== 'object' || !schema.entities
      || !operations || typeof operations !== 'object' || !Array.isArray(migrationPlans)
      || !Array.isArray(subscribers)
      || sha256(canonicalJson(subscribers)) !== ns.subscriber_digest) {
      throw new Error(`records_restore_incoherent: ${label} has invalid schema/operation/subscriber snapshots`);
    }

    const actual = db.prepare(`SELECT count(*) AS n,coalesce(sum(payload_bytes),0) AS b
      FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=?`)
      .get(ns.publisher, ns.pack_slug) as { n: number; b: number };
    const pending = db.prepare(`SELECT count(*) AS n FROM ${OUTBOX_TABLE}
      WHERE publisher=? AND pack_slug=? AND status='pending'`)
      .get(ns.publisher, ns.pack_slug) as { n: number };
    if (ns.state !== 'incoherent'
      && (actual.n !== ns.row_count || actual.b !== ns.payload_bytes || pending.n !== ns.outbox_count)) {
      throw new Error(`records_restore_incoherent: ${label} accounting does not match its checkpoint`);
    }

    if (ns.state === 'ready') {
      if (!Number.isSafeInteger(ns.version) || (ns.version ?? 0) <= 0
        || !ns.storage_schema_hash || !ns.declaration_hash || !ns.artifact_digest) {
        throw new Error(`records_restore_incoherent: ${label} has incomplete ready authority`);
      }
      const wrongVersion = db.prepare(`SELECT 1 FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND version<>? LIMIT 1`)
        .get(ns.publisher, ns.pack_slug, ns.version);
      if (wrongVersion) throw new Error(`records_restore_incoherent: ${label} has rows outside its ready version`);
      const staleEvent = db.prepare(`SELECT 1 FROM ${OUTBOX_TABLE}
        WHERE publisher=? AND pack_slug=? AND status='pending'
          AND (activation_generation<>? OR subscriber_digest<>?) LIMIT 1`)
        .get(ns.publisher, ns.pack_slug, ns.activation_generation, ns.subscriber_digest);
      if (staleEvent) throw new Error(`records_restore_incoherent: ${label} has a stale runnable event pointer`);

      const internalPackId = `records-${sha256(canonicalJson({
        publisher: ns.publisher,
        pack_slug: ns.pack_slug,
      })).slice(0, 32)}`;
    } else if (ns.state === 'migrating') {
      const migration = db.prepare(`SELECT * FROM ${MIGRATION_TABLE}
        WHERE publisher=? AND pack_slug=?`).get(ns.publisher, ns.pack_slug) as MigrationRow | undefined;
      if (!migration || migration.migration_id !== ns.migration_id
        || migration.lock_generation !== ns.state_generation
        || migration.from_version !== ns.from_version
        || migration.target_version !== ns.target_version
        || migration.target_storage_schema_hash !== ns.target_storage_schema_hash) {
        throw new Error(`records_restore_incoherent: ${label} migration recovery state is missing or divergent`);
      }
      try {
        const targetSchema = JSON.parse(migration.target_schema_json) as RecordsSchemaSnapshot;
        const routeSchemas = JSON.parse(migration.route_schemas_json) as Record<string, RecordsSchemaSnapshot>;
        const artifactPins = JSON.parse(migration.artifact_pins_json) as Record<string, string>;
        const targetOperations = JSON.parse(migration.target_operations_json) as Record<string, RecordsExecutionBinding>;
        const targetPlans = JSON.parse(migration.target_migration_plans_json) as RecordsMigrationPlan[];
        const targetSubscribers = JSON.parse(migration.target_subscribers_json) as RecordsSubscriberBinding[];
        const required = JSON.parse(migration.required_steps_json) as RecordsMigrationRequiredStep[];
        const ordered = JSON.parse(migration.ordered_steps_json) as RecordsMigrationSelectedStep[];
        if (!targetSchema?.entities || !routeSchemas || !artifactPins || !targetOperations
          || !Array.isArray(targetPlans) || !Array.isArray(targetSubscribers)
          || !Array.isArray(required) || !Array.isArray(ordered)
          || !Number.isSafeInteger(migration.reserved_byte_delta)
          || migration.reserved_byte_delta < 0
          || required.length === 0 || required.length !== ordered.length
          || sha256(canonicalJson(targetSubscribers)) !== migration.target_subscriber_digest
          || canonicalJson(routeSchemas[String(migration.from_version)]) !== canonicalJson(schema)
          || canonicalJson(routeSchemas[String(migration.target_version)]) !== canonicalJson(targetSchema)
          || artifactPins[String(migration.from_version)] !== ns.artifact_digest
          || artifactPins[String(migration.target_version)] !== migration.target_artifact_digest
          || required.some((identity, index) => {
            const selected = ordered[index];
            return selected === undefined
              || selected.recipe_digest !== identity.recipe_digest
              || selected.step.id !== identity.step_id
              || selected.step.op !== identity.op
              || selected.step.args_hash !== identity.args_hash;
          })) {
          throw new Error('invalid migration recovery snapshot');
        }
      } catch {
        throw new Error(`records_restore_incoherent: ${label} has unreadable or divergent migration artifacts`);
      }
    } else if (ns.state === 'orphaned') {
      if (!Number.isSafeInteger(ns.version) || (ns.version ?? 0) <= 0
        || !ns.storage_schema_hash || !ns.declaration_hash) {
        throw new Error(`records_restore_incoherent: ${label} has incomplete retained authority`);
      }
    } else if (ns.state !== 'incoherent') {
      throw new Error(`records_restore_incoherent: ${label} has unknown state '${ns.state}'`);
    }

    if (ns.state === 'ready' || ns.state === 'migrating') {
      const supportTables = ['local_manifest', 'contract_store', 'recipes'] as const;
      const missingSupport = supportTables.filter((table) => !tableExists(table));
      if (missingSupport.length > 0) {
        throw new Error(
          `records_restore_incoherent: ${label} runnable checkpoint is missing ${missingSupport.join(', ')}`,
        );
      }
      const activeVersion = ns.state === 'ready' ? ns.version : ns.from_version;
      if (!Number.isSafeInteger(activeVersion) || (activeVersion ?? 0) <= 0) {
        throw new Error(`records_restore_incoherent: ${label} has no valid active artifact version`);
      }
      const internalPackId = `records-${sha256(canonicalJson({
        publisher: ns.publisher,
        pack_slug: ns.pack_slug,
      })).slice(0, 32)}`;

      const local = db.prepare(`SELECT manifest_json,entity_schemas_json FROM local_manifest
        WHERE slug=? AND version=?`).get(internalPackId, activeVersion) as {
          manifest_json: string;
          entity_schemas_json: string;
        } | undefined;
      let manifest: IngredientManifest | undefined;
      let entitySchemas: EntitySchemaIngredientInput[] | undefined;
      try {
        manifest = local ? JSON.parse(local.manifest_json) as IngredientManifest : undefined;
        const parsedSchemas = local ? JSON.parse(local.entity_schemas_json) : undefined;
        entitySchemas = Array.isArray(parsedSchemas)
          ? parsedSchemas as EntitySchemaIngredientInput[]
          : undefined;
      } catch { /* checked below */ }
      const manifestRecords = manifest?.surfaces?.records;
      if (!local || !manifest || !entitySchemas
        || manifest.slug !== internalPackId
        || manifest.author !== ns.publisher
        || manifest.version !== activeVersion
        || canonicalJson(manifestRecords?.schema) !== canonicalJson(schema)
        || canonicalJson(manifestRecords?.executes) !== canonicalJson(operations)) {
        throw new Error(`records_restore_incoherent: ${label} active catalog snapshot is missing or divergent`);
      }

      const inventory = db.prepare(`SELECT value_inline FROM contract_store
        WHERE scope='installed_pack' AND seg_key=?`).get(internalPackId) as {
          value_inline: string;
        } | undefined;
      let inventoryValue: {
        pack_slug?: unknown;
        version?: unknown;
        publisher?: unknown;
        ingredient_ids?: unknown;
      } | undefined;
      try {
        inventoryValue = inventory
          ? JSON.parse(inventory.value_inline) as typeof inventoryValue
          : undefined;
      } catch { /* checked below */ }
      if (!inventoryValue
        || inventoryValue.pack_slug !== internalPackId
        || inventoryValue.version !== String(activeVersion)
        || inventoryValue.publisher !== ns.publisher
        || !Array.isArray(inventoryValue.ingredient_ids)
        || !inventoryValue.ingredient_ids.includes(internalPackId)) {
        throw new Error(`records_restore_incoherent: ${label} active inventory is missing or divergent`);
      }

      const storedRecipes = db.prepare(`SELECT recipe_id,publisher_id,version,recipe_hash,recipe_json
        FROM recipes WHERE pack_slug=? ORDER BY recipe_id`).all(internalPackId) as Array<{
          recipe_id: string;
          publisher_id: string;
          version: number;
          recipe_hash: string;
          recipe_json: string;
        }>;
      const recipeDigests: Record<string, string> = {};
      const subscriberRecipes: Array<{
        recipe: RecipeDefinition;
        publisher_id: string;
        recipe_digest: string;
      }> = [];
      for (const row of storedRecipes) {
        let recipe: RecipeDefinition;
        try {
          recipe = JSON.parse(row.recipe_json) as RecipeDefinition;
        } catch {
          throw new Error(`records_restore_incoherent: ${label} has unreadable recipe '${row.recipe_id}'`);
        }
        const digest = sha256(canonicalJson(recipe));
        if (recipe.recipe_id !== row.recipe_id
          || recipe.version !== row.version
          || row.recipe_hash !== hashRecipe(recipe)
          || row.publisher_id !== ns.publisher
          || recipe.metadata?.recipe_bundle !== label) {
          throw new Error(`records_restore_incoherent: ${label} recipe '${row.recipe_id}' has divergent provenance`);
        }
        recipeDigests[row.recipe_id] = digest;
        subscriberRecipes.push({ recipe, publisher_id: row.publisher_id, recipe_digest: digest });
      }
      const recomputedArtifactDigest = sha256(canonicalJson({
        owner: { publisher: ns.publisher, pack_slug: ns.pack_slug },
        version: activeVersion,
        catalog: manifest,
        schemas: entitySchemas,
        recipes: recipeDigests,
        migration_plans: migrationPlans,
      }));
      if (recomputedArtifactDigest !== ns.artifact_digest) {
        throw new Error(`records_restore_incoherent: ${label} pinned artifact bodies do not match their digest`);
      }

      const grantRows = (db.prepare(`SELECT seg_key,value_inline FROM contract_store
        WHERE scope='grant' ORDER BY seg_key`).all() as Array<{
          seg_key: string;
          value_inline: string;
        }>).map((row) => {
          let value: unknown;
          try { value = JSON.parse(row.value_inline); } catch {
            throw new Error(`records_restore_incoherent: ${label} has unreadable grant truth`);
          }
          return { segments: decodeContractSegments(row.seg_key), value };
        });
      const ownedGrantRows = grantRows.filter((row) => row.segments[0] === internalPackId);
      const declaredGroups = manifest.operation_groups ?? {};
      for (const row of ownedGrantRows) {
        const groupId = row.segments[3];
        if (row.segments.length !== 4
          || row.segments[1] !== internalPackId
          || row.segments[2] !== internalPackId
          || groupId === undefined
          || declaredGroups[groupId] === undefined
          || (row.value as { allowed?: unknown } | null)?.allowed !== true) {
          throw new Error(`records_restore_incoherent: ${label} has divergent operation-group grant truth`);
        }
      }
      const liveGroupIds = ownedGrantRows.map((row) => row.segments[3]!).sort();
      const storedSnapshot = subscribers[0]?.grant_snapshot;
      for (const subscriber of subscribers) {
        if (subscriber.grant_snapshot.installed_pack_id !== internalPackId
          || subscriber.grant_snapshot.ingredient_id !== internalPackId
          || subscriber.grant_snapshot.connection_name !== internalPackId
          || subscriber.grant_snapshot.group_ids.some((groupId) => declaredGroups[groupId] === undefined)
          || (storedSnapshot !== undefined
            && canonicalJson(subscriber.grant_snapshot) !== canonicalJson(storedSnapshot))) {
          throw new Error(`records_restore_incoherent: ${label} has divergent subscriber grant provenance`);
        }
      }
      const expectedSubscribers = deriveRecordsSubscriberBindings(
        { publisher: ns.publisher, pack_slug: ns.pack_slug },
        subscriberRecipes,
        storedSnapshot ?? {
          installed_pack_id: internalPackId,
          ingredient_id: internalPackId,
          connection_name: internalPackId,
          group_ids: liveGroupIds,
        },
      );
      if (expectedSubscribers.digest !== ns.subscriber_digest
        || canonicalJson(expectedSubscribers.bindings) !== canonicalJson(subscribers)) {
        throw new Error(`records_restore_incoherent: ${label} subscriber generation does not match its recipes`);
      }
    }
  }
  const limitFromMeta = (key: string): number => {
    const row = db.prepare(`SELECT value FROM ${META_TABLE} WHERE key=?`).get(key) as { value: string } | undefined;
    if (row === undefined) return RECORDS_QUOTA_NO_LIMIT;
    const value = Number(row.value);
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`records_restore_incoherent: invalid global Records quota '${key}'`);
    }
    return value;
  };
  const globalRows = db.prepare(`SELECT count(*) AS rows,coalesce(sum(payload_bytes),0) AS bytes
    FROM ${ROW_TABLE}`).get() as { rows: number; bytes: number };
  const globalOutbox = db.prepare(`SELECT count(*) AS events FROM ${OUTBOX_TABLE}
    WHERE status='pending'`).get() as { events: number };
  const globalReserved = db.prepare(`SELECT coalesce(sum(reserved_byte_delta),0) AS bytes
    FROM ${MIGRATION_TABLE} WHERE status IN ('running','failed')`).get() as { bytes: number };
  if (globalRows.rows > limitFromMeta('records.global.row_limit')
    || globalRows.bytes + globalReserved.bytes > limitFromMeta('records.global.byte_limit')
    || globalOutbox.events > limitFromMeta('records.global.outbox_limit')) {
    throw new Error('records_restore_incoherent: global Records usage/reservations exceed owner policy');
  }
};

export const createRecordsStore = (
  db: Database.Database,
  options: CreateRecordsStoreOptions = {},
): RecordsStore => {
  ensureSchema(db);
  const retainerLedger = createRetainerLedger(db);
  const now = options.now ?? (() => Date.now());
  const createId = options.id ?? (() => `rec_${randomUUID()}`);
  // Store execution is synchronous. Save/restore this context around the
  // rolled-back preview and the final transaction; it never crosses an await.
  type ReviewContext = {
    preview: boolean;
    rebase?: boolean;
    operationIndex: number;
    allocations: Map<number, { entity: string; id: string }>;
    notices: RecordsChangeNotice[];
    onUpdate?: (effect: RunRecordsUpdate, eventId: string | undefined) => void;
    rows: Map<string, {
      entity: string; id: string; before: RecordsFriendlyRecord | null;
      incarnation?: string;
      changes: NonNullable<ReviewedResource['changes']>;
    }>;
  };
  let mutationReview: ReviewContext | undefined;
  const namespaceKey = (owner: RecordsPackRef): string =>
    JSON.stringify([owner.publisher, owner.pack_slug]);
  const activeLeases = new Map<string, {
    lease_id: string;
    recipe_id: string;
    caller_pack: string;
    targets: ReadonlyMap<string, number>;
  }>();
  const namespaceFences = new Map<string, RecordsNamespaceFence>();
  const quiescenceWaiters = new Map<string, Set<() => void>>();

  const signalQuiescence = (key: string): void => {
    const waiters = quiescenceWaiters.get(key);
    if (!waiters) return;
    quiescenceWaiters.delete(key);
    for (const wake of waiters) wake();
  };

  // Prepared once per store, like the other statements on every read and write
  // (`rowStmt`, `globalLimit`, `globalQuota`): `db.prepare` re-parsed the same SQL
  // on each call. Preparing, across its callers, was 2.2 s of one 12 s test that
  // writes 2,000 records (2026-10-23).
  let namespaceStatement: Database.Statement | undefined;
  const namespaceRow = (owner: RecordsPackRef): NamespaceRow | undefined =>
    (namespaceStatement ??= db.prepare(`SELECT * FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`))
      .get(owner.publisher, owner.pack_slug) as NamespaceRow | undefined;
  let namespaceReadStatement: Database.Statement | undefined;
  const namespaceReadRow = (owner: RecordsPackRef): NamespaceReadRow | undefined =>
    (namespaceReadStatement ??= db.prepare(`SELECT ${NAMESPACE_READ_COLUMNS.join(',')}
      FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`))
      .get(owner.publisher, owner.pack_slug) as NamespaceReadRow | undefined;
  let namespaceStateStatement: Database.Statement | undefined;

  // Cache decoded declarations only. Each call still reads current namespace
  // authority; changed database text replaces the corresponding single entry.
  let lastOperations: {
    text: string;
    bindings: RecordsExecutionBinding[];
    byDigest: Map<string, { binding: RecordsExecutionBinding; canonical: string }>;
  } | undefined;
  const installedOperations = (row: NamespaceRow) => {
    if (lastOperations?.text === row.operations_json) return lastOperations;
    const bindings = Object.values(JSON.parse(row.operations_json) as Record<string, RecordsExecutionBinding>);
    const byDigest = new Map<string, { binding: RecordsExecutionBinding; canonical: string }>();
    for (const binding of bindings) {
      if (!byDigest.has(binding.operation_digest)) {
        byDigest.set(binding.operation_digest, { binding, canonical: canonicalJson(binding) });
      }
    }
    lastOperations = { text: row.operations_json, bindings, byDigest };
    return lastOperations;
  };
  // Decoded schemas by namespace, each with the exact text it was decoded from — the
  // row is still read on every call, so a changed schema is decoded again. ⚠ More
  // than one: reads alternate between packs' namespaces, and a single slot re-parsed
  // on every switch. Every record read (`ownerGet`, `ownerInspect`) used to parse its
  // own copy: `ownerGet` alone was 4.9 s of that test. Callers only read the decoded
  // schema. ⚠ Not keyed by the text: a read's text is a new string every time, so a
  // lookup hashed all of it (12.7 KB for invoice-book) on every read, 0.8 s of the
  // 5.4 s customer-jobs' 100-addition chain took (2026-10-23). Comparing it with the
  // namespace's last text does not hash it.
  const decodedSchemas = new Map<string, { text: string; schema: RecordsSchemaSnapshot }>();
  const installedSchema = (row: Pick<NamespaceRow, 'publisher' | 'pack_slug' | 'schema_json'>): RecordsSchemaSnapshot => {
    const key = namespaceKey(row);
    const decoded = decodedSchemas.get(key);
    if (decoded?.text === row.schema_json) return decoded.schema;
    const schema = JSON.parse(row.schema_json) as RecordsSchemaSnapshot;
    if (decoded === undefined && decodedSchemas.size >= 16) decodedSchemas.delete(decodedSchemas.keys().next().value!);
    decodedSchemas.set(key, { text: row.schema_json, schema });
    return schema;
  };

  let globalLimitStatement: Database.Statement | undefined;
  const globalLimit = (key: 'row_limit' | 'byte_limit' | 'outbox_limit'): number => {
    const row = (globalLimitStatement ??= db.prepare(`SELECT value FROM ${META_TABLE} WHERE key=?`))
      .get(`records.global.${key}`) as { value: string } | undefined;
    if (row === undefined) return RECORDS_QUOTA_NO_LIMIT;
    const parsed = Number(row.value);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      fail('records_incoherent', `global Records ${key} policy is invalid`);
    }
    return parsed;
  };

  let quotaRowsStatement: Database.Statement | undefined;
  let quotaOutboxStatement: Database.Statement | undefined;
  let quotaReservationStatement: Database.Statement | undefined;
  const globalQuota = (): RecordsGlobalQuotaSnapshot => {
    const rows = (quotaRowsStatement ??= db.prepare(`SELECT count(*) AS row_count,
      coalesce(sum(payload_bytes),0) AS payload_bytes FROM ${ROW_TABLE}`))
      .get() as { row_count: number; payload_bytes: number };
    const events = (quotaOutboxStatement ??= db.prepare(`SELECT count(*) AS outbox_count FROM ${OUTBOX_TABLE}
      WHERE status='pending'`)).get() as { outbox_count: number };
    const reservations = (quotaReservationStatement ??= db.prepare(`SELECT coalesce(sum(reserved_byte_delta),0) AS bytes
      FROM ${MIGRATION_TABLE} WHERE status IN ('running','failed')`))
      .get() as { bytes: number };
    return {
      row_count: rows.row_count,
      payload_bytes: rows.payload_bytes,
      outbox_count: events.outbox_count,
      reserved_payload_bytes: reservations.bytes,
      row_limit: globalLimit('row_limit'),
      byte_limit: globalLimit('byte_limit'),
      outbox_limit: globalLimit('outbox_limit'),
    };
  };

  const summary = (row: NamespaceRow): RecordsNamespaceSummary => ({
    owner: { publisher: row.publisher, pack_slug: row.pack_slug },
    state: stateFromRow(row),
    activation_generation: row.activation_generation,
    state_generation: row.state_generation,
    quota: {
      row_count: row.row_count,
      payload_bytes: row.payload_bytes,
      row_limit: row.row_limit,
      byte_limit: row.byte_limit,
      outbox_count: row.outbox_count,
      outbox_limit: row.outbox_limit,
      data_generation: row.data_generation,
    },
    schema: JSON.parse(row.schema_json) as RecordsSchemaSnapshot,
    artifact_digest: row.artifact_digest,
    subscriber_digest: row.subscriber_digest,
    updated_at: row.updated_at,
  });

  const requireState = (
    binding: RecordsExecutionBinding,
    mutate = false,
  ): { namespace: NamespaceRow; schema: RecordsSchemaSnapshot } => {
    if (!isRecordsExecutionBinding(binding)) fail('records_unauthorized', 'unstamped or forged Records binding');
    const row = requireValue(
      namespaceRow(binding.owner),
      'records_incoherent',
      'Records rows/capability have no namespace authority',
    );
    if (row.state === 'migrating') fail('records_not_ready', 'Records namespace is migrating', undefined, true);
    if (row.state === 'orphaned') fail('records_not_ready', 'Records namespace is orphaned');
    if (row.state !== 'ready') fail('records_incoherent', row.reason ?? 'Records namespace is incoherent');
    if (
      row.version !== binding.pack_version
      || row.storage_schema_hash !== binding.storage_schema_hash
      || row.declaration_hash !== binding.declaration_hash
    ) {
      fail('records_stale_operation', 'Records operation does not match the ready activation', {
        ready_version: row.version,
        operation_version: binding.pack_version,
      });
    }
    const installed = installedOperations(row).byDigest.get(binding.operation_digest);
    const exact = installed?.binding;
    const exactJson = installed?.canonical;
    // ⛔⛔ THE ONE ADMITTED DIVERGENCE FROM AN EXACT MATCH: an op INSIDE a batch.
    //
    // A batch re-enters `execute` per op with the entity and action swapped to
    // the pair being written, and that binding was never installed — correctly,
    // because installing it would make each inner write callable on its own by
    // anyone holding the digest, which is a wider grant than the batch. So the
    // divergence is admitted here instead, and narrowly:
    //
    //   - the installed op must BE a batch, and
    //   - the pair must be in the allow-list it was installed with, and
    //   - ⛔ EVERYTHING ELSE must be byte-identical to the installed binding.
    //
    // That last clause is what stops this being an escape hatch: a caller
    // cannot ride it to change the owner, the hashes, the allow-list or a
    // `select`, because the reconstructed binding is compared whole.
    const admittedInBatch = exact !== undefined
      && exact.action === 'batch'
      && Array.isArray(exact.allow)
      && (exact.allow as RecordsBatchAllow[]).some(
        (pair) => pair.entity === binding.entity && pair.action === binding.action)
      && canonicalJson({ ...binding, entity: exact.entity, action: exact.action })
        === exactJson;
    // ⛔ THE SECOND ADMITTED DIVERGENCE: a row written BY an import. Same
    // structure as the batch's and deliberately NARROWER — an import declares
    // no allow-list because it needs none, so there is no pair to look up:
    //
    //   - the installed op must BE an import, and
    //   - the inner write must be a `create` or an `update` on the import's OWN
    //     entity, and
    //   - ⛔ EVERYTHING ELSE byte-identical to the installed binding.
    //
    // The entity is pinned rather than chosen, so unlike the batch this cannot
    // be ridden to reach a sibling entity even in principle.
    //
    // ⚠⚠ `update` JOINED THIS LIST FOR `on_conflict: 'overwrite'`, AND IT IS A
    // REAL WIDENING — state it rather than bury it. Before, an import binding
    // could only ever ADD rows; it can now MODIFY one that exists. What bounds
    // it:
    //   - NO INSTALLED OP HAS THIS BINDING. A recipe names an op id and the
    //     catalog gateway derives the binding from what the pack installed, so
    //     there is no `update` op to name — this shape is constructible only
    //     inside `importCsv`'s own write loop, which builds it solely under
    //     `on_conflict: 'overwrite'`.
    //   - the entity is the import's own, and every other field is compared
    //     whole, so it reaches no sibling entity and cannot alter owner, hashes
    //     or pack version.
    //   - the owner asked for it: an import that overwrites is the mode's
    //     entire content, and the audit row carries `conflict_mode` beside
    //     `updated` so the rewrite is legible afterwards.
    // The alternative considered was making the pack DECLARE overwrite (an
    // allow-list, as batch does) so the capability lives with the grant rather
    // than the call. That is the stricter design and remains open; it was not
    // taken here because the binding is unreachable from outside the store,
    // which is the property the allow-list would be buying.
    const admittedInImport = exact !== undefined
      && exact.action === 'import'
      && (binding.action === 'create' || binding.action === 'update')
      && binding.entity === exact.entity
      && canonicalJson({ ...binding, action: exact.action }) === exactJson;
    if (!exact
      || (exactJson !== canonicalJson(binding) && !admittedInBatch && !admittedInImport)) {
      fail('records_stale_operation', 'Records operation digest/binding is not installed');
    }
    if (mutate && row.row_count < 0) fail('records_incoherent', 'negative Records accounting');
    return { namespace: row, schema: installedSchema(row) };
  };

  const blockersFor = (
    owner: RecordsPackRef,
    activationGeneration: number,
  ): RecordsNamespaceLeaseBlocker[] => {
    const key = namespaceKey(owner);
    return [...activeLeases.values()]
      .filter((lease) => lease.targets.get(key) === activationGeneration)
      .map(({ lease_id, recipe_id, caller_pack }) => ({ lease_id, recipe_id, caller_pack }))
      .sort((a, b) => a.lease_id.localeCompare(b.lease_id));
  };

  const assertExecutionAdmitted = (call: RecordsExecutionCall): void => {
    const key = namespaceKey(call.binding.owner);
    const fence = namespaceFences.get(key);
    if (!fence) return;
    const lease = call.execution_lease_id === undefined
      ? undefined
      : activeLeases.get(call.execution_lease_id);
    if (!lease || lease.targets.get(key) !== fence.activation_generation) {
      fail(
        'records_not_ready',
        'Records namespace is fenced for update or uninstall',
        { owner: call.binding.owner },
        true,
      );
    }
  };

  const assertOwnerMutationNotFenced = (owner: RecordsPackRef): void => {
    if (namespaceFences.has(namespaceKey(owner))) {
      fail('records_not_ready', 'Records namespace is fenced for update or uninstall', undefined, true);
    }
  };

  const entityFor = (schema: RecordsSchemaSnapshot, kind: string) => {
    const entity = schema.entities[kind];
    if (!entity) fail('records_invalid', `entity '${kind}' is not installed`);
    return entity!;
  };
  /** D-403 — the slot of one of a kind's own dates: a field every row has, a `date` or a `datetime`, with a
   *  cutoff of its type (`YYYY-MM-DD`, compared as the text it is stored as; an epoch ms). */
  const ownDateSlot = (schema: RecordsSchemaSnapshot, kind: string, field: string, cutoff: string | number): string => {
    const found = entityFor(schema, kind).fields.find((candidate) => candidate.key === field);
    if (!found || !found.required || (found.kind !== 'date' && found.kind !== 'datetime') || !SLOT_SET.has(found.slot)) {
      fail('records_invalid', `'${field}' is not a date every '${kind}' row has`);
    }
    const fits = found!.kind === 'date' ? typeof cutoff === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(cutoff) : Number.isSafeInteger(cutoff);
    if (!fits) fail('records_invalid', `the cutoff must be ${found!.kind === 'date' ? 'a YYYY-MM-DD day' : 'an epoch ms'} for '${field}'`);
    return found!.slot;
  };

  // Its own statement, not one shared by SQL text: `safeIntegers(true)` is a mode
  // set on the statement, and no other caller may inherit it.
  let rowStatement: Database.Statement | undefined;
  const rowStmt = (owner: RecordsPackRef, kind: string, id: string): RowShape | undefined => {
    if (!rowStatement) {
      rowStatement = db.prepare(`SELECT * FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? AND kind=? AND pk=?`);
      rowStatement.safeIntegers(true);
    }
    return rowStatement.get(owner.publisher, owner.pack_slug, kind, id) as RowShape | undefined;
  };

  const safeNumber = (value: number | bigint, label: string): number => {
    const number = typeof value === 'bigint' ? Number(value) : value;
    if (!Number.isSafeInteger(number)) fail('records_incoherent', `${label} is outside JS safe integer range`);
    return number;
  };

  const undoStamp = (row: RowShape): ImportUndoStamp => ({
    incarnation: row.resource_incarnation, version: safeNumber(row.version, 'row version'),
    revision: safeNumber(row.revision, 'row revision'),
  });

  const projectRow = (row: RowShape, schema: RecordsSchemaSnapshot): RecordsFriendlyRecord => {
    const entity = entityFor(schema, row.kind);
    const record: Record<string, unknown> = { id: row.pk };
    for (const field of entity.fields) {
      if (field.kind === 'id') continue;
      setPath(record, field.key, wireValue(field, row[field.slot as RecordsSlot]));
    }
    record._record = {
      entity: row.kind,
      version: safeNumber(row.version, 'row version'),
      revision: safeNumber(row.revision, 'row revision'),
      created_at: safeNumber(row.created_at, 'created_at'),
      updated_at: safeNumber(row.updated_at, 'updated_at'),
    };
    return record as RecordsFriendlyRecord;
  };

  const friendlyValues = (row: RecordsFriendlyRecord): Record<string, unknown> =>
    Object.fromEntries(Object.entries(row).filter(([key]) => key !== '_record'));

  const rememberReviewedRow = (binding: RecordsExecutionBinding, id: string,
    row: RowShape | undefined, schema: RecordsSchemaSnapshot): void => {
    const context = mutationReview;
    if (!context || !isRecordsBatchAction(binding.action)) return;
    const key = JSON.stringify([binding.owner.publisher, binding.owner.pack_slug, binding.entity, id]);
    const before = row ? projectRow(row, schema) : null;
    let entry = context.rows.get(key);
    if (!entry) {
      entry = { entity: binding.entity, id, before,
        ...(row ? { incarnation: row.resource_incarnation } : {}), changes: [] };
      context.rows.set(key, entry);
    }
    entry.changes.push({ operation_index: context.operationIndex, action: binding.action,
      before: before ? friendlyValues(before) : null, after: null });
  };

  const allocatedReviewId = (binding: RecordsExecutionBinding): string => {
    const context = mutationReview;
    if (!context) return assertId(createId());
    const allocated = context.allocations.get(context.operationIndex);
    if (allocated) {
      if (allocated.entity !== binding.entity) fail('records_conflict', 'The reviewed insert target changed. Request a new review.');
      return allocated.id;
    }
    if (!context.preview) fail('records_conflict', 'The reviewed insert identity is unavailable. Request a new review.');
    // Reserve an identity in the host evidence, without seating a row or
    // consuming a caller's ID factory during review.
    let id: string;
    do { id = `rec_${randomUUID()}`; } while (rowStmt(binding.owner, binding.entity, id));
    context.allocations.set(context.operationIndex, { entity: binding.entity, id });
    return id;
  };

  const normalizeValues = (
    schema: RecordsSchemaSnapshot,
    kind: string,
    input: unknown,
    mode: 'full' | 'partial',
  ): { physical: PhysicalFields; present: Set<string> } => {
    assertJsonTree(input, '$.values');
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      fail('records_invalid', 'values/set must be a plain object');
    }
    const values = input as Record<string, unknown>;
    if (Object.hasOwn(values, 'id') || Object.hasOwn(values, '_record')) {
      fail('records_invalid', 'id and _record are protected');
    }
    const entity = entityFor(schema, kind);
    const writable = entity.fields.filter((field) => field.kind !== 'id');
    const known = new Set(writable.map((field) => field.key));
    for (const path of leafPaths(values)) {
      if (!known.has(path)) fail('records_invalid', `unknown friendly field '${path}'`);
    }
    const physical = emptyPhysical();
    const present = new Set<string>();
    for (const field of writable) {
      const found = recordsPathValue(values, field.key);
      if (found.present) present.add(field.key);
      if (mode === 'full' && field.required && (!found.present || found.value === null || found.value === undefined)) {
        fail('records_invalid', `required field '${field.key}' is missing/null`);
      }
      physical[field.slot as RecordsSlot] = found.present ? normalizeField(field, found.value) : null;
    }
    return { physical, present };
  };

  const validateReferences = (
    owner: RecordsPackRef,
    kind: string,
    id: string,
    physical: PhysicalFields,
  ): void => {
    for (const slot of SLOT_NAMES.filter((name) => name.startsWith('r'))) {
      const value = physical[slot];
      if (value === null) continue;
      const ref = canonicalRef(value);
      if (ref.kind === kind && ref.id === id) continue;
      if (!rowStmt(owner, ref.kind, ref.id)) {
        fail('records_invalid', `reference '${ref.encoded}' does not target an existing row in this pack`);
      }
    }
  };

  // The statements from here to deleteRecord run on every create, update and delete, or
  // every event retired, and are prepared once per store like namespaceRow's: compiling
  // them on each call was a quarter of the CPU that seeding 6,306 ledger operations took
  // (2026-10-23). None iterates or sets a mode on its statement, so one serves every call.
  let reverseDeleteStatement: Database.Statement | undefined;
  let reverseInsertStatement: Database.Statement | undefined;
  const replaceReverseRefs = (
    owner: RecordsPackRef,
    kind: string,
    id: string,
    physical: PhysicalFields,
  ): void => {
    (reverseDeleteStatement ??= db.prepare(`DELETE FROM ${REVERSE_TABLE}
      WHERE publisher=? AND pack_slug=? AND source_kind=? AND source_pk=?`))
      .run(owner.publisher, owner.pack_slug, kind, id);
    const insert = reverseInsertStatement ??= db.prepare(`INSERT INTO ${REVERSE_TABLE}
      (publisher,pack_slug,source_kind,source_pk,source_slot,target_kind,target_pk)
      VALUES (?,?,?,?,?,?,?)`);
    for (const slot of SLOT_NAMES.filter((name) => name.startsWith('r'))) {
      const value = physical[slot];
      if (value === null) continue;
      const ref = canonicalRef(value);
      insert.run(owner.publisher, owner.pack_slug, kind, id, slot, ref.kind, ref.id);
    }
  };

  const reserveMutation = (ns: NamespaceRow, rowDelta: number, byteDelta: number, emits: boolean): void => {
    if (ns.row_count + rowDelta > ns.row_limit || ns.payload_bytes + byteDelta > ns.byte_limit) {
      fail('records_quota_exceeded', 'Records namespace quota would be exceeded', {
        rows: ns.row_count,
        row_limit: ns.row_limit,
        payload_bytes: ns.payload_bytes,
        byte_limit: ns.byte_limit,
        requested_row_delta: rowDelta,
        requested_byte_delta: byteDelta,
      });
    }
    if (emits && ns.outbox_count + 1 > ns.outbox_limit) {
      fail('records_backpressure', 'Records outbox quota would be exceeded');
    }
    // A global limit the owner never set is RECORDS_QUOTA_NO_LIMIT, which no count
    // reaches (it is 9 PB of payload). Then counting every row of every pack on each
    // write decides nothing. All three are read first: an invalid one still refuses.
    const rowLimit = globalLimit('row_limit');
    const byteLimit = globalLimit('byte_limit');
    const outboxLimit = globalLimit('outbox_limit');
    if (rowLimit === RECORDS_QUOTA_NO_LIMIT && byteLimit === RECORDS_QUOTA_NO_LIMIT
      && (!emits || outboxLimit === RECORDS_QUOTA_NO_LIMIT)) return;
    const global = globalQuota();
    if (global.row_count + rowDelta > global.row_limit
      || global.payload_bytes + global.reserved_payload_bytes + byteDelta > global.byte_limit) {
      fail('records_quota_exceeded', 'global Records quota would be exceeded', {
        rows: global.row_count,
        row_limit: global.row_limit,
        payload_bytes: global.payload_bytes,
        byte_limit: global.byte_limit,
        requested_row_delta: rowDelta,
        requested_byte_delta: byteDelta,
      });
    }
    if (emits && global.outbox_count + 1 > global.outbox_limit) {
      fail('records_backpressure', 'global Records outbox quota would be exceeded');
    }
  };

  let accountingStatement: Database.Statement | undefined;
  const updateAccounting = (
    owner: RecordsPackRef,
    rowDelta: number,
    byteDelta: number,
    eventDelta: number,
    stamp: number,
  ): void => {
    const changed = (accountingStatement ??= db.prepare(`UPDATE ${NAMESPACE_TABLE}
      SET row_count=row_count+?, payload_bytes=payload_bytes+?, outbox_count=outbox_count+?,
          data_generation=data_generation+1, updated_at=?
      WHERE publisher=? AND pack_slug=?
        AND row_count+? >= 0 AND payload_bytes+? >= 0 AND outbox_count+? >= 0`))
      .run(rowDelta, byteDelta, eventDelta, stamp, owner.publisher, owner.pack_slug, rowDelta, byteDelta, eventDelta);
    if (changed.changes !== 1) fail('records_incoherent', 'Records accounting update failed');
  };

  let outboxDecrementStatement: Database.Statement | undefined;
  const decrementOutboxAccounting = (owner: RecordsPackRef, stamp: number): void => {
    const changed = (outboxDecrementStatement ??= db.prepare(`UPDATE ${NAMESPACE_TABLE}
      SET outbox_count=outbox_count-1,updated_at=?
      WHERE publisher=? AND pack_slug=? AND outbox_count>0`))
      .run(stamp, owner.publisher, owner.pack_slug);
    if (changed.changes !== 1) {
      fail('records_incoherent', 'Records outbox accounting decrement failed');
    }
  };

  const publishChangeNotice = (event: RecordsChangeNotice): void => {
    try { afterLocalCommit(db, () => options.onChange?.(event)); }
    catch { /* a screen-refresh sink never breaks a committed write */ }
  };
  /** Tell open pages that records changed: once an approved change has gone through, or as soon as this one commits. */
  const announceChange = (notice: RecordsChangeNotice): void => {
    if (options.onChange === undefined || mutationReview?.preview) return;
    if (mutationReview) mutationReview.notices.push(notice);
    else publishChangeNotice(notice);
  };

  let outboxRootStatement: Database.Statement | undefined;
  let outboxFanoutStatement: Database.Statement | undefined;
  let outboxInsertStatement: Database.Statement | undefined;
  let deliveryInsertStatement: Database.Statement | undefined;
  const enqueue = (
    ns: NamespaceRow,
    row: Pick<RowShape, 'kind' | 'pk' | 'resource_incarnation'>,
    revision: number,
    type: RecordsEventPointer['type'],
    changedFields: string[],
    cause: RecordsMutationCause,
    execution: Pick<RecordsExecutionCall, 'root_event_id' | 'causal_depth' | 'watcher_digest'>,
    stamp: number,
  ): string | undefined => {
    if (SUPPRESSED_CAUSES.has(cause)) return undefined;
    const { kind, pk: id, resource_incarnation } = row;
    const depth = execution.causal_depth ?? 0;
    if (!Number.isSafeInteger(depth) || depth < 0 || depth > RECORDS_MAX_CAUSAL_DEPTH) {
      fail('records_invalid', 'record watcher causal depth is invalid/exhausted');
    }
    const eventId = randomUUID();
    // What starts nothing is the end of its chain: it takes none of the chain's fan-out budget.
    const historyOnly = HISTORY_ONLY_CAUSES.has(cause);
    const chainRoot = historyOnly ? undefined : execution.root_event_id;
    const rootEventId = chainRoot ?? eventId;
    if (chainRoot !== undefined
      && !(outboxRootStatement ??= db.prepare(`SELECT 1 FROM ${OUTBOX_TABLE} WHERE event_id=? OR root_event_id=? LIMIT 1`))
        .get(rootEventId, rootEventId)) {
      fail('records_invalid', 'record watcher root event is forged or expired');
    }
    if (chainRoot !== undefined) {
      const fanout = (outboxFanoutStatement ??= db.prepare(`SELECT count(*) AS n FROM ${OUTBOX_TABLE} WHERE root_event_id=?`))
        .get(rootEventId) as { n: number };
      if (fanout.n >= RECORDS_MAX_CAUSAL_FANOUT) {
        fail('records_backpressure', 'record watcher causal fan-out budget is exhausted');
      }
    }
    (outboxInsertStatement ??= db.prepare(`INSERT INTO ${OUTBOX_TABLE}
      (event_id,publisher,pack_slug,kind,pk,event_type,event_revision,record_incarnation,changed_fields_json,
       activation_generation,subscriber_digest,cause,root_event_id,causal_depth,watcher_digest,
       status,retry_count,created_at,delivered_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`))
      .run(
        eventId, ns.publisher, ns.pack_slug, kind, id, type, revision, resource_incarnation,
        JSON.stringify([...changedFields].sort()), ns.activation_generation,
        ns.subscriber_digest, cause, rootEventId, depth, execution.watcher_digest ?? null,
        historyOnly ? 'delivered' : 'pending', stamp, historyOnly ? stamp : null,
      );
    if (historyOnly) return eventId;
    announceChange({
      owner: { publisher: ns.publisher, pack_slug: ns.pack_slug },
      entity: kind,
      id,
      // ⛔ THE POINTER'S VOCABULARY IS `record.created`, NOT `created`. Comparing
      // against the bare words matches nothing, so every event would have read as
      // an `update` — a silent, uniformly-wrong mapping that no test of the write
      // path would notice, because the write still happens.
      op: type === 'record.created'
        ? 'insert'
        : type === 'record.deleted' ? 'delete' : 'update',
    });
    const pointer: RecordsEventPointer = {
      event_id: eventId,
      type,
      owner: { publisher: ns.publisher, pack_slug: ns.pack_slug },
      entity: kind,
      id,
      revision,
      changed_fields: [...changedFields].sort(),
      activation_generation: ns.activation_generation,
      subscriber_digest: ns.subscriber_digest,
      cause,
      created_at: stamp,
    };
    const subscribers = JSON.parse(ns.subscribers_json) as RecordsSubscriberBinding[];
    const insertDelivery = deliveryInsertStatement ??= db.prepare(`INSERT INTO ${OUTBOX_DELIVERY_TABLE}
      (event_id,binding_digest,recipe_id,recipe_digest,trigger_digest,subscriber_json,status,retry_count)
      VALUES (?,?,?,?,?,?, 'pending',0)`);
    for (const subscriber of subscribers) {
      if (!recordsSubscriberMatches(subscriber, pointer)) continue;
      insertDelivery.run(
        eventId, subscriber.binding_digest, subscriber.recipe_id,
        subscriber.recipe_digest, subscriber.trigger_digest, canonicalJson(subscriber),
      );
    }
    return eventId;
  };

  const physicalFromRow = (row: RowShape): PhysicalFields => Object.fromEntries(
    SLOT_NAMES.map((slot) => {
      const value = row[slot];
      return [slot, typeof value === 'bigint' && !slot.startsWith('dec') ? Number(value) : value];
    }),
  ) as PhysicalFields;

  const assertRowCoherent = (ns: NamespaceRow, row: RowShape): void => {
    const version = safeNumber(row.version, 'row version');
    if (version !== ns.version) {
      db.prepare(`UPDATE ${NAMESPACE_TABLE}
        SET state='incoherent',last_known_state='ready',detected_at=?,reason=?,state_generation=state_generation+1,updated_at=?
        WHERE publisher=? AND pack_slug=? AND state='ready'`)
        .run(now(), `row ${row.kind}/${row.pk} has version ${version}, ready is ${ns.version}`, now(), ns.publisher, ns.pack_slug);
      fail('records_incoherent', 'row version disagrees with ready namespace');
    }
  };

  /** ⚠ Takes only the two fields it reads, NOT a whole `RecordsExecutionBinding`.
   *  The re-derivation call site had to cast `{ entity, natural_key }` up to the
   *  full binding, which silenced the missing-field check on every OTHER field —
   *  so if this function ever grew a third field read, the caller would have
   *  handed it `undefined` with no warning anywhere. */
  const naturalId = (
    binding: Pick<RecordsExecutionBinding, 'entity' | 'natural_key'>,
    schema: RecordsSchemaSnapshot,
    values: unknown,
  ): string => {
    const entity = entityFor(schema, binding.entity);
    const byKey = new Map(entity.fields.map((field) => [field.key, field]));
    const source = values as Record<string, unknown>;
    const tuple = binding.natural_key!.map((key) => {
      const field = byKey.get(key)!;
      const found = recordsPathValue(source, key);
      if (!found.present || found.value === null) fail('records_invalid', `natural_key field '${key}' is required`);
      const normalized = normalizeField(field, found.value);
      return typeof normalized === 'bigint' ? normalized.toString() : normalized;
    });
    return `nk_${sha256(canonicalJson([binding.entity, ...tuple]))}`;
  };

  const immutableFields = (ns: NamespaceRow, entity: string): Set<string> => {
    const binds = installedOperations(ns).bindings;
    return new Set(binds
      .filter((bind) => bind.entity === entity && bind.action === 'create')
      .flatMap((bind) => bind.natural_key ?? []));
  };

  /** D-221 §6.2 — the ENTITY's natural key, read from the installed operation
   *  inventory rather than from whichever bind the caller dispatched.
   *
   *  `natural_key` is admissible only on `create` (authoring §5.2), so keying
   *  the derivation off `call.binding.natural_key` alone leaves every SIBLING
   *  bind on the same entity — a second unkeyed `create`, or an `upsert` —
   *  free to seat a row at a caller-chosen id holding an already-taken tuple.
   *  Uniqueness has to be a property of the entity, not of the dispatch. */
  const declaredNaturalKey = (ns: NamespaceRow, entity: string): string[] | undefined => {
    const binds = installedOperations(ns).bindings;
    for (const bind of binds) {
      if (bind.entity === entity && bind.action === 'create' && bind.natural_key !== undefined) {
        return bind.natural_key;
      }
    }
    return undefined;
  };

  const entityNaturalKeys = (owner: RecordsPackRef): Record<string, string[]> => {
    assertPackRef(owner);
    const ns = namespaceRow(owner);
    if (!ns) return {};
    const out: Record<string, string[]> = {};
    const schema = installedSchema(ns);
    for (const entity of Object.keys(schema.entities ?? {})) {
      const key = declaredNaturalKey(ns, entity);
      if (key !== undefined) out[entity] = [...key].sort();
    }
    return out;
  };

  let insertRowStatement: Database.Statement | undefined;
  const insertRow = (
    owner: RecordsPackRef,
    kind: string,
    id: string,
    version: number,
    principal: string,
    physical: PhysicalFields,
    payload: number,
    stamp: number,
  ): void => {
    (insertRowStatement ??= db.prepare(`INSERT INTO ${ROW_TABLE}
      (publisher,pack_slug,kind,pk,version,revision,created_at,updated_at,created_by,updated_by,payload_bytes,${SLOT_NAMES.join(',')})
      VALUES (?,?,?,?,?,0,?,?,?,?,?,${SLOT_NAMES.map(() => '?').join(',')})`))
      .run(
        owner.publisher, owner.pack_slug, kind, id, version, stamp, stamp, principal, principal, payload,
        ...SLOT_NAMES.map((slot) => physical[slot]),
      );
  };

  const isBillableHours = (owner: RecordsPackRef): boolean =>
    owner.publisher === BILLABLE_HOURS_OWNER.publisher && owner.pack_slug === BILLABLE_HOURS_OWNER.pack_slug;

  const retainerTimeScope = (schema: RecordsSchemaSnapshot, values: PhysicalFields) => {
    const fields = schema.entities.entry?.fields ?? [];
    const value = (key: string): unknown => {
      const field = fields.find(field => field.key === key);
      return field ? wireValue(field, values[field.slot as RecordsSlot]) : undefined;
    };
    const ref = value('engagement_ref'), workedOn = value('worked_on');
    if (typeof ref !== 'string' || !ref.startsWith('engagement/') || typeof workedOn !== 'string') return;
    const engagement = rowStmt(BILLABLE_HOURS_OWNER, 'engagement', canonicalRef(ref).id);
    if (!engagement) return;
    const incarnation = engagement.resource_incarnation;
    const month = workedOn.slice(0, 7);
    return { incarnation, month, billable: value('billable') === true,
      claimed: value('invoiced') === true || !!value('invoice_ref') };
  };

  const assertRetainerTimeWrite = (
    owner: RecordsPackRef, kind: string, schema: RecordsSchemaSnapshot,
    next?: PhysicalFields, previous?: PhysicalFields,
  ) => {
    if (!isBillableHours(owner) || kind !== 'entry') return;
    const before = previous ? retainerTimeScope(schema, previous) : undefined;
    const after = next ? retainerTimeScope(schema, next) : undefined;
    for (const entry of [before, after]) {
      if (entry?.billable && retainerLedger.isClosed(entry.incarnation, entry.month)) {
        fail(next ? 'records_conflict' : 'records_relationship_restrict',
          'This time belongs to a closed retainer month. Review its settlement in Monthly retainers.');
      }
    }
    if (after?.billable && after.claimed && retainerLedger.terms(after.incarnation, after.month)) {
      fail('records_conflict', 'This time is covered by retainer terms. Prepare overage in Monthly retainers.');
    }
  };

  // The legacy pull checks source_ref before it starts writing. Check again under
  // the Records write lock so it can race a reviewed pull without billing twice.
  const assertUniqueInvoiceHours = (
    owner: RecordsPackRef, kind: string, schema: RecordsSchemaSnapshot, id: string,
    values: PhysicalFields, cause: RecordsMutationCause, previous?: PhysicalFields,
  ): void => {
    if (owner.publisher !== INVOICE_BOOK_OWNER.publisher || owner.pack_slug !== INVOICE_BOOK_OWNER.pack_slug || kind !== 'billable_item') return;
    const fields = entityFor(schema, kind).fields;
    const source = fields.find(field => field.key === 'source')?.slot as RecordsSlot | undefined;
    const reference = fields.find(field => field.key === 'source_ref')?.slot as RecordsSlot | undefined;
    if (!source || !reference || !SLOT_NAMES.includes(source) || !SLOT_NAMES.includes(reference)) return;
    const ref = values[reference];
    if (previous?.[source] === 'retainer' && (values[source] !== 'retainer' || previous[reference] !== ref)) {
      fail('records_conflict', 'An overage item keeps its retainer settlement reference.');
    }
    if (values[source] === 'retainer' && previous?.[source] !== 'retainer' && cause !== 'owner_retainer_close') {
      fail('records_unauthorized', 'Prepare an overage item from Monthly retainers.');
    }
    if (values[source] !== 'hours' || typeof ref !== 'string' || !ref) return;
    if (previous?.[source] === 'hours' && previous[reference] === ref) return;
    const entry = rowStmt(BILLABLE_HOURS_OWNER, 'entry', ref);
    const timePack = entry ? namespaceRow(BILLABLE_HOURS_OWNER) : undefined;
    if (entry && timePack?.state === 'ready') {
      const period = retainerTimeScope(installedSchema(timePack), physicalFromRow(entry));
      if (period && retainerLedger.terms(period.incarnation, period.month)) {
        fail('records_conflict', 'This time is covered by retainer terms. Prepare overage in Monthly retainers.');
      }
    }
    const duplicate = db.prepare(`SELECT 1 FROM ${ROW_TABLE}
      WHERE publisher=? AND pack_slug=? AND kind=? AND ${source}='hours' AND ${reference}=? AND pk<>? LIMIT 1`)
      .get(owner.publisher, owner.pack_slug, kind, ref, id);
    if (duplicate) fail('records_conflict', 'These hours already have an invoice item.');
  };

  const createRecord = (
    call: RecordsExecutionCall,
    ns: NamespaceRow,
    schema: RecordsSchemaSnapshot,
  ): { record: RecordsFriendlyRecord; replayed: boolean } => {
    const values = call.args.values;
    const normalized = normalizeValues(schema, call.binding.entity, values, 'full');
    // Derive from the ENTITY key, not this bind's. A sibling unkeyed `create`
    // (or the `upsert` insert branch, which lands here) must not be able to
    // supply its own id for a tuple the entity says is unique.
    const entityNaturalKey = declaredNaturalKey(ns, call.binding.entity);
    if (entityNaturalKey !== undefined
      && call.binding.natural_key !== undefined
      && canonicalJson(call.binding.natural_key) !== canonicalJson(entityNaturalKey)) {
      fail('records_invalid', `natural_key on '${call.binding.entity}' disagrees with the installed entity key`);
    }
    const id = entityNaturalKey !== undefined
      ? (() => {
          if (call.args.id !== undefined) fail('records_invalid', 'id is forbidden on a natural_key entity');
          return naturalId({ ...call.binding, natural_key: entityNaturalKey }, schema, values);
        })()
      : call.args.id === undefined ? allocatedReviewId(call.binding) : assertId(call.args.id);
    if (mutationReview?.rebase && entityNaturalKey === undefined && call.args.id === undefined) call.args.id = id;
    const payload = logicalPayloadBytes(id, normalized.physical);
    const cause = call.cause ?? 'recipe';
    const emits = waitsForWatchers(cause);
    const tx = db.transaction(() => {
      const currentNs = namespaceRow(call.binding.owner)!;
      requireState(call.binding, true);
      const existing = rowStmt(call.binding.owner, call.binding.entity, id);
      rememberReviewedRow(call.binding, id, existing, schema);
      if (existing) {
        if (mutationReview?.rebase) fail('records_conflict', 'The proposed insert ID is occupied. Prepare a separate change for this record.');
        assertRowCoherent(currentNs, existing);
        const current = physicalFromRow(existing);
        if (SLOT_NAMES.every((slot) => Object.is(current[slot], normalized.physical[slot]))) {
          return { row: existing, replayed: true };
        }
        fail('records_conflict', `record '${id}' already exists with different/currently edited values`, {
          version: safeNumber(existing.version, 'version'),
          revision: safeNumber(existing.revision, 'revision'),
          // ⛔ THE ID IS CARRIED because on a natural_key entity the CALLER CANNOT
          // DERIVE IT. The store computes it from the key's own fields, and a CSV
          // import that wants to overwrite this row needs to address it — an
          // `update` takes an id. Without this the overwrite mode could only be
          // built by re-implementing `naturalId` in the importer, which is a
          // second identity derivation one edit away from disagreeing with this one.
          id,
        });
      }
      assertRetainerTimeWrite(call.binding.owner, call.binding.entity, schema, normalized.physical);
      assertUniqueInvoiceHours(call.binding.owner, call.binding.entity, schema, id, normalized.physical, cause);
      reserveMutation(currentNs, 1, payload, emits);
      validateReferences(call.binding.owner, call.binding.entity, id, normalized.physical);
      const stamp = now();
      insertRow(call.binding.owner, call.binding.entity, id, call.binding.pack_version, call.principal, normalized.physical, payload, stamp);
      replaceReverseRefs(call.binding.owner, call.binding.entity, id, normalized.physical);
      const row = rowStmt(call.binding.owner, call.binding.entity, id)!;
      enqueue(currentNs, row, 0, 'record.created', [...normalized.present], cause, call, stamp);
      updateAccounting(call.binding.owner, 1, payload, emits ? 1 : 0, stamp);
      return { row, replayed: false };
    })();
    return { record: projectRow(tx.row, schema), replayed: tx.replayed };
  };

  /** ⛔ The version a recipe names is the pack's it was WRITTEN for, not one it read (D-221 §6.4). An older one goes on
   *  while records of this kind are as they were then (`kinds-since.ts`); past that it is refused, by name. */
  const assertWrittenFor = (ns: NamespaceRow, kind: string, named: number): RecordsKindSince => {
    const current = ns.version!;
    if (named === current) return { since: current, added: {} };
    const known = (JSON.parse(ns.kinds_since_json) as RecordsKindsSince)[kind] ?? { since: current, added: {} };
    if (named > current || named < known.since) {
      fail('records_conflict', `This recipe was written for version ${named} of these records, `
        + (named > current ? `newer than the installed pack, which is at version ${current}. Update the pack.`
          : `and they may have changed by version ${current}. Check that it still fits them, then set its expected_version to ${current}.`),
      { current_version: current, expected_version: named });
    }
    return known;
  };

  let updateRowStatement: Database.Statement | undefined;
  const updateRecord = (
    call: RecordsExecutionCall,
    ns: NamespaceRow,
    schema: RecordsSchemaSnapshot,
  ): { record: RecordsFriendlyRecord } => {
    const id = assertId(call.args.id);
    const expectedVersion = assertSafePositive(call.args.expected_version, 'expected_version');
    const expectedRevision = assertSafeNonNegative(call.args.expected_revision, 'expected_revision');
    const setInput = call.args.set ?? {};
    const unsetInput = call.args.unset ?? [];
    const set = normalizeValues(schema, call.binding.entity, setInput, 'partial');
    if (!Array.isArray(unsetInput) || unsetInput.some((value) => typeof value !== 'string')
      || new Set(unsetInput).size !== unsetInput.length) {
      fail('records_invalid', 'unset must be a unique array of friendly field names');
    }
    const unset = unsetInput as string[];
    for (const key of unset) {
      if (set.present.has(key)) fail('records_invalid', `field '${key}' appears in both set and unset`);
    }
    const entity = entityFor(schema, call.binding.entity);
    const fieldByKey = new Map(entity.fields.map((field) => [field.key, field]));
    const immutable = immutableFields(ns, call.binding.entity);
    for (const key of [...set.present, ...unset]) {
      const field = fieldByKey.get(key);
      if (!field || field.kind === 'id') fail('records_invalid', `field '${key}' is unknown/protected`);
      if (immutable.has(key)) fail('records_invalid', `natural_key field '${key}' is immutable`);
      if (unset.includes(key) && field!.required) fail('records_invalid', `required field '${key}' cannot be unset`);
    }
    const cause = call.cause ?? 'recipe';
    const tx = db.transaction(() => {
      const currentNs = namespaceRow(call.binding.owner)!;
      requireState(call.binding, true);
      const current = requireValue(
        rowStmt(call.binding.owner, call.binding.entity, id),
        'records_not_found',
        `record '${id}' was not found`,
      );
      assertRowCoherent(currentNs, current);
      rememberReviewedRow(call.binding, id, current, schema);
      const revision = safeNumber(current.revision, 'revision');
      const version = safeNumber(current.version, 'version');
      assertWrittenFor(currentNs, call.binding.entity, expectedVersion);
      if (revision !== expectedRevision) {
        fail('records_conflict', 'stale Records version/revision', { current_version: version, current_revision: revision });
      }
      // ⛔ Compare the PREIMAGE, never the raw row. The row statements set
      // `safeIntegers(true)`, so every INTEGER column arrives as a `bigint` while
      // `next` holds normalized values — `Object.is(1785000000000n, 1785000000000)`
      // is false, so an INTEGER-backed slot always read as changed. That silently
      // defeated the no-op refusal for exactly `b*` and `dt*` (`n*` is REAL and
      // `dec*` stays a bigint on both sides, so neither was affected): a re-issued
      // identical update bumped `revision` and emitted `record.updated` with
      // `changed_fields` naming fields that had not changed. Every sibling
      // comparison in this file — the create replay check and both migration
      // paths — already normalizes first; this one did not.
      const preimage = physicalFromRow(current);
      const next = { ...preimage };
      for (const key of set.present) {
        const field = fieldByKey.get(key)!;
        next[field.slot as RecordsSlot] = set.physical[field.slot as RecordsSlot];
      }
      for (const key of unset) {
        const field = fieldByKey.get(key)!;
        next[field.slot as RecordsSlot] = null;
      }
      const changed = [...new Set([...set.present, ...unset])].filter((key) => {
        const field = fieldByKey.get(key)!;
        return !Object.is(preimage[field.slot as RecordsSlot], next[field.slot as RecordsSlot]);
      });
      if (changed.length === 0) fail('records_noop', 'The record has these values already, so nothing was changed.');
      if (changed.some(key => ['engagement_ref', 'worked_on', 'period', 'billable', 'minutes', 'invoiced', 'invoice_ref'].includes(key))) {
        assertRetainerTimeWrite(call.binding.owner, call.binding.entity, schema, next, preimage);
      }
      assertUniqueInvoiceHours(call.binding.owner, call.binding.entity, schema, id, next, cause, preimage);
      const payload = logicalPayloadBytes(id, next);
      const delta = payload - safeNumber(current.payload_bytes, 'payload_bytes');
      const emits = waitsForWatchers(cause);
      reserveMutation(currentNs, 0, delta, emits);
      validateReferences(call.binding.owner, call.binding.entity, id, next);
      const stamp = now();
      const result = (updateRowStatement ??= db.prepare(`UPDATE ${ROW_TABLE}
        SET ${SLOT_NAMES.map((slot) => `${slot}=?`).join(',')},revision=revision+1,
        updated_at=?,updated_by=?,payload_bytes=?
        WHERE publisher=? AND pack_slug=? AND kind=? AND pk=? AND version=? AND revision=?`))
        .run(
          ...SLOT_NAMES.map((slot) => next[slot]), stamp, call.principal, payload,
          call.binding.owner.publisher, call.binding.owner.pack_slug, call.binding.entity, id,
          version, expectedRevision,
        );
      if (result.changes !== 1) fail('records_conflict', 'concurrent Records update lost CAS');
      replaceReverseRefs(call.binding.owner, call.binding.entity, id, next);
      const event = enqueue(currentNs, current, revision + 1, 'record.updated', changed, cause, call, stamp);
      updateAccounting(call.binding.owner, 0, delta, emits ? 1 : 0, stamp);
      mutationReview?.onUpdate?.({
        owner: call.binding.owner, entity: call.binding.entity, id,
        incarnation: current.resource_incarnation, changed_fields: [...changed].sort(),
      }, event);
      return rowStmt(call.binding.owner, call.binding.entity, id)!;
    })();
    return { record: projectRow(tx, schema) };
  };

  let deleteBlockersStatement: Database.Statement | undefined;
  const deleteBlockers = (owner: RecordsPackRef, entity: string, id: string) =>
    (deleteBlockersStatement ??= db.prepare(`SELECT source_kind,source_pk,source_slot FROM ${REVERSE_TABLE}
      WHERE publisher=? AND pack_slug=? AND target_kind=? AND target_pk=? LIMIT 21`))
      .all(owner.publisher, owner.pack_slug, entity, id) as Array<Record<string, string>>;
  let deleteRowStatement: Database.Statement | undefined;
  const deleteRecord = (
    call: RecordsExecutionCall,
    schema: RecordsSchemaSnapshot,
    ownerControl = false,
    expectedIncarnation?: string,
  ): { deleted: true; id: string; revision: number } => {
    const id = assertId(call.args.id);
    const expectedVersion = assertSafePositive(call.args.expected_version, 'expected_version');
    const expectedRevision = assertSafeNonNegative(call.args.expected_revision, 'expected_revision');
    const cause = call.cause ?? 'recipe';
    return db.transaction(() => {
      const currentNs = namespaceRow(call.binding.owner)!;
      if (ownerControl) {
        if (currentNs?.state !== 'ready') {
          fail('records_not_ready', `owner delete requires a ready namespace`);
        }
        if (
          currentNs.version !== call.binding.pack_version
          || currentNs.storage_schema_hash !== call.binding.storage_schema_hash
          || currentNs.declaration_hash !== call.binding.declaration_hash
        ) {
          fail('records_conflict', 'namespace activation changed before owner delete');
        }
        entityFor(schema, call.binding.entity);
      } else {
        requireState(call.binding, true);
      }
      const current = requireValue(
        rowStmt(call.binding.owner, call.binding.entity, id),
        'records_not_found',
        `record '${id}' was not found`,
      );
      assertRowCoherent(currentNs, current);
      rememberReviewedRow(call.binding, id, current, schema);
      const version = safeNumber(current.version, 'version');
      const revision = safeNumber(current.revision, 'revision');
      if (expectedIncarnation !== undefined && current.resource_incarnation !== expectedIncarnation) {
        fail('records_conflict', 'This record was replaced. Refresh Records before deleting it.');
      }
      assertWrittenFor(currentNs, call.binding.entity, expectedVersion);
      if (revision !== expectedRevision) {
        fail('records_conflict', 'stale Records version/revision', { current_version: version, current_revision: revision });
      }
      assertRetainerTimeWrite(call.binding.owner, call.binding.entity, schema, undefined, physicalFromRow(current));
      const blockers = deleteBlockers(call.binding.owner, call.binding.entity, id);
      if (blockers.length > 0) {
        fail('records_relationship_restrict', 'record has inbound references', { blockers: blockers.slice(0, 20) });
      }
      const emits = waitsForWatchers(cause);
      reserveMutation(currentNs, -1, -safeNumber(current.payload_bytes, 'payload_bytes'), emits);
      const stamp = now();
      const deleted = (deleteRowStatement ??= db.prepare(`DELETE FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND kind=? AND pk=? AND version=? AND revision=?`))
        .run(call.binding.owner.publisher, call.binding.owner.pack_slug, call.binding.entity, id, version, expectedRevision);
      if (deleted.changes !== 1) fail('records_conflict', 'concurrent Records delete lost CAS');
      if (cause !== 'owner_trash') related.forget({ owner: call.binding.owner, entity: call.binding.entity,
        id, expected_incarnation: current.resource_incarnation });
      options.runLedger?.forgetRecord(call.binding.owner, call.binding.entity, id);
      enqueue(currentNs, current, revision + 1, 'record.deleted', [], cause, call, stamp);
      updateAccounting(call.binding.owner, -1, -safeNumber(current.payload_bytes, 'payload_bytes'), emits ? 1 : 0, stamp);
      return { deleted: true as const, id, revision: revision + 1 };
    })();
  };

  const filterList = (
    input: unknown,
    binding: Pick<RecordsExecutionBinding, 'filter_fields'>,
    schema: RecordsSchemaSnapshot,
    entityName: string,
    ownerMode = false,
  ): RecordsFilter[] => {
    if (input === undefined) return [];
    assertJsonTree(input, '$.filters');
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('records_invalid', 'filters must be an object');
    const entries = Object.entries(input as Record<string, unknown>);
    if (entries.length > RECORDS_MAX_PREDICATES) fail('records_invalid', `at most ${RECORDS_MAX_PREDICATES} predicates are admitted`);
    const admitted = new Set(binding.filter_fields ?? []);
    const entity = entityFor(schema, entityName);
    const byKey = new Map(entity.fields.map((field) => [field.key, field]));
    return entries.map(([fieldName, raw]): RecordsFilter => {
      const field = byKey.get(fieldName);
      if (!field || field.kind === 'id' || (!ownerMode && !admitted.has(fieldName))) {
        fail('records_invalid', `filter field '${fieldName}' is not admitted`);
      }
      const admittedField = field!;
      const descriptor = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? raw as Record<string, unknown>
        : { op: 'eq', value: raw };
      const op = descriptor.op;
      if (typeof op !== 'string' || !['eq','ne','lt','lte','gt','gte','in','prefix','is_null'].includes(op)) {
        fail('records_invalid', `predicate '${String(op)}' is not admitted`);
      }
      if (Object.keys(descriptor).some((key) => key !== 'op' && key !== 'value')) {
        fail('records_invalid', `filter '${fieldName}' has unknown keys`);
      }
      if (op === 'is_null') {
        if (descriptor.value !== undefined && typeof descriptor.value !== 'boolean') fail('records_invalid', 'is_null value must be boolean/omitted');
        return { field: fieldName, op: 'is_null', value: descriptor.value ?? true };
      }
      const predicate = op as RecordsFilter['op'];
      if (admittedField.kind === 'text') fail('records_invalid', `long-text field '${fieldName}' admits only is_null`);
      if (predicate === 'prefix' && admittedField.kind !== 'string') fail('records_invalid', 'prefix is admitted only on indexed strings');
      if (['lt','lte','gt','gte'].includes(predicate) && !['number','decimal','date','datetime'].includes(admittedField.kind)) {
        fail('records_invalid', `range predicate is not admitted on ${admittedField.kind}`);
      }
      if (predicate === 'in') {
        if (!Array.isArray(descriptor.value) || descriptor.value.length === 0 || descriptor.value.length > RECORDS_MAX_IN_ITEMS) {
          fail('records_invalid', `in requires 1..${RECORDS_MAX_IN_ITEMS} items`);
        }
        const values = descriptor.value as unknown[];
        return { field: fieldName, op: 'in', value: values.map((entry: unknown) => normalizeField(admittedField, entry)) };
      }
      return { field: fieldName, op: predicate, value: normalizeField(admittedField, descriptor.value) };
    });
  };

  const filterCanonical = (filters: RecordsFilter[]): string => canonicalJson(filters.map((filter) => ({
    ...filter,
    value: Array.isArray(filter.value)
      ? filter.value.map((value) => typeof value === 'bigint' ? value.toString() : value)
      : typeof filter.value === 'bigint' ? filter.value.toString() : filter.value,
  })).sort((a, b) => a.field.localeCompare(b.field)));

  const sqlFilters = (
    filters: RecordsFilter[],
    schema: RecordsSchemaSnapshot,
    kind: string,
  ): { sql: string; params: PhysicalValue[] } => {
    const byKey = new Map(entityFor(schema, kind).fields.map((field) => [field.key, field]));
    const parts: string[] = [];
    const params: PhysicalValue[] = [];
    for (const filter of filters) {
      const field = byKey.get(filter.field)!;
      const slot = field.slot;
      if (!SLOT_SET.has(slot)) fail('records_invalid', 'protected/raw slot filter refused');
      if (filter.op === 'is_null') {
        parts.push(`${slot} IS ${filter.value === false ? 'NOT ' : ''}NULL`);
      } else if (filter.op === 'in') {
        const values = filter.value as PhysicalValue[];
        parts.push(`${slot} IN (${values.map(() => '?').join(',')})`);
        params.push(...values);
      } else if (filter.op === 'prefix') {
        // Binary range avoids LIKE's wildcard/collation ambiguity.
        const prefix = filter.value as string;
        // ⛔ `prefix + U+10FFFF` is NOT an upper bound: it is itself a string
        // with that prefix, and anything continuing past it (`x` + U+10FFFF +
        // "tail") sorts ABOVE it while still satisfying `startsWith(prefix)`.
        // Verified — such a row stored fine and matched neither search nor
        // count. The true exclusive bound is the lexicographic successor:
        // increment the last code point that can be incremented, dropping any
        // U+10FFFF suffix. A prefix that is entirely U+10FFFF has no successor,
        // so it takes the lower bound alone.
        const successor = lexicographicSuccessor(prefix);
        if (successor === null) {
          parts.push(`${slot} >= ? COLLATE BINARY`);
          params.push(prefix);
        } else {
          parts.push(`(${slot} >= ? COLLATE BINARY AND ${slot} < ? COLLATE BINARY)`);
          params.push(prefix, successor);
        }
      } else {
        const sqlOp = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }[filter.op];
        parts.push(`${slot} ${sqlOp} ?`);
        params.push(filter.value as PhysicalValue);
      }
    }
    return { sql: parts.length ? ` AND ${parts.join(' AND ')}` : '', params };
  };

  const assertQueryPlanWithinBudget = (
    sql: string,
    params: readonly PhysicalValue[],
    ns: NamespaceRow,
    label: 'search' | 'count' | 'aggregate',
  ): void => {
    // Candidate cardinality caps the result side below. This preflight closes
    // the other half of the budget: a sparse-index miss (notably `is_null:true`
    // or an unfiltered browse) must not inspect an arbitrarily large namespace
    // merely because it happens to return few rows.
    if (ns.row_count <= RECORDS_MAX_QUERY_ROWS) return;
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>;
    const usesFixedSparseIndex = plan.some((entry) =>
      /USING (?:COVERING )?INDEX core_records_(?:n|dec|s|d|dt|b|r)\d+_idx/i.test(entry.detail));
    if (!usesFixedSparseIndex) {
      fail(
        'records_query_budget',
        `${label} would scan more than the ${RECORDS_MAX_QUERY_ROWS}-row namespace budget`,
        { namespace_rows: ns.row_count, plan: plan.map((entry) => entry.detail).slice(0, 8) },
      );
    }
  };

  const fixedQueryDriver = (
    filters: readonly RecordsFilter[],
    schema: RecordsSchemaSnapshot,
    kind: string,
    scopeField?: string,
  ): { filter: RecordsFilter; field: RecordsFieldSnapshot } | undefined => {
    const fields = new Map(entityFor(schema, kind).fields.map((field) => [field.key, field]));
    const ranked = filters
      // `ne` is not a bounded index range: SQLite may walk a million equal
      // entries before producing a small number of non-equal candidates. A
      // LIMIT therefore bounds results, not examined index entries. It can be
      // applied as a secondary predicate after another safe driver, but must
      // never be the large-namespace driver itself.
      .filter((filter) => filter.op !== 'ne'
        && (filter.op !== 'is_null' || filter.value === false))
      .filter(filter => scopeField === undefined || filter.field === scopeField && (filter.op === 'eq' || filter.op === 'in'))
      .map((filter) => ({
        filter,
        field: fields.get(filter.field),
        rank: filter.op === 'eq' || filter.op === 'in' ? 0
          : filter.op === 'prefix' || ['lt', 'lte', 'gt', 'gte'].includes(filter.op) ? 1
            : 2,
      }))
      .filter((entry): entry is typeof entry & { field: RecordsFieldSnapshot } =>
        entry.field !== undefined && INDEXED_SLOTS.includes(entry.field.slot as RecordsSlot))
      .sort((left, right) => left.rank - right.rank || left.filter.field.localeCompare(right.filter.field));
    const selected = ranked[0];
    return selected === undefined
      ? undefined
      : { filter: selected.filter, field: selected.field };
  };

  /** The SELECT list a scan needs, and nothing else.
   *
   *  ⛔ `SELECT *` here is a memory bound, not a style question. A row may carry
   *  2 MiB (`RECORDS_MAX_ROW_BYTES`) and the work ceiling is 100,000 rows
   *  (`RECORDS_MAX_QUERY_ROWS`), so hydrating every candidate to select a
   *  200-row page — or to return a single integer — puts the whole candidate set
   *  in memory at once. The quota that used to make that survivable is
   *  owner-settable to any safe integer, so raising it turned an ordinary broad
   *  `search`/`count` into something that can exhaust the process.
   *
   *  A scan only ever reads: `pk` (identity + sort tie-break), the two
   *  `_record` timestamps it may sort on, the slots its filters name, and the
   *  slots used for sorting and grouping. `t*` is the expensive family (1 MiB each) and only
   *  `is_null` can reach it, so a text slot is projected as a NULL-PRESERVING
   *  sentinel — null-ness is the only fact any admitted text predicate needs. */
  const scanColumns = (
    filters: readonly RecordsFilter[],
    schema: RecordsSchemaSnapshot,
    kind: string,
    ...extraSlots: Array<string | undefined>
  ): string => {
    const fields = new Map(entityFor(schema, kind).fields.map((field) => [field.key, field]));
    const slots = new Set<string>();
    for (const filter of filters) {
      const slot = fields.get(filter.field)?.slot;
      if (slot !== undefined && SLOT_SET.has(slot)) slots.add(slot);
    }
    for (const slot of extraSlots) {
      if (slot !== undefined && SLOT_SET.has(slot)) slots.add(slot);
    }
    const projected = [...slots].sort().map((slot) => slot.startsWith('t')
      // Keeps `IS NULL` / `is_not_null` exact without reading up to 1 MiB.
      ? `CASE WHEN ${slot} IS NULL THEN NULL ELSE '' END AS ${slot}`
      : slot);
    return ['pk', 'created_at', 'updated_at', ...projected].join(',');
  };

  const matchesPhysicalFilters = (
    row: RowShape,
    filters: readonly RecordsFilter[],
    schema: RecordsSchemaSnapshot,
    kind: string,
  ): boolean => {
    const fields = new Map(entityFor(schema, kind).fields.map((field) => [field.key, field]));
    return filters.every((filter) => {
      const field = fields.get(filter.field);
      if (field === undefined || !SLOT_SET.has(field.slot)) return false;
      const actual = row[field.slot as RecordsSlot];
      if (filter.op === 'is_null') return filter.value === false ? actual !== null : actual === null;
      if (actual === null) return false; // SQL comparisons with NULL never match.
      if (filter.op === 'in') {
        return (filter.value as PhysicalValue[]).some((value) => compareWire(actual, value) === 0);
      }
      if (filter.op === 'prefix') {
        return typeof actual === 'string' && actual.startsWith(filter.value as string);
      }
      const compared = compareWire(actual, filter.value as PhysicalValue);
      switch (filter.op) {
        case 'eq': return compared === 0;
        case 'ne': return compared !== 0;
        case 'lt': return compared < 0;
        case 'lte': return compared <= 0;
        case 'gt': return compared > 0;
        case 'gte': return compared >= 0;
        default: return false;
      }
    });
  };

  /** D-221 §6.5 — a cursor is a server-side HANDLE, not a signed payload.
   *
   *  It used to be `base64url(json) + HMAC`, which is integrity WITHOUT
   *  confidentiality: anyone holding one could decode the boundary and read the
   *  raw record id and sort value out of it. That mattered twice — the aliaser
   *  masks a record's id on the way to a model and then handed the same id back
   *  in the cursor beside it, and D-222 § 6 designs a visitor-facing paging link
   *  that carries a cursor into a PUBLIC URL on the stated basis that it is
   *  "opaque and authenticated". It was authenticated. It was not opaque.
   *
   *  Since core owns both ends there is nothing to gain from a stateless token:
   *  the handle is 32 random bytes, so it discloses nothing and there is no
   *  payload for a caller to tamper with — which removes the MAC, the canonical
   *  JSON, the base64url-canonicality check and the payload-shape validator that
   *  only existed because the old body was attacker-supplied. The binding is
   *  compared exactly as before; it is simply read from a row.
   *
   *  Binding to `activation_generation` also turns a comparison into a delete:
   *  install/promote/orphan/purge drop the namespace's cursors outright. */
  const CURSOR_TTL_MS = 24 * 60 * 60 * 1000;
  const CURSOR_CAP_PER_NAMESPACE = 512;

  /** Age out cursors. `core_record_cursors` is an ordinary DURABLE table, so an
   *  unswept row is a permanent orphan.
   *
   *  The TTL pass is GLOBAL, not scoped to whoever is paging: a per-namespace
   *  sweep only ran when THAT namespace minted again, so a pack that paged once
   *  and stopped kept its rows until something else touched it. Any minting
   *  activity anywhere now ages out everyone's, and `createRecordsStore` runs one
   *  pass at boot so a server that stops paging entirely converges to empty.
   *
   *  The CAP stays per-namespace and is applied only for the namespace given, so
   *  one busy pack cannot evict a quiet one's live cursors. */
  const sweepCursors = (owner?: RecordsPackRef): void => {
    db.prepare(`DELETE FROM ${CURSOR_TABLE} WHERE created_at < ?`)
      .run(now() - CURSOR_TTL_MS);
    if (owner === undefined) return;
    db.prepare(`DELETE FROM ${CURSOR_TABLE}
      WHERE publisher=? AND pack_slug=? AND token NOT IN (
        SELECT token FROM ${CURSOR_TABLE} WHERE publisher=? AND pack_slug=?
        ORDER BY created_at DESC LIMIT ?)`)
      .run(
        owner.publisher, owner.pack_slug,
        owner.publisher, owner.pack_slug, CURSOR_CAP_PER_NAMESPACE,
      );
  };

  const mintCursor = (payload: CursorPayload): string => {
    const token = randomBytes(32).toString('base64url');
    const stamp = now();
    db.prepare(`INSERT INTO ${CURSOR_TABLE}
      (token,publisher,pack_slug,entity,operation_digest,pack_version,activation_generation,
       filters_hash,sort,nav,boundary_id,boundary_value_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        token, payload.publisher, payload.pack_slug, payload.entity,
        payload.operation_digest, payload.version, payload.activation_generation,
        payload.filters_hash, payload.sort, payload.nav, payload.boundary_id,
        JSON.stringify(payload.boundary_value), stamp,
      );
    sweepCursors({ publisher: payload.publisher, pack_slug: payload.pack_slug });
    return token;
  };

  const dropCursors = (owner: RecordsPackRef): void => {
    db.prepare(`DELETE FROM ${CURSOR_TABLE} WHERE publisher=? AND pack_slug=?`)
      .run(owner.publisher, owner.pack_slug);
  };

  const resolveCursor = (
    value: string,
    expected: Omit<CursorPayload, 'nav' | 'boundary_id' | 'boundary_value'>,
  ): CursorPayload => {
    const row = db.prepare(`SELECT * FROM ${CURSOR_TABLE} WHERE token=?`).get(value) as
      Record<string, string | number> | undefined;
    // Unknown, swept or expired all read the same to a caller — a handle nobody
    // issued is indistinguishable from one that has aged out, and neither
    // reveals whether some other query's cursor exists.
    if (row === undefined || safeNumber(Number(row.created_at), 'cursor created_at') < now() - CURSOR_TTL_MS) {
      return fail('records_cursor_invalid', 'Records cursor is unknown or expired');
    }
    const payload: CursorPayload = {
      v: 1,
      publisher: String(row.publisher),
      pack_slug: String(row.pack_slug),
      version: safeNumber(Number(row.pack_version), 'cursor pack_version'),
      activation_generation: safeNumber(Number(row.activation_generation), 'cursor activation_generation'),
      operation_digest: String(row.operation_digest),
      entity: String(row.entity),
      filters_hash: String(row.filters_hash),
      sort: String(row.sort),
      nav: row.nav === 'prev' ? 'prev' : 'next',
      boundary_id: String(row.boundary_id),
      boundary_value: JSON.parse(String(row.boundary_value_json)) as CursorValue,
    };
    for (const key of Object.keys(expected) as Array<keyof typeof expected>) {
      if (payload[key] !== expected[key]) fail('records_cursor_invalid', `cursor is bound to another ${key}`);
    }
    return payload;
  };

  const encodeCursorValue = (value: unknown): CursorValue => {
    if (value === null) return { type: 'null' };
    if (typeof value === 'bigint') return { type: 'bigint', value: value.toString() };
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail('records_incoherent', 'cursor boundary contains a non-finite number');
      return { type: 'number', value };
    }
    if (typeof value === 'string') return { type: 'string', value };
    return fail('records_incoherent', 'cursor boundary has an unsupported physical type');
  };

  const decodeCursorValue = (value: CursorValue): PhysicalValue => {
    if (value.type === 'null') return null;
    if (value.type === 'bigint') return BigInt(value.value);
    return value.value;
  };

  const compareWire = (left: unknown, right: unknown): number => {
    if (left === null && right === null) return 0;
    if (left === null) return -1;
    if (right === null) return 1;
    if (typeof left === 'bigint' || typeof right === 'bigint') {
      const a = BigInt(left as bigint | number);
      const b = BigInt(right as bigint | number);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    if (typeof left === 'number' && typeof right === 'number') return left - right;
    return String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0;
  };

  const search = (
    binding: RecordsExecutionBinding,
    args: Record<string, unknown>,
    ns: NamespaceRow,
    schema: RecordsSchemaSnapshot,
    ownerMode = false,
    includeOrphaned = false,
  ): RecordsOwnerSearchResult => {
    if (!ownerMode) requireState(binding);
    else if (ns.state !== 'ready' && !(includeOrphaned && ns.state === 'orphaned')) {
      fail(ns.state === 'incoherent' ? 'records_incoherent' : 'records_not_ready', `namespace is ${ns.state}`);
    }
    const filters = filterList(args.filters, binding, schema, binding.entity, ownerMode);
    const requestedSort = args.sort === undefined
      ? 'id'
      : typeof args.sort === 'string'
        ? args.sort
        : fail('records_invalid', 'sort must be a string');
    if (requestedSort.length === 0 || requestedSort.startsWith('--')) {
      fail('records_invalid', 'sort must be a field with an optional single leading -');
    }
    const descending = requestedSort.startsWith('-');
    const sortName = descending ? requestedSort.slice(1) : requestedSort;
    if (sortName.includes('-') || (!ownerMode && sortName !== 'id' && !(binding.sort_fields ?? []).includes(sortName))) {
      fail('records_invalid', `sort '${requestedSort}' is not admitted`);
    }
    const entity = entityFor(schema, binding.entity);
    const groupRequested = ownerMode && args.group_by !== undefined;
    const groupField = groupRequested ? entity.fields.find(field => field.key === args.group_by) : undefined;
    let grouped: ReturnType<typeof createRecordsGroupedAggregator> | undefined;
    if (groupRequested) {
      if (!groupField || !isRecordsViewGroupField(groupField)) {
        return fail('records_invalid', 'Choose a Records field that supports grouping');
      }
      grouped = createRecordsGroupedAggregator(groupField.key, { count: { fn: 'count' } }, { [groupField.key]: groupField.kind });
    }
    let selectedGroup: RecordsGroupKey | undefined;
    if (ownerMode && args.group_key !== undefined) {
      if (!groupField) return fail('records_invalid', 'Choose a grouping field before opening a group');
      const normalized = wireValue(groupField, normalizeField(groupField, args.group_key)) as RecordsGroupKey;
      selectedGroup = normalized === '' ? null : normalized;
    }
    const sortField = entity.fields.find((field) => field.key === sortName);
    // ⛔ D-282 B2 — the ordered vocabulary moved to contracts so a UI can ask which
    // columns are clickable without restating it. A second hand-written copy of a closed
    // list typechecks fine and is quietly wrong; this is the only copy.
    if (!ORDERED_RECORD_KEYS.has(sortName)) {
      if (!sortField || !ORDERED_FIELD_KINDS.has(sortField.kind)) {
        fail('records_invalid', `sort field '${sortName}' is not ordered`);
      }
    }
    const rawLimit = args.limit === undefined ? RECORDS_DEFAULT_PAGE_SIZE : args.limit;
    if (!Number.isSafeInteger(rawLimit) || (rawLimit as number) < 1 || (rawLimit as number) > RECORDS_MAX_PAGE_SIZE) {
      fail('records_invalid', `limit must be an integer in 1..${RECORDS_MAX_PAGE_SIZE}`);
    }
    const limit = rawLimit as number;
    const canonicalFilters = filterCanonical(filters);
    const filterHash = sha256(selectedGroup === undefined ? canonicalFilters
      : JSON.stringify([canonicalFilters, groupField!.key, selectedGroup]));
    const expectedCursor = {
      v: 1 as const,
      publisher: binding.owner.publisher,
      pack_slug: binding.owner.pack_slug,
      version: binding.pack_version,
      activation_generation: ns.activation_generation,
      operation_digest: binding.operation_digest,
      entity: binding.entity,
      filters_hash: filterHash,
      sort: requestedSort,
    };
    // ⛔ An EMPTY cursor is "no page", not a bad handle. `''` is this system's
    // canonical first-page value in three separate places: the engine injects
    // a paged recipe's declared default into config (`execute.ts`), the engine
    // OFFERS paging only when that default is exactly `''`
    // (`resolveFilterDescriptor`), and a fresh Search explicitly re-sets
    // `config.cursor = ''` (`outputFilterSearchConfig`). Looking `''` up as a
    // token failed every one of those — so a paged Records list broke on its
    // FIRST load and again on every new search, with "cursor is unknown or
    // expired" pointing at page state rather than at the empty default that
    // caused it. `mintCursor` never issues an empty token, so nothing legitimate
    // is being swallowed here.
    const cursor = args.cursor === undefined || args.cursor === ''
      ? undefined
      : typeof args.cursor === 'string'
        ? resolveCursor(args.cursor, expectedCursor)
        : fail('records_cursor_invalid', 'cursor must be a string');
    const driver = fixedQueryDriver(filters, schema, binding.entity);
    // Above the namespace budget, drive from ONE exact sparse-index predicate
    // and admit only when that predicate's whole candidate set fits. Applying
    // all predicates in SQL can hide a million-entry scan behind a selective
    // second predicate; EXPLAIN merely saying "uses an index" is not a work
    // bound. Fetching the driver set first makes the inspected-row ceiling
    // constructive, then the remaining predicates run over at most 100k rows.
    const scanFilters = ns.row_count > RECORDS_MAX_QUERY_ROWS
      ? driver === undefined
        ? []
        : [driver.filter]
      : filters;
    const where = sqlFilters(scanFilters, schema, binding.entity);
    const indexedBy = driver === undefined
      ? ''
      : ` INDEXED BY core_records_${driver.field.slot}_idx`;
    // Scan THIN: the page is at most `RECORDS_MAX_PAGE_SIZE` rows, so the full
    // row bodies are fetched once the page is known (below), never for all
    // 100k candidates. `filters` — not `scanFilters` — because the over-budget
    // path re-applies the remaining predicates in JS and needs their slots.
    const candidateSql = `SELECT ${scanColumns(filters, schema, binding.entity, sortField?.slot, groupField?.slot)}
      FROM ${ROW_TABLE}${indexedBy}
      WHERE publisher=? AND pack_slug=? AND kind=?${where.sql}
      LIMIT ?`;
    const candidateParams = [
      binding.owner.publisher, binding.owner.pack_slug, binding.entity,
      ...where.params, RECORDS_MAX_QUERY_ROWS + 1,
    ] as const;
    assertQueryPlanWithinBudget(candidateSql, candidateParams, ns, 'search');
    const stmt = db.prepare(candidateSql);
    stmt.safeIntegers(true);
    const sortValue = (row: RowShape): unknown => {
      if (sortName === 'id') return row.pk;
      if (sortName === '_record.created_at') return row.created_at;
      if (sortName === '_record.updated_at') return row.updated_at;
      return row[sortField!.slot as RecordsSlot];
    };
    const order = (a: RowShape, b: RowShape): number => {
      const primary = compareWire(sortValue(a), sortValue(b));
      const tied = primary === 0 ? compareWire(a.pk, b.pk) : primary;
      return descending ? -tied : tied;
    };
    const compareRowToCursor = (row: RowShape, value: CursorPayload): number => {
      const primary = compareWire(sortValue(row), decodeCursorValue(value.boundary_value));
      const tied = primary === 0 ? compareWire(row.pk, value.boundary_id) : primary;
      return descending ? -tied : tied;
    };
    // ⛔ STREAM the candidates; never hold them. This used to `.all()` the whole
    // set — up to `RECORDS_MAX_QUERY_ROWS` (100,000) rows — sort it, then slice a
    // page of at most 200 out of it. Thinning the projection cut each row's WIDTH
    // but not the COUNT, so a shape with several filterable indexed slots still
    // accumulated the lot. The owner byte quota that once bounded this is
    // settable to any safe integer, so raising it made an ordinary broad read
    // able to exhaust the process.
    //
    // Only `limit` rows can ever be returned, so only `limit` need be retained:
    // keep a bounded run of the best candidates seen so far, insert in order, and
    // drop the far end. Peak retention is O(page), not O(candidates), and the
    // page is identical because a full sort and a bounded ordered insert select
    // the same rows under the same comparator.
    const keepFromEnd = cursor?.nav === 'prev';
    const best: RowShape[] = [];
    let scannedCount = 0;
    let eligibleDropped = false;
    let excludedByCursor = false;
    for (const row of stmt.iterate(...candidateParams) as IterableIterator<RowShape>) {
      scannedCount += 1;
      if (scannedCount > RECORDS_MAX_QUERY_ROWS) {
        fail('records_query_budget', `query exceeds the ${RECORDS_MAX_QUERY_ROWS}-row work budget`);
      }
      if (scanFilters !== filters
        && !matchesPhysicalFilters(row, filters, schema, binding.entity)) continue;
      if (groupField && grouped) {
        const value = wireValue(groupField, row[groupField.slot as RecordsSlot]);
        const key = value === '' ? null : value;
        grouped.push({ [groupField.key]: key });
        if (selectedGroup !== undefined && key !== selectedGroup) continue;
      }
      if (cursor !== undefined) {
        const side = compareRowToCursor(row, cursor);
        if (cursor.nav === 'next' ? side <= 0 : side >= 0) {
          // A candidate the cursor excludes still proves a page exists on the
          // other side of it — this is what `firstIndex > 0` used to say.
          excludedByCursor = true;
          continue;
        }
      }
      // Bounded ordered insert. `limit` is capped at RECORDS_MAX_PAGE_SIZE, so
      // the linear scan of `best` is over at most 200 entries.
      let at = best.length;
      while (at > 0 && order(best[at - 1]!, row) > 0) at -= 1;
      if (best.length < limit) {
        best.splice(at, 0, row);
      } else if (keepFromEnd) {
        if (at > 0) { best.shift(); best.splice(at - 1, 0, row); eligibleDropped = true; }
        else eligibleDropped = true;
      } else if (at < limit) {
        best.pop(); best.splice(at, 0, row); eligibleDropped = true;
      } else {
        eligibleDropped = true;
      }
    }
    const finishedGroups = grouped?.finish();
    const groupCounts: RecordsGroupCounts | undefined = finishedGroups && {
      group_by: finishedGroups.group_by,
      groups: finishedGroups.groups.map(({ key, values }) => ({ key: key as RecordsGroupKey, count: values.count as number })),
      complete: finishedGroups.complete,
    };
    const groupingResult = groupCounts ? { group_counts: groupCounts } : {};
    const selected = best;
    if (selected.length === 0) return { records: [], ...groupingResult };
    // `prev` fills from the far end, so a dropped candidate lies BEFORE the page;
    // otherwise it lies after. Either way it is the boundary the other cursor
    // describes, and the cursor-excluded flag covers the opposite side.
    const hasBefore = keepFromEnd ? eligibleDropped : excludedByCursor;
    const hasAfter = keepFromEnd ? excludedByCursor : eligibleDropped;

    // Phase 2 — hydrate ONLY the page, in the order the scan settled on. Bounded
    // by `limit` (≤ `RECORDS_MAX_PAGE_SIZE`), so the widest possible query holds
    // 200 full rows rather than every candidate. A row deleted between the two
    // phases simply drops out, which is the documented weak-consistency contract
    // (§ 6.5: clients merging live pages deduplicate by id).
    const hydrated = new Map<string, RowShape>();
    for (const row of db.prepare(`SELECT * FROM ${ROW_TABLE}
      WHERE publisher=? AND pack_slug=? AND kind=?
        AND pk IN (${selected.map(() => '?').join(',')})`)
      .safeIntegers(true)
      .all(
        binding.owner.publisher, binding.owner.pack_slug, binding.entity,
        ...selected.map((row) => row.pk),
      ) as RowShape[]) {
      hydrated.set(row.pk, row);
    }
    return {
      ...groupingResult,
      records: selected.flatMap((row) => {
        const full = hydrated.get(row.pk);
        return full === undefined ? [] : [projectRow(full, schema)];
      }),
      ...(hasAfter
        ? { next_cursor: mintCursor({
            ...expectedCursor,
            nav: 'next',
            boundary_id: selected[selected.length - 1].pk,
            boundary_value: encodeCursorValue(sortValue(selected[selected.length - 1])),
          }) }
        : {}),
      ...(hasBefore
        ? { prev_cursor: mintCursor({
            ...expectedCursor,
            nav: 'prev',
            boundary_id: selected[0].pk,
            boundary_value: encodeCursorValue(sortValue(selected[0])),
          }) }
        : {}),
    };
  };

  const count = (
    binding: RecordsExecutionBinding,
    args: Record<string, unknown>,
    ns: NamespaceRow,
    schema: RecordsSchemaSnapshot,
  ): { count: number } => {
    requireState(binding);
    const filters = filterList(args.filters, binding, schema, binding.entity);
    const driver = fixedQueryDriver(filters, schema, binding.entity);
    const scanFilters = ns.row_count > RECORDS_MAX_QUERY_ROWS
      ? driver === undefined
        ? []
        : [driver.filter]
      : filters;
    const where = sqlFilters(scanFilters, schema, binding.entity);
    const indexedBy = driver === undefined
      ? ''
      : ` INDEXED BY core_records_${driver.field.slot}_idx`;
    // `count` returns a single integer and hydrated NOTHING from a row body, so
    // `SELECT *` here bought precisely nothing at up to 2 MiB per candidate. It
    // still has to MATERIALIZE rather than `SELECT COUNT(*)`: the over-budget
    // refusal is constructive — it counts the rows the scan actually inspected
    // against the 100k ceiling — and an aggregate would report a number without
    // revealing the work behind it, which § 6.5 refuses to approximate.
    const countSql = `SELECT ${scanColumns(filters, schema, binding.entity)}
      FROM ${ROW_TABLE}${indexedBy}
      WHERE publisher=? AND pack_slug=? AND kind=?${where.sql} LIMIT ?`;
    const countParams = [
      binding.owner.publisher, binding.owner.pack_slug, binding.entity,
      ...where.params, RECORDS_MAX_QUERY_ROWS + 1,
    ] as const;
    assertQueryPlanWithinBudget(countSql, countParams, ns, 'count');
    const stmt = db.prepare(countSql);
    stmt.safeIntegers(true);
    // A count returns one integer and retains NOTHING, so it streams: the budget
    // is enforced as the scan runs and refuses the moment it is exceeded, rather
    // than materializing 100,001 rows to discover the same thing. Peak retention
    // is one row.
    let scannedCount = 0;
    let matched = 0;
    for (const row of stmt.iterate(...countParams) as IterableIterator<RowShape>) {
      scannedCount += 1;
      if (scannedCount > RECORDS_MAX_QUERY_ROWS) {
        fail('records_query_budget', 'count exceeds exact query-work budget');
      }
      if (scanFilters === filters
        || matchesPhysicalFilters(row, filters, schema, binding.entity)) matched += 1;
    }
    return { count: matched };
  };

  /** D-226 — a declared rollup over the rows a filter admits.
   *
   *  Streams exactly like `count` and for the same reason: the budget must be
   *  enforced AS the scan runs, and an aggregate that materialized 100k rows to
   *  return six numbers would retain megabytes to say "135 minutes". Peak
   *  retention is one row plus the accumulators.
   *
   *  ⛔ The rollup comes from `binding.select` — DECLARED at authoring time and
   *  validated at install against this entity's field kinds — never from caller
   *  args. The caller chooses the occasion and the filters, never the shape. */
  const aggregate = (
    binding: RecordsExecutionBinding,
    args: Record<string, unknown>,
    ns: NamespaceRow,
    schema: RecordsSchemaSnapshot,
    ownerScope?: { filters: RecordsFilter[]; scopeField: string; excludeTaskTimeAttributions?: true },
  ): { aggregate: Record<string, unknown> } | RecordsGroupedAggregateResult => {
    if (ownerScope === undefined) requireState(binding);
    if (binding.select === undefined || Object.keys(binding.select).length === 0) {
      fail('records_invalid', 'aggregate binding declares no select');
    }
    const select = binding.select as NonNullable<RecordsExecutionBinding['select']>;
    const groupBy = binding.group_by;
    const entity = entityFor(schema, binding.entity);
    const byKey = new Map(entity.fields.map((field) => [field.key, field]));

    const referenced = new Set<string>();
    for (const spec of Object.values(select)) {
      if (typeof spec.field === 'string') referenced.add(spec.field);
      if (typeof spec.by === 'string') referenced.add(spec.by);
    }
    if (groupBy !== undefined) referenced.add(groupBy);
    const kinds: Record<string, RecordsFieldKind> = {};
    for (const key of referenced) {
      const field = byKey.get(key);
      // Install validated this against the schema it was stamped for. A miss
      // here means the schema moved underneath the binding, which is a refusal
      // and not something to aggregate around.
      if (field === undefined || field.kind === 'id') {
        fail('records_invalid', `aggregate field '${key}' is not on entity '${binding.entity}'`);
        continue;
      }
      kinds[key] = field.kind as RecordsFieldKind;
    }
    const problems = validateRecordsAggregateSelect(select, kinds);
    if (problems.length > 0) fail('records_invalid', `aggregate select: ${problems[0]}`);
    if (groupBy !== undefined) {
      const groupProblems = validateRecordsGroupBy(groupBy, kinds);
      if (groupProblems.length > 0) fail('records_invalid', `aggregate ${groupProblems[0]}`);
    }

    const filters = ownerScope?.filters ?? filterList(args.filters, binding, schema, binding.entity);
    const driver = fixedQueryDriver(filters, schema, binding.entity, ownerScope?.scopeField);
    if (ownerScope && !driver) fail('records_invalid', 'owner aggregate requires an indexed scope');
    const scanFilters = ns.row_count > RECORDS_MAX_QUERY_ROWS
      ? driver === undefined ? [] : [driver.filter]
      : filters;
    const where = sqlFilters(scanFilters, schema, binding.entity);
    const indexedBy = driver === undefined ? '' : ` INDEXED BY core_records_${driver.field.slot}_idx`;

    // Columns: the filter slots `count` would take, plus every slot the rollup
    // reads. ⚠ A `t` slot is projected WHOLE when its value is actually needed
    // (count_distinct / latest / earliest); `count` alone keeps the existing
    // NULL-vs-'' trick so a 1 MiB body is not read to answer "how many".
    const valueNeeded = new Set<string>();
    for (const spec of Object.values(select)) {
      if (spec.fn !== 'count' && typeof spec.field === 'string') valueNeeded.add(spec.field);
      if (typeof spec.by === 'string') valueNeeded.add(spec.by);
    }
    // The group key is always a VALUE read. ⚠ UNREACHABLE TODAY and kept
    // deliberately: only a `t` slot is projected as the NULL-vs-'' presence
    // trick, and `text` is not an admissible group key — so there is no input
    // that reaches this line's effect. It becomes load-bearing the moment
    // `RECORDS_GROUP_BY_KINDS` widens, and its absence then would put every
    // non-null row in one empty-string bucket with correct-looking totals in it.
    if (groupBy !== undefined) valueNeeded.add(groupBy);
    const slots = new Set<string>();
    for (const filter of filters) {
      const slot = byKey.get(filter.field)?.slot;
      if (slot !== undefined && SLOT_SET.has(slot)) slots.add(slot);
    }
    const wholeText = new Set<string>();
    for (const key of referenced) {
      const field = byKey.get(key)!;
      if (SLOT_SET.has(field.slot)) {
        slots.add(field.slot);
        if (field.slot.startsWith('t') && valueNeeded.has(key)) wholeText.add(field.slot);
      }
    }
    const projected = [...slots].sort().map((slot) =>
      slot.startsWith('t') && !wholeText.has(slot)
        ? `CASE WHEN ${slot} IS NULL THEN NULL ELSE '' END AS ${slot}`
        : slot);
    const columns = ['pk', 'created_at', 'updated_at', ...projected].join(',');

    // Count indexed candidates before excluding captured entries so the
    // exclusion cannot hide an over-budget scan.
    const attribution = ownerScope?.excludeTaskTimeAttributions
      ? `, EXISTS (SELECT 1 FROM ${TASK_TIME_PROJECT_TABLE} a
        WHERE a.entry_id=${ROW_TABLE}.pk AND a.entry_incarnation=${ROW_TABLE}.resource_incarnation) AS time_attributed` : '';
    const sql = `SELECT ${columns}${attribution}
      FROM ${ROW_TABLE}${indexedBy}
      WHERE publisher=? AND pack_slug=? AND kind=?${where.sql} LIMIT ?`;
    const params = [
      binding.owner.publisher, binding.owner.pack_slug, binding.entity,
      ...where.params, RECORDS_MAX_QUERY_ROWS + 1,
    ] as const;
    assertQueryPlanWithinBudget(sql, params, ns, 'aggregate');
    const stmt = db.prepare(sql);
    stmt.safeIntegers(true);

    const acc = groupBy === undefined
      ? createRecordsAggregator(select as Parameters<typeof createRecordsAggregator>[0], kinds)
      : createRecordsGroupedAggregator(
        groupBy, select as Parameters<typeof createRecordsAggregator>[0], kinds);
    let scanned = 0;
    for (const row of stmt.iterate(...params) as IterableIterator<RowShape & { time_attributed?: bigint }>) {
      scanned += 1;
      if (scanned > RECORDS_MAX_QUERY_ROWS) {
        fail('records_query_budget', 'aggregate exceeds exact query-work budget');
      }
      if (row.time_attributed) continue;
      if (scanFilters !== filters
        && !matchesPhysicalFilters(row, filters, schema, binding.entity)) continue;
      const projectedRow: Record<string, unknown> = {};
      for (const key of referenced) {
        const field = byKey.get(key)!;
        projectedRow[key] = wireValue(field, row[field.slot as RecordsSlot]);
      }
      acc.push(projectedRow);
    }
    const finished = acc.finish();
    // The op's SHAPE is a property of the declaration, never of the call — an
    // op with a `group_by` always returns groups, one without never does. That
    // is what keeps a consumer able to read it without probing.
    return groupBy === undefined
      ? { aggregate: finished as Record<string, unknown> }
      : finished as RecordsGroupedAggregateResult;
  };

  /** D-226 — N declared writes, ONE transaction, all or none.
   *
   *  ⛔⛔ THE UNIT OF WORK IS THE ONLY THING THAT CHANGES. Every op inside runs
   *  through the SAME `createRecord` / `updateRecord` / `deleteRecord` as a
   *  single-row call — same validation, same CAS, same event emission, same
   *  everything. A batch is not a second write path; it is a transaction
   *  wrapped around the existing one. Anything else and the two would drift,
   *  and a rule enforced on a single write but not inside a batch is a rule an
   *  author can step around by wrapping.
   *
   *  ⛔ THE ALLOW-LIST IS DECLARED, THE ROWS ARE NOT. The caller says what to
   *  write; the bind says what KINDS of write are admissible. So a batch
   *  declared for two creates can never be handed a delete, and the op's risk
   *  tier — computed at authoring from this same list — stays a property of the
   *  op rather than of the call.
   *
   *  ⚠ Nested `db.transaction` is a SAVEPOINT in better-sqlite3, so the inner
   *  per-row transactions roll back with the outer one. Verified, because the
   *  whole value of this depends on it: the enqueued change events are ordinary
   *  rows in that same transaction, so a rolled-back batch also un-emits.
   *
   *  ⛔ NO READS. A read inside a write transaction is the first half of a
   *  read-modify-write loop and CAS exists so that loop cannot be written. Read
   *  first, pass the revisions in, let the batch refuse on a stale one. */
  const batchWrite = (
    call: RecordsExecutionCall,
    _namespace: NamespaceRow,
    _schema: RecordsSchemaSnapshot,
  ): { batch: true; count: number; results: unknown[] } => {
    requireState(call.binding);
    const allow = call.binding.allow;
    if (!Array.isArray(allow) || allow.length === 0) {
      fail('records_invalid', 'batch binding declares no allow list');
    }
    const admitted = new Set(
      (allow as RecordsBatchAllow[]).map((pair) => `${pair.entity}:${pair.action}`));

    const ops = call.args.ops;
    if (!Array.isArray(ops) || ops.length === 0) {
      fail('records_invalid', 'batch requires a non-empty ops array');
    }
    const list = ops as unknown[];
    if (list.length > RECORDS_MAX_BATCH_OPS) {
      fail('records_invalid', `batch admits at most ${RECORDS_MAX_BATCH_OPS} ops`);
    }

    // ⛔ ADMISSION IS CHECKED FOR EVERY OP BEFORE ANY OP RUNS. Checking inside
    // the loop would roll back correctly, but it would also mean a refusal
    // arrives only after the earlier writes have been done and undone — and the
    // events for them enqueued and discarded. A refusal that never started is
    // cheaper to reason about and impossible to observe half-done.
    const planned = list.map((raw, index) => {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        fail('records_invalid', `ops[${index}] must be an object { entity, action, args }`);
      }
      const op = raw as Record<string, unknown>;
      for (const key of Object.keys(op)) {
        if (!['entity', 'action', 'args'].includes(key)) {
          fail('records_invalid', `ops[${index}] has unknown key '${key}'`);
        }
      }
      const entity = op.entity, action = op.action;
      if (typeof entity !== 'string' || typeof action !== 'string'
        || !admitted.has(`${entity}:${action}`)) {
        fail('records_invalid',
          `ops[${index}] '${String(entity)}.${String(action)}' is not in this batch's allow list`);
      }
      const args = op.args === undefined ? {} : op.args;
      if (args === null || typeof args !== 'object' || Array.isArray(args)) {
        fail('records_invalid', `ops[${index}].args must be an object`);
      }
      return {
        // Each op runs under the SAME binding with its own entity/action — so
        // the owner, the version and the schema hashes are the batch's, and
        // there is no way for one op to address another pack's rows.
        binding: {
          ...call.binding, entity: entity as string,
          action: action as RecordsExecutionBinding['action'],
        },
        args: args as Record<string, unknown>,
      };
    });

    // ⛔⛔ IT RE-ENTERS `execute`. Not a switch of its own — `upsert` is
    // implemented inline in that switch and copying it here would have been a
    // second write path one edit away from disagreeing with the first. Going
    // back through the front door means a batch cannot diverge from a single
    // write even in principle. `batch` is not a batchable action, so this
    // cannot recurse further.
    const results = db.transaction(() => planned.map(({ binding, args }, index) => {
      const context = mutationReview;
      const previousIndex = context?.operationIndex;
      if (context) context.operationIndex = index;
      try { return execute({ ...call, binding, args }); }
      finally { if (context && previousIndex !== undefined) context.operationIndex = previousIndex; }
    }))();

    return { batch: true, count: results.length, results };
  };

  /** The bulk file import: CSV text in, rows seated, an honest tally out.
   *
   *  ⛔⛔ WHY THIS IS AN ACTION AND NOT A RECIPE. Driving `statement-import`
   *  against a real 1000-row bank export found four faults a recipe cannot fix:
   *  the rows themselves blew the 10 MB step-context cap (11.9 MB), dedup by
   *  read-back is capped at `RECORDS_MAX_PAGE_SIZE` so any account past 200 rows
   *  compares against a fraction of itself, `upsert` cannot express a blind
   *  overwrite, and a `foreach` write reports SUCCESS when every item was
   *  rejected. As an action the rows never enter step state, identity is
   *  content-derived rather than read back, and the result cannot be mistaken
   *  for a clean import.
   *
   *  ⛔ NO IO HERE. The file read stays in the recipe, policy-gated and audited
   *  as `core.storage.data-file-read` already is; what crosses is TEXT. The
   *  11.9 MB was never the file (48 KB for the 1000-row sample) — it was 1000
   *  rows carried through a dozen `map` steps.
   *
   *  D-437 — the one action that answers with a promise: everybody else gets a turn after every 100 lines. What they
   *  change meanwhile meets each line as it would have before or after the import.
   */
  const importCsv = async (
    call: RecordsExecutionCall,
    namespace: NamespaceRow,
    schema: RecordsSchemaSnapshot,
  ): Promise<RecordsImportResult> => {
    const startedAt = now();
    /** ⚠ STRICT `=== true`. A truthy check would make `dry_run: 'false'` — the
     *  string a form or a `{{config.*}}` ref hands over — silently mean "do not
     *  write", so an owner who typed the word false would get nothing imported
     *  and a report saying it worked. */
    const dryRun = call.args.dry_run === true;
    if (call.args.dry_run !== undefined && typeof call.args.dry_run !== 'boolean') {
      fail('records_invalid', 'dry_run must be a boolean');
    }
    /** ⛔⛔ A SURVIVING `csv_ref` MEANS THE DEREFERENCE NEVER RAN — fail closed,
     *  loudly, rather than falling through to "import requires csv text".
     *
     *  The rewrite lives in the server wiring (`records/import-csv-ref.ts`, on the
     *  `recordsOperationExecutor` closure), so the store only ever sees `csv`. A
     *  host that wired the store WITHOUT that closure — a test harness, a future
     *  second caller — would otherwise get the generic text refusal, which points
     *  at the recipe author's args instead of at the missing composition. That is
     *  the failure mode where a correct-looking absence reads as a bad call.
     *
     *  ⚠ Checked BEFORE the `csv` type check on purpose: with both present the
     *  wiring already refused, so reaching here with both can only mean the same
     *  missing-composition fault, and naming `csv_ref` is the useful half. */
    if (call.args.csv_ref !== undefined && call.args.csv_ref !== null) {
      fail('records_invalid',
        'import received csv_ref at the store — the ref was never dereferenced '
        + '(this host did not compose resolveRecordsImportCsvRef onto its records executor)');
    }
    const csv = call.args.csv;
    if (typeof csv !== 'string') fail('records_invalid', 'import requires csv text');
    const writable = entityFor(schema, call.binding.entity).fields
      .filter((field) => field.kind !== 'id')
      .map((field) => ({ key: field.key, required: field.required }));
    /** ⛔⛔ WHO OWNS IDENTITY IS THE PACK'S CHOICE, DECLARED PER ENTITY. With a
     *  `natural_key` the store derives each row id from the key's own fields, so a row
     *  typed by hand and the same row arriving in a file land on ONE id — which is the
     *  only way `import` can SUPPLEMENT manual entry rather than duplicate it. Without
     *  one the caller's `dedup_on` decides, and the occurrence counter keeps two
     *  genuinely identical lines distinct.
     *
     *  ⚠ These are mutually exclusive by construction: a natural-key entity refuses a
     *  caller-supplied id outright, so `import` must not offer one. */
    const naturalKey = declaredNaturalKey(namespace, call.binding.entity);
    // D-302 — the owner TYPES the date format, so a format that cannot be read is
    // refused in their words first, not inside the spec problem list below.
    const dateFormatProblem = dateFormatRefusal(
      call.args.spec !== null && typeof call.args.spec === 'object'
        ? (call.args.spec as { date_format?: unknown }).date_format : undefined);
    if (dateFormatProblem !== null) fail('records_invalid', dateFormatProblem);
    const problems = validateCsvImportSpec(call.args.spec, writable, naturalKey);
    if (problems.length > 0) {
      fail('records_invalid', `import spec is not admissible: ${problems.join('; ')}`);
    }
    const spec = call.args.spec as unknown as CsvImportSpec;

    // ⛔ THE DEFAULT `ragged` MODE, NOT `'skip'`. A skipped row VANISHES —
    // `rows_read` would then describe what the parser kept rather than what the
    // file holds, and an owner reconciling against their statement would be
    // short lines nothing ever mentioned. Padding lands the row with the missing
    // cells empty, which is visible and fixable.
    const parse = getTransform('csv_parse')!;
    const rows = parse(
      { input: csv, ...(spec.delimiter === undefined ? {} : { delimiter: spec.delimiter }) },
      {} as never,
    ) as Record<string, string>[];
    const plan = planCsvImport(rows, spec);
    /** D-301 — ⛔ A DATE FORMAT THE FILE CONTRADICTS IS REFUSED, NOT HALF-APPLIED. A date
     *  that reads only in another format means the file is not written the way the owner
     *  said, so the dates that DID convert may be wrong — `04/12` is April or December
     *  depending on which is true — and nothing afterwards could tell which lines those
     *  were. Refused before any write, in a check exactly as in an import. */
    if (plan.date_mismatch !== undefined) fail('records_invalid', dateMismatchMessage(plan.date_mismatch));

    /** D-292 — WHAT THE FILE ACTUALLY HAS, measured by the same parser.
     *
     *  ⛔⛔ BEFORE THIS A MISSPELT COLUMN WAS SILENT: the planner reads a column
     *  the file lacks as an empty cell, so `Date ` against a header `Date`
     *  imported every row with no date and reported `failed: 0`. The spec is
     *  now compared with the file and the difference is REPORTED — not halted
     *  on (see `RecordsImportResult.columns_missing`).
     *
     *  🔑 Presence is read off a parsed ROW, not the raw header: `csv_parse`
     *  pads every row to the header and DROPS the names it refuses
     *  (`__proto__` / `constructor` / `prototype`), so a row's own keys are
     *  exactly the columns a mapping can read — a dropped name is missing in
     *  the only sense that matters. The raw header answers only when the file
     *  has no data rows, where nothing is imported either way.
     *
     *  ⚠ The echoed header comes from a PREFIX of the text: a header row is
     *  one record at the top, and re-parsing a 32 MiB file whole to display a
     *  dozen names would double the parse for nothing. A header longer than
     *  the prefix is cut, which only shortens what is displayed. */
    const headerNames = csvColumns({
      // `fail` above guarantees a string; the check restates it for the compiler.
      text: typeof csv === 'string' ? csv.slice(0, IMPORT_HEADER_PREFIX_CHARS) : '',
      ...(spec.delimiter === undefined ? {} : { delimiter: spec.delimiter }),
    });
    const firstRow = rows[0];
    const hasColumn = firstRow === undefined
      ? (column: string): boolean => headerNames.includes(column)
      : (column: string): boolean => Object.prototype.hasOwnProperty.call(firstRow, column);
    const columnsMissing = [...new Set(spec.columns.map((entry) => entry.column))]
      .filter((column) => !hasColumn(column));

    // ⛔⛔ THE INNER WRITE RE-ENTERS `execute`, exactly as a batch's does — not a
    // second write path one edit away from disagreeing with the first. The
    // binding differs from the installed op ONLY in `action`; `requireState`
    // admits that one divergence and compares everything else whole.
    const writeBinding = {
      ...call.binding, action: 'create' as RecordsExecutionBinding['action'],
    };
    /** Absent means `'fail'` — what this action did before the mode existed, so
     *  no already-installed pack changes behaviour by upgrading. An unadmitted
     *  value never reaches here: `validateCsvImportSpec` refused the spec above. */
    const mode: RecordsImportConflictMode = spec.on_conflict ?? 'fail';
    /** The fields a MAPPED COLUMN feeds, which is what `overwrite` is allowed to
     *  rewrite. Computed once from the spec rather than per row: it is the same
     *  set for every line, and deriving it from a row's own keys would silently
     *  include the defaults merged into it. */
    const fileFields = new Set(spec.columns.map((column) => column.field));
    // ⛔⛔ AND NEVER THE NATURAL KEY. The store holds key fields IMMUTABLE and
    // refuses an update that names one — even when the new value is identical,
    // which here it always is: the key is why the row collided in the first
    // place. A roster whose `key` column is mapped (every roster) would
    // otherwise fail every single overwrite with "natural_key field is
    // immutable", and the mode would be dead on arrival for exactly the entities
    // that need it most.
    for (const key of naturalKey ?? []) fileFields.delete(key);
    const fileSet = (values: Readonly<Record<string, unknown>>): Record<string, unknown> =>
      Object.fromEntries(Object.entries(values).filter(([key]) => fileFields.has(key)));
    /** ⛔⛔ THE CONFLICT MODE IS APPLIED HERE, INSIDE THE ROW WRITE — not in the
     *  per-row catch below. The fast path writes a whole slice in one
     *  transaction and a single throw rolls the slice back; if 'skip' were
     *  handled only in the catch, an owner with one differing row would pay a
     *  full row-by-row replay of every slice containing one. Handling it where
     *  the row is written means a skipped row never throws at all. */
    const updateBinding = {
      ...call.binding, action: 'update' as RecordsExecutionBinding['action'],
    };
    const journal = !dryRun && !mutationReview?.preview && call.principal === 'user_self'
      ? importUndo?.begin({ binding: call.binding, activation_generation: namespace.activation_generation }, call.import_run_id, startedAt)
      : undefined;
    const capturedFields = journal ? entityFor(schema, call.binding.entity).fields.filter(field => fileFields.has(field.key)) : [];
    const noteUndo = (id: string, prior?: RowShape): void => {
      if (!journal) return;
      const after = rowStmt(call.binding.owner, call.binding.entity, id)!;
      const physical = prior ? physicalFromRow(prior) : null;
      const before = physical ? Object.fromEntries(capturedFields.map(field =>
        [field.key, wireValue(field, physical[field.slot as RecordsSlot])])) : null;
      journal.note(id, before, prior ? undoStamp(prior) : null, undoStamp(after));
    };
    const writeRow = (row: { id?: string; values: Readonly<Record<string, unknown>> }): RowOutcome => {
      try {
        const result = execute({
          ...call, cause: 'import', binding: writeBinding,
          // ⛔ The id is OMITTED on a natural-key entity, not computed and discarded: the
          // store's own derivation is then the single source of identity, shared with
          // every manual `create` on the same entity.
          args: { ...(row.id === undefined ? {} : { id: row.id }), values: row.values },
        }) as { record: RecordsFriendlyRecord; replayed: boolean };
        if (!result.replayed) noteUndo(result.record.id);
        return result.replayed ? 'replayed' : 'written';
      } catch (error) {
        // Only an identity collision is this question. Every other refusal —
        // quota, coherence, a field that will not validate — is a failure in
        // every mode, and swallowing it here would report a clean import over
        // rows that never landed.
        if (mode === 'fail'
          || !(error instanceof RecordsContractError)
          || error.code !== 'records_conflict') throw error;
        if (mode === 'skip') return 'skipped';

        // ⛔ `upsert` CANNOT SERVE HERE: the store refuses it outright on a
        // natural_key entity (its update half rewrites the immutable key
        // components), and natural-key entities are precisely the ones whose ids
        // the caller cannot supply. So overwrite is create-then-update, using the
        // id and revision the conflict itself reported — the row we collided
        // with, not one looked up again afterwards, which could be a different
        // row by then.
        const detail = error.details as
          { id?: unknown; revision?: unknown; version?: unknown } | undefined;
        const id = typeof detail?.id === 'string' ? detail.id : row.id;
        if (id === undefined) throw error;
        const prior = journal ? rowStmt(call.binding.owner, call.binding.entity, id) : undefined;
        try {
          execute({
            ...call, cause: 'import', binding: updateBinding,
            args: {
              id,
              // ⛔⛔ ONLY THE FIELDS THE FILE CARRIES — `defaults` are deliberately
              // NOT written here, and a planned row holds both merged together.
              //
              // `defaults` exist for ONE reason, stated at their declaration: a
              // records `create` refuses a missing declared field, so a column
              // nobody mapped needs a value or every row is rejected. They are a
              // create-time necessity, NOT a claim about the row. Writing them on
              // an overwrite would silently reset fields the file never mentioned
              // — a roster's `enrolled_at: <now>` default would turn "when this
              // person joined" into "when I last re-imported the list", on every
              // run, and nothing in the result would say so.
              //
              // So overwrite means what it says: the FILE wins, over exactly what
              // the file talks about.
              set: fileSet(row.values),
              ...(typeof detail?.version === 'number' ? { expected_version: detail.version } : {}),
              ...(typeof detail?.revision === 'number' ? { expected_revision: detail.revision } : {}),
            },
          });
          noteUndo(id, prior);
          return 'updated';
        } catch (inner) {
          // ⛔ THE COLLISION THE FILE CANNOT RESOLVE. The row differs, but only in
          // fields this file does not carry, so there is nothing for an overwrite
          // to write. That is not a failure and it is not `replayed` (the row is
          // NOT byte-identical) — the store's value survived the import, which is
          // exactly what `skipped` means.
          if (inner instanceof RecordsContractError && inner.code === 'records_noop') return 'skipped';
          throw inner;
        }
      }
    };
    // The usual slice holds the journal and the writes together. Its
    // row-by-row fallback needs the same boundary for each successful row.
    const replayRow = journal ? db.transaction(writeRow) : writeRow;

    /** A refusal that is a fact about the NAMESPACE rather than about one row.
     *  Retrying the remaining rows can only reproduce it, and 195,000 identical
     *  failures bury the one thing that actually happened. */
    const HALTING = new Set<RecordsErrorCode>([
      'records_quota_exceeded', 'records_not_ready', 'records_incoherent',
      'records_stale_operation', 'records_unauthorized',
    ]);
    const classify = (error: unknown): { code: RecordsErrorCode; reason: string } =>
      error instanceof RecordsContractError
        ? { code: error.code, reason: error.message }
        : { code: 'records_invalid', reason: error instanceof Error ? error.message : String(error) };

    let written = 0;
    let replayed = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    // D-427 §3.5 — a file with none of the columns the spec names is another file: D-292 lands what it can, and each of its
    // rows would land empty.
    let halted: string | undefined = rows.length > 0 && spec.columns.every((entry) => !hasColumn(entry.column))
      ? 'The file has none of the columns these settings name, so none of its lines were imported.' : undefined;
    const failures: RecordsImportFailure[] = [];
    /** D-292 — each of the first rows' OWN outcome in a dry run, noted where
     *  the outcome is decided, so the preview reports what the rehearsal did to
     *  that line rather than a guess. Only rows `< previewLimit` are kept; a
     *  real import keeps none. */
    const previewLimit = dryRun ? Math.min(RECORDS_IMPORT_PREVIEW_LIMIT, plan.rows.length) : 0;
    const previewOutcomes = new Map<number, {
      outcome: RecordsImportRowOutcome; code?: RecordsErrorCode; reason?: string;
    }>();
    const notePreview = (
      index: number, outcome: RecordsImportRowOutcome, code?: RecordsErrorCode, reason?: string,
    ): void => {
      if (index >= previewLimit) return;
      previewOutcomes.set(index, {
        outcome, ...(code === undefined ? {} : { code }), ...(reason === undefined ? {} : { reason }),
      });
    };
    const record = (index: number, id: string, error: unknown): void => {
      const { code, reason } = classify(error);
      failed += 1;
      if (failures.length < RECORDS_IMPORT_SAMPLE_LIMIT) {
        failures.push({ line: index + 2, id, code, reason });
      }
      notePreview(index, 'failed', code, reason);
      if (HALTING.has(code)) halted = `${code}: ${reason}`;
      // From here on no line could keep for Undo what it replaces.
      else if (error instanceof RpcError && error.code === 'server_locked') {
        halted = 'Recued was locked before the whole file was in. Unlock it, then import the file again.';
      }
    };

    const writeSlice = (start: number): void => {
      const slice = plan.rows.slice(start, start + RECORDS_MAX_BATCH_OPS);
      try {
        // Fast path: one transaction per slice. Bounds the write lock and the
        // WAL, and a crash costs at most this slice — which stable ids make a
        // re-run able to finish.
        const outcomes = db.transaction(() => slice.map(writeRow))();
        // ⚠ Noted only AFTER the slice committed: a slice that throws is rolled
        // back and replayed row by row below, and the replay is what decides.
        outcomes.forEach((outcome, offset) => { notePreview(start + offset, outcome); });
        written += outcomes.filter((o) => o === 'written').length;
        replayed += outcomes.filter((o) => o === 'replayed').length;
        updated += outcomes.filter((o) => o === 'updated').length;
        skipped += outcomes.filter((o) => o === 'skipped').length;
      } catch {
        // ⛔⛔ ONE BAD ROW MUST NOT COST ITS 99 NEIGHBOURS. A slice is atomic, so
        // the throw above rolled back rows that were perfectly fine — an
        // import's rows are independent facts from a file, with no cross-row
        // invariant a batch's all-or-none is protecting. So the slice is
        // replayed row by row, each its own transaction, and every outcome is
        // attributed to the row that earned it.
        //
        // ⚠ Replaying rows that "succeeded" in the rolled-back attempt is safe
        // precisely because nothing was committed; and re-running the whole
        // import later is safe because the ids are content-derived.
        for (const [offset, row] of slice.entries()) {
          if (halted !== undefined) break;
          try {
            const outcome = replayRow(row);
            notePreview(start + offset, outcome);
            if (outcome === 'replayed') replayed += 1;
            else if (outcome === 'updated') updated += 1;
            else if (outcome === 'skipped') skipped += 1;
            else written += 1;
          } catch (error) {
            record(start + offset, row.id ?? '', error);
          }
        }
      }
    };

    /** ⛔⛔ A DRY RUN GOES THROUGH THE REAL WRITE PATH AND IS THEN ROLLED BACK.
     *  Not a simulation, and deliberately not one: the numbers only mean
     *  anything if they came from the same validation, the same conflict
     *  detection and the same quota accounting a real import runs. A predicted
     *  answer would be a second implementation of the write, free to disagree
     *  with the first exactly where it matters.
     *
     *  🔑 SAME DEVICE `runMigrationPreflight` USES a few hundred lines below —
     *  do the work inside a transaction, throw a private sentinel, swallow it.
     *  The sentinel is a Symbol so no caller error can be mistaken for it.
     *
     *  ⚠ The counters are ordinary JS and do NOT roll back with the rows, which
     *  is the whole point: the database forgets, the report does not. So are the
     *  rows and bytes that the lines before took of the pack's room. */
    const taken = { rows: 0, bytes: 0 };
    const rehearse = (write: () => void): void => {
      const rollback = Symbol('records-import-dry-run');
      try {
        db.transaction(() => {
          const before = requireValue(namespaceRow(call.binding.owner), 'records_not_found', 'Records namespace was not found');
          updateAccounting(call.binding.owner, taken.rows, taken.bytes, 0, startedAt);
          write();
          const after = namespaceRow(call.binding.owner)!;
          taken.rows = after.row_count - before.row_count;
          taken.bytes = after.payload_bytes - before.payload_bytes;
          throw rollback;
        })();
      } catch (error) {
        if (error !== rollback) throw error;
      }
    };
    /** A check takes back what it wrote after every 100 lines too, unless a line can turn on one before it: the same natural
     *  key, a reference to its own kind, the owner's limit for all packs. Then the whole file is checked in one go. */
    const inOneGo = dryRun && (naturalKey !== undefined
      || entityFor(schema, call.binding.entity).fields.some((field) => field.kind === 'ref' && (field.references ?? call.binding.entity) === call.binding.entity)
      || globalLimit('row_limit') !== RECORDS_QUOTA_NO_LIMIT || globalLimit('byte_limit') !== RECORDS_QUOTA_NO_LIMIT);
    const step = inOneGo ? plan.rows.length : RECORDS_MAX_BATCH_OPS;
    try {
      for (let from = 0; from < plan.rows.length && halted === undefined; from += step) {
        if (call.signal?.aborted) { halted = 'The run was stopped.'; break; }
        const write = (): void => {
          for (let start = from; start < Math.min(from + step, plan.rows.length) && halted === undefined; start += RECORDS_MAX_BATCH_OPS) writeSlice(start);
        };
        if (dryRun) rehearse(write); else write();
        await new Promise<void>((resolve) => { setImmediate(resolve); });
      }
    } finally { journal?.end(); }
    // One notice for the whole file: a page draws its pack again, whichever record it names.
    if (!dryRun && written + updated > 0) {
      announceChange({ owner: call.binding.owner, entity: call.binding.entity, id: '', op: written > 0 ? 'insert' : 'update' });
    }

    /** D-292 — the first rows as the rehearsal handled them. FILE-MAPPED fields
     *  only, in spec order: `defaults` are the same constant on every line and
     *  would bury the one thing a preview is for — seeing where each column
     *  landed. A row the import never reached (it halted first) says so. */
    const mappedFields = [...new Set(spec.columns.map((entry) => entry.field))];
    const previewRows = (): RecordsImportPreviewRow[] =>
      plan.rows.slice(0, previewLimit).map((row, index) => {
        const noted = previewOutcomes.get(index) ?? { outcome: 'not_attempted' as const };
        return {
          line: index + 2,
          outcome: noted.outcome,
          values: Object.fromEntries(mappedFields.map((field) => {
            const value = row.values[field];
            return [field, typeof value === 'string' ? echoText(value) : value ?? null];
          })),
          ...(noted.code === undefined ? {} : { code: noted.code }),
          ...(noted.reason === undefined ? {} : { reason: noted.reason }),
        };
      });

    const result: RecordsImportResult = {
      rows_read: plan.rows_read,
      written,
      replayed,
      updated,
      skipped,
      failed,
      // ⚠ EVERY OUTCOME SUBTRACTED, or `not_attempted` absorbs the new ones and
      // the stated invariant becomes an identity that cannot fail — a row that
      // was overwritten would also be reported as never attempted.
      not_attempted: plan.rows_read - written - replayed - updated - skipped - failed,
      unparsed: plan.unparsed.length,
      failures_sample: failures,
      // ⚠ Sliced, not re-built field by field: an enumerating copier here would
      // silently drop any field later added to `CsvImportUnparsed`, and the
      // types are already the same three fields.
      unparsed_sample: plan.unparsed.slice(0, RECORDS_IMPORT_SAMPLE_LIMIT),
      ...(halted === undefined ? {} : { halted_reason: halted }),
      ...(dryRun ? { dry_run: true as const } : {}),
      header: headerNames.slice(0, RECORDS_IMPORT_HEADER_LIMIT).map(echoText),
      columns_missing: columnsMissing,
      ...(dryRun ? { preview_sample: previewRows() } : {}),
    };

    /** ⛔⛔ THE DURABLE RECORD OF WHAT THIS IMPORT ACTUALLY DID, emitted HERE and
     *  nowhere else. The gateway already audits the dispatch, once — but an
     *  import returns a result instead of throwing on a partial write, so that
     *  row reads `success` for a file where nothing landed. This carries the
     *  exact outcome; the two rows answer different questions and both are true.
     *
     *  ⛔ BURIED IN THE ACTION ON PURPOSE. Putting it at a call site would make
     *  the honest record optional — every future caller would have to remember,
     *  and the one who forgets produces a silent bulk write over the owner's
     *  data. There is exactly one way to run an import and exactly one place it
     *  is recorded.
     *
     *  ⚠ AFTER the result is built, so the row and the return value cannot
     *  disagree; and swallowed, because an audit sink must never be able to fail
     *  an import that already wrote rows — the same fire-and-forget contract
     *  `onGatewayCall` and `collection_backfill` both keep. */
    /** ⛔ A DRY RUN EMITS NOTHING. The row's whole justification is that it is
     *  provenance for data that arrived and cannot be re-synced — and a dry run
     *  is data that did NOT arrive. Recording one would put a reserve-class row
     *  (never evicted) against every rehearsal, and would leave a trail in which
     *  "imported" and "considered importing" look alike, which is the exact
     *  confusion the row exists to prevent. */
    if (options.onImport && !dryRun) {
      try {
        options.onImport({
          owner: call.binding.owner,
          entity: call.binding.entity,
          principal: call.principal,
          duration_ms: now() - startedAt,
          result,
          conflict_mode: mode,
        });
      } catch {
        /* audit-sink failures never break an import */
      }
    }

    return result;
  };

  const getOne = (binding: RecordsExecutionBinding, args: Record<string, unknown>, schema: RecordsSchemaSnapshot) => {
    requireState(binding);
    const id = assertId(args.id);
    const row = rowStmt(binding.owner, binding.entity, id);
    if (!row) return { record: null };
    const retainerMonth = isBillableHours(binding.owner) && binding.entity === 'engagement'
      ? retainerLedger.firstMonth(row.resource_incarnation) : undefined;
    return { record: projectRow(row, schema), ...(retainerMonth ? { retainer_from: retainerMonth + '-01' } : {}) };
  };

  const getMany = (binding: RecordsExecutionBinding, args: Record<string, unknown>, schema: RecordsSchemaSnapshot) => {
    requireState(binding);
    if (!Array.isArray(args.ids) || args.ids.length < 1 || args.ids.length > RECORDS_MAX_GET_MANY_IDS) {
      fail('records_invalid', `ids must contain 1..${RECORDS_MAX_GET_MANY_IDS} values`);
    }
    const ids = (args.ids as unknown[]).map(assertId);
    if (new Set(ids).size !== ids.length) fail('records_invalid', 'get_many refuses duplicate ids');
    const records: RecordsFriendlyRecord[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const row = rowStmt(binding.owner, binding.entity, id);
      if (row) records.push(projectRow(row, schema));
      else missing.push(id);
    }
    return { records, missing };
  };

  const installNamespace = (input: RecordsInstallInput): RecordsNamespaceSummary => {
    assertPackRef(input.owner);
    assertSafePositive(input.version, 'pack version');
    if (!input.storage_schema_hash || !input.declaration_hash || !input.artifact_digest) {
      fail('records_invalid', 'Records install requires immutable schema/declaration/artifact digests');
    }
    if (input.schema.decimal_scale !== RECORDS_DECIMAL_SCALE || Object.keys(input.schema.entities).length === 0) {
      fail('records_invalid', 'Records install requires a non-empty fixed-scale schema snapshot');
    }
    for (const binding of Object.values(input.bindings)) {
      if (!isRecordsExecutionBinding(binding)
        || binding.owner.publisher !== input.owner.publisher
        || binding.owner.pack_slug !== input.owner.pack_slug
        || binding.pack_version !== input.version
        || binding.storage_schema_hash !== input.storage_schema_hash
        || binding.declaration_hash !== input.declaration_hash) {
        fail('records_invalid', 'Records install contains an unstamped/foreign operation binding');
      }
    }
    const subscribersJson = canonicalJson(input.subscribers ?? []);
    const subscriberDigest = input.subscriber_digest ?? sha256(subscribersJson);
    if (subscriberDigest !== sha256(subscribersJson)) {
      fail('records_invalid', 'Records subscriber digest does not match its immutable binding snapshot');
    }
    const migrationPlansJson = canonicalJson(input.migration_plans ?? []);
    return db.transaction(() => {
      const prior = namespaceRow(input.owner);
      const stamp = now();
      if (input.expected_state_generation !== undefined
        && prior?.state_generation !== input.expected_state_generation) {
        fail('records_conflict', 'Records install preview fence changed');
      }
      if (prior?.state === 'incoherent' || prior?.state === 'migrating') {
        fail(prior.state === 'incoherent' ? 'records_incoherent' : 'records_not_ready', `cannot install over ${prior.state}`);
      }
      // Uninstall RETAINS by default, so the orphaned namespace still carries the
      // newer version's rows and this fires on the ordinary
      // install-v3 → uninstall → install-v2 path. The refusal is correct — the
      // rows describe a schema epoch v2 does not know — but naming only the
      // reverse migration read as a dead end, because that exit belongs to the
      // PACK AUTHOR. The owner's own exit is export-then-purge, and the
      // reinstall-newer exit is one click. State both, and carry the two
      // versions structurally so a surface can render them without parsing prose.
      if (prior && input.version < (prior.version ?? 0)) {
        const retained = prior.version ?? 0;
        fail(
          'records_conflict',
          `this pack's retained Records data is at v${retained}, newer than the v${input.version} being installed. `
          + `Install v${retained} or later to adopt it, or export and purge this pack's Records data `
          + `(Data → Pack records) to install v${input.version} on empty storage. `
          + 'Downgrading in place instead needs a reverse migration pinned by the retained artifact.',
          { retained_version: retained, requested_version: input.version },
        );
      }
      if (prior && prior.row_count > 0 && prior.storage_schema_hash !== input.storage_schema_hash) {
        fail('records_conflict', 'populated Records schema changed without a classified migration route');
      }
      // A populated version transition always belongs to the durable migration
      // kernel, including a schema-unchanged sweep. Keeping a convenience
      // sweep here would let an internal caller bypass receipts, quiescence,
      // crash-resume, and the pack-wide finalizer.
      if (prior && prior.row_count > 0 && prior.version !== input.version) {
        fail('records_conflict', 'populated Records version changes require the durable migration coordinator');
      }
      // ⛔ A SAME-VERSION activation replacement never reaches the migration
      // coordinator — the guard above only fires when the version moves, and the
      // upgrade authority's rekey check only runs on a version change. So
      // reinstalling v1 over v1 with a NEW natural_key skipped every other gate:
      // verified, the legacy row survived at its caller-chosen id and the next
      // create of that same tuple seated a second row beside it.
      //
      // This is the last gate before bindings are swapped, and unlike the
      // authority's it takes nothing from a caller — the prior key comes from the
      // namespace's own installed operations. Populated kinds only: rekeying an
      // empty kind is free, and no route can rewrite a `pk` anyway (§ 10.4).
      if (prior !== undefined) {
        const priorKeys = entityNaturalKeys(input.owner);
        const nextKeys: Record<string, string[]> = {};
        for (const candidate of Object.values(input.bindings)) {
          if (candidate.action !== 'create' || candidate.natural_key === undefined) continue;
          nextKeys[candidate.entity] = [...candidate.natural_key].sort();
        }
        const populated = new Set((db.prepare(`SELECT DISTINCT kind FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=?`)
          .all(input.owner.publisher, input.owner.pack_slug) as Array<{ kind: string }>)
          .map((row) => row.kind));
        const rekeyed = [...new Set([...Object.keys(priorKeys), ...Object.keys(nextKeys)])]
          .filter((entity) => populated.has(entity)
            && JSON.stringify(priorKeys[entity] ?? null) !== JSON.stringify(nextKeys[entity] ?? null))
          .sort();
        if (rekeyed.length > 0) {
          fail('records_conflict',
            `natural_key changed on populated ${rekeyed.join(', ')}. Records has no mapping that `
            + 'rewrites a primary key, so the existing rows cannot be relocated: keep the key as it '
            + 'was, or export and purge those kinds first.',
            { rekeyed_entities: rekeyed });
        }
      }
      // Every cursor names a boundary in the OLD activation. Dropping them is
      // stronger than comparing and is the whole reason the handle binds
      // `activation_generation`.
      if (prior !== undefined) dropCursors(input.owner);
      let retainedOutboxCount = prior?.outbox_count ?? 0;
      if (prior !== undefined) {
        const retired = db.prepare(`UPDATE ${OUTBOX_TABLE}
          SET status='dead_letter',error='retired by Records activation replacement'
          WHERE publisher=? AND pack_slug=? AND status='pending'`)
          .run(input.owner.publisher, input.owner.pack_slug).changes;
        db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE} SET status='dead_letter',
          error='retired by Records activation replacement'
          WHERE status='pending' AND event_id IN (
            SELECT event_id FROM ${OUTBOX_TABLE}
            WHERE publisher=? AND pack_slug=? AND status='dead_letter'
          )`).run(input.owner.publisher, input.owner.pack_slug);
        if (retired !== retainedOutboxCount) {
          fail('records_incoherent', 'activation retirement disagrees with Records outbox accounting');
        }
        retainedOutboxCount -= retired;
      }
      const activation = (prior?.activation_generation ?? 0) + 1;
      const generation = (prior?.state_generation ?? 0) + 1;
      db.prepare(`INSERT INTO ${NAMESPACE_TABLE}
        (publisher,pack_slug,state,version,from_version,target_version,storage_schema_hash,declaration_hash,
         target_storage_schema_hash,migration_id,schema_json,operations_json,migration_plans_json,artifact_digest,
         review_artifact_digest,
         activation_generation,state_generation,data_generation,row_count,payload_bytes,row_limit,byte_limit,
         outbox_count,outbox_limit,subscriber_digest,subscribers_json,last_known_state,detected_at,reason,evidence_ref,updated_at,
         kinds_since_json)
        VALUES (?,?, 'ready',?,NULL,NULL,?,?,NULL,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,NULL,?,?)
        ON CONFLICT(publisher,pack_slug) DO UPDATE SET
          state='ready',version=excluded.version,from_version=NULL,target_version=NULL,
          storage_schema_hash=excluded.storage_schema_hash,declaration_hash=excluded.declaration_hash,
          target_storage_schema_hash=NULL,migration_id=NULL,schema_json=excluded.schema_json,
          operations_json=excluded.operations_json,migration_plans_json=excluded.migration_plans_json,
          artifact_digest=excluded.artifact_digest,review_artifact_digest=excluded.review_artifact_digest,
          activation_generation=excluded.activation_generation,state_generation=excluded.state_generation,
          outbox_count=excluded.outbox_count,
          subscriber_digest=excluded.subscriber_digest,subscribers_json=excluded.subscribers_json,
          last_known_state=NULL,detected_at=NULL,reason=NULL,
          evidence_ref=NULL,updated_at=excluded.updated_at,kinds_since_json=excluded.kinds_since_json`)
        .run(
          input.owner.publisher, input.owner.pack_slug, input.version,
          input.storage_schema_hash, input.declaration_hash,
          JSON.stringify(input.schema), JSON.stringify(input.bindings), migrationPlansJson, input.artifact_digest,
          input.review_artifact_digest ?? null,
          activation, generation, prior?.data_generation ?? 0,
          prior?.row_count ?? 0, prior?.payload_bytes ?? 0,
          prior?.row_limit ?? RECORDS_DEFAULT_ROW_QUOTA,
          prior?.byte_limit ?? RECORDS_DEFAULT_BYTE_QUOTA,
          retainedOutboxCount,
          prior?.outbox_limit ?? RECORDS_DEFAULT_OUTBOX_QUOTA,
          subscriberDigest, subscribersJson, stamp,
          JSON.stringify(prior === undefined ? {} : kindsSinceAfter(JSON.parse(prior.kinds_since_json) as RecordsKindsSince, [
            { version: prior.version ?? input.version, schema: installedSchema(prior) }, { version: input.version, schema: input.schema }])),
        );
      return summary(namespaceRow(input.owner)!);
    })();
  };

  const migrationRow = (owner: RecordsPackRef): MigrationRow | undefined =>
    db.prepare(`SELECT * FROM ${MIGRATION_TABLE} WHERE publisher=? AND pack_slug=?`)
      .get(owner.publisher, owner.pack_slug) as MigrationRow | undefined;

  const migrationView = (row: MigrationRow): RecordsMigrationView => ({
    owner: { publisher: row.publisher, pack_slug: row.pack_slug },
    migration_id: row.migration_id,
    plan_digest: row.plan_digest,
    from_version: row.from_version,
    target_version: row.target_version,
    lock_generation: row.lock_generation,
    status: row.status,
    target_schema: JSON.parse(row.target_schema_json) as RecordsSchemaSnapshot,
    reserved_byte_delta: row.reserved_byte_delta,
    started_at: row.started_at,
    updated_at: row.updated_at,
    ...(row.error ? { error: row.error } : {}),
  });

  const requiredMigrationSteps = (migration: MigrationRow): RecordsMigrationRequiredStep[] =>
    JSON.parse(migration.required_steps_json) as RecordsMigrationRequiredStep[];

  const requireMigration = (
    owner: RecordsPackRef,
    migrationId: string,
    lockGeneration: number,
  ): { namespace: NamespaceRow; migration: MigrationRow } => {
    const namespace = requireValue(namespaceRow(owner), 'records_incoherent', 'Records migration namespace is missing');
    const migration = requireValue(migrationRow(owner), 'records_incoherent', 'Records migration state is missing');
    if (namespace.state !== 'migrating'
      || namespace.migration_id !== migrationId
      || migration.migration_id !== migrationId
      || namespace.state_generation !== lockGeneration
      || migration.lock_generation !== lockGeneration) {
      fail('records_conflict', 'stale Records migration lock generation');
    }
    if (migration.status === 'complete') fail('records_conflict', 'Records migration is already complete');
    return { namespace, migration };
  };

  const stepRow = (
    owner: RecordsPackRef,
    migrationId: string,
    identity: Pick<RecordsMigrationRequiredStep, 'recipe_digest' | 'step_id'>,
  ): MigrationStepRow | undefined =>
    db.prepare(`SELECT cursor,rows_changed,complete,args_hash,op FROM ${MIGRATION_STEP_TABLE}
      WHERE publisher=? AND pack_slug=? AND migration_id=? AND recipe_digest=? AND step_id=?`)
      .get(owner.publisher, owner.pack_slug, migrationId, identity.recipe_digest, identity.step_id) as MigrationStepRow | undefined;

  const sameStep = (left: RecordsMigrationRequiredStep, right: RecordsMigrationRequiredStep): boolean =>
    left.recipe_digest === right.recipe_digest
    && left.step_id === right.step_id
    && left.args_hash === right.args_hash
    && left.op === right.op;

  const admitMigrationStep = (
    owner: RecordsPackRef,
    migration: MigrationRow,
    identity: RecordsMigrationRequiredStep,
    args: unknown,
  ): MigrationStepRow => {
    if (!identity.recipe_digest || !identity.step_id || !identity.args_hash || !identity.op
      || sha256(canonicalJson(args)) !== identity.args_hash) {
      fail('records_unauthorized', 'migration step identity/args hash is invalid');
    }
    const required = requiredMigrationSteps(migration);
    const index = required.findIndex((candidate) => sameStep(candidate, identity));
    if (index < 0) fail('records_unauthorized', 'migration step is not in the locked plan');
    for (const prior of required.slice(0, index)) {
      const receipt = stepRow(owner, migration.migration_id, prior);
      if (!receipt?.complete || receipt.args_hash !== prior.args_hash || receipt.op !== prior.op) {
        fail('records_conflict', `migration step '${identity.step_id}' is out of order`);
      }
    }
    const existing = stepRow(owner, migration.migration_id, identity);
    if (existing) {
      if (existing.args_hash !== identity.args_hash || existing.op !== identity.op) {
        fail('records_conflict', 'migration step identity was reused with different content');
      }
      return existing;
    }
    db.prepare(`INSERT INTO ${MIGRATION_STEP_TABLE}
      (publisher,pack_slug,migration_id,recipe_digest,step_id,op,args_hash,cursor,rows_changed,complete,updated_at)
      VALUES (?,?,?,?,?,?,?, '',0,0,?)`)
      .run(
        owner.publisher, owner.pack_slug, migration.migration_id,
        identity.recipe_digest, identity.step_id, identity.op, identity.args_hash, now(),
      );
    return stepRow(owner, migration.migration_id, identity)!;
  };

  const recordMigrationBatch = (
    owner: RecordsPackRef,
    migrationId: string,
    identity: RecordsMigrationRequiredStep,
    cursor: string,
    changed: number,
    complete: boolean,
  ): void => {
    const stamp = now();
    const updated = db.prepare(`UPDATE ${MIGRATION_STEP_TABLE}
      SET cursor=?,rows_changed=rows_changed+?,complete=?,updated_at=?
      WHERE publisher=? AND pack_slug=? AND migration_id=? AND recipe_digest=? AND step_id=?
        AND args_hash=? AND op=? AND complete=0`)
      .run(
        cursor, changed, complete ? 1 : 0, stamp,
        owner.publisher, owner.pack_slug, migrationId, identity.recipe_digest, identity.step_id,
        identity.args_hash, identity.op,
      );
    if (updated.changes !== 1) fail('records_conflict', 'migration receipt changed concurrently');
    const batchCursor = `${identity.recipe_digest}:${identity.step_id}:${cursor || '$complete'}`;
    db.prepare(`INSERT INTO ${RECEIPT_TABLE}
      (publisher,pack_slug,migration_id,batch_cursor,mapping_hash,rows_changed,created_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(publisher,pack_slug,migration_id,batch_cursor) DO NOTHING`)
      .run(owner.publisher, owner.pack_slug, migrationId, batchCursor, identity.args_hash, changed, stamp);
    db.prepare(`UPDATE ${MIGRATION_TABLE} SET status='running',error=NULL,updated_at=?
      WHERE publisher=? AND pack_slug=? AND migration_id=?`)
      .run(stamp, owner.publisher, owner.pack_slug, migrationId);
  };

  const migrationBatchSize = (value: number | undefined): number => {
    const size = value ?? 500;
    if (!Number.isSafeInteger(size) || size < 1 || size > 5_000) {
      fail('records_invalid', 'migration batch_size must be an integer in 1..5000');
    }
    return size;
  };

  const routeSchema = (migration: MigrationRow, version: number): RecordsSchemaSnapshot => {
    const schemas = JSON.parse(migration.route_schemas_json) as Record<string, RecordsSchemaSnapshot>;
    return requireValue(schemas[String(version)], 'records_incoherent', `migration schema snapshot v${version} is missing`);
  };

  const assertPhysicalTarget = (
    owner: RecordsPackRef,
    row: RowShape,
    targetSchema: RecordsSchemaSnapshot,
  ): void => {
    const entity = entityFor(targetSchema, row.kind);
    const declared = new Set<RecordsSlot>();
    const physical = physicalFromRow(row);
    for (const field of entity.fields) {
      if (field.kind === 'id') continue;
      const slot = field.slot as RecordsSlot;
      declared.add(slot);
      const value = physical[slot];
      if (field.required && value === null) {
        fail('records_invalid', `migration target ${row.kind}/${row.pk} is missing required field '${field.key}'`);
      }
      if (value !== null) {
        const normalized = normalizeField(field, wireValue(field, value));
        if (!Object.is(normalized, value)) {
          fail('records_invalid', `migration target ${row.kind}/${row.pk} has an invalid '${field.key}' value`);
        }
      }
    }
    for (const slot of SLOT_NAMES) {
      if (!declared.has(slot) && physical[slot] !== null) {
        fail('records_invalid', `migration target ${row.kind}/${row.pk} retains data in undeclared slot '${slot}'`);
      }
    }
    validateReferences(owner, row.kind, row.pk, physical);
  };

  const migrationStepIdentity = (
    recipeDigest: string,
    step: RecordsMigrationTransformStep | RecordsMigrationVerifyStep | RecordsMigrationFinalizeStep,
  ): RecordsMigrationRequiredStep => ({
    recipe_digest: recipeDigest,
    step_id: step.id,
    args_hash: step.args_hash,
    op: step.op,
  });

  const beginMigration = (input: RecordsMigrationStartInput): RecordsMigrationView => {
    assertPackRef(input.owner);
    assertSafePositive(input.from_version, 'migration from_version');
    assertSafePositive(input.target_version, 'migration target_version');
    assertSafeNonNegative(input.expected_state_generation, 'migration expected_state_generation');
    const reservedByteDelta = input.reserved_byte_delta ?? 0;
    assertSafeNonNegative(reservedByteDelta, 'migration reserved_byte_delta');
    if (!input.migration_id || bytes(input.migration_id) > 512
      || !input.plan_digest || !input.target_storage_schema_hash
      || !input.target_declaration_hash || !input.target_artifact_digest
      || !input.target_subscriber_digest) {
      fail('records_invalid', 'migration requires bounded immutable identities and target digests');
    }
    if (input.target_schema.decimal_scale !== RECORDS_DECIMAL_SCALE
      || Object.keys(input.target_schema.entities).length === 0) {
      fail('records_invalid', 'migration target schema is empty or uses another decimal scale');
    }
    for (const binding of Object.values(input.target_bindings)) {
      if (!isRecordsExecutionBinding(binding)
        || binding.owner.publisher !== input.owner.publisher
        || binding.owner.pack_slug !== input.owner.pack_slug
        || binding.pack_version !== input.target_version
        || binding.storage_schema_hash !== input.target_storage_schema_hash
        || binding.declaration_hash !== input.target_declaration_hash) {
        fail('records_invalid', 'migration target contains an unstamped/foreign operation binding');
      }
    }
    if (input.required_steps.length < 1
      || input.required_steps.at(-1)?.op !== 'core.records.finalize-migration') {
      fail('records_invalid', 'migration plan requires a final finalizer step');
    }
    if (input.ordered_steps.length !== input.required_steps.length) {
      fail('records_invalid', 'durable migration step bodies do not match the selected plan');
    }
    const identities = new Set<string>();
    for (const [index, step] of input.required_steps.entries()) {
      if (!step.recipe_digest || !step.step_id || !step.args_hash
        || !['core.records.migrate','core.records.verify-migration','core.records.finalize-migration'].includes(step.op)) {
        fail('records_invalid', 'migration plan contains an invalid step identity');
      }
      const selected = input.ordered_steps[index];
      if (selected === undefined
        || selected.recipe_digest !== step.recipe_digest
        || selected.step.id !== step.step_id
        || selected.step.op !== step.op
        || selected.step.args_hash !== step.args_hash) {
        fail('records_invalid', 'durable migration step order/body disagrees with its required identity');
      }
      const identity = `${step.recipe_digest}\0${step.step_id}`;
      if (identities.has(identity)) fail('records_invalid', 'migration plan repeats a recipe/step identity');
      identities.add(identity);
    }
    const initial = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
    const routeSchemas = {
      ...(input.route_schemas ?? {}),
      [String(input.from_version)]: JSON.parse(initial.schema_json) as RecordsSchemaSnapshot,
      [String(input.target_version)]: input.target_schema,
    };
    const artifactPins = input.artifact_pins;
    if (artifactPins === null || typeof artifactPins !== 'object' || Array.isArray(artifactPins)) {
      fail('records_invalid', 'migration artifact pins must be an object');
    }
    for (const [version, schema] of Object.entries(routeSchemas)) {
      if (!Number.isSafeInteger(Number(version)) || Number(version) <= 0
        || schema.decimal_scale !== RECORDS_DECIMAL_SCALE || Object.keys(schema.entities).length === 0) {
        fail('records_invalid', `migration route schema '${version}' is invalid`);
      }
      if (typeof artifactPins[version] !== 'string' || artifactPins[version]!.length === 0) {
        fail('records_invalid', `migration route schema '${version}' lacks an artifact digest pin`);
      }
    }
    for (const [version, digest] of Object.entries(artifactPins)) {
      if (!Number.isSafeInteger(Number(version)) || Number(version) <= 0
        || typeof digest !== 'string' || digest.length === 0
        || routeSchemas[version] === undefined) {
        fail('records_invalid', `migration artifact pin '${version}' has no matching route schema`);
      }
    }
    const targetSchemaJson = canonicalJson(input.target_schema);
    const routeSchemasJson = canonicalJson(routeSchemas);
    const artifactPinsJson = canonicalJson(artifactPins);
    const targetBindingsJson = canonicalJson(input.target_bindings);
    const targetMigrationPlansJson = canonicalJson(input.target_migration_plans ?? []);
    const requiredStepsJson = canonicalJson(input.required_steps);
    const orderedStepsJson = canonicalJson(input.ordered_steps);
    const targetSubscribersJson = canonicalJson(input.target_subscribers);
    if (input.target_subscriber_digest !== sha256(targetSubscribersJson)) {
      fail('records_invalid', 'migration subscriber digest does not match its immutable binding snapshot');
    }
    return db.transaction(() => {
      const ns = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
      const existing = migrationRow(input.owner);
      if (ns.state === 'migrating') {
        if (!existing
          || ns.migration_id !== input.migration_id
          || existing.migration_id !== input.migration_id
          || existing.plan_digest !== input.plan_digest
          || existing.from_version !== input.from_version
          || existing.target_version !== input.target_version
          || existing.target_storage_schema_hash !== input.target_storage_schema_hash
          || existing.target_declaration_hash !== input.target_declaration_hash
          || existing.target_artifact_digest !== input.target_artifact_digest
          || canonicalJson(JSON.parse(existing.target_schema_json)) !== targetSchemaJson
          || canonicalJson(JSON.parse(existing.route_schemas_json)) !== routeSchemasJson
          || canonicalJson(JSON.parse(existing.artifact_pins_json)) !== artifactPinsJson
          || canonicalJson(JSON.parse(existing.target_operations_json)) !== targetBindingsJson
          || canonicalJson(JSON.parse(existing.target_migration_plans_json)) !== targetMigrationPlansJson
          || canonicalJson(JSON.parse(existing.target_subscribers_json)) !== targetSubscribersJson
          || canonicalJson(JSON.parse(existing.required_steps_json)) !== requiredStepsJson
          || canonicalJson(JSON.parse(existing.ordered_steps_json)) !== orderedStepsJson
          || existing.reserved_byte_delta !== reservedByteDelta) {
          fail('records_conflict', 'another Records migration owns this namespace');
        }
        const lockedMigration = existing!;
        if (ns.state_generation !== lockedMigration.lock_generation) {
          fail('records_incoherent', 'migration lock generation disagrees with namespace state');
        }
        if (lockedMigration.status === 'failed') {
          db.prepare(`UPDATE ${MIGRATION_TABLE} SET status='running',error=NULL,updated_at=?
            WHERE publisher=? AND pack_slug=?`).run(now(), input.owner.publisher, input.owner.pack_slug);
        }
        return migrationView(migrationRow(input.owner)!);
      }
      if (ns.state !== 'ready' && ns.state !== 'orphaned') {
        fail(ns.state === 'incoherent' ? 'records_incoherent' : 'records_not_ready', `cannot migrate namespace in state '${ns.state}'`);
      }
      if (ns.state_generation !== input.expected_state_generation) {
        fail('records_conflict', 'migration review fence changed before lock');
      }
      if (ns.version !== input.from_version) {
        fail('records_conflict', 'migration source version changed before lock');
      }
      const wrong = db.prepare(`SELECT kind,pk,version FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND version<>? ORDER BY kind,pk LIMIT 1`);
      wrong.safeIntegers(true);
      const wrongRow = wrong.get(input.owner.publisher, input.owner.pack_slug, input.from_version) as RowShape | undefined;
      if (wrongRow) fail('records_incoherent', `row ${wrongRow.kind}/${wrongRow.pk} has an unexpected pre-migration version`);
      const global = globalQuota();
      if (global.payload_bytes + global.reserved_payload_bytes + reservedByteDelta > global.byte_limit) {
        fail('records_quota_exceeded', 'migration reservation exceeds the global Records quota');
      }
      const stamp = now();
      const lockGeneration = ns.state_generation + 1;
      const retired = db.prepare(`UPDATE ${OUTBOX_TABLE}
        SET status='dead_letter',error='retired by Records migration activation fence'
        WHERE publisher=? AND pack_slug=? AND status='pending'`)
        .run(input.owner.publisher, input.owner.pack_slug).changes;
      if (retired !== ns.outbox_count) {
        fail('records_incoherent', 'migration event retirement disagrees with Records outbox accounting');
      }
      db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE} SET status='dead_letter',
        error='retired by Records migration activation fence'
        WHERE status='pending' AND event_id IN (
          SELECT event_id FROM ${OUTBOX_TABLE} WHERE publisher=? AND pack_slug=? AND status='dead_letter'
        )`).run(input.owner.publisher, input.owner.pack_slug);
      const locked = db.prepare(`UPDATE ${NAMESPACE_TABLE} SET
        state='migrating',from_version=?,target_version=?,target_storage_schema_hash=?,migration_id=?,
        activation_generation=activation_generation+1,state_generation=?,outbox_count=outbox_count-?,
        last_known_state=NULL,detected_at=NULL,reason=NULL,evidence_ref=NULL,updated_at=?
        WHERE publisher=? AND pack_slug=? AND state_generation=? AND state IN ('ready','orphaned')
          AND outbox_count>=?`)
        .run(
          input.from_version, input.target_version, input.target_storage_schema_hash, input.migration_id,
          lockGeneration, retired, stamp, input.owner.publisher, input.owner.pack_slug,
          input.expected_state_generation, retired,
        );
      if (locked.changes !== 1) fail('records_conflict', 'migration lock compare-and-set failed');
      db.prepare(`INSERT INTO ${MIGRATION_TABLE}
        (publisher,pack_slug,migration_id,plan_digest,from_version,target_version,lock_generation,
         target_storage_schema_hash,target_declaration_hash,target_artifact_digest,target_schema_json,
         route_schemas_json,artifact_pins_json,target_operations_json,target_migration_plans_json,target_subscriber_digest,target_subscribers_json,required_steps_json,ordered_steps_json,reserved_byte_delta,
         status,error,started_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'running',NULL,?,?)
        ON CONFLICT(publisher,pack_slug) DO UPDATE SET
          migration_id=excluded.migration_id,plan_digest=excluded.plan_digest,
          from_version=excluded.from_version,target_version=excluded.target_version,
          lock_generation=excluded.lock_generation,target_storage_schema_hash=excluded.target_storage_schema_hash,
          target_declaration_hash=excluded.target_declaration_hash,target_artifact_digest=excluded.target_artifact_digest,
          target_schema_json=excluded.target_schema_json,route_schemas_json=excluded.route_schemas_json,
          artifact_pins_json=excluded.artifact_pins_json,
          target_operations_json=excluded.target_operations_json,
          target_migration_plans_json=excluded.target_migration_plans_json,
          target_subscriber_digest=excluded.target_subscriber_digest,
          target_subscribers_json=excluded.target_subscribers_json,
          required_steps_json=excluded.required_steps_json,ordered_steps_json=excluded.ordered_steps_json,
          reserved_byte_delta=excluded.reserved_byte_delta,status='running',error=NULL,
          started_at=excluded.started_at,updated_at=excluded.updated_at`)
        .run(
          input.owner.publisher, input.owner.pack_slug, input.migration_id, input.plan_digest,
          input.from_version, input.target_version, lockGeneration,
          input.target_storage_schema_hash, input.target_declaration_hash, input.target_artifact_digest,
          targetSchemaJson, routeSchemasJson, artifactPinsJson, targetBindingsJson, targetMigrationPlansJson, input.target_subscriber_digest,
          targetSubscribersJson,
          requiredStepsJson, orderedStepsJson, reservedByteDelta, stamp, stamp,
        );
      return migrationView(migrationRow(input.owner)!);
    })();
  };

  const markMigrationFailure = (owner: RecordsPackRef, migrationId: string, error: unknown): void => {
    const message = error instanceof Error ? error.message : 'unknown migration failure';
    db.prepare(`UPDATE ${MIGRATION_TABLE} SET status='failed',error=?,updated_at=?
      WHERE publisher=? AND pack_slug=? AND migration_id=? AND status<>'complete'`)
      .run(message.slice(0, 4096), now(), owner.publisher, owner.pack_slug, migrationId);
  };

  const persistMigratedRow = (
    owner: RecordsPackRef,
    current: RowShape,
    nextKind: string,
    next: PhysicalFields,
    stamp: number,
  ): number => {
    const payload = logicalPayloadBytes(current.pk, next);
    const currentPayload = safeNumber(current.payload_bytes, 'payload_bytes');
    const assignments = SLOT_NAMES.map((slot) => `${slot}=?`).join(',');
    const updated = db.prepare(`UPDATE ${ROW_TABLE} SET kind=?,${assignments},revision=revision+1,
      updated_at=?,updated_by='system:records-migration',payload_bytes=?
      WHERE publisher=? AND pack_slug=? AND kind=? AND pk=? AND version=? AND revision=?`)
      .run(
        nextKind, ...SLOT_NAMES.map((slot) => next[slot]), stamp, payload,
        owner.publisher, owner.pack_slug, current.kind, current.pk,
        safeNumber(current.version, 'row version'), safeNumber(current.revision, 'row revision'),
      );
    if (updated.changes !== 1) fail('records_conflict', `migration lost CAS for ${current.kind}/${current.pk}`);
    replaceReverseRefs(owner, nextKind, current.pk, next);
    return payload - currentPayload;
  };

  const updateMigrationAccounting = (
    owner: RecordsPackRef,
    byteDelta: number,
    changedRows: number,
    stamp: number,
  ): void => {
    if (changedRows === 0) return;
    const global = globalQuota();
    if (global.payload_bytes > global.byte_limit) {
      fail('records_quota_exceeded', 'migration payload delta exceeds the global Records quota');
    }
    const updated = db.prepare(`UPDATE ${NAMESPACE_TABLE} SET
      payload_bytes=payload_bytes+?,data_generation=data_generation+?,updated_at=?
      WHERE publisher=? AND pack_slug=? AND state='migrating'
        AND payload_bytes+? BETWEEN 0 AND byte_limit`)
      .run(byteDelta, changedRows, stamp, owner.publisher, owner.pack_slug, byteDelta);
    if (updated.changes !== 1) fail('records_quota_exceeded', 'migration payload delta exceeds the reserved namespace quota');
  };

  const assertNoFriendlyPrefixAliases = (names: readonly string[]): void => {
    const unique = [...new Set(names)].sort();
    for (let left = 0; left < unique.length; left += 1) {
      for (let right = left + 1; right < unique.length; right += 1) {
        if (unique[right]!.startsWith(`${unique[left]}.`)) {
          fail('records_invalid', `migration field aliases '${unique[left]}' and '${unique[right]}' overlap`);
        }
      }
    }
  };

  const applyMigrationMapping = (
    owner: RecordsPackRef,
    current: RowShape,
    oldSchema: RecordsSchemaSnapshot,
    targetSchema: RecordsSchemaSnapshot,
    step: RecordsMigrationTransformStep,
    stamp: number,
  ): { changedRows: number; byteDelta: number } => {
    const mappings = step.args.field_mapping;
    const kindMoves = mappings.filter((mapping) => mapping.op === 'change_kind');
    if (kindMoves.length > 0) {
      if (kindMoves.length !== 1 || mappings.length !== 1) {
        fail('records_invalid', 'change_kind must be the sole mapping in its migration step');
      }
      const move = kindMoves[0]!;
      if (move.from !== step.args.kind || current.kind !== move.from) {
        fail('records_invalid', 'change_kind source must equal the step source kind');
      }
      entityFor(oldSchema, move.from);
      entityFor(targetSchema, move.to);
      if (rowStmt(owner, move.to, current.pk)) {
        fail('records_conflict', `change_kind destination collision at ${move.to}/${current.pk}`);
      }
      const inbound = db.prepare(`SELECT source_kind,source_pk,source_slot FROM ${REVERSE_TABLE}
        WHERE publisher=? AND pack_slug=? AND target_kind=? AND target_pk=?
        ORDER BY source_kind,source_pk,source_slot`)
        .all(owner.publisher, owner.pack_slug, current.kind, current.pk) as Array<{
          source_kind: string;
          source_pk: string;
          source_slot: string;
        }>;
      const next = physicalFromRow(current);
      const oldRef = `${current.kind}/${encodeURIComponent(current.pk)}`;
      const newRef = `${move.to}/${encodeURIComponent(current.pk)}`;
      for (const reference of inbound) {
        if (reference.source_kind === current.kind && reference.source_pk === current.pk) {
          const slot = reference.source_slot as RecordsSlot;
          if (next[slot] !== oldRef) fail('records_incoherent', 'reverse-reference index disagrees with source row');
          next[slot] = newRef;
        }
      }
      validateReferences(owner, move.to, current.pk, next);
      db.prepare(`DELETE FROM ${REVERSE_TABLE}
        WHERE publisher=? AND pack_slug=? AND source_kind=? AND source_pk=?`)
        .run(owner.publisher, owner.pack_slug, current.kind, current.pk);
      let byteDelta = persistMigratedRow(owner, current, move.to, next, stamp);
      let changedRows = 1;
      const grouped = new Map<string, { kind: string; pk: string; slots: RecordsSlot[] }>();
      for (const reference of inbound) {
        if (reference.source_kind === current.kind && reference.source_pk === current.pk) continue;
        const key = `${reference.source_kind}\0${reference.source_pk}`;
        const group = grouped.get(key) ?? { kind: reference.source_kind, pk: reference.source_pk, slots: [] };
        group.slots.push(reference.source_slot as RecordsSlot);
        grouped.set(key, group);
      }
      for (const group of grouped.values()) {
        const source = requireValue(rowStmt(owner, group.kind, group.pk), 'records_incoherent', 'reverse-reference source row is missing');
        if (safeNumber(source.version, 'row version') !== step.args.from_v) {
          fail('records_incoherent', `inbound reference source ${group.kind}/${group.pk} has an unexpected version`);
        }
        const rewritten = physicalFromRow(source);
        for (const slot of group.slots) {
          if (rewritten[slot] !== oldRef) fail('records_incoherent', 'reverse-reference index disagrees with source row');
          rewritten[slot] = newRef;
        }
        validateReferences(owner, group.kind, group.pk, rewritten);
        byteDelta += persistMigratedRow(owner, source, source.kind, rewritten, stamp);
        changedRows += 1;
      }
      return { changedRows, byteDelta };
    }

    const oldEntity = entityFor(oldSchema, step.args.kind);
    const targetEntity = entityFor(targetSchema, step.args.kind);
    const oldByKey = new Map(oldEntity.fields.map((field) => [field.key, field]));
    const targetByKey = new Map(targetEntity.fields.map((field) => [field.key, field]));
    const targetSlots = new Set(targetEntity.fields.filter((field) => field.kind !== 'id').map((field) => field.slot));
    const targetKeys = new Set<string>();
    const clearingSlots = new Set<string>();
    const friendlyNames: string[] = [];
    for (const mapping of mappings) {
      if (mapping.op === 'safe_cast') {
        fail('records_invalid', 'safe_cast is not admitted until the lossless matrix is frozen');
      }
      if ('from' in mapping) friendlyNames.push(mapping.from);
      if ('to' in mapping) friendlyNames.push(mapping.to);
      if ('to' in mapping) {
        if (targetKeys.has(mapping.to)) fail('records_invalid', `migration writes target '${mapping.to}' twice`);
        targetKeys.add(mapping.to);
      }
      if (mapping.op === 'move' || mapping.op === 'clear' || mapping.op === 'relationship') {
        const source = oldByKey.get(mapping.from);
        if (!source || source.kind === 'id') fail('records_invalid', `migration source '${mapping.from}' is unknown/protected`);
        clearingSlots.add(source!.slot);
      }
    }
    assertNoFriendlyPrefixAliases(friendlyNames);
    for (const mapping of mappings) {
      if (mapping.op === 'clear') continue;
      if (mapping.op === 'change_kind' || mapping.op === 'safe_cast') continue;
      const target = targetByKey.get(mapping.to);
      if (!target || target.kind === 'id') fail('records_invalid', `migration target '${mapping.to}' is unknown/protected`);
      if (mapping.op === 'default') continue;
      const source = oldByKey.get(mapping.from);
      if (!source || source.kind === 'id') fail('records_invalid', `migration source '${mapping.from}' is unknown/protected`);
      const admittedSource = source!;
      const admittedTarget = target!;
      if (mapping.op === 'relationship' && (admittedSource.kind !== 'ref' || admittedTarget.kind !== 'ref')) {
        fail('records_invalid', 'relationship mapping requires ref source and target fields');
      }
      if (mapping.op === 'copy' && !targetSlots.has(admittedSource.slot)) {
        fail('records_invalid', `copy source '${mapping.from}' does not remain declared in the target schema`);
      }
      const displaced = oldEntity.fields.find((field) => field.kind !== 'id' && field.slot === admittedTarget.slot);
      if (displaced && displaced.key !== admittedSource.key && !clearingSlots.has(displaced.slot)) {
        fail('records_invalid', `migration target '${mapping.to}' would overwrite '${displaced.key}' without relocation/clear`);
      }
    }
    const preimage = physicalFromRow(current);
    const next = { ...preimage };
    for (const mapping of mappings) {
      if (mapping.op === 'move' || mapping.op === 'clear' || mapping.op === 'relationship') {
        const source = oldByKey.get(mapping.from)!;
        next[source.slot as RecordsSlot] = null;
      }
    }
    for (const mapping of mappings) {
      if (mapping.op === 'clear') continue;
      if (mapping.op === 'change_kind' || mapping.op === 'safe_cast') continue;
      const target = targetByKey.get(mapping.to)!;
      const targetSlot = target.slot as RecordsSlot;
      if (mapping.op === 'default') {
        if (preimage[targetSlot] === null) next[targetSlot] = normalizeField(target, mapping.value);
        continue;
      }
      const source = oldByKey.get(mapping.from)!;
      const value = preimage[source.slot as RecordsSlot];
      if (mapping.op === 'relationship' && value !== null) canonicalRef(value);
      next[targetSlot] = value;
    }
    const changed = SLOT_NAMES.some((slot) => !Object.is(preimage[slot], next[slot]));
    if (!changed) return { changedRows: 0, byteDelta: 0 };
    validateReferences(owner, current.kind, current.pk, next);
    return {
      changedRows: 1,
      byteDelta: persistMigratedRow(owner, current, current.kind, next, stamp),
    };
  };

  const runMigrationTransform = (input: RecordsMigrationStepRunInput): RecordsMigrationBatchResult => {
    const size = migrationBatchSize(input.batch_size);
    const identity = migrationStepIdentity(input.recipe_digest, input.step);
    try {
      return db.transaction(() => {
        const { migration } = requireMigration(input.owner, input.migration_id, input.lock_generation);
        const receipt = admitMigrationStep(input.owner, migration, identity, input.step.args);
        if (receipt.complete) return { done: true, cursor: receipt.cursor, rows_changed: receipt.rows_changed };
        const oldSchema = routeSchema(migration, input.step.args.from_v);
        const targetSchema = routeSchema(migration, input.step.args.new_v);
        entityFor(oldSchema, input.step.args.kind);
        const wrong = db.prepare(`SELECT pk,version FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? AND kind=? AND version<>? ORDER BY pk LIMIT 1`);
        wrong.safeIntegers(true);
        const wrongRow = wrong.get(
          input.owner.publisher, input.owner.pack_slug, input.step.args.kind, input.step.args.from_v,
        ) as { pk: string; version: bigint } | undefined;
        if (wrongRow) fail('records_incoherent', `migration source ${input.step.args.kind}/${wrongRow.pk} has an unexpected version`);
        const stmt = db.prepare(`SELECT * FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? AND kind=? AND pk>? ORDER BY pk LIMIT ?`);
        stmt.safeIntegers(true);
        const candidates = stmt.all(
          input.owner.publisher, input.owner.pack_slug, input.step.args.kind, receipt.cursor, size + 1,
        ) as RowShape[];
        const batch = candidates.slice(0, size);
        let changedRows = 0;
        let byteDelta = 0;
        const stamp = now();
        for (const row of batch) {
          const result = applyMigrationMapping(input.owner, row, oldSchema, targetSchema, input.step, stamp);
          changedRows += result.changedRows;
          byteDelta += result.byteDelta;
        }
        updateMigrationAccounting(input.owner, byteDelta, changedRows, stamp);
        const cursor = batch.at(-1)?.pk ?? receipt.cursor;
        const complete = candidates.length <= size;
        recordMigrationBatch(input.owner, input.migration_id, identity, cursor, changedRows, complete);
        const updated = stepRow(input.owner, input.migration_id, identity)!;
        return { done: Boolean(updated.complete), cursor: updated.cursor, rows_changed: updated.rows_changed };
      })();
    } catch (error) {
      markMigrationFailure(input.owner, input.migration_id, error);
      throw error;
    }
  };

  const runMigrationVerify = (input: RecordsMigrationVerifyRunInput): RecordsMigrationBatchResult => {
    const size = migrationBatchSize(input.batch_size);
    const identity = migrationStepIdentity(input.recipe_digest, input.step);
    try {
      return db.transaction(() => {
        const { migration } = requireMigration(input.owner, input.migration_id, input.lock_generation);
        const receipt = admitMigrationStep(input.owner, migration, identity, input.step.args);
        if (receipt.complete) return { done: true, cursor: receipt.cursor, rows_changed: receipt.rows_changed };
        routeSchema(migration, input.step.args.from_v);
        const targetSchema = routeSchema(migration, input.step.args.new_v);
        entityFor(targetSchema, input.step.args.kind);
        const stmt = db.prepare(`SELECT * FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? AND kind=? AND pk>? ORDER BY pk LIMIT ?`);
        stmt.safeIntegers(true);
        const candidates = stmt.all(
          input.owner.publisher, input.owner.pack_slug, input.step.args.kind, receipt.cursor, size + 1,
        ) as RowShape[];
        const batch = candidates.slice(0, size);
        for (const row of batch) {
          if (safeNumber(row.version, 'row version') !== input.step.args.from_v) {
            fail('records_incoherent', `verify source ${row.kind}/${row.pk} has an unexpected version`);
          }
          assertPhysicalTarget(input.owner, row, targetSchema);
        }
        const cursor = batch.at(-1)?.pk ?? receipt.cursor;
        const complete = candidates.length <= size;
        recordMigrationBatch(input.owner, input.migration_id, identity, cursor, 0, complete);
        const updated = stepRow(input.owner, input.migration_id, identity)!;
        return { done: Boolean(updated.complete), cursor: updated.cursor, rows_changed: updated.rows_changed };
      })();
    } catch (error) {
      markMigrationFailure(input.owner, input.migration_id, error);
      throw error;
    }
  };

  const decodeFinalizerCursor = (cursor: string): [string, string] => {
    if (!cursor) return ['', ''];
    let parsed: unknown;
    try { parsed = JSON.parse(cursor); }
    catch { return fail('records_incoherent', 'finalizer cursor is malformed'); }
    if (!Array.isArray(parsed) || parsed.length !== 2
      || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') {
      fail('records_incoherent', 'finalizer cursor is malformed');
    }
    const tuple = parsed as [string, string];
    return [tuple[0], tuple[1]];
  };

  const runMigrationFinalizer = (input: RecordsMigrationFinalizeRunInput): RecordsMigrationBatchResult => {
    const size = migrationBatchSize(input.batch_size);
    const identity = migrationStepIdentity(input.recipe_digest, input.step);
    try {
      return db.transaction(() => {
        const { migration } = requireMigration(input.owner, input.migration_id, input.lock_generation);
        const required = requiredMigrationSteps(migration);
        const finalizerIndex = required.findIndex((candidate) => sameStep(candidate, identity));
        if (finalizerIndex < 0) fail('records_unauthorized', 'finalizer is not in the locked plan');
        const expectedReceipts = required.slice(0, finalizerIndex).map(({ recipe_digest, step_id, args_hash }) => ({
          recipe_digest, step_id, args_hash,
        }));
        if (canonicalJson(input.required_receipts) !== canonicalJson(expectedReceipts)) {
          fail('records_unauthorized', 'finalizer receipt gate does not match the locked plan');
        }
        const receipt = admitMigrationStep(input.owner, migration, identity, input.step.args);
        if (receipt.complete) return { done: true, cursor: receipt.cursor, rows_changed: receipt.rows_changed };
        routeSchema(migration, input.step.args.from_v);
        const targetSchema = routeSchema(migration, input.step.args.new_v);
        const [cursorKind, cursorPk] = decodeFinalizerCursor(receipt.cursor);
        const behindWhere = receipt.cursor
          ? `AND (kind<? OR (kind=? AND pk<=?)) AND version<>?`
          : `AND 0`;
        const behindParams = receipt.cursor
          ? [cursorKind, cursorKind, cursorPk, input.step.args.new_v]
          : [];
        const badBehind = db.prepare(`SELECT kind,pk,version FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? ${behindWhere} ORDER BY kind,pk LIMIT 1`);
        badBehind.safeIntegers(true);
        const behind = badBehind.get(
          input.owner.publisher, input.owner.pack_slug, ...behindParams,
        ) as RowShape | undefined;
        if (behind) fail('records_incoherent', `finalizer cursor has uncommitted row ${behind.kind}/${behind.pk} behind it`);
        const aheadWhere = receipt.cursor
          ? `AND (kind>? OR (kind=? AND pk>?))`
          : '';
        const aheadParams = receipt.cursor ? [cursorKind, cursorKind, cursorPk] : [];
        const badAhead = db.prepare(`SELECT kind,pk,version FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? ${aheadWhere} AND version<>? ORDER BY kind,pk LIMIT 1`);
        badAhead.safeIntegers(true);
        const ahead = badAhead.get(
          input.owner.publisher, input.owner.pack_slug, ...aheadParams, input.step.args.from_v,
        ) as RowShape | undefined;
        if (ahead) fail('records_incoherent', `finalizer found unexpected row version at ${ahead.kind}/${ahead.pk}`);
        const stmt = db.prepare(`SELECT * FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? ${aheadWhere} ORDER BY kind,pk LIMIT ?`);
        stmt.safeIntegers(true);
        const candidates = stmt.all(
          input.owner.publisher, input.owner.pack_slug, ...aheadParams, size + 1,
        ) as RowShape[];
        const batch = candidates.slice(0, size);
        // Hoisted: the SQL is identical every iteration and `batch_size`
        // reaches 5000, so re-`prepare`ing it per row is pure compile
        // overhead. Measured at the 5000-row ceiling: 18.4ms -> 4.2ms.
        const bumpVersionStmt = db.prepare(`UPDATE ${ROW_TABLE} SET version=?
            WHERE publisher=? AND pack_slug=? AND kind=? AND pk=? AND version=?`);
        for (const row of batch) {
          if (safeNumber(row.version, 'row version') !== input.step.args.from_v) {
            fail('records_incoherent', `finalizer source ${row.kind}/${row.pk} has an unexpected version`);
          }
          assertPhysicalTarget(input.owner, row, targetSchema);
          const updated = bumpVersionStmt
            .run(
              input.step.args.new_v, input.owner.publisher, input.owner.pack_slug,
              row.kind, row.pk, input.step.args.from_v,
            );
          if (updated.changes !== 1) fail('records_conflict', `finalizer lost CAS for ${row.kind}/${row.pk}`);
        }
        const last = batch.at(-1);
        const cursor = last ? canonicalJson([last.kind, last.pk]) : receipt.cursor;
        const complete = candidates.length <= size;
        if (complete) {
          const mismatch = db.prepare(`SELECT kind,pk FROM ${ROW_TABLE}
            WHERE publisher=? AND pack_slug=? AND version<>? ORDER BY kind,pk LIMIT 1`)
            .get(input.owner.publisher, input.owner.pack_slug, input.step.args.new_v) as { kind: string; pk: string } | undefined;
          if (mismatch) fail('records_incoherent', `finalizer left a non-target row at ${mismatch.kind}/${mismatch.pk}`);
        }
        recordMigrationBatch(input.owner, input.migration_id, identity, cursor, batch.length, complete);
        const updated = stepRow(input.owner, input.migration_id, identity)!;
        return { done: Boolean(updated.complete), cursor: updated.cursor, rows_changed: updated.rows_changed };
      })();
    } catch (error) {
      markMigrationFailure(input.owner, input.migration_id, error);
      throw error;
    }
  };

  const promoteMigration = (input: RecordsMigrationPromoteInput): RecordsNamespaceSummary => {
    return db.transaction(() => {
      const { migration } = requireMigration(input.owner, input.migration_id, input.lock_generation);
      const required = requiredMigrationSteps(migration);
      const expectedFinalizer = required.at(-1);
      if (!expectedFinalizer || !sameStep(expectedFinalizer, {
        ...input.finalizer,
        op: 'core.records.finalize-migration',
      })) {
        fail('records_unauthorized', 'promotion finalizer does not match the locked plan');
      }
      for (const step of required) {
        const receipt = stepRow(input.owner, input.migration_id, step);
        if (!receipt?.complete || receipt.args_hash !== step.args_hash || receipt.op !== step.op) {
          fail('records_conflict', `promotion is missing completion receipt '${step.step_id}'`);
        }
      }
      const targetSchema = JSON.parse(migration.target_schema_json) as RecordsSchemaSnapshot;
      // D-221 §6.2 — the target's own natural keys, read from the bindings
      // PERSISTED at `beginMigration`, never from a promote-time argument. The
      // upgrade authority already refuses a rekey on a populated kind, but that
      // gate lives in the coordinator and takes its inputs from a caller; this
      // one re-derives every id from the target declaration itself, so a
      // promotion cannot enter `ready(target)` claiming a key the rows do not
      // satisfy. No mapping op rewrites a `pk` (§ 10.4 — `change_kind` preserves
      // it), so a mismatch here is unrepairable by any route and must refuse.
      const targetNaturalKeys = new Map<string, readonly string[]>();
      for (const bind of Object.values(
        JSON.parse(migration.target_operations_json) as Record<string, RecordsExecutionBinding>,
      )) {
        if (bind.action === 'create'
          && bind.natural_key !== undefined
          && !targetNaturalKeys.has(bind.entity)) {
          targetNaturalKeys.set(bind.entity, bind.natural_key);
        }
      }
      const rows = db.prepare(`SELECT * FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? ORDER BY kind,pk`);
      rows.safeIntegers(true);
      let actualRows = 0;
      let actualBytes = 0;
      for (const row of rows.iterate(input.owner.publisher, input.owner.pack_slug) as IterableIterator<RowShape>) {
        if (safeNumber(row.version, 'row version') !== migration.target_version) {
          fail('records_incoherent', `promotion found non-target row ${row.kind}/${row.pk}`);
        }
        assertPhysicalTarget(input.owner, row, targetSchema);
        const naturalKey = targetNaturalKeys.get(row.kind);
        if (naturalKey !== undefined) {
          // Re-derive through the SAME function a create uses, from the same
          // friendly shape, so this can never disagree with the id a create
          // would mint for these values.
          const derived = naturalId(
            { entity: row.kind, natural_key: [...naturalKey] },
            targetSchema,
            projectRow(row, targetSchema),
          );
          if (derived !== row.pk) {
            fail(
              'records_incoherent',
              `promotion found ${row.kind}/${row.pk} at an id the target natural_key does not derive`,
              { entity: row.kind, id: row.pk, derived_id: derived },
            );
          }
        }
        actualRows += 1;
        actualBytes += safeNumber(row.payload_bytes, 'payload_bytes');
      }
      const ns = namespaceRow(input.owner)!;
      if (actualRows !== ns.row_count || actualBytes !== ns.payload_bytes) {
        fail('records_incoherent', 'promotion accounting proof disagrees with namespace totals');
      }
      // The promotion bumps `activation_generation`, so every outstanding cursor
      // names a boundary in a version that no longer exists.
      dropCursors(input.owner);
      const stamp = now();
      const promoted = db.prepare(`UPDATE ${NAMESPACE_TABLE} SET
        state='ready',version=?,from_version=NULL,target_version=NULL,
        storage_schema_hash=?,declaration_hash=?,target_storage_schema_hash=NULL,migration_id=NULL,
        schema_json=?,operations_json=?,migration_plans_json=?,artifact_digest=?,review_artifact_digest=?,
        subscriber_digest=?,subscribers_json=?,
        activation_generation=activation_generation+1,state_generation=state_generation+1,
        last_known_state=NULL,detected_at=NULL,reason=NULL,evidence_ref=NULL,updated_at=?,kinds_since_json=?
        WHERE publisher=? AND pack_slug=? AND state='migrating' AND migration_id=? AND state_generation=?`)
        .run(
          migration.target_version, migration.target_storage_schema_hash, migration.target_declaration_hash,
          migration.target_schema_json, migration.target_operations_json, migration.target_migration_plans_json,
          migration.target_artifact_digest, input.review_artifact_digest ?? null,
          migration.target_subscriber_digest, migration.target_subscribers_json,
          stamp, JSON.stringify(kindsSinceMigration(JSON.parse(ns.kinds_since_json) as RecordsKindsSince, migration)), input.owner.publisher, input.owner.pack_slug,
          input.migration_id, input.lock_generation,
        );
      if (promoted.changes !== 1) fail('records_conflict', 'migration promotion lost its lock fence');
      db.prepare(`UPDATE ${MIGRATION_TABLE} SET status='complete',error=NULL,updated_at=?
        WHERE publisher=? AND pack_slug=? AND migration_id=?`)
        .run(stamp, input.owner.publisher, input.owner.pack_slug, input.migration_id);
      return summary(namespaceRow(input.owner)!);
    })();
  };

  const preflightMigration = (
    input: RecordsMigrationPreflightInput,
  ): RecordsMigrationPreflightResult => {
    if (input.ordered_steps.length < 1
      || input.ordered_steps.at(-1)?.step.op !== 'core.records.finalize-migration') {
      fail('records_invalid', 'migration preflight requires the complete ordered plan');
    }
    const rollback = Symbol('records-migration-preflight-rollback');
    const beforeBytes = requireValue(
      namespaceRow(input.start.owner),
      'records_not_found',
      'Records migration namespace was not found',
    ).payload_bytes;
    let result: RecordsMigrationPreflightResult = {
      batches: 0,
      rows_changed: 0,
      byte_delta: 0,
    };
    try {
      db.transaction(() => {
        const migration = beginMigration(input.start);
        for (let index = 0; index < input.ordered_steps.length; index += 1) {
          const entry = input.ordered_steps[index]!;
          for (let batch = 0; batch < 1_000_000; batch += 1) {
            let outcome: RecordsMigrationBatchResult;
            if (entry.step.op === 'core.records.migrate') {
              outcome = runMigrationTransform({
                owner: input.start.owner,
                migration_id: input.start.migration_id,
                lock_generation: migration.lock_generation,
                recipe_digest: entry.recipe_digest,
                step: entry.step,
              });
            } else if (entry.step.op === 'core.records.verify-migration') {
              outcome = runMigrationVerify({
                owner: input.start.owner,
                migration_id: input.start.migration_id,
                lock_generation: migration.lock_generation,
                recipe_digest: entry.recipe_digest,
                step: entry.step,
              });
            } else {
              const requiredReceipts = input.ordered_steps.slice(0, index).map((prior) => ({
                recipe_digest: prior.recipe_digest,
                step_id: prior.step.id,
                args_hash: prior.step.args_hash,
              }));
              outcome = runMigrationFinalizer({
                owner: input.start.owner,
                migration_id: input.start.migration_id,
                lock_generation: migration.lock_generation,
                recipe_digest: entry.recipe_digest,
                step: entry.step,
                required_receipts: requiredReceipts,
              });
            }
            result = {
              batches: result.batches + 1,
              rows_changed: result.rows_changed + (outcome.done ? outcome.rows_changed : 0),
              byte_delta: result.byte_delta,
            };
            if (outcome.done) break;
            if (batch === 999_999) fail('records_invalid', 'migration preflight exceeded the bounded batch count');
          }
        }
        const final = input.ordered_steps.at(-1)!;
        promoteMigration({
          owner: input.start.owner,
          migration_id: input.start.migration_id,
          lock_generation: migration.lock_generation,
          finalizer: {
            recipe_digest: final.recipe_digest,
            step_id: final.step.id,
            args_hash: final.step.args_hash,
          },
        });
        result.byte_delta = namespaceRow(input.start.owner)!.payload_bytes - beforeBytes;
        throw rollback;
      })();
    } catch (error) {
      if (error !== rollback) throw error;
    }
    return result;
  };

  const dispatch = (call: RecordsExecutionCall, namespace: NamespaceRow, schema: RecordsSchemaSnapshot): unknown => {
    switch (call.binding.action) {
      case 'batch': return batchWrite(call, namespace, schema);
      // ⚠ Absent from the `mutate` list above for the same reason `batch` is:
      // it writes nothing itself. Every row it seats re-enters this switch as a
      // `create`, which carries `mutate: true` on its own account.
      case 'import': return importCsv(call, namespace, schema);
      case 'create': return createRecord(call, namespace, schema);
      case 'get': return getOne(call.binding, call.args, schema);
      case 'get_many': return getMany(call.binding, call.args, schema);
      case 'search': return search(call.binding, call.args, namespace, schema);
      case 'count': return count(call.binding, call.args, namespace, schema);
      case 'aggregate': return aggregate(call.binding, call.args, namespace, schema);
      case 'update': return updateRecord(call, namespace, schema);
      case 'delete': return deleteRecord(call, schema);
      case 'upsert': {
        // An `upsert` cannot coexist with a natural_key entity: its insert half
        // would seat a caller-chosen id on a derived-id tuple, and its update
        // half rewrites every field — including the immutable key components —
        // so it could only ever refuse. Install refuses the pair outright
        // (authoring §5.2); this is the store-side floor for a namespace whose
        // bindings were written some other way.
        if (declaredNaturalKey(namespace, call.binding.entity) !== undefined) {
          fail('records_invalid', `upsert is not admitted on natural_key entity '${call.binding.entity}'`);
        }
        const id = assertId(call.args.id);
        const expectedVersion = assertSafePositive(call.args.expected_version, 'expected_version');
        const { added } = assertWrittenFor(namespace, call.binding.entity, expectedVersion);
        const existing = rowStmt(call.binding.owner, call.binding.entity, id);
        if (!existing) {
          if (call.args.expected_revision !== undefined) {
            fail('records_conflict', 'upsert insert refuses expected_revision');
          }
          return createRecord({ ...call, args: { id, values: call.args.values } }, namespace, schema);
        }
        if (call.args.expected_revision === undefined) {
          fail('records_conflict', 'upsert existing row requires expected_revision', {
            current_revision: safeNumber(existing.revision, 'revision'),
          });
        }
        const full = normalizeValues(schema, call.binding.entity, call.args.values, 'full');
        const setObject: Record<string, unknown> = {};
        for (const field of entityFor(schema, call.binding.entity).fields) {
          if (field.kind === 'id') continue;
          // A field the recipe cannot know stays as it is; one it knows and leaves out is emptied.
          if ((added[field.key] ?? 0) > expectedVersion && !full.present.has(field.key)) continue;
          setPath(setObject, field.key, wireValue(field, full.physical[field.slot as RecordsSlot]));
        }
        return updateRecord({
          ...call,
          args: {
            id,
            expected_version: expectedVersion,
            expected_revision: call.args.expected_revision,
            set: setObject,
            unset: [],
          },
        }, namespace, schema);
      }
    }
  };

  const reviewAllocations = (binding: RecordsExecutionBinding,
    resources: readonly ReviewedResource[]): ReviewContext['allocations'] => {
    const allocations: ReviewContext['allocations'] = new Map();
    for (const resource of resources) {
      if (resource.kind !== 'records' || resource.precondition.kind !== 'records_absent'
        || resource.precondition.generated_for === undefined) continue;
      let key: unknown;
      try { key = JSON.parse(resource.key); }
      catch { fail('records_conflict', 'The reviewed insert identity is invalid. Request a new review.'); }
      if (Array.isArray(key) && key.length === 4 && typeof key[2] === 'string' && typeof key[3] === 'string'
        && key[0] === binding.owner.publisher && key[1] === binding.owner.pack_slug
        && !allocations.has(resource.precondition.generated_for)) {
        allocations.set(resource.precondition.generated_for, { entity: key[2], id: assertId(key[3]) });
      } else {
        fail('records_conflict', 'The reviewed insert identity is invalid. Request a new review.');
      }
    }
    return allocations;
  };

  const reviewMutation = (binding: RecordsExecutionBinding, args: Record<string, unknown>,
    approved: readonly ReviewedResource[] = [], rebase = false): ReviewedResource[] => {
    if (!['update', 'delete', 'upsert', 'batch'].includes(binding.action)) {
      fail('records_invalid', 'This Records action does not support version-bound review.');
    }
    const previous = mutationReview;
    const context: ReviewContext = { preview: true, rebase, operationIndex: 0,
      allocations: reviewAllocations(binding, approved), notices: [], rows: new Map() };
    const rollback = new Error('rollback Records resource review');
    let resources: ReviewedResource[] = [];
    try {
      mutationReview = context;
      withResourceReview(undefined, () => db.transaction(() => {
        const { namespace, schema } = requireState(binding);
        execute({ binding, args, principal: 'host-resource-review' });
        const bindingHash = resourceReviewHash({ binding, generation: namespace.activation_generation, args });
        resources = [...context.rows].map(([key, row]) => {
          const after = rowStmt(binding.owner, row.entity, row.id);
          const allocation = [...context.allocations].find(([, value]) => value.entity === row.entity && value.id === row.id);
          return {
            kind: 'records', key, label: row.entity + ' ' + row.id, binding: bindingHash,
            version: resourceReviewHash(row.before ? { row: row.before, incarnation: row.incarnation }
              : { absent: true, key, binding: bindingHash }),
            precondition: row.before
              ? { kind: 'records_revision', value: row.before._record.revision, incarnation: row.incarnation! }
              : { kind: 'records_absent', ...(allocation ? { generated_for: allocation[0] } : {}) },
            before: row.before ? friendlyValues(row.before) : {},
            after: after ? friendlyValues(projectRow(after, schema)) : null,
            ...(binding.action === 'batch' ? { changes: row.changes } : {}),
          };
        });
        throw rollback;
      }).immediate());
    } catch (error) {
      if (error !== rollback) throw error;
    } finally { mutationReview = previous; }
    return resources;
  };

  const execute = (call: RecordsExecutionCall): unknown => {
    if (!call || typeof call.principal !== 'string' || call.principal.length === 0) {
      fail('records_unauthorized', 'Records execution requires a derived principal');
    }
    assertJsonTree(call.args, '$.args');
    // A preview is host-only and always rolls back. The actual caller's
    // lease/fence is checked here again before the final write transaction.
    if (!mutationReview?.preview) assertExecutionAdmitted(call);
    const { namespace, schema } = requireState(call.binding, ['create','update','upsert','delete'].includes(call.binding.action));
    if (mutationReview?.rebase && ['update', 'delete', 'upsert'].includes(call.binding.action)) {
      // Batch operations re-enter this same front door. Read each operation's
      // real preceding rehearsal result rather than predicting revisions.
      const existing = rowStmt(call.binding.owner, call.binding.entity, assertId(call.args.id));
      call.args.expected_version = safeNumber(existing?.version ?? call.binding.pack_version, 'row version');
      if (existing) call.args.expected_revision = safeNumber(existing.revision, 'row revision');
      else if (call.binding.action === 'upsert') delete call.args.expected_revision;
    }
    const approved = currentResourceReview();
    if (approved) {
      const notices: RecordsChangeNotice[] = [];
      const result = db.transaction(() => {
        let fresh: ReviewedResource[];
        try { fresh = reviewMutation(call.binding, call.args, approved.resources); }
        catch (error) {
          if (error instanceof RecordsContractError && (error.code === 'records_conflict' || error.code === 'records_not_found')) {
            fail('records_conflict', 'The record changed or was replaced after review. Refresh the data and request a new review.');
          }
          throw error;
        }
        if (resourceReviewHash(fresh) !== resourceReviewHash(approved.resources)) {
          fail('records_conflict', 'The record changed or was replaced after review. Refresh the data and request a new review.');
        }
        const previous = mutationReview;
        let recordsUpdate: RunRecordsUpdate | undefined;
        let recordsEventId: string | undefined;
        mutationReview = { preview: false, operationIndex: 0,
          allocations: reviewAllocations(call.binding, fresh), notices, rows: new Map(),
          ...(call.binding.action === 'update' ? { onUpdate: (effect, eventId) => {
            recordsUpdate = effect;
            recordsEventId = eventId;
          } } : {}),
        };
        try {
          // All initial versions, absence conditions and exact arguments were
          // checked under this write lock. Inner CAS calls remain unchanged;
          // sequential edits to a row now compare to their own prior result.
          const result = withResourceReview(undefined, () => execute(call));
          recordLocalMutation(db, 'records', approved, updateInverse(call, schema, recordsEventId), recordsUpdate);
          return result;
        } finally { mutationReview = previous; }
      }).immediate();
      // A later validator (including the actual watcher's causal budget) can
      // still roll back the batch. Publish only after success, and without
      // lending a callback this approval or its reserved insert identities.
      withLocalMutationScope(undefined, () => withResourceReview(undefined, () => {
        for (const notice of notices) publishChangeNotice(notice);
      }));
      return result;
    }
    const result = dispatch(call, namespace, schema);
    if (mutationReview && call.binding.action !== 'batch') {
      for (const row of mutationReview.rows.values()) {
        const change = row.changes.at(-1);
        if (change?.operation_index !== mutationReview.operationIndex) continue;
        const after = rowStmt(call.binding.owner, row.entity, row.id);
        change.after = after ? friendlyValues(projectRow(after, schema)) : null;
      }
    }
    return result;
  };

  /** Rehearse the inverse under the same lock. An inverse that cannot pass
   * today's normal validators is unavailable; the original write can still
   * succeed. Atomic batches reverse each operation in reverse order, including
   * repeated edits to one row, with new increasing revisions. */
  const updateInverse = (call: RecordsExecutionCall, schema: RecordsSchemaSnapshot,
    recordsEventId?: string): LocalUpdateInverse | undefined => {
    if (!mutationReview || !['update', 'batch'].includes(call.binding.action)) return undefined;
    const changes = [...mutationReview.rows.values()].flatMap(row => row.changes.map(change => ({ row, change })));
    if (!changes.length || changes.some(({ change }) => change.action !== 'update' || !change.before || !change.after)) return undefined;
    const revisions = new Map<string, number>();
    const ops = changes.sort((a, b) => b.change.operation_index - a.change.operation_index).map(({ row, change }) => {
      const current = rowStmt(call.binding.owner, row.entity, row.id)!;
      const key = JSON.stringify([row.entity, row.id]);
      const revision = revisions.get(key) ?? safeNumber(current.revision, 'revision');
      revisions.set(key, revision + 1);
      const set: Record<string, unknown> = {}, unset: string[] = [];
      for (const field of entityFor(schema, row.entity).fields) {
        if (field.kind === 'id') continue;
        const before = recordsPathValue(change.before!, field.key).value;
        const after = recordsPathValue(change.after!, field.key).value;
        if (canonicalJson(before) === canonicalJson(after)) continue;
        if (before === null) unset.push(field.key);
        else setPath(set, field.key, before);
      }
      return { entity: row.entity, action: 'update', args: { id: row.id,
        expected_version: safeNumber(current.version, 'version'), expected_revision: revision, set, unset } };
    });
    const args = call.binding.action === 'batch' ? { ops } : ops[0]!.args;
    try {
      return { kind: 'records', binding: structuredClone(call.binding), args,
        resources: reviewMutation(call.binding, args),
        ...(recordsEventId ? { records_event_id: recordsEventId } : {}) };
    } catch (error) {
      if (error instanceof RecordsContractError) return undefined;
      throw error;
    }
  };

  const ownerBinding = (
    ns: NamespaceRow,
    entity: string,
    action: RecordsExecutionBinding['action'] = 'search',
  ): RecordsExecutionBinding => ({
    kind: 'core.records',
    action,
    entity,
    owner: { publisher: ns.publisher, pack_slug: ns.pack_slug },
    pack_version: ns.version ?? 1,
    storage_schema_hash: ns.storage_schema_hash ?? '',
    declaration_hash: ns.declaration_hash ?? '',
    operation_digest: `owner-control:${ns.activation_generation}`,
  });

  const ownerReadSchema = (owner: RecordsPackRef, entity: string): RecordsSchemaSnapshot | null => {
    assertPackRef(owner);
    const ns = namespaceReadRow(owner);
    if (!ns) return null;
    if (ns.state !== 'ready' && ns.state !== 'orphaned' && ns.state !== 'incoherent') {
      fail('records_not_ready', `namespace is ${ns.state}`);
    }
    const schema = installedSchema(ns);
    entityFor(schema, entity);
    return schema;
  };

  const ownerGet = (owner: RecordsPackRef, entity: string, id: string): RecordsFriendlyRecord | null => {
    const schema = ownerReadSchema(owner, entity);
    if (!schema) return null;
    const row = rowStmt(owner, entity, assertId(id));
    return row ? projectRow(row, schema) : null;
  };

  const ownerInspect = (
    owner: RecordsPackRef,
    entity: string,
    id: string,
    expectedIncarnation?: string,
  ): RecordsOwnerGetResponse => {
    const schema = ownerReadSchema(owner, entity);
    if (!schema) return { record: null, diagnostics: null };
    const row = rowStmt(owner, entity, assertId(id));
    if (!row || (expectedIncarnation !== undefined && row.resource_incarnation !== expectedIncarnation)) {
      return { record: null, diagnostics: null };
    }
    const raw = physicalFromRow(row);
    const rawSlots = Object.fromEntries(SLOT_NAMES.map((slot) => {
      const value = raw[slot];
      return [slot, typeof value === 'bigint' ? value.toString() : value];
    })) as RecordsOwnerRecordDiagnostics['raw_slots'];
    const edges = db.prepare(`SELECT source_kind,source_pk,source_slot,target_kind,target_pk
      FROM ${REVERSE_TABLE}
      WHERE publisher=? AND pack_slug=?
        AND ((source_kind=? AND source_pk=?) OR (target_kind=? AND target_pk=?))
      ORDER BY source_kind,source_pk,source_slot,target_kind,target_pk`)
      .all(owner.publisher, owner.pack_slug, entity, id, entity, id) as Array<{
        source_kind: string;
        source_pk: string;
        source_slot: RecordsSlot;
        target_kind: string;
        target_pk: string;
      }>;
    const impacts = edges.map((edge) => {
      const sourceField = requireValue(
        entityFor(schema, edge.source_kind).fields.find((field) => field.slot === edge.source_slot),
        'records_incoherent',
        'reverse-reference index points at an unknown schema slot',
      );
      if (sourceField.kind !== 'ref') {
        fail('records_incoherent', 'reverse-reference index points at a non-reference schema slot');
      }
      return {
        source_entity: edge.source_kind,
        source_id: edge.source_pk,
        source_field: sourceField.key,
        source_slot: edge.source_slot,
        target_entity: edge.target_kind,
        target_id: edge.target_pk,
      };
    });
    return {
      record: projectRow(row, schema),
      verified_incarnation: row.resource_incarnation,
      diagnostics: {
        raw_slots: rawSlots,
        outgoing: impacts.filter((impact) =>
          impact.source_entity === entity && impact.source_id === id),
        incoming: impacts.filter((impact) =>
          impact.target_entity === entity && impact.target_id === id),
      },
    };
  };

  const exportNamespace = (owner: RecordsPackRef, onlyEntity?: string): RecordsExportEnvelope => {
    const tx = db.transaction(() => {
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state === 'migrating') fail('records_not_ready', 'export waits for migration to finish');
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      if (onlyEntity) entityFor(schema, onlyEntity);
      const entities = onlyEntity ? [onlyEntity] : Object.keys(schema.entities).sort();
      // ⛔ Export is the one read that CANNOT stream: it returns a single
      // digest-signed envelope, so the whole selection is in memory by
      // construction. Streaming it would change the public
      // `RecordsExportEnvelope` contract, so instead it refuses up front on the
      // accounting the namespace already keeps — O(1), no scan — rather than
      // discovering the limit by exhausting the process. A whole-namespace
      // export over budget has a real exit (per entity); a single entity over
      // budget is an honest statement of the envelope's limit.
      const selectedBytes = onlyEntity === undefined
        ? safeNumber(ns.payload_bytes, 'payload_bytes')
        : (db.prepare(`SELECT coalesce(sum(payload_bytes),0) AS b FROM ${ROW_TABLE}
            WHERE publisher=? AND pack_slug=? AND kind=?`)
            .get(owner.publisher, owner.pack_slug, onlyEntity) as { b: number | bigint }).b;
      if (Number(selectedBytes) > RECORDS_MAX_EXPORT_BYTES) {
        fail('records_query_budget',
          `export exceeds the ${RECORDS_MAX_EXPORT_BYTES}-byte envelope budget`
          + (onlyEntity === undefined
            ? '; export one kind at a time instead'
            : `; kind '${onlyEntity}' is too large for a single export envelope`),
          { selected_bytes: Number(selectedBytes), budget_bytes: RECORDS_MAX_EXPORT_BYTES });
      }
      const records: Record<string, RecordsFriendlyRecord[]> = {};
      for (const entity of entities) {
        const stmt = db.prepare(`SELECT * FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? AND kind=? ORDER BY pk`);
        stmt.safeIntegers(true);
        records[entity] = (stmt.all(owner.publisher, owner.pack_slug, entity) as RowShape[])
          .map((row) => projectRow(row, schema));
      }
      const unsigned = {
        format: 'recued.records.v1' as const,
        owner,
        version: ns.version ?? 0,
        activation_generation: ns.activation_generation,
        data_generation: ns.data_generation,
        storage_schema_hash: ns.storage_schema_hash ?? '',
        declaration_hash: ns.declaration_hash ?? '',
        schema,
        records,
        exported_at: now(),
      };
      return { ...unsigned, digest: sha256(canonicalJson(unsigned)) };
    });
    // `.deferred()`: a read-only snapshot, and the longest one there is (every
    // row of a namespace, projected and hashed). Under the realm default
    // (`openDatabase` → BEGIN IMMEDIATE) it would hold the write lock for all of
    // that, so the other process (`recued --mcp`, or the server) could not write
    // until the export finished. A transaction that never writes never upgrades,
    // so deferred cannot fail the way a read-then-write one did.
    return tx.deferred();
  };

  const exportNamespaceCsv = (owner: RecordsPackRef, onlyEntity?: string): RecordsCsvExportEnvelope => {
    const snapshot = exportNamespace(owner, onlyEntity);
    const entities = Object.keys(snapshot.records).sort();
    const qualifiedFields = entities.flatMap((entity) =>
      snapshot.schema.entities[entity]!.fields
        .filter((field) => field.kind !== 'id')
        .map((field) => `${entity}.${field.key}`));
    const headers = [
      'pack_publisher', 'pack_slug', 'pack_version', 'activation_generation',
      'data_generation', 'storage_schema_hash', 'declaration_hash', 'schema_json',
      'kind', 'id', 'record_version', 'record_revision', 'created_at', 'updated_at',
      ...qualifiedFields,
    ];
    const schemaJson = canonicalJson(snapshot.schema);
    const common = [
      snapshot.owner.publisher,
      snapshot.owner.pack_slug,
      snapshot.version,
      snapshot.activation_generation,
      snapshot.data_generation,
      snapshot.storage_schema_hash,
      snapshot.declaration_hash,
      schemaJson,
    ];
    const lines = [headers.map(csvCell).join(',')];
    let emitted = false;
    for (const entity of entities) {
      for (const record of snapshot.records[entity]!) {
        emitted = true;
        const values = qualifiedFields.map((qualified) => {
          const separator = qualified.indexOf('.');
          const qualifiedEntity = qualified.slice(0, separator);
          const field = qualified.slice(separator + 1);
          return qualifiedEntity === entity ? recordsPathValue(record, field).value : undefined;
        });
        lines.push([
          ...common,
          entity,
          record.id,
          record._record.version,
          record._record.revision,
          record._record.created_at,
          record._record.updated_at,
          ...values,
        ].map(csvCell).join(','));
      }
    }
    // A zero-row export still carries the schema/version checkpoint as a valid
    // CSV data row rather than degenerating into an unbound header artifact.
    if (!emitted) {
      lines.push([...common, '', '', '', '', '', '', ...qualifiedFields.map(() => '')]
        .map(csvCell).join(','));
    }
    const unsigned = {
      format: 'recued.records.csv.v1' as const,
      owner: snapshot.owner,
      version: snapshot.version,
      activation_generation: snapshot.activation_generation,
      data_generation: snapshot.data_generation,
      storage_schema_hash: snapshot.storage_schema_hash,
      declaration_hash: snapshot.declaration_hash,
      schema: snapshot.schema,
      csv: `${lines.join('\r\n')}\r\n`,
      exported_at: snapshot.exported_at,
    };
    return { ...unsigned, digest: sha256(canonicalJson(unsigned)) };
  };

  const eventPointer = (row: Record<string, unknown>): RecordsEventPointer => ({
    event_id: row.event_id as string,
    type: row.event_type as RecordsEventPointer['type'],
    owner: { publisher: row.publisher as string, pack_slug: row.pack_slug as string },
    entity: row.kind as string,
    id: row.pk as string,
    revision: Number(row.event_revision),
    changed_fields: JSON.parse(row.changed_fields_json as string) as string[],
    activation_generation: Number(row.activation_generation),
    subscriber_digest: row.subscriber_digest as string,
    cause: row.cause as RecordsMutationCause,
    created_at: Number(row.created_at),
  });

  type DeliveryRow = {
    event_id: string;
    binding_digest: string;
    recipe_id: string;
    status: RecordsOutboxStatus;
    retry_count: number;
    last_outcome: RecordsWatcherAttempt['outcome'] | null;
    last_run_id: string | null;
    error?: string | null;
  };
  const readDeliveryRows = (eventIds: readonly string[], diagnostics = false): Map<string, DeliveryRow[]> => {
    const byEvent = new Map<string, DeliveryRow[]>();
    if (eventIds.length === 0) return byEvent;
    const placeholders = eventIds.map(() => '?').join(',');
    const deliveries = db.prepare(`SELECT event_id,binding_digest,recipe_id,status,retry_count,last_outcome,last_run_id${diagnostics ? ',error' : ''}
      FROM ${OUTBOX_DELIVERY_TABLE} WHERE event_id IN (${placeholders}) ORDER BY event_id,binding_digest`)
      .all(...eventIds) as DeliveryRow[];
    for (const row of deliveries) {
      const previous = byEvent.get(row.event_id);
      if (previous) previous.push(row);
      else byEvent.set(row.event_id, [row]);
    }
    return byEvent;
  };
  const triggeredRun = (row: DeliveryRow): RecordsTriggeredRun => ({
    recipe_id: row.recipe_id,
    status: row.status,
    ...(row.last_outcome === null ? {} : { last_attempt: {
      outcome: row.last_outcome, ...(row.last_run_id === null ? {} : { run_id: row.last_run_id }),
    } }),
  });

  const changeRows = (page: Record<string, unknown>[]): RecordsChange[] => {
    const deliveries = readDeliveryRows(page.map(row => row.event_id as string));
    return page.map(row => {
      const event = eventPointer(row);
      const watchers = deliveries.get(event.event_id);
      return watchers ? { ...event, triggered_runs: watchers.map(triggeredRun) } : event;
    });
  };

  /** P2/F2 change review — a bounded keyset page of this pack's change history.
   *
   *  🔑 THE CHANGE LOG ALREADY EXISTED; THIS ONLY READS IT. Every non-suppressed
   *  mutation enqueues an outbox row carrying `changed_fields`, delivered rows are
   *  never pruned (the quota counts `status='pending'` only, and the single DELETE
   *  is pack uninstall), so the field-level history is durable and complete
   *  without one byte of new storage.
   *
   *  ⛔ NOT `getOutboxOverview`, which is a DELIVERY diagnostic: it orders by
   *  status priority (pending first) to surface a stuck queue. History pages
   *  by date and includes retained watcher outcomes for the events on that page.
   *
   *  ⚠ `SUPPRESSED_CAUSES` (`migration` / `retention` / `uninstall_purge`
   *  / `owner_bulk_delete` / `owner_import_undo`) omit watcher events, so they are invisible here. That is right
   *  for a review feed — they are housekeeping, not something the owner changed —
   *  but it does mean this is NOT an audit trail and must never be described as one. */
  const listChanges = (query: RecordsChangeQuery, reviewViewId?: string): RecordsChangeFeed => {
    const owner = query.owner;
    assertPackRef(owner);
    requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
    const limit = query.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      fail('records_invalid', 'records change limit must be an integer in 1..500');
    }
    // ⛔ THE HANDLER CASTS, SO THIS IS THE ONLY VALIDATOR. `records-rpc-handler`
    // does `requireObject(args, …) as unknown as RecordsChangeQuery` — the house
    // pattern — which means every field below arrives UNCHECKED off the wire and
    // the TYPES here are a claim about callers, not a guarantee about input.
    // `?.` rather than a property read: `after: null` typechecks nowhere and
    // arrives anyway, and `null.at` is a raw TypeError, not a 400.
    const after = query.after;
    if (after !== undefined) {
      const at: unknown = after?.at;
      const eventId: unknown = after?.event_id;
      if (!Number.isSafeInteger(at) || (at as number) < 0
        || typeof eventId !== 'string' || eventId.length === 0) {
        fail('records_invalid', 'records change cursor is invalid');
      }
    }
    if (query.entity !== undefined && typeof query.entity !== 'string') {
      // better-sqlite3 THROWS on binding an object/array, so an unguarded
      // `entity` is a 500 where the caller deserves a 400.
      fail('records_invalid', 'records change entity must be a string');
    }
    const where = ['publisher=?', 'pack_slug=?'];
    const params: Array<string | number> = [owner.publisher, owner.pack_slug];
    if (after !== undefined) {
      where.push('(created_at > ? OR (created_at = ? AND event_id > ?))');
      params.push(after.at, after.at, after.event_id);
    }
    if (query.entity !== undefined) {
      where.push('kind=?');
      params.push(query.entity);
    }
    if (reviewViewId !== undefined) {
      where.push(`NOT EXISTS (SELECT 1 FROM saved_records_view_reviews AS reviewed
        WHERE reviewed.view_id=? AND reviewed.event_id=${OUTBOX_TABLE}.event_id)`);
      params.push(reviewViewId);
    }
    // One row PAST the limit, so `has_more` is a fact rather than the inference
    // "the page came back full" (which is wrong exactly when the last page is
    // exactly `limit` long, and sends the reader round again for nothing).
    params.push(limit + 1);
    const rows = db.prepare(`SELECT * FROM ${OUTBOX_TABLE}
      WHERE ${where.join(' AND ')}
      ORDER BY created_at, event_id LIMIT ?`).all(...params) as Array<Record<string, unknown>>;
    const has_more = rows.length > limit;
    const page = has_more ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      changes: changeRows(page),
      ...(last === undefined ? {} : {
        next: { at: Number(last.created_at), event_id: last.event_id as string },
      }),
      has_more,
    };
  };

  const listRecordHistory = db.transaction((query: RecordsHistoryRequest): RecordsHistoryPage => {
    const { owner, entity, expected_incarnation, before_revision, limit = 30 } = query;
    const id = assertId(query.id);
    if (typeof entity !== 'string' || !isRecordsRowIncarnation(expected_incarnation)) {
      return fail('records_invalid', 'Open a record before viewing its change history.');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || (before_revision !== undefined && (!Number.isSafeInteger(before_revision) || before_revision < 0))) {
      return fail('records_invalid', 'Invalid Records history page.');
    }
    if (!ownerReadSchema(owner, entity) || rowStmt(owner, entity, id)?.resource_incarnation !== expected_incarnation) {
      return fail('records_conflict', 'This record was removed or replaced. Reopen it to view its history.');
    }
    // Revisions increase within this incarnation, including across a trash restore.
    // They order updates even when several writes share a clock tick.
    const bound = before_revision === undefined ? '' : ' AND event_revision<?';
    const revisions = before_revision === undefined ? [] : [before_revision];
    const rows = db.prepare(`SELECT * FROM ${OUTBOX_TABLE}
      WHERE record_incarnation=? AND publisher=? AND pack_slug=? AND kind=? AND pk=?${bound}
      ORDER BY event_revision DESC LIMIT ?`)
      .all(expected_incarnation, owner.publisher, owner.pack_slug, entity, id, ...revisions, limit + 1) as Array<Record<string, unknown>>;
    const page = rows.slice(0, limit);
    return {
      changes: changeRows(page),
      ...(rows.length > limit ? { next_before_revision: Number(page[limit - 1]!.event_revision) } : {}),
    };
  });

  const getOutboxOverview = (
    owner: RecordsPackRef,
    status?: RecordsOutboxStatus,
    limit = 100,
  ): RecordsOutboxOverview => {
    assertPackRef(owner);
    requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
    if (status !== undefined && !['pending', 'delivered', 'dead_letter'].includes(status)) {
      fail('records_invalid', 'outbox status is invalid');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      fail('records_invalid', 'outbox diagnostic limit must be an integer in 1..500');
    }
    const counts = db.prepare(`SELECT
      sum(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
      sum(CASE WHEN status='delivered' THEN 1 ELSE 0 END) AS delivered,
      sum(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead_letter,
      coalesce(sum(retry_count),0) AS total_retries,
      min(CASE WHEN status='pending' THEN created_at END) AS oldest_pending_at
      FROM ${OUTBOX_TABLE} WHERE publisher=? AND pack_slug=?`)
      .get(owner.publisher, owner.pack_slug) as {
        pending: number | null;
        delivered: number | null;
        dead_letter: number | null;
        total_retries: number;
        oldest_pending_at: number | null;
      };
    const whereStatus = status === undefined ? '' : ' AND o.status=?';
    const params: Array<string | number> = status === undefined
      ? [owner.publisher, owner.pack_slug, limit]
      : [owner.publisher, owner.pack_slug, status, limit];
    const eventRows = db.prepare(`SELECT o.* FROM ${OUTBOX_TABLE} o
      WHERE o.publisher=? AND o.pack_slug=?${whereStatus}
      ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'dead_letter' THEN 1 ELSE 2 END,
        o.created_at,o.event_id LIMIT ?`).all(...params) as Array<Record<string, unknown>>;
    const deliveries = readDeliveryRows(eventRows.map(row => row.event_id as string), true);
    const oldestPendingAt = counts.oldest_pending_at ?? undefined;
    return {
      pending: counts.pending ?? 0,
      delivered: counts.delivered ?? 0,
      dead_letter: counts.dead_letter ?? 0,
      total_retries: counts.total_retries,
      ...(oldestPendingAt === undefined ? {} : {
        oldest_pending_at: oldestPendingAt,
        oldest_pending_age_ms: Math.max(0, now() - oldestPendingAt),
      }),
      events: eventRows.map((row) => ({
        event: eventPointer(row),
        status: row.status as RecordsOutboxStatus,
        retry_count: Number(row.retry_count),
        ...(typeof row.error === 'string' ? { error: row.error } : {}),
        deliveries: (deliveries.get(row.event_id as string) ?? []).map(delivery => ({
          ...triggeredRun(delivery),
          binding_digest: delivery.binding_digest,
          retry_count: delivery.retry_count,
          ...(typeof delivery.error === 'string' ? { error: delivery.error } : {}),
        })),
      })),
    };
  };

  const retireOutboxEvent = (
    owner: RecordsPackRef,
    eventId: string,
    confirmation: string,
  ): boolean => {
    assertPackRef(owner);
    if (!eventId || confirmation !== eventId) {
      fail('records_invalid', 'event retirement confirmation must equal the exact event id');
    }
    return db.transaction(() => {
      const row = requireValue(db.prepare(`SELECT publisher,pack_slug,status FROM ${OUTBOX_TABLE}
        WHERE event_id=?`).get(eventId) as {
          publisher: string;
          pack_slug: string;
          status: RecordsOutboxStatus;
        } | undefined, 'records_not_found', 'Records event was not found in that namespace');
      if (row.publisher !== owner.publisher || row.pack_slug !== owner.pack_slug) {
        fail('records_not_found', 'Records event was not found in that namespace');
      }
      if (row.status === 'dead_letter') return true;
      if (row.status !== 'pending') fail('records_conflict', 'only a pending event can be retired');
      const reason = 'owner explicitly retired pending Records event';
      db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE} SET status='dead_letter',error=?
        WHERE event_id=? AND status='pending'`).run(reason, eventId);
      const changed = db.prepare(`UPDATE ${OUTBOX_TABLE} SET status='dead_letter',error=?,delivered_at=?
        WHERE event_id=? AND status='pending'`).run(reason, now(), eventId);
      if (changed.changes !== 1) fail('records_conflict', 'Records event changed during retirement');
      decrementOutboxAccounting(owner, now());
      return true;
    })();
  };

  const purgeNamespaceRows = (
    owner: RecordsPackRef,
    confirmation: string,
    requireOrphaned: boolean,
  ): { rows_deleted: number; events_deleted: number } => {
    assertPackRef(owner);
    if (confirmation !== `${owner.publisher}/${owner.pack_slug}`) {
      fail('records_invalid', 'purge confirmation must equal the full pack reference');
    }
    const ns = namespaceRow(owner);
    if (!ns) return { rows_deleted: 0, events_deleted: 0 };
    if (ns.state === 'migrating') fail('records_not_ready', 'cannot purge an in-progress migration');
    if (requireOrphaned && ns.state !== 'orphaned') {
      fail('records_not_ready', 'owner bulk purge requires an orphaned namespace; uninstall the pack first');
    }
    return db.transaction(() => {
      // Recheck in the same write transaction so a concurrent reattachment
      // cannot turn an approved orphan purge into installed-code data loss.
      const current = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (requireOrphaned && current.state !== 'orphaned') {
        fail('records_conflict', 'Records namespace changed before purge');
      }
      db.prepare(`DELETE FROM ${REVERSE_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      const rows = db.prepare(`DELETE FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug).changes;
      const events = db.prepare(`DELETE FROM ${OUTBOX_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug).changes;
      db.prepare(`DELETE FROM ${RETENTION_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      dropCursors(owner);
      db.prepare(`DELETE FROM ${RECEIPT_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      db.prepare(`DELETE FROM ${MIGRATION_STEP_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      db.prepare(`DELETE FROM ${MIGRATION_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      importUndo?.forget(owner);
      trash?.forget(owner);
      related.forgetNamespace(owner);
      if (isBillableHours(owner)) retainerLedger.clear();
      options.runLedger?.forgetPack(owner);
      db.prepare(`DELETE FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`).run(owner.publisher, owner.pack_slug);
      return { rows_deleted: rows, events_deleted: events };
    })();
  };

  const acquireExecutionLease = (
    input: RecordsExecutionLeaseInput,
  ): RecordsExecutionLease => {
    if (!input || typeof input.lease_id !== 'string' || input.lease_id.length === 0
      || typeof input.recipe_id !== 'string' || input.recipe_id.length === 0
      || typeof input.caller_pack !== 'string' || input.caller_pack.length === 0) {
      fail('records_invalid', 'Records execution lease requires a run, recipe, and caller-pack identity');
    }
    if (!Array.isArray(input.targets) || input.targets.length === 0) {
      fail('records_invalid', 'Records execution lease requires at least one namespace target');
    }
    if (activeLeases.has(input.lease_id)) {
      fail('records_conflict', `Records execution lease '${input.lease_id}' is already active`);
    }
    const targets = new Map<string, number>();
    for (const target of input.targets) {
      const { namespace } = requireState(target.binding);
      const key = namespaceKey(target.binding.owner);
      if (namespaceFences.has(key)) {
        fail(
          'records_not_ready',
          `Records namespace '${target.binding.owner.publisher}/${target.binding.owner.pack_slug}' is fenced`,
          undefined,
          true,
        );
      }
      const prior = targets.get(key);
      if (prior !== undefined && prior !== namespace.activation_generation) {
        fail('records_conflict', 'one run resolved conflicting Records activation generations');
      }
      targets.set(key, namespace.activation_generation);
    }
    activeLeases.set(input.lease_id, {
      lease_id: input.lease_id,
      recipe_id: input.recipe_id,
      caller_pack: input.caller_pack,
      targets,
    });
    let released = false;
    return {
      lease_id: input.lease_id,
      release() {
        if (released) return;
        released = true;
        const lease = activeLeases.get(input.lease_id);
        if (!lease) return;
        activeLeases.delete(input.lease_id);
        for (const key of lease.targets.keys()) signalQuiescence(key);
      },
    };
  };

  const fenceNamespace = (input: RecordsNamespaceFenceInput): RecordsNamespaceFence => {
    assertPackRef(input.owner);
    assertSafeNonNegative(input.expected_activation_generation, 'expected activation generation');
    const ns = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
    if (ns.state !== 'ready' && ns.state !== 'orphaned') {
      fail(ns.state === 'incoherent' ? 'records_incoherent' : 'records_not_ready', `cannot fence namespace in state '${ns.state}'`);
    }
    if (ns.activation_generation !== input.expected_activation_generation) {
      fail('records_conflict', 'Records namespace activation changed before its execution fence');
    }
    const key = namespaceKey(input.owner);
    if (namespaceFences.has(key)) fail('records_conflict', 'Records namespace is already fenced');
    const fence: RecordsNamespaceFence = {
      fence_id: `records-fence:${randomUUID()}`,
      owner: { ...input.owner },
      activation_generation: ns.activation_generation,
    };
    namespaceFences.set(key, fence);
    return fence;
  };

  const waitForNamespaceQuiescence = async (
    input: RecordsNamespaceQuiescenceInput,
  ): Promise<RecordsNamespaceQuiescenceResult> => {
    if (!Number.isSafeInteger(input.timeout_ms) || input.timeout_ms < 0 || input.timeout_ms > 120_000) {
      fail('records_invalid', 'Records quiescence timeout must be an integer in 0..120000ms');
    }
    const key = namespaceKey(input.owner);
    const deadline = Date.now() + input.timeout_ms;
    for (;;) {
      const fence = namespaceFences.get(key);
      if (!fence || fence.fence_id !== input.fence_id
        || fence.activation_generation !== input.activation_generation) {
        fail('records_conflict', 'Records namespace quiescence fence is stale');
      }
      const blockers = blockersFor(input.owner, input.activation_generation);
      if (blockers.length === 0) return { drained: true, blockers: [] };
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { drained: false, blockers };
      await new Promise<void>((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout>;
        const wake = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          quiescenceWaiters.get(key)?.delete(wake);
          resolve();
        };
        const waiters = quiescenceWaiters.get(key) ?? new Set<() => void>();
        waiters.add(wake);
        quiescenceWaiters.set(key, waiters);
        timer = setTimeout(wake, remaining);
      });
    }
  };

  const releaseNamespaceFence = (fence: RecordsNamespaceFence): void => {
    const key = namespaceKey(fence.owner);
    const current = namespaceFences.get(key);
    if (!current || current.fence_id !== fence.fence_id) return;
    namespaceFences.delete(key);
    signalQuiescence(key);
  };

  const assertUpdateReviewFence = (fence: RecordsUpdateReviewFence): void => {
    assertPackRef(fence.owner);
    const namespace = namespaceRow(fence.owner);
    if (namespace === undefined) {
      fail('records_conflict', 'Records update review namespace no longer exists');
    }
    const retentionRows = db.prepare(`SELECT kind,policy_json FROM ${RETENTION_TABLE}
      WHERE publisher=? AND pack_slug=? ORDER BY kind`)
      .all(fence.owner.publisher, fence.owner.pack_slug) as Array<{
        kind: string;
        policy_json: string;
      }>;
    const retention = Object.fromEntries(retentionRows.map((row) => [
      row.kind,
      JSON.parse(row.policy_json) as RecordsRetentionPolicy,
    ]));
    if (
      recordsNamespaceReviewDigest(summary(namespace!)) !== fence.current_snapshot_digest
      || recordsOwnerPolicyDigest({ retention, global_quota: globalQuota() }) !== fence.owner_policy_digest
    ) {
      fail('records_conflict', 'Records update review became stale');
    }
  };

  const countActiveExecutionLeases = (owner: RecordsPackRef): number => {
    assertPackRef(owner);
    const key = namespaceKey(owner);
    let count = 0;
    for (const lease of activeLeases.values()) {
      if (lease.targets.has(key)) count += 1;
    }
    return count;
  };

  const finishEventWhenTargetsTerminal = (eventId: string): void => {
    const event = db.prepare(`SELECT publisher,pack_slug,status FROM ${OUTBOX_TABLE} WHERE event_id=?`)
      .get(eventId) as { publisher: string; pack_slug: string; status: string } | undefined;
    if (!event || event.status !== 'pending') return;
    const targets = db.prepare(`SELECT
      count(*) AS total,
      sum(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
      sum(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead
      FROM ${OUTBOX_DELIVERY_TABLE} WHERE event_id=?`)
      .get(eventId) as { total: number; pending: number | null; dead: number | null };
    if ((targets.pending ?? 0) > 0) return;
    const status = (targets.dead ?? 0) > 0 ? 'dead_letter' : 'delivered';
    const changed = db.prepare(`UPDATE ${OUTBOX_TABLE} SET status=?,delivered_at=?,
      error=CASE WHEN ?='dead_letter' THEN 'one or more watcher targets dead-lettered' ELSE error END
      WHERE event_id=? AND status='pending'`)
      .run(status, now(), status, eventId);
    if (changed.changes === 1) {
      decrementOutboxAccounting({
        publisher: event.publisher,
        pack_slug: event.pack_slug,
      }, now());
    }
  };

  // One pass at construction, so a server that stops paging entirely converges to
  // empty instead of holding whatever the last session left behind.
  sweepCursors();

  const recordLabel = (fields: readonly RecordsFieldSnapshot[], row: RowShape): string | undefined => {
    const texts = new Map(fields.filter(field => field.kind === 'string').map(field => [field.key, field]));
    // A record with a name in it (`client_name`) is known by that, not by the first text it happens to hold.
    const { naming, rest } = recordNameFields([...texts.keys()]);
    return [...naming, ...rest].map(key => row[texts.get(key)!.slot as RecordsSlot])
      .find((value): value is string => typeof value === 'string' && !!value.trim())?.trim().slice(0, 160);
  };

  const fieldEditChanged = (id: string): never =>
    fail('records_conflict', `Record “${id}” changed or is unavailable. Review your selection again.`, { id });

  const planFieldEdit = (
    { owner, entity, field: key, value }: Omit<RecordsFieldEditReviewRequest, 'record_ids'>,
    recordIds: readonly string[],
  ) => {
    assertPackRef(owner);
    assertOwnerMutationNotFenced(owner);
    if (!Array.isArray(recordIds) || recordIds.length < 1 || recordIds.length > RECORDS_RECIPE_BATCH_MAX
      || new Set(recordIds).size !== recordIds.length) {
      fail('records_invalid', `Select up to ${RECORDS_RECIPE_BATCH_MAX} distinct records to edit.`);
    }
    if (typeof value !== 'string' || !value.trim()) fail('records_invalid', 'Enter a value for the selected field.');
    const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
    if (ns.state !== 'ready') fail('records_not_ready', 'The selected pack must be ready to edit records.');
    const schema = installedSchema(ns);
    const fields = entityFor(schema, entity).fields;
    const field = fields.find(candidate => candidate.key === key && candidate.owner_editable === true && candidate.kind === 'string');
    const binding = installedOperations(ns).bindings.find(candidate => candidate.entity === entity && candidate.action === 'update');
    if (!field || !binding || immutableFields(ns, entity).has(key)) {
      return fail('records_unauthorized', 'The installed pack has not enabled owner editing for this field.');
    }
    normalizeField(field, value);
    const stamp = [ns.activation_generation, binding, key];
    const set: Record<string, unknown> = {};
    setPath(set, key, value);
    const rows = recordIds.map(selected => {
      const id = assertId(selected);
      const row = rowStmt(owner, entity, id) ?? fieldEditChanged(id);
      assertRowCoherent(ns, row);
      const version = safeNumber(row.version, 'version');
      const revision = safeNumber(row.revision, 'revision');
      const before = row[field.slot as RecordsSlot] as string | null;
      return {
        version, revision,
        summary: { id, label: recordLabel(fields, row) ?? id, before,
          revision: resourceReviewHash([stamp, id, row.resource_incarnation, version, revision]) },
      };
    });
    const review: RecordsFieldEditReview = { field: key, value, rows: rows.map(row => row.summary),
      revision: resourceReviewHash([stamp, value, rows.map(row => [row.summary.id, row.summary.revision])]) };
    return { binding, set, review, rows };
  };

  const reviewFieldEdit = db.transaction((input: RecordsFieldEditReviewRequest): RecordsFieldEditReview =>
    planFieldEdit(input, input.record_ids).review);
  const fieldEditReceipt = db.prepare<[string, string, string], { input_hash: string; changed: number; unchanged: number }>(
    `SELECT input_hash, changed, unchanged FROM ${FIELD_EDIT_RECEIPT_TABLE} WHERE publisher=? AND pack_slug=? AND request_id=?`);
  const saveFieldEditReceipt = db.prepare(`INSERT INTO ${FIELD_EDIT_RECEIPT_TABLE}
    (publisher, pack_slug, request_id, input_hash, changed, unchanged) VALUES (?,?,?,?,?,?)`);
  const applyFieldEdit = (input: RecordsFieldEditApplyRequest): RecordsFieldEditResult => {
    const { owner, entity, field, value, request_id, review_revision, rows } = input;
    assertPackRef(owner);
    const isRevision = (revision: unknown): revision is string => typeof revision === 'string' && /^[a-f0-9]{64}$/u.test(revision);
    if (typeof entity !== 'string' || typeof field !== 'string' || typeof value !== 'string'
      || bytes(value) > RECORDS_MAX_INDEXED_STRING_BYTES || typeof request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,128}$/u.test(request_id)
      || !isRevision(review_revision) || !Array.isArray(rows) || !rows.length || rows.length > RECORDS_RECIPE_BATCH_MAX
      || rows.some(row => !row || typeof row.id !== 'string' || !isRevision(row.revision))) {
      fail('records_invalid', 'Review the selected records before applying the edit.');
    }
    const ids = rows.map(row => assertId(row.id));
    const hash = resourceReviewHash([owner, entity, field, value, review_revision, rows.map(row => [row.id, row.revision])]);
    return commitLocalTransaction(db, () => {
      const prior = fieldEditReceipt.get(owner.publisher, owner.pack_slug, request_id);
      if (prior) {
        if (prior.input_hash !== hash) fail('records_conflict', 'This request already saved a different edit.');
        return { request_id, changed: prior.changed, unchanged: prior.unchanged };
      }
      const plan = planFieldEdit(input, ids);
      plan.rows.forEach((row, index) => {
        if (row.summary.revision !== rows[index]!.revision) fieldEditChanged(row.summary.id);
      });
      if (plan.review.revision !== review_revision) fail('records_conflict', 'The reviewed edit changed. Review the selection again.');
      let changed = 0;
      for (const row of plan.rows) {
        if (row.summary.before === value) continue;
        execute({ binding: plan.binding, principal: 'user_self', cause: 'owner_field_edit', args: {
          id: row.summary.id, set: plan.set, expected_version: row.version, expected_revision: row.revision,
        } });
        changed++;
      }
      const unchanged = rows.length - changed;
      saveFieldEditReceipt.run(owner.publisher, owner.pack_slug, request_id, hash, changed, unchanged);
      return { request_id, changed, unchanged };
    });
  };

  const related = createRecordsRelated(db, {
    now,
    read(ref) {
      assertPackRef(ref.owner);
      const namespace = namespaceReadRow(ref.owner);
      if (namespace?.state !== 'ready') return null;
      const schema = installedSchema(namespace);
      const definition = schema.entities[ref.entity];
      if (!Object.hasOwn(schema.entities, ref.entity) || !definition) return null;
      const row = rowStmt(ref.owner, ref.entity, assertId(ref.id));
      if (row?.resource_incarnation !== ref.expected_incarnation) return null;
      return { label: recordLabel(definition.fields.filter(field => field.privacy === undefined), row) ?? ref.id };
    },
  });

  const readyTrashNamespace = (target: RecordsTrashScope) => {
    assertOwnerMutationNotFenced(target.owner);
    const namespace = requireValue(namespaceRow(target.owner), 'records_not_found', 'Records namespace was not found');
    if (namespace.state !== 'ready') fail('records_not_ready', 'The Records pack needs to be ready before changing Recently deleted.');
    const schema = installedSchema(namespace);
    const entity = entityFor(schema, target.entity);
    return { namespace, schema, entity };
  };

  const readTaskTimeProject: RecordsStore['readTaskTimeProject'] = (entryId, incarnation) =>
    db.prepare<[string, string], Omit<TaskTimeProjectAttribution, 'entry_id'>>(`
      SELECT task_id,task_created_at,project_id,project_created_at FROM ${TASK_TIME_PROJECT_TABLE}
      WHERE entry_id=? AND entry_incarnation=?
    `).get(entryId, incarnation);

  const recoverableRow = {
    take(input: RecordsTrashMoveRequest, cause: RecordsMutationCause = 'owner_trash'): RecordsTrashSnapshot {
      const { owner, entity, id } = input;
      const { namespace, schema, entity: definition } = readyTrashNamespace(input);
      const current = requireValue(rowStmt(owner, entity, assertId(id)), 'records_not_found', 'This record no longer exists.');
      if (current.resource_incarnation !== input.expected_incarnation) {
        fail('records_conflict', 'This record was replaced. Refresh Records before deleting it.');
      }
      const physical = physicalFromRow(current);
      const values: Record<string, unknown> = {};
      const populated_fields = definition.fields.flatMap(field => {
        if (field.kind === 'id') return [];
        const value = physical[field.slot as RecordsSlot];
        if (value === null) return [];
        setPath(values, field.key, wireValue(field, value));
        return [{ key: field.key, kind: field.kind }];
      });
      const references = SLOT_NAMES.filter(slot => slot.startsWith('r')).flatMap(slot => {
        const value = physical[slot];
        if (value === null) return [];
        const ref = canonicalRef(value);
        if (ref.kind === entity && ref.id === id) return [];
        const target = requireValue(rowStmt(owner, ref.kind, ref.id), 'records_incoherent', 'A record this row links to is missing.');
        return [{ kind: ref.kind, id: ref.id, incarnation: target.resource_incarnation }];
      });
      const task_time = owner.publisher === BILLABLE_HOURS_OWNER.publisher && owner.pack_slug === BILLABLE_HOURS_OWNER.pack_slug
        && entity === 'entry' ? readTaskTimeProject(id, current.resource_incarnation) : undefined;
      deleteRecord({
        binding: ownerBinding(namespace, entity, 'delete'), args: { id,
          expected_version: input.expected_version, expected_revision: input.expected_revision },
        principal: 'user_self', cause,
      }, schema, true, input.expected_incarnation);
      publishChangeNotice({ owner, entity, id, op: 'delete' });
      return {
        label: recordLabel(definition.fields, current), values, populated_fields, references,
        created_at: safeNumber(current.created_at, 'created_at'), created_by: current.created_by,
        ...(task_time ? { task_time } : {}),
      };
    },
    restore(target: RecordsTrashScope, saved: Pick<ImportUndoStamp, 'incarnation' | 'revision'> & { id: string },
      snapshot: RecordsTrashSnapshot) {
      const { owner, entity } = target;
      const { id, incarnation, revision } = saved;
      const { namespace, schema, entity: definition } = readyTrashNamespace(target);
      if (rowStmt(owner, entity, id)) fail('records_conflict', `A record with ID '${id}' already exists.`);
      if (snapshot.populated_fields.some(field => !definition.fields.some(next => next.key === field.key && next.kind === field.kind))) {
        fail('records_conflict', 'The table changed and can no longer accept the saved values.');
      }
      const naturalKey = declaredNaturalKey(namespace, entity);
      if (naturalKey && naturalId({ entity, natural_key: naturalKey }, schema, snapshot.values) !== id) {
        fail('records_conflict', 'The table now assigns a different ID to this record.');
      }
      const { physical } = normalizeValues(schema, entity, snapshot.values, 'full');
      for (const ref of snapshot.references) {
        if (rowStmt(owner, ref.kind, ref.id)?.resource_incarnation !== ref.incarnation) {
          fail('records_conflict', `The linked record '${ref.kind}/${ref.id}' was removed or replaced.`);
        }
      }
      assertRetainerTimeWrite(owner, entity, schema, physical);
      validateReferences(owner, entity, id, physical);
      const payload = logicalPayloadBytes(id, physical);
      reserveMutation(namespace, 1, payload, false);
      const stamp = now();
      insertRow(owner, entity, id, namespace.version!, 'user_self', physical, payload, stamp);
      // A restore keeps saved links to this lifetime valid. Advance past the
      // deletion revision so stale writes and prior approvals cannot match.
      db.prepare(`UPDATE ${ROW_TABLE} SET created_at=?,created_by=?,resource_incarnation=?,revision=?
        WHERE publisher=? AND pack_slug=? AND kind=? AND pk=?`)
        .run(snapshot.created_at, snapshot.created_by, incarnation, revision + 2, owner.publisher, owner.pack_slug, entity, id);
      if (snapshot.task_time) {
        const time = snapshot.task_time;
        db.prepare(`INSERT INTO ${TASK_TIME_PROJECT_TABLE}
          (entry_id,entry_incarnation,task_id,task_created_at,project_id,project_created_at) VALUES (?,?,?,?,?,?)`)
          .run(id, incarnation, time.task_id, time.task_created_at, time.project_id, time.project_created_at);
      }
      replaceReverseRefs(owner, entity, id, physical);
      updateAccounting(owner, 1, payload, 0, stamp);
      publishChangeNotice({ owner, entity, id, op: 'insert' });
    },
  };
  const trash = options.importUndoCodec ? createRecordsTrash<RecordsTrashSnapshot>(db, {
    codec: options.importUndoCodec, now, ...recoverableRow,
    checkRestored(target, { id, incarnation, revision }) {
      const current = rowStmt(target.owner, target.entity, id);
      if (current?.resource_incarnation !== incarnation || safeNumber(current.revision, 'revision') < revision + 2) {
        fail('records_conflict', 'This record was restored earlier and has since been removed or replaced.');
      }
    },
  }) : undefined;

  if (trash) related.trackDiscardedTrash();

  type MergeReference = RecordsTrashSnapshot['references'][number];
  type MergeValue = { key: string; value: unknown; reference?: MergeReference };
  type MergeUpdate = { entity: string; id: string; after: ImportUndoStamp; values: MergeValue[] };
  interface MergeSnapshot {
    scope_revision: string;
    keeper: { id: string; after: ImportUndoStamp };
    duplicate: { id: string; stamp: ImportUndoStamp; row: RecordsTrashSnapshot };
    updates: MergeUpdate[];
    links_before: RecordsRelatedLinkRow[];
    links_after: RecordsRelatedLinkRow[];
  }
  const duplicateReceipts = options.importUndoCodec
    ? createRecordsDuplicateReceipts<MergeSnapshot>(db, options.importUndoCodec, now) : undefined;
  const mergeCause: RecordsMutationCause = 'owner_duplicate_merge';
  const mergeChanged = (): never => fail('records_conflict', 'The records or their links changed. Review the current details again.');
  const matchFields = (fields: RecordsFieldSnapshot[]) => fields.filter(field => field.privacy === undefined
    && ['string', 'number', 'decimal', 'date', 'datetime'].includes(field.kind) && SLOT_SET.has(field.slot));
  const mergeLabel = (fields: RecordsFieldSnapshot[], row: RowShape) =>
    recordLabel(fields.filter(field => field.privacy === undefined), row) ?? row.pk;
  const mergeRow = (fields: RecordsFieldSnapshot[], row: RowShape): RecordsDuplicateRow =>
    ({ id: row.pk, incarnation: row.resource_incarnation, label: mergeLabel(fields, row) });
  const updateBinding = (ns: NamespaceRow, entity: string) =>
    installedOperations(ns).bindings.find(bind => bind.entity === entity && bind.action === 'update');

  const duplicateScope = ({ owner, entity }: RecordsDuplicateScope) => {
    const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
    if (ns.state !== 'ready') fail('records_not_ready', 'Choose a ready Records table.');
    const schema = installedSchema(ns);
    const fields = entityFor(schema, entity).fields;
    if (!updateBinding(ns, entity) || !matchFields(fields).length) {
      fail('records_unauthorized', 'This table needs an installed update operation and a matchable field to review duplicates.');
    }
    return { ns, schema, fields, revision: resourceReviewHash([owner, entity, ns.version, ns.activation_generation,
      ns.storage_schema_hash, ns.declaration_hash]) };
  };
  const duplicateMatchField = (fields: RecordsFieldSnapshot[], key: string) =>
    matchFields(fields).find(field => field.key === key) ?? fail('records_invalid', 'Choose a stored field to match.');
  const searchOffset = (value = 0) => {
    if (!Number.isSafeInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER - 100) {
      fail('records_invalid', 'Choose a valid duplicate review page.');
    }
    return value;
  };

  const listDuplicates = db.transaction((input: RecordsDuplicateListRequest): RecordsDuplicateList => {
    const { owner, entity } = input;
    duplicateReceipts!.assertUnlocked();
    const { ns, fields } = duplicateScope(input);
    const available = matchFields(fields).map(({ key, label }) => ({ key, label: label ?? key }));
    const page = duplicateReceipts!.list(input, searchOffset(input.history_offset));
    const history = page.history.map(receipt => {
      const kept = rowStmt(owner, entity, receipt.kept_id);
      return kept ? { ...receipt, kept_label: mergeLabel(fields, kept) } : receipt;
    });
    const result = { fields: available, history, next_history_offset: page.next_history_offset };
    if (input.match_field === undefined) return { ...result, pairs: [] };
    const field = duplicateMatchField(fields, input.match_field);
    if (ns.row_count > RECORDS_MAX_QUERY_ROWS) {
      const count = db.prepare(`SELECT count(*) AS count FROM (
        SELECT 1 FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? AND kind=? LIMIT ?
      )`).get(owner.publisher, owner.pack_slug, entity, RECORDS_MAX_QUERY_ROWS + 1) as { count: number };
      if (count.count > RECORDS_MAX_QUERY_ROWS) fail('records_query_budget', 'This table exceeds the duplicate search work budget.');
    }
    const slot = field.slot as RecordsSlot;
    const nonblank = field.kind === 'string' ? `AND trim(${slot},char(9,10,11,12,13,32))<>''` : '';
    const offset = searchOffset(input.pair_offset), size = 20;
    // Pair each matching row with the first ID in its group. This exposes
    // every candidate without listing a quadratic number of equivalent pairs.
    const candidates = db.prepare(`
      WITH matches AS (
        SELECT ${slot} AS value, min(pk) AS anchor FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND kind=? AND ${slot} IS NOT NULL ${nonblank}
        GROUP BY ${slot} HAVING count(*)>1
      )
      SELECT row.pk, matches.anchor FROM matches JOIN ${ROW_TABLE} AS row
        ON row.${slot}=matches.value AND row.pk<>matches.anchor
      WHERE row.publisher=? AND row.pack_slug=? AND row.kind=?
      ORDER BY matches.value,row.pk LIMIT ? OFFSET ?
    `).all(owner.publisher, owner.pack_slug, entity, owner.publisher, owner.pack_slug, entity, size + 1, offset) as
      Array<{ pk: string; anchor: string }>;
    const pairs = candidates.slice(0, size).flatMap(({ pk, anchor }) => {
      const first = rowStmt(owner, entity, anchor)!, second = rowStmt(owner, entity, pk)!;
      const match = String(wireValue(field, first[slot]));
      if (!match.trim()) return [];
      return [{ match, rows: [mergeRow(fields, first), mergeRow(fields, second)] as [RecordsDuplicateRow, RecordsDuplicateRow] }];
    });
    return { ...result, pairs, ...(candidates.length > size ? { next_pair_offset: offset + size } : {}) };
  });

  const mergePlan = (input: RecordsDuplicateReviewRequest) => {
    const { owner, entity } = input;
    const { ns, schema, fields, revision: scopeRevision } = duplicateScope(input);
    const selected = (ref: RecordsDuplicateReviewRequest['keeper']) => {
      const row = rowStmt(owner, entity, assertId(ref.id));
      if (!row || row.resource_incarnation !== ref.incarnation) return mergeChanged();
      assertRowCoherent(ns, row);
      return row;
    };
    const keeper = selected(input.keeper), duplicate = selected(input.duplicate);
    if (keeper.pk === duplicate.pk) fail('records_invalid', 'Choose two different matching records.');
    const left = physicalFromRow(keeper), right = physicalFromRow(duplicate);
    const matchField = duplicateMatchField(fields, input.match_field);
    const slot = matchField.slot as RecordsSlot;
    const match = left[slot];
    if (match === null || typeof match === 'string' && !match.trim() || match !== right[slot]) return mergeChanged();
    const keeperAddress = { owner, entity, id: keeper.pk, expected_incarnation: keeper.resource_incarnation };
    const duplicateAddress = { owner, entity, id: duplicate.pk, expected_incarnation: duplicate.resource_incarnation };
    const associations = related.planMerge(keeperAddress, duplicateAddress);
    const links = [...associations.links];
    const inbound = db.prepare(`
      SELECT source_kind,source_pk,source_slot FROM ${REVERSE_TABLE}
      WHERE publisher=? AND pack_slug=? AND target_kind=? AND target_pk=?
      ORDER BY source_kind,source_pk,source_slot LIMIT 251
    `).all(owner.publisher, owner.pack_slug, entity, duplicate.pk) as
      Array<{ source_kind: string; source_pk: string; source_slot: RecordsSlot }>;
    if (inbound.length > 250) fail('records_query_budget', 'This pair has too many reference fields for one merge.');

    const blockers: string[] = [];
    if (isBillableHours(owner) && entity === 'engagement'
      && [keeper, duplicate].some(row => retainerLedger.firstMonth(row.resource_incarnation))) {
      blockers.push('An engagement with retainer terms must keep its own billing history.');
    }
    const patches = new Map<string, { row: RowShape; fields: Map<string, RecordsFieldSnapshot> }>();
    const addPatch = (row: RowShape, field: RecordsFieldSnapshot) => {
      const key = JSON.stringify([row.kind, row.pk]);
      let patch = patches.get(key);
      if (!patch) {
        patch = { row, fields: new Map() };
        patches.set(key, patch);
      }
      patch.fields.set(field.key, field);
    };
    for (const { source_kind, source_pk, source_slot } of inbound) {
      const source = requireValue(rowStmt(owner, source_kind, source_pk), 'records_incoherent', 'A source record for a reference is missing.');
      assertRowCoherent(ns, source);
      const sourceFields = entityFor(schema, source_kind).fields;
      const field = requireValue(sourceFields.find(candidate => candidate.slot === source_slot && candidate.kind === 'ref'),
        'records_incoherent', 'A recorded reference has no installed field.');
      const label = mergeLabel(sourceFields, source);
      const fieldLabel = field.label ?? field.key;
      const self = source_kind === entity && source_pk === duplicate.pk;
      links.push({ entity: source_kind, label, field: fieldLabel, disposition: self ? 'between_duplicates' : 'move' });
      if (self) continue;
      if (!updateBinding(ns, source_kind) || immutableFields(ns, source_kind).has(field.key) || field.privacy !== undefined) {
        blockers.push(`${label} · ${fieldLabel} is a protected reference.`);
      } else addPatch(source, field);
    }
    const forceKeeper = patches.get(JSON.stringify([entity, keeper.pk]))?.fields;
    const fixed = immutableFields(ns, entity);
    const choices: RecordsDuplicateReview['fields'] = [];
    for (const field of fields) {
      if (field.kind === 'id' || field.privacy !== undefined) continue;
      const position = field.slot as RecordsSlot;
      const a = left[position], b = right[position];
      if (Object.is(a, b)) continue;
      const display = (value: PhysicalValue) => value === null ? null : String(wireValue(field, value));
      choices.push({ key: field.key, label: field.label ?? field.key, keeper: display(a), duplicate: display(b),
        can_take_duplicate: !fixed.has(field.key) && !forceKeeper?.has(field.key) && (b !== null || !field.required) });
    }
    const revision = resourceReviewHash([scopeRevision, input.match_field, keeper.pk, undoStamp(keeper), duplicate.pk, undoStamp(duplicate),
      [...patches.values()].map(({ row, fields: moved }) => [row.kind, row.pk, undoStamp(row), [...moved.keys()]]),
      associations.before, blockers]);
    const review: RecordsDuplicateReview = { revision, match: String(wireValue(matchField, match)),
      keeper: mergeRow(fields, keeper), duplicate: mergeRow(fields, duplicate), fields: choices, links, blockers };
    return { ns, schema, fields, keeper, duplicate, right, associations, keeperAddress, duplicateAddress,
      scopeRevision, patches, addPatch, review };
  };
  const reviewDuplicates = db.transaction((input: RecordsDuplicateReviewRequest): RecordsDuplicateReview => {
    duplicateReceipts!.assertUnlocked();
    return mergePlan(input).review;
  });

  const duplicatePatch = (scope: RecordsDuplicateScope, row: RowShape, values: MergeValue[]) => {
    if (!values.length) return undoStamp(row);
    const ns = requireValue(namespaceRow(scope.owner), 'records_not_found', 'Records namespace was not found');
    const binding = updateBinding(ns, row.kind) ?? fail('records_unauthorized', 'A linked table no longer admits updates.');
    const set: Record<string, unknown> = {}, unset: string[] = [];
    for (const { key, value } of values) {
      if (value === null) unset.push(key);
      else setPath(set, key, value);
    }
    const { version, revision } = undoStamp(row);
    execute({ binding, principal: 'user_self', cause: mergeCause,
      args: { id: row.pk, expected_version: version, expected_revision: revision, set, unset } });
    return undoStamp(rowStmt(scope.owner, row.kind, row.pk)!);
  };

  const mergeDuplicates = (input: RecordsDuplicateMergeRequest): RecordsDuplicateReceipt => {
    duplicateReceipts!.assertUnlocked();
    const { owner, entity, request_id, keeper, duplicate, match_field, review_revision, take_fields } = input;
    if (!Array.isArray(take_fields) || take_fields.length > SLOT_NAMES.length || take_fields.some(field => typeof field !== 'string')
      || new Set(take_fields).size !== take_fields.length) fail('records_invalid', 'Choose field values from the reviewed record.');
    const selected = [...take_fields].sort();
    const hash = resourceReviewHash([owner, entity, match_field, keeper, duplicate, review_revision, selected]);
    return commitLocalTransaction(db, () => {
      const prior = duplicateReceipts!.replay(input, request_id, hash);
      if (prior) return prior;
      const plan = mergePlan(input);
      if (plan.review.revision !== review_revision) return mergeChanged();
      if (plan.review.blockers.length) fail('records_relationship_restrict', 'A protected reference prevents this merge.');
      for (const key of selected) {
        if (!plan.review.fields.some(field => field.key === key && field.can_take_duplicate)) {
          fail('records_invalid', 'Choose only field values offered in the review.');
        }
        plan.addPatch(plan.keeper, plan.fields.find(field => field.key === key)!);
      }
      const copy = new Set(selected);
      const reference = `${entity}/${encodeURIComponent(plan.keeper.pk)}`;
      const removed = `${entity}/${encodeURIComponent(plan.duplicate.pk)}`;
      const updates: MergeUpdate[] = [];
      for (const { row, fields } of plan.patches.values()) {
        const physical = physicalFromRow(row);
        const isKeeper = row.kind === entity && row.pk === plan.keeper.pk;
        const before: MergeValue[] = [], after: MergeValue[] = [];
        for (const field of fields.values()) {
          const slot = field.slot as RecordsSlot;
          const previous = physical[slot];
          const candidate = isKeeper && copy.has(field.key) ? plan.right[slot] : reference;
          const next = field.kind === 'ref' && candidate === removed ? reference : candidate;
          if (Object.is(previous, next)) continue;
          const priorRef = field.kind === 'ref' && previous !== null ? canonicalRef(previous) : undefined;
          const target = priorRef ? requireValue(rowStmt(owner, priorRef.kind, priorRef.id),
            'records_incoherent', 'A saved reference is missing.') : undefined;
          before.push({ key: field.key, value: wireValue(field, previous), ...(target ? { reference: {
            kind: target.kind, id: target.pk, incarnation: target.resource_incarnation,
          } } : {}) });
          after.push({ key: field.key, value: wireValue(field, next) });
        }
        if (before.length) updates.push({ entity: row.kind, id: row.pk, after: duplicatePatch(input, row, after), values: before });
      }
      related.retargetMergeLinks(plan.associations.before, plan.associations.after);
      if (!updates.some(row => row.entity === entity && row.id === plan.keeper.pk)) {
        publishChangeNotice({ owner, entity, id: plan.keeper.pk, op: 'update' });
      }
      // The row's self-reference disappears with the row. Other references
      // still use deleteRecord's normal restrict check.
      db.prepare(`DELETE FROM ${REVERSE_TABLE} WHERE publisher=? AND pack_slug=?
        AND source_kind=? AND source_pk=? AND target_kind=? AND target_pk=?`)
        .run(owner.publisher, owner.pack_slug, entity, plan.duplicate.pk, entity, plan.duplicate.pk);
      const stamp = undoStamp(plan.duplicate);
      const saved = recoverableRow.take({ owner, entity, id: plan.duplicate.pk, expected_incarnation: stamp.incarnation,
        expected_revision: stamp.revision, expected_version: stamp.version }, mergeCause);
      const keeperAfter = rowStmt(owner, entity, plan.keeper.pk)!;
      return duplicateReceipts!.save(input, { receipt_id: request_id, kept_id: plan.keeper.pk,
        removed_id: plan.duplicate.pk, input_hash: hash }, {
        scope_revision: plan.scopeRevision, keeper: { id: keeperAfter.pk, after: undoStamp(keeperAfter) },
        duplicate: { id: plan.duplicate.pk, stamp, row: saved }, updates,
        links_before: plan.associations.before, links_after: plan.associations.after,
      });
    });
  };

  const undoDuplicates = (input: RecordsDuplicateUndoRequest) => duplicateReceipts!.undo(input, saved => {
    const { owner, entity } = input;
    const { revision } = duplicateScope(input);
    const keeper = rowStmt(owner, entity, saved.keeper.id);
    if (revision !== saved.scope_revision || !keeper || !sameImportUndoStamp(saved.keeper.after, undoStamp(keeper))
      || rowStmt(owner, entity, saved.duplicate.id)) return mergeChanged();
    const keeperAddress = { owner, entity, id: keeper.pk, expected_incarnation: keeper.resource_incarnation };
    const duplicateAddress = { owner, entity, id: saved.duplicate.id, expected_incarnation: saved.duplicate.stamp.incarnation };
    if (resourceReviewHash(related.readMergeLinks(keeperAddress, duplicateAddress)) !== resourceReviewHash(saved.links_after)) {
      return mergeChanged();
    }
    const rows = saved.updates.map(update => {
      const row = rowStmt(owner, update.entity, update.id);
      if (!row || !sameImportUndoStamp(update.after, undoStamp(row))) return mergeChanged();
      return { row, update };
    });
    recoverableRow.restore(input, { id: saved.duplicate.id, ...saved.duplicate.stamp }, saved.duplicate.row);
    for (const { row, update } of rows) {
      for (const { reference } of update.values) {
        if (reference && rowStmt(owner, reference.kind, reference.id)?.resource_incarnation !== reference.incarnation) {
          return mergeChanged();
        }
      }
      duplicatePatch(input, row, update.values);
    }
    related.retargetMergeLinks(saved.links_after, saved.links_before);
    if (!rows.some(({ row }) => row.kind === entity && row.pk === keeper.pk)) {
      publishChangeNotice({ owner, entity, id: keeper.pk, op: 'update' });
    }
  });
  const duplicates: RecordsStore['duplicates'] = duplicateReceipts ? {
    available({ owner, entity }) {
      const ns = namespaceRow(owner);
      if (ns?.state !== 'ready') return false;
      const fields = installedSchema(ns).entities[entity]?.fields;
      return !!fields && matchFields(fields).length > 0 && !!updateBinding(ns, entity);
    },
    list: listDuplicates.deferred, review: reviewDuplicates.deferred, merge: mergeDuplicates, undo: undoDuplicates,
    prune: duplicateReceipts.prune,
  } : undefined;

  const importUndo = options.importUndoCodec ? createRecordsImportUndo(db, {
    codec: options.importUndoCodec, now,
    active({ binding, activation_generation }) {
      const namespace = namespaceRow(binding.owner);
      return namespace?.state === 'ready' && !namespaceFences.has(namespaceKey(binding.owner))
        && namespace.activation_generation === activation_generation && namespace.version === binding.pack_version
        && namespace.storage_schema_hash === binding.storage_schema_hash && namespace.declaration_hash === binding.declaration_hash;
    },
    plan({ binding }, changes) {
      const { owner, entity } = binding;
      const { schema } = requireState(binding, false);
      const fields = entityFor(schema, entity).fields;
      return changes.map<ImportUndoPlanRow>(change => {
        const { id, before, after } = change;
        const row = rowStmt(owner, entity, id);
        if (!row) return { id, action: 'keep', reason: 'missing' };
        const label = recordLabel(fields, row);
        const identified = { id, ...(label ? { label } : {}) };
        if (change.intervening_edit || !sameImportUndoStamp(after, undoStamp(row))) return { ...identified, action: 'keep', reason: 'edited' };
        if (before === null) return deleteBlockers(owner, entity, id).length
          ? { ...identified, action: 'keep', reason: 'referenced' } : { ...identified, action: 'remove', after };
        const physical = physicalFromRow(row);
        const set: Record<string, unknown> = {};
        const unset: string[] = [];
        const changedFields = fields.flatMap(field => {
          if (!Object.hasOwn(before, field.key)) return [];
          const slot = field.slot as RecordsSlot;
          const previous = before[field.key];
          const current = wireValue(field, physical[slot]);
          if (canonicalJson(previous) === canonicalJson(current)) return [];
          if (previous === null) unset.push(field.key);
          else setPath(set, field.key, previous);
          physical[slot] = normalizeField(field, previous);
          return [{ field: field.key, previous, current }];
        });
        if (!changedFields.length) return { ...identified, action: 'keep', reason: 'already_matches' };
        try { validateReferences(owner, entity, id, physical); }
        catch (error) {
          if (error instanceof RecordsContractError && error.code === 'records_invalid') return { ...identified, action: 'keep', reason: 'missing_reference' };
          throw error;
        }
        return { ...identified, action: 'restore', after, set, unset, fields: changedFields };
      });
    },
    reverse({ binding }, row) {
      const { owner, entity } = binding;
      const args = { id: row.id, expected_revision: row.after.revision, expected_version: row.after.version };
      const principal = 'user_self';
      const cause = 'owner_import_undo' as const;
      if (row.action === 'remove') {
        const { namespace, schema } = requireState(binding, false);
        deleteRecord({ binding: ownerBinding(namespace, entity, 'delete'), args, principal, cause }, schema, true);
      } else {
        execute({ binding: { ...binding, action: 'update' }, args: { ...args, set: row.set, unset: row.unset }, principal, cause });
      }
      publishChangeNotice({ owner, entity, id: row.id, op: row.action === 'remove' ? 'delete' : 'update' });
    },
  }) : undefined;

  return {
    retainerLedger,
    installedBinding(owner, entity, action) {
      const namespace = namespaceRow(owner);
      return namespace?.state === 'ready'
        ? installedOperations(namespace).bindings.find(binding => binding.entity === entity && binding.action === action)
        : undefined;
    },
    ...(importUndo ? { importUndo } : {}),
    ...(trash ? { trash } : {}),
    ...(duplicates ? { duplicates } : {}),
    installNamespace,
    beginMigration,
    getMigration(owner) {
      assertPackRef(owner);
      const row = migrationRow(owner);
      return row ? migrationView(row) : null;
    },
    getInstalledMigrationPlans(owner) {
      assertPackRef(owner);
      const row = namespaceRow(owner);
      if (!row) return [];
      try {
        const plans = JSON.parse(row.migration_plans_json) as unknown;
        return Array.isArray(plans) ? plans as RecordsMigrationPlan[] : [];
      } catch {
        return fail('records_incoherent', 'installed migration authority snapshot is unreadable');
      }
    },
    runMigrationTransform,
    runMigrationVerify,
    runMigrationFinalizer,
    promoteMigration,
    preflightMigration,
    acquireExecutionLease,
    fenceNamespace,
    waitForNamespaceQuiescence,
    releaseNamespaceFence,
    assertUpdateReviewFence,
    countActiveExecutionLeases,
    reviewArtifactDigest(owner) {
      assertPackRef(owner);
      const row = db.prepare(`SELECT review_artifact_digest FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`)
        .get(owner.publisher, owner.pack_slug) as { review_artifact_digest: string | null } | undefined;
      return row?.review_artifact_digest ?? null;
    },
    execute,
    compareImport(binding, records) {
      const { namespace, schema } = requireState(binding);
      return records.map(({ entity, id: given, values }): RecordsImportComparison => {
        try {
          // Where the pack says what makes a record the same one, its ID comes from that, as for one typed by hand.
          const key = declaredNaturalKey(namespace, entity);
          const id = key === undefined ? assertId(given) : naturalId({ ...binding, entity, natural_key: key }, schema, values);
          const row = rowStmt(binding.owner, entity, id);
          const { physical, present } = normalizeValues(schema, entity, values, row ? 'partial' : 'full');
          if (!row) return { state: 'new', op: { entity, action: 'create', args: { ...(key === undefined ? { id } : {}), values } } };
          const before = physicalFromRow(row), set: Record<string, unknown> = {};
          const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
          for (const field of entityFor(schema, entity).fields) {
            const slot = field.slot as RecordsSlot;
            if (!present.has(field.key) || Object.is(before[slot], physical[slot])) continue;
            if (field.required && physical[slot] === null) fail('records_invalid', `required field '${field.key}' is missing/null`);
            setPath(set, field.key, recordsPathValue(values, field.key).value);
            changes.push({ field: field.key, from: wireValue(field, before[slot]), to: wireValue(field, physical[slot]) });
          }
          if (changes.length === 0) return { state: 'same' };
          const revision = safeNumber(row.revision, 'revision');
          return { state: 'changed', seen: `${row.resource_incarnation}:${revision}`, changes, op: { entity, action: 'update',
            args: { id, expected_version: binding.pack_version, expected_revision: revision, set } } };
        } catch (error) {
          if (!(error instanceof RecordsContractError) || error.code !== 'records_invalid') throw error;
          return { state: 'refused', reason: error.message };
        }
      });
    },
    announceImported: (owner, entity) => { announceChange({ owner, entity, id: '', op: 'insert' }); },
    reviewMutation,
    rebaseMutation(binding, args, prior) {
      return db.transaction(() => {
        const { namespace } = requireState(binding);
        const identity = resourceReviewHash({ binding, generation: namespace.activation_generation, args });
        if (prior.length === 0 || prior.some(resource => resource.kind !== 'records' || resource.binding !== identity)) {
          fail('records_conflict', 'The original Records namespace or operation binding changed. Prepare a new full review.');
        }
        const refreshed = structuredClone(args);
        reviewMutation(binding, refreshed, prior, true);
        return refreshed;
      }).immediate();
    },
    reviewSnapshot(owner, entity, id) {
      const read = () => {
        const namespace = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
        const row = rowStmt(owner, entity, id);
        if (!row) return null;
        assertRowCoherent(namespace, row);
        return { record: projectRow(row, installedSchema(namespace)),
          incarnation: row.resource_incarnation };
      };
      // The overview already holds a read transaction. SQLite cannot open a
      // nested savepoint while its time-entry iterator is running.
      return db.inTransaction ? read() : db.transaction(read)();
    },
    getNamespace(owner) {
      assertPackRef(owner);
      const row = namespaceRow(owner);
      return row ? summary(row) : null;
    },
    getNamespaceState(owner) {
      assertPackRef(owner);
      const row = (namespaceStateStatement ??= db.prepare(`SELECT ${NAMESPACE_STATE_COLUMNS.join(',')}
        FROM ${NAMESPACE_TABLE} WHERE publisher=? AND pack_slug=?`))
        .get(owner.publisher, owner.pack_slug) as NamespaceStateRow | undefined;
      return row ? stateFromRow(row) : null;
    },
    listNamespaces() {
      return (db.prepare(`SELECT * FROM ${NAMESPACE_TABLE} ORDER BY publisher,pack_slug`).all() as NamespaceRow[]).map(summary);
    },
    listKinds(owner) {
      assertPackRef(owner);
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      const counts = db.prepare(`SELECT kind,count(*) AS rows,coalesce(sum(payload_bytes),0) AS payload_bytes
        FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? GROUP BY kind ORDER BY kind`)
        .all(owner.publisher, owner.pack_slug) as Array<{ kind: string; rows: number; payload_bytes: number }>;
      const byKind = new Map(counts.map((entry) => [entry.kind, entry]));
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      return Object.keys(schema.entities).sort().map((kind) =>
        byKind.get(kind) ?? { kind, rows: 0, payload_bytes: 0 });
    },
    ownerSearch(input) {
      const ns = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      entityFor(schema, input.entity);
      const binding = ownerBinding(ns, input.entity);
      return search(binding, {
        ...(input.filters !== undefined ? { filters: input.filters } : {}),
        ...(input.sort !== undefined ? { sort: input.sort } : {}),
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
        ...(input.group_by !== undefined ? { group_by: input.group_by } : {}),
        ...(input.group_key !== undefined ? { group_key: input.group_key } : {}),
      }, ns, schema, true, input.include_orphaned ?? true);
    },
    ownerGroupedAggregate(input) {
      const ns = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'ready') fail('records_not_ready', `namespace is ${ns.state}`);
      if (input.exclude_task_time_attributions && (input.owner.publisher !== BILLABLE_HOURS_OWNER.publisher
        || input.owner.pack_slug !== BILLABLE_HOURS_OWNER.pack_slug || input.entity !== 'entry')) {
        fail('records_invalid', 'Only Billable Hours entries have task time attributions');
      }
      const schema = installedSchema(ns);
      const binding = { ...ownerBinding(ns, input.entity, 'aggregate'), select: input.select, group_by: input.group_by };
      const filters = input.filters.flatMap(raw => filterList(raw, binding, schema, input.entity, true));
      if (filters.length > RECORDS_MAX_PREDICATES) fail('records_invalid', `at most ${RECORDS_MAX_PREDICATES} predicates are admitted`);
      return aggregate(binding, {}, ns, schema, { filters, scopeField: input.scope_field,
        excludeTaskTimeAttributions: input.exclude_task_time_attributions }) as RecordsGroupedAggregateResult;
    },
    readTaskTimeProject,
    recordTaskTimeProject(input, move) {
      const row = requireValue(rowStmt(BILLABLE_HOURS_OWNER, 'entry', input.entry_id), 'records_not_found', 'The saved time entry was not found');
      if (move && row.resource_incarnation !== move.expected_incarnation) fail('records_conflict', 'The saved time entry was replaced.');
      const replace = move ? `ON CONFLICT(entry_id) DO UPDATE SET task_id=excluded.task_id,
        task_created_at=excluded.task_created_at, project_id=excluded.project_id, project_created_at=excluded.project_created_at
        WHERE ${TASK_TIME_PROJECT_TABLE}.entry_incarnation=excluded.entry_incarnation` : '';
      const saved = db.prepare(`INSERT INTO ${TASK_TIME_PROJECT_TABLE}
        (entry_id,entry_incarnation,task_id,task_created_at,project_id,project_created_at)
        VALUES (?,?,?,?,?,?) ${replace}`).run(input.entry_id, row.resource_incarnation, input.task_id, input.task_created_at,
        input.project_id, input.project_created_at);
      if (saved.changes !== 1) fail('records_conflict', 'The saved project attribution changed.');
    },
    *ownerUnbilledTime(through) {
      const fields = (owner: RecordsPackRef, entity: string) => {
        const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Billing records were not found');
        if (ns.state !== 'ready') fail('records_not_ready', `namespace is ${ns.state}`);
        const schema = entityFor(installedSchema(ns), entity);
        return (key: string, kind: RecordsFieldKind) => {
          const field = schema.fields.find(candidate => candidate.key === key && candidate.kind === kind);
          if (!field || !INDEXED_SLOTS.includes(field.slot as RecordsSlot)) return fail('records_invalid', 'Update Billable Hours and Invoice Book to review unbilled time.');
          return field.slot;
        };
      };
      const entry = fields(BILLABLE_HOURS_OWNER, 'entry');
      const item = fields(INVOICE_BOOK_OWNER, 'billable_item');
      const invoiced = entry('invoiced', 'boolean'), sourceRef = item('source_ref', 'string');
      // Drive from the unclaimed flag. A pull can have created an item and
      // lost the response before setting that flag, so check both ledgers.
      const scan = db.prepare(`SELECT e.${entry('engagement_ref', 'ref')} AS ref,
          e.${entry('worked_on', 'date')} AS worked_on, e.${entry('minutes', 'number')} AS minutes,
          e.${entry('billable', 'boolean')} AS billable, e.${entry('invoice_ref', 'string')} AS invoice_ref,
          EXISTS (SELECT 1 FROM ${ROW_TABLE} i INDEXED BY core_records_${sourceRef}_idx
            WHERE i.publisher=? AND i.pack_slug=? AND i.kind='billable_item'
            AND i.${sourceRef}=e.pk AND i.${item('source', 'string')}='hours') AS claimed
        FROM ${ROW_TABLE} e INDEXED BY core_records_${invoiced}_idx
        WHERE e.publisher=? AND e.pack_slug=? AND e.kind='entry' AND e.${invoiced}=0 LIMIT ?`);
      const rows = scan.iterate(INVOICE_BOOK_OWNER.publisher, INVOICE_BOOK_OWNER.pack_slug,
        BILLABLE_HOURS_OWNER.publisher, BILLABLE_HOURS_OWNER.pack_slug, RECORDS_MAX_QUERY_ROWS + 1) as IterableIterator<{
          ref: string; worked_on: string; minutes: number; billable: number; invoice_ref: string | null; claimed: number;
        }>;
      let count = 0;
      for (const row of rows) {
        if (++count > RECORDS_MAX_QUERY_ROWS) fail('records_query_budget', 'Too many time entries to total. Review one engagement at a time.');
        if (!row.billable || row.claimed || row.invoice_ref || row.worked_on > through || row.minutes <= 0) continue;
        const ref = canonicalRef(row.ref);
        if (ref.kind !== 'engagement') fail('records_incoherent', 'A time entry has no engagement.');
        yield { engagement_id: ref.id, worked_on: row.worked_on, minutes: row.minutes };
      }
    },
    *ownerProjectTimeEntries(input) {
      const ns = requireValue(namespaceRow(BILLABLE_HOURS_OWNER), 'records_not_found', 'Billable Hours was not found');
      if (ns.state !== 'ready') fail('records_not_ready', `namespace is ${ns.state}`);
      const fields = entityFor(installedSchema(ns), 'entry').fields;
      const slot = (key: string, kind: RecordsFieldKind): RecordsSlot => {
        const field = fields.find(field => field.key === key && field.kind === kind);
        if (!field || !SLOT_SET.has(field.slot)) return fail('records_invalid', 'The Billable Hours entry schema cannot report project time');
        return field.slot as RecordsSlot;
      };
      const date = slot('worked_on', 'date'), minutes = slot('minutes', 'number'), billable = slot('billable', 'boolean');
      const { publisher, pack_slug } = BILLABLE_HOURS_OWNER;
      const project = [input.project_id, input.project_created_at] as const;
      const limit = RECORDS_MAX_QUERY_ROWS + 1;
      const scanByDate = ns.row_count > RECORDS_MAX_QUERY_ROWS && (db.prepare(`SELECT count(*) AS count FROM (
        SELECT 1 FROM ${TASK_TIME_PROJECT_TABLE} WHERE project_id=? AND project_created_at=? LIMIT ?
      )`).get(...project, limit) as { count: number }).count === limit;
      const columns = `a.task_id,a.task_created_at,r.${minutes} AS minutes,r.${billable} AS billable`;
      const identity = 'r.pk=a.entry_id AND r.resource_incarnation=a.entry_incarnation';
      const scope = `r.publisher=? AND r.pack_slug=? AND r.kind='entry' AND r.${date} BETWEEN ? AND ?`;
      // Usually the project index bounds the scan. For a large project, use
      // the ledger's work-date index and count candidates before filtering.
      const statement = scanByDate
        ? `SELECT ${columns} FROM ${ROW_TABLE} r INDEXED BY core_records_${date}_idx
          LEFT JOIN ${TASK_TIME_PROJECT_TABLE} a ON ${identity} AND a.project_id=? AND a.project_created_at=?
          WHERE ${scope} LIMIT ?`
        : `SELECT ${columns} FROM ${TASK_TIME_PROJECT_TABLE} a CROSS JOIN ${ROW_TABLE} r
          WHERE a.project_id=? AND a.project_created_at=? AND ${identity} AND ${scope} LIMIT ?`;
      const rows = db.prepare(statement).iterate(
        ...project, publisher, pack_slug, input.from, input.through, limit,
      ) as IterableIterator<ProjectTimeLedgerEntry | { task_id: null }>;
      let count = 0;
      for (const row of rows) {
        if (++count > RECORDS_MAX_QUERY_ROWS) fail('records_query_budget', 'Choose a shorter date range for this project.');
        if (row.task_id !== null) yield row;
      }
    },
    ownerGet,
    ownerInspect,
    related,
    reviewFieldEdit,
    applyFieldEdit,
    ownerDelete(input) {
      assertOwnerMutationNotFenced(input.owner);
      const ns = requireValue(namespaceRow(input.owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'ready') fail('records_not_ready', 'owner delete requires a ready namespace');
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      entityFor(schema, input.entity);
      // Privacy/recovery deletion is an owner control-plane capability, not a
      // business operation the pack must choose to publish. It still goes
      // through the same CAS/ref/quota/outbox transaction as recipe delete.
      const deleteBinding = ownerBinding(ns, input.entity, 'delete');
      return deleteRecord({
        binding: deleteBinding,
        args: {
          id: input.id,
          expected_version: input.expected_version,
          expected_revision: input.expected_revision,
        },
        principal: input.principal,
        cause: 'owner_delete',
      }, schema, true, input.expected_incarnation);
    },
    setQuota(owner, input) {
      assertOwnerMutationNotFenced(owner);
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state === 'migrating') fail('records_not_ready', 'quota changes are fenced during migration');
      const nextRows = input.row_limit ?? ns.row_limit;
      const nextBytes = input.byte_limit ?? ns.byte_limit;
      const nextOutbox = input.outbox_limit ?? ns.outbox_limit;
      for (const [name, value] of Object.entries({ row_limit: nextRows, byte_limit: nextBytes, outbox_limit: nextOutbox })) {
        if (!Number.isSafeInteger(value) || value < 0) fail('records_invalid', `${name} must be a non-negative safe integer`);
      }
      if (nextRows < ns.row_count || nextBytes < ns.payload_bytes || nextOutbox < ns.outbox_count) {
        fail('records_quota_exceeded', 'quota cannot be lowered below current usage/backlog');
      }
      db.prepare(`UPDATE ${NAMESPACE_TABLE} SET row_limit=?,byte_limit=?,outbox_limit=?,state_generation=state_generation+1,updated_at=?
        WHERE publisher=? AND pack_slug=?`).run(nextRows, nextBytes, nextOutbox, now(), owner.publisher, owner.pack_slug);
      return summary(namespaceRow(owner)!).quota;
    },
    getGlobalQuota() {
      return globalQuota();
    },
    setGlobalQuota(input) {
      const current = globalQuota();
      const next = {
        row_limit: input.row_limit ?? current.row_limit,
        byte_limit: input.byte_limit ?? current.byte_limit,
        outbox_limit: input.outbox_limit ?? current.outbox_limit,
      };
      for (const [name, value] of Object.entries(next)) {
        if (!Number.isSafeInteger(value) || value < 0) {
          fail('records_invalid', `global ${name} must be a non-negative safe integer`);
        }
      }
      if (next.row_limit < current.row_count
        || next.byte_limit < current.payload_bytes + current.reserved_payload_bytes
        || next.outbox_limit < current.outbox_count) {
        fail('records_quota_exceeded', 'global quota cannot be lowered below current usage/backlog');
      }
      db.transaction(() => {
        const put = db.prepare(`INSERT INTO ${META_TABLE}(key,value) VALUES (?,?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
        put.run('records.global.row_limit', String(next.row_limit));
        put.run('records.global.byte_limit', String(next.byte_limit));
        put.run('records.global.outbox_limit', String(next.outbox_limit));
      })();
      return globalQuota();
    },
    setRetention(owner, entity, policy) {
      assertOwnerMutationNotFenced(owner);
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      entityFor(JSON.parse(ns.schema_json) as RecordsSchemaSnapshot, entity);
      if (policy.mode === 'expire_after_days' && (!Number.isSafeInteger(policy.days) || (policy.days ?? 0) <= 0)) {
        fail('records_invalid', 'expiry retention requires positive integer days');
      }
      if (policy.mode === 'keep' && policy.days !== undefined) fail('records_invalid', 'keep retention does not accept days');
      db.transaction(() => {
        const stamp = now();
        db.prepare(`INSERT INTO ${RETENTION_TABLE}(publisher,pack_slug,kind,policy_json,updated_at)
          VALUES (?,?,?,?,?) ON CONFLICT(publisher,pack_slug,kind) DO UPDATE SET policy_json=excluded.policy_json,updated_at=excluded.updated_at`)
          .run(owner.publisher, owner.pack_slug, entity, JSON.stringify(policy), stamp);
        db.prepare(`UPDATE ${NAMESPACE_TABLE}
          SET state_generation=state_generation+1,updated_at=?
          WHERE publisher=? AND pack_slug=?`)
          .run(stamp, owner.publisher, owner.pack_slug);
      })();
    },
    getRetention(owner) {
      const rows = db.prepare(`SELECT kind,policy_json FROM ${RETENTION_TABLE} WHERE publisher=? AND pack_slug=? ORDER BY kind`)
        .all(owner.publisher, owner.pack_slug) as Array<{ kind: string; policy_json: string }>;
      return Object.fromEntries(rows.map((row) => [row.kind, JSON.parse(row.policy_json) as RecordsRetentionPolicy]));
    },
    runRetention(owner, at = now(), batchSize = 500) {
      assertOwnerMutationNotFenced(owner);
      if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5_000) fail('records_invalid', 'retention batch size is invalid');
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'ready') fail('records_not_ready', 'retention requires a ready namespace');
      const policyRows = db.prepare(`SELECT kind,policy_json FROM ${RETENTION_TABLE}
        WHERE publisher=? AND pack_slug=? ORDER BY kind`)
        .all(owner.publisher, owner.pack_slug) as Array<{ kind: string; policy_json: string }>;
      const policies = Object.fromEntries(policyRows.map((row) => [
        row.kind, JSON.parse(row.policy_json) as RecordsRetentionPolicy,
      ]));
      let deleted = 0;
      const blocked: string[] = [];
      for (const [kind, policy] of Object.entries(policies)) {
        if (policy.mode !== 'expire_after_days' || policy.legal_hold) continue;
        const before = at - policy.days! * 86_400_000;
        const rows = db.prepare(`SELECT pk,version,revision FROM ${ROW_TABLE}
          WHERE publisher=? AND pack_slug=? AND kind=? AND updated_at<? ORDER BY pk LIMIT ?`)
          .all(owner.publisher, owner.pack_slug, kind, before, batchSize - deleted) as Array<{ pk: string; version: number; revision: number }>;
        // Expiry is owner policy, not a capability the installed pack must
        // elect to publish. Use the same CAS/ref/accounting primitive as an
        // explorer delete even when no business delete operation exists.
        const binding = ownerBinding(ns, kind, 'delete');
        for (const row of rows) {
          try {
            deleteRecord({
              binding,
              args: { id: row.pk, expected_version: row.version, expected_revision: row.revision },
              principal: 'system:records-retention',
              cause: 'retention',
            }, JSON.parse(ns.schema_json) as RecordsSchemaSnapshot, true);
            deleted += 1;
          } catch (error) {
            if (error instanceof RecordsContractError && error.code === 'records_relationship_restrict') blocked.push(row.pk);
            else throw error;
          }
          if (deleted >= batchSize) break;
        }
      }
      return { deleted, blocked };
    },
    ownerKindAges(since) {
      const rows = db.prepare(`SELECT publisher,pack_slug,kind,count(*) AS rows,coalesce(sum(payload_bytes),0) AS payload_bytes,
          min(updated_at) AS oldest_updated_at,coalesce(sum(created_at>=?),0) AS added_since,
          coalesce(sum(CASE WHEN created_at>=? THEN payload_bytes ELSE 0 END),0) AS added_bytes_since
        FROM ${ROW_TABLE} GROUP BY publisher,pack_slug,kind ORDER BY publisher,pack_slug,kind`)
        .all(since, since) as Array<{ publisher: string; pack_slug: string; kind: string; rows: number; payload_bytes: number;
          oldest_updated_at: number | null; added_since: number; added_bytes_since: number }>;
      return rows.map((row) => ({ owner: { publisher: row.publisher, pack_slug: row.pack_slug }, kind: row.kind, rows: row.rows,
        payload_bytes: row.payload_bytes, oldest_updated_at: row.oldest_updated_at, added_since: row.added_since,
        added_bytes_since: row.added_bytes_since }));
    },
    ownerCountOlderThan(owner, kind, before) {
      assertPackRef(owner);
      if (!Number.isSafeInteger(before)) fail('records_invalid', 'the cutoff must be an epoch ms');
      const row = db.prepare(`SELECT count(*) AS rows,coalesce(sum(payload_bytes),0) AS payload_bytes,
          min(updated_at) AS oldest,max(updated_at) AS newest
        FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? AND kind=? AND updated_at<?`)
        .get(owner.publisher, owner.pack_slug, kind, before) as { rows: number; payload_bytes: number; oldest: number | null; newest: number | null };
      return row;
    },
    ownerDeleteOlderThan(owner, kind, before, limit = 500, skip = 0) {
      assertOwnerMutationNotFenced(owner);
      if (!Number.isSafeInteger(before)) fail('records_invalid', 'the cutoff must be an epoch ms');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) fail('records_invalid', 'purge batch size is invalid');
      if (!Number.isSafeInteger(skip) || skip < 0) fail('records_invalid', 'purge skip is invalid');
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'ready') fail('records_not_ready', 'a purge requires a ready namespace');
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      entityFor(schema, kind);
      // A purge is owner policy, like expiry: no business delete operation need exist.
      const binding = ownerBinding(ns, kind, 'delete');
      const rows = db.prepare(`SELECT pk,version,revision,payload_bytes FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND kind=? AND updated_at<? ORDER BY updated_at,pk LIMIT ? OFFSET ?`)
        .all(owner.publisher, owner.pack_slug, kind, before, limit, skip) as Array<{ pk: string; version: number; revision: number; payload_bytes: number }>;
      let deleted = 0;
      let blocked = 0;
      let payloadBytes = 0;
      for (const row of rows) {
        try {
          deleteRecord({
            binding,
            args: { id: row.pk, expected_version: row.version, expected_revision: row.revision },
            principal: 'user_self',
            cause: 'owner_bulk_delete',
          }, schema, true);
          deleted += 1;
          payloadBytes += row.payload_bytes;
        } catch (error) {
          if (error instanceof RecordsContractError && error.code === 'records_relationship_restrict') blocked += 1;
          else throw error;
        }
      }
      return { deleted, blocked, payload_bytes: payloadBytes };
    },
    ownerCountDatedBefore(owner, kind, field, cutoff) {
      assertPackRef(owner);
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      const slot = ownDateSlot(JSON.parse(ns.schema_json) as RecordsSchemaSnapshot, kind, field, cutoff);
      return db.prepare(`SELECT count(*) AS rows,coalesce(sum(payload_bytes),0) AS payload_bytes,min(${slot}) AS oldest,max(${slot}) AS newest
        FROM ${ROW_TABLE} WHERE publisher=? AND pack_slug=? AND kind=? AND ${slot}<?`)
        .get(owner.publisher, owner.pack_slug, kind, cutoff) as { rows: number; payload_bytes: number;
          oldest: string | number | null; newest: string | number | null };
    },
    ownerDeleteDatedBefore(owner, kind, field, cutoff, savedBefore, limit = 500, after) {
      assertOwnerMutationNotFenced(owner);
      if (!Number.isSafeInteger(savedBefore)) fail('records_invalid', 'the saved-before bound must be an epoch ms');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) fail('records_invalid', 'purge batch size is invalid');
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'ready') fail('records_not_ready', 'a purge requires a ready namespace');
      const schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
      const slot = ownDateSlot(schema, kind, field, cutoff);
      if (after && (typeof after.pk !== 'string' || typeof after.value !== typeof cutoff)) fail('records_invalid', 'purge position is invalid');
      const binding = ownerBinding(ns, kind, 'delete');
      const rows = db.prepare(`SELECT pk,version,revision,payload_bytes,${slot} AS dated FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? AND kind=? AND ${slot}<? AND updated_at<?
        ${after ? `AND (${slot}>? OR (${slot}=? AND pk>?))` : ''} ORDER BY ${slot},pk LIMIT ?`)
        .all(owner.publisher, owner.pack_slug, kind, cutoff, savedBefore, ...(after ? [after.value, after.value, after.pk] : []), limit) as
        Array<{ pk: string; version: number; revision: number; payload_bytes: number; dated: string | number }>;
      let deleted = 0;
      let blocked = 0;
      let payloadBytes = 0;
      for (const row of rows) {
        try {
          deleteRecord({
            binding,
            args: { id: row.pk, expected_version: row.version, expected_revision: row.revision },
            principal: 'user_self',
            cause: 'owner_bulk_delete',
          }, schema, true);
          deleted += 1;
          payloadBytes += row.payload_bytes;
        } catch (error) {
          if (error instanceof RecordsContractError && error.code === 'records_relationship_restrict') blocked += 1;
          else throw error;
        }
      }
      const last = rows[rows.length - 1];
      return { deleted, blocked, payload_bytes: payloadBytes, ...(last ? { last: { value: last.dated, pk: last.pk } } : {}) };
    },
    exportNamespace,
    exportNamespaceCsv,
    orphanNamespace(owner, expectedStateGeneration) {
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state === 'migrating') fail('records_not_ready', 'cannot uninstall while migration is in progress');
      if (expectedStateGeneration !== undefined && ns.state_generation !== expectedStateGeneration) {
        fail('records_conflict', 'uninstall disposition fence changed');
      }
      const result = db.prepare(`UPDATE ${NAMESPACE_TABLE}
        SET state='orphaned',activation_generation=activation_generation+1,state_generation=state_generation+1,updated_at=?
        WHERE publisher=? AND pack_slug=? AND state='ready' AND state_generation=?`)
        .run(now(), owner.publisher, owner.pack_slug, ns.state_generation);
      if (result.changes !== 1 && ns.state !== 'orphaned') fail('records_conflict', 'namespace state changed during orphan transition');
      dropCursors(owner);
      return summary(namespaceRow(owner)!);
    },
    purgeNamespace(owner, confirmation) {
      return purgeNamespaceRows(owner, confirmation, false);
    },
    ownerPurgeNamespace(owner, confirmation) {
      return purgeNamespaceRows(owner, confirmation, true);
    },
    auditAccounting(owner) {
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      const actual = db.prepare(`SELECT count(*) AS n,coalesce(sum(payload_bytes),0) AS b FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=?`).get(owner.publisher, owner.pack_slug) as { n: number; b: number };
      const pending = db.prepare(`SELECT count(*) AS n FROM ${OUTBOX_TABLE}
        WHERE publisher=? AND pack_slug=? AND status='pending'`)
        .get(owner.publisher, owner.pack_slug) as { n: number };
      const coherent = actual.n === ns.row_count
        && actual.b === ns.payload_bytes
        && pending.n === ns.outbox_count;
      if (!coherent && ns.state !== 'incoherent') {
        db.prepare(`UPDATE ${NAMESPACE_TABLE} SET state='incoherent',last_known_state=state,detected_at=?,reason='Records accounting drift',state_generation=state_generation+1,updated_at=?
          WHERE publisher=? AND pack_slug=?`).run(now(), now(), owner.publisher, owner.pack_slug);
      }
      return {
        coherent,
        expected_rows: actual.n,
        expected_bytes: actual.b,
        expected_outbox: pending.n,
      };
    },
    repairAccounting(owner) {
      const ns = requireValue(namespaceRow(owner), 'records_not_found', 'Records namespace was not found');
      if (ns.state !== 'incoherent'
        || (ns.last_known_state !== 'ready' && ns.last_known_state !== 'orphaned')
        || ns.reason !== 'Records accounting drift') {
        fail(
          'records_incoherent',
          'accounting repair requires an audit-detected ready/orphaned accounting drift',
        );
      }
      if (!Number.isSafeInteger(ns.version) || (ns.version ?? 0) <= 0
        || !ns.storage_schema_hash || !ns.declaration_hash || !ns.artifact_digest) {
        fail('records_incoherent', 'accounting repair cannot prove retained namespace authority');
      }
      let schema: RecordsSchemaSnapshot;
      let operations: Record<string, RecordsExecutionBinding>;
      let subscribers: RecordsSubscriberBinding[];
      try {
        schema = JSON.parse(ns.schema_json) as RecordsSchemaSnapshot;
        operations = JSON.parse(ns.operations_json) as Record<string, RecordsExecutionBinding>;
        subscribers = JSON.parse(ns.subscribers_json) as RecordsSubscriberBinding[];
      } catch {
        return fail('records_incoherent', 'accounting repair found unreadable immutable snapshots');
      }
      if (!schema?.entities || !operations || typeof operations !== 'object'
        || !Array.isArray(subscribers)
        || sha256(canonicalJson(subscribers)) !== ns.subscriber_digest
        || Object.values(operations).some((binding) =>
          !isRecordsExecutionBinding(binding)
          || binding.owner.publisher !== owner.publisher
          || binding.owner.pack_slug !== owner.pack_slug
          || binding.pack_version !== ns.version
          || binding.storage_schema_hash !== ns.storage_schema_hash
          || binding.declaration_hash !== ns.declaration_hash)) {
        fail('records_incoherent', 'accounting repair found divergent schema/operation/subscriber authority');
      }
      const actual = db.prepare(`SELECT count(*) AS n,coalesce(sum(payload_bytes),0) AS b,
        count(DISTINCT version) AS versions,min(version) AS min_v,max(version) AS max_v FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=?`).get(owner.publisher, owner.pack_slug) as { n: number; b: number; versions: number; min_v: number | null; max_v: number | null };
      if (actual.versions > 1 || (actual.versions === 1 && actual.min_v !== ns.version)) {
        fail('records_incoherent', 'accounting repair cannot prove a single ready row version');
      }
      const rows = db.prepare(`SELECT * FROM ${ROW_TABLE}
        WHERE publisher=? AND pack_slug=? ORDER BY kind,pk`);
      rows.safeIntegers(true);
      const expectedReverse = new Set<string>();
      try {
        for (const row of rows.iterate(owner.publisher, owner.pack_slug) as IterableIterator<RowShape>) {
          assertPhysicalTarget(owner, row, schema);
          const physical = physicalFromRow(row);
          for (const slot of SLOT_NAMES.filter((name) => name.startsWith('r'))) {
            const value = physical[slot];
            if (value === null) continue;
            const ref = canonicalRef(value);
            expectedReverse.add(canonicalJson([
              row.kind, row.pk, slot, ref.kind, ref.id,
            ]));
          }
        }
      } catch (error) {
        fail(
          'records_incoherent',
          `accounting repair physical proof failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const actualReverse = new Set((db.prepare(`SELECT source_kind,source_pk,source_slot,target_kind,target_pk
        FROM ${REVERSE_TABLE} WHERE publisher=? AND pack_slug=?`)
        .all(owner.publisher, owner.pack_slug) as Array<{
          source_kind: string;
          source_pk: string;
          source_slot: string;
          target_kind: string;
          target_pk: string;
        }>).map((entry) => canonicalJson([
          entry.source_kind, entry.source_pk, entry.source_slot, entry.target_kind, entry.target_pk,
        ])));
      if (expectedReverse.size !== actualReverse.size
        || [...expectedReverse].some((entry) => !actualReverse.has(entry))) {
        fail('records_incoherent', 'accounting repair found a divergent reverse-reference index');
      }
      const pending = db.prepare(`SELECT count(*) AS n FROM ${OUTBOX_TABLE}
        WHERE publisher=? AND pack_slug=? AND status='pending'`)
        .get(owner.publisher, owner.pack_slug) as { n: number };
      if (ns.last_known_state === 'ready') {
        const stale = db.prepare(`SELECT 1 FROM ${OUTBOX_TABLE}
          WHERE publisher=? AND pack_slug=? AND status='pending'
            AND (activation_generation<>? OR subscriber_digest<>?) LIMIT 1`)
          .get(owner.publisher, owner.pack_slug, ns.activation_generation, ns.subscriber_digest);
        if (stale) fail('records_incoherent', 'accounting repair found a stale runnable event pointer');
      }
      const restoredState = ns.last_known_state;
      const changed = db.prepare(`UPDATE ${NAMESPACE_TABLE} SET state=?,row_count=?,payload_bytes=?,outbox_count=?,last_known_state=NULL,
        detected_at=NULL,reason=NULL,evidence_ref=NULL,state_generation=state_generation+1,updated_at=?
        WHERE publisher=? AND pack_slug=? AND state='incoherent' AND state_generation=?`)
        .run(restoredState, actual.n, actual.b, pending.n, now(), owner.publisher, owner.pack_slug, ns.state_generation);
      if (changed.changes !== 1) fail('records_conflict', 'accounting repair fence changed');
      return summary(namespaceRow(owner)!);
    },
    getEntityNaturalKeys: entityNaturalKeys,
    /** Exact installed Tier-P operation membership used by the non-owner
     * exposure gate. The full id is derived from namespace authority plus the
     * immutable local operation key; author tags and recipe metadata do not
     * participate. */
    isInstalledOperationId(operationId) {
      if (typeof operationId !== 'string' || operationId.length === 0) return false;
      // Include incoherent namespaces too. An accounting repair or reinstall
      // can make their immutable operation ids runnable again; treating them
      // as non-Records while temporarily incoherent would let an unsafe door
      // be granted now and spring open after recovery.
      const rows = db.prepare(`SELECT publisher,pack_slug,operations_json
        FROM ${NAMESPACE_TABLE}`)
        .all() as Array<Pick<NamespaceRow, 'publisher' | 'pack_slug' | 'operations_json'>>;
      for (const row of rows) {
        let operations: Record<string, unknown>;
        try {
          operations = JSON.parse(row.operations_json) as Record<string, unknown>;
        } catch {
          continue;
        }
        for (const key of Object.keys(operations)) {
          if (`${row.publisher}.${row.pack_slug}.${key}` === operationId) return true;
        }
      }
      return false;
    },
    isInstalledCatalogOperation(catalogSlug, operationKey) {
      if (typeof catalogSlug !== 'string' || catalogSlug.length === 0
        || typeof operationKey !== 'string' || operationKey.length === 0) {
        return false;
      }
      const rows = db.prepare(`SELECT publisher,pack_slug,operations_json
        FROM ${NAMESPACE_TABLE}`).all() as Array<
          Pick<NamespaceRow, 'publisher' | 'pack_slug' | 'operations_json'>
        >;
      for (const row of rows) {
        const expectedCatalog = `records-${sha256(canonicalJson({
          publisher: row.publisher,
          pack_slug: row.pack_slug,
        })).slice(0, 32)}`;
        if (expectedCatalog !== catalogSlug) continue;
        try {
          const operations = JSON.parse(row.operations_json) as Record<string, unknown>;
          return Object.prototype.hasOwnProperty.call(operations, operationKey);
        } catch {
          return false;
        }
      }
      return false;
    },
    listOutbox(owner, status) {
      const whereStatus = status ? ' AND status=?' : '';
      const params = status ? [owner.publisher, owner.pack_slug, status] : [owner.publisher, owner.pack_slug];
      const rows = db.prepare(`SELECT * FROM ${OUTBOX_TABLE} WHERE publisher=? AND pack_slug=?${whereStatus} ORDER BY created_at,event_id`)
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map(eventPointer);
    },
    listChanges,
    listRecordHistory,
    getChange(owner, eventId) {
      assertPackRef(owner);
      const row = db.prepare(`SELECT * FROM ${OUTBOX_TABLE} WHERE publisher=? AND pack_slug=? AND event_id=?`)
        .get(owner.publisher, owner.pack_slug, eventId) as Record<string, unknown> | undefined;
      return row ? eventPointer(row) : null;
    },
    getOutboxOverview,
    retireOutboxEvent,
    listPendingDeliveries(limit = 100) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) {
        fail('records_invalid', 'outbox delivery limit must be an integer in 1..5000');
      }
      return db.transaction(() => {
        const untargeted = db.prepare(`SELECT event_id FROM ${OUTBOX_TABLE} o
          WHERE o.status='pending' AND NOT EXISTS (
            SELECT 1 FROM ${OUTBOX_DELIVERY_TABLE} d WHERE d.event_id=o.event_id
          ) ORDER BY o.created_at,o.event_id LIMIT ?`)
          .all(limit) as Array<{ event_id: string }>;
        for (const row of untargeted) finishEventWhenTargetsTerminal(row.event_id);
        const rows = db.prepare(`SELECT o.*,d.subscriber_json,d.retry_count AS delivery_retry_count
          FROM ${OUTBOX_DELIVERY_TABLE} d JOIN ${OUTBOX_TABLE} o ON o.event_id=d.event_id
          WHERE o.status='pending' AND d.status='pending'
          ORDER BY o.created_at,o.event_id,d.binding_digest LIMIT ?`)
          .all(limit) as Array<Record<string, unknown>>;
        return rows.map((row) => ({
          event: eventPointer(row),
          subscriber: JSON.parse(row.subscriber_json as string) as RecordsSubscriberBinding,
          root_event_id: row.root_event_id as string,
          causal_depth: Number(row.causal_depth),
          ...(typeof row.watcher_digest === 'string' ? { watcher_digest: row.watcher_digest } : {}),
          retry_count: Number(row.delivery_retry_count),
        }));
      })();
    },
    isDeliveryPending(eventId, bindingDigest) {
      return db.prepare(`SELECT 1 FROM ${OUTBOX_DELIVERY_TABLE} d
        JOIN ${OUTBOX_TABLE} o ON o.event_id=d.event_id
        WHERE d.event_id=? AND d.binding_digest=? AND d.status='pending' AND o.status='pending'`)
        .get(eventId, bindingDigest) !== undefined;
    },
    watcherRunMark(eventId, runId) {
      const row = db.prepare(`SELECT o.root_event_id,o.causal_depth,d.binding_digest FROM ${OUTBOX_DELIVERY_TABLE} d
        JOIN ${OUTBOX_TABLE} o ON o.event_id=d.event_id WHERE d.event_id=? AND d.last_run_id=?`)
        .get(eventId, runId) as { root_event_id: string; causal_depth: number; binding_digest: string } | undefined;
      return row && { root_event_id: row.root_event_id, causal_depth: row.causal_depth + 1, watcher_digest: row.binding_digest };
    },
    acknowledgeDelivery(eventId, bindingDigest, attempt) {
      return db.transaction(() => {
        const changed = db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE}
          SET status='delivered',delivered_at=?,error=NULL,last_outcome=?,last_run_id=?
          WHERE event_id=? AND binding_digest=? AND status='pending'`)
          .run(now(), attempt?.outcome ?? null, attempt?.run_id ?? null, eventId, bindingDigest);
        if (changed.changes !== 1) {
          const row = db.prepare(`SELECT status FROM ${OUTBOX_DELIVERY_TABLE}
            WHERE event_id=? AND binding_digest=?`).get(eventId, bindingDigest) as { status: string } | undefined;
          return row?.status === 'delivered';
        }
        finishEventWhenTargetsTerminal(eventId);
        return true;
      })();
    },
    failDelivery(eventId, bindingDigest, reason, maxRetries = 10, attempt) {
      if (!reason || bytes(reason) > 4096) fail('records_invalid', 'delivery failure reason is required and bounded');
      if (!Number.isSafeInteger(maxRetries) || maxRetries < 1 || maxRetries > 1_000) {
        fail('records_invalid', 'delivery retry cap must be an integer in 1..1000');
      }
      return db.transaction(() => {
        const row = db.prepare(`SELECT retry_count,status FROM ${OUTBOX_DELIVERY_TABLE}
          WHERE event_id=? AND binding_digest=?`).get(eventId, bindingDigest) as { retry_count: number; status: string } | undefined;
        if (!row || row.status !== 'pending') return false;
        const retries = row.retry_count + 1;
        const terminal = retries >= maxRetries;
        const changed = db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE}
          SET retry_count=@retries,status=@status,error=@reason,
            last_outcome=coalesce(@outcome,last_outcome),
            last_run_id=CASE WHEN @outcome IS NULL THEN last_run_id ELSE @run_id END
          WHERE event_id=@eventId AND binding_digest=@bindingDigest AND status='pending' AND retry_count=@previousRetries`)
          .run({ retries, status: terminal ? 'dead_letter' : 'pending', reason, outcome: attempt?.outcome ?? null,
            run_id: attempt?.run_id ?? null, eventId, bindingDigest, previousRetries: row.retry_count });
        if (changed.changes !== 1) return false;
        db.prepare(`UPDATE ${OUTBOX_TABLE} SET retry_count=retry_count+1,error=?
          WHERE event_id=? AND status='pending'`).run(reason, eventId);
        if (terminal) finishEventWhenTargetsTerminal(eventId);
        return true;
      })();
    },
    acknowledgeEvent(eventId, subscriberDigest) {
      return db.transaction(() => {
        const row = db.prepare(`SELECT publisher,pack_slug,status,subscriber_digest FROM ${OUTBOX_TABLE} WHERE event_id=?`)
          .get(eventId) as { publisher: string; pack_slug: string; status: string; subscriber_digest: string } | undefined;
        if (!row || row.subscriber_digest !== subscriberDigest) return false;
        if (row.status === 'delivered') return true;
        if (row.status !== 'pending') return false;
        db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE} SET status='delivered',delivered_at=?,error=NULL
          WHERE event_id=? AND status='pending'`).run(now(), eventId);
        const changed = db.prepare(`UPDATE ${OUTBOX_TABLE} SET status='delivered',delivered_at=? WHERE event_id=? AND status='pending'`)
          .run(now(), eventId);
        if (changed.changes === 1) {
          decrementOutboxAccounting({ publisher: row.publisher, pack_slug: row.pack_slug }, now());
        }
        return changed.changes === 1;
      })();
    },
    deadLetterEvent(eventId, reason) {
      if (!reason || bytes(reason) > 4096) fail('records_invalid', 'dead-letter reason is required and bounded');
      return db.transaction(() => {
        const row = db.prepare(`SELECT publisher,pack_slug,status FROM ${OUTBOX_TABLE} WHERE event_id=?`).get(eventId) as { publisher: string; pack_slug: string; status: string } | undefined;
        if (!row || row.status !== 'pending') return false;
        db.prepare(`UPDATE ${OUTBOX_DELIVERY_TABLE} SET status='dead_letter',error=?
          WHERE event_id=? AND status='pending'`).run(reason, eventId);
        const changed = db.prepare(`UPDATE ${OUTBOX_TABLE} SET status='dead_letter',error=? WHERE event_id=? AND status='pending'`).run(reason, eventId);
        if (changed.changes === 1) {
          decrementOutboxAccounting({ publisher: row.publisher, pack_slug: row.pack_slug }, now());
        }
        return changed.changes === 1;
      })();
    },
    explainIndexes() {
      return (db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'core_records_%_idx' ORDER BY name`).all() as Array<{ name: string }>).map((row) => row.name);
    },
  };
};

export const RECORDS_TABLES = {
  rows: ROW_TABLE,
  namespaces: NAMESPACE_TABLE,
  reverse_refs: REVERSE_TABLE,
  outbox: OUTBOX_TABLE,
  outbox_deliveries: OUTBOX_DELIVERY_TABLE,
  retention: RETENTION_TABLE,
  migration_receipts: RECEIPT_TABLE,
  migrations: MIGRATION_TABLE,
  migration_steps: MIGRATION_STEP_TABLE,
  cursors: CURSOR_TABLE,
} as const;
