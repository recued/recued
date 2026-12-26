import { describe, expect, it, vi } from 'vitest';
import type {
  RecordsFriendlyRecord,
  RecordsGlobalQuotaSnapshot,
  RecordsNamespaceView,
  RecordsOwnerRecordDiagnostics,
  RecordsOwnerSearchRequest,
  RecordsSearchResult,
  RecordsSchemaSnapshot,
} from '@recued/contracts';
import { RECORDS_QUOTA_NO_LIMIT } from '@recued/contracts';
import { formatClientDateTime, formatExactDateTime } from '@recued/ui-shared';
import { bootstrapDataRoute } from '../bootstrap-data-route.js';
import { initialRecordsBrowseState } from '../records-view-controls.js';
import {
  RECORDS_EXPLORER_STYLES,
  RECORDS_KIND_PANEL_ATTR,
  renderRecordsExplorer,
  renderTriggeredRun,
  type RecordsExplorerState,
} from '../records-explorer.js';

const schema: RecordsSchemaSnapshot = {
  decimal_scale: 4,
  entities: {
    job: {
      kind: 'job',
      fields: [
        { key: 'id', slot: 'pk', kind: 'id', required: true },
        { key: 'title', slot: 's1', kind: 'string', required: true },
        { key: 'customer.email', slot: 's2', kind: 'string', required: true, privacy: 'email' },
        { key: 'amount', slot: 'dec1', kind: 'decimal', required: true },
        { key: 'parent', slot: 'r1', kind: 'ref', required: false },
      ],
    },
  },
};

describe('a recipe a change started', () => {
  const started = (last_attempt?: { outcome: 'skipped' | 'awaiting_approval'; run_id?: string }) =>
    renderTriggeredRun({ recipe_id: 'stamp-decision-review', status: 'delivered', ...(last_attempt ? { last_attempt } : {}) });

  it('opens the run it started, one that found nothing to do included', () => {
    expect(started({ outcome: 'skipped', run_id: 'run-1' })).toMatch(/· Skipped <a href="[^"]*run-1[^"]*">Open run<\/a>/);
    expect(started({ outcome: 'awaiting_approval', run_id: 'run-2' })).toMatch(/· Paused for approval <a href="[^"]*run-2/);
  });

  it('and offers none where the recipe never ran', () => {
    expect(started({ outcome: 'skipped' })).toBe('<code>stamp-decision-review</code> · Skipped');
    expect(started()).toBe('<code>stamp-decision-review</code> · Delivered');
  });
});

const namespace = (publisher: string): RecordsNamespaceView => ({
  owner: { publisher, pack_slug: 'same-board' },
  state: {
    state: 'ready',
    version: 3,
    storage_schema_hash: 'a'.repeat(64),
    declaration_hash: 'b'.repeat(64),
  },
  activation_generation: 2,
  state_generation: 4,
  quota: {
    row_count: 1,
    payload_bytes: 42,
    row_limit: 100,
    byte_limit: 1_000,
    outbox_count: 0,
    outbox_limit: 100,
    data_generation: 1,
  },
  schema,
  artifact_digest: 'artifact',
  subscriber_digest: 'subscriber',
  updated_at: 1_800_000_000_000,
});

const record: RecordsFriendlyRecord = {
  id: 'job-1',
  title: 'Prepare quote',
  customer: { email: 'alice@example.test' },
  amount: '9.0000',
  parent: 'job/job-0',
  _record: {
    entity: 'job',
    version: 3,
    revision: 1,
    created_at: 1_800_000_000_000,
    updated_at: 1_800_000_000_100,
  },
};

const globalQuota: RecordsGlobalQuotaSnapshot = {
  row_count: 2,
  payload_bytes: 84,
  outbox_count: 1,
  reserved_payload_bytes: 16,
  row_limit: 10_000,
  byte_limit: 1_000_000,
  outbox_limit: 1_000,
};

const state = (overrides: Partial<RecordsExplorerState> = {}): RecordsExplorerState => ({
  ...initialRecordsBrowseState(),
  namespaces: [namespace('publisher-a'), namespace('publisher-b')],
  globalQuota,
  selectedNamespace: namespace('publisher-a'),
  kinds: [{ kind: 'job', rows: 1, payload_bytes: 42 }],
  selectedKind: 'job',
  records: [record],
  detail: null,
  diagnostics: null,
  outbox: {
    pending: 1,
    delivered: 2,
    dead_letter: 1,
    total_retries: 3,
    oldest_pending_at: 1_800_000_000_000,
    oldest_pending_age_ms: 60_000,
    events: [],
  },
  outboxOpen: false,
  outboxRefreshing: false,
  changes: null,
  selectedReviewEventIds: [],
  changesOpen: false,
  changesRefreshing: false,
  reviewMark: null,
  canMarkReviewed: false,
  markingReviewed: false,
  retention: { job: { mode: 'keep' } },
  loading: false,
  loadingNamespaceKey: null,
  loadingKind: null,
  deletePending: false,
  deleting: false,
  exporting: false,
  exportingAction: null,
  retiringEventId: null,
  retiringEventBusy: false,
  purgePending: false,
  purgeConfirmation: '',
  purging: false,
  canDelete: true,
  canExport: true,
  canRetireEvents: true,
  canPurge: true,
  ...overrides,
});

