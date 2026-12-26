import { SCHEDULE_REPEAT_CHOICES } from '@recued/contracts';
import { PROMPT_WEEKDAY_NAMES, type PromptRepeatFrequency, type PromptRepeatValues } from './prompt-repeat.js';

/** The controls for the days and time something repeats at: a scheduled request's, and a recipe's schedule's. */
export const mountRepeatFields = (host: HTMLElement, initial: PromptRepeatValues, timeLabel = 'Time') => {
  const doc = host.ownerDocument;
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string) => { const el = doc.createElement(tag); el.textContent = text; return el; };
  const field = <T extends HTMLInputElement | HTMLSelectElement>(label: string, el: T): T => {
    const wrap = doc.createElement('label'), caption = node('span', label); caption.id = `schedule-field-${crypto.randomUUID()}`;
    el.setAttribute('aria-labelledby', caption.id); wrap.append(caption, el); host.append(wrap); return el;
  };
  const input = (type: string, value: string) => { const el = doc.createElement('input'); el.type = type; el.value = value; return el; };
  const choice = (options: ReadonlyArray<readonly [value: string, label: string]>, value: string) => {
    const select = doc.createElement('select');
    for (const [key, label] of options) { const option = node('option', label); option.value = key; select.append(option); }
    select.value = value; return select;
  };
  const frequency = field('Repeat', choice(SCHEDULE_REPEAT_CHOICES, initial.frequency));
  const clock = field(timeLabel, input('time', initial.clock));
  const weekday = field('Day of week', choice(PROMPT_WEEKDAY_NAMES.map((day, i) => [String(i), day]), initial.weekday));
  const days = doc.createElement('fieldset'); days.className = 'prompt-schedule-days'; days.append(node('legend', 'Days of week'));
  const dayChoices = doc.createElement('div'); days.append(dayChoices); host.append(days);
  const selected = initial.selectedWeekdays ?? [initial.weekday];
  const dayInputs = [1, 2, 3, 4, 5, 6, 0].map(day => {
    const label = doc.createElement('label'); label.className = 'prompt-schedule-check';
    const box = input('checkbox', String(day)); box.checked = selected.includes(box.value);
    label.append(box, node('span', PROMPT_WEEKDAY_NAMES[day]!)); dayChoices.append(label); return box;
  });
  const monthDay = input('number', initial.monthDay ?? '1'); monthDay.min = '1'; monthDay.max = '31'; monthDay.step = '1'; field('Day of month', monthDay);
  const monthHelp = node('p', 'For days 29–31, months without that date are skipped.'); monthHelp.className = 'prompt-schedule-note';
  monthHelp.id = `schedule-month-help-${crypto.randomUUID()}`; monthDay.setAttribute('aria-describedby', monthHelp.id); host.append(monthHelp);
  const cron = field('Custom schedule (cron)', input('text', initial.cron));
  const cronHelp = node('p', 'Use five cron fields, with at least five minutes between occurrences.'); host.append(cronHelp);

  let shown = true, locked = false;
  const paint = () => {
    const is = (kind: PromptRepeatFrequency) => shown && frequency.value === kind;
    frequency.parentElement!.hidden = !shown;
    clock.parentElement!.hidden = !shown || is('custom'); clock.required = shown && !is('custom');
    weekday.parentElement!.hidden = !is('weekly'); days.hidden = !is('selected_days');
    monthDay.parentElement!.hidden = monthHelp.hidden = !is('monthly'); monthDay.required = is('monthly');
    cron.parentElement!.hidden = cronHelp.hidden = !is('custom'); cron.required = is('custom');
    for (const el of [frequency, clock, weekday, ...dayInputs, cron]) el.disabled = locked;
    // Inactive numeric controls must not block another cadence's submission.
    monthDay.disabled = locked || !is('monthly');
  };
  frequency.addEventListener('change', paint); paint();
  return {
    parts: [frequency, clock, weekday, days, monthDay, cron] as const,
    values: (): Required<PromptRepeatValues> => ({
      frequency: frequency.value as PromptRepeatFrequency, clock: clock.value, weekday: weekday.value, cron: cron.value,
      selectedWeekdays: dayInputs.filter(box => box.checked).map(box => box.value).sort(), monthDay: monthDay.value,
    }),
    show: (on: boolean, disabled = false) => { shown = on; locked = disabled; paint(); },
  };
};
