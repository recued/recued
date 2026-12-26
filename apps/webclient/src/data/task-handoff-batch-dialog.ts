import {
  TASK_HANDOFF_LIFETIME_MS, TASK_HANDOFF_NOTE_MAX, taskHandoffDueText, type Task,
  type TaskHandoffBatch, type TaskHandoffBatchCreateRequest, type TaskHandoffBatchReview, type TaskHandoffBatchReviewRequest,
} from '@recued/contracts';
import { RefPicker, counted } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { copyText } from '../shell/copy-text.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { paintSecretLink, secretToggleLabel, toggleSecretLink } from '../shell/secret-on-screen.js';
import type { DataContactListCaller } from './bootstrap-data-route.js';
import { contactRefOption, searchContactReferences } from './contact-reference-picker.js';

export interface TaskHandoffBatchCallers {
  review(input: TaskHandoffBatchReviewRequest): Promise<TaskHandoffBatchReview>;
  create(input: TaskHandoffBatchCreateRequest): Promise<TaskHandoffBatch>;
  revoke(input: { batch_id: string }): Promise<{ revoked: boolean }>;
}

export const openTaskHandoffBatchDialog = (
  doc: Document, tasks: readonly Task[], callers: TaskHandoffBatchCallers, contacts: DataContactListCaller, signal: AbortSignal,
): Promise<null> => {
  const ui = createFilePickerDialog<never>(doc, 'Hand off selected tasks', signal);
  ui.dialog.classList.add('task-handoff-dialog');
  const style = doc.createElement('style');
  style.textContent = TASK_HANDOFF_DIALOG_STYLES;
  ui.dialog.prepend(style);
  ui.body.classList.add('task-handoff-layout');
  ui.actions.classList.add('task-handoff-actions');

  const setup = doc.createElement('div');
  setup.className = 'task-handoff-setup';
  const fields = doc.createElement('fieldset');
  const config = { pickerId: 'task-handoff-batch-recipient', ariaLabel: 'Recipient', placeholder: 'Search saved contacts', emptyText: 'No matching contacts.' };
  fields.innerHTML = RefPicker.renderRefPicker(RefPicker.initialRefPickerState(), config);
  const recipientLabel = doc.createElement('label');
  recipientLabel.htmlFor = 'task-handoff-batch-recipient-input';
  recipientLabel.textContent = 'Recipient';
  fields.querySelector<HTMLInputElement>('[data-ref-picker-input]')!.id = recipientLabel.htmlFor;
  fields.prepend(recipientLabel);
  const note = doc.createElement('textarea');
  note.rows = 3; note.maxLength = TASK_HANDOFF_NOTE_MAX;
  const noteLabel = doc.createElement('label');
  noteLabel.append('Note (optional)', note);
  fields.append(noteLabel);
  const guidance = doc.createElement('p');
  guidance.textContent = `Anyone with the link can respond. It expires in ${TASK_HANDOFF_LIFETIME_MS / 86_400_000} days.`;
  const link = doc.createElement('input');
  link.type = 'text'; link.readOnly = true; link.spellcheck = false;
  const linkLabel = doc.createElement('label');
  linkLabel.hidden = true;
  linkLabel.append('Shared response link', link);
  // The link paints its server's address and a mask until Show (`../shell/secret-on-screen.ts`).
  const showLink = doc.createElement('button');
  showLink.type = 'button';
  showLink.hidden = true;
  showLink.textContent = secretToggleLabel(false, 'the link');
  showLink.addEventListener('click', () => toggleSecretLink(link, showLink));
  setup.append(fields, guidance, linkLabel, showLink);

  const taskReview = doc.createElement('section');
  taskReview.className = 'task-handoff-review';
  const count = doc.createElement('h3');
  count.textContent = counted(tasks.length, 'selected task');
  const list = doc.createElement('ul');
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', 'Selected tasks');
  taskReview.append(count, list);
  ui.body.append(setup, taskReview);

  const message = doc.createElement('p');
  message.setAttribute('role', 'status');
  const primary = doc.createElement('button');
  primary.type = 'button';
  primary.className = 'task-handoff-primary';
  primary.tabIndex = ui.cancel.tabIndex = 0;
  ui.actions.append(message, primary);

  let reviewed: TaskHandoffBatchCreateRequest['tasks'] | undefined;
  let pending: TaskHandoffBatchCreateRequest | undefined;
  let saved: TaskHandoffBatch | undefined;
  let loading = false, saving = false;
  const report = (text: string) => { message.textContent = text; message.hidden = !text; };
  const controls = () => {
    fields.disabled = saving || pending !== undefined;
    ui.cancel.disabled = saving;
    ui.cancel.textContent = saved ? 'Done' : pending && !saving ? 'Close' : 'Cancel';
    const selected = picker.getValue();
    const busy = loading || saving;
    // Keep the focused action in place while its label changes through pending and retry.
    primary.disabled = !busy && (saved ? !saved.response_url
      : !!reviewed && !pending && (!selected || picker.getQuery() !== selected.label));
    if (busy) primary.setAttribute('aria-disabled', 'true');
    else primary.removeAttribute('aria-disabled');
    primary.setAttribute('aria-busy', String(busy));
    primary.textContent = saved ? 'Copy handoff link' : saving ? 'Creating link…' : pending ? 'Retry create'
      : reviewed ? 'Create link' : 'Review tasks';
  };
  const picker = RefPicker.wireRefPicker(fields, { config,
    search: query => searchContactReferences(contacts, query, contact => ({ ...contactRefOption(contact), id: contact.contact_id || contact.email })),
    onChange: controls,
  });
  fields.addEventListener('input', controls);

  const review = async () => {
    if (loading || saving || pending || !ui.alive()) return;
    loading = true; reviewed = undefined; report('Checking selected tasks…'); controls();
    try {
      const response = await callers.review({ task_ids: tasks.map(task => task.id) });
      if (!ui.alive()) return;
      if (response.tasks.length !== tasks.length || response.tasks.some((row, index) => row.task_id !== tasks[index]?.id)) {
        throw new Error('The server could not confirm the selected tasks.');
      }
      const entries = response.tasks.map((row, index) => {
        const entry = doc.createElement('li');
        const title = doc.createElement('strong');
        title.textContent = 'unavailable' in row ? tasks[index]!.title : row.title;
        const details = doc.createElement('span');
        const unavailable = 'unavailable' in row;
        details.textContent = unavailable ? row.unavailable : taskHandoffDueText(row.due_at);
        if (unavailable) details.className = 'task-handoff-unavailable';
        entry.append(title, details);
        return entry;
      });
      list.replaceChildren(...entries);
      const ready = response.tasks.flatMap(row => 'expected_revision' in row
        ? [{ task_id: row.task_id, expected_revision: row.expected_revision }] : []);
      if (ready.length === tasks.length) {
        reviewed = ready;
        report('');
      } else report('Return to the task list to remove unavailable tasks, or review again.');
    } catch (error) {
      if (ui.alive()) report(classifyRpcError(error).copy);
    } finally { if (ui.alive()) { loading = false; controls(); } }
  };
  const create = async () => {
    const recipient = picker.getValue();
    if (saving || !reviewed || (!pending && (!recipient || picker.getQuery() !== recipient.label))) return;
    const input = pending ?? { tasks: reviewed, contact_id: recipient!.id, note: note.value.trim(), request_id: crypto.randomUUID() };
    pending = input; saving = true;
    report('Creating a shared response link…'); controls();
    try {
      const result = await callers.create(input);
      if (!ui.alive()) return;
      saved = result;
      const expires = new Date(result.expires_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      fields.hidden = true;
      guidance.textContent = `Link created for ${counted(result.task_count, 'task')}. Expires ${expires}.`;
      linkLabel.hidden = !result.response_url;
      showLink.hidden = linkLabel.hidden;
      paintSecretLink(link, result.response_url ?? '');
      showLink.textContent = secretToggleLabel(false, 'the link');
      report(result.response_url ? '' : 'The link is unavailable. Check Reception settings.');
    } catch (error) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(error);
      if (['resource_changed', 'bad_request', 'not_configured', 'unknown_method', 'unauthorized', 'not_found'].includes(failure.code ?? '')) {
        pending = undefined;
        if (failure.code === 'resource_changed' || failure.code === 'not_found') reviewed = undefined;
        report(failure.copy);
      } else report(failure.copy + ' Retry to check whether the same link was created.');
    } finally { if (ui.alive()) { saving = false; controls(); if (saved) (linkLabel.hidden ? ui.cancel : link).focus(); } }
  };

  primary.addEventListener('click', () => {
    if (saving || loading || primary.disabled || !ui.alive()) return;
    primary.focus({ preventScroll: true });
    if (saved?.response_url) void copyText(doc, saved.response_url).then(copied => {
      if (!ui.alive()) return;
      report(copied ? 'Shared response link copied.' : 'Copy the selected link.');
      if (!copied) { link.focus(); link.select(); }
    });
    else if (reviewed) void create();
    else void review();
  });
  ui.show(); controls(); ui.cancel.focus({ preventScroll: true }); void review();
  return ui.result.then(() => { picker.destroy(); return null; });
};

