import { BROWSER_DATA_REF, parseBrowserDataStep, type BrowserDataStep } from '@recued/contracts';
import { structuredAnswer } from '../answer-values.js';
import type { BrowserPlanCallWithSteps } from './browser-flow-record.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const words = (value: string): string =>
  value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const bare = (name: string): string => name.split('/').at(-1) ?? name;
const safeColumn = (value: unknown): value is string => typeof value === 'string'
  && value.trim().length > 0 && value.length <= 160 && !['__proto__', 'constructor', 'prototype'].includes(value);

type CapturedTable = {
  ref: string;
  title: string;
  columns: string[];
  rows: string[][];
};

function capturedTable(value: unknown): CapturedTable | undefined {
  if (!record(value) || typeof value.data_ref !== 'string' || !BROWSER_DATA_REF.test(value.data_ref)
    || value.data_source_complete !== true || value.truncated !== false || value.loading === true
    || typeof value.page !== 'string' || typeof value.url !== 'string' || !Array.isArray(value.rows)
    || !Array.isArray(value.data_columns) || !value.data_columns.length) return;
  const columns = value.data_columns.flatMap(column => record(column) && safeColumn(column.field) ? [column.field] : []);
  if (columns.length !== value.data_columns.length || new Set(columns).size !== columns.length) return;
  if (!value.rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(cell => typeof cell === 'string'))) return;
  return { ref: value.data_ref, title: typeof value.title === 'string' ? words(value.title) : '', columns, rows: value.rows };
}

function actReads(result: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(result.tabs) ? result.tabs.flatMap(tab => record(tab) && Array.isArray(tab.reads) ? tab.reads.filter(record) : []) : [];
}

function callTables(call: BrowserPlanCallWithSteps): CapturedTable[] {
  if (call.outcome !== 'done') return [];
  const roots = (call.results ?? []).map(entry => entry.result).filter(record);
  const slug = bare(call.recipe_id);
  if (slug === 'read-web-table') return roots.map(capturedTable).filter(table => table !== undefined);
  if (slug !== 'act-on-web-page' || !Array.isArray(call.args?.steps)) return [];
  const steps = call.args.steps;
  return roots.flatMap(actReads).flatMap(read => {
    const step: unknown = typeof read.step === 'number' ? steps[read.step - 1] : undefined;
    const table = record(step) && step.do === 'table' && step.choices === undefined ? capturedTable(read.table) : undefined;
    return table ? [table] : [];
  });
}

const namedReplyFields = (reply: string): ReadonlyMap<string, Set<string>> => {
  const fields = new Map<string, Set<string>>();
  const visit = (item: unknown, key: string, depth: number): void => {
    if (depth > 8) return;
    if (typeof item === 'string' && key) {
      const labels = fields.get(item) ?? new Set<string>();
      labels.add(words(key));
      fields.set(item, labels);
    } else if (Array.isArray(item)) item.forEach(value => visit(value, key, depth + 1));
    else if (record(item)) Object.entries(item).forEach(([name, value]) => visit(value, name, depth + 1));
  };
  visit(structuredAnswer(reply), '', 0);
  return fields;
};

function recordedFilterRow(call: BrowserPlanCallWithSteps, position: number, ref: string, field: string, value: string): boolean {
  for (const { result } of call.results ?? []) {
    if (!record(result)) continue;
    const rows: unknown[] = [...(Array.isArray(result.data) ? result.data : []), ...actReads(result).map(read => read.data)];
    if (rows.some(item => record(item) && item.step === position && item.source_complete === true
      && Array.isArray(item.derived_from) && item.derived_from.includes(ref)
      && Array.isArray(item.value) && item.value.length === 1 && record(item.value[0])
      && Object.hasOwn(item.value[0], field) && item.value[0][field] === value)) return true;
  }
  return false;
}

type SelectedField = { table: CapturedTable; label: string; key: string; field: string; value: string };

