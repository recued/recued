import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const firstVisit = HARNESS_URL + '?journey=multi-tab-pair&packs=installed&recipes=installed';
const pairLink = firstVisit + '&code=PAIR5678&recued_pair_resume=same-origin';
const pack = '#packs/marketing-audience-growth';
const recipe = '#recipes/install/find-audience-questions';
const selection = (page: Page) => page.getByRole('region', { name: 'Marketplace selection' });
const saved = (page: Page) => page.evaluate(() => sessionStorage.getItem('recued.marketplace.choice'));

const pair = async (page: Page, freshServer = false) => {
  const form = page.getByRole('form', { name: 'Pair this browser' });
  let words = `${Array(23).fill('abandon').join(' ')} art`;
  if (freshServer) {
    await form.getByRole('button', { name: 'Create a recovery key', exact: true }).click();
    await form.getByRole('button', { name: 'Generate a new recovery key' }).click();
    await form.getByRole('button', { name: 'Show the words', exact: true }).click();
    words = (await form.locator('.rx-recovery-word-readonly span').allTextContents()).join(' ');
    await form.getByRole('button', { name: "I've written it down — continue" }).click();
    await expect(selection(page)).toContainText('Marketing & Audience Growth');
  }
  await form.locator('#webclient-pair-code-input-recovery-0').fill(words);
  await form.getByRole('button', { name: 'Pair this browser' }).click();
  await expect(form).toHaveCount(0);
};

const noWrites = async (page: Page) => {
  for (const method of ['packs.install', 'recipe.installBySlug', 'collection.connection.grantOperationGroup', 'execute']) {
    expect(await page.evaluate(name => window.__app.rpcCallCount(name), method), method).toBe(0);
  }
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const slug = 'marketing-audience-growth';
    const recipes = [{ slug: 'find-audience-questions', version: 1 }];
    window.__connectionsFixture = async (method, args) => {
      if (method === 'packs.list') return { result: { packs: [], installed_versions: [] } };
      if (method === 'packs.resolveBySlug' && (args as { slug: string }).slug === slug) return { result: {
        manifest: {
          manifest_version: 1, slug, publisher: 'recued-core', version: 1,
          name: 'Marketing & Audience Growth', description: 'Review conversations.',
          pack_kind: 'recipe_pack', service_kind: 'workflow', tags: [],
          requires: ['install_bulk_pack'], recipes,
          contents: recipes.map(item => ({ type: 'recipe', ...item })),
        },
        manifest_review_hash: 'a'.repeat(64),
      } };
      if (method === 'packs.install_preview') return { result: { resolved: true, hidden_count: 0, will_enable: [] } };
      return undefined;
    };
  });
});

const reviewPack = async (page: Page) => {
  await expect(page).toHaveURL(/#packs\/marketing-audience-growth$/);
  const open = page.locator('[data-recued-packs-row-install="marketing-audience-growth"]');
  await open.click();
  const review = page.getByRole('region', { name: 'Install Marketing & Audience Growth?' });
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(review).toHaveCount(0);
  await noWrites(page);
};

test('an already paired browser goes straight to the chosen pack and its normal review', async ({ page }) => {
  await page.goto(HARNESS_URL + '?packs=installed' + pack);
  await reviewPack(page);
  await expect(selection(page)).toHaveCount(0);
  expect(await saved(page)).toBeNull();
});

test('setup keeps the exact pack when the CLI link replaces this tab', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await context.route('https://recued.com/get-started**', route => route.fulfill({
    contentType: 'text/html', body: '<h1>Set up your server</h1>',
  }));
  await page.goto(firstVisit + '&example=private&url=https://elsewhere.example' + pack);
  const card = selection(page);
  await expect(card).toContainText('Marketing & Audience Growth');
  const original = JSON.parse((await saved(page))!);
  expect(original).toEqual({ kind: 'pack', slug: 'marketing-audience-growth', expiresAt: expect.any(Number) });
  const opened = context.waitForEvent('page');
  await card.getByRole('link', { name: 'Set up a server' }).press('Enter');
  const guide = await opened;
  await expect(guide).toHaveURL('https://recued.com/get-started');
  expect(await guide.evaluate(() => document.referrer)).toBe('');
  await guide.close();
  await page.goto(pairLink);
  await expect(card).toContainText('Marketing & Audience Growth');
  expect(JSON.parse((await saved(page))!)).toEqual(original);
  await pair(page, true);
  await reviewPack(page);
  await expect(page).not.toHaveURL(/code=|recued_pair_resume/);
  expect(await saved(page)).toBeNull();
});

