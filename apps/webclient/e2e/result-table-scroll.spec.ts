import { expect, test, type Locator } from '@playwright/test';
import { renderReceptionOutputBlocks } from '../../../backend/server/src/ports/reception/handlers/reception-page-render.js';
import { lookupReceptionStaticAsset } from '../../../backend/server/src/ports/reception/static-assets.js';
import { HARNESS_URL } from './helpers/full-app.js';

// The marks exist even when the edge of the table clips them. Compare each
// half of the painted table with itself minus the decoration. No reference
// picture, font, colour, scrollbar size or particular choice of icon.
const marks = async (rail: Locator) => {
  await rail.scrollIntoViewIfNeeded();
  const box = (await rail.boundingBox())!;
  const width = Math.floor(box.width / 2);
  const sides: string[] = [];
  for (const [side, x] of [['left', box.x], ['right', box.x + width]] as const) {
    const clip = { x, y: box.y, width, height: box.height };
    const normal = await rail.page().screenshot({ clip });
    const plain = await rail.page().screenshot({ clip, style: '.result-table-edges { visibility: hidden !important }' });
    if (!normal.equals(plain)) sides.push(side);
  }
  return sides;
};

const columns = ['Customer', 'Invoice', 'Location', 'Status', 'Warehouse', 'Balance'];
const report = [columns.join('|'), columns.map(() => '---').join('|'), columns.map(() => 'Outstanding').join('|')].join('\n');

test('a visitor sees which way each table continues, including inside Markdown', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const css = lookupReceptionStaticAsset('/reception/_static/style.css')!.bytes.toString();
  const body = renderReceptionOutputBlocks([
    { type: 'table', label: 'Invoices', data: {
      columns: columns.map(field => ({ field, label: field })),
      rows: [Object.fromEntries(columns.map(field => [field, 'Outstanding']))],
    } },
    { type: 'ai_analysis', data: report },
  ]);
  await page.setContent(`<!doctype html><style>${css}</style><main class="rcp-shell"><div class="rcp-card">${body}</div></main>`);
  const tables = page.getByRole('region');
  await expect(tables).toHaveCount(2);
  const invoices = tables.first();
  await expect(invoices).toHaveAccessibleName('Invoices');
  expect(await marks(invoices)).toEqual(['right']);
  await invoices.press('ArrowRight', { delay: 70 });
  await expect.poll(() => invoices.evaluate(node => node.scrollLeft)).toBeGreaterThan(15);
  await invoices.evaluate(node => { node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2; });
  expect(await marks(invoices)).toEqual(['left', 'right']);
  await invoices.evaluate(node => { node.scrollLeft = node.scrollWidth; });
  expect(await marks(invoices)).toEqual(['left']);
  expect(await marks(tables.last())).toEqual(['right']);
  await page.emulateMedia({ media: 'print' });
  expect(await marks(invoices)).toEqual([]);
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect.poll(() => invoices.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  expect(await marks(invoices)).toEqual([]);
});

test('showing codes changes the edges of just that result, without a resize', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(markdown => {
    window.__connectionsFixture = async method => method !== 'execute' ? undefined : { result: {
      recipe_id: 'autorun-live-1', recipe_hash: 'customers', run_id: 'customers', success: true, errors: [], steps: [], duration_ms: 3,
      output: { sidebar: [], render: [
        { type: 'table', label: 'Customers', data: {
          columns: [{ field: 'label', label: 'Customer' }, { field: 'status', label: 'Status' }, { field: 'id', label: 'Customer id' }],
          rows: [{ label: 'Alder Furniture', status: 'Outstanding', id: 'rec_074e9e20656c45a280849eaf9349b2d0' }],
        } },
        { type: 'table', label: 'Shipping', data: {
          columns: ['Customer', 'Warehouse', 'Shipping'].map(field => ({ field, label: field })),
          rows: [{ Customer: 'Pinnacle-Machinery', Warehouse: 'Johannesburg', Shipping: 'InternationalExpeditedDelivery' }],
        } },
        { type: 'ai_analysis', data: markdown },
      ] },
    } };
  }, report);
  await page.goto(`${HARNESS_URL}?recipes=installed&recipe_default_run=1#recipes/autorun-live-1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const detail = page.locator('[data-recued-recipes-detail="autorun-live-1"]');
  await detail.getByRole('button', { name: 'Run', exact: true }).press('Enter');
  const customers = detail.getByRole('region', { name: 'Customers' });
  const tick = detail.getByRole('checkbox', { name: /Show codes/ });
  await expect(tick).toBeVisible();
  expect(await marks(customers)).toEqual([]);
  await tick.press('Space');
  await expect(tick).toBeFocused();
  await expect(detail.getByRole('cell', { name: /^rec_/ })).toBeInViewport({ ratio: 0.9 });
  expect(await marks(customers)).toEqual(['left']);
  expect(await marks(detail.locator('.ai-table'))).toEqual(['right']);
  await tick.press('Space');
  expect(await marks(customers)).toEqual([]);

  // Three columns can overflow even without long prose or codes.
  const shipping = detail.getByRole('region', { name: 'Shipping' });
  expect(await marks(shipping)).toEqual(['right']);
  await shipping.press('ArrowRight', { delay: 70 });
  await expect.poll(() => shipping.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
});
