/** D-410 ruling 23, step 23e — A WORKFLOW'S OWN PAGE (spec §20.7 need 7, §20.5, §20.8).
 *
 *  What a workflow is the life of (a record: "Task: Pay the rent"; with none, its first step's automation and when it
 *  started), where it is now (moving, waiting for the owner or a colleague, stalled with why, ended with how), and its
 *  branches in the order they started: each change to its record starts one, and each step on it says which automation
 *  ran, how it ended, who let its held actions through, and where its run is in Logs. A branch that kept what it was
 *  given offers "Use this version", which runs it again on that (§20.5); a stalled workflow offers Close. Reached at
 *  `#automation/workflows/<id>`. Pure markup from the page's state; the route renders the heading. */
import type {
  Dish, RunExitReason, ServerSchedule, WorkflowBranchView, WorkflowEntry, WorkflowKnotView, WorkflowSummary, WorkflowView,
} from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';

import { serializeLogsRunAddress, serializeShellRoute } from '../shell/route.js';
import { runDecisionWords } from './run-decision-words.js';
import { stalledReasonWords, stalledRecordWords } from './stalled-view.js';

/** The page. Value = the workflow's id. */
export const AUTOMATION_WORKFLOW_ATTR = 'data-recued-workflow';
/** One branch. Value = its id. */
export const AUTOMATION_WORKFLOW_BRANCH_ATTR = 'data-recued-workflow-branch';
export const AUTOMATION_WORKFLOW_VERSION_ATTR = 'data-recued-workflow-version';
export const AUTOMATION_WORKFLOW_VERSIONS_ATTR = 'data-recued-workflow-versions';
/** One step of a branch. Value = its run's id. */
export const AUTOMATION_WORKFLOW_KNOT_ATTR = 'data-recued-workflow-knot';
/** "Use this version". Value = the branch's id. */
export const AUTOMATION_WORKFLOW_REPLAY_ATTR = 'data-recued-workflow-replay';
/** Close a stalled workflow. */
export const AUTOMATION_WORKFLOW_CLOSE_ATTR = 'data-recued-workflow-close';
export const AUTOMATION_WORKFLOW_STALLED_RUN_ATTR = 'data-recued-workflow-stalled-run';
/** Read the page again after a failed read. */
export const AUTOMATION_WORKFLOW_RETRY_ATTR = 'data-recued-workflow-retry';
/** The list of the records' open workflows. */
export const AUTOMATION_WORKFLOW_LIST_ATTR = 'data-recued-workflow-list';
/** One listed workflow. Value = its id. */
export const AUTOMATION_WORKFLOW_ENTRY_ATTR = 'data-recued-workflow-entry';
/** Read the list again after a failed read. */
export const AUTOMATION_WORKFLOW_LIST_RETRY_ATTR = 'data-recued-workflow-list-retry';
/** The overview's card of the open workflows. */
export const AUTOMATION_OVERVIEW_WORKFLOWS_ATTR = 'data-recued-overview-workflows';
/** What one workflow of a dish of its own follows. Value = the dish's id. */
export const AUTOMATION_DISH_WORKFLOW_ATTR = 'data-recued-dish-workflow';
/** The most the overview shows; the rest are a link away. */
export const OVERVIEW_WORKFLOWS_SHOWN = 5;

/** The route's section for workflows: the page of one is `#automation/workflows/<id>`. */
export const WORKFLOWS_SECTION = 'workflows';
export const workflowHref = (workflow_id: string): string =>
  serializeShellRoute('automation', WORKFLOWS_SECTION, workflow_id);

export interface WorkflowPageState {
  /** As last read: undefined while the first read is on its way, null for one not kept. */
  readonly view: WorkflowView | null | undefined;
  readonly loadError: string | null;
  /** The branch whose replay is on its way. */
  readonly replaying: string | null;
  readonly closing: boolean;
  /** What the last replay started. */
  readonly replayed: { readonly branch_id: string; readonly run_id: string } | null;
  readonly selectedBranchId?: string;
  readonly replayError?: { readonly branch_id: string; readonly message: string } | null;
  readonly actionError: string | null;
}

export interface WorkflowPageNames {
  /** A recipe's name, from the page's own lists. */
  readonly recipeName: (recipe_id: string) => string;
}

