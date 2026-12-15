import { AsyncLocalStorage } from 'node:async_hooks';
import { BROWSER_DATA_REF, BRIDGE_TEXT_MAX_CHARS, isBrowserJsonRowKey, parseBrowserActSteps, readBrowserFailure,
  type BrowserDataOperation, type BrowserDataStep, type BrowserJsonDecisionCoverage, type BrowserJsonRowGroup, type ChatPriorToolCall } from '@recued/contracts';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { browserFormSourceRows, isBrowserJsonRowInput, namedJsonRowIssues, preparedJsonNamedGroupMismatch, sourceGroupColumns,
  type BrowserJsonRowInput } from './browser-json-rows.js';
import { capturedBrowserMatchPlan, type BrowserTableEvidence } from './browser-table-inputs.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const act = /^(?:recued-core|kitchen)\/act-on-web-page$/u;
const identity = (value: unknown): string => JSON.stringify(value);
const coverageScope = new AsyncLocalStorage<BrowserFormCoverageScope | undefined>();
const INCOMPLETE_REASON = 'coverage-incomplete';
const NO_MATCH_REASON = 'no-independent-match';

export const requestsBrowserDecisionCoverage = (request: string): boolean => request.length <= 3_000
  && /\b(?:account for|cover|evaluate|reconcile)\s+(?:all|every)\s+in-scope\s+(?:candidates?|records?|entries|items|matches|keys)\b/iu.test(request);

interface VerifiedRows {
  group: BrowserJsonRowGroup;
  decision: BrowserJsonRowGroup;
  statusColumn: string;
  observed: NonNullable<BrowserTableEvidence['input']['rows_by_key']>;
}

interface CoverageReason {
  decision: BrowserJsonRowGroup;
  source: BrowserJsonRowGroup;
  status: number;
  reason: number;
  address: number;
  result: number;
  blocked: string;
  blockedLabel: string;
  anchorIndex: number;
  anchorOnly: ReadonlySet<string>;
}

interface BrowserFormCoverageScope {
  page: string;
  ref: string;
  group: string;
  keyColumns: string[];
  expected: string[][];
  decisionStep: BrowserDataStep;
  captureRefs: string[];
  sources: Array<{ url: string; prefix: string; title: string }>;
  unavailable: BrowserTableEvidence['blocked_after_tables'];
  sourceRows: Array<{ url: string; expected: number }>;
  sourcePlan?: { group: BrowserJsonRowGroup; rows: number; step: BrowserDataStep };
  verified?: VerifiedRows;
  reason?: CoverageReason;
  contract: BrowserJsonRowInput;
}

export const withBrowserFormCoverage = <T>(scope: BrowserFormCoverageScope | undefined, execute: () => T): T =>
  coverageScope.run(scope, execute);
export const currentBrowserFormCoverage = () => coverageScope.getStore();

/** A named scope is usable only when it identifies values in exactly one
 * requested key column. An ambiguous phrase cannot establish extra obligations. */
function requestedScope(request: string, keys: readonly string[], rows: ReadonlyArray<readonly string[]>) {
  const scopes = request.split(/(?<=[.!?])\s+|\r?\n/u).flatMap(line => {
    const match = /^\s*(?:please\s+)?(?:find|list|review|evaluate)\s+(?:[\p{L}\p{N}-]+\s+){1,6}(?:at|for)\s+([^.!?\n]+)[.!]?\s*$/iu.exec(line);
    return match ? [match[1]!] : [];
  });
  const [scope, other] = scopes;
  if (!scope || other) return;
  const values = scope.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).map(value => value.trim().toLowerCase());
  if (values.length > 8 || new Set(values).size !== values.length || values.some(value => !value || value.length > 80)) return;
  const columns = keys.flatMap((column, position) => {
    const candidates = [...new Set(rows.map(row => row[position]!))];
    const observed = values.map(value => candidates.filter(candidate => candidate.toLowerCase() === value));
    return observed.every(options => options.length === 1) ? [{ column, position, values: observed.map(options => options[0]!) }] : [];
  });
  if (columns.length === 1) return columns[0];
}

