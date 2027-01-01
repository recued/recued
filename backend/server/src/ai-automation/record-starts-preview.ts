/** D-410 ruling 17, part 4c's second step — what a change would let an AI automation's records start, worked out before
 *  the change is made, so that Recued tells the owner first (spec §6.1).
 *
 *  The app sends the request it is about to send. Recued makes the change on a copy, as the change's own handler makes
 *  it, and compares what each AI automation's records start before and after:
 *  - a dish made or changed: its rules come from the reconcile the server runs (`reconcileDeclarativeTriggers`), on a
 *    copy of the rules, with the dishes as they would be; a dish's switch sets every rule of it, as `switchRows` does;
 *  - a rule made or changed: as `triggers.create` and `triggers.update` make it (a rule that names no dish takes its
 *    recipe's main dish, made if there is none, its own rules off);
 *  - an Always allow turned on: that rule acts without asking;
 *  - (slice 2b) a rehearsal's reviewed activation: its trigger's switch and pattern as reviewed, read from the
 *    rehearsal store, as the activation applies them; an ask answered "Always allow for this trigger": the rule its
 *    offer names acts without asking, read from the held run's checkpoint, as `grantOffer` reads it;
 *  - (slice 2c) a recipe written, by a Kitchen save or a reviewed release's activation (read from the release store):
 *    the reconcile the store's write sets off, with the recipe as written, so a rule whose declaration changed is
 *    re-pointed with the owner's switch (D-296) and one it adds starts off; what its new steps make; and each Always
 *    allow on it held to the version it was given for, as the Contracts page reads it;
 *  - (slice 2d) a recipe installed from Discover: the same, with the recipe the install would save, read from the
 *    marketplace as the install reads it; a reviewed dependency update's apply: the same, with each recipe its staged
 *    plan would write, read from the update store as the apply reads it; and a pack's install, by its manifest or
 *    from the marketplace: the same, with each recipe the install would write, read by its own walk run as a plan
 *    (`packInstallWrites`), which writes nothing.
 *  What the change adds is what it warns of: a recipe an automation's records would start and do not now, and one
 *  they start now that would act without asking. A change that adds neither warns of nothing.
 *
 *  Spec: D-410 §6.1, §12 (part 4c). */
import {
  aiAutomationRecordKinds,
  newDishAiAutomation,
  aiAutomationKeepingPriceSource, parseDishAiAutomation,
  readTriggerPreapprovalOffer,
  switchedOverAiAutomation,
  TRIGGER_PREAPPROVAL_OPTION_ID,
  type AiAutomationRecordStartChange,
  type AiAutomationRecordStartsPreview,
  type AiAutomationRecordStartsPreviewRequest,
  type ConnectionVendorEntity,
  type Dish,
  type EventTrigger,
  type RecipeDefinition,
  type TriggerPreapprovalView,
  type WorkEntityKind,
} from '@recued/contracts';
import { parseRecipe } from '@recued/recipes';

import { checkInlineOpSteps } from '../op-step-save-check.js';
import { triggerPreapprovalRecipeSha256 } from '../trigger-preapproval-rpc.js';
import { dishTriggerSettings, reconcileDeclarativeTriggers, type StoredRecipeRowLike } from '../triggers/declarative-reconciler.js';
import { compileShorthand } from '../triggers/handler.js';
import type { EventTriggersStore } from '../triggers/store.js';
import { aiAutomationNameOf } from './automation-name.js';
import { livePreapprovalsByRule, walkRecordStarts, type ReachedRule, type RecordStartRule } from './record-starts.js';

/** A recipe as a change writes it (slice 2c): under the publisher it is written as, with the kinds of work record its
 *  steps would make. */
export interface WrittenRecipe {
  readonly recipe_id: string;
  readonly publisher_id: string;
  readonly definition: RecipeDefinition;
  readonly makes: readonly WorkEntityKind[];
}

/** The rules, dishes and Always allows the walk reads: now, or as a change would leave them. */
export interface RecordStartsWorld {
  readonly dishes: readonly Dish[];
  /** Each rule with `enabled` as the owner has it (a rule a reviewed run parks reads off and is the owner's still). */
  readonly triggers: readonly EventTrigger[];
  /** The rules whose Always allow is on. */
  readonly acting: ReadonlySet<string>;
  /** Slice 2c — the recipes the change writes, by id: installed, and making what their new steps make. */
  readonly written?: ReadonlyMap<string, WrittenRecipe>;
}

/** The id a dish the change would make goes by, and a rule it would make: neither is a real one, and neither is shown. */
export const NEW_DISH_ID = 'dsh_record_starts_new';
export const NEW_TRIGGER_ID = 'trg_record_starts_new';

/** A rule that is on, as a fire finds it: the owner has it on, its recipe is installed, and its dish, when it names
 *  one, is there and on. The What it does list and the warning read the same rule. */
export const ruleIsOn = (
  trigger: Pick<EventTrigger, 'enabled' | 'recipe_id' | 'dish_id'>,
  dishOf: (dish_id: string) => Pick<Dish, 'enabled'> | null | undefined,
  installed: (recipe_id: string) => boolean,
): boolean => {
  if (!trigger.enabled || !installed(trigger.recipe_id)) return false;
  if (trigger.dish_id === undefined || trigger.dish_id === null) return true;
  const dish = dishOf(trigger.dish_id);
  return dish !== null && dish !== undefined && dish.enabled !== false;
};

