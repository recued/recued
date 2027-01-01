import {
  CASE_STEP_LABELS, isCaseMilestone, isMailFactEventPattern, describeCron, type AutoRunStatusEntry, type ServerSchedule,
} from '@recued/contracts';
import { formatClientDateTime, whatStartsIt } from '@recued/ui-shared';
import { timerView } from './auto-run-view.js';
import { sentence, startInWords } from './flow-email-step.js';
import { flowHref, settingsLink, when, words, type FlowSource, type FlowStep } from './flow-model.js';

export const belongsToFlow = (source: FlowSource, section: string, id: string, parent: string | null | undefined) =>
  source.target.section === 'dishes' ? source.target.id === parent : section === source.target.section && id === source.target.id;

const dishStop = ({ dish }: FlowSource) => !dish ? '' : !dish.enabled ? 'Dish paused'
  : dish.ai_automation?.switched_over && dish.ai_automation.paused ? 'AI paused' : '';

export const parentStop = (source: FlowSource) => source.target.section === 'dishes' ? '' : dishStop(source);

export const selectedTimer = (source: FlowSource) => source.target.section === 'auto-run'
  ? source.timers.find(t => (t.dish_id ?? t.recipe_id) === source.target.id) : undefined;

export const selectedSchedule = (source: FlowSource) => source.target.section === 'schedules'
  ? source.schedules.find(s => s.schedule_id === source.target.id) : undefined;

export const flowTimer = ({ dish, recipe, timeZone, last }: FlowSource, timer: AutoRunStatusEntry) => timerView(timer, {
  dish, recipe, timeZone, last, overlay: dish ? { ...dish.inherited_config, ...dish.config_overlay } : timer.config_overlay,
  missingDish: !!timer.dish_id && !dish, missingRecipe: !recipe, stale: false,
});

const time = (at: number) => formatClientDateTime(at, { includeWeekday: true, includeSeconds: false });

export const scheduleLabel = (s: ServerSchedule, zone?: string) => s.mode === 'one_shot' && s.run_at
  ? when(s.run_at) : [describeCron(s.cron_expression), s.time_zone ?? s.timed_pause?.time_zone ?? zone ?? 'Server time'].join(' · ');

export const startLabel = (step: FlowStep) => [step.title, step.text, step.tag].filter(Boolean).join(' · ');

export const startStep = (source: FlowSource): FlowStep => {
  const paths: FlowStep[] = [];
  const parent = dishStop(source);
  const add = (step: FlowStep, enabled: boolean, approval?: { execution_status: string }) => {
    const tag = step.tag ?? (enabled ? 'On' : 'Off');
    paths.push({ ...step, blocked: !!parent || !enabled, tag,
      ...(parent && { timing: parent + ' · Start blocked' }),
      facts: [...(step.facts ?? []), ...(approval ? [`Pre-approval · ${words(approval.execution_status)}`] : []),
        ...(parent ? [parent + '. This start cannot run.'] : [])] });
  };
  for (const trigger of source.triggers) {
    const id = trigger.trigger_id;
    if (!belongsToFlow(source, 'triggers', id, trigger.dish_id)) continue;
    const inbox = source.dish?.ai_automation?.inbox;
    const event = trigger.pattern.startsWith('case.') ? trigger.pattern.split('.')[2] : undefined;
    const email = isMailFactEventPattern(trigger.pattern);
    add({
      title: isCaseMilestone(event) ? CASE_STEP_LABELS[event] : email ? 'When an email is read'
        : inbox ? `New email in ${inbox.slug}` : 'When an event matches',
      text: isCaseMilestone(event) ? 'When a linked case reaches this step.'
        : email ? sentence(startInWords(source, trigger)) : startInWords(source, trigger),
      // The flows that wait for this email: the way back to what asked.
      links: [settingsLink('triggers', id), ...(trigger.after_dish_ids ?? []).flatMap(dish_id => {
        const from = source.dishes.find(row => row.dish_id === dish_id);
        return from ? [{ label: `View “${from.name || words(from.recipe_id)}”`, href: flowHref('dishes', dish_id) }] : [];
      })], rule: { kind: 'trigger', id },
      facts: [trigger.pattern, ...(trigger.fields?.length ? [`When these fields change · ${trigger.fields.join(', ')}`] : [])],
    }, trigger.enabled, trigger.preapproval);
  }
  for (const s of source.schedules) {
    const id = s.schedule_id;
    if (!belongsToFlow(source, 'schedules', id, s.dish_id)) continue;
    const pause = s.timed_pause?.pending;
    const first = pause ? pause.first_run_at : s.enabled ? s.next_run_at : null;
    const timing = [
      ...(pause ? [`Paused until ${time(pause.until_at)}`] : []),
      ...(first && !parent ? [`${pause ? 'First run' : 'Next run'} ${time(first)}`] : []),
    ];
    add({
      title: s.mode === 'one_shot' ? 'Run once' : 'On a schedule', text: scheduleLabel(s, source.timeZone),
      ...(pause && { tag: 'Timed pause' }), timing: timing.join(' · '),
      links: [settingsLink('schedules', id)], rule: { kind: 'schedule', id },
      facts: [...timing, ...(s.occurrence_skip?.pending ? [`Skipping ${time(s.occurrence_skip.pending.run_at)}`] : []),
        ...(s.mailbox_sync ? ['Wait for the required mailbox sync.'] : []),
        ...(s.working_day_calendar ? ['Use the working day calendar.'] : [])],
    }, s.enabled && !pause, s.preapproval);
  }
  for (const timer of source.timers) {
    const id = timer.dish_id ?? timer.recipe_id;
    if (!belongsToFlow(source, 'auto-run', id, timer.dish_id)) continue;
    const info = flowTimer(source, timer);
    const timing = [
      ...(!parent ? [info.next] : []),
      ...(!parent && info.earlierCheck ? [`Next check ${info.earlierCheck}`] : []),
    ];
    add({
      title: 'On a timer', text: [info.cadence, info.zone].filter(Boolean).join(' · '),
      tag: parent ? timer.enabled ? 'Timer on' : 'Timer off' : info.label, timing: timing.join(' · '),
      links: [settingsLink('auto-run', id)], rule: { kind: 'timer', id },
      facts: [...timing, ...(timer.auto_disabled && timer.last_failure_reason ? [timer.last_failure_reason] : [])],
    }, timer.enabled && !timer.auto_disabled, timer.preapproval);
  }
  if (source.target.section === 'dishes') {
    for (const door of source.recipe?.webhook_triggers ?? []) {
      paths.push({ title: 'Incoming webhook', text: door.event_types.join(', '), facts: [`Requires the connected webhook · ${door.binding}`],
        links: [settingsLink('dishes', source.target.id)] });
    }
  }
  const line = source.what?.sections.find(s => s.key === 'reads')?.lines.find(row => row.key === 'source')?.text;
  if (paths.length === 1) {
    const first = paths[0]!;
    return { ...first, facts: [...(line ? [line] : []), ...first.facts ?? []] };
  }
  if (!paths.length) return { title: 'What starts it', text: line ?? (source.recipe && whatStartsIt(source.recipe))
    ?? 'No automatic start is listed.', links: [settingsLink(source.target.section, source.target.id)] };
  // Two rules can have identical descriptions even after zone and state are shown.
  const labels = paths.map(startLabel);
  for (const [i, path] of paths.entries()) {
    if (path.rule && labels.indexOf(labels[i]!) !== labels.lastIndexOf(labels[i]!)) path.text += ' · ' + path.rule.id;
  }
  return { title: 'What starts it', text: 'Any active start can begin a run.', paths, facts: line ? [line] : [] };
};
