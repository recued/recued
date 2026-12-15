import { REMINDER_TEXT_MAX, isLocalTaskReminderReference, isReminderState, isReminderLeadMinutes,
  readReminderMailReference, readReminderRecordReference, sameReminderMailReference, sameReminderRecordReference,
  type ReminderCreateRequest, type ReminderRecordReference, type ReminderMailReference, type ReminderCreateResult,
  type ReminderTaskDeadlineCreateRequest } from '@recued/contracts';
import { stampZone } from '@recued/ui-shared';
import { formatReminderTimePreview, reminderTimePreset, reminderWallClockValue } from './reminder-time.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { createReminderDraftCheckpoint, reminderDraftAt, reminderDraftRequest, reminderDraftSource, reminderDraftText,
  type ReminderDraftEntry, type ReminderDraftValues, type ReminderRecoveryStore } from './reminder-draft-recovery.js';

/** Shared creation and recovery for reminders, linked records and alarms. */
export const mountReminderCreateForm = (options: {
  host: HTMLElement; kind?: 'alarm' | 'reminder'; now?: () => number;
  create: (args: ReminderCreateRequest) => Promise<ReminderCreateResult>;
  createForTaskDeadline?: (args: ReminderTaskDeadlineCreateRequest) => Promise<ReminderCreateResult>;
  timeZone?: () => string | undefined; recovery?: ReminderRecoveryStore; desktopSplit?: boolean;
  allowTaskCondition?: boolean;
  onClose: (result?: ReminderCreateResult, keptId?: string) => void;
}) => {
  const { host } = options, doc = host.ownerDocument, now = options.now ?? Date.now;
  let active = false, busy = false, disposed = false, needsCheck = false;
  let values: ReminderDraftValues | null = null;
  let readFields: (() => void) | undefined;
  const checkpoint = createReminderDraftCheckpoint({ store: options.recovery, now, changed: () => {
    const status = host.querySelector('[data-reminder-recovery-status]'); if (status) status.textContent = checkpoint.message();
  } });
  const capture = () => { if (values && !needsCheck) { readFields?.(); checkpoint.capture(values); } };
  const flush = () => { capture(); return checkpoint.flush(); };
  const close = (result?: ReminderCreateResult, keptId?: string) => {
    checkpoint.suspend(); active = false; values = null; needsCheck = false; readFields = undefined; host.replaceChildren(); options.onClose(result, keptId);
  };
  const mount = (focus = true) => {
    const draft = values!, alarm = draft.kind === 'alarm';
    const form = doc.createElement('form'); form.dataset.reminderCreateForm = '';
    if (alarm) form.dataset.automationAlarmForm = '';
    if (options.desktopSplit) form.dataset.reminderCreateWorkspace = '';
    const group = (className: string): HTMLElement => {
      if (!options.desktopSplit) return form;
      const section = doc.createElement('div');
      section.className = className;
      form.append(section);
      return section;
    };
    const header = group('reminder-create-heading');
    const heading = doc.createElement('h3'); heading.textContent = alarm ? 'Alarm details' : draft.fromHistory ? 'Remind again' : 'New reminder'; header.append(heading);
    const intro = doc.createElement('p'); intro.textContent = draft.fromHistory
      ? 'Create a new one-off reminder. The original stays in history. Your notification settings and quiet hours apply.'
      : 'Send yourself a one-off reminder at the chosen time. It follows your notification settings and quiet hours.'; header.append(intro);
    const source = reminderDraftSource(draft);
    if (source) { const link = doc.createElement('a'); link.href = source.href; link.textContent = source.label; header.append(link); }
    if (options.recovery) {
      const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.dataset.reminderRecoveryStatus = '';
      status.textContent = checkpoint.message(); header.append(status);
    }
    const field = (container: HTMLElement, label: string, input: HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement) => {
      const wrapper = doc.createElement('label'), caption = doc.createElement('span'); caption.textContent = label;
      wrapper.append(caption, input); container.append(wrapper);
      return wrapper;
    };
    const message = doc.createElement('textarea'); message.required = true; message.maxLength = REMINDER_TEXT_MAX; message.rows = 3;
    message.value = draft.text; field(form, alarm ? 'Alarm message' : 'Reminder', message);
    const timing = group('reminder-create-timing');
    const deadline = draft.taskDeadline;
    const mode = deadline ? doc.createElement('select') : undefined;
    const lead = deadline ? doc.createElement('input') : undefined;
    if (deadline && mode && lead) {
      for (const [value, label] of [['fixed', 'At a specific time'], ['deadline', 'Before the task deadline']]) {
        const option = doc.createElement('option'); option.value = value; option.textContent = label; mode.append(option);
      }
      mode.value = deadline.selected ? 'deadline' : 'fixed';
      field(timing, 'Reminder timing', mode);
      lead.type = 'number'; lead.min = '1'; lead.step = '1'; lead.value = deadline.minutes;
    }
    const time = doc.createElement('input'); time.type = 'datetime-local'; time.required = true; time.value = draft.time;
    const condition = !alarm && isLocalTaskReminderReference(draft.record_ref)
      && (options.allowTaskCondition || draft.only_if_task_open) ? doc.createElement('input') : undefined;
    readFields = () => {
      if (busy || needsCheck) return;
      draft.text = message.value;
      if (draft.time !== time.value) { draft.time = time.value; draft.chosenAt = null; draft.chosenAt = reminderDraftAt(draft); }
      if (condition?.checked) draft.only_if_task_open = true;
      else delete draft.only_if_task_open;
      if (deadline && mode && lead) { deadline.selected = mode.value === 'deadline'; deadline.minutes = lead.value; }
    };
    const timeField = field(timing, `Date and time (${draft.zone})`, time);
    const leadField = lead ? field(timing, 'Minutes before the deadline', lead) : undefined;
    let conditionField: HTMLElement | undefined;
    if (condition) {
      condition.type = 'checkbox';
      condition.checked = draft.only_if_task_open === true;
      const label = doc.createElement('label');
      label.className = 'reminder-task-condition';
      label.append(condition, doc.createTextNode('Only if this task is still open'));
      timing.append(label); conditionField = label;
    }
    const preview = doc.createElement('p'); preview.setAttribute('role', 'status');
    const updatePreview = () => {
      const minutes = Number(deadline?.minutes);
      const at = deadline?.selected
        ? isReminderLeadMinutes(minutes) ? deadline.dueAt - minutes * 60_000 : null
        : draft.chosenAt;
      preview.textContent = at === null || Math.abs(at) > 8.64e15 ? '' : formatReminderTimePreview(at, draft.zone);
    };
    const error = doc.createElement('p'); error.setAttribute('role', 'alert');
    if (needsCheck) error.textContent = 'This save was interrupted. Check its original request before creating another reminder.';
    timing.append(error);
    const presets: HTMLButtonElement[] = [];
    if (draft.mail_ref) {
      const choices = doc.createElement('div'); choices.className = 'reminder-create-actions';
      choices.setAttribute('role', 'group'); choices.setAttribute('aria-label', 'Choose a reminder time');
      for (const [key, label] of [['15-minutes', 'In 15 minutes'], ['tomorrow-9', 'Tomorrow at 9am']] as const) {
        const button = doc.createElement('button'); button.type = 'button'; button.className = 'data-button'; button.textContent = label;
        button.addEventListener('click', () => {
          if (busy || needsCheck) return;
          try {
            const chosen = reminderTimePreset(key, now(), draft.zone); time.value = draft.time = chosen.value; draft.chosenAt = chosen.at;
            preview.textContent = formatReminderTimePreview(chosen.at, draft.zone); error.textContent = ''; capture();
          } catch (cause) { error.textContent = humanizeRpcError(cause); }
        });
        choices.append(button); presets.push(button);
      }
      const custom = doc.createElement('button'); custom.type = 'button'; custom.className = 'data-button'; custom.textContent = 'Choose date and time';
      custom.addEventListener('click', () => time.focus()); choices.append(custom); presets.push(custom); timing.append(choices);
    }
    timing.append(preview);
    const actions = doc.createElement('div'); actions.className = 'reminder-create-actions automation-alarm-actions';
    if (options.desktopSplit) actions.classList.add('reminder-create-footer');
    const save = doc.createElement('button'); save.type = 'submit'; save.className = alarm ? 'data-button automation-button automation-button--primary' : 'data-button';
    const keep = options.recovery ? doc.createElement('button') : undefined;
    if (keep) {
      keep.type = 'button'; keep.className = alarm ? 'data-button automation-button' : 'data-button'; keep.textContent = 'Keep draft for later';
      keep.addEventListener('click', () => {
        if (busy || disposed) return;
        capture(); const id = checkpoint.id();
        if (!checkpoint.keepForLater()) { error.textContent = 'Your latest draft could not be confirmed in this tab. Keep this form open and try again.'; keep.focus(); return; }
        close(undefined, id);
      });
    }
    const cancel = doc.createElement('button'); cancel.type = 'button'; cancel.className = alarm ? 'data-button automation-button' : 'data-button'; cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => {
      if (busy || disposed) return;
      if (!checkpoint.discard()) { error.textContent = 'This recovery copy could not be discarded. Keep this form open and try again.'; cancel.focus(); return; }
      close();
    });
    actions.append(save); if (keep) actions.append(keep); actions.append(cancel); form.append(actions);
    const update = () => {
      form.setAttribute('aria-busy', String(busy));
      save.textContent = busy ? alarm ? 'Creating alarm…' : 'Setting reminder…' : needsCheck ? 'Check save' : alarm ? 'Create alarm' : 'Set reminder';
      const relative = deadline?.selected === true;
      for (const control of [message, ...presets]) control.disabled = busy || needsCheck;
      timeField.hidden = relative; time.disabled = busy || needsCheck || relative;
      if (condition && conditionField) { conditionField.hidden = relative; condition.disabled = busy || needsCheck || relative; }
      if (mode) mode.disabled = busy || needsCheck;
      if (lead && leadField) { leadField.hidden = !relative; lead.disabled = busy || needsCheck || !relative; lead.required = relative; }
      save.disabled = cancel.disabled = busy; if (keep) keep.disabled = busy;
      cancel.hidden = needsCheck && Boolean(options.recovery);
    };
    const input = (event: Event) => {
      if (busy || needsCheck || disposed) return;
      readFields?.();
      if (event.target === mode) update();
      if (event.target === time || event.target === lead || event.target === mode) updatePreview();
      error.textContent = ''; capture();
    };
    form.addEventListener('input', input); form.addEventListener('change', input);
    form.addEventListener('submit', event => {
      event.preventDefault(); if (busy || disposed) return;
      let request = draft.request;
      if (!needsCheck) {
        readFields?.();
        const text = reminderDraftText(draft.text);
        if (!text) { error.textContent = alarm ? 'Enter a message for your alarm.' : 'Enter a message for your reminder.'; message.focus(); return; }
        request = reminderDraftRequest(draft);
        if (deadline?.selected && (!request || !options.createForTaskDeadline)) {
          error.textContent = options.createForTaskDeadline
            ? 'Enter a positive number of minutes before the deadline.' : 'Task deadline reminders are unavailable on this server.';
          lead?.focus(); return;
        }
        if (!request || 'at' in request && request.at <= now()) { error.textContent = 'Choose a valid future date and time.'; time.focus(); return; }
      }
      if (!request) return;
      draft.request = request;
      const ticket = checkpoint.startAttempt(draft);
      if (ticket?.blocked) {
        if (!needsCheck) draft.request = null;
        error.textContent = 'The save could not start because its recovery copy could not be updated. Keep this form open and try again.'; save.focus(); return;
      }
      const checking = needsCheck, sent = structuredClone(request);
      busy = true; error.textContent = ''; update();
      void (async () => {
        try {
          const result = 'lead_minutes' in sent
            ? await options.createForTaskDeadline!(sent) : await options.create(sent);
          const row = result?.reminder;
          const mailRef = 'at' in sent ? sent.mail_ref : undefined;
          const matchesTiming = 'lead_minutes' in sent
            ? row?.task_deadline_lead_minutes === sent.lead_minutes && row.only_if_task_open === true
              && Number.isSafeInteger(row.at) && Math.abs(row.at) <= 8.64e15
            : row?.at === sent.at && row.task_deadline_lead_minutes === undefined && row.only_if_task_open === sent.only_if_task_open;
          const record = readReminderRecordReference(row?.record_ref), mail = readReminderMailReference(row?.mail_ref);
          if (!row?.reminder_id || row.managed_by === 'clock' || row.text !== sent.text || !matchesTiming || !isReminderState(row.state)
            || typeof result.confirmation !== 'string'
            || row.record_ref !== undefined && !record || row.mail_ref !== undefined && !mail
            || Boolean(sent.record_ref) !== Boolean(record) || Boolean(mailRef) !== Boolean(mail)
            || sent.record_ref && (!record || !sameReminderRecordReference(sent.record_ref, record))
            || mailRef && (!mail || !sameReminderMailReference(mailRef, mail))) throw new Error('The saved reminder could not be confirmed.');
          checkpoint.settle(ticket, 'confirmed');
          if (disposed) return;
          busy = false; close(result);
        } catch (failure) {
          const code = classifyRpcError(failure).code;
          const refused = !checking && code !== null && ['bad_request', 'invalid_args', 'forbidden', 'unauthorized', 'resource_changed', 'not_configured', 'unknown_method'].includes(code);
          checkpoint.settle(ticket, refused ? 'refused' : 'unknown');
          needsCheck = !refused; if (refused) draft.request = null;
          if (!disposed) {
            error.textContent = humanizeRpcError(failure) + (needsCheck ? ' Check this original save before creating another reminder. ' : ' ');
            const review = doc.createElement('a'); review.href = '#data/reminder'; review.textContent = alarm ? 'Review existing alarms' : 'Review existing reminders'; error.append(review);
          }
        } finally {
          busy = false; update();
          const focused = doc.activeElement;
          if (!disposed && active && form.isConnected && (!focused || focused === doc.body || form.contains(focused))) save.focus();
        }
      })();
    });
    host.replaceChildren(form); updatePreview(); update(); if (focus) (needsCheck ? save : message).focus();
  };
  const open = (initial?: { text?: string; focus?: boolean; fromHistory?: boolean; record_ref?: ReminderRecordReference; mail_ref?: ReminderMailReference; only_if_task_open?: true; taskDeadlineDueAt?: number }) => {
    if (disposed || busy) return;
    if (active) { if (initial?.focus !== false) host.querySelector<HTMLElement>('textarea:not(:disabled), button')?.focus(); return; }
    const zone = stampZone(options.timeZone?.());
    values = { kind: options.kind ?? 'reminder', text: initial?.text ?? '', time: reminderWallClockValue(now() + 3600000, zone), zone, chosenAt: null,
      creationId: crypto.randomUUID(), fromHistory: initial?.fromHistory ?? false, request: null,
      ...(initial?.record_ref ? { record_ref: structuredClone(initial.record_ref) } : {}), ...(initial?.mail_ref ? { mail_ref: structuredClone(initial.mail_ref) } : {}),
      ...(initial?.only_if_task_open ? { only_if_task_open: true } : {}),
      ...(initial?.taskDeadlineDueAt !== undefined ? { taskDeadline: { dueAt: initial.taskDeadlineDueAt, minutes: '120', selected: false } } : {}) };
    values.chosenAt = reminderDraftAt(values); active = true; needsCheck = false;
    checkpoint.begin(values, undefined, Boolean(initial?.text || initial?.record_ref || initial?.mail_ref)); mount(initial?.focus !== false);
  };
  const resume = (id: string, expected?: ReminderDraftEntry): boolean => {
    if (disposed || busy || active || !options.recovery) return false;
    const entry = options.recovery.get(id);
    if (!entry || entry.values.taskDeadline?.selected && !options.createForTaskDeadline
      || expected && JSON.stringify(entry) !== JSON.stringify(expected)) return false;
    values = structuredClone(entry.values); active = true; needsCheck = entry.status !== 'editing';
    checkpoint.begin(values, entry); mount(); return true;
  };
  const flushOnLeave = () => { if (!disposed) flush(); };
  doc.defaultView?.addEventListener('pagehide', flushOnLeave); doc.defaultView?.addEventListener('beforeunload', flushOnLeave);
  return { open, resume, flush, id: checkpoint.id, pending: () => busy, hasDraft: () => active,
    dispose() {
      flush(); checkpoint.suspend(); disposed = true;
      doc.defaultView?.removeEventListener('pagehide', flushOnLeave); doc.defaultView?.removeEventListener('beforeunload', flushOnLeave);
      host.remove();
    } };
};

