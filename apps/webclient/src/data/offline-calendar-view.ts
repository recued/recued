import { allDayEventDays, eventSpanIn } from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { calendarDayLabel, calendarTimeLabel } from './calendar-event-actions.js';
import type { OfflineCalendarCopy, OfflineCalendarEvent, OfflineCalendarSummary } from './offline-calendar-store.js';
import { offlineCopyTime, type OfflineRow } from './offline-copy-view.js';

const status = (event: OfflineCalendarEvent): string =>
  event.status === 'cancelled' ? 'Cancelled' : event.status === 'tentative' ? 'Tentative' : 'Confirmed';

const allDay = (event: OfflineCalendarEvent): string => {
  const days = allDayEventDays(event);
  const first = calendarDayLabel(days.first);
  return days.first === days.last ? first : `${first} – ${calendarDayLabel(days.last)}`;
};

export const eventRows = (copies: OfflineCalendarSummary[]): OfflineRow[] => {
  const now = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const today: OfflineRow[] = [], upcoming: OfflineRow[] = [], past: OfflineRow[] = [];
  const clocks = new Map<string, Intl.DateTimeFormat>();
  const startLabel = (event: OfflineCalendarEvent): string => {
    if (event.is_all_day) return `All day · ${allDay(event)}`;
    try {
      let clock = clocks.get(event.timezone);
      if (!clock) {
        clock = new Intl.DateTimeFormat(undefined, {
          year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: event.timezone,
        });
        clocks.set(event.timezone, clock);
      }
      return clock.format(event.start_at);
    } catch { return calendarTimeLabel(event.start_at, event.timezone); }
  };
  for (const { id, event, attachmentName } of copies) {
    const { start, end } = eventSpanIn(event, zone);
    const group = end <= midnight ? past : start < tomorrow ? today : upcoming;
    const title = event.summary || 'Untitled event';
    const meta = startLabel(event);
    group.push({
      id, title, meta, location: event.location || undefined, status: status(event),
      attachment: attachmentName ?? undefined,
      group: group === past ? 'Past' : group === today ? 'Today' : 'Upcoming',
      search: [title, meta, status(event), event.location, event.timezone, attachmentName].join(' '),
    });
  }
  return [...today, ...upcoming, ...past.reverse()];
};

export const eventDetails = (copy: OfflineCalendarCopy): string => {
  const { event } = copy;
  return `
    <h2 tabindex="-1">${e(event.summary || 'Untitled event')}</h2>
    <p class="offline-saved"><span class="offline-status" data-status-kind="${e(event.status)}">${status(event)}</span>
      Saved ${offlineCopyTime(copy.savedAt)}</p>
    <dl>
      <div><dt>${event.is_all_day ? 'All day' : 'Start'}</dt><dd>${e(event.is_all_day ? allDay(event) : calendarTimeLabel(event.start_at, event.timezone))}</dd></div>
      ${event.is_all_day ? '' : `<div><dt>End</dt><dd>${e(calendarTimeLabel(event.end_at, event.timezone))}</dd></div>
        <div><dt>Time zone</dt><dd>${e(event.timezone || 'Unknown')}</dd></div>`}
      ${event.location ? `<div><dt>Location</dt><dd>${e(event.location)}</dd></div>` : ''}
    </dl>
    ${copy.file ? '<section data-offline-file-content aria-label="Saved file"></section>' : ''}
    ${event.description ? `<section aria-label="Event description"><h3>Description</h3><p class="offline-description">${e(event.description)}</p>
      ${event.description_truncated ? '<p>Saved description was shortened by the calendar.</p>' : ''}</section>` : ''}`;
};
