import { expect, test, type Page } from '@playwright/test';
import type { AutoRunStatusEntry, EventTrigger, PromptSchedule, PromptScheduleInput, ServerSchedule } from '@recued/contracts';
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
const AUTOMATION_DISH_HISTORY = 'data-recued-dish-history';
const AUTOMATION_DISH_HISTORY_ERROR = 'data-recued-dish-history-error';
const AUTOMATION_DISH_HISTORY_RETRY = 'data-recued-dish-history-retry';

installFullAppHooks();

const openTriggerWorkspaceFixture = async (page: Page, mode: 'review' | 'saved' | 'refused'): Promise<void> => {
  await page.addInitScript((scenario) => {
    const now = Date.UTC(2026, 10, 24, 12);
    let triggers: EventTrigger[] = Array.from({ length: scenario === 'review' ? 32 : 2 }, (_, index) => ({
      trigger_id: `desk-trigger-${index + 1}`,
      recipe_id: index === 1 && scenario !== 'review' ? 'autorun-live-1' : 'daily-brief',
      publisher_id: 'recued-core',
      pattern: `data.mail.mailbox-${index + 1}.created`,
      enabled: scenario !== 'review' || index === 31,
      created_at: now - 86_400_000,
      last_fired_at: now - index * 3_600_000,
      last_error: scenario === 'review' && index !== 31 ? `Last dispatch for mailbox ${index + 1} failed.` : null,
      origin: index === 30 ? 'recipe' : 'user',
    }));
    Object.assign(window, { __connectionsFixture: async (method: string, args: { trigger_id?: string; enabled?: boolean }) => {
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
  const address = mode === 'review' ? '#automation/all' : '&hold_rpc=triggers.update#automation/triggers';
  await page.goto(`${HARNESS_URL}?automation=rules${address}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

test('Automation desktop trigger review restores the filters, scroll and last row on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openTriggerWorkspaceFixture(page, 'review');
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
  await expect(inspector.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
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
    const pause = inspector.getByRole('button', { name: 'Pause', exact: true });
    await pause.press('Enter');
    const pending = inspector.getByRole('button', { name: 'Pausing…', exact: true });
    await expect(pending).toHaveAttribute('aria-busy', 'true');
    await pending.dispatchEvent('click');
    await other.click();
    await expect(other).toHaveAttribute('aria-current', 'true');
    await expect(heading).toBeFocused();
    await expect(paused).toContainText('Pausing…');
    await expect(pause).not.toHaveAttribute('aria-busy');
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
      await expect(paused.locator('[data-recued-automation-state]')).toHaveText('Paused');
    } else {
      await expect(paused.getByRole('alert')).toHaveText('The trigger could not be paused.');
    }
    await expect(paused).not.toContainText('Pausing…');
    await expect(pause).toBeVisible();
    await expect(heading).toBeFocused();
    await expect(inspector).not.toContainText('The trigger could not be paused.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('triggers.update'))).toBe(1);
    await paused.getByRole('button').click();
    if (result === 'saved') await expect(inspector.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    else await expect(inspector.getByRole('region', { name: 'What starts it' })).toContainText('The trigger could not be paused.');
  });
}

const openScheduleWorkspaceFixture = async (page: Page, mode: 'review' | 'saved' | 'refused'): Promise<void> => {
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
  const address = mode === 'review' ? '#automation/all' : '&hold_rpc=schedules.update#automation/schedules';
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
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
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
  await expect(recipe).toHaveValue('daily-brief');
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

test('Automation is one list by recipe and dish, with filters and a way back from Details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?automation=dishes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation'));

  const route = page.locator('[data-recued-automation-route]');
  const group = route.locator('[data-recued-automation-recipe="daily-brief"]');
  const line = group.locator('li[data-recued-automation-dish="dish-e2e-1"]');
  await expect(line).toBeVisible();
  // A schedule made before D-319 belongs to no dish: it sits under its recipe.
  await expect(group.locator('[data-recued-automation-row="schedule:schedule-e2e-1"]')).toBeVisible();
  expect(await route.evaluate(
    (element) => element.scrollWidth <= element.clientWidth,
  )).toBe(true);

  const off = route.locator('[data-recued-automation-chip="off"]');
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await expect(off).toBeFocused();
  await expect(line).toHaveCount(0);
  await off.click();
  await expect(off).toHaveAttribute('aria-pressed', 'false');
  await expect(line).toBeVisible();

  const details = line.locator('[data-recued-automation-action="detail:dish"]');
  await details.click();
  const back = route.locator('[data-recued-automation-back]');
  await expect(back).toHaveText('Back to Overview');
  await expect(page).toHaveURL(/#automation\/dishes\/dish-e2e-1$/);
  await back.click();
  await expect(page).toHaveURL(/#automation\/all$/);
  await expect(details).toBeFocused();
});

test('Schedule Details returns to the filtered Overview and its exact keyboard stop on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${HARNESS_URL}?automation=rules#automation/all`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const overview = page.getByRole('tab', { name: /^Overview/ });
  const recipe = page.getByRole('combobox', { name: 'Show only one Recipe' });
  const on = page.locator('[data-recued-automation-chip="on"]');
  const opener = page.locator('[data-recued-automation-action="detail:schedule"][data-rule-id="schedule-e2e-1"]');
  const back = page.getByRole('button', { name: 'Back to Overview', exact: true });
  await expect(opener).toBeVisible();
  await recipe.fill('daily');
  await page.getByRole('option', { name: 'daily-brief', exact: true }).click();
  await on.press('Enter');

  const openSchedule = async () => {
    await opener.press('Enter');
    await expect(page).toHaveURL(/#automation\/schedules\/schedule-e2e-1$/);
    await expect(back).toBeVisible();
  };
  const expectOverview = async () => {
    await expect(page).toHaveURL(/#automation\/all$/);
    await expect(overview).toHaveAttribute('aria-selected', 'true');
    await expect(recipe).toHaveValue('daily-brief');
    await expect(on).toHaveAttribute('aria-pressed', 'true');
    await expect(opener).toBeFocused();
    await expect(opener).toBeInViewport();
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

  // Two views: Overview and Coming up.
  const tabs = page.locator(`[${AUTOMATION_SUBNAV}]`);
  const all = page.locator(`[${AUTOMATION_SUBNAV}="all"]`);
  const comingUp = page.locator(`[${AUTOMATION_SUBNAV}="coming-up"]`);
  const panel = page.locator(`[${AUTOMATION_SECTION_PANEL}]`);
  await expect(tabs).toHaveCount(2);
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
  await expect(comingUp).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(all).toHaveAttribute('aria-selected', 'true');
  await expect(all).toBeFocused();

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

  const recipe = page.locator('.automation-row-title a', {
    hasText: 'Morning digest',
  });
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
  await expect(listHandoffs).toHaveCount(2);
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
  await expect(detailHandoffs).toHaveCount(3);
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

  const heading = page.getByRole('heading', { name: 'Morning digest', exact: true });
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

test('Automation keeps dish rename focus through cancel and save reconciliation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=dishes&automation_dish_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/dishes'));

  const rename = page.getByRole('button', {
    name: 'Rename Morning digest (dish-e2e-1)',
    exact: true,
  });
  await rename.focus();
  await page.keyboard.press('Enter');

  const input = page.getByRole('textbox', {
    name: 'Rename Morning digest (dish-e2e-1)',
    exact: true,
  });
  await expect(input).toHaveValue('Morning digest');
  await expect(input).toBeFocused();
  const cancel = page.getByRole('button', {
    name: 'Cancel renaming Morning digest (dish-e2e-1)',
    exact: true,
  });
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(rename).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await input.fill('Evening digest');
  const save = page.getByRole('button', {
    name: 'Save name for Morning digest (dish-e2e-1)',
    exact: true,
  });
  const updatesBefore = await page.evaluate(
    () => window.__app.rpcCallCount('dishes.update'),
  );
  await save.focus();
  await page.keyboard.press('Enter');

  const renaming = page.getByRole('button', {
    name: 'Renaming… Morning digest (dish-e2e-1)',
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

  const renamed = page.getByRole('button', {
    name: 'Rename Evening digest (dish-e2e-1)',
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

  const callsBeforeRetry = await page.evaluate(
    () => window.__app.rpcCallCount('recipe.list'),
  );
  const retry = page.locator(`[${AUTOMATION_ADD_RETRY}="schedules"]`);
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(retry).toHaveText('Retrying…');
  await expect(retry).toHaveAttribute('aria-busy', 'true');
  await expect(retry).toBeFocused();
  await retry.dispatchEvent('click');
  await retry.dispatchEvent('click');
  expect(await page.evaluate(
    () => window.__app.rpcCallCount('recipe.list'),
  )).toBe(callsBeforeRetry + 1);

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

test('Automation restores the exact schedule toggle after mutation re-list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_schedule_response=slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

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

  const resume = page.locator(
    '[data-recued-automation-action="toggle:schedule:on"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await expect(resume).toBeVisible();
  await expect(resume).toBeFocused();
  await expect(page.locator('[data-recued-automation-state]')).toHaveText('Paused');

  await page.keyboard.press('Enter');
  await expect(pause).toBeVisible();
  await expect(pause).toBeFocused();
  await expect(page.locator('[data-recued-automation-state]')).toHaveText('On');
});

test('Automation restores failed schedule mutation focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_schedule_response=fail-slow`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));

  const pause = page.locator(
    '[data-recued-automation-action="toggle:schedule:off"]'
    + '[data-rule-id="schedule-e2e-1"]',
  );
  await pause.focus();
  await page.keyboard.press('Enter');

  await expect(pause).toHaveText('Pausing…');
  await expect(pause).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText(
    'Schedule update unavailable.',
  );
  await expect(pause).toHaveText('Pause');
  await expect(pause).toBeFocused();
  await expect(page.locator('[data-recued-automation-state]')).toHaveText('On');
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('schedules.update')),
  ).toBe(1);
});

test('Automation keeps manual watch runs owned through reconciliation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${HARNESS_URL}?automation=rules&automation_watch_response=slow`
    + '&automation_watch_relist_response=slow',
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));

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

  // The RPC has landed, but the authoritative watch re-list is deliberately
  // still pending. Progress ownership must span that reconciliation gap.
  await expect.poll(
    () => page.evaluate(() => window.__app.rpcCallCount('watch.list')),
  ).toBeGreaterThan(1);
  await expect(runNow).toHaveText('Running…');
  await expect(runNow).toBeFocused();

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
