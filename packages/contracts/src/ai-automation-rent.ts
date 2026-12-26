/** D-410 slice 12e, its fourth part — rent at work (§7.5, §12 slice 12e; ruling 34's "Yes, asking me first" and "One day
 *  you set").
 *
 *  Each tenancy live in Rental Book whose tenant has an email has a rent case (`RentCaseLife`). Each month, 7 days after
 *  the day its rent falls due and again 14 days after, never on the day itself, while the tenant's statement shows rent
 *  owing, Recued asks the owner to send a reminder in fixed words from the statement (`aiAutomationRentReminderCall`):
 *  what it shows owing, in the owner's currency, and the day the month's rent fell due. Every reminder asks the owner
 *  (`AI_AUTOMATION_RENT_ALWAYS_ASKS`) and is never learned: Rental Book knows of a payment only once the owner records it,
 *  so a reminder sent on its own could chase a tenant who has paid. A No sends nothing and hands nothing over: the next
 *  reminder is asked in its time. The day of the month is the automation's setting (`AiAutomationTenantRentSetting`),
 *  since Rental Book keeps none. The currency can be, and left blank there it is the one Rental Book keeps for the whole
 *  pack (2026-12-24, `aiAutomationRentCurrencyOf`).
 *
 *  Its key is its own (`aiAutomationRentCaseKey`) until its first reminder's own email lands back in the mailbox; then it
 *  is that email's thread's, so the tenant's reply lands in the case, read for what they say of paying
 *  (`RENT_VARIABLES`).
 *
 *  Spec: D-410 §12 (slice 12e). */
import {
  aiAutomationAddressOf, aiAutomationRentReminderSettles, aiAutomationReplyTerms, type AiAutomationPreparedCall,
} from './ai-automation.js';
import { aiAutomationAskText, aiAutomationAskRows, type AiAutomationAskRow, type GridDecision } from './ai-automation-grid.js';
import { aiAutomationInvoiceAmountWords, aiAutomationInvoiceClientOf, aiAutomationInvoiceDayWords } from './ai-automation-invoice.js';
import { RENT_TIMING } from './ai-automation-playbook.js';
import { isTenantContractId, type AiAutomationTenantRentSetting } from './ai-automation-tenant-request.js';

/** A rent case's key until its first reminder's email lands, and the case takes that email's thread's: the case's own
 *  id, never a thread's (a thread's key is a hash), an invoice's nor an order's. */
const RENT_CASE_PREFIX = 'rent:';
export const aiAutomationRentCaseKey = (case_id: string): string => `${RENT_CASE_PREFIX}${case_id}`;
/** Whether a case's key is still its own: no reminder of its has landed in the mailbox yet. */
export const isAiAutomationRentCaseKey = (thread_key: string): boolean => thread_key.startsWith(RENT_CASE_PREFIX);

/** A tenancy as Rental Book holds it now, read fresh each time its case acts: what a reminder says, and whom it goes to.
 *  ⛔ The tenant's email is the reminder's address alone: no turn is told it. */
export interface AiAutomationRentTenancy {
  readonly contract_id: string;
  /** Its tenant's name, and its unit's with its building's ("Flat 2, Harbour House"), as the owner named them. */
  readonly tenant_name?: string;
  readonly unit?: string;
  /** What the tenant's statement shows: the rent charged on it less the payments recorded, all time, a decimal in
   *  figures. Above 0, owing. Absent: it could not be read. */
  readonly balance?: string;
  /** The tenant's email, as Rental Book holds it. Absent: none. */
  readonly tenant_email?: string;
  /** The currency Rental Book keeps for the whole pack, by its code (`GBP`), as the owner said it there once. Absent: not
   *  said. */
  readonly currency?: string;
}

/** The currency a tenancy's amounts are said in (2026-12-24): the automation's own when its setting names one, else the
 *  one Rental Book keeps. Undefined: said nowhere, and an amount goes without one (`950.50`). */
