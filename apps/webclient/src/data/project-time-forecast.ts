import {
  RECUED_BUILTIN_SOURCE_ID, type Project, type ProjectForecastTask, type ProjectTimeEstimate, type ProjectTimeEstimateRequest,
  type ProjectTimeForecast, type ProjectTimeView, type WorkEntityGetRpcRequest, type WorkEntityGetRpcResponse,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { formatLoggedMinutes, formatProjectForecast } from '@recued/ui-shared/work-entity-page';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { parseProjectTimeHours, projectTimeHours, type ProjectTimeCaller } from './project-time-dialog.js';

export type ProjectTimeEstimateCaller = (args: ProjectTimeEstimateRequest) => Promise<ProjectTimeEstimate>;

export const openProjectForecastDialog = (
  doc: Document,
  project: Pick<Project, 'id' | 'created_at' | 'title'>,
  opts: {
    read: ProjectTimeCaller;
    get: (args: WorkEntityGetRpcRequest) => Promise<WorkEntityGetRpcResponse>;
    estimate: ProjectTimeEstimateCaller;
    signal: AbortSignal;
    updated: (result: ProjectTimeView) => void;
  },
) => {
  const ui = createFilePickerDialog<WorkEntityGetRpcResponse>(doc, 'Review forecast', opts.signal);
  ui.body.parentElement!.setAttribute('data-project-forecast', '');
  const title = doc.createElement('p');
  title.className = 'project-forecast-title';
  title.textContent = project.title;
  const summary = doc.createElement('div');
  summary.className = 'project-forecast-overview';
  summary.hidden = true;
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  const feedback = doc.createElement('div');
  feedback.className = 'project-forecast-feedback';
  feedback.append(status, error);
  const report = doc.createElement('div');
  report.className = 'project-forecast-report';
  const refresh = doc.createElement('button');
  refresh.type = 'button';
  refresh.textContent = 'Refresh forecast';
  ui.actions.append(refresh);
  const address = { project_id: project.id, project_created_at: project.created_at };
  let shown: ProjectTimeView | undefined;
  let offset = 0;
  let editing: number | null = null;
  let busy = false;
  let refreshQueued = false;
  let stale = false;

  const controls = (): void => {
    ui.body.setAttribute('aria-busy', String(busy));
    refresh.disabled = busy || editing !== null;
    for (const control of report.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input')) {
      control.disabled = busy || control.hasAttribute('data-forecast-blocked');
    }
  };
  const rowTitle = (row: ProjectForecastTask) => row.title || 'Untitled task';
  const paintSummary = (view: ProjectTimeView, forecast: ProjectTimeForecast): void => {
    const gaps = [
      forecast.needs_estimate ? `${forecast.needs_estimate} ${forecast.needs_estimate === 1 ? 'task needs' : 'tasks need'} an estimate` : '',
      forecast.needs_reestimate ? `${forecast.needs_reestimate} ${forecast.needs_reestimate === 1 ? 'task needs' : 'tasks need'} a new estimate` : '',
      forecast.connected_tasks ? `${forecast.connected_tasks} ${forecast.connected_tasks === 1 ? 'task' : 'tasks'} from connected sources` : '',
    ].filter(Boolean);
    summary.innerHTML = `<p data-project-forecast-summary><strong>${e(formatProjectForecast(forecast))}</strong></p>
      <dl>
        <div><dt>Budget</dt><dd>${e(formatLoggedMinutes(forecast.budget_minutes))}</dd></div>
        <div><dt>Logged</dt><dd>${e(formatLoggedMinutes(view.total_minutes))}</dd></div>
        <div><dt>${forecast.complete ? 'Work left' : 'Estimated work left'}</dt><dd>${e(formatLoggedMinutes(forecast.remaining_minutes))}</dd></div>
      </dl>
      ${gaps.length ? `<p class="project-forecast-gaps">${e(gaps.join(' · '))}</p>` : ''}
      ${view.current_assignment_minutes ? `<p class="project-forecast-note">${e(formatLoggedMinutes(view.current_assignment_minutes))} uses current task assignments.</p>` : ''}`;
    summary.hidden = false;
  };
  const paint = (newPage = false): void => {
    const page = shown?.forecast?.page;
    if (!page) return;
    const taskScroll = newPage ? 0 : report.scrollTop;
    const bodyScroll = newPage ? 0 : ui.body.scrollTop;
    report.innerHTML = `${page.tasks.length ? `
      <div class="project-forecast-columns" aria-hidden="true">
        <span>Task</span><span>Logged</span><span>Work left</span><span>Estimate</span>
      </div>
      <ul class="project-forecast-list" role="list" aria-label="Open Recued tasks">${page.tasks.map((row, index) => {
        const needsEstimate = row.estimate.estimated_minutes === null;
        const breakdown = needsEstimate ? 'Needs estimate' : 'Needs re-estimate';
        const open = `<button type="button" data-forecast-open="${index}"${editing !== null ? ' data-forecast-blocked' : ''}>${e(rowTitle(row))}</button>`;
        const estimateAction = needsEstimate ? 'Add estimate' : 'Edit estimate';
        return `<li class="project-forecast-row">${open}
          <span>${e(formatLoggedMinutes(row.logged_minutes))}<span class="project-forecast-time-context"> logged</span></span>
          ${needsEstimate || row.remaining_minutes === undefined ? `<span class="project-forecast-gap">${breakdown}</span>`
            : `<span>${e(formatLoggedMinutes(row.remaining_minutes))}<span class="project-forecast-time-context"> left</span></span>`}
          ${editing === index ? `<form data-forecast-edit="${index}">
            <div class="project-forecast-editor">
              <label>Estimate (hours)<input name="hours" type="text" maxlength="18" value="${e(row.estimate.estimated_minutes === null ? '' : projectTimeHours(row.estimate.estimated_minutes))}"
                aria-describedby="project-forecast-estimate-help project-forecast-estimate-error"></label>
              <div class="project-forecast-editor-actions">
                <button type="submit">Save estimate</button>
                <button type="button" data-forecast-cancel>Cancel edit</button>
              </div>
            </div>
            <p id="project-forecast-estimate-error" role="alert"></p>
            <p id="project-forecast-estimate-help">Enter total time for this task on this project in hours or hours:minutes. Clear the field to remove an estimate.</p>
          </form>` : `<button type="button" data-forecast-edit-row="${index}"${needsEstimate ? ' data-forecast-add' : ''}${editing !== null || stale ? ' data-forecast-blocked' : ''}
            aria-label="${e(estimateAction + ' for ' + rowTitle(row))}">${estimateAction}</button>`}
        </li>`;
      }).join('')}</ul>` : `<p>${page.task_count ? 'This page has no open tasks.' : 'No open Recued tasks.'}</p>`}
      ${page.previous_offset !== undefined || page.next_offset !== undefined ? `<div class="project-forecast-pager">
        <button type="button" data-forecast-previous${page.previous_offset === undefined || editing !== null ? ' data-forecast-blocked' : ''}>Previous tasks</button>
        <button type="button" data-forecast-next${page.next_offset === undefined || editing !== null ? ' data-forecast-blocked' : ''}>Next tasks</button>
      </div>` : ''}`;
    report.scrollTop = taskScroll;
    ui.body.scrollTop = bodyScroll;
    controls();
  };

  const showEstimateError = (input: HTMLInputElement, message: string, invalid = false): void => {
    const alert = input.form?.querySelector<HTMLElement>('[role=alert]');
    if (!alert) return;
    if (invalid) input.setAttribute('aria-invalid', 'true');
    alert.textContent = message;
    input.form?.scrollIntoView({ block: 'nearest' });
    input.focus();
    alert.scrollIntoView({ block: 'nearest' });
  };

  const run = async (action: () => Promise<void>, writing = false): Promise<void> => {
    if (busy || !ui.alive()) return;
    busy = true;
    ui.cancel.disabled = writing;
    error.hidden = true;
    controls();
    let estimateError: string | undefined;
    try { await action(); }
    catch (cause) {
      if (ui.alive()) {
        status.textContent = '';
        const failure = classifyRpcError(cause);
        if (writing && editing !== null && failure.code !== 'resource_changed') {
          estimateError = failure.copy;
        } else {
          if (writing && editing !== null) {
            editing = null;
            stale = true;
            paint();
          }
          error.textContent = failure.copy;
          error.hidden = false;
          if (writing) error.focus({ preventScroll: true });
        }
      }
    } finally {
      busy = false;
      if (ui.alive()) {
        ui.cancel.disabled = false;
        controls();
        if (estimateError !== undefined) {
          const input = report.querySelector<HTMLInputElement>('[name="hours"]');
          if (input) showEstimateError(input, estimateError);
        }
        if (refreshQueued && editing === null) refreshPage();
      }
    }
  };
  const read = async (at: number): Promise<void> => {
    try {
      const result = await opts.read({ ...address, scope: 'lifetime', forecast_offset: at });
      if (!ui.alive()) return;
      const forecast = result.forecast;
      if (!forecast?.page) throw new Error('Open a project with a time budget to review its forecast.');
      const newPage = at !== offset;
      shown = result;
      offset = at;
      stale = false;
      opts.updated(result);
      paintSummary(result, forecast);
      paint(newPage);
    } catch (cause) {
      stale = true;
      if (ui.alive() && editing === null) paint();
      throw cause;
    }
  };
  const load = (at: number, quiet = false) => {
    const newPage = at !== offset;
    void run(async () => {
      if (!quiet) status.textContent = 'Reading forecast…';
      await read(at);
      if (ui.alive() && !quiet) status.textContent = '';
    }).then(() => {
      if (newPage && ui.alive() && !busy && !stale && offset === at) {
        report.querySelector<HTMLButtonElement>('[data-forecast-open]')?.focus();
      }
    });
  };
  const refreshPage = (): void => {
    if (!ui.alive()) return;
    refreshQueued = busy || editing !== null;
    if (!refreshQueued) load(offset, true);
  };

  report.addEventListener('click', event => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button');
    const page = shown?.forecast?.page;
    if (!button || !page || busy || button.disabled) return;
    if (button.hasAttribute('data-forecast-cancel')) {
      const previous = editing;
      editing = null;
      paint();
      report.querySelector<HTMLElement>(`[data-forecast-edit-row="${previous}"]`)?.focus();
      if (refreshQueued) refreshPage();
    } else if (button.dataset.forecastEditRow !== undefined) {
      editing = Number(button.dataset.forecastEditRow);
      status.textContent = '';
      paint();
      const input = report.querySelector<HTMLInputElement>('[name="hours"]');
      input?.form?.scrollIntoView({ block: 'nearest' });
      input?.focus();
    } else if (button.dataset.forecastOpen !== undefined) {
      const row = page.tasks[Number(button.dataset.forecastOpen)];
      if (!row) return;
      void run(async () => {
        const response = await opts.get({ kind: 'task', id: row.task_id });
        if (!ui.alive()) return;
        const task = response.entity;
        if (task?._kind !== 'task' || task.id !== row.task_id || task.created_at !== row.task_created_at
          || task.parent_project_id !== project.id || task.source_id !== RECUED_BUILTIN_SOURCE_ID('task')
          || task.deleted_at != null || task.sync_state !== 'live') {
          throw new Error('The task changed. Refresh the forecast to review current project tasks.');
        }
        ui.close(response);
      });
    } else if (button.hasAttribute('data-forecast-previous') && page.previous_offset !== undefined) {
      load(page.previous_offset);
    } else if (button.hasAttribute('data-forecast-next') && page.next_offset !== undefined) {
      load(page.next_offset);
    }
  });

  report.addEventListener('submit', event => {
    event.preventDefault();
    const editor = (event.target as HTMLElement).closest<HTMLFormElement>('[data-forecast-edit]');
    const row = editing === null ? undefined : shown?.forecast?.page?.tasks[editing];
    const input = editor?.querySelector<HTMLInputElement>('[name="hours"]');
    if (!row || !input || busy || stale) return;
    const value = input.value.trim();
    const estimated_minutes = value ? parseProjectTimeHours(value) : null;
    if (value && estimated_minutes === null) {
      showEstimateError(input, 'Enter a positive estimate in hours or hours:minutes.', true);
      return;
    }
    input.removeAttribute('aria-invalid');
    const inlineError = editor?.querySelector('[role=alert]');
    if (inlineError) inlineError.textContent = '';
    void run(async () => {
      await opts.estimate({ ...address, task_id: row.task_id, task_created_at: row.task_created_at,
        expected_revision: row.estimate.revision, estimated_minutes });
      if (!ui.alive()) return;
      editing = null;
      status.textContent = 'Estimate saved.';
      try { await read(offset); }
      catch (cause) { throw new Error('Estimate saved. ' + humanizeRpcError(cause)); }
    }, true).then(() => {
      if (!ui.alive() || editing !== null || stale) return;
      const index = shown?.forecast?.page?.tasks.findIndex(item => item.task_id === row.task_id && item.task_created_at === row.task_created_at);
      if (index !== undefined && index >= 0) report.querySelector<HTMLElement>(`[data-forecast-edit-row="${index}"]`)?.focus();
    });
  });

  refresh.addEventListener('click', () => load(offset));
  const style = doc.createElement('style');
  style.textContent = forecastStyles;
  ui.body.before(style);
  ui.body.append(title, summary, report);
  ui.actions.before(feedback);
  ui.cancel.textContent = 'Close';
  ui.show();
  load(offset);
  return { result: ui.result, refreshForecast: refreshPage };
};

