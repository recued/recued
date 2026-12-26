import { expect, test, type Locator, type Page } from '@playwright/test';
import type { EventTrigger, ServerSchedule } from '@recued/contracts';
import { FIXED_NOW, HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/** Shared Run modal and config editor journeys across Recipes and Automation. */
installFullAppHooks();

const openDesktopRecipePreview = async (page: Page): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?recipes=installed#recipes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-recipes-card="autorun-live-1"]').click();
};

const openAutomationTriggerEditor = async (page: Page) => {
  await page.goto(`${HARNESS_URL}?automation=rules#automation/triggers`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: 'Add trigger', exact: true }).click();
  await page.getByRole('combobox', { name: 'Choose a recipe to automate' }).fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();
  return page.getByRole('dialog', { name: 'Run a Recipe' });
};

const checkWithPendingReply = async (page: Page, method: string, check: () => Promise<void>): Promise<void> => {
  const expectedCalls = await page.evaluate((method) => {
    window.__app.holdRpcResponses!(method);
    return window.__app.rpcCallCount(method) + 1;
  }, method);
  await check();
  await expect.poll(() => page.evaluate((method) => window.__app.rpcCallCount(method), method)).toBe(expectedCalls);
  expect(await page.evaluate((method) => window.__app.releaseRpcResponses!(method), method)).toBe(1);
};

/** The settings as JSON stand folded in the window. */
const openJson = async (dialog: Locator): Promise<Locator> => {
  await dialog.getByText('Edit as JSON', { exact: true }).click();
  return dialog.locator('[data-recued-run-modal-config]');
};

