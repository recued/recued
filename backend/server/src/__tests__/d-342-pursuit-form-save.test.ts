/** 2026-12-27 — a pursuit's Edit form saved through the door the app uses. From 2026-12-19 (`48b69049b1`) every Progress changed
 *  there was refused with "Reload the webclient", which did not help: the form and the server were only ever tested apart. The
 *  patch below is the form's own (`pursuitPatch`), sent as the page sends it (`pursuitSaver`), to the real handler. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, type AssetReading, type ExecutionSource, type YoursCommand } from '@recued/contracts';
import { changedPursuitPatch, pursuitDraft, pursuitPatch, pursuitSaver, type PursuitDraft } from '../../../../apps/webclient/src/yours/pursuits.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createYoursService } from '../situations/yours-service.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';
import { createSituationStore } from '../storage/situation-store.js';
import type { WsClient } from '../ws-server.js';

const owner: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'paired' };
const client: WsClient = { ws: null, realm: 'local', instance_id: 'web', client_kind: 'webclient', user_id: 'owner', display_name: 'Owner', connected_at: 0 };
const NOW = Date.parse('2026-12-27T12:00:00Z');
const books = (value: number, as_of: number): AssetReading => ({ value, unit: 'books', as_of, evidence: [] });
const closing: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of closing.splice(0)) await close(); });

/** Read more, at 12 books since yesterday, and its form as opened now. `progress: null` for one with none yet. */
const opened = async (progress: AssetReading | null = books(12, NOW - 86_400_000)) => {
  const db = new Database(':memory:'); ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  let time = NOW;
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => time });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone: () => 'UTC', now: () => time });
  const service = createYoursService({ db, work, dispatchers, occurrences, situations: createSituationStore(db), now: () => time, timeZone: () => 'UTC' });
  closing.push(async () => { await service.stop(); db.close(); });
  const id = (await service.command({ action: 'asset.create', class_id: PURSUIT_CLASS_ID,
    input: { name: 'Read more', attributes: { why: 'For the quiet' }, ...(progress ? { readings: { progress } } : {}) } }, owner)).id!;
  const change = makeYoursHandlers(service)!.handlers['yours.change'];
  const door = (input: YoursCommand) => change(input, client);
  const own = work.readAsset(id)!; const save = pursuitSaver(own);
  /** Save pressed, with these fields typed. The device's clock runs an hour ahead of the server's. */
  const press = (typed: Partial<PursuitDraft>, send: typeof door = door) =>
    save(changedPursuitPatch(pursuitPatch({ ...pursuitDraft(own), ...typed }, own, time + 3_600_000), own), send);
  const kept = () => { const { value, unit, as_of } = work.readAsset(id)!.readings.progress ?? {}; return { value, unit, as_of }; };
  return { id, work, door, press, kept, history: () => work.assetReadingHistory(id, 'progress').map(row => row.value),
    later: (ms: number) => { time += ms; return time; } };
};

describe('a pursuit\'s Edit form, through the door the app uses', () => {
  it('saves a changed Progress with the rest, at the server\'s time, and keeps the one before it', async () => {
    const f = await opened();
    expect(await f.press({ progress: '14', where_i_am: 'Finished Middlemarch' })).toEqual({ id: f.id, message: 'Asset updated.' });
    expect(f.kept()).toEqual({ value: 14, unit: 'books', as_of: NOW });
    expect(f.work.readAsset(f.id)!.attributes).toEqual({ why: 'For the quiet', where_i_am: 'Finished Middlemarch' });
    expect(f.history()).toEqual([14, 12]);
  });

  it('saves the first Progress, a new unit, and a cleared one', async () => {
    const first = await opened(null);
    await first.press({ progress: '1', unit: 'books' });
    expect(first.kept()).toEqual({ value: 1, unit: 'books', as_of: NOW });
    const unit = await opened();
    await unit.press({ progress: '300', unit: 'pages' });
    expect(unit.kept()).toEqual({ value: 300, unit: 'pages', as_of: NOW });
    const cleared = await opened();
    await cleared.press({ progress: '', unit: '' });
    expect(cleared.work.readAsset(cleared.id)!.readings.progress).toBeNull();
    expect(cleared.history()).toEqual([12]);
  });

  it('tells of a Progress saved meanwhile and writes nothing, until the owner saves again', async () => {
    const f = await opened();
    // The evening's answer comes in while the form is open.
    f.work.writeAsset({ id: f.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:owner' }, readings: { progress: books(13, f.later(60_000)) } });
    const typed = { progress: '14', why: 'For the quiet, and the train' };
    expect(await f.press(typed)).toEqual({ meanwhile: 'Progress is now 13 books, saved while this form was open. Save again to put yours in its place.' });
    expect(f.kept().value).toBe(13); expect(f.work.readAsset(f.id)!.attributes.why).toBe('For the quiet');
    const at = f.later(60_000);
    expect(await f.press(typed)).toMatchObject({ message: 'Asset updated.' });
    expect(f.kept()).toEqual({ value: 14, unit: 'books', as_of: at });
    expect(f.work.readAsset(f.id)!.attributes.why).toBe('For the quiet, and the train');
  });

  it('keeps one reading when the reply was lost and the same save comes again', async () => {
    const f = await opened(); const typed = { progress: '14' };
    await expect(f.press(typed, async input => { await f.door(input); throw new Error('connection lost'); })).rejects.toThrow('connection lost');
    f.later(60_000);
    expect(await f.press(typed)).toMatchObject({ message: 'Asset updated.' });
    expect(f.kept().as_of).toBe(NOW); expect(f.history()).toEqual([14, 12]);
  });

  it('still refuses a reading sent without what its form showed, as an old open page does', async () => {
    const f = await opened(); const readings = { progress: books(14, NOW) };
    const refused = { code: 'resource_changed', message: 'Reload the webclient to review this observation before saving.' };
    await expect(f.door({ action: 'asset.update', id: f.id, patch: { readings } })).rejects.toMatchObject(refused);
    // Nor does naming a Progress let another reading or a condition through, or one of something that is no pursuit.
    const expected_progress = { value: 12, unit: 'books' };
    await expect(f.door({ action: 'asset.update', id: f.id, patch: { readings: { ...readings, pages: books(1, NOW) } }, expected_progress })).rejects.toMatchObject(refused);
    await expect(f.door({ action: 'asset.update', id: f.id, expected_progress,
      patch: { readings, observations: { damage: { active: true, certainty: 'confirmed', source: 'owner', as_of: NOW, evidence: [] } } } })).rejects.toMatchObject(refused);
    const bike = (await f.door({ action: 'asset.create', input: { name: 'Bike', readings } })).id!;
    await expect(f.door({ action: 'asset.update', id: bike, patch: { readings: { progress: books(15, NOW) } }, expected_progress: { value: 14, unit: 'books' } }))
      .rejects.toMatchObject(refused);
    expect(f.kept().value).toBe(12);
  });
});
