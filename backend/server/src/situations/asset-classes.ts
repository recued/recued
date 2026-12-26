import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type Database from 'better-sqlite3';
import { ASSET_SEARCH_TERMS, PURSUIT_CLASS_ID, assetSearchTerms, validateAssetClassPreset, type Asset, type AssetClassPreset, type AssetRule } from '@recued/contracts';
import { reindexAssetTypeSearchTerms } from '../storage/work-entity-store.js';

const expiry = (id: string, title: string, field: string, floor: boolean, before: AssetRule['schedule']['before'], notice = false): AssetRule => ({
  id, title, enabled: true, muted: false, pinned: false, when: { kind: 'expiry', field }, consequence: floor ? 'floor' : 'routine',
  expiry_policy: floor ? 'escalate_overdue' : 'strict_expire', reaction: { notify: true, occurrence: notice ? 'notice' : 'action', emit: false },
  // P47 — a routine clock lapses on its due day (`strict_expire`), so only a floor
  // clock, which stays overdue, has repeats to send.
  schedule: { before, on_day: true, ...(!notice && floor ? { after: { amount: 1, unit: 'months' as const } } : {}) },
});
const month = (amount: number) => ({ amount, unit: 'months' as const });
const notice = (floor: boolean): AssetRule => ({ ...expiry('notice', 'Cancel or renew before notice ends', 'renews_on', floor, [month(1)]),
  when: { kind: 'expiry', field: 'renews_on', offset: month(1) } });
const condition = (id: string, title: string, field: string, floor: boolean, notice = false): AssetRule => ({
  ...expiry(id, title, field, floor, [], notice), when: { kind: 'condition', field, certainty: 'conditional' },
});
/** A thing done again every so many months. A yearly one is announced a month before; a monthly one on its day, as a
 *  month before is the day it was last done. */
const interval = (title: string, field: string, floor: boolean, months = 12): AssetRule => ({
  ...expiry('service', title, field, floor, months > 1 ? [month(1)] : []), when: { kind: 'interval', field, every: month(months) } });
const preset = (id: string, name: string, dates: string[], rules: AssetRule[], patch: Partial<AssetClassPreset> = {}): AssetClassPreset => ({
  id, name, version: 1, origin: 'builtin', fields: { dates: Object.fromEntries(dates.map(field => [field, null])),
    readings: {}, observations: {}, settings: {} }, rules, audience: 'owner', retirement: 'part', ...patch,
});
/** These presets supply clocks, never facts. Unknown anchors remain null. Packs
 * may add versioned classes without extending the asset kind or rule grammar. */
