import { describeCron, type PromptSchedulePreview, type ServerSchedule } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { formatReminderTimePreview } from '../reminders/reminder-time.js';
import { promptRepeatCron, readPromptRepeat } from './prompt-repeat.js';
import { mountPromptSchedulePreview } from './prompt-schedule-preview.js';
import { mountRepeatFields } from './repeat-fields.js';
import { mountScheduleTime, type ScheduleTimeOptions } from './schedule-time-form.js';

export interface RecurringTimingCallers {
  preview(input: { schedule_id: string; cron_expression: string }): Promise<PromptSchedulePreview>;
  save(input: { schedule_id: string; cron_expression: string; expected_cron_expression: string }): Promise<{ schedule: ServerSchedule }>;
}

/** Other days and times for a recipe's repeating schedule. */
export const mountRecurringTiming = (options: ScheduleTimeOptions & { calls: RecurringTimingCallers; timeZone?: string }) => {
  options.host.dataset.recuedRecurringTiming = options.schedule.schedule_id;
  return mountScheduleTime<string>(options, changed => {
    const doc = options.host.ownerDocument, { schedule_id, cron_expression: cron } = options.schedule, zone = options.timeZone;
    const when = (at: number) => zone ? formatReminderTimePreview(at, zone) : formatClientDateTime(at, { includeSeconds: false, includeWeekday: true });
    const fields = doc.createElement('div'); fields.className = 'automation-repeat-fields';
    const repeat = mountRepeatFields(fields, { ...readPromptRepeat(cron), cron }, zone ? `Time (${zone})` : 'Time');
    const read = () => promptRepeatCron(repeat.values());
    const previewHost = doc.createElement('section');
    let shown: ServerSchedule = options.schedule, previewed = '';
    const preview = mountPromptSchedulePreview({
      host: previewHost, readTiming: () => ({ mode: 'recurring', time_zone: zone ?? '', cron_expression: read() }),
      calculate: timing => options.calls.preview({ schedule_id, cron_expression: timing.cron_expression! }),
      get paused() { return !shown.enabled && !shown.timed_pause?.pending; },
      // What a missed run does is this schedule's own setting.
      missedNote: '',
    });
    for (const part of repeat.parts) for (const type of ['input', 'change']) part.addEventListener(type, () => { changed(); preview.refresh(); });
    return {
      title: 'Edit timing', savedTitle: 'Timing saved', noun: 'timing', controls: [fields, previewHost],
      show: (schedule, disabled, gone) => {
        shown = schedule; repeat.show(true, disabled || gone); previewHost.hidden = gone;
        const basis = JSON.stringify([schedule.cron_expression, schedule.enabled, schedule.last_run_at, schedule.occurrence_skip, schedule.timed_pause]);
        if (!gone && basis !== previewed) { previewed = basis; preview.refresh(0); }
      },
      focus: () => repeat.parts[0].focus({ preventScroll: true }),
      value: () => { try { return read(); } catch { return null; } },
      problem: () => { try { read(); return null; } catch (error) { return (error as Error).message; } },
      saved: schedule => schedule.cron_expression,
      format: describeCron,
      notes: schedule => {
        const skipped = schedule.occurrence_skip?.pending?.run_at;
        return [
          ...(schedule.preapproval ? ['The next run is approved. Remove that approval before saving new timing.'] : []),
          ...(skipped !== undefined && skipped > options.now() ? [`The run on ${when(skipped)} is skipped. It stays skipped only if the new timing also has a run then.`] : []),
        ];
      },
      confirmation: schedule => {
        const next = schedule.enabled || schedule.timed_pause?.pending ? schedule.next_run_at : null;
        return `${describeCron(schedule.cron_expression)}.${next !== null ? ` Next run: ${when(next)}.` : schedule.enabled ? '' : ' This schedule is paused.'}`;
      },
      save: (cron_expression, from) => options.calls.save({ schedule_id, cron_expression, expected_cron_expression: from.cron_expression }),
      dispose: preview.dispose,
    };
  });
};
