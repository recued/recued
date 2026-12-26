import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test, type Page } from '@playwright/test';
import type { CloudFileListRequest, CloudFileSource, ConnectionView } from '@recued/contracts';
import { installConnectionsUxFixture } from './fixtures/connections-ux.js';
import { clickActionGlyph } from './helpers/action-glyph.js';
import { installOAuthMaintenanceFixture } from './fixtures/oauth-maintenance.js';

const origin = process.env.CONNECTIONS_UX_ORIGIN ?? HARNESS_ORIGIN;
const route = (page: Page) => page.locator('[data-recued-connections-route]');
const fileDetails = (page: Page) => route(page).getByRole('region', { name: 'File source details', exact: true });
const appsWorkspace = (page: Page) => route(page).locator('[data-connections-inventory-workspace]');
const appDetails = (page: Page) => route(page).getByRole('region', { name: 'Connection details', exact: true });
const go = async (page: Page, hash: string) => {
  await page.goto(origin + '/full-app-harness.html?settle_reads=1&oauth=ready&connection=webhooks' + hash);
  await page.waitForFunction(() => window.__app?.ready === true);
};
const pageErrors = new WeakMap<Page, Error[]>();
test.beforeEach(async ({ page }) => {
  const errors: Error[] = []; pageErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(installConnectionsUxFixture);
  await page.setViewportSize({ width: 390, height: 844 });
});
test.afterEach(async ({ page }) => {
  const errors = pageErrors.get(page) ?? [];
  expect(errors, errors.map(error => error.message).join(' | ')).toHaveLength(0);
});

test('saved app usage keeps keyboard selection and returns to its app action on close', async ({ page }) => {
  await go(page, '#chat'); await page.evaluate(installOAuthMaintenanceFixture);
  await page.evaluate(() => window.__app.setHash('#connections/others/oauth-apps'));
  const manager = page.locator('[data-saved-oauth-app-manager]');
  await manager.locator('[data-oauth-app-row="google:default"] > details > summary').click();
  const opener = manager.locator('[data-oauth-app-action="usage"][data-oauth-app-id="google:default"]');
  await opener.focus(); await opener.press('Enter');
  const review = manager.getByRole('region', { name: 'Saved app usage and secret rotation' });
  await expect(review.locator('[data-app-usage-heading]')).toBeFocused();
  const north = review.locator('[data-app-usage-copy="reporting-north"]');
  await north.focus(); await north.press('Space');
  await expect(north).not.toBeChecked(); await expect(north).toBeFocused();
  await expect(review.locator('[data-app-usage-copy="reporting-south"]')).not.toBeChecked();
  await north.press('Space'); await expect(north).toBeChecked(); await expect(north).toBeFocused();
  await review.locator('[data-app-usage-secret]').fill('synthetic-unsaved-secret');
  const close = review.getByRole('button', { name: 'Close review', exact: true });
  await close.focus(); await close.press('Enter');
  await expect(review).toHaveCount(0); await expect(opener).toBeFocused();
  await opener.press('Enter'); await expect(review.locator('[data-app-usage-secret]')).toHaveValue('');
  expect(await page.evaluate(() => window.__oauthMaintenance.requests)).not.toContain('rotate_secret');
});

test('a saved app usage read respects focus moved outside the pending review', async ({ page }) => {
  await go(page, '#chat'); await page.evaluate(installOAuthMaintenanceFixture);
  await page.evaluate(() => { window.__oauthMaintenance.holdUsage(); window.__app.setHash('#connections/others/oauth-apps'); });
  const manager = page.locator('[data-saved-oauth-app-manager]');
  await manager.locator('[data-oauth-app-row="google:default"] > details > summary').click();
  await manager.locator('[data-oauth-app-action="usage"][data-oauth-app-id="google:default"]').click();
  const review = manager.getByRole('region', { name: 'Saved app usage and secret rotation' });
  await expect(review.getByRole('status')).toHaveText('Reading local app usage…');
  const outside = route(page).getByRole('searchbox', { name: 'Search connections', exact: true });
  await outside.focus(); await page.evaluate(() => window.__oauthMaintenance.releaseUsage());
  await expect(review.locator('[data-app-usage-copy]')).toHaveCount(3);
  await expect(outside).toBeFocused();
  expect(await page.evaluate(() => window.__oauthMaintenance.requests)).not.toContain('rotate_secret');
});

