/** D-410 ruling 22, step 3c — AUTOMATION'S DONE: each chain that finished (a run, or a call of the owner's own
 *  conversation), newest first, seven days at a time, with who let its held actions through.
 *
 *  The owner (2026-12-05): "Done next to Logs, first page 7 days, more -> next, ... group one full chain per entry
 *  instead of individual checkpoint, I guess it is the final completed time in this case". One entry per chain, at the
 *  time it finished; "Show the 7 days before" reads the next page (`execution.done.list`). Logs keeps every run: a run's
 *  entry links to its page there, a call's to its chat. Pure markup from the page's state.
 *
 *  D-410 ruling 23, step 23e — one entry per workflow (§20.7): the chains of one workflow in the days read are one
 *  entry, at its newest's place and time, named by its record (or with none, its first step's automation and when it
 *  opened), its steps oldest first, with a link to its own page. A chain of no workflow is its own entry, as before. */
import type { DoneChain, DoneChainWorkflow, DonePage, RunDecisionConversation, RunExitReason } from '@recued/contracts';
import { e, formatClientDateTime } from '@recued/ui-shared';

import { serializeChatSessionAddress, serializeLogsRunAddress, serializeShellRoute } from '../shell/route.js';
import { runDecisionWords } from './run-decision-words.js';
import { stalledRecordWords } from './stalled-view.js';
import { workflowHref } from './workflow-view.js';

/** The Done list. */
export const AUTOMATION_DONE_ATTR = 'data-recued-automation-done';
/** One entry. Value = its chain's id (a run's id, or a held call's hold id). */
export const AUTOMATION_DONE_ENTRY_ATTR = 'data-recued-done-chain';
/** "Show the 7 days before". */
export const AUTOMATION_DONE_MORE_ATTR = 'data-recued-done-more';
/** Read the first page again after it failed. */
export const AUTOMATION_DONE_RETRY_ATTR = 'data-recued-done-retry';
/** D-410 ruling 23, step 23e — a workflow's entry. Value = the workflow's id. */
export const AUTOMATION_DONE_WORKFLOW_ATTR = 'data-recued-done-workflow';
/** One step of a workflow's entry. Value = its chain's id. */
export const AUTOMATION_DONE_STEP_ATTR = 'data-recued-done-step';
export const AUTOMATION_DONE_HEADING_ATTR = 'data-recued-done-heading';
export const AUTOMATION_DONE_CONTROL_ATTR = 'data-recued-done-control';
export const AUTOMATION_DONE_TOGGLE_ATTR = 'data-recued-done-toggle';

export interface DoneViewState {
  /** The pages read so far, newest first: the seven days before now, then each seven before. */
  readonly pages: readonly DonePage[];
  readonly loading: boolean;
  readonly error: string | null;
}

export interface DoneViewNames {
  /** A run's title, from the page's own lists: its recipe's name, with its dish's when it has one of several. */
  readonly runTitle: (run: NonNullable<DoneChain['run']>) => string;
  /** D-410 ruling 23, step 23e — a recipe's name, which names a workflow with no record. */
  readonly recipeName?: (recipe_id: string) => string;
}

/** D-410 ruling 23, step 23e — Done's entries: each workflow once, where its newest chain is, with its chains newest
 *  first; a chain of no workflow, its own. */
export type DoneEntry =
  | { readonly kind: 'chain'; readonly chain: DoneChain }
  | { readonly kind: 'workflow'; readonly workflow: DoneChainWorkflow; readonly chains: readonly DoneChain[] };
export const doneEntries = (chains: readonly DoneChain[]): DoneEntry[] => {
  const entries: Array<DoneEntry | { kind: 'workflow'; workflow: DoneChainWorkflow; chains: DoneChain[] }> = [];
  const groups = new Map<string, { kind: 'workflow'; workflow: DoneChainWorkflow; chains: DoneChain[] }>();
  for (const chain of chains) {
    if (chain.workflow === undefined) {
      entries.push({ kind: 'chain', chain });
      continue;
    }
    const group = groups.get(chain.workflow.workflow_id);
    if (group !== undefined) {
      group.chains.push(chain);
      continue;
    }
    const made = { kind: 'workflow' as const, workflow: chain.workflow, chains: [chain] };
    groups.set(chain.workflow.workflow_id, made);
    entries.push(made);
  }
  return entries;
};

