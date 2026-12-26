import type { SessionSignup, SessionSignupList } from '@recued/contracts';
import { e, renderActionIcon } from '@recued/ui-shared';
import { receptionSessionSignupAddress } from './navigation.js';
import { formatSessionSignupTime } from './session-signup-pages-dialog.js';

export interface SignupDirectory {
  query: string;
  status: string;
  pages: number;
  origin?: { id: string; scrollTop: number };
}

const labels = {
  open: 'Registration open', waitlist: 'Waitlist priority', full: 'All seats reserved',
  closed: 'Registration closed', started: 'Registration ended', event_changed: 'Calendar needs review',
};

const filters: Record<keyof typeof labels, string> = {
  open: 'Open', waitlist: labels.waitlist, full: 'Full', closed: 'Closed', started: 'Ended', event_changed: 'Needs review',
};

// The waitlist can have first claim on a vacancy. Older servers omit
// available_seats, so an absent value must never imply a queue or a free seat.
const stateOf = (row: SessionSignup) =>
  row.status === 'open' && row.available_seats === 0 ? 'waitlist' : row.status;

export const seatSummary = (row: SessionSignup) => {
  const state = stateOf(row);
  const available = row.available_seats;
  const label = state === 'open' && available !== undefined
    ? `${available} ${available === 1 ? 'seat' : 'seats'} available` : labels[state];
  return `<div class="signup-seats">
    <span>${row.reserved} of ${row.capacity} seats reserved</span>
    <span class="signup-state" data-state="${e(state)}">${e(label)}</span>
  </div>`;
};

export const directoryFilters = (directory: SignupDirectory, disabled: boolean) => `
  <div class="signup-filters">
    <label class="signup-search">${renderActionIcon('search')}
      <input type="search" aria-label="Search sessions" name="session-search" placeholder="Search sessions"
        autocomplete="off" maxlength="160" value="${e(directory.query)}"${disabled ? ' disabled' : ''}>
    </label>
    <select name="session-status" aria-label="Registration status"${disabled ? ' disabled' : ''}>
      <option value="">All statuses</option>
      ${Object.entries(filters).map(([value, text]) =>
        `<option value="${value}"${value === directory.status ? ' selected' : ''}>${text}</option>`).join('')}
    </select>
  </div>`;

export const directoryResults = (list: SessionSignupList, directory: SignupDirectory, disabled: boolean) => {
  const terms = directory.query.trim().toLocaleLowerCase().split(/\s+/u);
  const visible = list.signups.filter(row => {
    if (directory.status && stateOf(row) !== directory.status) return false;
    const title = row.title.toLocaleLowerCase();
    return terms.every(word => title.includes(word));
  });
  const filtered = directory.status || directory.query.trim();
  const count = `${filtered ? `${visible.length} of ` : ''}${list.signups.length} ${list.signups.length === 1 ? 'session' : 'sessions'}${list.next_cursor ? ' loaded' : ''}`;
  return `
    <div class="signup-bar signup-result-count">
      <span role="status">${count}</span>
      ${filtered ? `<button type="button" data-signup-action="clear"${disabled ? ' disabled' : ''}>Clear filters</button>` : ''}
      ${list.next_cursor ? `<button type="button" data-signup-action="more-signups"${disabled ? ' disabled' : ''}>More sign-ups</button>` : ''}
    </div>
    ${visible.length ? `<ul aria-label="Sign-ups">${visible.map(row => `
      <li class="signup-session">
        <div>
          <h3><a data-signup-id="${e(row.signup_id)}" href="${e(receptionSessionSignupAddress(row.signup_id))}">${e(row.title)}</a></h3>
          <p>${e(formatSessionSignupTime(row))}</p>
        </div>
        ${seatSummary(row)}
        ${renderActionIcon('chevron-right')}
      </li>`).join('')}</ul>`
      : `<p class="signup-card">${list.next_cursor ? 'No matches in the loaded sessions. Load more sign-ups or change the filters.' : 'No sessions match these filters.'}</p>`}`;
};

// Cursor reads are also used when returning from a roster. Keep the old
// results on a failed refresh and only commit a complete set of pages.
export const readSignupPages = async (
  read: (cursor?: string) => Promise<SessionSignupList>,
  pages: number, previous?: SessionSignupList,
) => {
  const sessions = new Map(previous?.signups.map(row => [row.signup_id, row]));
  let cursor = previous?.next_cursor;
  let count = 0;
  do {
    const reply = await read(cursor ?? undefined);
    for (const row of reply.signups) sessions.set(row.signup_id, row);
    cursor = reply.next_cursor;
    count++;
  } while (cursor && count < pages);
  return { list: { signups: [...sessions.values()], next_cursor: cursor }, count };
};
