import {
  parseSchedulingLinkSpecialHours,
  SCHEDULING_LINK_SPECIAL_HOURS_MAX,
  type ReceptionEndpointSetCalendarCheckInput,
  type ReceptionEndpointsListResult,
  type SchedulingLinkSpecialHours,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

const clockValue = (minutes: number): string =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const clockMinutes = (value: string): number => {
  const [hour, minute] = value.split(':');
  return value ? Number(hour) * 60 + Number(minute) : Number.NaN;
};

export const openBookingSpecialHoursDialog = (
  doc: Document,
  opts: {
    timeZone: string;
    dates: ReadonlyArray<SchedulingLinkSpecialHours>;
    calendarId: string | null;
    closureCalendars?: ReceptionEndpointsListResult['booking_closure_calendars'];
    save(input: Pick<ReceptionEndpointSetCalendarCheckInput, 'special_hours' | 'closure_calendar'>): Promise<void>;
    signal: AbortSignal;
  },
): Promise<void> => {
  const ui = createFilePickerDialog<void>(doc, 'Special hours', opts.signal);
  const description = doc.createElement('p');
  description.textContent = `Dates and times use ${opts.timeZone}. An end time of midnight finishes the selected date.`;
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const list = doc.createElement('div');
  list.className = 'booking-special-hours';
  const calendar = opts.closureCalendars !== undefined && (opts.closureCalendars.length || opts.calendarId !== null)
    ? doc.createElement('select') : undefined;
  const style = doc.createElement('style');
  style.textContent = `
    .booking-special-hours fieldset { margin: 0 0 10px; padding: 8px 10px; min-width: 0; border: 1px solid var(--border); border-radius: 6px; }
    .booking-special-hours fieldset label { display: block; min-width: 0; margin-bottom: 6px; }
    .booking-special-hours fieldset input, .booking-special-hours fieldset select, .booking-closure-calendar select {
      display: block; box-sizing: border-box; width: 100%; min-width: 0; min-height: 36px; padding: 4px 6px;
      font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 6px;
    }
    .booking-closure-calendar { display: block; margin-bottom: 10px; }
    .booking-special-hours-times { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; }
    @media (max-width: 400px) { .booking-special-hours-times { grid-template-columns: minmax(0,1fr); } }
  `;

  const controls = new Map<HTMLFieldSetElement, () => SchedulingLinkSpecialHours>();
  const button = (label: string, activate: () => void) => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', activate);
    return control;
  };
  const add = button('Add date', () => addRow()?.focus());
  const save = button('Save special hours', () => { void saveDates(); });
  let saving = false;
  const updateControls = () => {
    add.disabled = saving || controls.size >= SCHEDULING_LINK_SPECIAL_HOURS_MAX;
    ui.cancel.disabled = saving;
    save.disabled = saving;
    if (calendar) calendar.disabled = saving;
    save.textContent = saving ? 'Saving…' : 'Save special hours';
    for (const fieldset of controls.keys()) fieldset.disabled = saving;
  };
  const label = (text: string, control: HTMLElement) => {
    const wrapper = doc.createElement('label');
    wrapper.append(text, control);
    return wrapper;
  };
  const input = (type: string, value: string) => {
    const control = doc.createElement('input');
    control.type = type;
    control.value = value;
    return control;
  };

  function addRow(initial?: SchedulingLinkSpecialHours): HTMLInputElement | undefined {
    if (controls.size >= SCHEDULING_LINK_SPECIAL_HOURS_MAX) return undefined;
    const row = doc.createElement('fieldset');
    row.setAttribute('aria-label', 'Special hours date');
    const date = input('date', initial?.date ?? '');
    const mode = doc.createElement('select');
    for (const [value, text] of [['closed', 'Closed'], ['hours', 'Custom hours']]) {
      const option = doc.createElement('option');
      option.value = value!;
      option.textContent = text!;
      mode.append(option);
    }
    mode.value = initial?.hours ? 'hours' : 'closed';
    const start = input('time', clockValue(initial?.hours?.start_minute ?? 9 * 60));
    const end = input('time', clockValue(initial?.hours?.end_minute ?? 17 * 60));
    const times = doc.createElement('div');
    times.className = 'booking-special-hours-times';
    times.append(label('Start', start), label('End', end));
    const showTimes = () => { times.hidden = mode.value === 'closed'; };
    mode.addEventListener('change', showTimes);
    showTimes();
    const remove = button('Remove date', () => {
      controls.delete(row);
      row.remove();
      updateControls();
      add.focus();
    });
    row.append(label('Date', date), label('Availability', mode), times, remove);
    list.append(row);
    controls.set(row, () => {
      const endMinute = clockMinutes(end.value);
      return {
        date: date.value,
        hours: mode.value === 'closed' ? null : {
          start_minute: clockMinutes(start.value),
          end_minute: endMinute === 0 ? 1440 : endMinute,
        },
      };
    });
    updateControls();
    return date;
  }

  async function saveDates(): Promise<void> {
    if (saving || !ui.alive()) return;
    const dates = parseSchedulingLinkSpecialHours([...controls.values()].map(read => read()));
    if (!dates) {
      error.textContent = 'Choose one entry per date and set the end time after the start time.';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    saving = true;
    updateControls();
    try {
      const selection = opts.closureCalendars?.find(item => item.calendar_id === calendar?.value);
      const changed = calendar !== undefined && (calendar.value || null) !== opts.calendarId;
      await opts.save({
        ...(!changed || JSON.stringify(dates) !== JSON.stringify(opts.dates) ? { special_hours: { dates, expected_dates: opts.dates } } : {}),
        ...(changed ? { closure_calendar: { calendar: selection ? { calendar_id: selection.calendar_id, revision: selection.revision } : null,
          expected_calendar_id: opts.calendarId } } : {}),
      });
      if (ui.alive()) ui.close();
    } catch (cause) {
      if (!ui.alive()) return;
      error.textContent = humanizeRpcError(cause);
      error.hidden = false;
      saving = false;
      updateControls();
      save.focus({ preventScroll: true });
    }
  }

  ui.body.append(style, description);
  if (calendar) {
    const option = (value: string, text: string) => {
      const item = doc.createElement('option');
      item.value = value;
      item.textContent = text;
      calendar.append(item);
      return item;
    };
    option('', 'None');
    for (const saved of opts.closureCalendars ?? []) option(saved.calendar_id, saved.name);
    if (opts.calendarId && !opts.closureCalendars?.some(saved => saved.calendar_id === opts.calendarId)) {
      option(opts.calendarId, 'Saved calendar unavailable').disabled = true;
    }
    calendar.value = opts.calendarId ?? '';
    const field = label('Closure calendar', calendar);
    field.className = 'booking-closure-calendar';
    const hint = doc.createElement('p');
    hint.textContent = 'Shared closed dates take priority over special hours.';
    ui.body.append(field, hint);
  } else if (opts.closureCalendars) {
    const hint = doc.createElement('p');
    hint.textContent = 'Create a closure calendar in Automation → Schedules to share closed dates across booking links.';
    ui.body.append(hint);
  }
  ui.body.append(list, add);
  ui.actions.append(error, save);
  for (const date of opts.dates) addRow(date);
  updateControls();
  ui.show();
  (calendar ?? add).focus({ preventScroll: true });
  return ui.result.then(() => undefined);
};
