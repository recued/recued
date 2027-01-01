/** D-432 — where the owner's automations get in each other's way: for one of them, as they are now, and for a change about
 *  to be made, what it would add. A change is made on a copy, as the change's own handler makes it
 *  (`simulateRecordStartChange`, D-410 ruling 17), and only what is new after it is told.
 *
 *  The one asked about counts with everything that can start it, switched on or not: its page describes it. The others
 *  count only while something starts them by itself.
 *
 *  Spec: D-432 §4, §6. */
import {
  switchedOverAiAutomation,
  type AutomationConflict,
  type AutomationConflictChange,
  type AutomationConflicts,
  type Dish,
  type EventTrigger,
  type RecipeDefinition,
  type RehearsalConfiguration,
  type RehearsalTarget,
} from '@recued/contracts';

import { NEW_DISH_ID, simulateRecordStartChange, type RecordStartsSimulationDeps } from '../ai-automation/record-starts-preview.js';
import { mergeRecipeConfigLayers } from '../recipe-effective-config.js';
import type { TriggerPreapprovalOpDeps } from '../trigger-preapproval-ops.js';
import { conflictsBetween, type AutomationTouches, type Conflict } from './compare.js';
import { recipeTouches } from './step-touches.js';
import { conflictInWords } from './words.js';

/** A schedule, or a dish's timer (its id is the dish's), with the owner's switch. */
export interface ClockStart {
  readonly id: string;
  readonly dish_id: string;
  readonly enabled: boolean;
}

/** The owner's automations with what starts them: now, or as a change would leave them. */
export interface AutomationsWorld {
  readonly dishes: readonly Dish[];
  /** Each rule with `enabled` as the owner has it. */
  readonly triggers: readonly EventTrigger[];
  readonly clocks: readonly ClockStart[];
}

export interface AutomationConflictsDeps {
  readonly world: () => AutomationsWorld;
  readonly recipe: (recipe_id: string) => RecipeDefinition | null;
  /** How the gates read a recipe's writes, as of each call (`arrivalOpDepsOf`). */
  readonly ops: () => TriggerPreapprovalOpDeps;
  /** The account each app is signed in to for a dish, by slot: its own choice, else the pack's default. Absent: its own
   *  choice alone. */
  readonly accountsOf?: (dish: Dish, recipe: RecipeDefinition) => ReadonlyMap<string, string>;
  /** A mailbox's address, as the owner knows it. */
  readonly addressOf: (mailbox: string) => string;
  readonly simulation: RecordStartsSimulationDeps;
  /** What a rehearsal's reviewed activation would apply. */
  readonly rehearsalReviewed?: (target: RehearsalTarget, review_id: string) => Promise<RehearsalConfiguration | undefined>;
}

export interface AutomationChange {
  readonly method: AutomationConflictChange;
  readonly request: unknown;
}

export interface AutomationConflictsReader {
  /** Null: there is no such dish. */
  of(dish_id: string): AutomationConflicts | null;
  ofChange(method: AutomationConflictChange, request: unknown): Promise<AutomationConflicts[]>;
  /** Of several that are made at once, each on what the one before it left: one yes to a goal's suggestion switches an
   *  automation on and gives it its first times (D-419 §5.14). A dish made by one is `NEW_DISH_ID` to those after it. */
  ofChanges(changes: readonly AutomationChange[]): Promise<AutomationConflicts[]>;
}

type Request = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Request => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined;

/** What a run reads of a recipe's settings: what each says by itself, under its group's and its own. */
const settingsOf = (recipe: RecipeDefinition, dish: Dish, groupOverlay: RecordStartsSimulationDeps['groupOverlay']): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries((recipe.variables ?? {}) as Record<string, unknown>)
    .map(([key, value]) => [key, isObject(value) ? value.default ?? null : value])),
  ...mergeRecipeConfigLayers({ bound_dish: { config_overlay: dish.config_overlay, group_overlay: { ...(dish.group_id === undefined ? {} : groupOverlay(dish.group_id)) } } }),
});

