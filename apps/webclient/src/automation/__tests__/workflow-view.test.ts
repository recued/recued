/** D-410 ruling 23, step 23e — a workflow's own page and the list of open ones, as markup: what it is the life of,
 *  where it is in the owner's words, each branch in order with its steps, "Use this version" and Close. */
import { describe, expect, it } from 'vitest';
import type { WorkflowKnotView, WorkflowSummary, WorkflowView } from '@recued/contracts';

import { serializeLogsRunAddress } from '../../shell/route.js';
import {
  AUTOMATION_DISH_WORKFLOW_ATTR, AUTOMATION_OVERVIEW_WORKFLOWS_ATTR, AUTOMATION_WORKFLOW_BRANCH_ATTR,
  AUTOMATION_WORKFLOW_CLOSE_ATTR, AUTOMATION_WORKFLOW_ENTRY_ATTR, AUTOMATION_WORKFLOW_KNOT_ATTR,
  AUTOMATION_WORKFLOW_REPLAY_ATTR, AUTOMATION_WORKFLOW_RETRY_ATTR, OVERVIEW_WORKFLOWS_SHOWN, knotExitWords,
  renderDishWorkflowField, renderOverviewWorkflows, renderWorkflowList, renderWorkflowPage, scheduleRunWords, selectedWorkflowBranch, workflowHeaderState,
  workflowHref, workflowStateWords, workflowSummaryWords, workflowTitleWords, type WorkflowPageState,
} from '../workflow-view.js';

it('a schedule\'s last run that a step held says that it asked, then why it ended, and never that it was skipped', () => {
  expect(scheduleRunWords({ last_status: 'skipped', last_held: 'asked' })).toBe('asked for approval');
  expect(scheduleRunWords({ last_status: 'skipped', last_held: 'refused_by_owner' })).toBe('you declined it');
  expect(scheduleRunWords({ last_status: 'skipped', last_held: 'nobody_answered' })).toBe('nobody answered in time');
  // A word a newer server sends that this page does not know.
  expect(scheduleRunWords({ last_status: 'skipped', last_held: 'something_new' as never })).toBe('asked for approval');
  // Any other last run reads as before, and so does one from an older server.
  for (const last_status of ['success', 'error', 'skipped'] as const) expect(scheduleRunWords({ last_status })).toBe(last_status);
  expect(scheduleRunWords({ last_status: null })).toBeUndefined();
});

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const names = { recipeName: (id: string) => ({ 'pay-bills': 'Pay the bill', 'record-bill': 'Record the bill' })[id] ?? id };
const knot = (chain_id: string, over: Partial<WorkflowKnotView> = {}): WorkflowKnotView => ({
  chain_id, workflow_id: 'wf_1', branch_id: 'run-1', recipe_id: 'pay-bills', at: NOW - 2 * HOUR, ended_at: NOW - HOUR,
  reason: 'done', decisions: [], ...over,
});
const view = (over: Partial<WorkflowView['workflow']> = {}, branches?: WorkflowView['branches'], title?: string): WorkflowView => ({
  workflow: { workflow_id: 'wf_1', entry: 'record', container: 'dish:dsh_pay', record: { kind: 'work', entity: 'task', id: 't-1' },
    opened_at: NOW - 3 * HOUR, last_at: NOW - HOUR, state: 'moving', ...over },
  ...(title !== undefined ? { title } : { title: 'Rent' }),
  branches: branches ?? [{ branch_id: 'run-1', replayable: true, knots: [knot('run-1', { recipe_id: 'record-bill' })] }],
});
const state = (over: Partial<WorkflowPageState> = {}): WorkflowPageState => ({
  view: view(), loadError: null, replaying: null, closing: false, replayed: null, actionError: null, ...over,
});

