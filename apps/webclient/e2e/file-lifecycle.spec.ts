import { test, expect, type Browser, type Page, type Request } from '@playwright/test';
import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeUploadChunkFrame, type UploadCreateRpcRequest } from '@recued/contracts';
import type { createFileLifecycleFixture as Factory } from './harness/file-lifecycle-backend.js';

const setup = async (browser: Browser, fullApp = false, libraryCount = 0, savedListSupported = true) => {
  const target = resolve(`node_modules/.cache/file-lifecycle-${crypto.randomUUID()}.mjs`);
  await mkdir(resolve(target, '..'), { recursive: true });
  await build({ entryPoints: [new URL('./harness/file-lifecycle-backend.ts', import.meta.url).pathname], outfile: target,
    bundle: true, platform: 'node', format: 'esm', packages: 'external', resolveExtensions: ['.ts', '.js', '.json'], logLevel: 'silent' });
  const { createFileLifecycleFixture } = await import(pathToFileURL(target).href) as { createFileLifecycleFixture: typeof Factory };
  const pages: Page[] = [];
  const fixture = await createFileLifecycleFixture({ emit: event => { for (const page of pages) void page.evaluate(event => {
    (window as unknown as { queueTestEvent?(e: unknown): void }).queueTestEvent?.(event);
  }, { ...event, cursor: Date.now() }).catch(() => {}); } });
  for (let i = 1; i < libraryCount; i++) await fixture.files!.ingest({ filename: `Invoice ${String(i).padStart(3, '0')}.txt`,
    bytes: Buffer.from(`Invoice body ${i}`), mime_type: 'text/plain', origin: 'webclient_upload', source_id: `saved-test-${i}`, scan_status: 'clean' });
  const context = await browser.newContext();
  const calls: string[] = []; let loseAck = false, restoreSupport = true, failUsage = false;
  let mutationGate: Promise<void> | undefined, releaseMutation: (() => void) | undefined;
  let listGate: Promise<void> | undefined, releaseList: (() => void) | undefined;
  let waitingForList = false;
  await context.route(/\/(?:file-lifecycle-rpc|d265-rpc)$/, async route => {
    const { method, args } = route.request().postDataJSON(); calls.push(method);
    try {
      if (method === 'data.file.usage' && failUsage) { failUsage = false; throw new Error('File usage is temporarily unavailable.'); }
      if (['data.file.mutate', 'data.file.rename'].includes(method) && mutationGate) {
        const pending = mutationGate; mutationGate = undefined; await pending;
      }
      if (['collection.list', 'data.file.attachments.list'].includes(method) && listGate) {
        const pending = listGate; listGate = undefined; waitingForList = true; await pending;
        waitingForList = false; throw new Error('The file list refresh was interrupted.');
      }
      if (method === 'data.file.attachments.list' && !savedListSupported) {
        await route.fulfill({ json: { error: { code: 'unknown_method', message: 'Unknown rpc method: data.file.attachments.list' } } }); return;
      }
      let result = await fixture.rpc(method, args ?? {});
      if (method === 'data.file.usage' && !restoreSupport && result && typeof result === 'object') {
        const legacy = { ...result }; Reflect.deleteProperty(legacy, 'can_restore'); result = legacy;
      }
      if (['data.file.mutate', 'data.file.rename'].includes(method) && loseAck) { loseAck = false; throw new Error('Acknowledgement lost'); }
      await route.fulfill({ json: { result } });
    } catch (error) { await route.fulfill({ json: { error: String(error) } }); }
  });
  const data = await context.newPage(); const chat = await context.newPage(); pages.push(data, chat);
  if (fullApp) {
    await data.addInitScript(() => {
      Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
        if (['collection.listInstances', 'collection.list', 'collection.get', 'data.file.usage', 'data.file.mutate', 'data.file.rename', 'data.file.versions.restore', 'data.file.read', 'data.file.attachments.list', 'data.file.attachments.preview', 'upload.create', 'upload.probe', 'upload.finalize', 'upload.delete'].includes(method)) {
          const response = await fetch('/file-lifecycle-rpc', { method: 'POST', body: JSON.stringify({ method, args }) });
          const envelope = await response.json();
          return envelope.error ? { error: typeof envelope.error === 'string' ? { code: 'bad_request', message: envelope.error } : envelope.error } : envelope;
        }
        if (method === 'data.file.attachments.sources') return { result: { sources: [] } };
        return undefined;
      } });
    });
    await data.goto(`/full-app-harness.html?journey=verification${libraryCount ? '#data/files' : `#data/files/record/received/${encodeURIComponent(fixture.fileId)}`}`);
    await data.waitForFunction(() => window.__app?.ready === true);
  } else {
    await data.goto(`/file-lifecycle-harness.html?file=${encodeURIComponent(fixture.fileId)}`);
    await expect(data.locator('body')).toHaveAttribute('data-ready', 'true');
  }
  await chat.goto('/chat-queue-harness.html');
  await expect(chat.locator('body')).toHaveAttribute('data-ready', 'true');
  return { data, chat, fixture, calls, loseAck: () => { loseAck = true; }, failUsage: () => { failUsage = true; },
    listSupport: (supported: boolean) => { savedListSupported = supported; },
    restoreSupport: (enabled: boolean) => { restoreSupport = enabled; },
    holdMutation: () => { mutationGate = new Promise(resolve => { releaseMutation = resolve; }); },
    releaseMutation: () => { if (!releaseMutation) throw new Error('No file write is waiting'); releaseMutation(); releaseMutation = undefined; },
    holdListFailure: () => { listGate = new Promise(resolve => { releaseList = resolve; }); },
    waitingForList: () => waitingForList,
    releaseList: () => { if (!releaseList) throw new Error('No file list is waiting'); releaseList(); releaseList = undefined; },
    close: async () => {
    releaseMutation?.(); releaseList?.();
    fixture.release(); await context.close(); fixture.close(); await rm(target, { force: true });
  } };
};
const openUsage = async (page: Page) => { await page.getByRole('button', { name: 'Manage file', exact: true }).click();
  await expect(page.locator('[data-file-lifecycle]')).toContainText('1 message in 1 conversation'); };

