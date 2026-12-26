/** D-261 — an action a person says yes to before its time, as they read it: its values in the open, and what no person can
 *  read kept for "Technical details", folded and never dropped (D-270). The app's page and the messenger's question read
 *  it here, so neither shows a value the other hides.
 *
 *  Spec: D-261. Pure. */
import { approvalFieldLabel } from './ask-detail-label.js';
import { grantSwitchText } from './grant-switch-guide.js';
import { kernelOpNamed } from './kernel-op-terms.js';
import { mailHtmlWords } from './mail-compose/html-words.js';
import { describeCatalogOperation } from './operation-phrase.js';
import type { PreapprovalActivation, PreapprovalJson, PreapprovalMemberReview, PreapprovalReview, PreapprovalRiskTier } from './preapproval.js';
import { isUnseenRowLabel, readUnseenLetters, rowsWithUnseenSaid } from './unseen-letters.js';

export type PreapprovalRow = readonly [name: string, value: string];
export interface PreapprovalShown {
  /** What stands in the open, in order. */
  readonly rows: readonly PreapprovalRow[];
  /** The values no row shows as they are sent, by their own names: folded, never dropped (D-270). */
  readonly folded: Readonly<Record<string, PreapprovalJson>>;
  /** The source of an email written in HTML, whole: its Message row is its words. For the fold, on its own. */
  readonly source?: string;
}
type Reviewed = Pick<PreapprovalReview, 'members' | 'activation'>;

const MAIL_SEND = 'core.mail.send';

/** Several names on one line; any other value as it is sent. */
const list = (value: unknown): string => Array.isArray(value) && value.every(item => typeof item === 'string')
  ? value.join(', ') : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const empty = (value: unknown): boolean => value === undefined || value === null || Array.isArray(value) && value.length === 0
  || typeof value === 'string' && value.trim() === '';

const parentOf = (review: Pick<Reviewed, 'members'>, member: PreapprovalMemberReview): PreapprovalMemberReview | undefined =>
  member.parent_member_id === null ? undefined : review.members.find(other => other.member_id === member.parent_member_id);

export const isPreapprovalEmail = (member: Pick<PreapprovalMemberReview, 'op_id'>): boolean => member.op_id === MAIL_SEND;
/** A file an email carries: the email's own row names it. */
export const isPreapprovalEmailFile = (review: Pick<Reviewed, 'members'>, member: PreapprovalMemberReview): boolean =>
  parentOf(review, member)?.op_id === MAIL_SEND;

/** What stands in the open of one action, and which of its values do not.
 *
 *  An email as a person reads it: who sends it, who gets it, the subject, the text, and its files by their names. A field
 *  left empty, and the mailbox's name inside Recued (From says whose it is), stand under "Technical details" only. One
 *  written in HTML reads as its words (`mailHtmlWords`), with its source folded under them (`source`).
 *
 *  ⛔ Every other value is a row, because an AI can put any words into a field (D-270, 2026-12-23), and "You" may have asked
 *  through the chat. Only an email the owner sends from their own window (Undo Send, which the server takes from nowhere
 *  else) leaves out its codes (those that tie a reply to its email, and the one Recued gives it) and the word for plain text.
 *
 *  Any other action keeps every field, an empty one too. A connection's number stands in the open only where no account
 *  says which one it is. */
