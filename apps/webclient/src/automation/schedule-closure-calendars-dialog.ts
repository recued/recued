import {
  readWorkingDayClosedDates, type WorkingDayCalendar, type WorkingDayCalendarDraft, type WorkingDayCalendarReview,
  type WorkingDayCalendarRunChange,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export interface ClosureCalendarCallers {
  review(draft: WorkingDayCalendarDraft): Promise<WorkingDayCalendarReview>;
  save(draft: WorkingDayCalendarDraft & { review_id: string }): Promise<{ calendar: WorkingDayCalendar }>;
}

export const openClosureCalendarsDialog = (opts: {
  document: Document;
  calendars: readonly WorkingDayCalendar[];
  callers: ClosureCalendarCallers;
  scheduleName(change: WorkingDayCalendarRunChange): string;
  onClose(calendar: WorkingDayCalendar | null): void;
}) => {
  const { document: doc } = opts;
  const ui = createFilePickerDialog<WorkingDayCalendar>(doc, 'Closure calendars');
  ui.body.innerHTML = `
    <style>
      .closure-calendar-form { display:grid; gap:10px; }
      .closure-calendar-form label { display:grid; gap:4px; }
      .closure-calendar-form input, .closure-calendar-form textarea {
        box-sizing:border-box; width:100%; padding:8px; font:inherit;
        color:var(--fg,#222); background:var(--surface,#fff); border:1px solid var(--border,#888); border-radius:6px;
      }
      .closure-calendar-changes { margin:8px 0; padding-inline-start:20px; }
      .closure-calendar-changes li + li { margin-top:8px; }
    </style>
    <div class="closure-calendar-form">
      <label>Saved calendar <select data-closure-field="selected">
        <option value="">New calendar</option>
        ${opts.calendars.map(calendar => `<option value="${e(calendar.calendar_id)}">${e(calendar.name)}</option>`).join('')}
      </select></label>
      <label>Calendar name <input data-closure-field="name" type="text" maxlength="120"></label>
      <label>Closed dates <textarea data-closure-field="dates" rows="4" maxlength="4026" placeholder="YYYY-MM-DD"></textarea></label>
    </div>
    <p role="status" tabindex="-1" data-closure-status hidden></p>
    <ul class="closure-calendar-changes" aria-label="Upcoming run changes" hidden></ul>
    <div data-closure-booking-impact hidden></div>`;
  const picker = ui.body.querySelector<HTMLSelectElement>('[data-closure-field="selected"]')!;
  const name = ui.body.querySelector<HTMLInputElement>('[data-closure-field="name"]')!;
  const dates = ui.body.querySelector<HTMLTextAreaElement>('[data-closure-field="dates"]')!;
  const status = ui.body.querySelector<HTMLElement>('[data-closure-status]')!;
  const changes = ui.body.querySelector<HTMLUListElement>('ul')!;
  const bookingImpact = ui.body.querySelector<HTMLElement>('[data-closure-booking-impact]')!;
  const action = doc.createElement('button');
  action.type = 'button';
  let newId = doc.defaultView!.crypto.randomUUID();
  let busy = false, saving = false;
  let reviewed: { draft: WorkingDayCalendarDraft; review: WorkingDayCalendarReview } | undefined;

  const selectedCalendar = () => opts.calendars.find(calendar => calendar.calendar_id === picker.value);
  const describe = (at: number | null, timeZone: string) =>
    formatClientDateTime(at, { timeZone, includeSeconds: false, emptyText: 'No upcoming run' });
  const say = (text: string) => { status.textContent = text; status.hidden = !text; };
  const syncControls = () => {
    action.textContent = reviewed ? 'Save calendar' : 'Review changes';
    action.disabled = busy || !name.value.trim();
    picker.disabled = name.disabled = dates.disabled = busy;
    ui.cancel.disabled = saving;
  };
  const clearReview = () => {
    reviewed = undefined;
    changes.replaceChildren(); changes.hidden = true;
    bookingImpact.replaceChildren(); bookingImpact.hidden = true;
    say('');
    syncControls();
  };

  picker.addEventListener('change', () => {
    const calendar = selectedCalendar();
    name.value = calendar?.name ?? '';
    dates.value = calendar?.closed_dates.join('\n') ?? '';
    if (!calendar) newId = doc.defaultView!.crypto.randomUUID();
    clearReview();
  });
  name.addEventListener('input', clearReview);
  dates.addEventListener('input', clearReview);
  const submit = async () => {
    if (busy || !ui.alive()) return;
    busy = true; saving = reviewed !== undefined;
    syncControls();
    say(saving ? 'Saving calendar…' : 'Checking affected schedules and bookings…');
    try {
      if (reviewed) {
        const { draft, review } = reviewed;
        const { calendar } = await opts.callers.save({ ...draft, review_id: review.review_id });
        if (ui.alive()) ui.close(calendar);
        return;
      }
      const current = selectedCalendar();
      const draft = { calendar_id: current?.calendar_id ?? newId, expected_revision: current?.revision ?? 0,
        name: name.value.trim(), closed_dates: readWorkingDayClosedDates(dates.value.split(/[\s,]+/).filter(Boolean)) };
      const review = await opts.callers.review(draft);
      if (!ui.alive()) return;
      reviewed = { draft, review };
      say(review.changes.length ? 'Upcoming runs that will move'
        : review.booking_impact ? 'Review the affected bookings before saving.' : 'Calendar ready to save.');
      for (const change of review.changes) {
        const item = doc.createElement('li');
        const title = doc.createElement('strong'); title.textContent = opts.scheduleName(change);
        const times = doc.createElement('div');
        times.textContent = `${describe(change.before_run_at, change.time_zone)} → ${describe(change.after_run_at, change.time_zone)}`;
        item.append(title, times); changes.append(item);
      }
      changes.hidden = review.changes.length === 0;
      if (review.booking_impact) {
        const { links, appointments } = review.booking_impact;
        bookingImpact.innerHTML = `
          <h4>Booking links using this calendar</h4>
          <ul class="closure-calendar-changes" aria-label="Booking links using this calendar">
            ${links.map(link => `<li>${e(link.name)} · ${e(link.time_zone)}</li>`).join('')}
          </ul>
          ${appointments.length ? `<h4>Confirmed appointments on newly closed dates</h4>
            <ul class="closure-calendar-changes" aria-label="Confirmed appointments on newly closed dates">
              ${appointments.map(appointment => {
                const link = links.find(item => item.endpoint_id === appointment.endpoint_id);
                const time = formatClientDateTime(appointment.start_at, { timeZone: link?.time_zone, includeSeconds: false });
                const href = serializeShellRoute('data', 'booking', appointment.booking_id);
                return `<li><a href="${e(href)}" target="_blank" rel="noopener noreferrer">${e(appointment.title)}</a>
                  <div>${e([link?.name, time, link?.time_zone].filter(Boolean).join(' · '))}</div></li>`;
              }).join('')}
            </ul>` : ''}`;
        bookingImpact.hidden = false;
      }
      status.focus();
    } catch (error) {
      if (!ui.alive()) return;
      clearReview();
      say(humanizeRpcError(error));
      status.focus();
    } finally {
      busy = saving = false;
      if (ui.alive()) syncControls();
    }
  };
  action.addEventListener('click', () => { void submit(); });
  ui.show();
  ui.actions.append(action);
  syncControls();
  void ui.result.then(opts.onClose);
  return { close: ui.close, pending: () => saving };
};