test('reviews selected saved files, reports a changed review without retrying writes, and restores the confirmed archives', async ({ browser }, testInfo) => {
  const f = await setup(browser, true, 4);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    const choose = (name: string) => f.data.getByRole('checkbox', { name: `Select ${name}`, exact: true });
    for (const name of ['Attachment.pdf', 'Invoice 001.txt', 'Invoice 002.txt']) await choose(name).check();
    await f.data.getByRole('button', { name: 'Review archive', exact: true }).click();
    let review = f.data.getByRole('region', { name: 'Review selected files' });
    await expect(review.getByRole('button', { name: 'Archive 3 files', exact: true })).toBeEnabled();
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(0);
    await review.getByRole('button', { name: 'Back to selection' }).click();
    await expect(choose('Attachment.pdf')).toBeChecked();
    await f.data.getByRole('button', { name: 'Review archive', exact: true }).click();
    review = f.data.getByRole('region', { name: 'Review selected files' });
    await expect(review.getByRole('button', { name: 'Archive 3 files', exact: true })).toBeEnabled();
    await f.data.screenshot({ path: testInfo.outputPath('file-batch-phone-review.png'), fullPage: true });
    // Archive/restore leaves a new revision and a historical archive receipt.
    // Replaying that receipt must not be presented as the file's current state.
    const changed = f.fixture.files!.list({ platform: 'file', slug: 'received', limit: 10 })
      .find(row => row.hot_fields.filename === 'Invoice 001.txt')!.record_id;
    for (const action of ['archive', 'restore']) await f.fixture.rpc('data.file.mutate', { record_id: changed, action,
      revision: f.fixture.files!.attachmentLifecycle!.preview(changed).revision });
    const renamed = f.fixture.files!.get(changed)!;
    f.fixture.files!.upsert({ ...renamed, modified_at: renamed.modified_at + 1,
      hot_fields: { ...renamed.hot_fields, filename: 'Renamed invoice.txt' } });
    f.holdMutation(); f.loseAck();
    await review.getByRole('button', { name: 'Archive 3 files', exact: true }).click();
    const results = f.data.getByRole('region', { name: 'File batch results' });
    await expect(f.data.getByRole('combobox', { name: 'Collection', exact: true })).toBeDisabled();
    await expect(f.data.getByRole('searchbox', { name: 'Search saved files' })).toBeDisabled();
    expect(await f.data.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false);
    await f.data.getByRole('combobox', { name: 'Collection', exact: true }).evaluate(select => {
      (select as HTMLSelectElement).value = 'task'; select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(f.data.getByRole('combobox', { name: 'Collection', exact: true })).toHaveValue('files');
    f.releaseMutation();
    await expect(results).toContainText('2 confirmed'); await expect(results).toContainText('1 not confirmed');
    await expect(results).toContainText('The file is currently in the library');
    await expect(results.getByText('Renamed invoice.txt', { exact: true })).toBeVisible();
    await expect(results.getByText('Reviewed as Invoice 001.txt', { exact: true })).toBeVisible();
    await results.getByRole('button', { name: 'Check unconfirmed' }).click();
    await expect(results).toHaveAttribute('aria-busy', 'false');
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(3);
    expect(f.fixture.files!.get(changed)?.hot_fields.archived).toBe(0);
    await f.data.setViewportSize({ width: 1280, height: 900 });
    // The wide layout draws the page again, these results with it; a scroll that reaches the old
    // region as it goes fails "not attached" (4 of 5 runs once the browser was warm), so it retries.
    await expect(async () => { await results.scrollIntoViewIfNeeded({ timeout: 2_000 }); }).toPass();
    await f.data.screenshot({ path: testInfo.outputPath('file-batch-desktop-results.png'), fullPage: true });
    await results.getByRole('button', { name: 'Start another selection' }).click();
    await choose('Invoice 001.txt').check();
    await f.data.getByRole('button', { name: 'Review archive', exact: true }).click();
    await f.data.getByRole('button', { name: 'Archive 1 file', exact: true }).click();
    await expect(results).toContainText('1 confirmed');
    await f.data.getByRole('button', { name: 'Show archived files', exact: true }).click();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(3);
    const selectShown = f.data.getByRole('button', { name: 'Select shown', exact: true });
    await expect(f.data.getByRole('region', { name: 'File selection', exact: true })).toHaveCount(0);
    await selectShown.press('Enter');
    await expect(f.data.getByRole('region', { name: 'File selection', exact: true })).toContainText('3 files selected');
    await expect(selectShown).toBeFocused();
    await f.data.getByRole('button', { name: 'Review restore', exact: true }).click();
    await f.data.getByRole('button', { name: 'Restore 3 files', exact: true }).click();
    await expect(results).toContainText('3 confirmed');
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(7);
    await f.data.getByRole('button', { name: 'Show current files', exact: true }).click();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(4);
    const attachment = (await f.fixture.messages())[0]!.attachments![0]!;
    const bytes = await f.fixture.rpc('data.file.read', { record_id: attachment.file_id }) as { bytes_b64: string };
    expect(Buffer.from(bytes.bytes_b64, 'base64').toString()).toBe('%PDF-original-file');
  } finally { await f.close(); }
});

test('Saved files pages past 100 and searches the complete retained library, with a distinct no-match state', async ({ browser }) => {
  const f = await setup(browser, true, 137);
  try {
    const rows = f.data.locator('[data-collection-record]');
    await expect(rows).toHaveCount(30);
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toHaveCount(0);
    for (const count of [60, 90, 120, 137]) {
      await f.data.getByRole('button', { name: 'Load more files', exact: true }).click();
      await expect(rows).toHaveCount(count);
    }
    expect(new Set(await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-collection-record')))).size).toBe(137);
    await expect(f.data.getByRole('button', { name: 'Load more files', exact: true })).toHaveCount(0);
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    await search.fill('Attachment'); await search.press('Enter');
    await expect(rows).toHaveCount(1);
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toBeVisible();
    await search.fill('does-not-exist'); await f.data.getByRole('button', { name: 'Search files', exact: true }).click();
    await expect(rows).toHaveCount(0); await expect(f.data.getByText('No saved files match this filename.', { exact: true })).toBeVisible();
    await search.fill(''); await search.press('Enter'); await expect(rows).toHaveCount(30);
  } finally { await f.close(); }
});

test('Saved files keeps the searched page and reading position through preview and download on a narrow screen', async ({ browser }) => {
  const f = await setup(browser, true, 137);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    await search.fill('Invoice'); await search.press('Enter');
    const rows = f.data.locator('[data-collection-record]'); await expect(rows).toHaveCount(30);
    for (const count of [60, 90]) { await f.data.getByRole('button', { name: 'Load more files', exact: true }).click(); await expect(rows).toHaveCount(count); }
    const row = rows.nth(79); const id = (await row.getAttribute('data-collection-record'))!;
    const filename = f.fixture.files!.get(id)!.hot_fields.filename;
    const reads = f.calls.filter(method => method === 'data.file.attachments.list').length;
    await search.fill('Unsubmitted search');
    await row.scrollIntoViewIfNeeded(); await row.click();
    const preview = f.data.getByRole('dialog', { name: 'File preview' });
    await expect(preview.getByLabel('File text')).toContainText('Invoice body');
    const downloading = f.data.waitForEvent('download');
    await f.data.getByRole('button', { name: 'Download file', exact: true }).click();
    const download = await downloading; expect(download.suggestedFilename()).toBe(filename); await download.delete();
    await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(rows).toHaveCount(90); await expect(search).toHaveValue('Unsubmitted search');
    await expect(f.data.locator('[data-saved-file-status]')).toContainText('for “Invoice”');
    await expect(f.data.locator(`[data-collection-record="${id}"]`)).toBeFocused();
    await expect(f.data.locator(`[data-collection-record="${id}"]`)).toBeInViewport();
    expect(f.calls.filter(method => method === 'data.file.attachments.list').length).toBe(reads);
  } finally { await f.close(); }
});

test('Files uploads from its desktop picker and drop target and retains an in-flight upload when narrowed', async ({ browser }) => {
  const f = await setup(browser, true, 5);
  let releaseFinalize!: () => void;
  const finalizing = new Promise<void>(resolve => { releaseFinalize = resolve; });
  const uploads = new Map<string, { file: UploadCreateRpcRequest; bytes?: Uint8Array }>();
  try {
    await f.data.routeWebSocket(/\/ws\/upload$/, socket => {
      socket.onMessage(message => {
        if (typeof message === 'string') throw new Error('Expected a binary file chunk');
        const chunk = decodeUploadChunkFrame(message);
        if (!chunk.ok) throw new Error(chunk.reason);
        const { upload_id, req_id, offset, bytes } = chunk.frame;
        const session = uploads.get(upload_id)!;
        expect(offset).toBe(0);
        expect(bytes.byteLength).toBe(session.file.declared_size);
        session.bytes = bytes;
        socket.send(JSON.stringify({ type: 'upload_ack', req_id, ok: true, offset: bytes.byteLength, complete: true }));
      });
    });
    await f.data.route('**/file-lifecycle-rpc', async route => {
      const { method, args } = route.request().postDataJSON();
      if (method === 'upload.create') {
        const id = (uploads.size + 1).toString(16).padStart(64, '0');
        uploads.set(id, { file: args });
        await route.fulfill({ json: { result: { status: 'created', upload_id: id } } });
      } else if (method === 'upload.finalize') {
        const upload = uploads.get(args.upload_id)!;
        if (!upload.bytes) throw new Error('No file bytes arrived');
        await finalizing;
        const record = await f.fixture.files!.ingest({ filename: upload.file.filename, bytes: Buffer.from(upload.bytes),
          mime_type: upload.file.mime_reported, origin: 'webclient_upload', source_id: args.upload_id, scan_status: 'clean' });
        await route.fulfill({ json: { result: { status: 'finalized', record_id: record.record_id } } });
      } else await route.fallback();
    });
    await f.data.setViewportSize({ width: 1280, height: 800 });
    await f.data.reload();
    const widget = f.data.locator('[data-upload="data-file-upload"]');
    const dropTarget = widget.locator('[data-upload-dropzone]');
    await expect(dropTarget).toHaveText('Upload file');
    const [chooser] = await Promise.all([f.data.waitForEvent('filechooser'), dropTarget.click()]);
    await chooser.setFiles({ name: 'Picked.txt', mimeType: 'text/plain', buffer: Buffer.from('Picked bytes') });
    await expect(widget.getByText('Finalizing…')).toBeVisible();
    await f.data.setViewportSize({ width: 390, height: 844 });
    await expect(dropTarget).toHaveText('Drop a file here, or click to choose');
    await expect(widget.getByText('Finalizing…')).toBeVisible();
    releaseFinalize();
    await expect(f.data.getByRole('button', { name: /^Picked\.txt/ })).toBeVisible();
    await expect(widget.getByText('Uploaded ✓')).toBeVisible();

    await f.data.setViewportSize({ width: 1280, height: 800 });
    await expect(dropTarget).toHaveText('Upload file');
    await dropTarget.evaluate(element => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['Dropped bytes'], 'Dropped.txt', { type: 'text/plain' }));
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(f.data.getByRole('button', { name: /^Dropped\.txt/ })).toBeVisible();
    expect([...uploads.values()].map(item => Buffer.from(item.bytes!).toString())).toEqual(['Picked bytes', 'Dropped bytes']);
  } finally { releaseFinalize(); await f.close(); }
});

test('desktop Saved files switches previews in place and returns focus from the full-size viewer', async ({ browser }) => {
  const f = await setup(browser, true, 65);
  let releaseFirst!: () => void;
  const held = new Promise<void>(resolve => { releaseFirst = resolve; });
  try {
    await f.data.setViewportSize({ width: 1440, height: 900 });
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    await search.fill('Invoice'); await search.press('Enter');
    await expect(f.data.locator('[data-saved-file-status]')).toHaveText('30 saved files shown for “Invoice”.');
    await f.data.getByRole('button', { name: 'Load more files' }).click();
    const rows = f.data.locator('[data-recued-data-action="file-open-preview"]');
    await expect(rows).toHaveCount(60);
    const first = rows.nth(42), second = rows.nth(43);
    const firstId = await first.getAttribute('data-collection-record');
    const secondId = (await second.getAttribute('data-collection-record'))!;
    const filename = String(f.fixture.files!.get(secondId)!.hot_fields.filename);
    const content = `Invoice body ${Number(filename.match(/\d+/)?.[0])}`;
    const previewMethod = 'data.file.attachments.preview';
    const requestFor = (id: string | null) => (request: Request) => {
      if (!request.url().endsWith('/file-lifecycle-rpc')) return false;
      const { method, args } = request.postDataJSON();
      return method === previewMethod && args.record_id === id;
    };
    await f.data.route('**/file-lifecycle-rpc', async route => {
      if (requestFor(firstId)(route.request())) await held;
      await route.fallback();
    });

    await first.scrollIntoViewIfNeeded();
    const top = (await first.boundingBox())!.y;
    await Promise.all([f.data.waitForRequest(requestFor(firstId)), first.click()]);
    const pane = f.data.getByRole('region', { name: 'File preview', exact: true });
    await expect(first).toHaveAttribute('aria-current', 'true');
    await expect(pane.getByText('Loading preview…', { exact: true })).toBeVisible();
    await expect(pane.getByRole('button', { name: 'Open full size' })).toBeInViewport();
    const secondRequest = f.data.waitForRequest(requestFor(secondId));
    await second.press('Enter');
    const revision = (await secondRequest).postDataJSON().args.selection_revision;
    expect(revision).toBeTruthy();
    const heading = pane.getByRole('heading', { name: filename, exact: true });
    await expect(heading).toBeFocused();
    await expect(pane.getByLabel('File text')).toHaveText(content);
    await expect(second).toHaveAttribute('aria-current', 'true');
    await expect(first).not.toHaveAttribute('aria-current');
    const late = f.data.waitForResponse(response => requestFor(firstId)(response.request()));
    releaseFirst();
    await (await late).finished(); await f.data.evaluate(() => new Promise(requestAnimationFrame));
    await expect(pane.getByLabel('File text')).toHaveText(content);
    await expect(search).toHaveValue('Invoice');
    await expect(rows).toHaveCount(60);
    expect(Math.abs((await first.boundingBox())!.y - top)).toBeLessThan(2);

    await heading.press('ArrowLeft'); await expect(second).toBeFocused();
    await second.press('ArrowRight'); await expect(heading).toBeFocused();
    const expand = pane.getByRole('button', { name: 'Open full size' });
    const expandedRequest = f.data.waitForRequest(requestFor(secondId));
    await expand.press('Enter');
    expect((await expandedRequest).postDataJSON().args.selection_revision).toBe(revision);
    const dialog = f.data.getByRole('dialog', { name: 'File preview', exact: true });
    await expect(dialog.getByLabel('File text')).toHaveText(content);
    await dialog.getByRole('button', { name: 'Close preview' }).press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(expand).toBeFocused();
    await expect(pane.getByLabel('File text')).toHaveText(content);
    await expand.press('Escape');
    await expect(pane).toHaveCount(0);
    await expect(second).toBeFocused();
    await expect(second).toBeInViewport();
    expect(Math.abs((await first.boundingBox())!.y - top)).toBeLessThan(2);

    await second.press('Enter'); await expect(pane.getByLabel('File text')).toHaveText(content);
    const previewReads = f.calls.filter(method => method === previewMethod).length;
    await f.data.getByRole('button', { name: 'Load more files' }).click();
    await expect(rows).toHaveCount(64);
    await expect(second).toHaveAttribute('aria-current', 'true');
    await expect(pane.getByLabel('File text')).toHaveText(content);
    expect(f.calls.filter(method => method === previewMethod)).toHaveLength(previewReads);
    await search.fill('no results'); await search.press('Enter');
    await expect(rows).toHaveCount(0);
    await expect(pane).toHaveCount(0);
    await expect(search).toBeFocused();
  } finally { releaseFirst(); await f.close(); }
});

test('Saved files retains loaded rows on a failed next page, retries it and ignores a late error after another search', async ({ browser }) => {
  const f = await setup(browser, true, 137);
  try {
    const rows = f.data.locator('[data-collection-record]'); await expect(rows).toHaveCount(30);
    f.holdListFailure(); await f.data.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect.poll(f.waitingForList).toBe(true); await expect(rows).toHaveCount(30); f.releaseList();
    await expect(f.data.getByRole('alert').filter({ hasText: 'Saved files could not be loaded' })).toBeVisible();
    await f.data.getByRole('button', { name: 'Retry', exact: true }).click(); await expect(rows).toHaveCount(60);
    f.holdListFailure(); await f.data.getByRole('button', { name: 'Load more files', exact: true }).click();
    await expect.poll(f.waitingForList).toBe(true);
    await f.data.getByRole('searchbox', { name: 'Search saved files' }).fill('Attachment');
    await f.data.getByRole('button', { name: 'Search files', exact: true }).click(); await expect(rows).toHaveCount(1);
    const response = f.data.waitForResponse(res => res.url().endsWith('/file-lifecycle-rpc') && !!res.request().postDataJSON().args.cursor);
    f.releaseList(); await (await response).finished(); await f.data.evaluate(() => new Promise(requestAnimationFrame));
    await expect(f.data.getByRole('alert').filter({ hasText: 'Saved files could not be loaded' })).toHaveCount(0);
    await expect(rows).toHaveCount(1); await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toBeVisible();
  } finally { await f.close(); }
});

test('an older server retains its saved-file list and archive browsing; an updated server can use the new search', async ({ browser }) => {
  const f = await setup(browser, true, 137, false);
  try {
    await expect(f.data.getByRole('status').filter({ hasText: 'Update your Recued server to search saved files' })).toBeVisible();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(100);
    f.holdListFailure();
    await f.data.getByRole('button', { name: 'Check again', exact: true }).click();
    await expect.poll(f.waitingForList).toBe(true);
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(100);
    f.releaseList();
    await expect(f.data.getByRole('alert').filter({ hasText: 'The previous results are still shown.' })).toBeVisible();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(100);
    await expect(f.data.getByRole('status').filter({ hasText: 'Update your Recued server to search saved files' })).toBeVisible();
    f.listSupport(true);
    await f.data.getByRole('button', { name: 'Check again', exact: true }).click();
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' }); await expect(search).toBeVisible();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(30);
    await search.fill('Attachment'); await search.press('Enter');
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click(); await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(0);
    await f.data.getByRole('button', { name: 'Show archived files', exact: true }).click();
    await expect(search).toHaveValue('Attachment'); await expect(f.data.locator('[data-collection-record]')).toHaveCount(1);
  } finally { await f.close(); }
});

test('Data file deletion previews usage, links to the exact message and updates another client without rewriting text', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await openUsage(f.data);
    await expect(f.data.locator('[data-file-lifecycle] a')).toHaveAttribute('href', '#chat/session/s/answer/file-message');
    await f.data.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await expect(f.data.locator('[data-file-lifecycle]')).toContainText('Queued messages needing it will fail');
    await f.data.getByRole('button', { name: 'Keep file' }).click();
    expect(f.calls.filter(m => m === 'data.file.mutate')).toHaveLength(0);
    await f.data.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await f.data.getByRole('button', { name: 'Yes, delete it for good' }).click();
    await expect(f.data.getByRole('status').filter({ hasText: 'File deleted for good' })).toBeVisible();
    await expect(f.chat.locator('[data-chat-attachments]')).toContainText('Attachment.pdf · File deleted');
    await expect(f.chat.locator('[data-recued-chat-route-message="file-message"]')).toContainText('Attached document');
    expect((await f.fixture.messages())[0]!.content).toBe('Attached document');
  } finally { await f.close(); }
});

