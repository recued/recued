import { BROWSER_DATA_REF, BRIDGE_TABLE_NAVIGATION_LIMITS, browserAddressKey, browserAddressesMatch, browserItemReferences, isBridgeTableCellUrlColumn, isBridgeTableCellUrls,
  isBridgeTableNavigationLinks, isBrowserExtractionTargets, isBrowserInteractionTargets,
  isBrowserFailureObservation, isBrowserPostActionState, isBrowserReadState, parseBrowserActSteps, readBrowserFailure,
  type BrowserActStep, type BrowserDataStep, type BrowserFailureDetails, type BrowserInteractionTargets, type ChatPriorToolCall, type ToolCall } from '@recued/contracts';
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { browserCurrencyOutput, observedBrowserRateBasis, type BrowserRateBasis } from './bridges/browser-data-currency.js';
import { browserPageOwner, browserTabKey } from './bridges/browser-routing.js';
import { browserCurrentContext } from './browser-current-context.js';
import { projectBrowserObservationOrder } from './browser-read-context.js';
import { requestedListingComparison } from './browser-task-completion.js';

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const TABLE_SOURCE_URL_CHARS = 240;
const TABLE_INPUTS_CHARS = 1_800;
const TABLE_MATCH_INPUTS_CHARS = 2_400;
export const BROWSER_TABLE_COMBINATION = 'combine_tables';
const webAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > BRIDGE_TABLE_NAVIGATION_LIMITS.url_chars || !/^https?:\/\/[^\s<>]+$/iu.test(value)) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
  } catch { /* An invalid address cannot bind a browser read. */ }
};
const addressKey = (url: string): string => new URL(url).href;
const documentHandle = (page: unknown): page is string => typeof page === 'string' && page.length > 0 && page.length <= 512;

const fieldNames = (values: unknown): string[] | undefined => {
  if (!Array.isArray(values) || values.length < 1 || values.length > 12
    || !values.every(value => typeof value === 'string' && value.length > 0 && value.length <= 80)
    || new Set(values).size !== values.length) return;
  return values;
};

const normalizeName = (name: string) => name.trim().replace(/^["“]|["”]$/gu, '').trim().toLowerCase();

function requestedRateCurrencies(request: string): string[] | undefined {
  const clauses = request.replace(/https?:\/\/[^\s<>]+/giu, '').split(/[.!?](?=\s|$)|[\r\n]/u);
  const scopes = clauses.flatMap(clause => {
    if (!/\b(?:use|read|fetch|retrieve|find|verify|capture|collect|compare|record|get)\b[^.!?]{0,200}\brates?\b/iu.test(clause)
      || /\b(?:not|never|only|except|without|exclude|skip|ignore|avoid|unless)\b/iu.test(clause)) return [];
    const codes = [...new Set(clause.match(/\b[A-Z]{3}\b/gu))];
    return codes.length >= 2 && codes.length <= 5 ? [codes] : [];
  });
  if (scopes.length === 1) return scopes[0];
}

/** Continue a successful rate-source read only where the user named the other
 * currencies and the page that supplied the clicked link also supplied them. */
export function preparedBrowserRateSourceRead(calls: readonly ChatPriorToolCall[], request: string): ToolCall | undefined {
  const currencies = requestedRateCurrencies(request);
  const call = calls.at(-1);
  if (!currencies || call?.tier !== 2 || call.status !== 'ok'
    || !/^(?:recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name) || !isObject(call.args)
    || !isObject(call.result) || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== true
    || !isObject(call.result.output) || !Array.isArray(call.result.output.render)) return;
  const plan = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!plan.ok || plan.steps.length < 2) return;
  const [click, ...tail] = plan.steps;
  const read = tail.pop();
  if (click?.do !== 'click' || !click.ref || Object.keys(click).some(key => !['do', 'ref', 'page'].includes(key))
    || (read?.do !== 'read' && read?.do !== 'table') || read.page || read.url || tail.some(step =>
      step.do !== 'wait' || Object.keys(step).some(key => key !== 'do' && key !== 'seconds'))) return;
  const [section, duplicate] = call.result.output.render.filter(section => isObject(section) && section.type === 'json');
  const root = section?.data;
  if (duplicate || !isObject(root) || root.done !== plan.steps.length || root.of !== plan.steps.length || !Array.isArray(root.tabs)) return;
  const post = root.post_action;
  const page = click.page ?? call.args.page;
  if (typeof page !== 'string' || !isBrowserPostActionState(post) || post.after_step !== 1 || post.before_page !== page
    || post.action_status !== 'acknowledged' || post.transition !== 'new_document' || post.view_status !== 'fresh'
    || !post.current_page || browserTabKey(post.current_page) !== browserTabKey(page) || post.target?.ref !== click.ref
    || post.target.tag !== 'a' || post.target.source !== 'kept_read') return;
  const url = webAddress(post.view?.url);
  if (!url || !post.target.href || !browserAddressesMatch(post.target.href, url) || post.view?.read_state.loading !== false
    || post.view.read_state.settled !== true || (post.view.read_state.document_response_status ?? 200) >= 400) return;
  const [tab, otherTab] = root.tabs.filter((tab: unknown): tab is Record<string, unknown> =>
    isObject(tab) && tab.page === post.current_page && tab.url === url);
  if (otherTab || !tab || !Array.isArray(tab.reads)) return;
  const [receipt, repeated] = tab.reads.filter((row: unknown): row is Record<string, unknown> =>
    isObject(row) && row.step === plan.steps.length);
  const table = receipt?.table ?? receipt?.table_data;
  if (repeated || !isObject(table) || table.page !== post.current_page || table.url !== url || table.data_source_complete !== true
    || typeof table.data_ref !== 'string' || !BROWSER_DATA_REF.test(table.data_ref) || !Array.isArray(table.rows)
    || table.rows.length > 64 || !Array.isArray(table.data_columns)) return;
  const columns = fieldNames(table.data_columns.map(item => isObject(item) ? item.field : undefined));
  if (!columns || !table.rows.every((row): row is string[] => Array.isArray(row) && row.length === columns.length
    && row.every(cell => typeof cell === 'string'))) return;
  const basis = observedBrowserRateBasis(columns, table.rows);
  if (!basis) return;
  const currencyIndex = columns.indexOf(basis.per_currency_field);
  const currency = table.rows[0]?.[currencyIndex];
  if (!currency || currency === basis.quote_currency || !currencies.includes(currency)
    || table.rows.some(row => row[currencyIndex] !== currency)) return;
  const remaining = currencies.filter(code => code !== currency && code !== basis.quote_currency);
  if (!remaining.length) return;

  const earlier = calls.slice(0, -1);
  const context = browserCurrentContext(projectBrowserObservationOrder(earlier));
  const origin = Array.isArray(context?.pages) ? context.pages.find(view => isObject(view) && view.page === page) : undefined;
  const originUrl = webAddress(origin?.url);
  const state = origin?.read_state;
  const targets = origin?.interaction_targets;
  if (!originUrl || !isBrowserReadState(state) || state.source !== 'bridge_read' || state.scope.kind !== 'page'
    || state.loading || state.settled !== true || !state.complete || state.truncated || (state.document_response_status ?? 200) >= 400
    || new URL(originUrl).origin !== new URL(url).origin || browserAddressesMatch(originUrl, url)
    || !isObject(targets) || targets.scope !== 'page' || targets.source_complete !== true || targets.items_complete !== true
    || !Array.isArray(targets.items)) return;
  const links = targets.items.flatMap(item => {
    if (!isObject(item) || item.tag !== 'a' || item.disabled || item.frame_path || item.label_truncated || item.next_page
      || typeof item.ref !== 'string' || typeof item.label !== 'string' || !/\brates?\b/iu.test(item.label)) return [];
    const address = webAddress(item.href);
    if (!address || new URL(address).origin !== new URL(originUrl).origin || browserAddressesMatch(address, originUrl)) return [];
    return [{ ref: item.ref, label: item.label.trim().replace(/\s+/gu, ' '), url: address }];
  });
  const [clicked, ambiguous] = links.filter(link => link.ref === click.ref && browserAddressesMatch(link.url, url));
  const labelCurrency = new RegExp('\\b' + currency + '\\b', 'gu');
  if (!clicked || ambiguous || [...clicked.label.matchAll(labelCurrency)].length !== 1) return;
  const coverage = browserTableInputs(earlier, request)?.input;
  const visited = [...(coverage?.captures ?? []), ...(coverage?.unavailable ?? [])];
  const siblings = remaining.map(code => {
    const label = clicked.label.replace(labelCurrency, code).toLowerCase();
    const [link, other] = links.filter(link => link.label.toLowerCase() === label);
    return link && !other && !browserAddressesMatch(link.url, url) ? link.url : undefined;
  });
  if (!siblings.every(address => address !== undefined) || new Set(siblings.map(browserAddressKey)).size !== siblings.length) return;
  const pending = siblings.filter(address => !visited.some(seen => browserAddressesMatch(seen.url, address)));
  if (!pending.length) return;
  const steps = pending.map(url => ({ do: 'table', url, expected_unique_headers: [basis.per_currency_field, basis.rate_field] }));
  if (!parseBrowserActSteps(steps).ok) return;
  try {
    const owner = browserPageOwner(page);
    if (owner) return { tool: call.tool_name, args: { bridge_id: owner.bridge_id, steps } };
  } catch { /* A continuation cannot run on an invalid page binding. */ }
}

