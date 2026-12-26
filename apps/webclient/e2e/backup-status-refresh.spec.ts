import { openBackupDisclosure, openBackupCopyDetails } from './helpers/backup-disclosure.js';
import { expect, test, type Page } from '@playwright/test';
import type { ArchiveRemoteBackup } from '@recued/contracts';

type Kind = 'health' | 'integrity';
type RequestKind = Kind | 'watchdog' | 'unattended' | 'history' | 'destinations' | 'save-health' | 'save-integrity' | 'save-watchdog' | 'save-unattended' | 'drills' | 'start-drill' | 'cancel-drill' | 'cleanup-drill' | 'check' | 'retrieve';
type ReplyOutcome = 'success' | 'error' | 'invalid-args' | 'unavailable' | 'mismatch' | 'unconfigured' | 'malformed' | 'applied-error';
const refresh = (page: Page) => page.getByRole('button', { name: 'Refresh backup status', exact: true });
const freshness = (page: Page, kind: Kind) => page.locator(`[data-backup-${kind}-refresh-status]`);
const time = (page: Page, kind: Kind) => page.locator(`[data-backup-${kind}-last-refreshed]`);
const field = (page: Page, kind: Kind) => page.locator(kind === 'health' ? '[data-backup-health-hours]' : '[data-backup-integrity-time]');
const save = (page: Page, kind: Kind) => page.locator(`[data-backup-${kind}-save]`);
const release = (page: Page, kind: RequestKind, index = 0, outcome: ReplyOutcome = 'success') =>
  page.evaluate(({ kind, index, outcome }) => window.__backupStatus.release(kind, index, outcome), { kind, index, outcome });
const count = (page: Page, kind: RequestKind) => page.evaluate(kind => window.__backupStatus.calls.filter(call => call.kind === kind).length, kind);
// These ordering cases deliberately exercise the expanded receipt controls.
const storage = async (page: Page, index = 0) => {
  await release(page, 'destinations', index); await release(page, 'history', index);
  for (const row of await page.locator('[data-remote-backup-id]').all()) await openBackupCopyDetails(row);
};
const open = async (page: Page, ready = true) => {
  await page.goto('/backup-status-refresh-harness.html');
  await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools');
  await storage(page);
  if (ready) {
    await release(page, 'health'); await release(page, 'integrity');
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  }
};
const activate = async (page: Page) => { await refresh(page).focus(); await page.keyboard.press('Enter'); };
const blockedPolicyRetry = async (page: Page, kind: Kind) => {
  const button = save(page, kind); await expect(button).toBeDisabled(); await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox(); expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, { clickCount: 2 });
  await button.dispatchEvent('click'); expect(await count(page, `save-${kind}`)).toBe(1);
};
const readOnly = async (page: Page) => {
  expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  expect(await page.evaluate(() => window.__backupStatus.calls.filter(call => call.kind.startsWith('save-')))).toEqual([]);
};
const DOWNLOAD_HANDOFF_NOTE = 'Backup received. Check your browser’s downloads to confirm it was saved.';
const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; errors.set(page, list); page.on('pageerror', error => list.push(error.message)); });
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });

const recoveryNode = (page: Page, name: string) => page.locator(`[data-drill-${name}]`);
const recoveryRefresh = (page: Page) => page.getByRole('button', { name: 'Refresh recovery receipts', exact: true });
const activateRecoveryRefresh = async (page: Page) => { await recoveryRefresh(page).focus(); await page.keyboard.press('Enter'); };
const openRecovery = async (page: Page, mode: 'empty' | 'running' | 'cleanup' = 'empty') => {
  await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
  await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  await page.goto(`/backup-status-refresh-harness.html?drills=${mode}`);
  await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools');
  await storage(page); await release(page, 'health'); await release(page, 'integrity');
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => window.__backupStatus.holdRecoveryReads());
  await openBackupCopyDetails(page.locator('[data-remote-backup-id]').first());
  await page.locator('[data-remote-backup-drill]').click();
  await expect(recoveryNode(page, 'words')).toBeEnabled();
};
// Pass the held-read indices when a case has already refreshed or started a test.
const updateRecoveryBackup = async (page: Page, update: Partial<ArchiveRemoteBackup> | null, index = 1, drillRead = 0) => {
  await page.evaluate(update => { window.__backupStatus.setRecoveryBackup(update); window.__backupStatus.refresh(); }, update);
  await storage(page, index); await release(page, 'health', index); await release(page, 'integrity', index); await release(page, 'drills', drillRead);
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
};

const monitor = (page: Page, name: string) => page.locator(`[data-backup-watchdog-${name}]`);
const openMonitor = async (page: Page, ready = true) => {
  await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
  await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  await page.goto('/backup-status-refresh-harness.html?watchdog');
  await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools');
  await storage(page); await release(page, 'health'); await release(page, 'integrity');
  if (ready) { await release(page, 'watchdog'); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false'); }
};

const schedule = (page: Page, name: string) => page.locator(`[data-unattended-${name}]`);
const openSchedule = async (page: Page, firstSetup = false) => {
  await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
  await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  await page.goto(`/backup-status-refresh-harness.html?schedule=${firstSetup ? 'first' : 'configured'}`);
  await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools');
  await storage(page); await release(page, 'health'); await release(page, 'integrity');
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => window.__backupStatus.holdScheduleReads());
  await openBackupDisclosure(page, 'schedule');
  if (firstSetup) await schedule(page, 'destination').selectOption('Fixture backup storage');
};

/** What a unit test cannot see on the backup page, at a phone's size (`backup-workspace.spec.ts` opens it at a desktop's): real focus while
 *  replies come late, a box or row that must outlive a refresh, and the page's own timers. The panels' rules (what is saved, when a retry
 *  waits, what each message says) belong in their unit tests (`src/__tests__/*-panel.test.ts`): add a test here only for something no unit
 *  test can catch. */
test.describe('Archive download correlation at 390px', () => {
  const panel = (page: Page) => page.locator('[data-recued-archive-backup-panel]');
  const download = (page: Page) => panel(page).locator('[data-recued-archive-backup-download]');
  const progress = (page: Page) => panel(page).locator('[data-recued-archive-backup-download-progress]');
  const stream = (page: Page) => page.evaluate(() => window.__backupStatus.streamState());
  const bytes = (page: Page, length: number, index = 0) => page.evaluate(({ index, length }) => window.__backupStatus.streamBytes(index, length), { index, length });
  const frame = (page: Page, value: Record<string, unknown>, index = 0) => page.evaluate(({ index, text }) => window.__backupStatus.streamText(index, text), { index, text: JSON.stringify(value) });
  const complete = (page: Page, index = 0) => page.evaluate(index => window.__backupStatus.streamControl(index, 'complete'), index);
  const open = async (page: Page, expiring = false) => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
    await page.goto(`/backup-status-refresh-harness.html?export-download=${expiring ? 'stream-expiring' : 'stream'}&download-bytes=4096`);
    await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools'); await storage(page); await release(page, 'health'); await release(page, 'integrity');
    await expect(panel(page)).toHaveAttribute('data-recued-archive-backup-view', 'export-done');
  };
  const begin = async (page: Page, index = 0) => {
    await download(page).focus(); await page.keyboard.press('Enter'); await expect.poll(async () => (await stream(page)).sockets[index]?.starts).toBe(1);
    await expect(download(page)).toHaveAttribute('aria-busy', 'true');
  };
  const noBackup = async (page: Page, downloads = 1) => {
    const state = await page.evaluate(() => window.__backupStatus.manualState());
    expect(state.exports).toEqual([]); expect(state.statusCalls).toBe(1); expect(state.importCalls).toBe(0); expect(state.downloadCalls).toBe(downloads);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };

  test('handles only the allowed error without an ID and retries only on an explicit action', async ({ page }) => {
    await open(page); await begin(page);
    for (const value of [{ reason: 'not_found' }, { reason: 'bad_request', req_id: 42 }, { reason: 'bad_request', req_id: null }, { reason: 'bad_request', req_id: '' }]) {
      await frame(page, { type: 'download_error', ...value }); await expect(download(page)).toHaveAttribute('aria-busy', 'true');
    }
    expect((await stream(page)).sockets[0]!.closes).toBe(0); await expect(progress(page)).toHaveText('0 B of 4 KB received · 0%');
    await frame(page, { type: 'download_error', reason: 'bad_request' }); await expect(panel(page)).toContainText('Your server said no to the download.');
    await expect(progress(page)).toBeHidden(); await expect(download(page)).toBeFocused(); expect((await stream(page)).savedBytes).toEqual([]); await noBackup(page);
    await begin(page, 1); await bytes(page, 4096, 1); await complete(page, 1); await expect(panel(page)).toContainText(DOWNLOAD_HANDOFF_NOTE);
    expect((await stream(page)).savedBytes).toEqual([4096]); await noBackup(page, 2);
  });

  test('does not let unrelated terminal traffic extend the byte inactivity deadline', async ({ page }) => {
    await open(page); await begin(page); await page.clock.runFor(150_000);
    await frame(page, { type: 'download_complete', req_id: 'another-request', size_bytes: 0 });
    await frame(page, { type: 'download_error', req_id: 'another-request', reason: 'read_error' });
    await frame(page, { type: 'download_error', reason: 'not_found' }); await page.clock.runFor(149_999);
    await expect(download(page)).toHaveAttribute('aria-busy', 'true'); await page.clock.runFor(1);
    await expect(panel(page)).toContainText('stopped receiving data'); await expect(download(page)).toBeFocused();
    await complete(page); expect((await stream(page)).savedBytes).toEqual([]); expect((await stream(page)).sockets[0]!.closes).toBe(1); await noBackup(page);
  });
});

