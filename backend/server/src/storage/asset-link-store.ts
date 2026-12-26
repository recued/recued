import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  assetLinkDifference, assetLinkIdentity, RpcError, type Asset, type AssetLinkChange, type AssetLinkCheck,
  type AssetLinkResolution, type AssetLinkReview, type AssetRecordLink,
} from '@recued/contracts';
import type { WorkEntityStore } from './work-entity-store.js';

type Edge = { left_id: string; right_id: string; merged: number; at: number };
type Receipt = { asset_id: string; asset_created_at: number; request_hash: string | null; resolution: AssetLinkResolution };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 2000;
const validRequest = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9:_-]{16,160}$/u.test(id);
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const version = (asset: Asset) => [assetLinkIdentity(asset), asset.belongs_to, asset.retirement, asset.source_id, asset.class_id];
const pair = '(left_id=? AND right_id=?) OR (left_id=? AND right_id=?)';

export function createAssetLinkStore(db: Database.Database, work: WorkEntityStore, now: () => number) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_identity_links (
      left_id TEXT NOT NULL, right_id TEXT NOT NULL, merged INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL,
      PRIMARY KEY(left_id,right_id)
    );
    CREATE INDEX IF NOT EXISTS idx_asset_identity_right ON asset_identity_links(right_id);
    CREATE TABLE IF NOT EXISTS asset_record_link_request (
      seq INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL, pair_key TEXT, request_hash TEXT,
      resolution TEXT NOT NULL CHECK(resolution IN ('linked','removed','stopped'))
    );
    CREATE INDEX IF NOT EXISTS idx_asset_record_link_pair ON asset_record_link_request(pair_key,seq);
  `);
  const previous = db.prepare<[string], Receipt>('SELECT * FROM asset_record_link_request WHERE request_id=?');
  const record = db.prepare(`INSERT INTO asset_record_link_request
    (request_id, asset_id, asset_created_at, pair_key, request_hash, resolution) VALUES(?,?,?,?,?,?)`);
  const incident = db.prepare<[string, string], Edge>(`SELECT * FROM asset_identity_links
    WHERE left_id=? OR right_id=? ORDER BY merged DESC, at DESC, left_id, right_id`);
  const edges = db.prepare<[string, string, string, string], Edge>(`SELECT * FROM asset_identity_links WHERE ${pair} ORDER BY left_id`);
  const latest = db.prepare<[string], { seq: number | null }>('SELECT max(seq) AS seq FROM asset_record_link_request WHERE pair_key=?');

  function list(id: string): AssetRecordLink[] {
    // Old merges were directional and may coexist with a sorted link for the same pair.
    const links = new Map<string, AssetRecordLink>();
    for (const row of incident.all(id, id)) {
      const other = row.left_id === id ? row.right_id : row.left_id;
      if (other === id || links.has(other)) continue;
      const asset = work.readAssetEffective(other);
      if (asset && asset.deleted_at == null)
        links.set(other, { record: assetLinkIdentity(asset), kind: row.merged ? 'merged' : 'linked' });
    }
    return [...links.values()];
  }

  function plan(id: string, otherId: string): AssetLinkReview {
    if (!validId(id) || !validId(otherId) || id === otherId)
      throw new RpcError('bad_request', 'Choose two different records.', 400);
    const asset = work.readAssetEffective(id);
    const other = work.readAssetEffective(otherId);
    if (!asset || !other || asset.deleted_at != null || other.deleted_at != null)
      return changed('One of these records is no longer available. Choose again.');
    const rows = edges.all(id, otherId, otherId, id);
    const relationship = asset.belongs_to === otherId ? 'parent' : other.belongs_to !== id ? undefined
      : other.retirement === 'part' ? 'part' : 'contract';
    // Include a generation even when a remove and re-link have identical timestamps.
    const seq = latest.get(digest([id, otherId].sort()))?.seq;
    return {
      asset: assetLinkIdentity(asset), other: assetLinkIdentity(other),
      kind: rows.some(row => row.merged) ? 'merged' : rows.length ? 'linked' : 'unlinked',
      ...(relationship ? { relationship } : {}),
      revision: digest([version(asset), version(other), rows, seq]),
    };
  }

  const save = db.transaction((input: AssetLinkChange): AssetLinkResolution => {
    const { asset_id: id, other_id: other, request_id, expected_revision, operation } = input;
    if (!validRequest(request_id) || !validId(id) || !validId(other) || typeof expected_revision !== 'string'
      || !/^[0-9a-f]{64}$/u.test(expected_revision) || (operation !== 'link' && operation !== 'remove'))
      throw new RpcError('bad_request', 'Review both records before making this change.', 400);
    const hash = digest([operation, id, other, expected_revision, input.confirmed_difference === true]);
    const receipt = previous.get(request_id);
    if (receipt) {
      if (receipt.resolution === 'stopped') return changed('This request was stopped. Review the records again.');
      if (receipt.request_hash !== hash) return changed('This request was used for a different change.');
      return receipt.resolution;
    }
    const review = plan(id, other);
    if (review.kind === 'merged') return changed('Merge history cannot be removed.');
    if (review.revision !== expected_revision || (operation === 'link') !== (review.kind === 'unlinked'))
      return changed('A record or its link changed. Review both records again.');
    const ids = [id, other].sort();
    if (operation === 'link') {
      if (assetLinkDifference(review) && input.confirmed_difference !== true)
        throw new RpcError('bad_request', 'Confirm the different serial numbers before linking.', 400);
      db.prepare('INSERT INTO asset_identity_links(left_id,right_id,merged,at) VALUES(?,?,0,?)').run(...ids, now());
    } else {
      db.prepare(`DELETE FROM asset_identity_links WHERE merged=0 AND (${pair})`).run(id, other, other, id);
    }
    const resolution = operation === 'link' ? 'linked' : 'removed';
    record.run(request_id, id, review.asset.created_at, digest(ids), hash, resolution);
    return resolution;
  });

  // Serialize the check with the write. An unseen request cannot arrive after the owner moves on.
  const resolve = db.transaction((input: AssetLinkCheck): AssetLinkResolution => {
    const asset = validId(input.asset_id) && work.readAsset(input.asset_id);
    if (!asset || asset.deleted_at != null || asset.created_at !== input.asset_created_at || !validRequest(input.request_id))
      return changed('Reopen the original asset to check this link.');
    const receipt = previous.get(input.request_id);
    if (receipt && (receipt.asset_id !== asset.id || receipt.asset_created_at !== asset.created_at))
      throw new RpcError('bad_request', 'This request belongs to another asset.', 400);
    if (receipt) return receipt.resolution;
    record.run(input.request_id, asset.id, asset.created_at, null, null, 'stopped');
    return 'stopped';
  });
  const review: typeof plan = db.transaction(plan);
  return { list, review, save: save.immediate, resolve: resolve.immediate };
}