const asRule = (trigger: EventTrigger): RecordStartRule => ({
  trigger_id: trigger.trigger_id, recipe_id: trigger.recipe_id, pattern: trigger.pattern,
  ...(trigger.dish_id !== undefined && trigger.dish_id !== null ? { dish_id: trigger.dish_id } : {}),
});

/** The world's rules that are on. A recipe the change writes is installed once it is written. */
export const rulesOnIn = (world: RecordStartsWorld, installed: (recipe_id: string) => boolean): RecordStartRule[] => {
  const dishes = new Map(world.dishes.map((dish) => [dish.dish_id, dish]));
  const installedIn = (recipe_id: string): boolean => world.written?.has(recipe_id) === true || installed(recipe_id);
  return world.triggers.filter((trigger) => ruleIsOn(trigger, (id) => dishes.get(id), installedIn)).map(asRule);
};

/** The world's AI automations whose records can be made: switched over, on, and told where their AI runs, each with
 *  the kinds its grid lets it make. A paused one counts: a pause ends. One with no model chosen does not: it hands
 *  nothing until the owner chooses where its AI runs (§1, ruling 14), so it makes no record. A model is chosen only by
 *  `dishes.create` and `dishes.update`, both previewed, so the warning stands there, whichever door made the dish: a
 *  schedule, a timer or a rule makes a declaring recipe's main dish switched over with none. */
export const automationsIn = (world: RecordStartsWorld): Array<{ readonly dish: Dish; readonly kinds: WorkEntityKind[] }> =>
  world.dishes.flatMap((dish) => {
    if (dish.enabled === false) return [];
    const settings = switchedOverAiAutomation(dish);
    return settings === undefined || settings.model_source_id === undefined
      ? [] : [{ dish, kinds: aiAutomationRecordKinds(settings.grid) }];
  });

/** A rule a change would add to what an automation's records start: `starts`, its records would start it and do not
 *  now; `acts`, they start it now, and it would act without asking. */
export interface GainedRule extends ReachedRule {
  readonly gained: 'starts' | 'acts';
}

export interface AutomationGains {
  readonly dish: Dish;
  readonly kinds: readonly WorkEntityKind[];
  readonly gained: readonly GainedRule[];
  /** A recipe further along than the walk follows would start, and does not now. */
  readonly deeper: boolean;
}

/** What a change adds, for each automation the world after it holds. An automation it adds nothing for is left out. */
export const recordStartsGained = (input: {
  readonly before: RecordStartsWorld;
  readonly after: RecordStartsWorld;
  readonly installed: (recipe_id: string) => boolean;
  readonly makes: (recipe_id: string) => readonly WorkEntityKind[];
}): AutomationGains[] => {
  const walk = (world: RecordStartsWorld, automation_id: string, kinds: readonly WorkEntityKind[]) => walkRecordStarts({
    kinds,
    // A recipe the change writes makes what its new steps make.
    makes: (recipe_id) => world.written?.get(recipe_id)?.makes ?? input.makes(recipe_id),
    // Its own dish's rules take its mail: never its records' (as What it does reads them).
    rules: rulesOnIn(world, input.installed).filter((rule) => rule.dish_id !== automation_id),
  });
  const was = new Map(automationsIn(input.before).map((each) => [each.dish.dish_id, each.kinds]));
  return automationsIn(input.after).flatMap(({ dish, kinds }) => {
    const before = was.has(dish.dish_id) ? walk(input.before, dish.dish_id, was.get(dish.dish_id)!) : { reached: [], deeper: false };
    const after = walk(input.after, dish.dish_id, kinds);
    const reachedBefore = new Set(before.reached.map((each) => each.rule.trigger_id));
    const gained = after.reached.flatMap((each): GainedRule[] => {
      const id = each.rule.trigger_id;
      if (!reachedBefore.has(id)) return [{ ...each, gained: 'starts' }];
      return input.after.acting.has(id) && !input.before.acting.has(id) ? [{ ...each, gained: 'acts' }] : [];
    });
    const deeper = after.deeper && !before.deeper;
    return gained.length > 0 || deeper ? [{ dish, kinds, gained, deeper }] : [];
  });
};

/** A rule's `on` as compiled: what it starts on, and the values and fields that narrow it. */
type CompiledShorthand = Pick<EventTrigger, 'pattern' | 'filter' | 'fields'>;

/** What the copy is made with: where the server reads each piece. */
export interface RecordStartsSimulationDeps {
  readonly installed: (recipe_id: string) => boolean;
  /** The installed recipes, as the reconcile reads them. */
  readonly stored: () => StoredRecipeRowLike[];
  readonly vendorEntities: () => ReadonlyArray<Pick<ConnectionVendorEntity, 'vendor' | 'entity' | 'crm_alias'>>;
  readonly groupOverlay: (group_id: string) => Readonly<Record<string, unknown>> | undefined;
  /** D-410 slice 3 — whether a recipe declares support: a new dish of it starts switched over. */
  readonly recipeAiAutomation: (recipe_id: string) => boolean;
  /** A rule's `on`, compiled as `triggers.create` compiles it: null when the request gives none, `refused` when the
   *  rpc would refuse it. */
  readonly shorthand: (args: Readonly<Record<string, unknown>>) => CompiledShorthand | null | 'refused';
  readonly now: () => number;
}

/** A rule's `on`, compiled as `triggers.create` and `triggers.update` compile it (`compileShorthand`), with the mail
 *  fact types they read: `refused` where they refuse it. */
export const previewShorthand = (options: Parameters<typeof compileShorthand>[1]) =>
  (args: Readonly<Record<string, unknown>>): CompiledShorthand | null | 'refused' => {
    try {
      return compileShorthand(args, options);
    } catch {
      return 'refused';
    }
  };