/** What a workflow is the life of: its record, or with none, its first step's automation and when it opened. */
export const doneWorkflowTitle = (workflow: DoneChainWorkflow, names: DoneViewNames): string => {
  if (workflow.record !== undefined) {
    return stalledRecordWords({ record: workflow.record, ...(workflow.title !== undefined ? { title: workflow.title } : {}) });
  }
  const first = workflow.first_recipe_id !== undefined
    ? names.recipeName?.(workflow.first_recipe_id) ?? workflow.first_recipe_id : 'A workflow';
  return `${first}, ${when(workflow.opened_at)}`;
};

const OUTCOME_WORDS: Readonly<Record<DoneChain['outcome'], string>> = {
  done: 'Done',
  refused: 'Refused',
  failed: 'Failed',
};

const DECIDERS = 'you, a colleague, or one of your checks or lifts';

/** D-410 ruling 23, step 23a — why it ended, where its decisions do not already say: a Deny, a colleague's no, a check,
 *  or an approval nobody answered. A reason this page does not know (a newer server's) says nothing. */
const REASON_WORDS: Partial<Readonly<Record<RunExitReason, string>>> = {
  refused_by_owner: 'You declined',
  refused_by_colleague: 'A colleague said no',
  refused_by_check: 'One of your checks refused it',
  nobody_answered: 'Nobody answered in time',
  // D-410 ruling 23, step 23d — its approval withdrawn for a newer version of the record (§20.4).
  replaced: 'A newer version replaced it',
};

/** The entry's line: who decided, and, when an approval expired with nobody answering, that too. */
const linesOf = (chain: DoneChain): string | undefined => {
  const decided = runDecisionWords(chain.decisions);
  const reason = chain.reason !== undefined ? REASON_WORDS[chain.reason] : undefined;
  if (decided === undefined) return reason;
  // A colleague's silence is already said by their decision; the owner's own, after it, is not.
  const saidExpired = chain.decisions.some((decision) => decision.colleague?.answer === 'expired');
  return chain.reason === 'nobody_answered' && !saidExpired ? `${decided}, then nobody answered in time` : decided;
};

/** Where a call came from, in words: the app's chat, a messenger's or the email chat, or another conversation. */
export const conversationWords = (conversation: RunDecisionConversation | undefined): string => {
  if (conversation?.channel === 'chat') return 'From your chat';
  const vendor = conversation?.channel === 'messenger' ? conversation.vendor ?? '' : '';
  if (vendor === 'email') return 'From your email chat';
  if (vendor !== '') return `From your ${vendor.charAt(0).toUpperCase()}${vendor.slice(1)} chat`;
  return 'From one of your conversations';
};

const when = (at: number): string => formatClientDateTime(at, { includeSeconds: false });

/** Its outcome, in a word: an approval nobody answered says so, and so does one a newer version replaced (step 23d),
 *  which nobody refused. */
const outcomeLabel = (chain: DoneChain): string =>
  chain.reason === 'nobody_answered' ? 'No answer' : chain.reason === 'replaced' ? 'Replaced' : OUTCOME_WORDS[chain.outcome];
const reviewLink = (key: string, href: string, label: string): string =>
  `<a class="automation-done-review" ${AUTOMATION_DONE_CONTROL_ATTR}="${e(key)}" href="${e(href)}">${e(label)}</a>`;
/** Where a chain is kept: a run's page in Logs, or a call's chat. */
const chainLink = (chain: DoneChain): string => {
  const key = `chain:${chain.chain_id}`;
  if (chain.run !== undefined) return reviewLink(key, serializeLogsRunAddress({ runId: chain.chain_id }), 'Look at the run');
  const sessionId = chain.conversation?.session_id;
  return sessionId ? reviewLink(key, serializeChatSessionAddress({ sessionId }), 'Open the chat') : '';
};
const chainTitle = (chain: DoneChain, names: DoneViewNames): string =>
  chain.run !== undefined ? names.runTitle(chain.run) : conversationWords(chain.conversation);

