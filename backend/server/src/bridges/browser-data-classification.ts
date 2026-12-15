import { BROWSER_DATA_CLASSIFY_MAX_ROWS, type BrowserDataClassification } from '@recued/contracts';
import { LLMError } from '@recued/llm';
import { browserDataError, browserDataRows, type BrowserDataAccess, type BrowserDataStore,
  type BrowserDataValue } from './browser-data-store.js';

const MAX_EVIDENCE_BYTES = 24_000;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function browserRowsForClassification(input: BrowserDataValue, field: string): readonly Record<string, unknown>[] {
  const { descriptor, value, arrayReturn } = input;
  const rows = browserDataRows(value, arrayReturn);
  if (!descriptor.source_complete || !descriptor.sources.length
    || descriptor.sources.some(source => source.loading || source.truncated) || !rows || !rows.every(record)) {
    throw browserDataError('classify needs one complete retained array of browser records');
  }
  if (rows.length > BROWSER_DATA_CLASSIFY_MAX_ROWS || Buffer.byteLength(JSON.stringify(rows)) > MAX_EVIDENCE_BYTES) {
    throw browserDataError('classify input exceeds the row or evidence budget. Select the needed fields and rows first.');
  }
  if (rows.some(row => Object.hasOwn(row, field))) {
    throw browserDataError('classify field already exists in the retained rows. Use a new field name.');
  }
  return rows;
}

export type BrowserRowClassifier = (records: readonly { row: number; evidence: Record<string, unknown> }[],
  spec: BrowserDataClassification, position: number, retryInvalidOutput?: true) => Promise<unknown>;

export async function classifyBrowserRows(input: BrowserDataValue, spec: BrowserDataClassification,
  classify: BrowserRowClassifier, position: number, store: BrowserDataStore, scope: BrowserDataAccess, assertActive: () => void) {
  const rows = browserRowsForClassification(input, spec.field);
  assertActive();
  let output: unknown = [];
  if (rows.length) {
    const records = rows.map((evidence, index) => ({ row: index + 1, evidence }));
    try {
      output = await classify(records, spec, position);
    } catch (error) {
      if (!(error instanceof LLMError) || error.code !== 'AI_OUTPUT_INVALID') throw error;
      assertActive();
      output = await classify(records, spec, position, true);
    }
  }
  assertActive();
  if (!Array.isArray(output) || output.length !== rows.length || !output.every((item, index) =>
    record(item) && item.row === index + 1 && typeof item.category === 'string' && spec.categories.includes(item.category))) {
    throw browserDataError('classify did not return one declared category per source row. No classified rows were retained.');
  }
  const value = rows.map((evidence, index) => ({ ...evidence, [spec.field]: output[index].category }));
  const columns = input.tableColumns ?? input.arrayReturn?.tableColumns;
  const saved = store.keep(scope, value, input.descriptor.sources, [input.descriptor.data_ref],
    columns ? [...columns, spec.field] : undefined);
  return { ...saved, input_source: { data_ref: input.descriptor.data_ref, kind: input.descriptor.kind,
    selection: 'explicit' as const, source_complete: true,
    ...(input.arrayReturn ? { array_member: input.arrayReturn.field } : {}) } };
}
