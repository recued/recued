import type {
  CollectionListQuery, CollectionRecord, MailInboxCursor, MailInboxEntry, MailInboxListRequest, MailInboxListResult,
  MailSnoozeChangeRequest, MailSnoozeState, MailLabelCatalog,
} from '@recued/contracts';
import { e, renderActionIcon } from '@recued/ui-shared';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export const MAIL_INBOX_PAGE_SIZE = 30;
export interface MailInboxFilters {
  status: 'all' | 'unread' | 'starred';
  direction: 'all' | 'received' | 'sent';
  attachments: boolean;
  folder?: 'INBOX' | 'snoozed';
  label?: NonNullable<CollectionListQuery['mail_label']>;
}
export const defaultMailInboxFilters = (): MailInboxFilters => ({ status: 'all', direction: 'all', attachments: false });
export const mailInboxHasFilters = (filters: MailInboxFilters): boolean =>
  filters.status !== 'all' || filters.direction !== 'all' || filters.attachments || filters.folder !== undefined || filters.label !== undefined;
export const mailInboxQueryFilters = (filters: MailInboxFilters, inboxFolder = 'INBOX'): Record<string, unknown> => ({
  ...(filters.status === 'unread' ? { is_read: false } : filters.status === 'starred' ? { is_flagged: true } : {}),
  ...(filters.direction !== 'all' ? { direction: filters.direction === 'sent' ? 'outbound' : 'inbound' } : {}),
  ...(filters.attachments ? { has_attachments: true } : {}),
  ...(filters.folder === 'INBOX' ? { folder: inboxFolder } : {}),
});
export const mailInboxMatches = (row: CollectionRecord, filters: MailInboxFilters, inboxFolder?: string): boolean =>
  (!filters.label || Array.isArray(row.hot_fields.labels) && row.hot_fields.labels.includes(filters.label.id))
  && Object.entries(mailInboxQueryFilters(filters, inboxFolder)).every(([key, value]) => typeof value === 'boolean'
    ? row.hot_fields[key] === value || row.hot_fields[key] === Number(value) : row.hot_fields[key] === value);

export interface MailInboxPosition {
  recordId: string;
  nearby: string[];
  scrollTop: number;
  hash: string;
}
interface Resume { filters: MailInboxFilters; pages: number; position?: MailInboxPosition }
interface InboxMemory { selectedSlug?: string; views: Map<string, Resume> }
const memories = new WeakMap<object, InboxMemory>();
/** The bootstrap's owner belongs to one paired server. Keep navigation hints
 * in memory across route mounts, without caching message content or using URLs. */
export const mailInboxMemory = (owner: object): InboxMemory => {
  let memory = memories.get(owner);
  if (!memory) { memory = { views: new Map() }; memories.set(owner, memory); }
  return memory;
};
type List = (query: CollectionListQuery) => Promise<{ records: BrowsedMailRecord[] }>;
type InboxList = (query: MailInboxListRequest) => Promise<MailInboxListResult>;
export type BrowsedMailRecord = CollectionRecord & Partial<MailInboxEntry>;
interface Mailbox {
  slug: string;
  supportsInbox: boolean;
  supportsSnooze: boolean;
  supportsLabels: boolean;
  inboxFolder?: string;
  labels?: MailLabelCatalog;
  labelsError?: string;
  filters: MailInboxFilters;
  records: BrowsedMailRecord[];
  pages: number;
  cursor?: MailInboxCursor;
  hasMore: boolean;
  loading: boolean;
  error?: string;
  returning?: string;
  returnError?: string;
  failed?: { more: boolean; pages: number };
}
const compareId = (left: string, right: string): number => {
  // SQLite's BINARY collation compares UTF-8 bytes, unlike JS string ordering.
  const a = new TextEncoder().encode(left), b = new TextEncoder().encode(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++) if (a[index] !== b[index]) return a[index]! - b[index]!;
  return a.length - b.length;
};
const cursorFor = (row: BrowsedMailRecord): MailInboxCursor => ({
  sort_at: row.sort_at ?? row.received_at, record_id: row.record_id,
});
const olderThan = (row: MailInboxCursor, before: MailInboxCursor): boolean => row.sort_at < before.sort_at
  || row.sort_at === before.sort_at && compareId(row.record_id, before.record_id) < 0;