const summary = (chain: DoneChain, title: string, actions: string): string => {
  const words = linesOf(chain);
  return `<div class="automation-done-summary">
    <div>
      <p class="automation-done-title">${e(title)}</p>
      <div class="automation-done-head">
        <span class="automation-done-outcome automation-done-outcome--${e(chain.outcome)}">${e(outcomeLabel(chain))}</span>
        <time datetime="${e(new Date(chain.finished_at).toISOString())}">${e(when(chain.finished_at))}</time>
      </div>
      ${words !== undefined ? `<p class="automation-done-words">${e(words)}</p>` : ''}
    </div>
    ${actions ? `<div class="automation-done-actions">${actions}</div>` : ''}
  </div>`;
};

/** A workflow's entry: its newest outcome and time, what it is the life of, each step oldest first, and its page. */
const workflowEntry = (workflow: DoneChainWorkflow, chains: readonly DoneChain[], names: DoneViewNames, open: boolean): string => {
  const newest = chains[0]!;
  const id = workflow.workflow_id;
  const stepsId = `automation-done-steps-${encodeURIComponent(id)}`;
  const actions = reviewLink(`workflow:${id}`, workflowHref(id), 'Open the workflow')
    + `<button type="button" class="automation-button" ${AUTOMATION_DONE_TOGGLE_ATTR}="${e(id)}"
        ${AUTOMATION_DONE_CONTROL_ATTR}="${e(`steps:${id}`)}" aria-controls="${e(stepsId)}" aria-expanded="${open}">
        ${open ? 'Hide' : 'Show'} ${chains.length} ${chains.length === 1 ? 'step' : 'steps'}
      </button>`;
  const steps = [...chains].reverse().map((chain) => {
    const words = linesOf(chain);
    const link = chainLink(chain);
    return `<li ${AUTOMATION_DONE_STEP_ATTR}="${e(chain.chain_id)}" data-outcome="${e(chain.outcome)}">
      <p class="automation-done-step"><strong>${e(chainTitle(chain, names))}</strong>
        <span class="automation-done-step-outcome">${e(outcomeLabel(chain))}</span>
        <time datetime="${e(new Date(chain.finished_at).toISOString())}">${e(when(chain.finished_at))}</time></p>
      ${words !== undefined ? `<p class="automation-done-words">${e(words)}</p>` : ''}
      ${link !== '' ? `<p class="automation-done-link">${link}</p>` : ''}
    </li>`;
  }).join('');
  return `<li ${AUTOMATION_DONE_WORKFLOW_ATTR}="${e(id)}" data-outcome="${e(newest.outcome)}" tabindex="-1">
    ${summary(newest, doneWorkflowTitle(workflow, names), actions)}
    <ol class="automation-done-steps" id="${e(stepsId)}"${open ? '' : ' hidden'}>${steps}</ol>
  </li>`;
};

const entry = (chain: DoneChain, names: DoneViewNames): string =>
  `<li ${AUTOMATION_DONE_ENTRY_ATTR}="${e(chain.chain_id)}" data-outcome="${e(chain.outcome)}" tabindex="-1">
    ${summary(chain, chainTitle(chain, names), chainLink(chain))}
  </li>`;

