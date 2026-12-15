/** D-410 slice 8 — Recued's own declarations for the payouts and refunds of its first vendor packs (§3.6, §12 slice 8).
 *
 *  Pay out is built first on the four packs that pay people (Stripe Connect, Wise, Adyen, Deel), with Refund, which has
 *  the same pieces. Held here, by operation id, rather than in the packs, for slice 2's reason
 *  (`RECUED_RECORDS_OP_DECLARATIONS`): a pack whose ops carry terms needs a server that reads them, so declaring them in
 *  the shipped JSON would keep each pack off every older server. The packs are generated from the vendors' OpenAPI
 *  files as well, and a declaration here survives a regeneration. Explicit terms in a pack still win
 *  (`operationTermsOf`).
 *
 *  Each term asks every time, everywhere, the owner's chat included, until the owner lifts it (ruling 9, Q8; ruling 11).
 *  A declaration only ever asks more or refuses: a pack whose operation id matched one of these by accident would gain
 *  an ask, never lose one.
 *
 *  ⚠ WHAT THE VENDORS HOLD (surveyed 2026-12-02). None of the four packs can read the bill a payout pays: Stripe keeps
 *  only the platform's `transfer_group`, Adyen only a `reference`, and Deel's submit names an `odp_id` that no read of
 *  its pack takes. So only Wise's is checked against a record before it acts: the transfer it funds, read fresh. The
 *  others name what they settle, and ask every time on the owner's word until a check can be proven (§3.4, 10).
 *  Stripe's refunds, likewise: its billing pack reads payment intents but not charges, and refunds the whole charge
 *  when no amount is named. */
import type { OpReadBack, OpTermDeclaration } from './op-terms.js';
// D-410 part 5c — and Make a booking on its booking packs.
import { recuedBookingOpDeclaration } from './booking-op-terms.js';
// D-410 slice 12g — and YouTube's comment ops (ruling 35).
import { recuedCommentOpDeclaration } from './comment-op-terms.js';
import { recuedHiringOpDeclaration } from './hiring-op-terms.js';

/** A Wise transfer, as its pack's `transfer_get` returns it, inside the executor's `{ status, headers, result }`. */
const WISE_TRANSFER_READ = { op: 'transfer.transfer_get', args: { transferId: 'transferId' } } as const;

/** A Stripe refund, read back by the id the refund's create returned (slice 8, part 2): what it refunded, in what, and
 *  whether it went through. `settles` is what it went back to (`payment_intent`, or `charge`). */
const stripeRefundReadBack = (settles: 'payment_intent' | 'charge'): OpReadBack => ({
  op: 'refund.read', args: { refund_id: { result: 'result.id' } }, record_at: 'result',
  fields: { amount: 'amount', currency: 'currency', state: 'status', settles }, amount_unit: 'minor', failed: ['failed', 'canceled'],
});