test.describe('Archive download progress at 390px', () => {
  const panel = (page: Page) => page.locator('[data-recued-archive-backup-panel]');
  const download = (page: Page) => panel(page).locator('[data-recued-archive-backup-download]');
  const progress = (page: Page) => panel(page).locator('[data-recued-archive-backup-download-progress]');
  const stream = (page: Page) => page.evaluate(() => window.__backupStatus.streamState());
  const bytes = (page: Page, length: number, index = 0) => page.evaluate(({ index, length }) => window.__backupStatus.streamBytes(index, length), { index, length });
  const complete = (page: Page, index = 0, sizeBytes?: number) => page.evaluate(({ index, sizeBytes }) => window.__backupStatus.streamControl(index, 'complete', sizeBytes), { index, sizeBytes });
  const open = async (page: Page, mode = 'stream', total = 4096) => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
    await page.goto(`/backup-status-refresh-harness.html?export-download=${mode}&download-bytes=${total}`);
    await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools'); await storage(page); await release(page, 'health'); await release(page, 'integrity');
    await expect(panel(page)).toHaveAttribute('data-recued-archive-backup-view', 'export-done'); await expect(progress(page)).toBeHidden();
  };
  const begin = async (page: Page) => { await download(page).focus(); await page.keyboard.press('Enter'); await expect(progress(page)).toBeVisible(); };
  const noBackup = async (page: Page, downloads = 1) => {
    const state = await page.evaluate(() => window.__backupStatus.manualState());
    expect(state.exports).toEqual([]); expect(state.importCalls).toBe(0); expect(state.statusCalls).toBe(1); expect(state.downloadCalls).toBe(downloads);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };

  test('shows connecting during held handshake, then advances byte progress on a slow transfer until terminal confirmation', async ({ page }) => {
    await open(page, 'setup-handshake', 4 * 1024 * 1024); await begin(page);
    await expect(download(page)).toHaveText('Connecting…'); await expect(progress(page)).toHaveText('Connecting…');
    expect(await progress(page).getAttribute('aria-valuenow')).toBeNull();
    const originalProgress = await progress(page).elementHandle(), originalButton = await download(page).elementHandle();
    const headlineText = await panel(page).locator('[data-recued-archive-backup-path]').evaluateHandle(node => node.firstChild!);
    await page.clock.runFor(30_000); await expect(progress(page)).toHaveText('Connecting…'); await expect(download(page)).toBeFocused();
    await expect.poll(async () => (await page.evaluate(() => window.__backupStatus.setupState())).sockets.length).toBe(1);
    await page.evaluate(() => window.__backupStatus.openSetupSocket(0));
    await expect(progress(page)).toHaveText('0 B of 4 MB received · 0%'); await expect(download(page)).toHaveText('Downloading…');
    for (let index = 0; index < 8; index++) {
      await page.clock.runFor(64_000); await bytes(page, 512 * 1024); await expect(progress(page)).toHaveAttribute('aria-valuenow', String(Math.floor((index + 1) / 8 * 100)));
      if (index === 3) {
        await expect(progress(page)).toHaveText('2 MB of 4 MB received · 50%');
        await panel(page).screenshot({ path: test.info().outputPath('download-progress.png') });
      }
    }
    await expect(progress(page)).toHaveText('4 MB of 4 MB received · 100% · Waiting for confirmation…');
    await expect(download(page)).toHaveAttribute('aria-busy', 'true'); await expect(download(page)).toBeFocused();
    expect(await originalProgress!.evaluate(node => node.isConnected)).toBe(true); expect(await originalButton!.evaluate(node => node.isConnected)).toBe(true);
    expect(await headlineText.evaluate(node => node.isConnected)).toBe(true);
    expect((await stream(page)).savedBytes).toEqual([]); await expect(panel(page)).not.toContainText(DOWNLOAD_HANDOFF_NOTE);
    await complete(page); expect((await stream(page)).savedBytes).toEqual([4 * 1024 * 1024]);
    await expect(panel(page)).toContainText(DOWNLOAD_HANDOFF_NOTE); await expect(progress(page)).toBeHidden(); await expect(download(page)).toBeFocused(); await noBackup(page);
  });
});

test.describe('Stalled archive downloads at 390px', () => {
  const panel = (page: Page) => page.locator('[data-recued-archive-backup-panel]');
  const download = (page: Page) => panel(page).locator('[data-recued-archive-backup-download]');
  const manual = (page: Page) => page.evaluate(() => window.__backupStatus.manualState());
  const stream = (page: Page) => page.evaluate(() => window.__backupStatus.streamState());
  const chunk = (page: Page, index: number, values: number[]) => page.evaluate(({ index, values }) => window.__backupStatus.streamChunk(index, values), { index, values });
  const frame = (page: Page, index: number, type: 'complete' | 'noise' | 'error' | 'close') => page.evaluate(({ index, type }) => window.__backupStatus.streamControl(index, type), { index, type });
  const openStream = async (page: Page, expiring = false) => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z')); await page.goto(`/backup-status-refresh-harness.html?export-download=${expiring ? 'stream-expiring' : 'stream'}`);
    await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools'); await storage(page); await release(page, 'health'); await release(page, 'integrity');
    await expect(panel(page)).toHaveAttribute('data-recued-archive-backup-view', 'export-done');
  };
  const begin = async (page: Page, count = 1) => {
    await download(page).focus(); await page.keyboard.press('Enter'); await expect.poll(async () => (await stream(page)).sockets[count - 1]?.starts).toBe(1);
    await expect(download(page)).toHaveAttribute('aria-busy', 'true');
  };
  const noBackup = async (page: Page) => { const state = await manual(page); expect(state.exports).toEqual([]); expect(state.statusCalls).toBe(1); expect(state.importCalls).toBe(0); };

  test('cancels the watchdog on dispose and ignores late completion', async ({ page }) => {
    await openStream(page); await begin(page); const old = await download(page).elementHandle();
    await page.evaluate(() => window.__backupStatus.dispose());
    await page.clock.runFor(600_000); await chunk(page, 0, [1, 2]); await frame(page, 0, 'complete'); await old!.evaluate(node => (node as HTMLButtonElement).click());
    await expect(panel(page)).toHaveCount(0);
    expect((await stream(page)).savedBytes).toEqual([]); expect((await stream(page)).sockets[0]!.closes).toBe(1); expect((await manual(page)).downloadCalls).toBe(1); expect((await manual(page)).downloadCancelled).toBe(1); await noBackup(page);
  });
});

