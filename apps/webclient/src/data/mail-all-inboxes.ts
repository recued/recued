import type { MailAllInboxesRequest, MailAllInboxesResult, MailAllInboxesSource } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeSourceRecordAddress } from '../shell/route.js';

export const ALL_INBOXES_HREF = '#data/mail/inboxes';
export const ALL_INBOXES_ACTION = 'all-inboxes-';
export const ALL_INBOXES_FOCUS = 'data-all-inboxes-focus';
export const ALL_INBOXES_STATUS = 'data-all-inboxes-status';

const sourceWarning: Record<Exclude<MailAllInboxesSource['status'], 'current'>, string> = {
  behind: 'Sync is behind or still in progress.',
  limited: 'Sync settings may exclude some Inbox messages.',
  unavailable: 'This inbox could not be loaded.',
};

export const allInboxesRowKey = (slug: string, recordId: string): string => JSON.stringify([slug, recordId]);

export function createAllMailInboxes(
  list: ((input: MailAllInboxesRequest) => Promise<MailAllInboxesResult>) | undefined,
  changed: () => void,
) {
  let page: MailAllInboxesResult | undefined;
  let unread = false;
  let loading = false;
  let error: string | undefined;
  let pageCount = 0;
  let generation = 0;
  let wakeAt: number | undefined;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;

  const cancel = () => { clearTimeout(wakeTimer); generation++; loading = false; };
  const scheduleWake = (): void => {
    clearTimeout(wakeTimer);
    if (wakeAt === undefined) return;
    wakeTimer = setTimeout(() => {
      if (wakeAt !== undefined && wakeAt > Date.now()) scheduleWake();
      else void load(false, Math.max(1, pageCount));
    }, Math.min(Math.max(1, wakeAt - Date.now()), 2_147_483_647));
  };
  const load = async (more = false, pages = 1): Promise<void> => {
    if (!list || loading) return;
    let before = more ? page?.next : undefined;
    if (more && before === undefined) return;
    clearTimeout(wakeTimer);
    const current = ++generation;
    const rows = more ? [...(page?.rows ?? [])] : [];
    const seen = new Set(rows.map(row => allInboxesRowKey(row.slug, row.record_id)));
    let count = more ? pageCount : 0;
    let deadline = more ? wakeAt : undefined;
    loading = true;
    error = undefined;
    changed();
    try {
      let result: MailAllInboxesResult;
      do {
        result = await list({ unread, ...(before ? { before } : {}) });
        if (current !== generation) return;
        for (const row of result.rows) {
          const key = allInboxesRowKey(row.slug, row.record_id);
          if (seen.has(key)) continue;
          seen.add(key); rows.push(row);
        }
        if (result.next_wake_at !== undefined && result.now !== undefined) {
          const at = Date.now() + Math.max(1, result.next_wake_at - result.now);
          deadline = Math.min(at, deadline ?? at);
        }
        count++;
        before = result.next;
      } while (!more && before && count < pages);
      page = { ...result, rows };
      pageCount = count;
      wakeAt = deadline;
      scheduleWake();
    } catch (err) {
      if (current !== generation) return;
      error = humanizeRpcError(err);
    } finally {
      if (current === generation) {
        loading = false;
        changed();
      }
    }
  };

  return {
    refresh: () => load(),
    resume(refresh: boolean): void {
      if (refresh || wakeAt !== undefined && wakeAt <= Date.now()) void load(false, Math.max(1, pageCount));
      else scheduleWake();
    },
    more: () => load(true),
    canRefreshLive: () => pageCount <= 1 && !loading && !error,
    async toggleUnread() {
      cancel();
      unread = !unread;
      page = undefined;
      pageCount = 0;
      await load();
    },
    cancel,
    snapshot: () => ({ page, unread, error, loading }),
  };
}

type InboxState = ReturnType<ReturnType<typeof createAllMailInboxes>['snapshot']>;

