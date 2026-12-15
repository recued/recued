import { expect, it, vi } from 'vitest';
import { NS, type NamespaceStores, type RecipeRunCaptureImport } from '@recued/contracts';
import { executeRecipe } from '@recued/engine';
import type { Schedule } from '@recued/scheduler';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';
import type { ExecuteHandlerDeps, handleExecute } from '../execute-handler.js';
import { createScheduleFailureTests } from '../storage/schedule-failure-tests.js';
import { createRecipeRunCaptureStore } from '../storage/recipe-run-capture-store.js';
import { stampExecuteResponseAuditRun, type InternalExecuteOverrides } from '../types.js';
import { regressionFixture, regressionRecipe } from './recipe-regression-fixture.js';

const now = Date.UTC(2026, 10, 29, 9);
const recipe = () => {
  const definition = regressionRecipe();
  definition.steps[0]!.fail_on = '{{step.count}} equal 0';
  return definition;
};

const setup = () => {
  const f = regressionFixture();
  f.db.exec('CREATE TABLE audit_entries (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
  const schedules = createScheduleStore(f.db);
  const schedule: Schedule = {
    schedule_id: 'nightly', recipe_id: 'regression-test', publisher_id: 'owner',
    enabled: true, cron_expression: '0 9 * * *', time_zone: 'UTC', created_at: now - 1000,
    next_run_at: now, last_run_at: null, last_status: null, last_error: null,
  };
  schedules.set(schedule);
  const retained = createScheduleFailureTests(f.db, f.codec);
  const run = async (id: string, observer?: InternalExecuteOverrides['regression_capture']) => {
    const stores = Object.fromEntries([...NS].map(key => [key, {}])) as NamespaceStores;
    stores.config = { rows: [], api_key: 'private-fixture-credential' };
    stores.vault = { secret: 'never-in-a-fixture' };
    const result = await executeRecipe({
      recipe: recipe(), stores, onTestCaptureInput: observer?.input,
      ingredientExecutor: async () => { throw new Error('Unexpected service call'); },
    });
    observer?.result(result);
    f.db.prepare("INSERT INTO audit_entries VALUES (?, '{}')").run(id);
    return stampExecuteResponseAuditRun({
      recipe_id: result.recipe_id, recipe_hash: result.recipe_hash, success: result.success,
      steps: result.steps, duration_ms: result.duration_ms, output: result.output, errors: result.errors,
    }, id);
  };
  return { ...f, schedules, schedule, retained, run };
};

it('retains a replayable cron failure and imports it through the existing review flow', async () => {
  const f = setup();
  try {
    expect(f.retained.begin(f.schedule)).toBeUndefined();
    f.retained.set(f.schedule.schedule_id, true);
    const dispatch = vi.fn<typeof handleExecute>(async (_deps, _request, internal) => f.run('failed-run', internal?.regression_capture));
    const scheduler = createScheduler({ store: f.schedules, now: () => now, execute: dispatch,
      executeDeps: { recipeStore: { get: recipe }, scheduleFailureTests: f.retained } as unknown as ExecuteHandlerDeps });
    expect(await scheduler.tick()).toEqual([f.schedule.schedule_id]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(f.schedules.get(f.schedule.schedule_id)?.last_status).toBe('error');
    await vi.waitFor(() => expect(f.retained.hasRun('failed-run', f.schedule.recipe_id)).toBe(true));
    expect(f.store.history(f.schedule.recipe_id).head_revision).toBe(0);

    // An ordinary schedule edit has the same row lifetime.
    f.schedules.set({ ...f.schedules.get(f.schedule.schedule_id)!, cron_expression: '0 8 * * *' });
    const reopened = createScheduleFailureTests(f.db, f.codec);
    const saved = reopened.read('failed-run', f.schedule.recipe_id)!;
    expect(saved.encrypted).not.toContain('private-fixture-credential');
    expect(reopened.read('failed-run', 'different-recipe')).toBeUndefined();
    const captures = createRecipeRunCaptureStore(f.codec, f.store);
    const check = () => {};
    const review = await captures.openScheduled(saved, 'owner', check);
    expect(review.draft?.case.sample.config?.api_key).toBe('[redacted]');
    expect(JSON.stringify(review)).not.toContain('never-in-a-fixture');
    expect(review.draft?.case.assertions).toContainEqual({ kind: 'run_status', expected: 'failed' });
    const request: RecipeRunCaptureImport = {
      capture_id: review.capture.capture_id, recipe_digest: review.draft!.recipe_digest, case: review.draft!.case,
      request_id: 'import-once', expected_revision: 0, reviewed: true,
    };
    await captures.openScheduled(saved, 'second-owner-browser', check);
    const savedSuite = await captures.import(request, 'owner', check);
    expect(await captures.import(request, 'owner', check)).toEqual(savedSuite);
    expect(savedSuite.version?.suite.cases).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledTimes(1);

    f.db.prepare('DELETE FROM audit_entries WHERE key = ?').run('failed-run');
    expect(reopened.status(f.schedule.schedule_id)).toEqual({ enabled: true });
    await expect(captures.read(request.capture_id, 'second-owner-browser', check)).rejects.toMatchObject({ code: 'not_found' });
  } finally { f.close(); }
});

it('orders concurrent recordings and invalidates work from a prior opt-in', async () => {
  const f = setup();
  try {
    f.retained.set(f.schedule.schedule_id, true);
    const older = f.retained.begin(f.schedule)!;
    const newer = f.retained.begin(f.schedule)!;
    await f.run('older', older.observer);
    await f.run('newer', newer.observer);
    await newer.keep('newer');
    await older.keep('older');
    expect(f.retained.status(f.schedule.schedule_id).latest?.run_id).toBe('newer');

    const incomplete = f.retained.begin(f.schedule)!;
    await f.run('incomplete', {
      input: incomplete.observer.input,
      result: result => incomplete.observer.result({ ...result, steps: [] }),
    });
    await incomplete.keep('incomplete');
    expect(f.retained.status(f.schedule.schedule_id).latest?.run_id).toBe('newer');

    const stale = f.retained.begin(f.schedule)!;
    await f.run('stale', stale.observer);
    f.retained.set(f.schedule.schedule_id, false);
    f.retained.set(f.schedule.schedule_id, true);
    await stale.keep('stale');
    expect(f.retained.status(f.schedule.schedule_id)).toEqual({ enabled: true });
    f.schedules.delete(f.schedule.schedule_id);
    expect(f.retained.status(f.schedule.schedule_id)).toEqual({ enabled: false });
  } finally { f.close(); }
});
