import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { ATOMIC_SOURCE, ATOMIC_SET, ATOMIC_UNDO, RECORDS_RUN, RECORDS_RUN_UNDO } from './harness/local-change-sets.js';
installFullAppHooks();

test('opens an ordinary run’s Records undo and recovers its decision from the run', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?local_changes=run#logs/${RECORDS_RUN}`);
  await page.getByRole('button', { name: 'Review Records undo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(RECORDS_RUN_UNDO + '$'));
  const review = page.locator('[data-local-change-sets-route]');
  await expect(review.getByRole('heading', { name: 'Undo Records updates from this run', exact: true })).toBeVisible();
  await expect(review).toContainText('Original note a');
  await expect(review).toContainText('Original note b');
  expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(0);
  await review.getByRole('button', { name: 'Say yes and undo them all', exact: true }).click();
  await expect(review).toContainText('All 2 changes were undone.');
  await review.getByRole('link', { name: 'Back to run', exact: true }).click();
  await page.getByRole('link', { name: 'View Records undo', exact: true }).click();
  await expect(review).toContainText('All 2 changes were undone.');
  expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(1);
});

for (const width of [280,1280]) {
  test(`a pending run becomes an atomic review without approval at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?preapproval=1&local_changes=1#approvals/preapproval/${ATOMIC_SOURCE}`);
    const prepare = page.getByRole('button',{ name: 'Make these changes now, together…',exact: true });
    await prepare.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(ATOMIC_SET + '$'));
    const host = page.locator('[data-local-change-sets-route]');
    await expect(host).toContainText('Original assistant');
    await expect(host).toContainText('Original note'); await expect(host).toContainText('Original meeting');
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).focus(); await page.keyboard.press('Enter');
    await expect(host).toContainText('All 2 changes were made.');
    // Each confirmed change in the owner's words; its receipt stays out of the sentence.
    const confirmed = host.locator('[data-local-change-receipts] [data-local-mutation-receipt^="lmr_30000000"]');
    await expect(confirmed).toHaveText(['Record changed', 'Calendar event changed']);
    await expect(host.locator('[data-local-change-receipts]')).not.toContainText('lmr_');
    await expect(host.getByRole('status')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
  test(`grouped undo needs a separate explicit decision at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).click();
    await host.getByRole('button',{ name: 'Undo them all…',exact: true }).click();
    await expect(page).toHaveURL(new RegExp(ATOMIC_UNDO + '$'));
    await expect(host).toContainText('Undo changes made together'); await expect(host).toContainText('Original note');
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(1);
    await host.getByRole('button',{ name: 'Say yes and undo them all',exact: true }).click();
    await expect(host).toContainText('All 2 changes were undone.');
    await expect(host.locator('[data-local-change-receipts] [data-local-mutation-receipt^="lmr_40000000"]'))
      .toHaveText(['Record changed', 'Calendar event changed']);
    await page.reload(); await expect(host).toContainText('All 2 changes were undone.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(0);
  });
  test(`a lost response recovers by reading after reload at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct&atomic=lost#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).click();
    await expect(host).toContainText('The decision response was lost.');
    await host.getByRole('button',{ name: 'Check result',exact: true }).click();
    await expect(host).toContainText('All 2 changes were made.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(1);
    await page.reload(); await expect(host).toContainText('All 2 changes were made.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(0);
  });
  test(`declining preserves the unchanged set at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Decline',exact: true }).click();
    await expect(host).toContainText('You declined. Nothing was changed.');
    await expect(host.locator('[data-local-change-receipts]')).toHaveCount(0);
  });
  test(`a late conflict has no partial confirmation at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct&atomic=conflict#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).click();
    await expect(host).toContainText('One of these things was changed meanwhile.');
    await host.getByRole('button',{ name: 'Check result',exact: true }).click();
    await expect(host).toContainText('so none of them was made'); await expect(host.locator('[data-local-change-receipts]')).toHaveCount(0);
  });
  test(`an unknown outcome never resends the decision at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct&atomic=unknown#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).click();
    await expect(host).toContainText('Recued cannot tell whether the changes were made.');
    await host.getByRole('button',{ name: 'Check result',exact: true }).click();
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(1);
    await expect(host.getByRole('button',{ name: 'Say yes and make them all',exact: true })).toHaveCount(0);
  });
  test(`an undelivered decision needs another human action at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct&atomic=not_received#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await host.getByRole('button',{ name: 'Say yes and make them all',exact: true }).click();
    await expect(host).toContainText('The decision request was not delivered.');
    await host.getByRole('button',{ name: 'Check result',exact: true }).click();
    await expect(host).toContainText('Your answer was not saved.');
    await expect(host.getByRole('button',{ name: 'Say yes and make them all',exact: true })).toBeEnabled();
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(1);
  });
  test(`expired reviews cannot approve at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 850 });
    await page.goto(HARNESS_URL + `?local_changes=direct&atomic=expired#approvals/local-changes/${ATOMIC_SET}`);
    const host = page.locator('[data-local-change-sets-route]');
    await expect(host).toContainText('The time to decide has passed.');
    await expect(host.getByRole('button',{ name: 'Say yes and make them all',exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('local_changes.decide'))).toBe(0);
  });
}
