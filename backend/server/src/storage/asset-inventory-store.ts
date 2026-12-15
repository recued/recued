import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  ASSET_INVENTORY_LIMIT, ASSET_INVENTORY_TITLE_MAX, RECUED_BUILTIN_SOURCE_ID, RpcError, TASK_TITLE_MAX,
  assetInventoryHref, canCountAsset, hasAssetInventoryDiscrepancy, isAssetInventoryId,
  type Asset, type AssetInventoryCount, type AssetInventoryCustody, type AssetInventoryFinish,
  type AssetInventoryItem, type AssetInventoryMark, type AssetInventoryPage, type AssetInventoryRef,
  type AssetInventoryStart, type AssetInventoryState, type AssetInventorySummary, type Task,
} from '@recued/contracts';
import type { WorkEntityStore } from './work-entity-store.js';

const TABLE = 'asset_inventory_count';
const TASK_SOURCE = RECUED_BUILTIN_SOURCE_ID('task');
const PAGE_SIZE = 30;

export const ensureAssetInventorySchema = (db: Database.Database): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    asset_count INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    start_digest TEXT NOT NULL,
    items_json TEXT NOT NULL,
    finish_digest TEXT,
    result_json TEXT,
    CHECK ((finished_at IS NULL) = (result_json IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_asset_inventory_list ON ${TABLE}((finished_at IS NOT NULL), started_at DESC, id);`);
};

type CountRow = AssetInventorySummary & {
  version: number; start_digest: string; items_json: string;
  finish_digest: string | null; result_json: string | null;
};
type DraftItem = Omit<AssetInventoryItem, 'current' | 'changed' | 'task_id'> & { start_stamp: string };
type CustodyReader = (asset: Asset) => { custody: AssetInventoryCustody; movement: readonly unknown[] };
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (): never => {
  throw new RpcError('resource_changed', 'The count or its asset records changed. Refresh and review the current count.', 409);
};
const assetId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 2048
  && !/[\u0000-\u001f\u007f]/u.test(id);
const summary = ({ id, title, started_at, finished_at, asset_count }: AssetInventorySummary): AssetInventorySummary =>
  ({ id, title, started_at, finished_at, asset_count });

export const createAssetInventoryStore = (
  db: Database.Database,
  work: Pick<WorkEntityStore, 'readAsset' | 'readTask' | 'writeTask' | 'getSource'>,
  readCustody: CustodyReader,
) => {
  const byId = db.prepare<[string], CountRow>(`SELECT * FROM ${TABLE} WHERE id=?`);
  const listPage = db.prepare<[number, number], AssetInventorySummary>(`
    SELECT id,title,started_at,finished_at,asset_count FROM ${TABLE}
    ORDER BY (finished_at IS NOT NULL), started_at DESC, id LIMIT ? OFFSET ?`);
  const insert = db.prepare(`
    INSERT INTO ${TABLE}(id,title,started_at,asset_count,start_digest,items_json) VALUES (?,?,?,?,?,?)`);
  const markItems = db.prepare(`UPDATE ${TABLE} SET items_json=?,version=version+1 WHERE id=?`);
  const closeCount = db.prepare(`
    UPDATE ${TABLE} SET finished_at=?,version=?,finish_digest=?,result_json=? WHERE id=?`);

  const get = (id: string): CountRow => {
    if (!isAssetInventoryId(id)) return bad('Choose an inventory count.');
    const row = byId.get(id);
    if (!row) throw new RpcError('not_found', 'This inventory count is unavailable.', 404);
    return row;
  };
  const currentAsset = (ref: AssetInventoryRef) => {
    const asset = work.readAsset(ref.asset_id);
    return asset?.created_at === ref.asset_created_at && canCountAsset(asset) ? asset : null;
  };
  const currentState = (asset: Asset | null): { state: AssetInventoryState; stamp: string } => {
    if (!asset) return { state: { status: 'unavailable' }, stamp: 'unavailable' };
    const { custody, movement } = readCustody(asset);
    const state: AssetInventoryState = { status: asset.status, ...custody };
    return { state, stamp: digest([state, movement]) };
  };
  const drafts = (row: CountRow) => JSON.parse(row.items_json) as DraftItem[];

  const view = (row: CountRow): AssetInventoryCount => {
    if (row.result_json !== null) return JSON.parse(row.result_json) as AssetInventoryCount;
    const current = drafts(row).map(({ start_stamp, ...item }) => {
      const { state, stamp } = currentState(currentAsset(item));
      return { item: { ...item, current: state, changed: stamp !== start_stamp }, stamp };
    });
    return { ...summary(row), version: row.version, review_revision: digest([row.id, row.version, current.map(entry => entry.stamp)]),
      items: current.map(entry => entry.item) };
  };

  const start = db.transaction((input: AssetInventoryStart, now: number): AssetInventoryCount => {
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    if (!isAssetInventoryId(input?.id) || !title || title.length > ASSET_INVENTORY_TITLE_MAX
      || !Array.isArray(input.assets) || !input.assets.length || input.assets.length > ASSET_INVENTORY_LIMIT) {
      return bad('Give the count a name and select between 1 and 200 assets.');
    }
    const seen = new Set<string>();
    const refs = input.assets.map(ref => {
      if (!assetId(ref?.asset_id) || !Number.isSafeInteger(ref.asset_created_at) || ref.asset_created_at < 0 || seen.has(ref.asset_id)) {
        return bad('Choose each saved asset once.');
      }
      seen.add(ref.asset_id);
      return { asset_id: ref.asset_id, asset_created_at: ref.asset_created_at };
    });
    const startDigest = digest([title, refs]);
    const prior = byId.get(input.id);
    if (prior) return prior.start_digest === startDigest ? view(prior) : changed();

    const items: DraftItem[] = refs.map(ref => {
      const asset = currentAsset(ref);
      if (!asset) throw new RpcError('resource_changed', 'An asset is no longer available. Refresh the selection and choose it again.', 409);
      const { state, stamp } = currentState(asset);
      return { ...ref, name: asset.name, ...(asset.serial_number ? { serial_number: asset.serial_number } : {}),
        finding: null, checked_at: null, at_start: state, start_stamp: stamp };
    });
    insert.run(input.id, title, now, items.length, startDigest, JSON.stringify(items));
    return view(get(input.id));
  });

  const mark = db.transaction((input: AssetInventoryMark, now: number): AssetInventoryCount => {
    if (!isAssetInventoryId(input?.id) || !assetId(input.asset_id) || !Number.isSafeInteger(input.expected_version)
      || ![null, 'seen', 'not_found'].includes(input.finding)) return bad('Choose an item and record what you found.');
    const row = get(input.id);
    if (row.finished_at !== null || row.version !== input.expected_version) return changed();
    const items = drafts(row);
    const index = items.findIndex(item => item.asset_id === input.asset_id);
    const old = items[index];
    if (!old) return bad('This asset is outside the count.');
    if (input.finding === 'seen' && !currentAsset(old)) return changed();
    items[index] = { ...old, finding: input.finding, checked_at: input.finding === null ? null : now };
    markItems.run(JSON.stringify(items), row.id);
    return view(get(row.id));
  });

  const finish = db.transaction((input: AssetInventoryFinish, now: number): { count: AssetInventoryCount; tasks: Task[] } => {
    if (!isAssetInventoryId(input?.id) || typeof input.review_revision !== 'string' || !/^[0-9a-f]{64}$/u.test(input.review_revision)
      || typeof input.reviewed_changes !== 'boolean' || !Array.isArray(input.follow_up_asset_ids)
      || input.follow_up_asset_ids.length > ASSET_INVENTORY_LIMIT || !input.follow_up_asset_ids.every(assetId)) {
      return bad('Review the count and select discrepancies to follow up.');
    }
    const selected = new Set(input.follow_up_asset_ids);
    if (selected.size !== input.follow_up_asset_ids.length) return bad('Select each follow-up once.');
    const finishDigest = digest([input.review_revision, [...selected].sort(), input.reviewed_changes]);
    const row = get(input.id);
    if (row.finished_at !== null) {
      return row.finish_digest === finishDigest ? { count: view(row), tasks: [] } : changed();
    }
    const review = view(row);
    if (input.review_revision !== review.review_revision || (review.items.some(item => item.changed) && !input.reviewed_changes)) return changed();
    const followUps = review.items.filter(item => selected.has(item.asset_id) && hasAssetInventoryDiscrepancy(item));
    if (followUps.length !== selected.size) return bad('Select follow-ups from the discrepancies in this count.');
    const tasks: Task[] = [];
    const linked = new Map<string, string>();
    if (followUps.length) {
      const source = work.getSource(TASK_SOURCE);
      if (source?.source_kind !== 'builtin' || !source.write_capable || source.top_tier_kind !== 'task' || source.sync_posture === 'read_through') {
        throw new RpcError('not_configured', 'A writable Recued task source is needed for follow-ups.', 409);
      }
      for (const item of followUps) {
        const id = 'inventory-' + digest([row.id, item.asset_id, item.asset_created_at]);
        if (work.readTask(id)) throw new RpcError('conflict', 'A follow-up for this item already exists.', 409);
        const title = ('Follow up on ' + item.name.replace(/\s+/gu, ' ')).slice(0, TASK_TITLE_MAX).replace(/[\uD800-\uDBFF]$/u, '');
        const finding = item.current.status === 'unavailable' ? 'The saved asset record was unavailable at review.' : 'The equipment was not found during the count.';
        tasks.push(work.writeTask({ source_id: TASK_SOURCE, id, title,
          body: [finding, item.serial_number ? 'Serial ' + item.serial_number : '', '', row.title, assetInventoryHref(row.id)].filter(Boolean).join('\n') }, now));
        linked.set(item.asset_id, id);
      }
    }
    const count: AssetInventoryCount = { ...review, finished_at: now, version: row.version + 1,
      items: review.items.map(item => {
        const task_id = linked.get(item.asset_id);
        return task_id ? { ...item, task_id } : item;
      }) };
    closeCount.run(now, count.version, finishDigest, JSON.stringify(count), count.id);
    return { count, tasks };
  });

  return {
    list(offset = 0): AssetInventoryPage {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - PAGE_SIZE) return bad('Choose a valid page of counts.');
      const rows = listPage.all(PAGE_SIZE + 1, offset);
      return { counts: rows.slice(0, PAGE_SIZE), ...(rows.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}) };
    },
    read: db.transaction((id: string) => view(get(id))).deferred,
    start: start.immediate,
    mark: mark.immediate,
    finish: finish.immediate,
  };
};
