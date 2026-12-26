import { badge, button, emptyHint } from '@recued/ui-shared/primitives';
import { e } from '@recued/ui-shared/template';
import type { AbuseInboxBlockedEntryModel, AbuseInboxRowModel, AbuseInboxSubviewModel } from './abuse-inbox.js';

export type AbuseTab = 'signals' | 'banned';
export interface AbuseWorkspace {
  tab: AbuseTab;
  filters: Record<AbuseTab, string>;
  expanded: Set<string>;
}

// Two different signals can refer to the same blocked endpoint/source pair.
export const signalKey = (data: DOMStringMap): string =>
  JSON.stringify([data.signalKind, data.endpointId, data.sourceIpHash]);

const source = (row: AbuseInboxRowModel | AbuseInboxBlockedEntryModel) => `
  <span class="abuse-endpoint"><code>${e(row.endpoint_id)}</code></span>
  <span>Source <code>${e(row.source_ip_hash_prefix)}…</code></span>`;

const renderSignal = (row: AbuseInboxRowModel, index: number, expanded: Set<string>): string => {
  const data = { 'endpoint-id': row.endpoint_id, 'source-ip-hash': row.source_ip_hash, 'signal-kind': row.signal_kind };
  const open = expanded.has(signalKey({ endpointId: row.endpoint_id, sourceIpHash: row.source_ip_hash, signalKind: row.signal_kind }));
  const guidanceId = `abuse-guidance-${index}`;
  return `
    <li class="reception-abuse-row">
      <div class="abuse-description">
        <div class="abuse-title">
          <h3>${e(row.signal_label)}</h3>
          <span class="abuse-count">${row.event_count} ${row.event_count === 1 ? 'event' : 'events'}</span>
          ${row.ip_blocked ? badge({ label: 'Banned', tone: 'off' }) : ''}
        </div>
        <div class="abuse-meta">${source(row)}<span>Last seen ${e(row.last_seen_label)}</span></div>
      </div>
      <div class="abuse-actions">
        <button type="button" class="abuse-guidance" aria-expanded="${open}" aria-controls="${guidanceId}">Guidance</button>
        ${button({ label: 'Investigate', size: 'xs', action: 'reception-open-detail', data })}
        ${row.ip_blocked
          ? button({ label: 'Unban IP', size: 'xs', action: 'reception-unban-ip', data })
          : button({ label: 'Ban IP', size: 'xs', variant: 'danger-text', action: 'reception-ban-ip', data })}
      </div>
      <div id="${guidanceId}" class="abuse-advice"${open ? '' : ' hidden'}>
        <p>${e(row.signal_description)} First seen ${e(row.first_seen_label)}.</p>
        <p>${e(row.suggested_action)}</p>
      </div>
    </li>`;
};

const renderBlock = (entry: AbuseInboxBlockedEntryModel): string => `
  <li class="reception-abuse-blocked-row">
    <div class="abuse-description">
      <div class="abuse-meta">${source(entry)}<span>Banned ${e(entry.blocked_at_label)}</span></div>
      ${entry.reason ? `<p>${e(entry.reason)}</p>` : ''}
    </div>
    ${button({ label: 'Unban IP', size: 'xs', action: 'reception-unban-ip',
      data: { 'endpoint-id': entry.endpoint_id, 'source-ip-hash': entry.source_ip_hash } })}
  </li>`;

export const renderAbuseInboxPanel = (inbox: AbuseInboxSubviewModel, workspace: AbuseWorkspace): string => {
  const { header, rows, blocked_entries: blocks } = inbox;
  const { tab, filters, expanded } = workspace;
  const signals = tab === 'signals';
  const items = signals ? rows : blocks;
  const selected = filters[tab];
  const endpoints = [...new Set(items.map(item => item.endpoint_id))].sort();
  const matches = (item: AbuseInboxRowModel | AbuseInboxBlockedEntryModel) => !selected || item.endpoint_id === selected;
  const visible = signals ? rows.filter(matches).map((row, index) => renderSignal(row, index, expanded))
    : blocks.filter(matches).map(renderBlock);
  const tabButton = (id: AbuseTab, label: string, count: number) => `
    <button id="abuse-tab-${id}" type="button" role="tab" aria-controls="abuse-panel-${id}"
      aria-selected="${tab === id}" tabindex="${tab === id ? 0 : -1}" data-abuse-tab="${id}">
      ${label} <span>${count}</span>
    </button>`;
  const empty = signals ? `No abuse signals in ${header.window_label.toLowerCase()}.` : 'No IPs are currently banned.';
  const description = signals
    ? `${e(header.window_label)} · ${e(header.threshold_explanation)}`
    : 'Currently banned sources, including those without recent signals.';
  return `
    <div class="abuse-header">
      <h2 id="recued-reception-abuse-heading" data-recued-reception-abuse-heading>Abuse Inbox</h2>
      ${button({ label: 'Refresh', size: 'xs', icon: 'refresh', action: 'reception-open-abuse-inbox' })}
    </div>
    <div class="abuse-tools">
      <div role="tablist" aria-label="Abuse views">
        ${tabButton('signals', 'Signals', header.total_signals)}
        ${tabButton('banned', 'Banned IPs', header.blocked_count)}
      </div>
      <select aria-label="Filter by endpoint" data-abuse-filter>
        <option value="">All endpoints</option>
        ${endpoints.map(id => `<option value="${e(id)}"${selected === id ? ' selected' : ''}>${e(id)}</option>`).join('')}
      </select>
    </div>
    <div id="abuse-panel-${tab}" role="tabpanel" aria-labelledby="abuse-tab-${tab}">
      <p class="abuse-summary" role="status">${selected ? `${visible.length} of ${items.length} · ` : ''}${description}</p>
      ${visible.length ? `<ul class="abuse-list">${visible.join('')}</ul>` : emptyHint({ message: empty })}
    </div>
    <div id="abuse-panel-${signals ? 'banned' : 'signals'}" role="tabpanel" aria-labelledby="abuse-tab-${signals ? 'banned' : 'signals'}" hidden></div>`;
};
