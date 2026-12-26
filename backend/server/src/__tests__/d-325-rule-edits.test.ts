import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AssetRule, type YoursCommand } from '@recued/contracts';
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
    onAssetChanged: async asset => { await occurrences.reconcileAsset(asset.id); } });
  const occurrences = createAssetOccurrenceService({ db, work, dispatchers, timeZone, now });
  const service = createYoursService({ db, work, dispatchers, occurrences, situations: createSituationStore(db), now, timeZone });
  cleanups.push(async () => { await service.stop(); db.close(); });
  const handlers = makeYoursHandlers(service)!.handlers;
  const change = (input: YoursCommand) => handlers['yours.change']!(input,
    { client_kind: 'webclient', instance_id: 'test', user_id: 'owner' } as never);
  const rule: AssetRule = { id: 'renew', when: { kind: 'expiry', field: 'expires_on' }, title: 'Registration',
    enabled: true, muted: false, pinned: true, consequence: 'routine', expiry_policy: 'escalate_overdue',
    reaction: { notify: true, emit: false, occurrence: 'action' }, schedule: { before: [{ amount: 7, unit: 'days' }], on_day: true } };
  const asset_id = (await change({ action: 'asset.create', input: { name: 'Van', dates: { expires_on: '2026-12-18' }, rules: [rule] } })).id!;
  const view = async () => {
    const snapshot = await service.snapshot({ asset_id, include_asset_rule_reviews: true });
    const current = snapshot.assets[0]!.rules.find(r => r.id === rule.id)!;
    const review = snapshot.asset_rule_reviews!.find(r => r.rule_id === rule.id)!;
    const ref = { asset_id, rule_id: rule.id, expected_revision: review.revision };
    return { current, review, ref, tasks: snapshot.occurrences, edit: { ...ref, action: 'rule.edit', expected_rule: current } as const };
  };
  return { rule, change, asset_id, work, occurrences, service, view };
};

const conflict = { code: 'resource_changed' };
const schedule: AssetRule['schedule'] = { before: [{ amount: 21, unit: 'days' }], on_day: true };