/** The change made on a copy. Null: its handler refuses it, or it starts nothing. */
const worldAfter = (
  deps: AutomationConflictsDeps, before: AutomationsWorld, method: AutomationConflictChange, request: Request,
  reviewed: { readonly id: string; readonly configuration: RehearsalConfiguration } | undefined,
): AutomationsWorld | null => {
  const clocks: ClockStart[] = [...before.clocks];
  const set = (matches: (clock: ClockStart) => boolean, enabled: boolean): void => {
    clocks.forEach((clock, at) => { if (matches(clock)) clocks[at] = { ...clock, enabled }; });
  };
  const mainOf = (recipe_id: string | undefined): string | undefined =>
    before.dishes.find((dish) => dish.recipe_id === recipe_id && dish.is_default)?.dish_id;
  /** For a recipe with no dish yet, one is made, on, with its own rules off (`mainDishFor`); this clock starts it. */
  const onNewDish = (enabled: boolean): AutomationsWorld | null => {
    const made = simulateRecordStartChange(deps.simulation, { ...before, acting: new Set() }, 'dishes.create', { ...request, enabled: true, name: '' });
    return made === null ? null : {
      dishes: made.dishes, clocks: [...clocks, { id: '', dish_id: NEW_DISH_ID, enabled }],
      triggers: made.triggers.map((trigger) => (trigger.dish_id === NEW_DISH_ID ? { ...trigger, enabled: false } : trigger)),
    };
  };
  switch (method) {
    case 'schedules.create': {
      const dish_id = text(request.dish_id) ?? mainOf(text(request.recipe_id));
      return dish_id === undefined ? onNewDish(request.enabled !== false)
        : { ...before, clocks: [...clocks, { id: '', dish_id, enabled: request.enabled !== false }] };
    }
    case 'schedules.update': {
      const at = clocks.findIndex((clock) => clock.id === request.schedule_id);
      if (at < 0) return null;
      clocks[at] = { ...clocks[at]!, dish_id: text(request.dish_id) ?? clocks[at]!.dish_id, enabled: typeof request.enabled === 'boolean' ? request.enabled : clocks[at]!.enabled };
      return { ...before, clocks };
    }
    case 'auto_run.update': {
      const dish_id = text(request.dish_id) ?? mainOf(text(request.recipe_id));
      if (typeof request.enabled !== 'boolean') return null;
      if (dish_id === undefined) return onNewDish(request.enabled);
      set((clock) => clock.id === dish_id, request.enabled);
      return { ...before, clocks };
    }
    default: {
      if (reviewed !== undefined && reviewed.configuration.kind !== 'trigger') {
        set((clock) => clock.id === reviewed.id, reviewed.configuration.enabled);
        return { ...before, clocks };
      }
      const after = simulateRecordStartChange(deps.simulation, { ...before, acting: new Set() }, method, request,
        reviewed?.configuration.kind !== 'trigger' ? undefined
          : { kind: 'rule', trigger_id: reviewed.id, enabled: reviewed.configuration.enabled, pattern: reviewed.configuration.pattern });
      if (after === null) return null;
      // A dish's switch sets its schedules and its timer as it sets its rules.
      if (method === 'dishes.update' && typeof request.enabled === 'boolean') set((clock) => clock.dish_id === request.dish_id, request.enabled);
      if (method === 'dishes.create' && request.enabled !== false && deps.recipe(text(request.recipe_id) ?? '')?.auto_run !== undefined) {
        clocks.push({ id: NEW_DISH_ID, dish_id: NEW_DISH_ID, enabled: true });
      }
      // The accounts its apps sign in with, which start nothing by themselves.
      const connections = !isObject(request.connections) ? undefined
        : Object.fromEntries(Object.entries(request.connections).filter((each): each is [string, string] => typeof each[1] === 'string'));
      const of = method === 'dishes.create' ? NEW_DISH_ID : request.dish_id;
      return {
        dishes: connections === undefined ? after.dishes : after.dishes.map((dish) => (dish.dish_id === of ? { ...dish, connections } : dish)),
        triggers: after.triggers, clocks,
      };
    }
  }
};