test.describe('Stored copy check ordering at 390px', () => {
  const row = (page: Page) => page.locator('[data-remote-backup-id="12345678-1234-4234-8234-123456789abc"]');
  const check = (page: Page) => page.locator('[data-remote-backup-check]');
  const prepare = (page: Page) => page.locator('[data-remote-backup-restore]');
  const drill = (page: Page) => page.locator('[data-remote-backup-drill]');
  const activateCheck = async (page: Page) => { await check(page).focus(); await page.keyboard.press('Enter'); };
  const openCheck = async (page: Page, state: 'verified' | 'unconfirmed' = 'verified') => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z')); await page.goto('/backup-status-refresh-harness.html?drills=empty');
    await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools'); await page.evaluate(state => window.__backupStatus.setRecoveryBackup({ state }), state);
    await storage(page); await release(page, 'health'); await release(page, 'integrity'); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(() => window.__backupStatus.holdRecoveryReads());
  };
  const currentRead = async (page: Page, index: number, drillRead = 0) => {
    await storage(page, index); await release(page, 'health', index); await release(page, 'integrity', index); await release(page, 'drills', drillRead);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  };

  test('preserves a check over older unconfirmed error history (old first: true) and reconciles once', async ({ page }) => {
    await openCheck(page, 'unconfirmed'); await page.evaluate(() => window.__backupStatus.refresh());
    await page.evaluate(() => window.__backupStatus.setRecoveryBackup({ state: 'verifying' })); await activateCheck(page);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true'); await expect(refresh(page)).toContainText('Waiting');
    await page.evaluate(() => { window.__backupStatus.refresh(); window.__backupStatus.refresh(); }); expect(await count(page, 'history')).toBe(2);
    const finishOld = async () => {
      await release(page, 'destinations', 1); await release(page, 'history', 1, 'error');
      await release(page, 'health', 1); await release(page, 'integrity', 1);
    };
    await finishOld(); await expect(row(page)).toContainText('Checking the stored copy…');
    await release(page, 'check'); await expect(row(page)).toHaveAttribute('data-remote-backup-state', 'verifying');
    await expect(row(page)).toHaveAttribute('data-remote-backup-state', 'verifying'); await expect(check(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(prepare(page)).toHaveAttribute('aria-disabled', 'true'); await expect(drill(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(check(page)).toBeFocused(); expect(await count(page, 'history')).toBe(2); expect(await count(page, 'check')).toBe(1);
    await expect(page.locator('[data-remote-backups-status]')).not.toContainText('could not be checked');
    await page.evaluate(() => window.__backupStatus.setRecoveryBackup({ state: 'verified' })); await page.clock.runFor(250);
    expect(await count(page, 'history')).toBe(3); expect(await count(page, 'destinations')).toBe(3);
    await currentRead(page, 2); await expect(row(page)).toHaveAttribute('data-remote-backup-state', 'verified');
    await expect(check(page)).toHaveAttribute('aria-disabled', 'false'); await expect(prepare(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(drill(page)).toHaveAttribute('aria-disabled', 'false'); await expect(check(page)).toBeFocused();
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['check']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('blocks an uncertain check through a failed reconciliation read and permits only an explicit retry after recovery', async ({ page }) => {
    await openCheck(page); await activateCheck(page); await release(page, 'check', 0, 'error');
    const warning = row(page).getByRole('status').filter({ hasText: 'stored copy check could not be confirmed' }); await expect(warning).toBeVisible();
    await expect(check(page)).toHaveAttribute('aria-disabled', 'true'); await expect(prepare(page)).toHaveAttribute('aria-disabled', 'true'); await expect(drill(page)).toHaveAttribute('aria-disabled', 'true');
    await page.clock.runFor(250); await release(page, 'destinations', 1); await release(page, 'history', 1, 'error'); await release(page, 'health', 1); await release(page, 'integrity', 1);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false'); await expect(page.locator('[data-remote-backups-status]')).toContainText('could not be checked');
    await check(page).dispatchEvent('click'); await check(page).dispatchEvent('click'); expect(await count(page, 'check')).toBe(1); await expect(warning).toBeVisible();
    await activate(page); await currentRead(page, 2); await expect(check(page)).toHaveAttribute('aria-disabled', 'false'); await expect(warning).toBeVisible(); await expect(refresh(page)).toBeFocused();
    expect(await count(page, 'check')).toBe(1); await page.evaluate(() => window.__backupStatus.setRecoveryBackup({ state: 'verifying' }));
    await activateCheck(page); await release(page, 'check', 1); await expect(row(page)).toHaveAttribute('data-remote-backup-state', 'verifying');
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['check', 'check']); await expect(page.locator('[data-remote-backups]')).not.toContainText('private provider');
  });
});

test.describe('Restore preview preparation expiry at 390px', () => {
  const button = (page: Page) => page.locator('[data-remote-backup-restore]');
  const message = (page: Page) => page.locator('[data-remote-backup-preview-status]');
  const activatePreview = async (page: Page) => { await button(page).focus(); await page.keyboard.press('Enter'); };
  const preparePreview = async (page: Page, index = 0) => {
    await activatePreview(page); await release(page, 'retrieve', index);
    await expect(button(page)).toHaveText('Open restore preview'); await expect(button(page)).toHaveAttribute('aria-disabled', 'false');
  };
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z')); await open(page);
  });

  test('expires a prepared preview without requests, navigation, node replacement or focus loss', async ({ page }) => {
    await preparePreview(page); const input = await button(page).elementHandle();
    await page.clock.fastForward(300_000); await expect(button(page)).toHaveText('Prepare a restore again');
    await expect(button(page)).toHaveAttribute('aria-disabled', 'false'); await expect(button(page)).toBeFocused();
    await expect(message(page)).toBeVisible(); await expect(message(page)).toContainText('preparation expired'); await expect(message(page)).toHaveAttribute('role', 'status');
    expect(await input!.evaluate(node => node.isConnected && node === document.querySelector('[data-remote-backup-restore]'))).toBe(true);
    expect(await count(page, 'retrieve')).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['retrieve']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('updates a stale Open action before allowing explicit preparation and opening the new preview', async ({ page }) => {
    await preparePreview(page); const now = await page.evaluate(() => Date.now()); await page.clock.setSystemTime(new Date(now + 300_001));
    await expect(button(page)).toHaveText('Open restore preview'); await activatePreview(page);
    await expect(button(page)).toHaveText('Prepare a restore again'); await expect(message(page)).toContainText('preparation expired');
    expect(await count(page, 'retrieve')).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['retrieve']);
    await activatePreview(page); await expect(message(page)).toContainText('Retrieving and verifying'); expect(await count(page, 'retrieve')).toBe(2);
    await release(page, 'retrieve', 1); await expect(button(page)).toHaveText('Open restore preview');
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['retrieve', 'retrieve']);
    await activatePreview(page); await expect(message(page)).toContainText('Nothing has been restored yet');
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['retrieve', 'retrieve', 'restore']);
  });

  test('keeps copy-check progress and focus while preparation expires', async ({ page }) => {
    await preparePreview(page); const check = page.locator('[data-remote-backup-check]'); await check.focus(); await page.keyboard.press('Enter');
    await page.clock.fastForward(300_000); await expect(message(page)).toContainText('preparation expired');
    await expect(page.locator('[data-remote-backup-history]')).toContainText('Checking the stored copy…'); await expect(check).toBeFocused();
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['retrieve', 'check']);
    await release(page, 'check'); await expect(button(page)).toHaveAttribute('aria-disabled', 'false'); await expect(message(page)).toContainText('preparation expired');
  });
});

test.describe('Manual backup storage validation at 390px', () => {
  const destination = (page: Page) => page.locator('[data-remote-backup-destination]');
  const keep = (page: Page) => page.locator('[data-remote-backup-keep]');
  const error = (page: Page, name: 'destination' | 'keep') => page.locator(`[data-remote-backup-${name}-error]`);
  const words = (page: Page) => page.locator('[data-recued-archive-backup-mnemonic]');
  const run = (page: Page) => page.locator('[data-recued-archive-backup-run]');
  const submit = async (page: Page) => { await run(page).focus(); await page.keyboard.press('Enter'); };
  const state = (page: Page) => page.evaluate(() => window.__backupStatus.manualState());
  const openManual = async (page: Page, remote = true) => {
    await page.goto('/backup-status-refresh-harness.html?manual-storage'); await page.waitForFunction(() => window.__backupStatus !== undefined);
  await openBackupDisclosure(page, 'tools');
    await storage(page); await release(page, 'health'); await release(page, 'integrity'); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
    await openBackupDisclosure(page, 'manual-storage');
    if (remote) await destination(page).selectOption('Fixture backup storage');
  };
  const enterWords = async (page: Page) => {
    await page.locator('[data-recued-archive-backup-start]').click(); await page.evaluate(() => window.__backupStatus.fillManualWords());
  };
  const changeStorage = async (page: Page, id: string, index: number, beforeReply?: () => Promise<void>) => {
    await page.evaluate(id => { window.__backupStatus.setStorageDestinationId(id); window.__backupStatus.refresh(); }, id);
    if (beforeReply) await beforeReply();
    await storage(page, index); await release(page, 'health', index); await release(page, 'integrity', index);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
  };
  const expectNoExport = async (page: Page) => {
    expect(await state(page)).toMatchObject({ exports: [], statusCalls: 0, importCalls: 0, wordsPreserved: true });
    await expect(page.locator('[data-recued-archive-backup-result]')).toHaveCount(0); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  };
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 }); await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') });
    await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  });

  test('an explicit local backup clears both storage errors and ignores unused remote retention', async ({ page }) => {
    await openManual(page); await keep(page).fill('0'); await changeStorage(page, 'c'.repeat(64), 1); await enterWords(page); await submit(page); await expectNoExport(page);
    await destination(page).selectOption('');
    for (const control of [destination(page), keep(page)]) { await expect(control).not.toHaveAttribute('aria-invalid'); await expect(control).not.toHaveAttribute('aria-describedby'); }
    await expect(error(page, 'destination')).toBeHidden(); await expect(error(page, 'keep')).toBeHidden(); await expect(keep(page)).toHaveValue('0'); await expectNoExport(page);
    await submit(page); await expect(page.locator('[data-recued-archive-backup-view]')).toHaveAttribute('data-recued-archive-backup-view', 'export-done');
    expect(await state(page)).toEqual({ exports: [{ remote: null }], statusCalls: 1, importCalls: 0, wordsPreserved: false,
      downloadCalls: 0, downloadCancelled: 0, expiresAt: undefined });
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['manual-export']);
  });

  test('keeps recovery-key validation first and shows storage errors only after a valid key is supplied', async ({ page }) => {
    await openManual(page); await keep(page).fill('0'); await page.locator('[data-recued-archive-backup-start]').click(); await submit(page);
    await expect(words(page)).toBeFocused(); await expect(page.locator('[data-recued-archive-backup-result]')).toContainText('valid 24-word');
    await expect(keep(page)).not.toHaveAttribute('aria-invalid'); expect((await state(page)).exports).toEqual([]);
    await page.evaluate(() => window.__backupStatus.fillManualWords()); await submit(page); await expect(keep(page)).toBeFocused(); await expectNoExport(page);
  });
});

