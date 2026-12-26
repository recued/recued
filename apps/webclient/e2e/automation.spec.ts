import { expect, test, type Page } from '@playwright/test';
import type {
  AutoRunStatusEntry, Dish, DishGroup, DishGroupEditorChangeRequest, DishGroupEditorState, DoneChain, DonePage,
  EventTrigger, PromptSchedule, PromptScheduleInput, ScheduleSkipChange, ServerSchedule, WorkflowKnotView, WorkflowView,
} from '@recued/contracts';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/**
 * Automation browser journeys against the deterministic full-app harness.
 * Shares the app boot and uncaught-page-error gates with full-app.spec.ts.
 * Included in e2e:webclient:full and the standard webclient Playwright config.
 */
const AUTOMATION_SUBNAV = 'data-recued-automation-subnav';
const AUTOMATION_SECTION_PANEL = 'data-recued-automation-section-panel';
const AUTOMATION_STATUS_FILTER = 'data-recued-automation-status-filter';
const AUTOMATION_ORIGIN_FILTER = 'data-recued-automation-origin-filter';
const AUTOMATION_ROW = 'data-recued-automation-row';
const AUTOMATION_RETRY = 'data-recued-automation-retry';
const AUTOMATION_ADD_ERROR = 'data-recued-automation-add-error';
const AUTOMATION_ADD_RETRY = 'data-recued-automation-add-retry';
const AUTOMATION_OVERVIEW_MENU = 'data-recued-automation-overview-menu';
const AUTOMATION_DISH_HISTORY = 'data-recued-dish-history';
const AUTOMATION_DISH_HISTORY_ERROR = 'data-recued-dish-history-error';
const AUTOMATION_DISH_HISTORY_RETRY = 'data-recued-dish-history-retry';

installFullAppHooks();

test('Dish groups review a repository change and keep the dish override on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const dishes: Dish[] = ['Intake', 'Triage', 'Exceptions'].map((name, index) => ({
    dish_id: `dsh_${index}`,
    recipe_id: 'issue-board',
    publisher_id: 'owner',
    name,
    is_default: index === 0,
    config_overlay: index === 2 ? { repository: 'owner/exceptions' } : {},
    enabled: true,
    created_at: FIXED_NOW,
  }));
  let group: DishGroup | undefined;
  let revision = 0;
  const changes: DishGroupEditorChangeRequest[] = [];
  const editorState = (): DishGroupEditorState => {
    if (!group) throw new Error('Expected a group');
    const describe = (dish: Dish) => ({
      dish_id: dish.dish_id, name: dish.name, recipe_name: 'Issue board', enabled: dish.enabled, is_main: dish.is_default,
    });
    const members = dishes.filter(dish => dish.group_id === group?.group_id);
    return {
      group_id: group.group_id, name: group.name, revision: String(revision),
      members: members.map(describe), candidates: dishes.filter(dish => !dish.group_id).map(describe),
      settings: members.length ? [{
        key: 'repository', label: 'Repository', type: 'text', value: group.config_overlay.repository as string | undefined,
        overrides: members.filter(dish => dish.config_overlay.repository).map(dish => ({
          dish_id: dish.dish_id, value: dish.config_overlay.repository as string,
        })),
      }] : [],
    };
  };
  await page.exposeFunction('__dishGroupFixture', (method: string, raw: unknown) => {
    switch (method) {
      case 'dishes.list': return { result: { dishes, last_runs: {} } };
      case 'dish_groups.list': return { result: {
        editor_available: true,
        groups: group ? [{ group, member_dish_ids: editorState().members.map(dish => dish.dish_id) }] : [],
      } };
      case 'dish_groups.create': {
        const request = raw as { name: string; request_id: string };
        expect(request.request_id).toBeTruthy();
        group = { group_id: 'dgrp_pipeline', name: request.name, config_overlay: {}, created_at: FIXED_NOW };
        return { result: { group } };
      }
      case 'dish_groups.editor.get': return { result: editorState() };
      case 'dish_groups.editor.change': {
        const request = raw as DishGroupEditorChangeRequest;
        expect(request.group_id).toBe(group?.group_id);
        expect(request.expected_revision).toBe(String(revision));
        changes.push(request);
        const change = request.change;
        if (change.kind === 'membership') {
          dishes.find(dish => dish.dish_id === change.dish_id)!.group_id = group!.group_id;
        } else if (change.kind === 'setting') {
          group!.config_overlay[change.key] = change.value;
        }
        revision++;
        return { result: editorState() };
      }
      default: return undefined;
    }
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __dishGroupFixture: NonNullable<Window['__connectionsFixture']> }).__dishGroupFixture;
    window.__connectionsFixture = (method, args) => fixture(method, args);
  });
  await page.goto(`${HARNESS_URL}?automation=dishes#automation/dishes`);
  const open = page.getByRole('button', { name: 'Dish groups', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Dish groups', exact: true });
  await dialog.getByLabel('Group name').fill('Issue pipeline');
  await dialog.getByRole('button', { name: 'Create group' }).click();
  for (const dish of dishes) {
    await dialog.getByLabel('Add existing dish').selectOption(dish.dish_id);
    await dialog.getByRole('button', { name: 'Add dish to group' }).click();
    await expect(dialog.getByRole('region', { name: 'Member dishes' }).getByText(dish.name, { exact: true })).toBeVisible();
  }
  await dialog.getByLabel('Group value', { exact: true }).fill('owner/next-repo');
  await dialog.getByRole('button', { name: 'Review change' }).click();
  const review = dialog.getByRole('region', { name: 'Review setting' });
  await expect(review.getByRole('heading', { name: 'Review Repository' })).toBeFocused();
  for (const name of ['Intake', 'Triage']) {
    const row = review.getByRole('listitem').filter({ hasText: name });
    await expect(row).toContainText('Uses group value');
    await expect(row).toContainText('owner/next-repo');
  }
  const override = review.getByRole('listitem').filter({ hasText: 'Exceptions' });
  await expect(override).toContainText('Dish override');
  await expect(override).toContainText('owner/exceptions');
  expect(changes.filter(request => request.change.kind === 'setting')).toEqual([]);
  const save = dialog.getByRole('button', { name: 'Save shared setting' });
  await expect(save).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
  await save.click();
  await expect(dialog.getByRole('status')).toHaveText('Shared setting saved.');
  expect(group?.config_overlay.repository).toBe('owner/next-repo');
  expect(dishes[2]?.config_overlay.repository).toBe('owner/exceptions');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(open).toBeFocused();
  await open.click();
  await expect(dialog.getByLabel('Group value', { exact: true })).toHaveValue('owner/next-repo');
});

test('Dish groups: what one workflow follows, the triggers\' or the owner\'s choice, on a phone', async ({ page }) => {
  // D-410 ruling 23, step 23b — a group's workflow entry (§20.1), saved as chosen.
  await page.setViewportSize({ width: 390, height: 620 });
  const dishes: Dish[] = [{ dish_id: 'dsh_record', recipe_id: 'record-bill', publisher_id: 'owner', name: 'Record the bill',
    is_default: true, config_overlay: {}, enabled: true, created_at: FIXED_NOW, group_id: 'dgrp_bills' }];
  const group: DishGroup = { group_id: 'dgrp_bills', name: 'Bills', config_overlay: {}, created_at: FIXED_NOW };
  let revision = 0;
  let olderServer = false;
  const changes: DishGroupEditorChangeRequest[] = [];
  const editorState = (): DishGroupEditorState => ({
    group_id: group.group_id, name: group.name, revision: String(revision),
    members: [{ dish_id: 'dsh_record', name: 'Record the bill', recipe_name: 'Record the bill', enabled: true, is_main: true }],
    candidates: [], settings: [],
    ...(olderServer ? {} : { workflow: { ...(group.workflow_entry ? { entry: group.workflow_entry } : {}), default_entry: 'record' as const } }),
  });
  await page.exposeFunction('__dishGroupFixture', (method: string, raw: unknown) => {
    switch (method) {
      case 'dishes.list': return { result: { dishes, last_runs: {} } };
      case 'dish_groups.list': return { result: { editor_available: true, groups: [{ group, member_dish_ids: ['dsh_record'] }] } };
      case 'dish_groups.editor.get': return { result: editorState() };
      case 'dish_groups.editor.change': {
        const request = raw as DishGroupEditorChangeRequest;
        expect(request.expected_revision).toBe(String(revision));
        changes.push(request);
        if (request.change.kind === 'workflow') {
          if (request.change.entry === null) delete group.workflow_entry;
          else group.workflow_entry = request.change.entry;
        }
        revision++;
        return { result: editorState() };
      }
      default: return undefined;
    }
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __dishGroupFixture: NonNullable<Window['__connectionsFixture']> }).__dishGroupFixture;
    window.__connectionsFixture = (method, args) => fixture(method, args);
  });
  await page.goto(`${HARNESS_URL}?automation=dishes&hold_rpc=triggers.list#automation/dishes`);
  const open = page.getByRole('button', { name: 'Dish groups', exact: true });
  // The list can finish loading between pressing the button and lifting a finger.
  await open.hover();
  await page.mouse.down();
  try {
    // The button can appear before the server has a response to release.
    // Keep the pointer down until exactly one response has reached the page.
    const released = await page.waitForFunction(() => window.__app.releaseRpcResponses!('triggers.list'));
    expect(await released.jsonValue()).toBe(1);
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  } finally {
    await page.mouse.up();
  }
  const dialog = page.getByRole('dialog', { name: 'Dish groups', exact: true });
  const choice = dialog.getByRole('region', { name: 'Workflow' }).getByLabel('What one workflow follows');
  // Both choices named, and what holds without one: "Record the bill" starts on a record's event.
  await expect(choice).toHaveValue('');
  await expect(choice.locator('option')).toHaveText([
    'As the triggers start it: each record, across its changes', 'Each record, across its changes', 'Each start, on its own',
  ]);
  await choice.selectOption('occurrence');
  await expect(dialog.getByRole('status')).toHaveText('Workflow choice saved.');
  await expect(choice).toHaveValue('occurrence');
  await expect(choice).toBeFocused();
  expect(changes).toEqual([{ group_id: 'dgrp_bills', expected_revision: '0', change: { kind: 'workflow', entry: 'occurrence' } }]);
  // Nothing in the dialog is wider than the phone.
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await expect(choice).toBeInViewport();
  // Back to the triggers' choice.
  await choice.selectOption('');
  await expect(choice).toHaveValue('');
  expect(changes.at(-1)?.change).toEqual({ kind: 'workflow', entry: null });
  expect(group.workflow_entry).toBeUndefined();
  // A server from before workflows says nothing of them.
  await dialog.getByRole('button', { name: 'Close' }).click();
  olderServer = true;
  await open.click();
  await expect(dialog.getByRole('region', { name: 'Member dishes' })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Workflow' })).toHaveCount(0);
});

test('Needs you: stalled workflows head the overview on a phone; Close and the quiet period reach the server', async ({ page }) => {
  // D-410 ruling 23, step 23c — a record's workflow with nothing moving or waiting (§20.2, §20.8).
  await page.setViewportSize({ width: 390, height: 844 });
  const calls: Array<{ method: string; args: unknown }> = [];
  let workflows = [
    { workflow_id: 'wf_rent', record: { kind: 'work', entity: 'task', id: 't-1' }, title: 'Pay the rent',
      stall: { at: FIXED_NOW - 3_600_000, reason: 'refused_by_owner', chain_id: 'run-rent', recipe_id: 'pay-bills' } },
    { workflow_id: 'wf_deal', record: { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 'd-1' },
      title: 'Acme renewal with a name long enough to wrap on a phone',
      stall: { at: FIXED_NOW - 30 * 3_600_000, reason: 'done', chain_id: 'run-deal', recipe_id: 'follow-up-deal' } },
  ];
  await page.exposeFunction('__stalledFixture', (method: string, args: unknown) => {
    calls.push({ method, args });
    switch (method) {
      case 'dishes.list': return { result: { dishes: [], last_runs: {} } };
      case 'execution.workflows.stalled': return { result: { workflows, quiet_after_hours: 24 } };
      case 'execution.workflows.close': {
        const { workflow_id } = args as { workflow_id: string };
        workflows = workflows.filter((workflow) => workflow.workflow_id !== workflow_id);
        return { result: { workflow: { workflow_id, state: 'ended' } } };
      }
      case 'server.setConfigField': return { result: { ok: true } };
      default: return undefined;
    }
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __stalledFixture: NonNullable<Window['__connectionsFixture']> }).__stalledFixture;
    window.__connectionsFixture = (method, args) => fixture(method, args);
  });
  await page.goto(`${HARNESS_URL}?automation=dishes#automation`);
  const card = page.locator('[data-recued-automation-stalled]');
  await expect(card).toBeVisible();
  await expect(card.getByText('Task: Pay the rent')).toBeVisible();
  await expect(card.getByText(/^You declined .+ on /)).toBeVisible();
  await expect(card.getByText(/^Nothing since .+ on /)).toBeVisible();
  // Nothing in it is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Close Task: Pay the rent' }).click();
  await expect(card.getByText('Task: Pay the rent')).toHaveCount(0);
  expect(calls.filter((call) => call.method === 'execution.workflows.close')).toEqual([
    { method: 'execution.workflows.close', args: { workflow_id: 'wf_rent' } }]);
  const hours = card.locator('[data-recued-stalled-quiet]');
  await hours.fill('6');
  await card.locator('[data-recued-stalled-quiet-save]').click();
  await expect.poll(() => calls.filter((call) => call.method === 'server.setConfigField').map((call) => call.args))
    .toEqual([{ key: 'workflows.quiet_after_hours', value: 6 }]);
});