test('refreshes stale impact before requiring another confirmation and fails a deleted queued attachment visibly', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await openUsage(f.data);
    await f.fixture.rpc('chat.send', { session_id: 's', message: 'Hold first turn', submission_id: 'first', picker_state: { current: 'self' } });
    await f.fixture.rpc('chat.send', { session_id: 's', message: 'Queued file message', submission_id: 'file',
      picker_state: { current: 'self' },
      attachments: [{ file_id: f.fixture.fileId, media_class: 'document' }] });
    await f.data.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await f.data.getByRole('button', { name: 'Yes, delete it for good' }).click();
    await expect(f.data.locator('[data-file-lifecycle] [role="alert"]')).toContainText('usage changed');
    await expect(f.data.locator('[data-file-lifecycle]')).toContainText('1 queued');
    await expect(f.data.getByRole('button', { name: 'Yes, delete it for good' })).toHaveCount(0);
    await f.data.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await f.data.getByRole('button', { name: 'Yes, delete it for good' }).click();
    await expect(f.chat.locator('[data-recued-chat-turn-queue]')).toContainText('required attachment permanently deleted');
    f.fixture.release();
    await expect.poll(() => f.fixture.executions).toEqual(['Hold first turn']);
  } finally { await f.close(); }
});

test('archive preserves the downloadable attachment and a lost deletion acknowledgement cannot repeat the action', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    await openUsage(f.data); await f.data.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(f.data.getByRole('status').filter({ hasText: 'File put away' })).toBeVisible();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toHaveCount(0);
    await f.data.getByRole('button', { name: 'Show archived files' }).click();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toBeVisible();
    const attachment = (await f.fixture.messages())[0]!.attachments![0]!;
    const read = await f.fixture.rpc('data.file.read', { record_id: attachment.file_id }) as { bytes_b64: string };
    expect(Buffer.from(read.bytes_b64, 'base64').toString()).toBe('%PDF-original-file');
    await f.data.goto(`/file-lifecycle-harness.html?file=${encodeURIComponent(attachment.file_id)}`);
    await openUsage(f.data);
    await expect(f.data.locator('[data-file-lifecycle]')).toContainText('Archived from the file library');
    f.loseAck(); await f.data.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await f.data.getByRole('button', { name: 'Yes, delete it for good' }).click();
    await expect(f.data.locator('[data-file-lifecycle]')).toContainText('File deleted for good');
    expect(f.calls.filter(m => m === 'data.file.mutate')).toHaveLength(2);
    expect(await f.data.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await f.close(); }
});

