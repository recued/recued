import type { CanonicalEvent } from './calendar.js';

export interface CalendarFeedPreview {
  events: Array<Pick<CanonicalEvent, 'summary' | 'start_at' | 'end_at' | 'timezone' | 'is_all_day'>>;
}
