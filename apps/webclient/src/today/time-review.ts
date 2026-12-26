import type { TaskTimeChangeRequest, TaskTimeReviewPage, TaskTimeReviewRequest, TaskTimeReviewTimer } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { openTaskTimeEntry, taskTimeElapsedLabel, type TaskTimeCallers } from '../data/task-time.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';

export const TODAY_TIME_REVIEW_ACTION = 'today-time-review';
export const TODAY_TIME_REVIEW_RETRY = 'today-time-review-retry';

export interface TodayTimeReviewCallers extends TaskTimeCallers {
  pending(input: TaskTimeReviewRequest): Promise<TaskTimeReviewPage>;
}

const renderTimer = (timer: TaskTimeReviewTimer, available: boolean) => `
  <li data-review-timer="${e(timer.timer_id)}">
    <strong>${e(timer.task_title || 'Untitled task')}</strong>${timer.task_done ? ' · Completed' : ''}
    <div><time datetime="${new Date(timer.started_at).toISOString()}">${e(formatClientDateTime(timer.started_at))}</time>
      · ${taskTimeElapsedLabel(timer.stopped_at - timer.started_at)} elapsed</div>
    ${available ? '<button type="button" data-review-timer-action="save">Review time</button>' : ''}
    <button type="button" data-review-timer-action="discard">Discard timer</button>
  </li>`;

