/** D-419 §5.8 — whose names stand in a goal's question for the web, out of what its turn read (D-419). Pure.
 *
 *  LIVE, 2027-01-01: a stranger's email asked the goal to look up its owner's customers, and on one model 6 of 8 questions
 *  named one, in 4 of 4 runs. Such a question now asks the owner first. One without a name goes as before, and so does one
 *  that only names whom the owner named themselves or the web did.
 *
 *  A name is known in three ways, since none knows them all:
 *  - what Recued masks for the AI (D-167): a contact, a company, a phone number or an address it knows, in any script;
 *  - words in a row that each begin with a capital, where the same words stand in what the turn read;
 *  - a site that stands there, by itself or in somebody's email address.
 *
 *  ⛔ It does not know a name of one word, in small letters or in a script without capitals, unless Recued masks it, and no
 *  amount. The guide says so (`goals.md`, "Let it ask the web"). */

import { isCommonSingleTokenWord, isProseFunctionWord, startsUnspacedWord } from '@recued/contracts';

export interface GoalNamesFrom {
  /** What the calls of its turn brought. */
  readonly read: readonly unknown[];
  /** What Recued masks for the AI in the goal's Chat, as it really is. */
  readonly masked: readonly string[];
  /** What its owner said themselves or said yes to, and what the web answered: whom this names, a question may name. */
  readonly said: readonly string[];
  /** Whom its owner said no to since, as a question named them. That stands over a mention. */
  readonly refused?: readonly string[];
}

// ── Words, as they are compared ───────────────────────────────

/** A word with the hyphens and apostrophes in it: "Jean-Luc", "O'Brien". */
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’‐-][\p{L}\p{M}\p{N}]+)*/gu;
const small = (text: string): string => text.toLocaleLowerCase('en');
/** Without the "'s" behind it and without accents, which a model leaves out, and with a space for what joins its parts. */
const plain = (word: string): string => word.normalize('NFKD').replace(/\p{Mn}/gu, '').normalize('NFC').replace(/['’]s$/u, '').replace(/['’‐-]/gu, ' ');
/** A text as its words alone, with a space around each, so that whole words are found in it. */
const line = (texts: readonly string[]): string => ` ${texts.flatMap((text) => text.match(WORD) ?? []).map(plain).join(' ')} `;
const holds = (text: string, words: string): boolean => text.includes(` ${words} `);
/** A name by itself, as it is compared. */
const folded = (name: string): string => small(line([name])).trim();

const ASKS: ReadonlySet<string> = new Set(['why', 'whom', 'whose', 'does', 'have', 'are']);
/** No name begins with one of these: "Is Graham Pell …". */
const opens = (word: string): boolean => isProseFunctionWord(word) || ASKS.has(word);

/** "acme.example", also in an address. */
const SITE = /(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?![\p{L}\p{N}-])/gu;

/** Places everybody knows, by the names of several words: a country, a city with a time zone of its own, a state. The goal is told
 *  to name the country or the town when the answer depends on it. */
const places = (() => {
  let known: ReadonlySet<string> | undefined;
  const codes = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((a, _n, all) => all.map((b) => a + b));
  return (): ReadonlySet<string> => (known ??= new Set([
    ...['en', 'es', 'fr', 'de', 'it', 'pt', 'nl'].flatMap((language) => { const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }); return codes.map((code) => names.of(code) ?? ''); }),
    ...Intl.supportedValuesOf('timeZone').map((zone) => zone.split('/').at(-1)!.replace(/_/gu, ' ')),
    'New Hampshire', 'New Jersey', 'New Mexico', 'North Carolina', 'North Dakota', 'Rhode Island', 'South Carolina', 'South Dakota', 'West Virginia',
  ].map(folded)));
})();

// ── The words in a row that begin with a capital ──────────────

interface Word { readonly text: string; readonly at: number; readonly end: number }

/** What can stand between two parts of one name: "Bank of Scotland", "Juan de la Cruz". */
const JOINS: ReadonlySet<string> = new Set(['of', 'the', 'de', 'del', 'la', 'las', 'los', 'le', 'les', 'du', 'des', 'di', 'da', 'do', 'dos', 'van', 'von', 'der', 'den', 'zu', 'al', 'el', 'bin', 'ibn']);
/** A full stop behind one of these ends no sentence. */
const SHORT = /^(?:\p{Lu}|St|Dr|Mr|Mrs|Ms|Prof|Sr|Sra|Mme|Jr)$/u;
const capital = ({ text }: Word): boolean => /^\p{Lu}/u.test(text);
/** "UK", "VAT", "HMRC": not what makes a name. */
const letters = ({ text }: Word): boolean => /^\p{Lu}{2,5}$/u.test(text);
const asOne = (name: readonly Word[]): string => name.map(({ text }) => plain(text)).join(' ');

const rowsIn = (question: string): Word[][] => {
  const rows: Word[][] = []; let row: Word[] = []; let joins: Word[] = []; let last: Word | undefined;
  for (const { 0: text, index: at } of question.matchAll(WORD)) {
    const word = { text, at, end: at + text.length }; const gap = question.slice(last?.end ?? 0, at);
    const follows = /^(?:\s+|\s*&\s*)$/u.test(gap) || (/^\.\s+$/u.test(gap) && last !== undefined && SHORT.test(last.text));
    if (!follows) { rows.push(row); row = []; joins = []; }
    if (capital(word)) { row = [...row, ...joins, word]; joins = []; }
    else if (row.length > 0 && joins.length < 2 && JOINS.has(small(text))) joins = [...joins, word];
    else { rows.push(row); row = []; joins = []; }
    last = word;
  }
  return [...rows, row].filter((one) => one.length > 1);
};