test('a workflow\'s own page: opened from Needs you on a phone, a branch replayed, back to the open ones', async ({ page }) => {
  // D-410 ruling 23, step 23e — a record's workflow, its branches in order, and "Use this version" (§20.5, §20.7).
  await page.setViewportSize({ width: 390, height: 844 });
  const calls: Array<{ method: string; args: unknown }> = [];
  const knot = (chain_id: string, over: Record<string, unknown> = {}) => ({ chain_id, workflow_id: 'wf_rent', branch_id: 'run-1',
    recipe_id: 'pay-bills', at: FIXED_NOW - 7_200_000, ended_at: FIXED_NOW - 7_000_000, reason: 'done', decisions: [], ...over });
  const workflow = { workflow_id: 'wf_rent', entry: 'record', container: 'dish:dsh_pay',
    record: { kind: 'work', entity: 'task', id: 't-1' }, opened_at: FIXED_NOW - 7_200_000, last_at: FIXED_NOW - 3_600_000,
    state: 'stalled', state_at: FIXED_NOW - 3_600_000,
    stall: { at: FIXED_NOW - 3_600_000, reason: 'refused_by_owner', chain_id: 'run-2', recipe_id: 'pay-bills' } };
  const refused = knot('run-2', { started_by: 'run-1', reason: 'refused_by_owner' });
  let releaseWorkflow!: () => void;
  const workflowReady = new Promise<void>(resolve => { releaseWorkflow = resolve; });
  await page.exposeFunction('__workflowFixture', async (method: string, args: unknown) => {
    calls.push({ method, args });
    switch (method) {
      case 'dishes.list': return { result: { dishes: [], last_runs: {} } };
      case 'execution.workflows.stalled': return { result: { workflows: [{ workflow_id: 'wf_rent', record: workflow.record,
        title: 'Pay the rent', stall: workflow.stall }], quiet_after_hours: 24 } };
      case 'execution.workflows.get':
        await workflowReady;
        return { result: { workflow: { workflow, title: 'Pay the rent', branches: [
        { branch_id: 'run-1', replayable: true, knots: [knot('run-1', { recipe_id: 'record-bill' }), refused] }] } } };
      case 'execution.workflows.replay': return { result: { run_id: 'run-9' } };
      case 'execution.workflows.list': return { result: { workflows: [{ workflow, title: 'Pay the rent', last: refused }] } };
      default: return undefined;
    }
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __workflowFixture: NonNullable<Window['__connectionsFixture']> }).__workflowFixture;
    window.__connectionsFixture = (method, args) => fixture(method, args);
  });
  await page.goto(`${HARNESS_URL}?automation=dishes#automation`);
  try {
    await page.locator('[data-recued-automation-stalled]').getByRole('link', { name: 'Open the workflow' }).click();
    await expect(page).toHaveURL(/#automation\/workflows\/wf_rent$/);
    // During the read the shell can hand focus to its main content region.
    await page.locator('[data-recued-webclient-content]').focus();
  } finally {
    releaseWorkflow();
  }
  const heading = page.getByRole('heading', { name: 'Task: Pay the rent' });
  await expect(heading).toBeVisible();
  // Opened at its address, its heading has the focus.
  await expect(heading).toBeFocused();
  await expect(page.locator('[data-recued-workflow-knot="run-2"]').getByText('You declined it')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const replay = page.locator('[data-recued-workflow-replay="run-1"]');
  await replay.press('Enter');
  await expect(page.getByText('Started again.')).toBeVisible();
  await expect(replay).toBeFocused();
  expect(calls.filter((call) => call.method === 'execution.workflows.replay')).toEqual([
    { method: 'execution.workflows.replay', args: { workflow_id: 'wf_rent', branch_id: 'run-1' } }]);
  await page.getByRole('button', { name: 'Back to Workflows' }).click();
  await expect(page.locator('[data-recued-workflow-entry="wf_rent"]').getByRole('link', { name: 'Task: Pay the rent' })).toBeVisible();
  await expect(page).toHaveURL(/#automation\/workflows$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

const workflowVersionsFixture = (now: number): void => {
  const hour = 3_600_000;
  let workflow: WorkflowView['workflow'] = {
    workflow_id: 'wf-northwind', entry: 'record', container: 'dish:renewals',
    record: { kind: 'work', entity: 'task', id: 'northwind' },
    opened_at: now - 32 * hour, last_at: now - 2 * hour, state: 'stalled',
    stall: { at: now - hour, reason: 'refused_by_colleague', chain_id: 'renewal-approve', recipe_id: 'weekly-report' },
  };
  const knot = (chain_id: string, branch_id: string, hoursAgo: number, recipe_id: string,
    extras: Partial<WorkflowKnotView> = {}): WorkflowKnotView => ({
    chain_id, branch_id, workflow_id: workflow.workflow_id, recipe_id, at: now - hoursAgo * hour,
    ended_at: now - hoursAgo * hour + 900_000, reason: 'done',
    decisions: [{ decision_id: 'allow-' + chain_id, chain_id, by: 'owner', verdict: 'let_through',
      at: now - hoursAgo * hour + 120_000 }],
    ...extras,
  });
  const last = knot('renewal-approve', 'renewal-current', 2, 'weekly-report', {
    reason: 'refused_by_colleague', started_by: 'renewal-current',
    decisions: [{ decision_id: 'refused-renewal', chain_id: 'renewal-approve', at: now - hour,
      by: 'colleague', verdict: 'refused',
      colleague: { name: 'Approve the renewal', answer: 'no', by: 'reviewer@example.test' } }],
  });
  const branches: WorkflowView['branches'] = [
    { branch_id: 'renewal-intake', replayable: true, knots: [
      knot('renewal-intake', 'renewal-intake', 32, 'daily-brief'),
      knot('renewal-check', 'renewal-intake', 29, 'weekly-report', { started_by: 'renewal-intake' }),
      knot('renewal-copy', 'renewal-intake', 25, 'daily-brief', { started_by: 'renewal-check' }),
    ] },
    { branch_id: 'renewal-replay', replay_of: 'renewal-intake', replayable: true, knots: [
      knot('renewal-replay', 'renewal-replay', 22, 'daily-brief'),
      knot('renewal-replaced', 'renewal-replay', 20, 'weekly-report', {
        reason: 'replaced', replaced_by: 'renewal-current', decisions: [], started_by: 'renewal-replay',
      }),
    ] },
    { branch_id: 'renewal-current', replayable: true, knots: [knot('renewal-current', 'renewal-current', 3, 'daily-brief'), last] },
  ];
  const title = 'Review the Northwind renewal';
  const others = Array.from({ length: 17 }, (_, index) => {
    const workflow_id = `wf-open-${index}`;
    const at = now - (index + 1) * 60_000;
    const held = index === 10 ? 'owner' : index === 0 ? 'colleague' : undefined;
    const recipe_id = held || index === 1 ? 'daily-brief' : 'closeout-check';
    const current: WorkflowView['workflow'] = {
      workflow_id, entry: 'record', container: `dish:${recipe_id}`,
      record: { kind: 'work', entity: 'task', id: `other-${index}` },
      opened_at: now - 48 * hour, last_at: at, state: held || index === 2 ? 'waiting' : 'moving',
    };
    const step: WorkflowKnotView = {
      workflow_id, chain_id: `step-${index}`, branch_id: `version-${index}`, at, recipe_id, decisions: [],
      ...(held ? { held } : {}),
      ...(held === 'colleague' ? { waiting_on: 'Logistics' } : {}),
    };
    return { workflow: current, title: held === 'owner' ? 'Approve the Oak Street purchase' : `Review renewal ${index + 1}`, last: step };
  });
  window.__connectionsFixture = async (method, raw) => {
    const args = raw as { workflow_id?: string; branch_id?: string };
    if (method === 'execution.workflows.list') {
      return { result: { workflows: workflow.state === 'ended' ? others : [...others, { workflow, title, last }] } };
    }
    if (method === 'execution.workflows.get') {
      if (args.workflow_id === workflow.workflow_id) return { result: { workflow: { workflow, title, branches } } };
      const selected = others.find(row => row.workflow.workflow_id === args.workflow_id);
      return { result: { workflow: selected ? {
        workflow: selected.workflow, title: selected.title,
        branches: [{ branch_id: selected.last.branch_id, replayable: false, knots: [selected.last] }],
      } : null } };
    }
    if (method === 'execution.workflows.replay') {
      if (args.workflow_id !== workflow.workflow_id || args.branch_id !== 'renewal-intake') {
        return { error: { code: 'INVALID_PARAMS', message: 'Expected the renewal intake version.' } };
      }
      await new Promise<void>(resolve => window.addEventListener('finish-renewal-replay', () => resolve(), { once: true }));
      return { result: { run_id: 'renewal-restarted' } };
    }
    if (method === 'execution.workflows.close') {
      if (args.workflow_id !== workflow.workflow_id) {
        return { error: { code: 'INVALID_PARAMS', message: 'Expected the Northwind workflow.' } };
      }
      workflow = { ...workflow, state: 'ended', end: { at: now, by: 'owner' } };
      return { result: { workflow } };
    }
    return undefined;
  };
};

for (const width of [360, 1280]) {
  test(`Workflows shows attention first and restores both filters and the exact row on Back at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.clock.setFixedTime(FIXED_NOW);
    await page.addInitScript(workflowVersionsFixture, FIXED_NOW);
    await page.goto(`${HARNESS_URL}?automation=delete&settle_reads=1#automation/workflows`);

    const list = page.getByRole('region', { name: 'Workflows', exact: true });
    const attention = list.getByRole('list', { name: 'Needs attention', exact: true });
    const owner = attention.getByRole('listitem').filter({ hasText: 'Approve the Oak Street purchase' });
    const stalled = attention.getByRole('listitem').filter({ hasText: 'Review the Northwind renewal' });
    await expect(list.getByRole('link')).toHaveCount(18);
    await expect(owner).toBeInViewport({ ratio: 1 });
    await expect(stalled).toBeInViewport({ ratio: 1 });
    await expect(stalled).toContainText('A colleague said no');

    const status = list.getByLabel('Status', { exact: true });
    await status.focus();
    await status.selectOption({ label: 'Waiting on you' });
    await expect(list.getByRole('link')).toHaveText(['Task: Approve the Oak Street purchase']);
    await expect(status).toBeFocused();
    await status.selectOption({ label: 'Waiting on a colleague' });
    await expect(list.getByRole('link')).toHaveText(['Task: Review renewal 1']);
    await expect(list).toContainText('Logistics');
    await status.selectOption({ label: 'Waiting' });
    await expect(list.getByRole('link')).toHaveText([
      'Task: Approve the Oak Street purchase', 'Task: Review renewal 1', 'Task: Review renewal 3',
    ]);
    await status.selectOption({ label: 'Stalled' });
    await expect(list.getByRole('link')).toHaveText(['Task: Review the Northwind renewal']);

    const recipe = list.getByRole('combobox', { name: 'Show only one Recipe', exact: true });
    await recipe.fill('closeout');
    await page.getByRole('option', { name: 'closeout-check', exact: true }).click();
    await expect(list.getByText('No workflows match these filters.', { exact: true })).toBeVisible();
    await status.selectOption({ label: 'Running' });
    await expect(list.getByRole('link')).toHaveCount(13);

    const target = list.getByRole('link', { name: 'Task: Review renewal 17', exact: true });
    const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
    await target.scrollIntoViewIfNeeded();
    const top = await scroll();
    expect(top).toBeGreaterThan(0);
    const expectReturn = async () => {
      await expect(page).toHaveURL(/#automation\/workflows$/);
      await expect(target).toBeFocused();
      await expect(status).toHaveValue('moving');
      await expect(recipe).toHaveValue('closeout-check');
      await expect(list.getByRole('link')).toHaveCount(13);
      await expect.poll(scroll).toBe(top);
    };
    await target.press('Enter');
    await expect(page.getByRole('heading', { name: 'Task: Review renewal 17', exact: true })).toBeFocused();
    await page.goBack();
    await expectReturn();
    await page.goForward();
    await page.getByRole('button', { name: 'Back to Workflows', exact: true }).press('Enter');
    await expectReturn();
  });

  test(`Workflow detail shows the stalled run, replays the selected version, and restores list focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.clock.setFixedTime(FIXED_NOW);
    await page.addInitScript(workflowVersionsFixture, FIXED_NOW);
    await page.goto(`${HARNESS_URL}?automation=delete&settle_reads=1#automation/workflows`);

    const workflow = page.getByRole('link', { name: 'Task: Review the Northwind renewal', exact: true });
    await expect(workflow).toBeInViewport({ ratio: 1 });
    const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
    const listTop = await scroll();
    await workflow.press('Enter');

    const stalledRun = page.locator('[data-recued-workflow-stalled-run]');
    await expect(stalledRun).toHaveAttribute('href', '#logs/renewal-approve');
    await expect(stalledRun).toBeInViewport({ ratio: 1 });
    const current = page.getByRole('radio', { name: /^Version 3/ });
    const intake = page.getByRole('radio', { name: /^Version 1/ });
    await expect(current).toBeChecked();
    await expect(page.locator('[data-recued-workflow-knot="renewal-approve"]')).toBeVisible();
    await expect(page.locator('[data-recued-workflow-knot="renewal-copy"]')).toBeHidden();

    await intake.press('Space');
    await expect(intake).toBeChecked();
    await expect(intake).toBeFocused();
    const replay = page.getByRole('button', { name: /^Use this version:/ });
    await replay.press('Enter');
    await expect(replay).toHaveAttribute('aria-busy', 'true');
    await current.press('Space');
    await expect(replay).toHaveAttribute('aria-disabled', 'true');
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execution.workflows.replay'))).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('finish-renewal-replay')));
    await expect(replay).not.toHaveAttribute('aria-disabled', 'true');
    await expect(current).toBeChecked();
    await expect(stalledRun).toHaveAttribute('href', '#logs/renewal-approve');
    await intake.press('Space');
    await expect(page.getByRole('status').filter({ hasText: 'Started again.' }).getByRole('link'))
      .toHaveAttribute('href', '#logs/renewal-restarted');
    expect(await page.evaluate(() => window.__app.rpcCallCount('execution.workflows.replay'))).toBe(1);

    await page.goBack();
    await expect(page).toHaveURL(/#automation\/workflows$/);
    await expect(workflow).toBeFocused();
    await expect.poll(scroll).toBe(listTop);

    await workflow.press('Enter');
    const close = page.getByRole('button', { name: 'Close workflow', exact: true });
    await expect(close).toBeInViewport({ ratio: 1 });
    await close.press('Enter');
    await expect(page.getByText(/You closed it on/)).toBeVisible();
    await expect(close).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to Workflows', exact: true }).press('Enter');
    await expect(workflow).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeFocused();
    expect(await page.evaluate(() => window.__app.rpcCallCount('execution.workflows.close'))).toBe(1);
  });
}

const doneReviewFixture = (now: number): void => {
  const hour = 3_600_000;
  const week = 168 * hour;
  const workflow = {
    workflow_id: 'wf-intake', entry: 'record',
    record: { kind: 'work', entity: 'task', id: 'intake-1' },
    title: 'Review the Northwind intake', opened_at: now - 9 * 24 * hour, first_recipe_id: 'daily-brief',
  } satisfies NonNullable<DoneChain['workflow']>;
  const run = (id: string, hoursAgo: number, recipe: string, extras: Partial<DoneChain> = {}): DoneChain => ({
    chain_id: id, finished_at: now - hoursAgo * hour, outcome: 'done',
    run: { recipe_id: recipe, commit_status: 'succeeded' },
    decisions: [{ decision_id: id + '-decision', chain_id: id,
      at: now - hoursAgo * hour - 120_000, by: 'owner', verdict: 'let_through' }],
    ...extras,
  });
  const linked = [
    run('intake-decision', 1, 'daily-brief', { workflow, outcome: 'refused', reason: 'refused_by_colleague',
      decisions: [{ decision_id: 'veto', chain_id: 'intake-decision', at: now - hour,
        by: 'colleague', verdict: 'refused', colleague: { name: 'Project approval', answer: 'no', by: 'reviewer@example.test' } }] }),
    run('intake-check', 5, 'weekly-report', { workflow }),
    run('intake-verify', 7, 'daily-brief', { workflow }),
    run('intake-request', 10, 'weekly-report', { workflow }),
  ];
  const first: DoneChain[] = [
    linked[0]!, run('unlinked-run', 3, 'weekly-report'), ...linked.slice(1),
    { chain_id: 'chat-review', finished_at: now - 12 * hour, outcome: 'refused', reason: 'nobody_answered',
      conversation: { channel: 'chat', session_id: 'chat_1' }, decisions: [] },
    run('previous-digest', 30, 'daily-brief'),
  ];
  const second = [run('older-digest', 190, 'daily-brief'), run('intake-old', 200, 'daily-brief', { workflow })];
  window.__connectionsFixture = async (method, raw) => {
    if (method === 'execution.done.list') {
      const before = (raw as { before?: number }).before;
      if (before !== undefined && before !== now - week) {
        return { error: { code: 'INVALID_PARAMS', message: 'Expected the oldest loaded week as the cursor.' } };
      }
      const chains = before === undefined ? first : second;
      const result: DonePage = {
        chains, total: chains.length, older: before === undefined,
        from: (before ?? now) - week, before: before ?? now,
      };
      return { result };
    }
    if (method === 'execution.workflows.get') return { result: { workflow: {
      workflow: { ...workflow, container: 'dish:intake', last_at: now - hour, state: 'ended' },
      title: workflow.title,
      branches: [{ branch_id: 'intake-branch', replayable: false,
        knots: [...linked].reverse().map(chain => ({
          chain_id: chain.chain_id, workflow_id: workflow.workflow_id, branch_id: 'intake-branch',
          recipe_id: chain.run?.recipe_id, at: chain.finished_at - 900_000, ended_at: chain.finished_at,
          reason: chain.reason ?? 'done', decisions: chain.decisions,
        })) }],
    } } };
    return undefined;
  };
};

for (const width of [360, 1280]) {
  test(`Automation Done brings review into view and restores weeks, steps and focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.clock.setFixedTime(FIXED_NOW);
    await page.addInitScript(doneReviewFixture, FIXED_NOW);
    await page.goto(`${HARNESS_URL}?automation=delete&settle_reads=1#automation/done`);

    const workflow = page.locator('[data-recued-done-workflow="wf-intake"]');
    const open = workflow.getByRole('link', { name: 'Open the workflow', exact: true });
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-recued-done-chain="unlinked-run"]')).toBeInViewport({ ratio: 1 });
    await expect(workflow.getByRole('paragraph').filter({ hasText: /^reviewer@example\.test said no$/ })).toBeVisible();
    await expect(workflow.getByRole('button', { name: 'Show 4 steps' })).toHaveAttribute('aria-expanded', 'false');
    await expect(workflow.locator('[data-recued-done-step="intake-request"]')).toBeHidden();

    const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
    await recipe.fill('daily');
    await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
    await expect(page.locator('[data-recued-done-chain="unlinked-run"]')).toHaveCount(0);
    await workflow.getByRole('button', { name: 'Show 2 steps' }).press('Enter');

    await page.getByRole('button', { name: 'Show the 7 days before' }).press('Enter');
    const older = page.locator('[data-recued-done-chain="older-digest"]');
    await expect(older).toBeFocused();
    await expect(older).toBeInViewport();
    await expect(workflow.getByRole('button', { name: 'Hide 3 steps' })).toHaveAttribute('aria-expanded', 'true');
    await expect(workflow.locator('[data-recued-done-step]').first()).toHaveAttribute('data-recued-done-step', 'intake-old');

    const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
    const expectReturn = async (link: typeof open, top: number) => {
      await expect(page).toHaveURL(/#automation\/done$/);
      await expect(link).toBeFocused();
      await expect(recipe).toHaveValue('daily-brief');
      await expect(older).toBeVisible();
      await expect(workflow.getByRole('button', { name: 'Hide 3 steps' })).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(scroll).toBe(top);
      expect(await page.evaluate(() => window.__app.rpcCallCount('execution.done.list'))).toBe(2);
    };

    const stepLink = workflow.locator('[data-recued-done-step="intake-decision"]').getByRole('link', { name: 'Look at the run' });
    await stepLink.evaluate(link => link.scrollIntoView({ block: 'start' }));
    const stepTop = await scroll();
    expect(stepTop).toBeGreaterThan(0);
    await stepLink.press('Enter');
    await expect(page).toHaveURL(/#logs\/intake-decision$/);
    await page.goBack();
    await expectReturn(stepLink, stepTop);

    await open.evaluate(link => link.scrollIntoView({ block: 'start' }));
    const workflowTop = await scroll();
    await open.press('Enter');
    await expect(page.getByRole('heading', { name: 'Task: Review the Northwind intake' })).toBeFocused();
    await page.getByRole('button', { name: 'Back to Done', exact: true }).press('Enter');
    await expectReturn(open, workflowTop);
  });
}

test('a deep-linked schedule opens the assigned dish’s settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(now => {
    const recipeId = 'daily-brief';
    const schedule: ServerSchedule = {
      schedule_id: 'monday-client-digest', recipe_id: recipeId, publisher_id: 'owner', dish_id: 'assigned-digest',
      enabled: true, cron_expression: '30 8 * * 1', created_at: now, last_run_at: null,
      next_run_at: now + 3_600_000, last_status: null, last_error: null,
    };
    window.__connectionsFixture = async (method) => {
      if (method === 'schedules.list') return { result: { schedules: [schedule] } };
      if (method === 'schedules.ai_calls.get') return { result: { limit: null, used: 0, resets_at: now + 86_400_000 } };
      if (method === 'packs.connections.recipe') return { result: { slots: [] } };
      if (method === 'dishes.list') return { result: { last_runs: {}, dishes: [
        { dish_id: 'main-digest', recipe_id: recipeId, publisher_id: 'owner', name: 'Main',
          is_default: true, config_overlay: { board: 'main-board' }, enabled: true, created_at: now },
        { dish_id: 'assigned-digest', recipe_id: recipeId, publisher_id: 'owner', name: 'Client digest',
          is_default: false, config_overlay: { board: 'assigned-board' }, enabled: true, created_at: now },
      ] } };
      if (method === 'recipe.list') return { result: { recipes: [{
        recipe_id: recipeId, publisher_id: 'owner', version: 1, recipe_hash: 'digest',
        recipe: { recipe_id: recipeId, version: 1, ttl: 0,
          metadata: { name: 'Daily brief', description: '', author: 'owner', supported_platforms: [] },
          variables: { board: { type: 'text', label: 'Board' } }, output: { render: [] } },
      }] } };
      return undefined;
    };
  }, FIXED_NOW);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/schedules/monday-client-digest`);
  const schedule = page.locator('[data-recued-automation-detail="monday-client-digest"]');
  const openSettings = schedule.getByRole('button', { name: 'Recipe settings', exact: true });
  await expect(openSettings).toBeVisible();
  await openSettings.click();
  const settings = page.getByRole('dialog', { name: 'Edit config', exact: true });
  await expect(settings.getByRole('heading', { name: 'Settings of “Client digest”' })).toBeVisible();
  await expect(settings.getByLabel('Board')).toHaveValue('assigned-board');
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(schedule.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('a recurring recipe skips just the reviewed run and can undo it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const run = Date.UTC(2030, 0, 4, 1);
    const following = Date.UTC(2030, 0, 11, 1);
    const schedule: ServerSchedule = {
      schedule_id: 'weekly-report', recipe_id: 'daily-brief', publisher_id: 'recued-core', enabled: true,
      mode: 'recurring', cron_expression: '0 9 * * 5', time_zone: 'Asia/Hong_Kong',
      created_at: run - 2 * (following - run), last_run_at: run - (following - run),
      next_run_at: run, last_status: 'success', last_error: null, occurrence_skip: { can_skip: true },
    };
    let firstRequest: ScheduleSkipChange | undefined;
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'schedules.list') return { result: { schedules: [structuredClone(schedule)] } };
      if (method === 'schedules.skip.preview') return { result: {
        run_at: run, following_run_at: following, time_zone: 'Asia/Hong_Kong', revision: 'previewed-friday',
      } };
      if (method !== 'schedules.skip.change') return undefined;
      const request = raw as ScheduleSkipChange;
      if (request.schedule_id !== schedule.schedule_id || request.run_at !== run) {
        return { error: { code: 'conflict', message: 'The reviewed run changed.' } };
      }
      if (request.action === 'skip' && request.expected_revision === 'previewed-friday') {
        if (firstRequest && JSON.stringify(request) !== JSON.stringify(firstRequest)) {
          return { error: { code: 'conflict', message: 'Retry the original request.' } };
        }
        schedule.next_run_at = following;
        schedule.occurrence_skip = { can_skip: false, pending: { run_at: run, time_zone: 'Asia/Hong_Kong', undo_revision: 'skipped-friday' } };
        if (!firstRequest) {
          firstRequest = request;
          return { error: { code: 'connection_lost', message: 'The reply was lost.' } };
        }
      } else if (request.action === 'undo' && request.expected_revision === 'skipped-friday') {
        schedule.next_run_at = run;
        schedule.occurrence_skip = { can_skip: true };
      } else {
        return { error: { code: 'conflict', message: 'The reviewed run changed.' } };
      }
      return { result: { schedule: structuredClone(schedule) } };
    };
  });
  await page.goto(`${HARNESS_URL}?automation=rules#automation/schedules/weekly-report`);
  const timing = page.getByRole('region', { name: 'Timing', exact: true });
  const skip = timing.getByRole('button', { name: 'Skip next run', exact: true });
  await skip.click();
  const review = timing.getByRole('region', { name: 'Skip this run?', exact: true });
  await expect(review.getByRole('heading')).toBeFocused();
  await expect(review).toContainText(/Skip .*Jan 4.*9:00.*Asia\/Hong_Kong/);
  await expect(review).toContainText(/Following run .*Jan 11.*9:00.*Asia\/Hong_Kong/);
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.skip.change'))).toBe(0);
  const confirm = review.getByRole('button', { name: 'Skip this run', exact: true });
  await confirm.click();
  await expect(timing.getByRole('alert')).toBeVisible();
  await confirm.click();
  await expect(timing.getByText(/Skipping .*Jan 4/)).toBeVisible();
  const undo = timing.getByRole('button', { name: 'Undo skip', exact: true });
  await expect(undo).toBeFocused();
  await undo.press('Enter');
  await expect(skip).toBeFocused();
  await expect(timing.getByText(/Skipping .*Jan 4/)).toHaveCount(0);
});

