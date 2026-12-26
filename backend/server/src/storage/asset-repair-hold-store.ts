import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AssetValidationError, RpcError, YOURS_REPAIR_NOTE_LIMIT,
  type Asset, type YoursAssetDamageReport, type YoursAssetRepairHold, type YoursAssetRepairRecheck,
} from '@recued/contracts';
import type { FileAttachmentLifecycle } from './file-attachment-lifecycle.js';

type Identity = Pick<Asset, 'id' | 'created_at'>;
type Photo = NonNullable<YoursAssetRepairHold['photo']>;
type Evidence = Pick<FileAttachmentLifecycle, 'configured' | 'selection' | 'retainEvidence'>;

interface Row {
  id: string;
  asset_id: string;
  asset_created_at: number;
  description: string;
  reported_at: number;
  loan_id: string | null;
  photo_json: string | null;
  request_hash: string;
  rechecked_at: number | null;
  recheck_note: string | null;
}

export const ensureAssetRepairHoldSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_repair_hold (
      id TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL,
      description TEXT NOT NULL,
      reported_at INTEGER NOT NULL,
      loan_id TEXT,
      photo_json TEXT,
      request_hash TEXT NOT NULL,
      rechecked_at INTEGER,
      recheck_note TEXT,
      CHECK((rechecked_at IS NULL) = (recheck_note IS NULL))
    );
    -- Keep receipts and stops across asset deletion. They contain no notes or photos.
    CREATE TABLE IF NOT EXISTS asset_repair_request (
      operation TEXT PRIMARY KEY NOT NULL, asset_key TEXT NOT NULL, result TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_repair_hold_open
      ON asset_repair_hold(asset_id, asset_created_at) WHERE rechecked_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_asset_repair_history
      ON asset_repair_hold(asset_id, asset_created_at, reported_at DESC, id DESC);
  `);
};

const activeSql = 'SELECT * FROM asset_repair_hold WHERE asset_id=? AND asset_created_at=? AND rechecked_at IS NULL';
export const REPAIR_HOLD_COPY = 'Lending is paused for repair. Record a recheck before lending this asset.';
export const hasAssetRepairHold = (db: Database.Database, asset: Identity): boolean =>
  !!db.prepare(activeSql).get(asset.id, asset.created_at);

const PAGE_SIZE = 20;
const requestId = /^[a-zA-Z0-9:_-]{16,160}$/u;
const changed = () => new RpcError('resource_changed', 'This asset or repair hold changed. Reopen it and review the current details.', 409);
const validNote = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > YOURS_REPAIR_NOTE_LIMIT) {
    throw new AssetValidationError(`Enter ${label} of up to ${YOURS_REPAIR_NOTE_LIMIT} characters.`);
  }
  return value.trim();
};

const view = (row: Row): YoursAssetRepairHold => ({
  id: row.id, description: row.description, reported_at: row.reported_at,
  ...(row.loan_id ? { loan_id: row.loan_id } : {}),
  ...(row.photo_json ? { photo: JSON.parse(row.photo_json) as Photo } : {}),
  ...(row.rechecked_at !== null && row.recheck_note !== null
    ? { recheck: { checked_at: row.rechecked_at, note: row.recheck_note } } : {}),
});

export const createAssetRepairHoldStore = (db: Database.Database, evidence?: Evidence) => {
  const activeRow = db.prepare<[string, number], Row>(activeSql);
  const byId = db.prepare<[string], Row>('SELECT * FROM asset_repair_hold WHERE id=?');
  const history = db.prepare<[string, number, number, number], Row>(`
    SELECT * FROM asset_repair_hold WHERE asset_id=? AND asset_created_at=? AND rechecked_at IS NOT NULL
    ORDER BY reported_at DESC, id DESC LIMIT ? OFFSET ?
  `);
  const insert = db.prepare(`
    INSERT INTO asset_repair_hold (id, asset_id, asset_created_at, description, reported_at, loan_id, photo_json, request_hash)
    VALUES (?,?,?,?,?,?,?,?)
  `);
  const latestRecheck = db.prepare<[string, number], { id: string; rechecked_at: number }>(`
    SELECT id,rechecked_at FROM asset_repair_hold WHERE asset_id=? AND asset_created_at=? AND rechecked_at IS NOT NULL
    ORDER BY rechecked_at DESC, id DESC LIMIT 1`);
  const close = db.prepare('UPDATE asset_repair_hold SET rechecked_at=?,recheck_note=? WHERE id=?');
  const active = (asset: Identity) => activeRow.get(asset.id, asset.created_at);
  const canAttachPhoto = () => evidence?.configured() === true;

  const savePhoto = (asset: Identity, photo: YoursAssetDamageReport['photo']): Photo | null => {
    if (photo === undefined) return null;
    if (!photo || typeof photo.file_id !== 'string' || !photo.file_id
      || typeof photo.selection_revision !== 'string' || !photo.selection_revision) {
      throw new AssetValidationError('Choose a saved photo.');
    }
    if (!evidence || !canAttachPhoto()) throw new AssetValidationError('Photo attachments are unavailable on this server.');
    const selected = evidence.selection(photo.file_id);
    if (selected.selection_revision !== photo.selection_revision) {
      throw new RpcError('resource_changed', 'The damage photo changed. Choose it again from Files or remove it before saving.', 409,
        undefined, { field: 'damage_photo' });
    }
    if (!selected.mime_type.startsWith('image/')) throw new AssetValidationError('Choose an image to attach as a photo.');
    const retained = evidence.retainEvidence(asset.id, photo.file_id, photo.selection_revision);
    return { file_id: retained.id, filename: selected.filename };
  };

  return {
    canAttachPhoto,
    held: (asset: Identity) => !!active(asset),
    inventoryState(asset: Identity) {
      const hold = active(asset);
      return { hold: hold ? { id: hold.id, description: hold.description } : undefined,
        lastRecheck: latestRecheck.get(asset.id, asset.created_at) };
    },
    page(asset: Identity, offset: number) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER - PAGE_SIZE) {
        throw new AssetValidationError('Choose a valid page of repair history.');
      }
      const open = active(asset);
      const rows = history.all(asset.id, asset.created_at, PAGE_SIZE + 1, offset);
      return { ...(open ? { active: view(open) } : {}), history: rows.slice(0, PAGE_SIZE).map(view),
        ...(rows.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}) };
    },
    report(asset: Identity, input: YoursAssetDamageReport, loanId: string | null, now: number, replayOnly = false): void {
      if (!input || input.asset_id !== asset.id || input.asset_created_at !== asset.created_at) throw changed();
      if (typeof input.request_id !== 'string' || !requestId.test(input.request_id)) {
        throw new AssetValidationError('A stable damage report request is required.');
      }
      const description = validNote(input.description, 'a damage description');
      const hash = createHash('sha256').update(JSON.stringify([asset.id, asset.created_at, loanId, description,
        input.photo === undefined ? null : [input.photo?.file_id, input.photo?.selection_revision]])).digest('hex');
      const existing = byId.get(input.request_id);
      if (existing) {
        if (existing.request_hash !== hash) throw changed();
        return;
      }
      if (replayOnly) throw changed();
      if (active(asset)) throw new RpcError('conflict', 'This asset already has a repair hold. Reopen it to see the report.', 409);
      const photo = savePhoto(asset, input.photo);
      insert.run(input.request_id, asset.id, asset.created_at, description, now, loanId,
        photo ? JSON.stringify(photo) : null, hash);
    },
    recheck(asset: Identity, input: YoursAssetRepairRecheck, now: number): void {
      const hold = typeof input.hold_id === 'string' ? byId.get(input.hold_id) : undefined;
      if (!hold || hold.asset_id !== asset.id || hold.asset_created_at !== asset.created_at) throw changed();
      const note = validNote(input.note, 'a recheck note');
      if (hold.rechecked_at !== null) {
        if (hold.recheck_note !== note) throw changed();
        return;
      }
      close.run(now, note, hold.id);
    },
  };
};