export const preapprovalShown = (review: Reviewed, member: PreapprovalMemberReview): PreapprovalShown => {
  const { rows, folded, source } = shownOf(review, member);
  const said = (pairs: readonly PreapprovalRow[]) => rowsWithUnseenSaid(pairs.map(([label, value]) => ({ label, value })));
  // 2026-12-25 — a folded value that hides something: what it hides stands in the open.
  const under = said(Object.entries(folded).map(([key, value]) => [approvalFieldLabel(key), list(value)] as const)).filter(({ label }) => isUnseenRowLabel(label));
  return { rows: [...said(rows), ...under].map(({ label, value }) => [label, value] as const), folded, ...(source === undefined ? {} : { source }) };
};
const shownOf = (review: Reviewed, member: PreapprovalMemberReview): PreapprovalShown => {
  const rows: PreapprovalRow[] = [];
  const folded: Record<string, PreapprovalJson> = { ...member.arguments };
  /** A value in the open, as it is sent. */
  const show = (key: string, name = approvalFieldLabel(key)): void => {
    const value = member.arguments[key];
    if (empty(value)) return;
    rows.push([name, list(value)]);
    delete folded[key];
  };
  if (isPreapprovalEmail(member)) {
    const own = review.activation.kind === 'mail_undo_send';
    const { attachments, body, body_format } = member.arguments;
    const source = body_format === 'html' && typeof body === 'string' && !empty(body) ? body : undefined;
    const files = member.required_child_ids.flatMap(id => review.members.find(other => other.member_id === id)?.label ?? []);
    if (member.account_id) rows.push(['From', member.account_id]); else show('sender_mail_instance', 'From');
    ['to', 'cc', 'bcc', 'reply_to'].forEach(key => show(key));
    if (empty(member.arguments.subject)) rows.push(['Subject', '(No subject)']); else show('subject', 'Subject');
    if (source !== undefined) {
      rows.push(['Message', mailHtmlWords(source)]);
      // The fold of the source says that it is HTML.
      delete folded.body; delete folded.body_format;
    } else if (empty(body)) rows.push(['Message', '(Empty email)']); else show('body', 'Message');
    if (files.length > 0 && files.length === [attachments ?? []].flat().length) rows.push(['Attachments', files.join(', ')]);
    else show('attachments');
    for (const key of Object.keys(member.arguments)) {
      if (['sender_mail_instance', 'to', 'cc', 'bcc', 'reply_to', 'subject', 'body', 'attachments'].includes(key)
        || key === 'body_format' && source !== undefined) continue;
      const code = ['in_reply_to', 'references', 'reconciliation_id'].includes(key)
        || key === 'body_format' && member.arguments[key] === 'text';
      if (!(own && code)) show(key);
    }
    return { rows, folded, ...(source === undefined ? {} : { source }) };
  }
  if (isPreapprovalEmailFile(review, member)) return { rows, folded };
  if (member.account_id) rows.push(['Account', member.account_id]);
  else if (member.connection_id) rows.push(['Connection', member.connection_id]);
  for (const [key, value] of Object.entries(member.arguments)) {
    if (member.resource_review && Array.isArray(value) && value.length === 0) continue;
    // Which version of the record was shown: a number for Recued, and its page says that only that one is changed.
    if (member.resource_review && ['expected_version', 'expected_revision'].includes(key) && typeof value === 'number') continue;
    rows.push([approvalFieldLabel(key), typeof value === 'string' && value.trim() ? value
      : Array.isArray(value) && value.length && ['to', 'cc', 'bcc'].includes(key) ? list(value) : JSON.stringify(value, null, 2)]);
    delete folded[key];
  }
  return { rows, folded };
};

/** The server's line about an action, unless its rows say the same: an email's says who sends it and who gets it. */
export const preapprovalDetail = (member: PreapprovalMemberReview): string | undefined =>
  !member.detail || isPreapprovalEmail(member) && member.detail === `From ${member.account_id} · To ${list(member.arguments.to)}`
    ? undefined : member.detail;

/** How far an action reaches, in words. */
export const PREAPPROVAL_RISK_WORDS: Readonly<Record<PreapprovalRiskTier, string>> = {
  destructive: 'This changes or deletes things for good.',
  admin: 'This changes your account or workspace settings.',
  write: 'Makes changes',
  read: 'Read only',
};

