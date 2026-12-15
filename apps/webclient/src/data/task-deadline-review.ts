import {
  calendarDayMs, dueDayIso, RECUED_BUILTIN_SOURCE_ID, taskDeadlineBefore, timedDueMs,
  type Task, type TaskDeadlineApplyRequest, type TaskDeadlineApplyResult, type TaskDeadlineMove,
  type TaskDeadlineReview, type TaskDeadlineReviewRequest, type WorkEntityUpsertRpcRequest,
} from '@recued/contracts';
import { e, formatTimestampForInput, taskDeadlineLabel } from '@recued/ui-shared';
import { classifyRpcError } from '../shell/rpc-error-copy.js';

export interface TaskDeadlineCallers {
  review(args: TaskDeadlineReviewRequest): Promise<TaskDeadlineReview>;
  apply(args: TaskDeadlineApplyRequest): Promise<TaskDeadlineApplyResult>;
}

export const taskDeadlineReviewInput = (task: Task | null, save: WorkEntityUpsertRpcRequest) => {
  if (!task || task.done || task.source_id !== RECUED_BUILTIN_SOURCE_ID('task')
    || task.sync_state !== 'live' || task.deleted_at != null || task.pending_write
    || save.kind !== 'task' || !('id' in save) || save.clear_parent_project) return null;
  const { kind: _kind, id, due_at, ...task_patch } = save;
  const project_id = task_patch.parent_project_id ?? task.parent_project_id;
  if (!project_id || due_at === undefined || due_at === task.due_at) return null;
  const request: TaskDeadlineReviewRequest = {
    task_id: id, task_created_at: task.created_at, expected_due_at: task.due_at ?? null,
    expected_project_id: task.parent_project_id ?? null, project_id, due_at,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  return { request, task_patch };
};

export const createTaskDeadlineReview = (doc: Document, callers?: TaskDeadlineCallers) => {
  let active: { current(): boolean; close(moves: TaskDeadlineMove[] | null): void } | undefined;

  const chooseMoves = (review: TaskDeadlineReview, request: TaskDeadlineReviewRequest, current: () => boolean) =>
    new Promise<TaskDeadlineMove[] | null>(resolve => {
      const dialog = doc.createElement('dialog');
      dialog.className = 'task-deadline-review';
      dialog.setAttribute('aria-labelledby', 'task-deadline-review-title');
      dialog.innerHTML = `
        <style>${STYLES}</style>
        <form>
          <header><h2 id="task-deadline-review-title" tabindex="-1">Review dependent dates</h2></header>
          <div class="task-deadline-review-body">
            <div class="task-deadline-review-scope">
              <p class="task-deadline-review-change"><strong>${e(review.task_title)}</strong> · ${e(taskDeadlineLabel({ due_at: request.expected_due_at ?? undefined }))} → ${e(taskDeadlineLabel(request))}</p>
              <p>These tasks depend on this task and have earlier deadlines. Select the dates you want to move.</p>
            </div>
            <div class="task-deadline-review-list">
              <div class="task-deadline-review-columns" aria-hidden="true">
                <span>Task</span><span>Current deadline</span><span>New deadline</span>
              </div>
              <ul role="list" aria-label="Dependent tasks">${review.dependents.map(item => `
                <li>
                  <label class="task-deadline-review-select"><input type="checkbox"> <strong>${e(item.title)}</strong></label>
                  <p><span class="task-deadline-review-date-label">Current deadline · </span>${e(taskDeadlineLabel(item))}</p>
                  <label class="task-deadline-review-proposed"><span class="task-deadline-review-date-label">New deadline</span>
                    <input type="${dueDayIso(item.proposed_due_at) === null ? 'datetime-local' : 'date'}"
                      aria-label="New deadline for ${e(item.title)}" required disabled></label>
                </li>`).join('')}</ul>
            </div>
          </div>
          <footer><button type="button">Back to editing</button><button type="submit">Save task only</button></footer>
        </form>`;
      const owner = { current, close(moves: TaskDeadlineMove[] | null) {
        if (active !== owner) return;
        active = undefined;
        dialog.close();
        dialog.remove();
        resolve(moves);
      } };
      const form = dialog.querySelector('form')!;
      const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
      const rows = Array.from(form.querySelectorAll('li'), (row, index) => {
        const item = review.dependents[index]!;
        const select = row.querySelector<HTMLInputElement>('[type=checkbox]')!;
        const date = row.querySelector<HTMLInputElement>('input[required]')!;
        const proposed = dueDayIso(item.proposed_due_at) ?? formatTimestampForInput(item.proposed_due_at);
        date.value = proposed;
        date.addEventListener('input', () => date.setCustomValidity(''));
        select.addEventListener('change', () => {
          date.disabled = !select.checked;
          const count = rows.filter(row => row.select.checked).length;
          submit.textContent = count ? `Save task and ${count} ${count === 1 ? 'deadline' : 'deadlines'}` : 'Save task only';
        });
        return { item, select, date, proposed };
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const moves: TaskDeadlineMove[] = [];
        for (const { item, select, date, proposed } of rows) {
          if (!select.checked) continue;
          const due = date.value === proposed ? item.proposed_due_at
            : date.type === 'date' ? calendarDayMs(date.value) : timedDueMs(Date.parse(date.value));
          if (due === null || !Number.isFinite(due) || taskDeadlineBefore(due, request.due_at, request.time_zone)) {
            date.setCustomValidity('Choose a deadline on or after the task it depends on.');
            date.reportValidity();
            return;
          }
          moves.push({ task_id: item.task_id, due_at: due });
        }
        owner.close(moves);
      });
      form.querySelector('[type=button]')!.addEventListener('click', () => owner.close(null));
      dialog.addEventListener('cancel', event => { event.preventDefault(); owner.close(null); });
      dialog.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        owner.close(null);
      });
      doc.body.append(dialog);
      try { dialog.showModal(); }
      catch (error) { dialog.remove(); throw error; }
      active = owner;
      dialog.querySelector('h2')!.focus({ preventScroll: true });
    });

  return {
    sync() { if (active && !active.current()) active.close(null); },
    dispose() { active?.close(null); },
    async prepare(input: NonNullable<ReturnType<typeof taskDeadlineReviewInput>>, current: () => boolean):
    Promise<TaskDeadlineApplyRequest | null | undefined> {
      if (!callers) return undefined;
      const { request, task_patch } = input;
      let review: TaskDeadlineReview;
      try { review = await callers.review(request); }
      catch (error) {
        const failure = classifyRpcError(error);
        if (failure.code === 'unknown_method' || failure.code === 'method_not_found') return undefined;
        throw new Error(failure.copy);
      }
      if (!current()) return null;
      const moves = review.dependents.length
        ? await chooseMoves({ ...review, task_title: task_patch.title ?? review.task_title }, request, current)
        : [];
      return moves === null ? null : { ...request, task_patch, revision: review.revision, moves };
    },
  };
};