const when = (at: number): string => formatClientDateTime(at, { includeSeconds: false });
const versionTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const words = (slug: string): string => slug.replace(/_/gu, ' ');
const stepName = (knot: Pick<WorkflowKnotView, 'recipe_id'>, names: WorkflowPageNames): string =>
  knot.recipe_id !== undefined ? names.recipeName(knot.recipe_id) : 'A step';

/** What it is the life of: its record, or with none, its first step's automation and when it started (§20.8). */
export const workflowTitleWords = (view: WorkflowView, names: WorkflowPageNames): string => {
  if (view.workflow.record !== undefined) {
    return stalledRecordWords({ record: view.workflow.record, ...(view.title !== undefined ? { title: view.title } : {}) });
  }
  const first = view.branches[0]?.knots[0];
  return `${first !== undefined ? stepName(first, names) : 'A workflow'}, ${when(first?.at ?? view.workflow.opened_at)}`;
};

/** A colleague's wait, with the check that asked them where it is known. */
const colleagueWords = (knot: Pick<WorkflowKnotView, 'waiting_on'>): string =>
  `a colleague's answer${knot.waiting_on !== undefined ? ` (${knot.waiting_on})` : ''}`;

/** Where it is now: its state, as its own label, and what that is, in a sentence. */
export const workflowStateWords = (
  view: WorkflowView, names: WorkflowPageNames,
): { readonly label: string; readonly detail?: string } => {
  const { workflow } = view;
  const knots = view.branches.flatMap((branch) => branch.knots);
  switch (workflow.state) {
    case 'waiting': {
      const held = [...knots].reverse().find((knot) => knot.held !== undefined);
      if (held === undefined) return { label: 'Waiting' };
      return held.held === 'owner'
        ? { label: 'Waiting for you', detail: `${stepName(held, names)} waits for your approval.` }
        : { label: 'Waiting for a colleague', detail: `${stepName(held, names)} waits for ${colleagueWords(held)}.` };
    }
    case 'moving': {
      const going = [...knots].reverse().find((knot) => knot.ended_at === undefined);
      return { label: 'Moving', ...(going !== undefined ? { detail: `${stepName(going, names)} is running.` } : {}) };
    }
    case 'stalled': {
      const stall = workflow.stall;
      if (stall === undefined) return { label: 'Stalled' };
      const recipe = stall.recipe_id !== undefined ? names.recipeName(stall.recipe_id) : 'its last step';
      return { label: 'Stalled', detail: `${stalledReasonWords(stall, recipe, when(stall.at))}.` };
    }
    case 'ended': {
      const end = workflow.end;
      if (end === undefined) return { label: 'Ended' };
      if (end.by === 'owner') return { label: 'Ended', detail: `You closed it on ${when(end.at)}.` };
      if (end.by === 'knots') return { label: 'Ended', detail: `Its last step ended on ${when(end.at)}, with nothing after it.` };
      const state = end.state ?? 'closed';
      const what = state === 'deleted' ? 'it was deleted' : state === 'no_show' ? 'it is a no-show' : `it is ${words(state)}`;
      return { label: 'Ended', detail: `On ${when(end.at)}, ${what}.` };
    }
    default:
      return { label: 'Not checked yet' };
  }
};

/** How one step ended, or where it is. */
const EXIT_WORDS: Readonly<Record<RunExitReason, string>> = {
  done: 'Done',
  refused_by_owner: 'You declined it',
  refused_by_colleague: 'A colleague said no',
  refused_by_check: 'One of your checks refused it',
  nobody_answered: 'Nobody answered in time',
  failed: 'Failed',
  replaced: 'A newer version replaced it',
};

/** What became of a schedule's last run, as its row says it beside the time. One a step held says that it asked, then why
 *  it ended without going on; it is never "skipped", which is a run that did not start. */
export const scheduleRunWords = ({ last_status, last_held }: Pick<ServerSchedule, 'last_status' | 'last_held'>): string | undefined => {
  if (last_status !== 'skipped' || last_held === undefined) return last_status ?? undefined;
  const ended = last_held === 'asked' ? 'Asked for approval' : EXIT_WORDS[last_held] ?? 'Asked for approval';
  return ended[0]!.toLowerCase() + ended.slice(1);
};

export const knotExitWords = (knot: WorkflowKnotView): string => {
  if (knot.held === 'owner') return 'Waiting for your approval';
  if (knot.held === 'colleague') {
    const asked = colleagueWords(knot);
    return `Waiting for ${asked}`;
  }
  if (knot.ended_at === undefined) return 'Running';
  return knot.reason !== undefined ? EXIT_WORDS[knot.reason] ?? 'Ended' : 'Ended';
};

