import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Schedule } from '@recued/scheduler';
import type { NotificationMessage } from '@recued/notification';
import { PREAPPROVAL_LIMITS, zoneOffsetMsAt, type PreapprovalMemberOutcome } from '@recued/contracts';
import { createScheduleStore } from '../schedule-store.js';
import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { listAutoRun } from '../auto-run-handler.js';
import { createPreapprovalTriggerIngress } from '../storage/preapproval-trigger-ingress.js';
import type { WarehouseEvent } from '@recued/warehouse-events';
import { createEventTriggersStore } from '../triggers/store.js';
import { createRecipeStore } from '../recipe-store.js';
import { createDishStore } from '../dish-store.js';
import { createDishGroupStore } from '../dish-group-store.js';
import { createPreapprovalRecipeSources } from '../preapproval-recipe-sources.js';
import { createScheduler } from '../scheduler.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { createPreapprovalEnds, saidOf } from '../preapproval-ends.js';
import { stampExecuteResponseAuditRun, type ExecuteResponse } from '../types.js';
import { preapprovalHash } from '../preapproval-invocations.js';
import { createPreapprovalActivations } from '../storage/preapproval-activations.js';
import { registerPreapprovalInvalidator } from '../storage/preapproval-lifecycle.js';
import { fixtureRecipe, preparedMember, preparedPlan, repositoryFixture, decisionInput, ownerResponder } from './d-261-fixtures.js';