export const renderDoneView = (state: DoneViewState, names: DoneViewNames, layout?: {
  readonly filter: string;
  readonly expanded: ReadonlySet<string>;
}): string => {
  const oldest = state.pages[state.pages.length - 1];
  const newest = state.pages[0];
  const range = oldest && newest
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).formatRange(oldest.from, newest.before)
    : '';
  const toolbar = `<header class="automation-done-toolbar"><div>
    <h2 class="automation-section-title" tabindex="-1" ${AUTOMATION_DONE_HEADING_ATTR}>Done</h2>
    ${range ? `<p class="automation-done-range">${e(range)}</p>` : ''}
    </div>${layout?.filter ?? ''}</header>`;
  const logs = `<a href="${e(serializeShellRoute('logs'))}">Logs</a>`;
  if (!oldest) {
    if (state.error !== null) {
      return `${toolbar}<div class="automation-load-error" role="${state.loading ? 'status' : 'alert'}">
        <span>Could not read what finished: ${e(state.error)}</span>
        <button type="button" class="automation-button" ${AUTOMATION_DONE_RETRY_ATTR} ${AUTOMATION_DONE_CONTROL_ATTR}="retry"
          ${state.loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${state.loading ? 'Retrying…' : 'Retry'}</button>
      </div>`;
    }
    return toolbar + '<p class="automation-section-hint" role="status">Loading what finished…</p>';
  }
  const chains = state.pages.flatMap((page) => page.chains);
  const leftOut = state.pages.reduce((sum, page) => sum + Math.max(0, page.total - page.chains.length), 0);
  const since = when(oldest.from);
  const list = chains.length === 0
    ? `<p class="automation-section-hint" ${AUTOMATION_DONE_ATTR}>Nothing that ${DECIDERS} decided has finished since ${e(since)}.</p>`
    : `<ol class="automation-done" ${AUTOMATION_DONE_ATTR}>${doneEntries(chains).map((shown) => (shown.kind === 'chain'
      ? entry(shown.chain, names)
      : workflowEntry(shown.workflow, shown.chains, names, layout?.expanded.has(shown.workflow.workflow_id) ?? false))).join('')}</ol>`;
  const more = oldest.older
    ? `<button type="button" class="automation-button" ${AUTOMATION_DONE_MORE_ATTR} ${AUTOMATION_DONE_CONTROL_ATTR}="more"
        ${state.loading ? 'aria-disabled="true" aria-busy="true"' : ''}>${state.loading ? 'Reading…' : 'Show the 7 days before'}</button>`
    : '';
  return `${toolbar}
    ${list}
    ${leftOut > 0 || state.error !== null || more ? `<div class="automation-done-more">
      ${leftOut > 0 ? `<p class="automation-section-hint">Not shown: ${leftOut} more from busy days. ${logs} has every run.</p>` : ''}
      ${state.error !== null ? `<p class="automation-row-error" role="alert">Could not read the days before: ${e(state.error)}</p>` : ''}
      ${more}
    </div>` : ''}`;
};

/** Styles for Done, beside the page's own. */
export const DONE_VIEW_STYLES = `
.automation-done { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 8px; }
.automation-done-toolbar {
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 18rem);
  align-items: end; gap: 8px 16px; margin-bottom: 8px;
}
.automation-done-toolbar .automation-section-title { margin: 0; font-size: 18px; }
.automation-done-range { margin: 2px 0 0; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.automation-done-filter { display: grid; gap: 4px; min-width: 0; }
.automation-done-filter .ref-picker { min-width: 0; }
.automation-done > li {
  border: 1px solid var(--border); border-radius: 10px; background: var(--surface);
  padding: 10px 12px; min-width: 0;
}
.automation-done-summary { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 16px; }
.automation-done-actions { display: flex; flex-wrap: wrap; gap: 6px; }
[data-recued-automation-route] .automation-done-review,
.automation-done-actions .automation-button, .automation-done-more .automation-button {
  min-height: var(--wc-control-h, 40px);
}
[data-recued-automation-route] .automation-done-review {
  max-width: 100%; padding: 4px 10px; border-radius: var(--wc-radius, 9px);
  background: var(--accent-weak); font-weight: 650; overflow-wrap: anywhere;
}
.automation-done-summary .automation-button { border-radius: var(--wc-radius, 9px); }
.automation-done-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 12px; color: var(--muted); }
.automation-done-outcome { font-weight: 600; color: var(--fg); }
.automation-done-outcome--refused, .automation-done-outcome--failed { color: var(--danger); }
.automation-done-title { margin: 0 0 2px; font-weight: 650; overflow-wrap: anywhere; }
.automation-done-words { margin: 2px 0 0; overflow-wrap: anywhere; }
.automation-done-link { margin: 4px 0 0; font-size: 13px; }
.automation-done-steps { margin: 8px 0 0; padding: 8px 0 0 1.4em; border-top: 1px solid var(--border); display: grid; gap: 6px; }
.automation-done-steps[hidden] { display: none; }
.automation-done-steps > li { min-width: 0; }
.automation-done-step { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; overflow-wrap: anywhere; }
.automation-done-step time { font-size: 12px; color: var(--muted); }
.automation-done-steps > li[data-outcome="refused"] .automation-done-step-outcome,
.automation-done-steps > li[data-outcome="failed"] .automation-done-step-outcome { color: var(--danger); }
.automation-done-more { margin-top: 12px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
@media (max-width: 560px) {
  .automation-done-toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .automation-done-summary { grid-template-columns: minmax(0, 1fr); }
  .automation-done > li { padding-block: 8px; }
}
.automation-chip--link { display: inline-flex; align-items: center; gap: 2px; text-decoration: none; }
`;
