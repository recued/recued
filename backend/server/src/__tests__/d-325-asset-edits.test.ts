import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { type AssetPatch, type YoursAssetEditRequest, type YoursCommand } from '@recued/contracts';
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

const fixture = async () => {
  const db = new Database(':memory:');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const time = Date.parse('2026-12-17T12:00Z');
  const now = () => time;
  const timeZone = () => 'UTC';
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now,
    onAssetChanged: async asset => { if (asset.status === 'sold') await occurrences.retireAsset(asset.id);
      else await occurrences.reconcileAsset(asset.id); } });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now });
  const service = createYoursService({ db, work, dispatchers, occurrences, situations: createSituationStore(db), now, timeZone });
  cleanups.push(async () => { await service.stop(); db.close(); });
  const handlers = makeYoursHandlers(service)!.handlers;
  const owner = { client_kind: 'webclient', instance_id: 'test', user_id: 'owner' } as const;
  const change = (input: YoursCommand) => handlers['yours.change']!(input, owner as never);
  const id = (await change({ action: 'asset.create', input: { name: 'Van', dates: {
    legal_check_on: '2026-12-18', last_serviced_on: '2026-08-10' } } })).id!;
  const review = (patch: AssetPatch, request_id?: string, date_field?: YoursAssetEditRequest['date_field']) =>
    handlers['yours.asset.edit.review']!({ id, patch, request_id, date_field }, owner as never);
  const prepare = async (patch: AssetPatch) => {
    const result = await review(patch);
    if (result.saved) throw new Error('Unexpected receipt');
    return { plan: result.review, command: { action: 'asset.edit', id, patch, request_id: crypto.randomUUID(),
      expected_revision: result.review.revision } as const };
  };
  const tasks = () => (db.prepare('SELECT commitment_id FROM asset_occurrences WHERE commitment_id IS NOT NULL')
    .all() as { commitment_id: string }[]).map(row => work.readCommitment(row.commitment_id)!);
  const fact = async (patch: AssetPatch, name: string, create = false, group: 'attributes' | 'settings' | 'identity' = 'attributes') => {
    const fact_field = { name, create, group, created_at: work.readAsset(id)!.created_at };
    const input = { id, patch, fact_field };
    const result = await handlers['yours.asset.edit.review']!(input, owner as never);
    if (result.saved || !result.review.fact_basis) throw new Error('Expected a field review');
    return { ...input, action: 'asset.edit', request_id: `fact:${crypto.randomUUID()}`, expected_revision: result.review.revision } as const;
  };
  return { change, id, review, prepare, work, tasks, service, fact };
};