test.describe('Backup policy drafts at 390px', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') }); await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  });

  for (const kind of ['health', 'integrity'] as const) {
    const control = (page: Page, name: string) => page.locator(`[data-backup-${kind}-${name}]`);
    const original = kind === 'health' ? '36' : '03:00', submitted = kind === 'health' ? '48' : '05:00', newer = kind === 'health' ? '72' : '07:00';
    const clean = kind === 'health' ? 'No unsaved health limit changes.' : 'No unsaved S3 check changes.';
    const setLaterPolicy = (page: Page) => page.evaluate(kind => {
      if (kind === 'health') window.__backupStatus.setHealthPolicy({ alerts_enabled: false, backup_max_age_hours: 96, recovery_max_age_days: 14 });
      else window.__backupStatus.setIntegrityPolicy({ enabled: false, schedule: { cadence: 'daily', hour_utc: 4, minute_utc: 30, weekday_utc: 2 } });
    }, kind);
    const finishOtherReads = async (page: Page, index: number) => { await storage(page, index); await release(page, kind === 'health' ? 'integrity' : 'health', index); };
    test(`${kind} becomes clean when an edit is reverted and adopts the next saved policy`, async ({ page }) => {
      await open(page); const input = field(page, kind), node = await input.elementHandle();
      await input.fill(submitted); await expect(control(page, 'discard')).toBeEnabled(); await input.fill(original);
      await expect(control(page, 'draft-status')).toHaveText(clean); await expect(control(page, 'discard')).toBeDisabled();
      await setLaterPolicy(page); await activate(page); await finishOtherReads(page, 1); await input.focus(); await release(page, kind, 1);
      await expect(input).toHaveValue(kind === 'health' ? '96' : '04:30'); await expect(input).toBeFocused();
      await expect(control(page, 'enabled')).not.toBeChecked(); await expect(control(page, 'draft-status')).toHaveText(clean);
      expect(await node!.evaluate((node, kind) => node.isConnected && node === document.querySelector(kind === 'health' ? '[data-backup-health-hours]' : '[data-backup-integrity-time]'), kind)).toBe(true);
      await readOnly(page);
    });

    test(`${kind} does not claim newer edits after the form returns to its submitted values`, async ({ page }) => {
      await open(page); const input = field(page, kind); await input.fill(submitted); await save(page, kind).focus(); await page.keyboard.press('Enter');
      await input.fill(newer); await input.fill(submitted); await release(page, `save-${kind}`); await release(page, kind, 1);
      await expect(control(page, 'feedback')).toHaveText(kind === 'health' ? 'Health limits saved.' : 'S3 check schedule saved.');
      await expect(control(page, 'draft-status')).toHaveText(clean); await expect(control(page, 'discard')).toBeDisabled(); await expect(input).toBeFocused();
      await input.fill(newer); await expect(control(page, 'feedback')).toHaveText('');
      await control(page, 'discard').focus(); await page.keyboard.press('Enter'); await expect(input).toHaveValue(submitted);
      await expect(control(page, 'enabled')).toBeFocused(); await expect(control(page, 'draft-status')).toHaveText(clean);
      expect(await count(page, `save-${kind}`)).toBe(1); expect(await count(page, kind)).toBe(2); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
    });
  }

  test('health Discard keeps reconciliation pending, retry blocked and the uncertain-save warning intact', async ({ page }) => {
    const control = (page: Page, name: string) => page.locator(`[data-backup-health-${name}]`);
    const original = '36', submitted = '48', newer = '72', clean = 'No unsaved health limit changes.';
    await open(page); const input = field(page, 'health'); await input.fill(submitted); await save(page, 'health').click(); await release(page, 'save-health', 0, 'applied-error');
    await expect(control(page, 'feedback')).toContainText('could not be confirmed'); const warning = await control(page, 'feedback').textContent();
    await input.fill(newer); const calls = await page.evaluate(() => window.__backupStatus.calls); await control(page, 'discard').focus(); await page.keyboard.press('Enter');
    await expect(input).toHaveValue(original); await expect(save(page, 'health')).toBeDisabled(); await expect(control(page, 'feedback')).toHaveText(warning!);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true'); await expect(control(page, 'enabled')).toBeFocused();
    await expect(time(page, 'health')).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z'); expect(await page.evaluate(() => window.__backupStatus.calls)).toEqual(calls);
    await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, 'health', 1);
    await expect(input).toHaveValue(submitted); await expect(save(page, 'health')).toBeEnabled(); await expect(control(page, 'feedback')).toHaveText(warning!);
    await input.fill(''); await save(page, 'health').click(); await expect(input).toHaveAttribute('aria-invalid', 'true'); await expect(control(page, 'feedback')).toHaveText(warning!);
    await control(page, 'discard').focus(); await page.keyboard.press('Enter'); await expect(input).toHaveValue(submitted);
    await expect(input).not.toHaveAttribute('aria-invalid'); await expect(control(page, 'feedback')).toHaveText(warning!); await expect(control(page, 'draft-status')).toHaveText(clean);
    expect(await count(page, 'save-health')).toBe(1); expect(await count(page, 'health')).toBe(2); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  });
});

