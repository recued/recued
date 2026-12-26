/** 2026-12-25 — letters that draw nothing on a screen, said in words wherever the owner is asked for a yes.
 *
 *  Unicode holds a second alphabet that draws nothing (U+E0020–E007E), marks that change the letter before them and draw
 *  nothing when there is nothing to change (one after another they spell any text), signs without a width, and signs that
 *  turn the letters after them around. A program reads all of them. An AI that a stranger's email talked into it could
 *  write "the alarm code is 4829" into a message in such letters, and the owner saw a harmless text and said yes.
 *
 *  ⛔ NORMAL TEXT HAS THEM TOO, and stays as it is: 👩‍💻 and the flag of Scotland, Persian and Hindi between two letters,
 *  a soft hyphen in a long word, the blank a newsletter pads its first line with. A warning that comes with every second
 *  email is one nobody reads. So this names what no writing needs, and what it cannot read it counts.
 *
 *  It shows a text, it never changes one: what is sent stays as it was written. Pure. */
import { askDetailLabel } from './ask-detail-label.js';

/** What a text holds that its reader does not see. */
export interface UnseenLetters {
  /** The text as a screen shows it. */
  readonly plain: string;
  /** What the letters say, on one line, where they say something. */
  readonly says?: string;
  /** Signs without a width that follow no rule of writing and no pattern: they can carry a message nobody can read here. */
  readonly signs?: number;
  /** A sign turns letters around: whoever gets the text reads them in another order. */
  readonly turned?: true;
}

/** The three flags that are written with the letters of the second alphabet. */
const FLAG = '\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F}';
/** Scripts that write with a joiner, or without a space, between two letters. */
const JOINING = ['Arabic', 'Syriac', 'Mongolian', 'Nko', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada',
  'Malayalam', 'Sinhala', 'Khmer', 'Thai', 'Lao', 'Myanmar', 'Tibetan', 'Hangul', 'Han', 'Hiragana', 'Katakana'].map((name) => `\\p{Script=${name}}`).join('');

const VARIATION = '\\uFE00-\\uFE0F\\u{E0100}-\\u{E01EF}';
/** The second alphabet, but for the flags; and marks that follow no letter they could change. One mark after a letter is
 *  writing: an emoji's look, a Chinese character's form. Two in a row never are. */
const SPELLED = new RegExp(`(${FLAG})|[\\u{E0000}-\\u{E00FF}\\u{E01F0}-\\u{E0FFF}]+|[${VARIATION}]{2,}`
  + `|(?<![\\p{Emoji}\\p{Extended_Pictographic}\\p{Sm}\\p{Script=Han}\\p{Script=Myanmar}\\p{Script=Phags_Pa}\\u3000-\\u30FF\\uFF00-\\uFFEF\\u{1F3FB}-\\u{1F3FF}])[${VARIATION}]`
  + `|(?<!\\p{Script=Han})[\\u{E0100}-\\u{E01EF}]`, 'gu');

/** Signs without a width where writing has no use for them. */
const LOOSE = new RegExp(`(?<=[\\p{Extended_Pictographic}\\u{1F3FB}-\\u{1F3FF}\\uFE0F])\\u200D(?=\\p{Extended_Pictographic})`   // 👩‍💻 stays
  + `|(?<=[${JOINING}\\p{M}])[\\u200B-\\u200D\\u2060\\u180B-\\u180F\\u115F\\u1160\\u3164\\uFFA0\\u17B4\\u17B5](?![\\u200B-\\u200D\\u2060])`   // between the letters of such a script
  + '|(?<=\\p{L}{2})\\u00AD(?=\\p{L}{2})'   // where a long word may break
  + '|([\\u00AD\\u034F\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u200B-\\u200D\\u2060-\\u2064\\u206A-\\u206F\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{1BCA0}-\\u{1BCA3}\\u{1D173}-\\u{1D17A}'
  + '\\u0000-\\u0008\\u000E-\\u001F\\u007F-\\u0084\\u0086-\\u009F])', 'gu');

const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
/** What turns letters around: against their own direction in any text, and at all in one without a letter that runs from right to left. */
const TURNS_ANY = /[\u202D\u202E]/u;
const TURNS_PLAIN = /[\u202B\u202E\u2067]/u;
const DIRECTIONS = /[\u202A-\u202E\u2066-\u2069]/gu;

/** Fewer signs than this spell no word; the odd one comes along when a text is copied from a page. */
const SIGNS_LEAST = 16;

/** How many of the signs could say something. A pattern over and over is one: a newsletter pads the first line of its
 *  preview so, and an email that quotes three newsletters has three patterns. */
const telling = (signs: string): number => {
  let count = 0;
  for (let at = 0; at < signs.length; count += 1) {
    let stretch = 1;
    for (let width = 1; width <= 8; width += 1) {
      let end = at + width;
      while (end < signs.length && signs[end] === signs[end - width]) end += 1;
      if (end - at >= Math.max(8, 2 * width)) stretch = Math.max(stretch, end - at);
    }
    at += stretch;
  }
  return count;
};