const databases: Database.Database[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const schedule = (): Schedule => ({
  schedule_id: 'schedule-reviewed', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
  cron_expression: '* * * * *', enabled: true, created_at: 0, last_run_at: null,
  next_run_at: 60_000, last_status: null, last_error: null,
});
const connect = (db = new Database(':memory:'), state = { now: 1_000, locked: false }, serverTimeZone?: string) => {
  databases.push(db);
  const schedules = createScheduleStore(db);
  const autoRun = createAutoRunSettingsStore(db);
  const circuits = createCircuitBreakerStore(db);
  const triggers = createEventTriggersStore(db);
  const recipes = createRecipeStore('/d261-no-bundled-recipes', db);
  const activations = createPreapprovalActivations({ db, schedules, autoRun, circuits, triggers, recipes, now: () => state.now,
    ...(serverTimeZone !== undefined ? { serverTimeZone: () => serverTimeZone } : {}) });
  const { repository, codec } = repositoryFixture(db, state, {
    validateLive: (plan, stage) => activations.validate(plan, !['prepare', 'decide'].includes(stage)),
    activate: activations.activate,
    selectOccurrence: (plan, candidate) => activations.selectOccurrence(plan, candidate.future_execution_ref,
      candidate.occurrence_key, candidate.payload_hash),
  });
  registerPreapprovalInvalidator(db, (kind, key, incarnation) => repository.invalidateDependency(kind, key, incarnation));
  const triggerIngress = createPreapprovalTriggerIngress(db, codec, () => state.now);
  return { db, state, schedules, autoRun, circuits, triggers, recipes, activations, repository, triggerIngress };
};
type Fixture = ReturnType<typeof connect>;
const planFor = (f: Fixture, owner = true, expected_revision = 1) => {
  const plan = preparedPlan();
  if (owner) plan.origin = { mode: 'owner', owner_id: 'realm', entry: 'owner_ui', credential_id: ownerResponder.key,
    entry_tool_grants: [], recipe_grant_key: null, display_name: 'You', credential_label: null,
    source: { channel: 'user', actor: 'user_self', user_id: 'realm', client_token_id: ownerResponder.key } };
  plan.request.activation = { kind: 'next_schedule', schedule_id: schedule().schedule_id, expected_revision };
  plan.request.decision_deadline = 50_000; plan.request.dispatch_deadline = 90_000;
  plan.target = f.activations.prepareTarget(plan.request);
  return plan;
};
const approve = async (f: Fixture, plan = planFor(f)) => {
  const result = await f.repository.prepare(plan, false);
  const input = await decisionInput(f.repository, result.proposal_id);
  await f.repository.decide(input, ownerResponder);
  return { ...result, plan };
};

describe('D-261 activation in actual automation stores', () => {
  it('retires a captured event before claiming it when the owner paused that deal', async () => {
    const f = connect(new Database(':memory:'));
    const trigger = f.triggers.create({ trigger_id: 'paused-deal-trigger', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      enabled: true, pattern: 'data.connection.api.hubspot.deal.business.deal.updated', created_at: 1000 });
    const plan = preparedPlan();
    plan.request.activation = { kind: 'next_trigger', trigger_id: trigger.trigger_id, expected_revision: 1 };
    plan.target = f.activations.prepareTarget(plan.request);
    const review = await approve(f, plan);
    const event: WarehouseEvent = { platform: 'connection.api.hubspot.deal', slug: 'business', entity_type: 'deal',
      event_kind: 'updated', record_id: '123', at: 1001 };
    expect(f.activations.captureTrigger(trigger, event, f.triggerIngress)).toMatchObject({ kind: 'preapproved' });
    const { candidate } = await f.triggerIngress.read(review.future_execution_ref);
    await expect(f.repository.claimRun({
      future_execution_ref: review.future_execution_ref, run_id: 'would-have-run', worker_id: 'worker-1',
      occurrence_key: candidate.event_key, occurrence_sequence: 1, payload_hash: candidate.payload_hash,
    }, () => true)).rejects.toMatchObject({ code: 'automation_deal_paused' });
    expect((await f.repository.inspect(review.proposal_id)).execution_status).toBe('cancelled');
    expect(f.triggerIngress.pending()).toEqual([]);
  });

  it('takes an event with a field left `undefined` as the same event without it, and still refuses what is no plain JSON', () => {
    // An order whose shop gave no quantity carried `quantity: undefined`, was refused, and started nothing (2026-12-24).
    const f = connect(new Database(':memory:'));
    const trigger = f.triggers.create({ trigger_id: 'unset-field-trigger', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      enabled: true, pattern: 'data.test.live.item.updated', created_at: 1_000 });
    const event = (record: Record<string, unknown>, extra: object = {}): WarehouseEvent => ({ platform: 'test', slug: 'live', entity_type: 'item',
      event_kind: 'updated', record_id: 'a', at: 1_001, record, ...extra }) as WarehouseEvent;
    const plain = f.activations.captureTrigger(trigger, event({ items: [{ name: 'Boots' }], note: null }), f.triggerIngress);
    expect(plain).toMatchObject({ kind: 'ordinary' });
    expect(f.activations.captureTrigger(trigger, event({ items: [{ name: 'Boots', quantity: undefined }], note: null, more: undefined }, { prev: undefined }),
      f.triggerIngress)).toEqual(plain);
    for (const bad of [{ when: new Date(0) }, { count: Number.NaN }, { list: [undefined] }, { act: () => undefined }]) {
      expect(() => f.activations.captureTrigger(trigger, event(bad), f.triggerIngress)).toThrow('Invalid pre-approval request.');
    }
  });

  it('retains the first event and its acceptance sequence across a real SQLite reopen and competing root claims', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'd261-trigger-')); dirs.push(dir);
    const path = join(dir, 'realm.sqlite'); const f = connect(new Database(path));
    const trigger = f.triggers.create({ trigger_id: 'event-trigger', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      enabled: true, pattern: 'data.test.live.item.updated', created_at: 1_000 });
    const event: WarehouseEvent = { platform: 'test', slug: 'live', entity_type: 'item', event_kind: 'updated', record_id: 'a', at: 1_001,
      record: { message: 'Keep the first event' } };
    const old = f.activations.captureTrigger(trigger, event, f.triggerIngress)!;
    expect(old.kind).toBe('ordinary');
    const plan = preparedPlan(); plan.request.activation = { kind: 'next_trigger', trigger_id: trigger.trigger_id, expected_revision: 1 };
    plan.target = f.activations.prepareTarget(plan.request);
    const approved = await approve(f, plan);
    expect(f.activations.captureTrigger(trigger, event, f.triggerIngress)).toBeNull();
    const next = { ...event, at: 1_002 };
    expect(f.activations.captureTrigger(trigger, next, f.triggerIngress)).toMatchObject({ kind: 'preapproved' });
    expect(f.activations.captureTrigger(trigger, { ...next, at: 1_003 }, f.triggerIngress)).toBeNull();
    f.db.close();
    const reopened = connect(new Database(path));
    const second = connect(new Database(path));
    const selected = await reopened.triggerIngress.read(approved.future_execution_ref);
    expect(selected.event).toEqual(next);
    expect(reopened.activations.captureTrigger(trigger, { ...next, at: 1_004 }, reopened.triggerIngress)).toBeNull();
    const attempts = await Promise.allSettled([reopened, second].map((reader, i) => reader.repository.claimRun({
      future_execution_ref: approved.future_execution_ref, run_id: `event-run-${i}`, worker_id: `worker-${i}`,
      occurrence_key: selected.candidate.event_key, occurrence_sequence: 1, payload_hash: selected.candidate.payload_hash,
    })));
    expect(attempts.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    const winner = attempts.find(item => item.status === 'fulfilled')!;
    if (winner.status !== 'fulfilled') throw new Error('Missing winning event claim');
    await reopened.repository.finishRun(winner.value, 'succeeded');
    reopened.activations.retire(approved.future_execution_ref);
    expect(reopened.activations.captureTrigger(trigger, next, reopened.triggerIngress)).toBeNull();
    const fresh = reopened.activations.captureTrigger(trigger, { ...next, at: 1_005 }, reopened.triggerIngress);
    // The fixture has contract origin: retirement cannot create an owner rule.
    expect(fresh).toBeNull();
    expect(reopened.db.prepare('SELECT * FROM preapproval_occurrences WHERE future_ref=?').all(approved.future_execution_ref)).toHaveLength(1);
  });
  it('bounds qualification history and unfinished polls without granting or reviving a pruned poll', async () => {
    const f = connect();
    f.recipes.save({ ...fixtureRecipe, auto_run: { interval_ms: 60_000 } }, 'core', 'inline');
    // D-319 — a timer is one dish's; this one is switched off.
    f.autoRun.setEnabled('dsh_auto', fixtureRecipe.recipe_id, false);
    const plan = preparedPlan(); plan.request.activation = { kind: 'next_auto_run', recipe_id: fixtureRecipe.recipe_id,
      publisher_id: 'core', dish_id: 'dsh_auto', expected_revision: 1 }; plan.target = f.activations.prepareTarget(plan.request);
    const approved = await approve(f, plan);
    const oldest = (await f.repository.beginAutoRunPoll(approved.future_execution_ref, 'worker')).binding;
    f.db.prepare('INSERT INTO checkpoints(key,data) VALUES(?,?)').run('old-poll-checkpoint', JSON.stringify({ run_id: oldest.run_id }));
    f.db.prepare('UPDATE preapproval_polls SET checkpoint_id=? WHERE poll_id=?').run('old-poll-checkpoint', oldest.poll_id);
    f.repository.finishPoll(oldest);
    const replaced = (await f.repository.beginAutoRunPoll(approved.future_execution_ref, 'worker')).binding;
    f.db.prepare('INSERT INTO checkpoints(key,data) VALUES(?,?)').run('replaced-checkpoint', JSON.stringify({ run_id: 'another-run' }));
    f.db.prepare('UPDATE preapproval_polls SET checkpoint_id=? WHERE poll_id=?').run('replaced-checkpoint', replaced.poll_id);
    f.repository.finishPoll(replaced);
    for (let index = 0; index < PREAPPROVAL_LIMITS.candidate_calls + 2; index++) {
      f.repository.finishPoll((await f.repository.beginAutoRunPoll(approved.future_execution_ref, 'worker')).binding);
    }
    expect(f.db.prepare("SELECT count(*) AS count FROM preapproval_polls WHERE state='finished'").get()).toEqual({ count: PREAPPROVAL_LIMITS.candidate_calls });
    expect(f.db.prepare('SELECT data FROM checkpoints WHERE key=?').get('old-poll-checkpoint')).toBeUndefined();
    expect(f.db.prepare('SELECT data FROM checkpoints WHERE key=?').get('replaced-checkpoint')).toEqual({ data: JSON.stringify({ run_id: 'another-run' }) });
    await expect(f.repository.validatePoll(oldest)).rejects.toMatchObject({ code: 'preapproval_already_claimed' });
    for (let index = 0; index < PREAPPROVAL_LIMITS.candidate_calls; index++) await f.repository.beginAutoRunPoll(approved.future_execution_ref, 'worker');
    await expect(f.repository.beginAutoRunPoll(approved.future_execution_ref, 'worker')).rejects.toMatchObject({ code: 'preapproval_limit_exceeded' });
    const inspection = await f.repository.inspect(approved.proposal_id);
    expect(inspection.execution_status).toBe('active'); expect(inspection.members.every(member => member.status === 'available')).toBe(true);
  });
  it('the real Arm status exposes a lifecycle revision and projects a reviewed next run while its legacy row is parked', async () => {
    const f = connect();
    f.recipes.save({ ...fixtureRecipe, auto_run: { interval_ms: 60_000 } }, 'core', 'inline');
    // D-319 — the timer of one dish, switched off.
    const dish = { dish_id: 'dsh_auto', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', name: '', is_default: true,
      config_overlay: {}, enabled: true, created_at: 1 };
    f.autoRun.setEnabled('dsh_auto', fixtureRecipe.recipe_id, false);
    const status = () => listAutoRun({ recipeStore: f.recipes, settingsStore: f.autoRun, circuitStore: f.circuits,
      getHandle: () => undefined, preapprovalStatus: f.activations.describeAutoRun,
      dishStore: { get: () => dish, listByRecipe: () => [dish] } }).entries[0]!;
    expect(status()).toMatchObject({ recipe_id: fixtureRecipe.recipe_id, dish_id: 'dsh_auto', enabled: false, lifecycle_revision: 1 });
    const plan = preparedPlan();
    plan.request.activation = { kind: 'next_auto_run', recipe_id: fixtureRecipe.recipe_id,
      publisher_id: 'core', dish_id: 'dsh_auto', expected_revision: status().lifecycle_revision! };
    plan.target = f.activations.prepareTarget(plan.request);
    const approved = await approve(f, plan);
    expect(f.autoRun.isEnabled('dsh_auto')).toBe(false);
    expect(status()).toMatchObject({ enabled: true, lifecycle_revision: 1, preapproval: {
      proposal_id: approved.proposal_id, future_execution_ref: approved.future_execution_ref, execution_status: 'active',
    } });
    f.repository.cancelExecution(approved.future_execution_ref);
    expect(status()).toMatchObject({ enabled: false, preapproval: { execution_status: 'cancelled' } });
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(status()).toMatchObject({ enabled: false });
    expect(status().preapproval).toBeUndefined();
  });
  it('a real activation write failure rolls back the decision, grant, challenge use and parking together', async () => {
    const f = connect(); f.schedules.set(schedule());
    const result = await f.repository.prepare(planFor(f), false);
    const decision = await decisionInput(f.repository, result.proposal_id);
    f.db.exec(`CREATE TRIGGER fail_preapproval_activation BEFORE INSERT ON preapproval_activations
      BEGIN SELECT RAISE(ABORT, 'activation failed'); END`);
    await expect(f.repository.decide(decision, ownerResponder)).rejects.toThrow('activation failed');
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(true);
    expect(f.db.prepare('SELECT * FROM preapproval_decisions').all()).toHaveLength(0);
    expect(f.db.prepare('SELECT * FROM preapproval_grants').all()).toHaveLength(0);
    f.db.exec('DROP TRIGGER fail_preapproval_activation');
    await expect(f.repository.decide(decision, ownerResponder)).resolves.toMatchObject({ decision: 'approve' });
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(false);
  });
  it('parks the actual schedule atomically; statistics retain identity, legacy enabling is refused', async () => {
    const f = connect(); f.schedules.set(schedule());
    const approved = await approve(f);
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(false);
    expect(f.activations.resolveAutomationActivation('next_schedule', schedule().schedule_id, false))
      .toMatchObject({ kind: 'preapproved', future_execution_ref: approved.future_execution_ref, due_at: 60_000 });
    f.schedules.updateRun(schedule().schedule_id, { last_status: 'skipped', last_error: null });
    expect(() => f.activations.validate(approved.plan)).not.toThrow();
    expect(() => f.schedules.updateRun(schedule().schedule_id, { enabled: true }))
      .toThrow(/Cancel it before enabling/);
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('active');
    f.repository.cancelExecution(approved.future_execution_ref);
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(true);
    expect(f.schedules.wasPreapprovalOccurrenceConsumed!(schedule().schedule_id, 'due:60000')).toBe(true);
    expect(f.schedules.get(schedule().schedule_id)?.last_run_at).toBeNull();
  });

  it('honors an explicit pause of a physically parked row and deletion/recreation never revives approval', async () => {
    const f = connect(); f.schedules.set(schedule());
    const approved = await approve(f);
    f.schedules.updateRun(schedule().schedule_id, { enabled: false });
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('invalidated');
    f.activations.retire(approved.future_execution_ref);
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(false);
    const original = approved.plan.target.incarnation;
    f.schedules.delete(schedule().schedule_id); f.schedules.set(schedule());
    const next = planFor(f);
    expect(next.target.incarnation).not.toBe(original);
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('invalidated');
  });

  it('fails a decision after an ordinary qualifying fire even when the configuration is unchanged', async () => {
    const f = connect(); f.schedules.set(schedule());
    const plan = planFor(f); const result = await f.repository.prepare(plan, false);
    const input = await decisionInput(f.repository, result.proposal_id);
    f.schedules.noteQualifyingOccurrence!(schedule().schedule_id, 'due:60000');
    await expect(f.repository.decide(input, ownerResponder)).rejects.toMatchObject({ code: 'preapproval_stale' });
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(true);
    expect(f.db.prepare('SELECT * FROM preapproval_activations').all()).toHaveLength(0);
  });

  it('⛔ an EXPIRED approved execution records a `skipped` outcome — it used to leave no trace', async () => {
    const f = connect(); f.schedules.set(schedule());
    const approved = await approve(f);
    // The schedule is parked while the activation is live — which is why neither
    // D-266 (it skips disabled rows) nor the resumed schedule (retire advances
    // `next_run_at` past the occurrence) can ever see this miss. Retirement is
    // the only place it can be recorded.
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(false);

    f.state.now = 200_000;                 // past dispatch_deadline (90_000)
    expect(f.repository.expire()).toBeGreaterThan(0);
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);

    const after = f.schedules.get(schedule().schedule_id)!;
    expect(after.last_status).toBe('skipped');
    expect(after.last_error).toBeTruthy();
    expect(after.enabled).toBe(true);      // the owner's recurring rule is restored
  });

  it('⚠ a CANCELLED execution stays silent — the owner did that themselves', async () => {
    const f = connect(); f.schedules.set(schedule());
    const approved = await approve(f);
    f.repository.cancelExecution(approved.future_execution_ref);
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    // Reporting a cancellation back to the person who cancelled it is noise, and
    // the distinction is the whole reason this is keyed on execution STATE rather
    // than on "did it run".
    expect(f.schedules.get(schedule().schedule_id)?.last_status).toBeNull();
  });

  it('the actual cron loop skips the cancelled occurrence after restoring the recurring rule', async () => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f);
    f.repository.cancelExecution(approved.future_execution_ref); f.activations.retire(approved.future_execution_ref);
    f.state.now = 60_000;
    let dispatched = 0;
    const scheduler = createScheduler({ store: f.schedules, now: () => f.state.now,
      executeDeps: { recipeStore: f.recipes } as ExecuteHandlerDeps,
      execute: async () => { dispatched++; throw new Error('Unexpected cancelled dispatch'); } });
    expect(await scheduler.tick()).toEqual([]);
    expect(dispatched).toBe(0);
  });

  it('pins saved config sources; a new default or delete/recreate of the recipe seals existing approval', async () => {
    const f = connect(); f.schedules.set(schedule()); f.recipes.save(fixtureRecipe, 'core', 'inline');
    const dishes = createDishStore(f.db); const groups = createDishGroupStore(f.db);
    const plan = planFor(f);
    const load = createPreapprovalRecipeSources({ db: f.db, recipes: f.recipes, dishes, groups,
      schedules: f.schedules, autoRun: f.autoRun, triggers: f.triggers }, { ...plan.recipe, target: plan.target });
    const source = load(plan.recipe.recipe_id, plan.recipe.publisher_id)!;
    expect(source).not.toBeNull(); plan.dependencies.push(...source.dependencies);
    const approved = await approve(f, plan);
    dishes.set({ dish_id: 'dsh_default', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      name: '', is_default: true, config_overlay: { to: 'changed@example.com' }, enabled: true, created_at: 2_000 });
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('invalidated');
    f.activations.retire(approved.future_execution_ref);
    // Restore the original material to demonstrate that invalidation is final.
    dishes.delete('dsh_default');
    f.recipes.delete(fixtureRecipe.recipe_id); f.recipes.save(fixtureRecipe, 'core', 'inline');
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('invalidated');
    expect(load(plan.recipe.recipe_id, plan.recipe.publisher_id)!.dependencies.find(pin => pin.kind === 'recipe')!.incarnation)
      .not.toBe(source.dependencies.find(pin => pin.kind === 'recipe')!.incarnation);
  });

  it('two SQLite connections select one run/occurrence and never restore while it is running', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'd261-activation-')); dirs.push(dir);
    const file = join(dir, 'realm.db'); const state = { now: 1_000, locked: false };
    const first = connect(new Database(file), state); first.db.pragma('journal_mode = WAL');
    first.schedules.set(schedule()); const second = connect(new Database(file), state);
    const approved = await approve(first); state.now = 60_000;
    const attempts = await Promise.allSettled([first, second].map((f, i) => f.repository.claimRun({
      future_execution_ref: approved.future_execution_ref, run_id: `run-${i}`, worker_id: `worker-${i}`,
      occurrence_key: 'due:60000', occurrence_sequence: 1,
    })));
    expect(attempts.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(first.db.prepare('SELECT * FROM preapproval_occurrences').all()).toHaveLength(1);
    expect(second.activations.retire(approved.future_execution_ref)).toBe(false);
    const winner = attempts.find(item => item.status === 'fulfilled')!;
    if (winner.status !== 'fulfilled') throw new Error('No winner');
    await first.repository.finishRun(winner.value, 'succeeded');
    expect(second.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(first.schedules.get(schedule().schedule_id)).toMatchObject({ enabled: true, last_run_at: 60_000 });
    expect(first.schedules.get(schedule().schedule_id)!.next_run_at).toBeGreaterThan(60_000);
  });

  const unclear = 'Recued cannot tell whether one of its actions went through, so it was stopped there.';
  it('keeps its rule parked while a call of it is on its way, then leaves it off where nobody can tell what became of that', async () => {
    const f = connect(), id = schedule().schedule_id; f.schedules.set(schedule()); const approved = await approve(f);
    f.state.now = 60_000;
    const run = await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 });
    const claim = await f.repository.claimMember(run, approved.plan.members[0]!);
    f.repository.cancelExecution(approved.future_execution_ref);
    expect(f.activations.retire(approved.future_execution_ref)).toBe(false);
    // The run is over, and its call is not.
    expect(await f.repository.finishRun(run, 'failed')).toBe('in_doubt');
    expect(f.activations.retire(approved.future_execution_ref)).toBe(false);
    expect(() => f.schedules.updateRun(id, { enabled: true })).toThrow(/Cancel it before enabling/);
    await f.repository.settleMember(claim, { status: 'in_doubt', message: 'No response', result: null });
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(f.schedules.get(id)).toMatchObject({ enabled: false, last_run_at: 60_000, last_status: 'error', last_error: unclear, consecutive_failures: 1 });
  });

  // 2027-01-01, the owner: *"fix it"*. Until then it stayed tied to that run for good.
  it.each([['which was on', {}, true], ['which was off', { enabled: false }, false],
    ['which they paused meanwhile', {}, false], ['which is for one time', { mode: 'one_shot', run_at: 60_000 }, false],
  ] as const)('leaves a schedule %s to its owner after a run that nobody can tell the end of', async (what, more, left_off) => {
    const f = connect(), id = schedule().schedule_id; f.schedules.set({ ...schedule(), ...more }); const approved = await approve(f);
    f.state.now = 60_000;
    const run = await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 });
    if (what === 'which they paused meanwhile') f.schedules.updateRun(id, { enabled: false });
    const before = (await f.repository.inspect(approved.proposal_id)).status_reason;
    await f.repository.finishRun(run, 'in_doubt');
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(f.schedules.get(id)).toMatchObject({ enabled: false, last_status: 'error', last_error: unclear, ...(left_off ? { consecutive_failures: 1 } : {}) });
    expect(f.activations.describeSchedule(id)).toEqual({ enabled: false, lifecycle_revision: expect.any(Number) });
    f.schedules.updateRun(id, { enabled: true });
    expect(f.activations.resolveAutomationActivation('next_schedule', id, true)).toEqual({ kind: 'ordinary' });
    f.schedules.updateRun(id, { enabled: false });
    if (left_off) {
      const next = planFor(f, true, f.activations.describeSchedule(id)!.lifecycle_revision);
      Object.assign(next.request, { decision_deadline: 100_000, dispatch_deadline: 150_000 });
      await approve(f, next);
      expect(f.activations.describeSchedule(id)).toMatchObject({ enabled: true, preapproval: { execution_status: 'active' } });
    }
    // What its page says of the run is not changed by what they do with the schedule.
    const page = await f.repository.inspect(approved.proposal_id);
    expect(page).toMatchObject({ execution_status: 'in_doubt', status_reason: before });
    expect(page.automation_left_off).toBe(left_off || undefined);
  });

  // How each end is told: `d-261-service.test.ts`. Here, what stands only in the run's own answer, or in what it threw.
  const inAdvance = 'You approved this run in advance.';
  const need = { kind: 'switch', pack_slug: 'billing', label: 'Billing' };
  it.each<[string, 'failed' | 'succeeded', Partial<ExecuteResponse> | Error, { title: string; text: string; link?: string } | undefined]>([
    ['what to put right, with its link', 'failed', { errors: [{ code: 'PACK_OP_OFF', message: 'Billing is off.' }], run_needs: [need] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} Billing is off. Billing runs a program on your server that is switched off for you: turn it on under Self (you) on its Access tab.`,
        link: '#packs/billing' }],
    ['that it can go on in Chat', 'failed', { errors: [{ code: 'RECIPE_HAND_OFF', message: 'The form has a new field.' }] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} The form has a new field. Open it to carry on in Chat.`, link: expect.stringContaining('run-1') as never }],
    ['what broke off before it could answer', 'failed', new Error('The recipe is not installed.'),
      { title: 'Reviewed mail failed', text: `${inAdvance} The recipe is not installed.` }],
    ['that every item was refused', 'succeeded', { steps: [{ foreach: { items: 2, failed: 2 } }] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} This run attempted items and every one was refused.` }],
    ['which files it did not save', 'succeeded', { steps: [{ foreach: { items: 3, failed: 1, files_unsaved: 1 } }] } as never,
      { title: 'Reviewed mail did not save every file', text: 'One file could not be saved. The run says which and why.', link: '#logs/run-1' }],
    ['nothing when it worked', 'succeeded', { steps: [{ foreach: { items: 3, failed: 1 } }] } as never, undefined],
    ['nothing of a check of the recipe\'s own, which the recipe can tell', 'failed', { errors: [{ code: 'RECIPE_FAIL_ON_TRIGGERED', message: 'No invoice is open.' }] } as never, undefined],
    ['that the limit on AI calls was reached, which the recipe can\'t tell', 'failed', { errors: [{ code: 'AI_SCHEDULE_CALL_LIMIT_REACHED', message: 'This schedule\'s AI calls for today are used up.' }] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} This schedule's AI calls for today are used up.` }],
    // ⛔ An email it asked for on its way is no action of the plan: only the answer tells of it.
    ['that an email was refused, without the mail server\'s words', 'failed', { errors: [{ code: 'MAIL_SEND_RECIPIENT_INVALID', message: '550 <alex@example.com>' }] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} An email could not be sent. The run says which and why.` }],
    ['that its emails are paused, which is not a refusal', 'succeeded', { steps: [{ foreach: { items: 2, failed: 2, mail_paused: 2 } }] } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} Email skipped. Automated email is paused for the recipients in Contacts.` }],
    ['that the restart stopped it', 'failed', { errors: [{ code: 'run_killed', message: 'The run was stopped.' }], run_terminated: 'killed' } as never,
      { title: 'Reviewed mail failed', text: `${inAdvance} The run was stopped before it finished.` }],
    ['that the restart stopped it before it could answer', 'failed', Object.assign(new Error('The run was stopped.'), { code: 'run_killed' }),
      { title: 'Reviewed mail failed', text: `${inAdvance} The run was stopped.` }],
  ])('a run approved in advance tells the owner %s, once and not while the server stops', async (_what, state, answer, message) => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f);
    f.state.now = 60_000;
    const run = await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run-1', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 });
    const told: NotificationMessage[] = [];
    let stopping = true;
    const ends = createPreapprovalEnds({ db: f.db, repository: f.repository, isStopping: () => stopping,
      notify: async (sent) => { told.push(sent); } });
    expect(await ends.tell(approved.future_execution_ref), 'it still runs').toBe(true);
    await f.repository.finishRun(run, state, saidOf(answer instanceof Error ? { thrown: answer }
      : stampExecuteResponseAuditRun({ success: state === 'succeeded', errors: [], steps: [], ...answer } as unknown as ExecuteResponse, 'run-1'), [], stopping));
    expect(await ends.tell(approved.future_execution_ref), 'left for the next start').toBe(message === undefined);
    expect(told).toEqual([]);
    // Sealed until then: it can quote what a service answered. Looked for by its field names, quotes included: a bare word can turn
    // up by chance in the random letters or the two times of sealed text, as "550" did on 2027-01-01.
    const kept = () => f.db.prepare("SELECT payload_json FROM preapproval_outbox WHERE event_id LIKE '%:end'").pluck().get() as string;
    expect(kept()).not.toMatch(/"(?:reason|no_news)"/u);
    stopping = false;
    for (let n = 0; n < 2; n += 1) expect(await ends.tell(approved.future_execution_ref)).toBe(true);
    expect(kept(), 'and then erased').toBe('{}');
    expect(told).toEqual(message === undefined ? [] : [{ title: message.title, text: message.text,
      link_url: message.link ?? `#approvals/preapproval/${approved.proposal_id}` }]);
  });

  it.each([['one it had asked for was done', 'run-1', 'succeeded', 'was only partly done'], ['one it had asked for waits still', 'run-1', 'awaiting_approval', 'failed'],
    ['one was done in another run', 'run-2', 'succeeded', 'failed']] as const)('says whether anything was done, of the actions that the yes did not cover: %s', async (_what, run_id, status, how) => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f), told: NotificationMessage[] = [];
    f.state.now = 60_000;
    await f.repository.finishRun(await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run-1', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 }), 'failed');
    await createPreapprovalEnds({ db: f.db, repository: f.repository, asked: { list: async () => [{ run_id, status }] as never }, isStopping: () => false,
      notify: async (sent) => { told.push(sent); } }).tell(approved.future_execution_ref);
    expect(told.map(({ title }) => title)).toEqual([`Reviewed mail ${how}`]);
  });

  it('leaves a run to its automation once that has told them, unless the server stops meanwhile, when its message can be lost', async () => {
    for (const stopping of [false, true]) {
      const f = connect(); f.schedules.set(schedule()); const approved = await approve(f), told: NotificationMessage[] = [];
      f.state.now = 60_000;
      const run = await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
        run_id: 'run-1', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 });
      await f.repository.finishRun(run, 'failed');
      let stops = stopping;
      const ends = createPreapprovalEnds({ db: f.db, repository: f.repository, isStopping: () => stops, notify: async (sent) => { told.push(sent); } });
      ends.told('another-run'); ends.told(undefined); ends.told('run-1');
      stops = false;
      expect(await ends.tell(approved.future_execution_ref)).toBe(true);
      expect(told).toHaveLength(stopping ? 1 : 0);
    }
  });

  it('leaves the message for the next start when the server begins to stop while it is made', async () => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f), told: NotificationMessage[] = [];
    f.state.now = 60_000;
    await f.repository.finishRun(await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run-1', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 }), 'failed');
    let stops = false;
    const inspect: typeof f.repository.inspect = async (...args) => { const read = await f.repository.inspect(...args); stops = true; return read; };
    const ends = createPreapprovalEnds({ db: f.db, repository: Object.assign(Object.create(f.repository) as typeof f.repository, { inspect }),
      isStopping: () => stops, notify: async (sent) => { told.push(sent); } });
    expect([await ends.tell(approved.future_execution_ref), told]).toEqual([false, []]);
    await createPreapprovalEnds({ db: f.db, repository: f.repository, isStopping: () => false, notify: async (sent) => { told.push(sent); } })
      .tell(approved.future_execution_ref);
    expect(told).toHaveLength(1);
  });

  // ⛔ A mail server's answer may name who the email was for.
  it.each([['an action', 'The invoice is closed.'], ['an email', 'An email could not be sent. The run says which and why.']] as const)(
    'quotes the approval\'s own record where the run said nothing itself: %s', async (what, why) => {
    const f = connect(); f.schedules.set(schedule()); const told: NotificationMessage[] = [], plan = planFor(f);
    plan.members = [preparedMember(what === 'an email' ? {} : { op_id: 'test/crm.invoice.update', ingredient_slug: 'test-crm', family: 'http' })];
    const approved = await approve(f, plan);
    f.state.now = 60_000;
    const run = await f.repository.claimRun({ future_execution_ref: approved.future_execution_ref,
      run_id: 'run-1', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1 });
    await f.repository.settleMember(await f.repository.claimMember(run, approved.plan.members[0]!), { status: 'failed', message: 'The invoice is closed.', result: null });
    await f.repository.finishRun(run, 'failed');
    await createPreapprovalEnds({ db: f.db, repository: f.repository, isStopping: () => false, notify: async (sent) => { told.push(sent); } })
      .tell(approved.future_execution_ref);
    expect(told.map(({ text }) => text)).toEqual([`${inAdvance} ${why}`]);
  });

  // The list has each action that failed, and a step that called another recipe before what failed there.
  it.each([
    ['an email in a recipe that it calls', [['test/recipe.run', "Local recipe 'reminder' failed: 550 <alex@example.com>"], ['core.mail.send', '550 <alex@example.com>']], 'STEP_FAILED',
      { reason: 'An email could not be sent. The run says which and why.', no_news: false }],
    ['the first action, though a check of the recipe\'s own stopped the run after it',
      [['test/crm.invoice.update', 'The invoice is closed.'], ['test/crm.customer.update', 'The customer is gone.']], 'RECIPE_GUARD_TRIGGERED',
      { reason: 'The invoice is closed.', no_news: false }],
    ['the check alone, which the recipe can tell', [], 'RECIPE_GUARD_TRIGGERED', { reason: 'No invoice is open.', no_news: true }],
  ] as const)('of what failed in a run it keeps %s', (_what, failed, code, said) => {
    expect(saidOf({ success: false, errors: [{ code, message: 'No invoice is open.' }], steps: [] } as unknown as ExecuteResponse,
      failed.map(([op_id, status_message]) => ({ op_id, status_message, status: 'failed' }) as PreapprovalMemberOutcome), false)).toMatchObject(said);
  });

  it('same-run retries retain the exact event payload identity', async () => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f);
    f.state.now = 60_000;
    const candidate = { future_execution_ref: approved.future_execution_ref,
      run_id: 'run', worker_id: 'worker', occurrence_key: 'due:60000', occurrence_sequence: 1,
      payload_hash: preapprovalHash({ event: 'first' }) };
    const binding = await f.repository.claimRun(candidate);
    expect(await f.repository.claimRun(candidate)).toEqual(binding);
    await expect(f.repository.claimRun({ ...candidate, payload_hash: preapprovalHash({ event: 'different' }) }))
      .rejects.toMatchObject({ code: 'preapproval_stale' });
    expect(f.db.prepare('SELECT * FROM preapproval_occurrences').all()).toHaveLength(1);
  });

  it('an external contract never falls back to the owner/system recurring rule', async () => {
    const f = connect(); f.schedules.set(schedule()); const approved = await approve(f, planFor(f, false));
    f.repository.cancelExecution(approved.future_execution_ref); f.activations.retire(approved.future_execution_ref);
    expect(f.schedules.get(schedule().schedule_id)?.enabled).toBe(false);
  });

  it('one-shot approval creates only a disabled schedule and its deletion invalidates the grant', async () => {
    const f = connect(); const plan = preparedPlan();
    plan.target = f.activations.prepareTarget(plan.request);
    expect(f.schedules.list()).toHaveLength(0);
    const approved = await approve(f, plan);
    expect(f.schedules.get(plan.target.key)).toMatchObject({ enabled: false, mode: 'one_shot', run_at: 10_000 });
    f.schedules.delete(plan.target.key);
    expect((await f.repository.inspect(approved.proposal_id)).execution_status).toBe('invalidated');
  });

  it('trigger edits and auto-run pause/circuit changes reach the same lifecycle coordinator', async () => {
    const f = connect();
    f.triggers.create({ trigger_id: 'trigger', recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      enabled: true, pattern: 'data.file.received', created_at: 1_000, filter: { kind: 'pdf' } });
    const triggerPlan = preparedPlan(); triggerPlan.request.activation = { kind: 'next_trigger', trigger_id: 'trigger', expected_revision: 1 };
    triggerPlan.target = f.activations.prepareTarget(triggerPlan.request);
    const triggerApproval = await approve(f, triggerPlan);
    expect(f.triggers.get('trigger')?.enabled).toBe(false);
    f.triggers.update('trigger', { last_error: 'stats only' });
    expect((await f.repository.inspect(triggerApproval.proposal_id)).execution_status).toBe('active');
    f.triggers.update('trigger', { pattern: 'data.mail.received' });
    expect((await f.repository.inspect(triggerApproval.proposal_id)).execution_status).toBe('invalidated');

    f.recipes.save({ ...fixtureRecipe, auto_run: { interval_ms: 60_000 } }, 'core', 'inline');
    f.autoRun.setEnabled('dsh_auto', fixtureRecipe.recipe_id, true);
    const autoPlan = preparedPlan(); autoPlan.request.activation = { kind: 'next_auto_run', recipe_id: fixtureRecipe.recipe_id,
      publisher_id: 'core', dish_id: 'dsh_auto', expected_revision: 1 }; autoPlan.target = f.activations.prepareTarget(autoPlan.request);
    const autoApproval = await approve(f, autoPlan);
    expect(f.autoRun.isEnabled('dsh_auto')).toBe(false);
    f.circuits.set({ dish_id: 'dsh_auto', recipe_id: fixtureRecipe.recipe_id, consecutive_failures: 3, auto_disabled: true });
    expect((await f.repository.inspect(autoApproval.proposal_id)).execution_status).toBe('invalidated');
    f.activations.retire(autoApproval.future_execution_ref);
    expect(f.autoRun.isEnabled('dsh_auto')).toBe(false);
  });
});

