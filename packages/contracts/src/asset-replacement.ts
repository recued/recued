import type { Asset } from './assets.js';
import { BODY_CLASS_ID } from './body-goals.js';
import { RECUED_BUILTIN_SOURCE_ID } from './source-primitive.js';
import { PURSUIT_CLASS_ID } from './yours.js';
import type { YoursAssetLoan, YoursAssetReservation, YoursKitPartHold } from './yours.js';

interface AssetName {
  id: string;
  name: string;
  serial_number?: string;
}

export interface AssetReplacementItem extends AssetName {
  created_at: number;
  place?: string;
  marked_lent?: true;
  loan?: Pick<YoursAssetLoan, 'id' | 'borrower' | 'due_on'>;
  reservations?: Array<Pick<YoursAssetReservation, 'id' | 'borrower' | 'pickup_on' | 'due_on' | 'revision'>>;
  kit_holds?: YoursKitPartHold[];
}

export interface AssetReplacementReviewRequest {
  asset_id: string;
  replacement_id: string;
}

export interface AssetReplacementRequest extends AssetReplacementReviewRequest {
  move_ids: string[];
  /** Explicit decisions for the other movable branches, including contracts. */
  remain_ids: string[];
  /** Items whose loan or lent status will end on retirement. */
  end_lending_ids: string[];
  expected_revision: string;
  request_id: string;
}

export interface AssetReplacementResolutionRequest {
  action: 'asset.replace.resolve';
  asset_id: string;
  asset_created_at: number;
  request_id: string;
}

export interface AssetReplacementReview {
  asset: AssetReplacementItem;
  replacement: AssetReplacementItem;
  revision: string;
  links: Array<{
    item: AssetReplacementItem;
    can_move: boolean;
    revision: string;
    retire: AssetReplacementItem[];
    cancel_or_transfer: AssetReplacementItem[];
  }>;
}

export type AssetReplacementLink = AssetName & { available: boolean };

export interface AssetReplacementReceipt {
  asset: AssetName;
  replacement: AssetName;
  moved: AssetName[];
  retired: AssetName[];
  tasks: AssetName[];
  lending_ended: AssetName[];
  lending_kept: AssetName[];
  reservations_kept: AssetName[];
}

export interface AssetReplacementStatus {
  can_replace: boolean;
  replaced_by: AssetReplacementLink | null;
  replaces: AssetReplacementLink[];
  receipt?: AssetReplacementReceipt;
}

/** The editor and the writer must agree about descendants of a moved part. */
export const assetReplacementEffects = (review: AssetReplacementReview, moves: ReadonlySet<string>) => {
  const moved: AssetReplacementItem[] = [];
  const carried: AssetReplacementItem[] = [];
  const retired = [review.asset];
  const tasks: AssetReplacementItem[] = [];
  for (const branch of review.links) {
    if (moves.has(branch.item.id)) {
      moved.push(branch.item);
      carried.push(...[...branch.retire, ...branch.cancel_or_transfer].filter(row => row.id !== branch.item.id));
    } else {
      retired.push(...branch.retire);
      tasks.push(...branch.cancel_or_transfer);
    }
  }
  const ending = retired.filter(item => item.loan || item.marked_lent);
  const blocked = retired.filter(item => item.reservations?.length || item.kit_holds?.length);
  const active = [...moved, ...carried, ...tasks];
  const lendingKept = active.filter(item => item.loan || item.marked_lent || item.kit_holds?.some(hold => hold.kind === 'loan'));
  const reservationsKept = active.filter(item => item.reservations?.length || item.kit_holds?.some(hold => hold.kind === 'reservation'));
  return { moved, carried, retired, tasks, ending, blocked, lendingKept, reservationsKept };
};

export const isAssetReplacementCandidate = (asset: Pick<Asset,
  'source_id' | 'sync_state' | 'deleted_at' | 'status' | 'class_id'>): boolean =>
  asset.source_id === RECUED_BUILTIN_SOURCE_ID('asset') && asset.sync_state === 'live'
  && asset.deleted_at == null && asset.status === 'active' && asset.class_id !== BODY_CLASS_ID && asset.class_id !== PURSUIT_CLASS_ID;
