import { calendarWallClockCandidates, calendarWallClockValue } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const openMailSnoozeDialog = (opts: {
  doc: Document;
  now: () => number;
  save: (until: number) => Promise<void>;
  signal: AbortSignal;
}) => {
  const { doc, now, signal } = opts;
  const ui = createFilePickerDialog<void>(doc, 'Snooze conversation', signal);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tomorrow = new Date(now());
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const form = doc.createElement('form');
  form.id = 'mail-snooze-form';
  form.className = 'file-options';
  const until = doc.createElement('input');
  until.type = 'datetime-local';
  until.value = calendarWallClockValue(tomorrow.getTime(), zone);
  until.required = true;
  const label = doc.createElement('label');
  label.append('Return at', until);
  const hint = doc.createElement('p');
  hint.textContent = `Time zone · ${zone.replaceAll('_', ' ')}. An incoming reply returns the conversation sooner.`;
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  error.tabIndex = -1;
  const save = doc.createElement('button');
  save.type = 'submit';
  save.setAttribute('form', form.id);
  save.textContent = 'Snooze';
  form.append(label);
  ui.body.append(form, hint, error);
  ui.actions.append(save);
  let saving = false;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    error.hidden = true;
    try {
      const at = calendarWallClockCandidates(until.value, zone)[0];
      if (at === undefined || at <= now()) throw new Error('Choose a valid time in the future.');
      saving = true;
      until.disabled = ui.cancel.disabled = true;
      save.setAttribute('aria-disabled', 'true');
      save.textContent = 'Snoozing…';
      await opts.save(at);
      ui.close();
    } catch (cause) {
      if (ui.alive()) {
        error.textContent = humanizeRpcError(cause);
        error.hidden = false;
        error.focus();
      }
    } finally {
      saving = false;
      if (ui.alive()) {
        until.disabled = ui.cancel.disabled = false;
        save.removeAttribute('aria-disabled');
        save.textContent = 'Snooze';
      }
    }
  });
  ui.show();
  if (ui.alive()) until.focus();
  return ui.result;
};