test('the shared Run modal leaves composing Escape to its config editor', async ({ page }) => {
  await openDesktopRecipePreview(page);

  const opener = page.locator('[data-recued-recipes-run-button]').first();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const config = await openJson(dialog);
  await config.fill('{"名前":"レポート"}');
  await config.focus();
  const composingEscape = await config.evaluate((field) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    const dispatched = field.dispatchEvent(event);
    return { dispatched, defaultPrevented: event.defaultPrevented };
  });
  expect(composingEscape).toEqual({
    dispatched: true,
    defaultPrevented: false,
  });
  await expect(dialog).toBeVisible();
  await expect(config).toHaveValue('{"名前":"レポート"}');
  await expect(config).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('the shared Run modal preserves focus across execution repaints', async ({ page }) => {
  await openDesktopRecipePreview(page);

  const holdCompletion = async () => {
    const expectedCalls = await page.evaluate(() => {
      // The fixture has no periodic server heartbeat.
      window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
      window.__app.holdRpcResponses?.('execute');
      return window.__app.rpcCallCount('execute') + 1;
    });
    return async () => {
      await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(expectedCalls);
      expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execute'))).toBe(1);
    };
  };
  const opener = page.locator('[data-recued-recipes-run-button]').first();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog).toBeFocused();

  const completeFirstRun = await holdCompletion();
  await dialog.getByRole('button', { name: 'Run', exact: true }).click();
  const running = dialog.getByRole('button', { name: 'Running...' });
  await expect(running).toHaveAttribute('aria-disabled', 'true');
  await expect(running).toBeFocused();

  await completeFirstRun();
  await expect(dialog.locator('[data-recued-run-modal-result]'))
    .toContainText('Run completed');
  const runAgain = dialog.getByRole('button', { name: 'Run', exact: true });
  await expect(runAgain).toBeFocused();

  const completeSecondRun = await holdCompletion();
  await runAgain.click();
  await expect(dialog.locator('[data-recued-run-modal-result]')).toHaveCount(0);
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await completeSecondRun();
  await expect(dialog.locator('[data-recued-run-modal-result]'))
    .toContainText('Run completed');
  await expect(close).toBeFocused();

  const completeThirdRun = await holdCompletion();
  await runAgain.click();
  await expect(dialog.locator('[data-recued-run-modal-result]')).toHaveCount(0);
  const config = await openJson(dialog);
  await config.fill('{"next":true}');
  await config.evaluate((field) => {
    (field as HTMLTextAreaElement).setSelectionRange(2, 2);
  });
  await completeThirdRun();
  await expect(dialog.locator('[data-recued-run-modal-result]'))
    .toContainText('Run completed');
  await expect(config).toHaveValue('{"next":true}');
  await expect(config).toBeFocused();
  expect(await config.evaluate((field) =>
    (field as HTMLTextAreaElement).selectionStart)).toBe(2);

  await close.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('Recipes keeps mixed Run inputs in keyboard order and submits them after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 420 });
  const recipeId = 'project-handoff';
  await page.addInitScript((id) => {
    const entry = {
      recipe_id: id, publisher_id: 'recued-core', version: 1, recipe_hash: 'hash-handoff',
      source: 'pair-sync', installed_at: 1_700_000_000_000,
      recipe: {
        recipe_id: id, version: 1, ttl: 0, prefetch_steps: [], steps: [], requires: [],
        output: { sidebar: [] },
        metadata: {
          name: 'Project handoff', description: 'Collect the records for a project handoff.',
          author: 'recued-core', supported_platforms: [], tags: [],
          recipe_bundle: 'recued-core/project-handoff',
        },
        variables: {
          reference: { label: 'Reference', type: 'text' },
          assignee: { label: 'Assignee', type: 'text' },
          limit: { label: 'Maximum items', type: 'number' },
          grouping: { label: 'Report grouping', type: 'enum', options: ['Project', 'Customer'] },
          notes: { label: 'Handoff notes', type: 'long_text' },
          attachment: { label: 'Supporting file', type: 'file_ref' },
          project: { label: 'Project record', type: 'record_ref', entity: 'project' },
        },
      },
    };
    const dishes = [
      { dish_id: 'dsh_handoff_main', name: 'Weekly handoff', is_default: true, reference: 'Monday' },
      { dish_id: 'dsh_handoff_review', name: 'Client review', is_default: false, reference: 'Friday' },
    ].map(({ reference, ...dish }) => ({
      ...dish, recipe_id: id, publisher_id: 'recued-core',
      config_overlay: { reference }, enabled: true, created_at: 1,
    }));
    window.__connectionsFixture = async (method, args) => {
      if (method === 'recipe.list') return { result: { recipes: [entry] } };
      if (method === 'recipe.get') return { result: { recipe: entry } };
      if (method === 'dishes.list') return { result: { dishes, last_runs: {} } };
      if (method === 'data.mirror.search') {
        return { result: { results: [{ entity_id: 'file:file:handoff', label: 'Handoff.pdf' }] } };
      }
      if (method === 'records.search') {
        return { result: { records: [{ id: 'project-42', name: 'Northwind' }] } };
      }
      if (method === 'execute') sessionStorage.setItem('project-handoff-request', JSON.stringify(args));
      return undefined;
    };
  }, recipeId);
  await page.route('**/catalog/{recipes,packs}.json', (route) => route.fulfill({
    json: [],
    headers: { 'access-control-allow-origin': '*' },
  }));
  await page.goto(
    `${HARNESS_URL}?recipes=installed&recipe_connections=choice&hold_rpc=packs.connections.recipe#recipes/${recipeId}`,
  );
  await page.waitForFunction(() => window.__app?.ready === true);
  const detail = page.locator(`[data-recued-recipes-detail="${recipeId}"]`);
  await expect(detail.locator('li[data-recued-running-as-dish="dsh_handoff_review"]')).toBeVisible();
  const opener = detail.getByRole('button', { name: 'Run', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const advanced = dialog.getByText('Edit as JSON', { exact: true });
  const json = dialog.getByRole('textbox', { name: /as JSON/ });
  const scheduleTab = dialog.getByRole('tab', { name: 'Schedule', exact: true });
  const runTab = dialog.getByRole('tab', { name: 'Run', exact: true });
  await advanced.press('Enter');
  await scheduleTab.press('Enter');
  await runTab.press('Enter');
  await expect(json).toBeVisible();
  await advanced.press('Enter');
  await expect(json).toBeHidden();

  const reference = dialog.getByRole('textbox', { name: 'Reference', exact: true });
  const dish = dialog.getByRole('combobox', { name: 'Run as', exact: true });
  const connection = dialog.getByRole('combobox', { name: 'Connection', exact: true });
  await expect(dish).toHaveValue('dsh_handoff_main');
  await dish.selectOption('dsh_handoff_review');
  await expect(reference).toHaveValue('Friday');
  await reference.fill('Weekly handoff');
  await reference.evaluate((field) => (field as HTMLInputElement).setSelectionRange(0, 6));
  await expect.poll(
    () => page.evaluate(() => window.__app.releaseRpcResponses?.('packs.connections.recipe')),
  ).toBe(1);
  await expect(connection).toHaveValue('hubspot-key');
  await expect(json).toBeHidden();
  await expect(reference).toBeFocused();
  expect(await reference.evaluate((field) => (field as HTMLInputElement).selectionEnd)).toBe(6);
  await reference.press('Shift+Tab');
  await expect(connection).toBeFocused();
  await connection.press('Shift+Tab');
  await expect(dish).toBeFocused();
  await dish.press('Tab');
  await expect(connection).toBeFocused();
  await connection.selectOption('hubspot-app');
  await connection.press('Tab');
  await expect(reference).toBeFocused();
  const assignee = dialog.getByRole('textbox', { name: 'Assignee', exact: true });
  await reference.press('Tab');
  await expect(assignee).toBeFocused();

  const limit = dialog.getByRole('spinbutton', { name: 'Maximum items', exact: true });
  await assignee.press('Tab');
  await expect(limit).toBeFocused();
  await limit.fill('12');
  const grouping = dialog.getByRole('combobox', { name: 'Report grouping', exact: true });
  await limit.press('Tab');
  await expect(grouping).toBeFocused();
  await grouping.selectOption('Customer');
  const file = dialog.getByRole('combobox', { name: 'Choose Supporting file' });
  await file.fill('Handoff');
  await dialog.getByRole('option', { name: 'Handoff.pdf' }).click();
  const record = dialog.getByRole('combobox', { name: 'Choose Project record' });
  await record.fill('Northwind');
  await dialog.getByRole('option', { name: /Northwind/ }).click();

  const notes = dialog.getByRole('textbox', { name: 'Handoff notes' });
  await notes.fill('Send on Monday.');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(notes).toBeFocused();
  await expect(dish).toHaveValue('dsh_handoff_review');
  await expect(connection).toHaveValue('hubspot-app');
  await expect(file).toHaveValue('Handoff.pdf');
  await expect(record).toHaveValue('Northwind');

  await advanced.press('Enter');
  const config = JSON.parse(await json.inputValue()) as Record<string, unknown>;
  await json.fill(JSON.stringify({ ...config, filters: { include_archived: false } }));
  await page.setViewportSize({ width: 1280, height: 800 });
  await advanced.press('Enter');
  await scheduleTab.press('Enter');
  await runTab.press('Enter');
  await expect(json).toBeHidden();

  const run = dialog.getByRole('button', { name: 'Run', exact: true });
  await run.click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(sessionStorage.getItem('project-handoff-request') ?? 'null'),
  )).toMatchObject({
    recipe_id: recipeId,
    dish_id: 'dsh_handoff_review',
    connections: { hubspot: 'hubspot-app' },
    config: {
      reference: 'Weekly handoff', limit: 12, grouping: 'Customer',
      notes: 'Send on Monday.', attachment: 'file:handoff', project: 'project-42',
      filters: { include_archived: false },
    },
  });
  const result = dialog.locator('[data-recued-run-modal-result]');
  const viewResult = dialog.locator('footer').getByRole('button', { name: 'View result', exact: true });
  await expect(result).toContainText('Run completed');
  await expect(json).toBeHidden();

  await dialog.locator('.run-modal-scroll').evaluate((node) => { node.scrollTop = 0; });
  await expect(result).not.toBeInViewport();
  await expect(viewResult).toBeInViewport({ ratio: 1 });
  await run.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(viewResult).toBeFocused();

  // On a phone the outcome sits below the whole form too, so its button is there. It leads to the whole result, which the
  // page behind the window shows.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(result).not.toBeInViewport();
  await expect(viewResult).toBeInViewport({ ratio: 1 });
  await viewResult.click();
  await expect(dialog).toBeHidden();
  const whole = page.locator('[data-recued-recipes-result-panel]');
  await expect(whole).toBeFocused();
  await expect(whole.getByRole('heading', { name: 'Result', exact: true })).toBeInViewport({ ratio: 1 });
});

test('the shared Run modal offers the projects by title on a phone, and runs with the ones chosen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const entry = {
      recipe_id: 'send-minutes', publisher_id: 'recued-core', version: 1, recipe_hash: 'hash-minutes',
      source: 'pair-sync', installed_at: 1_700_000_000_000,
      project_settings: [{ key: 'project_ref', many: false }, { key: 'project_refs', many: true }],
      recipe: {
        recipe_id: 'send-minutes', version: 1, ttl: 0, requires: [], output: { sidebar: [] },
        metadata: { name: 'Send the minutes', description: '', author: 'recued-core', supported_platforms: [] },
        variables: {
          project_ref: { label: 'Project', type: 'string' },
          project_refs: { label: 'Projects to compare', type: 'array', default: [] },
        },
      },
    };
    const projects = [['p-site', 'Website relaunch', 'active'], ['p-move', 'Move the office', 'paused'], ['p-garden', 'Garden', 'active']]
      .map(([id, title, state]) => ({ _kind: 'project', id, title, state, source_id: 'recued.project', source_record_id: id,
        sync_state: 'live', created_at: 1, updated_at: 1, last_activity_at: 1 }));
    window.__connectionsFixture = async (method, args) => {
      if (method === 'recipe.list') return { result: { recipes: [entry] } };
      if (method === 'recipe.get') return { result: { recipe: { ...entry, recipe: { ...entry.recipe, steps: [], prefetch_steps: [] } } } };
      if (method === 'work_entity.list' && (args as { kind: string }).kind === 'project') {
        return { result: { entities: projects, total: projects.length } };
      }
      if (method === 'execute') sessionStorage.setItem('projects-request', JSON.stringify(args));
      return undefined;
    };
  });
  await page.goto(`${HARNESS_URL}?recipes=installed#recipes/send-minutes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-recipes-detail="send-minutes"]').getByRole('button', { name: 'Run', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const one = dialog.getByRole('combobox', { name: 'Project', exact: true });
  const several = dialog.getByRole('group', { name: 'Projects to compare' });
  await expect(one.getByRole('option')).toHaveText(['Choose a project', 'Garden', 'Website relaunch', 'Move the office (paused)']);
  await one.selectOption({ label: 'Website relaunch' });
  await several.getByText('Garden', { exact: true }).click();
  await several.getByText('Move the office (paused)', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Run', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('projects-request') ?? 'null')))
    .toMatchObject({ config: { project_ref: 'p-site', project_refs: ['p-garden', 'p-move'] } });
  // The run painted the window again: what was chosen is still chosen.
  await expect(dialog.locator('[data-recued-run-modal-result]')).toContainText('Run completed');
  await expect(one).toHaveValue('p-site');
  await expect(several.getByRole('checkbox', { checked: true })).toHaveCount(2);
});

test('the shared Run modal reveals a clipped setup warning before running', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 420 });
  const recipeId = 'project-handoff';
  await page.addInitScript((id) => {
    const entry = {
      recipe_id: id, publisher_id: 'recued-core', version: 1, recipe_hash: 'hash-handoff',
      source: 'pair-sync', installed_at: 1_700_000_000_000,
      recipe: {
        recipe_id: id, version: 1, ttl: 0, prefetch_steps: [], steps: [], requires: [],
        output: { sidebar: [] },
        metadata: {
          name: 'Project handoff', description: 'Collect the records for a project handoff.',
          author: 'recued-core', supported_platforms: [], tags: [], recipe_bundle: 'recued-core/ripgrep',
        },
        variables: {
          reference: { label: 'Reference', type: 'text' },
          assignee: { label: 'Assignee', type: 'text' },
          limit: { label: 'Maximum items', type: 'number' },
          grouping: { label: 'Report grouping', type: 'enum', options: ['Project', 'Customer'] },
          notes: { label: 'Handoff notes', type: 'long_text' },
          attachment: { label: 'Supporting file', type: 'file_ref' },
        },
      },
    };
    window.__connectionsFixture = async (method) => {
      if (method === 'recipe.list') return { result: { recipes: [entry] } };
      if (method === 'recipe.get') return { result: { recipe: entry } };
      if (method === 'packs.tool_status') return {
        result: { system: 'darwin', packs: [{
          slug: 'ripgrep', installed: true,
          tools: [{ catalog: 'rg-catalog', binary: 'rg', state: 'missing', install: [], docs: [] }],
        }] },
      };
      if (method === 'cli.reachability.universe') return { result: { tools: [] } };
      if (method === 'cli.reachability.list') return { result: { rows: [] } };
      if (method === 'execute') return { result: {
        recipe_id: id, recipe_hash: 'hash-handoff', success: true, duration_ms: 3, errors: [], output: { sidebar: [] },
        steps: [{ id: 'search', type: 'op', skipped: false, duration_ms: 1, error: null, foreach: { items: 2, failed: 2 } }],
        run_needs: [{ kind: 'program', step_id: 'search', problem: 'not_found', tool: 'rg', pack_slug: 'ripgrep' }],
      } };
      return undefined;
    };
  }, recipeId);
  await page.route('**/catalog/{recipes,packs}.json', (route) => route.fulfill({
    json: [],
    headers: { 'access-control-allow-origin': '*' },
  }));
  await page.goto(`${HARNESS_URL}?recipes=installed&hold_rpc=packs.tool_status#recipes/${recipeId}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator(`[data-recued-recipes-detail="${recipeId}"]`).getByRole('button', { name: 'Run', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const reference = dialog.getByRole('textbox', { name: 'Reference', exact: true });
  const footer = dialog.locator('footer');
  const run = footer.getByRole('button', { name: 'Run', exact: true });
  const shortcut = footer.getByRole('button', { name: 'Review setup warning', exact: true });
  const warning = dialog.locator('[data-recued-run-modal-before-run]');
  const draft = 'Weekly handoff draft';
  const callsBefore = await page.evaluate(() => window.__app.rpcCallCount('execute'));
  await reference.fill(draft);
  await expect(shortcut).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('packs.tool_status'))).toBe(1);
  await expect(warning).toContainText('rg is not installed on your server');
  await expect(reference).toBeFocused();
  await expect(warning).not.toBeInViewport();
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await expect(run).toBeEnabled();

  await run.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(shortcut).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(warning).toBeFocused();
  await expect(warning).toBeInViewport({ ratio: 0.99 });
  await expect(shortcut).toBeHidden();
  await page.keyboard.press('Tab');
  const packLink = warning.getByRole('link', { name: 'Open its pack' });
  await expect(packLink).toBeFocused();
  await expect(packLink).toHaveAttribute('href', '#packs/ripgrep');

  await dialog.locator('.run-modal-scroll').evaluate((node) => { node.scrollTop = 0; });
  await expect(shortcut).toBeVisible();
  await shortcut.focus();

  // On a phone the warning sits below the whole form: its button is there too, above Cancel and Run, which stay put.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(warning).not.toBeInViewport();
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await expect(shortcut).toBeFocused();
  const withButton = await run.boundingBox();
  await shortcut.click();
  await expect(warning).toBeInViewport({ ratio: 0.99 });
  await expect(warning).toBeFocused();
  await expect(shortcut).toBeHidden();
  expect(await run.boundingBox()).toEqual(withButton);
  await expect(reference).toHaveValue(draft);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(callsBefore);

  // A number the form needs is asked for beside Run, in view, with the caret in its box.
  await dialog.locator('.run-modal-scroll').evaluate((node) => { node.scrollTop = 0; });
  await run.click();
  await expect(footer.getByRole('alert')).toHaveText('Maximum items: type a number.');
  await expect(footer.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('spinbutton', { name: 'Maximum items', exact: true })).toBeFocused();
  await page.keyboard.type('12');
  // So is a choice nobody made.
  await run.click();
  await expect(footer.getByRole('alert')).toHaveText('Report grouping: choose one.');
  const grouping = dialog.getByRole('combobox', { name: 'Report grouping', exact: true });
  await expect(grouping).toBeFocused();
  await grouping.selectOption('Project');

  // Run all the same: what the run needed takes the warning's place, below the form too, and a button leads there.
  await dialog.locator('.run-modal-scroll').evaluate((node) => { node.scrollTop = 0; });
  await run.click();
  const result = dialog.locator('[data-recued-run-modal-result]');
  const viewResult = footer.getByRole('button', { name: 'View result', exact: true });
  await expect(footer.getByText('All items failed', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(warning).toHaveCount(0);
  await expect(result).not.toBeInViewport();
  expect(await run.boundingBox()).toEqual(withButton);
  await viewResult.click();
  await expect(result).toBeInViewport({ ratio: 0.99 });
  await expect(result).toContainText('rg is not installed on your server');
  await expect(viewResult).toBeHidden();
});

