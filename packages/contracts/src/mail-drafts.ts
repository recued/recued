/** Local saved drafts. None of these methods sends, schedules or approves. */
import { RpcError } from './rpc/types.js';
import { normalizeMailSend } from './mail-compose/normalize.js';
import { MAIL_MESSAGE_SUBJECT_MAX } from './mail.js';
import { PREAPPROVAL_LIMITS, parsePreapprovalJson, type PreapprovalJson } from './preapproval.js';
import { parseMailFollowUpPreference } from './mail-follow-up-send.js';
import { hasUnknownFollowUpFields } from './mail-follow-up-fields.js';
import { normalizeMailReplyMessageId } from './mail-compose/message.js';
import { approvalFieldLabel } from './ask-detail-label.js';

export type MailDraftContent = Record<string, PreapprovalJson> & {
  sender_mail_instance: string; to: string[]; subject: string; body: string; body_format: 'text' | 'html';
};
/** Local draft preferences are not arguments to the send recipe. */
export const mailDraftRecipeConfig = (content: MailDraftContent): Record<string, PreapprovalJson> => {
  const { follow_up: _preference, undo_send: _tick, ...message } = content;
  return message;
};
/** The last email that went out from a saved draft: when (ISO 8601), and the version of the draft it was written from.
 *  A draft at a later revision has been changed since.
 *  ⛔ `at` is text because an AI reads it too. Given the milliseconds, agnes-3.0-flash told the owner a wrong time in every
 *  answer; given the time with their zone's offset, as the draft operations write it, the right one in 10 of 10. */
export interface MailDraftSent { at: string; revision: number }
/** The version of a saved draft that the composer's email is written from. */
export interface MailDraftSource { draft_id: string; revision: number }
export interface MailDraft {
  draft_id: string; incarnation: string; revision: number; content: MailDraftContent;
  /** `null`: no email went out from it. Absent: this server keeps no track of it. */
  sent?: MailDraftSent | null;
  /** Derived from the server's original draft save key, never from content. */
  reply_watch_id?: string;
  delivery_replacement?: true;
  origin_contract_id: string | null; created_at: number; updated_at: number;
}
export type MailDraftSummary = Omit<MailDraft, 'content'> & {
  subject: string; sender_mail_instance: string;
  /** Optional for clients connected to a server predating recipient previews. */
  to?: string[]; cc?: string[]; bcc?: string[];
};
export interface MailDraftCreateRequest { idempotency_key: string; content: MailDraftContent }
export interface MailDraftUpdateRequest { draft_id: string; expected_revision: number; content: MailDraftContent }
export interface MailDraftDeleteRequest { draft_id: string; expected_revision: number }
export interface MailDraftListRequest { cursor?: string; limit?: number; query?: string; sender_mail_instance?: string; in_reply_to?: string }
export type MailDraftErrorCode = 'mail_draft_not_found' | 'mail_draft_stale' | 'mail_draft_conflict';
const bad = (message: string): never => { throw new RpcError('BAD_INPUT', message, 400); };
const object = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) {
    return bad('Invalid saved draft fields.');
  }
  return value as Record<string, unknown>;
};
export const parseMailDraftId = (value: unknown): string => typeof value === 'string'
  && /^mad_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) ? value : bad('Invalid saved draft ID.');
const revision = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
  ? value : bad('The current draft revision is required.');
const contentFields = [
  'sender_mail_instance', 'to', 'cc', 'bcc', 'subject', 'body', 'body_format',
  'in_reply_to', 'references', 'reply_to', 'reconciliation_id', 'attachments', 'follow_up', 'undo_send',
];
export const hasUnknownMailDraftFields = (content: Record<string, unknown>): boolean =>
  Object.keys(content).some(key => !contentFields.includes(key)) || hasUnknownFollowUpFields(content.follow_up);
