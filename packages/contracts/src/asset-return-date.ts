import { shiftAssetDate } from './asset-rule-clock.js';
import type { YoursAssetLoan, YoursKitReservationPart } from './yours.js';

export interface YoursReturnWindow {
  asset_id: string;
  kind: 'reservation' | 'block';
  from_on: string;
  through_on: string;
  reason?: string;
}

export interface YoursReturnDateReview {
  asset: YoursKitReservationPart;
  loan: YoursAssetLoan;
  borrower_email?: string;
  today: string;
  /** Includes future holds on every allocated part, in first affected day order. */
  windows: YoursReturnWindow[];
  unavailable_parts: string[];
  revision: string;
}

export interface YoursChangeReturnDate {
  action: 'asset.change_return_date';
  id: string;
  loan_id: string;
  expected_due_on: string | null;
  due_on: string | null;
  /** Required together for paired clients. Local callers may still supply the original command. */
  request_id?: string;
  asset_created_at?: number;
  review_revision?: string;
}

export interface YoursCheckReturnDate {
  action: 'asset.return_date.resolve';
  id: string;
  asset_created_at: number;
  request_id: string;
}

export type YoursReturnDateResolution = {
  request_id: string;
  asset_created_at: number;
} & ({ state: 'stopped' } | {
  loan_id: string;
  requested_due_on: string | null;
} & ({ state: 'closed' } | { state: 'saved' | 'later_changed'; current_due_on: string | null }));

/** Shared by the editor and the transaction. Returning on a pickup day overlaps.
 * Shortening an existing service overlap is allowed. A pickup still has to be kept. */
export function assessReturnDate(review: YoursReturnDateReview, due: string | null) {
  const { today, loan, windows } = review;
  const end = due && due < today ? today : due;
  const extending = loan.due_on !== null && (due === null || due > loan.due_on);
  const conflicts = windows.filter(w => end === null || w.from_on <= end);
  const blocker = conflicts.find(w => w.kind === 'reservation' || extending);
  const unverified = extending && review.unavailable_parts.length > 0;
  // The day before the first applicable hold is the last clear day of a continuous loan.
  const suggested = !unverified && blocker && blocker.from_on > today
    ? shiftAssetDate(blocker.from_on, { amount: 1, unit: 'days' }, -1) : undefined;
  return { conflicts, blocker, unverified, suggested: suggested === loan.due_on ? undefined : suggested };
}