test('the shared Run modal reveals a clipped outcome from its pinned actions', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();
  await page.setViewportSize({ width: 1120, height: 220 });

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const config = await openJson(dialog);
  const scroller = dialog.locator('.run-modal-scroll');
  const run = dialog.getByRole('button', { name: 'Run', exact: true });
  const result = dialog.locator('[data-recued-run-modal-result]');
  const footer = dialog.locator('footer');
  const viewResult = footer.getByRole('button', { name: 'View result', exact: true });
  const draft = '{"limit":25}';
  await config.fill(draft);
  await scroller.evaluate((node) => { node.scrollTop = 0; });
  const callsBefore = await page.evaluate(() => window.__app.rpcCallCount('execute'));

  await checkWithPendingReply(page, 'execute', async () => {
    await run.press('Enter');
    await expect(dialog.getByRole('button', { name: 'Running...' })).toBeFocused();
    await expect(viewResult).toBeHidden();
  });
  await expect(result).toContainText('Run completed');
  await expect(result).not.toBeInViewport();
  await expect(run).toBeFocused();
  await expect(footer.getByText('Run completed', { exact: true })).toBeVisible();
  await expect(viewResult).toBeInViewport({ ratio: 1 });

  await page.keyboard.press('Shift+Tab');
  await expect(viewResult).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport({ ratio: 0.99 });
  await expect(run).toBeInViewport({ ratio: 1 });
  await expect(viewResult).toBeHidden();

  await scroller.evaluate((node) => { node.scrollTop = 0; });
  await expect(viewResult).toBeVisible();
  await viewResult.focus();
  await page.setViewportSize({ width: 1280, height: 560 });
  await expect(result).toBeInViewport({ ratio: 0.99 });
  await expect(viewResult).toBeHidden();
  await expect(run).toBeFocused();
  await expect(config).toHaveValue(draft);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(callsBefore + 1);
});

