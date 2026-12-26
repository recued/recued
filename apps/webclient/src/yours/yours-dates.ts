import { formatClientDateTime } from '@recued/ui-shared';
import { isAssetDate, type EpisodeInput, type YoursServiceAppointmentEvent } from '@recued/contracts';

export const yoursCalendarDate = (on: string): string => isAssetDate(on)
  ? new Date(`${on}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : on;

/** D-325 — when a lent thing is due back, in the words of the On loan list: "Overdue" once its day has passed. */
export const returnWords = (due_on: string, state: 'overdue' | 'today' | 'upcoming' | 'undated'): string =>
  `${state === 'overdue' ? 'Overdue' : state === 'today' ? 'Due today' : 'Due back'} ${yoursCalendarDate(due_on)}`;
/** The same words where only the date is sent: the server's day says if it has passed. */
export const returnDateWords = (due_on: string, today: string | undefined): string =>
  returnWords(due_on, today === undefined || due_on > today ? 'upcoming' : due_on < today ? 'overdue' : 'today');

export const yoursDateTime = (at: number): string => formatClientDateTime(at);

export const serviceAppointmentDate = (event: Pick<YoursServiceAppointmentEvent, 'start_at' | 'is_all_day'>): string => {
  const start = new Date(event.start_at);
  return event.is_all_day ? `${yoursCalendarDate(start.toISOString().slice(0, 10))} · All day`
    : start.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
};

const midnight = (value: Date): boolean => value.getHours() === 0 && value.getMinutes() === 0 && value.getSeconds() === 0 && value.getMilliseconds() === 0;
export const episodeDateWords = (when: EpisodeInput['when']): string => {
  const from = new Date(when.from); const to = new Date(when.to);
  const date = (value: Date) => value.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  if (when.from === when.to) return date(from);
  // D-343 slice 5 — whole days (a day closed in the chat spans midnight to midnight) are those days,
  // not the midnight after them.
  if (midnight(from) && midnight(to) && to > from) {
    const last = new Date(to); last.setDate(last.getDate() - 1);
    return last.toDateString() === from.toDateString() ? date(from) : `${date(from)} – ${date(last)}`;
  }
  if (from.toDateString() !== to.toDateString()) return `${date(from)} – ${date(to)}`;
  const time = (value: Date) => value.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${date(from)} · ${time(from)}–${time(to)}`;
};

/** D-343 slice 5 — the local day an episode began, as Episodes groups them (YYYY-MM-DD), and the
 * day's heading ("Friday, Nov 6, 2026"). */
export const episodeDay = (at: number): string => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
};
export const episodeDayWords = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