/** D-269 — an approved schedule's run is read in the schedule's zone, as the
 *  scheduler fires it. Read host-local, a Hong Kong 07:00 approved ahead on a
 *  UTC host fell due at 15:00 (the driver fires it then), and its resumed
 *  schedule named the host's 07:00 as the next run. Written in a zone whose offset differs from
 *  this machine's, so each case can tell the two apart wherever it runs. */
describe("D-269 — an approved schedule's run is read in its zone", () => {
  const MIN = 60_000;
  const JUNE = Date.UTC(2026, 5, 10);
  const hostOffset = (ms: number): number => -new Date(ms).getTimezoneOffset() * MIN;
  const ZONE = zoneOffsetMsAt(JUNE, 'Asia/Hong_Kong') !== hostOffset(JUNE) ? 'Asia/Hong_Kong' : 'America/New_York';
  /** A wall-clock time in June 2026 in `ZONE`, as Unix ms (no DST change near). */
  const inZone = (day: number, hour: number, minute = 0): number => {
    const naive = Date.UTC(2026, 5, day, hour, minute);
    return naive - zoneOffsetMsAt(naive, ZONE);
  };
  const daily = (over: Partial<Schedule> = {}): Schedule => ({
    ...schedule(), cron_expression: '0 7 * * *', next_run_at: inZone(10, 7), ...over,
  });
  /** Reviewed at 05:00 in the zone: decided by 05:30, dispatched by 08:00. */
  const planAt = (f: Fixture) => {
    f.state.now = inZone(10, 5);
    const plan = planFor(f);
    plan.request.decision_deadline = inZone(10, 5, 30);
    plan.request.dispatch_deadline = inZone(10, 8);
    plan.target = f.activations.prepareTarget(plan.request);
    return plan;
  };

  it("⛔ the run approved ahead is due at 07:00 in the schedule's own zone", () => {
    const f = connect(); f.schedules.set(daily({ time_zone: ZONE }));
    expect(planAt(f).target.due_at).toBe(inZone(10, 7));
  });

  it("⛔ a row from before D-269 reads the server's declared zone", () => {
    const f = connect(undefined, undefined, ZONE); f.schedules.set(daily());
    expect(planAt(f).target.due_at).toBe(inZone(10, 7));
  });

  it("⛔ when the approval ends, the schedule's next run is the next 07:00 in its zone", async () => {
    const f = connect(); f.schedules.set(daily({ time_zone: ZONE }));
    const approved = await approve(f, planAt(f));
    f.repository.cancelExecution(approved.future_execution_ref);
    expect(f.activations.retire(approved.future_execution_ref)).toBe(true);
    expect(f.schedules.get(schedule().schedule_id)?.next_run_at).toBe(inZone(11, 7));
  });
});
