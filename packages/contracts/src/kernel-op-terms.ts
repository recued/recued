/** D-410 slice 1b — the terms of Recued's own kernel ops (§12, 1b; §15.2).
 *
 *  A kernel op's terms are DERIVED, never written beside it: from its tier (`risk`, which the registry takes from the
 *  backing ingredient or its verb), whom it reaches (`reach`), Recued's sends (`OUTBOUND_SEND_INGREDIENT_SLUGS`) and
 *  the reviews the gate gives each time. So the terms and those four cannot disagree; `kernel-op-terms.test.ts` pins
 *  each rule and the whole table, and a server test checks every argument named here against the op's inputs.
 *
 *  - a read looks (Look, draft);
 *  - a send sends (Send), each leaving out what only its call knows: Purpose, and, for a booking notice, whom it
 *    reaches, which the server resolves and never shows (`notify-booking-visitor`);
 *  - a review keeps its term: a customer payment changes what is owed, a quote's release accepts it, a completion
 *    review or an accepted workflow changes a record, a proposed commitment creates one inside Recued;
 *  - a `destructive` op, or one whose verb is `delete`, deletes;
 *  - an op only the owner sees creates inside Recued when it creates, and otherwise changes a record;
 *  - a task or a calendar event creates inside Recued when its arguments show it reaches only the owner (§3.1);
 *  - every other write declares none, so rule 6 ranks it 4: nothing says whom it reaches (§3.4).
 *
 *  ⛔ NO KERNEL OP ASKS EVERY TIME BY ITS TERM ALONE. The one whose term does (a quote's release, Accept or sign) is
 *  already reviewed each time, and the test holds that for every op, so deriving these changes nothing outside an AI
 *  automation. A record piece is named only where the op's input names the record; elsewhere it is left out, which
 *  asks every time inside an automation rather than guessing (§3.4, 1). */

import { getKernelOp, kernelOpForBackingSlug, type KernelOpEntry } from './kernel-op-registry.js';
import { isOutboundSendSlug, opReviewOf } from './op-risk-admission.js';
import type { GridReach } from './ai-automation-grid.js';
import type { OpRoleSource, OpTermDeclaration } from './op-terms.js';

/** The creates whose arguments say whom they reach (§3.1). A `Map`, so that an op named like a property of a plain
 *  object (`toString`) finds nothing: a lookup that misses ranks the op by its risk alone. Updates stay out: an update
 *  to an event that already has guests tells them, and its arguments cannot show that. */
const CREATES_READ_BY_ARGUMENTS = new Map<string, 'task' | 'calendar'>([
  ['task-create', 'task'],
  ['core.work-entity.task.create', 'task'],
  ['calendar-create', 'calendar'],
  ['core.data.calendar.create', 'calendar'],
]);

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const present = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

/** Whom a create reaches, read from its arguments, or undefined for an op whose arguments do not say. A task reaches
 *  others when it has an assignee (`assigned_contact_id`) or is written to another Source (`source_id`); a calendar
 *  event when it has a guest who is not the owner (`event.attendees`, `is_self`). Arguments not known yet (a run
 *  predicted before it starts) say nothing, so the op ranks by its risk alone, the side that asks. */
export const argumentReachOf = (
  op: string, args: Readonly<Record<string, unknown>> | undefined,
): { readonly reach: GridReach; readonly creates: boolean; readonly because: string } | undefined => {
  const kind = CREATES_READ_BY_ARGUMENTS.get(op);
  if (kind === undefined || args === undefined) return undefined;
  const given = args;
  if (kind === 'task') {
    if (present(given.assigned_contact_id)) return { reach: 'others', creates: true, because: 'a task with an assignee' };
    if (present(given.source_id)) return { reach: 'others', creates: true, because: 'a task written to another Source' };
    return { reach: 'owner', creates: true, because: 'a task only you see' };
  }
  const attendees = record(given.event) ? given.event.attendees : undefined;
  const guests = Array.isArray(attendees) && attendees.some((guest) => !(record(guest) && guest.is_self === true));
  return guests
    ? { reach: 'others', creates: true, because: 'a calendar event with guests' }
    : { reach: 'owner', creates: true, because: 'a calendar hold only you see' };
};

