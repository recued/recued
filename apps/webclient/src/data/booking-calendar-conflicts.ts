import {
  CALENDAR_BOOKING_CONFLICT_DAYS, allDayEventDays, type CalendarBookingConflictEvent,
  type CalendarBookingConflictsRequest, type CalendarBookingConflictsResult,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute, serializeSourceRecordAddress } from '../shell/route.js';
import { BOOKING_CONFLICTS_WIDE } from './booking-calendar-conflicts-styles.js';

export { BOOKING_CALENDAR_CONFLICT_STYLES } from './booking-calendar-conflicts-styles.js';
export type BookingCalendarConflictsCaller = (request: CalendarBookingConflictsRequest) => Promise<CalendarBookingConflictsResult>;

const prepareReport = (result: CalendarBookingConflictsResult) => {
  const time = new Intl.DateTimeFormat(undefined, { timeZone: result.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const day = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium' });
  const range = (start: number, end: number) => time.formatRange(start, end);
  const eventTime = (event: CalendarBookingConflictEvent) => {
    if (!event.is_all_day) return range(event.start_at, event.end_at);
    const { first, last } = allDayEventDays(event);
    return `All day · ${day.formatRange(Date.parse(first), Date.parse(last))}`;
  };
  const sources = new Map(result.sources.map(source => [source.slug, source]));
  const warnings = result.sources.filter(source => source.status === 'stale' || source.status === 'unavailable');
  const reached = result.sources.filter(source => source.status !== 'unavailable').length;
  const incomplete = warnings.length > 0 || result.truncated;
  const count = result.conflicts.length;
  const status = count ? `${count} ${count === 1 ? 'booking has' : 'bookings have'} calendar overlaps.`
    : result.bookings_checked === 0 ? 'No confirmed bookings in this period.'
      : !reached ? 'No calendars could be checked.'
        : incomplete ? 'No overlaps found in the calendar data checked.' : 'No calendar conflicts found.';
  const coverage = `
    ${warnings.length ? `<section aria-label="Calendar source warnings">
      <details${warnings.length <= 2 ? ' open' : ''}>
        <summary>Incomplete calendar coverage · ${warnings.length} ${warnings.length === 1 ? 'calendar needs' : 'calendars need'} attention</summary>
        <ul aria-label="Calendars needing attention">
          ${warnings.map(source => `<li><span>${e(source.name)} · ${source.status === 'unavailable' ? 'Could not be checked' : 'Sync may be out of date'}</span>
            ${source.last_synced_at === null ? '' : `<small> · Last synced ${e(time.format(source.last_synced_at))}</small>`}</li>`).join('')}
        </ul>
      </details>
    </section>` : reached ? `<p>${reached} ${reached === 1 ? 'calendar' : 'calendars'} checked</p>` : ''}
    ${result.truncated ? '<p class="booking-conflict-limit">The check reached its result limit. More overlaps may exist.</p>' : ''}`;
  const entries = result.conflicts.map(({ booking, events }) => {
    const booked = range(booking.start_at, booking.end_at);
    const heading = booking.title || 'Untitled booking';
    const bookingHref = serializeShellRoute('data', 'booking', booking.id);
    return {
      id: booking.id,
      row: `<li><button type="button" data-conflict-select="${e(booking.id)}">
        <span class="booking-conflict-row-name">${e(heading)}</span>
        <span class="booking-conflict-row-time">${e(booked)}</span>
        <span class="booking-conflict-count">${events.length} ${events.length === 1 ? 'overlap' : 'overlaps'}</span>
      </button></li>`,
      detail: `<header class="booking-conflict-booking">
        <h3 tabindex="-1" data-conflict-selection-heading>${e(heading)}</h3>
        <p>${e(booked)}</p>
        <a class="work-entity-dialog-cancel" href="${e(bookingHref)}">Open booking</a>
      </header>
      <ul class="booking-conflict-events" aria-label="Overlapping events">${events.map(event => {
        const source = sources.get(event.slug);
        const href = serializeSourceRecordAddress({ tab: 'calendar', collectionSlug: event.slug, recordId: event.record_id });
        return `<li><a href="${e(href)}">${e(event.summary || 'Untitled event')}</a>
          <p>${e(eventTime(event))}</p>
          <p>${e(source?.name ?? event.slug)}${source?.status === 'stale' ? ' · Saved copy may be out of date' : ''}</p></li>`;
      }).join('')}</ul>`,
    };
  });
  return { status, coverage, entries, checkedAt: new Date(result.checked_at).toISOString(), checkedLabel: time.format(result.checked_at) };
};

export const createBookingCalendarConflicts = (doc: Document, caller?: BookingCalendarConflictsCaller) => {
  let active: { current(): boolean; close(restoreFocus: boolean): void } | undefined;
  return {
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(current: () => boolean, focusTrigger: () => void) {
      if (!caller || active || !current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'booking-conflict-dialog';
      dialog.setAttribute('aria-labelledby', 'booking-conflict-title');
      dialog.innerHTML = `
        <header class="booking-conflict-header">
          <h2 id="booking-conflict-title" tabindex="-1">Calendar conflicts</h2>
          <div class="booking-conflict-summary">
            <div>
              <p role="status" aria-label="Calendar check status" data-conflict-status></p>
              <p class="booking-conflict-muted">Confirmed bookings in the next ${CALENDAR_BOOKING_CONFLICT_DAYS} days</p>
            </div>
            <p data-conflict-checked hidden><span>Last successful check</span><time></time></p>
          </div>
          <div class="booking-conflict-coverage" data-conflict-coverage hidden></div>
        </header>
        <div class="booking-conflict-body" hidden>
          <section class="booking-conflict-list-pane" aria-label="Booking overlaps">
            <ul class="booking-conflict-list" aria-label="Conflicting bookings" role="list"></ul>
          </section>
          <section class="booking-conflict-detail" aria-label="Selected booking">
            <button type="button" class="work-entity-dialog-cancel" data-conflict-back>Back to conflicts</button>
            <div class="booking-conflict-detail-scroll" data-conflict-detail></div>
          </section>
        </div>
        <footer>
          <div class="booking-conflict-feedback" data-conflict-feedback hidden>
            <p data-conflict-progress role="status" hidden></p>
            <p data-conflict-error id="booking-conflict-error" role="alert" hidden></p>
          </div>
          <button type="button" class="work-entity-dialog-cancel" data-conflict-close>Close</button>
          <button type="button" class="work-entity-dialog-submit" data-conflict-refresh>Check again</button>
        </footer>`;
      const get = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
      const heading = get('h2');
      const status = get('[data-conflict-status]');
      const checked = get('[data-conflict-checked]');
      const checkedTime = get<HTMLTimeElement>('time');
      const coverage = get('[data-conflict-coverage]');
      const body = get('.booking-conflict-body');
      const list = get('.booking-conflict-list');
      const listPane = get('.booking-conflict-list-pane');
      const detailPane = get('.booking-conflict-detail');
      const detail = get('[data-conflict-detail]');
      const back = get<HTMLButtonElement>('[data-conflict-back]');
      const feedback = get('[data-conflict-feedback]');
      const progress = get('[data-conflict-progress]');
      const error = get('[data-conflict-error]');
      const refresh = get<HTMLButtonElement>('[data-conflict-refresh]');
      const closeButton = get<HTMLButtonElement>('[data-conflict-close]');
      refresh.tabIndex = closeButton.tabIndex = back.tabIndex = 0;
      const media = doc.defaultView?.matchMedia?.(BOOKING_CONFLICTS_WIDE);
      let report: ReturnType<typeof prepareReport> | undefined;
      let selectedId: string | undefined;
      let detailOpen = false, reading = false;
      let listTop = 0;
      const bookingButton = (id?: string) => Array.from(list.querySelectorAll<HTMLButtonElement>('[data-conflict-select]'))
        .find(button => button.dataset.conflictSelect === id);
      const focusHeading = () => detail.querySelector<HTMLElement>('[data-conflict-selection-heading]')?.focus({ preventScroll: true });

      const layout = () => {
        const hasEntries = !!report?.entries.length;
        const wide = media?.matches === true;
        const showList = hasEntries && (wide || !detailOpen);
        const showDetail = hasEntries && (wide || detailOpen);
        const wasVisible = !listPane.hidden && !body.hidden;
        if (wasVisible && !showList) listTop = listPane.scrollTop;
        body.hidden = !hasEntries;
        dialog.toggleAttribute('data-conflict-has-entries', hasEntries);
        listPane.hidden = !showList;
        detailPane.hidden = !showDetail;
        back.hidden = wide;
        if (showList && !wasVisible) listPane.scrollTop = listTop;
      };

      const renderSelection = () => {
        const entry = report?.entries.find(item => item.id === selectedId);
        for (const button of list.querySelectorAll<HTMLButtonElement>('[data-conflict-select]')) {
          if (button.dataset.conflictSelect === selectedId) button.setAttribute('aria-current', 'true');
          else button.removeAttribute('aria-current');
        }
        detail.innerHTML = entry?.detail ?? '';
        detail.scrollTop = 0;
        layout();
      };

      const applyReport = (next: ReturnType<typeof prepareReport>) => {
        const focused = doc.activeElement;
        const focusedRow = focused?.closest<HTMLElement>('[data-conflict-select]')?.dataset.conflictSelect;
        const focusedLink = focused?.closest('a')?.getAttribute('href');
        const hadDetailFocus = detailPane.contains(focused ?? null);
        const hadCoverageFocus = coverage.contains(focused ?? null);
        const oldId = selectedId;
        const oldIndex = report?.entries.findIndex(entry => entry.id === oldId) ?? -1;
        const previousDetailTop = detail.scrollTop;
        if (!body.hidden && !listPane.hidden) listTop = listPane.scrollTop;
        const disclosure = coverage.querySelector<HTMLDetailsElement>('details')?.open;

        report = next;
        if (!next.entries.some(entry => entry.id === oldId)) {
          selectedId = next.entries[Math.min(Math.max(oldIndex, 0), next.entries.length - 1)]?.id;
          detailOpen = false;
        }
        status.textContent = next.status;
        checkedTime.dateTime = next.checkedAt;
        checkedTime.textContent = next.checkedLabel;
        checked.hidden = false;
        coverage.innerHTML = next.coverage;
        coverage.hidden = !coverage.firstElementChild;
        const details = coverage.querySelector<HTMLDetailsElement>('details');
        if (details && disclosure !== undefined) details.open = disclosure;
        list.innerHTML = next.entries.map(entry => entry.row).join('');
        renderSelection();
        if (!listPane.hidden) listPane.scrollTop = listTop;
        if (selectedId === oldId) detail.scrollTop = previousDetailTop;
        if (focusedRow) (bookingButton(focusedRow) ?? bookingButton(selectedId) ?? heading).focus({ preventScroll: true });
        if (hadDetailFocus) {
          if (detailPane.hidden) (bookingButton(selectedId) ?? heading).focus({ preventScroll: true });
          else if (focused !== back) {
            const link = focusedLink && Array.from(detail.querySelectorAll<HTMLAnchorElement>('a')).find(anchor => anchor.getAttribute('href') === focusedLink);
            if (link) link.focus({ preventScroll: true });
            else focusHeading();
          }
        }
        if (hadCoverageFocus) (details?.querySelector('summary') ?? heading).focus({ preventScroll: true });
      };

      const owner = {
        current,
        close(restoreFocus: boolean) {
          if (active !== owner) return;
          active = undefined;
          media?.removeEventListener?.('change', resize);
          dialog.close();
          dialog.remove();
          if (restoreFocus && current()) focusTrigger();
        },
      };
      const stillOpen = () => active === owner && current();
      const resize = () => {
        const focused = doc.activeElement;
        if (!media?.matches && detail.contains(focused ?? null)) detailOpen = true;
        layout();
        if (focused === back && back.hidden) focusHeading();
        else if (listPane.hidden && listPane.contains(focused ?? null)) focusHeading();
      };
      const updates = () => {
        refresh.setAttribute('aria-disabled', String(reading));
        refresh.setAttribute('aria-busy', String(reading));
        progress.hidden = !report || !reading;
        feedback.hidden = progress.hidden && error.hidden;
        if (error.hidden) refresh.removeAttribute('aria-describedby');
        else refresh.setAttribute('aria-describedby', error.id);
      };
      const load = async () => {
        if (reading || !stillOpen()) return;
        reading = true;
        error.hidden = true;
        if (!report) status.textContent = 'Checking bookings and calendars…';
        progress.textContent = 'Checking again. Showing the last successful check.';
        updates();
        try {
          const result = await caller({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
          if (stillOpen()) applyReport(prepareReport(result));
        } catch (cause) {
          if (!stillOpen()) return;
          if (!report) status.textContent = 'Calendar check unavailable.';
          error.textContent = classifyRpcError(cause).copy + (report ? ' Showing the last successful check.' : '');
          error.hidden = false;
        } finally {
          if (stillOpen()) { reading = false; updates(); }
        }
      };

      list.addEventListener('click', event => {
        const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-conflict-select]');
        if (!button || !stillOpen()) return;
        selectedId = button.dataset.conflictSelect;
        detailOpen = true;
        renderSelection();
        focusHeading();
      });
      back.addEventListener('click', () => {
        detailOpen = false;
        layout();
        bookingButton(selectedId)?.focus({ preventScroll: true });
      });
      refresh.addEventListener('click', () => {
        if (!reading) { refresh.focus({ preventScroll: true }); void load(); }
      });
      closeButton.addEventListener('click', () => owner.close(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); owner.close(true); });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      detail.addEventListener('click', event => {
        const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a');
        if (!link || !doc.defaultView || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const hash = link.hash;
        owner.close(false);
        doc.defaultView.location.hash = hash;
      });
      active = owner;
      doc.body.append(dialog);
      dialog.showModal();
      heading.focus({ preventScroll: true });
      media?.addEventListener?.('change', resize);
      void load();
    },
  };
};