/** The rules, on a copy, with the store's own shape: the reconcile runs on it as on the server's. `rename` is the
 *  copy's own: a rule given another id, as it is. */
const copyOf = (rows: readonly EventTrigger[]): EventTriggersStore & { rename(from: string, to: string): void } => {
  const byId = new Map(rows.map((row) => [row.trigger_id, { ...row }]));
  const list = (): EventTrigger[] => [...byId.values()].sort((a, b) => a.created_at - b.created_at);
  return {
    rename: (from, to) => {
      const row = byId.get(from);
      if (row === undefined) return;
      byId.delete(from);
      byId.set(to, { ...row, trigger_id: to });
    },
    create: (row) => {
      const made: EventTrigger = {
        trigger_id: row.trigger_id, recipe_id: row.recipe_id, publisher_id: row.publisher_id, pattern: row.pattern,
        enabled: row.enabled, created_at: row.created_at, last_fired_at: null, last_error: null, origin: row.origin ?? 'user',
        ...(row.dish_id !== undefined && row.dish_id !== null ? { dish_id: row.dish_id } : {}),
        ...(row.filter !== undefined && row.filter !== null ? { filter: row.filter } : {}),
        ...(row.fields !== undefined && row.fields !== null ? { fields: row.fields } : {}),
        ...(row.fills !== undefined ? { fills: row.fills } : {}),
      };
      byId.set(row.trigger_id, made);
      return made;
    },
    update: (trigger_id, patch) => {
      const row = byId.get(trigger_id);
      if (row === undefined) return null;
      const next: EventTrigger = { ...row };
      if (patch.enabled !== undefined) next.enabled = patch.enabled;
      if (patch.pattern !== undefined) next.pattern = patch.pattern;
      if (patch.filter === null) delete next.filter;
      else if (patch.filter !== undefined) next.filter = patch.filter;
      if (patch.fields === null) delete next.fields;
      else if (patch.fields !== undefined) next.fields = patch.fields;
      if (patch.dish_id === null) delete next.dish_id;
      else if (patch.dish_id !== undefined) next.dish_id = patch.dish_id;
      byId.set(trigger_id, next);
      return next;
    },
    remove: (trigger_id) => byId.delete(trigger_id),
    get: (trigger_id) => byId.get(trigger_id) ?? null,
    list,
    listEnabled: () => list().filter((row) => row.enabled),
    ownerEnabled: (trigger_id) => byId.get(trigger_id)?.enabled === true,
    count: () => byId.size,
  };
};

type Request = Readonly<Record<string, unknown>>;
const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined;
const settingsOf = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** A dish's AI automation as a request sets it, or undefined where the server refuses it: one it cannot read, or one
 *  for a recipe that does not declare support (`requireDishAiAutomation`). */
const aiAutomationOf = (
  deps: Pick<RecordStartsSimulationDeps, 'recipeAiAutomation'>,
  recipe_id: string,
  value: unknown,
  stored: Dish['ai_automation'],
): Dish['ai_automation'] | undefined => {
  if (!deps.recipeAiAutomation(recipe_id)) return undefined;
  const parsed = parseDishAiAutomation(value);
  // D-410 part 5e — and its price source kept as the dish holds it, as `updateDish` refuses another.
  return parsed.ok ? aiAutomationKeepingPriceSource(stored?.inbox ? { ...parsed.value, inbox: stored.inbox } : parsed.value, stored) ?? undefined : undefined;
};

/** A field the handler refuses when it is given and not of its type. */
const malformed = (value: unknown, type: 'string' | 'boolean'): boolean => value !== undefined && typeof value !== type;

/** What a change's request does not say, read by the server first: (slice 2b) the trigger an activation would apply,
 *  as reviewed, or the rules an ask's "Always allow" would let act without asking; (slice 2c) the recipes a save or a
 *  release's activation would write, and (2d) an install from Discover, a reviewed update's apply or a pack's install,
 *  with every Always allow as that write would leave it (`preapprovalsAsWritten`). */
export type RecordStartsResolved =
  | { readonly kind: 'rule'; readonly trigger_id: string; readonly enabled: boolean; readonly pattern: string }
  | { readonly kind: 'grant'; readonly trigger_ids: readonly string[] }
  | {
    readonly kind: 'recipes';
    readonly recipes: readonly WrittenRecipe[];
    readonly preapprovals: readonly TriggerPreapprovalView[];
  };

/** A recipe as the reconcile reads it from the store. */
const storedRow = (recipe: WrittenRecipe): StoredRecipeRowLike => ({
  recipe_id: recipe.recipe_id, publisher_id: recipe.publisher_id, recipe_json: JSON.stringify(recipe.definition),
});

/** The reconcile's own key for a dish's rules: its recipe's, under its publisher, for that dish. */
const dishKeyOf = (row: Pick<EventTrigger, 'publisher_id' | 'recipe_id' | 'dish_id'>): string =>
  JSON.stringify([row.publisher_id, row.recipe_id, row.dish_id ?? null]);

const groupBy = <T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(keyOf(item), [...groups.get(keyOf(item)) ?? [], item]);
  return groups;
};