describe('D-410 ruling 23, step 23e — what a workflow is, and where it is, in the owner\'s words', () => {
  it('its record, or with none, its first step\'s automation and when it started', () => {
    expect(workflowTitleWords(view(), names)).toBe('Task: Rent');
    const occurrence = view({ entry: 'occurrence', record: undefined }, [{ branch_id: 'run-1', replayable: false,
      knots: [knot('run-1')] }]);
    expect(workflowTitleWords(occurrence, names)).toMatch(/^Pay the bill, \S/);
  });

  it('waiting for whom, what runs, why it stalled, how it ended', () => {
    const where = (over: Partial<WorkflowView['workflow']>, knots: WorkflowKnotView[] = []) =>
      workflowStateWords(view(over, [{ branch_id: 'run-1', replayable: false, knots }]), names);
    expect(where({ state: 'waiting' }, [knot('run-1', { recipe_id: 'record-bill' }),
      knot('run-2', { ended_at: undefined, reason: undefined, held: 'owner' })]))
      .toEqual({ label: 'Waiting for you', detail: 'Pay the bill waits for your approval.' });
    expect(where({ state: 'waiting' }, [knot('run-2', { ended_at: undefined, reason: undefined, held: 'colleague',
      waiting_on: 'Ask the boss' })]))
      .toEqual({ label: 'Waiting for a colleague', detail: 'Pay the bill waits for a colleague\'s answer (Ask the boss).' });
    expect(where({ state: 'moving' }, [knot('run-1'), knot('run-2', { recipe_id: 'record-bill', ended_at: undefined, reason: undefined })]))
      .toEqual({ label: 'Moving', detail: 'Record the bill is running.' });
    expect(where({ state: 'stalled', stall: { at: NOW, reason: 'nobody_answered', chain_id: 'run-2', recipe_id: 'pay-bills' } }))
      .toEqual({ label: 'Stalled', detail: expect.stringMatching(/^Nobody answered in time for Pay the bill on .+\.$/) });
    expect(where({ state: 'ended', end: { at: NOW, by: 'record', state: 'paid' } }).detail).toMatch(/^On .+, it is paid\.$/);
    expect(where({ state: 'ended', end: { at: NOW, by: 'record', state: 'deleted' } }).detail).toMatch(/it was deleted\.$/);
    expect(where({ state: 'ended', end: { at: NOW, by: 'record', state: 'no_show' } }).detail).toMatch(/it is a no-show\.$/);
    expect(where({ state: 'ended', end: { at: NOW, by: 'owner' } }).detail).toMatch(/^You closed it on /);
    expect(where({ state: 'ended', end: { at: NOW, by: 'knots' } }).detail).toMatch(/with nothing after it\.$/);
    expect(where({ state: undefined })).toEqual({ label: 'Not checked yet' });
    // The heading's tone follows it.
    expect(workflowHeaderState(view({ state: 'stalled' }), names).armed).toBe('tripped');
    expect(workflowHeaderState(view({ state: 'waiting' }), names).armed).toBe('waiting');
    expect(workflowHeaderState(view({ state: 'ended' }), names).armed).toBe('off');
  });

  it('each step: how it ended, or for whom it waits', () => {
    expect(['done', 'refused_by_owner', 'refused_by_colleague', 'refused_by_check', 'nobody_answered', 'failed', 'replaced']
      .map((reason) => knotExitWords(knot('r', { reason: reason as WorkflowKnotView['reason'] })))).toEqual([
      'Done', 'You declined it', 'A colleague said no', 'One of your checks refused it', 'Nobody answered in time', 'Failed',
      'A newer version replaced it']);
    expect(knotExitWords(knot('r', { ended_at: undefined, reason: undefined }))).toBe('Running');
    expect(knotExitWords(knot('r', { ended_at: undefined, reason: undefined, held: 'owner' }))).toBe('Waiting for your approval');
    expect(knotExitWords(knot('r', { ended_at: undefined, reason: undefined, held: 'colleague' })))
      .toBe('Waiting for a colleague\'s answer');
  });
});