/** Only an explicit clause naming known shared headings can supply a join key. */
function requestedMatchColumns(request: string, inputs: readonly { columns: string[] }[]): string[] | undefined {
  const candidates = inputs[0]?.columns.filter(column => inputs.every(input => input.columns.includes(column))) ?? [];
  if (candidates.length < 2 || request.length > 3_000) return;
  const clauses = request.split(/(?<=[.!?])\s+|\r?\n/u).flatMap(sentence => {
    const match = /^\s*(?:please\s+)?match\s+(?:(?:by|on)\s+)?(.+?)(?:\s+together)?[.!]?$/iu.exec(sentence);
    if (!match) return [];
    const names = match[1]!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/iu).map(normalizeName);
    if (names.length < 2 || names.length > 4 || new Set(names).size !== names.length) return [];
    const columns = names.map(name => candidates.filter(column => normalizeName(column) === name));
    return columns.every(pool => pool.length === 1) ? [columns.map(pool => pool[0]!)] : [];
  });
  return clauses.length === 1 ? clauses[0] : undefined;
}

type TableInput = {
  url: string;
  columns: string[];
  data_ref: string;
  rows: number;
  capture_complete: boolean;
  rate_basis?: BrowserRateBasis;
};
type TableCapture = TableInput & { captured_at: number; linked_rows: boolean; title?: string; cells?: string[][] };

function completedSingleReadUrls(details: BrowserFailureDetails, args: unknown): string[] {
  if (!details.completed_reads?.length || !isObject(args)) return [];
  const parsed = parseBrowserActSteps(args.steps, { page: args.page });
  if (!parsed.ok) return [];
  return details.completed_reads.flatMap(read => {
    const step = parsed.steps[read.step - 1], view = read.observation;
    if (step?.do !== 'read' || !step.url || step.urls || step.urls_from || step.selector || step.ref
      || step.find !== undefined || step.from !== undefined || step.chars !== undefined || step.form === 'transcript'
      || read.truncated || !read.content.trim() || view.truncated || view.loading !== false || view.source_truncated !== false) return [];
    const address = webAddress(view.url);
    return address && addressKey(step.url) === addressKey(address) ? [address] : [];
  });
}

/** Rejoin finished grouped reads to their retained table datasets using the
 * address manifest. A result value or a page label alone provides no binding. */
