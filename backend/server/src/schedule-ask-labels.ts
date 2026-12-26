/** 2026-12-23 — how the owner knows what a held schedule names (`value_labels`: on the approval, never shown to the AI): the
 *  recipe or the saved request by its name, and when it runs, in words and on the clock it runs on. An approval said
 *  "Recipe id: acme/weekly-report · Cron expression: 0 8 * * 1", and nowhere that 8:00 was the server's clock, not theirs. */

import { approvalEventTime, cronZoneFor, type ApprovalValueLabels, type PromptSchedule } from '@recued/contracts';
import { nextScheduleMatch } from '@recued/scheduler';
import { parseInstantWithOffset } from '@recued/transforms';

import { cronWords } from './goals/goal-automation-words.js';
import type { PromptSchedules } from './prompt-schedules.js';
import type { RecipeStore } from './recipe-store.js';
import { calledRecipeTitle, recipeToolTitle, resolveRecipeId } from './recipe-tool-name.js';
import type { InstalledRecipeScheduler } from './schedule-installed-recipe.js';

/** One date, or a repeat on the clock it runs on. */
type ScheduleTimes = { readonly at: number } | { readonly cron: string; readonly zone: string };

const serverZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
const dayAndTime = (at: number, zone: string): string | undefined => approvalEventTime({ start_at: at, end_at: at }, zone);
const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** When a schedule runs, for someone whose clock is `reader`: "every weekday at 07:30", "Fri 15 Jan 2027, 08:00, once". A repeat
 *  keeps the clock it runs on, named where it is not theirs. Times no words say exactly are told by the next three, as the
 *  scheduler finds them: it reads some fields its own way, so words of our own could say a day it never runs. */
export const scheduleRunsWords = (times: ScheduleTimes, reader: string | undefined, now: number): string | undefined => {
  if ('at' in times) {
    const said = dayAndTime(times.at, reader ?? serverZone());
    return said === undefined ? undefined : `${said}${reader === undefined ? ` (${serverZone()})` : ''}, once`;
  }
  const { cron, zone } = times;
  const clock = zone === reader ? '' : ` (${zone})`;
  const words = cronWords(cron, { approval: true });
  if (words !== undefined) return `${words}${clock}`;
  const next: string[] = [];
  for (let from = now; next.length < 3;) {
    const at = nextScheduleMatch({ cron_expression: cron }, from + 60_000, zone);
    const said = at === null ? undefined : dayAndTime(at, zone);
    if (at === null || said === undefined) break;
    next.push(said);
    from = at;
  }
  return next.length === 0 ? undefined : `${next.join(', then ')}, and so on${clock}`;
};

const timesOf = ({ mode, run_at, cron_expression, time_zone }: Pick<PromptSchedule, 'mode' | 'run_at' | 'cron_expression' | 'time_zone'>): ScheduleTimes | undefined =>
  mode === 'one_shot' ? (run_at === undefined ? undefined : { at: run_at })
    : cron_expression === undefined ? undefined : { cron: cron_expression, zone: time_zone };

/** The names for one held call of a tool that schedules, or that stops a recipe. `reader`: the clock of the owner's chat. */
export const scheduleAskLabels = async (
  deps: {
    readonly getRecipeStore: () => Pick<RecipeStore, 'get'>;
    readonly getInstalledRecipeScheduler?: () => InstalledRecipeScheduler | undefined;
    readonly getPromptSchedules?: () => Pick<PromptSchedules, 'get'> | undefined;
    readonly now?: () => number;
  },
  raw: unknown,
  reader: string | undefined,
): Promise<ApprovalValueLabels | undefined> => {
  const args = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const text = (key: string): string | undefined => {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };
  const labels: Record<string, Record<string, string>> = {};
  const name = (key: string, words: string | undefined): void => {
    if (words !== undefined) labels[key] = { [String(args[key])]: words };
  };
  const now = deps.now?.() ?? Date.now();
  const recipe = text('recipe_id'), schedule = text('schedule_id'), cron_expression = text('cron_expression'), zone = text('time_zone');
  const run_at = parseInstantWithOffset(args.run_at) ?? undefined;

  // On one line and cut short, as Chat names a recipe elsewhere: its publisher wrote it.
  if (recipe !== undefined) name('recipe_id', calledRecipeTitle((ref) => recipeToolTitle(deps.getRecipeStore(), ref), { tool_name: 'recipe.schedule', tier: 1, args: { recipe_id: recipe } }));
  const saved = schedule === undefined ? undefined : await deps.getPromptSchedules?.()?.get(schedule);
  if (saved !== undefined) {
    const at = timesOf(saved);
    const title = saved.title.replace(/\s+/gu, ' '), runs = at === undefined ? undefined : scheduleRunsWords(at, reader, now);
    name('schedule_id', runs === undefined ? title : `${title}, ${runs}`);
  }

  // What it is asked to run at: a recipe's schedule on the clock the scheduler would give it, a saved request's on its own.
  let asked: ScheduleTimes | undefined;
  if (args.mode === 'one_shot') asked = run_at === undefined ? undefined : { at: run_at };
  else if (recipe !== undefined && cron_expression !== undefined) {
    // Asked for switched off, so its settings are not gone through a second time: only its clock is read.
    const made = deps.getInstalledRecipeScheduler?.()?.({ recipe_id: resolveRecipeId(recipe, deps.getRecipeStore()), publisher_id: 'local',
      mode: 'recurring', cron_expression, enabled: false }, { check: true }).schedule;
    asked = made === undefined ? undefined : { cron: cron_expression, zone: cronZoneFor(made, serverZone()) };
  } else if (saved !== undefined) {
    asked = timesOf({ mode: saved.mode, run_at: run_at ?? saved.run_at, cron_expression: cron_expression ?? saved.cron_expression, time_zone: zone ?? saved.time_zone });
  } else if (cron_expression !== undefined && zone !== undefined) asked = { cron: cron_expression, zone };
  const runs = asked === undefined ? undefined : scheduleRunsWords(asked, reader, now);
  if (runs !== undefined) for (const key of ['cron_expression', 'run_at', 'time_zone']) if (args[key] !== undefined) name(key, capital(runs));
  return Object.keys(labels).length > 0 ? labels : undefined;
};
