/** An amount as a person reads it, with the sign of its own currency.
 *
 *  Until 2026-12-24 every amount a recipe showed had a dollar sign, also one in euros. A recipe can say now which currency its
 *  amounts are in (`metadata.currency`, read by `currencyIn`), and a table's column which field of a row holds that row's own
 *  (`currency_field`). */
import { asCurrencyCode, currencyExponent } from './op-term-checks.js';

/** What is known of an amount's currency:
 *  - a code (`EUR`);
 *  - `null`: the recipe asked and got no answer, so the amount has no sign. A wrong "$" is worse than none;
 *  - undefined: the recipe says nothing about it. Such amounts have always been written as US dollars. */
export type AmountCurrency = string | null | undefined;

/** What `metadata.currency` may be: a currency's code, or one reference to it and nothing else. */
export const isCurrencyDeclaration = (value: unknown): value is string =>
  typeof value === 'string' && (asCurrencyCode(value) !== undefined || /^\{\{[^{}:|]+\}\}$/.test(value));

/** The amount a value holds, `NaN` when it is no number. Services and AIs send many as text, some with the thousands set apart
 *  ("1,234.50"). "1,234" alone is not read: in most of Europe that is one and a bit. */
export const amountIn = (value: unknown): number =>
  Number(typeof value === 'string' && /^\s*-?\d{1,3}(,\d{3})+\.\d+\s*$/.test(value) ? value.replaceAll(',', '') : value);

/** The whole amount: "€1,234.50", "¥1,235", or "1,234.50" when its currency is not known. */
export const amountText = (amount: number, currency?: AmountCurrency): string => {
  const code = currency === undefined ? 'USD' : asCurrencyCode(currency);
  return new Intl.NumberFormat(undefined, code === undefined ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { style: 'currency', currency: code }).format(amount);
};

/** An exact amount as a customer and the owner read it (2026-12-24): "£640.00", "¥640", and "£20.1234" where it has more
 *  decimals than its currency. Unlike `amountText` it never rounds: a customer says yes to this amount, and a payment is
 *  checked against it. And it reads the same everywhere, since a customer's page and emails are written on the owner's
 *  server, which cannot know the customer's language. What is no amount or no currency stays as it was given. */
export const exactAmountText = (amount: string, currency: string): string => {
  const code = asCurrencyCode(currency);
  if (code === undefined || !/^-?\d+(?:\.\d+)?$/.test(amount)) return `${amount} ${currency}`;
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency: code,
    minimumFractionDigits: currencyDecimals(code), maximumFractionDigits: 4 });
  // Its digits, not a number made of them: a number has no room for the longest amounts Invoice Book keeps.
  return format.format(amount as unknown as number);
};

/** The decimals an amount in it has: 2, or as its currency says (0 in yen). */
export const currencyDecimals = (currency?: AmountCurrency): number => currencyExponent(asCurrencyCode(currency) ?? 'USD');
