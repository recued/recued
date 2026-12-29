/** D-432 §6 — the owner's automations as `recued serve` compares them (`automation-conflicts/conflicts.ts`): each dish with
 *  its rules, schedules and timer under the owner's own switches, each recipe's writes as the gates read them, and each
 *  app under the account the dish signs in with.
 *
 *  ⚠ One composition: `compose-listeners.ts` calls it, and so does the composed test's server. */
import { recipeDeclaresAiAutomation, type IngredientManifest } from '@recued/contracts';

import { previewShorthand } from '../ai-automation/record-starts-preview.js';
import { listAutoRun, type AutoRunRpcDeps } from '../auto-run-handler.js';
import { createAutomationConflicts, type AutomationConflictsReader } from '../automation-conflicts/conflicts.js';
import type { MailCollection } from '../collections/mail/mail-collection.js';
import type { DishStore } from '../dish-store.js';
import { bundledPackManifestOf } from '../pack-connection-slots.js';
import { recipeConnectionSlots } from '../recipe-connection-choices.js';
import { listSchedules, type ScheduleHandlerDeps } from '../schedule-handler.js';
import type { AutomationRehearsalStore } from '../storage/automation-rehearsal-store.js';
import { listTriggers } from '../triggers/handler.js';
import type { EventTriggersBundle } from '../composition/bin/wire-event-triggers.js';
import { arrivalOpDepsOf } from './compose-arrival-offers.js';
import type { CollectionContext } from './compose-collection-context.js';
import type { ExecutionContext } from './compose-execution-context.js';

export const automationConflictsOnServer = (from: {
  readonly execution: Pick<ExecutionContext, 'executeDeps' | 'executorConfig'>;
  readonly collection: Pick<CollectionContext, 'collectionRegistry'>;
  readonly dishes: Pick<DishStore, 'list'>;
  readonly triggers: Pick<EventTriggersBundle, 'triggersDeps' | 'getVendorEntities'>;
  readonly schedules: ScheduleHandlerDeps | undefined;
  readonly timers: AutoRunRpcDeps | undefined;
  readonly rehearsal: Pick<AutomationRehearsalStore, 'reviewed'> | undefined;
}): AutomationConflictsReader => {
  const { execution, triggers, schedules, timers, rehearsal } = from;
  const { recipeStore, contractScan, localManifestStore, connectionStore, connectionOperationProfiles, dishGroupStore, packManifestOf } = execution.executeDeps;
  const manifestOf = (slug: string): IngredientManifest | null => execution.executorConfig.manifests.get(slug) ?? null;
  const { mailFactTypes } = triggers.triggersDeps;
  return createAutomationConflicts({
    world: () => ({
      dishes: from.dishes.list(),
      triggers: listTriggers(triggers.triggersDeps),
      clocks: [
        ...(schedules === undefined ? [] : listSchedules(schedules, {}).schedules).flatMap(({ schedule_id, dish_id, enabled }) => (
          dish_id === undefined ? [] : [{ id: schedule_id, dish_id, enabled }])),
        ...(timers === undefined ? [] : listAutoRun(timers).entries).flatMap((timer) => (
          timer.dish_id === null ? [] : [{ id: timer.dish_id, dish_id: timer.dish_id, enabled: timer.enabled && !timer.auto_disabled }])),
      ],
    }),
    recipe: (recipe_id) => recipeStore.get(recipe_id),
    ops: arrivalOpDepsOf(manifestOf, contractScan),
    ...(contractScan !== undefined && connectionStore !== undefined ? {
      accountsOf: (dish, recipe) => {
        const slots = recipeConnectionSlots({
          contractScan, manifests: { get: manifestOf }, displayName: () => undefined, packManifestOf: packManifestOf ?? bundledPackManifestOf, localManifestStore,
          enrolled: new Set(connectionStore.list().filter(({ kind }) => kind === 'api').map(({ name }) => name)),
          ...(connectionOperationProfiles !== undefined ? { profiles: connectionOperationProfiles } : {}),
        })(recipe);
        return new Map(slots.flatMap(({ slot, connections }) => {
          const name = dish.connections?.[slot] ?? connections.find((each) => each.is_default)?.connection_name;
          return name === undefined ? [] : [[slot, name] as const];
        }));
      },
    } : {}),
    addressOf: (mailbox) => {
      const box = from.collection.collectionRegistry.list().find((entry): entry is MailCollection => entry.platform === 'mail' && entry.slug === mailbox);
      return box === undefined || box.accountEmail.trim() === '' ? mailbox : box.accountEmail.trim();
    },
    simulation: {
      installed: (recipe_id) => recipeStore.get(recipe_id) !== null,
      stored: () => recipeStore.listStored(),
      vendorEntities: triggers.getVendorEntities,
      groupOverlay: (group_id) => dishGroupStore?.get(group_id)?.config_overlay,
      recipeAiAutomation: (recipe_id) => recipeDeclaresAiAutomation(recipeStore.get(recipe_id)),
      shorthand: previewShorthand(mailFactTypes !== undefined ? { mailFactTypes } : {}),
      now: () => Date.now(),
    },
    ...(rehearsal !== undefined ? { rehearsalReviewed: (target, review_id) => rehearsal.reviewed(target, review_id) } : {}),
  });
};