describe('D-221 #data Records explorer', () => {
  it('uses escaped schema labels in the table and detail while retaining raw keys in diagnostics', () => {
    const labelled = { ...namespace('publisher-a'), schema: { ...schema, entities: { job: {
      ...schema.entities.job!, fields: schema.entities.job!.fields.map(field => field.key === 'title'
        ? { ...field, label: 'Work <title>' } : field),
    } } } };
    const list = renderRecordsExplorer(state({ selectedNamespace: labelled }));
    expect(list).toContain('<th scope="col">Work &lt;title&gt;</th>');
    expect(list).toContain('<th scope="col">Record ID</th>');
    expect(list).toContain('<th scope="col">Amount</th>');
    expect(list).not.toContain('<title>');
    expect(list).not.toContain('alice@example.test');
    const detail = renderRecordsExplorer(state({ selectedNamespace: labelled, detail: record }));
    expect(detail).toContain('<dt>Work &lt;title&gt; ');
    expect(detail).toContain('&quot;key&quot;: &quot;title&quot;');
  });

  it('offers filter recovery only for an applied filtered query and locks it during reader work', () => {
    const filtered = { ...initialRecordsBrowseState({ filters: { title: { op: 'prefix', value: 'missing' } } }), records: [] };
    const html = renderRecordsExplorer(state(filtered));
    expect(html).toContain('No records match the applied filters.');
    expect(html).toContain('data-action="records-clear-filters">Clear filters</button>');
    for (const flag of ['exporting', 'outboxRefreshing', 'changesRefreshing', 'markingReviewed'] as const) {
      const busy = renderRecordsExplorer(state({ ...filtered, [flag]: true }));
      expect(busy).toContain('data-action="records-clear-filters" aria-disabled="true"');
    }
    const loading = renderRecordsExplorer(state({ ...filtered, loading: true }));
    expect(loading).toContain('Loading results…');
    expect(loading).not.toContain('data-action="records-clear-filters"');
    const unfiltered = renderRecordsExplorer(state({ records: [], view: { filters: {} } }));
    expect(unfiltered).toContain('No records in this kind.');
    expect(unfiltered).not.toContain('data-action="records-clear-filters"');
    const failed = renderRecordsExplorer(state({ ...filtered, error: 'Read unavailable' }));
    expect(failed).toContain('No records are shown. Check the message above.');
    expect(failed).not.toContain('No records match');
  });

  // ⛔ THE QUOTA LINES ARE THE ONLY PLACE THIS SCREEN SPEAKS IN BYTES, and they
  // used to read `42 / 1,000 bytes` / `1,048,576 / 10,000,000 bytes` — digit
  // soup at the width a ceiling actually has. Pin the RENDERED text: nothing
  // asserted it before, so the formatter could be dropped silently.
  it('renders every quota byte value at human scale, not as a raw count', () => {
    const html = renderRecordsExplorer(state({
      selectedNamespace: {
        ...namespace('publisher-a'),
        quota: {
          row_count: 1,
          payload_bytes: 1_572_864,     // 1.5 MB
          row_limit: 100,
          byte_limit: 5 * 1024 * 1024,  // 5.0 MB
          outbox_count: 0,
          outbox_limit: 100,
          data_generation: 1,
        },
      },
      globalQuota: {
        row_count: 2,
        payload_bytes: 2 * 1024 * 1024 * 1024,        // 2.00 GB
        outbox_count: 1,
        reserved_payload_bytes: 40 * 1024,            // 40 KB
        row_limit: 10_000,
        byte_limit: 1024 * 1024 * 1024 * 1024,        // 1.00 TB
        outbox_limit: 1_000,
      },
    }));
    expect(html).toContain('1.5 MB / 5.0 MB');
    expect(html).toContain('2.00 GB / 1.00 TB');
    expect(html).toContain('<dt>Migration reserve</dt><dd>40 KB</dd>');
    // The bare unit word is gone with the raw number — the value carries it now.
    expect(html).not.toContain(' bytes');
  });

  // ⛔ THE GLOBAL LIMITS HAVE NO DEFAULT. Unset, they arrive as `RECORDS_QUOTA_NO_LIMIT`, and
  // this read "All Records rows 0 / 9,007,199,254,740,991 0%" and "All payload 0 B / 8192.00 TB"
  // on a fresh server. Every fixture above sets a limit, which is why nothing caught it.
  it('says "no limit" for a limit nobody set, never the number that stands for it', () => {
    const html = renderRecordsExplorer(state({
      globalQuota: {
        row_count: 1_234,
        payload_bytes: 2048,
        outbox_count: 0,
        reserved_payload_bytes: 0,
        row_limit: RECORDS_QUOTA_NO_LIMIT,
        byte_limit: RECORDS_QUOTA_NO_LIMIT,
        outbox_limit: RECORDS_QUOTA_NO_LIMIT,
      },
    }));
    expect(html).toContain('<dt>All Records rows</dt><dd>1,234 <small>no limit</small></dd>');
    expect(html).toContain('<dt>All payload</dt><dd>2 KB <small>no limit</small></dd>');
    expect(html).toContain('<dt>All event backlog</dt><dd>0 <small>no limit</small></dd>');
    expect(html).not.toMatch(/9,007,199|9007199|8192\.00 TB/);
    // A pack's own limits are real (its defaults), and keep their "used / limit · %".
    expect(html).toContain('<dt>Rows</dt><dd>');
    expect(html).toMatch(/<dt>Rows<\/dt><dd>[\d,]+ \/ [\d,]+ <small>\d+%<\/small>/);
  });

  it('names each pack the way the owner knows it, and keeps its full ref as the identity', () => {
    const named = (publisher: string): RecordsNamespaceView => ({ ...namespace(publisher), display_name: 'Job Board' });
    const html = renderRecordsExplorer(state({
      namespaces: [named('publisher-a'), named('publisher-b')],
      selectedNamespace: named('publisher-a'),
      kinds: [{ kind: 'customer_invoice', rows: 2, payload_bytes: 84 }],
      selectedKind: null,
    }));
    expect(html).toContain('<option value="publisher-a/same-board" selected>Job Board · publisher-a · ready · v3</option>');
    expect(html).toContain('<option value="publisher-b/same-board">Job Board · publisher-b · ready · v3</option>');
    expect(html).toContain('<h3>Job Board</h3><p>by publisher-a · ready · v3</p>');
    // A record kind reads as words too.
    expect(html).toMatch(/data-records-kind="customer_invoice"[^>]*>\s*Customer invoice <span>2<\/span>/);
  });

  it('falls back to the pack’s slug made readable when the server does not name it', () => {
    const html = renderRecordsExplorer(state());
    expect(html).toContain('>Same board · publisher-a · ready · v3</option>');
    expect(html).toContain('<h3>Same board</h3>');
  });

  it('gives Records controls a consistent full-size interaction target', () => {
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-explorer button{box-sizing:border-box;min-height:36px',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-explorer summary{box-sizing:border-box;min-height:36px',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-explorer input{box-sizing:border-box;min-height:38px',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-detail pre{box-sizing:border-box;max-width:100%;min-width:0;overflow:auto',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-explorer .records-ref-link,'
        + '.records-explorer .records-ref-link:hover:not([aria-disabled=true])'
        + '{border:0;padding:0',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-detail header{display:flex;justify-content:space-between;'
        + 'align-items:flex-start',
    );
    expect(RECORDS_EXPLORER_STYLES).toContain(
      '.records-purge-confirm input{width:100%;max-width:360px;min-width:0}',
    );
    const html = renderRecordsExplorer(state());
    expect(html).toContain(
      '<section class="records-content" aria-label="Record contents">',
    );
    expect(html).not.toContain('<main>');
  });

  it('groups by full pack ref, preserves exact decimals, and masks PII in list previews', () => {
    const html = renderRecordsExplorer(state());
    expect(html).toContain('publisher-a');
    expect(html).toContain('publisher-b');
    expect(html).toContain('same-board');
    expect(html).toContain('9.0000');
    expect(html).toContain('••••');
    expect(html).toContain('email');
    expect(html).not.toContain('alice@example.test');
    expect(html).toContain('Global Records quota');
    expect(html).toContain('Migration reserve');
    expect(html).toContain('data-action="records-open-reference"');
    expect(html).toContain('data-recued-reference="action"');
    expect(html).toContain('data-recued-reference-id="job/job-0"');
    expect(html).toContain('aria-label="Open record job-1"');
    expect(html).not.toContain('<tr tabindex=');
    expect(html).toContain('1 pending');
    expect(html).toContain('1 dead-lettered');
  });

  it('links one roving kind tab stop to the selected records panel', () => {
    const html = renderRecordsExplorer(state({
      kinds: [
        { kind: 'invoice', rows: 2, payload_bytes: 84 },
        { kind: 'job', rows: 1, payload_bytes: 42 },
      ],
      selectedKind: 'job',
    }));
    const tab = (kind: string): string => {
      const marker = `data-records-kind="${kind}"`;
      const index = html.indexOf(marker);
      return html.slice(
        html.lastIndexOf('<button', index),
        html.indexOf('</button>', index),
      );
    };

    expect(tab('invoice')).toContain(
      'id="recued-records-kind-tab-invoice"',
    );
    expect(tab('invoice')).toContain(
      'aria-controls="recued-records-kind-panel"',
    );
    expect(tab('invoice')).toContain('aria-selected="false"');
    expect(tab('invoice')).toContain('tabindex="-1"');
    expect(tab('job')).toContain('aria-selected="true"');
    expect(tab('job')).toContain('tabindex="0"');
    expect(html).toMatch(
      new RegExp(
        `${RECORDS_KIND_PANEL_ATTR}=""\\s+`
          + 'id="recued-records-kind-panel"\\s+role="tabpanel"',
      ),
    );
    expect(html).toContain(
      'aria-labelledby="recued-records-kind-tab-job"',
    );
  });

  it('reveals classified values only in an owner-opened detail and shows CAS metadata', () => {
    const diagnostics: RecordsOwnerRecordDiagnostics = {
      raw_slots: {
        s1: 'Prepare quote',
        s2: 'alice@example.test',
        dec1: '90000',
        r1: 'job/job-0',
      } as unknown as RecordsOwnerRecordDiagnostics['raw_slots'],
      outgoing: [{
        source_entity: 'job', source_id: 'job-1', source_field: 'parent', source_slot: 'r1',
        target_entity: 'job', target_id: 'job-0',
      }],
      incoming: [{
        source_entity: 'job', source_id: 'job-2', source_field: 'parent', source_slot: 'r1',
        target_entity: 'job', target_id: 'job-1',
      }],
    };
    const html = renderRecordsExplorer(state({
      detail: record,
      diagnostics,
      deletePending: true,
      deleting: true,
    }));
    expect(html).toContain('alice@example.test');
    expect(html).toContain('id="records-detail-title" tabindex="-1"');
    expect(html).toMatch(/data-action="records-confirm-delete"\s+aria-disabled="true"\s+aria-busy="true"/);
    expect(html).toContain(
      'data-action="records-cancel-delete" aria-disabled="true"',
    );
    expect(html).toContain('Pack version 3 · revision 1');
    expect(html).toContain('1 incoming relationship will be checked');
    expect(html).toContain('Advanced raw-slot diagnostics');
    expect(html).toContain('&quot;dec1&quot;: &quot;90000&quot;');
    expect(html).toContain('job/job-2');
    expect(html).toContain('Export pack CSV');
  });

  it('keeps the initiating export focusable and marks sibling exports unavailable', () => {
    const html = renderRecordsExplorer(state({
      exporting: true,
      exportingAction: 'records-export-kind-csv',
    }));
    const initiatingStart = html.indexOf('data-action="records-export-kind-csv"');
    const initiating = html.slice(
      initiatingStart,
      html.indexOf('</button>', initiatingStart),
    );
    const siblingStart = html.indexOf('data-action="records-export-pack"');
    const sibling = html.slice(siblingStart, html.indexOf('</button>', siblingStart));
    expect(initiating).toContain('aria-disabled="true"');
    expect(initiating).toContain('aria-busy="true"');
    expect(initiating).toContain('Exporting…');
    expect(initiating).not.toContain(' disabled');
    expect(sibling).toContain('aria-disabled="true"');
    expect(sibling).not.toContain('aria-busy');
    expect(sibling).toContain('Export pack JSON');
  });

  it('keeps outbox refresh focusable while its read is pending', () => {
    const html = renderRecordsExplorer(state({
      outboxOpen: true,
      outboxRefreshing: true,
    }));
    const start = html.indexOf('data-action="records-refresh-outbox"');
    const button = html.slice(start, html.indexOf('</button>', start));
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-busy="true"');
    expect(button).toContain('Refreshing…');
    expect(button).not.toContain(' disabled');
  });

  it('identifies the exact pending Records namespace and kind without native disabling', () => {
    const namespaceHtml = renderRecordsExplorer(state({
      loadingNamespaceKey: 'publisher-b/same-board',
    }));
    const picker = namespaceHtml.slice(namespaceHtml.indexOf('<select'), namespaceHtml.indexOf('</select>'));
    expect(picker).toContain('aria-disabled="true"');
    expect(picker).toContain('aria-busy="true"');
    expect(picker).not.toMatch(/\sdisabled(?:=|\s|>)/);
    expect(picker).toContain('<option value="publisher-a/same-board" selected>');

    const kindHtml = renderRecordsExplorer(state({ loadingKind: 'job' }));
    const kindMarker = 'data-records-kind="job"';
    const kindMarkerIndex = kindHtml.indexOf(kindMarker);
    const pendingKind = kindHtml.slice(
      kindHtml.lastIndexOf('<button', kindMarkerIndex),
      kindHtml.indexOf('</button>', kindMarkerIndex),
    );
    expect(pendingKind).toContain('aria-disabled="true"');
    expect(pendingKind).toContain('aria-busy="true"');
    expect(pendingKind).not.toContain(' disabled');
  });

  it('preserves an orphaned-namespace purge confirmation while busy', () => {
    const orphaned: RecordsNamespaceView = {
      ...namespace('publisher-a'),
      state: {
        state: 'orphaned',
        last_version: 3,
        storage_schema_hash: 'a'.repeat(64),
        declaration_hash: 'b'.repeat(64),
      },
    };
    const html = renderRecordsExplorer(state({
      namespaces: [orphaned],
      selectedNamespace: orphaned,
      purgePending: true,
      purgeConfirmation: 'publisher-a/same-board',
      purging: true,
    }));
    const inputStart = html.indexOf('data-records-purge-confirmation');
    const input = html.slice(inputStart, html.indexOf('>', inputStart));
    const buttonStart = html.indexOf('data-action="records-confirm-purge"');
    const button = html.slice(buttonStart, html.indexOf('</button>', buttonStart));
    expect(input).toContain('value="publisher-a/same-board"');
    expect(input).toContain('readonly');
    expect(input).toContain('aria-disabled="true"');
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-busy="true"');
    expect(button).toContain('Purging…');
    expect(button).not.toContain(' disabled');
  });
});

interface FakeEl {
  innerHTML: string;
  textContent: string;
  children: FakeEl[];
  attrs: Map<string, string>;
  listeners: Map<string, Array<(event: Event) => void>>;
  parent: FakeEl | null;
  readonly firstChild: FakeEl | null;
  setAttribute(key: string, value: string): void;
  getAttribute(key: string): string | null;
  querySelector(selector: string): FakeEl | null;
  appendChild(child: FakeEl): FakeEl;
  removeChild(child: FakeEl): FakeEl;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  remove(): void;
}

const fakeElement = (): FakeEl => {
  const element: FakeEl = {
    innerHTML: '', textContent: '', children: [], attrs: new Map(), listeners: new Map(), parent: null,
    get firstChild() { return element.children[0] ?? null; },
    setAttribute(key, value) { element.attrs.set(key, value); },
    getAttribute(key) { return element.attrs.get(key) ?? null; },
    // This string-render fixture has no parsed descendants.
    querySelector() { return null; },
    appendChild(child) { child.parent = element; element.children.push(child); return child; },
    removeChild(child) { element.children.splice(element.children.indexOf(child), 1); child.parent = null; return child; },
    addEventListener(type, listener) { element.listeners.set(type, [...(element.listeners.get(type) ?? []), listener]); },
    removeEventListener(type, listener) {
      element.listeners.set(type, (element.listeners.get(type) ?? []).filter((entry) => entry !== listener));
    },
    remove() { if (element.parent) element.parent.removeChild(element); },
  };
  return element;
};

const fakeDocument = (): Document => {
  const styles: FakeEl[] = [];
  const head = {
    querySelector: () => styles[0] ?? null,
    appendChild: (element: FakeEl) => { styles.push(element); return element; },
  };
  return {
    head,
    createElement: () => fakeElement(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as Document;
};

describe('D-221 Records route control-plane seam', () => {
  const browsingRoute = (
    search: (args: RecordsOwnerSearchRequest) => Promise<RecordsSearchResult>,
    recordsExportCaller?: Parameters<typeof bootstrapDataRoute>[0]['recordsExportCaller'],
  ) => {
    const root = fakeElement();
    const broadcasts = new Map<string, () => void>();
    const definition = { tab: 'records' as const, owner: namespace('publisher-a').owner, entity: 'job',
      filters: { amount: { op: 'gte' as const, value: '0.0000' } }, sort: '-amount' };
    const route = bootstrapDataRoute({
      root: root as unknown as HTMLElement, document: fakeDocument(), initialTab: 'records',
      savedView: { id: 'view_00000000-0000-4000-8000-000000000001', name: 'Jobs', revision: 1, created_at: 1, updated_at: 1, definition },
      recordsNamespaceListCaller: async () => ({ namespaces: [namespace('publisher-a')], global_quota: globalQuota }),
      recordsKindListCaller: async () => ({ kinds: [{ kind: 'job', rows: 3, payload_bytes: 42 }] }),
      recordsSearchCaller: search, recordsExportCaller, sharedListCaller: async () => ({ entries: [] }),
      liveRefreshDebounceMs: 0,
      subscribe: (kind, handler) => {
        if (kind === 'warehouse' || kind === 'memory') broadcasts.set(kind, () => handler({} as never));
        return () => broadcasts.delete(kind);
      },
    });
    const click = (action: string) => {
      const control = { getAttribute: (key: string) => key === 'data-recued-data-action' ? action : null };
      const target = { closest: (selector: string) => selector === '[data-recued-data-action]' ? control : null };
      for (const listener of root.children[0]!.listeners.get('click') ?? []) listener({ target, preventDefault: () => {} } as unknown as Event);
    };
    return { root, route, click, definition, broadcast: (kind: string) => broadcasts.get(kind)?.() };
  };

  it('does not misreport a successful empty read as a load failure after an export fails', async () => {
    const search = vi.fn(async () => ({ records: [] }));
    const exporter = vi.fn(async () => { throw new Error('Export service unavailable'); });
    const { root, route, click, definition } = browsingRoute(search, exporter);
    await route.whenLoaded();
    expect(root.children[0]!.innerHTML).toContain('No records match the applied filters.');
    click('records-export-kind');
    await vi.waitFor(() => expect(root.children[0]!.innerHTML).toContain('Export service unavailable'));
    expect(root.children[0]!.innerHTML).not.toContain('Results could not be loaded.');
    expect(root.children[0]!.innerHTML).toContain('No records are shown. Check the message above.');
    expect(search).toHaveBeenCalledTimes(1);
    expect(exporter).toHaveBeenCalledTimes(1);
    expect(route.currentView()).toEqual(definition);
    route.dispose();
  });

  it('clears filters from a later page without its cursor, sort changes, or saved-view writes', async () => {
    const search = vi.fn<(args: RecordsOwnerSearchRequest) => Promise<RecordsSearchResult>>()
      .mockResolvedValueOnce({ records: [record], next_cursor: 'filtered-next' })
      .mockResolvedValueOnce({ records: [], prev_cursor: 'filtered-prev' })
      .mockResolvedValue({ records: [record], next_cursor: 'unfiltered-next' });
    const { route, click, definition } = browsingRoute(search);
    const original = structuredClone(definition);
    await route.whenLoaded();
    click('records-next-page'); await route.whenLoaded();
    click('records-clear-filters'); await route.whenLoaded();
    expect(search.mock.calls[2]![0]).toEqual({ owner: definition.owner, entity: 'job',
      sort: '-amount', limit: 100, include_orphaned: true });
    expect(route.currentView()).toEqual({ tab: 'records', owner: definition.owner, entity: 'job', sort: '-amount' });
    expect(definition).toEqual(original);
    route.dispose();
  });

  it('does not let background broadcasts reset a later page or an unfinished filter', async () => {
    const search = vi.fn<(args: RecordsOwnerSearchRequest) => Promise<RecordsSearchResult>>()
      .mockResolvedValueOnce({ records: [record], next_cursor: 'next-page' })
      .mockResolvedValueOnce({ records: [{ ...record, id: 'second-page' }], prev_cursor: 'previous-page' })
      .mockResolvedValue({ records: [record], next_cursor: 'fresh-page' });
    const { root, route, click, broadcast } = browsingRoute(search);
    await route.whenLoaded();
    click('records-next-page'); await route.whenLoaded();
    broadcast('warehouse'); await route.whenLoaded();
    expect(search).toHaveBeenCalledTimes(2);
    expect(root.children[0]!.innerHTML).toContain('Page 2');
    click('records-first-page'); await route.whenLoaded();
    expect(search).toHaveBeenCalledTimes(3);
    click('records-add-filter');
    broadcast('memory'); await route.whenLoaded();
    expect(search).toHaveBeenCalledTimes(3);
    expect(route.currentView()).toBeNull();
    expect(root.children[0]!.innerHTML).toContain('Unapplied changes');
    route.dispose();
  });

  it('allows background refreshes on the idle first page', async () => {
    const search = vi.fn(async () => ({ records: [record] }));
    const { route, broadcast } = browsingRoute(search);
    await route.whenLoaded();
    broadcast('warehouse'); await route.whenLoaded();
    expect(search).toHaveBeenCalledTimes(2);
    route.dispose();
  });

  it('keeps a failed page retryable with the same filters and cursors and refreshes from the start', async () => {
    const search = vi.fn<(args: RecordsOwnerSearchRequest) => Promise<RecordsSearchResult>>()
      .mockResolvedValueOnce({ records: [record], next_cursor: 'next-page' })
      .mockRejectedValueOnce(new Error('Records cursor is unknown or expired'))
      .mockResolvedValueOnce({ records: [{ ...record, id: 'second-page' }], prev_cursor: 'previous-page' })
      .mockResolvedValue({ records: [record], next_cursor: 'new-next-page' });
    const { root, route, click, definition } = browsingRoute(search);
    await route.whenLoaded();
    expect(search.mock.calls[0]![0]).toEqual({ owner: definition.owner, entity: 'job', filters: definition.filters,
      sort: '-amount', limit: 100, include_orphaned: true });
    click('records-next-page'); await route.whenLoaded();
    expect(root.children[0]!.innerHTML).toContain('cursor is unknown or expired');
    expect(root.children[0]!.innerHTML).toContain('Page 1');
    click('records-next-page'); await route.whenLoaded();
    expect(search.mock.calls[2]![0]).toEqual({ ...search.mock.calls[0]![0], cursor: 'next-page' });
    expect(root.children[0]!.innerHTML).toContain('Page 2');
    expect(route.currentView()).toEqual(definition);
    click('records-prev-page'); await route.whenLoaded();
    expect(search.mock.calls[3]![0].cursor).toBe('previous-page');
    click('records-first-page'); await route.whenLoaded();
    expect(search.mock.calls[4]![0]).not.toHaveProperty('cursor');
    expect(route.currentView()).toEqual(definition);
    route.dispose();
  });

  it('ignores duplicate page clicks and discards an old page after leaving Records', async () => {
    let resolve!: (result: RecordsSearchResult) => void;
    const deferred = new Promise<RecordsSearchResult>(done => { resolve = done; });
    const search = vi.fn<(args: RecordsOwnerSearchRequest) => Promise<RecordsSearchResult>>()
      .mockResolvedValueOnce({ records: [record], next_cursor: 'next-page' }).mockReturnValueOnce(deferred);
    const { root, route, click } = browsingRoute(search);
    await route.whenLoaded();
    click('records-next-page'); click('records-next-page');
    const pending = route.whenLoaded();
    expect(search).toHaveBeenCalledTimes(2);
    await route.selectTab('shared');
    resolve({ records: [{ ...record, id: 'obsolete-page' }], prev_cursor: 'old-previous' });
    await pending;
    expect(route.activeTab()).toBe('shared');
    expect(root.children[0]!.innerHTML).not.toContain('obsolete-page');
    expect(route.currentView()).toEqual({ tab: 'shared' });
    route.dispose();
  });

  it.each(['pack', 'kind'] as const)('keeps a changed saved-view %s pinned through repeated unavailability', async (missing) => {
    const root = fakeElement();
    const first = namespace('publisher-a');
    const second = { ...namespace('publisher-b'), schema: { ...schema, entities: {
      ...schema.entities, invoice: { ...schema.entities.job!, kind: 'invoice' },
    } } };
    let namespaces = [first, second];
    const search = vi.fn(async () => ({ records: [record] }));
    const route = bootstrapDataRoute({
      root: root as unknown as HTMLElement, document: fakeDocument(), initialTab: 'records',
      savedView: { id: 'view_00000000-0000-4000-8000-000000000001', name: 'Original', revision: 1, created_at: 1, updated_at: 1,
        definition: { tab: 'records', owner: first.owner, entity: 'job' } },
      recordsNamespaceListCaller: async () => ({ namespaces, global_quota: globalQuota }),
      recordsKindListCaller: async () => ({ kinds: [{ kind: 'job', rows: 1, payload_bytes: 42 }, { kind: 'invoice', rows: 0, payload_bytes: 0 }] }),
      recordsSearchCaller: search,
    });
    const click = (action: string, attrs: Record<string, string>): void => {
      const control = { getAttribute: (key: string) => key === 'data-recued-data-action' ? action : attrs[key] ?? null };
      const target = { closest: (selector: string) => selector === '[data-recued-data-action]' ? control : null };
      for (const listener of root.children[0]!.listeners.get('click') ?? []) listener({ target } as unknown as Event);
    };
    await route.whenLoaded();
    click('records-select-namespace', { 'data-records-namespace': 'publisher-b/same-board' });
    await vi.waitFor(() => expect(route.getRecoveryContextFreshness()).toBe('current'));
    const entity = missing === 'kind' ? 'invoice' : 'job';
    click('records-select-kind', { 'data-records-kind': entity });
    await vi.waitFor(() => expect(route.getRecoveryContextFreshness()).toBe('current'));
    expect(route.currentView()).toEqual({ tab: 'records', owner: second.owner, entity });
    namespaces = missing === 'pack' ? [first] : [first, { ...second, schema }];
    search.mockClear();
    for (let i = 0; i < 2; i++) {
      route.refresh(); await route.whenLoaded();
      expect(search).not.toHaveBeenCalled();
      expect(route.currentView()).toEqual({ tab: 'records', owner: second.owner, entity });
      expect(route.getRecoveryContextFreshness()).toBe('unavailable');
    }
    route.dispose();
  });

  it('loads the Records tab only through records.* callers', async () => {
    const root = fakeElement();
    const listNamespaces = vi.fn(async () => ({
      namespaces: [namespace('publisher-a')],
      global_quota: globalQuota,
    }));
    const listKinds = vi.fn(async () => ({ kinds: [{ kind: 'job', rows: 1, payload_bytes: 42 }] }));
    const search = vi.fn(async () => ({ records: [record] }));
    const route = bootstrapDataRoute({
      root: root as unknown as HTMLElement,
      document: fakeDocument(),
      initialTab: 'records',
      recordsNamespaceListCaller: listNamespaces,
      recordsKindListCaller: listKinds,
      recordsSearchCaller: search,
      recordsGetCaller: vi.fn(),
      recordsRetentionListCaller: vi.fn(async () => ({ policies: { job: { mode: 'keep' as const } } })),
    });
    await route.whenLoaded();
    expect(route.activeTab()).toBe('records');
    expect(listNamespaces).toHaveBeenCalledOnce();
    expect(listKinds).toHaveBeenCalledWith({ owner: { publisher: 'publisher-a', pack_slug: 'same-board' } });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({
      owner: { publisher: 'publisher-a', pack_slug: 'same-board' },
      entity: 'job',
    }));
    expect(root.children[0]!.innerHTML).toContain('data-recued-records-explorer');
    expect(root.children[0]!.innerHTML).toContain('All event backlog');
    expect(root.children[0]!.innerHTML).not.toContain('alice@example.test');
    route.dispose();
  });
});

describe('P2/F2 what-changed panel', () => {
  const change = (id: string, at: number, fields: string[] = ['amount']) => ({
    event_id: `evt-${id}`, type: 'record.updated' as const,
    owner: { publisher: 'publisher-a', pack_slug: 'pack-a' },
    entity: 'job', id, revision: 2, changed_fields: fields,
    activation_generation: 1, subscriber_digest: 'd', cause: 'recipe' as const,
    created_at: at,
  });
  const feed = (overrides: Record<string, unknown> = {}) => ({
    changes: [change('job-1', Date.now() - 60_000)],
    next: { at: Date.now() - 60_000, event_id: 'evt-job-1' },
    has_more: false,
    ...overrides,
  });

  it('renders nothing before the first read', () => {
    expect(renderRecordsExplorer(state({ changes: null }))).not.toContain('What changed');
  });

  it('says "oldest first" when unmarked and "since you last reviewed" once marked', () => {
    const unmarked = renderRecordsExplorer(state({ changes: feed(), reviewMark: null }));
    expect(unmarked).toContain('What changed');
    expect(unmarked).not.toContain('since you last reviewed');
    // The walk is forward from the mark, so an unmarked view is showing the
    // OLDEST page. "What changed" reads as "lately" unless it says otherwise.
    expect(unmarked).toContain('oldest first');

    const marked = renderRecordsExplorer(state({
      changes: feed(),
      reviewMark: { reviewed_through: { at: 1, event_id: 'e' }, reviewed_at: Date.now() - 3_600_000 },
    }));
    expect(marked).toContain('since you last reviewed');
    expect(marked).toContain('Last reviewed');
  });

  /** ⛔ A PAGE SIZE IS NOT A TOTAL. The feed is bounded, so printing
   *  `changes.length` bare over a larger backlog tells the reviewer they have
   *  seen everything when they have seen the first page. The `+` is the whole
   *  guard, and nothing else in the render would fail if it vanished. */
  it('discloses a clipped count rather than reporting the page size as the total', () => {
    const clipped = renderRecordsExplorer(state({
      changes: feed({ changes: [change('a', Date.now()), change('b', Date.now())], has_more: true }),
    }));
    expect(clipped).toContain('2+ changes');
    expect(clipped).toContain('More changes than fit one page');

    const exact = renderRecordsExplorer(state({
      changes: feed({ changes: [change('a', Date.now()), change('b', Date.now())], has_more: false }),
    }));
    expect(exact).toContain('2 changes');
    expect(exact).not.toContain('2+ changes');
  });

  it('offers the mark only when a saved view can hold it, and says why when it cannot', () => {
    const withView = renderRecordsExplorer(state({ changes: feed(), canMarkReviewed: true }));
    expect(withView).toContain('Mark reviewed');

    const without = renderRecordsExplorer(state({ changes: feed(), canMarkReviewed: false }));
    expect(without).not.toContain('Mark reviewed');
    expect(without).toContain('Open this pack through a saved view');
  });

  it('disables the mark when there is nothing new to mark', () => {
    const html = renderRecordsExplorer(state({
      changes: feed({ changes: [], next: undefined }), canMarkReviewed: true,
      reviewMark: { reviewed_through: { at: 1, event_id: 'e' }, reviewed_at: Date.now() },
    }));
    expect(html).toContain('Nothing new since you last reviewed');
    expect(html).toMatch(/records-mark-reviewed"[^>]*aria-disabled="true"/);
  });

  /** ⛔ The outbox forces itself open on dead letters — an exceptional state.
   *  Having changes is the ORDINARY state here, so copying that made the panel
   *  impossible to collapse: the `open` attribute came back on every render. */
  it('stays collapsible when there are changes', () => {
    const closed = renderRecordsExplorer(state({ changes: feed(), changesOpen: false }));
    expect(closed).toContain('records-changes');
    expect(closed).not.toMatch(/<details class="records-changes" open>/);

    const open = renderRecordsExplorer(state({ changes: feed(), changesOpen: true }));
    expect(open).toMatch(/<details class="records-changes" open>/);
  });

  it('names the fields that changed', () => {
    const html = renderRecordsExplorer(state({
      changes: feed({ changes: [change('job-9', Date.now(), ['amount', 'due_at'])] }),
    }));
    expect(html).toContain('amount, due_at');
    expect(html).toContain('Changed');
  });
});

/** ⛔ THE TEST THAT WOULD HAVE CAUGHT THE DEFECT THE RENDER TESTS COULD NOT.
 *
 *  Every test above hands `changes` to the renderer directly, so all of them
 *  passed while NOTHING IN THE PRODUCT EVER SET IT: the panel's three triggers
 *  (toggle, refresh, post-mark) are controls INSIDE the panel, and the panel
 *  only renders once `changes` is non-null. The feature was reachable only from
 *  itself. Injecting state tests a renderer; only booting the route tests the
 *  feature. */
describe('P2/F2 change feed route seam', () => {
  const view = {
    id: 'view_00000000-0000-4000-8000-000000000009', name: 'Jobs',
    revision: 4, created_at: 1, updated_at: 1,
    definition: { tab: 'records' as const, owner: namespace('publisher-a').owner, entity: 'job' },
  };
  const change = {
    event_id: 'evt-1', type: 'record.updated' as const,
    owner: namespace('publisher-a').owner, entity: 'job', id: 'job-1', revision: 2,
    changed_fields: ['amount'], activation_generation: 1, subscriber_digest: 'd',
    cause: 'recipe' as const, created_at: 1_800_000_000_000,
  };
  const boot = (overrides: Record<string, unknown> = {}) => {
    const root = fakeElement();
    const route = bootstrapDataRoute({
      root: root as unknown as HTMLElement, document: fakeDocument(), initialTab: 'records',
      savedView: view,
      recordsNamespaceListCaller: async () => ({ namespaces: [namespace('publisher-a')], global_quota: globalQuota }),
      recordsKindListCaller: async () => ({ kinds: [{ kind: 'job', rows: 1, payload_bytes: 42 }] }),
      recordsSearchCaller: async () => ({ records: [record] }),
      sharedListCaller: async () => ({ entries: [] }),
      liveRefreshDebounceMs: 0,
      ...overrides,
    } as never);
    const click = (action: string) => {
      const control = { getAttribute: (key: string) => key === 'data-recued-data-action' ? action : null };
      const target = { closest: (selector: string) => selector === '[data-recued-data-action]' ? control : null };
      for (const listener of root.children[0]!.listeners.get('click') ?? []) listener({ target, preventDefault: () => {} } as unknown as Event);
    };
    return { root, route, click };
  };

  it('reads the feed when the pack loads, so the panel can exist at all', async () => {
    const changesListCaller = vi.fn().mockResolvedValue({ changes: [change], next: { at: change.created_at, event_id: change.event_id }, has_more: false });
    const { root, route } = boot({ recordsChangesListCaller: changesListCaller });
    await route.whenLoaded();

    expect(changesListCaller).toHaveBeenCalledTimes(1);
    expect(root.children[0]!.innerHTML).toContain('What changed');
    route.dispose();
  });

  it('renders without the panel when the host wires no caller', async () => {
    const { root, route } = boot();
    await route.whenLoaded();
    expect(root.children[0]!.innerHTML).not.toContain('What changed');
    route.dispose();
  });

  it('reads from the bound view mark rather than from the beginning', async () => {
    const changesListCaller = vi.fn().mockResolvedValue({ changes: [], has_more: false });
    const mark = { reviewed_through: { at: 5, event_id: 'evt-0' }, reviewed_at: 9 };
    const { route } = boot({
      recordsChangesListCaller: changesListCaller,
      savedView: { ...view, review: mark },
    });
    await route.whenLoaded();
    expect(changesListCaller).toHaveBeenCalledWith(
      expect.objectContaining({ after: mark.reviewed_through }),
    );
    route.dispose();
  });

  /** ⛔ `detachSavedView` clears the LINK and leaves the binding object in
   *  place, so a mark derived from the binding alone survives the one act that
   *  means "stop associating this pack with that bookmark". */
  it('stops offering the mark once the owner detaches the saved view', async () => {
    const changesListCaller = vi.fn().mockResolvedValue({ changes: [change], next: { at: 1, event_id: 'e' }, has_more: false });
    const markCaller = vi.fn();
    const { root, route, click } = boot({
      recordsChangesListCaller: changesListCaller,
      recordsMarkReviewedCaller: markCaller,
    });
    await route.whenLoaded();
    expect(root.children[0]!.innerHTML).toContain('Mark reviewed');

    route.detachSavedView();
    await route.whenLoaded();
    // Re-read so the panel recomputes whether a view can hold the mark.
    click('records-refresh-changes');
    await route.whenLoaded();
    expect(root.children[0]!.innerHTML).not.toContain('Mark reviewed');
    expect(markCaller).not.toHaveBeenCalled();
    route.dispose();
  });

  it('marks reviewed with the cursor that was on screen, not a fresh clock', async () => {
    const next = { at: change.created_at, event_id: change.event_id };
    const changesListCaller = vi.fn().mockResolvedValue({ changes: [change], next, has_more: false });
    const markCaller = vi.fn().mockResolvedValue({
      view: { ...view, revision: 5, review: { reviewed_through: next, reviewed_at: 123 } },
    });
    const { route, click } = boot({
      recordsChangesListCaller: changesListCaller,
      recordsMarkReviewedCaller: markCaller,
    });
    await route.whenLoaded();
    click('records-mark-reviewed');
    await route.whenLoaded();

    expect(markCaller).toHaveBeenCalledWith({
      id: view.id, expected_revision: view.revision, review: next,
    });
    route.dispose();
  });
});


describe('Exact Records handoffs from customer work',()=>{
  const mount=(missing?:'owner'|'kind'|'record')=>{
    const root=fakeElement();const requested=namespace('publisher-a');
    const get=vi.fn(async()=>({record:missing==='record'?null:{...record,id:'picked/1'},diagnostics:null}));
    const search=vi.fn(async()=>({records:[{...record,id:'distractor'}]}));
    const route=bootstrapDataRoute({root:root as unknown as HTMLElement,document:fakeDocument(),initialTab:'records',
      initialRecordsTarget:{owner:requested.owner,entity:missing==='kind'?'invoice':'job',id:'picked/1'},
      recordsNamespaceListCaller:async()=>({namespaces:missing==='owner'?[namespace('publisher-b')]:[namespace('publisher-b'),requested],global_quota:globalQuota}),
      recordsKindListCaller:async()=>({kinds:[{kind:'job',rows:1,payload_bytes:42}]}),recordsSearchCaller:search,recordsGetCaller:get});
    return{root,route,get,search,requested};
  };
  it('fetches the requested record directly in its exact owner and kind',async()=>{
    const h=mount();await h.route.whenLoaded();expect(h.get).toHaveBeenCalledWith({owner:h.requested.owner,entity:'job',id:'picked/1'});expect(h.root.children[0]!.innerHTML).toContain('picked/1');h.route.dispose();
  });
  it.each(['owner','kind'] as const)('keeps a missing %s explicit instead of opening unrelated data',async missing=>{
    const h=mount(missing);await h.route.whenLoaded();expect(h.get).not.toHaveBeenCalled();expect(h.search).not.toHaveBeenCalled();expect(h.root.children[0]!.innerHTML).toContain(missing==='owner'?'The Pack you picked is gone':'requested Records kind is unavailable');h.route.dispose();
  });
  it('does not replace a missing record with a search result',async()=>{
    const h=mount('record');await h.route.whenLoaded();expect(h.get).toHaveBeenCalledTimes(1);expect(h.root.children[0]!.innerHTML).toContain('This record no longer exists');h.route.dispose();
  });
});

// D-410 slice 2 — a record's page lists which runs nobody watched made or changed it, each linking to its run, and
// says nothing when none did (spec §8, §17).
describe('what runs nobody watched made or changed', () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    action: 'made', record: { kind: 'records', publisher: 'publisher-a', pack_slug: 'pack-a', entity: 'job', id: 'job-1' },
    operation_id: 'publisher-a.pack-a.job.create', run_id: 'run-1', run_kind: 'schedule', at: Date.UTC(2026, 10, 3, 9, 0),
    recipe_id: 'job-intake', recipe_name: 'Job intake', ...over,
  });

  it('lists each entry with its recipe and how it ran, linking to the run', () => {
    const html = renderRecordsExplorer(state({ detail: record, madeOrChanged: [
      entry({ action: 'changed', run_id: 'run-2', run_kind: 'rule', recipe_name: undefined, recipe_id: 'job-fix' }), entry(),
    ] as never }));
    expect(html).toContain('data-records-made-or-changed');
    expect(html).toContain('Changed by job-fix, by a rule, ');
    expect(html).toContain('Made by Job intake, on a schedule, ');
    expect(html).toContain('href="#logs/run-2"');
    expect(html).toContain('href="#logs/run-1"');
  });

  it('says nothing for a record no such run touched', () => {
    expect(renderRecordsExplorer(state({ detail: record }))).not.toContain('data-records-made-or-changed');
    expect(renderRecordsExplorer(state({ detail: record, madeOrChanged: [] }))).not.toContain('data-records-made-or-changed');
  });
});

describe('a kind whose names are hidden in the list', () => {
  // A client's document request, as the shipped pack declares it: every name on it is personal, its id included.
  const at = (iso: string) => `<time datetime="${iso}" title="${formatExactDateTime(iso)}">${formatClientDateTime(iso)}</time>`;
  const field = (key: string, privacy?: string, kind = 'string') => ({ key, slot: key, kind, required: false, ...(privacy ? { privacy } : {}) });
  const requestSchema = { decimal_scale: 4, entities: { request: { kind: 'request', fields: [
    field('id', 'external_id', 'id'), field('endpoint_ref', 'external_id'), field('client_name', 'name'), field('client_email', 'email'),
    field('matter', 'content'), field('status'), field('note', 'content'), field('opened_at', undefined, 'datetime'), field('due_at', undefined, 'datetime'),
  ] } } } as unknown as RecordsSchemaSnapshot;
  const request = (id: string, name: string, opened_at: string, due_at?: string) => ({ id, endpoint_ref: `ref-${id}`, client_name: name,
    client_email: `${name.toLowerCase()}@example.test`, matter: 'Tax 2026', status: 'open', note: 'Hello', opened_at, ...(due_at ? { due_at } : {}),
    _record: { entity: 'request', version: 1, revision: 1, created_at: 1_800_000_000_000, updated_at: 1_800_000_000_100 } }) as unknown as RecordsFriendlyRecord;
  const ana = request('5f0c9e11aa', 'Ana', '2026-12-20T18:03:27.000Z', '2026-12-30T00:00:00.000Z');
  const ben = request('77d1b2c3ee', 'Ben', '2026-12-21T09:40:00.000Z');
  const shown = (layout: Parameters<typeof renderRecordsExplorer>[2], over: Parameters<typeof state>[0] = {}) => {
    const base = state();
    return renderRecordsExplorer(state({ selectedNamespace: { ...base.selectedNamespace!, schema: requestSchema },
      kinds: [{ kind: 'request', rows: 2, payload_bytes: 42 }], selectedKind: 'request', records: [ana, ben], ...over }), '', layout);
  };
  const read = (html: string) => html.replace(/<[^>]*>/gu, ' ').replace(/\s+/gu, ' ');
  const note = 'Names and other personal details are hidden in this list. Open a record to see them.';

  it.each([['on a phone', { compact: true }], ['beside an open record', { inspector: {} }], ['as a table', {}]] as const)(
    'tells two of them apart %s, and prints neither a name nor an id', (_where, layout) => {
      const html = shown(layout, 'inspector' in layout ? { detail: ben } : {});
      const from = html.indexOf(note);
      const list = html.slice(from, html.indexOf('inspector' in layout ? 'records-detail--inspector' : '</section>', from));
      expect(list).toContain(note);
      expect(list).toContain(at('2026-12-20T18:03:27.000Z'));
      expect(list).toContain(at('2026-12-21T09:40:00.000Z'));
      expect(list).toContain('Dec 30, 2026');
      expect(read(list)).not.toMatch(/5f0c9e11aa|77d1b2c3ee|Ana|Ben|Tax 2026|example\.test/u);
    });

  it('labels the word it leads with, and says the same to a screen reader', () => {
    const html = shown({ compact: true });
    expect(html).toContain('<strong><b>Status</b> open</strong>');
    expect(html).toContain(`aria-description="Status open · Opened at ${formatClientDateTime(ana.opened_at as string)} · Due at Dec 30, 2026"`);
  });

  it('heads the open record with its own name, and prints its times to be read', () => {
    const detail = shown({ inspector: {} }, { detail: ana }).split('records-detail--inspector')[1]!;
    expect(detail).toContain('<h3 id="records-detail-title" tabindex="-1">Ana</h3>');
    expect(detail).toContain(`<dd>${at('2026-12-20T18:03:27.000Z')}</dd>`);
    expect(detail.slice(0, detail.indexOf('<pre>'))).not.toMatch(/>[^<]*\d{4}-\d\d-\d\dT\d\d:/u);
    expect(shown({ inspector: {} }, { detail: { ...ana, matter: null } as unknown as RecordsFriendlyRecord })).toContain('<dd>—</dd>');
  });

  it('keeps a named record as it was: its name, its id small, and no note where only other details are hidden', () => {
    const named = renderRecordsExplorer(state(), '', { compact: true });
    expect(named).toContain('<strong>Prepare quote</strong>');
    expect(named).toContain('<small>job-1</small>');
    expect(named).toContain('aria-description="Prepare quote"');
    expect(schema.entities.job!.fields.some(one => one.privacy)).toBe(true);
    expect(named).not.toContain(note);
  });
});