export const STARTER_ASSET_CLASSES: readonly AssetClassPreset[] = [
  ...[['passport', 'Passport', [month(6), month(3), month(1)]], ['id_card', 'ID card', [month(3), month(1)]],
    ['visa', 'Visa', [month(3), month(1)]], ['driving_licence', 'Driving licence', [month(3), month(1)]]] .map(([id, name, before]) =>
    preset(id as string, name as string, ['expires_on', 'issued_on'], [expiry('renew', 'Renew', 'expires_on', true, before as AssetRule['schedule']['before'])],
      { ...(['passport', 'visa'].includes(id as string) ? { version: 2 } : {}),
        fields: { dates: { expires_on: null, issued_on: null }, readings: {}, observations: {}, settings: { sensitive: true,
          ...(['passport', 'visa'].includes(id as string) ? { [ASSET_SEARCH_TERMS]: ['trip', 'travel', 'holiday', 'international', 'overseas'] } : {}) } } })),
  // §4.13 — the key rule is the notice deadline: the renewal date minus the notice
  // period (a month until the owner edits it). A renewal moves both; v1 typed it.
  preset('insurance_policy', 'Insurance policy', ['renews_on'], [expiry('renew', 'Review cover', 'renews_on', true, [month(1)]),
    notice(true)], { version: 2, retirement: 'cancel_or_transfer' }),
  preset('service_contract', 'Service contract', ['renews_on'], [expiry('renew', 'Review contract', 'renews_on', false, [month(1)]),
    notice(false)], { version: 2, retirement: 'cancel_or_transfer' }),
  preset('vehicle', 'Vehicle', ['legal_check_on', 'last_serviced_on'], [expiry('legal_check', 'Book legal check', 'legal_check_on', true, [month(1)]),
    interval('Service', 'last_serviced_on', false), condition('recall', 'Check vehicle recall', 'open_recall', true)], { version: 2, audience: 'household', fields: { dates: { legal_check_on: null, last_serviced_on: null },
    readings: { odometer: null }, observations: { open_recall: null }, settings: {} } }),
  preset('boiler', 'Boiler', ['last_serviced_on'], [interval('Service boiler', 'last_serviced_on', true)], { audience: 'household' }),
  // v2 (2026-12-24) — a test every month, as fire services advise; v1 asked for one a year. An alarm already kept is
  // offered it in Yours, and keeps its own until the owner accepts.
  preset('smoke_alarm', 'Smoke or CO alarm', ['last_tested_on'], [interval('Test alarm', 'last_tested_on', true, 1), condition('battery', 'Replace alarm battery', 'battery_low', true)], { version: 2, audience: 'household',
    fields: { dates: { last_tested_on: null }, readings: { battery: null }, observations: { battery_low: null }, settings: {} } }),
  preset('warranty_purchase', 'Warranty-bearing purchase', ['warranty_ends_on'], [expiry('warranty', 'Warranty ends', 'warranty_ends_on', false, [month(1)], true)]),
  preset('home', 'Home', [], [condition('hazard', 'Check nearby hazard', 'fire_nearby', true, true)], { audience: 'household', fields: { dates: {}, readings: {}, observations: { fire_nearby: null }, settings: { hazard_radius_km: 5 } } }),
  preset('holding', 'Holding', [], [condition('price_move', 'Review price movement', 'price_move', false, true)], { fields: { dates: {}, readings: {}, observations: { price_move: null }, settings: {} } }),
  preset('heirloom', 'Heirloom or keepsake', [], []),
  // D-342 — what the owner is working toward. No rules (ruling 3): nothing goes under Due and
  // nothing reminds. A target date and a progress reading stay null until the owner gives them;
  // personal by default (§3), and not private (ruling 9): the daily suggestions are what it is for.
  // Changed at v1, as no release had it.
  preset(PURSUIT_CLASS_ID, 'Pursuit', ['target_on'], [], { sphere: 'personal',
    fields: { dates: { target_on: null }, readings: { progress: null }, observations: {}, settings: {} } }),
];