/** Tie a result array to decisions only when the user asks for a verified
 * subset and the destination explicitly names the result and decision labels. */
function verifiedRows(request: string, contract: BrowserJsonRowInput, decision: BrowserJsonRowGroup,
  keys: readonly string[], observed: VerifiedRows['observed']): VerifiedRows | undefined {
  if (!/\bkeep only [^.!?\n]{1,120}\b(?:confirmed|listed|marked|shown|verified)\b/iu.test(request)) return;
  const values = decision.decision_values;
  if (!values?.includes('included') || !values.includes('excluded')
    || !values.every(value => ['included', 'excluded', 'unresolved'].includes(value))) return;
  const [statusColumn, otherStatus] = decision.columns.filter(column => /^decision$/iu.test(column));
  if (!statusColumn || otherStatus) return;
  const [group, otherGroup] = contract.named_arrays?.filter(group => /^(?:verified|included)$/iu.test(group.key)
    && group.key !== decision.key && !group.source_coverage && keys.every(key => group.columns.includes(key))) ?? [];
  if (group && !otherGroup && group.columns.every(column => decision.columns.includes(column) || observed.columns.includes(column))) {
    return { group, decision, statusColumn, observed };
  }
}

/** An unresolved anchor-only row can explain incomplete coverage when the
 * request, the form's labels and the observed source boundary agree. */
function scopedCoverageReason(request: string, evidence: BrowserTableEvidence, decision: BrowserJsonRowGroup,
  source: BrowserJsonRowGroup | undefined): CoverageReason | undefined {
  if (!source?.source_coverage?.include_all_rows || !evidence.ledger
    || !decision.decision_values?.includes('unresolved') || !decision.reason_values?.includes(INCOMPLETE_REASON)
    || !decision.reason_values.includes(NO_MATCH_REASON)
    || !/\b(?:if|when) (?:a|an|any) (?:independent )?(?:source|search) is incomplete,\s*(?:leave|mark|keep) (?:an? |any )?anchor-only [\p{L}-]+ unresolved\b/iu.test(request)) return;
  const capture = [...request.matchAll(/\buse\s+([^.!?\n]{1,80}?)\s+as the (?:starting|anchor)\s+(?:list|table|source)\b/giu)];
  if (capture.length !== 1) return;
  const named = capture[0]![1]!.trim().toLowerCase();
  const [anchor, another] = evidence.ledger.tables.filter(table => table.title.trim().toLowerCase() === named);
  if (!anchor || another) return;
  const captures = evidence.input.captures;
  const anchorIndex = captures.findIndex(table => table.url === anchor.url);
  const blocked = evidence.ledger.blocked.find(entry => entry.source_url !== anchor.url
    && captures.some(table => table.url === entry.source_url));
  const layout = sourceGroupColumns(source);
  const status = decision.columns.flatMap((column, i) => /^decision$/iu.test(column) ? [i] : []);
  const reason = decision.columns.flatMap((column, i) => /^reason$/iu.test(column) ? [i] : []);
  if (anchorIndex === -1 || !blocked || !layout || status.length !== 1 || reason.length !== 1) return;
  const anchorOnly = new Set(evidence.input.rows_by_key!.rows
    .filter(row => row.by_capture.every((rows, i) => rows.length === (i === anchorIndex ? 1 : 0)))
    .map(row => identity(row.key)));
  return { decision, source, status: status[0]!, reason: reason[0]!, address: layout.address, result: layout.result,
    blocked: blocked.url, blockedLabel: source.source_coverage.blocked, anchorIndex, anchorOnly };
}

