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
  asset?: AssetReadingEquipment;
  current: AssetReading | null;
  can_correct: boolean;
  entries: AssetReadingHistoryEntry[];
  next_cursor?: AssetReadingHistoryCursor;
}

export type AssetReadingTarget = { as_of: number; revision: string } | { correction_id: string };

export interface AssetReadingCorrectionReviewRequest extends AssetReadingField {
  target: AssetReadingTarget;
}

export interface AssetReadingCorrectionPlan {
  entry: AssetReadingHistoryEntry;
  current_before: AssetReading | null;
  current_after: AssetReading | null;
  revision: string;
}

export type AssetReadingSample = Pick<AssetReading, 'as_of' | 'value' | 'unit'>;
export type AssetReadingEquipment = { id: string; created_at: number; name: string; serial_number?: string };

export interface AssetReadingRuleImpact {
  title: string;
  effect: 'opens' | 'stays' | 'fulfills' | 'cancels' | 'none';
  due_on?: string;
  estimated?: boolean;
  target?: { value: number; unit: string; direction: 'rising' | 'falling' };
  prior?: AssetReadingSample;
}

export interface AssetReadingCorrectionReview extends AssetReadingCorrectionPlan {
  asset: AssetReadingEquipment;
  today: string;
  impacts: AssetReadingRuleImpact[];
  /** The proposed series around the decision, newest first. The selected entry is supplied separately. */
  samples: AssetReadingSample[];
}

export interface AssetReadingCorrectionCheck extends AssetReadingField {
  action: 'asset.reading.resolve';
  asset_created_at: number;
  request_id: string;
}

export interface AssetReadingCorrectionResult extends AssetReadingField {
  request_id: string;
  asset_created_at: number;
  state: 'incorrect' | 'restored' | 'later_restored' | 'later_incorrect' | 'stopped' | 'unavailable';
  sample?: AssetReadingSample;
  open_tasks: string[];
  tasks_unconfirmed?: true;
}

export interface AssetReadingCorrectionCommand extends AssetReadingCorrectionReviewRequest {
  action: 'asset.reading.correct';
  review_revision: string;
  request_id: string;
}
