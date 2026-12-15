/** D-410 slice 12b, the server's part — a getting-paid case at work (§7.5; the owner's ruling, 2026-12-12: "go with A",
 *  each reminder fixed text built from its invoice): Recued writes every reminder from the invoice's number, what is
 *  owed on it and its due date, never the AI, and decides it once at its case, as a paid document's send is decided
 *  (part 5d): it goes on its own, or asks the owner, as the automation's cells and Auto say. It goes from the mailbox the
 *  owner named (`reminds_invoices.from`), to the client's email on the invoice. The AI reads and answers what the
 *  client writes back.
 *
 *  A case is opened on each open Invoice Book invoice that has a due date and its client's email. Until its first
 *  reminder's own email lands back in the mailbox, its key is its own (`aiAutomationInvoiceCaseKey`); then it is that
 *  email's thread's, so the client's reply lands in the case. */
import {
  AI_AUTOMATION_PAYMENT_REMIND, aiAutomationAddressOf, aiAutomationPaymentReminderSettles, aiAutomationReplyTerms,
  type AiAutomationPreparedCall, type AiAutomationVoice,
} from './ai-automation.js';
import type { AiAutomationAskRow } from './ai-automation-grid.js';
import type { AiAutomationLearnAtom } from './ai-automation-learning.js';
import { GETTING_PAID_TIMING, aiAutomationInvoiceOf } from './ai-automation-playbook.js';

/** A getting-paid case's key until its first reminder's email lands, and the case takes that email's thread's: the
 *  case's own id, never a thread's (a thread's key is a hash) nor an order's. */
const INVOICE_CASE_PREFIX = 'invoice:';
export const aiAutomationInvoiceCaseKey = (case_id: string): string => `${INVOICE_CASE_PREFIX}${case_id}`;
/** Whether a case's key is still its own: no reminder of its has landed in the mailbox yet. */
export const isAiAutomationInvoiceCaseKey = (thread_key: string): boolean => thread_key.startsWith(INVOICE_CASE_PREFIX);

/** An invoice as its book holds it now, the case's facts read fresh each time it acts. */
export interface AiAutomationInvoiceFacts {
  readonly invoice_key: string;
  /** Its number, as the owner gave it (`INV-12`). */
  readonly ref: string;
  /** Whom it bills, as the invoice names them. */
  readonly client_name: string;
  /** The client's email on the invoice, which its reminders go to. Absent: none. */
  readonly client_email?: string;
  /** Its currency's code (`GBP`). */
  readonly currency: string;
  /** What is still owed on it, a decimal as its book keeps it (`400.0000`). */
  readonly outstanding: string;
  /** Its due date, a calendar day (`2026-12-15`). Absent: none. */
  readonly due_on?: string;
  /** Open, or closed as its book says: settled, credited, or carried to a later invoice. `other`: a status Recued does
   *  not know, which reminds nobody. */
  readonly status: 'open' | 'settled' | 'credited' | 'carried_forward' | 'other';
}

/** What is owed, as a reminder says it: in its currency's own form (`£400.00`; a code with no sign of its own, before the
 *  amount: `XYZ 400.00`); one that is no currency code at all, after it (`400.00 EURO`). Undefined for an amount that is
 *  no number. */
export const aiAutomationInvoiceAmountWords = (outstanding: string, currency: string): string | undefined => {
  const amount = Number(outstanding);
  if (outstanding.trim() === '' || !Number.isFinite(amount)) return undefined;
  const code = currency.trim().toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
};

/** A calendar day as a reminder says it (`15 December 2026`), the same wherever it is read; undefined for anything
 *  that is not a day on the calendar. */
export const aiAutomationInvoiceDayWords = (day: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return undefined;
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(year, month - 1, date));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== date) return undefined;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at);
};

/** Whether an invoice owes anything: an amount above zero. */
export const aiAutomationInvoiceOwes = (facts: Pick<AiAutomationInvoiceFacts, 'outstanding'>): boolean => {
  const amount = Number(facts.outstanding);
  return facts.outstanding.trim() !== '' && Number.isFinite(amount) && amount > 0;
};

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u;

