import { timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  FORM_CORRECTION_MESSAGE_MAX, INTAKE_FORM_FIELDS_COUNT_MAX, RECEPTION_FORM_CORRECTION_PATH, RpcError,
  intakeFormChoiceText, validateIntakeFormSubmission,
  type FormCorrectionAddress, type FormCorrectionApplyRequest, type FormCorrectionApplyResult,
  type FormCorrectionCreateRequest, type FormCorrectionDetail, type FormCorrectionFile, type FormCorrectionList,
  type FormCorrectionListRequest, type FormCorrectionSummary, type FormResponse, type IntakeFormConfigField,
} from '@recued/contracts';
import type { FormResponseStore } from './storage/form-response-store.js';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';
import type { FormSubmissionSummary } from './storage/reception-form-store.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';
import {
  commitRetainedIntakeAttachment, intakeAttachmentField, intakeAttachmentIds, IntakeAttachmentError, prepareIntakeAttachment,
  type IntakeAttachmentStorage, type IntakeAttachmentUpload,
} from './ports/reception/handlers/intake-form-attachment.js';
import { inboundFileRecordId } from './collections/file/inbound-file-collection.js';
import { resolveIntakeFormAttachment } from './reception-form-attachment.js';

const LIFETIME_MS = 7 * 24 * 60 * 60_000;
const PAGE_SIZE = 20;
const validId = (id: unknown): id is string => typeof id === 'string'
  && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(id);
type ResponseIdentity = { endpoint_id: string; form_definition_id: string; submitted_at: number; accepted_at: number };
type Question = IntakeFormConfigField & { type: 'text' | 'textarea' | 'enum' | 'file' };
type OriginalAnswers = {
  values: Readonly<Record<string, unknown>>;
  attachment?: { name: string; file: FormCorrectionFile | null };
};
type RequestPayload = FormCorrectionAddress & {
  source: ResponseIdentity;
  fields: Question[];
  message: string;
};
type AnswerPayload = FormCorrectionAddress & { values: Record<string, string> };
type Row = FormCorrectionAddress & {
  created_at: number;
  expires_at: number;
  received_at: number | null;
  applied_at: number | null;
  cancelled_at: number | null;
  request_blob: string;
  answer_blob: string | null;
};

export interface FormResponseCorrectionsDeps {
  db: Database.Database;
  responses: Pick<FormResponseStore, 'findById' | 'updateContent'>;
  findSubmission(id: string): FormSubmissionSummary | null;
  openOriginal(row: FormSubmissionSummary): Promise<Readonly<Record<string, unknown>>>;
  codec: PreapprovalCodec;
  getPepper(): Buffer;
  shareBaseUrl(): string;
  isPaused?(): boolean;
  attachmentStorage?: IntakeAttachmentStorage;
  now(): number;
}

const identity = (response: FormResponse): ResponseIdentity => ({
  endpoint_id: response.endpoint_id,
  form_definition_id: response.form_definition_id,
  submitted_at: response.submitted_at,
  accepted_at: response.accepted_at,
});
const sameResponse = (source: ResponseIdentity, response: FormResponse | null): response is FormResponse =>
  response !== null && source.endpoint_id === response.endpoint_id && source.form_definition_id === response.form_definition_id
  && source.submitted_at === response.submitted_at && source.accepted_at === response.accepted_at;
const valueAt = (values: Readonly<Record<string, unknown>> | null, name: string): string | null =>
  values && Object.hasOwn(values, name) && typeof values[name] === 'string' ? values[name] : null;

const questionsFor = (response: FormResponse, original: OriginalAnswers | null): Question[] => {
  if (!original || !Array.isArray(response.definition_snapshot.fields)) return [];
  const rawHidden = response.definition_snapshot.user_only_field_names;
  const hidden = new Set(Array.isArray(rawHidden) ? rawHidden : []);
  // Even legacy intake snapshots sealed the visible answers without their
  // honeypots. Use that evidence before sharing any question's label.
  return (response.definition_snapshot.fields as IntakeFormConfigField[]).flatMap(field => {
    if (!field || typeof field.name !== 'string' || typeof field.label !== 'string' || hidden.has(field.name)
      || !Object.hasOwn(original.values, field.name) || valueAt(original.values, field.name) === null) return [];
    if (field.type === 'text' || field.type === 'textarea') return [field as Question];
    if (field.type === 'enum' && Array.isArray(field.values) && field.values.length > 0 && field.values.every(v => typeof v === 'string')) {
      return [field as Question];
    }
    if (field.type === 'file' && original.attachment?.name === field.name) return [{ ...field, type: 'file', required: true }];
    return [];
  });
};

