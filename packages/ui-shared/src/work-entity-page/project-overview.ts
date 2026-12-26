import { dueDayIso, isDuePast, findSearchTextMatches, type Project, type ProjectTimeForecast, type ProjectTimeView, type ProjectWorkKind, type WorkEntityProjectItem } from '@recued/contracts';
import { renderProjectCommunication, type ProjectCommunicationView } from './project-communication.js';
import { renderProjectAttention, PROJECT_ATTENTION_STYLES, type ProjectAttentionView } from './project-attention.js';
import { e } from '../template.js';
import { commitmentDeadlineLabel, commitmentDirectionLabel, commitmentStatusLabel } from './commitment-reader.js';

export interface ProjectWorkSection {
  items: readonly WorkEntityProjectItem[];
  total?: number;
  open_tasks?: number;
  total_tasks?: number;
  task_filters?: boolean;
  search_supported?: boolean;
  loading: boolean;
  more?: boolean;
  error?: string;
  retry_append?: boolean;
  /** The server cannot list a project's work (one before 26.10.28). Not an error: a retry cannot help. */
  unsupported?: true;
  provider_only_sources?: readonly string[];
}
export interface ProjectOverviewProps {
  project: Project;
  attention?: ProjectAttentionView;
  attention_about_open?: boolean;
  communication?: ProjectCommunicationView;
  desktop_recipient_dialog?: boolean;
  work_section?: 'task' | 'note';
  sections: Readonly<Record<ProjectWorkKind, ProjectWorkSection>>;
  editing: boolean;
  source_label: string;
  can_edit: boolean;
  can_copy?: boolean;
  can_closeout?: boolean;
  can_replan?: boolean;
  can_hold_work?: boolean;
  can_compare_dates?: boolean;
  can_open_files?: boolean;
  can_open_conversations?: boolean;
  can_open_time?: boolean;
  can_open_forecast?: boolean;
  time_budget?: {
    loading: boolean;
    totals?: Pick<ProjectTimeView, 'total_minutes' | 'current_assignment_minutes' | 'forecast'>;
    error?: string;
  };
  can_create_task: boolean;
  can_create_note: boolean;
  can_create_commitment?: boolean;
  can_link_task?: boolean;
  can_link_note?: boolean;
  can_link_commitment?: boolean;
  commitment_status?: 'open' | 'all';
  task_completion?: 'all' | 'open' | 'completed';
  search_query?: string;
  search_draft?: string;
  search_error?: string;
  task_controls?: ReadonlyMap<string, { disabled: boolean; reason?: string }>;
  task_busy?: boolean;
  task_feedback?: { id: string; title: string; state: 'working' | 'confirmed' | 'failed' | 'unconfirmed'; message: string };
  now?: number;
  time_zone?: string;
  stale?: boolean;
  source_incomplete?: boolean;
  desktop_workspace?: boolean;
  close_label?: string;
  history_html?: string;
}
export const formatProjectDate = (value: number) => dueDayIso(value) ?? new Date(value).toLocaleDateString();
const states: Record<Project['state'], string> = { active: 'Active', paused: 'Paused', completed: 'Completed', archived: 'Archived' };
export const projectStatusLabel = (project: Pick<Project, 'state' | 'work_hold_at'>): string =>
  project.work_hold_at === undefined ? states[project.state] : 'On hold';
