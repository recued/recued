/** D-410 ruling 22, step 3c — Automation's Done, as markup: one entry per chain that finished, newest first, seven days a
 *  page, each saying how it ended, when, what it was, and who decided. */
import { describe, expect, it } from 'vitest';
import type { DoneChain, DonePage } from '@recued/contracts';

import { serializeChatSessionAddress, serializeLogsRunAddress, serializeShellRoute } from '../../shell/route.js';
import {
  AUTOMATION_DONE_ATTR, AUTOMATION_DONE_ENTRY_ATTR, AUTOMATION_DONE_MORE_ATTR, AUTOMATION_DONE_RETRY_ATTR,
  AUTOMATION_DONE_STEP_ATTR, AUTOMATION_DONE_WORKFLOW_ATTR, conversationWords, doneEntries, doneWorkflowTitle,
  renderDoneView,
} from '../done-view.js';
import { workflowHref } from '../workflow-view.js';

const NOW = 1_800_000_000_000;
const WEEK = 7 * 24 * 3_600_000;
const page = (chains: DoneChain[], over: Partial<DonePage> = {}): DonePage =>
  ({ chains, from: NOW - WEEK, before: NOW, total: chains.length, older: false, ...over });
const names = { runTitle: (run: NonNullable<DoneChain['run']>) => `Pay the bill (${run.recipe_id})` };
const BOSS_YES = { decision_id: 'd1', chain_id: 'run-1', at: NOW - 3_000, by: 'colleague', verdict: 'let_through',
  colleague: { name: 'The boss\'s yes', answer: 'yes', by: 'boss@acme.test' } } as const;

