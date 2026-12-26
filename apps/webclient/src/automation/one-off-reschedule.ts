import type { ServerSchedule } from '@recued/contracts';
import { describePickedInstantOnServer, formatClientDateTime } from '@recued/ui-shared';
import { mountScheduleTime, type ScheduleTimeOptions } from './schedule-time-form.js';

export type OneOffRescheduleCaller = (args: {
  schedule_id: string; run_at: number; expected_revision: string;
}) => Promise<{ schedule: ServerSchedule }>;

const localValue = (at: number): string => {
  const d = new Date(at), pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const pickedTime = (value: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return null;
  const at = new Date(value).getTime();
  // Reject normalized dates, including a clock time skipped by daylight saving.
  return Number.isFinite(at) && localValue(at) === (value.length === 16 ? value + ':00' : value) ? at : null;
};

/** Another date and time for a one-off run. */
export const mountOneOffReschedule = (options: ScheduleTimeOptions & {
  save: OneOffRescheduleCaller; serverTimeZone?(): string | undefined;
}) => {
  options.host.dataset.recuedOneOffReschedule = options.schedule.schedule_id;
  return mountScheduleTime<number>(options, changed => {
    const doc = options.host.ownerDocument, browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const format = (at: number) => formatClientDateTime(at, { timeZone: browserZone });
    // The field holds whole seconds: left alone, it stands for the exact saved instant.
    let savedAt = options.schedule.run_at!, savedValue = localValue(savedAt);
    const label = doc.createElement('label'); label.textContent = `New date and time (${browserZone}) `;
    const input = doc.createElement('input'); input.type = 'datetime-local'; input.step = '1';
    input.className = 'automation-input'; input.value = savedValue; label.append(input);
    const preview = doc.createElement('p'); preview.className = 'automation-detail-note';
    const value = () => input.value === savedValue ? savedAt : pickedTime(input.value);
    const describe = () => {
      const at = value();
      preview.textContent = at === null ? 'Choose a valid date and time.'
        : `New run: ${format(at)}. ${describePickedInstantOnServer(at, options.serverTimeZone?.(), { clientZone: browserZone }) ?? ''}`.trim();
    };
    input.addEventListener('input', () => { describe(); changed(); });
    return {
      title: 'Reschedule one-off run', savedTitle: 'Run time confirmed', noun: 'time', controls: [label, preview],
      show: (_schedule, disabled, gone) => { input.disabled = disabled; input.readOnly = gone; describe(); },
      focus: () => input.focus({ preventScroll: true }),
      value,
      problem: () => { const at = value(); return at === null || at <= options.now() ? 'Choose a valid future date and time.' : null; },
      saved: schedule => schedule.run_at!,
      format,
      notes: schedule => ['Settings and history stay the same. Any review of the old time will need to be renewed.', schedule.preapproval
        ? 'This reviewed run will stay paused. Review the new time before enabling it.'
        : 'A paused run stays paused.'],
      confirmation: schedule => schedule.last_run_at !== null
        ? `Run time confirmed: ${format(schedule.run_at!)}. This run has already started; see Recent activity.`
        : `Scheduled for ${format(schedule.run_at!)}.${schedule.enabled ? '' : ' This run is paused.'}`,
      save: (run_at, from) => options.save({ schedule_id: from.schedule_id, run_at, expected_revision: from.reschedule_revision! }),
      rebase: schedule => { savedAt = schedule.run_at!; savedValue = localValue(savedAt); },
    };
  });
};