test.describe('Backup policy save recovery at 390px', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.clock.install({ time: new Date('2023-11-14T22:13:20.000Z') }); await page.clock.pauseAt(new Date('2023-11-14T22:13:21.000Z'));
  });

  for (const { kind, outcome } of [
    { kind: 'health', outcome: 'error' },
    { kind: 'integrity', outcome: 'applied-error' },
  ] as const) {
    test(`${kind} blocks retry after a ${outcome} save reply until a fresh read and then saves only the retained draft`, async ({ page }) => {
      await open(page); const input = field(page, kind), node = await input.elementHandle();
      const feedback = page.locator(`[data-backup-${kind}-feedback]`), submitted = kind === 'health' ? '48' : '05:00';
      const newer = kind === 'health' ? '72' : '07:00';
      await input.fill(submitted); await save(page, kind).focus(); await page.keyboard.press('Enter');
      await input.fill(newer); await release(page, `save-${kind}`, 0, outcome);
      await expect(feedback).toContainText('could not be confirmed'); const warning = await feedback.textContent();
      await expect.poll(() => count(page, kind)).toBe(2); await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
      await expect(time(page, kind)).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z');
      await blockedPolicyRetry(page, kind); await expect(feedback).toHaveText(warning!); await input.focus();
      await page.evaluate(() => window.__backupStatus.advance(2_000)); await release(page, kind, 1);
      await expect(save(page, kind)).toBeEnabled(); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
      await expect(time(page, kind)).toHaveAttribute('datetime', '2023-11-14T22:13:22.000Z');
      await expect(input).toHaveValue(newer); await expect(input).toBeFocused(); await expect(feedback).toHaveText(warning!);
      expect(await node!.evaluate((node, kind) => node.isConnected && node === document.querySelector(kind === 'health' ? '[data-backup-health-hours]' : '[data-backup-integrity-time]'), kind)).toBe(true);
      await save(page, kind).focus(); await page.keyboard.press('Enter'); await expect.poll(() => count(page, `save-${kind}`)).toBe(2);
      const retried = await page.evaluate(kind => window.__backupStatus.calls.filter(call => call.kind === `save-${kind}`).at(-1)!.policy, kind);
      expect(retried).toEqual(kind === 'health' ? { alerts_enabled: true, backup_max_age_hours: Number(newer), recovery_max_age_days: 30 }
        : { enabled: true, schedule: { cadence: 'weekly', hour_utc: Number(newer.split(':')[0]), minute_utc: 0, weekday_utc: 0 } });
      await release(page, `save-${kind}`, 1); await release(page, kind, 2);
      await expect(refresh(page)).toHaveAttribute('aria-busy', 'false'); await expect(feedback).toContainText('saved.');
      expect(await count(page, `save-${kind === 'health' ? 'integrity' : 'health'}`)).toBe(0);
      expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  for (const kind of ['health', 'integrity'] as const) {
    test(`${kind} stays blocked through a unavailable reconciliation read and recovers without replay`, async ({ page }) => {
      await open(page); const input = field(page, kind), feedback = page.locator(`[data-backup-${kind}-feedback]`);
      await input.fill(kind === 'health' ? '48' : '05:00'); await save(page, kind).click(); await release(page, `save-${kind}`, 0, 'applied-error');
      await expect(feedback).toContainText('could not be confirmed'); const warning = await feedback.textContent();
      await input.fill(kind === 'health' ? '72' : '07:00');
      await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, kind, 1, 'unavailable');
      await expect(freshness(page, kind)).toContainText('Latest status refresh failed.'); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
      await expect(time(page, kind)).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z');
      await blockedPolicyRetry(page, kind); await expect(feedback).toHaveText(warning!);
      await activate(page); await storage(page, 1); await release(page, kind === 'health' ? 'integrity' : 'health', 1);
      await blockedPolicyRetry(page, kind); await input.focus(); await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
      await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, kind, 2);
      await expect(save(page, kind)).toBeEnabled(); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
      await expect(time(page, kind)).toHaveAttribute('datetime', '2023-11-14T22:13:22.000Z'); await expect(feedback).toHaveText(warning!);
      await expect(input).toHaveValue(kind === 'health' ? '72' : '07:00'); await expect(input).toBeFocused();
      expect(await count(page, `save-${kind}`)).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
      await expect(page.locator('[data-remote-backups]')).not.toContainText('private provider');
    });
  }
});

test.describe('Backup schedule status refresh at 390px', () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); });

  test('waits for a fresh read after a save rather than accepting the pre-save reply (old first: true)', async ({ page }) => {
    await openSchedule(page); const initialReads = await count(page, 'unattended');
    await activate(page); await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1);
    await schedule(page, 'time').fill('03:30'); await schedule(page, 'words').fill('synthetic submitted refresh words'); await schedule(page, 'save').click();
    await schedule(page, 'time').fill('07:15');
    await expect(schedule(page, 'refresh-status')).toContainText('Waiting to refresh schedule status after the save.');
    await release(page, 'unattended'); await expect(schedule(page, 'refresh-status')).toContainText('Waiting to refresh schedule status after the save.');
    expect(await count(page, 'unattended')).toBe(initialReads + 1);
    await page.evaluate(() => window.__backupStatus.advance(2_000)); await release(page, 'save-unattended', 0, 'success');
    await expect.poll(() => count(page, 'unattended')).toBe(initialReads + 2);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true'); await expect(schedule(page, 'refresh-status')).toContainText('Refreshing schedule status…');
    await expect(schedule(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z');
    await expect(schedule(page, 'feedback')).toContainText('newer edits');
    await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, 'unattended', 1);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false'); await expect(schedule(page, 'save')).toBeEnabled();
    await expect(schedule(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:23.000Z');
    await expect(schedule(page, 'time')).toHaveValue('07:15'); await expect(schedule(page, 'time')).toBeFocused(); await expect(schedule(page, 'words')).toHaveValue('');
    await expect(schedule(page, 'feedback')).toContainText('newer edits');
    expect(await count(page, 'save-unattended')).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
    expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('synthetic submitted refresh words');
    expect(await page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)].join())).not.toContain('synthetic submitted refresh words');
  });

  test('ignores a late schedule read after disposal and clears unsubmitted words', async ({ page }) => {
    await openSchedule(page); await schedule(page, 'words').fill('synthetic disposed refresh words');
    await page.evaluate(() => window.__backupStatus.refresh()); const prior = await schedule(page, 'refresh-status').textContent();
    await page.evaluate(() => { window.__backupStatus.dispose(); window.__backupStatus.advance(5_000); });
    await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1); await release(page, 'unattended');
    await expect(schedule(page, 'refresh-status')).toHaveText(prior!); await expect(schedule(page, 'words')).toHaveValue('');
    await expect(schedule(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z');
    await expect(schedule(page, 'save')).toBeDisabled(); await readOnly(page);
  });
});