export const aiAutomationRentCurrencyOf = (
  rent: Pick<AiAutomationTenantRentSetting, 'currency'> | undefined, tenancy: Pick<AiAutomationRentTenancy, 'currency'> | undefined,
): string | undefined => rent?.currency ?? tenancy?.currency;

/** Whether a statement shows rent owing: a balance above zero. */
export const aiAutomationRentOwes = (balance: string | undefined): boolean => {
  const amount = Number(balance);
  return balance !== undefined && balance.trim() !== '' && Number.isFinite(amount) && amount > 0;
};

/** The tenant's email, bare, when it is one an email can go to; undefined otherwise. */
export const aiAutomationRentTenantOf = (tenancy: Pick<AiAutomationRentTenancy, 'tenant_email'>): string | undefined =>
  aiAutomationInvoiceClientOf({ ...(tenancy.tenant_email !== undefined ? { client_email: tenancy.tenant_email } : {}) });

/** A reminder's subject, the same for every reminder of a tenancy, month after month: the later ones go as replies in
 *  its thread, so a tenant's answer to any of them lands in its case. */
export const aiAutomationRentReminderSubject = (unit?: string): string =>
  unit !== undefined && unit.trim() !== '' ? `Rent reminder: ${unit.trim()}` : 'Rent reminder';

/** ⚠ What every tenant reads (ruling 34's "in fixed words from the statement", *recommended* words): one reminder's text,
 *  by its place among its month's reminders (1, 7 days after the rent fell due; 2, 14 days after), with neither "us" nor
 *  "me" in it, as an invoice's reminder has. Nothing in it reads the clock: an ask the owner answers the next day sends the text they read. Its
 *  AI line is added as it goes, as a reply's is. Undefined when the statement shows no amount, or the day is none. */
export const aiAutomationRentReminderEmail = (input: {
  readonly tenancy: Pick<AiAutomationRentTenancy, 'tenant_name' | 'unit' | 'balance'>;
  readonly currency: string | undefined;
  /** The day the month's rent fell due (`YYYY-MM-DD`). */
  readonly due_on: string;
  readonly reminder: number;
}): { readonly subject: string; readonly body: string } | undefined => {
  const { tenancy } = input;
  const amount = tenancy.balance === undefined ? undefined : aiAutomationInvoiceAmountWords(tenancy.balance, input.currency);
  const due = aiAutomationInvoiceDayWords(input.due_on);
  if (amount === undefined || due === undefined) return undefined;
  return rentReminderWords({
    name: tenancy.tenant_name?.trim() ?? '', unit: tenancy.unit?.trim() ?? '', amount, due,
  }, input.reminder);
};

/** A reminder's words from what its statement gives them, each as a tenant reads it. */
const rentReminderWords = (
  parts: { readonly name: string; readonly unit: string; readonly amount: string; readonly due: string },
  reminder: number,
): { readonly subject: string; readonly body: string } => {
  const rent = parts.unit !== '' ? `the rent for ${parts.unit}` : 'your rent';
  const said = reminder <= 1
    ? `This is a reminder that ${rent} was due on ${parts.due}, and your statement shows ${parts.amount} owing.`
    : `This is a reminder that ${rent} was due on ${parts.due}, and your statement still shows ${parts.amount} owing. Could you`
      + ' reply with the day it will be paid?';
  return {
    subject: aiAutomationRentReminderSubject(parts.unit),
    body: [
      `Hello${parts.name !== '' ? ` ${parts.name}` : ''},`,
      said,
      'If you have already paid it, thank you, and please reply to say so.',
    ].join('\n\n'),
  };
};

/** The owner's words for a rent reminder and why one is not prepared. */
export const AI_AUTOMATION_RENT_REMINDER_WORDS = {
  remind: 'Send a rent reminder',
  no_tenant: 'Rental Book holds no email its tenant can be reminded at.',
  nothing_owed: 'Their statement shows nothing owing.',
  no_text: 'Their statement has no amount, or the day its rent fell due is none, that a reminder can say.',
  /** The tenant's email changed in Rental Book since the case's first reminder went: the ask says so. */
  tenant_changed: 'the tenant\'s email in Rental Book changed since its first reminder went',
} as const;

