import {
  DAY_MS, isAssetDate, localDayAsDateOnly, RECUED_BUILTIN_SOURCE_ID,
  type Project, type ProjectTimeReadRequest, type ProjectTimeRequest, type ProjectTimeView,
  type WorkEntityGetRpcRequest, type WorkEntityGetRpcResponse,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { formatLoggedMinutes as formatMinutes } from '@recued/ui-shared/work-entity-page';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import { PROJECT_TIME_DIALOG_STYLES } from './project-time-dialog-styles.js';

export type ProjectTimeCaller = (args: ProjectTimeReadRequest) => Promise<ProjectTimeView>;
const dateValue = (day: number) => new Date(day).toISOString().slice(0, 10);

export const projectTimeHours = (minutes: number): string => {
  const hours = Math.floor(minutes / 60), remainder = minutes % 60;
  return remainder ? `${hours}:${String(remainder).padStart(2, '0')}` : String(hours);
};

export const parseProjectTimeHours = (value: string): number | null => {
  const match = /^(\d+)(?::([0-5]\d))?$/u.exec(value);
  const minutes = match ? Number(match[1]) * 60 + Number(match[2] ?? 0) : NaN;
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : null;
};

type DateRange = Pick<ProjectTimeRequest, 'from' | 'through'>;

const feedbackMarkup = `<div class="project-time-feedback">
  <p role="status" hidden></p><p role="alert" hidden></p>
</div>`;

const amountCell = (label: string, minutes: number) => `<td role="cell">
  <span class="project-time-metric-label" aria-hidden="true">${label}</span>${e(formatMinutes(minutes))}
</td>`;

export const openProjectTimeDialog = (
  doc: Document,
  project: Pick<Project, 'id' | 'title' | 'created_at'>,
  opts: {
    read: ProjectTimeCaller;
    get: (args: WorkEntityGetRpcRequest) => Promise<WorkEntityGetRpcResponse>;
    now: number;
    signal: AbortSignal;
  },
): Promise<WorkEntityGetRpcResponse | null> => {
  const ui = createFilePickerDialog<WorkEntityGetRpcResponse>(doc, 'Logged time', opts.signal);
  ui.dialog.classList.add('project-time-dialog');
  const style = doc.createElement('style');
  style.textContent = PROJECT_TIME_DIALOG_STYLES;
  ui.dialog.append(style);
  ui.body.innerHTML = `
    <header class="project-time-header">
      <h3>${e(project.title)}</h3>
      <form class="project-time-dates">
        <fieldset aria-label="Report dates">
          <label>From <input name="from" type="date" required></label>
          <label>Through <input name="through" type="date" required></label>
          <button type="submit">Apply dates</button>
        </fieldset>
        ${feedbackMarkup}
      </form>
    </header>
    <section class="project-time-summary" aria-label="Applied report" hidden></section>
    <div class="project-time-report" role="region" aria-label="Task time rows" tabindex="0"></div>`;
  ui.actions.innerHTML = `<div class="project-time-footer" role="group" aria-label="Report pages">
    <div class="project-time-page-context">
      <p role="status" data-project-time-page-summary hidden></p>
      ${feedbackMarkup}
    </div>
    <div class="project-time-page-actions">
      <div class="project-time-page-buttons" hidden>
        <button type="button" data-project-time-previous>Previous tasks</button>
        <button type="button" data-project-time-next>Next tasks</button>
      </div>
    </div>
  </div>`;
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => ui.dialog.querySelector<T>(selector)!;
  const day = localDayAsDateOnly(opts.now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const form = get<HTMLFormElement>('.project-time-dates');
  const dateFields = get<HTMLFieldSetElement>('.project-time-dates fieldset');
  const from = get<HTMLInputElement>('input[name="from"]');
  const through = get<HTMLInputElement>('input[name="through"]');
  from.value = dateValue(day - 29 * DAY_MS);
  through.value = dateValue(day);
  const apply = get<HTMLButtonElement>('.project-time-dates button');
  const dateFeedback = get('.project-time-dates .project-time-feedback');
  const summary = get('.project-time-summary');
  const report = get('.project-time-report');
  const pageFeedback = get('.project-time-page-context .project-time-feedback');
  const pageSummary = get('[data-project-time-page-summary]');
  const previous = get<HTMLButtonElement>('[data-project-time-previous]');
  const next = get<HTMLButtonElement>('[data-project-time-next]');
  const pageButtons = get('.project-time-page-buttons');
  ui.cancel.textContent = 'Close';
  get('.project-time-page-actions').append(ui.cancel);

  let busy = false;
  let applied: { range: DateRange; view: ProjectTimeView } | undefined;

  const setBusy = (value: boolean) => {
    busy = value;
    dateFields.disabled = value;
    previous.disabled = value || applied?.view.previous_offset === undefined;
    next.disabled = value || applied?.view.next_offset === undefined;
    for (const button of report.querySelectorAll('button')) button.disabled = value;
  };
  const setNotice = (node: HTMLElement, message = '') => {
    node.hidden = !message;
    node.textContent = message;
  };
  const status = (feedback: HTMLElement) => feedback.querySelector<HTMLElement>('[role="status"]')!;
  const alert = (feedback: HTMLElement) => feedback.querySelector<HTMLElement>('[role="alert"]')!;
  const restoreFocus = (origin: HTMLElement | undefined, fallback: HTMLElement, scroll = false) => {
    if (doc.activeElement !== doc.body && doc.activeElement !== ui.dialog && doc.activeElement !== origin) return;
    const target = origin?.isConnected && !origin.matches(':disabled') ? origin : fallback;
    target.focus({ preventScroll: true });
    if (scroll) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const showReport = ({ view, range }: NonNullable<typeof applied>) => {
    const inferred = view.current_assignment_minutes ?? view.total_minutes;
    summary.innerHTML = `
      <div>
        <p class="project-time-applied">Time logged from <time datetime="${e(range.from)}">${e(range.from)}</time>
          through <time datetime="${e(range.through)}">${e(range.through)}</time>.</p>
        ${inferred > 0 ? `<p class="project-time-attribution">${e(formatMinutes(inferred))} uses current task assignments.</p>` : ''}
      </div>
      <dl aria-label="Time totals">
        <div><dt>Total</dt><dd>${e(formatMinutes(view.total_minutes))}</dd></div>
        <div><dt>Billable</dt><dd>${e(formatMinutes(view.billable_minutes))}</dd></div>
        <div><dt>Non-billable</dt><dd>${e(formatMinutes(view.non_billable_minutes))}</dd></div>
      </dl>`;
    summary.hidden = false;
    report.innerHTML = view.tasks.length ? `
      <table role="table" aria-label="Logged time by task">
        <colgroup><col><col><col><col></colgroup>
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Task</th><th role="columnheader" scope="col">Total</th>
          <th role="columnheader" scope="col">Billable</th><th role="columnheader" scope="col">Non-billable</th></tr></thead>
        <tbody role="rowgroup">${view.tasks.map(task => `<tr role="row">
          <th role="rowheader" scope="row">${task.task_unavailable ? e(task.title || 'Untitled task')
            : `<button class="project-time-task-link" type="button" data-project-time-task="${e(task.task_id)}"
                data-project-time-created-at="${e(String(task.task_created_at))}">${e(task.title || 'Untitled task')}</button>`}
            ${task.done || task.current_assignment_minutes !== undefined ? `<div class="project-time-task-meta">
              ${task.done ? '<small>Completed</small>' : ''}
              ${task.current_assignment_minutes !== undefined
                ? `<small>${e(formatMinutes(task.current_assignment_minutes))} uses current assignment</small>` : ''}
            </div>` : ''}
            ${!task.task_unavailable ? `<div class="project-time-task-notice" data-project-time-task-notice hidden>
              ${feedbackMarkup}<button type="button" data-project-time-refresh hidden>Refresh report</button>
            </div>` : ''}</th>
          ${amountCell('Total', task.total_minutes)}
          ${amountCell('Billable', task.billable_minutes)}
          ${amountCell('Non-billable', task.non_billable_minutes)}
        </tr>`).join('')}</tbody>
      </table>` : `<p>${view.task_count ? 'There are no tasks on this page.' : 'No time was saved for these dates.'}</p>`;
    pageButtons.hidden = view.previous_offset === undefined && view.next_offset === undefined;
    setNotice(pageSummary, view.tasks.length
      ? `Showing tasks ${view.offset + 1}–${view.offset + view.tasks.length} of ${view.task_count}.` : '');
  };

  async function load(range: DateRange, offset: number, feedback: HTMLElement, origin?: HTMLElement, row?: HTMLTableRowElement) {
    if (busy || !ui.alive()) return;
    if (!isAssetDate(range.from) || !isAssetDate(range.through) || range.from > range.through) {
      setNotice(alert(feedback), 'Choose a start date on or before the end date.');
      return;
    }
    setNotice(alert(dateFeedback));
    setNotice(alert(pageFeedback));
    setNotice(alert(feedback));
    setNotice(status(feedback), 'Reading logged time…');
    setBusy(true);
    let fallback: HTMLElement = apply;
    try {
      const view = await opts.read({ project_id: project.id, project_created_at: project.created_at, ...range, offset });
      if (!ui.alive()) return;
      const scroll = doc.defaultView?.getComputedStyle(ui.body).overflowY === 'auto' ? ui.body : report;
      const position = row ? scroll.scrollTop : 0;
      const index = row?.sectionRowIndex;
      const previousTask = row?.querySelector<HTMLButtonElement>('[data-project-time-task]')?.dataset;
      applied = { range, view };
      showReport(applied);
      scroll.scrollTop = position;
      if (scroll === ui.body && feedback === pageFeedback) report.scrollIntoView({ block: 'start' });
      if (index !== undefined) {
        const refreshed = report.querySelector<HTMLTableSectionElement>('tbody');
        const taskButtons = report.querySelectorAll<HTMLButtonElement>('[data-project-time-task]');
        const sameTask = [...taskButtons].find(button => button.dataset.projectTimeTask === previousTask?.projectTimeTask
          && button.dataset.projectTimeCreatedAt === previousTask?.projectTimeCreatedAt);
        fallback = sameTask ?? refreshed?.rows.item(Math.min(index, refreshed.rows.length - 1))
          ?.querySelector<HTMLButtonElement>('[data-project-time-task]') ?? report;
      } else if (feedback === pageFeedback) {
        fallback = applied.view.previous_offset !== undefined ? previous : applied.view.next_offset !== undefined ? next : report;
      }
    } catch (cause) {
      if (ui.alive()) setNotice(alert(feedback), humanizeRpcError(cause));
    } finally {
      if (ui.alive()) {
        setNotice(status(feedback));
        setBusy(false);
        restoreFocus(origin, fallback, !!row);
      }
    }
  }

  const openTask = async (button: HTMLButtonElement) => {
    const task = applied?.view.tasks.find(row => row.task_id === button.dataset.projectTimeTask
      && String(row.task_created_at) === button.dataset.projectTimeCreatedAt);
    if (!task || busy || !ui.alive()) return;
    const previousNotice = report.querySelector<HTMLElement>('[data-project-time-task-notice]:not([hidden])');
    if (previousNotice) previousNotice.hidden = true;
    setNotice(alert(dateFeedback));
    setNotice(alert(pageFeedback));
    const notice = button.closest('th')!.querySelector<HTMLElement>('[data-project-time-task-notice]')!;
    const refresh = notice.querySelector<HTMLButtonElement>('[data-project-time-refresh]')!;
    notice.hidden = false;
    refresh.hidden = true;
    setNotice(alert(notice));
    setNotice(status(notice), 'Opening task…');
    setBusy(true);
    let focus: HTMLElement = button;
    try {
      const response = await opts.get({ kind: 'task', id: task.task_id });
      if (!ui.alive()) return;
      const entity = response.entity;
      if (entity?._kind !== 'task' || entity.id !== task.task_id || entity.created_at !== task.task_created_at
        || (!task.recorded_for_project && entity.parent_project_id !== project.id) || entity.source_id !== RECUED_BUILTIN_SOURCE_ID('task')
        || entity.deleted_at != null || entity.sync_state !== 'live') {
        setNotice(alert(notice), 'This task changed. Refresh the report to see the latest task list.');
        refresh.hidden = false;
        focus = refresh;
        return;
      }
      ui.close(response);
    } catch (cause) {
      if (ui.alive()) setNotice(alert(notice), humanizeRpcError(cause));
    } finally {
      if (ui.alive()) {
        setNotice(status(notice));
        setBusy(false);
        if (doc.activeElement === button && focus !== button) {
          focus.focus({ preventScroll: true });
          focus.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        } else {
          restoreFocus(undefined, focus, true);
        }
      }
    }
  };

  report.addEventListener('click', event => {
    const target = event.target as Element;
    const task = target.closest<HTMLButtonElement>('[data-project-time-task]');
    if (task) {
      task.focus({ preventScroll: true });
      void openTask(task);
      return;
    }
    const refresh = target.closest<HTMLButtonElement>('[data-project-time-refresh]');
    const row = refresh?.closest('tr');
    if (refresh && row && applied) {
      refresh.focus({ preventScroll: true });
      void load(applied.range, applied.view.offset, row.querySelector<HTMLElement>('[data-project-time-task-notice]')!, refresh, row);
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    void load({ from: from.value, through: through.value }, 0, dateFeedback, apply);
  });
  previous.addEventListener('click', () => {
    if (applied?.view.previous_offset !== undefined) void load(applied.range, applied.view.previous_offset, pageFeedback, previous);
  });
  next.addEventListener('click', () => {
    if (applied?.view.next_offset !== undefined) void load(applied.range, applied.view.next_offset, pageFeedback, next);
  });

  ui.show();
  void load({ from: from.value, through: through.value }, 0, dateFeedback, from);
  return ui.result;
};