const args = (...names: string[]): readonly OpRoleSource[] => names.map((arg) => ({ arg }));

/** The argument(s) naming the record an op changes or removes, where its input names one. */
const KERNEL_RECORD_ARGS: ReadonlyMap<string, readonly OpRoleSource[]> = new Map([
  ['core.mail.mark', args('record_id')],
  ['core.mail.flag', args('record_id')],
  ['core.mail.move', args('record_id')],
  ['core.mail.delete', args('record_id')],
  ['core.contact.upsert', args('email')],
  ['core.mail.draft.update', args('draft_id')],
  ['core.mail.draft.delete', args('draft_id')],
  ['core.mail.draft.save-to-mailbox', args('draft_id')],
  ['core.work-entity.note.delete', args('id')],
  ['core.work-entity.task.delete', args('id')],
  ['core.work-entity.booking.delete', args('id')],
  ['core.work-entity.asset.delete', args('id')],
  ['core.memory.annotation.delete', args('target_collection', 'target_id', 'key')],
  ['core.memory.link.delete', args('from_collection', 'from_id', 'to_collection', 'to_id', 'role')],
  ['core.data.enrichment.upsert', args('topic', 'scope', 'id')],
  ['core.data.calendar.delete', args('source_id')],
  ['core.storage.shared.write', args('key')],
  ['core.storage.shared.compare-and-set', args('key')],
  ['core.storage.shared.patch', args('key')],
  ['core.storage.shared.delete', args('key')],
  ['core.storage.shared.delete-prefix', args('prefix')],
  ['core.storage.file.write', args('slug', 'path')],
  ['core.storage.file.delete', args('slug', 'path')],
  ['core.storage.file.move', args('from_slug', 'from_path')],
  ['core.storage.file.put-ref', args('slug', 'path')],
  ['core.storage.file.set-scan-status', args('record_id')],
  ['core.kitchen.draft.update', args('draft_id')],
  ['core.work-entity.customer-invoice.credit', args('credit_id')],
  ['core.work-entity.customer-refund.apply', args('action_id')],
  ['core.work-entity.customer-refund.correct', args('correction_id')],
  ['core.work-entity.customer-invoice.credit.correct', args('correction_id')],
  ['core.work-entity.customer-account-payment.correct', args('correction_id')],
  ['core.work-entity.customer-account-payment.apply', args('account_payment_id')],
  ['core.work-entity.customer-payment.correct', args('correction_id')],
  ['core.work-entity.quote-signoff.release', args('signoff_id')],
  ['core.work-entity.quote-completion.review', args('completion_id')],
  ['core.work-entity.approval-workflow.continue', args('intent_id')],
]);

/** Recued's sends, each with the pieces its own input fills. */
const KERNEL_SENDS: ReadonlyMap<string, OpTermDeclaration> = new Map<string, OpTermDeclaration>([
  ['core.mail.send', {
    term: 'send',
    counterparty: { kind: 'person', from: args('to', 'cc', 'bcc') },
    discloses: { from: args('subject', 'body', 'attachments') },
    measure: { kind: 'count' },
    promises: { from: args('subject', 'body') },
  }],
  ['core.mail.notify-booking-visitor', {
    term: 'send',
    discloses: { from: args('subject', 'body') },
    measure: { kind: 'count' },
    promises: { from: args('subject', 'body') },
    purpose: { is: 'notice' },
  }],
  ['core.mail.document-reminder.send', {
    term: 'send',
    counterparty: { kind: 'person', from: args('to') },
    discloses: { from: args('subject', 'body', 'documents') },
    measure: { kind: 'count' },
    promises: { from: args('subject', 'body') },
  }],
  ['core.peer.ask', {
    term: 'send',
    counterparty: { kind: 'account', from: args('connection') },
    discloses: { from: args('label', 'question', 'options', 'body') },
    measure: { kind: 'count' },
    promises: { from: args('question', 'body') },
  }],
]);