test('Automation saves a mailbox sync requirement on new and existing recurring schedules', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 660 });
  await page.addInitScript(now => {
    const recipeId = 'daily-brief';
    let schedules: ServerSchedule[] = [{
      schedule_id: 'support-digest', recipe_id: recipeId, publisher_id: 'owner', enabled: true,
      cron_expression: '0 9 * * *', created_at: now, last_run_at: now - 86_400_000,
      next_run_at: now + 60_000, last_status: 'skipped', last_error: null,
      mailbox_sync_skip: { at: now, slug: 'support', reason: 'sync_too_old', last_synced_at: now - 7_200_000 },
    }];
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'schedules.list') return { result: { schedules, mailbox_sync_available: true } };
      if (method === 'collection.mail.list') return { result: { instances: [
        { slug: 'support', account_email: 'support@example.test', receive_capable: true, receive_incarnation: 'support-v1', send_capable: false },
        { slug: 'outbound', account_email: 'outbound@example.test', receive_capable: false, send_capable: true },
      ] } };
      if (method === 'recipe.list') return { result: { recipes: [{
        recipe_id: recipeId, publisher_id: 'owner', version: 1, recipe_hash: 'digest',
        recipe: { recipe_id: recipeId, version: 1, ttl: 0, variables: {}, output: { render: [] },
          metadata: { name: 'Daily brief', description: '', author: 'owner', supported_platforms: [] } },
      }] } };
      if (method === 'schedules.update') {
        const input = raw as { schedule_id: string; mailbox_sync?: ServerSchedule['mailbox_sync'] | null };
        const current = schedules.find(row => row.schedule_id === input.schedule_id)!;
        const schedule = { ...current, mailbox_sync: input.mailbox_sync ?? undefined };
        schedules = schedules.map(row => row.schedule_id === schedule.schedule_id ? schedule : row);
        return { result: { schedule } };
      }
      if (method === 'schedules.create') {
        const input = raw as { cron_expression: string; mailbox_sync?: ServerSchedule['mailbox_sync'] };
        const schedule: ServerSchedule = { ...schedules[0]!, schedule_id: 'new-support-digest',
          cron_expression: input.cron_expression, mailbox_sync: input.mailbox_sync, mailbox_sync_skip: undefined,
          last_status: null, last_run_at: null };
        if (input.mailbox_sync?.slug !== 'support' || input.mailbox_sync.incarnation !== 'support-v1'
          || input.mailbox_sync.max_age_minutes !== 55) {
          return { error: { code: 'bad_request', message: 'The mailbox requirement did not reach the new schedule.' } };
        }
        schedules = [...schedules, schedule];
        return { result: { schedule } };
      }
      return undefined;
    };
  }, FIXED_NOW);
  const detail = page.locator('[data-recued-automation-detail]');
  const requirement = page.getByRole('dialog', { name: 'Mailbox sync requirement' });
  const choose = (dialog: typeof requirement) => dialog.getByLabel('Require recent mailbox sync');
  const age = (dialog: typeof requirement) => dialog.getByLabel('Maximum sync age (minutes)');
  await page.goto(HARNESS_URL + '?automation=rules#automation/schedules/support-digest');
  await expect(detail.getByText('The most recent mailbox sync was too old.', { exact: false })).toBeVisible();
  await detail.getByRole('button', { name: 'Set mailbox requirement' }).click();
  await expect(choose(requirement).getByRole('option', { name: /outbound/ })).toHaveCount(0);
  await choose(requirement).selectOption('support-v1');
  await age(requirement).fill('45');
  await requirement.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(detail.getByText('support · within 45 minutes')).toBeVisible();

  await detail.getByRole('button', { name: 'Edit mailbox requirement' }).click();
  await expect(choose(requirement)).toHaveValue('support-v1');
  await expect(age(requirement)).toHaveValue('45');
  await choose(requirement).selectOption('');
  await requirement.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'Set mailbox requirement' })).toBeVisible();

  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  await page.getByRole('button', { name: 'Add schedule', exact: true }).click();
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');
  await page.getByRole('combobox', { name: 'Choose a recipe to automate' }).fill('Daily brief');
  await page.getByRole('option', { name: /Daily brief/ }).click();
  const create = page.getByRole('dialog', { name: 'Run a Recipe' });
  await choose(create).selectOption('support-v1');
  await age(create).fill('55');
  await create.getByRole('button', { name: 'Add schedule', exact: true }).click();
  await expect(page.locator('[data-recued-run-modal-rule-id="new-support-digest"]').first()).toBeVisible();
});

test('a recurring schedule saves its daily AI call limit and links to the stopped run', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(now => {
    const schedule: ServerSchedule = {
      schedule_id: 'budgeted-triage', recipe_id: 'daily-brief', publisher_id: 'recued-core',
      cron_expression: '0 * * * *', enabled: true, created_at: now,
      last_run_at: null, next_run_at: now + 3_600_000, last_status: null, last_error: null,
    };
    const resets_at = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
    let limit: number | null = null;
    let stopped = false;
    window.addEventListener('fixture-ai-limit-reached', () => { stopped = true; });
    const allowance = () => ({
      limit, used: stopped ? 100 : 17, resets_at,
      ...(stopped ? { last_stop: {
        run_id: 'budget-stopped-run', stopped_at: now + 60_000, used: 100, limit: 100, resets_at,
      } } : {}),
    });
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'schedules.list') return { result: { schedules: [schedule] } };
      if (method === 'schedules.ai_calls.get') return { result: allowance() };
      if (method === 'schedules.ai_calls.set_limit') {
        const args = raw as { schedule_id: string; expected_limit: number | null; limit: number | null };
        if (args.schedule_id !== schedule.schedule_id || args.expected_limit !== limit) {
          return { error: { code: 'conflict', message: 'Schedule or limit changed.' } };
        }
        limit = args.limit;
        return { result: allowance() };
      }
      return undefined;
    };
  }, FIXED_NOW);
  await page.goto(`${HARNESS_URL}?automation=rules#automation/schedules/budgeted-triage`);
  const panel = page.getByRole('region', { name: 'Daily AI call limit' });
  await expect(panel).toContainText('17 calls used');
  await panel.getByRole('button', { name: 'Set limit' }).click();
  const input = panel.getByRole('spinbutton', { name: 'Maximum AI calls per day' });
  await input.fill('100');

  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
    kind: 'schedule', op: 'updated', cursor: 9000,
  } }));
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('schedules.ai_calls.get'))).toBeGreaterThan(1);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('100');
  await panel.getByRole('button', { name: 'Save limit' }).click();
  await expect(panel).toContainText('17 of 100 calls used');
  await expect(panel).toContainText(/Resets .* UTC/);

  await page.evaluate(() => {
    window.dispatchEvent(new Event('fixture-ai-limit-reached'));
    window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'execution', op: 'error', recipe_id: 'daily-brief', run_id: 'budget-stopped-run', cursor: 9001,
    } });
  });
  await expect(panel).toContainText('100 of 100 calls used');
  await panel.getByRole('link', { name: 'View stopped run' }).click();
  await expect(page).toHaveURL(/#logs\/budget-stopped-run$/);
});

