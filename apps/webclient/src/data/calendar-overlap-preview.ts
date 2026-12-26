import { allDayEventDays, DAY_MS, type CalendarAvailabilityResult, type CalendarOverlapRequest, type CalendarOverlapResult } from '@recued/contracts';
import { e, renderActionLabel, counted } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export type CalendarOverlapCaller = (request: CalendarOverlapRequest) => Promise<CalendarOverlapResult>;

const validTimestamp = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Math.abs(Number(value)) <= 8.64e15;
const BOOKING_OPTION = 'data-calendar-include-bookings';

const validBookingCheck = (value: CalendarOverlapResult['bookings']): boolean =>
  value === undefined || (value !== null && (value.status === 'unavailable'
    || (value.status === 'checked' && typeof value.truncated === 'boolean' && Array.isArray(value.overlaps)
      && value.overlaps.every(booking => booking && typeof booking.id === 'string' && booking.id.length > 0
        && typeof booking.title === 'string' && validTimestamp(booking.start_at) && validTimestamp(booking.end_at)
        && booking.start_at < booking.end_at))));

export const calendarWindowMatches = (
  value: CalendarOverlapResult | CalendarAvailabilityResult, wanted: CalendarOverlapRequest,
): boolean =>
  !!value && value.start_at === wanted.start_at && value.end_at === wanted.end_at
  && value.is_all_day === wanted.is_all_day && value.timezone === wanted.timezone
  && validTimestamp(value.checked_at) && typeof value.truncated === 'boolean' && Array.isArray(value.sources)
  && value.sources.every(source => !!source && typeof source.name === 'string'
    && ['local', 'synced', 'stale', 'unavailable'].includes(source.status)
    && (source.last_synced_at === null || validTimestamp(source.last_synced_at)));

export const calendarOverlapMatches = (value: CalendarOverlapResult, wanted: CalendarOverlapRequest): boolean =>
  calendarWindowMatches(value, wanted) && Array.isArray(value.events)
  && value.events.every(event => event && validTimestamp(event.start_at) && validTimestamp(event.end_at)
    && event.end_at > event.start_at && typeof event.is_all_day === 'boolean'
    && typeof event.summary === 'string' && Array.isArray(event.calendars)
    && event.calendars.every(name => typeof name === 'string'))
  && (!wanted.include_bookings || validBookingCheck(value.bookings));

