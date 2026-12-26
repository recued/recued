import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  assetReplacementEffects, isAssetReplacementCandidate, RECUED_BUILTIN_SOURCE_ID, RpcError,
  type Asset, type AssetReplacementLink, type AssetReplacementRequest, type AssetReplacementReview,
  type AssetReplacementItem, type AssetReplacementReceipt, type AssetReplacementResolutionRequest,
  type AssetReplacementReviewRequest, type AssetReplacementStatus, type AssetWriteSource,
} from '@recued/contracts';
import type { WorkEntityStore } from './work-entity-store.js';

type ReplacementRow = {
  request_id: string;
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
const ref = ({ id, name, serial_number }: Pick<Asset, 'id' | 'name' | 'serial_number'>) =>
  ({ id, name, ...(serial_number ? { serial_number } : {}) });
const validRequest = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9:_-]{16,160}$/u.test(id);
const live = (asset: Asset) => asset.deleted_at == null && (asset.status === 'active' || asset.status === 'lent');
const validId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 2000;
const distinct = (ids: string[]) => Array.isArray(ids) && ids.every(validId) && new Set(ids).size === ids.length;
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const version = (asset: Asset) => [
  asset.id, asset.created_at, asset.updated_at, asset.source_id, asset.sync_state, asset.deleted_at, asset.name,
  asset.belongs_to, asset.status, asset.retirement, asset.class_id, asset.audience, asset.sphere_override,
];

type Lending = Pick<AssetReplacementItem, 'loan' | 'reservations' | 'kit_holds'>;

