/** D-410 ruling 23, step 23c — NEEDS YOU'S STALLED WORKFLOWS (§20.2, §20.8).
 *
 *  A record's workflow (a bill, a deal, an order) with nothing moving or waiting while its record is still open: each
 *  with the exit that left it so ("You declined Pay the bill on Dec 5", "Nothing since Pay the bill on Dec 5"), a link to
 *  that run in Logs, and Close, which ends it until its record's next change starts it again. Below them, the owner's
 *  setting: how long a workflow whose steps all went through stays quiet before it shows here. One a refusal, a failure
 *  or an approval nobody answered left shows at once. Pure markup from the page's state. */
import type { StalledWorkflow } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';

import { serializeLogsRunAddress, serializeShellRoute } from '../shell/route.js';

/** The stalled workflows' card. */
export const AUTOMATION_STALLED_ATTR = 'data-recued-automation-stalled';
/** One entry. Value = its workflow's id. */
export const AUTOMATION_STALLED_ENTRY_ATTR = 'data-recued-stalled-workflow';
/** Close. Value = the workflow's id. */
export const AUTOMATION_STALLED_CLOSE_ATTR = 'data-recued-stalled-close';
/** The quiet period's hours. */
export const AUTOMATION_STALLED_QUIET_ATTR = 'data-recued-stalled-quiet';
/** Save the quiet period. */
export const AUTOMATION_STALLED_QUIET_SAVE_ATTR = 'data-recued-stalled-quiet-save';

export interface StalledViewState {
  readonly workflows: readonly StalledWorkflow[];
  /** The owner's quiet period, as the server last said it. */
  readonly quiet_after_hours: number;
  /** Workflows whose Close is on its way. */
  readonly closing: ReadonlySet<string>;
  readonly savingQuiet: boolean;
  readonly error: string | null;
}

export interface StalledViewNames {
  /** A recipe's name, from the page's own lists. */
  readonly recipeName: (recipe_id: string) => string;
}

