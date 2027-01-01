import { isBrowserReadState, type BrowserDetailOptions } from '@recued/contracts';
import { inspectDetailRecord } from './browser-collect.js';
import { browserDataError, type BrowserDataAccess, type BrowserDataStore } from './browser-data-store.js';

type Item = {
  row: number;
  url: string;
  state: 'pending' | 'read' | 'excluded' | 'inaccessible' | 'unverified';
  evidence?: BrowserDetailOptions['exclude'];
  reason?: string;
  field?: string;
  fields?: Record<string, string>;
  status?: number;
  data_ref?: string;
};

/** Resolve the original collection even on resume. The store tags the two
 * direct captures. Projected copies, authored rows and other data refs have
 * no such authority, even if the visible rows happen to be identical. */
export const prepareDetailVisits = (store: BrowserDataStore, scope: BrowserDataAccess, ref: string, options: BrowserDetailOptions) => {
  const previous = store.read(scope, ref);
  const resume = previous.details?.kind === 'visits';
  if (resume && options.exclude) throw browserDataError('the exclusion rule is fixed by the first detail read');
  if (resume && options.verify) throw browserDataError('the verification rule is fixed by the first detail read');
  const verify = previous.details?.kind === 'visits' ? previous.details.verify : options.verify;
  const listing = previous.details?.kind === 'visits' ? store.read(scope, previous.details.listing_ref) : previous;
  const { details, descriptor, value } = listing;
  if (details?.kind !== 'listing' || !descriptor.source_complete || !Array.isArray(value) || value.length !== details.urls.length) {
    throw browserDataError('track_details requires an original complete unfiltered collection of 1–20 distinct same-origin links or its detail progress reference');
  }
  const listing_ref = descriptor.data_ref;
  const identities: string[] = [];
  if (verify) {
    const key = verify.identity.field;
    for (const row of value) {
      const text = Object.hasOwn(row, key) && typeof row[key] === 'string' ? row[key].replace(/\s+/g, ' ').trim() : '';
      if (!text || text.endsWith('…') || identities.includes(text)) {
        throw browserDataError('the detail identity field must be one distinct, complete text value on every listing row');
      }
      identities.push(text);
    }
  }
  const rule = options.exclude;
  const items: Item[] = resume ? previous.value as Item[] : details.urls.map((url, index): Item => {
    const row = index + 1;
    if (rule) {
      const record = value[index];
      if (!Object.hasOwn(record, rule.field) || typeof record[rule.field] !== 'string') {
        throw browserDataError('the exclusion field must be captured as one text value on every listing row');
      }
      if (record[rule.field] === rule.equals) return { row, url, state: 'excluded', evidence: rule };
    }
    return { row, url, state: 'pending' };
  });
  const selected = items.filter(item => item.state === 'pending').slice(0, options.limit);
  const verifyReadRefs = () => {
    for (const item of items) if (item.state === 'read') store.describe(scope, item.data_ref!);
  };
  verifyReadRefs();
  return {
    checked: !!verify,
    bridge: details.bridge_id,
    addresses: selected.map(item => item.url),
    observe(index: number, expectedPage: string, answer: Record<string, unknown>, snapshot?: unknown) {
      const item = selected[index - 1]!;
      const state = isBrowserReadState(answer.read_state) ? answer.read_state : undefined;
      const status = state?.document_response_status;
      item.state = 'unverified';
      if (answer.page !== expectedPage || answer.url !== item.url) {
        item.reason = 'unexpected_page';
        return;
      }
      if (status !== undefined) item.status = status;
      if (status !== undefined && status >= 400) {
        item.state = 'inaccessible';
        item.reason = 'http_error';
      } else if (status !== 200) item.reason = 'response_unconfirmed';
      else if (state?.source !== 'bridge_read' || state.loading !== false || state.settled !== true) item.reason = 'not_settled';
      else if (state.scope.kind !== 'page_text' || state.truncated !== false || state.complete !== true
        || typeof answer.text !== 'string' || !answer.text.trim()) item.reason = 'incomplete_read';
      else if (answer.data_source_complete !== true || typeof answer.data_ref !== 'string') item.reason = 'data_unavailable';
      else {
        if (verify) {
          const raw = snapshot as Record<string, unknown> | undefined;
          if (raw?.page !== expectedPage || raw.url !== item.url || raw.truncated !== false || typeof raw.html !== 'string') {
            item.reason = 'incomplete_read';
            return;
          }
          try {
            const result = inspectDetailRecord(verify, identities[item.row - 1]!, raw.html);
            if ('reason' in result) {
              item.reason = result.reason;
              if (result.field) item.field = result.field;
              return;
            }
            item.fields = result.fields;
          } catch {
            // The bounded selector walk can reject an unusually complex page.
            item.reason = 'page_incomplete';
            return;
          }
        }
        item.state = 'read';
        item.data_ref = answer.data_ref;
      }
    },
    finish() {
      // An unresolved visit is evidence too. It is not another pending
      // navigation and cannot be cleared by a later successful item.
      const counts = { read: 0, pending: 0, excluded: 0, inaccessible: 0, unverified: 0 };
      for (const item of items) counts[item.state]++;
      const complete = counts.read + counts.excluded === items.length;
      const summary = { listing_ref, total: items.length, ...counts, complete,
        ...(verify ? { verification: { identity_field: verify.identity.field, required_fields: Object.keys(verify.fields) } } : {}) };
      // Keep values available to data steps without repeating up to 160k
      // characters on every resume or adding them to a model's receipt.
      const report = (data_ref: string) => ({ ...summary, data_ref, items: items.map(({ fields: _fields, ...item }) => item) });
      if (resume && !selected.length) return report(ref);
      verifyReadRefs();
      const source = descriptor.sources[0]!;
      const saved = store.keep(scope, items, [{ ...source, complete, coverage: { detail_progress: summary } }],
        [listing_ref, ...items.flatMap(item => item.data_ref ? [item.data_ref] : [])],
        undefined, undefined, { details: { kind: 'visits', listing_ref, ...(verify && { verify }) } });
      return report(saved.descriptor.data_ref);
    },
  };
};