export const RECUED_VENDOR_OP_DECLARATIONS: Readonly<Record<string, readonly OpTermDeclaration[]>> = {
  // Stripe Connect: a transfer to a connected account, in the smallest unit. What it pays is the platform's own record;
  // Stripe keeps only the platform's name for it, `transfer_group` (an order, in Stripe's own examples).
  'recued-core/stripe-connect-platform.stripe_api.post_transfers': [{
    term: 'pay_out',
    counterparty: { kind: 'account', from: [{ arg: 'body.destination' }] },
    measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
    settles: { record: 'order', from: { arg: 'body.transfer_group' } },
    // Read back by the id the create returned. A transfer reversed in full paid nothing; Stripe gives it no status.
    read_back: {
      op: 'stripe_api.get_transfers_transfer', args: { transfer: { result: 'result.id' } }, record_at: 'result',
      fields: { counterparty: 'destination', amount: 'amount', currency: 'currency', state: 'reversed' },
      amount_unit: 'minor', failed: [true],
    },
  }],
  // Adyen: a transfer from a balance account, in minor units, to the counterparty the call describes (a transfer
  // instrument, a balance account or a bank account). What it pays is named only by the platform's `reference`.
  'recued-core/adyen-transfers.transfers.post_transfers': [{
    term: 'pay_out',
    counterparty: { kind: 'account', from: [{ arg: 'body.counterparty' }] },
    measure: { kind: 'money_out', amount: { arg: 'body.amount.value' }, currency: { arg: 'body.amount.currency' }, unit: 'minor' },
    settles: { record: 'bill', from: { arg: 'body.reference' } },
    // Read back by the id the create returned. The states in which a transfer paid nothing are Adyen's (its pack lists
    // none): to be confirmed against Adyen's sandbox (part 4), as is that it echoes the counterparty it was given.
    read_back: {
      op: 'transfers.get_transfers_id', args: { id: { result: 'result.id' } }, record_at: 'result',
      fields: { counterparty: 'counterparty', amount: 'amount.value', currency: 'amount.currency', state: 'status' },
      amount_unit: 'minor', failed: ['refused', 'rejected', 'failed', 'returned', 'cancelled', 'error', 'expired'],
    },
  }],
  // Wise: funding a transfer moves the money; the call names only the transfer and the owner's profile, so the payee
  // and the amount are read from the transfer (Prepared elsewhere). The transfer is read fresh before each funding:
  // one that does not exist, is funded already or being funded, or is no longer waiting for its money is refused. A
  // transfer Wise cancelled, refunded or bounced paid nothing (§3.4, 12), so none of those is `done`: it is refused
  // because it cannot be funded, and whatever it was for is still unpaid.
  'recued-core/wise-transfers.transfer.transfer_fund': [{
    term: 'pay_out',
    prepared_elsewhere: WISE_TRANSFER_READ,
    counterparty: { kind: 'account', from: [{ read: 'result.targetAccount' }] },
    measure: { kind: 'money_out', amount: { read: 'result.sourceValue' }, currency: { read: 'result.sourceCurrency' }, unit: 'major' },
    settles: {
      record: 'transfer', from: { arg: 'transferId' },
      read: {
        ...WISE_TRANSFER_READ, record_at: 'result', fields: { state: 'status' },
        // Wise has the money: it is processing it, has converted it, or has sent it on.
        done: ['processing', 'funds_converted', 'outgoing_payment_sent'],
        // A payment into it has started (a bank debit, say): another would pay it twice.
        under_way: ['incoming_payment_initiated'],
        conditions: [{
          field: 'status', is: 'incoming_payment_waiting',
          says: 'The transfer is not waiting to be paid at Wise.',
          fix: 'Look at the transfer at Wise. If it was cancelled or returned, make a new one and pay that.',
        }],
      },
    },
    // Read back from the transfer it funded. A funding Wise rejected leaves the transfer waiting, which reads as paid
    // here: the ledger then counts a payout that moved nothing, which only asks more.
    read_back: {
      op: 'transfer.transfer_get', args: { transferId: { arg: 'transferId' } }, record_at: 'result',
      fields: { counterparty: 'targetAccount', amount: 'sourceValue', currency: 'sourceCurrency', state: 'status' },
      amount_unit: 'major', failed: ['cancelled', 'funds_refunded', 'bounced_back', 'charged_back'],
    },
  }],
  // Deel: submitting an on-demand payroll pays the worker what its entries add up to. The call names only `odp_id`,
  // which no read of the pack takes, so the payee, the amount and what it pays cannot be read: incomplete, it asks
  // every time and never learns (§3.6).
  'recued-core/deel-global-payroll.on_demand_payroll.submit_on_demand_payroll': [{ term: 'pay_out' }],
  // Stripe: a refund of a payment intent, to whoever paid it. The customer and the currency are the payment's, read
  // from it; no amount refunds what is left of it.
  'recued-core/stripe-billing.payment.refund': [{
    term: 'refund',
    prepared_elsewhere: { op: 'payment.read', args: { payment_id: 'body.payment_intent' } },
    counterparty: { kind: 'person', from: [{ read: 'result.customer' }] },
    measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { read: 'result.currency' }, unit: 'minor' },
    settles: { record: 'payment', from: { arg: 'body.payment_intent' } },
    read_back: stripeRefundReadBack('payment_intent'),
  }],
  // Stripe: a refund of a charge. The pack reads no charge, so who is refunded is left out: incomplete.
  'recued-core/stripe-billing.stripe_api.post_charges_charge_refunds': [{
    term: 'refund',
    measure: { kind: 'money_out', amount: { arg: 'body.amount' }, currency: { arg: 'body.currency' }, unit: 'minor' },
    settles: { record: 'charge', from: { arg: 'charge' } },
    read_back: stripeRefundReadBack('charge'),
  }],
  // The older form of the same refund, which names no currency either, and returns the charge rather than the refund,
  // so it cannot be read back.
  'recued-core/stripe-billing.stripe_api.post_charges_charge_refund': [{
    term: 'refund', settles: { record: 'charge', from: { arg: 'charge' } },
  }],
};

/** Recued's own declaration for an op of one of its vendor packs, by the op's id, if it holds one: a payout or a refund
 *  (slice 8), Make a booking (part 5c), hiring decisions and offers (slice 12f), or YouTube's comment ops (slice 12g). */
export const recuedVendorOpDeclaration = (operationId: unknown): readonly OpTermDeclaration[] | undefined =>
  typeof operationId === 'string' && Object.prototype.hasOwnProperty.call(RECUED_VENDOR_OP_DECLARATIONS, operationId)
    ? RECUED_VENDOR_OP_DECLARATIONS[operationId]
    : recuedBookingOpDeclaration(operationId) ?? recuedCommentOpDeclaration(operationId) ?? recuedHiringOpDeclaration(operationId);