export const REMINDER_CREATE_STYLES = `
[data-recued-reminders] [data-reminder-create-form] { display:flex; flex-direction:column; gap:1rem; padding:1rem; margin:1rem 0; border:1px solid var(--border); border-radius:.65rem; background:var(--surface); }
[data-recued-reminders] [data-reminder-create-form] h3 { margin:0; font-size:1.1rem; }
[data-recued-reminders] [data-reminder-create-form] p { margin:0; }
[data-recued-reminders] [data-reminder-create-form] label { display:flex; flex-direction:column; gap:.4rem; min-width:0; }
[data-recued-reminders] [data-reminder-create-form] label[hidden] { display:none; }
[data-recued-reminders] [data-reminder-create-form] input, [data-recued-reminders] [data-reminder-create-form] textarea { box-sizing:border-box; width:100%; padding:.65rem; border:1px solid var(--border); border-radius:.4rem; background:var(--surface); color:var(--fg); font:inherit; }
[data-recued-reminders] [data-reminder-create-form] .reminder-task-condition { flex-direction:row; align-items:center; min-height:36px; }
[data-recued-reminders] [data-reminder-create-form] .reminder-task-condition input { width:auto; padding:0; }
[data-recued-reminders] [data-reminder-create-form] [role=alert]:empty { display:none; }
[data-recued-reminders] [data-reminder-create-form] [role=alert] { color:var(--danger); }
[data-recued-reminders] .reminder-create-actions { display:flex; flex-wrap:wrap; gap:.5rem; }
[data-reminder-create-workspace] > :is(.reminder-create-heading, .reminder-create-timing) { display: contents; }
@media (min-width: 1280px) and (min-height: 560px) and (hover: hover) and (pointer: fine) {
  [data-recued-webclient-content]:has([data-reminder-create-workspace]) {
    scroll-padding-block-end: calc(var(--wc-control-h, 40px) + 24px);
  }
  [data-recued-reminders] [data-reminder-create-workspace] {
    display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    align-items: start; gap: 12px 24px;
  }
  [data-reminder-create-workspace] > .reminder-create-heading {
    grid-column: 1 / -1; grid-row: 1; display: grid; grid-template-columns: minmax(0, 1fr) fit-content(42%);
    gap: 4px 16px; align-items: start; overflow-wrap: anywhere;
  }
  .reminder-create-heading > h3 { grid-column: 1; grid-row: 1; }
  .reminder-create-heading > :is(a, p:not([data-reminder-recovery-status])) { grid-column: 1 / -1; }
  .reminder-create-heading > [data-reminder-recovery-status] {
    grid-column: 2; grid-row: 1; text-align: end; font-size: 0.8125rem; color: var(--fg-muted);
  }
  [data-reminder-create-workspace] > label { grid-column: 1; grid-row: 2; }
  [data-reminder-create-workspace] > label > textarea {
    block-size: clamp(4rem, calc(100dvh - 31rem), 5.375rem); resize: vertical;
  }
  [data-reminder-create-workspace] > .reminder-create-timing {
    grid-column: 2; grid-row: 2 / span 2; display: grid; gap: 8px; min-width: 0; overflow-wrap: anywhere;
  }
  [data-reminder-create-workspace] [role="status"]:empty { display: none; }
  [data-reminder-create-workspace] > .reminder-create-footer {
    grid-column: 1; grid-row: 3; position: sticky; inset-block-end: 0;
    padding-block: 8px; border-block-start: 1px solid var(--border); background: var(--surface);
  }
  [data-reminder-create-workspace] .reminder-create-footer > .data-button { min-height: var(--wc-control-h, 40px); }
}
`;

export const REMINDER_RECOVERY_STYLES = `
.reminder-recoveries { margin:1rem 0; padding:1rem; border:1px solid var(--border); border-radius:.65rem; background:var(--surface); }
.reminder-recoveries h3,.reminder-recoveries h4 { margin:0 0 .5rem; overflow-wrap:anywhere; }
.reminder-recoveries p { margin:.5rem 0; overflow-wrap:anywhere; }
.reminder-recoveries article + article { border-top:1px solid var(--border); margin-top:1rem; padding-top:1rem; }
`;
