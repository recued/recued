import { exactAmountText } from './amount-text.js';
import { customerDayText } from './customer-words.js';
import type { QuoteSignoffReminder,QuoteSignoffReminderListInput,QuoteSignoffReminderDraftResult } from './quote-signoff-reminders.js';
import type { CustomerAccountStatement } from './customer-account-statements.js';

export const CUSTOMER_ACCOUNT_PAYMENT_REMINDER_REFERENCE_PREFIX = 'qapr_';
export const isCustomerAccountPaymentReminderReference = (value: unknown): value is `qapr_${string}` =>
  typeof value === 'string' && value.startsWith(CUSTOMER_ACCOUNT_PAYMENT_REMINDER_REFERENCE_PREFIX);
export interface CustomerAccountPaymentReminder extends Omit<QuoteSignoffReminder,'signoff_id' | 'has_saved_link'> {
  account_id: string;draft_stale: boolean;
}
export interface CustomerAccountPaymentReminderInput { account_id: string }
export interface CustomerAccountPaymentReminderSetInput extends CustomerAccountPaymentReminderInput {
  expected_revision: number;due_at: number | null;sender_mail_instance?: string;recipient_email?: string;
}
export interface CustomerAccountPaymentReminderDraftInput extends CustomerAccountPaymentReminderInput { expected_revision: number }
export type CustomerAccountPaymentReminderDraftResult = QuoteSignoffReminderDraftResult;
export type CustomerAccountPaymentReminderListInput = QuoteSignoffReminderListInput;
export interface CustomerAccountPaymentReminderTarget {
  account_id: string;customer: string;job_count: number;
  balances: Array<{ currency: string;outstanding: string }>;
}
export interface CustomerAccountPaymentReminderListResult {
  reminders: Array<{ account: CustomerAccountPaymentReminderTarget;reminder: CustomerAccountPaymentReminder }>;next_cursor?: string;
}
/** Keep every unpaid invoice and each currency separate, without private work or payment notes. `earlier`: the words of before
 *  2026-12-24, which a reminder prepared then is still held to. They named the account and each job by a code. */
export const customerAccountPaymentReminderLines = (copy: CustomerAccountStatement,
  amount: (amount: string,currency: string) => string = exactAmountText,day: (day: string) => string = customerDayText,earlier = false): string[] => [
  `${copy.business_name} · ${copy.customer}`,
  earlier ? `Customer account ${copy.account_id} · ${copy.jobs.length} linked jobs` : `Customer account · ${copy.jobs.length} linked job${copy.jobs.length === 1 ? '' : 's'}`,
  ...copy.balances.filter(balance => balance.outstanding !== '0.0000')
    .map(balance => `${earlier ? 'Recorded outstanding' : 'Still to pay'}: ${amount(balance.outstanding,balance.currency)}`),
  ...copy.jobs.flatMap(job => job.invoices.filter(invoice => invoice.outstanding !== '0.0000')
    .map(invoice => earlier ? `Invoice ${invoice.invoice_ref} · Job ${job.job_id}: ${amount(invoice.outstanding,job.currency)} recorded outstanding; due ${day(invoice.due_on)}.`
      : `Invoice ${invoice.invoice_ref} · ${job.quote_label}: ${amount(invoice.outstanding,job.currency)} still to pay, due ${day(invoice.due_on)}.`)),
  // 2026-12-25 — no "us" in a letter from somebody who may work alone; `earlier`: as a reminder prepared before says it.
  `These amounts reflect the business’s records. If you have already paid, please ${earlier ? 'let us know so we can check them' : 'reply to say so'}.`,
];