const date = (at: number, zone: string) => new Intl.DateTimeFormat(undefined, {
  timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(at);
const syncDate = (at: number, zone: string) => new Intl.DateTimeFormat(undefined, {
  timeZone: zone, dateStyle: 'medium', timeStyle: 'short',
}).format(at);
const range = (event: CalendarOverlapResult['events'][number], zone: string) => {
  if (!event.is_all_day) return `${date(event.start_at, zone)} – ${date(event.end_at, zone)}`;
  const days = allDayEventDays(event);
  return `All day · ${days.first}${days.first === days.last ? '' : ` – ${days.last}`}`;
};

const bookingContent = (bookings: CalendarOverlapResult['bookings'], zone: string, actions?: { retry: string }) => {
  if (!bookings) return '<p>Update your Recued server to check bookings.</p>';
  if (bookings.status === 'unavailable') return `<p>Confirmed bookings could not be checked.</p>${actions?.retry ?? ''}`;
  if (!bookings.overlaps.length) return '<p>No overlapping confirmed bookings.</p>';
  return `<h5>Confirmed bookings</h5><ul class="calendar-overlap-events">${bookings.overlaps.map(booking =>
    `<li><strong>${e(booking.title)}</strong><span>${e(date(booking.start_at, zone))} – ${e(date(booking.end_at, zone))}</span>
      ${actions ? `<a href="${e(serializeShellRoute('data', 'booking', booking.id))}">Open booking</a>` : ''}</li>`).join('')}</ul>
    ${bookings.truncated ? '<p>More confirmed bookings overlap this time.</p>' : ''}`;
};

export const calendarOverlapSourcesIncomplete = (result: CalendarOverlapResult): boolean =>
  result.truncated || !result.sources.length || result.sources.some(source => source.status === 'stale' || source.status === 'unavailable');

export const renderCalendarOverlapResults = (
  result: CalendarOverlapResult, options: { includeBookings: boolean; bookingActions?: { retry: string } },
): string => {
  const partial = calendarOverlapSourcesIncomplete(result);
  const list = (events: CalendarOverlapResult['events']) =>
    `<ul class="calendar-overlap-events">${events.map(event => `<li><strong>${e(event.summary)}</strong><span>${e(event.calendars.join(' · '))}</span><span>${e(range(event, result.timezone))}</span></li>`).join('')}</ul>`;
  let body = result.events.length
    ? list(result.events.slice(0, 3))
    : `<p>${partial ? 'No overlapping events found in the data checked.' : 'No overlapping saved events found.'}</p>`;
  if (result.events.length > 3) body += `<details class="calendar-overlap-more"><summary>Show ${counted(result.events.length - 3, 'more saved event')}</summary>${list(result.events.slice(3))}</details>`;
  if (options.includeBookings) body += bookingContent(result.bookings, result.timezone, options.bookingActions);
  const warnings = result.sources.filter(source => source.status === 'stale' || source.status === 'unavailable');
  if (warnings.length) body += `<ul class="calendar-overlap-notices">${warnings.map(source => `<li>${e(source.name)}: ${source.status === 'unavailable' ? 'could not be read' : 'sync is incomplete or out of date'}${source.last_synced_at === null ? '; no successful sync recorded' : `; last synced ${e(syncDate(source.last_synced_at, result.timezone))}`}.</li>`).join('')}</ul>`;
  if (!result.sources.length) body += '<p class="calendar-overlap-muted">No saved calendars were available to check.</p>';
  if (result.truncated) body += '<p class="calendar-overlap-muted">This preview is incomplete. More saved events may overlap.</p>';
  body += `<p class="calendar-overlap-muted">Times in ${e(result.timezone)}.</p>`;
  return body;
};

/** Read-only, generation-bound state. Updating this host never replaces a time input. */
export const createCalendarOverlapPreview = (deps: {
  call?: CalendarOverlapCaller; id: 'create' | 'edit'; actionAttr: string; retryAction: string;
  onBookingChange?: () => void;
}) => {
  let request: CalendarOverlapRequest | null = null, key = '', generation = 0;
  let result: CalendarOverlapResult | null = null;
  let state: 'idle' | 'loading' | 'ready' | 'error' | 'unsupported' = 'idle';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let host: HTMLElement | null = null, disposed = false;
  let includeBookings = false;
  const retryButton = () => `<button type="button" class="data-button" ${deps.actionAttr}="${deps.retryAction}">${renderActionLabel('refresh', 'Retry check')}</button>`;
  const content = (): string => {
    const qualification = `<p class="calendar-overlap-muted">From ${includeBookings ? 'events and bookings' : 'events'} saved on this server. Connected calendars may have newer changes. This does not reserve the time.</p>`;
    let body = '';
    if (state === 'idle') body = '<p>Choose valid times to check other events.</p>';
    if (state === 'loading') body = `<p role="status">Checking saved ${includeBookings ? 'events and bookings' : 'events'}…</p>`;
    if (state === 'unsupported') body = '<p>Update your Recued server to check other events here.</p>';
    if (state === 'error') body = `<p>${includeBookings ? 'Saved events and bookings' : 'Other events'} could not be checked. You can still save.</p>${retryButton()}`;
    if (state === 'ready' && result) {
      body = renderCalendarOverlapResults(result, {
        includeBookings, bookingActions: { retry: retryButton() },
      });
    }
    return `<h4>Other events at this time</h4><div class="calendar-overlap-results" role="region" aria-label="Saved event check results" tabindex="0">${body}</div>${qualification}`;
  };
  const paint = () => { if (host?.isConnected) host.innerHTML = content(); };
  const retire = () => { generation++; if (timer !== undefined) clearTimeout(timer); timer = undefined; result = null; };
  const check = async () => {
    if (!request || !deps.call || disposed) return;
    const mine = generation, wanted = request;
    try {
      const value = await deps.call(wanted);
      if (disposed || mine !== generation) return;
      if (!calendarOverlapMatches(value, wanted)) throw new Error('Invalid preview');
      result = value; state = 'ready';
    } catch (cause) {
      if (disposed || mine !== generation) return;
      result = null; state = classifyRpcError(cause).code === 'unknown_method' ? 'unsupported' : 'error';
    }
    paint();
  };
  return {
    includesBookings: () => includeBookings,
    renderBookingOption(focusAttr: string, disabled = false): string {
      return deps.call ? `<label class="calendar-booking-option"><input type="checkbox" ${BOOKING_OPTION}="${deps.id}"
        ${focusAttr}="include-bookings"${includeBookings ? ' checked' : ''}${disabled ? ' disabled' : ''}> Include confirmed bookings</label>` : '';
    },
    bookingInput(target: HTMLElement, disabled: boolean): boolean {
      if (target.getAttribute(BOOKING_OPTION) !== deps.id) return false;
      const checked = (target as HTMLInputElement).checked;
      if (!disabled && !disposed && checked !== includeBookings) {
        includeBookings = checked;
        deps.onBookingChange?.();
      }
      return true;
    },
    update(next: CalendarOverlapRequest | null): void {
      if (disposed || !deps.call) return;
      if (next && (!validTimestamp(next.start_at) || !validTimestamp(next.end_at)
        || next.end_at <= next.start_at || next.end_at - next.start_at > 366 * DAY_MS)) next = null;
      if (next && includeBookings) next = { ...next, include_bookings: true };
      const nextKey = next ? JSON.stringify(next) : includeBookings ? 'bookings' : '';
      if (nextKey === key) return;
      retire(); key = nextKey; request = next; state = next ? 'loading' : 'idle'; paint();
      if (next) timer = setTimeout(() => { timer = undefined; void check(); }, 200);
    },
    retry(): void {
      if (!request || disposed) return;
      retire(); state = 'loading'; paint(); void check();
    },
    reset(): void { retire(); key = ''; request = null; state = 'idle'; host = null; includeBookings = false; },
    dispose(): void { this.reset(); disposed = true; },
    render(): string {
      return deps.call ? `<section class="calendar-overlap" aria-label="Other events at this time" data-calendar-overlap-preview="${deps.id}">${content()}</section>` : '';
    },
    mount(root: ParentNode): void {
      if (deps.call) host = root.querySelector?.<HTMLElement>(`[data-calendar-overlap-preview="${deps.id}"]`) ?? null;
    },
  };
};

export const CALENDAR_OVERLAP_STYLES = `
.calendar-overlap { display:grid; gap:.5rem; min-width:0; padding:.875rem 1rem; border:1px solid var(--border); border-radius:.5rem; background:var(--surface); font-size:.8125rem; line-height:1.5; overflow-wrap:anywhere; }
.calendar-overlap h4, .calendar-overlap h5, .calendar-overlap p { margin:0; }
.calendar-overlap h4 { font-size:.8125rem; font-weight:600; }
.calendar-booking-option { display:inline-flex; align-items:center; gap:.4rem; font-size:.8125rem; }
/* Late advisory results must not move Save or Create during a pointer click. */
.calendar-overlap-results { display:grid; gap:.5rem; align-content:start; block-size:14rem; overflow-y:auto; scrollbar-gutter:stable; }
.calendar-overlap .data-button { justify-self:start; }
.calendar-overlap-muted, .calendar-overlap-events span, .calendar-overlap-notices { color:var(--fg-muted); }
.calendar-overlap-events { display:grid; gap:.625rem; list-style:none; padding:0; margin:0; }
.calendar-overlap-events li { display:grid; gap:.125rem; }
.calendar-overlap-more > summary { cursor:pointer; color:var(--fg-muted); }
.calendar-overlap-more > ul { margin-top:.625rem; }
.calendar-overlap-notices { margin:0; padding-left:1.125rem; }
`;
