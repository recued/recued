/** D-265 / D-419 (2026-12-24) — an answer as it reads outside the app.
 *
 *  An answer names its sources by addresses only the app opens: `[source](#source/src_…)` behind a claim
 *  (`chat-source-citations.ts`), `[Your order 4417](#data/mail/record/…)`. The app shows them as links. A messenger, an
 *  email and a notification open no address of the app's (D-419), and showed them as they are written: seen live
 *  2026-12-24, "That's everything recorded against the boiler [source](#source/src_a8ea…)." on a phone.
 *
 *  So what leaves the app loses its marks, with the brackets or the "Source:" they stood in, and keeps the words of a link
 *  that has its own. Measured 2026-12-24 over 100 answers of three models in five languages: nearly every mark says
 *  "source" or "relationships", a few their word in the answer's language, and DeepSeek often writes the bare address.
 *
 *  Only for what goes out: the stored answer keeps its links, for the app and for the next turn, which reads its sources
 *  from them. A reply draft goes out as it is: its text is the email that Save keeps. Code stays as it is written, as in the app (`apps/webclient/src/chat/answer-text.ts`), and so does a link to
 *  a page of the web.
 *
 *  2026-12-25 — and without the codes Recued numbers a record with ("receipt rec_350e…", `chat-answer-record-codes.ts`). */

import { holdsRecordCode, isRecordCodeAlone, withoutRecordCodes } from './chat-answer-record-codes.js';

/** What a mark says when it says only that there is a source, in the languages answers come in. */
const SAYS_SOURCE = '(?:sources?|links?|enlaces?|liens?|relationships?|citations?|references?|quellen?|beziehung(?:en)?|belege?|fuentes?|relaci(?:ón|ones)|relations?'
  + '|bron(?:nen)?|relaties?|font[ei]|relazion[ei]|relaç(?:ão|ões)|źródł[oa]|käll(?:a|or)|kilder?|lähde|lähteet|kaynak(?:lar)?'
  + '|источники?|出典|情報源|来源|來源|출처)';
/** The end of a sentence that is not over: "according to the [source](…)", "…, see [source](…)". Only words no claim ends
 *  with: "kommen am Mittwoch an [source](…)" ends with one that is an article in English. */
const TAKES_IT_IN = new RegExp('(?:(?:^|[\\s("\'])(?:the|your|from|in|of|per|der|die|dem|den|von|la|el|las|los|del?|le|les|du|en|dans'
  + '|according to|laut|seg[uú]n|selon|volgens)|(?:^|[,;:.(–—-])[ \\t]*(?:see|siehe|v[eé]ase|ver|voir|zie))[ \\t]+$', 'iu');

const REST = '[^\\s()[\\]<>"\'`]';
/** An address of the app's written with no link: the forms the tools hand out, never a hashtag or a full web address. */
const BARE = `(?<![\\w/&#])#(?:source/src_|data/${REST}+/|chat/session/|automation/goals/)${REST}*[^\\s()[\\]<>"'\`.,;:!?…]`;
/** Code first, so that nothing in it is read as a link. A link the text was cut in ends with the text. */
const CODE_OR_ADDRESS = new RegExp('(?<code>(?<tick>`+|~{3,})(?!`|~)[^]*?(?<!`)\\k<tick>(?!`))'
  + `|(?<!\\\\)\\[(?<label>[^[\\]\\n]+)\\]\\((?:#${REST}+\\)|#${REST}*…?$)|${BARE}`, 'gu');
const ONLY_SAYS_SOURCE = new RegExp(`^(?:${SAYS_SOURCE}(?:[ \\t]*\\d{1,2})?|src_.*|.*#.*)?$`, 'iu');

// Noncharacters, which no text carries: a mark's number between two of the first, a piece of code's between two of the
// second, and the place marks were taken from.
const MARK = '\u{fdd0}'; const CODE = '\u{fdd1}'; const GONE = '\u{fdd2}';
const ONE = `${MARK}\\d+${MARK}`;
/** The "Source:" before a mark, bold or not. */
const LEAD = `[*_]{0,3}${SAYS_SOURCE}[*_]{0,3}[ \\t]*[:：][*_]{0,3}[ \\t]*`;
/** Marks that stand together. */
const MARKS = `(?:${LEAD})?${ONE}(?:[ \\t]*(?:[,;|·&+/]|and|und|y|et|en|e)?[ \\t]*${ONE})*`;
const IN_BRACKETS = new RegExp(`\\([ \\t]*(?:${LEAD})?(${MARKS})[ \\t]*\\)|\\[[ \\t]*(${MARKS})[ \\t]*\\]|<(${MARKS})>|(\\*{1,3}|_{1,3})(${MARKS})\\4`, 'giu');
const TOGETHER = new RegExp(`(?<space>[ \\t]*)(?<marks>${MARKS})`, 'giu');
/** "… in January, [source](…)." ends with the full stop. */
const COMMA_BEFORE_STOP = new RegExp(`[,;](["'”»)*_]*${GONE})(?=[.!?…])`, 'gu');
/** "… in January. [source](…)." keeps one full stop. */
const SECOND_STOP = new RegExp(`(?<=[.!?…:;,]["'”»)*_]*${GONE})[.,;:]`, 'gu');

