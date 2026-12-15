import type { AssetFactSource, AssetReading } from './assets.js';

export interface AssetReadingField {
  asset_id: string;
  field: string;
}

export interface AssetReadingHistoryCursor {
  as_of: number;
  correction_id: string;
}

export interface AssetReadingHistoryRequest extends AssetReadingField {
  before?: AssetReadingHistoryCursor;
}

export interface AssetReadingHistoryEntry {
  reading: AssetReading;
  source?: AssetFactSource;
  revision: string;
  current: boolean;
  correction?: { id: string; at: number };
}

export interface AssetReadingHistoryPage {
  current: AssetReading | null;
  can_correct: boolean;
  entries: AssetReadingHistoryEntry[];
  next_cursor?: AssetReadingHistoryCursor;
}

export type AssetReadingTarget = { as_of: number; revision: string } | { correction_id: string };

export interface AssetReadingCorrectionReviewRequest extends AssetReadingField {
  target: AssetReadingTarget;
}

export interface AssetReadingCorrectionReview {
  entry: AssetReadingHistoryEntry;
  current_before: AssetReading | null;
  current_after: AssetReading | null;
  revision: string;
}

export interface AssetReadingCorrectionCommand extends AssetReadingCorrectionReviewRequest {
  action: 'asset.reading.correct';
  review_revision: string;
  request_id: string;
}
