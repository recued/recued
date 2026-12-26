/**
 * D-423 P3 — is what somebody typed the same as what stands in a text?
 *
 * It compares and never guesses. Both sides are read in one form: full-width
 * signs, the digits of every script, and a code written in groups (`482 915`,
 * `482-915`) are the code itself. It says that a number stands in a text, not
 * what the number is.
 */

import { canonicalMailFactText } from '@recued/contracts';

const DIGIT = /^\p{Nd}$/u;
/** A script's ten digits stand in a row, its zero first. */
const plainDigit = (digit: string): string => {
  const at = digit.codePointAt(0)!;
  let zero = at;
  while (zero > at - 9 && DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String(at - zero);
};
const plainDigits = (text: string): string => text.replace(/[^\P{Nd}0-9]/gu, plainDigit);
const plain = (text: string): string => plainDigits(canonicalMailFactText(text));

/** What people and pages put between the groups of a code. */
const GAPS = /[\s.\-–—·•_]/gu;
const GAP = '[\\s.\\-–—·•_]{0,3}';
/** What a code cannot touch: a letter of a script that writes words apart, or a digit. */
const JOINED = '[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}]';

/** What was typed, as a code: 4 to 12 letters and digits, a digit among them or
 *  capitals only. Undefined for any other text: a name, a sentence, a date. */
export const typedCode = (typed: string): string | undefined => {
  if (typed.length > 40) return undefined;
  const signs = plain(typed.trim()).replace(GAPS, '');
  if (!/^[\p{L}\p{N}]{4,12}$/u.test(signs)) return undefined;
  if (/\d/.test(signs)) return signs.toUpperCase();
  return /^\p{Lu}+$/u.test(signs) ? signs : undefined;
};

/** Are these two the same code, however each is written? */
export const sameCode = (code: string, written: string): boolean => {
  const signs = plain(written).replace(GAPS, '');
  return (/\d/.test(code) ? signs.toUpperCase() : signs) === code;
};

/** Does this code stand in the text, by itself? `code` comes from {@link typedCode}. */
export const codeStandsIn = (text: string, code: string): boolean => {
  const read = plain(text);
  return new RegExp(`(?<!${JOINED})${[...code].join(GAP)}(?!${JOINED})`, 'u').test(/\d/.test(code) ? read.toUpperCase() : read);
};

/** How a covered code reads. */
export const COVERED = '•••';

/** The text with this code covered, however it is written there: a question to the owner is read in Telegram, Slack and
 *  email too, and a code often stands in its email's subject. */
export const withoutCode = (text: string, code: string, cover = COVERED): string => {
  const written = new RegExp([...code].join(GAP), /\d/.test(code) ? 'giu' : 'gu');
  const covered = text.replace(written, cover);
  return codeStandsIn(covered, code) ? plain(covered).replace(written, cover) : covered;
};

/** How HTML may write a sign. */
const WRITTEN: Readonly<Record<string, string>> = { '&': '&(?:amp;)?', '<': '(?:<|&lt;)', '>': '(?:>|&gt;)', '"': '(?:"|&quot;|\\\\")', "'": "(?:'|&#39;|&apos;)" };
const asWritten = (sign: string): string => WRITTEN[sign] ?? (/\s/u.test(sign) ? '\\s' : sign.replace(/[\\^$.*+?()[\]{}|/]/u, '\\$&'));

/** What a page answers, with what Recued typed there for the owner covered. A code is covered in groups too, a password as
 *  it was typed. Fewer than six signs, or one word, also say other things on a page (a year, an amount): they are covered
 *  only where they are a whole value: the text itself, an attribute, all an element shows. */
export const withoutTyped = (text: string, typed: string, isCode: boolean): string => {
  const value = typed.trim(), code = isCode ? typedCode(value) : undefined, signs = [...(code ?? value)];
  if (signs.length === 0) return text;
  const written = signs.map(asWritten).join(code !== undefined ? GAP : '');
  const besides = (sign: string): boolean => /[\p{L}\p{N}]/u.test(sign);
  const standing = signs.length >= 12 || (signs.length >= 6 && /[^\p{L}\s]/u.test(value))
    ? `${besides(signs[0]!) ? `(?<!${JOINED})` : ''}${written}${besides(signs.at(-1)!) ? `(?!${JOINED})` : ''}`
    : `(?<=(?:^|["“>])\\s*)${written}(?=\\s*(?:$|["”<]))`;
  return text.replace(new RegExp(standing, code !== undefined && /\d/.test(code) ? 'giu' : 'gu'), COVERED);
};

/** A code as a page's field takes it: in one piece, the digits of every script as 0 to 9. A code with letters keeps its
 *  dashes, which can be part of it. */
export const asTyped = (written: string): string => {
  const signs = plain(written.trim()).replace(/\s+/gu, '');
  return /^\p{N}[\p{N}.\-–—·•_]*$/u.test(signs) ? signs.replace(GAPS, '') : signs.replace(/[–—]/gu, '-');
};
