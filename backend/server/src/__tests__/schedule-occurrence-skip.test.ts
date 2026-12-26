import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchedulePauseChange, ScheduleSkipChange } from '@recued/contracts';
import { buildMissedRunReport, type Schedule } from '@recued/scheduler';
import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../auto-run-scheduler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import {
  changeSchedulePause, changeScheduleSkip, createSchedule, listSchedules, makeScheduleHandlers,
  previewSchedulePause, previewScheduleSkip, previewScheduleTiming, previewWorkingDaySchedule, updateSchedule, type ScheduleHandlerDeps,
} from '../schedule-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { reviewWorkingDayCalendar, saveWorkingDayCalendar } from '../schedule-closure-calendars.js';
import { createScheduler } from '../scheduler.js';
import { createPreapprovalActivations } from '../storage/preapproval-activations.js';
import { registerPreapprovalInvalidator } from '../storage/preapproval-lifecycle.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { decisionInput, fixtureRecipe, ownerResponder, preparedPlan, repositoryFixture } from './d-261-fixtures.js';
import type { WsClient } from '../ws-server.js';

const week = 7 * 86_400_000;
const friday = Date.parse('2030-01-04T09:00:00Z');
const id = 'weekly-report';
const databases: Database.Database[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const recurring = (patch: Partial<Schedule> = {}): Schedule => ({
  schedule_id: id, recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', mode: 'recurring',
  time_zone: 'UTC', cron_expression: '0 9 * * 5', enabled: true, created_at: friday - 2 * week,
  last_run_at: friday - week, next_run_at: friday, last_status: 'success', last_error: null,
  missed_policy: 'catch_up', ...patch,
});

const connect = (file = ':memory:', clock = { now: friday - 86_400_000, locked: false }) => {
  const db = new Database(file);
  databases.push(db);
  const store = createScheduleStore(db);
  const recipes = createRecipeStore('/no-bundled-recipes', db);
  recipes.save(fixtureRecipe, 'core', 'inline');
  const deps: ScheduleHandlerDeps = { store, instanceId: 'skip-fixture', now: () => clock.now };
  const view = () => listSchedules(deps, {}).schedules.find(row => row.schedule_id === id)!;
  const preview = () => previewScheduleSkip(deps, { schedule_id: id });
  const skipRequest = (plan = preview()): ScheduleSkipChange => ({
    action: 'skip', schedule_id: id, run_at: plan.run_at, expected_revision: plan.revision,
  });
  const undoRequest = (): ScheduleSkipChange => {
    const pending = view().occurrence_skip!.pending!;
    return { action: 'undo', schedule_id: id, run_at: pending.run_at, expected_revision: pending.undo_revision };
  };
  const change = (request: ScheduleSkipChange) => changeScheduleSkip(deps, request).schedule;
  const execute = vi.fn(async () => ({
    recipe_id: fixtureRecipe.recipe_id, recipe_hash: 'fixture', success: true,
    output: { render: [], sidebar: [] }, steps: [], errors: [], duration_ms: 0,
  }));
  const scheduler = createScheduler({ store, now: () => clock.now, execute, executeDeps: {
    recipeStore: recipes, executorConfig: { manifests: createManifestRegistry('/no-bundled-manifests'), vault: {} },
    baseVault: {}, instanceId: 'skip-fixture',
  } });
  return { db, store, recipes, deps, view, preview, skipRequest, undoRequest, change, clock, scheduler, execute };
};

const reviewedSchedule = (f: ReturnType<typeof connect>) => {
  const active = createPreapprovalActivations({ db: f.db, schedules: f.store, recipes: f.recipes,
    autoRun: createAutoRunSettingsStore(f.db), circuits: createCircuitBreakerStore(f.db),
    triggers: createEventTriggersStore(f.db), now: () => f.clock.now });
  const { repository } = repositoryFixture(f.db, f.clock, {
    validateLive: (plan, stage) => active.validate(plan, !['prepare', 'decide'].includes(stage)), activate: active.activate,
  });
  registerPreapprovalInvalidator(f.db, (kind, key, incarnation) => repository.invalidateDependency(kind, key, incarnation));
  f.deps.preapprovalStatus = active.describeSchedule;
  f.deps.releaseSkipReview = ref => active.releaseScheduleReview(ref, (futureRef, reason) => repository.cancelExecution(futureRef, reason));
  const review = async (at: number) => {
    const plan = preparedPlan();
    plan.origin = { mode: 'owner', owner_id: 'realm', entry: 'owner_ui', credential_id: ownerResponder.key,
      entry_tool_grants: [], recipe_grant_key: null, display_name: 'You', credential_label: null,
      source: { channel: 'user', actor: 'user_self', user_id: 'realm', client_token_id: ownerResponder.key } };
    plan.request.activation = { kind: 'next_schedule', schedule_id: id, expected_revision: f.view().lifecycle_revision! };
    plan.request.decision_deadline = f.clock.now + 60_000;
    plan.request.dispatch_deadline = at + 3_600_000;
    plan.target = active.prepareTarget(plan.request);
    expect(plan.target.due_at).toBe(at);
    const prepared = await repository.prepare(plan, false);
    await repository.decide(await decisionInput(repository, prepared.proposal_id), ownerResponder);
    return prepared.proposal_id;
  };
  return { repository, review };
};

describe('owner skips on recurring recipe schedules', () => {
  it('reopens after the skipped Friday, omits catch-up and fires the following Friday exactly once', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'recued-recipe-skip-')); folders.push(folder);
    const file = join(folder, 'realm.sqlite');
    const before = connect(file);
    before.store.set(recurring());
    expect(before.preview()).toMatchObject({ run_at: friday, following_run_at: friday + week, time_zone: 'UTC' });
    const request = before.skipRequest();
    expect(before.change(request)).toMatchObject({ enabled: true, next_run_at: friday + week,
      last_run_at: friday - week, occurrence_skip: { can_skip: false, pending: { run_at: friday } } });
    before.db.close();

    const reopened = connect(file, { now: friday + 10 * 60_000, locked: false });
    expect(await reopened.scheduler.tick()).toEqual([]);
    expect(reopened.execute).not.toHaveBeenCalled();
    expect(reopened.view()).toMatchObject({ last_run_at: friday - week, next_run_at: friday + week,
      occurrence_skip: { last_skipped_at: friday, can_skip: true } });
    expect(reopened.change(request).occurrence_skip?.pending).toBeUndefined();
    reopened.clock.now = friday + week;
    const results = await Promise.all([reopened.scheduler.tick(), reopened.scheduler.tick()]);
    expect(results.flat()).toEqual([id]);
    expect(reopened.execute).toHaveBeenCalledTimes(1);
    expect(reopened.view().last_run_at).toBe(friday + week);
  });

  it('rejects a stale preview and restores the same future slot on an idempotent undo', async () => {
    const f = connect();
    f.store.set(recurring());
    const stale = f.skipRequest();
    updateSchedule(f.deps, id, { cron_expression: '15 9 * * 5' });
    expect(() => f.change(stale)).toThrow(/schedule or its review changed/i);
    expect(f.view().occurrence_skip?.pending).toBeUndefined();
    const request = f.skipRequest();
    const skipped = f.change(request);
    expect(f.change(request)).toEqual(skipped);
    const undo = f.undoRequest();
    const restored = f.change(undo);
    expect(restored.next_run_at).toBe(friday + 15 * 60_000);
    expect(restored.occurrence_skip).toEqual({ can_skip: true });
    expect(f.change(undo)).toEqual(restored);
    expect(() => f.change(request)).toThrow(/schedule or its review changed/i);
    f.clock.now = restored.next_run_at!;
    expect(await f.scheduler.tick()).toEqual([id]);
    const handlers = makeScheduleHandlers(f.deps)!.handlers;
    await expect(handlers['schedules.skip.preview']({ schedule_id: id }, {} as WsClient)).rejects.toThrow(/paired owner webclient/i);
    await expect(handlers['schedules.skip.change'](request, {} as WsClient)).rejects.toThrow(/paired owner webclient/i);
  });

  it('excludes the two copies of an owner-skipped fixed-time DST slot from regular execution and catch-up', async () => {
    const first = Date.parse('2026-11-01T05:59:00Z');
    const later = Date.parse('2026-11-02T06:59:00Z');
    const f = connect(':memory:', { now: first - 86_400_000 + 3_600_000, locked: false });
    f.store.set(recurring({ time_zone: 'America/New_York', cron_expression: '59 1 * * *',
      last_run_at: first - 86_400_000, next_run_at: first }));
    const plan = f.preview();
    expect(plan).toMatchObject({ run_at: first, following_run_at: later });
    f.change(f.skipRequest(plan));
    for (const instant of [first, first + 3_600_000, first + 3_900_000]) {
      f.clock.now = instant;
      expect(await f.scheduler.tick()).toEqual([]);
    }
    f.clock.now = later;
    expect(await f.scheduler.tick()).toEqual([id]);
    expect(f.execute).toHaveBeenCalledTimes(1);
  });

  it('keeps earlier missed occurrences eligible while removing the marked Friday from the wake report', () => {
    const f = connect();
    f.store.set(recurring({ last_run_at: friday - 3 * week, missed_policy: 'ask' }));
    const request = f.skipRequest();
    f.change(request);
    f.clock.now = friday + 3_600_000;
    const report = buildMissedRunReport(f.store.list(), f.clock.now);
    expect(report.entries).toMatchObject([{ run_schedule_id: id, missed_cycles: 1 }]);
    expect(() => f.change({ action: 'undo', schedule_id: id, run_at: friday, expected_revision: request.expected_revision }))
      .toThrow(/already due/);
  });

  it('retires the reviewed occurrence with the skip and restores an ordinary slot on undo', async () => {
    const f = connect();
    f.store.set(recurring());
    const { repository, review } = reviewedSchedule(f);
    const oldPreview = f.skipRequest();
    const firstApproval = await review(friday);
    expect(() => f.change(oldPreview)).toThrow(/review changed/i);
    const preview = f.preview();
    expect(preview.reviewed_run_at).toBe(friday);
    const write = f.skipRequest(preview);
    f.db.exec("CREATE TRIGGER refuse_skip BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT, 'write refused'); END");
    expect(() => f.change(write)).toThrow('write refused');
    expect((await repository.inspect(firstApproval)).execution_status).toBe('active');
    f.db.exec('DROP TRIGGER refuse_skip');
    f.change(write);
    expect((await repository.inspect(firstApproval)).execution_status).toBe('cancelled');
    expect(f.store.get(id)?.enabled).toBe(true);

    const followingApproval = await review(friday + week);
    expect(f.view().occurrence_skip?.pending?.reviewed_run_at).toBe(friday + week);
    f.change(f.undoRequest());
    expect((await repository.inspect(followingApproval)).execution_status).toBe('cancelled');
    expect(f.view().next_run_at).toBe(friday);
    f.clock.now = friday;
    expect(await f.scheduler.tick()).toEqual([id]);
    expect(f.execute).toHaveBeenCalledTimes(1);
  });
});

