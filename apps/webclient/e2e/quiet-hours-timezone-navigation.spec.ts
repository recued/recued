import { expect, test } from '@playwright/test';
import type { QuietHoursGetResponse, ServerTimeZoneGetResponse } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

type Scenario = 'blocked' | 'different clocks' | 'same clock';
type Reply = { result?: unknown; error?: { code: string; message: string } };
declare global { interface Window { __quietHoursTimezoneWrites: Array<{ method: string; args: unknown }> } }

// Exercise both preview branches without relying on the test runner's zone.
test.use({ timezoneId: 'America/Los_Angeles' });
let externalRequests: string[] = [];
test.beforeEach(async ({ page }) => {
  externalRequests = [];
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(HARNESS_URL).origin) return route.continue();
    externalRequests.push(route.request().url());
    return route.abort();
  });
});
installFullAppHooks();
test.afterEach(async ({ page }) => {
  expect(externalRequests).toEqual([]);
  expect(await page.evaluate(() => window.__quietHoursTimezoneWrites)).toEqual([]);
});

for (const width of [390, 1280]) {
  for (const scenario of ['blocked', 'different clocks', 'same clock'] as const) {
    test(`Quiet hours opens the timezone editor with ${scenario} at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((scenario: Scenario) => {
        window.__quietHoursTimezoneWrites = [];
        const quietHours: QuietHoursGetResponse = {
          policy: { enabled: true, from_minute: 1320, to_minute: 480, applies_to: ['notification'], updated_at: 1 },
          can_arm: scenario !== 'blocked',
          resolved_zone: scenario === 'same clock' ? 'America/Los_Angeles' : 'Asia/Hong_Kong',
        };
        const timezone: ServerTimeZoneGetResponse = {
          setting: { mode: 'fixed', zone: 'Europe/London', updated_at: 1 },
          resolved_zone: 'Europe/London', host_zone: 'Europe/London',
        };
        // Only RPC replies are fixtures; the production panel, native link,
        // hash router and Settings tabs handle the complete handoff.
        Object.assign(window, {
          __connectionsFixture: async (method: string, args: unknown): Promise<Reply | undefined> => {
            if (method === 'notification.quiet_hours.get') return { result: quietHours };
            if (method === 'server.timezone.get') return { result: timezone };
            if (method === 'notifications.describe' || method === 'notifications.describe_bridges') return { result: { rows: [] } };
            if (method === 'notification.kind_policy.get') return { result: { policies: [] } };
            if (method === 'network.local_urls') return { result: { urls: [], lan_port: 7717, public_port: 443 } };
            if (method === 'network.port_mapping') return { result: { enabled: false, support: 'unsupported' } };
            if (method === 'tls_domain.list') return { result: { entries: [] } };
            if (method.endsWith('.set') || method === 'server.setConfigField') window.__quietHoursTimezoneWrites.push({ method, args });
            return undefined;
          },
        });
        window.__app.setHash('#settings/notifications/find/quiet-hours');
      }, scenario);
      const quiet = page.locator('[data-recued-quiet-hours-panel]');
      await expect(quiet).toBeVisible();
      await expect(quiet).toHaveAttribute('data-recued-quiet-hours-state', 'ready');
      const label = scenario === 'blocked' ? 'Set the timezone'
        : scenario === 'different clocks' ? 'change Recued’s timezone' : 'Change Recued’s timezone';
      const link = quiet.getByRole('link', { name: label, exact: true });
      if (scenario === 'blocked') await expect(quiet.locator('[data-recued-quiet-hours-toggle]')).toBeDisabled();
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#settings\/server\/timezone$/);
      await expect(page.getByRole('tab', { name: 'Timezone', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tab', { name: 'Connect a device', exact: true })).toHaveAttribute('aria-selected', 'false');
      const timezone = page.locator('[data-recued-server-timezone-panel]');
      await expect(timezone).toBeVisible();
      await expect(timezone.getByRole('combobox', { name: 'Server timezone', exact: true })).toHaveValue('Europe/London');
      await expect(page.locator('[data-recued-connect-device-panel]')).toBeHidden();
      if (scenario === 'blocked') await page.screenshot({ path: info.outputPath('timezone-destination.png') });
    });
  }
}

test('checking a lost timezone save refreshes quiet hours and keeps the window draft through a failed read', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-07-09T02:30:00Z'));
  await page.evaluate(() => {
    window.__quietHoursTimezoneWrites = [];
    let failClockCheck = false;
    let timezone: ServerTimeZoneGetResponse = {
      setting: { mode: 'fixed', zone: 'America/New_York', updated_at: 1 },
      resolved_zone: 'America/New_York', host_zone: 'UTC', supports_timezone_compare: true,
    };
    Object.assign(window, {
      __connectionsFixture: async (method: string, args: unknown): Promise<Reply | undefined> => {
        if (method === 'server.timezone.get') {
          if ((args as { preview_zone?: string }).preview_zone === 'EST') {
            return { result: { ...timezone, canonical_zone: 'America/Panama' } };
          }
          return { result: timezone };
        }
        if (method === 'server.timezone.set') {
          const input = args as { zone?: string; expected?: { setting: { zone: string }; resolved_zone: string } };
          if (input.zone === 'EST' && input.expected?.setting.zone === timezone.setting.zone
            && input.expected.resolved_zone === 'America/Panama' && timezone.setting.updated_at === 1) {
            timezone = { ...timezone, setting: { mode: 'fixed', zone: 'America/Panama', updated_at: 2 }, resolved_zone: 'America/Panama' };
            failClockCheck = true;
            return { error: { code: 'timeout', message: 'Lost reply.' } };
          }
        }
        if (method === 'notification.quiet_hours.get') {
          if (failClockCheck) {
            failClockCheck = false;
            return { error: { code: 'unavailable', message: 'Clock check failed.' } };
          }
          return { result: {
            policy: { enabled: true, from_minute: 1320, to_minute: 420, applies_to: ['notification'], updated_at: 1 },
            can_arm: true, resolved_zone: timezone.resolved_zone,
          } };
        }
        if (method.endsWith('.set')) window.__quietHoursTimezoneWrites.push({ method, args });
        return undefined;
      },
    });
    window.__app.setHash('#settings/notifications/find/quiet-hours');
  });
  const quiet = page.locator('[data-recued-quiet-hours-panel]');
  const start = quiet.locator('[data-recued-quiet-hours-from]');
  await expect(quiet).toContainText('It is on now');
  await start.fill('23:30');
  await quiet.locator('[data-recued-quiet-hours-timezone-link]').click();
  const panel = page.locator('[data-recued-server-timezone-panel]');
  const input = panel.getByRole('combobox');
  const save = panel.getByRole('button', { name: 'Save', exact: true });
  await input.fill('EST');
  await input.press('Escape');
  await expect(panel).toContainText('America/Panama');
  await expect(panel).toContainText('start holding reminders');
  await save.click();
  await expect(save).toBeDisabled();
  await panel.getByRole('button', { name: 'Check saved timezone' }).click();
  await expect(input).toHaveValue('America/Panama');
  await expect(save).toBeDisabled();
  await page.goBack();
  await expect(quiet.getByRole('alert')).toContainText('Could not check quiet hours');
  await expect(quiet).not.toContainText('America/New_York');
  await expect(quiet.locator('[data-recued-quiet-hours-toggle]')).toBeDisabled();
  await quiet.getByRole('button', { name: 'Retry loading quiet hours' }).press('Enter');
  await expect(quiet).toContainText('Next, it runs');
  await expect(quiet).toContainText('America/Panama');
  await expect(quiet.locator('[data-recued-quiet-hours-toggle]')).toBeEnabled();
  await expect(start).toHaveValue('23:30');
  await expect(start).toBeFocused();
});
