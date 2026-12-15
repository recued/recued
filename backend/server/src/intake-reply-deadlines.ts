import type Database from 'better-sqlite3';
import {
  INTAKE_REPLY_NOTE_MAX, INTAKE_REPLY_PAGE_SIZE, MAIL_SEND_CLAIM_DELIVERED_STATUSES,
  RECEPTION_RECORD_ID_MAX, RpcError, canonicalizeEmail, canonicalizeIanaZone, isIntakeReplyMailReference,
  isMailSendClaimDelivered, isMailSendClaimReclaimable, parseMailDraftContent,
  type IntakeReplyChange, type IntakeReplyChangeResult, type IntakeReplyListRequest, type IntakeReplyPage,
  type IntakeReplyPolicy, type IntakeReplySettings, type IntakeReplySummary, type MailSendClaimStatus,
} from '@recued/contracts';
import { parseIntakeFormConfig } from './ports/reception/transformations/intake-form.js';
import { createIntakeReplyDeadlineRows } from './storage/intake-reply-deadline-store.js';
import { ensureMailSendClaimSchema, MAIL_SEND_CLAIMS_TABLE } from './storage/mail-send-claim-store.js';
import type { PublicEndpointRegistryStore } from './storage/public-endpoint-registry-store.js';
import type { FormSubmissionSummary } from './storage/reception-form-store.js';

type Row = Pick<IntakeReplySummary, 'submission_id' | 'endpoint_id' | 'due_on' | 'due_at' | 'time_zone'> & {
  submitted_at: number; mail_ref: string; answered_at: number | null; answer_note: string | null;
  mail_status: MailSendClaimStatus | null; mail_sent_at: number | null; mail_updated_at: number | null;
};
type SendInput = { reconciliation_id?: unknown; to?: unknown; cc?: unknown; bcc?: unknown };
const choose = (value: unknown): value is string => typeof value === 'string' && value.length > 0
  && value.length <= RECEPTION_RECORD_ID_MAX && !/[\u0000-\u001f\u007f]/u.test(value);
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (): never => {
  throw new RpcError('resource_changed', 'This request or its reply status changed. Open it again to review the latest details.', 409);
};
const alreadyReplied = (row: Row): boolean => row.mail_status !== null && isMailSendClaimDelivered(row.mail_status);
const pendingSend = (row: Row): boolean =>
  row.mail_status !== null && !alreadyReplied(row) && !isMailSendClaimReclaimable(row.mail_status);
const noRecipients = (value: unknown): boolean => value === undefined || value === null || Array.isArray(value) && value.length === 0;

