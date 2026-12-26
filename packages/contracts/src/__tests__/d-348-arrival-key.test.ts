import { describe, expect, it } from 'vitest';

import {
  ARRIVAL_KEY_FIELD,
  arrivalKeyOf,
  MAIL_FACT_BUILTIN_TYPE_IDS,
  MAIL_FACT_BUILTIN_TYPES,
} from '../index.js';

describe('D-348 §8 A1 — the key a handling keyed on what arrived is matched under', () => {
  it('gives every built-in type a key field that is one of its own variables, or none', () => {
    expect(Object.keys(ARRIVAL_KEY_FIELD).sort()).toEqual([...MAIL_FACT_BUILTIN_TYPE_IDS].sort());
    for (const type of MAIL_FACT_BUILTIN_TYPES) {
      const field = ARRIVAL_KEY_FIELD[type.id];
      if (field === null) continue;
      // A field the type does not declare would key nothing, and silently: every fact would have no key.
      expect(type.variables.map(variable => variable.name), type.id).toContain(field);
    }
  });

  it('keys as the owner ruled: a shipment by its merchant, an owner\'s request by nothing', () => {
    expect(ARRIVAL_KEY_FIELD).toMatchObject({
      bill: 'issuer', statement: 'issuer', pay_tax_document: 'issuer',
      purchase: 'merchant', return_refund: 'merchant', shipment: 'merchant',
      reservation: 'provider', subscription: 'service', order_received: 'platform', lead: 'source',
      owner_request: null,
    });
    const shipment = { type: 'shipment' as const, variables: { carrier: 'UPS', merchant: 'Acme' } };
    expect(arrivalKeyOf(shipment)).toBe(arrivalKeyOf({ type: 'shipment', variables: { carrier: 'DHL', merchant: 'Acme' } }));
    expect(arrivalKeyOf({ type: 'shipment', variables: { carrier: 'UPS' } })).toBeUndefined();
    expect(arrivalKeyOf({ type: 'owner_request', variables: { message_id: '<a@b>' } }, 'me@example.com')).toBeUndefined();
  });

  it('is exact, but not about case or spaces, and only for text', () => {
    const bill = (issuer: unknown) => arrivalKeyOf({ type: 'bill', variables: { issuer: issuer as string } });
    expect(bill('Acme  Power ')).toBe(bill('acme power'));
    expect(bill('Acme Power')).not.toBe(bill('Acme Power Ltd'));
    expect(bill('Acme')).not.toBe(arrivalKeyOf({ type: 'statement', variables: { issuer: 'Acme' } }));
    expect(bill('')).toBeUndefined();
    expect(bill(12)).toBeUndefined();
    expect(bill(null)).toBeUndefined();
  });

  it('keys a type the owner made by the sender of its email, which a stored fact does not keep', () => {
    const custom = { type: 'custom_invoices' as const, variables: { vendor: 'Acme' } };
    expect(arrivalKeyOf(custom, 'Billing@Acme.example')).toBe(arrivalKeyOf(custom, 'billing@acme.example'));
    expect(arrivalKeyOf(custom, 'billing@acme.example')).not.toBe(arrivalKeyOf(custom, 'other@acme.example'));
    expect(arrivalKeyOf({ type: 'custom_other', variables: {} }, 'billing@acme.example'))
      .not.toBe(arrivalKeyOf(custom, 'billing@acme.example'));
    // The email is gone: no sender, no key.
    expect(arrivalKeyOf(custom)).toBeUndefined();
    expect(arrivalKeyOf(custom, null)).toBeUndefined();
  });
});
