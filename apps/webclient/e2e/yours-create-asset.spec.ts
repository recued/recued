import { expect, test, type Page } from '@playwright/test';
import type { YoursCommand, YoursReadRequest } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const passport = async (page: Page) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new/passport`);
  const form = page.locator('[data-yours-asset-create]');
  await form.getByLabel('Name', { exact: true }).fill('Spring travel');
  await form.getByLabel('Holder', { exact: true }).selectOption('ana');
  const expiry = form.getByLabel('expires on', { exact: true });
  await expiry.fill('2027-04-17');
  return { form, expiry, click: (name: string) => form.getByRole('button', { name, exact: true }).click() };
};

test('a lost create reply keeps the correction for review and changes only the original passport’s date', async ({ page }) => {
  const { form, expiry, click } = await passport(page);
  await page.evaluate(() => {
    const changes: YoursCommand[] = [];
    // The harness commits the create before this response hook runs.
    const fixture = async (method: string, args: YoursCommand) => {
      if (method !== 'yours.change' || args.action === 'navigation.open') return;
      changes.push(args);
      if (args.action === 'asset.create') return { error: { code: 'timeout', message: 'Response timed out' } };
    };
    Object.assign(window, { __connectionsFixture: fixture, createChanges: changes });
  });
  await click('Save');
  await expect(form.getByText('Save unconfirmed')).toBeVisible();
  await expiry.fill('2027-02-17');
  await click('Check save');
  await expect(form.getByText(/2027-04-17 → 2027-02-17/)).toBeVisible();
  await expiry.fill('2027-02-21');
  await expect(form.getByRole('button', { name: 'Apply corrections' })).toHaveCount(0);
  await click('Check save');
  await expect(form.getByText(/2027-04-17 → 2027-02-21/)).toBeVisible();
  await click('Apply corrections');
  await expect(page.getByRole('heading', { name: 'Spring travel', exact: true })).toBeVisible();
  const changes = await page.evaluate(() => (window as Window & { createChanges?: YoursCommand[] }).createChanges);
  expect(changes).toEqual([
    expect.objectContaining({ action: 'asset.create' }),
    expect.objectContaining({ action: 'asset.edit', id: page.url().split('/').at(-1), patch: { dates: { expires_on: '2027-02-21' } },
      expected_revision: 'fixture-edit', request_id: expect.any(String) }),
  ]);
  await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(page.locator('[data-yours-asset-edit]').getByLabel('expires on', { exact: true })).toHaveValue('2027-02-21');
});

test('an empty check never retries implicitly and an explicit retry reuses the first payload', async ({ page }) => {
  const { form, expiry, click } = await passport(page);
  await page.evaluate(() => {
    const requests: YoursCommand[] = [];
    let checked = false;
    const fixture = async (method: string, args: YoursCommand & YoursReadRequest) => {
      if (method === 'yours.change' && args.action === 'asset.create') {
        requests.push(args);
        if (requests.length === 1) return { error: { code: 'timeout', message: 'No reply' } };
      }
      // A delayed first create can exist by the time the original request is repeated.
      if (method === 'yours.read' && args.asset_id && !checked) {
        checked = true;
        return { result: { assets: [] } };
      }
    };
    Object.assign(window, { __connectionsFixture: fixture, createRequests: requests });
  });
  const requests = () => page.evaluate(() => (window as Window & { createRequests?: YoursCommand[] }).createRequests);
  await click('Save');
  await expect(form.getByText('Save unconfirmed')).toBeVisible();
  await expiry.fill('2027-02-17');
  await click('Check save');
  await expect(form.getByText('No saved asset found yet')).toBeVisible();
  expect(await requests()).toHaveLength(1);
  await click('Retry original save');
  await expect(form.getByText(/2027-04-17 → 2027-02-17/)).toBeVisible();
  const writes = await requests();
  expect(writes).toHaveLength(2);
  expect(writes![1]).toEqual(writes![0]);
  await expect(expiry).toHaveValue('2027-02-17');
});

test('a type change lets the owner cancel or clear hidden details without exposing the identifier', async ({ page }) => {
  const { form, expiry, click } = await passport(page);
  const toggle = form.getByText('More details (optional)', { exact: true });
  const number = form.getByLabel('Document number', { exact: true });
  await toggle.click();
  await number.fill('TEST-742');
  await toggle.click();
  const type = form.getByLabel('Type (optional)', { exact: true });
  await type.selectOption('boiler');
  const review = page.getByRole('dialog', { name: /Change type/ });
  await expect(review).toContainText('Document number');
  await expect(review).not.toContainText('TEST-742');
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(type).toHaveValue('passport');
  await expect(expiry).toHaveValue('2027-04-17');
  await type.selectOption('boiler');
  await review.getByRole('button', { name: 'Clear details' }).click();
  await expect(type).toHaveValue('boiler');
  await expect(form.locator('[data-yours-audience-hint]')).toContainText('reach only you for now');
  await click('Save');
  await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
  const edit = page.locator('[data-yours-asset-edit]');
  await expect(edit.getByLabel('Document number', { exact: true })).toHaveValue('');
  await expect(edit.getByLabel('Holder', { exact: true })).toHaveValue('');
  await expect(edit.getByLabel('expires on', { exact: true })).toHaveCount(0);
});
