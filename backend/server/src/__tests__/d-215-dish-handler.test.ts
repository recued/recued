/** D-215 — the dish rpc handlers: delete, update, the list's last-outcome
 *  cell, and the history that outlives a dish.
 *
 *  D-215 slice 0 guarded a MANAGED dish (one an automation row minted) from
 *  the rpc. D-319 retired managed dishes — a schedule, trigger or auto-run
 *  timer belongs to a dish and owns none — so every dish is the owner's to
 *  rename, re-set, switch and delete, and the guard went with them.
 *
 *  Spec: D-215 § 6, D-319 § 3.4.
 */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { AI_AUTOMATION_AUTO_SET_BY_SWITCH, type Dish } from '@recued/contracts';
import {
  createAuditLogStore,
  createInMemoryCollection,
  type ActivityEntry,
  type AuditEntry,
  type AuditLogStore,
} from '@recued/storage';
import { createDishStore, type DishStore } from '../dish-store.js';
import { createDishContextStore } from '../dish-context-store.js';
import {
  createDish,
  deleteDish,
  dishHistory,
  listDishes,
  setDishAuto,
  setDishPriceSource,
  updateDish,
  type DishHandlerDeps,
} from '../dish-handler.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const makeDeps = (): DishHandlerDeps & { store: DishStore } => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  return {
    store: createDishStore(db),
    contextStore: createDishContextStore(db),
    now: () => 5_000,
  };
};

const dish = (overrides: Partial<Dish> = {}): Dish => ({
  dish_id: 'dsh_guard1',
  recipe_id: 'recipe-a',
  publisher_id: 'local',
  name: 'queued post',
  is_default: false,
  config_overlay: { text: 'hello' },
  enabled: true,
  created_at: 1_000,
  ...overrides,
});

describe('D-319 — every dish is the owner’s: no dish is guarded', () => {
  it('deletes a dish and clears its continuity snapshot', () => {
    const deps = makeDeps();
    deps.store.set(dish());
    deps.contextStore!.set('dsh_guard1', { some_step: 'prior' } as never);
    expect(deps.contextStore!.get('dsh_guard1')).not.toBeNull();

    expect(deleteDish(deps, 'dsh_guard1')).toEqual({ deleted: true });
    expect(deps.store.get('dsh_guard1')).toBeNull();
    expect(deps.contextStore!.get('dsh_guard1')).toBeNull();
  });

  it('reports a missing dish as not_found', () => {
    expect(() => deleteDish(makeDeps(), 'dsh_nope')).toThrow(/not found/);
    expect(() => updateDish(makeDeps(), 'dsh_nope', { enabled: false })).toThrow(/not found/);
  });

  it('changes a dish’s settings and switch in place', () => {
    const deps = makeDeps();
    deps.store.set(dish());
    const { dish: updated } = updateDish(deps, 'dsh_guard1', {
      config_overlay: { text: 'edited' },
      enabled: false,
    });
    expect(updated.config_overlay).toEqual({ text: 'edited' });
    expect(updated.enabled).toBe(false);
    expect(deps.store.get('dsh_guard1')!.config_overlay).toEqual({ text: 'edited' });
  });

  it('lists every dish of a recipe', async () => {
    const deps = makeDeps();
    deps.store.set(dish());
    deps.store.set(dish({ dish_id: 'dsh_guard2', name: 'assigned' }));
    expect((await listDishes(deps, { recipe_id: 'recipe-a' })).dishes).toHaveLength(2);
  });
});