test.describe('Backup schedule drafts at 390px', () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); });

  test('first-setup discard restores defaults and clears local validation', async ({ page }) => {
    await openSchedule(page, true); await schedule(page, 'time').fill(''); await schedule(page, 'keep').fill('31');
    await schedule(page, 'words').fill('synthetic first-setup draft'); await schedule(page, 'save').click();
    await expect(schedule(page, 'time')).toHaveAttribute('aria-invalid', 'true');
    await schedule(page, 'discard').focus(); await page.keyboard.press('Enter');
    await expect(schedule(page, 'time')).toHaveValue('02:00'); await expect(schedule(page, 'keep')).toHaveValue('5');
    await expect(schedule(page, 'destination')).toHaveValue(''); await expect(schedule(page, 'words')).toHaveValue('');
    await expect(schedule(page, 'enabled')).toBeChecked(); await expect(schedule(page, 'enabled')).toBeFocused();
    for (const field of ['destination', 'time', 'keep', 'words']) {
      await expect(schedule(page, field)).not.toHaveAttribute('aria-invalid'); await expect(schedule(page, `${field}-error`)).toBeHidden();
    }
    await expect(schedule(page, 'draft-status')).toHaveText('No unsaved schedule changes.'); await readOnly(page);
  });

  test('retains later edits during a save and discards only after it settles (uncertain: false)', async ({ page }) => {
    const newerWords = 'synthetic newer schedule words';
    await openSchedule(page); await schedule(page, 'time').fill('03:30'); await schedule(page, 'save').click();
    await schedule(page, 'time').fill('02:00'); await schedule(page, 'words').fill(newerWords);
    await expect(schedule(page, 'discard')).toBeDisabled(); await schedule(page, 'discard').evaluate((button: HTMLButtonElement) => button.click());
    await expect(schedule(page, 'words')).toHaveValue(newerWords);
    await release(page, 'save-unattended', 0, 'success'); await release(page, 'unattended');
    await expect(schedule(page, 'save')).toBeEnabled(); await expect(schedule(page, 'time')).toHaveValue('02:00');
    await expect(schedule(page, 'words')).toHaveValue(newerWords); await expect(schedule(page, 'discard')).toBeEnabled();
    await schedule(page, 'discard').focus(); await page.keyboard.press('Enter');
    await expect(schedule(page, 'time')).toHaveValue('03:30'); await expect(schedule(page, 'words')).toHaveValue(''); await expect(schedule(page, 'enabled')).toBeFocused();
    await expect(schedule(page, 'draft-status')).toHaveText('No unsaved schedule changes.');
    await expect(schedule(page, 'feedback')).toHaveText('');
    expect(await count(page, 'save-unattended')).toBe(1);
  });
});

test.describe('Backup schedule save confirmation at 390px', () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); });

  test('reconciles a lost reply without confirming a key change or replaying words (first setup: false)', async ({ page }) => {
    await openSchedule(page, false); await schedule(page, 'time').fill('03:30');
    await schedule(page, 'words').fill('synthetic one-time schedule words'); await schedule(page, 'save').click();
    await expect(schedule(page, 'words')).toHaveValue(''); await release(page, 'save-unattended', 0, 'applied-error');
    await expect(schedule(page, 'feedback')).toContainText('could not be confirmed'); await expect(schedule(page, 'save')).toBeDisabled();
    await release(page, 'unattended'); await expect(schedule(page, 'save')).toBeEnabled();
    await expect(schedule(page, 'status')).toContainText('Enabled'); await expect(schedule(page, 'time')).toHaveValue('03:30');
    await expect(schedule(page, 'feedback')).toContainText('could not be confirmed'); await expect(schedule(page, 'words')).toHaveValue('');
    expect(await count(page, 'save-unattended')).toBe(1);
    await schedule(page, 'keep').fill('8'); await schedule(page, 'save').click(); await release(page, 'save-unattended', 1);
    await expect(schedule(page, 'feedback')).toContainText('Backup schedule saved.'); await release(page, 'unattended', 1);
    await expect(schedule(page, 'words')).toHaveValue(''); expect(await count(page, 'save-unattended')).toBe(2);
    expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('synthetic one-time schedule words');
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  });
});

test.describe('Monitor status refresh at 390px', () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); });

  test('fences a pre-save read and preserves newer drafts and write feedback (old first: true)', async ({ page }) => {
    await openMonitor(page); const first = await monitor(page, 'last-refreshed').getAttribute('datetime'), url = monitor(page, 'url');
    await activate(page); await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1);
    await url.fill('https://draft.example/private-monitor-submitted'); await monitor(page, 'save').click();
    await expect.poll(() => count(page, 'save-watchdog')).toBe(1); await url.fill('https://draft.example/private-monitor-newer');
    await expect(monitor(page, 'refresh-status')).toContainText('Waiting to refresh monitor status after the current action.');
    await release(page, 'watchdog', 1); expect(await count(page, 'watchdog')).toBe(2);
    await page.evaluate(() => window.__backupStatus.advance(2_000)); await release(page, 'save-watchdog', 0, 'success');
    await expect.poll(() => count(page, 'watchdog')).toBe(3); await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
    await expect(monitor(page, 'refresh-status')).toContainText('Refreshing monitor status…');
    await expect(monitor(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
    await expect(monitor(page, 'feedback')).toContainText('newer edits');
    await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, 'watchdog', 2);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false'); await expect(monitor(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:23.000Z');
    await expect(url).toBeFocused(); await expect(url).toHaveValue('https://draft.example/private-monitor-newer');
    await expect(monitor(page, 'feedback')).toContainText('newer edits');
    expect(await count(page, 'save-watchdog')).toBe(1); expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('private-monitor');
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  });

  test('ignores a late monitor read after disposal and clears the URL draft', async ({ page }) => {
    await openMonitor(page); await monitor(page, 'url').fill('https://draft.example/private-monitor-disposed');
    await page.evaluate(() => window.__backupStatus.refresh()); const prior = await monitor(page, 'refresh-status').textContent();
    await page.evaluate(() => { window.__backupStatus.dispose(); window.__backupStatus.advance(5_000); });
    await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1); await release(page, 'watchdog', 1);
    await expect(monitor(page, 'refresh-status')).toHaveText(prior!); await expect(monitor(page, 'url')).toHaveValue('');
    await expect(monitor(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:20.000Z');
    await expect(monitor(page, 'save')).toBeDisabled(); await readOnly(page);
  });
});

test.describe('Recovery selection freshness at 390px', () => {
  const words = (page: Page) => recoveryNode(page, 'words');
  const start = (page: Page) => recoveryNode(page, 'start');
  const selected = (page: Page) => recoveryNode(page, 'selected');
  const feedback = (page: Page) => recoveryNode(page, 'feedback');
  const submit = async (page: Page) => { await start(page).focus(); await page.keyboard.press('Enter'); };
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); await openRecovery(page); });

  test('clears the selected pruning copy, explains why and requires a new choice', async ({ page }) => {
    await submit(page); await expect(words(page)).toHaveAttribute('aria-invalid', 'true');
    await words(page).evaluate((node: HTMLInputElement) => { node.value = 'synthetic private draft'; }); await words(page).focus();
    const input = await words(page).elementHandle(), first = await recoveryNode(page, 'last-refreshed').getAttribute('datetime');
    await page.evaluate(() => { window.__backupStatus.setRecoveryBackup({ state: 'pruning' }); window.__backupStatus.refresh(); });
    await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1);
    await expect(words(page)).toHaveValue(''); await expect(words(page)).toBeDisabled(); await expect(start(page)).toBeDisabled();
    await expect(selected(page)).toContainText('no longer verified'); await expect(selected(page)).toBeFocused(); await expect(selected(page)).toHaveAttribute('role', 'status');
    await expect(words(page)).not.toHaveAttribute('aria-invalid'); await expect(words(page)).not.toHaveAttribute('aria-describedby'); await expect(recoveryNode(page, 'words-error')).toBeHidden();
    await expect(feedback(page)).toHaveText(''); await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
    await release(page, 'drills', 0); await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
    expect(await input!.evaluate(node => node.isConnected && node === document.querySelector('[data-drill-words]'))).toBe(true);
    await updateRecoveryBackup(page, { state: 'verified' }, 2, 1); await expect(start(page)).toBeDisabled(); await expect(words(page)).toHaveValue('');
    await expect(selected(page)).toContainText('no longer verified'); await page.locator('[data-remote-backup-drill]').click();
    await expect(words(page)).toBeEnabled(); await expect(words(page)).toHaveValue(''); await expect(words(page)).toBeFocused(); await expect(start(page)).toBeEnabled();
    await readOnly(page); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('does not restore a cleared selection when an earlier start returns success', async ({ page }) => {
    await words(page).fill('synthetic submitted words'); await submit(page); await expect(words(page)).toHaveValue('');
    await page.getByRole('button', { name: 'Outside panel', exact: true }).focus();
    await page.evaluate(() => { window.__backupStatus.setRecoveryBackup(null); window.__backupStatus.refresh(); });
    await storage(page, 1); await release(page, 'health', 1); await release(page, 'integrity', 1);
    await expect(selected(page)).toContainText('current history'); const message = await selected(page).textContent();
    await expect(feedback(page)).toContainText('Starting'); await release(page, 'start-drill', 0, 'success');
    await expect(feedback(page)).toContainText('server is running');
    await release(page, 'drills', 0); await expect(words(page)).toHaveValue(''); await expect(words(page)).toBeDisabled(); await expect(start(page)).toBeDisabled();
    await expect(words(page)).not.toHaveAttribute('aria-invalid'); await expect(recoveryNode(page, 'words-error')).toBeHidden(); await expect(selected(page)).toHaveText(message!);
    await expect(page.getByRole('button', { name: 'Outside panel', exact: true })).toBeFocused();
    expect(await count(page, 'start-drill')).toBe(1); expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('synthetic');
  });
});

