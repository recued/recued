import type { Asset } from './assets.js';
import { BODY_CLASS_ID } from './body-goals.js';
import { RECUED_BUILTIN_SOURCE_ID } from './source-primitive.js';
import { PURSUIT_CLASS_ID } from './yours.js';

interface AssetName {
  id: string;
  name: string;
}

export interface AssetReplacementReviewRequest {
  asset_id: string;
  replacement_id: string;
}

export interface AssetReplacementRequest extends AssetReplacementReviewRequest {
  move_ids: string[];
  expected_revision: string;
  request_id: string;
}

export interface AssetReplacementReview {
  asset: AssetName;
  replacement: AssetName;
  revision: string;
  links: Array<{
    item: AssetName;
    can_move: boolean;
    retire: AssetName[];
    cancel_or_transfer: AssetName[];
  }>;
}

export type AssetReplacementLink = AssetName & { available: boolean };

export interface AssetReplacementStatus {
  can_replace: boolean;
  replaced_by: AssetReplacementLink | null;
  replaces: AssetReplacementLink[];
}

export const isAssetReplacementCandidate = (asset: Pick<Asset,
  'source_id' | 'sync_state' | 'deleted_at' | 'status' | 'class_id'>): boolean =>
  asset.source_id === RECUED_BUILTIN_SOURCE_ID('asset') && asset.sync_state === 'live'
  && asset.deleted_at == null && asset.status === 'active' && asset.class_id !== BODY_CLASS_ID && asset.class_id !== PURSUIT_CLASS_ID;