const openTriggerWorkspaceFixture = async (page: Page, mode: 'review' | 'saved' | 'refused' | 'phone'): Promise<void> => {
  await page.addInitScript((scenario) => {
    const now = Date.UTC(2026, 10, 24, 12);
    const dishes: Dish[] = ['North desk', 'South desk'].map((name, index) => ({
      name, dish_id: `dsh_${index}`, recipe_id: 'daily-brief', publisher_id: 'recued-core',
      created_at: now, is_default: index === 0, config_overlay: {}, enabled: true,
    }));
    let dishUnavailable = scenario === 'phone';
    let triggers: EventTrigger[] = Array.from({ length: scenario === 'review' ? 32 : 2 }, (_, index) => ({
      trigger_id: `desk-trigger-${index + 1}`,
      recipe_id: 'daily-brief',
      dish_id: scenario === 'review' ? undefined : dishes[index]!.dish_id,
      publisher_id: 'recued-core',
      pattern: scenario === 'review' ? `data.mail.mailbox-${index + 1}.created` : 'data.mail.**.created',
      enabled: scenario !== 'review' || index === 31,
      created_at: now - 86_400_000,
      last_fired_at: now - index * 3_600_000,
      last_error: scenario === 'review' && index !== 31 ? `Last dispatch for mailbox ${index + 1} failed.`
        : scenario === 'phone' && index === 1 ? 'Mailbox unavailable' : null,
      origin: scenario === 'phone' || index === 30 ? 'recipe' : 'user',
    }));
    Object.assign(window, { __connectionsFixture: async (method: string, args: { trigger_id?: string; enabled?: boolean }) => {
      if (method === 'dishes.list') {
        if (!dishUnavailable) return { result: { dishes } };
        dishUnavailable = false;
        return { error: { code: 'UNAVAILABLE', message: 'Dish read failed.' } };
      }
      if (method === 'triggers.list') return { result: { triggers } };
      if (method !== 'triggers.update') return undefined;
      const original = triggers.find(row => row.trigger_id === args.trigger_id);
      if (!original || args.enabled === undefined) {
        return { error: { code: 'NOT_FOUND', message: 'Unknown trigger in the fixture.' } };
      }
      if (scenario === 'refused') return { error: { code: 'UNAVAILABLE', message: 'The trigger could not be paused.' } };
      const trigger = { ...original, enabled: args.enabled };
      triggers = triggers.map(row => row.trigger_id === original.trigger_id ? trigger : row);
      return { result: { trigger } };
    } });
  }, mode);
  const address = mode === 'review' ? '#automation/all'
    : mode === 'phone' ? '#automation/triggers' : '&hold_rpc=triggers.update#automation/triggers';
  await page.goto(`${HARNESS_URL}?automation=rules${address}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

test('Triggers recovers dish names and keeps a manual pause with its last error on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await openTriggerWorkspaceFixture(page, 'phone');
  const action = (name: RegExp) => page.getByRole('button', { name });
  const status = page.locator(`[${AUTOMATION_STATUS_FILTER}]`);
  const origin = page.locator(`[${AUTOMATION_ORIGIN_FILTER}]`);
  const north = action(/^Details North desk/);
  const south = action(/^Details South desk/);
  await expect(action(/^Details Dish unavailable/)).toHaveCount(2);
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).press('Enter');
  await expect(north).toBeInViewport({ ratio: 1 });
  await expect(south).toBeAttached();
  await expect(action(/^Remove /)).toHaveCount(0);
  await origin.selectOption('recipe');
  await south.focus();
  const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
  const position = await scroll();
  expect(position).toBeGreaterThan(0);
  await south.press('Enter');
  const heading = page.getByRole('heading', { name: /South desk/ });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect.poll(scroll).toBe(0);
  await page.goBack();
  await expect(south).toBeFocused();
  await expect.poll(scroll).toBe(position);
  await expect(origin).toHaveValue('recipe');
  await south.press('Enter');
  await action(/^Pause South desk/).press('Enter');
  await expect(action(/^Resume South desk/)).toBeFocused();
  await expect(page.getByText(/Mailbox unavailable/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to Triggers' }).click();
  await expect(south).toBeFocused();
  await expect(action(/^Pause North desk/)).toBeVisible();
  for (const label of ['Off', 'With errors']) {
    await status.selectOption({ label });
    await expect(south).toBeVisible();
    await expect(north).toHaveCount(0);
    await expect(action(/^Resume South desk/)).toBeVisible();
  }
  await origin.selectOption('user');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('heading', { name: 'Triggers', exact: true })).toBeFocused();
  await expect(north).toBeVisible();
  await expect(south).toBeVisible();
});

test('Automation desktop trigger review restores the filters, scroll and last row on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openTriggerWorkspaceFixture(page, 'review');
  await page.locator(`[${AUTOMATION_OVERVIEW_MENU}="review"] > summary`).click();
  await page.getByRole('link', { name: 'Review triggers', exact: true }).click();
  await expect(page).toHaveURL(/#automation\/triggers$/);
  const workspace = page.locator('[data-recued-trigger-workspace]');
  const rows = workspace.locator(`[${AUTOMATION_ROW}^="event_trigger:"]`);
  const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
  const status = page.locator(`[${AUTOMATION_STATUS_FILTER}]`);
  const origin = page.locator(`[${AUTOMATION_ORIGIN_FILTER}]`);
  await expect(rows).toHaveCount(32);
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
  await status.selectOption('tripped');
  await origin.selectOption('user');
  await expect(rows).toHaveCount(30);
  const first = workspace.locator(`[${AUTOMATION_ROW}="event_trigger:desk-trigger-24"] button`);
  const selected = workspace.locator(`[${AUTOMATION_ROW}="event_trigger:desk-trigger-25"] button`);
  await first.click();
  await expect(page).toHaveURL(/#automation\/triggers\/desk-trigger-24$/);
  await selected.click();
  await expect(page).toHaveURL(/#automation\/triggers\/desk-trigger-25$/);
  const inspector = workspace.getByRole('region', { name: 'Trigger details', exact: true });
  await expect(inspector.getByRole('heading', { name: 'What starts it' })).toBeVisible();
  await expect(inspector.getByRole('region', { name: 'What starts it' })).toContainText('Last dispatch for mailbox 25 failed.');
  await expect(inspector.getByRole('button', { name: /^Resume / })).toBeVisible();
  await inspector.getByText('Matching rules', { exact: true }).click();
  await expect(inspector.getByText('data.mail.mailbox-25.created', { exact: true })).toBeVisible();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  const scrollPosition = () => workspace.evaluate(root => ({
    list: root.querySelector('.automation-list')?.scrollTop,
    page: root.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  const savedScroll = await scrollPosition();
  expect(savedScroll.list).toBeGreaterThan(0);
  const reads = await page.evaluate(() => window.__app.rpcCallCount('triggers.list'));
  await page.goBack();
  await expect(page).toHaveURL(/#automation\/triggers$/);
  await expect(inspector).toHaveCount(0);
  await expect(selected).toBeFocused();
  await expect(recipe).toHaveValue('daily-brief');
  await expect(status).toHaveValue('tripped');
  await expect(origin).toHaveValue('user');
  await expect(rows).toHaveCount(30);
  await expect.poll(scrollPosition).toEqual(savedScroll);
  expect(await page.evaluate(() => window.__app.rpcCallCount('triggers.list'))).toBe(reads);

  await page.goForward();
  await expect(page).toHaveURL(/#automation\/triggers\/desk-trigger-25$/);
  await expect(inspector.getByText('data.mail.mailbox-25.created', { exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: 'Close details', exact: true }).click();
  await expect(selected).toBeFocused();
  await expect(page).toHaveURL(/#automation\/triggers$/);

  // A new entry with the same rule address opens the standalone page.
  await page.evaluate(() => { window.location.hash = '#automation/triggers/desk-trigger-25'; });
  await expect(page.getByRole('button', { name: 'Back to Triggers', exact: true })).toBeVisible();
  await expect(workspace).toHaveCount(0);
});

for (const result of ['saved', 'refused'] as const) {
  test(`Automation desktop trigger review keeps a ${result} Pause with its original rule`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTriggerWorkspaceFixture(page, result);
    const workspace = page.locator('[data-recued-trigger-workspace]');
    const paused = workspace.locator(`[${AUTOMATION_ROW}="event_trigger:desk-trigger-1"]`);
    const other = workspace.locator(`[${AUTOMATION_ROW}="event_trigger:desk-trigger-2"] button`);
    const inspector = workspace.getByRole('region', { name: 'Trigger details', exact: true });
    const heading = inspector.locator('[data-recued-automation-detail-heading]');
    await paused.getByRole('button').click();
    await expect(paused.getByRole('button')).toHaveAccessibleName(/North desk/);
    await expect(other).toHaveAccessibleName(/South desk/);
    const pause = inspector.getByRole('button', { name: /^Pause North desk/ });
    await pause.press('Enter');
    const pending = inspector.getByRole('button', { name: /^Pausing… / });
    await expect(pending).toHaveAttribute('aria-busy', 'true');
    await pending.dispatchEvent('click');
    await other.click();
    await expect(other).toHaveAttribute('aria-current', 'true');
    await expect(heading).toBeFocused();
    await expect(paused).toContainText('Pausing…');
    const otherPause = inspector.getByRole('button', { name: /^Pause South desk/ });
    await expect(otherPause).toBeVisible();
    await expect(otherPause).not.toHaveAttribute('aria-busy');
    if (result === 'saved') {
      await page.goBack();
      await expect(inspector).toHaveCount(0);
      await expect(other).toBeFocused();
      await expect(paused).toContainText('Pausing…');
      await page.goForward();
      await expect(other).toHaveAttribute('aria-current', 'true');
    }
    expect(await page.evaluate(() => window.__app.releaseRpcResponses!('triggers.update'))).toBe(1);
    if (result === 'saved') {
      await expect(paused.locator('[data-recued-automation-state]')).toHaveText('Off');
    } else {
      await expect(paused.getByRole('alert')).toHaveText('The trigger could not be paused.');
    }
    await expect(paused).not.toContainText('Pausing…');
    await expect(otherPause).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(inspector).not.toContainText('The trigger could not be paused.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('triggers.update'))).toBe(1);
    await paused.getByRole('button').click();
    if (result === 'saved') await expect(inspector.getByRole('button', { name: /^Resume / })).toBeVisible();
    else await expect(inspector.getByRole('region', { name: 'What starts it' })).toContainText('The trigger could not be paused.');
  });
}

const openScheduleWorkspaceFixture = async (
  page: Page,
  mode: 'review' | 'saved' | 'refused',
  reviewSection: 'all' | 'schedules' = 'all',
): Promise<void> => {
  await page.addInitScript(({ mode, now }) => {
    const size = mode === 'review' ? 36 : 2;
    let schedules: ServerSchedule[] = Array.from({ length: size }, (_, index) => ({
      schedule_id: `desk-schedule-${index + 1}`,
      recipe_id: index === size - 2 && mode === 'review' ? 'weekly-report' : 'daily-brief',
      publisher_id: 'recued-core',
      cron_expression: `0 ${index % 24} * * *`,
      time_zone: index === 24 ? 'Asia/Tokyo' : 'America/New_York',
      enabled: mode !== 'review' || index < size - 1,
      created_at: now - 86_400_000,
      next_run_at: now + (index + 1) * 3_600_000,
      last_run_at: null,
      last_status: null,
      last_error: null,
    }));
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'schedules.list') return { result: { schedules } };
      if (method !== 'schedules.update') return undefined;
      const args = raw as { schedule_id?: string; enabled?: boolean };
      const original = schedules.find(row => row.schedule_id === args.schedule_id);
      if (!original || args.enabled === undefined) {
        return { error: { code: 'NOT_FOUND', message: 'Unknown schedule in the fixture.' } };
      }
      if (mode === 'refused') return { error: { code: 'UNAVAILABLE', message: 'The schedule could not be paused.' } };
      const schedule = { ...original, enabled: args.enabled };
      schedules = schedules.map(row => row.schedule_id === schedule.schedule_id ? schedule : row);
      return { result: { schedule } };
    };
  }, { mode, now: FIXED_NOW });
  const address = mode === 'review' ? `#automation/${reviewSection}` : '&hold_rpc=schedules.update#automation/schedules';
  await page.goto(`${HARNESS_URL}?automation=rules${address}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};
const scheduleWorkspace = (page: Page) => page.locator('[data-recued-schedule-workspace]');
const scheduleWorkspaceRow = (page: Page, id: number) =>
  scheduleWorkspace(page).locator(`[${AUTOMATION_ROW}="schedule:desk-schedule-${id}"]`);
const scheduleInspector = (page: Page) => scheduleWorkspace(page).getByRole('region', { name: 'Schedule details', exact: true });

test('Automation keeps new prompt actions in reach through resize, delayed timing and save retry', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.addInitScript(() => {
    const released = (event: string) => new Promise<void>(resolve => {
      window.addEventListener(event, () => resolve(), { once: true });
    });
    const delayedPreview = released('release-new-prompt-preview');
    const refused = released('release-new-prompt-refusal');
    const confirm = released('release-new-prompt-success');
    let saved: PromptSchedule | undefined;
    const writes: PromptScheduleInput[] = [];
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'chat.schedules.list') return { result: saved ? [saved] : [] };
      if (method === 'chat.schedule.preview') {
        const { mode, time_zone } = raw as PromptScheduleInput;
        if (time_zone === 'America/New_York') {
          sessionStorage.setItem('new-prompt-preview-pending', 'true');
          await delayedPreview;
        }
        const now = Date.now();
        const next = Math.ceil(now / 60_000) * 60_000 + 86_400_000;
        return { result: { mode, time_zone, calculated_at: now,
          next_runs: mode === 'recurring' ? [next, next + 2 * 86_400_000, next + 7 * 86_400_000] : [next] } };
      }
      if (method !== 'chat.schedule.create') return undefined;
      const input = raw as PromptScheduleInput;
      writes.push(input);
      sessionStorage.setItem('new-prompt-writes', JSON.stringify(writes));
      if (writes.length === 1) {
        await refused;
        return { error: { code: 'bad_request', message: 'The schedule was not saved.' } };
      }
      await confirm;
      const { run_at, ...settings } = input;
      saved = { ...settings, ...(run_at ? { run_at: Date.parse(run_at) } : {}),
        schedule_id: 'saved-desktop-prompt', session_id: 'desktop-prompt-chat', enabled: true, revision: 1,
        created_at: Date.now(), next_run_at: Date.now() + 86_400_000, last_run_at: null, last_turn_id: null, last_status: null };
      return { result: saved };
    };
  });
  await page.goto(`${HARNESS_URL}?automation=rules#automation/schedules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const workspace = scheduleWorkspace(page);
  const add = workspace.getByRole('button', { name: 'Add schedule', exact: true });
  const open = async () => {
    await add.press('Enter');
    await page.getByLabel('Schedule type', { exact: true }).selectOption('prompt');
  };
  const pane = workspace.getByRole('region', { name: 'New scheduled prompt', exact: true });
  const panel = page.locator('[data-recued-automation-route] [data-prompt-schedules]');
  const title = panel.getByLabel('Title', { exact: true });
  const cancel = panel.getByRole('button', { name: 'Cancel', exact: true });
  const create = panel.getByRole('button', { name: 'Create schedule', exact: true });
  await open();
  await expect(pane.getByLabel('Title', { exact: true })).toBeFocused();
  await expect(workspace.locator('.automation-rule-select').first()).toBeInViewport();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.press('Enter');
  await expect(pane).toHaveCount(0);
  await expect(add).toBeFocused();

  await open();
  await title.fill('Morning inbox briefing');
  const request = panel.getByLabel('Request to run', { exact: true });
  const draft = 'Summarize unread work mail and flag urgent threads.';
  await request.fill(draft);
  await panel.getByLabel('Run', { exact: true }).selectOption('recurring');
  await panel.getByLabel('Repeat', { exact: true }).selectOption('selected_days');
  await panel.getByLabel('Time', { exact: true }).fill('08:30');
  await panel.getByLabel('Monday', { exact: true }).check();
  await panel.getByLabel('Wednesday', { exact: true }).check();
  const zone = panel.getByLabel('Recurring timezone', { exact: true });
  await zone.fill('New York');
  await panel.getByRole('option', { name: 'America/New_York', exact: true }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('new-prompt-preview-pending'))).toBe('true');
  await expect.poll(() => pane.locator('.prompt-schedule-fields').evaluate(body => body.scrollTop)).toBeGreaterThan(0);
  await expect(create).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('button', { name: 'Keep draft for later' })).toBeInViewport({ ratio: 1 });
  await request.evaluate(element => {
    const field = element as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(10, 16);
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pane).toHaveCount(0);
  await expect(request).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event('release-new-prompt-preview')));
  const preview = panel.getByRole('region', { name: 'Schedule preview' });
  await expect(preview.getByRole('heading')).toContainText('America/New_York');
  await expect(request).toHaveValue(draft);
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(pane.getByLabel('Request to run', { exact: true })).toBeFocused();
  expect(await request.evaluate(element => {
    const field = element as HTMLTextAreaElement;
    return [field.selectionStart, field.selectionEnd];
  })).toEqual([10, 16]);
  await expect(create).toBeInViewport({ ratio: 1 });

  const writes = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('new-prompt-writes') ?? '[]') as PromptScheduleInput[]);
  const pending = panel.getByRole('button', { name: 'Creating schedule…', exact: true });
  await create.press('Enter');
  await expect(pending).toBeDisabled();
  await expect(pending).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeDisabled();
  await pending.dispatchEvent('click');
  await expect.poll(async () => (await writes()).length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('release-new-prompt-refusal')));
  await expect(panel.getByRole('alert')).toContainText('Your draft is kept');
  await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(create).toBeFocused();
  await expect(request).toHaveValue(draft);

  await create.press('Enter');
  await expect(pending).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await writes()).length).toBe(2);
  const [first, retried] = await writes();
  expect(retried).toEqual(first);
  expect(retried).toMatchObject({ title: 'Morning inbox briefing', prompt: draft,
    cron_expression: '30 8 * * 1,3', time_zone: 'America/New_York' });
  await page.evaluate(() => window.dispatchEvent(new Event('release-new-prompt-success')));
  await expect(pane).toHaveCount(0);
  await expect(panel.getByRole('article', { name: 'Morning inbox briefing', exact: true })).toBeVisible();
  await expect(add).toBeFocused();
  expect(await writes()).toHaveLength(2);
});