const validatePage = (
  records: BrowsedMailRecord[], filters: MailInboxFilters, ordered: boolean, before: MailInboxCursor | undefined, inboxFolder: string | undefined,
): void => {
  if (!Array.isArray(records) || records.length > MAIL_INBOX_PAGE_SIZE + 1) throw new Error('The mail page could not be confirmed. Refresh messages.');
  const ids = new Set<string>();
  let previous = before;
  for (const row of records) {
    if (!row || typeof row.record_id !== 'string' || !row.record_id || !Number.isSafeInteger(row.received_at)
      || ordered && !Number.isSafeInteger(row.sort_at)
      || !row.hot_fields || ids.has(row.record_id) || previous && !olderThan(cursorFor(row), previous)) {
      throw new Error('The mail page did not advance correctly. Refresh messages or update your server.');
    }
    if (!mailInboxMatches(row, filters, inboxFolder) || filters.folder === 'snoozed' && (!row.snooze_scope || !Number.isSafeInteger(row.snoozed_until)))
      throw new Error('Your server could not confirm these mail filters. Refresh messages or update your server.');
    ids.add(row.record_id); previous = cursorFor(row);
  }
};

export const createMailInbox = (
  list: List | undefined, changed: () => void, memory: InboxMemory = { views: new Map() },
  snoozeViews?: { list: InboxList; change: (request: MailSnoozeChangeRequest) => Promise<MailSnoozeState>; canRefresh: () => boolean },
  listLabels?: (request: { slug: string }) => Promise<MailLabelCatalog>,
) => {
  const views = new Map<string, Mailbox>();
  let slug: string | null = null, generation = 0, labelGeneration = 0, disposed = false;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelWake = () => { clearTimeout(wakeTimer); wakeTimer = undefined; };
  const remember = (view: Mailbox): void => {
    memory.views.set(view.slug, { ...memory.views.get(view.slug), filters: { ...view.filters }, pages: Math.max(1, view.pages) });
  };
  const viewFor = (id: string): Mailbox => {
    let view = views.get(id);
    if (!view) {
      view = { slug: id, supportsInbox: false, supportsSnooze: false, supportsLabels: false,
        filters: { ...(memory.views.get(id)?.filters ?? defaultMailInboxFilters()) }, records: [],
        pages: 0, hasMore: false, loading: false };
      views.set(id, view);
    }
    return view;
  };
  const current = (): Mailbox | null => slug === null ? null : viewFor(slug);
  const load = async (view: Mailbox, more: boolean, pages: number): Promise<void> => {
    if (!list || disposed || more && (view.loading || !view.cursor || !view.hasMore)) return;
    const at = ++generation, filters = { ...view.filters };
    const scopedList = view.supportsSnooze && filters.folder !== undefined && !filters.label ? snoozeViews : undefined;
    cancelWake();
    view.loading = true; view.error = undefined; view.failed = undefined; changed();
    let cursor = more ? view.cursor : undefined;
    let inboxFolder = more ? view.inboxFolder : undefined;
    const records = more ? [...view.records] : [];
    const ids = new Set(records.map(row => row.record_id));
    let loaded = more ? view.pages : 0, hasMore = false;
    let wakeDelay: number | undefined;
    try {
      for (let page = 0; page < (more ? 1 : pages); page++) {
        const limit = MAIL_INBOX_PAGE_SIZE + 1;
        const inboxPage = scopedList && await scopedList.list({
          slug: view.slug, view: filters.folder === 'snoozed' ? 'snoozed' : 'inbox',
          status: filters.status, direction: filters.direction, attachments: filters.attachments, limit,
          ...(cursor ? { before: cursor } : {}),
        });
        const response = inboxPage ?? await list({ platform: 'mail', slug: view.slug, filters: mailInboxQueryFilters(filters), limit,
          ...(filters.label ? { mail_label: filters.label } : {}),
          ...(cursor ? { before: { received_at: cursor.sort_at, record_id: cursor.record_id } } : {}) });
        if (disposed || at !== generation) return;
        if (filters.folder === 'INBOX') {
          const folder = view.supportsLabels ? 'INBOX' : inboxPage?.inbox_folder;
          if (typeof folder !== 'string' || !folder || inboxFolder !== undefined && folder !== inboxFolder) {
            throw new Error('The Inbox folder could not be confirmed. Refresh messages.');
          }
          inboxFolder = folder;
        }
        validatePage(response.records, filters, !!scopedList, cursor, inboxFolder);
        if (inboxPage?.next_wake_at !== undefined) {
          const delay = Math.max(1, inboxPage.next_wake_at - inboxPage.now);
          wakeDelay = Math.min(delay, wakeDelay ?? delay);
        }
        const rows = response.records.slice(0, MAIL_INBOX_PAGE_SIZE);
        for (const row of rows) {
          if (ids.has(row.record_id)) throw new Error('The mail page repeated a message. Refresh messages.');
          ids.add(row.record_id); records.push(row);
        }
        loaded++; hasMore = response.records.length > MAIL_INBOX_PAGE_SIZE;
        const last = rows.at(-1);
        cursor = hasMore && last ? cursorFor(last) : undefined;
        if (!cursor) break;
      }
      view.records = records; view.pages = loaded; view.cursor = cursor; view.hasMore = hasMore; view.inboxFolder = inboxFolder;
      remember(view);
    } catch (cause) {
      if (disposed || at !== generation) return;
      view.error = humanizeRpcError(cause); view.failed = { more, pages };
    } finally {
      if (!disposed && at === generation) {
        view.loading = false; changed();
        // "All saved mail" and a Gmail label show the snoozed emails themselves: read again when the first one comes back. The
        // server's clock decides; where this one is ahead, look again every 5 seconds, or each minute while the server fails.
        const snoozed = scopedList ? [] : view.records.flatMap(row => row.snoozed_until ?? []);
        if (snoozed.length) wakeDelay = Math.max(view.error === undefined ? 5000 : 60_000, Math.min(...snoozed) - Date.now());
        if (snoozeViews && (wakeDelay !== undefined || scopedList && view.error !== undefined)) {
          const refresh = (): void => {
            if (disposed || at !== generation) return;
            if (snoozeViews.canRefresh()) void load(view, false, Math.max(1, view.pages));
            else wakeTimer = setTimeout(refresh, 5000);
          };
          wakeTimer = setTimeout(refresh, Math.min(wakeDelay ?? 60_000, 2_147_483_647));
        }
      }
    }
  };
  const filterView = async (view: Mailbox, filters: MailInboxFilters): Promise<void> => {
    view.filters = { ...filters }; view.records = []; view.pages = 0; view.cursor = undefined; view.hasMore = false;
    view.returnError = undefined;
    remember(view);
    memory.views.get(view.slug)!.position = undefined;
    await load(view, false, 1);
  };
  const loadLabels = async (view: Mailbox): Promise<void> => {
    if (!view.supportsLabels || !listLabels || disposed) return;
    const at = ++labelGeneration;
    const currentRequest = () => !disposed && at === labelGeneration && current() === view;
    try {
      const catalog = await listLabels({ slug: view.slug });
      if (!currentRequest()) return;
      if (catalog.slug !== view.slug || !catalog.incarnation || !Array.isArray(catalog.labels)) {
        throw new Error('Gmail labels could not be confirmed for this mailbox.');
      }
      view.labels = catalog;
      view.labelsError = undefined;
      const selected = view.filters.label;
      if (selected && (selected.incarnation !== catalog.incarnation || !catalog.labels.some(label => label.id === selected.id))) {
        view.labelsError = 'The selected Gmail label is no longer available.';
        const filters = { ...view.filters }; delete filters.label;
        await filterView(view, filters);
      } else changed();
    } catch (cause) {
      if (!currentRequest()) return;
      const code = classifyRpcError(cause).code;
      if (code === 'unknown_method' || code === 'method_not_found') return;
      view.labelsError = humanizeRpcError(cause);
      changed();
    }
  };
  return {
    snapshot: current,
    selectedSlug: () => memory.selectedSlug,
    async select(id: string, supportsLabels = false, supportsSnooze = false) {
      generation++; labelGeneration++; for (const view of views.values()) view.loading = false;
      slug = id; memory.selectedSlug = id;
      const view = viewFor(id);
      view.supportsLabels = supportsLabels;
      view.supportsSnooze = supportsSnooze && snoozeViews !== undefined;
      view.supportsInbox = supportsLabels || view.supportsSnooze;
      if (!view.supportsInbox || view.filters.folder === 'snoozed' && !view.supportsSnooze) delete view.filters.folder;
      if (!supportsLabels || !listLabels) { delete view.filters.label; delete view.labels; delete view.labelsError; }
      // Browse the local mirror while the provider checks the label catalog.
      void loadLabels(view);
      await load(view, false, Math.max(1, view.pages || memory.views.get(id)?.pages || 1));
    },
    async filter(filters: MailInboxFilters) {
      const view = current(); if (!view || disposed || view.returning) return;
      await filterView(view, filters);
    },
    refresh: (changedSnooze = false) => { const view = current(); return view && (!view.loading || changedSnooze)
      ? load(view, false, Math.max(1, view.pages)) : Promise.resolve(); },
    refreshLabels: () => { const view = current(); return view ? loadLabels(view) : Promise.resolve(); },
    more: () => { const view = current(); return view ? load(view, true, 1) : Promise.resolve(); },
    retry: () => { const view = current(); return view?.failed && !view.loading ? load(view, view.failed.more, view.failed.pages) : Promise.resolve(); },
    async returnNow(recordId: string): Promise<void> {
      const view = current();
      if (!snoozeViews || disposed || view?.filters.folder !== 'snoozed' || view.loading || view.returning) return;
      const scope = view.records.find(row => row.record_id === recordId)?.snooze_scope;
      if (!scope) return;
      view.returning = recordId; view.returnError = undefined; changed();
      try {
        const result = await snoozeViews.change({ slug: view.slug, record_id: recordId, ...scope, action: 'return' });
        if (disposed || current() !== view) return;
        if (!result?.revision || result.revision === scope.expected_revision || result.until !== null) {
          throw new Error('The return could not be confirmed. Refresh messages to check the snooze.');
        }
        await load(view, false, Math.max(1, view.pages));
      } catch (cause) {
        if (!disposed && current() === view) view.returnError = humanizeRpcError(cause);
      } finally {
        view.returning = undefined;
        if (!disposed && current() === view) changed();
      }
    },
    reconcile(record: CollectionRecord, previousId = record.record_id) {
      const view = current(); if (!view || !view.records.some(row => row.record_id === previousId)) return;
      if (view.loading) { generation++; view.loading = false; }
      const rows = previousId === record.record_id ? view.records : view.records.filter(row => row.record_id !== record.record_id);
      view.records = rows.map(row => {
        if (row.record_id !== previousId) return row;
        const { sort_at, snoozed_until, returned_at, snooze_scope } = row;
        return { ...record, sort_at, snoozed_until, returned_at, snooze_scope };
      })
        .filter(row => mailInboxMatches(row, view.filters, view.inboxFolder));
      changed();
    },
    position: () => slug ? memory.views.get(slug)?.position : undefined,
    rememberPosition(position: MailInboxPosition) {
      const view = current(); if (!view) return;
      remember(view); memory.views.get(view.slug)!.position = position;
    },
    cancel() { cancelWake(); generation++; labelGeneration++; for (const view of views.values()) view.loading = false; },
    dispose() { disposed = true; cancelWake(); generation++; },
  };
};

