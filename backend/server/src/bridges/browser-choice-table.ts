import { BROWSER_TABLE_CHOICE_MAX_COMBINATIONS, isBrowserControlEvidence, type BrowserChoiceRanking, type BrowserChoiceTarget } from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { inferBrowserNumberFormat, parseBrowserNumber } from './browser-data-numeric.js';

type ChoiceValue = string | boolean;
interface NativeChoice {
  ref: string;
  kind: 'select' | 'checkbox';
  label: string;
  current: ChoiceValue | undefined;
  values: readonly ChoiceValue[];
}
interface ComparisonRow {
  values: readonly ChoiceValue[];
  rows: string[][];
}
type Selection = { choice: NativeChoice; value: ChoiceValue };

export const BROWSER_CHOICE_TABLE_TIMEOUT_MS = 30_000;
const refusal = (message: string) => new IngredientError('DOM_CHECK_FAILED', message);

function nativeChoice(view: Record<string, unknown>, target: BrowserChoiceTarget): NativeChoice {
  const evidence = view.control_evidence;
  const entries = isBrowserControlEvidence(evidence) && evidence.complete
    ? evidence.items.filter(item => item.ref === target.ref || target.selector !== undefined) : [];
  const item = entries.length === 1 ? entries[0] : undefined;
  if (!item || target.selector !== undefined && view.selector_matches !== 1 || !item.native || item.disabled) {
    throw refusal('Each comparison target must resolve to one enabled native select or checkbox in the current view');
  }
  if (item.kind === 'checkbox' && typeof item.checked === 'boolean') {
    return { ref: item.ref, kind: item.kind, label: item.label, current: item.checked, values: [false, true] };
  }
  if (item.kind === 'select' && item.value_kind === 'option_value_or_label' && item.options_complete && item.options) {
    const values = item.options.filter(option => !option.disabled).map(option => option.value);
    if (values.length && values.every((value): value is string => typeof value === 'string') && new Set(values).size === values.length) {
      return { ref: item.ref, kind: item.kind, label: item.label, current: item.options.find(option => option.selected)?.value, values };
    }
  }
  throw refusal('A comparison needs a complete set of unique enabled values for each native single-select, or a checked or unchecked native checkbox');
}

/** Visit the enabled choices in dependency order on one already observed page. A
 *  later control can depend on an earlier selection; a change in the opposite
 *  direction makes the requested ordering insufficient to prove coverage. */