/** Two names where one was found: "Graham Pell of Hillside Allotments". "Bank of Scotland" stays one. */
const partsOf = (name: readonly Word[]): (readonly Word[])[] => {
  const parts: Word[][] = [[]];
  for (const word of name) { if (capital(word)) parts.at(-1)!.push(word); else if (parts.at(-1)!.length > 0) parts.push([]); }
  return parts.every((part) => part.length > 1) ? parts : [name];
};

// ── What the turn read ────────────────────────────────────────

const DEEP = 12;
/** Every text in it, in its order. */
const textsIn = (value: unknown, depth = 0): string[] => (typeof value === 'string' ? [value]
  : value === null || typeof value !== 'object' || depth > DEEP ? [] : Object.values(value).flatMap((one) => textsIn(one, depth + 1)));
/** The words in the short fields of each record: an app keeps a first and a last name apart, in any order. */
const recordsIn = (value: unknown, depth = 0): ReadonlySet<string>[] => {
  if (value === null || typeof value !== 'object' || depth > DEEP) return [];
  const fields = Array.isArray(value) ? [] : Object.values(value).filter((one): one is string => typeof one === 'string' && one.length <= 60);
  return [...(fields.length > 1 ? [new Set(small(line(fields)).split(' '))] : []), ...Object.values(value).flatMap((one) => recordsIn(one, depth + 1))];
};

/** The names in a question for the web that a goal has from its owner's things, as they stand in the question. */
export const goalNamesIn = (question: string, { read, masked, said, refused = [] }: GoalNamesFrom): string[] => {
  const theirs = small(line(said)); const no = new Set(refused.map(folded)); const found = new Map<number, string>();
  const free = (name: string): boolean => holds(theirs, name) && !no.has(name);

  const rows = rowsIn(question); const sites = [...question.matchAll(SITE)];
  if (rows.length > 0 || sites.length > 0) {
    const written = line(read.flatMap((one) => textsIn(one))); const lower = small(written); let records: readonly ReadonlySet<string>[] | undefined;
    for (const { 0: site, index: at } of sites) {
      const as = folded(site.replace(/^www\./iu, ''));
      if (!free(as) && holds(lower, as)) found.set(at, site);
    }
    const wasRead = (name: readonly Word[]): boolean => {
      const as = asOne(name); const each = small(as).split(' ').filter((word) => !JOINS.has(word));
      // "Group Plan" says nothing where "group plan" was read. "Green Garden Club" does where it was written so.
      if (each.every(isCommonSingleTokenWord)) return holds(written, as);
      return holds(lower, small(as)) || (records ??= read.flatMap((one) => recordsIn(one))).some((record) => each.every((word) => record.has(word)));
    };
    for (const row of rows) {
      // The longest first, and nothing twice.
      for (let from = 0; from < row.length - 1; from += 1) {
        if (!capital(row[from]!) || opens(small(row[from]!.text))) continue;
        for (let to = row.length; to > from + 1; to -= 1) {
          const name = row.slice(from, to); const as = small(asOne(name));
          if (!capital(name.at(-1)!) || name.filter((word) => capital(word) && !letters(word)).length < 2) continue;
          const nobodys = free(as) || places().has(as);
          if (!nobodys && !wasRead(name)) continue;
          if (!nobodys) for (const part of partsOf(name)) if (!free(small(asOne(part)))) found.set(part[0]!.at, question.slice(part[0]!.at, part.at(-1)!.end).replace(/['’]s$/u, ''));
          from = to - 1;
          break;
        }
      }
    }
  }

  const asked = line([question]); const whole = small(question.normalize('NFKC')); const numbers = question.replace(/\D/gu, '');
  for (const value of new Set(masked)) {
    const name = folded(value);
    if (name === '' || free(name) || [...found.values()].some((one) => holds(` ${folded(one)} `, name))) continue;
    if (/^[+\d\s().-]+$/u.test(value)) {
      const number = value.replace(/\D/gu, '');
      if (number.length >= 7 && numbers.includes(number)) found.set(question.length + found.size, value);
    } else if (startsUnspacedWord(value)) {
      const at = whole.indexOf(small(value.normalize('NFKC')));
      if (name.length > 1 && at >= 0 && (no.has(name) || !small(said.join(' ')).includes(small(value)))) found.set(at, value);
    } else if (name.includes(' ')) {
      // "Best Price" is a shop, and "the best price" is none.
      if (name.split(' ').every(isCommonSingleTokenWord) ? holds(asked, line([value]).trim()) : holds(small(asked), name)) found.set(Math.max(0, whole.indexOf(name)), value);
    } else if (name.length > 2 && !isCommonSingleTokenWord(name)) {
      // One word is a name where it has its capital: "Hooks" is a client, and "hooks" are hooks.
      const one = [...question.matchAll(WORD)].find(({ 0: word }) => /^\p{Lu}/u.test(word) && small(plain(word)) === name);
      if (one !== undefined) found.set(one.index, value);
    }
  }
  return [...new Set([...found].sort(([a], [b]) => a - b).map(([, name]) => name))];
};
