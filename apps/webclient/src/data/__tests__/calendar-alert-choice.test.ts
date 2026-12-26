/** 2026-12-24 — an event's alert, as the event forms offer it and say it. */
import { describe, expect, it } from 'vitest';
import { calendarAlertChoice, calendarAlertComes, calendarAlertHint, calendarAlertOptions, calendarAlertSaved, calendarAlertSays, calendarAlertSetting,
  type CalendarAlertEvent } from '../calendar-alert-choice.js';

const own = (more: Partial<CalendarAlertEvent> = {}): CalendarAlertEvent => ({ usual: 15, sent_by: 'recued', is_all_day: false, ...more });
const google = (more: Partial<CalendarAlertEvent> = {}) => own({ sent_by: 'calendar', ...more });
/** Each option as "value: label", the chosen one marked. */
const offered = (choice: string, event: CalendarAlertEvent, keepUnset = true) =>
  calendarAlertOptions(choice, event, keepUnset).map(({ value, label, selected }) => `${selected ? '> ' : ''}${value}: ${label}`);

describe('what the form offers', () => {
  it('stands the usual alert in its place, to go back to as well, and a connected calendar’s only while nothing is set', () => {
    expect(offered('', own())).toEqual(['none: None', '0: At the start', '5: 5 minutes before', '10: 10 minutes before',
      '> : 15 minutes before (your usual)', '30: 30 minutes before', '60: 1 hour before', '120: 2 hours before', '1440: 1 day before',
      '2880: 2 days before', '10080: 1 week before']);
    expect(offered('30', own(), false)).toEqual(['none: None', '0: At the start', '5: 5 minutes before', '10: 10 minutes before',
      ': 15 minutes before (your usual)', '> 30: 30 minutes before', '60: 1 hour before', '120: 2 hours before', '1440: 1 day before',
      '2880: 2 days before', '10080: 1 week before']);
    // Turned off, the usual one is None, which is offered once.
    expect(offered('30', own({ usual: null }), false).slice(0, 2)).toEqual(['none: None', '0: At the start']);
    expect(offered('30', google(), false)).toEqual(['none: None', '0: At the start', '5: 5 minutes before', '10: 10 minutes before',
      '15: 15 minutes before', '> 30: 30 minutes before', '60: 1 hour before', '120: 2 hours before', '1440: 1 day before',
      '2880: 2 days before', '10080: 1 week before']);
  });

  it('keeps an alert of the owner’s own beside a usual one of the same time, and a time that is not offered in its order', () => {
    expect(offered('15', own()).slice(3, 6)).toEqual(['10: 10 minutes before', ': 15 minutes before (your usual)', '> 15: 15 minutes before']);
    expect(offered('45', own({ usual: 360 })).slice(5, 11)).toEqual(['30: 30 minutes before', '> 45: 45 minutes before', '60: 1 hour before',
      '120: 2 hours before', ': 6 hours before (your usual)', '1440: 1 day before']);
  });

  it('says None once: with the usual alert off, for an all-day event, and where the calendar has no default', () => {
    for (const event of [own({ usual: null }), google({ no_default: true })]) {
      expect(offered('', event).slice(0, 2)).toEqual(['> : None', '0: At the start']);
      expect(offered('none', event).slice(0, 2)).toEqual(['> none: None', '0: At the start']);
      expect(offered('5', event).slice(0, 3)).toEqual([': None', '0: At the start', '> 5: 5 minutes before']);
    }
    expect(offered('', own({ is_all_day: true }))).toEqual(['> : None', '360: The day before at 18:00', '900: The day before at 09:00',
      '2340: 2 days before at 09:00', '9540: 1 week before at 09:00']);
  });

  it('leads with a connected calendar’s own default, and keeps several of its alerts as one choice', () => {
    expect(offered('', google()).slice(0, 3)).toEqual(['> : Your calendar’s default', 'none: None', '0: At the start']);
    expect(offered('1440,10', google(), false).at(-1)).toBe('> 1440,10: 1 day before, 10 minutes before');
    expect(offered('1440,10', google(), false)).toHaveLength(12);
  });
});

it('reads an event’s alerts and saves a choice, several never', () => {
  expect([undefined, [], [30], [1440, 10]].map(calendarAlertChoice)).toEqual(['', 'none', '30', '1440,10']);
  expect(['none', '0', '30', '40320'].map(calendarAlertSaved)).toEqual([null, 0, 30, 40320]);
  expect(['', '1440,10', '40321', '-5', '1.5', 'soon'].map(calendarAlertSaved)).toEqual(Array(6).fill(undefined));
  expect(['', 'none', '30', '1440,10'].map(calendarAlertSetting)).toEqual(['usual', null, 30, undefined]);
});

it('says an event’s alert, and who else alerts the owner', () => {
  expect(calendarAlertSays('', own())).toBe('15 minutes before (your usual)');
  expect(calendarAlertSays('', own({ usual: 0 }))).toBe('At the start (your usual)');
  expect(calendarAlertSays('', own({ is_all_day: true }))).toBe('None');
  expect(calendarAlertSays('360', own({ is_all_day: true }))).toBe('The day before at 18:00');
  expect(calendarAlertSays('', google())).toBe('Your calendar’s default');
  expect(calendarAlertHint(own())).toBe('');
  expect(calendarAlertHint(google())).toBe('Your calendar sends this alert. Recued also alerts you 15 minutes before.');
  expect(calendarAlertHint(google({ usual: 0 }))).toBe('Your calendar sends this alert. Recued also alerts you at the start.');
  // Its page names them all.
  expect(['', 'none', '10', '1440,10'].map(choice => calendarAlertComes(choice, google()))).toEqual(['Your calendar’s default, 15 minutes before from Recued',
    '15 minutes before from Recued', '10 minutes before from your calendar, 15 minutes before from Recued',
    '1 day before, 10 minutes before from your calendar, 15 minutes before from Recued']);
  expect([own(), google({ usual: null }), google({ is_all_day: true })].map(event => calendarAlertComes('none', event))).toEqual(['None', 'None', 'None']);
  expect(calendarAlertComes('', own())).toBe('15 minutes before (your usual)');
  for (const quiet of [google({ usual: null }), google({ is_all_day: true })]) expect(calendarAlertHint(quiet)).toBe('Your calendar sends this alert.');
});