export function browserFormCoverageScope(request: string, evidence: BrowserTableEvidence | undefined,
  context: Record<string, unknown> | undefined): BrowserFormCoverageScope | undefined {
  if (!evidence?.ledger || !requestsBrowserDecisionCoverage(request) || !Array.isArray(context?.pages)) return;
  const destinations: unknown[] = context.pages.filter((item: unknown) => object(item) && item.requested_json_destination === true);
  const destination = destinations[0];
  if (destinations.length !== 1 || !object(destination) || typeof destination.page !== 'string'
    || !isBrowserJsonRowInput(destination.json_row_input) || !destination.json_row_input.required_all) return;
  const { input, ledger } = evidence;
  const keys = input.requested_match_columns, rows = input.rows_by_key?.rows, keySet = input.captured_key_set?.step;
  if (!keys || !rows || !keySet || rows.some(item => item.by_capture.some(matches => matches.length > 1))) return;
  const groups = destination.json_row_input.named_arrays?.filter(group => keys.every(key => group.columns.includes(key))
    && group.columns.some(name => /^decision$/iu.test(name))) ?? [];
  if (groups.length !== 1) return;
  const observedKeys = rows.map(row => row.key);
  const selection = requestedScope(request, keys, observedKeys);
  if (!selection) return;
  const expected = observedKeys.filter(key => selection.values.includes(key[selection.position]!));
  if (!expected.length || expected.length > 64) return;
  const scopedKeys: BrowserDataStep = { ...keySet, pipeline: [
    ...(keySet.pipeline ?? []),
    { transform: 'filter', mode: 'any', conditions: selection.values.map(value => ({ field: selection.column, operator: 'equal', value })) },
  ] };
  const plan = capturedBrowserMatchPlan(input.captures, scopedKeys, keys);
  if (!plan) return;
  const contract = destination.json_row_input;
  const [sourceGroup, otherSourceGroup] = contract.named_arrays?.filter(group => group.source_coverage?.include_all_rows) ?? [];
  const sourcePlan = sourceGroup && !otherSourceGroup ? browserFormSourceRows(sourceGroup, ledger) : undefined;
  const labels = new Map(ledger.tables.map(table => [table.url, table.title]));
  return { page: destination.page, ref: contract.ref, group: groups[0]!.key, keyColumns: keys, expected, contract,
    verified: verifiedRows(request, contract, groups[0]!, keys, input.rows_by_key!),
    reason: scopedCoverageReason(request, evidence, groups[0]!, sourcePlan ? sourceGroup : undefined),
    ...(sourceGroup && sourcePlan ? { sourcePlan: { group: sourceGroup, ...sourcePlan } } : {}),
    decisionStep: plan.step, captureRefs: input.captures.map(capture => capture.data_ref),
    sources: plan.sources.map(source => ({ ...source, title: labels.get(source.url) ?? source.url })),
    unavailable: ledger.blocked, sourceRows: [
      ...ledger.tables.map(table => ({ url: table.url, expected: Math.max(1, table.rows) })),
      ...ledger.blocked.map(entry => ({ url: entry.url, expected: 1 })),
    ] };
}

/** Read only the response columns needed for the check. Ordinary row-shape
 * validation remains responsible for malformed or ambiguous drafts. */
function draftKeys(group: BrowserJsonRowGroup, rows: unknown, columns: readonly string[]): string[][] | undefined {
  if (!Array.isArray(rows) || rows.length > 1_000) return;
  const positions = columns.map(column => group.columns.indexOf(column));
  if (positions.includes(-1)) return;
  const list: string[][] = [];
  for (const row of rows) {
    const key = Array.isArray(row) ? positions.map(position => row[position]) : object(row)
      ? columns.map(column => Object.hasOwn(row, column) ? row[column] : undefined) : undefined;
    if (!key?.every((value): value is string => typeof value === 'string')) return;
    list.push(key);
  }
  return list;
}

/** Decisions own the membership. For a result column absent from the
 * decisions, require agreement among captured rows for that compound key. */
