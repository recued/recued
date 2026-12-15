/** D-410 ruling 23, step 23e — a workflow's own page on the Automation page (§20.7 need 7, §20.5).
 *
 *  Reached at `#automation/workflows/<id>` (a stalled workflow's link, the list of open ones): read once the page's
 *  lists are, with where it is and each branch's steps; "Use this version" replays a branch and the page is read again;
 *  Close ends a stalled one; Back lists the records' open workflows, each linking to its page. On the webclient's own
 *  fake DOM (node env, no jsdom, as every route test here). */
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { WorkflowKnotView, WorkflowSummary, WorkflowView } from '@recued/contracts';

import {
  AUTOMATION_SECTION_TOKENS, AUTOMATION_VIEW_TOKENS, bootstrapAutomationRoute, type BootstrapAutomationRouteOptions,
} from '../automation/bootstrap-automation-route.js';
import {
  AUTOMATION_DISH_WORKFLOW_ATTR, AUTOMATION_OVERVIEW_WORKFLOWS_ATTR, AUTOMATION_WORKFLOW_BRANCH_ATTR,
  AUTOMATION_WORKFLOW_CLOSE_ATTR, AUTOMATION_WORKFLOW_ENTRY_ATTR, AUTOMATION_WORKFLOW_KNOT_ATTR,
  AUTOMATION_WORKFLOW_LIST_ATTR, AUTOMATION_WORKFLOW_LIST_RETRY_ATTR, AUTOMATION_WORKFLOW_REPLAY_ATTR,
  AUTOMATION_WORKFLOW_RETRY_ATTR, workflowHref,
} from '../automation/workflow-view.js';
import { serializeLogsRunAddress } from '../shell/route.js';

// ── Fake DOM ────────────────────────────────────────────────────
// Copied from `d-410-ruling-23-needs-you-stalled.test.ts`: the webclient tests run in a node env by deliberate
// discipline (no jsdom), and each file carries its own createElement fake rather than sharing one.

interface FakeEl {
  tagName: string;
  innerHTML: string;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<(ev: Event) => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (ev: Event) => void): void;
  removeEventListener(type: string, fn: (ev: Event) => void): void;
}

const makeFakeEl = (tag: string): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    innerHTML: '',
    attrs: new Map(),
    children: [],
    parent: null,
    listeners: new Map(),
    get firstChild() { return el.children[0] ?? null; },
    setAttribute(k, v) { el.attrs.set(k, v); },
    getAttribute(k) { return el.attrs.get(k) ?? null; },
    hasAttribute(k) { return el.attrs.has(k); },
    appendChild(c) { c.parent = el; el.children.push(c); return c; },
    removeChild(c) {
      const idx = el.children.indexOf(c);
      if (idx < 0) throw new Error('removeChild: not a child');
      el.children.splice(idx, 1);
      c.parent = null;
      return c;
    },
    addEventListener(type, fn) {
      const arr = el.listeners.get(type) ?? [];
      arr.push(fn);
      el.listeners.set(type, arr);
    },
    removeEventListener(type, fn) {
      const arr = el.listeners.get(type);
      if (arr === undefined) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
  return el;
};

const makeFakeDocument = () => {
  const styleElements: FakeEl[] = [];
  const body = makeFakeEl('body');
  return {
    styleElements,
    body,
    head: {
      querySelector(sel: string) {
        const m = sel.match(/^style\[([\w-]+)\]$/);
        if (m?.[1] === undefined) return null;
        return styleElements.find((style) => style.attrs.has(m[1]!)) ?? null;
      },
      appendChild(el: FakeEl) { styleElements.push(el); return el; },
    },
    createElement: (tag: string) => makeFakeEl(tag),
  };
};

const NOW = 1_700_000_000_000;
const WEEK = 7 * 24 * 3_600_000;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