const knotOutcome = (knot: WorkflowKnotView): string => {
  if (knot.held !== undefined) return 'waiting';
  if (knot.ended_at === undefined) return 'running';
  return knot.reason === 'done' ? 'done' : knot.reason === 'failed' ? 'failed' : 'refused';
};

const knotEntry = (knot: WorkflowKnotView, names: WorkflowPageNames): string => {
  const decided = runDecisionWords(knot.decisions);
  return `<li ${AUTOMATION_WORKFLOW_KNOT_ATTR}="${e(knot.chain_id)}" data-outcome="${e(knotOutcome(knot))}">
    <p class="automation-workflow-step"><strong>${e(stepName(knot, names))}</strong>
      <span class="automation-workflow-exit">${e(knotExitWords(knot))}</span></p>
    ${decided !== undefined ? `<p class="automation-workflow-decided">${e(decided)}</p>` : ''}
    <p class="automation-workflow-meta"><time datetime="${e(new Date(knot.at).toISOString())}">${e(when(knot.at))}</time>
      <a href="${e(serializeLogsRunAddress({ runId: knot.chain_id }))}">Look at the run</a></p>
  </li>`;
};

/** When a branch started, and what it replays. */
const branchWords = (branch: WorkflowBranchView, all: readonly WorkflowBranchView[]): string => {
  const started = branch.knots[0]?.at;
  const replayed = branch.replay_of !== undefined ? all.find((other) => other.branch_id === branch.replay_of) : undefined;
  const at = started !== undefined ? when(started) : '';
  if (branch.replay_of === undefined) return started !== undefined ? `Started ${at}` : 'Started';
  const of = replayed?.knots[0]?.at;
  return `${of !== undefined ? `Replay of the one started ${when(of)}` : 'A replay'}${started !== undefined ? `, started ${at}` : ''}`;
};

export const selectedWorkflowBranch = (view: WorkflowView, selectedId?: string): WorkflowBranchView | undefined => {
  const selected = view.branches.find(branch => branch.branch_id === selectedId);
  if (selected) return selected;
  const stalledRun = view.workflow.state === 'stalled' ? view.workflow.stall?.chain_id : undefined;
  return view.branches.find(branch => branch.knots.some(knot => knot.chain_id === stalledRun))
    ?? view.branches.at(-1);
};

const versionList = (view: WorkflowView, state: WorkflowPageState, selected?: string): string => {
  if (view.branches.length < 2) return '';
  const stalledRun = view.workflow.state === 'stalled' ? view.workflow.stall?.chain_id : undefined;
  return `<fieldset class="automation-workflow-versions">
    <legend>Versions</legend>
    <div ${AUTOMATION_WORKFLOW_VERSIONS_ATTR} data-recued-scroll-rail>
      ${view.branches.map((branch, index) => {
        const at = branch.knots[0]?.at;
        const status = state.replaying === branch.branch_id ? 'Starting…'
          : state.replayError?.branch_id === branch.branch_id ? 'Replay failed'
          : state.replayed?.branch_id === branch.branch_id ? 'Started again'
          : branch.knots.some(knot => knot.chain_id === stalledRun) ? 'Stalled here'
          : branch.replay_of !== undefined ? 'Replay' : '';
        return `<label class="automation-workflow-version">
          <input type="radio" name="automation-workflow-version" ${AUTOMATION_WORKFLOW_VERSION_ATTR}="${e(branch.branch_id)}"
            value="${e(branch.branch_id)}"${selected === branch.branch_id ? ' checked' : ''}>
          <strong>Version ${index + 1}</strong>
          ${at !== undefined ? `<time datetime="${e(new Date(at).toISOString())}" title="${e(when(at))}">${e(versionTime.format(at))}</time>` : ''}
          ${status ? `<span>${e(status)}</span>` : ''}
        </label>`;
      }).join('')}
    </div>
  </fieldset>`;
};