function verifiedReplacement(plan: VerifiedRows, keys: readonly string[], draft: Record<string, unknown>) {
  // The caller has checked the decision row shape and exact scoped keys.
  const decisions = draft[plan.decision.key] as string[][];
  const status = plan.decision.columns.indexOf(plan.statusColumn);
  if (decisions.some(row => !plan.decision.decision_values!.includes(row[status]!))) return;
  const keyPositions = keys.map(key => plan.decision.columns.indexOf(key));
  const rows = new Map(plan.observed.rows.map(row => [identity(row.key), row.by_capture]));
  const expected: string[][] = [];
  for (const row of decisions) {
    if (row[status] !== 'included') continue;
    const matches = rows.get(identity(keyPositions.map(position => row[position])))?.flat();
    if (!matches?.length) return;
    const verified: string[] = [];
    for (const column of plan.group.columns) {
      const position = plan.decision.columns.indexOf(column);
      if (position !== -1) {
        verified.push(row[position]!);
        continue;
      }
      const values = new Set(matches.map(cells => cells[plan.observed.columns.indexOf(column)]).filter(Boolean));
      const [value] = values;
      if (values.size !== 1 || value === undefined) return;
      verified.push(value);
    }
    expected.push(verified);
  }
  const actual = draft[plan.group.key];
  if (Array.isArray(actual) && actual.length === expected.length) {
    const present = new Set(actual.map(identity));
    if (expected.every(row => present.has(identity(row)))) return;
  }
  return { group: plan.group.key, expected: expected.length };
}

function coverageReasonCount(rule: CoverageReason, draft: Record<string, unknown>, keys: readonly string[][]): number {
  const evidence = draft[rule.source.key] as string[][];
  if (!evidence.some(row => row[rule.address] === rule.blocked && row[rule.result] === rule.blockedLabel)) return 0;
  const decisions = draft[rule.decision.key] as string[][];
  return decisions.filter((row, i) => row[rule.status] === 'unresolved' && row[rule.reason] === NO_MATCH_REASON
    && rule.anchorOnly.has(identity(keys[i]))).length;
}

export function checkBrowserDecisionCoverage(scope: BrowserFormCoverageScope, text: unknown, contract: BrowserJsonRowInput): BrowserJsonDecisionCoverage | undefined {
  if (typeof text !== 'string' || text.length > BRIDGE_TEXT_MAX_CHARS || !contract.required_all) return;
  let draft: unknown;
  try { draft = JSON.parse(text); } catch { return; }
  const decision = contract.named_arrays?.find(group => group.key === scope.group && group.columns.some(name => /^decision$/iu.test(name)));
  if (!decision || !object(draft)) return;
  const keys = draftKeys(decision, draft[decision.key], scope.keyColumns);
  if (!keys) return;
  const present = new Set(keys.map(identity));
  const keep = new Set(scope.expected.map(identity));
  const missing_keys = scope.expected.filter(key => !present.has(identity(key))).slice(0, 6);
  const unexpected_key_count = keys.filter(key => !keep.has(identity(key))).length;
  const repeated_key_count = keys.length - present.size;
  const sourceGroups = contract.named_arrays?.filter(group => group.source_coverage?.include_all_rows) ?? [];
  const source = sourceGroups.length === 1 ? sourceGroups[0] : undefined;
  const urlColumns = source?.columns.filter(column => /^(?:url|page url|reached url|source url)$/iu.test(column)) ?? [];
  const urls = source && urlColumns.length === 1 ? draftKeys(source, draft[source.key], urlColumns) : undefined;
  const expectedUrls = new Set(scope.sourceRows.map(row => row.url));
  const source_counts = urls?.every(([url]) => expectedUrls.has(url!))
    ? scope.sourceRows.map(row => ({ ...row, actual: urls.filter(([url]) => url === row.url).length })).filter(row => row.actual !== row.expected)
    : [];
  const keysDiffer = missing_keys.length || unexpected_key_count || repeated_key_count;
  const repairable = (group: BrowserJsonRowGroup) => identity(contract.named_arrays) === identity(scope.contract.named_arrays)
    && !preparedJsonNamedGroupMismatch(text, contract)
    && !namedJsonRowIssues(draft, contract.named_arrays!.filter(other => other.key !== group.key)).length;
  const sourceReplacement = !keysDiffer && source_counts.length && source && source.key === scope.sourcePlan?.group.key
    && repairable(source) ? source.key : undefined;
  const reason = scope.reason;
  const reasonReplacement = reason && !keysDiffer && !source_counts.length && repairable(decision)
    && !namedJsonRowIssues(draft, [decision]).length && urls?.every(([url]) => expectedUrls.has(url!))
    ? coverageReasonCount(reason, draft, keys) : 0;
  const verified = scope.verified;
  const replacement = !keysDiffer && !source_counts.length && verified && repairable(verified.group)
    ? verifiedReplacement(verified, scope.keyColumns, draft) : undefined;
  if (keysDiffer || source_counts.length || reasonReplacement || replacement) return { group: scope.group,
    key_columns: scope.keyColumns, expected_keys: scope.expected.length, missing_keys,
    ...(unexpected_key_count ? { unexpected_key_count } : {}),
    ...(repeated_key_count ? { repeated_key_count } : {}),
    ...(sourceReplacement ? { source_replacement: sourceReplacement } : {}),
    ...(source_counts.length ? { source_counts } : {}),
    ...(reasonReplacement ? { reason_replacement: reasonReplacement } : {}),
    ...(replacement ? { verified_replacement: replacement } : {}) };
}

