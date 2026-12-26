/** 2026-12-25 — the customer's copies were downloaded as `payment-3f2a91c04b7de815.html`. */
import { describe, expect, it } from 'vitest';

import type { CustomerInvoiceCreditCopy, CustomerRefundDocument } from '@recued/contracts';

import { invoiceCreditFileName } from '../../reception/customer-invoice-credits.js';
import { refundFileName } from '../../reception/customer-refunds.js';
import { fileNameDay, fileNameOf } from '../file-name.js';

describe('the name of a downloaded file', () => {
  it('says what it is, whose, and of which day', () => {
    expect(fileNameOf('payment', ['INV-104', 'Zoë Ångström', '2026-12-20'], 'html')).toBe('payment-INV-104-Zoë Ångström-2026-12-20.html');
    expect(fileNameOf('contact', [' 🧭 Mara  Lind '], 'vcf')).toBe('contact-🧭 Mara Lind.vcf');
  });
  it('⛔ takes nothing into the name that a system refuses or that turns the name around', () => {
    expect(fileNameOf('refund-receipt', ['INV/7', 'Morgan <img src=x> \u202egpj.exe', 'a:b\\c|d?e*f"g'], 'html'))
      .toBe('refund-receipt-INV 7-Morgan img src=x gpj.exe-a b c d e f g.html');
    expect(fileNameOf('account-statement', ['..', 'Acme Ltd.', '\u0000\n'], 'html')).toBe('account-statement-Acme Ltd.html');
  });
  it('leaves out what a document does not carry, and cuts a very long part', () => {
    expect(fileNameOf('contact', [''], 'vcf')).toBe('contact.vcf');
    expect(fileNameOf('signoff', [undefined, null, '2026-12-25'], 'html')).toBe('signoff-2026-12-25.html');
    expect(fileNameOf('claim', ['x'.repeat(200)], 'zip')).toBe(`claim-${'x'.repeat(60)}.zip`);
  });
  it('writes the day it is where the business is', () => {
    const at = Date.parse('2026-12-25T23:30:00Z');
    expect([fileNameDay(at, 'UTC'), fileNameDay(at, 'Asia/Tokyo'), fileNameDay(at, 'America/Los_Angeles')]).toEqual(['2026-12-25', '2026-12-26', '2026-12-25']);
  });
});

describe('the papers for one refund, or one credit, of a customer', () => {
  const customer = { invoice_ref: 'INV-104', customer: 'Mara Lind', document_hash: '3f2a91c04b7de815', copy_hash: '3f2a91c04b7de815' };
  const reversal = { reversed_on: '2026-12-22', reason: 'Wrong amount' };
  const credit = { credit_id: 'c1', credit_ref: 'CR-c1', issued_on: '2026-12-18' };
  const refund = { refund_id: 'r1', refund_ref: 'RF-r1', returned_on: '2026-12-20' };
  it('are called what each of them is', () => {
    const paper = (over: object) => refundFileName({ ...customer, kind: 'refund', credit, refund, ...over } as unknown as CustomerRefundDocument);
    expect([paper({}), paper({ refund: { ...refund, reversal } }), paper({ refund: { ...refund, replaces_refund_id: 'r0' } }), paper({ kind: 'credit', refund: null })]).toEqual([
      'refund-receipt-INV-104-Mara Lind-2026-12-20.html', 'refund-correction-INV-104-Mara Lind-2026-12-22.html',
      'corrected-refund-receipt-INV-104-Mara Lind-2026-12-20.html', 'paid-invoice-credit-INV-104-Mara Lind-2026-12-18.html']);
    const copy = (over: object) => invoiceCreditFileName({ ...customer, credit: { ...credit, ...over } } as unknown as CustomerInvoiceCreditCopy);
    expect([copy({}), copy({ reversal }), copy({ replaces_credit_id: 'c0' })]).toEqual(['invoice-credit-INV-104-Mara Lind-2026-12-18.html',
      'reversed-invoice-credit-INV-104-Mara Lind-2026-12-22.html', 'corrected-invoice-credit-INV-104-Mara Lind-2026-12-18.html']);
  });
});
