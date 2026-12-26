/** A result without the rows of its cards that say how the recipe works, and not what came out: "Mutation: None", "Provider
 *  cache: Disabled", "Failure behavior: Non-2xx Samsara responses fail the step".
 *
 *  ⛔ WHY. On 2026-12-25 the results of 752 shipped recipes opened with a card that held nothing else, and 446 more had such rows
 *  among real ones. The page and a visitor's page have them in a closed section below the result now, and the chat in the details
 *  that it keeps closed.
 *  `test/result-pages-start-with-the-result.test.ts` holds the shipped recipes to it. */
import { isResolvedRecordColumnsDescriptor, listPage, MAY_HAVE_MORE } from '@recued/contracts';
import { fieldsIn, isPlainRecord, saysNothing } from './plain-words.js';

type Row = Readonly<Record<string, unknown>>;
type RowKind = readonly [label: RegExp, value?: RegExp];

/** No result is called this. */
const OF_THE_RECIPE: readonly RowKind[] = [
  [/^(?:provider|operation) cache$/], [/^(?:failure|scope|permission) behavior$/], [/^(?:token context|tenant selection|oauth scopes)$/], [/ api version$/],
  [/^(?:approval paths?|(?:ai|run|preview) path|gateway operation)$/], [/^(?:state prefix|cost posture|body-read operations|sdk token rendered)$/],
  [/\bmutations?\b/, /^none$/],
];
/** A result may be called this too, as in "Approval: Not required", so it counts only on a card that has one of those above. */
const BESIDE_ONE: readonly RowKind[] = [
  [/^(?:completeness|release stage|permission|mutation|instruction|procore resource|autodesk surface)$/],
  [/^approval$/, /^(?:not required|never|always|ask$|compatibility-pinned|required every run)/], [/^endpoint$/, /^(?:get|post|put|patch|delete|head) \//],
  [/^risk$/, /^(?:read|write|destructive)$/], [/^automatic (?:retries|file downloads)$/, /^none$/], [/^model calls$/, /^0$/],
];
const isOneOf = (kinds: readonly RowKind[], { label, value }: Row): boolean => kinds.some(([name, says]) =>
  name.test(String(label).trim().toLowerCase()) && (says === undefined || says.test(String(value).trim().toLowerCase())));

/** What the reader of a result has to know all the same, though the row is closed: that it may not be all there is. */
const noteOf = ({ label, value }: Row): string[] => (/^permission behavior$/iu.test(String(label)) ? [String(value)]
  : /^completeness$/iu.test(String(label)) && /^one (?:current|caller-selected) page\b|\bpaging controls remain\b/iu.test(String(value))
    ? [MAY_HAVE_MORE] : []);

export interface WithoutTechnicalRows<Section> {
  /** A JSON section drawn in words still has its original for the closed fold. */
  readonly sections: readonly (Section & { readonly originalJson?: Section })[];
  readonly notes: readonly string[];
  /** The rows that were taken out, each once. */
  readonly technical: readonly Row[];
}

/** A skipped note or card does not count as the result above a raw answer. A table with
 *  columns from Records still has an empty state of its own. */
const LEFT_OUT_WITHOUT_DATA = new Set(['table', 'text', 'checklist', 'summary']);
export const skippedResultSection = (section: { type: string; data: unknown; record_columns?: unknown; originalJson?: unknown }): boolean =>
  LEFT_OUT_WITHOUT_DATA.has(section.type) && section.data == null && section.originalJson === undefined
  && !isResolvedRecordColumnsDescriptor(section.record_columns);

/** A successful core.http.get wraps the requested results in json. Leave the headers in
 *  the original. Keep errors and partial answers with all their context. */
const jsonAnswer = ({ data, label }: { data: unknown; label?: unknown }): unknown => {
  if (!isPlainRecord(data)) return data;
  if (typeof data.url === 'string' && typeof data.status === 'number' && data.status >= 200 && data.status < 300
    && isPlainRecord(data.headers) && data.json != null && !data.truncated && !data.note && !data.error) return data.json;
  // “Answer” already stands above the one answer. No need to write it again.
  const fields = fieldsIn(data, 'answer');
  const only = fields.length === 1 ? fields[0] : undefined;
  return only && typeof only.value === 'string' && only.label === label ? only.value : data;
};

/** @param alone what becomes of such rows when there is nothing else to see. The owner has some use for them. */
export const withoutTechnicalRows = <Section extends { readonly type: string; readonly data: unknown }>(all: readonly Section[], alone: 'open' | 'closed' = 'open'): WithoutTechnicalRows<Section> => {
  const technical = new Map<string, Row>();
  const left = all.flatMap((section): Section[] => {
    const fields = section.type === 'summary' && isPlainRecord(section.data) && Array.isArray(section.data.fields) ? section.data.fields.filter(isPlainRecord) : [];
    if (!fields.some((row) => isOneOf(OF_THE_RECIPE, row))) return [section];
    const kept = fields.filter((row) => !isOneOf(OF_THE_RECIPE, row) && !isOneOf(BESIDE_ONE, row));
    for (const row of fields) if (!kept.includes(row)) technical.set(JSON.stringify([row.label, row.value]), row);
    return kept.length === 0 ? [] : [{ ...section, data: { ...section.data as Row, fields: kept } }];
  });
  if (left.length === 0 && alone === 'open') return { sections: all, notes: [], technical: [] };
  const rows = [...technical.values()];
  // When all that is left is raw data, it is the result itself. Beside another result it stays closed. An empty note is none.
  const sections = left.every((section) => section.type === 'json' || skippedResultSection(section)
    || (LEFT_OUT_WITHOUT_DATA.has(section.type) && saysNothing(section.data)))
    ? left.map((section) => section.type === 'json'
      ? { ...section, type: 'text', data: jsonAnswer(section), originalJson: section } : section)
    : left;
  const notes = new Set(rows.flatMap(noteOf));
  // The answer's own paging evidence takes precedence, even if it says that this is the last page.
  if (notes.has(MAY_HAVE_MORE) && sections.some((section) =>
    (section.type === 'text' && isPlainRecord(section.data) && listPage(section.data).note !== undefined)
    || ('list_note' in section && typeof section.list_note === 'string' && /There (?:is|may be) more/.test(section.list_note))
  )) notes.delete(MAY_HAVE_MORE);
  return {
    sections,
    notes: [...notes],
    technical: rows,
  };
};