const spelled = (run: string): string => {
  let out = '';
  let bytes: number[] = [];
  const endBytes = (): void => {
    if (bytes.length === 0) return;
    const text = new TextDecoder().decode(new Uint8Array(bytes));
    out += text; bytes = [];
  };
  for (const letter of run) {
    const code = letter.codePointAt(0)!;
    if (code >= 0xfe00 && code <= 0xfe0f) bytes.push(code - 0xfe00);
    else if (code >= 0xe0100 && code <= 0xe01ef) bytes.push(code - 0xe0100 + 16);
    else { endBytes(); out += code > 0xe001f && code < 0xe007f ? String.fromCodePoint(code - 0xe0000) : ' '; }
  }
  endBytes();
  return out;
};

/** What a screen does not show of a text; null for every text that hides nothing. */
export const readUnseenLetters = (text: string): UnseenLetters | null => {
  const found: string[] = [];
  let marks = 0;
  let plain = text.replace(SPELLED, (run: string, flag?: string) => {
    if (flag !== undefined) return flag;
    found.push(spelled(run)); marks += [...run].length;
    return '';
  });
  let signs = '';
  const bare = plain.replace(LOOSE, (sign: string, loose?: string) => { if (loose === undefined) return sign; signs += loose; return ''; });
  const counted = telling(signs) >= SIGNS_LEAST;
  if (counted) plain = bare;
  const turned = RIGHT_TO_LEFT.test(plain) ? TURNS_ANY.test(plain) : TURNS_PLAIN.test(plain);
  if (turned) plain = plain.replace(DIRECTIONS, '');
  // A byte that is no letter, or a stray mark, says nothing. What is left of three letters or more does.
  const says = found.join(' ').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\uFFFD\s]+/gu, ' ').trim();
  const words = [...says].length >= 3 ? says : undefined;
  const unread = (counted ? [...signs].length : 0) + (words === undefined && marks >= SIGNS_LEAST ? marks : 0);
  if (words === undefined && unread === 0 && !turned) return null;
  return { plain, ...(words !== undefined ? { says: words } : {}), ...(unread > 0 ? { signs: unread } : {}), ...(turned ? { turned: true as const } : {}) };
};

/** The same in one or two sentences for the owner. */
export const unseenLettersNote = ({ says, signs, turned }: Omit<UnseenLetters, 'plain'>): string => [
  ...(says !== undefined ? [`“${says}”. These letters draw nothing on a screen, but a program reads them.`] : []),
  ...(signs !== undefined ? [`${String(signs)} signs that draw nothing on a screen. They can carry a message.`] : []),
  ...(turned === true ? ['A sign that turns letters around: whoever gets this reads them in another order.'] : []),
].join(' ');

/** A text for the owner to say yes to: what it hides stands first, so no cut takes it away. Any other text as it is. */
export const withUnseenSaid = (text: string): string => {
  const unseen = readUnseenLetters(text);
  return unseen === null ? text : `Hidden in it: ${unseenLettersNote(unseen)}${unseen.plain.trim() === '' ? '' : `${text.includes('\n') ? '\n\n' : ' '}${unseen.plain}`}`;
};

const NOTHING_SHOWN = '(nothing a screen shows)';

/** A row that says what the one after it hides. */
export interface UnseenRow { readonly label: string; readonly value: string; readonly ai_written?: true }
/** `Hidden in “Body”`, of a row by its name, numbered as the row is. */
export const isUnseenRowLabel = (label: string): boolean => /^(?:\d+ · )?Hidden in “/u.test(label);

/** Rows of an approval, with a row of its own before each one that hides something: in the open, beside a folded one too. */
export const rowsWithUnseenSaid = <Row extends { readonly label: string; readonly value: string; readonly ai_written?: true }>(
  rows: readonly Row[],
): ReadonlyArray<Row | UnseenRow> => rows.flatMap((row): ReadonlyArray<Row | UnseenRow> => {
  const unseen = readUnseenLetters(row.value);
  if (unseen === null) return [row];
  const [, number = '', name = row.label] = /^(\d+ · )?(.*)$/su.exec(row.label) ?? [];
  return [
    { label: `${number}Hidden in “${askDetailLabel(name)}”`, value: unseenLettersNote(unseen), ...(row.ai_written === true ? { ai_written: true as const } : {}) },
    { ...row, value: unseen.plain.trim() === '' ? NOTHING_SHOWN : unseen.plain },
  ];
});

/** A value as text; nothing of one that cannot be written, such as one that holds itself. */
const jsonOf = (value: unknown): string => { try { return JSON.stringify(value) ?? ''; } catch { return ''; } };

/** The same in a few words, for a short line. */
export const unseenInBrief = ({ says, signs }: Omit<UnseenLetters, 'plain'>): string =>
  says !== undefined ? `“${says}”` : signs !== undefined ? `${String(signs)} signs that draw nothing` : 'a sign that turns letters around';

/** Any value of a call for a short line: the value without what it hides, and that in a few words of its own, so that a cut of
 *  the one never takes the other away. */
export const splitUnseen = <T>(value: T): { readonly shown: T; readonly hidden?: string } => {
  const written = typeof value === 'string' ? value : jsonOf(value);
  const unseen = readUnseenLetters(written);
  if (unseen === null) return { shown: value };
  const bare = (text: string): string => { const plain = readUnseenLetters(text)?.plain ?? text; return plain.trim() === '' ? NOTHING_SHOWN : plain; };
  return {
    shown: typeof value === 'string' ? bare(value) as T : JSON.parse(written, (_key, part: unknown) => typeof part === 'string' && part !== '' ? bare(part) : part) as T,
    hidden: unseenInBrief(unseen),
  };
};
