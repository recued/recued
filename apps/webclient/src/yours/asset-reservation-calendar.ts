import { isAssetDate, shiftAssetDate, type YoursAssetReservation, type YoursAssetReservationDates, type YoursSnapshot } from '@recued/contracts';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

type Loans = YoursSnapshot['asset_loans'];
type Dates = YoursAssetReservationDates;
const includes = (range: Dates | undefined, day: string) =>
  !!range?.pickup_on && range.pickup_on <= day && day <= (range.due_on || range.pickup_on);
const first = (day: string) => day.slice(0, 7) + '-01';
const date = (day: string) => new Date(`${day}T12:00:00Z`);
export const bookingDays = ({ pickup_on, due_on }: Dates) =>
  pickup_on === due_on ? yoursCalendarDate(pickup_on) : `${yoursCalendarDate(pickup_on)} – ${yoursCalendarDate(due_on)}`;

/** The calendar shows recorded holds. The server checks availability again on save. */
export function mountReservationCalendar(host: HTMLElement) {
  const bar = node(host, 'div', 'booking-month-bar');
  const title = node(bar, 'h3', '');
  title.setAttribute('aria-live', 'polite');
  const move = (label: string, glyph: string, direction: -1 | 1) => {
    const button = node(bar, 'button', 'yours-quiet', glyph);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', () => {
      month = shiftAssetDate(month, { amount: 1, unit: 'months' }, direction);
      draw();
    });
    return button;
  };
  const previous = move('Previous month', '‹', -1);
  const next = move('Next month', '›', 1);
  const grid = node(host, 'div', 'booking-month');
  grid.setAttribute('aria-hidden', 'true');
  const legend = node(host, 'div', 'booking-key');
  const info = node(host, 'p', 'yours-muted');
  const holds = node(host, 'div', 'booking-holds');
  let month = '';
  let loans: Loans;
  let draft: Dates | undefined;
  let saved: YoursAssetReservation | undefined;
  let ignored: string | undefined;

  function draw() {
    previous.disabled = month === '0001-01-01';
    next.disabled = month === '9999-12-01';
    title.textContent = date(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const start = date(month);
    const offset = (start.getUTCDay() + 6) % 7;
    const end = date(month);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const last = end.toISOString().slice(0, 10);
    const ranges: Array<Dates & { label: string }> = [];
    const add = (label: string, pickup_on: string, due_on: string) => {
      if (pickup_on <= last && due_on >= month) ranges.push({ label, pickup_on, due_on });
    };
    const today = loans?.reservations?.today;
    const loan = (label: string, until: string | null) => {
      if (today && until && until >= today) add(label, today, until);
      else if (today) add(label, today, '9999-12-31');
    };
    if (loans?.current) loan('Out on loan', loans.current.due_on);
    for (const item of loans?.reservations?.entries ?? []) {
      if (item.id !== saved?.id && item.id !== ignored) add('Reserved', item.pickup_on, item.due_on);
    }
    for (const block of loans?.lending_blocks?.entries ?? []) add('Blocked', block.from_on, block.through_on);
    for (const part of loans?.kit_holds ?? []) {
      if (part.kind === 'reservation') add(`With ${part.kit_name}`, part.pickup_on, part.due_on);
      else loan(`On loan with ${part.kit_name}`, part.due_on);
    }

    grid.replaceChildren();
    for (const name of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) node(grid, 'span', 'weekday', name);
    for (let i = 0; i < offset; i++) node(grid, 'span', '');
    for (let i = 1; i <= end.getUTCDate(); i++) {
      const day = month.slice(0, 8) + String(i).padStart(2, '0');
      const cell = node(grid, 'span', 'day', String(i));
      if (ranges.some(range => includes(range, day))) cell.classList.add('held');
      if (includes(saved, day)) cell.classList.add('booked');
      if (includes(draft, day)) cell.classList.add('proposed');
      if (today === day) cell.classList.add('today');
    }
    legend.replaceChildren();
    if (saved) node(legend, 'span', 'booked', 'Booked now');
    if (draft?.pickup_on) node(legend, 'span', 'proposed', 'Your dates');
    if (ranges.length) node(legend, 'span', 'held', 'Unavailable');
    info.textContent = 'Pickup and return days both count. Availability is checked when you save.';
    holds.replaceChildren();
    for (const range of ranges) {
      const days = range.due_on === '9999-12-31' ? 'Return pending' : bookingDays(range);
      node(holds, 'p', '', `${range.label} · ${days}`);
    }
  }

  return (current: Loans, booking?: YoursAssetReservation, proposed?: Dates, focusDay?: string, exclude?: string) => {
    loans = current; saved = booking; draft = proposed; ignored = exclude;
    const day = focusDay || proposed?.pickup_on || booking?.pickup_on || loans?.reservations?.today;
    if (day && isAssetDate(day)) month = first(day);
    host.hidden = !month;
    if (month) draw();
  };
}
