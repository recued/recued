import { createHmac, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  INTAKE_DETAILS_LINK_DAYS, INTAKE_DETAILS_TEXT_MAX, RECEPTION_INTAKE_DETAILS_PATH, RpcError,
  type IntakeDetailsAddress, type IntakeDetailsCursor, type IntakeDetailsListRequest, type IntakeDetailsNote,
  type IntakeDetailsPage, type IntakeDetailsSummary,
} from '@recued/contracts';
import type { PreapprovalCodec } from './storage/preapproval-codec.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';

const PAGE_SIZE = 30;
const LIFETIME = INTAKE_DETAILS_LINK_DAYS * 86_400_000;
const SUBMISSION_ID = /^[A-Za-z0-9_-]{1,180}$/u;
const SECRET = /^[A-Za-z0-9_-]{43}$/u;
const validId = (value: unknown): value is string => typeof value === 'string' && SUBMISSION_ID.test(value);
const validTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

interface SubmissionIdentity {
  submission_id: string;
  endpoint_id: string;
  form_definition_id: string;
  submitted_at: number;
}

interface Source extends SubmissionIdentity {
  processing_outcome: string;
}

interface Row extends SubmissionIdentity {
  form_name: string;
  received_at: number;
  reviewed_at: number | null;
  note_blob: string | null;
  has_form_response: number;
}

const sameSource = (left: SubmissionIdentity, right: SubmissionIdentity) => left.submission_id === right.submission_id
  && left.endpoint_id === right.endpoint_id && left.form_definition_id === right.form_definition_id
  && left.submitted_at === right.submitted_at;
const address = (value: IntakeDetailsAddress) => {
  if (!validId(value?.submission_id)) throw new RpcError('bad_request', 'Choose an original intake submission.', 400);
  return value.submission_id;
};
const summarize = (row: Row): IntakeDetailsSummary => ({
  submission_id: row.submission_id, endpoint_id: row.endpoint_id, form_name: row.form_name,
  received_at: row.received_at, reviewed_at: row.reviewed_at, has_form_response: row.has_form_response === 1,
});

