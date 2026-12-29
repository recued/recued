import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { assetObservationBasis, readBodyRanges, type YoursCommand } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { createYoursService } from '../situations/yours-service.js';
import { createSituationStore } from '../storage/situation-store.js';
import { makeYoursHandlers } from '../situations/yours-handler.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const fixture = () => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  let time = Date.parse('2026-12-17T12:00Z');
  const now = () => time;
  const timeZone = () => 'UTC';
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now });
  const service = createYoursService({ db, work, dispatchers, occurrences, situations: createSituationStore(db), now, timeZone });
  cleanups.push(async () => { await service.stop(); db.close(); });
  const handlers = makeYoursHandlers(service)!.handlers;
  const change = (input: YoursCommand) => handlers['yours.change']!(input,
    { client_kind: 'webclient', instance_id: 'test', user_id: 'owner' } as never);
  const base = { source_id: 'recued.asset', source: { kind: 'owner' as const, ref: 'self' }, dates: {}, observations: {}, rules: [] };
  const reading = (value: number, unit: string) => ({ value, unit, as_of: now(), evidence: [] });
  const body = work.writeAsset({ ...base, class_id: 'body', name: 'Training log', readings: { weight: reading(65, 'kg') },
    settings: { sensitive: true, values_on_request: true } }, time);
  const asset_id = body.id;
  const goal = { action: 'goal.set', reading: 'weight', asset_id, expected: { unit: 'kg', goal: null } } as const;
  const range = { action: 'range.set', reading: 'weight', asset_id, expected: { unit: 'kg', range: null } } as const;
  const savedRange = () => readBodyRanges(work.readAsset(asset_id)!.settings).weight!;
  const read = () => service.snapshot({ asset_id });
  const newer = () => work.writeAsset({ ...base, name: 'Another pursuit', class_id: 'pursuit', settings: {}, readings: {} }, ++time);
  const pounds = () => {
    time += 1000;
    return change({ action: 'asset.observation.record', id: asset_id, request_id: 'body-weight-in-pounds',
      expected: assetObservationBasis(work.readAsset(asset_id)!, 'readings', 'weight'),
      patch: { readings: { weight: reading(143, 'lb') } } });
  };
  return { change, goal, range, read, savedRange, newer, pounds, settings: (id: string) => work.readAsset(id)!.settings };
};

describe('Body edits across tabs', () => {
  const conflict = { code: 'resource_changed' };
  it('keeps an older goal addressable and unique, including a retry after a lost reply', async () => {
    const { change, goal, read, newer, settings } = fixture();
    const create = { ...goal, target: 63, idempotency_key: 'weight-goal-request-1' };
    const first = await change(create);
    expect(settings(first.id!)).toMatchObject({ how_often: 'weekly', every_time: true, sensitive: true, values_on_request: true });
    for (let i = 0; i < 201; i++) newer();
    expect((await read()).goal_progress?.map(g => g.pursuit_id)).toEqual([first.id]);
    expect((await change(create)).id).toBe(first.id);
    await expect(change({ ...goal, target: 62 })).rejects.toMatchObject(conflict);
    const edit = { ...goal, pursuit_id: first.id, expected: { unit: 'kg', goal: { unit: 'kg', target: 63, target_on: null } } };
    await change({ ...edit, target_on: '2027-04-15' });
    await change({ ...edit, target: 64 });
    await expect(change({ ...edit, target: 62 })).rejects.toMatchObject(conflict);
    expect((await read()).goal_progress).toMatchObject([{ goal: { target: 64 }, target_on: '2027-04-15' }]);
  });

  it('changes an older Body goal without moving its Daily pursuit to Steadily', async () => {
    const { change, goal, settings } = fixture();
    const original = { asset_id: goal.asset_id, reading: goal.reading, target: 63, unit: 'kg', start: 65, start_day: '2026-12-17' };
    const { id } = await change({ action: 'asset.create', class_id: 'pursuit', input: { name: 'Earlier goal',
      settings: { goal: original, how_often: 'daily', days: ['sat'], evening: true, sensitive: true } } });
    const before = settings(id!);
    expect(before).not.toHaveProperty('every_time');
    await change({ ...goal, pursuit_id: id, target: 64, expected: { unit: 'kg', goal: { unit: 'kg', target: 63, target_on: null } } });
    expect(settings(id!)).toStrictEqual({ ...before, goal: { ...original, target: 64 } });
  });

  it('combines independent bounds, validates the pair and rejects stale reviews and removals', async () => {
    const { change, range, savedRange } = fixture();
    await change({ ...range, low: 62, high: 66 });
    const edit = { ...range, expected: { unit: 'kg', range: savedRange() } };
    await change({ ...edit, high: 65 });
    await expect(change({ ...edit, low: 65.5 })).rejects.toThrow(/low end/);
    await change({ ...edit, low: 61 });
    for (const intent of ['confirm', 'remove'] as const) await expect(change({ ...edit, intent })).rejects.toMatchObject(conflict);
    expect(savedRange()).toMatchObject({ low: 61, high: 65 });
  });

  it('requires an explicit new value after a unit switch and never inherits the other bound', async () => {
    const { change, goal, range, pounds, savedRange, read } = fixture();
    const { id } = await change({ ...goal, target: 63 });
    await change({ ...range, low: 62, high: 66 });
    const old = savedRange();
    await pounds();
    const edit = { ...goal, pursuit_id: id, target: 139, expected: { unit: 'kg', goal: { unit: 'kg', target: 63, target_on: null } } };
    await expect(change({ ...edit, expected: undefined })).rejects.toMatchObject(conflict);
    await expect(change(edit)).rejects.toMatchObject(conflict);
    const replacement = { ...edit, expected: { ...edit.expected, unit: 'lb' } };
    await expect(change(replacement)).rejects.toMatchObject(conflict);
    await change({ ...replacement, replace_unit: true });
    expect((await read()).goal_progress).toMatchObject([{ goal: { target: 139, unit: 'lb' } }]);
    const bounds = { ...range, expected: { unit: 'lb', range: old } };
    await expect(change({ ...bounds, intent: 'confirm' })).rejects.toMatchObject(conflict);
    await change({ ...bounds, replace_unit: true, low: 138 });
    expect(savedRange()).toEqual({ low: 138, unit: 'lb', set_on: '2026-12-17' });
  });
});
