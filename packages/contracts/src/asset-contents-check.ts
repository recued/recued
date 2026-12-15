export interface AssetContentsPart {
  id: string;
  name: string;
  /** Present when this part is already recorded as out on loan. */
  loan?: { due_on: string | null };
}

export interface AssetContentsReview {
  revision: string;
  parts: AssetContentsPart[];
}

export type AssetContentsFinding = 'found' | 'missing';

export interface AssetContentsCheck {
  id: string;
  checked_at: number;
  parts: Array<AssetContentsPart & { outcome: AssetContentsFinding | 'on_loan' }>;
}

export interface AssetContentsCheckView {
  asset_id: string;
  review?: AssetContentsReview;
  checks: AssetContentsCheck[];
  next_offset?: number;
}

export interface AssetContentsCheckRequest {
  asset_id: string;
  request_id: string;
  expected_revision: string;
  findings: Array<{ part_id: string; outcome: AssetContentsFinding }>;
}
