/** D-410 slice 1a — the grid at the gate, through the composed server (the composition root, not a hand-wired
 *  harness): storage, app, collections and execution as `recued serve` builds them.
 *
 *  Nothing sets an AI automation's source yet (slice 3's host will), so these tests set it as that host will: on a
 *  reactive run's source. Each case the grid decides is paired with the same call outside every AI automation, and
 *  every tightening with a case where it must not apply, so nothing passes by asking for everything or by never
 *  being reached. Spec: D-410 §12, slice 1a. Since slice 1b an action is ranked by its op's terms (a kernel
 *  op's derived, `kernel-op-terms.ts`) or by the owner's own rank, and the last case drives the owner's rank. */
import Database from 'better-sqlite3';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createRuntimeConfigStore } from '@recued/config';
import {
  gridCellFor, gridGateAction, readOwnerOperationOverride,
  type ActionRank, type ExecutionSource, type GridPresetName, type IncidentRank, type RecipeDefinition,
} from '@recued/contracts';
import { AI_AUTOMATION_CASE_HELD, type AiAutomationService } from '../ai-automation/ai-automation-service.js';
import { createBootTrace } from '../cli/boot-trace.js';
import { handleExecute, handleRpcExecute } from '../execute-handler.js';
import { isAiPaused } from '../housekeeping/trust-store.js';
import { createHousekeepingConfigStore } from '../housekeeping/config-store.js';
import { classifyRecipeAsks } from '../recipe-asks-owner.js';
import { composeAppContext } from '../serve/compose-app-context.js';
import { composeCollectionContext } from '../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../serve/compose-execution-context.js';
import { composeStorageContext } from '../serve/compose-storage-context.js';
import { unlockServerVault } from './helpers/unlocked-vault.js';

const handles: Database.Database[] = [];
const drains: Array<() => Promise<unknown>> = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const drain of drains.splice(0)) await drain().catch(() => {});
  for (const db of handles.splice(0)) { try { db.close(); } catch { /* already closed */ } }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const recipe = (recipe_id: string, ingredient: string, input: Record<string, unknown>): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60,
  metadata: { name: recipe_id, description: 'One step through the gate.', author: 'test', supported_platforms: ['test'] },
  variables: {}, prefetch_steps: [], steps: [{ id: 'act', ingredient, input }],
  output: { render: [{ type: 'summary', source: 'step.act' }], sidebar: [] },
});

/** One op per action rank the grid has, all local to the server: a read looks (1); a task with no assignee creates
 *  inside Recued (2); a shared write changes the record its key names (3); a task with an assignee declares no term,
 *  since it reaches someone (rule 6: 4); a prefix delete deletes (5). */
const ACTIONS: ReadonlyArray<{ readonly name: string; readonly rank: ActionRank; readonly recipe: RecipeDefinition }> = [
  { name: 'a read', rank: 1, recipe: recipe('d410-read', 'shared-read', { key: 'data.shared.d410.note' }) },
  { name: 'a task only you see', rank: 2, recipe: recipe('d410-create', 'task-create', { title: 'Call back Ana' }) },
  { name: 'a record change', rank: 3, recipe: recipe('d410-write', 'shared-write', { key: 'data.shared.d410.note', value: 'hello' }) },
  { name: 'a task that reaches someone', rank: 4,
    recipe: recipe('d410-assigned', 'task-create', { title: 'Call back Ana', assigned_contact_id: 'ct_ana' }) },
  { name: 'a destructive op', rank: 5, recipe: recipe('d410-purge', 'shared-delete-prefix', { prefix: 'data.shared.d410.scratch' }) },
];

type Outcome = 'ran' | 'asked' | 'refused';