function rejectedCoverage(call: ChatPriorToolCall | undefined, scope: BrowserFormCoverageScope) {
  const run = call?.result;
  if (!call || call.status !== 'ok' || call.tier !== 2 || !act.test(call.tool_name)
    || !object(run) || run.recipe_id !== 'act-on-web-page' || run.success !== false
    || !Array.isArray(run.errors) || run.errors.length !== 1) return;
  const [error] = run.errors;
  if (!object(error) || !object(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const failure = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } });
  const draft = failure?.details.json_row_mismatch;
  if (draft?.page === scope.page && draft.ref === scope.ref && draft.coverage?.group === scope.group
    && failure?.details.batch_progress?.effects.length === 0 && draft.coverage.expected_keys === scope.expected.length
    && identity(draft.coverage.key_columns) === identity(scope.keyColumns)) {
    return { tool: call.tool_name, coverage: draft.coverage, field: { page: draft.page, ref: draft.ref }, rejected: draft.source,
      sourceKind: draft.source_kind };
  }
}

type CoverageRefusal = NonNullable<ReturnType<typeof rejectedCoverage>>;

const itemProperty = (key: string) => 'item[' + JSON.stringify(key) + ']';
const itemCell = (index: number) => 'item[' + index + ']';
const expression = (code: string) => '{{' + code + '}}';

function replaceFormArray(scope: BrowserFormCoverageScope, refusal: CoverageRefusal, group: string,
  steps: readonly BrowserDataStep[], operations: readonly BrowserDataOperation[], replacement: string): BrowserDataStep[] {
  const others = scope.contract.named_arrays!.filter(other => other.key !== group);
  const input = refusal.sourceKind === 'object' ? '$input' : '$draft';
  return [...steps, { do: 'data', source: refusal.rejected, pipeline: [
    ...(refusal.sourceKind === 'object' ? [] : [{ transform: 'json_parse' as const, id: 'draft' }]),
    ...others.map((other, i) => ({ transform: 'project' as const, object: input,
      expression: expression(itemProperty(other.key)), id: 'form_group_' + (i + 1) })),
    ...operations,
    { transform: 'json_stringify', input: {
      ...Object.fromEntries(others.map((other, i) => [other.key, '$form_group_' + (i + 1)])),
      [group]: replacement,
    } },
  ] }];
}

/** The recipe recomputes the same relation from its fresh captures. An absent
 * or conflicting value becomes null so the destination's text shape check stops filling. */