/** The world as the change would leave it, or null when the request is one its handler refuses (it changes nothing). */
export const simulateRecordStartChange = (
  deps: RecordStartsSimulationDeps,
  world: RecordStartsWorld,
  method: AiAutomationRecordStartChange,
  request: Request,
  resolved?: RecordStartsResolved,
): RecordStartsWorld | null => {
  const dishes = [...world.dishes];
  const store = copyOf(world.triggers);
  const acting = new Set(world.acting);
  // Slice 2c — the recipes a write would leave in the store, each in its own place: the reconcile reads them so.
  const written = resolved?.kind === 'recipes'
    ? new Map(resolved.recipes.map((recipe) => [recipe.recipe_id, recipe]))
    : undefined;
  const listStored = written === undefined ? deps.stored : (): StoredRecipeRowLike[] => {
    const rows = deps.stored().map((row) => {
      const recipe = written.get(row.recipe_id);
      return recipe === undefined ? row : storedRow(recipe);
    });
    for (const recipe of written.values()) {
      if (!rows.some((row) => row.recipe_id === recipe.recipe_id)) rows.push(storedRow(recipe));
    }
    return rows;
  };
  // The reconcile, as the server runs it after a dish is made or changed, or a recipe written, with the dishes and
  // recipes as they would be.
  const reconcile = (): void => {
    const recipeRows = (): EventTrigger[] => store.list().filter((row) => row.origin === 'recipe');
    const was = recipeRows();
    reconcileDeclarativeTriggers({
      store, listStored, getVendorEntities: deps.vendorEntities, now: deps.now,
      listDishes: () => dishes.map((dish) => dishTriggerSettings(dish, deps.groupOverlay)),
    });
    // D-296 — the one rule of a dish whose one declaration changed is carried over: made anew, under a new id, with
    // the owner's switch. The copy gives it back the id it had, so the walk reads it as that rule re-pointed (as
    // `triggers.update` re-points one). Its Always allows stay with the id it had on the server, and end with it.
    const now = groupBy(recipeRows(), dishKeyOf);
    for (const [key, before] of groupBy(was, dishKeyOf)) {
      const after = now.get(key) ?? [];
      if (before.length !== 1 || after.length !== 1 || store.get(before[0]!.trigger_id) !== null) continue;
      store.rename(after[0]!.trigger_id, before[0]!.trigger_id);
      acting.delete(before[0]!.trigger_id);
    }
  };
  // A dish's switch sets every rule of it (`switchRows`).
  const switchRows = (dish_id: string, enabled: boolean): void => {
    for (const row of store.list()) if (row.dish_id === dish_id) store.update(row.trigger_id, { enabled });
  };
  // A dish as `dishes.create` makes it: on unless the request says off, and switched over when its recipe declares
  // support and the request sets none.
  const makeDish = (body: Request, dish_id: string): Dish | null => {
    const recipe_id = text(body.recipe_id);
    if (recipe_id === undefined || !deps.installed(recipe_id)) return null;
    if (malformed(body.name, 'string') || malformed(body.enabled, 'boolean') || malformed(body.group_id, 'string')) return null;
    const ai = body.ai_automation !== undefined
      ? aiAutomationOf(deps, recipe_id, body.ai_automation, undefined)
      : deps.recipeAiAutomation(recipe_id) ? newDishAiAutomation() : undefined;
    if (body.ai_automation !== undefined && ai === undefined) return null;
    const group_id = text(body.group_id);
    return {
      dish_id, recipe_id, publisher_id: text(body.publisher_id) ?? '', name: typeof body.name === 'string' ? body.name : '',
      is_default: !dishes.some((dish) => dish.recipe_id === recipe_id && dish.is_default),
      config_overlay: settingsOf(body.config_overlay) ?? {}, enabled: body.enabled !== false, created_at: deps.now(),
      ...(group_id !== undefined ? { group_id } : {}),
      ...(ai !== undefined ? { ai_automation: ai } : {}),
    };
  };
  switch (method) {
    case 'dishes.create': {
      const dish = makeDish(request, NEW_DISH_ID);
      if (dish === null) return null;
      dishes.push(dish);
      reconcile();
      if (dish.enabled) switchRows(dish.dish_id, true);
      break;
    }
    case 'dishes.update': {
      const at = dishes.findIndex((dish) => dish.dish_id === request.dish_id);
      if (at < 0 || malformed(request.name, 'string') || malformed(request.enabled, 'boolean')) return null;
      if (request.group_id !== undefined && request.group_id !== null && typeof request.group_id !== 'string') return null;
      const next: Dish = { ...dishes[at]! };
      if (typeof request.name === 'string') next.name = request.name;
      if (request.config_overlay !== undefined) {
        const overlay = settingsOf(request.config_overlay);
        if (overlay === undefined) return null;
        next.config_overlay = overlay;
      }
      if (typeof request.enabled === 'boolean') next.enabled = request.enabled;
      if (request.group_id === null) delete next.group_id;
      else if (typeof request.group_id === 'string') next.group_id = request.group_id;
      if (request.ai_automation !== undefined) {
        const ai = aiAutomationOf(deps, next.recipe_id, request.ai_automation, dishes[at]!.ai_automation);
        if (ai === undefined) return null;
        next.ai_automation = ai;
      }
      dishes[at] = next;
      // As `updateDish` hands it on: the switch named (`switched`, which sets every rule of the dish on or off as the
      // dish is), else its settings (`settingsChanged`); a change of neither moves no rule.
      if (typeof request.enabled === 'boolean') {
        reconcile();
        switchRows(next.dish_id, next.enabled);
      } else if (request.config_overlay !== undefined || request.group_id !== undefined) reconcile();
      break;
    }
    case 'triggers.create': {
      const recipe_id = text(request.recipe_id);
      const compiled = deps.shorthand(request);
      if (compiled === 'refused' || (compiled !== null && request.pattern !== undefined)) return null;
      const pattern = compiled?.pattern ?? text(request.pattern);
      const publisher_id = text(request.publisher_id);
      if (recipe_id === undefined || publisher_id === undefined || pattern === undefined) return null;
      // Its own `filter` narrows a `pattern`; an `on` is narrowed by its `where`.
      const filter = compiled?.filter ?? settingsOf(request.filter);
      if (request.filter !== undefined && (compiled !== null || filter === undefined)) return null;
      const overlay = request.config_overlay === undefined || request.config_overlay === null
        ? {} : settingsOf(request.config_overlay);
      if (overlay === undefined) return null;
      let dish_id = text(request.dish_id);
      // Settings belong to the dish: a rule given a dish and settings is refused. (One given settings that differ
      // from its main dish's is refused too, and is previewed as made.)
      if (dish_id !== undefined && Object.keys(overlay).length > 0) return null;
      if (dish_id === undefined) {
        // The recipe's main dish; one is made when there is none, on, with its own rules off (`mainDishFor`).
        const main = dishes.find((dish) => dish.recipe_id === recipe_id && dish.is_default);
        if (main !== undefined) dish_id = main.dish_id;
        else {
          const made = makeDish({ recipe_id, publisher_id, config_overlay: overlay }, NEW_DISH_ID);
          if (made === null) return null;
          dishes.push(made);
          reconcile();
          dish_id = made.dish_id;
        }
      } else if (!dishes.some((dish) => dish.dish_id === dish_id && dish.recipe_id === recipe_id)) return null;
      store.create({
        trigger_id: NEW_TRIGGER_ID, recipe_id, publisher_id, pattern,
        enabled: request.enabled === undefined ? true : request.enabled === true, dish_id, created_at: deps.now(),
        ...(filter !== undefined ? { filter } : {}), ...(compiled?.fields !== undefined ? { fields: compiled.fields } : {}),
        ...(text(request.fills) !== undefined ? { fills: text(request.fills) } : {}),
      });
      break;
    }
    case 'triggers.update': {
      const trigger_id = text(request.trigger_id);
      const row = trigger_id === undefined ? null : store.get(trigger_id);
      // A rule has no settings of its own: `triggers.update` refuses them.
      if (row === null || request.config_overlay !== undefined) return null;
      const compiled = deps.shorthand(request);
      if (compiled === 'refused' || (compiled !== null && request.pattern !== undefined)) return null;
      // A recipe's own rule is changed in its recipe: `triggers.update` refuses an `on` for it, and a move to another
      // dish; a rule moves only to a dish of its own recipe.
      if (compiled !== null && row.origin === 'recipe') return null;
      if (request.dish_id !== undefined) {
        const dish_id = text(request.dish_id);
        if (dish_id === undefined || (row.origin === 'recipe' && row.dish_id !== dish_id)) return null;
        if (!dishes.some((dish) => dish.dish_id === dish_id && dish.recipe_id === row.recipe_id)) return null;
      }
      const pattern = compiled?.pattern ?? text(request.pattern);
      if (request.pattern !== undefined && pattern === undefined) return null;
      store.update(row.trigger_id, {
        ...(request.enabled !== undefined ? { enabled: request.enabled === true } : {}),
        // On the owner's own rule, what narrowed the old pattern never carries over.
        ...(pattern !== undefined ? { pattern, ...(row.origin !== 'recipe' ? { filter: compiled?.filter ?? null, fields: compiled?.fields ?? null } : {}) } : {}),
        ...(typeof request.dish_id === 'string' ? { dish_id: request.dish_id } : {}),
      });
      break;
    }
    case 'collection.contract.grantTriggerPreapproval': {
      const trigger = settingsOf(request.trigger);
      if (trigger?.kind !== 'event_trigger' || typeof trigger.trigger_id !== 'string') return null;
      acting.add(trigger.trigger_id);
      break;
    }
    case 'automation.rehearsal.activate': {
      // A reviewed trigger applied, as `automation-rehearsal-host.ts` `apply` writes it: its switch and its pattern. A
      // schedule or a timer runs on the clock, never on a record; a review the activation would not apply, or a rule
      // gone, changes nothing.
      if (resolved?.kind !== 'rule') return null;
      const { trigger_id, enabled, pattern } = resolved;
      if (store.update(trigger_id, { enabled, pattern }) === null) return null;
      break;
    }
    case 'notification.submitAnswer': {
      // "Always allow for this trigger": each rule its offer names acts without asking once it is answered
      // (`grantOffer`), as one turned on from the Contracts page does. Any other answer grants nothing.
      if (resolved?.kind !== 'grant') return null;
      for (const trigger_id of resolved.trigger_ids) acting.add(trigger_id);
      break;
    }
    case 'recipe.save':
    case 'recipe.release.activate':
    case 'recipe.installBySlug':
    case 'packs.update.apply':
    case 'packs.install':
    case 'packs.installBySlug': {
      // A recipe written, as the store hands the write to the reconcile (`setOnMutated`): its rules made again from
      // its declarations, the one a changed declaration re-points keeping the owner's switch (D-296) and one it adds
      // starting off; its Always allows as the write leaves them. A write the handler refuses, or a review the
      // activation would not apply, writes nothing.
      if (written === undefined || resolved?.kind !== 'recipes') return null;
      acting.clear();
      for (const trigger_id of livePreapprovalsByRule(resolved.preapprovals).keys()) acting.add(trigger_id);
      reconcile();
      break;
    }
  }
  return { dishes, triggers: store.list(), acting, ...(written !== undefined ? { written } : {}) };
};

