/** The questions about recorded money in the words they had until 2026-12-25. A change prepared before then did not keep its
 *  question, and a yes to it is held to exactly these words, so they never change. They can go once nobody updates from a
 *  version of before that day. The questions of today: `money-questions.ts`. */
import type {
  CustomerAccountPaymentCorrectionRecord, CustomerAccountPaymentRecord, CustomerCreditCorrectionRecord, CustomerInvoiceCreditRecord,
  CustomerPaymentCorrectionRecord, CustomerRefundAction, CustomerRefundCorrectionRecord,
} from '@recued/contracts';

export const earlierPaymentCorrectionQuestion = (entry: CustomerPaymentCorrectionRecord): string => [
  `${entry.action === 'void' ? 'Void recorded payment' : 'Correct recorded payment'} ${entry.payment_id} on invoice ${entry.invoice_ref}.`,
  `Before: ${entry.before.amount} ${entry.currency}, received ${entry.before.received_on}; method ${entry.before.method || '(none)'}; reference ${entry.before.reference || '(none)'}.`,
  entry.after ? `After: ${entry.after.amount} ${entry.currency}, received ${entry.after.received_on}; method ${entry.after.method || '(none)'}; reference ${entry.after.reference || '(none)'}.`
    : 'Remove this entry from the active payment ledger; keep its original values in correction history.',
  `Recorded paid: ${entry.before_balance.amount_paid} → ${entry.after_balance.amount_paid} ${entry.currency}.`,
  ...(entry.before_balance.amount_credited ? [`Recorded credits stay ${entry.before_balance.amount_credited} ${entry.currency}.`] : []),
  `Outstanding: ${entry.before_balance.outstanding} → ${entry.after_balance.outstanding} ${entry.currency}.`,
  `Invoice status: ${entry.before_balance.status} → ${entry.after_balance.status}.`,
  `Invoice settled date: ${entry.before_balance.settled_on || '(none)'} → ${entry.after_balance.settled_on || '(none)'}.`,
  'Update payment timing reports from the dates in the corrected payment list.',
  `Reason: ${entry.reason}`,
  'Apply the payment and invoice change together after owner review. This changes local records only.',
].join('\n');

export const earlierAccountPaymentQuestion = (p: CustomerAccountPaymentRecord): string => [
  `Record account payment ${p.account_payment_id} for ${p.customer} (${p.account_id}).`,
  `Amount received: ${p.amount} ${p.currency} on ${p.received_on}.`,
  `Method: ${p.method || '(none)'}. Reference: ${p.reference || '(none)'}.`,
  ...p.allocations.map(a => `Invoice ${a.invoice_ref} (${a.invoice_id}): allocate ${a.amount} ${p.currency}; recorded paid ${a.before_paid} → ${a.after_paid}; outstanding ${a.before_outstanding} → ${a.after_outstanding}.`),
  'Apply every payment entry and invoice balance together after owner review. This records money already received.',
].join('\n');

export const earlierAccountPaymentCorrectionQuestion = (c: CustomerAccountPaymentCorrectionRecord): string => [
  `${c.action === 'void' ? 'Void' : 'Correct'} account payment ${c.account_payment_id} for ${c.customer} (${c.account_id}).`,
  `Current recorded allocations: ${c.before_amount} → ${c.after_amount} ${c.currency}.`,
  ...c.allocations.flatMap(a => [
    `Invoice ${a.invoice_ref} (${a.invoice_id}), payment ${a.payment_id}.`,
    `Before: ${a.before.amount} ${c.currency}, ${a.before.received_on}; method ${a.before.method || '(none)'}; reference ${a.before.reference || '(none)'}.`,
    a.after ? `After: ${a.after.amount} ${c.currency}, ${a.after.received_on}; method ${a.after.method || '(none)'}; reference ${a.after.reference || '(none)'}.` : 'After: remove this entry from the active ledger.',
    `Recorded paid: ${a.before_balance.amount_paid} → ${a.after_balance.amount_paid}; outstanding: ${a.before_balance.outstanding} → ${a.after_balance.outstanding} ${c.currency}.`,
    `Invoice status: ${a.before_balance.status} → ${a.after_balance.status}; settled date: ${a.before_balance.settled_on || '(none)'} → ${a.after_balance.settled_on || '(none)'}.`,
    ...(a.before_balance.amount_credited ? [`Invoice credits stay ${a.before_balance.amount_credited} ${c.currency}.`] : []),
  ]),
  `Reason: ${c.reason}`,'Apply every invoice change and correction history together after fresh owner review. This corrects local records; it does not move or refund money.',
].join('\n');

export const earlierInvoiceCreditQuestion = (credit: CustomerInvoiceCreditRecord): string => [
  `Issue invoice credit ${credit.credit_ref} on invoice ${credit.invoice_ref}.`,
  `Credit: ${credit.amount} ${credit.currency} · ${credit.issued_on}.`,
  `Recorded paid stays ${credit.before_balance.amount_paid} ${credit.currency}.`,
  `Credits: ${credit.before_balance.amount_credited} → ${credit.after_balance.amount_credited} ${credit.currency}.`,
  `Outstanding: ${credit.before_balance.outstanding} → ${credit.after_balance.outstanding} ${credit.currency}.`,
  `Invoice status: ${credit.before_balance.status} → ${credit.after_balance.status}.`,
  'Keep the original invoice total, payment entries and agreed work. Clear cash-payment timing fields.',
  `Reason shown on the customer copy: ${credit.reason}`,
  'This records an invoice credit after owner review. It records no payment or refund.',
].join('\n');