for (const outsideFocus of [false, true]) for (const [lane, method, retryName, readySelector] of [
  ['mail', 'collection.mail.list', 'Refresh mailboxes', '.accounts-row'],
  ['others', 'collection.connection.list', 'Refresh connections', '.connections-row'],
] as const) test(`${lane} inventory retry ${outsideFocus ? 'respects outside focus' : 'keeps keyboard focus and one read'}`, async ({ page }) => {
    await go(page, '#chat');
    await page.evaluate(method => {
      const hook = window as Window & { __connectionsFixture: (method: string, args: unknown) => Promise<{
        result?: unknown; error?: { code: string; message: string };
      } | undefined> };
      const previous = hook.__connectionsFixture; let failed = false;
      hook.__connectionsFixture = async (name, args) => {
        if (name === method && !failed) { failed = true; return { error: { code: 'UNAVAILABLE', message: 'The connection inventory could not be read.' } }; }
        return previous(name, args);
      };
    }, method);
    await page.evaluate(lane => window.__app.setHash('#connections/' + lane), lane);
    await expect(route(page).getByRole('alert').filter({ hasText: 'The connection inventory could not be read.' })).toBeVisible();
    await expect(route(page).locator(readySelector)).toHaveCount(0);
    const before = await page.evaluate(method => { window.__app.holdRpcResponses?.(method); return window.__app.rpcCallCount(method); }, method);
    const retry = route(page).getByRole('button', { name: retryName, exact: true });
    await expect(retry).toBeVisible();
    await retry.focus(); await retry.press('Enter');
    await expect(retry).toHaveAttribute('aria-disabled', 'true'); await expect(retry).toBeFocused();
    await retry.press('Enter');
    expect(await page.evaluate(method => window.__app.rpcCallCount(method), method)).toBe(before + 1);
    const outside = route(page).getByRole('link', { name: 'Calendar', exact: true });
    if (outsideFocus) await outside.focus();
    await expect.poll(() => page.evaluate(method => window.__app.releaseRpcResponses?.(method), method)).toBe(1);
    await expect(route(page).locator(readySelector).first()).toBeVisible();
    await expect(retry).toHaveCount(0);
    if (outsideFocus) await expect(outside).toBeFocused();
    else await expect(route(page).locator(lane === 'mail' ? '[data-action="accounts-open-detail"]' : '[data-action="connections-open-add"]').first()).toBeFocused();
});

test('refreshing migration results retains keyboard focus and the completed outcome', async ({ page }) => {
  await go(page, '#connections/others');
  const tool = route(page).locator('[data-recued-connections-tool="bulk-migration"]');
  await tool.locator(':scope > summary').click();
  await tool.locator('[data-recued-bulk-authentication]').click();
  const panel = tool.locator('.connections-bulk-migration');
  await panel.locator('[data-bulk-resume]').click();
  await expect(panel).toContainText('Migration: completed. 1 switched, 0 ready.');
  await expect(panel.locator('[data-bulk-action="apply"]')).toBeDisabled();
  const refresh = panel.getByRole('button', { name: 'Refresh results', exact: true });
  await refresh.focus(); await refresh.press('Enter');
  await expect(panel).toContainText('Fixture observation 2');
  await expect(refresh).toBeFocused();
  await expect(panel).toContainText('Migration: completed. 1 switched, 0 ready.');
  await expect(panel).toContainText('Kept saved authentication (HTTP 403)');
  await expect(panel.locator('[data-bulk-action="apply"]')).toBeDisabled();
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('connections and Add lead the page while the repair summary and administration stay compact', async ({ page }) => {
  await go(page, '#connections/others');
  const add = route(page).getByRole('button', { name: '+ Add Connection', exact: true }); await expect(add).toBeVisible();
  expect((await add.boundingBox())!.y).toBeLessThan(600);
  await expect(route(page).locator('.reconnect-worklist-disclosure')).not.toHaveAttribute('open', '');
  await expect(route(page).locator('[data-recued-connections-advanced]')).toBeVisible();
  await expect(route(page).locator('[data-recued-connections-tool][open]')).toHaveCount(0);
  expect((await route(page).locator('[data-recued-connections-advanced]').boundingBox())!.y).toBeGreaterThan((await add.boundingBox())!.y);
  await expect(route(page).getByRole('button', { name: 'Manage OAuth brokers', exact: true })).not.toBeVisible();
  await route(page).getByRole('searchbox', { name: 'Search connections' }).fill('no-such-connection');
  await expect(route(page)).toContainText('No connections match these filters.');
  await expect(route(page).getByRole('searchbox')).toBeFocused();
  await route(page).getByRole('searchbox').fill('Work spreadsheets');
  await expect(route(page).locator('.connections-row')).toHaveCount(1);
  await expect(route(page).locator('.connections-row-name')).toHaveText('Work spreadsheets');
});

const openAppsWorkspace = async (page: Page): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await go(page, '#chat');
  await page.evaluate(() => {
    const now = 1_700_000_000_000;
    const rows: ConnectionView[] = Array.from({ length: 32 }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return {
        kind: 'api', name: `workspace-${number}`, display_name: `Workspace API ${number}`,
        auth_type: 'bearer', vendor: index === 30 ? 'hubspot' : 'google', base_url: 'https://api.example.test',
        health: index === 31 ? { status: 'auth_failed' } : { status: 'ok', last_probed_at: now }, updated_at: now,
        ...(number === '24' ? { bound_pack_slugs: ['workspace-inventory'] } : {}),
      };
    });
    rows.push(
      { kind: 'api', name: 'shared', display_name: 'Shared API', auth_type: 'bearer', base_url: 'https://api.example.test', updated_at: now },
      { kind: 'mcp', name: 'shared', display_name: 'Shared MCP', endpoint: 'https://mcp.example.test', updated_at: now },
    );
    const base = window.__connectionsFixture!;
    window.__connectionsFixture = async (method, input) => {
      if (method === 'collection.connection.list') return { result: { connections: rows } };
      if (method === 'packs.list') return { result: { packs: [{
        slug: 'workspace-inventory', name: 'Workspace inventory pack', installed: true,
      }] } };
      if (method === 'collection.connection.probe') {
        const { kind } = input as { kind: string };
        const health = kind === 'api'
          ? { status: 'unknown', last_error: 'http_status_500', last_probed_at: now }
          : { status: 'ok', last_probed_at: now };
        return { result: { health } };
      }
      return base(method, input);
    };
    window.__app.setHash('#connections/others');
  });
};