test('Automation desktop schedule review keeps the filtered list and exact selected row through switching and Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openScheduleWorkspaceFixture(page, 'review');
  await page.locator(`[${AUTOMATION_OVERVIEW_MENU}="review"] > summary`).click();
  await page.getByRole('link', { name: 'Review schedules', exact: true }).click();
  await expect(page).toHaveURL(/#automation\/schedules$/);
  const workspace = scheduleWorkspace(page);
  const rows = workspace.locator(`[${AUTOMATION_ROW}^="schedule:"]`);
  const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
  const status = page.locator(`[${AUTOMATION_STATUS_FILTER}]`);
  await expect(rows).toHaveCount(36);
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
  await status.selectOption('on');
  await expect(rows).toHaveCount(34);

  const first = scheduleWorkspaceRow(page, 24).getByRole('button');
  const selected = scheduleWorkspaceRow(page, 25).getByRole('button');
  const inspector = scheduleInspector(page);
  const scrollPosition = () => workspace.evaluate(root => ({
    list: root.querySelector('.automation-list')?.scrollTop,
    page: root.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  await first.scrollIntoViewIfNeeded();
  await first.press('Enter');
  await expect(inspector.getByRole('region', { name: 'Timing' })).toContainText('America/New_York');
  await selected.scrollIntoViewIfNeeded();
  await selected.focus();
  const savedScroll = await scrollPosition();
  expect(savedScroll.list).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#automation\/schedules\/desk-schedule-25$/);
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(inspector.getByRole('heading', { name: 'daily-brief', exact: true })).toBeFocused();
  await expect(inspector.getByRole('region', { name: 'Timing' })).toContainText('Asia/Tokyo');
  await expect(inspector.getByRole('region', { name: 'Recent activity' })).toBeVisible();
  await expect.poll(scrollPosition).toEqual(savedScroll);
  const reads = await page.evaluate(() => window.__app.rpcCallCount('schedules.list'));

  await page.goBack();
  await expect(page).toHaveURL(/#automation\/schedules$/);
  await expect(inspector).toHaveCount(0);
  await expect(selected).toBeFocused();
  await expect(recipe).toHaveValue('daily-brief');
  await expect(status).toHaveValue('on');
  await expect(rows).toHaveCount(34);
  await expect.poll(scrollPosition).toEqual(savedScroll);
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.list'))).toBe(reads);

  await page.goForward();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect.poll(scrollPosition).toEqual(savedScroll);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(workspace).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Schedules', exact: true }).press('Enter');
  const phoneRow = page.getByRole('button', { name: 'Details daily-brief (desk-schedule-25)', exact: true });
  await expect(phoneRow).toBeFocused();
  await expect(phoneRow).toBeInViewport();
  await expect(status).toHaveValue('on');
});

test('Automation short-phone schedule review brings Pause into view and restores the filtered list on Back', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 620 });
  await openScheduleWorkspaceFixture(page, 'review', 'schedules');
  await expect(page.getByRole('button', { name: 'Add schedule', exact: true })).toBeInViewport({ ratio: 1 });

  const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
  const status = page.getByLabel('Status', { exact: true });
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
  await status.selectOption('on');

  const details = page.getByRole('button', { name: 'Details daily-brief (desk-schedule-25)', exact: true });
  const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(root => root.scrollTop);
  await details.scrollIntoViewIfNeeded();
  const listScroll = await scrollTop();
  expect(listScroll).toBeGreaterThan(0);

  const back = page.getByRole('button', { name: 'Back to Schedules', exact: true });
  for (const returnToList of [() => page.goBack(), () => back.press('Enter')]) {
    await details.press('Enter');
    const heading = page.getByRole('heading', { name: 'daily-brief', exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeInViewport({ ratio: 1 });

    await returnToList();
    await expect(page).toHaveURL(/#automation\/schedules$/);
    await expect(details).toBeFocused();
    await expect(recipe).toHaveValue('daily-brief');
    await expect(status).toHaveValue('on');
    await expect.poll(scrollTop).toBe(listScroll);
  }
});

for (const result of ['saved', 'refused'] as const) {
  test(`Automation desktop schedule review keeps a ${result} Pause with its original schedule`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScheduleWorkspaceFixture(page, result);
    const original = scheduleWorkspaceRow(page, 1);
    const other = scheduleWorkspaceRow(page, 2);
    const inspector = scheduleInspector(page);
    const heading = inspector.getByRole('heading', { name: 'daily-brief', exact: true });
    await original.getByRole('button').click();
    const pause = inspector.getByRole('button', { name: 'Pause', exact: true });
    await pause.press('Enter');
    await expect(inspector.getByRole('button', { name: 'Pausing…', exact: true })).toHaveAttribute('aria-busy', 'true');
    await other.getByRole('button').click();
    await expect(other.getByRole('button')).toHaveAttribute('aria-current', 'true');
    await expect(heading).toBeFocused();
    await expect(original).toContainText('Pausing…');
    await expect(pause).toBeEnabled();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses!('schedules.update'))).toBe(1);
    if (result === 'saved') {
      await expect(original.locator('[data-recued-automation-state]')).toHaveText('Paused');
    } else {
      await expect(original.getByRole('alert')).toHaveText('The schedule could not be paused.');
    }
    await expect(original).not.toContainText('Pausing…');
    await expect(other.locator('[data-recued-automation-state]')).toHaveText('On');
    await expect(inspector).not.toContainText('The schedule could not be paused.');
    await expect(heading).toBeFocused();
    expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.update'))).toBe(1);
    await original.getByRole('button').click();
    if (result === 'saved') await expect(inspector.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    else await expect(inspector.getByRole('region', { name: 'Controls' })).toContainText('The schedule could not be paused.');
  });
}

const openAutoRunWorkspaceFixture = async (page: Page, mode: 'review' | 'saved' | 'refused'): Promise<void> => {
  await page.addInitScript(({ mode, now }) => {
    const count = mode === 'review' ? 36 : 2;
    let entries: AutoRunStatusEntry[] = Array.from({ length: count }, (_, index) => {
      const enabled = mode !== 'review' || index !== 35;
      const tripped = enabled && (mode !== 'review' || index !== 33);
      return {
        dish_id: `desk-timer-${index + 1}`,
        dish_name: `Timer ${index + 1}`,
        recipe_id: index === 34 ? 'weekly-report' : 'daily-brief',
        recipe_name: index === 34 ? 'Weekly report' : 'Daily brief',
        publisher_id: 'recued-core',
        interval_ms: 900_000,
        dynamic: false,
        enabled,
        auto_disabled: tripped,
        consecutive_failures: tripped ? 3 : 0,
        last_failure_at: tripped ? now - 900_000 : null,
        last_failure_reason: tripped ? `Source ${index + 1} did not answer.` : null,
        next_run_at: enabled && !tripped ? now + 900_000 : null,
        last_started_at: now - 901_000,
        last_finished_at: now - 900_000,
        config_overlay: {},
        variables: {},
      };
    });
    window.__connectionsFixture = async (method, raw) => {
      if (method === 'auto_run.list') return { result: { entries } };
      if (method === 'dishes.list') return { result: { dishes: entries.map((t, i) => ({
        dish_id: t.dish_id, name: t.dish_name, recipe_id: t.recipe_id, publisher_id: t.publisher_id,
        enabled: true, config_overlay: {}, is_default: i === 0, created_at: now,
      })) } };
      if (method === 'recipe.list') return { result: { recipes: ['daily-brief', 'weekly-report'].map(recipe_id => ({
        recipe_id, publisher_id: 'recued-core', version: 1, recipe_hash: 'brief',
        recipe: { recipe_id, version: 1, ttl: 0, metadata: { author: 'recued-core',
          name: recipe_id === 'daily-brief' ? 'Daily brief' : 'Weekly report',
          description: '', supported_platforms: [] }, variables: {}, output: { render: [] }, auto_run: { interval_ms: 900_000 } },
      })) } };
      if (method !== 'auto_run.update') return undefined;
      const args = raw as { dish_id?: string; enabled?: boolean };
      const original = entries.find(row => row.dish_id === args.dish_id);
      if (!original || args.enabled !== true) {
        return { error: { code: 'BAD_REQUEST', message: 'Expected an exact timer to re-arm.' } };
      }
      if (mode === 'refused') return { error: { code: 'UNAVAILABLE', message: 'The timer could not be re-armed.' } };
      const entry = { ...original, auto_disabled: false, consecutive_failures: 0,
        last_failure_at: null, last_failure_reason: null, next_run_at: now + 900_000 };
      entries = entries.map(row => row.dish_id === entry.dish_id ? entry : row);
      return { result: { entry } };
    };
  }, { mode, now: FIXED_NOW });
  const address = mode === 'review' ? '#automation/all' : '&hold_rpc=auto_run.update#automation/auto-run';
  await page.goto(`${HARNESS_URL}?automation=rules${address}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

const autoRunWorkspace = (page: Page) => page.locator('[data-recued-auto-run-workspace]');
const autoRunWorkspaceRow = (page: Page, id: number) =>
  autoRunWorkspace(page).locator(`[${AUTOMATION_ROW}="auto_run:desk-timer-${id}"]`);
const autoRunInspector = (page: Page) => autoRunWorkspace(page).getByRole('region', { name: 'Auto-run details', exact: true });

test('Automation desktop Auto-run restores the filters, exact timer, focus and scroll on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openAutoRunWorkspaceFixture(page, 'review');
  await page.locator(`[${AUTOMATION_OVERVIEW_MENU}="review"] > summary`).click();
  await page.getByRole('link', { name: 'Review auto-run', exact: true }).click();
  const workspace = autoRunWorkspace(page);
  const index = workspace.locator('[data-recued-automation-section="auto_run"]');
  const rows = index.locator(`[${AUTOMATION_ROW}]`);
  const recipe = index.getByRole('combobox', { name: 'Show only one Recipe' });
  const status = index.getByLabel('Status', { exact: true });
  await expect(rows).toHaveCount(36);
  await expect(autoRunWorkspaceRow(page, 34)).toContainText('On');
  await expect(autoRunWorkspaceRow(page, 36)).toContainText('Paused');
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'Daily brief daily-brief', exact: true }).click();
  await status.selectOption('tripped');
  await expect(rows).toHaveCount(33);

  const inspector = autoRunInspector(page);
  const first = autoRunWorkspaceRow(page, 24).getByRole('button');
  const selected = autoRunWorkspaceRow(page, 25).getByRole('button');
  const heading = inspector.getByRole('heading', { name: 'Daily brief — Timer 25', exact: true });
  const scrollPosition = () => workspace.evaluate(root => ({
    list: root.querySelector('.automation-list')?.scrollTop,
    page: root.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  await first.scrollIntoViewIfNeeded();
  await first.press('Enter');
  await expect(inspector.getByRole('heading', { name: 'Daily brief — Timer 24', exact: true })).toBeFocused();
  await selected.scrollIntoViewIfNeeded();
  await selected.focus();
  const savedScroll = await scrollPosition();
  expect(savedScroll.list).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#automation\/auto-run\/desk-timer-25$/);
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(heading).toBeFocused();
  const activity = inspector.getByRole('region', { name: 'Recent activity' });
  await expect(activity).toContainText('Last failure');
  await expect(activity).toContainText('Source 25 did not answer.');
  await expect(selected).not.toContainText('Source 25 did not answer.');
  await expect.poll(scrollPosition).toEqual(savedScroll);
  const reads = await page.evaluate(() => window.__app.rpcCallCount('auto_run.list'));

  await page.goBack();
  await expect(page).toHaveURL(/#automation\/auto-run$/);
  await expect(inspector).toHaveCount(0);
  await expect(selected).toBeFocused();
  await expect(recipe).toHaveValue('Daily brief');
  await expect(status).toHaveValue('tripped');
  await expect(rows).toHaveCount(33);
  await expect.poll(scrollPosition).toEqual(savedScroll);
  expect(await page.evaluate(() => window.__app.rpcCallCount('auto_run.list'))).toBe(reads);

  await page.goForward();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(heading).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(workspace).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Auto-run', exact: true }).press('Enter');
  const phoneRow = page.getByRole('button', { name: 'Details Daily brief — Timer 25 (desk-timer-25)', exact: true });
  await expect(phoneRow).toBeFocused();
  await expect(phoneRow).toBeInViewport();
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('tripped');
});

for (const result of ['saved', 'refused'] as const) {
  test(`Automation desktop Auto-run keeps a ${result} Re-arm with the timer that started it`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAutoRunWorkspaceFixture(page, result);
    const original = autoRunWorkspaceRow(page, 1);
    const other = autoRunWorkspaceRow(page, 2);
    const inspector = autoRunInspector(page);
    const otherHeading = inspector.getByRole('heading', { name: 'Daily brief — Timer 2', exact: true });
    const rearm = inspector.getByRole('button', { name: 'Re-arm', exact: true });
    await original.getByRole('button').click();
    await rearm.press('Enter');
    await expect(inspector.getByRole('button', { name: 'Re-arming…', exact: true })).toHaveAttribute('aria-busy', 'true');

    await other.getByRole('button').click();
    await expect(other.getByRole('button')).toHaveAttribute('aria-current', 'true');
    await expect(otherHeading).toBeFocused();
    await expect(original).toContainText('Re-arming…');
    await expect(rearm).toBeEnabled();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses!('auto_run.update'))).toBe(1);
    if (result === 'saved') {
      await expect(original.locator('[data-recued-automation-state]')).toHaveText('On');
    } else {
      await expect(original.getByRole('alert')).toHaveText('The timer could not be re-armed.');
    }
    await expect(original).not.toContainText('Re-arming…');
    await expect(other.locator('[data-recued-automation-state]')).toHaveText('Tripped (3 failures)');
    await expect(inspector.getByRole('alert')).toHaveCount(0);
    await expect(otherHeading).toBeFocused();
    expect(await page.evaluate(() => window.__app.rpcCallCount('auto_run.update'))).toBe(1);

    await original.getByRole('button').click();
    if (result === 'saved') {
      await expect(inspector.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
      const nextRun = inspector.getByRole('region', { name: 'Timing' }).getByText('Next run', { exact: true });
      await expect(nextRun.locator('+ dd')).toHaveText(/\d/);
    } else {
      await expect(inspector.getByRole('region', { name: 'Controls' }).getByRole('alert')).toHaveText('The timer could not be re-armed.');
      await expect(rearm).toBeEnabled();
    }
  });
}

test('Automation keeps keyboard focus on a view tab through its repaint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#automation'));

  // D-319 §5.4 — the nav is the page's two views.
  const comingUp = page.locator(`[${AUTOMATION_SUBNAV}="coming-up"]`);
  await expect(comingUp).toBeVisible();
  await comingUp.focus();
  await expect(comingUp).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/#automation\/coming-up$/);
  await expect(comingUp).toHaveAttribute('aria-selected', 'true');
  await expect(comingUp).toBeFocused();
});

test('Automation contains narrow navigation, the one list and long rule text', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_text=long#automation/coming-up`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-automation-route]');
  const comingUp = page.locator(`[${AUTOMATION_SUBNAV}="coming-up"]`);
  await expect(comingUp).toHaveAttribute('aria-selected', 'true');
  // The selected view's tab is inside the nav, scrolled to if it must be.
  expect(await comingUp.evaluate((element) => {
    const nav = element.parentElement;
    if (nav === null) return false;
    const navBox = nav.getBoundingClientRect();
    const tabBox = element.getBoundingClientRect();
    return tabBox.left >= navBox.left - 1 && tabBox.right <= navBox.right + 1;
  })).toBe(true);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);

  // D-319 §5.4 — the one list, grouped by recipe, holds long rows too.
  await page.evaluate(() => window.__app.setHash('#automation'));
  const group = route.locator('[data-recued-automation-recipe]').first();
  await expect(group).toBeVisible();
  expect(await route.locator('[data-recued-automation-recipe], [data-recued-automation-row]')
    .evaluateAll((elements) => elements.every(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ))).toBe(true);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);

  await page.evaluate(() => window.__app.setHash('#automation/triggers'));
  const row = route.locator(
    '[data-recued-automation-row^="event_trigger:"]',
  );
  await expect(row).toBeVisible();
  expect(await row.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  const textOwners = row.locator(
    '.automation-row-title a, .automation-row-detail > *, .automation-row-meta > *',
  );
  expect(await textOwners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation Overview shows both rules on a phone and returns to the filtered group from Details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?automation=dishes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation'));

  const route = page.locator('[data-recued-automation-route]');
  const group = route.locator('[data-recued-automation-recipe="daily-brief"]');
  const line = group.locator('li[data-recued-automation-dish="dish-e2e-1"]');
  // A schedule made before D-319 belongs to no dish: it sits under its recipe.
  const schedule = group.locator('[data-recued-automation-row="schedule:schedule-e2e-1"]');
  const details = line.getByRole('button', { name: /^Details / });
  const scheduleDetails = schedule.getByRole('button', { name: /^Details / });
  // Reserve the width taken by a classic scrollbar on a 360px viewport.
  for (const width of [390, 345, 360]) {
    await page.setViewportSize({ width, height: 620 });
    for (const item of [line, schedule, details, scheduleDetails,
      route.getByRole('button', { name: /^Needs you\b/ }),
      route.getByRole('button', { name: /^Failing\b/ })]) {
      await expect(item).toBeInViewport({ ratio: 0.99 });
    }
    const tabs = route.getByRole('tablist', { name: 'Automation sections' });
    expect(await tabs.evaluate(nav => nav.scrollWidth <= nav.clientWidth + 1)).toBe(true);
  }
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  const rowMenu = schedule.locator(`[${AUTOMATION_OVERVIEW_MENU}] > summary`);
  await rowMenu.press('Enter');
  await expect(schedule.getByRole('button', { name: /^Remove / })).toBeInViewport({ ratio: 1 });
  await rowMenu.press('Escape');
  await expect(rowMenu).toBeFocused();

  const off = route.locator('[data-recued-automation-chip="off"]');
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await expect(off).toBeFocused();
  await expect(line).toHaveCount(0);
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'false');
  await expect(line).toBeVisible();

  const recipe = route.getByRole('combobox', { name: 'Show only one Recipe' });
  await recipe.fill('daily');
  await route.getByRole('option', { name: 'daily-brief', exact: true }).click();
  const on = route.locator('[data-recued-automation-chip="on"]');
  await on.press('Enter');
  await details.press('Enter');
  const back = route.locator('[data-recued-automation-back]');
  await expect(back).toHaveText('Back to Overview');
  await expect(page).toHaveURL(/#automation\/dishes\/dish-e2e-1$/);
  await back.click();
  await expect(page).toHaveURL(/#automation\/all$/);
  await expect(details).toBeFocused();
  await expect(recipe).toHaveValue('daily-brief');
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  await details.press('Enter');
  await page.goBack();
  await expect(details).toBeFocused();
  await expect(recipe).toHaveValue('daily-brief');
  await expect(on).toHaveAttribute('aria-pressed', 'true');
});

test('Automation Overview keeps its Add trigger through inventory retry and dialog dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?automation=rules&automation_recipe_list_response=fail-once-slow-retry#automation/all`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const menu = page.locator(`[${AUTOMATION_OVERVIEW_MENU}="add"]`);
  const opener = menu.locator('summary');
  const schedule = menu.getByRole('button', { name: 'Add schedule', exact: true });
  const trigger = menu.getByRole('button', { name: 'Add trigger', exact: true });
  await expect(opener).toBeInViewport();
  await expect(schedule).toBeHidden();
  await opener.press('Enter');
  await schedule.press('Enter');
  const kind = page.getByLabel('Schedule type', { exact: true });
  await expect(kind).toBeFocused();
  await kind.selectOption('recipe');
  const retry = page.locator(`[${AUTOMATION_ADD_RETRY}="schedules"]`);
  await expect(retry).toBeVisible();
  await retry.press('Enter');
  const picker = page.getByRole('combobox', { name: 'Choose a recipe to automate' });
  await expect(picker).toBeFocused();
  await picker.fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog.getByRole('tab', { name: 'Schedule' })).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(opener).toBeFocused();
  await expect(schedule).toBeHidden();

  await opener.press('Enter');
  await trigger.press('Enter');
  await expect(picker).toBeFocused();
  await page.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(trigger).toBeHidden();
});