const branchEntry = (
  branch: WorkflowBranchView, view: WorkflowView, state: WorkflowPageState, names: WorkflowPageNames, selected: boolean,
): string => {
  const label = branchWords(branch, view.branches);
  const replaying = state.replaying === branch.branch_id;
  const replayHint = `automation-workflow-replay-hint-${encodeURIComponent(branch.branch_id)}`;
  const replay = view.workflow.entry === 'record' && branch.replayable
    ? `<button type="button" class="automation-button" ${AUTOMATION_WORKFLOW_REPLAY_ATTR}="${e(branch.branch_id)}"
        aria-label="${e(`Use this version: ${label}`)}" aria-describedby="${e(replayHint)}"
        ${state.closing || state.replaying !== null ? 'aria-disabled="true"' : ''}
        ${replaying ? 'aria-busy="true"' : ''}>${replaying ? 'Starting…' : 'Use this version'}</button>`
    : '';
  const started = state.replayed?.branch_id === branch.branch_id
    ? `<p class="automation-workflow-replayed" role="status">Started again.
        <a href="${e(serializeLogsRunAddress({ runId: state.replayed.run_id }))}">Look at the run</a></p>`
    : '';
  return `<li ${AUTOMATION_WORKFLOW_BRANCH_ATTR}="${e(branch.branch_id)}"${selected ? '' : ' hidden'}>
    <div class="automation-workflow-branch-head">
      <div>
        <h3>${view.workflow.entry === 'record' ? 'Steps' : 'Its steps'}</h3>
        <p class="automation-workflow-branch-title">${e(label)}</p>
      </div>
      ${replay}
    </div>
    ${replay ? `<p id="${e(replayHint)}" class="automation-section-hint">Replay uses this version’s saved input with the current record and asks for approval again where required.</p>` : ''}
    ${state.replayError?.branch_id === branch.branch_id ? `<p class="automation-row-error" role="alert">${e(state.replayError.message)}</p>` : ''}
    ${started}
    <ol class="automation-workflow-steps">${branch.knots.map((knot) => knotEntry(knot, names)).join('')}</ol>
  </li>`;
};

/** Keep the workflow's current state and actions separate from the version being inspected. */
export const renderWorkflowPage = (
  state: WorkflowPageState, names: WorkflowPageNames, renderHeading?: (title: string) => string,
): string => {
  const view = state.view;
  const title = view ? workflowTitleWords(view, names) : 'Workflow';
  const heading = renderHeading?.(e(title)) ?? `<h2 class="automation-section-title">${e(title)}</h2>`;
  const header = `<header class="automation-detail-header automation-workflow-heading">${heading}`;
  if (view === undefined) {
    return header + '</header>' + (state.loadError !== null
      ? `<div class="automation-load-error" role="alert">Could not read this workflow: ${e(state.loadError)}
          <button type="button" class="automation-button" ${AUTOMATION_WORKFLOW_RETRY_ATTR}>Retry</button></div>`
      : '<p class="automation-section-hint" role="status">Loading…</p>');
  }
  if (view === null) {
    return header + '</header><p class="automation-section-hint">This workflow is no longer kept: a workflow goes 180 days after its last step.</p>';
  }
  const where = workflowHeaderState(view, names);
  const stalled = view.workflow.state === 'stalled';
  const stalledRun = stalled ? view.workflow.stall?.chain_id : undefined;
  const selected = selectedWorkflowBranch(view, state.selectedBranchId)?.branch_id;
  const versions = versionList(view, state, selected);
  return `<div class="automation-workflow" ${AUTOMATION_WORKFLOW_ATTR}="${e(view.workflow.workflow_id)}"
      data-state="${e(view.workflow.state ?? 'unchecked')}">
    ${header}
      <div class="automation-workflow-current">
        <div class="automation-workflow-where">
          <p class="automation-detail-state" data-armed="${where.armed}"><strong>${e(where.label)}</strong></p>
          ${where.detail ? `<p>${e(where.detail)}</p>` : ''}
        </div>
        ${stalled ? `<div class="automation-workflow-current-actions">
          <div class="automation-row-actions">
            ${stalledRun ? `<a ${AUTOMATION_WORKFLOW_STALLED_RUN_ATTR} href="${e(serializeLogsRunAddress({ runId: stalledRun }))}">Look at the run</a>` : ''}
            <button type="button" class="automation-button" ${AUTOMATION_WORKFLOW_CLOSE_ATTR} aria-describedby="automation-workflow-close-hint"
              ${state.closing || state.replaying !== null ? 'aria-disabled="true"' : ''}
              ${state.closing ? 'aria-busy="true"' : ''}>${state.closing ? 'Closing…' : 'Close workflow'}</button>
          </div>
          <p id="automation-workflow-close-hint" class="automation-section-hint">The next change to the record starts it again.</p>
        </div>` : ''}
      </div>
    </header>
    ${state.actionError !== null ? `<p class="automation-row-error" role="alert">${e(state.actionError)}</p>` : ''}
    ${state.loadError !== null ? `<p class="automation-row-error" role="alert">Could not read it again: ${e(state.loadError)}</p>` : ''}
    <div class="automation-workflow-layout${versions ? ' automation-workflow-with-versions' : ''}">
      ${versions}
      <section class="automation-detail-section automation-workflow-history" aria-label="Steps">
        ${view.branches.length > 0
          ? `<ol class="automation-workflow-branches">${view.branches.map((branch) =>
              branchEntry(branch, view, state, names, branch.branch_id === selected)).join('')}</ol>`
          : '<p class="automation-section-hint">Nothing of it is kept any more.</p>'}
      </section>
    </div>
  </div>`;
};