test('updates saved files on a phone with optional history, restores versions and reviews exact deletion scopes', async ({ browser }) => {
  const f = await setup(browser, true);
  const id = f.fixture.fileId;
  const panel = f.data.getByRole('region', { name: 'File management' });
  const history = panel.getByRole('region', { name: 'Version history' });
  const older = (filename: string) => history.locator('details').filter({ hasText: filename });
  const read = async (record_id = id) => {
    const response = await f.fixture.rpc('data.file.read', { record_id }) as { bytes_b64: string };
    return Buffer.from(response.bytes_b64, 'base64').toString();
  };
  const upload = async (action: 'Add new version' | 'Replace current', filename: string, bytes: string) => {
    await panel.getByRole('button', { name: 'Update file', exact: true }).click();
    await panel.getByRole('button', { name: action, exact: true }).click();
    await panel.getByLabel('Choose file to upload').setInputFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(bytes) });
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toHaveText(action === 'Add new version' ? 'New file version saved.' : 'Current file replaced.');
    expect(await read()).toBe(bytes);
  };
  try {
    await f.data.setViewportSize({ width: 390, height: 820 });
    await f.data.routeWebSocket(/\/ws\/upload$/, socket => {
      socket.onMessage(async message => {
        if (typeof message === 'string') throw new Error('Expected a binary chunk frame.');
        socket.send(JSON.stringify(await f.fixture.uploadFrame(message)));
      });
    });
    await f.data.reload();
    await openUsage(f.data);
    const originalAddress = f.data.url();
    const chatFile = (await f.fixture.messages())[0]!.attachments![0]!.file_id;
    await upload('Add new version', 'Second.txt', 'second');
    await panel.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(history).toContainText('Current · Second.txt');
    await expect(older('Attachment.pdf')).toBeVisible();
    expect(await read(chatFile)).toBe('%PDF-original-file');

    await upload('Replace current', 'Replacement.txt', 'replacement');
    await expect(history).toContainText('Current · Replacement.txt');
    await expect(older('Second.txt')).toHaveCount(0);
    await older('Attachment.pdf').locator('summary').click();
    await older('Attachment.pdf').getByRole('button', { name: 'Restore this version' }).click();
    await expect(history).toContainText('Current · Attachment.pdf');
    expect(await read()).toBe('%PDF-original-file');
    expect(f.data.url()).toBe(originalAddress);

    await older('Replacement.txt').locator('summary').click();
    await older('Replacement.txt').getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = f.data.getByRole('dialog', { name: 'File preview' });
    await expect(preview.getByLabel('File text')).toHaveText('replacement');
    await preview.getByRole('button', { name: 'Close preview' }).click();
    await older('Replacement.txt').getByRole('button', { name: 'Delete this version' }).click();
    await expect(panel).toContainText('0 messages in 0 conversations');
    await panel.getByRole('button', { name: 'Permanently delete selected versions' }).click();
    await expect(history).toContainText('No older versions.');
    expect(await read(chatFile)).toBe('%PDF-original-file');

    await upload('Add new version', 'Final.txt', 'final');
    await panel.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await panel.getByRole('button', { name: 'Review deleting all older versions' }).click();
    await expect(panel).toContainText('1 message in 1 conversation');
    await panel.getByRole('button', { name: 'Permanently delete selected versions' }).click();
    await expect(f.chat.locator('[data-chat-attachments]')).toContainText('Attachment.pdf · File deleted');
    expect(await read()).toBe('final');
    await panel.getByRole('button', { name: 'Permanently delete', exact: true }).click();
    await panel.getByRole('button', { name: 'Yes, delete it for good' }).click();
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toContainText('File deleted for good');
    expect(f.fixture.files!.get(id)).toBeNull();
  } finally { await f.close(); }
});

