/** D-221 owner control plane for pack-owned Records.
 *
 * This slice is deliberately separate from the recipe/MCP execution path. A
 * registered paired UI may inspect and administer every full-ref namespace;
 * agents can reach rows only through stamped Tier-P operations and grants.
 */
import {
  RECORDS_MAX_ID_BYTES,
  RECORDS_RECIPE_BATCH_MAX,
  RecordsContractError,
  RpcError,
  isHeldRunAnchorStatus,
  isRecordsRowIncarnation,
  type HandlerSlice,
  type RecordsExportRequest,
  type RecordsGlobalQuotaSetRequest,
  type RecordsImportUndoTarget,
  type RecordsChange,
  type RecordsChangeQuery,
  type RecordsChangeReview,
  type RecordsChangeReviewRequest,
  type RecordsNamespaceView,
  type RecordsOutboxListRequest,
  type RecordsOutboxRetireRequest,
  type RecordsOwnerDeleteRequest,
  type RecordsOwnerGetRequest,
  type RecordsOwnerSearchRequest,
  type RecordsPackRef,
  type RecordsPurgeRequest,
  type RecordsQuotaSetRequest,
  type RecordsRecipeBatchScope,
  type RecordsRelatedAddress,
  type RecordsRetentionRunRequest,
  type RecordsRetentionSetRequest,
  type RecordsTrashScope,
  type RecordsTriggeredRun,
  type ServerRpcRegistry,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import { stoppedRunOutcome } from './records/outbox-runner.js';
import type { RecordsStore } from './records/store.js';
import type { InvoiceHoursReviewService } from './records/invoice-hours-review.js';
import type { BillableRetainers } from './records/billable-retainers.js';
import type { CustomerDecisionWatchService } from './customer-decision-watch.js';
import type { RecordsRecipeBatches } from './records-recipe-batches.js';
import type { SavedDataViewStore } from './saved-data-view-store.js';
import type { WsClient } from './ws-server.js';

export interface RecordsRpcDeps {
  store: RecordsStore;
  /** D-410 slice 2 — which runs nobody watched made or changed each record, for its page (the Records store forgets a
   *  record's entries when it is deleted). Absent: no record shows any. */
  runLedger?: Pick<import('./storage/run-record-ledger-store.js').RunRecordLedgerStore, 'forRecord'>;
  /** The runs' own entries, for what became of a started run that waited for an answer. Absent: it stays as the queue
   *  wrote it down. */
  runs?: Pick<AuditLogStore, 'get'>;
  /** A recipe's name, for "Made by Invoice intake". */
  recipeName?: (recipe_id: string) => string | undefined;
  customerWatches?: CustomerDecisionWatchService;
  recipeBatches?: RecordsRecipeBatches;
  expenseClaims?: import('./records/expense-claims.js').ExpenseClaims;
  invoiceHours?: InvoiceHoursReviewService;
  retainers?: BillableRetainers;
  changeReview?: {
    available(eventIds: readonly string[]): ReadonlySet<string>;
    read(input: RecordsChangeReviewRequest, client: WsClient): Promise<RecordsChangeReview>;
  };
  /** The owning pack's name, for `records.namespace.list` (`display_name`). Null or absent ⇒
   *  the namespace is listed without one; a throw names none rather than failing the list. */
  packName?: (owner: RecordsPackRef) => string | null;
}

/** Each namespace with its pack's name, when the server knows it. One lookup per pack. */
const withPackNames = (
  namespaces: RecordsNamespaceView[],
  packName: RecordsRpcDeps['packName'],
): RecordsNamespaceView[] => {
  if (packName === undefined) return namespaces;
  return namespaces.map((namespace) => {
    let name: string | null = null;
    try {
      name = packName(namespace.owner);
    } catch {
      name = null;
    }
    const display_name = typeof name === 'string' ? name.trim() : '';
    return display_name === '' ? namespace : { ...namespace, display_name };
  });
};

const requireRegisteredClient = (client: WsClient): void => {
  if (!client.instance_id) {
    throw new RpcError(
      'unauthorized',
      'records rpc requires a registered paired client',
      401,
    );
  }
};

const requireObject = (value: unknown, method: string): Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RpcError('bad_request', `${method}: args must be an object`, 400);
  }
  return value as Record<string, unknown>;
};

const requireOwner = (value: unknown, method: string): RecordsPackRef => {
  const owner = requireObject(value, method);
  if (
    typeof owner.publisher !== 'string'
    || owner.publisher.length === 0
    || typeof owner.pack_slug !== 'string'
    || owner.pack_slug.length === 0
  ) {
    throw new RpcError(
      'bad_request',
      `${method}: owner.publisher and owner.pack_slug are required`,
      400,
    );
  }
  return { publisher: owner.publisher, pack_slug: owner.pack_slug };
};