test.describe('Recovery word entry errors at 390px', () => {
  const words = (page: Page) => recoveryNode(page, 'words');
  const error = (page: Page) => recoveryNode(page, 'words-error');
  const start = (page: Page) => recoveryNode(page, 'start');
  const submit = async (page: Page) => { await start(page).focus(); await page.keyboard.press('Enter'); };
  const expectLinkedError = async (page: Page, message: string) => {
    await expect(words(page)).toHaveAttribute('aria-invalid', 'true'); await expect(error(page)).toBeVisible();
    await expect(error(page)).toHaveText(message);
    await expect(words(page)).toHaveAttribute('aria-describedby', (await error(page).getAttribute('id'))!);
  };
  test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 390, height: 900 }); await openRecovery(page); });

  test('returns a rejected request from words to the words field and keeps retry blocked until receipts load', async ({ page }) => {
    await words(page).fill('synthetic incomplete words');
    await words(page).focus(); await page.keyboard.press('Enter');
    await expect(words(page)).toHaveValue(''); await expect(words(page)).toBeDisabled();
    await release(page, 'start-drill', 0, 'invalid-args');
    await expectLinkedError(page, 'Use all 24 words of this backup’s recovery key.'); await expect(words(page)).toBeEnabled(); await expect(words(page)).toBeFocused();
    await expect(recoveryNode(page, 'feedback')).toContainText('request was rejected'); await expect(start(page)).toBeDisabled();
    await expect(recoveryNode(page, 'refresh-status')).toContainText('Refreshing recovery receipts');
    await words(page).fill('synthetic corrected words'); await expect(words(page)).not.toHaveAttribute('aria-invalid');
    await expect(error(page)).toBeHidden(); await expect(recoveryNode(page, 'feedback')).toHaveText('');
    await page.keyboard.press('Enter'); expect(await count(page, 'start-drill')).toBe(1);
    await release(page, 'drills', 0, 'error'); await expect(start(page)).toBeDisabled();
    await activateRecoveryRefresh(page); await words(page).focus(); await release(page, 'drills', 1);
    await expect(start(page)).toBeEnabled(); await expect(words(page)).toHaveValue('synthetic corrected words'); await expect(words(page)).toBeFocused();
    expect(await count(page, 'start-drill')).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['start-drill']);
    expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('synthetic');
    await expect(page.locator('[data-remote-backups]')).not.toContainText('private provider');
  });

  test('resets errors on a different selection and ignores a rejected request after disposal', async ({ page }) => {
    await submit(page); await expectLinkedError(page, 'Enter the backup’s 24-word recovery key.');
    await words(page).fill('synthetic unsent draft'); await updateRecoveryBackup(page, { operation_id: '32345678-1234-4234-8234-123456789abc' });
    await openBackupCopyDetails(page.locator('[data-remote-backup-id]').first());
    await page.locator('[data-remote-backup-drill]').click();
    await expect(words(page)).toHaveValue(''); await expect(words(page)).not.toHaveAttribute('aria-invalid'); await expect(error(page)).toBeHidden();
    await words(page).fill('synthetic submitted words'); await submit(page);
    await page.evaluate(() => window.__backupStatus.dispose());
    const before = await page.locator('[data-remote-backups]').textContent(); await release(page, 'start-drill', 0, 'invalid-args');
    await expect.poll(() => page.locator('[data-remote-backups]').textContent()).toBe(before); await expect(words(page)).toHaveValue('');
    await expect(words(page)).toBeDisabled(); await expect(words(page)).not.toHaveAttribute('aria-invalid'); await expect(error(page)).toBeHidden();
    expect(await count(page, 'start-drill')).toBe(1); expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['start-drill']);
  });
});

