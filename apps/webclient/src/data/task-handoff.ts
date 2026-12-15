import {
  RpcError, TASK_HANDOFF_LIFETIME_MS, TASK_HANDOFF_NOTE_MAX, taskHandoffDueText,
  type TaskHandoffCompletionReview, type TaskHandoffCreateRequest, type TaskHandoffReceipt, type TaskHandoffState, type TaskHandoffView,
} from '@recued/contracts';
import { e, RefPicker } from '@recued/ui-shared';
import { copyText } from '../shell/copy-text.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { DataContactListCaller } from './bootstrap-data-route.js';
import { contactRefOption, searchContactReferences } from './contact-reference-picker.js';
import type { TaskHandoffBatchCallers } from './task-handoff-batch-dialog.js';

export interface TaskHandoffCallers {
  read(input: { task_id: string }): Promise<TaskHandoffView>;
  create(input: TaskHandoffCreateRequest): Promise<TaskHandoffView>;
  revoke(input: { task_id: string; handoff_id: string }): Promise<TaskHandoffView>;
  batch?: TaskHandoffBatchCallers;
}

const labels: Record<TaskHandoffState, string> = {
  pending: 'Awaiting response',
  accepted: 'Accepted',
  declined: 'Declined',
  revoked: 'Revoked',
  expired: 'Expired',
  changed: 'Task or recipient changed',
};
const moment = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const recipient = (row: Pick<TaskHandoffReceipt, 'contact_name'>) => row.contact_name || 'Unavailable contact';
const reportNote = (note: string) => e(note).replaceAll('\n', '<br>');