function verifiedRepairSteps(scope: BrowserFormCoverageScope, refusal: CoverageRefusal, plan: VerifiedRows) {
  const { decision, statusColumn, group } = plan;
  const otherGroups = scope.contract.named_arrays!.filter(other => other.key !== group.key);
  const decisionRows = '$form_group_' + (otherGroups.findIndex(other => other.key === decision.key) + 1);
  const columnValues: string[] = [];
  const match = 'lookup($verified_matches, ' + identity(scope.keyColumns) + ', ['
    + scope.keyColumns.map(itemProperty).join(', ') + '])';
  const positions = group.columns.map(column => {
    if (decision.columns.includes(column)) return [columnValues.push(expression(itemProperty(column))) - 1];
    return scope.sources.map(source => columnValues.push(expression(match + '[' + identity(source.prefix + column) + '] ?? ""')) - 1);
  });
  const resolved = positions.map(cells => {
    const candidates = cells.map(itemCell);
    return expression(candidates.length === 1 ? candidates[0]! : candidates.join(' || ') + ' || null');
  });
  const output = positions.map((cells, i) => {
    const selected = itemCell(columnValues.length + i);
    if (cells.length === 1) return expression(selected);
    const agree = cells.map(index => {
      const cell = itemCell(index);
      return '(' + cell + ' === "" || ' + cell + ' === ' + selected + ')';
    }).join(' && ');
    return expression(agree + ' ? ' + selected + ' : null');
  });
  const steps = group.columns.every(column => decision.columns.includes(column)) ? []
    : [{ ...scope.decisionStep, as: 'verified_matches' }];
  const repair = replaceFormArray(scope, refusal, group.key, steps, [
    { transform: 'map', array: decisionRows, id: 'decision_records',
      expression: Object.fromEntries(decision.columns.map((column, i) => [column, expression(itemCell(i))])) },
    { transform: 'filter', array: '$decision_records', id: 'included_decisions',
      conditions: [{ field: statusColumn, operator: 'equal', value: 'included' }] },
    { transform: 'map', array: '$included_decisions', id: 'verified_values', expression: columnValues },
    { transform: 'map', array: '$verified_values', id: 'verified_candidates',
      expression: [...columnValues.map((_, i) => expression(itemCell(i))), ...resolved] },
    { transform: 'map', array: '$verified_candidates', id: 'verified_rows', expression: output },
  ], '$verified_rows');
  const parsed = parseBrowserActSteps(repair);
  if (parsed.ok && parsed.steps.every(step => step.do === 'data')) return parsed.steps;
}

/** Recheck membership and the reported access boundary when a recipe prepares these rows again. */
function reasonRepairSteps(scope: BrowserFormCoverageScope, refusal: CoverageRefusal, rule: CoverageReason) {
  const { decision, source } = rule;
  const sourceGroup = scope.contract.named_arrays!.filter(group => group.key !== decision.key)
    .findIndex(group => group.key === source.key) + 1;
  const input = refusal.sourceKind === 'object' ? '$input' : '$draft';
  const membership = scope.sources.map(({ prefix }, i) => {
    const value = itemProperty(prefix + scope.keyColumns[0]!);
    return i === rule.anchorIndex ? value : value + ' === ""';
  }).join(' && ');
  const matches: BrowserDataStep = { ...scope.decisionStep, as: 'coverage_matches', pipeline: [
    ...(scope.decisionStep.pipeline ?? []),
    { transform: 'map', expression: [
      ...scope.keyColumns.map(column => expression(itemProperty(column))),
      expression(membership + ' ? true : false'),
    ] },
  ] };
  const columns = decision.columns.map((_, i) => expression(itemCell(i)));
  const keyPositions = scope.keyColumns.map(column => itemCell(decision.columns.indexOf(column)));
  const positions = scope.keyColumns.map((_, i) => i);
  const anchorOnly = 'lookup($coverage_matches, ' + identity(positions) + ', [' + keyPositions.join(', ') + '])[' + positions.length + ']';
  const selectedUrl = itemCell(decision.columns.length);
  const blocked = 'lookup($blocked_source_rows, ' + rule.address + ', ' + selectedUrl + ')[' + rule.result + '] === ' + identity(rule.blockedLabel);
  const reason = itemCell(rule.reason);
  const condition = [itemCell(rule.status) + ' === "unresolved"', reason + ' === ' + identity(NO_MATCH_REASON), anchorOnly, blocked].join(' && ');
  const fixed = [...columns];
  fixed[rule.reason] = expression(condition + ' ? ' + identity(INCOMPLETE_REASON) + ' : ' + reason);
  const steps = replaceFormArray(scope, refusal, decision.key, [matches], [
    { transform: 'project', object: input, expression: expression(itemProperty(decision.key)), id: 'decision_rows' },
    { transform: 'filter', array: '$form_group_' + sourceGroup, id: 'blocked_source_rows',
      field: String(rule.address), operator: 'equal', value: rule.blocked },
    { transform: 'map', array: '$decision_rows', id: 'decision_inputs', expression: [...columns, rule.blocked] },
    { transform: 'map', array: '$decision_inputs', id: 'repaired_decisions', expression: fixed },
  ], '$repaired_decisions');
  const parsed = parseBrowserActSteps(steps);
  if (parsed.ok && parsed.steps.every(step => step.do === 'data')) return parsed.steps;
}

