/** A setting that holds a table, in a real browser: the settings form on a phone and the run window on a desktop, each
 *  with a shipped recipe. The caret goes where the owner types next, the page never gets wider than the screen, and what
 *  is typed is what is saved or run. What a new row holds, what is refused and how each table is drawn are unit tests
 *  (`packages/ui-shared/src/__tests__/table-setting.test.ts`). */

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

let bundle: string;
let tokens: string;
test.beforeAll(async () => {
  bundle = (await build({ bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    resolveExtensions: ['.ts', '.tsx', '.mjs', '.js', '.json'], tsconfig: 'apps/webclient/tsconfig.json', logLevel: 'silent',
    stdin: { resolveDir: process.cwd(), contents: `
      import { openDishForm } from './apps/webclient/src/recipes/dish-form.ts';
      import { wireRunModal } from './apps/webclient/src/shell/run-modal.ts';
      import amounts from './community/recipes/validate-deal-amount-stage-hubspot.json';
      import disclosure from './community/recipes/check-agency-disclosure-real-estate-hubspot.json';
      window.__given = null;
      if (location.search === '?settings') {
        openDishForm({ document, mode: 'switch-on', dishes: [], start: {},
          entry: { recipe_id: amounts.recipe_id, publisher_id: 'recued-core', recipe: amounts },
          callers: { create: async (args) => { window.__given = args.config_overlay; return { dish: { dish_id: 'd-1' } }; } },
          onClose: () => undefined });
      } else {
        const { recipe_id } = disclosure;
        document.body.appendChild(wireRunModal({ document,
          recipe: { recipe_id, publisher_id: 'recued-core', version: 1, recipe_hash: 'h', recipe: disclosure, source: 'local', installed_at: 1 },
          execute: async (args) => {
            window.__given = args.config;
            return { recipe_id, recipe_hash: 'h', success: true, output: { render: [], sidebar: [] }, steps: [], errors: [],
              duration_ms: 0, validation_issues: [] };
          } }).element);
      }
      document.body.dataset.ready = 'true';
    ` } })).outputFiles![0]!.text;
  tokens = await readFile('packages/ui-shared/src/theme/tokens.css', 'utf8');
});

const open = async (page: Page, what: 'settings' | 'run', width: number): Promise<string[]> => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width, height: 844 });
  await page.route('**/table-setting.js', (route) => route.fulfill({ contentType: 'text/javascript', body: bundle }));
  await page.route(/\/table-setting\.html\?/u, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}
    body{margin:0;font-family:system-ui,sans-serif;color:var(--fg);background:var(--bg)}</style></head>
    <body><script type="module" src="/table-setting.js"></script></body></html>` }));
  await page.goto(`/table-setting.html?${what}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  return errors;
};
const given = (page: Page) => page.evaluate(() => (window as unknown as { __given: Record<string, any> | null }).__given);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('the settings form on a phone: add an amount range, take one away, save', async ({ page }) => {
  const errors = await open(page, 'settings', 390);
  const table = page.getByRole('group', { name: 'Deal stage amount ranges' });
  const names = table.getByLabel('Name');
  await expect(names).toHaveCount(5);
  // No stage's name is cut off.
  expect(await names.evaluateAll((boxes) => boxes.every((box) => box.scrollWidth <= box.clientWidth))).toBe(true);

  // The caret goes to the new row's name, then box by box to its amounts.
  await table.getByRole('button', { name: 'Add a row' }).click();
  await page.keyboard.type('verbalcommit');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2500');
  // The name fills a line of its own on a phone, so its × comes before the second amount.
  await table.getByLabel('Max').last().fill('90 000');
  await page.getByRole('button', { name: 'Switch on', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Deal stage amount ranges: “verbalcommit” needs a number in Max.');
  await expect(table.locator('[aria-invalid="true"]')).toHaveValue('90 000');
  expect(await given(page)).toBeNull();
  await table.getByLabel('Max').last().fill('90000');

  // Removing a row leaves the keyboard on the next one.
  await expect(names.first()).toHaveValue('appointmentscheduled');
  await table.getByRole('button', { name: 'Remove this row' }).first().click();
  await expect(names.first()).toHaveValue('qualifiedtobuy');
  await expect(table.getByRole('button', { name: 'Remove this row' }).first()).toBeFocused();
  expect(await fits(page)).toBe(true);

  await page.getByRole('button', { name: 'Switch on', exact: true }).click();
  await expect.poll(() => given(page)).toEqual({ stage_ranges: {
    qualifiedtobuy: { min: 1000, max: 250000 },
    presentationscheduled: { min: 5000, max: 500000 },
    decisionmakerboughtin: { min: 5000, max: 1000000 },
    contractsent: { min: 5000, max: 1000000 },
    verbalcommit: { min: 2500, max: 90000 },
  } });
  expect(errors).toEqual([]);
});

test('the run window on a desktop: a long table is folded, its rows are cards, and a refused run keeps what is typed', async ({ page }) => {
  const errors = await open(page, 'run', 1280);
  await page.locator('[data-recued-run-modal-target]').fill('deal-1');
  const table = page.getByRole('group', { name: 'State agency disclosure forms' });
  await table.getByText(/^\d+ rows$/u).click();
  await table.getByText('CA', { exact: true }).click();
  const ca = table.locator('details details[open]');
  await ca.getByLabel('Form').fill('Our own form');

  // A row without a name is in no value yet: only the window remembers it when it draws itself again.
  await table.getByRole('button', { name: 'Add a row' }).click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Territory form');
  await page.locator('[data-recued-run-modal-action="confirm-run"]').click();
  await expect(page.getByText('State agency disclosure forms: give every row a name.')).toBeVisible();
  const unnamed = table.locator('[aria-invalid="true"]');
  await expect(unnamed).toBeVisible();
  await unnamed.fill('GU');
  await expect(table.locator('details details').last().locator('summary')).toHaveText('GUTerritory form');
  expect(await fits(page)).toBe(true);

  await page.locator('[data-recued-run-modal-action="confirm-run"]').click();
  await expect.poll(async () => (await given(page))?.state_agency_forms.GU).toEqual({ form: 'Territory form' });
  const forms = (await given(page))!.state_agency_forms;
  expect(forms.CA.form).toBe('Our own form');
  expect(forms.CA.statute).toContain('Cal.');
  expect(errors).toEqual([]);
});
