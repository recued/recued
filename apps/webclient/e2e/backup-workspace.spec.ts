import { expect, test, type Page } from '@playwright/test';
import type { ArchiveBackupHealthStatus, ArchiveRemoteBackup } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { restoreReadinessFixture } from './harness/restore-readiness-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 620 } });

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh backup status' });
const key = (page: Page) => page.locator('[data-recued-archive-backup-mnemonic]');
const storage = (page: Page) => page.locator('[data-backup-disclosure="manual-storage"] summary');
const cover = (page: Page) => key(page).evaluate((box) => getComputedStyle(box).getPropertyValue('-webkit-text-security'));

const open = async (page: Page) => {
  const { backups } = restoreReadinessFixture('copies', 'server.archive.backups') as { backups: ArchiveRemoteBackup[] };
  const health = restoreReadinessFixture('ready', 'server.archive.health.get') as ArchiveBackupHealthStatus;
  const now = Date.now(), created = now - 48 * 3600_000;
  const copy = { ...backups[0]!, created_at: created, verified_at: created + 10_000 };
  await page.addInitScript(({ copy, health, now }) => {
    let failHistory = false;
    Object.assign(window, {
      failBackupHistory: (fail: boolean) => { failHistory = fail; },
      __connectionsFixture: async (method: string) => {
        if (method === 'server.archive.backups') return failHistory ? { error: { code: 'UNAVAILABLE', message: 'Offline' } }
          : { result: { backups: [copy] } };
        if (method === 'server.archive.health.get') return { result: { ...health,
          backup: { state: 'due', created_at: copy.created_at, operation_id: copy.operation_id, due_at: now - 12 * 3600_000 } } };
        if (method === 'server.archive.backup.retrieve') return { result: { staged_name: 'recued-upload-' + '1'.repeat(32) + '.recued.archive' } };
        return undefined;
      },
    });
  }, { copy, health, now });
  await page.goto(HARNESS_URL + '?backup_watchdog_drill=ready&settle_reads=1#settings/backup');
  await page.waitForFunction(() => window.__app?.ready);
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('[data-backup-latest]')).toContainText('Latest verified copy');
};

test('an overdue backup leads to the affected evidence, and a failed refresh withdraws the verified-copy claim', async ({ page }) => {
  await open(page);
  const review = page.getByRole('button', { name: 'Review backup checks' });
  await expect(review).toBeInViewport();
  await review.click();
  const issue = page.locator('[data-backup-health-backup]');
  await expect(issue).toBeFocused(); await expect(issue).toBeInViewport();
  await expect(issue).toContainText('Backup overdue');
  await expect(tab(page, 'Health & checks')).toHaveAttribute('aria-selected', 'true');
  for (const fail of [true, false]) {
    await page.evaluate(fail => (window as Window & { failBackupHistory?: (fail: boolean) => void }).failBackupHistory!(fail), fail);
    await refresh(page).press('Enter');
    await expect(page.locator('[data-backup-latest]')).toContainText(fail ? 'unconfirmed' : 'Latest verified copy');
    await expect(refresh(page)).toBeFocused();
    await expect(review).toBeVisible();
  }
  for (const method of ['server.archive.health.save', 'server.archive.backup.check', 'server.archive.drill.start']) {
    expect(await page.evaluate(method => window.__app.rpcCallCount(method), method)).toBe(0);
  }
});

test('manual storage stays with the key and retention draft through search, Back and refresh', async ({ page, browserName }) => {
  await open(page);
  await page.locator('[data-recued-archive-backup-start]').click();
  await key(page).fill('unsubmitted draft');
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(page.getByRole('button', { name: 'Show the key', exact: true })).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(storage(page)).toBeFocused(); await page.keyboard.press('Enter');
  await page.locator('[data-remote-backup-destination]').selectOption('fixture-storage');
  await page.locator('[data-remote-backup-keep]').fill('3');
  await storage(page).click();
  const search = page.getByRole('searchbox', { name: 'Find a setting' });
  await search.fill('saved copies'); await search.press('Enter');
  await expect(tab(page, 'Saved copies')).toHaveAttribute('aria-selected', 'true');
  await refresh(page).click(); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  await page.goBack();
  await expect(key(page)).toBeVisible(); await expect(key(page)).toHaveValue('unsubmitted draft');
  await expect(storage(page)).toContainText('fixture-storage'); await expect(storage(page)).toContainText('Keep 3');
  expect(await page.evaluate(() => window.__app.rpcCallCount('server.archive.export'))).toBe(0);
  await page.goForward(); await expect(tab(page, 'Saved copies')).toHaveAttribute('aria-selected', 'true');
  await page.reload(); await expect(page.locator('[data-remote-backup-restore]')).toBeVisible();
});

test('opening a staged copy respects an unfinished backup and transfers focus only after cancellation', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-archive-backup-start]').click();
  await key(page).fill('unsubmitted draft');
  await tab(page, 'Saved copies').click();
  const prepare = page.locator('[data-remote-backup-restore]');
  await prepare.click(); await expect(prepare).toHaveText('Open restore preview');
  await prepare.click();
  await expect(page.locator('[data-remote-backup-preview-status]')).toContainText('Finish or cancel');
  await tab(page, 'Back up & restore').click();
  await expect(key(page)).toHaveValue('unsubmitted draft');
  await page.locator('[data-recued-archive-backup-cancel]').click();
  await tab(page, 'Saved copies').click(); await prepare.click();
  await expect(page.locator('[data-recued-archive-restore-mnemonic]')).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('server.archive.backup.retrieve'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('server.archive.import'))).toBe(0);
});

// Secret on screen: the typed key stays the box's value, but the box paints discs until Show,
// focused or not (a focused box would paint the whole key).
test('the recovery-key box paints discs until Show, and Show and Hide keep the keyboard', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-archive-backup-start]').click();
  expect(await cover(page)).toBe('none');
  await key(page).fill('unsubmitted draft');
  await expect(key(page)).toBeFocused();
  expect(await cover(page)).toBe('disc');
  await page.getByRole('button', { name: 'Show the key', exact: true }).click();
  const hide = page.getByRole('button', { name: 'Hide the key', exact: true });
  await expect(hide).toBeFocused();
  expect(await cover(page)).toBe('none');
  await expect(key(page)).toHaveValue('unsubmitted draft');
  await hide.press('Enter');
  await expect(page.getByRole('button', { name: 'Show the key', exact: true })).toBeFocused();
  expect(await cover(page)).toBe('disc');
});

