/** D-348 §8 A1 (ruled 2026-12-19) — the key a handling keyed on what arrived is matched under: a mail fact's
 *  type and the field that says whom it is from. Three facts with one key, handled the same way, are a pattern
 *  (A2); the key is exact, never a similarity (§8.5).
 *
 *  ⛔ A stored fact keeps no sender: `MailFact.email` is only `{ slug, record_id }`. A type the owner made is keyed
 *  by the sender of the email it came from, which the caller reads from the mail row (`hot_fields.from`); a fact
 *  whose email is gone has no sender, and so no key. */

import { isMailFactBuiltinTypeId, type MailFact, type MailFactBuiltinTypeId } from './mail-facts.js';

/** Each built-in type's key field. `null` ⇒ the type has no key: each owner's request is its own, so none is
 *  ever a pattern. Keyed by the closed list of built-in types, so a new type does not compile until it is given
 *  one. A shipment is keyed by its merchant, not its carrier, as the owner ruled; its merchant is optional, so a
 *  shipment whose fact names none has no key. */
export const ARRIVAL_KEY_FIELD: Readonly<Record<MailFactBuiltinTypeId, string | null>> = {
  purchase: 'merchant',
  shipment: 'merchant',
  return_refund: 'merchant',
  reservation: 'provider',
  bill: 'issuer',
  statement: 'issuer',
  subscription: 'service',
  pay_tax_document: 'issuer',
  lead: 'source',
  order_received: 'platform',
  owner_request: null,
};

/** A key field's value as a key: text only, compared without case or runs of spaces. Anything else (a number,
 *  money, an empty value) is no key. */
const keyText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const text = value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  return text.length > 0 ? text : undefined;
};

/** The key of a fact, or `undefined` when it has none. `sender` is the address of the email the fact came from,
 *  read from the mail row; only a type the owner made uses it. The key is opaque: two facts share a pattern
 *  exactly when their keys are equal. */
export const arrivalKeyOf = (
  fact: Pick<MailFact, 'type' | 'variables'>,
  sender?: string | null,
): string | undefined => {
  if (isMailFactBuiltinTypeId(fact.type)) {
    const field = ARRIVAL_KEY_FIELD[fact.type];
    if (field === null) return undefined;
    const value = keyText(fact.variables[field]);
    return value === undefined ? undefined : `${fact.type}\u0000${value}`;
  }
  const address = keyText(sender ?? undefined);
  return address === undefined ? undefined : `${fact.type}\u0000${address}`;
};
