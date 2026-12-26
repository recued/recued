import {
  AVAILABILITY_POLL_LIMITS as LIMITS,
  normalizeCalendarEventGuests,
  type AvailabilityPoll,
  type AvailabilityPollCreateInput,
  type AvailabilityPollList,
  type AvailabilityPollEventDraft,
  type AvailabilityPollRescheduleReview,
  type CalendarEventDestination,
  type CalendarEventGuest,
  type Conn,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { e, renderActionIcon } from '@recued/ui-shared';
import { calendarEventContextHref } from '../calendar/event-context.js';
import { calendarWallClockCandidates } from '../data/calendar-wall-clock.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { SECRET_STATE_ATTR, paintSecretLink, secretLinkText, secretState, secretToggleLabel } from '../shell/secret-on-screen.js';
import { parseShellRoute } from '../shell/route.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import {
  directoryResults, pollDate, readPollPages, renderDirectory, replyCount, statusText, type PollDirectory,
} from './availability-poll-directory.js';
import {
  acceptsTimeChoice, formatTime, guestCells, guestColumns, guestReply, offeredTimes, responseCounts, responseSummary, timeLabel, type PollGuest,
} from './availability-poll-comparison.js';
import { parseReceptionAddress, receptionPollAddress } from './navigation.js';

type PollMethod = Extract<keyof ServerRpcRegistry, `reception.availability_poll.${string}`>;
export type AvailabilityPollConn = Conn<Pick<ServerRpcRegistry,
  PollMethod | 'collection.calendar.event.destinations' | 'collection.calendar.event.get'>>;

export interface AvailabilityPollRescheduleSeed {
  target: NonNullable<AvailabilityPollCreateInput['reschedule']>;
  title: string;
  guests: CalendarEventGuest[];
  duration: number;
  eventHref: string;
}

export { AVAILABILITY_POLL_STYLES } from './availability-poll-styles.js';

interface PollOptions {
  host: HTMLElement;
  document: Document;
  conn: AvailabilityPollConn;
  pollId?: string | undefined;
  navigate(hash: string): void;
  openEvent(draft: AvailabilityPollEventDraft): void;
  rescheduleFrom?: AvailabilityPollRescheduleSeed | undefined;
  now?: () => number;
}

// Only the directory filters and position survive a trip into a poll.
// Discard private links, pending reads and any Calendar seed with the old view.
export const mountAvailabilityPollPanel = (opts: PollOptions) => {
  const directory: PollDirectory = { query: '', status: '', pages: 1 };
  let view = mountPollView(opts, directory);
  return {
    hasInFlightWork: () => view.hasInFlightWork(),
    hasUnsavedChanges: () => view.hasUnsavedChanges(),
    navigateDeepLinkAfterLeave(hash: string) {
      const address = parseReceptionAddress(parseShellRoute(hash));
      if (address?.kind !== 'poll' && !(address?.kind === 'section' && address.section === 'polls')) return false;
      const pollId = address.kind === 'poll' ? address.pollId : undefined;
      if (pollId) view.remember(pollId);
      view.dispose();
      view = mountPollView({ ...opts, pollId, rescheduleFrom: undefined }, directory);
      return true;
    },
    dispose: () => view.dispose(),
  };
};