function checkedWork(scope: BrowserFormCoverageScope, refusal: CoverageRefusal) {
  const source = scope.sourcePlan;
  const verified = scope.verified && refusal.coverage.verified_replacement?.group === scope.verified.group.key
    ? scope.verified : undefined;
  if (source && refusal.coverage.source_replacement === source.group.key) {
    const steps = replaceFormArray(scope, refusal, source.group.key, [source.step], [], '$source_evidence');
    if (parseBrowserActSteps(steps).ok) return { kind: 'sources' as const, steps };
  }
  if (scope.reason && refusal.coverage.reason_replacement) {
    const steps = reasonRepairSteps(scope, refusal, scope.reason);
    const draft = steps?.at(-1);
    if (steps && draft) {
      if (verified) {
        const draftName = 'reason_corrected_draft';
        const subset = verifiedRepairSteps(scope, { ...refusal, rejected: '$' + draftName, sourceKind: undefined }, verified);
        if (subset) return { kind: 'form' as const, steps: [...steps.slice(0, -1), { ...draft, as: draftName }, ...subset] };
      }
      return { kind: 'reasons' as const, steps };
    }
  }
  if (verified) {
    const steps = verifiedRepairSteps(scope, refusal, verified);
    if (steps) return { kind: 'verified' as const, steps };
  }
  return { kind: 'decisions' as const, steps: source ? [scope.decisionStep, source.step] : [scope.decisionStep] };
}

