import { expect, test, type Page } from '@playwright/test';
import type { YoursCommand } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const catalog = async (page: Page) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets/classes`);
  const route = page.locator('[data-recued-yours]');
  const form = route.locator('[data-yours-editor]');
  const row = (name: string) => route.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const click = (name: string) => form.getByRole('button', { name, exact: true }).click();
  const writes = () => page.evaluate(() => window.__assetRuleWrites.filter(r => r.action === 'class.save'));
  return { route, form, row, click, writes };
};

test('A title edit keeps the new reminder time and opens the saved class from a filtered catalog', async ({ page }) => {
  const { route, form, row, click, writes } = await catalog(page);
  const search = route.getByRole('searchbox', { name: 'Search classes' });
  await search.fill('Renew');
  await route.getByLabel('Source', { exact: true }).selectOption('builtin');
  const copy = row('Passport · v1').getByRole('button', { name: 'Make my own copy' });
  await copy.click();
  await click('Cancel');
  await expect(copy).toBeFocused();
  await expect(search).toHaveValue('Renew');
  await copy.click();
  const id = await form.getByLabel('Class id', { exact: true }).inputValue();
  await form.getByLabel('Name', { exact: true }).fill('Work permit');
  await form.getByLabel('Renew: remind before', { exact: true }).fill('2 weeks');
  await click('Edit preset rule');
  await expect(form.getByLabel(/^Remind before/)).toHaveValue('2 weeks');
  await form.getByLabel('Title', { exact: true }).fill('Review permit');
  await click('Keep rule in draft');
  await expect(form.getByLabel('Review permit: remind before')).toHaveValue('2 weeks');
  await click('Save');
  const saved = row('Work permit · v1');
  await expect(saved.getByRole('button', { name: 'Edit class' })).toBeFocused();
  expect(await writes()).toMatchObject([{ create: true, preset: { id, rules: [
    { title: 'Review permit', schedule: { before: [{ amount: 2, unit: 'weeks' }] } },
  ] } }]);
  await saved.getByRole('link', { name: 'Create asset' }).click();
  await expect(form.locator('[name="class"]')).toHaveValue(id);
});

test('Checking a lost class save preserves later edits until a separate save of the same class', async ({ page }) => {
  const { route, form, row, click, writes } = await catalog(page);
  await route.getByRole('button', { name: 'Create class', exact: true }).click();
  const id = await form.getByLabel('Class id', { exact: true }).inputValue();
  const name = form.getByLabel('Name', { exact: true });
  await name.fill('First draft');
  await page.evaluate(() => {
    // The harness stores the class before handing off the reply.
    const fixture = async (method: string, args: YoursCommand) => {
      if (method === 'yours.change' && args.action === 'class.save' && args.create) {
        return { error: { code: 'timeout', message: 'Response timed out' } };
      }
    };
    Object.assign(window, { __connectionsFixture: fixture });
  });
  await click('Save');
  await expect(form.getByText('Save unconfirmed')).toBeVisible();
  await name.fill('Later changes');
  await click('Check save');
  await click('Review later changes');
  await expect(name).toHaveValue('Later changes');
  const [first] = await writes();
  expect(first).toMatchObject({ create: true, preset: { id, name: 'First draft' }, request_id: expect.any(String) });
  await click('Save');
  await expect(row('Later changes · v2')).toBeVisible();
  expect(await writes()).toMatchObject([first, { create: false, preset: { id, version: 1,
    owner_revision: first.request_id, name: 'Later changes' } }]);
});
