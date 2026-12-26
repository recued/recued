import { e } from '@recued/ui-shared';
import { when, type Flow, type FlowSource } from './flow-model.js';
import { flowTimer, parentStop, scheduleLabel, selectedSchedule, selectedTimer } from './flow-starts.js';

const kinds = { dishes: 'Dish', 'auto-run': 'Timer', schedules: 'Schedule', triggers: 'Event rule', prompts: 'Scheduled prompt' };

export const flowHeading = (source: FlowSource | undefined, unavailable: boolean): string => {
  if (!source) return '<h1>Automation flow</h1>';
  const { target, recipe, name } = source;
  const timer = selectedTimer(source);
  const info = timer && flowTimer(source, timer);
  const schedule = selectedSchedule(source);
  const parent = parentStop(source);
  const state = unavailable ? 'Unverified' : parent || (schedule?.timed_pause?.pending ? 'Timed pause'
    : info?.label ?? (source.enabled ? 'On' : 'Paused'));
  const tone = unavailable || parent ? 'quiet' : info?.tripped ? 'stop'
    : source.enabled && !info?.held ? 'done' : 'quiet';
  const recipeName = recipe?.metadata.name || timer?.recipe_name;
  const kind = [kinds[target.section], recipeName !== name && recipeName,
    schedule && scheduleLabel(schedule, source.timeZone)].filter(Boolean).join(' · ');
  const context = unavailable || !timer ? '' : [
    parent && `Timer ${timer.enabled ? 'on' : 'off'} · ${parent === 'Dish paused'
      ? 'The dish must be on for checks to run.' : 'Review the AI pause before making changes.'}`,
    info?.tripped && (timer.last_failure_reason || 'Automatic checks stopped after repeated failures.'),
    !parent && timer.dish_id && !timer.switch_revision && 'This server cannot verify a timer change here. Review it in Auto-run.',
  ].filter(Boolean).join(' ');
  return `<div class="af-summary">
    <span class="af-kind">${e(kind)}</span>
    <div class="af-row"><h1>${e(name)}</h1><small class="af-badge" data-tone="${tone}">${e(state)}</small></div>
    ${context ? `<p>${e(context)}</p>` : ''}
  </div>`;
};

export const flowOutcome = (result: NonNullable<Flow['result']>, run: string) => `<section class="af-outcome" data-tone="${result.tone ?? 'quiet'}" aria-label="Run outcome">
  <div class="af-between"><h2>${e(result.title)}</h2><a href="${e(result.href)}">View in Logs <span aria-hidden="true">→</span></a></div>
  <p>${e(result.text)}</p>
  <div class="af-id"><span>Run ${e(run)}</span><span>${e(when(result.at))}</span></div>
</section>`;
