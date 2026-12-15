import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  isAssetReplacementCandidate, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Asset, type AssetReplacementLink, type AssetReplacementRequest, type AssetReplacementReview,
  type AssetReplacementReviewRequest, type AssetReplacementStatus, type AssetWriteSource,
} from '@recued/contracts';
import type { WorkEntityStore } from './work-entity-store.js';

type ReplacementRow = {
  request_hash: string;
  asset_id: string;
  asset_created_at: number;
  asset_name: string;
  replacement_id: string;
  replacement_created_at: number;
  replacement_name: string;
};
type AssetChange = { before: Asset; after: Asset };
type Plan = { review: AssetReplacementReview; asset: Asset; replacement: Asset; direct: Map<string, Asset> };

const localSource = RECUED_BUILTIN_SOURCE_ID('asset');
const ref = (asset: Asset) => ({ id: asset.id, name: asset.name });
const live = (asset: Asset) => asset.deleted_at == null && (asset.status === 'active' || asset.status === 'lent');
const validId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 2000;
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const version = (asset: Asset) => [
  asset.id, asset.created_at, asset.updated_at, asset.source_id, asset.sync_state, asset.deleted_at, asset.name,
  asset.belongs_to, asset.status, asset.retirement, asset.class_id, asset.audience, asset.sphere_override,
];