/** What one reminder is (`aiAutomationRentReminderCall`): the tenancy as Rental Book holds it now, the currency its amount
 *  is said in (`aiAutomationRentCurrencyOf`), the month and which of its reminders, the mailbox it goes from and the AI
 *  line it goes with. `sent_to`: the address its case's earlier reminders went to, when one went. */
export interface AiAutomationRentReminderInput {
  readonly tenancy: AiAutomationRentTenancy;
  readonly currency: string | undefined;
  readonly due_on: string;
  readonly reminder: number;
  readonly from: string;
  readonly ai_line?: string;
  readonly sent_to?: string;
}

/** One rent reminder (ruling 34), prepared before it is decided: Recued's text, to the tenant's email in Rental Book,
 *  from the owner's mailbox. Its terms are a rent reminder's (a notice about the tenant's own rent, which the stop list
 *  does not hold back), its key its month and its place among that month's reminders, so each goes once. Refused before
 *  anything is asked when there is no one to send it to, nothing owing, or nothing to say. */
export const aiAutomationRentReminderCall = (input: AiAutomationRentReminderInput): AiAutomationPreparedCall => {
  const { tenancy } = input;
  const words = AI_AUTOMATION_RENT_REMINDER_WORDS;
  const to = aiAutomationRentTenantOf(tenancy);
  if (to === undefined) return { ok: false, reason: 'invalid_args', detail: words.no_tenant };
  if (!aiAutomationRentOwes(tenancy.balance)) return { ok: false, reason: 'invalid_args', detail: words.nothing_owed };
  const email = aiAutomationRentReminderEmail({
    tenancy, currency: input.currency, due_on: input.due_on, reminder: input.reminder,
  });
  if (email === undefined || !isTenantContractId(tenancy.contract_id) || !Number.isSafeInteger(input.reminder)
    || input.reminder < 1 || input.reminder > RENT_TIMING.reminders) {
    return { ok: false, reason: 'invalid_args', detail: words.no_text };
  }
  const changed = input.sent_to !== undefined && aiAutomationAddressOf(input.sent_to) !== to;
  const home = [tenancy.unit?.trim() ?? '', tenancy.tenant_name?.trim() ?? ''].filter((part) => part !== '').join(', ');
  return {
    ok: true,
    args: {
      contract_id: tenancy.contract_id, due_on: input.due_on, reminder: input.reminder, to, from: input.from,
      subject: email.subject, body: email.body,
    },
    terms: aiAutomationReplyTerms('rent_reminder'),
    settles: aiAutomationRentReminderSettles(tenancy.contract_id, input.due_on, input.reminder),
    ...(changed ? { send_rule: words.tenant_changed } : {}),
    rows: [
      { label: 'Reminder', value: email.body },
      // What Recued adds below it as it goes (§5): the owner reads the reminder as it will arrive.
      ...(input.ai_line !== undefined ? [{ label: 'Ends with', value: input.ai_line }] : []),
      { label: 'To', value: to },
      ...(changed ? [{ label: 'Earlier reminders went to', value: aiAutomationAddressOf(input.sent_to!) }] : []),
      { label: 'Subject', value: email.subject },
      ...(home !== '' ? [{ label: 'Tenancy', value: home }] : []),
      {
        label: 'Which',
        value: `Reminder ${String(input.reminder)} of ${String(RENT_TIMING.reminders)} for the rent due on`
          + ` ${aiAutomationInvoiceDayWords(input.due_on)!}`,
      },
    ],
  };
};

// ────────────────────────────────────────────────────────────────
// The owner's ask (ruling 34's "Yes, asking me first")
// ────────────────────────────────────────────────────────────────

/** Why a rent reminder asks every time, as its grid's ask says it after "your setting: " (ruling 34): it is never
 *  learned, and no cell lets it go on its own. */
export const AI_AUTOMATION_RENT_ALWAYS_ASKS = 'you approve each rent reminder';

/** The kind of a rent reminder's ask, whose handler is wired at every boot, so one raised before a restart is answered
 *  after. */