describe('D-410 ruling 22, step 3c — Done, as the owner reads it', () => {
  it('a run: done, when it finished, its recipe, who decided, and its page in Logs', () => {
    const html = renderDoneView({ pages: [page([{ chain_id: 'run-1', finished_at: NOW - 1_000, outcome: 'done',
      run: { recipe_id: 'pay-bills', commit_status: 'succeeded' },
      decisions: [BOSS_YES, { decision_id: 'd2', chain_id: 'run-1', at: NOW - 2_000, by: 'owner', verdict: 'let_through' }] }])],
    loading: false, error: null }, names);
    expect(html).toContain(`<ol class="automation-done" ${AUTOMATION_DONE_ATTR}>`);
    expect(html).toContain(`${AUTOMATION_DONE_ENTRY_ATTR}="run-1" data-outcome="done"`);
    expect(html).toContain('>Done</span>');
    expect(html).toContain(`datetime="${new Date(NOW - 1_000).toISOString()}"`);
    expect(html).toContain('Pay the bill (pay-bills)');
    expect(html).toContain('boss@acme.test said yes, you approved');
    expect(html).toContain(`href="${serializeLogsRunAddress({ runId: 'run-1' })}"`);
    expect(html).toContain('Look at the run');
    expect(html).not.toContain(AUTOMATION_DONE_MORE_ATTR);
  });

  it('a call: refused, from the conversation it came from, with its chat when the app opens one', () => {
    const call = (conversation: DoneChain['conversation']): DoneChain => ({ chain_id: 'hold-1', finished_at: NOW - 5, outcome: 'refused',
      ...(conversation !== undefined ? { conversation } : {}),
      decisions: [{ ...BOSS_YES, chain_id: 'hold-1', verdict: 'refused', colleague: { ...BOSS_YES.colleague, answer: 'no' } }] });
    const chat = renderDoneView({ pages: [page([call({ channel: 'chat', session_id: 's1' })])], loading: false, error: null }, names);
    expect(chat).toContain('data-outcome="refused"');
    expect(chat).toContain('>Refused</span>');
    expect(chat).toContain('From your chat');
    expect(chat).toContain('boss@acme.test said no');
    expect(chat).toContain(`href="${serializeChatSessionAddress({ sessionId: 's1' })}">Open the chat`);
    expect(chat).not.toContain('Look at the run');
    expect(renderDoneView({ pages: [page([call({ channel: 'messenger', vendor: 'telegram' })])], loading: false, error: null }, names))
      .not.toContain('Open the chat');
    expect(conversationWords({ channel: 'messenger', vendor: 'telegram' })).toBe('From your Telegram chat');
    expect(conversationWords({ channel: 'messenger', vendor: 'email' })).toBe('From your email chat');
    expect(conversationWords({ channel: 'mcp' })).toBe('From one of your conversations');
    expect(conversationWords(undefined)).toBe('From one of your conversations');
  });

  it('seven days a page: the days before on request, a busy page saying what it left out, and the time it reaches back to', () => {
    const first = page([{ chain_id: 'call-1', finished_at: NOW - 10, outcome: 'done', decisions: [] }], { older: true, total: 3 });
    const html = renderDoneView({ pages: [first], loading: false, error: null }, names);
    expect(html).toContain(`${AUTOMATION_DONE_MORE_ATTR}`);
    expect(html).toContain('Show the 7 days before');
    expect(html).toContain('Not shown: 2 more from busy days.');
    expect(html).toContain(`href="${serializeShellRoute('logs')}"`);
    const reading = renderDoneView({ pages: [first], loading: true, error: null }, names);
    expect(reading).toContain('Reading…');
    expect(reading).toContain('aria-busy="true"');
    // Two pages: one list, back to the older page's start; nothing older, so no button.
    const second = page([{ chain_id: 'call-0', finished_at: NOW - WEEK - 10, outcome: 'failed', decisions: [] }],
      { from: NOW - 2 * WEEK, before: NOW - WEEK, older: false });
    const both = renderDoneView({ pages: [{ ...first, total: 1 }, second], loading: false, error: null }, names);
    expect(both.indexOf('call-1')).toBeLessThan(both.indexOf('call-0'));
    expect(both).not.toContain(AUTOMATION_DONE_MORE_ATTR);
    expect(both).not.toContain('Not shown');
  });

  it('nothing finished says so; a failed read offers Retry, or says what failed below what was read', () => {
    expect(renderDoneView({ pages: [page([])], loading: false, error: null }, names))
      .toContain('Nothing that you, a colleague, or one of your checks or lifts decided has finished since');
    expect(renderDoneView({ pages: [], loading: true, error: null }, names)).toContain('Loading what finished…');
    const failed = renderDoneView({ pages: [], loading: false, error: 'the server is offline' }, names);
    expect(failed).toContain('Could not read what finished: the server is offline');
    expect(failed).toContain(AUTOMATION_DONE_RETRY_ATTR);
    expect(failed).toContain('role="alert"');
    const later = renderDoneView({ pages: [page([], { older: true })], loading: false, error: 'the server is offline' }, names);
    expect(later).toContain('Could not read the days before: the server is offline');
    expect(later).toContain('Show the 7 days before');
  });
});

describe('D-410 ruling 23, step 23a — Done says why a chain ended, where its decisions do not', () => {
  const chain = (over: Partial<DoneChain>): DoneChain =>
    ({ chain_id: 'run-9', finished_at: NOW - 60, outcome: 'refused', run: { recipe_id: 'pay-bills', commit_status: 'failed' },
      decisions: [], ...over });
  const html = (over: Partial<DoneChain>) =>
    renderDoneView({ pages: [page([chain(over)])], loading: false, error: null }, names);

  it('an approval nobody answered: "No answer", and so, after whatever was decided first', () => {
    const alone = html({ reason: 'nobody_answered' });
    expect(alone).toContain('>No answer</span>');
    expect(alone).toContain('<p class="automation-done-words">Nobody answered in time</p>');
    expect(html({ reason: 'nobody_answered', decisions: [BOSS_YES] }))
      .toContain('<p class="automation-done-words">boss@acme.test said yes, then nobody answered in time</p>');
    // A colleague's own silence is said once, by their decision.
    const theirs = html({ reason: 'nobody_answered', decisions: [{ ...BOSS_YES, verdict: 'refused',
      colleague: { name: 'The boss\'s yes', answer: 'expired' } }] });
    expect(theirs).toContain('Nobody answered &quot;The boss&#39;s yes&quot; in time');
    expect(theirs).not.toContain('then nobody answered');
  });

  it('a refusal no decision of it says: whose; a reason this page does not know says nothing', () => {
    expect(html({ reason: 'refused_by_owner' })).toContain('<p class="automation-done-words">You declined</p>');
    expect(html({ reason: 'refused_by_check' })).toContain('One of your checks refused it');
    expect(html({ reason: 'refused_by_colleague' })).toContain('A colleague said no');
    expect(html({ reason: 'replaced' })).toContain('<p class="automation-done-words">A newer version replaced it</p>');
    const newer = html({ reason: 'superseded_elsewhere' as never });
    expect(newer).toContain('>Refused</span>');
    expect(newer).not.toContain('automation-done-words');
  });
});