test('Schedule Details returns to the filtered Overview and its exact keyboard stop on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await openScheduleWorkspaceFixture(page, 'review');

  const overview = page.getByRole('tab', { name: /^Overview/ });
  const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
  const on = page.locator('[data-recued-automation-chip="on"]');
  const opener = page.locator('[data-recued-automation-action="detail:schedule"][data-rule-id="desk-schedule-25"]');
  const back = page.getByRole('button', { name: 'Back to Overview', exact: true });
  const content = page.locator('[data-recued-webclient-content]');
  await expect(opener).toBeVisible();
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
  await on.press('Enter');
  await opener.evaluate(button => button.scrollIntoView({ block: 'center' }));
  const overviewTop = await content.evaluate(scroller => scroller.scrollTop);
  expect(overviewTop).toBeGreaterThan(0);

  const openSchedule = async () => {
    await opener.press('Enter');
    await expect(page).toHaveURL(/#automation\/schedules\/desk-schedule-25$/);
    await expect(back).toBeVisible();
  };
  const expectOverview = async () => {
    await expect(page).toHaveURL(/#automation\/all$/);
    await expect(overview).toHaveAttribute('aria-selected', 'true');
    await expect(recipe).toHaveValue('daily-brief');
    await expect(on).toHaveAttribute('aria-pressed', 'true');
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();
    await expect.poll(() => content.evaluate(scroller => scroller.scrollTop)).toBe(overviewTop);
  };

  await openSchedule();
  await back.press('Enter');
  await expectOverview();

  await openSchedule();
  await page.goBack();
  await expectOverview();

  await page.goForward();
  await expect(back).toBeVisible();
  await back.press('Enter');
  await expectOverview();
});

test('Automation contains long rule facts in narrow detail views', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_text=long#automation/triggers`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-automation-route]');
  const row = route.locator(
    '[data-recued-automation-row^="event_trigger:"]',
  );
  await row.getByRole('button', { name: /^Details / }).click();

  const detail = route.locator('[data-recued-automation-detail]');
  await expect(detail).toBeVisible();
  const textOwners = detail.locator(
    '[data-recued-automation-detail-heading] a, .automation-detail-facts, '
    + '.automation-detail-facts dd',
  );
  expect(await textOwners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  expect(await detail.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation contains its narrow authoring picker and modal header', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_text=long#automation/schedules`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  await page.getByRole('button', { name: 'Add schedule' }).click();
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');
  const actions = page.locator('.automation-section-actions');
  const picker = actions.locator('.automation-add-picker');
  const option = picker.locator('.ref-picker-option').first();
  await expect(option).toBeVisible();
  expect(await actions.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
  expect(await picker.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);

  await option.click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog).toBeVisible();
  const headerOwners = dialog.locator(
    '.run-modal-header, .run-modal-title, .run-modal-recipe-id, '
    + '.run-modal-close',
  );
  expect(await headerOwners.evaluateAll((elements) => elements.every(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  ))).toBe(true);
  const closeTarget = await dialog.getByRole('button', { name: 'Close' })
    .boundingBox();
  expect(closeTarget?.width).toBeGreaterThanOrEqual(36);
  expect(closeTarget?.height).toBeGreaterThanOrEqual(36);
  const dialogGeometry = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { left: box.left, right: box.right };
  });
  expect(dialogGeometry.left).toBeGreaterThanOrEqual(15.5);
  expect(dialogGeometry.right).toBeLessThanOrEqual(264.5);
});

test('Automation contains long recovery messages with a usable retry', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_text=long`
    + '&automation_list_response=fail-twice-slow-retry#automation/schedules',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-automation-route]');
  const error = route.locator('[data-recued-automation-error="schedule"]');
  await expect(error).toHaveAttribute('role', 'alert');
  expect(await error.evaluate((element) => {
    const message = element.querySelector('span');
    return element.scrollWidth <= element.clientWidth + 1
      && message !== null
      && message.scrollWidth <= message.clientWidth + 1;
  })).toBe(true);
  const retryTarget = await error.getByRole('button', { name: 'Retry' })
    .boundingBox();
  expect(retryTarget?.width).toBeGreaterThanOrEqual(36);
  expect(retryTarget?.height).toBeGreaterThanOrEqual(36);
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation contains long inline poll status and controls', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_text=long`
    + '&automation_watch_response=slow#automation/triggers',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const route = page.locator('[data-recued-automation-route]');
  const poll = route.locator('.automation-poll');
  await expect(poll).toBeVisible();
  expect(await poll.evaluate((element) => [
    element,
    ...element.querySelectorAll('span'),
  ].every((owner) => owner.scrollWidth <= owner.clientWidth + 1))).toBe(true);
  const targets = await poll.getByRole('button').evaluateAll(
    (buttons) => buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return {
        width: box.width,
        height: box.height,
        clientWidth: button.clientWidth,
        scrollWidth: button.scrollWidth,
      };
    }),
  );
  for (const target of targets) {
    expect(target.width).toBeGreaterThanOrEqual(36);
    expect(target.height).toBeGreaterThanOrEqual(36);
    expect(target.scrollWidth).toBeLessThanOrEqual(target.clientWidth + 1);
  }
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation view tabs form one arrow-key keyboard stop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#automation'));

  // Three views: Overview, Coming up and Done (D-410 ruling 22, step 3c).
  const tabs = page.locator(`[${AUTOMATION_SUBNAV}]`);
  const all = page.locator(`[${AUTOMATION_SUBNAV}="all"]`);
  const comingUp = page.locator(`[${AUTOMATION_SUBNAV}="coming-up"]`);
  const done = page.locator(`[${AUTOMATION_SUBNAV}="done"]`);
  const panel = page.locator(`[${AUTOMATION_SECTION_PANEL}]`);
  await expect(tabs).toHaveCount(3);
  const tabHeights = await tabs.evaluateAll((nodes) => nodes.map(
    (node) => node.getBoundingClientRect().height,
  ));
  expect(Math.min(...tabHeights)).toBeGreaterThanOrEqual(36);
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-automation-section-tab-all',
  );
  await expect(page.getByRole('tabpanel', { name: /Overview/ })).toBeVisible();
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect(all).toHaveAttribute('tabindex', '0');
  const stops = () => tabs.evaluateAll((nodes) => nodes.filter(
    (node) => node.getAttribute('tabindex') === '0',
  ).length);
  expect(await stops()).toBe(1);

  await all.focus();
  await page.keyboard.press('ArrowRight');
  await expect(comingUp).toHaveAttribute('aria-selected', 'true');
  await expect(comingUp).toHaveAttribute('tabindex', '0');
  await expect(comingUp).toBeFocused();
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    'recued-automation-section-tab-coming-up',
  );
  await expect(page).toHaveURL(/#automation\/coming-up$/);

  await page.keyboard.press('Home');
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect(all).toBeFocused();
  await page.keyboard.press('End');
  await expect(done).toBeFocused();
  await expect(done).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect(all).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(done).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(comingUp).toBeFocused();

  // A list by kind (a rule's Details, an older link) has no tab of its own:
  // the nav keeps its one keyboard stop.
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  await expect(all).toHaveAttribute('aria-selected', 'false');
  await expect(all).toHaveAttribute('tabindex', '0');
  expect(await stops()).toBe(1);
});

test('Automation keeps keyboard focus on its status filter through repaint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // D-319 §5.4 — the one list filters by its chips; a list by kind keeps
  // its Status filter.
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const status = page.locator(`[${AUTOMATION_STATUS_FILTER}]`);
  await expect(status).toBeVisible();
  await status.focus();
  await expect(status).toBeFocused();
  await status.selectOption('on');

  await expect(status).toHaveValue('on');
  await expect(status).toBeFocused();
});

test('Automation keeps keyboard focus on its origin filter through repaint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));

  const origin = page.locator(`[${AUTOMATION_ORIGIN_FILTER}]`);
  await expect(origin).toBeVisible();
  await origin.focus();
  await expect(origin).toBeFocused();
  await origin.selectOption('user');

  await expect(origin).toHaveValue('user');
  await expect(origin).toBeFocused();
});