/** What a preview reads, besides the copy's own pieces. */
export interface RecordStartsPreviewDeps extends RecordStartsSimulationDeps {
  readonly dishes: () => readonly Dish[];
  /** Every rule, each with the owner's switch on it. */
  readonly triggers: () => readonly EventTrigger[];
  /** Every trigger's pre-approval with its state now, as the Contracts page lists them. */
  readonly preapprovals: () => Promise<readonly TriggerPreapprovalView[]>;
  /** The kinds of work record a recipe's own steps make. */
  readonly makes: (recipe_id: string) => readonly WorkEntityKind[];
  /** The installed recipes, for their names. */
  readonly recipes: { get(recipe_id: string): { readonly metadata?: { readonly name?: string } } | null | undefined };
  /** Slice 2b — the trigger an activation of `review_id` would apply, as reviewed (`reviewed` on the rehearsal
   *  store); undefined when it would apply none. Absent: an activation's preview cannot be read here, and says so. */
  readonly rehearsalReviewed?: (target: { readonly kind: 'trigger'; readonly id: string }, review_id: string)
    => Promise<{ readonly enabled: boolean; readonly pattern: string } | undefined>;
  /** Slice 2b — the rules an open ask's "Always allow" would let act without asking (`askAlwaysAllowsRulesOf`); none
   *  for one that offers it on no rule. Absent: an answer's preview cannot be read here, and says so. */
  readonly askAlwaysAllowsRules?: (ask_id: string) => Promise<readonly string[]>;
  /** Slice 2c — the kinds of work record a recipe's steps make, read from its definition (`recipeDefinitionMakesOf`).
   *  Absent: a recipe's write cannot be previewed here, and says so. */
  readonly recipeMakes?: (recipe: RecipeDefinition) => readonly WorkEntityKind[];
  /** Slice 2c — the recipe an activation of `review_id` would write: the draft that review was prepared for, while it
   *  is (`reviewed` on the release store); undefined when it would write none. Absent: an activation's preview cannot
   *  be read here, and says so. */
  readonly releaseReviewed?: (recipe_id: string, review_id: string) => Promise<RecipeDefinition | undefined>;
  /** Slice 2d — the recipe Discover's install (`recipe.installBySlug`) would save, read as the install reads it
   *  (`recipeInstallBySlugRow`, unmarked: a preview is no install started), or the failure it answers instead, with
   *  nothing written. Absent: an install's preview cannot be read here, and says so. */
  readonly recipeInstallBySlug?: (slug: string) => Promise<
    | {
        readonly ok: true;
        readonly row: { readonly publisher_id: string; readonly recipe: RecipeDefinition };
        /** Set when an installed pack has the recipe already, so the install saves nothing. */
        readonly installed?: unknown;
      }
    | { readonly ok: false; readonly failure: { readonly code: string; readonly message: string } }
  >;
  /** Slice 2d — the recipes a reviewed dependency update's apply (`packs.update.apply`) would write for this request,
   *  each under the publisher it is written as: its staged plan, its request and plan read as the apply reads them
   *  (`packUpdateApplyWrites`); undefined when it would write none. Absent: an apply's preview cannot be read here, and
   *  says so. */
  readonly packUpdateApplied?: (request: Request) => Promise<
    ReadonlyArray<{ readonly publisher_id: string; readonly recipe: RecipeDefinition }> | undefined
  >;
  /** Slice 2d — the recipes a pack's install (`packs.install`, or `packs.installBySlug` from the marketplace) would
   *  write for this request, each as its writer saves it, under the publisher it saves it as, in the order it writes
   *  them: the install's own walk run as a plan, which writes nothing and reads the marketplace unmarked
   *  (`packInstallWrites`); undefined when the install refuses it before writing anything. A read that fails throws.
   *  Absent: an install's preview cannot be read here, and says so. */
  readonly packInstalled?: (method: 'packs.install' | 'packs.installBySlug', request: Request) => Promise<
    ReadonlyArray<{ readonly publisher_id: string; readonly recipe: RecipeDefinition }> | undefined
  >;
}