const mapStoreError = (error: unknown): never => {
  if (!(error instanceof RecordsContractError)) throw error;
  const status = error.code === 'records_not_found'
    ? 404
    : error.code === 'records_unauthorized'
      ? 403
      : error.code === 'records_conflict' || error.code === 'records_noop'
        ? 409
        : error.code === 'records_not_ready' || error.code === 'records_stale_operation'
          ? 423
          : 400;
  throw new RpcError(error.code, error.message, status, undefined, error.details);
};

const fromStore = <T>(read: () => T): T => {
  try {
    return read();
  } catch (error) {
    return mapStoreError(error);
  }
};

const recordsKindScope = (value: unknown, method: string): RecordsTrashScope => {
  const args = requireObject(value, method);
  const owner = requireOwner(args.owner, method);
  if (typeof args.entity !== 'string' || args.entity.length > 120 || !/^[a-z][a-z0-9_]*$/u.test(args.entity))
    throw new RpcError('bad_request', 'Choose a valid Records kind.', 400);
  return { owner, entity: args.entity };
};

const batchScope = (value: unknown): RecordsRecipeBatchScope => recordsKindScope(value, 'records.recipe_batch');

const batchRecordId = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > RECORDS_MAX_ID_BYTES
    || value.includes('\0') || Buffer.byteLength(value, 'utf8') > RECORDS_MAX_ID_BYTES)
    throw new RpcError('bad_request', 'Choose a valid record.', 400);
  return value;
};

const batchRecordIds = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > RECORDS_RECIPE_BATCH_MAX)
    throw new RpcError('bad_request', `Select up to ${RECORDS_RECIPE_BATCH_MAX} records.`, 400);
  return value.map(batchRecordId);
};

const fieldEditScope = (value: unknown, method: string) => {
  const args = requireObject(value, method);
  const scope = recordsKindScope(args, method);
  if (typeof args.field !== 'string' || !args.field || args.field.length > 256 || typeof args.value !== 'string') {
    throw new RpcError('bad_request', 'Choose an editable field and enter a value.', 400);
  }
  return { ...scope, field: args.field, value: args.value };
};

const duplicateField = (field: unknown): string => {
  if (typeof field !== 'string' || !field || field.length > 256) {
    throw new RpcError('bad_request', 'Choose a stored field to match.', 400);
  }
  return field;
};

const duplicateReview = (value: unknown, method: string) => {
  const args = requireObject(value, method);
  const row = (raw: unknown) => {
    const ref = requireObject(raw, method);
    if (!isRecordsRowIncarnation(ref.incarnation)) throw new RpcError('bad_request', 'Select the current record to review.', 400);
    return { id: batchRecordId(ref.id), incarnation: ref.incarnation };
  };
  return { ...recordsKindScope(args, method), match_field: duplicateField(args.match_field),
    keeper: row(args.keeper), duplicate: row(args.duplicate) };
};

const receiptId = (value: unknown, message: string): string => {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value))
    throw new RpcError('bad_request', message, 400);
  return value;
};

const batchId = (value: unknown) => receiptId(value, 'Choose a valid batch request.');
const trashId = (value: unknown) => receiptId(value, 'Choose an entry in Recently deleted.');

const relatedRow = (value: unknown, method: string): RecordsRelatedAddress => {
  const args = requireObject(value, method);
  const scope = recordsKindScope(args, method);
  if (!isRecordsRowIncarnation(args.expected_incarnation)) {
    throw new RpcError('bad_request', 'Open the exact Records row before changing its links.', 400);
  }
  return { ...scope, id: batchRecordId(args.id), expected_incarnation: args.expected_incarnation };
};

const batchRevision = (value: unknown): string => {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(value))
    throw new RpcError('bad_request', 'Review this selection before starting a batch.', 400);
  return value;
};

const importUndoTarget = (value: unknown): RecordsImportUndoTarget => {
  const args = requireObject(value, 'records.import_undo');
  const receipt_id = receiptId(args.receipt_id, 'Choose a saved import receipt.');
  return { receipt_id, owner: requireOwner(args.owner, 'records.import_undo') };
};