const fixture = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'd410-grid-')); dirs.push(dir);
  const dbPath = join(dir, 'realm.sqlite'), runtimeConfig = createRuntimeConfigStore({});
  const storage = await composeStorageContext({ dbPath,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    runtimeConfig, vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 } });
  handles.push(storage.db); drains.push(() => storage.drainAuditWrites!());
  const lateBound = createExecutionLateBoundRefs();
  const app = composeAppContext({ db: storage.db, dbPath, envLlmConfig: storage.envLlmConfig,
    gateRegistry: storage.gateRegistry, auditLog: storage.auditLog, eventBus: storage.eventBus,
    serverInstanceId: storage.serverInstanceId, recipeStore: storage.recipeStore,
    pairedInstances: storage.pairedInstances, workEntityStore: storage.workEntityStoreRef, chatLateBound: lateBound });
  await unlockServerVault(app.keys!);
  const collection = composeCollectionContext({ db: storage.db, dbPath, runtimeConfig,
    manifests: storage.manifests, baseVault: storage.baseVault, auditLog: storage.auditLog,
    cacheBlobs: app.cacheBlobs, warehouseBus: app.warehouseBus, contactStore: app.contactStoreRef,
    mailFactStore: storage.mailFactStoreRef, gateRegistry: storage.gateRegistry, accountStore: storage.accountStore,
    eventBus: storage.eventBus, keys: app.keys, connectionStore: app.connectionStoreRef,
    workEntityStore: storage.workEntityStoreRef, enrichmentCascade: app.enrichmentCascadeRef });
  const context = await composeExecutionContext({ storage, app, collection, baseVault: storage.baseVault,
    lateBound, env: { RECUED_SERVER_NAME: 'D-410 grid fixture' } });
  for (const action of ACTIONS) storage.recipeStore.register(action.recipe);
  // D-410 slice 10, part 4 — the automation these runs are inside, its Auto switched on: the gate reads Auto from its
  // dish as it decides. Each run's own source names its grid and its rank.
  const desk = {
    dish_id: 'dsh_desk', recipe_id: 'd410-read', publisher_id: 'local', name: 'Front desk', is_default: false,
    config_overlay: {}, enabled: true, created_at: Date.now(),
    ai_automation: { switched_over: true, grid: { preset: 'balanced' as const }, auto: { on_at: Date.now() } },
  };
  context.executeDeps.dishStore!.set(desk);

  /** A reactive run's source, as slice 3's host sets it for an automation's dish; without `grid`, outside. With Auto
   *  on, since these tests are about the cells; `rehearsing`, as every automation is until the owner switches Auto on
   *  (slice 4a). `automation_id`: the dish, `dsh_desk` (its Auto on) unless given. `case_id`: the case it works. */
  type Inside = { preset: GridPresetName; incident: IncidentRank; rehearsing?: true; automation_id?: string; case_id?: string };
  const source = (recipe_id: string, grid?: Inside): ExecutionSource => ({
    channel: 'reactive', actor: 'system', event_kind: 'mail.received', source_recipe: recipe_id,
    ...(grid !== undefined
      ? { ai_automation: { automation_id: grid.automation_id ?? 'dsh_desk', incident_rank: grid.incident, grid: { preset: grid.preset },
        ...(grid.case_id !== undefined ? { case_id: grid.case_id } : {}),
        ...(grid.rehearsing === true ? {} : { auto_on: true as const }) } }
      : {}),
  });
  const run = async (recipe_id: string, grid?: Inside) => {
    let result: { success?: boolean; awaiting_approval?: boolean; errors?: unknown[]; steps?: Array<{ error?: unknown }> };
    try {
      result = await handleExecute(context.executeDeps, {
        recipe_id, trigger_source: 'auto_run', execution_source: source(recipe_id, grid),
      }) as unknown as typeof result;
    } catch (error) {
      // Refused before it started (a pause): no run, so no response, only the refusal.
      const { code, message } = error as { code?: string; message?: string };
      return { outcome: 'refused' as Outcome, why: `not started: ${code ?? ''} ${message ?? ''}` };
    }
    const outcome: Outcome = result.awaiting_approval === true ? 'asked' : result.success === true ? 'ran' : 'refused';
    return { outcome, why: JSON.stringify([result.errors, result.steps?.map((step) => step.error)]) };
  };
  const commits = () => (storage.db.prepare('SELECT data FROM commits').all() as Array<{ data: string }>)
    .map((row) => JSON.parse(row.data) as { ingredient: string; source: ExecutionSource; grid?: Record<string, unknown> });
  return { storage, app, context, source, run, commits, desk };
};

