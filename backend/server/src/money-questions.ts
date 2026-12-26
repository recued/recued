/** What the owner reads before a recorded payment, credit or refund is written or corrected (2026-12-25). Amounts and days as on
 *  the pages around it, each thing by what a person knows of it, and what stays as it is.
 *
 *  A yes is held to the words it was given to: a prepared change keeps its question, so a sentence here can change at any time.
 *  One prepared before it kept them is in the words of `earlier-money-questions.ts`. */
import {
  customerDayText, exactAmountText,
  type CustomerAccountPaymentCorrectionRecord, type CustomerAccountPaymentRecord, type CustomerCreditCorrectionRecord,
  type CustomerInvoiceCreditRecord, type CustomerPaymentCorrectionBalance, type CustomerPaymentCorrectionRecord,
  type CustomerRefundAction, type CustomerRefundCorrectionRecord,
} from '@recued/contracts';

const STATE = { open: 'open', settled: 'paid in full', credited: 'cleared with credits' } as const;
const NO_MONEY = 'Recued sends no money and asks no payment provider.';

const writing = (currency: string) => {
  const amount = (value: string) => exactAmountText(value, currency);
  return {
    amount,
    change: (before: string, after: string) => {
      const [was, is] = [amount(before), amount(after)];
      return was === is ? `${is}, as before` : `${was} → ${is}`;
    },
    paid: (of: { amount: string; method?: string; reference?: string }, how: string) =>
      `${amount(of.amount)}, ${how}, ${of.method || 'no method'}, ${of.reference ? `reference ${of.reference}` : 'no reference'}`,
  };
};
const received = (day: string) => `received on ${customerDayText(day)}`;
const issued = (day: string) => `issued on ${customerDayText(day)}`;
const paidBack = (day: string) => `paid back on ${customerDayText(day)}`;

const invoiceState = (before: Pick<CustomerPaymentCorrectionBalance, 'status' | 'settled_on'>, after: typeof before): string => {
  const words = ({ status, settled_on }: typeof before) => STATE[status] + (settled_on ? ` on ${customerDayText(settled_on)}` : '');
  return words(before) === words(after) ? `The invoice stays ${words(after)}.` : `The invoice goes from ${words(before)} to ${words(after)}.`;
};

/** One payment on one invoice, before and after. */
const paymentCorrection = (entry: CustomerPaymentCorrectionRecord): string[] => {
  const { amount, change, paid } = writing(entry.currency);
  const { before, after, before_balance: was, after_balance: is } = entry;
  return [
    `It says now: ${paid(before, received(before.received_on))}.`,
    after ? `It will say: ${paid(after, received(after.received_on))}.` : 'It will no longer count.',
    `Recorded paid: ${change(was.amount_paid, is.amount_paid)}.`,
    ...(was.amount_credited ? [`Credits: ${amount(was.amount_credited)}, as before.`] : []),
    `Outstanding: ${change(was.outstanding, is.outstanding)}.`,
    invoiceState(was, is) + (was.status === 'settled' || is.status === 'settled' ? ' Whether it was paid on time is worked out again.' : ''),
  ];
};

export const paymentCorrectionQuestion = (entry: CustomerPaymentCorrectionRecord): string => [
  `${entry.after ? 'Correct' : 'Void'} a payment on invoice ${entry.invoice_ref}.`,
  ...paymentCorrection(entry),
  `Reason: ${entry.reason}`,
  `What was recorded before stays in the history. This changes your own records. ${NO_MONEY}`,
].join('\n');

/** In the order of their numbers: a prepared change holds them in the order of ids no person knows. */
const byInvoice = <T extends { invoice_ref: string }>(parts: readonly T[]): T[] =>
  [...parts].sort((a, b) => a.invoice_ref.localeCompare(b.invoice_ref, 'en', { numeric: true }));

export const accountPaymentQuestion = (payment: CustomerAccountPaymentRecord): string => {
  const { amount, change, paid } = writing(payment.currency);
  return [
    `Record a payment from ${payment.customer}: ${paid(payment, received(payment.received_on))}.`,
    ...byInvoice(payment.allocations).map(part => `Invoice ${part.invoice_ref} gets ${amount(part.amount)}. `
      + `Recorded paid: ${change(part.before_paid, part.after_paid)}. Outstanding: ${change(part.before_outstanding, part.after_outstanding)}.`),
    `This records money you already received. ${NO_MONEY}`,
  ].join('\n');
};

export const accountPaymentCorrectionQuestion = (entry: CustomerAccountPaymentCorrectionRecord): string => [
  `${entry.action === 'void' ? 'Void' : 'Correct'} a payment from ${entry.customer}. In all: ${writing(entry.currency).change(entry.before_amount, entry.after_amount)}.`,
  ...byInvoice(entry.allocations).flatMap(part => ['', `Invoice ${part.invoice_ref}`, ...paymentCorrection(part)]),
  '', `Reason: ${entry.reason}`,
  `What was recorded before stays in the history. This changes your own records. ${NO_MONEY}`,
].join('\n');