type RecordsRpcMethods =
  | 'records.namespace.list'
  | 'records.kind.list'
  | 'records.search'
  | 'records.get'
  | 'records.field_edit.review'
  | 'records.field_edit.apply'
  | 'records.duplicates.list'
  | 'records.duplicates.review'
  | 'records.duplicates.merge'
  | 'records.duplicates.undo'
  | 'records.recipe_batch.list'
  | 'records.recipe_batch.preview'
  | 'records.recipe_batch.start'
  | 'records.recipe_batch.retry'
  | 'records.recipe_batch.stop'
  | 'records.expense_claims.overview' | 'records.expense_claims.read' | 'records.expense_claims.create' | 'records.expense_claims.change'
  | 'records.invoice_hours.unbilled' | 'records.invoice_hours.engagements' | 'records.invoice_hours.review' | 'records.invoice_hours.apply'
  | 'records.retainers.engagements' | 'records.retainers.review' | 'records.retainers.save' | 'records.retainers.close' | 'records.retainers.reminders' | 'records.retainers.dismiss'
  | 'records.import_undo.latest'
  | 'records.import_undo.review'
  | 'records.import_undo.apply'
  | 'records.decision_watch.accounts'
  | 'records.decision_watch.read'
  | 'records.decision_watch.change'
  | 'records.decision_watch.reviews'
  | 'records.delete'
  | 'records.trash.move'
  | 'records.trash.list'
  | 'records.trash.restore'
  | 'records.trash.purge'
  | 'records.quota.set'
  | 'records.quota.set_global'
  | 'records.retention.list'
  | 'records.retention.set'
  | 'records.retention.run'
  | 'records.export'
  | 'records.outbox.list'
  | 'records.changes.list'
  | 'records.related.list'
  | 'records.related.link'
  | 'records.related.unlink'
  | 'records.changes.history'
  | 'records.changes.review'
  | 'records.outbox.retire'
  | 'records.purge'
  | 'records.accounting.audit'
  | 'records.accounting.repair';

const METHODS: readonly RecordsRpcMethods[] = [
  'records.namespace.list',
  'records.kind.list',
  'records.search',
  'records.get',
  'records.field_edit.review',
  'records.field_edit.apply',
  'records.duplicates.list',
  'records.duplicates.review',
  'records.duplicates.merge',
  'records.duplicates.undo',
  'records.recipe_batch.list',
  'records.recipe_batch.preview',
  'records.recipe_batch.start',
  'records.recipe_batch.retry',
  'records.recipe_batch.stop',
  'records.expense_claims.overview', 'records.expense_claims.read', 'records.expense_claims.create', 'records.expense_claims.change',
  'records.invoice_hours.unbilled',
  'records.invoice_hours.engagements',
  'records.invoice_hours.review',
  'records.invoice_hours.apply',
  'records.retainers.engagements',
  'records.retainers.review',
  'records.retainers.save',
  'records.retainers.close',
  'records.retainers.reminders',
  'records.retainers.dismiss',
  'records.import_undo.latest',
  'records.import_undo.review',
  'records.import_undo.apply',
  'records.decision_watch.accounts',
  'records.decision_watch.read',
  'records.decision_watch.change',
  'records.decision_watch.reviews',
  'records.delete',
  'records.trash.move',
  'records.trash.list',
  'records.trash.restore',
  'records.trash.purge',
  'records.quota.set',
  'records.quota.set_global',
  'records.retention.list',
  'records.retention.set',
  'records.retention.run',
  'records.export',
  'records.outbox.list',
  'records.changes.list',
  'records.related.list',
  'records.related.link',
  'records.related.unlink',
  'records.changes.history',
  'records.changes.review',
  'records.outbox.retire',
  'records.purge',
  'records.accounting.audit',
  'records.accounting.repair',
];