export interface WorkflowListState {
  /** As last read: null while the first read is on its way. */
  readonly workflows: readonly WorkflowSummary[] | null;
  readonly error: string | null;
}

export const WORKFLOW_STATUS_LABELS = {
  all: 'All statuses',
  owner: 'Waiting on you',
  stalled: 'Stalled',
  colleague: 'Waiting on a colleague',
  moving: 'Running',
  waiting: 'Waiting',
} as const;
export type WorkflowStatusFilter = keyof typeof WORKFLOW_STATUS_LABELS;

export const asWorkflowStatusFilter = (value: string | undefined): WorkflowStatusFilter =>
  value !== undefined && Object.hasOwn(WORKFLOW_STATUS_LABELS, value) ? value as WorkflowStatusFilter : 'all';

const workflowListStatus = (summary: WorkflowSummary): Exclude<WorkflowStatusFilter, 'all'> | null => {
  const state = summary.workflow.state;
  if (state === 'waiting') return summary.last?.held ?? 'waiting';
  return state === 'moving' || state === 'stalled' ? state : null;
};

/** Where a listed workflow is: the step that waits and for whom, the one running, or why it stalled. */
export const workflowSummaryWords = (summary: WorkflowSummary, names: WorkflowPageNames): string => {
  const last = summary.last;
  const step = last !== undefined ? stepName(last, names) : 'Its last step';
  switch (summary.workflow.state) {
    case 'waiting':
      return last?.held === 'owner' ? `${step}, waiting for you`
        : last?.held === 'colleague' ? `${step}, waiting for ${colleagueWords(last)}` : `${step}, waiting`;
    case 'moving': return `${step}, running`;
    case 'stalled': {
      const stall = summary.workflow.stall;
      if (stall === undefined) return `Stalled after ${step}`;
      return stalledReasonWords(stall, stall.recipe_id !== undefined ? names.recipeName(stall.recipe_id) : step, when(stall.at));
    }
    default: return step;
  }
};

/** One listed workflow: what it is the life of, linking to its page, and where it is. */
const listEntry = (summary: WorkflowSummary, names: WorkflowPageNames, showStatus = false): string => {
  const title = summary.workflow.record !== undefined
    ? stalledRecordWords({ record: summary.workflow.record, ...(summary.title !== undefined ? { title: summary.title } : {}) })
    : 'A workflow';
  const link = `<a class="automation-workflow-list-title" href="${e(workflowHref(summary.workflow.workflow_id))}">${e(title)}</a>`;
  const status = workflowListStatus(summary);
  const recipe = summary.last?.recipe_id;
  const step = recipe ? names.recipeName(recipe) : '';
  const check = status === 'colleague' ? summary.last?.waiting_on : undefined;
  const detail = !showStatus || (status === 'stalled' && summary.workflow.stall)
    ? workflowSummaryWords(summary, names)
    : [step, check].filter(Boolean).join(' · ');
  return `<li ${AUTOMATION_WORKFLOW_ENTRY_ATTR}="${e(summary.workflow.workflow_id)}" data-state="${e(summary.workflow.state ?? 'unchecked')}">
    ${link}
    ${showStatus ? `<span class="automation-workflow-row-status" data-status="${status ?? 'unknown'}">
      ${status === null ? 'Status unavailable' : WORKFLOW_STATUS_LABELS[status]}</span>`
      : ''}
    <p class="automation-workflow-list-where">${e(detail)}</p>
  </li>`;
};

interface WorkflowListOptions {
  readonly filters?: string;
  readonly status?: WorkflowStatusFilter;
  readonly recipeFiltered?: boolean;
}