const mount = (overrides: Partial<BootstrapAutomationRouteOptions> = {}) => {
  const doc = makeFakeDocument();
  const root = makeFakeEl('div');
  const route = bootstrapAutomationRoute({
    root: root as unknown as HTMLElement,
    document: doc as unknown as Document,
    schedulesListCaller: async () => ({ schedules: [] }),
    triggersListCaller: async () => ({ triggers: [] }),
    autoRunListCaller: async () => ({ entries: [] }),
    watchListCaller: async () => ({ watches: [] }),
    dishesListCaller: async () => ({ dishes: [] }),
    now: () => NOW,
    ...overrides,
  });
  return { root, host: () => root.children[0]!, route };
};

/** A click on an element that carries `attr` (with `value`), through the page's delegated handler. */
const click = (host: FakeEl, attr: string, value = ''): void => {
  const target = {
    closest: (selector: string) => selector.includes(attr)
      ? { getAttribute: (name: string) => name === attr ? value : null, hasAttribute: (name: string) => name === attr }
      : null,
  };
  for (const fn of host.listeners.get('click') ?? []) fn({ target } as unknown as Event);
};

const knot = (chain_id: string, over: Partial<WorkflowKnotView> = {}): WorkflowKnotView => ({
  chain_id, workflow_id: 'wf_1', branch_id: 'run-1', recipe_id: 'pay-bills', at: NOW - 7_200_000, ended_at: NOW - 7_100_000,
  reason: 'done', decisions: [], ...over,
});
const page = (over: Partial<WorkflowView['workflow']> = {}, branches?: WorkflowView['branches']): WorkflowView => ({
  workflow: { workflow_id: 'wf_1', entry: 'record', container: 'dish:dsh_pay', record: { kind: 'work', entity: 'task', id: 't-1' },
    opened_at: NOW - 7_200_000, last_at: NOW - 3_600_000, state: 'stalled', state_at: NOW - 3_600_000,
    stall: { at: NOW - 3_600_000, reason: 'refused_by_owner', chain_id: 'run-2', recipe_id: 'pay-bills' }, ...over },
  title: 'Rent',
  branches: branches ?? [
    { branch_id: 'run-1', replayable: true, knots: [knot('run-1', { recipe_id: 'record-bill' }),
      knot('run-2', { started_by: 'run-1', reason: 'refused_by_owner' })] },
  ],
});
describe('D-410 ruling 23, step 23e — a workflow\'s page', () => {
  it('is a section reached by link, never a tab of the page', () => {
    expect(AUTOMATION_SECTION_TOKENS).toContain('workflows');
    expect(AUTOMATION_VIEW_TOKENS).not.toContain('workflows');
    expect(workflowHref('wf_1')).toBe('#automation/workflows/wf_1');
  });

  it('opened at its address: read once, where it is in its heading, each branch with its steps and their runs', async () => {
    const get = vi.fn(async () => ({ workflow: page() }));
    const view = mount({ initialSection: 'workflows', initialDetailId: 'wf_1', workflowGetCaller: get,
      replayWorkflowCaller: vi.fn(), closeWorkflowCaller: vi.fn() });
    await settle();
    expect(get).toHaveBeenCalledWith({ workflow_id: 'wf_1' });
    const html = view.host().innerHTML;
    expect(html).toContain('Task: Rent');
    expect(html).toContain('<strong>Stalled</strong>');
    expect(html).toMatch(/You declined pay-bills on [^<]+\./);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_BRANCH_ATTR}="run-1"`);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_KNOT_ATTR}="run-2" data-outcome="refused"`);
    expect(html).toContain('You declined it');
    expect(html).toContain(`href="${serializeLogsRunAddress({ runId: 'run-2' })}"`);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_REPLAY_ATTR}="run-1"`);
    expect(html).toContain(AUTOMATION_WORKFLOW_CLOSE_ATTR);
    expect(html).toContain('Back to Workflows');
  });

  it('Use this version: sends its branch, links what it started, reads the page again; a refusal says why', async () => {
    const get = vi.fn(async () => ({ workflow: page() }));
    const replay = vi.fn(async (_args: { workflow_id: string; branch_id: string }) => ({ run_id: 'run-9' }));
    const view = mount({ initialSection: 'workflows', initialDetailId: 'wf_1', workflowGetCaller: get,
      replayWorkflowCaller: replay });
    await settle();
    click(view.host(), AUTOMATION_WORKFLOW_REPLAY_ATTR, 'run-1');
    expect(view.host().innerHTML).toContain('Starting…');
    // A second click while it starts sends nothing.
    click(view.host(), AUTOMATION_WORKFLOW_REPLAY_ATTR, 'run-1');
    await settle();
    expect(replay).toHaveBeenCalledTimes(1);
    expect(replay).toHaveBeenCalledWith({ workflow_id: 'wf_1', branch_id: 'run-1' });
    expect(get).toHaveBeenCalledTimes(2);
    expect(view.host().innerHTML).toContain('Started again.');
    expect(view.host().innerHTML).toContain(`href="${serializeLogsRunAddress({ runId: 'run-9' })}"`);
    replay.mockRejectedValueOnce(new Error('What this workflow follows is gone, so it cannot be replayed.'));
    click(view.host(), AUTOMATION_WORKFLOW_REPLAY_ATTR, 'run-1');
    await settle();
    expect(view.host().innerHTML).toContain('Could not use this version: What this workflow follows is gone');
    expect(view.host().innerHTML).not.toContain('Started again.');
  });

  it('Close: sends it, reads the page and Needs you\'s stalled ones again; a refusal says why', async () => {
    let shown = page();
    const get = vi.fn(async () => ({ workflow: shown }));
    const stalledList = vi.fn(async () => ({ workflows: [], quiet_after_hours: 24 }));
    const close = vi.fn(async () => {
      shown = page({ state: 'ended', end: { at: NOW, by: 'owner' }, stall: undefined });
      return {};
    });
    const view = mount({ initialSection: 'workflows', initialDetailId: 'wf_1', workflowGetCaller: get,
      closeWorkflowCaller: close, stalledWorkflowsCaller: stalledList });
    await settle();
    const stalledReads = stalledList.mock.calls.length;
    click(view.host(), AUTOMATION_WORKFLOW_CLOSE_ATTR);
    expect(view.host().innerHTML).toContain('Closing…');
    await settle();
    expect(close).toHaveBeenCalledWith({ workflow_id: 'wf_1' });
    expect(get).toHaveBeenCalledTimes(2);
    expect(stalledList.mock.calls.length).toBe(stalledReads + 1);
    expect(view.host().innerHTML).toContain('<strong>Ended</strong>');
    expect(view.host().innerHTML).toContain('You closed it on ');
    expect(view.host().innerHTML).not.toContain(`${AUTOMATION_WORKFLOW_CLOSE_ATTR}`);
    shown = page();
    close.mockRejectedValueOnce(new Error('This workflow is no longer stalled: something in it moved since.'));
    click(view.host(), AUTOMATION_WORKFLOW_RETRY_ATTR);
    await settle();
    click(view.host(), AUTOMATION_WORKFLOW_CLOSE_ATTR);
    await settle();
    expect(view.host().innerHTML).toContain('Could not close it: This workflow is no longer stalled');
  });

  it('a read that fails says so with Retry; one not kept says so; an older server says to update', async () => {
    const get = vi.fn(async (): Promise<{ workflow: WorkflowView | null }> => { throw new Error('offline'); });
    const view = mount({ initialSection: 'workflows', initialDetailId: 'wf_1', workflowGetCaller: get });
    await settle();
    expect(view.host().innerHTML).toContain('Could not read this workflow: offline');
    get.mockResolvedValueOnce({ workflow: null });
    click(view.host(), AUTOMATION_WORKFLOW_RETRY_ATTR);
    await settle();
    expect(get).toHaveBeenCalledTimes(2);
    expect(view.host().innerHTML).toContain('This workflow is no longer kept');
    const older = mount({ initialSection: 'workflows', initialDetailId: 'wf_1',
      workflowGetCaller: async () => { throw Object.assign(new Error('unknown method'), { code: 'unknown_method' }); } });
    await settle();
    expect(older.host().innerHTML).toContain('your Recued server is older than workflows');
  });

  it('Back: the records\' open workflows, each linking to its page with where it is; a failed read says so with Retry', async () => {
    const summary: WorkflowSummary = { workflow: { ...page().workflow, state: 'waiting', stall: undefined }, title: 'Rent',
      last: { chain_id: 'run-2', workflow_id: 'wf_1', branch_id: 'run-1', recipe_id: 'pay-bills', at: NOW, held: 'colleague',
        waiting_on: 'Ask the boss' } };
    const list = vi.fn(async (): Promise<{ workflows: readonly WorkflowSummary[] }> => ({ workflows: [summary] }));
    const hashes: string[] = [];
    // The address is written through History, as a browser's.
    const withHistory = globalThis as unknown as { history?: { replaceState: (data: unknown, title: string, url: string) => void } };
    const previous = withHistory.history;
    withHistory.history = { replaceState: () => undefined };
    onTestFinished(() => {
      if (previous === undefined) delete withHistory.history;
      else withHistory.history = previous;
    });
    const view = mount({ initialSection: 'workflows', initialDetailId: 'wf_1', workflowGetCaller: async () => ({ workflow: page() }),
      workflowListCaller: list, onHashSync: (hash: string) => { hashes.push(hash); } });
    await settle();
    expect(list).not.toHaveBeenCalled();
    click(view.host(), 'data-recued-automation-back');
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    expect(hashes.at(-1)).toBe('#automation/workflows');
    const html = view.host().innerHTML;
    expect(html).toContain(AUTOMATION_WORKFLOW_LIST_ATTR);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1" data-state="waiting"`);
    expect(html).toContain(`href="${workflowHref('wf_1')}">Task: Rent</a>`);
    const row = html.split(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1"`)[1]!.split('</li>')[0]!;
    expect(row).toContain('Waiting on a colleague');
    expect(row).toContain('pay-bills');
    expect(row).toContain('Ask the boss');
    list.mockRejectedValueOnce(new Error('offline'));
    click(view.host(), AUTOMATION_WORKFLOW_LIST_RETRY_ATTR);
    await settle();
    expect(view.host().innerHTML).toContain('Could not read the workflows: offline');
    // What was shown stays.
    expect(view.host().innerHTML).toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1"`);
    // Opened at the list's own address, it reads it.
    const listed = mount({ initialSection: 'workflows', workflowListCaller: list });
    await settle();
    expect(list).toHaveBeenCalledTimes(3);
    expect(listed.host().innerHTML).toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1"`);
  });
});

