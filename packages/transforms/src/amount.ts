import { amountIn, amountText, asCurrencyCode, currencyDecimals } from '@recued/contracts';
import { getField } from './evaluate.js';
import type { TransformFn } from './types.js';

/** A blank is no amount. A text that is no number makes the whole total `NaN`: none is better than one that is too low. */
const readAmount = (value: unknown): number | undefined =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '') ? undefined : amountIn(value);

/** `amount_text`: an amount the way a person reads it, "€1,250.00".
 *
 *  - `amount` and `currency`: one amount. `array`, `amount_field` and `currency_field`: the total of a list. Two currencies
 *    are never added together: "€1,250.00 + $300.00", "€1,250.00 - $12.00". A `map` with no `field` hands over each `row`.
 *  - `unit: "minor"`: the amounts count the currency's smallest unit, as Stripe and Chargebee send them. 125000 is
 *    "$1,250.00", and "¥125,000" in yen, which has no smaller unit.
 *  - `decimals`: the currencies a service counts its own way. Iceland's króna has no smaller unit, yet Stripe and Adyen send
 *    ISK 1,250 as 125000: `{ "ISK": 2 }`.
 *  - An amount whose currency is not known has no sign. No amount is `null`; the total of an empty list is zero. */
export const amount_text: TransformFn = (p) => {
  const serviceDecimals = (p.decimals ?? {}) as Record<string, number | undefined>;
  const decimalsOf = (currency: string | null): number => serviceDecimals[currency ?? ''] ?? currencyDecimals(currency);
  const ownCurrency = asCurrencyCode(p.currency) ?? null;
  const records = p.row === undefined ? p.array : [p.row];
  const currencyOf = (record: unknown): string | null =>
    (typeof p.currency_field === 'string' ? asCurrencyCode(getField(record, p.currency_field)) : undefined) ?? ownCurrency;
  const amounts = Array.isArray(records)
    ? records.map((record) => ({ amount: readAmount(getField(record, p.amount_field as string)), currency: currencyOf(record) }))
    : [{ amount: readAmount(p.amount), currency: ownCurrency }];

  const totals = new Map<string | null, number>();
  for (const { amount, currency } of amounts) {
    if (amount !== undefined) totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  if (totals.size === 0 && Array.isArray(p.array)) totals.set(ownCurrency, 0);
  if (totals.size === 0 || [...totals.values()].some(Number.isNaN)) return null;
  const written = [...totals].map(([currency, total]) =>
    amountText(p.unit === 'minor' ? total / 10 ** decimalsOf(currency) : total, currency));
  return written.join(' + ').replaceAll(' + -', ' - ');
};
