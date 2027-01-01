/** D-419 slice 4 (D-419 §5.12) — what a goal suggests about an automation: settled and checked before its
 *  owner is asked, shown with everything it will do from then on, and done after their yes as it was shown.
 *
 *  ⛔ The yes does what was shown, or nothing. What the automation and its recipe were goes with the approval, and is
 *  compared again before anything changes, and once more with the change itself.
 *  ⛔ A suggestion allows no step: what asks before it, asks after it. */

import { createHash } from 'node:crypto';

import {
  GOAL_AUTOMATIONS_MAX, GOAL_AUTOMATIONS_TOOL, GOAL_BACK_TOOL, GOAL_OPENS_CONNECTIONS, GOAL_SUGGESTS, GOAL_SUGGEST_TOOL, GOAL_TASK_TOOL, GOAL_WHY_MAX, RpcError,
  assetDateAt, goalAutomationKey,
  type AiAutomationAskRow, type ChatDispatchResult, type Dish, type Goal, type GoalAutomationLink, type GoalAutomationRef, type GoalSuggests,
} from '@recued/contracts';
import { canonicalJsonString, missingUnattendedSettings } from '@recued/recipes';

import type { PromptSchedules } from '../prompt-schedules.js';
import { GOAL_NOES_IN_A_ROW, GOAL_REFUSED_FOR_MS } from './goal-acts.js';
import { andList, cronWords } from './goal-automation-words.js';
import { goalAutomationRefOf, goalRunsByAi, type GoalAutomationFound, type GoalAutomations } from './goal-automations.js';
import type { GoalService } from './goal-service.js';
import type { GoalActKept, GoalStore } from './goal-store.js';
import { goalTargetsOf } from './goal-targets.js';
import { goalDayText } from './goal-look.js';
import { goalWorks } from './goal-work.js';

/** The most suggestions of one goal that wait for its owner. */
export const GOAL_SUGGESTIONS_OPEN_MAX = 3;

/** What changing an automation needs of the server: each as the automation's own page does it. */
export interface GoalSuggestHost {
  /** What its recipe is now, exactly. Nothing for one that is not here. */
  readonly recipeHash: (recipe_id: string) => string | null;
  /** Why it could not run on its own with these settings, or nothing: a pack that is not here, or an account. `opens`: the
   *  page to put that right on, where it is not the automation's own. */
  readonly problem: (input: { readonly name: string; readonly recipe_id: string; readonly dish?: Dish; readonly settings: Readonly<Record<string, unknown>>; readonly timed: boolean }) =>
  { readonly text: string; readonly opens?: string } | undefined;
  /** Why it cannot run at these times, or nothing. */
  readonly badTimes: (cron: string) => string | undefined;
  /** All of it, or none. */
  readonly together: (work: () => void) => void;
  /** Switch a recipe on. */
  readonly make: (input: { readonly recipe_id: string; readonly settings: Readonly<Record<string, unknown>>; readonly starts: boolean }) => string;
  readonly change: (dish_id: string, to: { readonly settings?: Readonly<Record<string, unknown>>; readonly on?: boolean }) => void;
  /** The times it runs at: those of a schedule it has, or of a new one, which starts it only where it is on. */
  readonly times: (dish_id: string, cron: string, to: { readonly schedule_id?: string; readonly on: boolean }) => void;
  readonly prompts: () => Pick<PromptSchedules, 'update' | 'control'> | undefined;
  /** Where it would get in the way of the owner's other automations, each in a sentence, as the app says it before the same
   *  change is made there (D-432). No `dish_id`: a recipe that is switched on by it. */
  readonly inTheWay: (one: { readonly recipe_id: string; readonly dish_id?: string; readonly settings?: Readonly<Record<string, unknown>>; readonly on?: boolean;
    readonly times?: { readonly schedule_id?: string; readonly on: boolean } }) => Promise<readonly string[]>;
}