describe('timed pauses on recurring recipe schedules', () => {
  const applyPause = (f: ReturnType<typeof connect>, until_at: number) => {
    const plan = previewSchedulePause(f.deps, { schedule_id: id, until_at });
    const request = { schedule_id: id, until_at, expected_revision: plan.revision };
    return { plan, request, saved: changeSchedulePause(f.deps, request).schedule };
  };

  it('keeps Friday and Monday skipped across a restart, then runs Tuesday and can catch up a later miss', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'recued-recipe-pause-')); folders.push(folder);
    const file = join(folder, 'realm.sqlite');
    const lastRun = Date.parse('2030-01-03T17:00:00Z');
    const mondayMorning = Date.parse('2030-01-07T17:00:00Z');
    const mondayNoon = Date.parse('2030-01-07T20:00:00Z');
    const tuesday = Date.parse('2030-01-08T17:00:00Z');
    const before = connect(file, { now: Date.parse('2030-01-04T16:00:00Z'), locked: false });
    before.store.set(recurring({ cron_expression: '0 9 * * 1-5', time_zone: 'America/Los_Angeles', last_run_at: lastRun }));
    const { saved, request, plan } = applyPause(before, mondayNoon);
    expect(plan).toMatchObject({ first_run_at: tuesday, time_zone: 'America/Los_Angeles' });
    expect(saved).toMatchObject({ enabled: false, last_run_at: lastRun, next_run_at: tuesday,
      timed_pause: { pending: { until_at: mondayNoon, first_run_at: tuesday } } });
    before.db.close();

    const f = connect(file, { now: mondayMorning, locked: false });
    expect(changeSchedulePause(f.deps, request).schedule).toEqual(saved);
    expect(await f.scheduler.tick()).toEqual([]);
    f.clock.now = mondayNoon;
    expect(await f.scheduler.tick()).toEqual([]);
    expect(f.view()).toMatchObject({ enabled: true, last_run_at: lastRun, next_run_at: tuesday });
    expect(f.view().timed_pause?.pending).toBeUndefined();
    expect(f.execute).not.toHaveBeenCalled();
    f.clock.now = tuesday;
    const concurrent = await Promise.all([f.scheduler.tick(), f.scheduler.tick()]);
    expect(concurrent.flat()).toEqual([id]);
    // Wednesday at 10am is a real missed run after the pause ended.
    f.clock.now = tuesday + 25 * 3_600_000;
    expect(await f.scheduler.tick()).toEqual([id]);
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

  it('confirms the exact pause revision, and resuming early preserves the skipped portion', async () => {
    const f = connect();
    f.store.set(recurring());
    const until = friday + 3 * week;
    const stale = previewSchedulePause(f.deps, { schedule_id: id, until_at: until });
    updateSchedule(f.deps, id, { cron_expression: '15 9 * * 5' });
    expect(() => changeSchedulePause(f.deps, { ...stale, expected_revision: stale.revision }))
      .toThrow(/preview the pause again/i);
    const { request } = applyPause(f, until);
    const handlers = makeScheduleHandlers(f.deps)!.handlers;
    await expect(handlers['schedules.pause.preview']({ schedule_id: id, until_at: until }, {} as WsClient))
      .rejects.toMatchObject({ code: 'forbidden' });
    await expect(handlers['schedules.pause.change'](request, {} as WsClient))
      .rejects.toMatchObject({ code: 'forbidden' });

    f.clock.now = friday + 3_600_000;
    const resume: SchedulePauseChange = { schedule_id: id, until_at: null,
      expected_revision: f.view().timed_pause!.pending!.resume_revision };
    const resumed = changeSchedulePause(f.deps, resume).schedule;
    expect(resumed).toMatchObject({ enabled: true, next_run_at: friday + week + 15 * 60_000 });
    expect(changeSchedulePause(f.deps, resume).schedule).toEqual(resumed);
    expect(await f.scheduler.tick()).toEqual([]);
    expect(() => changeSchedulePause(f.deps, request)).toThrow(/preview the pause again/i);
    f.clock.now = resumed.next_run_at!;
    expect(await f.scheduler.tick()).toEqual([id]);
  });

  it('skips a repeated fixed-time minute when its earlier copy fell within the pause', async () => {
    const first = Date.parse('2026-11-01T05:30:00Z');
    const f = connect(':memory:', { now: first - 3_600_000, locked: false });
    f.store.set(recurring({ time_zone: 'America/New_York', cron_expression: '30 1 * * *', last_run_at: first - 86_400_000 }));
    const { plan } = applyPause(f, first + 45 * 60_000);
    expect(plan.first_run_at).toBe(Date.parse('2026-11-02T06:30:00Z'));
    for (const at of [first, first + 3_600_000, first + 4_000_000]) {
      f.clock.now = at;
      expect(await f.scheduler.tick()).toEqual([]);
    }
    f.clock.now = plan.first_run_at;
    expect(await f.scheduler.tick()).toEqual([id]);
  });

  it('ends the reviewed run only when the pause commits, and blocks a new review during the pause', async () => {
    const f = connect();
    f.store.set(recurring());
    const { repository, review } = reviewedSchedule(f);
    const approval = await review(friday);
    const until = friday + 3_600_000;
    const plan = previewSchedulePause(f.deps, { schedule_id: id, until_at: until });
    expect(plan.reviewed_run_at).toBe(friday);
    const request = { schedule_id: id, until_at: until, expected_revision: plan.revision };
    f.db.exec("CREATE TRIGGER refuse_pause BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT, 'write refused'); END");
    expect(() => changeSchedulePause(f.deps, request)).toThrow('write refused');
    expect((await repository.inspect(approval)).execution_status).toBe('active');
    f.db.exec('DROP TRIGGER refuse_pause');
    changeSchedulePause(f.deps, request);
    expect((await repository.inspect(approval)).execution_status).toBe('cancelled');
    await expect(review(friday + week)).rejects.toThrow(/resume this schedule/i);
    f.clock.now = friday;
    expect(await f.scheduler.tick()).toEqual([]);
  });
});

