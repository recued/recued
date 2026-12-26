/** D-419 §5.2 — the number an owner typed as their answer: "1200", "1,200.50", "€ 1,200", "1200 EUR", "45 %".
 *  ⛔ Never a guess: "1.200" is a thousand and some to one owner and one and a bit to another, "1.5k" and "about 12"
 *  are words with a number in them. Those are none, and the question is asked again, saying so. */

const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'));
const NUMBER = /^(\p{Sc}|[a-z]{3})?([-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\p{Sc}|%|[a-z]{3})?$/iu;

export const typedNumber = (text: string): number | undefined => {
  const [, before, sign, whole, part, after] = NUMBER.exec(text.trim().replace(/\s+/gu, '')) ?? [];
  if (whole === undefined) return undefined;
  if ([before, after].some((unit) => unit !== undefined && unit.length === 3 && !CURRENCIES.has(unit.toUpperCase()))) return undefined;
  // One dot before exactly three digits, and no comma: a dot of thousands as easily as one of decimals.
  if (part?.length === 4 && whole.length <= 3 && whole !== '0') return undefined;
  const value = Number(`${whole.replaceAll(',', '')}${part ?? ''}`);
  return Number.isFinite(value) ? (sign === '' ? value : -value) : undefined;
};
