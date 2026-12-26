/** D-426 § 6 — the real finder, tab order, field focus and narrow layout. */
import { expect, test } from '@playwright/test';
import { HARNESS_URL } from './helpers/full-app.js';

test('An owner finds and manages a path with the keyboard', async ({ page, browserName }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(HARNESS_URL).origin
    ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const status = { reception_public: true, public_port: { port: 443, listening: true } };
    let programs = [
      { word: 'menu', port: 8080, enabled: false, created_at: 1, updated_at: 1 },
      { word: 'shop', port: 8791, enabled: true, created_at: 1, updated_at: 1 },
    ];
    Object.assign(window, {
      __connectionsFixture: async (method: string, args: { word: string; port: number; enabled?: boolean }) => {
        if (method === 'collection.hostname.addressUses') {
          const base_url = 'https://joe.recued.net';
          return { result: { uses: [{ use: 'reception', source: 'automatic', base_url }],
            choices: [{ hostname: 'joe.recued.net', base_url }], registered_webhooks: 0, links_now: { app: null, answers: null } } };
        }
        if (method === 'reception.program.list') return { result: { ...status, programs } };
        if (method === 'reception.program.set') {
          const previous = programs.find(row => row.word === args.word);
          const program = { enabled: true, created_at: 1, updated_at: 1, ...previous, ...args };
          programs = [...programs.filter(row => row !== previous), program];
          return { result: { ...status, program } };
        }
        if (method === 'reception.program.remove') {
          programs = programs.filter(row => row.word !== args.word);
          return { result: { removed: true } };
        }
        return undefined;
      },
    });
  });

  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  const paths = page.locator('[data-recued-hostnames-paths]');
  const add = paths.getByRole('button', { name: 'Add a path' });
  const port = paths.getByRole('textbox', { name: 'The port of that program' });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 1480 : 1100 });
    await page.goto(`${HARNESS_URL}?settle_reads=1&width=${width}#settings/server/exposure`);
    await expect(paths).toBeAttached();
    await page.getByRole('searchbox', { name: 'Find a setting' }).focus();
    await page.keyboard.type('subfolder');
    await page.keyboard.press('Enter');
    await expect(paths).toBeFocused();
    await add.press('Enter');
    await expect(paths.getByRole('textbox', { name: 'Word' })).toBeFocused();
    await page.keyboard.type('tickets');
    await page.keyboard.press(tab);
    await expect(port).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(port).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.type('8792');
    await expect(port).toBeFocused();
    expect(await paths.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await paths.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const box = (await paths.boundingBox())!;
    await page.screenshot({ path: testInfo.outputPath(`paths-${width}.png`),
      clip: { x: 0, y: Math.floor(box.y) - 8, width, height: Math.ceil(box.height) + 16 } });
    await page.keyboard.press('Enter');
    await expect(add).toBeFocused();
    const row = paths.locator('[data-recued-hostnames-path="tickets"]');
    const change = row.getByRole('button', { name: 'Change' });
    await change.press('Enter');
    await expect(port).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('3');
    await page.keyboard.press('Enter');
    await expect(change).toBeFocused();
    const toggle = row.getByRole('switch');
    await toggle.press('Space');
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeFocused();
    await row.getByRole('button', { name: 'Remove' }).press('Enter');
    await expect(paths.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press(tab);
    await expect(paths.getByRole('button', { name: 'Confirm remove' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(add).toBeFocused();
    await expect(row).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
