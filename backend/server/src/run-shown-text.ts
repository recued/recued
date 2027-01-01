/** D-419 §5.13 — what a run showed, as plain text that an AI reads later: what its page shows, by the page's own words, and
 *  none of the fields a page leaves out.
 *
 *  ⚠ Model-facing: internal design notes (read before, append after any change).
 *
 *  It is read days after the run, so "3 days ago" is written as the day itself. A table has its first rows and says how many are
 *  left out. Raw detail, which the page folds away, is here only when the run showed nothing else. A button, a form to run it
 *  again and a file's fingerprint are nothing to read. */

import { selectValidReceptionLinkButtons, type AmountCurrency } from '@recued/contracts';
import { cellCurrency, displayText, formatCardValue, formatValue, orDash, readableTime, tableFieldValue, wholeAnswerText, type TableData } from '@recued/renderer';

/** The most rows of one table. */
export const SHOWN_ROWS_MAX = 100;

type Fields = Readonly<Record<string, unknown>>;
interface Section { readonly type?: unknown; readonly data?: unknown; readonly label?: unknown; readonly list_note?: unknown; readonly record_columns?: unknown; readonly record_fields?: unknown }

const fieldsOf = (value: unknown): Fields | undefined => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined);
const listOf = (value: unknown): readonly Fields[] => (Array.isArray(value) ? value as unknown[] : [value]).map(fieldsOf).filter((one) => one !== undefined);
const wordsOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const named = (key: string): string => key.replaceAll('_', ' ').replace(/^./u, (first) => first.toUpperCase());

/** `zone`: the owner's, in which every time is written. */
export const runShownText = (sections: unknown, zone: string): string => {
  const write = (text: string): string => readableTime(text, zone); const clock = { timeZone: zone };
  const lasting = (format: unknown): string | undefined => (format === 'relative' ? 'datetime' : typeof format === 'string' ? format : undefined);
  const value = (one: unknown, format?: unknown, currency?: AmountCurrency): string => orDash(formatCardValue(one, lasting(format), currency, write, false, clock)).trim();
  const plain = (data: unknown, noted = false): string => (data === null || data === undefined ? ''
    : typeof data === 'object' ? wholeAnswerText(data, write, noted) : write(String(data))).trim();
  const card = (fields: readonly Fields[]): string => fields.map((one) => `${wordsOf(one.label)}: ${one.present === false ? 'Not set' : value(one.value, one.format, one.currency as AmountCurrency)}`).join('\n');

  const summary = (data: unknown): string => { const fields = fieldsOf(data)?.fields; return Array.isArray(fields) ? card(listOf(fields)) : plain(data); };
  const checklist = (data: unknown): string => {
    const { title, items } = fieldsOf(data) ?? {};
    if (!Array.isArray(items)) return plain(data);
    return [wordsOf(title), ...listOf(items).map((item) => [`[${item.status === 'ok' ? 'ok' : item.status === 'issue' ? 'issue' : '-'}] ${displayText(item.label, write)}`,
      displayText(item.detail, write)].filter((part) => part.trim() !== '').join(': '))].filter((line) => line !== '').join('\n');
  };
  const table = (data: unknown, described: unknown, noted: boolean): string => {
    // A section that follows a record type has the bare rows, and its columns beside them.
    const { columns, rows } = (Array.isArray(data) ? { columns: fieldsOf(described)?.columns, rows: data } : fieldsOf(data) ?? {}) as Partial<TableData>;
    if (!Array.isArray(columns) || !Array.isArray(rows) || columns.length === 0) return plain(data, noted);
    const shown = columns.filter((column) => column.type !== 'action'); const left = rows.length - SHOWN_ROWS_MAX;
    return [shown.map((column) => column.label ?? column.field).join(' | '),
      ...rows.slice(0, SHOWN_ROWS_MAX).map((row) => shown.map((column) => oneLine(formatValue(tableFieldValue(row, column.field), lasting(column.format),
        column.format === 'currency' ? cellCurrency(row, column) : undefined, write, clock))).join(' | ')),
      ...(rows.length === 0 ? ['(no rows)'] : left > 0 ? [`(${left.toLocaleString('en-US')} more ${left === 1 ? 'row is' : 'rows are'} left out here)`] : [])].join('\n');
  };
  const analysis = (data: unknown): string => {
    const fields = fieldsOf(data);
    if (fields === undefined) return plain(data);
    const { summary: said, key_points, ...rest } = fields;
    return [plain(said), ...Object.entries(rest).filter(([, one]) => one !== null && one !== undefined).map(([key, one]) => `${named(key)}: ${value(one)}`),
      ...(Array.isArray(key_points) ? key_points.map((point) => `- ${displayText(point, write)}`) : [])].filter((line) => line !== '').join('\n');
  };
  const files = (data: unknown): string => listOf(data).flatMap((file) => (wordsOf(file.filename) === '' ? [] : [`File: ${wordsOf(file.filename)}`])).join('\n');
  const changes = (data: unknown): string => {
    const fields = fieldsOf(data)?.fields;
    return Array.isArray(fields) ? listOf(fields).map((one) => `${wordsOf(one.label)}: ${value(one.from)} → ${value(one.to)}`).join('\n') : plain(data);
  };

  const read = (section: Section): string => {
    const { data } = section; const noted = wordsOf(section.list_note) !== '';
    switch (section.type) {
      case 'summary': return summary(data);
      case 'checklist': return checklist(data);
      case 'table': return data === null || data === undefined ? '' : table(data, section.record_columns, noted);
      case 'ai_analysis': return analysis(data);
      case 'text': return plain(data, noted);
      case 'copyable': return plain(fieldsOf(data)?.content ?? data);
      case 'record_fields': return card(listOf(fieldsOf(section.record_fields)?.fields));
      case 'file_artifact': case 'file_preview': return files(data);
      case 'link_button': return selectValidReceptionLinkButtons(data).map((link) => `${link.label}: ${link.url}`).join('\n');
      case 'timestamp': { const at = fieldsOf(data)?.time ?? data; return at === null || at === undefined ? '' : value(at, 'datetime'); }
      case 'diff': return changes(data);
      default: return '';
    }
  };
  const written = (section: Section, body: string): string[] => {
    if (body === '') return [];
    const label = wordsOf(section.label); const note = wordsOf(section.list_note);
    const text = note === '' ? body : `${note}\n${body}`;
    return [label === '' ? text : text.includes('\n') ? `${label}:\n${text}` : `${label}: ${text}`];
  };
  const all: readonly Section[] = listOf(sections);
  const shown = all.flatMap((section) => written(section, read(section)));
  const detail = (): string[] => all.flatMap((section) => (section.type !== 'json' || section.data === null || section.data === undefined ? [] : written(section, JSON.stringify(section.data) ?? '')));
  return (shown.length > 0 ? shown : detail()).join('\n\n');
};
