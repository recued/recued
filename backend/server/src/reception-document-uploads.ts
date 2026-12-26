import type Database from 'better-sqlite3';
import {
  DAY_MS, DOCUMENT_CHECKLIST_DROP_CONFIG, DOCUMENT_CHECKLIST_ITEM_MAX, DOCUMENT_EXPIRY_LOOKAHEAD_DAYS, DOCUMENT_INTAKE_DROP_CONFIG, DOCUMENT_INTAKE_ITEM, DOCUMENT_INTAKE_OWNER, DROP_LINK_ALLOWED_MIME_TYPES,
  DROP_LINK_DISPLAY_NAME_MAX, DROP_LINK_EXPIRY_DAYS_DEFAULT, DROP_LINK_SIZE_CAP_DEFAULT_BYTES,
  RecordsContractError, RpcError, isDocumentChecklistEndpoint, isDocumentUploadEndpoint, isRecordsExecutionBinding, isRecordsRowIncarnation, localDayAsDateOnly,
  type ApprovedDocumentReview, type DocumentChecklistRead, type DocumentChecklistSelection, type DocumentUploadChange, type DocumentUploadTarget, type DocumentUploadView,
  type MonthlyDocumentChange, type MonthlyDocumentCycle, type DocumentValidity, type ExpiringDocumentsPage, type ExpiringDocumentsRequest, type PendingDocumentUpload, type SharedDocumentChecklist,
  type DropLinkConfig, type EndpointSummary, type RecordsAuthorBinding, type RecordsExecutionBinding,
} from '@recued/contracts';
import { isInboundFileRecordId, isOriginalInboundFile, type InboundFileCollection } from './collections/file/inbound-file-collection.js';
import { buildShareUrl } from './ports/reception/token-primitives.js';
import type { DocumentArrivals } from './reception-document-arrivals.js';
import { createKnownSender, makeRequestedUploadEndpoint, oneLine, stageRequestedUpload, typedSender } from './reception-requested-upload.js';
import type { RecordsStore } from './records/store.js';
import { createMonthlyDocumentRequests, type MonthlyDocumentDraft } from './reception-document-monthly.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { DropBlobStore, DropBlobSummary } from './storage/reception-drop-store.js';

interface Binding {
  endpoint_id: string;
  document_id: string;
  document_incarnation: string;
  request_id: string;
  request_incarnation: string;
  declined_at: number | null;
  checklist_endpoint_id: string | null;
  replaces_revision: number | null;
}

interface ApprovedValidity {
  document_id: string;
  document_incarnation: string;
  request_incarnation: string;
  file_id: string;
  received_at: string;
  valid_through: string;
}

interface ChecklistRow {
  endpoint_id: string;
  request_id: string;
  request_incarnation: string;
  items_json: string;
  /** The send claim of the reminder that took this link to the client; null for a link the owner shared. */
  reminder_id: string | null;
  /** From when the same list may be reminded of again; null for a link the owner shared. */
  reminder_due_at: number | null;
  /** The address that reminder went to; null for a link the owner shared. */
  reminder_to: string | null;
}
type ChecklistScope = Pick<ChecklistRow, 'request_id' | 'request_incarnation'>;
type ChecklistStatus = NonNullable<SharedDocumentChecklist['active']>['items'][number]['state'];

interface MintOptions {
  actor: string;
  pepper: Buffer;
  baseUrl: string;
  checkEnable: (endpoint: EndpointSummary, now: number) => void;
}

/** What a reminder about missing documents rests on, as it stands now (`document-reminders.ts`). */
export interface DocumentReminderRequest {
  target: DocumentUploadTarget;
  open: boolean;
  client_name: string;
  client_email: string;
  matter: string;
  /** The documents the reminder names, in its order; null when one of them is no longer a missing document of this request. */
  items: DocumentChecklistSelection[] | null;
  /** The ids of those of `items` that have been handed in and wait for the owner's look. */
  handed_in: string[];
  /** The links earlier reminders of this request went out with, newest first, also those that have ended. */
  links: { endpoint_id: string; reminder_id: string; expires_at: number; due_at: number; works: boolean }[];
}

type UploadReview = Extract<DocumentUploadChange, { action: 'confirm' | 'decline' }>;
type SavedFileReview = Extract<DocumentUploadChange, { action: 'confirm_saved_file' }>;

const missing = () => new RpcError('not_found', 'This checklist item was removed or replaced.', 404);
const conflict = (message: string) => new RpcError('document_request_changed', message, 409);
const checklistGone = () => new RpcError('not_found', 'This shared checklist is no longer available.', 410);
const isTarget = (target: unknown): target is DocumentUploadTarget => !!target && typeof target === 'object'
  && 'id' in target && typeof target.id === 'string' && target.id.length > 0 && target.id.length <= 256
  && 'incarnation' in target && isRecordsRowIncarnation(target.incarnation);
const itemsOf = (checklist: ChecklistRow): DocumentChecklistSelection[] =>
  JSON.parse(checklist.items_json) as DocumentChecklistSelection[];
const isDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const day = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value;
};
const checkedDate = (value: unknown): string => {
  if (!isDay(value)) throw new RpcError('bad_request', 'Enter a valid date for Valid through.', 400);
  return value;
};
export const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A reminder's link is for whoever the reminder went to. Once the owner has corrected the client's address, the one who
 *  got it at the old address has no business on that client's list (2026-12-25). A link the owner shared names no address. */
const forThisAddress = ({ reminder_to }: Pick<ChecklistRow, 'reminder_to'>, client_email: unknown): boolean =>
  reminder_to === null || typeof client_email === 'string' && sameAddress(reminder_to, client_email);
/** Lets the clock move on. The papers of a request stand in the order they were saved in, and two saved within the same
 *  millisecond stand in none. */
const nextMillisecond = (): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); };
/** What the client's page is headed: whose papers, and of which month. The name gives way, never the month. */
const checklistTitle = (client: string, period?: string) => `Document checklist for ${oneLine(client, 60)}${
  period ? `, ${new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}` : ''}`;
const dropConfig = (label: string, kind: DropLinkConfig['link_kind']): DropLinkConfig => ({
  display_name: oneLine(label, DROP_LINK_DISPLAY_NAME_MAX),
  link_kind: kind, expiry_days: DROP_LINK_EXPIRY_DAYS_DEFAULT,
  size_cap_bytes: DROP_LINK_SIZE_CAP_DEFAULT_BYTES, allowed_mime_types: DROP_LINK_ALLOWED_MIME_TYPES,
  max_uploads_per_endpoint_per_day: kind === 'one_time' ? 1 : DOCUMENT_CHECKLIST_ITEM_MAX,
  required_visitor_fields: { name: 'optional', email: 'optional', description: 'optional' },
  on_upload: { create_data_file_entity: true, auto_attach_to_contact: false },
});

