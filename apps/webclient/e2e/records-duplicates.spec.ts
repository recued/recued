import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import { RpcError, type RecordsDuplicateMergeRequest } from '@recued/contracts';
import {
  duplicateClient, recordsDuplicateFixture,
} from '../../../backend/server/src/__tests__/helpers/records-duplicate-fixture.js';
import { makeRecordsRpcHandlers } from '../../../backend/server/src/records-rpc-handler.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { openRecordsManagement } from './helpers/records.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 680 } });

const installDuplicateFixture = async (page: Page, records: ReturnType<typeof recordsDuplicateFixture>) => {
  const { handlers } = makeRecordsRpcHandlers({ store: records.store })!;
  const writes: RecordsDuplicateMergeRequest[] = [];
  await page.exposeFunction('__recordsDuplicateRpc', async (method: string, args: unknown) => {
    if (!Object.hasOwn(handlers, method)) return undefined;
    try {
      const handler = handlers[method as keyof typeof handlers];
      const result = await handler(args as never, duplicateClient);
      if (method === 'records.duplicates.merge') {
        writes.push(args as RecordsDuplicateMergeRequest);
        if (writes.length === 1) return { error: { code: 'connection_lost', message: 'Connection dropped after saving.' } };
      }
      return { result };
    } catch (error) {
      return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
        message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => {
    const host = window as Window & { __recordsDuplicateRpc?: (method: string, args: unknown) => Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => host.__recordsDuplicateRpc?.(method, args) });
  });
  return writes;
};

test('reviews duplicate fields and links on a phone and can undo after reload', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const records = recordsDuplicateFixture(db);
    records.addProduct('mount-a', 'MT-200', 'Camera mount');
    records.addProduct('mount-b', 'MT-200', 'Mount from stock', 'R4');
    records.addReceipt('delivery', 'mount-b');
    records.addVendor('parts', 'Parts vendor');
    records.store.related.link({ row: records.productRef('mount-b'), related: records.vendorRef('parts') });

    const writes = await installDuplicateFixture(page, records);
    await page.goto(`${HARNESS_URL}?data=records-navigation#data/records`);
    await openRecordsManagement(page);
    const launch = page.getByRole('button', { name: 'Review duplicates…', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Review duplicates', exact: true });
    await launch.click();
    await dialog.getByRole('combobox', { name: 'Match field' }).selectOption('sku');
    await dialog.getByRole('button', { name: 'Find duplicates' }).click();
    await expect(dialog.getByText('MT-200', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Review pair' }).click();

    await expect(dialog.getByText(/Stock delivery.*Move to the record you keep/)).toBeVisible();
    await expect(dialog.getByText(/Parts vendor.*Move to the record you keep/)).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Use duplicate value for bin' }).check();
    const merge = dialog.getByRole('button', { name: 'Merge records', exact: true });
    await expect(merge).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await merge.click();
    await dialog.getByRole('button', { name: 'Retry merge', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Merge recorded');
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(records.productRow('mount-a')?.bin).toBe('R4');
    expect(records.productRow('mount-b')).toBeNull();
    expect(records.delivery('delivery').product).toBe('product/mount-a');

    await page.reload();
    await openRecordsManagement(page);
    await launch.click();
    await dialog.getByText('Recent merges', { exact: true }).click();
    await expect(dialog.getByText(/Merged into Camera mount/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Undo merge', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Both records and their original links were restored');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Open record mount-b', exact: true })).toBeVisible();
    expect(records.productRow('mount-a')?.bin).toBeNull();
    expect(records.delivery('delivery').product).toBe('product/mount-b');
    expect(records.store.related.list({ row: records.productRef('mount-b') }).links[0]?.label).toBe('Parts vendor');
  } finally {
    db.close();
  }
});

test('reviews a protected merge on desktop and restores the exact match before retrying a saved merge', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const records = recordsDuplicateFixture(db, {}, false);
    for (let index = 0; index < 20; index++) {
      const sku = 'AA-' + String(index).padStart(2, '0');
      records.addProduct(sku + '-a', sku, 'Catalogue ' + sku);
      records.addProduct(sku + '-b', sku, 'Warehouse ' + sku);
    }
    records.addProduct('mount-a', 'MT-200', 'Ceiling mount from the catalogue', 'A2', '89.95');
    records.addProduct('mount-b', 'MT-200', 'Mount from incoming stock', 'R4', '84.50');
    records.addReceipt('delivery', 'mount-b');
    const writes = await installDuplicateFixture(page, records);

    const desktop = { width: 1280, height: 620 };
    await page.setViewportSize(desktop);
    await page.goto(`${HARNESS_URL}?data=records-navigation#data/records`);
    await openRecordsManagement(page);
    await page.getByRole('button', { name: 'Review duplicates…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Review duplicates', exact: true });
    await dialog.getByRole('combobox', { name: 'Match field' }).selectOption('sku');
    await dialog.getByRole('button', { name: 'Find duplicates' }).click();
    await dialog.getByRole('button', { name: 'More matching records', exact: true }).click();
    const pair = dialog.getByRole('listitem').filter({ has: page.getByText('MT-200', { exact: true }) })
      .getByRole('button', { name: 'Review pair', exact: true });
    await pair.scrollIntoViewIfNeeded();
    const body = dialog.locator('.file-picker-body');
    const matchesScroll = await body.evaluate(node => node.scrollTop);
    expect(matchesScroll).toBeGreaterThan(0);
    await pair.press('Enter');

    const panel = dialog.getByRole('complementary', { name: 'Merge summary' });
    await expect(panel.getByText(/Stock delivery.*protected reference/u)).toBeInViewport({ ratio: 1 });
    await expect(panel.getByText('1 to move', { exact: true })).toBeVisible();
    const merge = dialog.getByRole('button', { name: 'Merge records', exact: true });
    await expect(merge).toBeDisabled();
    await expect(merge).toBeInViewport({ ratio: 1 });
    await panel.getByRole('button', { name: 'View linked records', exact: true }).press('Enter');
    await expect(dialog.getByRole('heading', { name: 'Linked records', exact: true })).toBeFocused();

    await dialog.getByRole('button', { name: 'Back to matches', exact: true }).press('Enter');
    await expect(pair).toBeFocused();
    await expect.poll(() => body.evaluate(node => node.scrollTop)).toBe(matchesScroll);
    await pair.press('Enter');
    await dialog.getByRole('combobox', { name: 'Record to keep' }).selectOption('1');
    await expect(merge).toBeEnabled();
    const pick = dialog.getByRole('checkbox', { name: 'Use duplicate value for bin' });
    await pick.check();
    await merge.focus();
    await page.setViewportSize({ width: 390, height: 680 });
    await expect(panel).toBeHidden();
    await expect(merge).toBeFocused();
    await expect(pick).toBeChecked();
    await page.setViewportSize(desktop);
    await expect(panel.getByRole('button', { name: 'Merge records', exact: true })).toBeFocused();
    await expect(pick).toBeChecked();
    expect(writes).toHaveLength(0);

    await merge.press('Enter');
    const retry = panel.getByRole('button', { name: 'Retry merge', exact: true });
    await expect(panel.getByRole('status')).toBeInViewport({ ratio: 1 });
    await expect(pick).toBeDisabled();
    await retry.press('Enter');
    await expect(dialog.getByRole('status')).toContainText('Merge recorded');
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ keeper: { id: 'mount-b' }, duplicate: { id: 'mount-a' }, take_fields: ['bin'] });
    expect(writes[1]).toEqual(writes[0]);
    expect(records.productRow('mount-b')?.bin).toBe('A2');
    expect(records.productRow('mount-a')).toBeNull();
    expect(records.delivery('delivery').product).toBe('product/mount-b');
  } finally {
    db.close();
  }
});
