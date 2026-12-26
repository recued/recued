import { approvalDayWords } from '@recued/contracts';

/** D-343 §10.64 (2026-12-24) — what the app says of a commitment it opened again, and of each day it corrected: one whose record
 *  said that it was done. */
export const reopenedWords = (title: string, days: readonly string[] = []): string => {
  const several = days.length > 1;
  return `“${title}” is open again.${days.length === 0 ? '' : ` Your record${several ? 's' : ''} of ${days.map(approvalDayWords).join(' and ')} now say${several ? '' : 's'} it was skipped.`}`;
};