describe('D-410 ruling 23, step 23e — one entry per workflow', () => {
  const bill = { workflow_id: 'wf_bill', entry: 'record' as const, record: { kind: 'work' as const, entity: 'task' as const, id: 't-1' },
    title: 'Rent', opened_at: NOW - 9_000, first_recipe_id: 'record-bill' };
  const run = (chain_id: string, finished_at: number, over: Partial<DoneChain> = {}): DoneChain => ({
    chain_id, finished_at, outcome: 'done', run: { recipe_id: 'pay-bills', commit_status: 'succeeded' }, decisions: [], ...over });

  it('a workflow\'s chains are one entry, where its newest is, its steps oldest first, with its page', () => {
    const chains = [
      run('run-3', NOW - 1_000, { workflow: bill }),
      run('run-x', NOW - 2_000),
      run('run-2', NOW - 3_000, { workflow: bill, outcome: 'refused', reason: 'replaced' }),
      run('run-1', NOW - 4_000, { workflow: bill, run: { recipe_id: 'record-bill', commit_status: 'succeeded' } }),
    ];
    const entries = doneEntries(chains);
    expect(entries.map((shown) => shown.kind === 'chain' ? shown.chain.chain_id
      : `${shown.workflow.workflow_id}:${shown.chains.map((chain) => chain.chain_id).join(',')}`))
      .toEqual(['wf_bill:run-3,run-2,run-1', 'run-x']);
    const html = renderDoneView({ pages: [page(chains)], loading: false, error: null }, names);
    // The workflow first (its newest is the newest), then the lone run.
    expect(html.indexOf(`${AUTOMATION_DONE_WORKFLOW_ATTR}="wf_bill" data-outcome="done"`))
      .toBeLessThan(html.indexOf(`${AUTOMATION_DONE_ENTRY_ATTR}="run-x"`));
    expect(html).toContain('<p class="automation-done-title">Task: Rent</p>');
    const steps = ['run-1', 'run-2', 'run-3'].map((id) => html.indexOf(`${AUTOMATION_DONE_STEP_ATTR}="${id}"`));
    expect(steps.every((at, i) => at > 0 && (i === 0 || at > steps[i - 1]!))).toBe(true);
    expect(html).toContain('A newer version replaced it');
    // Replaced, which nobody refused.
    expect(html).toMatch(new RegExp(`${AUTOMATION_DONE_STEP_ATTR}="run-2"[\\s\\S]*?automation-done-step-outcome">Replaced<`));
    expect(html).toContain(`href="${workflowHref('wf_bill')}">Open the workflow</a>`);
    expect(html).not.toContain(`${AUTOMATION_DONE_ENTRY_ATTR}="run-3"`);
  });

  it('a workflow with no record is named by its first step\'s automation and when it opened', () => {
    const occurrence = { workflow_id: 'run-1', entry: 'occurrence' as const, opened_at: NOW - 9_000, first_recipe_id: 'daily' };
    expect(doneWorkflowTitle(occurrence, { ...names, recipeName: (id) => (id === 'daily' ? 'Daily brief' : id) }))
      .toMatch(/^Daily brief, \S/);
    expect(doneWorkflowTitle({ ...occurrence, first_recipe_id: undefined }, names)).toMatch(/^A workflow, /);
    expect(doneWorkflowTitle(bill, names)).toBe('Task: Rent');
  });
});