function selectedFields(table: CapturedTable, clause: string): SelectedField[] {
  if (table.columns.length !== 2) return [];
  const fields: SelectedField[] = [];
  for (const row of table.rows) {
    for (const i of [0, 1]) {
      const label = row[i]!;
      const name = words(label);
      if (!name || !['selected', 'chosen', 'current'].some(modifier =>
        ['on', 'in', 'against', 'with', 'from'].some(link => clause.includes(' ' + modifier + ' ' + name + ' ' + link + ' ')))) continue;
      fields.push({ table, label, key: table.columns[i]!, field: table.columns[1 - i]!, value: row[1 - i]! });
    }
  }
  return fields;
}

/** Rebuild a copied predicate only when the request identifies a current field,
 * the reply cross-checks it, and the recorded tables prove both read positions. */
export function browserCopiedFilterBindings(calls: readonly BrowserPlanCallWithSteps[],
  request: string | undefined, reply: string | undefined, supplied: readonly string[]): Map<BrowserPlanCallWithSteps, Map<number, BrowserDataStep>> {
  const bindings = new Map<BrowserPlanCallWithSteps, Map<number, BrowserDataStep>>();
  if (!request || !reply) return bindings;
  const clauses = request.split(/[.!?\n]+/u).map(clause => ' ' + words(clause) + ' ')
    .filter(clause => /\b(?:cross check|match|verify|compare|look up)\b/u.test(clause));
  if (!clauses.length) return bindings;
  const replyFields = namedReplyFields(reply);
  const explicit = [request, ...supplied].map(words);
  const tables = new Map<string, CapturedTable>();
  for (const call of calls) {
    if (call.outcome !== 'done') continue;
    if (bare(call.recipe_id) === 'act-on-web-page' && Array.isArray(call.args?.steps)) {
      for (const [index, raw] of call.args.steps.entries()) {
        if (!record(raw) || raw.do !== 'data' || typeof raw.source !== 'string' || !Array.isArray(raw.pipeline)
          || raw.pipeline.length !== 1) continue;
        const target = tables.get(raw.source);
        const op: unknown = raw.pipeline[0];
        if (!target || !record(op) || op.transform !== 'filter' || op.array !== undefined || op.input !== undefined) continue;
        const condition: unknown = Array.isArray(op.conditions) ? op.conditions.length === 1 ? op.conditions[0] : undefined : op;
        if (!record(condition) || condition.operator !== 'equal' || typeof condition.field !== 'string'
          || typeof condition.value !== 'string' || !condition.value.trim() || condition.value.length > 160) continue;
        const { field, value } = condition;
        const labels = replyFields.get(value);
        if (!labels || labels.size < 2 || ![...labels].some(label => label && (' ' + words(field)).endsWith(' ' + label))
          || explicit.some(text => text.includes(words(value)))) continue;
        const column = target.columns.indexOf(field);
        if (column < 0 || target.rows.filter(row => row[column] === value).length !== 1
          || !recordedFilterRow(call, index + 1, target.ref, field, value)) continue;
        const available = [...tables.values()].filter(item => item.ref !== target.ref);
        const sources = new Map<string, SelectedField>();
        for (const clause of clauses) {
          const destination = clause.trim().split(' ').slice(-2).join(' ');
          if (!(' ' + target.title + ' ').includes(' ' + destination + ' ')) continue;
          for (const item of available.flatMap(table => selectedFields(table, clause))) {
            sources.set(JSON.stringify([item.table.ref, item.key, item.label, item.field]), item);
          }
        }
        const [source] = sources.values();
        if (sources.size !== 1 || !source || source.value !== value || !labels.has(words(source.label))) continue;
        const key = source.table.columns.indexOf(source.key);
        if (source.table.rows.filter(row => row[key] === source.label).length !== 1) continue;
        const { value: _literal, ...predicate } = condition;
        const bound = { ...predicate, value_from: { source: { data_ref: source.table.ref },
          where: [{ field: source.key, operator: 'equal', value: source.label }], field: source.field } };
        const pipeline = [Array.isArray(op.conditions) ? { ...op, conditions: [bound] } : bound];
        const parsed = parseBrowserDataStep({ ...raw, pipeline });
        if (!parsed.ok) continue;
        const positions = bindings.get(call) ?? new Map<number, BrowserDataStep>();
        positions.set(index + 1, parsed.step);
        bindings.set(call, positions);
      }
    }
    for (const table of callTables(call)) tables.set(table.ref, table);
  }
  return bindings;
}
