import type { TaskDuplicateChangeRequest, TaskDuplicateRecord, TaskDuplicateReview } from '@recued/contracts';
import { e, taskDeadlineLabel } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { serializeShellRoute } from '../shell/route.js';

export interface TaskDuplicateCallers {
  review(input: { task_id: string }): Promise<TaskDuplicateReview | null>;
  change(input: TaskDuplicateChangeRequest): Promise<TaskDuplicateReview | null>;
}

const STYLES = `
  .task-duplicates-dialog {
    box-sizing:border-box; width:min(650px, calc(100% - 24px)); max-height:calc(100dvh - 24px);
    padding:0; overflow:hidden; color:var(--fg); background:var(--surface);
    border:1px solid var(--border); border-radius:12px;
  }
  .task-duplicates-dialog[open] { display:flex; flex-direction:column; }
  .task-duplicates-dialog::backdrop { background:#0006; }
  .task-duplicates-dialog header,.task-duplicates-dialog footer,.task-duplicates-body { padding:12px 16px; }
  .task-duplicates-dialog header,.task-duplicates-dialog footer { flex:none; }
  .task-duplicates-dialog h2,.task-duplicates-dialog h3 { margin:0; overflow-wrap:anywhere; }
  .task-duplicates-dialog footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; border-top:1px solid var(--border); }
  .task-duplicates-body { min-height:0; overflow:auto; overscroll-behavior:contain; }
  .task-duplicates-pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr)); gap:12px; }
  .task-duplicates-pair article { border:1px solid var(--border); border-radius:8px; padding:12px; overflow-wrap:anywhere; }
  .task-duplicates-pair dl { display:grid; gap:8px; }
  .task-duplicates-pair dt { font-weight:600; }
  .task-duplicates-pair dd { margin:0; }
  .task-duplicates-pair label { display:flex; align-items:center; gap:8px; min-height:44px; }
  .task-duplicates-dialog button {
    min-height:44px; padding:6px 12px; font:inherit; border:1px solid var(--border);
    border-radius:var(--wc-radius, 9px); background:var(--surface); color:var(--fg);
  }
  .task-duplicates-dialog [data-group]:enabled { background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
  .task-duplicates-dialog button:disabled { opacity:.6; }
  .task-duplicates-dialog :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .task-duplicates-dialog [hidden] { display:none !important; }
`;

const renderSide = (task: TaskDuplicateRecord, primary: string | undefined, selected: string): string => {
  const status = task.status === 'stale' ? ' · Source may be out of date'
    : task.status === 'pending' ? ' · Waiting for source confirmation' : '';
  return `<article>
    <h3>${e(task.title)}</h3>
    <dl>
      <div><dt>Source</dt><dd>${e(task.source_label)}${task.read_only ? ' · Read-only in Recued' : ''}</dd></div>
      ${task.status === 'unavailable' ? '<div><dt>Status</dt><dd>Unavailable</dd></div>' : `
        <div><dt>Due date</dt><dd>${e(taskDeadlineLabel(task))}</dd></div>
        <div><dt>Assigned to</dt><dd>${e(task.assignee ?? 'Unassigned')}</dd></div>
        <div><dt>Status</dt><dd>${e((task.done ? 'Completed' : 'Open') + status)}</dd></div>`}
    </dl>
    ${primary === undefined ? `<label><input type="radio" name="task-duplicate-primary" value="${e(task.id)}"${selected === task.id ? ' checked' : ''}>
      Use ${e(task.source_label)} task</label>` : primary === task.id ? '<p>Preferred for combined task lists</p>' : ''}
    ${task.status === 'unavailable' ? '' : `<a href="${e(serializeShellRoute('data', 'task', task.id))}">Open ${e(task.source_label)} task</a>`}
  </article>`;
};

