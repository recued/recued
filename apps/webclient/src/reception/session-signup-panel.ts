import type {
  Conn, ServerRpcRegistry, SessionSignup, SessionSignupCreateInput,
  SessionSignupEvent, SessionSignupEvents, SessionSignupList, SessionSignupRoster,
} from '@recued/contracts';
import { e, renderActionIcon } from '@recued/ui-shared';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { paintSecretLink } from '../shell/secret-on-screen.js';
import { parseShellRoute } from '../shell/route.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { directoryFilters, directoryResults, readSignupPages, type SignupDirectory } from './session-signup-directory.js';
import { rosterTabs, rosterView, reservationResults, type SignupButton, type SignupDecision, type RosterTab } from './session-signup-roster.js';
import { parseReceptionAddress, receptionSessionSignupAddress } from './navigation.js';
import { formatSessionSignupTime as formatTime, openSessionSignupPages } from './session-signup-pages-dialog.js';

type SignupMethod = Extract<keyof ServerRpcRegistry, `reception.session_signup.${string}`>;
export type SessionSignupConn = Conn<Pick<ServerRpcRegistry, SignupMethod>>;

export { SESSION_SIGNUP_STYLES } from './session-signup-styles.js';

interface SignupOptions {
  host: HTMLElement;
  document: Document;
  conn: SessionSignupConn;
  signupId?: string;
  navigate(hash: string): void;
}

// The shell has already checked for unsaved edits and pending writes here.
// Keep only the directory position across same-section routes. Each roster
// gets its own lifetime so late reads cannot apply to a different session.
export const mountSessionSignupPanel = (opts: SignupOptions) => {
  const directory: SignupDirectory = { query: '', status: '', pages: 1 };
  let view = mountSignupView(opts, directory);
  return {
    hasInFlightWork: () => view.hasInFlightWork(),
    hasUnsavedChanges: () => view.hasUnsavedChanges(),
    navigateDeepLinkAfterLeave(hash: string) {
      const address = parseReceptionAddress(parseShellRoute(hash));
      if (address?.kind !== 'session-signup' && !(address?.kind === 'section' && address.section === 'sessions')) return false;
      const signupId = address.kind === 'session-signup' ? address.signupId : undefined;
      if (signupId) view.remember(signupId);
      view.dispose();
      view = mountSignupView({ ...opts, signupId }, directory);
      return true;
    },
    dispose: () => view.dispose(),
  };
};

