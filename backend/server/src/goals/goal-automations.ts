/** D-419 slice 4 (D-419 §5.12) — the owner's automations as a goal is told of them: by name, with when each
 *  runs, its settings, what it asks first and what it does without asking; the ready-made ones they have not switched on;
 *  and the packs they could add. Read as their own pages read them. ⛔ Nothing here changes one: `goal-suggest.ts` does,
 *  after their yes. */

import {
  GOAL_OPENS_CONNECTIONS, GOAL_SUGGEST_TOOL, GOAL_TASK_TOOL, goalAutomationKey, rankSearchableScored, recipeDeclaresAiAutomation, recipeMailboxSettings, startsOnItsOwn,
  type Dish, type Goal, type GoalAutomationRef, type GoalOpens, type InstallOffer, type MailboxSetting, type PromptSchedule, type RecipeDefinition,
  type ServerSchedule,
} from '@recued/contracts';
import { missingUnattendedSettings } from '@recued/recipes';

import type { PackLine, PackWish } from '../install-offers/pack-list.js';
import { mergeRecipeConfigLayers } from '../recipe-effective-config.js';
import { goalRunsText, goalSettingsNow, readGoalSettings, type GoalSettingChoice, type GoalSettingNow, type GoalSettingsFrom, type GoalTimes } from './goal-automation-words.js';
import { goalCutText, goalRecipeWords, type GoalAutomationStart, type GoalFacts, type GoalFactsDeps } from './goal-facts.js';

/** How many of the owner's other automations and of the ready-made ones a goal is told of at once, and how many of those that
 *  fit what it looks for come with their settings. */
const OTHERS_MAX = 30;
const FITS_MAX = 5;
const READY_MAX = 15;
/** Of the ready-made ones that only show something, so many at most, after those that do something; and as many of a pack they
 *  have that the list of packs named. */
const SHOWS_MAX = 5;
/** Past so many of its own, the rest come without their settings. */
const FULL_MAX = 12;
const PROMPT_SAID = 300;
/** Told once a list of what every pack does was read for this search and none does it (§5.14). ⛔ Not "try other words": the
 *  list was read for all they want, and another search of it finds no more. */
const NO_PACK_DOES = 'No pack does this: what each of them does was read. Do not look for it again. If nothing above does it either, do what you can of it yourself, and say in your note that no automation does it.';
/** Beside when a ready-made one runs that only shows something. */
const SHOWS_AT_TIMES = ' Give it times in when and it runs by itself: at your next turn you read what it shows.';
/** As much of what one does as its owner reads before a yes: every shipped recipe says it in fewer. */
const DOES_WHOLE = 600;

/** A step that changes or sends something, by its own words, and whether it asks first when the automation runs on its own. */
export interface GoalAutomationStep { readonly label: string; readonly asks: boolean }
export type GoalSchedule = Pick<ServerSchedule, 'schedule_id' | 'dish_id' | 'cron_expression' | 'enabled' | 'mode' | 'run_at' | 'last_run_at' | 'preapproval'>;