function completedGroupedTables(details: BrowserFailureDetails, args: unknown, at: number): TableCapture[] {
  const captures = details.completed_data;
  if (details.completed_data_truncated || !captures?.length || !isObject(args)) return [];
  const parsed = parseBrowserActSteps(args.steps, { page: args.page });
  if (!parsed.ok) return [];
  return captures.flatMap(group => {
    const step = parsed.steps[group.step - 1];
    if (group.from !== 'read' || !group.source_complete || !group.fields_complete
      || !group.fields.some(field => field.field === 'table_data_ref') || !Array.isArray(group.value)
      || step?.do !== 'read' || !step.as || (!step.urls && !step.urls_from)) return [];
    const tables = group.value.flatMap((row, index): TableCapture[] => {
      if (!isObject(row) || row.address_index !== index + 1 || row.complete !== true || !documentHandle(row.page)) return [];
      const url = webAddress(row.url);
      if (!url || url.length > TABLE_SOURCE_URL_CHARS || row.table_data_ref === group.data_ref
        || (row.status !== undefined && (typeof row.status !== 'number' || row.status < 200 || row.status >= 400))) return [];
      const [table, duplicate] = captures.filter(item => item.step === group.step && item.from === 'read'
        && item.data_ref === row.table_data_ref);
      if (!table || duplicate || !table.source_complete || !table.fields_complete || !Array.isArray(table.value)
        || table.value.length > 16 || !table.fields.every(field => field.types.length === 1 && field.types[0] === 'string')) return [];
      const columns = fieldNames(table.fields.map(field => field.field));
      if (!columns) return [];
      const cells = table.value.flatMap(record => {
        if (!isObject(record) || Object.keys(record).length !== columns.length) return [];
        const values = columns.map(column => record[column]);
        return values.every((value): value is string => typeof value === 'string' && value.length <= 160) ? [values] : [];
      });
      if (cells.length !== table.value.length) return [];
      const title = typeof row.title === 'string' && row.title.length <= 160 && row.title.trim() ? row.title : undefined;
      return [{ url, columns, data_ref: table.data_ref, rows: cells.length, capture_complete: true,
        captured_at: at, linked_rows: false, title, cells }];
    });
    return tables.length === group.value.length && new Set(tables.map(table => table.data_ref)).size === tables.length
      && new Set(tables.map(table => addressKey(table.url))).size === tables.length ? tables : [];
  });
}

type ObservedTable = {
  url: string;
  columns: string[];
  capture: { do: 'table'; url: string; selector?: string; expected_unique_headers: string[] };
};
type TableDestination = {
  source_url: string;
  source_page?: string;
  label: string;
  read: { do: 'read'; url: string; form: 'outline' };
};
type TableRowDestinations = {
  source_url: string;
  source_page?: string;
  preceding_listing?: string;
  remaining: number;
  read: { do: 'read'; urls_from: string } | { do: 'read'; urls: string[]; form?: 'text' };
};

function observedRowAddresses(controls: BrowserInteractionTargets, url: string): string[] | undefined {
  const rows = controls.contexts?.filter(context => context.kind === 'row');
  if (controls.scope !== 'page' || !controls.source_complete || !rows?.length
    || new Set(rows.map(row => row.position)).size !== rows.length) return;
  const origin = new URL(url).origin;
  const addresses = rows.flatMap(row => {
    const [item, other] = controls.items.filter(target => target.context === row.id && target.tag === 'a' && target.href);
    const href = item && !other && !item.disabled && !item.frame_path && !item.next_page && webAddress(item.href);
    return href && new URL(href).origin === origin && !browserAddressesMatch(href, url) ? [href] : [];
  });
  if (addresses.length === rows.length && new Set(addresses.map(addressKey)).size === addresses.length) return addresses;
}

export function capturedTableLinkRead(table: Record<string, unknown>) {
  const linked = table.linked_read;
  if (!Array.isArray(table.rows) || !table.rows.length || typeof table.data_ref !== 'string'
    || !BROWSER_DATA_REF.test(table.data_ref) || !isObject(linked) || linked.rows !== table.rows.length
    || !isObject(linked.step) || linked.step.do !== 'read' || linked.step.urls_from !== table.data_ref) return;
  return { do: 'read' as const, urls_from: table.data_ref };
}

function tableRowAddresses(table: Record<string, unknown>, url: string, columns: string[]) {
  const linked = table.linked_read, cells = table.cell_link_urls;
  const count = Array.isArray(table.rows) ? table.rows.length : 0;
  if (!capturedTableLinkRead(table) || !isObject(linked) || typeof linked.column !== 'string'
    || !isBridgeTableCellUrls(cells, count, columns.length)
    || !isBridgeTableCellUrlColumn(columns.indexOf(linked.column) + 1, cells, count)) return;
  const targets = cells.map(cell => webAddress(cell.url));
  if (!targets.every((target): target is string => target !== undefined)) return;
  const origin = new URL(url).origin;
  const keys = targets.map(addressKey);
  if (new Set(keys).size !== count
    || keys.some(target => new URL(target).origin !== origin || browserAddressesMatch(url, target))) return;
  return targets;
}

/** Report the union of exact keys and every observed match on each captured page. */
function rowsByKey(captures: readonly TableCapture[], keys: readonly string[]) {
  const first = captures[0];
  if (!first || captures.length < 2 || new Set(captures.map(capture => addressKey(capture.url))).size !== captures.length
    || captures.some(capture => !capture.capture_complete || !capture.cells || JSON.stringify(capture.columns) !== JSON.stringify(first.columns))) return;
  const keyPositions = keys.map(key => first.columns.indexOf(key));
  const values = first.columns.flatMap((column, i) => keys.includes(column) ? [] : [{ column, i }]);
  if (keyPositions.includes(-1) || !values.length) return;
  const rows = new Map<string, { key: string[]; by_capture: string[][][] }>();
  for (const [index, capture] of captures.entries()) {
    for (const cells of capture.cells!) {
      const key = keyPositions.map(position => cells[position]!);
      if (key.some(value => value.trim() === '')) return;
      const identity = JSON.stringify(key);
      const row = rows.get(identity) ?? { key, by_capture: captures.map((): string[][] => []) };
      row.by_capture[index]!.push(values.map(({ i }) => cells[i]!));
      rows.set(identity, row);
    }
  }
  if (!rows.size) return;
  return { columns: values.map(({ column }) => column), rows: [...rows.values()],
    note: 'Keys follow requested_match_columns. by_capture follows captures order. An empty list means no match within that capture. Unavailable continuations leave their source incomplete.' };
}

type BrowserTableInputs = {
  captures: TableInput[];
  currency_convert?: typeof browserCurrencyOutput;
  observed_without_rows?: ObservedTable[];
  unread_row_links?: TableRowDestinations[];
  unread_links?: TableDestination[];
  unavailable?: { url: string; status: number; source_url?: string }[];
  requested_match_columns?: string[];
  rows_by_key?: NonNullable<ReturnType<typeof rowsByKey>>;
  captured_key_set?: { step: BrowserDataStep; key_count: number; note: string };
  combine_tables?: { step: BrowserDataStep; note: string };
  note: string;
};