test('pairing in another tab returns the original tab to its own selection', async ({ page, context }) => {
  await page.goto(firstVisit + pack);
  await expect(selection(page)).toContainText('Marketing & Audience Growth');
  const sibling = await context.newPage();
  await sibling.goto(pairLink + '#connections');
  await expect(sibling.getByRole('form', { name: 'Pair this browser' })).toBeVisible();
  await expect(selection(sibling)).toHaveCount(0);
  await pair(sibling);
  await sibling.waitForFunction(() => window.__app.activeRoute() === 'connections');
  await page.bringToFront();
  await reviewPack(page);
  expect(await saved(page)).toBeNull();
  expect(await page.evaluate(() => window.__app.pairSubmitCount?.())).toBe(0);
  await sibling.close();
});

test('a standalone recipe with nothing else to install still waits for confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(pairLink + recipe);
  await expect(selection(page)).toContainText('find-audience-questions');
  await expect(selection(page).getByRole('button', { name: 'Clear selection' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('form', { name: 'Pair this browser' })).toBeVisible();
  // The recovery harness handles pairing in window.fetch and rejects all other requests.
  await page.evaluate(() => {
    const pairFetch = window.fetch;
    const row = {
      recipe_id: 'find-audience-questions', name: 'Find audience questions', version: 1,
      description: 'Collect public questions.', publisher_id: 'recued-core', depends_on: [],
    };
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin !== 'https://recued.com') return pairFetch(input, init);
      if (url.pathname === '/catalog/recipes.json') return Response.json([row]);
      if (url.pathname === '/catalog/search') return Response.json({
        rows: [row], total: 1, page: 1, totalPages: 1, facets: {},
      });
      return Response.json(url.pathname.endsWith('/versions') ? { versions: {} } : []);
    };
  });
  await pair(page);
  const review = page.getByRole('dialog', { name: 'Install Find audience questions' });
  await expect(review).toBeVisible();
  await expect(page).not.toHaveURL(/code=|recued_pair_resume/);
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  await noWrites(page);
});

test('clearing the choice leaves the pairing form and code usable', async ({ page }) => {
  await page.goto(pairLink + pack);
  await selection(page).getByRole('button', { name: 'Clear selection' }).click();
  await expect(selection(page)).toContainText('Selection cleared');
  expect(await saved(page)).toBeNull();
  await pair(page);
  await page.waitForFunction(() => window.__app.activeRoute() === 'packs');
  await expect(page).toHaveURL(/#packs$/);
  expect(await page.evaluate(() => window.__app.rpcCallCount('packs.resolveBySlug'))).toBe(0);
  await noWrites(page);
});

test('a selection expires while setup is open and cannot be revived by a pairing link', async ({ page }) => {
  await page.clock.install();
  await page.goto(firstVisit + pack);
  await expect(selection(page)).toContainText('Marketing & Audience Growth');
  await page.clock.fastForward('31:00');
  await expect(selection(page)).toContainText('selection expired');
  expect(await saved(page)).toBeNull();
  await page.goto(pairLink);
  await expect(page.getByRole('form', { name: 'Pair this browser' })).toBeVisible();
  await expect(selection(page)).toHaveCount(0);
  await expect(page).toHaveURL(pairLink);
});