const receipt = (row: Row, now: number): FormCorrectionSummary => ({
  correction_id: row.correction_id,
  submission_id: row.submission_id,
  created_at: row.created_at,
  expires_at: row.expires_at,
  ...(row.received_at !== null ? { received_at: row.received_at } : {}),
  ...(row.applied_at !== null ? { applied_at: row.applied_at } : {}),
  state: row.applied_at !== null ? 'applied' : row.received_at !== null ? 'received'
    : row.cancelled_at !== null ? 'cancelled' : row.expires_at <= now ? 'expired' : 'awaiting',
});

export type PublicFormCorrection =
  | { state: 'awaiting'; message: string; fields: Question[] }
  | { state: 'received' };

const CORRECTION_FILE_SOURCE = 'form-correction:';
type SubmitResult = 'saved' | 'received' | 'closed' | 'invalid';
class CorrectionUploadRefused extends Error {
  constructor(readonly result: Exclude<SubmitResult, 'saved'>) { super('Correction was not saved.'); }
}

export const createFormResponseCorrections = ({
  db, responses, findSubmission, openOriginal, codec, getPepper, shareBaseUrl, isPaused, attachmentStorage, now,
}: FormResponseCorrectionsDeps) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_form_correction (
      correction_id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL REFERENCES form_response(submission_id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      received_at INTEGER,
      applied_at INTEGER,
      cancelled_at INTEGER,
      request_blob TEXT NOT NULL,
      answer_blob TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_form_correction_response
      ON reception_form_correction(submission_id, created_at DESC, correction_id DESC);
  `);
  const find = db.prepare('SELECT * FROM reception_form_correction WHERE correction_id=?');
  const list = db.prepare(`SELECT * FROM reception_form_correction WHERE submission_id=?
    ORDER BY created_at DESC,correction_id DESC LIMIT ? OFFSET ?`);
  const insert = db.prepare(`INSERT INTO reception_form_correction
    (correction_id,submission_id,created_at,expires_at,request_blob) VALUES (?,?,?,?,?)`);
  const saveAnswers = db.prepare(`UPDATE reception_form_correction SET answer_blob=?,received_at=?
    WHERE correction_id=? AND received_at IS NULL AND cancelled_at IS NULL AND expires_at>?`);
  const markApplied = db.prepare('UPDATE reception_form_correction SET applied_at=? WHERE correction_id=? AND applied_at IS NULL');
  const cancelOne = db.prepare(`UPDATE reception_form_correction SET cancelled_at=?
    WHERE correction_id=? AND received_at IS NULL AND cancelled_at IS NULL AND expires_at>?`);
  const cancelOpen = db.prepare(`UPDATE reception_form_correction SET cancelled_at=?
    WHERE received_at IS NULL AND cancelled_at IS NULL AND expires_at>?`);
  let cancellationGeneration = 0;
  const lookup = (id: string): Row | undefined => find.get(id) as Row | undefined;
  const requireResponse = (id: unknown): FormResponse => {
    const response = typeof id === 'string' && id.length > 0 && id.length <= 2_048 ? responses.findById(id) : null;
    if (!response) throw new RpcError('not_found', 'This form response is unavailable.', 404);
    return response;
  };
  const requireRow = (address: FormCorrectionAddress): Row => {
    const row = validId(address?.correction_id) ? lookup(address.correction_id) : undefined;
    if (!row || row.submission_id !== address.submission_id) throw new RpcError('not_found', 'This correction request is unavailable.', 404);
    return row;
  };
  const linked = (address: FormCorrectionAddress, decoded: unknown): boolean =>
    decoded !== null && typeof decoded === 'object'
    && (decoded as FormCorrectionAddress).correction_id === address.correction_id
    && (decoded as FormCorrectionAddress).submission_id === address.submission_id;
  const requestPayload = async (row: Row): Promise<RequestPayload> => {
    const payload = await codec.open(row.request_blob);
    if (!linked(row, payload)) throw new Error('Correction request belongs to another response.');
    return payload as RequestPayload;
  };
  const proposedValues = async (row: Row): Promise<Record<string, string> | null> => {
    if (row.answer_blob === null) return null;
    const payload = await codec.open(row.answer_blob);
    if (!linked(row, payload)) throw new Error('Correction answers belong to another response.');
    return (payload as AnswerPayload).values;
  };
  const originalOf = async (response: FormResponse): Promise<OriginalAnswers | null> => {
    const source = findSubmission(response.submission_id);
    if (source?.record_kind !== 'intake' || source.endpoint_id !== response.endpoint_id
      || source.form_definition_id !== response.form_definition_id || source.submitted_at !== response.submitted_at) return null;
    const values = await openOriginal(source);
    const stamp = source.metadata.intake_attachment;
    if (attachmentStorage && stamp && typeof stamp === 'object' && 'field_name' in stamp && typeof stamp.field_name === 'string'
      && 'file_id' in stamp && typeof stamp.file_id === 'string' && stamp.file_id === valueAt(values, stamp.field_name)
      && 'content_hash' in stamp && typeof stamp.content_hash === 'string') {
      return { values, attachment: { name: stamp.field_name,
        file: resolveIntakeFormAttachment(source, attachmentStorage.files) ?? null } };
    }
    return { values };
  };
  const fileVersion = (id: string | null, admitsSource: (sourceId: string) => boolean): FormCorrectionFile | null => {
    const lifecycle = attachmentStorage?.files.attachmentLifecycle;
    if (!id || !lifecycle) return null;
    const file = lifecycle.getVersion(id);
    if (!file || file.hot_fields.origin !== 'reception_drop' || !admitsSource(file.source_id)
      || lifecycle.rootId(id) !== inboundFileRecordId('reception_drop', file.source_id)) return null;
    const { filename, mime_type, size, scan_status } = file.hot_fields;
    const { selection_revision } = lifecycle.selection(id);
    return { file_id: id, filename, mime_type, size, scan_status, selection_revision };
  };
  const currentFile = (row: Row, id: string | null) => fileVersion(id, sourceId => {
    if (sourceId === row.submission_id) return true;
    if (!sourceId.startsWith(CORRECTION_FILE_SOURCE)) return false;
    const earlier = lookup(sourceId.slice(CORRECTION_FILE_SOURCE.length));
    return earlier !== undefined && earlier.submission_id === row.submission_id && earlier.applied_at !== null;
  });
  const proposedFile = (row: Row, id: string | null) =>
    fileVersion(id, sourceId => sourceId === CORRECTION_FILE_SOURCE + row.correction_id);
  const tokenFor = (id: string): string => computeBearerHmac(`form-correction-link-v1:${id}`, getPepper()).toString('base64url');
  const validToken = (id: string, token: string): boolean =>
    validId(id) && /^[A-Za-z0-9_-]{43}$/u.test(token)
    && timingSafeEqual(Buffer.from(tokenFor(id)), Buffer.from(token));
  const linkFor = (id: string, base: string): string =>
    `${base.replace(/\/+$/u, '')}${RECEPTION_FORM_CORRECTION_PATH}/${id}?t=${tokenFor(id)}`;
  const revision = (payload: RequestPayload, response: FormResponse, row: Row): string =>
    computeBearerHmac(JSON.stringify([
      'form-correction-review-v1', row.correction_id, row.received_at, row.answer_blob, payload.source,
      payload.fields.map(field => [field.name, valueAt(response.values, field.name)]),
    ]), getPepper()).toString('hex');
  const requireSame = (payload: RequestPayload, response: FormResponse | null): FormResponse => {
    if (!sameResponse(payload.source, response)) throw new RpcError('resource_changed', 'This response was replaced.', 409);
    return response;
  };

  const detail = async (args: FormCorrectionAddress): Promise<FormCorrectionDetail> => {
    let row = requireRow(args);
    const payload = await requestPayload(row);
    const original = await originalOf(requireSame(payload, responses.findById(row.submission_id)));
    // Include a submission that arrived while the owner was opening the request.
    // Applying it still checks the actual answer and selected-field revision.
    row = requireRow(args);
    const proposed = await proposedValues(row);
    const response = requireSame(payload, responses.findById(row.submission_id));
    const request = receipt(row, now());
    let share_url: string | undefined;
    if (request.state === 'awaiting') {
      try { share_url = linkFor(row.correction_id, shareBaseUrl()); }
      catch (err) { if (!(err instanceof RpcError) || err.code !== 'not_configured') throw err; }
    }
    const display = (field: Question, value: string | null) => field.type === 'enum' && value ? intakeFormChoiceText(field, value) : value;
    const fields = payload.fields.map(field => {
      const before = valueAt(original?.values ?? null, field.name);
      const current = valueAt(response.values, field.name);
      const after = valueAt(proposed, field.name);
      return {
        name: field.name, label: field.label,
        original: display(field, before), current: display(field, current), proposed: display(field, after),
        ...(field.type === 'file' ? { files: {
          original: original?.attachment?.file ?? null,
          current: currentFile(row, current),
          proposed: proposedFile(row, after),
        } } : {}),
      };
    });
    return {
      request,
      original_available: original !== null,
      message: payload.message,
      fields,
      ...(share_url ? { share_url } : {}),
      ...(request.state === 'received' && fields.every(field => !field.files || field.files.proposed)
        ? { review_revision: revision(payload, response, row) } : {}),
    };
  };

  return {
    async list(args: FormCorrectionListRequest): Promise<FormCorrectionList> {
      const response = requireResponse(args?.submission_id);
      const offset = args.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RpcError('bad_request', 'Choose a valid correction page.');
      const original = offset === 0 ? await originalOf(response) : null;
      const rows = list.all(response.submission_id, PAGE_SIZE + 1, offset) as Row[];
      const at = now();
      return {
        fields: questionsFor(response, original).map(field => ({
          name: field.name, label: field.label, ...(field.type === 'file' ? { attachment: true } : {}),
        })),
        requests: rows.slice(0, PAGE_SIZE).map(row => receipt(row, at)),
        ...(rows.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}),
      };
    },
    get: detail,
    async create(args: FormCorrectionCreateRequest): Promise<FormCorrectionDetail> {
      const generation = cancellationGeneration;
      const response = requireResponse(args?.submission_id);
      const names = args.field_names;
      if (!validId(args.correction_id) || !Array.isArray(names) || names.length < 1
        || names.length > INTAKE_FORM_FIELDS_COUNT_MAX
        || names.some(name => typeof name !== 'string') || new Set(names).size !== names.length
        || args.message !== undefined && (typeof args.message !== 'string' || args.message.length > FORM_CORRECTION_MESSAGE_MAX)) {
        throw new RpcError('bad_request', 'Choose the submitted answers to correct.');
      }
      const message = args.message?.trim() ?? '';
      const compareExisting = async (row: Row) => {
        const saved = await requestPayload(row);
        if (row.submission_id !== response.submission_id || saved.message !== message
          || saved.fields.length !== names.length || saved.fields.some(field => !names.includes(field.name))) {
          throw new RpcError('resource_changed', 'This correction request ID is already in use.', 409);
        }
        return detail(args);
      };
      const previous = lookup(args.correction_id);
      if (previous) return compareExisting(previous);
      // Resolve the configured share address before persisting a request.
      shareBaseUrl();
      const original = await originalOf(response);
      if (generation !== cancellationGeneration) {
        throw new RpcError('resource_changed', 'Reception links were disabled while this request was opening. Review the link again.', 409);
      }
      const fields = questionsFor(response, original).filter(field => names.includes(field.name));
      if (fields.length !== names.length) throw new RpcError('bad_request', 'Choose eligible answers or an attachment from this response.');
      const concurrent = lookup(args.correction_id);
      if (concurrent) return compareExisting(concurrent);
      const source = identity(response);
      const payload: RequestPayload = { correction_id: args.correction_id, submission_id: response.submission_id, source, fields, message };
      requireSame(payload, responses.findById(response.submission_id));
      const at = now();
      insert.run(payload.correction_id, payload.submission_id, at, at + LIFETIME_MS, codec.sealSync(payload));
      return detail(args);
    },
    async apply(args: FormCorrectionApplyRequest): Promise<FormCorrectionApplyResult> {
      if (typeof args?.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(args.review_revision)) {
        throw new RpcError('bad_request', 'Review the proposed correction before applying it.');
      }
      const row = requireRow(args);
      const payload = await requestPayload(row);
      const answers = await proposedValues(row);
      return db.transaction(() => {
        const live = requireRow(args);
        const response = requireSame(payload, responses.findById(live.submission_id));
        const at = now();
        if (live.applied_at !== null) return { request: receipt(live, at), response };
        if (!answers || live.answer_blob !== row.answer_blob || revision(payload, response, live) !== args.review_revision) {
          throw new RpcError('resource_changed', 'The correction or working answers changed. Review the current comparison before applying.', 409);
        }
        const file = intakeAttachmentField(payload.fields);
        if (file && !proposedFile(live, valueAt(answers, file.name))) {
          throw new RpcError('resource_changed', 'The replacement file is unavailable. Request a new correction.', 409);
        }
        const values = { ...response.values, ...answers };
        const saved = responses.updateContent(response.submission_id, { values, visitor: response.visitor }, at);
        if (!saved) throw new RpcError('not_found', 'This form response is unavailable.', 404);
        markApplied.run(at, live.correction_id);
        return { request: receipt({ ...live, applied_at: at }, at), response: saved };
      }).immediate();
    },
    cancel(args: FormCorrectionAddress): FormCorrectionSummary {
      const row = requireRow(args);
      const at = now();
      cancelOne.run(at, row.correction_id, at);
      return receipt(requireRow(args), at);
    },
    cancelAll(): number {
      cancellationGeneration++;
      const at = now();
      return cancelOpen.run(at, at).changes;
    },
    async publicForm(id: string, token: string): Promise<PublicFormCorrection | null> {
      if (isPaused?.() || !validToken(id, token)) return null;
      const row = lookup(id);
      if (!row || row.cancelled_at !== null) return null;
      if (row.received_at !== null) return { state: 'received' };
      if (row.expires_at <= now()) return null;
      const payload = await requestPayload(row);
      if (!attachmentStorage && payload.fields.some(field => field.type === 'file')) return null;
      const live = lookup(id);
      if (!live || live.cancelled_at !== null || !sameResponse(payload.source, responses.findById(live.submission_id))) return null;
      if (live.received_at !== null) return { state: 'received' };
      return isPaused?.() || live.expires_at <= now() || !validToken(id, token)
        ? null : { state: 'awaiting', message: payload.message, fields: payload.fields };
    },
    async submit(id: string, token: string, values: Record<string, string>, upload?: IntakeAttachmentUpload): Promise<SubmitResult> {
      if (!validToken(id, token)) return 'closed';
      const row = lookup(id);
      if (!row || row.cancelled_at !== null) return 'closed';
      if (row.received_at !== null) return 'received';
      if (row.expires_at <= now()) return 'closed';
      const payload = await requestPayload(row);
      const file = intakeAttachmentField(payload.fields);
      if (file ? !attachmentStorage || !upload || Object.hasOwn(values, file.name) : upload) return 'invalid';
      const at = now();
      const sourceId = CORRECTION_FILE_SOURCE + id;
      const ids = upload ? intakeAttachmentIds(sourceId, upload, at) : undefined;
      const answers = file && ids ? { ...values, [file.name]: ids.fileId } : values;
      const valid = Object.keys(answers).length === payload.fields.length
        && payload.fields.every(field => Object.hasOwn(answers, field.name) && typeof answers[field.name] === 'string')
        && validateIntakeFormSubmission({ fields: answers }, {
          display_name: 'Correction request',
          form_definition: { form_definition_id: payload.source.form_definition_id, fields: payload.fields },
          submission_processing_rule: { target_kind: 'form_response', fields_to_include_in_target: [], fields_to_attach_as_metadata: [] },
          anti_spam: { honeypot_fields: [], rate_limit_per_ip: 1, require_proof_of_work: false, require_captcha: false },
          required_visitor_fields: { email: 'omit' },
        }).length === 0;
      if (!valid) return 'invalid';
      const save = (): SubmitResult => {
        const live = lookup(id);
        if (isPaused?.() || !validToken(id, token) || !live || live.cancelled_at !== null
          || !sameResponse(payload.source, responses.findById(live.submission_id))) return 'closed' as const;
        if (live.received_at !== null) return 'received' as const;
        const committedAt = now();
        if (live.expires_at <= committedAt) return 'closed';
        const answer: AnswerPayload = { correction_id: id, submission_id: live.submission_id, values: answers };
        return saveAnswers.run(codec.sealSync(answer), committedAt, id, committedAt).changes ? 'saved' : 'closed';
      };
      if (!upload || !attachmentStorage || !ids) return db.transaction(save).immediate();
      if (!attachmentStorage.files.gate.canWrite(upload.blob.size_bytes).ok) {
        throw new IntakeAttachmentError('There is not enough storage for this attachment. Try again later.', 503);
      }
      // Keep CAS bytes live until the correction and its exact file version
      // commit together. Concurrent uploads race on the correction receipt.
      const release = attachmentStorage.files.attachmentLifecycle?.leaseBlob(ids.libraryId, upload.blob.content_hash);
      try {
        const stored = await prepareIntakeAttachment(attachmentStorage, sourceId, upload, at);
        return commitRetainedIntakeAttachment(attachmentStorage, stored, ids, () => {
          const result = save();
          if (result !== 'saved') throw new CorrectionUploadRefused(result);
          return result;
        });
      } catch (error) {
        if (error instanceof CorrectionUploadRefused) return error.result;
        throw error;
      } finally {
        release?.();
      }
    },
  };
};

export type FormResponseCorrections = ReturnType<typeof createFormResponseCorrections>;