export interface BrowserTableEvidence {
  input: BrowserTableInputs;
  blocked_after_tables: { url: string; status: number; source_url: string }[];
  listing_continuation?: TableDestination & { source_page: string };
  ledger?: {
    tables: Array<TableInput & { title: string }>;
    blocked: BrowserTableEvidence['blocked_after_tables'];
  };
}

/** Current-turn structured table inputs remain useful after the document's controls retire. */
export function browserTableInputs(calls: readonly ChatPriorToolCall[], request: string): BrowserTableEvidence | undefined {
  const tables = new Map<string, TableCapture>();
  const observed = new Map<string, ObservedTable>();
  const unavailable = new Map<string, { url: string; status: number }>();
  const blockedAt = new Map<string, { status: number; call: number }>();
  let callIndex = 0;
  const seen = new Map<string, Set<string>>();
  const reached = new Set<string>();
  const rowAddresses = new Map<string, string[]>();
  const destinations = new Map<string, TableDestination>();
  const sharedDestinations = new Set<string>();
  const listings = new Map<string, { next: string; details: string[]; page: string; columns?: string[] }>();
  const observedListingRows = new Map<string, { page: string; columns: string[]; addresses: string[] }>();
  const keepNavigation = (url: string, links: unknown) => {
    reached.add(addressKey(url));
    if (!isBridgeTableNavigationLinks(links)) return;
    for (const link of links) {
      const target = webAddress(link.url);
      if (!target) continue;
      const key = addressKey(target);
      const read = { do: 'read' as const, url: target, form: 'outline' as const };
      if (!parseBrowserActSteps([read]).ok) continue;
      const earlier = destinations.get(key);
      if (earlier && addressKey(earlier.source_url) !== addressKey(url)) sharedDestinations.add(key);
      destinations.delete(key);
      destinations.set(key, { source_url: url, label: link.label, read });
    }
  };
  const useRead = (read: Record<string, unknown>, url: string, document: string, page: string) => {
    const state = read.read_state;
    if (!isBrowserReadState(state) || state.loading !== false
      || (state.scope.kind !== 'page' && state.scope.kind !== 'page_text')) return;
    reached.add(addressKey(url));
    const status = state.document_response_status;
    if (status !== undefined && status >= 400) {
      unavailable.set(document, { url, status });
      blockedAt.set(addressKey(url), { status, call: callIndex });
      return;
    }
    unavailable.delete(document);
    blockedAt.delete(addressKey(url));
    if (url.length > TABLE_SOURCE_URL_CHARS) return;
    const targets = read.extraction_targets;
    if (!state.complete || !isBrowserExtractionTargets(targets) || targets.scope !== 'page'
      || !targets.source_complete || !targets.tables_complete || targets.tables.length !== 1) return;
    const [table] = targets.tables;
    const columns = fieldNames(table?.columns);
    const controls = read.interaction_targets;
    if (state.settled === true && isBrowserInteractionTargets(controls) && controls.items_complete) {
      listings.delete(addressKey(url));
      observedListingRows.delete(addressKey(url));
      if (state.source === 'bridge_read' && table?.columns_complete && columns
        && JSON.stringify(columns) === JSON.stringify(table.headers)) {
        const addresses = observedRowAddresses(controls, url);
        if (addresses) observedListingRows.set(addressKey(url), { page, columns, addresses });
      }
      const next = new Map(controls.items.flatMap(item => item.next_page && item.href && item.label && !item.label_truncated
        && new URL(item.href).origin === new URL(url).origin ? [[item.href, { url: item.href, label: item.label }] as const] : []));
      const [target, other] = next.values();
      if (target && !other) {
        keepNavigation(url, [target]);
        const rows = new Set(controls.contexts?.filter(context => context.kind === 'row').map(context => context.id));
        const details = [...new Set(controls.items.flatMap(item => item.tag === 'a' && item.context && rows.has(item.context)
          && !item.next_page && item.href && new URL(item.href).origin === new URL(url).origin ? [addressKey(item.href)] : []))];
        if (details.length) listings.set(addressKey(url), { next: addressKey(target.url), details, page,
          columns: observedListingRows.get(addressKey(url))?.columns });
      }
    }
    if (!table?.step || table.step.ref || !table.columns_complete || !columns
      || JSON.stringify(columns) !== JSON.stringify(table.headers) || seen.get(document)?.has(JSON.stringify(columns))) return;
    const capture = { do: 'table' as const, url, ...(table.step.selector ? { selector: table.step.selector } : {}),
      expected_unique_headers: columns };
    if (parseBrowserActSteps([capture]).ok) observed.set(document, { url, columns, capture });
  };
  const keep = (read: Record<string, unknown>, from: unknown, sourcePage: unknown, standaloneTable = false) => {
    const table = standaloneTable ? read : read.table ?? read.table_data;
    const url = webAddress(isObject(table) ? table.url ?? read.url ?? from : read.url ?? from);
    if (!url) return;
    const page = isObject(table) ? table.page ?? read.page ?? sourcePage : read.page ?? sourcePage;
    const document = documentHandle(page) ? JSON.stringify([page, url]) : undefined;
    // Table receipts keep their own document identity when another step in
    // the batch navigates, or the rendered rows are replaced by a data ref.
    if (isObject(table) && documentHandle(table.page) && table.url === url
      && (Array.isArray(table.rows) || typeof table.data_ref === 'string' && BROWSER_DATA_REF.test(table.data_ref))) {
      keepNavigation(url, table.navigation_links);
    }
    if (isObject(table) && typeof table.data_ref === 'string' && BROWSER_DATA_REF.test(table.data_ref)
      && typeof table.data_source_complete === 'boolean' && Array.isArray(table.rows)
      && table.rows.every(Array.isArray) && Array.isArray(table.data_columns)) {
      const columns = url.length <= TABLE_SOURCE_URL_CHARS
        ? fieldNames(table.data_columns.map(column => isObject(column) ? column.field : undefined)) : undefined;
      if (columns) {
        const title = typeof table.title === 'string' && table.title.length <= 160 && table.title.trim()
          ? table.title : undefined;
        const cells = table.rows.length <= 16 && table.rows.every((row): row is string[] => Array.isArray(row)
          && row.length === columns.length && row.every(value => typeof value === 'string' && value.length <= 160))
          ? table.rows : undefined;
        tables.set(table.data_ref, { url, columns, data_ref: table.data_ref, rows: table.rows.length, captured_at: callIndex,
          capture_complete: table.data_source_complete, linked_rows: capturedTableLinkRead(table) !== undefined, title, cells });
        if (table.data_source_complete) {
          const addresses = tableRowAddresses(table, url, columns);
          if (addresses) rowAddresses.set(table.data_ref, addresses);
        }
        if (document) {
          const fields = JSON.stringify(columns);
          const known = seen.get(document) ?? new Set<string>();
          known.add(fields);
          seen.set(document, known);
          if (JSON.stringify(observed.get(document)?.columns) === fields) observed.delete(document);
        }
      }
    } else if (document && documentHandle(page)) useRead(read, url, document, page);
  };
  for (const call of calls.slice(-32)) {
    callIndex++;
    const slug = /^(?:recued-core|kitchen)\/(act-on-web-page|read-web-table|inspect-web-page|read-web-text)$/u.exec(call.tool_name)?.[1];
    const result = call.result;
    if (!slug || call.tier !== 2 || call.status !== 'ok' || !isObject(result) || result.recipe_id !== slug) continue;
    if (result.success === true && isObject(result.output) && Array.isArray(result.output.render)) {
      for (const section of result.output.render) {
        if (!isObject(section) || section.type !== 'json' || !isObject(section.data)) continue;
        const root = section.data;
        if (slug !== 'act-on-web-page') keep(root, root.url, root.page, slug === 'read-web-table');
        else if (Array.isArray(root.tabs)) for (const tab of root.tabs) {
          if (isObject(tab) && Array.isArray(tab.reads)) for (const read of tab.reads) {
            if (isObject(read)) keep(read, tab.url, tab.page);
          }
        }
      }
    }
    if (slug === 'act-on-web-page') {
      const issue = result.success === false && Array.isArray(result.errors) && result.errors.length === 1 ? result.errors[0] : undefined;
      if (isObject(issue) && isObject(issue.source) && issue.source.ingredient_slug === 'dom-act') {
        const failure = readBrowserFailure({ code: issue.code, browser_failure: { slug: 'dom-act', details: issue.details } });
        const navigation = failure?.details.linked_read_recovery?.table_navigation;
        const source = webAddress(navigation?.url);
        if (source && navigation) keepNavigation(source, navigation.links);
        if (failure) {
          for (const address of completedSingleReadUrls(failure.details, call.args)) reached.add(addressKey(address));
          for (const table of completedGroupedTables(failure.details, call.args, callIndex)) {
            tables.set(table.data_ref, table);
            keepNavigation(table.url, undefined);
          }
        }
      }
      const action = result.browser_state;
      const observation = result.browser_observation;
      const view = isBrowserPostActionState(action) && action.view_status === 'fresh' ? action.view
        : isBrowserFailureObservation(observation) && observation.view_status === 'fresh' ? observation.view : undefined;
      if (isObject(view)) keep(view, view.url, view.page);
    }
  }
  const snapshots = [...tables.values()].slice(-4);
  const captures = snapshots.map(({ cells: _cells, captured_at: _position, linked_rows: _links, title: _title, ...capture }) => capture);
  const pending = [...observed].filter(([document]) => !unavailable.has(document)).slice(-2).map(([, table]) => table);
  const multipleSources = captures.length > 0 && new Set([...captures, ...pending].map(source => source.url)).size >= 2;
  const refused = [...unavailable.values()].filter(({ url }) => destinations.has(addressKey(url))
    || multipleSources && url.length <= TABLE_SOURCE_URL_CHARS).slice(-2);
  const matchColumns = requestedMatchColumns(request, [...captures, ...pending]);
  const comparisonBoundary = refused.length
    ? ' If an unavailable value could change the result, report the result among verified sources and say the overall comparison cannot be confirmed.'
    : '';
  const originalContext: BrowserTableInputs = {
    captures,
    ...(pending.length ? { observed_without_rows: pending } : {}),
    ...(refused.length ? { unavailable: refused } : {}),
    ...(matchColumns ? { requested_match_columns: matchColumns } : {}),
    note: comparisonBoundary
      ? 'Use retained table data_refs and all requested match columns in both join keys. Capture remaining tables. Use table.rows and json_stringify for ordered JSON fills.' + comparisonBoundary
      : 'Use table data_refs as named records. Use all requested match columns in left_keys and right_keys. Capture observed tables still needed for the task, then compute from the retained sources. Capture coverage applies to each page. Use table.rows for ordered cells and json_stringify for a prepared JSON fill.',
  };
  const rateCaptures = captures.map((capture, index) => {
    const rows = snapshots[index]?.cells;
    const basis = capture.capture_complete && rows && observedBrowserRateBasis(capture.columns, rows);
    return basis ? { ...capture, rate_basis: basis } : capture;
  });
  const rateContext: BrowserTableInputs = { ...originalContext, captures: rateCaptures, currency_convert: browserCurrencyOutput,
    note: originalContext.note + ' Filter rate_basis rows to the requested date or edition. Each rate is quote_currency per unit of the row currency. With minor_digits 2, currency_convert already returns cents. Use output_field directly for minor units.' };
  const compactRateNote = 'Pick one rate per currency for the requested date or edition. currency_convert uses amount_field, currency_field and format:{style:"observed"}. minor_digits 2 returns integer hundredths in output_field.'
    + (matchColumns ? ' Use all requested_match_columns as join keys.' : '') + comparisonBoundary;
  const compactRateContext = { ...rateContext, note: compactRateNote };
  const candidates = rateCaptures.some(capture => capture.rate_basis)
    ? [rateContext, compactRateContext, { ...compactRateContext, currency_convert: undefined,
      note: compactRateNote + ' Set target_currency for the result.' }, originalContext]
    : [originalContext];
  const context = candidates.find(candidate => JSON.stringify(candidate).length <= TABLE_INPUTS_CHARS);
  if (!context) return;
  const withUnreadRows = (input: BrowserTableInputs): BrowserTableInputs => {
    const queued = new Set(reached);
    const unread_row_links: TableRowDestinations[] = [];
    const offered = { ...input, unread_row_links };
    for (const [preceding, listing] of listings) {
      const successor = observedListingRows.get(listing.next);
      if (!successor || !listing.columns || JSON.stringify(successor.columns) !== JSON.stringify(listing.columns)
        || !listing.details.every(url => reached.has(url))) continue;
      const urls = successor.addresses.filter(url => !queued.has(addressKey(url)));
      const read = { do: 'read' as const, urls, form: 'text' as const };
      if (!urls.length || !parseBrowserActSteps([read]).ok) continue;
      unread_row_links.push({ source_url: listing.next, source_page: successor.page, preceding_listing: preceding, remaining: urls.length, read });
      if (JSON.stringify(offered).length > TABLE_INPUTS_CHARS) unread_row_links.pop();
      else for (const url of urls) queued.add(addressKey(url));
    }
    for (const capture of snapshots.slice().reverse()) {
      const addresses = rowAddresses.get(capture.data_ref);
      if (!addresses) continue;
      const pending = addresses.filter(address => !queued.has(addressKey(address)));
      if (!pending.length) continue;
      const read = pending.length === addresses.length
        ? { do: 'read' as const, urls_from: capture.data_ref }
        : { do: 'read' as const, urls: pending };
      if (!parseBrowserActSteps([read]).ok) continue;
      unread_row_links.unshift({ source_url: capture.url, remaining: pending.length, read });
      if (JSON.stringify(offered).length > TABLE_INPUTS_CHARS) unread_row_links.shift();
      else for (const address of pending) queued.add(addressKey(address));
    }
    return unread_row_links.length ? offered : input;
  };
  const unread = [...destinations].filter(([key]) => !reached.has(key)).slice(-3).reverse();
  const unread_links: TableDestination[] = [];
  const withLinks = { unread_links, ...context,
    note: 'Read the observed linked destinations still needed for the request before computing. ' + context.note };
  for (const [, link] of unread) {
    unread_links.push(link);
    if (JSON.stringify(withLinks).length > TABLE_INPUTS_CHARS) unread_links.pop();
  }
  if (unread_links.length) {
    const [link, other] = unread_links;
    const listing = link && listings.get(addressKey(link.source_url));
    const listing_continuation = link && !other && listing?.next === addressKey(link.read.url)
      && listing.details.every(address => reached.has(address)) ? { ...link, source_page: listing.page } : undefined;
    const proof = listing_continuation ? { ...withLinks, unread_links: [listing_continuation] } : undefined;
    return { input: withUnreadRows(proof && JSON.stringify(proof).length <= TABLE_INPUTS_CHARS ? proof : withLinks),
      blocked_after_tables: [], ...(listing_continuation ? { listing_continuation } : {}) };
  }
  const withParents = refused.length ? { ...context, unavailable: refused.map(item => {
    const key = addressKey(item.url);
    const link = destinations.get(key);
    return link && !sharedDestinations.has(key) ? { ...item, source_url: link.source_url } : item;
  }) } : context;
  const bounded = withUnreadRows(JSON.stringify(withParents).length <= TABLE_INPUTS_CHARS ? withParents : context);
  const lastTable = Math.max(...snapshots.map(table => table.captured_at));
  const chosen = new Set<string>();
  const blocked = (withParents.unavailable ?? []).flatMap(item => {
    const key = addressKey(item.url);
    const stamp = blockedAt.get(key);
    if (chosen.has(key) || !stamp || stamp.call <= lastTable || stamp.status !== item.status
      || (item.status !== 401 && item.status !== 403) || !('source_url' in item) || typeof item.source_url !== 'string') return [];
    chosen.add(key);
    return [{ url: item.url, status: item.status, source_url: item.source_url, call: stamp.call }];
  }).sort((a, b) => a.call - b.call);
  const blocked_after_tables = unread.length || pending.length || tables.size !== snapshots.length
    || blocked.some((row, i) => i && row.call === blocked[i - 1]?.call)
    ? [] : blocked.map(({ call: _index, ...row }) => row);
  const ledgerTables = snapshots.flatMap(({ title, captured_at: _position, cells: _cells, linked_rows: _links, ...table }) =>
    title && table.capture_complete ? [{ ...table, title }] : []);
  const ledgerOrder = [...ledgerTables, ...blocked_after_tables].map(page => addressKey(page.url));
  const ledgerAddresses = new Set(ledgerOrder);
  const ledger = ledgerTables.length > 0 && ledgerTables.length === tables.size
    && !unread.length && !pending.length && ledgerAddresses.size === ledgerOrder.length
    && [...destinations.keys(), ...blockedAt.keys()].every(url => ledgerAddresses.has(url))
    && [...reached].filter(url => ledgerAddresses.has(url)).every((url, i) => ledgerOrder[i] === url)
    ? { tables: ledgerTables, blocked: blocked_after_tables } : undefined;
  const evidence = (input: BrowserTableInputs): BrowserTableEvidence => ({ input, blocked_after_tables, ...(ledger ? { ledger } : {}) });
  if (matchColumns && !unread.length && !pending.length && tables.size === snapshots.length) {
    const grouped = rowsByKey(snapshots, matchColumns);
    if (grouped) {
      const matched = { ...bounded, rows_by_key: grouped };
      const [first, ...other] = captures;
      if (first && grouped.rows.length > 0) {
        const step: BrowserDataStep = { do: 'data', source: first.data_ref, pipeline: [
          ...other.map(capture => ({ transform: 'array.concat' as const, other: { data_ref: capture.data_ref } })),
          { transform: 'table.project', columns: matchColumns },
          { transform: 'table.deduplicate', keys: matchColumns, empty_keys: 'error' },
        ] };
        const withKeys = { ...matched, captured_key_set: { step, key_count: grouped.rows.length,
          note: 'Keys include all captured sources. Keep their original rows and coverage.' } };
        if (JSON.stringify(withKeys).length <= TABLE_MATCH_INPUTS_CHARS && parseBrowserActSteps([step]).ok) return evidence(withKeys);
      }
      if (JSON.stringify(matched).length <= TABLE_MATCH_INPUTS_CHARS) return evidence(matched);
    }
  }
  if (multipleSources && !matchColumns && !unread.length && !unavailable.size) {
    const columns = JSON.stringify(snapshots.at(-1)?.columns);
    const matching = [...tables.values()].filter(table => JSON.stringify(table.columns) === columns);
    const sources = new Set(matching.map(table => addressKey(table.url)));
    const requested = pending.length ? requestedListingComparison(request) : undefined;
    const listing = requested ? listings.get(requested) : undefined;
    const start = requested ? observedListingRows.get(requested) : undefined;
    const successor = listing && observedListingRows.get(listing.next);
    const details = new Set([...start?.addresses ?? [], ...successor?.addresses ?? []].map(addressKey));
    // Once every observed row destination has a retained detail table, the
    // two index views can still supply links without competing for capture.
    const detailComparison = listing && start && successor && !listings.has(listing.next)
      && JSON.stringify(start.columns) === JSON.stringify(successor.columns)
      && pending.every(source => (addressKey(source.url) === requested || addressKey(source.url) === listing.next)
        && JSON.stringify(source.columns) === JSON.stringify(start.columns))
      && sources.size === details.size && [...sources].every(url => details.has(url));
    if ((!pending.length || detailComparison) && matching.length >= 2 && matching.length <= 4 && sources.size === matching.length
      && matching.every(table => table.capture_complete && table.cells !== undefined && !table.linked_rows)) {
      const [first, ...rest] = matching;
      const step: BrowserDataStep = { do: 'data', as: BROWSER_TABLE_COMBINATION, source: first!.data_ref,
        pipeline: rest.map(table => ({ transform: 'table.concat', schema: 'strict', other: { data_ref: table.data_ref } })) };
      const combined = { combine_tables: { step,
        note: 'In a data-only call, source:"$combine_tables" includes this merge first. Then filter or compare its captured rows.' },
        ...bounded, ...(detailComparison ? { observed_without_rows: undefined } : {}) };
      if (JSON.stringify(combined).length <= TABLE_INPUTS_CHARS && parseBrowserActSteps([step]).ok) return evidence(combined);
    }
  }
  if (multipleSources || refused.length || bounded.unread_row_links || context.captures.some(capture => capture.rate_basis)) return evidence(bounded);
}