const mountPollView = (opts: PollOptions, directory: PollDirectory) => {
  const { host, conn, document: doc, pollId } = opts;
  const pane = () => host.closest<HTMLElement>('[data-recued-webclient-content]') ?? doc.scrollingElement;
  const focusTracker = trackCustomerWorkspaceFocus(doc);
  const now = opts.now ?? Date.now;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const links = new Map<string, { share_url_once: string; link_version: number }>();
  /** Guests whose private link the owner pressed Show on. A link paints its server's address and a
   *  mask until then (`../shell/secret-on-screen.ts`); a replaced link starts hidden again. */
  const shownLinks = new Set<string>();
  const isComposer = pollId === 'new' || pollId === 'reschedule';
  const seed = pollId === 'reschedule' ? opts.rescheduleFrom : undefined;
  const initial = {
    title: seed?.title.slice(0, LIMITS.max_title) ?? '',
    guests: seed?.guests.map(guest => guest.email).join('\n') ?? '',
    duration: String(seed?.duration ?? 30),
  };
  const fields = { ...initial, times: ['', ''], repeats: ['', ''] };
  let review: AvailabilityPollRescheduleReview | null = null;
  let requestId: string | null = null, created = false;
  let poll: AvailabilityPoll | null = null;
  let list: AvailabilityPollList | undefined;
  let calendars: CalendarEventDestination[] | null = null, calendarIndex: number | null = null;
  let timeIndex: number | null = null;
  let calendarError = '', error = '', notice = '', checkingCalendars = false;
  let confirm: string | null = null, busy: string | null = null, disposed = false, loading = false;

  const button = (action: string, label: string, primary = false, disabled = false, value?: string, accessible?: string) => {
    const key = value === undefined ? action : `${action}:${value}`;
    const icon = action === 'refresh' || action === 'calendars' ? 'refresh'
      : action === 'confirm-link' || (action === 'mint' && accessible) ? 'link' : undefined;
    const name = e(accessible ?? label);
    return `<button type="button" data-poll-action="${action}" data-poll-focus="${e(key)}"
      ${value === undefined ? '' : `data-poll-value="${e(value)}"`}
      ${icon ? `title="${name}"` : ''}${accessible || icon ? ` aria-label="${name}"` : ''}
      ${primary ? 'class="poll-primary"' : ''}${disabled || loading || busy !== null ? ' disabled' : ''}>
      ${icon ? renderActionIcon(icon) : ''}${icon && accessible ? '' : `<span>${e(label)}</span>`}</button>`;
  };
  const back = `<a class="poll-back" aria-label="Availability polls" title="Availability polls" href="${receptionPollAddress()}">${renderActionIcon('chevron-left')}<span>Availability polls</span></a>`;
  const field = (label: string, input: string) => `<label class="poll-field"><span>${e(label)}</span>${input}</label>`;
  const attrs = (name: string) => `data-poll-field="${name}" data-poll-focus="${name}"`;
  const repeatedTime = (index: number) => {
    const repeated = calendarWallClockCandidates(fields.times[index] ?? '', timezone);
    if (repeated.length < 2) return '';
    const offset = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' });
    return `<select ${attrs(`repeat-${index}`)} required aria-label="Which occurrence of time ${index + 1}?">
      <option value="">Choose which occurrence</option>${repeated.map((at, choice) => `<option value="${at}"${fields.repeats[index] === String(at) ? ' selected' : ''}>${choice === 0 ? 'First' : 'Second'} (${e(offset.format(at))})</option>`).join('')}</select>`;
  };
  const renderCreate = () => pollId === 'reschedule' && !seed
    ? `<div class="poll-stack">${back}<h2>Reschedule with a poll</h2><p>Open the meeting in Calendar to start a reschedule poll.</p><a href="#data/calendar">Open Calendar</a></div>`
    : `
    <div class="poll-stack">${back}<h2>${seed ? 'Reschedule with a poll' : 'New availability poll'}</h2>
      ${seed ? `<a href="${e(seed.eventHref)}">Open original meeting</a>` : ''}</div>
    <form data-poll-create class="poll-stack">
      <fieldset class="poll-stack"${busy ? ' disabled' : ''}>
        ${field('Meeting title', `<input ${attrs('title')} value="${e(fields.title)}" maxlength="${LIMITS.max_title}" required>`)}
        ${field('Guest emails', `<textarea ${attrs('guests')} rows="3" maxlength="6500" placeholder="One address per line"${seed ? ' readonly' : ' required'}>${e(fields.guests)}</textarea>`)}
        ${field('Duration in minutes', `<input ${attrs('duration')} type="number" value="${e(fields.duration)}" min="1" max="1440"${seed ? ' readonly' : ' required'}>`)}
        <h3>Offer times</h3>
        <p class="poll-muted">Times are in ${e(timezone)}. Voting ends when the first offered time begins.</p>
        ${fields.times.map((time, index) => {
          const repeated = repeatedTime(index);
          return `<div class="poll-row">${field(`Time ${index + 1}`, `<input type="datetime-local" ${attrs(`time-${index}`)} value="${e(time)}" required>`)}
            <div data-poll-repeat-host="${index}"${repeated ? '' : ' hidden'}>${repeated}</div>
            ${fields.times.length > LIMITS.min_times ? button('remove-time', 'Remove', false, false, String(index), `Remove time ${index + 1}`) : ''}</div>`;
        }).join('')}
        <div class="poll-actions">${fields.times.length < LIMITS.max_times ? button('add-time', 'Add another time') : ''}</div>
      </fieldset>
      <div class="poll-actions"><button type="submit" class="poll-primary" data-poll-focus="create"${busy ? ' disabled' : ''}>${busy ? 'Creating…' : 'Create poll'}</button>
        <a class="poll-button" href="${seed ? e(seed.eventHref) : receptionPollAddress()}">Cancel</a></div>
    </form>`;

  const renderGuest = (guest: PollGuest, open: boolean, index: number | null, times: string[]) => {
    const url = open ? links.get(guest.invite_id)?.share_url_once : undefined;
    const response = guestReply(guest, index);
    return `<li class="poll-guest">
      <div class="poll-guest-copy"><strong>${e(guest.email)}</strong>
        <p class="poll-muted" data-poll-guest-response="${e(guest.invite_id)}" data-availability="${response.state}">${e(response.label)}</p>
      </div>
      ${guestCells(guest, times, index)}
      ${open ? confirm === guest.invite_id ? `<div class="poll-stack poll-guest-link">
        <p>Replacing the link makes the previous link stop working.</p><div class="poll-actions">
          ${button('mint', 'Replace link', false, false, guest.invite_id)}${button('cancel-confirm', 'Cancel')}</div></div>`
      : url ? `<div class="poll-stack poll-guest-link"><p class="poll-muted">Share this link only with this guest.</p>
        <div class="poll-row"><label class="poll-field"><span>Private link</span><input data-poll-link="${e(guest.invite_id)}" data-poll-focus="link:${e(guest.invite_id)}" value="${e(secretLinkText(url, shownLinks.has(guest.invite_id)))}" ${SECRET_STATE_ATTR}="${secretState(shownLinks.has(guest.invite_id))}" readonly></label>
        ${button('copy', 'Copy link', false, false, guest.invite_id, `Copy private link for ${guest.email}`)}
        ${button('show-link', secretToggleLabel(shownLinks.has(guest.invite_id), 'the link'), false, false, guest.invite_id,
          `${secretToggleLabel(shownLinks.has(guest.invite_id), 'the link')} for ${guest.email}`)}
        ${button('confirm-link', 'Replace link', false, false, guest.invite_id, `Replace private link for ${guest.email}`)}</div></div>`
      : `<div class="poll-actions">${button(guest.link_version > 0 ? 'confirm-link' : 'mint', guest.link_version > 0 ? 'Replace private link' : 'Get private link',
        false, false, guest.invite_id, `${guest.link_version > 0 ? 'Replace' : 'Get'} private link for ${guest.email}`)}</div>` : ''}
      </li>`;
  };

  const renderCalendar = () => {
    if (calendars === null) return calendarError
      ? `<p role="alert">${e(calendarError)}</p>${button('calendars', 'Reload calendars')}` : '<p role="status">Checking calendars…</p>';
    if (!calendars.length) return `<p>Connect a calendar that can send invitations to choose a time.</p>
      <div class="poll-actions"><a href="#connections/calendar">Calendar connections</a>${button('calendars', 'Reload calendars')}</div>`;
    return `<div class="poll-row">${field('Calendar', `<select aria-label="Calendar for invitations" ${attrs('calendar')}${busy ? ' disabled' : ''}>
      <option value="">Choose a calendar</option>${calendars.map((calendar, index) =>
        `<option value="${index}"${index === calendarIndex ? ' selected' : ''}>${e(calendar.name)} · ${e(calendar.slug)}</option>`).join('')}</select>`)}
      ${button('calendars', 'Reload calendars', false, false, undefined, 'Reload calendars')}</div>`;
  };

  const calendarFor = (row: AvailabilityPoll) => row.reschedule?.calendar
    ?? (calendarIndex === null ? undefined : calendars?.[calendarIndex]);

  const chooseDisabled = (row: AvailabilityPoll) => {
    const time = timeIndex === null ? undefined : row.times[timeIndex];
    return !time || time.start_at <= now() || !calendarFor(row) || loading;
  };

  const selectedTimeIndex = (row: AvailabilityPoll): number | null => {
    if (row.chosen) return row.chosen.time_index;
    if (timeIndex === null || !acceptsTimeChoice(row)) return null;
    const time = row.times[timeIndex];
    return time && time.start_at > now() ? timeIndex : null;
  };

  const choiceTitle = (row: AvailabilityPoll, index: number | null): string =>
    index === null ? 'Select a time to review' : timeLabel(row, index);

  const decisionSummary = (row: AvailabilityPoll, index: number | null) => index === null
    ? 'Compare guest responses before choosing.' : responseCounts(row, index);

  const renderDecision = (row: AvailabilityPoll, index: number | null): string => `
    <section class="poll-stack poll-decision" aria-label="Time decision">
      <div class="poll-decision-copy">
        <p class="poll-decision-time" data-poll-decision-time>${e(choiceTitle(row, index))}</p>
        <p class="poll-muted" data-poll-decision-summary>${e(decisionSummary(row, index))}</p>
      </div>
      ${row.reschedule ? '' : `<div class="poll-decision-calendar">${renderCalendar()}</div>`}
      <p class="poll-muted poll-warning">${row.status === 'open' ? 'Choosing a time closes voting. ' : 'Voting has ended. '}${row.reschedule
        ? 'Review the change to the original meeting next.' : 'Review the event in Calendar before sending invitations.'}</p>
      <div class="poll-actions">${button('choose', busy === 'choose' ? 'Checking Calendar…'
        : row.reschedule ? 'Choose time and review change' : 'Choose time and review event', true, chooseDisabled(row))}</div>
    </section>`;

  const updateAvailability = (row: AvailabilityPoll): void => {
    const index = selectedTimeIndex(row);
    for (const label of host.querySelectorAll<HTMLElement>('[data-poll-decision-time]')) {
      label.textContent = choiceTitle(row, index);
    }
    const decision = host.querySelector('[data-poll-decision-summary]');
    if (decision) decision.textContent = decisionSummary(row, index);
    for (const cell of host.querySelectorAll<HTMLElement>('[data-slot]')) {
      cell.toggleAttribute('data-selected', Number(cell.dataset.slot) === index);
    }
    for (const control of host.querySelectorAll<HTMLElement>('[data-poll-action="compare"]')) {
      control.setAttribute('aria-pressed', String(Number(control.dataset.pollValue) === index));
    }
    const summary = host.querySelector('[data-poll-response-summary]');
    if (summary) summary.textContent = index === null ? 'Select a time to see who can attend.' : responseSummary(row, index);
    const guests = new Map(row.guests.map(guest => [guest.invite_id, guest]));
    for (const item of host.querySelectorAll<HTMLElement>('[data-poll-guest-response]')) {
      const guest = guests.get(item.dataset.pollGuestResponse ?? '');
      if (guest) {
        const response = guestReply(guest, index);
        item.dataset.availability = response.state;
        item.textContent = response.label;
      }
    }
  };

  const renderReschedule = (row: AvailabilityPoll, chosen: NonNullable<AvailabilityPoll['chosen']>) => {
    const time = row.times[chosen.time_index]!;
    if (!review) return `<section class="poll-card poll-stack">
      <h3 tabindex="-1" data-poll-focus="reschedule-heading">Chosen time</h3><p>${e(formatTime(time, row.timezone))}</p>
      ${chosen.event.status === 'rescheduled'
        ? `<p>Saved for the original meeting.</p><div class="poll-actions">${button('open-created', 'Open calendar event', true)}</div>`
        : `<div class="poll-actions">${button('resume', 'Review meeting change', true, time.start_at <= now())}</div>`}
    </section>`;
    const guestListChanged = review.guests.length !== row.guests.length
      || review.guests.some(guest => !row.guests.some(invited => invited.email === guest.email));
    const durationChanged = review.current.end_at - review.current.start_at !== time.end_at - time.start_at;
    const alreadyScheduled = review.current.start_at === time.start_at && review.current.end_at === time.end_at;
    return `<section class="poll-card poll-stack" aria-label="Review meeting change">
      <h3 tabindex="-1" data-poll-focus="reschedule-heading">Review meeting change</h3>
      <p><a href="${e(calendarEventContextHref({ slug: chosen.calendar.slug, recordId: review.record_id }))}">${e(review.summary || 'Original meeting')}</a></p>
      <p><strong>Current time</strong><br>${e(formatTime(review.current, review.current.timezone))}</p>
      <p><strong>Chosen time</strong><br>${e(formatTime(time, row.timezone))}</p>
      ${durationChanged ? '<p>The chosen slot uses the duration offered in the poll.</p>' : ''}
      ${alreadyScheduled ? '<p>The meeting already has this time.</p>' : `<div class="poll-stack">
        <p>${guestListChanged ? 'The guest list changed since the poll was created. ' : ''}Google will be asked to notify these current guests.</p>
        <ul class="poll-list">${review.guests.map(guest => `<li>${e(guest.email)}</li>`).join('')}</ul>
      </div>`}
      <div class="poll-actions">
        ${button('reschedule-save', busy === 'reschedule-save' ? 'Saving…' : alreadyScheduled ? 'Finish review' : 'Update meeting and notify guests', true, time.start_at <= now())}
        ${button('close-review', 'Close review')}
      </div>
    </section>`;
  };

  const renderPoll = (row: AvailabilityPoll) => {
    const at = now();
    const showDecision = acceptsTimeChoice(row) && row.times.some(time => time.start_at > at);
    const index = selectedTimeIndex(row);
    const chosen = row.chosen;
    const times = row.times.map((_, slot) => timeLabel(row, slot));
    return `<article class="poll-stack poll-detail">
      <header class="poll-detail-heading">
        <div class="poll-heading">${back}${button('refresh', 'Refresh responses', false, loading)}</div>
        <div>
          <h2 tabindex="-1" data-poll-focus="heading">${e(row.title)}</h2>
          <p class="poll-muted">${row.status === 'open' ? '' : statusText(row) + ' · '}${replyCount(row)}${row.status === 'open' ? ` · ${e(pollDate(row))}` : ''}</p>
        </div>
      </header>
      ${chosen ? row.reschedule ? renderReschedule(row, chosen) : `<section class="poll-card poll-stack"><h3>Chosen time</h3><p>${e(formatTime(row.times[chosen.time_index]!, row.timezone))}</p>
        ${chosen.event.status === 'created' ? `<div class="poll-actions">${button('open-created', 'Open calendar event', true)}</div>`
          : chosen.event.status === 'unconfirmed' ? '<p>The save is unconfirmed. Check the selected calendar or resume the original save in Calendar.</p><a href="#data/calendar">Open Calendar</a>'
          : `<div class="poll-actions">${button('resume', 'Review calendar event', true, row.times[chosen.time_index]!.start_at <= now())}</div>`}
      </section>` : ''}
      <div class="poll-stack poll-detail-workspace">
        <section class="poll-stack poll-detail-times">
          <div class="poll-heading">
            <h3 tabindex="-1" data-poll-focus="times-heading">Offered times</h3>
            ${button('guests', 'Compare guests')}
            <span class="poll-muted">Available</span>
          </div>
          ${offeredTimes(row, index, at, !!busy)}
          ${showDecision ? renderDecision(row, index) : ''}
        </section>
        <section class="poll-stack poll-detail-guests" aria-labelledby="poll-guests-heading">
          <div class="poll-heading">
            <h3 id="poll-guests-heading" tabindex="-1" data-poll-focus="guests-heading">Guest responses</h3>
            ${button('times', 'Back to times')}
          </div>
          ${showDecision ? `<p data-poll-decision-time>${index === null ? 'Select a column to compare times.' : e(timeLabel(row, index))}</p>` : ''}
          <p class="poll-muted" data-poll-response-summary role="status">${e(responseSummary(row, index))}</p>
          <div class="poll-list poll-responses"${row.status === 'open' ? ' data-open' : ''}>
            <div class="poll-guest poll-guest-header">
              <span>Guest</span>${guestColumns(row, times, index, at, !!busy)}${row.status === 'open' ? '<span>Link</span>' : ''}
            </div>
            <ul class="poll-list">${row.guests.map(guest => renderGuest(guest, row.status === 'open', index, times)).join('')}</ul>
          </div>
        </section>
      </div>
      ${row.status === 'open' ? confirm === 'close' ? `<div class="poll-stack"><p>Close this poll without choosing a time?</p><div class="poll-actions">
        ${button('close', 'Close poll')}${button('cancel-confirm', 'Keep open')}</div></div>`
        : `<div class="poll-actions">${button('confirm-close', 'Close poll')}</div>` : ''}
    </article>`;
  };

  const render = (focusKey?: string) => {
    if (disposed) return;
    const scroll = pane();
    const offset = scroll?.scrollTop;
    const previous = (doc.activeElement as HTMLElement | null)?.getAttribute('data-poll-focus');
    const content = isComposer ? renderCreate() : poll ? renderPoll(poll) : pollId
      ? `<div class="poll-stack">${back}<h2>Availability poll</h2>${!loading ? button('refresh', 'Retry') : ''}</div>` : renderDirectory(list, directory, loading);
    host.innerHTML = `<section class="reception-polls" aria-label="Availability polls" aria-busy="${Boolean(loading || busy)}">
      ${error ? `<p role="alert" tabindex="-1" data-poll-error>${e(error)}</p>` : ''}
      ${notice ? `<p role="status">${e(notice)}</p>` : loading ? '<p role="status">Loading polls…</p>' : ''}
      ${content}
    </section>`;
    for (const field of host.querySelectorAll<HTMLInputElement>('[data-poll-link]')) {
      const id = field.getAttribute('data-poll-link') ?? '';
      const link = links.get(id)?.share_url_once;
      if (link) paintSecretLink(field, link, shownLinks.has(id));
    }
    if (scroll && offset) scroll.scrollTop = offset;
    const focus = focusKey ?? previous;
    if (!focus) return;
    const control = Array.from(host.querySelectorAll<HTMLElement>('[data-poll-focus]'))
      .find(el => el.getAttribute('data-poll-focus') === focus);
    control?.focus({ preventScroll: focus !== 'reschedule-heading' });
    // Keep newly opened private link controls in view.
    if (focusKey?.startsWith('mint:') || focusKey?.startsWith('link:') || focusKey === 'close') {
      control?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const readError = (cause: unknown) => classifyRpcError(cause).code === 'unknown_method'
    ? 'Update your Recued server to use availability polls.' : humanizeRpcError(cause);
  const pollLinks = () => Array.from(host.querySelectorAll<HTMLAnchorElement>('a[data-poll-id]'));
  const readDirectory = async (append: boolean) => {
    const previous = list;
    if (append && !previous?.next_cursor) return;
    const ownsFocus = focusTracker.capture();
    loading = true; error = ''; render();
    try {
      const result = await readPollPages(cursor => {
        if (disposed) throw new Error('Poll directory closed.');
        return conn('reception.availability_poll.list', cursor ? { cursor } : undefined);
      }, append ? 1 : directory.pages, append ? previous : undefined);
      if (disposed) return;
      list = result.list;
      directory.pages = append ? directory.pages + 1 : result.count;
    } catch (cause) { error = readError(cause); }
    finally { loading = false; render(); }
    if (disposed) return;
    if (error) {
      if (ownsFocus()) host.querySelector<HTMLElement>('[data-poll-error]')?.focus();
      return;
    }
    const origin = directory.origin;
    directory.origin = undefined;
    if (!ownsFocus()) return;
    if (!origin && !append && !previous) return;
    const oldIds = new Set(previous?.polls.map(row => row.poll_id));
    const link = pollLinks().find(node => origin ? node.dataset.pollId === origin.id : append && !oldIds.has(node.dataset.pollId!));
    if (link) {
      const scroll = pane();
      if (origin && scroll) scroll.scrollTop = origin.scrollTop;
      link.focus({ preventScroll: true });
      link.closest('li')?.scrollIntoView({ block: 'nearest' });
    } else {
      // A changed status may exclude the original poll from these results.
      const target = origin ? '[data-poll-field="search"]' : append ? '[data-poll-action="more"]' : '[data-poll-action="refresh"]';
      const control = host.querySelector<HTMLElement>(target) ?? host.querySelector<HTMLElement>('[data-poll-field="search"]');
      (control ?? host.querySelector('h2'))?.focus();
    }
  };

  const load = async (more = false) => {
    if (loading || busy || disposed || isComposer) return;
    if (!pollId) return readDirectory(more);
    const initial = !poll;
    const ownsFocus = focusTracker.capture();
    const focus = (doc.activeElement as HTMLElement | null)?.getAttribute('data-poll-focus') ?? undefined;
    loading = true; error = ''; notice = ''; render();
    try {
      const current = await conn('reception.availability_poll.get', { poll_id: pollId });
      if (disposed) return;
      poll = current; review = null; confirm = null;
      for (const [id, link] of links) {
        if (current.status !== 'open' || !current.guests.some(guest => guest.invite_id === id && guest.link_version === link.link_version)) { links.delete(id); shownLinks.delete(id); }
      }
      if (!current.reschedule && (current.status === 'open' || current.status === 'expired') && calendars === null && !calendarError) void loadCalendars();
    } catch (cause) { error = readError(cause); }
    finally { loading = false; render(ownsFocus() ? focus : undefined); }
    if (error && ownsFocus()) host.querySelector<HTMLElement>('[data-poll-error]')?.focus();
    if (initial && !disposed && ownsFocus()) {
      const header = host.querySelector<HTMLElement>('.poll-detail-heading');
      header?.querySelector('h2')?.focus({ preventScroll: true });
      const scroll = pane();
      if (scroll && header && host.getBoundingClientRect().bottom > scroll.getBoundingClientRect().bottom) {
        scroll.scrollTop += header.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 5;
      }
    }
  };

  // Calendar discovery can settle after the owner has started comparing.
  // Replace the picker alone so their selection, scroll and focus survive.
  const updateCalendar = () => {
    if (disposed || !poll) return;
    const picker = host.querySelector<HTMLElement>('.poll-decision-calendar');
    if (picker) picker.innerHTML = renderCalendar();
    const choose = host.querySelector<HTMLButtonElement>('[data-poll-action="choose"]');
    if (choose) choose.disabled = !!busy || chooseDisabled(poll);
  };

  const loadCalendars = async () => {
    const ownsFocus = focusTracker.capture();
    const restore = (doc.activeElement as HTMLElement | null)?.dataset.pollAction === 'calendars';
    if (checkingCalendars) return;
    const preferred = calendarIndex === null ? undefined : calendars?.[calendarIndex];
    checkingCalendars = true; calendarError = ''; calendars = null; calendarIndex = null; updateCalendar();
    try {
      const result = await conn('collection.calendar.event.destinations', undefined);
      if (disposed) return;
      calendars = result.destinations.filter(calendar => calendar.can_invite === true && calendar.provider !== 'local');
      const matched = preferred ? calendars.findIndex(calendar => calendar.slug === preferred.slug
        && calendar.calendar_id === preferred.calendar_id && calendar.incarnation === preferred.incarnation) : -1;
      calendarIndex = matched >= 0 ? matched : calendars.length === 1 ? 0 : null;
    } catch (cause) { calendarError = readError(cause); }
    finally {
      checkingCalendars = false;
      updateCalendar();
      if (restore && ownsFocus()) host.querySelector<HTMLElement>('[data-poll-action="calendars"]')?.focus();
    }
  };

  const run = async <T>(action: string, work: () => Promise<T>, completed: (result: T) => void, focus?: string) => {
    if (busy || loading || disposed) return;
    busy = action; error = ''; notice = ''; render();
    try {
      const result = await work();
      if (disposed) return;
      busy = null;
      completed(result);
    } catch (cause) { error = readError(cause); }
    finally {
      busy = null;
      render(focus ?? action);
      if (error && !disposed) host.querySelector<HTMLElement>('[data-poll-error]')?.focus();
    }
  };

  const onSubmit = (event: Event) => {
    if (!isComposer || pollId === 'reschedule' && !seed) return;
    event.preventDefault();
    if (busy) return;
    void run('create', async () => {
      const duration = Number(fields.duration);
      if (!Number.isInteger(duration) || duration < 1 || duration > 1440) throw new Error('Enter a duration from 1 to 1440 minutes.');
      const times = fields.times.map((time, index) => {
        const candidates = calendarWallClockCandidates(time, timezone);
        const at = candidates.length === 1 ? candidates[0] : Number(fields.repeats[index]);
        if (at === undefined || !candidates.includes(at)) throw new Error(`Time ${index + 1} needs a valid start in ${timezone}.`);
        return { start_at: at, end_at: at + duration * 60_000 };
      });
      const guests = fields.guests.split(/[\r\n,;]+/).map(email => email.trim()).filter(Boolean).map(email => ({ email }));
      const normalized = normalizeCalendarEventGuests(guests);
      if (normalized.length !== guests.length) throw new Error('Enter each guest once.');
      requestId ??= crypto.randomUUID();
      return conn('reception.availability_poll.create', {
        request_id: requestId, title: fields.title, timezone, times, guests: normalized,
        ...(seed ? { reschedule: seed.target } : {}),
      });
    }, result => { created = true; opts.navigate(receptionPollAddress(result.poll_id)); });
  };

  const onInput = (event: Event) => {
    const target = event.target as HTMLInputElement;
    const name = target.getAttribute('data-poll-field');
    if (!name || busy) return;
    if (name === 'search' || name === 'status') {
      if (!list || loading) return;
      // A search change can fire on pointer-down when the field blurs.
      // Keep the target of the pending click mounted if the input already ran.
      const key = name === 'search' ? 'query' : 'status';
      if (directory[key] === target.value) return;
      directory[key] = target.value;
      const results = host.querySelector<HTMLElement>('[data-poll-results]');
      if (results) results.innerHTML = directoryResults(list, directory, false);
      return;
    }
    if (name === 'calendar' || name.startsWith('choose-')) {
      if (name === 'calendar') calendarIndex = target.value === '' ? null : Number(target.value);
      else if (target.checked && timeIndex !== Number(target.value)) {
        timeIndex = Number(target.value);
        if (poll) updateAvailability(poll);
      }
      const choose = host.querySelector<HTMLButtonElement>('[data-poll-action="choose"]');
      if (choose && poll) choose.disabled = chooseDisabled(poll);
      return;
    }
    if (name === 'title' || name === 'guests' || name === 'duration') {
      if (fields[name] !== target.value) requestId = null;
      fields[name] = target.value;
      return;
    }
    const [kind, position] = name.split('-');
    const index = Number(position);
    if (kind === 'repeat') {
      if (fields.repeats[index] !== target.value) requestId = null;
      fields.repeats[index] = target.value;
    } else if (kind === 'time') {
      if (fields.times[index] !== target.value) {
        fields.times[index] = target.value;
        fields.repeats[index] = '';
        requestId = null;
      }
      if (event.type === 'change') {
        const repeat = host.querySelector<HTMLElement>(`[data-poll-repeat-host="${index}"]`);
        if (repeat) {
          repeat.innerHTML = repeatedTime(index);
          repeat.hidden = repeat.childElementCount === 0;
        }
      }
    }
  };

  const onClick = (event: Event) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-poll-action]');
    const action = target?.getAttribute('data-poll-action');
    const value = target?.getAttribute('data-poll-value') ?? '';
    if (!action || busy) return;
    if (action === 'show-link') {
      if (shownLinks.has(value)) shownLinks.delete(value);
      else shownLinks.add(value);
      render(`show-link:${value}`);
      return;
    }
    if (action === 'refresh' || action === 'more') { void load(action === 'more'); return; }
    if (action === 'clear') {
      directory.query = ''; directory.status = '';
      render('search');
      return;
    }
    if (action === 'calendars') { void loadCalendars(); return; }
    if (action === 'add-time' && fields.times.length < LIMITS.max_times) { fields.times.push(''); fields.repeats.push(''); requestId = null; render(`time-${fields.times.length - 1}`); return; }
    if (action === 'remove-time' && fields.times.length > LIMITS.min_times) { fields.times.splice(Number(value), 1); fields.repeats.splice(Number(value), 1); requestId = null; render(`time-${Math.min(Number(value), fields.times.length - 1)}`); return; }
    const row = poll;
    if (!row) return;
    if (action === 'guests' || action === 'times') {
      const heading = host.querySelector<HTMLElement>(`[data-poll-focus="${action}-heading"]`);
      heading?.focus({ preventScroll: true });
      heading?.closest('section')?.scrollIntoView({ block: 'start' });
      return;
    }
    if (action === 'compare') {
      const slot = Number(value);
      if (row.times[slot] && row.times[slot].start_at > now()) {
        host.querySelector<HTMLInputElement>(`input[name="time"][value="${slot}"]`)?.click();
      }
      return;
    }
    if (action === 'cancel-confirm' || action === 'confirm-link' || action === 'confirm-close') {
      const previous = confirm;
      confirm = action === 'confirm-link' ? value : action === 'confirm-close' ? 'close' : null;
      render(action === 'confirm-link' ? `mint:${value}` : action === 'confirm-close' ? 'close'
        : previous === 'close' ? 'confirm-close' : `confirm-link:${previous}`);
      return;
    }
    if (action === 'mint') {
      void run(action, () => conn('reception.availability_poll.link', { poll_id: row.poll_id, invite_id: value }), result => {
        links.set(value, result); shownLinks.delete(value); confirm = null;
        const guest = row.guests.find(item => item.invite_id === value);
        if (guest) guest.link_version = result.link_version;
      }, `link:${value}`);
    } else if (action === 'copy') {
      const url = links.get(value)?.share_url_once;
      if (!url) return;
      void run(action, async () => {
        if (!doc.defaultView?.navigator.clipboard) return false;
        try { await doc.defaultView.navigator.clipboard.writeText(url); return true; }
        catch { return false; }
      }, copied => {
        notice = copied ? 'Private link copied.' : 'Select and copy the private link.';
      }, `link:${value}`).then(() => {
        if (notice === 'Select and copy the private link.') (doc.activeElement as HTMLInputElement | null)?.select?.();
      });
    } else if (action === 'close' && confirm === 'close') {
      void run(action, () => conn('reception.availability_poll.close', { poll_id: row.poll_id }), result => {
        confirm = null; poll = result; links.clear(); shownLinks.clear();
      }, 'refresh');
    } else if (action === 'choose' && !chooseDisabled(row) && timeIndex !== null) {
      const calendar = calendarFor(row);
      if (!calendar) return;
      const chosenIndex = timeIndex;
      const { slug, calendar_id, incarnation } = calendar;
      void run(action, () => conn('reception.availability_poll.choose', {
        poll_id: row.poll_id, time_index: chosenIndex, expected_revision: row.revision,
        calendar: { slug, calendar_id, incarnation },
      }), result => {
        if (!row.reschedule) { opts.openEvent(result); return; }
        poll = { ...row, status: 'chosen', revision: row.revision + 1,
          chosen: { time_index: chosenIndex, calendar: result.calendar, event: { status: 'ready' } } };
        links.clear(); shownLinks.clear();
        review = result.reschedule ?? null;
      }, row.reschedule ? 'reschedule-heading' : undefined);
    } else if (action === 'resume') {
      if (!row.reschedule) {
        void run(action, () => conn('reception.availability_poll.draft', { poll_id: row.poll_id }), opts.openEvent);
        return;
      }
      void run(action, async () => {
        const current = await conn('reception.availability_poll.get', { poll_id: row.poll_id });
        if (current.chosen?.event.status === 'rescheduled') return { current };
        const draft = await conn('reception.availability_poll.draft', { poll_id: row.poll_id });
        return { current, reschedule: draft.reschedule };
      }, result => { poll = result.current; review = result.reschedule ?? null; }, 'reschedule-heading');
    } else if (action === 'close-review') {
      review = null; render('resume');
    } else if (action === 'reschedule-save' && review) {
      const expected_version = review.expected_version;
      void run(action, async () => {
        try { return await conn('reception.availability_poll.reschedule', { poll_id: row.poll_id, expected_version }); }
        catch (cause) { review = null; throw cause; }
      }, result => { poll = result; review = null; notice = 'Meeting time saved.'; }, 'reschedule-heading');
    } else if (action === 'open-created' && (row.chosen?.event.status === 'created' || row.chosen?.event.status === 'rescheduled')) {
      const { calendar, event } = row.chosen;
      void run(action, async () => {
        const snapshot = await conn('collection.calendar.event.get', { slug: calendar.slug, source_id: event.source_id });
        if (snapshot.incarnation !== calendar.incarnation || snapshot.event.source_id !== event.source_id) {
          throw new Error('This event no longer belongs to the calendar used for this poll.');
        }
        return calendarEventContextHref({ slug: calendar.slug, recordId: snapshot.record.record_id });
      }, opts.navigate);
    }
  };
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  host.addEventListener('change', onInput);
  host.addEventListener('submit', onSubmit);
  const scroll = pane();
  if (scroll) scroll.scrollTop = 0;
  if (isComposer) render();
  else void load();
  return {
    remember(id: string) {
      if (list && pollLinks().some(link => link.dataset.pollId === id)) {
        directory.origin = { id, scrollTop: pane()?.scrollTop ?? 0 };
      }
    },
    hasInFlightWork: () => busy !== null,
    hasUnsavedChanges: () => isComposer && !created
      && (fields.title !== initial.title || fields.guests !== initial.guests || fields.duration !== initial.duration || fields.times.some(Boolean)),
    dispose: () => {
      disposed = true; links.clear(); shownLinks.clear(); focusTracker.dispose();
      host.removeEventListener('click', onClick);
      host.removeEventListener('input', onInput);
      host.removeEventListener('change', onInput);
      host.removeEventListener('submit', onSubmit);
    },
  };
};
