import { shiftAssetDate, type YoursReturnDateReview } from '@recued/contracts';
import { moveButton } from './asset-move-view.js';
import { yoursCalendarDate } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

const monthStart = (day: string) => day.slice(0, 7) + '-01';
const asDate = (day: string) => new Date(`${day}T12:00:00Z`);

/** Keep month navigation separate from changing the owner's draft. */
export function mountReturnCalendar(host: HTMLElement, choose: (day: string) => void) {
  const bar = node(host, 'div', 'booking-month-bar');
  const title = node(bar, 'h3', '');
  title.setAttribute('aria-live', 'polite');
  const move = (label: string, glyph: string, direction: -1 | 1) => {
    const button = moveButton(bar, glyph, () => {
      month = shiftAssetDate(month, { unit: 'months', amount: 1 }, direction);
      draw();
    });
    button.setAttribute('aria-label', label);
    return button;
  };
  const prev = move('Previous month', '‹', -1);
  const next = move('Next month', '›', 1);
  const grid = node(host, 'div', 'return-month');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Return date calendar');
  const key = node(host, 'div', 'return-key');
  node(key, 'span', 'current', 'Current');
  node(key, 'span', 'selected', 'Selected');
  node(key, 'span', 'held', 'Booking or service');
  let month = '';
  let review: YoursReturnDateReview;
  let selected: string | null;

  function draw(focusDay?: string) {
    const { windows, today, loan } = review;
    const at = asDate(month);
    const offset = (at.getUTCDay() + 6) % 7;
    title.textContent = at.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    prev.disabled = month <= '0001-01-01';
    next.disabled = month >= '9999-12-01';
    at.setUTCMonth(at.getUTCMonth() + 1, 0);
    const tab = focusDay ?? [selected, loan.due_on, today].find(day => day && monthStart(day) === month) ?? month;
    grid.replaceChildren();
    for (const weekday of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
      node(grid, 'span', '', weekday).setAttribute('aria-hidden', 'true');
    for (let i = 0; i < offset; i++) node(grid, 'span', '');
    for (let i = 1; i <= at.getUTCDate(); i++) {
      const day = month.slice(0, 8) + String(i).padStart(2, '0');
      const held = windows.some(w => w.from_on <= day && day <= w.through_on);
      const button = node(grid, 'button', '', String(i));
      button.type = 'button';
      button.tabIndex = day === tab ? 0 : -1;
      button.setAttribute('aria-label', [yoursCalendarDate(day), day === loan.due_on && 'current return date',
        held && 'booking or service'].filter(Boolean).join(', '));
      if (today === day) button.setAttribute('aria-current', 'date');
      button.setAttribute('aria-pressed', String(day === selected));
      button.classList.toggle('current', day === loan.due_on);
      button.classList.toggle('held', held);
      button.classList.toggle('in-loan', !!selected && day >= today && day <= selected);
      button.addEventListener('click', () => {
        choose(day);
        grid.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
      });
      button.addEventListener('keydown', event => {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -7, ArrowDown: 7 }[event.key];
        if (!step || event.altKey || event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        const target = asDate(day);
        target.setUTCDate(target.getUTCDate() + step);
        if (target.getUTCFullYear() < 1 || target.getUTCFullYear() > 9999) return;
        const dest = target.toISOString().slice(0, 10);
        month = monthStart(dest);
        draw(dest);
      });
    }
    if (focusDay) grid.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
  }

  return (data: YoursReturnDateReview, day: string | null) => {
    if (!month || day !== selected) month = monthStart(day || data.loan.due_on || data.today);
    review = data; selected = day;
    draw();
  };
}
