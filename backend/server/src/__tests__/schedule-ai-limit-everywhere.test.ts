/** D-268 amendment 6 — a schedule whose recipe reaches the schedule's daily limit on AI calls stays on and runs again after
 *  midnight UTC, wherever in the recipe the call sits. Until 2026-12-29 only a step of its own did: elsewhere the engine throws. */
import Database from 'better-sqlite3';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import type { Commit, IngredientManifest, RecipeDefinition } from '@recued/contracts';
import * as engine from '@recued/engine';
import { createAuditLogStore, createCommitStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';
import { InFlightRegistry } from '../execution/in-flight-registry.js';
import { LaneSemaphore } from '../execution/lane-semaphore.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createRecipeStore } from '../recipe-store.js';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';

const limit = 'AI_SCHEDULE_CALL_LIMIT_REACHED';
const midnight = Date.parse('2027-01-06T00:00:00Z');
const places = ['ordinary', 'loop', 'parallel', 'prefetch', 'optional', 'trigger', 'child', 'child loop'] as const;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function registeredRecipes(place: typeof places[number]) {
  const loop = place.endsWith('loop');
  const child = place.startsWith('child');
  const manifests = createManifestRegistry('/nonexistent');
  const recipeStore = createRecipeStore('/nonexistent');
  const ai: IngredientManifest = {
    slug: 'ai-classify', version: 1, name: 'Check', description: '', author: 'fixture',
    kind: 'ai', category: 'ai', risk_tier: 'read', output: {},
    input: { 'llm.data': 'hello', 'llm.categories': ['greeting', 'other'], 'llm.model_hint': 'fast' },
  };
  manifests.register(ai);
  manifests.register(KERNEL_MANIFESTS.find(m => m.slug === 'data-file-read')!);
  const step = { id: 'tag', ingredient: ai.slug, input: { ...ai.input, 'llm.data': loop ? '{{item}}' : 'hello' },
    ...(loop ? { foreach: '{{step.rows}}' } : {}), ...(place === 'optional' ? { optional: true } : {}) };
  const recipe: RecipeDefinition = {
    recipe_id: child ? 'inner' : 'daily', version: 1, ttl: 0,
    metadata: { name: 'Check', description: 'Fixture', author: 'fixture', supported_platforms: [], budget_ms: 2500 },
    variables: {},
    prefetch_steps: place === 'parallel' ? [step, { ...step, id: 'other', input: { ...step.input, 'llm.data': 'other' } }]
      : place === 'prefetch' || place === 'optional' ? [step] : [],
    ...(place === 'trigger' ? { auto_run: { interval_ms: 60_000 }, trigger_steps: [step] } : {}),
    steps: [
      ...(loop ? [{ id: 'rows', transform: 'default' as const, value: ['first-item', 'second-item'] }] : []),
      ...(loop || child || place === 'ordinary' ? [step] : []),
      { id: 'end', transform: 'template', template: 'done' },
    ],
    output: { render: [] },
  };
  recipeStore.register(recipe);
  if (child) {
    manifests.register({
      slug: 'local-check', name: 'Local', description: '', author: 'recued-core', version: 1,
      kind: 'connection', category: 'action', risk_tier: 'read', input: {}, output: {},
      operations: { run: { operation_id: 'local-check.run', risk_tier: 'read', groups: ['g'] } },
      surfaces: { api: { transport: 'rest', default_base_url: 'https://fixture.invalid', auth: { kind: 'none' },
        executes: { run: { kind: 'mcp', tool: 'recued-core/inner' } } } },
    });
    recipeStore.register({ ...recipe, recipe_id: 'daily',
      steps: [{ id: 'call', ingredient: 'local-check', input: { operation: 'run', args: {} } }] });
  }
  return { manifests, recipeStore, loop, child };
}

function setup(place: typeof places[number]) {
  vi.useFakeTimers({ now: midnight - 60_000, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const db = new Database(':memory:');
  onTestFinished(() => { db.close(); });
  const { manifests, recipeStore, loop, child } = registeredRecipes(place);
  const store = createScheduleStore(db);
  store.set({ schedule_id: 's', recipe_id: 'daily', publisher_id: 'fixture', cron_expression: '* * * * *', enabled: true,
    created_at: 0, last_run_at: null, next_run_at: Date.now(), last_status: null, last_error: null, consecutive_failures: 1 });
  const calls = store.aiCalls!;
  calls.setLimit('s', 2, null);
  const reserve = calls.bind('s', 'daily')!;
  reserve('prior');
  const needsTwo = loop || place === 'parallel';
  if (!needsTwo) reserve('prior'); // Leave one call when the recipe needs two.
  const answer = () => new Response(JSON.stringify({ choices: [{ message: {
    content: '{"category":"greeting","confidence":0.9,"reasoning":"hi"}',
  } }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }), { headers: { 'content-type': 'application/json' } });
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  vi.stubGlobal('fetch', fetch);
  const laneGovernor = new LaneSemaphore({ external_io_n: 2 });
  const inFlightRegistry = new InFlightRegistry(laneGovernor);
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
  const commitStore = createCommitStore(createInMemoryCollection<Commit>());
  const executeDeps: ExecuteHandlerDeps = { recipeStore, inFlightRegistry, laneGovernor, auditLog, commitStore,
    scheduleAiCalls: calls, baseVault: {}, executorConfig: { manifests, llmConfig: {
      slot_1: { provider: 'openai', model: 'gpt-fast', api_key: 'sesame-test', base_url: 'https://fixture.invalid' },
    } } };
  const notice = vi.fn();
  let result: ReturnType<typeof handleExecute>;
  const scheduler = createScheduler({ store, executeDeps, now: Date.now, failureThreshold: 2,
    onAutomationFailure: notice, execute: (deps, req) => result = handleExecute(deps, req) });
  const fire = async () => {
    expect(await scheduler.tick()).toContain('s');
    return result;
  };
  return { store, fire, notice, fetch, calls, auditLog, commitStore, inFlightRegistry, answer, reserve, loop, child, needsTwo };
}

it.each(places)('%s records the daily limit and runs at the next UTC midnight', async place => {
  const { fire, store, fetch, notice, calls, auditLog, commitStore, loop, child, needsTwo } = setup(place);
  const result = await fire();
  expect(result.success).toBe(false);
  expect(result.errors[0]).toMatchObject({ code: limit, source: { recipe_id: child ? 'inner' : 'daily' } });
  expect(result.run_terminated).toBeUndefined();
  expect(store.get('s')).toMatchObject({ enabled: true, consecutive_failures: 1, last_status: 'error', next_run_at: midnight });
  expect(notice).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(needsTwo ? 1 : 0);
  const id = calls.get('s').last_stop!.run_id;
  const row = await auditLog.get(id);
  expect(row?.commit_status).toBe('failed');
  expect(row?.errors?.[0].code).toBe(limit);
  let itemRun = id;
  if (child) {
    const inner = await auditLog.listByRecipe('inner');
    expect(inner).toHaveLength(1);
    expect(inner[0].commit_status).toBe('failed');
    expect(inner[0].errors?.[0].code).toBe(limit);
    itemRun = inner[0].run_id;
  }
  if (loop) {
    const items = await commitStore.listByRun(itemRun);
    expect(items.map(i => i.status).sort()).toEqual(['cancelled', 'succeeded']);
  }
  vi.setSystemTime(midnight);
  const next = await fire();
  expect(next.success, JSON.stringify(next.errors)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(needsTwo ? 3 : 1);
  if (loop) {
    for (const [i, item] of ['first-item', 'first-item', 'second-item'].entries())
      expect(fetch.mock.calls[i][1]?.body).toContain(item);
  }
});

it.each(['during', 'after'])('keeps an owner Stop %s the refused reservation', async when => {
  const { fire, calls, reserve, inFlightRegistry, auditLog } = setup('prefetch');
  vi.spyOn(calls, 'bind').mockReturnValue(id => {
    const stop = reserve(id);
    if (when === 'during') inFlightRegistry.kill(id);
    else queueMicrotask(() => inFlightRegistry.kill(id));
    return stop;
  });
  const result = await fire();
  expect(result.run_terminated).toBe('killed');
  expect(result.errors).not.toContainEqual(expect.objectContaining({ code: limit }));
  expect((await auditLog.get(calls.get('s').last_stop!.run_id))?.commit_status).toBe('killed');
});

it('keeps a recipe timeout during the last allowed request', async () => {
  const { fire, fetch, answer, calls } = setup('loop');
  fetch.mockImplementationOnce(async () => { vi.advanceTimersByTime(2500); return answer(); });
  expect((await fire()).errors[0]).toMatchObject({ code: 'RECIPE_BUDGET_EXCEEDED' });
  expect(calls.get('s').last_stop).toBeUndefined();
});

it('propagates other engine failures even when a limit was reached', async () => {
  const { fire, calls } = setup('prefetch');
  const execute = engine.executeRecipe;
  vi.spyOn(engine, 'executeRecipe').mockImplementationOnce(async context => {
    try { return await execute(context); } catch { throw new Error('unrelated failure'); }
  });
  await expect(fire()).rejects.toMatchObject({ code: 'execution_error', message: 'unrelated failure' });
  expect(calls.get('s').last_stop).toBeDefined();
});

it('propagates a stopped engine without a daily limit reason', async () => {
  const { fire } = setup('loop');
  const execute = engine.executeRecipe;
  vi.spyOn(engine, 'executeRecipe').mockImplementationOnce(ctx => execute({ ...ctx, runAbortSignal: AbortSignal.abort() }));
  await expect(fire()).rejects.toMatchObject({ code: 'execution_error' });
});
