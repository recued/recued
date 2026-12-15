import type { OutlookBookingCalendarRef } from './scheduling-link-config.js';

export const RECEPTION_CALENDAR_BUSY_PATH = '/reception/calendar-busy';
export const CALENDAR_BUSY_SHARE_MAX_SOURCES = 12;
export const CALENDAR_BUSY_SHARE_DAYS = 28;
export const CALENDAR_BUSY_SHARE_LIFETIMES = { day: 1, week: 7, month: 30 } as const;
export type CalendarBusyShareLifetime = keyof typeof CALENDAR_BUSY_SHARE_LIFETIMES;

export type CalendarBusySource = { kind: 'local' } | ({ kind: 'outlook' } & OutlookBookingCalendarRef);

export interface CalendarBusySourceOption {
  source: CalendarBusySource;
  label: string;
  available: boolean;
}

export const calendarBusySourceKey = (source: CalendarBusySource): string => source.kind === 'local'
  ? 'local' : JSON.stringify([source.kind, source.slug, source.incarnation, source.calendar_id]);

export interface CalendarBusyShareSelection {
  sources: CalendarBusySource[];
  timezone: string;
}

export interface CalendarBusyShareInterval {
  start_at: number;
  end_at: number;
}

export interface CalendarBusySharePreview {
  window: CalendarBusyShareInterval;
  intervals: CalendarBusyShareInterval[];
  revision: string;
}

export interface CalendarBusyShareCreate extends CalendarBusyShareSelection {
  revision: string;
  request_id: string;
  lifetime: CalendarBusyShareLifetime;
}

export interface CalendarBusyShareLink {
  link_id: string;
  source_labels: string[];
  created_at: number;
  expires_at: number;
}

export interface CalendarBusyShareIssued {
  link: CalendarBusyShareLink;
  share_url: string;
}

export interface CalendarBusyShareState {
  sources: CalendarBusySourceOption[];
  links: CalendarBusyShareLink[];
}
