import { calendarDayMs, DAY_MS } from '@recued/contracts';

/** D-342 §109 — count calendar days in the owner's zone, even across a clock change. */
export const isShortPursuit = (today: string, target: string): boolean => {
  const start = calendarDayMs(today);
  const end = calendarDayMs(target);
  return start !== null && end !== null && end >= start && end - start < 28 * DAY_MS;
};

const HINT = "That's less than four weeks away. You can also plan the days in your calendar. Name each one after this pursuit, so Recued knows what it's for.";

export const mountShortPursuitHint = (target: HTMLInputElement, today: string) => {
  const hint = target.ownerDocument.createElement('span');
  hint.className = 'yours-muted';
  hint.setAttribute('role', 'status');
  target.after(hint);
  const refresh = () => {
    const text = isShortPursuit(today, target.value) ? HINT : '';
    // Keep the live region quiet when another date still calls for the same hint.
    if (hint.textContent !== text) hint.textContent = text;
  };
  target.addEventListener('input', refresh);
  refresh();
};