const STYLES = `
.task-deadline-review { width:min(36rem,calc(100vw - 24px)); box-sizing:border-box; overflow:hidden; padding:0;
  border:1px solid var(--border); border-radius:12px; background:var(--surface); color:var(--fg); }
.task-deadline-review::backdrop { background:#0006; }
.task-deadline-review form { display:grid; grid-template-rows:auto minmax(0,1fr) auto; max-height:calc(100dvh - 32px); }
.task-deadline-review header,.task-deadline-review footer { padding:12px 16px; }
.task-deadline-review h2 { margin:0; font-size:1.2rem; }
.task-deadline-review-body { padding:0 16px 12px; overflow:auto; overscroll-behavior:contain; overflow-wrap:anywhere; }
.task-deadline-review-columns { display:none; }
.task-deadline-review p { margin:4px 0 10px; }
.task-deadline-review ul { list-style:none; margin:0; padding:0; }
.task-deadline-review li { padding:12px 0; border-top:1px solid var(--border); }
.task-deadline-review label { display:flex; align-items:center; flex-wrap:wrap; column-gap:8px; }
.task-deadline-review-select { min-height:32px; }
.task-deadline-review input:not([type=checkbox]),.task-deadline-review button { min-height:36px; max-width:100%; box-sizing:border-box;
  font:inherit; background:var(--surface); color:inherit; padding:6px 10px; border:1px solid var(--border); border-radius:6px; }
.task-deadline-review input:disabled { color:var(--fg-muted); }
.task-deadline-review footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; border-top:1px solid var(--border); }
.task-deadline-review button[type=submit] { background:var(--brand); color:var(--fg-on-brand,#fff); }
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  .task-deadline-review { width:min(64rem,calc(100vw - 48px)); }
  .task-deadline-review-body { display:flex; flex-direction:column; min-height:0; padding-bottom:0; overflow:hidden; }
  .task-deadline-review-scope {
    flex:none; padding:8px 12px; border:1px solid var(--border); border-radius:8px; background:var(--surface-sunk);
  }
  .task-deadline-review-scope p { margin:0; }
  .task-deadline-review-scope p+p { margin-top:4px; color:var(--fg-muted); font-size:.875rem; }
  .task-deadline-review-list {
    --task-deadline-review-columns:minmax(0,1.25fr) minmax(0,1fr) 17rem;
    min-height:0; padding-bottom:8px; overflow:auto; overscroll-behavior:contain; scroll-padding-block-start:2rem;
  }
  .task-deadline-review-columns,.task-deadline-review li {
    display:grid; grid-template-columns:var(--task-deadline-review-columns); align-items:center; gap:12px;
  }
  .task-deadline-review-columns {
    position:sticky; top:0; z-index:1; padding:7px 0; background:var(--surface);
    font-size:.8125rem; font-weight:600; color:var(--fg-muted);
  }
  .task-deadline-review li { padding:6px 0; }
  .task-deadline-review li p { min-width:0; margin:0; font-variant-numeric:tabular-nums; }
  .task-deadline-review .task-deadline-review-select { min-width:0; flex-wrap:nowrap; }
  .task-deadline-review-select input { flex:none; }
  .task-deadline-review .task-deadline-review-proposed { display:block; min-width:0; }
  .task-deadline-review-proposed input { width:100%; min-width:0; }
  .task-deadline-review-date-label {
    position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
}
`;
