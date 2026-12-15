import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installedRecipeOpener } from './helpers/recipes.js';

installFullAppHooks();
type Surface = 'recipes' | 'packs';
const recipeId = (surface: Surface) => surface === 'recipes' ? 'autorun-live-1' : 'installed-mail-digest';
const returnTail = (surface: Surface) => surface === 'recipes' ? '/return/recipes/autorun-live-1' : '/return/packs/installed-mail';
const run = async (page: Page, surface: Surface, useDialog = false) => {
  if (surface === 'recipes' && !useDialog) {
    await page.locator('[data-recued-recipes-action="run-defaults"]').click();
  } else {
    if (surface === 'recipes') {
      // By its name: the button's text also holds its icon's whitespace.
      await page.locator('[data-recued-recipes-action="open-run"]')
        .and(page.getByRole('button', { name: 'Run', exact: true })).click();
    } else {
      await page.locator('[data-recued-pack-app-operation="installed-mail-digest"]').click();
    }
    const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Run completed');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await expect(page.locator('.recipes-result-panel [data-recued-run-summary]')).toBeVisible();
};
const openResult = async (page: Page, surface: Surface, recorded = true, resultKind = 'copyable') => {
  const query = `recipe_result=${resultKind}${recorded ? '&recipe_run_log=1' : ''}`;
  await page.goto(surface === 'recipes'
    ? `${HARNESS_URL}?recipes=installed&recipe_default_run=1&${query}#recipes`
    : `${HARNESS_URL}?packs=installed&${query}#packs/installed-mail`);
  await page.waitForFunction(() => window.__app?.ready === true);
  if (surface === 'recipes') {
    await installedRecipeOpener(page, 'autorun-live-1').press('Enter');
  }
  if (surface === 'packs' && resultKind === 'editable-grid') {
    await expect(page.locator('.recipes-result-panel [data-recued-run-summary]')).toBeVisible();
  } else {
    await run(page, surface, resultKind === 'editable-grid');
  }
  return page.locator('.recipes-result-panel');
};

test('Recipe detail fits the copyable output on a short phone and restores it from Run review', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1&recipes=installed&recipe_default_run=1&recipe_result=copyable&recipe_run_log=1#recipes/autorun-live-1`);
  const detail = page.locator('[data-recued-recipes-detail="autorun-live-1"]');
  const actions = detail.getByText('Recipe actions', { exact: true });
  await actions.press('Enter');
  await expect(detail.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible();
  await expect(detail.getByRole('link', { name: 'Edit in Kitchen', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();

  await detail.getByRole('button', { name: 'Run', exact: true }).click();
  const result = detail.locator('.recipes-result-panel');
  const copy = result.getByRole('button', { name: 'Copy', exact: true });
  await expect(copy).toBeInViewport({ ratio: 1 });
  const output = result.getByText('Send the customer the signed agreement.', { exact: true });
  await expect(output).toBeInViewport({ ratio: 1 });
  const options = result.getByText('Result options', { exact: true });
  await options.press('Enter');
  await expect(result.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible();
  await expect(result.getByRole('button', { name: 'Keep updating', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  const review = result.getByRole('link', { name: 'Review run', exact: true });
  await expect(review).toBeInViewport({ ratio: 1 });
  await expect(review).toHaveAttribute('href', '#logs/run-autorun-live-1-1/return/recipes/autorun-live-1');
  const scroller = page.locator('[data-recued-webclient-content]');
  const scroll = await scroller.evaluate(node => {
    node.scrollTop = 120;
    return node.scrollTop;
  });
  expect(scroll).toBeGreaterThan(0);

  for (const back of ['workspace', 'browser']) {
    await review.press('Enter');
    await expect(page.locator('[data-recued-logs-detail="run-autorun-live-1-1"]')).toBeVisible();
    if (back === 'workspace') {
      await page.getByRole('link', { name: 'Back to Recipe', exact: true }).click();
    } else {
      await page.goBack();
    }
    await expect(output).toBeVisible();
    await expect(review).toBeFocused();
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBe(scroll);
    expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(1);
  }
});

test('Recipe detail keeps Exit fullscreen reachable while the result scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 320 });
  test.skip(!await page.evaluate(() => document.fullscreenEnabled), 'Document fullscreen is unavailable in this browser.');
  const result = await openResult(page, 'recipes');
  const options = result.getByText('Result options', { exact: true });
  await options.press('Enter');
  await result.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  const exit = result.getByRole('button', { name: 'Exit fullscreen', exact: true });
  await expect(exit).toBeFocused();
  await expect.poll(() => result.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  })).toBeGreaterThan(0);
  await expect(exit).toBeInViewport({ ratio: 1 });

  await exit.click();
  await expect(exit).toBeHidden();
  await expect(options).toBeFocused();
  await expect(result.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
});

for (const surface of ['recipes', 'packs'] as const) {
  for (const width of [375, 1280]) {
    test(`${surface} opens its exact run in Logs by keyboard at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const panel = await openResult(page, surface);
      const link = panel.getByRole('link', { name: 'Review run', exact: true });
      const runId = `run-${recipeId(surface)}-1`;
      await expect(link).toHaveAttribute('href', `#logs/${runId}${returnTail(surface)}`);
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(width === 375 ? 44 : 36);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await link.focus();
      await expect(link).toBeFocused();
      await link.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath('result-run-link.png') });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`#logs/${runId}${returnTail(surface)}$`));
      const detail = page.locator('[data-recued-logs-detail]');
      await expect(detail).toContainText(runId);
      await expect(detail).toContainText(recipeId(surface));
      await expect(detail).not.toContainText('Loading');
      expect(await page.evaluate(() => window.__app.rpcCallCount('execution.get'))).toBeGreaterThan(0);
    });
  }

  test(`${surface} omits the exact-run link on an unaudited response`, async ({ page }) => {
    const panel = await openResult(page, surface, false);
    await expect(panel.getByRole('link', { name: 'Review run', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Copy run summary', exact: true })).toBeVisible();
  });

  test(`${surface} keeps table edits when leaving for Logs is declined`, async ({ page }) => {
    const panel = await openResult(page, surface, true, 'editable-grid');
    const amount = panel.locator('[data-recued-recipes-result-grid-cell="0:amount"]');
    const savedAmount = await amount.inputValue();
    await amount.fill('125.00');
    await expect(panel.locator('.recipes-result-grid-status')).toHaveText('1 row · Unsaved changes');
    const link = panel.getByRole('link', { name: 'Review run', exact: true });
    const target = (await link.getAttribute('href'))!;
    const runId = target.slice('#logs/'.length).split('/return/')[0]!;
    const previousHash = new URL(page.url()).hash;
    const executeCalls = await page.evaluate(() => window.__app.rpcCallCount('execute'));
    const declinePrompt = new Promise<string>(resolve => page.once('dialog', async dialog => {
      resolve(dialog.message());
      await dialog.dismiss();
    }));
    await link.click();
    expect(await declinePrompt).toBe(surface === 'recipes'
      ? 'You have changes you have not saved. Leave anyway?'
      : 'This pack result has unsaved table changes. Leave Packs anyway?');
    await expect.poll(() => new URL(page.url()).hash).toBe(previousHash);
    await expect(amount).toHaveValue('125.00');
    await expect(panel.locator('.recipes-result-grid-status')).toHaveText('1 row · Unsaved changes');
    expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(executeCalls);
    expect(await page.evaluate(() => window.__app.rpcCallCount('execution.get'))).toBe(0);

    page.once('dialog', dialog => dialog.accept());
    await link.click();
    await expect.poll(() => new URL(page.url()).hash).toBe(target);
    await expect(page.locator('[data-recued-logs-detail]')).toContainText(runId);
    if (surface === 'recipes') {
      await page.getByRole('link', { name: 'Back to Recipe', exact: true }).click();
      await expect(amount).toHaveValue(savedAmount);
      await expect(panel.locator('.recipes-result-grid-status')).not.toContainText('Unsaved changes');
      await expect(link).toBeFocused();
      expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(executeCalls);
    }
  });
}

test('running again replaces the Logs target with the current response anchor', async ({ page }) => {
  const panel = await openResult(page, 'recipes');
  const link = panel.getByRole('link', { name: 'Review run', exact: true });
  await expect(link).toHaveAttribute('href', '#logs/run-autorun-live-1-1/return/recipes/autorun-live-1');
  await run(page, 'recipes');
  await expect(link).toHaveAttribute('href', '#logs/run-autorun-live-1-2/return/recipes/autorun-live-1');
  await link.click();
  await expect(page.locator('[data-recued-logs-detail]')).toContainText('run-autorun-live-1-2');
});
