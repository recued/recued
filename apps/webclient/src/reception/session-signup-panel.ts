import type {
  Conn, ServerRpcRegistry, SessionSignup, SessionSignupCreateInput,
  SessionSignupEvent, SessionSignupEvents, SessionSignupList, SessionSignupRoster,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { receptionSessionSignupAddress } from './navigation.js';
import { formatSessionSignupTime as formatTime, openSessionSignupPages } from './session-signup-pages-dialog.js';

type SignupMethod = Extract<keyof ServerRpcRegistry, `reception.session_signup.${string}`>;
export type SessionSignupConn = Conn<Pick<ServerRpcRegistry, SignupMethod>>;

export const SESSION_SIGNUP_STYLES = `
.reception-session-signups { display:grid; gap:16px; max-width:760px; }
.reception-session-signups :is(h2,h3,h4,p) { margin:0; }
.reception-session-signups .signup-stack { display:grid; gap:12px; }
.reception-session-signups .signup-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.reception-session-signups .signup-card { padding:14px; border-radius:10px; border:1px solid var(--border); background:var(--surface); overflow-wrap:anywhere; }
.reception-session-signups .signup-field { display:grid; gap:5px; }
.reception-session-signups fieldset { border:0; padding:0; margin:0; min-width:0; }
.reception-session-signups :is(button,input,select) {
  max-width:100%; min-height:42px; box-sizing:border-box; padding:7px 10px; border:1px solid var(--border);
  border-radius:8px; background:var(--surface); color:inherit; font:inherit;
}
.reception-session-signups .signup-field :is(input,select) { width:100%; }
.reception-session-signups button:enabled { cursor:pointer; }
.reception-session-signups button:disabled { opacity:.6; }
.reception-session-signups .signup-primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent,#fff); }
.reception-session-signups :is(button,a,input,select):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.reception-session-signups ul { display:grid; gap:8px; margin:0; padding:0; list-style:none; }
.reception-session-signups .signup-guest { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; }
.reception-session-signups .signup-attendance { font-size:.875rem; color:var(--fg-muted); margin-top:4px; }
`;

const statusText: Record<SessionSignup['status'], string> = {
  open: 'Registration open', full: 'All seats reserved', closed: 'Registration closed',
  started: 'Registration ended', event_changed: 'Calendar event needs review. New sign-ups are paused.',
};
const filled = (session: SessionSignup): string => `${session.reserved} of ${session.capacity} seats reserved`;

export const mountSessionSignupPanel = (opts: {
  host: HTMLElement;
  document: Document;
  conn: SessionSignupConn;
  signupId?: string;
  navigate(hash: string): void;
}) => {
  const { host, conn, document: doc, signupId, navigate } = opts;
  const root = doc.createElement('section');
  root.className = 'reception-session-signups';
  root.setAttribute('aria-label', 'Session sign-ups');
  host.appendChild(root);
  let mode: 'list' | 'edit' | 'review' | 'roster' = signupId ? 'roster' : 'list';
  let list: SessionSignupList | undefined;
  let calendars: SessionSignupEvents | undefined;
  let roster: SessionSignupRoster | undefined;
  let event: SessionSignupEvent | undefined;
  let title = '', capacity = '', error = '', status = '', rosterQuery = '';
  let review: SessionSignupCreateInput | undefined;
  let confirm: { mode: 'close' } | { mode: 'release'; id: string } | null = null;
  type MoveReview = { guest: SessionSignupRoster['reservations'][number]; sessions?: SessionSignupList; destinationId?: string };
  let moveReview: MoveReview | null = null;
  let movedTo: SessionSignup | undefined;
  let pending: 'read' | 'write' | null = null;
  let disposed = false;
  const lifetime = new AbortController();
  let sharedPages: ReturnType<typeof openSessionSignupPages> | undefined;

  const button = (action: string, label: string, options: { id?: string; waitlistId?: string; primary?: boolean; disabled?: boolean; ariaLabel?: string } = {}) =>
    `<button type="button" data-signup-action="${action}"${options.primary ? ' class="signup-primary"' : ''}
      ${options.id ? ` data-reservation-id="${e(options.id)}"` : ''}
      ${options.ariaLabel ? ` aria-label="${e(options.ariaLabel)}"` : ''}
      ${options.waitlistId ? ` data-waitlist-id="${e(options.waitlistId)}"` : ''}${pending || options.disabled ? ' disabled' : ''}>${e(label)}</button>`;
  const sessionLink = (id: string) => e(receptionSessionSignupAddress(id));
  const calendarOptions = () => (calendars?.calendars ?? []).map(source =>
    `<option value="${e(source.slug)}"${source.slug === calendars?.calendar ? ' selected' : ''}>${e(source.name)}</option>`).join('');
  const eventOptions = () => (calendars?.events ?? []).map(row =>
    `<option value="${e(row.source_id)}"${row.source_id === event?.source_id ? ' selected' : ''}>${e(row.title)} · ${e(formatTime(row))}</option>`).join('');

  const listView = () => `
    <div class="signup-actions">${button('new', 'New session sign-up', { primary: true })}
      ${button('shared-pages', 'Shared sign-up pages')}
      ${button('refresh', 'Refresh sign-ups')}</div>
    ${list?.signups.length ? `<ul aria-label="Sign-ups">${list.signups.map(row => `
      <li class="signup-card signup-stack">
        <h3><a href="${sessionLink(row.signup_id)}">${e(row.title)}</a></h3>
        <p>${e(formatTime(row))}</p><p>${e(filled(row))} · ${e(statusText[row.status])}</p>
      </li>`).join('')}</ul>` : list ? '<p>No session sign-ups yet.</p>' : ''}
    ${list?.next_cursor ? `<div>${button('more-signups', 'More sign-ups')}</div>` : ''}`;

  const editView = () => `
    <h3 tabindex="-1">New session sign-up</h3>
    <form class="signup-stack">
      <fieldset class="signup-stack"${pending ? ' disabled' : ''}>
        <label class="signup-field">Calendar
          <select name="calendar">${calendarOptions()}</select>
        </label>
        <label class="signup-field">Event
          <select name="event" required><option value="">Choose an event</option>${eventOptions()}</select>
        </label>
        ${calendars?.events.length === 0 ? '<p>Choose a calendar with an upcoming, confirmed, timed event that can be shared.</p>' : ''}
        <div class="signup-actions">
          ${button('reload-events', 'Reload events')}
          ${calendars?.next_offset != null ? button('more-events', 'More events') : ''}
        </div>
        <label class="signup-field">Public title
          <input name="title" maxlength="160" value="${e(title)}" required>
        </label>
        <label class="signup-field">Seats
          <input name="capacity" type="number" inputmode="numeric" min="1" max="200" step="1" value="${e(capacity)}" required>
        </label>
      </fieldset>
      <div class="signup-actions">
        ${button('cancel', 'Cancel')}
        <button class="signup-primary" type="submit"${!event || pending ? ' disabled' : ''}>Review public page</button>
      </div>
    </form>`;

  const reviewView = () => event && review ? `
    <h3 tabindex="-1">Review public page</h3>
    <div class="signup-card signup-stack">
      <h4>${e(review.title)}</h4>
      <p>${e(formatTime(event))}</p>
      <p>${review.capacity} ${review.capacity === 1 ? 'seat' : 'seats'} available</p>
      <p>Guests will see these details and enter their name and email to reserve one seat.</p>
    </div>
    <div class="signup-actions">${button('edit', 'Back to details')}${button('publish', 'Publish sign-up', { primary: true })}</div>` : '';

  const waitlistView = (row: SessionSignupRoster) => {
    const waitlist = row.waitlist;
    if (!waitlist || (row.status !== 'open' && row.status !== 'full')) return '';
    const format = new Intl.DateTimeFormat(undefined, { timeZone: row.timezone, dateStyle: 'medium', timeStyle: 'short' });
    return `<section class="signup-stack" aria-labelledby="signup-waitlist-title">
      <h4 id="signup-waitlist-title">Waitlist</h4>
      ${waitlist.entries.length ? `<ul aria-label="Waiting guests">${waitlist.entries.map(guest => `
        <li class="signup-card signup-stack">
          <div class="signup-guest"><div><strong>${e(guest.name)}</strong><p>${e(guest.email)}</p></div>
            ${waitlist.next_offer_id === guest.waitlist_id
              ? button('offer-next', 'Offer next seat', { waitlistId: guest.waitlist_id, primary: true }) : ''}
          </div>
          ${guest.offer ? `<p>Seat held until ${e(format.format(guest.offer.expires_at))} · ${e(row.timezone)}.</p>
            ${guest.offer.claim_url ? `<label class="signup-field">Claim link for ${e(guest.name)}
              <input data-claim-link="${e(guest.waitlist_id)}" value="${e(guest.offer.claim_url)}" readonly>
            </label><div>${button('copy-offer', 'Copy claim link', { waitlistId: guest.waitlist_id })}</div>` : ''}` : ''}
        </li>`).join('')}</ul>` : '<p>No one is waiting.</p>'}
    </section>`;
  };

  const reservationResults = (row: SessionSignupRoster): string => {
    if (row.reservations.length === 0) return '<p>No seats reserved yet.</p>';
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
      return `<li class="signup-card signup-guest">
        <div><strong>${e(guest.name)}</strong><p>${e(guest.email)}</p>
          ${checkedInAt != null ? `<p class="signup-attendance">Checked in · ${e(time.format(checkedInAt))}</p>` : ''}
        </div>
        <div class="signup-actions">
          ${guest.attendance ? button('check-in', actionLabel, { id: guest.reservation_id, ariaLabel: `${actionLabel} for ${guestLabel}` }) : ''}
          ${row.reservation_moves_available && checkedInAt == null
            ? button('move', 'Move reservation', { id: guest.reservation_id, ariaLabel: `Move reservation for ${guestLabel}` }) : ''}
          ${button('release', 'Release seat', { id: guest.reservation_id, ariaLabel: `Release seat for ${guestLabel}` })}
        </div>
      </li>`;
    }).join('')}</ul>`;
  };

  const rosterView = () => {
    const row = roster;
    if (!row) return `<a href="${e(receptionSessionSignupAddress())}">All session sign-ups</a><div>${button('refresh', 'Refresh roster')}</div>`;
    const releaseId = confirm?.mode === 'release' ? confirm.id : undefined;
    const releasing = row.reservations.find(item => item.reservation_id === releaseId);
    const hasAttendance = row.reservations.some(guest => guest.attendance !== undefined);
    const checkedIn = row.reservations.filter(guest => guest.attendance?.checked_in_at != null).length;
    return `
      <a href="${e(receptionSessionSignupAddress())}">All session sign-ups</a>
      <h3 tabindex="-1">${e(row.title)}</h3><p>${e(formatTime(row))}</p>
      <p>${e(filled(row))} · ${e(statusText[row.status])}</p>
      ${row.share_url ? `<div class="signup-card signup-stack">
        <label class="signup-field">Share link <input name="share" value="${e(row.share_url)}" readonly></label>
        <div>${button('copy', 'Copy link')}</div>
      </div>` : row.status === 'open' || row.status === 'full' ? '<p>Set a public address for Reception to share this page.</p>' : ''}
      <div class="signup-actions">
        ${button('refresh', 'Refresh roster')}
        ${row.status !== 'closed' && row.status !== 'started' ? button('close', 'Close registration') : ''}
      </div>
      ${confirm ? `<div class="signup-card signup-stack" role="group" aria-label="Confirm change">
        <p>${releasing ? `Release the seat for ${e(releasing.name)} (${e(releasing.email)})? Their name and email will be removed from this roster.${releasing.attendance?.checked_in_at != null ? ' This also removes their check-in.' : ''}`
          : 'Close registration and end outstanding offers? Existing reservations stay on the roster.'}</p>
        <div class="signup-actions">${button('keep', 'Cancel')}
          ${button('confirm', releasing ? 'Release this seat' : 'Close registration now', { primary: true })}</div>
      </div>` : ''}
      <h4>Roster</h4>
      ${hasAttendance ? `<p>${checkedIn} of ${row.reserved} reserved guests checked in</p>` : ''}
      ${row.reservations.length ? `<label class="signup-field">Find a guest
        <input type="search" name="roster-search" placeholder="Name or email" autocomplete="off" maxlength="254"
          value="${e(rosterQuery)}"${pending ? ' disabled' : ''}>
      </label>` : ''}
      <div data-signup-roster-results>${reservationResults(row)}</div>
      ${waitlistView(row)}`;
  };

  const destinations = (review: MoveReview): Array<SessionSignup & { available_seats: number }> =>
    (review.sessions?.signups ?? []).filter((session): session is SessionSignup & { available_seats: number } =>
      session.signup_id !== signupId && session.status === 'open' && (session.available_seats ?? 0) > 0)
      .sort((a, b) => a.start_at - b.start_at);
  const selectedDestination = (review: MoveReview) => destinations(review).find(session => session.signup_id === review.destinationId);

  const moveView = (review: MoveReview) => {
    const choices = destinations(review);
    const selected = selectedDestination(review);
    return `
      <h3 tabindex="-1" data-signup-move-heading>Move reservation</h3>
      <p>${e(review.guest.name)} (${e(review.guest.email)})</p>
      ${roster ? `<p>Currently in ${e(roster.title)} · ${e(formatTime(roster))}</p>` : ''}
      ${choices.length ? `<label class="signup-field">Destination session
        <select name="move-destination"${pending ? ' disabled' : ''}>
          <option value="">Choose a session</option>
          ${choices.map(session => `<option value="${e(session.signup_id)}"${session.signup_id === review.destinationId ? ' selected' : ''}>
            ${e(session.title)} · ${e(formatTime(session))}
          </option>`).join('')}
        </select>
      </label>` : review.sessions ? `<p>${review.sessions.next_cursor
        ? 'Load more sessions to look for an open seat.' : 'No other session has a seat available.'}</p>` : ''}
      ${selected ? `<div class="signup-card signup-stack">
        <p>${e(formatTime(selected))}</p>
        <p>${selected.available_seats} ${selected.available_seats === 1 ? 'seat' : 'seats'} available</p>
      </div>` : ''}
      <div class="signup-actions">
        ${button('refresh-destinations', 'Refresh sessions')}
        ${review.sessions?.next_cursor ? button('more-destinations', 'More sessions') : ''}
      </div>
      <div class="signup-actions">
        ${button('cancel-move', 'Cancel')}
        ${button('confirm-move', 'Confirm move', { primary: true, disabled: !selected })}
      </div>`;
  };

  const draw = () => {
    if (disposed) return;
    root.innerHTML = `
      <h2>Session sign-ups</h2>
      ${error ? `<p role="alert">${e(error)}</p>` : ''}
      ${status || pending ? `<p role="status">${e(pending === 'write' ? 'Saving…' : pending === 'read' ? 'Loading…' : status)}</p>` : ''}
      ${movedTo ? `<p><a href="${sessionLink(movedTo.signup_id)}" data-signup-moved>Open destination roster</a></p>` : ''}
      ${moveReview ? moveView(moveReview)
        : mode === 'list' ? listView() : mode === 'edit' ? editView() : mode === 'review' ? reviewView() : rosterView()}`;
  };
  const focus = (selector: string) => root.querySelector<HTMLElement>(selector)?.focus();
  const run = async (kind: 'read' | 'write', work: () => Promise<void>, focusAfter?: string): Promise<boolean> => {
    if (disposed || pending) return false;
    pending = kind;
    error = ''; status = ''; movedTo = undefined;
    draw();
    let ok = false;
    try { await work(); ok = true; }
    catch (cause) { error = humanizeRpcError(cause); }
    finally {
      pending = null;
      if (!disposed) {
        draw();
        if (focusAfter) {
          const target = root.querySelector<HTMLElement>(focusAfter);
          (target ?? root.querySelector<HTMLElement>('[data-signup-move-heading], [name="roster-search"], [data-signup-action="refresh"]'))?.focus();
        }
      }
    }
    return ok && !disposed;
  };
  const readList = (append = false) => run('read', async () => {
    const result = await conn('reception.session_signup.list', append && list?.next_cursor ? { cursor: list.next_cursor } : undefined);
    list = append && list ? { ...result, signups: [...list.signups, ...result.signups] } : result;
  });
  const readMoveSessions = (review: MoveReview, append = false) => run('read', async () => {
    const before = review.sessions;
    const reply = await conn('reception.session_signup.list', append && before?.next_cursor ? { cursor: before.next_cursor } : undefined);
    if (append && before) {
      const ids = new Set(before.signups.map(session => session.signup_id));
      review.sessions = { ...reply, signups: [...before.signups, ...reply.signups.filter(session => !ids.has(session.signup_id))] };
    } else review.sessions = reply;
    if (!selectedDestination(review)) review.destinationId = undefined;
  }, '[name="move-destination"]');
  const readEvents = (slug?: string, append = false) => run('read', async () => {
    const result = await conn('reception.session_signup.events', {
      ...(slug !== undefined ? { slug } : {}), ...(append && calendars?.next_offset != null ? { offset: calendars.next_offset } : {}),
    });
    calendars = append && calendars ? { ...result, events: [...calendars.events, ...result.events] } : result;
    if (!append) event = undefined;
  }, '[name="event"]');
  const readRoster = () => {
    if (signupId) void run('read', async () => {
      roster = await conn('reception.session_signup.get', { signup_id: signupId });
      confirm = null;
    });
  };

  root.addEventListener('input', (action) => {
    const field = action.target as HTMLInputElement;
    if (field.name === 'title') title = field.value;
    if (field.name === 'capacity') capacity = field.value;
    if (field.name === 'roster-search' && roster) {
      rosterQuery = field.value;
      const results = root.querySelector<HTMLElement>('[data-signup-roster-results]');
      if (results) results.innerHTML = reservationResults(roster);
    }
  });
  root.addEventListener('change', (action) => {
    const field = action.target as HTMLSelectElement;
    if (pending) return;
    if (field.name === 'move-destination' && moveReview) {
      moveReview.destinationId = field.value || undefined;
      draw(); focus('[name="move-destination"]');
      return;
    }
    if (mode !== 'edit') return;
    if (field.name === 'calendar') { void readEvents(field.value); return; }
    if (field.name === 'event') {
      event = calendars?.events.find(row => row.source_id === field.value);
      title = event?.title ?? '';
      draw();
      focus('[name="event"]');
    }
  });
  root.addEventListener('submit', (action) => {
    action.preventDefault();
    if (pending || mode !== 'edit' || !event) return;
    const { slug, source_id, record_id, incarnation, version } = event;
    if (!title.trim()) { error = 'Enter a public title.'; draw(); focus('[name="title"]'); return; }
    review = {
      request_id: globalThis.crypto.randomUUID(), event: { slug, source_id, record_id, incarnation, version },
      title: title.trim(), capacity: Number(capacity),
    };
    mode = 'review'; error = ''; draw(); focus('h3');
  });
  root.addEventListener('click', (action) => {
    const target = (action.target as Element).closest?.<HTMLButtonElement>('[data-signup-action]');
    if (!target || pending || disposed) return;
    switch (target.dataset.signupAction) {
      case 'shared-pages': {
        if (!sharedPages) {
          sharedPages = openSessionSignupPages(doc, conn, lifetime.signal);
          void sharedPages.closed.then(() => { sharedPages = undefined; });
        }
        break;
      }
      case 'new': {
        mode = 'edit'; title = ''; capacity = ''; event = undefined; review = undefined; calendars = undefined;
        void readEvents();
        break;
      }
      case 'cancel': mode = 'list'; error = ''; draw(); focus('[data-signup-action="new"]'); break;
      case 'edit': mode = 'edit'; error = ''; draw(); focus('h3'); break;
      case 'refresh': if (signupId) readRoster(); else void readList(); break;
      case 'more-signups': void readList(true); break;
      case 'reload-events': void readEvents(calendars?.calendar ?? undefined); break;
      case 'more-events': void readEvents(calendars?.calendar ?? undefined, true); break;
      case 'publish': {
        const input = review;
        if (!input) return;
        void run('write', async () => { roster = await conn('reception.session_signup.create', input); })
          .then(saved => { if (saved && roster) { mode = 'roster'; navigate(receptionSessionSignupAddress(roster.signup_id)); } });
        break;
      }
      case 'close': confirm = { mode: 'close' }; draw(); focus('[data-signup-action="keep"]'); break;
      case 'check-in': {
        const reservation_id = target.dataset.reservationId;
        const guest = roster?.reservations.find(item => item.reservation_id === reservation_id);
        if (!signupId || !guest?.attendance) return;
        const checked_in = guest.attendance.checked_in_at === null;
        const expected_revision = guest.attendance.revision;
        void run('write', async () => {
          roster = await conn('reception.session_signup.set_attendance', {
            signup_id: signupId, reservation_id: guest.reservation_id, checked_in, expected_revision,
          });
          const saved = roster.reservations.find(item => item.reservation_id === guest.reservation_id);
          status = saved?.attendance && (saved.attendance.checked_in_at !== null) === checked_in
            ? checked_in ? 'Guest checked in.' : 'Check-in undone.'
            : 'The roster changed. Review the reservation.';
        }, `[data-signup-action="check-in"][data-reservation-id="${CSS.escape(guest.reservation_id)}"]`);
        break;
      }
      case 'move': {
        const guest = roster?.reservations.find(item => item.reservation_id === target.dataset.reservationId);
        if (!signupId || !roster?.reservation_moves_available || !guest || guest.attendance?.checked_in_at != null) return;
        confirm = null;
        moveReview = { guest };
        void readMoveSessions(moveReview);
        break;
      }
      case 'refresh-destinations':
      case 'more-destinations':
        if (moveReview) void readMoveSessions(moveReview, target.dataset.signupAction === 'more-destinations');
        break;
      case 'cancel-move': {
        const id = moveReview?.guest.reservation_id;
        moveReview = null; error = ''; status = ''; draw();
        if (id) focus(`[data-signup-action="move"][data-reservation-id="${CSS.escape(id)}"]`);
        break;
      }
      case 'confirm-move': {
        const review = moveReview;
        const destination = review && selectedDestination(review);
        if (!signupId || !review || !destination) return;
        void run('write', async () => {
          const result = await conn('reception.session_signup.move', {
            signup_id: signupId, reservation_id: review.guest.reservation_id, destination_signup_id: destination.signup_id,
          });
          roster = result.source; movedTo = result.destination; moveReview = null;
          status = `${review.guest.name} moved to ${movedTo.title}.`;
        }, '[data-signup-moved], [data-signup-action="confirm-move"]');
        break;
      }
      case 'release': if (target.dataset.reservationId) {
        confirm = { mode: 'release', id: target.dataset.reservationId }; draw(); focus('[data-signup-action="keep"]');
      } break;
      case 'keep': confirm = null; draw(); focus('[data-signup-action="refresh"]'); break;
      case 'confirm': {
        const decision = confirm;
        if (!decision || !signupId) return;
        void run('write', async () => {
          roster = decision.mode === 'close' ? await conn('reception.session_signup.close', { signup_id: signupId })
            : await conn('reception.session_signup.release', { signup_id: signupId, reservation_id: decision.id });
          status = decision.mode === 'close' ? 'Registration closed.' : 'Seat released.';
          confirm = null;
        }, '[data-signup-action="refresh"]');
        break;
      }
      case 'offer-next': {
        const waitlistId = target.dataset.waitlistId;
        if (!signupId || !waitlistId || roster?.waitlist?.next_offer_id !== waitlistId) return;
        void run('write', async () => {
          roster = await conn('reception.session_signup.offer_next', { signup_id: signupId, waitlist_id: waitlistId });
          status = 'Seat held. Share the claim link with the guest.';
        }, `[data-signup-action="copy-offer"][data-waitlist-id="${CSS.escape(waitlistId)}"]`);
        break;
      }
      case 'copy':
      case 'copy-offer': {
        const waitlistId = target.dataset.waitlistId;
        const link = () => waitlistId ? roster?.waitlist?.entries.find(guest => guest.waitlist_id === waitlistId)?.offer?.claim_url
          : roster?.share_url;
        const url = link();
        if (!url) return;
        const focusOwner = doc.activeElement;
        void (async () => {
          let copied = false;
          try { await doc.defaultView!.navigator.clipboard.writeText(url); copied = true; } catch { /* Select the link for manual copy. */ }
          if (disposed || link() !== url || pending || confirm || doc.activeElement !== focusOwner) return;
          status = copied ? 'Link copied.' : 'Select and copy the link.';
          draw();
          if (copied) focus(waitlistId ? `[data-signup-action="copy-offer"][data-waitlist-id="${CSS.escape(waitlistId)}"]`
            : '[data-signup-action="copy"]');
          else {
            const input = root.querySelector<HTMLInputElement>(waitlistId ? `[data-claim-link="${CSS.escape(waitlistId)}"]` : '[name="share"]');
            input?.focus(); input?.select();
          }
        })();
        break;
      }
    }
  });
  if (signupId) readRoster(); else void readList();
  return {
    hasInFlightWork: () => pending === 'write' || sharedPages?.hasInFlightWork() === true,
    hasUnsavedChanges: () => sharedPages?.hasUnsavedChanges() === true
      || (mode === 'edit' || mode === 'review') && (!!event || !!title || !!capacity),
    dispose() { disposed = true; lifetime.abort(); root.remove(); },
  };
};