/** The records' workflows not ended, each linking to its page: the section `#automation/workflows`. */
export const renderWorkflowList = (state: WorkflowListState, names: WorkflowPageNames, options: WorkflowListOptions = {}): string => {
  const statusFilter = options.status ?? 'all';
  const filtered = options.recipeFiltered === true || statusFilter !== 'all';
  const groupAttention = statusFilter === 'all' || statusFilter === 'waiting';
  const attention: WorkflowSummary[] = [];
  const open: WorkflowSummary[] = [];
  for (const summary of state.workflows ?? []) {
    const status = workflowListStatus(summary);
    const matches = statusFilter === 'waiting' ? summary.workflow.state === 'waiting'
      : statusFilter === 'all' || status === statusFilter;
    if (!matches) continue;
    const rows = groupAttention && (status === 'owner' || status === 'stalled') ? attention : open;
    rows.push(summary);
  }
  const count = attention.length + open.length;
  const list = (rows: readonly WorkflowSummary[], title?: string): string => rows.length === 0 ? '' : `
    <div class="automation-workflow-list-group">
      ${title ? `<h3>${title}</h3>` : ''}
      <ol class="automation-workflow-results" role="list"${title ? ` aria-label="${title}"` : ''}>
        ${rows.map(summary => listEntry(summary, names, true)).join('')}
      </ol>
    </div>`;
  return `<section class="automation-workflows" ${AUTOMATION_WORKFLOW_LIST_ATTR} aria-labelledby="automation-workflows-heading">
    <header class="automation-workflow-list-header">
      <h2 class="automation-section-title" id="automation-workflows-heading" tabindex="-1">Workflows</h2>
      ${state.workflows === null ? '' : `<span class="automation-workflow-count">${count} ${filtered ? 'shown' : 'open'}</span>`}
    </header>
    ${options.filters ?? ''}
    ${state.error !== null ? `<div class="automation-load-error" role="alert">Could not read the workflows: ${e(state.error)}
      <button type="button" class="automation-button" ${AUTOMATION_WORKFLOW_LIST_RETRY_ATTR}>Retry</button></div>` : ''}
    ${list(attention, 'Needs attention')}
    ${list(open, attention.length > 0 ? (statusFilter === 'waiting' ? 'Other waiting workflows' : 'Other open workflows') : undefined)}
    ${count > 0 || state.error !== null ? '' : `<p class="automation-section-hint" role="status">${state.workflows === null
      ? 'Loading…' : filtered ? 'No workflows match these filters.' : 'None of your records has a workflow open.'}</p>`}
  </section>`;
};

/** The overview's card (§20.7): the newest few of the records' open workflows, but those Needs you already shows as
 *  stalled, each linking to its page, and the way to all of them. Nothing while none is read, or when none is left. */
export const renderOverviewWorkflows = (
  state: WorkflowListState, shownElsewhere: ReadonlySet<string>, names: WorkflowPageNames,
): string => {
  if (state.workflows === null) return '';
  const open = state.workflows.filter((summary) => !shownElsewhere.has(summary.workflow.workflow_id));
  if (open.length === 0) return '';
  return `<section class="automation-workflows" ${AUTOMATION_OVERVIEW_WORKFLOWS_ATTR} aria-labelledby="automation-overview-workflows-heading">
    <h2 class="automation-group-heading" id="automation-overview-workflows-heading">Workflows</h2>
    <ol class="automation-workflow-list">${open.slice(0, OVERVIEW_WORKFLOWS_SHOWN).map((summary) => listEntry(summary, names)).join('')}</ol>
    <p class="automation-workflow-all"><a href="${e(serializeShellRoute('automation', WORKFLOWS_SECTION))}">All open workflows
      (${state.workflows.length})</a></p>
  </section>`;
};

/** What one workflow follows, in the owner's words (as a dish group's dialog says it). */
const ENTRY_WORDS: Readonly<Record<WorkflowEntry, string>> = {
  record: 'Each record, across its changes',
  occurrence: 'Each start, on its own',
};
/** A dish's page: what one workflow of it follows (§20.1). A dish of its own chooses; a dish in a group follows its
 *  group's choice, made in the group's dialog. */
