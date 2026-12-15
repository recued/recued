/** D-410 §12f, ruling 32. The tracker is an explicit opt-in on a mail automation.
 * The interview type is independent of bookings the same desk takes for customers. */
import { parseAiAutomationBookingSetting, type AiAutomationBookingSetting } from './ai-automation-booking.js';

export const HIRING_TRACKERS = { greenhouse: 'Greenhouse', personio: 'Personio' } as const;
export type HiringTracker = keyof typeof HIRING_TRACKERS;
export const isHiringTracker = (value: unknown): value is HiringTracker =>
  typeof value === 'string' && Object.hasOwn(HIRING_TRACKERS, value);

export interface AiAutomationHiringSetting {
  readonly tracker: HiringTracker;
  readonly interview?: AiAutomationBookingSetting;
}

export const parseAiAutomationHiringSetting = (value: unknown):
  { setting: AiAutomationHiringSetting } | { error: string } => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { error: 'hiring must be an object' };
  const raw = value as Record<string, unknown>;
  const extra = Object.keys(raw).filter((key) => key !== 'tracker' && key !== 'interview');
  if (extra.length) return { error: `hiring does not take ${extra.join(', ')}` };
  if (!isHiringTracker(raw.tracker)) return { error: 'hiring.tracker must be greenhouse or personio' };
  if (raw.interview === undefined) return { setting: { tracker: raw.tracker } };
  const parsed = parseAiAutomationBookingSetting(raw.interview);
  if ('error' in parsed) return { error: parsed.error.replace(/^booking/u, 'hiring.interview') };
  return { setting: { tracker: raw.tracker, interview: parsed.booking } };
};

export const HIRING_PROCEDURE_WORDS = 'For candidates, it answers process questions with a line from your selected notes'
  + ' and can book or move an interview at a free time. Everything else comes to you. It never rates, summarises or sorts candidates.';

/** A tracker lookup is for the host alone. A turn must never be able to ask for a candidate's record with case.lookup. */
export const HIRING_LOOKUPS = {
  greenhouse: { catalog: 'greenhouse', operation: 'candidate.search' },
  personio: { catalog: 'personio-recruiting', operation: 'get_v2_recruiting_candidates' },
} as const satisfies Record<HiringTracker, { catalog: string; operation: string }>;