test('Recovery receipt refresh clears read errors and preserves selection, drafts and focus at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 }); await openRecovery(page);
  const words = recoveryNode(page, 'words'), selected = await recoveryNode(page, 'selected').textContent();
  const feedback = await recoveryNode(page, 'feedback').textContent();
  const initialCalls = await count(page, 'drills');
  const first = await recoveryNode(page, 'last-refreshed').getAttribute('datetime');
  await expect(recoveryNode(page, 'empty')).toBeVisible();
  await words.fill('synthetic unsubmitted draft'); const input = await words.elementHandle();
  await activateRecoveryRefresh(page); await page.keyboard.press('Enter');
  await expect(recoveryRefresh(page)).toBeFocused(); await expect(recoveryRefresh(page)).not.toHaveAttribute('disabled');
  await expect(recoveryRefresh(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(recoveryRefresh(page)).toHaveAttribute('aria-busy', 'true');
  await expect(recoveryNode(page, 'refresh-status')).toContainText('Refreshing recovery receipts…');
  expect(await count(page, 'drills')).toBe(initialCalls + 1);
  await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, 'drills', 0, 'error');
  await expect(recoveryNode(page, 'refresh-status')).toContainText('Recovery receipts could not be checked.');
  await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
  await expect(recoveryNode(page, 'start')).toBeDisabled(); await expect(recoveryNode(page, 'empty')).toBeHidden();
  await expect(recoveryNode(page, 'feedback')).toHaveText(feedback!);
  await activateRecoveryRefresh(page); await words.focus();
  await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
  await page.evaluate(() => window.__backupStatus.advance(2_000)); await release(page, 'drills', 1);
  await expect(recoveryRefresh(page)).toHaveAttribute('aria-busy', 'false');
  await expect(recoveryNode(page, 'refresh-status')).not.toContainText('could not be checked');
  await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:23.000Z');
  await expect(recoveryNode(page, 'start')).toBeEnabled(); await expect(recoveryNode(page, 'empty')).toBeVisible();
  await expect(recoveryNode(page, 'selected')).toHaveText(selected!); await expect(recoveryNode(page, 'feedback')).toHaveText(feedback!);
  await expect(words).toHaveValue('synthetic unsubmitted draft'); await expect(words).toBeFocused();
  expect(await input!.evaluate(node => node.isConnected && node === document.querySelector('[data-drill-words]'))).toBe(true);
  await expect(page.locator('[data-remote-backups]')).not.toContainText('private provider');
  expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const action of ['cancel', 'cleanup'] as const) {
  test(`Recovery receipt ${action} keeps its message through an overlapping read (old first: true) at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 }); await openRecovery(page, action === 'cancel' ? 'running' : 'cleanup');
    const initialCalls = await count(page, 'drills'), first = await recoveryNode(page, 'last-refreshed').getAttribute('datetime');
    const selected = await recoveryNode(page, 'selected').textContent(), words = recoveryNode(page, 'words');
    await activateRecoveryRefresh(page);
    await recoveryNode(page, 'history').getByRole('button', { name: action === 'cancel' ? 'Cancel test' : 'Retry cleanup', exact: true }).click();
    await words.fill('synthetic newer draft');
    await page.evaluate(() => window.__backupStatus.advance(1_000)); await release(page, 'drills', 0);
    await expect(recoveryNode(page, 'refresh-status')).toContainText('Waiting to refresh recovery receipts after the current action.');
    await release(page, `${action}-drill`);
    const message = action === 'cancel' ? 'Cancellation requested.' : 'Temporary files are gone.';
    await expect(recoveryNode(page, 'feedback')).toContainText(message);
    await expect.poll(() => count(page, 'drills')).toBe(initialCalls + 2);
    await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
    await expect(recoveryNode(page, 'refresh-status')).toContainText('Refreshing recovery receipts…');
    await expect(recoveryNode(page, 'refresh-status')).not.toContainText('could not be checked');
    await page.evaluate(() => window.__backupStatus.advance(4_000)); await release(page, 'drills', 1);
    await expect(recoveryRefresh(page)).toHaveAttribute('aria-busy', 'false');
    await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:25.000Z');
    await expect(recoveryNode(page, 'feedback')).toContainText(message);
    await expect(recoveryNode(page, 'selected')).toHaveText(selected!); await expect(words).toHaveValue('synthetic newer draft');
    await expect(words).toBeFocused(); expect(await count(page, `${action}-drill`)).toBe(1);
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([`${action}-drill`]);
    await expect(page.locator('[data-remote-backups]')).not.toContainText('private provider');
  });
}

test('Recovery receipt refresh waits for a success start and keeps its feedback through retry at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 }); await openRecovery(page);
  const words = recoveryNode(page, 'words'), initialCalls = await count(page, 'drills');
  const first = await recoveryNode(page, 'last-refreshed').getAttribute('datetime');
  await words.fill('synthetic setup words'); await recoveryNode(page, 'start').focus(); await page.keyboard.press('Enter');
  await expect(words).toHaveValue(''); await expect(recoveryNode(page, 'refresh-status')).toContainText('Waiting to refresh recovery receipts');
  await activateRecoveryRefresh(page); expect(await count(page, 'drills')).toBe(initialCalls);
  await release(page, 'start-drill', 0, 'success');
  const message = 'server is running the test';
  await expect(recoveryNode(page, 'feedback')).toContainText(message);
  await expect.poll(() => count(page, 'drills')).toBe(initialCalls + 1);
  await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', first!);
  await words.fill('synthetic newer draft'); await release(page, 'drills', 0, 'error');
  await expect(recoveryNode(page, 'refresh-status')).toContainText('could not be checked');
  await expect(recoveryNode(page, 'feedback')).toContainText(message);
  await activateRecoveryRefresh(page); await words.focus();
  await page.evaluate(() => window.__backupStatus.advance(3_000)); await release(page, 'drills', 1);
  await expect(recoveryRefresh(page)).toHaveAttribute('aria-busy', 'false');
  await expect(recoveryNode(page, 'refresh-status')).not.toContainText('could not be checked');
  await expect(recoveryNode(page, 'last-refreshed')).toHaveAttribute('datetime', '2023-11-14T22:13:23.000Z');
  await expect(recoveryNode(page, 'feedback')).toContainText(message);
  await expect(words).toHaveValue('synthetic newer draft'); await expect(words).toBeFocused();
  expect(await count(page, 'start-drill')).toBe(1);
  expect(await page.evaluate(() => JSON.stringify(window.__backupStatus.calls))).not.toContain('synthetic setup words');
  expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual(['start-drill']);
});

test('Backup status refresh follows both reads and keeps drafts and focus at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 }); await open(page, false);
  await expect(refresh(page)).toHaveText('Refreshing backup status…');
  await expect(refresh(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
  await expect(refresh(page)).not.toHaveAttribute('disabled');
  await expect(freshness(page, 'health')).toContainText('No successful status refresh yet.');
  await refresh(page).focus(); await page.keyboard.press('Enter');
  expect(await count(page, 'history')).toBe(1); expect(await count(page, 'health')).toBe(1);
  await release(page, 'health'); await expect(time(page, 'health')).toBeVisible();
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
  await release(page, 'integrity'); await expect(refresh(page)).toHaveText('Refresh backup status');
  await expect(refresh(page)).toBeFocused();

  const hours = field(page, 'health'), schedule = field(page, 'integrity');
  await hours.fill('72'); await schedule.fill('17:45');
  const hoursNode = await hours.elementHandle(), scheduleNode = await schedule.elementHandle();
  const first = await time(page, 'health').getAttribute('datetime');
  await activate(page);
  await refresh(page).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  expect(await count(page, 'history')).toBe(2); expect(await count(page, 'health')).toBe(2);
  await storage(page, 1);
  await expect(page.locator('[data-remote-backups-status]')).toHaveText('Showing the latest remote backup receipts.');
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
  await expect(time(page, 'health')).toHaveAttribute('datetime', first!);
  await page.evaluate(() => window.__backupStatus.advance(1_000));
  await release(page, 'health', 1);
  await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
  await schedule.focus();
  await page.evaluate(() => window.__backupStatus.advance(1_000));
  await release(page, 'integrity', 1);
  await expect(refresh(page)).toHaveText('Refresh backup status');
  await expect(schedule).toBeFocused(); await expect(hours).toHaveValue('72'); await expect(schedule).toHaveValue('17:45');
  await expect(time(page, 'health')).toHaveAttribute('datetime', '2023-11-14T22:13:21.000Z');
  await expect(time(page, 'integrity')).toHaveAttribute('datetime', '2023-11-14T22:13:22.000Z');
  expect(await hoursNode!.evaluate(node => node.isConnected && node === document.querySelector('[data-backup-health-hours]'))).toBe(true);
  expect(await scheduleNode!.evaluate(node => node.isConnected && node === document.querySelector('[data-backup-integrity-time]'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await readOnly(page);
});

for (const kind of ['health', 'integrity'] as const) {
  test(`Backup ${kind} status fences a pre-save read (old first: true) at 390px`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 }); await open(page);
    const input = field(page, kind), submitted = kind === 'health' ? '48' : '05:00', newer = kind === 'health' ? '72' : '07:00';
    const prior = await time(page, kind).getAttribute('datetime');
    await input.fill(submitted);
    await page.evaluate(() => window.__backupStatus.refresh());
    await storage(page, 1); await release(page, kind === 'health' ? 'integrity' : 'health', 1);
    await save(page, kind).focus(); await page.keyboard.press('Enter');
    await expect.poll(() => count(page, `save-${kind}`)).toBe(1);
    await input.fill(newer); await expect(input).toBeFocused();
    await expect(freshness(page, kind)).toContainText('Waiting to refresh status after the save.');
    await release(page, kind, 1);
    expect(await count(page, kind)).toBe(2);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
    await expect(time(page, kind)).toHaveAttribute('datetime', prior!);
    await release(page, `save-${kind}`);
    await expect.poll(() => count(page, kind)).toBe(3);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'true');
    await expect(time(page, kind)).toHaveAttribute('datetime', prior!);
    await page.evaluate(() => window.__backupStatus.advance(3_000));
    await release(page, kind, 2);
    await expect(refresh(page)).toHaveAttribute('aria-busy', 'false');
    await expect(time(page, kind)).toHaveAttribute('datetime', '2023-11-14T22:13:23.000Z');
    await expect(input).toHaveValue(newer); await expect(input).toBeFocused();
    await expect(page.locator(kind === 'health' ? '[data-backup-health-feedback]' : '[data-backup-integrity-feedback]')).toContainText('newer edits');
    expect(await count(page, `save-${kind}`)).toBe(1);
    expect(await page.evaluate(() => window.__backupStatus.expensive)).toEqual([]);
  });
}