const WORK_WORDS: Readonly<Record<string, string>> = {
  task: 'Task', note: 'Note', commitment: 'Commitment', project: 'Project', booking: 'Booking', asset: 'Asset',
};
const words = (slug: string): string => slug.replace(/_/gu, ' ');
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** What the workflow is the life of: its kind, and its name where it has one ("Task: Pay the rent", "Hubspot deal:
 *  Acme renewal", "Order"). */
export const stalledRecordWords = (workflow: Pick<StalledWorkflow, 'record' | 'title'>): string => {
  const { record } = workflow;
  const kind = record.kind === 'work' ? WORK_WORDS[record.entity] ?? capital(words(record.entity))
    : record.kind === 'records' ? capital(words(record.entity))
      : record.kind === 'vendor' ? `${capital(record.vendor)} ${words(record.entity)}`
        : capital(words(record.type));
  const title = workflow.title?.trim();
  return title !== undefined && title !== '' ? `${kind}: ${title}` : kind;
};

/** Why it stalled, in the owner's words: the exit of the step that left it so, and when. */
export const stalledReasonWords = (stall: StalledWorkflow['stall'], recipe: string, when: string): string =>
  capital(reasonOf(stall, recipe, when));
const reasonOf = (stall: StalledWorkflow['stall'], recipe: string, when: string): string => {
  switch (stall.reason) {
    case 'refused_by_owner': return `You declined ${recipe} on ${when}`;
    case 'refused_by_colleague': return `A colleague said no to ${recipe} on ${when}`;
    case 'refused_by_check': return `One of your checks refused ${recipe} on ${when}`;
    case 'nobody_answered': return `Nobody answered in time for ${recipe} on ${when}`;
    case 'failed': return `${recipe} failed on ${when}`;
    case 'replaced': return `A newer version replaced ${recipe} on ${when}`;
    case 'done': return `Nothing since ${recipe} on ${when}`;
    default: return `Stopped after ${recipe} on ${when}`;
  }
};

const when = (at: number): string => formatClientDateTime(at, { includeSeconds: false });

const entry = (workflow: StalledWorkflow, state: StalledViewState, names: StalledViewNames): string => {
  const record = stalledRecordWords(workflow);
  const recipe = workflow.stall.recipe_id !== undefined ? names.recipeName(workflow.stall.recipe_id) : 'its last step';
  const closing = state.closing.has(workflow.workflow_id);
  return `<li ${AUTOMATION_STALLED_ENTRY_ATTR}="${e(workflow.workflow_id)}" data-reason="${e(workflow.stall.reason)}">
    <p class="automation-stalled-title">${e(record)}</p>
    <p class="automation-stalled-reason">${e(stalledReasonWords(workflow.stall, recipe, when(workflow.stall.at)))}</p>
    <div class="automation-stalled-actions">
      <a href="${e(serializeShellRoute('automation', 'workflows', workflow.workflow_id))}">Open the workflow</a>
      <a href="${e(serializeLogsRunAddress({ runId: workflow.stall.chain_id }))}">Look at the run</a>
      <button type="button" class="automation-button" ${AUTOMATION_STALLED_CLOSE_ATTR}="${e(workflow.workflow_id)}"
        aria-label="${e(`Close ${record}`)}" ${closing ? 'aria-disabled="true" aria-busy="true"' : ''}>${closing ? 'Closing…' : 'Close'}</button>
    </div>
  </li>`;
};

/** The card: shown while any is stalled, and under Needs you also with none, where the quiet period is set. */
export const renderStalledView = (
  state: StalledViewState, names: StalledViewNames, opts: { readonly showEmpty: boolean },
): string => {
  if (state.workflows.length === 0 && state.error === null && !opts.showEmpty) return '';
  const hours = Number.isFinite(state.quiet_after_hours) ? state.quiet_after_hours : 24;
  const list = state.workflows.length > 0
    ? `<ol class="automation-stalled-list">${state.workflows.map((workflow) => entry(workflow, state, names)).join('')}</ol>`
    : '<p class="automation-section-hint">Nothing is stalled.</p>';
  return `<section class="automation-stalled" ${AUTOMATION_STALLED_ATTR} aria-labelledby="automation-stalled-heading">
    <h2 class="automation-group-heading" id="automation-stalled-heading">Stalled</h2>
    <p class="automation-section-hint">Nothing is moving or waiting in these, and what they work on is still open. Close
      one you are done with: its next change starts it again.</p>
    ${state.error !== null ? `<p class="automation-row-error" role="alert">${e(state.error)}</p>` : ''}
    ${list}
    <div class="automation-stalled-quiet">
      <label>Show one whose steps all went through after
        <input type="number" min="0" max="8760" step="1" inputmode="numeric" value="${e(String(hours))}"
          ${AUTOMATION_STALLED_QUIET_ATTR} ${state.savingQuiet ? 'disabled' : ''}>
        hours with nothing happening</label>
      <button type="button" class="automation-button" ${AUTOMATION_STALLED_QUIET_SAVE_ATTR}
        ${state.savingQuiet ? 'aria-disabled="true" aria-busy="true"' : ''}>${state.savingQuiet ? 'Saving…' : 'Save'}</button>
    </div>
  </section>`;
};

/** Styles for the card, beside the page's own. */
export const STALLED_VIEW_STYLES = `
.automation-stalled { margin: 0 0 12px; display: grid; gap: 8px; min-width: 0; }
.automation-stalled-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.automation-stalled-list > li {
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
  padding: 10px 12px; min-width: 0; display: grid; gap: 2px;
}
.automation-stalled-title { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.automation-stalled-reason { margin: 0; overflow-wrap: anywhere; }
.automation-stalled-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-top: 4px; font-size: 13px; }
.automation-stalled-quiet { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 13px; min-width: 0; }
.automation-stalled-quiet label { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.automation-stalled-quiet input { width: 5.5em; min-height: 32px; box-sizing: border-box; }
`;
