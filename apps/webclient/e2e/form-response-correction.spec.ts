import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { makeFileReadRpcHandlers } from '../../../backend/server/src/file-read-rpc-handler.js';
import { createReceptionPortHandler } from '../../../backend/server/src/ports/reception/handler.js';
import { createReceptionRegistryCache } from '../../../backend/server/src/ports/reception/registry-cache.js';
import { createReceptionRateLimiter } from '../../../backend/server/src/ports/reception/rate-limiter.js';
import { createPublicEndpointRegistryStore } from '../../../backend/server/src/storage/public-endpoint-registry-store.js';
import { setupFormCorrections } from '../../../backend/server/src/__tests__/helpers/form-correction-fixture.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { showSecretLink } from './helpers/secret-link.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 590 } });

const openCorrectionFixture = async (page: Page, db: Database.Database, scratchRoot?: string) => {
  let baseUrl = '';
  const fixture = await setupFormCorrections(db, () => baseUrl, scratchRoot);
  const { corrections, responses, getPepper, now, attachmentStorage } = fixture;
  const store = createPublicEndpointRegistryStore(db);
  const cache = createReceptionRegistryCache();
  const limit = createReceptionRateLimiter({ db });
  const publicHandler = createReceptionPortHandler({
    formCorrections: corrections, getStore: () => store, getCache: () => cache, getRateLimiter: () => limit, now, getPepper,
    intakeAttachmentStorage: attachmentStorage,
  });
  const server = createServer((req, res) => {
    void publicHandler(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const close = () => new Promise<void>(resolve => server.close(() => resolve()));
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No public fixture listener.');
    baseUrl = `http://127.0.0.1:${address.port}`;
    const handlers = {
      'reception.form_correction.list': corrections.list,
      'reception.form_correction.get': corrections.get,
      'reception.form_correction.create': corrections.create,
      'reception.form_correction.apply': corrections.apply,
      'reception.form_correction.cancel': corrections.cancel,
    };
    const registry = createCollectionRegistry();
    if (attachmentStorage) registry.register(attachmentStorage.files);
    const file = attachmentStorage && makeFileReadRpcHandlers({
      getFileReadDeps: () => ({ registry, blobs: attachmentStorage.blobs }),
    })?.handlers;
    const owner = webclientCaller('form-correction-owner');
    await page.exposeFunction('__correctionRpc', async (method: string, args: never) => {
      try {
        if (method === 'form_response.list') return { result: { responses: responses.listSummaries() } };
        if (method === 'form_response.get') return { result: { response: responses.findById((args as { submission_id: string }).submission_id) } };
        if (file && Object.hasOwn(file, method)) return { result: await file[method as keyof typeof file](args, owner) };
        if (!method.startsWith('reception.form_correction.')) return;
        return { result: await handlers[method as keyof typeof handlers](args) };
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __correctionRpc(method: string, args: unknown): Promise<unknown> }).__correctionRpc(method, args) }));
    await page.goto(HARNESS_URL + '?data=form-responses-paged#reception/records');
    await page.locator('[data-recued-reception-records-lens="responses"]').click();
    await page.locator('[data-recued-reception-response-row="request-1"] button').click();
    return { ...fixture, close };
  } catch (error) {
    await close();
    throw error;
  }
};