const mountSignupView = (opts: SignupOptions, directory: SignupDirectory) => {
  const { host, conn, document: doc, signupId, navigate } = opts;
  const pane = () => host.closest<HTMLElement>('[data-recued-webclient-content]') ?? doc.scrollingElement;
  const focusTracker = trackCustomerWorkspaceFocus(doc);
  let tab: RosterTab = 'roster';
  const root = doc.createElement('section');
  root.className = 'reception-session-signups';
  root.setAttribute('aria-label', 'Session sign-ups');
  host.appendChild(root);
  let mode: 'list' | 'edit' | 'review' | 'roster' = signupId ? 'roster' : 'list';
  let list: SessionSignupList | undefined;
  let calendars: SessionSignupEvents | undefined;
  let roster: SessionSignupRoster | undefined;
  /** Claim links the owner pressed Show on; each paints a mask until then (`../shell/secret-on-screen.ts`). */
  const shownClaims = new Set<string>();
  const claimLink = (waitlistId: string | undefined) =>
    waitlistId ? roster?.waitlist?.entries.find(guest => guest.waitlist_id === waitlistId)?.offer?.claim_url : undefined;
  let event: SessionSignupEvent | undefined;
  let title = '', capacity = '', error = '', status = '', rosterQuery = '';
  let review: SessionSignupCreateInput | undefined;
  let confirm: SignupDecision | null = null;
  type MoveReview = { guest: SessionSignupRoster['reservations'][number]; sessions?: SessionSignupList; destinationId?: string };
  let moveReview: MoveReview | null = null;
  let movedTo: SessionSignup | undefined;
  let pending: 'read' | 'write' | null = null;
  let disposed = false;
  const lifetime = new AbortController();
  let sharedPages: ReturnType<typeof openSessionSignupPages> | undefined;

  const button: SignupButton = (action, label, options = {}) =>
    `<button type="button" data-signup-action="${action}"${options.primary ? ' class="signup-primary"' : ''}
      ${options.id ? ` data-reservation-id="${e(options.id)}"` : ''}
      ${options.ariaLabel ? ` aria-label="${e(options.ariaLabel)}"` : ''}
      ${options.waitlistId ? ` data-waitlist-id="${e(options.waitlistId)}"` : ''}${pending || options.disabled ? ' disabled' : ''}>${options.icon ? renderActionIcon(options.icon) : ''}${e(label)}</button>`;
  const sessionLink = (id: string) => e(receptionSessionSignupAddress(id));
  const calendarOptions = () => (calendars?.calendars ?? []).map(source =>
    `<option value="${e(source.slug)}"${source.slug === calendars?.calendar ? ' selected' : ''}>${e(source.name)}</option>`).join('');
  const eventOptions = () => (calendars?.events ?? []).map(row =>
    `<option value="${e(row.source_id)}"${row.source_id === event?.source_id ? ' selected' : ''}>${e(row.title)} · ${e(formatTime(row))}</option>`).join('');

  const listView = () => `
    <div class="signup-bar signup-directory">
      <h2 tabindex="-1">Session sign-ups</h2>
      <div class="signup-actions">
        ${button('refresh', 'Refresh', { ariaLabel: 'Refresh sign-ups', icon: 'refresh' })}
        ${button('shared-pages', 'Shared pages', { ariaLabel: 'Shared sign-up pages', icon: 'link' })}
        ${button('new', 'New session', { primary: true, ariaLabel: 'New session sign-up', icon: 'add' })}
      </div>
    </div>
    ${list?.signups.length ? `${directoryFilters(directory, !!pending)}
      <div data-signup-results>${directoryResults(list, directory, !!pending)}</div>`
      : list ? '<p class="signup-card">No session sign-ups yet.</p>' : ''}`;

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
    if (roster && !rosterTabs(roster).includes(tab)) tab = 'roster';
    root.innerHTML = `
      ${mode === 'edit' || mode === 'review' ? '<h2>Session sign-ups</h2>' : ''}
      ${error ? `<p role="alert" tabindex="-1">${e(error)}</p>` : ''}
      ${status || pending ? `<p role="status">${e(pending === 'write' ? 'Saving…' : pending === 'read' ? 'Loading…' : status)}</p>` : ''}
      ${movedTo ? `<p><a href="${sessionLink(movedTo.signup_id)}" data-signup-moved>Open destination roster</a></p>` : ''}
      ${moveReview ? moveView(moveReview)
        : mode === 'list' ? listView() : mode === 'edit' ? editView() : mode === 'review' ? reviewView() : rosterView(roster, tab, rosterQuery, confirm, button, !!pending, shownClaims)}`;
    for (const field of root.querySelectorAll<HTMLInputElement>('[data-claim-link]')) {
      const url = claimLink(field.getAttribute('data-claim-link') ?? undefined);
      if (url) paintSecretLink(field, url, shownClaims.has(url));
    }
  };
  const focus = (selector: string) => root.querySelector<HTMLElement>(selector)?.focus();
  const run = async (kind: 'read' | 'write', work: () => Promise<void>, focusAfter?: string): Promise<boolean> => {
    if (disposed || pending) return false;
    const ownsFocus = focusTracker.capture();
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
        if (ownsFocus() && !ok) focus('[role="alert"]');
        else if (ownsFocus() && focusAfter) {
          const target = root.querySelector<HTMLElement>(focusAfter);
          (target ?? root.querySelector<HTMLElement>('[data-signup-move-heading], [name="roster-search"], [data-signup-action="refresh"]'))?.focus();
        }
      }
    }
    return ok && !disposed;
  };
  const sessionLinks = () => Array.from(root.querySelectorAll<HTMLAnchorElement>('a[data-signup-id]'));
  const readPage = (cursor?: string) => {
    if (disposed) throw new Error('Session directory closed.');
    return conn('reception.session_signup.list', cursor ? { cursor } : undefined);
  };
  const revealSession = (link: HTMLAnchorElement) => {
    link.focus({ preventScroll: true });
    link.closest('li')?.scrollIntoView({ block: 'nearest' });
  };
  const readList = async (append = false) => {
    const previous = list;
    if (append && !previous?.next_cursor) return;
    const ownsFocus = focusTracker.capture();
    const ok = await run('read', async () => {
      const result = await readSignupPages(readPage, append ? 1 : directory.pages, append ? previous : undefined);
      if (disposed) return;
      list = result.list;
      directory.pages = append ? directory.pages + 1 : result.count;
    });
    if (!ok) return;
    const origin = directory.origin;
    directory.origin = undefined;
    if (!ownsFocus()) return;
    if (origin) {
      const link = sessionLinks().find(node => node.dataset.signupId === origin.id);
      const scroll = pane();
      if (link) {
        if (scroll) scroll.scrollTop = origin.scrollTop;
        revealSession(link);
      } else {
        // A changed registration may no longer pass the saved status filter.
        focus(list?.signups.length ? '[name="session-search"]' : 'h2');
      }
    } else if (append) {
      const oldIds = new Set(previous?.signups.map(row => row.signup_id));
      const firstNew = sessionLinks().find(node => !oldIds.has(node.dataset.signupId!));
      if (firstNew) revealSession(firstNew);
      else focus(list?.next_cursor ? '[data-signup-action="more-signups"]' : '[name="session-search"]');
    } else if (previous) focus('[data-signup-action="refresh"]');
  };
  const readMoveSessions = (review: MoveReview, append = false) => run('read', async () => {
    const result = await readSignupPages(readPage, 1, append ? review.sessions : undefined);
    review.sessions = result.list;
    if (!selectedDestination(review)) review.destinationId = undefined;
  }, '[name="move-destination"]');
  const readEvents = (slug?: string, append = false) => run('read', async () => {
    const result = await conn('reception.session_signup.events', {
      ...(slug !== undefined ? { slug } : {}), ...(append && calendars?.next_offset != null ? { offset: calendars.next_offset } : {}),
    });
    calendars = append && calendars ? { ...result, events: [...calendars.events, ...result.events] } : result;
    if (!append) event = undefined;
  }, '[name="event"]');
  const readRoster = (initial = false) => {
    if (signupId) void run('read', async () => {
      roster = await conn('reception.session_signup.get', { signup_id: signupId });
      confirm = null;
    }, initial ? 'h2' : '[data-signup-action="refresh"]');
  };

  const filterList = () => {
    const results = root.querySelector<HTMLElement>('[data-signup-results]');
    if (results && list) results.innerHTML = directoryResults(list, directory, !!pending);
  };
  const selectTab = (next: string) => {
    if (!roster || pending || disposed || confirm) return;
    const selected = rosterTabs(roster).find(name => name === next);
    if (!selected) return;
    tab = selected;
    status = ''; error = ''; movedTo = undefined;
    draw();
    focus('[role="tab"][aria-selected="true"]');
  };
  root.addEventListener('keydown', action => {
    if (!roster || !(action.target as HTMLElement).matches('[data-signup-tab]')) return;
    const tabs = rosterTabs(roster);
    const index = tabs.indexOf(tab);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[action.key];
    if (next === undefined) return;
    action.preventDefault();
    selectTab(tabs[(next + tabs.length) % tabs.length]!);
  });

  root.addEventListener('input', (action) => {
    const field = action.target as HTMLInputElement;
    if (field.name === 'session-search') { directory.query = field.value; filterList(); }
    if (field.name === 'title') title = field.value;
    if (field.name === 'capacity') capacity = field.value;
    if (field.name === 'roster-search' && roster) {
      rosterQuery = field.value;
      const results = root.querySelector<HTMLElement>('[data-signup-roster-results]');
      if (results) results.innerHTML = reservationResults(roster, rosterQuery, button);
    }
  });
  root.addEventListener('change', (action) => {
    const field = action.target as HTMLSelectElement;
    if (pending) return;
    if (field.name === 'session-status') { directory.status = field.value; filterList(); return; }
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
    const next = (action.target as Element).closest<HTMLElement>('[data-signup-tab]')?.dataset.signupTab;
    if (next) { selectTab(next); return; }
    const target = (action.target as Element).closest?.<HTMLButtonElement>('[data-signup-action]');
    if (!target || pending || disposed) return;
    switch (target.dataset.signupAction) {
      case 'share': selectTab('manage'); break;
      case 'show-offer': {
        const waitlistId = target.dataset.waitlistId;
        const url = claimLink(waitlistId);
        if (!url || !waitlistId) return;
        if (shownClaims.has(url)) shownClaims.delete(url);
        else shownClaims.add(url);
        draw();
        focus(`[data-signup-action="show-offer"][data-waitlist-id="${CSS.escape(waitlistId)}"]`);
        break;
      }
      case 'clear':
        directory.query = ''; directory.status = '';
        draw(); focus('[name="session-search"]');
        break;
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
      case 'release': {
        const id = target.dataset.reservationId;
        if (!id || !roster?.reservations.some(guest => guest.reservation_id === id)) return;
        confirm = { mode: 'release', id }; draw(); focus('[data-signup-action="keep"]');
        break;
      }
      case 'keep': {
        const id = confirm?.mode === 'release' ? confirm.id : undefined;
        confirm = null; error = ''; draw();
        focus(id ? `[data-signup-action="release"][data-reservation-id="${CSS.escape(id)}"]` : '[data-signup-action="close"]');
        break;
      }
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
  const scroll = pane();
  if (scroll) scroll.scrollTop = 0;
  if (signupId) readRoster(true); else void readList();
  return {
    remember(id: string) {
      if (mode === 'list' && sessionLinks().some(link => link.dataset.signupId === id)) {
        directory.origin = { id, scrollTop: pane()?.scrollTop ?? 0 };
      }
    },
    hasInFlightWork: () => pending === 'write' || sharedPages?.hasInFlightWork() === true,
    hasUnsavedChanges: () => sharedPages?.hasUnsavedChanges() === true
      || (mode === 'edit' || mode === 'review') && (!!event || !!title || !!capacity),
    dispose() { disposed = true; focusTracker.dispose(); lifetime.abort(); root.remove(); },
  };
};