const actTool = /^(?:recued-core|kitchen)\/act-on-web-page$/u;
const samePlan = (left: unknown, right: unknown): boolean =>
  left !== undefined && right !== undefined && canonicalJSONStringify(left) === canonicalJSONStringify(right);

function preservesKeys(step: BrowserActStep | undefined, columns: readonly string[]): step is BrowserDataStep & { source: string } {
  if (step?.do !== 'data' || !step.source || step.select || step.return || step.pipeline?.length !== 1) return false;
  const [map] = step.pipeline;
  if (map?.transform !== 'map' || map.array !== undefined || map.apply !== undefined || map.output_field !== undefined
    || !isObject(map.expression)) return false;
  const expression = map.expression;
  return columns.every(column => {
    const value = expression[column];
    if (typeof value !== 'string') return false;
    const [ref, other] = browserItemReferences(value) ?? [];
    return ref !== undefined && !other && ref.start === 0 && ref.end === value.length
      && ref.path.length === 1 && ref.path[0] === column;
  });
}

/** Reconcile the full observed key set after a checked join dropped rows.
 * Only recover the same captures and exact authored keys. */
function checkedMatchPlan(call: ChatPriorToolCall | undefined, captures: readonly TableInput[],
  keySet: BrowserDataStep, keys: readonly string[]) {
  if (!call || call.tier !== 2 || call.status !== 'ok' || !actTool.test(call.tool_name) || !isObject(call.args)
    || !isObject(call.result) || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false
    || !Array.isArray(call.result.errors) || call.result.errors.length !== 1) return;
  const [error] = call.result.errors;
  if (!isObject(error) || !isObject(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const detail = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const failure = detail?.data_failure, batch = detail?.batch_progress;
  if (failure?.transform !== 'table.join' || !batch || batch.effects.length || detail?.post_action || detail?.failure_observation
    || detail?.completed_files?.length || call.result.browser_state || call.result.browser_observation
    || !failure.checked_join?.omissions.some(item => item.right_rows_omitted > 0)) return;
  const original = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!original.ok || original.steps.length !== batch.total_steps || original.steps[batch.failed_step - 1]?.do !== 'data'
    || batch.completed_steps.some(index => original.steps[index - 1]?.do !== 'data')) return;
  const retry = failure.repair_step;
  const joins = retry?.pipeline?.slice(0, failure.operation);
  if (!retry?.source || !joins || joins.length + 1 !== captures.length) return;
  const operands = [retry.source];
  for (const join of joins) {
    if (join.transform !== 'table.join' || join.array !== undefined || !isObject(join.other)
      || Object.keys(join.other).length !== 1 || typeof join.other.data_ref !== 'string'
      || (join.on !== undefined ? !samePlan(join.on, keys) : !samePlan(join.left_keys, keys) || !samePlan(join.right_keys, keys))) return;
    operands.push(join.other.data_ref);
  }
  const known = new Map(captures.map(capture => [capture.data_ref, capture.rows]));
  const receipts = new Map(detail?.completed_data?.map(item => [item.data_ref, item]));
  const sourceOf = (ref: string): string | undefined => {
    if (known.has(ref)) return ref;
    const receipt = receipts.get(ref);
    if (!receipt || receipt.from !== 'data' || receipt.kind !== 'array' || !receipt.source_complete
      || !batch.completed_steps.includes(receipt.step)) return;
    const authored = original.steps[receipt.step - 1];
    if (preservesKeys(authored, keys) && known.get(authored.source) === receipt.row_count) return authored.source;
  };
  const resolved = operands.map(sourceOf);
  if (resolved.some(ref => ref === undefined) || new Set(resolved).size !== captures.length) return;
  const plan = capturedBrowserMatchPlan(captures, keySet, keys);
  return plan && { ...plan, tool: call.tool_name };
}

/** Join on the caller's proved keys, retaining the capture associated with each column prefix. */
export function capturedBrowserMatchPlan(captures: readonly TableInput[], keySet: BrowserDataStep, keys: readonly string[]) {
  const sources = captures.map((capture, i) => ({ prefix: 'source_' + (i + 1) + '_', ...capture }));
  const outputColumns = [...keys, ...sources.flatMap(source => source.columns.map(column => source.prefix + column))];
  if (new Set(outputColumns).size !== outputColumns.length) return;
  const step: BrowserDataStep = { ...keySet, pipeline: [...(keySet.pipeline ?? []), ...sources.map(source => ({
    transform: 'table.join' as const, on: keys, other: { data_ref: source.data_ref }, right_prefix: source.prefix, join_type: 'left',
  }))] };
  if (!parseBrowserActSteps([step]).ok) return;
  return { step, sources: sources.map(({ url, prefix }) => ({ url, prefix })) };
}

/** Offer a witnessed table capture when a refused enrichment used a table
 * with zero key overlap. The read still has to establish the actual keys. */
export function browserEnrichmentInputRecovery(call: ChatPriorToolCall | undefined, inputs: BrowserTableInputs | undefined) {
  if (!inputs?.observed_without_rows?.length || !call || call.tier !== 2 || call.status !== 'ok' || !actTool.test(call.tool_name)
    || !isObject(call.result) || call.result.recipe_id !== 'act-on-web-page' || call.result.success !== false
    || !Array.isArray(call.result.errors) || call.result.errors.length !== 1) return;
  const [error] = call.result.errors;
  if (!isObject(error) || !isObject(error.source) || error.source.ingredient_slug !== 'dom-act') return;
  const detail = readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details;
  const fault = detail?.data_failure, keys = fault?.enrichment_keys;
  if (!fault || keys?.matched_left_rows !== 0 || !fault.fields_complete || detail?.batch_progress?.effects.length
    || detail?.completed_files?.length) return;
  const source = inputs.captures.find(table => table.data_ref === fault.input_operand?.data_ref);
  if (!source?.capture_complete || source.rows !== keys.right_rows || !source.columns.includes(keys.right_key)
    || !samePlan(source.columns, fault.input_fields.map(field => field.name))) return;
  const [target, alternative] = inputs.observed_without_rows.filter(table => samePlan(table.columns, source.columns)
    && !inputs.captures.some(capture => addressKey(capture.url) === addressKey(table.url) && samePlan(capture.columns, table.columns)));
  if (!target || alternative) return;
  return { state: 'enrichment_capture_needed', ...keys,
    next_call: { tool: call.tool_name, args: { steps: [target.capture] } },
    note: 'The selected right table has no matching keys. Capture the previously observed table with these columns and check its keys before retrying. In fields, map each output name to an observed right-hand column.' };
}

/** Publish executable, coverage-matched inputs and acknowledge the exact
 * receipt after the read-only reconciliation has run. */
export function browserObservedMatchRecovery(calls: readonly ChatPriorToolCall[], inputs: BrowserTableInputs | undefined, request: string) {
  if (!inputs || !('captured_key_set' in inputs) || !inputs.captured_key_set || !inputs.requested_match_columns
    || !/\b(?:account for|include|cover|evaluate|reconcile)\s+(?:all|every)\s+(?:(?:in-scope|observed|matching)\s+)?(?:candidates?|records?|entries|items|matches|keys)\b/iu.test(request)) return;
  if (!inputs.rows_by_key?.rows.every(row => row.by_capture.every(matches => matches.length <= 1))) return;
  const { step: keySet, key_count } = inputs.captured_key_set;
  const last = calls.at(-1);
  const required = checkedMatchPlan(last, inputs.captures, keySet, inputs.requested_match_columns);
  const ready = required ? undefined : checkedMatchPlan(calls.at(-2), inputs.captures, keySet, inputs.requested_match_columns);
  const plan = required ?? ready;
  if (!plan) return;
  const knownUrls = new Set(plan.sources.map(source => source.url));
  const unavailable = (inputs.unavailable ?? []).filter(item => 'source_url' in item
    && typeof item.source_url === 'string' && knownUrls.has(item.source_url));
  const evidence = { key_count, keys: inputs.requested_match_columns, sources: plan.sources, ...(unavailable.length ? { unavailable } : {}) };
  if (required) return { state: 'captured_matches_needed', ...evidence,
    next_call: { tool: required.tool, args: { steps: [required.step] } },
    note: 'The checked left join omitted observed matching keys. Run this data-only step to start from every captured key and match each source. Keep unavailable pages separate in the source record.' };
  if (!last || last.tier !== 2 || last.tool_name !== plan.tool || last.status !== 'ok' || !isObject(last.args)
    || !samePlan(last.args.steps, [plan.step]) || !isObject(last.result) || last.result.recipe_id !== 'act-on-web-page'
    || last.result.success !== true || !isObject(last.result.output) || !Array.isArray(last.result.output.render)) return;
  const [output, other] = last.result.output.render.filter(item => isObject(item) && item.type === 'json');
  const result = output?.data;
  if (other || !isObject(result) || result.done !== 1 || result.of !== 1 || !Array.isArray(result.data) || result.data.length !== 1) return;
  const [data] = result.data;
  if (!isObject(data) || data.step !== 1 || data.kind !== 'array' || data.row_count !== key_count || data.source_complete !== true
    || typeof data.data_ref !== 'string' || !BROWSER_DATA_REF.test(data.data_ref)) return;
  return { state: 'captured_matches_ready', ...evidence, data_ref: data.data_ref,
    note: 'Use these retained rows for the requested decisions. Source prefixes correspond to the observed source URLs. Report unavailable continuations separately and keep unanswered matches unresolved where coverage is incomplete.' };
}

/** Display the checked refusal once without competing executable advice.
 * The original dispatch and its authored steps remain available to the audit and compiler. */
export function projectObservedMatchRefusal(call: ChatPriorToolCall): ChatPriorToolCall {
  const run = call.result;
  if (!isObject(run) || !Array.isArray(run.errors) || run.errors.length !== 1) return call;
  const [error] = run.errors;
  if (!isObject(error) || !isObject(error.details) || !isObject(error.details.data_failure)) return call;
  const { repair_step: _repair, schema_step: _schema, ...failure } = error.details.data_failure;
  const { steps: _steps, browser_guidance: _guidance, ...result } = run;
  return { ...call, args: {}, result: {
    ...result,
    browser_attention: {
      ...(isObject(result.browser_attention) ? result.browser_attention : {}),
      kind: 'observed_join_refusal',
      note: 'This join stopped after omitting observed keys. Continue from browser_recovery for the captured match set.',
    },
    errors: [{ ...error, details: { ...error.details, data_failure: failure } }],
  } };
}