const UNTOUCHED = 'The invoice’s total, its payments and the agreed work stay as they are.';

export const invoiceCreditQuestion = (credit: CustomerInvoiceCreditRecord): string => {
  const { amount, change } = writing(credit.currency); const { before_balance: was, after_balance: is } = credit;
  return [
    `Credit ${amount(credit.amount)} on invoice ${credit.invoice_ref}, ${issued(credit.issued_on)}.`,
    `Reason, shown on the customer’s copy: ${credit.reason}`,
    `Credits: ${change(was.amount_credited, is.amount_credited)}.`,
    `Outstanding: ${change(was.outstanding, is.outstanding)}.`,
    `Recorded paid: ${amount(was.amount_paid)}, as before.`,
    invoiceState(was, is),
    `${UNTOUCHED} This is no payment and no refund.`,
  ].join('\n');
};

export const creditCorrectionQuestion = (entry: CustomerCreditCorrectionRecord): string => {
  const { amount, change } = writing(entry.currency); const { before, replacement, before_balance: was, after_balance: is } = entry;
  return [
    `Reverse a credit on invoice ${entry.invoice_ref}: ${amount(before.amount)}, ${issued(before.issued_on)}.`,
    `Reversed on ${customerDayText(entry.reversed_on)}. Reason, shown on the customer’s copies: ${entry.reason}`,
    replacement ? `A new credit takes its place: ${amount(replacement.amount)}, ${issued(replacement.issued_on)}. Reason, shown on the customer’s copy: ${replacement.reason}`
      : 'No new credit takes its place.',
    `Credits: ${change(was.amount_credited, is.amount_credited)}.`,
    `Outstanding: ${change(was.outstanding, is.outstanding)}.`,
    `Recorded paid: ${amount(was.amount_paid)}, as before.`,
    invoiceState(was, is),
    `The credit stays in the history. ${UNTOUCHED} This is no payment and no refund.`,
  ].join('\n');
};

export const refundQuestion = (action: CustomerRefundAction): string => {
  const { amount, change, paid } = writing(action.currency); const { credit, refund, payment, before: was, after: is } = action;
  return [
    ...(refund ? [
      `Record a refund on invoice ${action.invoice_ref}: ${paid(refund, paidBack(refund.returned_on))}. You already paid it back yourself.`,
      `Reason: ${refund.reason}`,
      `It belongs to the credit of ${amount(credit.amount)}, ${issued(credit.issued_on)}: ${credit.reason}`,
    ] : [
      `Credit ${amount(credit.amount)} on invoice ${action.invoice_ref}, ${issued(credit.issued_on)}. It was paid already, so you then owe this money back.`,
      `Reason: ${credit.reason}`,
    ]),
    `The payment: ${paid(payment, received(payment.received_on))}.`,
    `Credits on paid money: ${change(was.amount_refund_credited, is.amount_refund_credited)}.`,
    `Refunds: ${change(was.amount_refunded, is.amount_refunded)}.`,
    `Refund you still owe: ${change(was.refund_due, is.refund_due)}.`,
    `Received, less refunds: ${change(was.net_received, is.net_received)}.`,
    `Invoice after all credits: ${change(was.net_invoice_total, is.net_invoice_total)}.`,
    stays(action, amount),
    `This changes your own records. ${NO_MONEY}`,
  ].join('\n');
};

export const refundCorrectionQuestion = (entry: CustomerRefundCorrectionRecord): string => {
  const { amount, change, paid } = writing(entry.currency); const { before, replacement, credit, before_balance: was, after_balance: is } = entry;
  return [
    `Reverse a recorded refund on invoice ${entry.invoice_ref}: ${paid(before, paidBack(before.returned_on))}. Its reason: ${before.reason}`,
    `Reversed on ${customerDayText(entry.reversed_on)}. Reason: ${entry.reason}`,
    replacement ? `A new entry takes its place: ${paid(replacement, paidBack(replacement.returned_on))}. Reason: ${replacement.reason}` : 'No new entry takes its place.',
    `Refunds: ${change(was.amount_refunded, is.amount_refunded)}.`,
    `Refund you still owe: ${change(was.refund_due, is.refund_due)}.`,
    `Received, less refunds: ${change(was.net_received, is.net_received)}.`,
    `The credit it belongs to stays ${amount(credit.amount)}. ${stays(entry, amount)}`,
    `What was recorded before stays in the history. This changes your own records. ${NO_MONEY}`,
  ].join('\n');
};

const stays = (of: Pick<CustomerRefundAction, 'invoice_total' | 'amount_paid' | 'amount_credited' | 'outstanding'>, amount: (value: string) => string): string =>
  `The customer owes ${amount(of.outstanding)}, as before. The invoice’s total of ${amount(of.invoice_total)}, its payments of ${amount(of.amount_paid)}, `
  + `its credits of ${amount(of.amount_credited)} on money not paid yet and the agreed work stay as they are.`;