export async function readBrowserChoiceTable(options: {
  choices: readonly BrowserChoiceTarget[];
  choose?: BrowserChoiceRanking;
  inspect: (target: BrowserChoiceTarget) => Promise<Record<string, unknown>>;
  fill: (target: NativeChoice, value: ChoiceValue) => Promise<void>;
  capture: () => Promise<Record<string, unknown>>;
  assertActive: () => void;
}): Promise<{
  controlLabels: string[];
  columns: string[];
  configurations: ComparisonRow[];
  busyWaits: number[];
  selected?: { index: number; values: readonly ChoiceValue[]; tied: number };
  failure?: { error: unknown };
}> {
  const configurations: ComparisonRow[] = [];
  const busyWaits: number[] = [];
  const initial: NativeChoice[] = [];
  let columns: string[] = [];
  let settled: string[][] | undefined;
  let rankColumn = -1;
  const rankPaths: Selection[][] = [];
  const readChoice = async (index: number) => {
    options.assertActive();
    const target = options.choices[index]!;
    const current = nativeChoice(await options.inspect(target), target);
    const before = initial[index];
    if (before && (before.ref !== current.ref || before.kind !== current.kind)) {
      throw refusal('A comparison control was replaced while visiting choices');
    }
    return current;
  };
  const sameDomain = (wanted: NativeChoice, current: NativeChoice) =>
    wanted.values.length === current.values.length && wanted.values.every(value => current.values.includes(value));
  const table = async (): Promise<string[][]> => {
    if (settled !== undefined) return settled;
    options.assertActive();
    const captured = await options.capture();
    const headers = captured.columns;
    const rows = captured.rows;
    if (captured.truncated !== false || captured.loading === true || captured.grid_cells !== undefined
      || !Array.isArray(headers) || !headers.length || !headers.every(cell => typeof cell === 'string')
      || !Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === headers.length
        && row.every(cell => typeof cell === 'string'))) {
      throw refusal('The comparison requires a complete table capture for each combination');
    }
    if (columns.length && (headers.length !== columns.length || headers.some((name, index) => name !== columns[index]))) {
      throw refusal('The table columns changed during comparison');
    }
    if (options.choose) {
      const column = options.choose.column;
      rankColumn = headers.indexOf(column);
      if (rankColumn < 0 || rankColumn !== headers.lastIndexOf(column) || rows.length !== 1) {
        throw refusal('Choosing a result requires one result row and a unique matching header in the comparison table');
      }
    }
    columns = headers;
    if (typeof captured.busy_wait_ms === 'number' && captured.busy_wait_ms > 0) busyWaits.push(captured.busy_wait_ms);
    settled = rows;
    return rows;
  };
  const selected: Selection[] = [];
  const applyChoice = async (current: NativeChoice, value: ChoiceValue) => {
    if (value === current.current) return;
    options.assertActive();
    await options.fill(current, value);
    settled = undefined;
  };
  const verifySelections = async () => {
    for (const [index, entry] of selected.entries()) {
      const actual = await readChoice(index);
      if (!sameDomain(entry.choice, actual) || actual.current !== entry.value) {
        throw refusal('A selected value or its enabled choices changed during comparison. List the controls that affect others first');
      }
    }
  };
  const visit = async (depth: number): Promise<void> => {
    if (depth === options.choices.length) {
      await verifySelections();
      const rows = await table();
      await verifySelections();
      configurations.push({ values: selected.map(entry => entry.value), rows });
      if (options.choose) rankPaths.push([...selected]);
      return;
    }
    // Resolve dependent values only after the table's existing readiness
    // check has seen the last write settle. Reuse the capture if no choice changes.
    if (depth > 0) await table();
    const choice = await readChoice(depth);
    for (const value of choice.values) {
      if (configurations.length === BROWSER_TABLE_CHOICE_MAX_COMBINATIONS) {
        throw refusal(`The comparison reached its ${BROWSER_TABLE_CHOICE_MAX_COMBINATIONS}-combination bound`);
      }
      const current = await readChoice(depth);
      if (!sameDomain(choice, current)) throw refusal('Enabled choices changed during the comparison');
      await applyChoice(current, value);
      selected.push({ choice, value });
      await visit(depth + 1);
      selected.pop();
    }
  };
  const chooseResult = async (ranking: BrowserChoiceRanking) => {
    const labels = configurations.map(configuration => configuration.rows[0]![rankColumn]!);
    const format = ranking.format ?? inferBrowserNumberFormat(labels);
    const scores = format ? labels.map(label => parseBrowserNumber(label, format)) : [];
    if (!scores.length || !scores.every((score): score is number => score !== undefined)) {
      throw refusal('The comparison column has missing, incompatible or ambiguous numbers. Supply a matching numeric format before selecting a result');
    }
    const extreme = ranking.order === 'min' ? Math.min(...scores) : Math.max(...scores);
    const index = scores.indexOf(extreme);
    const result = configurations[index]!;
    for (const [depth, entry] of rankPaths[index]!.entries()) {
      if (depth > 0) await table();
      const current = await readChoice(depth);
      if (!sameDomain(entry.choice, current)) throw refusal('Enabled choices changed before the comparison result could be selected');
      await applyChoice(current, entry.value);
      selected.push(entry);
    }
    await verifySelections();
    settled = undefined;
    const confirmed = await table();
    await verifySelections();
    if (confirmed[0]!.some((cell, column) => cell !== result.rows[0]![column])) {
      throw refusal('The selected combination no longer shows the same result row');
    }
    return { index, values: result.values, tied: scores.filter(score => score === extreme).length };
  };
  try {
    for (let index = 0; index < options.choices.length; index += 1) initial.push(await readChoice(index));
    if (new Set(initial.map(choice => choice.ref)).size !== initial.length) {
      throw refusal('Comparison targets resolve to the same native control');
    }
    await table();
    await visit(0);
    const chosen = options.choose ? await chooseResult(options.choose) : undefined;
    return { controlLabels: initial.map(choice => choice.label), columns, configurations, busyWaits,
      ...(chosen ? { selected: chosen } : {}) };
  } catch (error) {
    return { controlLabels: initial.map(choice => choice.label), columns, configurations, busyWaits, failure: { error } };
  }
}