test('the shared Run modal leads from a clipped refusal to its recovery link', async ({ page }) => {
  await page.addInitScript(() => {
    window.__connectionsFixture = async (method) => method === 'execute'
      ? { error: {
        code: 'connection_not_set_up',
        message: 'A connection is required to run this recipe.',
        details: { slot: 'hubspot', pack_slug: 'hubspot', vendor: 'hubspot', label: 'HubSpot' },
      } }
      : undefined;
  });
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();
  await page.setViewportSize({ width: 1120, height: 220 });

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const run = dialog.getByRole('button', { name: 'Run', exact: true });
  await run.press('Enter');
  const result = dialog.locator('[data-recued-run-modal-result]');
  const footer = dialog.locator('footer');
  await expect(footer.getByText('Run error', { exact: true })).toBeVisible();
  await expect(run).toBeFocused();

  await footer.getByRole('button', { name: 'View result', exact: true }).press('Enter');
  await expect(result).toBeFocused();
  await expect(result).toContainText('This needs a connection to HubSpot');
  await page.keyboard.press('Tab');
  await expect(result.getByRole('link', { name: 'Set up HubSpot' })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(1);
});

test('the shared Run modal retains execution ownership across route leave', async ({ page }) => {
  await openDesktopRecipePreview(page);

  await page.locator('[data-recued-recipes-run-button]').first().click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const html = page.locator('html');
  await checkWithPendingReply(page, 'execute', async () => {
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    const running = dialog.getByRole('button', { name: 'Running...' });
    await expect(running).toHaveAttribute('aria-disabled', 'true');
    await expect(running).toBeFocused();

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-audit-confirm-count', '0');
      window.confirm = (message?: string): boolean => {
        const root = document.documentElement;
        const count = Number(root.getAttribute('data-audit-confirm-count') ?? '0');
        root.setAttribute('data-audit-confirm-count', String(count + 1));
        root.setAttribute('data-audit-confirm-message', message ?? '');
        return false;
      };
      window.__app.setHash('#data');
    });
    await expect(html).toHaveAttribute(
      'data-audit-confirm-message',
      'Something is still happening. Leave anyway?',
    );
    await expect(page).toHaveURL(/#recipes$/);
    await expect(dialog).toBeVisible();
  });
  await expect(dialog.locator('[data-recued-run-modal-result]'))
    .toContainText('Run completed');

  await page.evaluate(() => window.__app.setHash('#data'));
  await expect(page).toHaveURL(/#data$/);
  await expect(dialog).toHaveCount(0);
  await expect(html).toHaveAttribute('data-audit-confirm-count', '1');
});

test('the shared config editor keeps usable mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 480 });
  await page.goto(`${HARNESS_URL}?recipes=installed&recipe_default_run=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#recipes'));

  await page.locator('[data-recued-recipes-card="autorun-live-1"]')
    .getByRole('button', { name: 'Open Watch pipeline details', exact: true })
    .click();
  const detail = page.locator('[data-recued-recipes-detail="autorun-live-1"]');
  await detail.locator(
    '[data-recued-running-as-action="save-settings"]'
    + '[data-recued-running-as-recipe="autorun-live-1"]',
  ).click();

  const editor = page.getByRole('dialog', { name: 'Edit config' });
  // Recipe metadata owns this heading; a single unbroken pack-provided name
  // must not push Close or Save outside the modal.
  await editor.locator('.config-editor-title').evaluate((title) => {
    title.textContent =
      'UNBROKEN_RECIPE_CONFIGURATION_TITLE_THAT_EXCEEDS_A_PHONE_VIEWPORT_123456789';
  });
  const geometry = await editor.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const close = node.querySelector(
      '[data-recued-config-editor-action="cancel"]',
    )?.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      viewportWidth: window.innerWidth,
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
      closeRight: close?.right ?? Number.POSITIVE_INFINITY,
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(23.5);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth - 23.5);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
  expect(geometry.closeRight).toBeLessThanOrEqual(geometry.right);
  const targets = editor.locator('button:visible, input:visible, select:visible');
  const sizes = await targets.evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  // Close, the recipe's one setting, "Also on a schedule", and Save.
  expect(sizes).toHaveLength(4);
  expect(Math.min(...sizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...sizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(36);
});

test('the shared Run modal tabs form one arrow-key keyboard stop', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();
  await page.setViewportSize({ width: 1120, height: 220 });

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const tabs = dialog.getByRole('tab');
  const run = tabs.getByText('Run', { exact: true });
  const schedule = tabs.getByText('Schedule', { exact: true });
  await expect(run).toHaveAttribute('aria-selected', 'true');
  await expect(run).toHaveAttribute('tabindex', '0');
  await expect(schedule).toHaveAttribute('tabindex', '-1');
  expect(await tabs.evaluateAll((nodes) => nodes.filter(
    (node) => node.getAttribute('tabindex') === '0',
  ).length)).toBe(1);

  await run.focus();
  await page.keyboard.press('ArrowRight');
  await expect(schedule).toHaveAttribute('aria-selected', 'true');
  await expect(schedule).toBeFocused();
  const panel = dialog.getByRole('tabpanel');
  await expect(panel).toHaveAttribute('aria-labelledby', await schedule.getAttribute('id') ?? '');

  const cadence = panel.getByRole('combobox', { name: 'Run on a schedule', exact: true });
  await cadence.scrollIntoViewIfNeeded();
  await expect(cadence).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.getByRole('button', { name: 'Add schedule', exact: true })).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 0.99 });
  await expect(dialog.locator('[data-recued-run-modal-identity]')).toBeInViewport({ ratio: 0.99 });
  await expect(schedule).toBeFocused();

  await page.keyboard.press('Home');
  await expect(run).toHaveAttribute('aria-selected', 'true');
  await expect(run).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 380 });
  await expect(panel.getByText('Edit as JSON', { exact: true })).toBeInViewport({ ratio: 0.99 });
  await expect(run).toBeFocused();
});

test('the shared Run modal stays contained with usable mobile targets', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 480 });
  await page.goto(`${HARNESS_URL}?recipes=installed&recipe_default_run=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#recipes'));
  await page.locator('[data-recued-recipes-run-button]').first().click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  const geometry = await dialog.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      viewportWidth: window.innerWidth,
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(15.5);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth - 15.5);

  const runTargetHeights = await dialog.getByRole('button').evaluateAll(
    (buttons) => buttons.map((button) => button.getBoundingClientRect().height),
  );
  expect(Math.min(...runTargetHeights)).toBeGreaterThanOrEqual(36);
  const advanced = dialog.locator('.run-modal-advanced > summary');
  await expect(advanced).toBeVisible();
  expect((await advanced.boundingBox())?.height).toBeGreaterThanOrEqual(36);

  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  const preset = dialog.getByRole('combobox', { name: 'Run on a schedule' });
  expect((await preset.boundingBox())?.height).toBeGreaterThanOrEqual(36);
  const repeatTargetHeight = await dialog.getByRole('checkbox', {
    name: 'Repeat',
  }).evaluate((checkbox) => checkbox.closest('label')!
    .getBoundingClientRect().height);
  expect(repeatTargetHeight).toBeGreaterThanOrEqual(36);
  const scheduleTargetHeights = await dialog.getByRole('button').evaluateAll(
    (buttons) => buttons.map((button) => button.getBoundingClientRect().height),
  );
  expect(Math.min(...scheduleTargetHeights)).toBeGreaterThanOrEqual(36);

  const add = dialog.getByRole('button', { name: 'Add schedule' });
  await add.click();
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(1);
  const contained = await dialog.evaluate((node) => {
    const panel = node.getBoundingClientRect();
    const row = node.querySelector('.run-modal-rule-row')
      ?.getBoundingClientRect();
    return {
      panelRight: panel.right,
      rowRight: row?.right ?? Number.POSITIVE_INFINITY,
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
    };
  });
  expect(contained.scrollWidth).toBeLessThanOrEqual(contained.clientWidth);
  expect(contained.rowRight).toBeLessThanOrEqual(contained.panelRight - 13.5);
});