/** The client's email on an invoice, bare, when it is one an email can go to; undefined otherwise. */
export const aiAutomationInvoiceClientOf = (facts: Pick<AiAutomationInvoiceFacts, 'client_email'>): string | undefined => {
  const address = aiAutomationAddressOf(facts.client_email ?? '');
  return ADDRESS.test(address) ? address : undefined;
};

/** A reminder's subject, the same for each of an invoice's reminders: the later ones go as replies in its thread. */
export const aiAutomationPaymentReminderSubject = (ref: string): string => `Payment reminder: invoice ${ref.trim()}`;

/** ⚠ What every client reads (§7.5, *recommended* words, shown to the owner in the setting): one reminder's text, by
 *  its place among the invoice's reminders (1, on its due date; 2 and 3, a week apart after it) and whom the automation
 *  speaks for (§1). Nothing in it reads the clock: an ask the owner answers the next day sends the text they read. Its
 *  AI line is added as it goes, as a reply's is. Undefined when the invoice has no amount or due date to say. */
export const aiAutomationPaymentReminderEmail = (input: {
  readonly facts: Pick<AiAutomationInvoiceFacts, 'ref' | 'client_name' | 'outstanding' | 'currency' | 'due_on'>;
  readonly reminder: number;
  readonly voice?: AiAutomationVoice;
}): { readonly subject: string; readonly body: string } | undefined => {
  const { facts } = input;
  const amount = aiAutomationInvoiceAmountWords(facts.outstanding, facts.currency);
  const due = facts.due_on === undefined ? undefined : aiAutomationInvoiceDayWords(facts.due_on);
  if (amount === undefined || due === undefined) return undefined;
  return paymentReminderWords({ name: facts.client_name.trim(), ref: facts.ref.trim(), amount, due }, input.reminder, input.voice);
};

/** A reminder's words from what its invoice gives them, each as a client reads it. */
const paymentReminderWords = (
  parts: { readonly name: string; readonly ref: string; readonly amount: string; readonly due: string },
  reminder: number, voice: AiAutomationVoice | undefined,
): { readonly subject: string; readonly body: string } => {
  const us = voice === 'owner' ? 'me' : 'us';
  const invoice = `invoice ${parts.ref} for ${parts.amount}`;
  const said = reminder <= 1
    ? `This is a reminder that ${invoice} is due on ${parts.due}.`
    : reminder === 2
      ? `This is a reminder that ${invoice} was due on ${parts.due} and is still unpaid. Could you let ${us} know when it will be paid?`
      : `This is a reminder that ${invoice} was due on ${parts.due} and is still unpaid. Please pay it as soon as you can, or`
        + ` reply to let ${us} know when it will be paid.`;
  return {
    subject: aiAutomationPaymentReminderSubject(parts.ref),
    body: [
      `Hello${parts.name !== '' ? ` ${parts.name}` : ''},`,
      said,
      `If you have already paid it, thank you, and please reply to let ${us} know.`,
    ].join('\n\n'),
  };
};

/** D-410 slice 12b, its fourth part — why an automation's reminders cannot go from a mailbox: it cannot send; or it
 *  receives nothing (a send-only account) or the automation does not read it, so a client's reply would go unread. */
export const AI_AUTOMATION_REMINDER_MAILBOX_HOLDS = ['cannot_send', 'not_read'] as const;
export type AiAutomationReminderMailboxHold = typeof AI_AUTOMATION_REMINDER_MAILBOX_HOLDS[number];

/** …whether reminders may go from a mailbox, as the reminders check before each goes and the setting offers it. */
export const aiAutomationReminderMailboxHold = (
  box: { readonly send_capable: boolean; readonly receives: boolean } | undefined, reads: boolean,
): AiAutomationReminderMailboxHold | undefined =>
  box === undefined || !box.send_capable ? 'cannot_send' : !box.receives || !reads ? 'not_read' : undefined;

/** `ai_automation.invoice_reminders.mailboxes` — the mailboxes an automation's reminders may go from, for its setting. */
export interface AiAutomationReminderMailboxesRequest {
  readonly automation_id: string;
}