export const renderDishWorkflowField = (
  dish: Pick<Dish, 'dish_id' | 'group_id' | 'workflow_entry'>,
  state: { readonly editable: boolean; readonly saving: boolean; readonly error: string | null },
): string => {
  if (dish.group_id !== undefined && dish.group_id !== null && dish.group_id !== '') {
    return e('Set on its group, for all of its dishes');
  }
  const chosen = dish.workflow_entry ?? '';
  if (!state.editable) return e(chosen === '' ? 'As its trigger starts it' : ENTRY_WORDS[chosen]);
  const option = (value: WorkflowEntry | '', words: string): string =>
    `<option value="${value}" ${chosen === value ? 'selected' : ''}>${e(words)}</option>`;
  return `<div class="automation-dish-workflow">
    <select ${AUTOMATION_DISH_WORKFLOW_ATTR}="${e(dish.dish_id)}" aria-label="What one workflow of this dish follows"
      aria-describedby="automation-dish-workflow-hint" ${state.saving ? 'aria-busy="true"' : ''}>
      ${option('', 'As its trigger starts it')}${option('record', ENTRY_WORDS.record)}${option('occurrence', ENTRY_WORDS.occurrence)}
    </select>
    ${state.saving ? '<span class="automation-section-hint" role="status">Saving…</span>' : ''}
    <small class="automation-section-hint" id="automation-dish-workflow-hint">As its trigger starts it: a change to a record
      follows that record; a schedule or a run by hand starts its own.</small>
    ${state.error !== null ? `<p class="automation-row-error" role="alert">${e(state.error)}</p>` : ''}
  </div>`;
};

/** The page's state as the route's own heading reads it ("Stalled", "Waiting for you"), and its tone. */
export const workflowHeaderState = (
  view: WorkflowView, names: WorkflowPageNames,
): { readonly label: string; readonly detail?: string; readonly armed: 'on' | 'off' | 'tripped' | 'waiting' } => {
  const armed = view.workflow.state === 'moving' ? 'on'
    : view.workflow.state === 'waiting' ? 'waiting'
      : view.workflow.state === 'stalled' ? 'tripped' : 'off';
  return { ...workflowStateWords(view, names), armed };
};