export const earlierCreditCorrectionQuestion = (entry: CustomerCreditCorrectionRecord): string => [
  `Reverse credit ${entry.before.credit_ref} on invoice ${entry.invoice_ref}.`,
  `Original credit: ${entry.before.amount} ${entry.currency}, issued ${entry.before.issued_on}.`,
  `Reverse on: ${entry.reversed_on}. Reason shown on customer copies: ${entry.reason}`,
  ...(entry.replacement ? [`Replacement credit: ${entry.replacement.credit_ref}, ${entry.replacement.amount} ${entry.currency}, issued ${entry.replacement.issued_on}.`,
    `Replacement reason shown on the customer copy: ${entry.replacement.reason}`] : ['No replacement credit.']),
  `Recorded paid stays ${entry.before_balance.amount_paid} ${entry.currency}.`,
  `Net credits: ${entry.before_balance.amount_credited} → ${entry.after_balance.amount_credited} ${entry.currency}.`,
  `Outstanding: ${entry.before_balance.outstanding} → ${entry.after_balance.outstanding} ${entry.currency}.`,
  `Invoice status: ${entry.before_balance.status} → ${entry.after_balance.status}.`,
  'Keep the original credit, invoice total, payment entries and agreed work. Save a linked reversal. Clear cash-payment timing fields.',
  'This corrects a recorded credit after owner review. It records no payment or refund.',
].join('\n');

export const earlierRefundQuestion = (a: CustomerRefundAction): string => [
  a.kind==='credit' ? `Issue paid invoice credit ${a.credit.credit_ref} on invoice ${a.invoice_ref}.` : `Record refund ${a.refund!.refund_ref} already completed outside Recued on invoice ${a.invoice_ref}.`,
  `Original payment ${a.payment.payment_id}: ${a.payment.amount} ${a.currency}, received ${a.payment.received_on}.`,
  `Original invoice total stays ${a.invoice_total} ${a.currency}. Recorded payments stay ${a.amount_paid} ${a.currency}.`,
  `Unpaid invoice credits stay ${a.amount_credited} ${a.currency}. Customer still owes: ${a.outstanding} ${a.currency}.`,
  `Paid invoice credit: ${a.credit.amount} ${a.currency} · ${a.credit.issued_on}. Reason: ${a.credit.reason}`,
  ...(a.refund ? [`Record returned: ${a.refund.amount} ${a.currency} · ${a.refund.returned_on}. Reason: ${a.refund.reason}`,
    ...(a.refund.method ? [`Method: ${a.refund.method}`] : []),...(a.refund.reference ? [`Refund reference: ${a.refund.reference}`] : [])] : []),
  `Paid invoice credits: ${a.before.amount_refund_credited} → ${a.after.amount_refund_credited} ${a.currency}.`,
  `Recorded refunds: ${a.before.amount_refunded} → ${a.after.amount_refunded} ${a.currency}.`,
  `Refund still owed: ${a.before.refund_due} → ${a.after.refund_due} ${a.currency}.`,
  `Recorded net received: ${a.before.net_received} → ${a.after.net_received} ${a.currency}.`,
  `Invoice after all credits: ${a.before.net_invoice_total} → ${a.after.net_invoice_total} ${a.currency}.`,
  'Keep the original invoice, payments, unpaid credits and agreed work. The customer’s outstanding debt stays unchanged.',
  'This saves a local record after owner review. It does not send money or contact a payment provider.',
].join('\n');

export const earlierRefundCorrectionQuestion = (c: CustomerRefundCorrectionRecord): string => [
  `Reverse refund record ${c.before.refund_ref} on invoice ${c.invoice_ref}.`,
  `Original recorded refund: ${c.before.amount} ${c.currency} · ${c.before.returned_on}. Reason: ${c.before.reason}`,
  ...(c.before.method ? [`Original method: ${c.before.method}`] : []),...(c.before.reference ? [`Original reference: ${c.before.reference}`] : []),
  `Correction date: ${c.reversed_on}. Reason: ${c.reason}`,
  ...(c.replacement ? [`Replacement refund ${c.replacement.refund_ref}: ${c.replacement.amount} ${c.currency} · ${c.replacement.returned_on}. Reason: ${c.replacement.reason}`,
    ...(c.replacement.method ? [`Replacement method: ${c.replacement.method}`] : []),...(c.replacement.reference ? [`Replacement reference: ${c.replacement.reference}`] : [])] : ['No replacement refund record.']),
  `Paid invoice credit ${c.credit.credit_ref} stays ${c.credit.amount} ${c.currency}.`,
  `Original invoice total stays ${c.invoice_total} ${c.currency}. Original recorded payments stay ${c.amount_paid} ${c.currency}.`,
  `Unpaid credits stay ${c.amount_credited} ${c.currency}. Customer still owes: ${c.outstanding} ${c.currency}.`,
  `Recorded refunds: ${c.before_balance.amount_refunded} → ${c.after_balance.amount_refunded} ${c.currency}.`,
  `Refund still owed: ${c.before_balance.refund_due} → ${c.after_balance.refund_due} ${c.currency}.`,
  `Recorded net received: ${c.before_balance.net_received} → ${c.after_balance.net_received} ${c.currency}.`,
  'Keep the original refund, payment, invoice, credits and agreed work. Save a linked correction after fresh owner review.',
  'This corrects local records. It does not send or recover money, or contact a payment provider.',
].join('\n');