test('the shared Schedule tab shows timing alongside saved schedules before Add', async ({ page }) => {
  await page.addInitScript((now) => {
    const schedules: ServerSchedule[] = [
      '0 8 * * 1-5', '0 9 * * 1', '30 11 * * 2', '0 13 * * 3', '0 16 * * 4', '0 17 * * 5',
    ].map((cron_expression, index) => ({
      schedule_id: `schedule-layout-${index + 1}`,
      recipe_id: 'autorun-live-1',
      publisher_id: 'recued-core',
      cron_expression,
      enabled: true,
      created_at: now,
      next_run_at: now + (index + 1) * 86_400_000,
      last_run_at: null,
      last_status: null,
      last_error: null,
    }));
    let rejectSave = true;
    window.__connectionsFixture = async (method, args) => {
      if (method === 'schedules.list') return { result: { schedules } };
      if (method === 'schedules.create') {
        sessionStorage.setItem('schedule-layout-request', JSON.stringify(args));
        if (rejectSave) {
          rejectSave = false;
          return { error: { code: 'invalid_argument', message: 'Check the schedule time zone.' } };
        }
      }
      return undefined;
    };
  }, FIXED_NOW);
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();
  await page.setViewportSize({ width: 1120, height: 620 });

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule', exact: true }).press('Enter');
  const saved = dialog.getByRole('listitem');
  const cadence = dialog.getByRole('combobox', { name: 'Run on a schedule', exact: true });
  const missed = dialog.getByRole('combobox', { name: 'If it is missed:', exact: true });
  const add = dialog.getByRole('button', { name: 'Add schedule', exact: true });
  await expect(saved).toHaveCount(6);
  await expect(saved.first()).toBeInViewport({ ratio: 1 });
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(cadence).toBeInViewport({ ratio: 1 });
  await expect(missed).toBeInViewport({ ratio: 1 });

  const scroller = dialog.locator('.run-modal-scroll');
  const bottom = await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  await expect(saved.last()).toBeInViewport({ ratio: 0.99 });
  await expect(cadence).toBeInViewport({ ratio: 0.99 });
  await expect(missed).toBeInViewport({ ratio: 0.99 });

  await saved.last().getByRole('button', { name: /^Remove schedule/ }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('checkbox', { name: 'Repeat', exact: true })).toBeFocused();
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(bottom);

  await cadence.focus();
  await cadence.selectOption({ label: 'Daily at 9:00 AM' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cadence).toBeFocused();
  await expect(cadence).toHaveValue('0 9 * * *');
  await expect(add).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 1120, height: 620 });
  await expect(cadence).toBeInViewport({ ratio: 1 });

  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await checkWithPendingReply(page, 'schedules.create', async () => {
    await add.press('Enter');
    await expect(add).toHaveAttribute('aria-busy', 'true');
  });
  const error = dialog.getByRole('alert').filter({ hasText: 'Check the schedule time zone.' });
  const viewError = dialog.getByRole('button', { name: 'View error', exact: true });
  await expect(error).toHaveCount(1);
  await expect(error).not.toBeInViewport();
  await expect(add).toBeFocused();
  await expect(viewError).toBeInViewport({ ratio: 0.99 });
  await viewError.press('Enter');
  await expect(error).toBeFocused();
  await expect(error).toBeInViewport({ ratio: 0.99 });
  await expect(viewError).toBeHidden();
  await expect(cadence).toHaveValue('0 9 * * *');
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.create'))).toBe(1);

  await checkWithPendingReply(page, 'schedules.create', async () => {
    await add.press('Enter');
    await expect(add).toHaveAttribute('aria-busy', 'true');
    await expect(add).toBeFocused();
  });
  await expect(add).not.toHaveAttribute('aria-busy');
  await expect(add).toBeFocused();
  await expect(error).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('schedule-layout-request')!)))
    .toMatchObject({ recipe_id: 'autorun-live-1', cron_expression: '0 9 * * *' });
});

