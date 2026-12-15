import {
  dueDayIso,
  type Project, type ProjectDatePlan, type ProjectDatePlanComparison, type ProjectDatePlanRequest, type ProjectDatePlanSaveRequest,
  type ProjectDatePlanTaskChange, type WorkEntityGetRpcResponse,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface ProjectDatePlanCallers {
  read(args: ProjectDatePlanRequest): Promise<ProjectDatePlanComparison>;
  save(args: ProjectDatePlanSaveRequest): Promise<ProjectDatePlan>;
}

interface DatePlanDialogContext {
  project: Project;
  current(): boolean;
  readTask(task: ProjectDatePlanTaskChange): Promise<WorkEntityGetRpcResponse>;
  openTask(task: ProjectDatePlanTaskChange, result: WorkEntityGetRpcResponse): void;
  restoreFocus(): void;
}

const dateColumns = (saved: string, current: string): string =>
  `<dl style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
    <div><dt>Agreed</dt><dd style="margin:0">${e(saved)}</dd></div>
    <div><dt>Current</dt><dd style="margin:0">${e(current)}</dd></div>
  </dl>`;

export const createProjectDatePlanDialog = (doc: Document, callers?: ProjectDatePlanCallers) => {
  let active: { current(): boolean; close(): void } | undefined;
  return {
    isOpen: () => active !== undefined,
    sync() { if (active && !active.current()) active.close(); },
    dispose() { active?.close(); },
    open(context: DatePlanDialogContext) {
      if (!callers || active || !context.current()) return;
      const { project } = context;
      const address = { project_id: project.id, project_created_at: project.created_at };
      const ui = createFilePickerDialog<{ task: ProjectDatePlanTaskChange; result: WorkEntityGetRpcResponse }>(doc, 'Compare dates');
      const visit = { current: context.current, close: () => ui.close() };
      active = visit;
      const alive = () => ui.alive() && context.current();
      const day = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', dateStyle: 'medium' });
      const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      const date = (value: number | undefined) => value === undefined ? 'No date'
        : dueDayIso(value) ? day.format(value) : time.format(value);

      const button = (label: string) => {
        const control = doc.createElement('button');
        control.type = 'button';
        control.textContent = label;
        return control;
      };
      const title = doc.createElement('p');
      const target = doc.createElement('section');
      const status = doc.createElement('p');
      status.setAttribute('role', 'status');
      status.tabIndex = -1;
      const error = doc.createElement('p');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      const changes = doc.createElement('ul');
      changes.setAttribute('aria-label', 'Task changes');
      changes.style.listStyle = 'none';
      changes.style.padding = '0';
      const more = button('More changes');
      const retry = button('Try again');
      const replaceNote = doc.createElement('p');
      replaceNote.textContent = 'Replace the agreed dates and task list with the current plan?';
      replaceNote.setAttribute('role', 'status');
      replaceNote.style.cssText = 'flex-basis:100%;margin:0';
      const keep = button('Keep saved plan');
      const save = button('Save agreed dates');

      let view: ProjectDatePlanComparison | undefined;
      let pending: ProjectDatePlanSaveRequest | undefined;
      let replacing = false;
      let busy = false;
      const update = () => {
        save.hidden = !view?.can_save;
        save.disabled = busy;
        save.textContent = pending ? 'Retry save' : replacing ? 'Confirm replacement' : view?.plan ? 'Replace saved plan' : 'Save agreed dates';
        more.hidden = view?.next_offset === undefined;
        more.disabled = busy || pending !== undefined || replacing;
        retry.hidden = !!view || busy;
        keep.hidden = !replacing || pending !== undefined;
        keep.disabled = busy;
        replaceNote.hidden = !replacing;
        changes.querySelectorAll('button').forEach(control => { control.disabled = busy || pending !== undefined || replacing; });
      };

      const showError = (message = '') => {
        error.textContent = message;
        error.hidden = !message;
      };

      const showChanges = (page: ProjectDatePlanComparison, append: boolean) => {
        view = page;
        title.textContent = page.project_title;
        target.innerHTML = page.plan
          ? `<h3>Project target</h3>${dateColumns(date(page.plan.target_completion_at), date(page.target_completion_at))}`
          : `<h3>Current target</h3><p>${e(date(page.target_completion_at))}</p>`;
        status.textContent = page.plan
          ? `Saved ${time.format(page.plan.saved_at)}. ${page.change_count ? `${page.change_count} task ${page.change_count === 1 ? 'change' : 'changes'}.` : 'No task date or membership changes.'}`
          : `Save the current target and dates for this project's ${page.task_count} Recued ${page.task_count === 1 ? 'task' : 'tasks'}.`;
        if (!append) changes.replaceChildren();
        let first: HTMLElement | undefined;
        for (const task of page.changes) {
          const row = doc.createElement('li');
          const name = doc.createElement('strong');
          if (task.can_open) {
            const open = button(task.title);
            open.addEventListener('click', () => void openTask(task));
            name.append(open);
          } else {
            name.textContent = task.title;
          }
          const note = doc.createElement('span');
          switch (task.change) {
            case 'added': note.textContent = 'Added to project'; break;
            case 'removed': note.textContent = 'Removed from project'; break;
            case 'deadline_changed': note.textContent = task.completed ? 'Deadline changed · Completed' : 'Deadline changed'; break;
          }
          row.append(name, doc.createTextNode(' '), note);
          row.insertAdjacentHTML('beforeend', dateColumns(
            task.change === 'added' ? 'Outside plan' : date(task.saved_due_at),
            task.change === 'removed' ? 'Outside project' : date(task.current_due_at),
          ));
          changes.append(row);
          first ??= row;
        }
        changes.hidden = !page.change_count;
        return first;
      };

      const openTask = async (task: ProjectDatePlanTaskChange) => {
        if (busy || pending || replacing) return;
        busy = true;
        update();
        showError();
        try {
          const result = await context.readTask(task);
          if (alive()) ui.close({ task, result });
        } catch (err) {
          if (alive()) showError(classifyRpcError(err).copy);
        } finally {
          busy = false;
          if (alive()) update();
        }
      };

      const load = async (offset?: number, notice?: string) => {
        if (busy) return;
        busy = true;
        update();
        showError();
        status.textContent = 'Checking project dates…';
        let first: HTMLElement | undefined;
        try {
          let page = await callers.read({ ...address, offset });
          if (!alive()) return;
          if (offset !== undefined && page.revision !== view?.revision) {
            offset = undefined;
            notice = 'The comparison changed. Review the latest dates.';
            page = await callers.read(address);
          }
          if (!alive()) return;
          first = showChanges(page, offset !== undefined);
          if (notice) showError(notice);
        } catch (err) {
          if (alive()) {
            showError(classifyRpcError(err).copy);
            status.textContent = view ? 'Previously loaded dates are shown.' : '';
          }
        } finally {
          busy = false;
          if (alive()) {
            update();
            if (offset !== undefined && first) {
              first.tabIndex = -1;
              first.focus();
            } else if (offset !== undefined || notice) {
              status.focus();
            }
          }
        }
      };

      const submit = async () => {
        if (!view?.can_save || busy) return;
        if (view.plan && !replacing) {
          replacing = true;
          update();
          return;
        }
        pending ??= { ...address, revision: view.revision, request_id: crypto.randomUUID() };
        busy = true;
        ui.cancel.disabled = true;
        update();
        showError();
        let refresh = false;
        let notice: string | undefined;
        try {
          await callers.save(pending);
          refresh = true;
        } catch (err) {
          const issue = classifyRpcError(err);
          if (issue.code === 'resource_changed' || issue.code === 'not_found') {
            refresh = true;
            notice = issue.copy;
          } else if (alive()) {
            showError(issue.copy);
          }
        } finally {
          busy = false;
          ui.cancel.disabled = false;
          if (alive()) update();
        }
        if (!alive() || !refresh) return;
        pending = undefined;
        replacing = false;
        view = undefined;
        target.replaceChildren();
        changes.replaceChildren();
        await load(undefined, notice);
        if (alive()) status.focus();
      };

      title.textContent = project.title;
      ui.cancel.textContent = 'Close';
      ui.body.append(title, target, error, status, changes, more, retry);
      ui.actions.append(replaceNote, keep, save);
      more.addEventListener('click', () => void load(view?.next_offset));
      retry.addEventListener('click', () => void load());
      keep.addEventListener('click', () => {
        replacing = false;
        update();
        save.focus();
      });
      save.addEventListener('click', () => void submit());
      void ui.result.then(open => {
        if (active === visit) active = undefined;
        if (!context.current()) return;
        if (open) context.openTask(open.task, open.result);
        else context.restoreFocus();
      });
      update();
      ui.show();
      void load();
    },
  };
};
