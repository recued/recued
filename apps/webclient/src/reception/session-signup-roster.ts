import type { SessionSignupRoster } from '@recued/contracts';
import { e, renderActionIcon, type IconName } from '@recued/ui-shared';
import { SECRET_STATE_ATTR, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import { receptionSessionSignupAddress } from './navigation.js';
import { seatSummary } from './session-signup-directory.js';
import { formatSessionSignupTime as formatTime } from './session-signup-pages-dialog.js';

export type SignupButton = (action: string, label: string, options?: {
  id?: string; waitlistId?: string; primary?: boolean; disabled?: boolean; ariaLabel?: string; icon?: IconName;
}) => string;
export type RosterTab = 'roster' | 'waitlist' | 'manage';
export type SignupDecision = { mode: 'close' } | { mode: 'release'; id: string };

export const rosterTabs = (row: SessionSignupRoster): RosterTab[] => {
  const tabs: RosterTab[] = ['roster'];
  if (row.waitlist && (row.status === 'open' || row.status === 'full')) tabs.push('waitlist');
  if (row.share_url || (row.status !== 'closed' && row.status !== 'started')) tabs.push('manage');
  return tabs;
};

/** A claim link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
 *  `shownClaims` holds the claim links the owner pressed Show on, so a new link starts hidden. */
const waitlistView = (row: SessionSignupRoster, button: SignupButton, shownClaims: ReadonlySet<string>) => {
  const waitlist = row.waitlist;
  if (!waitlist?.entries.length) return '<p class="signup-card">No one is waiting.</p>';
  const format = new Intl.DateTimeFormat(undefined, { timeZone: row.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const waiting = waitlist.entries.filter(guest => !guest.offer);
  const held = waitlist.entries.flatMap(guest => guest.offer ? [{ ...guest, offer: guest.offer }] : []);
  const next = waiting.find(guest => guest.waitlist_id === waitlist.next_offer_id);
  const guidance = next ? 'Offer the next seat, then share the claim link with the guest.'
    : !row.share_url ? 'Set a public address for Reception before offering a seat.'
    : 'No seat is ready to offer. Refresh after a cancellation or an expired hold.';
  return `
    ${waiting.length ? `<p class="signup-hint">${guidance}</p>
      <ul aria-label="Waiting guests">${waiting.map(guest => `
        <li class="signup-guest">
          <div><strong>${e(guest.name)}</strong><p>${e(guest.email)}</p></div>
          ${guest === next ? button('offer-next', 'Offer next seat', { waitlistId: guest.waitlist_id, primary: true }) : ''}
        </li>`).join('')}</ul>` : ''}
    ${held.length ? `<h3>Held seats</h3><ul aria-label="Held seats">${held.map(guest => `
      <li class="signup-card signup-stack">
        <div><strong>${e(guest.name)}</strong><p>${e(guest.email)}</p></div>
        <p>Seat held until ${e(format.format(guest.offer.expires_at))} · ${e(row.timezone)}.</p>
        ${guest.offer.claim_url ? `<div class="signup-copy">
          <label class="signup-field">Claim link for ${e(guest.name)}
            <input data-claim-link="${e(guest.waitlist_id)}" value="${e(secretLinkText(guest.offer.claim_url, shownClaims.has(guest.offer.claim_url)))}" ${SECRET_STATE_ATTR}="${secretState(shownClaims.has(guest.offer.claim_url))}" readonly>
          </label>${button('copy-offer', 'Copy claim link', { waitlistId: guest.waitlist_id, icon: 'copy' })}
          ${button('show-offer', secretToggleLabel(shownClaims.has(guest.offer.claim_url), 'the link'), {
            waitlistId: guest.waitlist_id,
            ariaLabel: `${secretToggleLabel(shownClaims.has(guest.offer.claim_url), 'the link')} for ${guest.name}`,
          })}
        </div>` : '<p>Set a public address for Reception to share this claim link.</p>'}
      </li>`).join('')}</ul>` : ''}`;
};

export const reservationResults = (row: SessionSignupRoster, rosterQuery: string, button: SignupButton): string => {
  const words = rosterQuery.trim().toLocaleLowerCase().split(/\s+/u);
  const matches = row.reservations.filter(guest => {
    const nameAndEmail = `${guest.name} ${guest.email}`.toLocaleLowerCase();
    return words.every(word => nameAndEmail.includes(word));
  });
  if (matches.length === 0) return '<p role="status">No reservations match this search.</p>';
  const time = new Intl.DateTimeFormat(undefined, { timeZone: row.timezone, timeStyle: 'short' });
  return `<ul aria-label="Reservations">${matches.map(guest => {
    const checkedInAt = guest.attendance?.checked_in_at;
    const actionLabel = checkedInAt == null ? 'Check in' : 'Undo check-in';
    const guestLabel = `${guest.name} (${guest.email})`;
    return `<li class="signup-guest">
      <div><strong>${e(guest.name)}</strong><p>${e(guest.email)}</p>
        ${checkedInAt != null ? `<p class="signup-attendance">Checked in · ${e(time.format(checkedInAt))}</p>` : ''}
      </div>
      <div class="signup-actions">
        ${guest.attendance ? button('check-in', actionLabel, { id: guest.reservation_id, primary: checkedInAt == null, ariaLabel: `${actionLabel} for ${guestLabel}` }) : ''}
        ${row.reservation_moves_available && checkedInAt == null
          ? button('move', 'Move', { id: guest.reservation_id, ariaLabel: `Move reservation for ${guestLabel}` }) : ''}
        ${button('release', 'Release seat', { id: guest.reservation_id, ariaLabel: `Release seat for ${guestLabel}` })}
      </div>
    </li>`;
  }).join('')}</ul>`;
};

const manageView = (row: SessionSignupRoster, button: SignupButton) => `
  ${row.share_url ? `<div class="signup-card signup-copy">
    <label class="signup-field">Share link <input name="share" value="${e(row.share_url)}" readonly></label>
    ${button('copy', 'Copy link', { icon: 'copy' })}
  </div>` : row.status === 'open' || row.status === 'full' ? '<p>Set a public address for Reception to share this page.</p>' : ''}
  ${row.status !== 'closed' && row.status !== 'started' ? `<div class="signup-card signup-bar">
    <p>Closing registration ends outstanding offers. Existing reservations stay on the roster.</p>
    ${button('close', 'Close registration')}
  </div>` : ''}`;

const decisionView = (row: SessionSignupRoster, confirm: SignupDecision, button: SignupButton) => {
  const guest = confirm.mode === 'release' ? row.reservations.find(item => item.reservation_id === confirm.id) : undefined;
  return `<div class="signup-card signup-stack" role="group" aria-label="Confirm change">
    <p>${guest ? `Release the seat for ${e(guest.name)} (${e(guest.email)})? Their name and email will be removed from this roster.${guest.attendance?.checked_in_at != null ? ' This also removes their check-in.' : ''}`
      : 'Close registration and end outstanding offers? Existing reservations stay on the roster.'}</p>
    <div class="signup-actions">${button('keep', 'Cancel')}
      ${button('confirm', guest ? 'Release this seat' : 'Close registration now', { primary: true })}</div>
  </div>`;
};

const guestsView = (row: SessionSignupRoster, query: string, button: SignupButton, pending: boolean) => {
  const checkedIn = row.reservations.filter(guest => guest.attendance?.checked_in_at != null).length;
  if (!row.reservations.length) return `<div class="signup-card signup-bar">
    <p>No seats reserved yet.</p>${row.share_url ? button('share', 'Share sign-up', { icon: 'link' }) : ''}
  </div>`;
  return `<div class="signup-tools">
    <label class="signup-search">${renderActionIcon('search')}
      <input type="search" aria-label="Find a guest" name="roster-search" placeholder="Find a guest by name or email"
        autocomplete="off" maxlength="254" value="${e(query)}"${pending ? ' disabled' : ''}>
    </label>
    ${row.reservations.some(guest => guest.attendance !== undefined)
      ? `<p class="signup-hint">${checkedIn} of ${row.reserved} reserved guests checked in</p>` : ''}
  </div>
  <div data-signup-roster-results>${reservationResults(row, query, button)}</div>`;
};

export const rosterView = (row: SessionSignupRoster | undefined, active: RosterTab, query: string,
  confirm: SignupDecision | null, button: SignupButton, pending: boolean, shownClaims: ReadonlySet<string> = new Set()) => {
  const nav = `<div class="signup-bar">
    <a href="${e(receptionSessionSignupAddress())}">${renderActionIcon('chevron-left')}All session sign-ups</a>
    ${button('refresh', 'Refresh', { ariaLabel: 'Refresh roster', icon: 'refresh' })}
  </div>`;
  if (!row) return nav;
  const tabs = rosterTabs(row);
  const tabLabel = {
    roster: `Roster <span>${row.reserved}</span>`,
    waitlist: `Waitlist <span>${row.waitlist?.entries.length ?? 0}</span>`,
    manage: 'Manage',
  };
  const heading = `<div class="signup-heading">
    <h2 tabindex="-1">${e(row.title)}</h2>
    <p>${e(formatTime(row))}</p>
    ${seatSummary(row)}
    ${row.status === 'event_changed' ? '<p>New sign-ups are paused until the calendar event is reviewed.</p>' : ''}
  </div>`;
  const header = `<div class="signup-roster-head">${nav}${heading}</div>`;
  if (confirm) return header + decisionView(row, confirm, button);
  const content = active === 'waitlist' ? waitlistView(row, button, shownClaims) : active === 'manage' ? manageView(row, button)
    : guestsView(row, query, button, pending);
  if (tabs.length === 1) return `${header}<h3>Roster</h3>${content}`;
  return `${header}
    <div role="tablist" aria-label="Session views">${tabs.map(tab => `
      <button type="button" role="tab" id="signup-tab-${tab}" data-signup-tab="${tab}" aria-controls="signup-panel-${tab}"
        aria-selected="${tab === active}" tabindex="${tab === active ? 0 : -1}"${pending ? ' disabled' : ''}>${tabLabel[tab]}</button>`).join('')}
    </div>
    ${tabs.map(tab => `<div role="tabpanel" id="signup-panel-${tab}" aria-labelledby="signup-tab-${tab}"${tab === active ? '' : ' hidden'}>
      ${tab === active ? content : ''}
    </div>`).join('')}`;
};
