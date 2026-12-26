/** Text block — plain-string output. A list or a record is written in
 *  words, whole. Empty input renders an empty-state row. */

import { listPage } from '@recued/contracts';
import { displayWrite, formatCardValue, type WriteText } from './format.js';
import { renderBlockEmpty } from './block-error.js';
import { renderBlockLabel } from './label.js';
import { isPlainRecord } from './plain-words.js';
import { renderSummaryBlock } from './summary.js';
import { renderTableBlock } from './table.js';
import type { RenderContext } from './types.js';
import { textOrLink } from './web-link.js';
import { answerParts } from './whole-answer.js';

/** As lines of text, for the terminal: every field of a list entry, with the same note below the list. */
export const wholeAnswerText = (data: object, write?: WriteText, hasListNote = false): string => {
  const { value, note } = listPage(data);
  const words = formatCardValue(value, undefined, undefined, write, true);
  return note && !hasListNote ? `${words}\n${note}` : words;
};

/** A service's whole answer for a visitor: the tables and cards that the app makes of it, complete, as there is no raw data below. */
const renderAnswer = (data: object, label: string | undefined, context: RenderContext, listNote?: string): string => {
  const write = displayWrite(context), parts = answerParts(data, 'visitor', write);
  // A count from the run takes precedence over the service's generic paging note. Give
  // it to a single named table, otherwise it belongs under the answer's own heading.
  const note = listNote ?? parts.find((part) => 'note' in part)?.note;
  const title = (name: string) => name.toLowerCase() === label?.trim().toLowerCase() ? undefined : name;
  const tables = parts.filter((part) => 'rows' in part);
  const named = tables.length === 1 && title(tables[0]!.label) ? tables[0] : undefined;
  const blocks = parts.map((part) => {
    if ('note' in part) return '';
    if ('rows' in part) return renderTableBlock(part, title(part.label), undefined, undefined, context, true, part === named ? note : undefined);
    const only = parts.length === 1 && part.fields.length === 1 ? part.fields[0]! : undefined;
    if (only && only.label.toLowerCase() === label?.trim().toLowerCase()) return `<p>${textOrLink(formatCardValue(only.value, undefined, undefined, write, true), context)}</p>`;
    return renderSummaryBlock({ fields: part.fields.map((field) => ({ ...field, value: formatCardValue(field.value, undefined, undefined, write, true) })) }, undefined, context);
  });
  return `
    <div class="block text-block">
      ${renderBlockLabel(label, named ? undefined : note)}
      ${blocks.join('')}
    </div>
  `;
};

export const renderTextBlock = (data: unknown, label?: string, context: RenderContext = {}, listNote?: string): string => {
  if (data === null || data === undefined) return renderBlockEmpty('text', label);
  if (context.audience === 'public' && (isPlainRecord(data) || (Array.isArray(data) && data.length > 0 && data.every(isPlainRecord)))) {
    return renderAnswer(data, label, context, listNote);
  }
  const write = displayWrite(context), text = typeof data === 'object' ? wholeAnswerText(data, write, Boolean(listNote)) : write(String(data));
  return `
    <div class="block text-block">
      ${renderBlockLabel(label, listNote)}
      <p>${textOrLink(text, context)}</p>
    </div>
  `;
};
