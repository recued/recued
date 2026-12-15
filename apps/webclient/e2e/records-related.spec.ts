import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RpcError } from '@recued/contracts';
import { recordsTrashFixture, trashFixtureClient } from '../../../backend/server/src/__tests__/helpers/records-trash-fixture.js';
import { makeRecordsRpcHandlers } from '../../../backend/server/src/records-rpc-handler.js';
import { recordsRecordAddress } from '../src/data/records-navigation.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 600 } });

test('links exact rows across packs, opens both sides and removes the shared link', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const jobs = recordsTrashFixture(db);
    const decisions = recordsTrashFixture(db, undefined, { publisher: 'local-publisher', pack_slug: 'decisions' });
    jobs.add('delivery/1', 'Customer delivery');
    decisions.add('approval/1', 'Deadline approved');
    const source = jobs.address('delivery/1');
    const handlers = makeRecordsRpcHandlers({ store: jobs.store, packName: owner =>
      owner.pack_slug === 'decisions' ? 'Decision Log' : 'Delivery Jobs' })!.handlers;
    await page.exposeFunction('__relatedRecordsRpc', async (method: string, args: unknown) => {
      if (!Object.hasOwn(handlers, method)) return undefined;
      try {
        return { result: await handlers[method as keyof typeof handlers](args as never, trashFixtureClient) };
      } catch (error) {
        return { error: { code: error instanceof RpcError ? error.code : 'internal_error',
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __relatedRecordsRpc(method: string, args: unknown): Promise<unknown> }).__relatedRecordsRpc(method, args),
    }));
    await page.goto(HARNESS_URL + '?data=records-navigation' + recordsRecordAddress(source));
    const related = page.getByRole('button', { name: 'Related records', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Related records' });
    await related.click();
    await expect(dialog.getByText('No related records yet.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Link record', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Pack', exact: true }).selectOption({ label: 'Decision Log' });
    const search = dialog.getByLabel('Search text', { exact: true });
    const confirm = dialog.getByRole('button', { name: 'Link selected record', exact: true });
    const choose = async (title: string) => {
      await search.fill(title.split(' ')[0]!); await search.press('Enter');
      await dialog.getByRole('button', { name: 'Select ' + title + ' · approval/1', exact: true }).click();
      await expect(dialog.getByText('Selected ' + title, { exact: false })).toBeVisible();
    };
    await choose('Deadline approved');
    await expect(confirm).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();

    decisions.store.ownerDelete({ ...decisions.address('approval/1'), principal: 'user_self' });
    decisions.add('approval/1', 'Revised deadline');
    await confirm.click();
    await expect(dialog.getByRole('status')).toContainText('removed or replaced');
    expect(jobs.store.related.list({ row: source }).links).toEqual([]);
    await choose('Revised deadline');

    await confirm.click();
    const openDecision = dialog.getByRole('link', { name: 'Open Revised deadline', exact: true });
    const destination = decisions.address('approval/1');
    await expect(openDecision).toHaveAttribute('href', recordsRecordAddress(destination));
    await openDecision.click();
    await expect(page.locator('#records-detail-title')).toHaveText('approval/1');
    expect(new URL(page.url()).hash).toBe(recordsRecordAddress(destination));
    await related.click();
    await expect(dialog.getByRole('link', { name: 'Open Customer delivery', exact: true }))
      .toHaveAttribute('href', recordsRecordAddress(source));
    await dialog.getByRole('button', { name: 'Remove link to Customer delivery', exact: true }).click();
    await expect(dialog.getByText('No related records yet.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(related).toBeFocused();

    await page.goBack();
    await expect(page.locator('#records-detail-title')).toHaveText('delivery/1');
    await related.click();
    await expect(dialog.getByText('No related records yet.')).toBeVisible();
  } finally { db.close(); }
});