export const createAssetReplacementStore = (db: Database.Database, work: WorkEntityStore) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_replacement_receipt (
      request_id TEXT NOT NULL PRIMARY KEY,
      request_hash TEXT NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL,
      asset_name TEXT NOT NULL,
      replacement_id TEXT NOT NULL,
      replacement_created_at INTEGER NOT NULL,
      replacement_name TEXT NOT NULL,
      replaced_at INTEGER NOT NULL,
      UNIQUE(asset_id, asset_created_at),
      CHECK(asset_id <> replacement_id)
    );
    CREATE INDEX IF NOT EXISTS idx_asset_replacement_predecessors
      ON asset_replacement_receipt(replacement_id,replacement_created_at,replaced_at DESC);
  `);
  const outgoing = db.prepare('SELECT * FROM asset_replacement_receipt WHERE asset_id=? AND asset_created_at=?');
  const incoming = db.prepare(`SELECT * FROM asset_replacement_receipt WHERE replacement_id=? AND replacement_created_at=?
    ORDER BY replaced_at DESC, asset_id`);
  const previous = db.prepare('SELECT * FROM asset_replacement_receipt WHERE request_id=?');
  const writable = () => {
    const source = work.getSource(localSource);
    return source?.source_kind === 'builtin' && source.top_tier_kind === 'asset' && source.write_capable === true;
  };
  const canReplace = (asset: Asset): boolean => isAssetReplacementCandidate(asset)
    && writable() && !outgoing.get(asset.id, asset.created_at);
  const canMove = (asset: Asset) => asset.source_id === localSource && asset.sync_state === 'live' && live(asset);

  const plan = (input: AssetReplacementReviewRequest): Plan => {
    if (!input || !validId(input.asset_id) || !validId(input.replacement_id) || input.asset_id === input.replacement_id) {
      throw new RpcError('bad_request', 'Choose two different saved assets.', 400);
    }
    const before = work.readAsset(input.asset_id), target = work.readAsset(input.replacement_id);
    if (!before || !target || !canReplace(before) || !canReplace(target)) {
      return changed('Choose two active local assets that can be used in this replacement.');
    }
    const revisions = [version(before), version(target)];
    // A replacement must sit outside the subtree being retired. Review the
    // target’s parent chain also, so changing it invalidates the preview.
    const visited = new Set([before.id, target.id]);
    for (let id = target.belongs_to; id !== undefined;) {
      if (visited.has(id)) return changed('Choose a replacement outside this asset’s parts and contracts.');
      visited.add(id);
      const parent = work.readAsset(id);
      if (!parent || parent.deleted_at != null || !['live', 'stale_unreachable'].includes(parent.sync_state)) {
        return changed('The replacement’s parent is unavailable. Choose an asset with a current parent.');
      }
      revisions.push(version(parent));
      id = parent.belongs_to;
    }
    const direct = new Map<string, Asset>();
    const walked = new Set([before.id]);
    const links = work.listAssetChildren(before.id).flatMap(item => {
      direct.set(item.id, item);
      const retire: AssetReplacementReview['links'][number]['retire'] = [], cancel_or_transfer: typeof retire = [];
      const queue = [{ asset: item, reaches: true }];
      for (let index = 0; index < queue.length; index++) {
        const node = queue[index]!;
        if (walked.has(node.asset.id)) continue;
        walked.add(node.asset.id);
        revisions.push(version(node.asset));
        const affected = node.reaches && live(node.asset);
        const isPart = node.asset.retirement === 'part';
        if (affected) (isPart ? retire : cancel_or_transfer).push(ref(node.asset));
        for (const child of work.listAssetChildren(node.asset.id)) {
          queue.push({ asset: child, reaches: affected && isPart });
        }
      }
      return live(item) ? [{ item: ref(item), can_move: canMove(item), retire, cancel_or_transfer }] : [];
    });
    return { asset: before, replacement: target, direct,
      review: { asset: ref(before), replacement: ref(target), links, revision: digest(revisions) } };
  };

  const apply = db.transaction((input: AssetReplacementRequest, source: AssetWriteSource, now: number): AssetChange[] => {
    if (!input || !validId(input.asset_id) || !validId(input.replacement_id)
      || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9:_-]{16,160}$/u.test(input.request_id)
      || typeof input.expected_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expected_revision)
      || !Array.isArray(input.move_ids) || !input.move_ids.every(validId)
      || new Set(input.move_ids).size !== input.move_ids.length) {
      throw new RpcError('bad_request', 'Review the assets and choose the links to move before replacing an asset.', 400);
    }
    const selected = [...input.move_ids].sort();
    const requestHash = digest([input.asset_id, input.replacement_id, input.expected_revision, selected]);
    const receipt = previous.get(input.request_id) as ReplacementRow | undefined;
    if (receipt) {
      if (requestHash !== receipt.request_hash) return changed('This request already replaced an asset with different choices.');
      return [];
    }
    const { asset, replacement, review, direct } = plan(input);
    if (review.revision !== input.expected_revision) return changed('The assets or their links changed. Review the replacement again.');
    const movable = new Set(review.links.filter(link => link.can_move).map(link => link.item.id));
    if (selected.some(id => !movable.has(id))) throw new RpcError('bad_request', 'Choose linked items available in this review.', 400);

    const changes = selected.map(id => {
      const before = direct.get(id)!;
      return { before, after: work.writeAsset({ id, source_id: before.source_id, source, belongs_to: replacement.id }, now, { strict: true }) };
    });
    const retired = work.writeAsset({ id: asset.id, source_id: asset.source_id, source, status: 'retired' }, now, { strict: true });
    db.prepare(`INSERT INTO asset_replacement_receipt(request_id,request_hash,asset_id,asset_created_at,asset_name,
      replacement_id,replacement_created_at,replacement_name,replaced_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(input.request_id, requestHash, asset.id, asset.created_at, asset.name, replacement.id, replacement.created_at, replacement.name, now);
    return [...changes, { before: asset, after: retired }];
  }).immediate;

  const counterpart = (id: string, createdAt: number, savedName: string): AssetReplacementLink => {
    const asset = work.readAsset(id);
    return asset && asset.created_at === createdAt && asset.deleted_at == null
      ? { ...ref(asset), available: true } : { id, name: savedName, available: false };
  };
  const review: (input: AssetReplacementReviewRequest) => AssetReplacementReview = db.transaction(input => plan(input).review);
  return {
    review, apply,
    status(asset: Asset): AssetReplacementStatus | undefined {
      const after = outgoing.get(asset.id, asset.created_at) as ReplacementRow | undefined;
      const before = incoming.all(asset.id, asset.created_at) as ReplacementRow[];
      const can_replace = !after && isAssetReplacementCandidate(asset) && writable();
      if (!can_replace && !after && !before.length) return undefined;
      return {
        can_replace,
        replaced_by: after ? counterpart(after.replacement_id, after.replacement_created_at, after.replacement_name) : null,
        replaces: before.map(row => counterpart(row.asset_id, row.asset_created_at, row.asset_name)),
      };
    },
  };
};