type InboxState = NonNullable<ReturnType<ReturnType<typeof createMailInbox>['snapshot']>>;

export interface MailInboxScope {
  sphereFilterHtml: string;
  sphereLabel: string;
  sphereNoticeHtml: string;
}

export const renderMailInboxControls = (state: InboxState, action: string, layout: MailInboxScope & {
  mailboxesHtml: string;
  linksHtml: string;
  selectionHtml: string;
  filtersOpen: boolean;
  disabled: boolean;
}): string => {
  const option = (value: string, label: string, selected: string) => `<option value="${e(value)}"${selected === value ? ' selected' : ''}>${e(label)}</option>`;
  const gmailLabels = state.labels?.labels ?? [];
  const view = state.filters.label ? `label:${state.filters.label.id}` : state.filters.folder ?? 'all';
  const applied = [
    state.filters.status === 'unread' ? 'Unread' : state.filters.status === 'starred' ? 'Starred' : '',
    state.filters.direction === 'received' ? 'Received' : state.filters.direction === 'sent' ? 'Sent' : '',
    state.filters.attachments ? 'Has attachments' : '',
    layout.sphereLabel,
  ].filter(Boolean);
  const disabled = layout.disabled || Boolean(state.returning);
  return `<section data-mail-inbox>
    <div class="mail-inbox-view-tools">
      <div class="mail-inbox-mailboxes">${layout.mailboxesHtml}</div>
      <div class="mail-inbox-toolbar">
        ${state.supportsInbox ? `<select class="data-input mail-inbox-folder" data-mail-inbox-field="folder" aria-label="Mailbox view"${disabled ? ' disabled' : ''}>
          ${option('all', 'All saved mail', view)}${option('INBOX', 'Inbox', view)}
          ${state.supportsSnooze ? option('snoozed', 'Snoozed', view) : ''}
          ${gmailLabels.length ? `<optgroup label="Gmail labels">${gmailLabels.map(label => option(`label:${label.id}`, label.name, view)).join('')}</optgroup>` : ''}
          ${state.filters.label && !gmailLabels.some(label => label.id === state.filters.label?.id)
            ? option(view, 'Selected Gmail label', view) : ''}</select>` : ''}
        <button type="button" class="data-button" ${action}="mail-inbox-filters" aria-label="Mail filters"
          aria-expanded="${layout.filtersOpen}" aria-controls="mail-inbox-filters"${disabled ? ' disabled' : ''}>Filters${applied.length ? ` (${applied.length})` : ''}</button>
        <button type="button" class="data-button mail-inbox-refresh" ${action}="mail-inbox-refresh" aria-label="Refresh messages"
          title="Refresh messages"${disabled ? ' disabled' : state.loading ? ' aria-disabled="true" aria-busy="true"' : ''}>${renderActionIcon('refresh')}</button>
        ${layout.selectionHtml}
      </div>
    </div>
    <fieldset class="mail-inbox-filters" id="mail-inbox-filters"${layout.filtersOpen ? '' : ' hidden'}${disabled ? ' disabled' : ''}>
      <legend>Filter saved mail</legend>
      <label>Message status <select class="data-input" data-mail-inbox-field="status" aria-label="Message status">
        ${option('all', 'All messages', state.filters.status)}${option('unread', 'Unread', state.filters.status)}${option('starred', 'Starred', state.filters.status)}</select></label>
      <label>Mail direction <select class="data-input" data-mail-inbox-field="direction" aria-label="Mail direction">
        ${option('all', 'Received and sent', state.filters.direction)}${option('received', 'Received', state.filters.direction)}${option('sent', 'Sent', state.filters.direction)}</select></label>
      ${layout.sphereFilterHtml}
      <label class="mail-inbox-attachments"><input type="checkbox" data-mail-inbox-field="attachments"${state.filters.attachments ? ' checked' : ''}> Has attachments</label>
      <button type="button" class="data-button" ${action}="mail-inbox-reset"${mailInboxHasFilters(state.filters) || layout.sphereLabel ? '' : ' disabled'}>Reset filters</button>
    </fieldset>
    <div class="mail-inbox-summary">
      <p role="status" tabindex="-1" data-mail-inbox-status>${state.pages ? state.filters.folder === 'snoozed'
        ? `${state.records.length} snoozed conversation${state.records.length === 1 ? '' : 's'} shown.`
        : `${state.records.length} saved message${state.records.length === 1 ? '' : 's'} shown${mailInboxHasFilters(state.filters) ? ' matching these filters' : ''}.`
        : state.loading ? 'Loading saved messages…' : 'Saved messages have not been loaded.'}${state.loading && state.pages ? ' Checking messages…' : ''}</p>
      ${layout.linksHtml}
    </div>
    ${applied.length ? `<p class="mail-inbox-applied">${e(applied.join(' · '))}</p>` : ''}${layout.sphereNoticeHtml}
    ${state.labelsError ? `<p role="status">${e(state.labelsError)}</p>` : ''}
    ${state.returnError ? `<p role="alert">${e(state.returnError)}</p>` : ''}
  </section>`;
};
export const renderMailInboxFooter = (state: InboxState, action: string, disabled = false): string => state.error && state.pages > 0
  ? `<p role="alert">Saved messages could not be checked. ${e(state.error)}${state.pages ? ' The previous results are still shown.' : ''}
      <button type="button" class="data-button" ${action}="mail-inbox-retry"${disabled ? ' disabled' : state.loading ? ' aria-disabled="true"' : ''}>Retry messages</button></p>`
  : state.hasMore ? `<button type="button" class="data-button" ${action}="mail-inbox-more"${disabled || state.returning ? ' disabled' : state.loading ? ' aria-disabled="true"' : ''}>${state.loading ? 'Loading messages…' : 'Load more messages'}</button>` : '';