describe('working-day recipe schedules', () => {
  const zone = 'America/Los_Angeles';
  const cron = '0 9 LW * *';
  const closed = ['2026-05-29'];
  const mayRun = Date.parse('2026-05-28T16:00:00Z');
  const juneRun = Date.parse('2026-06-30T16:00:00Z');
  const julyRun = Date.parse('2026-07-31T16:00:00Z');
  const mayStart = Date.parse('2026-05-01T00:00:00Z');

  const calendarId = '10574b65-b0f9-4fa2-b0e0-65df33c5569c';
  const saveCalendar = (f: ReturnType<typeof connect>, expected_revision: number, closed_dates: string[]) => {
    const draft = { calendar_id: calendarId, name: 'Office closures', expected_revision, closed_dates };
    return saveWorkingDayCalendar(f.deps, { ...draft, review_id: reviewWorkingDayCalendar(f.deps, draft).review_id }).calendar;
  };
  const linkedSchedule = (f: ReturnType<typeof connect>, revision: number) => createSchedule(f.deps, {
    recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', cron_expression: cron,
    working_day_calendar: { calendar_id: calendarId, revision },
  }).schedule;

  it('reviews the current linked schedules and saves the calendar and new run times atomically', () => {
    const f = connect(':memory:', { now: mayStart, locked: false });
    f.deps.serverTimeZone = () => zone;
    const calendar = saveCalendar(f, 0, []);
    const first = linkedSchedule(f, calendar.revision);
    const unlinked = createSchedule(f.deps, {
      recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', cron_expression: cron,
    }).schedule;
    const draft = { calendar_id: calendarId, name: 'Office closures', expected_revision: calendar.revision, closed_dates: closed };
    const stale = reviewWorkingDayCalendar(f.deps, draft);
    const second = linkedSchedule(f, calendar.revision);
    expect(() => saveWorkingDayCalendar(f.deps, { ...draft, review_id: stale.review_id }))
      .toThrow(/schedules changed/i);
    expect(f.store.workingDayCalendars!.get(calendarId)).toEqual(calendar);

    const review = reviewWorkingDayCalendar(f.deps, draft);
    expect(review.changes.map(row => row.schedule_id).sort()).toEqual([first.schedule_id, second.schedule_id].sort());
    expect(review.changes.every(row => row.after_run_at === mayRun)).toBe(true);
    // The second upsert fails inside the same transaction as the calendar and first schedule.
    const laterId = [first.schedule_id, second.schedule_id].sort()[1]!;
    const quoted = f.db.prepare('SELECT quote(?)').pluck().get(laterId);
    f.db.exec(`CREATE TRIGGER refuse_calendar_edit BEFORE INSERT ON schedules WHEN NEW.schedule_id = ${quoted}
      BEGIN SELECT RAISE(ABORT, 'schedule write refused'); END`);
    expect(() => saveWorkingDayCalendar(f.deps, { ...draft, review_id: review.review_id })).toThrow('schedule write refused');
    expect(f.store.workingDayCalendars!.get(calendarId)).toEqual(calendar);
    expect(f.store.get(first.schedule_id)?.next_run_at).toBe(first.next_run_at);
    expect(f.store.get(second.schedule_id)?.next_run_at).toBe(second.next_run_at);

    f.db.exec('DROP TRIGGER refuse_calendar_edit');
    saveWorkingDayCalendar(f.deps, { ...draft, review_id: review.review_id });
    expect(f.store.get(first.schedule_id)?.next_run_at).toBe(mayRun);
    expect(f.store.get(second.schedule_id)?.next_run_at).toBe(mayRun);
    expect(f.store.get(unlinked.schedule_id)?.next_run_at).toBe(unlinked.next_run_at);
  });

  it('keeps the month handled when a shared calendar moves a run that has already started', async () => {
    const f = connect(':memory:', { now: mayStart, locked: false });
    f.deps.serverTimeZone = () => zone;
    const calendar = saveCalendar(f, 0, closed);
    const schedule = linkedSchedule(f, calendar.revision);
    f.clock.now = Date.parse('2026-05-27T16:00:00Z');
    expect(await f.scheduler.tick()).toEqual([]);
    f.clock.now = mayRun;
    const execute = f.execute.getMockImplementation()!;
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    f.execute.mockImplementationOnce(async () => { await waiting; return execute(); });
    const running = f.scheduler.tick();
    try {
      await vi.waitFor(() => expect(f.execute).toHaveBeenCalledTimes(1));
      saveCalendar(f, calendar.revision, []);
      expect(f.store.get(schedule.schedule_id)?.next_run_at).toBe(juneRun);
    } finally {
      finish();
      await running;
    }
    f.clock.now = Date.parse('2026-05-29T16:00:00Z');
    expect(await f.scheduler.tick()).toEqual([]);
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.store.get(schedule.schedule_id)?.next_run_at).toBe(juneRun);
  });

  it('uses the same last working day in preview, storage, Skip next, and the live tick', async () => {
    const f = connect(':memory:', { now: mayStart, locked: false });
    f.deps.serverTimeZone = () => zone;
    const timing = { cron_expression: cron, working_day_closed_dates: [...closed, ...closed] };
    expect(previewWorkingDaySchedule(f.deps, timing)).toEqual({ time_zone: zone, next_runs: [mayRun, juneRun, julyRun] });
    const { schedule } = createSchedule(f.deps, { recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core', ...timing });
    expect(f.store.get(schedule.schedule_id)).toMatchObject({ time_zone: zone, next_run_at: mayRun, working_day_closed_dates: closed });

    const skip = previewScheduleSkip(f.deps, { schedule_id: schedule.schedule_id });
    expect(skip).toMatchObject({ run_at: mayRun, following_run_at: juneRun, time_zone: zone });
    const skipped = changeScheduleSkip(f.deps, {
      schedule_id: schedule.schedule_id, action: 'skip', run_at: mayRun, expected_revision: skip.revision,
    }).schedule;
    expect(previewWorkingDaySchedule(f.deps, { ...timing, schedule_id: schedule.schedule_id }).next_runs[0]).toBe(juneRun);
    changeScheduleSkip(f.deps, { schedule_id: schedule.schedule_id, action: 'undo', run_at: mayRun,
      expected_revision: skipped.occurrence_skip!.pending!.undo_revision });
    f.clock.now = mayRun - 60_000;
    expect(await f.scheduler.tick()).toEqual([]);
    f.clock.now = mayRun;
    expect(await f.scheduler.tick()).toEqual([schedule.schedule_id]);
    expect(await f.scheduler.tick()).toEqual([]);
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.store.get(schedule.schedule_id)?.next_run_at).toBe(juneRun);
  });

  it('reopens the saved timing after downtime and catches up once from the actual May occurrence', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'recued-working-day-restart-')); folders.push(folder);
    const path = join(folder, 'realm.sqlite');
    const clock = { now: Date.parse('2026-04-30T16:00:00Z'), locked: false };
    const before = connect(path, clock);
    before.store.set(recurring({ time_zone: zone, cron_expression: cron, created_at: Date.parse('2026-04-01T00:00:00Z'),
      last_run_at: clock.now, next_run_at: mayRun, working_day_closed_dates: closed }));
    before.db.close();

    // Friday is closed. There is no regular run on this Friday, but the
    // owner's catch-up policy still handles the missed Thursday occurrence.
    clock.now = Date.parse('2026-05-29T16:00:00Z');
    const after = connect(path, clock);
    expect(await after.scheduler.tick()).toEqual([id]);
    expect(await after.scheduler.tick()).toEqual([]);
    expect(after.execute).toHaveBeenCalledTimes(1);
    expect(after.store.get(id)).toMatchObject({ next_run_at: juneRun, working_day_closed_dates: closed });
  });

  it('previews next month, as saving gives, when another calendar moves the day of a run already made', () => {
    const f = connect(':memory:', { now: mayRun + 60_000, locked: false });
    f.deps.serverTimeZone = () => zone;
    const { revision } = saveCalendar(f, 0, []);
    f.store.set(recurring({ time_zone: zone, cron_expression: cron, working_day_closed_dates: closed, last_run_at: mayRun, next_run_at: juneRun }));
    const open = { working_day_closed_dates: [], working_day_calendar: { calendar_id: calendarId, revision } };
    expect(previewWorkingDaySchedule(f.deps, { schedule_id: id, cron_expression: cron, ...open }).next_runs.slice(0, 2)).toEqual([juneRun, julyRun]);
    expect(updateSchedule(f.deps, id, open).schedule.next_run_at).toBe(juneRun);
  });

  it('previews the first working day and applies a changed closure from the time it was saved', async () => {
    const f = connect(':memory:', { now: mayRun + 60_000, locked: false });
    f.deps.serverTimeZone = () => zone;
    expect(previewWorkingDaySchedule(f.deps, { cron_expression: '0 9 FW * *', working_day_closed_dates: ['2026-06-01'] })
      .next_runs[0]).toBe(Date.parse('2026-06-02T16:00:00Z'));
    expect(() => previewWorkingDaySchedule(f.deps, { cron_expression: cron, working_day_closed_dates: ['2026-02-30'] }))
      .toThrow('YYYY-MM-DD');

    f.store.set(recurring({ time_zone: zone, cron_expression: cron, last_run_at: Date.parse('2026-04-30T16:00:00Z'),
      next_run_at: Date.parse('2026-05-29T16:00:00Z') }));
    expect(updateSchedule(f.deps, id, { working_day_closed_dates: closed }).schedule.next_run_at).toBe(juneRun);
    expect(await f.scheduler.tick()).toEqual([]);
    f.clock.now = mayRun;
    const created = createSchedule(f.deps, { recipe_id: fixtureRecipe.recipe_id, publisher_id: 'core',
      cron_expression: cron, working_day_closed_dates: closed }).schedule;
    expect(created.next_run_at).toBe(juneRun);
    expect(await f.scheduler.tick()).toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
  });
});

