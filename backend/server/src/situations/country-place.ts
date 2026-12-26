import type { SituationPlace } from '@recued/contracts';

let names: Intl.DisplayNames | undefined;
const regionName = (code: string): string => {
  try { return (names ??= new Intl.DisplayNames(['en'], { type: 'region' })).of(code) ?? code; } catch { return code; }
};
/** A country as a place, for a trip the owner repeats: keyed by its two-letter
 * code (`country:JP`) and named in English ("Japan"). */
export const countryPlace = (code: string): SituationPlace => ({ key: `country:${code}`, name: regionName(code) });
let codes: Map<string, string> | undefined;
/** The code of a country as an address writes it: the code itself or its English name ("Spain"). Anything else is none. */
export const countryCode = (written: string | undefined): string | undefined => {
  if (!codes) {
    codes = new Map([['usa', 'US'], ['united states of america', 'US']]);
    for (let first = 65; first <= 90; first += 1) for (let second = 65; second <= 90; second += 1) {
      const code = String.fromCharCode(first, second); const name = regionName(code).toLowerCase();
      if (name !== code.toLowerCase() && !['EU', 'UN', 'QO', 'XA', 'XB', 'ZZ'].includes(code) && !codes.has(name)) codes.set(name, code);
    }
  }
  const text = written?.trim() ?? '';
  return codes.get((/^[a-z]{2}$/iu.test(text) ? regionName(text.toUpperCase()) : text).toLowerCase());
};
/** The country a place stands for, when it is one. */
export const placeCountry = (place: SituationPlace | undefined): string | undefined => /^country:([A-Z]{2})$/u.exec(place?.key ?? '')?.[1];