const parseContent = (value: unknown, stored: boolean): MailDraftContent => {
  const raw = object(value, contentFields);
  try { parsePreapprovalJson(raw); }
  catch (error) {
    // Give a misspelled preference the same refusal when its setting resolved to undefined.
    if (hasUnknownFollowUpFields(raw.follow_up)) parseMailFollowUpPreference(raw.follow_up);
    // A recipe reference can resolve to undefined, also inside a list or a group.
    // Say which field failed without quoting any part of the message.
    for (const [key, field] of Object.entries(raw)) {
      try { parsePreapprovalJson(field, 1); }
      catch { bad(`The draft needs a value for ${approvalFieldLabel(key)}.`); }
    }
    throw error;
  }
  if (raw.body_format !== undefined && raw.body_format !== 'text' && raw.body_format !== 'html') bad('Body format must be text or html.');
  const normalized = normalizeMailSend(raw, stored ? { storedRecipients: true } : {});
  if (normalized.subject.length > MAIL_MESSAGE_SUBJECT_MAX) bad('The draft subject is too long.');
  const content: MailDraftContent = { sender_mail_instance: normalized.instance, to: normalized.to, subject: normalized.subject,
    body: normalized.body_html ?? normalized.body_text, body_format: normalized.body_html !== undefined ? 'html' : 'text' };
  if (raw.follow_up !== undefined) content.follow_up = parsePreapprovalJson(parseMailFollowUpPreference(raw.follow_up));
  for (const key of ['cc', 'bcc', 'in_reply_to', 'references', 'reply_to', 'reconciliation_id'] as const) {
    if (normalized[key] !== undefined) content[key] = normalized[key]!;
  }
  // ⛔ A DRAFT OUTLIVES THE RUN THAT WROTE IT, so it may hold only durable
  // record ids. A run-scoped temp ref saved here would dangle the moment its
  // run ended — the draft would look complete and send nothing.
  if (normalized.attachments !== undefined) {
    const durable = normalized.attachments.filter((a): a is string => typeof a === 'string');
    if (durable.length !== normalized.attachments.length) {
      bad('A saved draft cannot carry a run-scoped attachment. Keep the file first.');
    }
    if (durable.length) content.attachments = durable;
  }
  // The owner's tick for "Give me 20 seconds to undo sending". It says how their window sends the draft, never that it may go.
  if (raw.undo_send !== undefined && typeof raw.undo_send !== 'boolean') bad('Undo Send must be on or off.');
  if (raw.undo_send === true) content.undo_send = true;
  if (new TextEncoder().encode(JSON.stringify(content)).length > PREAPPROVAL_LIMITS.plan_bytes) bad('The saved draft is too large for review.');
  return content;
};
export const parseMailDraftContent = (value: unknown): MailDraftContent => parseContent(value, false);
/** A saved draft, read back as it was saved. A draft saved before the one-address-per-entry rule
 *  (`65a427f18`) can hold "ann@example.com, bob@example.com" in one entry. Parsed with that rule,
 *  it could not be opened, fixed or deleted, and it failed the whole Saved drafts list. Reading
 *  skips the rule. Saving a change, sending, exporting to a mailbox and review still apply it, so
 *  such a draft goes nowhere until each recipient has an entry of its own. */
export const readStoredMailDraftContent = (value: unknown): MailDraftContent => parseContent(value, true);
export const parseMailDraftCreate = (value: unknown): MailDraftCreateRequest => {
  const row = object(value, ['idempotency_key', 'content']);
  if (typeof row.idempotency_key !== 'string' || !row.idempotency_key.length || row.idempotency_key.length > 128) bad('A draft save request key is required.');
  return { idempotency_key: row.idempotency_key as string, content: parseMailDraftContent(row.content) };
};
export const parseMailDraftSource = (value: unknown): MailDraftSource => {
  const row = object(value, ['draft_id', 'revision']);
  return { draft_id: parseMailDraftId(row.draft_id), revision: revision(row.revision) };
};
export const parseMailDraftGet = (value: unknown): { draft_id: string } => {
  const row = object(value, ['draft_id']); return { draft_id: parseMailDraftId(row.draft_id) };
};
export const parseMailDraftUpdate = (value: unknown): MailDraftUpdateRequest => {
  const row = object(value, ['draft_id', 'expected_revision', 'content']);
  return { draft_id: parseMailDraftId(row.draft_id), expected_revision: revision(row.expected_revision), content: parseMailDraftContent(row.content) };
};
export const parseMailDraftDelete = (value: unknown): MailDraftDeleteRequest => {
  const row = object(value, ['draft_id', 'expected_revision']);
  return { draft_id: parseMailDraftId(row.draft_id), expected_revision: revision(row.expected_revision) };
};
export const parseMailDraftList = (value: unknown): MailDraftListRequest & { cursor: string; limit: number; query: string } => {
  const row = object(value ?? {}, ['cursor', 'limit', 'query', 'sender_mail_instance', 'in_reply_to']); const limit = row.limit ?? 25;
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) bad('Draft page limit must be 1 to 100.');
  if (row.query !== undefined && (typeof row.query !== 'string' || row.query.length > 200)) bad('Draft search must be at most 200 characters.');
  if (row.sender_mail_instance !== undefined && (typeof row.sender_mail_instance !== 'string'
    || !row.sender_mail_instance.trim() || row.sender_mail_instance.length > 256)) bad('A sender mailbox is required.');
  const inReplyTo = normalizeMailReplyMessageId(row.in_reply_to);
  if (row.in_reply_to !== undefined && (!inReplyTo || row.sender_mail_instance === undefined)) {
    bad('A reply draft lookup requires a mailbox and one original Message-ID.');
  }
  return { cursor: row.cursor === undefined ? '' : parseMailDraftId(row.cursor), limit: limit as number,
    query: (row.query as string | undefined)?.trim() ?? '',
    ...(row.sender_mail_instance !== undefined ? { sender_mail_instance: row.sender_mail_instance as string } : {}),
    ...(inReplyTo ? { in_reply_to: inReplyTo } : {}) };
};
