/** What a run leaves for the next run of the same dish (`{{context.recipe.<step>}}`, D-120 Phase 4.5, kept per dish
 *  since D-179 P1) is kept only when the run SUCCEEDED.
 *
 *  The engine always said so (`executeRecipe` emits no snapshot for a failed run), but the server writes its own copy
 *  and until 2026-12-29 wrote it after a failed run too. A recipe that notes its place before it does the work then
 *  moved past work it never did: the next run started after it, as a success. */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { Dish, RecipeDefinition } from '@recued/contracts';
import { createAuditLogStore, createInMemoryCollection } from '@recued/storage';

import { createDishContextStore } from '../dish-context-store.js';
import { createDishStore } from '../dish-store.js';
import { handleExecute, type ExecuteHandlerDeps } from '../execute-handler.js';

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length > 0) cleanups.pop()!(); });

const DISH: Dish = {
  dish_id: 'dsh_pages', recipe_id: 'read-pages', publisher_id: 'me', name: '', is_default: true,
  config_overlay: {}, enabled: true, created_at: 1,
};

/** Reads from where the last run left off, notes where the next one starts, and only THEN does the work. */
const RECIPE = {
  recipe_id: 'read-pages', version: 1, ttl: 0,
  metadata: { name: 'Read pages', description: 'd', author: 'me', supported_platforms: [] },
  variables: { trouble: '' },
  prefetch_steps: [],
  steps: [
    { id: 'start', transform: 'coalesce', values: ['{{context.recipe.next}}', 0] },
    { id: 'next', transform: 'math', operator: 'add', left: '{{step.start}}', right: 100 },
    { id: 'nothing_new', transform: 'template', template: 'x', stop_when: '{{config.trouble}} equal nothing_new' },
    { id: 'work', transform: 'template', template: 'x', fail_on: '{{config.trouble}} equal fails', fail_reason: 'The rows could not be saved.' },
  ],
  output: { sidebar: [] },
} as unknown as RecipeDefinition;

const server = () => {
  const db = new Database(':memory:');
  cleanups.push(() => { db.close(); });
  const dishStore = createDishStore(db);
  const kept = createDishContextStore(db);
  dishStore.set(DISH);
  const deps = {
    recipeStore: { get: () => RECIPE, size: () => 1 },
    executorConfig: { manifests: { get: () => undefined, size: () => 0 }, vault: {} },
    baseVault: {}, instanceId: 's', dishStore, dishContextStore: kept,
    auditLog: createAuditLogStore(createInMemoryCollection() as never, createInMemoryCollection() as never),
  } as unknown as ExecuteHandlerDeps;
  const run = async (trouble = '') => {
    const { success } = await handleExecute(deps, {
      recipe_id: RECIPE.recipe_id, dish_id: DISH.dish_id, trigger_source: 'schedule', config: { trouble },
    } as never);
    return { success, kept: kept.get(DISH.dish_id) };
  };
  return { run };
};

describe('what a run leaves for the next run of its dish', () => {
  it('is what it left when it succeeded', async () => {
    const { run } = server();
    expect(await run()).toEqual({ success: true, kept: { next: 100 } });
    expect(await run()).toEqual({ success: true, kept: { next: 200 } });
  });

  it('⛔ is not touched by a run that failed, so the next run does the same work again', async () => {
    const { run } = server();
    await run();
    expect(await run('fails')).toEqual({ success: false, kept: { next: 100 } });
    expect(await run()).toEqual({ success: true, kept: { next: 200 } });
  });

  it('is still nothing when the first run fails', async () => {
    expect(await server().run('fails')).toEqual({ success: false, kept: null });
  });

  it('is kept by a run that ended early because there was nothing more to do (`stop_when`)', async () => {
    expect(await server().run('nothing_new')).toEqual({ success: true, kept: { next: 100 } });
  });
});
