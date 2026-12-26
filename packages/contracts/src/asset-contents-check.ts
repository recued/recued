export interface AssetCheckIdentity {
  id: string;
  name: string;
  created_at: number;
  serial_number?: string;
}

export interface AssetContentsPart {
  id: string;
  name: string;
  serial_number?: string;
  /** Present when this part is already recorded as out on loan. */
  loan?: { due_on: string | null };
}

export interface AssetContentsReview {
  /** Absent on servers without identity checks and interrupted-save recovery. */
  kit?: AssetCheckIdentity;
  revision: string;
  parts: AssetContentsPart[];
}

export type AssetContentsFinding = 'found' | 'missing';

export interface AssetContentsCheck {
  id: string;
  checked_at: number;
  /** Older checks have no recorded kit or repair identity. */
  kit?: AssetCheckIdentity;
  returned?: { loan_id: string; repair?: AssetCheckIdentity; lending_paused: boolean };
  parts: Array<AssetContentsPart & { outcome: AssetContentsFinding | 'on_loan' }>;
}

export type AssetContentsResolution = { status: 'stopped' } | { status: 'saved'; check: AssetContentsCheck };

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
