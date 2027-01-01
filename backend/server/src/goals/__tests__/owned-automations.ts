/** The owner's automations for a goal's tests: the recipes they have, what they switched on, and what a yes changes of it.
 *  As on the server, what a yes changes is done whole or not at all. */
import type Database from 'better-sqlite3';

import { RpcError, startsOnItsOwn, type Dish, type InstallOffer, type PromptSchedule, type RecipeDefinition } from '@recued/contracts';

import type { GoalAutomationPage, GoalAutomationsDeps, GoalAutomationStep, GoalSchedule } from '../goal-automations.js';
import { createGoalFacts, type GoalAutomationStart } from '../goal-facts.js';
import type { GoalSuggestHost } from '../goal-suggest.js';

const recipe = (recipe_id: string, name: string, over: Record<string, unknown> = {}): RecipeDefinition =>
  ({ recipe_id, version: 1, metadata: { name, description: `Use “${name}” in Recued. It does ${name.toLowerCase()}.` }, variables: {}, steps: [], ...over }) as unknown as RecipeDefinition;

export const ownedAutomations = (file: () => Database.Database, now: () => number) => {
  const state = {
    recipes: {} as Record<string, RecipeDefinition>, packOf: {} as Record<string, string>,
    dishes: [] as Dish[], groups: {} as Record<string, Record<string, unknown>>, schedules: [] as GoalSchedule[], prompts: [] as PromptSchedule[],
    /** What a recipe's steps change, and those of them its owner let it do without asking. */
    steps: {} as Record<string, GoalAutomationStep[]>, allowed: {} as Record<string, string[]>, ai: new Set<string>(),
    /** What the page of one that Recued's AI runs says of it, by the dish. */
    pages: {} as Record<string, GoalAutomationPage>,
    mailboxes: [{ value: 'work', label: 'me@studio.example' }], installed: [] as { readonly slug: string; readonly name: string }[], offers: [] as InstallOffer[] | undefined, lines: {} as Readonly<Record<string, string>>,
    /** The packs they have; what the list of what each pack does names for a search, and what it was read for (§5.14). */
    here: new Set<string>(), listed: undefined as Awaited<ReturnType<GoalAutomationsDeps['packs']['listed']>>, wished: [] as Parameters<GoalAutomationsDeps['packs']['listed']>[1][],
    /** Why the server would not let one run, by the recipe; and what goes wrong as a yes is carried out. */
    problems: {} as Record<string, { readonly text: string; readonly opens?: string }>, breaks: undefined as { readonly at: 'make' | 'change' | 'times' | 'update' | 'control'; readonly error: Error } | undefined,
    /** Where a suggestion would get in the way of another, and what was compared. */
    ways: [] as string[] | Error, compared: [] as Parameters<GoalSuggestHost['inTheWay']>[0][],
    /** What its owner does while a yes is being carried out. */
    meanwhile: undefined as (() => void) | undefined, made: 0,
  };
  const breaks = (at: NonNullable<typeof state.breaks>['at']): void => { if (state.breaks?.at === at) throw state.breaks.error; };
  const dish = (dish_id: string): Dish => {
    const one = state.dishes.find((dish_) => dish_.dish_id === dish_id);
    if (one === undefined) throw new RpcError('not_found', 'It is not here any more.', 404);
    return one;
  };
  const put = (next: Dish): void => { state.dishes = state.dishes.map((one) => (one.dish_id === next.dish_id ? next : one)); };
  /** What starts each: its recipe's own start, on as the dish is, and its schedules. */
  const startsOf = (dish_id: string): GoalAutomationStart[] => {
    const one = state.dishes.find((dish_) => dish_.dish_id === dish_id); const own = one === undefined ? undefined : state.recipes[one.recipe_id];
    return [...(own !== undefined && startsOnItsOwn(own) ? [{ trigger: { kind: 'auto_run' as const, dish_id }, on: one!.enabled }] : []),
      ...state.schedules.filter((schedule) => schedule.dish_id === dish_id).map((schedule) => ({ trigger: { kind: 'schedule' as const, schedule_id: schedule.schedule_id }, on: schedule.enabled }))];
  };
  const facts = createGoalFacts({
    dishes: { list: () => state.dishes, get: (id) => state.dishes.find((one) => one.dish_id === id) ?? null }, recipeOf: (id) => state.recipes[id] ?? null, startsNow: () => startsOf,
    prompts: () => ({ list: async () => state.prompts, get: async (id: string) => state.prompts.find((one) => one.schedule_id === id)! }),
    stepsOf: async (trigger) => {
      const id = trigger.kind === 'auto_run' ? trigger.dish_id : state.schedules.find((one) => trigger.kind === 'schedule' && one.schedule_id === trigger.schedule_id)?.dish_id;
      const recipe_id = state.dishes.find((one) => one.dish_id === id)?.recipe_id ?? ''; const allowed = state.allowed[recipe_id] ?? [];
      return [{ writes: (state.steps[recipe_id] ?? []).filter((step) => step.asks && !allowed.includes(step.label)).map(({ label }) => ({ op: label, label, offerable: true })), preapprovals: [] }];
    },
  });
  const reads: Omit<GoalAutomationsDeps, 'facts' | 'timeZone'> = {
    dishes: { list: () => state.dishes, get: (id) => state.dishes.find((one) => one.dish_id === id) ?? null }, groupOverlayOf: (id) => state.groups[id],
    recipeOf: (id) => state.recipes[id] ?? null, recipes: () => Object.keys(state.recipes).map((recipe_id) => ({ recipe_id, ...(state.packOf[recipe_id] !== undefined ? { pack: state.packOf[recipe_id]! } : {}) })),
    defaultsFor: () => ({}), schedules: () => state.schedules, startsNow: () => startsOf, prompts: () => ({ list: async () => state.prompts }),
    pageOf: async (dish_id) => state.pages[dish_id] ?? {}, stepsOf: (one) => state.steps[one.recipe_id] ?? [], asksAi: (one) => state.ai.has(one.recipe_id), choicesOf: ({ collection }) => (collection === 'mail' ? state.mailboxes : []),
    packs: { toAdd: async () => state.offers, listed: async (_turn, wish) => { state.wished.push(wish); return state.listed; }, does: (slug) => state.lines[slug], here: (slug) => state.here.has(slug), named: async (name) => state.installed.find((one) => one.name.toLowerCase() === name.trim().toLowerCase() || one.slug === name) },
  };
  const prompt = (schedule_id: string, expected?: number): PromptSchedule => {
    const one = state.prompts.find((prompt_) => prompt_.schedule_id === schedule_id);
    if (one === undefined) throw new RpcError('not_found', 'It is not here any more.', 404);
    if (expected !== undefined && one.revision !== expected) throw new RpcError('conflict', 'This prompt changed. Refresh and review it.', 409);
    return one;
  };
  const turnPrompt = (schedule_id: string, change: Partial<PromptSchedule>): PromptSchedule => {
    const next = { ...prompt(schedule_id), ...change, revision: prompt(schedule_id).revision + 1 };
    state.prompts = state.prompts.map((one) => (one.schedule_id === schedule_id ? next : one));
    return next;
  };
  const host: GoalSuggestHost = {
    recipeHash: (id) => (state.recipes[id] === undefined ? null : JSON.stringify(state.recipes[id])),
    problem: ({ recipe_id }) => state.problems[recipe_id],
    inTheWay: async (one) => { state.compared.push(one); if (state.ways instanceof Error) throw state.ways; return state.ways; },
    badTimes: (cron) => (/^\*(?:\/[1-4])? /u.test(cron) ? 'A schedule runs every five minutes at most.' : undefined),
    together: (work) => {
      const { dishes, schedules, made } = state; state.meanwhile?.();
      try { file().transaction(work).immediate(); } catch (error) { Object.assign(state, { dishes, schedules, made }); throw error; }
    },
    make: ({ recipe_id, settings }) => {
      breaks('make'); state.made += 1;
      const dish_id = `dsh_made${String(state.made)}`;
      state.dishes = [...state.dishes, { dish_id, recipe_id, publisher_id: 'local', name: '', is_default: true, config_overlay: { ...settings }, enabled: true, created_at: now() }];
      return dish_id;
    },
    change: (dish_id, { settings, on }) => {
      breaks('change');
      put({ ...dish(dish_id), ...(settings !== undefined ? { config_overlay: { ...settings } } : {}), ...(on !== undefined ? { enabled: on } : {}) });
      if (on !== undefined) state.schedules = state.schedules.map((one) => (one.dish_id === dish_id ? { ...one, enabled: on } : one));
    },
    times: (dish_id, cron, { schedule_id, on }) => {
      breaks('times');
      if (schedule_id !== undefined) state.schedules = state.schedules.map((one) => (one.schedule_id === schedule_id ? { ...one, cron_expression: cron } : one));
      else state.schedules = [...state.schedules, { schedule_id: `sch_${dish(dish_id).dish_id}`, dish_id, cron_expression: cron, enabled: on, last_run_at: null }];
    },
    prompts: () => ({
      update: async (raw: unknown, check?: boolean) => {
        const { schedule_id, expected_revision, cron_expression } = raw as { schedule_id: string; expected_revision: number; cron_expression: string };
        prompt(schedule_id, expected_revision);
        if (check === true) return null;
        breaks('update'); return turnPrompt(schedule_id, { cron_expression });
      },
      control: async (action: 'pause' | 'resume' | 'remove', raw: unknown, _check?: boolean, _access?: unknown, hooks?: { readonly committed: () => void }) => {
        const { schedule_id, expected_revision } = raw as { schedule_id: string; expected_revision?: number };
        prompt(schedule_id, expected_revision); breaks('control'); state.meanwhile?.();
        const next = turnPrompt(schedule_id, { enabled: action === 'resume' }); hooks?.committed();
        return next;
      },
    }) as ReturnType<GoalSuggestHost['prompts']>,
  };
  return {
    state, facts, reads, host,
    /** A recipe they have: what it starts on, its settings, and what its steps change. */
    has: (recipe_id: string, name: string, over: Record<string, unknown> = {}, steps: readonly GoalAutomationStep[] = [], pack?: string): void => {
      state.recipes[recipe_id] = recipe(recipe_id, name, over); state.steps[recipe_id] = [...steps];
      if (pack !== undefined) state.packOf[recipe_id] = pack;
    },
    /** One of theirs, on or off, with times of its own. */
    owns: (dish_id: string, recipe_id: string, over: Partial<Dish> = {}, cron?: string): void => {
      const enabled = over.enabled ?? true;
      state.dishes = [...state.dishes, { dish_id, recipe_id, publisher_id: 'local', name: '', is_default: true, config_overlay: {}, created_at: state.dishes.length + 1, ...over, enabled }];
      if (cron !== undefined) state.schedules = [...state.schedules, { schedule_id: `sch_${dish_id}`, dish_id, cron_expression: cron, enabled, last_run_at: null }];
    },
    asksEvery: (schedule_id: string, title: string, cron_expression: string, over: Partial<PromptSchedule> = {}): void => {
      state.prompts = [...state.prompts, { schedule_id, session_id: 'cs_1', title, prompt: `${title}, please.`, mode: 'recurring', time_zone: 'Europe/Madrid', cron_expression, enabled: true, revision: 1,
        created_at: 1, next_run_at: null, last_run_at: null, last_turn_id: null, last_status: null, ...over }];
    },
  };
};
export type OwnedAutomations = ReturnType<typeof ownedAutomations>;
