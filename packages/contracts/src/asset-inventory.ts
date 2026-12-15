import type { Asset, AssetStatus } from './assets.js';
import { BODY_CLASS_ID } from './body-goals.js';
import { RECUED_BUILTIN_SOURCE_ID } from './source-primitive.js';
import { PURSUIT_CLASS_ID } from './yours.js';

export const ASSET_INVENTORY_LIMIT = 200;
export const ASSET_INVENTORY_TITLE_MAX = 120;
export const assetInventoryHref = (id?: string): string =>
  '#yours/assets/inventory' + (id === undefined ? '' : '/' + encodeURIComponent(id));

export const isAssetInventoryId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);

export const canCountAsset = (asset: Asset): boolean =>
  asset.source_id === RECUED_BUILTIN_SOURCE_ID('asset') && asset.deleted_at == null
  && asset.sync_state === 'live' && !asset.pending_write && asset.class_id !== BODY_CLASS_ID
  && asset.class_id !== PURSUIT_CLASS_ID && asset.status !== 'sold' && asset.status !== 'retired';

export interface AssetInventoryRef {
  readonly asset_id: string;
  readonly asset_created_at: number;
}

export interface AssetInventoryCustody {
  readonly loan?: { readonly id: string; readonly borrower: string | null; readonly due_on: string | null; readonly kit?: string };
  readonly repair?: { readonly id: string; readonly description: string };
}

export interface AssetInventoryState extends AssetInventoryCustody {
  readonly status: AssetStatus | 'unavailable';
}

export type AssetInventoryFinding = 'seen' | 'not_found';

export interface AssetInventoryItem extends AssetInventoryRef {
  readonly name: string;
  readonly serial_number?: string;
  readonly finding: AssetInventoryFinding | null;
  readonly checked_at: number | null;
  readonly at_start: AssetInventoryState;
  readonly current: AssetInventoryState;
  readonly changed: boolean;
  readonly task_id?: string;
}

export const hasAssetInventoryDiscrepancy = (item: AssetInventoryItem): boolean =>
  item.finding === 'not_found' || item.current.status === 'unavailable';

export interface AssetInventorySummary {
  readonly id: string;
  readonly title: string;
  readonly started_at: number;
  readonly finished_at: number | null;
  readonly asset_count: number;
}

export interface AssetInventoryCount extends AssetInventorySummary {
  readonly version: number;
  readonly review_revision: string;
  readonly items: readonly AssetInventoryItem[];
}

export interface AssetInventoryPage {
  readonly counts: readonly AssetInventorySummary[];
  readonly next_offset?: number;
}

export interface AssetInventoryStart {
  readonly id: string;
  readonly title: string;
  readonly assets: readonly AssetInventoryRef[];
}

export interface AssetInventoryMark {
  readonly id: string;
  readonly expected_version: number;
  readonly asset_id: string;
  readonly finding: AssetInventoryFinding | null;
}

export interface AssetInventoryFinish {
  readonly id: string;
  readonly review_revision: string;
  readonly follow_up_asset_ids: readonly string[];
  readonly reviewed_changes: boolean;
}
