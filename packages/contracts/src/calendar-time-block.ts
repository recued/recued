import type { CalendarEventRef, CalendarOverlapResult } from './calendar-event-rpc.js';

export const CALENDAR_TIME_BLOCK_MAX_MINUTES = 1440;
export type CalendarTimeBlockSide = 'before' | 'after';

export interface CalendarTimeBlockAddress extends CalendarEventRef {
  calendar_id: string;
  record_id: string;
  incarnation: string;
  received_at: number;
}

export interface CalendarTimeBlockWindow {
  start_at: number;
  end_at: number;
  timezone: string;
}

export interface CalendarTimeBlock extends CalendarTimeBlockWindow {
  side: CalendarTimeBlockSide;
  minutes: number;
  address: CalendarTimeBlockAddress;
  needs_review: boolean;
}

export interface CalendarTimeBlockReviewRequest {
  appointment: CalendarTimeBlockAddress;
  side: CalendarTimeBlockSide;
  minutes: number;
}

export interface CalendarTimeBlockReview {
  review_id: string;
  saved?: CalendarTimeBlockWindow;
  proposed: CalendarTimeBlockWindow;
  conflicts: CalendarOverlapResult;
  unchanged: boolean;
}

export interface CalendarTimeBlockSaveRequest extends CalendarTimeBlockReviewRequest {
  review_id: string;
}

export interface CalendarTimeBlockSaveResult {
  review_id: string;
  block: CalendarTimeBlockAddress;
}

export interface CalendarLinkedTimeChange {
  side: CalendarTimeBlockSide;
  minutes: number;
  saved: CalendarTimeBlockWindow;
  proposed: CalendarTimeBlockWindow;
}

export interface CalendarLinkedTimeEntry {
  appointment: CalendarTimeBlockAddress;
  summary: string;
  window: CalendarTimeBlockWindow;
  blocks: CalendarLinkedTimeChange[];
}

export interface CalendarLinkedTimeCursor {
  start_at: number;
  appointment: CalendarTimeBlockAddress;
}

export interface CalendarLinkedTimeListRequest {
  after?: CalendarLinkedTimeCursor;
}

export interface CalendarLinkedTimePage {
  appointments: CalendarLinkedTimeEntry[];
  next?: CalendarLinkedTimeCursor;
}

export interface CalendarLinkedTimeReviewRequest {
  appointment: CalendarTimeBlockAddress;
  sides: CalendarTimeBlockSide[];
}

export interface CalendarLinkedTimeReview {
  review_id: string;
  blocks: Array<CalendarLinkedTimeChange & { conflicts: CalendarOverlapResult }>;
}

export interface CalendarLinkedTimeMoveRequest extends CalendarLinkedTimeReviewRequest {
  review_id: string;
}

export interface CalendarLinkedTimeMoveResult {
  review_id: string;
  blocks: CalendarTimeBlockAddress[];
}
