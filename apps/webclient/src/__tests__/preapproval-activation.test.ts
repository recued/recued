/** 2027-01-01 — a schedule that was due within a day could not be looked at from its page: it gave the owner until the same time
 *  tomorrow to say yes, and the server takes a yes only until the run is due. */
import { expect, it } from 'vitest';
import { nextRunDeadlines } from '../approvals/preapproval-activation.js';

const HOUR = 3_600_000, DAY = 24 * HOUR, now = 1_800_000_000_000;

it.each([
  ['a schedule due in an hour', 'next_schedule', now + HOUR, now + HOUR],
  ['a schedule due in five days', 'next_schedule', now + 5 * DAY, now + DAY],
  ['a schedule whose time has just passed', 'next_schedule', now - 1, now + DAY],
  ['a timer', 'next_auto_run', now + HOUR, now + DAY],
  ['an event', 'next_trigger', null, now + DAY],
] as const)('asks for the yes to the next run of %s in time', (_, kind, scheduledFor, decision_deadline) => {
  const until = Math.max(now + DAY, scheduledFor ?? 0) + HOUR;
  expect(nextRunDeadlines(kind, scheduledFor, until, now)).toEqual({ decision_deadline, dispatch_deadline: until });
  // Nor after the time that the owner themself set for it.
  expect(nextRunDeadlines(kind, scheduledFor, now + 60_000, now)).toEqual({ decision_deadline: now + 59_999, dispatch_deadline: now + 60_000 });
});