/** Styles for the page, beside the route's own. */
export const WORKFLOW_VIEW_STYLES = `
.automation-workflows { display: grid; gap: 8px; min-width: 0; }
.automation-workflow-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.automation-workflow-list > li {
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
  padding: 10px 12px; min-width: 0; display: grid; gap: 2px;
}
/* Over the route's own size for links ([data-recued-automation-route] a): the title reads as the entry's name. */
.automation-workflow-list > li > a.automation-workflow-list-title {
  font-weight: 600; font-size: inherit; justify-content: flex-start; overflow-wrap: anywhere;
}
.automation-workflow-list-where { margin: 0; overflow-wrap: anywhere; }
.automation-workflow-all { margin: 0; font-size: 13px; }
[data-recued-automation-route] [${AUTOMATION_WORKFLOW_LIST_ATTR}] { gap: 12px; }
.automation-workflow-list-header {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
}
[data-recued-automation-route] .automation-workflow-list-header > .automation-section-title {
  margin: 0; font-size: 20px; letter-spacing: -.02em;
}
.automation-workflow-count { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.automation-workflow-list-group { display: grid; gap: 6px; min-width: 0; }
.automation-workflow-list-group > h3 { margin: 0; font-size: 14px; font-weight: 650; }
.automation-workflow-results {
  margin: 0; padding: 0; list-style: none;
  background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
}
.automation-workflow-results > li {
  display: grid; grid-template-columns: minmax(0, 1fr); align-items: center; gap: 2px;
  padding: 3px 12px 9px; min-width: 0;
}
.automation-workflow-results > li + li { border-top: 1px solid var(--border); }
[data-recued-automation-route] .automation-workflow-results .automation-workflow-list-title {
  min-width: 0; width: fit-content; max-width: 100%;
  font-size: 14px; font-weight: 650; justify-content: flex-start; overflow-wrap: anywhere;
}
.automation-workflow-row-status {
  justify-self: start; padding: 2px 7px; border-radius: 5px;
  background: var(--surface-sunk); color: var(--fg); font-size: 12px; font-weight: 600;
  overflow-wrap: anywhere;
}
.automation-workflow-row-status[data-status="owner"] { background: var(--accent-weak); }
.automation-workflow-row-status[data-status="stalled"] { border-inline-start: 2px solid var(--danger); }
.automation-workflow-results .automation-workflow-list-where { color: var(--muted); font-size: 13px; }
.automation-workflow-results .automation-workflow-list-where:empty { display: none; }
@media (min-width: 760px) {
  .automation-workflow-results > li {
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 10rem) minmax(0, 1.35fr);
    column-gap: 14px; padding: 2px 12px;
  }
}
.automation-dish-workflow { display: grid; gap: 4px; min-width: 0; }
.automation-dish-workflow select { max-width: 100%; min-height: 36px; }
.automation-workflow { display: grid; gap: 12px; min-width: 0; }
[data-recued-automation-route] .automation-workflow-heading {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding-block: 14px;
}
.automation-workflow-heading > .automation-section-title { justify-self: start; }
.automation-workflow-current {
  display: flex; flex-wrap: wrap; align-items: center;
  justify-content: space-between; gap: 8px 16px;
}
.automation-workflow-where { flex: 1 1 15rem; min-width: 0; overflow-wrap: anywhere; }
.automation-workflow-where > p { margin: 0; }
.automation-workflow-where > .automation-detail-state { width: fit-content; padding-block: 0; margin-bottom: 4px; }
.automation-workflow-current-actions .automation-row-actions { justify-content: flex-start; }
.automation-workflow-current-actions > p { margin: 4px 0 0; }
[data-recued-automation-route] a[${AUTOMATION_WORKFLOW_STALLED_RUN_ATTR}] {
  padding-inline: 12px; background: var(--accent-weak); font-weight: 650;
}
.automation-workflow-layout { display: grid; gap: 12px 20px; align-items: start; }
.automation-workflow-versions {
  min-width: 0; margin: 0; padding: 0; border: 0;
}
.automation-workflow-versions > legend { padding: 0; margin-bottom: 6px; font-weight: 650; }
[${AUTOMATION_WORKFLOW_VERSIONS_ATTR}] {
  display: flex; gap: 6px; overflow: auto; scrollbar-width: thin; padding: 2px;
}
.automation-workflow-version {
  position: relative; box-sizing: border-box; flex: 0 0 auto; display: grid; align-content: start;
  gap: 2px; min-width: 0; min-height: var(--wc-control-h, 44px); padding: 5px 9px;
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--wc-radius, 9px);
  color: var(--fg); cursor: pointer; line-height: 1.3;
}
.automation-workflow-version input { position: absolute; inline-size: 1px; block-size: 1px; opacity: 0; }
.automation-workflow-version:has(:checked) { border-color: var(--accent); background: var(--accent-weak); }
.automation-workflow-version:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
.automation-workflow-version :is(time, span) { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.automation-workflow-history .automation-section-hint { margin: 0; }
.automation-workflow-branches { list-style: none; margin: 0; padding: 0; }
.automation-workflow-branches > li {
  min-width: 0; display: grid; gap: 6px;
}
.automation-workflow-branches > li[hidden] { display: none; }
.automation-workflow-branch-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; min-width: 0; }
.automation-workflow-branch-head > div { flex: 1 1 9rem; min-width: 0; }
.automation-workflow-branch-head h3 { margin: 0; font-size: 15px; }
.automation-workflow-branch-title { margin: 2px 0 0; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.automation-workflow-replayed { margin: 0; font-size: 13px; }
.automation-workflow-steps { margin: 0; padding-left: 1.4em; display: grid; gap: 6px; }
.automation-workflow-steps > li { min-width: 0; }
.automation-workflow-step { margin: 0; display: flex; flex-wrap: wrap; gap: 2px 8px; overflow-wrap: anywhere; }
.automation-workflow-exit { color: var(--fg-muted, inherit); }
.automation-workflow-steps > li[data-outcome="refused"] .automation-workflow-exit,
.automation-workflow-steps > li[data-outcome="failed"] .automation-workflow-exit { color: var(--danger); }
.automation-workflow-decided { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.automation-workflow-meta { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; font-size: 13px; }
.automation-workflow-back { grid-area: 1 / 3; justify-self: end; min-height: var(--wc-control-h, 44px); }
@media (max-width: 560px) {
  .automation-workflow-version { flex-basis: calc((100% - 6px) / 2); }
  .automation-workflow { gap: 10px; }
  [data-recued-automation-route] :is(.automation-workflow-heading, .automation-workflow-history) { padding-block: 12px; }
}
@media (min-width: 1280px) and (hover: hover) and (pointer: fine) {
  .automation-workflow-with-versions { grid-template-columns: minmax(12rem, 24%) minmax(0, 1fr); }
  [${AUTOMATION_WORKFLOW_VERSIONS_ATTR}] { flex-direction: column; }
}
`;