test('an active turn blocks permanent deletion while allowing the file to be archived', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await f.fixture.rpc('chat.send', { session_id: 's', message: 'Read the retained file', submission_id: 'active-file',
      picker_state: { current: 'self' }, attachments: [{ file_id: f.fixture.fileId, media_class: 'document' }] });
    await expect.poll(async () => (await f.fixture.snapshot()).turns[0]?.status).toBe('running');
    await openUsage(f.data);
    await expect(f.data.getByRole('button', { name: 'Permanently delete', exact: true })).toBeDisabled();
    await f.data.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(f.data.getByRole('status').filter({ hasText: 'File put away' })).toBeVisible();
    expect(f.fixture.files!.get(f.fixture.fileId)?.hot_fields.archived).toBe(1);
  } finally { await f.close(); }
});

test('restores an archived file on a phone, waits for server support, and keeps the confirmed result through an interrupted refresh', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    await f.data.setViewportSize({ width: 390, height: 844 });
    await openUsage(f.data); await f.data.getByRole('button', { name: 'Archive', exact: true }).click();
    await f.data.getByRole('button', { name: 'Show archived files' }).click();
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click();
    f.restoreSupport(false); await openUsage(f.data);
    const panel = f.data.locator('[data-file-lifecycle]');
    await expect(panel).toContainText('Update the server to restore archived files.');
    await expect(panel.getByRole('button', { name: 'Restore to library', exact: true })).toHaveCount(0);
    f.restoreSupport(true); await panel.getByRole('button', { name: 'Check again' }).click();
    const restore = panel.getByRole('button', { name: 'Restore to library', exact: true });
    await expect(restore).toBeVisible();
    f.holdMutation(); f.holdListFailure(); await restore.click();
    await expect(panel.getByRole('button', { name: 'Restoring…', exact: true })).toBeDisabled();
    await expect(panel).toBeFocused();
    expect(await f.data.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false);
    const currentHash = await f.data.evaluate(() => location.hash);
    await f.data.evaluate(() => {
      window.confirm = (message?: string) => { document.documentElement.setAttribute('data-file-leave-prompt', message ?? ''); return false; };
      window.__app.setHash('#today');
    });
    await expect(f.data.locator('html')).toHaveAttribute('data-file-leave-prompt', 'Something is still happening. Leave Data anyway?');
    await expect.poll(() => f.data.evaluate(() => location.hash)).toBe(currentHash);
    await expect(panel.getByRole('button', { name: 'Restoring…', exact: true })).toBeDisabled();
    f.releaseMutation();
    const notice = f.data.locator('[data-file-lifecycle-notice]');
    await expect(notice).toHaveText('File restored to your library.');
    await expect(notice).toBeFocused();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toHaveCount(0);
    await expect.poll(() => f.waitingForList()).toBe(true);
    expect(await f.data.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
    f.releaseList();
    await expect(f.data.getByRole('alert')).toContainText('file list refresh was interrupted');
    await expect(notice).toHaveText('File restored to your library.');
    await f.data.getByRole('button', { name: 'Show current files' }).click();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toBeVisible();
    const attachment = (await f.fixture.messages())[0]!.attachments![0]!;
    const read = await f.fixture.rpc('data.file.read', { record_id: attachment.file_id }) as { bytes_b64: string };
    expect(Buffer.from(read.bytes_b64, 'base64').toString()).toBe('%PDF-original-file');
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(2);
  } finally { await f.close(); }
});