/** A change of a select that carries `attr` (with `id`), through the page's delegated handler. */
const change = (host: FakeEl, attr: string, id: string, value: string): void => {
  const target = { value, hasAttribute: (name: string) => name === attr, getAttribute: (name: string) => (name === attr ? id : null) };
  for (const fn of host.listeners.get('change') ?? []) fn({ target } as unknown as Event);
};

describe('D-410 ruling 23, step 23e — the overview\'s workflows, and a dish\'s choice', () => {
  const summary = (workflow_id: string, state: 'waiting' | 'stalled'): WorkflowSummary => ({
    workflow: { ...page().workflow, workflow_id, state, ...(state === 'waiting' ? { stall: undefined } : {}) },
    title: `Rent ${workflow_id}`,
  });
  it('the overview reads the open ones as it opens and shows those Needs you does not; another chip hides them', async () => {
    const list = vi.fn(async (): Promise<{ workflows: readonly WorkflowSummary[] }> =>
      ({ workflows: [summary('wf_1', 'waiting'), summary('wf_2', 'stalled')] }));
    const stalledList = async () => ({ workflows: [{ workflow_id: 'wf_2', record: page().workflow.record!, title: 'Rent wf_2',
      stall: page().workflow.stall! }], quiet_after_hours: 24 });
    const view = mount({ workflowListCaller: list, stalledWorkflowsCaller: stalledList });
    await settle();
    expect(list).toHaveBeenCalledTimes(1);
    const html = view.host().innerHTML;
    expect(html).toContain(AUTOMATION_OVERVIEW_WORKFLOWS_ATTR);
    expect(html).toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_1"`);
    // Needs you shows the stalled one; the card does not again.
    expect(html).toContain('data-recued-stalled-workflow="wf_2"');
    expect(html).not.toContain(`${AUTOMATION_WORKFLOW_ENTRY_ATTR}="wf_2"`);
    click(view.host(), 'data-recued-automation-chip', 'needs-you');
    await settle();
    expect(view.host().innerHTML).not.toContain(AUTOMATION_OVERVIEW_WORKFLOWS_ATTR);
    // A server older than workflows: no card, and nothing said of it.
    const older = mount({ workflowListCaller: async () => { throw Object.assign(new Error('unknown method'), { code: 'unknown_method' }); } });
    await settle();
    expect(older.host().innerHTML).not.toContain(AUTOMATION_OVERVIEW_WORKFLOWS_ATTR);
    expect(older.host().innerHTML).not.toContain('older than workflows');
  });

  it('a dish of its own: its choice saved as chosen; a failure says so and shows what the server keeps', async () => {
    const lone = { dish_id: 'dsh_1', recipe_id: 'pay-bills', publisher_id: 'local', name: 'Main', is_default: true,
      config_overlay: {}, enabled: true, created_at: 1 };
    const update = vi.fn(async (args: { dish_id: string; workflow_entry?: 'record' | 'occurrence' | null }) =>
      ({ dish: { ...lone, ...(args.workflow_entry ? { workflow_entry: args.workflow_entry } : {}) } as never }));
    const view = mount({ initialSection: 'dishes', initialDetailId: 'dsh_1',
      dishesListCaller: async () => ({ dishes: [lone as never], last_runs: {} }), dishesUpdateCaller: update });
    await settle();
    expect(view.host().innerHTML).toContain(`${AUTOMATION_DISH_WORKFLOW_ATTR}="dsh_1"`);
    expect(view.host().innerHTML).toContain('<option value="" selected>As its trigger starts it</option>');
    change(view.host(), AUTOMATION_DISH_WORKFLOW_ATTR, 'dsh_1', 'record');
    expect(view.host().innerHTML).toContain('Saving…');
    // Another choice while it saves sends nothing: what it shows next is what the server keeps.
    change(view.host(), AUTOMATION_DISH_WORKFLOW_ATTR, 'dsh_1', 'occurrence');
    await settle();
    expect(update.mock.calls).toEqual([[{ dish_id: 'dsh_1', workflow_entry: 'record' }]]);
    expect(view.host().innerHTML).toContain('<option value="record" selected>');
    update.mockRejectedValueOnce(new Error('offline'));
    change(view.host(), AUTOMATION_DISH_WORKFLOW_ATTR, 'dsh_1', 'occurrence');
    await settle();
    expect(update).toHaveBeenLastCalledWith({ dish_id: 'dsh_1', workflow_entry: 'occurrence' });
    expect(view.host().innerHTML).toContain('Could not save it: offline');
    expect(view.host().innerHTML).toContain('<option value="record" selected>');
    // Back to its trigger's own.
    change(view.host(), AUTOMATION_DISH_WORKFLOW_ATTR, 'dsh_1', '');
    await settle();
    expect(update).toHaveBeenLastCalledWith({ dish_id: 'dsh_1', workflow_entry: null });
    expect(view.host().innerHTML).toContain('<option value="" selected>As its trigger starts it</option>');
    expect(view.host().innerHTML).not.toContain('Could not save it');
    // A dish in a group follows its group.
    const grouped = mount({ initialSection: 'dishes', initialDetailId: 'dsh_1',
      dishesListCaller: async () => ({ dishes: [{ ...lone, group_id: 'dgrp_1' } as never], last_runs: {} }), dishesUpdateCaller: update });
    await settle();
    expect(grouped.host().innerHTML).toContain('Set on its group, for all of its dishes');
    expect(grouped.host().innerHTML).not.toContain(AUTOMATION_DISH_WORKFLOW_ATTR);
  });
});
