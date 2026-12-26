import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RECUED_BUILTIN_SOURCE_ID, RpcError, type Asset, type AssetContentsCheck, type AssetContentsCheckRequest,
  type AssetContentsResolution, type AssetCheckIdentity, type AssetContentsCheckView, type AssetContentsFinding,
  type AssetContentsPart, type AssetContentsReview, type YoursKitReservationPart,
} from '@recued/contracts';
import { createAssetKitReservationStore } from './asset-kit-reservation-store.js';
import { listCurrentKitParts, openAssetLendingPause, openAssetLoan } from './asset-loan-store.js';
import type { WorkEntityStore } from './work-entity-store.js';

export const ensureAssetContentsCheckSchema = (db: Database.Database): void => {
  db.exec(`CREATE TABLE IF NOT EXISTS asset_contents_check (
    asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
    asset_created_at INTEGER NOT NULL,
    id TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    request_digest TEXT NOT NULL,
    parts_json TEXT NOT NULL,
    context_json TEXT,
    PRIMARY KEY (asset_id, asset_created_at, id)
  );
  CREATE INDEX IF NOT EXISTS idx_asset_contents_check_history
    ON asset_contents_check(asset_id, asset_created_at, checked_at DESC, id DESC);
  CREATE TABLE IF NOT EXISTS asset_contents_stopped_request (operation TEXT PRIMARY KEY)`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('asset_contents_check') WHERE name='context_json'").get())
    db.exec('ALTER TABLE asset_contents_check ADD COLUMN context_json TEXT');
};

const PAGE_SIZE = 20;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const REVISION = /^[a-f0-9]{64}$/u;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const checkDigest = (revision: string, findings: Map<string, AssetContentsFinding>) =>
  hash([revision, [...findings.keys()].sort().map(id => [id, findings.get(id)])]);
const kept = (asset: Asset) => asset.status !== 'sold' && asset.status !== 'retired';
const canCheck = (asset: Asset) => kept(asset) && asset.source_id === RECUED_BUILTIN_SOURCE_ID('asset')
  && asset.sync_state === 'live' && !asset.pending_write;
const changed = () => new RpcError('resource_changed', 'The kit or its loans changed. Refresh the parts and review them again.', 409);
const invalid = (message: string) => new RpcError('bad_request', message, 400);

type Context = { operation: string; kit: AssetCheckIdentity; returned?: AssetContentsCheck['returned'] };
type CheckRow = { id: string; checked_at: number; request_digest: string; parts_json: string; context_json: string | null };
const describe = (row: CheckRow, operation?: string): AssetContentsCheck => {
  const context: Context | undefined = row.context_json ? JSON.parse(row.context_json) : undefined;
  if (operation && context?.operation !== operation) throw changed();
  return { id: row.id, checked_at: row.checked_at, parts: JSON.parse(row.parts_json) as AssetContentsCheck['parts'],
    ...(context && { kit: context.kit }), ...(context?.returned && { returned: context.returned }) };
};
const operationFor = (kit: Asset, id: string, user: string) => hash([user, kit.id, kit.created_at, id]);

export const createAssetContentsCheckStore = (db: Database.Database,
  work: Pick<WorkEntityStore, 'readAsset' | 'listAssetChildren'>,
): {
  snapshot: (assetId: string, offset: number) => AssetContentsCheckView | undefined;
  review: (kit: Asset, bookedParts?: readonly YoursKitReservationPart[]) => AssetContentsReview | undefined;
  get: (kit: Asset, id: string, user?: string) => AssetContentsCheck | undefined;
  save: (input: AssetContentsCheckRequest, now: number, bookedParts?: readonly YoursKitReservationPart[],
    user?: string, returned?: AssetContentsCheck['returned']) => AssetContentsCheck;
  resolve: (input: { asset_id: string; asset_created_at: number; request_id: string }, user: string) => AssetContentsResolution;
  latestCurrent: (kit: Asset) => AssetContentsCheck | undefined;
} => {
  const kits = createAssetKitReservationStore(db);
  const history = db.prepare(`SELECT * FROM asset_contents_check WHERE asset_id=? AND asset_created_at=?
    ORDER BY rowid DESC LIMIT ? OFFSET ?`);
  const byId = db.prepare('SELECT * FROM asset_contents_check WHERE asset_id=? AND asset_created_at=? AND id=?');
  const insert = db.prepare(`INSERT INTO asset_contents_check
    (asset_id, asset_created_at, id, checked_at, request_digest, parts_json, context_json) VALUES (?,?,?,?,?,?,?)`);

  const review = (kit: Asset, bookedParts?: readonly YoursKitReservationPart[]): AssetContentsReview | undefined => {
    if (!canCheck(kit)) return;
    const parts = (bookedParts ?? listCurrentKitParts(work, kit.id)).map(part => {
      const current = work.readAsset(part.id);
      const same = !!current && current.created_at === part.created_at && current.deleted_at == null;
      const kitLoan = same ? kits.openPartLoan(part) : undefined;
      const loan = same ? openAssetLoan(db, part.id) ?? (kitLoan?.asset_id !== kit.id ? kitLoan : undefined) : undefined;
      const shown: AssetContentsPart = { id: part.id, name: same ? current.name : part.name,
        ...(same && current.serial_number && { serial_number: current.serial_number }),
        ...(loan || same && current?.status === 'lent' ? { loan: { due_on: loan?.due_on ?? null } } : {}) };
      return { shown, created_at: part.created_at, current: same, loan_id: loan?.id };
    });
    if (!parts.length && !openAssetLendingPause(db, kit)) return;
    const identity = { id: kit.id, created_at: kit.created_at, name: kit.name,
      ...(kit.serial_number && { serial_number: kit.serial_number }) };
    return { kit: identity, revision: hash([identity, parts]), parts: parts.map(part => part.shown) };
  };

  // Follow-up checks follow save order, even when two checks share a clock tick.
  const latestCurrent = (kit: Asset): AssetContentsCheck | undefined => {
    const row = history.get(kit.id, kit.created_at, 1, 0) as CheckRow | undefined;
    if (!row) return;
    const current = review(kit);
    if (!current) return;
    const check = describe(row);
    const findings = new Map(check.parts.flatMap(part => part.outcome === 'on_loan' ? [] : [[part.id, part.outcome] as const]));
    if (checkDigest(current.revision, findings) !== row.request_digest) return;
    return check;
  };

  const snapshot = db.transaction((assetId: string, offset: number): AssetContentsCheckView | undefined => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - PAGE_SIZE) {
      throw invalid('Choose a valid page of contents checks.');
    }
    const kit = work.readAsset(assetId);
    if (!kit || kit.deleted_at != null) return;
    const current = review(kit);
    const rows = history.all(kit.id, kit.created_at, PAGE_SIZE + 1, offset) as CheckRow[];
    if (!current && !rows.length) return;
    return { asset_id: kit.id, ...(current ? { review: current } : {}), checks: rows.slice(0, PAGE_SIZE).map(row => describe(row)),
      ...(rows.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}) };
  });

  const get = (kit: Asset, id: string, user?: string): AssetContentsCheck | undefined => {
    if (kit.deleted_at != null || typeof id !== 'string' || !UUID.test(id)) return;
    const row = byId.get(kit.id, kit.created_at, id) as CheckRow | undefined;
    return row && describe(row, user === undefined ? undefined : operationFor(kit, id, user));
  };

  // A checked return calls save inside the transaction that closes the loan,
  // retains the photo and places holds. Resolution takes the same write lock.
  const stopped = db.prepare('SELECT 1 FROM asset_contents_stopped_request WHERE operation=?');
  const resolve = db.transaction((input: { asset_id: string; asset_created_at: number; request_id: string },
    user: string): AssetContentsResolution => {
    if (!user || typeof input.asset_id !== 'string' || typeof input.request_id !== 'string' || !UUID.test(input.request_id))
      throw invalid('Choose the original contents check.');
    const kit = work.readAsset(input.asset_id);
    if (!kit || kit.deleted_at != null || kit.created_at !== input.asset_created_at) throw changed();
    const check = get(kit, input.request_id, user);
    if (check) return { status: 'saved', check };
    db.prepare('INSERT OR IGNORE INTO asset_contents_stopped_request (operation) VALUES (?)')
      .run(operationFor(kit, input.request_id, user));
    return { status: 'stopped' };
  }).immediate;
  const save = db.transaction((input: AssetContentsCheckRequest, now: number, bookedParts?: readonly YoursKitReservationPart[],
    user = '', returned?: AssetContentsCheck['returned']): AssetContentsCheck => {
    if (!input || typeof input.asset_id !== 'string' || !input.asset_id
      || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
      || typeof input.expected_revision !== 'string' || !REVISION.test(input.expected_revision) || !Array.isArray(input.findings)) {
      throw invalid('Open the kit to review its contents first.');
    }
    const kit = work.readAsset(input.asset_id);
    if (!kit || kit.deleted_at != null) throw changed();
    const operation = operationFor(kit, input.request_id, user);
    if (stopped.get(operation)) throw new RpcError('resource_changed', 'This contents check was stopped before delivery.', 409);
    const findings = new Map<string, AssetContentsFinding>();
    for (const finding of input.findings) {
      if (!finding || typeof finding.part_id !== 'string' || !finding.part_id || findings.has(finding.part_id)
        || (finding.outcome !== 'found' && finding.outcome !== 'missing')) {
        throw invalid('Choose Found or Missing once for each part you checked.');
      }
      findings.set(finding.part_id, finding.outcome);
    }
    const digest = checkDigest(input.expected_revision, findings);
    const prior = byId.get(kit.id, kit.created_at, input.request_id) as CheckRow | undefined;
    if (prior) {
      if (prior.request_digest !== digest) throw new RpcError('conflict', 'This check was already saved with different results.', 409);
      const saved = describe(prior, prior.context_json ? operation : undefined);
      if (saved.returned || returned) throw changed();
      return saved;
    }
    const current = review(kit, bookedParts);
    if (!current?.kit || current.revision !== input.expected_revision) throw changed();
    const expected = current.parts.filter(part => !part.loan);
    if (findings.size !== expected.length || expected.some(part => !findings.has(part.id))) {
      throw invalid('Check every part that is available.');
    }
    const parts: AssetContentsCheck['parts'] = current.parts.map(part => ({
      ...part, outcome: part.loan ? 'on_loan' : findings.get(part.id)!,
    }));
    const context = { kit: current.kit, ...(returned && { returned }) };
    insert.run(kit.id, kit.created_at, input.request_id, now, digest, JSON.stringify(parts), JSON.stringify({ operation, ...context }));
    return { id: input.request_id, checked_at: now, parts, ...context };
  }).immediate;

  return { snapshot, review, get, save, resolve, latestCurrent };
};
