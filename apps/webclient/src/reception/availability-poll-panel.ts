import {
  AVAILABILITY_POLL_LIMITS as LIMITS,
  normalizeCalendarEventGuests,
  type AvailabilityPoll,
  type AvailabilityPollCreateInput,
  type AvailabilityPollEventDraft,
  type AvailabilityPollRescheduleReview,
  type AvailabilityPollTime,
  type CalendarEventDestination,
  type CalendarEventGuest,
  type Conn,
  type ServerRpcRegistry,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { calendarEventContextHref } from '../calendar/event-context.js';
import { calendarWallClockCandidates } from '../data/calendar-wall-clock.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { receptionPollAddress } from './navigation.js';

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

export const AVAILABILITY_POLL_STYLES = `
.reception-polls { display:grid; gap:18px; max-width:780px; color:var(--fg); }
.reception-polls h2, .reception-polls h3, .reception-polls p { margin:0; }
.reception-polls .poll-stack { display:grid; gap:12px; min-width:0; }
.reception-polls .poll-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.reception-polls .poll-heading { display:flex; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between; }
.reception-polls .poll-muted { color:var(--fg-muted); }
.reception-polls .poll-card { padding:14px; border-radius:10px; background:var(--surface); border:1px solid var(--border); }
.reception-polls .poll-list { margin:0; padding:0; list-style:none; display:grid; gap:8px; }
.reception-polls .poll-field { display:grid; gap:5px; }
.reception-polls .poll-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.reception-polls .poll-row > .poll-field { flex:1 1 180px; }
.reception-polls .poll-time { display:flex; align-items:center; gap:10px; }
.reception-polls .poll-time input { flex:none; }
.reception-polls :is(button, .poll-button, input:not([type=radio]), textarea, select) {
  color:inherit; background:var(--surface); border:1px solid var(--border); border-radius:8px;
  min-height:42px; padding:7px 10px; font:inherit; max-width:100%;
}
.reception-polls .poll-field :is(input, select, textarea) { width:100%; }
.reception-polls .poll-button { display:inline-flex; align-items:center; text-decoration:none; }
.reception-polls :is(button, .poll-button):enabled { cursor:pointer; }
.reception-polls button:disabled { opacity:.6; }
.reception-polls .poll-primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent,#fff); }
.reception-polls fieldset { margin:0; padding:0; border:0; min-width:0; }
.reception-polls :is(button, a, input, textarea, select):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.reception-polls .poll-detail { gap:16px; }
.reception-polls .poll-detail h2, .reception-polls .poll-guest-copy { min-width:0; overflow-wrap:anywhere; }
.reception-polls .poll-time-copy { display:grid; min-width:0; }
.reception-polls .poll-time:has(input:checked) { border-color:var(--accent); background:var(--accent-weak); }
.reception-polls .poll-time input { accent-color:var(--accent); }
.reception-polls .poll-guest-copy [data-availability="available"] { color:var(--accent); font-weight:600; }
.reception-polls [data-poll-response-summary]:empty { display:none; }
.reception-polls .poll-detail .poll-field :is(input, select) { box-sizing:border-box; min-width:0; }
.reception-polls .poll-decision { overflow-wrap:anywhere; }
.reception-polls .poll-decision-copy { display:grid; gap:4px; min-width:0; }
.reception-polls .poll-decision-time { display:none; font-weight:650; }
.reception-polls .poll-decision-calendar { display:grid; gap:6px; min-width:0; }
.reception-polls .poll-decision-calendar .poll-row { align-items:end; }
.reception-polls .poll-decision button.poll-primary { background:var(--accent); border-color:var(--accent); color:var(--on-accent,#fff); }
@media (min-width:1280px) and (min-height:520px) and (hover:hover) and (pointer:fine) {
  .reception-polls:has(> .poll-detail) { max-width:none; }
  .reception-polls .poll-detail-heading { gap:6px; }
  .reception-polls .poll-detail-workspace {
    grid-template-columns:minmax(0,1fr) minmax(0,1.12fr); align-items:start; gap:16px 20px;
  }
  .reception-polls .poll-detail-times { grid-area:1 / 1; }
  .reception-polls .poll-detail-guests { grid-area:1 / 2; }
  .reception-polls :is(.poll-detail-times, .poll-detail-guests) { gap:8px; font-size:13px; }
  .reception-polls .poll-detail-workspace h3 { font-size:15px; }
  .reception-polls .poll-detail-workspace .poll-time { padding:8px 10px; }
  .reception-polls .poll-detail-workspace :is(.poll-time-copy, .poll-guest-copy) { font-size:13px; line-height:1.35; }
  .reception-polls .poll-guest {
    grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:8px 12px; padding:8px 10px;
  }
  .reception-polls .poll-guest .poll-guest-link { grid-column:1 / -1; }
  .reception-polls .poll-decision {
    grid-area:2 / 1 / auto / -1;
    position:sticky; inset-block-end:0; z-index:2;
    grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) auto;
    align-items:center; gap:10px 16px;
    padding:10px 12px; border:1px solid var(--border); border-radius:10px;
    background:var(--surface); box-shadow:0 -4px 16px rgb(0 0 0 / .06);
  }
  .reception-polls .poll-decision:not(:has(.poll-decision-calendar)) { grid-template-columns:minmax(0,1fr) auto; }
  .reception-polls .poll-decision-copy { grid-area:1 / 1; }
  .reception-polls .poll-decision-time { display:block; }
  .reception-polls .poll-decision > .poll-actions { align-self:end; }
  .reception-polls .poll-decision-copy, .reception-polls .poll-decision-calendar .poll-field { font-size:13px; }
  .reception-polls .poll-decision-calendar .poll-row { display:grid; grid-template-columns:minmax(0,1fr) auto; }
  .reception-polls .poll-detail-workspace:has(.poll-decision) :is(.poll-time, .poll-guest, .poll-guest :is(button, input)) {
    scroll-margin-block-end:8rem;
  }
}
`;

const formatTime = ({ start_at, end_at }: AvailabilityPollTime, timeZone: string) => {
  const date = new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'short', month: 'short', day: 'numeric' });
  const time = new Intl.DateTimeFormat(undefined, { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const startDay = date.format(start_at), endDay = date.format(end_at);
  return `${startDay}, ${time.format(start_at)} to ${startDay === endDay ? '' : `${endDay}, `}${time.format(end_at)}`;
};

const statusText = ({ status, chosen }: AvailabilityPoll): string => {
  if (chosen?.event.status === 'created') return 'Event created';
  if (chosen?.event.status === 'rescheduled') return 'Meeting time saved';
  return { open: 'Collecting replies', expired: 'Voting ended', closed: 'Closed', chosen: 'Time chosen' }[status];
};

type PollGuest = AvailabilityPoll['guests'][number];

const acceptsTimeChoice = (row: AvailabilityPoll): boolean => row.status === 'open' || row.status === 'expired';

const timeLabel = (row: AvailabilityPoll, index: number): string =>
  `Time ${index + 1} · ${formatTime(row.times[index]!, row.timezone)}`;

const guestReply = (guest: PollGuest, index: number | null) => {
  const times = guest.available_times;
  if (times === null) return { state: 'waiting', label: 'Awaiting reply' };
  if (index === null) return {
    state: 'replied',
    label: times.length > 0 ? `Available for ${times.map(time => `time ${time + 1}`).join(', ')}` : 'None of the times work',
  };
  return times.includes(index) ? { state: 'available', label: 'Available' } : { state: 'unavailable', label: 'Unavailable' };
};

const responseSummary = (row: AvailabilityPoll, index: number | null): string => {
  if (index === null) return '';
  const waiting = row.guests.filter(guest => guest.available_times === null).length;
  const available = row.guests.filter(guest => guest.available_times?.includes(index)).length;
  return `Time ${index + 1} · ${available} available · ${row.guests.length - available - waiting} unavailable · ${waiting} awaiting reply`;
};

export const mountAvailabilityPollPanel = (opts: {
  host: HTMLElement;
  document: Document;
  conn: AvailabilityPollConn;
  pollId?: string;
  navigate(hash: string): void;
  openEvent(draft: AvailabilityPollEventDraft): void;
  rescheduleFrom?: AvailabilityPollRescheduleSeed;
  now?: () => number;
}) => {
  const { host, conn, document: doc, pollId } = opts;
  const now = opts.now ?? Date.now;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const links = new Map<string, { share_url_once: string; link_version: number }>();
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
  let list: AvailabilityPoll[] = [], cursor: string | null = null;
  let calendars: CalendarEventDestination[] | null = null, calendarIndex: number | null = null;
  let timeIndex: number | null = null;
  let calendarError = '', error = '', notice = '', checkingCalendars = false;
  let confirm: string | null = null, busy: string | null = null, disposed = false, loading = false;

  const button = (action: string, label: string, primary = false, disabled = false, value?: string, accessible?: string) => {
    const key = value === undefined ? action : `${action}:${value}`;
    return `<button type="button" data-poll-action="${action}" data-poll-focus="${e(key)}"${value === undefined ? '' : ` data-poll-value="${e(value)}"`}${accessible ? ` aria-label="${e(accessible)}"` : ''}${primary ? ' class="poll-primary"' : ''}${disabled || busy !== null ? ' disabled' : ''}>${e(label)}</button>`;
  };
  const back = `<a href="${receptionPollAddress()}">Availability polls</a>`;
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

  const renderList = () => `
    <div class="poll-heading"><h2>Availability polls</h2><a class="poll-button poll-primary" href="${receptionPollAddress('new')}">New poll</a></div>
    ${list.length ? `<ul class="poll-list">${list.map(row => `<li class="poll-card poll-stack">
      <a href="${e(receptionPollAddress(row.poll_id))}"><strong>${e(row.title)}</strong></a>
      <p class="poll-muted">${statusText(row)} · ${row.guests.filter(guest => guest.available_times !== null).length} of ${row.guests.length} replied</p>
      </li>`).join('')}</ul>` : !loading && !error ? '<p>Offer meeting times and share a private link with each guest to collect replies.</p>' : ''}
    <div class="poll-actions">${button('refresh', 'Refresh', false, loading)}${cursor ? button('more', 'Load more', false, loading) : ''}</div>`;

  const renderGuest = (guest: PollGuest, open: boolean, index: number | null) => {
    const url = open ? links.get(guest.invite_id)?.share_url_once : undefined;
    const response = guestReply(guest, index);
    return `<li class="poll-card poll-stack poll-guest">
      <div class="poll-guest-copy"><strong>${e(guest.email)}</strong>
        <p class="poll-muted" data-poll-guest-response="${e(guest.invite_id)}" data-availability="${response.state}">${e(response.label)}</p>
      </div>
      ${open ? confirm === guest.invite_id ? `<div class="poll-stack poll-guest-link">
        <p>Replacing the link makes the previous link stop working.</p><div class="poll-actions">
          ${button('mint', 'Replace link', false, false, guest.invite_id)}${button('cancel-confirm', 'Cancel')}</div></div>`
      : url ? `<div class="poll-stack poll-guest-link"><p class="poll-muted">Share this link only with this guest.</p>
        <div class="poll-row"><label class="poll-field"><span>Private link</span><input data-poll-link="${e(guest.invite_id)}" data-poll-focus="link:${e(guest.invite_id)}" value="${e(url)}" readonly></label>
        ${button('copy', 'Copy link', false, false, guest.invite_id, `Copy private link for ${guest.email}`)}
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
    return `<div class="poll-row">${field('Calendar for invitations', `<select ${attrs('calendar')}${busy ? ' disabled' : ''}>
      <option value="">Choose a calendar</option>${calendars.map((calendar, index) =>
        `<option value="${index}"${index === calendarIndex ? ' selected' : ''}>${e(calendar.name)} · ${e(calendar.slug)}</option>`).join('')}</select>`)}
      ${button('calendars', 'Reload calendars')}</div>`;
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
    index === null ? 'Choose an offered time' : timeLabel(row, index);

  const renderDecision = (row: AvailabilityPoll, index: number | null): string => `
    <section class="poll-stack poll-decision" aria-label="Time decision">
      ${row.reschedule ? '' : `<div class="poll-decision-calendar">${renderCalendar()}</div>`}
      <div class="poll-decision-copy">
        <p class="poll-decision-time" data-poll-decision-time>${e(choiceTitle(row, index))}</p>
        <p class="poll-muted">${row.status === 'open' ? 'Choosing a time closes voting. ' : 'Voting has ended. '}${row.reschedule
          ? 'Review the change to the original meeting next.' : 'Review the event in Calendar before sending invitations.'}</p>
      </div>
      <div class="poll-actions">${button('choose', busy === 'choose' ? 'Checking Calendar…'
        : row.reschedule ? 'Choose time and review change' : 'Choose time and review event', true, chooseDisabled(row))}</div>
    </section>`;

  const updateAvailability = (row: AvailabilityPoll): void => {
    const index = selectedTimeIndex(row);
    const title = host.querySelector('[data-poll-decision-time]');
    const summary = host.querySelector('[data-poll-response-summary]');
    if (title) title.textContent = choiceTitle(row, index);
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
    const replies = row.guests.filter(guest => guest.available_times !== null).length;
    const canChoose = acceptsTimeChoice(row);
    const showDecision = canChoose && row.times.some(time => time.start_at > now());
    const index = selectedTimeIndex(row);
    const chosen = row.chosen;
    const deadline = row.status === 'open' ? new Intl.DateTimeFormat(undefined, {
      timeZone: row.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
    }).format(row.expires_at) : null;
    return `<article class="poll-stack poll-detail">
      <header class="poll-stack poll-detail-heading">${back}<div class="poll-heading"><h2>${e(row.title)}</h2>${button('refresh', 'Refresh responses', false, loading)}</div>
        <p class="poll-muted">${statusText(row)} · ${replies} of ${row.guests.length} replied${deadline ? ` · Voting ends ${e(deadline)}` : ''}</p>
      </header>
      ${chosen ? row.reschedule ? renderReschedule(row, chosen) : `<section class="poll-card poll-stack"><h3>Chosen time</h3><p>${e(formatTime(row.times[chosen.time_index]!, row.timezone))}</p>
        ${chosen.event.status === 'created' ? `<div class="poll-actions">${button('open-created', 'Open calendar event', true)}</div>`
          : chosen.event.status === 'unconfirmed' ? '<p>The save is unconfirmed. Check the selected calendar or resume the original save in Calendar.</p><a href="#data/calendar">Open Calendar</a>'
          : `<div class="poll-actions">${button('resume', 'Review calendar event', true, row.times[chosen.time_index]!.start_at <= now())}</div>`}
      </section>` : ''}
      <div class="poll-stack poll-detail-workspace">
        <section class="poll-stack poll-detail-times">
          <h3>Offered times</h3>
          <fieldset aria-label="Offered times" class="poll-list"${busy ? ' disabled' : ''}>
            ${row.times.map((time, slot) => {
              const count = `${time.available_count} of ${row.guests.length} available`;
              const past = time.start_at <= now();
              const text = `<span class="poll-time-copy"><strong>${e(timeLabel(row, slot))}</strong><span class="poll-muted">${count}${time.available_count === row.guests.length ? ' · Everyone can make it' : ''}${past ? ' · Passed' : ''}</span></span>`;
              return canChoose && !past ? `<label class="poll-card poll-time"><input type="radio" name="time" value="${slot}" ${attrs(`choose-${slot}`)}${slot === index ? ' checked' : ''}>${text}</label>`
                : `<div class="poll-card poll-time">${text}</div>`;
            }).join('')}
          </fieldset>
        </section>
        ${showDecision ? renderDecision(row, index) : ''}
        <section class="poll-stack poll-detail-guests" aria-labelledby="poll-guests-heading">
          <h3 id="poll-guests-heading">Guest responses</h3>
          <p class="poll-muted" data-poll-response-summary role="status">${e(index === null && showDecision
            ? 'Select a time to see who can attend.' : responseSummary(row, index))}</p>
          <ul class="poll-list">${row.guests.map(guest => renderGuest(guest, row.status === 'open', index)).join('')}</ul>
        </section>
      </div>
      ${row.status === 'open' ? confirm === 'close' ? `<div class="poll-stack"><p>Close this poll without choosing a time?</p><div class="poll-actions">
        ${button('close', 'Close poll')}${button('cancel-confirm', 'Keep open')}</div></div>`
        : `<div class="poll-actions">${button('confirm-close', 'Close poll')}</div>` : ''}
    </article>`;
  };

  const render = (focusKey?: string) => {
    if (disposed) return;
    const previous = (doc.activeElement as HTMLElement | null)?.getAttribute('data-poll-focus');
    const content = isComposer ? renderCreate() : poll ? renderPoll(poll) : pollId
      ? `<div class="poll-stack">${back}<h2>Availability poll</h2>${!loading ? button('refresh', 'Retry') : ''}</div>` : renderList();
    host.innerHTML = `<section class="reception-polls" aria-label="Availability polls" aria-busy="${Boolean(loading || busy)}">
      ${error ? `<p role="alert" data-poll-error>${e(error)}</p>` : ''}
      ${notice ? `<p role="status">${e(notice)}</p>` : loading ? '<p role="status">Loading polls…</p>' : ''}
      ${content}
    </section>`;
    const focus = focusKey ?? previous;
    if (!focus) return;
    const control = Array.from(host.querySelectorAll<HTMLElement>('[data-poll-focus]'))
      .find(el => el.getAttribute('data-poll-focus') === focus);
    control?.focus({ preventScroll: focus !== 'reschedule-heading' });
    // Link controls appear below the guest's row. Bring them above the decision bar.
    if (focusKey?.startsWith('mint:') || focusKey?.startsWith('link:')) {
      control?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const readError = (cause: unknown) => classifyRpcError(cause).code === 'unknown_method'
    ? 'Update your Recued server to use availability polls.' : humanizeRpcError(cause);
  const load = async (more = false) => {
    if (loading || busy || disposed || isComposer) return;
    const focus = (doc.activeElement as HTMLElement | null)?.getAttribute('data-poll-focus') ?? undefined;
    loading = true; error = ''; notice = ''; render();
    try {
      if (pollId) {
        const current = await conn('reception.availability_poll.get', { poll_id: pollId });
        if (disposed) return;
        poll = current; review = null;
        for (const [id, link] of links) {
          if (current.status !== 'open' || !current.guests.some(guest => guest.invite_id === id && guest.link_version === link.link_version)) links.delete(id);
        }
        if (!current.reschedule && (current.status === 'open' || current.status === 'expired') && calendars === null && !calendarError) void loadCalendars();
      } else {
        const result = await conn('reception.availability_poll.list', more && cursor ? { cursor } : undefined);
        if (disposed) return;
        list = more ? [...list, ...result.polls] : result.polls;
        cursor = result.next_cursor;
      }
    } catch (cause) { error = readError(cause); }
    finally { loading = false; render(focus); }
  };

  const loadCalendars = async () => {
    if (checkingCalendars) return;
    const preferred = calendarIndex === null ? undefined : calendars?.[calendarIndex];
    checkingCalendars = true; calendarError = ''; calendars = null; calendarIndex = null; render();
    try {
      const result = await conn('collection.calendar.event.destinations', undefined);
      if (disposed) return;
      calendars = result.destinations.filter(calendar => calendar.can_invite === true && calendar.provider !== 'local');
      const matched = preferred ? calendars.findIndex(calendar => calendar.slug === preferred.slug
        && calendar.calendar_id === preferred.calendar_id && calendar.incarnation === preferred.incarnation) : -1;
      calendarIndex = matched >= 0 ? matched : calendars.length === 1 ? 0 : null;
    } catch (cause) { calendarError = readError(cause); }
    finally { checkingCalendars = false; render(); }
  };

  const run = async <T>(action: string, work: () => Promise<T>, completed: (result: T) => void, focus?: string) => {
    if (busy || disposed) return;
    busy = action; error = ''; notice = ''; render();
    try {
      const result = await work();
      if (disposed) return;
      busy = null;
      completed(result);
    } catch (cause) { error = readError(cause); }
    finally { busy = null; render(focus ?? action); }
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
    if (action === 'refresh' || action === 'more') { void load(action === 'more'); return; }
    if (action === 'calendars') { void loadCalendars(); return; }
    if (action === 'add-time' && fields.times.length < LIMITS.max_times) { fields.times.push(''); fields.repeats.push(''); requestId = null; render(`time-${fields.times.length - 1}`); return; }
    if (action === 'remove-time' && fields.times.length > LIMITS.min_times) { fields.times.splice(Number(value), 1); fields.repeats.splice(Number(value), 1); requestId = null; render(`time-${Math.min(Number(value), fields.times.length - 1)}`); return; }
    const row = poll;
    if (!row) return;
    if (action === 'cancel-confirm' || action === 'confirm-link' || action === 'confirm-close') {
      confirm = action === 'confirm-link' ? value : action === 'confirm-close' ? 'close' : null;
      render(action === 'confirm-link' ? `mint:${value}` : action === 'confirm-close' ? 'close' : undefined);
      return;
    }
    if (action === 'mint') {
      void run(action, () => conn('reception.availability_poll.link', { poll_id: row.poll_id, invite_id: value }), result => {
        links.set(value, result); confirm = null;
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
        confirm = null; poll = result; links.clear();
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
        links.clear();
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
  if (isComposer) render();
  else void load();
  return {
    hasInFlightWork: () => busy !== null,
    hasUnsavedChanges: () => isComposer && !created
      && (fields.title !== initial.title || fields.guests !== initial.guests || fields.duration !== initial.duration || fields.times.some(Boolean)),
    dispose: () => {
      disposed = true; links.clear();
      host.removeEventListener('click', onClick);
      host.removeEventListener('input', onInput);
      host.removeEventListener('change', onInput);
      host.removeEventListener('submit', onSubmit);
    },
  };
};