test('requires another click after stale restore impact and verifies a restored file after losing its acknowledgement without repeating the write', async ({ browser }) => {
  const f = await setup(browser);
  try {
    await openUsage(f.data); await f.data.getByRole('button', { name: 'Archive', exact: true }).click();
    await f.data.getByRole('button', { name: 'Show archived files' }).click();
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click(); await openUsage(f.data);
    const panel = f.data.locator('[data-file-lifecycle]');
    const restore = panel.getByRole('button', { name: 'Restore to library', exact: true });
    f.holdMutation(); await restore.click();
    // A second client's archive changes the review revision before this write.
    await f.fixture.rpc('data.file.mutate', { record_id: f.fixture.fileId, action: 'archive',
      revision: f.fixture.files!.attachmentLifecycle!.preview(f.fixture.fileId).revision });
    f.releaseMutation();
    await expect(panel.getByRole('alert')).toContainText('usage changed');
    await expect(restore).toBeEnabled();
    expect(f.fixture.files!.get(f.fixture.fileId)?.hot_fields.archived).toBe(1);
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(2);
    f.loseAck(); await restore.click();
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toHaveText('The file is in your library.');
    expect(f.fixture.files!.get(f.fixture.fileId)?.hot_fields.archived).toBe(0);
    expect(f.calls.filter(method => method === 'data.file.mutate')).toHaveLength(3);
    await f.data.getByRole('button', { name: 'Show current files' }).click();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toBeVisible();
    await expect(f.chat.locator('[data-chat-attachments]')).toContainText('Attachment.pdf');
    expect((await f.fixture.messages())[0]!.content).toBe('Attached document');
  } finally { await f.close(); }
});