export const createAutomationConflicts = (deps: AutomationConflictsDeps): AutomationConflictsReader => {
  interface One { readonly dish: Dish; readonly recipe: RecipeDefinition; readonly name: string; readonly reads: AutomationTouches; readonly on: boolean }

  /** Each automation with what its steps touch, worked out once for a question. */
  const readerOf = (world: AutomationsWorld) => {
    const ops = deps.ops();
    const read = (dish: Dish, whole: boolean): One | null => {
      const recipe = deps.recipe(dish.recipe_id);
      if (recipe === null) return null;
      const rules = world.triggers.filter((trigger) => trigger.dish_id === dish.dish_id && (whole || trigger.enabled));
      const events = rules.map(({ pattern, filter }) => ({ pattern, ...(filter !== undefined ? { filter } : {}) }));
      const clocked = world.clocks.some((clock) => clock.dish_id === dish.dish_id && (whole || clock.enabled));
      const ai = switchedOverAiAutomation(dish);
      // With no model chosen it is handed no email, so it takes none (`dispatchWorks`).
      const works_mail = ai === undefined ? undefined : ai.model_source_id === undefined && !whole ? []
        : ai.inbox !== undefined ? [ai.inbox.slug]
          : [...new Set(events.flatMap(({ pattern }) => {
            const [, platform, mailbox] = pattern.split('.');
            return platform !== 'mail' ? [] : [mailbox === undefined || mailbox.includes('*') ? '*' : mailbox];
          }))];
      const named = dish.name.trim() !== '' ? dish.name.trim() : recipe.metadata?.name?.trim();
      return {
        dish, recipe, name: named !== undefined && named !== '' ? named : dish.recipe_id,
        on: events.length > 0 || clocked,
        reads: {
          automation_id: dish.dish_id, recipe_id: dish.recipe_id, events, clocked,
          // Its steps hand the email to Recued's AI, which works it within its own limits.
          touches: works_mail !== undefined ? [] : recipeTouches(recipe, settingsOf(recipe, dish, deps.simulation.groupOverlay), ops,
            new Set(rules.flatMap(({ fills }) => fills ?? []))),
          ...(works_mail !== undefined ? { works_mail } : {}),
        },
      };
    };
    const others = new Map<string, One>();
    for (const dish of world.dishes) {
      const one = dish.enabled === false ? null : read(dish, false);
      if (one?.on === true) others.set(dish.dish_id, one);
    }
    return { others, whole: (dish: Dish) => read(dish, true) };
  };
  /** The world with one more change made. Null: it changes nothing, or its handler refuses it. */
  const changed = async (world: AutomationsWorld, { method, request: body }: AutomationChange): Promise<AutomationsWorld | null> => {
    const request = isObject(body) ? body : {};
    if (method !== 'automation.rehearsal.activate') return worldAfter(deps, world, method, request, undefined);
    const { kind, id } = isObject(request.target) ? request.target : {} as Request;
    const review_id = text(request.review_id);
    if ((kind !== 'trigger' && kind !== 'schedule' && kind !== 'timer') || typeof id !== 'string' || review_id === undefined) return null;
    const configuration = await deps.rehearsalReviewed?.({ kind, id }, review_id);
    return configuration === undefined ? null : worldAfter(deps, world, method, request, { id, configuration });
  };
  const accounts = (one: One): ReadonlyMap<string, string> => deps.accountsOf?.(one.dish, one.recipe) ?? new Map(Object.entries(one.dish.connections ?? {}));
  const sameAccount = (a: One, b: One) => (): boolean => {
    const theirs = accounts(b);
    return [...accounts(a)].every(([slot, name]) => !theirs.has(slot) || theirs.get(slot) === name);
  };
  const between = (a: One, b: One): Conflict[] => conflictsBetween(a.reads, b.reads, sameAccount(a, b));
  const said = (one: One, others: readonly One[], conflict: Conflict): AutomationConflict => ({
    kind: conflict.kind, ...(conflict.step_id !== undefined ? { step_id: conflict.step_id } : {}),
    text: conflictInWords(conflict, others.map(({ name }) => name), one.reads.events, deps.addressOf),
    others: others.map(({ dish, name }) => ({ dish_id: dish.dish_id, name })),
  });
  const keyOf = (one: One, other: One, { kind, step_id, other_step_id, fields, mailboxes }: Conflict, same: boolean): string =>
    JSON.stringify([one.dish.dish_id, other.dish.dish_id, kind, step_id, other_step_id, fields, mailboxes, same]);

  /** What starts it first, then its steps in their order. */
  const inOrder = (one: One, conflicts: readonly AutomationConflict[]): AutomationConflict[] => {
    const order = new Map(one.reads.touches.map((touch, at) => [touch.step_id, at]));
    const at = ({ step_id }: AutomationConflict): number => step_id === undefined ? -1 : order.get(step_id) ?? 0;
    return [...conflicts].sort((x, y) => at(x) - at(y));
  };

  const reader: AutomationConflictsReader = {
    of: (dish_id) => {
      const world = deps.world();
      const dish = world.dishes.find((each) => each.dish_id === dish_id);
      if (dish === undefined) return null;
      const { others, whole } = readerOf(world);
      const one = whole(dish);
      if (one === null) return { dish_id, name: dish.name, conflicts: [] };
      const conflicts = [...others.values()].filter((other) => other.dish.dish_id !== dish_id)
        .flatMap((other) => between(one, other).map((conflict) => said(one, [other], conflict)));
      return { dish_id, name: one.name, conflicts: inOrder(one, conflicts) };
    },
    ofChange: (method, request) => reader.ofChanges([{ method, request }]),
    ofChanges: async (changes) => {
      const now = deps.world();
      let next = now;
      for (const change of changes) {
        const after = await changed(next, change);
        if (after === null) return [];
        next = after;
      }
      const before = readerOf(now).others;
      const after = readerOf(next).others;
      const differ = [...after.values()].filter((one) => {
        const was = before.get(one.dish.dish_id);
        return was === undefined || JSON.stringify(readable(was)) !== JSON.stringify(readable(one));
      });
      return differ.flatMap((one) => {
        const was = before.get(one.dish.dish_id);
        // What they surely did, they can do still. What they could do is told once they surely do.
        const known = new Set(was === undefined ? [] : [...before.values()].filter((other) => other.dish.dish_id !== one.dish.dish_id)
          .flatMap((other) => between(was, other).flatMap((conflict) => [keyOf(was, other, conflict, false), ...(conflict.same ? [keyOf(was, other, conflict, true)] : [])])));
        const gained = [...after.values()].filter((other) => other !== one)
          .flatMap((other) => between(one, other).filter((conflict) => !known.has(keyOf(one, other, conflict, conflict.same))).map((conflict) => ({ other, conflict })));
        // An automation that Recued's AI is given a mailbox for can hold back many at once: one line names them.
        const held = new Map<string, typeof gained>();
        for (const each of gained) {
          const key = each.conflict.kind === 'goes_first' ? JSON.stringify(each.conflict.mailboxes) : String(held.size);
          held.set(key, [...held.get(key) ?? [], each]);
        }
        const conflicts = inOrder(one, [...held.values()].map((each) => said(one, each.map(({ other }) => other), each[0]!.conflict)));
        return conflicts.length === 0 ? [] : [{ ...(one.dish.dish_id !== NEW_DISH_ID ? { dish_id: one.dish.dish_id } : {}), name: one.name, conflicts }];
      });
    },
  };
  return reader;
};

/** What of an automation the comparison reads, as text can hold it. */
const readable = ({ dish, reads }: { readonly dish: Dish; readonly reads: AutomationTouches }): unknown => [
  reads.events, reads.clocked, reads.works_mail ?? null, dish.connections ?? null,
  reads.touches.map((touch) => [touch.step_id, touch.does, touch.thing, touch.which?.as ?? null, [...touch.fields].map(([name, value]) => [name, value?.as ?? null]),
    touch.to.map((to) => to.as), touch.once?.as ?? null]),
];
