import { expect, test } from '@playwright/test';
import type { ImportAct, ImportView } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/** D-437 §4.9 — an import on its recipe's page, walked through once on a phone and once on a desktop: the page holds the
 *  section, the server's events move it, and it fits. What it says and sends: `d-437-recipe-imports.test.ts`. */
installFullAppHooks();

const RECIPE = 'copy-customers';
for (const size of [{ width: 390, height: 780 }, { width: 1280, height: 860 }]) {
  test(`an import from its button to its end, at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    const asked: ImportAct[] = [];
    await page.exposeFunction('importAsked', (act: ImportAct) => { asked.push(act); });
    await page.addInitScript((recipe_id) => {
      let now: ImportView | undefined;
      const begin = (): ImportView => ({
        import_id: 'i1', recipe_id, recipe_name: 'Copy customers', from: 'HubSpot', into: 'Customer Desk', phase: 'reading', read: 2_500, total: 12_000,
        done: 0, to_save: 0, saved: 0, updated: 0, same: 0, left: 0, refused: 0, problems: [], created_at: Date.now(), updated_at: Date.now(),
      });
      const recipe = {
        recipe_id, version: 1, ttl: 0, variables: {}, prefetch_steps: [], steps: [], requires: [],
        metadata: { name: 'Copy customers', description: 'Copies every customer from HubSpot.', author: 'recued-core', supported_platforms: [], tags: [] },
        output: { render: [], import: { rows: '{{step.customers}}', next: '{{step.page.next_position}}' } },
      };
      const at = window as unknown as { importAsked(act: unknown): Promise<void>; __app: { fireMessage(message: unknown): void } };
      Object.assign(window, {
        __importNow: (change: Partial<ImportView>) => {
          now = { ...now!, ...change };
          at.__app.fireMessage({ type: 'server_event', event: { kind: 'import_changed', import_id: 'i1', recipe_id, cursor: Date.now() } });
        },
        __connectionsFixture: async (method: string, args: ImportAct) => {
          if (method === 'recipe.list') return { result: { recipes: [{ recipe_id, publisher_id: 'recued-core', version: 1, recipe_hash: 'h', recipe, source: 'pair-sync', installed_at: 1 }] } };
          if (method === 'imports.list') return { result: { imports: now === undefined ? [] : [now] } };
          if (method === 'execute') {
            now = begin();
            return { result: { recipe_id, recipe_hash: 'h', success: true, output: { render: [{ type: 'text', data: 'The import has begun' }], sidebar: [] }, steps: [], errors: [], duration_ms: 5, import: now } };
          }
          if (method === 'imports.act') {
            await at.importAsked(args);
            now = { ...now!, phase: 'saving', to_save: 11_952, done: 2_000 };
            delete (now as { review?: unknown }).review;
            return { result: { import: now } };
          }
          return undefined;
        },
      });
    }, RECIPE);
    await page.goto(`${HARNESS_URL}?recipes=installed#recipes/${RECIPE}`);
    const change = (to: Partial<ImportView>) => page.evaluate((next) => (window as unknown as { __importNow(next: unknown): void }).__importNow(next), to);
    const section = page.getByRole('region', { name: 'Imports' });
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(0);
    };
    await expect(section).toContainText('Nothing is saved before you say yes.');

    // Its button opens the run dialog, which closes into the section.
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('tab', { name: /schedule/iu })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(section.getByRole('heading')).toHaveText('Reading from HubSpot: 2,500 of 12,000 records');
    await expect(section.getByRole('heading')).toBeInViewport();
    await expect(page.locator('.recipes-result-panel')).toHaveCount(0);

    // An event moves the numbers, and focus stays on the button.
    const pause = section.getByRole('button', { name: 'Pause', exact: true });
    await pause.focus();
    await change({ read: 7_500 });
    await expect(section.getByRole('heading')).toHaveText('Reading from HubSpot: 7,500 of 12,000 records');
    await expect(pause).toBeFocused();
    await fits();

    await change({
      phase: 'review', read: 12_000, refused: 3, problems: [{ id: '9', label: 'Cy Poe', state: 'refused', reason: 'It has no name.' }],
      review: { review_id: 'r1', new: 11_950, changed: 2, same: 45, refused: 3, can_take: true, warnings: [],
        examples: [{ id: '1', label: 'Ann Lee', state: 'new' }, { id: '2', label: 'Bo Ray', state: 'changed', changes: [{ field: 'phone', from: '+44 1225 000 123', to: '+44 1225 000 456' }] }] },
    });
    await expect(section.getByRole('heading')).toHaveText('Ready to save into Customer Desk');
    await fits();
    await section.getByRole('radio', { name: 'Take the values from HubSpot' }).check();
    const save = section.getByRole('button', { name: 'Save 11,952 records', exact: true });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 0.9 });
    await save.click();
    await expect(section.getByRole('heading')).toHaveText('Saving into Customer Desk: 2,000 of 11,952 records');
    expect(asked).toEqual([{ import_id: 'i1', do: 'save', review_id: 'r1', on_changed: 'take' }]);

    await change({ phase: 'finished', ended_at: Date.now(), saved: 11_950, updated: 2, same: 45, done: 11_952 });
    await expect(section).toContainText('11,950 saved, 2 updated, 45 there already, 3 not saved.');
    await expect(section.getByRole('button')).toHaveCount(0);
    await fits();
  });
}
