import { BROWSER_DATA_REF, isBrowserDataRanking, isBrowserInteractionTargets, isBrowserReadState, parseBrowserActSteps,
  type AIOutput, type BrowserDataStep, type ChatPriorToolCall, type ToolCall } from '@recued/contracts';
import { inferBrowserNumberFormat, parseBrowserNumber } from './bridges/browser-number-format.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const dataRef = (value: unknown): value is string => typeof value === 'string' && BROWSER_DATA_REF.test(value);
const actRecipe = /^(?:recued-core|kitchen)\/act-on-web-page$/u;
const categories = ['eligible', 'ineligible', 'unverified'];
const assessment = 'assessed_documents';

const comparisonClause = (request: string) => {
  const text = request.replace(/https?:\/\/[^\s<>]+/giu, '');
  if (!/\b(?:eligible|eligibility|exclude|whose|qualif(?:y|ies))\b/iu.test(text)) return;
  return /\b(?:choose|select|pick|find|identify|determine|which)\b[^.!?\r\n]{0,160}?\b(cheapest|lowest|highest|least expensive|most expensive|earliest|latest|best|fastest)\s+([^.!?\r\n]{1,240})/iu.exec(text);
};
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const labelsIn = (request: string) => {
  const declaration = /\b(?:verdicts|categories|labels)\s+use\s+([^.!?\r\n]{1,240})/iu.exec(request)?.[1];
  const labels = declaration?.split(/\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/iu)
    .map(label => label.trim().replace(/^["'“]|["'”]$/gu, ''));
  return labels && labels.length >= 2 && labels.length <= 12 && labels.includes('eligible')
    && labels.every(label => /^[\p{L}][\p{L}\p{N} -]{0,39}$/u.test(label)) && new Set(labels).size === labels.length
    ? labels : categories;
};

const completeRead = (state: unknown) => isBrowserReadState(state) && state.source === 'bridge_read'
  && state.loading === false && state.complete && !state.truncated && (state.document_response_status ?? 200) < 400
  ? state : undefined;

const parts = (call: ChatPriorToolCall) => {
  const run = call.result;
  if (call.tier !== 2 || call.status !== 'ok' || !actRecipe.test(call.tool_name) || !record(run)
    || run.recipe_id !== 'act-on-web-page' || run.success !== true || !record(run.output) || !Array.isArray(run.output.render)) return [];
  return run.output.render.flatMap(section => record(section) && section.type === 'json' && record(section.data) ? [section.data] : []);
};

const tabReads = (result: Record<string, unknown>) => (Array.isArray(result.tabs) ? result.tabs : []).flatMap(tab =>
  record(tab) && typeof tab.page === 'string' && typeof tab.url === 'string' && Array.isArray(tab.reads)
    ? tab.reads.flatMap(read => record(read) ? [{ page: tab.page as string, url: tab.url as string, read }] : []) : []);

interface Candidate { address_index: number; page: string; url: string; table: string; links: string[] }
interface Group { ref: string; candidates: Candidate[] }

const assessedResult = (result: Record<string, unknown>, group: Group): Record<string, unknown> | undefined => {
  if (!Array.isArray(result.data)) return;
  const [prepared, assessed] = result.data;
  if (!record(prepared) || !record(assessed) || !dataRef(prepared.data_ref) || !dataRef(assessed.data_ref)
    || !record(prepared.input_source) || prepared.input_source.data_ref !== group.ref
    || !record(assessed.input_source) || assessed.input_source.data_ref !== prepared.data_ref
    || !record(assessed.classification) || assessed.classification.field !== 'eligibility'
    || assessed.source_complete !== true || assessed.row_count !== group.candidates.length) return;
  return assessed;
};

/** Offer a link only when the request names the action and each eligible
 * document displayed that exact option-specific link once. The Act call
 * resolves the retained source document and matches the label afresh. */
function observedOptionLink(group: Group, eligible: readonly Record<string, unknown>[], option: string, request: string) {
  const openings = new Set([...request.matchAll(/(?:^|[.!?\n]\s*|\bthen\s+|\band\s+)(?:open|click|follow)\s+(?:(?:the|its)\s+)?["'“‘]?([\p{L}\p{N}]+)/giu)]
    .map(match => match[1]!.toLowerCase()));
  if (!openings.size) return;
  const optionWords = words(option).join(' ');
  const labels = eligible.map(row => group.candidates.find(candidate => candidate.page === row.page)?.links ?? []);
  const options = labels[0]?.filter(label => {
    const labelWords = words(label);
    return openings.has(labelWords[0] ?? '') && ` ${labelWords.join(' ')} `.includes(` ${optionWords} `)
      && labels.every(links => links.filter(seen => seen === label).length === 1);
  });
  if (options?.length === 1) return options[0];
}

function rankedOptions(assessed: Record<string, unknown>, group: Group, clause: RegExpExecArray, tool: string, ranked: boolean) {
  const criterion = clause[1]!, requestedOption = clause[2]!;
  const order = /^(?:cheapest|lowest|least expensive)$/iu.test(criterion) ? 'min_by'
    : /^(?:highest|most expensive)$/iu.test(criterion) ? 'max_by' : undefined;
  const ref = assessed.data_ref;
  if (!order || !dataRef(ref) || !Array.isArray(assessed.value) || assessed.value.length !== group.candidates.length
    || !assessed.value.every((row, i) => record(row) && row.page === group.candidates[i]!.page
      && row.url === group.candidates[i]!.url && typeof row.eligibility === 'string' && row.eligibility !== 'unverified')) return;
  const eligible = assessed.value.filter(row => row.eligibility === 'eligible');
  const keyWords = words(requestedOption.split(/\b(?:whose|with|where|among|that|which)\b/iu)[0] ?? '').join(' ');
  const firstOptions = eligible[0]?.options;
  if (!Array.isArray(firstOptions) || !keyWords) return;
  const options = firstOptions.flatMap((choice, position) => record(choice)
    ? Object.entries(choice).flatMap(([field, value]) => {
      if (typeof value !== 'string') return [];
      const optionWords = words(value);
      const length = optionWords.findIndex((_word, i) => i < optionWords.length - 1
        && ` ${keyWords} `.includes(` ${optionWords.slice(i).join(' ')} `));
      if (length < 0 || !eligible.every(row => Array.isArray(row.options) && record(row.options[position])
        && row.options[position][field] === value && row.options.filter((other: unknown) => record(other) && other[field] === value).length === 1)) return [];
      return [{ choice, position, field, label: value, specificity: optionWords.length - length, prefix: length }];
    }) : []).sort((a, b) => b.specificity - a.specificity || a.prefix - b.prefix);
  const [selected, runnerUp] = options;
  if (!selected || runnerUp?.specificity === selected.specificity && runnerUp.prefix === selected.prefix
    && runnerUp.position !== selected.position) return;
  const steps = Object.keys(selected.choice).flatMap(field => {
    const values = eligible.map(row => row.options[selected.position][field]);
    const format = values.every(value => typeof value === 'string') ? inferBrowserNumberFormat(values) : undefined;
    if (!format) return [];
    const path = (column: string) => `{{item.options[${selected.position}][${JSON.stringify(column)}]}}`;
    const step: BrowserDataStep = { do: 'data', source: ref, pipeline: [
      { transform: 'filter', field: 'eligibility', operator: 'equal', value: 'eligible' },
      { transform: 'map', expression: { title: '{{item.title}}', url: '{{item.url}}', option: path(selected.field), amount: path(field) } },
      { transform: 'filter', field: 'option', operator: 'equal', value: selected.label },
      { transform: 'map', field: 'amount', apply: 'to_number', format, output_field: 'score' },
      { transform: order, field: 'score', value_type: 'number' },
    ] };
    return parseBrowserActSteps([step]).ok ? [{ field, step, format }] : [];
  }).slice(0, 3);
  if (!steps.length) return;
  const values = assessed.value.flatMap(row => {
    const matching = Array.isArray(row.options)
      ? row.options.filter((option: unknown) => record(option) && option[selected.field] === selected.label) : [];
    if (matching.length !== 1 || typeof row.title !== 'string') return [];
    const observed = matching[0];
    const fields = Object.fromEntries(steps.flatMap(({ field }) => typeof observed[field] === 'string'
      ? [[field, observed[field]]] : []));
    const numbers = Object.fromEntries(steps.flatMap(({ field, format }) => {
      const value = parseBrowserNumber(observed[field], format);
      return value === undefined ? [] : [[field, value]];
    }));
    const [status, otherStatus] = Object.keys(observed).filter(key => /^availability$/iu.test(key.trim()));
    const availability = status !== undefined && otherStatus === undefined ? observed[status] : undefined;
    return [{ title: row.title, values: fields, ...(Object.keys(numbers).length ? { numbers } : {}),
      ...(typeof availability === 'string' ? { availability } : {}) }];
  });
  const eligibility = assessed.value.flatMap(row => typeof row.title === 'string' ? [{ title: row.title, eligibility: row.eligibility }] : []);
  const label = ranked ? undefined : observedOptionLink(group, eligible, selected.label, clause.input.slice(clause.index));
  const actions = label === undefined ? [] : steps.flatMap(({ field, step }) => {
    const sequence = [{ ...step, as: 'ranked_option' },
      { do: 'click', page_from: '$ranked_option', page_path: ['url'], role: 'link', text: label },
      { do: 'read', form: 'outline' }];
    const parsed = parseBrowserActSteps(sequence);
    return parsed.ok ? [{ field, call: { tool, args: { steps: parsed.steps } } }] : [];
  });
  return { steps: steps.map(({ field, step }) => ({ field, step })), values, eligibility, actions };
}

function groupOf(result: Record<string, unknown>): Group | undefined {
  const groups = result.read_groups;
  if (!Array.isArray(groups)) return;
  for (const group of [...groups].reverse()) {
    if (!record(group) || !dataRef(group.data_ref) || group.kind !== 'array' || group.source_complete !== true
      || typeof group.row_count !== 'number' || !Number.isSafeInteger(group.row_count) || group.row_count < 2 || group.row_count > 8) continue;
    const candidates = tabReads(result).flatMap(({ page, url, read }) => {
      const table = read.table_data, state = completeRead(read.read_state);
      if (read.step !== group.step || !state || !['page', 'page_text'].includes(state.scope.kind) || typeof read.address_index !== 'number'
        || !Number.isSafeInteger(read.address_index) || !record(table) || table.page !== page || table.url !== url
        || table.data_source_complete !== true || !dataRef(table.data_ref)
        || !Array.isArray(table.rows) || table.rows.length === 0 || table.rows.length > 8) return [];
      const targets = read.interaction_targets;
      const links = state.settled === true && isBrowserInteractionTargets(targets) && targets.scope === 'page'
        && targets.source_complete && targets.items_complete
        ? targets.items.flatMap(item => item.tag === 'a' && (item.role === undefined || item.role === 'link')
          && item.href && item.actions.includes('click') && !item.disabled && !item.label_truncated && !item.frame_path?.length
          ? [item.label] : []) : [];
      return [{ address_index: read.address_index, page, url, table: table.data_ref, links }];
    }).sort((a, b) => a.address_index - b.address_index);
    if (candidates.length === group.row_count && candidates.every((row, i) => row.address_index === i + 1)
      && new Set(candidates.map(row => row.page)).size === candidates.length
      && new Set(candidates.map(row => row.url)).size === candidates.length) return { ref: group.data_ref, candidates };
  }
}

/** Bind each observed option table to its own later controlled region. The
 * result is an ordinary replayable Act data call over the retained captures. */
export function browserDocumentComparison(calls: readonly ChatPriorToolCall[], request: string, tool: string) {
  const clause = request.length <= 2_500 ? comparisonClause(request) : undefined;
  if (!clause || !actRecipe.test(tool)) return;
  let group: Group | undefined;
  let assessed: Record<string, unknown> | undefined;
  let ranked = false;
  const regions = new Map<string, { url: string; ref: string }>();
  for (const call of calls.slice(-32)) for (const result of parts(call)) {
    const next = groupOf(result);
    if (next) { group = next; assessed = undefined; ranked = false; regions.clear(); }
    if (!group) continue;
    const assessmentResult = assessedResult(result, group);
    if (assessmentResult) { assessed = assessmentResult; ranked = false; }
    if (assessed && Array.isArray(result.data) && result.data.some(row => record(row) && row.source_complete === true
      && isBrowserDataRanking(row.ranking) && record(row.input_source) && row.input_source.data_ref === assessed!.data_ref)) ranked = true;
    for (const { page, url, read } of tabReads(result)) {
      if (read.then_read_controlled !== true) continue;
      if (group.candidates.some(row => row.page === page)) { assessed = undefined; ranked = false; }
      regions.delete(page);
      if (completeRead(read.read_state)?.scope.kind === 'element' && read.data_source_complete === true
        && dataRef(read.data_ref) && typeof read.text === 'string' && read.text.length <= 800) regions.set(page, { url, ref: read.data_ref });
    }
  }
  if (!group) return;
  const withEvidence = group.candidates.flatMap(row => {
    const region = regions.get(row.page);
    return region?.url === row.url ? [{ address_index: row.address_index, options: { data_ref: row.table },
      policy_lines: { data_ref: region.ref } }] : [];
  });
  if (withEvidence.length !== group.candidates.length) return;
  const pages = group.candidates.map(({ page, url }) => ({ page, url }));
  if (assessed) {
    const options = rankedOptions(assessed, group, clause, tool, ranked);
    const ranks = options?.steps;
    return { source: group.ref, pages, assessed_data_ref: assessed.data_ref,
      ...(options?.actions.length ? { rank_and_open: options.actions } : {}),
      ...(options ? { rank_options: options.steps, candidate_values: options.values, candidate_eligibility: options.eligibility } : {}),
      ...(!ranked && ranks?.length ? { rank_call: { tool, args: { steps: ranks.map(({ step }) => step) } } } : {}),
      note: (options?.actions.length ? 'For the requested link, use the rank_and_open call for the matching metric. It selects, opens and reads in one sequence. ' : '')
        + 'Use candidate_values for requested option values and observed availability. Numbers normalize the displayed values. '
        + 'Use candidate_eligibility when choosing the winner and reporting verdicts.' };
  }
  const prepare: BrowserDataStep = { do: 'data', as: 'document_evidence', source: group.ref, pipeline: [
    { transform: 'enrich_by', with: withEvidence, key: 'address_index', match: 'unique',
      fields: { options: 'options', policy_lines: 'policy_lines' } },
  ], select: ['address_index', 'page', 'url', 'title', 'options', 'policy_lines'] };
  const classify: BrowserDataStep = { do: 'data', as: assessment, source: '$document_evidence', classify: {
    field: 'eligibility', categories: labelsIn(request), context: 'Assess each document independently for the requested choice. '
      + 'Check the option type and availability in options and every required policy in policy_lines. Eligible requires all stated constraints to pass. '
      + 'Use the declared verdict matching the failed requirement when evidence excludes a candidate. Apply relative ranking after eligibility.\nUser request:\n' + request,
  } };
  const steps = [prepare, classify];
  if (!parseBrowserActSteps(steps).ok) return;
  return { source: group.ref, pages, next_call: { tool, args: { steps } },
    note: 'Assess the matched documents before choosing. Compare the requested numeric value only among eligible options. Keep actual options and stated rules in the report.' };
}

/** Continue the read that completes a comparison within the same tool round. */
export function preparedBrowserDocumentAssessment(calls: readonly ChatPriorToolCall[], roundStart: number,
  request: string, tool: string, attempted: ReadonlySet<string>): { source: string; call: ToolCall } | undefined {
  const current = calls.slice(roundStart);
  if (!current.length || current.length > 8 || current.some(call => call.tool_name !== tool || call.status !== 'ok')) return;
  const reads = current.flatMap(call => parts(call).flatMap(tabReads));
  if (!reads.some(({ read }) => read.then_read_controlled === true)) return;
  const offer = browserDocumentComparison(calls, request, tool);
  if (!offer?.next_call || attempted.has(offer.source)
    || browserDocumentComparison(calls.slice(0, roundStart), request, tool)?.source === offer.source) return;
  if (!reads.some(({ page, url, read }) => read.then_read_controlled === true
    && offer.pages.some(candidate => candidate.page === page && candidate.url === url))) return;
  return { source: offer.source, call: offer.next_call };
}

/** A proposed action can trigger one read-only assessment in the ordinary tool
 * loop. The subsequent tool call is still chosen by the model. */
export function nextBrowserDocumentAssessment(packet: string, output: AIOutput, attempted: ReadonlySet<string>):
  { source: string; call: ToolCall } | undefined {
  const [action, extra] = output.tool_calls;
  if (!action || extra || output.events.length || output.output_files?.length || !actRecipe.test(action.tool)
    || !record(action.args)) return;
  const parsed = parseBrowserActSteps(action.args.steps, { page: action.args.page });
  const step = parsed.ok ? parsed.steps[0] : undefined;
  if (step?.do !== 'click' || step.then_read_controlled) return;
  let context: unknown;
  try { context = JSON.parse(packet); } catch { return; }
  const offer = record(context) ? context.browser_document_comparison : undefined;
  if (!record(offer) || !Array.isArray(offer.pages)) return;
  const ranked = record(offer.rank_call);
  const next = ranked ? offer.rank_call : offer.next_call;
  const source = ranked ? offer.assessed_data_ref : offer.source;
  if (!dataRef(source) || attempted.has(source) || !record(next) || next.tool !== action.tool || !record(next.args)) return;
  const page = step.page ?? action.args.page;
  const url = step.url;
  const browser = record(context) ? context.browser_context : undefined;
  const current = record(browser) && Array.isArray(browser.pages)
    ? browser.pages.find(item => record(item) && item.page === page) : undefined;
  const handle = record(current) ? current.document_handle ?? page : page;
  if (!offer.pages.some(candidate => record(candidate) && (candidate.page === handle || url !== undefined && candidate.url === url))) return;
  const plan = parseBrowserActSteps(next.args.steps);
  if (!plan.ok || !plan.steps.every(item => item.do === 'data')) return;
  if (ranked) {
    if (plan.steps.length > 3 || plan.steps.some(item => item.do !== 'data' || item.source !== source
      || !/^(?:min_by|max_by)$/u.test(item.pipeline?.at(-1)?.transform ?? ''))) return;
  } else if (plan.steps.length !== 2 || plan.steps[1]?.do !== 'data' || plan.steps[1].as !== assessment || !plan.steps[1].classify) return;
  return { source, call: { tool: action.tool, args: next.args } };
}