export interface GoalSuggestDeps {
  readonly store: GoalStore;
  readonly service: Pick<GoalService, 'alone' | 'goalsWith' | 'tellChanged'>;
  readonly automations: GoalAutomations;
  readonly host: GoalSuggestHost;
  readonly timeZone: () => string;
  readonly now?: () => number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

/** One with a recipe of its own: any but a prompt they scheduled. */
type GoalAutomationOwned = Exclude<GoalAutomationFound, { readonly kind: 'prompt' }>;

/** A suggestion as the server settled it, and as its approval holds it. */
export interface GoalSuggestion {
  readonly do: GoalSuggests;
  /** Its name as the owner read it, and which one it is. */
  readonly automation: string;
  readonly of: string;
  readonly settings?: Readonly<Record<string, unknown>>;
  readonly when?: string;
  readonly why: string;
  /** What was shown, and what it was read from. */
  readonly state: string;
}

const digest = (value: unknown): string => createHash('sha256').update(canonicalJsonString(value)).digest('hex');
const line = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');
const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);
const lowerFirst = (text: string): string => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const quoted = (names: readonly string[]): string => andList(names.map((name) => `“${name}”`));

const row = (label: string, value: string, ai?: true): AiAutomationAskRow => ({ label, value, ...(ai !== undefined ? { ai_written: true } : {}) });

const LONG = 120;
const SAID = 60;
/** A setting as it will be, and as it was. */
const instead = (will: string, was: string | undefined): string => (was === undefined ? will
  : will.length + was.length > LONG || /\n/u.test(will + was) ? `${will}\n\nInstead of:\n${was}` : `${will}, instead of ${was}`);

/** A settled suggestion, from what an approval held. */
const settledFrom = (raw: Record<string, unknown>): GoalSuggestion | undefined => {
  const does = GOAL_SUGGESTS.find((one) => one === raw.do);
  if (does === undefined || typeof raw.automation !== 'string' || typeof raw.of !== 'string' || typeof raw.why !== 'string' || typeof raw.state !== 'string') return undefined;
  return { do: does, automation: raw.automation, of: raw.of, ...(raw.settings !== undefined ? { settings: record(raw.settings) } : {}),
    ...(typeof raw.when === 'string' ? { when: raw.when } : {}), why: raw.why, state: raw.state };
};
/** Exactly what is asked. */
export const goalSuggestionDigest = (raw: Record<string, unknown>): string => digest([GOAL_SUGGEST_TOOL, settledFrom(raw) ?? raw]);

const AUTOMATION = 'automation:';
/** What a suggestion is about, so its answer is known again: which automation, and what of it. */
const subjectsOf = ({ do: does, of, settings = {}, when }: GoalSuggestion): string[] => (does === 'switch_off' ? [`off:${of}`]
  : does === 'change' ? [...Object.keys(settings).map((key) => `set:${of}:${key}`), ...(when !== undefined ? [`when:${of}`] : [])] : [`on:${of}`]);

/** How long what its owner said yes to stays as it is, unless they say something about it. Live, 2026-12-23: a goal that
 *  had just been let switch one on asked at once to change two of its settings, "plenty for now" by its own words. */
const RESTS_MS = 86_400_000;

/** Why a goal may not suggest this now, said to its turn, or nothing when it may (§5.12). A "no" is for good here: what is
 *  suggested once is decided once, where an email to somebody may be right again next week. `told_at`: when its owner last
 *  told it something. */