test('Automation keeps a failed Schedules Retry focused and single-flight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_list_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const error = page.locator('[data-recued-automation-error="schedule"]');
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText('Schedules are temporarily unavailable.');
  const retry = page.locator(`[${AUTOMATION_RETRY}="schedules"]`);
  await expect(retry).toHaveText('Retry');
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('schedules.list'),
  );
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.list')),
  ).toBe(before + 1);

  await expect(error).toHaveCount(0);
  await expect(page.locator(
    '[data-recued-automation-action="detail:schedule"]'
    + '[data-rule-id="schedule-e2e-1"]',
  )).toBeVisible();
  // D-319 §5.4 — a list by kind has no tab of its own: focus lands on the
  // nav's one keyboard stop.
  await expect(page.locator(`[${AUTOMATION_SUBNAV}="all"]`))
    .toBeFocused();
});

test('Automation returns a failed Schedules Retry to its alert action', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_list_response=fail-twice-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const retry = page.locator(`[${AUTOMATION_RETRY}="schedules"]`);
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');

  await expect(retry).toHaveText('Retry');
  await expect(retry).not.toHaveAttribute('aria-disabled');
  await expect(retry).not.toHaveAttribute('aria-busy');
  await expect(retry).toBeFocused();
  await expect(page.locator('[data-recued-automation-error="schedule"]'))
    .toHaveAttribute('role', 'alert');
});

test('Automation gives standalone row navigation a full mobile target', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=dishes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/dishes'));

  const recipe = page.getByRole('button', { name: /^Details Morning digest · daily-brief/ });
  await expect(recipe).toBeVisible();
  expect((await recipe.boundingBox())?.height).toBeGreaterThanOrEqual(36);

  const route = page.locator('[data-recued-automation-route]');
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation gives list and detail handoffs full mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const route = page.locator('[data-recued-automation-route]');
  const listHandoffs = route.locator('a:visible');
  await expect(route.getByRole('link', { name: /^View flow/ })).toHaveAttribute('href', '#automation/flow/schedules/schedule-e2e-1');
  await expect(listHandoffs).toHaveCount(3);
  for (const link of await listHandoffs.all()) {
    const target = await link.boundingBox();
    expect(target?.width).toBeGreaterThanOrEqual(36);
    expect(target?.height).toBeGreaterThanOrEqual(36);
  }

  await page.locator(
    '[data-recued-automation-action="detail:schedule"]'
    + '[data-rule-id="schedule-e2e-1"]',
  ).click();
  const detailHandoffs = route.locator('a:visible');
  await expect(route.getByRole('link', { name: 'View flow', exact: true })).toHaveAttribute('href', '#automation/flow/schedules/schedule-e2e-1');
  await expect(detailHandoffs).toHaveCount(4);
  for (const link of await detailHandoffs.all()) {
    const target = await link.boundingBox();
    expect(target?.width).toBeGreaterThanOrEqual(36);
    expect(target?.height).toBeGreaterThanOrEqual(36);
  }
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);
});

test('Automation recovers a failed dish history read without losing focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=dishes&automation_history_response=fail-once-slow-retry`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/dishes'));

  const dish = page.locator(`[${AUTOMATION_ROW}="dish:dish-e2e-1"]`);
  const details = dish.locator(
    '[data-recued-automation-action="detail:dish"]',
  );
  await details.focus();
  await page.keyboard.press('Enter');

  const heading = page.getByRole('heading', { name: 'Morning digest · daily-brief', exact: true });
  const error = page.locator(
    `[${AUTOMATION_DISH_HISTORY_ERROR}="dish-e2e-1"]`,
  );
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText('Dish history is temporarily unavailable.');
  await expect(page.getByText('No runs recorded for this dish.')).toHaveCount(0);
  await expect(heading).toBeFocused();

  const retry = page.locator(
    `[${AUTOMATION_DISH_HISTORY_RETRY}="dish-e2e-1"]`,
  );
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('dishes.history'),
  );
  await retry.focus();
  await page.keyboard.press('Enter');

  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-disabled', 'true');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).not.toHaveAttribute('disabled');
  await expect(retry).toBeFocused();
  await retry.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('dishes.history')),
  ).toBe(before + 1);

  await expect(error).toHaveCount(0);
  await expect(page.locator(
    `[${AUTOMATION_DISH_HISTORY}="dish-e2e-1"]`,
  )).toContainText('succeeded');
  await expect(heading).toBeFocused();
});

test('View flow requires a fresh confirmation when a schedule joins a paused dish', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const dish: Dish = {
    dish_id: 'dsh_orders', recipe_id: 'orders', publisher_id: 'local', name: 'Orders',
    enabled: false, is_default: true, created_at: FIXED_NOW, config_overlay: {},
  };
  const schedules: ServerSchedule[] = [];
  const writes: unknown[] = [];
  await page.exposeFunction('reviewOrders', (method: string, raw: unknown) => {
    if (method === 'schedules.list') return { result: { schedules } };
    if (method === 'dishes.list') {
      const { review } = raw as { review?: { dish_id: string; action: string } };
      return { result: { dishes: [dish], ...(review?.action === 'resume' && { review: {
        ...review, revision: schedules.length ? 'updated' : 'original', schedules, triggers: [], resume_at: {},
      } }) } };
    }
    if (method === 'dishes.update') {
      writes.push(raw);
      if ((raw as { expected_starts_revision: string }).expected_starts_revision !== 'updated') {
        return { error: { code: 'conflict', message: 'Starts changed.' } };
      }
      dish.enabled = schedules[0]!.enabled = true;
      return { result: { dish } };
    }
    return undefined;
  });
  await page.addInitScript(() => {
    window.__connectionsFixture = (window as unknown as { reviewOrders: NonNullable<Window['__connectionsFixture']> }).reviewOrders;
  });
  await page.goto(`${HARNESS_URL}?automation=dishes#automation/flow/dishes/dsh_orders`);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const resume = dialog.getByRole('button', { name: 'Resume all', exact: true });
  await expect(resume).toBeVisible();
  schedules.push({
    dish_id: dish.dish_id, recipe_id: dish.recipe_id, publisher_id: dish.publisher_id, schedule_id: 'added',
    cron_expression: '0 12 * * *', enabled: false, created_at: FIXED_NOW, last_run_at: null,
    next_run_at: null, last_status: null, last_error: null,
  });
  await resume.click();
  await dialog.getByRole('button', { name: 'Review changes' }).click();
  await expect(dialog.getByRole('link', { name: /Review schedule/ })).toHaveAttribute('href', '#automation/schedules/added');
  expect(writes).toEqual([{ dish_id: dish.dish_id, enabled: true, expected_starts_revision: 'original' }]);
  expect(dish.enabled).toBe(false);
  await resume.click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual({ dish_id: dish.dish_id, enabled: true, expected_starts_revision: 'updated' });
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('Dishes reopens the review when a rule joins a same-named dish before removal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const dishes: Dish[] = ['handoff', 'invoices'].map(recipe_id => ({
    dish_id: 'dsh_' + recipe_id, recipe_id, publisher_id: 'local', name: 'South desk',
    is_default: true, enabled: true, config_overlay: {}, created_at: FIXED_NOW,
  }));
  const schedules: ServerSchedule[] = [];
  const deleted: unknown[] = [];
  await page.exposeFunction('readDesk', (method: string, raw: unknown) => {
    if (method === 'schedules.list') return { result: { schedules } };
    if (method === 'dishes.list') {
      const { review } = raw as { review?: { dish_id: string; action: string } };
      return { result: { dishes, ...(review && { review: {
        ...review, revision: schedules.length ? 'new' : 'initial', schedules, triggers: [], resume_at: {},
      } }) } };
    }
    if (method === 'dishes.delete') {
      deleted.push(raw);
      dishes.shift();
      schedules.length = 0;
      return { result: { deleted: true } };
    }
    return undefined;
  });
  await page.addInitScript(() => {
    window.__connectionsFixture = (window as unknown as { readDesk: NonNullable<Window['__connectionsFixture']> }).readDesk;
  });
  await page.goto(`${HARNESS_URL}?automation=dishes#automation/dishes`);
  await expect(page.getByRole('button', { name: /^Details South desk · invoices/ })).toBeVisible();
  const row = page.locator('[data-recued-automation-row="dish:dsh_handoff"]');
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'Remove South desk · handoff' }).click();
  const review = page.getByRole('dialog', { name: 'Remove this dish?' });
  const remove = review.getByRole('button', { name: 'Remove dish', exact: true });
  await expect(remove).toBeVisible();
  schedules.push({
    dish_id: 'dsh_handoff', recipe_id: 'handoff', schedule_id: 'late', publisher_id: 'local',
    cron_expression: '0 16 * * *', enabled: true, created_at: FIXED_NOW, last_run_at: null,
    next_run_at: FIXED_NOW + 86_400_000, last_status: null, last_error: null,
  });
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: { kind: 'automation_rule_changed', cursor: 47 } }));
  await expect(review.getByRole('link', { name: /Review schedule/ })).toHaveAttribute('href', '#automation/schedules/late');
  await expect(remove).toHaveCount(0);
  expect(deleted).toEqual([]);
  await review.getByRole('button', { name: 'Review changes' }).click();
  await remove.click();
  await expect(review).toHaveCount(0);
  expect(deleted).toEqual([{ dish_id: 'dsh_handoff', expected_starts_revision: 'new' }]);
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Details South desk · invoices/ })).toBeVisible();
});

test('Automation keeps dish rename focus through cancel and save reconciliation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=dishes&hold_rpc=dishes.update`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/dishes'));

  const rename = page.getByRole('button', {
    name: 'Rename Morning digest · daily-brief',
    exact: true,
  });
  await rename.focus();
  await page.keyboard.press('Enter');

  const input = page.getByRole('textbox', {
    name: 'Rename Morning digest · daily-brief',
    exact: true,
  });
  await expect(input).toHaveValue('Morning digest');
  await expect(input).toBeFocused();
  const cancel = page.getByRole('button', {
    name: 'Cancel renaming Morning digest · daily-brief',
    exact: true,
  });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(rename).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await input.fill('Evening digest');
  await input.evaluate(field => (field as HTMLInputElement).setSelectionRange(1, 6));
  const beforeRefresh = await page.evaluate(() => {
    const count = window.__app.rpcCallCount('dishes.list');
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'automation_rule_changed', cursor: 34 } });
    return count;
  });
  await page.waitForFunction(count => window.__app.rpcCallCount('dishes.list') > count, beforeRefresh);
  await expect(input).toHaveValue('Evening digest');
  await expect(input).toBeFocused();
  expect(await input.evaluate(el => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd])).toEqual([1, 6]);
  const save = page.getByRole('button', {
    name: 'Save name for Morning digest · daily-brief',
    exact: true,
  });
  const updatesBefore = await page.evaluate(() => {
    window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
    return window.__app.rpcCallCount('dishes.update');
  });
  await save.focus();
  await page.keyboard.press('Enter');

  const renaming = page.getByRole('button', {
    name: 'Renaming… Morning digest · daily-brief',
    exact: true,
  });
  await expect(renaming).toHaveText('Renaming…');
  await expect(renaming).toHaveAttribute('aria-disabled', 'true');
  await expect(renaming).toHaveAttribute('aria-busy', 'true');
  await expect(renaming).not.toHaveAttribute('disabled');
  await expect(renaming).toBeFocused();
  await renaming.dispatchEvent('click');
  await renaming.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('dishes.update')),
  ).toBe(updatesBefore + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('dishes.update'))).toBe(1);

  const renamed = page.getByRole('button', {
    name: 'Rename Evening digest · daily-brief',
    exact: true,
  });
  await expect(renamed).toBeVisible();
  await expect(renamed).toBeFocused();
});

test('Automation keeps focus on its recipe filter after keyboard selection', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  await expect(page.locator(
    '[data-recued-automation-action="detail:schedule"]'
    + '[data-rule-id="schedule-e2e-1"]',
  )).toBeVisible();

  const picker = page.getByRole('combobox', {
    name: 'Show only one Recipe',
  });
  await picker.focus();
  await expect(page.getByRole('option', { name: 'daily-brief', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const composingEnter = await picker.evaluate((input) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    const dispatched = input.dispatchEvent(event);
    return { dispatched, defaultPrevented: event.defaultPrevented };
  });
  expect(composingEnter).toEqual({
    dispatched: true,
    defaultPrevented: false,
  });
  await expect(picker).toHaveValue('');
  await expect(page.getByRole('option', { name: 'daily-brief', exact: true }))
    .toBeVisible();
  expect((await page.getByRole('option', {
    name: 'daily-brief',
    exact: true,
  }).boundingBox())?.height).toBeGreaterThanOrEqual(36);
  await page.keyboard.press('Enter');

  await expect(picker).toHaveValue('daily-brief');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('option', {
    name: 'daily-brief',
    exact: true,
  })).toHaveCount(0);
  expect((await picker.boundingBox())?.height).toBeGreaterThanOrEqual(36);

  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  const clear = page.getByRole('button', { name: 'Clear selection' });
  await expect(clear).toBeFocused();
  const clearTarget = await clear.boundingBox();
  expect(clearTarget?.width).toBeGreaterThanOrEqual(36);
  expect(clearTarget?.height).toBeGreaterThanOrEqual(36);
  await page.keyboard.press('Enter');
  await expect(picker).toHaveValue('');
  await expect(picker).toBeFocused();
});

test('Automation preserves a recipe query and caret through live refresh', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  await expect(page.locator(
    '[data-recued-automation-action="detail:schedule"]'
    + '[data-rule-id="schedule-e2e-1"]',
  )).toBeVisible();

  const picker = page.getByRole('combobox', {
    name: 'Show only one Recipe',
  });
  await picker.fill('daily');
  await picker.evaluate((input) => {
    (input as HTMLInputElement).setSelectionRange(2, 2);
  });
  const listCalls = await page.evaluate(
    () => window.__app.rpcCallCount('schedules.list'),
  );
  await page.evaluate(() => {
    window.__app.fireMessage({
      type: 'server_event',
      event: { kind: 'automation_rule_changed', cursor: 51 },
    });
  });
  await page.waitForFunction(
    (before) => window.__app.rpcCallCount('schedules.list') > before,
    listCalls,
  );

  await expect(picker).toHaveValue('daily');
  await expect(picker).toBeFocused();
  expect(await picker.evaluate((input) =>
    (input as HTMLInputElement).selectionStart)).toBe(2);
});

test('Automation keeps a row\'s own buttons and a filter chip focused through live refresh', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  let cursor = 60;
  const refresh = async (): Promise<void> => {
    const listCalls = await page.evaluate(() => window.__app.rpcCallCount('schedules.list'));
    cursor += 1;
    await page.evaluate((at) => {
      window.__app.fireMessage({ type: 'server_event', event: { kind: 'automation_rule_changed', cursor: at } });
    }, cursor);
    await page.waitForFunction(
      (before) => window.__app.rpcCallCount('schedules.list') > before,
      listCalls,
    );
  };

  // Every read draws the list again, each server event's among them: a row's
  // toggle or Remove lost the focus unless it was the one pressed (2026-12-06).
  for (const action of ['toggle:schedule:off', 'delete:schedule']) {
    const button = page.locator(
      `[data-recued-automation-action="${action}"][data-rule-id="schedule-e2e-1"]`,
    );
    await button.focus();
    await expect(button).toBeFocused();
    await refresh();
    await expect(button).toBeFocused();
  }

  // D-319 §5.4 — the one list's filter chips too.
  await page.evaluate(() => window.__app.setHash('#automation'));
  const chip = page.locator('[data-recued-automation-chip="on"]');
  await expect(chip).toBeVisible();
  await chip.focus();
  await refresh();
  await expect(chip).toBeFocused();
});

