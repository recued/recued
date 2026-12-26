import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RpcError, canonicalJSONStringify, validateAsset,
  type Asset, type AssetFactSource, type AssetReading, type AssetReadingField,
  type AssetReadingCorrectionCommand, type AssetReadingCorrectionPlan, type AssetReadingCorrectionReviewRequest,
  type AssetReadingHistoryEntry, type AssetReadingHistoryPage, type AssetReadingHistoryRequest,
} from '@recued/contracts';

export const ensureAssetReadingCorrections = (db: Database.Database): void => {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('asset_reading_history') WHERE name='fact_source'").get()) {
    db.exec('ALTER TABLE asset_reading_history ADD COLUMN fact_source TEXT');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_reading_correction (
      id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, field TEXT NOT NULL, as_of INTEGER NOT NULL,
      value TEXT NOT NULL, fact_source TEXT, sample_key TEXT NOT NULL,
      marked_at INTEGER NOT NULL, mark_revision TEXT NOT NULL, current_after TEXT,
      restored_at INTEGER, restore_request_id TEXT UNIQUE, restore_revision TEXT
    );
    CREATE TABLE IF NOT EXISTS asset_reading_request (
      operation TEXT PRIMARY KEY NOT NULL, asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      subject TEXT NOT NULL, intent TEXT, restoring INTEGER NOT NULL, reconciled INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_asset_reading_request_asset ON asset_reading_request(asset_id);
    CREATE INDEX IF NOT EXISTS idx_asset_reading_correction_live ON asset_reading_correction(asset_id,field,as_of,id)
      WHERE restored_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_asset_reading_correction_asset ON asset_reading_correction(asset_id);
  `);
};

interface SampleRow { as_of: number; value: string; fact_source: string | null }
interface HistoryRow extends SampleRow { correction_id: string; marked_at: number | null }
interface CorrectionRow extends SampleRow {
  id: string; asset_id: string; field: string; marked_at: number; mark_revision: string; current_after: string | null;
  restored_at: number | null; restore_request_id: string | null; restore_revision: string | null;
}
const PAGE_SIZE = 30;
const digest = (value: unknown): string => createHash('sha256').update(canonicalJSONStringify(value)).digest('hex');
const revision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9:_-]{16,160}$/u.test(value);
const instant = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
  && Math.abs(value) <= 8.64e15;
const readingOf = (row: SampleRow): AssetReading => JSON.parse(row.value) as AssetReading;
const sourceOf = (row: SampleRow): AssetFactSource | undefined =>
  row.fact_source === null ? undefined : JSON.parse(row.fact_source) as AssetFactSource;
const readingKey = (reading: AssetReading): string => digest([reading.value, reading.unit]);
const bad = (message: string) => new RpcError('bad_request', message, 400);
const changed = () => new RpcError('resource_changed', 'This reading changed. Open its history again and review the current values.', 409);

/** Corrections move one sample out of the active series. All history readers
 * (including indexed rule and trend readers) keep using the same series. */
export const createAssetReadingHistory = (db: Database.Database, deps: {
  readAsset: (id: string) => Asset | null;
  canWrite: (asset: Asset) => boolean;
  persist: (asset: Asset, now: number) => Asset;
}) => {
  const sampleAt = (id: string, field: string, at: number): SampleRow | undefined =>
    db.prepare('SELECT as_of,value,fact_source FROM asset_reading_history WHERE asset_id=? AND field=? AND as_of=?')
      .get(id, field, at) as SampleRow | undefined;
  const currentRow = (asset: Asset, field: string): SampleRow | undefined => {
    const reading = asset.readings[field];
    if (!reading) return undefined;
    const source = asset.field_sources[`readings.${field}`];
    return { as_of: reading.as_of, value: JSON.stringify(reading), fact_source: source ? JSON.stringify(source) : null };
  };
  const currentKey = (asset: Asset, field: string): string => digest([
    asset.id, asset.readings[field] ?? null, asset.field_sources[`readings.${field}`] ?? null,
    asset.automatic_updates?.[`readings.${field}`] ?? null,
  ]);
  const loadField = (input: AssetReadingField): Asset => {
    if (!input || typeof input.asset_id !== 'string' || !input.asset_id || input.asset_id.length > 1024
      || typeof input.field !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/u.test(input.field)) throw bad('Choose an asset reading.');
    const asset = deps.readAsset(input.asset_id);
    if (!asset || asset.deleted_at != null || asset.sync_state === 'tombstoned' || !Object.hasOwn(asset.readings, input.field))
      throw new RpcError('not_found', 'This asset reading is no longer available.', 404);
    return asset;
  };
  const entry = (row: SampleRow, current: SampleRow | undefined, marked?: { id: string; at: number }): AssetReadingHistoryEntry => {
    const reading = readingOf(row);
    const isCurrent = !marked && current?.as_of === row.as_of && digest(reading) === digest(readingOf(current));
    const source = sourceOf(isCurrent ? current! : row);
    return { reading, ...(source && { source }), revision: digest([reading, source ?? null]), current: isCurrent,
      ...(marked && { correction: marked }) };
  };
  const lookupMark = (id: string): CorrectionRow | undefined =>
    db.prepare('SELECT * FROM asset_reading_correction WHERE id=?').get(id) as CorrectionRow | undefined;
  const sameField = (row: CorrectionRow, input: AssetReadingField): boolean =>
    row.asset_id === input.asset_id && row.field === input.field;
  const prepare = (input: AssetReadingCorrectionReviewRequest) => {
    const asset = loadField(input);
    if (!deps.canWrite(asset)) throw new RpcError('forbidden', 'Corrections require a writable local asset.', 403);
    const { field, target } = input;
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw bad('Choose a reading from its history.');
    const current = currentRow(asset, field);
    let row: SampleRow;
    let selected: AssetReadingHistoryEntry;
    let mark: CorrectionRow | undefined;
    let next: SampleRow | undefined;
    let changesCurrent: boolean;
    if ('correction_id' in target) {
      if (!identifier(target.correction_id)) throw bad('Choose a marked reading to restore.');
      mark = lookupMark(target.correction_id);
      if (!mark || !sameField(mark, input) || mark.restored_at !== null) throw changed();
      row = mark;
      const occupied = sampleAt(asset.id, field, row.as_of)
        ?? (current?.as_of === row.as_of ? current : undefined);
      if (occupied && digest(readingOf(occupied)) !== digest(readingOf(row)))
        throw new RpcError('resource_changed', 'A different reading is saved for this time. Review that entry before restoring this one.', 409);
      selected = entry(row, current, { id: mark.id, at: mark.marked_at });
      changesCurrent = mark.current_after !== null && mark.current_after === currentKey(asset, field);
      next = row;
    } else {
      if (!instant(target.as_of) || !revision(target.revision)) throw bad('Choose a reading from its history.');
      const recorded = sampleAt(asset.id, field, target.as_of) ?? (current?.as_of === target.as_of ? current : undefined);
      if (!recorded) throw changed();
      selected = entry(recorded, current);
      if (selected.revision !== target.revision) throw changed();
      row = selected.current ? current! : recorded;
      changesCurrent = selected.current;
      if (changesCurrent) next = db.prepare(`SELECT as_of,value,fact_source FROM asset_reading_history
        WHERE asset_id=? AND field=? AND as_of<>? ORDER BY as_of DESC LIMIT 1`).get(asset.id, field, row.as_of) as SampleRow | undefined;
    }
    const after = changesCurrent ? next : current;
    const review: AssetReadingCorrectionPlan = {
      entry: selected, current_before: current ? readingOf(current) : null, current_after: after ? readingOf(after) : null,
      revision: digest([asset.id, field, target, selected.revision, currentKey(asset, field), changesCurrent, after ?? null]),
    };
    return { asset, row, mark, next, changesCurrent, review };
  };

  const apply = db.transaction((input: AssetReadingCorrectionCommand, now: number): { before: Asset; after: Asset } | undefined => {
    if (!input || !identifier(input.request_id) || !revision(input.review_revision) || !instant(now))
      throw bad('Review this reading before saving the correction.');
    const { field, target } = input;
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw bad('Choose a reading from its history.');
    if ('correction_id' in target) {
      if (!identifier(target.correction_id)) throw bad('Choose a marked reading to restore.');
      const prior = lookupMark(target.correction_id);
      if (prior?.restore_request_id === input.request_id) {
        if (!sameField(prior, input) || prior.restore_revision !== input.review_revision) throw changed();
        return undefined;
      }
    } else {
      const prior = lookupMark(input.request_id);
      if (prior) {
        if (!sameField(prior, input) || prior.as_of !== target.as_of || prior.mark_revision !== input.review_revision) throw changed();
        return undefined;
      }
    }
    const { asset, row, mark, next, changesCurrent, review } = prepare(input);
    if (review.revision !== input.review_revision) throw changed();
    const draft = structuredClone(asset);
    if (changesCurrent) {
      const path = `readings.${field}`;
      draft.readings[field] = next ? readingOf(next) : null;
      // Older histories lack their own source. The review is an explicit
      // owner confirmation of the fallback when the current field was manual.
      const source = next ? sourceOf(next) ?? (asset.field_sources[path]?.kind === 'owner'
        ? { kind: 'owner' as const, ref: 'paired-owner', at: now } : undefined) : undefined;
      if (source) draft.field_sources[path] = { ...source, revision: randomUUID() };
      else delete draft.field_sources[path];
    }
    validateAsset(draft);
    if (mark) {
      db.prepare(`INSERT INTO asset_reading_history(asset_id,field,as_of,value,fact_source) VALUES(?,?,?,?,?)
        ON CONFLICT(asset_id,field,as_of) DO NOTHING`).run(asset.id, field, row.as_of, row.value, row.fact_source);
      db.prepare('UPDATE asset_reading_correction SET restored_at=?,restore_request_id=?,restore_revision=? WHERE id=?')
        .run(now, input.request_id, input.review_revision, mark.id);
    } else {
      db.prepare(`INSERT INTO asset_reading_correction
        (id,asset_id,field,as_of,value,fact_source,sample_key,marked_at,mark_revision,current_after) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(input.request_id, asset.id, field, row.as_of, row.value, row.fact_source, readingKey(review.entry.reading),
          now, input.review_revision, changesCurrent ? currentKey(draft, field) : null);
      db.prepare('DELETE FROM asset_reading_history WHERE asset_id=? AND field=? AND as_of=?').run(asset.id, field, row.as_of);
    }
    const after = deps.persist(draft, now);
    return { before: asset, after };
  }).immediate;

  return {
    list(input: AssetReadingHistoryRequest): AssetReadingHistoryPage {
      const asset = loadField(input);
      const { field, before } = input;
      if (before !== undefined && (!before || !instant(before.as_of)
        || (before.correction_id !== '' && !identifier(before.correction_id)))) throw bad('Choose a page of reading history.');
      const current = currentRow(asset, field);
      // Storage can trim samples while preserving the asset's current value.
      const omitted = current && !sampleAt(asset.id, field, current.as_of) ? current : undefined;
      const rows = db.prepare(`SELECT as_of,value,fact_source,'' AS correction_id,NULL AS marked_at FROM asset_reading_history
        WHERE asset_id=@id AND field=@field AND (as_of,@sample)<(@before,@before_id)
        UNION ALL
        SELECT @omitted_at,@omitted_value,@omitted_source,@sample,NULL
        WHERE @omitted_at IS NOT NULL AND (@omitted_at,@sample)<(@before,@before_id)
        UNION ALL
        SELECT as_of,value,fact_source,id AS correction_id,marked_at FROM asset_reading_correction
        WHERE asset_id=@id AND field=@field AND restored_at IS NULL AND (as_of,id)<(@before,@before_id)
        ORDER BY as_of DESC, correction_id DESC LIMIT @limit`).all({
        id: asset.id, field, before: before?.as_of ?? Number.MAX_SAFE_INTEGER, before_id: before?.correction_id ?? '',
        omitted_at: omitted?.as_of ?? null, omitted_value: omitted?.value ?? null, omitted_source: omitted?.fact_source ?? null,
        sample: '', limit: PAGE_SIZE + 1,
      }) as HistoryRow[];
      const page = rows.slice(0, PAGE_SIZE);
      const last = page.at(-1);
      return {
        asset: { id: asset.id, created_at: asset.created_at, name: asset.name, ...(asset.serial_number && { serial_number: asset.serial_number }) },
        current: current ? readingOf(current) : null, can_correct: deps.canWrite(asset),
        entries: page.map(row => entry(row, current, row.correction_id ? { id: row.correction_id, at: row.marked_at! } : undefined)),
        ...(last && rows.length > PAGE_SIZE ? { next_cursor: { as_of: last.as_of, correction_id: last.correction_id } } : {}),
      };
    },
    review: (input: AssetReadingCorrectionReviewRequest): AssetReadingCorrectionPlan => prepare(input).review,
    apply,
    markedIncorrect(id: string, field: string, reading: AssetReading): boolean {
      if (!instant(reading?.as_of) || typeof reading.value !== 'number' || !Number.isFinite(reading.value)
        || typeof reading.unit !== 'string') return false;
      return !!db.prepare(`SELECT 1 FROM asset_reading_correction
        WHERE asset_id=? AND field=? AND as_of=? AND restored_at IS NULL AND sample_key=? LIMIT 1`)
        .get(id, field, reading.as_of, readingKey(reading));
    },
  };
};
