import type { Asset } from './assets.js';
import { ASSET_DOCUMENT_DETAILS_ATTRIBUTE } from './asset-documents.js';
import { ASSET_SEARCH_TERMS } from './asset-search-terms.js';

export const ASSET_IDENTIFIERS = ['serial_number', 'document_number', 'exact_address'] as const;
export type AssetIdentifier = typeof ASSET_IDENTIFIERS[number];
export type AssetFactEditGroup = 'attributes' | 'settings' | 'identity';
export interface AssetFactField {
  group: AssetFactEditGroup;
  name: string;
  created_at: number;
  create: boolean;
}

export function isAssetIdentifier(key: string): key is AssetIdentifier {
  return ASSET_IDENTIFIERS.some(field => field === key);
}
export function isFactKey(key: string): boolean {
  return /^[a-z][a-z0-9_]{0,63}$/u.test(key) && !['constructor', 'prototype', ASSET_DOCUMENT_DETAILS_ATTRIBUTE, ASSET_SEARCH_TERMS].includes(key);
}
export const isScalarFact = (value: unknown): value is string | number | boolean | null =>
  value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number';

/** Keep each existing destination, including legacy rows with identical labels. */
export function assetFactDestinations(asset: Asset, name: string): Array<AssetFactEditGroup | 'dates'> {
  const options: Array<AssetFactEditGroup | 'dates'> = [];
  if (isAssetIdentifier(name)) options.push('identity');
  for (const group of ['dates', 'settings', 'attributes'] as const)
    if (Object.hasOwn(asset[group], name)) options.push(group);
  return options;
}

export const assetFactPath = (group: AssetFactEditGroup, name: string) => group === 'identity' ? name : `${group}.${name}`;
export function assetFactValue(asset: Asset, group: AssetFactEditGroup, name: string): unknown {
  return group === 'identity' ? isAssetIdentifier(name) ? asset[name] : undefined
    : Object.hasOwn(asset[group], name) ? asset[group][name] : undefined;
}

/** Only the reviewed identity and field. A different fact may change independently.
 * Distinguish an empty slot from a field that has never existed. */
export function assetFactBasis(asset: Asset, group: AssetFactEditGroup, name: string) {
  const path = assetFactPath(group, name);
  const value = assetFactValue(asset, group, name);
  const source = asset.field_sources[path];
  return {
    id: asset.id, created_at: asset.created_at, source_id: asset.source_id, class_id: asset.class_id ?? null,
    name: asset.name, serial_number: asset.serial_number ?? null, status: asset.status, path,
    exists: value !== undefined, value: value ?? null, inherited: asset.inherited_fields?.[path] ?? null,
    source: source ? [source.kind, source.ref, source.at, source.revision ?? null] : null,
  };
}
