import type {
  TaskPendingTitleReview, TaskPendingTitleReviewRequest, TaskPendingTitleUseSourceRequest, WorkEntityUpsertRpcResponse,
} from '@recued/contracts';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface TaskPendingTitleCallers {
  review(input: TaskPendingTitleReviewRequest): Promise<TaskPendingTitleReview>;
  useSource(input: TaskPendingTitleUseSourceRequest): Promise<WorkEntityUpsertRpcResponse>;
}

export function createTaskPendingTitleDialog(doc: Document, callers?: TaskPendingTitleCallers) {
  let active: { current(): boolean; close(restoreFocus: boolean): void } | undefined;
  let saving = false;
  return {
    pending: () => saving,
    sync() { if (active && !active.current()) active.close(false); },
    dispose() { active?.close(false); },
    open(options: {
      taskId: string;
      current(): boolean;
      restoreFocus(): void;
      accepted(result: WorkEntityUpsertRpcResponse): void;
    }) {
      if (!callers || active || !options.current()) return;
      const dialog = doc.createElement('dialog');
      if (typeof dialog.showModal !== 'function') return;
      dialog.className = 'task-pending-title-dialog';
      dialog.setAttribute('aria-labelledby', 'task-pending-title-heading');
      dialog.innerHTML = `
        <h2 id="task-pending-title-heading">Review pending title edit</h2>
        <div class="task-pending-title-body">
          <p data-title-status role="status" tabindex="-1"></p>
          <div data-title-comparison hidden>
            <dl><div><dt>Saved in Recued</dt><dd data-recued-title></dd></div>
              <div><dt>Current in Todoist</dt><dd data-todoist-title></dd></div></dl>
            <p>Using Todoist’s version replaces the pending title in Recued.</p>
          </div>
          <p data-title-error role="alert" hidden></p>
        </div>
        <footer>
          <button type="button" class="work-entity-dialog-cancel" data-title-close>Cancel</button>
          <button type="button" class="work-entity-dialog-cancel" data-title-review hidden>Review again</button>
          <button type="button" class="work-entity-dialog-submit" data-title-use hidden>Use Todoist’s version</button>
        </footer>`;
      const find = <T extends HTMLElement = HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
      const status = find('[data-title-status]');
      const error = find('[data-title-error]');
      const comparison = find('[data-title-comparison]');
      const close = find<HTMLButtonElement>('[data-title-close]');
      const retry = find<HTMLButtonElement>('[data-title-review]');
      const useSource = find<HTMLButtonElement>('[data-title-use]');
      let review: TaskPendingTitleReview | undefined;
      let reading = false;
      const owner = {
        current: options.current,
        close(restoreFocus: boolean) {
          if (active !== owner) return;
          active = undefined;
          saving = false;
          dialog.close();
          dialog.remove();
          if (restoreFocus && options.current()) options.restoreFocus();
        },
      };
      const stillOpen = () => active === owner && options.current();
      const request = { task_id: options.taskId };
      const report = (message: string) => {
        review = undefined;
        useSource.hidden = comparison.hidden = true;
        status.textContent = '';
        error.textContent = message;
        error.hidden = retry.disabled = retry.hidden = false;
        retry.focus();
      };
      const load = async () => {
        if (reading || saving || !stillOpen()) return;
        reading = true;
        review = undefined;
        retry.disabled = useSource.hidden = comparison.hidden = error.hidden = true;
        status.textContent = 'Reading the current Todoist title…';
        status.focus();
        try {
          const result = await callers.review(request);
          if (!stillOpen()) return;
          review = result;
          find('[data-recued-title]').textContent = result.recued_title;
          find('[data-todoist-title]').textContent = result.todoist_title;
          comparison.hidden = useSource.hidden = false;
          retry.hidden = true;
          status.textContent = result.recued_title === result.todoist_title ? 'The titles match.' : 'Both titles are ready to review.';
        } catch (cause) {
          if (!stillOpen()) return;
          const failure = classifyRpcError(cause);
          report(failure.code === 'resource_changed'
            ? 'The pending edit changed. Reopen the task to check the saved title.' : failure.copy);
        } finally {
          if (stillOpen()) reading = retry.disabled = false;
        }
      };
      const accept = async () => {
        if (!review || reading || saving || !stillOpen()) return;
        saving = close.disabled = useSource.disabled = true;
        status.textContent = 'Accepting the Todoist title…';
        try {
          const result = await callers.useSource({ ...request, expected_revision: review.expected_revision });
          if (!stillOpen()) return;
          if (result.entity._kind !== 'task' || result.entity.id !== options.taskId || result.entity.pending_write) {
            report('Recued could not confirm the change. Reopen the task to check the saved title.');
            return;
          }
          owner.close(false);
          options.accepted(result);
        } catch (cause) {
          if (!stillOpen()) return;
          const failure = classifyRpcError(cause);
          report(failure.code === 'resource_changed' ? 'The task or its connection changed. Review both titles again.'
            : `${failure.copy} Review again to check the saved task.`);
        } finally {
          if (active === owner) saving = close.disabled = useSource.disabled = false;
        }
      };
      close.addEventListener('click', () => { if (!saving) owner.close(true); });
      retry.addEventListener('click', () => { void load(); });
      useSource.addEventListener('click', () => { void accept(); });
      dialog.addEventListener('cancel', event => { event.preventDefault(); if (!saving) owner.close(true); });
      dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
      active = owner;
      doc.body.append(dialog);
      dialog.showModal();
      void load();
    },
  };
}

export const TASK_PENDING_TITLE_STYLES = `
.task-pending-title-dialog { width:min(36rem,calc(100vw - 24px)); max-height:calc(100dvh - 24px); box-sizing:border-box;
  padding:0; overflow:hidden; background:var(--surface); color:var(--fg); border:1px solid var(--border); border-radius:12px; }
.task-pending-title-dialog[open] { display:flex; flex-direction:column; }
.task-pending-title-dialog::backdrop { background:#0006; }
.task-pending-title-dialog h2,.task-pending-title-dialog footer { flex:none; margin:0; padding:12px 16px; }
.task-pending-title-dialog h2 { border-bottom:1px solid var(--border); font-size:1.2rem; }
.task-pending-title-dialog footer { display:flex; justify-content:flex-end; flex-wrap:wrap; gap:8px; border-top:1px solid var(--border); }
.task-pending-title-dialog [hidden] { display:none; }
.task-pending-title-body { min-height:0; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; padding:12px 16px; }
.task-pending-title-body p { margin:0 0 8px; }
.task-pending-title-body [data-title-status]:empty { display:none; }
.task-pending-title-body [data-title-error] { color:var(--danger,var(--fg)); }
.task-pending-title-body dl { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); gap:8px; margin:8px 0 12px; }
.task-pending-title-body dl > div { min-width:0; padding:10px; border:1px solid var(--border); border-radius:8px; }
.task-pending-title-body dt { color:var(--fg-muted); font-size:.85em; }
.task-pending-title-body dd { margin:4px 0 0; font-weight:600; }
`;