const expected = (preset: GridPresetName, incident: IncidentRank, rank: ActionRank): Outcome => {
  const action = gridGateAction(gridCellFor({ preset }, incident, rank).cell);
  return action === 'run' ? 'ran' : action === 'ask' ? 'asked' : 'refused';
};

describe('D-410 slice 1a — the grid at the gate, through the composed server', () => {
  it('each preset\'s cells decide, for every incident rank and every action rank', async () => {
    const f = await fixture();
    const seen: string[] = [], wanted: string[] = [];
    for (const preset of ['balanced', 'cautious', 'hands_off'] as const) {
      for (const incident of ['routine', 'normal', 'important', 'critical'] as const) {
        for (const action of ACTIONS) {
          const { outcome, why } = await f.run(action.recipe.recipe_id, { preset, incident });
          seen.push(`${preset} ${incident} ${action.name}: ${outcome}${outcome === 'refused' ? ` ${why}` : ''}`);
          wanted.push(`${preset} ${incident} ${action.name}: ${expected(preset, incident, action.rank)}`);
        }
      }
    }
    // A refusal's line carries its cause; the expectation names only Not allowed, so compare outcomes, then causes.
    expect(seen.map((line) => line.replace(/ \[.*$/, ''))).toEqual(wanted);
    for (const line of seen.filter((l) => l.includes(': refused'))) expect(line).toContain('ai_automation_not_allowed');
  }, 120_000);

  it('the cell replaces the ceiling both ways: outside, the same calls go as they always did', async () => {
    const f = await fixture();
    const outside = Object.fromEntries(await Promise.all(ACTIONS.map(async (a) => [a.name, (await f.run(a.recipe.recipe_id)).outcome])));
    // The owner's own automation (D-409): a write only the owner sees goes, a task asks (its op declares no reach,
    // so it may reach others), and the destructive op asks.
    expect(outside).toEqual({
      'a read': 'ran', 'a task only you see': 'asked', 'a record change': 'ran', 'a task that reaches someone': 'asked',
      'a destructive op': 'asked',
    });
    // Inside, the cell decides both ways: the task alone, which asked outside, runs at Balanced's Routine (its arguments
    // show it reaches only the owner), and the record change that ran outside asks at Normal (Ask until learned).
    expect((await f.run('d410-create', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
    expect((await f.run('d410-write', { preset: 'balanced', incident: 'normal' })).outcome).toBe('asked');
    // A task with an assignee reaches someone: it asks inside, though the same task alone runs.
    expect((await f.run('d410-assigned', { preset: 'balanced', incident: 'routine' })).outcome).toBe('asked');
  }, 60_000);

  it('a write that ran inside keeps the grid decision on its commit; one outside keeps none', async () => {
    const f = await fixture();
    expect((await f.run('d410-create', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
    expect((await f.run('d410-write')).outcome).toBe('ran');
    const tasks = f.commits().filter((c) => c.ingredient === 'task-create');
    const writes = f.commits().filter((c) => c.ingredient === 'shared-write');
    expect([tasks.length, writes.length]).toEqual([1, 1]);
    const inside = tasks[0];
    expect(inside?.grid).toMatchObject({
      automation_id: 'dsh_desk', incident_rank: 'routine', action_rank: 2, term: 'create_inside', preset: 'balanced',
      cell: 'auto', action: 'run',
    });
    expect(inside?.grid?.pieces).toContain('action: 2, create inside Recued (Create inside)');
    expect(writes[0]?.grid).toBeUndefined();
  }, 60_000);

  it('an owner\'s "Always ask" for the op wins over an Auto cell; another op is untouched', async () => {
    const f = await fixture();
    expect((await f.run('d410-create', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
    f.app.contractStoreRef!.put('owner_operation', ['task-create', 'task-create'], { approval: 'always', op_hash: 'fixture-review' });
    expect(readOwnerOperationOverride({ scan: f.context.executeDeps.contractScan!, ingredient_id: 'task-create', operation_id: 'task-create' }))
      .toMatchObject({ approval: 'always' });
    expect((await f.run('d410-create', { preset: 'balanced', incident: 'routine' })).outcome).toBe('asked');
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
  }, 60_000);

  it('Pause AI stops an automation\'s every action, and nothing outside one', async () => {
    const f = await fixture();
    // As Settings → AI models' "Pause 1h" writes it (`housekeeping.config.write`).
    const config = createHousekeepingConfigStore(f.storage.db);
    config.write({ preset: config.read().preset, pause_background_ai_until: Date.now() + 60 * 60_000 }, Date.now());
    expect(isAiPaused(f.storage.db, Date.now())).toBe(true);
    const paused = await f.run('d410-read', { preset: 'balanced', incident: 'routine' });
    expect(paused.outcome).toBe('refused');
    expect(paused.why).toContain('ai_automation_paused');
    expect((await f.run('d410-read')).outcome).toBe('ran');
    config.write({ preset: config.read().preset, pause_background_ai_until: null }, Date.now());
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
  }, 60_000);

  it('D-410 slice 4a — an automation\'s own pause, on its dish, stops its every action; another automation\'s go on', async () => {
    const f = await fixture();
    const dishes = f.context.executeDeps.dishStore!;
    const desk = (paused: boolean) => dishes.set({
      dish_id: 'dsh_paused', recipe_id: 'd410-read', publisher_id: 'local', name: 'Front desk', is_default: false,
      config_overlay: {}, enabled: true, created_at: Date.now(),
      ai_automation: { switched_over: true, grid: { preset: 'balanced' }, paused },
    });
    desk(true);
    const paused = await f.run('d410-read', { preset: 'balanced', incident: 'routine', automation_id: 'dsh_paused' });
    expect(paused.outcome).toBe('refused');
    expect(paused.why).toContain('ai_automation_paused');
    expect(paused.why).toContain('Its own pause is on');
    // Another automation, and a run outside one, are not held by it.
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
    expect((await f.run('d410-read')).outcome).toBe('ran');
    // Read live, as Pause AI is: resumed, the same automation runs.
    desk(false);
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine', automation_id: 'dsh_paused' })).outcome).toBe('ran');
  }, 60_000);

  it('D-410 slice 4a — in a case the owner holds, a run looks and does nothing more; in another case the cells decide', async () => {
    const f = await fixture();
    // The server's AI automation as the listeners bind it (\`composeAiAutomation\`); here, only which case the owner holds.
    f.app.bindAiAutomation!({
      caseHeld: (case_id: string) => (case_id === 'case_held' ? AI_AUTOMATION_CASE_HELD : undefined),
      senderOf: async () => undefined,
    } as unknown as AiAutomationService);
    const inCase = (case_id: string) => ({ preset: 'balanced' as const, incident: 'routine' as const, case_id });
    for (const action of ACTIONS) {
      const held = await f.run(action.recipe.recipe_id, inCase('case_held'));
      if (action.rank === 1) {
        expect(held.outcome).toBe('ran');
      } else {
        expect([action.name, held.outcome]).toEqual([action.name, 'refused']);
        expect(held.why).toContain('ai_automation_case_held');
        expect(held.why).toContain(`handed over: ${AI_AUTOMATION_CASE_HELD}`);
      }
      expect((await f.run(action.recipe.recipe_id, inCase('case_free'))).outcome).toBe(expected('balanced', 'routine', action.rank));
    }
  }, 60_000);

  it('D-410 slice 4a — until the owner switches Auto on, a cell that would run an action ranked 2 or more asks', async () => {
    const f = await fixture();
    const rehearsing = { preset: 'balanced' as const, incident: 'routine' as const, rehearsing: true as const };
    const seen = Object.fromEntries(await Promise.all(ACTIONS.map(async (a) => [a.name, (await f.run(a.recipe.recipe_id, rehearsing)).outcome])));
    // Balanced at Routine runs the read, the task only the owner sees and the record change on its own once Auto is on;
    // in rehearsal only the read does, and Not allowed still refuses.
    expect(seen).toEqual(Object.fromEntries(ACTIONS.map((a) => {
      const on = expected('balanced', 'routine', a.rank);
      return [a.name, on === 'ran' && a.rank >= 2 ? 'asked' : on];
    })));
    expect(seen['a read']).toBe('ran');
    expect(seen['a task only you see']).toBe('asked');
  }, 60_000);

  it('D-410 slice 10, part 4 — the gate reads Auto from the automation\'s dish as it decides: off there, a run whose source '
    + 'says on rehearses; on again, its cells decide; a dish gone, or switched back to today\'s rules, rehearses too', async () => {
    const f = await fixture();
    const dishes = f.context.executeDeps.dishStore!;
    const atRoutine = (automation_id?: string) => ({ preset: 'balanced' as const, incident: 'routine' as const,
      ...(automation_id !== undefined ? { automation_id } : {}) });
    const outcomes = async (automation_id?: string) => Object.fromEntries(await Promise.all(ACTIONS.map(async (a) =>
      [a.name, (await f.run(a.recipe.recipe_id, atRoutine(automation_id))).outcome])));
    const onItsCells = Object.fromEntries(ACTIONS.map((a) => [a.name, expected('balanced', 'routine', a.rank)]));
    const rehearsed = Object.fromEntries(ACTIONS.map((a) => {
      const on = expected('balanced', 'routine', a.rank);
      return [a.name, on === 'ran' && a.rank >= 2 ? 'asked' : on];
    }));
    expect(onItsCells['a task only you see']).toBe('ran');
    expect(await outcomes()).toEqual(onItsCells);
    // Turned off on its dish: the same runs, their sources still saying on, rehearse.
    const { auto: _auto, ...off } = f.desk.ai_automation;
    dishes.set({ ...f.desk, ai_automation: off });
    expect(await outcomes()).toEqual(rehearsed);
    // On again: its cells decide.
    dishes.set(f.desk);
    expect(await outcomes()).toEqual(onItsCells);
    // A dish gone: rehearses. One switched back to today's rules, its Auto left on it: rehearses.
    expect(await outcomes('dsh_gone')).toEqual(rehearsed);
    dishes.set({ ...f.desk, dish_id: 'dsh_back', ai_automation: { ...f.desk.ai_automation, switched_over: false } });
    expect(await outcomes('dsh_back')).toEqual(rehearsed);
  }, 60_000);

  it('⛔ the execute handler hands the catalog gateway the live Auto read beside the pause, so a recipe\'s pack op inside an '
    + 'automation is decided as its kernel ops are', () => {
    const source = readFileSync(fileURLToPath(new URL('../execute-handler.ts', import.meta.url)), 'utf8');
    expect(source).toMatch(new RegExp([
      String.raw`\n\s*\.\.\.\(deps\.aiAutomationPaused !== undefined \? \{ aiAutomationPaused: deps\.aiAutomationPaused \} : \{\}\),`,
      String.raw`\n\s*// D-410 slice 10, part 4 — [^\n]*`,
      String.raw`\n\s*\.\.\.\(deps\.aiAutomationAutoOn !== undefined \? \{ aiAutomationAutoOn: deps\.aiAutomationAutoOn \} : \{\}\),\n`,
    ].join(''), 'u'));
  });

  it('the server pause stops it too, as it stops every run', async () => {
    const f = await fixture();
    f.app.serverState!.setPaused(true);
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine' })).outcome).toBe('refused');
    f.app.serverState!.setPaused(false);
    expect((await f.run('d410-read', { preset: 'balanced', incident: 'routine' })).outcome).toBe('ran');
  }, 60_000);

  it('the predictor agrees with the gate: a step that runs never asks, one that asks still does, nothing ahead', async () => {
    const f = await fixture();
    const lookups = {
      getManifest: (slug: string) => f.context.executeDeps.executorConfig.manifests.get(slug),
      packOps: () => new Map(),
      ownerRuling: (ingredient_id: string, operation_id: string) =>
        readOwnerOperationOverride({ scan: f.context.executeDeps.contractScan!, ingredient_id, operation_id }),
    };
    const grid = { preset: 'balanced' as const, incident: 'routine' as const };
    const predicted = (r: RecipeDefinition) => classifyRecipeAsks(r, f.source(r.recipe_id, grid), lookups as never)[0];
    expect(predicted(ACTIONS[0]!.recipe)).toMatchObject({ verdict: 'never' });
    expect(predicted(ACTIONS[2]!.recipe)).toMatchObject({ verdict: 'never' });
    expect((await f.run('d410-write', grid)).outcome).toBe('ran');
    expect(predicted(ACTIONS[3]!.recipe)).toMatchObject({ verdict: 'still', reason: 'cell' });
    expect((await f.run('d410-assigned', grid)).outcome).toBe('asked');
    const critical = classifyRecipeAsks(ACTIONS[4]!.recipe, f.source('d410-purge', { preset: 'balanced', incident: 'critical' }), lookups as never)[0];
    expect(critical).toMatchObject({ verdict: 'still', reason: 'refused' });
    expect((await f.run('d410-purge', { preset: 'balanced', incident: 'critical' })).outcome).toBe('refused');
    // Outside, the same task is predicted as today's gate decides it, never through the grid.
    expect(classifyRecipeAsks(ACTIONS[3]!.recipe, f.source('d410-assigned'), lookups as never)[0]?.reason).not.toBe('cell');
  }, 60_000);
it('an outside caller cannot say a run is inside an AI automation: a client\'s run keeps its own source', async () => {
    const f = await fixture();
    const grid = { preset: 'balanced' as const, incident: 'normal' as const };
    expect((await f.run('d410-write', grid)).outcome).toBe('asked');
    // A paired client names the same AI automation in its request: the server builds the run\'s source itself.
    const response = await handleRpcExecute(f.context.executeDeps,
      { recipe_id: 'd410-write', execution_source: f.source('d410-write', grid) },
      { user_id: 'owner', client_token_id: 'phone' } as never);
    expect(response.success, JSON.stringify(response.errors)).toBe(true);
    const commit = f.commits().filter((c) => c.ingredient === 'shared-write').at(-1);
    expect(commit?.source.channel).toBe('user');
    expect(commit?.grid).toBeUndefined();
  }, 60_000);

  it('D-410 slice 1b — the owner\'s own rank for a kernel op moves which cell decides, either way (§3.4, 9)', async () => {
    const f = await fixture();
    const routine = { preset: 'balanced' as const, incident: 'routine' as const };
    const normal = { preset: 'balanced' as const, incident: 'normal' as const };
    expect((await f.run('d410-write', routine)).outcome).toBe('ran');
    expect((await f.run('d410-assigned', normal)).outcome).toBe('asked');
    // Raised, the record change asks where its own rank ran; lowered, the task asks nothing where its own rank asked.
    f.app.contractStoreRef!.put('owner_operation', ['shared-write', 'shared-write'], { rank: 5, op_hash: 'fixture-review' });
    f.app.contractStoreRef!.put('owner_operation', ['task-create', 'task-create'], { rank: 2, op_hash: 'fixture-review' });
    expect((await f.run('d410-write', routine)).outcome).toBe('asked');
    expect((await f.run('d410-assigned', normal)).outcome).toBe('ran');
    const commit = f.commits().filter((c) => c.ingredient === 'task-create').at(-1);
    expect(commit?.grid).toMatchObject({ action_rank: 2, cell: 'auto' });
    expect((commit?.grid?.pieces as string[] | undefined)?.[1]).toContain('your rank for this op; Recued proposed 4');
    // Outside every AI automation the rank is read by nothing: the same calls go as they always did.
    expect((await f.run('d410-write')).outcome).toBe('ran');
    expect((await f.run('d410-assigned')).outcome).toBe('asked');
  }, 60_000);

  // The chat's Tier-1 hold is the third place the cell decides. It is driven through the real chat gate, plan store and
  // hold in `d-341-scheduled-prompt-preapproval.test.ts` (D-410 block): here, the composed chat refuses a contract-free
  // system source's Tier-1 writes at its access check, before any ask, until slice 3 gives an automation's turn its tools.
});