test('desktop Apps & APIs restores the exact connection, filters, focus and scroll through Back and Forward', async ({ page }) => {
  await openAppsWorkspace(page);
  const workspace = appsWorkspace(page);
  const roster = workspace.getByRole('region', { name: 'Connections', exact: true });
  const details = appDetails(page);
  const filters = roster.getByRole('group', { name: 'Filter connections', exact: true });
  const query = filters.getByRole('searchbox', { name: 'Search connections', exact: true });
  const vendor = filters.getByRole('combobox', { name: 'Vendor', exact: true });
  const status = filters.getByRole('combobox', { name: 'Status', exact: true });
  await expect(roster.getByRole('listitem')).toHaveCount(34);
  await expect(roster.getByRole('heading', { name: 'MCP (1)', exact: true })).toBeVisible();
  await query.fill('Workspace API');
  await vendor.selectOption('google');
  await status.selectOption('checked');
  await expect(roster.getByRole('listitem')).toHaveCount(30);
  await roster.getByRole('button', { name: /^Workspace API 23\b/ }).press('Enter');
  await expect(details.getByRole('heading', { name: 'Workspace API 23', exact: true })).toBeFocused();
  const selected = roster.getByRole('button', { name: /^Workspace API 24\b/ });
  await selected.scrollIntoViewIfNeeded();
  await selected.focus();
  const scroll = () => workspace.evaluate(root => ({
    roster: root.querySelector('[data-connection-roster-rows]')?.scrollTop,
    page: root.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  const savedPosition = await scroll();
  expect(savedPosition.roster).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#connections\/others\/connection\/api\/workspace-24$/);
  const heading = details.getByRole('heading', { name: 'Workspace API 24', exact: true });
  await expect(heading).toBeFocused();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(details.getByText('Bearer token', { exact: true })).toBeVisible();
  await expect(details.getByText('2023-11-14 22:13 UTC', { exact: true })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Test connection', exact: true })).toBeVisible();
  await expect(details.getByRole('link', { name: 'Workspace inventory pack', exact: true })).toBeVisible();
  const rosterBounds = (await roster.boundingBox())!;
  expect(rosterBounds.x + rosterBounds.width).toBeLessThan((await details.boundingBox())!.x);

  await page.goBack();
  await expect(page).toHaveURL(/#connections\/others$/);
  await expect(selected).toBeFocused();
  await expect(query).toHaveValue('Workspace API');
  await expect(vendor).toHaveValue('google');
  await expect(status).toHaveValue('checked');
  await expect.poll(scroll).toEqual(savedPosition);
  await page.goForward();
  await expect(heading).toBeFocused();
  await details.getByRole('button', { name: 'Close details', exact: true }).press('Enter');
  await expect(selected).toBeFocused();
  await expect.poll(scroll).toEqual(savedPosition);
  await page.goForward();
  await expect(heading).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(workspace).toHaveCount(0);
  await expect(heading).toBeVisible();
  await details.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  const mobileProbe = route(page).locator('[data-action="connections-probe"][data-name="workspace-24"]');
  await expect(mobileProbe).toBeFocused();
  await expect(mobileProbe).toBeInViewport();
});

test('desktop Apps & APIs keeps out-of-order tests with the exact connection while switching rows', async ({ page }) => {
  await openAppsWorkspace(page);
  const rowA = appsWorkspace(page).getByRole('button', { name: /^Shared API\b/ });
  const rowB = appsWorkspace(page).getByRole('button', { name: /^Shared MCP\b/ });
  const details = appDetails(page);
  const probe = details.getByRole('button', { name: 'Test connection', exact: true });
  const method = 'collection.connection.probe';
  const initialCalls = await page.evaluate(rpc => {
    window.__app.holdRpcResponses!(rpc);
    return window.__app.rpcCallCount(rpc);
  }, method);
  await rowA.press('Enter');
  await probe.press('Enter');
  await expect(details.getByRole('button', { name: 'Testing…', exact: true })).toBeFocused();
  await expect(rowA).toContainText('Testing…');
  await page.goBack();
  await expect(rowA).toBeFocused();
  await expect(rowA).toContainText('Testing…');
  await page.goForward();
  await expect(details.getByRole('heading', { name: 'Shared API', exact: true })).toBeFocused();
  await rowB.press('Enter');
  await expect(probe).toBeEnabled();
  await probe.press('Enter');
  await expect(rowB).toContainText('Testing…');
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(initialCalls + 2);

  await page.evaluate(rpc => window.__app.releaseRpcResponses!(rpc, 1), method);
  await expect(details).toContainText('Last checked for mcp/shared: ok.');
  await expect(rowA).toContainText('Testing…');
  await expect(probe).toBeFocused();
  await page.evaluate(rpc => window.__app.releaseRpcResponses!(rpc, 0), method);
  await expect(rowA).not.toContainText('Testing…');
  await expect(details).not.toContainText('HTTP 500');
  await expect(probe).toBeFocused();
  await rowA.press('Enter');
  await expect(details).toContainText('Last checked for api/shared: needs attention.');
  await expect(details).toContainText('HTTP 500');
  await rowB.press('Enter');
  await expect(details).toContainText('Last checked for mcp/shared: ok.');
});

test('mail broker setup carries its provider and required permissions and returns without losing choices', async ({ page }) => {
  await go(page, '#connections/mail'); await route(page).getByRole('button', { name: '+ Connect mailbox', exact: true }).click();
  await route(page).locator('[data-provider="gmail"]').click();
  await expect(route(page).locator('[data-acct-field="auth_method"]')).toHaveValue('direct');
  await route(page).locator('[data-acct-field="name"]').fill('personal-mail');
  await route(page).locator('[data-acct-field="send_enabled"]').selectOption('true');
  await route(page).locator('[data-acct-field="auth_method"]').selectOption('managed_oauth');
  await route(page).getByRole('button', { name: 'Set up broker connection', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/others\/enroll\/google$/);
  await expect(route(page).locator('[data-conn-field="config.base_url"]')).toHaveValue('https://gmail.googleapis.com');
  await expect(route(page).locator('[data-conn-field="auth.scopes"]')).toHaveValue(/gmail\.readonly/);
  await expect(route(page).locator('[data-conn-field="auth.scopes"]')).toHaveValue(/gmail\.send/);
  await route(page).getByRole('button', { name: 'Return to mailbox setup', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/mail$/);
  await expect(route(page).locator('[data-acct-field="name"]')).toHaveValue('personal-mail');
  await expect(route(page).locator('[data-acct-field="send_enabled"]')).toHaveValue('true');
  await expect(route(page).locator('[data-acct-field="auth_method"]')).toHaveValue('managed_oauth');
});

test('native setup warns before leaving an unfinished form and opens the saved-app manager on purpose', async ({ page }) => {
  await go(page, '#connections/mail'); await route(page).getByRole('button', { name: '+ Connect mailbox', exact: true }).click(); await route(page).locator('[data-provider="gmail"]').click();
  await route(page).locator('[data-acct-field="name"]').fill('personal-mail');
  await route(page).getByRole('button', { name: 'Manage saved apps', exact: true }).click();
  await expect(page).toHaveURL(/#connections\/others\/oauth-apps$/);
  await expect(route(page).getByRole('button', { name: 'Add OAuth app', exact: true })).toBeVisible();
  await route(page).getByRole('button', { name: 'Return to mailbox setup', exact: true }).click();
  await expect(route(page).locator('[data-acct-field="name"]')).toHaveValue('personal-mail');
  const dialog = page.waitForEvent('dialog').then(async prompt => { expect(prompt.message()).toContain('Discard this account setup'); await prompt.dismiss(); });
  await route(page).getByRole('link', { name: 'Calendar', exact: true }).click(); await dialog;
  await expect(route(page).locator('[data-acct-field="name"]')).toHaveValue('personal-mail');
});

for (const provider of ['gcal', 'graph']) test(`calendar ${provider} broker setup retains its name and derives the required service scopes`, async ({ page }) => {
  await go(page, '#connections/calendar'); await route(page).getByRole('button', { name: '+ Connect calendar', exact: true }).click();
  await route(page).locator(`[data-provider="${provider}"]`).click();
  await route(page).locator('[data-acct-field="name"]').fill('personal-calendar');
  await route(page).locator('[data-acct-field="auth_method"]').selectOption('managed_oauth');
  await route(page).locator('[data-acct-field="write_enabled"]').selectOption('false');
  await route(page).getByRole('button', { name: 'Set up broker connection', exact: true }).click();
  await expect(route(page).locator('[data-conn-field="config.base_url"]')).toHaveValue(provider === 'gcal' ? 'https://www.googleapis.com/calendar/v3' : 'https://graph.microsoft.com/v1.0');
  await expect(route(page).locator('[data-conn-field="auth.scopes"]')).toHaveValue(provider === 'gcal' ? 'https://www.googleapis.com/auth/calendar.readonly' : 'Calendars.Read User.Read offline_access');
  await route(page).getByRole('button', { name: 'Return to calendar setup', exact: true }).click();
  await expect(route(page).locator('[data-acct-field="name"]')).toHaveValue('personal-calendar');
  await expect(route(page).locator('[data-acct-field="write_enabled"]')).toHaveValue('false');
});

test('IMAP credentials can fail verification, retry and save while retaining the account', async ({ page }) => {
  await go(page, '#connections/mail/work-imap');
  await route(page).getByRole('button', { name: 'Update credentials', exact: true }).click();
  await expect(route(page).locator('[data-account-password-heading]')).toBeFocused();
  const field = route(page).locator('[data-account-password-field="password"]'); await field.fill('invalid');
  await route(page).getByRole('button', { name: 'Verify and save credentials', exact: true }).click();
  await expect(route(page).getByRole('alert')).toContainText('Saved credentials were kept');
  await expect(field).toHaveValue('invalid'); await field.fill('fixture-new-password');
  await route(page).getByRole('button', { name: 'Verify and save credentials', exact: true }).click();
  await expect(route(page)).toContainText('Credentials verified and saved.'); await expect(field).toHaveValue('');
  await expect(route(page).locator('[data-authentication-repairs-summary]')).toHaveText('Needs attention (1)');
  await expect(route(page).locator('[data-accounts-detail-heading]')).toHaveText('work-imap');
  await route(page).locator('[data-account-password-action="close"]').click();
  await expect(route(page).getByRole('button', { name: 'Update credentials', exact: true })).toBeFocused();
});

test('D-410 ruling 28 — an IMAP mailbox\'s sender check draws once its read lands, keeping focus; Pin it hands focus on', async ({ page }) => {
  // Held, so the page is seen before the read lands and again after: a read that never lands tests only the first.
  await page.goto(origin + '/full-app-harness.html?settle_reads=1&oauth=ready&connection=webhooks&hold_rpc=collection.mail.checker_pin.get'
    + '#connections/mail/work-imap');
  await page.waitForFunction(() => window.__app?.ready === true);
  const heading = route(page).locator('[data-accounts-detail-heading]');
  await expect(heading).toHaveText('work-imap');
  await heading.focus();
  const section = route(page).locator('[data-accounts-checker-pin]');
  await expect(section).toHaveCount(0);
  await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.mail.checker_pin.get'));
  await expect(section).toHaveAttribute('data-state', 'unpinned');
  await expect(heading).toBeFocused();
  // Pin it from the keyboard: the code shows, and focus moves on to what comes next rather than falling to the page.
  await section.getByRole('button', { name: 'Pin it', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(section.locator('[data-accounts-checker-pin-code]')).toHaveText('204811');
  await expect(section.getByRole('button', { name: 'Check again', exact: true })).toBeFocused();
});

test('CalDAV credential repair retains its calendar and hides SMTP fields', async ({ page }) => {
  await go(page, '#connections/calendar/work-caldav'); await route(page).getByRole('button', { name: 'Update credentials', exact: true }).click();
  await expect(route(page).locator('[data-account-password-field="smtp"]')).toHaveCount(0);
  await route(page).locator('[data-account-password-field="password"]').fill('fixture-new-password');
  await route(page).getByRole('button', { name: 'Verify and save credentials', exact: true }).click();
  await expect(route(page)).toContainText('Credentials verified and saved.'); await expect(route(page).locator('[data-accounts-detail-heading]')).toHaveText('work-caldav');
});

test('API authentication is a row action and HTTP errors never look like successful access checks', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 844 });
  await go(page, '#connections/others');
  const row = route(page).locator('[data-conn-key="api/sheets-work"]').first();
  await row.getByRole('button', { name: 'Manage authentication', exact: true }).click();
  await expect(route(page).locator('[data-manage-authentication]')).toBeVisible();
  await expect(route(page).locator('[data-connection-dialog-heading]')).toBeFocused();
  await expect(route(page).locator('[data-connection-dialog-heading]')).toHaveText('Manage authentication for Work spreadsheets');
  expect(await route(page).evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await expect(route(page)).toContainText('Re-authorize current sign-in');
  await go(page, '#connections/mail'); await go(page, '#connections/others');
  await route(page).locator('[data-action="connections-probe"][data-name="sheets-work"]').click();
  await expect(route(page)).toContainText('Service responded with HTTP 500. Access was not verified.');
  await expect(route(page).locator('[data-action="connections-probe"][data-name="sheets-work"]')).toBeFocused();
});

test('Files lists local and cloud sources with direct browse and authentication actions', async ({ page }) => {
  await go(page, '#connections/file');
  await expect(route(page)).toContainText('documents'); await expect(route(page)).toContainText('Work Drive'); await expect(route(page)).toContainText('Archive bucket');
  await expect(route(page).getByRole('link', { name: 'Browse files', exact: true }).first()).toHaveAttribute('href', '#data/files/source/remote%3Adrive-work');
  await expect(route(page).getByRole('link', { name: 'Manage authentication', exact: true }).first()).toHaveAttribute('href', '#connections/others/switch-file-authentication/api/drive-work');
  await expect(route(page).getByRole('link', { name: 'Manage authentication', exact: true }).last()).toHaveAttribute('href', '#connections/others/review-access/api/s3-archive');
  await route(page).locator('.accounts-cloud-connect>summary').click();
  await expect(route(page).getByRole('link', { name: 'Amazon S3', exact: true })).toHaveAttribute('href', '#connections/others/enroll/s3');
  await route(page).getByRole('searchbox').fill('Work Drive'); await expect(route(page).locator('.accounts-row')).toHaveCount(1);
  await expect(route(page).getByRole('searchbox')).toBeFocused();
});

test('changes the path of a local folder only after reviewing the current preview', async ({ page }) => {
  await go(page, '#chat');
  await page.evaluate(() => {
    const base = window.__connectionsFixture!;
    let applied = false;
    const requests: unknown[] = [];
    Object.assign(window, { __folderPathChanges: requests });
    window.__connectionsFixture = async (method, input) => {
      if (method === 'collection.listInstances') {
        const response = await base(method, input);
        const { instances } = response!.result as { instances: Array<{ slug: string }> };
        return { result: { instances: instances.map(row => row.slug === 'documents' ? { ...row, file_folder_path_available: true } : row) } };
      }
      const request = input as { slug: string; path: string; revision?: string };
      if (method === 'collection.file.folder_path.preview') {
        if (!request.path.startsWith('/volume/'))
          return { error: { code: 'probe_failed', message: 'Recued could not read the destination folder.' } };
        return { result: { current_path: '/original/documents', path: request.path, revision: request.path,
          present: 2, changed: 1, missing: 1, added: 0,
          examples: [{ path: 'old.txt', change: 'missing' }, { path: 'brief.txt', change: 'changed' }] } };
      }
      if (method === 'collection.file.folder_path.apply') {
        requests.push(request);
        if (!applied) {
          applied = true;
          return { error: { code: 'resource_changed', message: 'The destination changed. Preview the folder again.' } };
        }
        return { result: { path: request.path } };
      }
      return base(method, input);
    };
    window.__app.setHash('#connections/file/documents');
  });

  const opener = route(page).getByRole('button', { name: 'Change folder path…', exact: true });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Change folder path', exact: true });
  const input = dialog.getByRole('searchbox', { name: 'New folder path' });
  const preview = dialog.getByRole('button', { name: 'Preview folder', exact: true });
  const confirm = dialog.getByRole('button', { name: 'Change folder path', exact: true });
  await expect(input).toBeFocused();
  await input.fill('/missing/path');
  await preview.click();
  await expect(dialog.getByRole('status')).toContainText('could not read the destination');
  await input.fill('/volume/documents');
  await preview.click();
  await expect(dialog.getByText('old.txt', { exact: true })).toBeVisible();
  await expect(confirm).toBeFocused();
  await input.fill('/volume/moved');
  await expect(confirm).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(opener).toBeFocused();

  await opener.press('Enter');
  await input.fill('/volume/moved');
  await preview.click();
  await confirm.click();
  await expect(dialog.getByRole('status')).toContainText('Preview the folder again');
  await expect(confirm).toHaveCount(0);
  await preview.click();
  await confirm.click();
  await expect(dialog.getByRole('status')).toContainText('Folder path changed to /volume/moved');
  await dialog.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(opener).toBeFocused();
  const requests = await page.evaluate(() => (window as Window & { __folderPathChanges?: unknown[] }).__folderPathChanges);
  expect(requests).toEqual(Array.from({ length: 2 }, () => ({ slug: 'documents', path: '/volume/moved', revision: '/volume/moved' })));
  await expect(route(page).getByRole('link', { name: 'Browse files', exact: true }).first()).toHaveAttribute('href', '#data/files/source/documents');
});

test('desktop Files opens the exact local and cloud sources and restores the workspace on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await go(page, '#chat');
  await page.evaluate(() => {
    const base = window.__connectionsFixture!;
    window.__connectionsFixture = async (method, input) => {
      if (method === 'data.file.attachments.sources') {
        const reply = await base(method, input);
        const { sources } = reply!.result as { sources: CloudFileSource[] };
        const projects = Array.from({ length: 32 }, (_, index): CloudFileSource => ({
          source_id: `projects/${index + 1}`, label: `Work projects ${index + 1}`, provider: 'google',
          authentication_connection: 'drive-work', last_synced_at: 1_700_000_000_000, stale: index === 31,
        }));
        return { result: { sources: [...sources, ...projects] } };
      }
      if (method === 'data.file.attachments.remote.list') {
        const { source_id } = input as CloudFileListRequest;
        return { result: { files: [{
          record_id: 'file:remote:source-fixture', source_id,
          filename: source_id === 'projects/24' ? 'Project 24 report.txt' : 'Other source.txt',
          selection_revision: 'fixture',
        }] } };
      }
      if (method === 'collection.list' && (input as { slug?: string } | undefined)?.slug === 'documents') {
        return { result: { records: [] } };
      }
      return base(method, input);
    };
    window.__app.setHash('#connections/file/documents');
  });
  const workspace = route(page).locator('[data-accounts-workspace]');
  const roster = workspace.getByRole('region', { name: 'File sources', exact: true });
  const details = fileDetails(page);
  const browse = details.getByRole('link', { name: 'Browse files', exact: true });
  await expect(details.getByRole('heading', { name: 'documents', exact: true })).toBeVisible();
  await expect(details.getByText('Local folder', { exact: true })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Re-sync', exact: true })).toBeVisible();
  await expect(browse).toHaveAttribute('href', '#data/files/source/documents');
  await browse.press('Enter');
  await expect(page).toHaveURL(/#data\/files\/source\/documents$/);
  await expect(page.locator('[data-collection-slug="documents"]')).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/#connections\/file\/documents$/);
  await expect(browse).toBeFocused();
  await details.getByRole('button', { name: 'Close details', exact: true }).press('Enter');

  const filters = roster.getByRole('group', { name: 'Filter connections', exact: true });
  const query = filters.getByRole('searchbox', { name: 'Search connections', exact: true });
  const provider = filters.getByRole('combobox', { name: 'Provider', exact: true });
  const status = filters.getByRole('combobox', { name: 'Status', exact: true });
  await query.fill('Work projects');
  await provider.selectOption('google');
  await status.selectOption('healthy');
  await expect(roster.getByRole('listitem')).toHaveCount(31);
  const selected = roster.getByRole('button', { name: /^Work projects 24\b/ });
  await selected.scrollIntoViewIfNeeded();
  await selected.press('Enter');
  const heading = details.getByRole('heading', { name: 'Work projects 24', exact: true });
  await expect(heading).toBeFocused();
  await expect(details.getByText('Metadata available', { exact: true })).toBeVisible();
  await expect(details.getByText('Last synced', { exact: true })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(details.getByRole('link', { name: 'Manage authentication', exact: true }))
    .toHaveAttribute('href', '#connections/others/switch-file-authentication/api/drive-work');
  const rosterBounds = (await roster.boundingBox())!;
  expect(rosterBounds.x + rosterBounds.width).toBeLessThan((await details.boundingBox())!.x);
  const scroll = () => workspace.evaluate(root => ({
    roster: root.querySelector('.accounts-rows')?.scrollTop,
    page: root.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  await browse.scrollIntoViewIfNeeded();
  await browse.focus();
  const savedScroll = await scroll();
  expect(savedScroll.roster).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#data\/files\/source\/remote%3Aprojects%2F24$/);
  await expect(page.getByText('Project 24 report.txt', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#connections\/file\/remote%3Aprojects%2F24$/);
  await expect(browse).toBeFocused();
  await expect(selected).toHaveAttribute('aria-current', 'true');
  await expect(query).toHaveValue('Work projects');
  await expect(provider).toHaveValue('google');
  await expect(status).toHaveValue('healthy');
  await expect.poll(scroll).toEqual(savedScroll);

  await page.goBack();
  await expect(page).toHaveURL(/#connections\/file$/);
  await expect(selected).toBeFocused();
  await expect.poll(scroll).toEqual(savedScroll);
  await page.goForward();
  await expect(heading).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(workspace).toHaveCount(0);
  await expect(route(page).getByRole('heading', { name: 'Work projects 24', exact: true })).toBeVisible();
  await route(page).getByRole('button', { name: 'Back', exact: true }).press('Enter');
  const phoneBrowse = route(page).getByRole('link', { name: 'Browse files', exact: true })
    .and(page.locator('[href="#data/files/source/remote%3Aprojects%2F24"]'));
  await expect(phoneBrowse).toBeFocused();
  await expect(phoneBrowse).toBeInViewport();
});

test('saving a connection shows the HTTP result of its follow-up check and asks which packs may use it, in view on a phone', async ({ page }) => {
  await go(page, '#connections/others'); await route(page).getByRole('button', { name: '+ Add Connection', exact: true }).click();
  await route(page).locator('[data-action="connections-pick-kind"][data-kind="api"]').click();
  await route(page).locator('[data-conn-field="name"]').fill('example-api');
  await route(page).locator('[data-conn-field="display_name"]').fill('Example service');
  await route(page).locator('[data-conn-field="config.base_url"]').fill('https://api.example.test');
  await route(page).locator('[data-conn-field="auth.token"]').fill('fixture-api-token');
  await clickActionGlyph(page, route(page).getByRole('button', { name: 'Save and test', exact: true }));
  await expect(route(page)).toContainText('Service responded with HTTP 500. Access was not verified.');
  await expect(route(page).locator('.connections-row-name')).toContainText(['Example service']);
  await expect(route(page).getByRole('button', { name: '+ Add Connection', exact: true })).toBeFocused();
  await expect(route(page).locator('[data-recued-signin-offer="example-api"]')).toBeInViewport({ ratio: 1 });
});

test('a new connection under a saved name waits for an answer, and the keyboard stays in the question', async ({ page }) => {
  await go(page, '#connections/others'); await route(page).getByRole('button', { name: '+ Add Connection', exact: true }).click();
  await route(page).locator('[data-action="connections-pick-kind"][data-kind="api"]').click();
  const name = route(page).locator('[data-conn-field="name"]');
  await name.fill('sheets-work');
  await route(page).locator('[data-conn-field="display_name"]').fill('Second account');
  await route(page).locator('[data-conn-field="config.base_url"]').fill('https://api.example.test');
  await route(page).locator('[data-conn-field="auth.token"]').fill('fixture-api-token');
  await route(page).getByRole('button', { name: 'Save and test', exact: true }).press('Enter');

  const question = page.getByRole('alertdialog', { name: 'You already have a connection named “sheets-work”', exact: true });
  const back = question.getByRole('button', { name: 'Go back', exact: true });
  const keep = question.getByRole('button', { name: 'Keep both', exact: true });
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 }); await expect(keep).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Shift+Tab'); await expect(keep).toBeFocused();
  await page.keyboard.press('Tab'); await expect(back).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0); await expect(name).toBeFocused();
});

test('saved app and API editor transitions retain keyboard focus', async ({ page }) => {
  await go(page, '#connections/others/oauth-apps'); await expect(route(page).getByRole('button', { name: 'Add OAuth app', exact: true })).toBeInViewport();
  await route(page).getByRole('button', { name: 'Add OAuth app', exact: true }).click();
  const issuer = route(page).locator('[data-oauth-app-field="issuer"]'); await issuer.focus(); await issuer.selectOption('microsoft'); await expect(issuer).toBeFocused();
  await route(page).locator('[data-oauth-app-action="cancel-edit"]').click(); await expect(route(page).getByRole('button', { name: 'Add OAuth app', exact: true })).toBeFocused();
  await route(page).getByRole('button', { name: '+ Add Connection', exact: true }).click(); await expect(route(page).locator('[data-connection-dialog-heading]')).toBeFocused();
  await route(page).locator('[data-action="connections-pick-kind"][data-kind="api"]').click(); await expect(route(page).locator('[data-connection-dialog-heading]')).toBeFocused();
  await expect(route(page).locator('[data-action="connections-choose-auth"][data-auth-type="oauth2_refresh"]')).toContainText('Recued direct OAuth');
  await route(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  const edit = route(page).locator('.connections-row[data-conn-key="api/sheets-work"]')
    .getByRole('button', { name: 'Edit', exact: true });
  await clickActionGlyph(page, edit);
  await expect(route(page).locator('[data-connection-dialog-heading]')).toBeFocused();
  await expect(route(page).locator('[data-conn-field="name"]')).toHaveValue('sheets-work');
  await route(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route(page).locator('[data-connection-dialog-heading]')).toHaveCount(0);
  await edit.focus();
  await page.keyboard.press('Enter');
  await expect(route(page).locator('[data-connection-dialog-heading]')).toBeFocused();
  await route(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(edit).toBeFocused();
});

test('cloud sources remain usable when the independent local-folder inventory fails', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/full-app-harness.html?settle_reads=1&oauth=ready&local_files=failed#connections/file');
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(route(page)).toContainText('Local folders could not be loaded.');
  await route(page).getByRole('button', { name: /^Archive bucket\b/ }).click();
  const details = fileDetails(page);
  await expect(details.getByText('Sync needs refresh', { exact: true })).toBeVisible();
  await expect(details.getByRole('link', { name: 'Manage authentication', exact: true }))
    .toHaveAttribute('href', '#connections/others/review-access/api/s3-archive');
  const browse = details.getByRole('link', { name: 'Browse files', exact: true });
  await expect(browse).toHaveAttribute('href', '#data/files/source/remote%3Aarchive');
  await page.evaluate(() => window.__app.holdRpcResponses?.('collection.listInstances'));
  const refresh = route(page).getByRole('button', { name: 'Refresh file sources', exact: true });
  await refresh.press('Enter');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(browse).toBeVisible();
  await page.evaluate(() => window.__app.releaseRpcResponses?.('collection.listInstances'));
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeEnabled();
  await expect(browse).toBeVisible();
  await expect(route(page)).not.toContainText('Add your first file source');
});

test('webhook configuration stays secondary and New webhook fits a narrow header', async ({ page }) => {
  await go(page, '#connections/webhooks');
  const button = route(page).getByRole('button', { name: 'New webhook', exact: true }); await expect(button).toBeVisible();
  const box = (await button.boundingBox())!; expect(box.width).toBeGreaterThan(90); expect(box.height).toBeLessThan(50);
  await route(page).getByRole('button', { name: /^Signed test deliveries/ }).click();
  await expect(route(page).getByText('Configuration and delivery rules', { exact: true })).toBeVisible();
  await expect(route(page).locator('[data-recued-webhooks-endpoint]')).not.toBeVisible();
  await route(page).getByRole('button', { name: 'Back to webhooks' }).click();
  await route(page).getByRole('searchbox', { name: 'Search webhooks', exact: true }).fill('no-such-webhook');
  await expect(route(page)).toContainText('No webhooks match these filters.'); await expect(route(page).getByRole('searchbox')).toBeFocused();
});

for (const setup of ['profile', 'integration'] as const) test(`broker ${setup} Cancel restores its opener and clears credential fields`, async ({ page }) => {
  await go(page, '#connections/others');
  const card = route(page).locator('[data-recued-connections-tool="managed-sign-in"]');
  await card.locator(':scope > summary').click();
  await card.getByRole('button', { name: 'Manage OAuth brokers', exact: true }).click();
  const panel = card.locator('.connections-managed-oauth');
  if (setup === 'integration') await panel.locator('[data-managed-field="profile"]').selectOption('nango-work');
  const opener = panel.locator(`[data-managed-action="${setup === 'profile' ? 'add' : 'add-integration'}"]`);
  await opener.focus(); await opener.press('Enter');
  const editor = panel.locator('.managed-oauth-editor');
  if (setup === 'profile') {
    await editor.locator('[data-managed-field="label"]').fill('Trial broker');
    await editor.locator('[data-managed-field="key"]').fill('fixture-only-key');
  } else {
    await editor.locator('[data-managed-field="app"]').selectOption('custom');
    await editor.locator('[data-managed-field="client-id"]').fill('fixture-only-client');
    await editor.locator('[data-managed-field="client-secret"]').fill('fixture-only-secret');
  }
  const discard = page.waitForEvent('dialog').then(async prompt => {
    expect(prompt.message()).toContain('Discard this'); await prompt.accept();
  });
  const cancel = editor.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus(); await cancel.press('Enter'); await discard;
  await expect(editor).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await expect(editor).toBeVisible();
  if (setup === 'profile') await expect(editor.locator('[data-managed-field="key"]')).toHaveValue('');
  else {
    await expect(editor.locator('[data-managed-field="app"]')).toHaveValue('shared');
    await expect(editor.locator('[data-managed-field="client-secret"]')).toHaveCount(0);
  }
});