describe('reviewing asset rules', () => {
  it('reads the selected rule clocks together and skips them on an ordinary asset read', async () => {
    const { rule, change, work, service } = await fixture();
    const mileage: AssetRule = { ...rule, id: 'check', title: 'Check tyres',
      when: { kind: 'objective', field: 'meter', target: 100, unit: 'km', direction: 'rising', mode: 'usage', lead_days: 0 } };
    const { id } = await change({ action: 'asset.create', input: { name: 'Bike',
      readings: { meter: { value: 110, unit: 'km', as_of: Date.parse('2026-12-16T12:00Z'), evidence: [] } },
      rules: [mileage, { ...mileage, id: 'later', enabled: false }] } });
    const individual = vi.spyOn(work, 'assetReadingHistory');
    const batch = vi.spyOn(work, 'assetReadingHistories');
    expect((await service.snapshot({ asset_id: id! })).asset_rule_reviews).toBeUndefined();
    expect(batch).not.toHaveBeenCalled();
    const page = await service.snapshot({ asset_id: id!, include_asset_summaries: true, include_asset_rule_reviews: true });
    expect(page.asset_rule_reviews).toMatchObject([{ rule_id: 'check', task: { id: page.occurrences[0]!.commitment!.id, state: 'pending' } },
      { rule_id: 'later' }]);
    expect(individual).not.toHaveBeenCalled();
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('binds confirmation to the latest rule and its pending task, even for older clients', async () => {
    const { view, change, asset_id, rule } = await fixture();
    const old = await view();
    await change({ ...old.edit, changes: { consequence: 'floor', schedule } });
    await expect(change({ action: 'rule.save', asset_id, rule, confirm_floor_mute: true })).rejects.toMatchObject(conflict);
    await expect(change({ action: 'rule.mute', ...old.ref, muted: true, confirm_floor_mute: true })).rejects.toMatchObject(conflict);
    await expect(change({ action: 'rule.delete', ...old.ref, confirm_floor_delete: true, confirm_task_cancel: true })).rejects.toMatchObject(conflict);
    const live = await view();
    await expect(change({ action: 'rule.mute', ...live.ref, muted: true })).rejects.toMatchObject(conflict);
    await change({ action: 'rule.mute', ...live.ref, muted: true, confirm_floor_mute: true });
    const result = await view();
    expect(result.current).toMatchObject({ consequence: 'floor', schedule, muted: true });
    expect(result.review.task).toEqual(old.review.task);
    expect(result.tasks).toHaveLength(1);
  });

  it('merges an independent edit without unmuting, rejects a competing title and never recreates a deleted rule', async () => {
    const { view, change } = await fixture();
    const old = await view();
    await change({ ...old.edit, changes: { schedule } });
    await change({ action: 'rule.mute', ...(await view()).ref, muted: true });
    await change({ ...old.edit, changes: { title: 'Renew online' } });
    const saved = await view();
    expect(saved.current).toMatchObject({ title: 'Renew online', schedule, muted: true });
    await expect(change({ ...old.edit, changes: { title: 'New name' } })).rejects.toMatchObject(conflict);
    await expect(change({ action: 'rule.delete', ...saved.ref })).rejects.toMatchObject(conflict);
    await change({ action: 'rule.delete', ...saved.ref, confirm_task_cancel: true });
    await expect(change({ ...saved.edit, changes: { title: 'Old draft' } })).rejects.toMatchObject(conflict);
  });

  it('requires a new decision when an open task could be retimed or disabled', async () => {
    const { view, change } = await fixture();
    const old = await view();
    const when = { kind: 'expiry', field: 'expires_on', offset: { amount: 1, unit: 'days' } } as const;
    await expect(change({ ...old.edit, changes: { when } })).rejects.toMatchObject(conflict);
    await expect(change({ ...old.edit, changes: { enabled: false } })).rejects.toMatchObject(conflict);
    await change({ ...old.edit, changes: { schedule } });
    await expect(change({ ...old.edit, changes: { when }, confirm_task_cancel: true })).rejects.toMatchObject(conflict);
    const fresh = await view();
    expect(fresh.review.task).toEqual(old.review.task);
    await change({ ...fresh.edit, changes: { when }, confirm_task_cancel: true });
    const moved = await view();
    expect(moved.review.due_on).toBe('2026-12-17');
    expect(moved.tasks).toHaveLength(1);
    expect(moved.current.schedule).toEqual(schedule);
  });

  it('creates one replacement for an active date without reopening a cancelled or completed task', async () => {
    const { view, change, work, occurrences, asset_id } = await fixture();
    const original = await view();
    const id = original.review.task!.id;
    await change({ ...original.edit, changes: { enabled: false }, confirm_task_cancel: true });
    await change({ ...(await view()).edit, changes: { enabled: true } });
    const reopened = await view();
    expect(reopened.review).toMatchObject({ can_replace: true, task: { id, state: 'cancelled' } });
    const replace = { action: 'rule.replace_task', ...reopened.ref } as const;
    await change(replace);
    await expect(change(replace)).rejects.toMatchObject(conflict);
    await occurrences.reconcileAsset(asset_id);
    const fresh = await view();
    expect(fresh.tasks).toHaveLength(1);
    expect(fresh.review.task!.id).not.toBe(id);
    expect(work.readCommitment(id)?.lifecycle_state).toBe('cancelled');
    await occurrences.completeOccurrence({ occurrence_id: fresh.tasks[0]!.id, answered_at: Date.parse('2026-12-17T12:00Z'), owner_action: true });
    const finished = await view();
    expect(finished.review.task?.state).toBe('fulfilled');
    await expect(change({ action: 'rule.replace_task', ...finished.ref })).rejects.toMatchObject(conflict);
    await expect(change({ action: 'rule.delete', ...fresh.ref, confirm_task_cancel: true })).rejects.toMatchObject(conflict);
  });
});