/** Every Always allow as a write of these recipes would leave it. One is held to the version of its recipe it was
 *  given for (`recipe_sha256`), read when it is listed, never stored: the write ends it, unless it writes back that
 *  very version, which brings it back. One the owner ended stays ended, one whose trigger no longer starts its recipe
 *  stays so, and an Always allow on anything but a rule is left as it is: records start none of those. */
export const preapprovalsAsWritten = (
  views: readonly TriggerPreapprovalView[],
  recipes: ReadonlyArray<Pick<WrittenRecipe, 'recipe_id' | 'definition'>>,
): TriggerPreapprovalView[] => {
  const versions = new Map(recipes.map((recipe) => [recipe.recipe_id, triggerPreapprovalRecipeSha256(recipe.definition)]));
  return views.map((view) => {
    const version = versions.get(view.recipe_id);
    if (version === undefined || view.trigger.kind !== 'event_trigger') return view;
    if (view.state !== 'live' && view.state !== 'outdated') return view;
    return { ...view, state: view.recipe_sha256 === version ? 'live' : 'outdated' };
  });
};

/** A recipe as `recipe.save` would store it, or undefined where it refuses it: the save's own first gates
 *  (`assertRecipeAuthoringGates`), on a copy. It checks the recipe against its schema, which also settles how its
 *  output is written down (`parseRecipe`), then its steps' ops (`checkInlineOpSteps`). The live form check is the
 *  save's alone: a recipe only that check refuses is still previewed, so a warning can name a save that then fails,
 *  never miss one that goes. */
