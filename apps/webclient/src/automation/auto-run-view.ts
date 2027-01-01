import type { AutoRunStatusEntry, DishListRow, ServerRecipeListEntry, TimerLastRun } from '@recued/contracts';
import {
  e, formatClientDateTime, intervalInWords, recipeTimeWindow, timerNextCheck, timerRunsPhrase, timerWaitsForData,
  counted,
} from '@recued/ui-shared';
import { AUTOMATION_ACTION_ATTR, AUTOMATION_RULE_ID_ATTR } from './by-recipe.js';

type TimerContext = {
  recipe: ServerRecipeListEntry['recipe'] | undefined;
  dish: DishListRow | undefined;
  overlay: Readonly<Record<string, unknown>>;
  timeZone: string | undefined;
  /** The dish's newest run: a recipe that runs once a day has run today. */
  last?: TimerLastRun | undefined;
  missingDish: boolean;
  missingRecipe: boolean;
  stale: boolean;
};

const when = (at: number) => formatClientDateTime(at, { includeWeekday: true, includeSeconds: false });

/** A roster timestamp is a check. A recipe's hours can move the first
 * eligible run, and a calendar or page change can make it unknowable. */
export const timerView = (timer: AutoRunStatusEntry, context: TimerContext) => {
  const { recipe, dish, overlay, timeZone, last, missingDish, missingRecipe, stale } = context;
  const id = timer.dish_id ?? timer.recipe_id;
  const name = timer.recipe_name || recipe?.metadata.name || timer.recipe_id;
  const desk = dish?.name ?? timer.dish_name;
  const title = desk ? `${name} — ${desk}` : name;
  const blocked = dish?.enabled === false && !missingDish;
  const held = timer.preapproval?.execution_status === 'held' || timer.preapproval?.execution_status === 'in_doubt';
  const tripped = timer.auto_disabled && timer.enabled;
  const armed = stale || missingDish ? 'waiting' : blocked || !timer.enabled ? 'off'
    : tripped ? 'tripped' : held ? 'waiting' : 'on';
  const label = stale ? 'Unverified' : missingDish ? 'Dish unknown' : blocked ? 'Dish paused'
    : !timer.enabled ? timer.dish_id ? 'Paused' : 'Not switched on'
    : tripped ? `Tripped (${counted(timer.consecutive_failures, 'failure')})` : held ? 'Needs you' : 'On';
  const readIssue = missingDish || missingRecipe;
  const window = recipe && recipeTimeWindow(recipe, overlay);
  const gated = recipe && timerWaitsForData(recipe, overlay);
  const check = !recipe || gated || window?.kind === 'unreadable';
  const cadence = readIssue ? 'Timing unavailable' : recipe
    ? timerRunsPhrase(recipe, timer.interval_ms, overlay).replace(/^runs /, '')
    : `Checks every ${intervalInWords(timer.interval_ms)}`;
  // Coming up can include a separately marked last-known time on a failed read.
  const candidate = timer.enabled && !blocked && !tripped && !held && !readIssue
    ? timerNextCheck(timer, recipe, overlay, timeZone, last) : null;
  const at = stale ? null : candidate;
  const nextLabel = check ? 'Next check' : 'Next run';
  const next = stale || readIssue ? 'Timing unavailable'
    : blocked ? `Timer ${timer.enabled ? 'on' : 'off'} · Dish paused`
    : armed === 'tripped' ? 'Stopped after failures'
    : armed === 'waiting' ? 'Waiting for your decision'
    : armed === 'off' ? 'No automatic checks'
    : at === null ? 'No time scheduled' : `${nextLabel} ${when(at)}`;
  const toggleTo = !timer.enabled || tripped;
  // A paused parent cannot be reactivated by enabling just its timer.
  const canToggle = !stale && (!toggleTo || (!blocked && !readIssue));
  const action = !timer.enabled ? timer.dish_id ? 'Resume' : 'Switch on' : tripped ? 'Re-arm' : 'Pause';
  return {
    timer, dish, id, title, armed, label, blocked, held, tripped, readIssue, missingDish, missingRecipe,
    eligibleRun: check ? null : candidate,
    cadence: cadence + (timer.dynamic && !readIssue ? ' (dynamic)' : ''), next, at, nextLabel, toggleTo, canToggle, action,
    zone: !readIssue && window?.kind === 'window' ? timeZone ?? 'Server time' : null,
    // Show the raw check alongside a later eligible run, never as that run.
    earlierCheck: !check && at !== null && timer.next_run_at !== null && timer.next_run_at < at ? when(timer.next_run_at) : null,
  } as const;
};

export type TimerView = ReturnType<typeof timerView>;

export const timerOverview = (items: readonly TimerView[]): string => {
  const line = (item: TimerView, text: string, error = false) =>
    `<li><button type="button" ${AUTOMATION_ACTION_ATTR}="inspect:auto_run" ${AUTOMATION_RULE_ID_ATTR}="${e(item.id)}">
      <strong>${e(item.title)}</strong><span class="${error ? 'dish-problem' : ''}">${e(text)}</span>
      <b>Details <span aria-hidden="true">→</span></b>
    </button></li>`;
  const section = (label: string, lines: string[]) => lines.length
    ? `<section><h3>${e(label)}</h3><ul>${lines.join('')}</ul></section>` : '';
  const issues = items.filter(t => t.tripped || t.held || t.readIssue || t.blocked)
    .map(t => line(t, t.blocked || t.readIssue ? t.next : t.tripped
      ? t.timer.last_failure_reason || t.label : 'Waiting for your decision', t.tripped));
  const upcoming = items.filter(t => t.at !== null).sort((a, b) => a.at! - b.at!).slice(0, 6).map(t => line(t, t.next));
  const content = section('Needs attention', issues) + section('Upcoming runs and checks', upcoming);
  return content ? `<aside aria-label="Timer activity" class="automation-rule-inspector dish-overview">${content}</aside>` : '';
};