/** The verbs, beside `create`, by which an op only the owner sees makes something new rather than changing it. */
const OWNER_CREATE_VERBS: ReadonlySet<string> = new Set(['create', 'import', 'from_job']);

const withRecord = (opId: string, term: 'change_record' | 'delete' | 'change_owed' | 'accept_or_sign'): OpTermDeclaration => {
  const from = KERNEL_RECORD_ARGS.get(opId);
  return from !== undefined ? { term, record: { from } } : { term };
};

/** The kernel op an op id or a backing slug names. */
export const kernelOpNamed = (opOrSlug: string): KernelOpEntry | undefined => {
  const direct = getKernelOp(opOrSlug);
  if (direct !== undefined) return direct;
  const op = kernelOpForBackingSlug(opOrSlug);
  return op === undefined ? undefined : getKernelOp(op);
};

/** A kernel op's terms, for this call's arguments when they are known; undefined for anything that is not a kernel op,
 *  and an empty list for a kernel op that declares none (rule 6 ranks it). */
export const kernelOpTerms = (
  opOrSlug: string, callArgs?: Readonly<Record<string, unknown>>,
): readonly OpTermDeclaration[] | undefined => {
  const entry = kernelOpNamed(opOrSlug);
  if (entry === undefined) return undefined;
  if (entry.risk === 'read') return [{ term: 'look_draft' }];
  const slug = entry.backing_slug;
  const send = KERNEL_SENDS.get(entry.op);
  if (send !== undefined || (slug !== undefined && isOutboundSendSlug(slug))) return [send ?? { term: 'send' }];
  const review = slug === undefined ? undefined : opReviewOf(slug);
  if (review === 'review_customer_payment') return [withRecord(entry.op, 'change_owed')];
  if (review === 'review_quote_signoff') {
    return [withRecord(entry.op, entry.op === 'core.work-entity.quote-signoff.release' ? 'accept_or_sign' : 'change_record')];
  }
  if (review === 'review_approval_workflow') return [withRecord(entry.op, 'change_record')];
  if (review === 'review_commitment') return [{ term: 'create_inside' }];
  const verb = entry.op.slice(entry.op.lastIndexOf('.') + 1);
  if (entry.risk === 'destructive' || verb === 'delete') return [withRecord(entry.op, 'delete')];
  if (entry.reach === 'owner') {
    return OWNER_CREATE_VERBS.has(verb) ? [{ term: 'create_inside' }] : [withRecord(entry.op, 'change_record')];
  }
  const reach = argumentReachOf(entry.op, callArgs);
  return reach?.reach === 'owner' ? [{ term: 'create_inside' }] : [];
};

/** D-410 slice 4a — a chat tool's terms, by the kernel op it runs: `work.create` of a task runs
 *  `core.work-entity.task.create`, which creates inside Recued when only the owner sees it (§3.1; §9). Its other kinds
 *  run their own create, whose terms say what they say (a note's, a project's or an asset's declare none, so rule 6
 *  ranks them 4). Undefined for any other tool, and for an occasion, which no `core.work-entity` op makes: rule 6 ranks
 *  those by their risk (§3.4). Before this the gate looked the tool's own name up as a kernel op, found none, and ranked
 *  every `work.create` 4 inside an automation, a task only the owner sees included. */
export const tier1ToolTerms = (
  tool_name: string, callArgs?: Readonly<Record<string, unknown>>,
): readonly OpTermDeclaration[] | undefined => {
  if (tool_name !== 'work.create' || callArgs === undefined || typeof callArgs.kind !== 'string') return undefined;
  const op = `core.work-entity.${callArgs.kind}.create`;
  return getKernelOp(op) !== undefined ? kernelOpTerms(op, callArgs) : undefined;
};

/** Every role source a kernel op's terms name, for the test that checks each against the op's inputs. */
export const kernelOpTermArgs = (opId: string): readonly string[] => {
  const names: string[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== 'object') return;
    const fields = value as Record<string, unknown>;
    if (typeof fields.arg === 'string') names.push(fields.arg);
    for (const [key, field] of Object.entries(fields)) if (key !== 'arg') collect(field);
  };
  collect(kernelOpTerms(opId, {}));
  return names;
};
