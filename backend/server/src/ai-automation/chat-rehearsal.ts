import type { AutomationRehearsalResult } from '@recued/contracts';

/** Source readers can describe a sample, never save it as a notice or append it
 * to the review. Only the paired requester gets the transient rows. */
export type Sample = Pick<AutomationRehearsalResult, 'heading' | 'items' | 'detail'>;
export type ShowSample = (sample: Sample) => void;

export function rehearsal(sample: Sample, checked_at: number, time_zone: string): AutomationRehearsalResult {
  const limit = 50;
  const { heading, items, detail } = sample;
  const more = items.length > limit ? ' Showing the first '+limit+' of '+items.length+' items.' : '';
  return { checked_at, time_zone, heading, items:items.slice(0, limit), detail:detail + more };
}