export const goalSuggestionRefused = (raw: Record<string, unknown>, acts: readonly GoalActKept[], now: number, time_zone: string, told_at = 0): string | undefined => {
  const wants = settledFrom(raw);
  if (wants === undefined) return 'Not asked. This suggestion could not be read.';
  const day = (at: number): string => (assetDateAt(at, time_zone) === assetDateAt(now, time_zone) ? 'today' : `on ${goalDayText(at, time_zone)}`);
  const mine = acts.filter((act) => act.kind === 'ask' && act.tool === GOAL_SUGGEST_TOOL); const open = mine.filter((act) => act.state === 'waiting');
  const same = open.find((act) => act.targets.includes(`${AUTOMATION}${wants.of}`));
  if (same !== undefined) {
    return `Not asked. The user has not answered what you already suggested about “${wants.automation}” ${day(same.at)}: ${sentence(same.text)} Wait for their answer.`
      + ` Only if it no longer holds, take it back first with ${GOAL_BACK_TOOL}, by its id ${same.act_id}.`;
  }
  if (open.length >= GOAL_SUGGESTIONS_OPEN_MAX) {
    return `Not asked. ${String(open.length)} of your suggestions wait for the user's answer. Make no other until they answered one, or take back one that no longer holds.`;
  }
  const about = subjectsOf(wants); const content = goalSuggestionDigest(raw);
  const no = mine.find((act) => act.state === 'refused' && (act.note === undefined ? act.targets.some((target) => about.includes(target)) : act.content === content));
  if (no !== undefined) {
    return `Not asked. The user said no to this ${day(no.settled_at ?? no.at)}: ${sentence(no.text)}${no.note === undefined ? '' : ` Their note: ${sentence(no.note)}`} Go on without it, and do not suggest it again.`;
  }
  const when = (act: GoalActKept): number => act.settled_at ?? act.at;
  const settled = mine.filter((act) => act.state !== 'waiting' && act.state !== 'gone').sort((a, b) => when(b) - when(a)); const last = settled.slice(0, GOAL_NOES_IN_A_ROW);
  const yes = wants.do === 'change' ? settled.find((act) => act.state === 'done' && act.targets.includes(`${AUTOMATION}${wants.of}`)) : undefined;
  if (yes !== undefined && yes.note === undefined && now - when(yes) < RESTS_MS && told_at <= when(yes)) {
    return `Not asked. The user said yes to this ${day(when(yes))}: ${sentence(yes.text)} Let it run first. Suggest a change only once what it did, or what the user tells you, shows that it does not fit.`;
  }
  if (last.length === GOAL_NOES_IN_A_ROW && now - when(last[0]!) < GOAL_REFUSED_FOR_MS && last.every((act) => act.state === 'refused' && act.note === undefined)) {
    return `Not asked. The user said no the last ${String(GOAL_NOES_IN_A_ROW)} times you suggested something about an automation. Go on without it.`;
  }
  return undefined;
};

/** What a goal wants of an automation, before the server settled it. */
interface Wanted {
  readonly does: GoalSuggests;
  readonly found: GoalAutomationFound;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly when: string;
  readonly why: string;
}
interface Planned {
  readonly does: GoalSuggests;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly when?: string;
  /** It goes on, or off, with the yes. */
  readonly on?: boolean;
  readonly rows: readonly AiAutomationAskRow[];
  readonly basis: string;
  readonly state: string;
}
/** It is not what its owner read any more. */
class Changed extends Error {}
/** Why the server would not do it, in its own words. */
const refusal = async (tried: Promise<unknown> | undefined): Promise<string | undefined> => {
  try { await tried; return undefined; } catch (error) {
    if (error instanceof RpcError) return error.message;
    throw error;
  }
};

