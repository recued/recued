import {
  dueDayIso, type Project, type ProjectWorkHoldApplyRequest, type ProjectWorkHoldReceipt,
  type ProjectWorkHoldReview, type ProjectWorkHoldReviewRequest, type ProjectWorkHoldTarget,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ProjectWorkHoldCallers {
  review(args: ProjectWorkHoldReviewRequest): Promise<ProjectWorkHoldReview>;
  apply(args: ProjectWorkHoldApplyRequest): Promise<ProjectWorkHoldReceipt>;
}

const count = (total: number, label: string) => `${total} ${label}${total === 1 ? '' : 's'}`;
const dateOnly = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium' });
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const formatDue = (at: number) => (dueDayIso(at) ? dateOnly : clock).format(at);
const outcomes = { held: 'On hold', resumed: 'Will resume', elapsed: 'Elapsed during the hold', waiting: 'Waiting for a valid deadline' };
const rejected = new Set(['resource_changed', 'resource_conflict', 'not_found', 'bad_request', 'invalid_args', 'forbidden', 'unauthorized', 'not_configured']);

export const createProjectWorkHoldDialog = (doc: Document, callers?: ProjectWorkHoldCallers) => {
  let active: { current(): boolean; close(): void } | undefined;
  return {
    isOpen: () => active !== undefined,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(project: Project, current: () => boolean, options: {
      canReplan: boolean;
      finished(receipt: ProjectWorkHoldReceipt, replan: boolean): void;
      restoreFocus(): void;
    }) {
      if (!callers || active || !current()) return;
      const api = callers;
      const action = project.work_hold_at === undefined ? 'hold' : 'resume';
      const title = action === 'hold' ? 'Put work on hold' : 'Resume project work';
      const target: ProjectWorkHoldTarget = { project_id: project.id, project_created_at: project.created_at, action };
      const ui = createFilePickerDialog<boolean>(doc, title);
      active = { current, close: () => ui.close() };
      const alive = () => ui.alive() && current();
      const name = doc.createElement('p'); name.textContent = project.title;
      const status = doc.createElement('p'); status.setAttribute('role', 'status'); status.tabIndex = -1;
      const list = doc.createElement('ul'); list.className = 'file-options';
      const more = doc.createElement('button'); more.type = 'button'; more.textContent = 'Load more tasks';
      const primary = doc.createElement('button'); primary.type = 'button';
      const replan = doc.createElement('button'); replan.type = 'button'; replan.textContent = 'Replan dates';
      ui.body.append(name, status, list, more);
      ui.actions.append(replan, primary);
      let preview: ProjectWorkHoldReview | undefined, pending: ProjectWorkHoldApplyRequest | undefined;
      let saved: ProjectWorkHoldReceipt | undefined, busy = false;
      const controls = () => {
        ui.cancel.hidden = saved !== undefined;
        ui.cancel.disabled = busy && pending !== undefined;
        ui.cancel.textContent = pending && !busy ? 'Close' : 'Cancel';
        primary.disabled = busy;
        primary.textContent = saved ? 'Done' : busy ? pending ? 'Saving…' : 'Checking…'
          : pending ? 'Retry save' : preview ? title : 'Refresh review';
        more.hidden = saved !== undefined || preview?.next_offset === undefined;
        more.disabled = busy || pending !== undefined;
        replan.hidden = !saved || action !== 'resume' || !options.canReplan;
      };
      const review = async (offset?: number) => {
        if (!alive() || busy) return;
        busy = true; controls();
        const previous = offset === undefined ? undefined : preview;
        if (!previous) { preview = undefined; list.replaceChildren(); }
        status.textContent = 'Checking project tasks and deadline reminders…';
        try {
          const page = await api.review({ ...target, ...(offset === undefined ? {} : { offset }) });
          if (!alive()) return;
          if (previous && previous.revision !== page.revision) {
            preview = undefined; list.replaceChildren();
            status.textContent = 'Project work changed. Refresh the review before confirming.';
            return;
          }
          preview = page;
          name.textContent = page.project_title;
          status.textContent = `${count(page.task_count, 'open task')} · ${count(page.reminder_count, 'deadline reminder')}`
            + (action === 'resume' ? ` · ${page.elapsed_count} elapsed` : '');
          list.insertAdjacentHTML('beforeend', page.tasks.map(task => `<li><strong>${e(task.title)}</strong>
            <div>${task.due_at === undefined ? 'No due date' : `Due ${e(formatDue(task.due_at))}`}</div>
            ${task.reminders.length ? `<ul aria-label="Deadline reminders">${task.reminders.map(reminder =>
              `<li>${e(reminder.text)} · ${e(clock.format(reminder.at))} · ${outcomes[reminder.outcome]}</li>`).join('')}</ul>` : ''}</li>`).join(''));
        } catch (cause) {
          if (alive()) status.textContent = classifyRpcError(cause).copy;
        } finally {
          busy = false;
          if (alive()) controls();
        }
      };
      const save = async () => {
        if (!alive() || busy || !preview) return;
        const request = pending ?? { ...target, request_id: crypto.randomUUID(), revision: preview.revision };
        pending = request; busy = true; controls();
        status.textContent = action === 'hold' ? 'Putting work on hold…' : 'Resuming project work…';
        try {
          const result = await api.apply(request);
          if (!alive()) return;
          if (result.project_id !== project.id || result.action !== action) throw new Error('Recued could not confirm this change.');
          saved = result; pending = undefined;
          list.replaceChildren();
          status.textContent = action === 'hold' ? 'Project work is on hold.'
            : result.elapsed_count ? `Project work resumed. ${count(result.elapsed_count, 'deadline reminder')} elapsed during the hold.`
            : 'Project work resumed.';
          status.focus();
        } catch (cause) {
          if (!alive()) return;
          const failure = classifyRpcError(cause);
          if (failure.code !== null && rejected.has(failure.code)) {
            preview = pending = undefined; list.replaceChildren();
            status.textContent = failure.copy;
          } else status.textContent = failure.copy + ' Retry this save to check its outcome.';
        } finally {
          busy = false;
          if (alive()) {
            controls();
            if (doc.activeElement === doc.body) primary.focus();
          }
        }
      };
      more.onclick = () => { if (preview?.next_offset !== undefined && !pending) void review(preview.next_offset); };
      primary.onclick = () => { if (saved) ui.close(false); else if (preview) void save(); else void review(); };
      replan.onclick = () => ui.close(true);
      void ui.result.then(replanDates => {
        active = undefined;
        if (!current()) return;
        if (saved) options.finished(saved, replanDates === true); else options.restoreFocus();
      });
      controls(); ui.show(); ui.cancel.focus(); void review();
    },
  };
};