const minutesNumber = new Intl.NumberFormat();
export const formatLoggedMinutes = (minutes: number): string => {
  if (!Number.isSafeInteger(minutes) || minutes < 60) return `${minutesNumber.format(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
};

export const formatProjectForecast = (forecast: ProjectTimeForecast): string => {
  const projected = formatLoggedMinutes(forecast.projected_minutes);
  const difference = forecast.projected_minutes - forecast.budget_minutes;
  const delta = difference > 0 ? ` · ${formatLoggedMinutes(difference)} over budget`
    : !forecast.complete ? '' : difference < 0 ? ` · ${formatLoggedMinutes(-difference)} under budget` : ' · Budget reached';
  return forecast.complete ? `${projected} projected${delta}` : `At least ${projected} projected${delta} · Partial forecast`;
};

const renderTimeBudget = (
  { project, time_budget: view, can_open_time, can_open_forecast, editing, desktop_workspace }: ProjectOverviewProps,
  loggedTime: string,
): string => {
  const totals = view?.totals;
  const budget = totals?.forecast?.budget_minutes ?? project.time_budget_minutes;
  if (budget === undefined || editing) return '';
  const balance = totals ? budget - totals.total_minutes : 0;
  const balanceLabel = balance > 0 ? `${formatLoggedMinutes(balance)} of budget left`
    : balance < 0 ? `${formatLoggedMinutes(-balance)} over budget` : 'Budget reached';
  const inferred = totals?.current_assignment_minutes ?? 0;
  const estimate = `Time budget ${formatLoggedMinutes(budget)}`;
  const review = can_open_forecast && totals?.forecast
    ? '<button type="button" data-action="project-time-forecast" data-project-focus="time-forecast" aria-haspopup="dialog">Review forecast</button>' : '';
  const actions = loggedTime || review ? `<div class="project-time-actions">${loggedTime}${review}</div>` : '';
  return `<section class="project-time-budget" aria-label="Time budget" aria-busy="${view?.loading === true}">
    ${desktop_workspace ? '<h3>Time budget</h3>' : ''}
    <p role="status">${totals
      ? `<strong>${e(formatLoggedMinutes(totals.total_minutes))} logged of ${e(formatLoggedMinutes(budget))}</strong> · ${e(balanceLabel)}`
      : `<strong>${e(estimate)}</strong>${view?.error ? '' : can_open_time ? ' · Reading logged time…' : ' · Logged time unavailable'}`}</p>
    ${inferred > 0 ? `<p class="project-work-hint">${e(formatLoggedMinutes(inferred))} uses current task assignments.</p>` : ''}
    ${totals?.forecast ? `<p data-project-forecast-summary>${e(formatProjectForecast(totals.forecast))}</p>` : ''}
    ${desktop_workspace ? actions : review}
    ${view?.error ? `<p class="project-work-error" role="alert">${e(view.error)}</p>
      <button type="button" data-action="project-time-budget-retry" data-project-focus="time-budget-retry">Retry logged time</button>` : ''}
  </section>`;
};

const highlight = (text: string, query: string): string => {
  let html = '', cursor = 0;
  for (const match of findSearchTextMatches(text, query)) {
    html += e(text.slice(cursor, match.start)) + `<mark>${e(text.slice(match.start, match.end))}</mark>`;
    cursor = match.end;
  }
  return html + e(text.slice(cursor));
};
const section = (kind: ProjectWorkKind, state: ProjectWorkSection, canCreate: boolean, props: ProjectOverviewProps): string => {
  const label = kind === 'task' ? 'Tasks' : kind === 'note' ? 'Notes' : 'Commitments';
  const commitmentStatus = props.commitment_status ?? 'open';
  const taskCompletion = props.task_completion ?? 'all';
  const query = props.search_query ?? '';
  const desktopTasks = props.desktop_workspace && kind === 'task';
  const showTaskFilters = kind === 'task' && !state.unsupported;
  const taskFilters = showTaskFilters ? `<div class="project-task-filters" role="group" aria-label="Tasks to show">
    ${(['open', 'completed', 'all'] as const).map(value => `<button type="button" data-action="project-task-scope" data-project-status="${value}" data-project-focus="task-${value}" aria-pressed="${taskCompletion === value}"${props.task_busy || value !== 'all' && !state.task_filters ? ' disabled' : ''}>${value === 'completed' ? 'Completed' : value === 'open' ? 'Open' : 'All'}</button>`).join('')}
  </div>` : '';
  const taskDates = showTaskFilters
    ? '<p class="project-work-hint">Task dates use your local time. A deadline without a time becomes overdue after that day ends.</p>' : '';
  return `<section class="project-work-section" aria-labelledby="project-${kind}-heading" aria-busy="${state.loading}" data-project-section="${kind}">
    <header class="project-work-head"><h3 id="project-${kind}-heading" tabindex="-1" data-project-focus="${kind}-heading">${kind === 'commitment' ? 'Blocking commitments' : label}</h3>
      ${state.total !== undefined ? `<span class="project-work-count">${state.total}</span>` : ''}
      ${desktopTasks ? taskFilters : ''}
      <div class="project-work-actions">${canCreate && !state.unsupported ? `<button type="button" data-action="project-work-new" data-project-kind="${kind}" data-project-focus="new-${kind}"${props.task_busy ? ' disabled' : ''}>New ${kind}</button>` : ''}
        ${props[`can_link_${kind}`] && !state.unsupported ? `<button type="button" data-action="project-work-link-existing" data-project-kind="${kind}" data-project-focus="link-${kind}"${props.task_busy ? ' disabled' : ''}>Link existing</button>` : ''}</div></header>
    ${desktopTasks ? '' : taskFilters}
    ${showTaskFilters && state.task_filters === false ? '<p class="project-work-hint">Update your Recued server to filter project tasks.</p>' : ''}
    ${desktopTasks ? '' : taskDates}
    ${kind === 'task' && props.task_feedback ? `<div class="project-task-feedback" data-state="${props.task_feedback.state}">
      <p role="status" tabindex="-1" data-project-focus="task-status"><strong>${e(props.task_feedback.title)}</strong> · ${e(props.task_feedback.message)}</p>
      ${props.task_feedback.state === 'failed' || props.task_feedback.state === 'unconfirmed' ? `<button type="button" data-action="project-task-${props.task_feedback.state === 'failed' ? 'retry' : 'check'}" data-project-focus="task-check">${props.task_feedback.state === 'failed' ? 'Retry task change' : 'Check task status'}</button>` : ''}</div>` : ''}
    ${kind === 'commitment' ? `<div class="project-commitment-filters" role="group" aria-label="Commitments to show">
      <button type="button" data-action="project-commitment-scope" data-project-status="open" data-project-focus="commitment-open" aria-pressed="${commitmentStatus === 'open'}"${props.task_busy ? ' disabled' : ''}>Outstanding</button>
      <button type="button" data-action="project-commitment-scope" data-project-status="all" data-project-focus="commitment-all" aria-pressed="${commitmentStatus === 'all'}"${props.task_busy ? ' disabled' : ''}>All</button></div>` : ''}
    ${state.provider_only_sources?.length ? `<p class="project-work-hint">Provider-only ${label.toLowerCase()} are not included: ${e(state.provider_only_sources.join(', '))}.</p>` : ''}
    ${state.unsupported ? `<p class="project-work-hint">Update your Recued server to list this project's ${label.toLowerCase()}.</p>` : ''}
    ${state.error ? `<p role="alert" class="project-work-error">${e(state.error)}${state.items.length ? ' Previously loaded items remain below.' : ''}</p>` : ''}
    ${state.loading ? `<p role="status" class="${state.total === undefined ? 'project-work-hint' : 'project-work-refreshing'}">${state.total === undefined ? 'Loading' : 'Refreshing'} ${label.toLowerCase()}…</p>` : ''}
    ${query && state.total !== undefined ? `<p class="project-work-hint" data-project-match-count role="status">Showing ${state.items.length} of ${state.total} matching ${label.toLowerCase()}${kind === 'task' && taskCompletion !== 'all' ? ` · ${taskCompletion} only` : kind === 'commitment' && commitmentStatus === 'open' ? ' · outstanding only' : ''}${state.error ? ' from the last successful read' : ''}.</p>` : ''}
    ${state.total === 0 && !state.loading && !state.error ? `<p class="project-work-hint">${query ? `No matching ${label.toLowerCase()} with these filters.` : `No ${kind === 'task' && taskCompletion !== 'all' ? taskCompletion === 'open' ? 'open tasks' : 'completed tasks' : kind === 'commitment' && commitmentStatus === 'open' ? 'outstanding commitments' : `saved ${label.toLowerCase()}`} are linked to this project.`}</p>` : ''}
    <ul class="project-work-items">${state.items.map(item => `<li${kind === 'task' && props.task_controls?.has(item.id) ? ' class="project-task-row"' : ''}><button type="button" class="project-work-item"${props.task_busy ? ' disabled' : ''}
      data-action="project-work-open" data-project-kind="${kind}" data-project-item-id="${e(item.id)}" data-project-focus="${kind}:${e(item.id)}">
      <span class="project-work-item-title">${highlight(item.title, query)}</span>
      ${item.commitment ? `<span class="project-work-meta">${e(commitmentDirectionLabel(item.commitment.direction))} · ${e(item.commitment.counterparty_label ?? 'No contact linked')} · ${e(commitmentDeadlineLabel(item.commitment))}</span>
        <span class="project-work-commitment-status${item.commitment.lifecycle_state === 'pending' && item.commitment.due_status === 'overdue' ? ' is-overdue' : ''}">${e(commitmentStatusLabel(item.commitment))}</span>` : ''}
      <span class="project-work-meta">${kind === 'task' ? `${item.done ? 'Completed' : item.due_at !== undefined && isDuePast(item.due_at, props.now ?? Date.now(), props.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) ? '<strong class="project-task-overdue">Overdue</strong>' : 'Open'}${item.due_at !== undefined ? ` · Due ${e(formatProjectDate(item.due_at))}` : ''} · ` : ''}${e(item.source_label)}</span>
      ${item.excerpt ? `<span class="project-work-excerpt">${highlight(item.excerpt, query)}</span>` : ''}
      ${item.stale || item.source_incomplete || item.pending_write ? `<span class="project-work-badges">
        ${item.stale ? '<span>May be out of date</span>' : ''}${item.source_incomplete ? '<span>Source partly synced</span>' : ''}${item.pending_write ? '<span>Waiting for source confirmation</span>' : ''}</span>` : ''}
    </button>${kind === 'task' && props.task_controls?.has(item.id) ? `<div class="project-task-control">
      <button type="button" data-action="project-task-change" data-project-task-id="${e(item.id)}" data-project-task-done="${!item.done}" data-project-focus="task-action:${e(item.id)}" aria-label="${item.done ? 'Reopen' : 'Complete'} ${e(item.title)}"${props.task_busy || props.task_controls.get(item.id)!.disabled ? ' disabled' : ''}>${item.done ? 'Reopen' : 'Complete'}</button>
      ${props.task_controls.get(item.id)!.reason ? `<span class="project-work-hint">${e(props.task_controls.get(item.id)!.reason!)}</span>` : ''}</div>` : ''}</li>`).join('')}</ul>
    ${state.error || state.more ? `<button type="button" data-action="${state.error ? 'project-work-retry' : 'project-work-more'}" data-project-kind="${kind}"
      data-project-focus="more-${kind}"${props.task_busy ? ' disabled' : ''}${state.loading ? ' aria-disabled="true" aria-busy="true"' : ''}>${state.loading ? 'Loading…' : state.error ? `Try ${label.toLowerCase()} again` : `More ${label.toLowerCase()}`}</button>` : ''}
    ${desktopTasks ? taskDates : ''}
  </section>`;
};
export const renderProjectOverview = (props: ProjectOverviewProps): string => {
  const { project, sections } = props;
  const open = sections.task.open_tasks;
  const back = `<button type="button" data-action="close-work-entity-dialog" data-project-focus="back">${e(props.close_label ?? 'Back to projects')}</button>`;
  const edit = props.can_edit ? '<button type="button" data-action="project-edit" data-project-focus="edit">Edit project</button>' : '';
  const copy = props.can_copy ? '<button type="button" data-action="project-copy" data-project-focus="copy-project">Start from this project</button>' : '';
  const closeout = props.can_closeout ? `<button type="button" data-action="project-closeout" data-project-focus="closeout">${project.state === 'active' || project.state === 'paused' ? 'Close out project' : 'Closeout record'}</button>` : '';
  const hold = props.can_hold_work ? `<button type="button" data-action="project-work-hold" data-project-focus="work-hold"
    aria-haspopup="dialog"${props.task_busy ? ' disabled' : ''}>${project.work_hold_at === undefined ? 'Put work on hold' : 'Resume project work'}</button>` : '';
  const files = props.can_open_files ? `<button type="button" data-action="project-files-open" data-project-focus="files"
    aria-haspopup="dialog"${props.task_busy ? ' disabled' : ''}>Files</button>` : '';
  const conversations = props.can_open_conversations ? `<button type="button" data-action="project-conversations-open" data-project-focus="conversations"
    aria-haspopup="dialog"${props.task_busy ? ' disabled' : ''}>Conversations</button>` : '';
  const time = props.can_open_time ? `<button type="button" data-action="project-time-open" data-project-focus="logged-time"
    aria-haspopup="dialog"${props.task_busy ? ' disabled' : ''}>Logged time</button>` : '';
  const status = `<div class="project-overview-status"><span class="project-state">${e(projectStatusLabel(project))}</span><span class="project-work-meta">${e(props.source_label)}</span>
    ${props.stale || project.sync_state === 'stale_unreachable' ? '<span class="project-work-meta">May be out of date</span>' : ''}${props.source_incomplete ? '<span class="project-work-meta">Source partly synced</span>' : ''}${project.pending_write ? '<span class="project-work-meta">Waiting for source confirmation</span>' : ''}</div>`;
  const title = `<h2 class="project-overview-title" tabindex="-1" data-project-focus="heading">${e(project.title)}</h2>`;
  const description = project.description ? `<p class="project-overview-description">${e(project.description)}</p>` : '';
  const facts = `<div class="project-overview-facts">${project.target_completion_at !== undefined ? `<span>Target ${e(formatProjectDate(project.target_completion_at))}</span>` : '<span>No target date</span>'}
    ${props.can_replan ? '<button type="button" data-action="project-replan" data-project-focus="replan">Replan dates</button>' : ''}
    ${props.can_compare_dates ? '<button type="button" data-action="project-compare-dates" data-project-focus="compare-dates" aria-haspopup="dialog">Compare dates</button>' : ''}
    ${open !== undefined && sections.task.total !== undefined ? `<span>${props.search_query ? 'Matching tasks: ' : ''}${open} open · ${(sections.task.total_tasks ?? sections.task.total) - open} completed tasks</span>` : ''}</div>`;
  const countsNotice = sections.task.error && sections.task.total !== undefined ? '<p class="project-work-hint">Task counts are from the last successful read.</p>' : '';
  const communication = renderProjectCommunication(props.communication, props.task_busy, props.desktop_recipient_dialog);
  const attention = renderProjectAttention(props.attention, props.task_busy, props.desktop_workspace, props.attention_about_open);
  const timeBudget = renderTimeBudget(props, props.desktop_workspace ? time : '');
  const secondaryActions = `${hold}${copy}${closeout}`;
  const projectActions = secondaryActions ? `<details class="project-actions-menu" data-project-actions>
    <summary data-project-focus="project-actions">Project actions</summary>
    <div class="project-actions-list">${secondaryActions}</div>
  </details>` : '';
  const workSection = props.work_section ?? 'task';
  const workSwitcher = props.desktop_workspace ? `<div class="project-work-switcher" role="group" aria-label="Project work">
    ${(['task', 'note'] as const).map(kind => {
      const label = kind === 'task' ? 'Tasks' : 'Notes';
      const state = sections[kind];
      const matches = props.search_query && !state.loading && !state.error && !state.unsupported ? state.total : undefined;
      return `<button type="button" data-action="project-work-switch" data-project-kind="${kind}" data-project-focus="work-${kind}"
        aria-pressed="${workSection === kind}"${props.task_busy ? ' disabled' : ''}${matches === undefined ? '' : ` aria-label="${label}, ${matches} ${matches === 1 ? 'match' : 'matches'}"`}>${label}${matches === undefined ? '' : ` <span class="project-work-count">${matches}</span>`}</button>`;
    }).join('')}
  </div>` : '';
  const resources = `${files}${conversations}${timeBudget ? '' : time}`;
  const workNavigation = `<div class="project-work-navigation">
    ${workSwitcher}
    ${resources ? `<div class="project-resource-actions" role="group" aria-label="Project resources">${resources}</div>` : ''}
  </div>`;
  const search = `<form class="project-work-search" role="search" aria-label="Search this project" data-project-search-form>
      <label>Search this project <input type="search" data-project-search-input data-project-focus="search" maxlength="200" value="${e(props.search_draft ?? props.search_query ?? '')}" placeholder="Task titles, note text or commitments" aria-describedby="project-search-status"${props.task_busy ? ' disabled' : ''}></label>
      <div class="project-work-actions"><button type="submit" data-project-focus="search-submit"${props.desktop_workspace ? ' aria-label="Search project"' : ''}${props.task_busy ? ' disabled' : ''}>${props.desktop_workspace ? 'Search' : 'Search project'}</button>
        ${props.search_query || props.search_draft ? `<button type="button" data-action="project-work-search-clear" data-project-focus="search-clear"${props.desktop_workspace ? ' aria-label="Clear search"' : ''}${props.task_busy ? ' disabled' : ''}>${props.desktop_workspace ? 'Clear' : 'Clear search'}</button>` : ''}</div>
      <p class="project-work-hint" id="project-search-status"${props.desktop_workspace && !props.search_query ? ' hidden' : ' role="status"'}>${props.search_query ? `Results for “${e(props.search_query)}” in this project’s saved tasks, notes and commitments.` : 'Search all linked tasks, notes and commitments saved on this server.'}</p>
      ${props.search_error ? `<p role="alert">${e(props.search_error)}</p>` : ''}
    </form>`;
  const tasks = !props.desktop_workspace || workSection === 'task' ? section('task', sections.task, props.can_create_task, props) : '';
  const notes = !props.desktop_workspace || workSection === 'note' ? section('note', sections.note, props.can_create_note, props) : '';
  const commitments = section('commitment', sections.commitment, props.can_create_commitment === true, props);
  return `<article class="project-overview${props.desktop_workspace ? ' project-overview--desktop' : ''}" data-kind="project" data-project-id="${e(project.id)}" data-project-overview="${e(project.id)}">
    ${props.desktop_workspace ? `
      <header class="project-overview-summary">
        <div class="project-overview-title-row">
          ${back}${title}
          ${edit || projectActions ? `<div class="project-overview-actions">${edit}${projectActions}</div>` : ''}
        </div>
        <div class="project-overview-meta-row">
          <div class="project-overview-metadata">${status}${facts}</div>
          ${communication}
        </div>
        ${description}${countsNotice}
      </header>
      <div class="project-workspace-columns">
        <div class="project-workspace-main">${workNavigation}${search}${tasks}${notes}</div>
        <aside class="project-workspace-status" aria-label="Project status">${timeBudget}${attention}${commitments}</aside>
      </div>` : `
      <header class="project-overview-header">${back}${edit}${hold}${copy}${closeout}${files}${conversations}${time}</header>
      <div class="project-overview-summary">${status}${title}${description}${facts}${countsNotice}${timeBudget}
        <p class="project-work-hint">Linked tasks, notes and blocking commitments saved on this server. Only explicit project links are included.</p>
      </div>
      ${communication}${attention}${search}
      <div class="project-overview-work">${commitments}${tasks}${notes}</div>`}
    ${props.history_html ?? ''}
  </article>`;
};
export const PROJECT_OVERVIEW_STYLES = `
${PROJECT_ATTENTION_STYLES}
.project-work-search { display:grid; gap:.625rem; padding:1rem; border:1px solid var(--border); border-radius:8px; }
.project-work-search label { display:grid; gap:.375rem; }
.project-work-search :is(input,select) { box-sizing:border-box; width:100%; font:inherit; padding:.625rem; color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:6px; }
.project-work-item mark { background:var(--search-highlight-bg, #fff0a3); color:#202020; }
.project-overview { display:flex; flex-direction:column; gap:1.25rem; min-width:0; }
.project-overview-header, .project-work-head { display:flex; flex-wrap:wrap; align-items:center; gap:.625rem; }
.project-overview-header > :last-child:not(:first-child), .project-work-head > button { margin-left:auto; }
:is(.project-overview, .project-link-context) button, .project-actions-menu > summary { min-height:44px; box-sizing:border-box; padding:.5rem .75rem; font:inherit; color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:.5rem; cursor:pointer; }
:is(.project-overview, .project-link-context) button:hover, .project-actions-menu > summary:hover { background:var(--surface-sunk); border-color:var(--border-strong); }
:is(.project-overview, .project-link-context) button:focus-visible, .project-actions-menu > summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
:is(.project-overview, .project-link-context) button[aria-disabled="true"] { cursor:progress; color:var(--fg-muted); }
.project-overview-summary { display:flex; flex-direction:column; gap:.75rem; padding:1rem; border:1px solid var(--border); border-radius:.75rem; background:var(--surface); }
.project-overview-status { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem .75rem; }
.project-state { padding:.2rem .6rem; border-radius:1rem; background:var(--surface-sunk); color:var(--fg); font-size:.8125rem; font-weight:600; }
.project-overview-work { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1.5rem; align-items:start; }
@media (max-width:760px) { .project-overview-work { grid-template-columns:minmax(0,1fr); } }
.project-overview-title { margin:0; font-size:1.5rem; overflow-wrap:anywhere; }
.project-overview-description { margin:0; white-space:pre-wrap; line-height:1.6; overflow-wrap:anywhere; }
.project-overview-facts { display:flex; flex-wrap:wrap; gap:.5rem 1.25rem; font-size:.875rem; }
.project-time-budget { display:grid; gap:.25rem; justify-items:start; font-size:.875rem; }
.project-time-budget p { margin:0; }
.project-work-section { display:flex; flex-direction:column; align-items:stretch; gap:.625rem; }
.project-work-section[data-project-section="commitment"] { grid-column:1 / -1; }
.project-work-section[data-project-section="commitment"] .project-work-items { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr)); }
.project-work-section[data-project-section="commitment"] .project-work-item { height:100%; }
.project-work-actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-left:auto; }
.project-commitment-filters,.project-task-filters { display:flex; flex-wrap:wrap; gap:.5rem; }
:is(.project-commitment-filters,.project-task-filters,.project-work-switcher) [aria-pressed="true"] { border-color:var(--accent); background:var(--surface-sunk); font-weight:600; }
.project-work-commitment-status { font-size:.8125rem; font-weight:600; }
.project-work-commitment-status.is-overdue { color:var(--danger); }
.project-link-context { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem 1rem; margin:0 0 1rem; padding:.75rem 1rem; border:1px solid var(--border); border-radius:.5rem; }
.project-link-context p { flex:1; min-width:12rem; margin:0; }
.work-entity-dialog[data-project-link-review] { width:min(560px,100%); overflow:hidden; }
.work-entity-dialog[data-project-link-review] .work-entity-dialog-header { flex-shrink:0; }
.work-entity-dialog[data-project-link-review] .work-entity-dialog-title { min-width:0; overflow-wrap:anywhere; }
.work-entity-dialog[data-project-link-review] .work-entity-note-content { gap:12px; }
.work-entity-dialog[data-project-link-review] .work-entity-note-content > :is(h3,p) { margin:0; overflow-wrap:anywhere; }
.work-entity-dialog[data-project-link-review] .work-entity-dialog-actions { padding:12px 20px; flex-shrink:0; flex-wrap:wrap; }
.work-entity-dialog[data-project-link-review] button { min-height:44px; }
.work-entity-dialog[data-project-link-review] button:disabled { opacity:.6; cursor:progress; }
.project-work-head h3 { margin:0; font-size:1rem; }
.project-work-count { padding:.125rem .5rem; border-radius:1rem; background:var(--surface-sunk); font-size:.8rem; color:var(--fg-muted); }
.project-work-hint, .project-work-meta { margin:0; font-size:.8125rem; color:var(--fg-muted); line-height:1.5; }
.project-work-items { list-style:none; display:flex; flex-direction:column; gap:.5rem; padding:0; margin:0; }
.project-work-item { display:flex; flex-direction:column; gap:.3rem; width:100%; text-align:left; }
.project-work-item > span { min-width:0; max-width:100%; overflow-wrap:anywhere; }
.project-task-row { border:1px solid var(--border); border-radius:.5rem; background:var(--surface); overflow:hidden; }
.project-task-row > .project-work-item { border:0; border-radius:0; }
.project-task-control { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem; padding:0 .75rem .75rem; }
.project-task-control > span { flex:1; min-width:10rem; }
.project-task-feedback { display:grid; justify-items:start; gap:.5rem; }
.project-task-feedback p { margin:0; overflow-wrap:anywhere; }
.project-task-feedback[data-state=failed],.project-task-overdue { color:var(--danger); }
.project-task-feedback[data-state=confirmed] { color:var(--accent); }
.project-overview button:disabled { opacity:.6; cursor:default; }
.project-work-item-title { font-weight:600; line-height:1.5; }
.project-work-excerpt { font-size:.875rem; line-height:1.5; color:var(--fg-muted); }
.project-work-badges { display:flex; flex-wrap:wrap; gap:.4rem; }
.project-work-badges > span { padding:.125rem .4rem; border:1px dotted var(--border-strong); border-radius:.5rem; font-size:.75rem; color:var(--fg-muted); }
.project-work-section > button { align-self:flex-start; }
.project-work-error { margin:0; font-size:.875rem; color:var(--danger); }
.project-work-refreshing { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }

.project-overview--desktop { gap:var(--wc-space-lg,24px); }
.project-overview--desktop > .project-overview-summary {
  display:grid; gap:var(--wc-space-sm,8px); padding:var(--wc-space-md,16px); border-radius:var(--wc-radius,9px);
}
.project-overview-title-row, .project-overview-meta-row, .project-overview-metadata {
  display:flex; flex-wrap:wrap; align-items:center; gap:var(--wc-space-sm,8px) var(--wc-space-md,16px);
}
.project-overview-title-row .project-overview-title { flex:1 1 16rem; min-width:0; }
.project-overview-metadata { flex:1 1 24rem; min-width:0; }
.project-overview-metadata .project-overview-facts { align-items:center; gap:.25rem .75rem; }
.project-overview-actions { display:flex; flex-wrap:wrap; align-items:start; gap:.5rem; margin-inline-start:auto; }
.project-overview-meta-row [data-project-communication] { min-width:0; margin-inline-start:auto; }
.project-overview--desktop button, .project-actions-menu > summary { min-height:var(--wc-control-h,40px); }
.project-actions-menu { position:relative; }
.project-actions-menu > summary { align-content:center; white-space:nowrap; }
.project-actions-list {
  position:absolute; z-index:4; inset-block-start:calc(100% + 4px); inset-inline-end:0;
  display:grid; gap:.25rem; width:max-content; padding:.375rem; border:1px solid var(--border);
  border-radius:var(--wc-radius,9px); background:var(--surface); box-shadow:0 8px 24px rgba(0,0,0,.16);
}
.project-actions-list button { text-align:start; }
.project-recipient-dialog {
  box-sizing:border-box; width:min(34rem, calc(100vw - 32px)); max-height:calc(100dvh - 32px);
  padding:0; overflow:hidden; color:var(--fg); background:var(--surface);
  border:1px solid var(--border); border-radius:var(--wc-radius,9px);
}
.project-recipient-dialog[open] { display:flex; flex-direction:column; }
.project-recipient-dialog::backdrop { background:#0006; }
.project-recipient-dialog > :is(header,footer) { flex:none; padding:12px 16px; }
.project-recipient-dialog > header { border-bottom:1px solid var(--border); }
.project-recipient-dialog h2 { margin:0; font-size:1.125rem; }
.project-recipient-body {
  display:grid; gap:12px; min-height:0; overflow:auto; overscroll-behavior:contain;
  padding:16px; overflow-wrap:anywhere;
}
.project-recipient-body p { margin:0; }
.project-recipient-body [role="alert"] { color:var(--danger,var(--fg)); }
.project-recipient-body label { position:relative; display:grid; gap:6px; min-width:0; }
.project-recipient-body label:has(> select)::after {
  content:""; position:absolute; inset-inline-end:14px; inset-block-end:calc(var(--wc-control-h,40px) / 2 - 2px);
  width:6px; height:6px; color:var(--fg-muted); border:solid currentColor; border-width:0 1.5px 1.5px 0;
  transform:rotate(45deg); pointer-events:none;
}
.project-recipient-dialog :is(select,button) {
  box-sizing:border-box; min-height:var(--wc-control-h,40px); max-width:100%; min-width:0; padding:8px 12px; font:inherit;
  color:var(--fg); background:var(--surface); border:1px solid var(--border); border-radius:6px;
}
.project-recipient-dialog select {
  appearance:none; width:100%; height:var(--wc-control-h,40px); padding-inline-end:30px; text-overflow:ellipsis;
}
.project-recipient-dialog :is(select,button):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.project-recipient-dialog footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; border-top:1px solid var(--border); }
.project-recipient-dialog button:not(:disabled):not([aria-disabled="true"]) { cursor:pointer; }
.project-recipient-dialog button:not(:disabled,[aria-disabled="true"],[data-action="project-communication-draft"]):hover { background:var(--surface-sunk); border-color:var(--border-strong); }
.project-recipient-dialog button[data-action="project-communication-draft"] { background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
.project-recipient-dialog button:is(:disabled,[aria-disabled="true"]) { opacity:.56; }

.project-workspace-columns {
  display:grid; grid-template-columns:minmax(0,1fr) minmax(15rem,36%); align-items:start;
  gap:var(--wc-space-lg,24px);
}
.project-workspace-main, .project-workspace-status { display:grid; align-content:start; gap:var(--wc-space-md,16px); min-width:0; }
.project-workspace-main { gap:var(--wc-space-sm,8px); }
.project-work-navigation {
  display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:.375rem .5rem;
}
.project-resource-actions, .project-time-actions { display:flex; flex-wrap:wrap; gap:.375rem; }
.project-workspace-main > .project-work-search {
  grid-template-columns:minmax(0,1fr) auto; align-items:end; gap:.375rem .5rem; padding:0; border:0;
}
.project-workspace-main .project-work-search label { min-width:0; }
.project-workspace-main .project-work-search input { min-height:var(--wc-control-h,40px); }
.project-work-switcher { display:flex; flex-wrap:wrap; gap:.25rem; }
.project-work-switcher button { white-space:nowrap; }
.project-work-switcher .project-work-count { margin-inline-start:.25rem; }
.project-workspace-main .project-work-search p { grid-column:1 / -1; margin:0; }
.project-workspace-main .project-task-row { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; }
.project-workspace-main .project-task-control { padding:0 .75rem 0 .25rem; }
.project-workspace-main .project-task-row:has(.project-task-control > span) > * { grid-column:1 / -1; }
.project-workspace-main .project-task-row:has(.project-task-control > span) .project-task-control { padding:0 .75rem .75rem; }
.project-workspace-status > :is(.project-work-section,.project-time-budget) {
  padding:var(--wc-space-md,16px); border:1px solid var(--border); border-radius:var(--wc-radius,9px); background:var(--surface);
}
.project-workspace-status > .project-time-budget { gap:.375rem; }
.project-time-budget h3 { margin:0; font-size:1rem; }
.project-workspace-status .project-work-actions { margin-inline-start:0; }
.project-workspace-status .project-attention .project-work-head > .project-work-actions {
  gap:.25rem; margin-inline-start:auto;
}
.project-workspace-status .project-attention .project-work-head > .project-work-actions button { padding-inline:.5rem; font-size:.8125rem; }
.project-workspace-status .project-attention-counts { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.375rem; }
.project-workspace-status .project-attention-counts > button {
  display:grid; align-content:start; justify-items:center; min-width:0;
  gap:.125rem; padding:.375rem .25rem; font-size:.8125rem; line-height:1.25; text-align:center; overflow-wrap:anywhere;
}
.project-workspace-status .project-attention-counts strong { font-size:1.125rem; font-variant-numeric:tabular-nums; line-height:1.15; }
.project-workspace-status [data-project-attention-about] > summary { color:var(--fg); cursor:pointer; padding-block:.25rem; }
.project-workspace-status [data-project-attention-about] > p { margin-block-start:.25rem; }
.project-workspace-status [data-project-attention-coverage] { overflow-wrap:anywhere; }
.project-workspace-status [data-project-attention-coverage] > ul { margin:0; padding-inline-start:1.25rem; }
.project-workspace-status [data-project-attention-coverage] > p { margin:.25rem 0 0; }
`;