export const createTaskHandoffPanel = (doc: Document, taskId: string, deps: {
  callers: TaskHandoffCallers;
  contacts?: DataContactListCaller;
  accepted(contactId: string): void;
  reviewCompletion?(opener: HTMLButtonElement, report: TaskHandoffCompletionReview & { note: string }): void;
}) => {
  const host = doc.createElement('section');
  host.setAttribute('aria-label', 'Task handoff');
  const win = doc.defaultView;
  const config = { pickerId: 'task-handoff-recipient', ariaLabel: 'Recipient', placeholder: 'Search saved contacts', emptyText: 'No matching contacts.' };
  let view: TaskHandoffView | undefined;
  let available = true;
  let reviewing = false;
  let reading = false;
  let busy = false;
  let failedRead = false;
  let disposed = false;
  let generation = 0;
  let poll: number | undefined;
  let error = '';
  let status = '';
  let manualCopy = false;
  let request: TaskHandoffCreateRequest | undefined;
  let picker: RefPicker.RefPickerHandle | undefined;

  const focus = (selector: string) => host.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  const paintBusy = () => {
    if (busy) host.setAttribute('aria-busy', 'true');
    else host.removeAttribute('aria-busy');
    for (const control of host.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement>('button, input, textarea')) {
      control.disabled = busy || (control.hasAttribute('data-handoff-create') && !picker?.getValue());
    }
  };
  const paintNotice = () => {
    const alert = host.querySelector<HTMLElement>('[data-handoff-error]');
    const notice = host.querySelector<HTMLElement>('[data-handoff-status]');
    if (alert) { alert.hidden = !error; alert.textContent = error; }
    if (notice) notice.textContent = status;
  };

  const render = () => {
    const selection = picker?.getValue() ?? null;
    const note = host.querySelector<HTMLTextAreaElement>('[data-handoff-note]')?.value ?? '';
    const historyOpen = host.querySelector<HTMLDetailsElement>('details')?.open;
    picker?.destroy(); picker = undefined;
    host.hidden = !available || !(error || status || view?.active || view?.shared || (view?.preview && deps.contacts) || view?.history.length);
    if (host.hidden) { host.replaceChildren(); return; }
    const active = view?.active, preview = view?.preview, completion = view?.completion, shared = view?.shared;
    const responseUrl = active?.response_url ?? shared?.response_url;
    host.innerHTML = `<h3>Handoff</h3>
      ${reviewing && preview ? `<form data-handoff-review>
        <h4>Review what you’ll share</h4>
        <dl class="work-entity-task-meta"><div><dt>Title</dt><dd>${e(preview.title)}</dd></div>
          <div><dt>Due date</dt><dd>${e(taskHandoffDueText(preview.due_at))}</dd></div></dl>
        ${RefPicker.renderRefPicker(RefPicker.initialRefPickerState(selection), config)}
        <div class="work-reader-copy-fallback"><label for="task-handoff-note">Note (optional)</label>
          <textarea id="task-handoff-note" data-handoff-note maxlength="${TASK_HANDOFF_NOTE_MAX}" rows="2">${e(note)}</textarea></div>
        <p>Anyone with the link can respond. It expires in ${TASK_HANDOFF_LIFETIME_MS / 86_400_000} days.</p>
        <button type="submit" class="work-entity-dialog-submit" data-handoff-create>Create link</button>
        <button type="button" class="work-entity-dialog-cancel" data-handoff-action="cancel">Cancel</button>
      </form>` : active ? `<p><strong>Awaiting response from ${e(recipient(active))}</strong></p>
        <p>Expires ${e(moment(active.expires_at))}</p>
        ${active.response_url ? `<button type="button" class="work-entity-dialog-cancel" data-handoff-action="copy">Copy response link</button>`
          : shared ? '' : '<p>The response link is unavailable. Check your Reception settings.</p>'}
        <button type="button" class="work-entity-dialog-cancel" data-handoff-action="revoke">Revoke handoff</button>
        ` : preview && deps.contacts ? `<button type="button" class="work-entity-dialog-cancel" data-handoff-action="request">Request handoff</button>` : ''}
      ${shared ? `<p>Shared handoff for ${shared.task_count} ${shared.task_count === 1 ? 'task' : 'tasks'} · Expires ${e(moment(shared.expires_at))}</p>
        ${shared.response_url ? '<button type="button" class="work-entity-dialog-cancel" data-handoff-action="copy-shared">Copy shared response link</button>'
          : '<p>The shared link is unavailable. Check your Reception settings.</p>'}
        ${deps.callers.batch ? '<button type="button" class="work-entity-dialog-cancel" data-handoff-action="revoke-shared">Revoke shared link</button>' : ''}` : ''}
      ${manualCopy && responseUrl ? `<div class="work-reader-copy-fallback">
        <label for="task-handoff-url">${shared ? 'Shared response link' : 'Response link'}</label>
        <textarea id="task-handoff-url" rows="2" readonly spellcheck="false">${e(responseUrl)}</textarea>
      </div>` : ''}
      ${completion?.state === 'awaiting' ? `<p>Awaiting completion report from ${e(recipient(completion))}.</p>
        <p>Reporting closes ${e(moment(completion.expires_at))}.</p>
        <button type="button" class="work-entity-dialog-cancel" data-handoff-action="close-reporting">Close reporting</button>`
        : completion?.state === 'reported' ? `<div>
          <h4>Reported complete</h4>
          <p>${e(recipient(completion))} · ${e(moment(completion.reported_at))}</p>
          <p>${reportNote(completion.note)}</p>
          ${completion.review && deps.reviewCompletion ? '<button type="button" class="work-entity-dialog-submit" data-handoff-action="review-completion">Review completion</button>' : ''}
        </div>` : ''}
      <p data-handoff-status role="status" tabindex="-1"></p>
      <p data-handoff-error role="alert" tabindex="-1" hidden></p>
      ${failedRead ? '<button type="button" class="work-entity-dialog-cancel" data-handoff-action="retry">Check handoff again</button>' : ''}
      ${view?.history.length ? `<details class="work-entity-note-secondary"${historyOpen ? ' open' : ''}>
        <summary>Handoff history</summary>
        <ul class="work-entity-note-related">${view.history.map(row => `<li><strong>${e(recipient(row))}</strong>
          <span>${e(labels[row.state])} · ${row.closed_at === null ? 'Requested ' : ''}${e(moment(row.closed_at ?? row.created_at))}</span>
          ${row.completion_report && row.handoff_id !== completion?.handoff_id
            ? `<p>Reported complete · ${e(moment(row.completion_report.reported_at))}</p><p>${reportNote(row.completion_report.note)}</p>` : ''}</li>`).join('')}</ul>
      </details>` : ''}`;
    if (reviewing && preview) {
      picker = RefPicker.wireRefPicker(host, {
        config, initialValue: selection,
        search: query => searchContactReferences(deps.contacts, query, contact => ({
          ...contactRefOption(contact), id: contact.contact_id || contact.email,
        })),
        onChange: paintBusy,
      });
    }
    paintBusy();
    paintNotice();
  };

  const schedule = () => {
    if (poll !== undefined) win?.clearTimeout(poll);
    poll = view?.active || view?.completion?.state === 'awaiting' ? win?.setTimeout(() => { void refresh(); }, 15_000) : undefined;
  };
  const apply = (value: TaskHandoffView) => {
    const previous = view;
    const same = !failedRead && !error && JSON.stringify(previous) === JSON.stringify(value);
    const hadFocus = host.contains(doc.activeElement);
    const accepted = previous && value.history.find(row => row.state === 'accepted'
      && !previous.history.some(old => old.handoff_id === row.handoff_id));
    failedRead = false;
    error = '';
    if (previous?.active?.handoff_id !== value.active?.handoff_id || previous?.shared?.batch_id !== value.shared?.batch_id) {
      manualCopy = false; status = '';
    }
    // A changed preview requires another explicit review before submission.
    if (reviewing && value.preview?.revision !== previous?.preview?.revision) {
      reviewing = Boolean(value.preview);
      status = 'The handoff changed. Review the current details.';
    }
    if (accepted) status = `Handoff to ${recipient(accepted)} accepted.`;
    else if (previous?.active && !value.active) {
      const closed = value.history.find(row => row.handoff_id === previous.active?.handoff_id);
      status = closed?.state === 'changed' ? 'The task or recipient changed. The handoff is closed.'
        : closed ? `Handoff ${labels[closed.state].toLowerCase()}.` : 'The handoff is closed.';
    } else if (previous?.completion?.state === 'awaiting') {
      if (value.completion?.state === 'reported') status = 'Completion report received.';
      else if (!value.completion) status = 'Completion reporting closed.';
    }
    view = value;
    if (!same) {
      render();
      if (hadFocus) focus(reviewing ? '[data-ref-picker-input]' : '[data-handoff-status]');
    }
    schedule();
    if (accepted) deps.accepted(accepted.contact_id);
  };
  const refresh = async () => {
    if (disposed || busy || reading || !available) return;
    reading = true;
    const version = ++generation;
    try {
      const value = await deps.callers.read({ task_id: taskId });
      if (!disposed && version === generation) apply(value);
    } catch (err) {
      if (disposed || version !== generation) return;
      const code = err instanceof RpcError && err.code;
      available = code !== 'unknown_method' && code !== 'not_configured';
      error = humanizeRpcError(err);
      failedRead = true;
      render();
      schedule();
    } finally { if (version === generation) reading = false; }
  };
  const change = async (work: () => Promise<TaskHandoffView>, successFocus: string) => {
    if (disposed || busy) return;
    busy = true; generation++; reading = false; error = ''; status = '';
    paintBusy(); paintNotice();
    try {
      const value = await work();
      if (disposed) return;
      busy = false; reviewing = false; request = undefined;
      apply(value);
      focus(successFocus);
    } catch (err) {
      if (disposed) return;
      busy = false;
      error = humanizeRpcError(err);
      paintBusy(); paintNotice(); focus('[data-handoff-error]');
      if (err instanceof RpcError && err.code === 'resource_changed') {
        request = undefined;
        await refresh();
      }
      schedule();
    }
  };
  host.addEventListener('submit', ev => {
    if (!(ev.target as HTMLElement)?.hasAttribute('data-handoff-review')) return;
    ev.preventDefault(); ev.stopPropagation();
    const selected = picker?.getValue(), revision = view?.preview?.revision;
    if (busy || !selected || !revision || picker?.getQuery() !== selected.label) return;
    const note = host.querySelector<HTMLTextAreaElement>('[data-handoff-note]')?.value.trim() ?? '';
    if (request?.contact_id !== selected.id || request.expected_revision !== revision || request.note !== note) {
      request = { task_id: taskId, contact_id: selected.id, expected_revision: revision, note, request_id: crypto.randomUUID() };
    }
    const input = request;
    void change(() => deps.callers.create(input), '[data-handoff-action="copy"], [data-handoff-action="revoke"]');
  });
  host.addEventListener('click', ev => {
    const control = (ev.target as HTMLElement | null)?.closest?.<HTMLButtonElement>('button[data-handoff-action]');
    const action = control?.getAttribute('data-handoff-action');
    if (!control || !action || busy) return;
    if (action === 'request' || action === 'cancel') {
      reviewing = action === 'request' && Boolean(view?.preview);
      request = undefined; error = ''; status = '';
      render();
      focus(reviewing ? '[data-ref-picker-input]' : '[data-handoff-action="request"]');
    } else if (action === 'retry') {
      void refresh();
    } else if (action === 'revoke' && view?.active) {
      const handoff_id = view.active.handoff_id;
      void change(() => deps.callers.revoke({ task_id: taskId, handoff_id }), '[data-handoff-action="request"], [data-handoff-status]');
    } else if (action === 'revoke-shared' && view?.shared && deps.callers.batch) {
      const batch_id = view.shared.batch_id;
      void change(async () => {
        await deps.callers.batch!.revoke({ batch_id });
        return deps.callers.read({ task_id: taskId });
      }, '[data-handoff-status]');
    } else if (action === 'close-reporting' && view?.completion?.state === 'awaiting') {
      const handoff_id = view.completion.handoff_id;
      void change(() => deps.callers.revoke({ task_id: taskId, handoff_id }), '[data-handoff-status]');
    } else if (action === 'review-completion' && view?.completion?.state === 'reported' && view.completion.review) {
      deps.reviewCompletion?.(control, { note: view.completion.note, ...view.completion.review });
    } else if (action === 'copy' || action === 'copy-shared') {
      const currentLink = () => action === 'copy-shared' ? view?.shared?.response_url : view?.active?.response_url;
      const url = currentLink();
      if (!url) return;
      void copyText(doc, url).then(copied => {
        if (disposed || currentLink() !== url || busy) return;
        status = copied ? 'Response link copied.' : 'Copy the selected response link.';
        if (copied) paintNotice();
        else {
          manualCopy = true;
          render();
          const input = host.querySelector<HTMLTextAreaElement>('#task-handoff-url');
          input?.focus(); input?.select();
        }
      });
    }
  });

  const onFocus = () => { if (!reviewing) void refresh(); };
  win?.addEventListener('focus', onFocus);
  render();
  void refresh();
  return { host, pending: () => busy, dispose: () => {
    disposed = true;
    picker?.destroy();
    if (poll !== undefined) win?.clearTimeout(poll);
    win?.removeEventListener('focus', onFocus);
  } };
};