const theOneEmail = (review: Pick<PreapprovalReview, 'members' | 'selected_member_ids' | 'coverage'>): PreapprovalMemberReview | undefined => {
  const actions = review.members.filter(member => !member.parent_member_id && review.selected_member_ids.includes(member.member_id));
  return review.coverage === 'complete' && actions.length === 1 && isPreapprovalEmail(actions[0]!) ? actions[0] : undefined;
};
/** Whether the question is about one email and nothing else: it is asked as an email then, not as a run. */
export const preapprovalAsksOneEmail = (review: Parameters<typeof theOneEmail>[0]): boolean => theOneEmail(review) !== undefined;

/** The question's title: an email by what it is, anything else by the name of the run. */
export const preapprovalTitle = (review: Parameters<typeof preapprovalAsksOneEmail>[0] & Pick<PreapprovalReview, 'recipe'>): string =>
  preapprovalAsksOneEmail(review) ? 'Approve: Send an email' : `Approve in advance: ${review.recipe.display_name}`;

const SUBJECT_IN_BRIEF = 120;
/** The same question in the owner's list of waiting decisions: an email by who gets it, and its subject. 2026-12-25 — three
 *  waiting emails were three times "Approve: Send an email". ⛔ For the owner's own browser only: a question that leaves Recued
 *  names neither (D-336). What a value hides (`readUnseenLetters`) is said on the page the row opens, not here. */
export const preapprovalInList = (review: Parameters<typeof preapprovalTitle>[0]): { title: string; about?: string } => {
  const title = preapprovalTitle(review), email = theOneEmail(review);
  if (email === undefined) return { title };
  const plain = (value: unknown): string => typeof value === 'string' ? (readUnseenLetters(value)?.plain ?? value).replace(/\s+/gu, ' ').trim() : '';
  const [first, ...others] = ['to', 'cc', 'bcc'].flatMap(key => [email.arguments[key]].flat()).map(plain).filter(Boolean);
  const subject = [...plain(email.arguments.subject)];
  return {
    title: first === undefined ? title : `${title} to ${first}${others.length === 0 ? '' : ` and ${String(others.length)} more`}`,
    about: subject.length === 0 ? 'No subject.'
      : `Subject: “${subject.length > SUBJECT_IN_BRIEF ? `${subject.slice(0, SUBJECT_IN_BRIEF - 1).join('')}…` : subject.join('')}”.`,
  };
};

/** Whether the run asked about comes whatever the answer is: an automation's own next one (§7.3). A no in advance leaves the
 *  automation as it was. ⛔ Never "nothing runs before your yes" about such a run. */
export const preapprovalRunComesAnyway = (kind: PreapprovalActivation['kind']): boolean =>
  kind === 'next_schedule' || kind === 'next_auto_run' || kind === 'next_trigger';

/** How far a yes to such a run reaches, and what a no leaves. 2026-12-25 — nothing said the second, beside a button "Cancel
 *  action" that did what "Decline" does. */
export const PREAPPROVAL_NEXT_RUN_ONLY = 'This says yes to the next run only. Later runs still ask you as usual. '
  + 'If you decline, the next run still comes, and asks you then if it has to.';

/** `<publisher>/<catalog>.<entity>.<action>`: the id of an app's operation. */
const APP_OPERATION = /^[^/\s]+\/([^/.\s]+)\.([^/\s]+)$/u;

/** 2026-12-25 — an action outside the yes, by a name a person knows. ⚠ The reason beside it (`PreapprovalUncoveredCall`)
 *  tells an AI what to change in what it prepares ("Supply the list in the proposal config"): it is folded for a person. */
export const preapprovalUncoveredName = (opId: string | null): string => {
  const unknown = 'An action Recued cannot name in advance';
  if (opId === null) return unknown;
  const kernel = kernelOpNamed(opId);
  if (kernel !== undefined) return grantSwitchText(kernel.op)?.title ?? unknown;
  const app = APP_OPERATION.exec(opId);
  if (app === null) return unknown;
  const said = describeCatalogOperation({ operation_key: app[2]!, operation_id: opId, catalog_slug: app[1]! });
  return said === opId ? unknown : said;
};