export function browserFormCoverageRecovery(scope: BrowserFormCoverageScope | undefined, calls: readonly ChatPriorToolCall[]) {
  if (!scope) return;
  const last = calls.at(-1);
  const rejected = rejectedCoverage(last, scope);
  const facts = { key_count: scope.expected.length, keys: scope.keyColumns, sources: scope.sources, unavailable: scope.unavailable };
  if (rejected) {
    const work = checkedWork(scope, rejected);
    const state = { sources: 'scoped_sources_needed', verified: 'scoped_verified_needed',
      decisions: 'scoped_decisions_needed', reasons: 'scoped_reasons_needed', form: 'scoped_form_needed' } as const;
    const notes = {
      sources: 'The fill stopped before typing. The checked data call replaces the source array with the observed source rows and leaves the other arrays intact.',
      verified: 'The fill stopped before typing. The checked data call derives verified rows from the included decisions and the captured source values.',
      reasons: 'The fill stopped before typing. The checked data call corrects the reason for unresolved anchor-only rows when an independent source is incomplete.',
      form: 'The fill stopped before typing. The checked data call corrects the coverage reason and derives verified rows from the included decisions and captured source values.',
      decisions: 'The fill stopped before typing. The checked data call matches the requested keys across the captured sources. Apply the user’s decision rules to those results.',
    };
    return { state: state[work.kind], ...facts, coverage: rejected.coverage, field: rejected.field, source: rejected.rejected,
      next_call: { tool: rejected.tool, args: { steps: work.steps } }, note: notes[work.kind] };
  }
  const previous = rejectedCoverage(calls.at(-2), scope);
  if (!previous || !last || last.tool_name !== previous.tool || last.status !== 'ok' || !object(last.args)
    || !object(last.result) || last.result.recipe_id !== 'act-on-web-page' || last.result.success !== true || !object(last.result.output)
    || !Array.isArray(last.result.output.render)) return;
  const plan = parseBrowserActSteps(last.args.steps);
  const { kind, steps } = checkedWork(scope, previous);
  if (!plan.ok || canonicalJSONStringify(plan.steps) !== canonicalJSONStringify(steps)) return;
  const [section, other] = last.result.output.render.filter(item => object(item) && item.type === 'json');
  if (other || !object(section?.data) || !Array.isArray(section.data.data)) return;
  const rows: unknown[] = section.data.data;
  const result = (step: number, kind: 'array' | 'string', count?: number) => {
    const value = rows.find(row => object(row) && row.step === step);
    if (object(value) && value.kind === kind && value.source_complete === true && value.row_count === count
      && typeof value.data_ref === 'string' && BROWSER_DATA_REF.test(value.data_ref)) return value.data_ref;
  };
  const sourcePlan = scope.sourcePlan;
  const common: typeof facts & Pick<CoverageRefusal, 'coverage' | 'field'> & { next_call?: never } = {
    ...facts, coverage: previous.coverage, field: previous.field,
  };
  if (kind === 'sources' && sourcePlan) {
    const source_data_ref = result(1, 'array', sourcePlan.rows), data_ref = result(2, 'string');
    if (source_data_ref && data_ref) return { state: 'scoped_sources_ready' as const, ...common,
      source_data_ref, data_ref, group: sourcePlan.group.key,
      note: 'The retained draft now has the captured source rows. Review the draft and use its data_ref to fill the same field.' };
  }
  if (kind === 'verified' && scope.verified) {
    const data_ref = result(steps.length, 'string');
    if (data_ref) return { state: 'scoped_verified_ready' as const, ...common, data_ref, group: scope.verified.group.key,
      note: 'The retained draft now contains the verified rows from the included decisions. Use this data_ref to fill the same field and complete delivery.' };
  }
  if (kind === 'reasons') {
    const data_ref = result(steps.length, 'string');
    if (data_ref) return { state: 'scoped_reasons_ready' as const, ...common, data_ref, group: scope.group,
      note: 'Use the retained draft with the corrected coverage reason to fill the same field and complete delivery.' };
  }
  if (kind === 'form') {
    const data_ref = result(steps.length, 'string');
    if (data_ref) return { state: 'scoped_form_ready' as const, ...common, data_ref,
      note: 'Use the retained draft with the corrected coverage reason and verified rows to fill the same field and complete delivery.' };
  }
  if (kind === 'decisions') {
    const data_ref = result(1, 'array', scope.expected.length);
    const source_data_ref = sourcePlan ? result(2, 'array', sourcePlan.rows) : undefined;
    if (data_ref && (!sourcePlan || source_data_ref)) return { state: 'scoped_decisions_ready' as const, ...common, data_ref,
      ...(source_data_ref && sourcePlan ? { source_data_ref, source_group: sourcePlan.group.key } : {}),
      note: 'Use these matched rows for the decisions and derive verified rows from included decisions. The source_data_ref, when present, contains the complete observed source array.' };
  }
}

/** Keep the progress and refusal in the packet without repeating the failed program. */
export function projectBrowserCoverageRefusal(call: ChatPriorToolCall, scope: BrowserFormCoverageScope | undefined): ChatPriorToolCall {
  if (!scope || !rejectedCoverage(call, scope) || !object(call.result)) return call;
  const { steps: _steps, browser_guidance: _guidance, ...result } = call.result;
  return { ...call, args: {}, result: { ...result, browser_attention: {
    kind: 'scoped_form_refusal',
    note: 'The draft stopped before typing. Continue from the checked form recovery.',
  } } };
}