export const createIntakeReplyDeadlines = (deps: {
  db: Database.Database;
  endpoints: Pick<PublicEndpointRegistryStore, 'findById'>;
  findSubmission(id: string): FormSubmissionSummary | null;
  readEmail(row: FormSubmissionSummary): Promise<string | null>;
  timeZone(): string;
  now(): number;
}) => {
  const { db } = deps;
  const store = createIntakeReplyDeadlineRows(db);
  ensureMailSendClaimSchema(db);
  const accepted = `
    SELECT d.*, s.endpoint_id, s.submitted_at, m.status AS mail_status, m.sent_at AS mail_sent_at, m.updated_at AS mail_updated_at
    FROM reception_intake_reply_deadline d
    JOIN reception_form_submission s ON s.submission_id=d.submission_id
    LEFT JOIN ${MAIL_SEND_CLAIMS_TABLE} m ON m.reconciliation_id=d.mail_ref
    WHERE s.processing_outcome='processed' AND s.resolved_target_id IS NOT NULL`;
  const byId = db.prepare<[string], Row>(accepted + ' AND d.submission_id=?');
  const byMail = db.prepare<[string], Row>(accepted + ' AND d.mail_ref=?');
  const doneStatuses = MAIL_SEND_CLAIM_DELIVERED_STATUSES.map(status => "'" + status + "'").join(',');
  const page = db.prepare<[number, number, number, number], Row>(accepted + `
    AND d.answered_at IS NULL AND (m.status IS NULL OR m.status NOT IN (${doneStatuses}))
    AND (?=0 OR d.due_at<=?) ORDER BY d.due_at,d.submission_id LIMIT ? OFFSET ?`);
  const answer = db.prepare(`
    UPDATE reception_intake_reply_deadline SET answered_at=?,answer_note=? WHERE submission_id=? AND answered_at IS NULL`);

  const form = (id: string) => {
    if (!choose(id)) return bad('Choose an intake form.');
    const endpoint = deps.endpoints.findById(id);
    const config = endpoint?.kind === 'intake_form' ? parseIntakeFormConfig(endpoint.metadata) : null;
    if (!endpoint || !config) throw new RpcError('not_found', 'This intake form is unavailable.', 404);
    return { name: config.display_name, canEnable: config.required_visitor_fields.email !== 'omit' && endpoint.revoked_at === null };
  };
  const formName = (id: string): string => {
    const endpoint = deps.endpoints.findById(id);
    const name = endpoint?.metadata.display_name;
    return typeof name === 'string' && name.trim() ? name : 'Intake form';
  };
  const view = (row: Row, now = deps.now()): IntakeReplySummary => {
    const status = row.answered_at !== null ? 'handled_elsewhere' : alreadyReplied(row) ? 'replied'
      : pendingSend(row) ? 'sending' : 'waiting';
    const answeredAt = row.answered_at ?? (status === 'replied' ? row.mail_sent_at ?? row.mail_updated_at : null);
    return { submission_id: row.submission_id, endpoint_id: row.endpoint_id, form_name: formName(row.endpoint_id),
      received_at: row.submitted_at, due_on: row.due_on, due_at: row.due_at, time_zone: row.time_zone, status,
      overdue: answeredAt === null && row.due_at <= now, ...(answeredAt !== null ? { answered_at: answeredAt } : {}),
      ...(row.answer_note ? { note: row.answer_note } : {}) };
  };
  const load = (id: string): Row => {
    if (!choose(id)) return bad('Choose an intake submission.');
    const row = byId.get(id);
    if (!row) throw new RpcError('not_found', 'This submission has no active reply deadline record.', 404);
    return row;
  };
  const open = (row: Row): void => {
    if (row.answered_at !== null || alreadyReplied(row)) return changed();
  };
  const original = (row: Row) => {
    const source = deps.findSubmission(row.submission_id);
    if (source?.endpoint_id !== row.endpoint_id || !source.visitor_email_encrypted || source.record_kind !== 'intake') return changed();
    return source;
  };
  const recipient = async (source: FormSubmissionSummary): Promise<string> => {
    const email = canonicalizeEmail(await deps.readEmail(source) ?? '');
    if (!email) return bad('This request has no reply address.');
    return email;
  };

  const writePolicy = db.transaction((input: Extract<IntakeReplyChange, { action: 'set_policy' }>): IntakeReplyPolicy => {
    const current = form(input.endpoint_id);
    const saved = store.getPolicy(input.endpoint_id);
    if ((saved?.revision ?? 0) !== input.expected_revision) return changed();
    if (typeof input.enabled !== 'boolean' || (input.enabled && !current.canEnable)) {
      return bad('Use a form that collects a visitor email address.');
    }
    const timeZone = canonicalizeIanaZone(input.time_zone);
    if (timeZone === null) return bad('Choose a valid time zone.');
    if (input.calendar_id !== null && (!choose(input.calendar_id) || !store.calendars.get(input.calendar_id))) {
      return bad('Choose a saved closure calendar.');
    }
    const policy: IntakeReplyPolicy = { enabled: input.enabled, time_zone: timeZone, calendar_id: input.calendar_id,
      revision: (saved?.revision ?? 0) + 1 };
    store.putPolicy(input.endpoint_id, policy);
    return policy;
  }).immediate;

  const elsewhere = db.transaction((input: Extract<IntakeReplyChange, { action: 'record_elsewhere' }>): IntakeReplySummary => {
    const row = load(input.submission_id);
    if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > INTAKE_REPLY_NOTE_MAX)) {
      return bad('Use a note of up to 500 characters.');
    }
    const note = input.note?.trim() || null;
    if (row.answered_at !== null) return row.answer_note === note ? view(row) : changed();
    open(row);
    if (pendingSend(row)) throw new RpcError('resource_changed', 'Resolve the pending Mail send before recording a response elsewhere.', 409);
    answer.run(deps.now(), note, row.submission_id);
    return view(load(row.submission_id));
  }).immediate;

  return {
    list(input: IntakeReplyListRequest = {}): IntakeReplyPage {
      const offset = input.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - INTAKE_REPLY_PAGE_SIZE
        || (input.overdue_only !== undefined && typeof input.overdue_only !== 'boolean')) return bad('Choose a valid page of replies.');
      const now = deps.now();
      const size = INTAKE_REPLY_PAGE_SIZE;
      const rows = page.all(input.overdue_only ? 1 : 0, now, size + 1, offset);
      return { replies: rows.slice(0, size).map(row => view(row, now)), ...(rows.length > size ? { next_offset: offset + size } : {}) };
    },
    read(id: string): IntakeReplySummary { return view(load(id)); },
    settings(endpoint_id: string): IntakeReplySettings {
      const { name, canEnable } = form(endpoint_id);
      return { endpoint_id, form_name: name, can_enable: canEnable,
        policy: store.getPolicy(endpoint_id) ?? { enabled: false, time_zone: deps.timeZone(), calendar_id: null, revision: 0 },
        calendars: store.calendars.list().map(({ calendar_id, name }) => ({ calendar_id, name })) };
    },
    async change(input: IntakeReplyChange): Promise<IntakeReplyChangeResult> {
      if (input?.action === 'set_policy') return { policy: writePolicy(input) };
      if (input?.action === 'record_elsewhere') return { reply: elsewhere(input) };
      if (input?.action !== 'prepare_reply' || !choose(input.sender)) return bad('Choose a send-capable mailbox for the reply.');
      const row = load(input.submission_id);
      open(row);
      const source = original(row);
      const to = await recipient(source);
      open(load(row.submission_id));
      if (original(row).visitor_email_encrypted !== source.visitor_email_encrypted) return changed();
      return { draft: { idempotency_key: row.mail_ref, content: parseMailDraftContent({
        sender_mail_instance: input.sender, to: [to], subject: 'Re: ' + formName(row.endpoint_id).replace(/\s+/gu, ' ').slice(0, 120),
        body: '', body_format: 'text', reconciliation_id: row.mail_ref,
      }) } };
    },
    async guardSend(input: SendInput): Promise<() => void> {
      if (!isIntakeReplyMailReference(input.reconciliation_id)) return bad('Open the intake request to send its reply.');
      const row = byMail.get(input.reconciliation_id);
      if (!row) return changed();
      const source = original(row);
      const email = await recipient(source);
      if (!Array.isArray(input.to) || input.to.length !== 1 || canonicalizeEmail(input.to[0]) !== email
        || !noRecipients(input.cc) || !noRecipients(input.bcc)) return bad('Send this reply to the address on the intake request.');
      const assert = () => {
        const current = load(row.submission_id);
        open(current);
        if (current.mail_ref !== input.reconciliation_id || original(current).visitor_email_encrypted !== source.visitor_email_encrypted) return changed();
      };
      assert();
      return assert;
    },
  };
};

export type IntakeReplyDeadlines = ReturnType<typeof createIntakeReplyDeadlines>;