const forecastStyles = `
dialog[data-project-forecast] {
  width:min(520px,calc(100vw - 24px)); max-height:calc(100dvh - 24px); padding:16px;
}
[data-project-forecast] > h2 { margin:0 0 3px; }
[data-project-forecast] .file-picker-body { display:flex; flex-direction:column; overflow:hidden; }
.project-forecast-title {
  flex:none; margin:0 0 12px; color:var(--fg-muted); overflow:hidden;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2;
}
.project-forecast-overview {
  flex:none; margin-block-end:8px; padding:10px 12px; border:1px solid var(--border); border-radius:8px;
  background:var(--surface-sunk);
}
.project-forecast-overview p { margin:0; }
.project-forecast-overview dl {
  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.45fr);
  gap:10px; margin:8px 0 0;
}
.project-forecast-overview dt { color:var(--fg-muted); font-size:.875em; }
.project-forecast-overview dd { margin:0; font-size:1.1em; font-weight:650; font-variant-numeric:tabular-nums; }
.project-forecast-overview :is(.project-forecast-gaps,.project-forecast-note) { margin-block-start:6px; color:var(--fg-muted); }
.project-forecast-report { min-height:0; overflow:auto; overscroll-behavior:contain; scroll-padding-block:4px; }
.project-forecast-list { list-style:none; padding:0; margin:0; }
.project-forecast-columns { display:none; }
.project-forecast-row {
  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); align-items:center;
  gap:4px 12px; padding:8px 2px; border-block-end:1px solid var(--border);
}
.project-forecast-row > span { color:var(--fg-muted); font-variant-numeric:tabular-nums; }
.project-forecast-row > .project-forecast-gap { color:var(--fg); font-weight:600; }
[data-project-forecast] :is(.project-forecast-report,.file-picker-actions) button {
  margin:0; min-height:44px; max-width:100%; overflow-wrap:anywhere;
}
[data-project-forecast] [data-forecast-open] {
  grid-column:1 / -1; justify-self:start; text-align:start; padding:0;
  border:0; background:transparent; color:var(--accent); font-weight:650;
}
[data-project-forecast] [data-forecast-open]:hover:not(:disabled) { text-decoration:underline; }
[data-project-forecast] [data-forecast-edit-row] { grid-column:1 / -1; justify-self:start; }
[data-project-forecast] [data-forecast-add]:not(:disabled) {
  background:var(--accent-weak); border-color:transparent; color:var(--accent); font-weight:600;
}
[data-project-forecast] [data-forecast-edit] {
  grid-column:1 / -1; min-width:0; padding:10px 12px;
  background:var(--surface-sunk); border:1px solid var(--border); border-radius:8px;
}
.project-forecast-editor, .project-forecast-editor-actions, .project-forecast-pager {
  display:flex; align-items:center; flex-wrap:wrap; gap:8px;
}
[data-project-forecast] .project-forecast-editor label { font-weight:600; }
.project-forecast-editor input {
  min-width:0; width:9ch; min-height:44px; box-sizing:border-box; padding:6px 8px;
  border:1px solid var(--border-strong); border-radius:6px; background:var(--surface); color:var(--fg); font:inherit; font-size:16px;
}
[data-project-forecast] [data-forecast-edit] button[type=submit]:not(:disabled) {
  background:var(--accent); border-color:var(--accent); color:var(--on-accent);
}
.project-forecast-editor input[aria-invalid=true] { border-color:var(--danger); }
.project-forecast-report form p { margin:0; color:var(--fg-muted); }
.project-forecast-report form p:not(:empty) { margin-block-start:6px; }
.project-forecast-report form [role=alert], .project-forecast-feedback [role=alert] { color:var(--danger); }
.project-forecast-pager { justify-content:flex-end; padding:8px 2px 2px; }
[data-project-forecast] .project-forecast-feedback { flex:none; overflow-wrap:anywhere; }
[data-project-forecast] .project-forecast-feedback p { margin:0; }
[data-project-forecast] .project-forecast-feedback p:not(:empty):not([hidden]) { margin-block:8px; }
[data-project-forecast] .file-picker-actions { margin-block-start:4px; padding-block-start:10px; border-block-start:1px solid var(--border); }
@media (min-width:800px) and (hover:hover) and (pointer:fine) {
  dialog[data-project-forecast] { width:min(54rem,calc(100vw - 48px)); max-height:calc(100dvh - 48px); padding:20px; }
  .project-forecast-overview { padding:10px 14px; }
  .project-forecast-overview dl { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .project-forecast-report {
    --project-forecast-columns:minmax(0,1fr) minmax(5rem,.26fr) minmax(8rem,.35fr) 7.75rem;
    scrollbar-gutter:stable; scroll-padding-block-start:36px;
  }
  .project-forecast-columns, .project-forecast-row {
    display:grid; grid-template-columns:var(--project-forecast-columns); column-gap:16px; padding-inline:8px;
  }
  .project-forecast-columns {
    position:sticky; inset-block-start:0; z-index:1; padding-block:6px; border-block-end:1px solid var(--border);
    background:var(--surface); color:var(--fg-muted); font-weight:600;
  }
  .project-forecast-row { padding-block:5px; }
  [data-project-forecast] :is(.project-forecast-report,.file-picker-actions) button, .project-forecast-editor input { min-height:36px; }
  .project-forecast-editor input { font-size:inherit; }
  [data-project-forecast] [data-forecast-open], [data-project-forecast] [data-forecast-edit-row] { grid-column:auto; }
  [data-project-forecast] [data-forecast-edit-row] { justify-self:stretch; padding:5px 8px; }
  [data-project-forecast] [data-forecast-edit] { margin-block:2px; }
  .project-forecast-time-context {
    position:absolute; width:1px; height:1px; padding:0; margin:-1px; clip-path:inset(50%); overflow:hidden; white-space:nowrap;
  }
}
@media (max-height:460px) {
  [data-project-forecast] .file-picker-body { display:block; overflow:auto; }
  .project-forecast-report { overflow:visible; }
  .project-forecast-columns { position:static; }
}
`;