test('Automation moves focus into and back from its Add picker', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const add = page.getByRole('button', { name: 'Add schedule' });
  await expect(add).toBeVisible();
  await add.focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');

  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('aria-expanded', 'true');
  await expect(picker).toBeFocused();

  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
  await expect(page.getByLabel('Schedule type', { exact: true })).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(picker).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('Automation Add inventory retry stays explicit, single-flight, and focus-owned', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules`
    + '&automation_recipe_list_response=fail-once-slow-retry'
    + '#automation/schedules',
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.waitForFunction(
    () => window.__app.rpcCallCount('recipe.list') >= 2,
  );

  const add = page.getByRole('button', { name: 'Add schedule' });
  await add.focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');

  const failure = page.locator(`[${AUTOMATION_ADD_ERROR}="schedules"]`);
  await expect(failure).toHaveAttribute('role', 'alert');
  await expect(failure).toContainText(
    'Installed recipes are temporarily unavailable.',
  );
  await expect(page.getByText('No installed Recipes match.')).toHaveCount(0);
  await expect(page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  })).toHaveCount(0);

  const retry = page.locator(`[${AUTOMATION_ADD_RETRY}="schedules"]`);
  await retry.focus();
  const callsBeforeRetry = await page.evaluate(() => {
    window.__app.holdRpcResponses!('recipe.list');
    return window.__app.rpcCallCount('recipe.list');
  });
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('recipe.list')),
  ).toBe(callsBeforeRetry + 1);
  expect(await page.evaluate(
    () => window.__app.releaseRpcResponses!('recipe.list'),
  )).toBe(1);

  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await expect(picker).toBeVisible();
  await expect(picker).toBeFocused();
  await expect(failure).toHaveCount(0);
});

test('Automation returns schedule-modal focus to its Add trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const add = page.getByRole('button', { name: 'Add schedule' });
  await add.click();
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');
  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await picker.fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog.getByRole('tab', { name: 'Schedule' }))
    .toHaveAttribute('aria-selected', 'true');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await page.keyboard.press('Enter');

  await expect(dialog).toHaveCount(0);
  await expect(add).toBeVisible();
  await expect(add).toBeFocused();
});

test('Automation keeps its create modal owned until the command settles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules&hold_rpc=triggers.create`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));

  const routeAdd = page.getByRole('button', { name: 'Add trigger' });
  await routeAdd.click();
  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await picker.fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.locator('[data-recued-run-modal-pattern]').fill('data.mail.**');
  const add = dialog.getByRole('button', { name: 'Add trigger' });
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
  });
  await add.focus();
  await page.keyboard.press('Enter');

  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await page.evaluate(() => window.__app.setHash('#data'));
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Something is still happening here. Leave anyway?',
  );
  await expect(page).toHaveURL(/#automation\/triggers$/);
  await expect(dialog).toBeVisible();
  await expect(add).toBeFocused();
  await expect(add).toHaveAttribute('aria-busy', 'true');
  await expect(add).toBeFocused();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toHaveAttribute('aria-disabled', 'true');
  await expect(close).not.toHaveAttribute('disabled');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await close.evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(dialog).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('triggers.create')),
  ).toBe(1);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('triggers.create'))).toBe(1);
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(1);
  await expect(close).not.toHaveAttribute('aria-disabled');
  await close.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(routeAdd).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(page).toHaveURL(/#data$/);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('Automation Overview restores the exact schedule action through a mutation re-list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&hold_rpc=schedules.update`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/all'));

  const row = page.locator(`[${AUTOMATION_ROW}="schedule:schedule-e2e-1"]`);
  const opener = row.locator(`[${AUTOMATION_OVERVIEW_MENU}] > summary`);
  await opener.press('Enter');

  const pause = page.locator(
    '[data-recued-automation-action="toggle:schedule:off"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await expect(pause).toBeVisible();
  await pause.focus();
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('schedules.update'),
  );
  await page.keyboard.press('Enter');

  await expect(pause).toHaveText('Pausing…');
  await expect(pause).toHaveAttribute('aria-disabled', 'true');
  await expect(pause).toHaveAttribute('aria-busy', 'true');
  await expect(pause).not.toHaveAttribute('disabled');
  await expect(pause).toBeFocused();
  await pause.dispatchEvent('click');
  await pause.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.update')),
  ).toBe(before + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('schedules.update'))).toBe(1);

  const resume = page.locator(
    '[data-recued-automation-action="toggle:schedule:on"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await expect(resume).toBeVisible();
  await expect(resume).toBeFocused();
  await expect(row.locator('[data-recued-automation-state]')).toHaveText('Paused');

  await page.keyboard.press('Enter');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.update')),
  ).toBe(before + 2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('schedules.update'))).toBe(1);
  await expect(pause).toBeVisible();
  await expect(pause).toBeFocused();
  await expect(row.locator('[data-recued-automation-state]')).toHaveText('On');
  const remove = row.getByRole('button', { name: /^Remove / });
  await remove.press('Enter');
  await expect(row.getByRole('button', { name: /^Confirm remove / })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.delete'))).toBe(0);
  await row.getByRole('button', { name: /^Cancel / }).press('Enter');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(pause).toBeHidden();
  await expect(row.getByRole('button', { name: /^Details / })).toBeInViewport({ ratio: 0.99 });
});

test('Automation restores failed schedule mutation focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_schedule_response=fail-slow&hold_rpc=schedules.update`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const pause = page.locator(
    '[data-recued-automation-action="toggle:schedule:off"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await pause.focus();
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() }));
  await page.keyboard.press('Enter');

  await expect(pause).toHaveText('Pausing…');
  await expect(pause).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.update')),
  ).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('schedules.update'))).toBe(1);
  await expect(page.getByRole('alert')).toHaveText(
    'Schedule update unavailable.',
  );
  await expect(pause).toHaveText('Pause');
  await expect(pause).toBeFocused();
  await expect(page.locator('[data-recued-automation-state]')).toHaveText('On');
});

test('Automation keeps manual watch runs owned through reconciliation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules&automation_watch_response=success#automation/triggers`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const row = page.locator(
    `[${AUTOMATION_ROW}="watch:hubspot/deal/main-crm"]`,
  );
  const runNow = page.locator(
    '[data-recued-automation-action="run:watch"]'
    + '[data-rule-id="hubspot/deal/main-crm"]',
  );
  // D-319 §5.4 — the nav's other view.
  const schedulesTab = page.locator(
    '[data-recued-automation-subnav="coming-up"]',
  );
  const statusFilter = page.locator(`[${AUTOMATION_STATUS_FILTER}]`);
  // The filter row goes inert while the run is pending, and the select with
  // it, however deep in the row the select sits.
  const inertAroundStatusFilter = page.locator('[inert]').filter({ has: statusFilter });

  await expect(row).toContainText('last poll never');
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-audit-confirm-count', '0');
    window.confirm = (message?: string): boolean => {
      const root = document.documentElement;
      const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
      root.setAttribute('data-audit-confirm-count', String(count + 1));
      root.setAttribute('data-audit-confirm-message', message ?? '');
      return false;
    };
  });
  await runNow.focus();
  const listCallsBefore = await page.evaluate(() => {
    window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
    window.__app.holdRpcResponses!('watch.run_now');
    window.__app.holdRpcResponses!('watch.list');
    return window.__app.rpcCallCount('watch.list');
  });
  await page.keyboard.press('Enter');

  await expect(runNow).toHaveText('Running…');
  await expect(runNow).toHaveAttribute('aria-disabled', 'true');
  await expect(runNow).toHaveAttribute('aria-busy', 'true');
  await expect(runNow).not.toHaveAttribute('disabled');
  await expect(runNow).toBeFocused();
  await expect(schedulesTab).toHaveAttribute('aria-disabled', 'true');
  await expect(inertAroundStatusFilter).toHaveCount(1);

  // These internal controls bypass the shell's route-switch guard. Even a
  // synthetic activation must leave the pending action visible and focused.
  await schedulesTab.dispatchEvent('click');
  await expect(page).toHaveURL(/#automation\/triggers$/);
  await expect(runNow).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#data'));
  const html = page.locator('html');
  await expect(html).toHaveAttribute(
    'data-audit-confirm-message',
    'Something is still happening here. Leave anyway?',
  );
  await expect(page).toHaveURL(/#automation\/triggers$/);
  await expect(runNow).toBeFocused();
  await runNow.dispatchEvent('click');
  await runNow.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('watch.run_now')),
  ).toBe(1);

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('watch.run_now'))).toBe(1);
  // The RPC has landed, but the authoritative watch re-list is deliberately
  // still pending. Progress ownership must span that reconciliation gap.
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('watch.list')),
  ).toBe(listCallsBefore + 1);
  await expect(runNow).toHaveText('Running…');
  await expect(runNow).toBeFocused();

  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('watch.list'))).toBe(1);
  await expect(runNow).toHaveText('Run now');
  await expect(runNow).not.toHaveAttribute('aria-busy');
  await expect(runNow).toBeFocused();
  await expect(row).not.toContainText('last poll never');
  await expect(schedulesTab).not.toHaveAttribute('aria-disabled');
  await expect(inertAroundStatusFilter).toHaveCount(0);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');

  await schedulesTab.click();
  await expect(page).toHaveURL(/#automation\/coming-up$/);
});

test('Automation restores failed manual watch runs for retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_watch_response=fail-once-slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));

  const runNow = page.locator(
    '[data-recued-automation-action="run:watch"]'
    + '[data-rule-id="hubspot/deal/main-crm"]',
  );
  // D-319 §5.4 — the nav's other view.
  const schedulesTab = page.locator(
    '[data-recued-automation-subnav="coming-up"]',
  );
  await runNow.focus();
  await page.keyboard.press('Enter');
  await expect(runNow).toHaveText('Running…');

  await schedulesTab.dispatchEvent('click');
  await expect(page).toHaveURL(/#automation\/triggers$/);
  await expect(runNow).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText('Watch run unavailable.');
  await expect(runNow).toHaveText('Run now');
  await expect(runNow).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(runNow).toHaveText('Running…');
  await expect(runNow).toHaveText('Run now');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(runNow).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('watch.run_now')),
  ).toBe(2);
});

test('Automation gives repeated schedule actions exact accessible owners', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`${HARNESS_URL}?automation=delete`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const actionNames = [
    'Pause daily-brief (schedule-e2e-1)',
    'Pause weekly-report (schedule-e2e-2)',
    'Remove daily-brief (schedule-e2e-1)',
    'Remove weekly-report (schedule-e2e-2)',
    'Details daily-brief (schedule-e2e-1)',
    'Details weekly-report (schedule-e2e-2)',
  ];
  for (const name of actionNames) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
  }

  const rowLayout = await page.locator(
    `[${AUTOMATION_ROW}="schedule:schedule-e2e-1"]`,
  ).evaluate((row) => {
    const content = row.firstElementChild?.getBoundingClientRect();
    const actions = row.querySelector('.automation-row-actions')
      ?.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    return {
      rowWidth: bounds.width,
      contentWidth: content?.width ?? 0,
      contentBottom: content?.bottom ?? Number.POSITIVE_INFINITY,
      actionsTop: actions?.top ?? Number.NEGATIVE_INFINITY,
    };
  });
  expect(rowLayout.contentWidth).toBeGreaterThanOrEqual(
    rowLayout.rowWidth - 25,
  );
  expect(rowLayout.actionsTop).toBeGreaterThanOrEqual(
    rowLayout.contentBottom,
  );

  const weeklyDetails = page.getByRole('button', {
    name: 'Details weekly-report (schedule-e2e-2)',
    exact: true,
  });
  await weeklyDetails.focus();
  await page.keyboard.press('Enter');

  const heading = page.getByRole('heading', {
    name: 'weekly-report',
    exact: true,
  });
  await expect(heading).toBeFocused();
  const back = page.getByRole('button', { name: 'Back to Schedules' });
  await back.focus();
  await page.keyboard.press('Enter');

  await expect(weeklyDetails).toBeVisible();
  await expect(weeklyDetails).toBeFocused();
});

test('Automation focuses schedule details and restores the exact row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const details = page.locator(
    '[data-recued-automation-action="detail:schedule"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await expect(details).toBeVisible();
  await details.focus();
  await page.keyboard.press('Enter');

  const heading = page.getByRole('heading', { name: 'daily-brief', exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page).toHaveURL(/#automation\/schedules\/schedule-e2e-1$/);

  const deletesBefore = await page.evaluate(
    () => window.__app.rpcCallCount('schedules.delete'),
  );
  const remove = page.getByRole('button', { name: 'Remove', exact: true });
  await remove.focus();
  await page.keyboard.press('Enter');
  const confirm = page.locator(
    '[data-recued-automation-action="delete-confirm:schedule"]',
  );
  await expect(confirm).toHaveText('Confirm remove');
  await expect(confirm).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.delete')),
  ).toBe(deletesBefore);
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();

  const back = page.getByRole('button', { name: 'Back to Schedules' });
  await back.focus();
  await page.keyboard.press('Enter');

  await expect(details).toBeVisible();
  await expect(details).toBeFocused();
  await expect(page).toHaveURL(/#automation\/schedules$/);
});

test('Automation advances focus after removing a schedule', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=delete&automation_schedule_delete_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const removed = page.locator(
    `[${AUTOMATION_ROW}="schedule:schedule-e2e-1"]`,
  );
  const successor = page.locator(
    `[${AUTOMATION_ROW}="schedule:schedule-e2e-2"]`,
  );
  await expect(removed).toBeVisible();
  const remove = removed.locator(
    '[data-recued-automation-action="delete:schedule"]',
  );
  const before = await page.evaluate(
    () => window.__app.rpcCallCount('schedules.delete'),
  );
  await remove.focus();
  await page.keyboard.press('Enter');

  const confirm = removed.locator(
    '[data-recued-automation-action="delete-confirm:schedule"]',
  );
  await expect(confirm).toHaveText('Confirm remove');
  await expect(confirm).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.delete')),
  ).toBe(before);
  const cancel = removed.locator(
    '[data-recued-automation-action="delete-cancel:schedule"]',
  );
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.delete')),
  ).toBe(before);

  await page.keyboard.press('Enter');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveText('Removing…');
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expect(confirm).toHaveAttribute('aria-busy', 'true');
  await expect(confirm).not.toHaveAttribute('disabled');
  await expect(confirm).toBeFocused();
  await confirm.dispatchEvent('click');
  await confirm.dispatchEvent('click');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.delete')),
  ).toBe(before + 1);

  await expect(removed).toHaveCount(0);
  await expect(successor).toBeVisible();
  await expect(successor.locator(
    '[data-recued-automation-action="detail:schedule"]',
  )).toBeFocused();
});

test('Automation keeps failed schedule removal confirmed and focused', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=delete&automation_schedule_delete_response=fail-slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const removed = page.locator(
    `[${AUTOMATION_ROW}="schedule:schedule-e2e-1"]`,
  );
  const remove = removed.locator(
    '[data-recued-automation-action="delete:schedule"]',
  );
  await remove.focus();
  await page.keyboard.press('Enter');
  const confirm = removed.locator(
    '[data-recued-automation-action="delete-confirm:schedule"]',
  );
  await expect(confirm).toHaveText('Confirm remove');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(confirm).toHaveText('Removing…');
  await expect(confirm).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText(
    'Schedule removal unavailable.',
  );
  await expect(confirm).toHaveText('Confirm remove');
  await expect(confirm).toBeFocused();
  await expect(removed).toBeVisible();
  const cancel = removed.locator(
    '[data-recued-automation-action="delete-cancel:schedule"]',
  );
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(remove).toBeFocused();
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.delete')),
  ).toBe(1);
});
