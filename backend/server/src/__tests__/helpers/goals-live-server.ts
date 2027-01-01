/** Goals on a live test server, composed as `recued serve` composes them (`goalInputs`). The server itself is
 *  `bootMailFactsServer`'s; what tests do there with a shipped pack is in `goals-live-packs.ts`. */
import { startsOnItsOwn } from '@recued/contracts';

import { bundledPacksShippingRecipe } from '../../bundled-pack-source.js';
import { serverPackOperations } from '../../pack-operation-source.js';
import { createDishAutomation } from '../../dish-automation.js';
import { mainDishFor } from '../../dish-handler.js';
import { ownRecipeIdsOf } from '../../owner-check-recipe.js';
import { deleteSchedule, listSchedules, updateSchedule, type ScheduleHandlerDeps } from '../../schedule-handler.js';
import { createScheduleStore } from '../../schedule-store.js';
import { buildPackOpResolution } from '../../pack-inventory.js';
import { unattendedConnectionProblem } from '../../recipe-capability-wiring.js';
import { createUnattendedSettingsGate } from '../../unattended-settings-gate.js';
import { automationConflictsOnServer } from '../../serve/compose-automation-conflicts.js';
import { composeGoals, dishStartsReader, goalInputs, type ComposedGoals, type ComposeGoalsInput } from '../../serve/compose-goals.js';
import type { bootMailFactsServer } from './mail-facts-live-server.js';

export type LiveServer = Awaited<ReturnType<typeof bootMailFactsServer>>;

/** The owner's schedules, bound to their dishes as `compose-listeners.ts` binds them, with what each needs to run on its own. */
const schedulesOn = ({ storage, execution, triggers, dishDeps }: LiveServer): ScheduleHandlerDeps => {
  const { recipeStore } = execution.executeDeps;
  const schedules: ScheduleHandlerDeps = { store: createScheduleStore(storage.db!), instanceId: 'goals-live', serverTimeZone: () => 'UTC', mainDish: (input) => mainDishFor(dishDeps, input) };
  dishDeps.recipeInstall = (recipe_id) => {
    const recipe = recipeStore.get(recipe_id); const installed = recipeStore.getStored(recipe_id) !== null;
    return recipe === null ? null : { installed, startsOnItsOwn: startsOnItsOwn(recipe), name: recipe.metadata?.name?.trim() || recipe_id, packs: installed || !startsOnItsOwn(recipe) ? [] : bundledPacksShippingRecipe(recipe_id) };
  };
  dishDeps.automation = createDishAutomation({
    triggers: { store: triggers.store, reconcile: triggers.reconcile, rebuild: () => triggers.dispatcher.rebuild() },
    schedules: { list: () => listSchedules(schedules, {}).schedules, setEnabled: (id, enabled) => { updateSchedule(schedules, id, { enabled }); }, remove: (id) => { deleteSchedule(schedules, id); } },
    ...(storage.eventBus !== undefined ? { eventBus: storage.eventBus } : {}),
  });
  const gate = createUnattendedSettingsGate({
    recipeOf: (recipe_id) => recipeStore.get(recipe_id), dishOf: (dish_id) => dishDeps.store.get(dish_id), mainDishOf: (recipe_id) => dishDeps.store.getDefault(recipe_id),
    groupOverlayOf: (group_id) => dishDeps.groupStore?.get(group_id)?.config_overlay, ownRowsOf: (dish_id) => dishDeps.automation?.ownRows?.(dish_id) ?? 0,
    connectionProblemOf: ({ recipe, config, dish }) => unattendedConnectionProblem(recipe, config, { ...execution.executeDeps, dishChoices: dish?.connections !== undefined ? { choices: dish.connections, label: dish.label } : null }),
  });
  dishDeps.unattendedSettings = gate; schedules.unattendedSettings = gate;
  return schedules;
};
export const schedulesOf = (live: LiveServer) => listSchedules({ store: createScheduleStore(live.storage.db!), instanceId: 'goals-live', serverTimeZone: () => 'UTC' }, {}).schedules;

/** What goals are composed from there. */
export const goalInputsOn = (live: LiveServer): ComposeGoalsInput => {
  const { storage, app, execution, triggers, collection } = live; const scheduleDeps = schedulesOn(live);
  // As `compose-listeners.ts` does before it composes the goals (D-432).
  live.dishDeps.conflicts = automationConflictsOnServer({ execution, collection, dishes: live.dishDeps.store, triggers, schedules: scheduleDeps, timers: undefined, rehearsal: undefined });
  return goalInputs({
    dishDeps: live.dishDeps, scheduleDeps,
    storage, app, execution, collection, aiAutomation: () => live.automation?.service, startsNow: dishStartsReader({ triggers: triggers.store, schedules: () => listSchedules(scheduleDeps, {}).schedules }),
    preapprovals: () => live.triggerPreapprovals.list('goals.look'),
    stepsOf: async (trigger) => (await live.triggerPreapprovals.choices({ trigger }, 'goals.draft')).recipes,
    number: {
      recipeOf: (id) => execution.executeDeps.recipeStore.get(id), ownRecipeIds: () => ownRecipeIdsOf(execution.executeDeps.recipeStore),
      packOperations: serverPackOperations(execution.executeDeps),
      opDeps: () => ({ manifestOf: (slug: string) => execution.executorConfig.manifests.get(slug),
        packs: buildPackOpResolution(() => execution.executeDeps.contractScan!('installed_pack', []), (slug) => execution.executorConfig.manifests.get(slug) ?? null) }),
    },
  })!;
};

/** `again`: a server that starts again on the same stores. Its notification block is the first one's, which keeps the
 *  answers the first goals took: a server that really restarts has a new one. */
export const composeGoalsOn = (live: LiveServer, over: { readonly again?: boolean; readonly now?: () => number; readonly soonMs?: number } = {}): ComposedGoals => {
  const inputs = goalInputsOn(live);
  const block = over.again === true ? { ...inputs.block, registerAskHandler: () => undefined } : inputs.block;
  const goals = composeGoals({ ...inputs, block, timeZone: () => 'UTC', quiet: () => false, soonMs: over.soonMs ?? 200, ...(over.now !== undefined ? { now: over.now } : {}) });
  live.app.goalsRef!.current = goals.chat;
  return goals;
};