test('the shared Schedule tab preserves timing drafts and keyboard order as Repeat changes', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();
  await page.setViewportSize({ width: 1120, height: 620 });

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  const repeat = dialog.getByRole('checkbox', { name: 'Repeat', exact: true });
  const cadence = dialog.getByRole('combobox', { name: 'Run on a schedule', exact: true });
  const missed = dialog.getByRole('combobox', { name: 'If it is missed:', exact: true });
  const once = dialog.getByRole('textbox', { name: 'Run once at', exact: true });
  await expect(repeat).toBeChecked();
  await cadence.selectOption({ label: 'Weekends Saturday 10:00 AM' });
  await missed.selectOption('catch_up');

  await repeat.focus();
  await page.keyboard.press('Tab');
  await expect(cadence).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(missed).toBeFocused();
  await repeat.focus();
  await page.keyboard.press('Space');
  await expect(repeat).not.toBeChecked();
  await expect(repeat).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(once).toBeFocused();
  await once.fill('2030-01-02T09:30');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(once).toBeFocused();
  await expect(once).toHaveValue('2030-01-02T09:30');
  await page.setViewportSize({ width: 1120, height: 620 });
  await expect(once).toBeFocused();

  await repeat.focus();
  await page.keyboard.press('Space');
  await expect(repeat).toBeChecked();
  await expect(repeat).toBeFocused();
  await expect(cadence).toHaveValue('0 10 * * 6');
  await expect(missed).toHaveValue('catch_up');
  await page.keyboard.press('Space');
  await expect(repeat).toBeFocused();
  await expect(once).toHaveValue('2030-01-02T09:30');
});

test('the shared Run modal preserves Schedule once validation focus', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  await dialog.getByRole('checkbox', { name: 'Repeat' }).uncheck();
  const scheduleOnce = dialog.getByRole('button', { name: 'Schedule once' });
  await scheduleOnce.click();

  await expect(dialog.getByRole('alert'))
    .toContainText('Pick a date and time to run once.');
  await expect(scheduleOnce).toBeFocused();

  const runAt = dialog.getByRole('textbox', { name: 'Run once at' });
  await runAt.fill('2030-01-02T09:30');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(runAt).toBeFocused();
});

test('the shared Run modal keeps Add schedule focused while creating', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  const add = dialog.getByRole('button', { name: 'Add schedule' });
  await checkWithPendingReply(page, 'schedules.create', async () => {
    await add.click();
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await expect(add).toHaveAttribute('aria-busy', 'true');
    await expect(add).toBeFocused();
  });

  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(1);
  await expect(add).not.toHaveAttribute('aria-disabled', 'true');
  await expect(add).not.toHaveAttribute('aria-busy', 'true');
  await expect(add).toBeFocused();
});

test('the shared Run modal distinguishes repeated schedule actions', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  const add = dialog.getByRole('button', { name: 'Add schedule' });
  await add.click();
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(1);
  await add.click();
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(2);

  const names = [
    'Pause schedule Every 5 minutes (schedule-run-modal-1)',
    'Pause schedule Every 5 minutes (schedule-run-modal-2)',
    'Remove schedule Every 5 minutes (schedule-run-modal-1)',
    'Remove schedule Every 5 minutes (schedule-run-modal-2)',
  ];
  for (const name of names) {
    await expect(dialog.getByRole('button', { name, exact: true })).toHaveCount(1);
  }

  const secondPause = dialog.getByRole('button', {
    name: 'Pause schedule Every 5 minutes (schedule-run-modal-2)',
    exact: true,
  });
  await secondPause.focus();
  await checkWithPendingReply(page, 'schedules.update', async () => {
    await page.keyboard.press('Enter');
    await expect(secondPause).toHaveAttribute('aria-disabled', 'true');
    await expect(secondPause).toHaveAttribute('aria-busy', 'true');
    await expect(secondPause).toBeFocused();
  });

  await expect(dialog.getByRole('button', {
    name: 'Resume schedule Every 5 minutes (schedule-run-modal-2)',
    exact: true,
  })).toBeFocused();
  await expect(dialog.getByRole('button', {
    name: 'Pause schedule Every 5 minutes (schedule-run-modal-1)',
    exact: true,
  })).toBeVisible();
});

