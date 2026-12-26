import type { AutoRunStatusEntry, Dish, DishReview, EventTrigger, ServerSchedule } from '@recued/contracts';
import { e, formatClientDateTime, type DishRows } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';

const when = (at: number) => formatClientDateTime(at, { includeSeconds: false, includeWeekday: true });
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

export const dishStartSummary = (rows: DishRows): string =>
  [rows.schedules.length && count(rows.schedules.length, 'schedule'),
    rows.triggers.length && count(rows.triggers.length, 'trigger'), rows.timer && '1 timer'].filter(Boolean).join(' · ')
    || 'No automatic starts';

export const dishExceptions = (rows: DishRows): string => {
  const held = rows.schedules.filter(s => s.timed_pause?.pending).length;
  const stopped = rows.schedules.filter(s => !s.enabled && !s.timed_pause?.pending && (s.consecutive_failures ?? 0) > 0).length
    + Number(!!rows.timer?.auto_disabled);
  const off = rows.triggers.filter(t => !t.enabled).length
    + rows.schedules.filter(s => !s.enabled && !s.timed_pause?.pending && !s.consecutive_failures
      && !(s.mode === 'one_shot' && s.last_run_at !== null)).length
    + Number(!!rows.timer && !rows.timer.enabled && !rows.timer.auto_disabled);
  return [stopped && `${stopped} stopped`, held && count(held, 'timed pause'),
    off && `${off} off`].filter(Boolean).join(' · ');
};

export interface StartsView {
  cadence(s: ServerSchedule): string;
  trigger(t: EventTrigger): string;
  timer(t: AutoRunStatusEntry): string;
  waiting(s: ServerSchedule): boolean;
}

/** The inspector and the review share the same explanation of a start.
 * In review, link directly to the rule so a single restart stays possible. */
export const renderDishStarts = (rows: DishRows, view: StartsView, review?: DishReview): string => {
  const action = review?.action;
  const effect = (enabled: boolean, resume: string, finished = false) => {
    if (action === 'remove') return 'Will be removed';
    if (finished) return 'Already ran · no change';
    if (action === 'pause') return enabled ? 'Will pause' : 'Stays off';
    if (action === 'resume') return enabled ? 'Stays on' : resume;
    return '';
  };
  const item = (kind: 'schedules' | 'triggers' | 'auto-run', id: string, title: string, state: string,
    facts: string[], error: string | null, change: string) => {
    const href = serializeShellRoute('automation', kind, id);
    const kindLabel = kind === 'schedules' ? 'Schedule' : kind === 'triggers' ? 'Trigger' : 'Timer';
    return `<li>
      <div class="dish-start-label"><span>${kindLabel} · ${e(state)}</span>
        <a href="${e(href)}" aria-label="${e(`Review ${kindLabel.toLowerCase()} · ${title} (${id})`)}">Review <span aria-hidden="true">→</span></a></div>
      <strong>${e(title)}</strong>
      ${facts.map(text => `<span>${e(text)}</span>`).join('')}
      ${error ? `<span class="automation-row-error">${e(error)}</span>` : ''}
      ${change ? `<b>${e(change)}</b>` : ''}
    </li>`;
  };
  const schedules = [...rows.schedules].sort((a, b) => Number(!!b.timed_pause?.pending) - Number(!!a.timed_pause?.pending)
    || Number(!b.enabled && !!b.consecutive_failures) - Number(!a.enabled && !!a.consecutive_failures)
    || (a.next_run_at ?? Infinity) - (b.next_run_at ?? Infinity)).map(s => {
    const pause = s.timed_pause?.pending;
    const finished = s.mode === 'one_shot' && s.last_run_at !== null;
    const failures = s.consecutive_failures ?? 0;
    const facts: string[] = [];
    if (pause) {
      facts.push(`Paused until ${when(pause.until_at)}`);
      facts.push(pause.first_run_at === null ? 'No first run scheduled' : `First run ${when(pause.first_run_at)}`);
    } else if (!finished && s.enabled && s.next_run_at !== null) facts.push(`Scheduled for ${when(s.next_run_at)}`);
    if (s.occurrence_skip?.pending) facts.push(`Skipping ${when(s.occurrence_skip.pending.run_at)}`);
    if (view.waiting(s)) facts.push('Waiting for your decision on a missed run');
    const next = review?.resume_at[s.schedule_id];
    const restart = `${pause ? 'Ends pause now' : 'Restarts'}${next == null ? '' : ` · Next run ${when(next)}`}`;
    return item('schedules', s.schedule_id, s.mode === 'one_shot' && s.run_at ? `Once · ${when(s.run_at)}` : view.cadence(s),
      finished ? 'Already ran' : pause ? 'Paused' : s.enabled ? 'On' : failures ? `Stopped after ${count(failures, 'failure')}` : 'Off',
      facts, s.last_error, pause && action === 'pause' ? 'Keeps this pause' : effect(s.enabled, restart, finished));
  });
  const triggers = rows.triggers.map(t => item('triggers', t.trigger_id, view.trigger(t), t.enabled ? 'On' : 'Off',
    [t.origin === 'recipe' ? 'From recipe' : 'Added manually'], t.last_error, effect(t.enabled, 'Turns on')));
  const timer = rows.timer;
  const timers = timer?.dish_id ? [item('auto-run', timer.dish_id, view.timer(timer),
    timer.auto_disabled ? 'Stopped after failures' : timer.enabled ? 'On' : 'Off',
    timer.enabled && !timer.auto_disabled && timer.next_run_at !== null ? [`Next check ${when(timer.next_run_at)}`] : [],
    timer.last_failure_reason, effect(timer.enabled && !timer.auto_disabled, 'Restarts timer'))] : [];
  const items = [...schedules, ...triggers, ...timers];
  return items.length ? `<ul class="dish-starts" role="list">${items.join('')}</ul>` : '<p>No automatic starts are attached.</p>';
};

/** A successful RPC acknowledges the dish. The individual stores may
 * have rejected some changes, so verify the following read separately. */
export const dishChangeComplete = (before: DishReview, dish: Dish | undefined, rows: DishRows): boolean => {
  if (before.action === 'remove') return !dish && !rows.schedules.length && !rows.triggers.length && !rows.timer;
  const on = before.action === 'resume';
  return dish?.enabled === on
    && before.schedules.every(s => (on && s.mode === 'one_shot' && s.last_run_at !== null)
      || rows.schedules.some(r => r.schedule_id === s.schedule_id && r.enabled === on))
    && before.triggers.every(t => rows.triggers.some(r => r.trigger_id === t.trigger_id && r.enabled === on))
    && (!before.timer || (rows.timer?.enabled === on && (!on || !rows.timer.auto_disabled)));
};
