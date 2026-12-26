/** How wide a text stands in a table on a phone. A wide table scrolls in its box there, and each column shrinks to its longest word:
 *  a sentence stood one word to a line, a day with its time on five. The app and the public pages have a rule each for
 *  `is-text` (two lines for a day with its time) and `is-long-text` (a comment on three or four). */
import { tableFieldValue } from './table-field.js';
import { renderWebLink } from './web-link.js';

/** A link or a code is one run of characters and gets no width of its own. */
export const phoneTextClass = (text: string): string[] =>
  text.length < 20 || /^[!-~]+$/u.test(text) ? [] : [text.length < 60 ? 'is-text' : 'is-long-text'];

/** A small table scrolls as well when a long text would fill the screen with one row. */
export const hasLongText = (columns: ReadonlyArray<{ readonly field: string }>, rows: readonly unknown[]): boolean =>
  rows.some((row) => columns.some(({ field }) => {
    const text = String(tableFieldValue(row, field) ?? '');
    return text.length >= 100 && renderWebLink(text) === null;
  }));