test('requests selected answers through Reception and applies the reviewed correction to the working copy', async ({ page, browser }) => {
  const db = new Database(':memory:');
  let fixture: Awaited<ReturnType<typeof openCorrectionFixture>> | undefined;
  try {
    fixture = await openCorrectionFixture(page, db);
    const { responses, now, submissions, source, id } = fixture;
    const entry = page.getByRole('button', { name: 'Corrections', exact: true });
    await entry.click();
    const panel = page.getByRole('dialog');
    await panel.getByRole('button', { name: 'Request a correction', exact: true }).click();
    await panel.getByRole('checkbox', { name: 'Order reference', exact: true }).check();
    await panel.getByRole('checkbox', { name: 'Delivery service', exact: true }).check();
    await panel.getByLabel('Instructions for the recipient (optional)').fill('Please confirm the order details.');
    await panel.getByRole('button', { name: 'Create correction link', exact: true }).click();
    const link = await showSecretLink(panel.getByLabel('Correction link', { exact: true }), panel.getByRole('button', { name: 'Show the link', exact: true }));

    const recipient = await browser.newPage();
    try {
      const visitorResponse = await recipient.goto(link);
      expect(visitorResponse?.headers()['referrer-policy']).toBe('no-referrer');
      await expect(recipient.getByRole('heading', { name: 'Correct your answers' })).toBeVisible();
      await expect(recipient.getByText('Please confirm the order details.')).toBeVisible();
      await expect(recipient.getByLabel('Order reference')).toHaveValue('');
      await expect(recipient.getByText('Shipping notes')).toHaveCount(0);
      await expect(recipient.getByText('Internal tracking')).toHaveCount(0);
      await expect(recipient.getByText('Private shipment note')).toHaveCount(0);
      await recipient.getByLabel('Order reference').fill('ORDER-NEW');
      await recipient.getByLabel('Delivery service').selectOption('express');
      await recipient.getByRole('button', { name: 'Submit correction' }).click();
      await expect(recipient.getByRole('heading', { name: 'Correction received' })).toBeVisible();
      await recipient.reload();
      await expect(recipient.getByRole('button', { name: 'Submit correction' })).toHaveCount(0);
    } finally { await recipient.close(); }

    expect(responses.findById(id.submission_id)?.values.reference).toBe('ORDER-OLD');
    await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(panel.getByText('Ready to review', { exact: true })).toBeVisible();
    await expect(panel.getByText('ORDER-OLD', { exact: true })).toBeVisible();
    await expect(panel.getByText('ORDER-NEW', { exact: true })).toBeVisible();
    const delivery = panel.getByText('Express delivery', { exact: true });
    await expect(delivery).toBeVisible();
    await page.setViewportSize({ width: 390, height: 375 });
    await delivery.scrollIntoViewIfNeeded();
    await expect(delivery).toBeInViewport({ ratio: 1 });
    const before = responses.findById(id.submission_id)!;
    responses.updateContent(id.submission_id, {
      values: { ...before.values, reference: 'Reviewed internally' }, visitor: before.visitor,
    }, now());
    await panel.getByRole('button', { name: 'Apply correction', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('working answers changed');
    await expect(panel.getByRole('button', { name: 'Apply correction', exact: true })).toBeDisabled();
    await panel.getByRole('button', { name: 'Refresh comparison', exact: true }).click();
    await expect(panel.getByText('Reviewed internally', { exact: true })).toBeVisible();
    await expect(delivery).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect(panel.getByText('Reviewed internally', { exact: true })).toBeInViewport();
    await panel.getByRole('button', { name: 'Apply correction', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Correction applied to the working response.');
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(entry).toBeFocused();
    await expect(page.getByText('ORDER-NEW', { exact: true })).toBeVisible();
    expect(responses.findById(id.submission_id)?.values).toMatchObject({
      reference: 'ORDER-NEW', service: 'express', other: 'Private shipment note',
    });
    expect(submissions.findById(id.submission_id)).toEqual(source);
    const logs = db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all();
    expect(logs).toContainEqual({ url_path_redacted: '/reception/correction/<redacted>' });
    expect(JSON.stringify(logs)).not.toContain(new URL(link).searchParams.get('t')!);
  } finally {
    await fixture?.close();
    db.close();
  }
});

test('replaces an accepted response attachment after previewing both files', async ({ page, browser }) => {
  const db = new Database(':memory:');
  const scratch = mkdtempSync(join(tmpdir(), 'recued-correction-browser-'));
  let fixture: Awaited<ReturnType<typeof openCorrectionFixture>> | undefined;
  try {
    fixture = await openCorrectionFixture(page, db, scratch);
    const { responses, submissions, source, id, original } = fixture;
    const current = page.locator('[data-form-response-field="certificate"]');
    await expect(current).toContainText('certificate-2026.txt');
    const open = page.getByRole('button', { name: 'Corrections', exact: true });
    await open.click();
    const panel = page.getByRole('dialog', { name: 'Correction request' });
    await page.getByRole('button', { name: 'Request a correction', exact: true }).click();
    await page.getByRole('checkbox', { name: /Insurance certificate/u }).check();
    await page.getByRole('button', { name: 'Create correction link', exact: true }).click();
    const link = await showSecretLink(panel.getByLabel('Correction link', { exact: true }), panel.getByRole('button', { name: 'Show the link', exact: true }));
    const recipient = await browser.newPage();
    try {
      await recipient.goto(link);
      await expect(recipient.getByText('certificate-2026.txt')).toHaveCount(0);
      await expect(recipient.getByLabel('Order reference')).toHaveCount(0);
      const input = recipient.getByLabel('Insurance certificate', { exact: true });
      await input.setInputFiles({ name: 'wrong-file.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Not a PDF') });
      await recipient.getByRole('button', { name: 'Submit correction', exact: true }).click();
      await expect(recipient.getByRole('alert')).toContainText('does not match its file type');
      await input.setInputFiles({ name: 'certificate-2027.txt', mimeType: 'text/plain', buffer: Buffer.from('Coverage expires in 2027.') });
      await recipient.getByRole('button', { name: 'Submit correction', exact: true }).click();
      await expect(recipient.getByRole('heading', { name: 'Correction received' })).toBeVisible();
    } finally { await recipient.close(); }

    expect(responses.findById(id.submission_id)?.values).toEqual(original);
    await page.setViewportSize({ width: 1280, height: 620 });
    await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'File preview', exact: true });
    const originalPreview = panel.getByRole('button', { name: 'Preview original attachment', exact: true });
    const replacementPreview = panel.getByRole('button', { name: 'Preview replacement attachment', exact: true });
    await expect(originalPreview).toBeInViewport();
    await expect(replacementPreview).toBeInViewport();
    await originalPreview.click();
    await expect(preview.getByText('Coverage expires in 2026.', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(originalPreview).toBeFocused();
    await replacementPreview.click();
    await expect(preview.getByText('Coverage expires in 2027.', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(replacementPreview).toBeFocused();
    await panel.getByRole('button', { name: 'Apply correction', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Correction applied to the working response.');
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(open).toBeFocused();
    await expect(current).toContainText('certificate-2027.txt');
    await expect(page.getByText('ORDER-OLD', { exact: true })).toBeVisible();
    expect(submissions.findById(id.submission_id)).toEqual(source);

    await open.click();
    await page.getByRole('button', { name: /^Applied/u }).click();
    await expect(panel.getByRole('button', { name: 'Preview original attachment', exact: true })).toContainText('certificate-2026.txt');
  } finally {
    await fixture?.close();
    db.close();
    rmSync(scratch, { recursive: true, force: true });
  }
});
