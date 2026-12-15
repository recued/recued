import {
  calendarDayMs, dueDayIso,
  type Project, type ProjectReplanApplyRequest, type ProjectReplanResult,
  type ProjectReplanReview, type ProjectReplanReviewRequest,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ProjectReplanCallers {
  review(args: ProjectReplanReviewRequest): Promise<ProjectReplanReview>;
  apply(args: ProjectReplanApplyRequest): Promise<ProjectReplanResult>;
}

export const createProjectReplanDialog = (doc: Document, callers?: ProjectReplanCallers) => {
  let active: { current: () => boolean; close: () => void } | undefined;
  return {
    isOpen: () => active !== undefined,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(project: Project, current: () => boolean, saved: () => void) {
      if (!callers || active || project.target_completion_at === undefined || !current()) return;
      const ui = createFilePickerDialog<ProjectReplanResult>(doc, 'Replan dates');
      active = { current, close: () => ui.close() };
      const alive = () => ui.alive() && current();
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const formatTime = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
      const formatDay = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium' });
      const format = (value: number) => (dueDayIso(value) ? formatDay : formatTime).format(value);
      const text = (tag: string, value: string) => {
        const el = doc.createElement(tag);
        el.textContent = value;
        return el;
      };
      const name = text('p', project.title);
      let currentTarget = project.target_completion_at;
      const target = text('p', `Current target ${format(currentTarget)}`);
      const dateLabel = text('label', 'New target date');
      const date = doc.createElement('input');
      date.type = 'date';
      date.min = '0001-01-01';
      date.max = '9999-12-31';
      date.required = true;
      dateLabel.append(date);
      const status = text('p', '');
      status.setAttribute('role', 'status');
      status.tabIndex = -1;
      const error = text('p', '');
      error.setAttribute('role', 'alert');
      error.tabIndex = -1;
      error.hidden = true;
      const choices = doc.createElement('div');
      choices.className = 'file-options';
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', 'Task deadlines');
      const more = doc.createElement('button');
      more.type = 'button';
      more.textContent = 'Load more tasks';
      ui.body.append(name, target, dateLabel, error, status, choices, more);
      const submit = doc.createElement('button');
      submit.type = 'button';
      ui.actions.append(submit);

      let busy = false;
      let preview: ProjectReplanReview | undefined;
      let pending: ProjectReplanApplyRequest | undefined;
      const selected = new Set<string>();
      const request = (): ProjectReplanReviewRequest => ({
        project_id: project.id, project_created_at: project.created_at, target_date: date.value, time_zone: timeZone,
      });
      const clearError = () => { error.textContent = ''; error.hidden = true; };
      const showError = (copy: string) => {
        error.textContent = copy;
        error.hidden = false;
        error.focus();
      };
      const update = () => {
        date.disabled = busy || pending !== undefined;
        ui.cancel.disabled = busy && pending !== undefined;
        submit.disabled = busy || !date.validity.valid || calendarDayMs(date.value) === null
          || (preview !== undefined && preview.current_target_at === preview.target_completion_at);
        submit.textContent = busy && pending ? 'Saving…' : pending ? 'Retry save'
          : !preview ? 'Review dates' : selected.size ? 'Save dates' : 'Save target date';
        more.hidden = preview?.next_offset === undefined;
        more.disabled = busy || pending !== undefined;
        for (const box of choices.querySelectorAll<HTMLInputElement>('input')) box.disabled = busy || pending !== undefined;
      };
      const clearReview = () => {
        preview = undefined;
        selected.clear();
        choices.replaceChildren();
        status.textContent = '';
      };
      const count = () => {
        if (!preview) return;
        status.textContent = preview.target_completion_at === preview.current_target_at ? 'Choose a different target date.'
          : preview.task_count ? `Choose deadlines to move. ${selected.size} of ${preview.task_count} selected.`
          : 'There are no open Recued tasks with manual deadlines to move.';
      };
      const showPage = (page: ProjectReplanReview) => {
        preview = page;
        name.textContent = page.project_title;
        currentTarget = page.current_target_at;
        target.textContent = `Project target ${format(page.current_target_at)} → ${format(page.target_completion_at)}`;
        let first: HTMLInputElement | undefined;
        for (const item of page.tasks) {
          const nameLine = text('strong', item.title);
          const dates = text('span', item.proposed_due_at === undefined
            ? `Due ${format(item.due_at)} · Choose another target date to move this deadline.`
            : `${format(item.due_at)} → ${format(item.proposed_due_at)}`);
          dates.style.display = 'block';
          const detail = doc.createElement('span');
          detail.append(nameLine, dates);
          if (item.proposed_due_at === undefined) {
            choices.append(detail);
            continue;
          }
          const box = doc.createElement('input');
          box.type = 'checkbox';
          box.checked = selected.has(item.task_id);
          box.onchange = () => {
            if (box.checked) selected.add(item.task_id); else selected.delete(item.task_id);
            count();
            update();
          };
          const label = doc.createElement('label');
          label.append(box, detail);
          choices.append(label);
          first ??= box;
        }
        count();
        return first;
      };
      const review = async (offset = 0, notice?: string) => {
        if (!alive() || busy) return;
        clearError();
        let first: HTMLInputElement | undefined;
        if (!offset) clearReview();
        busy = true;
        update();
        status.textContent = 'Checking task deadlines…';
        try {
          let page = await callers.review({ ...request(), offset });
          if (!alive()) return;
          if (offset && page.revision !== preview?.revision) {
            clearReview();
            page = await callers.review(request());
            if (!alive()) return;
            notice = 'Dates changed while you were reviewing. Choose the tasks to move from the updated dates.';
            offset = 0;
          }
          first = showPage(page);
        } catch (cause) {
          if (alive()) showError(classifyRpcError(cause).copy);
        } finally {
          busy = false;
          if (alive()) {
            update();
            count();
            if (!error.hidden) status.textContent = '';
            else if (notice) showError(notice);
            else (offset && first ? first : status).focus();
          }
        }
      };
      const save = async () => {
        if (!alive() || busy || !preview) return;
        pending ??= {
          ...request(), revision: preview.revision, request_id: crypto.randomUUID(), move_task_ids: [...selected],
        };
        busy = true;
        clearError();
        update();
        let refresh = false;
        try {
          const result = await callers.apply(pending);
          if (!alive()) return;
          ui.close(result);
          saved();
        } catch (cause) {
          if (!alive()) return;
          const failure = classifyRpcError(cause);
          if (failure.code === 'resource_changed') {
            pending = undefined;
            refresh = true;
          } else {
            showError(failure.connectionCaused
              ? `${failure.copy} Retry save to confirm the same request.`
              : failure.copy);
          }
        } finally {
          busy = false;
          if (alive()) update();
        }
        if (refresh) await review(0, 'Dates changed while you were reviewing. Choose the tasks to move from the updated dates.');
      };

      date.oninput = () => {
        clearError();
        clearReview();
        target.textContent = `Current target ${format(currentTarget)}`;
        update();
      };
      more.onclick = () => { if (preview?.next_offset !== undefined) void review(preview.next_offset); };
      submit.onclick = () => { if (!submit.disabled) void (preview ? save() : review()); };
      ui.signal.addEventListener('abort', () => { active = undefined; }, { once: true });
      update();
      ui.show();
      date.focus();
    },
  };
};