describe('other days and times for a recurring recipe schedule', () => {
  const minute = 60_000, hour = 60 * minute, day = 24 * hour;
  const at = (iso: string): number => Date.parse(`${iso}:00Z`);
  const preview = (f: ReturnType<typeof connect>, cron_expression: string) => previewScheduleTiming(f.deps, { schedule_id: id, cron_expression });
  const save = (f: ReturnType<typeof connect>, cron_expression: string) => updateSchedule(f.deps, id, {
    cron_expression, expected_cron_expression: f.store.get(id)!.cron_expression }).schedule;

  // 2030-01-04 is a Friday. Each was last run on time, and the new times had already gone by when they were saved.
  it.each([
    ['an earlier hour of the day', '0 9 * * *', '2030-01-04T09:00', '0 12 * * *', ['2030-01-05T12:00', '2030-01-06T12:00', '2030-01-07T12:00']],
    ['a day that was yesterday', '0 9 * * 5', '2030-01-04T09:00', '0 9 * * 4', ['2030-01-10T09:00', '2030-01-17T09:00', '2030-01-24T09:00']],
    ['twice a day', '0 9 * * *', '2030-01-04T09:00', '0 8,20 * * *', ['2030-01-04T20:00', '2030-01-05T08:00', '2030-01-05T20:00']],
    ['this very minute', '0 9 * * *', '2030-01-04T09:00', '0 14 * * *', ['2030-01-05T14:00', '2030-01-06T14:00', '2030-01-07T14:00']],
    ['from the last working day to a date', '0 9 LW * *', '2029-12-31T09:00', '0 9 2 * *', ['2030-02-02T09:00', '2030-03-02T09:00', '2030-04-02T09:00']],
    ['from a date to the first working day', '0 9 1 * *', '2030-01-01T09:00', '0 9 FW * *', ['2030-02-01T09:00', '2030-03-01T09:00', '2030-04-01T09:00']],
  ])('runs next at the times the preview gave, and nothing late: %s', async (_what, before, last, after, runs) => {
    const f = connect(':memory:', { now: at('2030-01-04T14:00') + 20_000, locked: false });
    f.store.set(recurring({ cron_expression: before, last_run_at: at(last), next_run_at: null }));
    const expected = runs.map(at);
    expect(preview(f, after)).toEqual({ mode: 'recurring', time_zone: 'UTC', calculated_at: f.clock.now, next_runs: expected });
    expect(f.store.get(id)!.cron_expression).toBe(before);
    expect(save(f, after)).toMatchObject({ cron_expression: after, next_run_at: expected[0], last_run_at: at(last) });
    // Later in the same minute, the next one, and half a day on.
    for (const now of [f.clock.now + 20_000, f.clock.now + minute, at('2030-01-04T19:59')]) {
      f.clock.now = now;
      expect(await f.scheduler.tick()).toEqual([]);
    }
    for (const run of expected) {
      f.clock.now = run - minute;
      expect(await f.scheduler.tick()).toEqual([]);
      f.clock.now = run;
      expect(await f.scheduler.tick()).toEqual([id]);
      expect(await f.scheduler.tick()).toEqual([]);
    }
  });

  it('still catches up on a run that is missed after the change', async () => {
    const f = connect(':memory:', { now: at('2030-01-04T14:00'), locked: false });
    f.store.set(recurring({ cron_expression: '0 9 * * *', last_run_at: friday }));
    save(f, '0 12 * * *');
    f.clock.now = at('2030-01-05T15:00');
    expect(await f.scheduler.tick()).toEqual([id]);
  });

  it('keeps a skip where the schedule still runs, ends it elsewhere, and keeps a pause', () => {
    const skipping = () => {
      const f = connect(':memory:', { now: friday + hour, locked: false });
      f.store.set(recurring({ cron_expression: '0 9 * * *', last_run_at: friday }));
      f.change(f.skipRequest());
      expect(f.view().occurrence_skip?.pending?.run_at).toBe(friday + day);
      return f;
    };
    const kept = skipping();
    expect(preview(kept, '0 9 * * 6,0').next_runs[0]).toBe(friday + 2 * day);
    expect(save(kept, '0 9 * * 6,0').next_run_at).toBe(friday + 2 * day);
    expect(kept.view().occurrence_skip?.pending?.run_at).toBe(friday + day);
    const ended = skipping();
    expect(preview(ended, '0 10 * * *').next_runs[0]).toBe(friday + day + hour);
    expect(save(ended, '0 10 * * *').next_run_at).toBe(friday + day + hour);
    expect(ended.view().occurrence_skip).toEqual({ can_skip: true });

    const paused = connect();
    paused.store.set(recurring());
    const until = friday + 2 * week;
    const pause = previewSchedulePause(paused.deps, { schedule_id: id, until_at: until });
    changeSchedulePause(paused.deps, { schedule_id: id, until_at: until, expected_revision: pause.revision });
    expect(preview(paused, '0 9 * * 1').next_runs[0]).toBe(friday + 2 * week + 3 * day);
    save(paused, '0 9 * * 1');
    expect(paused.view()).toMatchObject({ enabled: false, timed_pause: { pending: { until_at: until, first_run_at: friday + 2 * week + 3 * day } } });
  });

  it('names no next run that an approval already used', () => {
    const f = connect();
    f.store.set(recurring());
    f.store.wasPreapprovalOccurrenceConsumed = (_schedule, occurrence) => occurrence === `due:${friday}`;
    expect(preview(f, '0 9 * * 5,6').next_runs[0]).toBe(friday + day);
    expect(save(f, '0 9 * * 5,6').next_run_at).toBe(friday + day);
  });

  it('refuses times that were chosen before another change, and times the schedule cannot have', () => {
    const f = connect();
    f.store.set(recurring());
    updateSchedule(f.deps, id, { cron_expression: '0 9 * * 1' });
    expect(() => updateSchedule(f.deps, id, { cron_expression: '0 9 * * 2', expected_cron_expression: '0 9 * * 5' }))
      .toThrow('This schedule changed. Reload it before saving new times.');
    for (const cron of ['* * * * *', '0 9 31 2 *', 'every day']) {
      expect(() => preview(f, cron), cron).toThrow(expect.objectContaining({ code: 'invalid_cron' }));
      expect(() => save(f, cron), cron).toThrow(expect.objectContaining({ code: 'invalid_cron' }));
    }
    expect(f.store.get(id)!.cron_expression).toBe('0 9 * * 1');
    expect(() => previewScheduleTiming(f.deps, { schedule_id: 'gone', cron_expression: '0 9 * * 1' })).toThrow('Choose an existing recurring schedule.');
  });

  it('⛔ leaves a schedule on when its next run is approved: the approval goes first', async () => {
    const f = connect();
    f.store.set(recurring());
    const { repository, review } = reviewedSchedule(f);
    const approval = await review(friday);
    expect(() => save(f, '0 9 * * 1')).toThrow('Remove the next run’s approval before changing when this schedule runs.');
    expect((await repository.inspect(approval)).execution_status).toBe('active');
    expect(f.view()).toMatchObject({ enabled: true, cron_expression: '0 9 * * 5', next_run_at: friday });
  });

  it('answers a change with the row the list has, so the page keeps offering a pause and a skip', async () => {
    const f = connect();
    f.store.set(recurring());
    const { handlers } = makeScheduleHandlers(f.deps)!;
    const { schedule } = await handlers['schedules.update']({ schedule_id: id, cron_expression: '0 9 * * 1' }, {} as WsClient);
    expect(schedule).toMatchObject({ occurrence_skip: { can_skip: true }, timed_pause: { can_pause: true } });
    expect(schedule).toEqual((await handlers['schedules.list']({}, {} as WsClient)).schedules[0]);
  });

  it('is offered to the owner’s own web app only', async () => {
    const f = connect();
    f.store.set(recurring());
    const owner = {} as WsClient, other = {} as WsClient;
    f.deps.localAutomationOwner = client => client === owner ? 'owner' : '';
    const handlers = makeScheduleHandlers(f.deps)!.handlers;
    expect(await handlers['schedules.list']({}, owner)).toHaveProperty('timing_edit_available', true);
    expect(await handlers['schedules.list']({}, other)).not.toHaveProperty('timing_edit_available');
    const asked = { schedule_id: id, cron_expression: '0 9 * * 1' };
    expect((await handlers['schedules.timing.preview'](asked, owner)).next_runs[0]).toBe(friday + 3 * day);
    await expect(handlers['schedules.timing.preview'](asked, other)).rejects.toMatchObject({ code: 'forbidden' });
  });
});