/** One mailbox, as the setting offers it. */
export interface AiAutomationReminderMailbox {
  readonly slug: string;
  /** As the owner connected it; its slug when it has no address. */
  readonly address: string;
  /** Why reminders cannot go from it. Absent: they can. */
  readonly held?: AiAutomationReminderMailboxHold;
}

/** …each mailbox the automation reads, then the one its setting names when it is not among them (held). */
export interface AiAutomationReminderMailboxes {
  readonly mailboxes: readonly AiAutomationReminderMailbox[];
  /** The automation that reminds, when it is another: only the first switched on with a model reminds, so this one
   *  reminds nobody while that one does. */
  readonly reminded_by?: string;
}

/** D-410 slice 12b, its fourth part — what each invoice gives its reminders, as the setting names it. */
export const AI_AUTOMATION_PAYMENT_REMINDER_PARTS = {
  name: '[their name]', ref: '[number]', amount: '[what is owed]', due: '[due date]',
} as const;

/** …and a reminder as the setting shows it (§7.5's *recommended* words): what every client reads, by its place among
 *  the invoice's reminders and whom the automation speaks for, each part its invoice gives it named in brackets. */
export const aiAutomationPaymentReminderSample = (
  reminder: number, voice?: AiAutomationVoice,
): { readonly subject: string; readonly body: string } => paymentReminderWords(AI_AUTOMATION_PAYMENT_REMINDER_PARTS, reminder, voice);

/** The owner's words for an invoice reminder and why it asks or is not sent. */
export const AI_AUTOMATION_PAYMENT_REMINDER_WORDS = {
  remind: 'Send a payment reminder',
  no_client: 'The invoice names no email its client can be reminded at.',
  nothing_owed: 'Nothing is owed on the invoice.',
  no_text: 'The invoice has no amount or due date a reminder can say.',
  /** The client's email changed in the book since its first reminder went: a send to the new one asks every time. */
  client_changed: 'the client\'s email on the invoice changed since its first reminder went',
} as const;

/** What one reminder is (`aiAutomationPaymentReminderCall`): the invoice as its book holds it now, which reminder, the
 *  mailbox it goes from, the automation's voice and the AI line it goes with. `sent_to`: the address its earlier
 *  reminders went to, when one went. */
export interface AiAutomationPaymentReminderInput {
  readonly facts: AiAutomationInvoiceFacts;
  readonly reminder: number;
  readonly from: string;
  readonly voice?: AiAutomationVoice;
  readonly ai_line?: string;
  readonly sent_to?: string;
}

/** One invoice reminder (§7.5), prepared before it is decided: Recued's text, to the client's email on the invoice,
 *  from the owner's mailbox. Its terms are a payment reminder's (a notice about the client's own invoice, which the
 *  stop list does not hold back), its key its place among the invoice's reminders, so each goes once. Refused before
 *  anything is asked when there is no one to send it to, nothing owed, or nothing to say. */
export const aiAutomationPaymentReminderCall = (input: AiAutomationPaymentReminderInput): AiAutomationPreparedCall => {
  const { facts } = input;
  const to = aiAutomationInvoiceClientOf(facts);
  if (to === undefined) return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.no_client };
  if (!aiAutomationInvoiceOwes(facts)) {
    return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.nothing_owed };
  }
  const email = aiAutomationPaymentReminderEmail({
    facts, reminder: input.reminder, ...(input.voice !== undefined ? { voice: input.voice } : {}),
  });
  if (email === undefined || !Number.isSafeInteger(input.reminder) || input.reminder < 1
    || input.reminder > GETTING_PAID_TIMING.reminders) {
    return { ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.no_text };
  }
  const changed = input.sent_to !== undefined && aiAutomationAddressOf(input.sent_to) !== to;
  return {
    ok: true,
    args: { invoice_key: facts.invoice_key, reminder: input.reminder, to, from: input.from, subject: email.subject, body: email.body },
    terms: aiAutomationReplyTerms('payment_reminder'),
    settles: aiAutomationPaymentReminderSettles(facts.invoice_key, input.reminder),
    ...(changed ? { send_rule: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.client_changed } : {}),
    rows: [
      { label: 'Reminder', value: email.body },
      // What Recued adds below it as it goes (§5): the owner reads the reminder as it will arrive.
      ...(input.ai_line !== undefined ? [{ label: 'AI line', value: input.ai_line }] : []),
      { label: 'To', value: to },
      ...(changed ? [{ label: 'Earlier reminders went to', value: aiAutomationAddressOf(input.sent_to!) }] : []),
      { label: 'Subject', value: email.subject },
      { label: 'Invoice', value: `${facts.ref.trim()}${facts.client_name.trim() !== '' ? `, ${facts.client_name.trim()}` : ''}` },
      { label: 'Which', value: `Reminder ${String(input.reminder)} of ${String(GETTING_PAID_TIMING.reminders)}` },
    ],
  };
};