export const createTaskDuplicatesDialog = (doc: Document, callers?: TaskDuplicateCallers) => {
  let active: { current: () => boolean; close: (focus: boolean) => void } | undefined;
  return {
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(options: {
      taskId: string;
      current: () => boolean;
      changed: () => void;
      restoreFocus: () => void;
    }) {
      if (!callers || active || !options.current()) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'task-duplicates-dialog';
      dialog.setAttribute('aria-labelledby', 'task-duplicates-title');
      dialog.innerHTML = `<style>${STYLES}</style>
        <header><h2 id="task-duplicates-title" tabindex="-1">Review duplicate tasks</h2></header>
        <div class="task-duplicates-body">
          <p data-status role="status"></p>
          <p data-error role="alert" hidden></p>
          <div data-pair class="task-duplicates-pair" role="group" aria-label="Tasks to compare"></div>
        </div>
        <footer>
          <button type="button" data-close>Close</button>
          <button type="button" data-refresh hidden>Refresh review</button>
          <button type="button" data-dismiss hidden>Different work</button>
          <button type="button" data-group hidden>Same work</button>
          <button type="button" data-separate hidden>Separate tasks</button>
        </footer>`;
      const title = dialog.querySelector<HTMLElement>('h2')!;
      const status = dialog.querySelector<HTMLElement>('[data-status]')!;
      const error = dialog.querySelector<HTMLElement>('[data-error]')!;
      const pair = dialog.querySelector<HTMLElement>('[data-pair]')!;
      const element = (name: string) => dialog.querySelector<HTMLButtonElement>(`[data-${name}]`)!;
      const closeButton = element('close'), refresh = element('refresh');
      const dismiss = element('dismiss'), group = element('group'), separate = element('separate');
      let view: TaskDuplicateReview | null = null;
      let selected = '';
      let busy: 'review' | 'change' | null = null;
      let needsRefresh = false;
      const visit = { current: options.current, close: (focus: boolean) => {
        active = undefined;
        dialog.close();
        dialog.remove();
        if (focus && options.current()) options.restoreFocus();
      } };
      const current = () => active === visit && options.current();
      const paintActions = () => {
        const review = view !== null && view.primary_task_id === undefined;
        dismiss.hidden = group.hidden = !review;
        separate.hidden = view?.primary_task_id === undefined;
        refresh.hidden = !needsRefresh;
        const blocked = busy !== null || needsRefresh;
        group.disabled = blocked || !selected;
        dismiss.disabled = separate.disabled = blocked;
        closeButton.disabled = busy === 'change';
        for (const radio of pair.querySelectorAll<HTMLInputElement>('input')) radio.disabled = blocked;
      };
      const paintView = () => {
        pair.innerHTML = view ? renderSide(view.task, view.primary_task_id, selected)
          + renderSide(view.other, view.primary_task_id, selected) : '';
        paintActions();
      };
      const fail = (failure: unknown, refreshRequired: boolean) => {
        const details = classifyRpcError(failure);
        error.textContent = details.code === 'unknown_method'
          ? 'Update your server to review duplicate tasks.' : details.copy;
        error.hidden = false;
        needsRefresh = refreshRequired || details.code === 'resource_changed';
      };
      const review = async () => {
        busy = 'review';
        needsRefresh = false;
        error.hidden = true;
        view = null;
        selected = '';
        status.textContent = 'Checking for duplicate tasks…';
        paintView();
        try {
          const result = await callers.review({ task_id: options.taskId });
          if (!current()) return;
          view = result;
          status.textContent = !result ? 'No matching task to review.' : result.primary_task_id
            ? 'These tasks are grouped.' : 'Choose which task supplies the due date and completion state in All Sources and Today.';
        } catch (failure) {
          if (!current()) return;
          status.textContent = '';
          fail(failure, true);
        } finally {
          if (current()) { busy = null; paintView(); }
        }
      };
      const change = async (decision: TaskDuplicateChangeRequest['decision']) => {
        if (busy || needsRefresh || !view || (decision === 'group' && !selected)) return;
        const pairRequest = { task_id: view.task.id, other_task_id: view.other.id, revision: view.revision };
        const input: TaskDuplicateChangeRequest = decision === 'group'
          ? { ...pairRequest, decision, primary_task_id: selected } : { ...pairRequest, decision };
        busy = 'change';
        error.hidden = true;
        status.textContent = 'Saving your decision…';
        title.focus({ preventScroll: true });
        paintActions();
        try {
          const result = await callers.change(input);
          if (!current()) return;
          view = result;
          selected = '';
          status.textContent = decision === 'group' ? 'These tasks are grouped.'
            : decision === 'dismiss' ? 'Suggestion dismissed.' : 'Tasks separated.';
          options.changed();
        } catch (failure) {
          if (!current()) return;
          status.textContent = '';
          fail(failure, false);
        } finally {
          if (current()) {
            busy = null;
            paintView();
            (needsRefresh ? refresh : error.hidden ? closeButton : decision === 'group' ? group : decision === 'dismiss' ? dismiss : separate).focus();
          }
        }
      };
      pair.addEventListener('change', event => {
        const input = event.target as HTMLInputElement;
        if (input.name === 'task-duplicate-primary' && input.checked) { selected = input.value; paintActions(); }
      });
      pair.addEventListener('click', event => {
        if (!(event.target as Element).closest('a[href]')) return;
        if (busy) event.preventDefault();
        else visit.close(false);
      });
      closeButton.addEventListener('click', () => visit.close(true));
      refresh.addEventListener('click', () => { title.focus(); void review(); });
      dismiss.addEventListener('click', () => { void change('dismiss'); });
      group.addEventListener('click', () => { void change('group'); });
      separate.addEventListener('click', () => { void change('separate'); });
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (busy !== 'change') visit.close(true); });
      active = visit;
      doc.body.append(dialog);
      dialog.showModal();
      title.focus();
      void review();
    },
  };
};