export const createAssetReplacementStore = (db: Database.Database, work: WorkEntityStore, lending: (asset: Asset) => Lending) => {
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
    CREATE TABLE IF NOT EXISTS asset_replacement_stopped_request (
      request_id TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_replacement_effects (
      request_id TEXT PRIMARY KEY NOT NULL REFERENCES asset_replacement_receipt(request_id) ON DELETE CASCADE,
      details TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_replacement_predecessors
      ON asset_replacement_receipt(replacement_id,replacement_created_at,replaced_at DESC);
  `);
  const outgoing = db.prepare('SELECT * FROM asset_replacement_receipt WHERE asset_id=? AND asset_created_at=?');
  const incoming = db.prepare(`SELECT * FROM asset_replacement_receipt WHERE replacement_id=? AND replacement_created_at=?
    ORDER BY replaced_at DESC, asset_id`);
  const previous = db.prepare('SELECT * FROM asset_replacement_receipt WHERE request_id=?');
  const stopped = db.prepare<[string], { asset_id: string; asset_created_at: number }>(
    'SELECT asset_id,asset_created_at FROM asset_replacement_stopped_request WHERE request_id=?');
  const effects = db.prepare<[string], { details: string }>('SELECT details FROM asset_replacement_effects WHERE request_id=?');
  // A check that finds no receipt must also prevent a delayed apply from committing.
  const resolve = db.transaction((input: AssetReplacementResolutionRequest) => {
    const asset = validId(input.asset_id) && work.readAsset(input.asset_id);
    if (!asset || asset.deleted_at != null || asset.created_at !== input.asset_created_at || !validRequest(input.request_id))
      return changed('Reopen the asset to check this replacement.');
    const saved = previous.get(input.request_id) as ReplacementRow | undefined;
    const stop = stopped.get(input.request_id);
    const record = saved ?? stop;
    if (record && (record.asset_id !== asset.id || record.asset_created_at !== asset.created_at))
      throw new RpcError('bad_request', 'This request belongs to another asset.', 400);
    if (saved) return 'saved' as const;
    if (!stop) db.prepare('INSERT INTO asset_replacement_stopped_request VALUES (?,?,?)')
      .run(input.request_id, asset.id, asset.created_at);
    return 'stopped' as const;
  });
  const describe = (asset: Asset): AssetReplacementItem => {
    const place = asset.anchors.flatMap(anchor => anchor.kind === 'place' && anchor.name ? [anchor.name] : [])[0];
    return { ...ref(asset), created_at: asset.created_at, ...(place ? { place } : {}),
      ...(asset.status === 'lent' ? { marked_lent: true } : {}), ...lending(asset) };
  };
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
    const asset = describe(before), replacement = describe(target);
    const revisions: unknown[] = [version(before), version(target), asset, replacement];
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
      const branch: unknown[] = [];
      const queue = [{ asset: item, reaches: true }];
      for (let index = 0; index < queue.length; index++) {
        const node = queue[index]!;
        if (walked.has(node.asset.id)) continue;
        walked.add(node.asset.id);
        branch.push(version(node.asset));
        const affected = node.reaches && live(node.asset);
        const isPart = node.asset.retirement === 'part';
        if (affected) (isPart ? retire : cancel_or_transfer).push(describe(node.asset));
        for (const child of work.listAssetChildren(node.asset.id)) {
          queue.push({ asset: child, reaches: affected && isPart });
        }
      }
      const revision = digest([branch, retire, cancel_or_transfer]);
      revisions.push(revision);
      const root = retire[0] ?? cancel_or_transfer[0];
      return root ? [{ item: root, can_move: canMove(item), revision, retire, cancel_or_transfer }] : [];
    });
    return { asset: before, replacement: target, direct,
      review: { asset, replacement, links, revision: digest(revisions) } };
  };

  const apply = db.transaction((input: AssetReplacementRequest, source: AssetWriteSource, now: number): AssetChange[] => {
    if (!input || !validId(input.asset_id) || !validId(input.replacement_id)
      || !validRequest(input.request_id)
      || typeof input.expected_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expected_revision)
      || !distinct(input.move_ids)) {
      throw new RpcError('bad_request', 'Review the assets and choose the links to move before replacing an asset.', 400);
    }
    const selected = [...input.move_ids].sort();
    const explicit = distinct(input.remain_ids) && distinct(input.end_lending_ids);
    // Keep receipts from earlier versions replayable without accepting new unchecked writes.
    const requestHash = digest([input.asset_id, input.replacement_id, input.expected_revision, selected,
      ...(explicit ? [[...input.remain_ids].sort(), [...input.end_lending_ids].sort()] : [])]);
    const receipt = previous.get(input.request_id) as ReplacementRow | undefined;
    if (receipt) {
      if (requestHash !== receipt.request_hash) return changed('This request already replaced an asset with different choices.');
      return [];
    }
    if (stopped.get(input.request_id)) return changed('This replacement request was stopped. Review it before trying again.');
    if (!explicit) return changed('Reload the webclient to review all linked items before replacing an asset.');
    const { asset, replacement, review, direct } = plan(input);
    if (review.revision !== input.expected_revision) return changed('The assets or their links changed.');
    const movable = new Set(review.links.filter(link => link.can_move).map(link => link.item.id));
    if (selected.some(id => !movable.has(id))) throw new RpcError('bad_request', 'Choose linked items available in this review.', 400);

    const moves = new Set(selected);
    const remaining = [...movable].filter(id => !moves.has(id));
    if (remaining.length !== input.remain_ids.length || input.remain_ids.some(id => !movable.has(id) || moves.has(id)))
      throw new RpcError('bad_request', 'Choose what happens to each linked item.', 400);
    const impact = assetReplacementEffects(review, moves);
    if (impact.blocked.length) return changed('Keep reserved items active or resolve their lending commitments first.');
    const endings = new Set(impact.ending.map(item => item.id));
    if (endings.size !== input.end_lending_ids.length || input.end_lending_ids.some(id => !endings.has(id)))
      throw new RpcError('bad_request', 'Confirm each loan that will end before replacing the asset.', 400);

    const changes = selected.map(id => {
      const before = direct.get(id)!;
      return { before, after: work.writeAsset({ id, source_id: before.source_id, source, belongs_to: replacement.id }, now, { strict: true }) };
    });
    // Close only the reviewed loans under the same writer lock as the move.
    // Each retirement queues its own rule and contract reconciliation.
    for (const item of impact.retired) {
      const before = work.readAsset(item.id)!;
      const after = work.writeAsset({ id: before.id, source_id: before.source_id, source, status: 'retired' }, now, { strict: true });
      changes.push({ before, after });
    }
    db.prepare(`INSERT INTO asset_replacement_receipt(request_id,request_hash,asset_id,asset_created_at,asset_name,
      replacement_id,replacement_created_at,replacement_name,replaced_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(input.request_id, requestHash, asset.id, asset.created_at, asset.name, replacement.id, replacement.created_at, replacement.name, now);
    const details: AssetReplacementReceipt = { asset: ref(asset), replacement: ref(replacement),
      moved: [...impact.moved, ...impact.carried].map(ref), retired: impact.retired.map(ref),
      tasks: impact.tasks.map(ref), lending_ended: impact.ending.map(ref),
      lending_kept: impact.lendingKept.map(ref), reservations_kept: impact.reservationsKept.map(ref) };
    db.prepare('INSERT INTO asset_replacement_effects(request_id,details) VALUES(?,?)').run(input.request_id, JSON.stringify(details));
    return changes;
  }).immediate;

  const counterpart = (id: string, createdAt: number, savedName: string): AssetReplacementLink => {
    const asset = work.readAsset(id);
    return asset && asset.created_at === createdAt && asset.deleted_at == null
      ? { ...ref(asset), available: true } : { id, name: savedName, available: false };
  };
  const review: (input: AssetReplacementReviewRequest) => AssetReplacementReview = db.transaction(input => plan(input).review);
  return {
    review, apply, resolve: resolve.immediate,
    status(asset: Asset): AssetReplacementStatus | undefined {
      const after = outgoing.get(asset.id, asset.created_at) as ReplacementRow | undefined;
      const details = after && effects.get(after.request_id);
      const before = incoming.all(asset.id, asset.created_at) as ReplacementRow[];
      const can_replace = !after && isAssetReplacementCandidate(asset) && writable();
      if (!can_replace && !after && !before.length) return undefined;
      return {
        can_replace, ...(details ? { receipt: JSON.parse(details.details) as AssetReplacementReceipt } : {}),
        replaced_by: after ? counterpart(after.replacement_id, after.replacement_created_at, after.replacement_name) : null,
        replaces: before.map(row => counterpart(row.asset_id, row.asset_created_at, row.asset_name)),
      };
    },
  };
};