describe('D-410 ruling 23, step 23e — the page', () => {
  it('its branches in order, a replay naming the one it replays; each step with who decided and its run', () => {
    const branches: WorkflowView['branches'] = [
      { branch_id: 'run-1', replayable: true, knots: [knot('run-1', { at: NOW - 3 * HOUR, recipe_id: 'record-bill' }),
        knot('run-2', { started_by: 'run-1', reason: 'refused_by_owner',
          decisions: [{ decision_id: 'd-1', chain_id: 'run-2', at: NOW, by: 'owner', verdict: 'refused' }] })] },
      { branch_id: 'run-3', replayable: false, knots: [knot('run-3', { branch_id: 'run-3', at: NOW - HOUR })] },
      { branch_id: 'run-4', replay_of: 'run-1', replayable: true, knots: [knot('run-4', { branch_id: 'run-4', at: NOW })] },
    ];
    const stalled = view({ state: 'stalled',
      stall: { at: NOW, reason: 'refused_by_owner', chain_id: 'run-2', recipe_id: 'pay-bills' } }, branches);
    expect(selectedWorkflowBranch(stalled)?.branch_id).toBe('run-1');
    expect(selectedWorkflowBranch(stalled, 'run-4')?.branch_id).toBe('run-4');
    expect(selectedWorkflowBranch(stalled, 'removed-version')?.branch_id).toBe('run-1');
    const html = renderWorkflowPage(state({ view: stalled }), names);
    const order = ['run-1', 'run-3', 'run-4'].map((id) => html.indexOf(`${AUTOMATION_WORKFLOW_BRANCH_ATTR}="${id}"`));
    expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!))).toBe(true);
    expect(html).toMatch(/Started [^<]+</);
    expect(html).toMatch(/Replay of the one started [^<]+, started [^<]+</);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_KNOT_ATTR}="run-2" data-outcome="refused"`);
    expect(html).toContain('You declined it');
    expect(html).toContain(`href="${serializeLogsRunAddress({ runId: 'run-2' })}"`);
    // Use this version: where a branch kept what it was given; Close while stalled.
    expect(html).toContain(`${AUTOMATION_WORKFLOW_REPLAY_ATTR}="run-1"`);
    expect(html).not.toContain(`${AUTOMATION_WORKFLOW_REPLAY_ATTR}="run-3"`);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_REPLAY_ATTR}="run-4"`);
    expect(html).toContain(AUTOMATION_WORKFLOW_CLOSE_ATTR);
    expect(renderWorkflowPage(state(), names)).not.toContain(AUTOMATION_WORKFLOW_CLOSE_ATTR);
  });

  it('a replay on its way, what it started, a refusal; an occurrence offers no replay', () => {
    const busy = renderWorkflowPage(state({ view: view({}, [
      { branch_id: 'run-1', replayable: true, knots: [knot('run-1')] },
      { branch_id: 'run-2', replayable: true, knots: [knot('run-2', { branch_id: 'run-2' })] }]), replaying: 'run-1' }), names);
    expect(busy).toContain('Starting…');
    expect(busy).toMatch(new RegExp(`${AUTOMATION_WORKFLOW_REPLAY_ATTR}="run-2"[^>]*aria-disabled="true"`));
    const started = renderWorkflowPage(state({ replayed: { branch_id: 'run-1', run_id: 'run-9' },
      actionError: 'Could not use this version: gone' }), names);
    expect(started).toContain('Started again.');
    expect(started).toContain(`href="${serializeLogsRunAddress({ runId: 'run-9' })}"`);
    expect(started).toContain('<p class="automation-row-error" role="alert">Could not use this version: gone</p>');
    const occurrence = renderWorkflowPage(state({ view: view({ entry: 'occurrence', record: undefined }, [
      { branch_id: 'run-1', replayable: true, knots: [knot('run-1')] }]) }), names);
    expect(occurrence).not.toContain(AUTOMATION_WORKFLOW_REPLAY_ATTR);
    expect(occurrence).toContain('Its steps');
  });

  it('loading, a failed read with Retry, one not kept', () => {
    expect(renderWorkflowPage(state({ view: undefined }), names)).toContain('Loading…');
    const failed = renderWorkflowPage(state({ view: undefined, loadError: 'offline' }), names);
    expect(failed).toContain('Could not read this workflow: offline');
    expect(failed).toContain(AUTOMATION_WORKFLOW_RETRY_ATTR);
    expect(renderWorkflowPage(state({ view: null }), names)).toContain('This workflow is no longer kept');
  });
});