/** What an invoice reminder is learned as (§4; ruling 24): the reminder itself, at its ranks, never its client. Its text
 *  is Recued's, made from the owner's own invoice, and its client is the one the owner invoiced: three approved,
 *  whoever they went to, teach it. */
export const AI_AUTOMATION_PAYMENT_REMINDER_ATOM: AiAutomationLearnAtom = { op: AI_AUTOMATION_PAYMENT_REMIND };

/** The kind of an invoice reminder's ask, whose handler is wired at every boot, so one raised before a restart is
 *  answered after. */
export const AI_AUTOMATION_INVOICE_ASK_KIND = 'ai_automation.invoice_reminder';

/** Its answers: send it, or not this one. */
export const AI_AUTOMATION_INVOICE_ASK_OPTIONS = [
  { id: 'yes', label: 'Send it' },
  { id: 'no', label: 'Not this one' },
] as const;

/** What an invoice reminder's ask carries back to its handler: the case, the action in its log, and which reminder. */
export interface AiAutomationInvoiceAskPayload {
  readonly case_id: string;
  readonly action_id: string;
  readonly reminder: number;
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

export const parseAiAutomationInvoiceAskPayload = (value: unknown): AiAutomationInvoiceAskPayload | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!nonEmpty(raw.case_id) || !nonEmpty(raw.action_id)) return null;
  if (typeof raw.reminder !== 'number' || !Number.isSafeInteger(raw.reminder) || raw.reminder < 1
    || raw.reminder > GETTING_PAID_TIMING.reminders) {
    return null;
  }
  return { case_id: raw.case_id, action_id: raw.action_id, reminder: raw.reminder };
};

/** An invoice reminder's ask as the owner reads it: which invoice, the call's rows, and why it asks. */
export const aiAutomationInvoiceAskMessage = (
  facts: Pick<AiAutomationInvoiceFacts, 'ref' | 'client_name'>, rows: readonly AiAutomationAskRow[],
  why: readonly AiAutomationAskRow[],
): { readonly title: string; readonly text: string } => ({
  title: `Send a payment reminder for invoice ${facts.ref.trim()}?`,
  text: [...rows, ...why].map((row) => `${row.label}: ${row.value}`).join('\n'),
});

/** The owner's notice about a getting-paid case that surfaced (§7.1): which invoice, whose, what is owed, and why it
 *  needs them; handed over, that the case is theirs now. Its place is the automation's own page, its log. An invoice
 *  that could not be read is named by its case alone. */
export const aiAutomationInvoiceNotice = (
  facts: Pick<AiAutomationInvoiceFacts, 'ref' | 'client_name' | 'outstanding' | 'currency'> | undefined, because: string,
  handed_over: boolean,
): { readonly title: string; readonly text: string } => {
  const about = facts === undefined ? [] : [facts.client_name.trim(), aiAutomationInvoiceAmountWords(facts.outstanding, facts.currency) ?? '']
    .filter((part) => part !== '');
  const named = facts === undefined ? 'An invoice'
    : `Invoice ${facts.ref.trim()}${about.length > 0 ? ` (${about.join(', ')})` : ''}`;
  return {
    title: 'AI automation: an invoice needs you',
    text: `${named} needs you: ${because}.`
      + (handed_over ? ' The case is yours now: the automation sends it no more reminders until you hand it back.' : ''),
  };
};

/** Whether an invoice key is one a getting-paid case can hold (`aiAutomationInvoiceOf`). */
export const isAiAutomationInvoiceKey = (key: unknown): key is string => aiAutomationInvoiceOf(key) !== null;