export const createIntakeDetails = (deps: {
  db: Database.Database;
  endpoints: Pick<PublicEndpointRegistryStore, 'findById'>;
  codec: Pick<PreapprovalCodec, 'sealSync' | 'open'>;
  getPepper(): Buffer;
  now(): number;
  isPaused?(): boolean;
}) => {
  const { db, codec, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_intake_details (
      submission_id TEXT PRIMARY KEY, endpoint_id TEXT NOT NULL, form_definition_id TEXT NOT NULL,
      submitted_at INTEGER NOT NULL, form_name TEXT NOT NULL, received_at INTEGER NOT NULL,
      reviewed_at INTEGER, note_blob TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_reception_intake_details_review
      ON reception_intake_details(received_at DESC, submission_id DESC) WHERE note_blob IS NOT NULL AND reviewed_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS prune_intake_details_with_submission AFTER DELETE ON reception_form_submission
    WHEN NOT EXISTS (SELECT 1 FROM form_response f WHERE f.submission_id=OLD.submission_id
      AND f.endpoint_id=OLD.endpoint_id AND f.form_definition_id=OLD.form_definition_id AND f.submitted_at=OLD.submitted_at)
    BEGIN DELETE FROM reception_intake_details WHERE submission_id=OLD.submission_id AND endpoint_id=OLD.endpoint_id
      AND form_definition_id=OLD.form_definition_id AND submitted_at=OLD.submitted_at; END;
    CREATE TRIGGER IF NOT EXISTS prune_intake_details_with_form_response AFTER DELETE ON form_response
    WHEN NOT EXISTS (SELECT 1 FROM reception_form_submission s WHERE s.submission_id=OLD.submission_id
      AND s.endpoint_id=OLD.endpoint_id AND s.form_definition_id=OLD.form_definition_id AND s.submitted_at=OLD.submitted_at)
    BEGIN DELETE FROM reception_intake_details WHERE submission_id=OLD.submission_id AND endpoint_id=OLD.endpoint_id
      AND form_definition_id=OLD.form_definition_id AND submitted_at=OLD.submitted_at; END;
  `);
  const readSubmission = db.prepare<[string], Source>(`SELECT submission_id, endpoint_id, form_definition_id, submitted_at, processing_outcome
    FROM reception_form_submission WHERE submission_id=? AND slot_start_at IS NULL AND form_definition_id IS NOT NULL`);
  const readFormResponse = db.prepare<[string], Source>(`SELECT submission_id, endpoint_id, form_definition_id, submitted_at,
    lifecycle_state AS processing_outcome FROM form_response WHERE submission_id=?`);
  const hasFormResponse = `EXISTS (SELECT 1 FROM form_response f WHERE f.submission_id=d.submission_id
    AND f.endpoint_id=d.endpoint_id AND f.form_definition_id=d.form_definition_id AND f.submitted_at=d.submitted_at)`;
  const select = `SELECT d.*, ${hasFormResponse} AS has_form_response FROM reception_intake_details d`;
  const find = db.prepare<[string], Row>(`${select} WHERE d.submission_id=?`);
  const list = db.prepare<[number | null, number, string, number], Row>(`${select}
    WHERE note_blob IS NOT NULL AND reviewed_at IS NULL AND (? IS NULL OR (received_at,submission_id)<(?,?))
    ORDER BY received_at DESC, submission_id DESC LIMIT ?`);
  const insert = db.prepare(`INSERT INTO reception_intake_details
    (submission_id,endpoint_id,form_definition_id,submitted_at,form_name,received_at,note_blob)
    VALUES (?,?,?,?,?,?,?)`);
  const mark = db.prepare(`UPDATE reception_intake_details SET reviewed_at=? WHERE submission_id=? AND received_at=?
    AND reviewed_at IS NULL AND note_blob IS NOT NULL`);
  const sourceFor = (id: string) => readSubmission.get(id) ?? readFormResponse.get(id);
  const endpointFor = (source: Source, at: number) => {
    const endpoint = deps.endpoints.findById(source.endpoint_id);
    const config = endpoint?.metadata;
    return !deps.isPaused?.() && endpoint?.kind === 'intake_form' && endpoint.enabled && endpoint.revoked_at === null
      && (endpoint.expires_at === null || endpoint.expires_at > at) && config?.allow_additional_details === true
      && validTime(source.submitted_at) && source.submitted_at <= at && source.submitted_at + LIFETIME > at ? endpoint : null;
  };
  const sign = (source: Source) => createHmac('sha256', deps.getPepper()).update(JSON.stringify([
    'recued-intake-details-v1', source.submission_id, source.endpoint_id, source.form_definition_id, source.submitted_at,
  ])).digest('base64url');
  const authorize = (id: string, secret: string, at: number) => {
    if (!validId(id) || !SECRET.test(secret)) return null;
    const source = sourceFor(id);
    if (!source || !timingSafeEqual(Buffer.from(secret), Buffer.from(sign(source)))) return null;
    const endpoint = endpointFor(source, at);
    return endpoint ? { source, endpoint } : null;
  };

  return {
    issue(submissionId: string): string | null {
      const source = validId(submissionId) ? readSubmission.get(submissionId) : undefined;
      return source && endpointFor(source, now()) ? `${RECEPTION_INTAKE_DETAILS_PATH}/${source.submission_id}?t=${sign(source)}` : null;
    },
    publicState(submissionId: string, secret: string): 'open' | 'received' | 'closed' {
      const access = authorize(submissionId, secret, now());
      if (!access) return 'closed';
      const row = find.get(submissionId);
      return row ? sameSource(access.source, row) ? 'received' : 'closed' : 'open';
    },
    submit(submissionId: string, secret: string, text: string): 'saved' | 'received' | 'closed' | 'invalid' {
      if (typeof text !== 'string' || !text.trim() || text.length > INTAKE_DETAILS_TEXT_MAX || text.includes('\0')) return 'invalid';
      return db.transaction(() => {
        const at = now();
        const access = authorize(submissionId, secret, at);
        if (!access) return 'closed' as const;
        const { source, endpoint } = access;
        const row = find.get(submissionId);
        if (row) return sameSource(source, row) ? 'received' as const : 'closed' as const;
        const suppressed = source.processing_outcome === 'spam' || source.processing_outcome === 'rejected_domain';
        const name = endpoint.metadata.display_name;
        // Filtered submissions receive the same acknowledgement. Their follow-up text is never retained.
        const blob = suppressed ? null : codec.sealSync({ ...source, text: text.trim() });
        insert.run(source.submission_id, source.endpoint_id, source.form_definition_id, source.submitted_at,
          typeof name === 'string' && name.trim() ? name.trim().slice(0, 128) : 'Intake form', at, blob);
        return 'saved' as const;
      }).immediate();
    },
    list(input: IntakeDetailsListRequest): IntakeDetailsPage {
      const before = input?.before;
      if (before !== undefined && (!validId(before?.submission_id) || !validTime(before.received_at))) {
        throw new RpcError('bad_request', 'Refresh the list of intake updates.', 400);
      }
      const rows = list.all(before?.received_at ?? null, before?.received_at ?? 0, before?.submission_id ?? '', PAGE_SIZE + 1);
      const notes = rows.slice(0, PAGE_SIZE).map(summarize);
      const last = notes.at(-1);
      return { notes, ...(last && rows.length > PAGE_SIZE
        ? { next_cursor: { received_at: last.received_at, submission_id: last.submission_id } } : {}) };
    },
    async get(input: IntakeDetailsAddress): Promise<IntakeDetailsNote | null> {
      if (!validId(input?.submission_id)) return null;
      const row = find.get(input.submission_id);
      if (!row?.note_blob) return null;
      const decoded = await codec.open(row.note_blob) as (Source & { text: string }) | null;
      if (!decoded || !sameSource(decoded, row) || typeof decoded.text !== 'string') throw new Error('Invalid saved intake details.');
      const live = find.get(row.submission_id);
      return live?.note_blob === row.note_blob ? { ...summarize(live), text: decoded.text } : null;
    },
    review(input: IntakeDetailsCursor): { reviewed: boolean } {
      const id = address(input);
      if (!validTime(input.received_at)) throw new RpcError('bad_request', 'Open the intake update before marking it reviewed.', 400);
      mark.run(now(), id, input.received_at);
      const row = find.get(id);
      return { reviewed: row?.received_at === input.received_at && row.note_blob !== null && row.reviewed_at !== null };
    },
  };
};

export type IntakeDetails = ReturnType<typeof createIntakeDetails>;