export const makeRecordsRpcHandlers = (
  deps: RecordsRpcDeps | undefined,
  savedViews?: Pick<SavedDataViewStore, 'get'>,
): HandlerSlice<ServerRpcRegistry, RecordsRpcMethods, WsClient> | undefined => {
  if (!deps) return undefined;
  const withChangeReviews = <T extends { changes: RecordsChange[] }>(feed: T, client: WsClient): T => {
    if (!deps.changeReview || client.client_kind !== 'webclient' || !client.client_token_id) return feed;
    const events = feed.changes.filter(change => change.type === 'record.updated').map(change => change.event_id);
    const available = deps.changeReview.available(events);
    return available.size ? { ...feed, changes: feed.changes.map(change => available.has(change.event_id)
      ? { ...change, review_available: true as const } : change) } : feed;
  };
  /** A started run that had to wait for an answer went on when it came. The queue writes an outcome down once, when it
   *  hands the change over, so how that run ended is read from its own entry. */
  const asItEnded = async <R extends RecordsTriggeredRun>(run: R): Promise<R> => {
    const { outcome: waited, run_id } = run.last_attempt ?? {};
    if (run_id === undefined || !isHeldRunAnchorStatus(waited)) return run;
    const entry = await deps.runs?.get(run_id);
    const status = entry?.commit_status;
    if (!entry || status === 'pending' || status === 'running' || isHeldRunAnchorStatus(status)) return run;
    return { ...run, last_attempt: { run_id, outcome: status === 'succeeded' ? status : stoppedRunOutcome(entry.errors?.[0]?.code) } };
  };
  const withRunsAsEnded = async <T extends { changes: RecordsChange[] }>(feed: T): Promise<T> => ({ ...feed,
    changes: await Promise.all(feed.changes.map(async (change) => (change.triggered_runs === undefined ? change
      : { ...change, triggered_runs: await Promise.all(change.triggered_runs.map(asItEnded)) }))) });
  const batchesFor = (client: WsClient) => {
    const instance = client.token_instance_id ?? client.instance_id;
    if (client.client_kind !== 'webclient' || !client.client_token_id || !instance)
      throw new RpcError('unauthorized', 'Open Records batches in your paired webclient.', 403);
    const batches = deps.recipeBatches;
    if (!batches) throw new RpcError('not_configured', 'Records batches are unavailable on this server.', 503);
    const actor = { token_id: client.client_token_id, instance_id: instance };
    batches.requireActor(actor);
    return { batches, actor };
  };
  const watches = (client: WsClient) => {
    requireRegisteredClient(client);
    if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'A paired webclient is required.', 401);
    if (!deps.customerWatches) throw new RpcError('not_configured', 'Customer decision watches are unavailable on this server.', 503);
    return deps.customerWatches;
  };
  const invoiceHoursFor = (client: WsClient) => {
    requireRegisteredClient(client);
    if (client.client_kind !== 'webclient' || !client.client_token_id)
      throw new RpcError('unauthorized', 'Open the hours review in your paired webclient.', 403);
    if (!deps.invoiceHours) throw new RpcError('not_configured', 'Hours review is unavailable on this server.', 503);
    return deps.invoiceHours;
  };
  const retainersFor = (client: WsClient) => {
    if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Open Monthly retainers in your paired webclient.', 403);
    if (!deps.retainers) throw new RpcError('not_configured', 'Monthly retainers are unavailable on this server.', 503);
    return deps.retainers;
  };
  const undoFor = (client: WsClient) => {
    requireRegisteredClient(client);
    if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Review import undo in your paired webclient.', 403);
    if (!deps.store.importUndo) throw new RpcError('not_configured', 'Import undo is unavailable on this server.', 503);
    return deps.store.importUndo;
  };
  const isPairedWebclient = (client: WsClient) => client.client_kind === 'webclient'
    && !!client.client_token_id && !!client.instance_id;
  const claimsFor = (client: WsClient) => {
    if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Open reimbursements in the paired webclient.', 403);
    if (!deps.expenseClaims) throw new RpcError('not_configured', 'Reimbursements are unavailable on this server.', 503);
    return deps.expenseClaims;
  };
  const relatedFor = (client: WsClient) => {
    if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Open Related records in your paired webclient.', 403);
    return deps.store.related;
  };
  const duplicatesFor = (client: WsClient) => {
    if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Review duplicates in your paired webclient.', 403);
    if (!deps.store.duplicates) throw new RpcError('not_configured', 'Duplicate review is unavailable on this server.', 503);
    return deps.store.duplicates;
  };
  const trashFor = (client: WsClient) => {
    requireRegisteredClient(client);
    if (client.client_kind !== 'webclient') throw new RpcError('unauthorized', 'Open Recently deleted in your paired webclient.', 403);
    if (!deps.store.trash) throw new RpcError('not_configured', 'Recently deleted is unavailable on this server.', 503);
    return deps.store.trash;
  };
  return {
    methods: [...METHODS],
    handlers: {
      'records.field_edit.review': async (args, client) => {
        if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Edit Records in your paired webclient.', 403);
        const scope = fieldEditScope(args, 'records.field_edit.review');
        return fromStore(() => deps.store.reviewFieldEdit({ ...scope, record_ids: batchRecordIds(args.record_ids) }));
      },
      'records.field_edit.apply': async (args, client) => {
        if (!isPairedWebclient(client)) throw new RpcError('unauthorized', 'Edit Records in your paired webclient.', 403);
        const scope = fieldEditScope(args, 'records.field_edit.apply');
        return fromStore(() => deps.store.applyFieldEdit({
          ...scope, request_id: receiptId(args.request_id, 'Choose a valid edit request.'),
          review_revision: args.review_revision, rows: args.rows,
        }));
      },
      'records.duplicates.list': async (args, client) => {
        const duplicates = duplicatesFor(client);
        const scope = recordsKindScope(args, 'records.duplicates.list');
        return fromStore(() => duplicates.list({ ...scope, pair_offset: args.pair_offset, history_offset: args.history_offset,
          ...(args.match_field === undefined ? {} : { match_field: duplicateField(args.match_field) }) }));
      },
      'records.duplicates.review': async (args, client) => {
        const duplicates = duplicatesFor(client);
        return fromStore(() => duplicates.review(duplicateReview(args, 'records.duplicates.review')));
      },
      'records.duplicates.merge': async (args, client) => {
        const duplicates = duplicatesFor(client);
        const review = duplicateReview(args, 'records.duplicates.merge');
        return fromStore(() => duplicates.merge({ ...review, request_id: receiptId(args.request_id, 'Choose a valid merge request.'),
          review_revision: args.review_revision, take_fields: args.take_fields }));
      },
      'records.duplicates.undo': async (args, client) => {
        const duplicates = duplicatesFor(client);
        const scope = recordsKindScope(args, 'records.duplicates.undo');
        return duplicates.undo({ ...scope, receipt_id: receiptId(args.receipt_id, 'Choose a saved merge receipt.') }).catch(mapStoreError);
      },
      'records.expense_claims.overview': async (args, client) => claimsFor(client).overview(args?.period),
      'records.expense_claims.read': async (args, client) => claimsFor(client).read(args?.id),
      'records.expense_claims.create': async (args, client) => claimsFor(client).create(args),
      'records.expense_claims.change': async (args, client) => claimsFor(client).change(args),
      'records.invoice_hours.unbilled': async (args, client) => {
        const review = invoiceHoursFor(client);
        requireObject(args, 'records.invoice_hours.unbilled');
        return fromStore(() => review.unbilled(args));
      },
      'records.invoice_hours.engagements': async (args, client) => {
        const review = invoiceHoursFor(client);
        requireObject(args, 'records.invoice_hours.engagements');
        return fromStore(() => review.engagements(args));
      },
      'records.invoice_hours.review': async (args, client) => {
        const review = invoiceHoursFor(client);
        requireObject(args, 'records.invoice_hours.review');
        return fromStore(() => review.review(args));
      },
      'records.invoice_hours.apply': async (args, client) => {
        const review = invoiceHoursFor(client);
        requireObject(args, 'records.invoice_hours.apply');
        return fromStore(() => review.apply(args));
      },
      'records.retainers.engagements': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.engagements');
        return fromStore(() => retainers.engagements(args));
      },
      'records.retainers.review': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.review');
        return fromStore(() => retainers.review(args));
      },
      'records.retainers.save': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.save');
        return fromStore(() => retainers.save(args));
      },
      'records.retainers.close': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.close');
        return fromStore(() => retainers.close(args));
      },
      'records.retainers.reminders': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.reminders');
        return fromStore(() => ({ reminders: retainers.reminders() }));
      },
      'records.retainers.dismiss': async (args, client) => {
        const retainers = retainersFor(client);
        requireObject(args, 'records.retainers.dismiss');
        return fromStore(() => retainers.dismiss(args));
      },
      'records.import_undo.latest': async (args, client) => {
        const undo = undoFor(client);
        const input = requireObject(args, 'records.import_undo.latest');
        const runId = input.run_id;
        if (runId !== undefined && (typeof runId !== 'string' || !runId || runId.length > 256 || runId.includes('\0')))
          throw new RpcError('bad_request', 'Choose a valid import run.', 400);
        return undo.latest(requireOwner(input.owner, 'records.import_undo.latest'), runId);
      },
      'records.import_undo.review': async (args, client) => {
        const undo = undoFor(client);
        const target = importUndoTarget(args);
        const offset = args.offset ?? 0;
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000)
          throw new RpcError('bad_request', 'Choose a valid page of the undo review.', 400);
        return undo.review(target, offset).catch(mapStoreError);
      },
      'records.import_undo.apply': async (args, client) => {
        const undo = undoFor(client);
        const target = importUndoTarget(args);
        if (typeof args.revision !== 'string' || !/^[a-f0-9]{64}$/u.test(args.revision))
          throw new RpcError('bad_request', 'Review undo before applying it.', 400);
        return undo.apply(target, args.revision).catch(mapStoreError);
      },
      'records.recipe_batch.list': async (args, client) => ({
        batches: batchesFor(client).batches.list({ ...batchScope(args),
          ...(args.include_batch_id === undefined ? {} : { include_batch_id: batchId(args.include_batch_id) }) }),
      }),
      'records.recipe_batch.preview': async (args, client) => {
        const { batches } = batchesFor(client);
        const scope = batchScope(args);
        const source = args.source_batch_id === undefined ? undefined : batchId(args.source_batch_id);
        return fromStore(() => batches.preview(source !== undefined && args.record_ids === undefined
          ? { ...scope, source_batch_id: source }
          : { ...scope, record_ids: batchRecordIds(args.record_ids), ...(source ? { source_batch_id: source } : {}) }));
      },
      'records.recipe_batch.start': async (args, client) => {
        const { batches, actor } = batchesFor(client);
        return fromStore(() => batches.start({
          ...batchScope(args), record_ids: batchRecordIds(args?.record_ids),
          ...(args.source_batch_id === undefined ? {} : { source_batch_id: batchId(args.source_batch_id) }),
          request_id: batchId(args?.request_id), selection_revision: batchRevision(args?.selection_revision),
          recipe_id: batchRecordId(args?.recipe_id), recipe_revision: batchRevision(args?.recipe_revision),
        }, actor));
      },
      'records.recipe_batch.retry': async (args, client) => {
        const { batches } = batchesFor(client);
        const attempt = args?.expected_attempt;
        if (!Number.isSafeInteger(attempt) || attempt < 1)
          throw new RpcError('bad_request', 'Choose the attempt to retry.', 400);
        return batches.retry({ batch_id: batchId(args?.batch_id), record_id: batchRecordId(args?.record_id), expected_attempt: attempt });
      },
      'records.recipe_batch.stop': async (args, client) => batchesFor(client).batches.stopBatch(batchId(args?.batch_id)),
      'records.namespace.list': async (_args, client) => {
        requireRegisteredClient(client);
        return fromStore(() => ({
          namespaces: withPackNames(deps.store.listNamespaces(), deps.packName),
          global_quota: deps.store.getGlobalQuota(),
          ...(client.client_kind === 'webclient' && deps.store.trash ? { recently_deleted: true as const } : {}),
        }));
      },
      'records.kind.list': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.kind.list');
        const owner = requireOwner(raw.owner, 'records.kind.list');
        return fromStore(() => ({ kinds: deps.store.listKinds(owner).map(kind =>
          isPairedWebclient(client) && deps.store.duplicates?.available({ owner, entity: kind.kind })
            ? { ...kind, can_review_duplicates: true as const } : kind) }));
      },
      'records.search': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.search') as unknown as RecordsOwnerSearchRequest;
        return fromStore(() => deps.store.ownerSearch({
          owner: requireOwner(raw.owner, 'records.search'),
          entity: raw.entity,
          ...(raw.filters !== undefined ? { filters: raw.filters } : {}),
          ...(raw.sort !== undefined ? { sort: raw.sort } : {}),
          ...(raw.cursor !== undefined ? { cursor: raw.cursor } : {}),
          ...(raw.limit !== undefined ? { limit: raw.limit } : {}),
          ...(raw.include_orphaned !== undefined ? { include_orphaned: raw.include_orphaned } : {}),
          ...(raw.group_by !== undefined ? { group_by: raw.group_by } : {}),
          ...(raw.group_key !== undefined ? { group_key: raw.group_key } : {}),
        }));
      },
      'records.get': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.get') as unknown as RecordsOwnerGetRequest;
        if (raw.expected_incarnation !== undefined && !isRecordsRowIncarnation(raw.expected_incarnation)) {
          throw new RpcError('bad_request', 'Invalid Records row identity.', 400);
        }
        const owner = requireOwner(raw.owner, 'records.get');
        const inspected = fromStore(() => deps.store.ownerInspect(owner, raw.entity, raw.id, raw.expected_incarnation));
        if (inspected.record === null) return inspected;
        const result = client.client_kind === 'webclient' && client.client_token_id
          ? { ...inspected, history_available: true as const,
            ...(isPairedWebclient(client) ? { related_records_available: true as const } : {}) } : inspected;
        // D-410 slice 2 — what runs nobody watched made or changed it, each with its run (§8, §17).
        if (deps.runLedger === undefined || typeof raw.id !== 'string') return result;
        const made_or_changed = deps.runLedger.forRecord({ kind: 'records', publisher: owner.publisher, pack_slug: owner.pack_slug,
          entity: raw.entity, id: raw.id }).map((entry) => {
          const recipe_name = entry.recipe_id !== undefined ? deps.recipeName?.(entry.recipe_id) : undefined;
          return recipe_name !== undefined ? { ...entry, recipe_name } : entry;
        });
        return made_or_changed.length > 0 ? { ...result, made_or_changed } : result;
      },
      'records.related.list': async (args, client) => {
        const related = relatedFor(client);
        const method = 'records.related.list';
        const row = relatedRow(args?.row, method);
        if (args.before === undefined) return fromStore(() => related.list({ row }));
        const before = requireObject(args.before, method);
        const { linked_at } = before;
        if (typeof linked_at !== 'number' || !Number.isSafeInteger(linked_at) || linked_at < 0) {
          throw new RpcError('bad_request', 'Choose a valid page of related records.', 400);
        }
        const link_id = receiptId(before.link_id, 'Choose a valid page of related records.');
        return fromStore(() => related.list({ row, before: { linked_at, link_id } }));
      },
      'records.related.link': async (args, client) => {
        const records = relatedFor(client);
        const method = 'records.related.link';
        return fromStore(() => records.link({ row: relatedRow(args?.row, method), related: relatedRow(args?.related, method) }));
      },
      'records.related.unlink': async (args, client) => {
        const related = relatedFor(client);
        const row = relatedRow(args?.row, 'records.related.unlink');
        const link_id = receiptId(args?.link_id, 'Choose a valid record link.');
        return fromStore(() => related.unlink({ row, link_id }));
      },
      'records.decision_watch.accounts': async (args, client) => watches(client).accounts(args?.query),
      'records.decision_watch.read': async (args, client) => fromStore(() => watches(client).read(args)),
      'records.decision_watch.change': async (args, client) => fromStore(() => watches(client).change(args)),
      'records.decision_watch.reviews': async (_args, client) => fromStore(() => watches(client).reviews()),
      'records.delete': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.delete') as unknown as RecordsOwnerDeleteRequest;
        if (raw.expected_incarnation !== undefined && !isRecordsRowIncarnation(raw.expected_incarnation)) {
          throw new RpcError('bad_request', 'Invalid Records row identity.', 400);
        }
        return fromStore(() => deps.store.ownerDelete({
          owner: requireOwner(raw.owner, 'records.delete'),
          entity: raw.entity,
          id: raw.id,
          expected_version: raw.expected_version,
          expected_revision: raw.expected_revision,
          expected_incarnation: raw.expected_incarnation,
          principal: 'user_self',
        }));
      },
      'records.trash.move': async (args, client) => {
        const trash = trashFor(client);
        const scope = recordsKindScope(args, 'records.trash.move');
        const { expected_incarnation, expected_version, expected_revision, id } = args;
        if (!isRecordsRowIncarnation(expected_incarnation) || !Number.isSafeInteger(expected_version) || expected_version < 1
          || !Number.isSafeInteger(expected_revision) || expected_revision < 0) {
          throw new RpcError('bad_request', 'Refresh the record before moving it.', 400);
        }
        return fromStore(() => trash.move({ ...scope, id: batchRecordId(id), expected_incarnation, expected_version, expected_revision }));
      },
      'records.trash.list': async (args, client) => {
        const trash = trashFor(client);
        const scope = recordsKindScope(args, 'records.trash.list');
        if (args.before === undefined) return trash.list(scope).catch(mapStoreError);
        const before = requireObject(args.before, 'records.trash.list');
        const at = before.deleted_at;
        if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) {
          throw new RpcError('bad_request', 'Choose a valid page in Recently deleted.', 400);
        }
        return trash.list({ ...scope, before: { deleted_at: at, trash_id: trashId(before.trash_id) } }).catch(mapStoreError);
      },
      'records.trash.restore': async (args, client) => {
        const trash = trashFor(client);
        return trash.restore({ ...recordsKindScope(args, 'records.trash.restore'), trash_id: trashId(args.trash_id) }).catch(mapStoreError);
      },
      'records.trash.purge': async (args, client) => {
        const trash = trashFor(client);
        return fromStore(() => trash.purge({ ...recordsKindScope(args, 'records.trash.purge'), trash_id: trashId(args.trash_id) }));
      },
      'records.quota.set': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.quota.set') as unknown as RecordsQuotaSetRequest;
        return fromStore(() => deps.store.setQuota(
          requireOwner(raw.owner, 'records.quota.set'),
          {
            ...(raw.row_limit !== undefined ? { row_limit: raw.row_limit } : {}),
            ...(raw.byte_limit !== undefined ? { byte_limit: raw.byte_limit } : {}),
            ...(raw.outbox_limit !== undefined ? { outbox_limit: raw.outbox_limit } : {}),
          },
        ));
      },
      'records.quota.set_global': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(
          args,
          'records.quota.set_global',
        ) as unknown as RecordsGlobalQuotaSetRequest;
        return fromStore(() => deps.store.setGlobalQuota({
          ...(raw.row_limit !== undefined ? { row_limit: raw.row_limit } : {}),
          ...(raw.byte_limit !== undefined ? { byte_limit: raw.byte_limit } : {}),
          ...(raw.outbox_limit !== undefined ? { outbox_limit: raw.outbox_limit } : {}),
        }));
      },
      'records.retention.list': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.retention.list');
        const owner = requireOwner(raw.owner, 'records.retention.list');
        return { policies: fromStore(() => deps.store.getRetention(owner)) };
      },
      'records.retention.set': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.retention.set') as unknown as RecordsRetentionSetRequest;
        fromStore(() => deps.store.setRetention(
          requireOwner(raw.owner, 'records.retention.set'),
          raw.entity,
          raw.policy,
        ));
        return { ok: true as const };
      },
      'records.retention.run': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.retention.run') as unknown as RecordsRetentionRunRequest;
        return fromStore(() => deps.store.runRetention(
          requireOwner(raw.owner, 'records.retention.run'),
          undefined,
          raw.batch_size,
        ));
      },
      'records.export': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.export') as unknown as RecordsExportRequest;
        const owner = requireOwner(raw.owner, 'records.export');
        if (raw.format !== undefined && raw.format !== 'json' && raw.format !== 'csv') {
          throw new RpcError('bad_request', 'records.export: format must be json or csv', 400);
        }
        return fromStore(() => raw.format === 'csv'
          ? deps.store.exportNamespaceCsv(owner, raw.entity)
          : deps.store.exportNamespace(owner, raw.entity));
      },
      'records.outbox.list': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.outbox.list') as unknown as RecordsOutboxListRequest;
        const overview = fromStore(() => deps.store.getOutboxOverview(
          requireOwner(raw.owner, 'records.outbox.list'),
          raw.status,
          raw.limit,
        ));
        return { ...overview, events: await Promise.all(overview.events.map(async (event) =>
          ({ ...event, deliveries: await Promise.all(event.deliveries.map(asItEnded)) }))) };
      },
      /** P2/F2 — the owner's change-review feed. Read-only; the store owns
       *  every bound check (see its note on why the cast above makes it the
       *  only validator). Fields are named one by one rather than spread, so a
       *  key the wire invents cannot reach the query. */
      'records.changes.list': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.changes.list') as unknown as RecordsChangeQuery;
        const owner = requireOwner(raw.owner, 'records.changes.list');
        if (raw.review_view_id !== undefined && savedViews !== undefined) {
          const view = savedViews.get(raw.review_view_id);
          if (view === null) throw new RpcError('not_found', 'This saved view is no longer available.', 404);
          const definition = view.definition;
          if (definition.tab !== 'records' || definition.entity === null || definition.owner === null
            || definition.owner.publisher !== owner.publisher || definition.owner.pack_slug !== owner.pack_slug
            || (raw.entity !== undefined && raw.entity !== definition.entity)) {
            throw new RpcError('conflict', 'The saved view’s Records scope changed. Reopen the view to review its changes.', 409);
          }
          const entity = definition.entity;
          const feed = fromStore(() => deps.store.listChanges({
            owner, entity, after: view.review?.reviewed_through, limit: raw.limit,
          }, view.id));
          return { ...withChangeReviews(await withRunsAsEnded(feed), client), review_view: { id: view.id, revision: view.revision, review: view.review } };
        }
        const feed = fromStore(() => deps.store.listChanges({
          owner,
          ...(raw.after === undefined ? {} : { after: raw.after }),
          ...(raw.entity === undefined ? {} : { entity: raw.entity }),
          ...(raw.limit === undefined ? {} : { limit: raw.limit }),
        }));
        return withChangeReviews(await withRunsAsEnded(feed), client);
      },
      'records.changes.history': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient' || !client.client_token_id)
          throw new RpcError('unauthorized', 'Open Records history in your paired webclient.', 403);
        const scope = recordsKindScope(args, 'records.changes.history');
        const { expected_incarnation, before_revision, limit } = args;
        return withChangeReviews(await withRunsAsEnded(fromStore(() => deps.store.listRecordHistory({
          ...scope, id: batchRecordId(args.id), expected_incarnation,
          ...(before_revision === undefined ? {} : { before_revision }),
          ...(limit === undefined ? {} : { limit }),
        }))), client);
      },
      'records.changes.review': async (args, client) => {
        requireRegisteredClient(client);
        if (client.client_kind !== 'webclient' || !client.client_token_id)
          throw new RpcError('unauthorized', 'Review Records changes in your paired webclient.', 403);
        if (!deps.changeReview) throw new RpcError('not_configured', 'Records change reviews are unavailable.', 503);
        const raw = requireObject(args, 'records.changes.review');
        const owner = requireOwner(raw.owner, 'records.changes.review');
        const event_id = receiptId(raw.event_id, 'Choose a valid Records change.');
        try { return await deps.changeReview.read({ owner, event_id }, client); }
        catch (error) { return mapStoreError(error); }
      },
      'records.outbox.retire': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.outbox.retire') as unknown as RecordsOutboxRetireRequest;
        return {
          retired: fromStore(() => deps.store.retireOutboxEvent(
            requireOwner(raw.owner, 'records.outbox.retire'),
            raw.event_id,
            raw.confirmation,
          )),
        };
      },
      'records.purge': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.purge') as unknown as RecordsPurgeRequest;
        return fromStore(() => deps.store.ownerPurgeNamespace(
          requireOwner(raw.owner, 'records.purge'),
          raw.confirmation,
        ));
      },
      'records.accounting.audit': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.accounting.audit');
        return fromStore(() => deps.store.auditAccounting(
          requireOwner(raw.owner, 'records.accounting.audit'),
        ));
      },
      'records.accounting.repair': async (args, client) => {
        requireRegisteredClient(client);
        const raw = requireObject(args, 'records.accounting.repair');
        return fromStore(() => deps.store.repairAccounting(
          requireOwner(raw.owner, 'records.accounting.repair'),
        ));
      },
    },
  };
};
