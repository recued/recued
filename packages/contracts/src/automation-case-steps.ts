/** Case milestones are facts from the playbook. A recipe finishing is never one of them. */
export const CASE_STEP_LABELS = {
  booking_confirmed: 'Booking confirmed',
  booking_moved: 'Booking moved',
  booking_cancelled: 'Booking cancelled',
  before_booking: 'Before the appointment',
  no_reply: 'No reply after we write',
  lead: 'Lead qualified',
  resolved: 'Support case resolved',
  repair_reported: 'Repair reported',
  handed_over: 'Recued hands the case to me',
} as const;
export type CaseMilestone = keyof typeof CASE_STEP_LABELS;
export const isCaseMilestone = (value: unknown): value is CaseMilestone =>
  typeof value === 'string' && Object.hasOwn(CASE_STEP_LABELS, value);

export interface CaseAlert {
  readonly on: CaseMilestone;
  /** Minutes after the last outgoing reply, or before the appointment. */
  readonly minutes?: number;
}
export const timedMilestone = (on: CaseMilestone) => on === 'before_booking' || on === 'no_reply';
export const isCaseAlerts = (value: unknown): value is readonly CaseAlert[] => {
  const seen = new Set<string>();
  return Array.isArray(value) && value.length <= Object.keys(CASE_STEP_LABELS).length && value.every(item => {
    if (!item || !isCaseMilestone(item.on) || seen.has(item.on)
      || Object.keys(item).some(k => k !== 'on' && k !== 'minutes')) return false;
    seen.add(item.on);
    return timedMilestone(item.on) ? Number.isInteger(item.minutes) && item.minutes >= 1 && item.minutes <= 43200
      : item.minutes === undefined;
  });
};
export const caseAlertLabel = (rule: CaseAlert) => {
  if (!rule.minutes) return CASE_STEP_LABELS[rule.on];
  const n = rule.minutes;
  const unit = n % 1440 === 0 ? 'day' : n % 60 === 0 ? 'hour' : 'minute';
  const count = n / (unit === 'day' ? 1440 : unit === 'hour' ? 60 : 1);
  const time = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return rule.on === 'no_reply' ? `No reply for ${time}` : `${time} before the appointment`;
};
