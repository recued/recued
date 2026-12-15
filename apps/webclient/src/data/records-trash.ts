import {
  isRecordsRowIncarnation, type RecordsTrashCursor, type RecordsTrashEntry, type RecordsTrashListRequest,
  type RecordsTrashMoveRequest, type RecordsTrashPage, type RecordsTrashRestored, type RecordsTrashScope, type RecordsTrashTarget,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export interface RecordsTrashCallers {
  move(args: RecordsTrashMoveRequest): Promise<RecordsTrashEntry>;
  list(args: RecordsTrashListRequest): Promise<RecordsTrashPage>;
  restore(args: RecordsTrashTarget): Promise<RecordsTrashRestored>;
  purge(args: RecordsTrashTarget): Promise<{ removed: boolean }>;
}

export function openRecordsTrashDialog(
  doc: Document,
  scope: RecordsTrashScope,
  callers: Pick<RecordsTrashCallers, 'list' | 'restore' | 'purge'>,
  signal: AbortSignal,
) {
  const ui = createFilePickerDialog<RecordsTrashRestored>(doc, 'Recently deleted', signal);
  const button = (text: string, action: () => void) => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.addEventListener('click', action);
    return control;
  };
  const scopeLabel = doc.createElement('p');
  scopeLabel.textContent = scope.entity.replaceAll('_', ' ');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const alert = doc.createElement('p');
  alert.setAttribute('role', 'alert');
  alert.hidden = true;
  const list = doc.createElement('ul');
  list.setAttribute('aria-label', 'Deleted records');
  list.className = 'records-trash-list';
  const style = doc.createElement('style');
  style.textContent = `.records-trash-list {list-style:none; padding:0; display:grid; gap:12px;}
    .records-trash-list li {border:1px solid var(--border,#888); border-radius:6px; padding:8px;}
    .records-trash-list p {margin:4px 0;}
    .records-trash-list [role=group] {display:flex; flex-wrap:wrap; align-items:center;}`;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const more = button('Load more records', () => { if (next) void load(next); });
  const retry = button('Retry loading', () => { if (failedRead) void load(failedRead.before); });
  ui.cancel.textContent = 'Close';
  ui.body.append(style, scopeLabel, status, alert, list, retry, more);

  let next: RecordsTrashCursor | undefined;
  let failedRead: { before?: RecordsTrashCursor } | undefined;
  let reading = false;
  let writing = false;
  let confirming: (() => void) | undefined;
  const controls = () => {
    list.hidden = list.childElementCount === 0;
    ui.cancel.disabled = writing;
    retry.hidden = failedRead === undefined;
    more.hidden = next === undefined || failedRead !== undefined;
    for (const control of ui.body.querySelectorAll('button')) control.disabled = reading || writing;
  };
  const showError = (error: unknown) => {
    alert.textContent = humanizeRpcError(error);
    alert.hidden = false;
    alert.scrollIntoView?.({ block: 'nearest' });
  };
  const mutate = async (run: () => Promise<void>, focus: HTMLButtonElement) => {
    if (reading || writing || !ui.alive()) return;
    writing = true;
    alert.hidden = true;
    status.textContent = 'Saving…';
    controls();
    try { await run(); }
    catch (error) {
      if (ui.alive()) { status.textContent = ''; showError(error); }
    } finally {
      writing = false;
      if (ui.alive()) {
        controls();
        (focus.isConnected && !focus.closest('[hidden]') ? focus : ui.cancel).focus();
      }
    }
  };

  const add = (entry: RecordsTrashEntry) => {
    const row = doc.createElement('li');
    const title = doc.createElement('strong');
    const label = entry.label ?? entry.id;
    title.textContent = label;
    const description = doc.createElement('p');
    description.textContent = `Deleted ${date.format(entry.deleted_at)} · Expires ${date.format(entry.expires_at)}`;
    row.append(title, description);
    if (entry.label && entry.label !== entry.id) {
      const id = doc.createElement('small');
      id.textContent = entry.id;
      title.after(' ', id);
    }
    const target = { ...scope, trash_id: entry.trash_id };
    const actions = doc.createElement('div');
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', label);
    const restore = button('Restore', () => {
      void mutate(async () => {
        const result = await callers.restore(target);
        if (!ui.alive()) return;
        if (result.id !== entry.id || !isRecordsRowIncarnation(result.incarnation)) {
          throw new Error('Recued could not verify the restored record. Refresh Records before retrying.');
        }
        ui.close(result);
      }, restore);
    });
    const confirm = doc.createElement('div');
    confirm.hidden = true;
    const prompt = doc.createElement('p');
    prompt.textContent = `Permanently delete ${label}?`;
    const closeConfirmation = () => { confirm.hidden = true; actions.hidden = false; confirming = undefined; };
    const remove = button('Delete permanently…', () => {
      confirming?.();
      actions.hidden = true;
      confirm.hidden = false;
      confirming = closeConfirmation;
      cancel.focus();
    });
    const cancel = button('Cancel deletion', () => { closeConfirmation(); remove.focus(); });
    const purge = button('Delete permanently', () => {
      void mutate(async () => {
        const result = await callers.purge(target);
        if (!ui.alive()) return;
        confirming = undefined;
        row.remove();
        status.textContent = result.removed ? 'Record permanently deleted.' : 'This record is no longer in Recently deleted.';
      }, purge);
    });
    confirm.append(prompt, cancel, purge);
    actions.append(restore, remove);
    row.append(actions, confirm);
    list.append(row);
  };

  async function load(before?: RecordsTrashCursor): Promise<void> {
    if (reading || writing || !ui.alive()) return;
    reading = true;
    failedRead = undefined;
    alert.hidden = true;
    status.textContent = 'Loading deleted records…';
    controls();
    try {
      const page = await callers.list({ ...scope, ...(before ? { before } : {}) });
      if (!ui.alive()) return;
      if (!before) list.replaceChildren();
      for (const entry of page.entries) add(entry);
      next = page.next_cursor;
      status.textContent = list.childElementCount === 0 ? 'No recently deleted records in this table.' : '';
    } catch (error) {
      if (!ui.alive()) return;
      failedRead = { before };
      status.textContent = '';
      showError(error);
    } finally {
      reading = false;
      if (ui.alive()) controls();
    }
  }

  ui.show();
  void load();
  return { result: ui.result, pending: () => writing };
}
