/** D-410 ruling 23, step 23c — Needs you's stalled workflows, as markup: each with what it works on, why it stalled in
 *  the owner's words, its run in Logs and Close; the quiet period below them. */
import { describe, expect, it } from 'vitest';
import type { StalledWorkflow } from '@recued/contracts';

import { serializeLogsRunAddress } from '../../shell/route.js';
import {
  AUTOMATION_STALLED_ATTR, AUTOMATION_STALLED_CLOSE_ATTR, AUTOMATION_STALLED_ENTRY_ATTR, AUTOMATION_STALLED_QUIET_ATTR,
  AUTOMATION_STALLED_QUIET_SAVE_ATTR, renderStalledView, stalledReasonWords, stalledRecordWords, type StalledViewState,
} from '../stalled-view.js';

const NOW = 1_800_000_000_000;
const stalled = (over: Partial<StalledWorkflow> = {}): StalledWorkflow => ({
  workflow_id: 'wf_1', record: { kind: 'work', entity: 'task', id: 't-1' }, title: 'Pay the rent',
  stall: { at: NOW - 3_600_000, reason: 'refused_by_owner', chain_id: 'run-9', recipe_id: 'pay-bills' }, ...over,
});
const state = (over: Partial<StalledViewState> = {}): StalledViewState => ({
  workflows: [stalled()], quiet_after_hours: 24, closing: new Set(), savingQuiet: false, error: null, ...over,
});
const names = { recipeName: (id: string) => (id === 'pay-bills' ? 'Pay the bill' : id) };

describe('D-410 ruling 23, step 23c — what is stalled, in the owner\'s words', () => {
  it('what it works on: its kind, with its name where it has one', () => {
    expect(stalledRecordWords(stalled())).toBe('Task: Pay the rent');
    expect(stalledRecordWords({ record: { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 'x' },
      title: 'Acme renewal' })).toBe('Hubspot deal: Acme renewal');
    expect(stalledRecordWords({ record: { kind: 'mail_fact', type: 'order', id: 'th' } })).toBe('Order');
    expect(stalledRecordWords({ record: { kind: 'records', publisher: 'p', pack_slug: 'jobs', entity: 'work_order', id: 'j' },
      title: ' ' })).toBe('Work order');
  });

  it('why: whose refusal, nobody answering, a failure, or nothing since the last step', () => {
    const words = (reason: StalledWorkflow['stall']['reason']) =>
      stalledReasonWords({ ...stalled().stall, reason }, 'Pay the bill', 'Dec 5, 9:00');
    expect([words('refused_by_owner'), words('refused_by_colleague'), words('refused_by_check'), words('nobody_answered'),
      words('failed'), words('done')]).toEqual([
      'You declined Pay the bill on Dec 5, 9:00', 'A colleague said no to Pay the bill on Dec 5, 9:00',
      'One of your checks refused Pay the bill on Dec 5, 9:00', 'Nobody answered in time for Pay the bill on Dec 5, 9:00',
      'Pay the bill failed on Dec 5, 9:00', 'Nothing since Pay the bill on Dec 5, 9:00']);
  });
});

describe('D-410 ruling 23, step 23c — the card', () => {
  it('each entry: what, why, its run in Logs, and Close; the quiet period below', () => {
    const html = renderStalledView(state(), names, { showEmpty: false });
    expect(html).toContain(AUTOMATION_STALLED_ATTR);
    expect(html).toContain(`${AUTOMATION_STALLED_ENTRY_ATTR}="wf_1" data-reason="refused_by_owner"`);
    expect(html).toContain('Task: Pay the rent');
    expect(html).toContain('You declined Pay the bill on ');
    expect(html).toContain(`href="${serializeLogsRunAddress({ runId: 'run-9' })}">Look at the run`);
    // Step 23e — and its workflow's own page.
    expect(html).toContain('href="#automation/workflows/wf_1">Open the workflow</a>');
    expect(html).toContain(`${AUTOMATION_STALLED_CLOSE_ATTR}="wf_1"`);
    expect(html).toContain('aria-label="Close Task: Pay the rent"');
    expect(html).toMatch(new RegExp(`value="24"\\s+${AUTOMATION_STALLED_QUIET_ATTR}`));
    expect(html).toContain(AUTOMATION_STALLED_QUIET_SAVE_ATTR);
  });

  it('closing and saving say so; with none stalled, nothing unless under Needs you, where the setting is', () => {
    const busy = renderStalledView(state({ closing: new Set(['wf_1']), savingQuiet: true, error: 'Could not close it: offline' }),
      names, { showEmpty: false });
    expect(busy).toContain('Closing…');
    expect(busy).toContain('Saving…');
    expect(busy).toContain('<p class="automation-row-error" role="alert">Could not close it: offline</p>');
    expect(renderStalledView(state({ workflows: [] }), names, { showEmpty: false })).toBe('');
    const empty = renderStalledView(state({ workflows: [], quiet_after_hours: 6 }), names, { showEmpty: true });
    expect(empty).toContain('Nothing is stalled.');
    expect(empty).toMatch(new RegExp(`value="6"\\s+${AUTOMATION_STALLED_QUIET_ATTR}`));
    // A step with no recipe named: its last step.
    expect(renderStalledView(state({ workflows: [stalled({ stall: { at: NOW, reason: 'failed', chain_id: 'run-2' } })] }), names,
      { showEmpty: false })).toContain('Its last step failed on ');
  });
});