export const AI_AUTOMATION_RENT_ASK_KIND = 'ai_automation.rent_reminder';

/** Its answers: send it, or not this one. */
export const AI_AUTOMATION_RENT_ASK_OPTIONS = [
  { id: 'yes', label: 'Send it' },
  { id: 'no', label: 'Not this one' },
] as const;

/** ⚠ What a No does, as the ask's last row says it (*recommended* words). Unlike a No to an invoice's reminder (ruling
 *  12), it hands nothing over: the owner said no to one reminder, perhaps because the tenant told them they have paid,
 *  and the case goes on. */
export const AI_AUTOMATION_RENT_DENY_WORDS = 'this reminder does not go, and the next is asked in its time';

/** Why a rent reminder asks, as its rows: the grid's, then what a No does. The grid's own "If you deny" row is a case's
 *  (the case becomes the owner's), which this ask's No is not. */
export const aiAutomationRentAskRows = (decision: GridDecision): AiAutomationAskRow[] => [
  ...aiAutomationAskRows(decision, { inCase: false }),
  { label: 'If you deny', value: AI_AUTOMATION_RENT_DENY_WORDS },
];

/** What a rent reminder's ask carries back to its handler: the case, the action in its log, the month and which of its
 *  reminders. */
export interface AiAutomationRentAskPayload {
  readonly case_id: string;
  readonly action_id: string;
  readonly due_on: string;
  readonly reminder: number;
}

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

export const parseAiAutomationRentAskPayload = (value: unknown): AiAutomationRentAskPayload | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!nonEmpty(raw.case_id) || !nonEmpty(raw.action_id)) return null;
  if (typeof raw.due_on !== 'string' || aiAutomationInvoiceDayWords(raw.due_on) === undefined) return null;
  if (typeof raw.reminder !== 'number' || !Number.isSafeInteger(raw.reminder) || raw.reminder < 1
    || raw.reminder > RENT_TIMING.reminders) {
    return null;
  }
  return { case_id: raw.case_id, action_id: raw.action_id, due_on: raw.due_on, reminder: raw.reminder };
};

/** A rent reminder's ask as the owner reads it: whose rent, the call's rows, and why it asks. */
export const aiAutomationRentAskMessage = (
  tenancy: Pick<AiAutomationRentTenancy, 'tenant_name' | 'unit'>, rows: readonly AiAutomationAskRow[],
  why: readonly AiAutomationAskRow[],
): { readonly title: string; readonly text: string } => {
  const name = tenancy.tenant_name?.trim() ?? '';
  const unit = tenancy.unit?.trim() ?? '';
  return {
    title: `Send a rent reminder${name !== '' ? ` to ${name}` : unit !== '' ? ` for ${unit}` : ''}?`,
    text: aiAutomationAskText(rows, why),
  };
};

/** The owner's notice about a rent case that surfaced (§7.1): whose rent, what their statement shows, and why it needs
 *  them; handed over, that the case is theirs now. Its place is the automation's own page, its log. A tenancy that could
 *  not be read is named by its case alone. */
export const aiAutomationRentNotice = (
  tenancy: Pick<AiAutomationRentTenancy, 'tenant_name' | 'unit' | 'balance'> | undefined, currency: string | undefined,
  because: string, handed_over: boolean,
): { readonly title: string; readonly text: string } => {
  const owing = tenancy?.balance !== undefined && aiAutomationRentOwes(tenancy.balance)
    ? aiAutomationInvoiceAmountWords(tenancy.balance, currency) : undefined;
  const about = [tenancy?.tenant_name?.trim() ?? '', owing !== undefined ? `${owing} owing` : ''].filter((part) => part !== '');
  const unit = tenancy?.unit?.trim() ?? '';
  const named = `${unit !== '' ? `The rent for ${unit}` : 'A tenant\'s rent'}${about.length > 0 ? ` (${about.join(', ')})` : ''}`;
  return {
    title: 'AI automation: rent needs you',
    text: `${named} needs you: ${because}.`
      + (handed_over ? ' The case is yours now: the automation sends no more rent reminders until you hand it back.' : ''),
  };
};