describe('D-410 slice 3 — a dish is an AI automation only for a recipe that declares support', () => {
  const desk = <T extends DishHandlerDeps>(deps: T): T & Pick<DishHandlerDeps, 'recipeAiAutomation'> =>
    Object.assign(deps, { recipeAiAutomation: (recipe_id: string) => recipe_id === 'front-desk' });
  const balanced = { switched_over: true, grid: { preset: 'balanced' } } as const;

  it('rejects a stale flow review without replacing a newer owner edit', () => {
    const deps = desk(makeDeps());
    const { dish } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local' });
    const paused = { ...balanced, paused: true };
    updateDish(deps, dish.dish_id, { ai_automation: paused, expected_ai_automation: balanced });
    expect(() => updateDish(deps, dish.dish_id, {
      ai_automation: { ...balanced, grid: { preset: 'cautious' } }, expected_ai_automation: balanced,
    })).toThrow(/settings changed/i);
    expect(deps.store.get(dish.dish_id)?.ai_automation).toEqual(paused);
  });

  it('a new dish of a declaring recipe starts switched over with no model chosen, so it hands nothing yet (ruling 15)', () => {
    const deps = desk(makeDeps());
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk' });
    expect(created.ai_automation).toEqual(balanced);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(balanced);
    // Any other recipe's dish keeps today's rules.
    expect(createDish(deps, { recipe_id: 'recipe-a', publisher_id: 'local', name: 'Plain' }).dish).not.toHaveProperty('ai_automation');
  });

  it('refuses settings for a recipe that does not declare support, and a setting the contract does not know', () => {
    const deps = desk(makeDeps());
    expect(() => createDish(deps, { recipe_id: 'recipe-a', publisher_id: 'local', name: 'Plain', ai_automation: balanced }))
      .toThrow(/does not support an AI automation/);
    deps.store.set(dish());
    expect(() => updateDish(deps, 'dsh_guard1', { ai_automation: balanced })).toThrow(/does not support an AI automation/);
    expect(deps.store.get('dsh_guard1')).not.toHaveProperty('ai_automation');
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk' });
    expect(() => updateDish(deps, created.dish_id, { ai_automation: { ...balanced, autopilot: true } })).toThrow(/no setting 'autopilot'/);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(balanced);
  });

  it('made by the switch-on form, it keeps where its leads go and its discount limit, as the page saves them (D-410 part 5b)', () => {
    const deps = desk(makeDeps());
    const crm = { create: 'recued-core/zoho-crm-sales.lead.create', emails_new_leads: true };
    const settings = { ...balanced, model_source_id: 'slot_1', playbook: 'sales', sales: { crm, discount_limit: 12.5 } };
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk', ai_automation: settings });
    expect(created.ai_automation).toEqual(settings);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(settings);
    // A CRM without the owner's answer, or a limit that is not one, makes no dish.
    const made = (sales: Record<string, unknown>) => () => createDish(deps, {
      recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk 2', ai_automation: { ...settings, sales },
    });
    expect(made({ crm: { create: crm.create } })).toThrow(/emails_new_leads/);
    expect(made({ discount_limit: 100 })).toThrow(/discount_limit/);
    expect(deps.store.list().map((row) => row.name)).toEqual(['Desk']);
  });

  it('D-410 part 5e — a price source is set only by its own write: a save keeps it, and refuses another', () => {
    const deps = desk(makeDeps());
    const source = { recipe_id: 'quote-shop', config: { email: 'sender' as const }, section: 'Price', recipe_hash: 'd'.repeat(64) };
    const sales = { discount_limit: 5, largest_total: { currency: 'GBP', amount: '2000.00' } };
    const settings = { ...balanced, playbook: 'sales', sales };
    // Made with one: refused, as nothing has tried it.
    expect(() => createDish(deps, {
      recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk', ai_automation: { ...settings, sales: { ...sales, price_source: source } },
    })).toThrow('A price source is kept from its own form, which tries it on an email first (ai_automation.price_source.set).');
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk', ai_automation: settings });
    expect(created.ai_automation).toEqual(settings);
    // Its own write keeps it, beside the other Sales settings.
    expect(setDishPriceSource(deps, created.dish_id, source)?.ai_automation).toEqual({ ...settings, sales: { ...sales, price_source: source } });
    expect(setDishPriceSource(deps, 'dsh_gone', source)).toBeNull();
    // A save that leaves it out keeps it; one that names it as kept keeps it; one that names another is refused.
    const limit = { ...settings, sales: { ...sales, discount_limit: 8 } };
    expect(updateDish(deps, created.dish_id, { ai_automation: limit }).dish.ai_automation)
      .toEqual({ ...limit, sales: { ...limit.sales, price_source: source } });
    const same = { ...limit, sales: { ...limit.sales, price_source: source } };
    expect(updateDish(deps, created.dish_id, { ai_automation: same }).dish.ai_automation).toEqual(same);
    const other = { ...limit, sales: { ...limit.sales, price_source: { ...source, recipe_hash: 'e'.repeat(64) } } };
    expect(() => updateDish(deps, created.dish_id, { ai_automation: other })).toThrow(/kept from its own form/);
    // Switched to Support with no Sales settings sent, it is still kept for a sales case to come.
    expect(updateDish(deps, created.dish_id, { ai_automation: balanced }).dish.ai_automation)
      .toEqual({ ...balanced, sales: { price_source: source } });
    // Taken away by its own write: an emptied Sales setting goes.
    expect(setDishPriceSource(deps, created.dish_id, null)?.ai_automation).toEqual(balanced);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(balanced);
    // A dish with no AI automation has no price source to keep.
    deps.store.set(dish());
    expect(setDishPriceSource(deps, 'dsh_guard1', source)).toBeNull();
  });

  it('D-410 slice 10, part 4 — Auto is set only by its switch: a save keeps it and refuses another; switched back, it goes, '
    + 'and the automation hears so', () => {
    const ended: string[] = [];
    const deps = Object.assign(desk(makeDeps()), { aiAutomationAutoEnded: (dish_id: string) => { ended.push(dish_id); } });
    const auto = { on_at: 4_000 };
    // Made with Auto on: refused, as nobody reviewed it.
    expect(() => createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk', ai_automation: { ...balanced, auto } }))
      .toThrow(AI_AUTOMATION_AUTO_SET_BY_SWITCH);
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk' });
    // Nor does a save switch it on.
    expect(() => updateDish(deps, created.dish_id, { ai_automation: { ...balanced, auto } })).toThrow(AI_AUTOMATION_AUTO_SET_BY_SWITCH);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(balanced);
    // Its own write keeps it.
    expect(setDishAuto(deps, created.dish_id, auto)?.ai_automation).toEqual({ ...balanced, auto });
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual({ ...balanced, auto });
    expect(setDishAuto(deps, 'dsh_gone', auto)).toBeNull();
    // A save that leaves it out keeps it (a page read before the switch); one that names it as kept keeps it; one that
    // names another is refused, and keeps it.
    const handsOff = { ...balanced, grid: { preset: 'hands_off' } };
    expect(updateDish(deps, created.dish_id, { ai_automation: handsOff }).dish.ai_automation).toEqual({ ...handsOff, auto });
    expect(updateDish(deps, created.dish_id, { ai_automation: { ...handsOff, auto } }).dish.ai_automation).toEqual({ ...handsOff, auto });
    expect(() => updateDish(deps, created.dish_id, { ai_automation: { ...handsOff, auto: { on_at: 4_001 } } }))
      .toThrow(AI_AUTOMATION_AUTO_SET_BY_SWITCH);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual({ ...handsOff, auto });
    // Its dish switched off keeps it, as a pause does: switched on again, it picks up where it was.
    expect(updateDish(deps, created.dish_id, { enabled: false }).dish.ai_automation).toEqual({ ...handsOff, auto });
    expect(updateDish(deps, created.dish_id, { ai_automation: { ...handsOff, paused: true } }).dish.ai_automation)
      .toEqual({ ...handsOff, paused: true, auto });
    expect(ended).toEqual([]);
    // Switched back to today's rules, it goes, and the automation hears so, to end its learned rules.
    expect(updateDish(deps, created.dish_id, { ai_automation: { ...handsOff, switched_over: false } }).dish.ai_automation)
      .toEqual({ ...handsOff, switched_over: false });
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual({ ...handsOff, switched_over: false });
    expect(ended).toEqual([created.dish_id]);
    // Switched over again, it rehearses until its switch: nothing is told.
    expect(updateDish(deps, created.dish_id, { ai_automation: handsOff }).dish.ai_automation).toEqual(handsOff);
    expect(ended).toEqual([created.dish_id]);
    // Taken away by its own write (Turn off Auto), which ends its rules itself: the save path tells nobody.
    setDishAuto(deps, created.dish_id, auto);
    expect(setDishAuto(deps, created.dish_id, null)?.ai_automation).toEqual(handsOff);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(handsOff);
    expect(ended).toEqual([created.dish_id]);
    // A dish with no AI automation has no Auto to keep.
    deps.store.set(dish());
    expect(setDishAuto(deps, 'dsh_guard1', auto)).toBeNull();
    expect(deps.store.get('dsh_guard1')).not.toHaveProperty('ai_automation');
  });

  it('switched back, it keeps its settings; deleted, its cases go with it', () => {
    const forgotten: string[] = [];
    const deps = Object.assign(desk(makeDeps()), { forgetAiAutomation: (dish_id: string) => { forgotten.push(dish_id); } });
    const { dish: created } = createDish(deps, { recipe_id: 'front-desk', publisher_id: 'local', name: 'Desk' });
    const settings = { switched_over: false, grid: { preset: 'balanced' }, model_source_id: 'slot_1', new_sender_floor: true, important: ['@bank.example'] };
    expect(updateDish(deps, created.dish_id, { ai_automation: settings }).dish.ai_automation).toEqual(settings);
    expect(deps.store.get(created.dish_id)!.ai_automation).toEqual(settings);
    expect(deleteDish(deps, created.dish_id)).toEqual({ deleted: true });
    expect(forgotten).toEqual([created.dish_id]);
  });
});

describe('D-215 slice 3 — dishes.list joins the last-outcome cell', () => {
  const withAudit = (): DishHandlerDeps & { store: DishStore; auditLog: AuditLogStore } => {
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    return {
      store: createDishStore(db),
      contextStore: createDishContextStore(db),
      auditLog: createAuditLogStore(
        createInMemoryCollection<AuditEntry>(),
        createInMemoryCollection<ActivityEntry>(),
      ),
      now: () => 5_000,
    };
  };

  const run = (over: Partial<AuditEntry>): AuditEntry => ({
    run_id: 'r1',
    recipe_id: 'recipe-a',
    recipe_hash: 'h',
    started_at: 1_000,
    finished_at: 1_100,
    duration_ms: 100,
    commit_status: 'succeeded',
    config_snapshot: {},
    errors: [],
    trigger_url: null,
    trigger_source: null,
    instance_id: null,
    ...over,
  });

  it('returns the NEWEST run per dish, projected to the cell shape', async () => {
    const deps = withAudit();
    deps.store.set(dish({ dish_id: 'dsh_a' }));
    await deps.auditLog.append(run({ run_id: 'old', dish_id: 'dsh_a', started_at: 1_000 }));
    await deps.auditLog.append(run({
      run_id: 'new', dish_id: 'dsh_a', started_at: 9_000, commit_status: 'failed',
    }));

    const { last_runs } = await listDishes(deps, {});
    expect(last_runs?.['dsh_a']).toEqual({
      run_id: 'new', started_at: 9_000, commit_status: 'failed',
    });
    // ⚠ the projection is deliberately NOT the whole audit row — a
    // config_snapshot on every list row is exactly what it avoids.
    expect(Object.keys(last_runs!['dsh_a']!).sort())
      .toEqual(['commit_status', 'run_id', 'started_at']);
  });

  it('OMITS a never-run dish rather than reporting a null status', async () => {
    const deps = withAudit();
    deps.store.set(dish({ dish_id: 'dsh_fresh' }));
    const { dishes, last_runs } = await listDishes(deps, {});
    expect(dishes).toHaveLength(1);
    expect(last_runs?.['dsh_fresh']).toBeUndefined();
  });

  it('omits the map entirely when no audit store is wired', async () => {
    const deps = makeDeps();
    deps.store.set(dish());
    const res = await listDishes(deps, {});
    expect(res.dishes).toHaveLength(1);
    expect(res.last_runs).toBeUndefined();
  });

  it('scopes the join to the LISTED page, not the whole log', async () => {
    // A recipe_id filter must not leak another recipe's dish into the map.
    const deps = withAudit();
    deps.store.set(dish({ dish_id: 'dsh_a', recipe_id: 'recipe-a' }));
    deps.store.set(dish({ dish_id: 'dsh_b', recipe_id: 'recipe-b' }));
    await deps.auditLog.append(run({ run_id: 'a1', dish_id: 'dsh_a' }));
    await deps.auditLog.append(run({ run_id: 'b1', dish_id: 'dsh_b' }));

    const { last_runs } = await listDishes(deps, { recipe_id: 'recipe-a' });
    expect(Object.keys(last_runs ?? {})).toEqual(['dsh_a']);
  });
});

describe('D-215 slice 5 — dishes.history outlives the dish', () => {
  const withAudit = (): DishHandlerDeps & { store: DishStore; auditLog: AuditLogStore } => {
    const db = new Database(':memory:');
    cleanups.push(() => db.close());
    return {
      store: createDishStore(db),
      contextStore: createDishContextStore(db),
      auditLog: createAuditLogStore(
        createInMemoryCollection<AuditEntry>(),
        createInMemoryCollection<ActivityEntry>(),
      ),
      now: () => 5_000,
    };
  };
  const run = (over: Partial<AuditEntry>): AuditEntry => ({
    run_id: 'r1', recipe_id: 'recipe-a', recipe_hash: 'h',
    started_at: 1_000, finished_at: 1_100, duration_ms: 100,
    commit_status: 'succeeded', config_snapshot: { channel: '#ops' },
    errors: [], trigger_url: null, trigger_source: null, instance_id: null,
    ...over,
  });

  it('⛔ answers for a RETIRED dish — no dish row is consulted at all', async () => {
    // The whole point. A dish the owner removed keeps its history; if this
    // validated the id against the dish store, the case it exists for would
    // be the one case it failed.
    const deps = withAudit();
    await deps.auditLog.append(run({ run_id: 'gone-1', dish_id: 'dsh_retired' }));
    expect(deps.store.get('dsh_retired')).toBeNull();

    const { runs } = await dishHistory(deps, { dish_id: 'dsh_retired' });
    expect(runs.map((r) => r.run_id)).toEqual(['gone-1']);
  });

  it('D-319 — carries the settings each run ran with, and nothing else of the audit row', async () => {
    // A dish's settings are edited in place: what a PAST run used is its
    // `config_snapshot`, never the dish's settings now.
    const deps = withAudit();
    await deps.auditLog.append(run({
      run_id: 'r9', dish_id: 'dsh_a', trigger_source: 'schedule',
      commit_status: 'failed', errors: [{ code: 'BOOM', message: 'it broke' } as never],
    }));
    await deps.auditLog.append(run({ run_id: 'r10', dish_id: 'dsh_a', started_at: 2_000, config_snapshot: undefined as never }));
    const { runs } = await dishHistory(deps, { dish_id: 'dsh_a' });
    const r9 = runs.find((r) => r.run_id === 'r9')!;
    expect(Object.keys(r9).sort()).toEqual(
      ['commit_status', 'config', 'duration_ms', 'error', 'run_id', 'started_at', 'trigger_source'],
    );
    expect(r9.error).toBe('it broke');
    expect(r9.config).toEqual({ channel: '#ops' });
    // A run that recorded none says so, rather than borrowing the dish's.
    expect(runs.find((r) => r.run_id === 'r10')!.config).toBeNull();
  });

  it('returns bounded item counts without copying arbitrary audit fields or accepting impossible totals', async () => {
    const deps = withAudit();
    const counts = { steps_run: 3, steps_skipped: 0, items_total: 3, items_failed: 3 };
    const raw = { ...counts, payload: 'private' };
    await deps.auditLog.append(run({ dish_id: 'dsh_a', run_yield: raw }));
    await deps.auditLog.append(run({ dish_id: 'dsh_a', run_id: 'r2', run_yield: { ...raw, items_failed: 4 } }));
    const { runs } = await dishHistory(deps, { dish_id: 'dsh_a' });
    expect(runs.find(row => row.run_id === 'r1')?.run_yield).toEqual(counts);
    expect(runs.find(row => row.run_id === 'r2')).not.toHaveProperty('run_yield');
  });

  it('newest first, and honours an explicit limit', async () => {
    const deps = withAudit();
    await deps.auditLog.append(run({ run_id: 'old', dish_id: 'dsh_a', started_at: 1_000 }));
    await deps.auditLog.append(run({ run_id: 'new', dish_id: 'dsh_a', started_at: 9_000 }));
    expect((await dishHistory(deps, { dish_id: 'dsh_a' })).runs.map((r) => r.run_id))
      .toEqual(['new', 'old']);
    expect((await dishHistory(deps, { dish_id: 'dsh_a', limit: 1 })).runs.map((r) => r.run_id))
      .toEqual(['new']);
  });

  it('an unknown dish is an EMPTY list, not an error', async () => {
    const deps = withAudit();
    await expect(dishHistory(deps, { dish_id: 'dsh_never' })).resolves.toEqual({ runs: [] });
  });

  it('a missing dish_id is bad_request', async () => {
    await expect(dishHistory(withAudit(), {})).rejects.toThrow(/dish_id is required/);
  });

  it('degrades to empty when no audit store is wired', async () => {
    const deps = makeDeps();
    await expect(dishHistory(deps, { dish_id: 'dsh_a' })).resolves.toEqual({ runs: [] });
  });
});