/** The part of its own page a goal is told of it: its lines, under the headings its owner reads them by. */
export type GoalAutomationPage = Readonly<Record<string, readonly string[]>>;
export interface GoalAutomationsDeps {
  readonly dishes: { readonly list: () => readonly Dish[]; readonly get: (dish_id: string) => Dish | null };
  readonly groupOverlayOf: (group_id: string) => Readonly<Record<string, unknown>> | undefined;
  readonly recipeOf: (recipe_id: string) => RecipeDefinition | null;
  /** The owner's own recipes, installed or saved here, each with the pack it came with. Without those a pack keeps for its own
   *  use: its owner is not shown them. */
  readonly recipes: () => readonly { readonly recipe_id: string; readonly pack?: string }[];
  /** What a recipe starts out with when it is switched on, over its own values. */
  readonly defaultsFor: (recipe_id: string) => Readonly<Record<string, unknown>>;
  readonly schedules: () => readonly GoalSchedule[];
  /** What starts each of the owner's automations now, read once for all of them. */
  readonly startsNow: GoalFactsDeps['startsNow'];
  readonly prompts: () => { readonly list: () => Promise<PromptSchedule[]> } | undefined;
  /** What one that Recued's AI runs is set to do, as its own page tells its owner. Its recipe says only what it could do. */
  readonly pageOf: (dish_id: string) => Promise<GoalAutomationPage>;
  readonly stepsOf: (recipe: RecipeDefinition, settings: Readonly<Record<string, unknown>>) => readonly GoalAutomationStep[];
  readonly asksAi: (recipe: RecipeDefinition) => boolean;
  /** The mailboxes or calendars a setting can name. */
  readonly choicesOf: (setting: MailboxSetting) => readonly GoalSettingChoice[];
  /** The owner's project an id names. */
  readonly projectOf?: GoalSettingsFrom['projectOf'];
  readonly facts: Pick<GoalFacts, 'choices' | 'asksFirst'>;
  /** The packs that would do it and are not here, or nothing when the marketplace could not be read or its owner wants none
   *  suggested; and one by its name, here or there. */
  readonly packs: {
    readonly toAdd: (about: string) => Promise<readonly InstallOffer[] | undefined>;
    /** Those that a list of what each pack does names for a search whose words found none (§5.14): the ones to add, and the
     *  slugs of those that are here. Undefined when nobody can say. */
    readonly listed: (turn_state: Map<string, unknown> | undefined, wish: PackWish) => Promise<{ readonly add: readonly PackLine[]; readonly have: readonly string[] } | undefined>;
    /** What one does, in this server's own line about it. ⛔ Handed over like the rest, never imported here: the browser tests load this
     *  file without the server's build, and cannot load that list. */
    readonly does: (slug: string) => string | undefined;
    readonly named: (name: string) => Promise<{ readonly slug: string; readonly name: string } | undefined>;
    readonly here: (slug: string) => boolean;
  };
  readonly timeZone: () => string;
}

/** One automation by the name a goal knows it by: the owner's own, or a recipe of theirs that is not switched on. */
export type GoalAutomationFound = { readonly id: string; readonly name: string; readonly on: boolean } & (
  | { readonly kind: 'dish'; readonly dish: Dish; readonly recipe: RecipeDefinition | null; readonly starts: readonly GoalAutomationStart[]; readonly page?: GoalAutomationPage }
  | { readonly kind: 'prompt'; readonly prompt: PromptSchedule }
  | { readonly kind: 'recipe'; readonly recipe_id: string; readonly recipe: RecipeDefinition; readonly pack?: string });

/** What an automation would be with a goal's changes. */
export interface GoalAutomationChange { readonly settings?: Readonly<Record<string, unknown>>; readonly when?: string }
/** One automation as it is read before a yes. */
export interface GoalAutomationSheet {
  readonly does?: string;
  readonly runs: string;
  readonly settings: readonly GoalSettingNow[];
  readonly asks: readonly string[];
  readonly free: readonly string[];
  readonly ai: boolean;
}

export const goalAutomationRefOf = (one: GoalAutomationFound): GoalAutomationRef | undefined =>
  (one.kind === 'dish' ? { kind: 'dish', dish_id: one.dish.dish_id } : one.kind === 'prompt' ? { kind: 'prompt', schedule_id: one.prompt.schedule_id } : undefined);
/** Whether Recued's AI runs it by a grid of its owner's own (D-410). */
export const goalRunsByAi = (one: GoalAutomationFound): boolean =>
  (one.kind === 'dish' ? one.dish.ai_automation?.switched_over === true : one.kind === 'recipe' && recipeDeclaresAiAutomation(one.recipe));

