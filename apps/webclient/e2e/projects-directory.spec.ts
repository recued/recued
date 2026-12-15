import { expect, test, type Locator } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installProjectDirectoryFixture } from './helpers/project-directory-fixture.js';

installFullAppHooks();
test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });

const position = (row: Locator) => row.evaluate(node => {
  let host = node.parentElement;
  while (host && !(host.scrollHeight > host.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(host).overflowY))) {
    host = host.parentElement;
  }
  return { rowTop: Math.round(node.getBoundingClientRect().top), scrollTop: Math.round((host ?? document.scrollingElement)?.scrollTop ?? 0) };
});

for (const layout of [{ name: 'desktop', width: 1280, touch: false }, { name: 'phone', width: 390, touch: true }]) {
  test.describe(layout.name, () => {
    test.use({ viewport: { width: layout.width, height: 620 }, isMobile: layout.touch, hasTouch: layout.touch });

    test('shows held projects and their target dates and restores the filtered directory from both Back paths', async ({ page }, info) => {
      await installProjectDirectoryFixture(page);
      await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1&connection=source-answer#data/project');
      const activate = (button: Locator) => layout.touch ? button.tap() : button.press('Enter');
      const rows = page.locator('.work-entity-list-row-button[data-kind="project"]');
      const search = page.getByRole('searchbox', { name: 'Search projects', exact: true });
      const filters = page.getByRole('button', { name: 'Project filters', exact: true });
      const source = page.locator('select[data-action="select-source"]');
      const sphere = page.locator('select[data-data-sphere]');
      const backToProjects = page.getByRole('button', { name: 'Back to projects', exact: true });

      await expect(rows).toHaveCount(12);
      const held = rows.filter({ hasText: 'Client portal rollout' });
      await expect(held.getByText('On hold', { exact: true })).toBeVisible();
      await expect(held.locator('time')).toHaveText('12/15/2026');
      await expect(rows.filter({ hasText: 'Client onboarding refresh' }).getByText('No target date')).toBeVisible();
      await expect(filters).toHaveAttribute('aria-expanded', 'false');
      await expect(source).toBeHidden();
      await page.screenshot({ path: info.outputPath('projects.png') });
      await activate(held);
      const heldOverview = page.locator('[data-project-overview="project-0"]');
      await expect(heldOverview.getByText('On hold', { exact: true })).toBeVisible();
      await expect(heldOverview.getByText('Target 12/15/2026', { exact: true })).toBeVisible();
      await activate(backToProjects);

      await activate(filters);
      await source.selectOption('recued.project');
      await expect(rows).toHaveCount(9);
      await sphere.selectOption('professional');
      await search.fill('client');
      await expect(rows).toHaveCount(7);
      await sphere.press('Escape');
      await expect(filters).toBeFocused();
      await expect(filters).toHaveAccessibleDescription(/Recued · Work \(loaded records\)/);

      const opener = rows.filter({ hasText: 'Client account review' });
      await opener.scrollIntoViewIfNeeded();
      await expect(opener).toBeInViewport({ ratio: 1 });
      const start = await position(opener);
      expect(start.scrollTop).toBeGreaterThan(0);
      for (const close of [
        () => activate(backToProjects),
        () => page.goBack(),
      ]) {
        await activate(opener);
        await expect(page.getByRole('heading', { name: 'Client account review', exact: true })).toBeVisible();
        await expect(page).toHaveURL(/#data\/project\/project-9$/);
        await close();
        await expect(page).toHaveURL(/#data\/project$/);
        await expect(search).toHaveValue('client');
        await expect(source).toHaveValue('recued.project');
        await expect(sphere).toHaveValue('professional');
        await expect(rows).toHaveCount(7);
        await expect(opener).toBeFocused();
        await expect.poll(() => position(opener)).toEqual(start);
      }
    });
  });
}

test('keeps a saved Projects view behind its overview in browser history', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await installProjectDirectoryFixture(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('recued-test-saved-data-views', JSON.stringify([{
      id: 'view_fixture_client_projects', name: 'Client projects', revision: 1,
      created_at: Date.now(), updated_at: Date.now(),
      definition: { tab: 'project', query: 'client', source_id: 'recued.project', booking_lifecycle: 'all' },
    }]));
  });
  await page.goto(HARNESS_URL + '?journey=verification&settle_reads=1&connection=source-answer#views/view_fixture_client_projects');

  const rows = page.locator('.work-entity-list-row-button[data-kind="project"]');
  await expect(rows).toHaveCount(8);
  const opener = rows.filter({ hasText: 'Client account review' });
  await opener.scrollIntoViewIfNeeded();
  const start = await position(opener);
  expect(start.scrollTop).toBeGreaterThan(0);
  await opener.press('Enter');
  await expect(page.getByRole('heading', { name: 'Client account review', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#views\/view_fixture_client_projects$/);
  await expect(page.getByRole('searchbox', { name: 'Search projects' })).toHaveValue('client');
  await expect(page.locator('select[data-action="select-source"]')).toHaveValue('recued.project');
  await expect(opener).toBeFocused();
  await expect.poll(() => position(opener)).toEqual(start);
});
