import Database from 'better-sqlite3';
import type { IntakeFormConfig } from '@recued/contracts';
import { createIntakeReplyDeadlines } from '../../intake-reply-deadlines.js';
import { openFormSubmissionField, sealFormSubmissionField } from '../../ports/reception/form-pii.js';
import { writeResolvedPointerBack } from '../../ports/reception/projection/reception-resolved-pointer.js';
import { createMailSendClaimStore } from '../../storage/mail-send-claim-store.js';
import { createPublicEndpointRegistryStore } from '../../storage/public-endpoint-registry-store.js';
import { createReceptionFormSubmissionStore } from '../../storage/reception-form-store.js';
import { ensureReceptionSchema } from '../../storage/reception-store.js';
import { createWorkingDayCalendarStore } from '../../storage/working-day-calendar-store.js';

export const REPLY_FORM_ID = 'project-enquiry';
export const REPLY_FORM_NAME = 'Project enquiry';
export const REPLY_CALENDAR_ID = '9c0ea6c5-8bbd-4c58-a3e0-22bbd47b2011';
export const REPLY_ADDRESS = 'visitor@example.test';
export const REPLY_RECEIVED = Date.parse('2026-12-05T07:45:00Z'); // Friday in Los Angeles.
export const REPLY_DUE = Date.parse('2026-12-09T08:00:00Z'); // End of Tuesday.

export const createIntakeReplyFixture = () => {
  const db = new Database(':memory:');
  ensureReceptionSchema(db);
  const endpoints = createPublicEndpointRegistryStore(db);
  const submissions = createReceptionFormSubmissionStore(db);
  const form = {
    display_name: REPLY_FORM_NAME,
    success_message: 'Thank you.',
    form_definition: {
      form_definition_id: 'project-enquiry-v1',
      fields: [{ name: 'project', label: 'Project', type: 'text', required: true }],
    },
    submission_processing_rule: {
      target_kind: 'form_response', fields_to_include_in_target: [], fields_to_attach_as_metadata: [],
    },
    anti_spam: { honeypot_fields: [], rate_limit_per_ip: 20, require_proof_of_work: false, require_captcha: false },
    required_visitor_fields: { email: 'optional' },
  } satisfies IntakeFormConfig;
  const endpoint = endpoints.create({
    endpoint_id: REPLY_FORM_ID, kind: 'intake_form',
    packet_declaration: { packet_kind: 'intake_form_packet', source_query_ref: {
      kind: 'reception_form_definition', form_definition_id: form.form_definition.form_definition_id,
    } },
    bearer_secret_hmac: Buffer.alloc(32), created_at: REPLY_RECEIVED - 60_000, created_by_client_id: 'owner',
    expires_at: null, long_lived_acknowledged_at: REPLY_RECEIVED - 60_000, metadata: form,
  });
  endpoints.enable(REPLY_FORM_ID, REPLY_RECEIVED);
  const calendars = createWorkingDayCalendarStore(db);
  calendars.set({ calendar_id: REPLY_CALENDAR_ID, name: 'Office closures', closed_dates: ['2026-12-07'], revision: 1 });
  const key = new Uint8Array(32).fill(0x5a);
  let now = REPLY_RECEIVED;
  const replies = createIntakeReplyDeadlines({
    db, endpoints, findSubmission: submissions.findById, timeZone: () => 'UTC', now: () => now,
    readEmail: row => openFormSubmissionField({ key, endpoint_id: row.endpoint_id, submission_id: row.submission_id,
      field: 'visitor_email', ciphertext: row.visitor_email_encrypted }),
  });
  const setPolicy = (enabled: boolean, expected_revision = replies.settings(REPLY_FORM_ID).policy.revision) =>
    replies.change({ action: 'set_policy', enabled, expected_revision, endpoint_id: REPLY_FORM_ID,
      time_zone: 'America/Los_Angeles', calendar_id: REPLY_CALENDAR_ID });
  const submit = async (submission_id: string, email: string | null = REPLY_ADDRESS, outcome = 'pending') => {
    const seal = (field: 'visitor_email' | 'submission_blob', plaintext: string | null) =>
      sealFormSubmissionField({ key, endpoint_id: REPLY_FORM_ID, submission_id, field, plaintext });
    const row = submissions.insertIfSourceAvailable({
      submission_id, endpoint_id: REPLY_FORM_ID, form_definition_id: form.form_definition.form_definition_id,
      submitted_at: now, source_ip_hash: 'visitor-source', visitor_email_encrypted: await seal('visitor_email', email),
      submission_blob_encrypted: (await seal('submission_blob', JSON.stringify({ fields: { project: 'Workshop fit-out' } })))!,
      schema_version: 1, processing_outcome: outcome, now, window_start_at: now - 60_000, max_submissions_per_window: 20,
    });
    if (!('row' in row)) throw new Error('Fixture submission could not be saved.');
    return row.row;
  };
  const accept = (id: string) => writeResolvedPointerBack(submissions, { metadata: { reception_form_submission_id: id } },
    { top_tier_kind: 'form_response', target_id: 'accepted-' + id });
  return { db, replies, submissions, endpoint, accept, submit, setPolicy, claims: createMailSendClaimStore(db),
    now: () => now, setNow: (value: number) => { now = value; } };
};
