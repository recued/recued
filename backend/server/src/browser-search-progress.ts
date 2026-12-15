import { parseBrowserActSteps, type BrowserActStep, type BrowserInteractionTargets, type BrowserLinkedRow, type BrowserSearchForm } from '@recued/contracts';
import { sitemapAddress } from './bridges/browser-sitemap.js';

type RequestedSearches = { queries: string[]; field?: string };
export type ObservedSearchForm = BrowserSearchForm & { label: string; identity: string; origin: string; path: string };
export type BrowserSearchReceipt = { identity: string; page: string; query: string; source_call: number; observation_id: string; step: number };

/** Recognize explicit search commands with literal values supplied by the owner. */
export function requestedSearches(request: string): RequestedSearches | undefined {
  if (request.length > 2_400) return;
  const [command, another] = request.matchAll(/(?:^|[.!?\n]\s+)(?:please\s+)?search\s+for\s+/giu);
  if (!command || another) return;
  let rest = request.slice(command.index + command[0].length);
  const queries: string[] = [];
  const literal = /^(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})'|“([^”\r\n]{1,160})”)/u;
  for (;;) {
    const value = literal.exec(rest);
    if (!value || queries.length === 5) return;
    const query = value[1] ?? value[2] ?? value[3]!;
    if (!query.trim()) return;
    queries.push(query);
    rest = rest.slice(value[0].length);
    const join = /^(?:\s*,\s*(?:(?:then|and)\s+)?|\s+(?:then|and)\s+)(?=["'“])/iu.exec(rest);
    if (!join) break;
    rest = rest.slice(join[0].length);
  }
  const end = /^(?:,?\s+using\s+([^,.;:!?\r\n]{1,160}))?\s*(?:[.!?\r\n]|$)/iu.exec(rest);
  if (end) return { queries, ...(end[1] ? { field: end[1].trim() } : {}) };
}

export function observedSearchForms(targets: BrowserInteractionTargets, url: string): ObservedSearchForm[] {
  const address = sitemapAddress(url);
  if (!address || !targets.search_forms?.length) return [];
  const origin = new URL(address).origin;
  return targets.search_forms.flatMap(form => {
    const field = targets.items.find(item => item.ref === form.input_ref);
    const route = new URL(form.action, address);
    if (!field?.label || field.label_truncated || route.origin !== origin) return [];
    return [{ ...form, label: field.label, origin, path: route.pathname,
      identity: JSON.stringify([origin, route.pathname, form.parameter, field.label]) }];
  });
}

/** A submitted literal counts when its own acknowledged action led to a
 * complete captured document at the observed route and parameter. */
export function searchReceipt(
  forms: readonly ObservedSearchForm[],
  steps: readonly BrowserActStep[],
  after: { step: number; page: string; url: string; source_call: number; observation_id: string },
): BrowserSearchReceipt | undefined {
  const submit = steps[after.step - 1], fill = steps[after.step - 2];
  if (submit?.do !== 'click' || fill?.do !== 'type' || fill.submit || typeof fill.value !== 'string'
    || submit.page !== undefined || submit.url !== undefined || fill.page !== undefined || fill.url !== undefined) return;
  const [form, another] = forms.filter(candidate => candidate.input_ref === fill.ref && candidate.submit_ref === submit.ref);
  const address = sitemapAddress(after.url);
  if (!form || another || !address) return;
  const result = new URL(address);
  const values = result.searchParams.getAll(form.parameter);
  if (result.origin !== form.origin || result.pathname !== form.path || values.length !== 1 || values[0] !== fill.value) return;
  const { url: _url, ...receipt } = after;
  return { ...receipt, identity: form.identity, query: fill.value };
}

const name = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

/** Offer the next exact search on the current form through the ordinary action
 * tool. The earlier result observations remain associated with their queries. */
export function browserSearchProgress(
  request: RequestedSearches,
  forms: readonly ObservedSearchForm[],
  receipts: readonly BrowserSearchReceipt[],
  page: string,
  tool: string,
) {
  const [form, another] = forms.filter(candidate => !request.field || name(candidate.label) === name(request.field));
  if (!form || another) return;
  const observed = receipts.filter(receipt => receipt.identity === form.identity);
  let from = 0;
  let pending: string | undefined;
  const queries = request.queries.map(query => {
    const at = pending === undefined ? observed.findIndex((receipt, index) => index >= from && receipt.query === query) : -1;
    const receipt = observed[at];
    if (receipt) {
      from = at + 1;
      return { query, observed_by_call: receipt.source_call, observation_id: receipt.observation_id };
    }
    pending ??= query;
    return { query };
  });
  const steps = pending === undefined ? undefined : [
    { do: 'type', ref: form.input_ref, value: pending },
    { do: 'click', ref: form.submit_ref },
    { do: 'read', form: 'outline' },
  ];
  const next_call = steps && parseBrowserActSteps(steps, { page }).ok ? { tool, args: { page, steps } } : undefined;
  return { field: form.label, queries, ...(next_call ? { next_call } : {}),
    note: next_call ? 'The next call uses the current search field and its submit button. Read the resulting list for that query.'
      : 'Use each observed list for its own query. Match selected detail reads by their exact destination.' };
}

type SearchProgress = NonNullable<ReturnType<typeof browserSearchProgress>>;
type LinkedSearchResult = { source_call: number; observation_id: string; rows: BrowserLinkedRow[] };
const smallNumbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countValue = (value: string) => /^\d+$/u.test(value) ? Number(value) : smallNumbers.indexOf(value.toLowerCase());

/** Prepare URL reads only when the ordered per-query selection and every
 * compared count are explicit in the request and its captured result lists. */
export function rankedSearchDetailProgress(
  request: string,
  progress: SearchProgress,
  results: readonly LinkedSearchResult[],
  observedDestinations: ReadonlySet<string>,
  page: string,
  tool: string,
) {
  if (progress.next_call || progress.queries.some(query => query.observed_by_call === undefined)) return;
  const [rule, another] = request.matchAll(/\bfor\s+each\s+(?:query|search),\s*(?:use|select|open|read)\s+the\s+first\s+(\w+)\s+[\p{L}-]+(?:\s+in\s+(?:the\s+)?(?:displayed|shown|listed)\s+(?:rank|order))?\s+with\s+at\s+least\s+(\w+)\s+([a-z][a-z-]*)(?=\s*(?:[.!?]|$))/giu);
  if (!rule || another) return;
  const limit = countValue(rule[1]!), minimum = countValue(rule[2]!), measure = rule[3]!.toLowerCase();
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 8 || !Number.isSafeInteger(minimum) || minimum < 0) return;
  const labels = measure.endsWith('ies') ? [measure, measure.slice(0, -3) + 'y']
    : measure.endsWith('s') ? [measure, measure.slice(0, -1)]
    : [measure, measure + 's', ...(measure.endsWith('y') ? [measure.slice(0, -1) + 'ies'] : [])];
  const quantity = new RegExp('(?<![\\p{L}\\p{N},.\\-−])(\\d+)\\s+(?:' + labels.join('|') + ')(?![\\p{L}\\p{N}-])', 'giu');
  const selections = [];
  for (const query of progress.queries) {
    const [observed, duplicate] = results.filter(result => result.source_call === query.observed_by_call
      && result.observation_id === query.observation_id);
    if (!observed || duplicate) return;
    const rows = [];
    for (const row of observed.rows) {
      const [count, ambiguous] = row.text.matchAll(quantity);
      const value = count ? Number(count[1]) : NaN;
      if (ambiguous || !Number.isSafeInteger(value)) return;
      if (value >= minimum && rows.length < limit) rows.push({ ...row, count: value });
    }
    if (rows.length < limit) return;
    selections.push({ query: query.query, observation_id: observed.observation_id, rows });
  }
  const destinations = new Set(selections.flatMap(selection => selection.rows.map(row => row.url)));
  const steps = [...destinations].filter(url => !observedDestinations.has(url)).map(url => ({ do: 'read', url, form: 'text' }));
  if (steps.length && !parseBrowserActSteps(steps, { page }).ok) return;
  const next_call = steps.length ? { tool, args: { page, steps } } : undefined;
  return { ...progress, selection: { measure, minimum, limit, searches: selections }, ...(next_call ? { next_call } : {}),
    note: next_call ? 'Read the selected rows in next_call. Match each returned detail to its selected URL within its query.'
      : 'Use the captured details for the selected URLs and keep each result with its query.' };
}