export const recipeAsSaved = (value: unknown): RecipeDefinition | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const parsed = parseRecipe(structuredClone(value));
  if (!parsed.ok || parsed.issues.some((issue) => issue.severity === 'error')) return undefined;
  return checkInlineOpSteps(parsed.recipe).errors.length > 0 ? undefined : parsed.recipe;
};

/** The rules an open ask's "Always allow for this trigger" (`allow_trigger`) would let act without asking: the offer
 *  its held run's checkpoint keeps (`trigger_preapproval`, as `grantOffer` reads it when the answer comes), for each
 *  checkpoint the ask names (a gathered round's members share one trigger). None for an ask that is closed, offers no
 *  Always allow, or offers it on a webhook, a schedule, a form or a scheduled prompt: records start none of those. */
export const askAlwaysAllowsRulesOf = (deps: {
  readonly getAsk: (ask_id: string) => Promise<{
    readonly status: string;
    readonly options: ReadonlyArray<{ readonly id: string }>;
    readonly handler_payload?: unknown;
  } | null>;
  readonly getCheckpoint: (checkpoint_id: string)
    => Promise<{ readonly preflight_context?: { readonly trigger_preapproval?: unknown } } | null>;
}) => async (ask_id: string): Promise<readonly string[]> => {
  const ask = await deps.getAsk(ask_id);
  if (ask?.status !== 'open' || !ask.options.some((option) => option.id === TRIGGER_PREAPPROVAL_OPTION_ID)) return [];
  const payload = settingsOf(ask.handler_payload) ?? {};
  const gathered: unknown[] = Array.isArray(payload.checkpoint_ids) ? payload.checkpoint_ids : [];
  const checkpoint_ids = [payload.checkpoint_id, ...gathered].filter((id): id is string => typeof id === 'string');
  const rules = new Set<string>();
  for (const checkpoint_id of checkpoint_ids) {
    const checkpoint = await deps.getCheckpoint(checkpoint_id);
    const offer = readTriggerPreapprovalOffer(checkpoint?.preflight_context?.trigger_preapproval);
    if (offer?.trigger.kind === 'event_trigger') rules.add(offer.trigger.trigger_id);
  }
  return [...rules];
};

/** The recipes a change writes, each under the publisher it is written as, as the preview reads them: what each would
 *  make, and every Always allow as the write would leave it. */
const recipesWritten = (
  deps: RecordStartsPreviewDeps,
  views: readonly TriggerPreapprovalView[],
  writes: ReadonlyArray<{ readonly publisher_id: string; readonly recipe: RecipeDefinition }>,
): RecordStartsResolved => {
  const { recipeMakes } = deps;
  if (recipeMakes === undefined) {
    throw new Error('This server cannot read what a recipe written would let its AI automations start.');
  }
  const recipes = writes.map(({ publisher_id, recipe }): WrittenRecipe => ({
    recipe_id: recipe.recipe_id, publisher_id, definition: recipe, makes: recipeMakes(recipe),
  }));
  return { kind: 'recipes', recipes, preapprovals: preapprovalsAsWritten(views, recipes) };
};

/** What a change's request does not say, read where its handler reads it. A reader this server lacks fails the
 *  preview, so the app says it could not check: never that the change adds nothing. */
const resolvedOf = async (
  deps: RecordStartsPreviewDeps,
  method: AiAutomationRecordStartChange,
  request: Request,
  views: readonly TriggerPreapprovalView[],
): Promise<RecordStartsResolved | undefined> => {
  if (method === 'recipe.save' || method === 'recipe.release.activate' || method === 'recipe.installBySlug') {
    // Slice 2c — the recipe as it would be written: a save's own (under the publisher it names, as the save stamps
    // it), or the draft a reviewed release's activation writes (under the publisher it was saved with: the
    // activation changes only its body). Slice 2d — or the one Discover's install would save, as the marketplace
    // serves it, under the publisher the marketplace names.
    let definition: RecipeDefinition | undefined;
    let publisher_id: string | undefined;
    if (method === 'recipe.save') {
      definition = recipeAsSaved(request.recipe);
      publisher_id = text(request.publisher_id) ?? 'kitchen';
    } else if (method === 'recipe.installBySlug') {
      const slug = text(request.slug);
      if (slug === undefined) return undefined;
      if (deps.recipeInstallBySlug === undefined) {
        throw new Error('This server cannot read what a recipe installed would let its AI automations start.');
      }
      const read = await deps.recipeInstallBySlug(slug);
      if (!read.ok) {
        // One the marketplace did not answer may still install: it is said so, never taken as none. One the install
        // refuses (not there, failing its checks, or a pack's) writes nothing.
        if (read.failure.code === 'fetch_error') {
          throw new Error('Recued could not read the recipe from the marketplace to check it.');
        }
        return undefined;
      }
      if (read.installed !== undefined) return undefined;
      definition = read.row.recipe;
      publisher_id = read.row.publisher_id;
    } else {
      const recipe_id = text(request.recipe_id);
      const review_id = text(request.review_id);
      if (recipe_id === undefined || review_id === undefined) return undefined;
      if (deps.releaseReviewed === undefined) {
        throw new Error('This server cannot read what an activation would let its AI automations start.');
      }
      definition = await deps.releaseReviewed(recipe_id, review_id);
      // A recipe not saved here has no release to activate.
      publisher_id = deps.stored().find((row) => row.recipe_id === definition?.recipe_id)?.publisher_id;
    }
    if (definition === undefined || publisher_id === undefined) return undefined;
    return recipesWritten(deps, views, [{ publisher_id, recipe: definition }]);
  }
  if (method === 'packs.update.apply') {
    // Slice 2d — each recipe a reviewed dependency update's apply would write: its staged plan's, under the publisher
    // the plan writes it as. A request the apply refuses, or a plan it would not apply, writes nothing.
    if (deps.packUpdateApplied === undefined) {
      throw new Error('This server cannot read what a pack update would let its AI automations start.');
    }
    const writes = await deps.packUpdateApplied(request);
    return writes === undefined ? undefined : recipesWritten(deps, views, writes);
  }
  if (method === 'packs.install' || method === 'packs.installBySlug') {
    // Slice 2d — each recipe a pack's install would write, as it writes it, under the publisher it writes it as: a
    // pack it brings in too, which stays written though the pack after it fails. One it refuses writes nothing.
    if (deps.packInstalled === undefined) {
      throw new Error('This server cannot read what a pack install would let its AI automations start.');
    }
    const writes = await deps.packInstalled(method, request);
    return writes === undefined ? undefined : recipesWritten(deps, views, writes);
  }
  if (method === 'automation.rehearsal.activate') {
    const target = settingsOf(request.target);
    const review_id = text(request.review_id);
    if (target?.kind !== 'trigger' || typeof target.id !== 'string' || review_id === undefined) return undefined;
    if (deps.rehearsalReviewed === undefined) {
      throw new Error('This server cannot read what an activation would let its AI automations start.');
    }
    const reviewed = await deps.rehearsalReviewed({ kind: 'trigger', id: target.id }, review_id);
    return reviewed === undefined
      ? undefined
      : { kind: 'rule', trigger_id: target.id, enabled: reviewed.enabled, pattern: reviewed.pattern };
  }
  if (method === 'notification.submitAnswer') {
    const ask_id = text(request.ask_id);
    if (request.option_id !== TRIGGER_PREAPPROVAL_OPTION_ID || ask_id === undefined) return undefined;
    if (deps.askAlwaysAllowsRules === undefined) {
      throw new Error('This server cannot read what an answer would let its AI automations start.');
    }
    return { kind: 'grant', trigger_ids: await deps.askAlwaysAllowsRules(ask_id) };
  }
  return undefined;
};