export const MAIL_INBOX_STYLES = `
.mail-inbox-views,.mail-inbox-view-tools,.mail-inbox-toolbar { display:flex; align-items:center; gap:8px; }
[data-mail-inbox] { display:grid; gap:8px; margin-block:0 8px; min-width:0; }
.mail-inbox-view-tools { flex-wrap:wrap; }
.mail-inbox-view-tools > * { flex:1 1 20rem; min-width:0; }
.mail-inbox-mailboxes .col-explorer-instances { display:flex; }
.mail-inbox-mailboxes .col-explorer-instance-chip {
  display:inline-flex; align-items:center; box-sizing:border-box; width:auto;
  min-height:var(--wc-control-h,40px); border-radius:999px; line-height:1.2;
}
.mail-inbox-account { margin:0; font-size:14px; overflow-wrap:anywhere; }
.mail-inbox-toolbar { justify-content:flex-end; }
.mail-inbox-toolbar .mail-inbox-folder { box-sizing:border-box; flex:1 1 9rem; width:auto; min-width:0; max-width:16rem; }
.mail-inbox-toolbar > .data-button { flex:none; }
.mail-inbox-toolbar .mail-inbox-refresh { width:var(--wc-control-h,40px); --wc-pad-x:0; }
.mail-inbox-toolbar .data-button:is([aria-expanded="true"], [aria-pressed="true"]) { color:var(--accent); border-color:var(--accent); }
.mail-inbox-summary { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px 12px; min-width:0; }
.mail-inbox-filters { display:flex; flex-wrap:wrap; align-items:end; gap:8px 12px; margin:0; padding:8px 10px; border:1px solid var(--border); border-radius:var(--wc-radius,9px); min-width:0; }
.mail-inbox-filters[hidden] { display:none; }
.mail-inbox-filters legend { max-width:100%; padding:0 4px; color:var(--fg-muted); font-size:12px; font-weight:600; overflow-wrap:anywhere; }
.mail-inbox-filters > label:not(.mail-inbox-attachments) { display:grid; flex:1 1 9rem; gap:4px; min-width:0; max-width:14rem; color:var(--fg-muted); font-size:12px; }
.mail-inbox-filters select { box-sizing:border-box; width:100%; min-width:0; min-height:var(--wc-control-h,44px); max-width:100%; }
.mail-inbox-attachments { display:flex; align-items:center; gap:6px; min-height:var(--wc-control-h,44px); font-size:13px; }
.mail-inbox-attachments input { flex:none; margin:0; }
[data-mail-inbox] > p, [data-mail-inbox-status] { margin:0; min-width:0; color:var(--fg-muted); font-size:12px; line-height:1.4; overflow-wrap:anywhere; }
[data-mail-inbox-status] { flex:1 1 6rem; }
@media (max-width:600px) {
  .mail-inbox-toolbar,.mail-inbox-views { --wc-pad-x:10px; }
  .mail-inbox-views { flex-wrap:wrap; }
  .mail-inbox-filters > label:not(.mail-inbox-attachments) { max-width:none; }
}
@media (max-width:360px) {
  .mail-inbox-toolbar { gap:6px; --wc-pad-x:8px; }
  .mail-inbox-toolbar .mail-inbox-folder { padding-inline:6px; }
  .mail-inbox-mailboxes .col-explorer-instance-chip { font-size:12px; padding-inline:6px; }
}
`;
