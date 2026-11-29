import { expect, test, type Page } from '@playwright/test';

const chooseSource = async (page: Page, scenario = '') => {
  await page.goto(`/yours-writer-setup-harness.html${scenario ? `?scenario=${scenario}` : ''}`);
  await page.getByRole('button', { name: 'Automatic updates', exact: true }).click();
  await page.getByLabel('Home Assistant connection', { exact: true }).selectOption('house');
  await page.getByLabel('Device or sensor', { exact: true }).selectOption('sensor.hall_alarm_battery');
  await page.getByLabel('Unavailable', { exact: true }).uncheck();
};
const open = async (page: Page, scenario = '') => {
  await chooseSource(page, scenario);
  await page.getByRole('button', { name: 'Review setup', exact: true }).click();
};
const changes = (page: Page) => page.evaluate(() => window.__writerSetup.state.changes);

test('Yours keeps the automatic source and approval scope through resize, then controls the same automation', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const viewports = [{ width: 390, height: 844 }, desktop];
  await page.setViewportSize(desktop);
  await chooseSource(page);
  const setup = page.locator('[data-yours-writer-setup]');
  const connection = setup.getByLabel('Home Assistant connection', { exact: true });
  const device = setup.getByLabel('Device or sensor', { exact: true });
  const frequency = setup.getByLabel('Check frequency', { exact: true });
  await frequency.selectOption('30');
  await setup.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(frequency).toBeEnabled();
  await frequency.focus();
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expect(frequency).toBeFocused();
    await expect(frequency).toHaveValue('30');
    await expect(connection).toHaveValue('house');
    await expect(device).toHaveValue('sensor.hall_alarm_battery');
    await expect(setup.getByLabel('Battery', { exact: true })).toBeChecked();
    await expect(setup.getByLabel('Unavailable', { exact: true })).not.toBeChecked();
  }

  expect(await changes(page)).toEqual([]);
  await setup.getByRole('button', { name: 'Review setup', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Review automatic updates', exact: true })).toBeVisible();
  await expect(page.getByLabel('Source type', { exact: true })).toHaveCount(0);
  const review = setup.locator('[data-writer-review]');
  const approve = review.getByRole('button', { name: 'Approve and start updates', exact: true });
  await expect(review).toBeFocused();
  await approve.focus();
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expect(approve).toBeFocused();
    await expect(review).toContainText('Hall alarm battery');
    await expect(review).toContainText('84%');
    await expect(review.getByText('Battery', { exact: true })).toBeVisible();
    await expect(review.getByText('Every 30 minutes', { exact: true })).toBeVisible();
  }
  expect(await changes(page)).toEqual([]);
  await approve.press('Enter');
  const status = page.locator('[data-writer-setup]');
  await expect(page.getByRole('heading', { name: 'Automatic updates', exact: true })).toBeVisible();
  await expect(status).toContainText('Scheduled');
  await expect(status).toContainText('Kept your manual entry');
  await expect(status).toContainText('Last accepted:');
  const receipt = status.locator('[data-writer-receipt]'); await receipt.locator('summary').click();
  await expect(receipt).toContainText('Submitted'); await expect(receipt).toContainText('Observed');
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click(); await expect(receipt).toHaveJSProperty('open', true);
  const submitted = (await changes(page))[0]!;
  expect(submitted.action).toBe('configure');
  if (submitted.action !== 'configure') throw new Error('Expected explicit configuration approval');
  expect(submitted.review.selection).toMatchObject({
    asset_id: 'hall-alarm', connection: { name: 'house' }, source_id: 'sensor.hall_alarm_battery',
    fields: ['readings.battery'], interval_minutes: 30,
  });
  await page.getByRole('button', { name: 'Run now', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(status).toContainText('Paused');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(status).toContainText('Scheduled');
  expect((await changes(page)).map(input => input.action)).toEqual(['configure', 'run', 'pause', 'resume']);
  expect(await page.evaluate(() => window.__writerSetup.state.writes)).toBe(1);
});

test('a lost approval response retains the same request for a safe retry', async ({ page }) => {
  await open(page, 'lost');
  await page.getByRole('button', { name: 'Approve and start updates', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('reply was lost');
  await page.getByRole('button', { name: 'Approve and start updates', exact: true }).click();
  await expect(page.locator('[data-writer-setup]')).toContainText('Scheduled');
  const calls = await changes(page);
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(await page.evaluate(() => window.__writerSetup.state.writes)).toBe(1);
});

test('a preview completing after navigation creates no automation or detached review', async ({ page }) => {
  await open(page, 'delayed');
  await page.getByRole('button', { name: 'Leave Yours', exact: true }).click();
  await page.evaluate(() => window.__writerSetup.releasePreview());
  await expect(page.locator('[data-recued-yours]')).toHaveCount(0);
  expect(await changes(page)).toEqual([]);
});

test('a replaced connection can be selected again without reopening Yours or adopting it silently', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Back to source selection', exact: true }).click();
  await page.evaluate(() => window.__writerSetup.replaceConnection());
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.getByLabel('Home Assistant connection', { exact: true })).toHaveValue('');
  await expect(page.getByRole('alert')).toContainText('connection changed');
  await page.getByLabel('Home Assistant connection', { exact: true }).selectOption('house');
  await page.getByLabel('Device or sensor', { exact: true }).selectOption('sensor.hall_alarm_battery');
  await page.getByRole('button', { name: 'Review setup', exact: true }).click();
  await expect(page.locator('[data-writer-review]')).toContainText('Replacement home');
  expect(await changes(page)).toEqual([]);
});

test('refresh recovers a saved edit after a lost reply and clears the already-saved review', async ({ page }) => {
  await open(page, 'lost-update');
  await page.getByRole('button', { name: 'Approve and start updates', exact: true }).click();
  await expect(page.locator('[data-writer-setup]')).toContainText('Scheduled');
  await page.getByRole('button', { name: 'Review setup', exact: true }).click();
  await page.locator('form').getByRole('button', { name: 'Review setup', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.locator('[data-writer-review]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Back to source selection', exact: true }).click();
  await page.getByLabel('Check frequency', { exact: true }).selectOption('30');
  await page.locator('form').getByRole('button', { name: 'Review setup', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and start updates', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('reply was lost');
  await page.getByRole('button', { name: 'Refresh status', exact: true }).click();
  await expect(page.locator('[data-writer-review]')).toHaveCount(0);
  await expect(page.locator('[data-writer-setup]')).toContainText('Every 30 minutes');
  expect(await page.evaluate(() => window.__writerSetup.state.writes)).toBe(2);
});