describe('editing an existing asset', () => {
  it('keeps facts distinct from identifiers, dates and settings, including old duplicates', async () => {
    const { id, change, work, fact, prepare } = await fixture();
    await change((await prepare({ settings: { color: 'Blue' } })).command);
    for (const name of ['serial_number', 'document_number', 'exact_address', 'legal_check_on', 'color']) {
      await expect(fact({ attributes: { [name]: 'Other' } }, name, true)).rejects.toMatchObject({ code: 'resource_changed' });
    }
    await expect(change({ action: 'asset.update', id, patch: { attributes: { paint: 'navy' } } })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(fact({ attributes: { units: 9007199254740992 } }, 'units', true)).rejects.toThrow(/number/);
    await expect(fact({ attributes: { units: 4, other: 'extra' } }, 'units', true)).rejects.toThrow(/one editable/);
    await change((await prepare({ attributes: { color: 'Red' } })).command);
    await change(await fact({ serial_number: 'VAN-1' }, 'serial_number', false, 'identity'));
    await change(await fact({ settings: { color: 'Black' } }, 'color', false, 'settings'));
    expect(work.readAsset(id)).toMatchObject({ serial_number: 'VAN-1', attributes: { color: 'Red' }, settings: { color: 'Black' } });
  });

  it('checks absence, identity and the reviewed source but merges independent fact writes', async () => {
    const { id, change, work, fact, prepare } = await fixture();
    const add = await fact({ attributes: { place: 'Studio' } }, 'place', true);
    const other = await fact({ attributes: { place: 'Shelf' } }, 'place', true);
    await change(add);
    await expect(change(other)).rejects.toMatchObject({ code: 'resource_changed' });
    const edit = () => fact({ attributes: { place: 'Shelf' } }, 'place');
    const stale = await edit();
    await change(await fact({ attributes: { place: 'Locker' } }, 'place'));
    await expect(change(stale)).rejects.toMatchObject({ code: 'resource_changed' });
    const sameText = await edit();
    work.writeAsset({ id, source_id: work.readAsset(id)!.source_id, source: { kind: 'owner', ref: 'another owner' },
      attributes: { place: 'Locker' } });
    await expect(change(sameText)).rejects.toMatchObject({ code: 'resource_changed' });
    const renamed = await edit();
    await change((await prepare({ name: 'Another van' })).command);
    await expect(change(renamed)).rejects.toMatchObject({ code: 'resource_changed' });
    const current = await edit();
    await change(await fact({ attributes: { color: 'Black' } }, 'color', true));
    await change(current);
    expect(work.readAsset(id)?.attributes).toEqual({ color: 'Black', place: 'Shelf' });
  });

  it('stops a delayed fact and resolves a saved request without overwriting a later value', async () => {
    const { fact, id, change, work } = await fixture();
    const delayed = await fact({ attributes: { place: 'Shelf' } }, 'place', true);
    const check = { action: 'asset.fact.resolve', id, request_id: delayed.request_id, asset_created_at: delayed.fact_field.created_at } as const;
    expect((await change(check)).fact_resolution).toBe('stopped');
    await expect(change(delayed)).rejects.toThrow(/stopped/);
    const saved = await fact({ attributes: { place: 'Locker' } }, 'place', true);
    await change(saved);
    await change(await fact({ attributes: { place: 'Case' } }, 'place'));
    const request_id = saved.request_id;
    expect((await change({ ...check, request_id })).fact_resolution).toBe('saved');
    await change(saved);
    await expect(change({ ...saved, patch: { attributes: { place: 'Changed' } } })).rejects.toThrow(/different edit/);
    const other = (await change({ action: 'asset.create', input: { name: 'Other' } })).id!;
    await expect(change({ ...check, request_id, id: other })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)?.attributes.place).toBe('Case');
  });

  it('binds the reviewed parent and inherited settings, including the children that would start sharing', async () => {
    const { id, change, work, prepare, service } = await fixture();
    const add = async (name: string, patch: AssetPatch = {}) =>
      (await change({ action: 'asset.create', input: { name, ...patch } })).id!;
    const shared = await add('Camera kit', { audience: 'household', serial_number: 'KIT-12', anchors: [{ kind: 'place', name: 'Shelf' }] });
    const studio = await add('Camera kit', { audience: 'owner', serial_number: 'KIT-68' });
    for (const search of ['KIT-12', 'Shelf']) {
      const choice = await service.snapshot({ parent_picker: true, search });
      expect(choice.assets.map(row => row.id)).toEqual([shared]);
      expect(choice.total_assets).toBe(1);
      expect((await service.snapshot({ search })).total_assets).toBe(0);
    }
    const bag = await add('Bag', { belongs_to: id });
    const lens = await add('Lens', { belongs_to: bag });
    await add('Case', { belongs_to: id, audience: 'owner', anchors: [{ kind: 'place', name: 'Locker' }] });
    const move = () => prepare({ belongs_to: shared });
    const { plan, command } = await move();
    expect(plan).toMatchObject({ expands_audience: true, parent_change: {
      from: null, to: { serial_number: 'KIT-12' }, before: { audience: 'owner' },
      after: { audience: 'household', places: ['Shelf'] },
    } });
    expect(plan.parent_change!.affected.map(row => row.asset.id).sort()).toEqual([bag, lens].sort());
    await expect(change(command)).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(change({ action: 'asset.link', id, parent_id: shared })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)?.belongs_to).toBeUndefined();
    await change({ ...(await prepare({ belongs_to: studio })).command });
    await expect(change({ ...command, confirm_household: true })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)?.belongs_to).toBe(studio);
    const clear = (await prepare({ belongs_to: null })).command;
    await change({ ...(await move()).command, confirm_household: true });
    await expect(change(clear)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAssetEffective(lens)?.audience).toBe('household');
    expect(work.readAsset(lens)?.audience).toBeUndefined();
  });

  it('rechecks both serials and the inherited place without blocking an unrelated change', async () => {
    const { id, change, work, prepare } = await fixture();
    const kit = (await change({ action: 'asset.create', input: { name: 'Kit', serial_number: 'KIT-12' } })).id!;
    const move = async () => (await prepare({ belongs_to: kit })).command;
    const updates: Array<[string, AssetPatch]> = [[kit, { serial_number: 'KIT-47' }], [id, { serial_number: 'ZL-82' }],
      [kit, { anchors: [{ kind: 'place', name: 'New locker' }] }]];
    for (const [asset, patch] of updates) {
      const stale = await move();
      await change({ action: 'asset.update', id: asset, patch });
      await expect(change(stale)).rejects.toMatchObject({ code: 'resource_changed' });
      expect(work.readAsset(id)?.belongs_to).toBeUndefined();
    }
    const chosen = await move();
    work.writeAsset({ id: kit, source_id: work.readAsset(kit)!.source_id, source: { kind: 'owner', ref: 'another edit' },
      attributes: { paint: 'navy' } });
    await change(chosen);
    expect(work.readAsset(id)?.belongs_to).toBe(kit);
  });

  it('settles lost replies without reapplying a move and stops a request that has yet to arrive', async () => {
    const { id, change, work, prepare } = await fixture();
    const kit = (await change({ action: 'asset.create', input: { name: 'Kit' } })).id!;
    const { command } = await prepare({ belongs_to: kit });
    const resolve = { action: 'asset.parent.resolve', id, request_id: command.request_id, parent_id: kit } as const;
    await change(command);
    const clear = (await prepare({ belongs_to: null })).command;
    const stop = { ...resolve, request_id: clear.request_id, parent_id: null };
    await expect(change(stop)).resolves.toMatchObject({ parent_resolution: 'stopped' });
    await expect(change(stop)).resolves.toMatchObject({ parent_resolution: 'stopped' });
    await expect(change(clear)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)?.belongs_to).toBe(kit);
    await change((await prepare({ belongs_to: null })).command);
    await expect(change(resolve)).resolves.toMatchObject({ parent_resolution: 'saved' });
    await expect(change({ ...resolve, parent_id: null })).rejects.toMatchObject({ code: 'resource_changed' });
    await change(command);
    expect(work.readAsset(id)?.belongs_to).toBeUndefined();
  });

  it('reviews without side effects and applies a class, facts, audience and placement together', async () => {
    const { change, id, review, prepare, work, tasks, service } = await fixture();
    const before = work.readAsset(id)!;
    const patch = { class_id: 'vehicle', sphere_override: 'professional', audience: 'owner' } as const;
    await expect(review({ ...patch, name: '' })).rejects.toThrow(/name/);
    const edit = await prepare(patch);
    expect(edit.plan.tasks).toContainEqual(expect.objectContaining({ effect: 'opens', due_on: '2026-12-18' }));
    await expect(change({ ...edit.command, patch: { ...patch, name: '' } })).rejects.toThrow(/name/);
    expect(work.readAsset(id)).toEqual(before);
    expect(service.spheres.resolve({ collection: 'asset', id }).pinned).toBeFalsy();
    expect(tasks()).toEqual([]);
    await change(edit.command);
    expect(work.readAsset(id)).toMatchObject(patch);
    expect(work.readAsset(id)!.field_sources['dates.legal_check_on']).toEqual(before.field_sources['dates.legal_check_on']);
    expect(service.spheres.resolve({ collection: 'asset', id })).toMatchObject({ sphere: 'professional', pinned: true });
    expect(tasks().map(t => t.lifecycle_state)).toEqual(['pending']);
  });

  it('keeps a previously unset audience private and requires confirmation to widen it', async () => {
    const { prepare, change, work, id, tasks } = await fixture();
    const initial = await prepare({ class_id: 'vehicle', dates: { legal_check_on: '2028-01-01' } });
    await change(initial.command);
    expect(work.readAsset(id)!.audience ?? 'owner').toBe('owner');
    expect(tasks()).toEqual([]);
    const share = await prepare({ audience: 'household' });
    expect(share.plan.expands_audience).toBe(true);
    await expect(change(share.command)).rejects.toMatchObject({ code: 'resource_changed' });
    await change({ ...share.command, confirm_household: true });
    expect(work.readAsset(id)!.audience).toBe('household');
    await expect(change({ action: 'class.apply', asset_id: id, class_id: 'boiler' })).rejects.toMatchObject({ code: 'resource_changed' });
  });

  it('preserves independent edits, checks the current task and resolves a lost reply without repeating the write', async () => {
    const { prepare, review, change, work, id, tasks } = await fixture();
    await change((await prepare({ class_id: 'vehicle' })).command);
    const rename = await prepare({ name: 'Workshop van' });
    const stale = await prepare({ dates: { legal_check_on: '2027-12-18' } });
    expect(stale.plan.tasks).toContainEqual(expect.objectContaining({ effect: 'fulfilled', due_on: '2026-12-18' }));
    await expect(change(stale.command)).rejects.toMatchObject({ code: 'resource_changed' });
    const move = await prepare({ dates: { legal_check_on: '2026-12-21' } });
    const command = { ...move.command, confirm_tasks: true };
    await change(command);
    await expect(change({ ...stale.command, confirm_tasks: true })).rejects.toMatchObject({ code: 'resource_changed' });
    await change(rename.command);
    const newer = await prepare({ dates: { legal_check_on: '2026-12-22' } });
    await change({ ...newer.command, confirm_tasks: true });
    expect(await review(command.patch, command.request_id)).toEqual({ saved: true });
    await change(command);
    await expect(change({ ...command, patch: { name: 'Another' } })).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)).toMatchObject({ name: 'Workshop van', dates: { legal_check_on: '2026-12-22' } });
    expect(tasks().filter(t => t.lifecycle_state === 'pending')).toHaveLength(1);
  });

  it('ties Record a date to an existing field on this asset and blocks unreviewed webclient shortcuts', async () => {
    const { change, id, review, prepare, work, tasks } = await fixture();
    await change((await prepare({ class_id: 'vehicle' })).command);
    const { source_id, created_at } = work.readAsset(id)!;
    const field = { name: 'legal_check_on', created_at, source_id, class_id: 'vehicle' };
    const patch = { dates: { legal_check_on: '2027-12-18' } };
    await expect(review({}, undefined, field)).resolves.toMatchObject({ saved: false, review: {
      today: '2026-12-17', current: [{ path: ['dates', 'legal_check_on'], value: '2026-12-18' }],
    } });
    await expect(change({ action: 'asset.update', id, patch })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(review({}, undefined, { ...field, name: 'removed' })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(review(patch, undefined, { ...field, created_at: created_at + 1 })).rejects.toMatchObject({ code: 'resource_changed' });
    await expect(review({ dates: { last_serviced_on: '2026-11-12' } }, undefined, field)).rejects.toThrow();
    const result = await review(patch, undefined, field);
    if (result.saved) throw new Error('Unexpected receipt');
    const command = { action: 'asset.edit', id, patch, date_field: field, request_id: crypto.randomUUID(),
      expected_revision: result.review.revision } as const;
    await expect(change(command)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)!.dates.legal_check_on).toBe('2026-12-18');
    const task = tasks().find(task => task.lifecycle_state === 'pending')!;
    await change({ ...command, confirm_tasks: true });
    expect(work.readCommitment(task.id)?.lifecycle_state).toBe('fulfilled');
    expect(await review(patch, command.request_id, field)).toEqual({ saved: true });
  });

  it('binds a sale to live identities, including a same-name replacement, and the tasks it closes', async () => {
    const { service, prepare, change, work, id, tasks } = await fixture();
    await change((await prepare({ class_id: 'vehicle' })).command);
    const sale = async () => {
      const { plan, command } = await prepare({ status: 'sold' });
      return { plan, command: { ...command, confirm_tasks: true, confirm_retirement: true } };
    };
    const first = await sale();
    const part = async () => (await change({ action: 'asset.create', input: { name: 'Rack', belongs_to: id } })).id!;
    const rack = await part();
    const cover = (await change({ action: 'asset.create', class_id: 'insurance_policy',
      input: { name: 'Cover', belongs_to: id, dates: { renews_on: '2027-10-01' } } })).id!;
    await expect(change(first.command)).rejects.toMatchObject({ code: 'resource_changed' });
    const next = await sale();
    expect(next.plan.retirement).toEqual({ parts: ['Rack'], contracts: ['Cover'] });
    expect(next.plan.tasks).toContainEqual(expect.objectContaining({ effect: 'cancelled', title: 'Book legal check' }));
    const detach = await service.reviewAssetEdit({ id: rack, patch: { belongs_to: null } }, 'owner');
    if (detach.saved) throw new Error('Unexpected receipt');
    await change({ action: 'asset.edit', id: rack, patch: { belongs_to: null }, expected_revision: detach.review.revision, request_id: crypto.randomUUID() });
    const newRack = await part();
    await expect(change(next.command)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(work.readAsset(id)!.status).toBe('active');
    await change((await sale()).command);
    expect(work.readAsset(newRack)!.status).toBe('sold');
    expect(work.readAsset(rack)!.status).toBe('active');
    expect(work.readAsset(cover)!.status).toBe('active');
    expect(tasks().map(t => t.lifecycle_state).sort()).toEqual(['cancelled', 'pending']);
  });
});