export const createReceptionDocumentUploads = (deps: {
  db: Database.Database;
  records: Pick<RecordsStore, 'getNamespaceState' | 'reviewSnapshot' | 'ownerSearch' | 'execute'>;
  updateBinding: () => RecordsAuthorBinding | undefined;
  createBinding?: (entity: 'request' | typeof DOCUMENT_INTAKE_ITEM) => RecordsAuthorBinding | undefined;
  endpoints: PublicEndpointRegistryStore;
  drops: DropBlobStore;
  files: Pick<InboundFileCollection, 'get' | 'ingestStored' | 'attachmentLifecycle'>;
  now: () => number;
  timeZone?: () => string;
}) => {
  const { db, records, endpoints, drops, files } = deps;
  const retainedFiles = files.attachmentLifecycle;
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS remove_document_validity_after_delete AFTER DELETE ON core_records
    WHEN OLD.publisher='${DOCUMENT_INTAKE_OWNER.publisher}' AND OLD.pack_slug='${DOCUMENT_INTAKE_OWNER.pack_slug}'
    BEGIN
      DELETE FROM reception_document_validity WHERE
        (OLD.kind='${DOCUMENT_INTAKE_ITEM}' AND document_incarnation=OLD.resource_incarnation)
        OR (OLD.kind='request' AND request_incarnation=OLD.resource_incarnation);
    END;
  `);
  if (retainedFiles) {
    // This pack stores file refs in Records text slots. Keep a binding while its
    // exact row references the version, including through slot migrations.
    const slots = (db.prepare('PRAGMA table_info(core_records)').all() as { name: string }[])
      .map(column => column.name).filter(name => /^[st]\d+$/u.test(name));
    const intakeRow = `OLD.publisher='${DOCUMENT_INTAKE_OWNER.publisher}' AND OLD.pack_slug='${DOCUMENT_INTAKE_OWNER.pack_slug}' AND OLD.kind='${DOCUMENT_INTAKE_ITEM}'`;
    const binding = "kind='document_intake' AND owner_id=OLD.resource_incarnation";
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS release_document_intake_file_after_delete AFTER DELETE ON core_records
      WHEN ${intakeRow} BEGIN
        DELETE FROM file_attachment_bindings WHERE ${binding};
      END;
      CREATE TRIGGER IF NOT EXISTS release_document_intake_file_after_edit AFTER UPDATE ON core_records
      WHEN ${intakeRow} BEGIN
        DELETE FROM file_attachment_bindings WHERE ${binding}
          AND (OLD.resource_incarnation IS NOT NEW.resource_incarnation
            OR NOT (${slots.map(name => `version_id IS NEW.${name}`).join(' OR ')}));
      END;
    `);
  }
  const byEndpoint = db.prepare('SELECT * FROM reception_document_requests WHERE endpoint_id = ?');
  const byDocument = db.prepare(`
    SELECT d.* FROM reception_document_requests d
      WHERE d.document_id = ? AND d.document_incarnation = ?
      ORDER BY d.rowid DESC LIMIT 1
  `);
  const insert = db.prepare(`
    INSERT INTO reception_document_requests
      (endpoint_id, document_id, document_incarnation, request_id, request_incarnation, checklist_endpoint_id, replaces_revision)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const decline = db.prepare('UPDATE reception_document_requests SET declined_at = ? WHERE endpoint_id = ?');
  const bindingFor = (endpoint: string) => byEndpoint.get(endpoint) as Binding | undefined;
  const latest = (target: DocumentUploadTarget) => byDocument.get(target.id, target.incarnation) as Binding | undefined;
  const readValidity = db.prepare<[string], ApprovedValidity>('SELECT * FROM reception_document_validity WHERE document_incarnation=?');
  const writeValidity = db.prepare(`
    INSERT INTO reception_document_validity(document_incarnation,document_id,request_incarnation,file_id,received_at,valid_through)
    VALUES (?,?,?,?,?,?) ON CONFLICT(document_incarnation) DO UPDATE SET document_id=excluded.document_id,
      request_incarnation=excluded.request_incarnation, file_id=excluded.file_id, received_at=excluded.received_at,
      valid_through=excluded.valid_through
  `);
  const removeValidity = db.prepare('DELETE FROM reception_document_validity WHERE document_incarnation=?');
  const expiryPage = db.prepare<[string, string, string, string], ApprovedValidity>(`
    SELECT * FROM reception_document_validity WHERE valid_through<=?
      AND (valid_through>? OR (valid_through=? AND document_incarnation>?))
      ORDER BY valid_through,document_incarnation LIMIT 51
  `);
  const checklistByEndpoint = db.prepare('SELECT * FROM reception_document_checklists WHERE endpoint_id=?');
  const activeByRequest = db.prepare(`
    SELECT c.* FROM reception_document_checklists c JOIN public_endpoint_registry e USING(endpoint_id)
    WHERE c.request_id=? AND c.request_incarnation=? AND e.revoked_at IS NULL AND e.expires_at>?
    ORDER BY e.created_at DESC, c.rowid DESC
  `);
  const reminderLinks = db.prepare(`
    SELECT c.endpoint_id, c.reminder_id, c.reminder_to, c.reminder_due_at AS due_at, e.expires_at, e.enabled=1 AND e.revoked_at IS NULL AND e.expires_at>? AS works
    FROM reception_document_checklists c JOIN public_endpoint_registry e USING(endpoint_id)
    WHERE c.request_id=? AND c.request_incarnation=? AND c.reminder_id IS NOT NULL
    ORDER BY e.created_at DESC, c.rowid DESC
  `);
  const knownSender = createKnownSender(db, endpoints);
  /** Newest first. The owner shares one at a time; a reminder makes one of its own beside those the client has (2026-12-24),
   *  so an older email's link runs to its own end instead of meeting the client dead. */
  const addressOf = (request_id: string): unknown => records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', request_id)?.record.client_email;
  const activeChecklists = (id: string, incarnation: string): ChecklistRow[] => {
    const rows = activeByRequest.all(id, incarnation, deps.now()) as ChecklistRow[];
    if (rows.every(({ reminder_to }) => reminder_to === null)) return rows;
    return rows.filter(row => forThisAddress(row, addressOf(id)));
  };
  const activeChecklist = (id: string, incarnation: string): ChecklistRow | undefined => activeChecklists(id, incarnation)[0];
  const activeEndpoint = (id: string) => {
    const endpoint = endpoints.findById(id);
    return endpoint && endpoint.revoked_at === null && endpoint.expires_at !== null && endpoint.expires_at > deps.now() ? endpoint : null;
  };

  const checkedBinding = (binding: RecordsAuthorBinding | undefined, entity: string, action: 'create' | 'update'): RecordsExecutionBinding => {
    const state = records.getNamespaceState(DOCUMENT_INTAKE_OWNER);
    if (state?.state !== 'ready' || !isRecordsExecutionBinding(binding)
      || binding.owner.publisher !== DOCUMENT_INTAKE_OWNER.publisher
      || binding.owner.pack_slug !== DOCUMENT_INTAKE_OWNER.pack_slug
      || binding.action !== action || binding.entity !== entity
      || binding.pack_version !== state.version || binding.storage_schema_hash !== state.storage_schema_hash
      || binding.declaration_hash !== state.declaration_hash) {
      throw new RpcError('not_configured', 'The Client Document Intake checklist is unavailable.', 503);
    }
    return binding;
  };

  const updateBinding = () => checkedBinding(deps.updateBinding(), DOCUMENT_INTAKE_ITEM, 'update');

  const readTarget = (target: DocumentUploadTarget) => {
    if (!isTarget(target)) {
      throw new RpcError('bad_request', 'Open a checklist item to request a file.', 400);
    }
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') {
      throw new RpcError('not_configured', 'The Client Document Intake checklist is unavailable.', 503);
    }
    const document = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, DOCUMENT_INTAKE_ITEM, target.id);
    if (!document || document.incarnation !== target.incarnation) throw missing();
    const { label, request_ref: parent } = document.record;
    if (typeof label !== 'string' || !label.trim()
      || typeof parent !== 'string' || !parent.startsWith('request/') || parent.length <= 'request/'.length) {
      throw missing();
    }
    const request = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', parent.slice('request/'.length));
    if (!request || typeof request.record.client_name !== 'string') throw missing();
    return { document: document.record, request, label, client_name: request.record.client_name };
  };

  const belongsTo = (binding: Binding, row: ReturnType<typeof readTarget>): boolean =>
    binding.request_id === row.request.record.id && binding.request_incarnation === row.request.incarnation;

  const validityFor = (target: DocumentUploadTarget, row: ReturnType<typeof readTarget>): ApprovedValidity | undefined => {
    const entry = readValidity.get(target.incarnation);
    if (entry && row.document.status === 'received' && entry.document_id === target.id
      && entry.request_incarnation === row.request.incarnation && row.document.file_ref === entry.file_id
      && row.document.received_at === entry.received_at) return entry;
  };
  const expiryDays = () => {
    const today = localDayAsDateOnly(deps.now(), deps.timeZone?.());
    return { today: new Date(today).toISOString().slice(0, 10),
      cutoff: new Date(today + DAY_MS * DOCUMENT_EXPIRY_LOOKAHEAD_DAYS).toISOString().slice(0, 10) };
  };
  const validityStatus = (valid_through: string, days = expiryDays()): DocumentValidity => ({
    valid_through, status: valid_through < days.today ? 'expired' : valid_through <= days.cutoff ? 'expiring' : 'valid',
  });
  const approvedReview = (row: ReturnType<typeof readTarget>, validity?: ApprovedValidity): ApprovedDocumentReview | undefined => {
    const { document, request } = row;
    if (document.status !== 'received' || !isInboundFileRecordId(document.file_ref) || typeof document.received_at !== 'string') return;
    return { request_incarnation: request.incarnation, expected_version: document._record.version,
      expected_revision: document._record.revision, expected_valid_through: validity?.valid_through ?? null };
  };
  const requireApprovedReview = (target: DocumentUploadTarget, expected: ApprovedDocumentReview) => {
    const row = readTarget(target);
    const validity = validityFor(target, row);
    const current = approvedReview(row, validity);
    if (!current || current.request_incarnation !== expected.request_incarnation || current.expected_version !== expected.expected_version
      || current.expected_revision !== expected.expected_revision || current.expected_valid_through !== expected.expected_valid_through) {
      throw conflict('The accepted document changed. Refresh it before continuing.');
    }
    return { row, validity };
  };
  const isCurrentReplacement = (binding: Binding, row: ReturnType<typeof readTarget>): boolean =>
    binding.replaces_revision !== null && row.document.status === 'received'
    && binding.replaces_revision === row.document._record.revision && belongsTo(binding, row);

  const readPending = (binding: Binding, row: ReturnType<typeof readTarget>): PendingDocumentUpload | undefined => {
    if (binding.declined_at !== null || !belongsTo(binding, row)) return;
    const endpoint_id = binding.endpoint_id;
    const upload = drops.findAcceptedForEndpoint(endpoint_id);
    if (upload) {
      if (upload.processing_outcome === 'pending') return { state: 'processing', endpoint_id };
      const file = upload.data_file_entity_id ? files.get(upload.data_file_entity_id) : null;
      if (!file || file.source_id !== upload.blob_id || file.hot_fields.content_hash !== upload.content_hash
        || upload.processing_outcome !== 'processed') return { state: 'unavailable', endpoint_id };
      return {
        state: 'ready', endpoint_id,
        file: { record_id: file.record_id, content_hash: upload.content_hash, filename: upload.filename_sanitized,
          size_bytes: upload.size_bytes, uploaded_at: upload.uploaded_at, scan_status: file.hot_fields.scan_status },
        expected_version: row.document._record.version, expected_revision: row.document._record.revision,
      };
    }
    const link = activeEndpoint(endpoint_id);
    const list = binding.checklist_endpoint_id ? checklistByEndpoint.get(binding.checklist_endpoint_id) as ChecklistRow | undefined : undefined;
    if (link && (!binding.checklist_endpoint_id
      || activeEndpoint(binding.checklist_endpoint_id) && (!list || forThisAddress(list, row.request.record.client_email)))) {
      return { state: 'waiting', endpoint_id, expires_at: link.expires_at!, enabled: link.enabled };
    }
  };

  const readUpload = (target: DocumentUploadTarget, row = readTarget(target)): DocumentUploadView => {
    const { document, label, client_name } = row;
    const summary = { label, client_name };
    if (document.status === 'received') return { ...summary, state: 'received' };
    if (row.request.record.status !== 'open' || (document.status !== 'missing' && document.status !== 'proposed')) {
      return { ...summary, state: 'closed' };
    }
    const binding = latest(target);
    const pending = binding?.replaces_revision === null ? readPending(binding, row) : undefined;
    return { ...summary, ...(pending ?? { state: document.status }) };
  };

  const get = (target: DocumentUploadTarget): DocumentUploadView => {
    const row = readTarget(target);
    const view = { ...readUpload(target, row), supports_validity: true as const };
    if (view.state === 'received') {
      const validity = validityFor(target, row);
      const approved_review = approvedReview(row, validity);
      const binding = latest(target);
      const replacement = binding && isCurrentReplacement(binding, row) ? readPending(binding, row) : undefined;
      const id = isInboundFileRecordId(row.document.file_ref) ? row.document.file_ref : undefined;
      const version = id && retainedFiles?.getVersion(id);
      const record = version || (id && retainedFiles?.getLibraryFile(id));
      const received = { ...view, ...(approved_review ? { approved_review } : {}),
        ...(validity ? { validity: validityStatus(validity.valid_through) } : {}), ...(replacement ? { replacement } : {}) };
      if (record && (version || isOriginalInboundFile(record))
        && id && retainedFiles && record.hot_fields.scan_status !== 'pending' && record.hot_fields.scan_status !== 'flagged') {
        return { ...received, received_file: retainedFiles.selection(id) };
      }
      return received;
    }
    if (view.state === 'missing' || view.state === 'waiting') {
      const saved_file_review = retainedFiles?.configured() && row.document.status === 'missing'
        ? { request_incarnation: row.request.incarnation, expected_version: row.document._record.version,
            expected_revision: row.document._record.revision } : undefined;
      // A link for this one document keeps its own view here, where the owner can revoke it, though a reminder lists it too.
      const ownLink = view.state === 'waiting' && latest(target)?.checklist_endpoint_id === null;
      const shared = ownLink ? [] : activeChecklists(row.request.record.id, row.request.incarnation);
      if (shared.some(list => itemsOf(list).some(item => item.id === target.id && item.incarnation === target.incarnation))) {
        return { label: view.label, client_name: view.client_name, state: 'shared', supports_validity: true, ...(saved_file_review ? { saved_file_review } : {}) };
      }
      if (saved_file_review) return { ...view, saved_file_review };
    }
    return view;
  };

  const listExpiring = db.transaction((input: ExpiringDocumentsRequest): ExpiringDocumentsPage => {
    const after = input?.after;
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || after !== undefined && (!after || !isDay(after.valid_through) || !isRecordsRowIncarnation(after.incarnation))) {
      throw new RpcError('bad_request', 'Choose a valid page of expiring documents.', 400);
    }
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') {
      throw new RpcError('not_configured', 'The Client Document Intake checklist is unavailable.', 503);
    }
    const days = expiryDays();
    const day = after?.valid_through ?? '';
    const candidates = expiryPage.all(days.cutoff, day, day, after?.incarnation ?? '');
    const documents: ExpiringDocumentsPage['documents'] = [];
    for (const entry of candidates.slice(0, 50)) {
      const target = { id: entry.document_id, incarnation: entry.document_incarnation };
      try {
        const row = readTarget(target);
        const validity = validityFor(target, row);
        const approved_review = validity && approvedReview(row, validity);
        if (!validity || !approved_review) continue;
        const binding = latest(target);
        documents.push({ target, label: row.label, client_name: row.client_name, validity: validityStatus(validity.valid_through, days),
          approved_review, replacement_pending: !!binding && isCurrentReplacement(binding, row) && !!readPending(binding, row) });
      } catch (error) {
        if (!(error instanceof RpcError && error.code === 'not_found')) throw error;
      }
    }
    const last = candidates[49];
    return { documents, ...(candidates.length > 50 && last ? { next: { valid_through: last.valid_through, incarnation: last.document_incarnation } } : {}) };
  });

  const makeEndpoint = (config: DropLinkConfig, purpose: string, expires_at: number,
    options: Pick<MintOptions, 'actor' | 'pepper'> & Partial<Pick<MintOptions, 'checkEnable'>>) =>
    makeRequestedUploadEndpoint(endpoints, config, purpose, expires_at, deps.now(), options);

  const mint = db.transaction((target: DocumentUploadTarget, options: MintOptions, replacement?: ApprovedDocumentReview) => {
    const view = get(target);
    if (replacement) {
      const { validity } = requireApprovedReview(target, replacement);
      if (!validity || view.state !== 'received' || view.replacement) {
        throw conflict('Save a validity date and close any active replacement request before creating another link.');
      }
    } else if (view.state !== 'missing') {
      throw conflict('Only a missing item without an active link or upload can get a new link.');
    }
    updateBinding();
    const { request, label } = readTarget(target);
    const sender = knownSender();
    const config = { ...dropConfig(label, 'one_time'),
      instructions: `Upload the requested file${sender ? ` for ${sender}` : ''}. This link accepts one file.` };
    const { endpoint_id, bearer_secret } = makeEndpoint(config, DOCUMENT_INTAKE_DROP_CONFIG, deps.now() + config.expiry_days * DAY_MS, options);
    insert.run(endpoint_id, target.id, target.incarnation, request.record.id, request.incarnation, null, replacement?.expected_revision ?? null);
    return { endpoint_id, share_url_once: buildShareUrl({
      base_url: options.baseUrl, kind: 'drop_link', endpoint_id, bearer_secret,
    }) };
  });

  const readRequest = (target: DocumentUploadTarget) => {
    if (!isTarget(target)) throw new RpcError('bad_request', 'Open a document request.', 400);
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') {
      throw new RpcError('not_configured', 'The Client Document Intake checklist is unavailable.', 503);
    }
    const request = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', target.id);
    const client_name = request?.record.client_name;
    if (!request || request.incarnation !== target.incarnation || typeof client_name !== 'string') throw checklistGone();
    return { client_name, open: request.record.status === 'open', client_email: request.record.client_email };
  };

  const forChecklist = (checklist: ChecklistScope, item: DocumentChecklistSelection) => {
    const row = readTarget(item);
    if (row.request.record.id !== checklist.request_id || row.request.incarnation !== checklist.request_incarnation
      || row.label !== item.label) throw checklistGone();
    return row;
  };

  const itemStatus = (checklist: ChecklistScope, item: DocumentChecklistSelection): { state: ChecklistStatus; generation?: string } => {
    try {
      const row = forChecklist(checklist, item);
      const view = readUpload(item, row);
      if (view.state === 'received') return { state: 'received' };
      if (row.document.status === 'proposed') return { state: 'under_review' };
      // Waiting through whichever link: a client with two can start in the one and finish in the other. Only the upload
      // started last can still arrive (`canReceive`), so the document is never taken twice.
      if (view.state === 'missing' || view.state === 'waiting') {
        return { state: 'needed', generation: latest(item)?.endpoint_id ?? 'first' };
      }
      if (view.state === 'processing' || view.state === 'ready' || view.state === 'unavailable') {
        return { state: 'under_review' };
      }
      return { state: 'unavailable' };
    } catch (error) {
      if (error instanceof RpcError || error instanceof RecordsContractError) return { state: 'unavailable' };
      throw error;
    }
  };

  const readChecklist = (input: DocumentChecklistRead): SharedDocumentChecklist => {
    if (!input || input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length > 4096)) {
      throw new RpcError('bad_request', 'Open a document request and choose a checklist page.', 400);
    }
    const { target, cursor } = input;
    const sender_name = knownSender();
    const { client_name, open } = readRequest(target);
    const request = { client_name, open, ...(sender_name ? { sender_name } : {}) };
    const [active, ...older] = activeChecklists(target.id, target.incarnation);
    const endpoint = active && activeEndpoint(active.endpoint_id);
    if (active && endpoint) {
      return { ...request, candidates: [], active: { endpoint_id: endpoint.endpoint_id, expires_at: endpoint.expires_at!, enabled: endpoint.enabled,
        ...(active.reminder_id !== null ? { from_reminder: true as const } : {}), ...(older.length ? { older_links: older.length } : {}),
        items: itemsOf(active).map(item => ({ label: item.label, state: itemStatus(active, item).state })) } };
    }
    if (!request.open) return { ...request, candidates: [] };
    const page = records.ownerSearch({ owner: DOCUMENT_INTAKE_OWNER, entity: DOCUMENT_INTAKE_ITEM,
      filters: { request_ref: `request/${target.id}`, status: 'missing' }, sort: '_record.created_at', limit: 50, ...(cursor ? { cursor } : {}) });
    const candidates: DocumentChecklistSelection[] = [];
    for (const row of page.records) {
      const snapshot = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, DOCUMENT_INTAKE_ITEM, row.id);
      if (!snapshot) continue;
      const item = { id: row.id, incarnation: snapshot.incarnation };
      const view = get(item);
      if (view.state === 'missing') candidates.push({ ...item, label: view.label });
    }
    return { ...request, candidates, ...(page.next_cursor ? { next_cursor: page.next_cursor } : {}) };
  };

  /** `request_id`, for a link made from a request that is open already: the link then carries the start of that request's id,
   *  so "Chase the missing documents" can refuse another client's link pasted by mistake (2026-12-24). A monthly request needs
   *  none, since it is found by its link. */
  const mintChecklist = (options: MintOptions, client: string, sender_name = knownSender(), period?: string, request_id?: string) => {
    const config = { ...dropConfig(checklistTitle(client, period), 'repeated'), ...(sender_name ? { sender_name } : {}) };
    const expires_at = deps.now() + config.expiry_days * DAY_MS;
    const { endpoint_id, bearer_secret } = makeEndpoint(config, DOCUMENT_CHECKLIST_DROP_CONFIG, expires_at, options);
    const url = new URL(buildShareUrl({ base_url: options.baseUrl, kind: 'drop_link', endpoint_id, bearer_secret }));
    url.pathname += '/checklist';
    if (request_id !== undefined) url.searchParams.set('for', request_id.slice(0, 15));
    return { endpoint_id, expires_at, share_url_once: url.href };
  };
  const insertChecklist = db.prepare('INSERT INTO reception_document_checklists(endpoint_id,request_id,request_incarnation,items_json,reminder_id,reminder_due_at,reminder_to) VALUES(?,?,?,?,?,?,?)');
  const recordChecklist = (endpoint_id: string, request: DocumentUploadTarget, items: readonly DocumentChecklistSelection[],
    reminder?: { reminder_id: string; due_at: number; to: string }) =>
    insertChecklist.run(endpoint_id, request.id, request.incarnation, JSON.stringify(items), reminder?.reminder_id ?? null, reminder?.due_at ?? null,
      reminder?.to ?? null);
  const shareChecklist = db.transaction((target: DocumentUploadTarget, items: DocumentChecklistSelection[], options: MintOptions, sender?: string) => {
    const request = readRequest(target);
    if (!request.open || activeChecklist(target.id, target.incarnation)) throw conflict('Reload the request before sharing its checklist.');
    if (!Array.isArray(items) || !items.length || items.length > DOCUMENT_CHECKLIST_ITEM_MAX
      || !items.every(item => isTarget(item) && 'label' in item && typeof item.label === 'string')
      || new Set(items.map(item => item.id)).size !== items.length) {
      throw new RpcError('bad_request', `Choose between 1 and ${DOCUMENT_CHECKLIST_ITEM_MAX} checklist items.`, 400);
    }
    updateBinding();
    const scope: ChecklistScope = { request_id: target.id, request_incarnation: target.incarnation };
    const selections = items.map(item => {
      const row = forChecklist(scope, item);
      if (readUpload(item, row).state !== 'missing') throw conflict('An item changed. Refresh the checklist and review what to share.');
      return { id: item.id, incarnation: item.incarnation, label: row.label };
    });
    const link = mintChecklist(options, request.client_name,
      sender === undefined ? undefined : typedSender(sender), monthly.periodForRequest(target), target.id);
    recordChecklist(link.endpoint_id, target, selections);
    return link;
  });

  const readReminder = (request_id: string, documents: readonly string[]): DocumentReminderRequest | null => {
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') {
      throw new RpcError('not_configured', 'The Client Document Intake checklist is unavailable.', 503);
    }
    const request = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', request_id);
    if (!request || typeof request.record.client_name !== 'string') return null;
    const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
    const scope: ChecklistScope = { request_id, request_incarnation: request.incarnation };
    const items = documents.flatMap((id): DocumentChecklistSelection[] => {
      const document = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, DOCUMENT_INTAKE_ITEM, id);
      return document?.record.status === 'missing' && document.record.request_ref === `request/${request_id}` && text(document.record.label)
        ? [{ id, incarnation: document.incarnation, label: document.record.label as string }] : [];
    });
    return {
      target: { id: request_id, incarnation: request.incarnation }, open: request.record.status === 'open',
      client_name: request.record.client_name, client_email: text(request.record.client_email), matter: text(request.record.matter),
      items: items.length === documents.length ? items : null,
      handed_in: items.filter(item => itemStatus(scope, item).state === 'under_review').map(item => item.id),
      links: (reminderLinks.all(deps.now(), request_id, request.incarnation) as (Omit<DocumentReminderRequest['links'][number], 'works'>
        & Pick<ChecklistRow, 'reminder_to'> & { works: number })[])
        .map(({ reminder_to, works, ...link }) => ({ ...link, works: works === 1 && forThisAddress({ reminder_to }, request.record.client_email) })),
    };
  };
  /** What the client of a request still has to send, as the owner calls it, in the order it was entered. What they have
   *  handed in is not among it. */
  const readOwed = (request_id: string): string[] => {
    const request = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, 'request', request_id);
    if (!request) return [];
    const scope: ChecklistScope = { request_id, request_incarnation: request.incarnation };
    return records.ownerSearch({ owner: DOCUMENT_INTAKE_OWNER, entity: DOCUMENT_INTAKE_ITEM,
      filters: { request_ref: `request/${request_id}`, status: 'missing' }, sort: '_record.created_at', limit: 100 }).records.flatMap((row) => {
      const incarnation = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, DOCUMENT_INTAKE_ITEM, row.id)?.incarnation;
      return incarnation !== undefined && typeof row.label === 'string'
        && itemStatus(scope, { id: row.id, incarnation, label: row.label }).state === 'needed' ? [row.label] : [];
    });
  };
  /** One link for one reminder, beside those the client has. `reminder_id` is the claim its email goes out under, `due_at`
   *  the moment from which the same list may go out again. */
  const makeReminderLink = db.transaction((request: DocumentReminderRequest, options: MintOptions, sender_name: string, due_at: number,
    reminderId: (endpoint_id: string) => string) => {
    if (!request.open || !request.items?.length) throw conflict('Reload the request before sharing its checklist.');
    updateBinding();
    const link = mintChecklist(options, request.client_name, knownSender() ?? oneLine(sender_name, DROP_LINK_DISPLAY_NAME_MAX),
      monthly.periodForRequest(request.target), request.target.id);
    const reminder_id = reminderId(link.endpoint_id);
    recordChecklist(link.endpoint_id, request.target, request.items, { reminder_id, due_at, to: request.client_email });
    return { ...link, reminder_id };
  });
  const linkOfReminder = db.prepare<[string, number], string>(`
    SELECT c.endpoint_id FROM reception_document_checklists c JOIN public_endpoint_registry e USING(endpoint_id)
    WHERE c.reminder_id=? AND e.revoked_at IS NULL AND e.expires_at>?
  `).pluck();

  const liveChecklist = (id: string) => {
    const endpoint = activeEndpoint(id);
    const row = checklistByEndpoint.get(id) as ChecklistRow | undefined;
    if (!endpoint?.enabled || !isDocumentChecklistEndpoint(endpoint) || !row) throw checklistGone();
    const request = readRequest({ id: row.request_id, incarnation: row.request_incarnation });
    if (!request.open || !forThisAddress(row, request.client_email)) throw checklistGone();
    return { endpoint, row };
  };

  const startChecklistUpload = db.transaction((id: string, ordinal: number, generation: string, pepper: Buffer) => {
    const { endpoint, row } = liveChecklist(id);
    const item = itemsOf(row)[ordinal];
    if (!item) throw checklistGone();
    if (itemStatus(row, item).generation !== generation) throw conflict('This item changed. Return to the checklist to try again.');
    updateBinding();
    const binding = latest(item);
    const waiting = binding?.checklist_endpoint_id === id && readUpload(item).state === 'waiting';
    if (waiting && binding && activeEndpoint(binding.endpoint_id)?.enabled) return binding.endpoint_id;
    const child = makeEndpoint(dropConfig(item.label, 'one_time'), DOCUMENT_INTAKE_DROP_CONFIG, endpoint.expires_at!,
      { actor: endpoint.created_by_client_id, pepper });
    insert.run(child.endpoint_id, item.id, item.incarnation, row.request_id, row.request_incarnation, id, null);
    return child.endpoint_id;
  });

  const setValidThrough = db.transaction((change: Extract<DocumentUploadChange, { action: 'set_valid_through' }>) => {
    const { row } = requireApprovedReview(change.target, change);
    const binding = latest(change.target);
    if (binding && isCurrentReplacement(binding, row) && readPending(binding, row)) {
      throw conflict('Finish the pending replacement before editing this date.');
    }
    if (change.valid_through === null) removeValidity.run(change.target.incarnation);
    else writeValidity.run(change.target.incarnation, change.target.id, row.request.incarnation, row.document.file_ref,
      row.document.received_at, checkedDate(change.valid_through));
  });

  const markReceived = (change: Pick<SavedFileReview, 'target' | 'expected_version' | 'expected_revision' | 'valid_through'>,
    fileId: string, replacement = false) => {
    const validThrough = replacement || change.valid_through !== undefined ? checkedDate(change.valid_through) : undefined;
    const { request } = readTarget(change.target);
    const receivedAt = new Date(deps.now()).toISOString();
    records.execute({
      binding: updateBinding(), principal: 'owner-approved:document-request',
      args: {
        id: change.target.id, expected_version: change.expected_version, expected_revision: change.expected_revision,
        set: { status: 'received', file_ref: fileId, received_at: receivedAt },
        unset: ['proposed_file_ref', 'proposed_filename', 'confidence'],
      },
    });
    if (validThrough) writeValidity.run(change.target.incarnation, change.target.id, request.incarnation, fileId, receivedAt, validThrough);
    else removeValidity.run(change.target.incarnation);
  };

  const confirmSavedFile = db.transaction((change: SavedFileReview): void => {
    const review = get(change.target).saved_file_review;
    if (!retainedFiles || !review || review.request_incarnation !== change.request_incarnation
      || review.expected_version !== change.expected_version || review.expected_revision !== change.expected_revision) {
      throw conflict('This checklist item changed. Refresh it before confirming a saved file.');
    }
    if (!isInboundFileRecordId(change.file_id) || typeof change.selection_revision !== 'string'
      || !/^[a-f0-9]{64}$/u.test(change.selection_revision)) {
      throw new RpcError('bad_request', 'Choose a saved file to mark as received.', 400);
    }
    const chosen = retainedFiles.selection(change.file_id);
    if (chosen.selection_revision !== change.selection_revision)
      throw conflict('The saved file changed. Choose and preview the file again.');
    const record = files.get(chosen.file_id);
    if (!record || record.hot_fields.scan_status === 'pending' || record.hot_fields.scan_status === 'flagged')
      throw conflict('Choose a retained file with no pending scan or security flag.');
    const prepared = retainedFiles.prepare([chosen]);
    if (prepared.error) throw prepared.error;
    const version = prepared.files[0]?.attachment.file_id;
    if (!version) throw new RpcError('file_not_found', 'The selected version is unavailable. Choose the file again.', 409);
    markReceived(change, version);
    retainedFiles.bind('document_intake', change.target.incarnation, '', prepared);
  });

  const review = db.transaction((change: UploadReview): void => {
    const { target, endpoint_id } = change;
    const row = readTarget(target);
    const binding = latest(target);
    if (!binding || binding.endpoint_id !== endpoint_id || !belongsTo(binding, row)) {
      throw conflict('Reload the current upload before reviewing it.');
    }
    const replacement = isCurrentReplacement(binding, row);
    const view = replacement ? readPending(binding, row) : readUpload(target, row);
    if (change.action === 'decline') {
      if (binding.declined_at !== null) return;
      if (view?.state !== 'ready' && view?.state !== 'unavailable') throw conflict('There is no upload to decline.');
      decline.run(deps.now(), endpoint_id);
      return;
    }
    if (view?.state === 'received' && binding.declined_at === null) {
      const upload = drops.findAcceptedForEndpoint(endpoint_id);
      if (upload?.data_file_entity_id === change.file_id && upload?.content_hash === change.content_hash
        && row.document.file_ref === change.file_id
        && (change.valid_through === undefined || validityFor(target, row)?.valid_through === change.valid_through)) return;
    }
    if (view?.state !== 'ready' || view.file.record_id !== change.file_id || view.file.content_hash !== change.content_hash
      || view.expected_version !== change.expected_version || view.expected_revision !== change.expected_revision) {
      throw conflict('The checklist item or uploaded file changed. Refresh before confirming.');
    }
    if (view.file.scan_status === 'flagged' || view.file.scan_status === 'pending') {
      throw conflict('The upload cannot be accepted while a scan is pending or has flagged the file.');
    }
    markReceived(change, view.file.record_id, replacement);
  });

  const inspectMonthly = (target: DocumentUploadTarget, selections: DocumentChecklistSelection[]):
    Pick<MonthlyDocumentCycle, 'state' | 'items' | 'link_expires_at'> => {
    const scope: ChecklistScope = { request_id: target.id, request_incarnation: target.incarnation };
    let open: boolean;
    try { open = readRequest(target).open; }
    catch (error) {
      if (!(error instanceof RpcError) && !(error instanceof RecordsContractError)) throw error;
      return { state: 'unavailable', items: selections.map(({ label }) => ({ label, state: 'unavailable' })) };
    }
    const shared = activeChecklist(target.id, target.incarnation);
    const endpoint = shared && activeEndpoint(shared.endpoint_id);
    const items = selections.map((item): MonthlyDocumentCycle['items'][number] => {
      const { id, incarnation, label } = item;
      try {
        forChecklist(scope, item);
        const view = get(item);
        const state = view.state === 'received' && view.approved_review && view.received_file ? 'received'
          : view.state === 'processing' || view.state === 'ready' || view.state === 'proposed' ? 'under_review'
            : view.state === 'missing' || view.state === 'waiting' || view.state === 'shared' ? 'needed' : 'unavailable';
        return { label, state, target: { id, incarnation } };
      } catch (error) {
        if (!(error instanceof RpcError) && !(error instanceof RecordsContractError)) throw error;
        return { label, state: 'unavailable' };
      }
    });
    const state = !open ? 'closed' : items.every(item => item.state === 'received') ? 'ready'
      : items.some(item => item.state === 'unavailable') ? 'unavailable'
        : items.some(item => item.state === 'under_review') ? 'review_uploads' : 'waiting';
    return { state, items, ...(endpoint?.enabled && endpoint.expires_at ? { link_expires_at: endpoint.expires_at } : {}) };
  };
  type Arrived = Binding & { uploaded_at: number };
  const untold = db.prepare<[], Arrived>(`
    SELECT d.*, b.uploaded_at FROM reception_document_requests d
      JOIN reception_drop_blob_metadata b ON b.endpoint_id=d.endpoint_id AND b.processing_outcome='processed'
      WHERE d.arrival_told_at IS NULL ORDER BY b.uploaded_at, d.rowid
  `);
  const markTold = db.prepare('UPDATE reception_document_requests SET arrival_told_at=? WHERE endpoint_id=?');
  const takeArrivals = db.transaction((settledBefore: number): DocumentArrivals[] => {
    if (records.getNamespaceState(DOCUMENT_INTAKE_OWNER)?.state !== 'ready') return [];
    const byRequest = new Map<string, Arrived[]>();
    for (const row of untold.all()) byRequest.set(row.request_incarnation, [...byRequest.get(row.request_incarnation) ?? [], row]);
    const arrivals: DocumentArrivals[] = [];
    for (const rows of byRequest.values()) {
      if (rows.at(-1)!.uploaded_at > settledBefore) continue;
      const documents: DocumentArrivals['documents'] = [];
      let client_name = '';
      for (const row of rows) {
        markTold.run(deps.now(), row.endpoint_id);
        let view: DocumentUploadView | undefined;
        try { view = get({ id: row.document_id, incarnation: row.document_incarnation }); }
        catch (error) { if (!(error instanceof RpcError) && !(error instanceof RecordsContractError)) throw error; }
        // Accepted, declined, replaced or deleted meanwhile: the owner has seen it, or it is gone.
        const waiting = view?.state === 'received' ? view.replacement : view;
        if (!view || waiting?.state !== 'ready' || waiting.endpoint_id !== row.endpoint_id) continue;
        client_name = view.client_name;
        documents.push({ id: row.document_id, label: view.label, endpoint_id: row.endpoint_id });
      }
      if (documents.length) arrivals.push({ client_name, documents });
    }
    return arrivals;
  });
  const monthly = createMonthlyDocumentRequests({ db, records, now: deps.now, timeZone: deps.timeZone, inspect: inspectMonthly });
  const publishMonthly = (draft: MonthlyDocumentDraft, options: MintOptions) => {
    const requestBinding = checkedBinding(deps.createBinding?.('request'), 'request', 'create');
    const itemBinding = checkedBinding(deps.createBinding?.(DOCUMENT_INTAKE_ITEM), DOCUMENT_INTAKE_ITEM, 'create');
    updateBinding();
    const link = mintChecklist(options, draft.client_name, undefined, draft.period);
    const create = (binding: RecordsExecutionBinding, values: Record<string, unknown>): DocumentUploadTarget => {
      const result = records.execute({ binding, principal: 'user_self', args: { values } }) as { record: { id: string } };
      const snapshot = records.reviewSnapshot(DOCUMENT_INTAKE_OWNER, binding.entity, result.record.id);
      if (!snapshot) throw new Error('The monthly checklist record was not saved.');
      return { id: snapshot.record.id, incarnation: snapshot.incarnation };
    };
    const request = create(requestBinding, { endpoint_ref: link.endpoint_id,
      client_name: draft.client_name, client_email: draft.client_email, matter: `Monthly documents · ${draft.period}`,
      status: 'open', opened_at: new Date(deps.now()).toISOString(), due_at: new Date(link.expires_at).toISOString() });
    const items = draft.labels.map(label => {
      const item = { ...create(itemBinding, { request_ref: 'request/' + request.id, label, status: 'missing' }), label };
      nextMillisecond();
      return item;
    });
    recordChecklist(link.endpoint_id, request, items);
    return { ...link, request, items };
  };

  return {
    readMonthly: monthly.read,
    saveMonthly: monthly.save,
    publishMonthly: (input: Extract<MonthlyDocumentChange, { action: 'publish' }>, options: () => MintOptions) =>
      monthly.publish(input, draft => publishMonthly(draft, options())),
    get,
    listExpiring: (input: ExpiringDocumentsRequest): ExpiringDocumentsPage => listExpiring(input),
    setValidThrough: (change: Extract<DocumentUploadChange, { action: 'set_valid_through' }>): void => setValidThrough.immediate(change),
    confirmSavedFile: (change: SavedFileReview): void => confirmSavedFile.immediate(change),
    mint: (target: DocumentUploadTarget, options: MintOptions, replacement?: ApprovedDocumentReview) => mint.immediate(target, options, replacement),
    review: (change: UploadReview): void => review.immediate(change),
    readChecklist,
    shareChecklist: (target: DocumentUploadTarget, items: DocumentChecklistSelection[], options: MintOptions, sender?: string) =>
      shareChecklist.immediate(target, items, options, sender),
    /** Every link of this request that has not ended, newest first: what the owner's "Revoke link" closes. */
    activeChecklistLinks: (target: DocumentUploadTarget): string[] =>
      activeChecklists(target.id, target.incarnation).map(list => list.endpoint_id),
    readReminder,
    readOwed,
    makeReminderLink: (request: DocumentReminderRequest, options: MintOptions, sender_name: string, due_at: number, reminderId: (endpoint_id: string) => string) =>
      makeReminderLink.immediate(request, options, sender_name, due_at, reminderId),
    /** The link the reminder with this send claim went out with, while it has not ended. */
    openReminderLink: (reminder_id: string): string | undefined => linkOfReminder.get(reminder_id, deps.now()),
    /** Whether a reminder's link can still be handed over: it was not closed and its request is open. */
    canHandOver: (id: string): boolean => {
      try { return liveChecklist(id).row.reminder_id !== null; }
      catch (error) { if (error instanceof RpcError || error instanceof RecordsContractError) return false; throw error; }
    },
    /** Whether a reminder brought this client a link that works, for the page of an older one that has ended. A link
     *  shared by hand does not count: which message carries it, only the owner knows. Whoever had an address that the
     *  owner has corrected since is not this client. */
    clientHasNewerLink(id: string): boolean {
      const list = checklistByEndpoint.get(id) as ChecklistRow | undefined;
      const old: ChecklistScope | undefined = list ?? bindingFor(id);
      if (!old || list && !forThisAddress(list, addressOf(list.request_id))) return false;
      return activeChecklists(old.request_id, old.request_incarnation)
        .some(list => list.reminder_id !== null && activeEndpoint(list.endpoint_id)?.enabled === true);
    },
    readGuestChecklist: (id: string) => {
      const { row } = liveChecklist(id);
      return itemsOf(row).map((item, ordinal) => ({ label: item.label, ordinal, ...itemStatus(row, item) }));
    },
    startChecklistUpload: (id: string, ordinal: number, generation: string, pepper: Buffer) =>
      startChecklistUpload.immediate(id, ordinal, generation, pepper),
    canReceive(endpointId: string, checklistId?: string): boolean {
      const binding = bindingFor(endpointId);
      if (!binding) {
        const endpoint = endpoints.findById(endpointId);
        return !checklistId && !isDocumentUploadEndpoint(endpoint) && !isDocumentChecklistEndpoint(endpoint);
      }
      if ((binding.checklist_endpoint_id ?? undefined) !== checklistId) return false;
      const target = { id: binding.document_id, incarnation: binding.document_incarnation };
      try {
        const row = readTarget(target);
        if (checklistId) {
          const shared = liveChecklist(checklistId).row;
          const item = itemsOf(shared).find(item => item.id === target.id && item.incarnation === target.incarnation);
          if (!item || item.label !== row.label || row.document.status !== 'missing') return false;
        }
        if (binding.declined_at !== null || !belongsTo(binding, row) || latest(target)?.endpoint_id !== endpointId) return false;
        if (binding.replaces_revision !== null) return !checklistId && isCurrentReplacement(binding, row);
        return row.request.record.status === 'open' && (row.document.status === 'missing' || row.document.status === 'proposed');
      } catch (error) {
        if (error instanceof RpcError || error instanceof RecordsContractError) return false;
        throw error;
      }
    },
    /** The documents that wait for the owner's look and that they have not been told of, by request.
     *  Each is given out once; a request that got a file after `settledBefore` waits for the next call. */
    takeArrivals: (settledBefore: number): DocumentArrivals[] => takeArrivals.immediate(settledBefore),
    /** Publish the review artifact and its receipt pointer together. The
     * ordinary drop task is only used for uploads with no checklist target. */
    stage(upload: DropBlobSummary, now: number): boolean {
      if (!bindingFor(upload.endpoint_id)) return false;
      stageRequestedUpload(db, drops, files, upload, now);
      return true;
    },
  };
};

export type ReceptionDocumentUploads = ReturnType<typeof createReceptionDocumentUploads>;