export const createGoalSuggestions = (deps: GoalSuggestDeps) => {
  const { store, service, automations, host } = deps;
  const now = deps.now ?? Date.now;
  const recipeIdOf = (one: GoalAutomationFound): string | undefined => (one.kind === 'dish' ? one.dish.recipe_id : one.kind === 'recipe' ? one.recipe_id : undefined);
  const hasSchedule = (one: GoalAutomationFound): boolean => one.kind === 'prompt' || automations.schedulesOf(one).length > 0;

  /** All an automation is made of now, read at once: what a yes may not find changed. */
  const basisOf = (one: GoalAutomationFound): string => {
    if (one.kind === 'prompt') return digest([one.prompt.schedule_id, one.prompt.revision, one.prompt.enabled]);
    const recipe = host.recipeHash(recipeIdOf(one)!);
    if (one.kind === 'recipe') return digest([recipe, automations.used(one.recipe_id), automations.heldBy(one)]);
    const now_ = automations.dishNow(one.dish.dish_id);
    return digest([recipe, now_ === undefined ? null : [now_.dish.enabled, now_.dish.config_overlay, now_.group, now_.dish.connections ?? null, now_.dish.ai_automation ?? null, now_.starts, now_.schedules]]);
  };

  /** What the owner's other goals have of an automation, and what each last asked about it. */
  const alsoServes = (goal_id: string, one: GoalAutomationFound): string[] => service.goalsWith(one.id).filter((other) => other.goal_id !== goal_id).map(({ goal_id: other, words }) => {
    const last = store.acts(other).find((act) => act.tool === GOAL_SUGGEST_TOOL && act.targets.includes(`${AUTOMATION}${one.id}`) && act.state !== 'gone');
    const answer = last === undefined ? '' : last.state === 'done' || last.ended === 'done' ? 'You said yes.' : last.state === 'refused' ? 'You said no.' : last.state === 'waiting' ? 'It waits for your answer.' : 'It was not done.';
    return last === undefined ? `Your goal “${words}”` : `Your goal “${words}”. On ${goalDayText(last.at, deps.timeZone())} it asked you: ${sentence(last.text)} ${answer}`;
  });

  /** What only its owner can do about it is a task that opens it. */
  const theirs = (what: string, one: GoalAutomationFound, opens = one.name): { readonly problem: string } =>
    ({ problem: `${what} Leave them a task for it with ${GOAL_TASK_TOOL}, with “${opens}” in opens, and suggest it once that is done.` });

  const plan = async (goal: Goal, { does: wanted, found, settings: raw, when, why }: Wanted): Promise<Planned | { readonly problem: string }> => {
    const inGoal = goal.automations.some((link) => goalAutomationKey(link.ref) === found.id);
    const given = when !== '' || Object.keys(raw).length > 0; const byAi = goalRunsByAi(found);
    if (wanted === 'switch_off') {
      if (given) return { problem: 'To switch one off, leave out settings and when.' };
      if (!found.on) return { problem: `“${found.name}” is not switched on.` };
    } else if (byAi) {
      if (found.kind === 'recipe') return theirs(`“${found.name}” works by rules that only the user sets up.`, found);
      if (given) return theirs(`Only the user changes how “${found.name}” works: it follows rules of their own.`, found);
      if (found.kind === 'dish' && !found.on && found.dish.ai_automation?.model_source_id === undefined) return theirs(`The user has not chosen the AI account “${found.name}” works with.`, found);
      if (found.kind === 'dish' && found.dish.ai_automation?.paused_why !== undefined) return theirs(`Recued paused “${found.name}” because a payout it made was not what had been checked. Only the user lets it go on.`, found);
    }
    const read = automations.settingsFor(found, raw);
    if ('problem' in read) return read;
    const { settings } = read;
    const times = found.kind === 'prompt' ? [] : automations.schedulesOf(found).filter((schedule) => schedule.mode !== 'one_shot');
    let cron: string | undefined;
    if (when !== '') {
      const asked = when.split(/\s+/u).join(' ');
      if (cronWords(asked) === undefined) return { problem: `“${asked}” cannot be said in words the user would read. Give simpler times as five cron fields, such as "0 9 * * 1-5" for weekdays at 9:00.` };
      const bad = host.badTimes(asked);
      if (bad !== undefined) return { problem: bad };
      if (found.kind !== 'prompt' && automations.startsItself(found)) return { problem: `“${found.name}” starts by itself. ${automations.runsOf(found)} Leave when out.` };
      if (found.kind === 'prompt' && found.prompt.mode === 'one_shot') return theirs(`“${found.name}” runs once, at a time only the user sets.`, found);
      if (times.length > 1) return theirs(`“${found.name}” has several times of its own, which only the user changes.`, found);
      if (asked !== (found.kind === 'prompt' ? found.prompt.cron_expression : times[0]?.cron_expression)) cron = asked;
      if (cron !== undefined && times[0]?.preapproval !== undefined) return theirs(`The next run of “${found.name}” is approved for the time it has now, and only the user can take that back.`, found);
      if (cron !== undefined && found.kind === 'prompt') {
        const why_not = await refusal(host.prompts()?.update({ schedule_id: found.prompt.schedule_id, expected_revision: found.prompt.revision, cron_expression: cron }, true));
        if (why_not !== undefined) return { problem: sentence(why_not) };
      }
    }
    const changes = cron !== undefined || Object.keys(settings).length > 0;
    // What it is, whatever it was called: what is not in this goal is added to it, and one that is there and off is switched on.
    const does: GoalSuggests = wanted === 'switch_off' ? wanted : !inGoal ? 'add' : wanted === 'change' || found.on ? 'change' : 'switch_on';
    if (does === 'change' && !changes) return { problem: `Nothing would change: “${found.name}” is in this goal${found.on ? ', and on' : ''}, and ${given ? 'has these settings and times already' : 'you gave nothing to change'}.` };
    if (does === 'add' && goal.automations.length >= GOAL_AUTOMATIONS_MAX) return { problem: `This goal has ${String(GOAL_AUTOMATIONS_MAX)} automations, which is the most one can have.` };
    const on = does === 'switch_off' ? false : (does === 'add' || does === 'switch_on') && !found.on ? true : undefined;
    if (does === 'add' || does === 'switch_on') {
      if (found.kind === 'prompt' && found.prompt.mode === 'one_shot' && on === true) return theirs(`“${found.name}” runs once, at a time only the user sets.`, found);
      if (cron === undefined && !automations.startsItself(found) && !hasSchedule(found)) return { problem: `“${found.name}” runs only when the user runs it. Say in when at which times it should run.` };
    }
    if (does !== 'switch_off' && found.kind !== 'prompt' && !byAi && (found.on || on === true)) {
      if (found.recipe === null) return theirs(`What “${found.name}” runs is not here any more.`, found);
      const held = { ...automations.heldBy(found), ...settings }; const missing = missingUnattendedSettings(found.recipe, held);
      if (missing.length > 0) {
        const { settings: known } = await automations.sheetOf(found, { settings });
        const needs = missing.flatMap(({ key }) => known.find((one) => one.key === key) ?? []); const may = needs.filter(({ takes }) => takes !== undefined);
        const none = needs.find(({ lacks }) => lacks !== undefined);
        if (none !== undefined) return theirs(`“${found.name}” needs ${none.lacks!}, which the user has not connected.`, found, GOAL_OPENS_CONNECTIONS);
        if (may.length < needs.length) return theirs(`“${found.name}” cannot run before the user fills in ${quoted(needs.filter(({ takes }) => takes === undefined).map(({ label }) => label))}, which only they can.`, found);
        return { problem: `“${found.name}” cannot run without ${may.length === 1 ? 'this setting' : 'these settings'}. Give ${may.length === 1 ? 'it' : 'them'} in settings: ${may.map(({ key, label, takes }) => `${key} (“${label}”) takes ${takes!}`).join('; ')}.` };
      }
      const why_not = host.problem({ name: found.name, recipe_id: recipeIdOf(found)!, ...(found.kind === 'dish' ? { dish: found.dish } : {}), settings: held, timed: cron !== undefined || hasSchedule(found) });
      if (why_not !== undefined) return theirs(sentence(why_not.text), found, why_not.opens);
    }

    // What its owner reads is all it will be.
    const basis = basisOf(found); const change = { settings, ...(cron !== undefined ? { when: cron } : {}) };
    const was = await automations.sheetOf(found); const will = changes ? await automations.sheetOf(found, change) : was;
    const does_ = will.does === undefined ? [] : [row('What it does', will.does)];
    const shown = does === 'switch_off' ? [...does_, row('When it runs', `${was.runs} It stops when you say yes.`)] : [
      ...does_,
      // A ready-made one was not theirs before.
      row('When it runs', `${will.runs}${will.runs === was.runs || found.kind === 'recipe' ? '' : ` Before: ${lowerFirst(was.runs)}`}${does === 'change' && !found.on ? ' It is switched off, and stays so.' : ''}`),
      ...will.settings.filter(({ key }) => Object.hasOwn(settings, key)).map(({ key, label, shown: value }) => row(label, instead(value ?? 'Nothing', was.settings.find((one) => one.key === key)?.shown), true)),
      ...[will.settings.filter(({ key, shown: value }) => value !== undefined && !Object.hasOwn(settings, key))].filter((rest) => rest.length > 0)
        .map((rest) => row(changes && Object.keys(settings).length > 0 ? 'Its other settings' : 'Its settings', rest.map(({ label, shown: value }) => `${label}: ${value!}`).join('\n'))),
      ...(will.asks.length > 0 ? [row('Asks you first', will.asks.map(upperFirst).join('\n'))] : []),
      ...(will.free.length > 0 ? [row('Does without asking', will.free.map(upperFirst).join('\n'))] : []),
      ...(will.asks.length + will.free.length === 0 ? [row('What it changes', 'Nothing')] : []),
      ...(will.ai ? [row('Uses AI', 'At each run')] : []),
    ];
    return { does, settings, basis, ...(cron !== undefined ? { when: cron } : {}), ...(on !== undefined ? { on } : {}), state: digest([does, basis, shown]), rows: shown };
  };

  /** All the settings it would have. */
  const whole = (found: GoalAutomationOwned, settings: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    ({ ...(found.kind === 'dish' ? found.dish.config_overlay : automations.heldBy(found)), ...settings });
  const scheduleOf = (found: GoalAutomationOwned): string | undefined => automations.schedulesOf(found).find((schedule) => schedule.mode !== 'one_shot')?.schedule_id;
  /** ⛔ Worked out as it is asked, and no part of its `state`: the check can fail, and another automation can change before
   *  the owner answers. Neither may stop their yes (D-432: a check that fails holds up no change). */
  const inTheWay = async (found: GoalAutomationFound, { does, settings, when, on }: Planned): Promise<readonly string[]> => {
    if (found.kind === 'prompt' || does === 'switch_off') return [];
    const schedule_id = scheduleOf(found);
    try {
      return await host.inTheWay({ recipe_id: recipeIdOf(found)!, ...(found.kind === 'dish' ? { dish_id: found.dish.dish_id } : {}),
        ...(found.kind === 'recipe' || Object.keys(settings).length > 0 ? { settings: whole(found, settings) } : {}), ...(on !== undefined ? { on } : {}),
        ...(when !== undefined ? { times: { ...(schedule_id !== undefined ? { schedule_id } : {}), on: on ?? found.on } } : {}) });
    } catch (error) {
      deps.log?.('a suggestion could not be compared with the other automations', { automation: found.id, error: error instanceof Error ? error.message : String(error) });
      return [];
    }
  };

  /** What is asked, in a line of the goal's trail. */
  const textOf = async ({ of, settings = {}, when }: GoalSuggestion, title: string): Promise<string> => {
    const found = (await automations.all()).find((one) => one.id === of); const known = found === undefined ? [] : (await automations.sheetOf(found, { settings })).settings;
    const said = Object.keys(settings).map((key) => {
      const setting = known.find((one) => one.key === key); const value = (setting?.told ?? setting?.shown ?? '').replace(/\s+/gu, ' ');
      return `set “${setting?.label ?? key}” to ${value.length > SAID ? `${value.slice(0, SAID - 1).trimEnd()}…` : value}`;
    });
    const parts = [...said, ...(when !== undefined ? [`run it ${cronWords(when) ?? when}`] : [])];
    return parts.length === 0 ? title : `${title}: ${andList(parts)}`;
  };

  return {
    /** A suggestion, settled and checked, with all its owner reads of it; or what to put right first. */
    prepare: async (goal_id: string, raw: Record<string, unknown>): Promise<{ readonly args: Record<string, unknown>; readonly rows: readonly AiAutomationAskRow[] } | { readonly problem: string }> => {
      const goal = store.get(goal_id); const does = GOAL_SUGGESTS.find((one) => one === raw.do); const name = line(raw.automation); const why = line(raw.why);
      if (goal === undefined) return { problem: 'The goal is gone.' };
      if (does === undefined) return { problem: `Say in do one of: ${GOAL_SUGGESTS.join(', ')}.` };
      if (why === '' || why.length > GOAL_WHY_MAX) return { problem: `Say in why how it helps this goal, in up to ${String(GOAL_WHY_MAX)} characters.` };
      if (raw.settings !== undefined && raw.settings !== null && (typeof raw.settings !== 'object' || Array.isArray(raw.settings))) return { problem: 'Give settings as an object: each setting by its key, with its new value.' };
      const named = await automations.find(name);
      if ('near' in named) {
        const pack = name === '' ? undefined : await automations.opens(name);
        if (pack?.kind === 'pack') return { problem: `“${pack.name}” is a pack, not an automation. If the user has to add it first, leave them a task with ${GOAL_TASK_TOOL}, with “${pack.name}” in opens.` };
        return { problem: `The user has no automation called “${name}”.${named.near.length > 0 ? ` The nearest: ${quoted(named.near)}.` : ''} ${GOAL_AUTOMATIONS_TOOL} has their names.` };
      }
      const { found } = named;
      const planned = await plan(goal, { does, found, settings: record(raw.settings), when: line(raw.when), why });
      if ('problem' in planned) return planned;
      const args: GoalSuggestion = { do: planned.does, automation: found.name, of: found.id, ...(Object.keys(planned.settings).length > 0 ? { settings: planned.settings } : {}),
        ...(planned.when !== undefined ? { when: planned.when } : {}), why, state: planned.state };
      const ways = await inTheWay(found, planned); const also = alsoServes(goal_id, found);
      return { args: { ...args }, rows: [...planned.rows, ...(ways.length > 0 ? [row('Can get in the way', ways.join('\n'))] : []),
        ...(also.length > 0 ? [row('Also serves', also.join('\n'))] : []), row('Why', why, true)] };
    },

    /** What it would reach, what it is about, and how its owner reads it: kept with the goal as it is asked. */
    asked: async (raw: Record<string, unknown>, title: string): Promise<{ readonly targets: readonly string[]; readonly reaches: readonly string[]; readonly content: string; readonly text: string }> => {
      const args = settledFrom(raw); const reaches = goalTargetsOf(args?.settings ?? {});
      return { reaches, targets: args === undefined ? reaches : [`${AUTOMATION}${args.of}`, ...subjectsOf(args), ...reaches], content: goalSuggestionDigest(raw), text: args === undefined ? title : await textOf(args, title) };
    },

    /** The owner said yes: exactly what they read is done, or nothing is, and they and their goal are told why. */
    apply: (goal_id: string, raw: Record<string, unknown>): Promise<ChatDispatchResult> => service.alone(goal_id, async () => {
      const not = (detail: string): ChatDispatchResult => ({ ok: false, reason: 'execution_error', detail });
      const args = settledFrom(raw); const content = goalSuggestionDigest(raw);
      const act = store.acts(goal_id).find((one) => one.kind === 'ask' && one.tool === GOAL_SUGGEST_TOOL && one.content === content); const goal = store.get(goal_id);
      if (args === undefined || act === undefined || goal === undefined || !goalWorks(goal)) return not('Recued does not work on this goal any more, so nothing was changed.');
      const done: ChatDispatchResult = { ok: true, result: { done: act.text } };
      if (act.ended === 'done') return done;
      const changed = not(`“${args.automation}” is not as it was when you were asked, so nothing was changed. Your goal looks at it again.`);
      const found = (await automations.all()).find((one) => one.id === args.of);
      const planned = found === undefined ? undefined : await plan(goal, { does: args.do, found, settings: args.settings ?? {}, when: args.when ?? '', why: args.why });
      if (found === undefined || planned === undefined || 'problem' in planned || planned.state !== args.state) return changed;

      const { does, settings, when, on } = planned; const touches = on !== undefined || when !== undefined || Object.keys(settings).length > 0;
      // One that ran only by hand and gets its first times starts by itself from now on, because of this goal.
      const first = found.on && when !== undefined && !automations.startsItself(found) && !hasSchedule(found);
      const others = new Set<string>();
      /** What the goals keep of it, with the change itself. */
      const keep = (ref: GoalAutomationRef): void => {
        const at = now(); const key = goalAutomationKey(ref); const kept = store.get(goal_id); const watch = store.watchOf(goal_id); const seen = watch?.automations[key];
        if (kept === undefined || !goalWorks(kept)) throw new Changed();
        const flagged = (link: GoalAutomationLink): GoalAutomationLink => {
          const { switched_on_by_goal: flag, ...rest } = link;
          return on === true || first || (on === undefined && flag === true) ? { ...rest, switched_on_by_goal: true } : rest;
        };
        const links = does === 'add' ? [...kept.automations, flagged({ ref, counts: { kind: 'all' }, why: args.why, since: at })]
          : kept.automations.map((link) => (goalAutomationKey(link.ref) === key ? flagged(link) : link));
        // By what it is from now on: a ready-made one has just become one of theirs.
        const with_ = { at, work: { acts: [{ ...act, ended: 'done' as const, targets: [...new Set([...act.targets, `${AUTOMATION}${key}`])] }] },
          // What its owner just said yes to is no news to the look that follows.
          ...(watch !== undefined && seen !== undefined && on !== undefined ? { watch: { ...watch, automations: { ...watch.automations, [key]: { ...seen, on } } } } : {}) };
        if (canonicalJsonString(links) === canonicalJsonString(kept.automations)) store.looked(kept, with_);
        else store.save({ ...kept, automations: links, updated_at: at, revision: kept.revision + 1 }, kept.revision, with_);
        for (const { goal_id: other } of touches ? service.goalsWith(key) : []) {
          if (other === goal_id) continue;
          store.worked(other, { at, lines: [{ kind: 'automation', automation: key, text: `For your goal “${kept.words}”, you said yes to this: ${sentence(act.text)}` }] });
          others.add(other);
        }
      };
      /** Nothing moved while the plan was read, the goal itself included. */
      const still = (): void => { if (basisOf(found) !== planned.basis || !goalWorks(store.get(goal_id) ?? goal)) throw new Changed(); };
      let moved = '';
      try {
        if (found.kind === 'prompt') {
          const { schedule_id } = found.prompt; const prompts = host.prompts(); let { revision } = found.prompt; const ref: GoalAutomationRef = { kind: 'prompt', schedule_id };
          if (prompts === undefined) return not('Scheduled prompts cannot be changed now, so nothing was.');
          if (when !== undefined) {
            revision = (await prompts.update({ schedule_id, expected_revision: revision, cron_expression: when }))?.revision ?? revision;
            moved = `“${args.automation}” has its new times, but the rest was not done.`;
          }
          if (on === undefined) host.together(() => keep(ref));
          else await prompts.control(on ? 'resume' : 'pause', { schedule_id, expected_revision: revision }, false, {}, { check: () => undefined, committed: () => keep(ref) });
        } else {
          host.together(() => {
            still();
            const starts = automations.startsItself(found);
            const dish_id = found.kind === 'dish' ? found.dish.dish_id : host.make({ recipe_id: found.recipe_id, settings: whole(found, settings), starts });
            if (found.kind === 'dish' && (on !== undefined || Object.keys(settings).length > 0)) {
              host.change(dish_id, { ...(Object.keys(settings).length > 0 ? { settings: whole(found, settings) } : {}), ...(on !== undefined ? { on } : {}) });
            }
            const schedule_id = scheduleOf(found);
            if (when !== undefined) host.times(dish_id, when, { ...(schedule_id !== undefined ? { schedule_id } : {}), on: on ?? found.on });
            keep({ kind: 'dish', dish_id });
          });
        }
      } catch (error) {
        const conflicts = error instanceof Changed || (error instanceof RpcError && error.code === 'conflict');
        if (moved !== '' && (conflicts || error instanceof RpcError)) return not(`${moved} ${conflicts ? 'It changed meanwhile.' : sentence((error as Error).message)} Your goal looks at it again.`);
        if (conflicts) return changed;
        if (error instanceof RpcError) return not(`${sentence(error.message)} Nothing was changed.`);
        throw error;
      }
      for (const one of [goal_id, ...others]) service.tellChanged(one);
      return done;
    }),
    /** The automation a suggestion of an ended goal left on, switched off by its owner. */
    switchOff: async (ref: GoalAutomationRef): Promise<void> => {
      const found = (await automations.all()).find((one) => { const own = goalAutomationRefOf(one); return own !== undefined && goalAutomationKey(own) === goalAutomationKey(ref); });
      if (found === undefined || !found.on) return;
      if (found.kind === 'prompt') await host.prompts()?.control('pause', { schedule_id: found.prompt.schedule_id });
      else if (found.kind === 'dish') host.change(found.dish.dish_id, { on: false });
    },
  };
};
export type GoalSuggestions = ReturnType<typeof createGoalSuggestions>;
