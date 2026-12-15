import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RpcError } from '@recued/contracts';
import {
  recordsTrashFixture, trashFixtureClient, trashFixtureOwner,
} from '../../../backend/server/src/__tests__/helpers/records-trash-fixture.js';
import { makeRecordsRpcHandlers } from '../../../backend/server/src/records-rpc-handler.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { openRecordsManagement } from './helpers/records.js';

installFullAppHooks();

test('Records restores a deleted row after reload and leaves a replacement untouched', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const f = recordsTrashFixture(db);
    f.add('job-1', 'Restorable inspection');
    f.add('job-2', 'Original delivery');
    const handlers = makeRecordsRpcHandlers({ store: f.store })!.handlers;
    await page.exposeFunction('__recordsTrashRpc', async (method: string, args: unknown) => {
      if (!Object.hasOwn(handlers, method)) return undefined;
      try {
        const handler = handlers[method as keyof typeof handlers];
        return { result: await handler(args as never, trashFixtureClient) };
      } catch (error) {
        return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => {
      window.__connectionsFixture = (method, args) =>
        (window as unknown as { __recordsTrashRpc: typeof window.__connectionsFixture }).__recordsTrashRpc!(method, args);
    });
    await page.setViewportSize({ width: 390, height: 720 });
    await page.goto(`${HARNESS_URL}?data=records-navigation#data/records`);
    const opener = page.getByRole('button', { name: 'Recently deleted', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Recently deleted', exact: true });
    const row = (id: string) => page.getByRole('button', { name: `Open record ${id}`, exact: true });
    const move = async (id: string) => {
      await row(id).click();
      await page.getByRole('button', { name: 'Delete record…', exact: true }).click();
      const action = page.getByRole('button', { name: 'Move to Recently deleted', exact: true });
      await expect(action).toBeFocused();
      await action.click();
      await expect(row(id)).toHaveCount(0);
    };
    await move('job-1');
    await page.reload();
    await openRecordsManagement(page);
    await opener.click();
    await expect(dialog.getByText(/Expires/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
    await dialog.getByRole('group', { name: 'Restorable inspection' }).getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#records-detail-title')).toHaveText('job-1');
    await expect(page.getByText('Restorable inspection', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back', exact: true }).click();

    await move('job-2');
    f.add('job-2', 'Replacement delivery');
    await openRecordsManagement(page);
    await opener.click();
    const original = dialog.getByRole('group', { name: 'Original delivery', exact: true });
    await original.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText("A record with ID 'job-2' already exists.");
    expect(f.store.ownerGet(trashFixtureOwner, 'job', 'job-2')?.title).toBe('Replacement delivery');

    await original.getByRole('button', { name: 'Delete permanently…', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Cancel deletion', exact: true })).toBeFocused();
    await dialog.getByRole('button', { name: 'Delete permanently', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('Record permanently deleted.');
    await expect(dialog.getByRole('list', { name: 'Deleted records' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(opener).toBeFocused();
  } finally { db.close(); }
});
