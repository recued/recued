import type { Asset } from './assets.js';

/** Only the fields shown when an owner compares two records. */
export type AssetLinkIdentity = Pick<Asset, 'id' | 'created_at' | 'name' | 'serial_number' | 'status'> & { place?: string };
export interface AssetRecordLink {
  record: AssetLinkIdentity;
  kind: 'linked' | 'merged';
}
export interface AssetLinkReview {
  asset: AssetLinkIdentity;
  other: AssetLinkIdentity;
  kind: AssetRecordLink['kind'] | 'unlinked';
  relationship?: 'parent' | 'part' | 'contract';
  revision: string;
}
export interface AssetLinkChange {
  action: 'asset.record_link';
  operation: 'link' | 'remove';
  asset_id: string;
  other_id: string;
  expected_revision: string;
  request_id: string;
  confirmed_difference?: true;
}
export interface AssetLinkCheck {
  action: 'asset.record_link.resolve';
  asset_id: string;
  asset_created_at: number;
  request_id: string;
}
export type AssetLinkResolution = 'linked' | 'removed' | 'stopped';

export function assetLinkIdentity(asset: Asset): AssetLinkIdentity {
  const { id, created_at, name, serial_number, status } = asset;
  const place = asset.anchors.find(anchor => anchor.kind === 'place' && anchor.name);
  return { id, created_at, name, status, ...(serial_number ? { serial_number } : {}),
    ...(place?.kind === 'place' && place.name ? { place: place.name } : {}) };
}
export function assetLinkDifference({ asset, other }: AssetLinkReview): boolean {
  return !!(asset.serial_number && other.serial_number && asset.serial_number !== other.serial_number);
}
