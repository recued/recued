import type { AvailabilityPoll, AvailabilityPollList } from '@recued/contracts';
import { e, renderActionIcon } from '@recued/ui-shared';
import { receptionPollAddress } from './navigation.js';

export interface PollDirectory {
  query: string;
  status: string;
  pages: number;
  origin?: { id: string; scrollTop: number };
}

const statuses = { open: 'Collecting replies', expired: 'Voting ended', chosen: 'Time chosen', closed: 'Closed' };

export const statusText = ({ status, chosen }: AvailabilityPoll): string => {
  if (chosen?.event.status === 'created') return 'Event created';
  if (chosen?.event.status === 'rescheduled') return 'Meeting time saved';
  return statuses[status];
};

export const replyCount = (row: AvailabilityPoll) =>
  `${row.guests.filter(guest => guest.available_times !== null).length} of ${row.guests.length} replied`;

export const pollDate = (row: AvailabilityPoll) => {
  const formatter = new Intl.DateTimeFormat(undefined, {
    timeZone: row.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
  if (row.chosen) return formatter.format(row.times[row.chosen.time_index]!.start_at);
  if (row.status === 'closed') return `Created ${formatter.format(row.created_at)}`;
  return `Voting ${row.status === 'expired' ? 'ended' : 'ends'} ${formatter.format(row.expires_at)}`;
};

export const directoryResults = (list: AvailabilityPollList, directory: PollDirectory, loading: boolean) => {
  const terms = directory.query.trim().toLocaleLowerCase().split(/\s+/u);
  const filtered = directory.status || directory.query.trim();
  const visible = list.polls.filter(row => {
    if (directory.status && row.status !== directory.status) return false;
    const title = row.title.toLocaleLowerCase();
    return terms.every(word => title.includes(word));
  });
  const count = `${filtered ? `${visible.length} of ` : ''}${list.polls.length} ${list.polls.length === 1 ? 'poll' : 'polls'}${list.next_cursor ? ' loaded' : ''}`;
  return `<div class="poll-actions poll-result-count">
      <span role="status">${count}</span>
      ${filtered ? `<button type="button" data-poll-action="clear"${loading ? ' disabled' : ''}>Clear filters</button>` : ''}
      ${list.next_cursor ? `<button type="button" data-poll-action="more" data-poll-focus="more"${loading ? ' disabled' : ''}>Load more</button>` : ''}
    </div>
    ${visible.length ? `<ul class="poll-list poll-directory" aria-label="Polls">${visible.map(row => `
      <li class="poll-card">
        <h3><a data-poll-id="${e(row.poll_id)}" href="${e(receptionPollAddress(row.poll_id))}">${e(row.title)}</a></h3>
        <span class="poll-state" data-state="${e(row.status)}">${e(statusText(row))}</span>
        <p class="poll-muted">${e(pollDate(row))}</p>
        <span class="poll-muted">${replyCount(row)}</span>
        ${renderActionIcon('chevron-right')}
      </li>`).join('')}</ul>` : `<p class="poll-card">${list.next_cursor
      ? 'No matches in the loaded polls. Load more or change the filters.' : 'No polls match these filters.'}</p>`}`;
};

export const renderDirectory = (list: AvailabilityPollList | undefined, directory: PollDirectory, loading: boolean) => `
  <div class="poll-heading">
    <h2 tabindex="-1">Availability polls</h2>
    <div class="poll-actions">
      <button type="button" data-poll-action="refresh" data-poll-focus="refresh" title="Refresh" aria-label="Refresh"${loading ? ' disabled' : ''}>${renderActionIcon('refresh')}</button>
      <a class="poll-button poll-primary" href="${receptionPollAddress('new')}">${renderActionIcon('add')}New poll</a>
    </div>
  </div>
  ${list?.polls.length ? `<div class="poll-filters">
    <label>${renderActionIcon('search')}<input type="search" aria-label="Search polls" placeholder="Search polls"
      autocomplete="off" data-poll-field="search" data-poll-focus="search" value="${e(directory.query)}"${loading ? ' disabled' : ''}></label>
    <select aria-label="Poll status" data-poll-field="status" data-poll-focus="status"${loading ? ' disabled' : ''}>
      <option value="">All statuses</option>
      ${Object.entries(statuses).map(([key, text]) =>
        `<option value="${key}"${directory.status === key ? ' selected' : ''}>${key === 'open' ? 'Open' : text}</option>`).join('')}
    </select>
  </div>
  <div data-poll-results>${directoryResults(list, directory, loading)}</div>`
    : list ? '<p class="poll-card">Offer meeting times and share a private link with each guest to collect replies.</p>' : ''}`;

// Re-read cursor pages on return. Commit only a complete refresh, so a failed
// read can be retried without losing the selected page or showing stale votes.
export const readPollPages = async (
  read: (cursor?: string) => Promise<AvailabilityPollList>,
  pages: number, previous?: AvailabilityPollList,
) => {
  const rows = new Map(previous?.polls.map(row => [row.poll_id, row]));
  let cursor = previous?.next_cursor;
  let count = 0;
  do {
    const page = await read(cursor ?? undefined);
    for (const row of page.polls) rows.set(row.poll_id, row);
    count++;
    cursor = page.next_cursor;
  } while (cursor && count < pages);
  return { list: { polls: [...rows.values()], next_cursor: cursor }, count };
};
