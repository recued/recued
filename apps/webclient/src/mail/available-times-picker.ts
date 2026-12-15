import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { addCalendarDays, calendarDateIn } from '../data/calendar-agenda.js';
import {
  calendarTimeSearchDays, createCalendarTimeReader, readCalendarTimeOptions,
  type CalendarTimeReadCallers, type CalendarTimeSettings, type CalendarTimeSlot,
} from '../data/calendar-time-finder.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface MailCalendarTimeCallers extends CalendarTimeReadCallers {
  now?: () => number;
}

const MAX_SELECTED = 3;

export const openAvailableTimesPicker = (
  doc: Document, callers: MailCalendarTimeCallers, signal: AbortSignal,
): Promise<string | null> => {
  const ui = createFilePickerDialog<string>(doc, 'Insert available times', signal);
  const now = callers.now ?? Date.now;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const today = calendarDateIn(now(), zone);
  const dateText = new Intl.DateTimeFormat(undefined, {
    timeZone: zone, weekday: 'short', year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset',
  });
  const offset = (at: number) => dateText.formatToParts(at).find(part => part.type === 'timeZoneName')?.value;
  const slotText = (slot: CalendarTimeSlot) => offset(slot.start_at) === offset(slot.end_at)
    ? dateText.formatRange(slot.start_at, slot.end_at)
    : dateText.format(slot.start_at) + ' – ' + dateText.format(slot.end_at);
  const reader = createCalendarTimeReader(callers);
  const style = doc.createElement('style');
  style.textContent = `
    .mail-available-times-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr)); gap: 8px; }
    .mail-available-times-fields label { display: grid; align-content: start; gap: 4px; min-width: 0; }
    .mail-available-times-fields input { box-sizing: border-box; width: 100%; padding: 6px; font: inherit; color: var(--fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .mail-available-times-form > details, .mail-available-times-form > label { margin-block-start: 10px; }
    .mail-available-times-form summary { padding-block: 4px; cursor: pointer; }
    .mail-available-times-choices { display: grid; gap: 8px; margin-block: 8px; }
    .mail-available-times-choices label { align-items: start; padding-block: 4px; }
  `;
  const form = doc.createElement('form');
  form.className = 'mail-available-times-form';
  form.innerHTML = `
    <p>Times shown in ${e(zone)}, based on saved calendars.</p>
    <div class="mail-available-times-fields">
      <label>Duration (minutes)<input name="duration" type="number" min="15" max="480" value="30" required></label>
      <label>From date<input name="from" type="date" value="${e(today)}" required></label>
      <label>Through date<input name="through" type="date" value="${e(addCalendarDays(today, 6))}" required></label>
    </div>
    <details>
      <summary>Working hours</summary>
      <div class="mail-available-times-fields">
        <label>Working day starts<input name="workStart" type="time" value="09:00" required></label>
        <label>Working day ends<input name="workEnd" type="time" value="17:00" required></label>
      </div>
      <label><input name="weekdays" type="checkbox" checked>Weekdays only</label>
    </details>
    <label><input name="bookings" type="checkbox" checked>Include confirmed bookings</label>
    <button type="submit">Find times</button>`;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const find = form.querySelector<HTMLButtonElement>('button')!;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const results = doc.createElement('div');
  const insert = doc.createElement('button');
  insert.type = 'button';
  insert.textContent = 'Insert times';
  insert.hidden = true;
  ui.body.append(style, form, status, results);
  ui.actions.append(insert);

  let generation = 0;
  let searching = false;
  const choices = new Map<HTMLInputElement, CalendarTimeSlot>();
  const selected = () => [...choices].filter(([box]) => box.checked).map(([, slot]) => slot);
  const refreshInsert = () => {
    const count = selected().length;
    for (const box of choices.keys()) box.disabled = count === MAX_SELECTED && !box.checked;
    insert.disabled = count === 0;
    insert.textContent = count ? 'Insert ' + count + (count === 1 ? ' time' : ' times') : 'Insert times';
  };
  const clear = () => {
    generation++;
    choices.clear();
    results.replaceChildren();
    insert.hidden = true;
    status.textContent = '';
    searching = false;
    find.removeAttribute('aria-disabled');
  };
  form.addEventListener('input', clear);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (searching) return;
    clear();
    const mine = generation;
    const current = () => ui.alive() && mine === generation;
    const wanted: CalendarTimeSettings = {
      duration: input('duration').value,
      from: input('from').value,
      through: input('through').value,
      workStart: input('workStart').value,
      workEnd: input('workEnd').value,
      weekdays: input('weekdays').checked,
    };
    const started = now();
    let days: string[];
    try { days = calendarTimeSearchDays(wanted, zone, started); }
    catch (cause) { status.textContent = (cause as Error).message; return; }
    const includeBookings = input('bookings').checked;
    searching = true;
    find.setAttribute('aria-disabled', 'true');
    status.textContent = 'Checking saved calendars…';
    try {
      const found = await readCalendarTimeOptions(reader, { days, wanted, zone, started, includeBookings, current });
      if (!found || !current()) return;
      status.textContent = found.slots.length ? 'Choose up to three times to insert.' : 'No openings found in the data checked.';
      if (found.notices.length) {
        const warnings = doc.createElement('ul');
        warnings.setAttribute('aria-label', 'Calendar source warnings');
        for (const notice of found.notices) {
          const row = doc.createElement('li');
          row.textContent = notice;
          warnings.append(row);
        }
        results.append(warnings);
      }
      const slots = found.slots.filter(slot => slot.start_at >= now());
      if (!slots.length) {
        if (found.slots.length) status.textContent = 'These times have passed. Find times again.';
        return;
      }
      const list = doc.createElement('div');
      list.className = 'mail-available-times-choices';
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Suggested times');
      for (const slot of slots) {
        const label = doc.createElement('label');
        const box = doc.createElement('input');
        box.type = 'checkbox';
        choices.set(box, slot);
        box.addEventListener('change', refreshInsert);
        label.append(box, doc.createTextNode(slotText(slot)));
        list.append(label);
      }
      results.append(list);
      insert.hidden = false;
      refreshInsert();
    } catch (cause) {
      if (current()) status.textContent = classifyRpcError(cause).code === 'unknown_method'
        ? 'Update your Recued server to find available times.' : 'Saved calendars could not be checked. Try again.';
    } finally {
      if (current()) { searching = false; find.removeAttribute('aria-disabled'); }
    }
  });
  insert.addEventListener('click', () => {
    const slots = selected();
    if (!slots.length || slots.length > MAX_SELECTED) return;
    if (slots.some(slot => slot.start_at < now())) {
      clear();
      status.textContent = 'A selected time has passed. Find times again.';
      find.focus();
      return;
    }
    ui.close(['Times in ' + zone, ...slots.map(slot => '- ' + slotText(slot))].join('\n'));
  });
  ui.show();
  if (ui.alive()) input('duration').focus();
  return ui.result;
};
