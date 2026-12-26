import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('Memory exclusions reconcile a lost place reply, keep unrelated drafts and confirm the named removal', async ({ page }) => {
  // The full-app fixture commits the write before this transport override drops its reply.
  await page.addInitScript(() => {
    const fixture = (method: string, args: { action?: string }) => {
      if (method === 'yours.change' && args.action === 'place.exclude') return { error: { code: 'timeout', message: 'Lost reply' } };
    };
    Object.assign(window, { __connectionsFixture: fixture });
  });
  await page.goto(`${HARNESS_URL}?yours=demo#yours/episodes/settings/exclusions`);
  const settings = page.locator('[data-recued-yours]');
  const kind = settings.getByLabel('Exclude', { exact: true });
  await expect(kind).toBeFocused();
  await kind.selectOption('place');
  await expect(settings.getByLabel('Person to exclude')).toBeHidden();
  await expect(settings.getByLabel('Block from')).toBeHidden();
  await settings.getByLabel('Place to exclude').fill('Old Hall');
  await settings.locator('summary').filter({ hasText: 'Place names' }).click();
  await settings.getByLabel('Place name', { exact: true }).fill('Harbor Hall');
  await settings.getByLabel('Other names (comma-separated)').fill('Old Hall');
  await settings.getByRole('button', { name: 'Save place names' }).click();
  await expect(settings.getByLabel('Place to exclude')).toHaveValue('Old Hall');
  await expect(settings.getByText(/Excludes Harbor Hall/)).toBeVisible();
  await settings.getByRole('button', { name: 'Save exclusion' }).click();
  const heading = settings.getByRole('heading', { name: 'Place: Harbor Hall' });
  await expect(heading).toBeFocused();
  await expect(settings.getByText('Exclusion confirmed in your saved settings.')).toBeVisible();
  const remove = settings.getByRole('button', { name: 'Remove exclusion' });
  const dialog = page.waitForEvent('dialog');
  const clicked = remove.click();
  const prompt = await dialog;
  const text = prompt.message();
  await prompt.dismiss(); await clicked;
  expect(text).toContain('Place: Harbor Hall');
  await expect(heading).toBeVisible();
  page.once('dialog', d => d.accept()); await remove.click();
  await expect(heading).toHaveCount(0);
  await expect(settings.getByRole('button', { name: 'Add exclusion' })).toBeFocused();
});

test('Last time keeps an empty custom minimum unsaved and distinguishes zero from accepting the measured fraction', async ({ page }) => {
  await page.addInitScript(() => {
    const minima: number[] = [];
    const fixture = (method: string, args: { action?: string; minimum_rate: number }) => {
      if (method === 'yours.change' && args.action === 'recall.class') minima.push(args.minimum_rate);
    };
    Object.assign(window, { __connectionsFixture: fixture, minima });
  });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_last_time_ready=1#yours/episodes/settings`);
  const settings = page.locator('[data-recued-yours]');
  await settings.locator('summary').filter({ hasText: 'Last time in your overview' }).click();
  const minimum = settings.getByLabel('Minimum rate (%)');
  const save = settings.getByRole('button', { name: 'Save minimum' });
  const writes = () => page.evaluate(() => (window as Window & { minima?: number[] }).minima);
  await minimum.fill('10'); await minimum.clear(); await save.click();
  await expect(minimum).toBeFocused();
  await expect(settings.getByText(/Enter 0 to allow/)).toBeVisible();
  await expect(settings.getByText(/Minimum 80%/)).toBeVisible();
  expect(await writes()).toEqual([]);
  await minimum.fill('0'); await save.click();
  await expect(settings.getByText(/Minimum 0%/)).toBeVisible();
  await settings.getByRole('button', { name: 'Accept this rate' }).click();
  await expect(settings.getByText(/Minimum .*measured rate/)).toBeVisible();
  expect(await writes()).toEqual([0, 5 / 6]);
});