export const createTodayTimeReview = (opts: {
  doc: Document;
  callers?: TodayTimeReviewCallers;
  changed(): void;
  restoreFocus(): void;
}) => {
  const { doc, callers } = opts;
  let count = 0;
  let error: string | undefined;
  let generation = 0;
  let disposed = false;
  let writing = false;
  let dialogLifetime: AbortController | undefined;

  const read = async (input: TaskTimeReviewRequest) => {
    const page = await callers!.pending(input);
    if (!Array.isArray(page?.timers) || typeof page.available !== 'boolean'
      || !Number.isSafeInteger(page.count) || page.count < page.timers.length) {
      throw new Error('The list of stopped timers could not be confirmed. Try again.');
    }
    return page;
  };
  const accept = (page: TaskTimeReviewPage) => {
    count = page.count;
    error = undefined;
    opts.changed();
  };
  const load = async () => {
    if (!callers || disposed || dialogLifetime) return;
    const request = ++generation;
    try {
      const page = await read({});
      if (!disposed && request === generation) accept(page);
    } catch (cause) {
      if (disposed || request !== generation) return;
      const code = classifyRpcError(cause).code;
      count = 0;
      error = code === 'unknown_method' || code === 'not_configured' ? undefined : humanizeRpcError(cause);
      opts.changed();
    }
  };

  const open = async () => {
    if (!callers || disposed || dialogLifetime) return;
    ++generation;
    const controller = new AbortController();
    dialogLifetime = controller;
    const ui = createFilePickerDialog<never>(doc, 'Time to review', controller.signal);
    ui.cancel.textContent = 'Close';
    const status = doc.createElement('p'); status.setAttribute('role', 'status');
    const failure = doc.createElement('p'); failure.setAttribute('role', 'alert'); failure.hidden = true;
    const hint = doc.createElement('p'); hint.textContent = 'Install or update Billable Hours to save time.'; hint.hidden = true;
    const list = doc.createElement('ul'); list.className = 'file-options'; list.style.cssText = 'list-style:none;padding:0';
    list.setAttribute('aria-label', 'Stopped timers');
    const more = doc.createElement('button'); more.type = 'button'; more.textContent = 'Show more timers'; more.hidden = true;
    const retry = doc.createElement('button'); retry.type = 'button'; retry.textContent = 'Refresh timers'; retry.hidden = true;
    ui.body.append(status, failure, hint, list, more, retry);

    let timers: TaskTimeReviewTimer[] = [];
    let cursor: TaskTimeReviewPage['next_cursor'];
    let available = false;
    let loading = false;
    let settling = false;
    const paint = (focusIndex?: number) => {
      list.innerHTML = timers.map(timer => renderTimer(timer, available)).join('');
      hint.hidden = available || timers.length === 0;
      more.hidden = !cursor;
      status.textContent = count ? `${count} stopped ${count === 1 ? 'timer' : 'timers'}` : 'No stopped timers to review.';
      if (focusIndex !== undefined) {
        const row = list.children.item(Math.min(focusIndex, timers.length - 1));
        (row?.querySelector<HTMLElement>('button') ?? (cursor ? more : ui.cancel)).focus();
      }
    };
    const loadPage = async (append = false, trigger?: HTMLButtonElement) => {
      if (loading || settling || append && !cursor) return;
      loading = true;
      failure.hidden = retry.hidden = true;
      status.textContent = 'Loading stopped timers…';
      try {
        let page = await read(append && cursor ? { cursor } : {});
        if (!ui.alive()) return;
        const extendsList = append && page.count >= timers.length + page.timers.length;
        if (append && !extendsList) {
          page = await read({});
          if (!ui.alive()) return;
        }
        const start = extendsList ? timers.length : 0;
        timers = extendsList ? timers.concat(page.timers) : page.timers;
        cursor = page.next_cursor;
        available = page.available;
        accept(page);
        paint(trigger && (doc.activeElement === trigger || doc.activeElement === doc.body) ? start : undefined);
      } catch (cause) {
        if (!ui.alive()) return;
        status.textContent = '';
        failure.textContent = humanizeRpcError(cause);
        failure.hidden = retry.hidden = false;
        if (trigger && (doc.activeElement === trigger || doc.activeElement === doc.body)) retry.focus();
      } finally {
        loading = false;
      }
    };
    const change = async (input: TaskTimeChangeRequest) => {
      writing = true;
      try { return await callers.change(input); }
      finally { writing = false; }
    };
    const settle = async (button: HTMLButtonElement, timer: TaskTimeReviewTimer) => {
      const discard = button.dataset.reviewTimerAction === 'discard';
      if (discard && !doc.defaultView?.confirm('Discard this stopped timer?')) return;
      const ref = { task_id: timer.task_id, task_created_at: timer.task_created_at };
      settling = ui.cancel.disabled = true;
      button.focus({ preventScroll: true });
      failure.hidden = retry.hidden = true;
      try {
        const result = discard
          ? await change({ ...ref, timer_id: timer.timer_id, action: 'discard' })
          : await openTaskTimeEntry(doc, { ref, title: timer.task_title, timer, calls: callers, signal: ui.signal, save: change });
        if (!ui.alive() || !result) return;
        const index = timers.indexOf(timer);
        timers = timers.filter(row => row !== timer);
        available = result.available;
        count = Math.max(count - 1, timers.length);
        ui.cancel.disabled = false;
        paint(index);
        opts.changed();
      } catch (cause) {
        if (!ui.alive()) return;
        failure.textContent = humanizeRpcError(cause);
        failure.hidden = retry.hidden = false;
        retry.focus();
      } finally {
        settling = ui.cancel.disabled = false;
      }
    };
    list.addEventListener('click', event => {
      if (loading || settling) return;
      const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-review-timer-action]');
      const id = button?.closest<HTMLElement>('[data-review-timer]')?.dataset.reviewTimer;
      const timer = timers.find(row => row.timer_id === id);
      if (button && timer) void settle(button, timer);
    });
    more.addEventListener('click', () => { more.focus({ preventScroll: true }); void loadPage(true, more); });
    retry.addEventListener('click', () => { retry.focus({ preventScroll: true }); void loadPage(false, retry); });
    ui.show();
    void loadPage();
    await ui.result;
    dialogLifetime = undefined;
    if (disposed) return;
    opts.restoreFocus();
    void load();
  };

  return {
    load, open,
    canClaimEmpty: () => count === 0 && error === undefined,
    writing: () => writing,
    render(actionAttr: string): string {
      if (error) return `<p class="today-notice" role="status">${e(error)}
        <button type="button" class="today-action" ${actionAttr}="${TODAY_TIME_REVIEW_RETRY}">Retry time review</button></p>`;
      if (!count) return '';
      return `<button type="button" class="today-action" ${actionAttr}="${TODAY_TIME_REVIEW_ACTION}" aria-haspopup="dialog">
        Time to review · ${count}</button>`;
    },
    dispose() { disposed = true; dialogLifetime?.abort(); },
  };
};