test('the shared Run modal preserves schedule row action ownership', async ({ page }) => {
  await openDesktopRecipePreview(page);
  await page.locator('[data-recued-recipes-run-button]').first().click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  const add = dialog.getByRole('button', { name: 'Add schedule' });
  await add.click();
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(1);

  const pause = dialog.locator(
    '[data-recued-run-modal-action="toggle-schedule:off"]',
  );
  await checkWithPendingReply(page, 'schedules.update', async () => {
    await pause.click();
    await expect(pause).toHaveAttribute('aria-disabled', 'true');
    await expect(pause).toHaveAttribute('aria-busy', 'true');
    await expect(pause).toBeFocused();
  });

  const resume = dialog.locator(
    '[data-recued-run-modal-action="toggle-schedule:on"]',
  );
  await expect(resume).toBeFocused();
  await checkWithPendingReply(page, 'schedules.update', () => resume.click());
  await expect(pause).toBeFocused();

  const remove = dialog.locator(
    '[data-recued-run-modal-action="remove-schedule"]',
  );
  await checkWithPendingReply(page, 'schedules.delete', async () => {
    await remove.click();
    await expect(remove).toHaveAttribute('aria-disabled', 'true');
    await expect(remove).toBeFocused();
  });
  await expect(dialog.locator('.run-modal-rule-row')).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('the shared Trigger tab keeps both trigger editors in reach beside saved triggers', async ({ page }) => {
  await page.addInitScript((now) => {
    const triggers = [
      'data.mail.*', 'data.file.*', 'data.mail.fact.*', 'data.calendar.*',
      'data.connection.api.hubspot.deal.*', 'data.task.*', 'data.note.*', 'data.form.*',
    ].map((pattern, index): EventTrigger => ({
      trigger_id: `trigger-layout-${index + 1}`,
      recipe_id: 'autorun-live-1',
      publisher_id: 'recued-core',
      pattern,
      enabled: true,
      created_at: now,
      last_fired_at: null,
      last_error: null,
      origin: index === 0 ? 'recipe' : 'user',
    }));
    window.__connectionsFixture = async (method) => {
      if (method === 'triggers.list') return { result: { triggers } };
      if (method === 'triggers.create') {
        return { error: { code: 'invalid_argument', message: 'Check the event pattern.' } };
      }
      if (method === 'mail_fact.template.list') return { result: { templates: [] } };
      if (method === 'mail_fact.type.list') return { result: { types: [] } };
      return undefined;
    };
  }, FIXED_NOW);
  await page.setViewportSize({ width: 1120, height: 620 });
  const dialog = await openAutomationTriggerEditor(page);

  const saved = dialog.getByRole('listitem');
  const pattern = dialog.locator('[data-recued-run-modal-pattern]');
  const mailFact = dialog.getByRole('button', { name: 'A mail fact', exact: true });
  const kind = dialog.getByRole('combobox', { name: 'Kind of email', exact: true });
  const onlyWhen = dialog.getByRole('combobox', { name: 'Only when', exact: true });
  const mustBe = dialog.getByRole('textbox', { name: 'Must be', exact: true });
  const add = dialog.getByRole('button', { name: 'Add trigger', exact: true });
  await expect(saved).toHaveCount(8);
  await expect(saved.first()).toBeInViewport({ ratio: 0.99 });
  await expect(add).toBeInViewport({ ratio: 0.99 });
  await expect(pattern).toBeInViewport({ ratio: 0.99 });

  const fromRecipe = saved.first();
  const removable = saved.nth(1);
  await expect(fromRecipe.getByRole('button', { name: /^Remove trigger / })).toHaveCount(0);
  await fromRecipe.getByRole('button', { name: /^Pause trigger / }).focus();
  await page.keyboard.press('Tab');
  await expect(removable.getByRole('button', { name: /^Pause trigger / })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(removable.getByRole('button', { name: /^Remove trigger / })).toBeFocused();

  const scroller = dialog.locator('.run-modal-scroll');
  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(saved.last()).toBeInViewport({ ratio: 0.99 });
  await expect(pattern).toBeInViewport({ ratio: 0.99 });

  await pattern.fill('data.file.**');
  await mailFact.press('Enter');
  await expect(mailFact).toBeFocused();
  await expect(kind).toBeInViewport({ ratio: 0.99 });
  await expect(onlyWhen).toBeInViewport({ ratio: 0.99 });
  await expect(saved.last()).toBeInViewport({ ratio: 0.99 });
  await kind.focus();
  await kind.selectOption({ label: 'Purchase' });

  await page.setViewportSize({ width: 1120, height: 220 });
  await expect(kind).toBeFocused();
  await expect(kind).toBeInViewport({ ratio: 0.99 });
  await onlyWhen.scrollIntoViewIfNeeded();
  await expect(onlyWhen).toBeInViewport({ ratio: 0.99 });
  await expect(add).toBeInViewport({ ratio: 0.99 });
  await onlyWhen.focus();
  await onlyWhen.selectOption('merchant');
  await expect(onlyWhen).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(mustBe).toBeFocused();
  await mustBe.fill('Example shop');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(mustBe).toBeFocused();
  await expect(kind).toHaveValue('purchase');
  await expect(mustBe).toHaveValue('Example shop');
  await expect(add).toBeInViewport({ ratio: 0.99 });

  await page.setViewportSize({ width: 1120, height: 620 });
  const eventPattern = dialog.getByRole('button', { name: 'An event pattern', exact: true });
  await eventPattern.press('Enter');
  await expect(pattern).toBeInViewport({ ratio: 0.99 });
  await expect(pattern).toHaveValue('data.file.**');
  await mailFact.press('Enter');
  await expect(onlyWhen).toHaveValue('merchant');
  await expect(mustBe).toHaveValue('Example shop');
  await eventPattern.press('Enter');
  await expect(add).toBeEnabled();

  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await checkWithPendingReply(page, 'triggers.create', async () => {
    await add.press('Enter');
    await expect(add).toHaveAttribute('aria-busy', 'true');
  });
  const error = dialog.getByRole('alert').filter({ hasText: 'Check the event pattern.' });
  const viewError = dialog.getByRole('button', { name: 'View error', exact: true });
  await expect(error).toHaveCount(1);
  await expect(error).not.toBeInViewport();
  await expect(viewError).toBeInViewport({ ratio: 0.99 });
  await viewError.press('Enter');
  await expect(error).toBeFocused();
  await expect(error).toBeInViewport({ ratio: 0.99 });
  await expect(viewError).toBeHidden();
  await expect(pattern).toHaveValue('data.file.**');
  expect(await page.evaluate(() => window.__app.rpcCallCount('triggers.create'))).toBe(1);

  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(viewError).toBeVisible();
  await viewError.focus();
  await page.setViewportSize({ width: 1100, height: 620 });
  await expect(viewError).toBeHidden();
  await expect(add).toBeFocused();
  await page.setViewportSize({ width: 1120, height: 620 });
  await scroller.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(viewError).toBeVisible();
  await pattern.fill('data.file.created');
  await expect(pattern).toBeFocused();
  await expect(error).toHaveCount(0);
  await expect(viewError).toBeHidden();
});

test('the shared rule tabs stay in place and restore each desktop scroll position and draft', async ({ page }) => {
  await page.addInitScript((now) => {
    const schedules = Array.from({ length: 6 }, (_, index): ServerSchedule => ({
      schedule_id: `tab-scroll-schedule-${index}`,
      recipe_id: 'autorun-live-1',
      publisher_id: 'recued-core',
      cron_expression: `0 ${8 + index} * * 1-5`,
      enabled: true,
      created_at: now,
      next_run_at: now + (index + 1) * 86_400_000,
      last_run_at: null,
      last_status: null,
      last_error: null,
    }));
    const triggers = Array.from({ length: 8 }, (_, index): EventTrigger => ({
      trigger_id: `tab-scroll-trigger-${index}`,
      recipe_id: 'autorun-live-1',
      publisher_id: 'recued-core',
      pattern: `data.file.changed.${index}`,
      enabled: true,
      created_at: now,
      last_fired_at: null,
      last_error: null,
      origin: 'user',
    }));
    window.__connectionsFixture = async (method) => {
      if (method === 'schedules.list') return { result: { schedules } };
      if (method === 'triggers.list') return { result: { triggers } };
      return undefined;
    };
  }, FIXED_NOW);
  await page.setViewportSize({ width: 1120, height: 620 });
  const dialog = await openAutomationTriggerEditor(page);
  const runTab = dialog.getByRole('tab', { name: 'Run', exact: true });
  const scheduleTab = dialog.getByRole('tab', { name: 'Schedule', exact: true });
  const triggerTab = dialog.getByRole('tab', { name: 'Trigger', exact: true });
  const saved = dialog.getByRole('listitem');
  const scroller = dialog.locator('.run-modal-scroll');
  const pattern = dialog.locator('[data-recued-run-modal-pattern]');
  const cadence = dialog.getByRole('combobox', { name: 'Run on a schedule', exact: true });
  const triggerTabCenter = () => triggerTab.evaluate((tab) => {
    const { x, y, width, height } = tab.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });

  await expect(saved).toHaveCount(8);
  const triggerPoint = await triggerTabCenter();
  await pattern.fill('data.file.created');
  const triggerScroll = await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  await expect(saved.last()).toBeInViewport({ ratio: 0.99 });
  expect(triggerScroll).toBeGreaterThan(0);

  await triggerTab.press('ArrowLeft');
  await expect(scheduleTab).toBeFocused();
  await expect(saved).toHaveCount(6);
  await expect(saved.first()).toBeInViewport({ ratio: 0.99 });
  await cadence.selectOption('0 9 * * *');
  const scheduleScroll = await scroller.evaluate((node) => {
    node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) / 2);
    return node.scrollTop;
  });
  expect(scheduleScroll).toBeGreaterThan(0);
  expect(scheduleScroll).not.toBe(triggerScroll);

  await scheduleTab.press('Home');
  await expect(runTab).toBeFocused();
  // Use the Trigger target from before the dialog switched to Run.
  await page.mouse.click(triggerPoint.x, triggerPoint.y);
  await expect(triggerTab).toBeFocused();
  await expect(saved.last()).toBeInViewport({ ratio: 0.99 });
  await expect(pattern).toHaveValue('data.file.created');
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(triggerScroll);

  await triggerTab.press('ArrowLeft');
  await expect(scheduleTab).toBeFocused();
  await expect(cadence).toHaveValue('0 9 * * *');
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(scheduleScroll);

  await page.setViewportSize({ width: 1280, height: 800 });
  const tallTriggerPoint = await triggerTabCenter();
  await scheduleTab.press('Home');
  await expect(runTab).toBeFocused();
  await page.mouse.click(tallTriggerPoint.x, tallTriggerPoint.y);
  await expect(triggerTab).toBeFocused();
  await expect(pattern).toHaveValue('data.file.created');
  await triggerTab.press('ArrowLeft');
  await expect(cadence).toHaveValue('0 9 * * *');

  await page.setViewportSize({ width: 390, height: 844 });
  await scheduleTab.press('ArrowRight');
  await expect(triggerTab).toBeFocused();
  await expect(saved.first()).toBeInViewport({ ratio: 0.99 });
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(0);
});

test('the shared Run modal preserves trigger action ownership', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));
  await page.getByRole('button', { name: 'Add trigger' }).click();
  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await picker.fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog.getByRole('tab', { name: 'Trigger' }))
    .toHaveAttribute('aria-selected', 'true');
  const pattern = dialog.locator('[data-recued-run-modal-pattern]');
  const add = dialog.getByRole('button', { name: 'Add trigger' });
  await expect(add).toBeDisabled();
  await pattern.fill('data.mail.**');
  await expect(add).toBeEnabled();
  await checkWithPendingReply(page, 'triggers.create', async () => {
    await add.click();
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await expect(add).toHaveAttribute('aria-busy', 'true');
    await expect(add).toBeFocused();
  });

  const row = dialog.locator('.run-modal-rule-row');
  await expect(row).toHaveCount(1);
  await expect(add).not.toHaveAttribute('aria-disabled');
  await expect(add).not.toHaveAttribute('aria-busy');
  await expect(add).toBeFocused();

  const pause = row.locator(
    '[data-recued-run-modal-action="toggle-trigger:off"]',
  );
  await checkWithPendingReply(page, 'triggers.update', async () => {
    await pause.click();
    await expect(pause).toHaveAttribute('aria-disabled', 'true');
    await expect(pause).toHaveAttribute('aria-busy', 'true');
    await expect(pause).toBeFocused();
  });

  const resume = row.locator(
    '[data-recued-run-modal-action="toggle-trigger:on"]',
  );
  await expect(resume).toBeFocused();
  await checkWithPendingReply(page, 'triggers.update', async () => {
    await resume.click();
    await expect(resume).toHaveAttribute('aria-disabled', 'true');
    await expect(resume).toHaveAttribute('aria-busy', 'true');
    await expect(resume).toBeFocused();
  });
  await expect(row.locator(
    '[data-recued-run-modal-action="toggle-trigger:off"]',
  )).toBeFocused();

  const remove = row.locator(
    '[data-recued-run-modal-action="remove-trigger"]',
  );
  await checkWithPendingReply(page, 'triggers.delete', async () => {
    await remove.click();
    await expect(remove).toHaveAttribute('aria-disabled', 'true');
    await expect(remove).toHaveAttribute('aria-busy', 'true');
    await expect(remove).toBeFocused();
  });
  await expect(row).toHaveCount(0);
  await expect(add).toBeFocused();
});

// D-319 — a trigger belongs to a dish and has no settings of its own, so the
// row it adds offers no Config and the tab asks for none. (The settings
// editor's composing-Escape guard is covered in `config-editor-overlay.test.ts`.)
test('the shared Run modal adds a trigger with no settings of its own', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?automation=rules`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#automation/triggers'));
  await page.getByRole('button', { name: 'Add trigger' }).click();
  const picker = page.getByRole('combobox', {
    name: 'Choose a recipe to automate',
  });
  await picker.fill('Watch pipeline');
  await page.getByRole('option', { name: /Watch pipeline/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await expect(dialog.getByRole('textbox', { name: 'Topic' })).toHaveCount(0);
  await expect(dialog).not.toContainText('Config for runs from this trigger');
  await dialog.locator('[data-recued-run-modal-pattern]').fill('data.mail.**');
  await dialog.getByRole('button', { name: 'Add trigger' }).click();
  const row = dialog.locator('.run-modal-rule-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-recued-run-modal-action="config-trigger"]')).toHaveCount(0);
  await expect(row.getByRole('button', { name: /^Pause trigger/ })).toBeVisible();
});