export function renderAllMailInboxes(
  state: InboxState,
  actionAttr: string,
  picker: string,
  includes: (slug: string, recordId: string) => boolean,
): string {
  const { page, unread, error, loading } = state;
  const sources = page?.sources ?? [];
  const names = new Map(sources.map(source => [source.slug,
    sources.some(other => other.slug !== source.slug && other.account === source.account)
      ? `${source.account} (${source.slug})` : source.account]));
  const warnings = sources.flatMap(source => source.status === 'current' ? []
    : [`<li><strong>${e(names.get(source.slug) ?? source.slug)}</strong> · ${sourceWarning[source.status]}</li>`]);
  const rows = (page?.rows ?? []).filter(row => includes(row.slug, row.record_id));
  const contents = rows.length > 0 ? `<ul class="col-explorer-list" aria-label="Inbox messages" role="list">${rows.map(row => {
    const href = serializeSourceRecordAddress({ tab: 'mail', collectionSlug: row.slug, recordId: row.record_id });
    return `<li class="col-explorer-row">
      <a class="col-explorer-row-btn col-explorer-mail-row${row.is_read === false ? ' is-unread' : ''}" href="${e(href)}"
        ${actionAttr}="${ALL_INBOXES_ACTION}open" ${ALL_INBOXES_FOCUS}="${e(allInboxesRowKey(row.slug, row.record_id))}">
        <span class="col-explorer-mail-sender">${e(row.sender_name || row.from || 'Unknown sender')}</span>
        <time class="col-explorer-mail-date">${e(formatClientDateTime(row.received_at, { includeSeconds: false }))}</time>
        <span class="col-explorer-mail-subject">${e(row.subject || '(No subject)')}</span>
        <span class="col-explorer-mail-status">Mailbox · ${e(names.get(row.slug) ?? row.slug)}${row.is_read === false ? ' · Unread' : ''}</span>
      </a></li>`;
  }).join('')}</ul>`
    : page ? `<p class="col-explorer-empty">${sources.length === 0 ? 'Connect Gmail or Outlook to see synced inbox messages.'
      : sources.every(source => source.status === 'unavailable') ? 'No inboxes could be loaded.'
        : unread ? 'No saved unread messages in this view.' : 'No saved messages in this view.'}</p>` : '';
  return `<section class="col-explorer" data-all-inboxes aria-label="All inboxes">
    ${picker}
    <div class="all-inboxes-controls">
      <button type="button" class="data-button" ${actionAttr}="${ALL_INBOXES_ACTION}unread" aria-pressed="${unread}">Unread only</button>
      <button type="button" class="data-button" ${actionAttr}="${ALL_INBOXES_ACTION}refresh"${loading ? ' aria-disabled="true"' : ''}>${error || warnings.length > 0 ? 'Retry' : 'Refresh'}</button>
    </div>
    <div role="status" tabindex="-1" ${ALL_INBOXES_STATUS}>
      ${loading ? '<p class="col-explorer-loading">Loading inbox messages…</p>' : ''}
      ${warnings.length > 0 ? `<ul class="all-inboxes-warnings" aria-label="Inbox sync warnings">${warnings.join('')}</ul>` : ''}
    </div>
    ${error ? `<p role="alert" class="col-explorer-error">${e(error)}</p>` : ''}
    ${contents}
    ${page?.next && !error ? `<button type="button" class="data-button" ${actionAttr}="${ALL_INBOXES_ACTION}more"${loading ? ' aria-disabled="true"' : ''}>Load older messages</button>` : ''}
  </section>`;
}

export const ALL_INBOXES_STYLES = `
[data-all-inboxes] .col-explorer-row-btn, .all-inboxes-chip { text-decoration: none; box-sizing: border-box; }
.all-inboxes-controls { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.all-inboxes-controls button[aria-pressed="true"] { border-color: var(--accent); }
.all-inboxes-warnings { margin: 0; padding-inline-start: 1.25rem; color: var(--warn); overflow-wrap: anywhere; }
`;