const TASK_HANDOFF_DIALOG_STYLES = `
dialog[data-chat-file-picker].task-handoff-dialog[open] {
  width: min(620px, calc(100vw - 24px)); max-width: none;
  max-height: calc(100dvh - 24px); padding: 16px;
  border-radius: var(--wc-radius-lg, 14px);
}
.task-handoff-dialog .task-handoff-layout {
  display: grid; gap: 16px; align-items: start; padding: 2px;
}
.task-handoff-setup {
  min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px);
  background: var(--surface-subtle);
}
.task-handoff-setup fieldset { display: grid; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; }
.task-handoff-dialog .task-handoff-setup label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; }
.task-handoff-dialog .task-handoff-setup .ref-picker-input { border-radius: var(--wc-radius, 8px); }
.task-handoff-setup :is(textarea, input[readonly]) {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: var(--wc-control-h, 40px);
  padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--wc-radius, 8px);
  background: var(--surface); color: var(--fg); font: inherit; font-weight: 400;
}
.task-handoff-setup textarea { resize: vertical; }
.task-handoff-setup > p { margin: 10px 0 0; font-size: 13px; color: var(--fg-muted); }
.task-handoff-setup > label { margin-top: 10px; }
.task-handoff-review { min-width: 0; }
.task-handoff-review h3 { margin: 0 0 4px; font-size: 14px; }
.task-handoff-review ul { list-style: none; margin: 0; padding: 0; }
.task-handoff-review li {
  display: grid; gap: 2px 12px; min-width: 0; padding: 6px 0;
  line-height: 1.4; border-bottom: 1px solid var(--border);
}
.task-handoff-review li > span { color: var(--fg-muted); font-size: 12px; }
.task-handoff-review li > .task-handoff-unavailable { color: var(--danger); }
.task-handoff-dialog .task-handoff-actions {
  margin-top: 8px; border-top: 1px solid var(--border); padding-top: 10px;
}
.task-handoff-dialog .task-handoff-actions [role=status] { flex-basis: 100%; margin: 0; }
.task-handoff-dialog .task-handoff-actions button { min-height: var(--wc-control-h, 40px); }
.task-handoff-dialog button.task-handoff-primary {
  border-color: var(--accent); background: var(--accent); color: var(--on-accent);
  font-weight: 600;
}
.task-handoff-dialog .task-handoff-actions button[aria-disabled=true] { opacity: .65; cursor: default; }
.task-handoff-dialog :is(button, textarea, input[readonly]):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (pointer: coarse) {
  .task-handoff-dialog .task-handoff-actions button { min-height: 44px; }
}
@media (min-width: 1100px) and (min-height: 480px) and (hover: hover) and (pointer: fine) {
  dialog[data-chat-file-picker].task-handoff-dialog[open] {
    width: min(1080px, calc(100vw - 56px)); max-height: calc(100dvh - 48px); padding: 20px;
  }
  .task-handoff-dialog .task-handoff-layout {
    grid-template-columns: minmax(0, 1.18fr) minmax(0, .82fr);
    grid-template-areas: 'tasks setup'; gap: 20px;
  }
  .task-handoff-setup { grid-area: setup; position: sticky; top: 2px; padding: 14px; }
  .task-handoff-review { grid-area: tasks; }
  .task-handoff-review li { grid-template-columns: minmax(0, 1fr) minmax(0, 40%); align-items: baseline; }
}
`;
