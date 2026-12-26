/** 2026-12-24 — an event's alert, as the event forms hold and offer it. Held as text, as their other fields are: '' where nothing is
 *  set on the event, 'none', or the minutes before it starts. A connected calendar can have several, kept as one choice ("1440,10")
 *  that a form shows and never writes. */
import { CALENDAR_ALERT_CHOICES, CALENDAR_ALL_DAY_ALERT_CHOICES, calendarAlertWords, isCalendarEventAlertMinutes,
  type CalendarEventAlertSetting, type CalendarEventAlertSource } from '@recued/contracts';

const NONE = 'none';
export const calendarAlertChoice = (alerts: readonly number[] | undefined): string => alerts === undefined ? '' : alerts.join() || NONE;

/** What a choice saves: its minutes, or null for none. Undefined for nothing set, and for several. */
export const calendarAlertSaved = (choice: string): number | null | undefined => {
  if (choice === NONE) return null;
  const minutes = /^\d+$/u.test(choice) ? Number(choice) : undefined;
  return isCalendarEventAlertMinutes(minutes) ? minutes : undefined;
};

/** The same for an event there already is, where nothing set means the usual alert again. */
export const calendarAlertSetting = (choice: string): CalendarEventAlertSetting | undefined => choice ? calendarAlertSaved(choice) : 'usual';

export interface CalendarAlertEvent extends CalendarEventAlertSource {
  is_all_day: boolean;
  /** A calendar with no default alert of its own (CalDAV): an event with nothing set there has none. */
  no_default?: boolean;
}

/** What an event with nothing set on it comes to: the usual alert's minutes, 'none', or undefined for its calendar's own default, which
 *  only that calendar knows. All-day events have no usual alert. */
const unset = ({ usual, sent_by, is_all_day, no_default }: CalendarAlertEvent): string | undefined =>
  sent_by === 'calendar' ? no_default ? NONE : undefined : is_all_day || usual === null ? NONE : String(usual);

/** A choice in words: "15 minutes before (your usual)", "None", "1 day before, 10 minutes before". */
export const calendarAlertSays = (choice: string, event: CalendarAlertEvent): string => {
  const stands = choice || unset(event);
  if (stands === undefined) return 'Your calendar’s default';
  if (stands === NONE) return 'None';
  const words = stands.split(',').map(minutes => calendarAlertWords(Number(minutes), event.is_all_day)).join(', ');
  return choice ? words : `${words} (your usual)`;
};

/** Every alert that comes for an event, on its page: a connected calendar's own, and Recued's usual one beside it. */
export const calendarAlertComes = (choice: string, event: CalendarAlertEvent): string => {
  const own = calendarAlertSays(choice, event);
  if (event.sent_by === 'recued' || event.usual === null || event.is_all_day) return own;
  const usual = `${calendarAlertWords(event.usual)} from Recued`;
  return own === 'None' ? usual : `${own}${choice ? ' from your calendar' : ''}, ${usual}`;
};

export interface CalendarAlertOption { value: string; label: string; selected: boolean }
/** What a form offers, soonest first, the chosen one selected. The owner's usual alert is always among them where Recued sends it, in
 *  the place of its time. Leaving an alert unset is otherwise offered only while nothing is set (`isUnset`): a connected calendar's
 *  default is not Recued's to give back. */
export const calendarAlertOptions = (choice: string, event: CalendarAlertEvent, isUnset: boolean): CalendarAlertOption[] => {
  const stands = unset(event), minutes = new Set(event.is_all_day ? CALENDAR_ALL_DAY_ALERT_CHOICES : CALENDAR_ALERT_CHOICES);
  const keepUnset = isUnset || event.sent_by === 'recued' && stands !== NONE;
  for (const each of [choice, ...(keepUnset ? [stands ?? ''] : [])]) { const own = calendarAlertSaved(each); if (own != null) minutes.add(own); }
  const values = [NONE, ...[...minutes].sort((a, b) => a - b).map(String)];
  if (choice.includes(',')) values.push(choice);
  if (keepUnset) {
    const at = stands === undefined ? 0 : values.indexOf(stands);
    // "None" twice would be one choice said two ways: the chosen one stays.
    if (stands !== NONE || choice !== NONE) values.splice(at, stands === undefined || stands === choice ? 0 : 1, '');
  }
  return values.map(value => ({ value, label: calendarAlertSays(value, event), selected: value === choice }));
};

/** Said beside an alert that another calendar sends: whose it is, and that Recued's usual one comes as well. */
export const calendarAlertHint = ({ usual, sent_by, is_all_day }: CalendarAlertEvent): string => {
  if (sent_by === 'recued') return '';
  const words = usual === null || is_all_day ? '' : calendarAlertWords(usual);
  return `Your calendar sends this alert.${words && ` Recued also alerts you ${words[0]!.toLowerCase()}${words.slice(1)}.`}`;
};