export const validateAssetClass = validateAssetClassPreset;
export const createAssetClassStore = (db: Database.Database) => {
  db.exec('CREATE TABLE IF NOT EXISTS asset_class_presets (id TEXT PRIMARY KEY, version INTEGER NOT NULL, origin TEXT NOT NULL, value TEXT NOT NULL)');
  const get = (id: string): AssetClassPreset | null => {
    const row = db.prepare('SELECT value FROM asset_class_presets WHERE id=?').get(id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : null;
  };
  const register = (value: AssetClassPreset): boolean => db.transaction(() => {
    validateAssetClass(value); const old = get(value.id);
    if (old && old.origin !== value.origin) throw new Error('The class belongs to a different source');
    if (old && old.version >= value.version) return false;
    db.prepare('INSERT INTO asset_class_presets(id,version,origin,value) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,value=excluded.value')
      .run(value.id, value.version, value.origin, JSON.stringify(value));
    if (JSON.stringify(assetSearchTerms(old?.fields.settings[ASSET_SEARCH_TERMS])) !== JSON.stringify(assetSearchTerms(value.fields.settings[ASSET_SEARCH_TERMS]))) {
      reindexAssetTypeSearchTerms(db, value.id);
    }
    return true;
  })();
  for (const item of STARTER_ASSET_CLASSES) register(item);
  return {
    get, register,
    syncPack(publisher: string, slug: string, presets: readonly AssetClassPreset[]): void {
      const origin = `pack:${publisher}/${slug}`;
      const ids = new Set<string>();
      for (const item of presets) {
        validateAssetClass(item);
        if (item.origin !== origin || ids.has(item.id)) throw new Error('The class must uniquely belong to its shipping pack');
        const old = get(item.id);
        if (old && old.origin !== origin) throw new Error('The class belongs to a different source');
        if (old && old.version === item.version && JSON.stringify(old) !== JSON.stringify(item)) throw new Error('Changed class content needs a new version');
        ids.add(item.id);
      }
      db.transaction(() => {
        for (const item of presets) register(item);
        for (const row of db.prepare('SELECT id FROM asset_class_presets WHERE origin=?').all(origin) as { id: string }[]) {
          if (!ids.has(row.id)) { db.prepare('DELETE FROM asset_class_presets WHERE id=?').run(row.id); reindexAssetTypeSearchTerms(db, row.id); }
        }
      })();
    },
    removePack(slug: string): void {
      db.transaction(() => {
        for (const row of db.prepare('SELECT id,origin FROM asset_class_presets').all() as { id: string; origin: string }[]) {
          if (row.origin.startsWith('pack:') && row.origin.slice(row.origin.indexOf('/') + 1) === slug) {
            db.prepare('DELETE FROM asset_class_presets WHERE id=?').run(row.id); reindexAssetTypeSearchTerms(db, row.id);
          }
        }
      })();
    },
    list: (): AssetClassPreset[] => (db.prepare('SELECT value FROM asset_class_presets ORDER BY id').all() as { value: string }[]).map(row => JSON.parse(row.value)),
    saveOwner(value: AssetClassPreset, create?: boolean, requestId?: string): void {
      if (value.origin !== 'owner') throw new Error('Save an owner copy to edit a pack class');
      if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/u.test(requestId))) {
        throw new Error('Invalid class save request');
      }
      db.transaction(() => {
        const old = get(value.id);
        // The request id belongs to the submitted revision only. A replay cannot
        // turn different content into an acknowledged write or advance the version.
        if (requestId && old?.origin === 'owner' && requestId === old.owner_revision) {
          const repeat = { ...value, version: create ? 1 : value.version + 1, owner_revision: requestId,
            ...(create ? { owner_generation: requestId } : {}) };
          if (!isDeepStrictEqual(JSON.parse(JSON.stringify(repeat)), old)) throw new Error('This class save has different details. Check the saved class.');
          return;
        }
        if (create && old) throw new Error('This class id already exists. Choose a different id or edit the existing class.');
        // Older callers omitted create for the first save. An explicit edit or
        // a draft carrying an owner revision must never insert a missing row.
        if (!old && (create === false || (!create && (value.owner_revision || requestId)))) {
          throw new Error('This class was removed. Save a new copy to keep your changes.');
        }
        if (old && old.origin !== 'owner') throw new Error('Choose a new id for your copy');
        if (old && (old.version !== value.version || old.owner_revision !== value.owner_revision || old.owner_generation !== value.owner_generation)) {
          throw new Error('This class changed. Review its latest version before saving.');
        }
        const { owner_revision: _revision, owner_generation: _generation, ...details } = value;
        const revision = requestId ?? (old?.owner_revision ? randomUUID() : undefined);
        const generation = old ? old.owner_generation : requestId;
        const preset = { ...details, version: (old?.version ?? 0) + 1,
          ...(generation ? { owner_generation: generation } : {}), ...(revision ? { owner_revision: revision } : {}) };
        if (old) { register(preset); return; }
        validateAssetClass(preset);
        db.prepare('INSERT INTO asset_class_presets(id,version,origin,value) VALUES(?,?,?,?)')
          .run(preset.id, preset.version, preset.origin, JSON.stringify(preset));
        reindexAssetTypeSearchTerms(db, preset.id);
      }).immediate();
    },
    deleteOwner(id: string, expected?: { version: number; revision?: string }): void {
      db.transaction(() => {
        const current = get(id);
        if (current?.origin !== 'owner') throw new Error('Only an owner class can be removed');
        if (expected && (expected.version !== current.version || expected.revision !== current.owner_revision)) {
          throw new Error('This class changed. Review its latest version before deleting it.');
        }
        db.prepare('DELETE FROM asset_class_presets WHERE id=?').run(id);
        reindexAssetTypeSearchTerms(db, id);
      }).immediate();
    },
  };
};
export type AssetClassStore = ReturnType<typeof createAssetClassStore>;

/** New assets receive the preset first; every explicit owner value wins. On a
 * later update the caller only applies rows the owner has not pinned. */
export const assetClassPatch = (value: AssetClassPreset, own: Partial<Asset> = {}) => ({
  class_id: value.id, audience: own.audience ?? value.audience,
  // P28 — a pinned placement stays the owner's pin; it never becomes the derived sphere.
  ...(own.sphere ?? value.sphere ? { sphere: own.sphere ?? value.sphere } : {}),
  retirement: own.retirement ?? value.retirement,
  dates: { ...value.fields.dates, ...own.dates }, readings: { ...value.fields.readings, ...own.readings },
  observations: { ...value.fields.observations, ...own.observations }, settings: { ...value.fields.settings, ...own.settings,
    class_version: value.version, class_rule_ids: value.rules.map(rule => rule.id) },
  rules: [...value.rules.map(rule => own.rules?.find(row => row.id === rule.id) ?? structuredClone(rule)),
    ...(own.rules?.filter(rule => !value.rules.some(row => row.id === rule.id)) ?? [])],
});
