/** A service's whole answer on a result page: each list of records in it is a table, and its other fields are a card.
 *
 *  ⛔ WHY. 628 shipped recipes hand such an answer to a `text` section, and until 2026-12-25 the page printed it as one long
 *  line of JSON. A row can open to show what its table has no room for. */
import { amountText, currencyDecimals, listPage } from '@recued/contracts';
import { resultCodeColumns } from './code-columns.js';
import { displayText, readableTime, type WriteText } from './format.js';
import { fieldsIn, fieldWords, isPlainRecord, nameFields, plainWords, saysNothing } from './plain-words.js';
import { tableFieldValue } from './table-field.js';

export const listNotice = (section: { readonly list_note?: unknown; readonly list_setting?: unknown }): string =>
  typeof section.list_note !== 'string' ? '' : section.list_note + (typeof section.list_setting === 'string'
    ? ` Raise “${section.list_setting}” to see more.` : '');

export interface AnswerColumn {
  readonly field: string;
  readonly label: string;
  readonly type: 'text';
  readonly format: string | undefined;
}
export interface AnswerTable {
  readonly extra?: readonly AnswerColumn[];
  readonly label: string;
  readonly columns: readonly AnswerColumn[];
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>> | readonly string[]>;
}
export type AnswerPart =
  | { readonly note: string }
  | { readonly fields: ReadonlyArray<{ readonly label: string; readonly value: unknown }> }
  | AnswerTable;

/** More columns than this are scrolled past, not read. Columns of codes don't count, as the list leaves them out by itself. */
const MOST_COLUMNS = 8;

/** What the rows are called comes first, then the order in which the service sends its fields.
 *  @param all for a page without the raw data and without a tick for the codes: every column, the codes last. */
const columnsOf = (rows: ReadonlyArray<Readonly<Record<string, unknown>>>, all: boolean): Pick<AnswerTable, 'columns' | 'extra'> => {
  const fields = rows.map((row) => fieldsIn(row, true).filter(({ value }) => !saysNothing(value)));
  const found = new Map([...fields.flatMap(nameFields), ...fields.flat()].map((field) => [field.path, field]));
  const columns = [...found.values()].map(({ path, label, name }): AnswerColumn => ({
    field: path, label, type: 'text',
    // A time sent as a number needs to be told apart from an id, which the name of its field does.
    format: rows.map((row) => tableFieldValue(row, path)).some((cell) => (typeof cell === 'number' || typeof cell === 'string') && plainWords(cell, name) !== String(cell)) ? 'datetime' : undefined,
  }));
  const codes = resultCodeColumns(columns, rows, new Set());
  const ordinary = columns.filter((column) => !codes.has(column));
  if (all) return { columns: [...ordinary, ...codes] };
  const extra = ordinary.slice(MOST_COLUMNS);
  return extra.length ? { columns: columns.filter((column) => !extra.includes(column)), extra } : { columns };
};

/** Square's amounts in words: `total_money: {amount: 1250, currency: "USD"}` is $12.50. It counts the smallest unit of a currency,
 *  and says so nowhere in its answer. No other service that we know calls an amount so. What else stands there, `tip_included`, stays. */
const withAmounts = (value: unknown, name = ''): unknown => {
  if (Array.isArray(value)) return value.map((one) => withAmounts(one));
  if (!isPlainRecord(value)) return value;
  const { amount, currency, ...terms } = value;
  const isMoney = name.endsWith('_money') && Number.isInteger(amount) && typeof currency === 'string';
  const words = isMoney ? amountText(Number(amount) / 10 ** currencyDecimals(currency), currency) : undefined;
  if (words !== undefined && Object.keys(terms).length === 0) return words;
  return Object.fromEntries(Object.entries(words === undefined ? value : { amount: words, ...terms }).map(([key, one]) => [key, withAmounts(one, key)]));
};

/** Names of a list that is what was asked for: its heading would say nothing, and what stands beside it is about pages.
 *  ⛔ Not when a record around it says more: of `available.items` and `sold.items`, one is for sale. */
const THE_ANSWER = /^(?:_?data|results?|items|records|rows|values?|list|entries)$/iu;

/** A table read from a web page already has headings. Use the cell index as its field:
 *  two columns can have the same heading, and a heading can contain dots. */
const webTable = (answer: object): AnswerTable | undefined => {
  if (!isPlainRecord(answer)) return undefined;
  const { columns, rows } = answer;
  if (!Array.isArray(columns) || !columns.length || !columns.every((label) => typeof label === 'string')
    || !Array.isArray(rows) || !rows.length || !rows.every((row) => Array.isArray(row)
      && row.length === columns.length && row.every((cell) => typeof cell === 'string'))) return undefined;
  return { label: '', rows, columns: columns.map((label, index) => ({ field: String(index), label, type: 'text', format: undefined })) };
};

/** The parts of an answer, in its own order. A list that is what was asked for comes first.
 *  @param place `visitor` is a public page. It shows an answer once, so nothing of it is left out there. */
export const answerParts = (sent: object, place: 'page' | 'chat' | 'visitor' = 'page', write: WriteText = readableTime): AnswerPart[] => {
  const page = listPage(sent);
  const parts: AnswerPart[] = [], answer = withAmounts(page.value) as object;
  const matrix = place === 'chat' ? undefined : webTable(answer);
  if (matrix) parts.push(matrix);
  let fields: Array<{ label: string; value: unknown }> | null = null;
  for (const { label, name, path, value } of isPlainRecord(answer) ? fieldsIn(answer, 'answer') : [{ label: '', name: '', path: '', value: answer }]) {
    if (matrix && (path === 'columns' || path === 'rows')) continue;
    // One empty entry among them, `null`, makes it no less a list of records.
    const rows = Array.isArray(value) && value.some(saysNothing) ? value.filter((one) => !saysNothing(one)) : value;
    if (Array.isArray(rows) && rows.length > 0 && rows.every(isPlainRecord)) {
      const table = { label: THE_ANSWER.test(name) && label === fieldWords(name) ? '' : label, ...columnsOf(rows, place === 'visitor'), rows };
      if (table.label === '') { parts.unshift(table); continue; }
      parts.push(table);
      fields = null;
      continue;
    }
    if (fields === null) parts.push({ fields: fields = [] });
    fields.push({ label, value: Array.isArray(value) ? value : write(plainWords(value, name)) });
  }
  if (page.note) parts.push({ note: page.note });
  return parts;
};

export const moreFields = (row: unknown, columns: readonly AnswerColumn[]) =>
  columns.flatMap(({ field, label, format }) => {
    const value = tableFieldValue(row, field);
    return saysNothing(value) ? [] : [{ label, value, format }];
  });

const line = (label: string, words: string): string => (label === '' ? words : `${label}:${words.startsWith('• ') ? '\n' : ' '}${words}`);
/** The same as lines of text, where there is no room for a table. */
export const answerWords = (answer: unknown, hasListNote = false, parts?: AnswerPart[]): string => (answer === null || typeof answer !== 'object' ? displayText(answer, readableTime)
  : (parts ?? answerParts(answer, 'chat')).flatMap((part) => {
    if ('note' in part) return hasListNote ? [] : [part.note];
    if ('rows' in part) return [line(part.label, displayText(part.rows, readableTime))];
    return part.fields.map(({ label, value }) => line(label, displayText(value, readableTime)));
  }).join('\n'));