describe('D-410 ruling 23, step 23e — the open ones', () => {
  const summary = (over: Partial<WorkflowSummary['workflow']>, last?: WorkflowSummary['last']): WorkflowSummary => ({
    workflow: { ...view().workflow, ...over }, title: 'Rent', ...(last !== undefined ? { last } : {}),
  });
  it('each linking to its page, with where it is', () => {
    const { decisions: _d, ...waiting } = knot('run-2', { ended_at: undefined, reason: undefined, held: 'owner' });
    expect(workflowSummaryWords(summary({ state: 'waiting' }, waiting), names)).toBe('Pay the bill, waiting for you');
    expect(workflowSummaryWords(summary({ state: 'waiting' }, { ...waiting, held: 'colleague', waiting_on: 'Ask the boss' }), names))
      .toBe('Pay the bill, waiting for a colleague\'s answer (Ask the boss)');
    expect(workflowSummaryWords(summary({ state: 'moving' }, { ...waiting, held: undefined }), names)).toBe('Pay the bill, running');
    expect(workflowSummaryWords(summary({ state: 'stalled', stall: { at: NOW, reason: 'failed', chain_id: 'run-2',
      recipe_id: 'pay-bills' } }), names)).toMatch(/^Pay the bill failed on /);
    const html = renderWorkflowList({ workflows: [summary({ state: 'waiting' }, waiting)], error: null }, names);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1" data-state="waiting"`);
    expect(html).toContain(`href="${workflowHref('wf_1')}">Task: Rent</a>`);
    expect(renderWorkflowList({ workflows: [], error: null }, names)).toContain('None of your records has a workflow');
    expect(renderWorkflowList({ workflows: null, error: null }, names)).toContain('Loading…');
    expect(renderWorkflowList({ workflows: null, error: 'offline' }, names)).toContain('Could not read the workflows: offline');
  });
});

describe('D-410 ruling 23, step 23e — the overview\'s workflows, and a dish\'s choice', () => {
  const summary = (workflow_id: string, state: WorkflowSummary['workflow']['state']): WorkflowSummary => ({
    workflow: { ...view().workflow, workflow_id, state }, title: `Rent ${workflow_id}`,
  });
  it('the newest few, but those Needs you shows as stalled; the way to all; nothing when none is left or read', () => {
    const all = ['wf_1', 'wf_2', 'wf_3', 'wf_4', 'wf_5', 'wf_6', 'wf_7'].map((id) => summary(id, id === 'wf_2' ? 'stalled' : 'waiting'));
    const html = renderOverviewWorkflows({ workflows: all, error: null }, new Set(['wf_2']), names);
    expect(html).toContain(AUTOMATION_OVERVIEW_WORKFLOWS_ATTR);
    const shown = [...html.matchAll(new RegExp(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="(wf_\\d)"`, 'gu'))].map((m) => m[1]);
    expect(shown).toEqual(['wf_1', 'wf_3', 'wf_4', 'wf_5', 'wf_6']);
    expect(shown).toHaveLength(OVERVIEW_WORKFLOWS_SHOWN);
    expect(html).toMatch(/href="#automation\/workflows">All open workflows\s+\(7\)<\/a>/);
    expect(renderOverviewWorkflows({ workflows: [summary('wf_2', 'stalled')], error: null }, new Set(['wf_2']), names)).toBe('');
    expect(renderOverviewWorkflows({ workflows: null, error: 'offline' }, new Set(), names)).toBe('');
  });

  it('a dish of its own chooses, as its trigger starts it by default; a dish in a group follows its group', () => {
    const lone = { dish_id: 'dsh_1' };
    const html = renderDishWorkflowField(lone, { editable: true, saving: false, error: null });
    expect(html).toContain(`${AUTOMATION_DISH_WORKFLOW_ATTR}="dsh_1"`);
    expect(html).toContain('<option value="" selected>As its trigger starts it</option>');
    expect(renderDishWorkflowField({ ...lone, workflow_entry: 'record' }, { editable: true, saving: false, error: null }))
      .toContain('<option value="record" selected>Each record, across its changes</option>');
    const busy = renderDishWorkflowField(lone, { editable: true, saving: true, error: 'Could not save it: offline' });
    expect(busy).toContain('aria-busy="true"');
    expect(busy).toContain('Saving…');
    expect(busy).toContain('<p class="automation-row-error" role="alert">Could not save it: offline</p>');
    expect(renderDishWorkflowField({ ...lone, workflow_entry: 'occurrence' }, { editable: false, saving: false, error: null }))
      .toBe('Each start, on its own');
    expect(renderDishWorkflowField({ ...lone, group_id: 'dgrp_1' }, { editable: true, saving: false, error: null }))
      .toBe('Set on its group, for all of its dishes');
  });
});
