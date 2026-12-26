/** Which timezone should this server use? Asked once, over any page, while nothing is saved
 *  (D-269 amended 2026-12-22). The whole app runs; the server's answers are a stand-in that keeps
 *  what was saved across a reload. */

import { expect, test, type Page } from '@playwright/test';
import type { ServerTimeZoneGetResponse, ServerTimeZoneSetRequest } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

test.use({ timezoneId: 'Asia/Tokyo' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const held = (key: string): string | null => sessionStorage.getItem(`stand-in.${key}`);
    const host = held('host') ?? 'UTC';
    Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
      if (method === 'schedules.list') return { result: { schedules: JSON.parse(held('schedules') ?? '[]') as unknown } };
      if (method !== 'server.timezone.get' && method !== 'server.timezone.set') return undefined;
      if (method === 'server.timezone.set') {
        const writes = JSON.parse(held('writes') ?? '[]') as unknown[];
        sessionStorage.setItem('stand-in.writes', JSON.stringify([...writes, args]));
        if (held('refuse')) {
          sessionStorage.removeItem('stand-in.refuse');
          return { error: { code: 'internal', message: 'disk full' } };
        }
        sessionStorage.setItem('stand-in.zone', (args as ServerTimeZoneSetRequest).zone!);
      }
      const zone = held('zone');
      const result: ServerTimeZoneGetResponse = { supports_timezone_compare: true,
        setting: { mode: 'fixed', zone, updated_at: zone === null ? 0 : 5 }, resolved_zone: zone ?? host, host_zone: host };
      return { result };
    } });
  });
});
installFullAppHooks();

const card = (page: Page) => page.locator('[data-recued-notify-toast]').filter({ hasText: 'Which timezone should Recued use?' });
const saved = (page: Page) => page.locator('[data-recued-notify-toast]').filter({ hasText: 'Timezone saved' });
const writes = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('stand-in.writes') ?? '[]') as unknown[]);
/** This mode keeps the browser's paired server across a load, as the real app does; the plain one pairs anew. */
const KEPT_PAIRING_URL = `${HARNESS_URL}?server_profiles=multiple`;
const load = async (page: Page, set: Record<string, string> = {}): Promise<void> => {
  await page.evaluate(values => { for (const [key, value] of Object.entries(values)) sessionStorage.setItem(`stand-in.${key}`, value); }, set);
  await page.goto(KEPT_PAIRING_URL);
  await page.waitForFunction(() => window.__app?.ready === true);
};
/** The boot's own read has been answered, so a card that was coming has come. */
const askedNothing = async (page: Page): Promise<void> => {
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('server.timezone.get'))).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(card(page)).toHaveCount(0);
};

for (const width of [390, 1280]) {
  test(`offers this browser's timezone, saves it on one press and does not ask again at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText('The server’s clock is on UTC, right now 9 hours behind this browser.');
    await expect(card(page)).toContainText('Pick the timezone you live in. It stays the same when you travel.');
    const box = (await card(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    for (const name of ['Use Asia/Tokyo', 'Keep UTC']) {
      const button = (await card(page).getByRole('button', { name, exact: true }).boundingBox())!;
      expect(button.height).toBeGreaterThanOrEqual(width === 390 ? 44 : 36);
      expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width);
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: info.outputPath(`timezone-offer-${width}-${colorScheme}.png`), animations: 'disabled' });
    }
    await card(page).getByRole('button', { name: 'Use Asia/Tokyo', exact: true }).click();
    await expect(saved(page)).toContainText('Recued now uses Asia/Tokyo.');
    await expect(card(page)).toHaveCount(0);
    expect(await writes(page)).toEqual([{ mode: 'fixed', zone: 'Asia/Tokyo', expected: { setting: null, resolved_zone: 'Asia/Tokyo' } }]);
    await load(page);
    await askedNothing(page);
  });
}

test('keeps the server’s clock when the owner says so', async ({ page }) => {
  await card(page).getByRole('button', { name: 'Keep UTC', exact: true }).click();
  await expect(saved(page)).toContainText('Recued stays on UTC.');
  expect(await writes(page)).toEqual([{ mode: 'fixed', zone: 'UTC', expected: { setting: null, resolved_zone: 'UTC' } }]);
});

test('leads to the setting for any other timezone, and is not asked again', async ({ page }) => {
  await load(page);
  await card(page).getByRole('link', { name: 'Choose another', exact: true }).click();
  const panel = page.locator('[data-recued-server-timezone-panel]');
  await expect(panel).toContainText('No timezone saved. Using the host clock (UTC).');
  await expect(card(page)).toHaveCount(0);
  await load(page);
  await askedNothing(page);
  expect(await writes(page)).toEqual([]);
});

test('an answer given beside the open setting shows in it at once', async ({ page }) => {
  await page.evaluate(() => window.__app.setHash('#settings/server/timezone'));
  const panel = page.locator('[data-recued-server-timezone-panel]');
  await expect(panel).toContainText('No timezone saved.');
  await card(page).getByRole('button', { name: 'Use Asia/Tokyo', exact: true }).click();
  await expect(panel).toContainText('Saved as Asia/Tokyo.');
});

test('a timezone saved in Settings answers the question', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(card(page)).toBeVisible();
  await page.evaluate(() => window.__app.setHash('#settings/server/timezone'));
  const panel = page.locator('[data-recued-server-timezone-panel]');
  await panel.getByRole('combobox', { name: 'Server timezone', exact: true }).fill('Europe/Berlin');
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel).toContainText('Saved as Europe/Berlin.');
  await expect(card(page)).toHaveCount(0);
});

test('closed, it stays closed; refused, it says so and can be pressed again', async ({ page }) => {
  await load(page, { refuse: '1' });
  await card(page).getByRole('button', { name: 'Use Asia/Tokyo', exact: true }).click();
  await expect(card(page)).toContainText('The timezone could not be saved. Try again.');
  await expect(card(page).getByRole('button', { name: 'Use Asia/Tokyo', exact: true })).toBeEnabled();
  await card(page).getByRole('button', { name: /^Dismiss notification/ }).click();
  await expect(card(page)).toHaveCount(0);
  await load(page);
  await askedNothing(page);
});

test('says which schedules an answer moves and which keep their clock', async ({ page }) => {
  const row = { recipe_id: 'r', publisher_id: 'p', cron_expression: '0 9 * * *', enabled: true, created_at: 1, last_run_at: null,
    next_run_at: null, last_status: null, last_error: null, instance_id: 'i' };
  await load(page, { schedules: JSON.stringify([{ ...row, schedule_id: 'a' }, { ...row, schedule_id: 'b', time_zone: 'UTC' }]) });
  await expect(card(page)).toContainText('1 schedule has no timezone of its own and will run on the one you pick.');
  await card(page).getByRole('button', { name: 'Use Asia/Tokyo', exact: true }).click();
  await expect(saved(page)).toContainText('1 schedule you already made keeps running on UTC.');
});

test('asks nothing where the two clocks always agree', async ({ page }) => {
  await load(page, { host: 'Asia/Seoul' });
  await askedNothing(page);
});
