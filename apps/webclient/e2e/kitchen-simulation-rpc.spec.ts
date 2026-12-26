import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test, type Locator, type Page } from '@playwright/test';

const base = `${HARNESS_ORIGIN}/full-app-harness.html?recipe_simulation=1`;
const status = '[data-recued-recipe-test-status]';
const openTestSection = async (page: Page, name = 'Sample test'): Promise<void> => {
  const menuName = 'Tests & releases';
  await page.getByRole('button', { name: menuName, exact: true }).press('Enter');
  await page.getByRole('group', { name: menuName, exact: true })
    .getByRole('button', { name, exact: true }).press('Enter');
};

const expectReachable = async (control: Locator): Promise<void> => {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect.poll(() => control.evaluate(node => {
    const { left, width, top, bottom } = node.getBoundingClientRect();
    return [top + 1, bottom - 1].every(y => node.contains(document.elementFromPoint(left + width / 2, y)));
  })).toBe(true);
};

test('a paired sample result keeps Go to step reachable through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await page.goto(`${base}#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await openTestSection(page);
  const items = Array.from({ length: 120 }, (_, i) => i + 1);
  await page.locator('[data-recued-recipe-editor-field="test_sample"]').fill(JSON.stringify({ config: { items } }));
  await page.locator('[data-recued-recipe-test-run]').press('Enter');
  await expect(page.locator(status)).toHaveText('Test passed');
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);

  const heading = page.locator('[data-recued-recipe-test-step="count"]');
  const detail = heading.locator('..');
  const goToStep = detail.getByRole('button', { name: 'Go to step', exact: true });
  await expect(goToStep).toBeHidden();
  await heading.scrollIntoViewIfNeeded();
  await heading.press('Enter');
  await expect(detail.locator('pre').last()).toHaveText(String(items.length));
  await expect(goToStep).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press(nextControl);
  await expect(goToStep).toBeFocused();

  const goPrecedesPayload = () => goToStep.evaluate(button => {
    const firstValue = button.closest('details')!.querySelector('pre')!;
    return Boolean(button.compareDocumentPosition(firstValue) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  for (const [viewport, beforePayload] of [[phone, false], [desktop, true]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(goPrecedesPayload).toBe(beforePayload);
    await expect(detail).toHaveAttribute('open', '');
    await expect(goToStep).toBeFocused();
    await expect(goToStep).toBeInViewport({ ratio: 0.99 });
  }

  await page.keyboard.press('Enter');
  const stepId = page.locator('[data-recued-recipe-editor-step="count"] [data-recued-recipe-editor-field="step_id"]');
  await expect(stepId).toBeFocused();
  await expect(stepId).toBeInViewport();
  await expect(detail).toHaveAttribute('open', '');
  const back = page.getByRole('button', { name: 'Back to sample result', exact: true });
  await back.press('Enter');
  await expect(goToStep).toBeFocused();

  await goToStep.press('Enter');
  await stepId.fill('count_reviewed');
  await back.click();
  await expect(page.getByRole('textbox', { name: 'Step id (count_reviewed)', exact: true }))
    .toHaveValue('count_reviewed');
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.save'))).toBe(0);
});

test('a short desktop can return from the linked step to the scrolled sample result', async ({ page, browserName }) => {
  const short = { width: 1120, height: 220 };
  await page.setViewportSize(short);
  await page.goto(`${base}&settle_reads=1&sample_results=multiple#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await openTestSection(page);

  const panel = page.locator('[data-recued-recipe-test]');
  const items = Array.from({ length: 120 }, (_, index) => index + 1);
  await panel.locator('textarea').fill(JSON.stringify({ config: { items } }));
  await panel.getByRole('button', { name: 'Test recipe', exact: true }).press('Enter');
  await expect(panel.locator(status)).toHaveText('Test passed');
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');

  await expect(panel.locator('[data-recued-recipe-test-step="count"]')).toBeFocused();
  const heading = panel.locator('[data-recued-recipe-test-step="count_selected"]');
  const detail = heading.locator('..');
  const goToStep = detail.getByRole('button', { name: 'Go to step', exact: true });
  const input = detail.getByRole('region', { name: 'Input for count_selected', exact: true });
  const output = detail.locator('pre').last();
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await heading.press('Enter');
  await expect(input).toHaveText(JSON.stringify(items, null, 2));
  await page.keyboard.press(nextControl);
  await expect(goToStep).toBeFocused();
  await expectReachable(goToStep);
  await page.keyboard.press(nextControl);
  await expect(input).toBeFocused();
  await expectReachable(input);
  await expectReachable(output);
  await expectReachable(detail.getByText('Input', { exact: true }));
  await expectReachable(detail.getByText('Output', { exact: true }));

  const workspace = page.locator('[data-recued-webclient-content]');
  const workspaceScroll = await workspace.evaluate(node => node.scrollTop);
  await page.keyboard.press('PageDown');
  await expect.poll(() => input.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect(await workspace.evaluate(node => node.scrollTop)).toBe(workspaceScroll);
  await expect(output).toHaveText(String(items.length));

  for (const viewport of [{ width: 1280, height: 380 }, short]) {
    await page.setViewportSize(viewport);
    await expect(input).toBeFocused();
    await expectReachable(input);
    await expectReachable(output);
    expect(await input.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  }

  await page.keyboard.press(`Shift+${nextControl}`);
  await expect(goToStep).toBeFocused();
  await expectReachable(goToStep);
  const inputScroll = await input.evaluate(node => node.scrollTop);
  await page.keyboard.press('Enter');
  const field = page.getByRole('textbox', { name: 'Step id (count_selected)', exact: true });
  const back = page.getByRole('button', { name: 'Back to sample result', exact: true });
  await expect(field).toBeFocused();
  await expectReachable(field);
  await expectReachable(back);
  await page.keyboard.press(`Shift+${nextControl}`);
  await expect(back).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(back).toBeHidden();
  await expect(field).toBeFocused();
  await page.setViewportSize(short);
  await field.fill('count_reviewed');
  await field.press(`Shift+${nextControl}`);
  await expect(page.getByRole('textbox', { name: 'Step id (count_reviewed)', exact: true }))
    .toHaveValue('count_reviewed');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(detail).toHaveAttribute('open', '');
  await expect(input).toBeFocused();
  await expectReachable(input);
  await expectReachable(output);
  expect(await input.evaluate(node => node.scrollTop)).toBe(inputScroll);
  await expect(back).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);
});

test('a desktop sample test keeps its controls in view and lets the keyboard jump to results', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await page.goto(`${base}&settle_reads=1&hold_rpc=recipe.simulate#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await openTestSection(page);

  const panel = page.locator('[data-recued-recipe-test]');
  const heading = panel.locator(':scope > summary');
  const run = panel.locator('[data-recued-recipe-test-run]');
  const state = panel.locator(status);
  const viewResults = panel.getByRole('button', { name: 'View results', exact: true });
  await panel.getByText('How to write sample data', { exact: true }).press('Enter');
  const items = Array.from({ length: 120 }, (_, i) => i + 1);
  await panel.locator('[data-recued-recipe-editor-field="test_sample"]').fill(JSON.stringify({ config: { items } }));
  await openTestSection(page);
  await run.evaluate(button => button.focus({ preventScroll: true }));
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(run).toBeInViewport({ ratio: 1 });
  await expect(viewResults).toBeHidden();
  const headingTop = (await heading.boundingBox())!.y;
  const expectPanelInPlace = async () => {
    await expect(run).toBeFocused();
    await expect(run).toBeInViewport({ ratio: 1 });
    await expect(state).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => Math.abs((await heading.boundingBox())!.y - headingTop)).toBeLessThan(2);
  };

  await page.keyboard.press('Enter');
  await expect(state).toHaveText('Testing…');
  await expectPanelInPlace();
  await expect(panel.getByRole('button', { name: 'Cancel test', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(viewResults).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);
  await page.evaluate(() => window.__app.releaseRpcResponses!('recipe.simulate'));
  await expect(state).toHaveText('Test passed');
  await expectPanelInPlace();

  const firstResult = panel.locator('[data-recued-recipe-test-step]').first();
  await expect(firstResult).not.toBeInViewport();
  await expect(viewResults).toBeInViewport({ ratio: 1 });
  await page.keyboard.press(nextControl);
  await expect(viewResults).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(firstResult).toBeFocused();
  await expect(firstResult).toBeInViewport({ ratio: 1 });
  await expect(firstResult.locator('..')).not.toHaveAttribute('open', '');
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);

  await page.keyboard.press(`Shift+${nextControl}`);
  await expect(viewResults).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(viewResults).toBeHidden();
  await expect(run).toBeFocused();
  await expect(run).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(desktop);
  await expect(viewResults).toBeVisible();
  await expect(run).toBeFocused();
});

test('a short desktop keeps the sample editor and test controls in view together', async ({ page, browserName }) => {
  const short = { width: 1120, height: 220 };
  await page.setViewportSize(short);
  await page.goto(`${base}&settle_reads=1&hold_rpc=recipe.simulate#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await openTestSection(page);

  const panel = page.locator('[data-recued-recipe-test]');
  const editor = panel.getByRole('textbox', { name: 'Sample settings, event details, data and pretend results (JSON)' });
  const run = panel.locator('[data-recued-recipe-test-run]');
  const state = panel.locator(status);
  const sample = JSON.stringify({ config: { items: Array.from({ length: 20 }, (_, index) => index + 1) } }, null, 2);
  await editor.fill(sample);
  await expect(editor).toBeFocused();
  await expectReachable(editor);
  await expectReachable(run);
  await editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(2, 8, 'backward'));
  for (const viewport of [{ width: 1280, height: 280 }, short]) {
    await page.setViewportSize(viewport);
    await expect(editor).toBeFocused();
    await expectReachable(editor);
    await expectReachable(run);
    await expect(editor).toHaveValue(sample);
    expect(await editor.evaluate((input: HTMLTextAreaElement) =>
      [input.selectionStart, input.selectionEnd, input.selectionDirection])).toEqual([2, 8, 'backward']);
  }

  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(run).toBeFocused();
  await expectReachable(run);
  await page.keyboard.press('Enter');
  await expect(state).toHaveText('Testing…');
  await expectReachable(panel.getByRole('button', { name: 'Cancel test', exact: true }));
  await page.evaluate(() => window.__app.releaseRpcResponses!('recipe.simulate'));
  await expect(state).toHaveText('Test passed');
  await expect(run).toBeFocused();
  await expectReachable(run);
  await expectReachable(panel.getByRole('button', { name: 'View results', exact: true }));
  await expect(editor).toHaveValue(sample);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);
});

test('a pending sample result keeps the current reading position and editor focus', async ({ page }) => {
  const desktop = { width: 1280, height: 520 };
  await page.setViewportSize(desktop);
  await page.goto(`${base}&settle_reads=1#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const workspace = page.locator('[data-recued-webclient-content]');
  const run = page.locator('[data-recued-recipe-test-run]');
  const state = page.locator(status);
  const stepId = page.getByRole('textbox', { name: 'Step id (count)', exact: true });
  const releaseHeading = page.locator('[data-recued-recipe-editor-field="release_heading"]');
  const scrollTop = () => workspace.evaluate(node => node.scrollTop);
  for (const [index, move] of ['scroll', 'edit', 'releases'].entries()) {
    await page.setViewportSize(move === 'scroll' ? { width: 1120, height: 220 } : desktop);
    // The resize observer moves the launcher and closes any open popover.
    // Wait for the move before opening the menu with the keyboard.
    const launcher = page.getByRole('button', { name: 'Tests & releases', exact: true });
    await expect.poll(() => launcher.evaluate(button => !!button.closest('[data-recued-recipe-outline]')))
      .toBe(move !== 'scroll');
    await page.evaluate(() => window.__app.holdRpcResponses!('recipe.simulate'));
    await openTestSection(page);
    await run.press('Enter');
    await expect(state).toHaveText('Testing…');
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(index + 1);

    if (move === 'edit') {
      await page.locator('[data-recued-recipe-outline-step="count"]').press('Enter');
      await expect(stepId).toBeFocused();
      await stepId.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 4, 'backward'));
    } else if (move === 'releases') {
      await openTestSection(page, 'Reviewed releases');
      // Leave the focused heading beside the lower edge before results grow above it.
      await releaseHeading.evaluate(heading => {
        const viewport = heading.closest('[data-recued-webclient-content]')!;
        viewport.scrollTop += heading.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom + 8;
      });
      await expect(releaseHeading).toBeFocused();
      await expect(releaseHeading).toBeInViewport({ ratio: 1 });
    } else {
      await workspace.evaluate(node => { node.scrollTop /= 2; });
      await expect(run).toBeFocused();
      await expect(run).not.toBeInViewport();
    }
    const previousScroll = await scrollTop();
    expect(previousScroll).toBeGreaterThan(0);
    const releaseTop = move === 'releases' ? (await releaseHeading.boundingBox())!.y : undefined;

    await page.evaluate(() => window.__app.releaseRpcResponses!('recipe.simulate'));
    await expect(state).toHaveText('Test passed');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (releaseTop !== undefined) {
      await expect(releaseHeading).toBeFocused();
      await expect(releaseHeading).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => Math.abs((await releaseHeading.boundingBox())!.y - releaseTop)).toBeLessThan(2);
    } else {
      await expect.poll(async () => Math.abs(await scrollTop() - previousScroll)).toBeLessThan(2);
    }
    if (move === 'edit') {
      await expect(stepId).toBeFocused();
      await expect(stepId).toBeInViewport({ ratio: 1 });
      expect(await stepId.evaluate((input: HTMLInputElement) =>
        [input.selectionStart, input.selectionEnd, input.selectionDirection])).toEqual([1, 4, 'backward']);
    } else if (move === 'scroll') {
      await expect(run).not.toBeInViewport();
    }
  }
});

test('the sample test stays reachable through resize and ignores a cancelled response', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await page.goto(`${base}&hold_rpc=recipe.simulate#kitchen/recipe/sample-test`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const panel = page.locator('[data-recued-recipe-test]');
  const run = panel.locator('[data-recued-recipe-test-run]');
  const help = panel.getByText('How to write sample data', { exact: true });
  await openTestSection(page);
  await help.press('Enter');
  await expect(help.locator('..')).toHaveAttribute('open', '');
  await expect(run).toBeInViewport({ ratio: 0.99 });
  await help.press('Enter');

  const editor = panel.locator('[data-recued-recipe-editor-field="test_sample"]');
  const sample = '{"config":{"items":[1,2,3,4]}}';
  await editor.fill(sample);
  await editor.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(2, 8, 'backward'));
  for (const viewport of [phone, desktop]) {
    await page.setViewportSize(viewport);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(sample);
    const selection = await editor.evaluate(node => {
      const area = node as HTMLTextAreaElement;
      return [area.selectionStart, area.selectionEnd, area.selectionDirection];
    });
    expect(selection).toEqual([2, 8, 'backward']);
  }

  await page.keyboard.press(nextControl);
  await expect(run).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator(status)).toHaveText('Testing…');
  const cancel = panel.getByRole('button', { name: 'Cancel test', exact: true });
  await cancel.focus();
  for (const viewport of [phone, desktop]) {
    await page.setViewportSize(viewport);
    await expect(cancel).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.locator(status)).toHaveText('Test cancelled');
  await expect(run).toBeFocused();
  await expect(editor).toHaveValue(sample);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.simulate.cancel'))).toBe(1);
  await page.evaluate(() => window.__app.releaseRpcResponses?.('recipe.simulate'));
  await expect(page.locator(status)).toHaveText('Test cancelled');
  await expect(page.locator('[data-recued-recipe-test-step]')).toHaveCount(0);
});