test('saved-file rename updates discovery, preview and download while preserving past attachment names', async ({ browser }, testInfo) => {
  const f = await setup(browser, true, 3);
  try {
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click(); await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Rename', exact: true }).click();
    const input = f.data.getByRole('textbox', { name: 'Filename', exact: true });
    await expect(input).toHaveValue('Attachment.pdf');
    await expect(f.data.getByRole('button', { name: 'Save name', exact: true })).toBeDisabled();
    await input.fill('Client agreement.pdf');
    for (const [width, theme] of [[1280, 'light'], [390, 'dark']] as const) {
      await f.data.setViewportSize({ width, height: 900 });
      await f.data.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      // A width across the wide layout's edge draws the page again, as for the batch results above.
      await expect(async () => { await f.data.locator('[data-file-rename]').scrollIntoViewIfNeeded({ timeout: 2_000 }); }).toPass();
      await f.data.screenshot({ path: testInfo.outputPath(`file-rename-${width}-${theme}.png`), fullPage: true, animations: 'disabled' });
    }
    await f.data.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toContainText('File renamed');
    await expect(input).toHaveCount(0);
    await f.data.getByRole('button', { name: 'Preview file', exact: true }).click();
    const preview = f.data.getByRole('dialog', { name: 'File preview' });
    await expect(preview).toContainText('Client agreement.pdf'); await preview.press('Escape');
    const downloading = f.data.waitForEvent('download'); await f.data.getByRole('button', { name: 'Download file', exact: true }).click();
    const download = await downloading; expect(download.suggestedFilename()).toBe('Client agreement.pdf'); await download.delete();
    const attachment = (await f.fixture.messages())[0]!.attachments![0]!;
    expect(attachment.filename).toBe('Attachment.pdf');
    expect(await f.fixture.rpc('data.file.read', { record_id: attachment.file_id })).toMatchObject({ filename: 'Attachment.pdf', bytes_b64: Buffer.from('%PDF-original-file').toString('base64') });
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    await search.fill('Attachment'); await search.press('Enter'); await expect(f.data.locator('[data-collection-record]')).toHaveCount(0);
    await search.fill('Client agreement'); await search.press('Enter'); await expect(f.data.locator('[data-collection-record]')).toHaveCount(1);
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toContainText('Client agreement.pdf');
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(1);
  } finally { await f.close(); }
});

test('saved-file rename preserves drafts on validation and conflict, guards navigation, and saves only after review', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    await openUsage(f.data); await f.data.getByRole('button', { name: 'Rename', exact: true }).click();
    const input = f.data.getByRole('textbox', { name: 'Filename', exact: true });
    await input.fill('folder/name.pdf'); await f.data.getByRole('button', { name: 'Save name', exact: true }).click();
    const panel = f.data.locator('[data-file-lifecycle]');
    await expect(panel.getByRole('alert')).toContainText('without slashes'); await expect(input).toHaveValue('folder/name.pdf');
    await input.fill('My draft.pdf');
    for (const name of ['← Back', 'Show archived files']) {
      await f.data.getByRole('button', { name, exact: true }).click();
      await expect(panel.getByRole('alert')).toContainText('Save or cancel'); await expect(input).toHaveValue('My draft.pdf');
    }
    await f.data.setViewportSize({ width: 390, height: 900 });
    await f.data.getByRole('combobox', { name: 'Collection', exact: true }).selectOption('task');
    await expect(f.data.getByRole('combobox', { name: 'Collection', exact: true })).toHaveValue('files');
    await expect(input).toHaveValue('My draft.pdf');
    await f.fixture.rpc('data.file.rename', { record_id: f.fixture.fileId, filename: 'Changed elsewhere.pdf',
      revision: f.fixture.files!.attachmentLifecycle!.preview(f.fixture.fileId).revision });
    await f.data.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('Review its current name');
    await expect(panel).toContainText('Current name: Changed elsewhere.pdf'); await expect(input).toHaveValue('My draft.pdf');
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(2);
    await f.data.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toContainText('File renamed');
    expect(f.fixture.files!.get(f.fixture.fileId)!.hot_fields.filename).toBe('My draft.pdf');
    await f.data.getByRole('button', { name: 'Rename', exact: true }).click();
    await input.fill('Discard this.pdf'); await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(f.data.locator('[data-collection-record]')).toHaveCount(1);
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(3);
  } finally { await f.close(); }
});

