/** "1 message" and "3 messages" for the "message(s)" that a recipe writes behind a number it does not know yet.
 *
 *  ⛔ WHY HERE (2026-12-25). 150 shipped recipes told people "Slack: 1 message(s) visible", and the next recipe somebody writes
 *  may do it again. Only where a text is filled in are both known: the number, and which words are the recipe's own. A value
 *  stays as it came: an email's subject "1 item(s) shipped" is what its sender wrote.
 *
 *  A word looks back for its number over words alone: "3 matching access event(s)". With another sentence, a sign or nothing
 *  between them, the brackets stay, as in "https?" written `http(s)`. */

const MARKED = /(\p{L}[\p{L}’'-]*)\((s|es)\)/gu;
const FIGURE = '\\d(?:[\\d.,\\u00a0\\u202f’\']*\\d)?';
const COUNT_BEFORE = new RegExp(`(?:^|[\\s(“"‘'~≈≥≤<>+])(${FIGURE})(\\+?)(?:\\s+[\\p{L}&][\\p{L}\\d’'&/-]*(?:\\((?:s|es)\\))?)*\\s+$`, 'u');
const IS_COUNT = new RegExp(`^${FIGURE}\\+?$`, 'u');
/** How far back a word looks, and the text up to there, without half a word in front. */
const REACH = 200;
const near = (before: string): string => (before.length > REACH ? before.slice(-REACH).replace(/^\S+/u, '') : before);

const oneOrMany = (before: string, written: string, word: string, ending: string): string => {
  const [, count, more] = COUNT_BEFORE.exec(before) ?? [];
  if (count === undefined || word.toLowerCase() === 'http') return written;
  if (count === '1' && more === '') return word;
  return ending === 's' ? `${word.replace(/([^aeiou])y$/iu, '$1ie')}s` : `${word}${ending}`;
};

/** `text` with each match of `refs` replaced by what `by` says, and each "word(s)" of its own as the number before it has it. */
export const fillText = (text: string, refs: RegExp, by: (written: string, inside: string) => string): string => {
  if (text.search(MARKED) === -1) return text.replace(refs, by);
  // `seen` is what a word looks back over: the text so far, but no figure in a value that is more than a number ("Sprint 1").
  let said = '', seen = '', at = 0;
  const own = (words: string): void => {
    const start = seen;
    said += words.replace(MARKED, (written: string, word: string, ending: string, index: number) =>
      oneOrMany(near((index > REACH ? '' : start) + words.slice(Math.max(0, index - REACH - 1), index)), written, word, ending));
    seen = near(start + words);
  };
  for (const ref of text.matchAll(refs)) {
    own(text.slice(at, ref.index));
    const value = by(ref[0], ref[1]!);
    said += value;
    seen = near(seen + (IS_COUNT.test(value) ? value : value.replace(/\d/gu, '#')));
    at = ref.index + ref[0].length;
  }
  own(text.slice(at));
  return said;
};