/** The changes that write a recipe (slices 2c, 2d). */
const RECIPE_WRITES: ReadonlySet<AiAutomationRecordStartChange> = new Set([
  'recipe.save', 'recipe.release.activate', 'recipe.installBySlug', 'packs.update.apply', 'packs.install',
  'packs.installBySlug',
]);

/** What a change would add, for each automation it adds anything for (ruling 17, §6.1). A request the change's rpc
 *  refuses changes nothing, so it adds nothing. */
export const recordStartsPreviewOf = async (
  deps: RecordStartsPreviewDeps,
  method: AiAutomationRecordStartsPreviewRequest['method'],
  request: Request,
): Promise<AiAutomationRecordStartsPreview> => {
  const dishesNow = deps.dishes();
  // Slice 2c — a recipe written changes no dish, and (2d) neither does a pack: with no AI automation now, there is none
  // to warn of, and nothing more is read (a Kitchen save, or a pack installed, on a server keeping none goes at once).
  if (RECIPE_WRITES.has(method) && automationsIn({ dishes: dishesNow, triggers: [], acting: new Set() }).length === 0) {
    return { automations: [] };
  }
  const views = await deps.preapprovals();
  const live = livePreapprovalsByRule(views);
  const before: RecordStartsWorld = { dishes: dishesNow, triggers: deps.triggers(), acting: new Set(live.keys()) };
  const resolved = await resolvedOf(deps, method, request, views);
  const after = simulateRecordStartChange(deps, before, method, request, resolved);
  if (after === null) return { automations: [] };
  const gains = recordStartsGained({ before, after, installed: deps.installed, makes: deps.makes });
  // Each rule's Always allows as the change leaves them: a recipe's write holds each to its version, and a rule the
  // change makes anew has none.
  const liveAfter = resolved?.kind === 'recipes' ? livePreapprovalsByRule(resolved.preapprovals) : live;
  // Each named as What it does names it: its dish's name, else its recipe's, else the recipe's id. A recipe written
  // is named as written.
  const recipes = { get: (recipe_id: string) => after.written?.get(recipe_id)?.definition ?? deps.recipes.get(recipe_id) };
  const dishes = new Map(after.dishes.map((dish) => [dish.dish_id, dish]));
  const dishName = aiAutomationNameOf({ get: (dish_id) => dishes.get(dish_id) }, recipes);
  const recipeName = (recipe_id: string): string => {
    const name: unknown = recipes.get(recipe_id)?.metadata?.name;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : recipe_id;
  };
  const nameOf = (rule: Pick<RecordStartRule, 'dish_id' | 'recipe_id'>): string =>
    (rule.dish_id === undefined ? undefined : dishName(rule.dish_id)) ?? recipeName(rule.recipe_id);
  return {
    automations: gains.map((gain) => ({
      ...(gain.dish.dish_id !== NEW_DISH_ID ? { automation_id: gain.dish.dish_id } : {}),
      name: nameOf(gain.dish),
      kinds: gain.kinds,
      recipes: gain.gained.map((each) => ({
        trigger_id: each.rule.trigger_id,
        name: nameOf(each.rule),
        kinds: each.kinds,
        ...(each.through !== undefined ? { through: nameOf(each.through) } : {}),
        gained: each.gained,
        preapprovals: (after.acting.has(each.rule.trigger_id) ? liveAfter.get(each.rule.trigger_id) ?? [] : [])
          .map((view) => ({ id: view.id, description: view.description })),
      })),
      deeper: gain.deeper,
    })),
  };
};
