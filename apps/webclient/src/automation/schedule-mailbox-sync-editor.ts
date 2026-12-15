import type { ScheduleMailboxSyncRequirement, ServerSchedule } from '@recued/contracts';
import {
  readScheduleMailboxSyncFields, renderScheduleMailboxSyncFields, scheduleMailboxes,
  SCHEDULE_MAILBOX_AGE_ATTR, SCHEDULE_MAILBOX_ATTR, type MailboxChoice, type MailboxVariableCallers,
} from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const openScheduleMailboxSyncEditor = (opts: {
  document: Document;
  schedule: ServerSchedule;
  mailboxes: MailboxVariableCallers;
  save(requirement: ScheduleMailboxSyncRequirement | null): Promise<ServerSchedule>;
  onSaved(schedule: ServerSchedule): void;
  onClose(): void;
}) => {
  const { document: doc, schedule } = opts;
  const ui = createFilePickerDialog<never>(doc, 'Mailbox sync requirement');
  const summary = doc.createElement('p');
  summary.textContent = 'Skip the scheduled run if this mailbox has not synced recently.';
  const form = doc.createElement('div');
  form.style.display = 'grid';
  form.style.gap = '12px';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const reload = doc.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload mailboxes';
  reload.hidden = true;
  ui.body.append(summary, form, status, reload);
  const save = doc.createElement('button');
  save.type = 'button';
  save.textContent = 'Save';
  save.disabled = true;
  let saving = false;
  let choices: readonly MailboxChoice[] = [];
  const load = async () => {
    reload.hidden = true;
    save.disabled = true;
    status.textContent = 'Loading mailboxes…';
    try {
      choices = scheduleMailboxes(await opts.mailboxes.list('mail'));
      if (!ui.alive()) return;
      form.innerHTML = renderScheduleMailboxSyncFields(choices, schedule.mailbox_sync?.incarnation ?? '',
        String(schedule.mailbox_sync?.max_age_minutes ?? 30), '', schedule.mailbox_sync?.slug);
      status.textContent = choices.length === 0 ? 'No receiving mailboxes are available.' : '';
      save.disabled = choices.length === 0 && !schedule.mailbox_sync;
    } catch (error) {
      status.textContent = humanizeRpcError(error);
      reload.hidden = false;
    }
  };
  form.addEventListener('change', ev => {
    const target = ev.target as HTMLSelectElement;
    if (!target.hasAttribute(SCHEDULE_MAILBOX_ATTR)) return;
    form.querySelector<HTMLElement>('[data-schedule-sync-age-field]')!.hidden = target.value === '';
  });
  const commit = async () => {
    const mailbox = form.querySelector<HTMLSelectElement>('[' + SCHEDULE_MAILBOX_ATTR + ']')!;
    const age = form.querySelector<HTMLInputElement>('[' + SCHEDULE_MAILBOX_AGE_ATTR + ']')!;
    try {
      const value = readScheduleMailboxSyncFields(choices, mailbox.value, age.value);
      saving = save.disabled = ui.cancel.disabled = mailbox.disabled = age.disabled = true;
      status.textContent = 'Saving…';
      const saved = await opts.save(value);
      if (ui.alive()) {
        opts.onSaved(saved);
        ui.close();
      }
    } catch (error) {
      status.textContent = humanizeRpcError(error);
      status.focus();
    } finally {
      saving = save.disabled = ui.cancel.disabled = mailbox.disabled = age.disabled = false;
    }
  };
  save.addEventListener('click', () => { if (!saving) void commit(); });
  reload.addEventListener('click', () => { void load(); });
  ui.actions.append(save);
  void ui.result.then(opts.onClose);
  ui.show();
  void load();
  return { close: ui.close, pending: () => saving };
};