test('saved-file rename reconciles a lost acknowledgement and keeps the confirmed name when its list refresh fails', async ({ browser }) => {
  const f = await setup(browser, true, 3);
  try {
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click(); await openUsage(f.data);
    await f.data.getByRole('button', { name: 'Rename', exact: true }).click();
    await f.data.getByRole('textbox', { name: 'Filename', exact: true }).fill('Confirmed name.pdf');
    f.holdMutation(); f.loseAck(); f.holdListFailure();
    await f.data.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(f.data.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(f.data.locator('[data-file-lifecycle]')).toContainText('Wait for the filename');
    f.releaseMutation();
    await expect.poll(f.waitingForList).toBe(true);
    await expect(f.data.locator('[data-file-lifecycle-notice]')).toContainText('has the requested name');
    await expect(f.data.getByRole('textbox', { name: 'Filename', exact: true })).toHaveCount(0);
    f.releaseList(); await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toContainText('Confirmed name.pdf');
    await expect(f.data.getByRole('alert').filter({ hasText: 'Saved files could not be loaded' })).toBeVisible();
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(1);
    await f.data.getByRole('button', { name: 'Retry', exact: true }).click(); await expect(f.data.locator('[data-collection-record]')).toHaveCount(3);
  } finally { await f.close(); }
});


test('saved-file rename keeps searched rows consistent and removes a deleted file after a conflict review', async ({ browser }) => {
  const f = await setup(browser, true, 3);
  try {
    const rows = f.data.locator('[data-collection-record]');
    const search = f.data.getByRole('searchbox', { name: 'Search saved files' });
    await search.fill('Attachment'); await search.press('Enter'); await expect(rows).toHaveCount(1);
    await f.data.getByRole('button', { name: 'Details for Attachment.pdf', exact: true }).click(); await openUsage(f.data);
    const panel = f.data.locator('[data-file-lifecycle]');
    await panel.getByRole('button', { name: 'Rename', exact: true }).click();
    const input = panel.getByRole('textbox', { name: 'Filename', exact: true }); await input.fill('My draft.pdf');
    await f.fixture.rpc('data.file.rename', { record_id: f.fixture.fileId, filename: 'Other name.pdf',
      revision: f.fixture.files!.attachmentLifecycle!.preview(f.fixture.fileId).revision });
    await panel.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(panel).toContainText('Current name: Other name.pdf'); await expect(input).toHaveValue('My draft.pdf');
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(rows).toHaveCount(0); await expect(f.data.locator('[data-saved-file-status]')).toContainText('0 saved files shown');
    await search.fill(''); await search.press('Enter'); await expect(rows).toHaveCount(3);
    await f.data.locator(`[data-file-details-id="${f.fixture.fileId}"], [data-collection-record="${f.fixture.fileId}"]:not([data-recued-data-action="file-open-preview"])`).click(); await openUsage(f.data);
    await panel.getByRole('button', { name: 'Rename', exact: true }).click(); await input.fill('Another draft.pdf');
    await f.fixture.rpc('data.file.mutate', { record_id: f.fixture.fileId, action: 'delete',
      revision: f.fixture.files!.attachmentLifecycle!.preview(f.fixture.fileId).revision });
    await panel.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(panel).toHaveAttribute('aria-busy', 'false'); await expect(input).toHaveValue('Another draft.pdf');
    await expect(panel.getByRole('button', { name: 'Save name', exact: true })).toBeDisabled();
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(rows).toHaveCount(2); await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toHaveCount(0);
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(2);
  } finally { await f.close(); }
});

test('saved-file rename keeps an uncertain draft and requires a successful recheck before saving again', async ({ browser }) => {
  const f = await setup(browser, true);
  try {
    await openUsage(f.data); const panel = f.data.locator('[data-file-lifecycle]');
    await panel.getByRole('button', { name: 'Rename', exact: true }).click();
    const input = panel.getByRole('textbox', { name: 'Filename', exact: true }); await input.fill('Unconfirmed name.pdf');
    f.loseAck(); f.failUsage(); await panel.getByRole('button', { name: 'Save name', exact: true }).click();
    await expect(panel).toHaveAttribute('aria-busy', 'false'); await expect(input).toHaveValue('Unconfirmed name.pdf');
    await expect(panel.getByRole('button', { name: 'Save name', exact: true })).toBeDisabled();
    await expect(panel.getByRole('alert')).toContainText('Check again before saving');
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(1);
    await panel.getByRole('button', { name: 'Check again', exact: true }).click();
    await expect(panel).toContainText('Current name: Unconfirmed name.pdf'); await expect(input).toHaveValue('Unconfirmed name.pdf');
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await f.data.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(f.data.locator(`[data-collection-record="${f.fixture.fileId}"]`)).toContainText('Unconfirmed name.pdf');
    expect(f.calls.filter(method => method === 'data.file.rename')).toHaveLength(1);
  } finally { await f.close(); }
});