/** A line that only announces sources: "**Sources:**", "## Quellen". */
const ANNOUNCES = new RegExp(`^[\\s>#*_-]*${SAYS_SOURCE}[\\s:：*_]*$`, 'iu');
const HAS_WORDS = /[\p{L}\p{N}\u{fdd1}]/u;
const LIST_ITEM = /^\s*(?:[-+*•]|\d{1,9}[.)])(?:\s|$)/u;

/** The lines left where marks were taken out: one that held nothing else goes, and the "Sources:" or the rule drawn above
 *  it when nothing is left under that. */
const withoutEmptied = (text: string): string => {
  const lines = text.split('\n').map((line) => {
    const rest = line.replaceAll(GONE, '').trimEnd();
    return line.includes(GONE) ? { text: rest, emptied: !HAS_WORDS.test(rest.replace(LIST_ITEM, '')) } : { text: line, emptied: false };
  });
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const rule = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(lines[at]!.text);
    if (!rule && !ANNOUNCES.test(lines[at]!.text)) continue;
    let next = at + 1; let lost = false;
    for (; next < lines.length && (lines[next]!.emptied || lines[next]!.text.trim() === ''); next += 1) lost ||= lines[next]!.emptied;
    if (lost && (rule ? next === lines.length : !LIST_ITEM.test(lines[next]?.text ?? ''))) lines[at]!.emptied = true;
  }
  return lines.filter((line) => !line.emptied).map((line) => line.text).join('\n').replace(/\n{3,}/gu, '\n\n').trim();
};

export const answerOutsideApp = (answer: string): string => {
  if (!answer.includes('#') && !holdsRecordCode(answer)) return answer;
  const says: string[] = []; const code: string[] = [];
  let text = answer.replace(CODE_OR_ADDRESS, (whole: string, ...found: unknown[]) => {
    const { code: isCode, label = '' } = found.at(-1) as { code?: string; label?: string };
    if (isCode !== undefined) return isRecordCodeAlone(whole) ? whole : `${CODE}${code.push(whole) - 1}${CODE}`;
    const words = label.replace(/^[\s"'*_]+|[\s"'*_]+$/gu, '');
    if (ONLY_SAYS_SOURCE.test(words)) return `${MARK}${says.push(words.includes('#') || words === '' ? 'source' : words) - 1}${MARK}`;
    // A number or a sign: in brackets it still reads as the note it is, and a figure is never lost.
    return /\p{L}/u.test(words) ? label : `[${words}]`;
  });
  if (says.length > 0) {
    for (let before = ''; before !== text;) {
      before = text;
      text = text.replace(IN_BRACKETS, (_whole, round?: string, square?: string, angle?: string, _sign?: string, strong?: string) =>
        (round ?? square ?? angle ?? strong)!);
    }
    text = text.replace(TOGETHER, (whole: string, ...found: unknown[]) => {
      const { space, marks } = found.at(-1) as { space: string; marks: string };
      const all = found.at(-2) as string; const at = found.at(-3) as number;
      const before = all.slice(all.lastIndexOf('\n', at - 1) + 1, at) + space;
      // "[source](…) says …", "according to the [source](…)": the sentence needs the word.
      const opens = /^[^\p{L}\p{N}]*$|[.!?:]\s*$/u.test(before) && /^[ \t]*\p{Ll}/u.test(all.slice(at + whole.length));
      return marks.startsWith(MARK) && (opens || TAKES_IT_IN.test(before)) ? `${space}${says[Number.parseInt(marks.slice(1), 10)]}` : GONE;
    });
    text = withoutEmptied(text.replace(COMMA_BEFORE_STOP, '$1').replace(SECOND_STOP, '')) || [...new Set(says)].join(', ');
  }
  return withoutRecordCodes(text).replace(new RegExp(`${CODE}(\\d+)${CODE}`, 'gu'), (_whole, at: string) => code[Number(at)]!);
};