const plain = (name: string): string => name.replace(/[“”"]/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();
const fields = (one: GoalAutomationFound): { readonly name: string; readonly description?: string; readonly tags: readonly string[] } => {
  const recipe = one.kind === 'prompt' ? null : one.recipe; const about = one.kind === 'prompt' ? one.prompt.prompt.slice(0, PROMPT_SAID) : recipe?.metadata?.description;
  const page = one.kind === 'dish' ? Object.values(one.page ?? {}).flat() : [];
  return { name: one.name, ...(typeof about === 'string' || page.length > 0 ? { description: [about ?? '', ...page].join(' ').trim() } : {}), tags: recipe?.metadata?.tags ?? [] };
};

export const createGoalAutomations = (deps: GoalAutomationsDeps) => {
  const from = (): GoalSettingsFrom => ({ choicesOf: deps.choicesOf, ...(deps.projectOf !== undefined ? { projectOf: deps.projectOf } : {}), timeZone: deps.timeZone() });
  /** What it runs with: what its owner set, over its group's; for one that is not switched on, what it would start with. */
  const heldBy = (one: GoalAutomationFound): Record<string, unknown> => {
    if (one.kind === 'prompt') return {};
    if (one.kind === 'dish') {
      return mergeRecipeConfigLayers({ bound_dish: { config_overlay: one.dish.config_overlay, group_overlay: one.dish.group_id === undefined ? {} : { ...deps.groupOverlayOf(one.dish.group_id) } } });
    }
    const starts = { ...deps.defaultsFor(one.recipe_id) }; const missing = new Set(missingUnattendedSettings(one.recipe, starts).map(({ key }) => key));
    // The only mailbox or calendar that fits is the one its owner's own form starts on (`mailbox-variable.ts`).
    const only = recipeMailboxSettings(one.recipe).filter(({ key }) => missing.has(key)).flatMap((setting) => { const fits = deps.choicesOf(setting); return fits.length === 1 ? [[setting.key, fits[0]!.value]] : []; });
    return { ...starts, ...Object.fromEntries(only) as Record<string, unknown> };
  };
  /** Its own schedules: those that run it, or all it would have back once it is switched on. A one-off that ran is done. */
  const schedulesOf = (one: GoalAutomationFound): GoalSchedule[] => (one.kind !== 'dish' ? []
    : deps.schedules().filter((schedule) => schedule.dish_id === one.dish.dish_id && !(schedule.mode === 'one_shot' && schedule.last_run_at !== null) && (schedule.enabled || !one.on)));
  /** Whether it starts by itself, on what its recipe says: not one whose owner has only its times on. */
  const startsItself = (one: GoalAutomationFound): boolean => one.kind !== 'prompt' && one.recipe !== null && startsOnItsOwn(one.recipe)
    && (one.kind === 'recipe' || !one.on || one.starts.some((start) => start.on && start.trigger.kind !== 'schedule'));
  const timesOf = (one: GoalAutomationFound, when?: string): GoalTimes[] => {
    if (one.kind === 'prompt') {
      const cron = when ?? one.prompt.cron_expression;
      return cron !== undefined ? [{ cron }] : one.prompt.run_at !== undefined ? [{ at: one.prompt.run_at }] : [];
    }
    const own = schedulesOf(one).map((schedule): GoalTimes => (schedule.mode === 'one_shot' && schedule.run_at !== undefined ? { at: schedule.run_at } : { cron: schedule.cron_expression }));
    // Its one schedule moves to the new times; one without any gets them.
    return when === undefined ? own : [...own.filter((times) => 'at' in times), { cron: when }];
  };
  const runsOf = (one: GoalAutomationFound, change: GoalAutomationChange = {}): string => (one.kind === 'prompt'
    ? goalRunsText(null, {}, timesOf(one, change.when), one.prompt.time_zone)
    : goalRunsText(startsItself(one) ? one.recipe : null, { ...heldBy(one), ...change.settings }, timesOf(one, change.when), deps.timeZone()));
  const doesOf = (one: GoalAutomationFound, whole = false): string | undefined => (one.kind !== 'prompt' ? goalRecipeWords(one.recipe, whole ? DOES_WHOLE : undefined)
    : `Asks Recued's AI: “${goalCutText(one.prompt.prompt.replace(/\s+/gu, ' ').trim(), whole ? DOES_WHOLE : PROMPT_SAID)}”`);
  /** What an automation runs with and does, as it is or with a goal's changes. */
  const sheetOf = async (one: GoalAutomationFound, change: GoalAutomationChange = {}): Promise<GoalAutomationSheet> => {
    const does = doesOf(one, true); const ref = goalAutomationRefOf(one);
    const said = { ...(does !== undefined ? { does } : {}), runs: runsOf(one, change) };
    if (one.kind === 'prompt') return { ...said, settings: [], asks: await deps.facts.asksFirst(ref!), free: [], ai: true };
    const { recipe } = one;
    const settings = recipe === null ? [] : goalSettingsNow(recipe, { ...heldBy(one), ...change.settings }, from());
    if (goalRunsByAi(one)) return { ...said, settings: settings.map(({ takes: _takes, lacks: _lacks, ...setting }) => setting), asks: ref === undefined ? [] : await deps.facts.asksFirst(ref), free: [], ai: true };
    const steps = recipe === null ? [] : deps.stepsOf(recipe, { ...heldBy(one), ...change.settings });
    // What starts it already may do without asking what its owner let it; what starts it only now, nothing yet.
    const asks = one.kind === 'dish' && one.starts.length > 0 ? await deps.facts.asksFirst(ref!) : steps.filter((step) => step.asks).map((step) => step.label);
    return { ...said, settings, asks: [...new Set(asks)], free: [...new Set(steps.map((step) => step.label).filter((label) => !asks.includes(label)))],
      ai: recipe !== null && deps.asksAi(recipe) };
  };

  const paged = async (one: GoalAutomationFound): Promise<GoalAutomationFound> => {
    if (one.kind !== 'dish' || !goalRunsByAi(one)) return one;
    const page = await deps.pageOf(one.dish.dish_id);
    return Object.keys(page).length === 0 ? one : { ...one, page };
  };
  /** Every automation a goal can name, the owner's own first, and each by a name of its own. */
  const all = async (): Promise<GoalAutomationFound[]> => {
    const choices = new Map((await deps.facts.choices()).map((choice) => [goalAutomationKey(choice.ref), choice]));
    const dishes = deps.dishes.list(); const used = new Set(dishes.map((dish) => dish.recipe_id)); const startsOf = deps.startsNow();
    const found: GoalAutomationFound[] = [
      ...[...dishes].sort((a, b) => a.created_at - b.created_at || a.dish_id.localeCompare(b.dish_id)).flatMap((dish): GoalAutomationFound[] => {
        const choice = choices.get(goalAutomationKey({ kind: 'dish', dish_id: dish.dish_id }));
        return choice === undefined ? [] : [{ kind: 'dish', id: goalAutomationKey(choice.ref), name: choice.name, on: choice.on, dish, recipe: deps.recipeOf(dish.recipe_id),
          starts: startsOf(dish.dish_id) }];
      }),
      ...(await deps.prompts()?.list().catch(() => []) ?? []).sort((a, b) => a.created_at - b.created_at || a.schedule_id.localeCompare(b.schedule_id))
        .map((prompt): GoalAutomationFound => ({ kind: 'prompt', id: goalAutomationKey({ kind: 'prompt', schedule_id: prompt.schedule_id }), name: prompt.title, on: prompt.enabled, prompt })),
      ...deps.recipes().flatMap(({ recipe_id, pack }): GoalAutomationFound[] => {
        const recipe = used.has(recipe_id) ? null : deps.recipeOf(recipe_id);
        // One that works on the page in front of its owner, or that another program calls, starts from there alone.
        if (recipe === null || recipe.trigger !== undefined || (!startsOnItsOwn(recipe) && (recipe.webhook_triggers ?? []).length > 0)) return [];
        return [{ kind: 'recipe', id: `recipe:${recipe_id}`, name: recipe.metadata?.name?.trim() || recipe_id, on: false, recipe_id, recipe, ...(pack !== undefined ? { pack } : {}) }];
      }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    ];
    const times = new Map<string, number>();
    return (await Promise.all(found.map(paged))).map((one) => {
      const count = (times.get(plain(one.name)) ?? 0) + 1; times.set(plain(one.name), count);
      return count === 1 ? one : { ...one, name: `${one.name} (${String(count)})` };
    });
  };
  const rank = <One extends GoalAutomationFound>(among: readonly One[], about: string, limit: number): One[] => rankSearchableScored(among, fields, about, limit).map(({ item }) => item);
  /** Whether a ready-made one starts on its own or changes something. */
  const acts = (one: GoalAutomationFound): boolean => one.kind !== 'recipe' || startsOnItsOwn(one.recipe) || deps.stepsOf(one.recipe, heldBy(one)).length > 0;
  /** Whether all it does is show something, such as what is due: with times of its own it runs in a goal, which reads what it showed
   *  (§5.13). Live, 2027-01-01: a goal had the pack added that keeps the owner's contracts, and was told of none that lists
   *  them. ⛔ Not one that lacks what only a person gives it: "One agreement" opens the one they clicked. */
  const onlyShows = (one: GoalAutomationFound): boolean => one.kind === 'recipe' && !acts(one) && (one.recipe.output?.render ?? []).length > 0
    && missingUnattendedSettings(one.recipe, heldBy(one)).length === 0;
  const useful = <One extends GoalAutomationFound>(among: readonly One[]): One[] => [...among.filter(acts), ...among.filter(onlyShows).slice(0, SHOWS_MAX)];

  /** What one does, in a line: an AI automation by all that its page tells its owner. */
  const said = (one: GoalAutomationFound): string => [doesOf(one), ...(one.kind === 'dish' && one.page !== undefined ? Object.values(one.page).flat().map(String) : [])].filter((part) => part !== undefined).join(' ');
  const shortly = (one: GoalAutomationFound): Record<string, unknown> => {
    // Live, 2026-12-23: told only "answers your customers' email", a goal asked to remind two clients whom it reminds by itself.
    // Its page says when it does each thing: "Starts when an email arrives" beside it read as that it reminds nobody by itself.
    const page = one.kind === 'dish' ? one.page : undefined; const does = doesOf(one);
    return { name: one.name, ...(one.kind === 'recipe' ? {} : { on: one.on }), ...(page !== undefined ? { its_page_tells_the_user: page }
      : { ...(does !== undefined ? { does } : {}), runs: `${runsOf(one).replace('Only when you run it.', 'Only when the user runs it.')}${onlyShows(one) ? SHOWS_AT_TIMES : ''}` }), ...(goalRunsByAi(one) && one.kind === 'recipe' ? { only_the_user_sets_it_up: true } : {}) };
  };
  const fully = async (one: GoalAutomationFound, serves: readonly string[] = []): Promise<Record<string, unknown>> => {
    const { settings, asks, free, ai } = await sheetOf(one);
    const may = settings.filter((setting) => setting.takes !== undefined); const theirs = settings.filter((setting) => setting.takes === undefined);
    return {
      ...shortly(one),
      ...(may.length > 0 ? { settings: may.map(({ key, label, shown, told, takes }) => ({ key, label, now: told ?? shown ?? 'empty', takes })) } : {}),
      ...(theirs.length > 0 ? { only_the_user_sets: theirs.map(({ label }) => label) } : {}),
      ...(asks.length > 0 ? { asks_first: asks } : {}), ...(free.length > 0 ? { without_asking: free } : {}), ...(ai ? { asks_an_ai_at_each_run: true } : {}),
      ...(serves.length > 0 ? { also_serves_their_goals: serves } : {}),
    };
  };

  return {
    all, sheetOf, heldBy, schedulesOf, startsItself, runsOf,
    /** Whether a recipe has a dish by now. */
    used: (recipe_id: string): boolean => deps.dishes.list().some((dish) => dish.recipe_id === recipe_id),
    /** One of the owner's dishes with all that decides what it does, read at once. */
    dishNow: (dish_id: string) => {
      const dish = deps.dishes.get(dish_id);
      return dish === null ? undefined : { dish, group: dish.group_id === undefined ? null : deps.groupOverlayOf(dish.group_id) ?? null,
        starts: deps.startsNow()(dish_id).map(({ trigger, on }) => ({ trigger, on })),
        schedules: deps.schedules().filter((schedule) => schedule.dish_id === dish_id).map(({ schedule_id, cron_expression, enabled, mode, run_at }) => [schedule_id, cron_expression, enabled, mode ?? null, run_at ?? null]) };
    },
    /** The settings a goal gave for one, as they would be kept, or why they cannot be. */
    settingsFor: (one: GoalAutomationFound, raw: Readonly<Record<string, unknown>>): ReturnType<typeof readGoalSettings> => {
      if (Object.keys(raw).length === 0) return { settings: {} };
      if (one.kind === 'prompt') return { problem: 'It has no settings. Its words are the user\'s own: to have them changed, leave them a task that opens it.' };
      if (one.recipe === null) return { problem: 'What it runs is not here any more, so only the user can change it.' };
      return readGoalSettings(one.recipe, goalSettingsNow(one.recipe, heldBy(one), from()), raw, from());
    },
    /** One by its name, or the names nearest to it. */
    find: async (name: string): Promise<{ readonly found: GoalAutomationFound } | { readonly near: readonly string[] }> => {
      const known = await all(); const found = known.find((one) => plain(one.name) === plain(name));
      return found !== undefined ? { found } : { near: rank(known, name, FITS_MAX).map((one) => one.name) };
    },
    /** What each of a goal's own does and when it runs, by its key: every turn of the goal starts from that. */
    doing: async (goal: Pick<Goal, 'automations'>): Promise<ReadonlyMap<string, Record<string, unknown>>> => {
      const own = new Set(goal.automations.map((link) => goalAutomationKey(link.ref)));
      return new Map((own.size === 0 ? [] : await all()).filter((one) => own.has(one.id)).slice(0, FULL_MAX).map((one) => {
        const { name: _name, on: _on, ...does } = shortly(one);
        return [one.id, does];
      }));
    },
    /** What a goal is told of them. `serves`: the owner's other goals that use one, by their words. */
    told: async (goal: Pick<Goal, 'words' | 'automations' | 'work'>, about: string, serves: (key: string) => readonly string[], turn_state?: Map<string, unknown>): Promise<Record<string, unknown>> => {
      const known = await all(); const own = new Set(goal.automations.map((link) => goalAutomationKey(link.ref))); const packOf = new Map(deps.recipes().map(({ recipe_id, pack }) => [recipe_id, pack]));
      const mine = known.filter((one) => own.has(one.id)); const others = known.filter((one) => one.kind !== 'recipe' && !own.has(one.id));
      const ready = known.filter((one) => one.kind === 'recipe');
      const packs = new Set([...(goal.work?.uses.packs ?? []).map((pack) => pack.slice(pack.indexOf('.') + 1)),
        ...mine.flatMap((one) => (one.kind === 'dish' ? packOf.get(one.dish.recipe_id) ?? [] : []))]);
      const fitting = about === '' ? [] : rank(others, about, FITS_MAX);
      const near = useful(about === '' ? ready.filter((one) => one.kind === 'recipe' && one.pack !== undefined && packs.has(one.pack)) : rank(ready, about, READY_MAX));
      const offers = about === '' ? undefined : await deps.packs.toAdd(about); const matched = (offers ?? []).filter(({ kind }) => kind === 'pack');
      const listed = offers === undefined || matched.length > 0 ? undefined : await deps.packs.listed(turn_state, { wants: goal.words, about,
        has: [...new Set([...mine, ...fitting, ...near, ...others])].map((one) => ({ name: one.name, does: said(one) })) });
      // In a pack they have already, though none of its words was looked for.
      const inTheirs = <One extends GoalAutomationFound>(among: readonly One[]): One[] => among.filter((one) => listed?.have.includes((one.kind === 'recipe' ? one.pack : one.kind === 'dish' ? packOf.get(one.dish.recipe_id) : undefined) ?? '') === true);
      const fits = [...new Set([...inTheirs(others), ...fitting])].slice(0, FITS_MAX); const offered = [...new Set([...useful(inTheirs(ready)), ...near])].slice(0, READY_MAX);
      const rest = others.filter((one) => !fits.includes(one));
      // Live, 2027-01-01: told a pack's name alone, a goal wrote to its owner that it "can watch your mail", which it cannot.
      const add = [...matched.map(({ slug, name, recipes }) => { const says = deps.packs.does(slug); return { name, ...(says !== undefined ? { does: says } : {}), ...(recipes.length > 0 ? { has: recipes } : {}) }; }), ...(listed?.add ?? []).map(({ name, does }) => ({ name, does }))];
      const servesOf = (one: GoalAutomationFound): readonly string[] => serves(one.id);
      return {
        in_this_goal: await Promise.all(mine.map((one, at) => (at < FULL_MAX ? fully(one, servesOf(one)) : shortly(one)))),
        ...(others.length > 0 ? { the_users_others: [...await Promise.all(fits.map((one) => fully(one, servesOf(one)))), ...rest.slice(0, OTHERS_MAX).map(shortly)] } : {}),
        ...(rest.length > OTHERS_MAX ? { and_others: `${String(rest.length - OTHERS_MAX)} more. Say in about what you look for.` } : {}),
        ...(offered.length > 0 ? { could_be_switched_on: await Promise.all(offered.map((one, at) => (about !== '' && at < FITS_MAX ? fully(one) : shortly(one)))) } : {}),
        ...(add.length > 0 ? { packs_they_could_add: add } : {}),
        ...(listed !== undefined && add.length + listed.have.length === 0 ? { no_pack_does_this: NO_PACK_DOES }
          : about !== '' && fits.length + offered.length + add.length === 0 ? { nothing_fits: `None of the others does this${offers === undefined ? '' : ', and no pack they could add does'}. Try other words once, or go on without one.` } : {}),
        how: `Suggest one with ${GOAL_SUGGEST_TOOL}: only the user's yes does it. For a pack to add, or what only the user sets, leave them a task with ${GOAL_TASK_TOOL} and name it in opens.${
          add.length > 0 ? ' Take one they have already, or one that could be switched on, before a pack to add.' : ''}`,
      };
    },
    packHere: (slug: string): boolean => deps.packs.here(slug),
    /** The page a task opens, by the name a turn gave: a pack's, one of the owner's automations', or where they connect an account. */
    opens: async (name: string): Promise<GoalOpens | undefined> => {
      const one = (await all()).find((known) => plain(known.name) === plain(name)); const ref = one === undefined ? undefined : goalAutomationRefOf(one);
      if (one !== undefined && ref !== undefined) return { ...ref, name: one.name };
      if (plain(name) === plain(GOAL_OPENS_CONNECTIONS)) return { kind: 'connections', name: GOAL_OPENS_CONNECTIONS };
      const pack = await deps.packs.named(name) ?? (one?.kind === 'recipe' && one.pack !== undefined ? await deps.packs.named(one.pack) : undefined);
      return pack === undefined ? undefined : { kind: 'pack', slug: pack.slug, name: pack.name };
    },
  };
};
export type GoalAutomations = ReturnType<typeof createGoalAutomations>;
